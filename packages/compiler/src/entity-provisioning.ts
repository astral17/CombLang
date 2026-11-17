import type {
  EntityConnectorDirection,
  EntityConnectorKey,
  EntityDatabaseRef,
  EntityLaneKey,
  EntityProfile,
  EntityProfileId,
} from './entity.js';
import { canonicalizeEntityProfile } from './entity-profile.js';

/** The normalized fields needed to decide whether a record can name a blueprint Entity. */
export interface BlueprintEntityPrototypeRecord {
  readonly key: string;
  readonly name: string;
  readonly type: string;
  /** Explicit normalized native fact; omission is not construction authority. */
  readonly blueprintEligible?: boolean;
  /** Normalized provider topology fact; omission carries no connector authority. */
  readonly circuitConnectorTopology?: 'single-shared';
  /** Separate provider fact for the concrete native copper wire endpoints. */
  readonly copperWireConnectorIds?: readonly (5 | 6)[];
}

export type EntityProvisioningErrorCode = 'EPV1000' | 'EPV1001' | 'EPV1002';

export class EntityProvisioningError extends Error {
  readonly code: EntityProvisioningErrorCode;
  readonly path: string;

  constructor(code: EntityProvisioningErrorCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'EntityProvisioningError';
    this.code = code;
    this.path = path;
  }
}

function invalid(code: EntityProvisioningErrorCode, path: string, message: string): never {
  throw new EntityProvisioningError(code, path, message);
}

type DataRecord = Record<string, unknown>;

function dataRecord(value: unknown, path: string): DataRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid('EPV1000', path, 'expected a normalized prototype record.');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid('EPV1000', path, 'expected a plain normalized prototype record.');
  }
  const record = Object.create(null) as DataRecord;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string')
      invalid('EPV1000', `${path}[${String(key)}]`, 'symbol fields are not allowed.');
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor))
      invalid('EPV1000', `${path}.${key}`, 'accessors are not allowed.');
    record[key] = descriptor.value;
  }
  return record;
}

function requiredString(record: DataRecord, key: string, path: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    invalid('EPV1000', `${path}.${key}`, 'expected a non-empty string.');
  }
  return value;
}

function dataArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    invalid('EPV1000', path, 'expected a plain endpoint ID array.');
  }
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
    invalid('EPV1000', `${path}.length`, 'expected a non-negative safe integer.');
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string')
      invalid('EPV1000', `${path}[${String(key)}]`, 'symbol keys are not allowed.');
    if (key === 'length') continue;
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length) {
      invalid('EPV1000', `${path}.${key}`, 'unknown array field.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor))
      invalid('EPV1000', `${path}[${key}]`, 'accessors are not allowed.');
  }
  const values: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined)
      invalid('EPV1000', `${path}[${index}]`, 'array holes are not allowed.');
    if (!('value' in descriptor))
      invalid('EPV1000', `${path}[${index}]`, 'accessors are not allowed.');
    values.push(descriptor.value);
  }
  return Object.freeze(values);
}

/**
 * Validates the narrow identity contract shared by normalized providers and
 * blueprint Entity export. The type field is intentionally opaque: unknown
 * modded Entity type names are accepted only when the normalized provider
 * carries an explicit blueprint-eligibility fact.
 */
export function normalizeBlueprintEntityPrototype(
  value: unknown,
  path = '$.prototype',
): BlueprintEntityPrototypeRecord {
  const record = dataRecord(value, path);
  const key = requiredString(record, 'key', path);
  if (!key.startsWith('entity:')) {
    invalid('EPV1001', `${path}.key`, 'expected an Entity prototype key.');
  }
  const name = requiredString(record, 'name', path);
  const type = requiredString(record, 'type', path);
  const blueprintEligible = record.blueprintEligible;
  if (blueprintEligible !== undefined && typeof blueprintEligible !== 'boolean') {
    invalid('EPV1000', `${path}.blueprintEligible`, 'expected a boolean when present.');
  }
  const circuitConnectorTopology = record.circuitConnectorTopology;
  if (circuitConnectorTopology !== undefined && circuitConnectorTopology !== 'single-shared') {
    invalid(
      'EPV1000',
      `${path}.circuitConnectorTopology`,
      'expected the literal "single-shared" when present.',
    );
  }
  const copperWireConnectorIds =
    record.copperWireConnectorIds === undefined
      ? undefined
      : dataArray(record.copperWireConnectorIds, `${path}.copperWireConnectorIds`).map(
          (connectorId, index) => {
            if (connectorId !== 5 && connectorId !== 6) {
              invalid(
                'EPV1000',
                `${path}.copperWireConnectorIds[${index}]`,
                'expected native copper connector ID 5 or 6.',
              );
            }
            return connectorId;
          },
        );
  if (copperWireConnectorIds !== undefined) {
    if (copperWireConnectorIds.length === 0) {
      invalid('EPV1000', `${path}.copperWireConnectorIds`, 'expected at least one endpoint ID.');
    }
    let prior = 0;
    for (const [index, connectorId] of copperWireConnectorIds.entries()) {
      if (connectorId <= prior) {
        invalid(
          'EPV1000',
          `${path}.copperWireConnectorIds`,
          'endpoint IDs must be unique and sorted.',
        );
      }
      prior = connectorId;
    }
    const supported =
      (type === 'electric-pole' &&
        copperWireConnectorIds.length === 1 &&
        copperWireConnectorIds[0] === 5) ||
      type === 'power-switch';
    if (!supported) {
      invalid(
        'EPV1000',
        `${path}.copperWireConnectorIds`,
        'copper endpoint facts are only supported for electric poles and power switches.',
      );
    }
  }
  if (key !== `entity:${name}`) {
    invalid(
      'EPV1002',
      `${path}.key`,
      `expected canonical key ${JSON.stringify(`entity:${name}`)}.`,
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    invalid(
      'EPV1002',
      `${path}.name`,
      'prototype name is not exportable as a canonical blueprint Entity name.',
    );
  }
  if (key.length > 128) {
    invalid('EPV1002', `${path}.key`, 'prototype key exceeds the Entity profile identity limit.');
  }
  return Object.freeze({
    key,
    name,
    type,
    ...(blueprintEligible === undefined ? {} : { blueprintEligible }),
    ...(circuitConnectorTopology === undefined ? {} : { circuitConnectorTopology }),
    ...(copperWireConnectorIds === undefined
      ? {}
      : { copperWireConnectorIds: Object.freeze([...copperWireConnectorIds]) }),
  });
}

/** Pure eligibility guard for callers that do not need a diagnostic reason. */
export function isBlueprintEligibleEntityPrototype(
  value: unknown,
): value is BlueprintEntityPrototypeRecord {
  try {
    return normalizeBlueprintEntityPrototype(value).blueprintEligible === true;
  } catch (error) {
    if (error instanceof EntityProvisioningError) return false;
    throw error;
  }
}

function fallbackProfileId(prototypeKey: string): EntityProfileId {
  // Two independent 64-bit FNV-1a lanes keep the bounded identifier stable
  // without making profile generation asynchronous at the browser/Node seam.
  let first = 0xcbf29ce484222325n;
  let second = 0x84222325cbf29ce4n;
  for (let index = 0; index < prototypeKey.length; index += 1) {
    const code = BigInt(prototypeKey.charCodeAt(index));
    first = BigInt.asUintN(64, (first ^ code) * 0x100000001b3n);
    second = BigInt.asUintN(64, (second ^ (code + BigInt(index + 1))) * 0x100000001b3n);
  }
  return `profile:entity-fallback-v1:${first.toString(16).padStart(16, '0')}${second
    .toString(16)
    .padStart(16, '0')}` as EntityProfileId;
}

const canonicalCombinatorDefinitions = [
  {
    name: 'constant-combinator',
    connectors: [{ key: 'output', direction: 'output', nativeWireConnectorIds: [1, 2] }],
  },
  {
    name: 'arithmetic-combinator',
    connectors: [
      { key: 'input', direction: 'input', nativeWireConnectorIds: [1, 2] },
      { key: 'output', direction: 'output', nativeWireConnectorIds: [3, 4] },
    ],
  },
  {
    name: 'decider-combinator',
    connectors: [
      { key: 'input', direction: 'input', nativeWireConnectorIds: [1, 2] },
      { key: 'output', direction: 'output', nativeWireConnectorIds: [3, 4] },
    ],
  },
  {
    name: 'selector-combinator',
    connectors: [
      { key: 'input', direction: 'input', nativeWireConnectorIds: [1, 2] },
      { key: 'output', direction: 'output', nativeWireConnectorIds: [3, 4] },
    ],
  },
] as const;

type CanonicalCombinatorConnector = {
  readonly key: string;
  readonly direction: EntityConnectorDirection;
  readonly nativeWireConnectorIds: readonly (1 | 2 | 3 | 4)[];
};

function canonicalCombinatorProfileId(prototypeKey: string): EntityProfileId {
  const fallback = fallbackProfileId(prototypeKey);
  const hash = fallback.slice('profile:entity-fallback-v1:'.length);
  return `profile:canonical-combinator:${hash}` as EntityProfileId;
}

function canonicalCombinatorConnector(
  definition: CanonicalCombinatorConnector,
): EntityProfile['connectors'][number] {
  const connector = definition.key as EntityConnectorKey;
  return {
    key: connector,
    direction: definition.direction,
    lanes: definition.nativeWireConnectorIds.map((nativeWireConnectorId) => {
      const color = nativeWireConnectorId === 1 || nativeWireConnectorId === 3 ? 'red' : 'green';
      const lane = color as EntityLaneKey;
      return {
        key: lane,
        color,
        nativeEndpoint: {
          endpoint: { connector, lane, color },
          nativeWireConnectorId,
        },
      };
    }),
  };
}

/** Creates endpoint authority only for an exact standard combinator identity and provider type. */
export function createCanonicalCombinatorProfile(
  value: unknown,
  database: EntityDatabaseRef,
  path = '$.prototype',
): EntityProfile | undefined {
  const normalized = normalizeBlueprintEntityPrototype(value, path);
  const definition = canonicalCombinatorDefinitions.find(
    ({ name }) =>
      normalized.key === `entity:${name}` && normalized.name === name && normalized.type === name,
  );
  if (definition === undefined) return undefined;

  const connectors: readonly CanonicalCombinatorConnector[] = definition.connectors;
  return canonicalizeEntityProfile({
    ref: {
      prototypeKey: normalized.key,
      database,
      profileId: canonicalCombinatorProfileId(normalized.key),
    },
    prototypeType: normalized.type,
    connectors: connectors.map(canonicalCombinatorConnector),
    connectorStructure: 'complete',
    features: [],
    configurationRules: [],
    defaultReadProjection: null,
    synthetic: false,
  });
}

/** Builds a stable sorted set of the four exact standard combinator port profiles. */
export function createCanonicalCombinatorProfileSet(
  prototypes: readonly unknown[],
  database: EntityDatabaseRef,
  path = '$.entities',
): readonly EntityProfile[] {
  if (!Array.isArray(prototypes)) invalid('EPV1000', path, 'expected an Entity prototype array.');
  const profiles: EntityProfile[] = [];
  const keys = new Set<string>();
  for (const [index, prototype] of prototypes.entries()) {
    const profile = createCanonicalCombinatorProfile(prototype, database, `${path}[${index}]`);
    if (profile === undefined) continue;
    const key = profile.ref.prototypeKey;
    if (keys.has(key)) {
      invalid(
        'EPV1002',
        `${path}[${index}].key`,
        `duplicate Entity prototype ${JSON.stringify(key)}.`,
      );
    }
    keys.add(key);
    profiles.push(profile);
  }
  return Object.freeze(
    profiles.sort((left, right) =>
      left.ref.prototypeKey < right.ref.prototypeKey
        ? -1
        : left.ref.prototypeKey > right.ref.prototypeKey
          ? 1
          : 0,
    ),
  );
}

/**
 * Creates the conservative provider fallback: it makes no connector, default
 * read, callable, configuration, or native-behavior claim. The explicit
 * `connectorStructure: 'unknown'` is distinct from a reviewed empty profile.
 */
export function createEntityFallbackProfile(
  prototype: unknown,
  database: EntityDatabaseRef,
  path = '$.prototype',
): EntityProfile {
  const normalized = normalizeBlueprintEntityPrototype(prototype, path);
  if (normalized.blueprintEligible !== true) {
    invalid(
      'EPV1001',
      `${path}.blueprintEligible`,
      'Entity construction requires an explicit blueprint-eligible fact.',
    );
  }
  const shared = normalized.circuitConnectorTopology === 'single-shared';
  const connector = 'circuit' as EntityConnectorKey;
  const red = 'red' as EntityLaneKey;
  const green = 'green' as EntityLaneKey;
  return canonicalizeEntityProfile({
    ref: {
      prototypeKey: normalized.key,
      database,
      profileId: fallbackProfileId(normalized.key),
    },
    prototypeType: normalized.type,
    ...(normalized.copperWireConnectorIds === undefined
      ? {}
      : { copperWireConnectorIds: normalized.copperWireConnectorIds }),
    connectors: shared
      ? [
          {
            key: connector,
            direction: 'bidirectional',
            lanes: [
              {
                key: red,
                color: 'red',
                nativeEndpoint: {
                  endpoint: { connector, lane: red, color: 'red' },
                  nativeWireConnectorId: 1,
                },
              },
              {
                key: green,
                color: 'green',
                nativeEndpoint: {
                  endpoint: { connector, lane: green, color: 'green' },
                  nativeWireConnectorId: 2,
                },
              },
            ],
          },
        ]
      : [],
    connectorStructure: shared ? 'complete' : 'unknown',
    features: [],
    configurationRules: [],
    defaultReadProjection: null,
    ...(shared ? { sharedCallConnector: connector } : {}),
    synthetic: false,
  });
}

/** Creates a deterministic, canonically ordered fallback set for one database. */
export function createEntityFallbackProfileSet(
  prototypes: readonly unknown[],
  database: EntityDatabaseRef,
  path = '$.entities',
): readonly EntityProfile[] {
  if (!Array.isArray(prototypes)) invalid('EPV1000', path, 'expected an Entity prototype array.');
  const profiles = prototypes.map((prototype, index) =>
    createEntityFallbackProfile(prototype, database, `${path}[${index}]`),
  );
  const keys = new Set<string>();
  for (const [index, profile] of profiles.entries()) {
    if (keys.has(profile.ref.prototypeKey)) {
      invalid(
        'EPV1002',
        `${path}[${index}].key`,
        `duplicate Entity prototype ${JSON.stringify(profile.ref.prototypeKey)}.`,
      );
    }
    keys.add(profile.ref.prototypeKey);
  }
  return Object.freeze(
    [...profiles].sort((left, right) =>
      left.ref.prototypeKey < right.ref.prototypeKey
        ? -1
        : left.ref.prototypeKey > right.ref.prototypeKey
          ? 1
          : 0,
    ),
  );
}
