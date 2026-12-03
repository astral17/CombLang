import type {
  BlueprintPresentationContact,
  BlueprintPresentationOwner,
  BlueprintPresentationWire,
  BlueprintPlacementAdvisory,
} from '@comblang/compiler/blueprint-json';
import type { FactorioBlueprintJson } from '@comblang/compiler/blueprint-json';
import { isNativeCopperWireConnectorId, nativeCircuitWireConnectorColor } from '@comblang/factorio';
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
  readonly displayPosition: PhysicalPoint;
  readonly displayRect: PhysicalRect;
  readonly displayFootprint: PhysicalFootprint;
  readonly owners: readonly BlueprintPresentationOwner[];
  readonly placementAdvisories?: readonly BlueprintPlacementAdvisory[];
  readonly native: Readonly<Record<string, unknown>>;
}

export interface PhysicalBlueprintPort {
  readonly key: string;
  readonly entityNumber: number;
  readonly connector: number;
  readonly domain: 'circuit' | 'copper';
  readonly role: 'input' | 'output' | 'unknown';
  readonly color?: 'red' | 'green';
  readonly anchor: PhysicalPoint;
  readonly normal: PhysicalPoint;
  readonly escape: PhysicalPoint;
  readonly approximate: boolean;
  readonly observed: boolean;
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
  readonly electricalGroupId?: string;
  readonly color?: 'red' | 'green';
}

export interface PhysicalBlueprintScene {
  readonly nodes: readonly PhysicalBlueprintNode[];
  readonly edges: readonly PhysicalBlueprintEdge[];
  readonly ports: readonly PhysicalBlueprintPort[];
  readonly bounds: PhysicalRect;
  readonly approximateFootprints: number;
  readonly unresolvedEdges: number;
  readonly placementAdvisories?: readonly BlueprintPlacementAdvisory[];
  readonly displayGeometrySupported: boolean;
  readonly metrics: {
    readonly contactIndexBuilds: number;
    readonly contactEndpointsScanned: number;
  };
}

export interface RoutedPhysicalEdge {
  readonly edgeId: string;
  readonly rootPortKey?: string;
  readonly points?: readonly PhysicalPoint[];
  readonly bounds?: PhysicalRect;
  readonly approximateAnchors: true;
  readonly unresolvedReason?:
    | 'obstacle-budget'
    | 'search-budget'
    | 'route-complexity-limit'
    | 'blocked'
    | 'blocked-escape'
    | 'congested'
    | 'pending-work'
    | 'presentation-failed'
    | 'unsupported-display-geometry';
  readonly work: number;
  readonly obstacleIndexChecks?: number;
  readonly candidateObstacleChecks?: number;
  readonly obstacleChecks?: number;
  readonly reservationChecks?: number;
  readonly routeCandidates?: number;
  readonly searchExpansions?: number;
}

export interface PhysicalBlueprintCrossing {
  readonly point: PhysicalPoint;
  readonly underEdgeId: string;
  readonly overEdgeId: string;
  readonly underOrientation: 'horizontal' | 'vertical';
  readonly underClearance: number;
  readonly overClearance: number;
}

export interface PhysicalBlueprintSceneLayout {
  readonly routes: readonly RoutedPhysicalEdge[];
  readonly junctions: readonly {
    readonly point: PhysicalPoint;
    readonly rootPortKey?: string;
    readonly edgeIds: readonly string[];
  }[];
  readonly crossings?: readonly PhysicalBlueprintCrossing[];
  readonly crossingsTruncated?: boolean;
  readonly bounds: PhysicalRect;
  readonly metrics: {
    readonly contactEndpointsScanned: number;
    readonly routeWork: number;
    readonly routedEdges: number;
    readonly unresolvedEdges: number;
    readonly foreignOverlaps: number;
    readonly obstacleIndexChecks: number;
    readonly candidateObstacleChecks: number;
    readonly obstacleChecks: number;
    readonly reservationChecks: number;
    readonly routeCandidates: number;
    readonly searchExpansions: number;
    readonly packingWork: number;
    readonly junctionWork: number;
    readonly packingVariables: number;
    readonly packingConstraints: number;
    readonly repairRounds: number;
    readonly crossingWork?: number;
  };
}

export const PHYSICAL_DISPLAY_GEOMETRY = Object.freeze({
  nativeTile: 1,
  gap: 0.25,
  pitch: 1.375,
  bodyPitch: 1.25,
  directionalBodyLength: 1.5,
  directionalBodyThickness: 0.625,
  clearance: 0.0625,
  trackSpacing: 0.09375,
  contactSpacing: 0.34375,
  contactRadius: 0.075,
  escapeLead: 0.125,
  crossingClearance: 0.1875,
});

export const PHYSICAL_SCENE_LIMITS = Object.freeze({
  gridCellTiles: 8,
  localCells: 4096,
  obstacleCandidates: 24,
  obstacleIndexChecks: 20_000,
  routeCandidatePoints: 16_384,
  searchExpansions: 5000,
  segmentChecks: 14000,
  routeEdgeWorkSlice: 20000,
  routePreparationEdgesSlice: 128,
  routeRepairRounds: 6,
  routeRepairEdges: 3,
  crossingWork: 100_000,
  crossingQueryWorkSlice: 2_000,
  crossingCandidates: 4_096,
  routePackingWork: 25000,
  routeClearanceTiles: PHYSICAL_DISPLAY_GEOMETRY.clearance,
  sceneRouteWork: 500_000,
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

function mapDisplayNode(
  node: Omit<PhysicalBlueprintNode, 'displayPosition' | 'displayRect' | 'displayFootprint'>,
  origin: PhysicalPoint,
): PhysicalBlueprintNode {
  const displayPosition = {
    x: (node.position.x - origin.x) * PHYSICAL_DISPLAY_GEOMETRY.pitch,
    y: (node.position.y - origin.y) * PHYSICAL_DISPLAY_GEOMETRY.pitch,
  };
  const isDirectionalCombinator =
    !node.footprint.approximate &&
    (node.name === 'arithmetic-combinator' ||
      node.name === 'decider-combinator' ||
      node.name === 'selector-combinator');
  // A one-tile lane must leave the same display corridor beside any device.
  const oneTileBody =
    PHYSICAL_DISPLAY_GEOMETRY.directionalBodyThickness * PHYSICAL_DISPLAY_GEOMETRY.pitch;
  const ordinaryBodySize = (tiles: number): number =>
    tiles === 1
      ? oneTileBody
      : tiles * PHYSICAL_DISPLAY_GEOMETRY.bodyPitch - PHYSICAL_DISPLAY_GEOMETRY.gap;
  const displayFootprint = isDirectionalCombinator
    ? {
        width:
          (node.footprint.width > node.footprint.height
            ? PHYSICAL_DISPLAY_GEOMETRY.directionalBodyLength
            : PHYSICAL_DISPLAY_GEOMETRY.directionalBodyThickness) * PHYSICAL_DISPLAY_GEOMETRY.pitch,
        height:
          (node.footprint.height > node.footprint.width
            ? PHYSICAL_DISPLAY_GEOMETRY.directionalBodyLength
            : PHYSICAL_DISPLAY_GEOMETRY.directionalBodyThickness) * PHYSICAL_DISPLAY_GEOMETRY.pitch,
      }
    : {
        width: ordinaryBodySize(node.footprint.width),
        height: ordinaryBodySize(node.footprint.height),
      };
  const displayRect = centerRect(displayPosition, {
    ...displayFootprint,
    ...(node.footprint.approximate === true ? { approximate: true } : {}),
  });
  return {
    ...node,
    displayPosition,
    displayRect,
    displayFootprint: {
      width: displayRect.right - displayRect.left,
      height: displayRect.bottom - displayRect.top,
      ...(node.footprint.approximate === true ? { approximate: true } : {}),
    },
  };
}

function knownPortRoles(node: PhysicalBlueprintNode): ReadonlyMap<number, 'input' | 'output'> {
  if (node.name === 'constant-combinator')
    return new Map([
      [1, 'output'],
      [2, 'output'],
    ]);
  if (
    node.name === 'arithmetic-combinator' ||
    node.name === 'decider-combinator' ||
    node.name === 'selector-combinator'
  ) {
    return new Map([
      [1, 'input'],
      [2, 'input'],
      [3, 'output'],
      [4, 'output'],
    ]);
  }
  return new Map();
}

function cardinalDirection(direction: number): PhysicalPoint {
  const normalized = ((direction % 16) + 16) % 16;
  const angle = (normalized * Math.PI) / 8 - Math.PI / 2;
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  return Math.abs(x) >= Math.abs(y)
    ? { x: Math.sign(x) || 0, y: 0 }
    : { x: 0, y: Math.sign(y) || 0 };
}

function portGeometry(
  node: PhysicalBlueprintNode,
  connector: number,
  role: 'input' | 'output' | 'unknown',
): { anchor: PhysicalPoint; normal: PhysicalPoint } {
  const forward = cardinalDirection(node.direction);
  const tangent = { x: -forward.y, y: forward.x };
  let normal: PhysicalPoint;
  let offset = 0;
  if (role !== 'unknown') {
    normal = role === 'output' ? forward : { x: -forward.x || 0, y: -forward.y || 0 };
    const lane = connector === 1 || connector === 3 ? -1 : 1;
    offset = (lane * PHYSICAL_DISPLAY_GEOMETRY.contactSpacing) / 2;
  } else {
    const side = (((connector - 1) % 4) + 4) % 4;
    const base: readonly PhysicalPoint[] = [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ];
    const rotation = Math.round((((node.direction % 16) + 16) % 16) / 4) % 4;
    const point = base[(side + rotation) % 4]!;
    normal = point;
    offset = Math.floor((connector - 1) / 4) * PHYSICAL_DISPLAY_GEOMETRY.trackSpacing;
  }
  if (isNativeCopperWireConnectorId(connector)) {
    normal = connector === 5 ? tangent : { x: -tangent.x, y: -tangent.y };
    offset = 0;
  }
  const center = node.displayPosition;
  const halfWidth = (node.displayRect.right - node.displayRect.left) / 2;
  const halfHeight = (node.displayRect.bottom - node.displayRect.top) / 2;
  const halfAlongSide = Math.abs(normal.x) > 0 ? halfHeight : halfWidth;
  const alongSide = Math.max(-halfAlongSide + 0.04, Math.min(halfAlongSide - 0.04, offset));
  const anchor = {
    x: center.x + normal.x * halfWidth + tangent.x * alongSide,
    y: center.y + normal.y * halfHeight + tangent.y * alongSide,
  };
  return { anchor, normal };
}

function buildPorts(
  nodes: readonly PhysicalBlueprintNode[],
  observed: ReadonlyMap<string, { readonly copper: boolean; readonly color?: 'red' | 'green' }>,
): readonly PhysicalBlueprintPort[] {
  const ports: PhysicalBlueprintPort[] = [];
  const observedByEntity = new Map<number, Set<number>>();
  for (const key of observed.keys()) {
    const [entity, connector] = key.split(':').map(Number);
    if (!Number.isSafeInteger(entity) || !Number.isSafeInteger(connector)) continue;
    const connectors = observedByEntity.get(entity!) ?? new Set<number>();
    connectors.add(connector!);
    observedByEntity.set(entity!, connectors);
  }
  for (const node of nodes) {
    const roles = knownPortRoles(node);
    const connectorIds = new Set([
      ...roles.keys(),
      ...(observedByEntity.get(node.entityNumber) ?? []),
    ]);
    for (const connector of [...connectorIds].sort((left, right) => left - right)) {
      const key = `${node.entityNumber}:${connector}`;
      const observedEndpoint = observed.get(key);
      const copper = observedEndpoint?.copper === true || isNativeCopperWireConnectorId(connector);
      const role = copper ? 'unknown' : (roles.get(connector) ?? 'unknown');
      const geometry = portGeometry(node, connector, role);
      const escape = {
        x: geometry.anchor.x + geometry.normal.x * PHYSICAL_DISPLAY_GEOMETRY.escapeLead,
        y: geometry.anchor.y + geometry.normal.y * PHYSICAL_DISPLAY_GEOMETRY.escapeLead,
      };
      const color = copper
        ? undefined
        : connector === 1 || connector === 2 || connector === 3 || connector === 4
          ? nativeCircuitWireConnectorColor(connector as 1 | 2 | 3 | 4)
          : observedEndpoint?.color;
      ports.push({
        key,
        entityNumber: node.entityNumber,
        connector,
        domain: copper ? 'copper' : 'circuit',
        role,
        ...(color === undefined ? {} : { color }),
        anchor: geometry.anchor,
        normal: geometry.normal,
        escape,
        approximate: !roles.has(connector) || copper,
        observed: observedEndpoint !== undefined,
      });
    }
  }
  return ports;
}

function nativeWireEndpoints(
  wires: FactorioBlueprintJson['blueprint']['wires'],
): readonly { from: PhysicalBlueprintEdge['from']; to: PhysicalBlueprintEdge['to'] }[] {
  return wires.map(([fromNumber, fromConnector, toNumber, toConnector]) => ({
    from: { entityNumber: fromNumber, connector: fromConnector },
    to: { entityNumber: toNumber, connector: toConnector },
  }));
}

function groupNativeEdges(
  edges: readonly PhysicalBlueprintEdge[],
): readonly PhysicalBlueprintEdge[] {
  const parent = new Map<string, string>();
  const groupByEdge = new Map<string, string>();
  const find = (key: string): string => {
    const current = parent.get(key);
    if (current === undefined) {
      parent.set(key, key);
      return key;
    }
    if (current === key) return key;
    const root = find(current);
    parent.set(key, root);
    return root;
  };
  const union = (left: string, right: string): void => {
    const a = find(left);
    const b = find(right);
    if (a === b) return;
    const [first, second] = a < b ? [a, b] : [b, a];
    parent.set(second, first);
  };
  const domainFor = (
    edge: PhysicalBlueprintEdge,
  ): { readonly domain: string; readonly from: string; readonly to: string } | undefined => {
    if (edge.kind === 'unknown') return undefined;
    if (edge.from.copper === true && edge.to.copper === true)
      return {
        domain: 'copper',
        from: `copper:${edge.from.entityNumber}:${edge.from.connector}`,
        to: `copper:${edge.to.entityNumber}:${edge.to.connector}`,
      };
    if (edge.from.copper === true || edge.to.copper === true) return undefined;
    const fromColor =
      edge.from.connector === 1 ||
      edge.from.connector === 2 ||
      edge.from.connector === 3 ||
      edge.from.connector === 4
        ? nativeCircuitWireConnectorColor(edge.from.connector)
        : undefined;
    const toColor =
      edge.to.connector === 1 ||
      edge.to.connector === 2 ||
      edge.to.connector === 3 ||
      edge.to.connector === 4
        ? nativeCircuitWireConnectorColor(edge.to.connector)
        : undefined;
    if (fromColor === undefined || fromColor !== toColor) return undefined;
    const domain = `circuit-${fromColor}`;
    return {
      domain,
      from: `${domain}:${edge.from.entityNumber}:${edge.from.connector}`,
      to: `${domain}:${edge.to.entityNumber}:${edge.to.connector}`,
    };
  };
  for (const edge of edges) {
    const group = domainFor(edge);
    if (group === undefined) continue;
    union(group.from, group.to);
    groupByEdge.set(edge.id, group.from);
  }
  return edges.map((edge) => {
    const member = groupByEdge.get(edge.id);
    if (member === undefined) return edge;
    const root = find(member);
    const domain = root.slice(0, root.indexOf(':'));
    return { ...edge, electricalGroupId: `${domain}:${root}` };
  });
}

/** Builds the display scene exclusively from the accepted native export and its sidecar. */
export function buildPhysicalBlueprintScene(
  artifact: SourceCircuitArtifact,
  knownFootprints: Readonly<Record<string, PhysicalFootprint>> = BUILTIN_FOOTPRINTS,
): PhysicalBlueprintScene {
  const entities = artifact.blueprintProjection.blueprint.blueprint.entities;
  const placementAdvisories = artifact.blueprintProjection.placementAdvisories ?? [];
  const advisoriesByEntityNumber = new Map<number, BlueprintPlacementAdvisory[]>();
  for (const advisory of placementAdvisories)
    for (const entityNumber of advisory.entityNumbers ?? []) {
      const advisories = advisoriesByEntityNumber.get(entityNumber) ?? [];
      advisories.push(advisory);
      advisoriesByEntityNumber.set(entityNumber, advisories);
    }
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
  const nativeNodes = entities.map(
    (
      rawEntity,
      index,
    ): Omit<PhysicalBlueprintNode, 'displayPosition' | 'displayRect' | 'displayFootprint'> => {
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
      const entityAdvisories = advisoriesByEntityNumber.get(number);
      return {
        id,
        entityNumber: number,
        name,
        position,
        direction,
        rect: centerRect(position, footprint),
        footprint,
        owners,
        ...(entityAdvisories === undefined ? {} : { placementAdvisories: entityAdvisories }),
        native,
      };
    },
  );
  const firstPosition = nativeNodes[0]?.position ?? { x: 0, y: 0 };
  const origin = { x: Math.floor(firstPosition.x), y: Math.floor(firstPosition.y) };
  const displayGeometrySupported = nativeNodes.every(
    (node) =>
      [node.position.x, node.rect.left, node.rect.right].every((value) =>
        Number.isFinite((value - origin.x) * PHYSICAL_DISPLAY_GEOMETRY.pitch),
      ) &&
      [node.position.y, node.rect.top, node.rect.bottom].every((value) =>
        Number.isFinite((value - origin.y) * PHYSICAL_DISPLAY_GEOMETRY.pitch),
      ),
  );
  const nodes = nativeNodes.map((node) =>
    displayGeometrySupported
      ? mapDisplayNode(node, origin)
      : {
          ...node,
          displayPosition: node.position,
          displayRect: node.rect,
          displayFootprint: node.footprint,
        },
  );
  const nodeByNumber = new Map(nodes.map((node) => [node.entityNumber, node]));
  const rawEdges = nativeWireEndpoints(artifact.blueprintProjection.blueprint.blueprint.wires).map(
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
          ...(fromContact?.copper === true || isNativeCopperWireConnectorId(from.connector)
            ? { copper: true }
            : {}),
        },
        to: {
          ...to,
          ...(toContact?.copper === true || isNativeCopperWireConnectorId(to.connector)
            ? { copper: true }
            : {}),
        },
        kind,
        networkIds,
        ...(color === undefined ? {} : { color }),
      };
    },
  );
  const edges = groupNativeEdges(rawEdges);
  const observedPorts = new Map<
    string,
    { readonly copper: boolean; readonly color?: 'red' | 'green' }
  >();
  for (const contact of artifact.blueprintProjection.presentation.contacts) {
    const networkColor = contact.networkIds
      .map((id) => networkColors.get(String(id)))
      .find((candidate): candidate is 'red' | 'green' => candidate !== undefined);
    observedPorts.set(`${contact.entityNumber}:${contact.connector}`, {
      copper: contact.copper || isNativeCopperWireConnectorId(contact.connector),
      ...(networkColor === undefined ? {} : { color: networkColor }),
    });
  }
  for (const edge of edges) {
    for (const endpoint of [edge.from, edge.to]) {
      const key = `${endpoint.entityNumber}:${endpoint.connector}`;
      const previous = observedPorts.get(key);
      observedPorts.set(key, {
        copper: endpoint.copper === true || previous?.copper === true,
        ...(edge.color === undefined && previous?.color === undefined
          ? {}
          : { color: edge.color ?? previous!.color }),
      });
    }
  }
  const ports = buildPorts(nodes, observedPorts);
  const allRects = nodes.map(({ displayRect }) => displayRect);
  for (const edge of edges) {
    const from = nodeByNumber.get(edge.from.entityNumber)!.displayPosition;
    const to = nodeByNumber.get(edge.to.entityNumber)!.displayPosition;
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
    ports,
    bounds,
    approximateFootprints: nodes.filter((node) => node.footprint.approximate === true).length,
    unresolvedEdges: edges.filter((edge) => edge.kind === 'unknown').length,
    ...(placementAdvisories.length === 0 ? {} : { placementAdvisories }),
    displayGeometrySupported,
    metrics: {
      contactIndexBuilds: 1,
      contactEndpointsScanned: edges.length * 2,
    },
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
      const obstacle = { node, rect: node.displayRect };
      const minX = Math.floor(node.displayRect.left / this.#cellSize);
      const maxX = Math.floor(node.displayRect.right / this.#cellSize);
      const minY = Math.floor(node.displayRect.top / this.#cellSize);
      const maxY = Math.floor(node.displayRect.bottom / this.#cellSize);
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

  query(
    bounds: PhysicalRect,
    maxChecks: number = PHYSICAL_SCENE_LIMITS.obstacleIndexChecks,
  ): {
    obstacles: readonly GridObstacle[];
    overflow: boolean;
    examined: number;
  } {
    const minX = Math.floor(bounds.left / this.#cellSize);
    const maxX = Math.floor(bounds.right / this.#cellSize);
    const minY = Math.floor(bounds.top / this.#cellSize);
    const maxY = Math.floor(bounds.bottom / this.#cellSize);
    if ((maxX - minX + 1) * (maxY - minY + 1) > PHYSICAL_SCENE_LIMITS.localCells)
      return { obstacles: [], overflow: true, examined: 0 };
    const found = new Map<number, GridObstacle>();
    let examined = 0;
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        if (examined >= maxChecks) return { obstacles: [], overflow: true, examined };
        examined += 1;
        for (const obstacle of this.#cells.get(`${x}:${y}`) ?? []) {
          if (examined >= maxChecks) return { obstacles: [], overflow: true, examined };
          examined += 1;
          if (examined > PHYSICAL_SCENE_LIMITS.obstacleIndexChecks)
            return { obstacles: [], overflow: true, examined };
          if (
            obstacle.rect.right < bounds.left - 1e-8 ||
            obstacle.rect.left > bounds.right + 1e-8 ||
            obstacle.rect.bottom < bounds.top - 1e-8 ||
            obstacle.rect.top > bounds.bottom + 1e-8
          )
            continue;
          found.set(obstacle.node.entityNumber, obstacle);
        }
      }
    }
    if (found.size > PHYSICAL_SCENE_LIMITS.obstacleCandidates)
      return { obstacles: [], overflow: true, examined };
    return { obstacles: [...found.values()], overflow: false, examined };
  }
}

const sceneLookups = new WeakMap<
  PhysicalBlueprintScene,
  {
    readonly index: ObstacleIndex;
    readonly nodeByNumber: ReadonlyMap<number, PhysicalBlueprintNode>;
    readonly portByKey: ReadonlyMap<string, PhysicalBlueprintPort>;
  }
>();

function sceneLookup(scene: PhysicalBlueprintScene) {
  let lookup = sceneLookups.get(scene);
  if (lookup === undefined) {
    lookup = {
      index: new ObstacleIndex(scene.nodes),
      nodeByNumber: new Map(scene.nodes.map((node) => [node.entityNumber, node])),
      portByKey: new Map(scene.ports.map((port) => [port.key, port])),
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

interface ContactExit {
  readonly anchor: PhysicalPoint;
  readonly outside: PhysicalPoint;
  readonly portKey: string;
}

function contactExit(
  lookup: ReturnType<typeof sceneLookup>,
  entityNumber: number,
  connector: number,
): ContactExit | undefined {
  const portKey = `${entityNumber}:${connector}`;
  const port = lookup.portByKey.get(portKey);
  if (port === undefined) return undefined;
  return {
    anchor: port.anchor,
    outside: port.escape,
    portKey,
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
  readonly heading: 0 | 1 | 2 | 3 | 4;
  readonly prefixActive: boolean;
  readonly length: number;
  readonly bends: number;
  readonly overlap: number;
  readonly path: readonly number[];
}

function better(left: QueueEntry, right: QueueEntry | undefined): boolean {
  return (
    right === undefined ||
    left.overlap < right.overlap - 1e-8 ||
    (Math.abs(left.overlap - right.overlap) < 1e-8 &&
      (left.length < right.length - 1e-8 ||
        (Math.abs(left.length - right.length) < 1e-8 && left.bends < right.bends)))
  );
}

function queueCompare(left: QueueEntry, right: QueueEntry): number {
  return (
    left.overlap - right.overlap ||
    left.length - right.length ||
    left.bends - right.bends ||
    left.point - right.point ||
    left.axis - right.axis ||
    left.heading - right.heading ||
    Number(right.prefixActive) - Number(left.prefixActive)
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

/** @internal Indexed route occupancy seam; not part of the public package API. */
export interface RouteReservation {
  readonly a: PhysicalPoint;
  readonly b: PhysicalPoint;
  readonly edgeId: string;
  readonly rootPortKey: string;
  readonly electricalGroupId?: string;
}

interface RouteReservationInterval {
  readonly reservation: RouteReservation;
  readonly low: number;
  readonly high: number;
}

interface RouteReservationBucket {
  readonly fixed: number;
  readonly intervals: RouteReservationInterval[];
  readonly prefixMaxHigh: number[];
}

/** Incremental orientation/ordinate/interval index for provisional route spans. */
/** @internal Indexed route occupancy seam; not part of the public package API. */
export class RouteReservationIndex {
  readonly #horizontal: RouteReservationBucket[] = [];
  readonly #vertical: RouteReservationBucket[] = [];
  readonly #byRoot = new Map<string, RouteReservation[]>();
  #indexWork = 0;

  constructor(reservations: readonly RouteReservation[] = []) {
    this.addAll(reservations);
  }

  addAll(reservations: readonly RouteReservation[]): number {
    const before = this.#indexWork;
    for (const reservation of reservations) this.add(reservation);
    return this.#indexWork - before;
  }

  rootReservations(rootPortKey: string): readonly RouteReservation[] {
    return this.#byRoot.get(rootPortKey) ?? [];
  }

  queryWithin(
    bounds: PhysicalRect,
    maxChecks: number,
  ): {
    readonly reservations: readonly RouteReservation[];
    readonly checks: number;
    readonly exhausted: boolean;
  } {
    const matches: RouteReservation[] = [];
    let checks = 0;
    const consume = (): boolean => {
      checks += 1;
      return checks > maxChecks;
    };
    const queryOrientation = (
      buckets: readonly RouteReservationBucket[],
      fixedLow: number,
      fixedHigh: number,
      intervalLow: number,
      intervalHigh: number,
    ): boolean => {
      let bucketIndex = 0;
      let bucketEnd = buckets.length;
      while (bucketIndex < bucketEnd) {
        const middle = (bucketIndex + bucketEnd) >>> 1;
        if (consume()) return false;
        if (buckets[middle]!.fixed < fixedLow - 1e-8) bucketIndex = middle + 1;
        else bucketEnd = middle;
      }
      for (; bucketIndex < buckets.length; bucketIndex += 1) {
        const bucket = buckets[bucketIndex]!;
        if (bucket.fixed > fixedHigh + 1e-8) break;
        if (consume()) return false;
        let start = 0;
        let end = bucket.intervals.length;
        while (start < end) {
          const middle = (start + end) >>> 1;
          if (consume()) return false;
          if (bucket.intervals[middle]!.low < intervalHigh - 1e-8) start = middle + 1;
          else end = middle;
        }
        for (let index = start - 1; index >= 0; index -= 1) {
          if (bucket.prefixMaxHigh[index]! <= intervalLow + 1e-8) break;
          if (consume()) return false;
          const interval = bucket.intervals[index]!;
          if (interval.high > intervalLow + 1e-8) matches.push(interval.reservation);
        }
      }
      return true;
    };
    if (
      !queryOrientation(this.#horizontal, bounds.top, bounds.bottom, bounds.left, bounds.right) ||
      !queryOrientation(this.#vertical, bounds.left, bounds.right, bounds.top, bounds.bottom)
    )
      return { reservations: matches, checks, exhausted: true };
    return { reservations: matches, checks, exhausted: false };
  }

  clear(): void {
    this.#horizontal.length = 0;
    this.#vertical.length = 0;
    this.#byRoot.clear();
    this.#indexWork = 0;
  }

  query(
    a: PhysicalPoint,
    b: PhysicalPoint,
    maxChecks: number,
  ): {
    readonly reservations: readonly RouteReservation[];
    readonly checks: number;
    readonly exhausted: boolean;
  } {
    const horizontal = Math.abs(a.y - b.y) <= 1e-8;
    const vertical = Math.abs(a.x - b.x) <= 1e-8;
    if ((!horizontal && !vertical) || (horizontal && vertical))
      return { reservations: [], checks: 0, exhausted: false };
    const fixed = horizontal ? a.y : a.x;
    const low = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const high = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const buckets = horizontal ? this.#horizontal : this.#vertical;
    const matches: RouteReservation[] = [];
    let checks = 0;
    const consume = (): boolean => {
      checks += 1;
      return checks > maxChecks;
    };
    let bucketLow = 0;
    let bucketHigh = buckets.length;
    while (bucketLow < bucketHigh) {
      const middle = (bucketLow + bucketHigh) >>> 1;
      if (consume()) return { reservations: matches, checks, exhausted: true };
      if (buckets[middle]!.fixed < fixed - 1e-8) bucketLow = middle + 1;
      else bucketHigh = middle;
    }
    for (let bucketIndex = bucketLow; bucketIndex < buckets.length; bucketIndex += 1) {
      const bucket = buckets[bucketIndex]!;
      if (bucket.fixed > fixed + 1e-8) break;
      if (consume()) return { reservations: matches, checks, exhausted: true };
      if (Math.abs(bucket.fixed - fixed) > 1e-8) continue;
      let intervalLow = 0;
      let intervalHigh = bucket.intervals.length;
      while (intervalLow < intervalHigh) {
        const middle = (intervalLow + intervalHigh) >>> 1;
        if (consume()) return { reservations: matches, checks, exhausted: true };
        if (bucket.intervals[middle]!.low < high - 1e-8) intervalLow = middle + 1;
        else intervalHigh = middle;
      }
      for (let index = intervalLow - 1; index >= 0; index -= 1) {
        if (bucket.prefixMaxHigh[index]! <= low + 1e-8) break;
        if (consume()) return { reservations: matches, checks, exhausted: true };
        const interval = bucket.intervals[index]!;
        if (interval.high > low + 1e-8) matches.push(interval.reservation);
      }
    }
    return { reservations: matches, checks, exhausted: false };
  }

  private add(reservation: RouteReservation): void {
    const horizontal = Math.abs(reservation.a.y - reservation.b.y) <= 1e-8;
    const vertical = Math.abs(reservation.a.x - reservation.b.x) <= 1e-8;
    if ((!horizontal && !vertical) || (horizontal && vertical)) return;
    const fixed = horizontal ? reservation.a.y : reservation.a.x;
    const interval: RouteReservationInterval = {
      reservation,
      low: horizontal
        ? Math.min(reservation.a.x, reservation.b.x)
        : Math.min(reservation.a.y, reservation.b.y),
      high: horizontal
        ? Math.max(reservation.a.x, reservation.b.x)
        : Math.max(reservation.a.y, reservation.b.y),
    };
    if (interval.high - interval.low <= 1e-8) return;
    const buckets = horizontal ? this.#horizontal : this.#vertical;
    let low = 0;
    let high = buckets.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      this.#indexWork += 1;
      if (buckets[middle]!.fixed < fixed - 1e-8) low = middle + 1;
      else high = middle;
    }
    let bucket: RouteReservationBucket | undefined;
    for (let index = low; index < buckets.length; index += 1) {
      const candidate = buckets[index]!;
      if (candidate.fixed > fixed + 1e-8) break;
      this.#indexWork += 1;
      if (Math.abs(candidate.fixed - fixed) <= 1e-8) {
        bucket = candidate;
        break;
      }
    }
    if (bucket === undefined) {
      bucket = { fixed, intervals: [], prefixMaxHigh: [] };
      buckets.splice(low, 0, bucket);
      this.#indexWork += 1;
    }
    let intervalLow = 0;
    let intervalHigh = bucket.intervals.length;
    while (intervalLow < intervalHigh) {
      const middle = (intervalLow + intervalHigh) >>> 1;
      this.#indexWork += 1;
      const current = bucket.intervals[middle]!;
      if (
        current.low < interval.low ||
        (current.low === interval.low && current.high <= interval.high)
      )
        intervalLow = middle + 1;
      else intervalHigh = middle;
    }
    bucket.intervals.splice(intervalLow, 0, interval);
    this.#indexWork += bucket.intervals.length - intervalLow;
    let prefixMax = intervalLow === 0 ? -Infinity : bucket.prefixMaxHigh[intervalLow - 1]!;
    for (let index = intervalLow; index < bucket.intervals.length; index += 1) {
      prefixMax = Math.max(prefixMax, bucket.intervals[index]!.high);
      bucket.prefixMaxHigh[index] = prefixMax;
      this.#indexWork += 1;
    }
    const rooted = this.#byRoot.get(reservation.rootPortKey) ?? [];
    rooted.push(reservation);
    this.#byRoot.set(reservation.rootPortKey, rooted);
    this.#indexWork += 1;
  }
}

type RouteHeading = 0 | 1 | 2 | 3 | 4;

function headingBetween(a: PhysicalPoint, b: PhysicalPoint): RouteHeading {
  if (Math.abs(a.y - b.y) < 1e-8) {
    if (b.x > a.x + 1e-8) return 1;
    if (b.x < a.x - 1e-8) return 2;
  }
  if (Math.abs(a.x - b.x) < 1e-8) {
    if (b.y < a.y - 1e-8) return 3;
    if (b.y > a.y + 1e-8) return 4;
  }
  return 0;
}

function oppositeHeading(heading: RouteHeading): RouteHeading {
  if (heading === 1) return 2;
  if (heading === 2) return 1;
  if (heading === 3) return 4;
  if (heading === 4) return 3;
  return 0;
}

function headingAxis(heading: RouteHeading): 0 | 1 | 2 {
  return heading === 1 || heading === 2 ? 1 : heading === 3 || heading === 4 ? 2 : 0;
}

function reservationCoversDirectedSegment(
  a: PhysicalPoint,
  b: PhysicalPoint,
  c: PhysicalPoint,
  d: PhysicalPoint,
): boolean {
  const routeHeading = headingBetween(a, b);
  if (routeHeading === 0 || routeHeading !== headingBetween(c, d)) return false;
  if (routeHeading === 1 || routeHeading === 2)
    return (
      Math.abs(a.y - c.y) < 1e-8 &&
      Math.abs(b.y - d.y) < 1e-8 &&
      Math.min(a.x, b.x) >= Math.min(c.x, d.x) - 1e-8 &&
      Math.max(a.x, b.x) <= Math.max(c.x, d.x) + 1e-8
    );
  return (
    Math.abs(a.x - c.x) < 1e-8 &&
    Math.abs(b.x - d.x) < 1e-8 &&
    Math.min(a.y, b.y) >= Math.min(c.y, d.y) - 1e-8 &&
    Math.max(a.y, b.y) <= Math.max(c.y, d.y) + 1e-8
  );
}

function collinearOverlapLength(
  a: PhysicalPoint,
  b: PhysicalPoint,
  c: PhysicalPoint,
  d: PhysicalPoint,
): number {
  if (Math.abs(a.y - b.y) < 1e-8 && Math.abs(c.y - d.y) < 1e-8 && Math.abs(a.y - c.y) < 1e-8)
    return Math.max(
      0,
      Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
        Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)),
    );
  if (Math.abs(a.x - b.x) < 1e-8 && Math.abs(c.x - d.x) < 1e-8 && Math.abs(a.x - c.x) < 1e-8)
    return Math.max(
      0,
      Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
        Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)),
    );
  return 0;
}

function reservationOverlap(
  a: PhysicalPoint,
  b: PhysicalPoint,
  reservations: RouteReservationIndex,
  maxChecks: number,
  rootPortKey: string,
  prefixActive: boolean,
): {
  readonly overlap: number;
  readonly checks: number;
  readonly exhausted: boolean;
  readonly rootedPrefix: boolean;
} {
  let overlap = 0;
  let rootedPrefix = false;
  const query = reservations.query(a, b, maxChecks);
  for (const reservation of query.reservations) {
    const length = collinearOverlapLength(a, b, reservation.a, reservation.b);
    if (length <= 1e-8) continue;
    if (
      prefixActive &&
      reservation.rootPortKey === rootPortKey &&
      reservationCoversDirectedSegment(a, b, reservation.a, reservation.b)
    ) {
      rootedPrefix = true;
      continue;
    }
    overlap += length;
  }
  return { overlap, checks: query.checks, exhausted: query.exhausted, rootedPrefix };
}

function* foreignContactConflictSteps(
  a: PhysicalPoint,
  b: PhysicalPoint,
  reservations: RouteReservationIndex,
  electricalGroupId: string | undefined,
  ownBendAtStart: boolean,
  ownBendAtEnd: boolean,
  maxChecks: number,
): Generator<
  number,
  { readonly conflict: boolean; readonly checks: number; readonly exhausted: boolean },
  void
> {
  const epsilon = 1e-7;
  const samePoint = (left: PhysicalPoint, right: PhysicalPoint): boolean =>
    Math.abs(left.x - right.x) <= 1e-8 && Math.abs(left.y - right.y) <= 1e-8;
  const segmentBounds = {
    left: Math.min(a.x, b.x) - epsilon,
    top: Math.min(a.y, b.y) - epsilon,
    right: Math.max(a.x, b.x) + epsilon,
    bottom: Math.max(a.y, b.y) + epsilon,
  };
  let checks = 0;
  const candidateQuery = reservations.queryWithin(segmentBounds, maxChecks);
  checks += candidateQuery.checks;
  if (candidateQuery.checks > 0) yield candidateQuery.checks;
  if (candidateQuery.exhausted) return { conflict: false, checks, exhausted: true };

  const contacts = new Map<string, PhysicalPoint>();
  const horizontal = Math.abs(a.y - b.y) <= 1e-8;
  for (const reservation of candidateQuery.reservations) {
    checks += 1;
    yield 1;
    if (checks > maxChecks) return { conflict: false, checks, exhausted: true };
    if (
      reservation.electricalGroupId !== undefined &&
      reservation.electricalGroupId === electricalGroupId
    )
      continue;
    const c = reservation.a;
    const d = reservation.b;
    const reservationHorizontal = Math.abs(c.y - d.y) <= 1e-8;
    let point: PhysicalPoint | undefined;
    if (horizontal !== reservationHorizontal) {
      const crossing = horizontal ? { x: c.x, y: a.y } : { x: a.x, y: c.y };
      const onHorizontal = (candidate: PhysicalPoint, start: PhysicalPoint, end: PhysicalPoint) =>
        candidate.x >= Math.min(start.x, end.x) - 1e-8 &&
        candidate.x <= Math.max(start.x, end.x) + 1e-8 &&
        Math.abs(candidate.y - start.y) <= 1e-8;
      const onVertical = (candidate: PhysicalPoint, start: PhysicalPoint, end: PhysicalPoint) =>
        candidate.y >= Math.min(start.y, end.y) - 1e-8 &&
        candidate.y <= Math.max(start.y, end.y) + 1e-8 &&
        Math.abs(candidate.x - start.x) <= 1e-8;
      if (
        (horizontal && onHorizontal(crossing, a, b) && onVertical(crossing, c, d)) ||
        (!horizontal && onVertical(crossing, a, b) && onHorizontal(crossing, c, d))
      )
        point = crossing;
    } else if (horizontal && Math.abs(a.y - c.y) <= 1e-8) {
      const low = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
      const high = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
      if (high >= low - 1e-8 && high - low <= 1e-8) point = { x: (low + high) / 2, y: a.y };
    } else if (!horizontal && Math.abs(a.x - c.x) <= 1e-8) {
      const low = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
      const high = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
      if (high >= low - 1e-8 && high - low <= 1e-8) point = { x: a.x, y: (low + high) / 2 };
    }
    if (point !== undefined) contacts.set(`${point.x}:${point.y}`, point);
  }

  for (const point of contacts.values()) {
    const pointQuery = reservations.queryWithin(
      {
        left: point.x - epsilon,
        top: point.y - epsilon,
        right: point.x + epsilon,
        bottom: point.y + epsilon,
      },
      maxChecks - checks,
    );
    checks += pointQuery.checks;
    if (pointQuery.checks > 0) yield pointQuery.checks;
    if (pointQuery.exhausted) return { conflict: false, checks, exhausted: true };
    const raysByGroup = new Map<string, Set<RouteHeading>>();
    for (const reservation of pointQuery.reservations) {
      checks += 1;
      yield 1;
      if (checks > maxChecks) return { conflict: false, checks, exhausted: true };
      const group = reservation.electricalGroupId;
      if (group === undefined || group === electricalGroupId) continue;
      const rays = raysByGroup.get(group) ?? new Set<RouteHeading>();
      for (const endpoint of [reservation.a, reservation.b]) {
        if (samePoint(endpoint, point)) continue;
        const heading = headingBetween(point, endpoint);
        if (heading !== 0) rays.add(heading);
      }
      raysByGroup.set(group, rays);
    }
    const ownBend =
      (samePoint(point, a) && ownBendAtStart) || (samePoint(point, b) && ownBendAtEnd);
    for (const rays of raysByGroup.values()) {
      const foreignStraight =
        (rays.size === 2 && rays.has(1) && rays.has(2)) ||
        (rays.size === 2 && rays.has(3) && rays.has(4));
      if (ownBend || !foreignStraight) return { conflict: true, checks, exhausted: false };
    }
  }
  return { conflict: false, checks, exhausted: false };
}

export interface PhysicalTrackBound {
  readonly id: string;
  readonly lower: number;
  readonly upper: number;
  readonly desired: number;
}

export interface PhysicalTrackOrder {
  readonly before: string;
  readonly after: string;
  readonly spacing: number;
}

export type PhysicalTrackPackingResult =
  | {
      readonly feasible: true;
      readonly positions: ReadonlyMap<string, number>;
      readonly work: number;
    }
  | {
      readonly feasible: false;
      readonly reason: 'invalid-bounds' | 'cycle' | 'infeasible' | 'budget';
      readonly conflicts: readonly string[];
      readonly work: number;
    };

/** Deterministic DAG lower/upper-bound solver for one corridor axis. */
function* solvePhysicalTrackPackingSteps(
  tracks: readonly PhysicalTrackBound[],
  orders: readonly PhysicalTrackOrder[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): Generator<number, PhysicalTrackPackingResult, void> {
  const byId = new Map<string, PhysicalTrackBound>();
  let work = 0;
  const budgetFailure = (): PhysicalTrackPackingResult => ({
    feasible: false,
    reason: 'budget',
    conflicts: tracks.map((track) => track.id),
    work,
  });
  for (const track of tracks) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    if (
      byId.has(track.id) ||
      !Number.isFinite(track.lower) ||
      !Number.isFinite(track.upper) ||
      !Number.isFinite(track.desired) ||
      track.lower > track.upper
    )
      return { feasible: false, reason: 'invalid-bounds', conflicts: [track.id], work: 1 };
    byId.set(track.id, track);
  }
  const predecessors = new Map<string, { id: string; spacing: number }[]>();
  const successors = new Map<string, { id: string; spacing: number }[]>();
  const indegree = new Map([...byId.keys()].map((id) => [id, 0]));
  for (const order of orders) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    if (
      !byId.has(order.before) ||
      !byId.has(order.after) ||
      order.before === order.after ||
      !Number.isFinite(order.spacing) ||
      order.spacing <= 0
    )
      return {
        feasible: false,
        reason: 'invalid-bounds',
        conflicts: [order.before, order.after],
        work,
      };
    const next = { id: order.after, spacing: order.spacing };
    const previous = { id: order.before, spacing: order.spacing };
    const nextList = successors.get(order.before) ?? [];
    nextList.push(next);
    successors.set(order.before, nextList);
    const previousList = predecessors.get(order.after) ?? [];
    previousList.push(previous);
    predecessors.set(order.after, previousList);
    indegree.set(order.after, indegree.get(order.after)! + 1);
  }
  const ready: string[] = [];
  let budgetExceeded = false;
  const pushReady = (id: string): void => {
    let index = ready.length;
    ready.push(id);
    while (index > 0) {
      work += 1;
      if (work > maxWork) {
        budgetExceeded = true;
        return;
      }
      const parent = Math.floor((index - 1) / 2);
      if (ready[parent]!.localeCompare(id) <= 0) break;
      ready[index] = ready[parent]!;
      index = parent;
    }
    ready[index] = id;
  };
  const popReady = (): string | undefined => {
    const first = ready[0];
    const last = ready.pop();
    if (first === undefined || last === undefined || ready.length === 0) return first;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      if (left >= ready.length) break;
      const right = left + 1;
      const child =
        right < ready.length && ready[right]!.localeCompare(ready[left]!) < 0 ? right : left;
      work += 1;
      if (work > maxWork) {
        budgetExceeded = true;
        return first;
      }
      if (last.localeCompare(ready[child]!) <= 0) break;
      ready[index] = ready[child]!;
      index = child;
    }
    ready[index] = last;
    return first;
  };
  for (const id of byId.keys()) {
    if (indegree.get(id) !== 0) continue;
    const before = work;
    pushReady(id);
    if (work > before) yield work - before;
    if (budgetExceeded) return budgetFailure();
  }
  const topological: string[] = [];
  while (ready.length > 0) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    const beforePop = work;
    const id = popReady()!;
    if (work > beforePop) yield work - beforePop;
    if (budgetExceeded) return budgetFailure();
    topological.push(id);
    for (const next of successors.get(id) ?? []) {
      work += 1;
      yield 1;
      if (work > maxWork) return budgetFailure();
      const degree = indegree.get(next.id)! - 1;
      indegree.set(next.id, degree);
      if (degree === 0) {
        const before = work;
        pushReady(next.id);
        if (work > before) yield work - before;
        if (budgetExceeded) return budgetFailure();
      }
    }
  }
  if (topological.length !== tracks.length)
    return {
      feasible: false,
      reason: 'cycle',
      conflicts: [...indegree]
        .filter(([, degree]) => degree > 0)
        .map(([id]) => id)
        .sort(),
      work,
    };

  const earliest = new Map<string, number>();
  for (const id of topological) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    const track = byId.get(id)!;
    let lower = track.lower;
    for (const previous of predecessors.get(id) ?? []) {
      work += 1;
      yield 1;
      if (work > maxWork) return budgetFailure();
      lower = Math.max(lower, earliest.get(previous.id)! + previous.spacing);
    }
    earliest.set(id, lower);
    if (lower > track.upper + 1e-8)
      return {
        feasible: false,
        reason: 'infeasible',
        conflicts: [id, ...(predecessors.get(id) ?? []).map((entry) => entry.id)],
        work,
      };
  }
  const latest = new Map<string, number>();
  for (const id of [...topological].reverse()) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    const track = byId.get(id)!;
    let upper = track.upper;
    for (const next of successors.get(id) ?? []) {
      work += 1;
      yield 1;
      if (work > maxWork) return budgetFailure();
      upper = Math.min(upper, latest.get(next.id)! - next.spacing);
    }
    latest.set(id, upper);
    if (earliest.get(id)! > upper + 1e-8)
      return {
        feasible: false,
        reason: 'infeasible',
        conflicts: [id, ...(successors.get(id) ?? []).map((entry) => entry.id)],
        work,
      };
  }
  const positions = new Map<string, number>();
  for (const id of topological) {
    work += 1;
    yield 1;
    if (work > maxWork) return budgetFailure();
    const track = byId.get(id)!;
    let lower = track.lower;
    for (const previous of predecessors.get(id) ?? []) {
      work += 1;
      yield 1;
      if (work > maxWork) return budgetFailure();
      lower = Math.max(lower, positions.get(previous.id)! + previous.spacing);
    }
    const upper = latest.get(id)!;
    positions.set(id, Math.min(upper, Math.max(lower, track.desired)));
  }
  return { feasible: true, positions, work };
}

export function solvePhysicalTrackPacking(
  tracks: readonly PhysicalTrackBound[],
  orders: readonly PhysicalTrackOrder[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): PhysicalTrackPackingResult {
  const solver = solvePhysicalTrackPackingSteps(tracks, orders, maxWork);
  while (true) {
    const step = solver.next();
    if (step.done) return step.value;
  }
}

function routeInteriorReservations(
  route: RoutedPhysicalEdge,
  edge: PhysicalBlueprintEdge,
  rootPortKey: string,
): readonly RouteReservation[] {
  if (route.points === undefined || route.points.length < 3) return [];
  const reservations: RouteReservation[] = [];
  for (let index = 2; index < route.points.length; index += 1) {
    reservations.push({
      a: route.points[index - 1]!,
      b: route.points[index]!,
      edgeId: route.edgeId,
      rootPortKey,
      ...(edge.electricalGroupId === undefined
        ? {}
        : { electricalGroupId: edge.electricalGroupId }),
    });
  }
  return reservations;
}

function simplifyRoutedPath(route: RoutedPhysicalEdge): RoutedPhysicalEdge {
  const points = route.points;
  if (points === undefined || points.length < 5) return route;
  const simplified = [points[0]!, points[1]!];
  for (let index = 2; index < points.length - 2; index += 1) {
    const next = points[index]!;
    while (simplified.length >= 3) {
      const a = simplified[simplified.length - 2]!;
      const b = simplified[simplified.length - 1]!;
      if (headingBetween(a, b) === 0 || headingBetween(a, b) !== headingBetween(b, next)) break;
      simplified.pop();
    }
    simplified.push(next);
  }
  simplified.push(points.at(-2)!, points.at(-1)!);
  return { ...route, points: simplified, bounds: pathBounds(simplified) };
}

function* commonRootedPrefixCutSteps(
  left: RoutedPhysicalEdge,
  right: RoutedPhysicalEdge,
  maxWork: number,
): Generator<
  number,
  { readonly point?: PhysicalPoint; readonly work: number; readonly exhausted: boolean },
  void
> {
  const a = left.points;
  const b = right.points;
  if (
    a === undefined ||
    b === undefined ||
    left.rootPortKey === undefined ||
    left.rootPortKey !== right.rootPortKey ||
    a.length < 3 ||
    b.length < 3
  )
    return { work: 0, exhausted: false };
  const samePoint = (first: PhysicalPoint, second: PhysicalPoint): boolean =>
    Math.abs(first.x - second.x) <= 1e-8 && Math.abs(first.y - second.y) <= 1e-8;
  let indexA = 2;
  let indexB = 2;
  let pointA = a[1]!;
  let pointB = b[1]!;
  if (maxWork <= 0) return { work: 0, exhausted: true };
  if (!samePoint(pointA, pointB)) {
    yield 1;
    return { work: 1, exhausted: false };
  }
  let sharedLength = 0;
  let work = 0;
  while (indexA < a.length && indexB < b.length) {
    if (work >= maxWork) return { work, exhausted: true };
    work += 1;
    yield 1;
    const endA = a[indexA]!;
    const endB = b[indexB]!;
    const headingA = headingBetween(pointA, endA);
    const headingB = headingBetween(pointB, endB);
    if (headingA === 0 || headingB === 0 || headingA !== headingB || !samePoint(pointA, pointB))
      return { ...(sharedLength > 1e-8 ? { point: pointA } : {}), work, exhausted: false };
    const distanceA = Math.abs(endA.x - pointA.x) + Math.abs(endA.y - pointA.y);
    const distanceB = Math.abs(endB.x - pointB.x) + Math.abs(endB.y - pointB.y);
    const step = Math.min(distanceA, distanceB);
    if (step <= 1e-8)
      return { ...(sharedLength > 1e-8 ? { point: pointA } : {}), work, exhausted: false };
    if (headingA === 1) pointA = { x: pointA.x + step, y: pointA.y };
    else if (headingA === 2) pointA = { x: pointA.x - step, y: pointA.y };
    else if (headingA === 3) pointA = { x: pointA.x, y: pointA.y - step };
    else pointA = { x: pointA.x, y: pointA.y + step };
    pointB = pointA;
    sharedLength += step;
    if (distanceA <= step + 1e-8) {
      indexA += 1;
      if (indexA >= a.length)
        return { ...(sharedLength > 1e-8 ? { point: pointA } : {}), work, exhausted: false };
      pointA = a[indexA - 1]!;
    }
    if (distanceB <= step + 1e-8) {
      indexB += 1;
      if (indexB >= b.length)
        return { ...(sharedLength > 1e-8 ? { point: pointB } : {}), work, exhausted: false };
      pointB = b[indexB - 1]!;
    }
  }
  return { ...(sharedLength > 1e-8 ? { point: pointA } : {}), work, exhausted: false };
}

function* insertRoutePointSteps(
  route: RoutedPhysicalEdge,
  point: PhysicalPoint,
  maxWork: number,
): Generator<
  number,
  { readonly route: RoutedPhysicalEdge; readonly work: number; readonly exhausted: boolean },
  void
> {
  const points = route.points;
  if (points === undefined) return { route, work: 0, exhausted: false };
  let work = 0;
  const equal = (a: PhysicalPoint, b: PhysicalPoint): boolean =>
    Math.abs(a.x - b.x) <= 1e-8 && Math.abs(a.y - b.y) <= 1e-8;
  for (const candidate of points) {
    if (work >= maxWork) return { route, work, exhausted: true };
    work += 1;
    yield 1;
    if (equal(candidate, point)) return { route, work, exhausted: false };
  }
  for (let index = 2; index < points.length; index += 1) {
    if (work >= maxWork) return { route, work, exhausted: true };
    work += 1;
    yield 1;
    const a = points[index - 1]!;
    const b = points[index]!;
    const onHorizontal =
      Math.abs(a.y - b.y) <= 1e-8 &&
      Math.abs(point.y - a.y) <= 1e-8 &&
      point.x > Math.min(a.x, b.x) + 1e-8 &&
      point.x < Math.max(a.x, b.x) - 1e-8;
    const onVertical =
      Math.abs(a.x - b.x) <= 1e-8 &&
      Math.abs(point.x - a.x) <= 1e-8 &&
      point.y > Math.min(a.y, b.y) + 1e-8 &&
      point.y < Math.max(a.y, b.y) - 1e-8;
    if (!onHorizontal && !onVertical) continue;
    const inserted = [...points.slice(0, index), point, ...points.slice(index)];
    if (inserted.length > maxWork - work) return { route, work, exhausted: true };
    work += inserted.length;
    yield inserted.length;
    return {
      route: { ...route, points: inserted, bounds: pathBounds(inserted) },
      work,
      exhausted: false,
    };
  }
  return { route, work, exhausted: false };
}

function* normalizeRootedRoutePrefixesSteps(
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number,
): Generator<
  number,
  {
    readonly routes: readonly RoutedPhysicalEdge[];
    readonly work: number;
    readonly exhausted: boolean;
  },
  void
> {
  let work = 0;
  const normalized: RoutedPhysicalEdge[] = [];
  for (const route of routes) {
    if (work >= maxWork) return { routes, work, exhausted: true };
    const pointCount = route.points?.length ?? 0;
    const simplifyWork = pointCount < 5 ? 1 : pointCount * 2 + 1;
    if (simplifyWork > maxWork - work) return { routes, work: maxWork, exhausted: true };
    work += simplifyWork;
    yield simplifyWork;
    normalized.push(simplifyRoutedPath(route));
  }
  const byRoot = new Map<string, number[]>();
  for (let index = 0; index < normalized.length; index += 1) {
    if (work >= maxWork) return { routes, work, exhausted: true };
    work += 1;
    yield 1;
    const route = normalized[index]!;
    if (route.rootPortKey === undefined || route.points === undefined) continue;
    const group = byRoot.get(route.rootPortKey) ?? [];
    group.push(index);
    byRoot.set(route.rootPortKey, group);
  }
  const cutsByRoute = new Map<number, PhysicalPoint[]>();
  for (const indices of byRoot.values()) {
    for (let left = 0; left < indices.length; left += 1) {
      for (let right = left + 1; right < indices.length; right += 1) {
        if (work >= maxWork) return { routes, work, exhausted: true };
        work += 1;
        yield 1;
        const leftIndex = indices[left]!;
        const rightIndex = indices[right]!;
        const result = yield* commonRootedPrefixCutSteps(
          normalized[leftIndex]!,
          normalized[rightIndex]!,
          maxWork - work,
        );
        work += result.work;
        if (result.exhausted) return { routes, work, exhausted: true };
        const cut = result.point;
        if (cut === undefined) continue;
        for (const routeIndex of [leftIndex, rightIndex]) {
          const cuts = cutsByRoute.get(routeIndex) ?? [];
          let duplicate = false;
          for (const candidate of cuts) {
            if (work >= maxWork) return { routes, work, exhausted: true };
            work += 1;
            yield 1;
            if (Math.abs(candidate.x - cut.x) <= 1e-8 && Math.abs(candidate.y - cut.y) <= 1e-8) {
              duplicate = true;
              break;
            }
          }
          if (!duplicate) cuts.push(cut);
          cutsByRoute.set(routeIndex, cuts);
        }
      }
    }
  }
  for (const [routeIndex, cuts] of cutsByRoute) {
    for (const cut of cuts) {
      const result = yield* insertRoutePointSteps(normalized[routeIndex]!, cut, maxWork - work);
      work += result.work;
      if (result.exhausted) return { routes, work, exhausted: true };
      normalized[routeIndex] = result.route;
    }
  }
  return { routes: normalized, work, exhausted: false };
}

function normalizeRootedRoutePrefixes(
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number,
): {
  readonly routes: readonly RoutedPhysicalEdge[];
  readonly work: number;
  readonly exhausted: boolean;
} {
  const normalization = normalizeRootedRoutePrefixesSteps(routes, maxWork);
  while (true) {
    const step = normalization.next();
    if (step.done) return step.value;
  }
}

interface RootedPathAnalysis {
  readonly sharedSegmentsByRoute: ReadonlyMap<string, ReadonlySet<number>>;
  readonly junctions: PhysicalBlueprintSceneLayout['junctions'];
}

interface RootedPathTrieNode {
  readonly point: PhysicalPoint;
  readonly children: Map<string, RootedPathTrieNode>;
  readonly routeIds: Set<string>;
  readonly segmentIndexByRoute: Map<string, number>;
}

function rootedPathAnalysis(routes: readonly RoutedPhysicalEdge[]): RootedPathAnalysis {
  const trieRoots = new Map<string, RootedPathTrieNode>();
  const sharedSegmentsByRoute = new Map<string, Set<number>>();
  const junctions = new Map<
    string,
    { point: PhysicalPoint; rootPortKey: string; edgeIds: Set<string> }
  >();
  const pointKey = (point: PhysicalPoint): string => `${point.x}:${point.y}`;
  for (const route of routes) {
    const points = route.points;
    const rootPortKey = route.rootPortKey;
    if (points === undefined || points.length < 3 || rootPortKey === undefined) continue;
    const rootPoint = points[1]!;
    let root = trieRoots.get(rootPortKey);
    if (root === undefined) {
      root = {
        point: rootPoint,
        children: new Map(),
        routeIds: new Set(),
        segmentIndexByRoute: new Map(),
      };
      trieRoots.set(rootPortKey, root);
    }
    root.routeIds.add(route.edgeId);
    let current = root;
    for (let index = 2; index < points.length; index += 1) {
      const a = points[index - 1]!;
      const b = points[index]!;
      const key = `${pointKey(a)}>${pointKey(b)}`;
      let child = current.children.get(key);
      if (child === undefined) {
        child = {
          point: b,
          children: new Map(),
          routeIds: new Set(),
          segmentIndexByRoute: new Map(),
        };
        current.children.set(key, child);
      }
      child.routeIds.add(route.edgeId);
      child.segmentIndexByRoute.set(route.edgeId, index);
      current = child;
    }
  }

  for (const [rootPortKey, root] of trieRoots) {
    const stack: {
      readonly node: RootedPathTrieNode;
      readonly isRoot: boolean;
      readonly exit: boolean;
    }[] = [{ node: root, isRoot: true, exit: false }];
    while (stack.length > 0) {
      const frame = stack.pop()!;
      const node = frame.node;
      if (frame.exit) {
        if (!frame.isRoot && node.children.size > 1) {
          const key = `${rootPortKey}:${pointKey(node.point)}`;
          const existing = junctions.get(key) ?? {
            point: node.point,
            rootPortKey,
            edgeIds: new Set<string>(),
          };
          for (const edgeId of node.routeIds) existing.edgeIds.add(edgeId);
          junctions.set(key, existing);
        }
        continue;
      }
      stack.push({ node, isRoot: frame.isRoot, exit: true });
      for (const child of node.children.values()) {
        if (child.routeIds.size > 1) {
          for (const [routeId, segmentIndex] of child.segmentIndexByRoute) {
            const indices = sharedSegmentsByRoute.get(routeId) ?? new Set<number>();
            indices.add(segmentIndex);
            sharedSegmentsByRoute.set(routeId, indices);
          }
        }
        stack.push({ node: child, isRoot: false, exit: false });
      }
    }
  }
  return {
    sharedSegmentsByRoute,
    junctions: [...junctions.values()].map((junction) => ({
      point: junction.point,
      rootPortKey: junction.rootPortKey,
      edgeIds: [...junction.edgeIds].sort(),
    })),
  };
}

/** Finds same-native-component junctions from the finished, simplified route geometry. */
function* derivePhysicalBlueprintJunctionsSteps(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
): Generator<
  number,
  {
    readonly junctions: PhysicalBlueprintSceneLayout['junctions'];
    readonly work: number;
  },
  void
> {
  interface Segment {
    readonly edgeId: string;
    readonly groupId: string;
    readonly a: PhysicalPoint;
    readonly b: PhysicalPoint;
    readonly horizontal: boolean;
  }
  interface EventGroup {
    readonly edgeIds: Set<string>;
    readonly rays: Set<'N' | 'E' | 'S' | 'W'>;
  }
  const edgeById = new Map(scene.edges.map((edge) => [edge.id, edge]));
  const segments: Segment[] = [];
  let work = 0;
  for (const route of routes) {
    const edge = edgeById.get(route.edgeId);
    if (edge?.electricalGroupId === undefined || route.points === undefined) continue;
    for (let index = 1; index < route.points.length; index += 1) {
      const a = route.points[index - 1]!;
      const b = route.points[index]!;
      if (samePhysicalPoint(a, b)) continue;
      segments.push({
        edgeId: route.edgeId,
        groupId: edge.electricalGroupId,
        a,
        b,
        horizontal: Math.abs(a.y - b.y) <= 1e-8,
      });
      work += 1;
      yield 1;
    }
  }
  const pointKey = (point: PhysicalPoint): string => `${point.x.toFixed(8)}:${point.y.toFixed(8)}`;
  const events = new Map<string, { point: PhysicalPoint; groups: Map<string, EventGroup> }>();
  const addSegmentAt = (segment: Segment, point: PhysicalPoint): void => {
    const key = pointKey(point);
    const event = events.get(key) ?? { point, groups: new Map<string, EventGroup>() };
    const group = event.groups.get(segment.groupId) ?? {
      edgeIds: new Set<string>(),
      rays: new Set<'N' | 'E' | 'S' | 'W'>(),
    };
    group.edgeIds.add(segment.edgeId);
    for (const endpoint of [segment.a, segment.b]) {
      if (samePhysicalPoint(endpoint, point)) continue;
      group.rays.add(
        Math.abs(endpoint.x - point.x) <= 1e-8
          ? endpoint.y < point.y
            ? 'N'
            : 'S'
          : endpoint.x < point.x
            ? 'W'
            : 'E',
      );
    }
    event.groups.set(segment.groupId, group);
    events.set(key, event);
  };
  const onSegment = (point: PhysicalPoint, segment: Segment): boolean =>
    segment.horizontal
      ? Math.abs(point.y - segment.a.y) <= 1e-8 &&
        point.x >= Math.min(segment.a.x, segment.b.x) - 1e-8 &&
        point.x <= Math.max(segment.a.x, segment.b.x) + 1e-8
      : Math.abs(point.x - segment.a.x) <= 1e-8 &&
        point.y >= Math.min(segment.a.y, segment.b.y) - 1e-8 &&
        point.y <= Math.max(segment.a.y, segment.b.y) + 1e-8;
  const eventAt = (a: Segment, b: Segment, point: PhysicalPoint): void => {
    addSegmentAt(a, point);
    addSegmentAt(b, point);
  };
  for (let left = 0; left < segments.length; left += 1) {
    const a = segments[left]!;
    for (let right = left + 1; right < segments.length; right += 1) {
      work += 1;
      yield 1;
      const b = segments[right]!;
      if (a.edgeId === b.edgeId || a.groupId !== b.groupId) continue;
      if (a.horizontal !== b.horizontal) {
        const horizontal = a.horizontal ? a : b;
        const vertical = a.horizontal ? b : a;
        const point = { x: vertical.a.x, y: horizontal.a.y };
        if (onSegment(point, horizontal) && onSegment(point, vertical)) eventAt(a, b, point);
        continue;
      }
      const sameOrdinate = a.horizontal
        ? Math.abs(a.a.y - b.a.y) <= 1e-8
        : Math.abs(a.a.x - b.a.x) <= 1e-8;
      if (!sameOrdinate) continue;
      const aLow = a.horizontal ? Math.min(a.a.x, a.b.x) : Math.min(a.a.y, a.b.y);
      const aHigh = a.horizontal ? Math.max(a.a.x, a.b.x) : Math.max(a.a.y, a.b.y);
      const bLow = b.horizontal ? Math.min(b.a.x, b.b.x) : Math.min(b.a.y, b.b.y);
      const bHigh = b.horizontal ? Math.max(b.a.x, b.b.x) : Math.max(b.a.y, b.b.y);
      const low = Math.max(aLow, bLow);
      const high = Math.min(aHigh, bHigh);
      if (high < low - 1e-8) continue;
      const pointOnTrack = (coordinate: number): PhysicalPoint =>
        a.horizontal ? { x: coordinate, y: a.a.y } : { x: a.a.x, y: coordinate };
      eventAt(a, b, pointOnTrack(low));
      if (high > low + 1e-8) eventAt(a, b, pointOnTrack(high));
      for (const point of [a.a, a.b, b.a, b.b])
        if (onSegment(point, a) && onSegment(point, b)) eventAt(a, b, point);
    }
  }
  const rootedByPoint = new Map(
    rootedPathAnalysis(routes).junctions.map((junction) => [pointKey(junction.point), junction]),
  );
  const portAnchors = new Set(scene.ports.map((port) => pointKey(port.anchor)));
  const junctions: NonNullable<PhysicalBlueprintSceneLayout['junctions'][number]>[] = [];
  for (const [key, event] of events) {
    work += 1;
    yield 1;
    if (portAnchors.has(key)) continue;
    const coveringGroups = [...event.groups.values()];
    if (coveringGroups.length !== 1) continue;
    const group = coveringGroups[0]!;
    if (group.edgeIds.size < 2 || group.rays.size < 3) continue;
    const rooted = rootedByPoint.get(key);
    junctions.push({
      point: event.point,
      ...(rooted === undefined ? {} : { rootPortKey: rooted.rootPortKey }),
      edgeIds: [...group.edgeIds].sort(),
    });
  }
  let sortWork = 0;
  junctions.sort((left, right) => {
    sortWork += 1;
    return left.point.x - right.point.x || left.point.y - right.point.y;
  });
  work += sortWork;
  if (sortWork > 0) yield sortWork;
  return { junctions, work };
}

export function derivePhysicalBlueprintJunctions(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
): PhysicalBlueprintSceneLayout['junctions'] {
  const derivation = derivePhysicalBlueprintJunctionsSteps(scene, routes);
  while (true) {
    const step = derivation.next();
    if (step.done) return step.value.junctions;
  }
}

function* derivePhysicalBlueprintCrossingsSteps(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  junctions: PhysicalBlueprintSceneLayout['junctions'],
): Generator<
  number,
  {
    readonly crossings: readonly PhysicalBlueprintCrossing[];
    readonly work: number;
    readonly truncated: boolean;
  },
  void
> {
  interface Segment {
    readonly edgeId: string;
    readonly groupId: string;
    readonly orientation: 'horizontal' | 'vertical';
    readonly a: PhysicalPoint;
    readonly b: PhysicalPoint;
  }
  const edgeById = new Map(scene.edges.map((edge) => [edge.id, edge]));
  const horizontalIndex = new RouteReservationIndex();
  const horizontalByReservation = new Map<RouteReservation, Segment>();
  const verticalSegments: Segment[] = [];
  const clearance = PHYSICAL_DISPLAY_GEOMETRY.crossingClearance;
  const protectedPoints = new Map<string, PhysicalPoint[]>();
  const cellKey = (point: PhysicalPoint): string =>
    `${Math.floor(point.x / clearance)}:${Math.floor(point.y / clearance)}`;
  const addProtectedPoint = (point: PhysicalPoint): void => {
    const key = cellKey(point);
    const points = protectedPoints.get(key) ?? [];
    points.push(point);
    protectedPoints.set(key, points);
  };
  let work = 0;
  const limit = PHYSICAL_SCENE_LIMITS.crossingWork;
  for (const point of [
    ...junctions.map(({ point }) => point),
    ...scene.ports.flatMap((port) => [port.anchor, port.escape]),
  ]) {
    if (work >= limit) return { crossings: [], work, truncated: true };
    addProtectedPoint(point);
    work += 1;
    yield 1;
  }
  for (const route of routes) {
    const edge = edgeById.get(route.edgeId);
    if (edge?.electricalGroupId === undefined || route.points === undefined) continue;
    for (let index = 1; index < route.points.length; index += 1) {
      if (work >= limit) return { crossings: [], work, truncated: true };
      const a = route.points[index - 1]!;
      const b = route.points[index]!;
      work += 1;
      yield 1;
      if (samePhysicalPoint(a, b)) continue;
      const horizontal = Math.abs(a.y - b.y) <= 1e-8;
      const vertical = Math.abs(a.x - b.x) <= 1e-8;
      if ((!horizontal && !vertical) || (horizontal && vertical)) continue;
      // The first and last segments are the physical contact stubs.
      if (index === 1 || index === route.points.length - 1) continue;
      const segment: Segment = {
        edgeId: route.edgeId,
        groupId: edge.electricalGroupId,
        orientation: horizontal ? 'horizontal' : 'vertical',
        a,
        b,
      };
      if (horizontal) {
        const reservation: RouteReservation = {
          a,
          b,
          edgeId: route.edgeId,
          rootPortKey: route.rootPortKey ?? '',
          electricalGroupId: edge.electricalGroupId,
        };
        const indexWork = horizontalIndex.addAll([reservation]);
        work += indexWork;
        horizontalByReservation.set(reservation, segment);
        if (indexWork > 0) yield indexWork;
      } else verticalSegments.push(segment);
    }
  }

  const nearProtectedPoint = (
    point: PhysicalPoint,
    maxChecks: number,
  ): { readonly near: boolean; readonly work: number; readonly exhausted: boolean } => {
    const column = Math.floor(point.x / clearance);
    const row = Math.floor(point.y / clearance);
    let checks = 0;
    for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1)
      for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
        if (checks >= maxChecks) return { near: false, work: checks, exhausted: true };
        checks += 1;
        for (const protectedPoint of protectedPoints.get(
          `${column + columnOffset}:${row + rowOffset}`,
        ) ?? []) {
          if (checks >= maxChecks) return { near: false, work: checks, exhausted: true };
          checks += 1;
          if (
            Math.abs(protectedPoint.x - point.x) <= clearance &&
            Math.abs(protectedPoint.y - point.y) <= clearance
          )
            return { near: true, work: checks, exhausted: false };
        }
      }
    return { near: false, work: checks, exhausted: false };
  };
  const candidates = new Map<string, PhysicalBlueprintCrossing>();
  let truncated = false;
  for (const vertical of verticalSegments) {
    const lowY = Math.min(vertical.a.y, vertical.b.y);
    const highY = Math.max(vertical.a.y, vertical.b.y);
    if (highY - lowY <= 2 * clearance) continue;
    const epsilon = 1e-7;
    const query = horizontalIndex.queryWithin(
      {
        left: vertical.a.x - epsilon,
        top: lowY + epsilon,
        right: vertical.a.x + epsilon,
        bottom: highY - epsilon,
      },
      Math.min(limit - work, PHYSICAL_SCENE_LIMITS.crossingQueryWorkSlice),
    );
    work += query.checks;
    if (query.checks > 0) yield query.checks;
    if (query.exhausted) {
      truncated = true;
      break;
    }
    for (const reservation of query.reservations) {
      if (work >= limit) {
        truncated = true;
        break;
      }
      work += 1;
      yield 1;
      const horizontal = horizontalByReservation.get(reservation);
      if (
        horizontal === undefined ||
        horizontal.edgeId === vertical.edgeId ||
        horizontal.groupId === vertical.groupId
      )
        continue;
      const point = { x: vertical.a.x, y: horizontal.a.y };
      const horizontalLow = Math.min(horizontal.a.x, horizontal.b.x);
      const horizontalHigh = Math.max(horizontal.a.x, horizontal.b.x);
      const horizontalClearance = Math.min(point.x - horizontalLow, horizontalHigh - point.x);
      const verticalClearance = Math.min(point.y - lowY, highY - point.y);
      if (horizontalClearance <= clearance || verticalClearance <= clearance) continue;
      const protectedCheck = nearProtectedPoint(point, limit - work);
      work += protectedCheck.work;
      if (protectedCheck.work > 0) yield protectedCheck.work;
      if (protectedCheck.exhausted) {
        truncated = true;
        break;
      }
      if (protectedCheck.near) continue;

      const horizontalKey = `${horizontal.groupId}\u0000${horizontal.edgeId}`;
      const verticalKey = `${vertical.groupId}\u0000${vertical.edgeId}`;
      const over = horizontalKey < verticalKey ? horizontal : vertical;
      const under = over === horizontal ? vertical : horizontal;
      const crossing: PhysicalBlueprintCrossing = {
        point,
        overEdgeId: over.edgeId,
        underEdgeId: under.edgeId,
        underOrientation: under.orientation,
        underClearance: under === horizontal ? horizontalClearance : verticalClearance,
        overClearance: over === horizontal ? horizontalClearance : verticalClearance,
      };
      candidates.set(
        `${point.x.toFixed(8)}:${point.y.toFixed(8)}:${under.edgeId}:${over.edgeId}`,
        crossing,
      );
      if (candidates.size >= PHYSICAL_SCENE_LIMITS.crossingCandidates) {
        truncated = true;
        break;
      }
    }
    if (truncated) break;
  }
  let sortWork = 0;
  const crossings = [...candidates.values()].sort((left, right) => {
    sortWork += 1;
    return (
      left.point.x - right.point.x ||
      left.point.y - right.point.y ||
      left.underEdgeId.localeCompare(right.underEdgeId) ||
      left.overEdgeId.localeCompare(right.overEdgeId)
    );
  });
  work += sortWork;
  if (sortWork > 0) yield sortWork;
  return { crossings, work, truncated };
}

export function derivePhysicalBlueprintCrossings(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  junctions: PhysicalBlueprintSceneLayout['junctions'] = [],
): readonly PhysicalBlueprintCrossing[] {
  const derivation = derivePhysicalBlueprintCrossingsSteps(scene, routes, junctions);
  while (true) {
    const step = derivation.next();
    if (step.done) return step.value.crossings;
  }
}

function samePhysicalPoint(a: PhysicalPoint, b: PhysicalPoint): boolean {
  return Math.abs(a.x - b.x) <= 1e-8 && Math.abs(a.y - b.y) <= 1e-8;
}

/** Bounded orthogonal route around nearby bodies; endpoints are explicitly approximate. */
function* routePhysicalBlueprintEdgeDomainSteps(
  scene: PhysicalBlueprintScene,
  edge: PhysicalBlueprintEdge,
  maxExpansions = PHYSICAL_SCENE_LIMITS.searchExpansions,
  reservations: readonly RouteReservation[] | RouteReservationIndex = [],
  maxWork: number = PHYSICAL_SCENE_LIMITS.sceneRouteWork,
  rootPortKey = `${edge.from.entityNumber}:${edge.from.connector}`,
  searchBounds?: PhysicalRect,
  clearanceBoundaryCandidates = true,
): Generator<number, RoutedPhysicalEdge, void> {
  const reservationIndex =
    reservations instanceof RouteReservationIndex
      ? reservations
      : new RouteReservationIndex(reservations);
  const rootIsTarget = rootPortKey === `${edge.to.entityNumber}:${edge.to.connector}`;
  const routeEdge = rootIsTarget ? { ...edge, from: edge.to, to: edge.from } : edge;
  if (!scene.displayGeometrySupported)
    return {
      edgeId: edge.id,
      rootPortKey,
      approximateAnchors: true,
      unresolvedReason: 'unsupported-display-geometry',
      work: 0,
    };
  const lookup = sceneLookup(scene);
  const nodeByNumber = lookup.nodeByNumber;
  const from = nodeByNumber.get(routeEdge.from.entityNumber);
  const to = nodeByNumber.get(routeEdge.to.entityNumber);
  if (from === undefined || to === undefined)
    return { edgeId: edge.id, approximateAnchors: true, unresolvedReason: 'blocked', work: 0 };
  const startContact = contactExit(lookup, routeEdge.from.entityNumber, routeEdge.from.connector);
  const endContact = contactExit(lookup, routeEdge.to.entityNumber, routeEdge.to.connector);
  if (startContact === undefined || endContact === undefined)
    return {
      edgeId: edge.id,
      rootPortKey,
      approximateAnchors: true,
      unresolvedReason: 'blocked-escape',
      work: 0,
    };
  const start = startContact.outside;
  const end = endContact.outside;
  const localRouteBounds = {
    left: Math.min(start.x, end.x) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    top: Math.min(start.y, end.y) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    right: Math.max(start.x, end.x) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
    bottom: Math.max(start.y, end.y) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
  };
  const routeBounds = searchBounds ?? localRouteBounds;
  const queried = lookup.index.query(
    routeBounds,
    Math.min(maxWork, PHYSICAL_SCENE_LIMITS.obstacleIndexChecks),
  );
  let candidateObstacleChecks = 0;
  let obstacleChecks = 0;
  let reservationChecks = 0;
  let routeCandidates = 0;
  let searchExpansions = 0;
  const work = (): number =>
    queried.examined +
    candidateObstacleChecks +
    obstacleChecks +
    reservationChecks +
    routeCandidates +
    searchExpansions;
  const unresolved = (
    reason: NonNullable<RoutedPhysicalEdge['unresolvedReason']>,
  ): RoutedPhysicalEdge => ({
    edgeId: edge.id,
    rootPortKey,
    approximateAnchors: true,
    unresolvedReason: reason,
    work: work(),
    obstacleIndexChecks: queried.examined,
    candidateObstacleChecks,
    obstacleChecks,
    reservationChecks,
    routeCandidates,
    searchExpansions,
  });
  yield queried.examined;
  if (queried.overflow)
    return unresolved(queried.examined >= maxWork ? 'route-complexity-limit' : 'obstacle-budget');
  const obstacleEntries = queried.obstacles.map(({ node, rect }) => ({
    entityNumber: node.entityNumber,
    rect: expand(rect, PHYSICAL_SCENE_LIMITS.routeClearanceTiles),
  }));
  const obstacles = obstacleEntries.map(({ rect }) => rect);
  for (const obstacle of obstacleEntries) {
    if (work() >= maxWork) return unresolved('route-complexity-limit');
    candidateObstacleChecks += 1;
    yield 1;
    if (containsInterior(obstacle.rect, start) || containsInterior(obstacle.rect, end))
      return unresolved('blocked-escape');
    if (
      (obstacle.entityNumber !== routeEdge.from.entityNumber &&
        segmentIntersectsInterior(startContact.anchor, start, obstacle.rect)) ||
      (obstacle.entityNumber !== routeEdge.to.entityNumber &&
        segmentIntersectsInterior(end, endContact.anchor, obstacle.rect))
    )
      return unresolved('blocked-escape');
  }
  const sourceHeading = headingBetween(startContact.anchor, start);
  const targetHeading = headingBetween(endContact.anchor, end);
  const directHeading = headingBetween(start, end);
  if (
    (Math.abs(start.x - end.x) < 1e-8 || Math.abs(start.y - end.y) < 1e-8) &&
    directHeading !== 0 &&
    directHeading !== oppositeHeading(sourceHeading) &&
    directHeading !== targetHeading
  ) {
    let clear = true;
    for (const rect of obstacles) {
      if (work() >= maxWork) return unresolved('route-complexity-limit');
      obstacleChecks += 1;
      yield 1;
      if (segmentIntersectsInterior(start, end, rect)) {
        clear = false;
        break;
      }
    }
    const reservation = reservationOverlap(
      start,
      end,
      reservationIndex,
      maxWork - work(),
      rootPortKey,
      true,
    );
    reservationChecks += reservation.checks;
    yield reservation.checks;
    if (reservation.exhausted) return unresolved('route-complexity-limit');
    if (
      obstacleChecks <= PHYSICAL_SCENE_LIMITS.segmentChecks &&
      clear &&
      reservation.overlap === 0
    ) {
      routeCandidates = 2;
      const points = [startContact.anchor, start, end, endContact.anchor];
      return {
        edgeId: edge.id,
        rootPortKey,
        points,
        bounds: pathBounds(points),
        approximateAnchors: true,
        work: work(),
        obstacleIndexChecks: queried.examined,
        candidateObstacleChecks,
        obstacleChecks,
        reservationChecks,
        routeCandidates,
        searchExpansions,
      };
    }
  }
  if (obstacles.length > PHYSICAL_SCENE_LIMITS.obstacleCandidates)
    return unresolved('obstacle-budget');

  const spacing = PHYSICAL_DISPLAY_GEOMETRY.trackSpacing;
  const candidates: PhysicalPoint[] = [];
  const candidateKeys = new Set<string>();
  let candidateLimitExceeded = false;
  const addCandidate = (point: PhysicalPoint): void => {
    if (
      candidateLimitExceeded ||
      point.x < routeBounds.left - 1e-8 ||
      point.x > routeBounds.right + 1e-8 ||
      point.y < routeBounds.top - 1e-8 ||
      point.y > routeBounds.bottom + 1e-8
    )
      return;
    const key = `${point.x}:${point.y}`;
    if (candidateKeys.has(key)) return;
    if (candidates.length >= PHYSICAL_SCENE_LIMITS.routeCandidatePoints) {
      candidateLimitExceeded = true;
      return;
    }
    candidateKeys.add(key);
    candidates.push(point);
    routeCandidates += 1;
  };
  const initialCandidateCount = routeCandidates;
  addCandidate(start);
  addCandidate(end);
  yield routeCandidates - initialCandidateCount;
  for (const offset of [-2 * spacing, -spacing, spacing, 2 * spacing]) {
    const before = routeCandidates;
    addCandidate({ x: start.x + offset, y: start.y });
    addCandidate({ x: end.x + offset, y: end.y });
    addCandidate({ x: start.x, y: start.y + offset });
    addCandidate({ x: end.x, y: end.y + offset });
    if (routeCandidates > before) yield routeCandidates - before;
  }
  for (const rect of obstacles) {
    if (work() >= maxWork) return unresolved('route-complexity-limit');
    const before = routeCandidates;
    const left = rect.left - spacing;
    const right = rect.right + spacing;
    const top = rect.top - spacing;
    const bottom = rect.bottom + spacing;
    for (const point of [
      { x: left, y: top },
      { x: left, y: bottom },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: start.y },
      { x: left, y: end.y },
      { x: right, y: start.y },
      { x: right, y: end.y },
      { x: start.x, y: top },
      { x: start.x, y: bottom },
      { x: end.x, y: top },
      { x: end.x, y: bottom },
    ])
      addCandidate(point);
    const blocksDirectRun =
      (Math.abs(start.y - end.y) <= 1e-8 &&
        rect.top < start.y - 1e-8 &&
        rect.bottom > start.y + 1e-8 &&
        rect.left < Math.max(start.x, end.x) - 1e-8 &&
        rect.right > Math.min(start.x, end.x) + 1e-8) ||
      (Math.abs(start.x - end.x) <= 1e-8 &&
        rect.left < start.x - 1e-8 &&
        rect.right > start.x + 1e-8 &&
        rect.top < Math.max(start.y, end.y) - 1e-8 &&
        rect.bottom > Math.min(start.y, end.y) + 1e-8);
    if (clearanceBoundaryCandidates && blocksDirectRun) {
      for (const x of [rect.left, rect.right]) {
        for (const y of [rect.top, rect.bottom]) addCandidate({ x, y });
        for (const y of [start.y, end.y]) addCandidate({ x, y });
      }
      for (const y of [rect.top, rect.bottom])
        for (const x of [start.x, end.x]) addCandidate({ x, y });
    }
    if (routeCandidates > before) yield routeCandidates - before;
    if (candidateLimitExceeded) return unresolved('route-complexity-limit');
  }
  const parallelOffset = PHYSICAL_DISPLAY_GEOMETRY.trackSpacing;
  const nearbyReservations = reservationIndex.queryWithin(
    expand(routeBounds, parallelOffset),
    maxWork - work(),
  );
  reservationChecks += nearbyReservations.checks;
  if (nearbyReservations.exhausted) return unresolved('route-complexity-limit');
  for (const reservation of nearbyReservations.reservations) {
    if (work() >= maxWork) return unresolved('route-complexity-limit');
    const before = routeCandidates;
    reservationChecks += 1;
    addCandidate(reservation.a);
    addCandidate(reservation.b);
    const horizontal = Math.abs(reservation.a.y - reservation.b.y) <= 1e-8;
    const low = horizontal
      ? Math.min(reservation.a.x, reservation.b.x)
      : Math.min(reservation.a.y, reservation.b.y);
    const high = horizontal
      ? Math.max(reservation.a.x, reservation.b.x)
      : Math.max(reservation.a.y, reservation.b.y);
    const projections = horizontal
      ? [start.x, end.x]
          .filter((x) => x >= low - 1e-8 && x <= high + 1e-8)
          .map((x) => ({ x, y: reservation.a.y }))
      : [start.y, end.y]
          .filter((y) => y >= low - 1e-8 && y <= high + 1e-8)
          .map((y) => ({ x: reservation.a.x, y }));
    for (const point of [reservation.a, reservation.b, ...projections]) {
      for (const sign of [-1, 1]) {
        addCandidate(
          horizontal
            ? { x: point.x, y: point.y + sign * parallelOffset }
            : { x: point.x + sign * parallelOffset, y: point.y },
        );
      }
    }
    if (
      reservation.electricalGroupId === undefined ||
      reservation.electricalGroupId !== edge.electricalGroupId
    )
      for (const point of [reservation.a, reservation.b])
        for (const xSign of [-1, 1])
          for (const ySign of [-1, 1]) {
            const corner = {
              x: point.x + xSign * parallelOffset,
              y: point.y + ySign * parallelOffset,
            };
            addCandidate(corner);
            addCandidate({ x: corner.x, y: start.y });
            addCandidate({ x: corner.x, y: end.y });
            addCandidate({ x: start.x, y: corner.y });
            addCandidate({ x: end.x, y: corner.y });
          }
    if (routeCandidates > before) yield routeCandidates - before;
    if (candidateLimitExceeded) return unresolved('route-complexity-limit');
  }
  yield nearbyReservations.checks;
  if (work() >= maxWork) return unresolved('route-complexity-limit');
  const points: PhysicalPoint[] = [];
  const pointIds = new Map<string, number>();
  for (const point of candidates) {
    let blocked = false;
    for (const rect of obstacles) {
      if (work() >= maxWork) return unresolved('route-complexity-limit');
      candidateObstacleChecks += 1;
      yield 1;
      if (containsInterior(rect, point)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    pointIds.set(`${point.x}:${point.y}`, points.length);
    points.push(point);
  }
  const startId = pointIds.get(`${start.x}:${start.y}`);
  const endId = pointIds.get(`${end.x}:${end.y}`);
  if (startId === undefined || endId === undefined)
    return { edgeId: edge.id, approximateAnchors: true, unresolvedReason: 'blocked', work: 0 };

  const rowByY = new Map<number, number[]>();
  const columnByX = new Map<number, number[]>();
  for (let index = 0; index < points.length; index += 1) {
    routeCandidates += 1;
    yield 1;
    const point = points[index]!;
    const row = rowByY.get(point.y) ?? [];
    row.push(index);
    rowByY.set(point.y, row);
    const column = columnByX.get(point.x) ?? [];
    column.push(index);
    columnByX.set(point.x, column);
  }
  for (const row of rowByY.values()) {
    let comparisons = 0;
    row.sort((a, b) => {
      comparisons += 1;
      return points[a]!.x - points[b]!.x;
    });
    routeCandidates += comparisons;
    if (comparisons > 0) yield comparisons;
  }
  for (const column of columnByX.values()) {
    let comparisons = 0;
    column.sort((a, b) => {
      comparisons += 1;
      return points[a]!.y - points[b]!.y;
    });
    routeCandidates += comparisons;
    if (comparisons > 0) yield comparisons;
  }
  const neighbors = new Map<
    number,
    { index: number; axis: 1 | 2; heading: RouteHeading; distance: number }[]
  >();
  let segmentChecks = 0;
  let graphBudgetExceeded = false;
  const connectAdjacent = function* (
    groups: Iterable<number[]>,
    axis: 1 | 2,
  ): Generator<number, void, void> {
    for (const group of groups) {
      for (let i = 0; i + 1 < group.length; i += 1) {
        if (segmentChecks >= PHYSICAL_SCENE_LIMITS.segmentChecks || work() >= maxWork) {
          graphBudgetExceeded = true;
          return;
        }
        routeCandidates += 1;
        yield 1;
        if (work() + obstacles.length > maxWork) {
          graphBudgetExceeded = true;
          return;
        }
        const a = group[i]!;
        const b = group[i + 1]!;
        let blocked = false;
        for (const rect of obstacles) {
          if (work() >= maxWork) {
            graphBudgetExceeded = true;
            return;
          }
          segmentChecks += 1;
          obstacleChecks = segmentChecks;
          yield 1;
          if (segmentIntersectsInterior(points[a]!, points[b]!, rect)) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        const distance = Math.abs(
          axis === 1 ? points[b]!.x - points[a]!.x : points[b]!.y - points[a]!.y,
        );
        const headingAB = headingBetween(points[a]!, points[b]!);
        const headingBA = oppositeHeading(headingAB);
        neighbors.set(a, [
          ...(neighbors.get(a) ?? []),
          { index: b, axis, heading: headingAB, distance },
        ]);
        neighbors.set(b, [
          ...(neighbors.get(b) ?? []),
          { index: a, axis, heading: headingBA, distance },
        ]);
      }
      if (graphBudgetExceeded) return;
    }
  };
  yield* connectAdjacent(rowByY.values(), 1);
  if (!graphBudgetExceeded) yield* connectAdjacent(columnByX.values(), 2);
  if (graphBudgetExceeded) return unresolved('route-complexity-limit');

  const best = new Map<string, QueueEntry>();
  const initial: QueueEntry = {
    point: startId,
    axis: headingAxis(sourceHeading),
    heading: sourceHeading,
    prefixActive: true,
    length: 0,
    bends: 0,
    overlap: 0,
    path: [startId],
  };
  const queue: QueueEntry[] = [];
  queuePush(queue, initial);
  best.set(`${startId}:${initial.axis}:${initial.heading}:1`, initial);
  let searchBudgetExceeded = false;
  let solution: QueueEntry | undefined;
  while (queue.length > 0 && searchExpansions < maxExpansions && work() < maxWork) {
    const current = queuePop(queue)!;
    searchExpansions += 1;
    yield 1;
    if (
      best.get(
        `${current.point}:${current.axis}:${current.heading}:${Number(current.prefixActive)}`,
      ) !== current
    )
      continue;
    if (current.point === endId) {
      solution = current;
      break;
    }
    for (const neighbor of neighbors.get(current.point) ?? []) {
      if (neighbor.heading === oppositeHeading(current.heading)) continue;
      if (neighbor.index === endId && neighbor.heading === targetHeading) continue;
      if (work() >= maxWork) {
        searchBudgetExceeded = true;
        break;
      }
      routeCandidates += 1;
      yield 1;
      const reservation = reservationOverlap(
        points[current.point]!,
        points[neighbor.index]!,
        reservationIndex,
        maxWork - work(),
        rootPortKey,
        current.prefixActive,
      );
      reservationChecks += reservation.checks;
      yield reservation.checks;
      if (reservation.exhausted) {
        searchBudgetExceeded = true;
        break;
      }
      if (reservation.overlap > 1e-8) continue;
      const foreignContact = yield* foreignContactConflictSteps(
        points[current.point]!,
        points[neighbor.index]!,
        reservationIndex,
        edge.electricalGroupId,
        current.heading !== neighbor.heading,
        neighbor.index === endId && neighbor.heading !== oppositeHeading(targetHeading),
        maxWork - work(),
      );
      reservationChecks += foreignContact.checks;
      if (foreignContact.exhausted) {
        searchBudgetExceeded = true;
        break;
      }
      if (foreignContact.conflict) continue;
      const next: QueueEntry = {
        point: neighbor.index,
        axis: neighbor.axis,
        heading: neighbor.heading,
        prefixActive: current.prefixActive && reservation.rootedPrefix,
        length: current.length + neighbor.distance,
        bends: current.bends + (current.axis !== 0 && current.axis !== neighbor.axis ? 1 : 0),
        overlap: current.overlap + reservation.overlap,
        path: [...current.path, neighbor.index],
      };
      const key = `${next.point}:${next.axis}:${next.heading}:${Number(next.prefixActive)}`;
      if (!better(next, best.get(key))) continue;
      best.set(key, next);
      queuePush(queue, next);
    }
    if (searchBudgetExceeded) break;
  }
  if (solution === undefined)
    return unresolved(
      searchBudgetExceeded
        ? 'route-complexity-limit'
        : queue.length > 0
          ? 'search-budget'
          : 'blocked',
    );
  if (solution.overlap > 1e-8) return unresolved('congested');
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
    rootPortKey,
    points: routedPoints,
    bounds: pathBounds(routedPoints),
    approximateAnchors: true,
    work: work(),
    obstacleIndexChecks: queried.examined,
    candidateObstacleChecks,
    obstacleChecks,
    reservationChecks,
    routeCandidates,
    searchExpansions,
  };
}

function* routePhysicalBlueprintEdgeSteps(
  scene: PhysicalBlueprintScene,
  edge: PhysicalBlueprintEdge,
  maxExpansions = PHYSICAL_SCENE_LIMITS.searchExpansions,
  reservations: readonly RouteReservation[] | RouteReservationIndex = [],
  maxWork: number = PHYSICAL_SCENE_LIMITS.sceneRouteWork,
  rootPortKey = `${edge.from.entityNumber}:${edge.from.connector}`,
  clearanceBoundaryCandidates = true,
): Generator<number, RoutedPhysicalEdge, void> {
  const reservationIndex =
    reservations instanceof RouteReservationIndex
      ? reservations
      : new RouteReservationIndex(reservations);
  let local = yield* routePhysicalBlueprintEdgeDomainSteps(
    scene,
    edge,
    maxExpansions,
    reservationIndex,
    maxWork,
    rootPortKey,
    undefined,
    clearanceBoundaryCandidates,
  );
  if (local.unresolvedReason === 'blocked' && clearanceBoundaryCandidates) {
    const remaining = maxWork - local.work;
    if (remaining > 0) {
      const legacy = yield* routePhysicalBlueprintEdgeDomainSteps(
        scene,
        edge,
        maxExpansions,
        reservationIndex,
        remaining,
        rootPortKey,
        undefined,
        false,
      );
      local = {
        ...legacy,
        work: local.work + legacy.work,
        obstacleIndexChecks: (local.obstacleIndexChecks ?? 0) + (legacy.obstacleIndexChecks ?? 0),
        candidateObstacleChecks:
          (local.candidateObstacleChecks ?? 0) + (legacy.candidateObstacleChecks ?? 0),
        obstacleChecks: (local.obstacleChecks ?? 0) + (legacy.obstacleChecks ?? 0),
        reservationChecks: (local.reservationChecks ?? 0) + (legacy.reservationChecks ?? 0),
        routeCandidates: (local.routeCandidates ?? 0) + (legacy.routeCandidates ?? 0),
        searchExpansions: (local.searchExpansions ?? 0) + (legacy.searchExpansions ?? 0),
      };
    }
  }
  if (local.points !== undefined || local.unresolvedReason !== 'blocked') return local;

  const remainingWork = maxWork - local.work;
  if (remainingWork <= 0) return local;
  const lookup = sceneLookup(scene);
  const start = contactExit(lookup, edge.from.entityNumber, edge.from.connector)?.outside;
  const end = contactExit(lookup, edge.to.entityNumber, edge.to.connector)?.outside;
  if (start === undefined || end === undefined) return local;
  const localBounds = {
    left: Math.min(start.x, end.x) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    top: Math.min(start.y, end.y) - PHYSICAL_SCENE_LIMITS.routeClearanceTiles - 1,
    right: Math.max(start.x, end.x) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
    bottom: Math.max(start.y, end.y) + PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 1,
  };
  let planningWork = 0;
  let planningObstacleChecks = 0;
  let planningReservationChecks = 0;
  let expandedBounds = { ...localBounds };
  const includeRect = (bounds: PhysicalRect, rect: PhysicalRect): PhysicalRect => ({
    left: Math.min(bounds.left, rect.left),
    top: Math.min(bounds.top, rect.top),
    right: Math.max(bounds.right, rect.right),
    bottom: Math.max(bounds.bottom, rect.bottom),
  });
  const obstacleMargin =
    PHYSICAL_SCENE_LIMITS.routeClearanceTiles + PHYSICAL_DISPLAY_GEOMETRY.trackSpacing;
  let availablePlanningWork = maxWork - local.work - planningWork;
  const localObstacles = lookup.index.query(localBounds, availablePlanningWork);
  planningWork += localObstacles.examined;
  planningObstacleChecks += localObstacles.examined;
  if (localObstacles.examined > 0) yield localObstacles.examined;
  const failure = (
    reason: NonNullable<RoutedPhysicalEdge['unresolvedReason']>,
  ): RoutedPhysicalEdge => ({
    ...local,
    unresolvedReason: reason,
    work: local.work + planningWork,
    obstacleIndexChecks: (local.obstacleIndexChecks ?? 0) + planningObstacleChecks,
    reservationChecks: (local.reservationChecks ?? 0) + planningReservationChecks,
  });
  if (localObstacles.overflow)
    return failure(
      localObstacles.examined >= availablePlanningWork
        ? 'route-complexity-limit'
        : 'obstacle-budget',
    );
  const horizontalEscape = Math.abs(start.y - end.y) <= 1e-8;
  const verticalEscape = Math.abs(start.x - end.x) <= 1e-8;
  const clippedBarriers = localObstacles.obstacles.filter(({ rect }) => {
    const obstacle = expand(rect, PHYSICAL_SCENE_LIMITS.routeClearanceTiles);
    if (horizontalEscape)
      return (
        obstacle.left < Math.max(start.x, end.x) - 1e-8 &&
        obstacle.right > Math.min(start.x, end.x) + 1e-8 &&
        obstacle.top < start.y - 1e-8 &&
        obstacle.bottom > start.y + 1e-8 &&
        (obstacle.top < localBounds.top - 1e-8 || obstacle.bottom > localBounds.bottom + 1e-8)
      );
    if (verticalEscape)
      return (
        obstacle.top < Math.max(start.y, end.y) - 1e-8 &&
        obstacle.bottom > Math.min(start.y, end.y) + 1e-8 &&
        obstacle.left < start.x - 1e-8 &&
        obstacle.right > start.x + 1e-8 &&
        (obstacle.left < localBounds.left - 1e-8 || obstacle.right > localBounds.right + 1e-8)
      );
    return (
      obstacle.left < Math.max(start.x, end.x) - 1e-8 &&
      obstacle.right > Math.min(start.x, end.x) + 1e-8 &&
      obstacle.top < Math.max(start.y, end.y) - 1e-8 &&
      obstacle.bottom > Math.min(start.y, end.y) + 1e-8 &&
      (obstacle.left < localBounds.left - 1e-8 ||
        obstacle.right > localBounds.right + 1e-8 ||
        obstacle.top < localBounds.top - 1e-8 ||
        obstacle.bottom > localBounds.bottom + 1e-8)
    );
  });
  if (clippedBarriers.length === 0) return failure('blocked');
  for (const obstacle of clippedBarriers)
    expandedBounds = includeRect(expandedBounds, expand(obstacle.rect, obstacleMargin));

  availablePlanningWork = maxWork - local.work - planningWork;
  const localReservations = reservationIndex.queryWithin(
    expand(expandedBounds, PHYSICAL_DISPLAY_GEOMETRY.trackSpacing),
    availablePlanningWork,
  );
  planningWork += localReservations.checks;
  planningReservationChecks += localReservations.checks;
  if (localReservations.checks > 0) yield localReservations.checks;
  if (localReservations.exhausted) return failure('route-complexity-limit');
  for (const reservation of localReservations.reservations)
    expandedBounds = includeRect(
      expandedBounds,
      expand(
        {
          left: Math.min(reservation.a.x, reservation.b.x),
          top: Math.min(reservation.a.y, reservation.b.y),
          right: Math.max(reservation.a.x, reservation.b.x),
          bottom: Math.max(reservation.a.y, reservation.b.y),
        },
        PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
      ),
    );

  availablePlanningWork = maxWork - local.work - planningWork;
  const expandedObstacles = lookup.index.query(expandedBounds, availablePlanningWork);
  planningWork += expandedObstacles.examined;
  planningObstacleChecks += expandedObstacles.examined;
  if (expandedObstacles.examined > 0) yield expandedObstacles.examined;
  if (expandedObstacles.overflow)
    return failure(
      expandedObstacles.examined >= availablePlanningWork
        ? 'route-complexity-limit'
        : 'obstacle-budget',
    );
  for (const obstacle of expandedObstacles.obstacles)
    expandedBounds = includeRect(expandedBounds, expand(obstacle.rect, obstacleMargin));

  availablePlanningWork = maxWork - local.work - planningWork;
  const expandedReservations = reservationIndex.queryWithin(
    expand(expandedBounds, PHYSICAL_DISPLAY_GEOMETRY.trackSpacing),
    availablePlanningWork,
  );
  planningWork += expandedReservations.checks;
  planningReservationChecks += expandedReservations.checks;
  if (expandedReservations.checks > 0) yield expandedReservations.checks;
  if (expandedReservations.exhausted) return failure('route-complexity-limit');
  for (const reservation of expandedReservations.reservations)
    expandedBounds = includeRect(
      expandedBounds,
      expand(
        {
          left: Math.min(reservation.a.x, reservation.b.x),
          top: Math.min(reservation.a.y, reservation.b.y),
          right: Math.max(reservation.a.x, reservation.b.x),
          bottom: Math.max(reservation.a.y, reservation.b.y),
        },
        PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
      ),
    );

  const routeWork = maxWork - local.work - planningWork;
  if (routeWork <= 0) return failure('route-complexity-limit');
  const expanded = yield* routePhysicalBlueprintEdgeDomainSteps(
    scene,
    edge,
    maxExpansions,
    reservationIndex,
    routeWork,
    rootPortKey,
    expandedBounds,
    clearanceBoundaryCandidates,
  );
  return {
    ...expanded,
    work: local.work + planningWork + expanded.work,
    obstacleIndexChecks:
      (local.obstacleIndexChecks ?? 0) +
      planningObstacleChecks +
      (expanded.obstacleIndexChecks ?? 0),
    candidateObstacleChecks:
      (local.candidateObstacleChecks ?? 0) + (expanded.candidateObstacleChecks ?? 0),
    obstacleChecks: (local.obstacleChecks ?? 0) + (expanded.obstacleChecks ?? 0),
    reservationChecks:
      (local.reservationChecks ?? 0) +
      planningReservationChecks +
      (expanded.reservationChecks ?? 0),
    routeCandidates: (local.routeCandidates ?? 0) + (expanded.routeCandidates ?? 0),
    searchExpansions: (local.searchExpansions ?? 0) + (expanded.searchExpansions ?? 0),
  };
}

export function routePhysicalBlueprintEdge(
  scene: PhysicalBlueprintScene,
  edge: PhysicalBlueprintEdge,
  maxExpansions = PHYSICAL_SCENE_LIMITS.searchExpansions,
  reservations: readonly RouteReservation[] | RouteReservationIndex = [],
  maxWork: number = PHYSICAL_SCENE_LIMITS.sceneRouteWork,
  rootPortKey = `${edge.from.entityNumber}:${edge.from.connector}`,
): RoutedPhysicalEdge {
  const search = routePhysicalBlueprintEdgeSteps(
    scene,
    edge,
    maxExpansions,
    reservations,
    maxWork,
    rootPortKey,
  );
  while (true) {
    const step = search.next();
    if (step.done) return step.value;
  }
}

function routeForeignOverlapCount(
  routes: readonly RoutedPhysicalEdge[],
  edges: readonly PhysicalBlueprintEdge[],
  sharedSegmentsByRoute: ReadonlyMap<string, ReadonlySet<number>>,
): number {
  const groupByEdge = new Map(edges.map((edge) => [edge.id, edge.electricalGroupId]));
  const segments: {
    readonly orientation: 'h' | 'v';
    readonly fixed: string;
    readonly low: number;
    readonly high: number;
    readonly routeId: string;
    readonly electricalGroupId?: string;
    readonly sharedKey?: string;
  }[] = [];
  for (const route of routes) {
    const points = route.points;
    if (points === undefined) continue;
    const sharedSegments = sharedSegmentsByRoute.get(route.edgeId);
    for (let index = 2; index < points.length; index += 1) {
      const a = points[index - 1]!;
      const b = points[index]!;
      const horizontal = Math.abs(a.y - b.y) < 1e-8;
      const vertical = Math.abs(a.x - b.x) < 1e-8;
      if ((!horizontal && !vertical) || (horizontal && a.x === b.x) || (vertical && a.y === b.y))
        continue;
      segments.push({
        orientation: horizontal ? 'h' : 'v',
        fixed: (horizontal ? a.y : a.x).toFixed(8),
        low: horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y),
        high: horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y),
        routeId: route.edgeId,
        ...(groupByEdge.get(route.edgeId) === undefined
          ? {}
          : { electricalGroupId: groupByEdge.get(route.edgeId)! }),
        ...(sharedSegments?.has(index) && route.rootPortKey !== undefined
          ? {
              sharedKey: `${route.rootPortKey}:${horizontal ? 'h' : 'v'}:${(horizontal ? a.y : a.x).toFixed(8)}:${(horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y)).toFixed(8)}:${(horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y)).toFixed(8)}`,
            }
          : {}),
      });
    }
  }
  const byTrack = new Map<string, typeof segments>();
  for (const segment of segments) {
    const key = `${segment.orientation}:${segment.fixed}`;
    const bucket = byTrack.get(key) ?? [];
    bucket.push(segment);
    byTrack.set(key, bucket);
  }
  let overlaps = 0;
  for (const bucket of byTrack.values()) {
    bucket.sort((left, right) => left.low - right.low || left.high - right.high);
    const active: {
      high: number;
      routeId: string;
      electricalGroupId?: string;
      sharedKey?: string;
    }[] = [];
    const activeByGroup = new Map<string, number>();
    let activeCount = 0;
    const push = (entry: (typeof active)[number]): void => {
      let index = active.length;
      active.push(entry);
      while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (active[parent]!.high <= entry.high) break;
        active[index] = active[parent]!;
        index = parent;
      }
      active[index] = entry;
    };
    const pop = (): (typeof active)[number] | undefined => {
      const first = active[0];
      const last = active.pop();
      if (first === undefined || last === undefined || active.length === 0) return first;
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        if (left >= active.length) break;
        const right = left + 1;
        const child =
          right < active.length && active[right]!.high < active[left]!.high ? right : left;
        if (last.high <= active[child]!.high) break;
        active[index] = active[child]!;
        index = child;
      }
      active[index] = last;
      return first;
    };
    for (const current of bucket) {
      while (active[0] !== undefined && active[0].high <= current.low + 1e-8) {
        const expired = pop()!;
        activeCount -= 1;
        if (expired.electricalGroupId !== undefined) {
          const count = activeByGroup.get(expired.electricalGroupId)! - 1;
          if (count === 0) activeByGroup.delete(expired.electricalGroupId);
          else activeByGroup.set(expired.electricalGroupId, count);
        }
      }
      overlaps +=
        activeCount -
        (current.electricalGroupId === undefined
          ? 0
          : (activeByGroup.get(current.electricalGroupId) ?? 0));
      push({
        high: current.high,
        routeId: current.routeId,
        ...(current.electricalGroupId === undefined
          ? {}
          : { electricalGroupId: current.electricalGroupId }),
        ...(current.sharedKey === undefined ? {} : { sharedKey: current.sharedKey }),
      });
      activeCount += 1;
      if (current.electricalGroupId !== undefined)
        activeByGroup.set(
          current.electricalGroupId,
          (activeByGroup.get(current.electricalGroupId) ?? 0) + 1,
        );
    }
  }
  return overlaps;
}

function routeRootPortKey(
  edge: PhysicalBlueprintEdge,
  degree: ReadonlyMap<string, number>,
): string {
  const portKey = (endpoint: PhysicalBlueprintEdge['from']): string =>
    `${endpoint.entityNumber}:${endpoint.connector}`;
  const fromKey = portKey(edge.from);
  const toKey = portKey(edge.to);
  const fromDegree = degree.get(fromKey) ?? 0;
  const toDegree = degree.get(toKey) ?? 0;
  return toDegree > fromDegree ||
    (fromDegree === toDegree && fromDegree > 1 && toKey.localeCompare(fromKey) < 0)
    ? toKey
    : fromKey;
}

interface PhysicalRouteTrack extends PhysicalTrackBound {
  readonly routeId: string;
  readonly orientation: 'h' | 'v';
  readonly startPointIndex: number;
  readonly endPointIndex: number;
  readonly segmentIndices: readonly number[];
  readonly low: number;
  readonly high: number;
  readonly coordinate: number;
  readonly rootPortKey: string;
  readonly shared: boolean;
}

interface PhysicalRoutePacking {
  readonly routes: readonly RoutedPhysicalEdge[];
  readonly work: number;
  readonly variables: number;
  readonly constraints: number;
  readonly feasible: boolean;
  readonly conflictEdgeIds: readonly string[];
  readonly pending?: boolean;
}

function routeWithoutGeometry(
  route: RoutedPhysicalEdge,
  reason: NonNullable<RoutedPhysicalEdge['unresolvedReason']>,
): RoutedPhysicalEdge {
  const { points: _points, bounds: _bounds, ...withoutGeometry } = route;
  return { ...withoutGeometry, unresolvedReason: reason };
}

function collectPhysicalRouteTracks(
  routes: readonly RoutedPhysicalEdge[],
  sharedSegmentsByRoute: ReadonlyMap<string, ReadonlySet<number>>,
): PhysicalRouteTrack[] {
  const tracks: PhysicalRouteTrack[] = [];
  for (const route of routes) {
    const points = route.points;
    if (points === undefined || route.rootPortKey === undefined) continue;
    const shared = sharedSegmentsByRoute.get(route.edgeId);
    for (let index = 2; index < points.length - 1; index += 1) {
      const a = points[index - 1]!;
      const b = points[index]!;
      const horizontal = Math.abs(a.y - b.y) < 1e-8;
      const vertical = Math.abs(a.x - b.x) < 1e-8;
      if (
        (!horizontal && !vertical) ||
        (horizontal && Math.abs(a.x - b.x) < 1e-8) ||
        (vertical && Math.abs(a.y - b.y) < 1e-8)
      )
        continue;
      const orientation = horizontal ? 'h' : 'v';
      const coordinate = horizontal ? a.y : a.x;
      const low = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
      const high = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      const isShared = shared?.has(index) === true;
      const previous = tracks.at(-1);
      const previousPoints =
        previous?.routeId === route.edgeId ? points[previous.endPointIndex]! : undefined;
      const sameRun =
        previous?.routeId === route.edgeId &&
        previous.orientation === orientation &&
        previous.shared === isShared &&
        Math.abs(previous.coordinate - coordinate) <= 1e-8 &&
        previous.endPointIndex === index - 1 &&
        previousPoints !== undefined &&
        headingBetween(points[previous.startPointIndex]!, previousPoints) === headingBetween(a, b);
      if (sameRun) {
        const previousIndex = tracks.length - 1;
        const current = tracks[previousIndex]!;
        tracks[previousIndex] = {
          ...current,
          endPointIndex: index,
          segmentIndices: [...current.segmentIndices, index],
          low: Math.min(current.low, low),
          high: Math.max(current.high, high),
        };
        continue;
      }
      const fixedBySharedBoundary =
        (index > 2 && (shared?.has(index - 1) ?? false) !== isShared) ||
        (index + 1 < points.length - 1 && (shared?.has(index + 1) ?? false) !== isShared);
      const fixedByEndpoint = index - 1 === 1 || index === points.length - 2;
      tracks.push({
        id: `${route.edgeId}:${orientation}:${index}`,
        routeId: route.edgeId,
        orientation,
        startPointIndex: index - 1,
        endPointIndex: index,
        segmentIndices: [index],
        low,
        high,
        coordinate,
        rootPortKey: route.rootPortKey,
        shared: isShared,
        lower:
          fixedByEndpoint || fixedBySharedBoundary
            ? coordinate
            : coordinate - 4 * PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
        upper:
          fixedByEndpoint || fixedBySharedBoundary
            ? coordinate
            : coordinate + 4 * PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
        desired: coordinate,
      });
    }
  }
  return tracks;
}

function sameRootedTrack(a: PhysicalRouteTrack, b: PhysicalRouteTrack): boolean {
  return (
    a.shared &&
    b.shared &&
    a.rootPortKey === b.rootPortKey &&
    a.orientation === b.orientation &&
    Math.abs(a.coordinate - b.coordinate) <= 1e-8 &&
    Math.min(a.high, b.high) - Math.max(a.low, b.low) > 1e-8
  );
}

function* boundPhysicalTrackSteps(
  track: PhysicalRouteTrack,
  route: RoutedPhysicalEdge,
  scene: PhysicalBlueprintScene,
  maxWork: number,
): Generator<
  number,
  { readonly track: PhysicalRouteTrack; readonly work: number; readonly exhausted: boolean },
  void
> {
  const points = route.points!;
  const fixed = track.startPointIndex === 1 || track.endPointIndex === points.length - 2;
  if (fixed || track.shared)
    return {
      track: { ...track, lower: track.coordinate, upper: track.coordinate },
      work: 0,
      exhausted: false,
    };
  let lower = track.lower;
  let upper = track.upper;
  let work = 0;
  for (const node of scene.nodes) {
    if (work >= maxWork) return { track, work, exhausted: true };
    work += 1;
    yield 1;
    const rect = expand(node.displayRect, PHYSICAL_SCENE_LIMITS.routeClearanceTiles);
    const overlapsLongitudinal =
      track.orientation === 'h'
        ? Math.min(track.high, rect.right) - Math.max(track.low, rect.left) > 1e-8
        : Math.min(track.high, rect.bottom) - Math.max(track.low, rect.top) > 1e-8;
    if (!overlapsLongitudinal) continue;
    if (track.orientation === 'h') {
      if (rect.bottom <= track.coordinate + 1e-8) lower = Math.max(lower, rect.bottom);
      else if (rect.top >= track.coordinate - 1e-8) upper = Math.min(upper, rect.top);
    } else {
      if (rect.right <= track.coordinate + 1e-8) lower = Math.max(lower, rect.right);
      else if (rect.left >= track.coordinate - 1e-8) upper = Math.min(upper, rect.left);
    }
  }
  return { track: { ...track, lower, upper }, work, exhausted: false };
}

function* physicalTrackOrdersSteps(
  tracks: readonly PhysicalRouteTrack[],
  spacing: number,
  maxWork: number,
): Generator<
  number,
  {
    readonly orders: readonly PhysicalTrackOrder[];
    readonly work: number;
    readonly exhausted: boolean;
  },
  void
> {
  const sorted = [...tracks].sort(
    (left, right) =>
      left.orientation.localeCompare(right.orientation) ||
      left.coordinate - right.coordinate ||
      left.low - right.low ||
      left.id.localeCompare(right.id),
  );
  const orders: PhysicalTrackOrder[] = [];
  let work = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const current = sorted[index]!;
    for (let prior = index - 1; prior >= 0; prior -= 1) {
      const previous = sorted[prior]!;
      if (previous.orientation !== current.orientation) break;
      if (current.coordinate - previous.coordinate >= spacing - 1e-8) break;
      work += 1;
      yield 1;
      if (work > maxWork) return { orders, work, exhausted: true };
      if (Math.min(current.high, previous.high) - Math.max(current.low, previous.low) <= 1e-8)
        continue;
      if (sameRootedTrack(previous, current)) continue;
      const before =
        previous.coordinate < current.coordinate - 1e-8 ||
        (Math.abs(previous.coordinate - current.coordinate) <= 1e-8 &&
          previous.id.localeCompare(current.id) < 0)
          ? previous
          : current;
      const after = before === previous ? current : previous;
      orders.push({ before: before.id, after: after.id, spacing });
    }
  }
  return { orders, work, exhausted: false };
}

function* physicalRoutesValidSteps(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): Generator<
  number,
  {
    readonly valid: boolean;
    readonly conflictEdgeIds: readonly string[];
    readonly work: number;
    readonly pending?: boolean;
  },
  void
> {
  const edgeById = new Map(scene.edges.map((edge) => [edge.id, edge]));
  const portByKey = new Map(scene.ports.map((port) => [port.key, port]));
  const conflicts = new Set<string>();
  let work = 0;
  const samePoint = (a: PhysicalPoint, b: PhysicalPoint): boolean =>
    Math.abs(a.x - b.x) <= 1e-8 && Math.abs(a.y - b.y) <= 1e-8;
  for (const route of routes) {
    const points = route.points;
    const edge = edgeById.get(route.edgeId);
    if (points === undefined || edge === undefined) continue;
    const toKey = `${edge.to.entityNumber}:${edge.to.connector}`;
    const rootAtTo = route.rootPortKey === toKey;
    const sourceEndpoint = rootAtTo ? edge.to : edge.from;
    const targetEndpoint = rootAtTo ? edge.from : edge.to;
    const sourcePort = portByKey.get(`${sourceEndpoint.entityNumber}:${sourceEndpoint.connector}`);
    const targetPort = portByKey.get(`${targetEndpoint.entityNumber}:${targetEndpoint.connector}`);
    const targetStubParameter = (point: PhysicalPoint): number | undefined => {
      if (targetPort === undefined) return undefined;
      const dx = targetPort.anchor.x - targetPort.escape.x;
      const dy = targetPort.anchor.y - targetPort.escape.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared <= 1e-16) return undefined;
      const px = point.x - targetPort.escape.x;
      const py = point.y - targetPort.escape.y;
      const parameter = (px * dx + py * dy) / lengthSquared;
      if (Math.abs(px * dy - py * dx) > 1e-8 || parameter < -1e-8 || parameter > 1 + 1e-8)
        return undefined;
      return parameter;
    };
    let targetEscapeIndex = -1;
    if (targetPort !== undefined)
      for (let index = 1; index < points.length - 1; index += 1)
        if (samePoint(points[index]!, targetPort.escape)) targetEscapeIndex = index;
    if (
      sourcePort === undefined ||
      targetPort === undefined ||
      points.length < 3 ||
      !samePoint(points[0]!, sourcePort.anchor) ||
      !samePoint(points[1]!, sourcePort.escape) ||
      targetEscapeIndex < 1 ||
      !samePoint(points.at(-1)!, targetPort.anchor)
    ) {
      conflicts.add(route.edgeId);
      continue;
    }
    let priorTargetStubParameter = 0;
    for (let index = targetEscapeIndex + 1; index < points.length; index += 1) {
      const parameter = targetStubParameter(points[index]!);
      if (parameter === undefined || parameter <= priorTargetStubParameter + 1e-8) {
        conflicts.add(route.edgeId);
        break;
      }
      priorTargetStubParameter = parameter;
    }
    if (conflicts.has(route.edgeId)) continue;
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1]!;
      const b = points[index]!;
      work += 1;
      yield 1;
      if (work > maxWork) return { valid: false, conflictEdgeIds: [], work, pending: true };
      if (
        !Number.isFinite(a.x) ||
        !Number.isFinite(a.y) ||
        !Number.isFinite(b.x) ||
        !Number.isFinite(b.y) ||
        (Math.abs(a.x - b.x) <= 1e-8 && Math.abs(a.y - b.y) <= 1e-8) ||
        (Math.abs(a.x - b.x) > 1e-8 && Math.abs(a.y - b.y) > 1e-8)
      ) {
        conflicts.add(route.edgeId);
        break;
      }
      const sourceStub =
        index === 1 && samePoint(a, sourcePort.anchor) && samePoint(b, sourcePort.escape);
      const startStubParameter = targetStubParameter(a);
      const endStubParameter = targetStubParameter(b);
      const targetStub =
        index > targetEscapeIndex &&
        endStubParameter !== undefined &&
        startStubParameter !== undefined &&
        endStubParameter > startStubParameter + 1e-8;
      const nearby = sceneLookup(scene).index.query(
        expand(
          {
            left: Math.min(a.x, b.x),
            top: Math.min(a.y, b.y),
            right: Math.max(a.x, b.x),
            bottom: Math.max(a.y, b.y),
          },
          PHYSICAL_SCENE_LIMITS.routeClearanceTiles,
        ),
        Math.max(0, maxWork - work),
      );
      work += nearby.examined;
      if (nearby.examined > 0) yield nearby.examined;
      if (nearby.overflow) return { valid: false, conflictEdgeIds: [], work, pending: true };
      for (const { node, rect } of nearby.obstacles) {
        work += 1;
        yield 1;
        if (work > maxWork) return { valid: false, conflictEdgeIds: [], work, pending: true };
        if (
          (sourceStub && node.entityNumber === sourceEndpoint.entityNumber) ||
          (targetStub && node.entityNumber === targetEndpoint.entityNumber)
        )
          continue;
        if (
          segmentIntersectsInterior(a, b, expand(rect, PHYSICAL_SCENE_LIMITS.routeClearanceTiles))
        ) {
          conflicts.add(route.edgeId);
          break;
        }
      }
      if (conflicts.has(route.edgeId)) break;
    }
    for (let right = 1; right < points.length; right += 1) {
      for (let left = 1; left < right; left += 1) {
        work += 1;
        yield 1;
        if (work > maxWork) return { valid: false, conflictEdgeIds: [], work, pending: true };
        const a = points[left - 1]!;
        const b = points[left]!;
        const c = points[right - 1]!;
        const d = points[right]!;
        if (collinearOverlapLength(a, b, c, d) > 1e-8) conflicts.add(route.edgeId);
      }
      if (conflicts.has(route.edgeId)) break;
    }
  }

  const rooted = rootedPathAnalysis(routes);
  const tracks = collectPhysicalRouteTracks(routes, rooted.sharedSegmentsByRoute);
  work += tracks.length;
  if (tracks.length > 0) yield tracks.length;
  let sortComparisons = 0;
  tracks.sort((left, right) => {
    sortComparisons += 1;
    return (
      left.orientation.localeCompare(right.orientation) ||
      left.coordinate - right.coordinate ||
      left.low - right.low
    );
  });
  work += sortComparisons;
  if (sortComparisons > 0) yield sortComparisons;
  const spacing = PHYSICAL_DISPLAY_GEOMETRY.trackSpacing;
  for (let index = 0; index < tracks.length; index += 1) {
    const current = tracks[index]!;
    for (let prior = index - 1; prior >= 0; prior -= 1) {
      const previous = tracks[prior]!;
      if (previous.orientation !== current.orientation) break;
      if (current.coordinate - previous.coordinate >= spacing - 1e-8) break;
      work += 1;
      yield 1;
      if (work > maxWork) return { valid: false, conflictEdgeIds: [], work, pending: true };
      if (Math.min(current.high, previous.high) - Math.max(current.low, previous.low) <= 1e-8)
        continue;
      if (sameRootedTrack(previous, current)) continue;
      conflicts.add(current.routeId);
      conflicts.add(previous.routeId);
    }
  }
  return { valid: conflicts.size === 0, conflictEdgeIds: [...conflicts].sort(), work };
}

function physicalRoutesValid(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): {
  readonly valid: boolean;
  readonly conflictEdgeIds: readonly string[];
  readonly work: number;
  readonly pending?: boolean;
} {
  const validation = physicalRoutesValidSteps(scene, routes, maxWork);
  while (true) {
    const step = validation.next();
    if (step.done) return step.value;
  }
}

function* packPhysicalRoutesSteps(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): Generator<number, PhysicalRoutePacking, void> {
  maxWork = Math.max(0, maxWork);
  let work = 0;
  const initialRooted = rootedPathAnalysis(routes);
  let tracks = collectPhysicalRouteTracks(routes, initialRooted.sharedSegmentsByRoute);
  work += tracks.length;
  if (tracks.length > 0) yield tracks.length;
  if (tracks.length > maxWork)
    return {
      routes,
      work: maxWork,
      variables: tracks.length,
      constraints: 0,
      feasible: false,
      conflictEdgeIds: [],
      pending: true,
    };
  const routeById = new Map(routes.map((route) => [route.edgeId, route]));
  const boundedTracks: PhysicalRouteTrack[] = [];
  for (const track of tracks) {
    const bounded = yield* boundPhysicalTrackSteps(
      track,
      routeById.get(track.routeId)!,
      scene,
      maxWork - work,
    );
    work += bounded.work;
    if (bounded.exhausted)
      return {
        routes,
        work,
        variables: tracks.length,
        constraints: 0,
        feasible: false,
        conflictEdgeIds: [],
        pending: true,
      };
    boundedTracks.push(bounded.track);
  }
  tracks = boundedTracks;
  const ordering = yield* physicalTrackOrdersSteps(
    tracks,
    PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
    maxWork - work,
  );
  work += ordering.work;
  const { orders } = ordering;
  if (ordering.exhausted)
    return {
      routes,
      work,
      variables: tracks.length,
      constraints: orders.length,
      feasible: false,
      conflictEdgeIds: [],
      pending: true,
    };
  const solver = yield* solvePhysicalTrackPackingSteps(tracks, orders, maxWork - work);
  work += solver.work;
  const conflictIds = new Set<string>();
  if (!solver.feasible) {
    if (solver.reason === 'budget')
      return {
        routes,
        work,
        variables: tracks.length,
        constraints: orders.length,
        feasible: false,
        conflictEdgeIds: [],
        pending: true,
      };
    const ids = new Set(solver.conflicts);
    for (const track of tracks) if (ids.has(track.id)) conflictIds.add(track.routeId);
    for (const order of orders)
      if (ids.has(order.before) || ids.has(order.after)) {
        const before = tracks.find((track) => track.id === order.before);
        const after = tracks.find((track) => track.id === order.after);
        if (before !== undefined) conflictIds.add(before.routeId);
        if (after !== undefined) conflictIds.add(after.routeId);
      }
    return {
      routes,
      work,
      variables: tracks.length,
      constraints: orders.length,
      feasible: false,
      conflictEdgeIds: [...conflictIds].sort(),
    };
  }

  const pointsByRoute = new Map<string, PhysicalPoint[]>();
  for (const track of tracks) {
    work += 1;
    if (work > maxWork)
      return {
        routes,
        work: maxWork,
        variables: tracks.length,
        constraints: orders.length,
        feasible: false,
        conflictEdgeIds: [],
        pending: true,
      };
    yield 1;
    const route = routeById.get(track.routeId)!;
    const points = pointsByRoute.get(track.routeId) ?? [...route.points!];
    const coordinate = solver.positions.get(track.id)!;
    for (let index = track.startPointIndex; index <= track.endPointIndex; index += 1) {
      work += 1;
      if (work > maxWork)
        return {
          routes,
          work: maxWork,
          variables: tracks.length,
          constraints: orders.length,
          feasible: false,
          conflictEdgeIds: [],
          pending: true,
        };
      yield 1;
      const point = points[index]!;
      points[index] =
        track.orientation === 'h' ? { ...point, y: coordinate } : { ...point, x: coordinate };
    }
    pointsByRoute.set(track.routeId, points);
  }
  const candidate: RoutedPhysicalEdge[] = [];
  for (const route of routes) {
    work += 1;
    if (work > maxWork)
      return {
        routes,
        work: maxWork,
        variables: tracks.length,
        constraints: orders.length,
        feasible: false,
        conflictEdgeIds: [],
        pending: true,
      };
    yield 1;
    const points = pointsByRoute.get(route.edgeId);
    candidate.push(points === undefined ? route : { ...route, points, bounds: pathBounds(points) });
  }
  const validation = yield* physicalRoutesValidSteps(scene, candidate, maxWork - work);
  work += validation.work;
  if (!validation.valid)
    return {
      routes,
      work,
      variables: tracks.length,
      constraints: orders.length,
      feasible: false,
      conflictEdgeIds: validation.conflictEdgeIds,
      ...(validation.pending ? { pending: true } : {}),
    };
  return {
    routes: candidate,
    work,
    variables: tracks.length,
    constraints: orders.length,
    feasible: true,
    conflictEdgeIds: [],
  };
}

function packPhysicalRoutes(
  scene: PhysicalBlueprintScene,
  routes: readonly RoutedPhysicalEdge[],
  maxWork: number = PHYSICAL_SCENE_LIMITS.routePackingWork,
): PhysicalRoutePacking {
  const packing = packPhysicalRoutesSteps(scene, routes, maxWork);
  while (true) {
    const step = packing.next();
    if (step.done) return step.value;
  }
}

export interface PhysicalBlueprintRouteJobStep {
  readonly done: boolean;
  readonly cancelled?: boolean;
  readonly preparedEdges?: number;
  readonly completedEdges: number;
  readonly totalEdges: number;
  readonly work: number;
  readonly layout?: PhysicalBlueprintSceneLayout;
}

export interface PhysicalBlueprintRouteJob {
  step(): PhysicalBlueprintRouteJobStep;
  cancel(): void;
}

/** Resumable, stable scene routing; each step processes at most one bounded edge. */
export function createPhysicalBlueprintRouteJob(
  scene: PhysicalBlueprintScene,
  options: { readonly workQuantum?: number } = {},
): PhysicalBlueprintRouteJob {
  const workQuantum = Math.max(
    1,
    Math.floor(options.workQuantum ?? PHYSICAL_SCENE_LIMITS.routeEdgeWorkSlice),
  );
  const ordered = scene.edges;
  const portDegree = new Map<string, number>();
  const reservations = new RouteReservationIndex();
  const routesById = new Map<string, RoutedPhysicalEdge>();
  let routeWork = 0;
  let obstacleIndexChecks = 0;
  let candidateObstacleChecks = 0;
  let obstacleChecks = 0;
  let reservationChecks = 0;
  let routeCandidates = 0;
  let searchExpansions = 0;
  let preparationEdgeIndex = 0;
  let nextEdgeIndex = 0;
  let cancelled = false;
  let finalLayout: PhysicalBlueprintSceneLayout | undefined;
  let activeEdgeSearch: Generator<number, RoutedPhysicalEdge, void> | undefined;
  let activeFinalization: Generator<number, PhysicalBlueprintSceneLayout, void> | undefined;
  let pendingEdgeWork = 0;
  let pendingFinalizationWork = 0;
  const finalize = function* (): Generator<number, PhysicalBlueprintSceneLayout, void> {
    let routes: RoutedPhysicalEdge[] = [];
    for (const edge of scene.edges) {
      routes.push(routesById.get(edge.id)!);
      yield 1;
    }
    let packingWork = 0;
    let packingVariables = 0;
    let packingConstraints = 0;
    let repairRounds = 0;
    for (const route of routes) {
      packingWork += 1;
      yield 1;
      const pointCount = route.points?.length ?? 0;
      packingWork += pointCount;
      if (pointCount > 0) yield pointCount;
    }
    const normalizedInitial = yield* normalizeRootedRoutePrefixesSteps(
      routes,
      Number.MAX_SAFE_INTEGER,
    );
    packingWork += normalizedInitial.work;
    if (normalizedInitial.exhausted)
      routes = routes.map((route) =>
        route.points === undefined ? route : routeWithoutGeometry(route, 'pending-work'),
      );
    else routes = [...normalizedInitial.routes];
    const initialPacking = yield* packPhysicalRoutesSteps(scene, routes, Number.MAX_SAFE_INTEGER);
    packingWork += initialPacking.work;
    packingVariables += initialPacking.variables;
    packingConstraints += initialPacking.constraints;
    if (initialPacking.pending) {
      routes = initialPacking.routes.map((route) =>
        route.points === undefined ? route : routeWithoutGeometry(route, 'pending-work'),
      );
    } else if (initialPacking.feasible) {
      routes = [...initialPacking.routes];
    } else {
      const edgeById = new Map(scene.edges.map((edge) => [edge.id, edge]));
      let repairIds = initialPacking.conflictEdgeIds.slice(
        0,
        PHYSICAL_SCENE_LIMITS.routeRepairEdges,
      );
      while (repairIds.length > 0 && repairRounds < PHYSICAL_SCENE_LIMITS.routeRepairRounds) {
        const retryIds = new Set(repairIds);
        repairRounds += 1;
        const currentRoutesById = new Map(routes.map((route) => [route.edgeId, route]));
        const rooted = rootedPathAnalysis(routes);
        const retryReservations = new RouteReservationIndex();
        for (const route of routes) {
          if (retryIds.has(route.edgeId)) continue;
          const edge = edgeById.get(route.edgeId);
          if (edge === undefined) continue;
          retryReservations.addAll(
            routeInteriorReservations(
              route,
              edge,
              route.rootPortKey ?? routeRootPortKey(edge, portDegree),
            ),
          );
        }
        for (const edgeId of repairIds) {
          const route = currentRoutesById.get(edgeId);
          const edge = edgeById.get(edgeId);
          if (route?.points === undefined || edge === undefined) continue;
          const shared = rooted.sharedSegmentsByRoute.get(edgeId);
          const rootPortKey = route.rootPortKey ?? routeRootPortKey(edge, portDegree);
          for (let index = 2; index < route.points.length - 1; index += 1) {
            if (shared?.has(index)) continue;
            const reservationWork = retryReservations.addAll([
              {
                a: route.points[index - 1]!,
                b: route.points[index]!,
                edgeId: `history:${edgeId}`,
                rootPortKey: `history:${edgeId}:${rootPortKey}`,
              },
            ]);
            reservationChecks += reservationWork;
            routeWork += reservationWork;
            if (reservationWork > 0) yield reservationWork;
          }
        }
        const retriedById = new Map(routes.map((route) => [route.edgeId, route]));
        for (const edge of ordered) {
          if (!retryIds.has(edge.id)) continue;
          const retry = yield* routePhysicalBlueprintEdgeSteps(
            scene,
            edge,
            PHYSICAL_SCENE_LIMITS.searchExpansions,
            retryReservations,
            PHYSICAL_SCENE_LIMITS.sceneRouteWork,
            routeRootPortKey(edge, portDegree),
            false,
          );
          const previousRoute = currentRoutesById.get(edge.id);
          const acceptedRetry =
            retry.points === undefined && previousRoute?.points !== undefined
              ? previousRoute
              : retry;
          retriedById.set(edge.id, acceptedRetry);
          routeWork += retry.work;
          obstacleIndexChecks += retry.obstacleIndexChecks ?? 0;
          candidateObstacleChecks += retry.candidateObstacleChecks ?? 0;
          obstacleChecks += retry.obstacleChecks ?? 0;
          reservationChecks += retry.reservationChecks ?? 0;
          routeCandidates += retry.routeCandidates ?? 0;
          searchExpansions += retry.searchExpansions ?? 0;
          const reservationWork = retryReservations.addAll(
            routeInteriorReservations(acceptedRetry, edge, routeRootPortKey(edge, portDegree)),
          );
          reservationChecks += reservationWork;
          routeWork += reservationWork;
          if (reservationWork > 0) yield reservationWork;
        }
        const retried = scene.edges.map((edge) => retriedById.get(edge.id)!);
        const normalizedRetry = yield* normalizeRootedRoutePrefixesSteps(
          retried,
          Number.MAX_SAFE_INTEGER,
        );
        packingWork += normalizedRetry.work;
        if (normalizedRetry.exhausted) {
          routes = normalizedRetry.routes.map((route) =>
            route.points === undefined ? route : routeWithoutGeometry(route, 'pending-work'),
          );
          break;
        }
        const repairedPacking = yield* packPhysicalRoutesSteps(
          scene,
          normalizedRetry.routes,
          Number.MAX_SAFE_INTEGER,
        );
        packingWork += repairedPacking.work;
        packingVariables += repairedPacking.variables;
        packingConstraints += repairedPacking.constraints;
        if (repairedPacking.pending) {
          routes = repairedPacking.routes.map((route) =>
            retryIds.has(route.edgeId) && route.points !== undefined
              ? routeWithoutGeometry(route, 'pending-work')
              : route,
          );
          break;
        }
        if (repairedPacking.feasible) {
          routes = [...repairedPacking.routes];
          break;
        }
        routes = [...repairedPacking.routes];
        repairIds = repairedPacking.conflictEdgeIds.slice(
          0,
          PHYSICAL_SCENE_LIMITS.routeRepairEdges,
        );
      }
    }
    routeWork += packingWork;
    let finalValidation = yield* physicalRoutesValidSteps(scene, routes, Number.MAX_SAFE_INTEGER);
    packingWork += finalValidation.work;
    routeWork += finalValidation.work;
    let validationRounds = 0;
    while (!finalValidation.valid && !finalValidation.pending && validationRounds < 3) {
      validationRounds += 1;
      const invalidIds = new Set(finalValidation.conflictEdgeIds);
      routes = routes.map((route) => {
        if (!invalidIds.has(route.edgeId) || route.points === undefined) return route;
        const { points: _points, bounds: _bounds, ...withoutGeometry } = route;
        return { ...withoutGeometry, unresolvedReason: 'congested' as const };
      });
      finalValidation = yield* physicalRoutesValidSteps(scene, routes, Number.MAX_SAFE_INTEGER);
      packingWork += finalValidation.work;
      routeWork += finalValidation.work;
    }
    if (!finalValidation.valid && finalValidation.pending) {
      routes = routes.map((route) =>
        route.points === undefined ? route : routeWithoutGeometry(route, 'pending-work'),
      );
    } else if (!finalValidation.valid) {
      routes = routes.map((route) => {
        if (route.points === undefined) return route;
        return routeWithoutGeometry(route, 'congested');
      });
    }
    const rootedPaths = rootedPathAnalysis(routes);
    const junctionResult = yield* derivePhysicalBlueprintJunctionsSteps(scene, routes);
    const junctions = junctionResult.junctions;
    routeWork += junctionResult.work;
    const crossingResult = yield* derivePhysicalBlueprintCrossingsSteps(scene, routes, junctions);
    const bounds = routes.reduce<PhysicalRect>((current, route) => {
      if (route.bounds === undefined) return current;
      return {
        left: Math.min(current.left, route.bounds.left),
        top: Math.min(current.top, route.bounds.top),
        right: Math.max(current.right, route.bounds.right),
        bottom: Math.max(current.bottom, route.bounds.bottom),
      };
    }, scene.bounds);
    return {
      routes,
      junctions,
      crossings: crossingResult.crossings,
      ...(crossingResult.truncated ? { crossingsTruncated: true } : {}),
      bounds,
      metrics: {
        contactEndpointsScanned: scene.metrics.contactEndpointsScanned,
        routeWork,
        routedEdges: routes.filter((route) => route.points !== undefined).length,
        unresolvedEdges: routes.filter((route) => route.points === undefined).length,
        foreignOverlaps: routeForeignOverlapCount(
          routes,
          scene.edges,
          rootedPaths.sharedSegmentsByRoute,
        ),
        obstacleIndexChecks,
        candidateObstacleChecks,
        obstacleChecks,
        reservationChecks,
        routeCandidates,
        searchExpansions,
        packingWork,
        junctionWork: junctionResult.work,
        crossingWork: crossingResult.work,
        packingVariables,
        packingConstraints,
        repairRounds,
      },
    };
  };
  return {
    step: () => {
      if (cancelled)
        return {
          done: true,
          cancelled: true,
          preparedEdges: preparationEdgeIndex,
          completedEdges: nextEdgeIndex,
          totalEdges: ordered.length,
          work: 0,
        };
      let preparationWork = 0;
      while (
        preparationEdgeIndex < ordered.length &&
        preparationWork < Math.min(PHYSICAL_SCENE_LIMITS.routePreparationEdgesSlice, workQuantum)
      ) {
        const edge = ordered[preparationEdgeIndex++]!;
        for (const endpoint of [edge.from, edge.to]) {
          const key = `${endpoint.entityNumber}:${endpoint.connector}`;
          portDegree.set(key, (portDegree.get(key) ?? 0) + 1);
        }
        preparationWork += 1;
      }
      routeWork += preparationWork;
      if (preparationWork > 0)
        return {
          done: false,
          preparedEdges: preparationEdgeIndex,
          completedEdges: nextEdgeIndex,
          totalEdges: ordered.length,
          work: preparationWork,
        };
      if (nextEdgeIndex < ordered.length) {
        const edge = ordered[nextEdgeIndex]!;
        if (activeEdgeSearch === undefined) {
          const rootPortKey = routeRootPortKey(edge, portDegree);
          activeEdgeSearch = routePhysicalBlueprintEdgeSteps(
            scene,
            edge,
            PHYSICAL_SCENE_LIMITS.searchExpansions,
            reservations,
            PHYSICAL_SCENE_LIMITS.sceneRouteWork,
            rootPortKey,
            scene.edges.length === 1,
          );
        }
        let work = 0;
        while (work < workQuantum) {
          if (pendingEdgeWork > 0) {
            const consumed = Math.min(pendingEdgeWork, workQuantum - work);
            pendingEdgeWork -= consumed;
            work += consumed;
            continue;
          }
          const slice = activeEdgeSearch.next();
          if (slice.done) {
            const route = slice.value;
            routesById.set(edge.id, route);
            routeWork += route.work;
            obstacleIndexChecks += route.obstacleIndexChecks ?? 0;
            candidateObstacleChecks += route.candidateObstacleChecks ?? 0;
            obstacleChecks += route.obstacleChecks ?? 0;
            reservationChecks += route.reservationChecks ?? 0;
            routeCandidates += route.routeCandidates ?? 0;
            searchExpansions += route.searchExpansions ?? 0;
            const reservationWork = reservations.addAll(
              routeInteriorReservations(
                route,
                edge,
                route.rootPortKey ?? routeRootPortKey(edge, portDegree),
              ),
            );
            reservationChecks += reservationWork;
            routeWork += reservationWork;
            pendingEdgeWork += reservationWork;
            activeEdgeSearch = undefined;
            nextEdgeIndex += 1;
            break;
          }
          pendingEdgeWork += slice.value;
        }
        const consumedPendingWork = Math.min(pendingEdgeWork, workQuantum - work);
        pendingEdgeWork -= consumedPendingWork;
        work += consumedPendingWork;
        return {
          done: false,
          preparedEdges: preparationEdgeIndex,
          completedEdges: nextEdgeIndex,
          totalEdges: ordered.length,
          work: preparationWork + work,
        };
      }
      if (activeFinalization === undefined) activeFinalization = finalize();
      let finalizationWork = 0;
      while (finalizationWork < workQuantum && finalLayout === undefined) {
        if (pendingFinalizationWork > 0) {
          const consumed = Math.min(pendingFinalizationWork, workQuantum - finalizationWork);
          pendingFinalizationWork -= consumed;
          finalizationWork += consumed;
          continue;
        }
        const slice = activeFinalization.next();
        if (slice.done) {
          finalLayout = slice.value;
          activeFinalization = undefined;
          break;
        }
        pendingFinalizationWork += slice.value;
      }
      const consumedFinalizationWork = Math.min(
        pendingFinalizationWork,
        workQuantum - finalizationWork,
      );
      pendingFinalizationWork -= consumedFinalizationWork;
      finalizationWork += consumedFinalizationWork;
      return {
        done: finalLayout !== undefined,
        preparedEdges: preparationEdgeIndex,
        completedEdges: ordered.length,
        totalEdges: ordered.length,
        work: finalizationWork,
        ...(finalLayout === undefined ? {} : { layout: finalLayout }),
      };
    },
    cancel: () => {
      cancelled = true;
      activeEdgeSearch = undefined;
      activeFinalization = undefined;
      pendingEdgeWork = 0;
      pendingFinalizationWork = 0;
      reservations.clear();
      routesById.clear();
      portDegree.clear();
    },
  };
}

/** Synchronous reference driver used by tests and non-interactive callers. */
export function routePhysicalBlueprintScene(
  scene: PhysicalBlueprintScene,
): PhysicalBlueprintSceneLayout {
  const job = createPhysicalBlueprintRouteJob(scene);
  while (true) {
    const step = job.step();
    if (step.layout !== undefined) return step.layout;
    if (step.cancelled) throw new Error('The synchronous physical route job was cancelled.');
  }
}
