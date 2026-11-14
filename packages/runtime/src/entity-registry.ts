import type {
  EntityConfiguration,
  EntityPlanConnectorBinding,
  EntityId,
  EntityProfileRef,
  EntityProvenance,
  EntityPlanRecord,
  EntityPlanSharedConnectorAttachment,
} from '@comblang/compiler/entity';
import type { EntityPlacement, PlacementOrigin } from '@comblang/compiler/ir';
import {
  canonicalizeEntityConfiguration,
  EntityConfigurationError,
} from '@comblang/compiler/entity-configuration';
import {
  EntityReplayContextError,
  resolveEntityReplayProfile,
  type TrustedEntityReplayContext,
} from '@comblang/compiler/entity-replay-context';
import type { SourceSpan } from '@comblang/shared';
import { StableIdAllocator } from '@comblang/shared';
import type { EntityPrototype, PrototypeProvider } from '@comblang/prototypes';

export type EntityRegistryErrorCode = 'EN1000' | 'EN1001' | 'EN1002' | 'EN1003';

export class EntityRegistryError extends Error {
  readonly code: EntityRegistryErrorCode;
  readonly path: string;

  constructor(code: EntityRegistryErrorCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'EntityRegistryError';
    this.code = code;
    this.path = path;
  }
}

export interface EntityConstructionRequest {
  readonly profile: EntityProfileRef;
  readonly configuration?: EntityConfiguration;
  readonly placement?: EntityPlacement;
  readonly placementOrigin?: PlacementOrigin;
  readonly source: SourceSpan;
  readonly instancePath: readonly string[];
  readonly expansionStack?: readonly string[];
  readonly creationRevision: number;
}

export interface EntityRegistrySnapshot {
  readonly nextId: number;
  readonly recordCount: number;
}

/** Narrow prototype lookup boundary; production instances are derived from a provider. */
export interface EntityPrototypeResolver {
  readonly database: EntityProfileRef['database'];
  getEntity(nameOrKey: string): EntityPrototype | undefined;
}

/** Adapts the selected host PrototypeProvider without transporting the provider itself. */
export function entityPrototypeResolverFromProvider(
  provider: PrototypeProvider,
): EntityPrototypeResolver {
  return Object.freeze({
    database: Object.freeze({ schemaVersion: provider.schemaVersion, identity: provider.identity }),
    getEntity(nameOrKey: string) {
      return provider.getEntity(nameOrKey);
    },
  });
}

/** Session-local nominal handle; its fields are a snapshot, not a structural guard. */
export interface EntityValue {
  readonly kind: 'entity';
  readonly id: EntityId;
  readonly profile: EntityProfileRef;
  readonly configuration?: EntityConfiguration;
  readonly placement?: EntityPlacement;
}

function invalid(code: EntityRegistryErrorCode, path: string, message: string): never {
  throw new EntityRegistryError(code, path, message);
}

function sourceSnapshot(source: SourceSpan): SourceSpan {
  if (
    typeof source !== 'object' ||
    source === null ||
    typeof source.fileId !== 'string' ||
    !Number.isSafeInteger(source.start) ||
    !Number.isSafeInteger(source.end) ||
    source.start < 0 ||
    source.end < source.start
  ) {
    invalid('EN1000', '$.source', 'expected a valid source span.');
  }
  return Object.freeze({ fileId: source.fileId, start: source.start, end: source.end });
}

function pathSnapshot(path: readonly string[], label: string): readonly string[] {
  if (!Array.isArray(path) || path.some((segment) => typeof segment !== 'string')) {
    invalid('EN1000', `$.${label}`, 'expected a string path.');
  }
  return Object.freeze([...path]);
}

function placementOriginSnapshot(value: PlacementOrigin): PlacementOrigin {
  if (
    typeof value !== 'object' ||
    value === null ||
    (value.kind !== 'direct' && value.kind !== 'inherited' && value.kind !== 'unavailable')
  ) {
    invalid('EN1000', '$.placementOrigin', 'expected a placement-origin record.');
  }
  const reason = value.reason;
  if (
    reason !== undefined &&
    reason !== 'spread-arguments' &&
    reason !== 'method-extraction' &&
    reason !== 'dynamic-member' &&
    reason !== 'inherited'
  ) {
    invalid('EN1000', '$.placementOrigin.reason', 'unknown placement-origin reason.');
  }
  if (value.kind === 'direct' && value.source === undefined) {
    invalid(
      'EN1000',
      '$.placementOrigin.source',
      'a direct placement origin requires a call span.',
    );
  }
  if (value.kind === 'direct' && value.receiver === undefined) {
    invalid(
      'EN1000',
      '$.placementOrigin.receiver',
      'a direct placement origin requires a receiver span.',
    );
  }
  if (value.kind === 'unavailable' && reason === undefined)
    invalid('EN1000', '$.placementOrigin.reason', 'an unavailable origin requires a reason.');
  if (
    value.arguments !== undefined &&
    (!Array.isArray(value.arguments) || value.arguments.length < 2 || value.arguments.length > 3)
  )
    invalid('EN1000', '$.placementOrigin.arguments', 'expected two or three argument spans.');
  if (reason === 'spread-arguments' && value.arguments !== undefined)
    invalid(
      'EN1000',
      '$.placementOrigin.arguments',
      'spread arguments cannot have individual source spans.',
    );
  if (
    (reason === 'method-extraction' || reason === 'dynamic-member') &&
    (value.kind !== 'unavailable' || value.receiver !== undefined || value.arguments !== undefined)
  )
    invalid(
      'EN1000',
      '$.placementOrigin',
      `${reason} origin cannot claim receiver or argument spans.`,
    );
  const source = value.source === undefined ? undefined : sourceSnapshot(value.source);
  const receiver = value.receiver === undefined ? undefined : sourceSnapshot(value.receiver);
  const arguments_ = value.arguments?.map((span) => sourceSnapshot(span));
  if (source !== undefined && source.start === source.end)
    invalid('EN1000', '$.placementOrigin.source', 'source span must be non-empty.');
  if (receiver !== undefined && receiver.start === receiver.end)
    invalid('EN1000', '$.placementOrigin.receiver', 'source span must be non-empty.');
  arguments_?.forEach((span, index) => {
    if (span.start === span.end)
      invalid('EN1000', `$.placementOrigin.arguments[${index}]`, 'source span must be non-empty.');
  });
  return Object.freeze({
    kind: value.kind,
    ...(source === undefined ? {} : { source }),
    ...(receiver === undefined ? {} : { receiver }),
    ...(arguments_ === undefined ? {} : { arguments: Object.freeze(arguments_) }),
    instancePath: pathSnapshot(value.instancePath, 'placementOrigin.instancePath'),
    ...(reason === undefined ? {} : { reason }),
  });
}

function revision(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    invalid('EN1000', '$.creationRevision', 'expected a positive safe integer.');
  }
  return value;
}

function placementSnapshot(value: EntityPlacement): EntityPlacement {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof value.x !== 'number' ||
    !Number.isFinite(value.x) ||
    typeof value.y !== 'number' ||
    !Number.isFinite(value.y)
  ) {
    invalid('EN1000', '$.placement', 'placement must contain finite numeric coordinates.');
  }
  if (
    value.direction !== undefined &&
    (typeof value.direction !== 'number' ||
      !Number.isInteger(value.direction) ||
      value.direction < 0 ||
      value.direction > 15)
  ) {
    invalid('EN1000', '$.placement.direction', 'direction must be an integer from 0 through 15.');
  }
  return Object.freeze({
    x: value.x,
    y: value.y,
    ...(value.direction === undefined ? {} : { direction: value.direction }),
  });
}

function configurationSnapshot(
  value: EntityConfiguration,
  profile: ReturnType<typeof resolveEntityReplayProfile>,
): EntityConfiguration {
  try {
    return canonicalizeEntityConfiguration(value, profile, '$.configuration');
  } catch (error) {
    if (error instanceof EntityConfigurationError) {
      invalid('EN1000', error.path, error.detail);
    }
    throw error;
  }
}

/** Owns one session's Entity identities and never accepts structural impostors. */
export class EntityRegistry {
  readonly #context: TrustedEntityReplayContext;
  readonly #prototypes: EntityPrototypeResolver;
  readonly #ids = new StableIdAllocator('entity');
  readonly #values = new WeakSet<object>();
  readonly #canonicalRecords = new Map<EntityId, EntityPlanRecord>();
  readonly #allRecords: EntityPlanRecord[] = [];

  constructor(context: TrustedEntityReplayContext, prototypes: EntityPrototypeResolver) {
    this.#context = context;
    this.#prototypes = prototypes;
  }

  create(request: EntityConstructionRequest): EntityValue {
    let profile: ReturnType<typeof resolveEntityReplayProfile>;
    try {
      profile = resolveEntityReplayProfile(request.profile, this.#context);
    } catch (error) {
      if (error instanceof EntityReplayContextError && error.code === 'ER1001') {
        const suffix = error.path === '$' ? '' : error.path.slice(1);
        invalid('EN1002', `$.profile${suffix}`, error.message);
      }
      throw error;
    }
    if (
      this.#prototypes.database.schemaVersion !== this.#context.database.schemaVersion ||
      this.#prototypes.database.identity !== this.#context.database.identity
    ) {
      invalid(
        'EN1003',
        '$.prototypes.database',
        'prototype resolver does not match replay context.',
      );
    }
    let prototype: EntityPrototype | undefined;
    try {
      prototype = this.#prototypes.getEntity(profile.ref.prototypeKey);
    } catch (error) {
      invalid(
        'EN1003',
        '$.profile.prototypeKey',
        error instanceof Error ? error.message : 'prototype lookup failed.',
      );
    }
    if (prototype === undefined) {
      invalid(
        'EN1003',
        '$.profile.prototypeKey',
        `prototype ${profile.ref.prototypeKey} is not available in the selected database.`,
      );
    }
    if (profile.prototypeType !== undefined && profile.prototypeType !== prototype.type) {
      invalid(
        'EN1003',
        '$.profile.prototypeType',
        `profile prototype type ${JSON.stringify(profile.prototypeType)} does not match provider prototype type ${JSON.stringify(prototype.type)}.`,
      );
    }

    const source = sourceSnapshot(request.source);
    const instancePath = pathSnapshot(request.instancePath, 'instancePath');
    const expansionStack = pathSnapshot(request.expansionStack ?? [], 'expansionStack');
    const configuration =
      request.configuration === undefined
        ? undefined
        : configurationSnapshot(request.configuration, profile);
    const placement =
      request.placement === undefined ? undefined : placementSnapshot(request.placement);
    const placementOrigin =
      request.placementOrigin === undefined
        ? undefined
        : placementOriginSnapshot(request.placementOrigin);
    const provenance: EntityProvenance = Object.freeze({
      source,
      instancePath,
      expansionStack,
      creationRevision: revision(request.creationRevision),
    });
    const id = this.#ids.allocate() as unknown as EntityId;
    const record: EntityPlanRecord = Object.freeze({
      id,
      profile: profile.ref,
      ...(configuration === undefined ? {} : { configuration }),
      connectorBindings: Object.freeze([]),
      ...(placement === undefined ? {} : { placement }),
      ...(placementOrigin === undefined ? {} : { placementOrigin }),
      provenance,
      ordinal: this.#allRecords.length + 1,
    });
    const value: EntityValue = Object.freeze({
      kind: 'entity',
      id,
      profile: profile.ref,
      ...(configuration === undefined ? {} : { configuration }),
      ...(placement === undefined ? {} : { placement }),
    });
    this.#values.add(value);
    this.#canonicalRecords.set(id, record);
    this.#allRecords.push(record);
    return value;
  }

  isEntity(value: unknown): value is EntityValue {
    return typeof value === 'object' && value !== null && this.#values.has(value);
  }

  alias(value: unknown): EntityValue {
    if (this.isEntity(value)) return value;
    invalid('EN1001', '$', 'value is not an Entity handle from this session.');
  }

  /** Creates a new nominal view for the same physical Entity record. */
  createView(value: unknown): EntityValue {
    const entity = this.alias(value);
    const view: EntityValue = Object.freeze({
      kind: 'entity',
      id: entity.id,
      profile: entity.profile,
      ...(entity.configuration === undefined ? {} : { configuration: entity.configuration }),
      ...(entity.placement === undefined ? {} : { placement: entity.placement }),
    });
    this.#values.add(view);
    return view;
  }

  record(value: unknown): EntityPlanRecord {
    const entity = this.alias(value);
    return this.#canonicalRecords.get(entity.id)!;
  }

  records(): readonly EntityPlanRecord[] {
    return Object.freeze([...this.#allRecords]);
  }

  snapshot(): EntityRegistrySnapshot {
    return { nextId: this.#ids.checkpoint(), recordCount: this.#allRecords.length };
  }

  restore(snapshot: EntityRegistrySnapshot): void {
    if (
      !Number.isSafeInteger(snapshot.recordCount) ||
      snapshot.recordCount < 0 ||
      snapshot.recordCount > this.#allRecords.length
    ) {
      throw new RangeError('Invalid Entity registry record checkpoint.');
    }
    for (const record of this.#allRecords.slice(snapshot.recordCount)) {
      this.#canonicalRecords.delete(record.id);
    }
    this.#allRecords.length = snapshot.recordCount;
    this.#ids.restore(snapshot.nextId);
  }

  /** Replaces compiler-owned endpoint bindings without changing physical identity. */
  replaceConnectorBindings(value: unknown, bindings: readonly EntityPlanConnectorBinding[]): void {
    const entity = this.alias(value);
    const current = this.record(entity);
    const endpointKeys = bindings.map(
      ({ endpoint }) => `${endpoint.connector}/${endpoint.lane}/${endpoint.color}`,
    );
    if (new Set(endpointKeys).size !== endpointKeys.length) {
      invalid('EN1000', '$.connectorBindings', 'an Entity endpoint cannot be bound twice.');
    }
    for (const [index, binding] of bindings.entries()) {
      if (!Number.isSafeInteger(binding.generation) || binding.generation < 0) {
        invalid(
          'EN1000',
          `$.connectorBindings[${index}].generation`,
          'expected a non-negative safe integer.',
        );
      }
    }
    const updated = Object.freeze({
      ...current,
      connectorBindings: Object.freeze([...bindings]),
    });
    this.#canonicalRecords.set(entity.id, updated);
    this.#allRecords[current.ordinal - 1] = updated;
  }

  /** Replaces unresolved automatic attachments without assigning a physical lane. */
  replaceSharedConnectorAttachments(
    value: unknown,
    attachments: readonly EntityPlanSharedConnectorAttachment[],
  ): void {
    const entity = this.alias(value);
    const current = this.record(entity);
    const roleKeys = attachments.map(
      ({ connector, network, direction }) => `${connector}/${network}/${direction}`,
    );
    if (new Set(roleKeys).size !== roleKeys.length) {
      invalid(
        'EN1000',
        '$.sharedConnectorAttachments',
        'an Entity Network role cannot be attached twice.',
      );
    }
    for (const [index, attachment] of attachments.entries()) {
      if (!Number.isSafeInteger(attachment.generation) || attachment.generation < 0) {
        invalid(
          'EN1000',
          `$.sharedConnectorAttachments[${index}].generation`,
          'expected a non-negative safe integer.',
        );
      }
    }
    const { sharedConnectorAttachments: _previous, ...base } = current;
    const updated = Object.freeze({
      ...base,
      ...(attachments.length === 0
        ? {}
        : { sharedConnectorAttachments: Object.freeze([...attachments]) }),
    });
    this.#canonicalRecords.set(entity.id, updated);
    this.#allRecords[current.ordinal - 1] = updated;
  }

  /** Replaces placement without changing any other part of the physical Entity record. */
  replacePlacement(
    value: unknown,
    placement: EntityPlacement,
    placementOrigin?: PlacementOrigin,
  ): void {
    const entity = this.alias(value);
    const updatedPlacement = placementSnapshot(placement);
    const current = this.record(entity);
    const { placementOrigin: _previousOrigin, ...base } = current;
    const updated = Object.freeze({
      ...base,
      placement: updatedPlacement,
      ...(placementOrigin === undefined
        ? {}
        : { placementOrigin: placementOriginSnapshot(placementOrigin) }),
    });
    this.#canonicalRecords.set(entity.id, updated);
    this.#allRecords[current.ordinal - 1] = updated;
  }
}
