import type {
  BlueprintImportAnalysis,
  BlueprintImportCoverageNotice,
  BlueprintImportDiagnostic,
  BlueprintImportEntity,
} from '@comblang/blueprint/import-analysis';
import { BlueprintImportAnalysisError } from '@comblang/blueprint/import-analysis';
import {
  analyzeBlueprintConnectivity,
  type BlueprintCopperConnectivityEdge,
  type BlueprintCopperEndpointMapping,
  type BlueprintConnectivityComponent,
  type BlueprintConnectivityDiagnostic,
  type BlueprintEndpointMapping,
} from '@comblang/blueprint/import-connectivity';
import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  type LosslessJsonValue,
} from '@comblang/blueprint/document';
import type { ConstantConfiguration } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import type { EntityProfile, EntityProfileRef } from './entity.js';

import {
  decodeBlueprintArithmeticControlBehavior,
  type BlueprintArithmeticImportDiagnostic,
} from './blueprint-import-arithmetic.js';
import {
  decodeBlueprintConstantControlBehavior,
  type BlueprintConstantImportDiagnostic,
} from './blueprint-import-constant.js';
import {
  decodeBlueprintDeciderControlBehavior,
  decodeBlueprintDeciderOrderedControlBehavior,
  blueprintDeciderOrderedUsesNetwork,
  blueprintDeciderAssetOrderedBudgets,
  type BlueprintDeciderImportDiagnostic,
} from './blueprint-import-decider.js';
import {
  decodeBlueprintSelectorControlBehavior,
  type BlueprintSelectorImportDiagnostic,
} from './blueprint-import-selector.js';
import {
  resolveEntityReplayProfile,
  type TrustedEntityReplayContext,
} from './entity-replay-context.js';
import type {
  ArithmeticProducerConfig,
  CircuitProducerNode,
  DeciderProducerConfig,
  SelectorProducerConfig,
} from './ir.js';
import { producerInputNetworkIds } from './producer-network-references.js';
import type { ProducerId } from '@comblang/shared';

export interface BlueprintImportProfileMappingEntry {
  readonly entityNumber: number;
  readonly profile: EntityProfileRef;
}

export interface BlueprintImportProfileMappingOptions {
  readonly maxEndpoints?: number;
  readonly signal?: AbortSignal;
  /** Explicit project-only route for validated large Decider control behaviors. */
  readonly deciderAssetIds?: readonly {
    readonly entityNumber: number;
    readonly assetId: string;
  }[];
}

export interface CanonicalBlueprintImportCoverageDiagnostic {
  readonly category:
    | 'missing-profile-selection'
    | 'unsupported-canonical-family'
    | 'canonical-family-mismatch'
    | 'ambiguous-canonical-profile'
    | 'unsupported-unread-arithmetic-input'
    | 'unsupported-unread-decider-input'
    | 'unsupported-ordinary-field'
    | 'unsupported-ordinary-configuration';
  readonly message: string;
  readonly path: string;
  readonly entityNumber: number;
  readonly relatedPath?: string;
}

export type CanonicalBlueprintImportDiagnostic =
  | BlueprintImportDiagnostic
  | BlueprintImportCoverageNotice
  | BlueprintConnectivityDiagnostic
  | BlueprintConstantImportDiagnostic
  | BlueprintArithmeticImportDiagnostic
  | BlueprintDeciderImportDiagnostic
  | BlueprintSelectorImportDiagnostic
  | CanonicalBlueprintImportCoverageDiagnostic;

export interface CanonicalBlueprintImportNotice {
  readonly category: 'structural-configuration-preserved';
  readonly message: string;
  readonly path: string;
  readonly entityNumber: number;
}

export interface CanonicalBlueprintImportNetwork {
  readonly network: NetworkId;
  readonly component: BlueprintConnectivityComponent;
}

export interface CanonicalConstantBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'constant';
  readonly configuration: ConstantConfiguration;
  readonly outputNetworks: Readonly<{ readonly red?: NetworkId; readonly green?: NetworkId }>;
}

export interface CanonicalArithmeticBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'arithmetic';
  readonly configuration: ArithmeticProducerConfig;
  readonly inputNetworks: Readonly<{ readonly red: NetworkId; readonly green: NetworkId }>;
  readonly outputNetworks: Readonly<{ readonly red?: NetworkId; readonly green?: NetworkId }>;
}

export interface CanonicalDeciderBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'decider';
  readonly configuration: DeciderProducerConfig;
  readonly inputNetworks: Readonly<{ readonly red: NetworkId; readonly green: NetworkId }>;
  readonly outputNetworks: Readonly<{ readonly red?: NetworkId; readonly green?: NetworkId }>;
}

export interface CanonicalDeciderAssetBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'decider-asset';
  readonly assetId: string;
  readonly inputNetworks: Readonly<{ readonly red: NetworkId; readonly green: NetworkId }>;
  readonly outputNetworks: Readonly<{ readonly red?: NetworkId; readonly green?: NetworkId }>;
}

export interface CanonicalSelectorBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'selector';
  readonly configuration: SelectorProducerConfig;
  readonly inputNetworks: Readonly<{ readonly red: NetworkId; readonly green: NetworkId }>;
  readonly outputNetworks: Readonly<{ readonly red?: NetworkId; readonly green?: NetworkId }>;
}

export interface CanonicalOrdinaryBlueprintImportEntity {
  readonly entityNumber: number;
  readonly path: string;
  readonly family: 'ordinary';
  readonly nativeName: string;
  readonly profile: EntityProfileRef;
  /** True only for an isolated sparse Constant retained as raw native configuration. */
  readonly structuralConstant?: true;
  /** Bounded native configuration with compiler-owned identity and placement removed. */
  readonly configuration: LosslessJsonObject;
  /** Only exact, physically wired profile endpoints are listed. */
  readonly endpoints: readonly {
    readonly connectorId: number;
    readonly color: 'red' | 'green';
    readonly network: NetworkId;
    readonly path: string;
  }[];
}

export type CanonicalBlueprintImportEntity =
  | CanonicalConstantBlueprintImportEntity
  | CanonicalArithmeticBlueprintImportEntity
  | CanonicalDeciderBlueprintImportEntity
  | CanonicalDeciderAssetBlueprintImportEntity
  | CanonicalSelectorBlueprintImportEntity
  | CanonicalOrdinaryBlueprintImportEntity;

export interface CanonicalBlueprintImportResult {
  readonly state: 'complete' | 'blocked';
  readonly analysis: BlueprintImportAnalysis;
  readonly components: readonly BlueprintConnectivityComponent[];
  readonly copperEdges: readonly BlueprintCopperConnectivityEdge[];
  readonly networks: readonly CanonicalBlueprintImportNetwork[];
  readonly entities: readonly CanonicalBlueprintImportEntity[];
  readonly diagnostics: readonly CanonicalBlueprintImportDiagnostic[];
  readonly notices: readonly CanonicalBlueprintImportNotice[];
}

interface ResolvedOptions {
  readonly maxEndpoints: number;
  readonly signal: AbortSignal | undefined;
  readonly deciderAssetIds: ReadonlyMap<number, string> | undefined;
}

interface SelectedFamily {
  readonly entity: BlueprintImportEntity;
  readonly family: 'constant' | 'arithmetic' | 'decider' | 'selector' | 'ordinary';
  readonly profile: EntityProfile;
  readonly ordinaryConfiguration?: LosslessJsonObject;
  readonly structuralConstant?: true;
  readonly constantConfiguration?: ConstantConfiguration;
}

const defaultMaxEndpoints = 100_000;
const allowedOptionNames = new Set(['maxEndpoints', 'signal', 'deciderAssetIds']);
const allowedSelectionNames = new Set(['entityNumber', 'profile']);
const emptyComponents: readonly BlueprintConnectivityComponent[] = Object.freeze([]);
const emptyCopperEdges: readonly BlueprintCopperConnectivityEdge[] = Object.freeze([]);
const emptyNetworks: readonly CanonicalBlueprintImportNetwork[] = Object.freeze([]);
const emptyEntities: readonly CanonicalBlueprintImportEntity[] = Object.freeze([]);
const emptyNotices: readonly CanonicalBlueprintImportNotice[] = Object.freeze([]);
const sourceIdentityFields = new Set(['entity_number', 'name', 'position', 'direction']);
const unsupportedPhysicalFields = new Set([
  'entity_id',
  'prototype',
  'placement',
  'connections',
  'connectors',
  'wires',
]);

function positiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function resolveOptions(
  options: BlueprintImportProfileMappingOptions | undefined,
): ResolvedOptions {
  if (options === undefined)
    return { maxEndpoints: defaultMaxEndpoints, signal: undefined, deciderAssetIds: undefined };
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
  ) {
    throw new TypeError('Blueprint canonical family options must be a plain object.');
  }

  let maxEndpoints = defaultMaxEndpoints;
  let signal: AbortSignal | undefined;
  let deciderAssetIds: Map<number, string> | undefined;
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || !allowedOptionNames.has(key)) {
      throw new TypeError(`Unknown blueprint canonical family option: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Blueprint canonical family option ${key} must be a data property.`);
    }
    if (key === 'maxEndpoints') {
      if (!positiveSafeInteger(descriptor.value)) {
        throw new RangeError('maxEndpoints must be a positive safe integer.');
      }
      maxEndpoints = descriptor.value;
    } else if (key === 'deciderAssetIds') {
      if (!Array.isArray(descriptor.value)) {
        throw new TypeError('deciderAssetIds must be an array.');
      }
      const rows = new Map<number, string>();
      for (let index = 0; index < descriptor.value.length; index += 1) {
        const row: unknown = descriptor.value[index];
        if (
          typeof row !== 'object' ||
          row === null ||
          Array.isArray(row) ||
          (Object.getPrototypeOf(row) !== Object.prototype && Object.getPrototypeOf(row) !== null)
        ) {
          throw new TypeError(`deciderAssetIds[${index}] must be a plain object.`);
        }
        const entity = Object.getOwnPropertyDescriptor(row, 'entityNumber');
        const asset = Object.getOwnPropertyDescriptor(row, 'assetId');
        if (
          Reflect.ownKeys(row).length !== 2 ||
          entity === undefined ||
          !('value' in entity) ||
          asset === undefined ||
          !('value' in asset)
        ) {
          throw new TypeError(`deciderAssetIds[${index}] must contain entityNumber and assetId.`);
        }
        if (!positiveSafeInteger(entity.value)) {
          throw new RangeError(`deciderAssetIds[${index}].entityNumber must be positive.`);
        }
        if (
          typeof asset.value !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(asset.value)
        ) {
          throw new TypeError(`deciderAssetIds[${index}].assetId is invalid.`);
        }
        if (rows.has(entity.value)) {
          throw new TypeError(`Duplicate Decider asset entity ${entity.value}.`);
        }
        rows.set(entity.value, asset.value);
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
  return { maxEndpoints, signal, deciderAssetIds };
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new BlueprintImportAnalysisError(
      'BPI1002',
      'Canonical blueprint import analysis was cancelled.',
    );
  }
}

function coverage(
  category: CanonicalBlueprintImportCoverageDiagnostic['category'],
  message: string,
  path: string,
  entityNumber: number,
  relatedPath?: string,
): CanonicalBlueprintImportCoverageDiagnostic {
  return Object.freeze({
    category,
    message,
    path,
    entityNumber,
    ...(relatedPath === undefined ? {} : { relatedPath }),
  });
}

function blocked(
  analysis: BlueprintImportAnalysis,
  diagnostics: readonly CanonicalBlueprintImportDiagnostic[],
): CanonicalBlueprintImportResult {
  return Object.freeze({
    state: 'blocked',
    analysis,
    components: emptyComponents,
    copperEdges: emptyCopperEdges,
    networks: emptyNetworks,
    entities: emptyEntities,
    diagnostics: Object.freeze(diagnostics.slice()),
    notices: emptyNotices,
  });
}

function complete(
  analysis: BlueprintImportAnalysis,
  components: readonly BlueprintConnectivityComponent[],
  copperEdges: readonly BlueprintCopperConnectivityEdge[],
  networks: readonly CanonicalBlueprintImportNetwork[],
  entities: readonly CanonicalBlueprintImportEntity[],
  notices: readonly CanonicalBlueprintImportNotice[] = emptyNotices,
): CanonicalBlueprintImportResult {
  return Object.freeze({
    state: 'complete',
    analysis,
    components: Object.freeze(components.slice()),
    copperEdges: Object.freeze(copperEdges.slice()),
    networks: Object.freeze(networks.slice()),
    entities: Object.freeze(entities.slice()),
    diagnostics: Object.freeze([]),
    notices: Object.freeze(notices.slice()),
  });
}

function completeInventory(
  analysis: BlueprintImportAnalysis,
): analysis is BlueprintImportAnalysis & {
  readonly kind: 'blueprint';
  readonly entities: readonly BlueprintImportEntity[];
  readonly wires: NonNullable<BlueprintImportAnalysis['wires']>;
} {
  return (
    analysis.kind === 'blueprint' &&
    analysis.entities !== undefined &&
    analysis.wires !== undefined &&
    !analysis.partial &&
    analysis.diagnostics.length === 0 &&
    analysis.coverage.length === 0
  );
}

function validateSelections(
  selections: readonly BlueprintImportProfileMappingEntry[],
  maxEndpoints: number,
  signal: AbortSignal | undefined,
): readonly { readonly entityNumber: number; readonly profile: unknown }[] {
  if (!Array.isArray(selections)) {
    throw new TypeError('Blueprint profile mapping entries must be an array.');
  }
  if (selections.length > maxEndpoints) {
    throw new RangeError(`Blueprint profile mapping entry limit exceeded (${maxEndpoints}).`);
  }
  const seen = new Set<number>();
  const result: { entityNumber: number; profile: unknown }[] = [];
  for (let index = 0; index < selections.length; index += 1) {
    checkAborted(signal);
    const candidate: unknown = selections[index];
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      Array.isArray(candidate) ||
      (Object.getPrototypeOf(candidate) !== Object.prototype &&
        Object.getPrototypeOf(candidate) !== null)
    ) {
      throw new TypeError(`Blueprint profile mapping entry ${index} must be a plain object.`);
    }
    let entityNumber: unknown;
    let profile: unknown;
    let hasEntityNumber = false;
    let hasProfile = false;
    for (const key of Reflect.ownKeys(candidate)) {
      if (typeof key !== 'string' || !allowedSelectionNames.has(key)) {
        throw new TypeError(`Blueprint profile mapping entry ${index} has an unknown field.`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      if (descriptor === undefined || !('value' in descriptor)) {
        throw new TypeError(
          `Blueprint profile mapping entry ${index}.${key} must be a data property.`,
        );
      }
      if (key === 'entityNumber') {
        entityNumber = descriptor.value;
        hasEntityNumber = true;
      } else {
        profile = descriptor.value;
        hasProfile = true;
      }
    }
    if (!hasEntityNumber || !positiveSafeInteger(entityNumber)) {
      throw new TypeError(
        `Blueprint profile mapping entry ${index}.entityNumber must be a positive safe integer.`,
      );
    }
    if (!hasProfile) {
      throw new TypeError(`Blueprint profile mapping entry ${index}.profile is required.`);
    }
    if (seen.has(entityNumber)) {
      throw new TypeError(`Duplicate blueprint entity_number ${entityNumber} in profile mappings.`);
    }
    seen.add(entityNumber);
    result.push({ entityNumber, profile });
  }
  return result;
}

function endpointKey(entityNumber: number, connectorId: number): string {
  return `${entityNumber}:${connectorId}`;
}

function networkRef(
  entityNumber: number,
  connectorId: number,
  ids: ReadonlyMap<string, NetworkId>,
): NetworkId {
  const network = ids.get(endpointKey(entityNumber, connectorId));
  if (network === undefined) {
    throw new Error('Complete connectivity result omitted an explicitly mapped endpoint.');
  }
  return network;
}

function addMapping(
  mappings: BlueprintEndpointMapping[],
  copperMappings: BlueprintCopperEndpointMapping[],
  entityNumber: number,
  connectorId: number,
  color: 'red' | 'green',
  maxEndpoints: number,
): void {
  if (mappings.length + copperMappings.length >= maxEndpoints) {
    throw new BlueprintImportAnalysisError(
      'BPI1001',
      `Blueprint canonical endpoint limit exceeded (${maxEndpoints}).`,
      { path: '$.endpointMappings' },
    );
  }
  mappings.push(Object.freeze({ entityNumber, connectorId, color }));
}

function addCopperMapping(
  mappings: BlueprintEndpointMapping[],
  copperMappings: BlueprintCopperEndpointMapping[],
  entityNumber: number,
  connectorId: 5 | 6,
  maxEndpoints: number,
): void {
  if (mappings.length + copperMappings.length >= maxEndpoints) {
    throw new BlueprintImportAnalysisError(
      'BPI1001',
      `Blueprint canonical endpoint limit exceeded (${maxEndpoints}).`,
      { path: '$.endpointMappings' },
    );
  }
  copperMappings.push(Object.freeze({ entityNumber, connectorId }));
}

function selectedCopperEndpointMappings(
  entityNumber: number,
  profile: EntityProfile,
  wiredEndpoints: ReadonlySet<string>,
  maxEndpoints: number,
  mappings: BlueprintEndpointMapping[],
  copperMappings: BlueprintCopperEndpointMapping[],
): void {
  for (const connectorId of profile.copperWireConnectorIds ?? []) {
    if (!hasWiredEndpoint(entityNumber, connectorId, wiredEndpoints)) continue;
    addCopperMapping(mappings, copperMappings, entityNumber, connectorId, maxEndpoints);
  }
}

function selectedEndpointMappings(
  family: Exclude<SelectedFamily['family'], 'ordinary'>,
  entityNumber: number,
  maxEndpoints: number,
  mappings: BlueprintEndpointMapping[],
  copperMappings: BlueprintCopperEndpointMapping[],
): void {
  if (family === 'constant') {
    addMapping(mappings, copperMappings, entityNumber, 1, 'red', maxEndpoints);
    addMapping(mappings, copperMappings, entityNumber, 2, 'green', maxEndpoints);
  } else {
    addMapping(mappings, copperMappings, entityNumber, 1, 'red', maxEndpoints);
    addMapping(mappings, copperMappings, entityNumber, 2, 'green', maxEndpoints);
    addMapping(mappings, copperMappings, entityNumber, 3, 'red', maxEndpoints);
    addMapping(mappings, copperMappings, entityNumber, 4, 'green', maxEndpoints);
  }
}

function ordinaryConfiguration(
  entity: BlueprintImportEntity,
  diagnostics: CanonicalBlueprintImportDiagnostic[],
  signal: AbortSignal | undefined,
): LosslessJsonObject {
  const entries: [string, LosslessJsonValue][] = [];
  for (const [key, value] of entity.node.entries) {
    checkAborted(signal);
    if (sourceIdentityFields.has(key)) continue;
    if (unsupportedPhysicalFields.has(key)) {
      diagnostics.push(
        coverage(
          'unsupported-ordinary-field',
          `Entity field ${key} contains compiler-owned identity or physical topology and cannot be reconstructed as ordinary configuration.`,
          `${entity.path}.${key}`,
          entity.entityNumber,
        ),
      );
      continue;
    }
    entries.push([key, value]);
  }
  const configuration = new LosslessJsonObject(entries);
  return configuration;
}

function profileFamily(entity: BlueprintImportEntity):
  | {
      readonly family: Exclude<SelectedFamily['family'], 'ordinary'>;
      readonly prototypeKey: string;
      readonly prototypeType: string;
    }
  | undefined {
  if (entity.name === 'constant-combinator') {
    return {
      family: 'constant',
      prototypeKey: 'entity:constant-combinator',
      prototypeType: 'constant-combinator',
    };
  }
  if (entity.name === 'arithmetic-combinator') {
    return {
      family: 'arithmetic',
      prototypeKey: 'entity:arithmetic-combinator',
      prototypeType: 'arithmetic-combinator',
    };
  }
  if (entity.name === 'decider-combinator') {
    return {
      family: 'decider',
      prototypeKey: 'entity:decider-combinator',
      prototypeType: 'decider-combinator',
    };
  }
  if (entity.name === 'selector-combinator') {
    return {
      family: 'selector',
      prototypeKey: 'entity:selector-combinator',
      prototypeType: 'selector-combinator',
    };
  }
  return undefined;
}

function addNetworkReference(
  entityNumber: number,
  connectorId: number,
  ids: Map<string, NetworkId>,
  network: NetworkId,
): void {
  ids.set(endpointKey(entityNumber, connectorId), network);
}

function addWireEndpointPath(
  paths: Map<string, string>,
  entityNumber: number,
  connectorId: number,
  path: string,
): void {
  const key = endpointKey(entityNumber, connectorId);
  if (!paths.has(key)) paths.set(key, path);
}

function arithmeticOperandContains(
  configuration: ArithmeticProducerConfig,
  network: NetworkId,
): boolean {
  const operands = [configuration.left, configuration.right];
  for (const operand of operands) {
    if (operand.kind === 'constant') continue;
    if (operand.refKind === 'single') {
      if (operand.network === network) return true;
    } else if (operand.networks[0] === network || operand.networks[1] === network) {
      return true;
    }
  }
  return false;
}

function deciderInputNetworks(configuration: DeciderProducerConfig): readonly NetworkId[] {
  const producer: CircuitProducerNode = {
    id: 'producer:blueprint-import-decider-inputs' as ProducerId,
    kind: 'decider',
    config: configuration,
    destinations: [],
    provenance: { instancePath: [], expansionStack: [] },
  };
  return producerInputNetworkIds(producer);
}

function hasWiredEndpoint(
  entityNumber: number,
  connectorId: number,
  wiredEndpoints: ReadonlySet<string>,
): boolean {
  return wiredEndpoints.has(endpointKey(entityNumber, connectorId));
}

/** Bridges complete raw blueprint inventory to existing connectivity and inverse decoders only. */
export function analyzeCanonicalBlueprintImport(
  analysis: BlueprintImportAnalysis,
  selections: readonly BlueprintImportProfileMappingEntry[],
  context: TrustedEntityReplayContext,
  options?: BlueprintImportProfileMappingOptions,
): CanonicalBlueprintImportResult {
  const resolvedOptions = resolveOptions(options);
  checkAborted(resolvedOptions.signal);
  const connectivityOptions = {
    maxEndpoints: resolvedOptions.maxEndpoints,
    ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
  };

  if (!completeInventory(analysis)) {
    const connectivity = analyzeBlueprintConnectivity(analysis, [], connectivityOptions);
    return blocked(analysis, connectivity.diagnostics);
  }

  const validatedSelections = validateSelections(
    selections,
    resolvedOptions.maxEndpoints,
    resolvedOptions.signal,
  );
  const entitiesByNumber = new Map<number, BlueprintImportEntity>();
  for (const entity of analysis.entities) {
    checkAborted(resolvedOptions.signal);
    if (entitiesByNumber.has(entity.entityNumber)) {
      return blocked(analysis, [
        coverage(
          'canonical-family-mismatch',
          `The structural inventory contains an ambiguous entity_number ${entity.entityNumber}.`,
          entity.path,
          entity.entityNumber,
        ),
      ]);
    }
    entitiesByNumber.set(entity.entityNumber, entity);
  }
  for (const entityNumber of resolvedOptions.deciderAssetIds?.keys() ?? []) {
    const entity = entitiesByNumber.get(entityNumber);
    if (entity === undefined || entity.name !== 'decider-combinator') {
      throw new TypeError(
        `Decider asset selection references non-Decider entity_number ${entityNumber}.`,
      );
    }
  }

  const selectedByNumber = new Map<number, { readonly profile: unknown; readonly index: number }>();
  for (let index = 0; index < validatedSelections.length; index += 1) {
    checkAborted(resolvedOptions.signal);
    const selection = validatedSelections[index]!;
    if (!entitiesByNumber.has(selection.entityNumber)) {
      throw new TypeError(
        `Blueprint profile selection references entity_number ${selection.entityNumber} absent from the inventory.`,
      );
    }
    selectedByNumber.set(selection.entityNumber, { profile: selection.profile, index });
  }

  const profileCounts = new Map<string, number>();
  for (const profile of context.profiles) {
    checkAborted(resolvedOptions.signal);
    const prototypeKey = profile.ref.prototypeKey;
    profileCounts.set(prototypeKey, (profileCounts.get(prototypeKey) ?? 0) + 1);
  }

  const diagnostics: CanonicalBlueprintImportDiagnostic[] = [];
  const notices: CanonicalBlueprintImportNotice[] = [];
  const selectedFamilies: SelectedFamily[] = [];
  const mappings: BlueprintEndpointMapping[] = [];
  const copperMappings: BlueprintCopperEndpointMapping[] = [];
  const wiredEndpoints = new Set<string>();
  const wireEndpointPaths = new Map<string, string>();
  const wiredEntityPaths = new Map<number, string>();
  for (const wire of analysis.wires) {
    checkAborted(resolvedOptions.signal);
    for (const endpoint of [wire.endpointA, wire.endpointB]) {
      const key = endpointKey(endpoint.entityNumber, endpoint.connectorId);
      wiredEndpoints.add(key);
      if (!wiredEntityPaths.has(endpoint.entityNumber)) {
        wiredEntityPaths.set(endpoint.entityNumber, endpoint.connectorPath);
      }
      addWireEndpointPath(
        wireEndpointPaths,
        endpoint.entityNumber,
        endpoint.connectorId,
        endpoint.connectorPath,
      );
    }
  }

  for (const entity of analysis.entities) {
    checkAborted(resolvedOptions.signal);
    const selected = selectedByNumber.get(entity.entityNumber);
    if (selected === undefined) {
      diagnostics.push(
        coverage(
          'missing-profile-selection',
          `No trusted canonical profile was selected for entity ${entity.entityNumber}.`,
          `${entity.path}.name`,
          entity.entityNumber,
        ),
      );
      continue;
    }

    const profile = resolveEntityReplayProfile(selected.profile, context);
    const family = profileFamily(entity);
    if (family === undefined) {
      const prototypeKey = `entity:${entity.name}`;
      if ((profileCounts.get(prototypeKey) ?? 0) > 1) {
        diagnostics.push(
          coverage(
            'ambiguous-canonical-profile',
            `The trusted replay context contains multiple profiles with the exact key ${prototypeKey}.`,
            `${entity.path}.name`,
            entity.entityNumber,
            `$.entries[${selected.index}].profile`,
          ),
        );
        continue;
      }
      if (profile.ref.prototypeKey !== prototypeKey) {
        diagnostics.push(
          coverage(
            'canonical-family-mismatch',
            `The selected trusted profile must have the exact prototype key ${prototypeKey}.`,
            `${entity.path}.name`,
            entity.entityNumber,
            `$.entries[${selected.index}].profile`,
          ),
        );
        continue;
      }
      const configuration = ordinaryConfiguration(entity, diagnostics, resolvedOptions.signal);
      selectedFamilies.push({
        entity,
        family: 'ordinary',
        profile,
        ordinaryConfiguration: configuration,
      });
      for (const connector of profile.connectors) {
        checkAborted(resolvedOptions.signal);
        for (const lane of connector.lanes) {
          checkAborted(resolvedOptions.signal);
          const nativeEndpoint = lane.nativeEndpoint;
          if (
            nativeEndpoint !== undefined &&
            wiredEndpoints.has(
              endpointKey(entity.entityNumber, nativeEndpoint.nativeWireConnectorId),
            )
          ) {
            addMapping(
              mappings,
              copperMappings,
              entity.entityNumber,
              nativeEndpoint.nativeWireConnectorId,
              nativeEndpoint.endpoint.color,
              resolvedOptions.maxEndpoints,
            );
          }
        }
      }
      selectedCopperEndpointMappings(
        entity.entityNumber,
        profile,
        wiredEndpoints,
        resolvedOptions.maxEndpoints,
        mappings,
        copperMappings,
      );
      continue;
    }

    if ((profileCounts.get(family.prototypeKey) ?? 0) > 1) {
      diagnostics.push(
        coverage(
          'ambiguous-canonical-profile',
          `The trusted replay context contains multiple ${family.prototypeType} base profiles.`,
          `${entity.path}.name`,
          entity.entityNumber,
          `$.entries[${selected.index}].profile`,
        ),
      );
      continue;
    }

    if (
      profile.ref.prototypeKey !== family.prototypeKey ||
      profile.prototypeType !== family.prototypeType
    ) {
      diagnostics.push(
        coverage(
          'canonical-family-mismatch',
          `The selected trusted profile must be the base ${family.prototypeKey} profile with prototypeType ${family.prototypeType}.`,
          `${entity.path}.name`,
          entity.entityNumber,
          `$.entries[${selected.index}].profile`,
        ),
      );
      continue;
    }

    if (family.family === 'constant') {
      const controlBehavior = entity.node.get('control_behavior');
      const controlBehaviorPath = `${entity.path}.control_behavior`;
      const decoded = decodeBlueprintConstantControlBehavior(controlBehavior, {
        path: controlBehaviorPath,
        ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
      });
      if (decoded.state === 'blocked') {
        diagnostics.push(...decoded.diagnostics);
        continue;
      }
      if (decoded.state === 'sparse') {
        const wirePath = wiredEntityPaths.get(entity.entityNumber);
        if (wirePath !== undefined) {
          diagnostics.push(
            coverage(
              'unsupported-canonical-family',
              'A sparse Constant with an incident native wire cannot be represented because source import cannot attach its physical output to a named Network.',
              wirePath,
              entity.entityNumber,
              controlBehaviorPath,
            ),
          );
          continue;
        }
        const configuration = ordinaryConfiguration(entity, diagnostics, resolvedOptions.signal);
        selectedFamilies.push({
          entity,
          family: 'ordinary',
          profile,
          ordinaryConfiguration: configuration,
          structuralConstant: true,
        });
        selectedEndpointMappings(
          'constant',
          entity.entityNumber,
          resolvedOptions.maxEndpoints,
          mappings,
          copperMappings,
        );
        notices.push(
          Object.freeze({
            category: 'structural-configuration-preserved',
            message:
              'The original sparse Constant configuration is preserved; simulation of this Entity is unavailable.',
            path: controlBehaviorPath,
            entityNumber: entity.entityNumber,
          }),
        );
        continue;
      }
      selectedFamilies.push({
        entity,
        family: 'constant',
        profile,
        constantConfiguration: decoded.configuration,
      });
      selectedEndpointMappings(
        family.family,
        entity.entityNumber,
        resolvedOptions.maxEndpoints,
        mappings,
        copperMappings,
      );
      selectedCopperEndpointMappings(
        entity.entityNumber,
        profile,
        wiredEndpoints,
        resolvedOptions.maxEndpoints,
        mappings,
        copperMappings,
      );
      continue;
    }

    selectedFamilies.push({ entity, family: family.family, profile });
    selectedEndpointMappings(
      family.family,
      entity.entityNumber,
      resolvedOptions.maxEndpoints,
      mappings,
      copperMappings,
    );
    selectedCopperEndpointMappings(
      entity.entityNumber,
      profile,
      wiredEndpoints,
      resolvedOptions.maxEndpoints,
      mappings,
      copperMappings,
    );
  }

  if (diagnostics.length > 0) return blocked(analysis, diagnostics);

  const connectivity = analyzeBlueprintConnectivity(
    analysis,
    mappings,
    connectivityOptions,
    copperMappings,
  );
  if (connectivity.state === 'blocked') return blocked(analysis, connectivity.diagnostics);

  const componentNetworks: CanonicalBlueprintImportNetwork[] = [];
  const endpointNetworks = new Map<string, NetworkId>();
  for (let index = 0; index < connectivity.components.length; index += 1) {
    checkAborted(resolvedOptions.signal);
    const component = connectivity.components[index]!;
    const network = `network:blueprint-import:${index + 1}` as NetworkId;
    componentNetworks.push(Object.freeze({ network, component }));
    for (const endpoint of component.endpoints) {
      checkAborted(resolvedOptions.signal);
      addNetworkReference(endpoint.entityNumber, endpoint.connectorId, endpointNetworks, network);
    }
  }

  const projectedEntities: CanonicalBlueprintImportEntity[] = [];
  for (const selected of selectedFamilies) {
    checkAborted(resolvedOptions.signal);
    const { entity, family } = selected;
    if (family === 'ordinary') {
      const endpoints: CanonicalOrdinaryBlueprintImportEntity['endpoints'][number][] = [];
      for (const connector of selected.profile.connectors) {
        checkAborted(resolvedOptions.signal);
        for (const lane of connector.lanes) {
          checkAborted(resolvedOptions.signal);
          const nativeEndpoint = lane.nativeEndpoint;
          if (
            nativeEndpoint === undefined ||
            !wiredEndpoints.has(
              endpointKey(entity.entityNumber, nativeEndpoint.nativeWireConnectorId),
            )
          ) {
            continue;
          }
          endpoints.push(
            Object.freeze({
              connectorId: nativeEndpoint.nativeWireConnectorId,
              color: nativeEndpoint.endpoint.color,
              network: networkRef(
                entity.entityNumber,
                nativeEndpoint.nativeWireConnectorId,
                endpointNetworks,
              ),
              path:
                wireEndpointPaths.get(
                  endpointKey(entity.entityNumber, nativeEndpoint.nativeWireConnectorId),
                ) ?? `${entity.path}.name`,
            }),
          );
        }
      }
      projectedEntities.push(
        Object.freeze({
          entityNumber: entity.entityNumber,
          path: entity.path,
          family,
          nativeName: entity.name,
          profile: selected.profile.ref,
          ...(selected.structuralConstant === true ? { structuralConstant: true as const } : {}),
          configuration: selected.ordinaryConfiguration ?? new LosslessJsonObject([]),
          endpoints: Object.freeze(endpoints),
        }),
      );
      continue;
    }
    const controlBehavior: LosslessJsonValue | undefined = entity.node.get('control_behavior');
    const path = `${entity.path}.control_behavior`;
    const outputNetworks: { red?: NetworkId; green?: NetworkId } = {};
    const redOutputConnector = family === 'constant' ? 1 : 3;
    const greenOutputConnector = family === 'constant' ? 2 : 4;
    if (hasWiredEndpoint(entity.entityNumber, redOutputConnector, wiredEndpoints)) {
      outputNetworks.red = networkRef(entity.entityNumber, redOutputConnector, endpointNetworks);
    }
    if (hasWiredEndpoint(entity.entityNumber, greenOutputConnector, wiredEndpoints)) {
      outputNetworks.green = networkRef(
        entity.entityNumber,
        greenOutputConnector,
        endpointNetworks,
      );
    }

    if (family === 'constant') {
      const configuration = selected.constantConfiguration;
      if (configuration === undefined) {
        throw new Error('A selected Constant is missing its validated configuration.');
      }
      projectedEntities.push(
        Object.freeze({
          entityNumber: entity.entityNumber,
          path: entity.path,
          family,
          configuration,
          outputNetworks: Object.freeze(outputNetworks),
        }),
      );
      continue;
    }

    const inputNetworks = Object.freeze({
      red: networkRef(entity.entityNumber, 1, endpointNetworks),
      green: networkRef(entity.entityNumber, 2, endpointNetworks),
    });
    if (family === 'decider') {
      const assetId = resolvedOptions.deciderAssetIds?.get(entity.entityNumber);
      if (assetId !== undefined) {
        const decoded = decodeBlueprintDeciderOrderedControlBehavior(
          controlBehavior,
          inputNetworks,
          {
            path,
            budgets: blueprintDeciderAssetOrderedBudgets,
            ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
          },
        );
        if (decoded.state === 'blocked') {
          diagnostics.push(...decoded.diagnostics);
          continue;
        }
        for (const [connectorId, network] of [
          [1, inputNetworks.red],
          [2, inputNetworks.green],
        ] as const) {
          checkAborted(resolvedOptions.signal);
          if (
            hasWiredEndpoint(entity.entityNumber, connectorId, wiredEndpoints) &&
            !blueprintDeciderOrderedUsesNetwork(decoded.ordered, network)
          ) {
            diagnostics.push(
              coverage(
                'unsupported-unread-decider-input',
                `Physically wired Decider input connector ${connectorId} is not selected by any condition operand or output input mask.`,
                wireEndpointPaths.get(endpointKey(entity.entityNumber, connectorId)) ??
                  `${entity.path}.control_behavior`,
                entity.entityNumber,
              ),
            );
          }
        }
        projectedEntities.push(
          Object.freeze({
            entityNumber: entity.entityNumber,
            path: entity.path,
            family: 'decider-asset',
            assetId,
            inputNetworks,
            outputNetworks: Object.freeze(outputNetworks),
          }),
        );
        continue;
      }
      const decoded = decodeBlueprintDeciderControlBehavior(controlBehavior, inputNetworks, {
        path,
        ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
      });
      if (decoded.state === 'blocked') {
        diagnostics.push(...decoded.diagnostics);
        continue;
      }
      const usedInputs = deciderInputNetworks(decoded.configuration);
      for (const [connectorId, network] of [
        [1, inputNetworks.red],
        [2, inputNetworks.green],
      ] as const) {
        checkAborted(resolvedOptions.signal);
        if (
          hasWiredEndpoint(entity.entityNumber, connectorId, wiredEndpoints) &&
          !usedInputs.includes(network)
        ) {
          diagnostics.push(
            coverage(
              'unsupported-unread-decider-input',
              `Physically wired Decider input connector ${connectorId} is not selected by any condition operand or output input mask.`,
              wireEndpointPaths.get(endpointKey(entity.entityNumber, connectorId)) ??
                `${entity.path}.control_behavior`,
              entity.entityNumber,
            ),
          );
        }
      }
      projectedEntities.push(
        Object.freeze({
          entityNumber: entity.entityNumber,
          path: entity.path,
          family,
          configuration: decoded.configuration,
          inputNetworks,
          outputNetworks: Object.freeze(outputNetworks),
        }),
      );
      continue;
    }
    if (family === 'selector') {
      const decoded = decodeBlueprintSelectorControlBehavior(
        controlBehavior,
        {
          refKind: 'pair',
          networks: [inputNetworks.red, inputNetworks.green],
        },
        {
          path,
          ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
        },
      );
      if (decoded.state === 'blocked') {
        diagnostics.push(...decoded.diagnostics);
        continue;
      }
      projectedEntities.push(
        Object.freeze({
          entityNumber: entity.entityNumber,
          path: entity.path,
          family,
          configuration: decoded.configuration,
          inputNetworks,
          outputNetworks: Object.freeze(outputNetworks),
        }),
      );
      continue;
    }
    const decoded = decodeBlueprintArithmeticControlBehavior(controlBehavior, inputNetworks, {
      path,
      ...(resolvedOptions.signal === undefined ? {} : { signal: resolvedOptions.signal }),
    });
    if (decoded.state === 'blocked') {
      diagnostics.push(...decoded.diagnostics);
      continue;
    }
    for (const [connectorId, network] of [
      [1, inputNetworks.red],
      [2, inputNetworks.green],
    ] as const) {
      checkAborted(resolvedOptions.signal);
      if (
        hasWiredEndpoint(entity.entityNumber, connectorId, wiredEndpoints) &&
        !arithmeticOperandContains(decoded.configuration, network)
      ) {
        diagnostics.push(
          coverage(
            'unsupported-unread-arithmetic-input',
            `Physically wired Arithmetic input connector ${connectorId} is not selected by either operand.`,
            wireEndpointPaths.get(endpointKey(entity.entityNumber, connectorId)) ??
              `${entity.path}.control_behavior`,
            entity.entityNumber,
          ),
        );
      }
    }
    projectedEntities.push(
      Object.freeze({
        entityNumber: entity.entityNumber,
        path: entity.path,
        family,
        configuration: decoded.configuration,
        inputNetworks,
        outputNetworks: Object.freeze(outputNetworks),
      }),
    );
  }

  if (diagnostics.length > 0) return blocked(analysis, diagnostics);
  return complete(
    analysis,
    connectivity.components,
    connectivity.copperEdges,
    componentNetworks,
    projectedEntities,
    notices,
  );
}
