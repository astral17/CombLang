import { describe, expect, test } from 'vitest';

import { RetainedTimeline } from './simulation-history-buffer.js';

interface Sample {
  readonly tick: number;
  readonly networks: readonly { readonly signals: readonly unknown[] }[];
}

function sample(tick: number, signalCount: number): Sample {
  return {
    tick,
    networks: [{ signals: Array.from({ length: signalCount }, () => ({})) }],
  };
}

describe('bounded simulation history buffer', () => {
  test('evicts by tick and aggregate-record budgets and preserves one oversized latest snapshot', () => {
    const tickBounded = new RetainedTimeline<Sample>({ maxTicks: 3, maxRecords: 100 });
    for (let tick = 0; tick < 5; tick += 1) tickBounded.append(sample(tick, 0));
    expect(tickBounded.samples.map(({ tick }) => tick)).toEqual([2, 3, 4]);
    expect(tickBounded.oldestTick).toBe(2);
    expect(tickBounded.currentTick).toBe(4);
    expect(tickBounded.retainedRecordCount).toBe(3);

    const recordBounded = new RetainedTimeline<Sample>({ maxTicks: 10, maxRecords: 5 });
    for (let tick = 0; tick < 3; tick += 1) recordBounded.append(sample(tick, 2));
    expect(recordBounded.samples.map(({ tick }) => tick)).toEqual([2]);
    expect(recordBounded.retainedRecordCount).toBe(3);

    const oversized = new RetainedTimeline<Sample>({ maxTicks: 10, maxRecords: 1 });
    oversized.append(sample(0, 4));
    expect(oversized.samples.map(({ tick }) => tick)).toEqual([0]);
    expect(oversized.retainedRecordCount).toBe(5);
    oversized.append(sample(1, 1));
    expect(oversized.samples.map(({ tick }) => tick)).toEqual([1]);
    expect(oversized.retainedRecordCount).toBe(2);
  });

  test('rebase truncation, replacement, reset and logical array reads keep exact accounting', () => {
    const history = new RetainedTimeline<Sample>({ maxTicks: 8, maxRecords: 100 });
    history.append(sample(0, 1));
    history.append(sample(1, 2));
    history.append(sample(2, 3));
    history.truncateAfter(1);
    history.replaceAt(1, sample(1, 4));

    expect(history.samples.map(({ tick }) => tick)).toEqual([0, 1]);
    expect(history.retainedRecordCount).toBe(7);
    history.append(sample(2, 2));
    expect(history.retainedRecordCount).toBe(10);
    expect(history.samples[0]).toEqual(sample(0, 1));
    expect(history.samples.at(-1)?.tick).toBe(2);
    expect(history.samples.slice(1).map(({ tick }) => tick)).toEqual([1, 2]);
    expect([...history.samples].map(({ tick }) => tick)).toEqual([0, 1, 2]);

    history.reset(sample(0, 0));
    expect(history.samples.map(({ tick }) => tick)).toEqual([0]);
    expect(history.oldestTick).toBe(0);
    expect(history.currentTick).toBe(0);
    expect(history.retainedRecordCount).toBe(1);
  });
});
