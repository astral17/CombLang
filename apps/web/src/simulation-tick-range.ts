export function availableTickRangeLabel(oldestTick: number, latestTick: number): string {
  return oldestTick === latestTick ? `T${oldestTick}` : `T${oldestTick}–T${latestTick}`;
}

export function evictedTickMessage(tick: number, oldestTick: number, latestTick: number): string {
  return `Tick T${tick} is no longer retained. Available ticks: ${availableTickRangeLabel(oldestTick, latestTick)}.`;
}

export function simulationTickRequestError(
  tick: number,
  oldestTick: number,
  latestTick: number,
): string | undefined {
  const range = availableTickRangeLabel(oldestTick, latestTick);
  if (!Number.isSafeInteger(tick)) return `Tick must be a safe integer. Available ticks: ${range}.`;
  if (tick < oldestTick) return evictedTickMessage(tick, oldestTick, latestTick);
  if (tick > latestTick) return `Tick T${tick} is not available. Available ticks: ${range}.`;
  return undefined;
}
