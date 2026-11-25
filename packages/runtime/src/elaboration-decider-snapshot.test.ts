import { signal, SparseBus } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import { describe, expect, it } from 'vitest';

import { createSimulationFromNativeCircuitIr } from './elaboration.js';

const input = 'network:decider-snapshot-input' as NetworkId;
const output = 'network:decider-snapshot-output' as NetworkId;
const a = signal('virtual', 'signal-A');
const b = signal('virtual', 'signal-B');

describe('Decider simulation config ownership', () => {
  it('snapshots mutable IR condition groups and constant operands per simulation', () => {
    const provenance = { instancePath: [], expansionStack: [] };
    const right = { kind: 'constant' as const, value: 1 };
    const compareEach = () => ({
      kind: 'compare' as const,
      left: {
        kind: 'wildcard' as const,
        value: 'each' as const,
        refKind: 'single' as const,
        network: input,
      },
      comparator: '=' as const,
      right,
    });
    const conditions = [compareEach()];
    const producer = {
      id: 'producer:decider-snapshot' as never,
      kind: 'decider' as const,
      config: {
        condition: { kind: 'or' as const, conditions },
        outputs: [
          {
            mode: 'copy' as const,
            signal: { kind: 'wildcard' as const, value: 'each' as const },
            input: { refKind: 'single' as const, network: input },
          },
        ],
      },
      destinations: [output],
      provenance,
    };
    const ir = {
      format: 'comblang-ncir' as const,
      networks: [
        { id: input, color: 'red' as const, provenance },
        { id: output, color: 'red' as const, provenance },
      ],
      producers: [producer],
    } as unknown as Parameters<typeof createSimulationFromNativeCircuitIr>[0];
    const initial = [
      {
        network: input,
        values: new SparseBus([
          [a, 1],
          [b, 2],
        ]),
      },
    ];

    const beforeMutation = createSimulationFromNativeCircuitIr(ir, initial);
    right.value = 2;
    conditions[0] = compareEach();

    expect(beforeMutation.step().read(output).toJSON()).toEqual([{ signal: a, value: 1 }]);

    const afterMutation = createSimulationFromNativeCircuitIr(ir, initial);
    expect(afterMutation.step().read(output).toJSON()).toEqual([{ signal: b, value: 2 }]);
  });
});
