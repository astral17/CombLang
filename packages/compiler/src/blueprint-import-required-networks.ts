import type { NetworkId } from '@comblang/shared';

import type {
  CanonicalBlueprintImportEntity,
  CanonicalBlueprintImportNetwork,
} from './blueprint-import-canonical-families.js';
import { producerInputNetworkIdsFromConfiguration } from './producer-network-reference-config.js';

export function blueprintSourceInputNetworks(
  entity: CanonicalBlueprintImportEntity,
  visit: () => void,
): readonly NetworkId[] {
  switch (entity.family) {
    case 'arithmetic':
      return [
        ...producerInputNetworkIdsFromConfiguration(
          { kind: 'arithmetic', config: entity.configuration },
          visit,
        ),
      ];
    case 'decider':
      return [
        ...producerInputNetworkIdsFromConfiguration(
          { kind: 'decider', config: entity.configuration },
          visit,
        ),
      ];
    case 'selector':
      return [
        ...producerInputNetworkIdsFromConfiguration(
          { kind: 'selector', config: entity.configuration },
          visit,
        ),
      ];
    case 'decider-asset':
      return [entity.inputNetworks.red, entity.inputNetworks.green];
    case 'ordinary':
      return entity.endpoints.map(({ network }) => network);
    case 'constant':
      return [];
  }
}

/** Networks needed to express semantic inputs or physically used output destinations. */
export function requiredBlueprintSourceNetworks(
  entities: readonly CanonicalBlueprintImportEntity[],
  networks: readonly CanonicalBlueprintImportNetwork[],
  visit: () => void = () => {},
): readonly CanonicalBlueprintImportNetwork[] {
  const required = new Set<NetworkId>();
  for (const entity of entities) {
    visit();
    for (const network of blueprintSourceInputNetworks(entity, visit)) {
      visit();
      required.add(network);
    }
    if (entity.family === 'ordinary') continue;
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
