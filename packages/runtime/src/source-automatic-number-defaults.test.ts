import { describe, expect, test } from 'vitest';

import { constantConfigurationLimits } from '@comblang/factorio';

import { selectAutomaticNumberDefaults } from './source-automatic-number-defaults.js';

describe('automatic numeric default allocator', () => {
  test('chooses positive values in ascending order before the negative fallback', () => {
    expect(selectAutomaticNumberDefaults([], 5)).toEqual([1, 2, 3, 4, 5]);
    expect(selectAutomaticNumberDefaults([1, 3, 2, -1, -3], 5)).toEqual([4, 5, 6, 7, 8]);
    expect(selectAutomaticNumberDefaults([1, 2, 3, 4, 5, 6], 3)).toEqual([7, 8, 9]);
  });

  test('skips reserved gaps and normalizes zero without mutating reservations', () => {
    const reserved = Object.freeze([0, -0, 1, 3, -1, -3, 2_147_483_647, -2_147_483_648]);
    const snapshot = [...reserved];
    expect(selectAutomaticNumberDefaults(reserved, 5)).toEqual([2, 4, 5, 6, 7]);
    expect(reserved).toEqual(snapshot);
    expect(Object.isFrozen(selectAutomaticNumberDefaults(reserved, 2))).toBe(true);
  });

  test('is independent of duplicate and input ordering and of earlier calls', () => {
    const first = selectAutomaticNumberDefaults([9, 1, 4, 4, 7], 6);
    expect(selectAutomaticNumberDefaults([7, 4, 1, 9, 7], 6)).toEqual(first);
    expect(selectAutomaticNumberDefaults([], 1)).toEqual([1]);
    expect(selectAutomaticNumberDefaults([9, 1, 4, 4, 7], 6)).toEqual(first);
  });

  test('validates requests and reservations before handling a zero request', () => {
    expect(selectAutomaticNumberDefaults([], 0)).toEqual([]);
    expect(Object.isFrozen(selectAutomaticNumberDefaults([], 0))).toBe(true);
    for (const count of [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => selectAutomaticNumberDefaults([], count)).toThrow(RangeError);
    }
    expect(() => selectAutomaticNumberDefaults([Number.NaN], 0)).toThrow(TypeError);
    expect(() => selectAutomaticNumberDefaults([2_147_483_648], 0)).toThrow(RangeError);
    expect(() =>
      selectAutomaticNumberDefaults([], constantConfigurationLimits.maxNodes + 1),
    ).toThrow(/output budget/i);
  });

  test('rejects exhausted output budgets atomically and remains usable afterward', () => {
    expect(() =>
      selectAutomaticNumberDefaults([], constantConfigurationLimits.maxNodes + 1),
    ).toThrow(RangeError);
    expect(selectAutomaticNumberDefaults([1], 2)).toEqual([2, 3]);
  });
});
