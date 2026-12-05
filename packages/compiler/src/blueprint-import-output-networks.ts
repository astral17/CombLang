import type { NetworkId } from '@comblang/shared';

import type {
  CanonicalBlueprintImportEntity,
  CanonicalBlueprintImportNetwork,
} from './blueprint-import-canonical-families.js';
import { blueprintSourceInputNetworks } from './blueprint-import-required-networks.js';
import { finishingOrder, stronglyConnectedComponents } from './strongly-connected-components.js';

type WireColor = 'red' | 'green';

interface OutputNetwork {
  readonly network: NetworkId;
  readonly color: WireColor;
}

export function planBlueprintOutputNetworks(
  entities: readonly CanonicalBlueprintImportEntity[],
  networks: readonly CanonicalBlueprintImportNetwork[],
  visit: () => void,
): {
  readonly order: readonly number[];
  readonly outputs: ReadonlyMap<number, readonly OutputNetwork[]>;
} {
  // Keep the graph bipartite, so a shared bus with many writers and readers
  // costs one edge per terminal instead of one edge per writer/reader pair.
  const graph = Array.from({ length: entities.length + networks.length }, () => [] as number[]);
  const networkIndex = new Map(
    networks.map(({ network }, index) => [network, entities.length + index]),
  );
  const writers = new Map<NetworkId, number>();
  const ambiguous = new Set<NetworkId>();
  const readers = new Set<NetworkId>();
  const inputs = entities.map((entity, index) => {
    visit();
    const reads = blueprintSourceInputNetworks(entity, visit);
    for (const network of reads) readers.add(network);
    const physicalReads =
      'inputNetworks' in entity ? [entity.inputNetworks.red, entity.inputNetworks.green] : reads;
    for (const network of new Set([...reads, ...physicalReads])) {
      graph[networkIndex.get(network)!]!.push(index);
    }
    if (entity.family === 'ordinary') {
      for (const network of reads) {
        ambiguous.add(network);
        graph[index]!.push(networkIndex.get(network)!);
      }
    } else {
      for (const network of [entity.outputNetworks.red, entity.outputNetworks.green]) {
        if (network === undefined) continue;
        if (writers.has(network)) ambiguous.add(network);
        writers.set(network, index);
        graph[index]!.push(networkIndex.get(network)!);
      }
    }
    return reads;
  });

  const cyclic = new Set<number>();
  for (const component of stronglyConnectedComponents(graph)) {
    visit();
    // A producer reading its own output is also a cycle across two nodes.
    if (component.length > 1) for (const node of component) cyclic.add(node);
  }
  const outputs = new Map<number, readonly OutputNetwork[]>();
  const aliasOwners = new Map<NetworkId, number>();
  for (const [index, entity] of entities.entries()) {
    visit();
    if (
      cyclic.has(index) ||
      entity.family === 'ordinary' ||
      entity.family === 'decider-asset' ||
      entity.family === 'selector'
    )
      continue;
    const ports: OutputNetwork[] = [];
    for (const color of ['red', 'green'] as const) {
      const network = entity.outputNetworks[color];
      if (network !== undefined) ports.push({ network, color });
    }
    // When both ports are physically in use, adopt them together with a tuple.
    if (
      ports.length === 0 ||
      !ports.every(
        ({ network }) =>
          writers.get(network) === index &&
          readers.has(network) &&
          !ambiguous.has(network) &&
          !cyclic.has(networkIndex.get(network)!),
      )
    )
      continue;
    outputs.set(index, ports);
    for (const { network } of ports) aliasOwners.set(network, index);
  }

  // Dependencies point from the reader to the writer. DFS postorder puts each
  // adopted alias before its first read while keeping native order as the tie-break.
  return {
    order: finishingOrder(
      inputs.map((reads) =>
        reads.flatMap((network) => {
          const owner = aliasOwners.get(network);
          return owner === undefined ? [] : [owner];
        }),
      ),
    ),
    outputs,
  };
}

export function blueprintOutputAliasStatement(
  entityName: string,
  ports: readonly { readonly name: string; readonly color: WireColor }[],
): string {
  const type = (color: WireColor) => `Network<${color === 'red' ? 'R' : 'G'}>`;
  if (ports.length === 1)
    return `const ${ports[0]!.name}: ${type(ports[0]!.color)} = ${entityName};`;
  return `const [${ports.map(({ name }) => name).join(', ')}]: [${ports.map(({ color }) => type(color)).join(', ')}] = ${entityName};`;
}
