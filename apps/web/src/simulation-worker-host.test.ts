import { signal } from '@comblang/factorio';
import { compileSource } from './compile-source.js';
import { describe, expect, test } from 'vitest';

import { SimulationWorkerHost } from './simulation-worker-host.js';
import type { SimulationHistoryRetentionBudget } from './simulation-history-buffer.js';
import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from './simulation-worker-protocol.js';

function fixture(
  sourceText = `const input = new Network();
const output = new Network();
output += input + 1;`,
) {
  const compiled = compileSource({
    path: 'worker-live-simulation.factorio.ts',
    text: sourceText,
  });
  if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
    throw new Error('Expected a serializable direct plan and matching resolved circuit.');
  return { plan: compiled.plan, resolvedCircuit: compiled.resolvedCircuit };
}

function makeHost(
  yieldToMessages = () => Promise.resolve(),
  sourceText?: string,
  historyRetentionBudget?: Partial<SimulationHistoryRetentionBudget>,
) {
  const responses: SimulationWorkerResponse[] = [];
  const host = new SimulationWorkerHost((response) => responses.push(response), {
    yieldToMessages,
    ...(historyRetentionBudget === undefined ? {} : { historyRetentionBudget }),
  });
  const input = fixture(sourceText);
  const send = (request: SimulationWorkerRequest) => host.receive(request);
  send({ kind: 'init', generation: 1, requestId: 1, ...structuredClone(input) });
  expect(responses.at(-1)).toMatchObject({ kind: 'ready', currentTick: 0, oldestTick: 0 });
  return { host, responses, send, input };
}

describe('dedicated live simulation Worker host', () => {
  test('runs Each feedback with one-tick latency and branches from an edited old snapshot', () => {
    const { responses, send } = makeHost(
      undefined,
      `const cell = new Network();
cell += cell + 1;`,
    );
    send({
      kind: 'query',
      generation: 1,
      requestId: 2,
      query: { kind: 'networks', offset: 0, limit: 50 },
    });
    const page = responses.at(-1);
    if (page?.kind !== 'view' || page.view.kind !== 'networks')
      throw new Error('Expected a bounded Network metadata page.');
    const cell = page.view.page.networks.find(({ displayName }) => displayName === 'cell');
    if (cell === undefined) throw new Error('Expected the feedback Network.');
    const signalA = signal('virtual', 'signal-A');

    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 3,
      tick: 0,
      networkId: cell.id,
      signal: signalA,
      value: 1,
    });
    send({
      kind: 'query',
      generation: 1,
      requestId: 4,
      query: {
        kind: 'values',
        tick: 0,
        networkId: cell.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: {
        kind: 'values',
        view: { state: 'observed', tick: 0, signals: [signalA], values: [[1]] },
      },
    });

    send({ kind: 'run', generation: 1, requestId: 5, mode: 'finite', tick: 0, count: 3 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 3, completed: 3 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 6,
      query: {
        kind: 'schematic-values',
        tick: 3,
        networkId: cell.id,
        filter: '',
        offset: 0,
        limit: 50,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: {
        kind: 'schematic-values',
        view: { state: 'observed', tick: 3, rows: [{ signal: signalA, value: 4 }] },
      },
    });

    send({ kind: 'select-tick', generation: 1, requestId: 7, tick: 1 });
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 8,
      tick: 1,
      networkId: cell.id,
      signal: signalA,
      value: 9,
    });
    expect(responses.at(-1)).toMatchObject({ kind: 'edited', currentTick: 1, tick: 1 });
    send({ kind: 'run', generation: 1, requestId: 9, mode: 'finite', tick: 1, count: 2 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 3, completed: 2 });

    for (const [requestId, tick, value] of [
      [10, 2, 10],
      [11, 3, 11],
    ] as const) {
      send({
        kind: 'query',
        generation: 1,
        requestId,
        query: {
          kind: 'schematic-values',
          tick,
          networkId: cell.id,
          filter: '',
          offset: 0,
          limit: 50,
        },
      });
      expect(responses.at(-1)).toMatchObject({
        kind: 'view',
        view: {
          kind: 'schematic-values',
          view: { state: 'observed', tick, rows: [{ signal: signalA, value }] },
        },
      });
    }
    send({ kind: 'select-tick', generation: 1, requestId: 12, tick: 4 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: false, tick: 4 });
  });

  test('owns execution, edits exact Signal identity, branches old ticks, and pages values', () => {
    const { responses, send } = makeHost();
    send({
      kind: 'query',
      generation: 1,
      requestId: 2,
      query: { kind: 'networks', offset: 0, limit: 50 },
    });
    const page = responses.at(-1);
    if (page?.kind !== 'view' || page.view.kind !== 'networks')
      throw new Error('Expected a bounded Network metadata page.');
    const input = page.view.page.networks.find(({ displayName }) => displayName === 'input');
    const output = page.view.page.networks.find(({ displayName }) => displayName === 'output');
    if (input === undefined || output === undefined) throw new Error('Expected source Networks.');

    send({
      kind: 'query',
      generation: 1,
      requestId: 3,
      query: {
        kind: 'schematic-values',
        tick: 0,
        networkId: output.id,
        filter: '',
        offset: 0,
        limit: 50,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'schematic-values', view: { state: 'empty', tick: 0, rows: [] } },
    });

    const editedSignal = signal('virtual', 'signal-A', 'rare');
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 4,
      tick: 0,
      networkId: input.id,
      signal: editedSignal,
      value: 13,
    });
    expect(responses.at(-1)).toMatchObject({ kind: 'edited', tick: 0, currentTick: 0 });
    send({ kind: 'run', generation: 1, requestId: 5, mode: 'finite', tick: 0, count: 3 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 3, completed: 3 });

    send({
      kind: 'query',
      generation: 1,
      requestId: 6,
      query: {
        kind: 'schematic-values',
        tick: 1,
        networkId: output.id,
        filter: 'signal-A@rare',
        offset: 0,
        limit: 50,
      },
    });
    const values = responses.at(-1);
    expect(values).toMatchObject({
      kind: 'view',
      view: {
        kind: 'schematic-values',
        view: {
          state: 'observed',
          tick: 1,
          total: 1,
          rows: [{ signal: editedSignal, value: 14 }],
        },
      },
    });

    send({ kind: 'select-tick', generation: 1, requestId: 7, tick: 1 });
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 8,
      tick: 1,
      networkId: input.id,
      signal: editedSignal,
      value: 20,
    });
    expect(responses.at(-1)).toMatchObject({ kind: 'edited', tick: 1, currentTick: 1 });
    send({ kind: 'clear-network', generation: 1, requestId: 9, tick: 1, networkId: output.id });
    send({
      kind: 'query',
      generation: 1,
      requestId: 10,
      query: {
        kind: 'schematic-values',
        tick: 1,
        networkId: output.id,
        filter: '',
        offset: 0,
        limit: 50,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'schematic-values', view: { state: 'empty', tick: 1, rows: [] } },
    });
    send({ kind: 'select-tick', generation: 1, requestId: 11, tick: 3 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: false, tick: 3 });
  });

  test('selects old/latest ticks, bounds value views, and reports the branch boundary and reset', () => {
    const { responses, send } = makeHost();
    send({
      kind: 'query',
      generation: 1,
      requestId: 2,
      query: { kind: 'networks', offset: 0, limit: 50 },
    });
    const networkPage = responses.at(-1);
    if (networkPage?.kind !== 'view' || networkPage.view.kind !== 'networks')
      throw new Error('Expected the bounded Network page.');
    const input = networkPage.view.page.networks.find(({ displayName }) => displayName === 'input');
    const output = networkPage.view.page.networks.find(
      ({ displayName }) => displayName === 'output',
    );
    if (input === undefined || output === undefined) throw new Error('Expected source Networks.');

    const A = signal('virtual', 'signal-A');
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 3,
      tick: 0,
      networkId: input.id,
      signal: A,
      value: 4,
    });
    send({ kind: 'run', generation: 1, requestId: 4, mode: 'finite', tick: 0, count: 4 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 4, completed: 4 });

    send({ kind: 'select-tick', generation: 1, requestId: 5, tick: 0 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: true, tick: 0 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 6,
      query: {
        kind: 'values',
        tick: 0,
        networkId: input.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'values', view: { state: 'observed', tick: 0, values: [[4]] } },
    });
    send({ kind: 'select-tick', generation: 1, requestId: 7, tick: 4 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: true, tick: 4 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 8,
      query: {
        kind: 'values',
        tick: 4,
        networkId: output.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    const latestValues = responses.at(-1);
    expect(latestValues).toMatchObject({
      kind: 'view',
      view: { kind: 'values', view: { tick: 4 } },
    });
    if (latestValues?.kind !== 'view' || latestValues.view.kind !== 'values')
      throw new Error('Expected the latest Values matrix.');
    expect(latestValues.view.view.values.length).toBeLessThanOrEqual(16);
    expect(latestValues.view.view.signals.length).toBeLessThanOrEqual(32);

    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 9,
      tick: 1,
      networkId: input.id,
      signal: A,
      value: 7,
    });
    send({ kind: 'select-tick', generation: 1, requestId: 10, tick: 2 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: false, tick: 2 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 11,
      query: {
        kind: 'values',
        tick: 2,
        networkId: output.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'values', view: { state: 'unavailable', unavailableReason: 'tick' } },
    });

    send({ kind: 'run', generation: 1, requestId: 12, mode: 'finite', tick: 1, count: 1 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 2, completed: 1 });
    send({ kind: 'select-tick', generation: 1, requestId: 13, tick: 2 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: true, tick: 2 });

    send({ kind: 'reset', generation: 2, requestId: 14 });
    send({
      kind: 'query',
      generation: 2,
      requestId: 15,
      query: {
        kind: 'values',
        tick: 0,
        networkId: input.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'values', view: { state: 'observed', tick: 0, values: [[]] } },
    });
    expect(responses).toHaveLength(19);
  });

  test('evicts old ticks, rejects stale commands without mutation, and reports the retained range', () => {
    const { responses, send } = makeHost(undefined, undefined, { maxTicks: 3, maxRecords: 100 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 2,
      query: { kind: 'networks', offset: 0, limit: 50 },
    });
    const page = responses.at(-1);
    if (page?.kind !== 'view' || page.view.kind !== 'networks')
      throw new Error('Expected the bounded Network page.');
    const input = page.view.page.networks.find(({ displayName }) => displayName === 'input');
    const output = page.view.page.networks.find(({ displayName }) => displayName === 'output');
    if (input === undefined || output === undefined) throw new Error('Expected source Networks.');

    const A = signal('virtual', 'signal-A');
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 3,
      tick: 0,
      networkId: input.id,
      signal: A,
      value: 6,
    });
    send({ kind: 'run', generation: 1, requestId: 4, mode: 'finite', tick: 0, count: 5 });
    expect(responses.at(-1)).toMatchObject({
      kind: 'run-complete',
      currentTick: 5,
      oldestTick: 3,
      completed: 5,
    });

    send({
      kind: 'query',
      generation: 1,
      requestId: 5,
      query: {
        kind: 'values',
        tick: 5,
        networkId: output.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    const beforeRejectedCommands = responses.at(-1);
    if (beforeRejectedCommands?.kind !== 'view' || beforeRejectedCommands.view.kind !== 'values')
      throw new Error('Expected latest Values before stale commands.');
    const beforeRejectedValues = beforeRejectedCommands.view.view;

    send({ kind: 'select-tick', generation: 1, requestId: 6, tick: 2 });
    expect(responses.at(-1)).toMatchObject({
      kind: 'selected',
      accepted: false,
      tick: 2,
      currentTick: 5,
      oldestTick: 3,
      reason: 'Tick T2 is no longer retained. Available ticks: T3–T5.',
    });
    send({ kind: 'run', generation: 1, requestId: 7, mode: 'finite', tick: 2, count: 1 });
    expect(responses.at(-1)).toMatchObject({
      kind: 'error',
      operation: 'run',
      currentTick: 5,
      oldestTick: 3,
      tick: 2,
      message: 'Tick T2 is no longer retained. Available ticks: T3–T5.',
    });
    send({
      kind: 'set-signal',
      generation: 1,
      requestId: 8,
      tick: 2,
      networkId: input.id,
      signal: A,
      value: 99,
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'error',
      operation: 'set-signal',
      currentTick: 5,
      oldestTick: 3,
      tick: 2,
    });
    send({
      kind: 'clear-network',
      generation: 1,
      requestId: 9,
      tick: 2,
      networkId: input.id,
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'error',
      operation: 'clear-network',
      currentTick: 5,
      oldestTick: 3,
      tick: 2,
    });
    send({
      kind: 'query',
      generation: 1,
      requestId: 10,
      query: {
        kind: 'values',
        tick: 2,
        networkId: output.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'values', view: { state: 'unavailable', unavailableReason: 'tick' } },
    });
    send({
      kind: 'query',
      generation: 1,
      requestId: 11,
      query: {
        kind: 'values',
        tick: 5,
        networkId: output.id,
        networkOffset: 0,
        signalOffset: 0,
      },
    });
    const afterRejectedCommands = responses.at(-1);
    if (afterRejectedCommands?.kind !== 'view' || afterRejectedCommands.view.kind !== 'values')
      throw new Error('Expected latest Values after stale commands.');
    expect(afterRejectedCommands.view.view).toEqual(beforeRejectedValues);

    send({ kind: 'select-tick', generation: 1, requestId: 12, tick: 5 });
    expect(responses.at(-1)).toMatchObject({ kind: 'selected', accepted: true, oldestTick: 3 });
    send({ kind: 'run', generation: 1, requestId: 13, mode: 'finite', tick: 5, count: 1 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-complete', currentTick: 6, oldestTick: 4 });
    send({ kind: 'reset', generation: 2, requestId: 14 });
    expect(responses.at(-1)).toMatchObject({ kind: 'reset', currentTick: 0, oldestTick: 0 });
  });

  test('yields between bounded run chunks so Pause acknowledges a completed tick boundary', async () => {
    const yields: (() => void)[] = [];
    const { responses, send } = makeHost(
      () => new Promise<void>((resolve) => yields.push(resolve)),
    );
    const runId = 2;
    send({ kind: 'run', generation: 1, requestId: runId, mode: 'finite', tick: 0, count: 20 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-progress', currentTick: 8, completed: 8 });

    send({ kind: 'pause', generation: 1, requestId: 3, runId });
    yields.shift()?.();
    await Promise.resolve();
    expect(responses.at(-1)).toMatchObject({ kind: 'paused', runId, currentTick: 8, completed: 8 });
  });

  test('continues a paused run after old snapshots have been evicted', async () => {
    const yields: (() => void)[] = [];
    const { responses, send } = makeHost(
      () => new Promise<void>((resolve) => yields.push(resolve)),
      undefined,
      { maxTicks: 3, maxRecords: 100 },
    );
    send({ kind: 'run', generation: 1, requestId: 2, mode: 'continuous', tick: 0 });
    expect(responses.at(-1)).toMatchObject({
      kind: 'run-progress',
      currentTick: 8,
      oldestTick: 6,
      completed: 8,
    });

    send({ kind: 'pause', generation: 1, requestId: 3, runId: 2 });
    yields.shift()?.();
    await Promise.resolve();
    expect(responses.at(-1)).toMatchObject({
      kind: 'paused',
      currentTick: 8,
      oldestTick: 6,
      completed: 8,
    });

    send({ kind: 'run', generation: 1, requestId: 4, mode: 'finite', tick: 8, count: 3 });
    expect(responses.at(-1)).toMatchObject({
      kind: 'run-complete',
      currentTick: 11,
      oldestTick: 9,
      completed: 3,
    });
  });

  test('does not queue a second run and rejects late session output after replacement', async () => {
    const yields: (() => void)[] = [];
    const { responses, send, input } = makeHost(
      () => new Promise<void>((resolve) => yields.push(resolve)),
    );
    send({ kind: 'run', generation: 1, requestId: 2, mode: 'continuous', tick: 0 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-progress', currentTick: 8 });
    send({ kind: 'run', generation: 1, requestId: 3, mode: 'finite', tick: 8, count: 1 });
    expect(responses.at(-1)).toMatchObject({ kind: 'error', operation: 'run' });

    const priorLength = responses.length;
    send({ kind: 'init', generation: 2, requestId: 4, ...input });
    expect(responses.at(-1)).toMatchObject({ kind: 'ready', generation: 2, currentTick: 0 });
    yields.shift()?.();
    await Promise.resolve();
    expect(responses.slice(priorLength).filter(({ generation }) => generation === 1)).toEqual([]);
  });

  test('reset advances session identity and returns to the all-zero T0 snapshot', () => {
    const { responses, send } = makeHost();
    send({ kind: 'reset', generation: 2, requestId: 2 });
    expect(responses.at(-1)).toMatchObject({ kind: 'reset', generation: 2, currentTick: 0 });
    send({
      kind: 'query',
      generation: 1,
      requestId: 3,
      query: { kind: 'networks', offset: 0, limit: 10 },
    });
    expect(responses.at(-1)).toMatchObject({ kind: 'reset', generation: 2 });
    send({
      kind: 'query',
      generation: 2,
      requestId: 4,
      query: { kind: 'networks', offset: 0, limit: 10 },
    });
    const networks = responses.at(-1);
    if (networks?.kind !== 'view' || networks.view.kind !== 'networks')
      throw new Error('Expected the reset Network metadata page.');
    const output = networks.view.page.networks.find(({ displayName }) => displayName === 'output');
    if (output === undefined) throw new Error('Expected the reset output Network.');
    send({
      kind: 'query',
      generation: 2,
      requestId: 5,
      query: {
        kind: 'schematic-values',
        tick: 0,
        networkId: output.id,
        filter: '',
        offset: 0,
        limit: 50,
      },
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'view',
      view: { kind: 'schematic-values', view: { state: 'empty', tick: 0, rows: [] } },
    });
  });

  test('reset during a yielded run invalidates its next chunk and keeps the zero snapshot', async () => {
    const yields: (() => void)[] = [];
    const { responses, send } = makeHost(
      () => new Promise<void>((resolve) => yields.push(resolve)),
    );
    send({ kind: 'run', generation: 1, requestId: 2, mode: 'finite', tick: 0, count: 100 });
    expect(responses.at(-1)).toMatchObject({ kind: 'run-progress', currentTick: 8 });

    const responseCount = responses.length;
    send({ kind: 'reset', generation: 2, requestId: 3 });
    expect(responses.at(-1)).toMatchObject({ kind: 'reset', generation: 2, currentTick: 0 });
    yields.shift()?.();
    await Promise.resolve();
    expect(responses.slice(responseCount).filter(({ generation }) => generation === 1)).toEqual([]);
  });
});
