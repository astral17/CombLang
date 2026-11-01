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
    expect(placements.get('decider')).toEqual({ x: 4, y: 0.5, direction: 4 });
    expect(placements.get('selector')).toEqual({ x: 6, y: 0.5, direction: 4 });
    expect(placements.get('fixed')).toEqual({ x: 40.25, y: -3.75, direction: 8 });
  });

  test('keeps the seven-device RAM layout on one compact row', () => {
    const placements = placeNativeBlueprintEntities([
      { id: 'constant', prototypeName: 'constant-combinator' },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `arithmetic-${index}`,
        prototypeName: 'arithmetic-combinator',
      })),
    ]);

    expect([...placements.values()].map(({ x, y }) => [x, y])).toEqual([
      [0.5, 0.5],
      [2, 0.5],
      [4, 0.5],
      [6, 0.5],
      [8, 0.5],
      [10, 0.5],
      [12, 0.5],
    ]);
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
    expect(placements.get('auto-wide')).toEqual({ x: 3, y: 0.5, direction: 4 });
    expect(placements.get('generic')).toEqual({ x: 18.5, y: 0.5, direction: 4 });
  });
});
