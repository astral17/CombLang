export interface CircuitWireGeometryEndpoint {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
}

export interface CircuitWireGeometryEdge {
  readonly from: string;
  readonly to: string;
  readonly distanceSquared: number;
  readonly kind: 'mandatory' | 'automatic';
}

export interface MandatoryCircuitWireGeometryEdge {
  readonly from: string;
  readonly to: string;
}

export interface NativeBlueprintLayoutCandidate {
  readonly id: string;
  readonly prototypeName: string;
  readonly placement?: { readonly x: number; readonly y: number; readonly direction?: number };
  /** Existing fallback for unknown generic Entities, which have no known footprint. */
  readonly legacyPosition?: { readonly x: number; readonly y: number };
}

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

function compareCandidates(left: CircuitWireGeometryEdge, right: CircuitWireGeometryEdge): number {
  return (
    left.distanceSquared - right.distanceSquared ||
    compareText(left.from, right.from) ||
    compareText(left.to, right.to)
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

/** Adds a deterministic minimum spanning completion around all mandatory edges. */
export function completeCircuitWireMst(
  endpoints: readonly CircuitWireGeometryEndpoint[],
  mandatoryEdges: readonly MandatoryCircuitWireGeometryEdge[] = [],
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
  ): CircuitWireGeometryEdge | undefined => {
    let best: CircuitWireGeometryEdge | undefined;
    for (const fromEndpoint of left) {
      for (const toEndpoint of right) {
        if (fromEndpoint.id === toEndpoint.id) continue;
        const [from, to] = canonicalPair(fromEndpoint.id, toEndpoint.id);
        const candidate = {
          from,
          to,
          distanceSquared: distanceSquared(fromEndpoint, toEndpoint),
          kind: 'automatic' as const,
        };
        if (best === undefined || compareCandidates(candidate, best) < 0) best = candidate;
      }
    }
    return best;
  };
  const visited = new Set<number>();
  const bestByComponent = new Map<number, CircuitWireGeometryEdge>();
  if (components.length > 0) {
    visited.add(0);
    for (let index = 1; index < components.length; index += 1) {
      const candidate = bestBetween(components[0]!, components[index]!);
      if (candidate !== undefined) bestByComponent.set(index, candidate);
    }
  }

  while (visited.size < components.length) {
    let bestComponent = -1;
    let best: CircuitWireGeometryEdge | undefined;
    for (const [candidateIndex, candidate] of bestByComponent) {
      if (visited.has(candidateIndex)) continue;
      if (best === undefined || compareCandidates(candidate, best) < 0) {
        best = candidate;
        bestComponent = candidateIndex;
      }
    }
    if (best === undefined || bestComponent < 0) {
      throw new TypeError('Circuit geometry could not connect the mandatory edge components.');
    }
    automatic.push(best);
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

type Footprint = { readonly width: number; readonly height: number };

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
    const footprint = knownFootprint(candidate.prototypeName, position.direction);
    reserve(position, footprint);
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
