import type { SourceSpan } from '@comblang/shared';
import type { EntityValue } from './entity-registry.js';

import { ElaborationExecutionError } from './elaboration-errors.js';
import type {
  NetworkOwnershipState,
  NetworkValue,
  PairSelectedValue,
  PairValue,
  CombinatorValue,
  SelectedValue,
} from './elaboration-values.js';
import { inspectReturnValueGraph } from './return-value-graph.js';

export interface ReturnOwnedValuePolicyContext {
  /** Opaque non-owning handles that must pass through returns without container traversal. */
  isOpaqueReturnValue?(value: unknown): boolean;
  isEntity?(value: unknown): value is EntityValue;
  entityNetworks?(entity: EntityValue): readonly NetworkValue[];
  assertEntityReturnable?(entity: EntityValue): void;
  returnEntity?(entity: EntityValue): EntityValue;
  isCombinator(value: unknown): value is CombinatorValue;
  isNetwork(value: unknown): value is NetworkValue;
  isPair(value: unknown): value is PairValue;
  isPairSelection(value: unknown): value is PairSelectedValue;
  isSelected(value: unknown): value is SelectedValue;
  assertSelectedReturnable?(value: SelectedValue): void;
  assertReturnable(network: NetworkValue): void;
  assertReadable(network: NetworkValue): void;
  ownershipOf(network: NetworkValue): NetworkOwnershipState;
  combinatorNetworks(value: CombinatorValue): readonly NetworkValue[];
  normalizeCombinator(value: CombinatorValue): CombinatorValue;
  isConsumed(network: NetworkValue): boolean;
  isOwnedByReturnFrame(network: NetworkValue): boolean;
  isTransparentAlias?(network: NetworkValue): boolean;
  updateCombinatorNetwork(
    combinator: CombinatorValue,
    original: NetworkValue,
    returned: NetworkValue,
  ): void;
  chargeTransfer(network: NetworkValue): void;
  returnNetwork(network: NetworkValue): NetworkValue;
}

/** Validates and atomically replaces every owned Network in a returned JS value graph. */
export function returnOwnedValue(
  value: unknown,
  source: SourceSpan,
  context: ReturnOwnedValuePolicyContext,
): unknown {
  const opaqueReturnValues = new WeakSet<object>();
  const graph = inspectReturnValueGraph(value, (item) => {
    if (context.isOpaqueReturnValue?.(item) === true) {
      opaqueReturnValues.add(item);
      return true;
    }
    return (
      context.isEntity?.(item) === true ||
      context.isCombinator(item) ||
      context.isNetwork(item) ||
      context.isPair(item) ||
      context.isPairSelection(item) ||
      context.isSelected(item)
    );
  });
  const networks: NetworkValue[] = [];
  const entities: EntityValue[] = [];
  const owners = new Set<NetworkOwnershipState>();
  const returnedEntities = new Set<EntityValue>();
  const combinatorLanes = new Map<NetworkValue, CombinatorValue>();
  const combinatorReplacements = new Map<object, CombinatorValue>();
  const seenCombinators = new Set<object>();
  const addNetwork = (network: NetworkValue, combinator?: CombinatorValue): void => {
    context.assertReadable(network);
    if (context.isTransparentAlias?.(network) === true) return;
    context.assertReturnable(network);
    const owner = context.ownershipOf(network);
    if (owners.has(owner)) {
      throw new ElaborationExecutionError(
        `Cannot return Network ${network.name} more than once; duplicated members are a double move.`,
        source,
        'RT2012',
        [{ message: 'Network declared here.', span: network.declaration }],
      );
    }
    owners.add(owner);
    networks.push(network);
    if (combinator !== undefined) combinatorLanes.set(network, combinator);
  };
  for (const handle of graph.handles) {
    if (opaqueReturnValues.has(handle)) continue;
    if (context.isEntity?.(handle) === true) {
      const entity = handle;
      if (returnedEntities.has(entity)) {
        continue;
      }
      returnedEntities.add(entity);
      context.assertEntityReturnable?.(entity);
      entities.push(entity);
      continue;
    }
    if (context.isPair(handle) || context.isPairSelection(handle)) {
      throw new ElaborationExecutionError(
        'pair(a, b) is a read-only input view and cannot carry ownership across a return.',
        source,
        'RT2020',
        context.isPair(handle)
          ? [{ message: 'The pair view was created here.', span: handle.source }]
          : undefined,
      );
    }
    if (context.isSelected(handle)) {
      if (context.assertSelectedReturnable === undefined) {
        throw new ElaborationExecutionError(
          'A NetworkSignal selection cannot escape its function.',
          source,
          'RT2017',
        );
      }
      context.assertSelectedReturnable(handle);
      continue;
    }
    if (context.isCombinator(handle)) {
      if (seenCombinators.has(handle.identity)) continue;
      seenCombinators.add(handle.identity);
      const normalized = context.normalizeCombinator(handle);
      if (normalized !== handle) combinatorReplacements.set(handle, normalized);
      for (const network of context.combinatorNetworks(handle)) {
        if (!context.isConsumed(network) && context.isOwnedByReturnFrame(network)) {
          addNetwork(network, normalized);
        }
      }
      continue;
    }
    if (context.isNetwork(handle)) addNetwork(handle);
  }

  const returnedEntityNetworks = new Set(
    entities.flatMap((entity) => context.entityNetworks?.(entity) ?? []),
  );
  if (networks.some((network) => returnedEntityNetworks.has(network))) {
    throw new ElaborationExecutionError(
      'Cannot return an Entity together with one of its owned connector facets.',
      source,
      'RT2012',
    );
  }

  // Charge every transfer before the first ownership mutation. A caught budget
  // failure therefore cannot expose a partially moved return container.
  for (const network of networks) context.chargeTransfer(network);
  const replacements = new Map<object, unknown>(combinatorReplacements);
  for (const network of networks) {
    const returned = context.returnNetwork(network);
    const combinator = combinatorLanes.get(network);
    if (combinator === undefined) replacements.set(network, returned);
    else context.updateCombinatorNetwork(combinator, network, returned);
  }
  for (const entity of entities) {
    const returned = context.returnEntity?.(entity) ?? entity;
    if (returned !== entity) replacements.set(entity, returned);
  }
  return graph.replace(replacements);
}
