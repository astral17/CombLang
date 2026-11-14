import { describe, expect, test } from 'vitest';

import { parseResolvedCircuit } from './resolved-circuit.js';

function resolvedCircuit(name: string) {
  return {
    format: 'comblang-resolved-circuit',
    planFingerprint: 'plan-fnv1a64:0000000000000000',
    ir: {
      format: 'comblang-ncir',
      networks: [
        {
          id: 'network:1',
          color: 'red',
          provenance: { instancePath: [], expansionStack: [] },
        },
      ],
      producers: [
        {
          id: 'producer:1',
          kind: 'constant',
          config: {
            outputs: [{ signal: { type: 'virtual', name, quality: 'legendary' }, value: 2 }],
          },
          destinations: ['network:1'],
          provenance: { instancePath: [], expansionStack: [] },
        },
      ],
      entities: [],
    },
  };
}

function resolvedComparisonCircuit(rightValue: string) {
  return {
    format: 'comblang-resolved-circuit',
    planFingerprint: 'plan-fnv1a64:0000000000000000',
    ir: {
      format: 'comblang-ncir',
      networks: [
        {
          id: 'network:1',
          color: 'red',
          provenance: { instancePath: [], expansionStack: [] },
        },
        {
          id: 'network:2',
          color: 'green',
          provenance: { instancePath: [], expansionStack: [] },
        },
      ],
      producers: [
        {
          id: 'producer:1',
          kind: 'decider',
          config: {
            condition: {
              kind: 'compare',
              left: {
                kind: 'signal',
                signal: { type: 'virtual', name: 'signal-A' },
                refKind: 'single',
                network: 'network:1',
              },
              comparator: '<',
              right: {
                kind: 'wildcard',
                value: rightValue,
                refKind: 'single',
                network: 'network:2',
              },
            },
            outputs: [],
          },
          destinations: ['network:1'],
          provenance: { instancePath: [], expansionStack: [] },
        },
      ],
      entities: [],
    },
  };
}

describe('resolved-circuit concrete Signal boundary', () => {
  test.each(['signal-each', 'signal-anything', 'signal-everything'])(
    'rejects virtual wildcard-domain Signal %s regardless of quality',
    (name) => {
      expect(() => parseResolvedCircuit(resolvedCircuit(name))).toThrow(
        expect.objectContaining({
          path: '$.ir.producers[0].config.outputs[0].signal',
          message: expect.stringContaining('wildcard domain'),
        }),
      );
    },
  );

  test('accepts an ordinary virtual Signal with a quality', () => {
    const parsed = parseResolvedCircuit(resolvedCircuit('signal-custom'));
    expect(parsed.ir.producers[0]).toMatchObject({
      kind: 'constant',
      config: {
        outputs: [{ signal: { type: 'virtual', name: 'signal-custom', quality: 'legendary' } }],
      },
    });
  });

  test('retains validated placement origin through the resolved-circuit boundary', () => {
    const origin = {
      kind: 'direct',
      source: { fileId: 'file:main', start: 10, end: 30 },
      receiver: { fileId: 'file:main', start: 10, end: 18 },
      arguments: [
        { fileId: 'file:main', start: 23, end: 24 },
        { fileId: 'file:main', start: 26, end: 27 },
      ],
      instancePath: ['main', 'Make#1'],
    };
    const base = resolvedCircuit('signal-custom');
    const withOrigin = {
      ...base,
      ir: {
        ...base.ir,
        producers: base.ir.producers.map((entry) => ({ ...entry, placementOrigin: origin })),
      },
    };

    expect(parseResolvedCircuit(withOrigin).ir.producers[0]?.placementOrigin).toEqual(origin);
    expect(() =>
      parseResolvedCircuit({
        ...withOrigin,
        ir: {
          ...withOrigin.ir,
          producers: withOrigin.ir.producers.map((entry) => ({
            ...entry,
            placementOrigin: {
              ...origin,
              source: { fileId: 'file:main', start: 30, end: 10 },
            },
          })),
        },
      }),
    ).toThrow(/source span/i);
  });

  test('accepts right Each and rejects right Anything or Everything', () => {
    const parsed = parseResolvedCircuit(resolvedComparisonCircuit('each'));
    expect(parsed.ir.producers[0]).toMatchObject({
      kind: 'decider',
      config: {
        condition: {
          kind: 'compare',
          comparator: '<',
          right: { kind: 'wildcard', value: 'each', network: 'network:2' },
        },
      },
    });

    for (const value of ['anything', 'everything']) {
      expect(() => parseResolvedCircuit(resolvedComparisonCircuit(value))).toThrow(
        expect.objectContaining({
          path: '$.ir.producers[0].config.condition.right.value',
          message: expect.stringContaining('only Each'),
        }),
      );
    }
  });
});
