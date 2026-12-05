import { readFileSync } from 'node:fs';

import type { CircuitCatalogEntry, CircuitCatalogOrigin } from './circuit-schematic-catalog.js';
import { buildCircuitSchematicCatalog } from './circuit-schematic-catalog.js';
import { sourceSelectionFromCodeMirror } from './code-editor.js';
import {
  isSourceOriginLookupCurrent,
  querySourceSchematicOrigins,
  SourceOriginQueryState,
} from './source-schematic-navigation.js';
import { sourceFileId } from '@comblang/shared';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import type { EntityProfile } from '@comblang/compiler/entity';
import { createTrustedEntityReplayContext } from '@comblang/compiler/entity-replay-context';
import { syntheticZeroPortEntityProfile } from '@comblang/compiler/entity-fixtures';
import type { EntityPrototype } from '@comblang/prototypes';
import type { EntityPrototypeResolver } from '@comblang/runtime/entity-registry';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { describe, expect, test } from 'vitest';

const fileId = sourceFileId('main.factorio.ts');
const mainSource = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');

function deciderEnvironment() {
  const profile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: 'entity:decider-combinator',
      profileId: 'profile:source-origin-decider' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'decider-combinator',
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'source-origin-evidence',
    policyIdentity: 'source-origin-policy',
    profiles: [profile],
  });
  const prototype: EntityPrototype = {
    key: 'entity:decider-combinator',
    name: 'decider-combinator',
    type: 'decider-combinator',
    tileWidth: 1,
    tileHeight: 2,
  };
  return {
    trustedEntityReplayContext,
    entityPrototypeResolver: {
      database: profile.ref.database,
      getEntity(nameOrKey: string) {
        return nameOrKey === prototype.key || nameOrKey === prototype.name ? prototype : undefined;
      },
    } as EntityPrototypeResolver,
  };
}

function entry(
  nodeId: string,
  label: string,
  origins: readonly CircuitCatalogOrigin[],
): CircuitCatalogEntry {
  return {
    id: nodeId,
    nodeId,
    category: 'device',
    kind: 'entity',
    label,
    colors: [],
    aliases: [],
    facetKinds: [],
    originRecords: origins,
    ordinal: 0,
    searchText: label.toLowerCase(),
  };
}

function origin(
  start: number,
  end: number,
  context: string,
  instancePath: string[],
): CircuitCatalogOrigin {
  return { context, source: { fileId, start, end }, instancePath };
}

describe('source selection to schematic origin lookup', () => {
  const text = 'abcdefghij';

  test('invalidates results on same-length edits and workspace/profile/build rebinds', () => {
    const captured = {
      sourceRevision: 4,
      sourceText: 'same length',
      profileSelectionRevision: 7,
      buildIdentity: 11,
    };
    expect(isSourceOriginLookupCurrent(captured, { ...captured }, { ...captured })).toBe(true);
    for (const changed of [
      { ...captured, sourceText: 'diff length' },
      { ...captured, sourceRevision: 5, sourceText: captured.sourceText },
      { ...captured, profileSelectionRevision: 8 },
      { ...captured, buildIdentity: 12 },
    ]) {
      expect(isSourceOriginLookupCurrent(captured, { ...captured }, changed)).toBe(false);
      expect(isSourceOriginLookupCurrent(captured, changed, { ...captured })).toBe(false);
    }
    expect(isSourceOriginLookupCurrent(undefined, { ...captured }, { ...captured })).toBe(false);
  });

  test('routine edits and accepted builds clear lookup state without inventing a failed search', () => {
    const identity = {
      sourceRevision: 4,
      sourceText: 'same length',
      profileSelectionRevision: 7,
      buildIdentity: 11,
    };
    const query = new SourceOriginQueryState();

    query.clear();
    expect(query.message).toBe('');
    expect(query.captured).toBeUndefined();

    query.clear('No recorded source origin overlaps this selection.');
    expect(query.message).toContain('No recorded source origin');
    query.begin(identity);
    expect(query.message).toBe('');
    expect(query.isCurrent(identity, identity)).toBe(true);

    // The same silent invalidation is used for source edits, profile rebinding,
    // and an accepted replacement artifact. A late chooser callback then fails closed.
    query.clear();
    expect(query.message).toBe('');
    expect(query.captured).toBeUndefined();
    expect(query.isCurrent(identity, { ...identity, sourceRevision: 5 })).toBe(false);
  });

  test('connects silent invalidation to real source edit and accepted build handlers', () => {
    const sourceChanged = mainSource.match(
      /function onSourceChanged\([^)]*\): void \{([\s\S]*?)\n\}/,
    )?.[1];
    const acceptedBuild = mainSource.match(
      /function renderSourceProof\([\s\S]*?\): FactorioBlueprintJson \{([\s\S]*?)\n\}/,
    )?.[1];

    expect(sourceChanged).toContain('clearSourceOriginQuery();');
    expect(acceptedBuild).toContain('circuitSchematic.setArtifact(artifact');
    expect(acceptedBuild).toContain('clearSourceOriginQuery();');
    expect(mainSource).toContain('sourceOriginChooser.clear();');
  });

  test('uses half-open containment for a caret and interval intersection for a selection', () => {
    const catalog = [
      entry('entity:first', 'first', [origin(1, 4, 'Entity', [])]),
      entry('entity:second', 'second', [origin(4, 8, 'Entity', [])]),
    ];

    expect(
      querySourceSchematicOrigins(
        catalog,
        text,
        fileId,
        sourceSelectionFromCodeMirror(3, 3),
      ).matches.map(({ nodeId }) => nodeId),
    ).toEqual(['entity:first']);
    expect(
      querySourceSchematicOrigins(
        catalog,
        text,
        fileId,
        sourceSelectionFromCodeMirror(4, 4),
      ).matches.map(({ nodeId }) => nodeId),
    ).toEqual(['entity:second']);
    expect(
      querySourceSchematicOrigins(catalog, text, fileId, sourceSelectionFromCodeMirror(8, 8))
        .matches,
    ).toEqual([]);
    expect(
      querySourceSchematicOrigins(
        catalog,
        text,
        fileId,
        sourceSelectionFromCodeMirror(2, 5),
      ).matches.map(({ nodeId }) => nodeId),
    ).toEqual(['entity:first', 'entity:second']);
  });

  test('normalizes reverse text selection while retaining unique physical nodes and all matching origins', () => {
    const catalog = [
      entry('entity:shared', 'shared', [
        origin(1, 5, 'Entity', ['Build', 'Loop 0']),
        origin(1, 5, 'arithmetic producer facet', ['Build', 'Loop 0']),
      ]),
      entry('entity:other', 'other', [origin(1, 5, 'Entity', ['Build', 'Loop 1'])]),
    ];
    const selection = sourceSelectionFromCodeMirror(5, 2);
    const result = querySourceSchematicOrigins(catalog, text, fileId, selection);

    expect(selection).toMatchObject({ anchor: 5, head: 2, start: 2, end: 5 });
    expect(result.matches).toHaveLength(2);
    expect(
      result.matches
        .find(({ nodeId }) => nodeId === 'entity:shared')
        ?.origins.map(({ context }) => context),
    ).toEqual(['Entity', 'arithmetic producer facet']);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.matches.map(({ nodeId }) => nodeId)).toEqual([
      'entity:shared',
      'entity:other',
    ]);
    expect(result.groups[0]?.instancePathPrefix).toEqual(['Build']);
  });

  test('deduplicates catalog facets by physical node and groups every matching source span', () => {
    const catalog = [
      entry('entity:shared', 'shared entity', [origin(1, 4, 'Entity', ['Build', 'Loop 0'])]),
      {
        ...entry('facet:shared', 'shared producer', [
          origin(1, 4, 'arithmetic producer facet', ['Build', 'Loop 0']),
          origin(4, 7, 'placement', ['Build', 'Loop 0']),
        ]),
        nodeId: 'entity:shared',
        kind: 'arithmetic' as const,
      },
      entry('entity:other-first-span', 'other first span', [
        origin(1, 4, 'Entity', ['Build', 'Loop 1']),
      ]),
      entry('entity:other-second-span', 'other second span', [
        origin(4, 7, 'Entity', ['Build', 'Loop 2']),
      ]),
    ];
    const result = querySourceSchematicOrigins(
      catalog,
      text,
      fileId,
      sourceSelectionFromCodeMirror(2, 6),
    );

    expect(result.matches).toHaveLength(3);
    expect(result.matches.find(({ nodeId }) => nodeId === 'entity:shared')).toMatchObject({
      kind: 'entity',
      origins: expect.arrayContaining([
        expect.objectContaining({ context: 'Entity' }),
        expect.objectContaining({ context: 'arithmetic producer facet' }),
        expect.objectContaining({ context: 'placement' }),
      ]),
    });
    expect(result.groups.map(({ source }) => [source.start, source.end])).toEqual([
      [1, 4],
      [4, 7],
    ]);
    expect(result.groups[0]?.matches.map(({ nodeId }) => nodeId)).toEqual([
      'entity:shared',
      'entity:other-first-span',
    ]);
    expect(result.groups[1]?.matches.map(({ nodeId }) => nodeId)).toEqual([
      'entity:shared',
      'entity:other-second-span',
    ]);
    expect(result.groups[1]?.matches[0]?.primaryOrigin.context).toBe('placement');
  });

  test('drops foreign and stale spans and keeps distinct source expressions in separate groups', () => {
    const catalog = [
      entry('entity:valid', 'valid', [origin(0, 2, 'Entity', [])]),
      entry('entity:foreign', 'foreign', [
        {
          context: 'Entity',
          source: { fileId: sourceFileId('other.ts'), start: 0, end: 2 },
          instancePath: [],
        },
      ]),
      entry('entity:stale', 'stale', [origin(0, 40, 'Entity', [])]),
      entry('entity:next-expression', 'next', [origin(2, 4, 'Network', [])]),
    ];
    const result = querySourceSchematicOrigins(
      catalog,
      text,
      fileId,
      sourceSelectionFromCodeMirror(1, 3),
    );

    expect(result.matches.map(({ nodeId }) => nodeId)).toEqual([
      'entity:valid',
      'entity:next-expression',
    ]);
    expect(result.groups.map(({ source }) => [source.start, source.end])).toEqual([
      [0, 2],
      [2, 4],
    ]);
  });

  test('finds loop/helper instances and a nested arithmetic expression from their exact source span', () => {
    const source = `const A = Signal('virtual', 'signal-A');
function emit(index: number) {
  const net = new Network();
  net += CC((index + 1) * A);
}
for (let index = 0; index < 40; index++) emit(index);`;
    const compiled = compileSourceProgram({ path: 'main.factorio.ts', text: source });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the compiled loop/helper artifact.');
    const artifact = createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit);
    const catalog = buildCircuitSchematicCatalog(artifact);
    const nestedOffset = source.indexOf('index + 1') + 2;
    const result = querySourceSchematicOrigins(
      catalog,
      source,
      fileId,
      sourceSelectionFromCodeMirror(nestedOffset, nestedOffset),
    );

    expect(result.matches).toHaveLength(40);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.matches).toHaveLength(40);
    expect(result.groups[0]?.source).toMatchObject({
      fileId,
      start: source.indexOf('CC('),
    });
    expect(result.groups[0]?.matches[0]?.origins.map(({ context }) => context)).toContain(
      'Standalone producer',
    );
    expect(
      result.groups[0]?.matches[0]?.origins.some(({ context }) =>
        context.includes('producer facet'),
      ),
    ).toBe(false);
    expect(
      result.groups[0]?.matches.some(({ primaryOrigin }) => primaryOrigin.instancePath.length > 0),
    ).toBe(true);
  });

  test('deduplicates a compiled Entity and its Producer facet as one physical match', () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = new Network();
const gate: DeciderCombinator = Decider({ condition: input[A] > 0, outputs: [input[A]] }).at(4, 5);
const output = new Network();
output += gate;`;
    const compiled = compileSourceProgram(
      { path: 'main.factorio.ts', text: source },
      deciderEnvironment(),
    );
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the compiled Entity-backed Producer.');
    const catalog = buildCircuitSchematicCatalog(
      createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit),
    );
    const offset = source.indexOf('Decider({') + 2;
    const result = querySourceSchematicOrigins(
      catalog,
      source,
      fileId,
      sourceSelectionFromCodeMirror(offset, offset),
    );
    const entityMatches = result.matches.filter(({ kind }) => kind === 'entity');

    expect(entityMatches).toHaveLength(1);
    expect(entityMatches[0]?.origins.map(({ context }) => context)).toEqual(
      expect.arrayContaining(['Entity', 'decider producer facet']),
    );
  });

  test('maps Network declarations and keeps same-line object expressions distinct', () => {
    const source = `const first = new Network(); const second = new Network();`;
    const compiled = compileSourceProgram({ path: 'main.factorio.ts', text: source });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the compiled same-line Networks.');
    const catalog = buildCircuitSchematicCatalog(
      createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit),
    );
    const firstOffset = source.indexOf('new Network') + 4;
    const secondOffset = source.lastIndexOf('new Network') + 4;
    const first = querySourceSchematicOrigins(
      catalog,
      source,
      fileId,
      sourceSelectionFromCodeMirror(firstOffset, firstOffset),
    );
    const second = querySourceSchematicOrigins(
      catalog,
      source,
      fileId,
      sourceSelectionFromCodeMirror(secondOffset, secondOffset),
    );

    expect(first.matches).toHaveLength(1);
    expect(first.matches[0]?.kind).toBe('network');
    expect(second.matches).toHaveLength(1);
    expect(second.matches[0]?.kind).toBe('network');
    expect(first.matches[0]?.nodeId).not.toBe(second.matches[0]?.nodeId);
  });
});
