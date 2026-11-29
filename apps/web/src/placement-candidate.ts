import type { EntityPlacement, NativeCircuitIr, PlacementOrigin } from '@comblang/compiler/ir';
import type {
  BlueprintPlacementAdvisory,
  BlueprintPresentationOwner,
} from '@comblang/compiler/blueprint-json';
import type { SourceSpan } from '@comblang/shared';

import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import type { PlacementEditProposal } from './placement-edit.js';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

export interface PlacementCandidate {
  readonly artifact: SourceCircuitArtifact;
  readonly identity: CircuitSchematicIdentity;
  readonly selectedNodeId: string;
  readonly warnings: readonly BlueprintPlacementAdvisory[];
  readonly requiresWarningAcceptance: boolean;
  readonly warningSummary: string;
}

export type PlacementCandidateResult =
  | { readonly ok: true; readonly candidate: PlacementCandidate }
  | { readonly ok: false; readonly reason: string };

interface PlacementInstanceRecord {
  readonly nodeId: string;
  readonly kind: 'entity' | 'producer';
  readonly source?: SourceSpan;
  readonly instancePath: readonly string[];
  readonly placement?: EntityPlacement;
  readonly placementOrigin?: PlacementOrigin;
}

function placementRecords(artifact: SourceCircuitArtifact): readonly PlacementInstanceRecord[] {
  const ir = artifact.execution.circuit.ir;
  return [
    ...ir.entities.map((entity): PlacementInstanceRecord => ({
      nodeId: `entity:${entity.id}`,
      kind: 'entity',
      ...(entity.provenance.source === undefined ? {} : { source: entity.provenance.source }),
      instancePath: entity.provenance.instancePath,
      ...(entity.placement === undefined ? {} : { placement: entity.placement }),
      ...(entity.placementOrigin === undefined ? {} : { placementOrigin: entity.placementOrigin }),
    })),
    ...ir.producers
      .filter((producer) => producer.entityId === undefined)
      .map((producer): PlacementInstanceRecord => ({
        nodeId: `producer:${producer.id}`,
        kind: 'producer',
        ...(producer.provenance.source === undefined ? {} : { source: producer.provenance.source }),
        instancePath: producer.provenance.instancePath,
        ...(producer.placement === undefined ? {} : { placement: producer.placement }),
        ...(producer.placementOrigin === undefined
          ? {}
          : { placementOrigin: producer.placementOrigin }),
      })),
  ];
}

function samePath(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}

function spanKey(source: SourceSpan): string {
  return `${source.fileId}:${source.start}:${source.end}`;
}

function recordKey(
  kind: PlacementInstanceRecord['kind'],
  source: SourceSpan,
  instancePath: readonly string[],
): string {
  return JSON.stringify([kind, spanKey(source), instancePath]);
}

function indexPlacementRecords(
  records: readonly PlacementInstanceRecord[],
): ReadonlyMap<string, readonly PlacementInstanceRecord[]> {
  const mutable = new Map<string, PlacementInstanceRecord[]>();
  for (const record of records) {
    if (record.source === undefined) continue;
    const key = recordKey(record.kind, record.source, record.instancePath);
    const matches = mutable.get(key) ?? [];
    matches.push(record);
    mutable.set(key, matches);
  }
  return mutable;
}

function remapOffset(offset: number, proposal: PlacementEditProposal): number | undefined {
  let delta = 0;
  for (const edit of [...proposal.edits].sort((left, right) => left.from - right.from)) {
    if (offset < edit.from) break;
    if (offset === edit.from) return offset + delta;
    if (offset < edit.to) return undefined;
    delta += edit.insert.length - (edit.to - edit.from);
  }
  return offset + delta;
}

export function remapPlacementSourceSpan(
  source: SourceSpan | undefined,
  proposal: PlacementEditProposal,
): SourceSpan | undefined {
  if (source === undefined || source.fileId !== proposal.context.sourceFileId) return undefined;
  const start = remapOffset(source.start, proposal);
  const end = remapOffset(source.end, proposal);
  return start === undefined || end === undefined
    ? undefined
    : { fileId: source.fileId, start, end };
}

function sameSpan(left: SourceSpan | undefined, right: SourceSpan | undefined): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.fileId === right.fileId &&
    left.start === right.start &&
    left.end === right.end
  );
}

function matchCandidateRecord(
  current: PlacementInstanceRecord,
  candidateRecordIndex: ReadonlyMap<string, readonly PlacementInstanceRecord[]>,
  proposal: PlacementEditProposal,
): PlacementInstanceRecord | undefined {
  const expectedSource = remapRecordSource(current, proposal);
  if (expectedSource === undefined) return undefined;
  const matches = candidateRecordIndex.get(
    recordKey(current.kind, expectedSource, current.instancePath),
  );
  return matches?.length === 1 ? matches[0] : undefined;
}

function remapRecordSource(
  record: PlacementInstanceRecord,
  proposal: PlacementEditProposal,
): SourceSpan | undefined {
  if (
    proposal.operation === 'insert-at' &&
    sameSpan(record.source, proposal.context.sourceOrigin)
  ) {
    const edit = proposal.edits.find(
      (candidate) => candidate.from === record.source?.start && candidate.to === record.source?.end,
    );
    if (edit === undefined) return undefined;
    const start = edit.from + 1;
    return {
      fileId: record.source!.fileId,
      start,
      end: start + edit.expected.length,
    };
  }
  if (record.source !== undefined && record.source.fileId !== proposal.context.sourceFileId)
    return record.source;
  return remapPlacementSourceSpan(record.source, proposal);
}

function sameAuthoredDirection(
  left: EntityPlacement | undefined,
  right: EntityPlacement | undefined,
): boolean {
  return Object.is(left?.direction, right?.direction);
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value === null || typeof value !== 'object') return value;
  const normalized: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort())
    normalized[key] = stableValue((value as Record<string, unknown>)[key]);
  return normalized;
}

function topologyValue(ir: NativeCircuitIr): unknown {
  return {
    format: ir.format,
    ...(ir.context === undefined ? {} : { context: ir.context }),
    networks: ir.networks.map(({ provenance: _provenance, ...network }) => network),
    producers: ir.producers.map(
      ({
        placement: _placement,
        placementOrigin: _placementOrigin,
        provenance: _provenance,
        ...producer
      }) => producer,
    ),
    entities: ir.entities.map(
      ({
        placement: _placement,
        placementOrigin: _placementOrigin,
        provenance: _provenance,
        connectorBindings,
        ...entity
      }) => ({
        ...entity,
        connectorBindings: connectorBindings.map(({ provenance: _source, ...binding }) => binding),
      }),
    ),
    ...(ir.copperWires === undefined
      ? {}
      : { copperWires: ir.copperWires.map(({ provenance: _provenance, ...wire }) => wire) }),
    ...(ir.mandatoryCircuitWires === undefined
      ? {}
      : {
          mandatoryCircuitWires: ir.mandatoryCircuitWires.map(
            ({ provenance: _provenance, ...wire }) => wire,
          ),
        }),
  };
}

function sameTopology(current: SourceCircuitArtifact, candidate: SourceCircuitArtifact): boolean {
  return (
    JSON.stringify(stableValue(topologyValue(current.execution.circuit.ir))) ===
    JSON.stringify(stableValue(topologyValue(candidate.execution.circuit.ir)))
  );
}

function warningsForTarget(
  advisories: readonly BlueprintPlacementAdvisory[] | undefined,
  entityNumber: number,
): readonly BlueprintPlacementAdvisory[] {
  return (advisories ?? []).filter((advisory) => advisory.entityNumbers?.includes(entityNumber));
}

function ownerNodeId(owner: BlueprintPresentationOwner): string | undefined {
  if (owner.kind === 'entity') return `entity:${owner.entityId}`;
  if (owner.kind === 'producer') return `producer:${owner.producerId}`;
  return undefined;
}

function primaryOwnerNodeId(owners: readonly BlueprintPresentationOwner[]): string | undefined {
  const entity = owners.find((owner) => owner.kind === 'entity');
  if (entity?.kind === 'entity') return ownerNodeId(entity);
  const producer = owners.find((owner) => owner.kind === 'producer');
  return producer === undefined ? undefined : ownerNodeId(producer);
}

interface ProjectedPlacement {
  readonly entityNumber: number;
  readonly x: number;
  readonly y: number;
  readonly direction: number;
}

function projectedPlacement(
  artifact: SourceCircuitArtifact,
  nodeId: string,
): ProjectedPlacement | undefined {
  const rows = artifact.blueprintProjection.presentation.entities.filter((row) =>
    row.owners.some((owner) => ownerNodeId(owner) === nodeId),
  );
  if (rows.length !== 1) return undefined;
  const row = rows[0];
  if (row === undefined) return undefined;
  const entities = artifact.blueprintProjection.blueprint.blueprint.entities.filter(
    (entity) => entity.entity_number === row.entityNumber,
  );
  if (entities.length !== 1) return undefined;
  const entity = entities[0];
  if (entity === undefined || entity.position === null || typeof entity.position !== 'object')
    return undefined;
  const position = entity.position as { readonly x?: unknown; readonly y?: unknown };
  if (
    typeof position.x !== 'number' ||
    !Number.isFinite(position.x) ||
    typeof position.y !== 'number' ||
    !Number.isFinite(position.y)
  )
    return undefined;
  return {
    entityNumber: row.entityNumber,
    x: position.x,
    y: position.y,
    direction:
      typeof entity.direction === 'number' && Number.isFinite(entity.direction)
        ? entity.direction
        : 0,
  };
}

function warningPairKey(
  advisory: BlueprintPlacementAdvisory,
  artifact: SourceCircuitArtifact,
): string {
  const affected = (advisory.entityNumbers ?? [])
    .map((entityNumber) => {
      const row = artifact.blueprintProjection.presentation.entities.find(
        (entity) => entity.entityNumber === entityNumber,
      );
      const owner = row === undefined ? undefined : primaryOwnerNodeId(row.owners);
      return owner ?? `entity#${entityNumber}`;
    })
    .sort();
  return `${advisory.code}:${affected.join('|')}`;
}

function remappableOriginSpan(
  span: SourceSpan,
  proposal: PlacementEditProposal,
): { readonly comparable: true; readonly value: SourceSpan } | { readonly comparable: false } {
  if (span.fileId !== proposal.context.sourceFileId) return { comparable: true, value: span };
  const value = remapPlacementSourceSpan(span, proposal);
  return value === undefined ? { comparable: false } : { comparable: true, value };
}

function preservesPlacementOrigin(
  current: PlacementOrigin | undefined,
  candidate: PlacementOrigin | undefined,
  proposal: PlacementEditProposal,
): boolean {
  if (current === undefined) return true;
  if (
    candidate === undefined ||
    current.kind !== candidate.kind ||
    current.reason !== candidate.reason ||
    !samePath(current.instancePath, candidate.instancePath)
  )
    return false;

  for (const key of ['source', 'receiver'] as const) {
    const original = current[key];
    if (original === undefined) continue;
    const expected = remappableOriginSpan(original, proposal);
    if (expected.comparable && !sameSpan(expected.value, candidate[key])) return false;
  }

  const originalArguments = current.arguments;
  if (originalArguments !== undefined)
    for (const [index, original] of originalArguments.entries()) {
      const expected = remappableOriginSpan(original, proposal);
      if (expected.comparable && !sameSpan(expected.value, candidate.arguments?.[index]))
        return false;
    }
  return true;
}

export function verifyPlacementCandidate(
  currentArtifact: SourceCircuitArtifact,
  candidateArtifact: SourceCircuitArtifact,
  proposal: PlacementEditProposal,
  candidateIdentity: CircuitSchematicIdentity,
): PlacementCandidateResult {
  const selectedNodeId = proposal.context.selectedNodeId;
  if (selectedNodeId === undefined)
    return { ok: false, reason: 'The selected physical object is no longer identified.' };
  const currentRecords = placementRecords(currentArtifact);
  const currentRecord = currentRecords.find((record) => record.nodeId === selectedNodeId);
  if (currentRecord === undefined)
    return { ok: false, reason: 'The selected source object is absent from the accepted build.' };
  const candidateRecords = placementRecords(candidateArtifact);
  const candidateRecordIndex = indexPlacementRecords(candidateRecords);
  const candidateRecord = matchCandidateRecord(currentRecord, candidateRecordIndex, proposal);
  if (candidateRecord === undefined)
    return {
      ok: false,
      reason:
        'Candidate compilation did not produce one object with matching source provenance and instance context.',
    };
  if (
    candidateRecord.placement === undefined ||
    !Object.is(candidateRecord.placement.x, proposal.values.requested.x) ||
    !Object.is(candidateRecord.placement.y, proposal.values.requested.y)
  )
    return {
      ok: false,
      reason: 'The selected candidate did not receive the requested native coordinates.',
    };
  if (!sameAuthoredDirection(currentRecord.placement, candidateRecord.placement))
    return { ok: false, reason: 'The candidate changed the selected object direction.' };
  if (proposal.operation === 'insert-at') {
    const edit = proposal.edits[0];
    const expectedPlacementSource =
      edit === undefined
        ? undefined
        : {
            fileId: proposal.context.sourceFileId,
            start: edit.from,
            end: edit.from + edit.insert.length,
          };
    if (
      candidateRecord.placementOrigin?.kind !== 'direct' ||
      !sameSpan(candidateRecord.placementOrigin.source, expectedPlacementSource)
    )
      return {
        ok: false,
        reason: 'The candidate placement is not attached to the edited creation expression.',
      };
  }

  const currentNode = projectedPlacement(currentArtifact, currentRecord.nodeId);
  const candidateNode = projectedPlacement(candidateArtifact, candidateRecord.nodeId);
  if (currentNode === undefined || candidateNode === undefined)
    return {
      ok: false,
      reason: 'The selected source object has no physical blueprint projection.',
    };
  if (
    !Object.is(candidateNode.x, proposal.values.requested.x) ||
    !Object.is(candidateNode.y, proposal.values.requested.y)
  )
    return {
      ok: false,
      reason: 'The exported candidate position does not match the requested coordinates.',
    };
  if (candidateNode.direction !== currentNode.direction)
    return { ok: false, reason: 'The candidate changed the selected object direction.' };

  const matchedCandidateRecords = new Set<PlacementInstanceRecord>([candidateRecord]);
  for (const authored of currentRecords) {
    if (authored.nodeId === currentRecord.nodeId) continue;
    const matched = matchCandidateRecord(authored, candidateRecordIndex, proposal);
    if (matched === undefined) {
      if (authored.placement !== undefined)
        return { ok: false, reason: 'The candidate changed or lost another authored placement.' };
      continue;
    }
    matchedCandidateRecords.add(matched);
    if (authored.placement === undefined) {
      if (matched.placement !== undefined)
        return { ok: false, reason: 'The candidate added another authored placement.' };
      continue;
    }
    if (
      matched.placement === undefined ||
      !sameAuthoredDirection(authored.placement, matched.placement) ||
      !Object.is(authored.placement.x, matched.placement.x) ||
      !Object.is(authored.placement.y, matched.placement.y)
    )
      return { ok: false, reason: 'The candidate changed or lost another authored placement.' };
    if (!preservesPlacementOrigin(authored.placementOrigin, matched.placementOrigin, proposal))
      return { ok: false, reason: 'The candidate changed another placement origin.' };
  }

  if (
    candidateRecords.some(
      (record) =>
        record !== candidateRecord &&
        record.placement !== undefined &&
        !matchedCandidateRecords.has(record),
    )
  )
    return { ok: false, reason: 'The candidate added an unverified authored placement.' };

  if (!sameTopology(currentArtifact, candidateArtifact))
    return { ok: false, reason: 'The candidate changed circuit topology or object configuration.' };

  const currentWarnings = warningsForTarget(
    currentArtifact.blueprintProjection.placementAdvisories,
    currentNode.entityNumber,
  );
  const currentWarningKeys = new Set(
    currentWarnings.map((warning) => warningPairKey(warning, currentArtifact)),
  );
  const candidateWarnings = warningsForTarget(
    candidateArtifact.blueprintProjection.placementAdvisories,
    candidateNode.entityNumber,
  ).filter(
    (candidateWarning) =>
      !currentWarningKeys.has(warningPairKey(candidateWarning, candidateArtifact)),
  );
  return {
    ok: true,
    candidate: {
      artifact: candidateArtifact,
      identity: { ...candidateIdentity },
      selectedNodeId: candidateRecord.nodeId,
      warnings: candidateWarnings,
      requiresWarningAcceptance: candidateWarnings.length > 0,
      warningSummary: candidateWarnings
        .map(({ code, message }) => `${code}: ${message}`)
        .join('\n'),
    },
  };
}
