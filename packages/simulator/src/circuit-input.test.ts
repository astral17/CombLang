import { signal, SparseBus } from '@comblang/factorio';
import { describe, expect, it, vi } from 'vitest';

import { selectCircuitInput, type CircuitInput } from './circuit-input.js';
import { createCircuitInputSelectionResolver } from './circuit-input-selection.js';

const a = signal('virtual', 'signal-A');
const b = signal('virtual', 'signal-B');
const c = signal('virtual', 'signal-C');

describe('circuit input selection', () => {
  it('normalizes the four masks and resolves selected aggregates lazily once', () => {
    const input: CircuitInput = {
      red: new SparseBus([
        [a, 5],
        [b, 2],
      ]),
      green: new SparseBus([
        [a, -2],
        [c, 9],
      ]),
    };
    const originalEntries = SparseBus.prototype.entries;
    let enumerations = 0;
    const spy = vi.spyOn(SparseBus.prototype, 'entries').mockImplementation(function (
      this: SparseBus,
    ) {
      enumerations += 1;
      return originalEntries.call(this);
    });

    try {
      const resolve = createCircuitInputSelectionResolver(input);
      expect(enumerations).toBe(0);

      const neither = resolve({ red: false, green: false });
      expect(neither.size).toBe(0);
      expect(enumerations).toBe(0);

      const both = resolve();
      expect(resolve({})).toBe(both);
      expect(resolve({ red: true })).toBe(both);
      expect(both.get(a)).toBe(3);
      expect(both.get(b)).toBe(2);
      expect(both.get(c)).toBe(9);
      expect(enumerations).toBe(2);

      const redOnly = resolve({ red: true, green: false });
      expect(redOnly.get(a)).toBe(5);
      expect(redOnly.get(b)).toBe(2);
      expect(redOnly.get(c)).toBe(0);
      expect(enumerations).toBe(3);

      const greenOnly = resolve({ red: false, green: true });
      expect(resolve({ red: false })).toBe(greenOnly);
      expect(greenOnly.get(a)).toBe(-2);
      expect(greenOnly.get(b)).toBe(0);
      expect(greenOnly.get(c)).toBe(9);
      expect(enumerations).toBe(4);
    } finally {
      spy.mockRestore();
    }

    expect(input.red.entries()).toEqual([
      [a, 5],
      [b, 2],
    ]);
    expect(input.green.entries()).toEqual([
      [a, -2],
      [c, 9],
    ]);
  });

  it('keeps standalone selections fresh and mutable without changing input buses', () => {
    const input: CircuitInput = {
      red: new SparseBus([[a, 5]]),
      green: new SparseBus([[b, 2]]),
    };
    const first = selectCircuitInput(input);
    const second = selectCircuitInput(input);

    expect(first).not.toBe(second);
    first.set(a, 99);
    expect(first.get(a)).toBe(99);
    expect(second.get(a)).toBe(5);
    expect(input.red.get(a)).toBe(5);
    expect(input.green.get(b)).toBe(2);
  });
});
