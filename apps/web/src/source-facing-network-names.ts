import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { NetworkId } from '@comblang/shared';

import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

/** Maps resolved Networks to their best available source alias. */
export function sourceFacingNetworkAliases(
  plan: DirectElaborationPlan,
  execution: SourceCircuitArtifact['execution'],
): ReadonlyMap<NetworkId, string> {
  const aliasesById = new Map<NetworkId, { readonly label: string; readonly rank: number }>();
  for (const declaration of plan.networks ?? []) {
    if (declaration.name.startsWith('$')) continue;
    try {
      const network = execution.network(declaration.name);
      const current = aliasesById.get(network.id);
      if (current === undefined || current.rank < 0)
        aliasesById.set(network.id, { label: declaration.name, rank: 0 });
    } catch {
      // A declaration without a current resolved Network is not a useful display name.
    }
  }
  for (const alias of plan.networkAliases ?? []) {
    if (alias.name.startsWith('$')) continue;
    try {
      const network = execution.network(alias.name);
      const label = [
        ...alias.instancePath.map((part) => part.replace(/^function\s+/, '')),
        alias.name,
      ].join(' / ');
      const rank =
        (alias.instancePath.length > 0 ? 10_000 : 0) -
        alias.instancePath.length * 2 -
        Number(alias.moved);
      const current = aliasesById.get(network.id);
      if (current === undefined || rank > current.rank)
        aliasesById.set(network.id, { label, rank });
    } catch {
      // An alias without a current resolved Network is not a useful display name.
    }
  }
  return new Map([...aliasesById].map(([id, { label }]) => [id, label] as const));
}

/** Supplies readable UI fallbacks without replacing the timeline's stable Network identity. */
export function sourceFacingNetworkNames(
  plan: DirectElaborationPlan,
  execution: SourceCircuitArtifact['execution'],
): ReadonlyMap<NetworkId, string> {
  const aliases = sourceFacingNetworkAliases(plan, execution);
  return new Map(
    execution.circuit.ir.networks.map((network, index) => {
      const alias = aliases.get(network.id);
      const readableName =
        network.name === undefined || network.name.length === 0 || network.name.startsWith('$')
          ? `Network ${index + 1}`
          : network.name;
      return [network.id, alias ?? readableName];
    }),
  );
}
