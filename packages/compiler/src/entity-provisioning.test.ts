import { describe, expect, test } from 'vitest';

import {
  createCanonicalCombinatorProfile,
  createEntityFallbackProfile,
  createEntityFallbackProfileSet,
  EntityProvisioningError,
  isBlueprintEligibleEntityPrototype,
  normalizeBlueprintEntityPrototype,
} from './entity-provisioning.js';
import { syntheticZeroPortEntityProfile } from './entity-fixtures.js';

const database = {
  schemaVersion: 1,
  identity: 'comblang-provider-database-v1',
} as const;

const assemblingMachine = {
  key: 'entity:assembling-machine-3',
  name: 'assembling-machine-3',
  type: 'assembling-machine',
  blueprintEligible: true,
  tileWidth: 3,
  tileHeight: 3,
};

describe('Entity construction provisioning contract', () => {
  test('accepts canonical Entity records while keeping unknown type names opaque', () => {
    expect(
      normalizeBlueprintEntityPrototype({ ...assemblingMachine, type: 'modded-machine' }),
    ).toEqual({
      key: 'entity:assembling-machine-3',
      name: 'assembling-machine-3',
      type: 'modded-machine',
      blueprintEligible: true,
    });
    expect(isBlueprintEligibleEntityPrototype(assemblingMachine)).toBe(true);
    expect(
      isBlueprintEligibleEntityPrototype({
        ...assemblingMachine,
        blueprintEligible: false,
      }),
    ).toBe(false);
    expect(
      isBlueprintEligibleEntityPrototype({
        ...assemblingMachine,
        blueprintEligible: undefined,
      }),
    ).toBe(false);
    expect(isBlueprintEligibleEntityPrototype({ key: 'item:iron-plate', name: 'iron-plate' })).toBe(
      false,
    );
  });

  test('creates one deterministic minimal unknown-structure profile per eligible prototype', () => {
    const first = createEntityFallbackProfile(assemblingMachine, database);
    const second = createEntityFallbackProfile(structuredClone(assemblingMachine), database);

    expect(second).toEqual(first);
    expect(first.ref).toEqual({
      prototypeKey: 'entity:assembling-machine-3',
      database,
      profileId: first.ref.profileId,
    });
    expect(first.connectors).toEqual([]);
    expect(first.connectorStructure).toBe('unknown');
    expect(first.features).toEqual([]);
    expect(first.configurationRules).toEqual([]);
    expect(first.defaultReadProjection).toBeNull();
    expect(first).not.toHaveProperty('callProjection');
    expect(first.prototypeType).toBe('assembling-machine');
    expect(first.synthetic).toBe(false);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.ref)).toBe(true);
  });

  test('provisions only the normalized single-shared fact as a complete callable profile', () => {
    const profile = createEntityFallbackProfile(
      { ...assemblingMachine, circuitConnectorTopology: 'single-shared' },
      database,
    );

    expect(profile.connectorStructure).toBe('complete');
    expect(profile.connectors).toEqual([
      {
        key: 'circuit',
        direction: 'bidirectional',
        lanes: [
          {
            key: 'green',
            color: 'green',
            nativeEndpoint: {
              endpoint: { connector: 'circuit', lane: 'green', color: 'green' },
              nativeWireConnectorId: 2,
            },
          },
          {
            key: 'red',
            color: 'red',
            nativeEndpoint: {
              endpoint: { connector: 'circuit', lane: 'red', color: 'red' },
              nativeWireConnectorId: 1,
            },
          },
        ],
      },
    ]);
    expect(profile.sharedCallConnector).toBe('circuit');
    expect(profile.defaultReadProjection).toBeNull();
    expect(profile).not.toHaveProperty('callProjection');
    expect(profile.synthetic).toBe(false);
    expect(
      normalizeBlueprintEntityPrototype({
        ...assemblingMachine,
        circuitConnectorTopology: 'single-shared',
      }).circuitConnectorTopology,
    ).toBe('single-shared');
  });

  test('provisions normalized custom lamp connectors and keeps lamps without evidence unknown', () => {
    const lamp = {
      key: 'entity:modded-status-lamp',
      name: 'modded-status-lamp',
      type: 'lamp',
      blueprintEligible: true,
      circuitConnectorTopology: 'single-shared',
    } as const;
    const provisioned = createEntityFallbackProfile(lamp, database);
    const unknown = createEntityFallbackProfile(
      { ...lamp, circuitConnectorTopology: undefined },
      database,
    );

    expect(provisioned).toMatchObject({
      prototypeType: 'lamp',
      connectorStructure: 'complete',
      sharedCallConnector: 'circuit',
      synthetic: false,
    });
    expect(unknown).toMatchObject({
      prototypeType: 'lamp',
      connectorStructure: 'unknown',
      connectors: [],
      defaultReadProjection: null,
      synthetic: false,
    });
    expect(unknown).not.toHaveProperty('sharedCallConnector');
  });

  test('provisions only explicit normalized copper endpoint facts for poles and switches', () => {
    const pole = createEntityFallbackProfile(
      {
        key: 'entity:small-electric-pole',
        name: 'small-electric-pole',
        type: 'electric-pole',
        blueprintEligible: true,
        circuitConnectorTopology: 'single-shared',
        copperWireConnectorIds: [5],
      },
      database,
    );
    const powerSwitch = createEntityFallbackProfile(
      {
        key: 'entity:power-switch',
        name: 'power-switch',
        type: 'power-switch',
        blueprintEligible: true,
        circuitConnectorTopology: 'single-shared',
        copperWireConnectorIds: [5, 6],
      },
      database,
    );
    const unknownPole = createEntityFallbackProfile(
      {
        key: 'entity:unknown-pole',
        name: 'unknown-pole',
        type: 'electric-pole',
        blueprintEligible: true,
        circuitConnectorTopology: 'single-shared',
      },
      database,
    );

    expect(pole.copperWireConnectorIds).toEqual([5]);
    expect(powerSwitch.copperWireConnectorIds).toEqual([5, 6]);
    expect(unknownPole).not.toHaveProperty('copperWireConnectorIds');
    expect(() =>
      normalizeBlueprintEntityPrototype({
        key: 'entity:modded-machine',
        name: 'modded-machine',
        type: 'assembling-machine',
        blueprintEligible: true,
        copperWireConnectorIds: [5],
      }),
    ).toThrowError(expect.objectContaining({ code: 'EPV1000' }));
  });

  test('keeps unknown structure distinct from a complete verified empty profile', () => {
    expect(syntheticZeroPortEntityProfile.connectorStructure).toBe('complete');
    const fallback = createEntityFallbackProfile(assemblingMachine, database);
    expect(fallback.connectorStructure).not.toBe(syntheticZeroPortEntityProfile.connectorStructure);
    expect(fallback.connectors).toEqual(syntheticZeroPortEntityProfile.connectors);
  });

  test('creates one stable sorted fallback profile for every eligible record', () => {
    const profiles = createEntityFallbackProfileSet(
      [
        assemblingMachine,
        {
          key: 'entity:stone-furnace',
          name: 'stone-furnace',
          type: 'furnace',
          blueprintEligible: true,
        },
      ],
      database,
    );

    expect(profiles.map(({ ref }) => ref.prototypeKey)).toEqual([
      'entity:assembling-machine-3',
      'entity:stone-furnace',
    ]);
    expect(profiles.map(({ prototypeType }) => prototypeType)).toEqual([
      'assembling-machine',
      'furnace',
    ]);
    expect(new Set(profiles.map(({ ref }) => ref.profileId)).size).toBe(2);
    expect(Object.isFrozen(profiles)).toBe(true);
  });

  test('grants canonical combinator contacts only to exact matching native identities', () => {
    const standard = {
      key: 'entity:arithmetic-combinator',
      name: 'arithmetic-combinator',
      type: 'arithmetic-combinator',
      blueprintEligible: false,
    };
    const profile = createCanonicalCombinatorProfile(standard, database);

    expect(profile).toMatchObject({
      ref: { prototypeKey: standard.key, database },
      prototypeType: standard.type,
      connectorStructure: 'complete',
      connectors: [
        {
          key: 'input',
          direction: 'input',
          lanes: [
            { color: 'green', nativeEndpoint: { nativeWireConnectorId: 2 } },
            { color: 'red', nativeEndpoint: { nativeWireConnectorId: 1 } },
          ],
        },
        {
          key: 'output',
          direction: 'output',
          lanes: [
            { color: 'green', nativeEndpoint: { nativeWireConnectorId: 4 } },
            { color: 'red', nativeEndpoint: { nativeWireConnectorId: 3 } },
          ],
        },
      ],
      synthetic: false,
    });
    expect(
      createCanonicalCombinatorProfile(
        { ...standard, key: 'entity:my-arithmetic-combinator', name: 'my-arithmetic-combinator' },
        database,
      ),
    ).toBeUndefined();
    expect(
      createCanonicalCombinatorProfile({ ...standard, type: 'modded-combinator' }, database),
    ).toBeUndefined();
  });

  test.each([
    [
      { key: 'entity:wrong-name', name: 'right-name', type: 'container' },
      '$.prototype.key',
      'EPV1002',
    ],
    [
      { key: 'entity:bad name', name: 'bad name', type: 'container' },
      '$.prototype.name',
      'EPV1002',
    ],
    [{ key: 'entity:missing-type', name: 'missing-type' }, '$.prototype.type', 'EPV1000'],
    [
      { key: 'entity:bad/name', name: 'bad/name', type: 'container' },
      '$.prototype.name',
      'EPV1002',
    ],
  ] as const)(
    'rejects non-exportable or incomplete records with a precise diagnostic',
    (value, path, code) => {
      expect(() => normalizeBlueprintEntityPrototype(value)).toThrowError(
        expect.objectContaining({ name: 'EntityProvisioningError', code, path }),
      );
    },
  );

  test('rejects non-Entity normalized records at their canonical key', () => {
    expect(() =>
      normalizeBlueprintEntityPrototype({
        key: 'item:iron-plate',
        name: 'iron-plate',
        type: 'item',
      }),
    ).toThrowError(expect.objectContaining({ code: 'EPV1001', path: '$.prototype.key' }));
    expect(() => normalizeBlueprintEntityPrototype(null)).toThrowError(EntityProvisioningError);
  });

  test('rejects unsupported normalized connector topology values', () => {
    expect(() =>
      normalizeBlueprintEntityPrototype({
        ...assemblingMachine,
        circuitConnectorTopology: 'two-connectors',
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'EPV1000', path: '$.prototype.circuitConnectorTopology' }),
    );
  });

  test('rejects duplicate Entity records instead of producing ambiguous profiles', () => {
    expect(() =>
      createEntityFallbackProfileSet([assemblingMachine, assemblingMachine], database),
    ).toThrowError(expect.objectContaining({ code: 'EPV1002', path: '$.entities[1].key' }));
  });

  test('does not create a fallback profile without explicit eligibility evidence', () => {
    expect(() =>
      createEntityFallbackProfile({ ...assemblingMachine, blueprintEligible: false }, database),
    ).toThrowError(
      expect.objectContaining({ code: 'EPV1001', path: '$.prototype.blueprintEligible' }),
    );
    expect(() =>
      createEntityFallbackProfile({ ...assemblingMachine, blueprintEligible: undefined }, database),
    ).toThrowError(
      expect.objectContaining({ code: 'EPV1001', path: '$.prototype.blueprintEligible' }),
    );
  });

  test('rejects an accessor at the normalized provider type seam without invoking it', () => {
    let called = false;
    const prototype = { ...assemblingMachine } as Record<string, unknown>;
    Object.defineProperty(prototype, 'type', {
      enumerable: true,
      get: () => {
        called = true;
        return 'assembling-machine';
      },
    });

    expect(() => normalizeBlueprintEntityPrototype(prototype)).toThrowError(
      expect.objectContaining({ code: 'EPV1000', path: '$.prototype.type' }),
    );
    expect(called).toBe(false);
  });
});
