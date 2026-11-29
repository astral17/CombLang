import type { EntityProfileRef } from './entity.js';

export interface CircuitWireGeometryEndpoint {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
}

export interface CircuitWireReachEndpoint extends CircuitWireGeometryEndpoint {
  readonly circuitWireMaxDistance?: number;
  readonly quality?: 'normal' | 'non-normal' | 'unresolved';
  readonly supported?: boolean;
  /** Provider-authorized footprint dimensions plus the placed cardinal direction. */
  readonly reachFootprint?: {
    readonly width: number;
    readonly height: number;
    readonly direction: number;
  };
}

export const centerCircuitWireReachModel = 'center-distance-min-endpoint-v1' as const;
export const footprintCircuitWireReachModel =
  'oriented-footprint-euclidean-gap-min-endpoint-v1' as const;

export type CircuitWireReachModel =
  typeof centerCircuitWireReachModel | typeof footprintCircuitWireReachModel;

export type CircuitWireReachAssessment =
  | {
      readonly status: 'within-model-reach';
      readonly model: CircuitWireReachModel;
      readonly distance: number;
      readonly limit: number;
    }
  | {
      readonly status: 'beyond-model-reach';
      readonly model: CircuitWireReachModel;
      readonly distance: number;
      readonly limit: number;
    }
  | {
      readonly status: 'unknown';
      readonly model: CircuitWireReachModel;
      readonly reason:
        'unsupported-endpoint' | 'quality-unknown' | 'quality-unsupported' | 'reach-unknown';
    };

function orientedReachFootprintPair(
  left: CircuitWireReachEndpoint,
  right: CircuitWireReachEndpoint,
): readonly [Footprint, Footprint] | undefined {
  if (
    left.supported !== true ||
    right.supported !== true ||
    left.quality !== 'normal' ||
    right.quality !== 'normal' ||
    left.reachFootprint === undefined ||
    right.reachFootprint === undefined
  ) {
    return undefined;
  }
  const orientReachFootprint = (
    footprint: NonNullable<CircuitWireReachEndpoint['reachFootprint']>,
  ): Footprint | undefined => {
    if (
      !Number.isSafeInteger(footprint.width) ||
      footprint.width < 1 ||
      !Number.isSafeInteger(footprint.height) ||
      footprint.height < 1
    ) {
      return undefined;
    }
    if (footprint.direction === 0 || footprint.direction === 8) {
      return { width: footprint.width, height: footprint.height };
    }
    if (footprint.direction === 4 || footprint.direction === 12) {
      return { width: footprint.height, height: footprint.width };
    }
    return undefined;
  };
  const leftFootprint = orientReachFootprint(left.reachFootprint);
  const rightFootprint = orientReachFootprint(right.reachFootprint);
  return leftFootprint === undefined || rightFootprint === undefined
    ? undefined
    : [leftFootprint, rightFootprint];
}

/** Uses the bounded footprint estimate when both endpoint facts authorize it. */
export function assessCircuitWireReach(
  left: CircuitWireReachEndpoint,
  right: CircuitWireReachEndpoint,
): CircuitWireReachAssessment {
  const footprintPair = orientedReachFootprintPair(left, right);
  const model =
    footprintPair === undefined ? centerCircuitWireReachModel : footprintCircuitWireReachModel;
  if (left.supported !== true || right.supported !== true) {
    return { status: 'unknown', model, reason: 'unsupported-endpoint' };
  }
  if (
    left.quality === undefined ||
    right.quality === undefined ||
    left.quality === 'unresolved' ||
    right.quality === 'unresolved'
  ) {
    return { status: 'unknown', model, reason: 'quality-unknown' };
  }
  if (left.quality !== 'normal' || right.quality !== 'normal') {
    return { status: 'unknown', model, reason: 'quality-unsupported' };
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
    return { status: 'unknown', model, reason: 'reach-unknown' };
  }
  const dx = left.position.x - right.position.x;
  const dy = left.position.y - right.position.y;
  const distance =
    footprintPair === undefined
      ? Math.hypot(dx, dy)
      : Math.hypot(
          Math.max(0, Math.abs(dx) - (footprintPair[0].width + footprintPair[1].width) / 2),
          Math.max(0, Math.abs(dy) - (footprintPair[0].height + footprintPair[1].height) / 2),
        );
  if (!Number.isFinite(distance)) return { status: 'unknown', model, reason: 'reach-unknown' };
  const limit = Math.min(leftLimit, rightLimit);
  return distance <= limit
    ? { status: 'within-model-reach', model, distance, limit }
    : { status: 'beyond-model-reach', model, distance, limit };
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

export interface NativeBlueprintReachPlacementEndpoint {
  readonly layoutId: string;
  readonly reach: CircuitWireReachEndpoint;
}

export interface NativeBlueprintReachPlacementNetwork {
  readonly id: string;
  readonly endpoints: readonly NativeBlueprintReachPlacementEndpoint[];
  readonly mandatoryEdges?: readonly MandatoryCircuitWireGeometryEdge[];
}

export interface NativeBlueprintReachPlacementResult {
  readonly positions: ReadonlyMap<string, NativeBlueprintPosition>;
  readonly movedLayoutIds: readonly string[];
  readonly candidateProbes: number;
  /** Candidate records considered by bounded occupancy scans. */
  readonly occupancyChecks: number;
  /** Complete modeled Network analyses performed by the search. */
  readonly networkScoresEvaluated: number;
  /** Conservative work units charged for scans, position copies, and reach scoring. */
  readonly workUnits: number;
  readonly modeledOverreachEdgesBefore: number;
  readonly modeledOverreachEdgesAfter: number;
  readonly probeBudgetExceeded: boolean;
  readonly workBudgetExceeded: boolean;
}

export interface NativeBlueprintReachPlacementOptions {
  readonly maxCandidateProbes?: number;
  readonly maxWorkUnits?: number;
  /** Layout IDs that belong to physical entities referenced by copper wires. */
  readonly protectedLayoutIds?: ReadonlySet<string>;
}

export const maxNativeBlueprintReachPlacementProbes = 4096;
export const maxNativeBlueprintReachPlacementWorkUnits = 250_000;

const maxReachPlacementNetworkEndpoints = 64;
const reachPlacementNeighborOffsets = [
  { x: 0, y: -1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: 1, y: 1 },
] as const;

function hasKnownPlacementReach(endpoint: CircuitWireReachEndpoint): boolean {
  return (
    endpoint.supported === true &&
    endpoint.quality === 'normal' &&
    endpoint.circuitWireMaxDistance !== undefined &&
    Number.isFinite(endpoint.circuitWireMaxDistance) &&
    endpoint.circuitWireMaxDistance >= 0
  );
}

function overreachEdgeKeys(
  network: NativeBlueprintReachPlacementNetwork,
  positions: ReadonlyMap<string, NativeBlueprintPosition>,
  override?: { readonly layoutId: string; readonly position: NativeBlueprintPosition },
): ReadonlySet<string> {
  const endpoints = network.endpoints.map(({ layoutId, reach }) => {
    const position = override?.layoutId === layoutId ? override.position : positions.get(layoutId);
    if (position === undefined) {
      throw new TypeError(`Reach placement omitted layout position ${layoutId}.`);
    }
    return { ...reach, position };
  });
  const analysis = analyzeCircuitWireReachability(endpoints, network.mandatoryEdges);
  const selectedEdges =
    analysis.status === 'reachable-within-model' ? analysis.edges : analysis.exportedEdges;
  const endpointById = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint] as const));
  const overreach = new Set<string>();
  for (const edge of selectedEdges) {
    const left = endpointById.get(edge.from)!;
    const right = endpointById.get(edge.to)!;
    if (assessCircuitWireReach(left, right).status === 'beyond-model-reach') {
      overreach.add(JSON.stringify(canonicalPair(edge.from, edge.to)));
    }
  }
  return overreach;
}

function reachPlacementScoreWork(network: NativeBlueprintReachPlacementNetwork): number {
  const endpoints = network.endpoints.length;
  const mandatoryEdges = network.mandatoryEdges?.length ?? 0;
  const sortedItems = endpoints + mandatoryEdges;
  const sortWork = sortedItems < 2 ? sortedItems : sortedItems * Math.ceil(Math.log2(sortedItems));
  return 4 * endpoints * endpoints + 8 * endpoints + 4 * mandatoryEdges + 4 * sortWork;
}

function introducesOverreachEdge(before: ReadonlySet<string>, after: ReadonlySet<string>): boolean {
  for (const edge of after) if (!before.has(edge)) return true;
  return false;
}

function occupiedPlacementRectangle(
  candidate: NativeBlueprintLayoutCandidate,
  position: NativeBlueprintPosition,
): TileRectangle | undefined {
  const footprint = candidateFootprint(candidate, position.direction);
  if (footprint !== undefined) return tileRectangle(position, footprint);
  const left = Math.floor(position.x);
  const top = Math.floor(position.y);
  return Number.isFinite(left) && Number.isFinite(top)
    ? { left, right: left + 1, top, bottom: top + 1 }
    : undefined;
}

function checkUnoccupiedReachPlacement(
  movedCandidate: NativeBlueprintLayoutCandidate,
  target: NativeBlueprintPosition,
  candidates: readonly NativeBlueprintLayoutCandidate[],
  positions: ReadonlyMap<string, NativeBlueprintPosition>,
): { readonly free: boolean; readonly checks: number } {
  const targetRectangle = occupiedPlacementRectangle(movedCandidate, target);
  if (targetRectangle === undefined) return { free: false, checks: 0 };
  let checks = 0;
  for (const candidate of candidates) {
    if (candidate.id === movedCandidate.id) continue;
    checks += 1;
    const position = positions.get(candidate.id);
    if (position === undefined) continue;
    const rectangle = occupiedPlacementRectangle(candidate, position);
    if (rectangle !== undefined && rectanglesOverlap(targetRectangle, rectangle)) {
      return { free: false, checks };
    }
  }
  return { free: true, checks };
}

/**
 * Tries a bounded set of neighboring positions for automatic devices. A move
 * is accepted only when it adds no selected overreach edge to any affected
 * Network and the aggregate count strictly decreases.
 */
export function improveNativeBlueprintReachPlacements(
  candidates: readonly NativeBlueprintLayoutCandidate[],
  initialPositions: ReadonlyMap<string, NativeBlueprintPosition>,
  inputNetworks: readonly NativeBlueprintReachPlacementNetwork[],
  options: NativeBlueprintReachPlacementOptions = {},
): NativeBlueprintReachPlacementResult {
  const maxCandidateProbes = options.maxCandidateProbes ?? maxNativeBlueprintReachPlacementProbes;
  const maxWorkUnits = options.maxWorkUnits ?? maxNativeBlueprintReachPlacementWorkUnits;
  const protectedLayoutIds = options.protectedLayoutIds ?? new Set<string>();
  if (
    !Number.isSafeInteger(maxCandidateProbes) ||
    maxCandidateProbes < 1 ||
    maxCandidateProbes > maxNativeBlueprintReachPlacementProbes
  ) {
    throw new RangeError(
      `Reach placement probe budget must be between 1 and ${maxNativeBlueprintReachPlacementProbes}.`,
    );
  }
  if (
    !Number.isSafeInteger(maxWorkUnits) ||
    maxWorkUnits < 1 ||
    maxWorkUnits > maxNativeBlueprintReachPlacementWorkUnits
  ) {
    throw new RangeError(
      `Reach placement work budget must be between 1 and ${maxNativeBlueprintReachPlacementWorkUnits}.`,
    );
  }

  let workUnits = 0;
  let occupancyChecks = 0;
  let networkScoresEvaluated = 0;
  let candidateProbes = 0;
  let probeBudgetExceeded = false;
  let workBudgetExceeded = false;
  const movedLayoutIds: string[] = [];
  const finish = (
    positions: ReadonlyMap<string, NativeBlueprintPosition>,
    modeledOverreachEdgesBefore = 0,
    modeledOverreachEdgesAfter = modeledOverreachEdgesBefore,
  ): NativeBlueprintReachPlacementResult =>
    Object.freeze({
      positions,
      movedLayoutIds: Object.freeze(movedLayoutIds),
      candidateProbes,
      occupancyChecks,
      networkScoresEvaluated,
      workUnits,
      modeledOverreachEdgesBefore,
      modeledOverreachEdgesAfter,
      probeBudgetExceeded,
      workBudgetExceeded,
    });
  const charge = (units: number): boolean => {
    if (!Number.isSafeInteger(units) || units < 0 || units > maxWorkUnits - workUnits) {
      workBudgetExceeded = true;
      return false;
    }
    workUnits += units;
    return true;
  };
  const sortWork = (count: number): number =>
    count < 2 ? count : count * Math.ceil(Math.log2(count));

  const candidatesById = new Map<string, NativeBlueprintLayoutCandidate>();
  for (const candidate of candidates) {
    if (!charge(1)) return finish(initialPositions);
    if (candidate.id.length === 0 || candidatesById.has(candidate.id)) {
      throw new TypeError('Native blueprint layout candidates require unique non-empty IDs.');
    }
    candidatesById.set(candidate.id, candidate);
  }
  if (!charge(sortWork(candidates.length) + sortWork(inputNetworks.length))) {
    return finish(initialPositions);
  }
  const networks = [...inputNetworks].sort((left, right) => compareText(left.id, right.id));
  const networkIds = new Set<string>();
  for (const { id } of networks) {
    if (!charge(1)) return finish(initialPositions);
    if (networkIds.has(id)) throw new TypeError('Reach placement Networks require unique IDs.');
    networkIds.add(id);
  }

  const movableCandidates: NativeBlueprintLayoutCandidate[] = [];
  for (const candidate of candidates) {
    if (!charge(1)) return finish(initialPositions);
    if (
      candidate.placement === undefined &&
      !protectedLayoutIds.has(candidate.id) &&
      initialPositions.has(candidate.id) &&
      candidateFootprint(candidate, initialPositions.get(candidate.id)?.direction) !== undefined
    ) {
      movableCandidates.push(candidate);
    }
  }
  movableCandidates.sort((left, right) => compareText(left.id, right.id));
  if (movableCandidates.length === 0) return finish(initialPositions);

  const networkIndexesByLayoutId = new Map<string, number[]>();
  const scoreableNetworkIndexes = new Set<number>();
  for (const [networkIndex, network] of networks.entries()) {
    let scoreable = network.endpoints.length <= maxReachPlacementNetworkEndpoints;
    const layoutIdsInNetwork = new Set<string>();
    if (!charge(1)) return finish(initialPositions);
    for (const { layoutId, reach } of network.endpoints) {
      if (!charge(1)) return finish(initialPositions);
      if (!layoutIdsInNetwork.has(layoutId)) {
        layoutIdsInNetwork.add(layoutId);
        const indexes = networkIndexesByLayoutId.get(layoutId) ?? [];
        indexes.push(networkIndex);
        networkIndexesByLayoutId.set(layoutId, indexes);
      }
      if (
        !candidatesById.has(layoutId) ||
        !initialPositions.has(layoutId) ||
        !hasKnownPlacementReach(reach)
      ) {
        scoreable = false;
      }
    }
    if (scoreable) scoreableNetworkIndexes.add(networkIndex);
  }

  const relevantNetworkIndexes = new Set<number>();
  for (const candidate of movableCandidates) {
    if (!charge(1)) return finish(initialPositions);
    for (const networkIndex of networkIndexesByLayoutId.get(candidate.id) ?? []) {
      if (!charge(1)) return finish(initialPositions);
      relevantNetworkIndexes.add(networkIndex);
    }
  }
  if (relevantNetworkIndexes.size === 0) return finish(initialPositions);

  const baselineScores = new Map<number, ReadonlySet<string>>();
  let baselineWork = 0;
  for (const networkIndex of relevantNetworkIndexes) {
    if (!charge(1)) return finish(initialPositions);
    if (!scoreableNetworkIndexes.has(networkIndex)) continue;
    baselineWork += reachPlacementScoreWork(networks[networkIndex]!);
    if (baselineWork > maxWorkUnits - workUnits) {
      workBudgetExceeded = true;
      return finish(initialPositions);
    }
  }
  if (baselineWork === 0) return finish(initialPositions);
  workUnits += baselineWork;
  let modeledOverreachEdgesBefore = 0;
  for (const networkIndex of relevantNetworkIndexes) {
    if (!scoreableNetworkIndexes.has(networkIndex)) continue;
    const score = overreachEdgeKeys(networks[networkIndex]!, initialPositions);
    baselineScores.set(networkIndex, score);
    modeledOverreachEdgesBefore += score.size;
    networkScoresEvaluated += 1;
  }

  let modeledOverreachEdgesAfter = modeledOverreachEdgesBefore;
  if (modeledOverreachEdgesBefore === 0) {
    return finish(initialPositions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
  }

  const eligibleCandidates: NativeBlueprintLayoutCandidate[] = [];
  for (const candidate of movableCandidates) {
    if (!charge(1)) {
      return finish(initialPositions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
    }
    const affectedNetworks = networkIndexesByLayoutId.get(candidate.id) ?? [];
    let eligible = affectedNetworks.length > 0;
    let hasOverreach = false;
    for (const networkIndex of affectedNetworks) {
      if (!charge(1)) {
        return finish(initialPositions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
      }
      const score = baselineScores.get(networkIndex);
      if (score === undefined) eligible = false;
      else if (score.size > 0) hasOverreach = true;
    }
    if (eligible && hasOverreach) eligibleCandidates.push(candidate);
  }
  if (eligibleCandidates.length === 0) {
    return finish(initialPositions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
  }
  if (!charge(initialPositions.size)) {
    return finish(initialPositions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
  }
  const positions = new Map(initialPositions);

  for (const candidate of eligibleCandidates) {
    const affectedNetworks = networkIndexesByLayoutId.get(candidate.id) ?? [];
    if (!charge(1 + affectedNetworks.length)) break;
    const current = positions.get(candidate.id);
    if (current === undefined) continue;

    let bestPosition: NativeBlueprintPosition | undefined;
    let bestScores: ReadonlySet<string>[] | undefined;
    let bestTotal = modeledOverreachEdgesAfter;
    for (const radius of [1, 2]) {
      for (const offset of reachPlacementNeighborOffsets) {
        if (candidateProbes >= maxCandidateProbes) {
          probeBudgetExceeded = true;
          break;
        }
        const target = {
          x: current.x + offset.x * radius,
          y: current.y + offset.y * radius,
          direction: current.direction,
        };
        const maxOccupancyChecks = Math.max(0, candidates.length - 1);
        if (maxOccupancyChecks > maxWorkUnits - workUnits) {
          workBudgetExceeded = true;
          break;
        }
        candidateProbes += 1;
        const occupancy = checkUnoccupiedReachPlacement(candidate, target, candidates, positions);
        occupancyChecks += occupancy.checks;
        workUnits += occupancy.checks;
        if (!occupancy.free) continue;

        const scoreWork = affectedNetworks.reduce(
          (total, index) => total + reachPlacementScoreWork(networks[index]!),
          0,
        );
        if (scoreWork > maxWorkUnits - workUnits) {
          workBudgetExceeded = true;
          break;
        }
        workUnits += scoreWork;
        const override = { layoutId: candidate.id, position: target };
        const afterScores = affectedNetworks.map((index) => {
          networkScoresEvaluated += 1;
          return overreachEdgeKeys(networks[index]!, positions, override);
        });
        if (
          afterScores.some((score, index) =>
            introducesOverreachEdge(baselineScores.get(affectedNetworks[index]!)!, score),
          )
        ) {
          continue;
        }
        const afterTotal =
          modeledOverreachEdgesAfter +
          afterScores.reduce(
            (delta, score, index) =>
              delta + score.size - baselineScores.get(affectedNetworks[index]!)!.size,
            0,
          );
        if (afterTotal < bestTotal) {
          bestPosition = target;
          bestScores = afterScores;
          bestTotal = afterTotal;
        }
      }
      if (probeBudgetExceeded) break;
    }

    if (bestPosition !== undefined && bestScores !== undefined) {
      positions.set(candidate.id, bestPosition);
      movedLayoutIds.push(candidate.id);
      modeledOverreachEdgesAfter = bestTotal;
      affectedNetworks.forEach((networkIndex, index) => {
        baselineScores.set(networkIndex, bestScores[index]!);
      });
    }
    if (probeBudgetExceeded || workBudgetExceeded) break;
  }

  return finish(positions, modeledOverreachEdgesBefore, modeledOverreachEdgesAfter);
}

export type CircuitWireRelayChainColor = 'red' | 'green';

export interface CircuitWireRelayCandidate {
  /** Stable prefix used to identify suggested relay instances. */
  readonly idPrefix: string;
  readonly prototypeName: string;
  /** Trusted, unrotated dimensions from the selected prototype profile. */
  readonly footprint: { readonly width: number; readonly height: number };
  readonly direction: number;
  readonly circuitWireMaxDistance?: number;
  /** Present only when the selected trusted profile authorizes footprint reach. */
  readonly reachFootprint?: { readonly width: number; readonly height: number };
  readonly quality?: CircuitWireReachEndpoint['quality'];
  readonly supported?: boolean;
}

export interface CircuitWireRelayChainInput {
  readonly edgeKind: 'automatic' | 'mandatory';
  readonly from: CircuitWireReachEndpoint;
  readonly to: CircuitWireReachEndpoint;
  readonly color: CircuitWireRelayChainColor;
  readonly relay: CircuitWireRelayCandidate;
  /** Must include both endpoints and every pinned or otherwise occupied device. */
  readonly occupiedPlacements: readonly NativeBlueprintLayoutCandidate[];
  /** Counts candidate, collision and reach probes; the hard ceiling is 4096. */
  readonly maxCandidateProbes?: number;
  /** The hard ceiling is 64 suggested relays. */
  readonly maxRelayCount?: number;
}

export interface CircuitWireRelayPlacementSuggestion {
  readonly id: string;
  readonly prototypeName: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly direction: number;
  /** Oriented dimensions at `direction`. */
  readonly footprint: Footprint;
}

export interface CircuitWireRelaySegment {
  readonly from: string;
  readonly to: string;
  readonly color: CircuitWireRelayChainColor;
}

export type CircuitWireRelayChainFailureReason =
  | 'explicit-bind-edge'
  | 'invalid-input'
  | 'occupancy-scan-budget-exceeded'
  | 'unknown-reach'
  | 'unsupported-route'
  | 'no-grid-aligned-route'
  | 'blocked-placement'
  | 'no-reachable-chain'
  | 'candidate-probe-budget-exceeded'
  | 'chain-length-exceeded';

export type CircuitWireRelayChainPlan =
  | {
      readonly status: 'suggested';
      readonly relayPlacements: readonly CircuitWireRelayPlacementSuggestion[];
      readonly segments: readonly CircuitWireRelaySegment[];
      readonly candidateProbes: number;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: CircuitWireRelayChainFailureReason;
      readonly candidateProbes: number;
      readonly unknownReachReason?: Extract<
        CircuitWireReachAssessment,
        { readonly status: 'unknown' }
      >['reason'];
    };

const defaultStraightRelayCandidateProbes = 512;
const maxStraightRelayCandidateProbes = 4096;
const maxStraightRelayOccupancyScan = 65536;
const defaultStraightRelayCount = 16;
const maxStraightRelayCount = 64;

/**
 * Suggests an internal straight relay chain for one automatic axial edge.
 * Reach is only the caller-supplied model. This does not alter any wire tree.
 */
export function planStraightCircuitWireRelayChain(
  input: CircuitWireRelayChainInput,
): CircuitWireRelayChainPlan {
  let candidateProbes = 0;
  let probeBudget = 0;
  const unavailable = (
    reason: CircuitWireRelayChainFailureReason,
    unknownReachReason?: Extract<
      CircuitWireReachAssessment,
      { readonly status: 'unknown' }
    >['reason'],
  ): CircuitWireRelayChainPlan =>
    Object.freeze({
      status: 'unavailable' as const,
      reason,
      candidateProbes,
      ...(unknownReachReason === undefined ? {} : { unknownReachReason }),
    });
  const consumeProbe = (): boolean => {
    if (candidateProbes >= probeBudget) return false;
    candidateProbes += 1;
    return true;
  };

  if (input === null || typeof input !== 'object') return unavailable('invalid-input');
  if (input.edgeKind === 'mandatory') return unavailable('explicit-bind-edge');
  if (
    input.edgeKind !== 'automatic' ||
    (input.color !== 'red' && input.color !== 'green') ||
    input.from === null ||
    typeof input.from !== 'object' ||
    input.to === null ||
    typeof input.to !== 'object' ||
    typeof input.from.id !== 'string' ||
    input.from.id.length === 0 ||
    typeof input.to.id !== 'string' ||
    input.to.id.length === 0 ||
    input.from.id === input.to.id ||
    input.from.position === null ||
    typeof input.from.position !== 'object' ||
    input.to.position === null ||
    typeof input.to.position !== 'object' ||
    !Number.isFinite(input.from.position.x) ||
    !Number.isFinite(input.from.position.y) ||
    !Number.isFinite(input.to.position.x) ||
    !Number.isFinite(input.to.position.y)
  ) {
    return unavailable('invalid-input');
  }

  probeBudget = input.maxCandidateProbes ?? defaultStraightRelayCandidateProbes;
  const maxRelayCount = input.maxRelayCount ?? defaultStraightRelayCount;
  if (
    !Number.isSafeInteger(probeBudget) ||
    probeBudget < 1 ||
    probeBudget > maxStraightRelayCandidateProbes ||
    !Number.isSafeInteger(maxRelayCount) ||
    maxRelayCount < 0 ||
    maxRelayCount > maxStraightRelayCount
  ) {
    return unavailable('invalid-input');
  }

  const directAssessment = assessCircuitWireReach(input.from, input.to);
  if (directAssessment.status === 'unknown') {
    return unavailable('unknown-reach', directAssessment.reason);
  }
  const directSegment = Object.freeze({
    from: input.from.id,
    to: input.to.id,
    color: input.color,
  });
  if (directAssessment.status === 'within-model-reach') {
    return Object.freeze({
      status: 'suggested',
      relayPlacements: Object.freeze([]),
      segments: Object.freeze([directSegment]),
      candidateProbes,
    });
  }

  const deltaX = input.to.position.x - input.from.position.x;
  const deltaY = input.to.position.y - input.from.position.y;
  const horizontal = deltaY === 0 && deltaX !== 0;
  const vertical = deltaX === 0 && deltaY !== 0;
  if (!horizontal && !vertical) return unavailable('unsupported-route');
  const relay = input.relay;
  if (
    relay === null ||
    typeof relay !== 'object' ||
    typeof relay.idPrefix !== 'string' ||
    relay.idPrefix.length === 0 ||
    typeof relay.prototypeName !== 'string' ||
    relay.prototypeName.length === 0 ||
    relay.footprint === null ||
    typeof relay.footprint !== 'object'
  ) {
    return unavailable('invalid-input');
  }
  const relayFootprint = profiledFootprint(relay.footprint, relay.direction);
  if (relayFootprint === undefined) return unavailable('invalid-input');
  const relayReachAtOrigin: CircuitWireReachEndpoint = {
    id: relay.idPrefix,
    position: input.from.position,
    ...(relay.circuitWireMaxDistance === undefined
      ? {}
      : { circuitWireMaxDistance: relay.circuitWireMaxDistance }),
    ...(relay.quality === undefined ? {} : { quality: relay.quality }),
    ...(relay.supported === undefined ? {} : { supported: relay.supported }),
    ...(relay.reachFootprint === undefined
      ? {}
      : {
          reachFootprint: {
            ...relay.reachFootprint,
            direction: relay.direction,
          },
        }),
  };
  const relayReachAssessment = assessCircuitWireReach(relayReachAtOrigin, relayReachAtOrigin);
  if (relayReachAssessment.status === 'unknown') {
    return unavailable('unknown-reach', relayReachAssessment.reason);
  }

  if (!Array.isArray(input.occupiedPlacements)) return unavailable('invalid-input');
  if (input.occupiedPlacements.length > maxStraightRelayOccupancyScan) {
    return unavailable('occupancy-scan-budget-exceeded');
  }

  const xOffset = relayFootprint.width % 2 === 0 ? 0 : 0.5;
  const yOffset = relayFootprint.height % 2 === 0 ? 0 : 0.5;
  const start = horizontal ? input.from.position.x : input.from.position.y;
  const finish = horizontal ? input.to.position.x : input.to.position.y;
  const gridOffset = horizontal ? xOffset : yOffset;
  const fixedCoordinate = horizontal ? input.from.position.y : input.from.position.x;
  const fixedGridOffset = horizontal ? yOffset : xOffset;
  if (!Number.isSafeInteger(fixedCoordinate - fixedGridOffset)) {
    return unavailable('no-grid-aligned-route');
  }
  const minimum = Math.min(start, finish);
  const maximum = Math.max(start, finish);
  const firstGridIndex = Math.floor(minimum - gridOffset) + 1;
  const lastGridIndex = Math.ceil(maximum - gridOffset) - 1;
  if (!Number.isSafeInteger(firstGridIndex) || !Number.isSafeInteger(lastGridIndex)) {
    return unavailable('invalid-input');
  }
  const gridPositionCount = Math.max(0, lastGridIndex - firstGridIndex + 1);
  if (gridPositionCount === 0) return unavailable('no-grid-aligned-route');
  if (!Number.isSafeInteger(gridPositionCount) || gridPositionCount > probeBudget) {
    return unavailable('candidate-probe-budget-exceeded');
  }

  const firstCoordinate = gridOffset + firstGridIndex;
  const lastCoordinate = gridOffset + lastGridIndex;
  const firstPosition = horizontal
    ? { x: firstCoordinate, y: fixedCoordinate }
    : { x: fixedCoordinate, y: firstCoordinate };
  const lastPosition = horizontal
    ? { x: lastCoordinate, y: fixedCoordinate }
    : { x: fixedCoordinate, y: lastCoordinate };
  const firstRectangle = tileRectangle(firstPosition, relayFootprint);
  const lastRectangle = tileRectangle(lastPosition, relayFootprint);
  if (firstRectangle === undefined || lastRectangle === undefined) {
    return unavailable('invalid-input');
  }
  const corridor: TileRectangle = {
    left: Math.min(firstRectangle.left, lastRectangle.left),
    right: Math.max(firstRectangle.right, lastRectangle.right),
    top: Math.min(firstRectangle.top, lastRectangle.top),
    bottom: Math.max(firstRectangle.bottom, lastRectangle.bottom),
  };
  if (!Object.values(corridor).every(Number.isSafeInteger)) return unavailable('invalid-input');

  const occupiedIds = new Set<string>();
  const occupiedById = new Map<string, NativeBlueprintLayoutCandidate>();
  const occupiedRectangles: TileRectangle[] = [];
  let hasUnknownFootprintObstacle = false;
  for (const occupied of input.occupiedPlacements) {
    if (
      occupied === null ||
      typeof occupied !== 'object' ||
      typeof occupied.id !== 'string' ||
      occupied.id.length === 0 ||
      occupiedIds.has(occupied.id) ||
      typeof occupied.prototypeName !== 'string' ||
      occupied.placement === undefined ||
      occupied.placement === null ||
      typeof occupied.placement !== 'object' ||
      !Number.isFinite(occupied.placement.x) ||
      !Number.isFinite(occupied.placement.y) ||
      (occupied.placement.direction !== undefined &&
        (!Number.isInteger(occupied.placement.direction) ||
          ![0, 4, 8, 12].includes(occupied.placement.direction))) ||
      (occupied.profiledFootprint !== undefined &&
        (occupied.profiledFootprint === null ||
          typeof occupied.profiledFootprint !== 'object' ||
          !Number.isSafeInteger(occupied.profiledFootprint.width) ||
          !Number.isSafeInteger(occupied.profiledFootprint.height) ||
          occupied.profiledFootprint.width < 1 ||
          occupied.profiledFootprint.height < 1))
    ) {
      return unavailable('invalid-input');
    }
    occupiedIds.add(occupied.id);
    occupiedById.set(occupied.id, occupied);
    const footprint = candidateFootprint(occupied);
    if (footprint === undefined) {
      // An unknown footprint could extend into any part of the corridor.
      hasUnknownFootprintObstacle = true;
      continue;
    }
    const rectangle = tileRectangle(occupied.placement, footprint);
    if (rectangle === undefined) return unavailable('invalid-input');
    if (rectanglesOverlap(corridor, rectangle)) occupiedRectangles.push(rectangle);
  }
  const fromPlacement = occupiedById.get(input.from.id)?.placement;
  const toPlacement = occupiedById.get(input.to.id)?.placement;
  if (
    fromPlacement === undefined ||
    toPlacement === undefined ||
    fromPlacement.x !== input.from.position.x ||
    fromPlacement.y !== input.from.position.y ||
    toPlacement.x !== input.to.position.x ||
    toPlacement.y !== input.to.position.y
  ) {
    return unavailable('invalid-input');
  }

  const relayRectangleWidth = relayFootprint.width;
  const relayRectangleHeight = relayFootprint.height;
  const relayCandidates: {
    readonly position: { readonly x: number; readonly y: number };
    readonly endpoint: CircuitWireReachEndpoint;
    readonly rectangle: TileRectangle;
  }[] = [];
  let blockedCandidateCount = 0;
  for (let offset = 0; offset < gridPositionCount; offset += 1) {
    if (!consumeProbe()) return unavailable('candidate-probe-budget-exceeded');
    const gridIndex = finish > start ? firstGridIndex + offset : lastGridIndex - offset;
    const coordinate = gridOffset + gridIndex;
    const position = horizontal
      ? { x: coordinate, y: fixedCoordinate }
      : { x: fixedCoordinate, y: coordinate };
    const rectangle = tileRectangle(position, relayFootprint);
    if (rectangle === undefined) return unavailable('invalid-input');
    let blocked = hasUnknownFootprintObstacle;
    if (!blocked) {
      for (const occupiedRectangle of occupiedRectangles) {
        if (!consumeProbe()) return unavailable('candidate-probe-budget-exceeded');
        if (rectanglesOverlap(rectangle, occupiedRectangle)) {
          blocked = true;
          break;
        }
      }
    }
    if (blocked) {
      blockedCandidateCount += 1;
      continue;
    }
    const index = relayCandidates.length + 1;
    const endpoint: CircuitWireReachEndpoint = {
      id: `${relay.idPrefix}:candidate:${index}`,
      position,
      ...(relay.circuitWireMaxDistance === undefined
        ? {}
        : { circuitWireMaxDistance: relay.circuitWireMaxDistance }),
      ...(relay.quality === undefined ? {} : { quality: relay.quality }),
      ...(relay.supported === undefined ? {} : { supported: relay.supported }),
      ...(relay.reachFootprint === undefined
        ? {}
        : {
            reachFootprint: {
              ...relay.reachFootprint,
              direction: relay.direction,
            },
          }),
    };
    relayCandidates.push({ position, endpoint, rectangle });
  }
  if (relayCandidates.length === 0) {
    return unavailable(blockedCandidateCount > 0 ? 'blocked-placement' : 'no-grid-aligned-route');
  }

  type RouteNode =
    | { readonly kind: 'endpoint'; readonly endpoint: CircuitWireReachEndpoint }
    | {
        readonly kind: 'relay';
        readonly endpoint: CircuitWireReachEndpoint;
        readonly position: { readonly x: number; readonly y: number };
        readonly rectangle: TileRectangle;
      };
  const nodes: RouteNode[] = [
    { kind: 'endpoint', endpoint: input.from },
    ...relayCandidates.map(({ endpoint, position, rectangle }) => ({
      kind: 'relay' as const,
      endpoint,
      position,
      rectangle,
    })),
    { kind: 'endpoint', endpoint: input.to },
  ];
  const bestRelayCounts: (number | undefined)[] = Array(nodes.length).fill(undefined);
  const previousNodeIndices: number[] = Array(nodes.length).fill(-1);
  bestRelayCounts[0] = 0;
  const relaySpanOnRoute = horizontal ? relayRectangleWidth : relayRectangleHeight;
  for (let targetIndex = 1; targetIndex < nodes.length; targetIndex += 1) {
    const target = nodes[targetIndex]!;
    for (let sourceIndex = 0; sourceIndex < targetIndex; sourceIndex += 1) {
      const sourceRelayCount = bestRelayCounts[sourceIndex];
      if (sourceRelayCount === undefined) continue;
      if (!consumeProbe()) return unavailable('candidate-probe-budget-exceeded');
      const source = nodes[sourceIndex]!;
      if (source.kind === 'relay' && target.kind === 'relay') {
        const delta = Math.abs(
          (horizontal ? target.position.x : target.position.y) -
            (horizontal ? source.position.x : source.position.y),
        );
        if (delta < relaySpanOnRoute) continue;
      }
      const assessment = assessCircuitWireReach(source.endpoint, target.endpoint);
      if (assessment.status === 'unknown') {
        return unavailable('unknown-reach', assessment.reason);
      }
      if (assessment.status !== 'within-model-reach') continue;
      const nextCount = sourceRelayCount + (target.kind === 'relay' ? 1 : 0);
      if (bestRelayCounts[targetIndex] === undefined || nextCount < bestRelayCounts[targetIndex]!) {
        bestRelayCounts[targetIndex] = nextCount;
        previousNodeIndices[targetIndex] = sourceIndex;
      }
    }
  }

  const finalNodeIndex = nodes.length - 1;
  const finalRelayCount = bestRelayCounts[finalNodeIndex];
  if (finalRelayCount === undefined) return unavailable('no-reachable-chain');
  if (finalRelayCount > maxRelayCount) return unavailable('chain-length-exceeded');
  const selectedRelayIndices: number[] = [];
  let previousNodeIndex = previousNodeIndices[finalNodeIndex]!;
  while (previousNodeIndex > 0) {
    selectedRelayIndices.push(previousNodeIndex - 1);
    previousNodeIndex = previousNodeIndices[previousNodeIndex]!;
  }
  selectedRelayIndices.reverse();

  const relayPlacements = selectedRelayIndices.map((relayCandidateIndex, index) => {
    const candidate = relayCandidates[relayCandidateIndex]!;
    return Object.freeze({
      id: `${relay.idPrefix}:${index + 1}`,
      prototypeName: relay.prototypeName,
      position: Object.freeze({ ...candidate.position }),
      direction: relay.direction,
      footprint: Object.freeze({ ...relayFootprint }),
    });
  });
  const resultIds = new Set([input.from.id, input.to.id, ...occupiedIds]);
  for (const placement of relayPlacements) {
    if (resultIds.has(placement.id)) return unavailable('invalid-input');
    resultIds.add(placement.id);
  }

  const routeEndpoints: CircuitWireReachEndpoint[] = [
    input.from,
    ...relayPlacements.map((placement) => ({
      id: placement.id,
      position: placement.position,
      ...(relay.circuitWireMaxDistance === undefined
        ? {}
        : { circuitWireMaxDistance: relay.circuitWireMaxDistance }),
      ...(relay.quality === undefined ? {} : { quality: relay.quality }),
      ...(relay.supported === undefined ? {} : { supported: relay.supported }),
      ...(relay.reachFootprint === undefined
        ? {}
        : {
            reachFootprint: {
              ...relay.reachFootprint,
              direction: placement.direction,
            },
          }),
    })),
    input.to,
  ];
  const segments: CircuitWireRelaySegment[] = [];
  for (let index = 1; index < routeEndpoints.length; index += 1) {
    if (!consumeProbe()) return unavailable('candidate-probe-budget-exceeded');
    const from = routeEndpoints[index - 1]!;
    const to = routeEndpoints[index]!;
    const assessment = assessCircuitWireReach(from, to);
    if (assessment.status === 'unknown') {
      return unavailable('unknown-reach', assessment.reason);
    }
    if (assessment.status !== 'within-model-reach') {
      return unavailable('no-reachable-chain');
    }
    segments.push(Object.freeze({ from: from.id, to: to.id, color: input.color }));
  }

  return Object.freeze({
    status: 'suggested',
    relayPlacements: Object.freeze(relayPlacements),
    segments: Object.freeze(segments),
    candidateProbes,
  });
}
