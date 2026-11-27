import type { SourceSpan } from '@comblang/shared';
import { signalTypes, type SignalType } from '@comblang/factorio';

import { BlueprintJsonError } from './blueprint-native-config.js';

export type NativeBlueprintJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly NativeBlueprintJsonValue[]
  | NativeBlueprintJsonObject;

export interface NativeBlueprintJsonObject {
  readonly [key: string]: NativeBlueprintJsonValue;
}

export interface NativeBlueprintIconSignal {
  /** Omitted type is the native item-signal shorthand and is preserved as written. */
  readonly type?: SignalType;
  readonly name: string;
  readonly quality?: string;
}

export interface NativeBlueprintIcon {
  readonly signal: NativeBlueprintIconSignal;
  readonly index: number;
}

/** Optional native header fields accepted by portable CLI project manifests. */
export interface NativeBlueprintHeaderMetadata {
  readonly label?: string;
  readonly version?: number;
  readonly icons?: readonly NativeBlueprintIcon[];
}

/** Header fields that can be selected during a native blueprint projection. */
export interface NativeBlueprintHeaderProjectionOptions {
  readonly version?: number;
  readonly icons?: readonly NativeBlueprintIcon[];
}

export const DEFAULT_NATIVE_BLUEPRINT_VERSION = 562_949_953_421_312;
export const DEFAULT_NATIVE_BLUEPRINT_ICONS: readonly NativeBlueprintIcon[] = Object.freeze([
  Object.freeze({
    signal: Object.freeze({ type: 'item' as const, name: 'blueprint' }),
    index: 1,
  }),
]);

export interface NativeBlueprintHeader {
  readonly item: 'blueprint';
  readonly label: string;
  readonly version: number;
  readonly icons: readonly NativeBlueprintIcon[];
}

/** Native entity fields are exportable JSON; source provenance is diagnostic-only. */
export interface NativeBlueprintEntity {
  readonly entityNumber: number;
  /** Optional raw native fields serialized before the compiler-owned number. */
  readonly nativeBeforeNumber?: NativeBlueprintJsonObject;
  /** Remaining ordered native fields, excluding compiler-owned `entity_number`. */
  readonly native: NativeBlueprintJsonObject;
  readonly source?: SourceSpan;
}

export interface NativeBlueprintWireEndpoint {
  readonly entityNumber: number;
  readonly connector: number;
}

/** Endpoints are explicit; source provenance never appears in emitted wires. */
export interface NativeBlueprintWire {
  readonly from: NativeBlueprintWireEndpoint;
  readonly to: NativeBlueprintWireEndpoint;
  readonly source?: SourceSpan;
}

/** Native metadata shape only; originals, references and formulas remain opaque strings. */
export type NativeBlueprintParameter =
  | {
      readonly type: 'number';
      readonly number: string;
      readonly name?: string;
      readonly variable?: string;
      readonly formula?: string;
      readonly dependent?: boolean;
    }
  | {
      readonly type: 'id';
      readonly id: string;
      readonly name?: string;
      readonly 'ingredient-of'?: string;
      readonly 'item-ingredient-of'?: string;
      readonly 'fluid-ingredient-of'?: string;
      readonly 'product-of'?: string;
      readonly 'item-product-of'?: string;
      readonly 'quality-condition'?: {
        readonly quality: string;
        readonly comparator: string;
      };
    };

/** Immutable native export projection. It is not a simulator or import IR. */
export interface NativeBlueprintFcir {
  readonly header: NativeBlueprintHeader;
  readonly entities: readonly NativeBlueprintEntity[];
  readonly wires: readonly NativeBlueprintWire[];
  readonly parameters?: readonly NativeBlueprintParameter[];
}

/** @internal Per-call host limits for validating a native blueprint projection. */
export interface NativeBlueprintJsonValidationLimits {
  readonly maxJsonDepth: number;
  readonly maxJsonNodes: number;
  readonly maxAggregateStringBytes: number;
}

type DataRecord = Record<string, unknown>;

const defaultNativeBlueprintJsonValidationLimits: NativeBlueprintJsonValidationLimits =
  Object.freeze({
    maxJsonDepth: 128,
    maxJsonNodes: 1_000_000,
    maxAggregateStringBytes: 4_194_304,
  });

interface NativeJsonBudget {
  readonly limits: NativeBlueprintJsonValidationLimits;
  nodes: number;
  stringBytes: number;
}

function fail(message: string, span?: SourceSpan): never {
  throw new BlueprintJsonError(message, span);
}

/** @internal Resolves explicit host validation limits into a detached immutable policy. */
export function resolveNativeBlueprintJsonValidationLimits(
  value: NativeBlueprintJsonValidationLimits | undefined,
): NativeBlueprintJsonValidationLimits {
  if (value === undefined) return defaultNativeBlueprintJsonValidationLimits;
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError('Native blueprint JSON validation limits must be a plain object.');
  }
  const limits: Record<string, number> = {};
  const allowed = new Set(['maxJsonDepth', 'maxJsonNodes', 'maxAggregateStringBytes']);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new TypeError(`Unknown native blueprint JSON validation limit: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Native blueprint JSON validation limit ${key} must be a data property.`);
    }
    if (
      typeof descriptor.value !== 'number' ||
      !Number.isSafeInteger(descriptor.value) ||
      descriptor.value < 1
    ) {
      throw new RangeError(
        `Native blueprint JSON validation limit ${key} must be a positive safe integer.`,
      );
    }
    limits[key] = descriptor.value;
  }
  for (const key of allowed) {
    if (!Object.hasOwn(limits, key)) {
      throw new TypeError(`Native blueprint JSON validation limit ${key} is required.`);
    }
  }
  return Object.freeze({
    maxJsonDepth: limits.maxJsonDepth!,
    maxJsonNodes: limits.maxJsonNodes!,
    maxAggregateStringBytes: limits.maxAggregateStringBytes!,
  });
}

function frozenRecord(value: unknown, path: string, span?: SourceSpan): DataRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${path}: expected an immutable data record.`, span);
  }
  if (!Object.isFrozen(value)) fail(`${path}: record must be immutable.`, span);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    fail(`${path}: expected a plain data record.`, span);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}: symbol keys are not supported.`, span);
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) fail(`${path}.${key}: accessors are not supported.`, span);
    if (!descriptor.enumerable)
      fail(`${path}.${key}: non-enumerable fields are not supported.`, span);
  }
  return value as DataRecord;
}

function frozenArray(value: unknown, path: string, span?: SourceSpan): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail(`${path}: expected an immutable plain array.`, span);
  }
  if (!Object.isFrozen(value)) fail(`${path}: array must be immutable.`, span);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}: symbol keys are not supported.`, span);
    if (key === 'length') continue;
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
      fail(`${path}.${key}: unknown array field.`, span);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) fail(`${path}[${key}]: accessors are not supported.`, span);
    if (!descriptor.enumerable)
      fail(`${path}[${key}]: non-enumerable values are not supported.`, span);
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) {
      fail(`${path}[${index}]: array holes are not supported.`, span);
    }
  }
  return value;
}

function exactKeys(
  record: DataRecord,
  keys: readonly string[],
  path: string,
  span?: SourceSpan,
): void {
  const allowed = new Set(keys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail(`${path}.${key}: unsupported FCIR field.`, span);
  }
}

function sourceSpan(value: unknown, path: string, fallback?: SourceSpan): SourceSpan | undefined {
  if (value === undefined) return undefined;
  const record = frozenRecord(value, path, fallback);
  exactKeys(record, ['fileId', 'start', 'end'], path, fallback);
  if (typeof record.fileId !== 'string' || record.fileId.length === 0) {
    fail(`${path}.fileId: expected a non-empty source file identity.`, fallback);
  }
  if (!Number.isSafeInteger(record.start) || (record.start as number) < 0) {
    fail(`${path}.start: expected a non-negative safe integer.`, fallback);
  }
  if (!Number.isSafeInteger(record.end) || (record.end as number) < (record.start as number)) {
    fail(`${path}.end: expected a safe integer not before the start.`, fallback);
  }
  return value as SourceSpan;
}

function chargeString(
  value: string,
  path: string,
  span: SourceSpan | undefined,
  budget: NativeJsonBudget,
): void {
  if (value.length > budget.limits.maxAggregateStringBytes - budget.stringBytes) {
    fail(`${path}: native JSON string byte limit exceeded.`, span);
  }
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        fail(`${path}: unpaired high surrogate in native JSON string.`, span);
      }
      index += 1;
      bytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      fail(`${path}: unpaired low surrogate in native JSON string.`, span);
    } else bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
  }
  if (bytes > budget.limits.maxAggregateStringBytes - budget.stringBytes) {
    fail(`${path}: native JSON string byte limit exceeded.`, span);
  }
  budget.stringBytes += bytes;
}

function validateJsonValue(
  value: unknown,
  path: string,
  span: SourceSpan | undefined,
  active: WeakSet<object>,
  budget: NativeJsonBudget,
  depth: number,
): void {
  if (depth > budget.limits.maxJsonDepth) fail(`${path}: native JSON depth limit exceeded.`, span);
  budget.nodes += 1;
  if (budget.nodes > budget.limits.maxJsonNodes) {
    fail(`${path}: native JSON node limit exceeded.`, span);
  }
  if (typeof value === 'string') {
    chargeString(value, path, span, budget);
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${path}: expected a finite JSON number.`, span);
    return;
  }
  if (typeof value !== 'object') fail(`${path}: unsupported native JSON value.`, span);
  if (active.has(value)) fail(`${path}: cyclic native payloads are not supported.`, span);
  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > budget.limits.maxJsonNodes - budget.nodes) {
        fail(`${path}: native JSON node limit exceeded.`, span);
      }
      const values = frozenArray(value, path, span);
      values.forEach((child, index) =>
        validateJsonValue(child, `${path}[${index}]`, span, active, budget, depth + 1),
      );
      return;
    }
    const record = frozenRecord(value, path, span);
    for (const key of Object.keys(record)) {
      chargeString(key, `${path}.${key}`, span, budget);
      validateJsonValue(record[key], `${path}.${key}`, span, active, budget, depth + 1);
    }
  } finally {
    active.delete(value);
  }
}

function validateJsonObject(
  value: unknown,
  path: string,
  budget: NativeJsonBudget,
  span?: SourceSpan,
): NativeBlueprintJsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${path}: expected a native JSON object.`, span);
  }
  validateJsonValue(value, path, span, new WeakSet(), budget, 0);
  return value as NativeBlueprintJsonObject;
}

function positiveSafeInteger(value: unknown, path: string, span?: SourceSpan): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    fail(`${path}: expected a positive safe integer.`, span);
  }
  return value as number;
}

function validateHeader(
  value: unknown,
  budget: NativeJsonBudget,
  includeAllStrings: boolean,
): NativeBlueprintHeader {
  if (includeAllStrings) validateJsonValue(value, '$.header', undefined, new WeakSet(), budget, 0);
  const header = frozenRecord(value, '$.header');
  exactKeys(header, ['item', 'label', 'version', 'icons'], '$.header');
  if (header.item !== 'blueprint') fail('$.header.item: expected "blueprint".');
  if (typeof header.label !== 'string') fail('$.header.label: expected a string.');
  if (!includeAllStrings) chargeString(header.label, '$.header.label', undefined, budget);
  if (!Number.isSafeInteger(header.version) || (header.version as number) < 0) {
    fail('$.header.version: expected a non-negative safe integer.');
  }
  const icons = frozenArray(header.icons, '$.header.icons');
  if (icons.length < 1 || icons.length > 4) {
    fail('$.header.icons: expected between one and four ordered icon slots.');
  }
  icons.forEach((value, index) => {
    const path = `$.header.icons[${index}]`;
    const icon = frozenRecord(value, path);
    exactKeys(icon, ['signal', 'index'], path);
    if (icon.index !== index + 1) fail(`${path}.index: expected ${index + 1}.`);
    const signal = frozenRecord(icon.signal, `${path}.signal`);
    exactKeys(signal, ['type', 'name', 'quality'], `${path}.signal`);
    if (
      Object.hasOwn(signal, 'type') &&
      (typeof signal.type !== 'string' || !signalTypes.includes(signal.type as SignalType))
    ) {
      fail(`${path}.signal.type: expected a supported native signal type.`);
    }
    if (typeof signal.name !== 'string' || signal.name.length === 0 || signal.name.includes('\0')) {
      fail(`${path}.signal.name: expected a non-empty name without NUL.`);
    }
    if (
      Object.hasOwn(signal, 'quality') &&
      (typeof signal.quality !== 'string' ||
        signal.quality.length === 0 ||
        signal.quality.includes('\0'))
    ) {
      fail(`${path}.signal.quality: expected a non-empty quality without NUL.`);
    }
  });
  return value as NativeBlueprintHeader;
}

function mutableJsonRecord(value: unknown, path: string): DataRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${path}: expected an object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    fail(`${path}: expected a plain object.`);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}: symbol keys are not supported.`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor) || !descriptor.enumerable) {
      fail(`${path}.${key}: expected an enumerable data property.`);
    }
  }
  return value as DataRecord;
}

function mutableJsonArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail(`${path}: expected an array.`);
  }
  if (value.length < 1 || value.length > 4) {
    fail(`${path}: expected between one and four ordered icon slots.`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail(`${path}: symbol keys are not supported.`);
    if (key === 'length') continue;
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
      fail(`${path}.${key}: unknown array field.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor) || !descriptor.enumerable) {
      fail(`${path}[${key}]: expected an enumerable data property.`);
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index))
      fail(`${path}[${index}]: array holes are not supported.`);
  }
  return value;
}

/** Validates and detaches optional imported native header metadata. */
export function validateNativeBlueprintHeaderMetadata(
  value: unknown,
  validationLimits?: NativeBlueprintJsonValidationLimits,
): NativeBlueprintHeaderMetadata {
  const limits = resolveNativeBlueprintJsonValidationLimits(validationLimits);
  const budget: NativeJsonBudget = { limits, nodes: 0, stringBytes: 0 };
  const metadata = mutableJsonRecord(value, '$.blueprintHeader');
  exactKeys(metadata, ['label', 'version', 'icons'], '$.blueprintHeader');

  let label: string | undefined;
  if (Object.hasOwn(metadata, 'label')) {
    if (typeof metadata.label !== 'string') fail('$.blueprintHeader.label: expected a string.');
    label = metadata.label;
  }
  let version: number | undefined;
  if (Object.hasOwn(metadata, 'version')) {
    if (!Number.isSafeInteger(metadata.version) || (metadata.version as number) < 0) {
      fail('$.blueprintHeader.version: expected a non-negative safe integer.');
    }
    version = metadata.version as number;
  }

  let icons: readonly NativeBlueprintIcon[] | undefined;
  if (Object.hasOwn(metadata, 'icons')) {
    const values = mutableJsonArray(metadata.icons, '$.blueprintHeader.icons');
    if (values.length < 1 || values.length > 4) {
      fail('$.blueprintHeader.icons: expected between one and four ordered icon slots.');
    }
    icons = Object.freeze(
      values.map((value, index): NativeBlueprintIcon => {
        const path = `$.blueprintHeader.icons[${index}]`;
        const icon = mutableJsonRecord(value, path);
        exactKeys(icon, ['signal', 'index'], path);
        if (icon.index !== index + 1) fail(`${path}.index: expected ${index + 1}.`);
        const rawSignal = mutableJsonRecord(icon.signal, `${path}.signal`);
        exactKeys(rawSignal, ['type', 'name', 'quality'], `${path}.signal`);
        const signal = Object.freeze({
          ...(Object.hasOwn(rawSignal, 'type') ? { type: rawSignal.type } : {}),
          name: rawSignal.name,
          ...(Object.hasOwn(rawSignal, 'quality') ? { quality: rawSignal.quality } : {}),
        });
        return Object.freeze({ signal, index: index + 1 }) as NativeBlueprintIcon;
      }),
    );
  }

  const header = Object.freeze({
    item: 'blueprint' as const,
    label: label ?? '',
    version: version ?? DEFAULT_NATIVE_BLUEPRINT_VERSION,
    icons: icons ?? DEFAULT_NATIVE_BLUEPRINT_ICONS,
  });
  validateHeader(header, budget, true);
  return Object.freeze({
    ...(label === undefined ? {} : { label }),
    ...(version === undefined ? {} : { version }),
    ...(icons === undefined ? {} : { icons }),
  });
}

function validatePosition(value: unknown, path: string, span: SourceSpan | undefined): void {
  const position = frozenRecord(value, path, span);
  exactKeys(position, ['x', 'y'], path, span);
  if (typeof position.x !== 'number' || !Number.isFinite(position.x)) {
    fail(`${path}.x: expected a finite number.`, span);
  }
  if (typeof position.y !== 'number' || !Number.isFinite(position.y)) {
    fail(`${path}.y: expected a finite number.`, span);
  }
}

function validateEntity(
  value: unknown,
  index: number,
  budget: NativeJsonBudget,
): NativeBlueprintEntity {
  const path = `$.entities[${index}]`;
  const entity = frozenRecord(value, path);
  if (Object.hasOwn(entity, 'source') && entity.source === undefined) {
    fail(`${path}.source: omit absent provenance instead of storing undefined.`);
  }
  if (Object.hasOwn(entity, 'nativeBeforeNumber') && entity.nativeBeforeNumber === undefined) {
    fail(`${path}.nativeBeforeNumber: omit absent fields instead of storing undefined.`);
  }
  const source = sourceSpan(entity.source, `${path}.source`);
  exactKeys(entity, ['entityNumber', 'nativeBeforeNumber', 'native', 'source'], path, source);
  positiveSafeInteger(entity.entityNumber, `${path}.entityNumber`, source);
  const nativeBeforeNumber =
    entity.nativeBeforeNumber === undefined
      ? undefined
      : validateJsonObject(entity.nativeBeforeNumber, `${path}.nativeBeforeNumber`, budget, source);
  const native = validateJsonObject(entity.native, `${path}.native`, budget, source);
  const fields = native as DataRecord;
  if (Object.prototype.hasOwnProperty.call(fields, 'entity_number')) {
    fail(`${path}.native.entity_number: entity number is owned by FCIR.`, source);
  }
  if (typeof fields.name !== 'string' || fields.name.length === 0) {
    fail(`${path}.native.name: expected a non-empty prototype name.`, source);
  }
  validatePosition(fields.position, `${path}.native.position`, source);
  if (!Number.isSafeInteger(fields.direction) || (fields.direction as number) < 0) {
    fail(`${path}.native.direction: expected a non-negative safe integer.`, source);
  }
  if (nativeBeforeNumber !== undefined) {
    const prefixFields = nativeBeforeNumber as DataRecord;
    if (Object.prototype.hasOwnProperty.call(prefixFields, 'entity_number')) {
      fail(`${path}.nativeBeforeNumber.entity_number: entity number is owned by FCIR.`, source);
    }
    for (const key of Object.keys(prefixFields)) {
      if (Object.prototype.hasOwnProperty.call(fields, key)) {
        fail(
          `${path}: native field ${JSON.stringify(key)} is duplicated across the number boundary.`,
          source,
        );
      }
    }
  }
  if (entity.source !== undefined) sourceSpan(entity.source, `${path}.source`, source);
  return value as NativeBlueprintEntity;
}

function validateEndpoint(value: unknown, path: string, span?: SourceSpan): number {
  const endpoint = frozenRecord(value, path, span);
  exactKeys(endpoint, ['entityNumber', 'connector'], path, span);
  positiveSafeInteger(endpoint.entityNumber, `${path}.entityNumber`, span);
  positiveSafeInteger(endpoint.connector, `${path}.connector`, span);
  return endpoint.entityNumber as number;
}

function validateWire(value: unknown, index: number): NativeBlueprintWire {
  const path = `$.wires[${index}]`;
  const wire = frozenRecord(value, path);
  if (Object.hasOwn(wire, 'source') && wire.source === undefined) {
    fail(`${path}.source: omit absent provenance instead of storing undefined.`);
  }
  const source = sourceSpan(wire.source, `${path}.source`);
  exactKeys(wire, ['from', 'to', 'source'], path, source);
  validateEndpoint(wire.from, `${path}.from`, source);
  validateEndpoint(wire.to, `${path}.to`, source);
  return value as NativeBlueprintWire;
}

function validateParameters(value: unknown, budget: NativeJsonBudget): void {
  // Charge all metadata through the same immutable JSON boundary as native entity fields.
  validateJsonValue(value, '$.parameters', undefined, new WeakSet(), budget, 0);
  const parameters = frozenArray(value, '$.parameters');
  parameters.forEach((candidate, index) => {
    const path = `$.parameters[${index}]`;
    const row = frozenRecord(candidate, path);
    if (Object.hasOwn(row, 'name') && typeof row.name !== 'string') {
      fail(`${path}.name: expected a string.`);
    }
    if (row.type === 'number') {
      exactKeys(row, ['type', 'number', 'name', 'variable', 'formula', 'dependent'], path);
      if (typeof row.number !== 'string' || row.number.length === 0) {
        fail(`${path}.number: expected a non-empty original string.`);
      }
      for (const key of ['variable', 'formula']) {
        if (Object.hasOwn(row, key) && typeof row[key] !== 'string') {
          fail(`${path}.${key}: expected a string.`);
        }
      }
      if (Object.hasOwn(row, 'dependent') && typeof row.dependent !== 'boolean') {
        fail(`${path}.dependent: expected a Boolean.`);
      }
    } else if (row.type === 'id') {
      const dependencies = [
        'ingredient-of',
        'item-ingredient-of',
        'fluid-ingredient-of',
        'product-of',
        'item-product-of',
      ];
      exactKeys(row, ['type', 'id', 'name', ...dependencies, 'quality-condition'], path);
      if (typeof row.id !== 'string' || row.id.length === 0) {
        fail(`${path}.id: expected a non-empty identifier string.`);
      }
      for (const key of dependencies) {
        if (Object.hasOwn(row, key) && typeof row[key] !== 'string') {
          fail(`${path}.${key}: expected a string.`);
        }
      }
      if (Object.hasOwn(row, 'quality-condition')) {
        const qualityPath = `${path}.quality-condition`;
        const quality = frozenRecord(row['quality-condition'], qualityPath);
        exactKeys(quality, ['quality', 'comparator'], qualityPath);
        for (const key of ['quality', 'comparator']) {
          if (typeof quality[key] !== 'string') fail(`${qualityPath}.${key}: expected a string.`);
        }
      }
    } else fail(`${path}.type: expected "id" or "number".`);
  });
}

/** Runtime boundary check for internal callers before FCIR reaches a JSON emitter. */
export function validateNativeBlueprintFcir(
  value: unknown,
  limits?: NativeBlueprintJsonValidationLimits,
): asserts value is NativeBlueprintFcir {
  const root = frozenRecord(value, '$');
  exactKeys(root, ['header', 'entities', 'wires', 'parameters'], '$');
  const budget: NativeJsonBudget = {
    limits: resolveNativeBlueprintJsonValidationLimits(limits),
    nodes: 0,
    stringBytes: 0,
  };
  validateHeader(root.header, budget, limits !== undefined);
  if (Array.isArray(root.entities) && root.entities.length > budget.limits.maxJsonNodes) {
    fail('$.entities: native JSON node limit exceeded.');
  }
  const entities = frozenArray(root.entities, '$.entities');
  const entityNumbers = new Set<number>();
  entities.forEach((candidate, index) => {
    const entity = validateEntity(candidate, index, budget);
    if (entityNumbers.has(entity.entityNumber)) {
      fail(`Duplicate native blueprint Entity number ${entity.entityNumber}.`, entity.source);
    }
    entityNumbers.add(entity.entityNumber);
  });

  if (
    Array.isArray(root.wires) &&
    root.wires.length > budget.limits.maxJsonNodes - entities.length
  ) {
    fail('$.wires: native JSON node limit exceeded.');
  }
  const wires = frozenArray(root.wires, '$.wires');
  wires.forEach((candidate, index) => {
    const wire = validateWire(candidate, index);
    for (const [side, endpoint] of [
      ['from', wire.from],
      ['to', wire.to],
    ] as const) {
      const entityNumber = endpoint.entityNumber;
      if (!entityNumbers.has(entityNumber)) {
        fail(`$.wires[${index}].${side}: references unknown Entity ${entityNumber}.`, wire.source);
      }
    }
  });
  if (Object.hasOwn(root, 'parameters')) {
    if (root.parameters === undefined) {
      fail('$.parameters: omit absent metadata instead of storing undefined.');
    }
    validateParameters(root.parameters, budget);
  }
}
