import type { NetworkId } from '@comblang/shared';
import { TraceReader, type BusValue, type TraceTarget } from '@comblang/simulator';

export interface SelectedTestTraceValue {
  readonly runRevision: number;
  readonly caseIndex: number;
  readonly target: TraceTarget;
  readonly tick: number;
}

/** Finds a Network only when that exact Network identity was recorded in the trace. */
export function findRecordedNetworkTarget(
  reader: TraceReader,
  networkId: NetworkId,
): Extract<TraceTarget, { readonly kind: 'network' }> | undefined {
  return reader.targets.find(
    (target): target is Extract<TraceTarget, { readonly kind: 'network' }> =>
      target.kind === 'network' && target.networkId === networkId,
  );
}

export type SelectedTestTraceInspection =
  | {
      readonly kind: 'network';
      readonly targetId: string;
      readonly networkId: NetworkId;
      readonly tick: number;
      readonly value: BusValue;
    }
  | {
      readonly kind: 'not-network';
      readonly targetId: string;
      readonly targetKind: Exclude<TraceTarget['kind'], 'network'>;
      readonly tick: number;
    }
  | {
      readonly kind: 'unavailable';
      readonly reason:
        | 'invalid-selection'
        | 'stale-run'
        | 'stale-case'
        | 'target-missing'
        | 'target-mismatch'
        | 'tick-out-of-range';
    };

function sameTargetIdentity(selected: TraceTarget, recorded: TraceTarget): boolean {
  if (selected.id !== recorded.id || selected.kind !== recorded.kind) return false;
  if (selected.kind === 'network' && recorded.kind === 'network')
    return selected.networkId === recorded.networkId;
  if (selected.kind === 'signal' && recorded.kind === 'signal')
    return (
      selected.networkId === recorded.networkId &&
      selected.signal.type === recorded.signal.type &&
      selected.signal.name === recorded.signal.name &&
      selected.signal.quality === recorded.signal.quality
    );
  if (
    (selected.kind === 'object-input' || selected.kind === 'object-output') &&
    selected.kind === recorded.kind
  ) {
    return (
      selected.objectId === recorded.objectId &&
      selected.adapterId === recorded.adapterId &&
      selected.instanceId === recorded.instanceId &&
      selected.connector === recorded.connector
    );
  }
  return false;
}

/** Resolves only the selected detached trace value; it never consults or re-runs the source. */
export function inspectSelectedTestTraceValue(
  reader: TraceReader,
  selection: SelectedTestTraceValue,
  currentRunRevision: number,
  currentCaseIndex: number,
): SelectedTestTraceInspection {
  if (
    !Number.isSafeInteger(selection.runRevision) ||
    selection.runRevision < 0 ||
    !Number.isSafeInteger(selection.caseIndex) ||
    selection.caseIndex < 0 ||
    !Number.isSafeInteger(selection.tick) ||
    selection.tick < 0
  ) {
    return { kind: 'unavailable', reason: 'invalid-selection' };
  }
  if (selection.runRevision !== currentRunRevision)
    return { kind: 'unavailable', reason: 'stale-run' };
  if (selection.caseIndex !== currentCaseIndex)
    return { kind: 'unavailable', reason: 'stale-case' };
  if (selection.tick > reader.endTick) return { kind: 'unavailable', reason: 'tick-out-of-range' };

  const recorded = reader.targets.find(({ id }) => id === selection.target.id);
  if (recorded === undefined) return { kind: 'unavailable', reason: 'target-missing' };
  if (!sameTargetIdentity(selection.target, recorded))
    return { kind: 'unavailable', reason: 'target-mismatch' };
  if (recorded.kind !== 'network')
    return {
      kind: 'not-network',
      targetId: recorded.id,
      targetKind: recorded.kind,
      tick: selection.tick,
    };
  return {
    kind: 'network',
    targetId: recorded.id,
    networkId: recorded.networkId,
    tick: selection.tick,
    value: reader.read(recorded.id, selection.tick),
  };
}
