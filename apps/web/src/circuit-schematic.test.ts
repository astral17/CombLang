import { describe, expect, test } from 'vitest';
import type {
  EntityCopperWire,
  EntityId,
  EntityPhysicalRecord,
  MandatoryCircuitWire,
} from '@comblang/compiler/entity';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { CircuitProducerNode, NativeCircuitIr } from '@comblang/compiler/ir';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import type { NativeCircuitWireConnectorId } from '@comblang/factorio';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import { signal } from '@comblang/factorio';
import { sourceFileId, type NetworkId, type ProducerId, type SourceSpan } from '@comblang/shared';

import {
  buildCircuitSchematicScene,
  CIRCUIT_SCHEMATIC_LIMITS,
  type SchematicEdge,
} from './circuit-schematic-data.js';
import {
  buildCircuitSchematicCatalog,
  CIRCUIT_CATALOG_PAGE_SIZE,
  queryCircuitNetworkParticipants,
  queryCircuitSchematicCatalog,
} from './circuit-schematic-catalog.js';
import {
  isCircuitSchematicCurrent,
  type CircuitSchematicIdentity,
} from './circuit-schematic-freshness.js';
import { layoutCircuitSchematic } from './circuit-schematic-layout.js';
import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
} from './source-circuit-artifact.js';
import { sourceNavigationRange } from './source-navigation.js';

const RED = 'network:red' as NetworkId;
const GREEN = 'network:green' as NetworkId;
const ENTITY = 'entity:machine' as EntityId;
const ISOLATED = 'entity:isolated' as EntityId;
const FACET = 'producer:facet' as ProducerId;
const STANDALONE = 'producer:standalone' as ProducerId;
const source: SourceSpan = { fileId: sourceFileId('main.factorio.ts'), start: 0, end: 12 };

function physicalEntity(
  id: EntityId,
  bindings: EntityPhysicalRecord['connectorBindings'],
  sourceSpan: SourceSpan | undefined = source,
): EntityPhysicalRecord {
  return {
    id,
    profile: {
      prototypeKey: 'entity:private-profile-key',
      database: { schemaVersion: 1, identity: 'private-database-identity' },
      profileId: 'profile:private-profile-id' as EntityPhysicalRecord['profile']['profileId'],
    },
    provenance: {
      source: sourceSpan as SourceSpan,
      instancePath: ['Loop iteration 2'],
      expansionStack: [],
      creationRevision: 7,
    },
    ordinal: id === ENTITY ? 1 : 2,
    prototypeName: id === ENTITY ? 'arithmetic-combinator' : 'isolated-machine',
    connectorBindings: bindings,
  };
}

function binding(
  network: NetworkId | undefined,
  color: 'red' | 'green',
  direction: 'input' | 'output',
  connector = 'primary',
  nativeConnectorId = 'input',
): EntityPhysicalRecord['connectorBindings'][number] {
  const base = {
    endpoint: {
      connector:
        connector as EntityPhysicalRecord['connectorBindings'][number]['endpoint']['connector'],
      lane: color as EntityPhysicalRecord['connectorBindings'][number]['endpoint']['lane'],
      color,
    },
    generation: 1,
    direction,
    provenance: { source, instancePath: [], operationOrdinal: 1 },
  };
  if (network === undefined) return base as EntityPhysicalRecord['connectorBindings'][number];
  return {
    ...base,
    network,
    nativeWireConnectorId: nativeConnectorId as unknown as NativeCircuitWireConnectorId,
  } as EntityPhysicalRecord['connectorBindings'][number];
}

function testArtifact(): SourceCircuitArtifact {
  const arithmetic: CircuitProducerNode = {
    id: FACET,
    kind: 'arithmetic',
    entityId: ENTITY,
    config: {
      left: {
        kind: 'signal',
        signal: signal('virtual', 'signal-A'),
        refKind: 'single',
        network: RED,
      },
      operation: 'add',
      right: {
        kind: 'signal',
        signal: signal('virtual', 'signal-A'),
        refKind: 'single',
        network: GREEN,
      },
      output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
    },
    destinations: [GREEN],
    provenance: { source, instancePath: ['Scale', 'Loop iteration 2'], expansionStack: [] },
  };
  const constant: CircuitProducerNode = {
    id: STANDALONE,
    kind: 'constant',
    config: { outputs: [] },
    destinations: [RED],
    provenance: { instancePath: [], expansionStack: [] },
  };
  const physical = physicalEntity(ENTITY, [
    binding(RED, 'red', 'input'),
    binding(RED, 'red', 'output'),
    binding(GREEN, 'green', 'output', 'secondary', 'output'),
  ]);
  const isolated = {
    ...physicalEntity(ISOLATED, []),
    provenance: { ...physicalEntity(ISOLATED, []).provenance, source: undefined },
  } as unknown as EntityPhysicalRecord;
  const mandatory: MandatoryCircuitWire[] = [
    {
      from: {
        target: { kind: 'entity', entityId: ENTITY },
        nativeWireConnectorId: 'input' as never,
      },
      to: {
        target: { kind: 'producer', producerId: FACET },
        nativeWireConnectorId: 'output' as never,
      },
      provenance: { source, instancePath: [], operationOrdinal: 2 },
    },
  ];
  const copper: EntityCopperWire[] = [
    {
      from: { entityId: ENTITY, nativeWireConnectorId: 'copper-1' as never },
      to: { entityId: ENTITY, nativeWireConnectorId: 'copper-2' as never },
      provenance: { source, instancePath: [], operationOrdinal: 3 },
    },
  ];
  const ir: NativeCircuitIr = {
    format: 'comblang-ncir',
    networks: [
      {
        id: RED,
        name: 'survivor',
        color: 'red',
        provenance: { source, instancePath: [], expansionStack: [] },
      },
      {
        id: GREEN,
        name: 'greenBus',
        color: 'green',
        provenance: { source, instancePath: [], expansionStack: [] },
      },
    ],
    producers: [arithmetic, constant],
    entities: [physical, isolated],
    mandatoryCircuitWires: mandatory,
    copperWires: copper,
  };
  const plan = {
    format: 'comblang-direct-plan',
    networks: [
      { name: 'survivor', source, instancePath: [] },
      { name: 'greenBus', source, instancePath: [] },
    ],
    networkAliases: [
      { name: 'takenAlias', network: 'survivor', source, instancePath: ['Take'], moved: true },
    ],
    producers: [],
    entities: [],
  } as unknown as DirectElaborationPlan;
  const artifact = {
    plan,
    resolvedCircuit: {} as ResolvedCircuit,
    execution: {
      circuit: { ir },
      network(name: string) {
        if (name === 'survivor' || name === 'takenAlias' || name === RED) return { id: RED };
        if (name === 'greenBus' || name === GREEN) return { id: GREEN };
        throw new Error('unknown network');
      },
    },
    blueprint: {},
  } as unknown as SourceCircuitArtifact;
  return artifact;
}

function scaleArtifact(size: number): SourceCircuitArtifact {
  const entities = Array.from({ length: size }, (_, index) => {
    const id = `entity:scale-${index}` as EntityId;
    return {
      id,
      profile: {
        prototypeKey: 'entity:scale-fixture',
        database: { schemaVersion: 1, identity: 'fixture' },
        profileId: 'profile:scale-fixture' as EntityPhysicalRecord['profile']['profileId'],
      },
      provenance: { source, instancePath: [], expansionStack: [], creationRevision: 1 },
      ordinal: index,
      prototypeName: 'scale-device',
      connectorBindings: [binding(RED, 'red', 'input')],
    };
  });
  const ir: NativeCircuitIr = {
    format: 'comblang-ncir',
    networks: [
      {
        id: RED,
        name: 'sharedBus',
        color: 'red',
        provenance: { source, instancePath: [], expansionStack: [] },
      },
    ],
    producers: [],
    entities,
  };
  return {
    plan: { format: 'comblang-direct-plan', networks: [], producers: [], entities: [] },
    resolvedCircuit: {},
    execution: { circuit: { ir }, network: () => ({ id: RED }) },
    blueprint: {},
  } as unknown as SourceCircuitArtifact;
}

function oneDevicePortFanoutArtifact(portCount: number): SourceCircuitArtifact {
  const base = scaleArtifact(1);
  const ir = base.execution.circuit.ir;
  const entity = ir.entities[0];
  if (entity === undefined) throw new Error('Expected a scale Entity.');
  const expandedEntity = {
    ...entity,
    connectorBindings: Array.from({ length: portCount }, (_, index) =>
      binding(
        RED,
        'red',
        index % 2 === 0 ? 'input' : 'output',
        `connector-${index}`,
        `native-${index}`,
      ),
    ),
  };
  const expandedIr = { ...ir, entities: [expandedEntity] };
  return {
    ...base,
    execution: {
      ...base.execution,
      circuit: { ...base.execution.circuit, ir: expandedIr },
    },
  } as SourceCircuitArtifact;
}

describe('circuit schematic scene', () => {
  test('indexes exact identities, collapsed facets, resolved aliases, and filtered pages', () => {
    const catalog = buildCircuitSchematicCatalog(testArtifact());
    expect(catalog.map(({ id }) => id)).toEqual([
      'entity:entity:machine',
      'entity:entity:isolated',
      'producer:producer:standalone',
      'network:network:red',
      'network:network:green',
    ]);
    expect(catalog.find(({ id }) => id === 'entity:entity:machine')?.facetKinds).toEqual([
      'arithmetic',
    ]);
    expect(catalog.some(({ id }) => id === 'producer:producer:facet')).toBe(false);
    const alias = queryCircuitSchematicCatalog(catalog, {
      category: 'network',
      text: 'takenAlias',
      kind: 'all',
      color: 'all',
      page: 0,
    });
    expect(alias.entries.map(({ id, aliases }) => [id, aliases])).toEqual([
      ['network:network:red', ['takenAlias']],
    ]);
    expect(
      queryCircuitSchematicCatalog(catalog, {
        category: 'device',
        text: '',
        kind: 'arithmetic',
        color: 'red',
        page: 0,
      }).entries.map(({ id }) => id),
    ).toEqual(['entity:entity:machine']);
  });

  test.each([100, 1000, 5000])(
    'searches a %i-object host catalog and materializes at most one page',
    (size) => {
      const catalog = buildCircuitSchematicCatalog(scaleArtifact(size));
      const result = queryCircuitSchematicCatalog(catalog, {
        category: 'device',
        text: `scale-${size - 1}`,
        kind: 'all',
        color: 'red',
        page: 0,
      });
      expect(result.matching).toBe(1);
      expect(result.entries).toHaveLength(1);
      expect(result.entries[0]?.id).toBe(`entity:entity:scale-${size - 1}`);
      expect(result.entries.length).toBeLessThanOrEqual(CIRCUIT_CATALOG_PAGE_SIZE);
    },
  );

  test('keeps equal labels as separate entries and pages filtered results deterministically', () => {
    const catalog = buildCircuitSchematicCatalog(scaleArtifact(100));
    const result = queryCircuitSchematicCatalog(catalog, {
      category: 'device',
      text: 'scale-device',
      kind: 'all',
      color: 'red',
      page: 1,
    });
    expect(result.matching).toBe(100);
    expect(result.pageCount).toBe(2);
    expect(result.entries).toHaveLength(50);
    expect(result.entries[0]?.id).toBe('entity:entity:scale-50');
    expect(result.entries[49]?.id).toBe('entity:entity:scale-99');
  });

  test('indexes all real participants even when the selected Network is off the current device page', () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');
for (let i = 0; i < 40; i++) {
  const n = new Network();
  n += CC((i + 1) * A);
}`;
    const compiled = compileSourceProgram({
      path: 'network-participants.factorio.ts',
      text: sourceText,
    });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the compiled 40-network fixture.');
    const artifact = createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit);
    expect(artifact.execution.circuit.ir.networks).toHaveLength(40);
    const lastNetwork = artifact.execution.circuit.ir.networks[39];
    if (lastNetwork === undefined) throw new Error('Expected the fortieth resolved Network.');
    const stalePageScene = buildCircuitSchematicScene(artifact, {
      devices: 0,
      networks: 1,
      incidences: 0,
      wires: 0,
    });
    expect(
      stalePageScene.nodes.find((node) => node.id === `network:${lastNetwork.id}`)
        ?.participantCount,
    ).toBe(0);

    const catalog = buildCircuitSchematicCatalog(artifact);
    const participants = queryCircuitNetworkParticipants(catalog, `network:${lastNetwork.id}`, 0);
    expect(participants.total).toBe(1);
    expect(participants.participants[0]?.nodeId).toMatch(/^(entity|producer):/);
  });

  test('pages shared-network participants independently across device pages', () => {
    const catalog = buildCircuitSchematicCatalog(scaleArtifact(70));
    const networkNodeId = `network:${RED}`;
    const first = queryCircuitNetworkParticipants(catalog, networkNodeId, 0);
    const second = queryCircuitNetworkParticipants(catalog, networkNodeId, 1);
    expect(first.total).toBe(70);
    expect(first.participants).toHaveLength(50);
    expect(second.participants).toHaveLength(20);
    expect(first.participants[0]?.nodeId).toBe('entity:entity:scale-0');
    expect(second.participants[0]?.nodeId).toBe('entity:entity:scale-50');
    expect(new Set([...first.participants, ...second.participants].map(({ id }) => id)).size).toBe(
      70,
    );
  });

  test('reuses a real compiled source artifact for a bounded readable scene', () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += input[A] + 1;`;
    const compiled = compileSourceProgram({
      path: 'schematic-fixture.factorio.ts',
      text: sourceText,
    });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined) {
      throw new Error('Expected a concrete compiled artifact.');
    }
    const artifact = createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit);
    const scene = buildCircuitSchematicScene(artifact);
    expect(scene.nodes.some((node) => node.kind === 'producer')).toBe(true);
    expect(
      scene.nodes
        .filter((node) => node.kind === 'network')
        .every((node) => node.networkColor !== undefined),
    ).toBe(true);
    expect(scene.edges.length).toBeLessThanOrEqual(
      CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage + CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage,
    );
    const inputNetwork = artifact.execution.circuit.ir.networks.find(
      (network) => network.name === 'input',
    );
    if (inputNetwork?.provenance.source === undefined)
      throw new Error('Expected the compiled Network declaration to retain its source span.');
    const networkNode = scene.nodes.find((node) => node.id === `network:${inputNetwork.id}`);
    if (networkNode?.source === undefined)
      throw new Error('Expected the schematic Network to retain the IR source span.');
    expect(networkNode.source).toEqual(inputNetwork.provenance.source);
    expect(networkNode.instancePath).toEqual(inputNetwork.provenance.instancePath);
    expect(
      sourceNavigationRange(
        sourceText,
        sourceFileId('schematic-fixture.factorio.ts'),
        networkNode.source,
      ),
    ).toEqual({
      start: inputNetwork.provenance.source.start,
      end: inputNetwork.provenance.source.end,
    });
  });

  test('surfaces effective placement values and shared direct source sites', () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');
const output = new Network();
function Place(value: number) { output += CC(value * A).at(5, 6); }
Place(7);
Place(8);`;
    const compiled = compileSourceProgram({ path: 'main.factorio.ts', text: sourceText });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the compiled placement-origin fixture.');
    const artifact = createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit);
    const scene = buildCircuitSchematicScene(artifact);
    const placed = scene.nodes.filter((node) => node.placement?.x === 5);

    expect(placed).toHaveLength(2);
    expect(placed.map((node) => node.placementOriginInstanceCount)).toEqual([2, 2]);
    expect(placed[0]?.placement).toEqual({ x: 5, y: 6 });
    expect(placed[0]?.placementOrigin?.kind).toBe('direct');
    expect(placed[0]?.placementOrigin?.source).toEqual(placed[1]?.placementOrigin?.source);
    expect(placed[0]?.instancePath).not.toEqual(placed[1]?.instancePath);
  });

  test('deduplicates Entity facets and shared endpoints while retaining aliases, feedback roles and physical wire kinds', () => {
    const scene = buildCircuitSchematicScene(testArtifact());
    const entity = scene.nodes.find((node) => node.id === `entity:${ENTITY}`);
    expect(entity).toBeDefined();
    expect(scene.nodes.filter((node) => node.id === `entity:${ENTITY}`)).toHaveLength(1);
    expect(scene.nodes.some((node) => node.id === `producer:${FACET}`)).toBe(false);
    expect(entity?.facets[0]).toContain('Arithmetic producer');
    expect(entity?.ports.filter((port) => port.networkId === RED)).toHaveLength(1);
    expect(entity?.ports.find((port) => port.networkId === RED)).toMatchObject({
      direction: 'input/output',
      roles: expect.arrayContaining(['Arithmetic left input']),
    });
    expect(
      scene.edges.find(
        (edge) =>
          edge.kind === 'network-incidence' &&
          edge.from.nodeId === `entity:${ENTITY}` &&
          edge.color === 'red',
      ),
    ).toMatchObject({ direction: 'input/output' });
    expect(entity?.ports.find((port) => port.networkId === GREEN)?.direction).toContain('output');

    const networks = scene.nodes.filter((node) => node.kind === 'network');
    expect(networks.map((node) => node.networkColor)).toEqual(['red', 'green']);
    expect(networks[0]?.facets).toContain('Alias: takenAlias');
    expect(networks[0]?.participantCount).toBeGreaterThan(0);
    expect(scene.nodes.find((node) => node.id === `entity:${ISOLATED}`)).toMatchObject({
      kind: 'entity',
      ports: [],
      source: undefined,
    });
    expect(scene.nodes.some((node) => node.id === `producer:${STANDALONE}`)).toBe(true);

    const mandatory = scene.edges.find((edge) => edge.kind === 'mandatory-circuit-wire');
    const copperEdge = scene.edges.find((edge) => edge.kind === 'copper-wire');
    expect(mandatory).toMatchObject({
      kind: 'mandatory-circuit-wire',
      from: { nativeConnectorId: 'input' },
      to: { nativeConnectorId: 'output' },
    });
    expect(copperEdge).toMatchObject({
      kind: 'copper-wire',
      from: { nodeId: `entity:${ENTITY}`, nativeConnectorId: 'copper-1' },
      to: { nodeId: `entity:${ENTITY}`, nativeConnectorId: 'copper-2' },
    });
    expect(copperEdge?.from.nodeId).toBe(copperEdge?.to.nodeId);
    expect(
      scene.edges.every(
        (edge) => edge.kind !== 'network-incidence' || edge.from.nodeId !== edge.to.nodeId,
      ),
    ).toBe(true);

    const layout = layoutCircuitSchematic(scene.nodes, scene.edges);
    expect(layout.edges).toHaveLength(scene.edges.length);
    expect(layout.edges.find((edge) => edge.edge.kind === 'copper-wire')?.selfLoop).toBe(true);
  });

  test('fits the maximum off-page edge pages, node boxes, and self-loop paths', () => {
    const offPageEdges = (kind: SchematicEdge['kind'], count: number): SchematicEdge[] =>
      Array.from({ length: count }, (_, index) => ({
        id: `${kind}:${index}`,
        kind,
        from: { label: `from-${index}` },
        to: { label: `to-${index}` },
        ...(kind === 'network-incidence' ? { color: 'red' as const, direction: 'input' } : {}),
      }));

    for (const [kind, baseY, rowGap] of [
      ['network-incidence', 64, 16],
      ['copper-wire', 56, 18],
    ] as const) {
      const layout = layoutCircuitSchematic(
        [],
        offPageEdges(kind, CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage),
      );
      const finalEndpointY = baseY + rowGap * (CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage - 1);
      expect(layout.height).toBeGreaterThanOrEqual(finalEndpointY + 32);
      expect(layout.edges).toHaveLength(CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage);
    }

    const scene = buildCircuitSchematicScene(testArtifact());
    const layout = layoutCircuitSchematic(scene.nodes, scene.edges);
    const selfLoop = layout.edges.find((edge) => edge.selfLoop);
    expect(selfLoop).toBeDefined();
    expect(layout.height).toBeGreaterThanOrEqual(
      Math.max(selfLoop!.path.control1.y, selfLoop!.path.control2.y) + 32,
    );
    expect(layout.width).toBeGreaterThanOrEqual(
      Math.max(selfLoop!.path.control1.x, selfLoop!.path.control2.x) + 32,
    );
    for (const node of layout.nodes) {
      expect(node.point.y + node.height / 2 + 24).toBeLessThanOrEqual(layout.height);
      expect(node.point.x + node.width / 2 + 24).toBeLessThanOrEqual(layout.width);
    }
  });

  test('pages large shared-network fanout without materializing the whole device graph', () => {
    const samples: {
      readonly size: number;
      readonly elapsedMs: number;
      readonly nodes: number;
      readonly ports: number;
      readonly edges: number;
    }[] = [];
    for (const size of [100, 1000, 5000]) {
      const artifact = scaleArtifact(size);
      const started = performance.now();
      const scene = buildCircuitSchematicScene(artifact);
      const layout = layoutCircuitSchematic(scene.nodes, scene.edges);
      const elapsedMs = Number((performance.now() - started).toFixed(2));
      const ports = scene.nodes.reduce((total, node) => total + node.ports.length, 0);
      expect(scene.deviceCount).toBe(size);
      expect(scene.nodes.length).toBeLessThanOrEqual(
        CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage + CIRCUIT_SCHEMATIC_LIMITS.networksPerPage,
      );
      expect(ports).toBeLessThanOrEqual(CIRCUIT_SCHEMATIC_LIMITS.incidencesPerScene + 768);
      expect(scene.edges.length).toBeLessThanOrEqual(
        CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage + CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage,
      );
      expect(layout.edges).toHaveLength(scene.edges.length);
      samples.push({
        size,
        elapsedMs,
        nodes: scene.nodes.length,
        ports,
        edges: scene.edges.length,
      });
    }
    console.info('Host schematic samples', samples);

    const lastDevicePage = Math.ceil(5000 / CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage) - 1;
    const finalPage = buildCircuitSchematicScene(scaleArtifact(5000), {
      devices: lastDevicePage,
      networks: 0,
      incidences: 0,
      wires: 0,
    });
    const sharedNetwork = finalPage.nodes.find((node) => node.kind === 'network');
    expect(finalPage.nodes.filter((node) => node.kind === 'entity')).toHaveLength(8);
    expect(sharedNetwork?.participantCount).toBe(8);

    const focused = buildCircuitSchematicScene(scaleArtifact(1000), {
      devices: 0,
      networks: 0,
      incidences: 0,
      wires: 0,
      focusDeviceId: 'entity:entity:scale-0',
    });
    expect(focused.nodes.filter((node) => node.kind !== 'network')).toHaveLength(1);
    expect(focused.focusedDeviceId).toBe('entity:entity:scale-0');

    const highFanout = oneDevicePortFanoutArtifact(300);
    const overview = buildCircuitSchematicScene(highFanout);
    expect(overview.incidenceCount).toBe(CIRCUIT_SCHEMATIC_LIMITS.incidencesPerDevice);
    expect(overview.omittedIncidences).toBe(50);
    const focusedFirstPage = buildCircuitSchematicScene(highFanout, {
      devices: 0,
      networks: 0,
      incidences: 0,
      wires: 0,
      focusDeviceId: 'entity:entity:scale-0',
    });
    const focusedLastPage = buildCircuitSchematicScene(highFanout, {
      devices: 0,
      networks: 0,
      incidences: 2,
      wires: 0,
      focusDeviceId: 'entity:entity:scale-0',
    });
    expect(focusedFirstPage.incidenceCount).toBe(300);
    expect(focusedFirstPage.edges).toHaveLength(120);
    expect(focusedLastPage.edges).toHaveLength(60);
    expect(focusedLastPage.edges[0]?.id).toBe('incidence:240');

    const extremeFanout = oneDevicePortFanoutArtifact(5000);
    const extremeLastPage = buildCircuitSchematicScene(extremeFanout, {
      devices: 0,
      networks: 0,
      incidences: Math.ceil(5000 / CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage) - 1,
      wires: 0,
      focusDeviceId: 'entity:entity:scale-0',
    });
    expect(extremeLastPage.incidenceCount).toBe(5000);
    expect(extremeLastPage.edges).toHaveLength(80);
    expect(extremeLastPage.edges[0]?.id).toBe('incidence:4920');
    expect(extremeLastPage.nodes.find((node) => node.kind === 'entity')?.ports).toHaveLength(80);
  });

  test('freshness requires exact text, source revision, profile revision, and build identity', () => {
    const identity: CircuitSchematicIdentity = {
      sourceRevision: 2,
      sourceText: 'let output = 1;',
      profileSelectionRevision: 4,
      buildIdentity: 7,
    };
    expect(isCircuitSchematicCurrent(identity, { ...identity })).toBe(true);
    expect(
      isCircuitSchematicCurrent(identity, { ...identity, sourceText: 'let result = 1;' }),
    ).toBe(false);
    expect(isCircuitSchematicCurrent(identity, { ...identity, sourceRevision: 3 })).toBe(false);
    expect(isCircuitSchematicCurrent(identity, { ...identity, profileSelectionRevision: 5 })).toBe(
      false,
    );
    expect(isCircuitSchematicCurrent(identity, { ...identity, buildIdentity: 8 })).toBe(false);
    // Test-owned revisions are not part of the Live workspace artifact identity.
    expect(isCircuitSchematicCurrent(identity, { ...identity })).toBe(true);
  });
});
