import { describe, expect, test } from 'vitest';

import {
  completeCircuitWireMst,
  placeNativeBlueprintEntities,
  type CircuitWireGeometryEndpoint,
} from './native-blueprint-geometry.js';

const endpoint = (id: string, x: number, y: number): CircuitWireGeometryEndpoint => ({
  id,
  position: { x, y },
});

const edgeIds = (edges: readonly { readonly from: string; readonly to: string }[]) =>
  edges.map(({ from, to }) => `${from}-${to}`);

interface Rectangle {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function rectangleAt(
  center: { readonly x: number; readonly y: number },
  width: number,
  height: number,
): Rectangle {
  return {
    left: center.x - width / 2,
    right: center.x + width / 2,
    top: center.y - height / 2,
    bottom: center.y + height / 2,
  };
}

function independentCombinatorRectangle(placement: {
  readonly x: number;
  readonly y: number;
  readonly direction?: number;
}): Rectangle {
  const direction = (((placement.direction ?? 4) % 16) + 16) % 16;
  if (direction === 0 || direction === 8) return rectangleAt(placement, 1, 2);
  if (direction === 4 || direction === 12) return rectangleAt(placement, 2, 1);
  const angle = ((direction - 4) * Math.PI) / 8;
  const width = 2 * Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle));
  const height = 2 * Math.abs(Math.sin(angle)) + Math.abs(Math.cos(angle));
  return rectangleAt(placement, width, height);
}

function rectanglesOverlap(left: Rectangle, right: Rectangle): boolean {
  return (
    Math.max(left.left, right.left) < Math.min(left.right, right.right) &&
    Math.max(left.top, right.top) < Math.min(left.bottom, right.bottom)
  );
}

describe('native blueprint geometry', () => {
  test('replaces a registration-order chain with the shorter exact MST', () => {
    const endpoints = [endpoint('a', 0, 0), endpoint('b', 10, 0), endpoint('c', 1, 0)];
    const oldChainLength = 10 + 9;
    const mst = completeCircuitWireMst(endpoints);

    expect(edgeIds(mst)).toEqual(['a-c', 'b-c']);
    expect(mst.reduce((sum, edge) => sum + edge.distanceSquared, 0)).toBe(82);
    expect(mst.reduce((sum, edge) => sum + Math.sqrt(edge.distanceSquared), 0)).toBeLessThan(
      oldChainLength,
    );
  });

  test('uses the vertical penalty to break a near tie horizontally', () => {
    const mst = completeCircuitWireMst([
      endpoint('origin', 0, 0),
      endpoint('horizontal', 1, 0),
      endpoint('vertical', 0, 0.9999),
    ]);

    expect(edgeIds(mst)).toEqual(['horizontal-origin', 'origin-vertical']);
    expect(mst[0]?.distanceSquared).toBe(1);
    expect(mst[1]?.distanceSquared).toBeGreaterThan(1);
  });

  test('breaks equal weights deterministically by canonical endpoint IDs', () => {
    const endpoints = [endpoint('c', -1, 0), endpoint('b', 1, 0), endpoint('a', 0, 0)];

    expect(edgeIds(completeCircuitWireMst(endpoints))).toEqual(['a-b', 'a-c']);
    expect(edgeIds(completeCircuitWireMst([...endpoints].reverse()))).toEqual(['a-b', 'a-c']);
  });

  test('preserves mandatory cycles and long edges while completing their components', () => {
    const mst = completeCircuitWireMst(
      [endpoint('a', 0, 0), endpoint('b', 1, 0), endpoint('c', 2, 0), endpoint('d', 20, 0)],
      [
        { from: 'a', to: 'd' },
        { from: 'b', to: 'd' },
        { from: 'a', to: 'b' },
      ],
    );

    expect(edgeIds(mst.filter(({ kind }) => kind === 'mandatory'))).toEqual(['a-b', 'a-d', 'b-d']);
    expect(edgeIds(mst.filter(({ kind }) => kind === 'automatic'))).toEqual(['b-c']);
  });

  test('places known standard combinators compactly and honors exact explicit positions', () => {
    const placements = placeNativeBlueprintEntities([
      { id: 'constant', prototypeName: 'constant-combinator' },
      { id: 'arith', prototypeName: 'arithmetic-combinator' },
      { id: 'decider', prototypeName: 'decider-combinator' },
      { id: 'selector', prototypeName: 'selector-combinator' },
      {
        id: 'fixed',
        prototypeName: 'arithmetic-combinator',
        placement: { x: 40.25, y: -3.75, direction: 8 },
      },
    ]);

    expect(placements.get('constant')).toEqual({ x: 0.5, y: 0.5, direction: 4 });
    expect(placements.get('arith')).toEqual({ x: 2, y: 0.5, direction: 4 });
    expect(placements.get('decider')).toEqual({ x: 1, y: 2.5, direction: 4 });
    expect(placements.get('selector')).toEqual({ x: 3, y: 2.5, direction: 4 });
    expect(placements.get('fixed')).toEqual({ x: 40.25, y: -3.75, direction: 8 });
  });

  test.each([
    { direction: 0, x: 0.5, y: 1 },
    { direction: 4, x: 1, y: 0.5 },
    { direction: 8, x: 0.5, y: 1 },
    { direction: 12, x: 1, y: 0.5 },
    { direction: 2, x: 1, y: 0.5 },
  ])('reserves the independent known footprint for direction $direction', ({ direction, x, y }) => {
    const explicitPlacement = { x, y, direction };
    const placements = placeNativeBlueprintEntities([
      {
        id: 'fixed',
        prototypeName: 'arithmetic-combinator',
        placement: explicitPlacement,
      },
      { id: 'auto', prototypeName: 'constant-combinator' },
    ]);

    expect(placements.get('fixed')).toEqual(explicitPlacement);
    expect(
      rectanglesOverlap(
        independentCombinatorRectangle(explicitPlacement),
        rectangleAt(placements.get('auto')!, 1, 1),
      ),
    ).toBe(false);
  });

  test.each([
    { x: 1.25, y: 0.5 },
    { x: -0.25, y: 0.5 },
  ])('reserves the explicit fractional footprint at ($x, $y)', ({ x, y }) => {
    const explicitPlacement = { x, y, direction: 4 };
    const placements = placeNativeBlueprintEntities([
      {
        id: 'fixed',
        prototypeName: 'arithmetic-combinator',
        placement: explicitPlacement,
      },
      { id: 'auto', prototypeName: 'constant-combinator' },
    ]);

    expect(placements.get('fixed')).toEqual(explicitPlacement);
    expect(
      rectanglesOverlap(
        independentCombinatorRectangle(explicitPlacement),
        rectangleAt(placements.get('auto')!, 1, 1),
      ),
    ).toBe(false);
  });

  test('allows footprints that only touch at a tile boundary', () => {
    const explicitPlacement = { x: 1, y: 0.5, direction: 4 };
    const placements = placeNativeBlueprintEntities([
      {
        id: 'fixed',
        prototypeName: 'arithmetic-combinator',
        placement: explicitPlacement,
      },
      { id: 'auto-1', prototypeName: 'constant-combinator' },
      { id: 'auto-2', prototypeName: 'constant-combinator' },
      { id: 'auto-3', prototypeName: 'constant-combinator' },
    ]);

    expect(placements.get('fixed')).toEqual(explicitPlacement);
    expect(placements.get('auto-1')).toEqual({ x: 2.5, y: 0.5, direction: 4 });
    expect(
      rectanglesOverlap(
        independentCombinatorRectangle(explicitPlacement),
        rectangleAt(placements.get('auto-1')!, 1, 1),
      ),
    ).toBe(false);
  });

  test('lays out a RAM-sized device set in a compact deterministic 2D box', () => {
    const candidates = [
      { id: 'constant', prototypeName: 'constant-combinator' },
      { id: 'decider-1', prototypeName: 'decider-combinator' },
      { id: 'decider-2', prototypeName: 'decider-combinator' },
      { id: 'arithmetic-1', prototypeName: 'arithmetic-combinator' },
      { id: 'arithmetic-2', prototypeName: 'arithmetic-combinator' },
      { id: 'decider-3', prototypeName: 'decider-combinator' },
      { id: 'decider-4', prototypeName: 'decider-combinator' },
    ];
    const placements = placeNativeBlueprintEntities(candidates);
    const repeated = placeNativeBlueprintEntities(candidates);
    const rectangles = candidates.map(({ id, prototypeName }) => {
      const position = placements.get(id)!;
      return prototypeName === 'constant-combinator'
        ? rectangleAt(position, 1, 1)
        : independentCombinatorRectangle(position);
    });
    const bounds = {
      left: Math.min(...rectangles.map(({ left }) => left)),
      right: Math.max(...rectangles.map(({ right }) => right)),
      top: Math.min(...rectangles.map(({ top }) => top)),
      bottom: Math.max(...rectangles.map(({ bottom }) => bottom)),
    };

    expect([...placements]).toEqual([...repeated]);
    expect(new Set([...placements.values()].map(({ y }) => y)).size).toBeGreaterThan(1);
    expect(bounds.right - bounds.left).toBeLessThanOrEqual(6);
    expect(bounds.bottom - bounds.top).toBeLessThanOrEqual(5);
    for (let left = 0; left < rectangles.length; left += 1) {
      for (let right = left + 1; right < rectangles.length; right += 1) {
        expect(rectanglesOverlap(rectangles[left]!, rectangles[right]!)).toBe(false);
      }
    }
  });

  test('skips occupied known footprints and retains generic Entity fallback positions', () => {
    const placements = placeNativeBlueprintEntities([
      {
        id: 'fixed-wide',
        prototypeName: 'arithmetic-combinator',
        placement: { x: 1, y: 0.5 },
      },
      { id: 'auto-wide', prototypeName: 'decider-combinator' },
      {
        id: 'generic',
        prototypeName: 'modded-entity',
        legacyPosition: { x: 18.5, y: 0.5 },
      },
    ]);

    expect(placements.get('fixed-wide')).toEqual({ x: 1, y: 0.5, direction: 4 });
    expect(placements.get('auto-wide')).toEqual({ x: 1, y: 2.5, direction: 4 });
    expect(placements.get('generic')).toEqual({ x: 18.5, y: 0.5, direction: 4 });
  });
});
