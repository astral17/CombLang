import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { parseLosslessJson, type LosslessJsonValue } from '@comblang/blueprint/document';

import { readBoundedUtf8File } from './blueprint-command.js';
import { MAX_PROJECT_DATA_ASSET_BYTES, parseProjectProfile } from './project-profile.js';
import { CliInputError } from './prototype-options.js';

const MAX_PROJECT_MANIFEST_BYTES = 1024 * 1024;
const MAX_ASSET_JSON_NODES = 5_000_000;

export interface LoadedProjectDeciderAsset {
  readonly entry: NonNullable<ReturnType<typeof parseProjectProfile>['dataAssets']>[number];
  readonly filePath: string;
  readonly document: LosslessJsonValue;
}

function fail(message: string, cause?: unknown): never {
  throw new CliInputError(
    'CLI1005',
    cause instanceof Error ? `${message} ${cause.message}` : message,
  );
}

function isWithin(root: string, target: string): boolean {
  const pathFromRoot = relative(root, target);
  return (
    pathFromRoot.length === 0 ||
    (!isAbsolute(pathFromRoot) && pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`))
  );
}

/** Loads one explicitly declared, bounded native Decider asset from a project manifest. */
export async function loadProjectDeciderAsset(
  projectPath: string,
  assetId: string,
): Promise<LoadedProjectDeciderAsset> {
  const absoluteProjectPath = resolve(projectPath);
  let manifestText: string;
  try {
    manifestText = await readBoundedUtf8File(absoluteProjectPath, MAX_PROJECT_MANIFEST_BYTES);
  } catch (error) {
    return fail(`Cannot read project manifest ${absoluteProjectPath}.`, error);
  }

  const profile = parseProjectProfile(manifestText, absoluteProjectPath);
  const entry = profile.dataAssets?.find(({ id }) => id === assetId);
  if (entry === undefined) {
    return fail(
      `${absoluteProjectPath}: no declared data asset has ID ${JSON.stringify(assetId)}.`,
    );
  }

  let projectRoot: string;
  let assetPath: string;
  try {
    projectRoot = await realpath(dirname(absoluteProjectPath));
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
        maxJsonNodes: MAX_ASSET_JSON_NODES,
        maxStringBytes: MAX_PROJECT_DATA_ASSET_BYTES,
      },
    });
  } catch (error) {
    return fail(`Project data asset ${entry.id} is malformed or exceeds JSON limits.`, error);
  }
  return Object.freeze({ entry, filePath: assetPath, document });
}
