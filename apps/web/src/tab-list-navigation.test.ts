import { describe, expect, test } from 'vitest';

import { nextEnabledTabIndex } from './tab-list-navigation.js';

describe('tab list keyboard navigation', () => {
  test('skips disabled tabs and wraps through enabled tabs', () => {
    const disabled = [false, true, false];
    expect(nextEnabledTabIndex(disabled, 0, 'ArrowRight')).toBe(2);
    expect(nextEnabledTabIndex(disabled, 2, 'ArrowLeft')).toBe(0);
    expect(nextEnabledTabIndex(disabled, 0, 'ArrowLeft')).toBe(2);
  });

  test('Home and End choose the first and last enabled tabs', () => {
    const disabled = [true, false, true, false];
    expect(nextEnabledTabIndex(disabled, 3, 'Home')).toBe(1);
    expect(nextEnabledTabIndex(disabled, 1, 'End')).toBe(3);
  });

  test('returns no target for invalid keys or a fully disabled list', () => {
    expect(nextEnabledTabIndex([false, true], 0, 'Enter')).toBeUndefined();
    expect(nextEnabledTabIndex([true, true], 0, 'ArrowRight')).toBeUndefined();
    expect(nextEnabledTabIndex([], 0, 'Home')).toBeUndefined();
  });
});
