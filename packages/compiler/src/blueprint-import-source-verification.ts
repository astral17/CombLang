import { BlueprintDocumentError } from '@comblang/blueprint/errors';
import { classifyBlueprintDocument } from '@comblang/blueprint/classification';
import {
  analyzeBlueprintImport,
  type BlueprintImportAnalysis,
  type BlueprintImportEntity,
} from '@comblang/blueprint/import-analysis';
import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  type LosslessJsonValue,
  parseLosslessJson,
} from '@comblang/blueprint/document';
import { BlueprintJsonError } from './blueprint-native-config.js';
import { emitNativeBlueprintJson } from './native-blueprint-emitter.js';
import {
  buildNativeBlueprintFcir,
  nativeProducerCircuitConnector,
} from './native-blueprint-projector.js';
import { sameSignal, type ConstantConfiguration, type SignalId } from '@comblang/factorio';
import {
  sourceFileId,
  type Diagnostic,
  type NetworkId,
  type ProducerId,
  type SourceSpan,
} from '@comblang/shared';

import {
  analyzeCanonicalBlueprintImport,
  type CanonicalBlueprintImportResult,
  type CanonicalBlueprintImportDiagnostic,
  type CanonicalBlueprintImportEntity,
  type CanonicalBlueprintImportNetwork,
  type BlueprintImportProfileMappingEntry,
} from './blueprint-import-canonical-families.js';
import type {
  CanonicalBlueprintSourceDiagnostic,
  CanonicalBlueprintSourceResult,
  BlueprintSourceEntityCorrespondence,
  BlueprintSourceNetworkCorrespondence,
  BlueprintSourceWireCorrespondence,
} from './blueprint-import-source-assembly.js';
import { requiredBlueprintSourceNetworks } from './blueprint-import-required-networks.js';
import { blueprintOutputAliasStatement } from './blueprint-import-output-networks.js';
import {
  resolveEntityReplayProfile,
  type TrustedEntityReplayContext,
} from './entity-replay-context.js';
import type {
  ArithmeticProducerConfig,
  CircuitProducerNode,
  DeciderProducerConfig,
  LogicalConditionLeft,
  LogicalConditionRight,
  LogicalArithmeticOperand,
  LogicalArithmeticOutput,
  LogicalDeciderCondition,
  LogicalDeciderOutput,
  LogicalDeciderOutputSignal,
  LogicalNetworkRef,
  NativeCircuitIr,
  SelectorProducerConfig,
} from './ir.js';
import type { DirectElaborationPlan } from './direct-plan-schema.js';
import type {
  EntityId,
  EntityPhysicalRecord,
  EntityProfile,
  EntityProfileRef,
  MandatoryCircuitWireEndpoint,
} from './entity.js';
import type { ResolvedCircuit } from './resolved-circuit.js';
import {
  resolvedCircuitPlanFingerprint,
  validateResolvedCircuit,
} from './resolved-circuit-public.js';

export interface CompiledCanonicalBlueprintSource {
  readonly source: Readonly<{ readonly path: string; readonly text: string }>;
  readonly plan?: DirectElaborationPlan;
  readonly resolvedCircuit?: ResolvedCircuit;
  readonly diagnostics: readonly Diagnostic[];
}

export interface CanonicalBlueprintSourceVerificationMismatch {
  readonly category: 'source-verification-mismatch';
  readonly message: string;
  readonly path: string;
  readonly entityNumber?: number;
  readonly source?: SourceSpan;
}

export type CanonicalBlueprintSourceVerificationDiagnostic =
  | CanonicalBlueprintSourceDiagnostic
  | CanonicalBlueprintImportDiagnostic
  | Diagnostic
  | CanonicalBlueprintSourceVerificationMismatch;

export interface CanonicalBlueprintSourceEntityVerification {
  readonly entityNumber: number;
  readonly producerId?: ProducerId;
  readonly entityId: EntityId;
  readonly nativeEntityNumber: number;
}

export interface CanonicalBlueprintSourceNetworkVerification {
  readonly network: NetworkId;
  readonly projectedNetwork: NetworkId;
  readonly compiledNetwork?: NetworkId;
}

export interface CanonicalBlueprintSourceVerificationResult {
  readonly state: 'verified' | 'blocked';
  readonly diagnostics: readonly CanonicalBlueprintSourceVerificationDiagnostic[];
  readonly entities: readonly CanonicalBlueprintSourceEntityVerification[];
  readonly networks: readonly CanonicalBlueprintSourceNetworkVerification[];
}

const emptyEntities: readonly CanonicalBlueprintSourceEntityVerification[] = Object.freeze([]);
const emptyNetworks: readonly CanonicalBlueprintSourceNetworkVerification[] = Object.freeze([]);

function snapshotSourceSpan(span: SourceSpan): SourceSpan {
  return Object.freeze({ fileId: span.fileId, start: span.start, end: span.end });
}

interface ExpectedEntity {
  readonly imported: CanonicalBlueprintImportEntity;
  readonly correspondence: BlueprintSourceEntityCorrespondence;
  readonly inventory: BlueprintImportEntity;
}

interface MatchedEntity extends ExpectedEntity {
  readonly producer?: CircuitProducerNode;
  readonly physical: EntityPhysicalRecord;
  readonly nativeEntityNumber: number;
}

type ProducerBlueprintImportEntity = Exclude<
  CanonicalBlueprintImportEntity,
  { family: 'ordinary' }
>;

function snapshotDiagnostic<T extends object>(diagnostic: T): T {
  const copy = Object.assign({}, diagnostic) as Record<string, unknown>;
  for (const key of ['source', 'span'] as const) {
    const value = copy[key];
    if (typeof value === 'object' && value !== null) {
      copy[key] = snapshotSourceSpan(value as SourceSpan);
    }
  }
  if (Array.isArray(copy.related)) {
    copy.related = Object.freeze(
      copy.related.map((item: unknown) => {
        if (typeof item !== 'object' || item === null) return item;
        const related = Object.assign({}, item) as Record<string, unknown>;
        const span = related.span;
        if (typeof span === 'object' && span !== null) {
          related.span = snapshotSourceSpan(span as SourceSpan);
        }
        return Object.freeze(related);
      }),
    );
  }
  if (Array.isArray(copy.instancePath)) copy.instancePath = Object.freeze([...copy.instancePath]);
  if (Array.isArray(copy.instancePaths)) {
    copy.instancePaths = Object.freeze(
      copy.instancePaths.map((path: readonly unknown[]) => Object.freeze([...path])),
    );
  }
  return Object.freeze(copy) as T;
}

function mismatch(
  path: string,
  message: string,
  source?: SourceSpan,
  entityNumber?: number,
): CanonicalBlueprintSourceVerificationMismatch {
  return Object.freeze({
    category: 'source-verification-mismatch',
    path,
    message,
    ...(entityNumber === undefined ? {} : { entityNumber }),
    ...(source === undefined ? {} : { source: Object.freeze({ ...source }) }),
  });
}

function result(
  state: CanonicalBlueprintSourceVerificationResult['state'],
  diagnostics: readonly CanonicalBlueprintSourceVerificationDiagnostic[],
  entities: readonly CanonicalBlueprintSourceEntityVerification[] = emptyEntities,
  networks: readonly CanonicalBlueprintSourceNetworkVerification[] = emptyNetworks,
): CanonicalBlueprintSourceVerificationResult {
  return Object.freeze({
    state,
    diagnostics: Object.freeze(diagnostics.map((diagnostic) => snapshotDiagnostic(diagnostic))),
    entities: Object.freeze(entities.map((entity) => Object.freeze({ ...entity }))),
    networks: Object.freeze(networks.map((network) => Object.freeze({ ...network }))),
  });
}

function sourceKey(span: SourceSpan | undefined): string | undefined {
  return span === undefined ? undefined : `${span.fileId}\u0000${span.start}\u0000${span.end}`;
}

function sameSpan(left: SourceSpan | undefined, right: SourceSpan): boolean {
  return (
    left !== undefined &&
    left.fileId === right.fileId &&
    left.start === right.start &&
    left.end === right.end
  );
}

function rootInstance(instancePath: readonly string[]): boolean {
  return instancePath.length === 0;
}

function spanWithin(candidate: SourceSpan | undefined, container: SourceSpan): boolean {
  return (
    candidate !== undefined &&
    candidate.fileId === container.fileId &&
    candidate.start >= container.start &&
    candidate.end <= container.end
  );
}

function indexBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const result = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const bucket = result.get(key);
    if (bucket === undefined) result.set(key, [item]);
    else bucket.push(item);
  }
  return result;
}

function sameProfileRef(left: EntityProfileRef, right: EntityProfileRef): boolean {
  return (
    left.prototypeKey === right.prototypeKey &&
    left.profileId === right.profileId &&
    left.database.schemaVersion === right.database.schemaVersion &&
    left.database.identity === right.database.identity
  );
}

function canonicalPrototypeName(entity: CanonicalBlueprintImportEntity): string {
  if (entity.family === 'ordinary') return entity.nativeName;
  if (entity.family === 'constant') return 'constant-combinator';
  if (entity.family === 'arithmetic') return 'arithmetic-combinator';
  if (entity.family === 'decider') return 'decider-combinator';
  return 'selector-combinator';
}

function sameLosslessJson(left: LosslessJsonValue, right: LosslessJsonValue): boolean {
  if (left === null || typeof left === 'string' || typeof left === 'boolean') return left === right;
  if (left instanceof LosslessJsonNumber) {
    if (!(right instanceof LosslessJsonNumber)) return false;
    const leftNumber = left.toNumberIfExact();
    const rightNumber = right.toNumberIfExact();
    return (
      leftNumber !== undefined && rightNumber !== undefined && Object.is(leftNumber, rightNumber)
    );
  }
  if (left instanceof LosslessJsonArray) {
    return (
      right instanceof LosslessJsonArray &&
      left.items.length === right.items.length &&
      left.items.every((item, index) => sameLosslessJson(item, right.items[index]!))
    );
  }
  if (!(right instanceof LosslessJsonObject)) return false;
  if (left.entries.length !== right.entries.length) return false;
  const rightEntries = new Map(right.entries);
  return left.entries.every(
    ([key, value]) => rightEntries.has(key) && sameLosslessJson(value, rightEntries.get(key)!),
  );
}

function sameImportedOrdinaryEndpoints(
  actual: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>['endpoints'],
  expected: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>['endpoints'],
  remap: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (actual.length !== expected.length) return false;
  return expected.every((endpoint) => {
    const mappedNetwork = remap.get(endpoint.network);
    return (
      mappedNetwork !== undefined &&
      actual.filter(
        (candidate) =>
          candidate.connectorId === endpoint.connectorId &&
          candidate.color === endpoint.color &&
          candidate.network === mappedNetwork,
      ).length === 1
    );
  });
}

function sameOrdinaryEndpoints(
  imported: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>,
  physical: EntityPhysicalRecord,
  profile: EntityProfile,
  networkMap: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (physical.connectorBindings.length !== imported.endpoints.length) return false;
  const expectedById = new Map(
    imported.endpoints.map((endpoint) => [endpoint.connectorId, endpoint] as const),
  );
  const lanesByNativeId = new Map<
    number,
    { readonly connector: string; readonly lane: string; readonly color: 'red' | 'green' }
  >();
  for (const connector of profile.connectors) {
    for (const lane of connector.lanes) {
      if (lane.nativeEndpoint !== undefined) {
        lanesByNativeId.set(lane.nativeEndpoint.nativeWireConnectorId, {
          connector: connector.key,
          lane: lane.key,
          color: lane.color,
        });
      }
    }
  }
  const used = new Set<number>();
  for (const binding of physical.connectorBindings) {
    const nativeId = binding.nativeWireConnectorId;
    const expected = nativeId === undefined ? undefined : expectedById.get(nativeId);
    const lane = nativeId === undefined ? undefined : lanesByNativeId.get(nativeId);
    if (
      nativeId === undefined ||
      expected === undefined ||
      lane === undefined ||
      binding.network === undefined ||
      networkMap.get(expected.network) !== binding.network ||
      binding.endpoint.connector !== lane.connector ||
      binding.endpoint.lane !== lane.lane ||
      binding.endpoint.color !== expected.color ||
      lane.color !== expected.color ||
      used.has(nativeId)
    ) {
      return false;
    }
    used.add(nativeId);
  }
  return used.size === expectedById.size;
}

function sameNumber(left: number, right: number): boolean {
  return Object.is(left, right);
}

function sameExactSignal(left: SignalId, right: SignalId): boolean {
  return (
    sameSignal(left, right) &&
    Object.hasOwn(left, 'quality') === Object.hasOwn(right, 'quality') &&
    left.quality === right.quality
  );
}

function sameConstantConfiguration(
  left: ConstantConfiguration,
  right: ConstantConfiguration,
): boolean {
  if (left.isOn !== right.isOn || left.sections.length !== right.sections.length) return false;
  for (let sectionIndex = 0; sectionIndex < left.sections.length; sectionIndex += 1) {
    const leftSection = left.sections[sectionIndex]!;
    const rightSection = right.sections[sectionIndex]!;
    if (
      leftSection.active !== rightSection.active ||
      !sameNumber(leftSection.multiplier, rightSection.multiplier) ||
      Object.hasOwn(leftSection, 'group') !== Object.hasOwn(rightSection, 'group') ||
      leftSection.group !== rightSection.group ||
      leftSection.filters.length !== rightSection.filters.length
    ) {
      return false;
    }
    for (let filterIndex = 0; filterIndex < leftSection.filters.length; filterIndex += 1) {
      const leftFilter = leftSection.filters[filterIndex]!;
      const rightFilter = rightSection.filters[filterIndex]!;
      if (
        !sameSignal(leftFilter.signal, rightFilter.signal) ||
        !sameNumber(leftFilter.value, rightFilter.value) ||
        leftFilter.importFrom !== rightFilter.importFrom
      ) {
        return false;
      }
    }
  }
  return true;
}

function sameNetworkRef(
  left: LogicalNetworkRef,
  right: LogicalNetworkRef,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.refKind !== right.refKind) return false;
  if (left.refKind === 'single' && right.refKind === 'single') {
    return (remap === undefined ? left.network : remap.get(left.network)) === right.network;
  }
  if (left.refKind === 'pair' && right.refKind === 'pair') {
    return (
      (remap === undefined ? left.networks[0] : remap.get(left.networks[0])) ===
        right.networks[0] &&
      (remap === undefined ? left.networks[1] : remap.get(left.networks[1])) === right.networks[1]
    );
  }
  return false;
}

function sameOperand(
  left: LogicalArithmeticOperand,
  right: LogicalArithmeticOperand,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'constant' && right.kind === 'constant') {
    return sameNumber(left.value, right.value);
  }
  if (left.kind === 'signal' && right.kind === 'signal') {
    return sameSignal(left.signal, right.signal) && sameNetworkRef(left, right, remap);
  }
  if (left.kind === 'each' && right.kind === 'each') return sameNetworkRef(left, right, remap);
  return false;
}

function sameOutput(left: LogicalArithmeticOutput, right: LogicalArithmeticOutput): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'each' || (right.kind === 'signal' && sameSignal(left.signal, right.signal));
}

function sameArithmeticConfiguration(
  left: ArithmeticProducerConfig,
  right: ArithmeticProducerConfig,
  remap: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  return (
    left.operation === right.operation &&
    sameOperand(left.left, right.left, remap) &&
    sameOperand(left.right, right.right, remap) &&
    sameOutput(left.output, right.output)
  );
}

function sameArithmeticPhysicalConfiguration(
  left: ArithmeticProducerConfig,
  right: Extract<EntityPhysicalRecord['configuration'], { mode: 'arithmetic' }>,
): boolean {
  return (
    left.operation === right.operation &&
    sameOperand(left.left, right.left) &&
    sameOperand(left.right, right.right) &&
    sameOutput(left.output, right.output)
  );
}

function sameSelectorConfiguration(
  left: SelectorProducerConfig,
  right: SelectorProducerConfig,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.operation !== right.operation || !sameNetworkRef(left.input, right.input, remap)) {
    return false;
  }
  if (left.operation === 'select' && right.operation === 'select') {
    if (left.selectMax !== right.selectMax) return false;
    if (typeof left.index === 'number') {
      return typeof right.index === 'number' && sameNumber(left.index, right.index);
    }
    return typeof right.index !== 'number' && sameExactSignal(left.index, right.index);
  }
  return (
    left.operation === 'count' &&
    right.operation === 'count' &&
    sameExactSignal(left.output, right.output)
  );
}

function sameSelectorPhysicalConfiguration(
  left: SelectorProducerConfig,
  right: Extract<EntityPhysicalRecord['configuration'], { mode: 'selector' }>,
): boolean {
  return sameSelectorConfiguration(left, right);
}

function sameDeciderConditionLeft(
  left: LogicalConditionLeft,
  right: LogicalConditionLeft,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'wildcard' && right.kind === 'wildcard') {
    return left.value === right.value && sameNetworkRef(left, right, remap);
  }
  if (left.kind === 'signal' && right.kind === 'signal') {
    return sameSignal(left.signal, right.signal) && sameNetworkRef(left, right, remap);
  }
  return false;
}

function sameDeciderScalarOperand(
  left: LogicalConditionRight,
  right: LogicalConditionRight,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'constant' && right.kind === 'constant') {
    return sameNumber(left.value, right.value);
  }
  if (left.kind === 'signal' && right.kind === 'signal') {
    return sameSignal(left.signal, right.signal) && sameNetworkRef(left, right, remap);
  }
  if (left.kind === 'wildcard' && right.kind === 'wildcard') {
    return left.value === right.value && sameNetworkRef(left, right, remap);
  }
  return false;
}

function appendAssociativeConditionTerms(
  condition: LogicalDeciderCondition,
  kind: 'and' | 'or',
  terms: LogicalDeciderCondition[],
): void {
  if (condition.kind === 'compare' || condition.kind !== kind) {
    terms.push(condition);
    return;
  }
  for (const child of condition.conditions) appendAssociativeConditionTerms(child, kind, terms);
}

function sameDeciderCondition(
  left: LogicalDeciderCondition,
  right: LogicalDeciderCondition,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'compare' && right.kind === 'compare') {
    return (
      sameDeciderConditionLeft(left.left, right.left, remap) &&
      left.comparator === right.comparator &&
      sameDeciderScalarOperand(left.right, right.right, remap)
    );
  }
  if (
    (left.kind === 'and' || left.kind === 'or') &&
    (right.kind === 'and' || right.kind === 'or')
  ) {
    // Native rows form flat groups; source operators build binary groups.
    // Compare their ordered terms without reordering or distributing AND/OR.
    const leftTerms: LogicalDeciderCondition[] = [];
    const rightTerms: LogicalDeciderCondition[] = [];
    appendAssociativeConditionTerms(left, left.kind, leftTerms);
    appendAssociativeConditionTerms(right, right.kind, rightTerms);
    if (leftTerms.length !== rightTerms.length) return false;
    for (let index = 0; index < leftTerms.length; index += 1) {
      if (!sameDeciderCondition(leftTerms[index]!, rightTerms[index]!, remap)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function sameDeciderOutputSignal(
  left: LogicalDeciderOutputSignal,
  right: LogicalDeciderOutputSignal,
): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'wildcard' && right.kind === 'wildcard'
    ? left.value === right.value
    : left.kind === 'signal' && right.kind === 'signal' && sameSignal(left.signal, right.signal);
}

function sameDeciderOutputRows(
  left: readonly LogicalDeciderOutput[],
  right: readonly LogicalDeciderOutput[],
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const leftRow = left[index]!;
    const rightRow = right[index]!;
    const leftHasInput = Object.hasOwn(leftRow, 'input');
    const rightHasInput = Object.hasOwn(rightRow, 'input');
    if (
      leftRow.mode !== rightRow.mode ||
      !sameDeciderOutputSignal(leftRow.signal, rightRow.signal) ||
      leftHasInput !== rightHasInput ||
      (leftRow.input === undefined) !== (rightRow.input === undefined)
    ) {
      return false;
    }
    if (
      leftRow.input !== undefined &&
      rightRow.input !== undefined &&
      !sameNetworkRef(leftRow.input, rightRow.input, remap)
    ) {
      return false;
    }
    if (
      leftRow.mode === 'constant' &&
      rightRow.mode === 'constant' &&
      !sameNumber(leftRow.value, rightRow.value)
    ) {
      return false;
    }
  }
  return true;
}

function sameDeciderConfiguration(
  left: DeciderProducerConfig,
  right: DeciderProducerConfig,
  remap?: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  const leftHasElseOutputs = Object.hasOwn(left, 'elseOutputs');
  const rightHasElseOutputs = Object.hasOwn(right, 'elseOutputs');
  if (
    leftHasElseOutputs !== rightHasElseOutputs ||
    (left.elseOutputs === undefined) !== (right.elseOutputs === undefined) ||
    !sameDeciderCondition(left.condition, right.condition, remap) ||
    !sameDeciderOutputRows(left.outputs, right.outputs, remap)
  ) {
    return false;
  }
  if (left.elseOutputs === undefined && right.elseOutputs === undefined) return true;
  if (left.elseOutputs === undefined || right.elseOutputs === undefined) return false;
  return sameDeciderOutputRows(left.elseOutputs, right.elseOutputs, remap);
}

function sameDeciderPhysicalConfiguration(
  left: DeciderProducerConfig,
  right: Extract<EntityPhysicalRecord['configuration'], { mode: 'decider' }>,
): boolean {
  return sameDeciderConfiguration(left, right);
}

function finiteNumber(value: unknown): number | undefined {
  if (!(value instanceof LosslessJsonNumber)) return undefined;
  const number = value.toNumberIfExact();
  return number !== undefined && Number.isFinite(number) ? number : undefined;
}

function expectedPlacement(
  entity: BlueprintImportEntity,
): { readonly x: number; readonly y: number; readonly direction: number } | undefined {
  if (!(entity.position instanceof LosslessJsonObject)) return undefined;
  const x = finiteNumber(entity.position.get('x'));
  const y = finiteNumber(entity.position.get('y'));
  const direction = entity.direction === undefined ? 0 : finiteNumber(entity.direction);
  if (
    x === undefined ||
    y === undefined ||
    direction === undefined ||
    !Number.isInteger(direction) ||
    direction < 0 ||
    direction > 15
  ) {
    return undefined;
  }
  return { x, y, direction };
}

function samePlacement(
  actual: EntityPhysicalRecord['placement'],
  expected: { readonly x: number; readonly y: number; readonly direction: number },
): boolean {
  return (
    actual !== undefined &&
    sameNumber(actual.x, expected.x) &&
    sameNumber(actual.y, expected.y) &&
    actual.direction !== undefined &&
    sameNumber(actual.direction, expected.direction)
  );
}

function containsRequiredDestinations(
  actual: readonly NetworkId[],
  expected: ProducerBlueprintImportEntity['outputNetworks'],
  remap: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  // Imported physical attachments are required; additional compiler-owned unused output views
  // are allowed here and are checked for endpoint/wire effects by the native projection below.
  const expectedNetworks = [expected.red, expected.green]
    .filter((network): network is NetworkId => network !== undefined)
    .map((network) => remap.get(network));
  if (
    expectedNetworks.some((network) => network === undefined) ||
    new Set(actual).size !== actual.length
  ) {
    return false;
  }
  const actualSet = new Set(actual);
  return expectedNetworks.every((network) => actualSet.has(network!));
}

function sameImportedOutputs(
  actual: ProducerBlueprintImportEntity['outputNetworks'],
  expected: ProducerBlueprintImportEntity['outputNetworks'],
  remap: ReadonlyMap<NetworkId, NetworkId>,
): boolean {
  for (const color of ['red', 'green'] as const) {
    const expectedNetwork = expected[color];
    const actualNetwork = actual[color];
    if (expectedNetwork === undefined || actualNetwork === undefined) {
      if (expectedNetwork !== actualNetwork) return false;
    } else if (remap.get(expectedNetwork) !== actualNetwork) {
      return false;
    }
  }
  return true;
}

function componentSignature(
  network: CanonicalBlueprintImportNetwork,
  entityNumber: (nativeEntityNumber: number) => number | undefined,
): string | undefined {
  const endpoints: string[] = [];
  for (const endpoint of network.component.endpoints) {
    const originalEntityNumber = entityNumber(endpoint.entityNumber);
    if (originalEntityNumber === undefined) return undefined;
    endpoints.push(`${originalEntityNumber}:${endpoint.connectorId}`);
  }
  endpoints.sort();
  return `${network.component.color}|${endpoints.join(',')}`;
}

function hasError(diagnostics: readonly CanonicalBlueprintSourceVerificationDiagnostic[]): boolean {
  return diagnostics.some(
    (diagnostic) => 'severity' in diagnostic && diagnostic.severity === 'error',
  );
}

function appendDiagnostics(
  target: CanonicalBlueprintSourceVerificationDiagnostic[],
  source: readonly CanonicalBlueprintSourceVerificationDiagnostic[],
): void {
  for (const diagnostic of source) target.push(snapshotDiagnostic(diagnostic));
}

function appendMismatch(
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
  path: string,
  message: string,
  source?: SourceSpan,
  entityNumber?: number,
): void {
  diagnostics.push(mismatch(path, message, source, entityNumber));
}

function rootSourceForEntity(entity: BlueprintSourceEntityCorrespondence): SourceSpan {
  return entity.constructionSpan;
}

function verifyOrdinaryConfigurationRepresentation(
  assembled: Extract<CanonicalBlueprintSourceResult, { state: 'complete' }>,
  imported: Extract<CanonicalBlueprintImportEntity, { family: 'ordinary' }>,
  correspondence: BlueprintSourceEntityCorrespondence,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): void {
  const representation = correspondence.configurationRepresentation;
  const span = correspondence.configurationSpan;
  const hasConfiguration = imported.configuration.entries.length > 0;
  let matches = representation === 'checked' || representation === 'raw';
  if (representation === 'raw') {
    const configurationSource =
      span === undefined ? '' : assembled.source.text.slice(span.start, span.end);
    matches =
      matches &&
      span !== undefined &&
      spanWithin(span, correspondence.constructionSpan) &&
      /^\{\s*raw\s*:/.test(configurationSource) &&
      configurationSource.endsWith('}');
  } else if (representation === 'checked') {
    const configurationSource =
      span === undefined ? '' : assembled.source.text.slice(span.start, span.end);
    matches =
      matches &&
      (span === undefined
        ? !hasConfiguration
        : spanWithin(span, correspondence.constructionSpan) &&
          configurationSource.startsWith('{') &&
          !/^\{\s*raw\s*:/.test(configurationSource));
  }
  if (!matches) {
    appendMismatch(
      diagnostics,
      correspondence.path,
      'Ordinary configuration representation does not match its recorded checked/raw source form.',
      correspondence.constructionSpan,
      correspondence.entityNumber,
    );
  }
}

function verifyEntityAndNetworkCorrespondence(
  assembled: Extract<CanonicalBlueprintSourceResult, { state: 'complete' }>,
  bridgeEntities: readonly CanonicalBlueprintImportEntity[],
  bridgeNetworks: readonly CanonicalBlueprintImportNetwork[],
  ir: NativeCircuitIr,
  plan: DirectElaborationPlan,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): {
  readonly entities: readonly MatchedEntity[];
  readonly networkMap: ReadonlyMap<NetworkId, NetworkId>;
} {
  const expectedByNumber = new Map<number, ExpectedEntity>();
  const inventoryByNumber = new Map<number, BlueprintImportEntity>();
  for (const entity of assembled.analysis.entities ?? []) {
    inventoryByNumber.set(entity.entityNumber, entity);
  }
  const bridgeByNumber = new Map<number, CanonicalBlueprintImportEntity>();
  for (const entity of bridgeEntities) bridgeByNumber.set(entity.entityNumber, entity);
  for (const correspondence of assembled.correspondence.entities) {
    const imported = bridgeByNumber.get(correspondence.entityNumber);
    const inventory = inventoryByNumber.get(correspondence.entityNumber);
    if (
      imported === undefined ||
      inventory === undefined ||
      imported.path !== correspondence.path ||
      imported.family !== correspondence.family
    ) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Assembly entity correspondence does not match the canonical inventory.',
        rootSourceForEntity(correspondence),
        correspondence.entityNumber,
      );
      continue;
    }
    if (imported.family === 'ordinary') {
      verifyOrdinaryConfigurationRepresentation(assembled, imported, correspondence, diagnostics);
    } else if (
      correspondence.configurationRepresentation !== undefined ||
      correspondence.configurationSpan !== undefined
    ) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Semantic combinator correspondence cannot carry an ordinary configuration representation.',
        correspondence.constructionSpan,
        correspondence.entityNumber,
      );
    }
    if (expectedByNumber.has(correspondence.entityNumber)) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Assembly contains duplicate entity correspondence.',
        rootSourceForEntity(correspondence),
        correspondence.entityNumber,
      );
      continue;
    }
    expectedByNumber.set(correspondence.entityNumber, { imported, correspondence, inventory });
  }
  if (expectedByNumber.size !== bridgeEntities.length) {
    appendMismatch(
      diagnostics,
      '$.correspondence.entities',
      'Assembly correspondence does not cover every canonical entity exactly once.',
    );
  }

  const requiredNetworks = requiredBlueprintSourceNetworks(bridgeEntities, bridgeNetworks);
  const expectedNetworks = new Map(requiredNetworks.map((network) => [network.network, network]));
  const networkRowsById = new Map<NetworkId, BlueprintSourceNetworkCorrespondence>();
  for (const row of assembled.correspondence.networks) {
    if (networkRowsById.has(row.network)) {
      appendMismatch(
        diagnostics,
        '$.correspondence.networks',
        'Assembly contains duplicate imported Network correspondence.',
        row.declarationSpan,
      );
    } else {
      networkRowsById.set(row.network, row);
      if (!expectedNetworks.has(row.network)) {
        appendMismatch(
          diagnostics,
          '$.correspondence.networks',
          'Assembly contains a declaration for a Network that is not required by the imported configuration.',
          row.declarationSpan,
        );
      }
    }
  }
  if (
    networkRowsById.size !== expectedNetworks.size ||
    [...expectedNetworks.keys()].some((network) => !networkRowsById.has(network))
  ) {
    appendMismatch(
      diagnostics,
      '$.correspondence.networks',
      'Assembly Network correspondence does not cover every required declaration exactly once.',
    );
  }

  const networkRowsByName = indexBy(ir.networks, (network) => network.name ?? '');
  const compiledByImportedNetwork = new Map<NetworkId, NetworkId>();
  const importedByCompiledNetwork = new Map<NetworkId, NetworkId>();
  const recordNetwork = (row: BlueprintSourceNetworkCorrespondence, id: NetworkId) => {
    if (importedByCompiledNetwork.has(id) || compiledByImportedNetwork.has(row.network)) {
      appendMismatch(
        diagnostics,
        row.name,
        'Distinct imported components must map to distinct compiled Networks.',
        row.declarationSpan,
      );
      return;
    }
    compiledByImportedNetwork.set(row.network, id);
    importedByCompiledNetwork.set(id, row.network);
  };
  const seenNetworkNames = new Set<string>();
  for (const expected of requiredNetworks) {
    const row = networkRowsById.get(expected.network);
    if (row === undefined) continue;
    if (seenNetworkNames.has(row.name)) {
      appendMismatch(
        diagnostics,
        row.name,
        'Imported Network declarations must have unique generated names.',
        row.declarationSpan,
      );
      continue;
    }
    seenNetworkNames.add(row.name);
    if (row.producerOutput !== undefined) continue;
    const expectedDeclaration = `const ${row.name} = new Network<${expected.component.color === 'red' ? 'R' : 'G'}>();`;
    if (
      assembled.source.text.slice(row.declarationSpan.start, row.declarationSpan.end) !==
      expectedDeclaration
    ) {
      appendMismatch(
        diagnostics,
        row.name,
        'Recorded Network declaration span does not contain the expected generated declaration.',
        row.declarationSpan,
      );
      continue;
    }
    const candidates = (networkRowsByName.get(row.name) ?? []).filter(
      (candidate) =>
        rootInstance(candidate.provenance.instancePath) &&
        spanWithin(candidate.provenance.source, row.declarationSpan),
    );
    if (candidates.length !== 1) {
      appendMismatch(
        diagnostics,
        row.name,
        candidates.length === 0
          ? 'No root compiled Network matches the generated declaration and source span.'
          : 'More than one compiled Network matches the generated declaration and source span.',
        row.declarationSpan,
      );
      continue;
    }
    const candidate = candidates[0]!;
    if (
      candidate.color !== expected.component.color ||
      candidate.fixedColor !== expected.component.color
    ) {
      appendMismatch(
        diagnostics,
        row.name,
        'Compiled Network color does not match its imported component.',
        row.declarationSpan,
      );
      continue;
    }
    recordNetwork(row, candidate.id);
  }

  const producersBySource = indexBy(
    ir.producers,
    (producer) => sourceKey(producer.provenance.source) ?? '',
  );
  const physicalBySource = indexBy(
    ir.entities,
    (entity) => sourceKey(entity.provenance.source) ?? '',
  );
  const physicalById = new Map(ir.entities.map((entity) => [entity.id, entity] as const));
  if (physicalById.size !== ir.entities.length) {
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.ir.entities',
      'Physical Entity IDs are not unique.',
    );
  }
  if (ir.entities.length !== assembled.correspondence.entities.length) {
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.ir.entities',
      'Resolved circuit contains extra or missing physical Entities.',
    );
  }
  const expectedProducerCount = [...expectedByNumber.values()].filter(
    ({ imported }) => imported.family !== 'ordinary',
  ).length;
  if (ir.producers.length !== expectedProducerCount) {
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.ir.producers',
      'Resolved circuit contains extra or missing semantic producers.',
    );
  }

  const matchedEntities: MatchedEntity[] = [];
  const usedProducerIds = new Set<ProducerId>();
  const usedEntityIds = new Set<EntityId>();
  for (const expected of expectedByNumber.values()) {
    const { imported, correspondence, inventory } = expected;
    const source = correspondence.constructionSpan;
    const physicalCandidates = physicalBySource.get(sourceKey(source) ?? '') ?? [];
    if (physicalCandidates.length !== 1) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        physicalCandidates.length === 0
          ? 'No physical Entity has the exact constructor source span.'
          : 'Multiple physical Entities have the same constructor source span.',
        source,
        correspondence.entityNumber,
      );
      continue;
    }
    const physical = physicalCandidates[0]!;
    if (
      !sameSpan(physical.provenance.source, source) ||
      !rootInstance(physical.provenance.instancePath)
    ) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Physical Entity construction provenance must match exactly at the root source instance.',
        source,
        correspondence.entityNumber,
      );
      continue;
    }
    if (usedEntityIds.has(physical.id)) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'One compiled physical Entity cannot satisfy multiple imported source sites.',
        source,
        correspondence.entityNumber,
      );
      continue;
    }
    usedEntityIds.add(physical.id);

    const candidates = producersBySource.get(sourceKey(source) ?? '') ?? [];
    let producer: CircuitProducerNode | undefined;
    if (imported.family === 'ordinary') {
      if (candidates.length > 0) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'A physical-only ordinary Entity constructor must not create a semantic producer.',
          source,
          correspondence.entityNumber,
        );
      }
    } else {
      if (candidates.length !== 1) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          candidates.length === 0
            ? 'No semantic producer has the exact constructor source span.'
            : 'Multiple semantic producers have the same constructor source span.',
          source,
          correspondence.entityNumber,
        );
        continue;
      }
      producer = candidates[0]!;
      if (
        !sameSpan(producer.provenance.source, source) ||
        !rootInstance(producer.provenance.instancePath) ||
        producer.kind !== imported.family ||
        producer.entityId !== physical.id ||
        usedProducerIds.has(producer.id) ||
        physicalById.get(producer.entityId) !== physical
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Semantic producer family, source provenance, and physical Entity association must match exactly.',
          source,
          correspondence.entityNumber,
        );
        continue;
      }
      usedProducerIds.add(producer.id);
    }
    matchedEntities.push({
      ...expected,
      ...(producer === undefined ? {} : { producer }),
      physical,
      nativeEntityNumber: 0,
    });
  }
  if (usedProducerIds.size !== ir.producers.length || usedEntityIds.size !== ir.entities.length) {
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.ir',
      'Every semantic producer and physical Entity must belong to exactly one imported source site.',
    );
  }

  const matchedByNumber = new Map(
    matchedEntities.map((entity) => [entity.correspondence.entityNumber, entity]),
  );
  const aliasesByName = indexBy(plan.networkAliases ?? [], (alias) => alias.name);
  for (const expected of requiredNetworks) {
    const row = networkRowsById.get(expected.network);
    const output = row?.producerOutput;
    if (row === undefined || output === undefined) continue;
    const owner = matchedByNumber.get(output.entityNumber);
    const { declarationSpan } = row;
    const color = expected.component.color;
    const reject = (message: string) =>
      appendMismatch(diagnostics, row.name, message, declarationSpan, output.entityNumber);
    if (
      owner?.producer === undefined ||
      owner.imported.family === 'ordinary' ||
      owner.imported.family === 'decider-asset' ||
      owner.imported.family === 'selector' ||
      color !== output.color ||
      owner.imported.outputNetworks[color] !== row.network
    ) {
      reject('Recorded Network alias does not identify its imported producer output port.');
      continue;
    }
    const ports = [];
    for (const lane of ['red', 'green'] as const) {
      const network = owner.imported.outputNetworks[lane];
      if (network === undefined) continue;
      const port = networkRowsById.get(network);
      if (
        port?.producerOutput?.entityNumber === output.entityNumber &&
        port.producerOutput.color === lane &&
        sameSpan(port.declarationSpan, declarationSpan)
      ) {
        ports.push({ name: port.name, color: lane });
      }
    }
    const portCount = Object.values(owner.imported.outputNetworks).filter(
      (network) => network !== undefined,
    ).length;
    if (
      ports.length !== portCount ||
      declarationSpan.fileId !== sourceFileId(assembled.source.path) ||
      declarationSpan.start <= owner.correspondence.constructionSpan.end ||
      assembled.source.text.slice(declarationSpan.start, declarationSpan.end) !==
        blueprintOutputAliasStatement(owner.correspondence.name, ports)
    ) {
      reject(
        'Recorded Network alias span does not contain the expected producer output declaration.',
      );
      continue;
    }
    const aliases = (aliasesByName.get(row.name) ?? []).filter(
      (alias) =>
        !alias.moved &&
        rootInstance(alias.instancePath) &&
        spanWithin(alias.source, declarationSpan),
    );
    const alias = aliases.length === 1 ? aliases[0] : undefined;
    const producer = owner.producer;
    const connector = nativeProducerCircuitConnector(producer, 'output', color);
    if (
      !expected.component.endpoints.some(
        ({ entityNumber, connectorId }) =>
          entityNumber === output.entityNumber && connectorId === connector,
      )
    ) {
      reject('Recorded Network alias does not identify a terminal on the native output connector.');
      continue;
    }
    const candidates =
      alias === undefined
        ? []
        : (networkRowsByName.get(alias.network) ?? []).filter(
            (network) =>
              network.color === color &&
              network.fixedColor === color &&
              rootInstance(network.provenance.instancePath) &&
              (spanWithin(network.provenance.source, owner.correspondence.constructionSpan) ||
                spanWithin(network.provenance.source, declarationSpan)) &&
              producer.destinations.includes(network.id),
          );
    if (candidates.length !== 1) {
      reject(
        'No unique compiled producer destination matches the Network alias provenance and native output connector.',
      );
      continue;
    }
    recordNetwork(row, candidates[0]!.id);
  }

  return { entities: matchedEntities, networkMap: compiledByImportedNetwork };
}

type PhysicalWireDomain = 'circuit' | 'copper';

interface PhysicalWireEndpoint {
  readonly entityNumber: number;
  readonly connectorId: number;
}

interface ExpectedPhysicalWire {
  readonly domain: PhysicalWireDomain;
  readonly endpointA: PhysicalWireEndpoint;
  readonly endpointB: PhysicalWireEndpoint;
  readonly paths: readonly string[];
}

function comparePhysicalWireEndpoints(
  left: PhysicalWireEndpoint,
  right: PhysicalWireEndpoint,
): number {
  return left.entityNumber - right.entityNumber || left.connectorId - right.connectorId;
}

function physicalWirePairKey(left: PhysicalWireEndpoint, right: PhysicalWireEndpoint): string {
  const [first, second] =
    comparePhysicalWireEndpoints(left, right) <= 0 ? [left, right] : [right, left];
  return `${first.entityNumber}:${first.connectorId}|${second.entityNumber}:${second.connectorId}`;
}

function physicalWireEdgeKey(
  domain: PhysicalWireDomain,
  left: PhysicalWireEndpoint,
  right: PhysicalWireEndpoint,
): string {
  return `${domain}|${physicalWirePairKey(left, right)}`;
}

function expectedPhysicalWireEdges(
  analysis: BlueprintImportAnalysis,
  bridge: CanonicalBlueprintImportResult,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): ReadonlyMap<string, ExpectedPhysicalWire> {
  const wires = analysis.wires;
  if (wires === undefined) {
    appendMismatch(
      diagnostics,
      '$.blueprint.wires',
      'The imported analysis has no original physical wire inventory.',
    );
    return new Map();
  }
  const copperPairs = new Set(
    bridge.copperEdges.map(({ endpointA, endpointB }) => physicalWirePairKey(endpointA, endpointB)),
  );
  const grouped = new Map<
    string,
    {
      domain: PhysicalWireDomain;
      endpointA: PhysicalWireEndpoint;
      endpointB: PhysicalWireEndpoint;
      paths: string[];
    }
  >();
  for (const wire of wires) {
    if (wire.entityReferences !== 'resolved') {
      appendMismatch(
        diagnostics,
        wire.path,
        'An original wire with unresolved entity references cannot be verified.',
      );
      continue;
    }
    let endpointA: PhysicalWireEndpoint = {
      entityNumber: wire.endpointA.entityNumber,
      connectorId: wire.endpointA.connectorId,
    };
    let endpointB: PhysicalWireEndpoint = {
      entityNumber: wire.endpointB.entityNumber,
      connectorId: wire.endpointB.connectorId,
    };
    const domain: PhysicalWireDomain = copperPairs.has(physicalWirePairKey(endpointA, endpointB))
      ? 'copper'
      : 'circuit';
    if (comparePhysicalWireEndpoints(endpointA, endpointB) > 0) {
      [endpointA, endpointB] = [endpointB, endpointA];
    }
    const key = physicalWireEdgeKey(domain, endpointA, endpointB);
    const existing = grouped.get(key);
    if (existing === undefined) {
      grouped.set(key, { domain, endpointA, endpointB, paths: [wire.path] });
    } else {
      existing.paths.push(wire.path);
    }
  }
  const result = new Map<string, ExpectedPhysicalWire>();
  for (const [key, wire] of grouped) {
    wire.paths.sort();
    result.set(
      key,
      Object.freeze({
        domain: wire.domain,
        endpointA: Object.freeze(wire.endpointA),
        endpointB: Object.freeze(wire.endpointB),
        paths: Object.freeze(wire.paths.slice()),
      }),
    );
  }
  return result;
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function verifySourceWireCorrespondence(
  assembled: Extract<CanonicalBlueprintSourceResult, { state: 'complete' }>,
  expectedWires: ReadonlyMap<string, ExpectedPhysicalWire>,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): void {
  const entitiesByNumber = new Map(
    assembled.correspondence.entities.map((entity) => [entity.entityNumber, entity] as const),
  );
  const rowsByKey = new Map<string, BlueprintSourceWireCorrespondence>();
  const sourceSpans = new Set<string>();
  const orderedSpans: SourceSpan[] = [];
  for (const row of assembled.correspondence.wires) {
    const key = physicalWireEdgeKey(
      row.domain,
      { entityNumber: row.endpointA.entityNumber, connectorId: row.endpointA.connectorId },
      { entityNumber: row.endpointB.entityNumber, connectorId: row.endpointB.connectorId },
    );
    const expected = expectedWires.get(key);
    if (expected === undefined || rowsByKey.has(key)) {
      appendMismatch(
        diagnostics,
        row.paths[0] ?? '$.correspondence.wires',
        'Source wire correspondence contains an unexpected or duplicate physical edge.',
        row.bindSpan,
        row.endpointA.entityNumber,
      );
    } else {
      rowsByKey.set(key, row);
      if (
        row.endpointA.entityNumber !== expected.endpointA.entityNumber ||
        row.endpointA.connectorId !== expected.endpointA.connectorId ||
        row.endpointB.entityNumber !== expected.endpointB.entityNumber ||
        row.endpointB.connectorId !== expected.endpointB.connectorId ||
        !sameStrings(row.paths, expected.paths)
      ) {
        appendMismatch(
          diagnostics,
          expected.paths[0] ?? '$.correspondence.wires',
          'Source wire correspondence endpoints or original wire paths differ from the input.',
          row.bindSpan,
          expected.endpointA.entityNumber,
        );
      }
    }

    const spanKey = sourceKey(row.bindSpan);
    const entityA = entitiesByNumber.get(row.endpointA.entityNumber);
    const entityB = entitiesByNumber.get(row.endpointB.entityNumber);
    const sourceSpanIsValid =
      Number.isSafeInteger(row.bindSpan.start) &&
      Number.isSafeInteger(row.bindSpan.end) &&
      row.bindSpan.start >= 0 &&
      row.bindSpan.end > row.bindSpan.start &&
      row.bindSpan.end <= assembled.source.text.length &&
      entityA !== undefined &&
      entityB !== undefined &&
      row.bindSpan.fileId === entityA.constructionSpan.fileId &&
      row.bindSpan.fileId === entityB.constructionSpan.fileId;
    const expectedStatement =
      entityA === undefined || entityB === undefined
        ? undefined
        : `${entityA.name}.bind('${row.endpointA.selector}', ${entityB.name}.port('${row.endpointB.selector}'));`;
    if (
      !sourceSpanIsValid ||
      spanKey === undefined ||
      sourceSpans.has(spanKey) ||
      expectedStatement === undefined ||
      assembled.source.text.slice(row.bindSpan.start, row.bindSpan.end) !== expectedStatement
    ) {
      appendMismatch(
        diagnostics,
        row.paths[0] ?? '$.correspondence.wires',
        'A physical wire bind span does not identify its exact generated bind statement.',
        row.bindSpan,
        row.endpointA.entityNumber,
      );
    }
    if (spanKey !== undefined) sourceSpans.add(spanKey);
    if (sourceSpanIsValid) orderedSpans.push(row.bindSpan);
  }

  if (rowsByKey.size !== expectedWires.size) {
    appendMismatch(
      diagnostics,
      '$.correspondence.wires',
      'Source wire correspondence does not cover every original undirected edge exactly once.',
    );
  }
  orderedSpans.sort((left, right) => left.start - right.start || left.end - right.end);
  for (let index = 1; index < orderedSpans.length; index += 1) {
    if (orderedSpans[index - 1]!.end > orderedSpans[index]!.start) {
      appendMismatch(
        diagnostics,
        '$.correspondence.wires',
        'Physical wire bind source spans overlap.',
        orderedSpans[index],
      );
    }
  }
}

function verifyWireEdgeSet(
  expectedKeys: ReadonlySet<string>,
  actualKeys: readonly string[],
  path: string,
  message: string,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): void {
  const actualSet = new Set(actualKeys);
  if (
    actualSet.size !== actualKeys.length ||
    actualSet.size !== expectedKeys.size ||
    [...expectedKeys].some((key) => !actualSet.has(key))
  ) {
    appendMismatch(diagnostics, path, message);
  }
}

function verifyResolvedWireEdges(
  expectedWires: ReadonlyMap<string, ExpectedPhysicalWire>,
  ir: NativeCircuitIr,
  matchedEntities: readonly MatchedEntity[],
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
): void {
  const expectedCircuit = new Set(
    [...expectedWires.values()]
      .filter(({ domain }) => domain === 'circuit')
      .map(({ domain, endpointA, endpointB }) => physicalWireEdgeKey(domain, endpointA, endpointB)),
  );
  const expectedCopper = new Set(
    [...expectedWires.values()]
      .filter(({ domain }) => domain === 'copper')
      .map(({ domain, endpointA, endpointB }) => physicalWireEdgeKey(domain, endpointA, endpointB)),
  );
  const originalByEntityId = new Map(
    matchedEntities.map(
      ({ correspondence, physical }) => [physical.id, correspondence.entityNumber] as const,
    ),
  );
  const originalByProducerId = new Map(
    matchedEntities
      .filter(
        (entity): entity is MatchedEntity & { producer: CircuitProducerNode } =>
          entity.producer !== undefined,
      )
      .map(({ correspondence, producer }) => [producer.id, correspondence.entityNumber] as const),
  );
  const resolveEndpoint = (
    endpoint: MandatoryCircuitWireEndpoint,
  ): PhysicalWireEndpoint | undefined => {
    const entityNumber =
      endpoint.target.kind === 'entity'
        ? originalByEntityId.get(endpoint.target.entityId)
        : originalByProducerId.get(endpoint.target.producerId);
    return entityNumber === undefined
      ? undefined
      : { entityNumber, connectorId: endpoint.nativeWireConnectorId };
  };
  const actualCircuit: string[] = [];
  for (const wire of ir.mandatoryCircuitWires ?? []) {
    const endpointA = resolveEndpoint(wire.from);
    const endpointB = resolveEndpoint(wire.to);
    if (endpointA === undefined || endpointB === undefined) {
      appendMismatch(
        diagnostics,
        '$.resolvedCircuit.ir.mandatoryCircuitWires',
        'A resolved mandatory circuit edge cannot be mapped to its original physical entities.',
        wire.provenance.source,
      );
      continue;
    }
    actualCircuit.push(physicalWireEdgeKey('circuit', endpointA, endpointB));
  }
  const actualCopper: string[] = [];
  for (const wire of ir.copperWires ?? []) {
    const endpointA = {
      entityNumber: originalByEntityId.get(wire.from.entityId) ?? -1,
      connectorId: wire.from.nativeWireConnectorId,
    };
    const endpointB = {
      entityNumber: originalByEntityId.get(wire.to.entityId) ?? -1,
      connectorId: wire.to.nativeWireConnectorId,
    };
    if (endpointA.entityNumber < 0 || endpointB.entityNumber < 0) {
      appendMismatch(
        diagnostics,
        '$.resolvedCircuit.ir.copperWires',
        'A resolved copper edge cannot be mapped to its original physical entities.',
        wire.provenance.source,
      );
      continue;
    }
    actualCopper.push(physicalWireEdgeKey('copper', endpointA, endpointB));
  }
  verifyWireEdgeSet(
    expectedCircuit,
    actualCircuit,
    '$.resolvedCircuit.ir.mandatoryCircuitWires',
    'Resolved mandatory circuit edge set differs from the original imported edge set.',
    diagnostics,
  );
  verifyWireEdgeSet(
    expectedCopper,
    actualCopper,
    '$.resolvedCircuit.ir.copperWires',
    'Resolved copper edge set differs from the original imported edge set.',
    diagnostics,
  );
}

function verifyNativeWireEdges(
  expectedWires: ReadonlyMap<string, ExpectedPhysicalWire>,
  analysis: BlueprintImportAnalysis,
  originalByNativeEntityNumber: ReadonlyMap<number, number>,
  diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[],
  copperOnly = false,
): void {
  const expected = new Set(expectedWires.keys());
  const actual: string[] = [];
  for (const wire of analysis.wires ?? []) {
    if (wire.entityReferences !== 'resolved') {
      appendMismatch(
        diagnostics,
        wire.path,
        'A native re-exported wire has unresolved entity references.',
      );
      continue;
    }
    const originalA = originalByNativeEntityNumber.get(wire.endpointA.entityNumber);
    const originalB = originalByNativeEntityNumber.get(wire.endpointB.entityNumber);
    if (originalA === undefined || originalB === undefined) {
      appendMismatch(
        diagnostics,
        wire.path,
        'A native re-exported wire endpoint has no exact original Entity association.',
      );
      continue;
    }
    const endpointA = { entityNumber: originalA, connectorId: wire.endpointA.connectorId };
    const endpointB = { entityNumber: originalB, connectorId: wire.endpointB.connectorId };
    const copperA = endpointA.connectorId === 5 || endpointA.connectorId === 6;
    const copperB = endpointB.connectorId === 5 || endpointB.connectorId === 6;
    const domain: PhysicalWireDomain = copperA || copperB ? 'copper' : 'circuit';
    if (!copperOnly || domain === 'copper') {
      actual.push(physicalWireEdgeKey(domain, endpointA, endpointB));
    }
  }
  verifyWireEdgeSet(
    expected,
    actual,
    '$.nativeProjection.wires',
    'Native re-exported circuit/copper edge set differs from the original imported edge set.',
    diagnostics,
  );
}

/**
 * Structurally checks that ordinary compilation artifacts agree with one assembled source snapshot.
 * This does not execute source, grant replay authority, or cryptographically prove that arbitrary
 * submitted artifacts were produced by that source; the caller supplies the host-owned snapshot.
 */
export function verifyCanonicalBlueprintSourceRoundTrip(
  assembled: CanonicalBlueprintSourceResult,
  compiled: CompiledCanonicalBlueprintSource,
  selections: readonly BlueprintImportProfileMappingEntry[],
  context: TrustedEntityReplayContext,
): CanonicalBlueprintSourceVerificationResult {
  const diagnostics: CanonicalBlueprintSourceVerificationDiagnostic[] = [];
  if (assembled.state === 'blocked') appendDiagnostics(diagnostics, assembled.diagnostics);
  appendDiagnostics(diagnostics, compiled.diagnostics);
  if (assembled.state === 'blocked') return result('blocked', diagnostics);

  if (compiled.source.path !== assembled.source.path) {
    appendMismatch(
      diagnostics,
      '$.source.path',
      'Compiled source path differs from the assembled snapshot.',
    );
  }
  if (compiled.source.text !== assembled.source.text) {
    appendMismatch(
      diagnostics,
      '$.source.text',
      'Compiled source text differs from the assembled snapshot.',
    );
  }
  if (compiled.plan === undefined) {
    appendMismatch(diagnostics, '$.plan', 'The compiled Direct Plan is missing.');
  }
  if (compiled.resolvedCircuit === undefined) {
    appendMismatch(diagnostics, '$.resolvedCircuit', 'The compiled ResolvedCircuit is missing.');
  }
  if (
    hasError(diagnostics) ||
    compiled.plan === undefined ||
    compiled.resolvedCircuit === undefined
  ) {
    return result('blocked', diagnostics);
  }

  const validation = validateResolvedCircuit(compiled.resolvedCircuit);
  appendDiagnostics(diagnostics, validation.diagnostics);
  if (validation.value === undefined || hasError(diagnostics))
    return result('blocked', diagnostics);
  const resolved = validation.value;
  let expectedFingerprint: string;
  try {
    expectedFingerprint = resolvedCircuitPlanFingerprint(compiled.plan);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    appendMismatch(diagnostics, '$.plan', `Direct Plan cannot be fingerprinted: ${error.message}`);
    return result('blocked', diagnostics);
  }
  if (resolved.planFingerprint !== expectedFingerprint) {
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.planFingerprint',
      'ResolvedCircuit fingerprint does not match the supplied Direct Plan.',
    );
    return result('blocked', diagnostics);
  }

  const bridge = analyzeCanonicalBlueprintImport(assembled.analysis, selections, context);
  appendDiagnostics(diagnostics, bridge.diagnostics);
  if (bridge.state === 'blocked') return result('blocked', diagnostics);

  const matched = verifyEntityAndNetworkCorrespondence(
    assembled,
    bridge.entities,
    bridge.networks,
    resolved.ir,
    compiled.plan,
    diagnostics,
  );
  const originalWires = expectedPhysicalWireEdges(assembled.analysis, bridge, diagnostics);
  const requiredWires = assembled.rerouteCircuitWires
    ? new Map([...originalWires].filter(([, wire]) => wire.domain === 'copper'))
    : originalWires;
  verifySourceWireCorrespondence(assembled, requiredWires, diagnostics);
  verifyResolvedWireEdges(requiredWires, resolved.ir, matched.entities, diagnostics);
  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }
  const expectedByNumber = new Map(
    bridge.entities.map((entity) => [entity.entityNumber, entity] as const),
  );
  const selectionByNumber = new Map(
    selections.map((selection) => [selection.entityNumber, selection] as const),
  );
  const correspondenceByNumber = new Map(
    assembled.correspondence.entities.map((row) => [row.entityNumber, row] as const),
  );
  const finalEntities: MatchedEntity[] = [];

  for (const matchedEntity of matched.entities) {
    const { imported, correspondence, inventory, producer, physical } = matchedEntity;
    const source = correspondence.constructionSpan;
    const selected = selectionByNumber.get(correspondence.entityNumber);
    const expectedImported = expectedByNumber.get(correspondence.entityNumber);
    if (selected === undefined || expectedImported === undefined) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Original trusted profile selection is missing for the imported Entity.',
        source,
        correspondence.entityNumber,
      );
      continue;
    }
    const expectedProfile = resolveEntityReplayProfile(selected.profile, context);
    if (
      physical.prototypeName !== canonicalPrototypeName(imported) ||
      !sameProfileRef(physical.profile, expectedProfile.ref)
    ) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Linked physical Entity prototype/profile differs from the selected trusted profile.',
        source,
        correspondence.entityNumber,
      );
    }

    if (imported.family === 'ordinary') {
      if (!sameOrdinaryEndpoints(imported, physical, expectedProfile, matched.networkMap)) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Compiled ordinary Entity endpoints differ from the exact imported connector IDs, colors, or Network partitions.',
          source,
          correspondence.entityNumber,
        );
      }
      const exactPlacement = expectedPlacement(inventory);
      const expectAutomatic = assembled.omitPlacement;
      if (
        expectAutomatic
          ? physical.placement !== undefined
          : exactPlacement === undefined || !samePlacement(physical.placement, exactPlacement)
      ) {
        appendMismatch(
          diagnostics,
          `${inventory.path}.position`,
          expectAutomatic
            ? 'An automatically placed Entity has explicit source placement.'
            : 'Linked physical Entity placement/direction differs from the exact source placement.',
          source,
          correspondence.entityNumber,
        );
      }
      finalEntities.push(matchedEntity);
      continue;
    }

    const semanticProducer = producer;
    if (semanticProducer === undefined) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'A semantic combinator source site has no matched producer.',
        source,
        correspondence.entityNumber,
      );
      continue;
    }

    if (imported.family === 'constant') {
      if (
        semanticProducer.kind !== 'constant' ||
        !('configuration' in semanticProducer.config) ||
        !sameConstantConfiguration(imported.configuration, semanticProducer.config.configuration)
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Compiled Constant producer configuration differs from the imported configuration.',
          source,
          correspondence.entityNumber,
        );
      }
      if (
        physical.configuration?.mode !== 'constant' ||
        !sameConstantConfiguration(imported.configuration, physical.configuration.value)
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Linked physical Entity Constant configuration differs from the imported configuration.',
          source,
          correspondence.entityNumber,
        );
      }
    } else if (imported.family === 'arithmetic') {
      if (
        semanticProducer.kind !== 'arithmetic' ||
        !sameArithmeticConfiguration(
          imported.configuration,
          semanticProducer.config,
          matched.networkMap,
        )
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Compiled Arithmetic producer configuration or Network references differ from the import.',
          source,
          correspondence.entityNumber,
        );
      }
      if (
        semanticProducer.kind !== 'arithmetic' ||
        physical.configuration?.mode !== 'arithmetic' ||
        !sameArithmeticPhysicalConfiguration(semanticProducer.config, physical.configuration)
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Linked physical Entity Arithmetic configuration differs from its producer.',
          source,
          correspondence.entityNumber,
        );
      }
    } else if (imported.family === 'decider') {
      if (
        semanticProducer.kind !== 'decider' ||
        !sameDeciderConfiguration(
          imported.configuration,
          semanticProducer.config,
          matched.networkMap,
        )
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Compiled Decider producer conditions, outputs, or Network masks differ from the import.',
          source,
          correspondence.entityNumber,
        );
      }
      if (
        semanticProducer.kind !== 'decider' ||
        physical.configuration?.mode !== 'decider' ||
        !sameDeciderPhysicalConfiguration(semanticProducer.config, physical.configuration)
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Linked physical Entity Decider configuration differs from its producer.',
          source,
          correspondence.entityNumber,
        );
      }
    } else if (imported.family === 'decider-asset') {
      if (semanticProducer.kind !== 'decider') {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'An asset-backed Decider source site does not resolve to a Decider producer.',
          source,
          correspondence.entityNumber,
        );
      } else {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Asset-backed Deciders require staged project-asset verification.',
          source,
          correspondence.entityNumber,
        );
      }
    } else {
      if (
        semanticProducer.kind !== 'selector' ||
        !sameSelectorConfiguration(
          imported.configuration,
          semanticProducer.config,
          matched.networkMap,
        )
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Compiled Selector operation, index/output, quality, or input Network references differ from the import.',
          source,
          correspondence.entityNumber,
        );
      }
      if (
        semanticProducer.kind !== 'selector' ||
        physical.configuration?.mode !== 'selector' ||
        !sameSelectorPhysicalConfiguration(semanticProducer.config, physical.configuration)
      ) {
        appendMismatch(
          diagnostics,
          correspondence.path,
          'Linked physical Entity Selector configuration differs from its producer.',
          source,
          correspondence.entityNumber,
        );
      }
    }

    if (
      !containsRequiredDestinations(
        semanticProducer.destinations,
        imported.outputNetworks,
        matched.networkMap,
      )
    ) {
      appendMismatch(
        diagnostics,
        correspondence.path,
        'Semantic producer is missing an imported output Network destination.',
        source,
        correspondence.entityNumber,
      );
    }
    const exactPlacement = expectedPlacement(inventory);
    const expectAutomatic = assembled.omitPlacement;
    if (
      expectAutomatic
        ? physical.placement !== undefined
        : exactPlacement === undefined || !samePlacement(physical.placement, exactPlacement)
    ) {
      appendMismatch(
        diagnostics,
        `${inventory.path}.position`,
        expectAutomatic
          ? 'An automatically placed Entity has explicit source placement.'
          : 'Linked physical Entity placement/direction differs from the exact source placement.',
        source,
        correspondence.entityNumber,
      );
    }
    finalEntities.push(matchedEntity);
  }

  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }

  let emitted: ReturnType<typeof emitNativeBlueprintJson>;
  let fcir: ReturnType<typeof buildNativeBlueprintFcir>;
  try {
    fcir = buildNativeBlueprintFcir(resolved.ir, {
      label: 'Canonical blueprint source verification',
      // The source importer bounds this family at 1024 rows and prints its exact OR-of-AND form.
      maxDeciderConditionRows: 1024,
    });
    emitted = emitNativeBlueprintJson(fcir);
  } catch (error) {
    if (!(error instanceof BlueprintJsonError)) throw error;
    appendMismatch(
      diagnostics,
      '$.resolvedCircuit.ir',
      `Existing native projection rejected the resolved circuit: ${error.message}`,
      error.span,
    );
    return result('blocked', diagnostics);
  }

  const expectedBySource = new Map(
    finalEntities.map(
      (entity) => [sourceKey(entity.correspondence.constructionSpan)!, entity] as const,
    ),
  );
  const finalIndexByNumber = new Map(
    finalEntities.map((entity, index) => [entity.correspondence.entityNumber, index] as const),
  );
  const nativeByOriginal = new Map<number, number>();
  const originalByNative = new Map<number, number>();
  const nativeBySource = indexBy(fcir.entities, (entity) => sourceKey(entity.source) ?? '');
  for (const [key, candidates] of nativeBySource) {
    const expected = expectedBySource.get(key);
    if (expected === undefined || candidates.length !== 1) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.entities',
        'Projected native Entity lacks one exact constructor source association.',
        candidates[0]?.source,
      );
      continue;
    }

    const nativeEntityNumber = candidates[0]!.entityNumber;
    const originalEntityNumber = expected.correspondence.entityNumber;
    if (nativeByOriginal.has(originalEntityNumber) || originalByNative.has(nativeEntityNumber)) {
      appendMismatch(
        diagnostics,
        expected.correspondence.path,
        'Native Entity numbering association is not one-to-one.',
        expected.correspondence.constructionSpan,
        originalEntityNumber,
      );
      continue;
    }
    nativeByOriginal.set(originalEntityNumber, nativeEntityNumber);
    originalByNative.set(nativeEntityNumber, originalEntityNumber);
    const index = finalIndexByNumber.get(originalEntityNumber);
    if (index !== undefined)
      finalEntities[index] = { ...finalEntities[index]!, nativeEntityNumber };
  }
  if (
    fcir.entities.length !== finalEntities.length ||
    nativeByOriginal.size !== finalEntities.length
  ) {
    appendMismatch(
      diagnostics,
      '$.nativeProjection.entities',
      'Native projection contains extra or missing physical Entities.',
    );
  }
  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }

  let reprojectedAnalysis: BlueprintImportAnalysis;
  try {
    const document = parseLosslessJson(JSON.stringify(emitted));
    reprojectedAnalysis = analyzeBlueprintImport(classifyBlueprintDocument(document));
  } catch (error) {
    if (!(error instanceof BlueprintDocumentError)) throw error;
    appendMismatch(
      diagnostics,
      error.path ?? '$.nativeProjection',
      `Existing native document parser rejected projected JSON: ${error.message}`,
    );
    return result('blocked', diagnostics);
  }
  verifyNativeWireEdges(
    requiredWires,
    reprojectedAnalysis,
    originalByNative,
    diagnostics,
    assembled.rerouteCircuitWires,
  );

  const reprojectedSelections: BlueprintImportProfileMappingEntry[] = [];
  for (const entity of finalEntities) {
    const selection = selectionByNumber.get(entity.correspondence.entityNumber);
    if (selection === undefined || entity.nativeEntityNumber === 0) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.selections',
        'Native entity cannot be remapped to its original trusted profile selection.',
        entity.correspondence.constructionSpan,
        entity.correspondence.entityNumber,
      );
      continue;
    }
    reprojectedSelections.push({
      entityNumber: entity.nativeEntityNumber,
      profile: selection.profile,
    });
  }
  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }

  const reprojected = analyzeCanonicalBlueprintImport(
    reprojectedAnalysis,
    reprojectedSelections,
    context,
  );
  appendDiagnostics(diagnostics, reprojected.diagnostics);
  if (reprojected.state === 'blocked') {
    appendMismatch(
      diagnostics,
      '$.nativeProjection',
      'Projected blueprint does not re-enter the existing canonical family bridge.',
    );
    return result('blocked', diagnostics);
  }

  const reprojectedNetworksBySignature = new Map<string, CanonicalBlueprintImportNetwork[]>();
  for (const network of reprojected.networks) {
    const signature = componentSignature(network, (nativeEntityNumber) =>
      originalByNative.get(nativeEntityNumber),
    );
    if (signature === undefined) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.networks',
        'Projected component contains an endpoint without an exact original Entity association.',
      );
      continue;
    }
    const bucket = reprojectedNetworksBySignature.get(signature);
    if (bucket === undefined) reprojectedNetworksBySignature.set(signature, [network]);
    else bucket.push(network);
  }
  const reprojectedNetworkMap = new Map<NetworkId, NetworkId>();
  const usedReprojectedNetworks = new Set<NetworkId>();
  for (const network of bridge.networks) {
    const signature = componentSignature(network, (entityNumber) => entityNumber);
    if (signature === undefined) continue;
    const candidates = reprojectedNetworksBySignature.get(signature) ?? [];
    if (
      candidates.length !== 1 ||
      usedReprojectedNetworks.has(candidates[0]?.network as NetworkId)
    ) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.networks',
        'Projected red/green component partition differs from the imported endpoint partition.',
      );
      continue;
    }
    const candidate = candidates[0]!;
    usedReprojectedNetworks.add(candidate.network);
    reprojectedNetworkMap.set(network.network, candidate.network);
  }
  if (
    reprojected.networks.length !== bridge.networks.length ||
    reprojectedNetworkMap.size !== bridge.networks.length ||
    usedReprojectedNetworks.size !== reprojected.networks.length
  ) {
    appendMismatch(
      diagnostics,
      '$.nativeProjection.networks',
      'Projected native endpoint components do not form the exact imported partition.',
    );
  }

  const reprojectedEntitiesByOriginal = new Map<number, CanonicalBlueprintImportEntity>();
  for (const entity of reprojected.entities) {
    const originalEntityNumber = originalByNative.get(entity.entityNumber);
    if (
      originalEntityNumber === undefined ||
      reprojectedEntitiesByOriginal.has(originalEntityNumber)
    ) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.entities',
        'Reprojected family entity has no unique original entity association.',
      );
      continue;
    }
    reprojectedEntitiesByOriginal.set(originalEntityNumber, entity);
  }
  if (reprojectedEntitiesByOriginal.size !== bridge.entities.length) {
    appendMismatch(
      diagnostics,
      '$.nativeProjection.entities',
      'Reprojected canonical entities do not cover the original entity set.',
    );
  }
  for (const expected of bridge.entities) {
    const actual = reprojectedEntitiesByOriginal.get(expected.entityNumber);
    if (actual === undefined || actual.family !== expected.family) {
      appendMismatch(
        diagnostics,
        expected.path,
        'Reprojected native entity family differs from the imported source.',
        correspondenceByNumber.get(expected.entityNumber)?.constructionSpan,
        expected.entityNumber,
      );
      continue;
    }
    const configurationMatches =
      expected.family === 'ordinary' && actual.family === 'ordinary'
        ? sameLosslessJson(expected.configuration, actual.configuration)
        : expected.family === 'constant' && actual.family === 'constant'
          ? sameConstantConfiguration(expected.configuration, actual.configuration)
          : expected.family === 'arithmetic' && actual.family === 'arithmetic'
            ? sameArithmeticConfiguration(
                expected.configuration,
                actual.configuration,
                reprojectedNetworkMap,
              )
            : expected.family === 'decider' && actual.family === 'decider'
              ? sameDeciderConfiguration(
                  expected.configuration,
                  actual.configuration,
                  reprojectedNetworkMap,
                )
              : expected.family === 'selector' && actual.family === 'selector'
                ? sameSelectorConfiguration(
                    expected.configuration,
                    actual.configuration,
                    reprojectedNetworkMap,
                  )
                : false;
    if (!configurationMatches) {
      appendMismatch(
        diagnostics,
        expected.path,
        expected.family === 'ordinary'
          ? 'Reprojected native ordinary Entity configuration differs from the imported checked configuration.'
          : expected.family === 'decider'
            ? 'Reprojected native Decider configuration or input masks differ from the imported source.'
            : expected.family === 'selector'
              ? 'Reprojected native Selector operation, index/output quality, or input Network pair differs from the imported source.'
              : 'Reprojected native configuration or Arithmetic input mask differs from the imported source.',
        correspondenceByNumber.get(expected.entityNumber)?.constructionSpan,
        expected.entityNumber,
      );
    }
    const endpointMatches =
      expected.family === 'ordinary' && actual.family === 'ordinary'
        ? sameImportedOrdinaryEndpoints(actual.endpoints, expected.endpoints, reprojectedNetworkMap)
        : expected.family !== 'ordinary' && actual.family !== 'ordinary'
          ? sameImportedOutputs(
              actual.outputNetworks,
              expected.outputNetworks,
              reprojectedNetworkMap,
            )
          : false;
    if (!endpointMatches) {
      appendMismatch(
        diagnostics,
        expected.path,
        expected.family === 'ordinary'
          ? 'Reprojected ordinary Entity endpoints differ from the imported connector IDs, colors, or Network partitions.'
          : 'Reprojected native output endpoints differ from the imported output participation.',
        correspondenceByNumber.get(expected.entityNumber)?.constructionSpan,
        expected.entityNumber,
      );
    }
  }

  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }

  const verifiedEntities: CanonicalBlueprintSourceEntityVerification[] = finalEntities.map(
    ({ correspondence, producer, physical, nativeEntityNumber }) => ({
      entityNumber: correspondence.entityNumber,
      ...(producer === undefined ? {} : { producerId: producer.id }),
      entityId: physical.id,
      nativeEntityNumber,
    }),
  );
  const verifiedNetworks: CanonicalBlueprintSourceNetworkVerification[] = [];
  for (const { network } of bridge.networks) {
    const projectedNetwork = reprojectedNetworkMap.get(network);
    if (projectedNetwork === undefined) {
      appendMismatch(
        diagnostics,
        '$.nativeProjection.networks',
        'A physical component has no verified reprojected component association.',
      );
      continue;
    }
    const compiledNetwork = matched.networkMap.get(network);
    verifiedNetworks.push(
      Object.freeze({
        network,
        projectedNetwork,
        ...(compiledNetwork === undefined ? {} : { compiledNetwork }),
      }),
    );
  }
  if (diagnostics.some((diagnostic) => diagnostic.category === 'source-verification-mismatch')) {
    return result('blocked', diagnostics);
  }
  return result('verified', diagnostics, verifiedEntities, verifiedNetworks);
}
