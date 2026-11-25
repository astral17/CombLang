import { signal, SparseBus } from '@comblang/factorio';
import { describe, expect, it } from 'vitest';

import {
  evaluateDecider,
  prepareDeciderIndex,
  type DeciderCombinatorConfig,
  type DeciderCondition,
} from './decider.js';

const a = signal('virtual', 'signal-A');
const rareA = signal('virtual', 'signal-A', 'rare');
const b = signal('virtual', 'signal-B');
const c = signal('virtual', 'signal-C');
const gate = signal('virtual', 'signal-G');
const output = signal('virtual', 'signal-O');
const elseOutput = signal('virtual', 'signal-Z');
const greenOnly = { red: false, green: true } as const;
const redOnly = { red: true, green: false } as const;

function each(comparator: '>' | '<' | '=' | '>=' | '<=' | '!=', value: number) {
  return {
    kind: 'compare' as const,
    left: { kind: 'wildcard' as const, value: 'each' as const, networks: greenOnly },
    comparator,
    right: { kind: 'constant' as const, value },
  };
}

function named(
  signalId: typeof gate,
  comparator: '>' | '<' | '=' | '>=' | '<=' | '!=',
  value: number,
) {
  return {
    kind: 'compare' as const,
    left: { kind: 'signal' as const, signal: signalId, networks: redOnly },
    comparator,
    right: { kind: 'constant' as const, value },
  };
}

function config(condition: DeciderCondition): DeciderCombinatorConfig {
  return {
    condition,
    outputs: [
      { mode: 'copy', signal: { kind: 'wildcard', value: 'each' }, networks: greenOnly },
      { mode: 'constant', signal: { kind: 'signal', signal: output }, value: 5 },
    ],
    elseOutputs: [
      { mode: 'copy', signal: { kind: 'wildcard', value: 'anything' }, networks: greenOnly },
      { mode: 'constant', signal: { kind: 'signal', signal: elseOutput }, value: -2 },
    ],
  };
}

describe('prepared Each decider index', () => {
  it('preserves clause order, broad fallback clauses, quality identity, and IF/ELSE outputs', () => {
    const configValue = config({
      kind: 'or',
      conditions: [
        { kind: 'and', conditions: [each('>=', 10), named(gate, '>', 0)] },
        {
          kind: 'and',
          conditions: [each('>=', 2), each('<=', 3), named(gate, '>', 0)],
        },
        { kind: 'and', conditions: [each('=', 2), named(gate, '>', 0)] },
        { kind: 'and', conditions: [each('=', 3), named(gate, '>', 1)] },
        named(gate, '<', 0),
        { kind: 'and', conditions: [each('=', 4), named(gate, '<', 0)] },
      ],
    });
    const input = {
      red: new SparseBus([[gate, 1]]),
      green: new SparseBus([
        [a, 2],
        [rareA, 3],
        [b, 4],
        [c, 11],
      ]),
    };
    const prepared = prepareDeciderIndex(configValue);

    expect(prepared).toMatchObject({
      candidateMask: 2,
      valueDependencyMask: { red: true, green: true },
      indexedClauseCount: 4,
      fallbackClauseCount: 2,
      indexEntryCount: 5,
    });
    expect(prepared?.evaluate(input).toJSON()).toEqual(
      evaluateDecider(configValue, input).toJSON(),
    );
    expect(prepared?.evaluate(input).toJSON()).toEqual([
      { signal: a, value: 2 },
      { signal: rareA, value: 3 },
      { signal: b, value: 4 },
      { signal: c, value: 11 },
      { signal: output, value: 15 },
      { signal: elseOutput, value: -2 },
    ]);
  });

  it('handles strict and inclusive int32 boundaries, exclusions, and impossible intervals', () => {
    const min = -(2 ** 31);
    const max = 2 ** 31 - 1;
    const configValue = config({
      kind: 'or',
      conditions: [
        each('<=', min),
        each('>=', max),
        each('>', max),
        each('<', min),
        { kind: 'and', conditions: [each('=', 1), each('!=', 1)] },
        each('!=', 1),
      ],
    });
    const input = {
      red: new SparseBus(),
      green: new SparseBus([
        [a, min],
        [b, max],
        [c, 1],
      ]),
    };
    const prepared = prepareDeciderIndex(configValue);

    expect(prepared).toMatchObject({
      indexedClauseCount: 2,
      fallbackClauseCount: 1,
      indexEntryCount: 2,
    });
    expect(prepared?.evaluate(input).toJSON()).toEqual(
      evaluateDecider(configValue, input).toJSON(),
    );
  });

  it('reuses one prepared index across changing inputs and handles an empty candidate bus', () => {
    const configValue = config({
      kind: 'or',
      conditions: [each('=', 1), each('=', 2)],
    });
    const prepared = prepareDeciderIndex(configValue);
    expect(prepared).toBeDefined();
    if (prepared === undefined) throw new Error('Expected a prepared Each index.');

    const first = { red: new SparseBus(), green: new SparseBus([[a, 1]]) };
    const second = { red: new SparseBus(), green: new SparseBus([[b, 2]]) };
    const empty = { red: new SparseBus(), green: new SparseBus() };
    expect(prepared.evaluate(first).toJSON()).toEqual(evaluateDecider(configValue, first).toJSON());
    expect(prepared.evaluate(second).toJSON()).toEqual(
      evaluateDecider(configValue, second).toJSON(),
    );
    expect(prepared.evaluate(empty).toJSON()).toEqual([]);
  });

  it('retains an empty input dependency mask when no selected lane is read', () => {
    const emptyMask: DeciderCombinatorConfig = {
      condition: {
        kind: 'compare',
        left: { kind: 'wildcard', value: 'each', networks: { red: false, green: false } },
        comparator: '=',
        right: { kind: 'constant', value: 1 },
      },
      outputs: [{ mode: 'constant', signal: { kind: 'signal', signal: output }, value: 5 }],
    };
    const prepared = prepareDeciderIndex(emptyMask);

    expect(prepared).toMatchObject({
      candidateMask: 0,
      valueDependencyMask: { red: false, green: false },
    });
  });

  it('keeps broad strict Each ranges on the regular clause evaluator', () => {
    const broad = config({
      kind: 'and',
      conditions: [each('>', -(2 ** 31)), each('<', 2 ** 31 - 1)],
    });
    const input = {
      red: new SparseBus(),
      green: new SparseBus([
        [a, -(2 ** 31)],
        [b, 2 ** 31 - 1],
        [c, -1],
      ]),
    };
    const prepared = prepareDeciderIndex(broad);

    expect(prepared).toMatchObject({ indexedClauseCount: 0, fallbackClauseCount: 1 });
    expect(prepared?.evaluate(input).toJSON()).toEqual(evaluateDecider(broad, input).toJSON());
  });

  it('rejects mixed masks, right Each, nonconstant operands, and exhausted preparation budgets', () => {
    const mixedMasks: DeciderCondition = {
      kind: 'or',
      conditions: [
        each('=', 1),
        {
          kind: 'compare',
          left: { kind: 'wildcard', value: 'each', networks: redOnly },
          comparator: '=',
          right: { kind: 'constant', value: 1 },
        },
      ],
    };
    const rightEach: DeciderCondition = {
      kind: 'compare',
      left: { kind: 'signal', signal: gate },
      comparator: '>',
      right: { kind: 'wildcard', value: 'each', networks: greenOnly },
    };
    const namedRight: DeciderCondition = {
      kind: 'compare',
      left: { kind: 'wildcard', value: 'each', networks: greenOnly },
      comparator: '>',
      right: { kind: 'signal', signal: gate },
    };
    const wildcardLeft: DeciderCondition = {
      kind: 'compare',
      left: { kind: 'wildcard', value: 'anything' },
      comparator: '>',
      right: { kind: 'constant', value: 0 },
    };
    const broadRange: DeciderCondition = each('!=', 0);
    for (const condition of [mixedMasks, rightEach, namedRight, wildcardLeft]) {
      expect(prepareDeciderIndex(config(condition))).toBeUndefined();
    }

    const broad = prepareDeciderIndex(config(broadRange));
    expect(broad).toMatchObject({ indexedClauseCount: 0, fallbackClauseCount: 1 });
    const broadInput = { red: new SparseBus(), green: new SparseBus([[a, 1]]) };
    expect(broad?.evaluate(broadInput).toJSON()).toEqual(
      evaluateDecider(config(broadRange), broadInput).toJSON(),
    );

    const repeatedEachTerm = each('>', 0);
    const overBudget = config({
      kind: 'and',
      conditions: Array.from({ length: 200_001 }, () => repeatedEachTerm),
    });
    expect(prepareDeciderIndex(overBudget)).toBeUndefined();

    const twoValueRange: DeciderCondition = {
      kind: 'and',
      conditions: [each('>=', 0), each('<=', 16)],
    };
    const overIndexBudget = config({
      kind: 'or',
      conditions: Array.from({ length: 6_000 }, () => twoValueRange),
    });
    expect(prepareDeciderIndex(overIndexBudget)).toBeUndefined();
  });
});
