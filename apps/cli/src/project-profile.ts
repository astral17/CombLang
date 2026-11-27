import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  parseLosslessJson,
} from '@comblang/blueprint/document';
import { CliInputError, type CompilationOptions } from './prototype-options.js';
import { parseDiagnosticPolicy, type DiagnosticPolicy } from '@comblang/shared';
import {
  validateNativeBlueprintHeaderMetadata,
  type NativeBlueprintHeaderMetadata,
} from '@comblang/compiler/blueprint-json';

export const MAX_PROJECT_DATA_ASSET_BYTES = 64 * 1024 * 1024;
export const MAX_PROJECT_NATIVE_DECIDER_DESCRIPTION_BYTES = 64 * 1024;

export interface ProjectDataAssetEntry {
  readonly id: string;
  readonly kind: 'native-decider-control-behavior';
  readonly version: 1;
  readonly path: string;
  readonly byteLength: number;
  /** Content identity and corruption check; this digest does not authenticate prototype trust. */
  readonly sha256: string;
  /** Optional native label applied to Decider instances that select this asset ID. */
  readonly playerDescription?: string;
}

export type ProjectBlueprintHeader = NativeBlueprintHeaderMetadata;

interface ProjectProfile {
  readonly schemaVersion: 1;
  readonly source: string;
  readonly tests?: string;
  readonly prototypes: { readonly path: string; readonly identity?: string };
  readonly diagnostics?: DiagnosticPolicy;
  readonly dataAssets?: readonly ProjectDataAssetEntry[];
  readonly blueprintHeader?: ProjectBlueprintHeader;
}

/** This v1 file is data only: no imports, executable config, or implicit parent search. */
export function parseProjectProfile(text: string, path: string): ProjectProfile {
  const invalid = (message: string): never => {
    throw new CliInputError('CLI1005', `${path}: ${message}`);
  };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid('Invalid project JSON.');
  }
  const object = (
    input: unknown,
    field: string,
    keys: readonly string[],
  ): Record<string, unknown> => {
    if (typeof input !== 'object' || input === null || Array.isArray(input))
      return invalid(`${field} must be an object.`);
    for (const key of Object.keys(input)) {
      if (!keys.includes(key)) invalid(`Unknown project field: ${field}.${key}.`);
    }
    return input as Record<string, unknown>;
  };
  const string = (input: unknown, field: string): string => {
    if (typeof input !== 'string' || input.trim().length === 0 || input.includes('\0'))
      return invalid(`${field} must be a non-empty string without NUL.`);
    return input;
  };
  const unicodeUtf8ByteLength = (input: string): number | undefined => {
    let bytes = 0;
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = input.charCodeAt(index + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return undefined;
        bytes += 4;
        index += 1;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return undefined;
      } else {
        bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
      }
    }
    return bytes;
  };
  const root = object(value, 'project', [
    'schemaVersion',
    'source',
    'tests',
    'prototypes',
    'diagnostics',
    'dataAssets',
    'blueprintHeader',
  ]);
  if (root.schemaVersion !== 1) invalid('Unsupported project schemaVersion; expected 1.');
  const prototypes = object(root.prototypes, 'prototypes', ['path', 'identity']);
  let diagnostics: DiagnosticPolicy | undefined;
  if (root.diagnostics !== undefined) {
    try {
      diagnostics = parseDiagnosticPolicy(root.diagnostics);
    } catch (error) {
      return invalid(
        `diagnostics is invalid: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  let dataAssets: readonly ProjectDataAssetEntry[] | undefined;
  if (root.dataAssets !== undefined) {
    if (!Array.isArray(root.dataAssets)) return invalid('dataAssets must be an array.');
    const assetEntries: readonly unknown[] = root.dataAssets;
    const ids = new Set<string>();
    dataAssets = assetEntries.map((value, index): ProjectDataAssetEntry => {
      const field = `dataAssets[${index}]`;
      const asset = object(value, field, [
        'id',
        'kind',
        'version',
        'path',
        'byteLength',
        'sha256',
        'playerDescription',
      ]);
      const id = string(asset.id, `${field}.id`);
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
        invalid(`${field}.id must be a simple identifier of at most 64 characters.`);
      }
      if (ids.has(id)) invalid(`Duplicate data asset ID: ${id}.`);
      ids.add(id);
      if (asset.kind !== 'native-decider-control-behavior') {
        invalid(`${field}.kind is unsupported.`);
      }
      if (asset.version !== 1) invalid(`${field}.version is unsupported; expected 1.`);
      const assetPath = string(asset.path, `${field}.path`);
      const segments = assetPath.split('/');
      if (
        assetPath.includes('\\') ||
        assetPath.startsWith('/') ||
        /^[A-Za-z]:/.test(assetPath) ||
        segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')
      ) {
        invalid(`${field}.path must be a normalized project-relative path.`);
      }
      const byteLength = asset.byteLength;
      if (
        typeof byteLength !== 'number' ||
        !Number.isSafeInteger(byteLength) ||
        byteLength < 1 ||
        byteLength > MAX_PROJECT_DATA_ASSET_BYTES
      ) {
        return invalid(
          `${field}.byteLength must be between 1 and ${MAX_PROJECT_DATA_ASSET_BYTES}.`,
        );
      }
      const sha256 = asset.sha256;
      if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
        return invalid(`${field}.sha256 must be 64 lowercase hexadecimal characters.`);
      }
      let playerDescription: string | undefined;
      if (asset.playerDescription !== undefined) {
        if (typeof asset.playerDescription !== 'string') {
          return invalid(`${field}.playerDescription must be a string.`);
        }
        const descriptionBytes = unicodeUtf8ByteLength(asset.playerDescription);
        if (descriptionBytes === undefined) {
          return invalid(`${field}.playerDescription must contain valid Unicode.`);
        }
        if (descriptionBytes > MAX_PROJECT_NATIVE_DECIDER_DESCRIPTION_BYTES) {
          return invalid(
            `${field}.playerDescription must be at most ${MAX_PROJECT_NATIVE_DECIDER_DESCRIPTION_BYTES} UTF-8 bytes.`,
          );
        }
        playerDescription = asset.playerDescription;
      }
      return {
        id,
        kind: 'native-decider-control-behavior',
        version: 1,
        path: assetPath,
        byteLength,
        sha256,
        ...(playerDescription === undefined ? {} : { playerDescription }),
      };
    });
  }
  let blueprintHeader: ProjectBlueprintHeader | undefined;
  if (root.blueprintHeader !== undefined) {
    try {
      blueprintHeader = validateNativeBlueprintHeaderMetadata(root.blueprintHeader);
      const document = parseLosslessJson(text);
      const header = document instanceof LosslessJsonObject && document.get('blueprintHeader');
      if (header instanceof LosslessJsonObject) {
        const version = header.get('version');
        if (version instanceof LosslessJsonNumber && version.toNumberIfExact() === undefined) {
          throw new TypeError('blueprintHeader.version must be an exact integer.');
        }
        const icons = header.get('icons');
        if (icons instanceof LosslessJsonArray) {
          for (const [index, icon] of icons.items.entries()) {
            const slot = icon instanceof LosslessJsonObject && icon.get('index');
            if (slot instanceof LosslessJsonNumber && slot.toNumberIfExact() === undefined) {
              throw new TypeError(
                `blueprintHeader.icons[${index}].index must be an exact integer.`,
              );
            }
          }
        }
      }
    } catch (error) {
      return invalid(
        `blueprintHeader is invalid: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    schemaVersion: 1,
    source: string(root.source, 'source'),
    ...(root.tests === undefined ? {} : { tests: string(root.tests, 'tests') }),
    prototypes: {
      path: string(prototypes.path, 'prototypes.path'),
      ...(prototypes.identity === undefined
        ? {}
        : { identity: string(prototypes.identity, 'prototypes.identity') }),
    },
    ...(diagnostics === undefined ? {} : { diagnostics }),
    ...(dataAssets === undefined ? {} : { dataAssets }),
    ...(blueprintHeader === undefined ? {} : { blueprintHeader }),
  };
}

export async function resolveProjectOptions(
  options: CompilationOptions,
  command: 'check' | 'test' | 'export' | 'parameters',
): Promise<CompilationOptions> {
  if (options.projectPath === undefined) return options;
  if (options.prototypePath !== undefined) {
    throw new CliInputError('CLI1001', 'Choose either --project or --prototypes, not both.');
  }
  const projectPath = resolve(options.projectPath);
  let text: string;
  try {
    text = await readFile(projectPath, 'utf8');
  } catch (error) {
    throw new CliInputError(
      'CLI1005',
      `Cannot read project ${projectPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const profile = parseProjectProfile(text, projectPath);
  if (
    profile.prototypes.identity !== undefined &&
    options.prototypeIdentity !== undefined &&
    profile.prototypes.identity !== options.prototypeIdentity
  ) {
    throw new CliInputError(
      'CLI1003',
      'The --prototype-identity option conflicts with the project pin; change the project file explicitly to select another identity.',
    );
  }
  const base = dirname(projectPath);
  let files = options.files;
  if (files.length === 0) {
    if (command === 'test' && profile.tests === undefined) {
      throw new CliInputError(
        'CLI1001',
        `${projectPath}: test requires a configured tests path or explicit source and test filenames.`,
      );
    }
    files = [
      resolve(base, profile.source),
      ...(command === 'test' ? [resolve(base, profile.tests!)] : []),
    ];
  }
  const prototypeIdentity = profile.prototypes.identity ?? options.prototypeIdentity;
  return {
    ...options,
    files,
    prototypePath: resolve(base, profile.prototypes.path),
    ...(prototypeIdentity === undefined ? {} : { prototypeIdentity }),
    projectDataAssets: profile.dataAssets ?? [],
    ...(profile.blueprintHeader === undefined
      ? {}
      : { projectBlueprintHeader: profile.blueprintHeader }),
    ...(profile.diagnostics === undefined ? {} : { diagnosticPolicy: profile.diagnostics }),
  };
}
