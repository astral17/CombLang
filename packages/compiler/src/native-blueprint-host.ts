import type { NativeCircuitIr } from './ir.js';
import { BlueprintJsonError } from './blueprint-native-config.js';
import { emitNativeBlueprintJson } from './native-blueprint-emitter.js';
import {
  resolveNativeBlueprintJsonValidationLimits,
  type NativeBlueprintFcir,
  type NativeBlueprintJsonValidationLimits,
} from './native-blueprint-ir.js';
import {
  buildNativeBlueprintProjectionWithDeciderConditionRowLimits,
  type BlueprintPlacementAdvisory,
  type CircuitWireReachAdvisory,
  type NativeBlueprintProjectionOptions,
} from './native-blueprint-projector.js';
import type { ProducerId } from '@comblang/shared';

/** @internal Explicit limits for one bounded host-only native blueprint emission. */
export interface NativeBlueprintHostJsonLimits extends NativeBlueprintJsonValidationLimits {
  readonly maxEmittedBytes: number;
}

/** Result retains the emitted JSON text and compact projection counts, not duplicate FCIR graphs. */
export interface NativeBlueprintHostJsonEmission {
  readonly json: string;
  readonly emittedBytes: number;
  readonly entityCount: number;
  readonly wireCount: number;
  readonly placementAdvisories?: readonly BlueprintPlacementAdvisory[];
  readonly circuitWireReachAdvisories?: readonly CircuitWireReachAdvisory[];
}

const hostLimitKeys = new Set([
  'maxJsonDepth',
  'maxJsonNodes',
  'maxAggregateStringBytes',
  'maxEmittedBytes',
]);

function resolveHostLimits(value: NativeBlueprintHostJsonLimits): {
  readonly validation: NativeBlueprintJsonValidationLimits;
  readonly maxEmittedBytes: number;
} {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError('Native blueprint host JSON limits must be a plain object.');
  }
  const entries = new Map<string, number>();
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !hostLimitKeys.has(key)) {
      throw new TypeError(`Unknown native blueprint host JSON limit: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Native blueprint host JSON limit ${key} must be a data property.`);
    }
    if (
      typeof descriptor.value !== 'number' ||
      !Number.isSafeInteger(descriptor.value) ||
      descriptor.value < 1
    ) {
      throw new RangeError(
        `Native blueprint host JSON limit ${key} must be a positive safe integer.`,
      );
    }
    entries.set(key, descriptor.value);
  }
  for (const key of hostLimitKeys) {
    if (!entries.has(key))
      throw new TypeError(`Native blueprint host JSON limit ${key} is required.`);
  }
  const validation = resolveNativeBlueprintJsonValidationLimits({
    maxJsonDepth: entries.get('maxJsonDepth')!,
    maxJsonNodes: entries.get('maxJsonNodes')!,
    maxAggregateStringBytes: entries.get('maxAggregateStringBytes')!,
  });
  return Object.freeze({
    validation,
    maxEmittedBytes: entries.get('maxEmittedBytes')!,
  });
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new BlueprintJsonError('Native blueprint JSON contains an unpaired high surrogate.');
      }
      bytes += 4;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new BlueprintJsonError('Native blueprint JSON contains an unpaired low surrogate.');
    } else bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
  }
  return bytes;
}

function stringifyBoundedJson(
  value: unknown,
  maxEmittedBytes: number,
): {
  readonly text: string;
  readonly emittedBytes: number;
} {
  const chunks: string[] = [];
  const pending: string[] = [];
  let pendingLength = 0;
  let emittedBytes = 0;
  const flush = (): void => {
    if (pendingLength === 0) return;
    chunks.push(pending.join(''));
    pending.length = 0;
    pendingLength = 0;
  };
  const append = (part: string): void => {
    if (part.length === 0) return;
    const bytes = utf8ByteLength(part);
    if (bytes > maxEmittedBytes - emittedBytes) {
      throw new BlueprintJsonError(
        `Native blueprint JSON exceeds the emitted byte limit of ${maxEmittedBytes} bytes.`,
      );
    }
    emittedBytes += bytes;
    pending.push(part);
    pendingLength += part.length;
    if (pendingLength >= 8192) flush();
  };
  const appendString = (text: string): void => {
    append('"');
    let segmentStart = 0;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      let escaped: string | undefined;
      if (code === 0x22) escaped = '\\"';
      else if (code === 0x5c) escaped = '\\\\';
      else if (code === 0x08) escaped = '\\b';
      else if (code === 0x0c) escaped = '\\f';
      else if (code === 0x0a) escaped = '\\n';
      else if (code === 0x0d) escaped = '\\r';
      else if (code === 0x09) escaped = '\\t';
      else if (code < 0x20) escaped = `\\u00${code.toString(16).padStart(2, '0')}`;
      if (escaped !== undefined) {
        append(text.slice(segmentStart, index));
        append(escaped);
        segmentStart = index + 1;
      } else if (code >= 0xd800 && code <= 0xdbff) index += 1;
    }
    append(text.slice(segmentStart));
    append('"');
  };
  const write = (current: unknown): void => {
    if (current === null) {
      append('null');
    } else if (typeof current === 'string') {
      appendString(current);
    } else if (typeof current === 'boolean') {
      append(current ? 'true' : 'false');
    } else if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new BlueprintJsonError('Expected a finite JSON number.');
      append(JSON.stringify(current));
    } else if (Array.isArray(current)) {
      append('[');
      for (let index = 0; index < current.length; index += 1) {
        if (index > 0) append(',');
        write(current[index]);
      }
      append(']');
    } else if (typeof current === 'object') {
      append('{');
      const record = current as Record<string, unknown>;
      const keys = Object.keys(record);
      keys.forEach((key, index) => {
        if (index > 0) append(',');
        appendString(key);
        append(':');
        write(record[key]);
      });
      append('}');
    } else {
      throw new BlueprintJsonError('Unsupported value in native blueprint JSON.');
    }
  };

  write(value);
  flush();
  return Object.freeze({ text: chunks.join(''), emittedBytes });
}

/**
 * @internal Projects, validates and emits one host-owned native blueprint document with a
 * single explicit validation policy shared by the FCIR builder and emitter.
 */
export function emitBoundedNativeBlueprintJson(
  ir: NativeCircuitIr,
  projectionOptions: NativeBlueprintProjectionOptions,
  requestedLimits: NativeBlueprintHostJsonLimits,
  deciderConditionRowLimits?: ReadonlyMap<ProducerId, number>,
): NativeBlueprintHostJsonEmission {
  const limits = resolveHostLimits(requestedLimits);
  const projection = buildNativeBlueprintProjectionWithDeciderConditionRowLimits(
    ir,
    {
      ...projectionOptions,
      internalJsonValidationLimits: limits.validation,
    },
    deciderConditionRowLimits,
  );
  return Object.freeze({
    ...emitBoundedNativeBlueprintFcirWithResolvedLimits(projection.fcir, limits),
    ...(projection.placementAdvisories === undefined
      ? {}
      : { placementAdvisories: projection.placementAdvisories }),
    ...(projection.circuitWireReachAdvisories === undefined
      ? {}
      : { circuitWireReachAdvisories: projection.circuitWireReachAdvisories }),
  });
}

/** @internal Emits a caller-owned, immutable FCIR with explicit host validation and byte limits. */
export function emitBoundedNativeBlueprintFcir(
  fcir: NativeBlueprintFcir,
  requestedLimits: NativeBlueprintHostJsonLimits,
): NativeBlueprintHostJsonEmission {
  return emitBoundedNativeBlueprintFcirWithResolvedLimits(fcir, resolveHostLimits(requestedLimits));
}

function emitBoundedNativeBlueprintFcirWithResolvedLimits(
  fcir: NativeBlueprintFcir,
  limits: ReturnType<typeof resolveHostLimits>,
): NativeBlueprintHostJsonEmission {
  const document = emitNativeBlueprintJson(fcir, limits.validation);
  const emitted = stringifyBoundedJson(document, limits.maxEmittedBytes);
  return Object.freeze({
    json: emitted.text,
    emittedBytes: emitted.emittedBytes,
    entityCount: fcir.entities.length,
    wireCount: fcir.wires.length,
  });
}
