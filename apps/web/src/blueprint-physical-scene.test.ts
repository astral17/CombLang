import { describe, expect, test } from 'vitest';
import { nativeCircuitWireConnectorColor } from '@comblang/factorio';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { sampleSource } from './sample-source.js';
import {
  buildPhysicalBlueprintScene,
  createPhysicalBlueprintRouteJob,
  derivePhysicalBlueprintCrossings,
  derivePhysicalBlueprintJunctions,
  PHYSICAL_DISPLAY_GEOMETRY,
  PHYSICAL_SCENE_LIMITS,
  type PhysicalBlueprintScene,
  type RoutedPhysicalEdge,
  type PhysicalRect,
  RouteReservationIndex,
  routePhysicalBlueprintScene,
  routePhysicalBlueprintEdge,
  solvePhysicalTrackPacking,
} from './blueprint-physical-scene.js';

function physicalArtifact(
  positions: readonly { x: number; y: number }[],
  directions: readonly number[] = [],
  wires: readonly (readonly [number, number, number, number])[] = [[1, 1, 2, 1]],
  copperContacts: readonly string[] = [],
  names: readonly string[] = [],
  sharedProducerId?: string,
): SourceCircuitArtifact {
  const networkId = (connector: number): string | undefined =>
    connector >= 1 && connector <= 4
      ? `network:${nativeCircuitWireConnectorColor(connector as 1 | 2 | 3 | 4)}`
      : undefined;
  const entities = positions.map((position, index) => ({
    entity_number: index + 1,
    name:
      names[index] ??
      (index === 0
        ? 'constant-combinator'
        : index === 1
          ? 'arithmetic-combinator'
          : 'fixture-unknown'),
    position,
    direction: directions[index] ?? 0,
  }));
  return {
    blueprintProjection: {
      blueprint: {
        blueprint: {
          item: 'blueprint',
          label: 'Fixture',
          version: 1,
          icons: [],
          entities,
          wires,
        },
      },
      presentation: {
        entities: entities.map((entity) => ({
          entityNumber: entity.entity_number,
          owners: [
            sharedProducerId === undefined
              ? { kind: 'entity' as const, entityId: `entity:${entity.entity_number}` as never }
              : { kind: 'producer' as const, producerId: sharedProducerId as never },
          ],
        })),
        contacts: [
          ...new Set(
            wires.flatMap(([from, fromConnector, to, toConnector]) => [
              `${from}:${fromConnector}`,
              `${to}:${toConnector}`,
            ]),
          ),
        ].map((contact) => {
          const parts = contact.split(':');
          const entityNumber = Number(parts[0]);
          const connector = Number(parts[1]);
          return {
            entityNumber,
            connector,
            networkIds: [networkId(connector)].filter(
              (id): id is string => id !== undefined,
            ) as never[],
            copper: copperContacts.includes(contact),
          };
        }),
        wires: wires.map((_, index) => ({
          index,
          kind: 'circuit' as const,
          networkIds: [
            ...new Set(
              [networkId(wires[index]![1]), networkId(wires[index]![3])].filter(
                (id): id is string => id !== undefined,
              ),
            ),
          ] as never[],
        })),
      },
    },
    execution: {
      circuit: {
        ir: {
          networks: [
            { id: 'network:red', color: 'red' },
            { id: 'network:green', color: 'green' },
          ],
        },
      },
    },
  } as unknown as SourceCircuitArtifact;
}

function perpendicularCrossingRoutes(
  scene: PhysicalBlueprintScene,
  center: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): RoutedPhysicalEdge[] {
  return scene.edges.slice(0, 2).map((edge, index) => ({
    edgeId: edge.id,
    rootPortKey: `${edge.from.entityNumber}:${edge.from.connector}`,
    approximateAnchors: true as const,
    work: 0,
    points:
      index === 0
        ? [
            { x: center.x - 5, y: center.y },
            { x: center.x - 4, y: center.y },
            { x: center.x - 3, y: center.y },
            { x: center.x + 3, y: center.y },
            { x: center.x + 4, y: center.y },
            { x: center.x + 5, y: center.y },
          ]
        : [
            { x: center.x, y: center.y - 5 },
            { x: center.x, y: center.y - 4 },
            { x: center.x, y: center.y - 3 },
            { x: center.x, y: center.y + 3 },
            { x: center.x, y: center.y + 4 },
            { x: center.x, y: center.y + 5 },
          ],
  }));
}

function exactDisplayScene(
  walls: readonly PhysicalRect[] = [],
  targetY = 0,
  includeDisconnectedEdge = false,
): PhysicalBlueprintScene {
  const rects: PhysicalRect[] = [
    { left: -1, right: 0, top: -1, bottom: 1 },
    { left: 4, right: 5, top: targetY - 1, bottom: targetY + 1 },
    ...(includeDisconnectedEdge
      ? [
          { left: -1, right: 0, top: 9, bottom: 11 },
          { left: 4, right: 5, top: 9, bottom: 11 },
        ]
      : []),
    ...walls,
  ];
  const nodes = rects.map((rect, index) => {
    const position = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    const footprint = { width: rect.right - rect.left, height: rect.bottom - rect.top };
    return {
      id: `exact-${index}`,
      entityNumber: index + 1,
      name: 'review-body',
      position,
      direction: 0,
      rect,
      footprint,
      displayPosition: position,
      displayRect: rect,
      displayFootprint: footprint,
      owners: [],
      native: {},
    };
  });
  const ports: PhysicalBlueprintScene['ports'] = [
    {
      key: '1:1',
      entityNumber: 1,
      connector: 1,
      domain: 'circuit',
      role: 'output',
      color: 'red',
      anchor: { x: 0, y: 0 },
      normal: { x: 1, y: 0 },
      escape: { x: 0.125, y: 0 },
      approximate: false,
      observed: true,
    },
    {
      key: '2:1',
      entityNumber: 2,
      connector: 1,
      domain: 'circuit',
      role: 'input',
      color: 'red',
      anchor: { x: 4, y: targetY },
      normal: { x: -1, y: 0 },
      escape: { x: 3.875, y: targetY },
      approximate: false,
      observed: true,
    },
    ...(includeDisconnectedEdge
      ? [
          {
            key: '3:1',
            entityNumber: 3,
            connector: 1,
            domain: 'circuit' as const,
            role: 'output' as const,
            color: 'red' as const,
            anchor: { x: 0, y: 10 },
            normal: { x: 1, y: 0 },
            escape: { x: 0.125, y: 10 },
            approximate: false,
            observed: true,
          },
          {
            key: '4:1',
            entityNumber: 4,
            connector: 1,
            domain: 'circuit' as const,
            role: 'input' as const,
            color: 'red' as const,
            anchor: { x: 4, y: 10 },
            normal: { x: -1, y: 0 },
            escape: { x: 3.875, y: 10 },
            approximate: false,
            observed: true,
          },
        ]
      : []),
  ];
  const edges: PhysicalBlueprintScene['edges'] = [
    {
      id: 'exact-edge',
      from: { entityNumber: 1, connector: 1 },
      to: { entityNumber: 2, connector: 1 },
      kind: 'circuit',
      color: 'red',
      networkIds: [],
      electricalGroupId: 'exact-component',
    },
    ...(includeDisconnectedEdge
      ? [
          {
            id: 'disconnected-edge',
            from: { entityNumber: 3, connector: 1 },
            to: { entityNumber: 4, connector: 1 },
            kind: 'circuit' as const,
            color: 'red' as const,
            networkIds: [],
            electricalGroupId: 'disconnected-component',
          },
        ]
      : []),
  ];
  return {
    nodes,
    ports,
    edges,
    bounds: rects.reduce<PhysicalRect>(
      (bounds, rect) => ({
        left: Math.min(bounds.left, rect.left),
        top: Math.min(bounds.top, rect.top),
        right: Math.max(bounds.right, rect.right),
        bottom: Math.max(bounds.bottom, rect.bottom),
      }),
      rects[0]!,
    ),
    approximateFootprints: 0,
    unresolvedEdges: 0,
    displayGeometrySupported: true,
    metrics: { contactIndexBuilds: 1, contactEndpointsScanned: 2 },
  };
}

function exactRouteLength(points: readonly { x: number; y: number }[]): number {
  return points.slice(1).reduce((length, point, index) => {
    const previous = points[index]!;
    return length + Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y);
  }, 0);
}

function expectExactRouteSafe(
  route: ReturnType<typeof routePhysicalBlueprintEdge>,
  scene: PhysicalBlueprintScene,
): void {
  expect(route.points).toBeDefined();
  const points = route.points!;
  const edge = scene.edges.find(({ id }) => id === route.edgeId);
  const from = scene.ports.find(
    ({ key }) => key === `${edge?.from.entityNumber}:${edge?.from.connector}`,
  );
  const to = scene.ports.find(
    ({ key }) => key === `${edge?.to.entityNumber}:${edge?.to.connector}`,
  );
  const rootAtTo = route.rootPortKey === to?.key;
  const source = rootAtTo ? to : from;
  const target = rootAtTo ? from : to;
  expect(points[0]).toEqual(source?.anchor);
  expect(points[1]).toEqual(source?.escape);
  expect(points.at(-2)).toEqual(target?.escape);
  expect(points.at(-1)).toEqual(target?.anchor);
  for (let index = 2; index < points.length - 1; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    expect(Math.abs(a.x - b.x) < 1e-8 || Math.abs(a.y - b.y) < 1e-8).toBe(true);
    for (const node of scene.nodes) {
      const rect = node.displayRect;
      const left = rect.left - PHYSICAL_DISPLAY_GEOMETRY.clearance;
      const right = rect.right + PHYSICAL_DISPLAY_GEOMETRY.clearance;
      const top = rect.top - PHYSICAL_DISPLAY_GEOMETRY.clearance;
      const bottom = rect.bottom + PHYSICAL_DISPLAY_GEOMETRY.clearance;
      const crosses =
        Math.abs(a.x - b.x) < 1e-8
          ? a.x > left + 1e-8 &&
            a.x < right - 1e-8 &&
            Math.max(Math.min(a.y, b.y), top) < Math.min(Math.max(a.y, b.y), bottom) - 1e-8
          : a.y > top + 1e-8 &&
            a.y < bottom - 1e-8 &&
            Math.max(Math.min(a.x, b.x), left) < Math.min(Math.max(a.x, b.x), right) - 1e-8;
      expect(crosses).toBe(false);
    }
  }
}

function clockTopologyArtifact(): SourceCircuitArtifact {
  const combinatorPositions = [
    { x: 9, y: 23.5 },
    { x: 11.5, y: 23.5 },
    { x: 5, y: 23.5 },
    { x: 1, y: 23.5 },
    { x: 4.5, y: 18.5 },
    { x: 1, y: 18.5 },
    { x: 1, y: 14.5 },
    { x: 9, y: 18.5 },
    { x: 9, y: 14.5 },
    { x: 17, y: 18.5 },
    { x: 17, y: 14.5 },
    { x: 25, y: 18.5 },
    { x: 25, y: 14.5 },
    { x: 15.5, y: 12.5 },
  ];
  const nativeEntityNumbers = [
    ...Array.from({ length: 14 }, (_, index) => index + 1),
    ...[22, 39, 56, 73].flatMap((first) => Array.from({ length: 15 }, (_, index) => first + index)),
    89,
    90,
  ];
  const positions = [
    ...combinatorPositions,
    ...[0, 8, 16, 24].flatMap((x) =>
      Array.from({ length: 15 }, (_, index) => {
        const pixel = 14 - index;
        return { x: x + 1 + 2 * (pixel % 3), y: 1 + 2 * Math.floor(pixel / 3) };
      }),
    ),
    { x: 15, y: 7 },
    { x: 15, y: 3 },
  ];
  const names = [
    'decider-combinator',
    'constant-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'constant-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'arithmetic-combinator',
    'constant-combinator',
    ...Array(62).fill('power-switch'),
  ];
  const nativeWires = [
    [1, 1, 1, 3],
    [1, 1, 3, 1],
    [2, 2, 3, 2],
    [3, 3, 4, 1],
    [8, 1, 10, 1],
    [8, 1, 6, 1],
    [10, 1, 12, 1],
    [4, 3, 6, 1],
    [9, 1, 11, 1],
    [9, 1, 5, 1],
    [11, 1, 13, 1],
    [5, 1, 7, 1],
    [6, 4, 7, 2],
    [24, 1, 27, 1],
    [24, 1, 7, 3],
    [24, 1, 23, 1],
    [25, 1, 26, 1],
    [25, 1, 28, 1],
    [26, 1, 27, 1],
    [28, 1, 29, 1],
    [28, 1, 31, 1],
    [29, 1, 30, 1],
    [31, 1, 32, 1],
    [31, 1, 34, 1],
    [32, 1, 33, 1],
    [34, 1, 35, 1],
    [35, 1, 36, 1],
    [22, 1, 23, 1],
    [8, 4, 9, 2],
    [9, 3, 41, 1],
    [39, 1, 40, 1],
    [39, 1, 42, 1],
    [40, 1, 41, 1],
    [42, 1, 43, 1],
    [42, 1, 45, 1],
    [43, 1, 44, 1],
    [45, 1, 46, 1],
    [45, 1, 48, 1],
    [46, 1, 47, 1],
    [48, 1, 49, 1],
    [48, 1, 51, 1],
    [49, 1, 50, 1],
    [51, 1, 52, 1],
    [52, 1, 53, 1],
    [10, 4, 11, 2],
    [11, 3, 58, 1],
    [56, 1, 57, 1],
    [56, 1, 59, 1],
    [57, 1, 58, 1],
    [59, 1, 60, 1],
    [59, 1, 62, 1],
    [60, 1, 61, 1],
    [62, 1, 63, 1],
    [62, 1, 65, 1],
    [63, 1, 64, 1],
    [65, 1, 66, 1],
    [65, 1, 68, 1],
    [66, 1, 67, 1],
    [68, 1, 69, 1],
    [69, 1, 70, 1],
    [12, 4, 13, 2],
    [13, 3, 75, 1],
    [73, 1, 74, 1],
    [73, 1, 76, 1],
    [74, 1, 75, 1],
    [76, 1, 77, 1],
    [76, 1, 79, 1],
    [77, 1, 78, 1],
    [79, 1, 80, 1],
    [79, 1, 82, 1],
    [80, 1, 81, 1],
    [82, 1, 83, 1],
    [82, 1, 85, 1],
    [83, 1, 84, 1],
    [85, 1, 86, 1],
    [86, 1, 87, 1],
    [14, 1, 89, 1],
    [89, 1, 90, 1],
  ] as const;
  const indexByEntityNumber = new Map(
    nativeEntityNumbers.map((entityNumber, index) => [entityNumber, index + 1]),
  );
  const wires = nativeWires.map(
    ([from, fromConnector, to, toConnector]) =>
      [
        indexByEntityNumber.get(from)!,
        fromConnector,
        indexByEntityNumber.get(to)!,
        toConnector,
      ] as const,
  );
  return physicalArtifact(positions, Array(76).fill(4), wires, [], names);
}

function assertIndependentOrthogonalClearance(
  route: NonNullable<ReturnType<typeof routePhysicalBlueprintEdge>>,
  scene: ReturnType<typeof buildPhysicalBlueprintScene>,
): void {
  if (route.points === undefined) throw new Error('Expected a resolved route.');
  const edge = scene.edges.find((candidate) => candidate.id === route.edgeId);
  if (edge === undefined) throw new Error('Expected the routed native edge.');
  const clearance = 0.0625;
  const samePoint = (left: { x: number; y: number }, right: { x: number; y: number }) =>
    Math.abs(left.x - right.x) <= 1e-8 && Math.abs(left.y - right.y) <= 1e-8;
  const rootAtTo = route.rootPortKey === `${edge.to.entityNumber}:${edge.to.connector}`;
  const sourceEndpoint = rootAtTo ? edge.to : edge.from;
  const targetEndpoint = rootAtTo ? edge.from : edge.to;
  const sourcePort = scene.ports.find(
    (port) => port.key === `${sourceEndpoint.entityNumber}:${sourceEndpoint.connector}`,
  );
  const targetPort = scene.ports.find(
    (port) => port.key === `${targetEndpoint.entityNumber}:${targetEndpoint.connector}`,
  );
  if (sourcePort === undefined || targetPort === undefined)
    throw new Error('Expected both native endpoint ports.');
  const targetStubParameter = (point: { x: number; y: number }): number | undefined => {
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
  for (let index = 1; index < route.points.length - 1; index += 1)
    if (samePoint(route.points[index]!, targetPort.escape)) targetEscapeIndex = index;
  expect(targetEscapeIndex).toBeGreaterThan(0);
  let priorStubParameter = 0;
  for (let index = targetEscapeIndex + 1; index < route.points.length; index += 1) {
    const parameter = targetStubParameter(route.points[index]!);
    expect(parameter).toBeDefined();
    expect(parameter).toBeGreaterThan(priorStubParameter + 1e-8);
    priorStubParameter = parameter!;
  }
  expect(priorStubParameter).toBeCloseTo(1, 8);
  for (let index = 1; index < route.points.length; index += 1) {
    const a = route.points[index - 1]!;
    const b = route.points[index]!;
    expect(a.x === b.x || a.y === b.y).toBe(true);
    const exactSourceStub =
      index === 1 &&
      samePoint(route.points[0]!, sourcePort.anchor) &&
      samePoint(b, sourcePort.escape);
    const startStubParameter = targetStubParameter(a);
    const endStubParameter = targetStubParameter(b);
    const exactTargetStub =
      index > targetEscapeIndex &&
      startStubParameter !== undefined &&
      endStubParameter !== undefined &&
      endStubParameter > startStubParameter + 1e-8;
    for (const node of scene.nodes) {
      if (
        (exactSourceStub && node.entityNumber === sourceEndpoint.entityNumber) ||
        (exactTargetStub && node.entityNumber === targetEndpoint.entityNumber)
      )
        continue;
      const rect = node.displayRect;
      const left = rect.left - clearance;
      const right = rect.right + clearance;
      const top = rect.top - clearance;
      const bottom = rect.bottom + clearance;
      const crosses =
        (a.x === b.x &&
          a.x > left &&
          a.x < right &&
          Math.max(a.y, b.y) > top &&
          Math.min(a.y, b.y) < bottom) ||
        (a.y === b.y &&
          a.y > top &&
          a.y < bottom &&
          Math.max(a.x, b.x) > left &&
          Math.min(a.x, b.x) < right);
      expect(crosses).toBe(false);
    }

    for (let prior = 1; prior < index; prior += 1) {
      const c = route.points[prior - 1]!;
      const d = route.points[prior]!;
      const overlap =
        (a.y === b.y && c.y === d.y && a.y === c.y
          ? Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
            Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))
          : 0) ||
        (a.x === b.x && c.x === d.x && a.x === c.x
          ? Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
            Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))
          : 0);
      expect(overlap).toBeLessThanOrEqual(1e-8);
    }
  }
}

function assertIndependentRouteSeparation(
  routes: ReturnType<typeof routePhysicalBlueprintScene>['routes'],
  scene: ReturnType<typeof buildPhysicalBlueprintScene>,
): void {
  const spacing = 0.09375;
  const epsilon = 1e-8;
  const samePoint = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
  const edgesById = new Map(scene.edges.map((edge) => [edge.id, edge]));
  const sharesNativePortStub = (
    left: (typeof routes)[number],
    right: (typeof routes)[number],
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    d: { x: number; y: number },
  ) => {
    if (!(samePoint(a, c) && samePoint(b, d)) && !(samePoint(a, d) && samePoint(b, c)))
      return false;
    const port = scene.ports.find(
      (candidate) =>
        (samePoint(a, candidate.anchor) && samePoint(b, candidate.escape)) ||
        (samePoint(b, candidate.anchor) && samePoint(a, candidate.escape)),
    );
    const endpoints = (edgeId: string) => {
      const edge = edgesById.get(edgeId);
      return edge === undefined
        ? []
        : [
            `${edge.from.entityNumber}:${edge.from.connector}`,
            `${edge.to.entityNumber}:${edge.to.connector}`,
          ];
    };
    return (
      port !== undefined &&
      endpoints(left.edgeId).includes(port.key) &&
      endpoints(right.edgeId).includes(port.key)
    );
  };
  for (let leftRouteIndex = 0; leftRouteIndex < routes.length; leftRouteIndex += 1) {
    const leftRoute = routes[leftRouteIndex]!;
    if (leftRoute.points === undefined) continue;
    for (
      let rightRouteIndex = leftRouteIndex + 1;
      rightRouteIndex < routes.length;
      rightRouteIndex += 1
    ) {
      const rightRoute = routes[rightRouteIndex]!;
      if (rightRoute.points === undefined) continue;
      let commonPrefixSegments = 0;
      if (leftRoute.rootPortKey === rightRoute.rootPortKey) {
        const sharedLimit = Math.min(leftRoute.points.length, rightRoute.points.length) - 1;
        for (let index = 1; index < sharedLimit; index += 1) {
          if (
            !samePoint(leftRoute.points[index - 1]!, rightRoute.points[index - 1]!) ||
            !samePoint(leftRoute.points[index]!, rightRoute.points[index]!)
          )
            break;
          commonPrefixSegments = index;
        }
      }
      for (
        let leftSegmentIndex = 1;
        leftSegmentIndex < leftRoute.points.length;
        leftSegmentIndex += 1
      ) {
        const a = leftRoute.points[leftSegmentIndex - 1]!;
        const b = leftRoute.points[leftSegmentIndex]!;
        const leftHorizontal = Math.abs(a.y - b.y) <= epsilon;
        const leftVertical = Math.abs(a.x - b.x) <= epsilon;
        if (!leftHorizontal && !leftVertical)
          throw new Error('Expected orthogonal route segments.');
        for (
          let rightSegmentIndex = 1;
          rightSegmentIndex < rightRoute.points.length;
          rightSegmentIndex += 1
        ) {
          const c = rightRoute.points[rightSegmentIndex - 1]!;
          const d = rightRoute.points[rightSegmentIndex]!;
          const rightHorizontal = Math.abs(c.y - d.y) <= epsilon;
          const rightVertical = Math.abs(c.x - d.x) <= epsilon;
          if (!rightHorizontal && !rightVertical)
            throw new Error('Expected orthogonal route segments.');
          if (leftHorizontal && rightHorizontal) {
            const overlap =
              Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
              Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
            if (overlap <= epsilon) continue;
            const rootedPrefix =
              leftSegmentIndex <= commonPrefixSegments &&
              rightSegmentIndex <= commonPrefixSegments &&
              samePoint(a, c) &&
              samePoint(b, d);
            const commonNativePortStub = sharesNativePortStub(leftRoute, rightRoute, a, b, c, d);
            if (rootedPrefix || commonNativePortStub) continue;
            expect(
              Math.abs(a.y - c.y),
              `${leftRoute.edgeId}[${leftSegmentIndex}] ${JSON.stringify(leftRoute.points)} overlaps ${rightRoute.edgeId}[${rightSegmentIndex}] ${JSON.stringify(rightRoute.points)}; roots ${leftRoute.rootPortKey} / ${rightRoute.rootPortKey}`,
            ).toBeGreaterThanOrEqual(spacing - epsilon);
          } else if (leftVertical && rightVertical) {
            const overlap =
              Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
              Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
            if (overlap <= epsilon) continue;
            const rootedPrefix =
              leftSegmentIndex <= commonPrefixSegments &&
              rightSegmentIndex <= commonPrefixSegments &&
              samePoint(a, c) &&
              samePoint(b, d);
            const commonNativePortStub = sharesNativePortStub(leftRoute, rightRoute, a, b, c, d);
            if (rootedPrefix || commonNativePortStub) continue;
            expect(
              Math.abs(a.x - c.x),
              `${leftRoute.edgeId}[${leftSegmentIndex}] ${JSON.stringify(leftRoute.points)} overlaps ${rightRoute.edgeId}[${rightSegmentIndex}] ${JSON.stringify(rightRoute.points)}; roots ${leftRoute.rootPortKey} / ${rightRoute.rootPortKey}`,
            ).toBeGreaterThanOrEqual(spacing - epsilon);
          }
        }
      }
    }
  }
}

function assertNoAmbiguousForeignTouches(
  routes: ReturnType<typeof routePhysicalBlueprintScene>['routes'],
  scene: ReturnType<typeof buildPhysicalBlueprintScene>,
): void {
  type Segment = {
    readonly edgeId: string;
    readonly groupId: string;
    readonly a: { readonly x: number; readonly y: number };
    readonly b: { readonly x: number; readonly y: number };
  };
  const edgeById = new Map(scene.edges.map((edge) => [edge.id, edge]));
  const segments: Segment[] = [];
  for (const route of routes) {
    const edge = edgeById.get(route.edgeId);
    if (edge?.electricalGroupId === undefined || route.points === undefined) continue;
    for (let index = 1; index < route.points.length; index += 1)
      segments.push({
        edgeId: route.edgeId,
        groupId: edge.electricalGroupId,
        a: route.points[index - 1]!,
        b: route.points[index]!,
      });
  }
  const samePoint = (a: Segment['a'], b: Segment['a']) =>
    Math.abs(a.x - b.x) <= 1e-8 && Math.abs(a.y - b.y) <= 1e-8;
  const on = (point: Segment['a'], segment: Segment) =>
    (Math.abs(segment.a.y - segment.b.y) <= 1e-8 &&
      Math.abs(point.y - segment.a.y) <= 1e-8 &&
      point.x >= Math.min(segment.a.x, segment.b.x) - 1e-8 &&
      point.x <= Math.max(segment.a.x, segment.b.x) + 1e-8) ||
    (Math.abs(segment.a.x - segment.b.x) <= 1e-8 &&
      Math.abs(point.x - segment.a.x) <= 1e-8 &&
      point.y >= Math.min(segment.a.y, segment.b.y) - 1e-8 &&
      point.y <= Math.max(segment.a.y, segment.b.y) + 1e-8);
  const contacts = new Map<string, Segment['a']>();
  for (let left = 0; left < segments.length; left += 1) {
    const a = segments[left]!;
    for (let right = left + 1; right < segments.length; right += 1) {
      const b = segments[right]!;
      if (a.edgeId === b.edgeId || a.groupId === b.groupId) continue;
      const aHorizontal = Math.abs(a.a.y - a.b.y) <= 1e-8;
      const bHorizontal = Math.abs(b.a.y - b.b.y) <= 1e-8;
      let point: Segment['a'] | undefined;
      if (aHorizontal !== bHorizontal) {
        const horizontal = aHorizontal ? a : b;
        const vertical = aHorizontal ? b : a;
        const crossing = { x: vertical.a.x, y: horizontal.a.y };
        if (on(crossing, horizontal) && on(crossing, vertical)) point = crossing;
      } else if (aHorizontal && Math.abs(a.a.y - b.a.y) <= 1e-8) {
        const x = Math.max(Math.min(a.a.x, a.b.x), Math.min(b.a.x, b.b.x));
        const high = Math.min(Math.max(a.a.x, a.b.x), Math.max(b.a.x, b.b.x));
        if (high >= x - 1e-8) point = { x, y: a.a.y };
      } else if (!aHorizontal && Math.abs(a.a.x - b.a.x) <= 1e-8) {
        const y = Math.max(Math.min(a.a.y, a.b.y), Math.min(b.a.y, b.b.y));
        const high = Math.min(Math.max(a.a.y, a.b.y), Math.max(b.a.y, b.b.y));
        if (high >= y - 1e-8) point = { x: a.a.x, y };
      }
      if (point !== undefined) contacts.set(`${point.x}:${point.y}`, point);
    }
  }
  const ambiguous = [];
  for (const point of contacts.values()) {
    const raysByGroup = new Map<string, Set<'N' | 'E' | 'S' | 'W'>>();
    for (const segment of segments) {
      if (!on(point, segment)) continue;
      const rays = raysByGroup.get(segment.groupId) ?? new Set<'N' | 'E' | 'S' | 'W'>();
      for (const endpoint of [segment.a, segment.b]) {
        if (samePoint(endpoint, point)) continue;
        rays.add(
          Math.abs(endpoint.x - point.x) <= 1e-8
            ? endpoint.y < point.y
              ? 'N'
              : 'S'
            : endpoint.x < point.x
              ? 'W'
              : 'E',
        );
      }
      raysByGroup.set(segment.groupId, rays);
    }
    if (raysByGroup.size < 2) continue;
    for (const [group, rays] of raysByGroup) {
      const straight =
        (rays.size === 2 && rays.has('N') && rays.has('S')) ||
        (rays.size === 2 && rays.has('E') && rays.has('W'));
      if (!straight) ambiguous.push({ point, group, rays: [...rays].sort() });
    }
  }
  expect(ambiguous).toEqual([]);
}

describe('physical blueprint scene', () => {
  test('keeps the same inter-device wire corridor beside single-tile bodies', () => {
    const artifact = physicalArtifact(
      [
        { x: 0.5, y: 0.5 },
        { x: 1.5, y: 0.5 },
        { x: 4.5, y: 0.5 },
        { x: 5.5, y: 0.5 },
        { x: 8.5, y: 0.5 },
        { x: 9.5, y: 0.5 },
      ],
      [0, 0, 0, 0, 0, 0],
      [],
      [],
      [
        'constant-combinator',
        'constant-combinator',
        'decider-combinator',
        'decider-combinator',
        'small-lamp',
        'small-lamp',
      ],
    );
    const scene = buildPhysicalBlueprintScene(artifact);
    const gap = (i: number) =>
      scene.nodes[i + 1]!.displayRect.left - scene.nodes[i]!.displayRect.right;
    expect(gap(0)).toBeCloseTo(gap(2), 8);
    expect(gap(4)).toBeCloseTo(gap(2), 8);
    expect(scene.nodes[0]!.footprint.width).toBe(1);
    expect(scene.nodes[0]!.position.x).toBe(0.5);
  });

  test('routes all four automatically placed Arithmetic wires without changing native tuples', () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = new Network(), bus = new Network();
for (let k = 1; k <= 3; k++) bus += input[A] + k;`;
    const compilation = compileSourceProgram({
      path: 'automatic-wire-regression.factorio.ts',
      text: source,
    });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the automatic wire regression to compile.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    const nativeWires = structuredClone(artifact.blueprint.blueprint.wires);
    const nativePositions = artifact.blueprint.blueprint.entities.map((entity) => entity.position);
    const scene = buildPhysicalBlueprintScene(artifact);
    const layout = routePhysicalBlueprintScene(scene);

    expect(nativeWires).toHaveLength(4);
    expect(scene.edges).toHaveLength(4);
    expect(scene.nodes.map(({ position }) => position)).toEqual(nativePositions);
    expect(layout.metrics).toMatchObject({ routedEdges: 4, unresolvedEdges: 0 });
    expect(layout.routes).toHaveLength(4);
    for (const route of layout.routes) expectExactRouteSafe(route, scene);
    assertIndependentRouteSeparation(layout.routes, scene);
    assertNoAmbiguousForeignTouches(layout.routes, scene);
    expect(artifact.blueprint.blueprint.wires).toEqual(nativeWires);
  });

  test('records bounded routing progress separately for the dense 12-device fixture', () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = new Network(), bus = new Network();
for (let k = 1; k <= 12; k++) bus += input[A] + k;`;
    const compilation = compileSourceProgram({
      path: 'dense-wire-regression.factorio.ts',
      text: source,
    });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the dense wire regression to compile.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    const scene = buildPhysicalBlueprintScene(artifact);
    const nativeWires = structuredClone(artifact.blueprint.blueprint.wires);
    const layout = routePhysicalBlueprintScene(scene);

    expect(artifact.blueprint.blueprint.wires).toHaveLength(22);
    expect(layout.routes).toHaveLength(22);
    expect(
      layout.routes
        .filter((route) => route.points === undefined)
        .map(({ edgeId, unresolvedReason }) => ({ edgeId, unresolvedReason })),
    ).toEqual([]);
    expect(layout.metrics).toMatchObject({
      routedEdges: 22,
      unresolvedEdges: 0,
      foreignOverlaps: 0,
    });
    expect(layout.metrics.repairRounds).toBe(5);
    expect(layout.metrics.repairRounds).toBeLessThanOrEqual(
      PHYSICAL_SCENE_LIMITS.routeRepairRounds,
    );
    expect(layout.metrics.routeWork).toBe(235_092);
    expect(layout.metrics.crossingWork).toBe(831);
    expect(layout.metrics.routeWork).toBeLessThan(PHYSICAL_SCENE_LIMITS.sceneRouteWork);
    for (const route of layout.routes) expectExactRouteSafe(route, scene);
    expect(artifact.blueprint.blueprint.wires).toEqual(nativeWires);

    const repairedRouteIds = [
      'wire:0:10:1:11:1',
      'wire:1:10:1:7:1',
      'wire:2:11:1:12:1',
      'wire:9:7:1:8:1',
      'wire:10:8:1:9:1',
    ];
    expect(
      layout.routes
        .filter((route) => repairedRouteIds.includes(route.edgeId))
        .map((route) => ({
          edgeId: route.edgeId,
          length: route.points?.reduce(
            (length, point, index, points) =>
              index === 0
                ? length
                : length +
                  Math.abs(point.x - points[index - 1]!.x) +
                  Math.abs(point.y - points[index - 1]!.y),
            0,
          ),
        })),
    ).toEqual([
      { edgeId: 'wire:0:10:1:11:1', length: 4.265625 },
      { edgeId: 'wire:1:10:1:7:1', length: 3.0625 },
      { edgeId: 'wire:2:11:1:12:1', length: 4.203125 },
      { edgeId: 'wire:9:7:1:8:1', length: 4.078125 },
      { edgeId: 'wire:10:8:1:9:1', length: 4.203125 },
    ]);
  });

  test.each([
    { secondX: 2, routed: 0, unresolved: 2, reason: 'blocked-escape' },
    { secondX: 3, routed: 1, unresolved: 1, reason: 'blocked-escape' },
    { secondX: 3.5, routed: 1, unresolved: 1, reason: 'blocked-escape' },
    { secondX: 4, routed: 2, unresolved: 0 },
    { secondX: 5, routed: 2, unresolved: 0 },
  ])(
    'preserves pinned x=$secondX placements and models overlap advisories',
    ({ secondX, routed, unresolved, reason }) => {
      const source = `const A = Signal('virtual', 'signal-A');
const a = CC(5 * A).at(0.5, 0.5);
const b = new Network(), c = new Network();
b += (a + 1).at(2, 0.5, 4);
c += (b + 0).at(${secondX}, 0.5, 12);`;
      const compilation = compileSourceProgram({
        path: 'pinned-overlap-regression.factorio.ts',
        text: source,
      });
      if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
        throw new Error('Expected the pinned overlap regression to compile.');
      const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
      const nativeWires = structuredClone(artifact.blueprint.blueprint.wires);
      const scene = buildPhysicalBlueprintScene(artifact);
      const layout = routePhysicalBlueprintScene(scene);

      expect(nativeWires).toHaveLength(2);
      expect(artifact.blueprint.blueprint.entities.map((entity) => entity.position)).toEqual([
        { x: 0.5, y: 0.5 },
        { x: 2, y: 0.5 },
        { x: secondX, y: 0.5 },
      ]);
      expect(layout.metrics).toMatchObject({ routedEdges: routed, unresolvedEdges: unresolved });
      if (reason === undefined) {
        expect(scene.placementAdvisories ?? []).toHaveLength(0);
        expect(scene.nodes.every((node) => node.placementAdvisories === undefined)).toBe(true);
      } else {
        expect(
          layout.routes
            .filter((route) => route.points === undefined)
            .map((route) => route.unresolvedReason),
        ).toEqual(Array.from({ length: unresolved }, () => reason));
        expect(
          scene.placementAdvisories?.map(({ code, entityNumbers }) => ({ code, entityNumbers })),
        ).toEqual([{ code: 'BPPLACE001', entityNumbers: [2, 3] }]);
        expect(
          scene.nodes
            .filter((node) => node.placementAdvisories?.length)
            .map(({ entityNumber }) => entityNumber),
        ).toEqual([2, 3]);
      }
      expect(artifact.blueprint.blueprint.wires).toEqual(nativeWires);
    },
  );

  test.each([
    { label: 'empty straight', scene: exactDisplayScene(), optimum: 4 },
    { label: 'empty diagonal', scene: exactDisplayScene([], 2), optimum: 6 },
    {
      label: 'short wall at exact clearance',
      scene: exactDisplayScene([{ left: 1.5, right: 2.5, top: -0.5, bottom: 0.5 }]),
      optimum: 5.125,
    },
    {
      label: 'tall wall beyond the local search window',
      scene: exactDisplayScene([{ left: 1.5, right: 2.5, top: -3, bottom: 3 }]),
      optimum: 10.125,
    },
  ])('routes the exact-length display control: $label', ({ scene, optimum }) => {
    const nativeEdges = structuredClone(scene.edges);
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);

    expect(route.unresolvedReason).toBeUndefined();
    expectExactRouteSafe(route, scene);
    expect(exactRouteLength(route.points!)).toBe(optimum);
    expect(scene.edges).toEqual(nativeEdges);
  });

  test('re-queries an expanded-domain body before routing around a tall wall', () => {
    const scene = exactDisplayScene([
      { left: 1.5, right: 2.5, top: -3, bottom: 3 },
      { left: 1.5, right: 2.5, top: 2.5, bottom: 4 },
      { left: 1.5, right: 2.5, top: -4, bottom: -2.5 },
    ]);
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);

    expect(route.unresolvedReason).toBeUndefined();
    expectExactRouteSafe(route, scene);
    expect(Math.max(...route.points!.map((point) => Math.abs(point.y)))).toBeGreaterThanOrEqual(
      4 + PHYSICAL_DISPLAY_GEOMETRY.clearance - 1e-8,
    );
  });

  test('re-queries foreign tracks in the expanded domain', () => {
    const scene = exactDisplayScene([{ left: 1.5, right: 2.5, top: -3, bottom: 3 }]);
    const foreignTracks = [-3.0625, 3.0625].map((y, index) => ({
      a: { x: 0.125, y },
      b: { x: 3.875, y },
      edgeId: `expanded-foreign-${index}`,
      rootPortKey: `expanded-foreign-root-${index}`,
      electricalGroupId: `expanded-foreign-group-${index}`,
    }));
    const route = routePhysicalBlueprintEdge(
      scene,
      scene.edges[0]!,
      undefined,
      new RouteReservationIndex(foreignTracks),
    );

    expect(route.unresolvedReason).toBeUndefined();
    expectExactRouteSafe(route, scene);
    for (let index = 1; index < route.points!.length; index += 1) {
      const a = route.points![index - 1]!;
      const b = route.points![index]!;
      for (const track of foreignTracks) {
        const overlapsForeignTrack =
          Math.abs(a.y - b.y) < 1e-8 &&
          Math.abs(a.y - track.a.y) < 1e-8 &&
          Math.max(Math.min(a.x, b.x), track.a.x) < Math.min(Math.max(a.x, b.x), track.b.x) - 1e-8;
        expect(overlapsForeignTrack).toBe(false);
      }
    }
  });

  test('uses exact exported positions, owners, footprints, and wire contacts', () => {
    const artifact = physicalArtifact([
      { x: -1.25, y: 2.5 },
      { x: 10.75, y: 2.5 },
      { x: 5, y: 2.5 },
    ]);
    const scene = buildPhysicalBlueprintScene(artifact);

    expect(scene.nodes.map(({ position }) => position)).toEqual([
      { x: -1.25, y: 2.5 },
      { x: 10.75, y: 2.5 },
      { x: 5, y: 2.5 },
    ]);
    expect(scene.nodes[0]?.id).toBe('entity:entity:1');
    expect(scene.nodes[0]?.footprint).toEqual({ width: 1, height: 1 });
    expect(scene.nodes[1]?.footprint).toEqual({ width: 1, height: 2 });
    expect(scene.nodes[2]?.footprint.approximate).toBe(true);
    expect(scene.edges).toEqual([
      expect.objectContaining({
        id: 'wire:0:1:1:2:1',
        kind: 'circuit',
        networkIds: ['network:red'],
        color: 'red',
        from: { entityNumber: 1, connector: 1 },
        to: { entityNumber: 2, connector: 1 },
      }),
    ]);
    expect(scene.approximateFootprints).toBe(1);
    expect(scene.bounds.left).toBeCloseTo(0.6015625, 8);
    expect(scene.bounds.right).toBeGreaterThan(15.9375);
    expect(scene.nodes[0]?.position).toEqual({ x: -1.25, y: 2.5 });
    expect(scene.nodes[0]?.rect).toEqual({ left: -1.75, top: 2, right: -0.75, bottom: 3 });
    expect(scene.nodes[0]?.displayPosition).toEqual({ x: 1.03125, y: 0.6875 });
    expect(scene.nodes[0]?.displayRect).toEqual({
      left: 0.6015625,
      top: 0.2578125,
      right: 1.4609375,
      bottom: 1.1171875,
    });
    expect(scene.nodes[1]?.displayFootprint).toEqual({ width: 0.859375, height: 2.0625 });
  });

  test('builds known ports once with stable roles, color lanes, and direction-relative anchors', () => {
    const first = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 4, y: 0 },
          { x: 6, y: 0 },
          { x: 8, y: 0 },
        ],
        [4, 4, 4, 4, 4],
        [[1, 1, 2, 1]],
      ),
    );
    const expanded = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 4, y: 0 },
          { x: 6, y: 0 },
          { x: 8, y: 0 },
        ],
        [4, 4, 4, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 1, 3, 1],
          [1, 1, 4, 1],
          [1, 1, 5, 1],
        ],
      ),
    );
    const initial = new Map(first.ports.map((port) => [port.key, port]));
    const later = new Map(expanded.ports.map((port) => [port.key, port]));
    expect(first.metrics.contactIndexBuilds).toBe(1);
    expect(expanded.metrics.contactIndexBuilds).toBe(1);
    expect(expanded.metrics.contactEndpointsScanned).toBe(expanded.edges.length * 2);
    expect(initial.get('1:1')).toMatchObject({
      role: 'output',
      color: 'red',
      normal: { x: 1, y: 0 },
    });
    expect(initial.get('1:1')?.anchor).toEqual(later.get('1:1')?.anchor);
    expect(initial.get('1:2')?.anchor).toEqual(later.get('1:2')?.anchor);
    expect(initial.get('2:1')).toMatchObject({ role: 'input', normal: { x: -1, y: 0 } });
    expect(initial.get('2:3')).toMatchObject({ role: 'output', normal: { x: 1, y: 0 } });
    expect(initial.has('2:2')).toBe(true);
    expect(initial.has('2:4')).toBe(true);
    expect(initial.get('2:1')?.anchor).not.toEqual(initial.get('2:2')?.anchor);
    expect(PHYSICAL_DISPLAY_GEOMETRY.contactSpacing).toBeGreaterThan(
      PHYSICAL_DISPLAY_GEOMETRY.trackSpacing,
    );
    expect(PHYSICAL_DISPLAY_GEOMETRY.contactSpacing).toBeCloseTo(
      PHYSICAL_DISPLAY_GEOMETRY.pitch / 4,
      8,
    );
    expect(Math.abs(initial.get('1:1')!.anchor.y - initial.get('1:2')!.anchor.y)).toBeCloseTo(
      PHYSICAL_DISPLAY_GEOMETRY.contactSpacing,
      8,
    );
    expect(Math.abs(initial.get('2:1')!.anchor.y - initial.get('2:2')!.anchor.y)).toBeCloseTo(
      PHYSICAL_DISPLAY_GEOMETRY.contactSpacing,
      8,
    );
    expect(initial.get('2:1')?.observed).toBe(true);
    expect(initial.get('2:2')?.observed).toBe(false);
  });

  test('keeps calibrated bodies and directional contacts aligned in all cardinal rotations', () => {
    const positions = [
      { x: -2.5, y: -1.25 },
      { x: 2.5, y: -1.25 },
      { x: -2.5, y: 2.75 },
      { x: 2.5, y: 2.75 },
    ];
    const directions = [0, 4, 8, 12];
    const names = Array.from({ length: 4 }, () => 'decider-combinator');
    const artifact = physicalArtifact(positions, directions, [], [], names);
    const nativePositions = structuredClone(
      artifact.blueprintProjection.blueprint.blueprint.entities,
    );
    const nativeWires = structuredClone(artifact.blueprintProjection.blueprint.blueprint.wires);
    const scene = buildPhysicalBlueprintScene(artifact);
    const expectedForward = [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ];

    for (let index = 0; index < directions.length; index += 1) {
      const node = scene.nodes[index]!;
      const forward = expectedForward[index]!;
      const input = scene.ports.find((port) => port.key === `${index + 1}:1`)!;
      const greenInput = scene.ports.find((port) => port.key === `${index + 1}:2`)!;
      const output = scene.ports.find((port) => port.key === `${index + 1}:3`)!;
      const greenOutput = scene.ports.find((port) => port.key === `${index + 1}:4`)!;
      const expectedLength =
        PHYSICAL_DISPLAY_GEOMETRY.directionalBodyLength * PHYSICAL_DISPLAY_GEOMETRY.pitch;
      const expectedThickness =
        PHYSICAL_DISPLAY_GEOMETRY.directionalBodyThickness * PHYSICAL_DISPLAY_GEOMETRY.pitch;

      expect(node.displayFootprint.width).toBeCloseTo(
        forward.x === 0 ? expectedThickness : expectedLength,
        8,
      );
      expect(node.displayFootprint.height).toBeCloseTo(
        forward.y === 0 ? expectedThickness : expectedLength,
        8,
      );
      expect(input.normal.x).toBeCloseTo(-forward.x, 8);
      expect(input.normal.y).toBeCloseTo(-forward.y, 8);
      expect(input.color).toBe('red');
      expect(greenInput.color).toBe('green');
      expect(output.normal).toEqual(forward);
      expect(output.color).toBe('red');
      expect(greenOutput.color).toBe('green');
      expect(
        Math.hypot(input.anchor.x - greenInput.anchor.x, input.anchor.y - greenInput.anchor.y),
      ).toBeCloseTo(PHYSICAL_DISPLAY_GEOMETRY.pitch / 4, 8);
      expect(
        Math.hypot(output.anchor.x - greenOutput.anchor.x, output.anchor.y - greenOutput.anchor.y),
      ).toBeCloseTo(PHYSICAL_DISPLAY_GEOMETRY.pitch / 4, 8);
      expect(input.observed).toBe(false);
      expect(output.observed).toBe(false);
      expect(
        (node.position.x - Math.floor(positions[0]!.x)) * PHYSICAL_DISPLAY_GEOMETRY.pitch,
      ).toBe(node.displayPosition.x);
      if (input.normal.x < 0) expect(input.anchor.x).toBeCloseTo(node.displayRect.left, 8);
      else if (input.normal.x > 0) expect(input.anchor.x).toBeCloseTo(node.displayRect.right, 8);
      else if (input.normal.y < 0) expect(input.anchor.y).toBeCloseTo(node.displayRect.top, 8);
      else expect(input.anchor.y).toBeCloseTo(node.displayRect.bottom, 8);
    }

    expect(scene.nodes.map(({ position, direction }) => ({ position, direction }))).toEqual(
      nativePositions.map(({ position, direction }) => ({ position, direction })),
    );
    expect(scene.edges).toEqual(nativeWires);
    expect(scene.nodes[0]?.displayPosition.x).toBeCloseTo(0.5 * PHYSICAL_DISPLAY_GEOMETRY.pitch, 8);
    expect(scene.nodes[0]?.displayPosition.y).toBeCloseTo(
      0.75 * PHYSICAL_DISPLAY_GEOMETRY.pitch,
      8,
    );
  });

  test('keeps disconnected components separate and uses concrete connector colors', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 3, y: 0 },
          { x: 0, y: 3 },
          { x: 3, y: 3 },
        ],
        [4, 4, 4, 4],
        [
          [1, 1, 2, 3],
          [3, 2, 4, 4],
        ],
      ),
    );
    expect(scene.edges[0]?.electricalGroupId).toBeDefined();
    expect(scene.edges[1]?.electricalGroupId).toBeDefined();
    expect(scene.edges[0]?.electricalGroupId).not.toBe(scene.edges[1]?.electricalGroupId);
    expect(scene.ports.find((port) => port.key === '1:1')?.color).toBe('red');
    expect(scene.ports.find((port) => port.key === '3:2')?.color).toBe('green');

    const fanout = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 3, y: 0 },
          { x: 0, y: 3 },
        ],
        [4, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 1, 3, 1],
        ],
      ),
    );
    expect(fanout.edges[0]?.electricalGroupId).toBe(fanout.edges[1]?.electricalGroupId);
  });

  test('keeps red and green wires separate between the same pair of entities', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
        [4, 4],
        [
          [1, 1, 2, 1],
          [1, 2, 2, 2],
        ],
        [],
        ['constant-combinator', 'constant-combinator'],
      ),
    );
    const layout = routePhysicalBlueprintScene(scene);
    expect(scene.edges.map((edge) => edge.color)).toEqual(['red', 'green']);
    expect(scene.edges[0]?.electricalGroupId).not.toBe(scene.edges[1]?.electricalGroupId);
    expect(scene.ports.find((port) => port.key === '1:1')?.color).toBe('red');
    expect(scene.ports.find((port) => port.key === '1:2')?.color).toBe('green');
    expect(layout.routes.every((route) => route.points !== undefined)).toBe(true);
    expect(layout.metrics.foreignOverlaps).toBe(0);
    assertIndependentRouteSeparation(layout.routes, scene);
  });

  test('routes red and green wires from separate ports on the same left side', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: -4, y: -2 },
          { x: -4, y: 2 },
        ],
        [12, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 2, 3, 1],
        ],
        [],
        Array(3).fill('constant-combinator'),
      ),
    );
    const layout = routePhysicalBlueprintScene(scene);
    expect(layout.metrics.routedEdges).toBe(2);
    expect(layout.metrics.unresolvedEdges).toBe(0);
    expect(layout.metrics.foreignOverlaps).toBe(0);
    expect(layout.routes.map((route) => route.rootPortKey)).toEqual(['1:1', '1:2']);
    expect(layout.junctions).toHaveLength(0);
    for (const route of layout.routes) assertIndependentOrthogonalClearance(route, scene);
    assertIndependentRouteSeparation(layout.routes, scene);
    assertNoAmbiguousForeignTouches(layout.routes, scene);
  });

  test('keeps a three-target port fanout stable when a fourth wire is added', () => {
    const positions = [
      { x: 0, y: 0 },
      { x: 4, y: -2 },
      { x: 4, y: 0 },
      { x: 4, y: 2 },
      { x: 4, y: 4 },
    ];
    const directions = [4, 0, 0, 0, 0];
    const firstThree = buildPhysicalBlueprintScene(
      physicalArtifact(positions.slice(0, 4), directions.slice(0, 4), [
        [1, 1, 2, 1],
        [1, 1, 3, 1],
        [1, 1, 4, 1],
      ]),
    );
    const withFourth = buildPhysicalBlueprintScene(
      physicalArtifact(positions, directions, [
        [1, 1, 2, 1],
        [1, 1, 3, 1],
        [1, 1, 4, 1],
        [1, 1, 5, 1],
      ]),
    );
    const firstLayout = routePhysicalBlueprintScene(firstThree);
    const expandedLayout = routePhysicalBlueprintScene(withFourth);
    expect(withFourth.ports.find((port) => port.key === '1:1')?.anchor).toEqual(
      firstThree.ports.find((port) => port.key === '1:1')?.anchor,
    );
    expect(firstLayout.routes.every((route) => route.points !== undefined)).toBe(true);
    expect(expandedLayout.routes).toHaveLength(4);
    expect(expandedLayout.routes.every((route) => route.points !== undefined)).toBe(true);
    for (const route of expandedLayout.routes) expect(route.work).toBeLessThanOrEqual(500_000);
    expect(expandedLayout.metrics.routeWork).toBeLessThanOrEqual(500_000);
  });

  test('routes four targets through a rooted shared prefix and exposes only its real fork', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 4, y: -2 },
          { x: 4, y: 0 },
          { x: 4, y: 2 },
          { x: 4, y: 4 },
        ],
        [4, 4, 4, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 1, 3, 1],
          [1, 1, 4, 1],
          [1, 1, 5, 1],
        ],
        [],
        Array(5).fill('constant-combinator'),
      ),
    );
    const originalEdges = structuredClone(scene.edges);
    const layout = routePhysicalBlueprintScene(scene);
    expect(layout.routes.map((route) => route.edgeId)).toEqual(scene.edges.map((edge) => edge.id));
    expect(layout.routes.every((route) => route.points !== undefined)).toBe(true);
    expect(layout.routes.every((route) => route.rootPortKey === '1:1')).toBe(true);
    for (const route of layout.routes) assertIndependentOrthogonalClearance(route, scene);
    expect(layout.metrics.foreignOverlaps).toBe(0);
    expect(layout.junctions.length).toBeGreaterThan(0);
    expect(layout.junctions.every((junction) => junction.rootPortKey === '1:1')).toBe(true);
    assertIndependentRouteSeparation(layout.routes, scene);
    expect(scene.edges).toEqual(originalEdges);
  });

  test('rotates the built-in rectangular footprint using normalized blueprint directions', () => {
    const vertical = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
        [0, 0],
      ),
    );
    const horizontal = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
        [0, 12],
      ),
    );
    expect(vertical.nodes[1]?.footprint).toEqual({ width: 1, height: 2 });
    expect(horizontal.nodes[1]?.footprint).toEqual({ width: 2, height: 1 });
    const diagonal = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
        [0, 2],
      ),
    ).nodes[1]?.footprint;
    expect(diagonal?.approximate).toBe(true);
    expect(diagonal?.width).toBeCloseTo(diagonal?.height ?? 0);

    const rotatedPorts = buildPhysicalBlueprintScene(
      physicalArtifact([{ x: 0, y: 0 }], [0], [], [], ['arithmetic-combinator']),
    );
    expect(rotatedPorts.ports.find((port) => port.key === '1:3')?.normal).toEqual({ x: 0, y: -1 });
  });

  test('returns a display limitation for an unrepresentable coordinate span without rejecting the artifact', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact([
        { x: -1e308, y: 0 },
        { x: 1e308, y: 0 },
      ]),
    );
    expect(scene.displayGeometrySupported).toBe(false);
    expect(scene.nodes).toHaveLength(2);
    const layout = routePhysicalBlueprintScene(scene);
    expect(layout.routes[0]?.unresolvedReason).toBe('unsupported-display-geometry');
  });

  test('reports a blocked port escape instead of routing through an overlapping body', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 8, y: 0 },
          { x: 0.5, y: 0 },
        ],
        [4, 0, 0],
      ),
    );
    expect(routePhysicalBlueprintEdge(scene, scene.edges[0]!).unresolvedReason).toBe(
      'blocked-escape',
    );
  });

  test.each([
    {
      label: 'source',
      positions: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 0.024, y: 0 },
      ],
      wires: [[1, 1, 2, 1]] as const,
    },
    {
      label: 'target',
      positions: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 3.976, y: 0 },
      ],
      wires: [[1, 1, 2, 1]] as const,
    },
  ])('checks the complete $label escape stub against every other body', ({ positions, wires }) => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        positions,
        [4, 4, 4],
        wires,
        [],
        ['constant-combinator', 'constant-combinator', 'constant-combinator'],
      ),
    );
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);
    expect(route.points).toBeUndefined();
    expect(route.unresolvedReason).toBe('blocked-escape');
  });

  test('keeps every physical body as an obstacle when one producer owns several bodies', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 12, y: 0 },
          { x: 6, y: 0 },
        ],
        [4, 4, 4],
        [[1, 1, 2, 1]],
        [],
        ['constant-combinator', 'constant-combinator', 'constant-combinator'],
        'producer:many-bodies',
      ),
    );
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);
    expect(scene.nodes.map((node) => node.id)).toEqual([
      'producer:producer:many-bodies',
      'producer:producer:many-bodies',
      'producer:producer:many-bodies',
    ]);
    expect(scene.nodes.map((node) => node.entityNumber)).toEqual([1, 2, 3]);
    expect(route.points).toBeDefined();
    assertIndependentOrthogonalClearance(route, scene);
  });

  test('keeps geometrically crossing exported edges independent without adding a junction', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
        ],
        [0, 0, 0, 0],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
        ],
      ),
    );
    expect(scene.nodes).toHaveLength(4);
    expect(scene.edges.map((edge) => edge.id)).toEqual(['wire:0:1:1:2:1', 'wire:1:3:1:4:1']);
    expect(derivePhysicalBlueprintJunctions(scene, perpendicularCrossingRoutes(scene))).toEqual([]);
    const routes = perpendicularCrossingRoutes(scene);
    const crossings = derivePhysicalBlueprintCrossings(scene, routes);
    expect(crossings).toEqual([
      {
        point: { x: 0, y: 0 },
        underEdgeId: scene.edges[1]!.id,
        overEdgeId: scene.edges[0]!.id,
        underOrientation: 'vertical',
        underClearance: 3,
        overClearance: 3,
      },
    ]);
    expect(derivePhysicalBlueprintCrossings(scene, [...routes].reverse())).toEqual(crossings);
  });

  test('keeps red and green independent crossings visibly separate', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
        ],
        [0, 0, 0, 0],
        [
          [1, 1, 2, 1],
          [3, 2, 4, 2],
        ],
      ),
    );
    expect(scene.edges[0]?.electricalGroupId).not.toBe(scene.edges[1]?.electricalGroupId);
    expect(derivePhysicalBlueprintCrossings(scene, perpendicularCrossingRoutes(scene))).toEqual([
      {
        point: { x: 0, y: 0 },
        underEdgeId: scene.edges[0]!.id,
        overEdgeId: scene.edges[1]!.id,
        underOrientation: 'horizontal',
        underClearance: 3,
        overClearance: 3,
      },
    ]);
  });

  test('suppresses a crossing gap near a physical port', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
        ],
        [0, 0, 0, 0],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
        ],
      ),
    );
    const port = scene.ports[0]!;
    expect(
      derivePhysicalBlueprintCrossings(scene, perpendicularCrossingRoutes(scene, port.anchor)),
    ).toEqual([]);
  });

  test('suppresses a crossing gap that would consume a short segment', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
        ],
        [0, 0, 0, 0],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
        ],
      ),
    );
    const [horizontal, vertical] = perpendicularCrossingRoutes(scene);
    expect(
      derivePhysicalBlueprintCrossings(scene, [
        {
          ...horizontal!,
          points: [
            { x: -3, y: 0 },
            { x: -2, y: 0 },
            { x: -0.1, y: 0 },
            { x: 4, y: 0 },
            { x: 5, y: 0 },
          ],
        },
        vertical!,
      ]),
    ).toEqual([]);
  });

  test('indexes crossings in a locally congested group of independent routes', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
          { x: -5, y: 1 },
          { x: 5, y: 1 },
        ],
        [0, 0, 0, 0, 0, 0],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
          [5, 1, 6, 1],
        ],
      ),
    );
    const routes = [
      ...perpendicularCrossingRoutes(scene),
      {
        edgeId: scene.edges[2]!.id,
        rootPortKey: '5:1',
        approximateAnchors: true as const,
        work: 0,
        points: [
          { x: -5, y: 0.5 },
          { x: -4, y: 0.5 },
          { x: -3, y: 0.5 },
          { x: 3, y: 0.5 },
          { x: 4, y: 0.5 },
          { x: 5, y: 0.5 },
        ],
      },
    ];
    expect(derivePhysicalBlueprintCrossings(scene, routes).map(({ point }) => point)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0.5 },
    ]);
  });

  test('derives a same-component X junction outside the rooted shared prefix', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 6, y: 0 },
          { x: 0, y: -6 },
        ],
        [4, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 1, 3, 1],
        ],
      ),
    );
    const root = scene.ports.find((port) => port.key === '1:1')!;
    const crossing = { x: root.escape.x + 3, y: root.escape.y };
    const routes = [
      {
        edgeId: scene.edges[0]!.id,
        rootPortKey: '1:1',
        approximateAnchors: true as const,
        work: 0,
        points: [root.anchor, root.escape, { x: root.escape.x + 6, y: root.escape.y }],
      },
      {
        edgeId: scene.edges[1]!.id,
        rootPortKey: '1:1',
        approximateAnchors: true as const,
        work: 0,
        points: [
          root.anchor,
          root.escape,
          { x: root.escape.x, y: root.escape.y - 2 },
          { x: crossing.x, y: root.escape.y - 2 },
          { x: crossing.x, y: root.escape.y + 2 },
        ],
      },
    ];

    expect(derivePhysicalBlueprintJunctions(scene, routes)).toEqual([
      {
        point: root.escape,
        edgeIds: scene.edges.map((edge) => edge.id).sort(),
      },
      {
        point: crossing,
        edgeIds: scene.edges.map((edge) => edge.id).sort(),
      },
    ]);
    expect(derivePhysicalBlueprintCrossings(scene, routes)).toEqual([]);
  });

  test('marks T forks and retains every wire through subdivision and reversal', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 6, y: 0 },
          { x: 0, y: -6 },
          { x: 0, y: 6 },
        ],
        [4, 4, 4, 4],
        [
          [1, 1, 2, 1],
          [1, 1, 3, 1],
          [1, 1, 4, 1],
        ],
      ),
    );
    const root = scene.ports.find((port) => port.key === '1:1')!;
    const branch = { x: root.escape.x + 2, y: root.escape.y };
    const routes = [
      {
        edgeId: scene.edges[0]!.id,
        rootPortKey: root.key,
        approximateAnchors: true as const,
        work: 0,
        points: [root.anchor, root.escape, branch, { x: branch.x + 2, y: branch.y }],
      },
      {
        edgeId: scene.edges[1]!.id,
        rootPortKey: root.key,
        approximateAnchors: true as const,
        work: 0,
        points: [root.anchor, root.escape, branch, { x: branch.x, y: branch.y - 2 }],
      },
      {
        edgeId: scene.edges[2]!.id,
        rootPortKey: root.key,
        approximateAnchors: true as const,
        work: 0,
        points: [root.anchor, root.escape, branch, { x: branch.x, y: branch.y + 2 }],
      },
    ];
    const topology = (items: typeof routes) =>
      derivePhysicalBlueprintJunctions(scene, items).map(({ point, edgeIds }) => ({
        point,
        edgeIds,
      }));
    const expectedEdges = scene.edges.map((edge) => edge.id).sort();
    expect(topology(routes)).toContainEqual({ point: branch, edgeIds: expectedEdges });

    const tFork = topology(routes.slice(0, 2));
    expect(tFork).toContainEqual({
      point: branch,
      edgeIds: scene.edges
        .slice(0, 2)
        .map((edge) => edge.id)
        .sort(),
    });

    const subdividedAndReversed = routes.map((route) => ({
      ...route,
      points: [...route.points]
        .flatMap((point, index, points) => {
          if (index === points.length - 1) return [point];
          const next = points[index + 1]!;
          return [point, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }];
        })
        .reverse(),
    }));
    expect(topology(subdividedAndReversed)).toEqual(topology(routes));
  });

  test('does not add a junction to a foreign-component X crossing', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -5, y: 0 },
          { x: 5, y: 0 },
          { x: 0, y: -5 },
          { x: 0, y: 5 },
        ],
        [4, 4, 4, 4],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
        ],
      ),
    );
    const routes = scene.edges.map((edge, index) => ({
      edgeId: edge.id,
      rootPortKey: `${edge.from.entityNumber}:${edge.from.connector}`,
      approximateAnchors: true as const,
      work: 0,
      points:
        index === 0
          ? [
              { x: -3, y: 0 },
              { x: 3, y: 0 },
            ]
          : [
              { x: 0, y: -3 },
              { x: 0, y: 3 },
            ],
    }));

    expect(scene.edges[0]?.electricalGroupId).not.toBe(scene.edges[1]?.electricalGroupId);
    expect(derivePhysicalBlueprintJunctions(scene, routes)).toEqual([]);
  });

  test('routes around body rectangles with orthogonal bends and keeps edge identity', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 5, y: 0 },
      ]),
    );
    const edge = scene.edges[0]!;
    const route = routePhysicalBlueprintEdge(scene, edge);
    expect(route.edgeId).toBe(edge.id);
    expect(route.points).toBeDefined();
    expect(route.unresolvedReason).toBeUndefined();
    expect(route.points!.length).toBeGreaterThan(2);
    for (let index = 1; index < route.points!.length; index += 1) {
      const previous = route.points![index - 1]!;
      const current = route.points![index]!;
      expect(previous.x === current.x || previous.y === current.y).toBe(true);
    }
    const blocker = scene.nodes[2]!.displayRect;
    for (let index = 1; index < route.points!.length; index += 1) {
      const a = route.points![index - 1]!;
      const b = route.points![index]!;
      const crossesBlocker =
        (a.x === b.x &&
          a.x > blocker.left &&
          a.x < blocker.right &&
          Math.max(a.y, b.y) > blocker.top &&
          Math.min(a.y, b.y) < blocker.bottom) ||
        (a.y === b.y &&
          a.y > blocker.top &&
          a.y < blocker.bottom &&
          Math.max(a.x, b.x) > blocker.left &&
          Math.min(a.x, b.x) < blocker.right);
      expect(crossesBlocker).toBe(false);
    }
    for (const endpoint of scene.nodes.slice(0, 2)) {
      const endpointRect = endpoint.displayRect;
      for (let index = 2; index < route.points!.length - 1; index += 1) {
        const a = route.points![index - 1]!;
        const b = route.points![index]!;
        const crossesEndpointBody =
          (a.x === b.x &&
            a.x > endpointRect.left &&
            a.x < endpointRect.right &&
            Math.max(a.y, b.y) > endpointRect.top &&
            Math.min(a.y, b.y) < endpointRect.bottom) ||
          (a.y === b.y &&
            a.y > endpointRect.top &&
            a.y < endpointRect.bottom &&
            Math.max(a.x, b.x) > endpointRect.left &&
            Math.min(a.x, b.x) < endpointRect.right);
        expect(crossesEndpointBody).toBe(false);
      }
    }
  });

  test('gives distinct same-switch copper contacts nonzero boundary paths', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact([{ x: 0, y: 0 }], [0], [[1, 5, 1, 6]], ['1:5', '1:6'], ['power-switch']),
    );
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);
    expect(scene.edges[0]?.from.copper).toBe(true);
    expect(scene.edges[0]?.to.copper).toBe(true);
    expect(route.points).toBeDefined();
    expect(route.points!.length).toBeGreaterThan(2);
    expect(route.bounds).toBeDefined();
    expect(route.bounds!.left).toBeLessThan(route.bounds!.right);
    const layout = routePhysicalBlueprintScene(scene);
    expect(layout.routes[0]?.rootPortKey).toBe('1:5');
    expect(layout.junctions).toHaveLength(0);
    assertIndependentOrthogonalClearance(layout.routes[0]!, scene);
    const endpointBody = scene.nodes[0]!.displayRect;
    for (let index = 2; index < route.points!.length - 1; index += 1) {
      const a = route.points![index - 1]!;
      const b = route.points![index]!;
      const crossesBody =
        (a.x === b.x &&
          a.x > endpointBody.left &&
          a.x < endpointBody.right &&
          Math.max(a.y, b.y) > endpointBody.top &&
          Math.min(a.y, b.y) < endpointBody.bottom) ||
        (a.y === b.y &&
          a.y > endpointBody.top &&
          a.y < endpointBody.bottom &&
          Math.max(a.x, b.x) > endpointBody.left &&
          Math.min(a.x, b.x) < endpointBody.right);
      expect(crossesBody).toBe(false);
    }
  });

  test('blocks a same-Entity copper escape when another body crosses its stub', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: 0, y: 0 },
          { x: 0.5, y: 0 },
        ],
        [0, 0],
        [[1, 5, 1, 6]],
        ['1:5', '1:6'],
        ['power-switch', 'constant-combinator'],
      ),
    );
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);
    expect(route.points).toBeUndefined();
    expect(route.unresolvedReason).toBe('blocked-escape');
  });

  test('routes around two body obstacles without changing the exported edge', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact([
        { x: 0, y: 0 },
        { x: 12, y: 0 },
        { x: 5, y: 0 },
        { x: 8, y: 0 },
      ]),
    );
    const edge = scene.edges[0]!;
    const route = routePhysicalBlueprintEdge(scene, edge);
    expect(route.edgeId).toBe(edge.id);
    expect(route.points).toBeDefined();
    expect(scene.edges).toHaveLength(1);
    for (const blocker of scene.nodes.slice(2)) {
      for (let index = 1; index < route.points!.length; index += 1) {
        const a = route.points![index - 1]!;
        const b = route.points![index]!;
        const crossesBlocker =
          (a.x === b.x &&
            a.x > blocker.displayRect.left &&
            a.x < blocker.displayRect.right &&
            Math.max(a.y, b.y) > blocker.displayRect.top &&
            Math.min(a.y, b.y) < blocker.displayRect.bottom) ||
          (a.y === b.y &&
            a.y > blocker.displayRect.top &&
            a.y < blocker.displayRect.bottom &&
            Math.max(a.x, b.x) > blocker.displayRect.left &&
            Math.min(a.x, b.x) < blocker.displayRect.right);
        expect(crossesBlocker).toBe(false);
      }
    }
  });

  test('reports long-route budget exhaustion instead of drawing through unchecked bodies', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact([
        { x: -20_000, y: 0 },
        { x: 20_000, y: 0 },
      ]),
    );
    const route = routePhysicalBlueprintEdge(scene, scene.edges[0]!);
    expect(route.points).toBeUndefined();
    expect(route.unresolvedReason).toBe('obstacle-budget');
  });

  test('routes every edge in the unchanged default sample source artifact', () => {
    const compilation = compileSourceProgram({ path: 'main.factorio.ts', text: sampleSource });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the unchanged default source to compile.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    const nativeBlueprint = structuredClone(artifact.blueprintProjection.blueprint.blueprint);
    const scene = buildPhysicalBlueprintScene(artifact);
    const layout = routePhysicalBlueprintScene(scene);
    expect(scene.nodes).toHaveLength(5);
    expect(scene.edges).toHaveLength(4);
    expect(layout.routes).toHaveLength(4);
    expect(layout.metrics.routedEdges).toBe(4);
    expect(layout.metrics.unresolvedEdges).toBe(0);
    expect(layout.metrics.foreignOverlaps).toBe(0);
    for (const route of layout.routes) {
      assertIndependentOrthogonalClearance(route, scene);
      const edge = scene.edges.find((candidate) => candidate.id === route.edgeId)!;
      const rootAtTo = route.rootPortKey === `${edge.to.entityNumber}:${edge.to.connector}`;
      const sourceEndpoint = rootAtTo ? edge.to : edge.from;
      const targetEndpoint = rootAtTo ? edge.from : edge.to;
      expect(route.points?.[0]).toEqual(
        scene.ports.find(
          (port) => port.key === `${sourceEndpoint.entityNumber}:${sourceEndpoint.connector}`,
        )?.anchor,
      );
      expect(route.points?.at(-1)).toEqual(
        scene.ports.find(
          (port) => port.key === `${targetEndpoint.entityNumber}:${targetEndpoint.connector}`,
        )?.anchor,
      );
    }
    assertIndependentRouteSeparation(layout.routes, scene);
    expect(artifact.blueprintProjection.blueprint.blueprint).toEqual(nativeBlueprint);
  });

  test('routes the four-screen power-switch clock topology without losing native wires', () => {
    const artifact = clockTopologyArtifact();
    const nativeBlueprint = structuredClone(artifact.blueprintProjection.blueprint.blueprint);
    const scene = buildPhysicalBlueprintScene(artifact);
    const layout = routePhysicalBlueprintScene(scene);

    expect(scene.nodes).toHaveLength(76);
    expect(scene.edges).toHaveLength(78);
    expect(layout.routes).toHaveLength(78);
    expect(layout.metrics).toMatchObject({
      routedEdges: 78,
      unresolvedEdges: 0,
      foreignOverlaps: 0,
    });
    expect(artifact.blueprintProjection.blueprint.blueprint).toEqual(nativeBlueprint);
    for (const route of layout.routes) assertIndependentOrthogonalClearance(route, scene);
    assertIndependentRouteSeparation(layout.routes, scene);
    assertNoAmbiguousForeignTouches(layout.routes, scene);

    const slicedJob = createPhysicalBlueprintRouteJob(scene, { workQuantum: 512 });
    const slicedSteps: ReturnType<typeof slicedJob.step>[] = [];
    let slicedLayout: ReturnType<typeof routePhysicalBlueprintScene> | undefined;
    while (slicedLayout === undefined) {
      const slice = slicedJob.step();
      slicedSteps.push(slice);
      if (slice.layout !== undefined) slicedLayout = slice.layout;
    }
    expect(
      slicedSteps.slice(0, -1).every((slice) => slice.work <= 512),
      JSON.stringify(
        slicedSteps
          .filter((slice) => slice.work > 512)
          .map((slice) => ({ work: slice.work, completed: slice.completedEdges })),
      ),
    ).toBe(true);
    expect(slicedLayout.routes).toEqual(layout.routes);
    expect(slicedLayout.junctions).toEqual(layout.junctions);
    expect(slicedLayout.metrics.routeWork).toBe(layout.metrics.routeWork);
    expect(
      slicedSteps.some(
        (slice, index) =>
          index > 0 &&
          slice.completedEdges === slicedSteps[index - 1]!.completedEdges &&
          slice.completedEdges < scene.edges.length,
      ),
    ).toBe(true);
    expect(
      slicedSteps.some((slice) => slice.completedEdges === scene.edges.length && !slice.done),
    ).toBe(true);

    const cancelledJob = createPhysicalBlueprintRouteJob(scene, { workQuantum: 256 });
    let cancellationSlice = cancelledJob.step();
    while (cancellationSlice.completedEdges < 3) cancellationSlice = cancelledJob.step();
    const pendingEdge = cancelledJob.step();
    expect(pendingEdge).toMatchObject({ done: false, completedEdges: 3, totalEdges: 78 });
    expect(pendingEdge.work).toBeLessThanOrEqual(256);
    cancelledJob.cancel();
    expect(cancelledJob.step()).toMatchObject({ done: true, cancelled: true });

    const finalizationCancelJob = createPhysicalBlueprintRouteJob(scene, { workQuantum: 256 });
    let finalizationSlice = finalizationCancelJob.step();
    while (finalizationSlice.completedEdges < scene.edges.length)
      finalizationSlice = finalizationCancelJob.step();
    finalizationSlice = finalizationCancelJob.step();
    expect(finalizationSlice).toMatchObject({ done: false, completedEdges: 78, totalEdges: 78 });
    expect(finalizationSlice.work).toBeGreaterThan(0);
    expect(finalizationSlice.work).toBeLessThanOrEqual(256);
    finalizationCancelJob.cancel();
    expect(finalizationCancelJob.step()).toMatchObject({ done: true, cancelled: true });
  });

  test('indexes nested, touching, near, and negative route reservations like a brute-force query', () => {
    const reservations = [
      { id: 'h-wide', a: { x: -5, y: -2 }, b: { x: 5, y: -2 } },
      { id: 'h-nested', a: { x: -2, y: -2 }, b: { x: 1, y: -2 } },
      { id: 'h-touch-left', a: { x: -8, y: -2 }, b: { x: -5, y: -2 } },
      { id: 'h-touch-right', a: { x: 5, y: -2 }, b: { x: 8, y: -2 } },
      { id: 'h-near-row', a: { x: -1, y: -2.000000005 }, b: { x: 2, y: -2.000000005 } },
      { id: 'h-near-but-outside', a: { x: -1, y: -2.00000002 }, b: { x: 2, y: -2.00000002 } },
      { id: 'v-wide', a: { x: -3, y: -5 }, b: { x: -3, y: 5 } },
      { id: 'v-nested', a: { x: -3, y: -1 }, b: { x: -3, y: 2 } },
      { id: 'v-touch', a: { x: -3, y: 5 }, b: { x: -3, y: 7 } },
      { id: 'v-near-column', a: { x: -3.000000005, y: -1 }, b: { x: -3.000000005, y: 2 } },
    ].map(({ id, ...reservation }) => ({
      ...reservation,
      edgeId: id,
      rootPortKey: `root:${id}`,
      electricalGroupId: `group:${id}`,
    }));
    const index = new RouteReservationIndex(reservations.slice(0, 4));
    index.addAll(reservations.slice(4));
    const epsilon = 1e-8;
    const ids = (items: readonly { edgeId: string }[]) => items.map((item) => item.edgeId).sort();
    const bruteWithin = (bounds: { left: number; top: number; right: number; bottom: number }) =>
      reservations
        .filter((reservation) => {
          const horizontal = Math.abs(reservation.a.y - reservation.b.y) <= epsilon;
          const fixed = horizontal ? reservation.a.y : reservation.a.x;
          const low = horizontal
            ? Math.min(reservation.a.x, reservation.b.x)
            : Math.min(reservation.a.y, reservation.b.y);
          const high = horizontal
            ? Math.max(reservation.a.x, reservation.b.x)
            : Math.max(reservation.a.y, reservation.b.y);
          return horizontal
            ? fixed >= bounds.top - epsilon &&
                fixed <= bounds.bottom + epsilon &&
                high > bounds.left + epsilon &&
                low < bounds.right - epsilon
            : fixed >= bounds.left - epsilon &&
                fixed <= bounds.right + epsilon &&
                high > bounds.top + epsilon &&
                low < bounds.bottom - epsilon;
        })
        .map((reservation) => reservation.edgeId)
        .sort();
    const bruteSegment = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      reservations
        .filter((reservation) => {
          const horizontal = Math.abs(a.y - b.y) <= epsilon;
          const reservationHorizontal = Math.abs(reservation.a.y - reservation.b.y) <= epsilon;
          if (horizontal !== reservationHorizontal) return false;
          const fixed = horizontal ? a.y : a.x;
          const reservationFixed = horizontal ? reservation.a.y : reservation.a.x;
          const low = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
          const high = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
          const reservationLow = horizontal
            ? Math.min(reservation.a.x, reservation.b.x)
            : Math.min(reservation.a.y, reservation.b.y);
          const reservationHigh = horizontal
            ? Math.max(reservation.a.x, reservation.b.x)
            : Math.max(reservation.a.y, reservation.b.y);
          return (
            Math.abs(fixed - reservationFixed) <= epsilon &&
            reservationHigh > low + epsilon &&
            reservationLow < high - epsilon
          );
        })
        .map((reservation) => reservation.edgeId)
        .sort();

    const rectangles = [
      { left: -4, top: -2.00000001, right: 2, bottom: -1.99999999 },
      { left: -3.00000001, top: -2, right: -2.99999999, bottom: 3 },
      { left: -7, top: -4, right: -4, bottom: -3 },
      { left: -1, top: -2.00000004, right: 2, bottom: -2.00000001 },
    ];
    for (const bounds of rectangles) {
      const actual = index.queryWithin(bounds, 10_000);
      expect(actual.exhausted).toBe(false);
      expect(ids(actual.reservations)).toEqual(bruteWithin(bounds));
      expect(actual.checks).toBeGreaterThanOrEqual(actual.reservations.length);
    }
    for (const [a, b] of [
      [
        { x: -4, y: -2 },
        { x: 1, y: -2 },
      ],
      [
        { x: -3, y: -4 },
        { x: -3, y: 2 },
      ],
      [
        { x: -8, y: -2 },
        { x: -5, y: -2 },
      ],
      [
        { x: -1, y: -2.000000005 },
        { x: 2, y: -2.000000005 },
      ],
    ] as const) {
      const actual = index.query(a, b, 10_000);
      expect(actual.exhausted).toBe(false);
      expect(ids(actual.reservations)).toEqual(bruteSegment(a, b));
      expect(actual.checks).toBeGreaterThanOrEqual(actual.reservations.length);
    }
    expect(index.query({ x: -4, y: -2 }, { x: 1, y: -2 }, 0).exhausted).toBe(true);
  });

  test('routes every edge in a dense fixture without changing its native endpoints', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -2, y: 0 },
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 0, y: -2 },
          { x: 0, y: 2 },
        ],
        [4, 4, 4, 0, 0],
        [
          [1, 1, 2, 1],
          [2, 3, 3, 1],
          [3, 1, 4, 1],
          [3, 2, 5, 1],
        ],
        [],
        [
          'constant-combinator',
          'arithmetic-combinator',
          'decider-combinator',
          'constant-combinator',
          'constant-combinator',
        ],
      ),
    );
    const nativeEdges = structuredClone(scene.edges);
    const layout = routePhysicalBlueprintScene(scene);
    expect(scene.nodes).toHaveLength(5);
    expect(layout.routes).toHaveLength(4);
    expect(layout.routes.filter((route) => route.points !== undefined)).toHaveLength(4);
    expect(layout.routes.map((route) => route.edgeId)).toEqual(scene.edges.map((edge) => edge.id));
    expect(layout.metrics).toMatchObject({
      routedEdges: 4,
      unresolvedEdges: 0,
      foreignOverlaps: 0,
    });
    expect(layout.metrics.repairRounds).toBeLessThanOrEqual(1);
    expect(layout.metrics.routeWork).toBeLessThanOrEqual(PHYSICAL_SCENE_LIMITS.sceneRouteWork);
    expect(layout.metrics.packingWork).toBeLessThanOrEqual(PHYSICAL_SCENE_LIMITS.routePackingWork);
    expect(layout.junctions).toHaveLength(1);
    expect(layout.junctions[0]).toMatchObject({
      rootPortKey: '3:1',
      edgeIds: [scene.edges[1]!.id, scene.edges[2]!.id].sort(),
    });
    for (const route of layout.routes) assertIndependentOrthogonalClearance(route, scene);
    assertIndependentRouteSeparation(layout.routes, scene);
    expect(scene.edges).toEqual(nativeEdges);
  });

  test('measures the archived dense native geometry through the scene router', () => {
    // Keep only native centers, directions, and connector pairs; display paths stay out of the input.
    const positions = [
      { x: 1, y: 0.5 },
      { x: 3, y: 0.5 },
      { x: 5, y: 0.5 },
      { x: 7, y: 0.5 },
      { x: 1, y: 1.5 },
      { x: 3, y: 1.5 },
      { x: 5, y: 1.5 },
      { x: 7, y: 1.5 },
      { x: 1, y: 2.5 },
      { x: 3, y: 2.5 },
      { x: 5, y: 2.5 },
      { x: 7, y: 2.5 },
    ];
    const directions = [4, 4, 4, 4, 4, 4, 4, 4, 12, 12, 12, 12];
    const wires: readonly (readonly [number, number, number, number])[] = [
      [1, 3, 2, 1],
      [1, 3, 9, 1],
      [5, 3, 6, 1],
      [2, 3, 3, 1],
      [6, 3, 7, 1],
      [3, 3, 4, 1],
      [3, 3, 11, 1],
      [7, 3, 8, 1],
      [11, 3, 10, 1],
      [1, 4, 6, 2],
      [5, 4, 2, 2],
      [2, 4, 7, 2],
      [6, 4, 3, 2],
      [3, 4, 8, 2],
      [7, 4, 4, 2],
      [8, 4, 12, 2],
      [10, 4, 9, 2],
      [11, 4, 10, 2],
      [12, 4, 11, 2],
    ];
    const artifact = physicalArtifact(
      positions,
      directions,
      wires,
      [],
      Array.from({ length: 12 }, () => 'decider-combinator'),
    );
    const nativeGeometry = artifact.blueprintProjection.blueprint.blueprint.entities.map(
      ({ entity_number, position, direction }) => ({
        entityNumber: entity_number,
        position,
        direction,
      }),
    );
    const nativeWires = structuredClone(artifact.blueprintProjection.blueprint.blueprint.wires);
    const scene = buildPhysicalBlueprintScene(artifact);
    const nativeEdges = structuredClone(scene.edges);
    const layout = routePhysicalBlueprintScene(scene);

    expect(scene.nodes).toHaveLength(12);
    expect(scene.edges).toHaveLength(19);
    expect(new Set(scene.edges.map((edge) => edge.electricalGroupId)).size).toBe(17);
    expect(layout.metrics).toMatchObject({
      routedEdges: 19,
      unresolvedEdges: 0,
      routeWork: 73_245,
      searchExpansions: 1_237,
      foreignOverlaps: 0,
    });
    expect(
      scene.nodes.map(({ entityNumber, position, direction }) => ({
        entityNumber,
        position,
        direction,
      })),
    ).toEqual(nativeGeometry);
    expect(
      scene.edges.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual(nativeWires);
    expect(
      artifact.blueprintProjection.blueprint.blueprint.entities.map(
        ({ entity_number, position, direction }) => ({
          entityNumber: entity_number,
          position,
          direction,
        }),
      ),
    ).toEqual(nativeGeometry);
    expect(artifact.blueprintProjection.blueprint.blueprint.wires).toEqual(nativeWires);
    expect(scene.edges).toEqual(nativeEdges);
  });

  test('routes a tall-wall edge and a disconnected edge through the scene job', () => {
    const scene = exactDisplayScene([{ left: 1.5, right: 2.5, top: -3, bottom: 3 }], 0, true);
    const nativeEdges = structuredClone(scene.edges);
    const nativePositions = scene.nodes.map(({ entityNumber, position }) => ({
      entityNumber,
      position: structuredClone(position),
    }));
    const nativeContacts = scene.ports.map(({ key, anchor, escape }) => ({
      key,
      anchor: structuredClone(anchor),
      escape: structuredClone(escape),
    }));
    const job = createPhysicalBlueprintRouteJob(scene, { workQuantum: 128 });
    let step = job.step();
    while (!step.done) step = job.step();

    const layout = step.layout;
    expect(layout).toBeDefined();
    expect(layout?.routes).toHaveLength(2);
    expect(layout?.routes.map(({ edgeId }) => edgeId).sort()).toEqual(
      scene.edges.map(({ id }) => id).sort(),
    );
    expect(layout?.metrics).toMatchObject({ routedEdges: 2, unresolvedEdges: 0 });
    for (const route of layout?.routes ?? []) expectExactRouteSafe(route, scene);
    assertIndependentRouteSeparation(layout!.routes, scene);
    expect(scene.edges).toEqual(nativeEdges);
    expect(scene.nodes.map(({ entityNumber, position }) => ({ entityNumber, position }))).toEqual(
      nativePositions,
    );
    expect(scene.ports.map(({ key, anchor, escape }) => ({ key, anchor, escape }))).toEqual(
      nativeContacts,
    );
  });

  test('yields one bounded route edge per step and can cancel remaining work', () => {
    const compilation = compileSourceProgram({ path: 'route-job.factorio.ts', text: sampleSource });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the default circuit to compile.');
    const scene = buildPhysicalBlueprintScene(
      createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit),
    );
    const job = createPhysicalBlueprintRouteJob(scene);
    const first = job.step();
    expect(first).toMatchObject({
      done: false,
      preparedEdges: 4,
      completedEdges: 0,
      totalEdges: 4,
    });
    expect(first.work).toBeLessThanOrEqual(PHYSICAL_SCENE_LIMITS.routeEdgeWorkSlice);
    job.cancel();
    expect(job.step()).toMatchObject({ done: true, cancelled: true });

    const completeJob = createPhysicalBlueprintRouteJob(scene);
    const slices = [];
    while (true) {
      const slice = completeJob.step();
      slices.push(slice);
      if (slice.done) break;
    }
    expect(slices).toHaveLength(scene.edges.length + 2);
    expect(
      slices.slice(0, -1).every((slice) => slice.work <= PHYSICAL_SCENE_LIMITS.routeEdgeWorkSlice),
    ).toBe(true);
    expect(slices.at(-1)?.layout?.metrics.routedEdges).toBe(4);
    expect(slices.at(-1)?.work).toBeLessThanOrEqual(PHYSICAL_SCENE_LIMITS.routePackingWork);

    const preparationScene = buildPhysicalBlueprintScene(
      physicalArtifact(
        Array.from({ length: 130 }, (_, index) => ({ x: index * 4, y: 0 })),
        [],
        Array.from({ length: 129 }, (_, index) => [index + 1, 1, index + 2, 1] as const),
      ),
    );
    const preparationJob = createPhysicalBlueprintRouteJob(preparationScene);
    expect(preparationJob.step()).toMatchObject({
      done: false,
      preparedEdges: PHYSICAL_SCENE_LIMITS.routePreparationEdgesSlice,
      completedEdges: 0,
      totalEdges: 129,
      work: PHYSICAL_SCENE_LIMITS.routePreparationEdgesSlice,
    });
    preparationJob.cancel();
  });

  test('routes an adjacent wire in a sparse 25-body 5-by-5 scene within the local budget', () => {
    const positions = Array.from({ length: 25 }, (_, index) => ({
      x: (index % 5) * 2,
      y: Math.floor(index / 5) * 2,
    }));
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        positions,
        Array(25).fill(4),
        [[1, 1, 2, 1]],
        [],
        Array(25).fill('constant-combinator'),
      ),
    );
    const layout = routePhysicalBlueprintScene(scene);
    expect(scene.nodes).toHaveLength(25);
    expect(scene.edges).toHaveLength(1);
    expect(layout.metrics.routedEdges).toBe(1);
    expect(layout.metrics.unresolvedEdges).toBe(0);
    expect(layout.metrics.routeWork).toBeLessThan(PHYSICAL_SCENE_LIMITS.routeEdgeWorkSlice);
    expect(layout.metrics.obstacleChecks + layout.metrics.candidateObstacleChecks).toBeLessThan(
      PHYSICAL_SCENE_LIMITS.segmentChecks,
    );
    assertIndependentOrthogonalClearance(layout.routes[0]!, scene);
  });

  test('keeps disconnected same-color wires as separate paths without shared trunks', () => {
    const scene = buildPhysicalBlueprintScene(
      physicalArtifact(
        [
          { x: -6, y: -2 },
          { x: -2, y: -2 },
          { x: 2, y: 2 },
          { x: 6, y: 2 },
        ],
        [4, 4, 4, 4],
        [
          [1, 1, 2, 1],
          [3, 1, 4, 1],
        ],
        [],
        Array(4).fill('constant-combinator'),
      ),
    );
    expect(scene.edges[0]?.color).toBe('red');
    expect(scene.edges[1]?.color).toBe('red');
    expect(scene.edges[0]?.electricalGroupId).not.toBe(scene.edges[1]?.electricalGroupId);
    const layout = routePhysicalBlueprintScene(scene);
    expect(layout.metrics.routedEdges).toBe(2);
    expect(layout.junctions).toHaveLength(0);
    assertIndependentRouteSeparation(layout.routes, scene);
    for (const route of layout.routes) assertIndependentOrthogonalClearance(route, scene);
  });

  test('packs exact-fit tracks and rejects infeasible bounds and cyclic order', () => {
    const exactFit = solvePhysicalTrackPacking(
      [
        { id: 'left', lower: 0, upper: 0, desired: 0 },
        { id: 'right', lower: 1, upper: 1, desired: 1 },
      ],
      [{ before: 'left', after: 'right', spacing: 1 }],
    );
    expect(exactFit.feasible).toBe(true);
    if (exactFit.feasible)
      expect([...exactFit.positions]).toEqual([
        ['left', 0],
        ['right', 1],
      ]);

    const infeasible = solvePhysicalTrackPacking(
      [
        { id: 'left', lower: 0, upper: 0, desired: 0 },
        { id: 'right', lower: 0.5, upper: 0.5, desired: 0.5 },
      ],
      [{ before: 'left', after: 'right', spacing: 1 }],
    );
    expect(infeasible).toMatchObject({ feasible: false, reason: 'infeasible' });

    const cycle = solvePhysicalTrackPacking(
      [
        { id: 'left', lower: 0, upper: 2, desired: 0 },
        { id: 'right', lower: 0, upper: 2, desired: 1 },
      ],
      [
        { before: 'left', after: 'right', spacing: 0.5 },
        { before: 'right', after: 'left', spacing: 0.5 },
      ],
    );
    expect(cycle).toMatchObject({ feasible: false, reason: 'cycle' });
  });
});
