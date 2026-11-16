import {
  aggregateBuses,
  readsGreen,
  readsRed,
  type CircuitNetworkSelection,
  SparseBus,
} from '@comblang/factorio';

import type { CircuitInput } from './circuit-input.js';

export type CircuitInputSelectionResolver = (selection?: CircuitNetworkSelection) => SparseBus;

/** Lazily caches only the four color masks for one evaluator invocation. */
export function createCircuitInputSelectionResolver(
  input: CircuitInput,
): CircuitInputSelectionResolver {
  const selectedByMask = new Map<number, SparseBus>();
  return (selection) => {
    const readsRedInput = readsRed(selection);
    const readsGreenInput = readsGreen(selection);
    const mask = Number(readsRedInput) | (Number(readsGreenInput) << 1);
    const cached = selectedByMask.get(mask);
    if (cached !== undefined) return cached;

    const selected: SparseBus[] = [];
    if (readsRedInput) selected.push(input.red);
    if (readsGreenInput) selected.push(input.green);
    const aggregate = aggregateBuses(selected);
    selectedByMask.set(mask, aggregate);
    return aggregate;
  };
}
