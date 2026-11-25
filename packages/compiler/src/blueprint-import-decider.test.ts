import { readFile } from 'node:fs/promises';

import { constantConfigurationLimits, Signal } from '@comblang/factorio';
import {
  LosslessJsonArray,
  LosslessJsonObject,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint/document';
import type { NetworkId, ProducerId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { lowerNativeBlueprintConfig } from './blueprint-native-config.js';
import {
  decodeBlueprintDeciderControlBehavior,
  decodeBlueprintDeciderOrderedControlBehavior,
  materializeBlueprintDeciderOrderedImport,
  type BlueprintDeciderOrderedBudgets,
} from './blueprint-import-decider.js';
import { nativeDeciderConditionGroups } from './native-decider-conditions.js';
import type { DeciderProducerConfig, LogicalDeciderCondition, NativeCircuitIr } from './ir.js';

const red = 'network:decider-red' as NetworkId;
const green = 'network:decider-green' as NetworkId;
const outputNetwork = 'network:decider-output' as NetworkId;
const networks = { red, green };
const provenance = { instancePath: [], expansionStack: [] };
const basePath = '$.native.control_behavior';
const orderedBudgets: BlueprintDeciderOrderedBudgets = {
  maxConditionRows: 32,
  maxOutputRows: 32,
  maxWorkUnits: 100_000,
  maxRetainedBytes: 1_000_000,
};

function jsonValue(value: unknown) {
  return parseLosslessJson(JSON.stringify(value));
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    first_signal: { type: 'virtual', name: 'signal-A' },
    first_signal_networks: { red: true, green: false },
    comparator: '>',
    constant: 0,
    compare_type: 'and',
    ...overrides,
  };
}

function copyOutput(overrides: Record<string, unknown> = {}) {
  return {
    signal: { name: 'signal-output' },
    copy_count_from_input: true,
    ...overrides,
  };
}

function behavior(
  conditions: unknown = [row()],
  outputs: unknown = [],
  extra: Record<string, unknown> = {},
) {
  return { decider_conditions: { conditions, outputs, ...extra } };
}

function decode(
  value: unknown,
  inputNetworks: { readonly red?: NetworkId; readonly green?: NetworkId } = networks,
  options?: Parameters<typeof decodeBlueprintDeciderControlBehavior>[2],
) {
  return decodeBlueprintDeciderControlBehavior(jsonValue(value), inputNetworks, options);
}

function decodeSource(
  source: string,
  inputNetworks: { readonly red?: NetworkId; readonly green?: NetworkId } = networks,
  options?: Parameters<typeof decodeBlueprintDeciderControlBehavior>[2],
) {
  return decodeBlueprintDeciderControlBehavior(parseLosslessJson(source), inputNetworks, options);
}

function decodeOrdered(
  value: unknown,
  inputNetworks: { readonly red?: NetworkId; readonly green?: NetworkId } = networks,
  budgets: BlueprintDeciderOrderedBudgets = orderedBudgets,
) {
  return decodeBlueprintDeciderOrderedControlBehavior(jsonValue(value), inputNetworks, {
    path: basePath,
    budgets,
  });
}

function expectBlocked(
  value: unknown,
  path: string,
  inputNetworks: { readonly red?: NetworkId; readonly green?: NetworkId } = networks,
) {
  const result = decode(value, inputNetworks, { path: basePath });
  expect(result.state).toBe('blocked');
  expect(result.configuration).toBeUndefined();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      category: 'unsupported-decider-configuration',
      path: `${basePath}${path}`,
    }),
  ]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.diagnostics)).toBe(true);
  expect(Object.isFrozen(result.diagnostics[0])).toBe(true);
  return result;
}

function irForDecider(configuration: DeciderProducerConfig): NativeCircuitIr {
  return {
    format: 'comblang-ncir',
    networks: [
      { id: red, color: 'red', provenance },
      { id: green, color: 'green', provenance },
      { id: outputNetwork, color: 'red', provenance },
    ],
    entities: [],
    producers: [
      {
        id: 'producer:decider-import' as ProducerId,
        kind: 'decider',
        config: configuration,
        destinations: [outputNetwork],
        provenance,
      },
    ],
  };
}

function emittedBehavior(configuration: DeciderProducerConfig) {
  return lowerNativeBlueprintConfig(irForDecider(configuration), 1024).combinators[0]!.entity
    .control_behavior;
}

describe('inverse Decider control_behavior conversion', () => {
  test('decodes the explicit envelope into a detached, deeply frozen all-or-empty result', () => {
    const input = jsonValue(behavior([row()], [copyOutput()]));
    const before = stringifyLosslessJson(input);
    const hostNetworks = { red, green };
    const result = decodeBlueprintDeciderControlBehavior(input, hostNetworks);

    expect(result).toEqual({
      state: 'complete',
      configuration: {
        condition: {
          kind: 'compare',
          left: {
            kind: 'signal',
            signal: Signal('virtual', 'signal-A'),
            refKind: 'single',
            network: red,
          },
          comparator: '>',
          right: { kind: 'constant', value: 0 },
        },
        outputs: [
          {
            mode: 'copy',
            signal: { kind: 'signal', signal: Signal('signal-output') },
            input: { refKind: 'pair', networks: [red, green] },
          },
        ],
      },
      diagnostics: [],
    });
    expect(stringifyLosslessJson(input)).toBe(before);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
    expect(Object.isFrozen(result.configuration)).toBe(true);
    expect(Object.isFrozen(result.configuration?.condition)).toBe(true);
    expect(Object.isFrozen(result.configuration?.outputs)).toBe(true);
    if (result.state === 'complete') {
      const condition = result.configuration.condition;
      expect(condition.kind).toBe('compare');
      if (condition.kind === 'compare' && condition.left.kind === 'signal') {
        expect(Object.isFrozen(condition.left)).toBe(true);
        expect(Object.isFrozen(condition.left.signal)).toBe(true);
      }
      expect(result.configuration.outputs[0]).not.toBe(copyOutput());
      hostNetworks.red = 'network:changed' as NetworkId;
      expect(JSON.stringify(result.configuration)).not.toContain('network:changed');
    }
  });

  test('requires an explicit object envelope and normalizes an empty else branch', () => {
    for (const [value, path] of [
      [null, ''],
      [{}, '.decider_conditions'],
      [{ decider_conditions: null }, '.decider_conditions'],
      [{ decider_conditions: [] }, '.decider_conditions'],
      [{ decider_conditions: { outputs: [] } }, '.decider_conditions.conditions'],
      [{ decider_conditions: { conditions: [row()] } }, '.decider_conditions.outputs'],
      [behavior([], []), '.decider_conditions.conditions'],
      [behavior([row()], [], { else_outputs: null }), '.decider_conditions.else_outputs'],
      [behavior([row()], [], { else_outputs: {} }), '.decider_conditions.else_outputs'],
    ] as const) {
      expectBlocked(value, path);
    }

    const absent = decode(behavior([row()], []));
    const empty = decode(behavior([row()], [], { else_outputs: [] }));
    expect(absent.state).toBe('complete');
    expect(absent.configuration).not.toHaveProperty('elseOutputs');
    expect(empty.state).toBe('complete');
    expect(empty.configuration).not.toHaveProperty('elseOutputs');

    const losslessDocument = jsonValue(behavior([row()], [], { else_outputs: [] }));
    const originalLosslessText = stringifyLosslessJson(losslessDocument);
    const losslessEmpty = decodeBlueprintDeciderControlBehavior(losslessDocument, networks);
    expect(losslessEmpty.state).toBe('complete');
    expect(losslessEmpty.configuration).not.toHaveProperty('elseOutputs');
    expect(stringifyLosslessJson(losslessDocument)).toBe(originalLosslessText);
  });

  test('locates unknown fields at every accepted object depth', () => {
    const cases: readonly [unknown, string][] = [
      [{ ...behavior(), 'future.flag': true }, '["future.flag"]'],
      [
        { decider_conditions: { conditions: [row()], outputs: [], extra: true } },
        '.decider_conditions.extra',
      ],
      [behavior([row({ 'future key': true })]), '.decider_conditions.conditions[0]["future key"]'],
      [
        behavior([row({ first_signal: { name: 'A', 'future"key': true } })]),
        '.decider_conditions.conditions[0].first_signal["future\\\"key"]',
      ],
      [
        behavior([row({ first_signal_networks: { red: true, green: false, future: true } })]),
        '.decider_conditions.conditions[0].first_signal_networks.future',
      ],
      [
        behavior([row()], [copyOutput({ signal: { name: 'A', extra: true } })]),
        '.decider_conditions.outputs[0].signal.extra',
      ],
      [behavior([row()], [copyOutput({ extra: true })]), '.decider_conditions.outputs[0].extra'],
    ];
    for (const [value, path] of cases) expectBlocked(value, path);
  });

  test.each([
    ['>', '>'],
    ['<', '<'],
    ['=', '='],
    ['≥', '>='],
    ['≤', '<='],
    ['≠', '!='],
  ] as const)('maps native comparator %s to %s', (native, expected) => {
    const result = decode(behavior([row({ comparator: native })]));
    expect(result.state).toBe('complete');
    expect(result.configuration?.condition).toMatchObject({
      kind: 'compare',
      comparator: expected,
    });
  });

  test('decodes normal signals, explicit qualities and each left wildcard without conflation', () => {
    const result = decode(
      behavior([
        row({
          first_signal: { name: 'iron-plate', quality: 'normal' },
          first_signal_networks: { red: false, green: true },
          second_signal: { type: 'fluid', name: 'water', quality: 'uncommon' },
          second_signal_networks: { red: true, green: true },
          constant: undefined,
        }),
      ]),
    );
    expect(result.state).toBe('complete');
    expect(result.configuration?.condition).toEqual({
      kind: 'compare',
      left: {
        kind: 'signal',
        signal: Signal('item', 'iron-plate', 'normal'),
        refKind: 'single',
        network: green,
      },
      comparator: '>',
      right: {
        kind: 'signal',
        signal: Signal('fluid', 'water', 'uncommon'),
        refKind: 'pair',
        networks: [red, green],
      },
    });

    for (const [name, value] of [
      ['signal-each', 'each'],
      ['signal-anything', 'anything'],
      ['signal-everything', 'everything'],
    ] as const) {
      const wildcard = decode(behavior([row({ first_signal: { type: 'virtual', name } })]));
      expect(wildcard.state).toBe('complete');
      expect(wildcard.configuration?.condition).toMatchObject({
        left: { kind: 'wildcard', value, refKind: 'single', network: red },
      });
    }

    const sameNameConcrete = decode(
      behavior([row({ first_signal: { type: 'item', name: 'signal-each' } })]),
    );
    expect(sameNameConcrete.state).toBe('complete');
    expect(sameNameConcrete.configuration?.condition).toMatchObject({
      left: { kind: 'signal', signal: { type: 'item', name: 'signal-each' } },
    });
  });

  test('retains imported source orientation and normalizes generated native right Each', () => {
    const fixtures = [
      {
        first_signal: { type: 'virtual', name: 'signal-each' },
        first_signal_networks: { red: true, green: false },
        second_signal: { type: 'virtual', name: 'signal-each' },
        second_signal_networks: { red: false, green: true },
        constant: undefined,
      },
      {
        first_signal: { type: 'virtual', name: 'signal-A' },
        first_signal_networks: { red: false, green: true },
        second_signal: { type: 'virtual', name: 'signal-each' },
        second_signal_networks: { red: true, green: false },
        constant: undefined,
      },
    ];
    const expectedFirst = [
      { kind: 'wildcard', value: 'each', refKind: 'single', network: red },
      { kind: 'signal', signal: Signal('virtual', 'signal-A'), refKind: 'single', network: green },
    ];

    for (const [index, fixture] of fixtures.entries()) {
      const result = decode(behavior([row({ comparator: '<', ...fixture })]));
      expect(result.state).toBe('complete');
      if (result.state !== 'complete') continue;
      expect(result.configuration.condition).toEqual({
        kind: 'compare',
        left: expectedFirst[index],
        comparator: '<',
        right:
          index === 0
            ? { kind: 'wildcard', value: 'each', refKind: 'single', network: green }
            : { kind: 'wildcard', value: 'each', refKind: 'single', network: red },
      });
      const emitted = emittedBehavior(result.configuration) as {
        decider_conditions: { conditions: Record<string, unknown>[] };
      };
      expect(emitted.decider_conditions.conditions[0]).toMatchObject(
        index === 0
          ? {
              first_signal: fixture.first_signal,
              first_signal_networks: fixture.first_signal_networks,
              comparator: '<',
              second_signal: { type: 'virtual', name: 'signal-each' },
              second_signal_networks: fixture.second_signal_networks,
            }
          : {
              first_signal: fixture.second_signal,
              first_signal_networks: fixture.second_signal_networks,
              comparator: '>',
              second_signal: fixture.first_signal,
              second_signal_networks: fixture.first_signal_networks,
            },
      );
    }
  });

  test('rejects malformed comparison fields and unsupported right signals', () => {
    const cases: readonly [unknown, string][] = [
      [row({ first_signal: undefined }), '.decider_conditions.conditions[0].first_signal'],
      [
        row({ first_signal_networks: null }),
        '.decider_conditions.conditions[0].first_signal_networks',
      ],
      [row({ comparator: null }), '.decider_conditions.conditions[0].comparator'],
      [row({ constant: null }), '.decider_conditions.conditions[0].constant'],
      ...(['signal-anything', 'signal-everything'] as const).map((name): [unknown, string] => [
        row({
          second_signal: { type: 'virtual', name },
          second_signal_networks: { red: true, green: false },
          constant: undefined,
        }),
        '.decider_conditions.conditions[0].second_signal',
      ]),
      [
        row({
          second_signal: { type: 'unknown', name: 'x' },
          second_signal_networks: { red: true, green: false },
          constant: undefined,
        }),
        '.decider_conditions.conditions[0].second_signal.type',
      ],
      [
        row({ first_signal: { type: 'virtual', name: 'signal-each', quality: 'normal' } }),
        '.decider_conditions.conditions[0].first_signal.quality',
      ],
      [
        row({ first_signal: { type: 'item', name: 'signal-A', quality: 'bad\u0000quality' } }),
        '.decider_conditions.conditions[0].first_signal.quality',
      ],
      [row({ compare_type: null }), '.decider_conditions.conditions[0].compare_type'],
      [row({ compare_type: 'xor' }), '.decider_conditions.conditions[0].compare_type'],
      [row({ comparator: '>= ' }), '.decider_conditions.conditions[0].comparator'],
    ];
    for (const [invalidRow, path] of cases) expectBlocked(behavior([invalidRow]), path);

    expectBlocked(
      behavior([
        row({
          second_signal: { type: 'virtual' },
          second_signal_networks: { red: true, green: false },
          constant: undefined,
        }),
      ]),
      '.decider_conditions.conditions[0].second_signal.name',
    );
    expectBlocked(
      behavior([
        row({
          constant: undefined,
          second_signal: { name: 'signal-B' },
          second_signal_networks: null,
        }),
      ]),
      '.decider_conditions.conditions[0].second_signal_networks',
    );
    expectBlocked(
      behavior([row({ constant: 0, second_signal_networks: { red: true, green: false } })]),
      '.decider_conditions.conditions[0].second_signal_networks',
    );
  });

  test('normalizes only omitted native Decider defaults across masks and branches', () => {
    const result = decode(
      behavior(
        [
          row({
            first_signal_networks: undefined,
            comparator: undefined,
            constant: undefined,
            compare_type: 'and',
          }),
          row({
            first_signal: { type: 'virtual', name: 'signal-B' },
            first_signal_networks: { red: false },
            comparator: '=',
            constant: 2,
            compare_type: undefined,
          }),
          row({
            first_signal: { type: 'virtual', name: 'signal-C' },
            first_signal_networks: { red: true, green: true },
            comparator: '≠',
            second_signal: { type: 'virtual', name: 'signal-D' },
            second_signal_networks: { green: false },
            constant: undefined,
            compare_type: 'and',
          }),
        ],
        [
          { signal: { type: 'virtual', name: 'signal-copy' } },
          {
            signal: { type: 'virtual', name: 'signal-constant' },
            copy_count_from_input: false,
          },
        ],
        {
          else_outputs: [
            {
              signal: { type: 'virtual', name: 'signal-else' },
              copy_count_from_input: false,
            },
          ],
        },
      ),
    );

    expect(result.state, JSON.stringify(result.diagnostics)).toBe('complete');
    if (result.state !== 'complete') return;
    expect(result.configuration.condition).toMatchObject({
      kind: 'or',
      conditions: [
        {
          kind: 'compare',
          left: { refKind: 'pair', networks: [red, green] },
          comparator: '<',
          right: { kind: 'constant', value: 0 },
        },
        {
          kind: 'and',
          conditions: [
            {
              kind: 'compare',
              left: { refKind: 'single', network: green },
              comparator: '=',
              right: { kind: 'constant', value: 2 },
            },
            {
              kind: 'compare',
              left: { refKind: 'pair', networks: [red, green] },
              comparator: '!=',
              right: { refKind: 'single', network: red },
            },
          ],
        },
      ],
    });
    expect(result.configuration.outputs).toEqual([
      {
        mode: 'copy',
        signal: { kind: 'signal', signal: Signal('virtual', 'signal-copy') },
        input: { refKind: 'pair', networks: [red, green] },
      },
      {
        mode: 'constant',
        signal: { kind: 'signal', signal: Signal('virtual', 'signal-constant') },
        value: 1,
      },
    ]);
    expect(result.configuration.elseOutputs).toEqual([
      {
        mode: 'constant',
        signal: { kind: 'signal', signal: Signal('virtual', 'signal-else') },
        value: 1,
      },
    ]);

    for (const malformed of [
      behavior([row({ comparator: null })]),
      behavior([row({ compare_type: null })]),
      behavior([row({ first_signal_networks: { red: null } })]),
      behavior([row()], [{ signal: { name: 'A' }, copy_count_from_input: null }]),
    ]) {
      expect(decode(malformed).state).toBe('blocked');
    }
  });

  test('maps only selected host lanes and rejects missing, empty or conflicting masks', () => {
    for (const [mask, host, path] of [
      [
        { red: true, green: false },
        { green },
        '.decider_conditions.conditions[0].first_signal_networks.red',
      ],
      [
        { red: false, green: true },
        { red },
        '.decider_conditions.conditions[0].first_signal_networks.green',
      ],
      [
        { red: false, green: false },
        networks,
        '.decider_conditions.conditions[0].first_signal_networks',
      ],
      [
        { red: true, green: null },
        networks,
        '.decider_conditions.conditions[0].first_signal_networks.green',
      ],
      [
        { red: true, green: 0 },
        networks,
        '.decider_conditions.conditions[0].first_signal_networks.green',
      ],
      [
        { red: true, green: false, blue: true },
        networks,
        '.decider_conditions.conditions[0].first_signal_networks.blue',
      ],
    ] as const) {
      expectBlocked(behavior([row({ first_signal_networks: mask })]), path, host);
    }

    const singleRed = decode(behavior([row()]), { red });
    const singleGreen = decode(
      behavior([row({ first_signal_networks: { red: false, green: true } })]),
      { green },
    );
    const pair = decode(behavior([row({ first_signal_networks: { red: true, green: true } })]));
    expect(singleRed.configuration?.condition).toMatchObject({
      left: { refKind: 'single', network: red },
    });
    expect(singleGreen.configuration?.condition).toMatchObject({
      left: { refKind: 'single', network: green },
    });
    expect(pair.configuration?.condition).toMatchObject({
      left: { refKind: 'pair', networks: [red, green] },
    });
    expect(() => decode(behavior(), { red, green: red })).toThrow(TypeError);
  });

  test('reconstructs ordered OR-of-AND groups without expansion or deduplication', () => {
    const result = decode(
      behavior([
        row({ first_signal: { type: 'virtual', name: 'A' } }),
        row({ first_signal: { type: 'virtual', name: 'B' } }),
        row({ first_signal: { type: 'virtual', name: 'B' }, compare_type: 'or' }),
        row({ first_signal: { type: 'virtual', name: 'A' }, compare_type: 'or' }),
      ]),
    );
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') return;
    const groups = nativeDeciderConditionGroups(result.configuration.condition, 1024);
    expect(
      groups.map((group) => group.map(({ left }) => left.kind === 'signal' && left.signal.name)),
    ).toEqual([['A', 'B'], ['B'], ['A']]);
    expect(result.configuration.condition).toMatchObject({
      kind: 'or',
      conditions: [
        { kind: 'and', conditions: [{ kind: 'compare' }, { kind: 'compare' }] },
        { kind: 'compare' },
        { kind: 'compare' },
      ],
    });

    for (const validFirst of [[row({ compare_type: 'or' })], [row({ compare_type: undefined })]]) {
      expect(decode(behavior(validFirst)).state).toBe('complete');
    }
    expectBlocked(
      behavior([row({ compare_type: 'OR' })]),
      '.decider_conditions.conditions[0].compare_type',
    );
    expectBlocked(behavior([]), '.decider_conditions.conditions');
  });

  test('validates ordered native rows against the canonical decoder without cloning raw lanes', () => {
    const source = jsonValue(
      behavior(
        [
          row({ first_signal: { type: 'virtual', name: 'A' }, compare_type: 'and' }),
          row({
            first_signal: { type: 'virtual', name: 'B' },
            first_signal_networks: { red: false, green: true },
            comparator: '≤',
            constant: -7,
            compare_type: 'and',
          }),
          row({
            first_signal: { type: 'item', name: 'iron-plate', quality: 'rare' },
            compare_type: 'or',
          }),
          row({ first_signal: { type: 'virtual', name: 'D' }, compare_type: undefined }),
        ],
        [
          copyOutput({ signal: { type: 'virtual', name: 'signal-each' } }),
          {
            signal: { type: 'fluid', name: 'water', quality: 'uncommon' },
            copy_count_from_input: false,
            constant: 4,
            networks: { red: true, green: false },
          },
        ],
        {
          else_outputs: [
            copyOutput({ signal: { name: 'alternate' }, networks: { red: false, green: true } }),
          ],
        },
      ),
    );
    const canonical = decodeBlueprintDeciderControlBehavior(source, networks, { path: basePath });
    const ordered = decodeBlueprintDeciderOrderedControlBehavior(source, networks, {
      path: basePath,
      budgets: orderedBudgets,
    });

    expect(canonical.state).toBe('complete');
    expect(ordered.state).toBe('complete');
    if (canonical.state !== 'complete' || ordered.state !== 'complete') return;

    expect(ordered.ordered.conditions.map(({ startsGroup }) => startsGroup)).toEqual([
      true,
      false,
      true,
      true,
    ]);
    expect(ordered.ordered.conditions.map(({ sourceIndex }) => sourceIndex)).toEqual([0, 1, 2, 3]);
    expect(ordered.ordered.conditions.map(({ comparison }) => comparison)).toEqual(
      nativeDeciderConditionGroups(canonical.configuration.condition, 32).flat(),
    );
    expect(ordered.ordered.outputs).toEqual(canonical.configuration.outputs);
    expect(ordered.ordered.elseOutputs).toEqual(canonical.configuration.elseOutputs);
    expect(ordered.ordered.elseOutputsPresent).toBe(true);

    expect(source).toBeInstanceOf(LosslessJsonObject);
    if (!(source instanceof LosslessJsonObject)) return;
    const decider = source.get('decider_conditions');
    expect(decider).toBeInstanceOf(LosslessJsonObject);
    if (!(decider instanceof LosslessJsonObject)) return;
    expect(ordered.ordered.source.conditions).toBe(decider.get('conditions'));
    expect(ordered.ordered.source.outputs).toBe(decider.get('outputs'));
    expect(ordered.ordered.source.elseOutputs).toBe(decider.get('else_outputs'));
    expect(ordered.ordered.source.conditions).toBeInstanceOf(LosslessJsonArray);
    expect(Object.isFrozen(ordered.ordered.conditions)).toBe(true);
    expect(Object.isFrozen(ordered.ordered.conditions[0])).toBe(true);
    expect(Object.isFrozen(ordered.ordered.outputs)).toBe(true);
    expect(Object.isFrozen(ordered.ordered.elseOutputs)).toBe(true);
  });

  test('preserves absent and explicitly empty ELSE lanes in the ordered representation', () => {
    const absent = decodeOrdered(behavior([row()], []));
    const empty = decodeOrdered(behavior([row()], [], { else_outputs: [] }));
    expect(absent.state).toBe('complete');
    expect(empty.state).toBe('complete');
    if (absent.state !== 'complete' || empty.state !== 'complete') return;

    expect(absent.ordered.elseOutputs).toEqual([]);
    expect(absent.ordered.elseOutputsPresent).toBe(false);
    expect(absent.ordered.source.elseOutputs).toBeUndefined();
    expect(empty.ordered.elseOutputs).toEqual([]);
    expect(empty.ordered.elseOutputsPresent).toBe(true);
    expect(empty.ordered.source.elseOutputs).toBeInstanceOf(LosslessJsonArray);
    if (empty.ordered.source.elseOutputs instanceof LosslessJsonArray) {
      expect(empty.ordered.source.elseOutputs.items).toHaveLength(0);
    }
  });

  test('materializes ordered rows as the existing OR-of-AND IR without copying comparisons', () => {
    const complete = decodeOrdered(
      behavior(
        [
          row(),
          row({ first_signal: { name: 'B' }, compare_type: 'and' }),
          row({ compare_type: 'or' }),
        ],
        [copyOutput()],
        { else_outputs: [] },
      ),
    );
    expect(complete.state).toBe('complete');
    if (complete.state !== 'complete') return;

    const materialized = materializeBlueprintDeciderOrderedImport(complete);
    expect(materialized.state).toBe('complete');
    if (materialized.state !== 'complete') return;
    const { ordered } = complete;
    const { configuration } = materialized;
    const groups = nativeDeciderConditionGroups(configuration.condition, 8);
    const comparisons = groups.flat();
    expect(groups.map((group) => group.length)).toEqual([2, 1]);
    expect(comparisons).toHaveLength(ordered.conditions.length);
    comparisons.forEach((comparison, index) => {
      expect(comparison).toBe(ordered.conditions[index]?.comparison);
    });
    expect(configuration.outputs).toBe(ordered.outputs);
    expect(configuration.elseOutputs).toBe(ordered.elseOutputs);
    expect(configuration.elseOutputs).toHaveLength(0);

    const absent = materializeBlueprintDeciderOrderedImport(decodeOrdered(behavior([row()], [])));
    expect(absent.state).toBe('complete');
    if (absent.state === 'complete') {
      expect(absent.configuration).not.toHaveProperty('elseOutputs');
    }

    const malformed = decodeOrdered(behavior([row({ comparator: 'approximately' })]));
    expect(malformed.state).toBe('blocked');
    const forwarded = materializeBlueprintDeciderOrderedImport(malformed);
    expect(forwarded.state).toBe('blocked');
    expect(forwarded.diagnostics).toEqual(malformed.diagnostics);
  });

  test('keeps exact native condition integer lexemes within signed int32 semantics', () => {
    const negativeZero = parseLosslessJson(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"A"},"constant":-0}],"outputs":[]}}',
    );
    const accepted = decodeBlueprintDeciderOrderedControlBehavior(negativeZero, networks, {
      budgets: orderedBudgets,
    });
    expect(accepted.state).toBe('complete');
    if (accepted.state === 'complete') {
      const right = accepted.ordered.conditions[0]?.comparison.right;
      expect(right?.kind).toBe('constant');
      if (right?.kind === 'constant') expect(Object.is(right.value, -0)).toBe(true);
    }

    const unsafeInteger = parseLosslessJson(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"A"},"constant":9007199254740993}],"outputs":[]}}',
    );
    const rejected = decodeBlueprintDeciderOrderedControlBehavior(unsafeInteger, networks, {
      path: basePath,
      budgets: orderedBudgets,
    });
    expect(rejected).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.conditions[0].constant`,
        }),
      ],
    });
  });

  test('enforces ordered row, work, retained-size, output and cancellation budgets', () => {
    const rowCap = decodeOrdered(behavior([row(), row(), row()]), networks, {
      ...orderedBudgets,
      maxConditionRows: 2,
    });
    expect(rowCap).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.conditions`,
          message: expect.stringContaining('row limit'),
        }),
      ],
    });

    const outputCap = decodeOrdered(
      behavior([row()], [copyOutput()], { else_outputs: [copyOutput()] }),
      networks,
      {
        ...orderedBudgets,
        maxOutputRows: 1,
      },
    );
    expect(outputCap).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.else_outputs`,
          message: expect.stringContaining('output row limit'),
        }),
      ],
    });

    const workCap = decodeOrdered(behavior([row()]), networks, {
      ...orderedBudgets,
      maxWorkUnits: 1,
    });
    expect(workCap).toMatchObject({
      state: 'blocked',
      diagnostics: [expect.objectContaining({ message: expect.stringContaining('work limit') })],
    });

    const retainedCap = decodeOrdered(behavior([row()]), networks, {
      ...orderedBudgets,
      maxRetainedBytes: 1,
    });
    expect(retainedCap).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({ message: expect.stringContaining('retained-size limit') }),
      ],
    });

    const lateInvalid = decodeOrdered(
      behavior([row(), row(), row({ comparator: 'approximately' })]),
    );
    expect(lateInvalid).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.conditions[2].comparator`,
        }),
      ],
    });

    const aborted = new AbortController();
    aborted.abort();
    expect(() =>
      decodeBlueprintDeciderOrderedControlBehavior(jsonValue(behavior([row()])), networks, {
        budgets: orderedBudgets,
        signal: aborted.signal,
      }),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));

    let reads = 0;
    const observedSignal = {
      get aborted() {
        reads += 1;
        return reads >= 40;
      },
    } as AbortSignal;
    expect(() =>
      decodeBlueprintDeciderOrderedControlBehavior(
        jsonValue(behavior(Array.from({ length: 4 }, () => row()))),
        networks,
        {
          budgets: orderedBudgets,
          signal: observedSignal,
        },
      ),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));
    expect(reads).toBeGreaterThanOrEqual(40);

    expect(() =>
      decodeBlueprintDeciderOrderedControlBehavior(jsonValue(behavior([row()])), networks, {
        budgets: { ...orderedBudgets, maxConditionRows: Number.NaN },
      }),
    ).toThrow(RangeError);
    expect(() =>
      decodeBlueprintDeciderOrderedControlBehavior(
        jsonValue(behavior([row()])),
        networks,
        {} as never,
      ),
    ).toThrow(TypeError);
  });

  test('decodes ordered copy and constant outputs, optional masks and else branch presence', () => {
    const result = decode(
      behavior(
        [row()],
        [
          copyOutput({
            signal: { type: 'virtual', name: 'signal-each' },
            networks: { red: true, green: true },
          }),
          {
            signal: { type: 'fluid', name: 'water', quality: 'rare' },
            copy_count_from_input: false,
            constant: -4,
            networks: { red: false, green: true },
          },
          copyOutput({ signal: { name: 'signal-output' } }),
        ],
        {
          else_outputs: [
            {
              signal: { type: 'virtual', name: 'signal-everything' },
              copy_count_from_input: false,
              constant: 0,
            },
          ],
        },
      ),
    );
    expect(result.state).toBe('complete');
    expect(result.configuration).toEqual({
      condition: {
        kind: 'compare',
        left: {
          kind: 'signal',
          signal: Signal('virtual', 'signal-A'),
          refKind: 'single',
          network: red,
        },
        comparator: '>',
        right: { kind: 'constant', value: 0 },
      },
      outputs: [
        {
          mode: 'copy',
          signal: { kind: 'wildcard', value: 'each' },
          input: { refKind: 'pair', networks: [red, green] },
        },
        {
          mode: 'constant',
          signal: { kind: 'signal', signal: Signal('fluid', 'water', 'rare') },
          value: -4,
          input: { refKind: 'single', network: green },
        },
        {
          mode: 'copy',
          signal: { kind: 'signal', signal: Signal('signal-output') },
          input: { refKind: 'pair', networks: [red, green] },
        },
      ],
      elseOutputs: [
        { mode: 'constant', signal: { kind: 'wildcard', value: 'everything' }, value: 0 },
      ],
    });
    if (result.state === 'complete') {
      expect(Object.isFrozen(result.configuration.outputs)).toBe(true);
      expect(Object.isFrozen(result.configuration.outputs[0])).toBe(true);
      expect(Object.isFrozen(result.configuration.outputs[0]?.input)).toBe(true);
      expect(
        Object.isFrozen(
          result.configuration.outputs[0]?.input?.refKind === 'pair'
            ? result.configuration.outputs[0].input.networks
            : [],
        ),
      ).toBe(true);
      expect(Object.isFrozen(result.configuration.elseOutputs)).toBe(true);
    }

    const emptyThen = decode(behavior([row()], [], { else_outputs: [copyOutput()] }));
    expect(emptyThen.state).toBe('complete');
    expect(emptyThen.configuration).toMatchObject({ outputs: [], elseOutputs: [{ mode: 'copy' }] });
  });

  test('enforces exact copy/constant fields, signal domains and signed-int32 numeric literals', () => {
    const invalidOutputs: readonly [unknown, string][] = [
      [
        copyOutput({ copy_count_from_input: null }),
        '.decider_conditions.outputs[0].copy_count_from_input',
      ],
      [
        copyOutput({ copy_count_from_input: 'true' }),
        '.decider_conditions.outputs[0].copy_count_from_input',
      ],
      [copyOutput({ constant: 0 }), '.decider_conditions.outputs[0].constant'],
      [
        { signal: { name: 'A' }, copy_count_from_input: false, constant: null },
        '.decider_conditions.outputs[0].constant',
      ],
      [
        { signal: { name: 'A' }, copy_count_from_input: true, constant: 0 },
        '.decider_conditions.outputs[0].constant',
      ],
      [
        copyOutput({ signal: { type: 'virtual', name: 'signal-anything', quality: 'normal' } }),
        '.decider_conditions.outputs[0].signal.quality',
      ],
    ];
    for (const [output, path] of invalidOutputs) expectBlocked(behavior([row()], [output]), path);
    expectBlocked(
      behavior([row()], [copyOutput()], {
        else_outputs: [copyOutput({ copy_count_from_input: null })],
      }),
      '.decider_conditions.else_outputs[0].copy_count_from_input',
    );

    for (const [lexeme, accepted] of [
      ['-2147483648', true],
      ['2147483647', true],
      ['-0', true],
      ['1.5', false],
      ['2147483648', false],
      ['-2147483649', false],
      ['9007199254740993', false],
      ['1e400', false],
    ] as const) {
      const source =
        `{"decider_conditions":{"conditions":[${JSON.stringify(row())}],` +
        `"outputs":[{"signal":{"name":"A"},"copy_count_from_input":false,"constant":${lexeme}}]}}`;
      const result = decodeSource(source);
      expect(result.state === 'complete', lexeme).toBe(accepted);
      if (accepted && result.state === 'complete' && lexeme === '-0') {
        expect(result.configuration.outputs[0]?.mode).toBe('constant');
        if (result.configuration.outputs[0]?.mode === 'constant') {
          expect(Object.is(result.configuration.outputs[0].value, -0)).toBe(true);
        }
      }
    }
  });

  test('applies pre-traversal condition and combined output row bounds and byte budget', () => {
    expectBlocked(
      { decider_conditions: { conditions: Array.from({ length: 1025 }, () => null) } },
      '.decider_conditions.conditions',
    );
    expectBlocked(
      behavior(
        [row()],
        Array.from({ length: 1025 }, () => null),
      ),
      '.decider_conditions.outputs',
    );
    expectBlocked(
      behavior(Array.from({ length: 1025 }, () => null)),
      '.decider_conditions.conditions',
    );
    expectBlocked(
      behavior(
        [row()],
        Array.from({ length: 1024 }, () => null),
        { else_outputs: [null] },
      ),
      '.decider_conditions.else_outputs',
    );

    const maxConditions = decode(behavior(Array.from({ length: 1024 }, () => row())));
    expect(maxConditions.state).toBe('complete');
    const maxOutputs = decode(
      behavior(
        [row()],
        Array.from({ length: 1024 }, () => copyOutput()),
      ),
    );
    expect(maxOutputs.state).toBe('complete');
    expect(maxOutputs.configuration?.outputs).toHaveLength(1024);

    const hugeSignal = 'x'.repeat(constantConfigurationLimits.maxBytes);
    expect(() => decode(behavior([row({ first_signal: { name: hugeSignal } })]))).toThrow(
      RangeError,
    );
  });

  test('validates plain host/options inputs, observes abort while traversing and stays internal', async () => {
    const valid = jsonValue(behavior());
    for (const invalid of [
      null,
      [],
      { red: '' },
      { red, green: red },
      { blue: red },
      Object.defineProperty({}, 'red', { get: () => red }),
    ]) {
      expect(() => decodeBlueprintDeciderControlBehavior(valid, invalid as never)).toThrow(
        TypeError,
      );
    }
    for (const options of [
      { extra: true },
      { path: 3 },
      Object.defineProperty({}, 'path', { get: () => '$' }),
      { signal: null },
    ]) {
      expect(() =>
        decodeBlueprintDeciderControlBehavior(valid, networks, options as never),
      ).toThrow(TypeError);
    }

    const aborted = new AbortController();
    aborted.abort();
    expect(() =>
      decodeBlueprintDeciderControlBehavior(valid, networks, { signal: aborted.signal }),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));

    let reads = 0;
    const observedSignal = {
      get aborted() {
        reads += 1;
        return reads >= 8;
      },
    } as AbortSignal;
    expect(() =>
      decodeBlueprintDeciderControlBehavior(valid, networks, { signal: observedSignal }),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));
    expect(reads).toBeGreaterThanOrEqual(8);

    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { exports: Record<string, string> };
    const barrel = await readFile(new URL('./index.ts', import.meta.url), 'utf8');
    expect(Object.values(manifest.exports)).not.toContain('./src/blueprint-import-decider.ts');
    expect(barrel).not.toContain('blueprint-import-decider');
  });

  test('round-trips explicit emitter output, logical groups, masks, qualities and branches', () => {
    const original: DeciderProducerConfig = {
      condition: {
        kind: 'or',
        conditions: [
          {
            kind: 'and',
            conditions: [
              {
                kind: 'compare',
                left: {
                  kind: 'signal',
                  signal: Signal('virtual', 'signal-A', 'normal'),
                  refKind: 'single',
                  network: red,
                },
                comparator: '>=',
                right: {
                  kind: 'signal',
                  signal: Signal('fluid', 'water', 'uncommon'),
                  refKind: 'pair',
                  networks: [red, green],
                },
              },
              {
                kind: 'compare',
                left: {
                  kind: 'wildcard',
                  value: 'anything',
                  refKind: 'pair',
                  networks: [red, green],
                },
                comparator: '!=',
                right: { kind: 'constant', value: -2 },
              },
            ],
          },
          {
            kind: 'compare',
            left: {
              kind: 'signal',
              signal: Signal('item', 'iron-plate'),
              refKind: 'single',
              network: green,
            },
            comparator: '<',
            right: { kind: 'constant', value: 0 },
          },
        ],
      },
      outputs: [
        {
          mode: 'copy',
          signal: { kind: 'wildcard', value: 'each' },
          input: { refKind: 'pair', networks: [red, green] },
        },
        {
          mode: 'constant',
          signal: { kind: 'signal', signal: Signal('item', 'signal-each', 'normal') },
          value: -5,
          input: { refKind: 'single', network: red },
        },
      ],
      elseOutputs: [
        {
          mode: 'constant',
          signal: { kind: 'wildcard', value: 'everything' },
          value: 2,
        },
      ],
    };
    const first = emittedBehavior(original);
    const result = decode(first, networks);
    expect(result.state).toBe('complete');
    expect(result.configuration).toEqual(original);
    if (result.state !== 'complete') return;
    const second = emittedBehavior(result.configuration);
    expect(second).toEqual(first);
    expect(result.configuration.condition.kind).toBe('or');
  });
});
