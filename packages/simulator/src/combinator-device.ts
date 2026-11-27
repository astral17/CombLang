import {
  constantConfigurationToSparseBus,
  classifyConstantConfigurationSupport,
  canonicalizeConstantConfiguration,
  readsGreen,
  readsRed,
  SparseBus,
  type CircuitNetworkSelection,
  type ConstantConfiguration,
} from '@comblang/factorio';
import type { DeviceId, NetworkId } from '@comblang/shared';

import { evaluateArithmetic, type ArithmeticCombinatorConfig } from './arithmetic.js';
import type { CircuitInput } from './circuit-input.js';
import {
  deciderConditionUsesEach,
  evaluateDecider,
  evaluateDeciderCondition,
  preparedDeciderIndexFor,
  type PreparedDeciderIndex,
  type DeciderCombinatorConfig,
  type DeciderCondition,
} from './decider.js';
import type { NetworkOutput, SimulationReader, SynchronousDevice } from './kernel.js';
import {
  aggregateBusValues,
  knownBus,
  throughDevice,
  unknownBus,
  type BusValue,
} from './bus-value.js';
import type {
  ValueNetworkOutput,
  ValueSimulationReader,
  ValueSynchronousDevice,
} from './value-kernel.js';
import { evaluateSelector, type SelectorCombinatorConfig } from './selector.js';

export interface InputConnectorNetworks {
  readonly red?: NetworkId;
  readonly green?: NetworkId;
}

interface DeviceNetworks {
  readonly id: DeviceId;
  readonly inputNetworks: InputConnectorNetworks;
  readonly outputNetworks: readonly NetworkId[];
}

export interface ArithmeticDeviceConfig extends DeviceNetworks {
  readonly combinator: ArithmeticCombinatorConfig;
}

export interface DeciderDeviceConfig extends DeviceNetworks {
  readonly combinator: DeciderCombinatorConfig;
}

export interface SelectorDeviceConfig extends DeviceNetworks {
  readonly combinator: SelectorCombinatorConfig;
}

export interface ConstantDeviceConfig {
  readonly id: DeviceId;
  readonly outputNetworks: readonly NetworkId[];
  readonly configuration: ConstantConfiguration;
}

function validateNetworks(config: DeviceNetworks): void {
  if (
    config.inputNetworks.red !== undefined &&
    config.inputNetworks.red === config.inputNetworks.green
  ) {
    throw new Error(`Device ${config.id} cannot read one logical network as both wire colors.`);
  }
  if (new Set(config.outputNetworks).size !== config.outputNetworks.length) {
    throw new Error(`Device ${config.id} has duplicate output networks.`);
  }
}

function readInputs(snapshot: SimulationReader, networkIds: InputConnectorNetworks): CircuitInput {
  return {
    red: networkIds.red === undefined ? new SparseBus() : snapshot.read(networkIds.red),
    green: networkIds.green === undefined ? new SparseBus() : snapshot.read(networkIds.green),
  };
}

function broadcast(values: SparseBus, networkIds: readonly NetworkId[]): NetworkOutput[] {
  return networkIds.map((networkId) => ({ networkId, values: values.clone() }));
}

interface ValueCircuitInput {
  readonly red: BusValue;
  readonly green: BusValue;
}

function readValueInputs(
  snapshot: ValueSimulationReader,
  networkIds: InputConnectorNetworks,
): ValueCircuitInput {
  return {
    red: networkIds.red === undefined ? knownBus() : snapshot.read(networkIds.red),
    green: networkIds.green === undefined ? knownBus() : snapshot.read(networkIds.green),
  };
}

function selectedValues(
  input: ValueCircuitInput,
  selections: readonly (CircuitNetworkSelection | undefined)[],
): BusValue[] {
  const result: BusValue[] = [];
  if (selections.some((selection) => readsRed(selection))) result.push(input.red);
  if (selections.some((selection) => readsGreen(selection))) result.push(input.green);
  return result;
}

function concreteInput(input: ValueCircuitInput): CircuitInput {
  return {
    red: input.red.kind === 'known' ? input.red.bus : new SparseBus(),
    green: input.green.kind === 'known' ? input.green.bus : new SparseBus(),
  };
}

function valueBroadcast(value: BusValue, networkIds: readonly NetworkId[]): ValueNetworkOutput[] {
  return networkIds.map((networkId) => ({ networkId, value }));
}

function conditionSelections(
  condition: DeciderCombinatorConfig['condition'],
): (CircuitNetworkSelection | undefined)[] {
  if (condition.kind === 'ordered') {
    return condition.rows.flatMap(({ comparison }) => conditionSelections(comparison));
  }
  if (condition.kind === 'and' || condition.kind === 'or') {
    return condition.conditions.flatMap(conditionSelections);
  }
  return [
    condition.left.networks,
    ...(condition.right.kind === 'constant' ? [] : [condition.right.networks]),
  ];
}

function outputSelections(
  outputs: readonly DeciderCombinatorConfig['outputs'][number][],
): (CircuitNetworkSelection | undefined)[] {
  return outputs
    .filter(
      (output) =>
        output.mode === 'copy' ||
        (output.signal.kind === 'wildcard' && output.signal.value !== 'each'),
    )
    .map((output) => output.networks);
}

function evaluateDeciderWithPreparation(
  config: DeciderCombinatorConfig,
  input: CircuitInput,
  prepared:
    { readonly config: DeciderCombinatorConfig; readonly index: PreparedDeciderIndex } | undefined,
): SparseBus {
  return prepared?.config === config
    ? prepared.index.evaluate(input)
    : evaluateDecider(config, input);
}

type ValueConditionResult =
  | { readonly kind: 'known'; readonly value: boolean }
  | Extract<BusValue, { readonly kind: 'unknown' }>;

function evaluateValueCondition(
  condition: DeciderCondition,
  input: ValueCircuitInput,
): ValueConditionResult {
  if (condition.kind === 'ordered') {
    let hasGroup = false;
    let groupUnknown: BusValue[] = [];
    let groupFailed = false;
    let anyUnknown: BusValue[] = [];
    for (const row of condition.rows) {
      if (row.startsGroup && hasGroup) {
        if (!groupFailed && groupUnknown.length === 0) return { kind: 'known', value: true };
        if (!groupFailed) anyUnknown.push(...groupUnknown);
        groupUnknown = [];
        groupFailed = false;
      }
      hasGroup = true;
      if (groupFailed) continue;
      const result = evaluateValueCondition(row.comparison, input);
      if (result.kind === 'known') {
        if (!result.value) groupFailed = true;
      } else {
        groupUnknown.push(result);
      }
    }
    if (!hasGroup) throw new Error('An ordered decider condition cannot be empty.');
    if (!groupFailed && groupUnknown.length === 0) return { kind: 'known', value: true };
    if (!groupFailed) anyUnknown.push(...groupUnknown);
    if (anyUnknown.length > 0) {
      const result = aggregateBusValues(anyUnknown);
      if (result.kind === 'unknown') return result;
      throw new Error('Unknown condition dependencies unexpectedly became Known.');
    }
    return { kind: 'known', value: false };
  }
  if (condition.kind === 'and' || condition.kind === 'or') {
    if (condition.conditions.length === 0) {
      throw new Error(`A decider ${condition.kind.toUpperCase()} group cannot be empty.`);
    }
    const unknown: BusValue[] = [];
    for (const child of condition.conditions) {
      const result = evaluateValueCondition(child, input);
      if (result.kind === 'known') {
        if (condition.kind === 'and' && !result.value) return { kind: 'known', value: false };
        if (condition.kind === 'or' && result.value) return { kind: 'known', value: true };
      } else {
        unknown.push(result);
      }
    }
    if (unknown.length > 0) {
      const result = aggregateBusValues(unknown);
      if (result.kind === 'unknown') return result;
      throw new Error('Unknown condition dependencies unexpectedly became Known.');
    }
    return { kind: 'known', value: condition.kind === 'and' };
  }

  const dependency = aggregateBusValues(selectedValues(input, conditionSelections(condition)));
  if (dependency.kind === 'unknown') return dependency;
  return {
    kind: 'known',
    value: evaluateDeciderCondition(condition, concreteInput(input)),
  };
}

export class ArithmeticCombinatorDevice implements SynchronousDevice {
  readonly id: DeviceId;
  readonly #config: ArithmeticDeviceConfig;

  constructor(config: ArithmeticDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
  }

  evaluate(snapshot: SimulationReader): readonly NetworkOutput[] {
    const input = readInputs(snapshot, this.#config.inputNetworks);
    return broadcast(
      evaluateArithmetic(this.#config.combinator, input),
      this.#config.outputNetworks,
    );
  }
}

export class DeciderCombinatorDevice implements SynchronousDevice {
  readonly id: DeviceId;
  readonly #config: DeciderDeviceConfig;
  readonly #prepared:
    { readonly config: DeciderCombinatorConfig; readonly index: PreparedDeciderIndex } | undefined;

  constructor(config: DeciderDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
    const index = preparedDeciderIndexFor(config.combinator);
    this.#prepared = index === undefined ? undefined : { config: config.combinator, index };
  }

  evaluate(snapshot: SimulationReader): readonly NetworkOutput[] {
    const input = readInputs(snapshot, this.#config.inputNetworks);
    return broadcast(
      evaluateDeciderWithPreparation(this.#config.combinator, input, this.#prepared),
      this.#config.outputNetworks,
    );
  }
}

export class SelectorCombinatorDevice implements SynchronousDevice {
  readonly id: DeviceId;
  readonly #config: SelectorDeviceConfig;

  constructor(config: SelectorDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
  }

  evaluate(snapshot: SimulationReader): readonly NetworkOutput[] {
    const input = readInputs(snapshot, this.#config.inputNetworks);
    return broadcast(evaluateSelector(this.#config.combinator, input), this.#config.outputNetworks);
  }
}

export class SelectorValueCombinatorDevice implements ValueSynchronousDevice {
  readonly id: DeviceId;
  readonly #config: SelectorDeviceConfig;

  constructor(config: SelectorDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
  }

  evaluate(snapshot: ValueSimulationReader): readonly ValueNetworkOutput[] {
    const input = readValueInputs(snapshot, this.#config.inputNetworks);
    const dependency = aggregateBusValues([input.red, input.green]);
    const output =
      dependency.kind === 'unknown'
        ? throughDevice(dependency, this.id)
        : knownBus(evaluateSelector(this.#config.combinator, concreteInput(input)));
    return valueBroadcast(output, this.#config.outputNetworks);
  }
}

export class ConstantCombinatorDevice implements SynchronousDevice {
  readonly id: DeviceId;
  readonly #config: ConstantDeviceConfig;

  constructor(config: ConstantDeviceConfig) {
    validateNetworks({
      id: config.id,
      inputNetworks: {},
      outputNetworks: config.outputNetworks,
    });
    this.id = config.id;
    this.#config = {
      ...config,
      configuration: canonicalizeConstantConfiguration(config.configuration),
    };
  }

  evaluate(_snapshot: SimulationReader): readonly NetworkOutput[] {
    return broadcast(
      constantConfigurationToSparseBus(this.#config.configuration),
      this.#config.outputNetworks,
    );
  }
}

export class ArithmeticValueCombinatorDevice implements ValueSynchronousDevice {
  readonly id: DeviceId;
  readonly #config: ArithmeticDeviceConfig;

  constructor(config: ArithmeticDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
  }

  evaluate(snapshot: ValueSimulationReader): readonly ValueNetworkOutput[] {
    const input = readValueInputs(snapshot, this.#config.inputNetworks);
    const selections = [this.#config.combinator.left, this.#config.combinator.right]
      .filter((operand) => operand.kind !== 'constant')
      .map((operand) => operand.networks);
    const dependency = aggregateBusValues(selectedValues(input, selections));
    const output =
      dependency.kind === 'unknown'
        ? throughDevice(dependency, this.id)
        : knownBus(evaluateArithmetic(this.#config.combinator, concreteInput(input)));
    return valueBroadcast(output, this.#config.outputNetworks);
  }
}

export class DeciderValueCombinatorDevice implements ValueSynchronousDevice {
  readonly id: DeviceId;
  readonly #config: DeciderDeviceConfig;
  readonly #prepared:
    { readonly config: DeciderCombinatorConfig; readonly index: PreparedDeciderIndex } | undefined;

  constructor(config: DeciderDeviceConfig) {
    validateNetworks(config);
    this.id = config.id;
    this.#config = config;
    const index = preparedDeciderIndexFor(config.combinator);
    this.#prepared = index === undefined ? undefined : { config: config.combinator, index };
  }

  evaluate(snapshot: ValueSimulationReader): readonly ValueNetworkOutput[] {
    const input = readValueInputs(snapshot, this.#config.inputNetworks);
    const prepared =
      this.#prepared?.config === this.#config.combinator ? this.#prepared.index : undefined;
    const usesEach =
      prepared !== undefined || deciderConditionUsesEach(this.#config.combinator.condition);
    if (!usesEach) {
      const condition = evaluateValueCondition(this.#config.combinator.condition, input);
      if (condition.kind === 'unknown') {
        return valueBroadcast(throughDevice(condition, this.id), this.#config.outputNetworks);
      }
      const activeOutputs = condition.value
        ? this.#config.combinator.outputs
        : (this.#config.combinator.elseOutputs ?? []);
      const outputDependency = aggregateBusValues(
        selectedValues(input, outputSelections(activeOutputs)),
      );
      const output =
        outputDependency.kind === 'unknown'
          ? throughDevice(outputDependency, this.id)
          : knownBus(
              evaluateDeciderWithPreparation(
                this.#config.combinator,
                concreteInput(input),
                this.#prepared,
              ),
            );
      return valueBroadcast(output, this.#config.outputNetworks);
    }

    // Each can select a different branch per signal. Until the value kernel
    // models partial buses, retain the conservative whole-bus dependency rule.
    const selections =
      prepared === undefined
        ? [
            ...conditionSelections(this.#config.combinator.condition),
            ...outputSelections(this.#config.combinator.outputs),
            ...outputSelections(this.#config.combinator.elseOutputs ?? []),
          ]
        : [prepared.valueDependencyMask];
    const dependency = aggregateBusValues(selectedValues(input, selections));
    const output =
      dependency.kind === 'unknown'
        ? throughDevice(dependency, this.id)
        : knownBus(
            evaluateDeciderWithPreparation(
              this.#config.combinator,
              concreteInput(input),
              this.#prepared,
            ),
          );
    return valueBroadcast(output, this.#config.outputNetworks);
  }
}

export class ConstantValueCombinatorDevice implements ValueSynchronousDevice {
  readonly id: DeviceId;
  readonly #config: ConstantDeviceConfig;

  constructor(config: ConstantDeviceConfig) {
    validateNetworks({
      id: config.id,
      inputNetworks: {},
      outputNetworks: config.outputNetworks,
    });
    this.id = config.id;
    this.#config = {
      ...config,
      configuration: canonicalizeConstantConfiguration(config.configuration),
    };
  }

  evaluate(_snapshot: ValueSimulationReader): readonly ValueNetworkOutput[] {
    const support = classifyConstantConfigurationSupport(this.#config.configuration);
    const value =
      support.status === 'supported'
        ? knownBus(constantConfigurationToSparseBus(this.#config.configuration))
        : unknownBus([
            {
              id: `unmodeled:${this.id}:constant-configuration`,
              description: `Unmodeled Constant configuration for ${this.id}: ${support.reasons.join(', ')}.`,
            },
          ]);
    return valueBroadcast(value, this.#config.outputNetworks);
  }
}
