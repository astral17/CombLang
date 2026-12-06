import { describe, expect, test } from 'vitest';

import { SimulationWorkerReplyGate } from './simulation-worker-reply-gate.js';
import type { SimulationWorkerResponse } from './simulation-worker-protocol.js';

describe('simulation Worker reply freshness', () => {
  test('invalidates every old response when the concrete session changes', () => {
    const gate = new SimulationWorkerReplyGate();
    const oldGeneration = gate.beginSession();
    const requestId = gate.nextRequestId();
    const oldResponse: SimulationWorkerResponse = {
      kind: 'ready',
      generation: oldGeneration,
      requestId,
      currentTick: 0,
      oldestTick: 0,
    };
    gate.trackCommandRequest('init', requestId);

    expect(gate.accepts(oldResponse)).toBe(true);
    gate.beginSession();
    expect(gate.accepts(oldResponse)).toBe(false);
  });

  test('keeps latest view requests independent across visible view kinds', () => {
    const gate = new SimulationWorkerReplyGate();
    const generation = gate.beginSession();
    const oldOverviewId = gate.nextRequestId();
    const currentValuesId = gate.nextRequestId();
    gate.trackViewRequest('overview', oldOverviewId);
    gate.trackViewRequest('values', currentValuesId);
    const oldOverview: SimulationWorkerResponse = {
      kind: 'view',
      generation,
      requestId: oldOverviewId,
      view: { kind: 'overview', view: {} as never },
    };
    const values: SimulationWorkerResponse = {
      kind: 'view',
      generation,
      requestId: currentValuesId,
      view: { kind: 'values', view: {} as never },
    };

    expect(gate.accepts(oldOverview)).toBe(true);
    expect(gate.accepts(values)).toBe(true);
    const latestOverviewId = gate.nextRequestId();
    gate.trackViewRequest('overview', latestOverviewId);
    expect(gate.accepts(oldOverview)).toBe(false);
    expect(gate.accepts(values)).toBe(true);
    const newValuesId = gate.nextRequestId();
    gate.trackViewRequest('values', newValuesId);
    expect(gate.accepts(values)).toBe(false);
    expect(gate.accepts({ ...values, requestId: newValuesId })).toBe(true);
  });

  test('rejects late view replies and errors after their context is invalidated', () => {
    const gate = new SimulationWorkerReplyGate();
    const generation = gate.beginSession();
    const requestId = gate.nextRequestId();
    gate.trackViewRequest('schematic-values', requestId);
    const view: SimulationWorkerResponse = {
      kind: 'view',
      generation,
      requestId,
      view: { kind: 'schematic-values', view: {} as never },
    };
    const error: SimulationWorkerResponse = {
      kind: 'error',
      generation,
      requestId,
      operation: 'query',
      message: 'late schematic values failure',
    };

    expect(gate.accepts(view)).toBe(true);
    expect(gate.accepts(error)).toBe(true);
    gate.invalidateViewRequest('schematic-values');
    expect(gate.accepts(view)).toBe(false);
    expect(gate.accepts(error)).toBe(false);
  });

  test('rejects superseded selection, edit, and query errors within the same session', () => {
    const gate = new SimulationWorkerReplyGate();
    const generation = gate.beginSession();
    const oldSelection = gate.nextRequestId();
    const currentSelection = gate.nextRequestId();
    gate.trackCommandRequest('select-tick', currentSelection);
    expect(
      gate.accepts({
        kind: 'selected',
        generation,
        requestId: oldSelection,
        accepted: true,
        tick: 2,
        currentTick: 5,
        oldestTick: 0,
      }),
    ).toBe(false);

    const oldEdit = gate.nextRequestId();
    const currentEdit = gate.nextRequestId();
    gate.trackCommandRequest('edit', currentEdit);
    expect(
      gate.accepts({
        kind: 'edited',
        generation,
        requestId: oldEdit,
        tick: 2,
        currentTick: 5,
        oldestTick: 0,
      }),
    ).toBe(false);
    expect(
      gate.accepts({
        kind: 'error',
        generation,
        requestId: oldEdit,
        operation: 'set-signal',
        message: 'stale edit failure',
      }),
    ).toBe(false);

    const oldQuery = gate.nextRequestId();
    const currentQuery = gate.nextRequestId();
    gate.trackViewRequest('values', currentQuery);
    expect(
      gate.accepts({
        kind: 'error',
        generation,
        requestId: oldQuery,
        operation: 'query',
        message: 'stale query failure',
      }),
    ).toBe(false);
  });
});
