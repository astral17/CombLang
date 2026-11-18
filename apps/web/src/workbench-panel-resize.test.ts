import { describe, expect, test } from 'vitest';
import {
  clampWorkbenchPanelDimension,
  workbenchPanelDimensionBounds,
} from './workbench-panel-resize.js';

describe('workbench panel resizing', () => {
  test('keeps both side panels within bounds and preserves editor space', () => {
    expect(clampWorkbenchPanelDimension('explorer', 900, 900, 260)).toBe(320);
    expect(clampWorkbenchPanelDimension('properties', 80, 900, 200)).toBe(220);
    expect(clampWorkbenchPanelDimension('explorer', 900, 1200, 260)).toBe(460);
    expect(clampWorkbenchPanelDimension('properties', 900, 1200, 200)).toBe(540);
  });

  test('bounds the bottom panel while retaining room for the editor', () => {
    expect(clampWorkbenchPanelDimension('debug', 20, 700)).toBe(150);
    expect(clampWorkbenchPanelDimension('debug', 900, 700)).toBe(440);
    expect(workbenchPanelDimensionBounds('debug', 700)).toEqual({ min: 150, max: 440 });
  });
});
