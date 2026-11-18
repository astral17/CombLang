import { classifyBlueprintDocument } from '@comblang/blueprint/classification';
import { parseLosslessJson } from '@comblang/blueprint/document';
import { analyzeBlueprintImport } from '@comblang/blueprint/import-analysis';
import { sourceFileId } from '@comblang/shared';
import { constantConfigurationLimits } from '@comblang/factorio';
import { createTrustedEntityReplayContext } from './entity-replay-context.js';
import type { EntityProfile, EntityProfileId } from './entity.js';
import { syntheticZeroPortEntityProfile } from './entity-fixtures.js';
import { generateCanonicalBlueprintSource } from './blueprint-import-source-assembly.js';
import * as blueprintImportSource from './blueprint-import-source.js';

import { afterEach, describe, expect, test, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

function canonicalProfile(
  family: 'constant' | 'arithmetic' | 'decider' | 'selector',
): EntityProfile {
  const prototypeName = `${family}-combinator`;
  return {
    ...syntheticZeroPortEntityProfile,
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${prototypeName}`,
      profileId: `profile:canonical-${family}-assembly-test` as EntityProfileId,
    },
    prototypeType: prototypeName,
  };
}

const profile = canonicalProfile('constant');
const arithmeticProfile = canonicalProfile('arithmetic');
const deciderProfile = canonicalProfile('decider');
const selectorProfile = canonicalProfile('selector');
const ordinaryProfile: EntityProfile = {
  ...syntheticZeroPortEntityProfile,
  ref: {
    ...syntheticZeroPortEntityProfile.ref,
    prototypeKey: 'entity:assembling-machine-3',
    profileId: 'profile:ordinary-source-assembly' as EntityProfileId,
  },
  prototypeType: 'assembling-machine',
};
const copperPoleProfile: EntityProfile = {
  ...syntheticZeroPortEntityProfile,
  ref: {
    ...syntheticZeroPortEntityProfile.ref,
    prototypeKey: 'entity:small-electric-pole',
    profileId: 'profile:copper-pole-source-assembly' as EntityProfileId,
  },
  prototypeType: 'electric-pole',
  copperWireConnectorIds: [5],
};
const copperSwitchProfile: EntityProfile = {
  ...syntheticZeroPortEntityProfile,
  ref: {
    ...syntheticZeroPortEntityProfile.ref,
    prototypeKey: 'entity:power-switch',
    profileId: 'profile:copper-switch-source-assembly' as EntityProfileId,
  },
  prototypeType: 'power-switch',
  copperWireConnectorIds: [5, 6],
};
const context = createTrustedEntityReplayContext({
  database: profile.ref.database,
  source: 'synthetic',
  evidenceIdentity: 'blueprint-source-assembly-test-evidence',
  policyIdentity: 'blueprint-source-assembly-test-policy',
  profiles: [
    profile,
    arithmeticProfile,
    deciderProfile,
    selectorProfile,
    ordinaryProfile,
    copperPoleProfile,
    copperSwitchProfile,
  ],
});

function constantEntity(
  entity_number: number,
  options: {
    readonly position?: unknown;
    readonly direction?: number;
    readonly omitDirection?: boolean;
    readonly extra?: Record<string, unknown>;
  } = {},
) {
  const entity: Record<string, unknown> = {
    entity_number,
    name: 'constant-combinator',
    position: options.position ?? { x: entity_number, y: 0 },
    control_behavior: {
      is_on: true,
      sections: { sections: [{ index: 1, active: true, multiplier: 1, filters: [] }] },
    },
    ...options.extra,
  };
  if (!options.omitDirection) entity.direction = options.direction ?? 4;
  return entity;
}

function prepare(blueprint: Record<string, unknown>) {
  return prepareSource(JSON.stringify({ blueprint }));
}

function prepareSource(source: string) {
  const analysis = analyzeBlueprintImport(classifyBlueprintDocument(parseLosslessJson(source)));
  const selections = (analysis.entities ?? []).map(({ entityNumber, name }) => ({
    entityNumber,
    profile:
      name === 'arithmetic-combinator'
        ? arithmeticProfile.ref
        : name === 'decider-combinator'
          ? deciderProfile.ref
          : name === 'selector-combinator'
            ? selectorProfile.ref
            : name === 'assembling-machine-3'
              ? ordinaryProfile.ref
              : name === 'small-electric-pole'
                ? copperPoleProfile.ref
                : name === 'power-switch'
                  ? copperSwitchProfile.ref
                  : profile.ref,
  }));
  return { analysis, selections };
}

function generate(blueprint: Record<string, unknown>, path = 'assembly-test.factorio.ts') {
  return generateSource(JSON.stringify({ blueprint }), path);
}

function generateSource(
  source: string,
  path = 'assembly-test.factorio.ts',
  maxSourceBytes?: number,
  configurationRepresentations?: readonly {
    readonly entityNumber: number;
    readonly representation: 'checked' | 'raw';
  }[],
) {
  const { analysis, selections } = prepareSource(source);
  return generateCanonicalBlueprintSource(analysis, selections, context, {
    path,
    ...(maxSourceBytes === undefined ? {} : { maxSourceBytes }),
    ...(configurationRepresentations === undefined ? {} : { configurationRepresentations }),
  });
}

function deciderBehavior(overrides: Record<string, unknown> = {}) {
  return {
    decider_conditions: {
      conditions: [
        {
          first_signal: { type: 'virtual', name: 'signal-🧪' },
          first_signal_networks: { red: true, green: false },
          comparator: '>',
          constant: 2,
          compare_type: 'and',
        },
      ],
      outputs: [
        {
          signal: { type: 'virtual', name: 'signal-🧪' },
          copy_count_from_input: true,
          networks: { red: true, green: false },
        },
      ],
      ...overrides,
    },
  };
}

function selectorBehavior(
  behavior: Record<string, unknown>,
  options: {
    readonly position?: unknown;
    readonly direction?: number;
    readonly entityNumber?: number;
  } = {},
) {
  return {
    entity_number: options.entityNumber ?? 1,
    name: 'selector-combinator',
    position: options.position ?? { x: 0, y: 0 },
    direction: options.direction ?? 0,
    control_behavior: behavior,
  };
}

describe('canonical blueprint full-source assembly', () => {
  test('blocks unrepresented root, entity, and placement fields with exact escaped paths', () => {
    const rootUnknown = generate({
      entities: [constantEntity(8)],
      wires: [],
      schedules: [],
    });
    expect(rootUnknown.state).toBe('blocked');
    expect(rootUnknown.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-field',
        path: '$.blueprint.schedules',
      }),
    );

    const entityUnknown = generate({
      entities: [constantEntity(8, { extra: { 'bad"key': 'must not be dropped' } })],
      wires: [],
    });
    expect(entityUnknown.state).toBe('blocked');
    expect(entityUnknown.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-field',
        path: '$.blueprint.entities[0]["bad\\\"key"]',
        entityNumber: 8,
      }),
    );

    const placementUnknown = generate({
      entities: [constantEntity(8, { position: { x: 1, y: 2, z: 3 } })],
      wires: [],
    });
    expect(placementUnknown.state).toBe('blocked');
    expect(placementUnknown.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-placement',
        path: '$.blueprint.entities[0].position.z',
        entityNumber: 8,
      }),
    );
    expect(rootUnknown.source).toBeUndefined();
    expect(entityUnknown.correspondence).toBeUndefined();
  });

  test('retains headers as notices and defaults only an omitted native direction to north', () => {
    const raw =
      '{"blueprint":{"item":"blueprint","version":1,"label":"document only","icons":[],"description":"not emitted","entities":[{"entity_number":71,"name":"constant-combinator","position":{"x":-0,"y":2},"direction":0,"control_behavior":{"is_on":true,"sections":{"sections":[{"index":1,"active":true,"multiplier":1,"filters":[]}]}}}],"wires":[]}}';
    const { analysis, selections } = prepareSource(raw);
    const result = generateCanonicalBlueprintSource(analysis, selections, context, {
      path: 'metadata-assembly.factorio.ts',
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');
    expect(result.retainedMetadata.map(({ path }) => path)).toEqual([
      '$.blueprint.item',
      '$.blueprint.version',
      '$.blueprint.label',
      '$.blueprint.icons',
      '$.blueprint.description',
    ]);
    expect(result.source.text).toContain('.at(-0,2,0);');
    expect(result.source.text).not.toContain('document only');

    const missingDirection = generate({
      entities: [constantEntity(9, { omitDirection: true })],
      wires: [],
    });
    expect(missingDirection.state).toBe('complete');
    if (missingDirection.state !== 'complete')
      throw new Error('Expected native direction default.');
    expect(missingDirection.source.text).toContain('import_entity_1.at(9,0,0);');

    const inexact = generate({
      entities: [constantEntity(9, { position: { x: 0.1, y: 0 } })],
      wires: [],
    });
    expect(inexact.state).toBe('blocked');
    expect(inexact.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-placement',
        path: '$.blueprint.entities[0].position.x',
      }),
    );

    for (const direction of [-1, 16, 1.5]) {
      const invalid = generate({ entities: [constantEntity(9, { direction })], wires: [] });
      expect(invalid.state).toBe('blocked');
      expect(invalid.diagnostics).toContainEqual(
        expect.objectContaining({
          category: 'unsupported-source-placement',
          path: '$.blueprint.entities[0].direction',
        }),
      );
    }
    const explicitNull = generate({
      entities: [constantEntity(9, { omitDirection: true, extra: { direction: null } })],
      wires: [],
    });
    expect(explicitNull.state).toBe('blocked');
    expect(explicitNull.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-placement',
        path: '$.blueprint.entities[0].direction',
      }),
    );
  });

  test('uses stable declarations, literal constructors, row order, and empty-source behavior', () => {
    const result = generate({
      entities: [
        constantEntity(99, { position: { x: 2, y: 3 }, direction: 15 }),
        constantEntity(3),
      ],
      wires: [],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');
    expect(result.source.text.match(/= Constant\(/g)).toHaveLength(2);
    expect(result.source.text).toContain('const import_entity_1 = Constant(');
    expect(result.source.text).toContain('const import_entity_2 = Constant(');
    expect(result.source.text).toContain('import_entity_1.at(2,3,15);');
    expect(result.source.text).toContain('import_entity_2.at(3,0,4);');
    expect(
      result.correspondence.entities.map(({ entityNumber, name }) => [entityNumber, name]),
    ).toEqual([
      [99, 'import_entity_1'],
      [3, 'import_entity_2'],
    ]);

    const empty = generate({ entities: [], wires: [] });
    expect(empty).toMatchObject({
      state: 'complete',
      source: { text: '' },
      correspondence: { networks: [], entities: [], wires: [] },
    });
  });

  test('omits unused isolated Network declarations without omitting the Constant', () => {
    const result = generate({ entities: [constantEntity(42)], wires: [] });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');

    expect(result.source.text).not.toContain('new Network<');
    expect(result.correspondence.networks).toEqual([]);
    expect(result.source.text).toContain('const import_entity_1 = Constant(');
    expect(result.source.text).toContain('import_entity_1.at(42,0,4);');
    expect(result.correspondence.entities).toHaveLength(1);
  });

  test('keeps an unwired semantic Arithmetic input and preserves its full-order name', () => {
    const result = generate({
      entities: [
        {
          entity_number: 1,
          name: 'arithmetic-combinator',
          position: { x: 0, y: 0 },
          direction: 0,
          control_behavior: {
            arithmetic_conditions: {
              first_signal: { type: 'virtual', name: 'signal-A' },
              first_signal_networks: { red: false, green: true },
              operation: '+',
              second_constant: 1,
              output_signal: { type: 'virtual', name: 'signal-A' },
            },
          },
        },
      ],
      wires: [],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');

    expect(result.correspondence.networks).toHaveLength(1);
    const [network] = result.correspondence.networks;
    expect(network?.name).toBe('import_network_3');
    expect(result.source.text).toContain('const import_network_3 = new Network<G>();');
    expect(result.source.text).not.toContain('const import_network_1 =');
    expect(result.source.text).not.toContain('const import_network_2 =');
    const entity = result.correspondence.entities[0]!;
    expect(
      result.source.text.slice(entity.constructionSpan.start, entity.constructionSpan.end),
    ).toContain(network?.name);
  });

  test('keeps both unwired members of a Selector input pair', () => {
    const result = generate({
      entities: [selectorBehavior({ operation: 'select', index_constant: 0 })],
      wires: [],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');

    expect(result.correspondence.networks).toHaveLength(2);
    expect(result.source.text.match(/= new Network<[RG]>\(\);/g)).toHaveLength(2);
    const entity = result.correspondence.entities[0]!;
    const expression = result.source.text.slice(
      entity.constructionSpan.start,
      entity.constructionSpan.end,
    );
    expect(expression).toMatch(/input: pair\(import_network_\d+,import_network_\d+\)/);
    for (const { name } of result.correspondence.networks) {
      expect(expression).toContain(name);
    }
  });

  test('retains Decider condition and then/else copy-input references without wires', () => {
    const copyOutput = (name: string) => ({
      signal: { type: 'virtual', name },
      copy_count_from_input: true,
      networks: { red: false, green: true },
    });
    const result = generate({
      entities: [
        {
          entity_number: 1,
          name: 'decider-combinator',
          position: { x: 0, y: 0 },
          direction: 0,
          control_behavior: deciderBehavior({
            outputs: [copyOutput('signal-B')],
            else_outputs: [copyOutput('signal-C')],
          }),
        },
      ],
      wires: [],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected source assembly to complete.');

    expect(result.correspondence.networks).toHaveLength(2);
    expect(result.source.text.match(/= new Network<[RG]>\(\);/g)).toHaveLength(2);
    const entity = result.correspondence.entities[0]!;
    const expression = result.source.text.slice(
      entity.constructionSpan.start,
      entity.constructionSpan.end,
    );
    expect(expression).toContain('outputs:');
    expect(expression).toContain('elseOutputs:');
    for (const { name } of result.correspondence.networks) {
      expect(expression).toContain(name);
    }
  });

  test('renders constructors incrementally and stops after the source byte budget is exceeded', () => {
    const blueprint = {
      entities: [constantEntity(1), constantEntity(2), constantEntity(3)],
      wires: [],
    };
    const baseline = generate(blueprint);
    expect(baseline.state).toBe('complete');
    if (baseline.state !== 'complete') throw new Error('Expected the baseline source.');
    const first = baseline.correspondence.entities[0]!;
    const firstExpression = baseline.source.text.slice(
      first.constructionSpan.start,
      first.constructionSpan.end,
    );
    const encoder = new TextEncoder();
    const prefixBytes = encoder.encode(
      baseline.source.text.slice(0, first.constructionSpan.start),
    ).byteLength;
    const firstExpressionBytes = encoder.encode(firstExpression).byteLength;
    const maxSourceBytes = prefixBytes + firstExpressionBytes - 1;
    const printConstant = vi.spyOn(blueprintImportSource, 'printBlueprintConstantExpression');

    expect(() =>
      generateSource(JSON.stringify({ blueprint }), 'budget.factorio.ts', maxSourceBytes),
    ).toThrow(RangeError);
    expect(printConstant).toHaveBeenCalledTimes(1);
  });

  test('round-trips a multi-section Constant source larger than one expression budget', () => {
    const sections = Array.from({ length: 3 }, (_, sectionIndex) => ({
      index: sectionIndex + 1,
      active: sectionIndex !== 1,
      multiplier: 1,
      filters: Array.from({ length: 700 }, (_, filterIndex) => ({
        index: filterIndex + 1,
        name: `section-${sectionIndex}-row-${filterIndex}-${'x'.repeat(130)}`,
        type: 'virtual',
        quality: filterIndex % 2 === 0 ? 'normal' : 'rare',
        comparator: '=',
        count: filterIndex % 3 === 0 ? 0 : filterIndex % 2 === 0 ? filterIndex : -filterIndex,
      })),
    }));
    const input = JSON.stringify({
      blueprint: {
        entities: [
          constantEntity(1, {
            extra: { control_behavior: { is_on: true, sections: { sections } } },
          }),
        ],
        wires: [],
      },
    });
    const result = generateSource(input, 'large-constant.factorio.ts');
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error('Expected the large Constant source.');

    const emittedBytes = new TextEncoder().encode(result.source.text).byteLength;
    expect(emittedBytes).toBeGreaterThan(constantConfigurationLimits.maxBytes);
    expect(result.correspondence.entities).toHaveLength(1);
    expect(result.source.text.match(/const import_entity_1 = Constant\(/g)).toHaveLength(1);
    expect(() =>
      generateSource(
        input,
        'large-constant-limited.factorio.ts',
        constantConfigurationLimits.maxBytes,
      ),
    ).toThrow(RangeError);
  });

  test('assembles mixed Constant, Arithmetic, and Unicode Decider spans with exact topology', () => {
    const result = generate({
      entities: [
        constantEntity(1, { position: { x: 1, y: 2 }, direction: 4 }),
        {
          entity_number: 2,
          name: 'arithmetic-combinator',
          position: { x: 3, y: 4 },
          direction: 8,
          control_behavior: {
            arithmetic_conditions: {
              first_signal: { type: 'virtual', name: 'signal-A' },
              first_signal_networks: { red: true, green: false },
              operation: '+',
              second_constant: 2,
              output_signal: { type: 'virtual', name: 'signal-B' },
            },
          },
        },
        {
          entity_number: 3,
          name: 'decider-combinator',
          position: { x: 5, y: 6 },
          direction: 12,
          control_behavior: deciderBehavior({
            else_outputs: [
              {
                signal: { name: 'iron-plate' },
                copy_count_from_input: false,
                constant: 2,
              },
            ],
          }),
        },
      ],
      wires: [
        [1, 1, 2, 1],
        [2, 3, 3, 1],
        [3, 3, 1, 1],
        [3, 4, 1, 2],
      ],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(JSON.stringify(result.diagnostics));
    expect(result.source.text).toContain('Decider({\n  condition:');
    expect(result.source.text).toContain('signal-🧪');
    expect(result.correspondence.entities.map(({ family }) => family)).toEqual([
      'constant',
      'arithmetic',
      'decider',
    ]);
    const expectedConstructors = [
      ['constant', /^Constant\(/],
      ['arithmetic', /^Arithmetic\(/],
      ['decider', /^Decider\(/],
    ] as const;
    for (const [entity, [family, expression]] of result.correspondence.entities.map(
      (entity, index) => [entity, expectedConstructors[index]!] as const,
    )) {
      expect(entity.family).toBe(family);
      expect(
        result.source.text.slice(entity.constructionSpan.start, entity.constructionSpan.end),
      ).toMatch(expression);
      expect(
        result.source.text.slice(entity.placementSpan.start, entity.placementSpan.end),
      ).toMatch(new RegExp(`^${entity.name}\\.at\\(`));
      expect(entity.attachmentSpans).toHaveLength(1);
      expect(
        result.source.text.slice(entity.attachmentSpans[0]!.start, entity.attachmentSpans[0]!.end),
      ).toMatch(/\+=|to\(/);
    }
    expect(
      result.source.text.slice(
        result.correspondence.entities[2]!.constructionSpan.start,
        result.correspondence.entities[2]!.constructionSpan.end,
      ),
    ).toContain('elseOutputs:');
  });

  // Constructed from the pinned API defaults; this is not a Factorio export.
  test('emits every normalized circuit and copper edge after network attachments', () => {
    const blueprint = {
      entities: [
        constantEntity(1),
        constantEntity(2),
        constantEntity(3),
        {
          entity_number: 10,
          name: 'small-electric-pole',
          position: { x: 5, y: 0 },
          direction: 0,
        },
        {
          entity_number: 11,
          name: 'power-switch',
          position: { x: 6, y: 0 },
          direction: 0,
        },
      ],
      wires: [
        [1, 1, 2, 1],
        [2, 1, 3, 1],
        [3, 1, 1, 1],
        [10, 5, 11, 5],
        [11, 6, 11, 5],
      ],
    };
    const input = JSON.stringify({ blueprint });
    const result = generate(blueprint);

    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(JSON.stringify(result.diagnostics));
    const bindStatements = result.correspondence.wires.map(({ bindSpan }) =>
      result.source.text.slice(bindSpan.start, bindSpan.end),
    );
    expect(bindStatements).toEqual([
      "import_entity_1.bind('circuit_red', import_entity_2.port('circuit_red'));",
      "import_entity_1.bind('circuit_red', import_entity_3.port('circuit_red'));",
      "import_entity_2.bind('circuit_red', import_entity_3.port('circuit_red'));",
      "import_entity_4.bind('pole_copper', import_entity_5.port('power_switch_left_copper'));",
      "import_entity_5.bind('power_switch_left_copper', import_entity_5.port('power_switch_right_copper'));",
    ]);
    expect(result.correspondence.wires.map(({ domain, paths }) => [domain, paths])).toEqual([
      ['circuit', ['$.blueprint.wires[0]']],
      ['circuit', ['$.blueprint.wires[2]']],
      ['circuit', ['$.blueprint.wires[1]']],
      ['copper', ['$.blueprint.wires[3]']],
      ['copper', ['$.blueprint.wires[4]']],
    ]);
    expect(result.correspondence.entities[0]?.attachmentSpans).toHaveLength(1);
    expect(
      result.source.text.indexOf(
        result.source.text.slice(
          result.correspondence.entities[0]!.attachmentSpans[0]!.start,
          result.correspondence.entities[0]!.attachmentSpans[0]!.end,
        ),
      ),
    ).toBeLessThan(result.correspondence.wires[0]!.bindSpan.start);

    const emittedBytes = new TextEncoder().encode(result.source.text).byteLength;
    expect(generateSource(input, 'physical-wire-assembly.ts', emittedBytes).state).toBe('complete');
    expect(() => generateSource(input, 'physical-wire-assembly.ts', emittedBytes - 1)).toThrow(
      RangeError,
    );
  });

  test('reconstructs documented Arithmetic defaults across placed red and green wires', () => {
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
      y: number,
      direction: number,
      inputSignal: string,
      outputSignal: string,
    ) => ({
      entity_number,
      name: 'arithmetic-combinator',
      position: { x, y },
      direction,
      control_behavior: {
        arithmetic_conditions: {
          first_signal: { type: 'virtual', name: inputSignal },
          output_signal: { type: 'virtual', name: outputSignal },
        },
      },
    });
    const result = generate({
      entities: [
        signalConstant(1, 0, 3),
        signalConstant(2, 2, 5),
        arithmetic(10, 3, 1, 4, 'signal-A', 'signal-B'),
        arithmetic(11, 6, 1, 8, 'signal-B', 'signal-C'),
      ],
      wires: [
        [1, 1, 10, 1],
        [2, 2, 10, 2],
        [10, 3, 11, 1],
      ],
    });

    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(JSON.stringify(result.diagnostics));
    expect(
      result.correspondence.entities.map(({ entityNumber, family }) => [entityNumber, family]),
    ).toEqual([
      [1, 'constant'],
      [2, 'constant'],
      [10, 'arithmetic'],
      [11, 'arithmetic'],
    ]);
    const arithmeticEntities = result.correspondence.entities.filter(
      ({ family }) => family === 'arithmetic',
    );
    expect(arithmeticEntities).toHaveLength(2);
    for (const [index, entity] of arithmeticEntities.entries()) {
      const construction = result.source.text.slice(
        entity.constructionSpan.start,
        entity.constructionSpan.end,
      );
      expect(construction.replace(/\s/g, '')).toMatch(
        /^Arithmetic\(\{left:pair\(import_network_\d+,import_network_\d+\)\[Signal\("virtual","signal-[AB]"\)\],operation:"multiply",right:0,output:Signal\("virtual","signal-[BC]"\)\}\)$/,
      );
      expect(result.source.text.slice(entity.placementSpan.start, entity.placementSpan.end)).toBe(
        index === 0 ? `${entity.name}.at(3,1,4)` : `${entity.name}.at(6,1,8)`,
      );
      if (index === 0) expect(entity.attachmentSpans).toHaveLength(1);
      else expect(entity.attachmentSpans).toEqual([]);
    }
    expect(result.source.text).toContain('Network<R>()');
    expect(result.source.text).toContain('Network<G>()');
    expect(result.correspondence.networks.length).toBeLessThan(8);
  });

  test('treats an explicitly empty native Decider else branch as omitted source', () => {
    const source = (else_outputs: readonly unknown[] | undefined) =>
      JSON.stringify({
        blueprint: {
          entities: [
            {
              ...constantEntity(1),
              name: 'decider-combinator',
              control_behavior: deciderBehavior(else_outputs === undefined ? {} : { else_outputs }),
            },
          ],
          wires: [],
        },
      });
    const explicitEmpty = generateSource(source([]));
    const omitted = generateSource(source(undefined));
    expect(explicitEmpty.state).toBe('complete');
    expect(omitted.state).toBe('complete');
    if (explicitEmpty.state !== 'complete' || omitted.state !== 'complete') return;
    expect(explicitEmpty.source.text).toBe(omitted.source.text);
    expect(explicitEmpty.source.text).not.toContain('elseOutputs');
  });

  test('assembles Select and Count with exact Unicode spans, red feedback, and an outputless Selector', () => {
    const result = generate({
      entities: [
        selectorBehavior(
          {
            operation: 'select',
            select_max: true,
            index_signal: { type: 'virtual', name: 'signal-🚀', quality: 'rare' },
          },
          { entityNumber: 10, position: { x: 2, y: 3 }, direction: 4 },
        ),
        selectorBehavior(
          { operation: 'count', count_signal: { name: 'iron-plate', quality: 'normal' } },
          { entityNumber: 11, position: { x: 5, y: 7 }, direction: 8 },
        ),
      ],
      wires: [[10, 3, 10, 1]],
    });
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(JSON.stringify(result.diagnostics));
    expect(result.correspondence.entities.map(({ family }) => family)).toEqual([
      'selector',
      'selector',
    ]);
    const [select, count] = result.correspondence.entities;
    if (select === undefined || count === undefined) throw new Error('Expected both Selectors.');
    const selectExpression = result.source.text.slice(
      select.constructionSpan.start,
      select.constructionSpan.end,
    );
    expect(selectExpression.replace(/\s/g, '')).toMatch(
      /^Selector\(\{input:pair\(import_network_\d+,import_network_\d+\),operation:"select",selectMax:true,index:Signal\("virtual","signal-🚀","rare"\)\}\)$/,
    );
    expect(result.source.text.slice(select.placementSpan.start, select.placementSpan.end)).toBe(
      `${select.name}.at(2,3,4)`,
    );
    expect(select.attachmentSpans).toHaveLength(1);
    expect(
      result.source.text.slice(select.attachmentSpans[0]!.start, select.attachmentSpans[0]!.end),
    ).toMatch(/\+= import_entity_1;/);
    const countExpression = result.source.text.slice(
      count.constructionSpan.start,
      count.constructionSpan.end,
    );
    expect(countExpression.replace(/\s/g, '')).toMatch(
      /^Selector\(\{input:pair\(import_network_\d+,import_network_\d+\),operation:"count",output:Signal\("item","iron-plate","normal"\)\}\)$/,
    );
    expect(result.source.text.slice(count.placementSpan.start, count.placementSpan.end)).toBe(
      `${count.name}.at(5,7,8)`,
    );
    expect(count.attachmentSpans).toEqual([]);
    expect(result.source.text).not.toContain(`to(${count.name}`);
  });

  test('reconstructs placed wired Selectors with omitted defaults and explicit equality', () => {
    const result = generateSource(
      '{"blueprint":{"entities":[{"entity_number":20,"name":"selector-combinator","position":{"x":2,"y":3},"direction":4,"control_behavior":{"index_constant":7,"index_comparator":"="}},{"entity_number":21,"name":"selector-combinator","position":{"x":5,"y":7},"direction":8,"control_behavior":{"select_max":false,"index_signal":{"name":"signal-index"}}},{"entity_number":22,"name":"selector-combinator","position":{"x":9,"y":1},"direction":0,"control_behavior":{}}],"wires":[[20,3,21,1],[21,3,22,1]]}}',
    );
    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(JSON.stringify(result.diagnostics));

    expect(
      result.correspondence.entities.map(({ entityNumber, family }) => [entityNumber, family]),
    ).toEqual([
      [20, 'selector'],
      [21, 'selector'],
      [22, 'selector'],
    ]);
    const [maximum, minimum, defaulted] = result.correspondence.entities;
    if (maximum === undefined || minimum === undefined || defaulted === undefined) {
      throw new Error('Expected all three reconstructed Selectors.');
    }
    const expression = (entry: (typeof result.correspondence.entities)[number]) =>
      result.source.text.slice(entry.constructionSpan.start, entry.constructionSpan.end);
    expect(expression(maximum).replace(/\s/g, '')).toMatch(
      /^Selector\(\{input:pair\(import_network_\d+,import_network_\d+\),operation:"select",selectMax:true,index:7\}\)$/,
    );
    expect(expression(minimum).replace(/\s/g, '')).toMatch(
      /^Selector\(\{input:pair\(import_network_\d+,import_network_\d+\),operation:"select",selectMax:false,index:Signal\("item","signal-index"\)\}\)$/,
    );
    expect(expression(defaulted).replace(/\s/g, '')).toMatch(
      /^Selector\(\{input:pair\(import_network_\d+,import_network_\d+\),operation:"select",selectMax:true,index:0\}\)$/,
    );
    expect(result.source.text.slice(maximum.placementSpan.start, maximum.placementSpan.end)).toBe(
      `${maximum.name}.at(2,3,4)`,
    );
    expect(result.source.text.slice(minimum.placementSpan.start, minimum.placementSpan.end)).toBe(
      `${minimum.name}.at(5,7,8)`,
    );
    expect(
      result.source.text.slice(defaulted.placementSpan.start, defaulted.placementSpan.end),
    ).toBe(`${defaulted.name}.at(9,1,0)`);
    expect(maximum.attachmentSpans).toHaveLength(1);
    expect(minimum.attachmentSpans).toHaveLength(1);
    expect(defaulted.attachmentSpans).toEqual([]);
    expect(result.source.text).not.toContain('index_comparator');
    expect(result.source.text).toContain('Network<R>()');
    expect(result.source.text).toContain('Network<G>()');
  });

  test('turns a late Selector printer TypeError into an all-or-empty source refusal', () => {
    const source = JSON.stringify({
      blueprint: {
        entities: [
          selectorBehavior(
            { operation: 'select', select_max: false, index_constant: 1 },
            {
              entityNumber: 10,
            },
          ),
          selectorBehavior(
            { operation: 'count', count_signal: { name: 'iron-plate' } },
            {
              entityNumber: 11,
            },
          ),
        ],
        wires: [],
      },
    });
    let calls = 0;
    vi.spyOn(blueprintImportSource, 'createBlueprintSelectorExpressionPrinter').mockReturnValue(
      () => {
        calls += 1;
        if (calls === 2) throw new TypeError('fixture refusal');
        return 'Selector({fixture:true})';
      },
    );
    const result = generateSource(source);
    expect(calls).toBe(2);
    expect(result.state).toBe('blocked');
    expect(result.source).toBeUndefined();
    expect(result.correspondence).toBeUndefined();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-configuration',
        path: '$.blueprint.entities[1].control_behavior',
        entityNumber: 11,
      }),
    );
  });

  test('propagates Selector printer resource, abort, and unexpected failures', () => {
    const source = JSON.stringify({
      blueprint: {
        entities: [selectorBehavior({ operation: 'count', count_signal: { name: 'iron-plate' } })],
        wires: [],
      },
    });
    const errors = [
      new RangeError('source budget'),
      new DOMException('aborted', 'AbortError'),
      new Error('unexpected printer failure'),
    ];
    for (const error of errors) {
      const printer = vi
        .spyOn(blueprintImportSource, 'createBlueprintSelectorExpressionPrinter')
        .mockReturnValue(() => {
          throw error;
        });
      expect(() => generateSource(source)).toThrow(error);
      printer.mockRestore();
    }
  });

  test('refuses decoded Selector negative zero at its exact native field before source output', () => {
    const source = JSON.stringify({
      blueprint: {
        entities: [selectorBehavior({ operation: 'select', select_max: false, index_constant: 0 })],
        wires: [],
      },
    }).replace('"index_constant":0', '"index_constant":-0');
    const result = generateSource(source);
    expect(result.state).toBe('blocked');
    expect(result.source).toBeUndefined();
    expect(result.correspondence).toBeUndefined();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-source-configuration',
        path: '$.blueprint.entities[0].control_behavior.index_constant',
        entityNumber: 1,
      }),
    );
  });

  test('blocks known Decider source refusals without partial source or correspondence', () => {
    const base = deciderBehavior().decider_conditions;
    const cases: readonly {
      readonly label: string;
      readonly behavior: unknown;
      readonly suffix: string;
      readonly source?: string;
      readonly category?: string;
    }[] = [
      {
        label: 'explicitly null copy-output mask',
        behavior: {
          ...base,
          outputs: [{ signal: { name: 'signal-A' }, copy_count_from_input: true, networks: null }],
        },
        suffix: '.outputs[0].networks',
        category: 'unsupported-decider-configuration',
      },
      {
        label: 'masked constant output',
        behavior: {
          ...base,
          outputs: [
            {
              signal: { name: 'signal-A' },
              copy_count_from_input: false,
              constant: 1,
              networks: { red: true, green: false },
            },
          ],
        },
        suffix: '.outputs[0]',
      },
      {
        label: 'masked Everything constant output',
        behavior: {
          ...base,
          outputs: [
            {
              signal: { type: 'virtual', name: 'signal-everything' },
              copy_count_from_input: false,
              constant: 7,
              networks: { red: true, green: false },
            },
          ],
        },
        suffix: '.outputs[0]',
      },
      {
        label: 'masked Anything constant output',
        behavior: {
          ...base,
          outputs: [
            {
              signal: { type: 'virtual', name: 'signal-anything' },
              copy_count_from_input: false,
              constant: 7,
              networks: { red: true, green: false },
            },
          ],
        },
        suffix: '.outputs[0]',
      },
      {
        label: 'no output rows',
        behavior: { ...base, outputs: [] },
        suffix: '.outputs',
      },
      {
        label: 'negative-zero output',
        behavior: {
          ...base,
          outputs: [{ signal: { name: 'signal-A' }, copy_count_from_input: false, constant: 0 }],
        },
        suffix: '.outputs[0].constant',
        source: JSON.stringify({
          blueprint: {
            entities: [
              {
                ...constantEntity(1),
                name: 'decider-combinator',
                control_behavior: {
                  decider_conditions: {
                    ...base,
                    outputs: [
                      { signal: { name: 'signal-A' }, copy_count_from_input: false, constant: -0 },
                    ],
                  },
                },
              },
            ],
            wires: [],
          },
        }).replace('"constant":0', '"constant":-0'),
      },
      {
        label: 'negative-zero condition',
        behavior: base,
        suffix: '.conditions[0].constant',
        source: JSON.stringify({
          blueprint: {
            entities: [
              {
                ...constantEntity(1),
                name: 'decider-combinator',
                control_behavior: {
                  decider_conditions: {
                    ...base,
                    conditions: [{ ...base.conditions[0], constant: -0 }],
                  },
                },
              },
            ],
            wires: [],
          },
        }).replace('"constant":0', '"constant":-0'),
      },
    ];
    for (const item of cases) {
      const source =
        item.source ??
        JSON.stringify({
          blueprint: {
            entities: [
              {
                ...constantEntity(1),
                name: 'decider-combinator',
                control_behavior: {
                  decider_conditions: item.behavior,
                },
              },
            ],
            wires: [],
          },
        });
      const result = generateSource(source);
      expect(result.state, item.label).toBe('blocked');
      expect(result.source, item.label).toBeUndefined();
      expect(result.correspondence, item.label).toBeUndefined();
      expect(result.diagnostics, item.label).toContainEqual(
        expect.objectContaining({
          category: item.category ?? 'unsupported-source-configuration',
          path: `$.blueprint.entities[0].control_behavior.decider_conditions${item.suffix}`,
        }),
      );
    }
  });

  test('returns immutable UTF-16 source correspondence and enforces byte limits atomically', () => {
    // The importer configuration printer retains this astral string literally.
    const source = JSON.stringify({
      blueprint: {
        entities: [
          {
            ...constantEntity(1),
            control_behavior: {
              is_on: true,
              sections: {
                sections: [{ index: 1, active: true, multiplier: 1, group: '🧪', filters: [] }],
              },
            },
          },
        ],
        wires: [],
      },
    });
    const { analysis, selections } = prepareSource(source);
    const complete = generateCanonicalBlueprintSource(analysis, selections, context, {
      path: 'astral-assembly.ts',
    });
    expect(complete.state).toBe('complete');
    if (complete.state !== 'complete') throw new Error('Expected source assembly to complete.');
    const { text } = complete.source;
    const spans = [
      ...complete.correspondence.networks.map(({ declarationSpan }) => declarationSpan),
      ...complete.correspondence.entities.flatMap(
        ({ constructionSpan, placementSpan, attachmentSpans }) => [
          constructionSpan,
          placementSpan,
          ...attachmentSpans,
        ],
      ),
    ];
    expect(spans.every(({ fileId }) => fileId === sourceFileId('astral-assembly.ts'))).toBe(true);
    for (const entity of complete.correspondence.entities) {
      expect(text.slice(entity.constructionSpan.start, entity.constructionSpan.end)).toMatch(
        /^Constant\(/,
      );
      expect(text.slice(entity.placementSpan.start, entity.placementSpan.end)).toMatch(
        /^import_entity_1\.at\(/,
      );
    }
    const placementStart = complete.correspondence.entities[0]!.placementSpan.start;
    expect(placementStart).toBe(text.indexOf('import_entity_1.at('));
    expect(new TextEncoder().encode(text.slice(0, placementStart)).byteLength).toBeGreaterThan(
      placementStart,
    );
    const byteLength = new TextEncoder().encode(text).byteLength;
    expect(
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'astral-assembly.ts',
        maxSourceBytes: byteLength,
      }).state,
    ).toBe('complete');
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'astral-assembly.ts',
        maxSourceBytes: byteLength - 1,
      }),
    ).toThrow(RangeError);
    expect(
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'astral-assembly.ts',
      }),
    ).toEqual(complete);
    expect(Object.isFrozen(complete)).toBe(true);
    expect(Object.isFrozen(complete.correspondence.entities[0])).toBe(true);
    expect(complete.analysis.document).toBe(analysis.document);
  });

  test('streams ordinary checked configuration through the UTF-8 source budget', () => {
    const unicodeSource = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 1,
            name: 'assembling-machine-3',
            position: { x: 0, y: 0 },
            recipe: 'iron-gear-wheel-🧪',
          },
        ],
        wires: [],
      },
    });
    const prepared = prepareSource(unicodeSource);
    const complete = generateCanonicalBlueprintSource(
      prepared.analysis,
      prepared.selections,
      context,
      { path: 'ordinary-unicode.ts' },
    );
    expect(complete.state).toBe('complete');
    if (complete.state !== 'complete') throw new Error('Expected ordinary source to complete.');
    expect(complete.source.text).toContain(
      'Entity("assembling-machine-3", {\n  ["recipe"]: "iron-gear-wheel-🧪"\n})',
    );
    const byteLength = new TextEncoder().encode(complete.source.text).byteLength;
    expect(
      generateCanonicalBlueprintSource(prepared.analysis, prepared.selections, context, {
        path: 'ordinary-unicode.ts',
        maxSourceBytes: byteLength,
      }).state,
    ).toBe('complete');
    expect(() =>
      generateCanonicalBlueprintSource(prepared.analysis, prepared.selections, context, {
        path: 'ordinary-unicode.ts',
        maxSourceBytes: byteLength - 1,
      }),
    ).toThrow(RangeError);

    const largeSource = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 2,
            name: 'assembling-machine-3',
            position: { x: 0, y: 0 },
            large_array: Array.from({ length: 10_000 }, (_, index) => index),
          },
        ],
        wires: [],
      },
    });
    const large = prepareSource(largeSource);
    let budgetChecks = 0;
    const budgetSignal = {
      get aborted() {
        budgetChecks += 1;
        return budgetChecks > 512;
      },
    } as AbortSignal;
    expect(() =>
      generateCanonicalBlueprintSource(large.analysis, large.selections, context, {
        path: 'ordinary-budget.ts',
        maxSourceBytes: 256,
        signal: budgetSignal,
      }),
    ).toThrow(RangeError);
    expect(budgetChecks).toBeLessThan(512);

    let cancellationChecks = 0;
    const cancellationSignal = {
      get aborted() {
        cancellationChecks += 1;
        return cancellationChecks > 128;
      },
    } as AbortSignal;
    expect(() =>
      generateCanonicalBlueprintSource(large.analysis, large.selections, context, {
        path: 'ordinary-cancelled.ts',
        maxSourceBytes: 1_000_000,
        signal: cancellationSignal,
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1002' }));
    expect(cancellationChecks).toBe(129);
  });

  test('keeps multiline configuration, later entity and copper bind spans exact after Unicode', () => {
    const source = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 1,
            name: 'small-electric-pole',
            position: { x: 0, y: 0 },
            direction: 0,
            label: 'recipe-🧪',
            nested: { values: [false, 0] },
          },
          {
            entity_number: 2,
            name: 'small-electric-pole',
            position: { x: 2, y: 0 },
            direction: 0,
          },
        ],
        wires: [[1, 5, 2, 5]],
      },
    });
    const generated = generateSource(source, 'ordinary-span-after-unicode.ts');
    expect(generated.state).toBe('complete');
    if (generated.state !== 'complete') throw new Error('Expected source assembly to complete.');

    const [configured, later] = generated.correspondence.entities;
    expect(configured).toBeDefined();
    expect(later).toBeDefined();
    const configurationSpan = configured!.configurationSpan!;
    expect(generated.source.text.slice(configurationSpan.start, configurationSpan.end)).toBe(
      '{\n  ["label"]: "recipe-🧪",\n  ["nested"]: {\n    ["values"]: [\n      false,\n      0\n    ]\n  }\n}',
    );
    const laterConstruction = generated.source.text.slice(
      later!.constructionSpan.start,
      later!.constructionSpan.end,
    );
    expect(laterConstruction).toBe('Entity("small-electric-pole")');
    expect(later!.constructionSpan.start).toBe(generated.source.text.indexOf(laterConstruction));

    const wire = generated.correspondence.wires[0]!;
    const bind = generated.source.text.slice(wire.bindSpan.start, wire.bindSpan.end);
    expect(bind).toBe("import_entity_1.bind('pole_copper', import_entity_2.port('pole_copper'));");
    expect(wire.bindSpan.start).toBe(generated.source.text.indexOf(bind));
    expect(
      new TextEncoder().encode(generated.source.text.slice(0, later!.constructionSpan.start))
        .byteLength,
    ).toBeGreaterThan(later!.constructionSpan.start);

    const emittedBytes = new TextEncoder().encode(generated.source.text).byteLength;
    expect(generateSource(source, 'ordinary-span-after-unicode.ts', emittedBytes).state).toBe(
      'complete',
    );
    expect(() =>
      generateSource(source, 'ordinary-span-after-unicode.ts', emittedBytes - 1),
    ).toThrow(RangeError);
  });

  test('streams exact raw ordinary configuration including special keys within the source budget', () => {
    const source =
      '{"blueprint":{"entities":[{"entity_number":81,"name":"assembling-machine-3","position":{"x":0,"y":0},"future":{"enabled":false,"zero":0,"empty":"","empty_array":[],"empty_object":{},"unicode":"🧪 line\\nnext","nested":[1,{"__proto__":{"safe":true}}]}}],"wires":[]}}';
    const generated = generateSource(source, 'ordinary-raw.ts', undefined, [
      { entityNumber: 81, representation: 'raw' },
    ]);
    expect(generated.state).toBe('complete');
    if (generated.state !== 'complete')
      throw new Error('Expected raw source assembly to complete.');
    expect(generated.source.text).toContain(
      'Entity("assembling-machine-3", {\n  raw: {\n    ["future"]: {',
    );
    expect(generated.source.text).toContain('["enabled"]: false');
    expect(generated.source.text).toContain('["zero"]: 0');
    expect(generated.source.text).toContain('["empty"]: ""');
    expect(generated.source.text).toContain('["empty_array"]: []');
    expect(generated.source.text).toContain('["empty_object"]: {}');
    expect(generated.source.text).toContain('["unicode"]: "🧪 line\\nnext"');
    expect(generated.source.text).toContain('["__proto__"]');
    const configurationSpan = generated.correspondence.entities[0]!.configurationSpan!;
    expect(generated.source.text.slice(configurationSpan.start, configurationSpan.end)).toBe(
      '{\n  raw: {\n    ["future"]: {\n      ["enabled"]: false,\n      ["zero"]: 0,\n      ["empty"]: "",\n      ["empty_array"]: [],\n      ["empty_object"]: {},\n      ["unicode"]: "🧪 line\\nnext",\n      ["nested"]: [\n        1,\n        {\n          ["__proto__"]: {\n            ["safe"]: true\n          }\n        }\n      ]\n    }\n  }\n}',
    );
    expect(generated.correspondence.entities[0]).toMatchObject({
      configurationRepresentation: 'raw',
      configurationSpan: expect.objectContaining({
        start: expect.any(Number),
        end: expect.any(Number),
      }),
    });
    const emittedBytes = new TextEncoder().encode(generated.source.text).byteLength;
    expect(
      generateSource(source, 'ordinary-raw.ts', emittedBytes, [
        { entityNumber: 81, representation: 'raw' },
      ]).state,
    ).toBe('complete');
    expect(() =>
      generateSource(source, 'ordinary-raw.ts', emittedBytes - 1, [
        { entityNumber: 81, representation: 'raw' },
      ]),
    ).toThrow(RangeError);

    const largeSource = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 82,
            name: 'assembling-machine-3',
            position: { x: 0, y: 0 },
            future: Array.from({ length: 10_000 }, (_, index) => index),
          },
        ],
        wires: [],
      },
    });
    let cancellationChecks = 0;
    const cancellationSignal = {
      get aborted() {
        cancellationChecks += 1;
        return cancellationChecks > 128;
      },
    } as AbortSignal;
    const { analysis, selections } = prepareSource(largeSource);
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'ordinary-raw-cancelled.ts',
        maxSourceBytes: 1_000_000,
        signal: cancellationSignal,
        configurationRepresentations: [{ entityNumber: 82, representation: 'raw' }],
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1002' }));
    expect(cancellationChecks).toBe(129);
  });

  test('keeps an empty raw configuration wrapper multiline around its compact empty object', () => {
    const source = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 83,
            name: 'assembling-machine-3',
            position: { x: 0, y: 0 },
          },
        ],
        wires: [],
      },
    });
    const generated = generateSource(source, 'empty-ordinary-raw.ts', undefined, [
      { entityNumber: 83, representation: 'raw' },
    ]);
    expect(generated.state).toBe('complete');
    if (generated.state !== 'complete')
      throw new Error('Expected raw source assembly to complete.');
    expect(generated.source.text).toContain('Entity("assembling-machine-3", {\n  raw: {}\n})');
    const configurationSpan = generated.correspondence.entities[0]!.configurationSpan!;
    expect(generated.source.text.slice(configurationSpan.start, configurationSpan.end)).toBe(
      '{\n  raw: {}\n}',
    );
  });

  test('propagates cancellation and validates required host options', () => {
    const { analysis, selections } = prepare({ entities: [], wires: [] });
    const controller = new AbortController();
    controller.abort();
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'cancelled.ts',
        signal: controller.signal,
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1002' }));
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, { path: '' }),
    ).toThrow(/path/);
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, { path: 'bad\0path.ts' }),
    ).toThrow(/path/);
    expect(() =>
      generateCanonicalBlueprintSource(analysis, selections, context, {
        path: 'bad-limit.ts',
        maxSourceBytes: 0,
      }),
    ).toThrow(RangeError);
  });
});
