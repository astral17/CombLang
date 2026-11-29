import { signal } from '@comblang/factorio';
import { sourceSpan, type NetworkId, type ProducerId, type SourceFileId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { syntheticZeroPortEntityProfile } from './entity-fixtures.js';
import type {
  EntityConnectorKey,
  EntityCopperWire,
  EntityLaneKey,
  EntityPhysicalRecord,
  EntityProfileRef,
} from './entity.js';
import type { NativeCircuitIr } from './ir.js';
import { generateBlueprintJsonProjection } from './blueprint-json.js';
import {
  buildNativeBlueprintFcir,
  buildNativeBlueprintProjection,
  circuitWireReachModel,
  footprintCircuitWireReachDiagnosticModel,
} from './native-blueprint-projector.js';

const network = (value: number) => `network:${value}` as NetworkId;
const producer = (value: number) => `producer:${value}` as ProducerId;
const source = Object.freeze({
  fileId: 'file:native-blueprint-projector.test.ts' as SourceFileId,
  start: 5,
  end: 19,
});
const provenance = { source, instancePath: [], expansionStack: [] };
const reachProfile = (name: string, circuitWireMaxDistance?: number) => ({
  profile: {
    prototypeKey: `entity:${name}`,
    database: { schemaVersion: 1, identity: 'reach-test-db' },
    profileId: `profile:${name}` as EntityProfileRef['profileId'],
  },
  ...(circuitWireMaxDistance === undefined ? {} : { circuitWireMaxDistance }),
});

function physicalEntity(
  ordinal: number,
  configuration?: EntityPhysicalRecord['configuration'],
  connectorBindings: EntityPhysicalRecord['connectorBindings'] = [],
  placement?: EntityPhysicalRecord['placement'],
  prototypeName = 'synthetic-zero-port',
): EntityPhysicalRecord {
  return {
    id: `entity:${ordinal}` as EntityPhysicalRecord['id'],
    ordinal,
    profile: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${prototypeName}`,
    },
    prototypeName,
    provenance: {
      source,
      instancePath: [],
      expansionStack: [],
      creationRevision: 1,
    },
    connectorBindings,
    ...(configuration === undefined ? {} : { configuration }),
    ...(placement === undefined ? {} : { placement }),
  };
}

function constantProducer(id: ProducerId, destination: NetworkId, x: number, y: number) {
  return {
    id,
    kind: 'constant' as const,
    config: { configuration: { isOn: true, sections: [] } },
    destinations: [destination],
    provenance,
    placement: { x, y },
  };
}

function relayPreviewOptions(maxDistance = 3) {
  const profile = reachProfile('constant-combinator', maxDistance);
  return {
    circuitWireReachProfiles: [profile],
    placementFootprints: [{ profile: profile.profile, width: 1, height: 1 }],
    internalRelayPreview: { profile: profile.profile },
  };
}

describe('NativeCircuitIr to blueprint FCIR projection', () => {
  test('uses footprint reach only for normal-quality raw contacts', () => {
    const binding = (
      operationOrdinal: number,
    ): EntityPhysicalRecord['connectorBindings'][number] => ({
      endpoint: {
        connector: 'connector:reach-test' as EntityConnectorKey,
        lane: 'lane:reach-red' as EntityLaneKey,
        color: 'red',
      },
      network: network(1),
      nativeWireConnectorId: 1,
      generation: 0,
      direction: 'output',
      provenance: { source, instancePath: [], operationOrdinal },
    });
    const rawEntity = (
      ordinal: number,
      name: string,
      x: number,
      y: number,
      quality: string,
    ): EntityPhysicalRecord => {
      const fact = reachProfile(name, 9);
      return {
        ...physicalEntity(
          ordinal,
          { mode: 'raw', payload: { quality } },
          [binding(ordinal)],
          { x, y, direction: 4 },
          name,
        ),
        profile: fact.profile,
      };
    };
    const ir = (arithmeticQuality: string): NativeCircuitIr => ({
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'quality-reach', color: 'red', provenance }],
      producers: [],
      entities: [
        rawEntity(1, 'constant-combinator', 2.5, 2.5, 'normal'),
        rawEntity(2, 'arithmetic-combinator', 13, 2.5, arithmeticQuality),
      ],
    });
    const circuitWireReachProfiles = [
      { ...reachProfile('constant-combinator', 9), reachFootprint: { width: 1, height: 1 } },
      { ...reachProfile('arithmetic-combinator', 9), reachFootprint: { width: 1, height: 2 } },
    ];
    const normal = buildNativeBlueprintProjection(ir('normal'), {
      label: 'normal quality reach',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles,
      modeledWireReach: true,
    });
    const rare = buildNativeBlueprintProjection(ir('rare'), {
      label: 'non-normal quality reach',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles,
      modeledWireReach: true,
    });
    const mixed = buildNativeBlueprintProjection(
      {
        ...ir('normal'),
        entities: [
          rawEntity(1, 'constant-combinator', 2.5, 2.5, 'normal'),
          rawEntity(2, 'arithmetic-combinator', 13, 2.5, 'normal'),
          rawEntity(3, 'decider-combinator', 20.5, 2.5, 'normal'),
        ],
      },
      {
        label: 'mixed reach models',
        maxDeciderConditionRows: 1024,
        circuitWireReachProfiles: [
          ...circuitWireReachProfiles,
          reachProfile('decider-combinator', 9),
        ],
        modeledWireReach: true,
      },
    );

    expect(normal.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH005',
          model: footprintCircuitWireReachDiagnosticModel,
          message: expect.stringContaining(footprintCircuitWireReachDiagnosticModel),
        }),
      ]),
    );
    expect(rare.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH003',
          model: 'unavailable',
          message: expect.stringContaining('reach is unknown'),
        }),
        expect.objectContaining({
          code: 'BPREACH005',
          model: 'unavailable',
          message: expect.stringContaining(
            'Selected endpoint-tree reach summary (known assessments only): unavailable',
          ),
        }),
      ]),
    );
    expect(mixed.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH005',
          model: 'mixed',
          message: expect.stringContaining(
            'selected endpoint-tree reach summary (known assessments only): mixed',
          ),
        }),
      ]),
    );
    expect(rare.fcir.entities[1]?.nativeBeforeNumber).toEqual({ quality: 'rare' });
  });

  test('previews an empty Constant relay for one overlong selected edge', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'relay-preview', color: 'green', provenance }],
      producers: [
        constantProducer(producer(1), network(1), 0.5, 0.5),
        constantProducer(producer(2), network(1), 5.5, 0.5),
      ],
      entities: [],
    };
    const options = {
      label: 'relay preview',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(),
    };
    const ordinary = buildNativeBlueprintProjection(ir, {
      label: options.label,
      maxDeciderConditionRows: options.maxDeciderConditionRows,
      circuitWireReachProfiles: options.circuitWireReachProfiles,
    });
    const preview = buildNativeBlueprintProjection(ir, options);

    expect(ordinary.fcir.entities).toHaveLength(2);
    expect(ordinary.fcir.wires).toHaveLength(1);
    expect(ordinary.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH002',
          message: expect.stringContaining('Export wiring is unchanged'),
        }),
      ]),
    );
    expect(preview.fcir.entities).toHaveLength(3);
    expect(preview.fcir.entities[2]).toMatchObject({
      entityNumber: 3,
      native: {
        name: 'constant-combinator',
        control_behavior: { is_on: true, sections: { sections: [] } },
      },
    });
    expect(preview.fcir.wires).toHaveLength(2);
    expect(
      preview.fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([
      [1, 2, 3, 2],
      [3, 2, 2, 2],
    ]);
    expect(preview.presentation.entities[2]?.owners).toEqual([
      expect.objectContaining({ kind: 'preview-relay' }),
    ]);
    expect(preview.presentation.wires.map(({ networkIds }) => networkIds)).toEqual([
      [network(1)],
      [network(1)],
    ]);
    const previewReachDiagnostic = preview.circuitWireReachAdvisories?.find(
      ({ code }) => code === 'BPREACH002',
    );
    expect(previewReachDiagnostic).toEqual(
      expect.objectContaining({
        message: expect.stringContaining(
          'The original endpoint-only graph is disconnected; the relay preview restores modeled connectivity',
        ),
      }),
    );
    expect(previewReachDiagnostic?.message).not.toContain('Export wiring is unchanged');
    expect(preview.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH004',
          message: expect.stringContaining('A straight relay preview replaced this selected edge'),
        }),
      ]),
    );
  });

  test('keeps an overlong original edge when the only relay cell is occupied', () => {
    const blocker = physicalEntity(1, undefined, [], { x: 1.5, y: 0.5 }, 'constant-combinator');
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), color: 'red', provenance }],
      producers: [
        constantProducer(producer(1), network(1), 0.5, 0.5),
        constantProducer(producer(2), network(1), 2.5, 0.5),
      ],
      entities: [blocker],
    };
    const preview = buildNativeBlueprintProjection(ir, {
      label: 'blocked relay preview',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(1),
    });

    expect(preview.fcir.entities).toHaveLength(3);
    expect(preview.fcir.entities.map(({ native }) => native.name)).toEqual([
      'constant-combinator',
      'constant-combinator',
      'constant-combinator',
    ]);
    expect(
      preview.fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([[1, 1, 2, 1]]);
    expect(preview.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH002',
          message: expect.stringContaining(
            'The original endpoint-only graph is disconnected; relay preview did not replace the overlong edge',
          ),
        }),
        expect.objectContaining({
          code: 'BPREACH004',
          message: expect.stringContaining(
            'Relay preview unavailable (blocked-placement); the original edge is preserved.',
          ),
        }),
      ]),
    );
  });

  test('preserves imported mandatory wire and raw payload in mixed IR with automatic edge preview', () => {
    const imported = physicalEntity(
      1,
      { mode: 'raw', payload: { recipe: 'iron-gear-wheel', imported_flag: true } },
      [],
      { x: 20.5, y: 20.5 },
      'constant-combinator',
    );
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), color: 'red', provenance }],
      producers: [
        constantProducer(producer(1), network(1), 0.5, 0.5),
        constantProducer(producer(2), network(1), 2.5, 0.5),
        constantProducer(producer(3), network(1), 10.5, 0.5),
      ],
      entities: [imported],
      mandatoryCircuitWires: [
        {
          from: {
            target: { kind: 'producer', producerId: producer(1) },
            nativeWireConnectorId: 1,
          },
          to: {
            target: { kind: 'producer', producerId: producer(2) },
            nativeWireConnectorId: 1,
          },
          provenance: { source, instancePath: [], operationOrdinal: 1 },
        },
      ],
    };
    const preview = buildNativeBlueprintProjection(ir, {
      label: 'import preservation',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(),
    });
    const tuples = preview.fcir.wires.map(({ from, to }) => [
      from.entityNumber,
      from.connector,
      to.entityNumber,
      to.connector,
    ]);

    expect(tuples.filter((tuple) => tuple.join(':') === '1:1:2:1')).toHaveLength(1);
    expect(preview.fcir.entities.find(({ entityNumber }) => entityNumber === 4)).toMatchObject({
      nativeBeforeNumber: { recipe: 'iron-gear-wheel', imported_flag: true },
    });
    expect(
      preview.fcir.entities.filter(({ native }) => native.name === 'constant-combinator'),
    ).toHaveLength(6);
    expect(preview.presentation.wires).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'mandatory-circuit', networkIds: [network(1)] }),
      ]),
    );
  });

  test('public blueprint JSON export keeps exact imported wires outside the internal preview seam', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), color: 'red', provenance }],
      producers: [
        constantProducer(producer(1), network(1), 0.5, 0.5),
        constantProducer(producer(2), network(1), 2.5, 0.5),
        constantProducer(producer(3), network(1), 10.5, 0.5),
      ],
      entities: [],
      mandatoryCircuitWires: [
        {
          from: {
            target: { kind: 'producer', producerId: producer(1) },
            nativeWireConnectorId: 1,
          },
          to: {
            target: { kind: 'producer', producerId: producer(2) },
            nativeWireConnectorId: 1,
          },
          provenance: { source, instancePath: [], operationOrdinal: 1 },
        },
      ],
    };
    const publicOptions = {
      label: 'exact imported wires',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(2),
    };
    const projection = generateBlueprintJsonProjection(ir, publicOptions);

    expect(projection.blueprint.blueprint.entities).toHaveLength(3);
    expect(projection.blueprint.blueprint.wires).toHaveLength(2);
    expect(projection.blueprint.blueprint.wires).toEqual(
      expect.arrayContaining([
        [1, 1, 2, 1],
        [2, 1, 3, 1],
      ]),
    );
  });

  test('allocates separate relay entities for competing same-color Networks', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), name: 'first', color: 'red', provenance },
        { id: network(2), name: 'second', color: 'red', provenance },
      ],
      producers: [
        constantProducer(producer(1), network(1), 0.5, 0.5),
        constantProducer(producer(2), network(1), 5.5, 0.5),
        constantProducer(producer(3), network(2), 0.5, 0.5),
        constantProducer(producer(4), network(2), 5.5, 0.5),
      ],
      entities: [],
    };
    const preview = buildNativeBlueprintProjection(ir, {
      label: 'isolated relay previews',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(),
    });
    const relays = preview.fcir.entities.filter(
      ({ native }) => native.name === 'constant-combinator',
    );
    const relayNumbers = relays
      .map(({ entityNumber }) => entityNumber)
      .filter((entityNumber) => entityNumber > 4);

    expect(relayNumbers).toHaveLength(2);
    expect(new Set(relayNumbers).size).toBe(2);
    const relayPositions = relays.slice(-2).map(({ native }) => native.position);
    expect(relayPositions[0]).not.toEqual(relayPositions[1]);
    const relayIdsByNetwork = [network(1), network(2)].map((networkId) => {
      const entityNumbers = new Set<number>();
      for (const presentationWire of preview.presentation.wires) {
        if (!presentationWire.networkIds.includes(networkId)) continue;
        const tuple = preview.fcir.wires[presentationWire.index];
        if (tuple === undefined) continue;
        entityNumbers.add(tuple.from.entityNumber);
        entityNumbers.add(tuple.to.entityNumber);
      }
      return relayNumbers.filter((entityNumber) => entityNumbers.has(entityNumber));
    });
    expect(relayIdsByNetwork[0]).toHaveLength(1);
    expect(relayIdsByNetwork[1]).toHaveLength(1);
    expect(relayIdsByNetwork[0]?.[0]).not.toBe(relayIdsByNetwork[1]?.[0]);
    expect(preview.fcir.wires).toHaveLength(4);
    expect(
      preview.fcir.wires.every(({ from, to }) => from.connector === 1 && to.connector === 1),
    ).toBe(true);
  });

  test('uses final device positions to emit the minimum circuit wire tree', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0.5, y: 0.5 },
        },
        {
          id: producer(2),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 10.5, y: 0.5 },
        },
        {
          id: producer(3),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 1.5, y: 0.5 },
        },
      ],
      entities: [],
    };

    const fcir = buildNativeBlueprintFcir(ir, {
      label: 'positioned MST',
      maxDeciderConditionRows: 1024,
    });

    expect(fcir.wires.map(({ from, to }) => [from.entityNumber, to.entityNumber])).toEqual([
      [1, 3],
      [2, 3],
    ]);
  });

  test('reports explicit cross-family footprint overlap without changing positions or wires', () => {
    const constantPlacementSource = sourceSpan(source.fileId, 21, 29);
    const arithmeticPlacementSource = sourceSpan(source.fileId, 41, 49);
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'output', color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0.5, y: 0.5 },
          placementOrigin: {
            kind: 'direct',
            source: constantPlacementSource,
            instancePath: [],
          },
        },
        {
          id: producer(2),
          kind: 'arithmetic',
          config: {
            left: { kind: 'constant', value: 1 },
            operation: 'add',
            right: { kind: 'constant', value: 2 },
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
          destinations: [network(1)],
          provenance,
          placement: { x: 1, y: 0.5, direction: 4 },
          placementOrigin: {
            kind: 'direct',
            source: arithmeticPlacementSource,
            instancePath: [],
          },
        },
      ],
      entities: [],
    };
    const projection = buildNativeBlueprintProjection(ir, {
      label: 'overlap advisory',
      maxDeciderConditionRows: 1024,
    });
    const ordinary = buildNativeBlueprintFcir(ir, {
      label: 'overlap advisory',
      maxDeciderConditionRows: 1024,
    });

    expect(projection.placementAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPPLACE001',
        severity: 'warning',
        model: 'known-footprint-aabb-v1',
        entityNumbers: [1, 2],
        message: expect.stringContaining('constant-combinator #1 and arithmetic-combinator #2'),
        span: constantPlacementSource,
        related: [
          expect.objectContaining({
            message: expect.stringContaining('arithmetic-combinator #2'),
            span: arithmeticPlacementSource,
          }),
        ],
      }),
    ]);
    expect(projection.fcir).toEqual(ordinary);
    expect(projection.fcir.entities.map(({ native }) => native.position)).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 1, y: 0.5 },
    ]);
    expect(projection.fcir.wires).toEqual(ordinary.wires);
  });

  test('reports a reachable alternative without changing the exported wire tree', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'signal-path', color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0, y: 0 },
        },
        ...([producer(2), producer(3)] as const).map((id, index) => ({
          id,
          kind: 'arithmetic' as const,
          config: {
            left: { kind: 'constant' as const, value: 0 },
            operation: 'add' as const,
            right: { kind: 'constant' as const, value: 0 },
            output: { kind: 'signal' as const, signal: signal('virtual', `signal-${index}`) },
          },
          destinations: [network(1)],
          provenance,
          placement: index === 0 ? { x: 3, y: 0 } : { x: 0, y: 2 },
        })),
      ],
      entities: [],
    };
    const options = {
      label: 'reach advisory',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [
        reachProfile('constant-combinator', 2),
        reachProfile('arithmetic-combinator', 5),
      ],
    };
    const projection = buildNativeBlueprintProjection(ir, options);
    const modeled = buildNativeBlueprintProjection(ir, {
      ...options,
      modeledWireReach: true,
    });
    const ordinary = buildNativeBlueprintFcir(ir, {
      label: options.label,
      maxDeciderConditionRows: options.maxDeciderConditionRows,
    });

    expect(projection.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH004',
        severity: 'warning',
        networkId: network(1),
        message: expect.stringContaining(
          'A fully in-range alternate tree exists, but this selected edge is preserved.',
        ),
      }),
    ]);
    expect(projection.fcir).toEqual(ordinary);
    expect(projection.fcir.wires).toHaveLength(2);
    expect(
      projection.fcir.wires.map(({ from, to }) => [from.entityNumber, to.entityNumber]),
    ).toEqual(ordinary.wires.map(({ from, to }) => [from.entityNumber, to.entityNumber]));
    expect(projection.presentation.wires).toHaveLength(projection.fcir.wires.length);
    expect(modeled.fcir.wires.map(({ from, to }) => [from.entityNumber, to.entityNumber])).toEqual([
      [1, 3],
      [2, 3],
    ]);
    expect(modeled.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH005',
        severity: 'note',
        networkId: network(1),
        message: expect.stringContaining('used the reachable-within-model tree'),
      }),
    ]);
    expect(modeled.presentation.wires).toHaveLength(modeled.fcir.wires.length);
  });

  test('moves an automatic alarm-bus source one legal tile to satisfy modeled reach', () => {
    const alarmBus = network(1);
    const statusBus = network(2);
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: alarmBus, name: 'alarm-bus', color: 'red', provenance },
        { id: statusBus, name: 'status-bus', color: 'green', provenance },
      ],
      producers: [
        constantProducer(producer(1), alarmBus, 0.5, 0.5),
        {
          id: producer(2),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [statusBus],
          provenance,
          placement: { x: 1.5, y: 0.5 },
        },
        {
          id: producer(3),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [alarmBus, statusBus],
          provenance,
        },
      ],
      entities: [],
    };
    const reach = {
      ...reachProfile('constant-combinator', 0.5),
      reachFootprint: { width: 1, height: 1 },
    };
    const options = {
      label: 'automatic alarm-bus reach',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [reach],
    };
    const before = buildNativeBlueprintProjection(ir, options);
    const ordinary = buildNativeBlueprintFcir(ir, {
      label: options.label,
      maxDeciderConditionRows: options.maxDeciderConditionRows,
    });
    const modeled = buildNativeBlueprintProjection(ir, {
      ...options,
      modeledWireReach: true,
    });
    const repeated = buildNativeBlueprintProjection(ir, {
      ...options,
      modeledWireReach: true,
    });

    expect(before.fcir.entities.map(({ native }) => native.position)).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 1.5, y: 0.5 },
      { x: 0.5, y: 2.5 },
    ]);
    expect(before.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH004',
          networkId: alarmBus,
          message: expect.stringContaining('No fully in-range alternate tree was found'),
        }),
        expect.objectContaining({
          code: 'BPREACH004',
          networkId: statusBus,
          message: expect.stringContaining('No fully in-range alternate tree was found'),
        }),
      ]),
    );
    expect(modeled.fcir.entities.map(({ native }) => native.position)).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 1.5, y: 0.5 },
      { x: 0.5, y: 1.5 },
    ]);
    expect(modeled.fcir.wires.map(({ from, to }) => [from.entityNumber, to.entityNumber])).toEqual([
      [1, 3],
      [2, 3],
    ]);
    expect(modeled.circuitWireReachAdvisories).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'BPREACH004' })]),
    );
    expect(modeled.placementAdvisories).toBeUndefined();
    expect(repeated.fcir.entities.map(({ native }) => native.position)).toEqual(
      modeled.fcir.entities.map(({ native }) => native.position),
    );
    expect(repeated.fcir.wires).toEqual(modeled.fcir.wires);
    expect(ordinary).toEqual(before.fcir);
  });

  test('keeps both automatic copper endpoints pinned during circuit reach repair', () => {
    const alarmBus = network(1);
    const constantConfiguration = { isOn: true, sections: [] };
    const reachProfileFact = reachProfile('constant-combinator', 0.5);
    const reach = {
      ...reachProfileFact,
      reachFootprint: { width: 1, height: 1 },
    };
    const linkedCopperEntity = {
      ...physicalEntity(
        2,
        { mode: 'constant', value: constantConfiguration },
        [],
        undefined,
        'constant-combinator',
      ),
      profile: reachProfileFact.profile,
      copperWireConnectorIds: [5] as const,
    };
    const circuitBinding: EntityPhysicalRecord['connectorBindings'][number] = {
      endpoint: {
        connector: 'connector:copper-reach' as EntityConnectorKey,
        lane: 'lane:copper-reach-red' as EntityLaneKey,
        color: 'red',
      },
      network: alarmBus,
      nativeWireConnectorId: 1,
      generation: 0,
      direction: 'input',
      provenance: { source, instancePath: [], operationOrdinal: 1 },
    };
    const standaloneCopperEntity = {
      ...physicalEntity(3, undefined, [circuitBinding], undefined, 'constant-combinator'),
      profile: reachProfileFact.profile,
      copperWireConnectorIds: [5] as const,
    };
    const copperWires: readonly EntityCopperWire[] = [
      {
        from: { entityId: linkedCopperEntity.id, nativeWireConnectorId: 5 },
        to: { entityId: standaloneCopperEntity.id, nativeWireConnectorId: 5 },
        provenance: { source, instancePath: [], operationOrdinal: 2 },
      },
    ];
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: alarmBus, name: 'copper alarm bus', color: 'red', provenance }],
      producers: [
        constantProducer(producer(1), alarmBus, 0.5, 0.5),
        {
          id: producer(2),
          kind: 'constant',
          entityId: linkedCopperEntity.id,
          config: { configuration: constantConfiguration },
          destinations: [alarmBus],
          provenance,
        },
      ],
      entities: [linkedCopperEntity, standaloneCopperEntity],
      copperWires,
    };
    const options = {
      label: 'dual circuit and copper endpoints',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [reach],
    };
    const before = buildNativeBlueprintProjection(ir, options);
    const modeled = buildNativeBlueprintProjection(ir, {
      ...options,
      modeledWireReach: true,
    });
    const irWithoutCopper: NativeCircuitIr = {
      format: ir.format,
      networks: ir.networks,
      producers: ir.producers,
      entities: ir.entities,
    };
    const withoutCopper = buildNativeBlueprintProjection(irWithoutCopper, {
      ...options,
      modeledWireReach: true,
    });

    expect(before.fcir.entities.map(({ native }) => native.position)).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 1.5, y: 0.5 },
      { x: 0.5, y: 2.5 },
    ]);
    expect(modeled.fcir.entities.map(({ native }) => native.position)).toEqual(
      before.fcir.entities.map(({ native }) => native.position),
    );
    expect(modeled.fcir.wires).toEqual(before.fcir.wires);
    expect(
      modeled.fcir.wires.filter(({ from, to }) => from.connector === 5 || to.connector === 5),
    ).toEqual(
      before.fcir.wires.filter(({ from, to }) => from.connector === 5 || to.connector === 5),
    );
    expect(withoutCopper.fcir.entities.map(({ native }) => native.position)).not.toEqual(
      before.fcir.entities.map(({ native }) => native.position),
    );
    expect(withoutCopper.circuitWireReachAdvisories).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'BPREACH004' })]),
    );
    expect(modeled.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'BPREACH004', networkId: alarmBus }),
      ]),
    );
  });

  test('reports an explicit overlong bind with its source span and leaves it structurally emitted', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'long-bind', color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0, y: 0 },
        },
        {
          id: producer(2),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 10, y: 0 },
        },
      ],
      entities: [],
      mandatoryCircuitWires: [
        {
          from: {
            target: { kind: 'producer', producerId: producer(1) },
            nativeWireConnectorId: 1,
          },
          to: {
            target: { kind: 'producer', producerId: producer(2) },
            nativeWireConnectorId: 1,
          },
          provenance: { source, instancePath: [], operationOrdinal: 1 },
        },
      ],
    };
    const options = {
      label: 'mandatory reach advisory',
      maxDeciderConditionRows: 1024,
      ...relayPreviewOptions(2),
    };
    const projection = buildNativeBlueprintProjection(ir, options);
    const modeled = buildNativeBlueprintProjection(ir, {
      ...options,
      modeledWireReach: true,
    });
    const withAdvisory = generateBlueprintJsonProjection(ir, options);
    const withoutReachModel = generateBlueprintJsonProjection(ir, {
      label: options.label,
      maxDeciderConditionRows: options.maxDeciderConditionRows,
    });

    expect(projection.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH001',
        severity: 'warning',
        model: circuitWireReachModel,
        networkId: network(1),
        span: source,
        message: expect.stringContaining(
          'This explicit bind is preserved; relay preview only considers automatic edges',
        ),
      }),
    ]);
    expect(projection.fcir.wires).toHaveLength(1);
    expect(projection.fcir.entities).toHaveLength(2);
    expect(modeled.fcir.wires).toEqual(projection.fcir.wires);
    expect(modeled.fcir.wires[0]).toMatchObject({
      from: { entityNumber: 1, connector: 1 },
      to: { entityNumber: 2, connector: 1 },
      source,
    });
    expect(modeled.presentation.wires).toEqual([
      expect.objectContaining({ kind: 'mandatory-circuit', networkIds: [network(1)] }),
    ]);
    expect(modeled.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH005',
          message: expect.stringContaining('model status is mandatory-beyond-model'),
        }),
      ]),
    );
    expect(withAdvisory.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH001',
          message: expect.stringContaining('Export wiring is unchanged'),
        }),
      ]),
    );
    expect(withAdvisory.blueprint).toEqual(withoutReachModel.blueprint);
    expect(withAdvisory.blueprint.blueprint.wires).toEqual([[1, 1, 2, 1]]);
  });

  test('labels missing reach facts unknown instead of treating them as measured success', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'legacy-profile', color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0, y: 0 },
        },
        {
          id: producer(2),
          kind: 'arithmetic',
          config: {
            left: { kind: 'constant', value: 0 },
            operation: 'add',
            right: { kind: 'constant', value: 0 },
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
          destinations: [network(1)],
          provenance,
          placement: { x: 2, y: 0 },
        },
      ],
      entities: [],
    };
    const projection = buildNativeBlueprintProjection(ir, {
      label: 'legacy reach advisory',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [
        reachProfile('constant-combinator', 9),
        reachProfile('arithmetic-combinator'),
      ],
    });
    const modeled = buildNativeBlueprintProjection(ir, {
      label: 'legacy reach advisory',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [
        reachProfile('constant-combinator', 9),
        reachProfile('arithmetic-combinator'),
      ],
      placementFootprints: [
        { profile: reachProfile('constant-combinator', 9).profile, width: 1, height: 1 },
      ],
      internalRelayPreview: {
        profile: reachProfile('constant-combinator', 9).profile,
      },
      modeledWireReach: true,
    });

    expect(projection.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH003',
        severity: 'note',
        model: 'unavailable',
        networkId: network(1),
        message: expect.stringContaining('is unknown'),
      }),
    ]);
    expect(projection.fcir.wires).toHaveLength(1);
    expect(modeled.fcir.wires).toEqual(projection.fcir.wires);
    expect(modeled.fcir.entities).toHaveLength(2);
    expect(modeled.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH005',
          message: expect.stringContaining('model status is requires-unknown'),
        }),
      ]),
    );
  });

  test('reports one unverified status for a Network with no usable profile reach facts', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), name: 'legacy-profile', color: 'red', provenance }],
      producers: [0, 1, 2].map((index) => ({
        id: producer(index + 1),
        kind: 'constant' as const,
        config: { configuration: { isOn: true, sections: [] } },
        destinations: [network(1)],
        provenance,
        placement: { x: index * 4, y: 0 },
      })),
      entities: [],
    };
    const ordinary = buildNativeBlueprintFcir(ir, {
      label: 'legacy reach status',
      maxDeciderConditionRows: 1024,
    });
    const projection = buildNativeBlueprintProjection(ir, {
      label: 'legacy reach status',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [reachProfile('constant-combinator')],
      reportUnknownReachStatus: true,
    });
    const modeled = buildNativeBlueprintProjection(ir, {
      label: 'legacy reach status',
      maxDeciderConditionRows: 1024,
      circuitWireReachProfiles: [reachProfile('constant-combinator')],
      reportUnknownReachStatus: true,
      modeledWireReach: true,
    });

    expect(projection.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH003',
        severity: 'note',
        networkId: network(1),
        message: expect.stringContaining('has no usable reach data'),
      }),
    ]);
    expect(projection.fcir).toEqual(ordinary);
    expect(modeled.fcir).toEqual(ordinary);
    expect(modeled.circuitWireReachAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH005',
          message: expect.stringContaining('trusted reach data is unavailable'),
        }),
      ]),
    );
  });

  test('keeps distinct resolved color Networks physically disconnected', () => {
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
      ],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0.5, y: 0.5 },
        },
        {
          id: producer(2),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 10.5, y: 0.5 },
        },
        {
          id: producer(3),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(2)],
          provenance,
          placement: { x: 1.5, y: 0.5 },
        },
        {
          id: producer(4),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(2)],
          provenance,
          placement: { x: 9.5, y: 0.5 },
        },
      ],
      entities: [],
    };

    const fcir = buildNativeBlueprintFcir(ir, {
      label: 'separate color Networks',
      maxDeciderConditionRows: 1024,
    });

    expect(
      fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([
      [1, 1, 2, 1],
      [3, 2, 4, 2],
    ]);
  });

  test('retains mandatory cycles and long edges while completing the resolved Network', () => {
    const mandatoryCircuitWires: NonNullable<NativeCircuitIr['mandatoryCircuitWires']> = [
      {
        from: { target: { kind: 'producer', producerId: producer(1) }, nativeWireConnectorId: 1 },
        to: { target: { kind: 'producer', producerId: producer(4) }, nativeWireConnectorId: 1 },
        provenance: { source, instancePath: [], operationOrdinal: 1 },
      },
      {
        from: { target: { kind: 'producer', producerId: producer(1) }, nativeWireConnectorId: 1 },
        to: { target: { kind: 'producer', producerId: producer(2) }, nativeWireConnectorId: 1 },
        provenance: { source, instancePath: [], operationOrdinal: 2 },
      },
      {
        from: { target: { kind: 'producer', producerId: producer(2) }, nativeWireConnectorId: 1 },
        to: { target: { kind: 'producer', producerId: producer(4) }, nativeWireConnectorId: 1 },
        provenance: { source, instancePath: [], operationOrdinal: 3 },
      },
    ];
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [{ id: network(1), color: 'red', provenance }],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 0.5, y: 0.5 },
        },
        {
          id: producer(2),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 5.5, y: 0.5 },
        },
        {
          id: producer(3),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 1.5, y: 0.5 },
        },
        {
          id: producer(4),
          kind: 'constant',
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [network(1)],
          provenance,
          placement: { x: 10.5, y: 0.5 },
        },
      ],
      entities: [],
      mandatoryCircuitWires,
    };

    const fcir = buildNativeBlueprintFcir(ir, {
      label: 'mandatory circuit completion',
      maxDeciderConditionRows: 1024,
    });

    expect(
      fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([
      [1, 1, 2, 1],
      [1, 1, 3, 1],
      [1, 1, 4, 1],
      [2, 1, 4, 1],
    ]);
  });

  test('projects exact copper IDs and maps linked physical Entities without duplicate devices', () => {
    const first = {
      ...physicalEntity(
        1,
        { mode: 'constant', value: { isOn: true, sections: [] } },
        [],
        { x: 0.5, y: 0.5 },
        'small-electric-pole',
      ),
      copperWireConnectorIds: [5] as const,
    };
    const second = {
      ...physicalEntity(2, undefined, [], { x: 2.5, y: 0.5 }, 'big-electric-pole'),
      copperWireConnectorIds: [5] as const,
    };
    const powerSwitch = {
      ...physicalEntity(3, undefined, [], { x: 1.5, y: 1.5 }, 'power-switch'),
      copperWireConnectorIds: [5, 6] as const,
    };
    const copperWires: readonly EntityCopperWire[] = [
      {
        from: { entityId: first.id, nativeWireConnectorId: 5 },
        to: { entityId: second.id, nativeWireConnectorId: 5 },
        provenance: { source, instancePath: [], operationOrdinal: 1 },
      },
      {
        from: { entityId: first.id, nativeWireConnectorId: 5 },
        to: { entityId: powerSwitch.id, nativeWireConnectorId: 6 },
        provenance: { source, instancePath: [], operationOrdinal: 2 },
      },
    ];
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          entityId: first.id,
          config: { configuration: { isOn: true, sections: [] } },
          destinations: [],
          provenance,
        },
      ],
      entities: [first, second, powerSwitch],
      copperWires,
    };

    const fcir = buildNativeBlueprintFcir(ir, {
      label: 'copper endpoints',
      maxDeciderConditionRows: 1024,
    });
    expect(fcir.entities.map(({ entityNumber, native }) => [entityNumber, native.name])).toEqual([
      [1, 'small-electric-pole'],
      [3, 'big-electric-pole'],
      [4, 'power-switch'],
    ]);
    expect(
      fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([
      [1, 5, 3, 5],
      [1, 5, 4, 6],
    ]);
    expect(fcir.wires.every(({ source: wireSource }) => wireSource?.fileId === source.fileId)).toBe(
      true,
    );
  });

  test('preserves linked and raw Entities, placements, numbering, and ordered physical wires', () => {
    const constantConfiguration = {
      isOn: true,
      sections: [
        {
          active: true,
          multiplier: 2,
          filters: [{ signal: signal('virtual', 'signal-A'), value: 3 }],
        },
      ],
    };
    const linked = physicalEntity(
      1,
      { mode: 'constant', value: constantConfiguration },
      [],
      { x: 0.5, y: 0.5 },
      'constant-combinator',
    );
    const redPhysicalBinding: EntityPhysicalRecord['connectorBindings'][number] = {
      endpoint: {
        connector: 'connector:physical' as EntityConnectorKey,
        lane: 'lane:red' as EntityLaneKey,
        color: 'red',
      },
      network: network(1),
      nativeWireConnectorId: 1,
      generation: 0,
      direction: 'input',
      provenance: { source, instancePath: [], operationOrdinal: 1 },
    };
    const greenPhysicalBinding: EntityPhysicalRecord['connectorBindings'][number] = {
      ...redPhysicalBinding,
      endpoint: {
        connector: 'connector:physical' as EntityConnectorKey,
        lane: 'lane:green' as EntityLaneKey,
        color: 'green',
      },
      network: network(2),
      nativeWireConnectorId: 2,
      provenance: { source, instancePath: [], operationOrdinal: 2 },
    };
    const raw = physicalEntity(
      2,
      {
        mode: 'raw',
        payload: {
          recipe: 'iron-gear-wheel',
          future_native_extension: { revision: 3, flags: [true, null, 'opaque'] },
        },
      },
      [redPhysicalBinding, greenPhysicalBinding],
    );
    const ir: NativeCircuitIr = {
      format: 'comblang-ncir',
      networks: [
        { id: network(1), color: 'red', provenance },
        { id: network(2), color: 'green', provenance },
        { id: network(3), color: 'red', provenance },
      ],
      entities: [linked, raw],
      producers: [
        {
          id: producer(1),
          kind: 'constant',
          entityId: linked.id,
          config: { configuration: constantConfiguration },
          destinations: [network(1)],
          provenance,
        },
        {
          id: producer(2),
          kind: 'arithmetic',
          placement: { x: 2.5, y: 0.5 },
          config: {
            left: {
              kind: 'signal',
              signal: signal('virtual', 'signal-A'),
              refKind: 'single',
              network: network(1),
            },
            right: {
              kind: 'signal',
              signal: signal('virtual', 'signal-B'),
              refKind: 'single',
              network: network(2),
            },
            operation: 'add',
            output: { kind: 'signal', signal: signal('virtual', 'signal-C') },
          },
          destinations: [network(3)],
          provenance,
        },
      ],
    };

    const fcir = buildNativeBlueprintFcir(ir, {
      label: 'mixed projection',
      maxDeciderConditionRows: 1024,
    });

    expect(Object.isFrozen(fcir)).toBe(true);
    expect(fcir.header.label).toBe('mixed projection');
    expect(fcir.entities.map(({ entityNumber }) => entityNumber)).toEqual([1, 2, 4]);
    expect(fcir.entities[0]).toMatchObject({
      entityNumber: 1,
      native: {
        name: 'constant-combinator',
        control_behavior: {
          is_on: true,
          sections: {
            sections: [
              {
                index: 1,
                active: true,
                multiplier: 2,
                filters: [{ index: 1, name: 'signal-A', quality: 'normal', count: 3 }],
              },
            ],
          },
        },
        position: { x: 0.5, y: 0.5 },
        direction: 4,
      },
    });
    expect(fcir.entities[1]?.native).toMatchObject({
      name: 'arithmetic-combinator',
      position: { x: 2.5, y: 0.5 },
      direction: 4,
    });
    expect(fcir.entities[2]).toMatchObject({
      entityNumber: 4,
      native: {
        name: 'synthetic-zero-port',
        position: { x: 4.5, y: 0.5 },
        direction: 4,
      },
      nativeBeforeNumber: {
        recipe: 'iron-gear-wheel',
        future_native_extension: { revision: 3, flags: [true, null, 'opaque'] },
      },
    });
    expect(fcir.entities[2]?.native).not.toHaveProperty('entity_number');
    expect(fcir.entities[2]?.nativeBeforeNumber).not.toHaveProperty('entity_number');
    expect(
      fcir.wires.map(({ from, to }) => [
        from.entityNumber,
        from.connector,
        to.entityNumber,
        to.connector,
      ]),
    ).toEqual([
      [1, 1, 2, 1],
      [4, 1, 2, 1],
      [4, 2, 2, 2],
    ]);
    expect(fcir.wires[1]?.source).toEqual(source);
  });
});
