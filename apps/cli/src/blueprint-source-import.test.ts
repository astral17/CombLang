import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

import {
  decodeBlueprintExchange,
  DEFAULT_BLUEPRINT_CODEC_LIMITS,
  encodeBlueprintExchange,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint';
import { classifyBlueprintDocument } from '@comblang/blueprint/classification';
import { analyzeBlueprintImport } from '@comblang/blueprint/import-analysis';
import { signal } from '@comblang/factorio';
import { generateBlueprintJsonProjection } from '@comblang/compiler/blueprint-json';
import {
  createTrustedEntityReplayContext,
  syntheticCombinatorIoEntityProfile,
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { BlueprintSourceCorrespondence } from '@comblang/compiler/blueprint-import-source-assembly';
import type { EntityProfile, EntityProfileId } from '@comblang/compiler/entity';
import type { NativeCircuitIr } from '@comblang/compiler/ir';
import { sha256Utf8Hex } from '@comblang/shared';
import * as blueprintImportApi from '@comblang/runtime/blueprint-source-import';
import * as sourceApi from '@comblang/runtime/source-compilation';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { CliCompilationEnvironment } from './main.js';
import { run } from './main.js';
import { parseSourceBlueprintImportOptions } from './blueprint-source-import.js';
import {
  publishStagedBlueprintProject,
  type BlueprintProjectPublicationOperations,
} from './blueprint-source-project-import.js';

const directories: string[] = [];

function arithmeticBehavior(
  signal: string,
  mask: { readonly red: boolean; readonly green: boolean },
  output = 'signal-B',
) {
  return {
    arithmetic_conditions: {
      first_signal: { type: 'virtual', name: signal },
      first_signal_networks: mask,
      operation: '+',
      second_constant: 2,
      output_signal: { type: 'virtual', name: output },
    },
  };
}

function constantBehavior(multiplier = 1) {
  return {
    is_on: true,
    sections: {
      sections: [
        {
          index: 1,
          active: true,
          multiplier,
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
  };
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
          control_behavior: constantBehavior(),
        },
        {
          entity_number: 3,
          name: 'arithmetic-combinator',
          position: { x: 3, y: 0 },
          direction: 0,
          control_behavior: arithmeticBehavior('signal-A', { red: true, green: false }),
        },
      ],
      wires: [[2, 1, 3, 1], ...(options.incidentWire ? [[1, 1, 2, 1]] : [])],
    },
  });
}

function blueprintDocument(
  options: { readonly multiplier?: number; readonly metadata?: boolean } = {},
) {
  return JSON.stringify({
    blueprint: {
      ...(options.metadata ? { item: 'blueprint', label: 'imported label', version: 1 } : {}),
      entities: [
        {
          entity_number: 12,
          name: 'arithmetic-combinator',
          position: { x: 0, y: 4 },
          direction: 4,
          control_behavior: arithmeticBehavior(
            'signal-each',
            { red: true, green: true },
            'signal-each',
          ),
        },
        {
          entity_number: 400,
          name: 'constant-combinator',
          position: { x: 8, y: -1 },
          direction: 15,
          control_behavior: constantBehavior(options.multiplier ?? 1),
        },
        {
          entity_number: 11,
          name: 'arithmetic-combinator',
          position: { x: -2, y: 1 },
          direction: 0,
          control_behavior: arithmeticBehavior('signal-A', { red: true, green: false }),
        },
        {
          entity_number: 13,
          name: 'constant-combinator',
          position: { x: 7, y: 6 },
          direction: 8,
          control_behavior: constantBehavior(),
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

// Synthetic omission fixture for the pinned API defaults, not a game export.
function arithmeticDefaultsDocument() {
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

function deciderDocument(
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

function selectorDocument() {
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

function selectorDefaultsDocument() {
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

async function temporaryFile(name: string, content: string | Uint8Array): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-blueprint-import-'));
  directories.push(directory);
  const path = join(directory, name);
  await writeFile(path, content);
  return path;
}

async function exchangeFile(name: string, documentText: string, ending = ''): Promise<string> {
  const exchange = await encodeBlueprintExchange(parseLosslessJson(documentText));
  return temporaryFile(name, `${exchange}${ending}`);
}

function physicalWireMatrixDocument() {
  return {
    blueprint: {
      entities: [
        {
          entity_number: 10,
          name: 'constant-combinator',
          position: { x: 0, y: 0 },
          control_behavior: constantBehavior(),
        },
        {
          entity_number: 20,
          name: 'arithmetic-combinator',
          position: { x: 3, y: 0 },
          control_behavior: arithmeticBehavior('signal-A', { red: true, green: false }),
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
          control_behavior: constantBehavior(),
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

function outputNetworkFixture(kind: string) {
  const constant = (entity_number: number) => ({
    entity_number,
    name: 'constant-combinator',
    position: { x: entity_number * 3, y: 0 },
    direction: 4,
    control_behavior: constantBehavior(),
  });
  const arithmetic = (entity_number: number, red = true, green = false) => ({
    entity_number,
    name: 'arithmetic-combinator',
    position: { x: entity_number * 3, y: 0 },
    direction: 4,
    control_behavior: arithmeticBehavior('signal-A', { red, green }, 'signal-A'),
  });
  type Wire = readonly [number, number, number, number];
  if (kind === 'chain') {
    const entities = [constant(1), ...Array.from({ length: 11 }, (_, i) => arithmetic(i + 2))];
    const wires: Wire[] = Array.from({ length: 11 }, (_, i) => [i + 1, i === 0 ? 1 : 3, i + 2, 1]);
    return { blueprint: { entities: entities.reverse(), wires } };
  }
  if (kind === 'fan-out') {
    const wires: Wire[] = [
      [1, 1, 2, 1],
      [1, 2, 2, 2],
      [1, 2, 3, 2],
    ];
    return {
      blueprint: {
        entities: [arithmetic(2, true, true), arithmetic(3, false, true), constant(1)],
        wires,
      },
    };
  }
  if (kind === 'decider fan-out') {
    const decider = {
      entity_number: 2,
      name: 'decider-combinator',
      position: { x: 6, y: 0 },
      direction: 12,
      control_behavior: {
        decider_conditions: {
          conditions: [
            {
              first_signal: { type: 'virtual', name: 'signal-A' },
              first_signal_networks: { red: true, green: false },
              comparator: '>',
              constant: 0,
            },
          ],
          outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, copy_count_from_input: true }],
        },
      },
    };
    const wires: Wire[] = [
      [1, 1, 2, 1],
      [2, 3, 3, 1],
      [2, 4, 4, 2],
    ];
    return {
      blueprint: {
        entities: [arithmetic(4, false, true), arithmetic(3), decider, constant(1)],
        wires,
      },
    };
  }
  if (kind === 'green-only') {
    const wires: Wire[] = [[1, 2, 2, 2]];
    return { blueprint: { entities: [arithmetic(2, false, true), constant(1)], wires } };
  }
  if (kind === 'feedback') {
    const wires: Wire[] = [
      [1, 3, 1, 1],
      [2, 3, 3, 1],
      [3, 3, 2, 1],
    ];
    return { blueprint: { entities: [arithmetic(1), arithmetic(2), arithmetic(3)], wires } };
  }
  const wires: Wire[] = [
    [1, 1, 2, 1],
    [1, 1, 3, 1],
  ];
  return { blueprint: { entities: [arithmetic(3), constant(2), constant(1)], wires } };
}

function assertNativeWireTopology(
  originalWires: readonly (readonly [number, number, number, number])[],
  correspondence: BlueprintSourceCorrespondence,
  ir: NativeCircuitIr,
  rerouted = false,
): void {
  const projection = generateBlueprintJsonProjection(ir, { label: 'CLI wire import test' });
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
  const normalize = (wire: readonly [number, number, number, number], remap: boolean) => {
    const [rawA, connectorA, rawB, connectorB] = wire;
    const entityA = remap ? nativeNumberByOriginal.get(rawA) : rawA;
    const entityB = remap ? nativeNumberByOriginal.get(rawB) : rawB;
    if (entityA === undefined || entityB === undefined) throw new Error('Unmapped wire Entity.');
    const domain = [connectorA, connectorB].some((connector) => connector === 5 || connector === 6)
      ? 'copper'
      : 'circuit';
    return { domain, endpoints: [`${entityA}:${connectorA}`, `${entityB}:${connectorB}`].sort() };
  };
  const expected = originalWires.map((wire) => normalize(wire, true));
  const actual = projection.blueprint.blueprint.wires.map((wire) => normalize(wire, false));
  const edgeKeys = (edges: typeof expected) =>
    edges.map(({ domain, endpoints }) => `${domain}|${endpoints.join('|')}`).sort();
  if (!rerouted) {
    expect(edgeKeys(actual)).toEqual(edgeKeys(expected));
    return;
  }

  const copper = (edges: typeof expected) => edges.filter(({ domain }) => domain === 'copper');
  expect(edgeKeys(copper(actual))).toEqual(edgeKeys(copper(expected)));
  const circuitPartitions = (edges: typeof expected) => {
    const componentByTerminal = new Map<string, Set<string>>();
    for (const { domain, endpoints } of edges) {
      if (domain === 'copper') continue;
      const left = endpoints[0]!;
      const right = endpoints[1]!;
      const component = new Set([
        ...(componentByTerminal.get(left) ?? [left]),
        ...(componentByTerminal.get(right) ?? [right]),
      ]);
      for (const terminal of component) componentByTerminal.set(terminal, component);
    }
    return [...new Set(componentByTerminal.values())]
      .map((component) => [...component].sort().join('|'))
      .sort();
  };
  expect(circuitPartitions(actual)).toEqual(circuitPartitions(expected));
  // The fixture includes a redundant circuit edge that the normal router can remove.
  expect(actual.length - copper(actual).length).toBeLessThan(
    expected.length - copper(expected).length,
  );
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
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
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
  database.entities.push({
    key: 'entity:small-lamp',
    name: 'small-lamp',
    type: 'lamp',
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
  });
  const { prototypes } = await loadPrototypeDatabase(database);
  const databaseRef = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const profiles: EntityProfile[] = families.map((family, index) =>
    syntheticCombinatorProfile(family, index, databaseRef, 'profile:blueprint-import'),
  );
  const lampBase = structuredClone(syntheticSharedTwoColorEntityProfile);
  const { callProjection: _callProjection, ...lampWithoutProjection } = lampBase;
  profiles.push({
    ...lampWithoutProjection,
    ref: {
      ...lampBase.ref,
      database: databaseRef,
      prototypeKey: 'entity:small-lamp' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:pinned-blueprint-import-small-lamp' as EntityProfileId,
    },
    prototypeType: 'lamp',
    sharedCallConnector: 'circuit' as NonNullable<EntityProfile['sharedCallConnector']>,
  });
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: databaseRef,
    source: 'synthetic',
    evidenceIdentity: 'blueprint-source-import-test-evidence',
    policyIdentity: 'blueprint-source-import-test-policy',
    profiles,
  });
  return {
    database,
    profiles,
    trustedEntityReplayContext,
    environment: { prototypes, trustedEntityReplayContext } satisfies CliCompilationEnvironment,
  };
}

async function pinnedCanonicalHost() {
  const providerSource = await readFile(
    new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
    'utf8',
  );
  const { prototypes } = await loadPrototypeDatabase(JSON.parse(providerSource));
  const database = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles = families.map((family, index) =>
    syntheticCombinatorProfile(family, index, database, 'profile:pinned-blueprint-import'),
  );
  const lampBase = structuredClone(syntheticSharedTwoColorEntityProfile);
  const { callProjection: _callProjection, ...lampWithoutProjection } = lampBase;
  profiles.push({
    ...lampWithoutProjection,
    ref: {
      ...lampBase.ref,
      database,
      prototypeKey: 'entity:small-lamp' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:pinned-blueprint-import-small-lamp' as EntityProfileId,
    },
    prototypeType: 'lamp',
    sharedCallConnector: 'circuit' as NonNullable<EntityProfile['sharedCallConnector']>,
  });
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database,
    source: 'synthetic',
    evidenceIdentity: 'pinned-blueprint-import-regression',
    policyIdentity: 'pinned-blueprint-import-regression-policy',
    profiles,
  });
  return {
    providerSource,
    prototypes,
    trustedEntityReplayContext,
  };
}

function capture() {
  return {
    log: vi.spyOn(console, 'log').mockImplementation(() => undefined),
    error: vi.spyOn(console, 'error').mockImplementation(() => undefined),
  };
}

function reportAt(log: ReturnType<typeof capture>['log'], index = 0): Record<string, any> {
  return JSON.parse(String(log.mock.calls[index]?.[0])) as Record<string, any>;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('blueprint source import CLI', () => {
  test.each([
    ['chain', 11],
    ['fan-out', 2],
    ['decider fan-out', 3],
    ['green-only', 1],
    ['feedback', 0],
    ['shared writers', 0],
  ] as const)(
    'verifies output Network eligibility and exact round trip for %s',
    async (kind, aliasCount) => {
      const pinned = await pinnedCanonicalHost();
      const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
      const { blueprint } = outputNetworkFixture(kind);
      const input = await temporaryFile('output-networks.json', JSON.stringify({ blueprint }));
      const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
      const { log } = capture();
      const args = ['blueprint', 'import', '--json', '--prototypes', provider, input];
      const exit = await run(args);
      const report = reportAt(log);
      expect(exit, JSON.stringify(report.error)).toBe(0);
      expect(report.verification).toMatchObject({
        state: 'verified',
        entityCount: blueprint.entities.length,
      });
      const correspondence = report.correspondence as BlueprintSourceCorrespondence;
      expect(
        correspondence.networks.filter(({ producerOutput }) => producerOutput !== undefined),
      ).toHaveLength(aliasCount);
      expect(report.source.text.match(/new Network</g) ?? []).toHaveLength(
        correspondence.networks.length - aliasCount,
      );
      if (kind === 'chain') expect(Buffer.byteLength(report.source.text)).toBeLessThan(2887);
      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
      >;
      if (compilation.resolvedCircuit === undefined)
        throw new Error('Expected the verified circuit.');
      assertNativeWireTopology(blueprint.wires, correspondence, compilation.resolvedCircuit.ir);
      if (kind === 'chain') {
        expect(report.source.text).toMatch(/^const e12 = CC\(/);
        expect(report.source.text).not.toContain(' += ');
        log.mockClear();
        expect(await run(args)).toBe(0);
        expect(reportAt(log).source.text).toBe(report.source.text);
      }
    },
  );
  test('parses the narrow option set, option terminator, and exactly one document', () => {
    expect(
      parseSourceBlueprintImportOptions([
        '--json',
        '--output',
        'out.factorio.ts',
        '--prototypes',
        'database.json',
        '--prototype-identity',
        'pinned-id',
        '--',
        '--document.json',
      ]),
    ).toEqual({
      inputPath: '--document.json',
      json: true,
      output: 'out.factorio.ts',
      prototypePath: 'database.json',
      prototypeIdentity: 'pinned-id',
    });

    for (const args of [
      [],
      ['one.json', 'two.json'],
      [''],
      ['--output'],
      ['--output', '   ', 'input.json'],
      ['--prototypes', ''],
      ['--prototype-identity', '--json', 'input.json'],
      ['input.json', '--json', '--json'],
      ['--output', 'one.ts', '--output', 'two.ts', 'input.json'],
      ['--prototypes', 'one.json', '--prototypes', 'two.json', 'input.json'],
      ['--parameters', 'input.json'],
      ['--overrides', 'values.json', 'input.json'],
      ['--project', 'project.json', 'input.json'],
      ['--input-file', 'input.json'],
      ['--unknown', 'input.json'],
      ['--reroute-circuit-wires', '--reroute-circuit-wires', 'input.json'],
      ['--omit-placement', '--output-project', 'out', '--prototypes', 'db.json', 'input.json'],
      ['bad\0path.json'],
      ['--output', 'bad\0path.ts', 'input.json'],
    ]) {
      expect(() => parseSourceBlueprintImportOptions(args)).toThrowError(
        expect.objectContaining({ code: 'CLIBP1001' }),
      );
    }
    expect(() => parseSourceBlueprintImportOptions([])).toThrowError(
      'import requires exactly one blueprint file path.',
    );
  });

  test.each([
    { omitPlacement: false, rerouteCircuitWires: false },
    { omitPlacement: true, rerouteCircuitWires: false },
    { omitPlacement: false, rerouteCircuitWires: true },
    { omitPlacement: true, rerouteCircuitWires: true },
  ])(
    'imports mixed wires with layout options %j',
    async ({ omitPlacement, rerouteCircuitWires }) => {
      const pinned = await pinnedCanonicalHost();
      const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
      const { blueprint } = physicalWireMatrixDocument();
      const wires = [...blueprint.wires, [10, 1, 60, 1] as const];
      const input = await temporaryFile(
        'mixed-wires.json',
        JSON.stringify({ blueprint: { ...blueprint, wires } }),
      );
      const flags = [
        ...(omitPlacement ? ['--omit-placement'] : []),
        ...(rerouteCircuitWires ? ['--reroute-circuit-wires'] : []),
      ];
      const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
      const { log } = capture();
      expect(
        await run(['blueprint', 'import', '--json', '--prototypes', provider, ...flags, input]),
      ).toBe(0);
      const report = reportAt(log);
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: blueprint.entities.length },
      });
      expect(report.layout).toEqual(
        flags.length === 0
          ? undefined
          : {
              ...(omitPlacement ? { omitPlacement: true } : {}),
              ...(rerouteCircuitWires ? { rerouteCircuitWires: true } : {}),
            },
      );
      expect(report.source.text.match(/\.at\(/g) ?? []).toHaveLength(
        omitPlacement ? 0 : blueprint.entities.length,
      );
      const correspondence = report.correspondence as BlueprintSourceCorrespondence;
      expect(correspondence.wires).toHaveLength(rerouteCircuitWires ? 3 : wires.length);
      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
      >;
      if (compilation.resolvedCircuit === undefined) {
        throw new Error('Expected the CLI import to compile a resolved circuit.');
      }
      assertNativeWireTopology(
        wires,
        correspondence,
        compilation.resolvedCircuit.ir,
        rerouteCircuitWires,
      );
    },
  );

  test('claims a new project directory without replacing a late empty competitor', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-project-publication-'));
    directories.push(directory);
    const stagingDirectory = join(directory, 'staging');
    const targetDirectory = join(directory, 'target');
    await mkdir(stagingDirectory);

    const operations: Partial<BlueprintProjectPublicationOperations> = {
      claimDirectory: async (path) => {
        await mkdir(path);
        await mkdir(path);
      },
    };

    await expect(
      publishStagedBlueprintProject(stagingDirectory, targetDirectory, [], operations),
    ).rejects.toMatchObject({ code: 'CLIBP1003', path: targetDirectory });
    expect((await stat(targetDirectory)).isDirectory()).toBe(true);
    expect(await readdir(targetDirectory)).toEqual([]);
  });

  test('refuses a pre-existing nonempty project without changing its files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-project-publication-'));
    directories.push(directory);
    const stagingDirectory = join(directory, 'staging');
    const targetDirectory = join(directory, 'target');
    await mkdir(stagingDirectory);
    await mkdir(targetDirectory);
    await writeFile(join(targetDirectory, 'keep.txt'), 'preserve');

    await expect(
      publishStagedBlueprintProject(stagingDirectory, targetDirectory, []),
    ).rejects.toMatchObject({ code: 'CLIBP1003', path: targetDirectory });
    expect(await readFile(join(targetDirectory, 'keep.txt'), 'utf8')).toBe('preserve');
  });

  test('rolls back generated paths after a pre-manifest failure and preserves a competitor file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-project-publication-'));
    directories.push(directory);
    const stagingDirectory = join(directory, 'staging');
    const targetDirectory = join(directory, 'target');
    await mkdir(stagingDirectory);
    await mkdir(join(stagingDirectory, 'data'));
    await writeFile(join(stagingDirectory, 'main.factorio.ts'), 'source');
    await writeFile(join(stagingDirectory, 'data', 'asset.json'), '{}');
    await writeFile(join(stagingDirectory, 'comblang.json'), '{}');
    const failure = Object.assign(new Error('manifest publication failed'), { code: 'EIO' });
    const operations: Partial<BlueprintProjectPublicationOperations> = {
      publishManifest: async () => {
        await writeFile(join(targetDirectory, 'competitor.txt'), 'preserve');
        throw failure;
      },
    };

    await expect(
      publishStagedBlueprintProject(
        stagingDirectory,
        targetDirectory,
        ['data/asset.json'],
        operations,
      ),
    ).rejects.toBe(failure);
    expect(await readFile(join(targetDirectory, 'competitor.txt'), 'utf8')).toBe('preserve');
    await expect(readFile(join(targetDirectory, 'main.factorio.ts'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readFile(join(targetDirectory, 'data', 'asset.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readFile(join(targetDirectory, 'comblang.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  test('imports a large ordered Decider into a staged portable project and round-trips it', async () => {
    const pinned = await pinnedCanonicalHost();
    const providerPath = await temporaryFile('pinned-prototypes.json', pinned.providerSource);
    const fixture = await readFile(
      new URL('./fixtures/blueprint-project-import.json', import.meta.url),
      'utf8',
    );
    const inputDocument = JSON.parse(fixture) as Record<string, any>;
    const inputBlueprint = inputDocument.blueprint as Record<string, any>;
    const inputDecider = inputBlueprint.entities.find(
      (entity: Record<string, any>) => entity.name === 'decider-combinator',
    ) as Record<string, any>;
    const baseConditions = inputDecider.control_behavior.decider_conditions.conditions as unknown[];
    inputDecider.control_behavior.decider_conditions.conditions = Array.from(
      { length: 1_025 },
      (_, index) => structuredClone(baseConditions[index % baseConditions.length]),
    );
    const inputText = `${JSON.stringify(inputDocument, null, 2)}\n`;
    const inputPath = await temporaryFile('large-project-input.json', inputText);
    const target = join(dirname(inputPath), 'generated-project');
    const environment = {
      trustedEntityReplayContext: pinned.trustedEntityReplayContext,
    } satisfies CliCompilationEnvironment;
    const { log, error } = capture();

    const importStatus = await run(
      [
        'blueprint',
        'import',
        '--json',
        '--output-project',
        target,
        '--prototypes',
        providerPath,
        '--prototype-identity',
        pinned.prototypes.identity,
        inputPath,
      ],
      environment,
    );
    expect(importStatus, String(log.mock.calls[0]?.[0])).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    const importReport = reportAt(log);
    expect(importReport).toMatchObject({
      ok: true,
      project: resolve(target),
      source: resolve(join(target, 'main.factorio.ts')),
      entityCount: 3,
      wireCount: 4,
      verification: { state: 'checked', producerCount: 3 },
      assets: [{ id: 'blueprint-decider-10', path: 'data/blueprint-decider-10.json' }],
    });
    expect(await readFile(inputPath, 'utf8')).toBe(inputText);

    const manifestPath = join(target, 'comblang.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, any>;
    expect(manifest.prototypes).toEqual({
      path: relative(dirname(manifestPath), providerPath).replaceAll('\\', '/'),
      identity: pinned.prototypes.identity,
    });
    expect(manifest.blueprintHeader).toEqual({
      label: 'LUNA-300 project fixture',
      version: 562954249895936,
      icons: inputBlueprint.icons,
    });
    expect(manifest.dataAssets[0]).toMatchObject({
      id: 'blueprint-decider-10',
      playerDescription: 'fixture-decider',
      byteLength: expect.any(Number),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const sourcePath = join(target, 'main.factorio.ts');
    const generatedSource = await readFile(sourcePath, 'utf8');
    expect(generatedSource).toContain('Decider.fromAsset("blueprint-decider-10",net');
    expect(generatedSource).toMatch(/const net\d+ = new Network<[RG]>\(\);/);
    expect(generatedSource).not.toMatch(/: Network<[RG]> = e\d+;/);
    const savedAsset = JSON.parse(
      await readFile(join(target, manifest.dataAssets[0].path), 'utf8'),
    ) as Record<string, any>;
    expect(savedAsset.decider_conditions.conditions).toEqual(
      inputDecider.control_behavior.decider_conditions.conditions,
    );
    expect(savedAsset.decider_conditions.outputs).toEqual(
      inputDecider.control_behavior.decider_conditions.outputs,
    );
    expect(savedAsset.decider_conditions.else_outputs).toEqual(
      inputDecider.control_behavior.decider_conditions.else_outputs,
    );

    log.mockClear();
    expect(await run(['check', '--json', '--project', manifestPath], environment)).toBe(0);
    expect(reportAt(log).diagnostics).toEqual([]);

    const jsonOutputPath = join(dirname(inputPath), 'project-export.json');
    log.mockClear();
    expect(
      await run(
        ['blueprint', 'export', '--json', '--output', jsonOutputPath, '--project', manifestPath],
        environment,
      ),
    ).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, output: resolve(jsonOutputPath) });
    const exportedText = await readFile(jsonOutputPath, 'utf8');
    const exportedDocument = JSON.parse(exportedText) as Record<string, any>;
    const exportedBlueprint = exportedDocument.blueprint as Record<string, any>;
    expect(exportedBlueprint.label).toBe(inputBlueprint.label);
    expect(exportedBlueprint.version).toBe(inputBlueprint.version);
    expect(exportedBlueprint.icons).toEqual(inputBlueprint.icons);
    expect(exportedBlueprint.entities).toHaveLength(inputBlueprint.entities.length);
    expect(exportedBlueprint.entities.map(({ name }: Record<string, any>) => name)).toEqual(
      inputBlueprint.entities.map(({ name }: Record<string, any>) => name),
    );
    const exportedDecider = exportedBlueprint.entities.find(
      (entity: Record<string, any>) => entity.name === 'decider-combinator',
    ) as Record<string, any>;
    expect(exportedDecider.position).toEqual(inputDecider.position);
    expect(exportedDecider.direction).toBe(inputDecider.direction);
    expect(exportedDecider.player_description).toBe(inputDecider.player_description);
    expect(exportedDecider.control_behavior.decider_conditions).toEqual(
      inputDecider.control_behavior.decider_conditions,
    );

    const analyzeWires = (text: string) => {
      const analysis = analyzeBlueprintImport(classifyBlueprintDocument(parseLosslessJson(text)));
      return analysis
        .wires!.map((wire) => {
          const endpoints = [
            `${wire.endpointA.entityNumber}:${wire.endpointA.connectorId}`,
            `${wire.endpointB.entityNumber}:${wire.endpointB.connectorId}`,
          ].sort();
          return endpoints.join('|');
        })
        .sort();
    };
    const sourceWireKeys = analyzeWires(inputText);
    const exportedWireKeys = analyzeWires(exportedText);
    const remappedEntityNumbers = new Map<number, number>();
    for (const original of inputBlueprint.entities as Record<string, any>[]) {
      const matching = (exportedBlueprint.entities as Record<string, any>[]).find(
        (candidate) =>
          candidate.name === original.name &&
          JSON.stringify(candidate.position) === JSON.stringify(original.position) &&
          candidate.direction === original.direction,
      );
      expect(matching).toBeDefined();
      if (matching === undefined) throw new Error('Export omitted a fixture entity.');
      remappedEntityNumbers.set(original.entity_number, matching.entity_number);
    }
    const expectedRemappedWireKeys = analyzeBlueprintImport(
      classifyBlueprintDocument(parseLosslessJson(inputText)),
    )
      .wires!.map((wire) => {
        const endpoints = [
          `${remappedEntityNumbers.get(wire.endpointA.entityNumber)}:${wire.endpointA.connectorId}`,
          `${remappedEntityNumbers.get(wire.endpointB.entityNumber)}:${wire.endpointB.connectorId}`,
        ].sort();
        return endpoints.join('|');
      })
      .sort();
    expect(sourceWireKeys).toHaveLength(4);
    expect(exportedWireKeys).toHaveLength(4);
    expect(exportedWireKeys).toEqual(expectedRemappedWireKeys);

    const exchangeOutputPath = join(dirname(inputPath), 'project-export.exchange.txt');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'export',
          '--json',
          '--exchange',
          '--output',
          exchangeOutputPath,
          '--project',
          manifestPath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, format: 'exchange' });
    const exportedExchange = await readFile(exchangeOutputPath, 'utf8');
    const decodedExchange = await decodeBlueprintExchange(exportedExchange);
    expect(stringifyLosslessJson(decodedExchange)).toBe(
      stringifyLosslessJson(parseLosslessJson(exportedText)),
    );

    const existingTarget = join(dirname(inputPath), 'existing-project');
    await mkdir(existingTarget);
    await writeFile(join(existingTarget, 'keep.txt'), 'preserve');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--output-project',
          existingTarget,
          '--prototypes',
          providerPath,
          inputPath,
        ],
        environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({ error: { code: 'CLIBP1003' } });
    expect(await readFile(join(existingTarget, 'keep.txt'), 'utf8')).toBe('preserve');

    const unsupported = structuredClone(inputDocument);
    unsupported.blueprint.entities[2].unsupported_shape = true;
    const unsupportedPath = await temporaryFile(
      'unsupported-project-input.json',
      JSON.stringify(unsupported),
    );
    const unpublished = join(dirname(inputPath), 'unpublished-project');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--output-project',
          unpublished,
          '--prototypes',
          providerPath,
          unsupportedPath,
        ],
        environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      ok: false,
      error: { nativePath: '$.blueprint.entities[2].unsupported_shape' },
    });
    await expect(stat(unpublished)).rejects.toMatchObject({ code: 'ENOENT' });

    const exchangeInputPath = join(dirname(inputPath), 'large-project-input.exchange.txt');
    const exchangeInput = await encodeBlueprintExchange(parseLosslessJson(inputText));
    await writeFile(exchangeInputPath, exchangeInput, 'utf8');
    const exchangeProject = join(dirname(inputPath), 'generated-exchange-project');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--output-project',
          exchangeProject,
          '--prototypes',
          providerPath,
          exchangeInputPath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, entityCount: 3, wireCount: 4 });
    expect(await readFile(exchangeInputPath, 'utf8')).toBe(exchangeInput);
    expect(await readFile(join(exchangeProject, 'main.factorio.ts'), 'utf8')).toContain(
      'Decider.fromAsset("blueprint-decider-10"',
    );
  });

  test('exports one linked compilation with parameters, reachable assets, and test-only graph errors', async () => {
    const pinned = await pinnedCanonicalHost();
    const root = await mkdtemp(join(tmpdir(), 'comblang-linked-export-'));
    directories.push(root);
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'lib'), { recursive: true });
    await mkdir(join(root, 'tests'), { recursive: true });

    const exampleManifest = JSON.parse(
      await readFile(
        new URL('../../../examples/native-decider-asset/comblang.json', import.meta.url),
        'utf8',
      ),
    ) as { readonly dataAssets: readonly Record<string, unknown>[] };
    const assetText = await readFile(
      new URL(
        '../../../examples/native-decider-asset/assets/starter-decider.json',
        import.meta.url,
      ),
      'utf8',
    );
    const reachableAssetText = assetText
      .replaceAll('signal-result', 'signal-A')
      .replaceAll('signal-fallback', 'signal-B');
    const asset = {
      ...exampleManifest.dataAssets[0],
      byteLength: Buffer.byteLength(reachableAssetText, 'utf8'),
      sha256: sha256Utf8Hex(reachableAssetText),
      playerDescription: 'linked-helper-decider',
    };
    const source = `import { buildCircuit } from './lib/circuit.ts';
buildCircuit();`;
    const helper = `export function buildCircuit() {
  const amount = Param.number('Amount', 5);
  const A = Signal('virtual', 'signal-A');
  const parameterOutput = new Network();
  parameterOutput += CC(amount * A);
  const redInput: Network<R> = new Network<R>();
  const greenInput: Network<G> = new Network<G>();
  const assetOutput = new Network();
  assetOutput += Decider.fromAsset('starter-decider', redInput, greenInput);
}`;
    const testSource = `const invalidTestGraph = new Network();
invalidTestGraph += 5;`;
    const providerPath = join(root, 'prototypes.json');
    const sourcePath = join(root, 'main.factorio.ts');
    const helperPath = join(root, 'lib', 'circuit.ts');
    const testPath = join(root, 'tests', 'circuit.test.ts');
    const assetPath = join(root, 'assets', 'starter-decider.json');
    const manifestPath = join(root, 'comblang.json');
    await Promise.all([
      writeFile(providerPath, pinned.providerSource, 'utf8'),
      writeFile(sourcePath, source, 'utf8'),
      writeFile(helperPath, helper, 'utf8'),
      writeFile(testPath, testSource, 'utf8'),
      writeFile(assetPath, reachableAssetText, 'utf8'),
      writeFile(
        manifestPath,
        JSON.stringify({
          schemaVersion: 1,
          source: 'main.factorio.ts',
          tests: 'tests/circuit.test.ts',
          files: ['lib/circuit.ts'],
          prototypes: { path: 'prototypes.json', identity: pinned.prototypes.identity },
          dataAssets: [asset],
          blueprintHeader: { label: 'Linked module export' },
        }),
        'utf8',
      ),
    ]);
    const environment = {
      trustedEntityReplayContext: pinned.trustedEntityReplayContext,
    } satisfies CliCompilationEnvironment;
    const { log, error } = capture();

    expect(await run(['check', '--json', '--project', manifestPath], environment)).toBe(0);
    expect(reportAt(log)).toMatchObject({ diagnostics: [], producerCount: 2 });

    log.mockClear();
    expect(await run(['test', '--json', '--project', manifestPath], environment)).toBe(1);
    expect(reportAt(log).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL1034', severity: 'error' }),
    );

    log.mockClear();
    expect(
      await run(['parameters', 'list', '--json', '--project', manifestPath], environment),
    ).toBe(0);
    expect(reportAt(log).parameters).toEqual([
      expect.objectContaining({ label: 'Amount', defaultValue: 5 }),
    ]);

    log.mockClear();
    const templateStatus = await run(
      ['blueprint', 'export', '--json', '--parameters', '--project', manifestPath],
      environment,
    );
    expect(templateStatus, String(log.mock.calls.at(-1)?.[0])).toBe(0);
    const template = reportAt(log).document.blueprint;
    expect(template.label).toBe('Linked module export');
    expect(template.parameters).toHaveLength(1);
    expect(template.entities).toHaveLength(2);
    const templateDecider = template.entities.find(
      (entity: Record<string, any>) => entity.name === 'decider-combinator',
    );
    expect(templateDecider.player_description).toBe('linked-helper-decider');

    const overridesPath = join(root, 'values.json');
    const jsonPath = join(root, 'bound.json');
    const exchangePath = join(root, 'bound.exchange.txt');
    await writeFile(overridesPath, JSON.stringify([{ id: 0, value: 11 }]), 'utf8');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'export',
          '--json',
          '--project',
          manifestPath,
          '--overrides',
          overridesPath,
          '--output',
          jsonPath,
        ],
        environment,
      ),
    ).toBe(0);
    const boundDocument = JSON.parse(await readFile(jsonPath, 'utf8')) as Record<string, any>;
    const boundBlueprint = boundDocument.blueprint as Record<string, any>;
    const boundConstant = boundBlueprint.entities.find(
      (entity: Record<string, any>) => entity.name === 'constant-combinator',
    );
    expect(boundConstant.control_behavior.sections.sections[0].filters[0].count).toBe(11);
    const boundDecider = boundBlueprint.entities.find(
      (entity: Record<string, any>) => entity.name === 'decider-combinator',
    );
    expect(boundDecider.player_description).toBe('linked-helper-decider');
    expect(boundDecider.control_behavior.decider_conditions.outputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ signal: { type: 'virtual', name: 'signal-A' }, constant: 2 }),
      ]),
    );

    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'export',
          '--json',
          '--exchange',
          '--project',
          manifestPath,
          '--overrides',
          overridesPath,
          '--output',
          exchangePath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, format: 'exchange' });
    log.mockClear();
    expect(
      await run(['blueprint', 'decode', '--input-file', exchangePath, '--json'], environment),
    ).toBe(0);
    expect(reportAt(log).document).toEqual(boundDocument);

    const directPath = join(root, 'direct.factorio.ts');
    await writeFile(
      directPath,
      `const A = Signal('virtual', 'signal-A');\nconst output = new Network();\noutput += CC(3 * A);`,
      'utf8',
    );
    log.mockClear();
    expect(await run(['blueprint', 'export', '--json', directPath], environment)).toBe(0);
    expect(reportAt(log).ok).toBe(true);

    const sentinelPath = join(root, 'preserved.json');
    await writeFile(sentinelPath, 'keep-existing-output', 'utf8');
    await writeFile(
      helperPath,
      `export function buildCircuit() {\n  const input = new Network();\n  input += 5;\n}`,
      'utf8',
    );
    log.mockClear();
    error.mockClear();
    expect(
      await run(
        ['blueprint', 'export', '--project', manifestPath, '--output', sentinelPath],
        environment,
      ),
    ).toBe(2);
    expect(
      error.mock.calls.some(([message]) => String(message).includes('lib/circuit.ts:3:3')),
    ).toBe(true);
    expect(await readFile(sentinelPath, 'utf8')).toBe('keep-existing-output');
    expect(error).toHaveBeenCalled();
  });

  test('validates invalid arguments and sole help before provider access or compilation', async () => {
    const { log } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    let providerReads = 0;
    const environment = {
      get prototypes(): NonNullable<CliCompilationEnvironment['prototypes']> {
        providerReads += 1;
        throw new Error('Invalid arguments and help must not load a provider.');
      },
    } satisfies CliCompilationEnvironment;

    expect(
      await run(['blueprint', 'import', '--json', '--project', 'never-read.json'], environment),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({ ok: false, error: { code: 'CLIBP1001' } });
    expect(await run(['blueprint', 'import', '--help'], environment)).toBe(0);
    expect(String(log.mock.calls[1]?.[0])).toContain('<blueprint-file>');
    expect(String(log.mock.calls[1]?.[0])).not.toContain('<document.json>');
    expect(await run(['--help'], environment)).toBe(0);
    expect(String(log.mock.calls[2]?.[0])).toContain('<blueprint-file>');
    expect(providerReads).toBe(0);
    expect(compile).not.toHaveBeenCalled();
  });

  test('imports shuffled, feedback/fanout, disconnected, Each and explicit placement through real compilation and verification', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile('shuffled.json', blueprintDocument({ metadata: true }));
    const output = join(dirname(input), 'verified.factorio.ts');
    const databasePath = join(dirname(input), 'prototypes.json');
    await writeFile(databasePath, JSON.stringify(host.database));
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          databasePath,
          '--prototype-identity',
          host.environment.prototypes!.identity,
          '--output',
          output,
          input,
        ],
        { trustedEntityReplayContext: host.trustedEntityReplayContext },
      ),
    ).toBe(0);

    const report = reportAt(log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(compile).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({
      ok: true,
      source: { path: output, text: expect.any(String) },
      output,
      verification: {
        state: 'verified',
        entityCount: 4,
        networkCount: expect.any(Number),
      },
      correspondence: {
        entities: [
          { entityNumber: 12, family: 'arithmetic' },
          { entityNumber: 400, family: 'constant' },
          { entityNumber: 11, family: 'arithmetic' },
          { entityNumber: 13, family: 'constant' },
        ],
      },
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ path: '$.blueprint.label', message: expect.any(String) }),
      ]),
    });
    expect(report.source.path).toBe(resolve(output));
    expect(report.source.text).toBe(compile.mock.calls[0]?.[0].text);
    expect(await readFile(output, 'utf8')).toBe(report.source.text);

    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceApi.compileSourceProgram
    >;
    const verified = report.diagnostics.filter(
      (diagnostic: { readonly category?: string }) =>
        diagnostic.category === 'source-verification-mismatch',
    );
    expect(verified).toEqual([]);
    const actualWarnings = compilation.pipelineDiagnostics.filter(
      ({ severity }) => severity === 'warning',
    );
    const reportedWarnings = report.diagnostics.filter(
      (diagnostic: { readonly severity?: string }) => diagnostic.severity === 'warning',
    );
    expect(actualWarnings.length).toBeGreaterThan(0);
    expect(reportedWarnings).toEqual(actualWarnings);
    expect(
      report.diagnostics.filter(
        (diagnostic: { readonly code?: string }) => diagnostic.code === 'CL2001',
      ),
    ).toEqual(actualWarnings.filter(({ code }) => code === 'CL2001'));
    const arithmetic = compilation.resolvedCircuit?.ir.producers.find(
      ({ kind, config }) =>
        kind === 'arithmetic' && config.left.kind === 'each' && config.output.kind === 'each',
    );
    expect(arithmetic?.kind).toBe('arithmetic');
    expect(arithmetic?.provenance.source).toBeDefined();
  });

  test('imports a packed-RGB Lamp in a mixed circuit with pinned profiles and preserves input', async () => {
    const pinned = await pinnedCanonicalHost();
    const documentText = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 10,
            name: 'constant-combinator',
            position: { x: 0, y: 0 },
            control_behavior: { is_on: true, sections: { sections: [] } },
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
    const input = await temporaryFile('mixed-lamp.json', documentText);
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const jsonOutput = join(dirname(input), 'mixed-lamp.factorio.ts');
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    const jsonExitCode = await run(
      [
        'blueprint',
        'import',
        '--json',
        '--prototypes',
        provider,
        '--prototype-identity',
        pinned.prototypes.identity,
        '--output',
        jsonOutput,
        input,
      ],
      { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
    );
    expect(jsonExitCode, JSON.stringify({ log: log.mock.calls, errors: error.mock.calls })).toBe(0);
    const jsonReport = reportAt(log);
    expect(error).not.toHaveBeenCalled();
    expect(jsonReport).toMatchObject({
      ok: true,
      verification: { state: 'verified', entityCount: 2, networkCount: 2 },
      correspondence: {
        entities: [
          { entityNumber: 10, family: 'constant' },
          { entityNumber: 20, family: 'ordinary', name: 'e2' },
        ],
      },
    });
    expect(jsonReport.source.text).toContain('["color_mode"]: 2');
    expect(jsonReport.source.text).toContain(
      'Entity("small-lamp", {\n  ["control_behavior"]: {\n    ["color_mode"]: 2,',
    );
    expect(jsonReport.source.text).toContain('e2(net1);');
    expect(jsonReport.source.text).toContain('["inventory"]: 1');
    expect(jsonReport.source.text).not.toContain('raw: {');
    expect(await readFile(input, 'utf8')).toBe(documentText);
    expect(await readFile(jsonOutput, 'utf8')).toBe(jsonReport.source.text);
    const jsonCompilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceApi.compileSourceProgram
    >;
    expect(jsonCompilation.resolvedCircuit?.ir.entities).toHaveLength(2);
    expect(jsonCompilation.resolvedCircuit?.ir.producers).toHaveLength(1);
    const lampEntity = jsonCompilation.resolvedCircuit?.ir.entities.find(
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

    const exchange = `  ${await encodeBlueprintExchange(parseLosslessJson(documentText))}  \n`;
    const exchangeInput = await temporaryFile('mixed-lamp.exchange', exchange);
    const exchangeOutput = join(dirname(input), 'mixed-lamp-exchange.factorio.ts');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          '--output',
          exchangeOutput,
          exchangeInput,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const exchangeReport = reportAt(log);
    expect(error).not.toHaveBeenCalled();
    expect(exchangeReport.source.text).toBe(jsonReport.source.text);
    expect(exchangeReport.verification).toEqual(jsonReport.verification);
    expect(
      exchangeReport.correspondence.networks.map(
        ({ network, name }: { network: string; name: string }) => [network, name],
      ),
    ).toEqual(
      jsonReport.correspondence.networks.map(
        ({ network, name }: { network: string; name: string }) => [network, name],
      ),
    );
    expect(await readFile(exchangeInput, 'utf8')).toBe(exchange);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(compile.mock.calls[0]?.[0]).toEqual(jsonReport.source);
    expect(compile.mock.calls[1]?.[0]).toEqual(exchangeReport.source);
  });

  test('imports and recompiles the complete placed native capture through JSON and exchange with the pinned provider', async () => {
    // Factorio/Space Age 2.1.24 capture; roots iron-chest and sulfuric-acid;
    // raw owner report SHA-256: 544a2e80de465625ea579d0ef2eaf6dee4db8fb80c18141e911c6a8ac45033d0.
    const fixture = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameterization-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const original = JSON.parse(fixture) as {
      blueprint: { entities: unknown[]; wires: unknown[] };
    };
    expect(original.blueprint.entities).toHaveLength(19);
    expect(original.blueprint.wires).toHaveLength(11);

    const pinned = await pinnedCanonicalHost();
    const input = await temporaryFile('placed-native.json', fixture);
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const output = join(dirname(input), 'placed-native.factorio.ts');
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          '--output',
          output,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);

    const report = reportAt(log);
    expect(error).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      ok: true,
      verification: { state: 'verified', entityCount: 19 },
    });
    expect(report.correspondence.entities).toHaveLength(19);
    expect(report.source.text.match(/\.at\(/g)).toHaveLength(19);
    expect(report.source.text).toContain('importFrom: "nauvis"');
    expect(report.source.text).toContain('index: 0');
    expect(await readFile(output, 'utf8')).toBe(report.source.text);
    expect(compile).toHaveBeenCalledOnce();
    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceApi.compileSourceProgram
    >;
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(19);

    const exchange = await encodeBlueprintExchange(parseLosslessJson(fixture));
    const exchangeInput = await temporaryFile('placed-native.exchange', exchange);
    const exchangeOutput = join(dirname(input), 'placed-native-exchange.factorio.ts');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          '--output',
          exchangeOutput,
          exchangeInput,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const exchangeReport = reportAt(log);
    const originalCorrespondence = report.correspondence as BlueprintSourceCorrespondence;
    const exchangeCorrespondence = exchangeReport.correspondence as BlueprintSourceCorrespondence;
    expect(error).not.toHaveBeenCalled();
    expect(exchangeReport).toMatchObject({
      ok: true,
      verification: { state: 'verified', entityCount: 19 },
    });
    expect(exchangeReport.source.text).toBe(report.source.text);
    expect(
      exchangeCorrespondence.entities.map(({ entityNumber, path, name, family }) => [
        entityNumber,
        path,
        name,
        family,
      ]),
    ).toEqual(
      originalCorrespondence.entities.map(({ entityNumber, path, name, family }) => [
        entityNumber,
        path,
        name,
        family,
      ]),
    );
    expect(exchangeCorrespondence.networks.map(({ network, name }) => [network, name])).toEqual(
      originalCorrespondence.networks.map(({ network, name }) => [network, name]),
    );
    expect(exchangeReport.verification).toEqual(report.verification);
    expect(await readFile(exchangeOutput, 'utf8')).toBe(report.source.text);
    expect(await readFile(input, 'utf8')).toBe(fixture);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('reconstructs the native parameter matrix fields, topology, and snapped positions', async () => {
    const fixture = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameter-matrix-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const provenanceText = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-parameter-matrix-placed.provenance.json',
        import.meta.url,
      ),
      'utf8',
    );
    const provenance = JSON.parse(provenanceText) as {
      quantityObservations: readonly { observed: number }[];
    };
    const pinned = await pinnedCanonicalHost();
    const input = await temporaryFile('native-parameter-matrix.json', fixture);
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const output = join(dirname(input), 'native-parameter-matrix.factorio.ts');
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          '--output',
          output,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);

    const report = reportAt(log);
    expect(error).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      ok: true,
      verification: { state: 'verified', entityCount: 39, networkCount: 96 },
    });
    expect(report.correspondence.entities).toHaveLength(39);
    expect(report.correspondence.networks).toHaveLength(24);
    expect(report.source.text.match(/const net\d+ = new Network<[RG]>\(\);/g)).toHaveLength(6);
    expect(report.source.text.match(/: Network<[RG]> = e\d+;/g)).toHaveLength(18);
    expect(report.source.text.match(/\.at\(/g)).toHaveLength(39);
    for (const x of [-16.5, -12.5, -4.5, 7.5, 17.5, -13, -1, 11]) {
      expect(report.source.text).toMatch(new RegExp(`\\.at\\(${x},`));
    }
    expect(report.source.text).toContain('Signal("item","engine-unit","rare")');
    expect(report.source.text).toContain('Signal("item","engine-unit","normal")');
    expect(report.source.text).toContain('Signal("item","engine-unit","legendary")');
    for (const multiplier of [900001, 900002, 900003]) {
      expect(report.source.text).toContain(`multiplier: ${multiplier}`);
    }
    expect(await readFile(output, 'utf8')).toBe(report.source.text);

    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceApi.compileSourceProgram
    >;
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    const ir = compilation.resolvedCircuit?.ir;
    expect(ir).toBeDefined();
    if (ir === undefined) throw new Error('Expected the captured matrix to compile to an IR.');
    const counts = ir.producers.reduce<Record<string, number>>((result, producer) => {
      result[producer.kind] = (result[producer.kind] ?? 0) + 1;
      return result;
    }, {});
    expect(counts).toEqual({ constant: 21, arithmetic: 6, decider: 6, selector: 6 });
    expect(ir.networks).toHaveLength(45);
    expect(ir.entities).toHaveLength(39);

    const constantConfigurationAt = (x: number, y: number) => {
      const physical = ir.entities.find(
        ({ prototypeName, placement }) =>
          prototypeName === 'constant-combinator' && placement?.x === x && placement.y === y,
      );
      if (physical === undefined) throw new Error(`Missing reconstructed Constant at ${x},${y}.`);
      const producer = ir.producers.find(({ entityId }) => entityId === physical.id);
      if (producer?.kind !== 'constant' || !('configuration' in producer.config)) {
        throw new Error(`Missing reconstructed Constant producer at ${x},${y}.`);
      }
      return producer.config.configuration;
    };
    const numericMarkerValues = constantConfigurationAt(-12.5, -24.5).sections[0]!.filters.map(
      ({ value }) => value,
    );
    expect(numericMarkerValues).toEqual(
      provenance.quantityObservations.flatMap(({ observed }) => Array(6).fill(observed)),
    );
    const rootQualityFilters = constantConfigurationAt(-12.5, -28.5).sections[0]!.filters;
    expect(rootQualityFilters).toContainEqual(
      expect.objectContaining({
        signal: signal('item', 'engine-unit', 'rare'),
        value: 41001,
      }),
    );
    expect(rootQualityFilters).toContainEqual(
      expect.objectContaining({
        signal: signal('item', 'engine-unit', 'normal'),
        value: 41002,
      }),
    );
    expect(rootQualityFilters).toContainEqual(
      expect.objectContaining({
        signal: signal('item', 'engine-unit', 'legendary'),
        value: 41003,
      }),
    );
    expect(
      constantConfigurationAt(17.5, -28.5).sections.map(({ multiplier, filters }) => ({
        multiplier,
        filters: filters.map(({ signal: rowSignal, value }) => ({ signal: rowSignal, value })),
      })),
    ).toEqual([
      {
        multiplier: 900001,
        filters: [{ signal: signal('virtual', 'signal-A', 'normal'), value: 1 }],
      },
      {
        multiplier: 900002,
        filters: [{ signal: signal('virtual', 'signal-B', 'normal'), value: 1 }],
      },
      {
        multiplier: 900003,
        filters: [{ signal: signal('virtual', 'signal-C', 'normal'), value: 1 }],
      },
    ]);

    const numericValues = [2, 4, 5, 7, 8, 11];
    const arithmeticValues = ir.producers.flatMap((producer) =>
      producer.kind === 'arithmetic' && producer.config.right.kind === 'constant'
        ? [producer.config.right.value]
        : [],
    );
    expect([...arithmeticValues].sort((a, b) => a - b)).toEqual(numericValues);
    const selectorValues = ir.producers.flatMap((producer) =>
      producer.kind === 'selector' && producer.config.operation === 'select'
        ? [producer.config.index]
        : [],
    );
    expect([...selectorValues].sort((a, b) => Number(a) - Number(b))).toEqual(numericValues);
    const deciderValues = ir.producers.flatMap((producer) => {
      if (producer.kind !== 'decider' || producer.config.condition.kind !== 'compare') return [];
      const values =
        producer.config.condition.right.kind === 'constant'
          ? [producer.config.condition.right.value]
          : [];
      return [
        ...values,
        ...producer.config.outputs.flatMap((row) => (row.mode === 'constant' ? [row.value] : [])),
        ...(producer.config.elseOutputs ?? []).flatMap((row) =>
          row.mode === 'constant' ? [row.value] : [],
        ),
      ];
    });
    expect([...deciderValues].sort((a, b) => a - b)).toEqual(
      numericValues.flatMap((value) => [value, value, value]),
    );
    const longPlacements = ir.entities
      .filter(
        ({ configuration }) =>
          configuration !== undefined &&
          ['arithmetic', 'decider', 'selector'].includes(configuration.mode),
      )
      .map(({ placement }) => placement);
    expect(longPlacements).toHaveLength(18);
    expect(longPlacements.every((placement) => placement?.direction === 4)).toBe(true);
    expect(
      [...new Set(longPlacements.map((placement) => placement?.x))].sort((a, b) => a! - b!),
    ).toEqual([-13, -1, 11]);

    const exchange = await encodeBlueprintExchange(parseLosslessJson(fixture));
    const exchangeInput = await temporaryFile('native-parameter-matrix.exchange', exchange);
    const exchangeOutput = join(dirname(input), 'native-parameter-matrix-exchange.factorio.ts');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          '--output',
          exchangeOutput,
          exchangeInput,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const exchangeReport = reportAt(log);
    const jsonCorrespondence = report.correspondence as BlueprintSourceCorrespondence;
    const exchangeCorrespondence = exchangeReport.correspondence as BlueprintSourceCorrespondence;
    expect(exchangeReport.source.text).toBe(report.source.text);
    expect(
      exchangeCorrespondence.entities.map(({ entityNumber, path, name, family }) => [
        entityNumber,
        path,
        name,
        family,
      ]),
    ).toEqual(
      jsonCorrespondence.entities.map(({ entityNumber, path, name, family }) => [
        entityNumber,
        path,
        name,
        family,
      ]),
    );
    expect(exchangeCorrespondence.networks.map(({ network, name }) => [network, name])).toEqual(
      jsonCorrespondence.networks.map(({ network, name }) => [network, name]),
    );
    expect(exchangeReport.verification).toEqual(report.verification);
    expect(await readFile(exchangeOutput, 'utf8')).toBe(report.source.text);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('reconstructs the captured stack-size and fixed-quality roles from JSON and exchange', async () => {
    const fixture = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const pinned = await pinnedCanonicalHost();
    const input = await temporaryFile('native-stack-quality.json', fixture);
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    const assertReconstruction = (report: Record<string, any>) => {
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: 16 },
      });
      expect(report.correspondence.entities).toHaveLength(16);
      expect(report.source.text.match(/\.at\(/g)).toHaveLength(16);
      expect(report.source.text.match(/: Network<[RG]> = e\d+;/g)).toHaveLength(7);
      expect(report.source.text).toContain('Signal("item","engine-unit","rare")');
      expect(report.source.text).toContain('Signal("item","engine-unit","normal")');
      expect(report.source.text).toContain('Signal("item","engine-unit","legendary")');
      expect(report.source.text).toContain('.at(-13,2.5,4)');

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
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

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const jsonReport = reportAt(log);
    assertReconstruction(jsonReport);

    const exchange = await encodeBlueprintExchange(parseLosslessJson(fixture));
    await writeFile(input, exchange);
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const exchangeReport = reportAt(log);
    assertReconstruction(exchangeReport);
    expect(exchangeReport.source.text).toBe(jsonReport.source.text);
    expect(exchangeReport.correspondence).toEqual(jsonReport.correspondence);
    expect(exchangeReport.verification).toEqual(jsonReport.verification);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });

  test('reconstructs the native formula-retention placement without changing its input', async () => {
    const fixture = await readFile(
      new URL(
        '../../../packages/compiler/src/fixtures/native-formula-retention-placed.blueprint.json',
        import.meta.url,
      ),
      'utf8',
    );
    const pinned = await pinnedCanonicalHost();
    const input = await temporaryFile('native-formula-retention.json', fixture);
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const { log, error } = capture();
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const assertReconstruction = (report: Record<string, any>) => {
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: 1 },
        correspondence: { entities: [{ entityNumber: 1, family: 'constant' }] },
      });
      expect(report.source.text).toContain('Signal("virtual","signal-A","normal")');
      expect(report.source.text).toContain('Signal("virtual","signal-F","normal")');

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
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

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const jsonReport = reportAt(log);
    assertReconstruction(jsonReport);
    expect(await readFile(input, 'utf8')).toBe(fixture);

    const exchange = await encodeBlueprintExchange(parseLosslessJson(fixture));
    await writeFile(input, exchange);
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          input,
        ],
        { trustedEntityReplayContext: pinned.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const exchangeReport = reportAt(log);
    assertReconstruction(exchangeReport);
    expect(exchangeReport.source.text).toBe(jsonReport.source.text);
    expect(exchangeReport.correspondence).toEqual(jsonReport.correspondence);
    expect(exchangeReport.verification).toEqual(jsonReport.verification);
    expect(await readFile(input, 'utf8')).toBe(exchange);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });

  test('imports raw JSON and decoded exchange documents with equal verified results', async () => {
    const host = await canonicalHost();
    const sourceText = blueprintDocument({ metadata: true });
    const jsonPath = await temporaryFile('equal.json', sourceText);
    const exchange = await encodeBlueprintExchange(parseLosslessJson(sourceText));
    const { log } = capture();
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const importDocument = vi.spyOn(
      blueprintImportApi,
      'importCanonicalBlueprintSourceFromDocument',
    );
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    expect(await run(['blueprint', 'import', '--json', jsonPath], host.environment)).toBe(0);
    const jsonReport = reportAt(log);
    await writeFile(jsonPath, exchange);
    log.mockClear();
    expect(await run(['blueprint', 'import', '--json', jsonPath], host.environment)).toBe(0);
    const exchangeReport = reportAt(log);

    expect(importCore).toHaveBeenCalledTimes(1);
    expect(importCore.mock.calls[0]?.[0]).toBe(sourceText);
    expect(importDocument).toHaveBeenCalledTimes(1);
    expect(stringifyLosslessJson(importDocument.mock.calls[0]?.[0]!)).toBe(sourceText);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(exchangeReport.source.text).toBe(jsonReport.source.text);
    expect(exchangeReport.correspondence).toEqual(jsonReport.correspondence);
    expect(exchangeReport.verification).toEqual(jsonReport.verification);
    expect(exchangeReport.diagnostics).toEqual(jsonReport.diagnostics);
  });

  test('preserves the complete circuit and copper edge set through real CLI JSON and exchange imports', async () => {
    const pinned = await pinnedCanonicalHost();
    const provider = await temporaryFile('space-age-2.1.24.json', pinned.providerSource);
    const document = physicalWireMatrixDocument();
    const sourceText = JSON.stringify(document);
    const jsonInput = await temporaryFile('physical-wire-matrix.json', sourceText);
    const exchangeInput = await exchangeFile('physical-wire-matrix.exchange', sourceText, ' \n\t');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    for (const input of [jsonInput, exchangeInput]) {
      log.mockClear();
      const exitCode = await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          pinned.prototypes.identity,
          input,
        ],
        {},
      );
      expect(exitCode, JSON.stringify({ log: log.mock.calls, errors: error.mock.calls })).toBe(0);
      const report = reportAt(log);
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: 9 },
        correspondence: { wires: expect.any(Array) },
      });
      expect(report.correspondence.wires).toHaveLength(document.blueprint.wires.length);
      expect(error).not.toHaveBeenCalled();
      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
      >;
      expect(
        compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
      ).toEqual([]);
      if (compilation.resolvedCircuit === undefined) {
        throw new Error('Expected the CLI import to compile a resolved circuit.');
      }
      assertNativeWireTopology(
        document.blueprint.wires,
        report.correspondence as BlueprintSourceCorrespondence,
        compilation.resolvedCircuit.ir,
      );
    }
    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('imports canonical Decider JSON and exchange with exact exclusive source output', async () => {
    const host = await canonicalHost();
    const sourceText = deciderDocument();
    const jsonInput = await temporaryFile('decider.json', sourceText);
    const exchangeInput = await exchangeFile('decider.exchange', sourceText);
    const jsonOutput = join(dirname(jsonInput), 'decider-json.factorio.ts');
    const exchangeOutput = join(dirname(exchangeInput), 'decider-exchange.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    for (const [input, output] of [
      [jsonInput, jsonOutput],
      [exchangeInput, exchangeOutput],
    ] as const) {
      log.mockClear();
      expect(
        await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
      ).toBe(0);
      const report = reportAt(log);
      expect(error).not.toHaveBeenCalled();
      expect(report).toMatchObject({
        ok: true,
        output: resolve(output),
        source: { path: resolve(output), text: expect.stringContaining('= Decider(') },
        verification: { state: 'verified', entityCount: 1 },
        correspondence: { entities: [{ entityNumber: 42, family: 'decider' }] },
      });
      expect(await readFile(output, 'utf8')).toBe(report.source.text);
      expect(compile.mock.calls.at(-1)?.[0]?.text).toBe(report.source.text);
    }

    expect(compile).toHaveBeenCalledTimes(2);
  });

  test('imports native-derived Constant defaults from JSON and exchange', async () => {
    const host = await canonicalHost();
    // Reduced from the native 2.1.23 math case: keep two ordered concrete
    // filters and omitted true/true/1 defaults; strip parameter/presentation data.
    const sourceText = JSON.stringify({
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
    const jsonInput = await temporaryFile('native-constant-defaults.json', sourceText);
    const exchangeInput = await exchangeFile('native-constant-defaults.exchange', sourceText);
    const jsonOutput = join(dirname(jsonInput), 'native-constant-json.factorio.ts');
    const exchangeOutput = join(dirname(exchangeInput), 'native-constant-exchange.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    const reports = [];
    for (const [input, output] of [
      [jsonInput, jsonOutput],
      [exchangeInput, exchangeOutput],
    ] as const) {
      log.mockClear();
      expect(
        await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
      ).toBe(0);
      const report = reportAt(log);
      reports.push(report);
      expect(error).not.toHaveBeenCalled();
      expect(report).toMatchObject({
        ok: true,
        output: resolve(output),
        source: {
          path: resolve(output),
          text: expect.stringContaining('CC(Section('),
        },
        verification: { state: 'verified', entityCount: 1 },
        correspondence: { entities: [{ entityNumber: 73, family: 'constant' }] },
      });
      expect(report.source.text).toContain('Signal("virtual","signal-A","normal")');
      expect(report.source.text).toContain('16 * Signal(');
      expect(report.source.text).toContain('Signal("virtual","signal-B","normal")');
      expect(report.source.text).toContain('2 * Signal(');
      expect(report.source.text).toContain('.at(0.5,0.5,4);');
      expect(await readFile(output, 'utf8')).toBe(report.source.text);
    }

    expect(compile).toHaveBeenCalledTimes(2);
    expect(reports[1]?.source.text).toBe(reports[0]?.source.text);
    expect(
      reports[1]?.correspondence.entities.map(
        ({
          entityNumber,
          family,
          name,
        }: {
          entityNumber: number;
          family: string;
          name: string;
        }) => ({ entityNumber, family, name }),
      ),
    ).toEqual(
      reports[0]?.correspondence.entities.map(
        ({
          entityNumber,
          family,
          name,
        }: {
          entityNumber: number;
          family: string;
          name: string;
        }) => ({ entityNumber, family, name }),
      ),
    );
    expect(reports[1]?.verification).toEqual(reports[0]?.verification);
  });

  test('imports isolated sparse Constant slots beside a wired semantic Constant through the CLI', async () => {
    const host = await canonicalHost();
    const provider = await temporaryFile(
      'sparse-constant-prototypes.json',
      JSON.stringify(host.database),
    );
    const sourceText = sparseConstantMixedBlueprintDocument();
    const input = await temporaryFile('sparse-constant.json', sourceText);
    const output = join(dirname(input), 'sparse-constant.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--prototypes',
          provider,
          '--prototype-identity',
          host.environment.prototypes!.identity,
          '--output',
          output,
          input,
        ],
        { trustedEntityReplayContext: host.trustedEntityReplayContext },
      ),
    ).toBe(0);
    const report = reportAt(log);
    expect(error).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      ok: true,
      source: { path: resolve(output), text: expect.stringContaining('raw: {') },
      verification: { state: 'verified', entityCount: 3 },
      correspondence: {
        entities: [
          { entityNumber: 1, family: 'ordinary', configurationRepresentation: 'raw' },
          { entityNumber: 2, family: 'constant' },
          { entityNumber: 3, family: 'arithmetic' },
        ],
      },
    });
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'structural-configuration-preserved' }),
    );
    expect(report.source.text).toContain('["index"]: 4');
    expect(await readFile(output, 'utf8')).toBe(report.source.text);

    const compilation = compile.mock.results[0]?.value as ReturnType<
      typeof sourceApi.compileSourceProgram
    >;
    if (compilation.resolvedCircuit === undefined) {
      throw new Error('Expected the CLI import to compile a resolved circuit.');
    }
    expect(compilation.resolvedCircuit.ir.entities).toHaveLength(3);
    expect(compilation.resolvedCircuit.ir.producers).toHaveLength(2);
    const exported = generateBlueprintJsonProjection(compilation.resolvedCircuit.ir, {
      label: 'CLI sparse Constant import',
    });
    const nativeSparse = exported.blueprint.blueprint.entities.find(
      (entity) =>
        entity.name === 'constant-combinator' &&
        JSON.stringify(entity.position) === JSON.stringify({ x: 2.5, y: 3.5 }),
    );
    expect(nativeSparse?.control_behavior).toEqual({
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
                index: 4,
                name: 'copper-plate',
                type: 'item',
                quality: 'normal',
                comparator: '=',
                count: 9,
              },
            ],
          },
        ],
      },
    });
    expect(exported.blueprint.blueprint.wires).toHaveLength(1);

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
      const refusalInput = await temporaryFile(
        `sparse-constant-refusal-${index}.json`,
        sparseConstantMixedBlueprintDocument(refusal.options),
      );
      const refusalOutput = join(dirname(refusalInput), `sparse-constant-refusal-${index}.ts`);
      log.mockClear();
      expect(
        await run(
          [
            'blueprint',
            'import',
            '--json',
            '--prototypes',
            provider,
            '--prototype-identity',
            host.environment.prototypes!.identity,
            '--output',
            refusalOutput,
            refusalInput,
          ],
          { trustedEntityReplayContext: host.trustedEntityReplayContext },
        ),
      ).toBe(2);
      const blocked = reportAt(log);
      expect(blocked).toMatchObject({
        ok: false,
        diagnostics: [expect.objectContaining({ category: refusal.category, path: refusal.path })],
      });
      expect(blocked).not.toHaveProperty('source');
      await expect(stat(refusalOutput)).rejects.toThrow();
    }
    expect(compile).toHaveBeenCalledOnce();
  });

  test('imports verified Selector JSON and exchange exclusively and refuses a newer field', async () => {
    const host = await canonicalHost();
    const sourceText = selectorDocument();
    const jsonInput = await temporaryFile('selector.json', sourceText);
    const exchangeInput = await exchangeFile('selector.exchange', sourceText);
    const jsonOutput = join(dirname(jsonInput), 'selector-json.factorio.ts');
    const exchangeOutput = join(dirname(exchangeInput), 'selector-exchange.factorio.ts');
    const refusalInput = await temporaryFile(
      'selector-new-field.json',
      sourceText.replace('"select_max":true', '"select_max":true,"select_highest_quality":true'),
    );
    const refusalOutput = join(dirname(refusalInput), 'selector-refused.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    for (const [input, output] of [
      [jsonInput, jsonOutput],
      [exchangeInput, exchangeOutput],
    ] as const) {
      log.mockClear();
      expect(
        await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
      ).toBe(0);
      const report = reportAt(log);
      expect(error).not.toHaveBeenCalled();
      expect(report).toMatchObject({
        ok: true,
        output: resolve(output),
        source: { path: resolve(output), text: expect.stringContaining('Selector(') },
        verification: { state: 'verified', entityCount: 3 },
        correspondence: {
          entities: [
            { entityNumber: 10, family: 'selector' },
            { entityNumber: 11, family: 'selector', attachmentSpans: [] },
            { entityNumber: 12, family: 'selector', attachmentSpans: [] },
          ],
        },
      });
      expect(report.source.text).toContain('signal-index');
      expect(report.source.text).toContain('iron-plate');
      expect(report.source.text).toContain('copper-plate');
      expect(report.source.text).toContain('Network<R>');
      expect(report.source.text).toContain('Network<G>');
      expect(await readFile(output, 'utf8')).toBe(report.source.text);
      expect(compile.mock.calls.at(-1)?.[0]?.text).toBe(report.source.text);
    }

    expect(compile).toHaveBeenCalledTimes(2);
    log.mockClear();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', refusalOutput, refusalInput],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      ok: false,
      error: {
        code: 'CLIBP1006',
        path: '$.blueprint.entities[0].control_behavior.select_highest_quality',
      },
      diagnostics: [expect.objectContaining({ category: 'unsupported-selector-configuration' })],
    });
    expect(compile).toHaveBeenCalledTimes(2);
    await expect(stat(refusalOutput)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('imports documented Selector defaults through JSON and exchange with exact source topology', async () => {
    const host = await canonicalHost();
    const sourceText = selectorDefaultsDocument();
    const jsonInput = await temporaryFile('selector-defaults.json', sourceText);
    const exchangeInput = await exchangeFile('selector-defaults.exchange', sourceText);
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    for (const input of [jsonInput, exchangeInput]) {
      log.mockClear();
      expect(await run(['blueprint', 'import', '--json', input], host.environment)).toBe(0);
      const report = reportAt(log);
      expect(error).not.toHaveBeenCalled();
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: 3 },
        correspondence: {
          entities: [
            { entityNumber: 20, family: 'selector', attachmentSpans: expect.any(Array) },
            { entityNumber: 21, family: 'selector', attachmentSpans: expect.any(Array) },
            { entityNumber: 22, family: 'selector', attachmentSpans: [] },
          ],
        },
      });
      expect(report.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*true,\s*index:\s*7/,
      );
      expect(report.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*false,\s*index:\s*Signal\("item","signal-index"\)/,
      );
      expect(report.source.text).toMatch(
        /operation:\s*"select",\s*selectMax:\s*true,\s*index:\s*0/,
      );
      expect(report.source.text).not.toContain('index_comparator');

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
      >;
      const ir = compilation.resolvedCircuit?.ir;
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
    expect(compile.mock.calls[0]?.[0].text).toBe(compile.mock.calls[1]?.[0].text);
  });

  test('imports omitted native Decider and placement defaults through the CLI', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile(
      'decider-omitted-defaults.json',
      deciderDocument({ omittedDefaults: true }),
    );
    const output = join(dirname(input), 'imported-decider.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log } = capture();

    expect(
      await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
    ).toBe(0);
    expect(reportAt(log)).toMatchObject({
      ok: true,
      source: { text: expect.stringContaining('.at(0,0,0);') },
      verification: { state: 'verified', entityCount: 1 },
    });
    expect(compile).toHaveBeenCalledOnce();
    expect(await readFile(output, 'utf8')).toBe(reportAt(log).source.text);
  });

  test('imports documented Arithmetic defaults through JSON and exchange with exact topology', async () => {
    const host = await canonicalHost();
    const sourceText = arithmeticDefaultsDocument();
    const jsonInput = await temporaryFile('arithmetic-defaults.json', sourceText);
    const exchangeInput = await exchangeFile('arithmetic-defaults.exchange', sourceText);
    const malformedText = sourceText.replace(
      '"arithmetic_conditions":{"first_signal"',
      '"arithmetic_conditions":{"operation":null,"first_signal"',
    );
    const malformedInput = await temporaryFile('arithmetic-malformed-default.json', malformedText);
    const malformedOutput = join(dirname(malformedInput), 'arithmetic-malformed.factorio.ts');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
    const { log, error } = capture();

    for (const input of [jsonInput, exchangeInput]) {
      log.mockClear();
      expect(await run(['blueprint', 'import', '--json', input], host.environment)).toBe(0);
      const report = reportAt(log);
      expect(error).not.toHaveBeenCalled();
      expect(report).toMatchObject({
        ok: true,
        verification: { state: 'verified', entityCount: 4 },
        correspondence: {
          entities: [
            { entityNumber: 1, family: 'constant' },
            { entityNumber: 2, family: 'constant' },
            { entityNumber: 10, family: 'arithmetic' },
            { entityNumber: 11, family: 'arithmetic' },
          ],
        },
      });
      expect(report.source.text.match(/operation:\s*"multiply",\s*right:\s*0/g)).toHaveLength(2);

      const compilation = compile.mock.results.at(-1)?.value as ReturnType<
        typeof sourceApi.compileSourceProgram
      >;
      const ir = compilation.resolvedCircuit?.ir;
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
    expect(compile).toHaveBeenCalledTimes(2);

    log.mockClear();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', malformedOutput, malformedInput],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      ok: false,
      error: {
        code: 'CLIBP1006',
        path: '$.blueprint.entities[2].control_behavior.arithmetic_conditions.operation',
      },
      diagnostics: [expect.objectContaining({ category: 'unsupported-arithmetic-configuration' })],
    });
    expect(compile).toHaveBeenCalledTimes(2);
    await expect(stat(malformedOutput)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('accepts surrounding exchange whitespace and preserves JSON whitespace', async () => {
    const host = await canonicalHost();
    const sourceText = blueprintDocument();
    const exchange = await encodeBlueprintExchange(parseLosslessJson(sourceText));
    const { log } = capture();
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');

    for (const [name, prefix, ending] of [
      ['bare.exchange', '', ''],
      ['lf.exchange', '', '\n'],
      ['crlf.exchange', '', '\r\n'],
      ['two-newlines.exchange', '', '\n\n'],
      ['leading-space.exchange', ' ', ''],
      ['envelope.exchange', '\r\n\t', '\r\n '],
    ] as const) {
      const path = await temporaryFile(name, `${prefix}${exchange}${ending}`);
      expect(await run(['blueprint', 'import', '--json', path], host.environment)).toBe(0);
      log.mockClear();
    }

    const jsonWithWhitespace = ` \n${sourceText}\t `;
    const jsonPath = await temporaryFile('whitespace.json', jsonWithWhitespace);
    expect(await run(['blueprint', 'import', '--json', jsonPath], host.environment)).toBe(0);
    expect(importCore.mock.calls.at(-1)?.[0]).toBe(jsonWithWhitespace);

    for (const [name, text, code] of [
      ['wrapped.exchange', `${exchange.slice(0, 8)}\n${exchange.slice(8)}`, 'BEX1002'],
      ['internal-space.exchange', `${exchange.slice(0, 8)} ${exchange.slice(8)}`, 'BEX1002'],
    ] as const) {
      const path = await temporaryFile(name, text);
      log.mockClear();
      expect(await run(['blueprint', 'import', '--json', path], host.environment)).toBe(2);
      expect(reportAt(log)).toMatchObject({ ok: false, error: { code, path: '$' } });
      expect(reportAt(log)).not.toHaveProperty('source');
    }
  });

  test('preserves exchange codec failures and paths without compiling or creating output', async () => {
    const host = await canonicalHost();
    const oversized = `0${'A'.repeat(DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEncodedCharacters)}`;
    const cases = [
      ['malformed-base64.exchange', '0!', 'BEX1002'],
      ['malformed-deflate.exchange', '0AAAAAA==', 'BEX1005'],
      ['over-encoded-limit.exchange', oversized, 'BEX1003'],
    ] as const;
    const { log, error } = capture();
    const importCore = vi.spyOn(blueprintImportApi, 'importCanonicalBlueprintSource');
    const compile = vi.spyOn(sourceApi, 'compileSourceProgram');

    for (const [name, text, code] of cases) {
      const input = await temporaryFile(name, text);
      const output = join(dirname(input), `${name}.factorio.ts`);
      expect(
        await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
      ).toBe(2);
      expect(reportAt(log)).toMatchObject({ ok: false, error: { code, path: '$' } });
      expect(reportAt(log)).not.toHaveProperty('source');
      expect(reportAt(log)).not.toHaveProperty('correspondence');
      await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
      log.mockClear();
    }

    expect(importCore).not.toHaveBeenCalled();
    expect(compile).not.toHaveBeenCalled();

    const malformedPath = await temporaryFile('plain-malformed.exchange', '0!');
    expect(await run(['blueprint', 'import', malformedPath], host.environment)).toBe(2);
    expect(error.mock.calls.map(([line]) => String(line)).join('\n')).toContain('BEX1002 $:');
  });

  test('keeps decoded refusals located, avoids partial output, and leaves JSON independent of streams', async () => {
    const host = await canonicalHost();
    const unsupportedRoot = await exchangeFile('book.exchange', '{"blueprint_book":{}}');
    const negativeZero = await exchangeFile(
      'negative-zero.exchange',
      blueprintDocument().replace('"multiplier":1,', '"multiplier":-0,'),
    );
    const validExchange = await exchangeFile('stream-capability.exchange', blueprintDocument());
    const { log } = capture();

    const unsupportedOutput = join(dirname(unsupportedRoot), 'unsupported.factorio.ts');
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', unsupportedOutput, unsupportedRoot],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint_book' },
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    await expect(stat(unsupportedOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    const negativeOutput = join(dirname(negativeZero), 'negative-zero.factorio.ts');
    log.mockClear();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', negativeOutput, negativeZero],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint.entities[1]' },
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    await expect(stat(negativeOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    log.mockClear();
    expect(await run(['blueprint', 'import', '--json', validExchange], host.environment)).toBe(2);
    expect(reportAt(log)).toMatchObject({ error: { code: 'BEX1004', path: '$' } });
    log.mockClear();
    const jsonPath = await temporaryFile('without-streams.json', blueprintDocument());
    expect(await run(['blueprint', 'import', '--json', jsonPath], host.environment)).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, verification: { state: 'verified' } });
  });

  test('writes successful exchange output exclusively and preserves existing bytes', async () => {
    const host = await canonicalHost();
    const input = await exchangeFile('exclusive.exchange', blueprintDocument());
    const output = join(dirname(input), 'exchange.factorio.ts');
    const { log } = capture();

    expect(
      await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
    ).toBe(0);
    const success = reportAt(log);
    expect(success).toMatchObject({ ok: true, output: resolve(output) });
    expect(await readFile(output, 'utf8')).toBe(success.source.text);

    await writeFile(output, 'keep-existing');
    log.mockClear();
    expect(
      await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({ error: { code: 'CLIBP1003', path: resolve(output) } });
    expect(await readFile(output, 'utf8')).toBe('keep-existing');
  });

  test('prints only the generated source to stdout and uses a virtual default source path', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile('plain.json', blueprintDocument());
    const { log, error } = capture();
    expect(await run(['blueprint', 'import', '--json', input], host.environment)).toBe(0);
    const response = reportAt(log);
    expect(response.source.path).toBe(resolve(`${input}.factorio.ts`));
    expect(response).not.toHaveProperty('output');
    await expect(stat(response.source.path)).rejects.toMatchObject({ code: 'ENOENT' });
    log.mockClear();
    error.mockClear();

    expect(await run(['blueprint', 'import', input], host.environment)).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    const generated = String(log.mock.calls[0]?.[0]);
    expect(generated).toContain('CC(Section(');
    expect(generated).toContain('left: Each(pair(');
    expect(generated).toContain('output: EACH');
    expect(generated).not.toContain('ok":true');
    expect(error).toHaveBeenCalled();
    expect(error.mock.calls.some(([line]) => String(line).includes('CL2001'))).toBe(true);

    const output = join(dirname(input), 'plain-output.factorio.ts');
    log.mockClear();
    error.mockClear();
    expect(await run(['blueprint', 'import', '--output', output, input], host.environment)).toBe(0);
    expect(log.mock.calls[0]?.[0]).toBe(`Wrote ${resolve(output)}`);
    expect(error.mock.calls.some(([line]) => String(line).includes('CL2001'))).toBe(true);
    expect(await readFile(output, 'utf8')).toContain('const e1');
  });

  test('requires trusted context even for an empty blueprint and does not use a fallback', async () => {
    const input = await temporaryFile('empty.json', '{"blueprint":{"entities":[],"wires":[]}}');
    const { log } = capture();
    expect(await run(['blueprint', 'import', '--json', input])).toBe(2);
    expect(reportAt(log)).toMatchObject({
      ok: false,
      error: {
        code: 'CLIBP1006',
        message: expect.stringContaining('trusted Entity replay context'),
      },
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    expect(reportAt(log)).not.toHaveProperty('correspondence');
  });

  test('refuses a missing exact profile and a same-type modded name at the native entity path', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile(
      'constant.json',
      JSON.stringify({
        blueprint: {
          entities: [
            {
              entity_number: 1,
              name: 'constant-combinator',
              position: { x: 0, y: 0 },
              direction: 0,
              control_behavior: constantBehavior(),
            },
          ],
          wires: [],
        },
      }),
    );
    const missingProfileContext = createTrustedEntityReplayContext({
      database: host.trustedEntityReplayContext.database,
      source: 'synthetic',
      evidenceIdentity: 'missing-import-profile-evidence',
      policyIdentity: 'missing-import-profile-policy',
      profiles: [host.profiles[1]!],
    });
    const { log } = capture();
    const missingOutput = join(dirname(input), 'missing-profile.ts');
    expect(
      await run(['blueprint', 'import', '--json', '--output', missingOutput, input], {
        ...host.environment,
        trustedEntityReplayContext: missingProfileContext,
      }),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      ok: false,
      error: { code: 'CLIBP1006', path: '$.blueprint.entities[0].name' },
      diagnostics: [expect.objectContaining({ category: 'missing-profile-selection' })],
    });
    await expect(stat(missingOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    const moddedName = 'modded-arithmetic-combinator';
    const moddedProfile: EntityProfile = {
      ...host.profiles[1]!,
      ref: {
        ...host.profiles[1]!.ref,
        prototypeKey: `entity:${moddedName}` as EntityProfile['ref']['prototypeKey'],
        profileId: 'profile:modded-arithmetic-import' as EntityProfileId,
      },
      prototypeType: 'arithmetic-combinator',
    };
    const sameTypeModdedContext = createTrustedEntityReplayContext({
      database: host.trustedEntityReplayContext.database,
      source: 'synthetic',
      evidenceIdentity: 'modded-import-profile-evidence',
      policyIdentity: 'modded-import-profile-policy',
      profiles: [moddedProfile],
    });
    const moddedInput = await temporaryFile(
      'modded.json',
      JSON.stringify({
        blueprint: {
          entities: [
            { entity_number: 2, name: moddedName, position: { x: 0, y: 0 }, direction: 0 },
          ],
          wires: [],
        },
      }),
    );
    log.mockClear();
    expect(
      await run(['blueprint', 'import', '--json', moddedInput], {
        ...host.environment,
        trustedEntityReplayContext: sameTypeModdedContext,
      }),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'RT2027' },
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'RT2027' })]),
    });
  });

  test('refuses ambiguous exact canonical profiles without selecting one', async () => {
    const host = await canonicalHost();
    const duplicate: EntityProfile = {
      ...host.profiles[0]!,
      ref: {
        ...host.profiles[0]!.ref,
        profileId: 'profile:duplicate-constant-import' as EntityProfileId,
      },
    };
    const context = createTrustedEntityReplayContext({
      database: host.trustedEntityReplayContext.database,
      source: 'synthetic',
      evidenceIdentity: 'ambiguous-import-profile-evidence',
      policyIdentity: 'ambiguous-import-profile-policy',
      profiles: [...host.profiles, duplicate],
    });
    const input = await temporaryFile(
      'ambiguous.json',
      JSON.stringify({
        blueprint: {
          entities: [
            {
              entity_number: 1,
              name: 'constant-combinator',
              position: { x: 0, y: 0 },
              direction: 0,
              control_behavior: constantBehavior(),
            },
          ],
          wires: [],
        },
      }),
    );
    const { log } = capture();
    expect(
      await run(['blueprint', 'import', '--json', input], {
        ...host.environment,
        trustedEntityReplayContext: context,
      }),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint.entities[0].name' },
      diagnostics: [expect.objectContaining({ category: 'ambiguous-canonical-profile' })],
    });
  });

  test('preserves duplicate and dangling inventory diagnostics and refuses opaque roots', async () => {
    const host = await canonicalHost();
    const invalidInventory = await temporaryFile(
      'partial.json',
      JSON.stringify({
        blueprint: {
          entities: [
            { entity_number: 1, name: 'constant-combinator' },
            { entity_number: 1, name: 'constant-combinator' },
          ],
          wires: [[1, 1, 99, 1]],
        },
      }),
    );
    const { log } = capture();
    const partialOutput = join(dirname(invalidInventory), 'partial-refusal.factorio.ts');
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', partialOutput, invalidInventory],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint.entities[1].entity_number' },
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ category: 'duplicate-entity-number' }),
        expect.objectContaining({ category: 'dangling-wire-reference' }),
      ]),
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    await expect(stat(partialOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    const opaque = await temporaryFile('book.json', '{"blueprint_book":{}}');
    log.mockClear();
    expect(await run(['blueprint', 'import', '--json', opaque], host.environment)).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint_book' },
      diagnostics: [expect.objectContaining({ category: 'unsupported-root' })],
    });
  });

  test('preserves typed malformed JSON and UTF-8 failures with their paths', async () => {
    const host = await canonicalHost();
    const malformed = await temporaryFile('malformed.json', '{');
    const invalidUtf8 = await temporaryFile('invalid-utf8.json', new Uint8Array([0xff]));
    const { log } = capture();
    expect(await run(['blueprint', 'import', '--json', malformed], host.environment)).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'BPD1001', path: '$' },
    });
    log.mockClear();
    expect(await run(['blueprint', 'import', '--json', invalidUtf8], host.environment)).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1005', path: resolve(invalidUtf8) },
    });
  });

  test('does not publish source when assembly or native verification refuses the input', async () => {
    const host = await canonicalHost();
    const unsupportedFieldInput = await temporaryFile(
      'unsupported-field.json',
      JSON.stringify({
        blueprint: {
          entities: [
            {
              entity_number: 1,
              name: 'constant-combinator',
              position: { x: 0, y: 0 },
              direction: 0,
              control_behavior: constantBehavior(),
              unsupported_extra: true,
            },
          ],
          wires: [],
        },
      }),
    );
    const assemblyOutput = join(dirname(unsupportedFieldInput), 'assembly-refusal.ts');
    const { log } = capture();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', assemblyOutput, unsupportedFieldInput],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1006', path: '$.blueprint.entities[0].unsupported_extra' },
      diagnostics: [expect.objectContaining({ category: 'unsupported-source-field' })],
    });
    await expect(stat(assemblyOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    const invalidEntityFieldInput = await temporaryFile(
      'invalid-entity-field.json',
      JSON.stringify({
        blueprint: {
          entities: [
            {
              entity_number: 94,
              name: 'small-lamp',
              position: { x: 0, y: 0 },
              control_behavior: { color_mode: 2, use_colors: true },
              definitely_not_a_blueprint_field: true,
            },
          ],
          wires: [],
        },
      }),
    );
    const invalidEntityFieldOutput = join(dirname(invalidEntityFieldInput), 'invalid-field.ts');
    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--output',
          invalidEntityFieldOutput,
          invalidEntityFieldInput,
        ],
        host.environment,
      ),
    ).toBe(0);
    const preservedOrdinaryConfiguration = reportAt(log);
    expect(preservedOrdinaryConfiguration).toMatchObject({
      ok: true,
      verification: { state: 'verified', entityCount: 1 },
    });
    expect(preservedOrdinaryConfiguration.source.text).toContain('raw: {');
    expect(preservedOrdinaryConfiguration.source.text).toContain(
      '["definitely_not_a_blueprint_field"]: true',
    );
    expect(await readFile(invalidEntityFieldOutput, 'utf8')).toBe(
      preservedOrdinaryConfiguration.source.text,
    );

    const negativeZeroInput = await temporaryFile(
      'negative-zero.json',
      blueprintDocument().replace('"multiplier":1,', '"multiplier":-0,'),
    );
    const verificationOutput = join(dirname(negativeZeroInput), 'verification-refusal.ts');
    log.mockClear();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', verificationOutput, negativeZeroInput],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: {
        code: 'CLIBP1006',
        path: '$.blueprint.entities[1]',
        message: expect.stringContaining('Reprojected native configuration'),
      },
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          category: 'source-verification-mismatch',
          entityNumber: 400,
          path: '$.blueprint.entities[1]',
          source: expect.objectContaining({ start: expect.any(Number), end: expect.any(Number) }),
        }),
      ]),
    });
    await expect(stat(verificationOutput)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(reportAt(log)).not.toHaveProperty('source');
    expect(JSON.stringify(reportAt(log))).not.toContain('severity":"error"');
    expect(JSON.stringify(reportAt(log))).not.toContain('diagnosticContext');

    log.mockClear();
    expect(
      await run(
        [
          'blueprint',
          'import',
          '--json',
          '--reroute-circuit-wires',
          '--output',
          verificationOutput,
          negativeZeroInput,
        ],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: {
        code: 'CLIBP1006',
        message: expect.stringContaining('Reprojected native configuration'),
      },
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    await expect(stat(verificationOutput)).rejects.toMatchObject({ code: 'ENOENT' });

    const { error } = capture();
    expect(await run(['blueprint', 'import', negativeZeroInput], host.environment)).toBe(2);
    const stderr = error.mock.calls.map(([line]) => String(line)).join('\n');
    expect(stderr).toContain('$.blueprint.entities[1]');
    expect(stderr).toContain(`Generated source ${resolve(`${negativeZeroInput}.factorio.ts`)}:`);
  });

  test('never publishes source when the ordinary compiler boundary fails', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile('compiler-failure.json', blueprintDocument());
    const output = join(dirname(input), 'compiler-failure.factorio.ts');
    const { log } = capture();
    vi.spyOn(sourceApi, 'compileSourceProgram').mockImplementationOnce(() => {
      throw new Error('synthetic compiler boundary failure');
    });
    expect(
      await run(['blueprint', 'import', '--json', '--output', output, input], host.environment),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1000', message: 'synthetic compiler boundary failure' },
    });
    expect(reportAt(log)).not.toHaveProperty('source');
    await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('preserves existing input and output bytes with exclusive creation', async () => {
    const host = await canonicalHost();
    const input = await temporaryFile('same.json', blueprintDocument());
    const original = await readFile(input, 'utf8');
    const { log } = capture();
    expect(
      await run(['blueprint', 'import', '--json', '--output', input, input], host.environment),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({ error: { code: 'CLIBP1003', path: resolve(input) } });
    expect(await readFile(input, 'utf8')).toBe(original);

    const existingOutput = await temporaryFile('existing.factorio.ts', 'sentinel');
    log.mockClear();
    expect(
      await run(
        ['blueprint', 'import', '--json', '--output', existingOutput, input],
        host.environment,
      ),
    ).toBe(2);
    expect(reportAt(log)).toMatchObject({
      error: { code: 'CLIBP1003', path: resolve(existingOutput) },
    });
    expect(await readFile(existingOutput, 'utf8')).toBe('sentinel');
  });

  test('keeps codec and source-export dispatch unchanged', async () => {
    const input = await temporaryFile('codec.json', '{"blueprint":{"entities":[],"wires":[]}}');
    const { log } = capture();
    expect(await run(['blueprint', 'encode', '--json', input])).toBe(0);
    expect(reportAt(log)).toMatchObject({ ok: true, exchange: expect.stringMatching(/^0/) });
    log.mockClear();
    expect(await run(['blueprint', 'export', '--help'])).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain('blueprint export');
    expect(String(log.mock.calls[0]?.[0])).not.toContain('blueprint import');
  });
});
