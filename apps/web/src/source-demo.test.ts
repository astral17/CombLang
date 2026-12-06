import { describe, expect, test } from 'vitest';
import { signal } from '@comblang/factorio';

import { compileSource } from './compile-source.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { SourceSimulationController } from './source-demo.js';

describe('source-driven live preview controller', () => {
  test('keeps the public timeline cloneable while retaining a zero-copy Worker view', () => {
    const compiled = compileSource({
      path: 'cloneable-timeline.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += input + 0;`,
    });
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    controller.stepFrom(0, 2);

    const snapshot = structuredClone(controller.timeline);
    expect(Array.isArray(controller.timeline)).toBe(true);
    expect(snapshot.map(({ tick }) => tick)).toEqual([0, 1, 2]);
    expect(controller.timelineView).toHaveLength(3);
  });

  test('keeps source-facing Network names available for display', () => {
    const compiled = compileSource({
      path: 'network-labels.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += input + 0;`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const inputId = artifact.execution.network('input').id;
    const input = controller.timeline[0]!.networks.find(({ id }) => id === inputId);

    expect(input).toMatchObject({ displayName: 'input' });
    expect(input?.name).toBeDefined();
  });

  test('labels generated function-local Networks from their source alias and call path', () => {
    const compiled = compileSource({
      path: 'network-labels.factorio.ts',
      text: `function Scale(input: Readonly<Network>): Network {
  const scaled = input * 2;
  return scaled;
}
const input = new Network();
const middle = Scale(input);`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const scaledAlias = compiled.plan?.networkAliases?.find(({ name }) => name === 'scaled');
    if (scaledAlias === undefined) throw new Error('Expected the Scale-local Network alias.');
    const generatedId = artifact.execution.network('scaled').id;
    const generated = controller.timeline[0]!.networks.find(({ id }) => id === generatedId);

    expect(generated?.displayName).toContain('scaled');
    expect(generated?.displayName).not.toMatch(/^\$combinator:/);
    expect(scaledAlias.instancePath.length).toBeGreaterThan(0);
    expect(
      controller.timeline[0]!.networks.every(({ displayName }) => !displayName?.startsWith('$')),
    ).toBe(true);
  });

  test.each([
    [undefined, 'normal'],
    ['normal', undefined],
  ] as const)(
    'reads equivalent normal quality after editing %s and querying %s',
    (written, queried) => {
      const compiled = compileSource({
        path: 'quality-timeline.factorio.ts',
        text: `const input = new Network();
const output = new Network();
output += input + 0;`,
      });
      expect(compiled.compilerDiagnostics).toEqual([]);
      const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
      const controller = new SourceSimulationController(artifact);
      const input = controller.timeline[0]!.networks.find(
        ({ id }) => id === artifact.execution.network('input').id,
      )!;
      controller.setSignalAt(0, input.id, signal('virtual', 'signal-A', written), 9);
      expect(controller.signalValueAt(0, input.name, signal('virtual', 'signal-A', queried))).toBe(
        9,
      );
      for (const distinct of [
        signal('virtual', 'signal-A', 'rare'),
        signal('virtual', 'signal-A', 'uncommon'),
        signal('item', 'signal-A'),
        signal('virtual', 'signal-B'),
      ]) {
        expect(controller.signalValueAt(0, input.name, distinct)).toBe(0);
      }
    },
  );

  test('simulates a transferred producer output from the canonical resolved artifact', () => {
    const compiled = compileSource({
      path: 'resolved-preview.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += input + 1;`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    expect(compiled.resolvedCircuit).toBeDefined();

    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const input = controller.timeline[0]!.networks.find(({ name }) => name === 'input')!;
    controller.setSignalAt(0, input.id, signal('virtual', 'signal-A'), 7);
    controller.stepFrom(0, 1);

    expect(controller.signalValueAt(1, 'output', signal('virtual', 'signal-A'))).toBe(8);
    expect(controller.timeline[1]?.networks.find(({ name }) => name === 'output')?.signals).toEqual(
      [{ signal: { type: 'virtual', name: 'signal-A' }, value: 8 }],
    );
  });

  test.each([
    [undefined, 'normal'],
    ['normal', undefined],
  ] as const)(
    'replaces and deletes %s through %s without mutating saved feedback history',
    (initialQuality, editQuality) => {
      const compiled = compileSource({
        path: 'quality-feedback.factorio.ts',
        text: `const cell = new Network();
cell += cell + 0;`,
      });
      expect(compiled.compilerDiagnostics).toEqual([]);
      const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
      const controller = new SourceSimulationController(artifact);
      const cell = controller.timeline[0]!.networks.find(
        ({ id }) => id === artifact.execution.network('cell').id,
      )!;
      const normal = signal('virtual', 'signal-A');
      const explicitNormal = signal('virtual', 'signal-A', 'normal');
      const rare = signal('virtual', 'signal-A', 'rare');
      const uncommon = signal('virtual', 'signal-A', 'uncommon');
      controller.setSignalAt(0, cell.id, signal('virtual', 'signal-A', initialQuality), 9);
      controller.setSignalAt(0, cell.id, rare, 11);
      controller.setSignalAt(0, cell.id, uncommon, 3);
      controller.stepFrom(0, 2);
      const saved = controller.timeline.slice();
      const before = structuredClone(saved);
      for (const tick of [0, 1, 2]) {
        expect(controller.signalValueAt(tick, cell.name, normal)).toBe(9);
        expect(controller.signalValueAt(tick, cell.name, explicitNormal)).toBe(9);
        expect(controller.signalValueAt(tick, cell.name, rare)).toBe(11);
        expect(controller.signalValueAt(tick, cell.name, uncommon)).toBe(3);
      }
      controller.setSignalAt(2, cell.id, signal('virtual', 'signal-A', editQuality), 13);
      const replaced = controller.timeline[2]!.networks.find(({ id }) => id === cell.id)!;
      expect(replaced.signals).toHaveLength(3);
      expect(replaced.signals.map(({ value }) => value).sort((a, b) => a - b)).toEqual([3, 11, 13]);
      expect(controller.signalValueAt(2, cell.name, normal)).toBe(13);
      expect(controller.signalValueAt(2, cell.name, explicitNormal)).toBe(13);
      controller.stepFrom(2);
      expect(controller.signalValueAt(3, cell.name, normal)).toBe(13);
      controller.setSignalAt(3, cell.id, signal('virtual', 'signal-A', initialQuality), 0);
      controller.stepFrom(3);
      for (const tick of [3, 4]) {
        expect(controller.signalValueAt(tick, cell.name, normal)).toBe(0);
        expect(controller.signalValueAt(tick, cell.name, explicitNormal)).toBe(0);
        expect(controller.signalValueAt(tick, cell.name, rare)).toBe(11);
        expect(controller.signalValueAt(tick, cell.name, uncommon)).toBe(3);
        expect(
          controller.timeline[tick]!.networks.find(({ id }) => id === cell.id)!.signals,
        ).toHaveLength(2);
        expect(controller.signalValueAt(tick, cell.name, signal('virtual', 'signal-B'))).toBe(0);
      }
      controller.stepFrom(1, 2);
      expect(controller.timeline.map(({ tick }) => tick)).toEqual([0, 1, 2, 3]);
      expect(controller.signalValueAt(3, cell.name, explicitNormal)).toBe(9);
      expect(controller.signalValueAt(3, cell.name, rare)).toBe(11);
      expect(controller.signalValueAt(3, cell.name, uncommon)).toBe(3);
      expect(saved).toEqual(before);
    },
  );

  test('preserves missing Network/Signal zeros and invalid tick/edit errors with real timeline samples', () => {
    const compiled = compileSource({
      path: 'quality-boundaries.factorio.ts',
      text: 'const cell = new Network(); cell += cell + 0;',
    });
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const A = signal('virtual', 'signal-A', 'normal');
    expect(controller.signalValueAt(0, 'missing', A)).toBe(0);
    expect(controller.signalValueAt(0, 'cell', A)).toBe(0);
    expect(() => controller.signalValueAt(1, 'cell', A)).toThrow(
      'Tick 1 is not present in the timeline.',
    );
    expect(() => controller.stepFrom(0, 0)).toThrow(
      'Simulation step count must be a positive safe integer.',
    );
    expect(() =>
      controller.setSignalAt(
        0,
        'missing' as ReturnType<typeof artifact.execution.network>['id'],
        A,
        9,
      ),
    ).toThrow('Unknown timeline Network: missing');
    expect(controller.timeline).toHaveLength(1);
    expect(controller.timeline[0]!.networks.every(({ signals }) => signals.length === 0)).toBe(
      true,
    );
  });

  test('drives the homepage circuit and records both output buses at the selected tick', () => {
    const compiled = compileSource({
      path: 'homepage-preview.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network<R>();
const scaled = input * 5 + 1;
const biased = scaled + 5;
const threshold = new Network();
threshold += CC(40 * A);
const output = new Network();
const mirror = new Network();
IF(biased[A] > threshold[A], biased[A]).to(output, mirror);`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const input = controller.timeline[0]!.networks.find(({ name }) => name === 'input')!;
    controller.setSignalAt(0, input.id, signal('virtual', 'signal-A'), 7);
    controller.stepFrom(0, 4);

    expect(controller.signalValueAt(4, 'output', signal('virtual', 'signal-A'))).toBe(41);
    expect(controller.signalValueAt(4, 'mirror', signal('virtual', 'signal-A'))).toBe(41);
    expect(
      controller.timeline[4]?.networks
        .filter(({ name }) => name === 'output' || name === 'mirror')
        .map(({ name, signals }) => [name, signals]),
    ).toEqual([
      ['output', [{ signal: { type: 'virtual', name: 'signal-A' }, value: 41 }]],
      ['mirror', [{ signal: { type: 'virtual', name: 'signal-A' }, value: 41 }]],
    ]);
  });

  test('simulates a NetworkSignal-authored circuit and reads blueprint JSON from its artifact', () => {
    const A = signal('virtual', 'signal-A');
    const compiled = compileSource({
      path: 'network-signal-preview.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Scale(value: NetworkSignal): Network {
  const output = new Network();
  output += value.network + 1;
  return output;
}
const input = new Network();
const output = Scale(input[A]);`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    expect(compiled.plan!.capabilityUses).toMatchObject([
      { capability: 'readonly', parameter: 'value', network: 'input' },
    ]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    expect(artifact.blueprint.blueprint.entities).toHaveLength(1);

    const controller = new SourceSimulationController(artifact);
    const input = controller.timeline[0]!.networks.find(({ name }) => name === 'input')!;
    controller.setSignalAt(0, input.id, A, 5);
    controller.stepFrom(0, 1);
    expect(controller.signalValueAt(1, 'output', A)).toBe(6);
  });

  test('simulates source MemoCell fan-out and feedback from its owning artifact', () => {
    const compiled = compileSource({
      path: 'memo-take.factorio.ts',
      text: `const SIGNAL_A = Signal("virtual", "signal-A");
const SIGNAL_B = Signal("virtual", "signal-B");
function MemoCell(input: Readonly<Network>): Network {
  let out = new Network(), mem = new Network();
  to(out, mem) += input + 0;
  to(out, mem) += when(input == 0 && mem != 0).then(mem);
  return out;
}
let input = CC(5 * SIGNAL_A, 3 * SIGNAL_B);
let output = MemoCell(input);
output.take(MemoCell(input * 2));`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const outputTransfer = compiled.plan!.networkTransfers?.[0];
    if (outputTransfer === undefined) throw new Error('Expected the MemoCell output transfer.');
    const outputHandle = artifact.execution.network(outputTransfer.destination);
    const outputName = controller.timeline[0]!.networks.find(
      ({ id }) => id === outputHandle.id,
    )?.name;
    if (outputName === undefined) throw new Error('Expected a visible MemoCell output Network.');

    expect(artifact.execution.circuit.graph.producers).toHaveLength(6);
    expect(artifact.blueprint.blueprint.entities).toHaveLength(6);
    expect(controller.timeline[0]?.networks.every(({ signals }) => signals.length === 0)).toBe(
      true,
    );
    controller.stepFrom(0, 4);
    expect(controller.signalValueAt(4, outputName, signal('virtual', 'signal-A'))).toBe(15);
    expect(controller.signalValueAt(4, outputName, signal('virtual', 'signal-B'))).toBe(9);
  });

  test('starts at zero, branches edited history, clears, and resets the live source simulation', () => {
    const compiled = compileSource({
      path: 'scale.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += input * 2;`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact);
    const input = controller.timeline[0]!.networks.find(({ name }) => name === 'input')!;
    const output = controller.timeline[0]!.networks.find(({ name }) => name === 'output')!;
    const A = signal('virtual', 'signal-A');

    expect(controller.timeline).toHaveLength(1);
    expect(controller.timeline[0]?.tick).toBe(0);
    expect(controller.timeline[0]?.networks.every(({ signals }) => signals.length === 0)).toBe(
      true,
    );

    controller.setSignalAt(0, input.id, A, 3);
    expect(controller.signalValueAt(0, 'input', A)).toBe(3);
    controller.stepFrom(0, 1);
    expect(controller.signalValueAt(1, 'output', A)).toBe(6);

    controller.setSignalAt(0, input.id, A, 4);
    expect(controller.timeline.map(({ tick }) => tick)).toEqual([0]);
    controller.stepFrom(0, 1);
    expect(controller.signalValueAt(1, 'output', A)).toBe(8);

    controller.clearNetworkAt(1, output.id);
    expect(controller.signalValueAt(1, 'output', A)).toBe(0);
    controller.reset();
    expect(controller.timeline).toHaveLength(1);
    expect(controller.signalValueAt(0, 'input', A)).toBe(0);

    const legendaryA = signal('virtual', 'signal-A', 'legendary');
    controller.setSignalAt(0, input.id, legendaryA, 9);
    expect(controller.signalValueAt(0, 'input', legendaryA)).toBe(9);
    expect(controller.signalValueAt(0, 'input', A)).toBe(0);
  });

  test('retains the configured recent range and rebases only from retained ticks', () => {
    const compiled = compileSource({
      path: 'bounded-history.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += input + 1;`,
    });
    expect(compiled.compilerDiagnostics).toEqual([]);
    const artifact = createSourceCircuitArtifact(compiled.plan!, compiled.resolvedCircuit);
    const controller = new SourceSimulationController(artifact, {
      historyRetentionBudget: { maxTicks: 3, maxRecords: 100 },
    });
    const input = controller.timeline[0]!.networks.find(({ name }) => name === 'input')!;
    const A = signal('virtual', 'signal-A');

    controller.setSignalAt(0, input.id, A, 3);
    controller.stepFrom(0, 5);
    expect(controller.timeline.map(({ tick }) => tick)).toEqual([3, 4, 5]);
    expect(controller.oldestTick).toBe(3);
    expect(controller.currentTick).toBe(5);
    expect(() => controller.stepFrom(2)).toThrow('Tick 2 is not present in the timeline.');
    expect(() => controller.setSignalAt(2, input.id, A, 9)).toThrow(
      'Tick 2 is not present in the timeline.',
    );
    expect(controller.currentTick).toBe(5);

    const [third, fourth, fifth] = controller.timeline;
    const retainedBeforeEdit = structuredClone([third, fourth, fifth]);
    controller.setSignalAt(4, input.id, A, 7);
    expect(controller.timeline.map(({ tick }) => tick)).toEqual([3, 4]);
    expect(controller.timeline[0]).toEqual(retainedBeforeEdit[0]);
    expect(controller.signalValueAt(4, input.name, A)).toBe(7);
    expect(controller.retainedRecordCount).toBe(
      controller.timeline.reduce(
        (total, sample) =>
          total +
          sample.networks.length +
          sample.networks.reduce((sum, network) => sum + network.signals.length, 0),
        0,
      ),
    );
    controller.stepFrom(4, 2);
    expect(controller.timeline.map(({ tick }) => tick)).toEqual([4, 5, 6]);
    expect(controller.oldestTick).toBe(4);
    controller.reset();
    expect(controller.timeline.map(({ tick }) => tick)).toEqual([0]);
    expect(controller.oldestTick).toBe(0);
    expect(controller.retainedRecordCount).toBe(artifact.execution.circuit.ir.networks.length);
    expect([third, fourth, fifth]).toEqual(retainedBeforeEdit);
  });
});
