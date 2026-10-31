import {
  nativeCircuitWireConnectorIdMatchesColor,
  isNativeCopperWireConnectorId,
  type NativeCopperWireConnectorId,
  type NativeCircuitWireConnectorId,
} from '@comblang/factorio';
import type {
  EntityCopperWire,
  EntityPlanRecord,
  EntityPlanSharedConnectorAttachment,
  EntityPhysicalRecord,
} from '@comblang/compiler/entity';
import type { NetworkId } from '@comblang/shared';
import {
  EntityConfigurationError,
  resolveEntityPhysicalConfiguration,
} from '@comblang/compiler/entity-configuration';
import {
  resolveEntityReplayProfile,
  type TrustedEntityReplayContext,
} from '@comblang/compiler/entity-replay-context';
import type { SourceSpan } from '@comblang/shared';
import { RuntimeDiagnosticError, type NetworkHandle } from './elaboration.js';

function fail(message: string, span: SourceSpan): never {
  throw new RuntimeDiagnosticError({ code: 'RT3010', severity: 'error', message, span });
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

interface PreparedEntityRecord {
  readonly record: EntityPlanRecord;
  readonly prototypeName: string;
  readonly copperWireConnectorIds?: readonly NativeCopperWireConnectorId[];
  readonly nativeWireConnectorIds: readonly (NativeCircuitWireConnectorId | undefined)[];
  readonly sharedConnectorLanes?: readonly {
    readonly key: import('@comblang/compiler/entity').EntityLaneKey;
    readonly color: 'red' | 'green';
    readonly nativeWireConnectorId: NativeCircuitWireConnectorId;
  }[];
  readonly physicalConfiguration: EntityPhysicalRecord['configuration'];
}

export interface PreparedEntityRecords {
  readonly records: readonly PreparedEntityRecord[];
  readonly copperWires?: readonly EntityCopperWire[];
}

export interface ResolvedSharedConnectorAttachmentGroup {
  readonly attachment: EntityPlanSharedConnectorAttachment;
  readonly network: NetworkHandle;
}

/** Coalesces logical roles that resolve to the same electrical Network after transfers. */
export function resolvedSharedConnectorAttachmentGroups(
  record: EntityPlanRecord,
  networks: ReadonlyMap<string, NetworkHandle>,
): readonly ResolvedSharedConnectorAttachmentGroup[] {
  const groups = new Map<
    string,
    {
      attachment: EntityPlanSharedConnectorAttachment;
      network: NetworkHandle;
    }
  >();
  for (const attachment of record.sharedConnectorAttachments ?? []) {
    const network = networks.get(attachment.network);
    if (network === undefined) {
      throw new RuntimeDiagnosticError({
        code: 'RT1099',
        severity: 'error',
        message: `Internal Entity Network mapping is missing: ${attachment.network}.`,
        span: attachment.provenance.source,
      });
    }
    const key = JSON.stringify([attachment.connector, network.id, attachment.direction]);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { attachment, network });
      continue;
    }
    if (compareAttachmentProvenance(attachment, group.attachment) < 0) {
      group.attachment = attachment;
    }
  }
  return [...groups.values()].map(({ attachment, network }) => ({
    attachment,
    network,
  }));
}

function compareAttachmentProvenance(
  left: EntityPlanSharedConnectorAttachment,
  right: EntityPlanSharedConnectorAttachment,
): number {
  const ordinal = left.provenance.operationOrdinal - right.provenance.operationOrdinal;
  if (ordinal !== 0) return ordinal;
  const file = left.provenance.source.fileId.localeCompare(right.provenance.source.fileId);
  if (file !== 0) return file;
  return left.provenance.source.start - right.provenance.source.start;
}

/** Prepares all trusted Entity/profile/native metadata before runtime allocation. */
export function prepareEntityRecords(
  records: readonly EntityPlanRecord[],
  context: TrustedEntityReplayContext,
  copperWires?: readonly EntityCopperWire[],
): PreparedEntityRecords {
  const ids = new Set<string>();
  const ordinals = new Set<number>();
  const prepared = records.map((record) => {
    const source = record.provenance.source;
    if (ids.has(record.id) || ordinals.has(record.ordinal))
      fail('Duplicate physical Entity identity or ordinal.', source);
    ids.add(record.id);
    ordinals.add(record.ordinal);

    let profile;
    try {
      profile = resolveEntityReplayProfile(record.profile, context);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Entity profile mismatch.', source);
    }
    const key = profile.ref.prototypeKey;
    if (!/^entity:[^:\s]+$/.test(key))
      fail('Expected canonical entity:<name> prototype key.', source);

    let physicalConfiguration: EntityPhysicalRecord['configuration'];
    if (record.configuration !== undefined) {
      try {
        physicalConfiguration = resolveEntityPhysicalConfiguration(
          record.configuration as import('@comblang/compiler/entity').EntityConfiguration,
          profile,
        );
      } catch (error) {
        if (error instanceof EntityConfigurationError) fail(error.message, source);
        throw error;
      }
    }
    const nativeWireConnectorIds = record.connectorBindings.map((binding) => {
      const endpoint = binding.endpoint;
      const connector = profile.connectors.find(({ key }) => key === endpoint.connector);
      const lane = connector?.lanes.find(({ key }) => key === endpoint.lane);
      if (!lane || lane.color !== endpoint.color) {
        fail('Entity endpoint does not match trusted profile.', binding.provenance.source);
      }
      if (binding.network === undefined) return undefined;
      const native = lane.nativeEndpoint;
      if (
        !native ||
        native.endpoint.connector !== endpoint.connector ||
        native.endpoint.lane !== endpoint.lane ||
        native.endpoint.color !== endpoint.color ||
        !nativeCircuitWireConnectorIdMatchesColor(native.nativeWireConnectorId, endpoint.color)
      ) {
        fail(
          'Bound Entity lane requires a matching trusted native circuit wire endpoint.',
          binding.provenance.source,
        );
      }
      return native.nativeWireConnectorId;
    });
    const sharedConnectorLanes =
      profile.sharedCallConnector === undefined
        ? undefined
        : (() => {
            const connector = profile.connectors.find(
              ({ key }) => key === profile.sharedCallConnector,
            );
            if (
              connector === undefined ||
              connector.direction !== 'bidirectional' ||
              connector.lanes.length !== 2
            ) {
              fail('Shared Entity connector profile is incomplete.', source);
            }
            if (
              (record.sharedConnectorAttachments ?? []).some(
                (attachment) => attachment.connector !== connector.key,
              )
            ) {
              fail(
                'Entity plan attachment is not authorized by its shared connector profile.',
                source,
              );
            }
            return Object.freeze(
              connector.lanes.map((lane) => {
                const native = lane.nativeEndpoint;
                if (
                  native === undefined ||
                  native.endpoint.connector !== connector.key ||
                  native.endpoint.lane !== lane.key ||
                  native.endpoint.color !== lane.color ||
                  !nativeCircuitWireConnectorIdMatchesColor(
                    native.nativeWireConnectorId,
                    lane.color,
                  )
                ) {
                  fail('Shared Entity connector lane requires a matching native endpoint.', source);
                }
                return Object.freeze({
                  key: lane.key,
                  color: lane.color,
                  nativeWireConnectorId: native.nativeWireConnectorId,
                });
              }),
            );
          })();
    if (
      profile.sharedCallConnector === undefined &&
      (record.sharedConnectorAttachments?.length ?? 0) > 0
    ) {
      fail('Entity profile does not authorize shared connector attachments.', source);
    }
    return Object.freeze({
      record,
      prototypeName: key.slice('entity:'.length),
      ...(profile.copperWireConnectorIds === undefined
        ? {}
        : { copperWireConnectorIds: profile.copperWireConnectorIds }),
      nativeWireConnectorIds: Object.freeze(nativeWireConnectorIds),
      ...(sharedConnectorLanes === undefined ? {} : { sharedConnectorLanes }),
      physicalConfiguration,
    });
  });
  const preparedById = new Map(prepared.map((entry) => [entry.record.id, entry]));
  let validatedCopperWires: readonly EntityCopperWire[] | undefined;
  if (copperWires !== undefined) {
    if (copperWires.length === 0) {
      const source = records[0]?.provenance.source;
      if (source !== undefined) fail('Empty copper wire collection must be omitted.', source);
      throw new Error('Empty copper wire collection must be omitted.');
    }
    let previous = '';
    const seen = new Set<string>();
    validatedCopperWires = Object.freeze(
      copperWires.map((wire) => {
        const validateEndpoint = (endpoint: EntityCopperWire['from']) => {
          if (!isNativeCopperWireConnectorId(endpoint.nativeWireConnectorId)) {
            fail('Copper wire has an unsupported endpoint ID.', wire.provenance.source);
          }
          const entity = preparedById.get(endpoint.entityId);
          if (entity === undefined)
            fail('Copper wire references an unknown Entity.', wire.provenance.source);
          if (!entity.copperWireConnectorIds?.includes(endpoint.nativeWireConnectorId)) {
            fail(
              'Trusted Entity profile does not authorize this copper endpoint.',
              wire.provenance.source,
            );
          }
        };
        validateEndpoint(wire.from);
        validateEndpoint(wire.to);
        if (
          wire.from.entityId === wire.to.entityId &&
          wire.from.nativeWireConnectorId === wire.to.nativeWireConnectorId
        ) {
          fail('A copper endpoint cannot be wired to itself.', wire.provenance.source);
        }
        const key = JSON.stringify([
          wire.from.entityId,
          wire.from.nativeWireConnectorId,
          wire.to.entityId,
          wire.to.nativeWireConnectorId,
        ]);
        if (seen.has(key) || (previous !== '' && previous >= key)) {
          fail('Copper wires must be unique and canonically sorted.', wire.provenance.source);
        }
        seen.add(key);
        previous = key;
        return freeze(structuredClone(wire));
      }),
    );
  }
  return Object.freeze({
    records: Object.freeze(prepared),
    ...(validatedCopperWires === undefined ? {} : { copperWires: validatedCopperWires }),
  });
}

/** Substitutes validated plan names after topology execution and freezes physical records. */
export function lowerPreparedEntityRecords(
  prepared: PreparedEntityRecords,
  networks: ReadonlyMap<string, NetworkHandle>,
  colors?: ReadonlyMap<NetworkId, 'red' | 'green'>,
): readonly EntityPhysicalRecord[] {
  return Object.freeze(
    prepared.records.map(
      ({
        record,
        prototypeName,
        copperWireConnectorIds,
        nativeWireConnectorIds,
        sharedConnectorLanes,
        physicalConfiguration,
      }) => {
        const { sharedConnectorAttachments: _pendingAttachments, ...physicalRecord } = record;
        const fixedBindings = record.connectorBindings.map((binding, index) => {
          const { network: name, ...rest } = binding;
          if (name === undefined) return { ...rest };
          const handle = networks.get(name);
          if (!handle) {
            throw new RuntimeDiagnosticError({
              code: 'RT1099',
              severity: 'error',
              message: `Internal Entity Network mapping is missing: ${name}.`,
              span: binding.provenance.source,
            });
          }
          const nativeWireConnectorId = nativeWireConnectorIds[index];
          if (nativeWireConnectorId === undefined) {
            throw new RuntimeDiagnosticError({
              code: 'RT1099',
              severity: 'error',
              message: 'Internal Entity native connector mapping is missing.',
              span: binding.provenance.source,
            });
          }
          return { ...rest, network: handle.id, nativeWireConnectorId };
        });
        const sharedBindings = resolvedSharedConnectorAttachmentGroups(record, networks).map(
          ({ attachment, network: handle }) => {
            const color = colors?.get(handle.id);
            if (color === undefined) {
              fail(
                'Solved Network color is missing for shared Entity attachment.',
                attachment.provenance.source,
              );
            }
            const lane = sharedConnectorLanes?.find((candidate) => candidate.color === color);
            if (lane === undefined) {
              fail(
                'Shared Entity connector has no lane for the solved Network color.',
                attachment.provenance.source,
              );
            }
            return {
              endpoint: {
                connector: attachment.connector,
                lane: lane.key,
                color,
              },
              network: handle.id,
              nativeWireConnectorId: lane.nativeWireConnectorId,
              generation: attachment.generation,
              direction: attachment.direction,
              provenance: attachment.provenance,
            };
          },
        );
        const connectorBindings: EntityPhysicalRecord['connectorBindings'][number][] = [
          ...fixedBindings,
          ...sharedBindings,
        ];
        const sharedBindingSet = new Set(sharedBindings);
        const ownersByEndpoint = new Map<
          string,
          EntityPhysicalRecord['connectorBindings'][number][]
        >();
        for (const binding of connectorBindings) {
          const key = `${binding.endpoint.connector}/${binding.endpoint.lane}/${binding.endpoint.color}`;
          const owners = ownersByEndpoint.get(key) ?? [];
          if (owners.length > 0) {
            const first = owners[0]!;
            if (
              owners.length !== 1 ||
              first.network === undefined ||
              binding.network === undefined ||
              first.network !== binding.network ||
              (first.generation !== binding.generation &&
                !(sharedBindingSet.has(first) && sharedBindingSet.has(binding))) ||
              first.direction === binding.direction
            ) {
              fail(
                'Entity connector endpoint has conflicting or duplicate owners.',
                binding.provenance.source,
              );
            }
          }
          owners.push(binding);
          ownersByEndpoint.set(key, owners);
        }
        // Detach nested transport data before freezing so callers retain ownership of their input.
        return freeze(
          structuredClone({
            ...physicalRecord,
            ...(physicalConfiguration === undefined
              ? {}
              : { configuration: physicalConfiguration }),
            prototypeName,
            ...(copperWireConnectorIds === undefined ? {} : { copperWireConnectorIds }),
            connectorBindings,
          }),
        ) as EntityPhysicalRecord;
      },
    ),
  );
}

/** Resolves validated plan declarations after topology transfers, preserving physical Entity identity. */
export function lowerEntityRecords(
  records: readonly EntityPlanRecord[],
  context: TrustedEntityReplayContext,
  resolveNetwork: (name: string) => NetworkHandle | undefined,
  colors?: ReadonlyMap<NetworkId, 'red' | 'green'>,
): readonly EntityPhysicalRecord[] {
  const prepared = prepareEntityRecords(records, context);
  const networks = new Map<string, NetworkHandle>();
  for (const { record } of prepared.records) {
    for (const binding of record.connectorBindings) {
      if (binding.network === undefined || networks.has(binding.network)) continue;
      const handle = resolveNetwork(binding.network);
      if (!handle)
        fail(`Unknown Entity Network declaration: ${binding.network}.`, binding.provenance.source);
      networks.set(binding.network, handle);
    }
    for (const attachment of record.sharedConnectorAttachments ?? []) {
      if (networks.has(attachment.network)) continue;
      const handle = resolveNetwork(attachment.network);
      if (!handle)
        fail(
          `Unknown Entity Network declaration: ${attachment.network}.`,
          attachment.provenance.source,
        );
      networks.set(attachment.network, handle);
    }
  }
  return lowerPreparedEntityRecords(prepared, networks, colors);
}
