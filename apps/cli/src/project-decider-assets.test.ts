import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { parseLosslessJson, stringifyLosslessJson } from '@comblang/blueprint/document';
import { decodeBlueprintExchange } from '@comblang/blueprint';
import {
  createTrustedEntityReplayContext,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import type { EntityPrototype } from '@comblang/prototypes';
import { SparseBus, signal } from '@comblang/factorio';
import { sha256Utf8Hex, type NetworkId } from '@comblang/shared';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import {
  createNativeDeciderAssetCircuit,
  createSimulationFromNativeCircuitIr,
  executeResolvedDirectPlan,
  runSourceCompilationTests,
  tryElaborateDirectPlan,
} from '@comblang/runtime';
import type { NativeCircuitIr } from '@comblang/compiler';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { run } from './main.js';
import {
  loadProjectDeciderAsset,
  loadReferencedProjectDeciderAssets,
} from './project-decider-assets.js';
import { parseProjectProfile, type ProjectDataAssetEntry } from './project-profile.js';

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

function parameterReplayEnvironment() {
  const prototypeKey = 'entity:decider-combinator';
  const profile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey,
      profileId: 'profile:luna294-decider' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'decider-combinator',
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'luna294-parameter-replay-evidence',
    policyIdentity: 'luna294-parameter-replay-policy',
    profiles: [profile],
  });
  const entityPrototype: EntityPrototype = {
    key: prototypeKey,
    name: 'decider-combinator',
    type: 'decider-combinator',
    tileWidth: 1,
    tileHeight: 1,
  };
  return {
    trustedEntityReplayContext,
    entityPrototypeResolver: {
      database: trustedEntityReplayContext.database,
      getEntity: (key: string) => (key === prototypeKey ? entityPrototype : undefined),
    },
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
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

async function projectWithAssets(
  assets: readonly {
    readonly id: string;
    readonly content: string;
    readonly playerDescription?: string;
  }[],
  sourceText: string,
): Promise<{ readonly projectPath: string; readonly sourcePath: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-decider-assets-'));
  directories.push(directory);
  const entries: ProjectDataAssetEntry[] = [];
  for (const asset of assets) {
    const assetPath = join(directory, 'assets', `${asset.id}.json`);
    await mkdir(dirname(assetPath), { recursive: true });
    await writeFile(assetPath, asset.content, 'utf8');
    entries.push({
      id: asset.id,
      kind: 'native-decider-control-behavior',
      version: 1,
      path: `assets/${asset.id}.json`,
      byteLength: Buffer.byteLength(asset.content, 'utf8'),
      sha256: sha256Utf8Hex(asset.content),
      ...(asset.playerDescription === undefined
        ? {}
        : { playerDescription: asset.playerDescription }),
    });
  }
  const projectPath = join(directory, 'comblang.json');
  const sourcePath = join(directory, 'main.factorio.ts');
  await writeFile(sourcePath, sourceText, 'utf8');
  await writeFile(
    projectPath,
    JSON.stringify({
      ...profile,
      source: 'main.factorio.ts',
      prototypes: { path: resolve('packages/prototypes/generated/space-age-2.1.24.json') },
      dataAssets: entries,
    }),
    'utf8',
  );
  return { projectPath, sourcePath };
}

function sourceUsingAssets(ids: readonly string[]): string {
  return [
    'const redInput: Network<R> = new Network<R>();',
    'const greenInput: Network<G> = new Network<G>();',
    'const output = new Network();',
    ...ids.map((id) => `output += Decider.fromAsset('${id}', redInput, greenInput);`),
  ].join('\n');
}

function outputsFromAsset(document: ReturnType<typeof parseLosslessJson>) {
  const built = createNativeDeciderAssetCircuit(
    { id: 'starter-decider', sha256: '0'.repeat(64), document },
    hostContext(),
  );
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
  test('replays compact asset references only through their owning host context', async () => {
    const sourceText = `const amount = Param.number('Amount', 5);
const A = Signal('virtual', 'signal-A');
const redInput: Network<R> = new Network<R>();
const greenInput: Network<G> = new Network<G>();
const output = new Network();
output += Decider.fromAsset('asset-a', redInput, greenInput);
const parameterInput = new Network();
const parameterOutput = new Network();
parameterOutput += Decider({ condition: parameterInput[A] > amount, outputs: [amount * A], elseOutputs: [amount * A] });`;
    const { projectPath, sourcePath } = await projectWithAssets(
      [{ id: 'asset-a', content: nativeJson }],
      sourceText,
    );
    const assets = await loadReferencedProjectDeciderAssets(projectPath, [
      { path: sourcePath, text: sourceText },
    ]);
    const parameterEnvironment = parameterReplayEnvironment();
    const compilation = compileSourceProgram(
      { path: sourcePath, text: sourceText },
      { ...assets, ...parameterEnvironment },
    );
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    const producer = compilation.plan!.producers.find(({ kind }) => kind === 'decider');
    expect(producer?.kind).toBe('decider');
    if (producer?.kind !== 'decider') throw new Error('Asset Decider was not compiled.');
    expect(producer.nativeAssetReference).toMatchObject({
      assetId: 'asset-a',
      sha256: assets.nativeDeciderAssets!.get('asset-a')!.sha256,
      redNetwork: 'redInput',
      greenNetwork: 'greenInput',
      usesEach: false,
    });
    expect(producer.nativeAssetReference!.producerIdentity).toContain(producer.source.fileId);
    expect(producer.nativeAssetReference!.producerIdentity).toContain(
      String(producer.source.start),
    );
    expect(compilation.resolvedCircuit!.ir.producers[0]!.kind).toBe('decider');
    const resolvedProducer = compilation.resolvedCircuit!.ir.producers[0]!;
    expect(
      resolvedProducer.kind === 'decider' && resolvedProducer.config.orderedConditions,
    ).toHaveLength(1);
    const resolvedAssetEntity = compilation.resolvedCircuit!.ir.entities.find(
      ({ configuration }) =>
        configuration?.mode === 'decider' && configuration.orderedConditions?.length === 1,
    );
    expect(resolvedAssetEntity?.configuration?.mode).toBe('decider');
    if (
      resolvedProducer.kind !== 'decider' ||
      resolvedAssetEntity?.configuration?.mode !== 'decider'
    ) {
      throw new Error('Resolved asset Producer and Entity configuration were not retained.');
    }
    expect(resolvedAssetEntity.configuration.orderedConditions).toBe(
      resolvedProducer.config.orderedConditions,
    );

    expect(() =>
      executeResolvedDirectPlan(compilation.plan!, compilation.resolvedCircuit!),
    ).toThrow(/unavailable in the originating host context/i);
    const wrongDigest = new Map(assets.nativeDeciderAssets);
    wrongDigest.set('asset-a', {
      ...wrongDigest.get('asset-a')!,
      sha256: '0'.repeat(64),
    });
    expect(() =>
      executeResolvedDirectPlan(compilation.plan!, compilation.resolvedCircuit!, wrongDigest),
    ).toThrow(/does not match the source-linked SHA-256/i);

    const swappedRolesPlan = {
      ...compilation.plan!,
      producers: compilation.plan!.producers.map((entry) =>
        entry.kind === 'decider' && entry.nativeAssetReference !== undefined
          ? {
              ...entry,
              nativeAssetReference: {
                ...entry.nativeAssetReference,
                redNetwork: entry.nativeAssetReference.greenNetwork,
                greenNetwork: entry.nativeAssetReference.redNetwork,
              },
            }
          : entry,
      ),
    };
    expect(
      tryElaborateDirectPlan(
        swappedRolesPlan,
        parameterEnvironment.trustedEntityReplayContext,
        assets.nativeDeciderAssets,
      ).diagnostics,
    ).toContainEqual(
      expect.objectContaining({
        code: 'RT2027',
        message: expect.stringMatching(/red and green roles/i),
      }),
    );

    const parameterTests = runSourceCompilationTests(
      compilation,
      `test('host context survives parameter binding', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-fallback')).toBe(3);
  expectSignal(network('parameterOutput'), Signal('virtual', 'signal-A')).toBe(11);
}, { parameters: [{ id: 0, value: 11 }] });`,
    );
    expect(parameterTests).toMatchObject({ passed: 1, failed: 0 });
  });

  test('runs the checked-in project through independent check, test and export reloads', async () => {
    const projectPath = resolve('examples/native-decider-asset/comblang.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const checkExit = await run(['check', '--json', '--project', projectPath]);
    const checkReport = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect({ exitCode: checkExit, report: checkReport }).toMatchObject({
      exitCode: 0,
      report: { diagnostics: [], producerCount: 4 },
    });

    log.mockClear();
    const firstTestExit = await run(['test', '--json', '--project', projectPath]);
    const firstTestReport = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect({ exitCode: firstTestExit, report: firstTestReport }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        tests: { passed: 1, failed: 0, results: [{ status: 'passed' }] },
      },
    });

    log.mockClear();
    expect(await run(['test', '--json', '--project', projectPath])).toBe(0);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual(firstTestReport);

    log.mockClear();
    expect(await run(['blueprint', 'export', '--json', '--project', projectPath])).toBe(0);
    const response = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect(response.ok).toBe(true);
    const deciders = response.document.blueprint.entities.filter(
      ({ name }: { name: string }) => name === 'decider-combinator',
    );
    expect(deciders).toHaveLength(2);
    expect(deciders[0].control_behavior.decider_conditions).toMatchObject({
      conditions: [
        {
          first_signal: { type: 'virtual', name: 'signal-A' },
          first_signal_networks: { red: true, green: false },
          constant: 0,
        },
      ],
      outputs: [
        {
          signal: { type: 'virtual', name: 'signal-result' },
          copy_count_from_input: false,
          constant: 2,
          networks: { red: true, green: false },
        },
        {
          signal: { type: 'virtual', name: 'signal-B' },
          copy_count_from_input: true,
          networks: { red: false, green: true },
        },
      ],
      else_outputs: [
        {
          signal: { type: 'virtual', name: 'signal-fallback' },
          copy_count_from_input: false,
          constant: 3,
        },
      ],
    });
  });

  test('creates independent Deciders when one asset call runs twice in a loop', async () => {
    const { projectPath } = await projectWithAssets(
      [{ id: 'asset-a', content: nativeJson }],
      `const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
for (let index = 0; index < 2; index++) {
  output += Decider.fromAsset('asset-a', red, green);
}`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exit = await run(['check', '--json', '--project', projectPath]);
    const report = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect({ exit, report }).toMatchObject({
      exit: 0,
      report: { diagnostics: [], producerCount: 2 },
    });
  });

  test('keeps asset descriptions portable across project copies and harmless source edits', async () => {
    const source = sourceUsingAssets(['asset-a', 'asset-b', 'asset-c']).replace(
      "output += Decider.fromAsset('asset-a'",
      "// This ordinary source note differs from the retained native label.\noutput += Decider.fromAsset('asset-a'",
    );
    const { projectPath } = await projectWithAssets(
      [
        {
          id: 'asset-a',
          content: nativeJson,
          playerDescription: 'machine 🧪\nwest side',
        },
        { id: 'asset-b', content: nativeJson, playerDescription: '' },
        { id: 'asset-c', content: nativeJson },
      ],
      source,
    );
    const manifest = JSON.parse(await readFile(projectPath, 'utf8')) as {
      dataAssets: Array<Record<string, unknown>>;
    };
    const sharedPath = manifest.dataAssets[0]!.path;
    manifest.dataAssets[1]!.path = sharedPath;
    manifest.dataAssets[2]!.path = sharedPath;
    await writeFile(projectPath, JSON.stringify(manifest), 'utf8');

    const copiedDirectory = await mkdtemp(join(tmpdir(), 'comblang-decider-assets-copy-'));
    directories.push(copiedDirectory);
    await mkdir(join(copiedDirectory, 'assets'), { recursive: true });
    const copiedProjectPath = join(copiedDirectory, 'comblang.json');
    await writeFile(copiedProjectPath, JSON.stringify(manifest), 'utf8');
    await writeFile(join(copiedDirectory, 'assets', 'asset-a.json'), nativeJson, 'utf8');
    await writeFile(
      join(copiedDirectory, 'main.factorio.ts'),
      `// harmless edit changes all source spans\n${source}`,
      'utf8',
    );

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const outputs: Array<Array<string | undefined>> = [];
    for (const path of [projectPath, copiedProjectPath]) {
      log.mockClear();
      const exit = await run(['blueprint', 'export', '--json', '--project', path]);
      expect(exit, String(log.mock.calls.at(-1)?.[0])).toBe(0);
      const response = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
      const deciders = response.document.blueprint.entities.filter(
        ({ name }: { name: string }) => name === 'decider-combinator',
      );
      expect(deciders).toHaveLength(3);
      expect(
        deciders.map((entity: Record<string, unknown>) =>
          Object.hasOwn(entity, 'player_description'),
        ),
      ).toEqual([true, true, false]);
      outputs.push(
        deciders.map(
          ({ player_description }: { player_description?: string }) => player_description,
        ),
      );
    }
    expect(outputs).toEqual([
      ['machine 🧪\nwest side', '', undefined],
      ['machine 🧪\nwest side', '', undefined],
    ]);
  });

  test('does not apply descriptions from a different asset ID with the same source config', async () => {
    const source = sourceUsingAssets(['asset-a']);
    const { projectPath } = await projectWithAssets(
      [
        { id: 'asset-a', content: nativeJson },
        { id: 'asset-b', content: nativeJson, playerDescription: 'other asset' },
      ],
      source,
    );
    const manifest = JSON.parse(await readFile(projectPath, 'utf8')) as {
      dataAssets: Array<Record<string, unknown>>;
    };
    manifest.dataAssets[1]!.path = manifest.dataAssets[0]!.path;
    await writeFile(projectPath, JSON.stringify(manifest), 'utf8');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exit = await run(['blueprint', 'export', '--json', '--project', projectPath]);
    expect(exit, String(log.mock.calls.at(-1)?.[0])).toBe(0);
    const document = JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
    const decider = document.blueprint.entities.find(
      ({ name }: { name: string }) => name === 'decider-combinator',
    );
    expect(Object.hasOwn(decider, 'player_description')).toBe(false);
  });

  test('exports imported, default and CLI-overridden blueprint headers through copied projects', async () => {
    const source = `const A = Signal('virtual', 'signal-A');
const output = new Network();
output += CC(5 * A);`;
    const { projectPath } = await projectWithAssets([], source);
    const importedHeader = {
      label: 'Imported board',
      version: 562_954_249_895_936,
      icons: [
        {
          signal: { type: 'item', name: 'decider-combinator', quality: 'rare' },
          index: 1,
        },
        { signal: { name: 'iron-plate' }, index: 2 },
        { signal: { type: 'virtual', name: 'signal-A' }, index: 3 },
      ],
    };
    const manifest = JSON.parse(await readFile(projectPath, 'utf8')) as Record<string, unknown>;
    manifest.blueprintHeader = importedHeader;
    await writeFile(projectPath, JSON.stringify(manifest), 'utf8');

    const copiedDirectory = await mkdtemp(join(tmpdir(), 'comblang-blueprint-header-copy-'));
    directories.push(copiedDirectory);
    const copiedProjectPath = join(copiedDirectory, 'comblang.json');
    const copiedManifest = {
      ...manifest,
      source: 'renamed.factorio.ts',
    };
    await writeFile(copiedProjectPath, JSON.stringify(copiedManifest), 'utf8');
    await writeFile(join(copiedDirectory, 'renamed.factorio.ts'), source, 'utf8');

    const defaultProject = await projectWithAssets([], source);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exportHeader = async (path: string, extra: readonly string[] = []) => {
      log.mockClear();
      const exit = await run(['blueprint', 'export', '--json', ...extra, '--project', path]);
      expect(exit, String(log.mock.calls.at(-1)?.[0])).toBe(0);
      return JSON.parse(String(log.mock.calls.at(-1)?.[0])).document.blueprint;
    };

    const imported = await exportHeader(projectPath);
    expect({ label: imported.label, version: imported.version, icons: imported.icons }).toEqual(
      importedHeader,
    );
    const relocated = await exportHeader(copiedProjectPath);
    expect({ label: relocated.label, version: relocated.version, icons: relocated.icons }).toEqual(
      importedHeader,
    );
    const overridden = await exportHeader(copiedProjectPath, ['--label', 'CLI override']);
    expect(overridden.label).toBe('CLI override');
    expect(overridden.version).toBe(importedHeader.version);
    expect(overridden.icons).toEqual(importedHeader.icons);

    const defaults = await exportHeader(defaultProject.projectPath);
    expect(defaults.label).toBe('CombLang generated circuit');
    expect(defaults.version).toBe(562_949_953_421_312);
    expect(defaults.icons).toEqual([{ signal: { type: 'item', name: 'blueprint' }, index: 1 }]);
  });

  test('exports ordered asset rows above the ordinary cap with their lane masks and wire endpoints', async () => {
    const conditions = Array.from({ length: 1_025 }, (_, index) => ({
      first_signal: { type: 'virtual', name: 'signal-A' },
      first_signal_networks: { red: index % 2 === 0, green: index % 2 !== 0 },
      comparator: index % 2 === 0 ? '=' : '≥',
      constant: 1_000_000 + index,
      ...(index === 0 ? {} : { compare_type: index % 3 === 0 ? 'or' : 'and' }),
    }));
    const outputs = [
      {
        signal: { type: 'virtual', name: 'signal-B' },
        copy_count_from_input: false,
        constant: 7,
      },
      {
        signal: { type: 'virtual', name: 'signal-C' },
        copy_count_from_input: true,
      },
    ];
    const elseOutputs = [
      {
        signal: { type: 'virtual', name: 'signal-D' },
        copy_count_from_input: false,
        constant: 9,
      },
      {
        signal: { type: 'virtual', name: 'signal-E' },
        copy_count_from_input: true,
      },
    ];
    const content = JSON.stringify({
      decider_conditions: { conditions, outputs, else_outputs: elseOutputs },
    });
    const source = `const A = Signal('virtual', 'signal-A');
const redInput: Network<R> = new Network<R>();
const greenInput: Network<G> = new Network<G>();
redInput += CC(3 * A);
greenInput += CC(5 * A);
const decider = Decider.fromAsset('large-decider', redInput, greenInput);
redInput += decider;
greenInput += decider;`;
    const { projectPath } = await projectWithAssets(
      [{ id: 'large-decider', content, playerDescription: 'large native label' }],
      source,
    );
    const outputPath = join(dirname(projectPath), 'large-blueprint.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exitCode = await run([
      'blueprint',
      'export',
      '--json',
      '--project',
      projectPath,
      '--output',
      outputPath,
    ]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
      ok: true,
      output: outputPath,
      emittedBytes: expect.any(Number),
    });
    const document = JSON.parse(await readFile(outputPath, 'utf8'));
    const entities = document.blueprint.entities;
    expect(entities).toHaveLength(3);
    const decider = entities.find(({ name }: { name: string }) => name === 'decider-combinator');
    expect(decider.player_description).toBe('large native label');
    const native = decider.control_behavior.decider_conditions;
    expect(native.conditions).toHaveLength(conditions.length);
    expect(native.conditions[0]).toMatchObject({
      first_signal: { type: 'virtual', name: 'signal-A' },
      first_signal_networks: { red: true, green: false },
      comparator: '=',
      constant: 1_000_000,
    });
    expect(native.conditions[1]).toMatchObject({
      first_signal_networks: { red: false, green: true },
      constant: 1_000_001,
      compare_type: 'and',
    });
    expect(native.conditions.at(-1)).toMatchObject({
      first_signal_networks: { red: true, green: false },
      constant: 1_001_024,
      compare_type: 'and',
    });
    expect(native.outputs).toHaveLength(outputs.length);
    expect(native.else_outputs).toHaveLength(elseOutputs.length);
    expect(document.blueprint.wires).toHaveLength(4);
    const feedbackWires = document.blueprint.wires.filter(
      ([from, , to]: [number, number, number, number]) =>
        from === decider.entity_number && to === decider.entity_number,
    );
    expect(feedbackWires).toHaveLength(2);
    expect(
      new Set(
        feedbackWires.map(
          ([, fromConnector, , toConnector]: [number, number, number, number]) =>
            `${fromConnector}:${toConnector}`,
        ),
      ),
    ).toEqual(new Set(['1:3', '2:4']));
    expect(
      document.blueprint.wires
        .map((wire: [number, number, number, number]) => [wire[0], wire[2]] as const)
        .sort(
          (left: readonly [number, number], right: readonly [number, number]) => left[0] - right[0],
        ),
    ).toEqual([
      [1, decider.entity_number],
      [2, decider.entity_number],
      [decider.entity_number, decider.entity_number],
      [decider.entity_number, decider.entity_number],
    ]);
    const connectors = new Set<number>(
      document.blueprint.wires.flatMap(
        ([, fromConnector, , toConnector]: [number, number, number, number]) => [
          fromConnector,
          toConnector,
        ],
      ),
    );
    expect(connectors).toEqual(new Set([1, 2, 3, 4]));
  });

  test('writes a large asset export as exchange and preserves an existing output file', async () => {
    const content = JSON.stringify({
      decider_conditions: {
        conditions: Array.from({ length: 1_025 }, (_, index) => ({
          first_signal: { type: 'virtual', name: 'signal-A' },
          first_signal_networks: { red: true, green: false },
          comparator: '=',
          constant: index,
        })),
        outputs: [
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: true,
          },
        ],
        else_outputs: [],
      },
    });
    const { projectPath } = await projectWithAssets(
      [{ id: 'large-decider', content }],
      sourceUsingAssets(['large-decider']),
    );
    const outputPath = join(dirname(projectPath), 'large-blueprint.exchange.txt');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const args = [
      'blueprint',
      'export',
      '--exchange',
      '--json',
      '--project',
      projectPath,
      '--output',
      outputPath,
    ];
    expect(await run(args)).toBe(0);
    const report = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    const exchange = await readFile(outputPath, 'utf8');
    expect(report).toMatchObject({
      ok: true,
      output: outputPath,
      format: 'exchange',
      emittedBytes: Buffer.byteLength(exchange),
      documentBytes: expect.any(Number),
      entityCount: 1,
      wireCount: 0,
    });
    const decoded = await decodeBlueprintExchange(exchange);
    const document = JSON.parse(stringifyLosslessJson(decoded));
    const decider = document.blueprint.entities[0];
    expect(decider.control_behavior.decider_conditions.conditions).toHaveLength(1_025);
    expect(decider.control_behavior.decider_conditions.else_outputs).toEqual([]);

    log.mockClear();
    expect(await run(args)).toBe(2);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
      ok: false,
      error: { code: 'CLIBP1003', path: outputPath },
    });
    expect(await readFile(outputPath, 'utf8')).toBe(exchange);
  });

  test('keeps an unrelated source Decider at the ordinary 1,024-row cap beside an asset', async () => {
    const assetSource = sourceUsingAssets(['asset-a']);
    const condition = Array.from(
      { length: 11 },
      (_, index) => `(input[A] > ${index} || input[A] < ${index + 20})`,
    ).join(' && ');
    const source = `${assetSource}
const A = Signal('virtual', 'signal-A');
const input = new Network();
const ordinaryOutput = new Network();
ordinaryOutput += Decider({ condition: ${condition}, outputs: [input[A]] });`;
    const { projectPath } = await projectWithAssets(
      [{ id: 'asset-a', content: nativeJson }],
      source,
    );
    const outputPath = join(dirname(projectPath), 'ordinary-cap.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exitCode = await run([
      'blueprint',
      'export',
      '--json',
      '--project',
      projectPath,
      '--output',
      outputPath,
    ]);

    expect(exitCode).toBe(2);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
      ok: false,
      error: { code: 'BP1001', message: expect.stringMatching(/1024/) },
    });
  });

  test('reports that large asset export cannot use parameterized modes', async () => {
    const content = JSON.stringify({
      decider_conditions: {
        conditions: Array.from({ length: 1_025 }, (_, index) => ({
          first_signal: { type: 'virtual', name: 'signal-A' },
          comparator: '=',
          constant: index,
        })),
        outputs: [
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: true,
          },
        ],
      },
    });
    const source = `const amount = Param.number('Amount', 5);
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
output += Decider.fromAsset('large-decider', red, green);`;
    const { projectPath } = await projectWithAssets([{ id: 'large-decider', content }], source);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exitCode = await run([
      'blueprint',
      'export',
      '--parameters',
      '--json',
      '--project',
      projectPath,
    ]);

    expect(exitCode).toBe(2);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
      ok: false,
      error: {
        code: 'CLIBP1006',
        message: expect.stringMatching(/--parameters/),
        span: expect.any(Object),
      },
    });
  });

  test('deduplicates references and applies aggregate byte and retained-node budgets', async () => {
    const assets = [
      { id: 'asset-a', content: nativeJson },
      { id: 'asset-b', content: nativeJson },
    ] as const;
    const sourceText = sourceUsingAssets(assets.map(({ id }) => id));
    const { projectPath, sourcePath } = await projectWithAssets(assets, sourceText);
    const totalBytes = assets.reduce((total, asset) => total + Buffer.byteLength(asset.content), 0);

    const byteLimited = await loadReferencedProjectDeciderAssets(
      projectPath,
      [{ path: sourcePath, text: sourceText }],
      { budget: { maxReferencedBytes: totalBytes - 1 } },
    );
    expect(byteLimited.nativeDeciderAssets).toBeUndefined();
    expect([...byteLimited.nativeDeciderAssetErrors!.keys()]).toEqual(['asset-a', 'asset-b']);
    expect(byteLimited.nativeDeciderAssetErrors!.get('asset-a')).toMatch(/shared import budget/i);

    const compilation = compileSourceProgram(
      { path: sourcePath, text: sourceText },
      {
        ...(byteLimited.nativeDeciderAssetErrors === undefined
          ? {}
          : { nativeDeciderAssetErrors: byteLimited.nativeDeciderAssetErrors }),
      },
    );
    const diagnostic = compilation.compilerDiagnostics.find(({ code }) => code === 'RT2027');
    expect(diagnostic?.span).toBeDefined();
    expect(sourceText.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toContain("'asset-a'");

    const nodeLimited = await loadReferencedProjectDeciderAssets(
      projectPath,
      [{ path: sourcePath, text: sourceText }],
      { budget: { maxRetainedJsonNodes: 10 } },
    );
    expect(nodeLimited.nativeDeciderAssetErrors!.get('asset-a')).toMatch(
      /shared Decider asset JSON-node budget .* exceeded/i,
    );
    expect(nodeLimited.nativeDeciderAssetErrors!.get('asset-b')).toMatch(
      /JSON-node budget .* exhausted before loading/i,
    );

    const repeatedSource = sourceUsingAssets(['asset-a', 'asset-a']);
    const deduplicated = await loadReferencedProjectDeciderAssets(
      projectPath,
      [{ path: sourcePath, text: repeatedSource }],
      { budget: { maxReferencedBytes: Buffer.byteLength(nativeJson, 'utf8') } },
    );
    expect([...deduplicated.nativeDeciderAssets!.keys()]).toEqual(['asset-a']);
    expect(deduplicated.nativeDeciderAssetErrors).toBeUndefined();
  });

  test('preserves absent and explicitly empty ELSE through CLI project export', async () => {
    const sourceText = sourceUsingAssets(['starter-decider']);
    const explicitEmptyElse = nativeJson.replace(
      /,"else_outputs":\[[^\]]*\]/,
      ',"else_outputs":[]',
    );
    const absentElse = nativeJson.replace(/,"else_outputs":\[[^\]]*\]/, '');
    for (const [content, expectedPresent] of [
      [explicitEmptyElse, true],
      [absentElse, false],
    ] as const) {
      const { projectPath } = await projectWithAssets(
        [{ id: 'starter-decider', content }],
        sourceText,
      );
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const exitCode = await run(['blueprint', 'export', '--json', '--project', projectPath]);
      if (exitCode !== 0) {
        throw new Error(log.mock.calls.map(([message]) => String(message)).join('\n'));
      }
      const response = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
      const decider = response.document.blueprint.entities.find(
        ({ name }: { name: string }) => name === 'decider-combinator',
      );
      const configuration = decider.control_behavior.decider_conditions;
      expect(Object.hasOwn(configuration, 'else_outputs')).toBe(expectedPresent);
      if (expectedPresent) expect(configuration.else_outputs).toEqual([]);
      log.mockRestore();
      vi.restoreAllMocks();
    }
  });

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
        { id: asset.entry.id, sha256: asset.entry.sha256, document: asset.document },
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
