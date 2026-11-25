import { signal } from '@comblang/factorio';
import {
  LosslessJsonArray,
  LosslessJsonObject,
  parseLosslessJson,
} from '@comblang/blueprint/document';
import type { NetworkId, ProducerId, SourceFileId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { bindDeciderConfigurationTemplate } from './decider-configuration-binding.js';
import { createDeciderConfigurationTemplate } from './decider-configuration-template.js';
import { createBlueprintParameterSession } from './blueprint-parameters.js';
import {
  BlueprintDeciderOrderedProjectionError,
  BlueprintJsonError,
  lowerNativeBlueprintConfig,
  projectBlueprintDeciderOrderedControlBehavior,
} from './blueprint-native-config.js';
import {
  decodeBlueprintDeciderControlBehavior,
  decodeBlueprintDeciderOrderedControlBehavior,
  type BlueprintDeciderOrderedBudgets,
} from './blueprint-import-decider.js';
import type { NativeCircuitIr } from './ir.js';

const network = (value: number) => `network:${value}` as NetworkId;
const producer = (value: number) => `producer:${value}` as ProducerId;
const provenance = { instancePath: [], expansionStack: [] };
const projectionPath = '$.fixture.control_behavior';
const projectionBudgets: BlueprintDeciderOrderedBudgets = {
  maxConditionRows: 32,
  maxOutputRows: 32,
  maxWorkUnits: 10_000,
  maxRetainedBytes: 100_000,
};

function parsed(value: string) {
  return parseLosslessJson(value);
}

function projectionNetworks() {
  return new Map([
    [network(1), 'red' as const],
    [network(2), 'green' as const],
  ]);
}

function projectionInput(value: string) {
  const source = parsed(value);
  const result = decodeBlueprintDeciderOrderedControlBehavior(
    source,
    { red: network(1), green: network(2) },
    { path: projectionPath, budgets: projectionBudgets },
  );
  expect(result.state).toBe('complete');
  if (result.state !== 'complete') throw new Error('Projection fixture failed to decode.');
  return { source, ordered: result.ordered };
}

function projectionIr(
  configuration: NonNullable<
    ReturnType<typeof decodeBlueprintDeciderControlBehavior>['configuration']
  >,
): NativeCircuitIr {
  return {
    format: 'comblang-ncir',
    networks: [
      { id: network(1), color: 'red', provenance },
      { id: network(2), color: 'green', provenance },
    ],
    entities: [],
    producers: [
      {
        id: producer(99),
        kind: 'decider',
        provenance,
        destinations: [],
        config: configuration,
      },
    ],
  };
}

describe('native blueprint configuration lowering', () => {
  test('projects ordered Decider rows and lanes directly with native normalization', () => {
    const { source, ordered } = projectionInput(
      '{"decider_conditions":{"conditions":[' +
        '{"first_signal":{"type":"virtual","name":"signal-A"},"first_signal_networks":{"red":true,"green":false},"constant":3},' +
        '{"first_signal":{"type":"virtual","name":"signal-B","quality":"rare"},"first_signal_networks":{"red":false,"green":true},"comparator":"≤","second_signal":{"type":"virtual","name":"signal-each"},"second_signal_networks":{"red":true,"green":false},"compare_type":"and"},' +
        '{"first_signal":{"type":"virtual","name":"signal-C"},"first_signal_networks":{"red":true,"green":true},"comparator":"≠","second_signal":{"type":"item","name":"iron-ore"},"second_signal_networks":{"red":true,"green":true}}' +
        '],"outputs":[' +
        '{"signal":{"type":"virtual","name":"signal-each"},"copy_count_from_input":true,"networks":{"red":true,"green":false}},' +
        '{"signal":{"type":"item","name":"iron-ore"},"copy_count_from_input":false,"constant":-0}' +
        '],"else_outputs":[]}}',
    );
    const projected = projectBlueprintDeciderOrderedControlBehavior(ordered, projectionNetworks(), {
      path: projectionPath,
      budgets: projectionBudgets,
    });
    const canonical = decodeBlueprintDeciderControlBehavior(source, {
      red: network(1),
      green: network(2),
    });
    expect(canonical.state).toBe('complete');
    if (canonical.state !== 'complete') return;
    const ordinary = lowerNativeBlueprintConfig(projectionIr(canonical.configuration), 16);
    const ordinaryConditions = ordinary.combinators[0]?.entity.control_behavior
      .decider_conditions as { conditions: unknown[]; outputs: unknown[] };
    const actual = projected.controlBehavior.decider_conditions;

    expect(actual.conditions).toEqual(ordinaryConditions.conditions);
    expect(actual.outputs).toEqual(ordinaryConditions.outputs);
    expect(actual).toHaveProperty('else_outputs', []);
    expect(actual.conditions).toEqual([
      {
        first_signal: { type: 'virtual', name: 'signal-A' },
        first_signal_networks: { red: true, green: false },
        comparator: '<',
        constant: 3,
        compare_type: 'and',
      },
      {
        first_signal: { type: 'virtual', name: 'signal-each' },
        first_signal_networks: { red: true, green: false },
        comparator: '≥',
        second_signal: { type: 'virtual', name: 'signal-B', quality: 'rare' },
        second_signal_networks: { red: false, green: true },
        compare_type: 'and',
      },
      {
        first_signal: { type: 'virtual', name: 'signal-C' },
        first_signal_networks: { red: true, green: true },
        comparator: '≠',
        second_signal: { name: 'iron-ore' },
        second_signal_networks: { red: true, green: true },
        compare_type: 'or',
      },
    ]);
    expect(actual.outputs).toEqual([
      {
        signal: { type: 'virtual', name: 'signal-each' },
        copy_count_from_input: true,
        networks: { red: true, green: false },
      },
      { signal: { name: 'iron-ore' }, copy_count_from_input: false, constant: -0 },
    ]);
    expect(projected.source.conditions).toBeInstanceOf(LosslessJsonArray);
    const sourceDecider = (source as LosslessJsonObject).get('decider_conditions');
    expect(sourceDecider).toBeInstanceOf(LosslessJsonObject);
    if (!(sourceDecider instanceof LosslessJsonObject)) return;
    expect(projected.source.conditions).toBe(sourceDecider.get('conditions'));
    expect(projected.source.outputs).toBe(sourceDecider.get('outputs'));
    expect(projected.source.elseOutputs).toBe(sourceDecider.get('else_outputs'));
    expect(
      Object.is(actual.outputs[1] && (actual.outputs[1] as { constant: number }).constant, -0),
    ).toBe(true);
    expect(actual.conditions).toMatchObject([
      { compare_type: 'and', comparator: '<', constant: 3 },
      {
        compare_type: 'and',
        first_signal: { name: 'signal-each', type: 'virtual' },
        comparator: '≥',
        second_signal: { name: 'signal-B', type: 'virtual', quality: 'rare' },
      },
      { compare_type: 'or', comparator: '≠' },
    ]);
  });

  test('keeps absent ELSE absent while retaining the exact source arrays', () => {
    const { ordered } = projectionInput(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"signal-A"},"constant":0}],"outputs":[]}}',
    );
    const projected = projectBlueprintDeciderOrderedControlBehavior(ordered, projectionNetworks(), {
      path: projectionPath,
      budgets: projectionBudgets,
    });
    expect(projected.controlBehavior.decider_conditions).not.toHaveProperty('else_outputs');
    expect(projected.source.elseOutputs).toBeUndefined();
    expect(ordered.elseOutputsPresent).toBe(false);
  });

  test('bounds ordered projection, supports cancellation, and reports native field paths', () => {
    const { ordered } = projectionInput(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"signal-A"},"constant":0}],"outputs":[{"signal":{"name":"signal-out"},"copy_count_from_input":true}],"else_outputs":[{"signal":{"name":"signal-alt"},"copy_count_from_input":true}]}}',
    );
    const project = (
      budgets: BlueprintDeciderOrderedBudgets,
      signal?: AbortSignal,
      colors = projectionNetworks(),
    ) =>
      projectBlueprintDeciderOrderedControlBehavior(ordered, colors, {
        path: projectionPath,
        budgets,
        ...(signal === undefined ? {} : { signal }),
      });
    const { ordered: twoConditions } = projectionInput(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"signal-A"},"constant":0},{"first_signal":{"name":"signal-B"},"constant":0}],"outputs":[]}}',
    );
    expect(() =>
      projectBlueprintDeciderOrderedControlBehavior(twoConditions, projectionNetworks(), {
        path: projectionPath,
        budgets: { ...projectionBudgets, maxConditionRows: 1 },
      }),
    ).toThrow(
      expect.objectContaining({
        path: `${projectionPath}.decider_conditions.conditions`,
      }),
    );
    expect(() => project({ ...projectionBudgets, maxOutputRows: 1 })).toThrow(
      expect.objectContaining({
        name: 'BlueprintDeciderOrderedProjectionError',
        path: `${projectionPath}.decider_conditions.else_outputs`,
      }),
    );
    expect(() => project({ ...projectionBudgets, maxWorkUnits: 1 })).toThrow(
      BlueprintDeciderOrderedProjectionError,
    );
    expect(() => project({ ...projectionBudgets, maxRetainedBytes: 1 })).toThrow(
      BlueprintDeciderOrderedProjectionError,
    );
    const aborted = new AbortController();
    aborted.abort();
    expect(() => project(projectionBudgets, aborted.signal)).toThrow(
      expect.objectContaining({ name: 'AbortError' }),
    );
    let abortReads = 0;
    const observedSignal = {
      get aborted() {
        abortReads += 1;
        return abortReads >= 3;
      },
    } as AbortSignal;
    expect(() => project(projectionBudgets, observedSignal)).toThrow(
      expect.objectContaining({ name: 'AbortError' }),
    );

    const { ordered: missingGreen } = projectionInput(
      '{"decider_conditions":{"conditions":[{"first_signal":{"name":"signal-A"},"first_signal_networks":{"red":false,"green":true},"comparator":">","second_signal":{"type":"virtual","name":"signal-each"},"second_signal_networks":{"red":true,"green":false}}],"outputs":[]}}',
    );
    try {
      projectBlueprintDeciderOrderedControlBehavior(
        missingGreen,
        new Map([[network(1), 'red' as const]]),
        { path: projectionPath, budgets: projectionBudgets },
      );
      throw new Error('Expected unresolved Network failure.');
    } catch (error) {
      expect(error).toBeInstanceOf(BlueprintDeciderOrderedProjectionError);
      expect(error).toMatchObject({
        path: `${projectionPath}.decider_conditions.conditions[0].first_signal_networks`,
      });
    }
  });

  test('resolves logical inputs and color selections before JSON assembly', () => {
    const A = signal('virtual', 'signal-A');
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
        { id: network(3), color: 'red', provenance },
      ],
      entities: [],
      producers: [
        {
          id: producer(1),
          kind: 'arithmetic',
          provenance,
          destinations: [network(3)],
          config: {
            left: { kind: 'each', refKind: 'pair', networks: [network(1), network(2)] },
            operation: 'multiply',
            right: { kind: 'constant', value: 2 },
            output: { kind: 'signal', signal: A },
          },
        },
      ],
    };

    const lowered = lowerNativeBlueprintConfig(ir, 1024);

    expect(lowered.combinators[0]?.inputNetworks).toEqual([network(1), network(2)]);
    expect(lowered.combinators[0]?.entity).toMatchObject({
      name: 'arithmetic-combinator',
      control_behavior: {
        arithmetic_conditions: {
          first_signal_networks: { red: true, green: true },
          operation: '*',
          second_constant: 2,
        },
      },
    });
  });

  test('binds a concrete Decider Signal into the normalized native second slot', () => {
    const session = createBlueprintParameterSession();
    const selected = session.signal('Concrete left', {
      defaultValue: signal('virtual', 'signal-A', 'rare'),
    });
    const template = createDeciderConfigurationTemplate(session, {
      condition: {
        kind: 'compare',
        left: {
          kind: 'signal',
          signal: selected,
          refKind: 'single',
          network: network(1),
        },
        comparator: '<',
        right: {
          kind: 'wildcard',
          value: 'each',
          refKind: 'single',
          network: network(2),
        },
      },
      outputs: [],
    });
    const config = bindDeciderConfigurationTemplate(template, [
      { parameter: selected, value: signal('virtual', 'signal-B', 'uncommon') },
    ]);
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
      ],
      entities: [],
      producers: [
        {
          id: producer(7),
          kind: 'decider',
          provenance,
          destinations: [],
          config,
        },
      ],
    };

    expect(
      lowerNativeBlueprintConfig(ir, 1024).combinators[0]?.entity.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        conditions: [
          {
            first_signal: { type: 'virtual', name: 'signal-each' },
            first_signal_networks: { red: false, green: true },
            comparator: '>',
            second_signal: { type: 'virtual', name: 'signal-B', quality: 'uncommon' },
            second_signal_networks: { red: true, green: false },
          },
        ],
      },
    });
  });

  test('lowers ordered legacy Constant outputs with explicit normal quality and indices', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [],
      entities: [],
      producers: [
        {
          id: producer(3),
          kind: 'constant',
          provenance,
          destinations: [],
          config: {
            outputs: [
              { signal: signal('virtual', 'signal-A'), value: 4 },
              { signal: signal('virtual', 'signal-A', 'normal'), value: -2 },
              { signal: signal('virtual', 'signal-B'), value: 0 },
            ],
          },
        },
      ],
    };

    expect(lowerNativeBlueprintConfig(ir, 1024).combinators[0]?.entity).toEqual({
      name: 'constant-combinator',
      control_behavior: {
        is_on: true,
        sections: {
          sections: [
            {
              index: 1,
              active: true,
              multiplier: 1,
              filters: [
                {
                  index: 1,
                  type: 'virtual',
                  name: 'signal-A',
                  quality: 'normal',
                  comparator: '=',
                  count: 4,
                },
                {
                  index: 2,
                  type: 'virtual',
                  name: 'signal-A',
                  quality: 'normal',
                  comparator: '=',
                  count: -2,
                },
                {
                  index: 3,
                  type: 'virtual',
                  name: 'signal-B',
                  quality: 'normal',
                  comparator: '=',
                  count: 0,
                },
              ],
            },
          ],
        },
      },
    });
  });

  test('rejects an unresolved destination instead of silently selecting red', () => {
    const source = {
      fileId: 'file:destination.factorio.ts' as SourceFileId,
      start: 10,
      end: 20,
    };
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [],
      entities: [],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          provenance: { ...provenance, source },
          destinations: [network(99)],
          config: { outputs: [] },
        },
      ],
    };

    expect(() => lowerNativeBlueprintConfig(ir, 1024)).toThrowError(
      expect.objectContaining<Partial<BlueprintJsonError>>({
        code: 'BP1001',
        span: source,
        message: 'No resolved color for destination Network network:99.',
      }),
    );
  });

  test('includes else-only Decider inputs in native wiring', () => {
    const A = signal('virtual', 'signal-A');
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
        { id: network(3), color: 'red', provenance },
      ],
      entities: [],
      producers: [
        {
          id: producer(2),
          kind: 'decider',
          provenance,
          destinations: [network(3)],
          config: {
            condition: {
              kind: 'compare',
              left: {
                kind: 'signal',
                signal: A,
                refKind: 'single',
                network: network(1),
              },
              comparator: '>',
              right: { kind: 'constant', value: 0 },
            },
            outputs: [],
            elseOutputs: [
              {
                mode: 'copy',
                signal: { kind: 'signal', signal: A },
                input: { refKind: 'single', network: network(2) },
              },
            ],
          },
        },
      ],
    };

    const lowered = lowerNativeBlueprintConfig(ir, 1024);

    expect(lowered.combinators[0]?.inputNetworks).toEqual([network(1), network(2)]);
    expect(lowered.combinators[0]?.entity.control_behavior).toMatchObject({
      decider_conditions: {
        else_outputs: [{ networks: { red: false, green: true } }],
      },
    });
  });

  test('lowers Selector select and count configurations without arithmetic rows', () => {
    const index = signal('virtual', 'signal-index');
    const output = signal('virtual', 'signal-output');
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
        { id: network(3), color: 'red', provenance },
      ],
      entities: [],
      producers: [
        {
          id: producer(4),
          kind: 'selector',
          provenance,
          destinations: [network(3)],
          config: {
            operation: 'select',
            input: { refKind: 'pair', networks: [network(1), network(2)] },
            selectMax: false,
            index,
          },
        },
        {
          id: producer(5),
          kind: 'selector',
          provenance,
          destinations: [network(3)],
          config: {
            operation: 'count',
            input: { refKind: 'single', network: network(1) },
            output,
          },
        },
        {
          id: producer(6),
          kind: 'selector',
          provenance,
          destinations: [network(3)],
          config: {
            operation: 'select',
            input: { refKind: 'pair', networks: [network(2), network(1)] },
            selectMax: true,
            index: 7,
          },
        },
      ],
    };

    const lowered = lowerNativeBlueprintConfig(ir, 1024);

    expect(lowered.combinators.map(({ inputNetworks }) => inputNetworks)).toEqual([
      [network(1), network(2)],
      [network(1)],
      [network(2), network(1)],
    ]);
    expect(lowered.combinators.map(({ entity }) => entity)).toEqual([
      {
        name: 'selector-combinator',
        control_behavior: {
          operation: 'select',
          select_max: false,
          index_signal: { type: 'virtual', name: 'signal-index' },
        },
      },
      {
        name: 'selector-combinator',
        control_behavior: {
          operation: 'count',
          count_signal: { type: 'virtual', name: 'signal-output' },
        },
      },
      {
        name: 'selector-combinator',
        control_behavior: {
          operation: 'select',
          select_max: true,
          index_constant: 7,
        },
      },
    ]);
  });
});
