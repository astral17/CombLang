import { DEFAULT_BLUEPRINT_CODEC_LIMITS } from '@comblang/blueprint';
import { parseLosslessJson, stringifyLosslessJson } from '@comblang/blueprint/document';
import {
  type BlueprintExportAdvisory,
  type BlueprintJsonProjection,
  type BlueprintPresentationSidecar,
  type FactorioBlueprintJson,
} from '@comblang/compiler/blueprint-json';
import {
  exportSourceCompilationNativeBlueprintProjection,
  listSourceCompilationParameters,
  sourceCompilationBlueprintProjection,
  sourceCompilationCircuitWireReachProfiles,
  type LocalSourceCompilation,
} from '@comblang/runtime/source-compilation';
import type { CircuitProducerNode } from '@comblang/compiler/ir';
import type { SourceFileSnapshot } from '@comblang/language';
import type { Diagnostic } from '@comblang/shared';
import { emitNativeBlueprintJson } from '../../../packages/compiler/src/native-blueprint-emitter.js';
import { sourceCommentPreviewByOwner, sourceCommentOwnerId } from './source-comment-preview.js';

export interface BlueprintExportOptions {
  readonly parameters?: boolean;
  readonly includeSourceComments?: boolean;
  readonly includeCircuitWireReachAdvisories?: boolean;
  readonly label?: string;
}

export type BlueprintExportResult =
  | {
      readonly ok: true;
      readonly document: FactorioBlueprintJson;
      readonly advisories?: readonly BlueprintExportAdvisory[];
    }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export class BrowserBlueprintExportRequestError extends Error {
  readonly code = 'WP1005';
}

/** Descriptor-only ingress inspection and immutable snapshot before any profile awaits. */
export function readBlueprintExportOptions(request: {
  readonly blueprintExport?: BlueprintExportOptions;
}): BlueprintExportOptions | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(request, 'blueprintExport');
  if (descriptor === undefined) return undefined;
  if (!('value' in descriptor) || !descriptor.enumerable) {
    throw new BrowserBlueprintExportRequestError(
      '$.blueprintExport: expected an enumerable data property.',
    );
  }
  const value: unknown = descriptor.value;
  if (value === undefined) return undefined;
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new BrowserBlueprintExportRequestError(
      '$.blueprintExport: expected a plain data record.',
    );
  }
  const options: {
    parameters?: boolean;
    includeSourceComments?: boolean;
    includeCircuitWireReachAdvisories?: boolean;
    label?: string;
  } = {};
  for (const key of Reflect.ownKeys(value)) {
    if (
      key !== 'parameters' &&
      key !== 'includeSourceComments' &&
      key !== 'includeCircuitWireReachAdvisories' &&
      key !== 'label'
    ) {
      throw new BrowserBlueprintExportRequestError(
        `$.blueprintExport: unknown key ${String(key)}.`,
      );
    }
    const field = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in field) || !field.enumerable) {
      throw new BrowserBlueprintExportRequestError(
        `$.blueprintExport.${key}: expected an enumerable data property.`,
      );
    }
    const data: unknown = field.value;
    if (key === 'parameters') {
      if (typeof data !== 'boolean')
        throw new BrowserBlueprintExportRequestError(
          '$.blueprintExport.parameters: expected a boolean.',
        );
      options.parameters = data;
    } else if (key === 'includeSourceComments') {
      if (typeof data !== 'boolean')
        throw new BrowserBlueprintExportRequestError(
          '$.blueprintExport.includeSourceComments: expected a boolean.',
        );
      options.includeSourceComments = data;
    } else if (key === 'includeCircuitWireReachAdvisories') {
      if (typeof data !== 'boolean')
        throw new BrowserBlueprintExportRequestError(
          '$.blueprintExport.includeCircuitWireReachAdvisories: expected a boolean.',
        );
      options.includeCircuitWireReachAdvisories = data;
    } else {
      if (typeof data !== 'string')
        throw new BrowserBlueprintExportRequestError('$.blueprintExport.label: expected a string.');
      const maxBytes = DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes;
      if (data.length > maxBytes || new TextEncoder().encode(data).byteLength > maxBytes) {
        throw new BrowserBlueprintExportRequestError(
          `$.blueprintExport.label: exceeds the ${maxBytes}-byte limit.`,
        );
      }
      options.label = data;
    }
  }
  return Object.freeze(options);
}

/** Projects the owning local result; failures never invalidate its concrete compilation. */
export function exportCompiledSourceBlueprint(
  compilation: LocalSourceCompilation,
  options: BlueprintExportOptions,
  source: SourceFileSnapshot,
  concreteProjection?: BlueprintJsonProjection,
): BlueprintExportResult {
  const errors = compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error');
  if (errors.length > 0) return { ok: false, diagnostics: errors };
  try {
    const nativeParametersRequested =
      options.parameters === true && listSourceCompilationParameters(compilation).length > 0;
    if (!nativeParametersRequested && compilation.resolvedCircuit === undefined) {
      throw new Error('Compilation did not produce a resolved circuit for blueprint export.');
    }
    const reachProfiles = sourceCompilationCircuitWireReachProfiles(compilation);
    const nativeProjection = nativeParametersRequested
      ? exportSourceCompilationNativeBlueprintProjection(compilation, {
          label: options.label ?? 'CombLang generated circuit',
          maxDeciderConditionRows: 1024,
          ...(reachProfiles === undefined ? {} : { circuitWireReachProfiles: reachProfiles }),
          ...(options.includeCircuitWireReachAdvisories === true
            ? { reportUnknownReachStatus: true }
            : {}),
        })
      : undefined;
    const projectedConcrete =
      nativeProjection === undefined
        ? (concreteProjection ??
          sourceCompilationBlueprintProjection(compilation, compilation.resolvedCircuit!.ir, {
            ...(options.label === undefined ? {} : { label: options.label }),
            ...(options.includeCircuitWireReachAdvisories === true
              ? { reportUnknownReachStatus: true }
              : {}),
          }))
        : undefined;
    const blueprintProjection =
      projectedConcrete === undefined ||
      options.label === undefined ||
      projectedConcrete.blueprint.blueprint.label === options.label
        ? projectedConcrete
        : {
            ...projectedConcrete,
            blueprint: {
              ...projectedConcrete.blueprint,
              blueprint: { ...projectedConcrete.blueprint.blueprint, label: options.label },
            },
          };
    const document =
      nativeProjection === undefined
        ? blueprintProjection!.blueprint
        : emitNativeBlueprintJson(nativeProjection.fcir);
    const advisories = [
      ...(nativeProjection?.circuitWireReachAdvisories ??
        blueprintProjection?.circuitWireReachAdvisories ??
        []),
      ...(nativeProjection?.placementAdvisories ?? blueprintProjection?.placementAdvisories ?? []),
    ];
    const presentation = nativeProjection?.presentation ?? blueprintProjection!.presentation;
    const producers = nativeProjection?.producers ?? compilation.resolvedCircuit!.ir.producers;
    const exportedDocument =
      options.includeSourceComments === true
        ? annotateBlueprintSourceComments(
            document,
            presentation,
            producers,
            source,
            compilation.fileId,
          )
        : document;
    return {
      ok: true,
      document: exportedDocument,
      ...(advisories.length === 0 ? {} : { advisories }),
    };
  } catch (error) {
    return blueprintExportFailure(error);
  }
}

export function blueprintExportFailure(error: unknown): BlueprintExportResult {
  const typed =
    error instanceof Error
      ? (error as Error & Partial<Diagnostic> & { readonly path?: string })
      : undefined;
  const message = typed?.message ?? String(error);
  return {
    ok: false,
    diagnostics: [
      {
        code: typeof typed?.code === 'string' ? typed.code : 'BP1001',
        severity: 'error',
        message:
          typed?.path === undefined || message.startsWith(`${typed.path}:`)
            ? message
            : `${typed.path}: ${message}`,
        ...(typed?.span === undefined ? {} : { span: typed.span }),
        ...(typed?.related === undefined ? {} : { related: typed.related }),
      },
    ],
  };
}

/** Builds an isolated export result from an already-owned concrete projection. */
export function exportConcreteBlueprintWithSourceComments(
  document: FactorioBlueprintJson,
  presentation: BlueprintPresentationSidecar,
  producers: readonly CircuitProducerNode[],
  source: SourceFileSnapshot,
  fileId: LocalSourceCompilation['fileId'],
): BlueprintExportResult {
  try {
    return {
      ok: true,
      document: annotateBlueprintSourceComments(document, presentation, producers, source, fileId),
    };
  } catch (error) {
    return blueprintExportFailure(error);
  }
}

interface JsonStringSize {
  readonly contentBytes: number;
  readonly quotedBytes: number;
}

function jsonStringSize(value: string, path: string): JsonStringSize {
  let contentBytes = 0;
  let quotedBytes = 2;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new Error(`${path}: contains an unpaired high surrogate.`);
      }
      index += 1;
      contentBytes += 4;
      quotedBytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error(`${path}: contains an unpaired low surrogate.`);
    } else {
      const bytes = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
      contentBytes += bytes;
      if (code === 0x22 || code === 0x5c) quotedBytes += 2;
      else if (code === 0x08 || code === 0x0c || code === 0x0a || code === 0x0d || code === 0x09)
        quotedBytes += 2;
      else if (code < 0x20) quotedBytes += 6;
      else quotedBytes += bytes;
    }
  }
  return { contentBytes, quotedBytes };
}

interface JsonBudget {
  readonly emittedBytes: number;
  readonly stringBytes: number;
  readonly nodes: number;
}

function measureJsonBudget(root: unknown): JsonBudget {
  let emittedBytes = 0;
  let stringBytes = 0;
  let nodes = 0;
  const visit = (value: unknown, path: string, depth: number, inArray = false): void => {
    nodes += 1;
    if (nodes > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxJsonNodes) {
      throw new Error(`${path}: exceeds the JSON node limit.`);
    }
    if (value === null) {
      emittedBytes += 4;
      return;
    }
    if (typeof value === 'string') {
      const size = jsonStringSize(value, path);
      emittedBytes += size.quotedBytes;
      stringBytes += size.contentBytes;
      return;
    }
    if (typeof value === 'boolean') {
      emittedBytes += value ? 4 : 5;
      return;
    }
    if (typeof value === 'number') {
      emittedBytes += (JSON.stringify(value) ?? 'null').length;
      return;
    }
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
      if (!inArray) throw new Error(`${path}: blueprint value is not JSON serializable.`);
      emittedBytes += 4;
      return;
    }
    if (typeof value !== 'object') {
      throw new Error(`${path}: blueprint value is not JSON serializable.`);
    }

    const childDepth = depth + 1;
    if (childDepth > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxJsonDepth) {
      throw new Error(`${path}: exceeds the JSON depth limit.`);
    }
    if (Array.isArray(value)) {
      emittedBytes += 2;
      for (let index = 0; index < value.length; index += 1) {
        if (index > 0) emittedBytes += 1;
        visit(value[index], `${path}[${index}]`, childDepth, true);
      }
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(`${path}: blueprint object must be a plain JSON record.`);
    }
    emittedBytes += 2;
    let first = true;
    for (const key of Object.keys(value)) {
      const member = (value as Record<string, unknown>)[key];
      if (member === undefined || typeof member === 'function' || typeof member === 'symbol')
        continue;
      if (!first) emittedBytes += 1;
      first = false;
      const keySize = jsonStringSize(key, path);
      emittedBytes += keySize.quotedBytes + 1;
      stringBytes += keySize.contentBytes;
      visit(member, `${path}.${key}`, childDepth);
    }
  };
  visit(root, '$', 0);
  return { emittedBytes, stringBytes, nodes };
}

/** Adds only uniquely associated plain-text comments using the owners of this exact projection. */
export function annotateBlueprintSourceComments(
  document: FactorioBlueprintJson,
  presentation: BlueprintPresentationSidecar,
  producers: readonly CircuitProducerNode[],
  source: SourceFileSnapshot,
  fileId: LocalSourceCompilation['fileId'],
): FactorioBlueprintJson {
  const comments = sourceCommentPreviewByOwner(source.text, fileId, producers, source.path);
  if (comments.size === 0) return document;

  const producersById = new Map(producers.map((producer) => [String(producer.id), producer]));
  const presentationByNumber = new Map(
    presentation.entities.map((entity) => [entity.entityNumber, entity]),
  );
  const commentSizes = new Map<string, JsonStringSize>();
  const annotations = new Map<number, { readonly description: string; readonly path: string }>();
  const entities = document.blueprint.entities;
  entities.forEach((value, index) => {
    const entityNumber = value.entity_number;
    if (
      typeof entityNumber !== 'number' ||
      !Number.isSafeInteger(entityNumber) ||
      Object.prototype.hasOwnProperty.call(value, 'player_description')
    ) {
      return;
    }
    const projectedEntity = presentationByNumber.get(entityNumber);
    if (projectedEntity === undefined) return;

    const descriptions = new Set<string>();
    for (const owner of projectedEntity.owners) {
      if (owner.kind !== 'producer') continue;
      const producer = producersById.get(String(owner.producerId));
      if (producer === undefined) continue;
      const description = comments.get(sourceCommentOwnerId(producer));
      if (description !== undefined) descriptions.add(description);
    }
    if (descriptions.size !== 1) return;
    const description = descriptions.values().next().value as string;
    const path = `$.blueprint.entities[entity_number=${entityNumber}].player_description`;
    let size = commentSizes.get(description);
    if (size === undefined) {
      size = jsonStringSize(description, path);
      commentSizes.set(description, size);
    }
    if (size.contentBytes > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes) {
      throw new Error(
        `${path}: exceeds the ${DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes}-byte limit.`,
      );
    }
    annotations.set(index, { description, path });
  });
  if (annotations.size === 0) return document;

  const maxDocumentBytes = Math.min(
    DEFAULT_BLUEPRINT_CODEC_LIMITS.maxDecompressedBytes,
    DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes,
  );
  const baseBudget = measureJsonBudget(document);
  let projectedJsonBytes = baseBudget.emittedBytes;
  if (projectedJsonBytes > maxDocumentBytes) {
    throw new Error(`$.blueprint: exceeds the ${maxDocumentBytes}-byte JSON document limit.`);
  }
  let projectedStringBytes = baseBudget.stringBytes;
  if (projectedStringBytes > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes) {
    throw new Error(
      `$.blueprint: exceeds the ${DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes}-byte JSON string limit.`,
    );
  }
  const descriptionKey = 'player_description';
  const descriptionKeySize = jsonStringSize(descriptionKey, '$.blueprint.entities');
  let projectedNodes = baseBudget.nodes;
  for (const [index, annotation] of annotations) {
    const entity = entities[index]!;
    const descriptionSize = commentSizes.get(annotation.description)!;
    const hasMembers = Object.keys(entity).some((key) => {
      const value = (entity as Record<string, unknown>)[key];
      return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
    });
    projectedJsonBytes +=
      (hasMembers ? 1 : 0) + descriptionKeySize.quotedBytes + 1 + descriptionSize.quotedBytes;
    if (projectedJsonBytes > maxDocumentBytes) {
      throw new Error(
        `${annotation.path}: annotated blueprint exceeds the ${maxDocumentBytes}-byte JSON document limit.`,
      );
    }
    projectedStringBytes += descriptionKeySize.contentBytes + descriptionSize.contentBytes;
    if (projectedStringBytes > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes) {
      throw new Error(
        `${annotation.path}: annotated blueprint exceeds the ${DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes}-byte JSON string limit.`,
      );
    }
    projectedNodes += 1;
    if (projectedNodes > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxJsonNodes) {
      throw new Error(`${annotation.path}: annotated blueprint exceeds the JSON node limit.`);
    }
  }

  const annotatedEntities = entities.map((value, index) => {
    const annotation = annotations.get(index);
    return annotation === undefined
      ? value
      : { ...value, player_description: annotation.description };
  });

  const annotated: FactorioBlueprintJson = {
    blueprint: { ...document.blueprint, entities: annotatedEntities },
  };
  // Check the same JSON string and emitted-byte budgets used by the blueprint codec.
  stringifyLosslessJson(parseLosslessJson(JSON.stringify(annotated)));
  return annotated;
}
