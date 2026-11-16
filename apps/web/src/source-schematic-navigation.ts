import type { SourceFileId, SourceSpan } from '@comblang/shared';

import type { CircuitCatalogEntry, CircuitCatalogOrigin } from './circuit-schematic-catalog.js';
import type { SourceEditorSelection } from './code-editor.js';
import { sourceNavigationRange } from './source-navigation.js';
import {
  isCircuitSchematicCurrent,
  type CircuitSchematicIdentity,
} from './circuit-schematic-freshness.js';

export interface SourceSchematicOriginMatch {
  readonly id: string;
  readonly nodeId: string;
  readonly kind: CircuitCatalogEntry['kind'];
  readonly label: string;
  readonly origins: readonly (CircuitCatalogOrigin & { readonly source: SourceSpan })[];
  readonly primaryOrigin: CircuitCatalogOrigin & { readonly source: SourceSpan };
}

export interface SourceSchematicOriginGroup {
  readonly id: string;
  readonly source: SourceSpan;
  readonly instancePathPrefix: readonly string[];
  readonly originContexts: readonly string[];
  readonly matches: readonly SourceSchematicOriginMatch[];
}

export interface SourceSchematicOriginLookup {
  readonly matches: readonly SourceSchematicOriginMatch[];
  readonly groups: readonly SourceSchematicOriginGroup[];
}

const EMPTY_LOOKUP: SourceSchematicOriginLookup = { matches: [], groups: [] };

/** Keeps captured source-origin results actionable only for their exact workspace artifact. */
export function isSourceOriginLookupCurrent(
  captured: CircuitSchematicIdentity | undefined,
  artifact: CircuitSchematicIdentity | undefined,
  current: CircuitSchematicIdentity,
): boolean {
  return (
    captured !== undefined &&
    artifact !== undefined &&
    isCircuitSchematicCurrent(captured, artifact) &&
    isCircuitSchematicCurrent(captured, current)
  );
}

/** Owns the visible lookup message and the artifact identity behind actionable results. */
export class SourceOriginQueryState {
  #captured: CircuitSchematicIdentity | undefined;
  #message = '';

  get captured(): CircuitSchematicIdentity | undefined {
    return this.#captured;
  }

  get message(): string {
    return this.#message;
  }

  begin(identity: CircuitSchematicIdentity): void {
    this.#captured = { ...identity };
    this.#message = '';
  }

  clear(message = ''): void {
    this.#captured = undefined;
    this.#message = message;
  }

  isCurrent(
    artifact: CircuitSchematicIdentity | undefined,
    current: CircuitSchematicIdentity,
  ): boolean {
    return isSourceOriginLookupCurrent(this.#captured, artifact, current);
  }
}

function matchesSelection(selection: SourceEditorSelection, start: number, end: number): boolean {
  if (end <= start) return false;
  return selection.start === selection.end
    ? start <= selection.start && selection.start < end
    : start < selection.end && selection.start < end;
}

function primaryOrigin(
  origins: readonly (CircuitCatalogOrigin & { readonly source: SourceSpan })[],
): CircuitCatalogOrigin & { readonly source: SourceSpan } {
  return [...origins].sort(
    (left, right) =>
      left.source.end - left.source.start - (right.source.end - right.source.start) ||
      left.source.start - right.source.start ||
      left.context.localeCompare(right.context),
  )[0]!;
}

function commonInstancePathPrefix(
  origins: readonly (CircuitCatalogOrigin & { readonly source: SourceSpan })[],
): readonly string[] {
  const first = origins[0]?.instancePath ?? [];
  let length = first.length;
  for (const origin of origins.slice(1)) {
    length = Math.min(length, origin.instancePath.length);
    for (let index = 0; index < length; index += 1) {
      if (origin.instancePath[index] !== first[index]) {
        length = index;
        break;
      }
    }
  }
  return first.slice(0, length);
}

function originGroupKey(span: SourceSpan): string {
  return `${span.fileId}:${span.start}:${span.end}`;
}

function originIdentity(origin: CircuitCatalogOrigin & { readonly source: SourceSpan }): string {
  return [
    origin.context,
    origin.source.fileId,
    origin.source.start,
    origin.source.end,
    ...origin.instancePath,
  ].join('\u0000');
}

/** Finds exact recorded origins for the current editor selection and groups nodes by source span. */
export function querySourceSchematicOrigins(
  catalog: readonly CircuitCatalogEntry[],
  text: string,
  fileId: SourceFileId,
  selection: SourceEditorSelection,
): SourceSchematicOriginLookup {
  if (
    !Number.isSafeInteger(selection.start) ||
    !Number.isSafeInteger(selection.end) ||
    selection.start < 0 ||
    selection.end < selection.start ||
    selection.end > text.length
  )
    return EMPTY_LOOKUP;

  const matchesByNodeId = new Map<string, SourceSchematicOriginMatch>();
  for (const entry of catalog) {
    const matchingOrigins = entry.originRecords.flatMap((origin) => {
      if (origin.source === undefined) return [];
      const source = {
        ...origin.source,
        fileId: origin.source.fileId as SourceFileId,
      };
      const checked = sourceNavigationRange(text, fileId, source);
      if (checked === undefined || !matchesSelection(selection, checked.start, checked.end))
        return [];
      return [{ ...origin, source }];
    });
    if (matchingOrigins.length === 0) continue;
    const existing = matchesByNodeId.get(entry.nodeId);
    const originsByIdentity = new Map(
      [...(existing?.origins ?? []), ...matchingOrigins].map((origin) => [
        originIdentity(origin),
        origin,
      ]),
    );
    const origins = [...originsByIdentity.values()];
    const preferEntry =
      existing === undefined || (existing.kind !== 'entity' && entry.kind === 'entity');
    const identity = preferEntry
      ? { id: entry.id, nodeId: entry.nodeId, kind: entry.kind, label: entry.label }
      : existing;
    matchesByNodeId.set(entry.nodeId, {
      ...identity,
      origins,
      primaryOrigin: primaryOrigin(origins),
    });
  }

  const matches = [...matchesByNodeId.values()];

  matches.sort(
    (left, right) =>
      left.primaryOrigin.source.start - right.primaryOrigin.source.start ||
      left.primaryOrigin.source.end - right.primaryOrigin.source.end ||
      left.id.localeCompare(right.id),
  );

  const membersBySpan = new Map<
    string,
    {
      readonly source: SourceSpan;
      readonly members: Map<
        string,
        {
          readonly match: SourceSchematicOriginMatch;
          readonly origins: (CircuitCatalogOrigin & { readonly source: SourceSpan })[];
        }
      >;
    }
  >();
  for (const match of matches) {
    const originsBySpan = new Map<string, (typeof match.origins)[number][]>();
    for (const origin of match.origins) {
      const key = originGroupKey(origin.source);
      const origins = originsBySpan.get(key) ?? [];
      origins.push(origin);
      originsBySpan.set(key, origins);
    }
    for (const [key, origins] of originsBySpan) {
      const source = origins[0]!.source;
      const group = membersBySpan.get(key) ?? { source, members: new Map() };
      group.members.set(match.nodeId, { match, origins });
      membersBySpan.set(key, group);
    }
  }

  const groups = [...membersBySpan.entries()].map(([id, group]) => {
    const members = [...group.members.values()].map(({ match, origins }) => ({
      ...match,
      primaryOrigin: primaryOrigin(origins),
    }));
    const contexts = new Set<string>();
    for (const { origins } of group.members.values())
      for (const origin of origins) contexts.add(origin.context);
    members.sort(
      (left, right) =>
        left.primaryOrigin.instancePath
          .join('\u0000')
          .localeCompare(right.primaryOrigin.instancePath.join('\u0000'), undefined, {
            numeric: true,
          }) || left.id.localeCompare(right.id),
    );
    return {
      id,
      source: group.source,
      instancePathPrefix: commonInstancePathPrefix(
        members.map(({ primaryOrigin: origin }) => origin),
      ),
      originContexts: [...contexts].sort((left, right) => left.localeCompare(right)),
      matches: members,
    } satisfies SourceSchematicOriginGroup;
  });
  groups.sort(
    (left, right) =>
      left.source.start - right.source.start ||
      left.source.end - right.source.end ||
      left.id.localeCompare(right.id),
  );

  return { matches, groups };
}
