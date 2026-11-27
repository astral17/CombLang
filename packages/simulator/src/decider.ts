import {
  compareSignalIds,
  int32,
  readsGreen,
  readsRed,
  sameSignal,
  signalKey,
  type CircuitNetworkSelection,
  type CircuitValue,
  type SignalId,
  SparseBus,
} from '@comblang/factorio';

import type { CircuitInput } from './circuit-input.js';
import {
  createCircuitInputSelectionResolver,
  type CircuitInputSelectionResolver,
} from './circuit-input-selection.js';

export type Comparator = '>' | '<' | '=' | '>=' | '<=' | '!=';
export type Quantifier = 'each' | 'anything' | 'everything';

export type ScalarOperand =
  | { readonly kind: 'constant'; readonly value: CircuitValue }
  | {
      readonly kind: 'signal';
      readonly signal: SignalId;
      readonly networks?: CircuitNetworkSelection;
    }
  | {
      readonly kind: 'wildcard';
      readonly value: 'each';
      readonly networks?: CircuitNetworkSelection;
    };

export type ConditionLeft =
  | Extract<ScalarOperand, { kind: 'signal' }>
  | {
      readonly kind: 'wildcard';
      readonly value: Quantifier;
      readonly networks?: CircuitNetworkSelection;
    };

export type DeciderCondition =
  | {
      readonly kind: 'compare';
      readonly left: ConditionLeft;
      readonly comparator: Comparator;
      readonly right: ScalarOperand;
    }
  | { readonly kind: 'and'; readonly conditions: readonly DeciderCondition[] }
  | { readonly kind: 'or'; readonly conditions: readonly DeciderCondition[] }
  | {
      readonly kind: 'ordered';
      readonly rows: readonly {
        readonly startsGroup: boolean;
        readonly comparison: Extract<DeciderCondition, { readonly kind: 'compare' }>;
      }[];
    };

export type DeciderOutputSignal =
  | { readonly kind: 'signal'; readonly signal: SignalId }
  | { readonly kind: 'wildcard'; readonly value: Quantifier };

export type DeciderOutput =
  | {
      readonly mode: 'copy';
      readonly signal: DeciderOutputSignal;
      readonly networks?: CircuitNetworkSelection;
    }
  | {
      readonly mode: 'constant';
      readonly signal: DeciderOutputSignal;
      readonly value: CircuitValue;
      readonly networks?: CircuitNetworkSelection;
    };

export interface DeciderCombinatorConfig {
  readonly condition: DeciderCondition;
  readonly outputs: readonly DeciderOutput[];
  readonly elseOutputs?: readonly DeciderOutput[];
  readonly compareSignals?: (left: SignalId, right: SignalId) => number;
}

function compare(left: CircuitValue, comparator: Comparator, right: CircuitValue): boolean {
  switch (comparator) {
    case '>':
      return left > right;
    case '<':
      return left < right;
    case '=':
      return left === right;
    case '>=':
      return left >= right;
    case '<=':
      return left <= right;
    case '!=':
      return left !== right;
  }
}

function scalarValue(
  operand: ScalarOperand,
  selectedInput: CircuitInputSelectionResolver,
  eachSignal?: SignalId,
): CircuitValue {
  if (operand.kind === 'constant') return int32(operand.value);
  if (operand.kind === 'signal') return selectedInput(operand.networks).get(operand.signal);
  if (eachSignal === undefined) {
    throw new Error('A right-side Each operand requires a current signal.');
  }
  return selectedInput(operand.networks).get(eachSignal);
}

export function deciderConditionUsesEach(condition: DeciderCondition): boolean {
  if (condition.kind === 'ordered') {
    return condition.rows.some(({ comparison }) => deciderConditionUsesEach(comparison));
  }
  if (condition.kind === 'and' || condition.kind === 'or') {
    return condition.conditions.some(deciderConditionUsesEach);
  }
  return (
    (condition.left.kind === 'wildcard' && condition.left.value === 'each') ||
    (condition.right.kind === 'wildcard' && condition.right.value === 'each')
  );
}

function quantifierCandidates(
  condition: Extract<DeciderCondition, { kind: 'compare' }>,
  selectedInput: CircuitInputSelectionResolver,
) {
  const left = condition.left;
  if (left.kind !== 'wildcard') {
    throw new Error('Quantifier candidates require a wildcard condition.');
  }
  return selectedInput(left.networks)
    .entries()
    .filter(([candidate]) => {
      return condition.right.kind !== 'signal' || !sameSignal(candidate, condition.right.signal);
    });
}

function evaluateDeciderConditionWithSelection(
  condition: DeciderCondition,
  input: CircuitInput,
  selectedInput: CircuitInputSelectionResolver,
  eachSignal?: SignalId,
): boolean {
  if (condition.kind === 'ordered') {
    let hasGroup = false;
    let groupMatches = true;
    for (const row of condition.rows) {
      if (row.startsGroup) {
        if (hasGroup && groupMatches) return true;
        hasGroup = true;
        groupMatches = true;
      }
      if (groupMatches) {
        groupMatches = evaluateDeciderConditionWithSelection(
          row.comparison,
          input,
          selectedInput,
          eachSignal,
        );
      }
    }
    return hasGroup && groupMatches;
  }
  if (condition.kind === 'and' || condition.kind === 'or') {
    if (condition.conditions.length === 0) {
      throw new Error(`A decider ${condition.kind.toUpperCase()} group cannot be empty.`);
    }
    return condition.kind === 'and'
      ? condition.conditions.every((child) =>
          evaluateDeciderConditionWithSelection(child, input, selectedInput, eachSignal),
        )
      : condition.conditions.some((child) =>
          evaluateDeciderConditionWithSelection(child, input, selectedInput, eachSignal),
        );
  }

  const right = scalarValue(condition.right, selectedInput, eachSignal);
  if (condition.left.kind === 'signal') {
    return compare(
      selectedInput(condition.left.networks).get(condition.left.signal),
      condition.comparator,
      right,
    );
  }

  if (condition.left.value === 'each') {
    if (eachSignal === undefined) {
      throw new Error('An Each decider condition requires a current signal.');
    }
    return compare(
      selectedInput(condition.left.networks).get(eachSignal),
      condition.comparator,
      right,
    );
  }

  const results = quantifierCandidates(condition, selectedInput).map(([, value]) =>
    compare(value, condition.comparator, right),
  );
  return condition.left.value === 'anything' ? results.some(Boolean) : results.every(Boolean);
}

export function evaluateDeciderCondition(
  condition: DeciderCondition,
  input: CircuitInput,
  eachSignal?: SignalId,
): boolean {
  return evaluateDeciderConditionWithSelection(
    condition,
    input,
    createCircuitInputSelectionResolver(input),
    eachSignal,
  );
}

function outputValue(output: DeciderOutput, inputValue: CircuitValue): CircuitValue {
  return output.mode === 'constant' ? int32(output.value) : inputValue;
}

function emitOutputs(
  destination: SparseBus,
  outputs: readonly DeciderOutput[],
  selectedInput: CircuitInputSelectionResolver,
  activeCandidates: readonly SignalId[] | undefined,
  compareSignals: (left: SignalId, right: SignalId) => number,
): void {
  const eachMode = activeCandidates !== undefined;
  for (const output of outputs) {
    if (eachMode && output.mode === 'constant' && output.signal.kind === 'signal') {
      if (activeCandidates.length > 0) {
        destination.add(
          output.signal.signal,
          Math.imul(int32(output.value), activeCandidates.length),
        );
      }
      continue;
    }

    const outputInput = selectedInput(output.networks);
    if (output.signal.kind === 'signal') {
      if (eachMode) {
        for (const candidate of activeCandidates) {
          destination.add(output.signal.signal, outputValue(output, outputInput.get(candidate)));
        }
      } else {
        destination.add(
          output.signal.signal,
          outputValue(output, outputInput.get(output.signal.signal)),
        );
      }
      continue;
    }

    const wildcard = output.signal.value;
    if (wildcard === 'everything') {
      if (eachMode) {
        throw new Error('Decider output Everything is invalid when a condition uses Each.');
      }
      for (const [candidate, value] of outputInput.entries()) {
        destination.add(candidate, outputValue(output, value));
      }
      continue;
    }

    const candidates = eachMode
      ? [...activeCandidates].filter((candidate) => outputInput.get(candidate) !== 0)
      : outputInput.entries().map(([candidate]) => candidate);
    candidates.sort(compareSignals);

    if (wildcard === 'anything') {
      const selected = candidates[0];
      if (selected !== undefined) {
        destination.add(selected, outputValue(output, outputInput.get(selected)));
      }
      continue;
    }

    if (!eachMode) {
      throw new Error('Decider output Each requires an Each condition.');
    }
    for (const candidate of activeCandidates) {
      destination.add(candidate, outputValue(output, outputInput.get(candidate)));
    }
  }
}

function collectEachCandidates(
  condition: DeciderCondition,
  selectedInput: CircuitInputSelectionResolver,
  candidates: Map<string, SignalId>,
  visitedMasks: Set<number>,
): void {
  if (condition.kind === 'ordered') {
    for (const { comparison } of condition.rows) {
      collectEachCandidates(comparison, selectedInput, candidates, visitedMasks);
    }
    return;
  }
  if (condition.kind === 'and' || condition.kind === 'or') {
    for (const child of condition.conditions)
      collectEachCandidates(child, selectedInput, candidates, visitedMasks);
    return;
  }
  for (const operand of [condition.left, condition.right]) {
    if (operand.kind !== 'wildcard' || operand.value !== 'each') continue;
    const mask = effectiveInputMask(operand.networks);
    if (visitedMasks.has(mask)) continue;
    visitedMasks.add(mask);
    for (const [candidate] of selectedInput(operand.networks).entries()) {
      candidates.set(signalKey(candidate), candidate);
    }
  }
}

function effectiveInputMask(selection?: CircuitNetworkSelection): number {
  return Number(readsRed(selection)) | (Number(readsGreen(selection)) << 1);
}

export function evaluateDecider(config: DeciderCombinatorConfig, input: CircuitInput): SparseBus {
  const result = new SparseBus();
  const compareSignals = config.compareSignals ?? compareSignalIds;
  const selectedInput = createCircuitInputSelectionResolver(input);

  if (!deciderConditionUsesEach(config.condition)) {
    const outputs = evaluateDeciderConditionWithSelection(config.condition, input, selectedInput)
      ? config.outputs
      : (config.elseOutputs ?? []);
    emitOutputs(result, outputs, selectedInput, undefined, compareSignals);
    return result;
  }

  const candidateMap = new Map<string, SignalId>();
  collectEachCandidates(config.condition, selectedInput, candidateMap, new Set());
  const passed: SignalId[] = [];
  const failed: SignalId[] = [];
  for (const candidate of candidateMap.values()) {
    (evaluateDeciderConditionWithSelection(config.condition, input, selectedInput, candidate)
      ? passed
      : failed
    ).push(candidate);
  }
  emitOutputs(result, config.outputs, selectedInput, passed, compareSignals);
  emitOutputs(result, config.elseOutputs ?? [], selectedInput, failed, compareSignals);
  return result;
}

const maxPreparedConditionTerms = 200_000;
const maxPreparedComparisonChecks = 500_000;
const maxPreparedIndexEntries = 100_000;
const maxPreparedFallbackClauses = 50_000;
const maxPreparedIntervalSize = 17;
const minInt32 = -(2 ** 31);
const maxInt32 = 2 ** 31 - 1;

interface PreparedClause {
  readonly order: number;
  readonly condition: DeciderCondition;
}

export interface PreparedDeciderIndex {
  readonly evaluate: (input: CircuitInput) => SparseBus;
  readonly candidateMask: number;
  readonly valueDependencyMask: CircuitNetworkSelection;
  readonly indexedClauseCount: number;
  readonly fallbackClauseCount: number;
  readonly indexEntryCount: number;
}

/**
 * @internal Prepare the supported subset without changing the public evaluator.
 * The config must be a private simulator-owned snapshot and stay unchanged for
 * the lifetime of the index. Direct mutable device configs use evaluateDecider.
 */
export function prepareDeciderIndex(
  config: DeciderCombinatorConfig,
): PreparedDeciderIndex | undefined {
  const preparedCondition = config.condition;
  const branches =
    preparedCondition.kind === 'ordered'
      ? (() => {
          const groups: DeciderCondition[] = [];
          let current: Extract<DeciderCondition, { readonly kind: 'compare' }>[] = [];
          for (const row of preparedCondition.rows) {
            if (row.startsGroup && current.length > 0) {
              groups.push(
                current.length === 1
                  ? current[0]!
                  : { kind: 'and', conditions: Object.freeze(current) },
              );
              current = [];
            }
            current.push(row.comparison);
          }
          if (current.length > 0) {
            groups.push(
              current.length === 1
                ? current[0]!
                : { kind: 'and', conditions: Object.freeze(current) },
            );
          }
          return groups;
        })()
      : preparedCondition.kind === 'or'
        ? preparedCondition.conditions
        : [preparedCondition];
  if (branches.length === 0) return undefined;

  const indexedByValue = new Map<number, PreparedClause[]>();
  const fallbackClauses: PreparedClause[] = [];
  let candidateMask: number | undefined;
  let preparationTerms = 0;
  let preparationComparisonChecks = 0;
  let indexEntryCount = 0;
  let indexedClauseCount = 0;
  let valueDependencyMask = 0;

  const addFallbackClause = (clause: PreparedClause): boolean => {
    fallbackClauses.push(clause);
    return fallbackClauses.length <= maxPreparedFallbackClauses;
  };

  for (let order = 0; order < branches.length; order += 1) {
    const branch = branches[order]!;
    const terms =
      branch.kind === 'and' ? branch.conditions : branch.kind === 'compare' ? [branch] : undefined;
    if (terms === undefined || terms.length === 0) return undefined;
    preparationTerms += terms.length;
    if (preparationTerms > maxPreparedConditionTerms) return undefined;

    let lower = minInt32;
    let upper = maxInt32;
    let hasEach = false;
    const eachTerms: { readonly comparator: Comparator; readonly value: CircuitValue }[] = [];
    for (const term of terms) {
      if (term.kind !== 'compare' || term.right.kind !== 'constant') return undefined;
      valueDependencyMask |= effectiveInputMask(term.left.networks);
      if (term.left.kind === 'signal') continue;
      if (term.left.value !== 'each') return undefined;

      const mask = effectiveInputMask(term.left.networks);
      if (candidateMask !== undefined && candidateMask !== mask) return undefined;
      candidateMask = mask;
      hasEach = true;

      const value = int32(term.right.value);
      eachTerms.push({ comparator: term.comparator, value });
      switch (term.comparator) {
        case '=':
          lower = Math.max(lower, value);
          upper = Math.min(upper, value);
          break;
        case '>':
          lower = Math.max(lower, value + 1);
          break;
        case '>=':
          lower = Math.max(lower, value);
          break;
        case '<':
          upper = Math.min(upper, value - 1);
          break;
        case '<=':
          upper = Math.min(upper, value);
          break;
        case '!=':
          break;
      }
    }

    const clause = { order, condition: branch };
    if (!hasEach) {
      if (!addFallbackClause(clause)) return undefined;
      continue;
    }

    lower = Math.max(lower, minInt32);
    upper = Math.min(upper, maxInt32);
    if (lower > upper) continue;
    if (upper - lower + 1 > maxPreparedIntervalSize) {
      if (!addFallbackClause(clause)) return undefined;
      continue;
    }

    let indexed = false;
    for (let value = lower; value <= upper; value += 1) {
      let accepted = true;
      for (const term of eachTerms) {
        preparationComparisonChecks += 1;
        if (preparationComparisonChecks > maxPreparedComparisonChecks) return undefined;
        if (!compare(value, term.comparator, term.value)) {
          accepted = false;
          break;
        }
      }
      if (!accepted) continue;
      indexEntryCount += 1;
      if (indexEntryCount > maxPreparedIndexEntries) return undefined;
      if (!indexed) {
        indexedClauseCount += 1;
        indexed = true;
      }
      const clauses = indexedByValue.get(value);
      if (clauses === undefined) indexedByValue.set(value, [clause]);
      else clauses.push(clause);
    }
  }

  if (candidateMask === undefined) return undefined;
  for (const output of [...config.outputs, ...(config.elseOutputs ?? [])]) {
    if (
      output.mode === 'copy' ||
      (output.signal.kind === 'wildcard' && output.signal.value !== 'each')
    ) {
      valueDependencyMask |= effectiveInputMask(output.networks);
    }
  }
  const selection = { red: Boolean(candidateMask & 1), green: Boolean(candidateMask & 2) };
  const dependencySelection = Object.freeze({
    red: Boolean(valueDependencyMask & 1),
    green: Boolean(valueDependencyMask & 2),
  });
  const compareSignals = config.compareSignals ?? compareSignalIds;
  return {
    candidateMask,
    valueDependencyMask: dependencySelection,
    indexedClauseCount,
    fallbackClauseCount: fallbackClauses.length,
    indexEntryCount,
    evaluate(input) {
      const selected = createCircuitInputSelectionResolver(input);
      const passed: SignalId[] = [];
      const failed: SignalId[] = [];
      const candidates = selected(selection).entries();
      for (const [candidate, value] of candidates) {
        const indexedClauses = indexedByValue.get(value);
        let indexedIndex = 0;
        let fallbackIndex = 0;
        let matches = false;
        while (
          indexedIndex < (indexedClauses?.length ?? 0) ||
          fallbackIndex < fallbackClauses.length
        ) {
          const indexedClause = indexedClauses?.[indexedIndex];
          const fallbackClause = fallbackClauses[fallbackIndex];
          const clause =
            fallbackClause === undefined ||
            (indexedClause !== undefined && indexedClause.order < fallbackClause.order)
              ? indexedClause!
              : fallbackClause;
          if (clause === indexedClause) indexedIndex += 1;
          else fallbackIndex += 1;
          if (evaluateDeciderConditionWithSelection(clause.condition, input, selected, candidate)) {
            matches = true;
            break;
          }
        }
        (matches ? passed : failed).push(candidate);
      }

      const result = new SparseBus();
      emitOutputs(result, config.outputs, selected, passed, compareSignals);
      emitOutputs(result, config.elseOutputs ?? [], selected, failed, compareSignals);
      return result;
    },
  };
}

const preparedDeciderIndexes = new WeakMap<DeciderCombinatorConfig, PreparedDeciderIndex>();

/** @internal Register only configs created and privately owned by runtime elaboration. */
export function registerPreparedDeciderIndex(config: DeciderCombinatorConfig): void {
  preparedDeciderIndexes.delete(config);
  const prepared = prepareDeciderIndex(config);
  if (prepared !== undefined && prepared.indexedClauseCount > 0) {
    preparedDeciderIndexes.set(config, prepared);
  }
}

/** @internal Device constructors use this for runtime-owned immutable-lifetime configs. */
export function preparedDeciderIndexFor(
  config: DeciderCombinatorConfig,
): PreparedDeciderIndex | undefined {
  return preparedDeciderIndexes.get(config);
}
