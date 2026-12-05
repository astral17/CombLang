import type { Diagnostic, NetworkId, ProducerId, SourceSpan } from '@comblang/shared';
import { nativeCircuitWireConnectorIdMatchesColor } from '@comblang/factorio';

import { lowerNativeBlueprintConfig, BlueprintJsonError } from './blueprint-native-config.js';
import {
  canonicalizeEntityNativeSingleCondition,
  EntityConfigurationError,
} from './entity-configuration.js';
import { canonicalizeEntityRawObject, EntityRawJsonError } from './entity-raw.js';
import type {
  EntityCopperWire,
  EntityId,
  EntityBehaviorKey,
  EntityConnectorKey,
  EntityFeatureKey,
  EntityLaneKey,
  EntityNativeField,
  EntityRawJsonObject,
  EntityProfileRef,
  MandatoryCircuitWire,
  EntityPhysicalRecord,
  EntityPhysicalTypedConfiguration,
} from './entity.js';
import type { CircuitColor, CircuitProducerNode, NativeCircuitIr } from './ir.js';
import {
  constantEntityControlBehavior,
  signalJson,
  comparatorJson,
} from './native-blueprint-fields.js';
import type {
  NativeBlueprintEntity,
  NativeBlueprintFcir,
  NativeBlueprintHeaderProjectionOptions,
  NativeBlueprintJsonObject,
  NativeBlueprintWireEndpoint,
  NativeBlueprintJsonValidationLimits,
} from './native-blueprint-ir.js';
import {
  assessCircuitWireReach,
  analyzeExplicitFootprintOverlaps,
  analyzeCircuitWireReachability,
  completeCircuitWireMst,
  improveNativeBlueprintReachPlacements,
  planStraightCircuitWireRelayChain,
  placeNativeBlueprintEntities,
  centerCircuitWireReachModel,
  footprintCircuitWireReachModel,
  type CircuitWireGeometryEdge,
  type CircuitWireReachModel,
  type CircuitWireReachEndpoint,
  type CircuitWireReachabilityAnalysis,
  type NativeBlueprintEntityFootprintFact,
  type NativeBlueprintLayoutCandidate,
  type NativeBlueprintReachPlacementNetwork,
} from './native-blueprint-geometry.js';
import { mandatoryCircuitWireEndpointNetworks } from './mandatory-circuit-wires.js';
import {
  DEFAULT_NATIVE_BLUEPRINT_ICONS,
  DEFAULT_NATIVE_BLUEPRINT_VERSION,
  validateNativeBlueprintFcir,
} from './native-blueprint-ir.js';

const maxInternalRelayPreviewAttempts = 64;
const defaultInternalRelayPreviewAttempts = 32;
const maxInternalRelayPreviewRelays = 64;
const defaultInternalRelayPreviewRelays = 16;
const maxInternalRelayPreviewProbes = 4096;

export interface NativeBlueprintProjectionOptions {
  readonly label: string;
  readonly nativeHeader?: NativeBlueprintHeaderProjectionOptions;
  readonly maxDeciderConditionRows: number;
  /** @internal Authenticated project-owned native metadata keyed by exact source-call identity. */
  readonly playerDescriptionsBySourceIdentity?: ReadonlyMap<string, string>;
  /** Trusted, detached facts from the selected compilation profile. */
  readonly circuitWireReachProfiles?: readonly CircuitWireReachProfileFact[];
  /** Trusted, detached tile reservation dimensions from the selected provider. */
  readonly placementFootprints?: readonly NativeBlueprintEntityFootprintFact[];
  /** Emits one Network-level unverified note when selected profiles have no reach facts. */
  readonly reportUnknownReachStatus?: boolean;
  /** Uses the selected modeled-reach tree for automatic wires only when fully reachable. */
  readonly modeledWireReach?: boolean;
  /** @internal Previews straight relay insertion using one selected trusted profile. */
  readonly internalRelayPreview?: {
    readonly profile: EntityProfileRef;
    readonly direction?: number;
    readonly maxAttempts?: number;
    readonly maxTotalRelays?: number;
    readonly maxCandidateProbes?: number;
  };
  /** @internal Shared native JSON limits for bounded host projection only. */
  readonly internalJsonValidationLimits?: NativeBlueprintJsonValidationLimits;
}

export interface CircuitWireReachProfileFact {
  readonly profile: EntityProfileRef;
  readonly circuitWireMaxDistance?: number;
  /** Only supplied for the bundled Space Age 2.1.24 reach evidence allowlist. */
  readonly reachFootprint?: { readonly width: number; readonly height: number };
}

export const circuitWireReachModel = centerCircuitWireReachModel;
export const footprintCircuitWireReachDiagnosticModel = footprintCircuitWireReachModel;
export type CircuitWireReachAdvisoryModel = CircuitWireReachModel | 'mixed' | 'unavailable';

export interface CircuitWireReachAdvisory extends Diagnostic {
  readonly model: CircuitWireReachAdvisoryModel;
  readonly networkId: NetworkId;
}

export const nativeBlueprintPlacementModel = 'known-footprint-aabb-v1' as const;

export interface BlueprintPlacementAdvisory extends Diagnostic {
  readonly model: typeof nativeBlueprintPlacementModel;
  readonly entityNumbers?: readonly [number, number];
  readonly prototypeNames?: readonly [string, string];
}

export type BlueprintExportAdvisory = CircuitWireReachAdvisory | BlueprintPlacementAdvisory;

export type BlueprintPresentationOwner =
  | { readonly kind: 'entity'; readonly entityId: EntityId }
  | { readonly kind: 'producer'; readonly producerId: ProducerId }
  | { readonly kind: 'preview-relay'; readonly relayId: string };

export interface BlueprintPresentationEntity {
  readonly entityNumber: number;
  readonly owners: readonly BlueprintPresentationOwner[];
}

export interface BlueprintPresentationContact {
  readonly entityNumber: number;
  readonly connector: number;
  /** Empty when the native contact has no resolved circuit Network association. */
  readonly networkIds: readonly NetworkId[];
  /** True only when this exact contact appears in an emitted copper wire. */
  readonly copper: boolean;
}

export interface BlueprintPresentationWire {
  readonly index: number;
  readonly kind: 'circuit' | 'mandatory-circuit' | 'copper';
  readonly networkIds: readonly NetworkId[];
}

/** Detached presentation identity captured from one native export projection. */
export interface BlueprintPresentationSidecar {
  readonly entities: readonly BlueprintPresentationEntity[];
  readonly contacts: readonly BlueprintPresentationContact[];
  readonly wires: readonly BlueprintPresentationWire[];
}

export interface NativeBlueprintProjection {
  readonly fcir: NativeBlueprintFcir;
  readonly presentation: BlueprintPresentationSidecar;
  readonly circuitWireReachAdvisories?: readonly CircuitWireReachAdvisory[];
  readonly placementAdvisories?: readonly BlueprintPlacementAdvisory[];
}

type BlueprintFail = (message: string) => never;
type DataRecord = Record<string, unknown>;

function sourceCallIdentity(source: SourceSpan, instancePath: readonly string[]): string {
  return `${source.fileId}:${source.start}:${source.end}:${JSON.stringify(instancePath)}`;
}

function dataRecord(value: unknown, path: string, fail: BlueprintFail): DataRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    fail(`${path}: expected a plain data record.`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    fail(`${path}: expected a plain object or null-prototype record.`);
  const output = Object.create(null) as DataRecord;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}[${String(key)}]: symbol keys are not allowed.`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) fail(`${path}.${key}: accessors are not allowed.`);
    output[key] = descriptor.value;
  }
  return output;
}

function dataArray(value: unknown, path: string, fail: BlueprintFail): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    fail(`${path}: expected a plain array.`);
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor === undefined || !('value' in lengthDescriptor))
    fail(`${path}.length: array length must be data-only.`);
  const length = lengthDescriptor.value;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
    fail(`${path}.length: array length must be a non-negative safe integer.`);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}[${String(key)}]: symbol keys are not allowed.`);
    if (key === 'length') continue;
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length)
      fail(`${path}.${key}: unknown array field.`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) fail(`${path}[${key}]: accessors are not allowed.`);
  }
  const output: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined) fail(`${path}[${index}]: array holes are not allowed.`);
    if (!('value' in descriptor)) fail(`${path}[${index}]: accessors are not allowed.`);
    output.push(descriptor.value);
  }
  return output;
}

function exactKeys(
  record: DataRecord,
  allowed: readonly string[],
  path: string,
  fail: BlueprintFail,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) fail(`${path}.${key}: unknown physical Entity configuration field.`);
  }
}

function identifier(value: unknown, path: string, fail: BlueprintFail): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
  )
    fail(`${path}: expected a non-empty ASCII identifier.`);
  return value;
}

function validateEntityTypedConfiguration(
  value: unknown,
  fail: BlueprintFail,
): EntityPhysicalTypedConfiguration {
  const path = '$.configuration';
  const record = dataRecord(value, path, fail);
  exactKeys(
    record,
    ['mode', 'rule', 'feature', 'nativeField', 'connector', 'lanes', 'laneMask', 'condition'],
    path,
    fail,
  );
  if (record.mode !== 'typed') fail(`${path}.mode: expected typed configuration.`);
  const rule = identifier(record.rule, `${path}.rule`, fail) as EntityBehaviorKey;
  const feature = identifier(record.feature, `${path}.feature`, fail) as EntityFeatureKey;
  const nativeField = record.nativeField;
  if (nativeField !== 'control_behavior.circuit_condition')
    fail(`${path}.nativeField: unsupported native Entity configuration field.`);
  const connector = identifier(record.connector, `${path}.connector`, fail) as EntityConnectorKey;
  const lanes = dataArray(record.lanes, `${path}.lanes`, fail).map(
    (lane, index) => identifier(lane, `${path}.lanes[${index}]`, fail) as EntityLaneKey,
  );
  if (lanes.length === 0) fail(`${path}.lanes: at least one lane must be selected.`);
  const seenLanes = new Set<EntityLaneKey>();
  for (const lane of lanes) {
    if (seenLanes.has(lane)) fail(`${path}.lanes: duplicate lane ${JSON.stringify(lane)}.`);
    seenLanes.add(lane);
  }

  const mask = dataRecord(record.laneMask, `${path}.laneMask`, fail);
  exactKeys(mask, ['red', 'green'], `${path}.laneMask`, fail);
  if (!('red' in mask)) fail(`${path}.laneMask.red: field is required.`);
  if (!('green' in mask)) fail(`${path}.laneMask.green: field is required.`);
  if (typeof mask.red !== 'boolean') fail(`${path}.laneMask.red: expected a boolean.`);
  if (typeof mask.green !== 'boolean') fail(`${path}.laneMask.green: expected a boolean.`);
  if (!mask.red && !mask.green) fail(`${path}.laneMask: at least one color must be selected.`);

  const conditionRecord = dataRecord(record.condition, `${path}.condition`, fail);
  let condition;
  try {
    condition = canonicalizeEntityNativeSingleCondition(conditionRecord, `${path}.condition`);
  } catch (error) {
    if (error instanceof EntityConfigurationError) fail(`${error.path}: ${error.detail}`);
    fail(`${path}.condition: invalid native Entity condition.`);
  }
  if (!Object.is(conditionRecord.constant, condition.constant)) {
    fail(`${path}.condition.constant: physical constant is not normalized to signed int32.`);
  }

  return Object.freeze({
    mode: 'typed',
    rule,
    feature,
    nativeField: nativeField as EntityNativeField,
    connector,
    lanes: Object.freeze(lanes),
    laneMask: Object.freeze({ red: mask.red as boolean, green: mask.green as boolean }),
    condition,
  });
}

function entityControlBehavior(
  configuration: EntityPhysicalTypedConfiguration,
): Record<string, unknown> {
  return {
    circuit_condition: {
      first_signal: signalJson(configuration.condition.signal),
      first_signal_networks: { ...configuration.laneMask },
      comparator: comparatorJson(configuration.condition.comparator),
      constant: configuration.condition.constant,
    },
  };
}

interface WireEndpoint extends NativeBlueprintWireEndpoint {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly reach: CircuitWireReachEndpoint;
  readonly source?: SourceSpan;
}

const modeledCircuitCombinators = new Set([
  'constant-combinator',
  'arithmetic-combinator',
  'decider-combinator',
  'selector-combinator',
]);
const footprintReachCombinators = new Set(['constant-combinator', 'arithmetic-combinator']);

function sameProfileRef(left: EntityProfileRef, right: EntityProfileRef): boolean {
  return (
    left.prototypeKey === right.prototypeKey &&
    left.profileId === right.profileId &&
    left.database.schemaVersion === right.database.schemaVersion &&
    left.database.identity === right.database.identity
  );
}

function placementFootprint(
  profile: EntityProfileRef | undefined,
  options: NativeBlueprintProjectionOptions,
): { readonly width: number; readonly height: number } | undefined {
  if (profile === undefined) return undefined;
  const fact = options.placementFootprints?.find((candidate) =>
    sameProfileRef(candidate.profile, profile),
  );
  return fact === undefined ? undefined : { width: fact.width, height: fact.height };
}

function reachEndpoint(
  id: string,
  position: { readonly x: number; readonly y: number; readonly direction?: number },
  prototypeName: string,
  options: NativeBlueprintProjectionOptions,
  profile?: EntityProfileRef,
  quality: CircuitWireReachEndpoint['quality'] = 'normal',
): CircuitWireReachEndpoint {
  const facts = options.circuitWireReachProfiles;
  const fact =
    facts === undefined || !modeledCircuitCombinators.has(prototypeName)
      ? undefined
      : profile === undefined
        ? (() => {
            const matching = facts.filter(
              (candidate) => candidate.profile.prototypeKey === `entity:${prototypeName}`,
            );
            return matching.length === 1 ? matching[0] : undefined;
          })()
        : facts.find((candidate) => sameProfileRef(candidate.profile, profile));
  const dimensions = fact?.reachFootprint;
  const direction = position.direction;
  const reachFootprint =
    footprintReachCombinators.has(prototypeName) &&
    quality === 'normal' &&
    direction !== undefined &&
    [0, 4, 8, 12].includes(direction) &&
    dimensions !== undefined &&
    Number.isSafeInteger(dimensions.width) &&
    dimensions.width > 0 &&
    Number.isSafeInteger(dimensions.height) &&
    dimensions.height > 0
      ? { ...dimensions, direction }
      : undefined;
  return {
    id,
    position,
    ...(fact?.circuitWireMaxDistance === undefined
      ? {}
      : { circuitWireMaxDistance: fact.circuitWireMaxDistance }),
    ...(reachFootprint === undefined ? {} : { reachFootprint }),
    quality,
    supported: fact !== undefined,
  };
}

function nativeEntityQuality(
  entity: EntityPhysicalRecord | undefined,
): 'normal' | 'non-normal' | 'unresolved' {
  const configuration = entity?.configuration;
  if (configuration?.mode !== 'raw') return 'normal';
  const quality = configuration.payload.quality;
  if (quality === undefined || quality === 'normal') return 'normal';
  return typeof quality === 'string' ? 'non-normal' : 'unresolved';
}

function reachDiagnostic(
  code: string,
  severity: Diagnostic['severity'],
  message: string,
  networkId: NetworkId,
  span?: SourceSpan,
  model: CircuitWireReachAdvisoryModel = circuitWireReachModel,
): CircuitWireReachAdvisory {
  const source = span === undefined ? undefined : immutableSource(span);
  return {
    code,
    severity,
    message,
    model,
    networkId,
    ...(source === undefined ? {} : { span: source }),
  };
}

function summarizeCircuitWireReachModels(
  models: ReadonlySet<CircuitWireReachModel> | undefined,
): CircuitWireReachAdvisoryModel {
  if (models === undefined || models.size === 0) return 'unavailable';
  if (models.size > 1) return 'mixed';
  return models.values().next().value ?? 'unavailable';
}

export function nativeProducerCircuitConnector(
  producer: CircuitProducerNode,
  side: 'input' | 'output',
  color: CircuitColor,
): number {
  const colorOffset = color === 'red' ? 0 : 1;
  return producer.kind === 'constant' || side === 'input' ? 1 + colorOffset : 3 + colorOffset;
}

function immutableSource(source: SourceSpan | undefined): SourceSpan | undefined {
  return source === undefined
    ? undefined
    : Object.freeze({ fileId: source.fileId, start: source.start, end: source.end });
}

interface InternalRelayReplacement {
  readonly wires: NativeBlueprintFcir['wires'][number][];
  readonly presentationWires: Omit<BlueprintPresentationWire, 'index'>[];
}

interface InternalRelayPreviewState {
  readonly occupiedPlacements: NativeBlueprintLayoutCandidate[];
  readonly occupancyByEntityNumber: Map<number, NativeBlueprintLayoutCandidate>;
  readonly reservedIdentifiers: Set<string>;
  readonly entities: NativeBlueprintEntity[];
  readonly replacements: Map<CircuitWireGeometryEdge, InternalRelayReplacement>;
  readonly failures: Map<CircuitWireGeometryEdge, string>;
  attempts: number;
  relaysAdded: number;
  nextRelayId: number;
  nextEntityNumber: number;
}

interface InternalRelayPreviewSettings {
  readonly direction: number;
  readonly attemptLimit: number;
  readonly totalLimit: number;
  readonly reachFact?: CircuitWireReachProfileFact;
  readonly footprint?: { readonly width: number; readonly height: number };
  readonly factsTrusted: boolean;
  readonly maxCandidateProbes?: number;
}

function createInternalRelayPreviewState(
  layoutCandidates: readonly NativeBlueprintLayoutCandidate[],
  finalPlacements: ReturnType<typeof placeNativeBlueprintEntities>,
  producers: readonly CircuitProducerNode[],
  producerLayoutIds: ReadonlyMap<ProducerId, string>,
  producerNumbers: ReadonlyMap<ProducerId, number>,
  sortedEntities: readonly EntityPhysicalRecord[],
  linkedEntityIds: ReadonlySet<string>,
  endpoints: ReadonlyMap<NetworkId, readonly WireEndpoint[]>,
  firstRelayEntityNumber: number,
): InternalRelayPreviewState {
  const occupiedPlacements = layoutCandidates.map((candidate) => {
    const placement = finalPlacements.get(candidate.id);
    if (placement === undefined) throw new TypeError('Native blueprint layout omitted an Entity.');
    return { ...candidate, placement };
  });
  const candidatesById = new Map(occupiedPlacements.map((candidate) => [candidate.id, candidate]));
  const occupancyByEntityNumber = new Map<number, NativeBlueprintLayoutCandidate>();
  for (const producer of producers) {
    const candidate = candidatesById.get(producerLayoutIds.get(producer.id)!);
    const entityNumber = producerNumbers.get(producer.id);
    if (candidate !== undefined && entityNumber !== undefined) {
      occupancyByEntityNumber.set(entityNumber, candidate);
    }
  }
  for (const [index, entity] of sortedEntities.entries()) {
    if (linkedEntityIds.has(entity.id)) continue;
    const candidate = candidatesById.get(`entity:${entity.id}`);
    if (candidate !== undefined) {
      occupancyByEntityNumber.set(producers.length + index + 1, candidate);
    }
  }
  const reservedIdentifiers = new Set([
    ...occupiedPlacements.map(({ id }) => id),
    ...[...endpoints.values()].flatMap((list) => list.map(({ id }) => id)),
  ]);
  return {
    occupiedPlacements,
    occupancyByEntityNumber,
    reservedIdentifiers,
    entities: [],
    replacements: new Map(),
    failures: new Map(),
    attempts: 0,
    relaysAdded: 0,
    nextRelayId: 1,
    nextEntityNumber: firstRelayEntityNumber,
  };
}

function previewRelayForAutomaticEdge(input: {
  readonly state: InternalRelayPreviewState;
  readonly settings: InternalRelayPreviewSettings;
  readonly network: NetworkId;
  readonly color: CircuitColor;
  readonly edge: CircuitWireGeometryEdge;
  readonly left: WireEndpoint;
  readonly right: WireEndpoint;
  readonly networkEndpoints: WireEndpoint[];
  readonly addOwner: (entityNumber: number, owner: BlueprintPresentationOwner) => void;
}): void {
  const { state, settings, network, color, edge, left, right, networkEndpoints, addOwner } = input;
  if (edge.kind !== 'automatic') return;
  if (state.attempts >= settings.attemptLimit) {
    state.failures.set(edge, 'relay preview attempt limit reached');
    return;
  }
  state.attempts += 1;

  const remainingRelayCount = settings.totalLimit - state.relaysAdded;
  if (remainingRelayCount <= 0) {
    state.failures.set(edge, 'export relay limit reached');
    return;
  }
  if (
    !settings.factsTrusted ||
    settings.reachFact?.circuitWireMaxDistance === undefined ||
    settings.footprint === undefined
  ) {
    state.failures.set(edge, 'trusted relay reach or footprint facts are unavailable');
    return;
  }

  const endpointOccupancy = [left, right].flatMap((endpoint) => {
    const candidate = state.occupancyByEntityNumber.get(endpoint.entityNumber);
    if (candidate === undefined || candidate.placement === undefined) return [];
    return [{ ...candidate, id: endpoint.id }];
  });
  if (endpointOccupancy.length !== 2) {
    state.failures.set(edge, 'selected endpoint has no occupied layout record');
    return;
  }

  let idPrefix: string | undefined;
  for (let reservationAttempt = 0; reservationAttempt < 65536; reservationAttempt += 1) {
    const candidatePrefix = `__preview_relay_${state.nextRelayId++}`;
    const candidateRelayLimit = Math.min(16, remainingRelayCount);
    if (
      Array.from({ length: candidateRelayLimit }, (_, index) =>
        state.reservedIdentifiers.has(`${candidatePrefix}:${index + 1}`),
      ).every((collides) => !collides)
    ) {
      idPrefix = candidatePrefix;
      break;
    }
  }
  if (idPrefix === undefined) {
    state.failures.set(edge, 'relay identity reservation limit reached');
    return;
  }

  const occupiedCount = state.occupiedPlacements.length;
  state.occupiedPlacements.push(...endpointOccupancy);
  let plan: ReturnType<typeof planStraightCircuitWireRelayChain>;
  try {
    plan = planStraightCircuitWireRelayChain({
      edgeKind: 'automatic',
      from: left.reach,
      to: right.reach,
      color,
      relay: {
        idPrefix,
        prototypeName: 'constant-combinator',
        footprint: settings.footprint,
        direction: settings.direction,
        circuitWireMaxDistance: settings.reachFact.circuitWireMaxDistance,
        ...(settings.reachFact.reachFootprint === undefined
          ? {}
          : { reachFootprint: settings.reachFact.reachFootprint }),
        quality: 'normal',
        supported: true,
      },
      occupiedPlacements: state.occupiedPlacements,
      maxRelayCount: Math.min(16, remainingRelayCount),
      ...(settings.maxCandidateProbes === undefined
        ? {}
        : { maxCandidateProbes: settings.maxCandidateProbes }),
    });
  } finally {
    state.occupiedPlacements.length = occupiedCount;
  }
  if (plan.status !== 'suggested') {
    state.failures.set(edge, plan.reason);
    return;
  }
  if (plan.relayPlacements.length === 0) {
    state.failures.set(edge, 'planner returned no relay for an overlong edge');
    return;
  }

  const relayConnector = color === 'red' ? 1 : 2;
  const segmentEndpoints = new Map([
    [left.id, { entityNumber: left.entityNumber, connector: left.connector }],
    [right.id, { entityNumber: right.entityNumber, connector: right.connector }],
  ]);
  const localRelayEntities: NativeBlueprintEntity[] = [];
  const localRelayContacts: WireEndpoint[] = [];
  const localRelayOccupancy: NativeBlueprintLayoutCandidate[] = [];
  const localRelayOwners: { readonly entityNumber: number; readonly relayId: string }[] = [];
  const edgeSource = immutableSource(right.source ?? left.source);
  for (const [index, placement] of plan.relayPlacements.entries()) {
    const entityNumber = state.nextEntityNumber + index;
    localRelayOwners.push({ entityNumber, relayId: placement.id });
    segmentEndpoints.set(placement.id, { entityNumber, connector: relayConnector });
    const native: Record<string, unknown> = {
      name: 'constant-combinator',
      control_behavior: constantEntityControlBehavior({ isOn: true, sections: [] }),
      position: { x: placement.position.x, y: placement.position.y },
      direction: settings.direction,
    };
    localRelayEntities.push({
      entityNumber,
      native: native as NativeBlueprintJsonObject,
      ...(edgeSource === undefined ? {} : { source: edgeSource }),
    });
    localRelayContacts.push({
      id: placement.id,
      entityNumber,
      connector: relayConnector,
      position: placement.position,
      reach: {
        id: placement.id,
        position: placement.position,
        circuitWireMaxDistance: settings.reachFact.circuitWireMaxDistance,
        ...(settings.reachFact.reachFootprint === undefined
          ? {}
          : {
              reachFootprint: {
                ...settings.reachFact.reachFootprint,
                direction: settings.direction,
              },
            }),
        quality: 'normal',
        supported: true,
      },
    });
    localRelayOccupancy.push({
      id: placement.id,
      prototypeName: placement.prototypeName,
      placement: { ...placement.position, direction: settings.direction },
      profiledFootprint: settings.footprint,
    });
  }

  const replacementWires: NativeBlueprintFcir['wires'][number][] = [];
  const replacementPresentationWires: Omit<BlueprintPresentationWire, 'index'>[] = [];
  let replacementValid = plan.segments.length === plan.relayPlacements.length + 1;
  for (const segment of plan.segments) {
    const from = segmentEndpoints.get(segment.from);
    const to = segmentEndpoints.get(segment.to);
    if (segment.color !== color || from === undefined || to === undefined) {
      replacementValid = false;
      break;
    }
    replacementWires.push({
      from: { entityNumber: from.entityNumber, connector: from.connector },
      to: { entityNumber: to.entityNumber, connector: to.connector },
      ...(edgeSource === undefined ? {} : { source: edgeSource }),
    });
    replacementPresentationWires.push({ kind: 'circuit', networkIds: [network] });
  }
  if (!replacementValid) {
    state.failures.set(edge, 'planner segments did not map to distinct native contacts');
    return;
  }

  state.entities.push(...localRelayEntities);
  state.replacements.set(edge, {
    wires: replacementWires,
    presentationWires: replacementPresentationWires,
  });
  state.relaysAdded += plan.relayPlacements.length;
  state.nextEntityNumber += plan.relayPlacements.length;
  state.occupiedPlacements.push(...localRelayOccupancy);
  networkEndpoints.push(...localRelayContacts);
  for (const owner of localRelayOwners) {
    addOwner(owner.entityNumber, { kind: 'preview-relay', relayId: owner.relayId });
  }
  for (const placement of plan.relayPlacements) state.reservedIdentifiers.add(placement.id);
}

function selectedTreeHasOnlyModeledReachableSegments(
  edges: readonly CircuitWireGeometryEdge[],
  byId: ReadonlyMap<string, WireEndpoint>,
  analysis: CircuitWireReachabilityAnalysis,
  replacements: ReadonlyMap<CircuitWireGeometryEdge, InternalRelayReplacement>,
): boolean {
  if (analysis.unknownEdges.length > 0) return false;
  if (
    analysis.mandatoryAssessments.some(
      ({ assessment }) => assessment.status !== 'within-model-reach',
    )
  ) {
    return false;
  }
  return edges.every((edge) => {
    if (replacements.has(edge)) return true;
    const left = byId.get(edge.from);
    const right = byId.get(edge.to);
    return (
      left !== undefined &&
      right !== undefined &&
      assessCircuitWireReach(left.reach, right.reach).status === 'within-model-reach'
    );
  });
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    if (!Object.isFrozen(value)) Object.freeze(value);
  }
  return value;
}

/** Projects resolved NCIR into one immutable native document and detached identity sidecar. */
export function buildNativeBlueprintProjection(
  ir: NativeCircuitIr,
  options: NativeBlueprintProjectionOptions,
): NativeBlueprintProjection {
  return buildNativeBlueprintProjectionWithDeciderConditionRowLimits(ir, options);
}

/** @internal Host-only row limits for authenticated asset-backed Decider producers. */
export function buildNativeBlueprintProjectionWithDeciderConditionRowLimits(
  ir: NativeCircuitIr,
  options: NativeBlueprintProjectionOptions,
  deciderConditionRowLimits?: ReadonlyMap<ProducerId, number>,
): NativeBlueprintProjection {
  const maxRows = options.maxDeciderConditionRows;
  if (!Number.isSafeInteger(maxRows) || maxRows < 1) {
    throw new RangeError('maxDeciderConditionRows must be a positive safe integer.');
  }
  if (deciderConditionRowLimits !== undefined) {
    const deciders = new Map(
      ir.producers
        .filter(
          (producer): producer is Extract<CircuitProducerNode, { kind: 'decider' }> =>
            producer.kind === 'decider',
        )
        .map((producer) => [producer.id, producer] as const),
    );
    for (const [producerId, rowLimit] of deciderConditionRowLimits) {
      if (
        !deciders.has(producerId) ||
        !Number.isSafeInteger(rowLimit) ||
        rowLimit <= maxRows ||
        rowLimit > 200_000
      ) {
        throw new RangeError('Invalid host Decider condition row allowance.');
      }
    }
  }
  if (options.playerDescriptionsBySourceIdentity !== undefined) {
    const producerCountByIdentity = new Map<string, number>();
    for (const producer of ir.producers) {
      if (producer.kind !== 'decider' || producer.provenance.source === undefined) continue;
      const identity = sourceCallIdentity(
        producer.provenance.source,
        producer.provenance.instancePath,
      );
      producerCountByIdentity.set(identity, (producerCountByIdentity.get(identity) ?? 0) + 1);
    }
    for (const [identity, description] of options.playerDescriptionsBySourceIdentity) {
      if (producerCountByIdentity.get(identity) !== 1 || typeof description !== 'string') {
        throw new BlueprintJsonError(
          'Native player descriptions must identify exactly one emitted source Decider instance.',
        );
      }
    }
  }
  const internalRelayPreview = options.internalRelayPreview;
  const relayDirection = internalRelayPreview?.direction ?? 4;
  const relayAttemptLimit =
    internalRelayPreview?.maxAttempts ?? defaultInternalRelayPreviewAttempts;
  const relayTotalLimit = internalRelayPreview?.maxTotalRelays ?? defaultInternalRelayPreviewRelays;
  if (
    internalRelayPreview !== undefined &&
    (internalRelayPreview.profile.prototypeKey !== 'entity:constant-combinator' ||
      !Number.isInteger(relayDirection) ||
      ![0, 4, 8, 12].includes(relayDirection) ||
      !Number.isSafeInteger(relayAttemptLimit) ||
      relayAttemptLimit < 0 ||
      relayAttemptLimit > maxInternalRelayPreviewAttempts ||
      !Number.isSafeInteger(relayTotalLimit) ||
      relayTotalLimit < 0 ||
      relayTotalLimit > maxInternalRelayPreviewRelays ||
      (internalRelayPreview.maxCandidateProbes !== undefined &&
        (!Number.isSafeInteger(internalRelayPreview.maxCandidateProbes) ||
          internalRelayPreview.maxCandidateProbes < 1 ||
          internalRelayPreview.maxCandidateProbes > maxInternalRelayPreviewProbes)))
  ) {
    throw new RangeError('Invalid internal Constant-combinator relay preview limits or profile.');
  }
  const relayReachFact =
    internalRelayPreview === undefined
      ? undefined
      : options.circuitWireReachProfiles?.find(({ profile }) =>
          sameProfileRef(profile, internalRelayPreview.profile),
        );
  const relayFootprint =
    internalRelayPreview === undefined
      ? undefined
      : placementFootprint(internalRelayPreview.profile, options);
  const relayFactsTrusted =
    relayReachFact?.circuitWireMaxDistance !== undefined &&
    Number.isFinite(relayReachFact.circuitWireMaxDistance) &&
    relayReachFact.circuitWireMaxDistance >= 0 &&
    relayFootprint !== undefined &&
    Number.isSafeInteger(relayFootprint.width) &&
    Number.isSafeInteger(relayFootprint.height) &&
    relayFootprint.width > 0 &&
    relayFootprint.height > 0;
  const relayPreviewSettings: InternalRelayPreviewSettings | undefined =
    internalRelayPreview === undefined
      ? undefined
      : {
          direction: relayDirection,
          attemptLimit: relayAttemptLimit,
          totalLimit: relayTotalLimit,
          ...(relayReachFact === undefined ? {} : { reachFact: relayReachFact }),
          ...(relayFootprint === undefined ? {} : { footprint: relayFootprint }),
          factsTrusted: relayFactsTrusted,
          ...(internalRelayPreview.maxCandidateProbes === undefined
            ? {}
            : { maxCandidateProbes: internalRelayPreview.maxCandidateProbes }),
        };
  const physicalEntities = ir.entities ?? [];
  const entitiesById = new Map(physicalEntities.map((entity) => [entity.id, entity]));
  const linkedEntities = new Map<ProducerId, EntityPhysicalRecord>();
  const linkedProducerByEntityId = new Map<string, CircuitProducerNode>();
  for (const producer of ir.producers) {
    if (producer.entityId === undefined) continue;
    const entity = entitiesById.get(producer.entityId);
    if (entity === undefined)
      throw new BlueprintJsonError(
        `Missing physical Entity for linked producer ${producer.id}.`,
        producer.provenance.source,
      );
    linkedEntities.set(producer.id, entity);
    linkedProducerByEntityId.set(entity.id, producer);
  }

  const lowered = lowerNativeBlueprintConfig(ir, maxRows, deciderConditionRowLimits);
  const numbers = new Map<ProducerId, number>(
    ir.producers.map((producer, index) => [producer.id, index + 1]),
  );
  const ownersByEntityNumber = new Map<number, Map<string, BlueprintPresentationOwner>>();
  const presentationOwnerKey = (owner: BlueprintPresentationOwner): string =>
    owner.kind === 'entity'
      ? `entity:${owner.entityId}`
      : owner.kind === 'producer'
        ? `producer:${owner.producerId}`
        : `preview-relay:${owner.relayId}`;
  const addOwner = (entityNumber: number, owner: BlueprintPresentationOwner): void => {
    const owners = ownersByEntityNumber.get(entityNumber) ?? new Map();
    owners.set(presentationOwnerKey(owner), owner);
    ownersByEntityNumber.set(entityNumber, owners);
  };
  for (const producer of ir.producers) {
    const entityNumber = numbers.get(producer.id)!;
    addOwner(entityNumber, { kind: 'producer', producerId: producer.id });
  }
  const sortedEntities = [...physicalEntities].sort((a, b) => a.ordinal - b.ordinal);
  const physicalIds = new Set<string>();
  const physicalOrdinals = new Set<number>();
  for (const entity of sortedEntities) {
    if (physicalIds.has(entity.id) || physicalOrdinals.has(entity.ordinal)) {
      throw new BlueprintJsonError(
        'Duplicate physical Entity identity or ordinal.',
        entity.provenance.source,
      );
    }
    physicalIds.add(entity.id);
    physicalOrdinals.add(entity.ordinal);
  }
  const linkedEntityIds = new Set([...linkedEntities.values()].map(({ id }) => id));
  const layoutCandidates: NativeBlueprintLayoutCandidate[] = [];
  const placementMetadata = new Map<
    string,
    { readonly entityNumber: number; readonly prototypeName: string; readonly source?: SourceSpan }
  >();
  const legacyOccupiedPositions = new Set<string>();
  const producerLayoutIds = new Map<ProducerId, string>();
  const producerPrototypeName = (producer: CircuitProducerNode): string => {
    switch (producer.kind) {
      case 'constant':
        return 'constant-combinator';
      case 'arithmetic':
        return 'arithmetic-combinator';
      case 'decider':
        return 'decider-combinator';
      case 'selector':
        return 'selector-combinator';
    }
  };
  for (const [index, { producer }] of lowered.combinators.entries()) {
    const linked = linkedEntities.get(producer.id);
    if (
      linked?.placement !== undefined &&
      producer.placement !== undefined &&
      (linked.placement.x !== producer.placement.x ||
        linked.placement.y !== producer.placement.y ||
        (linked.placement.direction ?? 4) !== (producer.placement.direction ?? 4))
    ) {
      throw new BlueprintJsonError(
        'Linked producer and physical Entity placements disagree.',
        linked.provenance.source ?? producer.provenance.source,
      );
    }
    const id = `producer:${producer.id}`;
    producerLayoutIds.set(producer.id, id);
    const placement = producer.placement ?? linked?.placement;
    const prototypeName = linked?.prototypeName ?? producerPrototypeName(producer);
    const footprint =
      placement === undefined ? undefined : placementFootprint(linked?.profile, options);
    layoutCandidates.push({
      id,
      prototypeName,
      ...(placement === undefined ? {} : { placement }),
      ...(footprint === undefined ? {} : { profiledFootprint: footprint }),
    });
    if (placement !== undefined) {
      const placementSource =
        producer.placementOrigin?.source ??
        linked?.placementOrigin?.source ??
        (producer.placement !== undefined
          ? producer.provenance.source
          : (linked?.provenance.source ?? producer.provenance.source));
      placementMetadata.set(id, {
        entityNumber: numbers.get(producer.id)!,
        prototypeName,
        ...(placementSource === undefined ? {} : { source: placementSource }),
      });
    }
    const legacyPosition = placement ?? { x: index * 2 + 0.5, y: 0.5 };
    legacyOccupiedPositions.add(JSON.stringify(legacyPosition));
  }
  for (const entity of sortedEntities) {
    if (linkedEntityIds.has(entity.id) || entity.placement === undefined) continue;
    legacyOccupiedPositions.add(JSON.stringify({ x: entity.placement.x, y: entity.placement.y }));
  }
  let legacyAutomaticIndex = ir.producers.length;
  for (const [index, entity] of sortedEntities.entries()) {
    if (linkedEntityIds.has(entity.id)) continue;
    const id = `entity:${entity.id}`;
    if (entity.placement !== undefined) {
      const footprint = placementFootprint(entity.profile, options);
      layoutCandidates.push({
        id,
        prototypeName: entity.prototypeName,
        placement: entity.placement,
        ...(footprint === undefined ? {} : { profiledFootprint: footprint }),
      });
      placementMetadata.set(id, {
        entityNumber: ir.producers.length + index + 1,
        prototypeName: entity.prototypeName,
        source: entity.placementOrigin?.source ?? entity.provenance.source,
      });
      continue;
    }
    let legacyPosition = { x: legacyAutomaticIndex * 2 + 0.5, y: 0.5 };
    while (legacyOccupiedPositions.has(JSON.stringify(legacyPosition))) {
      legacyPosition = { x: ++legacyAutomaticIndex * 2 + 0.5, y: 0.5 };
    }
    legacyOccupiedPositions.add(JSON.stringify(legacyPosition));
    layoutCandidates.push({
      id,
      prototypeName: entity.prototypeName,
      legacyPosition,
    });
    legacyAutomaticIndex += 1;
  }
  let finalPlacements = placeNativeBlueprintEntities(layoutCandidates);
  const placementOverlapAnalysis = analyzeExplicitFootprintOverlaps(layoutCandidates);
  const placementAdvisories: BlueprintPlacementAdvisory[] = [];
  for (const overlap of placementOverlapAnalysis.overlaps) {
    const first = placementMetadata.get(overlap.firstId);
    const second = placementMetadata.get(overlap.secondId);
    if (first === undefined || second === undefined) continue;
    const firstLabel = `${first.prototypeName} #${first.entityNumber}`;
    const secondLabel = `${second.prototypeName} #${second.entityNumber}`;
    const relatedSource = immutableSource(second.source);
    placementAdvisories.push({
      code: 'BPPLACE001',
      severity: 'warning',
      message: `Modeled placement bounds overlap between ${firstLabel} and ${secondLabel}. Both explicit positions are preserved; native collision is unverified.`,
      model: nativeBlueprintPlacementModel,
      entityNumbers: [first.entityNumber, second.entityNumber],
      prototypeNames: [first.prototypeName, second.prototypeName],
      ...(first.source === undefined ? {} : { span: immutableSource(first.source)! }),
      ...(relatedSource === undefined
        ? {}
        : {
            related: [
              {
                message: `The other overlapping placement is ${secondLabel}.`,
                span: relatedSource,
              },
            ],
          }),
    });
  }
  if (placementOverlapAnalysis.truncated) {
    placementAdvisories.push({
      code: 'BPPLACE002',
      severity: 'note',
      message: `Additional modeled placement-overlap witnesses were omitted after ${placementOverlapAnalysis.overlaps.length} pairs. Explicit positions are preserved; native collision is unverified.`,
      model: nativeBlueprintPlacementModel,
    });
  }
  const producerPosition = (producer: CircuitProducerNode) =>
    finalPlacements.get(producerLayoutIds.get(producer.id)!)!;
  const entityPosition = (entityId: string) => {
    const linkedProducer = linkedProducerByEntityId.get(entityId);
    return linkedProducer === undefined
      ? finalPlacements.get(`entity:${entityId}`)!
      : producerPosition(linkedProducer);
  };
  const endpoints = new Map<NetworkId, WireEndpoint[]>();
  const layoutIdByEndpointId = new Map<string, string>();
  const addEndpoint = (network: NetworkId, endpoint: WireEndpoint, layoutId: string) => {
    const list = endpoints.get(network) ?? [];
    if (
      !list.some(
        (value) =>
          value.entityNumber === endpoint.entityNumber && value.connector === endpoint.connector,
      )
    ) {
      list.push(endpoint);
      endpoints.set(network, list);
    }
    layoutIdByEndpointId.set(endpoint.id, layoutId);
  };

  for (const { producer, inputNetworks } of lowered.combinators) {
    const entityNumber = numbers.get(producer.id)!;
    for (const network of inputNetworks) {
      const nativeConnector = nativeProducerCircuitConnector(
        producer,
        'input',
        lowered.networkColors.get(network)!,
      );
      const linked = linkedEntities.get(producer.id);
      const position = producerPosition(producer);
      const prototypeName = linked?.prototypeName ?? producerPrototypeName(producer);
      const reach = reachEndpoint(
        `${linked?.id ?? producer.id}:circuit:${nativeConnector}`,
        position,
        prototypeName,
        options,
        linked?.profile,
        nativeEntityQuality(linked),
      );
      addEndpoint(
        network,
        {
          id: `${linked?.id ?? producer.id}:circuit:${nativeConnector}`,
          entityNumber,
          connector: nativeConnector,
          position,
          reach,
          ...(producer.provenance.source === undefined
            ? {}
            : { source: producer.provenance.source }),
        },
        producerLayoutIds.get(producer.id)!,
      );
    }
    for (const network of producer.destinations) {
      const nativeConnector = nativeProducerCircuitConnector(
        producer,
        'output',
        lowered.networkColors.get(network)!,
      );
      const linked = linkedEntities.get(producer.id);
      const position = producerPosition(producer);
      const prototypeName = linked?.prototypeName ?? producerPrototypeName(producer);
      const reach = reachEndpoint(
        `${linked?.id ?? producer.id}:circuit:${nativeConnector}`,
        position,
        prototypeName,
        options,
        linked?.profile,
        nativeEntityQuality(linked),
      );
      addEndpoint(
        network,
        {
          id: `${linked?.id ?? producer.id}:circuit:${nativeConnector}`,
          entityNumber,
          connector: nativeConnector,
          position,
          reach,
          ...(producer.provenance.source === undefined
            ? {}
            : { source: producer.provenance.source }),
        },
        producerLayoutIds.get(producer.id)!,
      );
    }
  }

  const ids = new Set<string>();
  const ordinals = new Set<number>();
  const typedConfigurations = new Map<string, EntityPhysicalTypedConfiguration>();
  const rawConfigurations = new Map<string, EntityRawJsonObject>();
  const entityNumbers = new Map<string, number>();
  for (const [index, entity] of sortedEntities.entries()) {
    const failEntity = (message: string): never => {
      throw new BlueprintJsonError(message, entity.provenance.source);
    };
    if (ids.has(entity.id) || ordinals.has(entity.ordinal))
      failEntity('Duplicate physical Entity identity or ordinal.');
    ids.add(entity.id);
    ordinals.add(entity.ordinal);
    const linked = [...linkedEntities.values()].find(({ id }) => id === entity.id);
    if (linked !== undefined) {
      if (
        entity.configuration?.mode !== 'constant' &&
        entity.configuration?.mode !== 'arithmetic' &&
        entity.configuration?.mode !== 'decider' &&
        entity.configuration?.mode !== 'selector'
      )
        failEntity(
          'Linked Entity requires Constant, Arithmetic, Decider, or Selector configuration.',
        );
    } else if (entity.configuration !== undefined) {
      const configuration = dataRecord(entity.configuration, '$.configuration', failEntity);
      if (configuration.mode === 'raw') {
        exactKeys(configuration, ['mode', 'payload'], '$.configuration', failEntity);
        try {
          rawConfigurations.set(
            entity.id,
            canonicalizeEntityRawObject(
              configuration.payload,
              undefined,
              '$.configuration.payload',
            ),
          );
        } catch (error) {
          if (error instanceof EntityRawJsonError) failEntity(error.message);
          throw error;
        }
      } else {
        if (configuration.mode !== 'typed')
          failEntity('$.configuration.mode: unsupported configuration mode.');
        if ('payload' in configuration)
          failEntity('Raw/typed Entity configuration preview lowering is unsupported.');
        typedConfigurations.set(
          entity.id,
          validateEntityTypedConfiguration(configuration, failEntity),
        );
      }
    }
    if (
      !/^[^:\s]+$/.test(entity.prototypeName) ||
      entity.profile.prototypeKey !== `entity:${entity.prototypeName}`
    )
      failEntity('Invalid physical Entity prototype name.');
    const linkedProducer = linkedProducerByEntityId.get(entity.id);
    const entityNumber =
      linkedProducer === undefined
        ? ir.producers.length + index + 1
        : numbers.get(linkedProducer.id)!;
    entityNumbers.set(entity.id, entityNumber);
    addOwner(entityNumber, { kind: 'entity', entityId: entity.id });
    for (const binding of entity.connectorBindings) {
      if (binding.network === undefined) continue;
      const nativeWireConnectorId = binding.nativeWireConnectorId;
      if (!nativeCircuitWireConnectorIdMatchesColor(nativeWireConnectorId, binding.endpoint.color))
        failEntity('Missing or invalid native Entity circuit wire endpoint.');
      if (lowered.networkColors.get(binding.network) !== binding.endpoint.color)
        failEntity('Entity endpoint requires a matching resolved Network color.');
      const endpointLayoutId =
        linkedProducer === undefined
          ? `entity:${entity.id}`
          : producerLayoutIds.get(linkedProducer.id)!;
      addEndpoint(
        binding.network,
        {
          id: `${entity.id}:circuit:${nativeWireConnectorId}`,
          entityNumber,
          connector: nativeWireConnectorId,
          position: entityPosition(entity.id),
          reach: reachEndpoint(
            `${entity.id}:circuit:${nativeWireConnectorId}`,
            entityPosition(entity.id),
            entity.prototypeName,
            options,
            entity.profile,
            nativeEntityQuality(entity),
          ),
          source: binding.provenance.source,
        },
        endpointLayoutId,
      );
    }
  }

  const wires: NativeBlueprintFcir['wires'][number][] = [];
  const presentationWires: Omit<BlueprintPresentationWire, 'index'>[] = [];
  const circuitWireReachAdvisories: CircuitWireReachAdvisory[] = [];
  const copperContactKeys = new Set<string>();
  let relayPreviewState: InternalRelayPreviewState | undefined;
  const mandatoryByNetwork = new Map<NetworkId, { from: string; to: string }[]>();
  const mandatorySources = new Map<string, SourceSpan>();
  const mandatoryEndpointId = (endpoint: MandatoryCircuitWire['from']): string => {
    const target = endpoint.target;
    if (target.kind === 'entity')
      return `${target.entityId}:circuit:${endpoint.nativeWireConnectorId}`;
    const linked = linkedEntities.get(target.producerId);
    return `${linked?.id ?? target.producerId}:circuit:${endpoint.nativeWireConnectorId}`;
  };
  for (const wire of ir.mandatoryCircuitWires ?? []) {
    const fromNetworks = mandatoryCircuitWireEndpointNetworks(ir, wire.from);
    const toNetworks = mandatoryCircuitWireEndpointNetworks(ir, wire.to);
    if (fromNetworks.length !== 1 || toNetworks.length !== 1) {
      throw new BlueprintJsonError(
        'Mandatory circuit edge requires both physical contacts to have one resolved Network.',
        wire.provenance.source,
      );
    }
    if (
      fromNetworks[0]!.network !== toNetworks[0]!.network ||
      fromNetworks[0]!.color !== toNetworks[0]!.color
    ) {
      throw new BlueprintJsonError(
        'Mandatory circuit edge endpoints must belong to the same resolved Network and color.',
        wire.provenance.source,
      );
    }
    const from = mandatoryEndpointId(wire.from);
    const to = mandatoryEndpointId(wire.to);
    const list = endpoints.get(fromNetworks[0]!.network) ?? [];
    if (!list.some(({ id }) => id === from) || !list.some(({ id }) => id === to)) {
      throw new BlueprintJsonError(
        'Mandatory circuit edge endpoint has no emitted native circuit contact.',
        wire.provenance.source,
      );
    }
    const fixed = mandatoryByNetwork.get(fromNetworks[0]!.network) ?? [];
    fixed.push({ from, to });
    mandatoryByNetwork.set(fromNetworks[0]!.network, fixed);
    mandatorySources.set(JSON.stringify([from, to].sort()), wire.provenance.source);
  }

  if (options.modeledWireReach === true && options.circuitWireReachProfiles !== undefined) {
    const copperProtectedLayoutIds = new Set<string>();
    for (const wire of ir.copperWires ?? []) {
      for (const endpoint of [wire.from, wire.to]) {
        const linkedProducer = linkedProducerByEntityId.get(endpoint.entityId);
        copperProtectedLayoutIds.add(
          linkedProducer === undefined
            ? `entity:${endpoint.entityId}`
            : producerLayoutIds.get(linkedProducer.id)!,
        );
      }
    }
    const reachNetworks: NativeBlueprintReachPlacementNetwork[] = [...endpoints.entries()].map(
      ([id, list]) => ({
        id,
        endpoints: list.map(({ id: endpointId, reach }) => {
          const layoutId = layoutIdByEndpointId.get(endpointId);
          if (layoutId === undefined) {
            throw new BlueprintJsonError('Reach endpoint has no physical layout candidate.');
          }
          return { layoutId, reach };
        }),
        mandatoryEdges: mandatoryByNetwork.get(id) ?? [],
      }),
    );
    const improved = improveNativeBlueprintReachPlacements(
      layoutCandidates,
      finalPlacements,
      reachNetworks,
      { protectedLayoutIds: copperProtectedLayoutIds },
    );
    if (improved.movedLayoutIds.length > 0) {
      finalPlacements = improved.positions;
      const movedLayoutIds = new Set(improved.movedLayoutIds);
      for (const [network, list] of endpoints) {
        endpoints.set(
          network,
          list.map((endpoint) => {
            const layoutId = layoutIdByEndpointId.get(endpoint.id);
            const position = layoutId === undefined ? undefined : finalPlacements.get(layoutId);
            if (layoutId === undefined || position === undefined) {
              throw new BlueprintJsonError('Reach endpoint has no resolved physical placement.');
            }
            if (!movedLayoutIds.has(layoutId)) return endpoint;
            return { ...endpoint, position, reach: { ...endpoint.reach, position } };
          }),
        );
      }
    }
  }

  for (const [network, list] of endpoints) {
    const byId = new Map(list.map((endpoint) => [endpoint.id, endpoint]));
    const hasUsableReachEndpoint = list.some(
      ({ reach }) =>
        reach.supported === true &&
        reach.quality === 'normal' &&
        reach.circuitWireMaxDistance !== undefined &&
        Number.isFinite(reach.circuitWireMaxDistance) &&
        reach.circuitWireMaxDistance >= 0,
    );
    const reachModelRequested = options.circuitWireReachProfiles !== undefined;
    const selectedEndpointTreeModels =
      options.modeledWireReach === true ? new Set<CircuitWireReachModel>() : undefined;
    let analysis: CircuitWireReachabilityAnalysis | undefined;
    if (reachModelRequested && hasUsableReachEndpoint) {
      analysis = analyzeCircuitWireReachability(
        list.map(({ reach }) => reach),
        mandatoryByNetwork.get(network),
      );
    }
    const networkName = ir.networks.find(({ id }) => id === network)?.name ?? String(network);
    if (
      reachModelRequested &&
      options.reportUnknownReachStatus === true &&
      !hasUsableReachEndpoint
    ) {
      circuitWireReachAdvisories.push(
        reachDiagnostic(
          'BPREACH003',
          'note',
          `Modeled circuit-wire reach is unavailable for Network "${networkName}" because the selected profile has no usable reach data. Export wiring is unchanged; native contact reach is unverified.`,
          network,
          undefined,
          'unavailable',
        ),
      );
    }
    if (analysis !== undefined) {
      for (const mandatory of analysis.mandatoryAssessments) {
        if (mandatory.assessment.status !== 'unknown') {
          selectedEndpointTreeModels?.add(mandatory.assessment.model);
        }
        const pair = JSON.stringify([mandatory.from, mandatory.to].sort());
        const source = mandatorySources.get(pair);
        if (mandatory.assessment.status === 'beyond-model-reach') {
          circuitWireReachAdvisories.push(
            reachDiagnostic(
              'BPREACH001',
              'warning',
              `Modeled circuit-wire reach (${mandatory.assessment.model}) estimates explicit bind ${mandatory.from} ↔ ${mandatory.to} on Network "${networkName}" at distance ${mandatory.assessment.distance}, above limit ${mandatory.assessment.limit}. ${relayPreviewSettings === undefined ? 'Export wiring is unchanged;' : 'This explicit bind is preserved; relay preview only considers automatic edges;'} native contact reach is unverified.`,
              network,
              source,
              mandatory.assessment.model,
            ),
          );
        } else if (mandatory.assessment.status === 'unknown') {
          circuitWireReachAdvisories.push(
            reachDiagnostic(
              'BPREACH003',
              'note',
              `Modeled circuit-wire reach is unknown for explicit bind ${mandatory.from} ↔ ${mandatory.to} on Network "${networkName}"; trusted normal-quality reach data is unavailable.`,
              network,
              source,
              'unavailable',
            ),
          );
        }
      }
      if (analysis.status === 'requires-unknown') {
        const unknownEdge = analysis.unknownEdges[0];
        if (unknownEdge !== undefined) {
          const mandatorySource = mandatorySources.get(
            JSON.stringify([unknownEdge.from, unknownEdge.to].sort()),
          );
          circuitWireReachAdvisories.push(
            reachDiagnostic(
              'BPREACH003',
              'note',
              `Modeled circuit-wire reach is unknown for ${analysis.unknownEdges.length} selected edge(s) on Network "${networkName}"; the advisory tree includes edges without trusted normal-quality reach facts.`,
              network,
              mandatorySource,
              'unavailable',
            ),
          );
        }
      }
    }
    const modeledTree =
      options.modeledWireReach === true && analysis?.status === 'reachable-within-model'
        ? analysis
        : undefined;
    const modeledTreeSelected = modeledTree !== undefined;
    const exportedEdges =
      modeledTree?.edges ??
      analysis?.exportedEdges ??
      completeCircuitWireMst(list, mandatoryByNetwork.get(network));
    if (relayPreviewSettings !== undefined) {
      for (const edge of exportedEdges) {
        if (edge.kind !== 'automatic') continue;
        const left = byId.get(edge.from);
        const right = byId.get(edge.to);
        if (left === undefined || right === undefined) continue;
        if (assessCircuitWireReach(left.reach, right.reach).status !== 'beyond-model-reach') {
          continue;
        }
        const color = lowered.networkColors.get(network);
        if (color === undefined) continue;
        relayPreviewState ??= createInternalRelayPreviewState(
          layoutCandidates,
          finalPlacements,
          ir.producers,
          producerLayoutIds,
          numbers,
          sortedEntities,
          linkedEntityIds,
          endpoints,
          ir.producers.length + sortedEntities.length + 1,
        );
        previewRelayForAutomaticEdge({
          state: relayPreviewState,
          settings: relayPreviewSettings,
          network,
          color,
          edge,
          left,
          right,
          networkEndpoints: list,
          addOwner,
        });
      }
    }
    if (analysis?.status === 'disconnected' && analysis.blockedPair !== undefined) {
      const { from, to, assessment } = analysis.blockedPair;
      const left = byId.get(from);
      const right = byId.get(to);
      const previewState = relayPreviewState;
      const relayReplacementCount =
        previewState === undefined
          ? 0
          : exportedEdges.filter((edge) => previewState.replacements.has(edge)).length;
      const relayRepairComplete =
        relayPreviewSettings !== undefined &&
        previewState !== undefined &&
        selectedTreeHasOnlyModeledReachableSegments(
          exportedEdges,
          byId,
          analysis,
          previewState.replacements,
        );
      const outcome =
        relayPreviewSettings === undefined
          ? 'Export wiring is unchanged; native contact reach is unverified.'
          : relayRepairComplete
            ? `The original endpoint-only graph is disconnected; the relay preview restores modeled connectivity across the selected tree by replacing ${relayReplacementCount} automatic edge(s). Native contact reach is unverified.`
            : relayReplacementCount > 0
              ? `The original endpoint-only graph is disconnected; the relay preview only partially replaced the selected tree (${relayReplacementCount} automatic edge(s)). An overlong, mandatory, or unknown segment remains, so modeled reach is incomplete. Native contact reach is unverified.`
              : 'The original endpoint-only graph is disconnected; relay preview did not replace the overlong edge, so it remains in the selected tree. Native contact reach is unverified.';
      circuitWireReachAdvisories.push(
        reachDiagnostic(
          'BPREACH002',
          'warning',
          `Modeled circuit-wire reach (${assessment.model}) finds no connected tree for Network "${networkName}"; the nearest blocked contacts ${from} ↔ ${to} are at distance ${assessment.distance}, above limit ${assessment.limit}. ${outcome}`,
          network,
          left?.source ?? right?.source,
          assessment.model,
        ),
      );
    }
    if (analysis !== undefined) {
      for (const edge of exportedEdges) {
        if (edge.kind !== 'automatic') continue;
        const left = byId.get(edge.from)!;
        const right = byId.get(edge.to)!;
        const assessment = assessCircuitWireReach(left.reach, right.reach);
        if (assessment.status !== 'unknown') {
          selectedEndpointTreeModels?.add(assessment.model);
        }
        if (assessment.status !== 'beyond-model-reach') continue;
        const relayReplacement = relayPreviewState?.replacements.get(edge);
        const relayFailure = relayPreviewState?.failures.get(edge);
        const alternateTree =
          relayReplacement !== undefined
            ? `A straight relay preview replaced this selected edge using ${assessment.model}.`
            : relayFailure !== undefined
              ? `Relay preview unavailable (${relayFailure}); the original edge is preserved.`
              : analysis.status === 'reachable-within-model'
                ? 'A fully in-range alternate tree exists, but this selected edge is preserved.'
                : analysis.status === 'requires-unknown'
                  ? 'The advisory completion needs unknown reach facts; the selected edge is preserved.'
                  : 'No fully in-range alternate tree was found; the selected edge is preserved.';
        circuitWireReachAdvisories.push(
          reachDiagnostic(
            'BPREACH004',
            'warning',
            `Modeled circuit-wire reach (${assessment.model}) estimates selected automatic contact ${edge.from} ↔ ${edge.to} on Network "${networkName}" at distance ${assessment.distance}, above limit ${assessment.limit}. ${alternateTree} Native contact reach is unverified.`,
            network,
            right.source ?? left.source,
            assessment.model,
          ),
        );
      }
    }
    if (options.modeledWireReach === true && list.length > 1) {
      const selectedEndpointTreeModel = summarizeCircuitWireReachModels(selectedEndpointTreeModels);
      const relayReplacementCount = exportedEdges.filter(
        (edge) => relayPreviewState?.replacements.has(edge) ?? false,
      ).length;
      const fallbackReason =
        analysis === undefined
          ? 'trusted reach data is unavailable'
          : `model status is ${analysis.status}`;
      circuitWireReachAdvisories.push(
        reachDiagnostic(
          'BPREACH005',
          'note',
          modeledTreeSelected
            ? `Opt-in modeled wire selection used the reachable-within-model tree for Network "${networkName}"; selected endpoint-tree reach summary (known assessments only): ${selectedEndpointTreeModel}. This is not native game validation.`
            : relayReplacementCount > 0
              ? `Opt-in modeled wire selection kept the existing automatic tree for Network "${networkName}" because ${fallbackReason}; the relay preview replaced ${relayReplacementCount} selected overlong edge(s). Selected endpoint-tree reach summary (known assessments only): ${selectedEndpointTreeModel}. This is not native game validation.`
              : `Opt-in modeled wire selection kept the existing automatic wires for Network "${networkName}" because ${fallbackReason}. Selected endpoint-tree reach summary (known assessments only): ${selectedEndpointTreeModel}. This is not native game validation.`,
          network,
          undefined,
          selectedEndpointTreeModel,
        ),
      );
    }
    for (const edge of exportedEdges) {
      const relayReplacement = relayPreviewState?.replacements.get(edge);
      if (relayReplacement !== undefined) {
        wires.push(...relayReplacement.wires);
        presentationWires.push(...relayReplacement.presentationWires);
        continue;
      }
      const left = byId.get(edge.from)!;
      const right = byId.get(edge.to)!;
      const source = immutableSource(
        edge.kind === 'mandatory'
          ? mandatorySources.get(JSON.stringify([edge.from, edge.to].sort()))
          : (right.source ?? left.source),
      );
      wires.push({
        from: { entityNumber: left.entityNumber, connector: left.connector },
        to: { entityNumber: right.entityNumber, connector: right.connector },
        ...(source === undefined ? {} : { source }),
      });
      presentationWires.push({
        kind: edge.kind === 'mandatory' ? 'mandatory-circuit' : 'circuit',
        networkIds: [network],
      });
    }
  }
  let previousCopperWireKey: string | undefined;
  for (const wire of ir.copperWires ?? []) {
    const endpointNumber = (endpoint: EntityCopperWire['from']): number => {
      if (endpoint.nativeWireConnectorId !== 5 && endpoint.nativeWireConnectorId !== 6) {
        throw new BlueprintJsonError(
          'Copper wire endpoint has an unsupported native connector ID.',
          wire.provenance.source,
        );
      }
      const entity = entitiesById.get(endpoint.entityId);
      if (
        entity === undefined ||
        !entity.copperWireConnectorIds?.includes(endpoint.nativeWireConnectorId)
      ) {
        throw new BlueprintJsonError(
          'Copper wire endpoint is not authorized by its physical Entity capability record.',
          wire.provenance.source,
        );
      }
      const entityNumber = entityNumbers.get(endpoint.entityId);
      if (entityNumber === undefined) {
        throw new BlueprintJsonError(
          'Copper wire endpoint has no emitted physical Entity.',
          wire.provenance.source,
        );
      }
      return entityNumber;
    };
    if (
      wire.from.entityId === wire.to.entityId &&
      wire.from.nativeWireConnectorId === wire.to.nativeWireConnectorId
    ) {
      throw new BlueprintJsonError(
        'A copper endpoint cannot be wired to itself.',
        wire.provenance.source,
      );
    }
    const key = JSON.stringify([
      wire.from.entityId,
      wire.from.nativeWireConnectorId,
      wire.to.entityId,
      wire.to.nativeWireConnectorId,
    ]);
    const fromPrecedesTo =
      wire.from.entityId < wire.to.entityId ||
      (wire.from.entityId === wire.to.entityId &&
        wire.from.nativeWireConnectorId < wire.to.nativeWireConnectorId);
    if (!fromPrecedesTo) {
      throw new BlueprintJsonError(
        'Copper wire endpoints must use canonical undirected order.',
        wire.provenance.source,
      );
    }
    if (previousCopperWireKey !== undefined && previousCopperWireKey >= key) {
      throw new BlueprintJsonError(
        previousCopperWireKey === key
          ? 'Duplicate copper wire edge.'
          : 'Copper wires must be canonically sorted.',
        wire.provenance.source,
      );
    }
    previousCopperWireKey = key;
    const fromEntityNumber = endpointNumber(wire.from);
    const toEntityNumber = endpointNumber(wire.to);
    copperContactKeys.add(`${fromEntityNumber}:${wire.from.nativeWireConnectorId}`);
    copperContactKeys.add(`${toEntityNumber}:${wire.to.nativeWireConnectorId}`);
    wires.push({
      from: { entityNumber: fromEntityNumber, connector: wire.from.nativeWireConnectorId },
      to: { entityNumber: toEntityNumber, connector: wire.to.nativeWireConnectorId },
      source: immutableSource(wire.provenance.source)!,
    });
    presentationWires.push({ kind: 'copper', networkIds: [] });
  }

  const entities: NativeBlueprintEntity[] = lowered.combinators.map(
    ({ producer, entity }, index) => {
      const linked = linkedEntities.get(producer.id);
      const position = producerPosition(producer);
      let native: Record<string, unknown>;
      if (linked === undefined) {
        native = {
          ...entity,
          position: { x: position.x, y: position.y },
          direction: position.direction,
        };
      } else if (
        linked.configuration?.mode === 'arithmetic' ||
        linked.configuration?.mode === 'decider' ||
        linked.configuration?.mode === 'selector'
      ) {
        native = {
          name: linked.prototypeName,
          control_behavior: entity.control_behavior,
          position: { x: position.x, y: position.y },
          direction: position.direction,
        };
      } else if (linked.configuration?.mode === 'constant') {
        native = {
          name: linked.prototypeName,
          control_behavior: constantEntityControlBehavior(linked.configuration.value),
          position: { x: position.x, y: position.y },
          direction: position.direction,
        };
      } else {
        throw new BlueprintJsonError(
          'Linked Entity requires Constant, Arithmetic, Decider, or Selector configuration.',
          linked.provenance.source,
        );
      }
      if (
        options.playerDescriptionsBySourceIdentity !== undefined &&
        producer.kind === 'decider' &&
        producer.provenance.source !== undefined
      ) {
        const identity = sourceCallIdentity(
          producer.provenance.source,
          producer.provenance.instancePath,
        );
        const description = options.playerDescriptionsBySourceIdentity.get(identity);
        if (description !== undefined) native = { ...native, player_description: description };
      }
      const source = immutableSource(linked?.provenance.source ?? producer.provenance.source);
      return {
        entityNumber: numbers.get(producer.id)!,
        native: native as NativeBlueprintJsonObject,
        ...(source === undefined ? {} : { source }),
      };
    },
  );

  for (const [index, entity] of sortedEntities.entries()) {
    if (linkedEntityIds.has(entity.id)) continue;
    const typedConfiguration = typedConfigurations.get(entity.id);
    const rawConfiguration = rawConfigurations.get(entity.id);
    const position = entityPosition(entity.id);
    const native: Record<string, unknown> = {
      name: entity.prototypeName,
      ...(typedConfiguration !== undefined
        ? { control_behavior: entityControlBehavior(typedConfiguration) }
        : {}),
      position: { x: position.x, y: position.y },
      direction: position.direction,
    };
    entities.push({
      entityNumber: ir.producers.length + index + 1,
      native: native as NativeBlueprintJsonObject,
      ...(rawConfiguration === undefined
        ? {}
        : { nativeBeforeNumber: rawConfiguration as NativeBlueprintJsonObject }),
      ...(entity.provenance.source === undefined
        ? {}
        : { source: immutableSource(entity.provenance.source)! }),
    });
  }
  entities.push(...(relayPreviewState?.entities ?? []));

  const fcir = deepFreeze({
    header: {
      item: 'blueprint' as const,
      label: options.label,
      version: options.nativeHeader?.version ?? DEFAULT_NATIVE_BLUEPRINT_VERSION,
      icons: options.nativeHeader?.icons ?? DEFAULT_NATIVE_BLUEPRINT_ICONS,
    },
    entities,
    wires,
  });
  validateNativeBlueprintFcir(fcir, options.internalJsonValidationLimits);
  const presentationEntities: BlueprintPresentationEntity[] = fcir.entities.map(
    ({ entityNumber }) => {
      const owners = ownersByEntityNumber.get(entityNumber);
      if (owners === undefined || owners.size === 0)
        throw new BlueprintJsonError(
          `Native entity ${entityNumber} has no physical or producer owner.`,
        );
      return {
        entityNumber,
        owners: [...owners.values()].sort((left, right) => {
          return presentationOwnerKey(left).localeCompare(presentationOwnerKey(right));
        }),
      };
    },
  );
  if (presentationEntities.length !== ownersByEntityNumber.size)
    throw new BlueprintJsonError('Presentation identity contains a non-emitted native entity.');

  const contactsByKey = new Map<
    string,
    { entityNumber: number; connector: number; networks: Set<NetworkId> }
  >();
  const addPresentationContact = (
    entityNumber: number,
    nativeConnector: number,
    network?: NetworkId,
  ): void => {
    const key = `${entityNumber}:${nativeConnector}`;
    const contact = contactsByKey.get(key) ?? {
      entityNumber,
      connector: nativeConnector,
      networks: new Set<NetworkId>(),
    };
    if (network !== undefined) contact.networks.add(network);
    contactsByKey.set(key, contact);
  };
  for (const [network, list] of endpoints) {
    for (const endpoint of list)
      addPresentationContact(endpoint.entityNumber, endpoint.connector, network);
  }
  for (const wire of fcir.wires) {
    addPresentationContact(wire.from.entityNumber, wire.from.connector);
    addPresentationContact(wire.to.entityNumber, wire.to.connector);
  }
  const presentation: BlueprintPresentationSidecar = deepFreeze({
    entities: presentationEntities,
    contacts: [...contactsByKey.values()]
      .sort(
        (left, right) => left.entityNumber - right.entityNumber || left.connector - right.connector,
      )
      .map(({ entityNumber, connector: nativeConnector, networks }) => ({
        entityNumber,
        connector: nativeConnector,
        networkIds: [...networks].sort(),
        copper: copperContactKeys.has(`${entityNumber}:${nativeConnector}`),
      })),
    wires: presentationWires.map((wire, index) => ({ index, ...wire })),
  });
  if (presentation.wires.length !== fcir.wires.length)
    throw new TypeError('Blueprint presentation wires must align with the exported wire tuples.');
  return Object.freeze({
    fcir,
    presentation,
    ...(placementAdvisories.length === 0
      ? {}
      : { placementAdvisories: Object.freeze(placementAdvisories) }),
    ...(options.circuitWireReachProfiles === undefined && options.modeledWireReach !== true
      ? {}
      : { circuitWireReachAdvisories: Object.freeze(circuitWireReachAdvisories) }),
  });
}

/** Compatibility accessor for callers that need only the native document. */
export function buildNativeBlueprintFcir(
  ir: NativeCircuitIr,
  options: NativeBlueprintProjectionOptions,
): NativeBlueprintFcir {
  return buildNativeBlueprintProjection(ir, options).fcir;
}
