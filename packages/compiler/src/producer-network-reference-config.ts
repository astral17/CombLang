import type { CircuitProducerNode, LogicalDeciderCondition, LogicalNetworkRef } from './ir.js';
import type { NetworkId } from '@comblang/shared';

type ProducerInputNetworkConfiguration =
  | Pick<Extract<CircuitProducerNode, { readonly kind: 'arithmetic' }>, 'kind' | 'config'>
  | Pick<Extract<CircuitProducerNode, { readonly kind: 'decider' }>, 'kind' | 'config'>
  | Pick<Extract<CircuitProducerNode, { readonly kind: 'selector' }>, 'kind' | 'config'>;

type Visit = () => void;

function conditionInputReferences(
  condition: LogicalDeciderCondition,
  result: LogicalNetworkRef[],
  visit: Visit,
): void {
  visit();
  if (condition.kind === 'and' || condition.kind === 'or') {
    for (const child of condition.conditions) conditionInputReferences(child, result, visit);
    return;
  }
  result.push(condition.left);
  if (condition.right.kind !== 'constant') result.push(condition.right);
}

/** Extracts semantic inputs from a typed config without requiring a fabricated producer node. */
export function producerInputNetworkReferencesFromConfiguration(
  producer: ProducerInputNetworkConfiguration,
  visit: Visit = () => {},
): readonly LogicalNetworkRef[] {
  const result: LogicalNetworkRef[] = [];
  if (producer.kind === 'arithmetic') {
    visit();
    if (producer.config.left.kind !== 'constant') result.push(producer.config.left);
    visit();
    if (producer.config.right.kind !== 'constant') result.push(producer.config.right);
  } else if (producer.kind === 'decider') {
    conditionInputReferences(producer.config.condition, result, visit);
    for (const { comparison } of producer.config.orderedConditions ?? []) {
      conditionInputReferences(comparison, result, visit);
    }
    for (const output of producer.config.outputs) {
      visit();
      if (output.input !== undefined) result.push(output.input);
    }
    for (const output of producer.config.elseOutputs ?? []) {
      visit();
      if (output.input !== undefined) result.push(output.input);
    }
  } else {
    visit();
    result.push(producer.config.input);
  }
  return Object.freeze(result);
}

/** Distinct referenced Network IDs in first-reference order. */
export function producerInputNetworkIdsFromConfiguration(
  producer: ProducerInputNetworkConfiguration,
  visit: Visit = () => {},
): readonly NetworkId[] {
  const result = new Set<NetworkId>();
  for (const reference of producerInputNetworkReferencesFromConfiguration(producer, visit)) {
    visit();
    if (reference.refKind === 'single') result.add(reference.network);
    else {
      for (const network of reference.networks) {
        visit();
        result.add(network);
      }
    }
  }
  return Object.freeze([...result]);
}
