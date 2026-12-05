import {
  BlueprintImportAnalysisError,
  type BlueprintImportAnalysis,
} from '@comblang/blueprint/import-analysis';
import { DEFAULT_BLUEPRINT_CODEC_LIMITS } from '@comblang/blueprint/limits';
import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  type LosslessJsonValue,
} from '@comblang/blueprint/document';
import type { NetworkId, SourceSpan } from '@comblang/shared';
import { sourceFileId, sourceSpan } from '@comblang/shared';

import {
  analyzeCanonicalBlueprintImport,
  type CanonicalBlueprintImportResult,
  type CanonicalBlueprintImportDiagnostic,
  type CanonicalBlueprintImportEntity,
  type CanonicalBlueprintImportNotice,
  type BlueprintImportProfileMappingEntry,
} from './blueprint-import-canonical-families.js';
import { requiredBlueprintSourceNetworks } from './blueprint-import-required-networks.js';
import {
  blueprintOutputAliasStatement,
  planBlueprintOutputNetworks,
} from './blueprint-import-output-networks.js';
import {
  createBlueprintArithmeticExpressionPrinter,
  createBlueprintDeciderExpressionPrinter,
  createBlueprintSelectorExpressionPrinter,
  printBlueprintConstantExpression,
  type BlueprintImportSourcePrintOptions,
} from './blueprint-import-source.js';
import type {
  ArithmeticProducerConfig,
  DeciderProducerConfig,
  LogicalDeciderCondition,
  SelectorProducerConfig,
} from './ir.js';
import {
  resolveEntityReplayProfile,
  type TrustedEntityReplayContext,
} from './entity-replay-context.js';
import type { EntityLaneEndpoint, EntityProfile } from './entity.js';

export interface GenerateCanonicalBlueprintSourceOptions {
  readonly path: string;
  /** Leave all entities to automatic placement (including default direction). */
  readonly omitPlacement?: boolean;
  /** Rebuild circuit routes, retaining original network partitions and exact copper edges. */
  readonly rerouteCircuitWires?: boolean;
  /** Single-file importer can reuse unambiguous acyclic producer outputs. */
  readonly producerOwnedNetworks?: boolean;
  readonly signal?: AbortSignal;
  readonly maxEndpoints?: number;
  readonly maxSourceBytes?: number;
  readonly configurationRepresentations?: readonly BlueprintSourceConfigurationSelection[];
  /** Opt-in project import route for ordered native Decider assets. */
  readonly deciderAssetIds?: readonly {
    readonly entityNumber: number;
    readonly assetId: string;
  }[];
}

export type BlueprintSourceConfigurationRepresentation = 'checked' | 'raw';

export interface BlueprintSourceConfigurationSelection {
  readonly entityNumber: number;
  readonly representation: BlueprintSourceConfigurationRepresentation;
}

export interface BlueprintSourceAssemblyDiagnostic {
  readonly category:
    | 'unsupported-source-field'
    | 'unsupported-source-placement'
    | 'unsupported-source-configuration';
  readonly message: string;
  readonly path: string;
  readonly entityNumber?: number;
}

export interface BlueprintSourceRetainedMetadataNotice {
  readonly path: string;
  readonly message: string;
}

export interface BlueprintSourceNetworkCorrespondence {
  readonly network: NetworkId;
  readonly name: string;
  readonly declarationSpan: SourceSpan;
  readonly producerOutput?: Readonly<{ entityNumber: number; color: 'red' | 'green' }>;
}

export interface BlueprintSourceEntityCorrespondence {
  readonly entityNumber: number;
  readonly path: string;
  readonly name: string;
  readonly family:
    'constant' | 'arithmetic' | 'decider' | 'decider-asset' | 'selector' | 'ordinary';
  readonly configurationRepresentation?: BlueprintSourceConfigurationRepresentation;
  readonly configurationSpan?: SourceSpan;
  readonly constructionSpan: SourceSpan;
  /** Empty span immediately after construction when placement was intentionally omitted. */
  readonly placementSpan: SourceSpan;
  readonly attachmentSpans: readonly SourceSpan[];
}

export interface BlueprintSourceWireEndpointCorrespondence {
  readonly entityNumber: number;
  readonly connectorId: number;
  readonly selector: string;
}

export interface BlueprintSourceWireCorrespondence {
  readonly domain: 'circuit' | 'copper';
  /** Every original lossless wire path normalized into this idempotent bind. */
  readonly paths: readonly string[];
  readonly endpointA: BlueprintSourceWireEndpointCorrespondence;
  readonly endpointB: BlueprintSourceWireEndpointCorrespondence;
  readonly bindSpan: SourceSpan;
}

export interface BlueprintSourceCorrespondence {
  readonly networks: readonly BlueprintSourceNetworkCorrespondence[];
  readonly entities: readonly BlueprintSourceEntityCorrespondence[];
  readonly wires: readonly BlueprintSourceWireCorrespondence[];
}

export type CanonicalBlueprintSourceDiagnostic =
  CanonicalBlueprintImportDiagnostic | BlueprintSourceAssemblyDiagnostic;

export interface CompleteCanonicalBlueprintSource {
  readonly state: 'complete';
  readonly omitPlacement?: true;
  readonly rerouteCircuitWires?: true;
  readonly analysis: BlueprintImportAnalysis;
  readonly source: Readonly<{ path: string; text: string }>;
  readonly correspondence: BlueprintSourceCorrespondence;
  readonly diagnostics: readonly [];
  readonly retainedMetadata: readonly BlueprintSourceRetainedMetadataNotice[];
  readonly notices: readonly CanonicalBlueprintImportNotice[];
}

export interface BlockedCanonicalBlueprintSource {
  readonly state: 'blocked';
  readonly analysis: BlueprintImportAnalysis;
  readonly source: undefined;
  readonly correspondence: undefined;
  readonly diagnostics: readonly CanonicalBlueprintSourceDiagnostic[];
  readonly retainedMetadata: readonly BlueprintSourceRetainedMetadataNotice[];
}

export type CanonicalBlueprintSourceResult =
  CompleteCanonicalBlueprintSource | BlockedCanonicalBlueprintSource;

interface ResolvedOptions {
  readonly path: string;
  readonly omitPlacement: boolean;
  readonly rerouteCircuitWires: boolean;
  readonly producerOwnedNetworks: boolean;
  readonly signal: AbortSignal | undefined;
  readonly maxEndpoints: number | undefined;
  readonly maxSourceBytes: number;
  readonly configurationRepresentations:
    ReadonlyMap<number, BlueprintSourceConfigurationRepresentation> | undefined;
  readonly deciderAssetIds: ReadonlyMap<number, string> | undefined;
}

interface Placement {
  readonly entityNumber: number;
  readonly path: string;
  readonly x: number;
  readonly y: number;
  readonly direction: number;
}

interface PreparedWireEndpoint {
  readonly entityNumber: number;
  readonly connectorId: number;
  readonly selector: string;
}

interface PreparedWireBinding {
  readonly domain: 'circuit' | 'copper';
  readonly paths: readonly string[];
  readonly endpointA: PreparedWireEndpoint;
  readonly endpointB: PreparedWireEndpoint;
}

interface MutablePreparedWireBinding {
  readonly domain: 'circuit' | 'copper';
  readonly endpointA: PreparedWireEndpoint;
  readonly endpointB: PreparedWireEndpoint;
  readonly paths: string[];
}

const allowedOptionNames = new Set([
  'path',
  'omitPlacement',
  'rerouteCircuitWires',
  'producerOwnedNetworks',
  'signal',
  'maxEndpoints',
  'maxSourceBytes',
  'configurationRepresentations',
  'deciderAssetIds',
]);
const allowedRootNames = new Set([
  'entities',
  'wires',
  'item',
  'version',
  'label',
  'icons',
  'description',
]);
const retainedRootNames = ['item', 'version', 'label', 'icons', 'description'] as const;
const allowedEntityNames = new Set([
  'entity_number',
  'name',
  'position',
  'direction',
  'control_behavior',
]);
const combinatorEntityNames = new Set([
  'constant-combinator',
  'arithmetic-combinator',
  'decider-combinator',
  'selector-combinator',
]);
const unsupportedPhysicalEntityNames = new Set([
  'entity_id',
  'prototype',
  'placement',
  'connections',
  'connectors',
  'wires',
]);
const coordinateNames = ['x', 'y'] as const;
const utf8Encoder = new TextEncoder();
const identifierKeyPattern = /^[A-Za-z_$][\w$]*(?![\s\S])/;

function positiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function resolveOptions(options: GenerateCanonicalBlueprintSourceOptions): ResolvedOptions {
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
  ) {
    throw new TypeError('Blueprint source assembly options must be a plain object.');
  }

  let path: string | undefined;
  let omitPlacement = false;
  let rerouteCircuitWires = false;
  let producerOwnedNetworks = false;
  let signal: AbortSignal | undefined;
  let maxEndpoints: number | undefined;
  let maxSourceBytes = DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes;
  let configurationRepresentations:
    ReadonlyMap<number, BlueprintSourceConfigurationRepresentation> | undefined;
  let deciderAssetIds: ReadonlyMap<number, string> | undefined;
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || !allowedOptionNames.has(key)) {
      throw new TypeError(`Unknown blueprint source assembly option: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Blueprint source assembly option ${key} must be a data property.`);
    }
    if (key === 'path') {
      if (
        typeof descriptor.value !== 'string' ||
        descriptor.value.length === 0 ||
        descriptor.value.includes('\0')
      ) {
        throw new TypeError('path must be a nonempty string without NUL.');
      }
      path = descriptor.value;
    } else if (
      key === 'omitPlacement' ||
      key === 'rerouteCircuitWires' ||
      key === 'producerOwnedNetworks'
    ) {
      if (typeof descriptor.value !== 'boolean') throw new TypeError(`${key} must be a boolean.`);
      if (key === 'omitPlacement') omitPlacement = descriptor.value;
      else if (key === 'rerouteCircuitWires') rerouteCircuitWires = descriptor.value;
      else producerOwnedNetworks = descriptor.value;
    } else if (key === 'maxEndpoints') {
      if (descriptor.value !== undefined && !positiveSafeInteger(descriptor.value)) {
        throw new RangeError('maxEndpoints must be a positive safe integer.');
      }
      maxEndpoints = descriptor.value as number | undefined;
    } else if (key === 'maxSourceBytes') {
      if (!positiveSafeInteger(descriptor.value)) {
        throw new RangeError('maxSourceBytes must be a positive safe integer.');
      }
      maxSourceBytes = descriptor.value;
    } else if (key === 'configurationRepresentations') {
      if (!Array.isArray(descriptor.value)) {
        throw new TypeError('configurationRepresentations must be an array.');
      }
      const rows = new Map<number, BlueprintSourceConfigurationRepresentation>();
      for (let index = 0; index < descriptor.value.length; index += 1) {
        const candidate: unknown = descriptor.value[index];
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          Array.isArray(candidate) ||
          (Object.getPrototypeOf(candidate) !== Object.prototype &&
            Object.getPrototypeOf(candidate) !== null)
        ) {
          throw new TypeError(`configurationRepresentations[${index}] must be a plain object.`);
        }
        const keys = Reflect.ownKeys(candidate);
        if (
          keys.length !== 2 ||
          !keys.includes('entityNumber') ||
          !keys.includes('representation')
        ) {
          throw new TypeError(`configurationRepresentations[${index}] has invalid fields.`);
        }
        const entityNumberProperty = Object.getOwnPropertyDescriptor(candidate, 'entityNumber');
        const representationProperty = Object.getOwnPropertyDescriptor(candidate, 'representation');
        if (
          entityNumberProperty === undefined ||
          !('value' in entityNumberProperty) ||
          representationProperty === undefined ||
          !('value' in representationProperty)
        ) {
          throw new TypeError(`configurationRepresentations[${index}] must use data properties.`);
        }
        const entityNumber: unknown = entityNumberProperty.value;
        const representation: unknown = representationProperty.value;
        if (!positiveSafeInteger(entityNumber)) {
          throw new RangeError(
            `configurationRepresentations[${index}].entityNumber must be positive.`,
          );
        }
        if (representation !== 'checked' && representation !== 'raw') {
          throw new TypeError(
            `configurationRepresentations[${index}].representation must be checked or raw.`,
          );
        }
        if (rows.has(entityNumber)) {
          throw new TypeError(`Duplicate configuration representation for entity ${entityNumber}.`);
        }
        rows.set(entityNumber, representation);
      }
      configurationRepresentations = rows;
    } else if (key === 'deciderAssetIds') {
      if (!Array.isArray(descriptor.value)) {
        throw new TypeError('deciderAssetIds must be an array.');
      }
      const rows = new Map<number, string>();
      for (let index = 0; index < descriptor.value.length; index += 1) {
        const candidate: unknown = descriptor.value[index];
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          Array.isArray(candidate) ||
          (Object.getPrototypeOf(candidate) !== Object.prototype &&
            Object.getPrototypeOf(candidate) !== null)
        ) {
          throw new TypeError(`deciderAssetIds[${index}] must be a plain object.`);
        }
        const entityProperty = Object.getOwnPropertyDescriptor(candidate, 'entityNumber');
        const assetProperty = Object.getOwnPropertyDescriptor(candidate, 'assetId');
        if (
          Reflect.ownKeys(candidate).length !== 2 ||
          entityProperty === undefined ||
          !('value' in entityProperty) ||
          assetProperty === undefined ||
          !('value' in assetProperty)
        ) {
          throw new TypeError(`deciderAssetIds[${index}] must contain entityNumber and assetId.`);
        }
        if (!positiveSafeInteger(entityProperty.value)) {
          throw new RangeError(`deciderAssetIds[${index}].entityNumber must be positive.`);
        }
        if (
          typeof assetProperty.value !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(assetProperty.value)
        ) {
          throw new TypeError(`deciderAssetIds[${index}].assetId is invalid.`);
        }
        if (rows.has(entityProperty.value)) {
          throw new TypeError(`Duplicate Decider asset entity ${entityProperty.value}.`);
        }
        rows.set(entityProperty.value, assetProperty.value);
      }
      deciderAssetIds = rows;
    } else if (descriptor.value !== undefined) {
      const candidate: unknown = descriptor.value;
      if (
        typeof candidate !== 'object' ||
        candidate === null ||
        typeof (candidate as AbortSignal).aborted !== 'boolean'
      ) {
        throw new TypeError('signal must be an AbortSignal.');
      }
      signal = candidate as AbortSignal;
    }
  }
  if (path === undefined) throw new TypeError('path is required.');
  return {
    path,
    omitPlacement,
    rerouteCircuitWires,
    producerOwnedNetworks,
    signal,
    maxEndpoints,
    maxSourceBytes,
    configurationRepresentations,
    deciderAssetIds,
  };
}

function resolveConfigurationRepresentations(
  entities: readonly CanonicalBlueprintImportEntity[],
  selected: ResolvedOptions['configurationRepresentations'],
): ReadonlyMap<number, BlueprintSourceConfigurationRepresentation> {
  const ordinary = entities.filter(
    (entity): entity is Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }> =>
      entity.family === 'ordinary',
  );
  const ordinaryNumbers = new Set(ordinary.map(({ entityNumber }) => entityNumber));
  for (const entityNumber of selected?.keys() ?? []) {
    if (!ordinaryNumbers.has(entityNumber)) {
      throw new TypeError(
        `Configuration representation references non-ordinary or unknown entity ${entityNumber}.`,
      );
    }
  }
  const representations = new Map<number, BlueprintSourceConfigurationRepresentation>();
  for (const entity of ordinary) {
    const requested = selected?.get(entity.entityNumber);
    if (entity.structuralConstant === true) {
      if (requested === 'checked') {
        throw new TypeError(
          `Structural Constant entity ${entity.entityNumber} requires raw configuration.`,
        );
      }
      representations.set(entity.entityNumber, 'raw');
    } else if (requested !== undefined) {
      representations.set(entity.entityNumber, requested);
    } else if (selected === undefined) {
      representations.set(entity.entityNumber, 'checked');
    } else {
      throw new TypeError(
        `Configuration representation is missing ordinary entity ${entity.entityNumber}.`,
      );
    }
  }
  return representations;
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new BlueprintImportAnalysisError(
      'BPI1002',
      'Canonical blueprint source assembly was cancelled.',
    );
  }
}

function keyPath(path: string, key: string): string {
  return identifierKeyPattern.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function sourceDiagnostic(
  category: BlueprintSourceAssemblyDiagnostic['category'],
  path: string,
  message: string,
  entityNumber?: number,
): BlueprintSourceAssemblyDiagnostic {
  return Object.freeze({
    category,
    path,
    message,
    ...(entityNumber === undefined ? {} : { entityNumber }),
  });
}

function retainedMetadata(
  analysis: BlueprintImportAnalysis,
  signal: AbortSignal | undefined,
): readonly BlueprintSourceRetainedMetadataNotice[] {
  if (analysis.kind !== 'blueprint') return Object.freeze([]);
  const root = analysis.document.get('blueprint');
  if (!(root instanceof LosslessJsonObject)) return Object.freeze([]);
  const notices: BlueprintSourceRetainedMetadataNotice[] = [];
  for (const key of retainedRootNames) {
    checkAborted(signal);
    if (root.get(key) !== undefined) {
      notices.push(
        Object.freeze({
          path: `$.blueprint.${key}`,
          message: 'Retained in the original lossless document; not emitted as source.',
        }),
      );
    }
  }
  return Object.freeze(notices);
}

function exactFiniteNumber(value: LosslessJsonValue | undefined): number | undefined {
  if (!(value instanceof LosslessJsonNumber)) return undefined;
  const number = value.toNumberIfExact();
  return number !== undefined && Number.isFinite(number) ? number : undefined;
}

function validateOuterCoverage(
  analysis: BlueprintImportAnalysis,
  signal: AbortSignal | undefined,
  assetDeciderEntityNumbers: ReadonlySet<number>,
): {
  readonly diagnostics: readonly BlueprintSourceAssemblyDiagnostic[];
  readonly placements: readonly Placement[];
} {
  const diagnostics: BlueprintSourceAssemblyDiagnostic[] = [];
  const placements: Placement[] = [];
  if (analysis.kind !== 'blueprint') return { diagnostics, placements };

  const rootValue = analysis.document.get('blueprint');
  if (!(rootValue instanceof LosslessJsonObject)) return { diagnostics, placements };
  const rootPath = '$.blueprint';
  for (const [key] of rootValue.entries) {
    checkAborted(signal);
    if (!allowedRootNames.has(key)) {
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-field',
          keyPath(rootPath, key),
          `Blueprint root field ${key} is outside the literal-source subset and was retained only in the original document.`,
        ),
      );
    }
  }

  const rawEntities = rootValue.get('entities');
  if (!(rawEntities instanceof LosslessJsonArray)) return { diagnostics, placements };
  const inventoryByPath = new Map<
    string,
    NonNullable<BlueprintImportAnalysis['entities']>[number]
  >();
  for (const entity of analysis.entities ?? []) {
    checkAborted(signal);
    if (!inventoryByPath.has(entity.path)) inventoryByPath.set(entity.path, entity);
  }
  for (let index = 0; index < rawEntities.items.length; index += 1) {
    checkAborted(signal);
    const node = rawEntities.items[index];
    if (!(node instanceof LosslessJsonObject)) continue;
    const path = `${rootPath}.entities[${index}]`;
    const inventoryEntity = inventoryByPath.get(path);
    const rawEntityNumber = node.get('entity_number');
    const rawNumber =
      rawEntityNumber instanceof LosslessJsonNumber ? rawEntityNumber.toNumberIfExact() : undefined;
    const entityNumber =
      inventoryEntity?.entityNumber ??
      (rawNumber !== undefined && Number.isSafeInteger(rawNumber) && rawNumber > 0
        ? rawNumber
        : undefined);
    for (const [key] of node.entries) {
      checkAborted(signal);
      const ordinaryConfigurationField =
        inventoryEntity !== undefined &&
        !combinatorEntityNames.has(inventoryEntity.name) &&
        !unsupportedPhysicalEntityNames.has(key);
      const retainedAssetDescription =
        key === 'player_description' &&
        entityNumber !== undefined &&
        assetDeciderEntityNumbers.has(entityNumber);
      if (
        !allowedEntityNames.has(key) &&
        !ordinaryConfigurationField &&
        !retainedAssetDescription
      ) {
        diagnostics.push(
          sourceDiagnostic(
            'unsupported-source-field',
            keyPath(path, key),
            `Entity field ${key} is outside the literal-source subset and was retained only in the original document.`,
            entityNumber,
          ),
        );
      }
    }

    const positionPath = `${path}.position`;
    const positionValue = node.get('position');
    let valid = true;
    let x: number | undefined;
    let y: number | undefined;
    if (!(positionValue instanceof LosslessJsonObject)) {
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-placement',
          positionPath,
          'A lossless position object containing exactly x and y is required.',
          entityNumber,
        ),
      );
      valid = false;
    } else {
      for (const [key] of positionValue.entries) {
        checkAborted(signal);
        if (!(coordinateNames as readonly string[]).includes(key)) {
          diagnostics.push(
            sourceDiagnostic(
              'unsupported-source-placement',
              keyPath(positionPath, key),
              `Position field ${key} is outside the exact x/y placement subset.`,
              entityNumber,
            ),
          );
          valid = false;
        }
      }
      const coordinateValues: Record<(typeof coordinateNames)[number], number | undefined> = {
        x: undefined,
        y: undefined,
      };
      for (const coordinate of coordinateNames) {
        checkAborted(signal);
        const coordinateValue = positionValue.get(coordinate);
        const exact = exactFiniteNumber(coordinateValue);
        if (exact === undefined) {
          diagnostics.push(
            sourceDiagnostic(
              'unsupported-source-placement',
              `${positionPath}.${coordinate}`,
              `Position coordinate ${coordinate} must have a finite exactly representable numeric value.`,
              entityNumber,
            ),
          );
          valid = false;
        } else {
          coordinateValues[coordinate] = exact;
        }
      }
      x = coordinateValues.x;
      y = coordinateValues.y;
    }

    const directionValue = node.get('direction');
    const exactDirection = directionValue === undefined ? 0 : exactFiniteNumber(directionValue);
    if (
      exactDirection === undefined ||
      !Number.isInteger(exactDirection) ||
      exactDirection < 0 ||
      exactDirection > 15
    ) {
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-placement',
          `${path}.direction`,
          'Direction must be an exactly representable integer from 0 through 15 when present.',
          entityNumber,
        ),
      );
      valid = false;
    }
    if (
      valid &&
      inventoryEntity !== undefined &&
      x !== undefined &&
      y !== undefined &&
      exactDirection !== undefined
    ) {
      placements.push(
        Object.freeze({
          entityNumber: inventoryEntity.entityNumber,
          path,
          x,
          y,
          direction: exactDirection,
        }),
      );
    }
  }
  return { diagnostics: Object.freeze(diagnostics), placements: Object.freeze(placements) };
}

function numericLiteral(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

function appendOrdinaryFragment(
  builder: BoundedSourceBuilder,
  value: string,
  signal: AbortSignal | undefined,
): void {
  checkAborted(signal);
  builder.append(value);
}

function appendOrdinaryContainerStart(
  builder: BoundedSourceBuilder,
  opening: string,
  count: number,
  signal: AbortSignal | undefined,
): void {
  appendOrdinaryFragment(builder, opening, signal);
  if (count > 0) {
    appendOrdinaryFragment(builder, '\n', signal);
    builder.increaseIndent();
  }
}

function appendOrdinaryEntryStart(
  builder: BoundedSourceBuilder,
  index: number,
  signal: AbortSignal | undefined,
): void {
  if (index > 0) appendOrdinaryFragment(builder, ',', signal);
  if (index > 0) appendOrdinaryFragment(builder, '\n', signal);
  builder.appendIndent(signal);
}

function appendOrdinaryContainerEnd(
  builder: BoundedSourceBuilder,
  closing: string,
  count: number,
  signal: AbortSignal | undefined,
): void {
  if (count > 0) {
    appendOrdinaryFragment(builder, '\n', signal);
    builder.decreaseIndent();
    builder.appendIndent(signal);
  }
  appendOrdinaryFragment(builder, closing, signal);
}

function appendJsonStringSource(
  builder: BoundedSourceBuilder,
  value: string,
  signal: AbortSignal | undefined,
): void {
  const escapes = new Map<number, string>([
    [0x08, '\\b'],
    [0x09, '\\t'],
    [0x0a, '\\n'],
    [0x0c, '\\f'],
    [0x0d, '\\r'],
  ]);
  appendOrdinaryFragment(builder, '"', signal);
  let chunk = '';
  for (let index = 0; index < value.length; index += 1) {
    if ((index & 0xff) === 0) checkAborted(signal);
    const code = value.charCodeAt(index);
    if (code === 0x22) chunk += '\\"';
    else if (code === 0x5c) chunk += '\\\\';
    else if (code < 0x20) chunk += escapes.get(code) ?? `\\u${code.toString(16).padStart(4, '0')}`;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const low = value.charCodeAt(index + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        chunk += value[index]! + value[index + 1]!;
        index += 1;
      } else chunk += `\\u${code.toString(16).padStart(4, '0')}`;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      chunk += `\\u${code.toString(16).padStart(4, '0')}`;
    } else chunk += value[index]!;
    if (chunk.length >= 256) {
      appendOrdinaryFragment(builder, chunk, signal);
      chunk = '';
    }
  }
  if (chunk.length > 0) appendOrdinaryFragment(builder, chunk, signal);
  appendOrdinaryFragment(builder, '"', signal);
}

function appendOrdinaryConfigurationSource(
  builder: BoundedSourceBuilder,
  value: LosslessJsonValue,
  path: string,
  entityNumber: number,
  diagnostics: BlueprintSourceAssemblyDiagnostic[],
  signal: AbortSignal | undefined,
): boolean {
  checkAborted(signal);
  if (value === null) {
    appendOrdinaryFragment(builder, 'null', signal);
    return true;
  }
  if (typeof value === 'boolean') {
    appendOrdinaryFragment(builder, String(value), signal);
    return true;
  }
  if (typeof value === 'string') {
    appendJsonStringSource(builder, value, signal);
    return true;
  }
  if (value instanceof LosslessJsonNumber) {
    const exact = exactFiniteNumber(value);
    if (exact === undefined) {
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-configuration',
          path,
          'Ordinary Entity configuration contains a number that is not exactly representable by the source compiler.',
          entityNumber,
        ),
      );
      return false;
    }
    appendOrdinaryFragment(builder, numericLiteral(exact), signal);
    return true;
  }
  if (value instanceof LosslessJsonArray) {
    appendOrdinaryContainerStart(builder, '[', value.items.length, signal);
    for (let index = 0; index < value.items.length; index += 1) {
      checkAborted(signal);
      appendOrdinaryEntryStart(builder, index, signal);
      if (
        !appendOrdinaryConfigurationSource(
          builder,
          value.items[index]!,
          `${path}[${index}]`,
          entityNumber,
          diagnostics,
          signal,
        )
      )
        return false;
    }
    appendOrdinaryContainerEnd(builder, ']', value.items.length, signal);
    return true;
  }
  if (value instanceof LosslessJsonObject) {
    appendOrdinaryContainerStart(builder, '{', value.entries.length, signal);
    for (let index = 0; index < value.entries.length; index += 1) {
      checkAborted(signal);
      appendOrdinaryEntryStart(builder, index, signal);
      const [key, child] = value.entries[index]!;
      const childPath = identifierKeyPattern.test(key)
        ? `${path}.${key}`
        : `${path}[${JSON.stringify(key)}]`;
      appendOrdinaryFragment(builder, '[', signal);
      appendJsonStringSource(builder, key, signal);
      appendOrdinaryFragment(builder, ']: ', signal);
      if (
        !appendOrdinaryConfigurationSource(
          builder,
          child,
          childPath,
          entityNumber,
          diagnostics,
          signal,
        )
      )
        return false;
    }
    appendOrdinaryContainerEnd(builder, '}', value.entries.length, signal);
    return true;
  }
  return false;
}

function appendOrdinaryEntityConstructor(
  builder: BoundedSourceBuilder,
  entity: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>,
  representation: BlueprintSourceConfigurationRepresentation,
  fileId: SourceSpan['fileId'],
  diagnostics: BlueprintSourceAssemblyDiagnostic[],
  signal: AbortSignal | undefined,
): { readonly completed: boolean; readonly configurationSpan?: SourceSpan } {
  appendOrdinaryFragment(builder, 'Entity(', signal);
  appendJsonStringSource(builder, entity.nativeName, signal);
  let configurationSpan: SourceSpan | undefined;
  if (entity.configuration.entries.length > 0 || representation === 'raw') {
    appendOrdinaryFragment(builder, ', ', signal);
    const configurationStart = builder.offset;
    if (representation === 'raw') {
      appendOrdinaryContainerStart(builder, '{', 1, signal);
      appendOrdinaryEntryStart(builder, 0, signal);
      appendOrdinaryFragment(builder, 'raw: ', signal);
      if (
        !appendOrdinaryConfigurationSource(
          builder,
          entity.configuration,
          `${entity.path}.configuration`,
          entity.entityNumber,
          diagnostics,
          signal,
        )
      ) {
        return { completed: false };
      }
      appendOrdinaryContainerEnd(builder, '}', 1, signal);
    } else if (
      !appendOrdinaryConfigurationSource(
        builder,
        entity.configuration,
        `${entity.path}.configuration`,
        entity.entityNumber,
        diagnostics,
        signal,
      )
    ) {
      return { completed: false };
    }
    configurationSpan = builder.span(fileId, configurationStart);
  }
  appendOrdinaryFragment(builder, ')', signal);
  return {
    completed: true,
    ...(configurationSpan === undefined ? {} : { configurationSpan }),
  };
}

class BoundedSourceBuilder {
  readonly #parts: string[] = [];
  readonly #maxBytes: number;
  #bytes = 0;
  #offset = 0;
  #indentLevel = 0;

  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  get offset(): number {
    return this.#offset;
  }

  increaseIndent(): void {
    this.#indentLevel += 1;
  }

  decreaseIndent(): void {
    this.#indentLevel -= 1;
  }

  appendIndent(signal: AbortSignal | undefined): void {
    if (this.#indentLevel > 0) {
      checkAborted(signal);
      this.append('  '.repeat(this.#indentLevel));
    }
  }

  append(value: string): void {
    const bytes = utf8Encoder.encode(value).byteLength;
    if (bytes > this.#maxBytes - this.#bytes) {
      throw new RangeError(`Generated source exceeds maxSourceBytes (${this.#maxBytes}).`);
    }
    this.#parts.push(value);
    this.#bytes += bytes;
    this.#offset += value.length;
  }

  appendLine(value: string): void {
    this.append(value);
    this.append('\n');
  }

  span(fileId: SourceSpan['fileId'], start: number): SourceSpan {
    return Object.freeze(sourceSpan(fileId, start, this.#offset));
  }

  finish(): string {
    return this.#parts.join('');
  }
}

function constructorExpression(
  entity: CanonicalBlueprintImportEntity,
  arithmeticPrinter: ((configuration: ArithmeticProducerConfig) => string) | undefined,
  deciderPrinter: ((configuration: DeciderProducerConfig) => string) | undefined,
  selectorPrinter: ((configuration: SelectorProducerConfig) => string) | undefined,
  printOptions: BlueprintImportSourcePrintOptions,
  networkNames: ReadonlyMap<NetworkId, string>,
): string {
  if (entity.family === 'ordinary') {
    throw new Error('Ordinary Entity construction must use its lossless native configuration.');
  }
  if (entity.family === 'constant') {
    return printBlueprintConstantExpression(entity.configuration, {
      ...printOptions,
      conciseConstant: true,
    });
  }
  if (entity.family === 'arithmetic') {
    if (arithmeticPrinter === undefined) {
      throw new Error('Arithmetic source printer was not prepared for an Arithmetic entity.');
    }
    return arithmeticPrinter(entity.configuration);
  }
  if (entity.family === 'decider') {
    if (deciderPrinter === undefined) {
      throw new Error('Decider source printer was not prepared for a Decider entity.');
    }
    return deciderPrinter(entity.configuration);
  }
  if (entity.family === 'decider-asset') {
    const red = networkNames.get(entity.inputNetworks.red);
    const green = networkNames.get(entity.inputNetworks.green);
    if (red === undefined || green === undefined) {
      throw new Error('Asset-backed Decider input Networks are absent from source assembly.');
    }
    return `Decider.fromAsset(${JSON.stringify(entity.assetId)},${red},${green})`;
  }
  if (selectorPrinter === undefined) {
    throw new Error('Selector source printer was not prepared for a Selector entity.');
  }
  return selectorPrinter(entity.configuration);
}

function nativeConnectorId(
  profile: EntityProfile,
  endpoint: EntityLaneEndpoint,
): number | undefined {
  const connector = profile.connectors.find(({ key }) => key === endpoint.connector);
  return connector?.lanes.find(({ key }) => key === endpoint.lane)?.nativeEndpoint
    ?.nativeWireConnectorId;
}

function compareWireEndpoint(
  left: Pick<PreparedWireEndpoint, 'entityNumber' | 'connectorId'>,
  right: Pick<PreparedWireEndpoint, 'entityNumber' | 'connectorId'>,
): number {
  return left.entityNumber - right.entityNumber || left.connectorId - right.connectorId;
}

function physicalWireEdgeKey(
  left: Pick<PreparedWireEndpoint, 'entityNumber' | 'connectorId'>,
  right: Pick<PreparedWireEndpoint, 'entityNumber' | 'connectorId'>,
): string {
  const [first, second] = compareWireEndpoint(left, right) <= 0 ? [left, right] : [right, left];
  return `${first.entityNumber}:${first.connectorId}|${second.entityNumber}:${second.connectorId}`;
}

function physicalWireSelector(
  entity: CanonicalBlueprintImportEntity,
  connectorId: number,
  domain: 'circuit' | 'copper',
  context: TrustedEntityReplayContext,
): string | undefined {
  if (domain === 'copper') {
    if (entity.family !== 'ordinary') return undefined;
    const profile = resolveEntityReplayProfile(entity.profile, context);
    if (!profile.copperWireConnectorIds?.includes(connectorId as 5 | 6)) return undefined;
    if (profile.prototypeType === 'electric-pole' && connectorId === 5) return 'pole_copper';
    if (profile.prototypeType === 'power-switch') {
      if (connectorId === 5) return 'power_switch_left_copper';
      if (connectorId === 6) return 'power_switch_right_copper';
    }
    return undefined;
  }

  if (connectorId < 1 || connectorId > 4) return undefined;
  if (entity.family === 'ordinary') {
    const profile = resolveEntityReplayProfile(entity.profile, context);
    if (
      !profile.connectors.some((connector) =>
        connector.lanes.some((lane) => lane.nativeEndpoint?.nativeWireConnectorId === connectorId),
      )
    ) {
      return undefined;
    }
  } else if (entity.family === 'constant' && connectorId > 2) {
    return undefined;
  }
  if (connectorId === 1) return 'circuit_red';
  if (connectorId === 2) return 'circuit_green';
  if (connectorId === 3) return 'combinator_output_red';
  return 'combinator_output_green';
}

function prepareWireBindings(
  analysis: BlueprintImportAnalysis,
  bridge: CanonicalBlueprintImportResult,
  context: TrustedEntityReplayContext,
  signal: AbortSignal | undefined,
): {
  readonly bindings: readonly PreparedWireBinding[];
  readonly diagnostics: readonly BlueprintSourceAssemblyDiagnostic[];
} {
  if (analysis.wires === undefined) {
    return {
      bindings: Object.freeze([]),
      diagnostics: Object.freeze([
        sourceDiagnostic(
          'unsupported-source-configuration',
          '$.blueprint.wires',
          'The complete connectivity bridge has no original wire inventory to emit.',
        ),
      ]),
    };
  }
  const copperEdgeKeys = new Set(
    bridge.copperEdges.map(({ endpointA, endpointB }) => physicalWireEdgeKey(endpointA, endpointB)),
  );
  const entitiesByNumber = new Map(bridge.entities.map((entity) => [entity.entityNumber, entity]));
  const grouped = new Map<string, MutablePreparedWireBinding>();
  const diagnostics: BlueprintSourceAssemblyDiagnostic[] = [];
  for (const wire of analysis.wires) {
    checkAborted(signal);
    if (wire.entityReferences !== 'resolved') {
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-configuration',
          wire.path,
          'The original wire has unresolved entity references and cannot be emitted as a physical bind.',
        ),
      );
      continue;
    }
    const rawA = {
      entityNumber: wire.endpointA.entityNumber,
      connectorId: wire.endpointA.connectorId,
    };
    const rawB = {
      entityNumber: wire.endpointB.entityNumber,
      connectorId: wire.endpointB.connectorId,
    };
    const domain = copperEdgeKeys.has(physicalWireEdgeKey(rawA, rawB)) ? 'copper' : 'circuit';
    const entityA = entitiesByNumber.get(rawA.entityNumber);
    const entityB = entitiesByNumber.get(rawB.entityNumber);
    const selectorA =
      entityA === undefined
        ? undefined
        : physicalWireSelector(entityA, rawA.connectorId, domain, context);
    const selectorB =
      entityB === undefined
        ? undefined
        : physicalWireSelector(entityB, rawB.connectorId, domain, context);
    if (selectorA === undefined || selectorB === undefined) {
      const unresolved =
        selectorA === undefined
          ? { endpoint: wire.endpointA, entity: entityA }
          : { endpoint: wire.endpointB, entity: entityB };
      diagnostics.push(
        sourceDiagnostic(
          'unsupported-source-configuration',
          unresolved.endpoint.connectorPath,
          `The selected profile has no accepted ${domain} wire selector for native connector ${unresolved.endpoint.connectorId}.`,
          unresolved.entity?.entityNumber,
        ),
      );
      continue;
    }

    let endpointA: PreparedWireEndpoint = { ...rawA, selector: selectorA };
    let endpointB: PreparedWireEndpoint = { ...rawB, selector: selectorB };
    if (compareWireEndpoint(endpointA, endpointB) > 0) {
      [endpointA, endpointB] = [endpointB, endpointA];
    }
    const key = `${domain}|${physicalWireEdgeKey(endpointA, endpointB)}`;
    const existing = grouped.get(key);
    if (existing === undefined) {
      grouped.set(key, { domain, endpointA, endpointB, paths: [wire.path] });
    } else {
      existing.paths.push(wire.path);
    }
  }
  if (diagnostics.length > 0) {
    return { bindings: Object.freeze([]), diagnostics: Object.freeze(diagnostics) };
  }

  const bindings = [...grouped.values()];
  for (const binding of bindings) {
    checkAborted(signal);
    binding.paths.sort();
  }
  bindings.sort((left, right) => {
    checkAborted(signal);
    return (
      compareWireEndpoint(left.endpointA, right.endpointA) ||
      compareWireEndpoint(left.endpointB, right.endpointB) ||
      (left.domain < right.domain ? -1 : left.domain > right.domain ? 1 : 0)
    );
  });
  return { bindings: Object.freeze(bindings), diagnostics: Object.freeze([]) };
}

function ordinaryAttachmentStatement(
  entity: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>,
  profile: EntityProfile,
  entityName: string,
  networkNames: ReadonlyMap<NetworkId, string>,
): { readonly statement?: string; readonly path?: string; readonly message?: string } {
  if (entity.endpoints.length === 0) return {};
  const laneByConnectorId = new Map<number, EntityLaneEndpoint>();
  for (const connector of profile.connectors) {
    for (const lane of connector.lanes) {
      if (lane.nativeEndpoint !== undefined) {
        laneByConnectorId.set(lane.nativeEndpoint.nativeWireConnectorId, {
          connector: connector.key,
          lane: lane.key,
          color: lane.color,
        });
      }
    }
  }
  const rows = entity.endpoints.map((endpoint) => ({
    ...endpoint,
    lane: laneByConnectorId.get(endpoint.connectorId),
    networkName: networkNames.get(endpoint.network),
  }));
  if (rows.some(({ lane, networkName }) => lane === undefined || networkName === undefined)) {
    return {
      path: `${entity.path}.connections`,
      message: 'A physically wired endpoint has no exact callable Entity source mapping.',
    };
  }

  if (profile.sharedCallConnector !== undefined) {
    const networksByColor = new Map<'red' | 'green', string>();
    for (const row of rows) {
      if (row.lane!.connector !== profile.sharedCallConnector) {
        return {
          path: row.path,
          message: 'The trusted callable projection does not cover this physical endpoint.',
        };
      }
      const existing = networksByColor.get(row.color);
      if (existing !== undefined && existing !== row.networkName) {
        return {
          path: row.path,
          message:
            'One callable Entity invocation cannot represent two distinct Networks on the same color.',
        };
      }
      networksByColor.set(row.color, row.networkName!);
    }
    const args = (['red', 'green'] as const)
      .map((color) => networksByColor.get(color))
      .filter((name): name is string => name !== undefined);
    return { statement: `${entityName}(${args.join(',')});` };
  }

  if (profile.callProjection !== undefined) {
    const inputId = nativeConnectorId(profile, profile.callProjection.input);
    const outputId = nativeConnectorId(profile, profile.callProjection.output);
    if (inputId === undefined || outputId === undefined) {
      return {
        path: `${entity.path}.name`,
        message:
          'The trusted callable projection lacks exact native endpoints required for import.',
      };
    }
    const input = rows.find(({ connectorId }) => connectorId === inputId);
    const output = rows.find(({ connectorId }) => connectorId === outputId);
    const inputName = input?.networkName;
    const outputName = output?.networkName;
    if (
      input === undefined ||
      output === undefined ||
      inputName === undefined ||
      outputName === undefined ||
      rows.some(({ connectorId }) => connectorId !== inputId && connectorId !== outputId)
    ) {
      return {
        path: rows[0]!.path,
        message:
          'The wired endpoints do not contain the complete input/output callable projection.',
      };
    }
    return { statement: `${outputName} += ${entityName}(${inputName});` };
  }

  return {
    path: rows[0]!.path,
    message:
      'The trusted Entity profile does not authorize an existing callable attachment for its wired endpoints.',
  };
}

function selectorRepresentabilityRefusal(
  entity: Extract<CanonicalBlueprintImportEntity, { family: 'selector' }>,
): { readonly path: string; readonly message: string } | undefined {
  if (entity.configuration.operation === 'select' && Object.is(entity.configuration.index, -0)) {
    return {
      path: `${entity.path}.control_behavior.index_constant`,
      message: 'Negative zero in a Selector index cannot round-trip through source.',
    };
  }
  return undefined;
}

function deciderConditionRows(
  condition: LogicalDeciderCondition,
  rows: Extract<LogicalDeciderCondition, { kind: 'compare' }>[],
): void {
  if (condition.kind === 'compare') {
    rows.push(condition);
    return;
  }
  for (const child of condition.conditions) deciderConditionRows(child, rows);
}

function deciderRepresentabilityRefusal(
  entity: Extract<CanonicalBlueprintImportEntity, { family: 'decider' }>,
): { readonly path: string; readonly message: string } | undefined {
  const nativePath = `${entity.path}.control_behavior.decider_conditions`;
  const hasElseOutputs = Object.hasOwn(entity.configuration, 'elseOutputs');
  const elseOutputs = entity.configuration.elseOutputs;
  if (hasElseOutputs && elseOutputs?.length === 0) {
    return {
      path: `${nativePath}.else_outputs`,
      message: 'An explicitly present empty Decider else_outputs branch cannot round-trip.',
    };
  }
  if (entity.configuration.outputs.length + (elseOutputs?.length ?? 0) === 0) {
    return {
      path: `${nativePath}.outputs`,
      message: 'A Decider configuration without output rows cannot be represented in source.',
    };
  }

  const conditionRows: Extract<LogicalDeciderCondition, { kind: 'compare' }>[] = [];
  deciderConditionRows(entity.configuration.condition, conditionRows);
  for (let index = 0; index < conditionRows.length; index += 1) {
    const row = conditionRows[index]!;
    if (row.right.kind === 'constant' && Object.is(row.right.value, -0)) {
      return {
        path: `${nativePath}.conditions[${index}].constant`,
        message: 'Negative zero in a Decider condition cannot round-trip through source.',
      };
    }
  }

  for (const [branch, rows] of [
    ['outputs', entity.configuration.outputs],
    ['else_outputs', entity.configuration.elseOutputs ?? []],
  ] as const) {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      const path = `${nativePath}.${branch}[${index}]`;
      if (row.mode === 'copy' && row.input === undefined) {
        return {
          path,
          message:
            'A copied-count Decider output without an explicit input mask cannot round-trip.',
        };
      }
      if (row.mode === 'constant' && row.input !== undefined) {
        return {
          path,
          message: 'A masked constant-count Decider output cannot round-trip.',
        };
      }
      if (row.mode === 'constant' && Object.is(row.value, -0)) {
        return {
          path: `${path}.constant`,
          message: 'Negative zero in a Decider output cannot round-trip through source.',
        };
      }
    }
  }
  return undefined;
}

function sourceForNetworkColor(color: 'red' | 'green'): 'R' | 'G' {
  return color === 'red' ? 'R' : 'G';
}

/** Generates one complete literal source snapshot from the reviewed canonical family bridge. */
export function generateCanonicalBlueprintSource(
  analysis: BlueprintImportAnalysis,
  selections: readonly BlueprintImportProfileMappingEntry[],
  context: TrustedEntityReplayContext,
  options: GenerateCanonicalBlueprintSourceOptions,
): CanonicalBlueprintSourceResult {
  const resolved = resolveOptions(options);
  checkAborted(resolved.signal);
  const bridgeOptions = {
    ...(resolved.maxEndpoints === undefined ? {} : { maxEndpoints: resolved.maxEndpoints }),
    ...(resolved.signal === undefined ? {} : { signal: resolved.signal }),
    ...(resolved.deciderAssetIds === undefined
      ? {}
      : {
          deciderAssetIds: [...resolved.deciderAssetIds].map(([entityNumber, assetId]) => ({
            entityNumber,
            assetId,
          })),
        }),
  };
  const bridge = analyzeCanonicalBlueprintImport(analysis, selections, context, bridgeOptions);
  const retained = retainedMetadata(analysis, resolved.signal);
  const coverage = validateOuterCoverage(
    analysis,
    resolved.signal,
    new Set(resolved.deciderAssetIds?.keys() ?? []),
  );
  if (bridge.state === 'blocked' || coverage.diagnostics.length > 0) {
    const diagnostics: readonly CanonicalBlueprintSourceDiagnostic[] = Object.freeze([
      ...bridge.diagnostics,
      ...coverage.diagnostics,
    ]);
    return Object.freeze({
      state: 'blocked',
      analysis,
      source: undefined,
      correspondence: undefined,
      diagnostics,
      retainedMetadata: retained,
    });
  }
  const configurationRepresentations = resolveConfigurationRepresentations(
    bridge.entities,
    resolved.configurationRepresentations,
  );

  const sourceNetworkNames = new Map(
    bridge.networks.map(({ network }, index) => [network, `net${index + 1}`] as const),
  );
  const representabilityDiagnostics: BlueprintSourceAssemblyDiagnostic[] = [];
  const ordinaryAttachments = new Map<number, string | undefined>();
  for (const [index, entity] of bridge.entities.entries()) {
    checkAborted(resolved.signal);
    if (entity.family === 'ordinary') {
      const profile = resolveEntityReplayProfile(entity.profile, context);
      const attachment = ordinaryAttachmentStatement(
        entity,
        profile,
        `e${index + 1}`,
        sourceNetworkNames,
      );
      ordinaryAttachments.set(entity.entityNumber, attachment.statement);
      if (attachment.message !== undefined) {
        representabilityDiagnostics.push(
          sourceDiagnostic(
            'unsupported-source-configuration',
            attachment.path ?? `${entity.path}.connections`,
            attachment.message,
            entity.entityNumber,
          ),
        );
      }
      continue;
    }
    const refusal =
      entity.family === 'decider'
        ? deciderRepresentabilityRefusal(entity)
        : entity.family === 'selector'
          ? selectorRepresentabilityRefusal(entity)
          : undefined;
    if (refusal !== undefined) {
      representabilityDiagnostics.push(
        sourceDiagnostic(
          'unsupported-source-configuration',
          refusal.path,
          refusal.message,
          entity.entityNumber,
        ),
      );
    }
  }
  if (representabilityDiagnostics.length > 0) {
    return Object.freeze({
      state: 'blocked',
      analysis,
      source: undefined,
      correspondence: undefined,
      diagnostics: Object.freeze(representabilityDiagnostics),
      retainedMetadata: retained,
    });
  }

  const wirePreparation = prepareWireBindings(analysis, bridge, context, resolved.signal);
  if (wirePreparation.diagnostics.length > 0) {
    return Object.freeze({
      state: 'blocked',
      analysis,
      source: undefined,
      correspondence: undefined,
      diagnostics: wirePreparation.diagnostics,
      retainedMetadata: retained,
    });
  }

  const fileId = sourceFileId(resolved.path);
  const networkRows: BlueprintSourceNetworkCorrespondence[] = [];
  const entityRows: BlueprintSourceEntityCorrespondence[] = [];
  const wireRows: BlueprintSourceWireCorrespondence[] = [];
  const networkOrder: NetworkId[] = [];
  const networkOrdinals = new Map<NetworkId, number>();
  const requiredNetworks = requiredBlueprintSourceNetworks(bridge.entities, bridge.networks, () =>
    checkAborted(resolved.signal),
  );
  let hasArithmetic = false;
  let hasDecider = false;
  let hasSelector = false;
  for (let index = 0; index < bridge.networks.length; index += 1) {
    checkAborted(resolved.signal);
    const network = bridge.networks[index]!;
    networkOrder.push(network.network);
    networkOrdinals.set(network.network, index + 1);
  }
  for (const entity of bridge.entities) {
    checkAborted(resolved.signal);
    if (entity.family === 'arithmetic') hasArithmetic = true;
    if (entity.family === 'decider') hasDecider = true;
    if (entity.family === 'selector') hasSelector = true;
  }
  const printOptions: BlueprintImportSourcePrintOptions = {
    layout: 'multiline',
    shortNetworkNames: true,
    ...(resolved.signal === undefined ? {} : { signal: resolved.signal }),
  };
  const arithmeticPrinter = hasArithmetic
    ? createBlueprintArithmeticExpressionPrinter(networkOrder, printOptions)
    : undefined;
  const deciderPrinter = hasDecider
    ? createBlueprintDeciderExpressionPrinter(networkOrder, printOptions)
    : undefined;
  const selectorPrinter = hasSelector
    ? createBlueprintSelectorExpressionPrinter(networkOrder, printOptions)
    : undefined;

  const builder = new BoundedSourceBuilder(resolved.maxSourceBytes);
  const outputPlan =
    resolved.producerOwnedNetworks && resolved.deciderAssetIds === undefined
      ? planBlueprintOutputNetworks(bridge.entities, bridge.networks, () =>
          checkAborted(resolved.signal),
        )
      : undefined;
  const aliasNetworks = new Set(
    [...(outputPlan?.outputs.values() ?? [])].flatMap((ports) =>
      ports.map(({ network }) => network),
    ),
  );
  const networkNames = new Map<NetworkId, string>();
  for (const { network, component } of requiredNetworks) {
    checkAborted(resolved.signal);
    const ordinal = networkOrdinals.get(network);
    if (ordinal === undefined) {
      throw new Error('Required source Network is absent from the canonical inventory.');
    }
    const name = `net${ordinal}`;
    networkNames.set(network, name);
    if (aliasNetworks.has(network)) continue;
    const start = builder.offset;
    builder.append(`const ${name} = new Network<${sourceForNetworkColor(component.color)}>();`);
    const declarationSpan = builder.span(fileId, start);
    builder.append('\n');
    networkRows.push(
      Object.freeze({
        network,
        name,
        declarationSpan,
      }),
    );
  }

  const placementsByNumber = new Map(
    coverage.placements.map((placement) => [placement.entityNumber, placement] as const),
  );
  const entityNames = new Map<number, string>();
  for (const index of outputPlan?.order ?? bridge.entities.keys()) {
    checkAborted(resolved.signal);
    const entity = bridge.entities[index]!;
    const name = `e${index + 1}`;
    entityNames.set(entity.entityNumber, name);
    builder.append(`const ${name} = `);
    const constructionStart = builder.offset;
    let configurationSpan: SourceSpan | undefined;
    if (entity.family === 'ordinary') {
      const emitted = appendOrdinaryEntityConstructor(
        builder,
        entity,
        configurationRepresentations.get(entity.entityNumber)!,
        fileId,
        representabilityDiagnostics,
        resolved.signal,
      );
      if (!emitted.completed) {
        return Object.freeze({
          state: 'blocked',
          analysis,
          source: undefined,
          correspondence: undefined,
          diagnostics: Object.freeze(representabilityDiagnostics),
          retainedMetadata: retained,
        });
      }
      configurationSpan = emitted.configurationSpan;
    } else {
      let expression: string;
      try {
        expression = constructorExpression(
          entity,
          arithmeticPrinter,
          deciderPrinter,
          selectorPrinter,
          printOptions,
          networkNames,
        );
      } catch (error) {
        if (
          (entity.family !== 'decider' && entity.family !== 'selector') ||
          !(error instanceof TypeError)
        ) {
          throw error;
        }
        const family = entity.family === 'selector' ? 'Selector' : 'Decider';
        return Object.freeze({
          state: 'blocked',
          analysis,
          source: undefined,
          correspondence: undefined,
          diagnostics: Object.freeze([
            sourceDiagnostic(
              'unsupported-source-configuration',
              `${entity.path}.control_behavior`,
              `${family} configuration is not representable in literal source: ${error.message}`,
              entity.entityNumber,
            ),
          ]),
          retainedMetadata: retained,
        });
      }
      builder.append(expression);
    }
    const constructionSpan = builder.span(fileId, constructionStart);
    const placement = placementsByNumber.get(entity.entityNumber)!;
    const placementStart = builder.offset;
    if (!resolved.omitPlacement) {
      builder.append(
        `.at(${numericLiteral(placement.x)},${numericLiteral(placement.y)},${placement.direction})`,
      );
    }
    const placementSpan = builder.span(fileId, placementStart);
    builder.append(';\n');
    entityRows[index] = {
      entityNumber: entity.entityNumber,
      path: entity.path,
      name,
      family: entity.family,
      ...(entity.family === 'ordinary'
        ? {
            configurationRepresentation: configurationRepresentations.get(entity.entityNumber)!,
            ...(configurationSpan === undefined ? {} : { configurationSpan }),
          }
        : {}),
      constructionSpan,
      placementSpan,
      attachmentSpans: Object.freeze([]),
    };
    const outputs = outputPlan?.outputs.get(index);
    if (outputs !== undefined) {
      const ports = outputs.map((port) => ({ ...port, name: networkNames.get(port.network)! }));
      const start = builder.offset;
      builder.append(blueprintOutputAliasStatement(name, ports));
      const declarationSpan = builder.span(fileId, start);
      builder.append('\n');
      for (const { network, name: networkName, color } of ports) {
        networkRows.push(
          Object.freeze({
            network,
            name: networkName,
            declarationSpan,
            producerOutput: Object.freeze({ entityNumber: entity.entityNumber, color }),
          }),
        );
      }
    }
  }

  for (let index = 0; index < bridge.entities.length; index += 1) {
    checkAborted(resolved.signal);
    const entity = bridge.entities[index]!;
    const name = entityNames.get(entity.entityNumber)!;
    if (entity.family === 'ordinary') {
      const statement = ordinaryAttachments.get(entity.entityNumber);
      const spans: SourceSpan[] = [];
      if (statement !== undefined) {
        const start = builder.offset;
        builder.append(statement);
        spans.push(builder.span(fileId, start));
        builder.append('\n');
      }
      const existing = entityRows[index]!;
      entityRows[index] = Object.freeze({
        ...existing,
        attachmentSpans: Object.freeze(spans),
      });
      continue;
    }
    const outputs = entity.outputNetworks;
    if (outputPlan?.outputs.has(index)) {
      entityRows[index] = Object.freeze(entityRows[index]!);
      continue;
    }
    const redName = outputs.red === undefined ? undefined : networkNames.get(outputs.red);
    const greenName = outputs.green === undefined ? undefined : networkNames.get(outputs.green);
    const statements: string[] = [];
    if (redName !== undefined && greenName !== undefined) {
      statements.push(`to(${redName},${greenName}) += ${name};`);
    } else if (redName !== undefined) {
      statements.push(`${redName} += ${name};`);
    } else if (greenName !== undefined) {
      statements.push(`${greenName} += ${name};`);
    }
    const spans: SourceSpan[] = [];
    for (const statement of statements) {
      checkAborted(resolved.signal);
      const start = builder.offset;
      builder.append(statement);
      spans.push(builder.span(fileId, start));
      builder.append('\n');
    }
    const existing = entityRows[index]!;
    entityRows[index] = Object.freeze({
      ...existing,
      attachmentSpans: Object.freeze(spans),
    });
  }

  for (const binding of wirePreparation.bindings) {
    checkAborted(resolved.signal);
    if (binding.domain === 'circuit' && resolved.rerouteCircuitWires) continue;
    const entityAName = entityNames.get(binding.endpointA.entityNumber);
    const entityBName = entityNames.get(binding.endpointB.entityNumber);
    if (entityAName === undefined || entityBName === undefined) {
      throw new Error('A normalized physical wire endpoint has no generated Entity binding.');
    }
    const statement = `${entityAName}.bind('${binding.endpointA.selector}', ${entityBName}.port('${binding.endpointB.selector}'));`;
    const start = builder.offset;
    builder.append(statement);
    const bindSpan = builder.span(fileId, start);
    builder.append('\n');
    wireRows.push(
      Object.freeze({
        domain: binding.domain,
        paths: Object.freeze(binding.paths.slice()),
        endpointA: Object.freeze({
          entityNumber: binding.endpointA.entityNumber,
          connectorId: binding.endpointA.connectorId,
          selector: binding.endpointA.selector,
        }),
        endpointB: Object.freeze({
          entityNumber: binding.endpointB.entityNumber,
          connectorId: binding.endpointB.connectorId,
          selector: binding.endpointB.selector,
        }),
        bindSpan,
      }),
    );
  }

  const sourceText = builder.finish();
  networkRows.sort(
    (left, right) => networkOrdinals.get(left.network)! - networkOrdinals.get(right.network)!,
  );
  const correspondence: BlueprintSourceCorrespondence = Object.freeze({
    networks: Object.freeze(networkRows),
    entities: Object.freeze(entityRows),
    wires: Object.freeze(wireRows),
  });
  const diagnostics: readonly [] = Object.freeze([]);
  return Object.freeze({
    state: 'complete',
    ...(resolved.omitPlacement ? { omitPlacement: true as const } : {}),
    ...(resolved.rerouteCircuitWires ? { rerouteCircuitWires: true as const } : {}),
    analysis,
    source: Object.freeze({ path: resolved.path, text: sourceText }),
    correspondence,
    diagnostics,
    retainedMetadata: retained,
    notices: bridge.notices,
  });
}
