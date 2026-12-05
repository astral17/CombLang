export interface TickIndexedSample {
  readonly tick: number;
}

/** Finds the first exact tick in a timeline ordered by increasing tick. */
export function timelineIndexOfTick<T extends TickIndexedSample>(
  timeline: readonly T[],
  tick: number,
): number {
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (timeline[middle]!.tick < tick) low = middle + 1;
    else high = middle;
  }
  return timeline[low]?.tick === tick ? low : -1;
}

export function timelineSampleAtTick<T extends TickIndexedSample>(
  timeline: readonly T[],
  tick: number,
): T | undefined {
  const index = timelineIndexOfTick(timeline, tick);
  return index < 0 ? undefined : timeline[index];
}
