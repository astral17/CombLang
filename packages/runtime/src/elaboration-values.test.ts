import { describe, expect, test } from 'vitest';

import { Signal } from '@comblang/factorio';

import {
  RuntimeValueRegistry,
  type RecipeIngredientSignalCountValue,
} from './elaboration-values.js';

describe('runtime value registry', () => {
  test('brands values nominally within one elaboration session', () => {
    const first = new RuntimeValueRegistry();
    const second = new RuntimeValueRegistry();
    const token = first.brand({ kind: 'wildcard-token', value: 'each' });

    expect(first.hasKind(token, 'wildcard-token')).toBe(true);
    expect(first.hasKind(token, 'condition')).toBe(false);
    expect(second.hasKind(token, 'wildcard-token')).toBe(false);
    expect(first.hasKind({ kind: 'wildcard-token', value: 'each' }, 'wildcard-token')).toBe(false);
  });

  test('brands source Signal handles without changing their structural identity', () => {
    const first = new RuntimeValueRegistry();
    const second = new RuntimeValueRegistry();
    const signal = first.brandSignal(Signal('virtual', 'signal-A'));

    expect(signal).toEqual({ type: 'virtual', name: 'signal-A' });
    expect(first.hasSignal(signal)).toBe(true);
    expect(second.hasSignal(signal)).toBe(false);
    expect(first.hasSignal({ type: 'virtual', name: 'signal-A' })).toBe(false);
  });

  test('brands Section values nominally within one elaboration session', () => {
    const first = new RuntimeValueRegistry();
    const second = new RuntimeValueRegistry();
    const section = first.brandSection({
      kind: 'section',
      section: { active: true, multiplier: 1, filters: [] },
      hasParameterSlots: false,
      scaled: false,
      source: { fileId: 'section.factorio.ts' as never, start: 0, end: 7 },
    });

    expect(Object.isFrozen(section)).toBe(true);
    expect(first.hasKind(section, 'section')).toBe(true);
    expect(second.hasKind(section, 'section')).toBe(false);
    expect(first.hasKind({ kind: 'section' }, 'section')).toBe(false);
  });

  test('keeps weighted ingredient row state private to its branded handle', () => {
    const first = new RuntimeValueRegistry();
    const second = new RuntimeValueRegistry();
    const state = {
      reference: {} as never,
      value: 2,
      source: { fileId: 'weighted-row.factorio.ts' as never, start: 4, end: 18 },
    };
    const handle = new Proxy(Object.freeze(Object.create(null) as object), {
      get() {
        throw new Error('opaque row inspection');
      },
      ownKeys() {
        throw new Error('opaque row copy');
      },
      getOwnPropertyDescriptor() {
        throw new Error('opaque row copy');
      },
    });
    const row = first.brandRecipeIngredientSignalCountValue(
      handle as RecipeIngredientSignalCountValue,
      state,
    );
    const forged = { kind: 'recipe-ingredient-signal-count-value' };

    expect(first.hasKind(row, 'recipe-ingredient-signal-count-value')).toBe(true);
    expect(second.hasKind(row, 'recipe-ingredient-signal-count-value')).toBe(false);
    expect(first.recipeIngredientSignalCountState(row)).toEqual(state);
    expect(first.recipeIngredientSignalCountState(forged)).toBeUndefined();
    expect(() => Reflect.get(row, 'value')).toThrow('opaque row inspection');
    expect(() => ({ ...row })).toThrow('opaque row copy');
  });

  test('keeps a Signal function-valued symbol descriptor on the branded identity', () => {
    const registry = new RuntimeValueRegistry();
    const primitive = (hint: string) => (hint === 'string' ? 'virtual/signal-A' : '');
    const signal = Object.create(Object.prototype, {
      type: { value: 'virtual', enumerable: true },
      name: { value: 'signal-A', enumerable: true },
      [Symbol.toPrimitive]: { value: primitive, enumerable: false },
    }) as ReturnType<typeof Signal> & {
      [Symbol.toPrimitive]: typeof primitive;
    };

    expect(registry.brandSignal(signal)).toBe(signal);
    expect(registry.hasSignal(signal)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(signal, Symbol.toPrimitive)).toMatchObject({
      value: primitive,
      enumerable: false,
    });
  });

  test('keeps mutable Network ownership state outside a frozen source handle', () => {
    const registry = new RuntimeValueRegistry();
    const network = registry.brandNetwork(
      {
        kind: 'network',
        name: 'input',
        declaration: { fileId: 'opaque.factorio.ts' as never, start: 0, end: 5 },
        capability: 'owned',
        generation: 0,
      },
      {
        ownership: {
          generation: 0,
          owner: 'top-level',
          readonlyBorrows: new Set(),
        },
      },
    );

    expect(network).not.toHaveProperty('ownership');
    expect(network).not.toHaveProperty('borrow');
    expect(Object.isFrozen(network)).toBe(true);
    expect(Reflect.set(network, 'generation', 99)).toBe(false);
    expect(registry.networkState(network)?.ownership.generation).toBe(0);
  });
});
