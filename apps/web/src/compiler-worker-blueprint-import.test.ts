import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { BlueprintImportAnalysisError } from '@comblang/blueprint/import-analysis';
import { parseLosslessJson } from '@comblang/blueprint/document';
import { BlueprintExchangeError } from '@comblang/blueprint/errors';
import { generateBlueprintJsonProjection } from '@comblang/compiler/blueprint-json';
import type { BlueprintSourceCorrespondence } from '@comblang/compiler/blueprint-import-source-assembly';
import type { NativeCircuitIr } from '@comblang/compiler/ir';
import * as blueprintExchangeCodec from '@comblang/blueprint/exchange-codec';
import * as blueprintImportApi from '@comblang/runtime/blueprint-source-import';
import * as prototypeApi from '@comblang/prototypes';
import * as sourceCompilation from '@comblang/runtime/source-compilation';
import {
  createTrustedEntityReplayContext,
  entityReplayContextIdentity,
  entityReplayContextTransport,
  syntheticCombinatorIoEntityProfile,
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile, EntityProfileId } from '@comblang/compiler/entity';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import type { CompilerWorkerImportRequest } from './worker-protocol.js';
import { blueprintImportDocumentFormat } from './blueprint-import.js';

function arithmeticBehavior(signal: string, red: boolean, green: boolean) {
  return {
    arithmetic_conditions: {
      first_signal: { type: 'virtual', name: signal },
      first_signal_networks: { red, green },
      operation: '+',
      second_constant: 2,
      output_signal: { type: 'virtual', name: 'signal-B' },
    },
  };
}

function blueprintDocument(multiplier = '0.5') {
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 12,
          name: 'arithmetic-combinator',
          position: { x: 0, y: 4 },
          direction: 4,
          control_behavior: {
            arithmetic_conditions: {
              first_signal: { type: 'virtual', name: 'signal-each' },
              first_signal_networks: { red: true, green: true },
              operation: '+',
              second_constant: 2,
              output_signal: { type: 'virtual', name: 'signal-each' },
            },
          },
        },
        {
          entity_number: 400,
          name: 'constant-combinator',
          position: { x: 8, y: -1 },
          direction: 15,
          control_behavior: {
            is_on: true,
            sections: {
              sections: [
                {
                  index: 1,
                  active: true,
                  multiplier: Number(multiplier),
                  filters: [
                    {
                      index: 1,
                      name: 'signal-A',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 7,
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          entity_number: 11,
          name: 'arithmetic-combinator',
          position: { x: -2, y: 1 },
          direction: 0,
          control_behavior: { ...arithmeticBehavior('signal-A', true, false) },
        },
        {
          entity_number: 13,
          name: 'constant-combinator',
          position: { x: 7, y: 6 },
          direction: 8,
          control_behavior: {
            is_on: true,
            sections: {
              sections: [
                {
                  index: 1,
                  active: true,
                  multiplier: 0.5,
                  filters: [
                    {
                      index: 1,
                      name: 'signal-A',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 7,
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      wires: [
        [400, 1, 11, 1],
        [400, 1, 12, 1],
        [12, 3, 12, 1],
        [12, 4, 12, 2],
      ],
    },
  });
}

function sparseConstantMixedBlueprintDocument(
  options: {
    readonly incidentWire?: boolean;
    readonly duplicateSlot?: boolean;
    readonly malformedAfterGap?: boolean;
  } = {},
) {
  const sparseBehavior = {
    is_on: true,
    sections: {
      sections: [
        {
          index: 1,
          active: true,
          multiplier: 1,
          filters: [
            {
              index: 1,
              name: 'iron-plate',
              type: 'item',
              quality: 'normal',
              comparator: '=',
              count: 5,
            },
            {
              index: options.duplicateSlot ? 1 : 4,
              name: 'copper-plate',
              type: 'item',
              quality: options.malformedAfterGap ? null : 'normal',
              comparator: '=',
              count: 9,
            },
          ],
        },
      ],
    },
  };
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 1,
          name: 'constant-combinator',
          position: { x: 2.5, y: 3.5 },
          direction: 4,
          control_behavior: sparseBehavior,
        },
        {
          entity_number: 2,
          name: 'constant-combinator',
          position: { x: 0, y: 0 },
          direction: 0,
          control_behavior: {
            is_on: true,
            sections: {
              sections: [
                {
                  index: 1,
                  active: true,
                  multiplier: 1,
                  filters: [
                    {
                      index: 1,
                      name: 'signal-A',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 7,
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          entity_number: 3,
          name: 'arithmetic-combinator',
          position: { x: 3, y: 0 },
          direction: 0,
          control_behavior: arithmeticBehavior('signal-A', true, false),
        },
      ],
      wires: [[2, 1, 3, 1], ...(options.incidentWire ? [[1, 1, 2, 1]] : [])],
    },
  });
}

// Synthetic omission fixture for the pinned API defaults, not a game export.
function arithmeticDefaultsBlueprintDocument() {
  const signalConstant = (entity_number: number, y: number, count: number) => ({
    entity_number,
    name: 'constant-combinator',
    position: { x: 0, y },
    direction: y === 0 ? 4 : 8,
    control_behavior: {
      sections: {
        sections: [
          {
            index: 1,
            filters: [
              {
                index: 1,
                name: 'signal-A',
                type: 'virtual',
                quality: 'normal',
                comparator: '=',
                count,
              },
            ],
          },
        ],
      },
    },
  });
  const arithmetic = (
    entity_number: number,
    x: number,
    inputSignal: string,
    outputSignal: string,
    direction: number,
  ) => ({
    entity_number,
    name: 'arithmetic-combinator',
    position: { x, y: 1 },
    direction,
    control_behavior: {
      arithmetic_conditions: {
        first_signal: { type: 'virtual', name: inputSignal },
        output_signal: { type: 'virtual', name: outputSignal },
      },
    },
  });
  return JSON.stringify({
    blueprint: {
      entities: [
        signalConstant(1, 0, 3),
        signalConstant(2, 2, 5),
        arithmetic(10, 3, 'signal-A', 'signal-B', 4),
        arithmetic(11, 6, 'signal-B', 'signal-C', 8),
      ],
      wires: [
        [1, 1, 10, 1],
        [2, 2, 10, 2],
        [10, 3, 11, 1],
      ],
    },
  });
}

function builtinBlueprintDocument() {
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 400,
          name: 'constant-combinator',
          position: { x: 8, y: -1 },
          direction: 15,
          control_behavior: {
            is_on: true,
            sections: {
              sections: [
                {
                  index: 1,
                  active: true,
                  multiplier: 1,
                  filters: [
                    {
                      index: 1,
                      name: 'signal-A',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 3,
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          entity_number: 11,
          name: 'arithmetic-combinator',
          position: { x: -2, y: 1 },
          direction: 0,
          control_behavior: arithmeticBehavior('signal-A', true, false),
        },
      ],
      wires: [[400, 1, 11, 1]],
    },
  });
}

// Reduced from the native 2.1.23 math case to two concrete contiguous rows;
// parameter/presentation metadata is removed to isolate Constant import.
function nativeConstantDefaultsDocument() {
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 73,
          name: 'constant-combinator',
          position: { x: 0.5, y: 0.5 },
          direction: 4,
          control_behavior: {
            sections: {
              sections: [
                {
                  index: 1,
                  filters: [
                    {
                      index: 1,
                      name: 'signal-A',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 16,
                    },
                    {
                      index: 2,
                      name: 'signal-B',
                      type: 'virtual',
                      quality: 'normal',
                      comparator: '=',
                      count: 2,
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      wires: [],
    },
  });
}

function builtinDeciderBlueprintDocument(
  options: { readonly implicitCopyInput?: boolean; readonly omittedDefaults?: boolean } = {},
) {
  const omittedDefaults = options.omittedDefaults === true;
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 42,
          name: 'decider-combinator',
          position: { x: 0, y: 0 },
          ...(omittedDefaults ? {} : { direction: 0 }),
          control_behavior: {
            decider_conditions: {
              conditions: omittedDefaults
                ? [{ first_signal: { type: 'virtual', name: 'signal-A' } }]
                : [
                    {
                      first_signal: { type: 'virtual', name: 'signal-A' },
                      first_signal_networks: { red: true, green: false },
                      comparator: '>',
                      constant: 0,
                      compare_type: 'and',
                    },
                  ],
              outputs: omittedDefaults
                ? [{ signal: { type: 'virtual', name: 'signal-B' } }]
                : [
                    {
                      signal: { type: 'virtual', name: 'signal-B' },
                      copy_count_from_input: true,
                      ...(options.implicitCopyInput
                        ? {}
                        : { networks: { red: true, green: false } }),
                    },
                  ],
            },
          },
        },
      ],
      wires: [[42, 1, 42, 3]],
    },
  });
}

function builtinSelectorBlueprintDocument() {
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 10,
          name: 'selector-combinator',
          position: { x: 0, y: 0 },
          direction: 0,
          control_behavior: {
            operation: 'select',
            select_max: true,
            index_signal: { type: 'virtual', name: 'signal-index', quality: 'rare' },
          },
        },
        {
          entity_number: 11,
          name: 'selector-combinator',
          position: { x: 3, y: 0 },
          direction: 0,
          control_behavior: {
            operation: 'count',
            count_signal: { type: 'item', name: 'iron-plate', quality: 'normal' },
          },
        },
        {
          entity_number: 12,
          name: 'selector-combinator',
          position: { x: 6, y: 0 },
          direction: 0,
          control_behavior: {
            operation: 'count',
            count_signal: { type: 'item', name: 'copper-plate', quality: 'normal' },
          },
        },
      ],
      wires: [[10, 3, 11, 1]],
    },
  });
}

function selectorDefaultsBlueprintDocument() {
  return JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 20,
          name: 'selector-combinator',
          position: { x: 2, y: 3 },
          direction: 4,
          control_behavior: { index_constant: 7, index_comparator: '=' },
        },
        {
          entity_number: 21,
          name: 'selector-combinator',
          position: { x: 5, y: 7 },
          direction: 8,
          control_behavior: {
            select_max: false,
            index_signal: { name: 'signal-index' },
          },
        },
        {
          entity_number: 22,
          name: 'selector-combinator',
          position: { x: 9, y: 1 },
          direction: 0,
          control_behavior: {},
        },
      ],
      wires: [
        [20, 3, 21, 1],
        [21, 3, 22, 1],
      ],
    },
  });
}

function syntheticCombinatorProfile(
  family:
    'constant-combinator' | 'arithmetic-combinator' | 'decider-combinator' | 'selector-combinator',
  index: number,
  database: EntityProfile['ref']['database'],
  profilePrefix: string,
): EntityProfile {
  const ioProfile = structuredClone(syntheticCombinatorIoEntityProfile);
  let base: EntityProfile = ioProfile;
  if (family === 'constant-combinator') {
    const output = ioProfile.connectors.find(({ key }) => key === 'combinator_output')!;
    const constantOutput: EntityProfile['connectors'][number] = {
      ...output,
      lanes: output.lanes.map((lane) =>
        lane.nativeEndpoint === undefined
          ? lane
          : {
              ...lane,
              nativeEndpoint: {
                ...lane.nativeEndpoint,
                nativeWireConnectorId: lane.color === 'red' ? 1 : 2,
              },
            },
      ),
    };
    base = {
      ...structuredClone(syntheticZeroPortEntityProfile),
      connectors: [constantOutput],
      features: [],
    };
  }
  return {
    ...base,
    ref: {
      ...base.ref,
      database,
      prototypeKey: `entity:${family}` as EntityProfile['ref']['prototypeKey'],
      profileId: `${profilePrefix}-${index}` as EntityProfileId,
    },
    prototypeType: family,
  };
}

async function canonicalHost() {
  const database = structuredClone(syntheticPrototypeDatabase()) as {
    entities: Array<Record<string, unknown>>;
  };
  const families = ['constant-combinator', 'arithmetic-combinator', 'selector-combinator'] as const;
  database.entities.push(
    ...families.map((family) => ({
      key: `entity:${family}`,
      name: family,
      type: family,
      blueprintEligible: true,
      tileWidth: 1,
      tileHeight: 1,
      circuit: {
        read: false,
        enableDisable: false,
        readContents: false,
        setFilters: false,
        setRequests: false,
        setRecipe: false,
        readRecipe: false,
        readFinishedCraft: false,
        outputSignals: false,
      },
    })),
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const databaseRef = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const profiles = families.map((family, index) =>
    syntheticCombinatorProfile(family, index, databaseRef, 'profile:web-blueprint-import'),
  );
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: databaseRef,
    source: 'synthetic',
    evidenceIdentity: 'web-blueprint-import-test-evidence',
    policyIdentity: 'web-blueprint-import-test-policy',
    profiles,
  });
  return {
    databaseJson: JSON.stringify(database),
    identity: prototypes.identity,
    entityReplayContext: entityReplayContextTransport(trustedEntityReplayContext),
    trustedEntityReplayContext,
  };
}

async function pinnedCanonicalHost() {
  const [providerSource, assetManifest] = await Promise.all([
    readFile(
      new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
      'utf8',
    ),
    readFile(
      new URL(
        '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ]);
  const { prototypes } = await loadPrototypeDatabase(JSON.parse(providerSource));
  const database = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles: EntityProfile[] = families.map((family, index) =>
    syntheticCombinatorProfile(family, index, database, 'profile:web-pinned-blueprint-import'),
  );
  const lampBase = structuredClone(syntheticSharedTwoColorEntityProfile);
  const { callProjection: _callProjection, ...lampWithoutProjection } = lampBase;
  profiles.push({
    ...lampWithoutProjection,
    ref: {
      ...lampBase.ref,
      database,
      prototypeKey: 'entity:small-lamp',
      profileId: 'profile:web-pinned-blueprint-import-small-lamp' as EntityProfileId,
    },
    prototypeType: 'lamp',
    sharedCallConnector: 'circuit' as NonNullable<EntityProfile['sharedCallConnector']>,
  });
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database,
    source: 'synthetic',
    evidenceIdentity: 'web-pinned-blueprint-import-regression',
    policyIdentity: 'web-pinned-blueprint-import-regression-policy',
    profiles,
  });
  const entityReplayContext = entityReplayContextTransport(trustedEntityReplayContext);
  return {
    providerSource,
    assetManifest,
    prototypes,
    trustedEntityReplayContext,
    entityReplayContext,
  };
}

const host = await canonicalHost();

function runtime() {
  return new CompilerWorkerRuntime({
    resolveEntityReplayContext(transport) {
      return entityReplayContextIdentity(transport) ===
        entityReplayContextIdentity(host.entityReplayContext)
        ? { trustedEntityReplayContext: host.trustedEntityReplayContext }
        : undefined;
    },
  });
}

function request(
  revision: number,
  options: Partial<CompilerWorkerImportRequest> = {},
): CompilerWorkerImportRequest {
  return {
    kind: 'import-blueprint',
    revision,
    document: { text: blueprintDocument() },
    sourcePath: 'virtual/imported.factorio.ts',
    prototypeProfile: { source: host.databaseJson, expectedIdentity: host.identity },
    entityReplayContext: host.entityReplayContext,
    ...options,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function formattedRequest(
  revision: number,
  text: string,
  format: 'json' | 'exchange',
): CompilerWorkerImportRequest {
  return {
    ...request(revision),
    document: { text, format },
  } as unknown as CompilerWorkerImportRequest;
}

function physicalWireMatrixDocument() {
  const constant = () => ({
    is_on: true,
    sections: {
      sections: [
        {
          index: 1,
          filters: [
            {
              index: 1,
              name: 'signal-A',
              type: 'virtual',
              quality: 'normal',
              comparator: '=',
              count: 5,
            },
          ],
        },
      ],
    },
  });
  return {
    blueprint: {
      entities: [
        {
          entity_number: 10,
          name: 'constant-combinator',
          position: { x: 0, y: 0 },
          control_behavior: constant(),
        },
        {
          entity_number: 20,
          name: 'arithmetic-combinator',
          position: { x: 3, y: 0 },
          control_behavior: arithmeticBehavior('signal-A', true, false),
        },
        {
          entity_number: 30,
          name: 'decider-combinator',
          position: { x: 6, y: 0 },
          control_behavior: {
            decider_conditions: {
              conditions: [
                {
                  first_signal: { type: 'virtual', name: 'signal-B' },
                  first_signal_networks: { red: true, green: false },
                  comparator: '>',
                  constant: 0,
                },
              ],
              outputs: [
                {
                  signal: { type: 'virtual', name: 'signal-C' },
                  copy_count_from_input: true,
                  networks: { red: true, green: false },
                },
              ],
            },
          },
        },
        {
          entity_number: 40,
          name: 'selector-combinator',
          position: { x: 9, y: 0 },
          control_behavior: {
            operation: 'select',
            select_max: true,
            index_signal: { type: 'virtual', name: 'signal-index' },
          },
        },
        {
          entity_number: 50,
          name: 'constant-combinator',
          position: { x: 12, y: 0 },
          control_behavior: constant(),
        },
        { entity_number: 60, name: 'small-lamp', position: { x: 2, y: 3 } },
        { entity_number: 70, name: 'small-electric-pole', position: { x: 0, y: 6 } },
        { entity_number: 80, name: 'power-switch', position: { x: 3, y: 6 } },
        { entity_number: 90, name: 'small-electric-pole', position: { x: 6, y: 6 } },
      ],
      wires: [
        [10, 1, 20, 1],
        [20, 3, 30, 1],
        [30, 3, 40, 1],
        [40, 3, 50, 1],
        [50, 1, 10, 1],
        [10, 2, 50, 2],
        [50, 1, 60, 1],
        [70, 5, 80, 5],
        [80, 6, 90, 5],
        [80, 5, 80, 6],
      ] as const,
    },
  };
}

function assertNativeWireTopology(
  originalWires: readonly (readonly [number, number, number, number])[],
  correspondence: BlueprintSourceCorrespondence,
  ir: NativeCircuitIr,
): void {
  const projection = generateBlueprintJsonProjection(ir, { label: 'Worker wire import test' });
  const nativeNumberByOriginal = new Map<number, number>();
  for (const row of correspondence.entities) {
    const physical = ir.entities.find(({ provenance }) => {
      const source = provenance.source;
      return (
        source?.fileId === row.constructionSpan.fileId &&
        source.start === row.constructionSpan.start &&
        source.end === row.constructionSpan.end
      );
    });
    if (physical === undefined) throw new Error(`Missing source Entity ${row.entityNumber}.`);
    const native = projection.presentation.entities.find(({ owners }) =>
      owners.some((owner) => owner.kind === 'entity' && owner.entityId === physical.id),
    );
    if (native === undefined) throw new Error(`Missing native Entity ${row.entityNumber}.`);
    nativeNumberByOriginal.set(row.entityNumber, native.entityNumber);
  }
  const edgeKey = (wire: readonly [number, number, number, number], remap: boolean) => {
    const [rawA, connectorA, rawB, connectorB] = wire;
    const entityA = remap ? nativeNumberByOriginal.get(rawA) : rawA;
    const entityB = remap ? nativeNumberByOriginal.get(rawB) : rawB;
    if (entityA === undefined || entityB === undefined) throw new Error('Unmapped wire Entity.');
    const domain = [connectorA, connectorB].some((connector) => connector === 5 || connector === 6)
      ? 'copper'
      : 'circuit';
    const endpoints = [
      [entityA, connectorA],
      [entityB, connectorB],
    ].sort((left, right) => left[0]! - right[0]! || left[1]! - right[1]!);
    return `${domain}|${JSON.stringify(endpoints)}`;
  };
  const expected = originalWires.map((wire) => edgeKey(wire, true)).sort();
  const actual = projection.blueprint.blueprint.wires.map((wire) => edgeKey(wire, false)).sort();
  expect(actual).toEqual(expected);
}

describe('compiler Worker blueprint import endpoint', () => {
  test('imports and recompiles the complete placed native capture through JSON and exchange with the pinned provider', async () => {
    // Factorio/Space Age 2.1.24 capture; roots iron-chest and sulfuric-acid;
    // raw owner report SHA-256: 544a2e80de465625ea579d0ef2eaf6dee4db8fb80c18141e911c6a8ac45033d0.
    const documentText = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameterization-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const original = JSON.parse(documentText) as {
      blueprint: { entities: unknown[]; wires: unknown[] };
    };
    expect(original.blueprint.entities).toHaveLength(19);
    expect(original.blueprint.wires).toHaveLength(11);

    const pinned = await pinnedCanonicalHost();
    const worker = new CompilerWorkerRuntime({
      resolveEntityReplayContext(transport) {
        return entityReplayContextIdentity(transport) ===
          entityReplayContextIdentity(pinned.entityReplayContext)
          ? { trustedEntityReplayContext: pinned.trustedEntityReplayContext }
          : undefined;
      },
    });
    const result = await worker.handleImport({
      ...request(1225),
      document: { text: documentText, format: 'json' },
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'placed-native.factorio.ts',
    });

    expect(result.result.state).toBe('verified');
    if (result.result.state !== 'verified') {
      throw new Error(`Expected authentic capture import: ${JSON.stringify(result.result)}`);
    }
    expect(result.result.verification).toMatchObject({ state: 'verified', entityCount: 19 });
    expect(result.result.correspondence.entities).toHaveLength(19);
    expect(result.result.source.text.match(/\.at\(/g)).toHaveLength(19);
    expect(result.result.source.text).toContain('importFrom: "nauvis"');
    expect(result.result.source.text).toContain('index: 0');

    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const exchangeResult = await worker.handleImport({
      ...request(1226),
      document: { text: exchange, format: 'exchange' },
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'placed-native.factorio.ts',
    });
    expect(exchangeResult.result.state).toBe('verified');
    if (exchangeResult.result.state !== 'verified') {
      throw new Error(
        `Expected authentic exchange import: ${JSON.stringify(exchangeResult.result)}`,
      );
    }
    expect(exchangeResult.result.source.text).toBe(result.result.source.text);
    expect(exchangeResult.result.correspondence).toEqual(result.result.correspondence);
    expect(exchangeResult.result.verification).toEqual(result.result.verification);
  });

  test('reconstructs the native parameter matrix through JSON and exchange', async () => {
    const documentText = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameter-matrix-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const original = JSON.parse(documentText) as {
      blueprint: { entities: unknown[]; wires: unknown[] };
    };
    expect(original.blueprint.entities).toHaveLength(39);
    expect(original.blueprint.wires).toHaveLength(18);

    const pinned = await pinnedCanonicalHost();
    const worker = new CompilerWorkerRuntime({
      resolveEntityReplayContext(transport) {
        return entityReplayContextIdentity(transport) ===
          entityReplayContextIdentity(pinned.entityReplayContext)
          ? { trustedEntityReplayContext: pinned.trustedEntityReplayContext }
          : undefined;
      },
    });
    const result = await worker.handleImport({
      ...request(1230),
      document: { text: documentText, format: 'json' },
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'native-parameter-matrix.factorio.ts',
    });

    expect(result.result.state).toBe('verified');
    if (result.result.state !== 'verified') {
      throw new Error(
        `Expected verified parameter matrix import: ${JSON.stringify(result.result)}`,
      );
    }
    expect(result.result.verification).toMatchObject({
      state: 'verified',
      entityCount: 39,
      networkCount: 96,
    });
    expect(result.result.correspondence.entities).toHaveLength(39);
    expect(result.result.correspondence.networks).toHaveLength(24);
    expect(result.result.source.text.match(/\.at\(/g)).toHaveLength(39);
    expect(
      result.result.source.text.match(/import_network_\d+ \+= import_entity_\d+;/g),
    ).toHaveLength(18);
    expect(result.result.source.text).toContain('Signal("item","engine-unit","rare")');
    expect(result.result.source.text).toContain('Signal("item","engine-unit","normal")');
    expect(result.result.source.text).toContain('Signal("item","engine-unit","legendary")');
    for (const multiplier of [900001, 900002, 900003]) {
      expect(result.result.source.text).toContain(`multiplier: ${multiplier}`);
    }
    for (const x of [-16.5, -12.5, -4.5, 7.5, 17.5, -13, -1, 11]) {
      expect(result.result.source.text).toMatch(new RegExp(`\\.at\\(${x},`));
    }

    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const exchangeResult = await worker.handleImport({
      ...request(1231),
      document: { text: exchange, format: 'exchange' },
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'native-parameter-matrix.factorio.ts',
    });
    expect(exchangeResult.result.state).toBe('verified');
    if (exchangeResult.result.state !== 'verified') {
      throw new Error(
        `Expected verified parameter matrix exchange import: ${JSON.stringify(exchangeResult.result)}`,
      );
    }
    expect(exchangeResult.result.source.text).toBe(result.result.source.text);
    expect(exchangeResult.result.correspondence).toEqual(result.result.correspondence);
    expect(exchangeResult.result.verification).toEqual(result.result.verification);
  });

  test('reconstructs captured stack-size and fixed-quality roles through JSON and exchange', async () => {
    const documentText = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const pinned = await pinnedCanonicalHost();
    const worker = new CompilerWorkerRuntime({
      resolveEntityReplayContext(transport) {
        return entityReplayContextIdentity(transport) ===
          entityReplayContextIdentity(pinned.entityReplayContext)
          ? { trustedEntityReplayContext: pinned.trustedEntityReplayContext }
          : undefined;
      },
    });
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const assertReconstruction = (result: any) => {
      expect(result.state).toBe('verified');
      if (result.state !== 'verified') {
        throw new Error(`Expected verified stack-quality import: ${JSON.stringify(result)}`);
      }
      expect(result.verification).toMatchObject({ state: 'verified', entityCount: 16 });
      expect(result.correspondence.entities).toHaveLength(16);
      expect(result.source.text.match(/\.at\(/g)).toHaveLength(16);
      expect(result.source.text.match(/import_network_\d+ \+= import_entity_\d+;/g)).toHaveLength(
        7,
      );
      expect(result.source.text).toContain('Signal("item","engine-unit","rare")');
      expect(result.source.text).toContain('Signal("item","engine-unit","normal")');
      expect(result.source.text).toContain('Signal("item","engine-unit","legendary")');
      expect(result.source.text).toContain('.at(-13,2.5,4)');

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceCompilation.compileSourceProgram
      >;
      expect(
        compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
      ).toEqual([]);
      const ir = compilation.resolvedCircuit?.ir;
      if (ir === undefined)
        throw new Error('Expected the captured stack-quality placement to compile.');
      expect(ir.entities).toHaveLength(16);
      const constantValues = ir.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.config.configuration !== undefined
          ? producer.config.configuration.sections.flatMap((section) =>
              section.filters.map(({ value }) => value),
            )
          : [],
      );
      expect(constantValues).toEqual(expect.arrayContaining([4, 50, 203]));
      const arithmeticValues = ir.producers.flatMap((producer) =>
        producer.kind === 'arithmetic' && producer.config.right.kind === 'constant'
          ? [producer.config.right.value]
          : [],
      );
      expect(arithmeticValues).toContain(50);
      const deciderValues = ir.producers.flatMap((producer) => {
        if (producer.kind !== 'decider' || producer.config.condition.kind !== 'compare') return [];
        const condition =
          producer.config.condition.right.kind === 'constant'
            ? [producer.config.condition.right.value]
            : [];
        return [
          ...condition,
          ...producer.config.outputs.flatMap((row) => (row.mode === 'constant' ? [row.value] : [])),
          ...(producer.config.elseOutputs ?? []).flatMap((row) =>
            row.mode === 'constant' ? [row.value] : [],
          ),
        ];
      });
      expect(deciderValues).toEqual(expect.arrayContaining([50, 203]));
      const selectors = ir.producers.filter((producer) => producer.kind === 'selector');
      expect(selectors.map(({ config }) => config.operation).sort()).toEqual([
        'count',
        'select',
        'select',
      ]);
      expect(
        selectors.flatMap((producer) =>
          producer.config.operation === 'select' ? [producer.config.index] : [],
        ),
      ).toEqual(expect.arrayContaining([203]));
    };

    const requestBase = {
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'native-stack-quality.factorio.ts',
    };
    const jsonResult = await worker.handleImport({
      ...request(1280),
      ...requestBase,
      document: { text: documentText, format: 'json' },
    });
    assertReconstruction(jsonResult.result);
    if (jsonResult.result.state !== 'verified') {
      throw new Error('Expected verified stack-quality JSON import.');
    }

    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const exchangeResult = await worker.handleImport({
      ...request(1281),
      ...requestBase,
      document: { text: exchange, format: 'exchange' },
    });
    assertReconstruction(exchangeResult.result);
    if (exchangeResult.result.state !== 'verified') {
      throw new Error('Expected verified stack-quality exchange import.');
    }
    expect(exchangeResult.result.source.text).toBe(jsonResult.result.source.text);
    expect(exchangeResult.result.correspondence).toEqual(jsonResult.result.correspondence);
    expect(exchangeResult.result.verification).toEqual(jsonResult.result.verification);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('reconstructs the native formula-retention placement without changing its input', async () => {
    const documentText = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-formula-retention-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const originalDocument = JSON.parse(documentText);
    const pinned = await pinnedCanonicalHost();
    const worker = new CompilerWorkerRuntime({
      resolveEntityReplayContext(transport) {
        return entityReplayContextIdentity(transport) ===
          entityReplayContextIdentity(pinned.entityReplayContext)
          ? { trustedEntityReplayContext: pinned.trustedEntityReplayContext }
          : undefined;
      },
    });
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const requestBase = {
      prototypeProfile: {
        source: pinned.providerSource,
        assetManifest: pinned.assetManifest,
        expectedIdentity: pinned.prototypes.identity,
      },
      entityReplayContext: pinned.entityReplayContext,
      sourcePath: 'native-formula-retention.factorio.ts',
    };
    const assertReconstruction = (result: any) => {
      expect(result.state).toBe('verified');
      if (result.state !== 'verified') {
        throw new Error(`Expected verified native placement import: ${JSON.stringify(result)}`);
      }
      expect(result.verification).toMatchObject({ state: 'verified', entityCount: 1 });
      expect(result.correspondence.entities).toEqual([
        expect.objectContaining({ entityNumber: 1, family: 'constant' }),
      ]);
      expect(result.source.text).toContain('Signal("virtual","signal-A","normal")');
      expect(result.source.text).toContain('Signal("virtual","signal-F","normal")');

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceCompilation.compileSourceProgram
      >;
      const ir = compilation.resolvedCircuit?.ir;
      if (ir === undefined) throw new Error('Expected the placed Constant to compile.');
      const filters = ir.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.config.configuration !== undefined
          ? producer.config.configuration.sections.flatMap((section) =>
              section.filters.flatMap((filter) =>
                filter.signal === undefined
                  ? []
                  : [[filter.signal.type, filter.signal.name, filter.signal.quality, filter.value]],
              ),
            )
          : [],
      );
      expect(filters).toEqual([
        ['virtual', 'signal-A', 'normal', 4],
        ['virtual', 'signal-B', 'normal', 7],
        ['virtual', 'signal-C', 'normal', 11],
        ['virtual', 'signal-D', 'normal', 4],
        ['virtual', 'signal-E', 'normal', 22],
        ['virtual', 'signal-F', 'normal', 913579],
      ]);
    };

    const jsonResult = await worker.handleImport({
      ...request(1282),
      ...requestBase,
      document: { text: documentText, format: 'json' },
    });
    assertReconstruction(jsonResult.result);
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const exchangeResult = await worker.handleImport({
      ...request(1283),
      ...requestBase,
      document: { text: exchange, format: 'exchange' },
    });
    assertReconstruction(exchangeResult.result);
    if (jsonResult.result.state !== 'verified' || exchangeResult.result.state !== 'verified') {
      throw new Error('Expected both native placement formats to verify.');
    }
    expect(exchangeResult.result.source.text).toBe(jsonResult.result.source.text);
    expect(exchangeResult.result.correspondence).toEqual(jsonResult.result.correspondence);
    expect(exchangeResult.result.verification).toEqual(jsonResult.result.verification);
    expect(JSON.parse(documentText)).toEqual(originalDocument);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('imports native-derived Constant defaults from JSON and exchange', async () => {
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = runtime();
    const documentText = nativeConstantDefaultsDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const json = await worker.handleImport({
      ...request(1080),
      document: { text: documentText, format: 'json' },
      sourcePath: 'native-constant.factorio.ts',
    });

    expect(json.result.state).toBe('verified');
    if (json.result.state !== 'verified') {
      throw new Error('Expected verified native-derived Constant JSON import.');
    }
    expect(json.result).toMatchObject({
      verification: { state: 'verified', entityCount: 1 },
      correspondence: { entities: [{ entityNumber: 73, family: 'constant' }] },
      source: {
        text: expect.stringContaining('Constant({\n  isOn: true,\n  sections: ['),
      },
    });
    expect(json.result.source.text).toContain('Signal("virtual","signal-A","normal")');
    expect(json.result.source.text).toContain('value: 16');
    expect(json.result.source.text).toContain('Signal("virtual","signal-B","normal")');
    expect(json.result.source.text).toContain('value: 2');
    expect(json.result.source.text).toContain('.at(0.5,0.5,4);');

    const encoded = await worker.handleImport({
      ...request(1081),
      document: { text: exchange, format: 'exchange' },
      sourcePath: 'native-constant.factorio.ts',
      prototypeProfile: { identity: json.prototypeEnvironment!.identity },
    });
    expect(encoded.result.state).toBe('verified');
    if (encoded.result.state !== 'verified') {
      throw new Error('Expected verified native-derived Constant exchange import.');
    }
    expect(encoded.result.source).toEqual(json.result.source);
    expect(encoded.result.correspondence).toEqual(json.result.correspondence);
    expect(encoded.result.verification).toEqual(json.result.verification);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('uses default provisioning with the builtin asset and reuses its identity reference', async () => {
    const [source, assetManifest] = await Promise.all([
      readFile(
        new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);
    const load = vi.spyOn(prototypeApi, 'loadPrototypeAsset');
    const worker = new CompilerWorkerRuntime();
    const documentText = builtinBlueprintDocument();
    const first = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 99,
      document: { text: documentText },
      sourcePath: 'main.factorio.ts',
      prototypeProfile: { kind: 'builtin', source, assetManifest },
    });

    expect(first.result.state).toBe('verified');
    expect(first.result).toMatchObject({
      state: 'verified',
      verification: { state: 'verified', entityCount: 2 },
      correspondence: { entities: [{ entityNumber: 400 }, { entityNumber: 11 }] },
    });
    if (first.result.state !== 'verified') throw new Error('Expected default-provisioned import.');
    expect(first.result.source.text).toContain('= Constant(');
    expect(first.result.source.text).toContain('= Arithmetic(');
    expect(first.result.source.path).toBe('main.factorio.ts');
    expect(first.prototypeEnvironment?.identity).toBeDefined();

    const second = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 100,
      document: { text: documentText },
      sourcePath: 'main.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: first.prototypeEnvironment!.identity },
    });

    expect(second.result.state).toBe('verified');
    expect(second.prototypeEnvironment?.identity).toBe(first.prototypeEnvironment?.identity);
    expect(load).toHaveBeenCalledOnce();
  });

  test('preserves the complete circuit and copper edge set through actual Worker JSON and padded exchange imports', async () => {
    const [source, assetManifest] = await Promise.all([
      readFile(
        new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);
    const document = physicalWireMatrixDocument();
    const documentText = JSON.stringify(document);
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const worker = new CompilerWorkerRuntime();
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');

    for (const [revision, payload, format] of [
      [1108, documentText, 'json'],
      [1109, `${exchange}\n \t`, 'exchange'],
    ] as const) {
      const response = await worker.handleImport({
        kind: 'import-blueprint',
        revision,
        document: { text: payload, format },
        sourcePath: `physical-wire-matrix-${format}.factorio.ts`,
        prototypeProfile: { kind: 'builtin', source, assetManifest },
      });
      expect(structuredClone(response)).toEqual(response);
      expect(response.result.state, JSON.stringify(response.result)).toBe('verified');
      if (response.result.state !== 'verified') {
        throw new Error(`Expected verified ${format} Worker import.`);
      }
      expect(response.result.verification).toMatchObject({
        state: 'verified',
        entityCount: 9,
      });
      expect(response.result.correspondence.wires).toHaveLength(document.blueprint.wires.length);
      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceCompilation.compileSourceProgram
      >;
      expect(
        compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
      ).toEqual([]);
      if (compilation.resolvedCircuit === undefined) {
        throw new Error('Expected the Worker import to compile a resolved circuit.');
      }
      assertNativeWireTopology(
        document.blueprint.wires,
        response.result.correspondence,
        compilation.resolvedCircuit.ir,
      );
    }
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('imports canonical Decider JSON and exchange through ordinary builtin provisioning', async () => {
    const [source, assetManifest] = await Promise.all([
      readFile(
        new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);
    const load = vi.spyOn(prototypeApi, 'loadPrototypeAsset');
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = new CompilerWorkerRuntime();
    const documentText = builtinDeciderBlueprintDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const json = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1090,
      document: { text: documentText, format: 'json' },
      sourcePath: 'decider.factorio.ts',
      prototypeProfile: { kind: 'builtin', source, assetManifest },
    });

    expect(json.result.state).toBe('verified');
    if (json.result.state !== 'verified') throw new Error('Expected builtin Decider JSON import.');
    expect(structuredClone(json)).toEqual(json);
    expect(json.result).toMatchObject({
      verification: { state: 'verified', entityCount: 1 },
      correspondence: { entities: [{ entityNumber: 42, family: 'decider' }] },
    });
    expect(json.result.source.text).toContain('= Decider(');
    expect(json.result).not.toHaveProperty('diagnosticContext');

    const encoded = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1091,
      document: { text: exchange, format: 'exchange' },
      sourcePath: 'decider.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: json.prototypeEnvironment!.identity },
    });
    expect(encoded.result.state).toBe('verified');
    if (encoded.result.state !== 'verified') {
      throw new Error('Expected builtin Decider exchange import.');
    }
    expect(structuredClone(encoded)).toEqual(encoded);
    expect(encoded.result.source).toEqual(json.result.source);
    expect(encoded.result.correspondence).toEqual(json.result.correspondence);
    expect(encoded.prototypeEnvironment?.identity).toBe(json.prototypeEnvironment?.identity);

    const omittedDefaults = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1092,
      document: {
        text: builtinDeciderBlueprintDocument({ omittedDefaults: true }),
        format: 'json',
      },
      sourcePath: 'decider-defaults.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: json.prototypeEnvironment!.identity },
    });
    expect(structuredClone(omittedDefaults)).toEqual(omittedDefaults);
    expect(omittedDefaults.result).toMatchObject({
      state: 'verified',
      verification: { state: 'verified', entityCount: 1 },
      source: { text: expect.stringContaining('import_entity_1.at(0,0,0);') },
    });
    expect(omittedDefaults.result).not.toHaveProperty('diagnosticContext');
    expect(JSON.stringify(omittedDefaults)).not.toContain('trustedEntityReplayContext');

    expect(load).toHaveBeenCalledOnce();
    expect(compile).toHaveBeenCalledTimes(3);
    expect(compile.mock.calls[0]?.[0]).toEqual(json.result.source);
    expect(compile.mock.calls[1]?.[0]).toEqual(encoded.result.source);
    if (omittedDefaults.result.state !== 'verified') {
      throw new Error('Expected omitted-default Decider import to verify.');
    }
    expect(compile.mock.calls[2]?.[0]).toEqual(omittedDefaults.result.source);
  });

  test('imports a packed-RGB Lamp in a mixed circuit through pinned JSON and whitespace-padded exchange', async () => {
    const pinned = await pinnedCanonicalHost();
    const documentText = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 10,
            name: 'constant-combinator',
            position: { x: 0, y: 0 },
            control_behavior: {
              is_on: true,
              sections: { sections: [] },
            },
          },
          {
            entity_number: 20,
            name: 'small-lamp',
            position: { x: 2, y: 1 },
            direction: 4,
            control_behavior: {
              color_mode: 2,
              use_colors: true,
              rgb_signal: { type: 'virtual', name: 'signal-A' },
              circuit_condition: {
                first_signal: { type: 'virtual', name: 'signal-A' },
                comparator: '>',
                constant: 0,
              },
            },
            items: [
              {
                id: { name: 'wood' },
                items: { in_inventory: [{ inventory: 1, stack: 1, count: 2 }] },
              },
            ],
          },
        ],
        wires: [[10, 1, 20, 1]],
      },
    });
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const paddedExchange = `\n  ${exchange}  \n`;
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = new CompilerWorkerRuntime({
      resolveEntityReplayContext(transport) {
        return entityReplayContextIdentity(transport) ===
          entityReplayContextIdentity(pinned.entityReplayContext)
          ? { trustedEntityReplayContext: pinned.trustedEntityReplayContext }
          : undefined;
      },
    });
    const requestFor = (revision: number, text: string, format: 'json' | 'exchange') =>
      ({
        ...request(revision),
        document: { text, format },
        prototypeProfile: {
          source: pinned.providerSource,
          assetManifest: pinned.assetManifest,
          expectedIdentity: pinned.prototypes.identity,
        },
        entityReplayContext: pinned.entityReplayContext,
        sourcePath: 'mixed-lamp.factorio.ts',
      }) as CompilerWorkerImportRequest;

    const json = await worker.handleImport(requestFor(1260, documentText, 'json'));
    expect(json.result.state, JSON.stringify(json.result)).toBe('verified');
    if (json.result.state !== 'verified') throw new Error('Expected mixed Lamp JSON import.');
    expect(json.result).toMatchObject({
      verification: { state: 'verified', entityCount: 2, networkCount: 2 },
      correspondence: {
        entities: [
          { entityNumber: 10, family: 'constant' },
          { entityNumber: 20, family: 'ordinary', name: 'import_entity_2' },
        ],
      },
    });
    expect(json.result.source.text).toContain('["color_mode"]: 2');
    expect(json.result.source.text).toContain(
      'Entity("small-lamp", {\n  ["control_behavior"]: {\n    ["color_mode"]: 2,',
    );
    expect(json.result.source.text).toContain('["inventory"]: 1');
    expect(json.result.source.text).toContain('import_entity_2(import_network_1);');
    expect(json.result.source.text).not.toContain('raw: {');
    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceCompilation.compileSourceProgram
    >;
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(2);
    expect(compilation.resolvedCircuit?.ir.producers).toHaveLength(1);
    const lampEntity = compilation.resolvedCircuit?.ir.entities.find(
      ({ profile }) => profile.prototypeKey === 'entity:small-lamp',
    );
    if (lampEntity?.configuration?.mode !== 'raw') {
      throw new Error('Expected the checked Lamp configuration to project exactly.');
    }
    expect(lampEntity.configuration.payload).toEqual({
      control_behavior: {
        color_mode: 2,
        use_colors: true,
        rgb_signal: { type: 'virtual', name: 'signal-A' },
        circuit_condition: {
          first_signal: { type: 'virtual', name: 'signal-A' },
          comparator: '>',
          constant: 0,
        },
      },
      items: [
        {
          id: { name: 'wood' },
          items: { in_inventory: [{ inventory: 1, stack: 1, count: 2 }] },
        },
      ],
    });

    const encoded = await worker.handleImport(requestFor(1261, paddedExchange, 'exchange'));
    expect(encoded.result.state, JSON.stringify(encoded.result)).toBe('verified');
    if (encoded.result.state !== 'verified')
      throw new Error('Expected mixed Lamp exchange import.');
    expect(encoded.result.source.text).toBe(json.result.source.text);
    expect(encoded.result.correspondence.networks).toEqual(json.result.correspondence.networks);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(compile.mock.calls[0]?.[0]).toEqual(json.result.source);
    expect(compile.mock.calls[1]?.[0]).toEqual(encoded.result.source);

    const unknownFieldText = documentText.replace(
      '"direction":4,',
      '"direction":4,"definitely_not_a_blueprint_field":true,',
    );
    const unknownField = await worker.handleImport(requestFor(1262, unknownFieldText, 'json'));
    expect(unknownField.result.state).toBe('verified');
    if (unknownField.result.state !== 'verified') {
      throw new Error('Expected unknown ordinary configuration to be preserved as raw.');
    }
    expect(unknownField.result.source.text).toContain('raw: {');
    expect(unknownField.result.source.text).toContain('["definitely_not_a_blueprint_field"]: true');

    const unsupportedText = documentText.replace('[10,1,20,1]', '[10,1,20,7]');
    const unsupported = await worker.handleImport(requestFor(1263, unsupportedText, 'json'));
    expect(unsupported.result.state).toBe('blocked');
    expect(unsupported.result).not.toHaveProperty('source');
    expect(unsupported.result.diagnostics).toContainEqual(
      expect.objectContaining({ path: '$.blueprint.wires[0][3]' }),
    );
    expect(compile).toHaveBeenCalledTimes(3);
  });

  test('imports documented Arithmetic defaults through JSON and exchange with exact topology', async () => {
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = runtime();
    const documentText = arithmeticDefaultsBlueprintDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const json = await worker.handleImport(formattedRequest(1110, documentText, 'json'));
    const encoded = await worker.handleImport(formattedRequest(1111, exchange, 'exchange'));

    for (const response of [json, encoded]) {
      expect(response.result.state).toBe('verified');
      if (response.result.state !== 'verified') {
        throw new Error(
          `Expected verified Arithmetic defaults: ${JSON.stringify(response.result)}`,
        );
      }
      expect(response.result.verification).toMatchObject({ state: 'verified', entityCount: 4 });
      expect(
        response.result.correspondence.entities.map(({ entityNumber, family }) => [
          entityNumber,
          family,
        ]),
      ).toEqual([
        [1, 'constant'],
        [2, 'constant'],
        [10, 'arithmetic'],
        [11, 'arithmetic'],
      ]);
      expect(
        response.result.source.text.match(/operation:\s*"multiply",\s*right:\s*0/g),
      ).toHaveLength(2);
    }
    if (json.result.state !== 'verified' || encoded.result.state !== 'verified') {
      throw new Error('Expected both Arithmetic JSON and exchange imports to verify.');
    }
    expect(encoded.result.source).toEqual(json.result.source);
    expect(encoded.result.correspondence).toEqual(json.result.correspondence);
    expect(encoded.result.verification).toEqual(json.result.verification);

    for (const { value } of compile.mock.results) {
      const ir = (value as ReturnType<typeof sourceCompilation.compileSourceProgram>)
        .resolvedCircuit?.ir;
      expect(ir?.entities).toHaveLength(4);
      expect(ir?.entities.map(({ placement }) => placement)).toEqual([
        { x: 0, y: 0, direction: 4 },
        { x: 0, y: 2, direction: 8 },
        { x: 3, y: 1, direction: 4 },
        { x: 6, y: 1, direction: 8 },
      ]);
      const producers = ir?.producers.filter((producer) => producer.kind === 'arithmetic');
      expect(producers).toHaveLength(2);
      const first = producers?.[0];
      const second = producers?.[1];
      if (first?.kind !== 'arithmetic' || second?.kind !== 'arithmetic') {
        throw new Error('Expected both reconstructed Arithmetic producers.');
      }
      expect(first.config).toMatchObject({
        operation: 'multiply',
        left: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        right: { kind: 'constant', value: 0 },
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-B' } },
      });
      expect(second.config).toMatchObject({
        operation: 'multiply',
        left: { kind: 'signal', signal: { type: 'virtual', name: 'signal-B' } },
        right: { kind: 'constant', value: 0 },
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-C' } },
      });
      const firstInput = first.config.left;
      const secondInput = second.config.left;
      if (
        firstInput.kind !== 'signal' ||
        firstInput.refKind !== 'pair' ||
        secondInput.kind !== 'signal' ||
        secondInput.refKind !== 'pair'
      ) {
        throw new Error('Expected both defaulted Signal reads to use paired input Networks.');
      }
      expect(first.destinations).toContain(secondInput.networks[0]);
      expect(
        firstInput.networks.map((network) => ir?.networks.find(({ id }) => id === network)?.color),
      ).toEqual(['red', 'green']);
      expect(ir?.networks.find(({ id }) => id === secondInput.networks[0])?.color).toBe('red');
    }

    const malformedText = documentText.replace(
      '"arithmetic_conditions":{"first_signal"',
      '"arithmetic_conditions":{"operation":null,"first_signal"',
    );
    const malformed = await worker.handleImport(formattedRequest(1112, malformedText, 'json'));
    expect(malformed.result).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          category: 'unsupported-arithmetic-configuration',
          path: '$.blueprint.entities[2].control_behavior.arithmetic_conditions.operation',
        }),
      ],
    });
    expect(malformed.result).not.toHaveProperty('source');
    expect(malformed.result).not.toHaveProperty('correspondence');
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('imports Selector JSON and exchange through ordinary builtin provisioning', async () => {
    const [source, assetManifest] = await Promise.all([
      readFile(
        new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);
    const load = vi.spyOn(prototypeApi, 'loadPrototypeAsset');
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = new CompilerWorkerRuntime();
    const documentText = builtinSelectorBlueprintDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const json = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1093,
      document: { text: documentText, format: 'json' },
      sourcePath: 'selector.factorio.ts',
      prototypeProfile: { kind: 'builtin', source, assetManifest },
    });

    expect(json.result.state).toBe('verified');
    if (json.result.state !== 'verified') {
      throw new Error(
        `Expected ordinary builtin Selector import; got ${JSON.stringify(json.result)}`,
      );
    }
    const verifiedJson = json.result;
    expect(structuredClone(json)).toEqual(json);
    expect(verifiedJson).toMatchObject({
      verification: { state: 'verified', entityCount: 3 },
      correspondence: {
        entities: [
          { entityNumber: 10, family: 'selector' },
          { entityNumber: 11, family: 'selector', attachmentSpans: [] },
          { entityNumber: 12, family: 'selector', attachmentSpans: [] },
        ],
      },
    });
    expect(verifiedJson.source.text.match(/Selector\(/g)).toHaveLength(3);
    expect(verifiedJson.source.text).toContain('signal-index');
    expect(verifiedJson.source.text).toContain('iron-plate');
    expect(verifiedJson.source.text).toContain('copper-plate');
    const unwiredCount = verifiedJson.correspondence.entities.find(
      ({ entityNumber }) => entityNumber === 12,
    );
    if (unwiredCount === undefined) throw new Error('Expected the fully unwired Count.');
    const countSource = verifiedJson.source.text.slice(
      unwiredCount.constructionSpan.start,
      unwiredCount.constructionSpan.end,
    );
    const inputPair = countSource.match(
      /input:\s*pair\((import_network_\d+),(import_network_\d+)\)/,
    );
    if (inputPair === null) throw new Error('Expected both reconstructed Count input lanes.');
    const inputLaneColors = inputPair.slice(1).map((networkName) => {
      const row = verifiedJson.correspondence.networks.find(({ name }) => name === networkName);
      if (row === undefined) throw new Error(`Missing source correspondence for ${networkName}.`);
      const declaration = verifiedJson.source.text.slice(
        row.declarationSpan.start,
        row.declarationSpan.end,
      );
      return declaration.match(/Network<([RG])>/)?.[1];
    });
    expect(inputLaneColors).toEqual(['R', 'G']);
    expect(verifiedJson).not.toHaveProperty('diagnosticContext');

    const encoded = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1094,
      document: { text: exchange, format: 'exchange' },
      sourcePath: 'selector.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: json.prototypeEnvironment!.identity },
    });
    expect(encoded.result.state).toBe('verified');
    if (encoded.result.state !== 'verified') {
      throw new Error('Expected ordinary builtin Selector exchange import.');
    }
    expect(structuredClone(encoded)).toEqual(encoded);
    expect(encoded.result.source).toEqual(json.result.source);
    expect(encoded.result.correspondence).toEqual(json.result.correspondence);
    expect(encoded.prototypeEnvironment?.identity).toBe(json.prototypeEnvironment?.identity);

    const unsupportedDocument = documentText.replace(
      '"select_max":true',
      '"select_max":true,"select_highest_quality":true',
    );
    const refusal = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1095,
      document: { text: unsupportedDocument, format: 'json' },
      sourcePath: 'selector-refused.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: json.prototypeEnvironment!.identity },
    });
    expect(structuredClone(refusal)).toEqual(refusal);
    expect(refusal.result).toMatchObject({
      state: 'blocked',
      diagnostics: [
        expect.objectContaining({
          category: 'unsupported-selector-configuration',
          path: '$.blueprint.entities[0].control_behavior.select_highest_quality',
        }),
      ],
    });
    expect(refusal.result).not.toHaveProperty('source');
    expect(refusal.result).not.toHaveProperty('correspondence');
    expect(refusal.result).not.toHaveProperty('diagnosticContext');
    expect(JSON.stringify(refusal)).not.toContain('trustedEntityReplayContext');
    expect(JSON.stringify(refusal)).not.toContain('entityPrototypeResolver');

    expect(load).toHaveBeenCalledOnce();
    expect(compile).toHaveBeenCalledTimes(2);
    expect(compile.mock.calls[0]?.[0]).toEqual(json.result.source);
    expect(compile.mock.calls[1]?.[0]).toEqual(encoded.result.source);
  });

  test('imports documented Selector defaults through JSON and exchange with exact source topology', async () => {
    const [source, assetManifest] = await Promise.all([
      readFile(
        new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = new CompilerWorkerRuntime();
    const documentText = selectorDefaultsBlueprintDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(documentText),
    );
    const json = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1100,
      document: { text: documentText, format: 'json' },
      sourcePath: 'selector-defaults.factorio.ts',
      prototypeProfile: { kind: 'builtin', source, assetManifest },
    });
    const encoded = await worker.handleImport({
      kind: 'import-blueprint',
      revision: 1101,
      document: { text: exchange, format: 'exchange' },
      sourcePath: 'selector-defaults.factorio.ts',
      prototypeProfile: { kind: 'builtin', identity: json.prototypeEnvironment!.identity },
    });

    for (const response of [json, encoded]) {
      expect(response.result.state).toBe('verified');
      if (response.result.state !== 'verified') {
        throw new Error(`Expected verified Selector defaults: ${JSON.stringify(response.result)}`);
      }
      expect(response.result.verification).toMatchObject({ state: 'verified', entityCount: 3 });
      expect(
        response.result.correspondence.entities.map(({ entityNumber, family }) => [
          entityNumber,
          family,
        ]),
      ).toEqual([
        [20, 'selector'],
        [21, 'selector'],
        [22, 'selector'],
      ]);
      expect(response.result.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*true,\s*index:\s*7/,
      );
      expect(response.result.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*false,\s*index:\s*Signal\("item","signal-index"\)/,
      );
      expect(response.result.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*true,\s*index:\s*0/,
      );
      expect(response.result.source.text).not.toContain('index_comparator');
    }
    if (json.result.state !== 'verified' || encoded.result.state !== 'verified') {
      throw new Error('Expected both JSON and exchange Selector imports to verify.');
    }
    expect(encoded.result).toMatchObject({
      source: json.result.source,
      correspondence: json.result.correspondence,
      verification: json.result.verification,
    });

    const compiled = compile.mock.results.map(
      ({ value }) => value as ReturnType<typeof sourceCompilation.compileSourceProgram>,
    );
    for (const result of compiled) {
      const ir = result.resolvedCircuit?.ir;
      expect(ir?.entities).toHaveLength(3);
      expect(ir?.entities.map(({ placement }) => placement)).toEqual([
        { x: 2, y: 3, direction: 4 },
        { x: 5, y: 7, direction: 8 },
        { x: 9, y: 1, direction: 0 },
      ]);
      expect(ir?.entities.map(({ configuration }) => configuration)).toMatchObject([
        { mode: 'selector', operation: 'select', selectMax: true, index: 7 },
        {
          mode: 'selector',
          operation: 'select',
          selectMax: false,
          index: { type: 'item', name: 'signal-index' },
        },
        { mode: 'selector', operation: 'select', selectMax: true, index: 0 },
      ]);
      const producers = ir?.producers.filter((producer) => producer.kind === 'selector');
      expect(producers).toHaveLength(3);
      const first = producers?.[0];
      const second = producers?.[1];
      const third = producers?.[2];
      if (first?.kind !== 'selector' || second?.kind !== 'selector' || third?.kind !== 'selector') {
        throw new Error('Expected three reconstructed Select producers with paired inputs.');
      }
      const secondInput = second.config.input;
      const thirdInput = third.config.input;
      if (secondInput.refKind !== 'pair' || thirdInput.refKind !== 'pair') {
        throw new Error('Expected paired red and green Selector inputs.');
      }
      expect(first.destinations).toContain(secondInput.networks[0]);
      expect(second.destinations).toContain(thirdInput.networks[0]);
      expect(ir?.networks.find(({ id }) => id === secondInput.networks[0])?.color).toBe('red');
    }
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('uses one host import and one real source compilation for canonical synthetic data', async () => {
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
    const input = request(100);
    const response = await runtime().handleImport(input);

    expect(importCore).toHaveBeenCalledOnce();
    expect(importCore).toHaveBeenCalledWith(
      input.document.text,
      { path: input.sourcePath },
      expect.objectContaining({
        trustedEntityReplayContext: host.trustedEntityReplayContext,
        prototypes: expect.objectContaining({ identity: host.identity }),
      }),
    );
    expect(compile).toHaveBeenCalledOnce();
    expect(compile.mock.calls[0]?.[0]).toMatchObject({ path: input.sourcePath });
    expect(load).toHaveBeenCalledOnce();
    expect(structuredClone(response)).toEqual(response);
    expect(response).toMatchObject({
      kind: 'blueprint-imported',
      revision: 100,
      prototypeEnvironment: { identity: host.identity },
      result: {
        state: 'verified',
        verification: { state: 'verified', entityCount: 4 },
        correspondence: {
          entities: [
            { entityNumber: 12 },
            { entityNumber: 400 },
            { entityNumber: 11 },
            { entityNumber: 13 },
          ],
        },
      },
    });
    if (response.result.state !== 'verified') throw new Error('Expected verified import.');
    expect(response.result.source.text).toContain('Each(');
    expect(response.result.source.text).toContain('at(8,-1,15)');
    expect(response.result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
    expect(response.result).not.toHaveProperty('diagnosticContext');
    expect(JSON.stringify(response)).not.toContain('trustedEntityReplayContext');
  });

  test('imports and round-trips sparse Constant slots through Worker while refusing malformed variants', async () => {
    const worker = runtime();
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const imported = await worker.handleImport(
      request(2681, {
        document: { text: sparseConstantMixedBlueprintDocument(), format: 'json' },
        sourcePath: 'sparse-constant.factorio.ts',
      }),
    );

    expect(structuredClone(imported)).toEqual(imported);
    expect(imported.result).toMatchObject({
      state: 'verified',
      verification: { state: 'verified', entityCount: 3 },
      correspondence: {
        entities: [
          { entityNumber: 1, family: 'ordinary', configurationRepresentation: 'raw' },
          { entityNumber: 2, family: 'constant' },
          { entityNumber: 3, family: 'arithmetic' },
        ],
      },
    });
    expect(imported.result.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'structural-configuration-preserved' }),
    );
    if (imported.result.state !== 'verified') {
      throw new Error(`Expected Worker sparse import: ${JSON.stringify(imported.result)}`);
    }
    expect(imported.result.source.text).toContain('["index"]: 4');

    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceCompilation.compileSourceProgram
    >;
    if (compilation.resolvedCircuit === undefined) {
      throw new Error('Expected the Worker import to compile a resolved circuit.');
    }
    expect(compilation.resolvedCircuit.ir.entities).toHaveLength(3);
    expect(compilation.resolvedCircuit.ir.producers).toHaveLength(2);
    const exported = generateBlueprintJsonProjection(compilation.resolvedCircuit.ir, {
      label: 'Worker sparse Constant import',
    });
    const nativeSparse = exported.blueprint.blueprint.entities.find(
      (entity) =>
        entity.name === 'constant-combinator' &&
        JSON.stringify(entity.position) === JSON.stringify({ x: 2.5, y: 3.5 }),
    );
    expect(nativeSparse?.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { index: 1, name: 'iron-plate', count: 5 },
              { index: 4, name: 'copper-plate', count: 9 },
            ],
          },
        ],
      },
    });
    expect(exported.blueprint.blueprint.wires).toHaveLength(1);

    const reimported = await worker.handleImport(
      request(2682, {
        document: { text: JSON.stringify(exported.blueprint), format: 'json' },
        sourcePath: 'sparse-constant-roundtrip.factorio.ts',
        prototypeProfile: { identity: host.identity },
      }),
    );
    expect(reimported.result.state).toBe('verified');
    if (reimported.result.state !== 'verified') {
      throw new Error('Expected Worker re-analysis of the exported blueprint.');
    }
    expect(reimported.result.correspondence.entities).toContainEqual(
      expect.objectContaining({ family: 'ordinary', configurationRepresentation: 'raw' }),
    );
    expect(reimported.result.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'structural-configuration-preserved' }),
    );

    const refusals = [
      {
        options: { incidentWire: true },
        path: '$.blueprint.wires[1][1]',
        category: 'unsupported-canonical-family',
      },
      {
        options: { duplicateSlot: true },
        path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1].index',
        category: 'unsupported-constant-configuration',
      },
      {
        options: { malformedAfterGap: true },
        path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1].quality',
        category: 'unsupported-constant-configuration',
      },
    ] as const;
    for (const [index, refusal] of refusals.entries()) {
      const blocked = await worker.handleImport(
        request(2683 + index, {
          document: {
            text: sparseConstantMixedBlueprintDocument(refusal.options),
            format: 'json',
          },
          sourcePath: `sparse-constant-refusal-${index}.factorio.ts`,
        }),
      );
      expect(structuredClone(blocked)).toEqual(blocked);
      expect(blocked.result).toMatchObject({
        state: 'blocked',
        diagnostics: [expect.objectContaining({ category: refusal.category, path: refusal.path })],
      });
      expect(blocked.result).not.toHaveProperty('source');
    }
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('uses the same Worker cache for source then explicit identity reference', async () => {
    const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
    const worker = runtime();
    const first = await worker.handleImport(request(101));
    const second = await worker.handleImport(
      request(102, { prototypeProfile: { identity: host.identity } }),
    );

    expect(first.result.state).toBe('verified');
    expect(second.result.state).toBe('verified');
    expect(load).toHaveBeenCalledOnce();
  });

  test('returns one blocked response for a missing profile cache entry', async () => {
    const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
    const response = await runtime().handleImport(
      request(103, { prototypeProfile: { identity: 'not-loaded' } }),
    );

    expect(load).not.toHaveBeenCalled();
    expect(response).toMatchObject({
      kind: 'blueprint-imported',
      revision: 103,
      result: { state: 'blocked', error: { code: 'WP1002' } },
    });
  });

  test('requires trusted authority even for an empty blueprint', async () => {
    const response = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 1031,
      document: { text: '{"blueprint":{"entities":[],"wires":[]}}' },
      sourcePath: 'virtual/empty.ts',
    });

    expect(structuredClone(response)).toEqual(response);
    expect(response.result).toMatchObject({
      state: 'blocked',
      diagnostics: [expect.objectContaining({ category: 'missing-trusted-context' })],
    });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
    expect(response.result).not.toHaveProperty('diagnosticContext');
  });

  test.each([
    {
      name: 'identity pin mismatch',
      profile: { source: host.databaseJson, expectedIdentity: 'wrong-identity' },
      code: 'WP1001',
    },
    {
      name: 'raw metadata and generated manifest conflict',
      profile: {
        source: host.databaseJson,
        factorioDumpMetadata: '{}',
        assetManifest: '{}',
      },
      code: 'WP1001',
    },
  ])('shares parse profile validation for $name', async ({ profile, code }) => {
    const response = await runtime().handleImport(request(104, { prototypeProfile: profile }));
    expect(response.result).toMatchObject({ state: 'blocked', error: { code } });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
  });

  test('rejects a mismatched host context without invoking import or provisioning unrelated authority', async () => {
    const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const entityReplayContext = {
      ...host.entityReplayContext,
      evidenceIdentity: 'different-evidence',
    };
    const response = await runtime().handleImport(request(105, { entityReplayContext }));

    expect(load).toHaveBeenCalledOnce();
    expect(importCore).not.toHaveBeenCalled();
    expect(response.result).toMatchObject({ state: 'blocked', error: { code: 'ER1001' } });
  });

  test.each([
    {
      name: 'unsupported root',
      text: '{"blueprint_book":{}}',
      path: '$.blueprint_book',
    },
    {
      name: 'unsupported outer field',
      text: '{"blueprint":{"entities":[],"wires":[],"extra":true}}',
      path: '$.blueprint.extra',
    },
  ])('projects $name refusals without usable partial output', async ({ text, path }) => {
    const response = await runtime().handleImport(request(106, { document: { text } }));
    expect(structuredClone(response)).toEqual(response);
    expect(response.result).toMatchObject({
      state: 'blocked',
      diagnostics: [expect.objectContaining({ path })],
    });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
    expect(response.result).not.toHaveProperty('diagnosticContext');
    expect(JSON.stringify(response)).not.toContain('diagnosticContext');
  });

  test('preserves native mismatch paths and generated locations while withholding failed source', async () => {
    const text = blueprintDocument('0.5').replace('"multiplier":0.5', '"multiplier":-0');
    const response = await runtime().handleImport(
      request(107, { document: { text }, sourcePath: 'virtual/negative-zero.ts' }),
    );
    const diagnostic = response.result.diagnostics.find(
      (entry) => 'category' in entry && entry.category === 'source-verification-mismatch',
    );

    expect(response.result.state).toBe('blocked');
    expect(diagnostic).toMatchObject({
      path: '$.blueprint.entities[1]',
      generatedLocation: {
        path: 'virtual/negative-zero.ts',
        start: { line: expect.any(Number), column: expect.any(Number) },
        end: { line: expect.any(Number), column: expect.any(Number) },
      },
    });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
    expect(response.result.diagnostics).not.toContainEqual(
      expect.objectContaining({ text: expect.any(String) }),
    );
  });

  test.each([
    {
      name: 'revision',
      patch: { revision: -1 },
      path: '$.revision',
    },
    {
      name: 'document text',
      patch: { document: { text: 3 } },
      path: '$.document.text',
    },
    {
      name: 'source path',
      patch: { sourcePath: '  ' },
      path: '$.sourcePath',
    },
  ])('validates malformed $name before provider loading', async ({ patch, path }) => {
    const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
    const response = await runtime().handleImport({ ...request(108), ...patch } as never);

    expect(load).not.toHaveBeenCalled();
    expect(response.result).toMatchObject({
      state: 'blocked',
      error: { code: 'WP1009', path },
    });
  });

  test.each([
    ['unknown', 'gzip'],
    ['null', null],
    ['number', 1],
    ['undefined', undefined],
  ])(
    'rejects an explicitly supplied %s document format before provider loading',
    async (_name, value) => {
      const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
      const base = request(1081);
      const document: Record<string, unknown> = { text: base.document.text, format: value };
      const response = await runtime().handleImport({ ...base, document } as never);

      expect(load).not.toHaveBeenCalled();
      expect(response.result).toMatchObject({
        state: 'blocked',
        error: { code: 'WP1009', path: '$.document.format' },
      });
    },
  );

  test.each(['accessor', 'non-enumerable'] as const)(
    'rejects a document format %s before provider loading',
    async (descriptorKind) => {
      const load = vi.spyOn(prototypeApi, 'loadPrototypeInputJson');
      const base = request(1082);
      const document: Record<string, unknown> = { text: base.document.text };
      Object.defineProperty(
        document,
        'format',
        descriptorKind === 'accessor'
          ? { enumerable: true, get: () => 'exchange' }
          : { enumerable: false, value: 'exchange' },
      );
      const response = await runtime().handleImport({ ...base, document } as never);

      expect(load).not.toHaveBeenCalled();
      expect(response.result).toMatchObject({
        state: 'blocked',
        error: { code: 'WP1009', path: '$.document.format' },
      });
    },
  );

  test('passes decoded exchange documents directly into the import pipeline', async () => {
    const text = blueprintDocument();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(parseLosslessJson(text));
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const importDocument = vi.spyOn(
      blueprintImportApi,
      'importCanonicalBlueprintSourceFromDocument',
    );
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const worker = runtime();
    const json = await worker.handleImport(formattedRequest(1083, text, 'json'));
    const encoded = await worker.handleImport(formattedRequest(1084, exchange, 'exchange'));

    expect(json.result.state).toBe('verified');
    expect(encoded.result.state).toBe('verified');
    if (json.result.state !== 'verified' || encoded.result.state !== 'verified') {
      throw new Error('Expected both JSON and exchange imports to verify.');
    }
    expect(encoded.result.source).toEqual(json.result.source);
    expect(encoded.result.correspondence).toEqual(json.result.correspondence);
    expect(encoded.result.verification).toEqual(json.result.verification);
    expect(importCore).toHaveBeenCalledTimes(1);
    expect(importCore.mock.calls[0]?.[0]).toBe(text);
    expect(importDocument).toHaveBeenCalledTimes(1);
    expect(importDocument.mock.calls[0]?.[0]).toEqual(parseLosslessJson(text));
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test.each([
    { name: 'marker', text: 'xAAAA', code: 'BEX1001' },
    { name: 'Base64', text: '0A===', code: 'BEX1002' },
    { name: 'deflate stream', text: '0AAAA', code: 'BEX1005' },
  ] as const)(
    'projects an actual malformed exchange $name as a located refusal',
    async ({ text, code }) => {
      const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
      const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
      const response = await runtime().handleImport(formattedRequest(1085, text, 'exchange'));

      expect(response.result).toMatchObject({
        state: 'blocked',
        error: { code, path: '$' },
      });
      expect(response.result).not.toHaveProperty('source');
      expect(response.result).not.toHaveProperty('correspondence');
      expect(importCore).not.toHaveBeenCalled();
      expect(compile).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['compressed/decompressed budget', 'BEX1003'],
    ['UTF-8 validation', 'BEX1006'],
  ] as const)('preserves a typed exchange %s error without compiling', async (_name, code) => {
    vi.spyOn(blueprintExchangeCodec, 'decodeBlueprintExchange').mockRejectedValueOnce(
      new BlueprintExchangeError(code, `Synthetic ${code} failure.`, { path: '$' }),
    );
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const compile = vi.spyOn(sourceCompilation, 'compileSourceProgram');
    const response = await runtime().handleImport(formattedRequest(1086, '0AAAA', 'exchange'));

    expect(response.result).toMatchObject({
      state: 'blocked',
      error: { code, message: `Synthetic ${code} failure.`, path: '$' },
    });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
    expect(importCore).not.toHaveBeenCalled();
    expect(compile).not.toHaveBeenCalled();
  });

  test('reports missing Web stream capability while JSON mode remains available', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    const worker = runtime();
    const exchange = await worker.handleImport(formattedRequest(1087, '0AAAA', 'exchange'));

    expect(exchange.result).toMatchObject({
      state: 'blocked',
      error: { code: 'BEX1004', path: '$' },
    });
    expect(exchange.result).not.toHaveProperty('source');
    expect(exchange.result).not.toHaveProperty('correspondence');

    const json = await worker.handleImport(formattedRequest(1088, blueprintDocument(), 'json'));
    expect(json.result.state).toBe('verified');
  });

  test('does not retry empty JSON input as exchange input', async () => {
    const text = '';
    const decode = vi.spyOn(blueprintExchangeCodec, 'decodeBlueprintExchange');
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const format = blueprintImportDocumentFormat(text);
    const response = await runtime().handleImport(formattedRequest(10881, text, format));

    expect(format).toBe('json');
    expect(response.result).toMatchObject({ state: 'blocked', error: { code: 'BPD1001' } });
    expect(decode).not.toHaveBeenCalled();
    expect(importCore).toHaveBeenCalledOnce();
    expect(importCore.mock.calls[0]?.[0]).toBe(text);
  });

  test('recognizes surrounding exchange whitespace without retrying malformed payloads as JSON', async () => {
    const decode = vi.spyOn(blueprintExchangeCodec, 'decodeBlueprintExchange');
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const importDocument = vi.spyOn(
      blueprintImportApi,
      'importCanonicalBlueprintSourceFromDocument',
    );
    const worker = runtime();
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(
      parseLosslessJson(blueprintDocument()),
    );
    const text = ` \r\n${exchange}\r\n `;
    expect(blueprintImportDocumentFormat(text)).toBe('exchange');
    const accepted = await worker.handleImport(
      formattedRequest(10882, text, blueprintImportDocumentFormat(text)),
    );
    expect(accepted.result.state).toBe('verified');
    expect(decode).toHaveBeenCalledWith(text);
    expect(importCore).not.toHaveBeenCalled();
    expect(importDocument).toHaveBeenCalledOnce();
    const malformed = ' 0AAAA\r\n';
    const refused = await worker.handleImport(
      formattedRequest(10883, malformed, blueprintImportDocumentFormat(malformed)),
    );
    expect(refused.result).toMatchObject({ state: 'blocked', error: { code: 'BEX1005' } });
    expect(importDocument).toHaveBeenCalledOnce();
  });

  test('preserves strict negative-zero verification refusal after exchange decode', async () => {
    const text = blueprintDocument('0.5').replace('"multiplier":0.5', '"multiplier":-0');
    const exchange = await blueprintExchangeCodec.encodeBlueprintExchange(parseLosslessJson(text));
    const response = await runtime().handleImport(formattedRequest(1089, exchange, 'exchange'));
    const diagnostic = response.result.diagnostics.find(
      (entry) => 'category' in entry && entry.category === 'source-verification-mismatch',
    );

    expect(response.result.state).toBe('blocked');
    expect(diagnostic).toMatchObject({ path: '$.blueprint.entities[1]' });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
  });

  test('preserves the analysis resource-limit code and native path', async () => {
    const response = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 1092,
      document: {
        text: JSON.stringify({
          blueprint: { entities: Array.from({ length: 10_001 }, () => ({})) },
        }),
      },
      sourcePath: 'virtual/oversized.ts',
    });

    expect(response.result).toMatchObject({
      state: 'blocked',
      error: { code: 'BPI1001', path: '$.blueprint.entities' },
      diagnostics: [expect.objectContaining({ code: 'BPI1001' })],
    });
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
  });

  test('preserves a typed analysis cancellation failure without a native path', async () => {
    vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource').mockImplementationOnce(() => {
      throw new BlueprintImportAnalysisError('BPI1002', 'Blueprint import analysis was cancelled.');
    });

    const response = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 1093,
      document: { text: '{"blueprint":{"entities":[],"wires":[]}}' },
      sourcePath: 'virtual/cancelled.ts',
    });

    expect(response.result).toMatchObject({
      state: 'blocked',
      error: { code: 'BPI1002', message: 'Blueprint import analysis was cancelled.' },
      diagnostics: [expect.objectContaining({ code: 'BPI1002' })],
    });
    expect(response.result).not.toHaveProperty('error.path');
    expect(response.result).not.toHaveProperty('source');
    expect(response.result).not.toHaveProperty('correspondence');
  });

  test('turns known provider-load and unexpected importer exceptions into blocked responses', async () => {
    const knownFailure = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 109,
      document: { text: '{"blueprint":{"entities":[],"wires":[]}}' },
      sourcePath: 'virtual/empty.ts',
      prototypeProfile: { source: '{' },
    });
    expect(knownFailure.result).toMatchObject({
      state: 'blocked',
      error: { code: 'PT1006' },
    });

    const malformedDocument = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 1091,
      document: { text: '{' },
      sourcePath: 'virtual/malformed.ts',
    });
    expect(malformedDocument.result).toMatchObject({
      state: 'blocked',
      error: { code: 'BPD1001', path: '$' },
    });

    vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource').mockImplementationOnce(() => {
      throw new Error('synthetic import fault');
    });
    const unexpected = await new CompilerWorkerRuntime().handleImport({
      kind: 'import-blueprint',
      revision: 110,
      document: { text: '{"blueprint":{"entities":[],"wires":[]}}' },
      sourcePath: 'virtual/empty.ts',
    });
    expect(unexpected.result).toMatchObject({
      state: 'blocked',
      error: { code: 'WP1010', message: 'synthetic import fault' },
    });
  });
});
