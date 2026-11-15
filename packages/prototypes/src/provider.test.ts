import { describe, expect, test, vi } from 'vitest';

import builtinPrototypeDatabase from '../generated/space-age-2.1.24.json';
import { syntheticPrototypeDatabase } from './fixtures.js';
import { loadPrototypeDatabase } from './provider.js';
import type { RecipePrototype } from './schema.js';
import {
  buildPrototypeIndexes,
  PrototypeValidationError,
  parsePrototypeDatabaseJson,
  validatePrototypeDatabase,
} from './validation.js';

type MutableDatabase = {
  schemaVersion: number;
  environment: {
    expansions: string[];
    mods: { name: string; version: string }[];
    generatorVersion: string;
    startupSettingsIdentity?: string;
    generatedAt?: string;
  };
  capabilities: Record<string, boolean>;
  items: { key: string; name: string; stackSize: number }[];
  fluids: { key: string; name: string }[];
  recipes: Record<string, unknown>[];
  entities: Record<string, unknown>[];
  qualities: Record<string, unknown>[];
  recipeCategories: Record<string, unknown>[];
  virtualSignals: Record<string, unknown>[];
  spaceLocations?: Record<string, unknown>[];
  asteroidChunks?: Record<string, unknown>[];
  indexes: { recipesByProduct: Record<string, string[]> };
};

function mutableFixture(): MutableDatabase {
  return syntheticPrototypeDatabase() as MutableDatabase;
}

describe('PrototypeDatabase v1', () => {
  test('bundled provider carries reviewed connector facts and leaves deferred families unknown', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const supported = [
      'accumulator',
      'agricultural-tower',
      'artillery-turret',
      'cargo-landing-pad',
      'lab',
      'small-lamp',
      'land-mine',
      'linked-chest',
      'programmable-speaker',
      'radar',
      'nuclear-reactor',
      'roboport',
      'space-platform-hub',
      'stone-wall',
      'assembling-machine-3',
      'asteroid-collector',
      'boiler',
      'display-panel',
      'electric-furnace',
      'inserter',
      'electric-mining-drill',
      'offshore-pump',
      'pipe-to-ground',
      'pump',
      'rocket-silo',
      'splitter',
      'storage-tank',
      'train-stop',
      'iron-chest',
      'infinity-chest',
      'passive-provider-chest',
      'express-transport-belt',
      'express-loader',
      'heat-pipe',
      'gun-turret',
      'railgun-turret',
      'flamethrower-turret',
      'proxy-container',
      'power-switch',
      'small-electric-pole',
      'big-electric-pole',
      'medium-electric-pole',
      'substation',
    ];
    for (const name of supported) {
      expect(prototypes.getEntity(name)?.circuitConnectorTopology, name).toBe('single-shared');
    }

    for (const name of [
      'pipe',
      'infinity-pipe',
      'rail-signal',
      'rail-chain-signal',
      'loader-1x1',
      'cargo-pod-container',
    ]) {
      expect(prototypes.getEntity(name), name).not.toHaveProperty('circuitConnectorTopology');
    }
  });

  test('canonicalizes identity and collections without locale-sensitive collation', async () => {
    const raw = mutableFixture();
    const names = ['z', 'a_b', 'a0', 'a-b', 'a', 'A'];
    raw.items = names
      .map((name) => ({ key: `item:${name}`, name, stackSize: 1 }))
      .concat(raw.items);
    const reversed = structuredClone(raw);
    reversed.items.reverse();
    reversed.environment.mods.reverse();
    const collation = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(() => {
      throw new Error('Canonical data must not depend on locale collation.');
    });
    try {
      const first = await loadPrototypeDatabase(raw);
      const second = await loadPrototypeDatabase(reversed);
      expect(first.prototypes.identity).toBe(second.prototypes.identity);
      const expected = ['A', 'a', 'a-b', 'a0', 'a_b', 'z'];
      expect(
        first.database.items.filter(({ name }) => names.includes(name)).map(({ name }) => name),
      ).toEqual(expected);
      expect(Object.keys(first.prototypes.item).filter((name) => names.includes(name))).toEqual(
        expected,
      );
      expect((await loadPrototypeDatabase(mutableFixture())).prototypes.identity).toBe(
        'comblang-prototypes-v1-sha256:5244960cc6e8a99f94612f88d7759fd1ed83e23002be5ae7f423c6c3674fb74f',
      );
    } finally {
      collation.mockRestore();
    }
  });

  test('exposes immutable space-location and asteroid-chunk tables with name-or-key lookup', async () => {
    const raw = mutableFixture();
    raw.capabilities.spaceLocations = true;
    raw.capabilities.asteroidChunks = true;
    raw.spaceLocations = [
      { key: 'space-location:z-mod-orbit', name: 'z-mod-orbit' },
      { key: 'space-location:a-mod-world', name: 'a-mod-world' },
    ];
    raw.asteroidChunks = [
      { key: 'asteroid-chunk:z-mod-chunk', name: 'z-mod-chunk' },
      { key: 'asteroid-chunk:a-mod-chunk', name: 'a-mod-chunk' },
    ];

    const { database, prototypes } = await loadPrototypeDatabase(raw);
    expect(database.spaceLocations.map(({ name }) => name)).toEqual(['a-mod-world', 'z-mod-orbit']);
    expect(database.asteroidChunks.map(({ name }) => name)).toEqual(['a-mod-chunk', 'z-mod-chunk']);
    expect(Object.keys(prototypes.space_location)).toEqual(['a-mod-world', 'z-mod-orbit']);
    expect(Object.keys(prototypes.asteroid_chunk)).toEqual(['a-mod-chunk', 'z-mod-chunk']);
    expect(prototypes.getSpaceLocation('a-mod-world')).toBe(
      prototypes.space_location['a-mod-world'],
    );
    expect(prototypes.getSpaceLocation('space-location:z-mod-orbit')).toBe(
      prototypes.space_location['z-mod-orbit'],
    );
    expect(prototypes.getAsteroidChunk('a-mod-chunk')).toBe(
      prototypes.asteroid_chunk['a-mod-chunk'],
    );
    expect(prototypes.getAsteroidChunk('asteroid-chunk:z-mod-chunk')).toBe(
      prototypes.asteroid_chunk['z-mod-chunk'],
    );
    expect(prototypes.collections.all['space-location:a-mod-world']).toBe(
      prototypes.space_location['a-mod-world'],
    );
    expect(Object.isFrozen(prototypes.space_location)).toBe(true);
    expect(Object.isFrozen(prototypes.space_location['a-mod-world'])).toBe(true);
    expect(Object.isFrozen(database.spaceLocations)).toBe(true);
  });

  test('preserves unavailable versus captured-empty prototype namespaces for old normalized input', async () => {
    const old = mutableFixture();
    delete old.capabilities.spaceLocations;
    delete old.capabilities.asteroidChunks;
    delete old.spaceLocations;
    delete old.asteroidChunks;
    const legacyIdentity = (await loadPrototypeDatabase(old)).prototypes.identity;
    const unavailable = (await loadPrototypeDatabase(old)).prototypes;

    expect(unavailable.capabilities.spaceLocations).toBe(false);
    expect(unavailable.capabilities.asteroidChunks).toBe(false);
    expect(unavailable.space_location).toEqual({});
    expect(unavailable.asteroid_chunk).toEqual({});
    expect(() => unavailable.getSpaceLocation('nauvis')).toThrow(
      'Prototype database does not provide spaceLocations data.',
    );
    expect(() => unavailable.getAsteroidChunk('metallic-asteroid-chunk')).toThrow(
      'Prototype database does not provide asteroidChunks data.',
    );

    const capturedEmpty = mutableFixture();
    capturedEmpty.capabilities.spaceLocations = true;
    capturedEmpty.capabilities.asteroidChunks = true;
    capturedEmpty.spaceLocations = [];
    capturedEmpty.asteroidChunks = [];
    const empty = (await loadPrototypeDatabase(capturedEmpty)).prototypes;
    expect(empty.capabilities.spaceLocations).toBe(true);
    expect(empty.capabilities.asteroidChunks).toBe(true);
    expect(empty.getSpaceLocation('nauvis')).toBeUndefined();
    expect(empty.getAsteroidChunk('metallic-asteroid-chunk')).toBeUndefined();
    expect(empty.identity).not.toBe(legacyIdentity);
  });

  test('rejects contradictory, malformed, and duplicate optional prototype collections', () => {
    const missingCollection = mutableFixture();
    delete missingCollection.spaceLocations;
    missingCollection.capabilities.spaceLocations = true;
    expect(() => validatePrototypeDatabase(missingCollection)).toThrowError(
      expect.objectContaining({ code: 'PT1004', path: 'capabilities.spaceLocations' }),
    );

    const unavailableWithRecords = mutableFixture();
    unavailableWithRecords.capabilities.spaceLocations = false;
    unavailableWithRecords.spaceLocations = [{ key: 'space-location:partial', name: 'partial' }];
    expect(() => validatePrototypeDatabase(unavailableWithRecords)).toThrowError(
      expect.objectContaining({ code: 'PT1004', path: 'capabilities.spaceLocations' }),
    );

    const malformed = mutableFixture();
    malformed.capabilities.asteroidChunks = true;
    (malformed as unknown as { asteroidChunks: unknown }).asteroidChunks = {};
    expect(() => validatePrototypeDatabase(malformed)).toThrowError(
      expect.objectContaining({ code: 'PT1001', path: 'asteroidChunks' }),
    );

    const duplicate = mutableFixture();
    duplicate.capabilities.spaceLocations = true;
    duplicate.spaceLocations = [
      { key: 'space-location:overlap', name: 'overlap' },
      { key: 'space-location:overlap', name: 'overlap' },
    ];
    expect(() => validatePrototypeDatabase(duplicate)).toThrowError(
      expect.objectContaining({ code: 'PT1003', path: 'spaceLocations' }),
    );
  });

  test('keeps empty-output recipes out of product indexes without dropping the recipe', async () => {
    const raw = mutableFixture();
    raw.recipes.push({
      key: 'recipe:disposal',
      name: 'disposal',
      categories: ['crafting'],
      energy: 1,
      ingredients: [{ prototype: 'item:iron-plate', amount: 1 }],
      products: [],
    });
    const { database, prototypes } = await loadPrototypeDatabase(JSON.parse(JSON.stringify(raw)));
    expect(prototypes.recipe.disposal?.products).toEqual([]);
    expect(Object.values(database.indexes.recipesByProduct).flat()).not.toContain(
      'recipe:disposal',
    );
    expect(prototypes.isBasicCraftingCompatible('assembling-machine-3', 'disposal')).toBe(true);
    raw.recipes.at(-1)!.mainProduct = 'item:iron-plate';
    expect(() => validatePrototypeDatabase(raw)).toThrowError(
      expect.objectContaining({ code: 'PT1004' }),
    );
  });

  test('does not turn missing crafting facts into a negative compatibility result', async () => {
    const raw = mutableFixture();
    delete raw.entities[0]!.crafting;
    const { prototypes } = await loadPrototypeDatabase(raw);
    expect(() =>
      prototypes.isBasicCraftingCompatible('assembling-machine-3', 'iron-gear-wheel'),
    ).toThrow('does not provide crafting data');
    expect(() => prototypes.isBasicCraftingCompatible('missing', 'iron-gear-wheel')).toThrow(
      'Unknown entity prototype',
    );
    expect(() => prototypes.isBasicCraftingCompatible('chemical-plant', 'missing')).toThrow(
      'Unknown recipe prototype',
    );
    raw.entities[0]!.crafting = { categories: [], supportsFluids: false };
    expect(
      (await loadPrototypeDatabase(raw)).prototypes.isBasicCraftingCompatible(
        'assembling-machine-3',
        'iron-gear-wheel',
      ),
    ).toBe(false);
    raw.capabilities.recipes = false;
    expect(() => validatePrototypeDatabase(raw)).not.toThrow();
    const unavailable = (await loadPrototypeDatabase(raw)).prototypes;
    expect(() => unavailable.isBasicCraftingCompatible('chemical-plant', 'water-cycle')).toThrow(
      'does not provide recipes data',
    );
  });

  test('normalizes, freezes, indexes, and queries a synthetic environment', async () => {
    const raw = mutableFixture();
    raw.environment.expansions.reverse();
    raw.environment.mods.reverse();
    raw.items.reverse();
    const loaded = await loadPrototypeDatabase(raw);
    const { database, prototypes } = loaded;

    expect(Object.isFrozen(database)).toBe(true);
    expect(Object.isFrozen(database.items)).toBe(true);
    expect(Object.isFrozen(database.items[0])).toBe(true);
    expect(database.items.map(({ key }) => key)).toEqual([
      'item:copper-plate',
      'item:iron-gear-wheel',
      'item:iron-plate',
    ]);
    expect(prototypes.identity).toMatch(/^comblang-prototypes-v1-sha256:[0-9a-f]{64}$/);
    expect(prototypes.item['iron-plate']).toBe(prototypes.getItem('iron-plate'));
    expect(prototypes.recipe_category.crafting?.key).toBe('recipe-category:crafting');
    expect(prototypes.virtual_signal['signal-A']?.key).toBe('virtual:signal-A');
    expect(prototypes.item.missing).toBeUndefined();
    expect(Object.getPrototypeOf(prototypes.item)).toBeNull();
    expect(Object.isFrozen(prototypes.item)).toBe(true);
    expect(prototypes.collections.all['virtual:signal-A']).toBe(
      prototypes.virtual_signal['signal-A'],
    );
    expect(
      prototypes.collections.entitiesByType['assembling-machine']?.map(({ name }) => name),
    ).toEqual(['assembling-machine-3', 'chemical-plant']);
    expect(
      prototypes.collections.craftingMachinesByCategory.crafting?.map(({ name }) => name),
    ).toEqual(['assembling-machine-3']);
    expect(
      prototypes.collections.recipesByProduct['item:iron-gear-wheel']?.map(({ name }) => name),
    ).toEqual(['iron-gear-wheel', 'modded-gear-wheel']);
    expect(prototypes.getItem('iron-plate')).toBe(prototypes.getItem('item:iron-plate'));
    expect(prototypes.stackSize('iron-plate')).toBe(100);
    expect(prototypes.recipesProducing('item:iron-gear-wheel').map(({ name }) => name)).toEqual([
      'iron-gear-wheel',
      'modded-gear-wheel',
    ]);
    expect(prototypes.isBasicCraftingCompatible('assembling-machine-3', 'iron-gear-wheel')).toBe(
      true,
    );
    expect(prototypes.isBasicCraftingCompatible('assembling-machine-3', 'water-cycle')).toBe(false);
    expect(prototypes.isBasicCraftingCompatible('chemical-plant', 'water-cycle')).toBe(true);
    expect(prototypes.isBasicCraftingCompatible('chemical-plant', 'iron-gear-wheel')).toBe(true);
    expect(prototypes.getRecipe('water-cycle')?.products[0]?.temperature).toBe(25);
    expect(prototypes.entityCircuitCapabilities('assembling-machine-3').setRecipe).toBe(true);

    raw.items[0]!.stackSize = 1;
    expect(prototypes.stackSize('iron-plate')).toBe(100);
  });

  test('rejects unsupported schemas, duplicate keys, bad references, and stale indexes', () => {
    const unsupported = mutableFixture();
    unsupported.schemaVersion = 2;
    expect(() => validatePrototypeDatabase(unsupported)).toThrowError(
      expect.objectContaining({ code: 'PT1000', path: 'schemaVersion' }),
    );

    const duplicate = mutableFixture();
    duplicate.items.push(structuredClone(duplicate.items[0]!));
    expect(() => validatePrototypeDatabase(duplicate)).toThrowError(
      expect.objectContaining({ code: 'PT1003', path: 'items' }),
    );

    const badReference = mutableFixture();
    const recipe = badReference.recipes[0] as { ingredients: { prototype: string }[] };
    recipe.ingredients[0]!.prototype = 'item:missing';
    expect(() => validatePrototypeDatabase(badReference)).toThrowError(
      expect.objectContaining({ code: 'PT1004' }),
    );

    const badCategory = mutableFixture();
    badCategory.recipeCategories = badCategory.recipeCategories.filter(
      ({ name }) => name !== 'chemistry',
    );
    expect(() => validatePrototypeDatabase(badCategory)).toThrowError(
      expect.objectContaining({ code: 'PT1004', path: 'recipes.iron-gear-wheel.categories[0]' }),
    );

    const staleIndex = mutableFixture();
    staleIndex.indexes.recipesByProduct['item:iron-gear-wheel'] = ['recipe:iron-gear-wheel'];
    expect(() => validatePrototypeDatabase(staleIndex)).toThrowError(
      expect.objectContaining({ code: 'PT1005', path: 'indexes.recipesByProduct' }),
    );
  });

  test('retains the resolved effective modded recipe rather than a vanilla assumption', async () => {
    const raw = mutableFixture();
    const effective = raw.recipes.find(({ name }) => name === 'iron-gear-wheel') as {
      ingredients: { prototype: string; amount: number }[];
    };
    effective.ingredients = [{ prototype: 'item:copper-plate', amount: 3 }];
    const loaded = await loadPrototypeDatabase(raw);

    expect(loaded.prototypes.getRecipe('iron-gear-wheel')?.ingredients).toEqual([
      { prototype: 'item:copper-plate', amount: 3 },
    ]);
  });

  test('changes identity with content, mods, or startup settings but not provenance/order', async () => {
    const original = mutableFixture();
    const reordered = mutableFixture();
    reordered.environment.generatedAt = '2099-01-01T00:00:00.000Z';
    reordered.environment.expansions.reverse();
    reordered.environment.mods.reverse();
    reordered.items.reverse();
    reordered.recipes.reverse();
    reordered.recipeCategories.reverse();
    reordered.virtualSignals.reverse();
    for (const recipes of Object.values(reordered.indexes.recipesByProduct)) recipes.reverse();

    const contentChanged = mutableFixture();
    contentChanged.items.find(({ name }) => name === 'iron-plate')!.stackSize = 200;
    const modsChanged = mutableFixture();
    modsChanged.environment.mods.push({ name: 'example-mod', version: '1.0.0' });
    const settingsChanged = mutableFixture();
    settingsChanged.environment.startupSettingsIdentity = 'different-settings';

    const [base, same, content, mods, settings] = await Promise.all(
      [original, reordered, contentChanged, modsChanged, settingsChanged].map(
        async (value) => (await loadPrototypeDatabase(value)).prototypes.identity,
      ),
    );
    expect(same).toBe(base);
    expect(new Set([base, content, mods, settings]).size).toBe(4);
  });

  test('preserves an older generator label and includes it in content identity', async () => {
    const older = mutableFixture();
    const olderJson = JSON.stringify(older);
    const loadedOlder = await loadPrototypeDatabase(JSON.parse(olderJson));
    const newer = mutableFixture();
    newer.environment.generatorVersion = 'comblang-factorio-data-dump-v1.8';
    const loadedNewer = await loadPrototypeDatabase(newer);

    expect(loadedOlder.database.environment.generatorVersion).toBe('fixture-v1');
    expect(JSON.stringify(older)).toBe(olderJson);
    expect(loadedOlder.prototypes.identity).not.toBe(loadedNewer.prototypes.identity);
  });

  test('validates the optional Entity blueprint eligibility fact strictly', () => {
    const legacy = mutableFixture();
    delete legacy.entities[0]!.blueprintEligible;
    expect(validatePrototypeDatabase(legacy).entities[0]).not.toHaveProperty('blueprintEligible');

    const invalid = mutableFixture();
    invalid.entities[0]!.blueprintEligible = 'yes';
    expect(() => validatePrototypeDatabase(invalid)).toThrowError(
      expect.objectContaining({ code: 'PT1001', path: 'entities[0].blueprintEligible' }),
    );
  });

  test('validates shared connector topology as an optional semantic Entity fact', async () => {
    const legacy = mutableFixture();
    delete legacy.entities[0]!.circuitConnectorTopology;
    const entityName = String(legacy.entities[0]!.name);
    const loadedLegacy = await loadPrototypeDatabase(legacy);
    expect(loadedLegacy.prototypes.entity[entityName]).not.toHaveProperty(
      'circuitConnectorTopology',
    );

    const withTopology = mutableFixture();
    withTopology.entities[0]!.circuitConnectorTopology = 'single-shared';
    const topologyEntityName = String(withTopology.entities[0]!.name);
    const loadedWithTopology = await loadPrototypeDatabase(withTopology);
    expect(loadedWithTopology.prototypes.entity[topologyEntityName]?.circuitConnectorTopology).toBe(
      'single-shared',
    );
    expect(Object.isFrozen(loadedWithTopology.prototypes.entity[topologyEntityName])).toBe(true);
    expect(loadedWithTopology.prototypes.identity).not.toBe(loadedLegacy.prototypes.identity);
    expect(
      JSON.parse(JSON.stringify(loadedWithTopology.database)).entities[0].circuitConnectorTopology,
    ).toBe('single-shared');

    for (const value of [null, true, 'unknown', 'multiple'] as const) {
      const invalid = mutableFixture();
      invalid.entities[0]!.circuitConnectorTopology = value;
      expect(() => validatePrototypeDatabase(invalid)).toThrowError(
        expect.objectContaining({
          code: 'PT1001',
          path: 'entities[0].circuitConnectorTopology',
        }),
      );
    }
  });

  test('builds deterministic multi-recipe product indexes without duplicate rows', () => {
    const database = validatePrototypeDatabase(mutableFixture());
    const duplicateProductRecipe: RecipePrototype = Object.freeze({
      ...database.recipes[0]!,
      products: Object.freeze([...database.recipes[0]!.products, ...database.recipes[0]!.products]),
    });
    const indexes = buildPrototypeIndexes([
      duplicateProductRecipe,
      database.recipes[1]!,
    ] as readonly RecipePrototype[]);

    expect(indexes.recipesByProduct['item:iron-gear-wheel']).toEqual([
      'recipe:iron-gear-wheel',
      'recipe:modded-gear-wheel',
    ]);
  });

  test('distinguishes missing capability data from an unknown prototype', async () => {
    const raw = mutableFixture();
    raw.capabilities.recipes = false;
    const provider = (await loadPrototypeDatabase(raw)).prototypes;

    expect(() => provider.getRecipe('missing')).toThrow(
      'Prototype database does not provide recipes data.',
    );
    expect(provider.recipe['iron-gear-wheel']).toBeUndefined();
    expect(provider.collections.recipesByProduct['item:iron-gear-wheel']).toBeUndefined();
    expect(() => provider.stackSize('missing')).toThrow('Unknown item prototype: missing.');
    expect(() => provider.getItem('missing')).not.toThrow();
    expect(provider.getItem('missing')).toBeUndefined();

    const partialItems = mutableFixture();
    partialItems.capabilities.itemStackSizes = false;
    delete (partialItems.items[0] as { stackSize?: number }).stackSize;
    const partialProvider = (await loadPrototypeDatabase(partialItems)).prototypes;
    expect(() => partialProvider.stackSize('copper-plate')).toThrow(
      'Prototype database does not provide itemStackSizes data.',
    );

    const inconsistentCoverage = mutableFixture();
    delete (inconsistentCoverage.items[0] as { stackSize?: number }).stackSize;
    expect(() => validatePrototypeDatabase(inconsistentCoverage)).toThrowError(
      expect.objectContaining({ code: 'PT1004', path: 'items' }),
    );
  });

  test('exposes validation failures as structured errors', () => {
    try {
      validatePrototypeDatabase({ schemaVersion: 1 });
      expect.fail('Expected invalid database to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(PrototypeValidationError);
      expect(error).toMatchObject({ code: 'PT1001', path: 'recipes' });
    }
    expect(() => parsePrototypeDatabaseJson('{')).toThrowError(
      expect.objectContaining({ code: 'PT1006', path: '<json>' }),
    );
  });
});
