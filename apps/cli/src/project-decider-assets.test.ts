import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { parseLosslessJson, stringifyLosslessJson } from '@comblang/blueprint/document';
import { SparseBus, signal } from '@comblang/factorio';
import { sha256Utf8Hex, type NetworkId } from '@comblang/shared';
import {
  createNativeDeciderAssetCircuit,
  createSimulationFromNativeCircuitIr,
} from '@comblang/runtime';
import type { NativeCircuitIr } from '@comblang/compiler';
import { afterEach, describe, expect, test } from 'vitest';

import { loadProjectDeciderAsset } from './project-decider-assets.js';
import { parseProjectProfile } from './project-profile.js';

const red = 'network:asset-red' as NetworkId;
const green = 'network:asset-green' as NetworkId;
const output = 'network:asset-output' as NetworkId;
const directories: string[] = [];
const nativeJson =
  '{"decider_conditions":{"conditions":[{"first_signal":{"type":"virtual","name":"signal-A"},"constant":0.0,"comparator":">"}],"outputs":[{"signal":{"type":"virtual","name":"signal-result"},"copy_count_from_input":false,"constant":2e0}],"else_outputs":[{"signal":{"type":"virtual","name":"signal-fallback"},"copy_count_from_input":false,"constant":3.00}]}}';
const profile = {
  schemaVersion: 1,
  source: 'source/main.factorio.ts',
  prototypes: { path: 'data/profile.json' },
};
const provenance = { instancePath: [], expansionStack: [] };

function hostContext() {
  const circuit: NativeCircuitIr = {
    format: 'comblang-ncir',
    networks: [
      { id: red, name: 'asset-red', color: 'red', fixedColor: 'red', provenance },
      { id: green, name: 'asset-green', color: 'green', fixedColor: 'green', provenance },
      { id: output, name: 'asset-output', color: 'red', fixedColor: 'red', provenance },
    ],
    entities: [],
    producers: [],
  };
  return { circuit, networks: { red, green, output }, projectionOptions: {} };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function projectWithAsset(
  overrides: Record<string, unknown> = {},
  content = nativeJson,
): Promise<{ readonly projectPath: string; readonly assetPath: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-decider-asset-'));
  directories.push(directory);
  const assetPath = join(directory, 'assets', 'decider.json');
  await mkdir(dirname(assetPath), { recursive: true });
  await writeFile(assetPath, content, 'utf8');
  const projectPath = join(directory, 'comblang.json');
  await writeFile(
    projectPath,
    JSON.stringify({
      ...profile,
      dataAssets: [
        {
          id: 'starter-decider',
          kind: 'native-decider-control-behavior',
          version: 1,
          path: 'assets/decider.json',
          byteLength: Buffer.byteLength(content, 'utf8'),
          sha256: sha256Utf8Hex(content),
          ...overrides,
        },
      ],
    }),
    'utf8',
  );
  return { projectPath, assetPath };
}

function outputsFromAsset(document: ReturnType<typeof parseLosslessJson>) {
  const built = createNativeDeciderAssetCircuit({ id: 'starter-decider', document }, hostContext());
  const simulation = createSimulationFromNativeCircuitIr(built.ir, [
    { network: red, values: new SparseBus([[signal('virtual', 'signal-A'), 5]]) },
  ]);
  const values = simulation.step().read(output).toJSON();
  const entity = built.projection.fcir.entities.find(
    ({ native }) => native.name === 'decider-combinator',
  );
  return {
    values,
    rows: entity?.native.control_behavior,
  };
}

describe('CLI project Decider assets', () => {
  test('keeps manifest v1 compatible when no asset list is present', () => {
    expect(parseProjectProfile(JSON.stringify(profile), 'project.json')).toMatchObject(profile);
  });

  test.each([
    { id: '../escape' },
    { kind: 'native-arbitrary-code' },
    { version: 2 },
    { path: '../outside.json' },
    { path: 'C:/outside.json' },
    { byteLength: 0 },
    { byteLength: 64 * 1024 * 1024 + 1 },
    { sha256: 'not-a-sha256' },
  ])('rejects invalid asset metadata %j', (overrides) => {
    const content = JSON.stringify({
      ...profile,
      dataAssets: [
        {
          id: 'starter-decider',
          kind: 'native-decider-control-behavior',
          version: 1,
          path: 'assets/decider.json',
          byteLength: Buffer.byteLength(nativeJson, 'utf8'),
          sha256: sha256Utf8Hex(nativeJson),
          ...overrides,
        },
      ],
    });
    expect(() => parseProjectProfile(content, 'project.json')).toThrowError(
      expect.objectContaining({ code: 'CLI1005' }),
    );
  });

  test('loads by manifest ID, preserving lossless numeric lexemes and field presence', async () => {
    const { projectPath } = await projectWithAsset();
    const asset = await loadProjectDeciderAsset(projectPath, 'starter-decider');
    expect(stringifyLosslessJson(asset.document)).toBe(nativeJson);
    expect(asset.document).toBeInstanceOf(Object);
    expect(asset.entry).toMatchObject({
      id: 'starter-decider',
      kind: 'native-decider-control-behavior',
      version: 1,
    });
    expect(asset.filePath).toBe(join(dirname(projectPath), 'assets', 'decider.json'));
  });

  test('rejects missing assets, byte-length mismatch and digest mismatch', async () => {
    const { projectPath } = await projectWithAsset();
    await expect(loadProjectDeciderAsset(projectPath, 'missing')).rejects.toMatchObject({
      code: 'CLI1005',
    });

    for (const difference of [-1, 1]) {
      const wrongLength = await projectWithAsset({
        byteLength: Buffer.byteLength(nativeJson) + difference,
      });
      await expect(
        loadProjectDeciderAsset(wrongLength.projectPath, 'starter-decider'),
      ).rejects.toThrow(/byte length/i);
    }

    const wrongHash = await projectWithAsset({ sha256: '0'.repeat(64) });
    await expect(loadProjectDeciderAsset(wrongHash.projectPath, 'starter-decider')).rejects.toThrow(
      /sha-256/i,
    );
  });

  test('blocks malformed, over-depth JSON and non-project-relative paths', async () => {
    const malformed = await projectWithAsset({}, '{"decider_conditions":');
    await expect(
      loadProjectDeciderAsset(malformed.projectPath, 'starter-decider'),
    ).rejects.toMatchObject({ code: 'CLI1005' });

    const tooDeep = await projectWithAsset({}, `${'['.repeat(130)}0${']'.repeat(130)}`);
    await expect(loadProjectDeciderAsset(tooDeep.projectPath, 'starter-decider')).rejects.toThrow(
      /JSON limits/i,
    );

    const outside = await projectWithAsset({ path: '../outside.json' });
    await expect(
      loadProjectDeciderAsset(outside.projectPath, 'starter-decider'),
    ).rejects.toMatchObject({ code: 'CLI1005' });
  });

  test('requires the host to resolve the explicit red, green and output Network IDs', async () => {
    const { projectPath } = await projectWithAsset();
    const asset = await loadProjectDeciderAsset(projectPath, 'starter-decider');
    const host = hostContext();
    expect(() =>
      createNativeDeciderAssetCircuit(
        { id: asset.entry.id, document: asset.document },
        { ...host, networks: { ...host.networks, red: 'network:missing' as NetworkId } },
      ),
    ).toThrow(/resolve to matching colored Networks/i);
  });

  test('rejects a declared in-project path whose junction resolves outside the project', async ({
    skip,
  }) => {
    const { projectPath, assetPath } = await projectWithAsset({
      path: 'assets/external/decider.json',
    });
    const outsideDirectory = await mkdtemp(join(tmpdir(), 'comblang-decider-outside-'));
    directories.push(outsideDirectory);
    const outsidePath = join(outsideDirectory, 'decider.json');
    await writeFile(outsidePath, nativeJson, 'utf8');
    await rm(assetPath);
    try {
      await symlink(outsideDirectory, join(dirname(assetPath), 'external'), 'junction');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EPERM' || code === 'EACCES' || code === 'ENOTSUP' || code === 'EINVAL') skip();
      throw error;
    }
    await expect(loadProjectDeciderAsset(projectPath, 'starter-decider')).rejects.toThrow(
      /outside the project/i,
    );
  });

  test('reloads in two independent sessions with matching simulation and native rows', async () => {
    const { projectPath } = await projectWithAsset();
    const first = await loadProjectDeciderAsset(projectPath, 'starter-decider');
    const second = await loadProjectDeciderAsset(projectPath, 'starter-decider');
    const firstResult = outputsFromAsset(first.document);
    const secondResult = outputsFromAsset(second.document);

    expect(firstResult.values).toEqual([{ signal: signal('virtual', 'signal-result'), value: 2 }]);
    expect(firstResult.values).toEqual(secondResult.values);
    expect(firstResult.rows).toEqual(secondResult.rows);
    expect(firstResult.rows).toMatchObject({
      decider_conditions: {
        conditions: [{ comparator: '>', constant: 0 }],
        outputs: [{ constant: 2 }],
        else_outputs: [{ constant: 3 }],
      },
    });
    expect(await readFile(first.filePath, 'utf8')).toBe(nativeJson);
  });
});
