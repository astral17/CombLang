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

describe('NativeCircuitIr to blueprint FCIR projection', () => {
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
      circuitWireReachProfiles: [reachProfile('constant-combinator', 2)],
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
        message: expect.stringContaining('distance 10, above limit 2'),
      }),
    ]);
    expect(projection.fcir.wires).toHaveLength(1);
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
    expect(withAdvisory.circuitWireReachAdvisories).toEqual(projection.circuitWireReachAdvisories);
    expect(withAdvisory.blueprint).toEqual(withoutReachModel.blueprint);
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
      modeledWireReach: true,
    });

    expect(projection.circuitWireReachAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH003',
        severity: 'note',
        model: circuitWireReachModel,
        networkId: network(1),
        message: expect.stringContaining('is unknown'),
      }),
    ]);
    expect(projection.fcir.wires).toHaveLength(1);
    expect(modeled.fcir.wires).toEqual(projection.fcir.wires);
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
