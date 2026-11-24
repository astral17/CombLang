import { readFile } from 'node:fs/promises';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { generatePrototypeAsset, loadPrototypeAsset } from './generated-asset.js';

const dumpSource = JSON.stringify({
  item: {
    plate: { type: 'item', name: 'plate', stack_size: 100 },
  },
  fluid: {
    water: { type: 'fluid', name: 'water' },
  },
  recipe: {
    plate: {
      type: 'recipe',
      name: 'plate',
      ingredients: [],
      results: [{ type: 'item', name: 'plate', amount: 1 }],
    },
  },
  'recipe-category': {
    crafting: { type: 'recipe-category', name: 'crafting' },
  },
  quality: {
    normal: { type: 'quality', name: 'normal', level: 0 },
  },
  'virtual-signal': {
    'signal-A': { type: 'virtual-signal', name: 'signal-A' },
  },
  lab: {
    lab: {
      type: 'lab',
      name: 'lab',
      circuit_connector: { points: { wire: { red: [1, 2], green: [3, 4] } } },
    },
  },
  lamp: {
    'small-lamp': {
      type: 'lamp',
      name: 'small-lamp',
      circuit_connector: { points: { wire: { red: [1, 2], green: [3, 4] } } },
    },
    'custom-status-lamp': {
      type: 'lamp',
      name: 'custom-status-lamp',
      circuit_connector: { points: { wire: { red: [1, 2], green: [3, 4] } } },
    },
    'unwired-lamp': {
      type: 'lamp',
      name: 'unwired-lamp',
      draw_circuit_wires: true,
      sprites: { connector_main: { filename: 'connector.png' } },
    },
  },
});

const metadataSource = JSON.stringify({
  factorioVersion: '2.1.17',
  expansions: ['space-age'],
  mods: [
    { name: 'base', version: '2.1.17' },
    { name: 'space-age', version: '2.1.17' },
  ],
  startupSettings: [],
});

async function asset() {
  return generatePrototypeAsset(dumpSource, metadataSource);
}

afterEach(() => vi.unstubAllGlobals());

describe('generated prototype assets', () => {
  test.each([
    ['crypto object without subtle', {} as Crypto],
    ['crypto absent', undefined],
  ] as const)('generates and validates original inputs with %s', async (_label, cryptoValue) => {
    vi.stubGlobal('crypto', cryptoValue);
    const generated = await asset();
    const loaded = await loadPrototypeAsset(generated.databaseJson, generated.manifestJson, {
      rawDumpSource: dumpSource,
      metadataSource,
    });

    expect(loaded.manifest).toEqual(generated.manifest);
    await expect(
      loadPrototypeAsset(generated.databaseJson, generated.manifestJson, {
        rawDumpSource: `${dumpSource} `,
        metadataSource,
      }),
    ).rejects.toMatchObject({ code: 'PA1004', path: 'input.rawDumpSha256' });
    await expect(
      loadPrototypeAsset(generated.databaseJson, generated.manifestJson, {
        rawDumpSource: dumpSource,
        metadataSource: `${metadataSource} `,
      }),
    ).rejects.toMatchObject({ code: 'PA1004', path: 'input.metadataSha256' });
  });

  test('regeneration is byte-identical and loading does not require raw input', async () => {
    const first = await asset();
    const second = await asset();

    expect(second.databaseJson).toBe(first.databaseJson);
    expect(second.manifestJson).toBe(first.manifestJson);
    const loaded = await loadPrototypeAsset(first.databaseJson, first.manifestJson);
    expect(loaded.prototypes.identity).toBe(first.manifest.databaseIdentity);
    expect(loaded.prototypes.item.plate).toMatchObject({ name: 'plate', stackSize: 100 });
    expect(loaded.prototypes.entity.lab?.circuitConnectorTopology).toBe('single-shared');
    expect(loaded.prototypes.entity['small-lamp']?.circuitConnectorTopology).toBe('single-shared');
    expect(loaded.prototypes.entity['custom-status-lamp']?.circuitConnectorTopology).toBe(
      'single-shared',
    );
    expect(loaded.prototypes.entity['unwired-lamp']).not.toHaveProperty('circuitConnectorTopology');
  });

  test('bundled Space Age 2.1.24 retains normalized reach facts for standard combinators', async () => {
    const [databaseSource, manifestSource] = await Promise.all([
      readFile(new URL('../generated/space-age-2.1.24.json', import.meta.url), 'utf8'),
      readFile(
        new URL('../generated/space-age-2.1.24.json.manifest.json', import.meta.url),
        'utf8',
      ),
    ]);
    const loaded = await loadPrototypeAsset(databaseSource, manifestSource);

    expect(loaded.database.environment).toMatchObject({ factorioVersion: '2.1.24' });
    for (const name of [
      'constant-combinator',
      'arithmetic-combinator',
      'decider-combinator',
      'selector-combinator',
    ]) {
      expect(loaded.prototypes.entity[name]?.circuitWireMaxDistance, name).toBe(9);
    }
  });

  test.each([
    ['raw dump', { rawDumpSource: `${dumpSource} `, metadataSource }],
    ['metadata', { rawDumpSource: dumpSource, metadataSource: `${metadataSource} ` }],
  ] as const)('rejects stale %s input hashes', async (_label, inputs) => {
    const generated = await asset();

    await expect(
      loadPrototypeAsset(generated.databaseJson, generated.manifestJson, inputs),
    ).rejects.toMatchObject({ code: 'PA1004' });
  });

  test('rejects stale output bytes', async () => {
    const generated = await asset();

    await expect(
      loadPrototypeAsset(`${generated.databaseJson}\n`, generated.manifestJson),
    ).rejects.toMatchObject({ code: 'PA1003' });
  });

  test('rejects malformed metadata before writing an asset', async () => {
    await expect(generatePrototypeAsset(dumpSource, '{')).rejects.toMatchObject({
      code: 'PI1003',
    });
  });

  test('rejects a manifest identity that does not match the database', async () => {
    const generated = await asset();
    const manifest = JSON.parse(generated.manifestJson) as {
      databaseIdentity: string;
    };
    manifest.databaseIdentity = `comblang-prototypes-v1-sha256:${'0'.repeat(64)}`;

    await expect(
      loadPrototypeAsset(generated.databaseJson, JSON.stringify(manifest)),
    ).rejects.toMatchObject({ code: 'PA1005' });
  });

  test.each([
    ['top-level', { unexpected: true }, '<manifest>.unexpected'],
    ['input', { input: { unexpected: true } }, 'input.unexpected'],
  ] as const)('rejects unknown %s manifest fields', async (_label, extra, path) => {
    const generated = await asset();
    const manifest = JSON.parse(generated.manifestJson) as Record<string, unknown>;
    const changed =
      'input' in extra
        ? { ...manifest, input: { ...(manifest.input as object), ...extra.input } }
        : { ...manifest, ...extra };

    await expect(
      loadPrototypeAsset(generated.databaseJson, JSON.stringify(changed)),
    ).rejects.toMatchObject({ code: 'PA1001', path });
  });
});
