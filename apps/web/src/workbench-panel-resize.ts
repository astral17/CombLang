export type ResizableWorkbenchPanel = 'explorer' | 'properties' | 'debug';

export interface WorkbenchPanelDimensionBounds {
  readonly min: number;
  readonly max: number;
}

export function workbenchPanelDimensionBounds(
  panel: ResizableWorkbenchPanel,
  available: number,
  adjacentPanel = 0,
): WorkbenchPanelDimensionBounds {
  const min = panel === 'properties' ? 220 : 150;
  const max =
    panel === 'debug'
      ? Math.min(available * 0.68, available - 260)
      : Math.min(panel === 'explorer' ? 460 : 540, available - adjacentPanel - 320);
  return { min, max: Math.max(min, Math.floor(max)) };
}

export function clampWorkbenchPanelDimension(
  panel: ResizableWorkbenchPanel,
  proposed: number,
  available: number,
  adjacentPanel = 0,
): number {
  const { min, max } = workbenchPanelDimensionBounds(panel, available, adjacentPanel);
  return Math.round(Math.min(max, Math.max(min, proposed)));
}
