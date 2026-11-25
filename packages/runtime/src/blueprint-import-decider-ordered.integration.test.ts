import { SparseBus, signal } from '@comblang/factorio';
import { parseLosslessJson } from '@comblang/blueprint/document';
import type { NetworkId, ProducerId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { buildNativeBlueprintProjection } from '../../compiler/src/native-blueprint-projector.js';
import {
  decodeBlueprintDeciderControlBehavior,
  decodeBlueprintDeciderOrderedControlBehavior,
  materializeBlueprintDeciderOrderedImport,
  type BlueprintDeciderOrderedBudgets,
} from '../../compiler/src/blueprint-import-decider.js';
import type { DeciderProducerConfig, NativeCircuitIr } from '../../compiler/src/ir.js';
import {
  createSimulationFromNativeCircuitIr,
  createTestSessionFromNativeCircuitIr,
} from './elaboration.js';

const red = 'network:ordered-red' as NetworkId;
const green = 'network:ordered-green' as NetworkId;
const output = 'network:ordered-output' as NetworkId;
const producer = 'producer:ordered-decider' as ProducerId;
const provenance = { instancePath: [], expansionStack: [] };
const basePath = '$.blueprint.entities[0].control_behavior';
const budgets: BlueprintDeciderOrderedBudgets = {
  maxConditionRows: 8,
  maxOutputRows: 8,
  maxWorkUnits: 20_000,
  maxRetainedBytes: 200_000,
};
const fixture =
  '{"decider_conditions":{"conditions":[' +
  '{"first_signal":{"type":"virtual","name":"signal-each"},"first_signal_networks":{"red":true,"green":false},"comparator":"≥","constant":3,"compare_type":"and"},' +
  '{"first_signal":{"type":"virtual","name":"signal-A"},"first_signal_networks":{"red":false,"green":true},"comparator":">","constant":0,"compare_type":"and"},' +
  '{"first_signal":{"type":"virtual","name":"signal-each"},"first_signal_networks":{"red":true,"green":false},"comparator":"=","constant":2,"compare_type":"or"}' +
  '],"outputs":[' +
  '{"signal":{"type":"virtual","name":"signal-each"},"copy_count_from_input":true,"networks":{"red":true,"green":false}},' +
  '{"signal":{"type":"virtual","name":"signal-ok"},"copy_count_from_input":false,"constant":2}' +
  '],"else_outputs":[' +
  '{"signal":{"type":"virtual","name":"signal-fail"},"copy_count_from_input":false,"constant":3}' +
  ']}}';

function orderedResult(
  text = fixture,
  inputNetworks: { readonly red?: NetworkId; readonly green?: NetworkId } = { red, green },
  limits: BlueprintDeciderOrderedBudgets = budgets,
) {
  return decodeBlueprintDeciderOrderedControlBehavior(parseLosslessJson(text), inputNetworks, {
    path: basePath,
    budgets: limits,
  });
}

function irFor(config: DeciderProducerConfig): NativeCircuitIr {
  return {
    format: 'comblang-ncir',
    networks: [
      { id: red, name: 'ordered-red', color: 'red', fixedColor: 'red', provenance },
      { id: green, name: 'ordered-green', color: 'green', fixedColor: 'green', provenance },
      { id: output, name: 'ordered-output', color: 'red', fixedColor: 'red', provenance },
    ],
    entities: [],
    producers: [
      {
        id: producer,
        kind: 'decider',
        config,
        destinations: [output],
        provenance,
      },
    ],
  };
}

function nativeDecider(ir: NativeCircuitIr) {
  const projection = buildNativeBlueprintProjection(ir, {
    label: 'ordered Decider integration fixture',
    maxDeciderConditionRows: budgets.maxConditionRows,
  });
  const entity = projection.fcir.entities.find(
    ({ native }) => native.name === 'decider-combinator',
  );
  expect(entity).toBeDefined();
  const behavior = entity?.native.control_behavior as
    { readonly decider_conditions: NativeDeciderRows } | undefined;
  expect(behavior?.decider_conditions).toBeDefined();
  return behavior!.decider_conditions;
}

interface NativeDeciderRows {
  readonly conditions: readonly Record<string, unknown>[];
  readonly outputs: readonly Record<string, unknown>[];
  readonly else_outputs?: readonly Record<string, unknown>[];
}

function valuesByName(bus: SparseBus): Record<string, number> {
  return Object.fromEntries(bus.entries().map(([value, count]) => [value.name, count]));
}

function concreteValues(ir: NativeCircuitIr): Record<string, number> {
  const redValues = new SparseBus();
  redValues.add(signal('virtual', 'signal-A'), 5);
  redValues.add(signal('virtual', 'signal-B'), 2);
  redValues.add(signal('virtual', 'signal-C'), 1);
  const greenValues = new SparseBus();
  greenValues.add(signal('virtual', 'signal-A'), 1);
  greenValues.add(signal('virtual', 'signal-C'), 10);
  const simulation = createSimulationFromNativeCircuitIr(ir, [
    { network: red, values: redValues },
    { network: green, values: greenValues },
  ]);
  return valuesByName(simulation.step().read(output));
}

function valueSimulationValues(ir: NativeCircuitIr): Record<string, number> {
  const session = createTestSessionFromNativeCircuitIr<NetworkId>(ir, (network) => network);
  session.drive(red, [
    [signal('virtual', 'signal-A'), 5],
    [signal('virtual', 'signal-B'), 2],
    [signal('virtual', 'signal-C'), 1],
  ]);
  session.drive(green, [
    [signal('virtual', 'signal-A'), 1],
    [signal('virtual', 'signal-C'), 10],
  ]);
  session.tick(2);
  return valuesByName(session.read(output));
}

describe('ordered blueprint Decider runtime integration', () => {
  test('reuses the existing comparison tree through concrete/value simulation and native projection', () => {
    const decoded = orderedResult();
    expect(decoded.state).toBe('complete');
    if (decoded.state !== 'complete') return;
    const orderedConfig = materializeBlueprintDeciderOrderedImport(decoded);
    const ordinary = decodeBlueprintDeciderControlBehavior(
      parseLosslessJson(fixture),
      { red, green },
      { path: basePath },
    );
    expect(ordinary.state).toBe('complete');
    if (orderedConfig.state !== 'complete' || ordinary.state !== 'complete') return;

    const orderedIr = irFor(orderedConfig.configuration);
    const ordinaryIr = irFor(ordinary.configuration);
    const nativeOrdered = nativeDecider(orderedIr);
    const nativeOrdinary = nativeDecider(ordinaryIr);
    expect(nativeOrdered).toEqual(nativeOrdinary);
    expect(nativeOrdered.conditions).toMatchObject([
      { compare_type: 'and', first_signal_networks: { red: true, green: false } },
      { compare_type: 'and', first_signal_networks: { red: false, green: true } },
      { compare_type: 'or', first_signal_networks: { red: true, green: false } },
    ]);
    expect(nativeOrdered.outputs).toHaveLength(2);
    expect(nativeOrdered.else_outputs).toHaveLength(1);

    const expected = {
      'signal-A': 5,
      'signal-B': 2,
      'signal-ok': 4,
      'signal-fail': 3,
    };
    expect(concreteValues(orderedIr)).toEqual(expected);
    expect(concreteValues(ordinaryIr)).toEqual(expected);
    expect(valueSimulationValues(orderedIr)).toEqual(expected);
    expect(valueSimulationValues(ordinaryIr)).toEqual(expected);
  });

  test('blocks malformed, unmapped and over-budget rows before producer materialization', () => {
    const malformed = orderedResult(
      fixture.replace('"comparator":"≥"', '"comparator":"approximately"'),
    );
    expect(malformed).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.conditions[0].comparator`,
        }),
      ],
    });
    expect(materializeBlueprintDeciderOrderedImport(malformed)).toMatchObject({ state: 'blocked' });

    const missingGreen = orderedResult(fixture, { red });
    expect(missingGreen).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          path: `${basePath}.decider_conditions.conditions[1].first_signal_networks.green`,
        }),
      ],
    });

    const overBudget = orderedResult(
      fixture,
      { red, green },
      {
        ...budgets,
        maxConditionRows: 2,
      },
    );
    expect(overBudget).toMatchObject({
      state: 'blocked',
      diagnostics: [expect.objectContaining({ message: expect.stringContaining('row limit') })],
    });
  });

  test('keeps explicitly empty ELSE in the materialized IR and native projection', () => {
    const text =
      '{"decider_conditions":{"conditions":[{"first_signal":{"type":"virtual","name":"signal-A"},"constant":0}],"outputs":[],"else_outputs":[]}}';
    const decoded = orderedResult(text);
    expect(decoded.state).toBe('complete');
    if (decoded.state !== 'complete') return;
    const materialized = materializeBlueprintDeciderOrderedImport(decoded);
    expect(materialized.state).toBe('complete');
    if (materialized.state !== 'complete') return;
    expect(materialized.configuration).toHaveProperty('elseOutputs', []);
    expect(nativeDecider(irFor(materialized.configuration))).toHaveProperty('else_outputs', []);
  });
});
