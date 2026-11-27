import { constantConfigurationFromOutputs } from '@comblang/factorio';
import type { NetworkId, ProducerId, SourceSpan } from '@comblang/shared';
import type {
  BlueprintDeciderOrderedBudgets,
  BlueprintDeciderOrderedConfiguration,
} from './blueprint-import-decider.js';

import type {
  ArithmeticOperation,
  CircuitColor,
  CircuitProducerNode,
  Comparator,
  LogicalDeciderCondition,
  LogicalOrderedDeciderCondition,
  LogicalDeciderOutput,
  LogicalNetworkRef,
  LogicalConditionRight,
  NativeCircuitIr,
  Quantifier,
} from './ir.js';
import { nativeDeciderConditionGroups } from './native-decider-conditions.js';
import {
  comparatorJson,
  constantEntityControlBehavior,
  signalJson,
} from './native-blueprint-fields.js';
import { producerInputNetworkIds } from './producer-network-references.js';

export class BlueprintJsonError extends Error {
  readonly code = 'BP1001';
  readonly span: SourceSpan | undefined;

  constructor(message: string, span?: SourceSpan) {
    super(message);
    this.name = 'BlueprintJsonError';
    this.span = span;
  }
}

export interface NativeCombinatorEntityConfig {
  readonly name:
    'arithmetic-combinator' | 'constant-combinator' | 'decider-combinator' | 'selector-combinator';
  readonly control_behavior: Record<string, unknown>;
}

export interface LoweredNativeCombinator {
  readonly producer: CircuitProducerNode;
  readonly inputNetworks: readonly NetworkId[];
  readonly entity: NativeCombinatorEntityConfig;
}

export interface LoweredNativeBlueprintConfig {
  readonly networkColors: ReadonlyMap<NetworkId, CircuitColor>;
  readonly combinators: readonly LoweredNativeCombinator[];
}

type NetworkSelection = (
  reference: LogicalNetworkRef,
  fieldPath?: string,
) => { red: boolean; green: boolean };

export interface BlueprintDeciderOrderedProjectionOptions {
  readonly path?: string;
  readonly signal?: AbortSignal;
  readonly budgets: BlueprintDeciderOrderedBudgets;
}

export interface ProjectedBlueprintDeciderControlBehavior {
  readonly decider_conditions: {
    readonly conditions: readonly Record<string, unknown>[];
    readonly outputs: readonly Record<string, unknown>[];
    readonly else_outputs?: readonly Record<string, unknown>[];
  };
}

/** @internal Bounded direct native projection of a validated ordered Decider. */
export interface BlueprintDeciderOrderedProjection {
  readonly controlBehavior: ProjectedBlueprintDeciderControlBehavior;
  /** Exact lossless input arrays; native field normalization is not applied here. */
  readonly source: BlueprintDeciderOrderedConfiguration['source'];
  /** Deterministic host estimates for the newly projected rows, not measured heap usage. */
  readonly retainedBytesEstimate: number;
  readonly workUnits: number;
}

export class BlueprintDeciderOrderedProjectionError extends Error {
  readonly code = 'BP1001';
  readonly path: string;

  constructor(message: string, path: string) {
    super(message);
    this.name = 'BlueprintDeciderOrderedProjectionError';
    this.path = path;
  }
}

interface ResolvedProjectionOptions {
  readonly path: string;
  readonly signal: AbortSignal | undefined;
  readonly budgets: BlueprintDeciderOrderedBudgets;
}

function projectionOptions(
  value: BlueprintDeciderOrderedProjectionOptions,
): ResolvedProjectionOptions {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError('Ordered Decider projection options must be a plain object.');
  }
  let path = '$';
  let signal: AbortSignal | undefined;
  let budgets: BlueprintDeciderOrderedBudgets | undefined;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !['path', 'signal', 'budgets'].includes(key)) {
      throw new TypeError(`Unknown ordered Decider projection option: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Ordered Decider projection option ${key} must be a data property.`);
    }
    if (key === 'path') {
      if (descriptor.value !== undefined && typeof descriptor.value !== 'string') {
        throw new TypeError('Ordered Decider projection path must be a string.');
      }
      if (typeof descriptor.value === 'string') path = descriptor.value;
    } else if (key === 'signal') {
      if (descriptor.value !== undefined) {
        const candidate: unknown = descriptor.value;
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          typeof (candidate as AbortSignal).aborted !== 'boolean'
        ) {
          throw new TypeError('Ordered Decider projection signal must be an AbortSignal.');
        }
        signal = candidate as AbortSignal;
      }
    } else {
      const candidate: unknown = descriptor.value;
      if (
        typeof candidate !== 'object' ||
        candidate === null ||
        Array.isArray(candidate) ||
        (Object.getPrototypeOf(candidate) !== Object.prototype &&
          Object.getPrototypeOf(candidate) !== null)
      ) {
        throw new TypeError('Ordered Decider projection budgets must be a plain object.');
      }
      const resolved: Partial<Record<keyof BlueprintDeciderOrderedBudgets, number>> = {};
      const budgetKeys = [
        'maxConditionRows',
        'maxOutputRows',
        'maxWorkUnits',
        'maxRetainedBytes',
      ] as const;
      for (const budgetKey of Reflect.ownKeys(candidate)) {
        if (
          typeof budgetKey !== 'string' ||
          !budgetKeys.includes(budgetKey as (typeof budgetKeys)[number])
        ) {
          throw new TypeError(`Unknown ordered Decider projection budget: ${String(budgetKey)}.`);
        }
        const budgetDescriptor = Object.getOwnPropertyDescriptor(candidate, budgetKey);
        if (budgetDescriptor === undefined || !('value' in budgetDescriptor)) {
          throw new TypeError(
            `Ordered Decider projection budget ${budgetKey} must be a data property.`,
          );
        }
        if (
          typeof budgetDescriptor.value !== 'number' ||
          !Number.isSafeInteger(budgetDescriptor.value) ||
          budgetDescriptor.value <= 0
        ) {
          throw new RangeError(
            `Ordered Decider projection budget ${budgetKey} must be a positive safe integer.`,
          );
        }
        resolved[budgetKey as keyof BlueprintDeciderOrderedBudgets] = budgetDescriptor.value;
      }
      for (const budgetKey of budgetKeys) {
        if (resolved[budgetKey] === undefined) {
          throw new TypeError(`Ordered Decider projection budget ${budgetKey} is required.`);
        }
      }
      budgets = Object.freeze(resolved) as BlueprintDeciderOrderedBudgets;
    }
  }
  if (budgets === undefined)
    throw new TypeError('Ordered Decider projection requires explicit budgets.');
  return { path, signal, budgets };
}

function checkProjectionAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const error = new Error('Ordered Decider projection was cancelled.');
  error.name = 'AbortError';
  throw error;
}

function networkSelectionFromColors(
  networkColors: ReadonlyMap<NetworkId, CircuitColor>,
): NetworkSelection {
  return (reference, fieldPath) => {
    const result = { red: false, green: false };
    for (const network of reference.refKind === 'single'
      ? [reference.network]
      : reference.networks) {
      const color = networkColors.get(network);
      if (color === undefined) {
        const message = `No resolved color for Network ${network}.`;
        if (fieldPath !== undefined) {
          throw new BlueprintDeciderOrderedProjectionError(message, fieldPath);
        }
        throw new BlueprintJsonError(message);
      }
      result[color] = true;
    }
    return result;
  };
}

function comparisonSignalCharacters(
  value: LogicalConditionRight | Extract<LogicalDeciderCondition, { kind: 'compare' }>['left'],
): number {
  return value.kind === 'signal'
    ? value.signal.type.length + value.signal.name.length + (value.signal.quality?.length ?? 0)
    : value.kind === 'wildcard'
      ? value.value.length + 'virtualsignal-'.length
      : 0;
}

function outputSignalCharacters(value: LogicalDeciderOutput['signal']): number {
  return value.kind === 'signal'
    ? value.signal.type.length + value.signal.name.length + (value.signal.quality?.length ?? 0)
    : value.value.length + 'virtualsignal-'.length;
}

function wildcardSignal(value: Quantifier): Record<string, string> {
  return { type: 'virtual', name: `signal-${value}` };
}

function arithmeticOperationJson(operation: ArithmeticOperation): string {
  const operations: Record<ArithmeticOperation, string> = {
    add: '+',
    subtract: '-',
    multiply: '*',
    divide: '/',
    modulo: '%',
    power: '^',
    'left-shift': '<<',
    'right-shift': '>>',
    'bit-and': 'AND',
    'bit-or': 'OR',
    'bit-xor': 'XOR',
  };
  return operations[operation];
}

function scalarFields(
  value: LogicalConditionRight,
  side: 'first' | 'second',
  selection: NetworkSelection,
  fieldPath?: string,
) {
  if (value.kind === 'constant') return { constant: value.value };
  return value.kind === 'signal'
    ? {
        [`${side}_signal`]: signalJson(value.signal),
        [`${side}_signal_networks`]: selection(value, fieldPath),
      }
    : {
        [`${side}_signal`]: wildcardSignal('each'),
        [`${side}_signal_networks`]: selection(value, fieldPath),
      };
}

const inverseComparator: Readonly<Record<Comparator, Comparator>> = Object.freeze({
  '>': '<',
  '<': '>',
  '=': '=',
  '>=': '<=',
  '<=': '>=',
  '!=': '!=',
});

function nativeComparisonOrientation(
  condition: Extract<LogicalDeciderCondition, { kind: 'compare' }>,
): Extract<LogicalDeciderCondition, { kind: 'compare' }> {
  if (
    condition.left.kind !== 'signal' ||
    condition.right.kind !== 'wildcard' ||
    condition.right.value !== 'each'
  ) {
    return condition;
  }
  return {
    ...condition,
    left: condition.right,
    comparator: inverseComparator[condition.comparator],
    right: condition.left,
  };
}

function conditionEntry(
  condition: Extract<LogicalDeciderCondition, { kind: 'compare' }>,
  compareType: 'and' | 'or',
  selection: NetworkSelection,
  path?: string,
): Record<string, unknown> {
  const swapped =
    condition.left.kind === 'signal' &&
    condition.right.kind === 'wildcard' &&
    condition.right.value === 'each';
  const oriented = nativeComparisonOrientation(condition);
  const leftNetworkPath =
    path === undefined ? undefined : `${path}.${swapped ? 'second' : 'first'}_signal_networks`;
  const rightNetworkPath =
    path === undefined ? undefined : `${path}.${swapped ? 'first' : 'second'}_signal_networks`;
  return {
    first_signal:
      oriented.left.kind === 'signal'
        ? signalJson(oriented.left.signal)
        : wildcardSignal(oriented.left.value),
    first_signal_networks: selection(oriented.left, leftNetworkPath),
    comparator: comparatorJson(oriented.comparator),
    ...scalarFields(oriented.right, 'second', selection, rightNetworkPath),
    compare_type: compareType,
  };
}

function conditionEntries(
  condition: LogicalDeciderCondition,
  selection: NetworkSelection,
  maxRows: number,
  orderedConditions?: LogicalOrderedDeciderCondition['rows'],
): Record<string, unknown>[] {
  if (orderedConditions !== undefined) {
    if (orderedConditions.length > maxRows) {
      throw new RangeError(
        `Decider condition expansion exceeds the blueprint preview limit of ${maxRows} rows.`,
      );
    }
    if (orderedConditions.length === 0 || !orderedConditions[0]!.startsGroup) {
      throw new Error('Ordered Decider conditions require a non-empty first group.');
    }
    return orderedConditions.map(({ startsGroup, comparison }, index) =>
      conditionEntry(comparison, index > 0 && startsGroup ? 'or' : 'and', selection),
    );
  }
  const directGroups = directOrAndGroups(condition, maxRows);
  if (directGroups !== undefined) {
    return directGroups.flatMap((group, groupIndex) =>
      group.map((comparison, index) =>
        conditionEntry(comparison, groupIndex > 0 && index === 0 ? 'or' : 'and', selection),
      ),
    );
  }
  return nativeDeciderConditionGroups(condition, maxRows).flatMap((group, groupIndex) =>
    group.map((condition, index) =>
      conditionEntry(condition, groupIndex > 0 && index === 0 ? 'or' : 'and', selection),
    ),
  );
}

type DeciderComparison = Extract<LogicalDeciderCondition, { kind: 'compare' }>;

/** Recognizes the flat row form directly, avoiding DNF expansion for imported ordered rows. */
function directOrAndGroups(
  condition: LogicalDeciderCondition,
  maxRows: number,
): readonly (readonly DeciderComparison[])[] | undefined {
  let rowCount = 0;
  const countRow = (): void => {
    rowCount += 1;
    if (rowCount > maxRows) {
      throw new RangeError(
        `Decider condition expansion exceeds the blueprint preview limit of ${maxRows} rows.`,
      );
    }
  };
  const asGroup = (node: LogicalDeciderCondition): readonly DeciderComparison[] | undefined => {
    if (node.kind === 'compare') {
      countRow();
      return [node];
    }
    if (node.kind !== 'and' || node.conditions.length === 0) return undefined;
    const comparisons: DeciderComparison[] = [];
    for (const child of node.conditions) {
      if (child.kind !== 'compare') return undefined;
      countRow();
      comparisons.push(child);
    }
    return comparisons;
  };

  if (condition.kind !== 'or') {
    const group = asGroup(condition);
    return group === undefined ? undefined : [group];
  }
  if (condition.conditions.length === 0) return undefined;
  const groups: Array<readonly DeciderComparison[]> = [];
  for (const child of condition.conditions) {
    const group = asGroup(child);
    if (group === undefined) return undefined;
    groups.push(group);
  }
  return groups;
}

function outputEntry(
  output: LogicalDeciderOutput,
  selection: NetworkSelection,
  fieldPath?: string,
): Record<string, unknown> {
  return {
    signal:
      output.signal.kind === 'signal'
        ? signalJson(output.signal.signal)
        : wildcardSignal(output.signal.value),
    copy_count_from_input: output.mode === 'copy',
    ...(output.input === undefined ? {} : { networks: selection(output.input, fieldPath) }),
    ...(output.mode === 'constant' ? { constant: output.value } : {}),
  };
}

/**
 * Projects validated ordered rows directly into native control behavior without constructing
 * the logical AND/OR tree or expanding it to Cartesian DNF. The returned rows are semantically
 * normalized: connector defaults and comparator glyphs are canonicalized, and native Signal
 * fields follow signalJson's type/quality rules. Exact spelling and field presence remain in
 * `source`; ELSE presence is also reproduced in the projected object.
 */
export function projectBlueprintDeciderOrderedControlBehavior(
  ordered: BlueprintDeciderOrderedConfiguration,
  networkColors: ReadonlyMap<NetworkId, CircuitColor>,
  options: BlueprintDeciderOrderedProjectionOptions,
): BlueprintDeciderOrderedProjection {
  const resolved = projectionOptions(options);
  checkProjectionAborted(resolved.signal);
  const { budgets } = resolved;
  const conditionsPath = `${resolved.path}.decider_conditions.conditions`;
  const outputsPath = `${resolved.path}.decider_conditions.outputs`;
  const elseOutputsPath = `${resolved.path}.decider_conditions.else_outputs`;
  if (ordered.conditions.length > budgets.maxConditionRows) {
    throw new BlueprintDeciderOrderedProjectionError(
      `Ordered Decider projection exceeds the condition row limit of ${budgets.maxConditionRows}.`,
      conditionsPath,
    );
  }
  const totalOutputs = ordered.outputs.length + ordered.elseOutputs.length;
  if (totalOutputs > budgets.maxOutputRows) {
    throw new BlueprintDeciderOrderedProjectionError(
      `Ordered Decider projection exceeds the combined output row limit of ${budgets.maxOutputRows}.`,
      ordered.outputs.length > budgets.maxOutputRows ? outputsPath : elseOutputsPath,
    );
  }

  let workUnits = 0;
  let retainedBytes = 0;
  // Work is one row plus its signal text length. Retained size is 160 bytes per
  // condition or 112 per output, plus two bytes per signal-text code unit.
  const charge = (path: string, characters: number, fixedBytes: number): void => {
    workUnits += 1 + characters;
    retainedBytes += fixedBytes + characters * 2;
    if (!Number.isSafeInteger(workUnits) || workUnits > budgets.maxWorkUnits) {
      throw new BlueprintDeciderOrderedProjectionError(
        `Ordered Decider projection exceeds the work limit of ${budgets.maxWorkUnits} units.`,
        path,
      );
    }
    if (!Number.isSafeInteger(retainedBytes) || retainedBytes > budgets.maxRetainedBytes) {
      throw new BlueprintDeciderOrderedProjectionError(
        `Ordered Decider projection exceeds the retained-size estimate limit of ${budgets.maxRetainedBytes} bytes.`,
        path,
      );
    }
  };
  const selection = networkSelectionFromColors(networkColors);
  const conditionRows: Record<string, unknown>[] = [];
  for (let index = 0; index < ordered.conditions.length; index += 1) {
    checkProjectionAborted(resolved.signal);
    const row = ordered.conditions[index]!;
    const path = `${conditionsPath}[${row.sourceIndex}]`;
    const condition = row.comparison;
    charge(
      path,
      comparisonSignalCharacters(condition.left) + comparisonSignalCharacters(condition.right),
      160,
    );
    conditionRows.push(
      Object.freeze(
        conditionEntry(condition, index > 0 && row.startsGroup ? 'or' : 'and', selection, path),
      ),
    );
  }
  const outputRows: Record<string, unknown>[] = [];
  for (let index = 0; index < ordered.outputs.length; index += 1) {
    checkProjectionAborted(resolved.signal);
    const output = ordered.outputs[index]!;
    const path = `${outputsPath}[${index}]`;
    charge(path, outputSignalCharacters(output.signal), 112);
    outputRows.push(Object.freeze(outputEntry(output, selection, `${path}.networks`)));
  }
  let elseOutputRows: Record<string, unknown>[] | undefined;
  if (ordered.elseOutputsPresent) {
    elseOutputRows = [];
    for (let index = 0; index < ordered.elseOutputs.length; index += 1) {
      checkProjectionAborted(resolved.signal);
      const output = ordered.elseOutputs[index]!;
      const path = `${elseOutputsPath}[${index}]`;
      charge(path, outputSignalCharacters(output.signal), 112);
      elseOutputRows.push(Object.freeze(outputEntry(output, selection, `${path}.networks`)));
    }
  }
  checkProjectionAborted(resolved.signal);
  const deciderConditions = Object.freeze({
    conditions: Object.freeze(conditionRows),
    outputs: Object.freeze(outputRows),
    ...(elseOutputRows === undefined ? {} : { else_outputs: Object.freeze(elseOutputRows) }),
  });
  return Object.freeze({
    controlBehavior: Object.freeze({ decider_conditions: deciderConditions }),
    source: ordered.source,
    retainedBytesEstimate: retainedBytes,
    workUnits,
  });
}

function arithmeticEntity(
  producer: Extract<CircuitProducerNode, { kind: 'arithmetic' }>,
  selection: NetworkSelection,
): NativeCombinatorEntityConfig {
  const operandFields = (
    operand: typeof producer.config.left,
    side: 'first' | 'second',
  ): Record<string, unknown> =>
    operand.kind === 'constant'
      ? { [`${side}_constant`]: operand.value }
      : {
          [`${side}_signal`]:
            operand.kind === 'signal' ? signalJson(operand.signal) : wildcardSignal('each'),
          [`${side}_signal_networks`]: selection(operand),
        };
  return {
    name: 'arithmetic-combinator',
    control_behavior: {
      arithmetic_conditions: {
        ...operandFields(producer.config.left, 'first'),
        operation: arithmeticOperationJson(producer.config.operation),
        ...operandFields(producer.config.right, 'second'),
        output_signal:
          producer.config.output.kind === 'signal'
            ? signalJson(producer.config.output.signal)
            : wildcardSignal('each'),
      },
    },
  };
}

function deciderEntity(
  producer: Extract<CircuitProducerNode, { kind: 'decider' }>,
  selection: NetworkSelection,
  maxRows: number,
): NativeCombinatorEntityConfig {
  let conditions: Record<string, unknown>[];
  try {
    conditions = conditionEntries(
      producer.config.condition,
      selection,
      maxRows,
      producer.config.orderedConditions,
    );
  } catch (error) {
    throw new BlueprintJsonError(
      error instanceof Error ? error.message : 'Invalid Decider conditions.',
      producer.provenance.source,
    );
  }
  return {
    name: 'decider-combinator',
    control_behavior: {
      decider_conditions: {
        conditions,
        outputs: producer.config.outputs.map((output) => outputEntry(output, selection)),
        ...(producer.config.elseOutputs === undefined
          ? {}
          : {
              else_outputs: producer.config.elseOutputs.map((output) =>
                outputEntry(output, selection),
              ),
            }),
      },
    },
  };
}

function selectorEntity(
  producer: Extract<CircuitProducerNode, { kind: 'selector' }>,
): NativeCombinatorEntityConfig {
  return producer.config.operation === 'select'
    ? {
        name: 'selector-combinator',
        control_behavior: {
          operation: 'select',
          select_max: producer.config.selectMax,
          ...(typeof producer.config.index === 'number'
            ? { index_constant: producer.config.index }
            : { index_signal: signalJson(producer.config.index) }),
        },
      }
    : {
        name: 'selector-combinator',
        control_behavior: {
          operation: 'count',
          count_signal: signalJson(producer.config.output),
        },
      };
}

/** Resolves logical NCIR references into native combinator fields before JSON assembly. */
export function lowerNativeBlueprintConfig(
  ir: NativeCircuitIr,
  maxDeciderConditionRows: number,
  deciderConditionRowLimits?: ReadonlyMap<ProducerId, number>,
): LoweredNativeBlueprintConfig {
  const networkColors = new Map(ir.networks.map((network) => [network.id, network.color]));
  const selection = networkSelectionFromColors(networkColors);

  const combinators = ir.producers.map((producer) => {
    const entity =
      producer.kind === 'arithmetic'
        ? arithmeticEntity(producer, selection)
        : producer.kind === 'constant'
          ? {
              name: 'constant-combinator' as const,
              control_behavior: constantEntityControlBehavior(
                producer.config.configuration ??
                  constantConfigurationFromOutputs(producer.config.outputs),
              ),
            }
          : producer.kind === 'decider'
            ? deciderEntity(
                producer,
                selection,
                deciderConditionRowLimits?.get(producer.id) ?? maxDeciderConditionRows,
              )
            : selectorEntity(producer);
    for (const network of producer.destinations) {
      if (!networkColors.has(network)) {
        throw new BlueprintJsonError(
          `No resolved color for destination Network ${network}.`,
          producer.provenance.source,
        );
      }
    }
    return {
      producer,
      inputNetworks: producerInputNetworkIds(producer),
      entity,
    };
  });

  return { networkColors, combinators };
}
