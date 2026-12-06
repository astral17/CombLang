import { describe, expect, test } from 'vitest';

import {
  availableTickRangeLabel,
  evictedTickMessage,
  simulationTickRequestError,
} from './simulation-tick-range.js';

describe('available live tick range', () => {
  test('labels a single retained tick and an evicted tick with the current range', () => {
    expect(availableTickRangeLabel(8, 8)).toBe('T8');
    expect(availableTickRangeLabel(8, 12)).toBe('T8–T12');
    expect(evictedTickMessage(4, 8, 12)).toBe(
      'Tick T4 is no longer retained. Available ticks: T8–T12.',
    );
  });

  test('validates Go input against the retained range', () => {
    expect(simulationTickRequestError(9, 8, 12)).toBeUndefined();
    expect(simulationTickRequestError(4, 8, 12)).toBe(
      'Tick T4 is no longer retained. Available ticks: T8–T12.',
    );
    expect(simulationTickRequestError(13, 8, 12)).toBe(
      'Tick T13 is not available. Available ticks: T8–T12.',
    );
    expect(simulationTickRequestError(Number.NaN, 8, 12)).toBe(
      'Tick must be a safe integer. Available ticks: T8–T12.',
    );
  });
});
