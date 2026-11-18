const TAB_NAVIGATION_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'Home', 'End']);

export function nextEnabledTabIndex(
  disabled: readonly boolean[],
  currentIndex: number,
  key: string,
): number | undefined {
  if (disabled.length === 0 || !TAB_NAVIGATION_KEYS.has(key)) return undefined;

  const step = key === 'ArrowLeft' || key === 'End' ? -1 : 1;
  const start = key === 'Home' ? 0 : key === 'End' ? disabled.length - 1 : currentIndex + step;
  for (let offset = 0; offset < disabled.length; offset += 1) {
    const candidate = (start + step * offset + disabled.length * 2) % disabled.length;
    if (!disabled[candidate]) return candidate;
  }
  return undefined;
}
