import { describe, expect, test } from 'vitest';

import {
  analyzeExplicitFootprintOverlaps,
  analyzeCircuitWireReachability,
  assessCircuitWireReach,
  completeCircuitWireMst,
  planStraightCircuitWireRelayChain,
  placeNativeBlueprintEntities,
  centerCircuitWireReachModel,
  footprintCircuitWireReachModel,
  type CircuitWireRelayCandidate,
  type CircuitWireRelayChainInput,
  type NativeBlueprintLayoutCandidate,
  type CircuitWireReachEndpoint,
  type CircuitWireGeometryEndpoint,
} from './native-blueprint-geometry.js';

const endpoint = (id: string, x: number, y: number): CircuitWireGeometryEndpoint => ({
  id,
  position: { x, y },
});

const reachEndpoint = (
  id: string,
  x: number,
  y: number,
  circuitWireMaxDistance?: number,
  quality: CircuitWireReachEndpoint['quality'] = 'normal',
  supported = true,
  reachFootprint?: NonNullable<CircuitWireReachEndpoint['reachFootprint']>,
): CircuitWireReachEndpoint => ({
  ...endpoint(id, x, y),
  ...(circuitWireMaxDistance === undefined ? {} : { circuitWireMaxDistance }),
  quality,
  supported,
  ...(reachFootprint === undefined ? {} : { reachFootprint }),
});

function occupiedConstant(id: string, x: number, y: number): NativeBlueprintLayoutCandidate {
  return {
    id,
    prototypeName: 'constant-combinator',
    placement: { x, y, direction: 4 },
  };
}

const defaultRelayCandidate: CircuitWireRelayCandidate = {
  idPrefix: 'relay',
  prototypeName: 'constant-combinator',
  footprint: { width: 1, height: 1 },
  direction: 4,
  circuitWireMaxDistance: 3,
  quality: 'normal',
  supported: true,
};

function relayRequest(
  from: CircuitWireReachEndpoint,
  to: CircuitWireReachEndpoint,
  options: {
    readonly edgeKind?: CircuitWireRelayChainInput['edgeKind'];
    readonly color?: CircuitWireRelayChainInput['color'];
    readonly relay?: Partial<CircuitWireRelayCandidate>;
    readonly occupiedPlacements?: readonly NativeBlueprintLayoutCandidate[];
    readonly maxCandidateProbes?: number;
    readonly maxRelayCount?: number;
  } = {},
): CircuitWireRelayChainInput {
  return {
    edgeKind: options.edgeKind ?? 'automatic',
    color: options.color ?? 'red',
    from,
    to,
    relay: { ...defaultRelayCandidate, ...options.relay },
    occupiedPlacements: options.occupiedPlacements ?? [
      occupiedConstant(from.id, from.position.x, from.position.y),
      occupiedConstant(to.id, to.position.x, to.position.y),
    ],
    ...(options.maxCandidateProbes === undefined
      ? {}
      : { maxCandidateProbes: options.maxCandidateProbes }),
    ...(options.maxRelayCount === undefined ? {} : { maxRelayCount: options.maxRelayCount }),
  };
}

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

  test('assesses modeled wire reach using center distance and the smaller endpoint limit', () => {
    expect(
      assessCircuitWireReach(reachEndpoint('a', 0, 0, 4), reachEndpoint('b', 0, 4, 8)),
    ).toEqual({
      status: 'within-model-reach',
      model: centerCircuitWireReachModel,
      distance: 4,
      limit: 4,
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('horizontal-a', 0, 0, 3),
        reachEndpoint('horizontal-b', 3, 0, 5),
      ),
    ).toEqual({
      status: 'within-model-reach',
      model: centerCircuitWireReachModel,
      distance: 3,
      limit: 3,
    });
    expect(
      assessCircuitWireReach(reachEndpoint('a', 0, 0, 2), reachEndpoint('b', 3, 0, 5)),
    ).toEqual({
      status: 'beyond-model-reach',
      model: centerCircuitWireReachModel,
      distance: 3,
      limit: 2,
    });
    expect(
      assessCircuitWireReach(reachEndpoint('zero-a', 1, 1, 0), reachEndpoint('zero-b', 1, 1, 0)),
    ).toEqual({
      status: 'within-model-reach',
      model: centerCircuitWireReachModel,
      distance: 0,
      limit: 0,
    });
  });

  test('uses oriented Euclidean footprint gaps for the covered native geometry cases', () => {
    const constantFootprint = { width: 1, height: 1, direction: 0 };
    const northArithmeticFootprint = { width: 1, height: 2, direction: 0 };
    const eastArithmeticFootprint = { width: 1, height: 2, direction: 4 };

    expect(
      assessCircuitWireReach(
        reachEndpoint('a', 2.5, 2.5, 9, 'normal', true, constantFootprint),
        reachEndpoint('b', 10.5, 10.5, 9, 'normal', true, constantFootprint),
      ),
    ).toEqual({
      status: 'beyond-model-reach',
      model: footprintCircuitWireReachModel,
      distance: Math.sqrt(98),
      limit: 9,
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('constant', 2.5, 2.5, 9, 'normal', true, constantFootprint),
        reachEndpoint('east-arithmetic', 5, 12.5, 9, 'normal', true, eastArithmeticFootprint),
      ),
    ).toEqual({
      status: 'beyond-model-reach',
      model: footprintCircuitWireReachModel,
      distance: Math.sqrt(82),
      limit: 9,
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('constant', 2.5, 2.5, 9, 'normal', true, constantFootprint),
        reachEndpoint('east-arithmetic', 13, 2.5, 9, 'normal', true, eastArithmeticFootprint),
      ),
    ).toEqual({
      status: 'within-model-reach',
      model: footprintCircuitWireReachModel,
      distance: 9,
      limit: 9,
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('constant', 2.5, 2.5, 9, 'normal', true, constantFootprint),
        reachEndpoint('north-arithmetic', 13.5, 3, 9, 'normal', true, northArithmeticFootprint),
      ),
    ).toEqual({
      status: 'beyond-model-reach',
      model: footprintCircuitWireReachModel,
      distance: 10,
      limit: 9,
    });
  });

  test('accepts the axial footprint boundary and rejects the next tile', () => {
    const footprint = { width: 1, height: 1, direction: 4 };
    expect(
      assessCircuitWireReach(
        reachEndpoint('a', 0, 0, 9, 'normal', true, footprint),
        reachEndpoint('boundary', 10, 0, 9, 'normal', true, footprint),
      ),
    ).toEqual({
      status: 'within-model-reach',
      model: footprintCircuitWireReachModel,
      distance: 9,
      limit: 9,
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('a', 0, 0, 9, 'normal', true, footprint),
        reachEndpoint('outside', 11, 0, 9, 'normal', true, footprint),
      ),
    ).toEqual({
      status: 'beyond-model-reach',
      model: footprintCircuitWireReachModel,
      distance: 10,
      limit: 9,
    });
  });

  test('returns unknown for unsupported endpoints, unresolved quality, or missing reach facts', () => {
    expect(
      assessCircuitWireReach(
        reachEndpoint('a', 0, 0, 9, 'normal', false),
        reachEndpoint('b', 1, 0, 9),
      ),
    ).toEqual({
      status: 'unknown',
      model: centerCircuitWireReachModel,
      reason: 'unsupported-endpoint',
    });
    expect(
      assessCircuitWireReach(
        reachEndpoint('a', 0, 0, 9, 'unresolved'),
        reachEndpoint('b', 1, 0, 9),
      ),
    ).toEqual({
      status: 'unknown',
      model: centerCircuitWireReachModel,
      reason: 'quality-unknown',
    });
    expect(assessCircuitWireReach(reachEndpoint('a', 0, 0), reachEndpoint('b', 1, 0, 9))).toEqual({
      status: 'unknown',
      model: centerCircuitWireReachModel,
      reason: 'reach-unknown',
    });
  });

  test('finds an in-range tree when the ordinary MST prefers an overlong edge', () => {
    const endpoints = [
      reachEndpoint('a', 0, 0, 2),
      reachEndpoint('b', 3, 0, 5),
      reachEndpoint('c', 0, 2, 5),
    ];

    expect(edgeIds(completeCircuitWireMst(endpoints))).toEqual(['a-b', 'a-c']);
    const analysis = analyzeCircuitWireReachability(endpoints);
    expect(analysis.status).toBe('reachable-within-model');
    expect(edgeIds(analysis.edges)).toEqual(['a-c', 'b-c']);
    expect(analysis.unknownEdges).toEqual([]);
  });

  test('uses unknown edges only when known in-range edges cannot connect the group', () => {
    const analysis = analyzeCircuitWireReachability([
      reachEndpoint('a', 0, 0),
      reachEndpoint('b', 2, 0, 10),
      reachEndpoint('c', 4, 0, 10),
    ]);

    expect(analysis.status).toBe('requires-unknown');
    expect(edgeIds(analysis.edges)).toEqual(['a-b', 'b-c']);
    expect(edgeIds(analysis.unknownEdges)).toEqual(['a-b']);
  });

  test('reports groups disconnected even when unknown edges are allowed', () => {
    const analysis = analyzeCircuitWireReachability([
      reachEndpoint('a', 0, 0, 1),
      reachEndpoint('b', 10, 0, 1),
      reachEndpoint('c', 20, 0, 1),
    ]);

    expect(analysis.status).toBe('disconnected');
    expect(analysis.edges).toEqual([]);
    expect(analysis.unknownEdges).toEqual([]);
    if (analysis.status !== 'disconnected') throw new Error('Expected disconnection.');
    expect(analysis.blockedPair).toEqual({
      from: 'a',
      to: 'b',
      assessment: {
        status: 'beyond-model-reach',
        model: centerCircuitWireReachModel,
        distance: 10,
        limit: 1,
      },
    });
  });

  test('chooses a disconnected witness across the attempted reachable cut', () => {
    const endpoints = [
      reachEndpoint('a', 0, 0, 1),
      reachEndpoint('b', 1, 0, 1),
      reachEndpoint('c', 2, 0, 1),
      reachEndpoint('d', 10, 0, 1),
    ];
    const analysis = analyzeCircuitWireReachability(endpoints);

    expect(analysis.status).toBe('disconnected');
    expect(edgeIds(analysis.exportedEdges)).toEqual(['a-b', 'b-c', 'c-d']);
    if (analysis.status !== 'disconnected') throw new Error('Expected disconnection.');
    expect(analysis.blockedPair).toEqual({
      from: 'c',
      to: 'd',
      assessment: {
        status: 'beyond-model-reach',
        model: centerCircuitWireReachModel,
        distance: 8,
        limit: 1,
      },
    });
  });

  test('assesses every mandatory edge in a cycle and never reroutes a long bind', () => {
    const analysis = analyzeCircuitWireReachability(
      [reachEndpoint('a', 0, 0, 1), reachEndpoint('b', 1, 0, 1), reachEndpoint('c', 2, 0, 1)],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'c' },
      ],
    );

    expect(analysis.status).toBe('mandatory-beyond-model');
    expect(analysis.mandatoryAssessments).toEqual([
      {
        from: 'a',
        to: 'b',
        assessment: {
          status: 'within-model-reach',
          model: centerCircuitWireReachModel,
          distance: 1,
          limit: 1,
        },
      },
      {
        from: 'b',
        to: 'c',
        assessment: {
          status: 'within-model-reach',
          model: centerCircuitWireReachModel,
          distance: 1,
          limit: 1,
        },
      },
      {
        from: 'a',
        to: 'c',
        assessment: {
          status: 'beyond-model-reach',
          model: centerCircuitWireReachModel,
          distance: 2,
          limit: 1,
        },
      },
    ]);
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

  test('finds positive-area overlaps across standard combinator families only', () => {
    const result = analyzeExplicitFootprintOverlaps([
      {
        id: 'constant',
        prototypeName: 'constant-combinator',
        placement: { x: 0.5, y: 0.5 },
      },
      {
        id: 'arithmetic',
        prototypeName: 'arithmetic-combinator',
        placement: { x: 1, y: 0.5, direction: 4 },
      },
      {
        id: 'edge-touch',
        prototypeName: 'decider-combinator',
        placement: { x: 3, y: 0.5, direction: 4 },
      },
      {
        id: 'unsupported-direction',
        prototypeName: 'selector-combinator',
        placement: { x: 0.5, y: 0.5, direction: 2 },
      },
      {
        id: 'unknown-profile',
        prototypeName: 'modded-combinator',
        placement: { x: 0.5, y: 0.5, direction: 4 },
      },
    ]);

    expect(result).toEqual({
      overlaps: [{ firstId: 'arithmetic', secondId: 'constant' }],
      truncated: false,
    });
  });

  test('models cardinal rotation separately from grid reservation and accepts edge contact', () => {
    const touching = analyzeExplicitFootprintOverlaps([
      {
        id: 'wide',
        prototypeName: 'arithmetic-combinator',
        placement: { x: 0.5, y: 0.5, direction: 4 },
      },
      {
        id: 'touching',
        prototypeName: 'constant-combinator',
        placement: { x: 2, y: 0.5 },
      },
    ]);
    const rotated = analyzeExplicitFootprintOverlaps([
      {
        id: 'vertical',
        prototypeName: 'decider-combinator',
        placement: { x: 0.5, y: 0.5, direction: 8 },
      },
      {
        id: 'constant',
        prototypeName: 'constant-combinator',
        placement: { x: 0.5, y: 1.25 },
      },
    ]);

    expect(touching.overlaps).toEqual([]);
    expect(rotated.overlaps).toEqual([{ firstId: 'constant', secondId: 'vertical' }]);
  });

  test('returns deterministic bounded witnesses for dense explicit overlap', () => {
    const candidates = Array.from({ length: 8 }, (_, index) => ({
      id: `combinator-${index}`,
      prototypeName: index % 2 === 0 ? 'constant-combinator' : 'arithmetic-combinator',
      placement: { x: 0.5, y: 0.5 },
    }));
    const result = analyzeExplicitFootprintOverlaps(candidates);
    const reversed = analyzeExplicitFootprintOverlaps([...candidates].reverse());

    expect(result).toEqual(reversed);
    expect(result.overlaps).toHaveLength(16);
    expect(result.truncated).toBe(true);
  });

  test('reserves provider footprint dimensions and cardinal rotations without moving pins', () => {
    const horizontal = placeNativeBlueprintEntities([
      {
        id: 'pinned-machine',
        prototypeName: 'big-machine',
        placement: { x: 0.5, y: 0.5, direction: 4 },
        profiledFootprint: { width: 3, height: 2 },
      },
      { id: 'automatic', prototypeName: 'constant-combinator' },
    ]);
    const vertical = placeNativeBlueprintEntities([
      {
        id: 'pinned-machine',
        prototypeName: 'big-machine',
        placement: { x: 0.5, y: 0.5, direction: 0 },
        profiledFootprint: { width: 3, height: 2 },
      },
      { id: 'automatic', prototypeName: 'constant-combinator' },
    ]);

    expect(horizontal.get('pinned-machine')).toEqual({ x: 0.5, y: 0.5, direction: 4 });
    expect(vertical.get('pinned-machine')).toEqual({ x: 0.5, y: 0.5, direction: 0 });
    expect(horizontal.get('automatic')).toEqual({ x: 0.5, y: 2.5, direction: 4 });
    expect(vertical.get('automatic')).toEqual({ x: 0.5, y: 2.5, direction: 4 });
    expect([...horizontal]).toEqual([
      ...placeNativeBlueprintEntities([
        {
          id: 'pinned-machine',
          prototypeName: 'big-machine',
          placement: { x: 0.5, y: 0.5, direction: 4 },
          profiledFootprint: { width: 3, height: 2 },
        },
        { id: 'automatic', prototypeName: 'constant-combinator' },
      ]),
    ]);
  });

  test('keeps unknown profile fallback and bounds very large reservations', () => {
    const unknown = placeNativeBlueprintEntities([
      { id: 'pinned-machine', prototypeName: 'big-machine', placement: { x: 0.5, y: 0.5 } },
      { id: 'automatic', prototypeName: 'constant-combinator' },
    ]);
    const largeCandidates = [
      {
        id: 'large-machine',
        prototypeName: 'big-machine',
        placement: { x: 0.5, y: 0.5 },
        profiledFootprint: { width: 1_000_000, height: 1 },
      },
      { id: 'automatic', prototypeName: 'constant-combinator' },
    ] as const;
    const large = placeNativeBlueprintEntities(largeCandidates);

    expect(unknown.get('automatic')).toEqual({ x: 1.5, y: 0.5, direction: 4 });
    expect(large.get('automatic')).toEqual({ x: 0.5, y: 2.5, direction: 4 });
    expect([...large]).toEqual([...placeNativeBlueprintEntities(largeCandidates)]);
  });

  test('handles extreme pinned coordinates and skips rows too narrow for the next device', () => {
    const remoteX = Number.MAX_SAFE_INTEGER + 3;
    const placements = placeNativeBlueprintEntities([
      {
        id: 'remote',
        prototypeName: 'arithmetic-combinator',
        placement: { x: remoteX, y: 0.5, direction: 4 },
      },
      {
        id: 'tall',
        prototypeName: 'profiled-tall-machine',
        placement: { x: 0.5, y: 0.5, direction: 4 },
        profiledFootprint: { width: 1, height: 1_000_000 },
      },
      { id: 'automatic', prototypeName: 'arithmetic-combinator' },
    ]);

    expect(placements.get('remote')?.x).toBe(remoteX);
    expect(placements.get('automatic')).toEqual({ x: 1, y: 500_002.5, direction: 4 });
  });

  test('uses provider footprint geometry for overlap diagnostics and ignores remote outliers', () => {
    const candidates = [
      {
        id: 'wide-machine',
        prototypeName: 'big-machine',
        placement: { x: 0.5, y: 0.5 },
        profiledFootprint: { width: 3, height: 2 },
      },
      {
        id: 'overlapping',
        prototypeName: 'unknown-machine',
        placement: { x: 2.25, y: 0.5 },
        profiledFootprint: { width: 1, height: 1 },
      },
      ...Array.from({ length: 128 }, (_, index) => ({
        id: `remote-${index}`,
        prototypeName: 'constant-combinator',
        placement: { x: (index + 20) * 4 + 0.5, y: 0.5 },
      })),
    ];
    const result = analyzeExplicitFootprintOverlaps(candidates);
    const reversed = analyzeExplicitFootprintOverlaps([...candidates].reverse());
    const touching = analyzeExplicitFootprintOverlaps([
      candidates[0]!,
      {
        id: 'edge-touch',
        prototypeName: 'unknown-machine',
        placement: { x: 2.5, y: 0.5 },
        profiledFootprint: { width: 1, height: 1 },
      },
    ]);

    expect(result).toEqual(reversed);
    expect(result.overlaps).toEqual([{ firstId: 'overlapping', secondId: 'wide-machine' }]);
    expect(touching.overlaps).toEqual([]);
  });
});

describe('straight circuit wire relay planning', () => {
  test('keeps an in-range direct edge without inserting a relay', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 3);
    const to = reachEndpoint('target', 2.5, 0.5, 4);
    const input = relayRequest(from, to, { color: 'green' });

    expect(planStraightCircuitWireRelayChain(input)).toEqual({
      status: 'suggested',
      relayPlacements: [],
      segments: [{ from: 'source', to: 'target', color: 'green' }],
      candidateProbes: 0,
    });
    expect(from.position).toEqual({ x: 0.5, y: 0.5 });
    expect(to.position).toEqual({ x: 2.5, y: 0.5 });
  });

  test('suggests one snapped relay and preserves the requested color and endpoints', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 3);
    const to = reachEndpoint('target', 5.5, 0.5, 3);
    const input = relayRequest(from, to, { color: 'green' });
    const result = planStraightCircuitWireRelayChain(input);

    expect(result.status).toBe('suggested');
    if (result.status !== 'suggested') throw new Error('Expected relay suggestion.');
    expect(result.relayPlacements).toHaveLength(1);
    expect(result.relayPlacements[0]).toMatchObject({
      id: 'relay:1',
      position: { y: 0.5 },
      direction: 4,
      footprint: { width: 1, height: 1 },
    });
    expect(result.segments).toEqual([
      { from: 'source', to: 'relay:1', color: 'green' },
      { from: 'relay:1', to: 'target', color: 'green' },
    ]);
    expect(from.position).toEqual({ x: 0.5, y: 0.5 });
    expect(to.position).toEqual({ x: 5.5, y: 0.5 });
  });

  test('builds a longer chain with every snapped segment within the supplied model', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 3.5);
    const to = reachEndpoint('target', 12.5, 0.5, 3.5);
    const result = planStraightCircuitWireRelayChain(
      relayRequest(from, to, {
        relay: { circuitWireMaxDistance: 3.5 },
      }),
    );

    expect(result.status).toBe('suggested');
    if (result.status !== 'suggested') throw new Error('Expected relay suggestion.');
    expect(result.relayPlacements).toHaveLength(3);
    for (const [index, segment] of result.segments.entries()) {
      const segmentFrom = index === 0 ? from.position : result.relayPlacements[index - 1]!.position;
      const segmentTo =
        index === result.segments.length - 1
          ? to.position
          : result.relayPlacements[index]!.position;
      expect(
        Math.hypot(segmentTo.x - segmentFrom.x, segmentTo.y - segmentFrom.y),
      ).toBeLessThanOrEqual(3.5);
      expect(segment.color).toBe('red');
    }
  });

  test('does not overlap occupied placements or earlier relays for a wide candidate', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 3.5);
    const to = reachEndpoint('target', 11.5, 0.5, 3.5);
    const result = planStraightCircuitWireRelayChain(
      relayRequest(from, to, {
        relay: {
          prototypeName: 'arithmetic-combinator',
          footprint: { width: 2, height: 1 },
          direction: 4,
          circuitWireMaxDistance: 3.5,
        },
      }),
    );

    expect(result.status).toBe('suggested');
    if (result.status !== 'suggested') throw new Error('Expected relay suggestion.');
    expect(result.relayPlacements.length).toBeGreaterThan(1);
    for (const placement of result.relayPlacements) {
      expect(Number.isInteger(placement.position.x)).toBe(true);
      expect(placement.position.y).toBe(0.5);
    }
    const relayRectangles = result.relayPlacements.map(({ position, footprint }) =>
      rectangleAt(position, footprint.width, footprint.height),
    );
    for (const relayRectangle of relayRectangles) {
      expect(rectanglesOverlap(relayRectangle, rectangleAt(from.position, 1, 1))).toBe(false);
      expect(rectanglesOverlap(relayRectangle, rectangleAt(to.position, 1, 1))).toBe(false);
    }
    for (let left = 0; left < relayRectangles.length; left += 1) {
      for (let right = left + 1; right < relayRectangles.length; right += 1) {
        expect(rectanglesOverlap(relayRectangles[left]!, relayRectangles[right]!)).toBe(false);
      }
    }
  });

  test('ignores more than 512 off-corridor devices while still blocking a corridor collision', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 3);
    const to = reachEndpoint('target', 5.5, 0.5, 3);
    const offCorridor = Array.from({ length: 520 }, (_, index) =>
      occupiedConstant(`off-corridor-${index}`, index + 20.5, 40.5),
    );
    const clear = planStraightCircuitWireRelayChain(
      relayRequest(from, to, {
        occupiedPlacements: [
          occupiedConstant('source', 0.5, 0.5),
          occupiedConstant('target', 5.5, 0.5),
          ...offCorridor,
        ],
      }),
    );

    expect(clear.status).toBe('suggested');
    if (clear.status !== 'suggested')
      throw new Error('Expected a route around off-corridor devices.');
    expect(clear.relayPlacements).toHaveLength(1);
    expect(clear.candidateProbes).toBeLessThan(512);

    const blockedFrom = reachEndpoint('blocked-source', 0.5, 0.5, 1);
    const blockedTo = reachEndpoint('blocked-target', 2.5, 0.5, 1);
    const blocked = planStraightCircuitWireRelayChain(
      relayRequest(blockedFrom, blockedTo, {
        relay: { circuitWireMaxDistance: 1 },
        occupiedPlacements: [
          occupiedConstant('blocked-source', 0.5, 0.5),
          occupiedConstant('blocked-target', 2.5, 0.5),
          occupiedConstant('corridor-blocker', 1.5, 0.5),
          ...offCorridor,
        ],
      }),
    );
    expect(blocked).toMatchObject({ status: 'unavailable', reason: 'blocked-placement' });
  });

  test('rejects an explicit bind even when its direct modeled reach is available', () => {
    const result = planStraightCircuitWireRelayChain(
      relayRequest(reachEndpoint('source', 0.5, 0.5, 3), reachEndpoint('target', 2.5, 0.5, 3), {
        edgeKind: 'mandatory',
      }),
    );

    expect(result).toEqual({
      status: 'unavailable',
      reason: 'explicit-bind-edge',
      candidateProbes: 0,
    });
  });

  test('returns a reason for unknown reach, non-axial routes, and grid mismatch', () => {
    const unknown = planStraightCircuitWireRelayChain(
      relayRequest(reachEndpoint('source', 0.5, 0.5), reachEndpoint('target', 8.5, 0.5, 3)),
    );
    expect(unknown).toMatchObject({ status: 'unavailable', reason: 'unknown-reach' });

    const diagonal = planStraightCircuitWireRelayChain(
      relayRequest(reachEndpoint('source', 0.5, 0.5, 1), reachEndpoint('target', 8.5, 4.5, 1)),
    );
    expect(diagonal).toMatchObject({ status: 'unavailable', reason: 'unsupported-route' });

    const gridMismatch = planStraightCircuitWireRelayChain(
      relayRequest(reachEndpoint('source', 0.5, 0.5, 2), reachEndpoint('target', 8.5, 0.5, 2), {
        relay: {
          prototypeName: 'arithmetic-combinator',
          footprint: { width: 1, height: 2 },
          direction: 4,
          circuitWireMaxDistance: 2,
        },
      }),
    );
    expect(gridMismatch).toMatchObject({
      status: 'unavailable',
      reason: 'no-grid-aligned-route',
    });
  });

  test('fails atomically when the only relay placement is blocked', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 1);
    const to = reachEndpoint('target', 2.5, 0.5, 1);
    const result = planStraightCircuitWireRelayChain(
      relayRequest(from, to, {
        relay: { circuitWireMaxDistance: 1 },
        occupiedPlacements: [
          occupiedConstant('source', 0.5, 0.5),
          occupiedConstant('target', 2.5, 0.5),
          occupiedConstant('blocker', 1.5, 0.5),
        ],
      }),
    );

    expect(result).toMatchObject({ status: 'unavailable', reason: 'blocked-placement' });
    expect(result).not.toHaveProperty('relayPlacements');
  });

  test('treats an unknown occupied footprint as a conservative corridor obstruction', () => {
    const from = reachEndpoint('source', 0.5, 0.5, 1);
    const to = reachEndpoint('target', 2.5, 0.5, 1);
    const result = planStraightCircuitWireRelayChain(
      relayRequest(from, to, {
        relay: { circuitWireMaxDistance: 1 },
        occupiedPlacements: [
          occupiedConstant('source', 0.5, 0.5),
          occupiedConstant('target', 2.5, 0.5),
          {
            id: 'unknown-device',
            prototypeName: 'unknown-device',
            placement: { x: 100.5, y: 100.5 },
          },
        ],
      }),
    );

    expect(result).toMatchObject({ status: 'unavailable', reason: 'blocked-placement' });
    expect(result).not.toHaveProperty('relayPlacements');
  });

  test('returns unavailable for invalid coordinates, footprints, and stale endpoint occupancy', () => {
    const from = reachEndpoint('source', Number.NaN, 0.5, 1);
    const to = reachEndpoint('target', 2.5, 0.5, 1);
    expect(planStraightCircuitWireRelayChain(relayRequest(from, to))).toMatchObject({
      status: 'unavailable',
      reason: 'invalid-input',
    });

    const validFrom = reachEndpoint('source', 0.5, 0.5, 1);
    const validTo = reachEndpoint('target', 2.5, 0.5, 1);
    const invalidFootprint = planStraightCircuitWireRelayChain(
      relayRequest(validFrom, validTo, {
        relay: { footprint: { width: 0, height: 1 }, circuitWireMaxDistance: 1 },
      }),
    );
    expect(invalidFootprint).toMatchObject({ status: 'unavailable', reason: 'invalid-input' });

    const staleOccupancy = planStraightCircuitWireRelayChain(
      relayRequest(validFrom, validTo, {
        occupiedPlacements: [
          occupiedConstant('source', 1.5, 0.5),
          occupiedConstant('target', 2.5, 0.5),
        ],
      }),
    );
    expect(staleOccupancy).toMatchObject({ status: 'unavailable', reason: 'invalid-input' });
  });

  test('fails atomically on the probe budget and relay-count ceiling', () => {
    const shortSpan = planStraightCircuitWireRelayChain(
      relayRequest(reachEndpoint('source', 0.5, 0.5, 1), reachEndpoint('target', 2.5, 0.5, 1), {
        maxCandidateProbes: 2,
        relay: { circuitWireMaxDistance: 1 },
      }),
    );
    expect(shortSpan).toMatchObject({
      status: 'unavailable',
      reason: 'candidate-probe-budget-exceeded',
    });
    expect(shortSpan).not.toHaveProperty('relayPlacements');

    const overlong = planStraightCircuitWireRelayChain(
      relayRequest(
        reachEndpoint('source', 0.5, 0.5, 3.5),
        reachEndpoint('target', 12.5, 0.5, 3.5),
        { relay: { circuitWireMaxDistance: 3.5 }, maxRelayCount: 2 },
      ),
    );
    expect(overlong).toMatchObject({ status: 'unavailable', reason: 'chain-length-exceeded' });
    expect(overlong).not.toHaveProperty('relayPlacements');
  });
});
