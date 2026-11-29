import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  LosslessJsonArray,
  LosslessJsonObject,
  parseLosslessJson,
  type LosslessJsonValue,
} from '@comblang/blueprint/document';
import { BlueprintDocumentError } from '@comblang/blueprint/errors';
import { parseFile } from '@comblang/language';
import ts from 'typescript';

import { readBoundedUtf8File } from './blueprint-command.js';
import {
  MAX_PROJECT_DATA_ASSET_BYTES,
  parseProjectProfile,
  type ProjectDataAssetEntry,
} from './project-profile.js';
import { CliInputError } from './prototype-options.js';
import type { NativeDeciderAssetReference } from '@comblang/runtime/source-compilation';

const MAX_PROJECT_MANIFEST_BYTES = 1024 * 1024;
const MAX_ASSET_JSON_NODES = 5_000_000;
const MAX_ASSET_JSON_STRING_BYTES = 256 * 1024 * 1024;

export interface ProjectDeciderAssetImportBudget {
  /** Sum of declared UTF-8 asset sizes selected by this source compilation. */
  readonly maxReferencedBytes: number;
  /** Sum of JSON value nodes retained across all selected asset documents. */
  readonly maxRetainedJsonNodes: number;
  /** Aggregate decoded string budget; project-only large Deciders may opt into a larger cap. */
  readonly maxStringBytes: number;
}

export type ProjectDeciderAssetImportBudgetOverrides = Partial<ProjectDeciderAssetImportBudget>;

export interface ProjectDeciderAssetLoadOptions {
  readonly dataAssets?: readonly ProjectDataAssetEntry[];
  readonly budget?: ProjectDeciderAssetImportBudgetOverrides;
}

const defaultImportBudget: Readonly<ProjectDeciderAssetImportBudget> = Object.freeze({
  maxReferencedBytes: MAX_PROJECT_DATA_ASSET_BYTES,
  maxRetainedJsonNodes: MAX_ASSET_JSON_NODES,
  maxStringBytes: MAX_PROJECT_DATA_ASSET_BYTES,
});

export interface LoadedProjectDeciderAsset {
  readonly entry: ProjectDataAssetEntry;
  readonly filePath: string;
  readonly document: LosslessJsonValue;
}

export interface ProjectDeciderAssetEnvironment {
  readonly nativeDeciderAssets?: ReadonlyMap<string, NativeDeciderAssetReference>;
  readonly nativeDeciderAssetErrors?: ReadonlyMap<string, string>;
}

class ProjectDeciderAssetBudgetError extends Error {}

function fail(message: string, cause?: unknown): never {
  throw new CliInputError(
    'CLI1005',
    cause instanceof Error ? `${message} ${cause.message}` : message,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isWithin(root: string, target: string): boolean {
  const pathFromRoot = relative(root, target);
  return (
    pathFromRoot.length === 0 ||
    (!isAbsolute(pathFromRoot) && pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`))
  );
}

function resolveImportBudget(
  overrides: ProjectDeciderAssetImportBudgetOverrides,
): ProjectDeciderAssetImportBudget {
  const budget = { ...defaultImportBudget, ...overrides };
  for (const [name, value] of Object.entries(budget)) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`Project Decider asset budget ${name} must be a positive safe integer.`);
    }
  }
  return {
    ...budget,
    maxRetainedJsonNodes: Math.min(budget.maxRetainedJsonNodes, MAX_ASSET_JSON_NODES),
    maxStringBytes: Math.min(budget.maxStringBytes, MAX_ASSET_JSON_STRING_BYTES),
  };
}

async function readProjectManifest(
  projectPath: string,
  preloadedDataAssets?: readonly ProjectDataAssetEntry[],
): Promise<{
  readonly absoluteProjectPath: string;
  readonly projectRoot: string;
  readonly dataAssets: readonly ProjectDataAssetEntry[];
}> {
  const absoluteProjectPath = resolve(projectPath);
  let dataAssets: readonly ProjectDataAssetEntry[];
  if (preloadedDataAssets === undefined) {
    let manifestText: string;
    try {
      manifestText = await readBoundedUtf8File(absoluteProjectPath, MAX_PROJECT_MANIFEST_BYTES);
    } catch (error) {
      return fail(`Cannot read project manifest ${absoluteProjectPath}.`, error);
    }
    const profile = parseProjectProfile(manifestText, absoluteProjectPath);
    dataAssets = profile.dataAssets ?? [];
  } else {
    dataAssets = preloadedDataAssets;
  }
  let projectRoot: string;
  try {
    projectRoot = await realpath(dirname(absoluteProjectPath));
  } catch (error) {
    return fail(`Cannot resolve project directory ${dirname(absoluteProjectPath)}.`, error);
  }
  return {
    absoluteProjectPath,
    projectRoot,
    dataAssets,
  };
}

async function loadProjectDeciderAssetEntry(
  projectRoot: string,
  entry: ProjectDataAssetEntry,
  maxJsonNodes: number,
  aggregateNodeBudget: boolean,
  maxStringBytes = MAX_PROJECT_DATA_ASSET_BYTES,
): Promise<LoadedProjectDeciderAsset> {
  let assetPath: string;
  try {
    assetPath = resolve(projectRoot, ...entry.path.split('/'));
    const realAssetPath = await realpath(assetPath);
    if (!isWithin(projectRoot, realAssetPath)) {
      return fail(`Project data asset ${entry.id} resolves outside the project directory.`);
    }
    const info = await stat(realAssetPath);
    if (!info.isFile()) {
      return fail(`Project data asset ${entry.id} is not a regular file.`);
    }
    if (info.size !== entry.byteLength) {
      return fail(
        `Project data asset ${entry.id} byte length mismatch: manifest says ${entry.byteLength}, file has ${info.size}.`,
      );
    }
    assetPath = realAssetPath;
  } catch (error) {
    return fail(`Cannot resolve project data asset ${entry.id} at ${entry.path}.`, error);
  }

  let text: string;
  try {
    text = await readBoundedUtf8File(assetPath, entry.byteLength);
  } catch (error) {
    return fail(`Cannot read project data asset ${entry.id}.`, error);
  }
  const byteLength = Buffer.byteLength(text, 'utf8');
  if (byteLength !== entry.byteLength) {
    return fail(
      `Project data asset ${entry.id} byte length mismatch: manifest says ${entry.byteLength}, file has ${byteLength}.`,
    );
  }
  const digest = createHash('sha256').update(text, 'utf8').digest('hex');
  if (digest !== entry.sha256) {
    return fail(`Project data asset ${entry.id} SHA-256 mismatch.`);
  }

  let document: LosslessJsonValue;
  try {
    document = parseLosslessJson(text, {
      limits: {
        maxDecompressedBytes: MAX_PROJECT_DATA_ASSET_BYTES,
        maxJsonDepth: 128,
        maxJsonNodes,
        maxStringBytes,
      },
    });
  } catch (error) {
    if (
      aggregateNodeBudget &&
      error instanceof BlueprintDocumentError &&
      error.code === 'BPD1004' &&
      error.message === 'JSON node limit exceeded.'
    ) {
      throw new ProjectDeciderAssetBudgetError(
        `The shared Decider asset JSON-node budget of ${maxJsonNodes} nodes was exceeded while loading ${entry.id}.`,
      );
    }
    return fail(`Project data asset ${entry.id} is malformed or exceeds JSON limits.`, error);
  }
  return Object.freeze({ entry, filePath: assetPath, document });
}

function countJsonNodes(root: LosslessJsonValue): number {
  let count = 0;
  const pending: { readonly value: LosslessJsonValue; index: number }[] = [
    { value: root, index: -1 },
  ];
  while (pending.length > 0) {
    const frame = pending.at(-1)!;
    if (frame.index === -1) {
      count += 1;
      frame.index = 0;
      continue;
    }
    if (frame.value instanceof LosslessJsonArray && frame.index < frame.value.items.length) {
      pending.push({ value: frame.value.items[frame.index++]!, index: -1 });
    } else if (
      frame.value instanceof LosslessJsonObject &&
      frame.index < frame.value.entries.length
    ) {
      pending.push({ value: frame.value.entries[frame.index++]![1], index: -1 });
    } else {
      pending.pop();
    }
  }
  return count;
}

/** Loads one explicitly declared, bounded native Decider asset from a project manifest. */
export async function loadProjectDeciderAsset(
  projectPath: string,
  assetId: string,
): Promise<LoadedProjectDeciderAsset> {
  const project = await readProjectManifest(projectPath);
  const entry = project.dataAssets.find(({ id }) => id === assetId);
  if (entry === undefined) {
    return fail(
      `${project.absoluteProjectPath}: no declared data asset has ID ${JSON.stringify(assetId)}.`,
    );
  }
  return loadProjectDeciderAssetEntry(
    project.projectRoot,
    entry,
    MAX_ASSET_JSON_NODES,
    false,
    MAX_PROJECT_DATA_ASSET_BYTES,
  );
}

/** Load only literal Decider.fromAsset references found in the supplied project sources. */
export async function loadReferencedProjectDeciderAssets(
  projectPath: string | undefined,
  sources: readonly { readonly path: string; readonly text: string }[],
  options: ProjectDeciderAssetLoadOptions = {},
): Promise<ProjectDeciderAssetEnvironment> {
  if (projectPath === undefined) return Object.freeze({});
  const budget = resolveImportBudget(options.budget ?? {});
  const ids = new Set<string>();
  for (const source of sources) {
    const file = parseFile(source);
    const visit = (node: ts.Node): void => {
      const firstArgument =
        ts.isCallExpression(node) && node.arguments.length > 0 ? node.arguments[0] : undefined;
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Decider' &&
        node.expression.name.text === 'fromAsset' &&
        firstArgument !== undefined &&
        ts.isStringLiteral(firstArgument) &&
        firstArgument.text.length > 0
      ) {
        ids.add(firstArgument.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(file.ast);
  }
  if (ids.size === 0) return Object.freeze({});

  const assets = new Map<string, NativeDeciderAssetReference>();
  const errors = new Map<string, string>();
  let project: Awaited<ReturnType<typeof readProjectManifest>>;
  try {
    project = await readProjectManifest(projectPath, options.dataAssets);
  } catch (error) {
    for (const id of ids) errors.set(id, errorMessage(error));
    return Object.freeze({ nativeDeciderAssetErrors: errors });
  }

  const entriesById = new Map(project.dataAssets.map((entry) => [entry.id, entry] as const));
  const selected: ProjectDataAssetEntry[] = [];
  for (const id of ids) {
    const entry = entriesById.get(id);
    if (entry === undefined) {
      errors.set(
        id,
        `${project.absoluteProjectPath}: no declared data asset has ID ${JSON.stringify(id)}.`,
      );
    } else {
      selected.push(entry);
    }
  }

  const referencedBytes = selected.reduce((total, entry) => total + entry.byteLength, 0);
  if (referencedBytes > budget.maxReferencedBytes) {
    const message =
      `Referenced Decider assets declare ${referencedBytes} UTF-8 bytes, exceeding the ` +
      `shared import budget of ${budget.maxReferencedBytes} bytes.`;
    for (const entry of selected) errors.set(entry.id, message);
    return Object.freeze({ nativeDeciderAssetErrors: errors });
  }

  let remainingJsonNodes = budget.maxRetainedJsonNodes;
  for (const entry of selected) {
    if (remainingJsonNodes === 0) {
      errors.set(
        entry.id,
        `The shared Decider asset JSON-node budget of ${budget.maxRetainedJsonNodes} nodes was exhausted before loading ${entry.id}.`,
      );
      continue;
    }
    try {
      const loaded = await loadProjectDeciderAssetEntry(
        project.projectRoot,
        entry,
        remainingJsonNodes,
        true,
        budget.maxStringBytes,
      );
      assets.set(
        entry.id,
        Object.freeze({ id: entry.id, sha256: entry.sha256, document: loaded.document }),
      );
      remainingJsonNodes -= countJsonNodes(loaded.document);
    } catch (error) {
      errors.set(entry.id, errorMessage(error));
      if (error instanceof ProjectDeciderAssetBudgetError) remainingJsonNodes = 0;
    }
  }
  return Object.freeze({
    ...(assets.size === 0 ? {} : { nativeDeciderAssets: assets }),
    ...(errors.size === 0 ? {} : { nativeDeciderAssetErrors: errors }),
  });
}
