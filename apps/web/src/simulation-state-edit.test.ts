import { describe, expect, test } from 'vitest';

import type { SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import {
  SimulationStateEditController,
  type SimulationStateEditRequest,
  type StateEditInput,
} from './simulation-state-edit.js';

const validInput: StateEditInput = {
  tick: 2,
  networkId: 'network:51',
  signalType: 'virtual',
  signalName: 'signal-A',
  signalQuality: '',
};

function createHarness(
  options: {
    readonly setSignal?: (
      tick: number,
      networkId: NetworkId,
      signal: SignalId,
      value: number,
    ) => number | undefined;
    readonly clearNetwork?: (tick: number, networkId: NetworkId) => number | undefined;
  } = {},
) {
  const requests: SimulationStateEditRequest[] = [];
  const errors: unknown[] = [];
  let pauseCalls = 0;
  let afterPause: (() => void) | undefined;
  const controller = new SimulationStateEditController({
    pause(callback) {
      pauseCalls += 1;
      afterPause = callback;
    },
    setSignal: options.setSignal ?? (() => 42),
    clearNetwork: options.clearNetwork ?? (() => 43),
    onRequest(request) {
      requests.push(request);
    },
    onError(error) {
      errors.push(error);
    },
  });
  return {
    controller,
    requests,
    errors,
    get pauseCalls() {
      return pauseCalls;
    },
    acknowledgePause() {
      const callback = afterPause;
      afterPause = undefined;
      callback?.();
    },
  };
}

describe('simulation state edits', () => {
  test('reports invalid Signal fields before requesting Pause, then captures and applies corrected input', () => {
    const harness = createHarness();
    const invalidName = { ...validInput, signalName: '  ' };
    harness.controller.setSignal(invalidName, 17);
    expect(harness.pauseCalls).toBe(0);
    expect(harness.errors).toHaveLength(1);
    expect(String(harness.errors[0])).toContain('Signal name cannot be empty');

    harness.controller.setSignal({ ...validInput, signalType: 'not-a-signal-type' }, 17);
    expect(harness.pauseCalls).toBe(0);
    expect(harness.errors).toHaveLength(2);

    harness.controller.setSignal({ ...validInput, signalQuality: '\u0000' }, 17);
    expect(harness.pauseCalls).toBe(0);
    expect(harness.errors).toHaveLength(3);

    const submitted = { ...validInput, signalName: 'signal-corrected' };
    harness.controller.setSignal(submitted, 17);
    submitted.tick = 90;
    submitted.networkId = 'network:changed';
    submitted.signalName = 'signal-after-submit';
    expect(harness.pauseCalls).toBe(1);
    expect(harness.requests).toEqual([]);

    harness.acknowledgePause();

    expect(harness.requests).toEqual([
      {
        kind: 'set-signal',
        requestId: 42,
        tick: 2,
        networkId: 'network:51',
        signal: { type: 'virtual', name: 'signal-corrected' },
        value: 17,
      },
    ]);
    expect(harness.errors).toHaveLength(3);
  });

  test('reports deferred set and clear failures without throwing from the Pause response', () => {
    const harness = createHarness({
      setSignal() {
        throw new Error('set-signal rejected');
      },
      clearNetwork() {
        throw new Error('clear-network rejected');
      },
    });

    harness.controller.setSignal(validInput, 17);
    expect(() => harness.acknowledgePause()).not.toThrow();
    expect(String(harness.errors.at(-1))).toContain('set-signal rejected');

    harness.controller.clearNetwork({ tick: 3, networkId: 'network:52' });
    expect(() => harness.acknowledgePause()).not.toThrow();
    expect(String(harness.errors.at(-1))).toContain('clear-network rejected');
    expect(harness.requests).toEqual([]);
  });

  test('validates while already paused and keeps Remove as an explicit zero edit', () => {
    const requests: SimulationStateEditRequest[] = [];
    const errors: unknown[] = [];
    let pauseCalls = 0;
    const controller = new SimulationStateEditController({
      pause(callback) {
        pauseCalls += 1;
        callback();
      },
      setSignal: () => 71,
      clearNetwork: () => 72,
      onRequest(request) {
        requests.push(request);
      },
      onError(error) {
        errors.push(error);
      },
    });

    controller.setSignal({ ...validInput, signalName: '' }, 1);
    expect(pauseCalls).toBe(0);
    expect(errors).toHaveLength(1);
    expect(requests).toEqual([]);

    controller.setSignal(validInput, 0);
    expect(pauseCalls).toBe(1);
    expect(requests).toEqual([
      {
        kind: 'set-signal',
        requestId: 71,
        tick: 2,
        networkId: 'network:51',
        signal: { type: 'virtual', name: 'signal-A' },
        value: 0,
      },
    ]);
    expect(errors).toHaveLength(1);
  });

  test('keeps clear targets captured and drops deferred edits after session invalidation', () => {
    let clearRequest: SimulationStateEditRequest | undefined;
    const harness = createHarness({
      clearNetwork(tick, networkId) {
        clearRequest = { kind: 'clear-network', requestId: 51, tick, networkId };
        return 51;
      },
    });

    harness.controller.clearNetwork({ tick: 4, networkId: 'network:51' });
    harness.controller.invalidate();
    harness.acknowledgePause();
    expect(clearRequest).toBeUndefined();

    harness.controller.setSignal(validInput, 9);
    harness.controller.invalidate();
    harness.acknowledgePause();
    expect(harness.requests).toEqual([]);
    expect(clearRequest).toBeUndefined();
  });

  test('submits a clear target captured before Pause and does not reread the changed input', () => {
    const harness = createHarness();
    const target = { tick: 4, networkId: 'network:51' };
    harness.controller.clearNetwork(target);
    target.tick = 90;
    target.networkId = 'network:changed';
    harness.acknowledgePause();

    expect(harness.requests).toEqual([
      {
        kind: 'clear-network',
        requestId: 43,
        tick: 4,
        networkId: 'network:51',
      },
    ]);
  });

  test('validates values and Network IDs before deferring', () => {
    const harness = createHarness();
    harness.controller.setSignal(validInput, Number.NaN);
    harness.controller.clearNetwork({ tick: -1, networkId: 'network:51' });
    harness.controller.clearNetwork({ tick: 1, networkId: '' });

    expect(harness.pauseCalls).toBe(0);
    expect(harness.errors).toHaveLength(3);
  });
});
