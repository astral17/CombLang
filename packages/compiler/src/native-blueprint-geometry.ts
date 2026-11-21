import type { EntityProfileRef } from './entity.js';

export interface CircuitWireGeometryEndpoint {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
}

export interface CircuitWireReachEndpoint extends CircuitWireGeometryEndpoint {
  readonly circuitWireMaxDistance?: number;
  readonly quality?: 'normal' | 'non-normal' | 'unresolved';
  readonly supported?: boolean;
}

export type CircuitWireReachAssessment =
  | { readonly status: 'within-model-reach'; readonly distance: number; readonly limit: number }
  | { readonly status: 'beyond-model-reach'; readonly distance: number; readonly limit: number }
  | {
      readonly status: 'unknown';
      readonly reason:
        'unsupported-endpoint' | 'quality-unknown' | 'quality-unsupported' | 'reach-unknown';
    };

/** Evaluates the stated center-distance model without the layout's vertical tie-break weight. */
export function assessCircuitWireReach(
  left: CircuitWireReachEndpoint,
  right: CircuitWireReachEndpoint,
): CircuitWireReachAssessment {
  if (left.supported !== true || right.supported !== true) {
    return { status: 'unknown', reason: 'unsupported-endpoint' };
  }
  if (
    left.quality === undefined ||
    right.quality === undefined ||
    left.quality === 'unresolved' ||
    right.quality === 'unresolved'
  ) {
    return { status: 'unknown', reason: 'quality-unknown' };
  }
  if (left.quality !== 'normal' || right.quality !== 'normal') {
    return { status: 'unknown', reason: 'quality-unsupported' };
  }
  const leftLimit = left.circuitWireMaxDistance;
  const rightLimit = right.circuitWireMaxDistance;
  if (
    leftLimit === undefined ||
    rightLimit === undefined ||
    !Number.isFinite(leftLimit) ||
    !Number.isFinite(rightLimit) ||
    leftLimit < 0 ||
    rightLimit < 0
  ) {
    return { status: 'unknown', reason: 'reach-unknown' };
  }
  const dx = left.position.x - right.position.x;
  const dy = left.position.y - right.position.y;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance)) return { status: 'unknown', reason: 'reach-unknown' };
  const limit = Math.min(leftLimit, rightLimit);
  return distance <= limit
    ? { status: 'within-model-reach', distance, limit }
    : { status: 'beyond-model-reach', distance, limit };
}

export interface CircuitWireGeometryEdge {
  readonly from: string;
  readonly to: string;
  readonly distanceSquared: number;
  readonly kind: 'mandatory' | 'automatic';
}

export interface CircuitWireMandatoryReachAssessment extends MandatoryCircuitWireGeometryEdge {
  readonly assessment: CircuitWireReachAssessment;
}

export interface CircuitWireBlockedPair extends MandatoryCircuitWireGeometryEdge {
  readonly assessment: Extract<
    CircuitWireReachAssessment,
    { readonly status: 'beyond-model-reach' }
  >;
}

export type CircuitWireReachabilityAnalysis =
  | {
      readonly status: 'reachable-within-model' | 'requires-unknown' | 'disconnected';
      readonly exportedEdges: readonly CircuitWireGeometryEdge[];
      readonly edges: readonly CircuitWireGeometryEdge[];
      readonly unknownEdges: readonly CircuitWireGeometryEdge[];
      readonly mandatoryAssessments: readonly CircuitWireMandatoryReachAssessment[];
      readonly blockedPair?: CircuitWireBlockedPair;
    }
  | {
      readonly status: 'mandatory-beyond-model';
      readonly exportedEdges: readonly CircuitWireGeometryEdge[];
      readonly edges: readonly [];
      readonly unknownEdges: readonly [];
      readonly mandatoryAssessments: readonly CircuitWireMandatoryReachAssessment[];
    };

export interface MandatoryCircuitWireGeometryEdge {
  readonly from: string;
  readonly to: string;
}

export interface NativeBlueprintLayoutCandidate {
  readonly id: string;
  readonly prototypeName: string;
  readonly placement?: { readonly x: number; readonly y: number; readonly direction?: number };
  /** Selected-provider dimensions for this explicitly placed profile, when known. */
  readonly profiledFootprint?: { readonly width: number; readonly height: number };
  /** Existing fallback for unknown generic Entities, which have no known footprint. */
  readonly legacyPosition?: { readonly x: number; readonly y: number };
}

export interface NativeBlueprintEntityFootprintFact {
  readonly profile: EntityProfileRef;
  readonly width: number;
  readonly height: number;
}

export interface NativeBlueprintFootprintOverlap {
  readonly firstId: string;
  readonly secondId: string;
}

export interface NativeBlueprintFootprintOverlapAnalysis {
  readonly overlaps: readonly NativeBlueprintFootprintOverlap[];
  readonly truncated: boolean;
}

export const maxNativeBlueprintFootprintOverlapWitnesses = 16;

export interface NativeBlueprintPosition {
  readonly x: number;
  readonly y: number;
  readonly direction: number;
}

const verticalWeight = 1.001;

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalPair(left: string, right: string): readonly [string, string] {
  return compareText(left, right) <= 0 ? [left, right] : [right, left];
}

function pairKey(left: string, right: string): string {
  return JSON.stringify(canonicalPair(left, right));
}

function compareEdges(left: CircuitWireGeometryEdge, right: CircuitWireGeometryEdge): number {
  return (
    compareText(left.from, right.from) ||
    compareText(left.to, right.to) ||
    compareText(left.kind, right.kind)
  );
}

interface RankedCircuitWireCandidate {
  readonly edge: CircuitWireGeometryEdge;
  readonly priority: number;
}

function compareCandidates(
  left: RankedCircuitWireCandidate,
  right: RankedCircuitWireCandidate,
): number {
  return (
    left.priority - right.priority ||
    left.edge.distanceSquared - right.edge.distanceSquared ||
    compareText(left.edge.from, right.edge.from) ||
    compareText(left.edge.to, right.edge.to)
  );
}

function distanceSquared(
  left: CircuitWireGeometryEndpoint,
  right: CircuitWireGeometryEndpoint,
): number {
  const dx = left.position.x - right.position.x;
  const dy = verticalWeight * (left.position.y - right.position.y);
  return dx * dx + dy * dy;
}

class CircuitWireDisconnectedError extends TypeError {
  readonly reachableEndpointIds: readonly string[];

  constructor(reachableEndpointIds: readonly string[]) {
    super('Circuit geometry could not connect the mandatory edge components.');
    this.name = 'CircuitWireDisconnectedError';
    this.reachableEndpointIds = Object.freeze([...reachableEndpointIds]);
  }
}

interface CircuitWireCandidateScore {
  readonly priority: number;
}

interface CircuitWireCandidatePolicy {
  readonly score?: (
    left: CircuitWireGeometryEndpoint,
    right: CircuitWireGeometryEndpoint,
  ) => CircuitWireCandidateScore | undefined;
}

/** Adds a deterministic minimum spanning completion around all mandatory edges. */
function completeCircuitWireMstInternal(
  endpoints: readonly CircuitWireGeometryEndpoint[],
  mandatoryEdges: readonly MandatoryCircuitWireGeometryEdge[],
  policy: CircuitWireCandidatePolicy = {},
): readonly CircuitWireGeometryEdge[] {
  const byId = new Map<string, CircuitWireGeometryEndpoint>();
  for (const endpoint of endpoints) {
    if (
      endpoint.id.length === 0 ||
      !Number.isFinite(endpoint.position.x) ||
      !Number.isFinite(endpoint.position.y) ||
      byId.has(endpoint.id)
    ) {
      throw new TypeError('Circuit geometry endpoints require unique IDs and finite positions.');
    }
    byId.set(endpoint.id, endpoint);
  }

  const parent = new Map([...byId.keys()].map((id) => [id, id] as const));
  const find = (id: string): string => {
    const current = parent.get(id);
    if (current === undefined) throw new TypeError(`Unknown circuit geometry endpoint ${id}.`);
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  };
  const unite = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    const [first, second] = canonicalPair(leftRoot, rightRoot);
    parent.set(second, first);
  };

  const fixedByKey = new Map<string, CircuitWireGeometryEdge>();
  for (const edge of mandatoryEdges) {
    const [from, to] = canonicalPair(edge.from, edge.to);
    if (from === to) throw new TypeError('A circuit endpoint cannot be wired to itself.');
    const fromEndpoint = byId.get(from);
    const toEndpoint = byId.get(to);
    if (fromEndpoint === undefined || toEndpoint === undefined) {
      throw new TypeError('Mandatory circuit edge references a missing geometry endpoint.');
    }
    const key = pairKey(from, to);
    if (!fixedByKey.has(key)) {
      fixedByKey.set(key, {
        from,
        to,
        distanceSquared: distanceSquared(fromEndpoint, toEndpoint),
        kind: 'mandatory',
      });
    }
    unite(from, to);
  }

  const membersByRoot = new Map<string, CircuitWireGeometryEndpoint[]>();
  for (const endpoint of [...byId.values()].sort((left, right) => compareText(left.id, right.id))) {
    const root = find(endpoint.id);
    const members = membersByRoot.get(root) ?? [];
    members.push(endpoint);
    membersByRoot.set(root, members);
  }
  const components = [...membersByRoot.values()].sort((left, right) =>
    compareText(left[0]!.id, right[0]!.id),
  );
  const automatic: CircuitWireGeometryEdge[] = [];
  const bestBetween = (
    left: readonly CircuitWireGeometryEndpoint[],
    right: readonly CircuitWireGeometryEndpoint[],
  ): RankedCircuitWireCandidate | undefined => {
    let best: RankedCircuitWireCandidate | undefined;
    for (const fromEndpoint of left) {
      for (const toEndpoint of right) {
        if (fromEndpoint.id === toEndpoint.id) continue;
        const score = policy.score?.(fromEndpoint, toEndpoint);
        if (policy.score !== undefined && score === undefined) continue;
        const [from, to] = canonicalPair(fromEndpoint.id, toEndpoint.id);
        const priority = score?.priority ?? 0;
        if (!Number.isFinite(priority)) {
          throw new TypeError('Circuit wire candidate priority must be finite.');
        }
        const candidate = {
          edge: {
            from,
            to,
            distanceSquared: distanceSquared(fromEndpoint, toEndpoint),
            kind: 'automatic' as const,
          },
          priority,
        };
        if (best === undefined || compareCandidates(candidate, best) < 0) best = candidate;
      }
    }
    return best;
  };
  const visited = new Set<number>();
  const bestByComponent = new Map<number, RankedCircuitWireCandidate>();
  if (components.length > 0) {
    visited.add(0);
    for (let index = 1; index < components.length; index += 1) {
      const candidate = bestBetween(components[0]!, components[index]!);
      if (candidate !== undefined) bestByComponent.set(index, candidate);
    }
  }

  while (visited.size < components.length) {
    let bestComponent = -1;
    let best: RankedCircuitWireCandidate | undefined;
    for (const [candidateIndex, candidate] of bestByComponent) {
      if (visited.has(candidateIndex)) continue;
      if (best === undefined || compareCandidates(candidate, best) < 0) {
        best = candidate;
        bestComponent = candidateIndex;
      }
    }
    if (best === undefined || bestComponent < 0) {
      const reachableEndpointIds = [...visited]
        .flatMap((index) => components[index]!.map(({ id }) => id))
        .sort(compareText);
      throw new CircuitWireDisconnectedError(reachableEndpointIds);
    }
    automatic.push(best.edge);
    visited.add(bestComponent);
    for (let candidateIndex = 0; candidateIndex < components.length; candidateIndex += 1) {
      if (visited.has(candidateIndex)) continue;
      const candidate = bestBetween(components[bestComponent]!, components[candidateIndex]!);
      const previous = bestByComponent.get(candidateIndex);
      if (
        candidate !== undefined &&
        (previous === undefined || compareCandidates(candidate, previous) < 0)
      ) {
        bestByComponent.set(candidateIndex, candidate);
      }
    }
  }

  return Object.freeze(
    [...fixedByKey.values(), ...automatic].sort(compareEdges).map((edge) => Object.freeze(edge)),
  );
}

/** Adds a deterministic minimum spanning completion around all mandatory edges. */
export function completeCircuitWireMst(
  endpoints: readonly CircuitWireGeometryEndpoint[],
  mandatoryEdges: readonly MandatoryCircuitWireGeometryEdge[] = [],
): readonly CircuitWireGeometryEdge[] {
  return completeCircuitWireMstInternal(endpoints, mandatoryEdges);
}

/**
 * Analyzes modeled reach without changing exported wiring. Known in-range edges
 * are tried first; unknown edges are permitted only when needed for connectivity.
 */
export function analyzeCircuitWireReachability(
  endpoints: readonly CircuitWireReachEndpoint[],
  mandatoryEdges: readonly MandatoryCircuitWireGeometryEdge[] = [],
): CircuitWireReachabilityAnalysis {
  const byId = new Map<string, CircuitWireReachEndpoint>();
  for (const endpoint of endpoints) {
    if (
      endpoint.id.length === 0 ||
      !Number.isFinite(endpoint.position.x) ||
      !Number.isFinite(endpoint.position.y) ||
      byId.has(endpoint.id)
    ) {
      throw new TypeError('Circuit geometry endpoints require unique IDs and finite positions.');
    }
    byId.set(endpoint.id, endpoint);
  }
  const assessIds = (from: string, to: string): CircuitWireReachAssessment => {
    const left = byId.get(from);
    const right = byId.get(to);
    if (left === undefined || right === undefined) {
      throw new TypeError('Mandatory circuit edge references a missing geometry endpoint.');
    }
    if (from === to) throw new TypeError('A circuit endpoint cannot be wired to itself.');
    return assessCircuitWireReach(left, right);
  };
  const mandatoryAssessments = mandatoryEdges.map(({ from, to }) => ({
    from,
    to,
    assessment: assessIds(from, to),
  }));
  const exportedEdges = completeCircuitWireMstInternal(endpoints, mandatoryEdges);
  const shared = { mandatoryAssessments };
  if (mandatoryAssessments.some(({ assessment }) => assessment.status === 'beyond-model-reach')) {
    return {
      status: 'mandatory-beyond-model',
      exportedEdges,
      edges: [],
      unknownEdges: [],
      ...shared,
    };
  }

  const knownOnlyPolicy: CircuitWireCandidatePolicy = {
    score: (left, right) =>
      assessIds(left.id, right.id).status === 'within-model-reach' ? { priority: 0 } : undefined,
  };
  let edges: readonly CircuitWireGeometryEdge[];
  try {
    edges = completeCircuitWireMstInternal(endpoints, mandatoryEdges, knownOnlyPolicy);
  } catch (error) {
    if (!(error instanceof CircuitWireDisconnectedError)) throw error;
    const includingUnknownPolicy: CircuitWireCandidatePolicy = {
      score: (left, right) => {
        const assessment = assessIds(left.id, right.id);
        if (assessment.status === 'beyond-model-reach') return undefined;
        return { priority: assessment.status === 'unknown' ? 1 : 0 };
      },
    };
    try {
      edges = completeCircuitWireMstInternal(endpoints, mandatoryEdges, includingUnknownPolicy);
    } catch (fallbackError) {
      if (!(fallbackError instanceof CircuitWireDisconnectedError)) throw fallbackError;
      const reachable = new Set(fallbackError.reachableEndpointIds);
      let blockedPair: CircuitWireBlockedPair | undefined;
      const sortedEndpoints = [...endpoints].sort((left, right) => compareText(left.id, right.id));
      for (const left of sortedEndpoints) {
        if (!reachable.has(left.id)) continue;
        for (const right of sortedEndpoints) {
          if (reachable.has(right.id)) continue;
          const assessment = assessIds(left.id, right.id);
          if (assessment.status !== 'beyond-model-reach') continue;
          const [from, to] = canonicalPair(left.id, right.id);
          if (
            blockedPair === undefined ||
            assessment.distance < blockedPair.assessment.distance ||
            (assessment.distance === blockedPair.assessment.distance &&
              compareText(from, blockedPair.from) < 0) ||
            (assessment.distance === blockedPair.assessment.distance &&
              from === blockedPair.from &&
              compareText(to, blockedPair.to) < 0)
          ) {
            blockedPair = { from, to, assessment };
          }
        }
      }
      return {
        status: 'disconnected',
        exportedEdges,
        edges: [],
        unknownEdges: [],
        ...shared,
        ...(blockedPair === undefined ? {} : { blockedPair }),
      };
    }
  }

  const unknownPairs = new Set(
    mandatoryAssessments
      .filter(({ assessment }) => assessment.status === 'unknown')
      .map(({ from, to }) => pairKey(from, to)),
  );
  for (const edge of edges) {
    if (edge.kind === 'mandatory') continue;
    if (assessIds(edge.from, edge.to).status === 'unknown') {
      unknownPairs.add(pairKey(edge.from, edge.to));
    }
  }
  const unknownEdges = edges.filter((edge) => unknownPairs.has(pairKey(edge.from, edge.to)));
  return {
    status: unknownEdges.length === 0 ? 'reachable-within-model' : 'requires-unknown',
    exportedEdges,
    edges,
    unknownEdges,
    ...shared,
  };
}

type Footprint = { readonly width: number; readonly height: number };
type TileRectangle = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};
type FootprintRectangle = TileRectangle & { readonly id: string };
type FootprintBounds = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

const maxInlineReservedFootprintTiles = 256;

function knownFootprint(prototypeName: string, direction = 4): Footprint | undefined {
  if (prototypeName === 'constant-combinator') return { width: 1, height: 1 };
  if (
    prototypeName === 'arithmetic-combinator' ||
    prototypeName === 'decider-combinator' ||
    prototypeName === 'selector-combinator'
  ) {
    const normalized = ((direction % 16) + 16) % 16;
    if (normalized === 4 || normalized === 12) return { width: 2, height: 1 };
    if (normalized === 0 || normalized === 8) return { width: 1, height: 2 };
    const angle = ((normalized - 4) * Math.PI) / 8;
    return {
      width: 2 * Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)),
      height: 2 * Math.abs(Math.sin(angle)) + Math.abs(Math.cos(angle)),
    };
  }
  return undefined;
}

function profiledFootprint(
  footprint: { readonly width: number; readonly height: number } | undefined,
  direction: number,
): Footprint | undefined {
  if (
    footprint === undefined ||
    !Number.isSafeInteger(footprint.width) ||
    !Number.isSafeInteger(footprint.height) ||
    footprint.width < 1 ||
    footprint.height < 1
  ) {
    return undefined;
  }
  if (direction === 4 || direction === 12) {
    return { width: footprint.width, height: footprint.height };
  }
  if (direction === 0 || direction === 8) {
    return { width: footprint.height, height: footprint.width };
  }
  return undefined;
}

function candidateFootprint(
  candidate: NativeBlueprintLayoutCandidate,
  direction = candidate.placement?.direction ?? 4,
): Footprint | undefined {
  return (
    profiledFootprint(candidate.profiledFootprint, direction) ??
    knownFootprint(candidate.prototypeName, direction)
  );
}

function tileRectangle(
  position: { readonly x: number; readonly y: number },
  footprint: Footprint,
): TileRectangle | undefined {
  const leftEdge = position.x - footprint.width / 2;
  const rightEdge = position.x + footprint.width / 2;
  const topEdge = position.y - footprint.height / 2;
  const bottomEdge = position.y + footprint.height / 2;
  if (![leftEdge, rightEdge, topEdge, bottomEdge].every(Number.isFinite)) return undefined;
  const rectangle = {
    left: Math.floor(leftEdge),
    right: Math.ceil(rightEdge),
    top: Math.floor(topEdge),
    bottom: Math.ceil(bottomEdge),
  };
  return rectangle.right > rectangle.left && rectangle.bottom > rectangle.top
    ? rectangle
    : undefined;
}

function rectanglesOverlap(left: TileRectangle, right: TileRectangle): boolean {
  return (
    left.left < right.right &&
    left.right > right.left &&
    left.top < right.bottom &&
    left.bottom > right.top
  );
}

function canReserveInline(rectangle: TileRectangle): boolean {
  return (
    [rectangle.left, rectangle.right, rectangle.top, rectangle.bottom].every(
      Number.isSafeInteger,
    ) &&
    (rectangle.right - rectangle.left) * (rectangle.bottom - rectangle.top) <=
      maxInlineReservedFootprintTiles
  );
}

function explicitFootprintRectangle(
  candidate: NativeBlueprintLayoutCandidate,
): FootprintRectangle | undefined {
  const placement = candidate.placement;
  if (placement === undefined || !Number.isFinite(placement.x) || !Number.isFinite(placement.y)) {
    return undefined;
  }
  const direction = placement.direction ?? 4;
  if (!Number.isInteger(direction) || ![0, 4, 8, 12].includes(direction)) return undefined;
  const footprint = candidateFootprint(candidate, direction);
  if (footprint === undefined) return undefined;
  const left = placement.x - footprint.width / 2;
  const right = placement.x + footprint.width / 2;
  const top = placement.y - footprint.height / 2;
  const bottom = placement.y + footprint.height / 2;
  if (![left, right, top, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    return undefined;
  }
  return {
    id: candidate.id,
    left,
    right,
    top,
    bottom,
  };
}

function rectanglesOverlapWithPositiveArea(
  left: FootprintRectangle,
  right: FootprintRectangle,
): boolean {
  return rectanglesOverlap(left, right);
}

interface FootprintIndexNode {
  readonly bounds: FootprintBounds;
  readonly rectangles?: readonly FootprintRectangle[];
  readonly left?: FootprintIndexNode;
  readonly right?: FootprintIndexNode;
}

function footprintBounds(rectangles: readonly FootprintRectangle[]): FootprintBounds {
  return rectangles.reduce(
    (bounds, rectangle) => ({
      left: Math.min(bounds.left, rectangle.left),
      right: Math.max(bounds.right, rectangle.right),
      top: Math.min(bounds.top, rectangle.top),
      bottom: Math.max(bounds.bottom, rectangle.bottom),
    }),
    {
      left: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
    },
  );
}

function centerOf(start: number, end: number): number {
  return start / 2 + end / 2;
}

function compareNumber(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function buildFootprintIndex(rectangles: readonly FootprintRectangle[]): FootprintIndexNode {
  const bounds = footprintBounds(rectangles);
  if (rectangles.length <= 8) return { bounds, rectangles };
  const splitHorizontal = bounds.right - bounds.left >= bounds.bottom - bounds.top;
  const ordered = [...rectangles].sort(
    (left, right) =>
      compareNumber(
        splitHorizontal ? centerOf(left.left, left.right) : centerOf(left.top, left.bottom),
        splitHorizontal ? centerOf(right.left, right.right) : centerOf(right.top, right.bottom),
      ) || compareText(left.id, right.id),
  );
  const middle = Math.floor(ordered.length / 2);
  return {
    bounds,
    left: buildFootprintIndex(ordered.slice(0, middle)),
    right: buildFootprintIndex(ordered.slice(middle)),
  };
}

function queryFootprintIndex(
  node: FootprintIndexNode,
  target: FootprintRectangle,
  targetIndex: number,
  sortedIds: ReadonlyMap<string, number>,
  overlaps: NativeBlueprintFootprintOverlap[],
): boolean {
  if (!rectanglesOverlap(node.bounds, target)) return false;
  if (node.rectangles !== undefined) {
    for (const candidate of node.rectangles) {
      if ((sortedIds.get(candidate.id) ?? -1) <= targetIndex) continue;
      if (!rectanglesOverlapWithPositiveArea(candidate, target)) continue;
      if (overlaps.length === maxNativeBlueprintFootprintOverlapWitnesses) return true;
      const [firstId, secondId] = canonicalPair(candidate.id, target.id);
      overlaps.push(Object.freeze({ firstId, secondId }));
    }
    return false;
  }
  return (
    (node.left !== undefined &&
      queryFootprintIndex(node.left, target, targetIndex, sortedIds, overlaps)) ||
    (node.right !== undefined &&
      queryFootprintIndex(node.right, target, targetIndex, sortedIds, overlaps))
  );
}

/** Finds bounded positive-area overlaps among explicitly placed known footprints. */
export function analyzeExplicitFootprintOverlaps(
  candidates: readonly NativeBlueprintLayoutCandidate[],
): NativeBlueprintFootprintOverlapAnalysis {
  const rectangles = candidates
    .map(explicitFootprintRectangle)
    .filter((rectangle): rectangle is FootprintRectangle => rectangle !== undefined);
  if (rectangles.length < 2)
    return Object.freeze({ overlaps: Object.freeze([]), truncated: false });

  rectangles.sort((left, right) => compareText(left.id, right.id));
  const sortedIds = new Map(rectangles.map(({ id }, index) => [id, index] as const));
  const index = buildFootprintIndex(rectangles);
  const overlaps: NativeBlueprintFootprintOverlap[] = [];
  let truncated = false;
  for (const [targetIndex, rectangle] of rectangles.entries()) {
    if (queryFootprintIndex(index, rectangle, targetIndex, sortedIds, overlaps)) {
      truncated = true;
      break;
    }
  }
  overlaps.sort(
    (left, right) =>
      compareText(left.firstId, right.firstId) || compareText(left.secondId, right.secondId),
  );
  return Object.freeze({ overlaps: Object.freeze(overlaps), truncated });
}

function coveredTiles(
  position: { readonly x: number; readonly y: number },
  footprint: Footprint | undefined,
): readonly string[] {
  if (footprint === undefined) return [`${Math.floor(position.x)},${Math.floor(position.y)}`];
  const left = position.x - footprint.width / 2;
  const right = position.x + footprint.width / 2;
  const top = position.y - footprint.height / 2;
  const bottom = position.y + footprint.height / 2;
  const firstX = Math.floor(left);
  const endX = Math.ceil(right);
  const firstY = Math.floor(top);
  const endY = Math.ceil(bottom);
  const result: string[] = [];
  for (let x = firstX; x < endX; x += 1) {
    for (let y = firstY; y < endY; y += 1) result.push(`${x},${y}`);
  }
  return result;
}

function samePosition(
  left: { readonly x: number; readonly y: number; readonly direction?: number },
  right: { readonly x: number; readonly y: number; readonly direction?: number },
): boolean {
  return (
    left.x === right.x && left.y === right.y && (left.direction ?? 4) === (right.direction ?? 4)
  );
}

/** Places known standard devices on a compact grid and keeps all explicit coordinates exact. */
export function placeNativeBlueprintEntities(
  candidates: readonly NativeBlueprintLayoutCandidate[],
): ReadonlyMap<string, NativeBlueprintPosition> {
  const ids = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.id.length === 0 || ids.has(candidate.id)) {
      throw new TypeError('Native blueprint layout candidates require unique non-empty IDs.');
    }
    ids.add(candidate.id);
  }

  const occupied = new Set<string>();
  const largeOccupied: TileRectangle[] = [];
  const result = new Map<string, NativeBlueprintPosition>();
  const reserve = (
    position: { readonly x: number; readonly y: number },
    footprint: Footprint | undefined,
  ) => {
    for (const tile of coveredTiles(position, footprint)) occupied.add(tile);
  };

  for (const candidate of candidates) {
    if (candidate.placement === undefined) continue;
    const position = {
      x: candidate.placement.x,
      y: candidate.placement.y,
      direction: candidate.placement.direction ?? 4,
    };
    result.set(candidate.id, position);
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      throw new TypeError('Native blueprint layout positions must be finite.');
    }
    const footprint = candidateFootprint(candidate, position.direction);
    if (footprint === undefined) {
      reserve(position, undefined);
    } else {
      const rectangle = tileRectangle(position, footprint);
      if (rectangle === undefined) {
        reserve(position, undefined);
      } else if (!canReserveInline(rectangle)) {
        largeOccupied.push(rectangle);
      } else {
        reserve(position, footprint);
      }
    }
  }

  for (const [index, candidate] of candidates.entries()) {
    if (result.has(candidate.id) || knownFootprint(candidate.prototypeName) !== undefined) continue;
    const position = candidate.legacyPosition ?? { x: index * 2 + 0.5, y: 0.5 };
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      throw new TypeError('Native blueprint layout positions must be finite.');
    }
    result.set(candidate.id, { x: position.x, y: position.y, direction: 4 });
    reserve(position, undefined);
  }

  const automaticFootprints = candidates
    .filter((candidate) => candidate.placement === undefined)
    .map(({ prototypeName }) => knownFootprint(prototypeName))
    .filter((footprint): footprint is Footprint => footprint !== undefined);
  const automaticArea = automaticFootprints.reduce(
    (area, footprint) => area + footprint.width * footprint.height,
    0,
  );
  const widestAutomaticFootprint = automaticFootprints.reduce(
    (width, footprint) => Math.max(width, footprint.width),
    1,
  );
  const rowStep = 2;
  const gridWidth = Math.max(
    widestAutomaticFootprint,
    Math.ceil(Math.sqrt(rowStep * automaticArea)),
  );

  let column = 0;
  let row = 0;
  for (const candidate of candidates) {
    if (result.has(candidate.id)) continue;
    const footprint = knownFootprint(candidate.prototypeName);
    if (footprint === undefined) continue;
    for (;;) {
      if (column + footprint.width > gridWidth) {
        column = 0;
        row += 1;
        continue;
      }
      const position = {
        x: column + footprint.width / 2,
        y: row * rowStep + 0.5,
      };
      const tiles = coveredTiles(position, footprint);
      const candidateRectangle = tileRectangle(position, footprint);
      const largeCollision =
        candidateRectangle === undefined
          ? undefined
          : largeOccupied.find((rectangle) => rectanglesOverlap(candidateRectangle, rectangle));
      if (largeCollision !== undefined) {
        if (
          largeCollision.left < footprint.width &&
          gridWidth - largeCollision.right < footprint.width
        ) {
          row = Math.max(row + 1, Math.ceil(largeCollision.bottom / rowStep));
          column = 0;
        } else {
          column = Math.max(column + 1, Math.ceil(largeCollision.right));
        }
        continue;
      }
      if (tiles.some((tile) => occupied.has(tile))) {
        column += 1;
        continue;
      }
      result.set(candidate.id, { ...position, direction: 4 });
      for (const tile of tiles) occupied.add(tile);
      column += footprint.width;
      break;
    }
  }

  for (const candidate of candidates) {
    const position = result.get(candidate.id);
    if (position === undefined) throw new TypeError('Native blueprint layout omitted an Entity.');
    if (candidate.placement !== undefined && !samePosition(position, candidate.placement)) {
      throw new TypeError('Explicit native blueprint placements must be retained exactly.');
    }
  }
  return result;
}
