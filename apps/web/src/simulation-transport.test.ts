import { describe, expect, test, vi } from 'vitest';

import {
  SimulationTransportController,
  type SimulationBranchConfirmation,
  type SimulationResetConfirmation,
  type SimulationTransportSnapshot,
} from './simulation-transport.js';

function createHarness(initial: SimulationTransportSnapshot) {
  let state = { ...initial };
  const branchPrompts: SimulationBranchConfirmation[] = [];
  const resetPrompts: SimulationResetConfirmation[] = [];
  const runs: { readonly tick: number; readonly count: number | 'continuous' }[] = [];
  const edits: number[] = [];
  const selected: number[] = [];
  let resetCount = 0;
  const onStaleConfirmation = vi.fn();
  const confirmBranch = vi.fn(async (request: SimulationBranchConfirmation) => {
    branchPrompts.push(request);
    return branchResult.shift() ?? false;
  });
  const branchResult: boolean[] = [];
  const resetResult: boolean[] = [];
  const confirmReset = vi.fn(async (request: SimulationResetConfirmation) => {
    resetPrompts.push(request);
    return resetResult.shift() ?? false;
  });
  const controller = new SimulationTransportController({
    snapshot: () => state,
    confirmBranch,
    confirmReset,
    pause: (afterPaused) => afterPaused(),
    run: (tick, count) => runs.push({ tick, count }),
    reset: () => {
      resetCount += 1;
    },
    selectTick: (tick) => {
      selected.push(tick);
      state = { ...state, selectedTick: tick };
    },
    onStaleConfirmation,
  });
  return {
    controller,
    branchPrompts,
    branchResult,
    confirmBranch,
    resetPrompts,
    resetResult,
    confirmReset,
    onStaleConfirmation,
    runs,
    edits,
    selected,
    get resetCount() {
      return resetCount;
    },
    setState(next: Partial<SimulationTransportSnapshot>) {
      state = { ...state, ...next };
    },
  };
}

const latestAt48: SimulationTransportSnapshot = {
  generation: 1,
  selectedTick: 48,
  latestTick: 48,
  ready: true,
  canRun: true,
  running: false,
  hasSimulation: true,
};

describe('simulation transport history guard', () => {
  test('browses T12 without running, cancels the branch, then runs one step from Latest', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });

    await harness.controller.run(1);

    expect(harness.branchPrompts).toEqual([
      { action: 'run', startTick: 12, latestTick: 48, futureTicks: 36 },
    ]);
    expect(harness.runs).toEqual([]);

    harness.controller.latest();
    expect(harness.selected).toEqual([48]);
    await harness.controller.run(1);
    expect(harness.runs).toEqual([{ tick: 48, count: 1 }]);
  });

  test('requires an explicit T12 branch confirmation before Run N', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });
    harness.branchResult.push(true);

    await harness.controller.run(10);

    expect(harness.confirmBranch).toHaveBeenCalledWith({
      action: 'run',
      startTick: 12,
      latestTick: 48,
      futureTicks: 36,
    });
    expect(harness.runs).toEqual([{ tick: 12, count: 10 }]);
  });

  test('keeps Step at one tick and passes Run N without changing its count', async () => {
    const harness = createHarness(latestAt48);

    await harness.controller.run(1);
    await harness.controller.run(37);

    expect(harness.runs).toEqual([
      { tick: 48, count: 1 },
      { tick: 48, count: 37 },
    ]);
  });

  test('requires confirmation before an edit that would discard later ticks', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });

    await harness.controller.editAtSelectedTick((tick) => harness.edits.push(tick));
    expect(harness.branchPrompts).toEqual([
      { action: 'edit', startTick: 12, latestTick: 48, futureTicks: 36 },
    ]);
    expect(harness.edits).toEqual([]);

    harness.branchResult.push(true);
    await harness.controller.editAtSelectedTick((tick) => harness.edits.push(tick));
    expect(harness.edits).toEqual([12]);
  });

  test('reset can be cancelled or confirmed explicitly', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });

    await harness.controller.reset();
    expect(harness.resetPrompts).toEqual([{ selectedTick: 12 }]);
    expect(harness.resetCount).toBe(0);

    harness.resetResult.push(true);
    await harness.controller.reset();
    expect(harness.resetCount).toBe(1);
  });

  test('asks before resetting an active run at T0 and permits it to advance during confirmation', async () => {
    const harness = createHarness({
      ...latestAt48,
      selectedTick: 0,
      latestTick: 0,
      canRun: false,
      running: true,
    });
    harness.confirmReset.mockImplementationOnce(async () => {
      harness.setState({ selectedTick: 12, latestTick: 12 });
      return true;
    });
    await harness.controller.reset();
    expect(harness.confirmReset).toHaveBeenCalledWith({ selectedTick: 0 });
    expect(harness.resetCount).toBe(1);
    expect(harness.onStaleConfirmation).not.toHaveBeenCalled();
  });

  test('ignores a reset confirmation after the Worker session was replaced', async () => {
    const harness = createHarness(latestAt48);
    harness.confirmReset.mockImplementationOnce(async () => {
      harness.setState({ generation: 2 });
      return true;
    });
    await harness.controller.reset();
    expect(harness.resetCount).toBe(0);
    expect(harness.onStaleConfirmation).toHaveBeenCalledOnce();
  });

  test('discards a confirmation if the Worker generation or selected tick changed', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });
    let resolveConfirmation: (accepted: boolean) => void = () => {};
    harness.confirmBranch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConfirmation = resolve;
        }),
    );
    const pending = harness.controller.run(1);
    harness.setState({ generation: 2 });
    resolveConfirmation(true);

    await pending;
    expect(harness.runs).toEqual([]);
    expect(harness.onStaleConfirmation).toHaveBeenCalledOnce();
  });

  test('discards a branch confirmation if the selected tick changed', async () => {
    const harness = createHarness({ ...latestAt48, selectedTick: 12 });
    let resolveConfirmation: (accepted: boolean) => void = () => {};
    harness.confirmBranch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConfirmation = resolve;
        }),
    );
    const pending = harness.controller.run(1);
    harness.setState({ selectedTick: 13 });
    resolveConfirmation(true);

    await pending;
    expect(harness.runs).toEqual([]);
    expect(harness.onStaleConfirmation).toHaveBeenCalledOnce();
  });
});
