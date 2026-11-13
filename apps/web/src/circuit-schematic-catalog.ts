import { producerInputNetworkIds } from '@comblang/compiler/producer-network-references';

import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

export const CIRCUIT_CATALOG_PAGE_SIZE = 50;

export type CircuitCatalogCategory = 'device' | 'network';
export type CircuitCatalogColor = 'red' | 'green';
export type CircuitCatalogDeviceKind =
  'entity' | 'arithmetic' | 'constant' | 'decider' | 'selector';

export interface CircuitCatalogOrigin {
  readonly context: string;
  readonly source?: { readonly fileId: string; readonly start: number; readonly end: number };
  readonly instancePath: readonly string[];
}

export interface CircuitCatalogEntry {
  readonly id: string;
  readonly nodeId: string;
  readonly category: CircuitCatalogCategory;
  readonly kind: CircuitCatalogDeviceKind | 'network';
  readonly label: string;
  readonly colors: readonly CircuitCatalogColor[];
  readonly aliases: readonly string[];
  readonly facetKinds: readonly Exclude<CircuitCatalogDeviceKind, 'entity'>[];
  readonly originRecords: readonly CircuitCatalogOrigin[];
  readonly ordinal: number;
  readonly searchText: string;
}

export interface CircuitCatalogQuery {
  readonly category: CircuitCatalogCategory;
  readonly text: string;
  readonly kind: CircuitCatalogDeviceKind | 'all';
  readonly color: CircuitCatalogColor | 'all';
  readonly page: number;
}

export interface CircuitCatalogPage {
  readonly entries: readonly CircuitCatalogEntry[];
  readonly matching: number;
  readonly total: number;
  readonly page: number;
  readonly pageCount: number;
}

function producerKindLabel(kind: string): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function provenanceOrigin(
  context: string,
  provenance: {
    readonly source?: { readonly fileId: string; readonly start: number; readonly end: number };
    readonly instancePath: readonly string[];
  },
): CircuitCatalogOrigin {
  return {
    context,
    ...(provenance.source === undefined ? {} : { source: provenance.source }),
    instancePath: provenance.instancePath,
  };
}

function searchValue(entry: Omit<CircuitCatalogEntry, 'searchText'>): string {
  return [
    entry.id,
    entry.category,
    entry.kind,
    entry.label,
    ...entry.colors,
    ...entry.aliases,
    ...entry.facetKinds,
    ...entry.originRecords.flatMap(({ context, source, instancePath }) => [
      context,
      ...(source === undefined ? [] : [`${source.fileId}:${source.start}-${source.end}`]),
      ...instancePath,
    ]),
  ]
    .join('\n')
    .toLocaleLowerCase();
}

/** Builds compact identity/search data once for the current detached source artifact. */
export function buildCircuitSchematicCatalog(
  artifact: SourceCircuitArtifact,
): readonly CircuitCatalogEntry[] {
  const ir = artifact.execution.circuit.ir;
  const networkColors = new Map<string, CircuitCatalogColor>();
  for (const network of ir.networks) networkColors.set(String(network.id), network.color);

  const deviceColors = new Map<string, Set<CircuitCatalogColor>>();
  const addDeviceColor = (deviceId: string, networkId: string): void => {
    const color = networkColors.get(networkId);
    if (color === undefined) return;
    const colors = deviceColors.get(deviceId) ?? new Set<CircuitCatalogColor>();
    colors.add(color);
    deviceColors.set(deviceId, colors);
  };
  for (const entity of ir.entities) {
    const deviceId = `entity:${String(entity.id)}`;
    for (const binding of entity.connectorBindings)
      if (binding.network !== undefined) addDeviceColor(deviceId, String(binding.network));
  }

  const producersByEntity = new Map<string, typeof ir.producers>();
  const producerColors = new Map<string, Set<CircuitCatalogColor>>();
  for (const producer of ir.producers) {
    const producerId = String(producer.id);
    const references = [...producerInputNetworkIds(producer), ...producer.destinations];
    const colors = new Set<CircuitCatalogColor>();
    for (const reference of references) {
      const color = networkColors.get(String(reference));
      if (color !== undefined) colors.add(color);
      if (producer.entityId !== undefined)
        addDeviceColor(`entity:${String(producer.entityId)}`, String(reference));
    }
    producerColors.set(producerId, colors);
    if (producer.entityId !== undefined) {
      const key = String(producer.entityId);
      producersByEntity.set(key, [...(producersByEntity.get(key) ?? []), producer]);
    }
  }

  const aliasesByNetwork = new Map<string, string[]>();
  for (const alias of artifact.plan.networkAliases ?? []) {
    try {
      const id = String(artifact.execution.network(alias.name).id);
      const aliases = aliasesByNetwork.get(id) ?? [];
      if (!aliases.includes(alias.name)) aliases.push(alias.name);
      aliasesByNetwork.set(id, aliases);
    } catch {
      // Aliases that do not resolve in this concrete artifact are not searchable.
    }
  }

  const entries: CircuitCatalogEntry[] = [];
  for (let index = 0; index < ir.entities.length; index += 1) {
    const entity = ir.entities[index];
    if (entity === undefined) continue;
    const id = `entity:${String(entity.id)}`;
    const facets = producersByEntity.get(String(entity.id)) ?? [];
    const facetKinds = [...new Set(facets.map(({ kind }) => kind))];
    const colors = [...(deviceColors.get(id) ?? [])].sort();
    const base = {
      id,
      nodeId: id,
      category: 'device' as const,
      kind: 'entity' as const,
      label: entity.prototypeName,
      colors,
      aliases: [] as string[],
      facetKinds,
      originRecords: [
        provenanceOrigin('Entity', entity.provenance),
        ...facets.map((producer) =>
          provenanceOrigin(`${producer.kind} producer facet`, producer.provenance),
        ),
      ],
      ordinal: index,
    };
    entries.push({ ...base, searchText: searchValue(base) });
  }

  let standaloneOrdinal = 0;
  for (const producer of ir.producers) {
    if (producer.entityId !== undefined) continue;
    const id = `producer:${String(producer.id)}`;
    const base = {
      id,
      nodeId: id,
      category: 'device' as const,
      kind: producer.kind as Exclude<CircuitCatalogDeviceKind, 'entity'>,
      label: `${producerKindLabel(producer.kind)} producer`,
      colors: [...(producerColors.get(String(producer.id)) ?? [])].sort(),
      aliases: [] as string[],
      facetKinds: [] as Exclude<CircuitCatalogDeviceKind, 'entity'>[],
      originRecords: [provenanceOrigin('Standalone producer', producer.provenance)],
      ordinal: ir.entities.length + standaloneOrdinal,
    };
    entries.push({ ...base, searchText: searchValue(base) });
    standaloneOrdinal += 1;
  }

  for (let index = 0; index < ir.networks.length; index += 1) {
    const network = ir.networks[index];
    if (network === undefined) continue;
    const id = `network:${String(network.id)}`;
    const base = {
      id,
      nodeId: id,
      category: 'network' as const,
      kind: 'network' as const,
      label: network.name ?? `Network ${index + 1}`,
      colors: [network.color],
      aliases: aliasesByNetwork.get(String(network.id)) ?? [],
      facetKinds: [] as Exclude<CircuitCatalogDeviceKind, 'entity'>[],
      originRecords: [provenanceOrigin('Network', network.provenance)],
      ordinal: index,
    };
    entries.push({ ...base, searchText: searchValue(base) });
  }

  return entries;
}

/** Filters the complete compact catalog, then materializes only one bounded page. */
export function queryCircuitSchematicCatalog(
  catalog: readonly CircuitCatalogEntry[],
  query: CircuitCatalogQuery,
  pageSize = CIRCUIT_CATALOG_PAGE_SIZE,
): CircuitCatalogPage {
  const text = query.text.trim().toLocaleLowerCase();
  const matching = catalog.filter((entry) => {
    if (entry.category !== query.category) return false;
    if (text.length > 0 && !entry.searchText.includes(text)) return false;
    if (query.color !== 'all' && !entry.colors.includes(query.color)) return false;
    if (query.kind !== 'all') {
      if (query.category === 'network') return false;
      if (query.kind === 'entity') {
        if (entry.kind !== 'entity') return false;
      } else if (entry.kind !== query.kind && !entry.facetKinds.includes(query.kind)) {
        return false;
      }
    }
    return true;
  });
  const total = catalog.reduce(
    (count, entry) => count + Number(entry.category === query.category),
    0,
  );
  const pageCount = Math.ceil(matching.length / pageSize);
  const page = Math.min(Math.max(0, query.page), Math.max(0, pageCount - 1));
  return {
    entries: matching.slice(page * pageSize, (page + 1) * pageSize),
    matching: matching.length,
    total,
    page,
    pageCount,
  };
}
