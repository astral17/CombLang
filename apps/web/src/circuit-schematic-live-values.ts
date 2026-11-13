import type { NetworkId } from '@comblang/shared';

import type { CircuitTimelineSample, NetworkTimelineSample } from './source-demo.js';

export type SelectedNetworkSample =
  | { readonly state: 'unavailable'; readonly reason: 'tick' | 'network' }
  | { readonly state: 'observed'; readonly network: NetworkTimelineSample };

/** Reads an observed sample by exact tick and NetworkId without zero-filling missing data. */
export function selectedNetworkSampleAt(
  timeline: readonly CircuitTimelineSample[],
  tick: number,
  networkId: NetworkId | string,
): SelectedNetworkSample {
  const sample = timeline.find((candidate) => candidate.tick === tick);
  if (sample === undefined) return { state: 'unavailable', reason: 'tick' };
  const network = sample.networks.find((candidate) => candidate.id === networkId);
  return network === undefined
    ? { state: 'unavailable', reason: 'network' }
    : { state: 'observed', network };
}
