import type {
  BlueprintPresentationContact,
  BlueprintPresentationOwner,
  BlueprintPresentationWire,
} from '@comblang/compiler/blueprint-json';
import type { FactorioBlueprintJson } from '@comblang/compiler/blueprint-json';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

export interface PhysicalPoint {
  readonly x: number;
  readonly y: number;
}

export interface PhysicalRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface PhysicalFootprint {
  readonly width: number;
  readonly height: number;
  readonly approximate?: boolean;
}

export interface PhysicalBlueprintNode {
  readonly id: string;
  readonly entityNumber: number;
  readonly name: string;
  readonly position: PhysicalPoint;
  readonly direction: number;
  readonly rect: PhysicalRect;
  readonly footprint: PhysicalFootprint;
  readonly owners: readonly BlueprintPresentationOwner[];
  readonly native: Readonly<Record<string, unknown>>;
}

export interface PhysicalBlueprintEdge {
  readonly id: string;
  readonly from: {
    readonly entityNumber: number;
    readonly connector: number;
    readonly copper?: boolean;
  };
  readonly to: {
    readonly entityNumber: number;
    readonly connector: number;
    readonly copper?: boolean;
  };
  readonly kind: BlueprintPresentationWire['kind'] | 'unknown';
  readonly networkIds: readonly string[];
  readonly color?: 'red' | 'green';
}

export interface PhysicalBlueprintScene {
  readonly nodes: readonly PhysicalBlueprintNode[];
  readonly edges: readonly PhysicalBlueprintEdge[];
  readonly bounds: PhysicalRect;
  readonly approximateFootprints: number;
  readonly unresolvedEdges: number;
}

export interface RoutedPhysicalEdge {
  readonly edgeId: string;
  readonly points?: readonly PhysicalPoint[];
  readonly bounds?: PhysicalRect;
  readonly approximateAnchors: true;
  readonly unresolvedReason?: 'obstacle-budget' | 'search-budget' | 'blocked';
  readonly work: number;
}

export const PHYSICAL_SCENE_LIMITS = Object.freeze({
  gridCellTiles: 8,
  localCells: 4096,
  obstacleCandidates: 24,
  searchExpansions: 5000,
  segmentChecks: 14000,
  routeClearanceTiles: 0.18,
});

const BUILTIN_FOOTPRINTS: Readonly<Record<string, PhysicalFootprint>> = Object.freeze({
  'constant-combinator': { width: 1, height: 1 },
  'arithmetic-combinator': { width: 2, height: 1 },
  'decider-combinator': { width: 2, height: 1 },
  'selector-combinator': { width: 2, height: 1 },
});

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function ownerNodeId(owners: readonly BlueprintPresentationOwner[]): string | undefined {
  const entity = owners.find((owner) => owner.kind === 'entity');
  if (entity?.kind === 'entity') return `entity:${entity.entityId}`;
  const producer = owners.find((owner) => owner.kind === 'producer');
  return producer?.kind === 'producer' ? `producer:${producer.producerId}` : undefined;
}

function entityFootprint(
  name: string,
  direction: number,
  known: Readonly<Record<string, PhysicalFootprint>>,
): PhysicalFootprint {
  const footprint = known[name];
  if (footprint === undefined) return { width: 1, height: 1, approximate: true };
  // Blueprint directions use 0/8 for vertical and 4/12 for horizontal.
  const normalized = ((direction % 16) + 16) % 16;
  if (footprint.width === footprint.height) return footprint;
  if (normalized === 4 || normalized === 12) return footprint;
  if (normalized === 0 || normalized === 8)
    return { ...footprint, width: footprint.height, height: footprint.width };
  const angle = ((normalized - 4) * Math.PI) / 8;
  return {
    width:
      footprint.width * Math.abs(Math.cos(angle)) + footprint.height * Math.abs(Math.sin(angle)),
    height:
      footprint.width * Math.abs(Math.sin(angle)) + footprint.height * Math.abs(Math.cos(angle)),
    approximate: true,
  };
}

function centerRect(position: PhysicalPoint, footprint: PhysicalFootprint): PhysicalRect {
  return {
    left: position.x - footprint.width / 2,
    top: position.y - footprint.height / 2,
    right: position.x + footprint.width / 2,
    bottom: position.y + footprint.height / 2,
  };
}

function nativeWireEndpoints(
  wires: FactorioBlueprintJson['blueprint']['wires'],
): readonly { from: PhysicalBlueprintEdge['from']; to: PhysicalBlueprintEdge['to'] }[] {
  return wires.map(([fromNumber, fromConnector, toNumber, toConnector]) => ({
    from: { entityNumber: fromNumber, connector: fromConnector },
    to: { entityNumber: toNumber, connector: toConnector },
  }));
}

/** Builds the display scene exclusively from the accepted native export and its sidecar. */
export function buildPhysicalBlueprintScene(
  artifact: SourceCircuitArtifact,
  knownFootprints: Readonly<Record<string, PhysicalFootprint>> = BUILTIN_FOOTPRINTS,
): PhysicalBlueprintScene {
  const entities = artifact.blueprintProjection.blueprint.blueprint.entities;
  const ownersByNumber = new Map(
    artifact.blueprintProjection.presentation.entities.map((row) => [row.entityNumber, row.owners]),
  );
  const contactsByKey = new Map<string, BlueprintPresentationContact>(
    artifact.blueprintProjection.presentation.contacts.map((contact) => [
      `${contact.entityNumber}:${contact.connector}`,
      contact,
    ]),
  );
  const networkColors = new Map(
    artifact.execution.circuit.ir.networks.map((network) => [String(network.id), network.color]),
  );
  const nodes = entities.map((rawEntity, index): PhysicalBlueprintNode => {
    const native = rawEntity as Record<string, unknown>;
    const entityNumber = native.entity_number;
    const name = native.name;
    const positionRecord = record(native.position);
    if (
      !Number.isSafeInteger(entityNumber) ||
      !Number.isSafeInteger(entityNumber as number) ||
      typeof name !== 'string' ||
      positionRecord === undefined ||
      !finite(positionRecord.x) ||
      !finite(positionRecord.y)
    ) {
      throw new TypeError(
        `Exported blueprint entity ${index + 1} has no finite physical identity.`,
      );
    }
    const number = entityNumber as number;
    const owners = ownersByNumber.get(number);
    const id = owners === undefined ? undefined : ownerNodeId(owners);
    if (owners === undefined || id === undefined)
      throw new TypeError(`Exported blueprint entity ${number} has no detached physical owner.`);
    const direction = finite(native.direction) ? native.direction : 0;
    const position = { x: positionRecord.x, y: positionRecord.y };
    const footprint = entityFootprint(name, direction, knownFootprints);
    return {
      id,
      entityNumber: number,
      name,
      position,
      direction,
      rect: centerRect(position, footprint),
      footprint,
      owners,
      native,
    };
  });
  const nodeByNumber = new Map(nodes.map((node) => [node.entityNumber, node]));
  const edges = nativeWireEndpoints(artifact.blueprintProjection.blueprint.blueprint.wires).map(
    ({ from, to }, index): PhysicalBlueprintEdge => {
      const fromContact = contactsByKey.get(`${from.entityNumber}:${from.connector}`);
      const toContact = contactsByKey.get(`${to.entityNumber}:${to.connector}`);
      const wirePresentation = artifact.blueprintProjection.presentation.wires[index];
      if (wirePresentation?.index !== index)
        throw new TypeError(`Exported wire ${index + 1} has no matching detached identity.`);
      const networkIds = wirePresentation.networkIds;
      const endpointsAgree =
        fromContact !== undefined &&
        toContact !== undefined &&
        networkIds.every(
          (id) => fromContact.networkIds.includes(id) && toContact.networkIds.includes(id),
        );
      const kind = endpointsAgree ? wirePresentation.kind : 'unknown';
      const color = networkIds
        .map((id) => networkColors.get(id))
        .find((candidate): candidate is 'red' | 'green' => candidate !== undefined);
      if (
        nodeByNumber.get(from.entityNumber) === undefined ||
        nodeByNumber.get(to.entityNumber) === undefined
      )
        throw new TypeError(`Exported wire ${index + 1} references an absent entity.`);
      return {
        id: `wire:${index}:${from.entityNumber}:${from.connector}:${to.entityNumber}:${to.connector}`,
        from: {
          ...from,
          ...(fromContact?.copper === true ? { copper: true } : {}),
        },
        to: {
          ...to,
          ...(toContact?.copper === true ? { copper: true } : {}),
        },
        kind,
        networkIds,
        ...(color === undefined ? {} : { color }),
      };
    },
  );
  const allRects = nodes.map(({ rect }) => rect);
  for (const edge of edges) {
    const from = nodeByNumber.get(edge.from.entityNumber)!.position;
    const to = nodeByNumber.get(edge.to.entityNumber)!.position;
    allRects.push({
      left: Math.min(from.x, to.x),
      top: Math.min(from.y, to.y),
      right: Math.max(from.x, to.x),
      bottom: Math.max(from.y, to.y),
    });
  }
  const bounds = allRects.reduce<PhysicalRect>(
    (current, rect) => ({
      left: Math.min(current.left, rect.left),
      top: Math.min(current.top, rect.top),
      right: Math.max(current.right, rect.right),
      bottom: Math.max(current.bottom, rect.bottom),
    }),
    allRects.length === 0
      ? { left: 0, top: 0, right: 1, bottom: 1 }
      : {
          left: allRects[0]!.left,
          top: allRects[0]!.top,
          right: allRects[0]!.right,
          bottom: allRects[0]!.bottom,
        },
  );
  return {
    nodes,
    edges,
    bounds,
    approximateFootprints: nodes.filter((node) => node.footprint.approximate === true).length,
    unresolvedEdges: edges.filter((edge) => edge.kind === 'unknown').length,
  };
}

interface GridObstacle {
  readonly node: PhysicalBlueprintNode;
  readonly rect: PhysicalRect;
}

class ObstacleIndex {
  readonly #cells = new Map<string, GridObstacle[]>();
  readonly #cellSize = PHYSICAL_SCENE_LIMITS.gridCellTiles;

  constructor(nodes: readonly PhysicalBlueprintNode[]) {
    for (const node of nodes) {
      const obstacle = { node, rect: node.rect };
      const minX = Math.floor(node.rect.left / this.#cellSize);
      const maxX = Math.floor(node.rect.right / this.#cellSize);
      const minY = Math.floor(node.rect.top / this.#cellSize);
      const maxY = Math.floor(node.rect.bottom / this.#cellSize);
      for (let x = minX; x <= maxX; x += 1) {
        for (let y = minY; y <= maxY; y += 1) {
          const key = `${x}:${y}`;
          const bucket = this.#cells.get(key) ?? [];
          bucket.push(obstacle);
          this.#cells.set(key, bucket);
        }
      }
    }
  }

  query(bounds: PhysicalRect): { obstacles: readonly GridObstacle[]; overflow: boolean } {
    const minX = Math.floor(bounds.left / this.#cellSize);
    const maxX = Math.floor(bounds.right / this.#cellSize);
    const minY = Math.floor(bounds.top / this.#cellSize);
    const maxY = Math.floor(bounds.bottom / this.#cellSize);
    if ((maxX - minX + 1) * (maxY - minY + 1) > PHYSICAL_SCENE_LIMITS.localCells)
      return { obstacles: [], overflow: true };
    const found = new Map<string, GridObstacle>();
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        for (const obstacle of this.#cells.get(`${x}:${y}`) ?? [])
          found.set(obstacle.node.id, obstacle);
      }
    }
    if (found.size > PHYSICAL_SCENE_LIMITS.obstacleCandidates)
      return { obstacles: [], overflow: true };
    return { obstacles: [...found.values()], overflow: false };
  }
}

const sceneLookups = new WeakMap<
  PhysicalBlueprintScene,
  {
    readonly index: ObstacleIndex;
    readonly nodeByNumber: ReadonlyMap<number, PhysicalBlueprintNode>;
  }
>();

function sceneLookup(scene: PhysicalBlueprintScene) {
  let lookup = sceneLookups.get(scene);
  if (lookup === undefined) {
    lookup = {
      index: new ObstacleIndex(scene.nodes),
      nodeByNumber: new Map(scene.nodes.map((node) => [node.entityNumber, node])),
    };
    sceneLookups.set(scene, lookup);
  }
  return lookup;
}

function expand(rect: PhysicalRect, distance: number): PhysicalRect {
  return {
    left: rect.left - distance,
    top: rect.top - distance,
    right: rect.right + distance,
    bottom: rect.bottom + distance,
  };
}

function containsInterior(rect: PhysicalRect, point: PhysicalPoint): boolean {
  return (
    point.x > rect.left + 1e-8 &&
    point.x < rect.right - 1e-8 &&
    point.y > rect.top + 1e-8 &&
    point.y < rect.bottom - 1e-8
  );
}

function segmentIntersectsInterior(
  a: PhysicalPoint,
  b: PhysicalPoint,
  rect: PhysicalRect,
): boolean {
  if (Math.abs(a.x - b.x) < 1e-8) {
    const x = a.x;
    const low = Math.min(a.y, b.y);
    const high = Math.max(a.y, b.y);
    return (
      x > rect.left + 1e-8 &&
      x < rect.right - 1e-8 &&
      high > rect.top + 1e-8 &&
      low < rect.bottom - 1e-8
    );
  }
  if (Math.abs(a.y - b.y) < 1e-8) {
    const y = a.y;
    const low = Math.min(a.x, b.x);
    const high = Math.max(a.x, b.x);
    return (
      y > rect.top + 1e-8 &&
      y < rect.bottom - 1e-8 &&
      high > rect.left + 1e-8 &&
      low < rect.right - 1e-8
    );
  }
  return true;
}

function boundaryAnchor(
  from: PhysicalPoint,
  toward: PhysicalPoint,
  rect: PhysicalRect,
): PhysicalPoint {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  if (Math.abs(dx) + Math.abs(dy) < 1e-8) return from;
  const scaleX = Math.abs(dx) < 1e-8 ? Infinity : (rect.right - rect.left) / (2 * Math.abs(dx));
  const scaleY = Math.abs(dy) < 1e-8 ? Infinity : (rect.bottom - rect.top) / (2 * Math.abs(dy));
  const scale = Math.min(scaleX, scaleY);
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

interface ContactExit {
  readonly anchor: PhysicalPoint;
  readonly outside: PhysicalPoint;
}

function contactExit(
  scene: PhysicalBlueprintScene,
  node: PhysicalBlueprintNode,
  connector: number,
  copper: boolean | undefined,
  toward: PhysicalPoint,
): ContactExit {
  const contacts = new Map<string, { connector: number; copper: boolean }>();
  for (const edge of scene.edges) {
    for (const endpoint of [edge.from, edge.to]) {
      if (endpoint.entityNumber !== node.entityNumber) continue;
      contacts.set(`${endpoint.copper === true ? 'copper' : 'circuit'}:${endpoint.connector}`, {
        connector: endpoint.connector,
        copper: endpoint.copper === true,
      });
    }
  }
  const ordered = [...contacts.values()].sort(
    (left, right) => Number(left.copper) - Number(right.copper) || left.connector - right.connector,
  );
  const index = ordered.findIndex(
    (contact) => contact.connector === connector && contact.copper === (copper === true),
  );
  const direction =
    ordered.length <= 1 || index < 0
      ? { x: toward.x - node.position.x, y: toward.y - node.position.y }
      : {
          x: Math.cos(-Math.PI / 2 + ((index + 0.5) * Math.PI * 2) / ordered.length),
          y: Math.sin(-Math.PI / 2 + ((index + 0.5) * Math.PI * 2) / ordered.length),
        };
  const anchor = boundaryAnchor(
    node.position,
    {
      x: node.position.x + direction.x,
      y: node.position.y + direction.y,
    },
    node.rect,
  );
  const horizontalSide =
    Math.abs(anchor.x - node.position.x) >= Math.abs(anchor.y - node.position.y);
  const normal = horizontalSide
    ? { x: Math.sign(anchor.x - node.position.x), y: 0 }
    : { x: 0, y: Math.sign(anchor.y - node.position.y) };
  const clearance = PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 0.02;
  return {
    anchor,
    outside: { x: anchor.x + normal.x * clearance, y: anchor.y + normal.y * clearance },
  };
}

function pathBounds(points: readonly PhysicalPoint[]): PhysicalRect {
  return points.reduce<PhysicalRect>(
    (bounds, point) => ({
      left: Math.min(bounds.left, point.x),
      top: Math.min(bounds.top, point.y),
      right: Math.max(bounds.right, point.x),
      bottom: Math.max(bounds.bottom, point.y),
    }),
    { left: points[0]!.x, top: points[0]!.y, right: points[0]!.x, bottom: points[0]!.y },
  );
}

interface QueueEntry {
  readonly point: number;
  readonly axis: 0 | 1 | 2;
  readonly length: number;
  readonly bends: number;
  readonly path: readonly number[];
}

function better(left: QueueEntry, right: QueueEntry | undefined): boolean {
  return (
    right === undefined ||
    left.length < right.length - 1e-8 ||
    (Math.abs(left.length - right.length) < 1e-8 && left.bends < right.bends)
  );
}

function queueCompare(left: QueueEntry, right: QueueEntry): number {
  return (
    left.length - right.length ||
    left.bends - right.bends ||
    left.point - right.point ||
    left.axis - right.axis
  );
}

function queuePush(queue: QueueEntry[], entry: QueueEntry): void {
  let index = queue.length;
  queue.push(entry);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (queueCompare(queue[parent]!, entry) <= 0) break;
    queue[index] = queue[parent]!;
    index = parent;
  }
  queue[index] = entry;
}

function queuePop(queue: QueueEntry[]): QueueEntry | undefined {
  const first = queue[0];
  const last = queue.pop();
  if (first === undefined || last === undefined || queue.length === 0) return first;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    if (left >= queue.length) break;
    const right = left + 1;
    const child =
      right < queue.length && queueCompare(queue[right]!, queue[left]!) < 0 ? right : left;
    if (queueCompare(last, queue[child]!) <= 0) break;
    queue[index] = queue[child]!;
    index = child;
  }
  queue[index] = last;
  return first;
}

/** Bounded orthogonal route around nearby bodies; endpoints are explicitly approximate. */
export function routePhysicalBlueprintEdge(
  scene: PhysicalBlueprintScene,
  edge: PhysicalBlueprintEdge,
  maxExpansions = PHYSICAL_SCENE_LIMITS.searchExpansions,
): RoutedPhysicalEdge {
  const lookup = sceneLookup(scene);
  const nodeByNumber = lookup.nodeByNumber;
  const from = nodeByNumber.get(edge.from.entityNumber);
  const to = nodeByNumber.get(edge.to.entityNumber);
  if (from === undefined || to === undefined)
    return { edgeId: edge.id, approximateAnchors: true, unresolvedReason: 'blocked', work: 0 };
  const startContact = contactExit(scene, from, edge.from.connector, edge.from.copper, to.position);
  const endContact = contactExit(scene, to, edge.to.connector, edge.to.copper, from.position);
  const start = startContact.outside;
  const end = endContact.outside;
  const routeBounds = {
    left: Math.min(start.x, end.x) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    top: Math.min(start.y, end.y) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    right: Math.max(start.x, end.x) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
    bottom: Math.max(start.y, end.y) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
  };
  const queried = lookup.index.query(routeBounds);
  if (queried.overflow)
    return {
      edgeId: edge.id,
      approximateAnchors: true,
      unresolvedReason: 'obstacle-budget',
      work: 0,
    };
  const obstacles = queried.obstacles.map(({ rect }) =>
    expand(rect, PHYSICAL_SCENE_LIMITS.routeClearanceTiles),
  );
  if (Math.abs(start.x - end.x) < 1e-8 || Math.abs(start.y - end.y) < 1e-8) {
    const checks = obstacles.length;
    if (
      checks <= PHYSICAL_SCENE_LIMITS.segmentChecks &&
      !obstacles.some((rect) => segmentIntersectsInterior(start, end, rect))
    ) {
      const points = [startContact.anchor, start, end, endContact.anchor];
      return {
        edgeId: edge.id,
        points,
        bounds: pathBounds(points),
        approximateAnchors: true,
        work: checks,
      };
    }
  }
  if (obstacles.length > PHYSICAL_SCENE_LIMITS.obstacleCandidates)
    return {
      edgeId: edge.id,
      approximateAnchors: true,
      unresolvedReason: 'obstacle-budget',
      work: obstacles.length,
    };

  const xs = [
    ...new Set([start.x, end.x, ...obstacles.flatMap((rect) => [rect.left, rect.right])]),
  ].sort((a, b) => a - b);
  const ys = [
    ...new Set([start.y, end.y, ...obstacles.flatMap((rect) => [rect.top, rect.bottom])]),
  ].sort((a, b) => a - b);
  const points: PhysicalPoint[] = [];
  const pointIds = new Map<string, number>();
  for (const x of xs) {
    for (const y of ys) {
      const point = { x, y };
      if (obstacles.some((rect) => containsInterior(rect, point))) continue;
      pointIds.set(`${x}:${y}`, points.length);
      points.push(point);
    }
  }
  const startId = pointIds.get(`${start.x}:${start.y}`);
  const endId = pointIds.get(`${end.x}:${end.y}`);
  if (startId === undefined || endId === undefined)
    return { edgeId: edge.id, approximateAnchors: true, unresolvedReason: 'blocked', work: 0 };

  const rowByY = new Map<number, number[]>();
  const columnByX = new Map<number, number[]>();
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    rowByY.set(point.y, [...(rowByY.get(point.y) ?? []), index]);
    columnByX.set(point.x, [...(columnByX.get(point.x) ?? []), index]);
  }
  for (const row of rowByY.values()) row.sort((a, b) => points[a]!.x - points[b]!.x);
  for (const column of columnByX.values()) column.sort((a, b) => points[a]!.y - points[b]!.y);
  const neighbors = new Map<number, { index: number; axis: 1 | 2; distance: number }[]>();
  let checks = 0;
  const connectAdjacent = (groups: Iterable<number[]>, axis: 1 | 2): void => {
    for (const group of groups) {
      for (let i = 0; i + 1 < group.length; i += 1) {
        const a = group[i]!;
        const b = group[i + 1]!;
        checks += obstacles.length;
        if (checks > PHYSICAL_SCENE_LIMITS.segmentChecks) return;
        if (obstacles.some((rect) => segmentIntersectsInterior(points[a]!, points[b]!, rect)))
          continue;
        const distance = Math.abs(
          axis === 1 ? points[b]!.x - points[a]!.x : points[b]!.y - points[a]!.y,
        );
        neighbors.set(a, [...(neighbors.get(a) ?? []), { index: b, axis, distance }]);
        neighbors.set(b, [...(neighbors.get(b) ?? []), { index: a, axis, distance }]);
      }
    }
  };
  connectAdjacent(rowByY.values(), 1);
  connectAdjacent(columnByX.values(), 2);
  if (checks > PHYSICAL_SCENE_LIMITS.segmentChecks)
    return {
      edgeId: edge.id,
      approximateAnchors: true,
      unresolvedReason: 'search-budget',
      work: checks,
    };

  const best = new Map<string, QueueEntry>();
  const initial: QueueEntry = { point: startId, axis: 0, length: 0, bends: 0, path: [startId] };
  const queue: QueueEntry[] = [];
  queuePush(queue, initial);
  best.set(`${startId}:0`, initial);
  let expansions = 0;
  let solution: QueueEntry | undefined;
  while (queue.length > 0 && expansions < maxExpansions) {
    const current = queuePop(queue)!;
    if (best.get(`${current.point}:${current.axis}`) !== current) continue;
    expansions += 1;
    if (current.point === endId) {
      solution = current;
      break;
    }
    for (const neighbor of neighbors.get(current.point) ?? []) {
      const next: QueueEntry = {
        point: neighbor.index,
        axis: neighbor.axis,
        length: current.length + neighbor.distance,
        bends: current.bends + (current.axis !== 0 && current.axis !== neighbor.axis ? 1 : 0),
        path: [...current.path, neighbor.index],
      };
      const key = `${next.point}:${next.axis}`;
      if (!better(next, best.get(key))) continue;
      best.set(key, next);
      queuePush(queue, next);
    }
  }
  if (solution === undefined)
    return {
      edgeId: edge.id,
      approximateAnchors: true,
      unresolvedReason: queue.length > 0 ? 'search-budget' : 'blocked',
      work: expansions + checks,
    };
  const routedPoints = [
    startContact.anchor,
    start,
    ...solution.path.map((index) => points[index]!),
    end,
    endContact.anchor,
  ].filter(
    (point, index, all) =>
      index === 0 ||
      Math.abs(point.x - all[index - 1]!.x) > 1e-8 ||
      Math.abs(point.y - all[index - 1]!.y) > 1e-8,
  );
  return {
    edgeId: edge.id,
    points: routedPoints,
    bounds: pathBounds(routedPoints),
    approximateAnchors: true,
    work: expansions + checks,
  };
}
