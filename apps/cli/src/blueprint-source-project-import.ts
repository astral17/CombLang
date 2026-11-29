import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';

import {
  BLUEPRINT_EXCHANGE_MARKER,
  decodeBlueprintExchange,
  DEFAULT_BLUEPRINT_CODEC_LIMITS,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint';
import { parseProject } from '@comblang/language';
import {
  compileParsedSourceProgram,
  type SourceCompilationEnvironment,
} from '@comblang/runtime/source-compilation';
import {
  importCanonicalBlueprintProjectSourceFromDocument,
  type BlueprintSourceProjectAsset,
} from '@comblang/runtime/blueprint-source-import';
import type { Diagnostic } from '@comblang/shared';

import { BlueprintCliError, readBoundedUtf8File } from './blueprint-command.js';
import type { CliCompilationEnvironment } from './main.js';
import {
  MAX_PROJECT_DATA_ASSET_BYTES,
  MAX_PROJECT_NATIVE_DECIDER_DESCRIPTION_BYTES,
  parseProjectProfile,
} from './project-profile.js';
import { loadReferencedProjectDeciderAssets } from './project-decider-assets.js';
import type { SourceBlueprintImportOptions } from './blueprint-source-import.js';

const projectImportLimits = Object.freeze({
  ...DEFAULT_BLUEPRINT_CODEC_LIMITS,
  maxEncodedCharacters: 16 * 1024 * 1024,
  maxCompressedBytes: 12 * 1024 * 1024,
  maxDecompressedBytes: MAX_PROJECT_DATA_ASSET_BYTES,
  maxJsonNodes: 5_000_000,
  maxStringBytes: 256 * 1024 * 1024,
  maxEmittedBytes: MAX_PROJECT_DATA_ASSET_BYTES,
});

interface ProjectImportFailure {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
  readonly nativePath?: string;
  readonly sourceDiagnostic?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failureFrom(error: unknown): ProjectImportFailure {
  const typed =
    error instanceof Error ? (error as Error & { code?: unknown; path?: unknown }) : null;
  return {
    code: typeof typed?.code === 'string' ? typed.code : 'CLIBP1000',
    message: typed?.message ?? String(error),
    ...(typeof typed?.path === 'string' ? { path: typed.path } : {}),
  };
}

function diagnosticMessage(value: unknown): string {
  return isRecord(value) && typeof value.message === 'string'
    ? value.message
    : 'Blueprint project import was refused.';
}

function diagnosticPath(value: unknown): string | undefined {
  return isRecord(value) && typeof value.path === 'string' ? value.path : undefined;
}

function isMissingFile(error: unknown): boolean {
  return isRecord(error) && error.code === 'ENOENT';
}

function isAlreadyExists(error: unknown): boolean {
  return isRecord(error) && error.code === 'EEXIST';
}

function uniqueProjectName(path: string): string {
  const name = basename(path);
  if (name.length === 0 || name === '.' || name === '..') {
    throw new BlueprintCliError('CLIBP1001', '--output-project must name a new directory.');
  }
  return name;
}

async function ensureNewDirectory(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isMissingFile(error)) return;
    throw error;
  }
  throw new BlueprintCliError(
    'CLIBP1003',
    'Output project directory already exists; refusing to overwrite.',
    path,
  );
}

function projectAssetRow(asset: BlueprintSourceProjectAsset) {
  const text = stringifyLosslessJson(asset.document, {
    limits: {
      maxJsonDepth: 128,
      maxJsonNodes: projectImportLimits.maxJsonNodes,
      maxStringBytes: projectImportLimits.maxStringBytes,
      maxEmittedBytes: MAX_PROJECT_DATA_ASSET_BYTES,
    },
  });
  const byteLength = Buffer.byteLength(text, 'utf8');
  if (byteLength > MAX_PROJECT_DATA_ASSET_BYTES) {
    throw new BlueprintCliError(
      'CLIBP1002',
      `Decider asset ${asset.id} exceeds the ${MAX_PROJECT_DATA_ASSET_BYTES}-byte project asset limit.`,
    );
  }
  if (
    asset.playerDescription !== undefined &&
    Buffer.byteLength(asset.playerDescription, 'utf8') >
      MAX_PROJECT_NATIVE_DECIDER_DESCRIPTION_BYTES
  ) {
    throw new BlueprintCliError(
      'CLIBP1002',
      `Decider asset ${asset.id} player_description exceeds the project metadata limit.`,
    );
  }
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  return {
    asset,
    text,
    entry: {
      id: asset.id,
      kind: 'native-decider-control-behavior' as const,
      version: 1 as const,
      path: `data/${asset.id}.json`,
      byteLength,
      sha256,
      ...(asset.playerDescription === undefined
        ? {}
        : { playerDescription: asset.playerDescription }),
    },
  };
}

function projectManifestText(
  options: SourceBlueprintImportOptions,
  projectPath: string,
  sourceName: string,
  prototypeIdentity: string,
  dataAssets: readonly ReturnType<typeof projectAssetRow>[],
  blueprintHeader: Record<string, unknown> | undefined,
): string {
  if (options.prototypePath === undefined) {
    throw new BlueprintCliError(
      'CLIBP1001',
      '--output-project requires --prototypes so the generated project can pin its provider.',
    );
  }
  const prototypePath = relative(projectPath, resolve(options.prototypePath)).replaceAll('\\', '/');
  const manifest = {
    schemaVersion: 1,
    source: sourceName,
    prototypes: {
      path: prototypePath.length === 0 ? basename(options.prototypePath) : prototypePath,
      identity: prototypeIdentity,
    },
    ...(dataAssets.length === 0 ? {} : { dataAssets: dataAssets.map(({ entry }) => entry) }),
    ...(blueprintHeader === undefined ? {} : { blueprintHeader }),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function projectOnlyDiagnostics(project: ReturnType<typeof parseProject>): readonly Diagnostic[] {
  const fileDiagnostics = new Set(
    [...project.files.values()].flatMap((file) => [...file.diagnostics]),
  );
  return project.diagnostics.filter((diagnostic) => !fileDiagnostics.has(diagnostic));
}

/** Verifies the staged, reopened project through the same parse/compile/assets path as CLI check. */
async function verifyStagedProject(
  manifestPath: string,
  sourcePath: string,
  environment: CliCompilationEnvironment,
  targetSourcePath: string,
): Promise<{ readonly producerCount: number }> {
  const manifestText = await readFile(manifestPath, 'utf8');
  const profile = parseProjectProfile(manifestText, manifestPath);
  const sourceText = await readFile(sourcePath, 'utf8');
  const source = { path: sourcePath, text: sourceText };
  const project = parseProject([source]);
  const file = [...project.files.values()][0];
  const projectDiagnostics = projectOnlyDiagnostics(project);
  if (file === undefined || projectDiagnostics.some(({ severity }) => severity === 'error')) {
    const diagnostic = projectDiagnostics.find(({ severity }) => severity === 'error');
    throw Object.assign(
      new Error(diagnostic?.message ?? 'Staged source project has no parsed file.'),
      {
        code: diagnostic?.code ?? 'CLIBP1006',
        path: targetSourcePath,
      },
    );
  }
  const assets = await loadReferencedProjectDeciderAssets(manifestPath, [source], {
    dataAssets: profile.dataAssets ?? [],
    budget: { maxStringBytes: projectImportLimits.maxStringBytes },
  });
  const assetErrors = assets.nativeDeciderAssetErrors;
  if (assetErrors !== undefined && assetErrors.size > 0) {
    const [id, message] = assetErrors.entries().next().value!;
    throw Object.assign(new Error(message), {
      code: 'CLIBP1006',
      path: `${manifestPath}:dataAssets[${JSON.stringify(id)}]`,
      nativePath: `project.dataAssets[${JSON.stringify(id)}]`,
    });
  }
  const sourceEnvironment = environment as SourceCompilationEnvironment;
  const compilation = compileParsedSourceProgram(file, { ...sourceEnvironment, ...assets });
  const diagnostic = compilation.pipelineDiagnostics.find(({ severity }) => severity === 'error');
  if (diagnostic !== undefined || compilation.plan === undefined) {
    const message = diagnostic?.message ?? 'Staged source did not produce a verified circuit plan.';
    const error = new Error(message) as Error & {
      code?: string;
      path?: string;
      sourceDiagnostic?: string;
    };
    error.code = diagnostic?.code ?? 'CLIBP1006';
    error.path = targetSourcePath;
    if (diagnostic !== undefined) {
      error.sourceDiagnostic = `${targetSourcePath}: ${diagnostic.message}`;
    }
    throw error;
  }
  return { producerCount: compilation.plan.producers.length };
}

interface StagedBlueprintProject {
  readonly stagingDirectory: string;
  readonly manifestPath: string;
  readonly sourcePath: string;
  readonly entityCount: number;
  readonly wireCount: number;
  readonly assets: readonly {
    readonly id: string;
    readonly path: string;
    readonly byteLength: number;
    readonly sha256: string;
  }[];
}

export interface BlueprintProjectPublicationOperations {
  readonly claimDirectory: (path: string) => Promise<void>;
  readonly createDirectory: (path: string) => Promise<void>;
  readonly copyFileExclusive: (source: string, destination: string) => Promise<void>;
  readonly publishManifest: (source: string, destination: string) => Promise<void>;
  readonly removeFile: (path: string) => Promise<void>;
  readonly removeDirectory: (path: string) => Promise<void>;
}

const defaultPublicationOperations: BlueprintProjectPublicationOperations = {
  claimDirectory: async (path) => {
    await mkdir(path);
  },
  createDirectory: async (path) => {
    await mkdir(path);
  },
  copyFileExclusive: (source, destination) =>
    copyFile(source, destination, constants.COPYFILE_EXCL),
  publishManifest: (source, destination) => link(source, destination),
  removeFile: (path) => unlink(path),
  removeDirectory: (path) => rmdir(path),
};

/** Claims the final path, copies verified content, and publishes the manifest last. */
export async function publishStagedBlueprintProject(
  stagingDirectory: string,
  targetDirectory: string,
  assetPaths: readonly string[],
  overrides: Partial<BlueprintProjectPublicationOperations> = {},
): Promise<void> {
  const operations = { ...defaultPublicationOperations, ...overrides };
  const createdDirectories: string[] = [];
  const createdFiles: string[] = [];

  try {
    await operations.claimDirectory(targetDirectory);
    createdDirectories.push(targetDirectory);

    const copyStagedFile = async (relativePath: string): Promise<void> => {
      const destination = join(targetDirectory, ...relativePath.split('/'));
      const parentDirectory = dirname(destination);
      if (parentDirectory !== targetDirectory && !createdDirectories.includes(parentDirectory)) {
        await operations.createDirectory(parentDirectory);
        createdDirectories.push(parentDirectory);
      }
      await operations.copyFileExclusive(
        join(stagingDirectory, ...relativePath.split('/')),
        destination,
      );
      createdFiles.push(destination);
    };

    await copyStagedFile('main.factorio.ts');
    for (const assetPath of assetPaths) await copyStagedFile(assetPath);

    await operations.publishManifest(
      join(stagingDirectory, 'comblang.json'),
      join(targetDirectory, 'comblang.json'),
    );
  } catch (error) {
    for (const path of createdFiles.reverse()) {
      await operations.removeFile(path).catch(() => undefined);
    }
    for (const path of createdDirectories.reverse()) {
      await operations.removeDirectory(path).catch(() => undefined);
    }
    if (isAlreadyExists(error)) {
      throw new BlueprintCliError(
        'CLIBP1003',
        'Output project directory or one of its generated files already exists; refusing to overwrite.',
        targetDirectory,
      );
    }
    throw error;
  }
}

/** Keeps the decoded document and generated asset trees scoped away from staged verification. */
async function stageBlueprintProject(
  inputPath: string,
  targetDirectory: string,
  targetSourcePath: string,
  options: SourceBlueprintImportOptions,
  environment: CliCompilationEnvironment,
): Promise<StagedBlueprintProject> {
  const parentDirectory = dirname(targetDirectory);
  await mkdir(parentDirectory, { recursive: true });
  await ensureNewDirectory(targetDirectory);

  const sourceText = await readBoundedUtf8File(inputPath, projectImportLimits.maxDecompressedBytes);
  const document = sourceText.trimStart().startsWith(BLUEPRINT_EXCHANGE_MARKER)
    ? await decodeBlueprintExchange(sourceText, { limits: projectImportLimits })
    : parseLosslessJson(sourceText, { limits: projectImportLimits });
  const imported = importCanonicalBlueprintProjectSourceFromDocument(
    document,
    { path: targetSourcePath },
    environment,
  );
  if (imported.state === 'blocked') {
    const first = imported.diagnostics[0];
    throw Object.assign(new Error(diagnosticMessage(first)), {
      code: 'CLIBP1006',
      ...(diagnosticPath(first) === undefined ? {} : { nativePath: diagnosticPath(first) }),
    });
  }

  const stagingDirectory = await mkdtemp(
    join(parentDirectory, `.${uniqueProjectName(targetDirectory)}.tmp-`),
  );
  try {
    const sourceName = 'main.factorio.ts';
    const stageSourcePath = join(stagingDirectory, sourceName);
    const stageManifestPath = join(stagingDirectory, 'comblang.json');
    const assetRows = imported.assets.map(projectAssetRow);
    const header = imported.blueprintHeader as Record<string, unknown> | undefined;
    const manifestText = projectManifestText(
      options,
      targetDirectory,
      sourceName,
      environment.prototypes!.identity,
      assetRows,
      header,
    );
    parseProjectProfile(manifestText, stageManifestPath);
    await mkdir(join(stagingDirectory, 'data'), { recursive: true });
    await writeFile(stageSourcePath, imported.source.text, 'utf8');
    await writeFile(stageManifestPath, manifestText, 'utf8');
    for (const row of assetRows) {
      await writeFile(join(stagingDirectory, ...row.entry.path.split('/')), row.text, 'utf8');
    }
    return {
      stagingDirectory,
      manifestPath: stageManifestPath,
      sourcePath: stageSourcePath,
      entityCount: imported.correspondence.entities.length,
      wireCount: imported.correspondence.wires.reduce(
        (total, wire) => total + wire.paths.length,
        0,
      ),
      assets: assetRows.map(({ entry }) => ({
        id: entry.id,
        path: entry.path,
        byteLength: entry.byteLength,
        sha256: entry.sha256,
      })),
    };
  } catch (error) {
    await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/** Builds and verifies a portable project in a sibling staging directory before publication. */
export async function runSourceBlueprintProjectImport(
  options: SourceBlueprintImportOptions,
  environment: CliCompilationEnvironment,
): Promise<number> {
  const targetDirectory = resolve(options.outputProject!);
  const targetSourcePath = join(targetDirectory, 'main.factorio.ts');
  let stagingDirectory: string | undefined;
  const json = options.json;
  const report = (failure?: ProjectImportFailure, success?: Record<string, unknown>): number => {
    if (failure !== undefined) {
      const value = {
        ok: false,
        error: {
          code: failure.code,
          message: failure.message,
          ...(failure.path === undefined ? {} : { path: failure.path }),
          ...(failure.nativePath === undefined ? {} : { nativePath: failure.nativePath }),
          ...(failure.sourceDiagnostic === undefined
            ? {}
            : { sourceDiagnostic: failure.sourceDiagnostic }),
        },
        sourcePath: targetSourcePath,
      };
      if (json) console.log(JSON.stringify(value));
      else
        console.error(
          `${failure.code}${failure.nativePath === undefined ? '' : ` ${failure.nativePath}`}: ${failure.message} [source ${targetSourcePath}]`,
        );
      return 2;
    }
    if (success === undefined) throw new Error('Project import report requires a result.');
    if (json) console.log(JSON.stringify({ ok: true, ...success }));
    else {
      console.log(
        `Imported project ${String(success.project)}; source ${String(success.source)} (${String(success.entityCount)} entities, ${String(success.wireCount)} wires).`,
      );
    }
    return 0;
  };

  try {
    if (options.prototypePath === undefined || environment.prototypes === undefined) {
      throw new BlueprintCliError(
        'CLIBP1001',
        '--output-project requires an explicitly selected --prototypes provider.',
      );
    }
    const inputPath = resolve(options.inputPath);
    const staged = await stageBlueprintProject(
      inputPath,
      targetDirectory,
      targetSourcePath,
      options,
      environment,
    );
    stagingDirectory = staged.stagingDirectory;
    const verified = await verifyStagedProject(
      staged.manifestPath,
      staged.sourcePath,
      environment,
      targetSourcePath,
    );
    await publishStagedBlueprintProject(
      stagingDirectory,
      targetDirectory,
      staged.assets.map(({ path }) => path),
    );
    return report(undefined, {
      project: targetDirectory,
      source: targetSourcePath,
      entityCount: staged.entityCount,
      wireCount: staged.wireCount,
      assets: staged.assets,
      verification: { state: 'checked', producerCount: verified.producerCount },
    });
  } catch (error) {
    const failure = failureFrom(error);
    if (isRecord(error)) {
      if (typeof error.nativePath === 'string') {
        Object.assign(failure, { nativePath: error.nativePath });
      }
      if (typeof error.sourceDiagnostic === 'string') {
        Object.assign(failure, { sourceDiagnostic: error.sourceDiagnostic });
      }
    }
    return report(failure);
  } finally {
    if (stagingDirectory !== undefined) {
      await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
