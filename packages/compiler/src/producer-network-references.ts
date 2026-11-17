import type { NetworkId } from '@comblang/shared';

import type { CircuitProducerNode } from './ir.js';
import {
  producerInputNetworkIdsFromConfiguration,
  producerInputNetworkReferencesFromConfiguration,
} from './producer-network-reference-config.js';

/**
 * Returns every semantic input reference in descriptor order. Repeated output rows remain
 * repeated so configuration consumers can preserve physical row multiplicity.
 */
export function producerInputNetworkReferences(
  producer: CircuitProducerNode,
): readonly import('./ir.js').LogicalNetworkRef[] {
  if (producer.kind === 'constant') return Object.freeze([]);
  return producerInputNetworkReferencesFromConfiguration(producer);
}

/** Distinct physical Network IDs in first-reference order for topology consumers. */
export function producerInputNetworkIds(producer: CircuitProducerNode): readonly NetworkId[] {
  if (producer.kind === 'constant') return Object.freeze([]);
  return producerInputNetworkIdsFromConfiguration(producer);
}
