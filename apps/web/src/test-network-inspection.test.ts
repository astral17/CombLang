import { signal } from '@comblang/factorio';
import type { DeviceId, NetworkId } from '@comblang/shared';
import {
  networkTraceTarget,
  objectTraceTarget,
  signalTraceTarget,
  TraceReader,
  type TraceDocument,
  type TraceTarget,
} from '@comblang/simulator';
import { describe, expect, test } from 'vitest';

import {
  findRecordedNetworkTarget,
  inspectSelectedTestTraceValue,
  type SelectedTestTraceValue,
} from './test-network-inspection.js';

const networkId = 'network:test' as NetworkId;
const network = networkTraceTarget(networkId);
const signalTarget = signalTraceTarget(networkId, signal('virtual', 'signal-A'));
const objectInput = objectTraceTarget(
  'object-input',
  { id: 'device:test' as DeviceId, adapterId: 'chest', instanceId: 'one' },
  'circuit',
);
const objectOutput = objectTraceTarget(
  'object-output',
  { id: 'device:test' as DeviceId, adapterId: 'chest', instanceId: 'one' },
  'circuit',
);
const targets = [network, signalTarget, objectInput, objectOutput] as const;

function reader(): TraceReader {
  const document: TraceDocument = {
    format: 'comblang-trace',
    version: 1,
    endTick: 3,
    targets,
    events: targets.map((target) => ({
      kind: 'known',
      tick: 0,
      target: target.id,
      reset: true,
      changes: [{ signal: signal('virtual', 'signal-A'), value: 7 }],
    })),
  };
  return new TraceReader(document);
}

function selection(
  target: TraceTarget,
  overrides: Partial<SelectedTestTraceValue> = {},
): SelectedTestTraceValue {
  return { runRevision: 9, caseIndex: 1, target, tick: 0, ...overrides };
}

describe('selected recorded test values', () => {
  test('resolves only the exact recorded Network identity', () => {
    expect(findRecordedNetworkTarget(reader(), networkId)).toEqual(network);
    expect(findRecordedNetworkTarget(reader(), 'network:missing' as NetworkId)).toBeUndefined();
  });

  test('reads only the selected recorded Network at the selected tick', () => {
    expect(inspectSelectedTestTraceValue(reader(), selection(network), 9, 1)).toMatchObject({
      kind: 'network',
      targetId: network.id,
      networkId,
      tick: 0,
      value: { kind: 'known' },
    });
  });

  test('rejects values selected in another run or case, even when IDs and ticks match', () => {
    expect(
      inspectSelectedTestTraceValue(reader(), selection(network, { runRevision: 8 }), 9, 1),
    ).toMatchObject({ kind: 'unavailable', reason: 'stale-run' });
    expect(
      inspectSelectedTestTraceValue(reader(), selection(network, { caseIndex: 0 }), 9, 1),
    ).toMatchObject({ kind: 'unavailable', reason: 'stale-case' });
  });

  test('keeps Network, Signal, object input and object output identities distinct', () => {
    expect(inspectSelectedTestTraceValue(reader(), selection(signalTarget), 9, 1)).toMatchObject({
      kind: 'not-network',
      targetId: signalTarget.id,
      targetKind: 'signal',
    });
    expect(inspectSelectedTestTraceValue(reader(), selection(objectInput), 9, 1)).toMatchObject({
      kind: 'not-network',
      targetId: objectInput.id,
      targetKind: 'object-input',
    });
    expect(inspectSelectedTestTraceValue(reader(), selection(objectOutput), 9, 1)).toMatchObject({
      kind: 'not-network',
      targetId: objectOutput.id,
      targetKind: 'object-output',
    });
  });

  test('does not infer unrecorded targets or ticks outside the trace', () => {
    const unknownTarget = { ...network, id: 'network:other' } as TraceTarget;
    expect(inspectSelectedTestTraceValue(reader(), selection(unknownTarget), 9, 1)).toMatchObject({
      kind: 'unavailable',
      reason: 'target-missing',
    });
    expect(
      inspectSelectedTestTraceValue(reader(), selection(network, { tick: 4 }), 9, 1),
    ).toMatchObject({ kind: 'unavailable', reason: 'tick-out-of-range' });
    const mismatchedTarget = {
      ...network,
      kind: 'signal',
      signal: signal('virtual', 'signal-A'),
    } as TraceTarget;
    expect(
      inspectSelectedTestTraceValue(reader(), selection(mismatchedTarget), 9, 1),
    ).toMatchObject({ kind: 'unavailable', reason: 'target-mismatch' });
  });
});
