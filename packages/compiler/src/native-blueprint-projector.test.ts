import { signal } from '@comblang/factorio';
import type { NetworkId, ProducerId, SourceFileId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { syntheticZeroPortEntityProfile } from './entity-fixtures.js';
import type {
  EntityConnectorKey,
  EntityCopperWire,
  EntityLaneKey,
  EntityPhysicalRecord,
} from './entity.js';
import type { NativeCircuitIr } from './ir.js';
import { buildNativeBlueprintFcir } from './native-blueprint-projector.js';

const network = (value: number) => `network:${value}` as NetworkId;
const producer = (value: number) => `producer:${value}` as ProducerId;
const source = Object.freeze({
  fileId: 'file:native-blueprint-projector.test.ts' as SourceFileId,
  start: 5,
  end: 19,
});
const provenance = { source, instancePath: [], expansionStack: [] };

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
