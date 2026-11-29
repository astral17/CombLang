import type { NetworkId } from '@comblang/shared';

import type {
  CanonicalBlueprintImportEntity,
  CanonicalBlueprintImportNetwork,
} from './blueprint-import-canonical-families.js';
import { producerInputNetworkIdsFromConfiguration } from './producer-network-reference-config.js';

/** Networks needed to express semantic inputs or physically used output destinations. */
export function requiredBlueprintSourceNetworks(
  entities: readonly CanonicalBlueprintImportEntity[],
  networks: readonly CanonicalBlueprintImportNetwork[],
  visit: () => void = () => {},
): readonly CanonicalBlueprintImportNetwork[] {
  const required = new Set<NetworkId>();
  for (const entity of entities) {
    visit();
    if (entity.family === 'ordinary') {
      for (const endpoint of entity.endpoints) {
        visit();
        required.add(endpoint.network);
      }
      continue;
    }
    const inputNetworks =
      entity.family === 'arithmetic'
        ? producerInputNetworkIdsFromConfiguration(
            { kind: 'arithmetic', config: entity.configuration },
            visit,
          )
        : entity.family === 'decider'
          ? producerInputNetworkIdsFromConfiguration(
              { kind: 'decider', config: entity.configuration },
              visit,
            )
          : entity.family === 'decider-asset'
            ? [entity.inputNetworks.red, entity.inputNetworks.green]
            : entity.family === 'selector'
              ? producerInputNetworkIdsFromConfiguration(
                  { kind: 'selector', config: entity.configuration },
                  visit,
                )
              : [];
    for (const network of inputNetworks) {
      required.add(network);
    }
    if (entity.outputNetworks.red !== undefined) required.add(entity.outputNetworks.red);
    if (entity.outputNetworks.green !== undefined) required.add(entity.outputNetworks.green);
  }
  const result: CanonicalBlueprintImportNetwork[] = [];
  for (const network of networks) {
    visit();
    if (required.has(network.network)) result.push(network);
  }
  return Object.freeze(result);
}
