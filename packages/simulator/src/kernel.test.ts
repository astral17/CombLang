import { SparseBus, signal } from '@comblang/factorio';
import type { DeviceId, NetworkId } from '@comblang/shared';
import { describe, expect, it } from 'vitest';

import { SimulationKernel, type SynchronousDevice } from './kernel.js';

const input = 'network:input' as NetworkId;
const output = 'network:output' as NetworkId;
const signalA = signal('virtual', 'signal-A');

describe('snapshot tick kernel', () => {
  it('makes every device read T and commits all outputs at T+1', () => {
    const kernel = new SimulationKernel();
    const increment: SynchronousDevice = {
      id: 'device:increment' as DeviceId,
      evaluate(snapshot) {
        return [
          {
            networkId: output,
            values: new SparseBus([[signalA, snapshot.read(input).get(signalA) + 1]]),
          },
        ];
      },
    };

    kernel.addDevice(increment);
    kernel.setInitialNetwork(input, new SparseBus([[signalA, 41]]));

    expect(kernel.snapshot.read(output).get(signalA)).toBe(0);
    const next = kernel.step();
    expect(next.tick).toBe(1);
    expect(next.read(output).get(signalA)).toBe(42);

    const callerCopy = next.read(output);
    callerCopy.set(signalA, 0);
    expect(next.read(output).get(signalA)).toBe(42);
  });

  it('aggregates multiple producer outputs after evaluation', () => {
    const kernel = new SimulationKernel();
    for (const [id, value] of [
      ['device:first', 10],
      ['device:second', 20],
    ] as const) {
      kernel.addDevice({
        id: id as DeviceId,
        evaluate: () => [{ networkId: output, values: new SparseBus([[signalA, value]]) }],
      });
    }

    expect(kernel.step().read(output).get(signalA)).toBe(30);
  });

  it('projects sorted qualified signals without exposing snapshot state to mutation', () => {
    const kernel = new SimulationKernel();
    const rareA = { ...signal('virtual', 'signal-A', 'rare') };
    const signalB = signal('virtual', 'signal-B');
    kernel.setInitialNetwork(
      input,
      new SparseBus([
        [signalB, 13],
        [rareA, -7],
        [signalA, 42],
      ]),
    );
    const before = kernel.snapshot;
    const entries = before.readSignals(input);
    const expected = before.read(input).toJSON();
    expect(entries).toEqual(expected);
    expect(entries.map(({ signal }) => signal)).toEqual([signalA, rareA, signalB]);
    expect(before.readSignals(output)).toEqual([]);

    // Deliberately ignore the read-only types to exercise the runtime ownership boundary.
    const detached = entries[1]!;
    Reflect.set(detached.signal, 'name', 'signal-Z');
    Reflect.set(detached.signal, 'quality', 'legendary');
    Reflect.set(detached, 'value', 0);
    Reflect.set(entries, 'length', 2);
    expect(before.readSignals(input)).toEqual(expected);
    expect(before.read(input).get(rareA)).toBe(-7);

    expect(kernel.step().readSignals(input)).toEqual([]);
    expect(before.readSignals(input)).toEqual(expected);
  });

  it('rejects topology mutation and reentrant stepping during evaluation', () => {
    const kernel = new SimulationKernel();
    kernel.addDevice({
      id: 'device:mutator' as DeviceId,
      evaluate: () => {
        kernel.addDevice({ id: 'device:late' as DeviceId, evaluate: () => [] });
        return [];
      },
    });

    expect(() => kernel.step()).toThrow(
      'Simulation devices cannot be added during participant evaluation.',
    );
    expect(kernel.snapshot.tick).toBe(0);
  });
});
