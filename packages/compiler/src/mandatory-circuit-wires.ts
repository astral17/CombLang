import {
  isNativeCircuitWireConnectorId,
  nativeCircuitWireConnectorColor,
} from '@comblang/factorio';

import type { NetworkId } from '@comblang/shared';

import { producerInputNetworkIds } from './producer-network-references.js';
import type { MandatoryCircuitWireEndpoint } from './entity.js';
import type { NativeCircuitIr } from './ir.js';

export interface MandatoryCircuitWireNetwork {
  readonly network: NetworkId;
  readonly color: 'red' | 'green';
}

/** Returns the resolved logical Networks already attached to one exact physical contact. */
export function mandatoryCircuitWireEndpointNetworks(
  ir: Pick<NativeCircuitIr, 'networks' | 'producers' | 'entities'>,
  endpoint: MandatoryCircuitWireEndpoint,
): readonly MandatoryCircuitWireNetwork[] {
  const nativeId = endpoint.nativeWireConnectorId;
  const target = endpoint.target;
  if (!isNativeCircuitWireConnectorId(nativeId)) return [];
  const color = nativeCircuitWireConnectorColor(nativeId);
  const colors = new Map(ir.networks.map((network) => [network.id, network.color] as const));
  if (target.kind === 'entity') {
    const entity = ir.entities.find(({ id }) => id === target.entityId);
    if (entity === undefined) return [];
    const networks = new Map<NetworkId, 'red' | 'green'>();
    for (const binding of entity.connectorBindings) {
      if (
        binding.network === undefined ||
        binding.nativeWireConnectorId !== nativeId ||
        binding.endpoint.color !== color ||
        colors.get(binding.network) !== color
      ) {
        continue;
      }
      networks.set(binding.network, color);
    }
    return Object.freeze(
      [...networks].map(([network, networkColor]) => ({ network, color: networkColor })),
    );
  }

  const producer = ir.producers.find(({ id }) => id === target.producerId);
  if (producer === undefined) return [];
  if (producer.kind === 'constant' && nativeId > 2) return [];
  const candidates =
    producer.kind === 'constant' || nativeId > 2
      ? producer.destinations
      : producerInputNetworkIds(producer);
  const networks = new Map<NetworkId, 'red' | 'green'>();
  for (const network of candidates) {
    if (colors.get(network) === color) networks.set(network, color);
  }
  return Object.freeze(
    [...networks].map(([network, networkColor]) => ({ network, color: networkColor })),
  );
}

export function mandatoryCircuitWireEndpointKey(endpoint: MandatoryCircuitWireEndpoint): string {
  const target = endpoint.target;
  const targetKey =
    target.kind === 'entity' ? `entity:${target.entityId}` : `producer:${target.producerId}`;
  return JSON.stringify([targetKey, endpoint.nativeWireConnectorId]);
}
