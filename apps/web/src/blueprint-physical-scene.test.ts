import { describe, expect, test } from 'vitest';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import {
  buildPhysicalBlueprintScene,
  routePhysicalBlueprintEdge,
} from './blueprint-physical-scene.js';

function physicalArtifact(
  positions: readonly { x: number; y: number }[],
  directions: readonly number[] = [],
  wires: readonly (readonly [number, number, number, number])[] = [[1, 1, 2, 1]],
  copperContacts: readonly string[] = [],
  names: readonly string[] = [],
): SourceCircuitArtifact {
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
            { kind: 'entity' as const, entityId: `entity:${entity.entity_number}` as never },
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
            networkIds: ['network:red'] as never[],
            copper: copperContacts.includes(contact),
          };
        }),
        wires: wires.map((_, index) => ({
          index,
          kind: 'circuit' as const,
          networkIds: ['network:red'] as never[],
        })),
      },
    },
    execution: { circuit: { ir: { networks: [{ id: 'network:red', color: 'red' }] } } },
  } as unknown as SourceCircuitArtifact;
}

describe('physical blueprint scene', () => {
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
    expect(scene.bounds.left).toBeLessThan(-1.25);
    expect(scene.bounds.right).toBeGreaterThan(10.75);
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
    const blocker = scene.nodes[2]!.rect;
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
      for (let index = 2; index < route.points!.length - 1; index += 1) {
        const a = route.points![index - 1]!;
        const b = route.points![index]!;
        const crossesEndpointBody =
          (a.x === b.x &&
            a.x > endpoint.rect.left &&
            a.x < endpoint.rect.right &&
            Math.max(a.y, b.y) > endpoint.rect.top &&
            Math.min(a.y, b.y) < endpoint.rect.bottom) ||
          (a.y === b.y &&
            a.y > endpoint.rect.top &&
            a.y < endpoint.rect.bottom &&
            Math.max(a.x, b.x) > endpoint.rect.left &&
            Math.min(a.x, b.x) < endpoint.rect.right);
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
    const endpointBody = scene.nodes[0]!.rect;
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
            a.x > blocker.rect.left &&
            a.x < blocker.rect.right &&
            Math.max(a.y, b.y) > blocker.rect.top &&
            Math.min(a.y, b.y) < blocker.rect.bottom) ||
          (a.y === b.y &&
            a.y > blocker.rect.top &&
            a.y < blocker.rect.bottom &&
            Math.max(a.x, b.x) > blocker.rect.left &&
            Math.min(a.x, b.x) < blocker.rect.right);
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
});
