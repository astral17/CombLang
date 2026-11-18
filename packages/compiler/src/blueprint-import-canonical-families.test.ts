import { analyzeBlueprintImport } from '@comblang/blueprint/import-analysis';
import { classifyBlueprintDocument } from '@comblang/blueprint/classification';
import { parseLosslessJson, stringifyLosslessJson } from '@comblang/blueprint/document';
import type { EntityProfile, EntityProfileId } from './entity.js';
import {
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
} from './entity-fixtures.js';
import {
  createTrustedEntityReplayContext,
  EntityReplayContextError,
  type TrustedEntityReplayContext,
} from './entity-replay-context.js';
import {
  analyzeCanonicalBlueprintImport,
  type BlueprintImportProfileMappingEntry,
} from './blueprint-import-canonical-families.js';
import { generateCanonicalBlueprintSource } from './blueprint-import-source-assembly.js';

import { describe, expect, test } from 'vitest';

function canonicalProfile(
  family: 'constant' | 'arithmetic' | 'decider' | 'selector',
  profileId = `profile:canonical-${family}-test`,
): EntityProfile {
  const prototypeName = `${family}-combinator`;
  return {
    ...syntheticZeroPortEntityProfile,
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${prototypeName}`,
      profileId: profileId as EntityProfileId,
    },
    prototypeType: prototypeName,
  };
}

const constantProfile = canonicalProfile('constant');
const arithmeticProfile = canonicalProfile('arithmetic');
const deciderProfile = canonicalProfile('decider');
const selectorProfile = canonicalProfile('selector');

function ordinaryProfile(
  name: string,
  profileId: string,
  shared = false,
  copperWireConnectorIds?: readonly (5 | 6)[],
  prototypeType = name,
): EntityProfile {
  const base = shared
    ? structuredClone(syntheticSharedTwoColorEntityProfile)
    : structuredClone(syntheticZeroPortEntityProfile);
  const { callProjection: _callProjection, ...withoutProjection } = base;
  return {
    ...withoutProjection,
    ref: {
      ...base.ref,
      prototypeKey: `entity:${name}`,
      profileId: profileId as EntityProfileId,
    },
    prototypeType,
    ...(copperWireConnectorIds === undefined ? {} : { copperWireConnectorIds }),
    ...(shared
      ? { sharedCallConnector: 'circuit' as NonNullable<EntityProfile['sharedCallConnector']> }
      : {}),
  };
}

function contextFor(
  profiles: readonly EntityProfile[] = [
    constantProfile,
    arithmeticProfile,
    deciderProfile,
    selectorProfile,
  ],
): TrustedEntityReplayContext {
  return createTrustedEntityReplayContext({
    database: syntheticZeroPortEntityProfile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'comblang-canonical-blueprint-test-evidence',
    policyIdentity: 'comblang-canonical-blueprint-test-policy',
    profiles,
  });
}

function constantBehavior() {
  return {
    is_on: true,
    sections: {
      sections: [
        {
          index: 1,
          active: false,
          multiplier: 1.25,
          group: 'first',
          filters: [
            {
              index: 1,
              name: 'iron-plate',
              quality: 'uncommon',
              comparator: '=',
              count: 17,
            },
          ],
        },
        { index: 2, active: true, multiplier: -0.5, filters: [] },
      ],
    },
  };
}

function arithmeticBehavior(
  options: {
    readonly red?: boolean;
    readonly green?: boolean;
    readonly second?: 'constant' | 'green' | 'pair' | 'red';
  } = {},
) {
  const { red = true, green = false, second = 'constant' } = options;
  const conditions: Record<string, unknown> = {
    first_signal: { name: 'signal-A' },
    first_signal_networks: { red, green },
    operation: '+',
    output_signal: { name: 'signal-B' },
  };
  if (second === 'constant') {
    conditions.second_constant = 7;
  } else {
    conditions.second_signal = { name: 'signal-C' };
    conditions.second_signal_networks = {
      red: second === 'red' || second === 'pair',
      green: second === 'green' || second === 'pair',
    };
  }
  return { arithmetic_conditions: conditions };
}

function deciderBehavior(
  options: {
    readonly conditionRed?: boolean;
    readonly conditionGreen?: boolean;
    readonly outputNetworks?: { readonly red: boolean; readonly green: boolean };
    readonly elseOutputs?: readonly unknown[];
  } = {},
) {
  return {
    decider_conditions: {
      conditions: [
        {
          first_signal: { type: 'virtual', name: 'signal-A', quality: 'rare' },
          first_signal_networks: {
            red: options.conditionRed ?? true,
            green: options.conditionGreen ?? false,
          },
          comparator: '>',
          constant: 2,
          compare_type: 'and',
        },
      ],
      outputs: [
        {
          signal: { type: 'virtual', name: 'signal-B' },
          copy_count_from_input: options.outputNetworks !== undefined,
          ...(options.outputNetworks === undefined ? {} : { networks: options.outputNetworks }),
          ...(options.outputNetworks === undefined ? { constant: 0 } : {}),
        },
      ],
      ...(options.elseOutputs === undefined ? {} : { else_outputs: options.elseOutputs }),
    },
  };
}

interface FixtureEntity {
  readonly entity_number: number;
  readonly name: string;
  readonly control_behavior: unknown;
}

type FixtureWire = readonly [number, number, number, number];

function fixtureSource(
  entities: readonly FixtureEntity[],
  wires: readonly FixtureWire[] = [],
): string {
  return JSON.stringify({ blueprint: { entities, wires } });
}

function analysisFrom(source: string) {
  return analyzeBlueprintImport(classifyBlueprintDocument(parseLosslessJson(source)));
}

function entry(entityNumber: number, profile = constantProfile.ref) {
  return { entityNumber, profile } satisfies BlueprintImportProfileMappingEntry;
}

function selectionsFor(entities: readonly FixtureEntity[]): BlueprintImportProfileMappingEntry[] {
  return entities.map(({ entity_number, name }) =>
    entry(
      entity_number,
      name === 'arithmetic-combinator'
        ? arithmeticProfile.ref
        : name === 'decider-combinator'
          ? deciderProfile.ref
          : name === 'selector-combinator'
            ? selectorProfile.ref
            : constantProfile.ref,
    ),
  );
}

function constantEntity(entity_number: number): FixtureEntity {
  return { entity_number, name: 'constant-combinator', control_behavior: constantBehavior() };
}

function arithmeticEntity(entity_number: number, behavior = arithmeticBehavior()): FixtureEntity {
  return { entity_number, name: 'arithmetic-combinator', control_behavior: behavior };
}

function deciderEntity(entity_number: number, behavior = deciderBehavior()): FixtureEntity {
  return { entity_number, name: 'decider-combinator', control_behavior: behavior };
}

function selectorEntity(entity_number: number, behavior: unknown): FixtureEntity {
  return { entity_number, name: 'selector-combinator', control_behavior: behavior };
}

function idsFor(result: ReturnType<typeof analyzeCanonicalBlueprintImport>) {
  return new Map(
    result.networks.flatMap(({ network, component }) =>
      component.endpoints.map(
        ({ entityNumber, connectorId }) => [`${entityNumber}:${connectorId}`, network] as const,
      ),
    ),
  );
}

describe('canonical blueprint family bridge', () => {
  test('retains trusted ordinary physical entities and maps only exact wired profile endpoints', () => {
    const lamp = ordinaryProfile('small-lamp', 'profile:ordinary-small-lamp', true);
    const machine = ordinaryProfile('assembling-machine-3', 'profile:ordinary-machine');
    const context = contextFor([
      constantProfile,
      arithmeticProfile,
      deciderProfile,
      selectorProfile,
      lamp,
      machine,
    ]);
    const source = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 7,
            name: 'small-lamp',
            position: { x: 1, y: 2 },
            direction: 0,
            control_behavior: { color_mode: 2, circuit_enabled: false },
          },
          {
            entity_number: 9,
            name: 'assembling-machine-3',
            position: { x: 4, y: 5 },
            recipe: '',
            control_behavior: { read_contents: false, limit: 0 },
          },
        ],
        wires: [],
      },
    });
    const analysis = analysisFrom(source);
    const imported = analyzeCanonicalBlueprintImport(
      analysis,
      [
        { entityNumber: 7, profile: lamp.ref },
        { entityNumber: 9, profile: machine.ref },
      ],
      context,
    );

    expect(imported.state).toBe('complete');
    expect(imported.entities).toMatchObject([
      { entityNumber: 7, family: 'ordinary', nativeName: 'small-lamp', endpoints: [] },
      { entityNumber: 9, family: 'ordinary', nativeName: 'assembling-machine-3', endpoints: [] },
    ]);
    expect(imported.networks).toEqual([]);
    const importedLamp = imported.entities[0];
    if (importedLamp?.family !== 'ordinary') throw new Error('Expected ordinary Lamp import.');
    expect(stringifyLosslessJson(importedLamp.configuration)).toBe(
      '{"control_behavior":{"color_mode":2,"circuit_enabled":false}}',
    );

    const wired = analyzeCanonicalBlueprintImport(
      analysisFrom(
        JSON.stringify({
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
                name: 'small-lamp',
                position: { x: 2, y: 0 },
                control_behavior: { color_mode: 2 },
              },
            ],
            wires: [[10, 1, 20, 1]],
          },
        }),
      ),
      [
        { entityNumber: 10, profile: constantProfile.ref },
        { entityNumber: 20, profile: lamp.ref },
      ],
      context,
    );
    expect(wired.state).toBe('complete');
    const wiredLamp = wired.entities.find(
      (entity) => entity.entityNumber === 20 && entity.family === 'ordinary',
    );
    if (wiredLamp?.family !== 'ordinary') throw new Error('Expected wired ordinary Lamp.');
    expect(wiredLamp.endpoints).toMatchObject([{ connectorId: 1, color: 'red' }]);
    expect(wiredLamp.endpoints[0]?.network).toBe(
      wired.entities[0]?.family === 'constant' ? wired.entities[0].outputNetworks.red : undefined,
    );

    const wrongConnector = analyzeCanonicalBlueprintImport(
      analysisFrom(
        JSON.stringify({
          blueprint: {
            entities: [
              {
                entity_number: 10,
                name: 'constant-combinator',
                position: { x: 0, y: 0 },
                control_behavior: constantBehavior(),
              },
              { entity_number: 20, name: 'small-lamp', position: { x: 2, y: 0 } },
            ],
            wires: [[10, 1, 20, 7]],
          },
        }),
      ),
      [
        { entityNumber: 10, profile: constantProfile.ref },
        { entityNumber: 20, profile: lamp.ref },
      ],
      context,
    );
    expect(wrongConnector.state).toBe('blocked');
    expect(wrongConnector.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'unresolved-endpoint', connectorId: 7 }),
    );
  });

  test('keeps provider-authorized copper edges separate from circuit Networks', () => {
    const pole = ordinaryProfile(
      'small-electric-pole',
      'profile:copper-small-pole',
      false,
      [5],
      'electric-pole',
    );
    const powerSwitch = ordinaryProfile(
      'power-switch',
      'profile:copper-power-switch',
      false,
      [5, 6],
    );
    const context = contextFor([
      constantProfile,
      arithmeticProfile,
      deciderProfile,
      selectorProfile,
      pole,
      powerSwitch,
    ]);
    const entities = [
      { entity_number: 1, name: 'small-electric-pole', control_behavior: {} },
      { entity_number: 2, name: 'power-switch', control_behavior: {} },
      constantEntity(3),
      constantEntity(4),
    ];
    const analysis = analysisFrom(
      fixtureSource(entities, [
        [1, 5, 2, 5],
        [2, 5, 2, 6],
        [3, 1, 4, 1],
        [3, 2, 4, 2],
      ]),
    );
    const imported = analyzeCanonicalBlueprintImport(
      analysis,
      [
        entry(1, pole.ref),
        entry(2, powerSwitch.ref),
        entry(3, constantProfile.ref),
        entry(4, constantProfile.ref),
      ],
      context,
    );

    expect(imported.state).toBe('complete');
    expect(imported.analysis).toBe(analysis);
    expect(imported.components).toHaveLength(2);
    expect(imported.networks).toHaveLength(2);
    expect(imported.copperEdges.map(({ endpointA, endpointB }) => [endpointA, endpointB])).toEqual([
      [
        { entityNumber: 1, connectorId: 5 },
        { entityNumber: 2, connectorId: 5 },
      ],
      [
        { entityNumber: 2, connectorId: 5 },
        { entityNumber: 2, connectorId: 6 },
      ],
    ]);
    expect(imported.copperEdges[0]?.paths).toEqual(['$.blueprint.wires[0]']);
    expect(imported.entities.filter(({ family }) => family === 'ordinary')).toMatchObject([
      { entityNumber: 1, endpoints: [] },
      { entityNumber: 2, endpoints: [] },
    ]);

    const missingCopperContact = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(entities.slice(0, 2), [[1, 5, 2, 6]])),
      [
        entry(1, pole.ref),
        entry(2, ordinaryProfile('power-switch', 'profile:partial-switch', false, [5]).ref),
      ],
      contextFor([
        constantProfile,
        arithmeticProfile,
        deciderProfile,
        selectorProfile,
        pole,
        ordinaryProfile('power-switch', 'profile:partial-switch', false, [5]),
      ]),
    );
    expect(missingCopperContact.state).toBe('blocked');
    expect(missingCopperContact.copperEdges).toEqual([]);
    expect(missingCopperContact.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unresolved-endpoint',
        path: '$.blueprint.wires[0][3]',
        connectorId: 6,
      }),
    );
  });

  test('requires a unique trusted canonical selection and accepts zero-port canonical profiles', () => {
    const entities = [constantEntity(1)];
    const analysis = analysisFrom(fixtureSource(entities));
    const context = contextFor();

    const missing = analyzeCanonicalBlueprintImport(analysis, [], context);
    expect(missing.state).toBe('blocked');
    expect(missing.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'missing-profile-selection',
        path: '$.blueprint.entities[0].name',
      }),
    );
    expect(missing.components).toEqual([]);
    expect(missing.networks).toEqual([]);
    expect(missing.entities).toEqual([]);

    const wrongFamily = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(1, arithmeticProfile.ref)],
      context,
    );
    expect(wrongFamily.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 1 }),
    );

    const wrongPrototypeType = {
      ...canonicalProfile('constant', 'profile:wrong-type-constant-test'),
      prototypeType: 'arithmetic-combinator',
    };
    const wrongTypeResult = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(1, wrongPrototypeType.ref)],
      contextFor([wrongPrototypeType, arithmeticProfile]),
    );
    expect(wrongTypeResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 1 }),
    );

    const modded = canonicalProfile('constant', 'profile:modded-constant-test');
    const moddedContext = contextFor([
      constantProfile,
      arithmeticProfile,
      {
        ...modded,
        ref: { ...modded.ref, prototypeKey: 'entity:my-constant-combinator' },
      },
    ]);
    const moddedResult = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(1, { ...modded.ref, prototypeKey: 'entity:my-constant-combinator' })],
      moddedContext,
    );
    expect(moddedResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch' }),
    );

    const unsupportedEntity: FixtureEntity = {
      entity_number: 2,
      name: 'programmable-speaker',
      control_behavior: {},
    };
    const unsupported = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource([unsupportedEntity])),
      [entry(2)],
      context,
    );
    expect(unsupported.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'canonical-family-mismatch',
        path: '$.blueprint.entities[0].name',
      }),
    );

    expect(() => analyzeCanonicalBlueprintImport(analysis, [entry(1), entry(1)], context)).toThrow(
      /Duplicate blueprint entity_number/,
    );
    expect(() => analyzeCanonicalBlueprintImport(analysis, [entry(99)], context)).toThrow(
      /absent from the inventory/,
    );

    const staleRef = {
      ...constantProfile.ref,
      profileId: 'profile:stale-canonical-test' as EntityProfileId,
    };
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1, staleRef)], context),
    ).toThrowError(
      expect.objectContaining({ code: 'ER1002' } satisfies Partial<EntityReplayContextError>),
    );
    const foreignRef = {
      ...constantProfile.ref,
      database: { schemaVersion: 1, identity: 'foreign-database' },
    };
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1, foreignRef)], context),
    ).toThrowError(expect.objectContaining({ code: 'ER1001' }));

    const ambiguous = canonicalProfile('constant', 'profile:canonical-constant-second');
    const ambiguousResult = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(1)],
      contextFor([constantProfile, ambiguous, arithmeticProfile]),
    );
    expect(ambiguousResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'ambiguous-canonical-profile' }),
    );

    const accepted = analyzeCanonicalBlueprintImport(analysis, [entry(1)], context);
    expect(accepted.state).toBe('complete');
    expect(accepted.entities[0]).toMatchObject({ entityNumber: 1, family: 'constant' });
    expect(constantProfile.connectors).toEqual([]);
  });

  test('validates selection rows, options, and entry budgets before profile resolution', () => {
    const entities = [constantEntity(1), constantEntity(2)];
    const analysis = analysisFrom(fixtureSource(entities));
    const context = contextFor();

    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [{ ...entry(1), extra: true } as never], context),
    ).toThrow(/unknown field/i);

    let selectionProfileRead = false;
    const accessorSelection = Object.defineProperty({ entityNumber: 1 }, 'profile', {
      enumerable: true,
      get: () => {
        selectionProfileRead = true;
        return constantProfile.ref;
      },
    });
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [accessorSelection as never], context),
    ).toThrow(/must be a data property/i);
    expect(selectionProfileRead).toBe(false);

    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1)], context, { unknown: true } as never),
    ).toThrow(/unknown blueprint canonical family option/i);
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1)], context, { maxEndpoints: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1), entry(2)], context, { maxEndpoints: 1 }),
    ).toThrow(/profile mapping entry limit exceeded/i);

    let optionRead = false;
    const accessorOptions = Object.defineProperty({}, 'maxEndpoints', {
      enumerable: true,
      get: () => {
        optionRead = true;
        return 2;
      },
    });
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, [entry(1)], context, accessorOptions as never),
    ).toThrow(/must be a data property/i);
    expect(optionRead).toBe(false);
  });

  test('bridges only trusted Selector profiles and keeps both isolated input lanes explicit', () => {
    const selectNumeric = { operation: 'select', select_max: false, index_constant: 3 };
    const isolated = selectorEntity(20, selectNumeric);
    const isolatedResult = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource([isolated])),
      selectionsFor([isolated]),
      contextFor(),
    );
    expect(isolatedResult.state).toBe('complete');
    expect(isolatedResult.networks).toHaveLength(4);
    expect(isolatedResult.entities[0]).toMatchObject({
      family: 'selector',
      inputNetworks: {
        red: 'network:blueprint-import:1',
        green: 'network:blueprint-import:3',
      },
      configuration: {
        operation: 'select',
        input: {
          refKind: 'pair',
          networks: ['network:blueprint-import:1', 'network:blueprint-import:3'],
        },
        selectMax: false,
        index: 3,
      },
      outputNetworks: {},
    });
    expect(isolatedResult.networks.map(({ component }) => component.color)).toEqual([
      'red',
      'red',
      'green',
      'green',
    ]);

    const signalSelect = selectorEntity(20, {
      operation: 'select',
      select_max: true,
      index_signal: { type: 'virtual', name: 'signal-index', quality: 'rare' },
    });
    const redInputFixture = [constantEntity(1), signalSelect];
    const redInput = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(redInputFixture, [[1, 1, 20, 1]])),
      selectionsFor(redInputFixture),
      contextFor(),
    );
    expect(redInput.state).toBe('complete');
    const redOnly = redInput.entities.find((candidate) => candidate.entityNumber === 20);
    if (redOnly?.family !== 'selector') throw new Error('Expected a bridged Selector.');
    expect(redOnly.configuration).toMatchObject({
      operation: 'select',
      input: { refKind: 'pair' },
      selectMax: true,
      index: { type: 'virtual', name: 'signal-index', quality: 'rare' },
    });
    expect(
      redInput.networks.find(({ network }) => network === redOnly.inputNetworks.red)?.component
        .endpoints,
    ).toEqual([
      { entityNumber: 1, connectorId: 1 },
      { entityNumber: 20, connectorId: 1 },
    ]);
    expect(
      redInput.networks.find(({ network }) => network === redOnly.inputNetworks.green)?.component
        .endpoints,
    ).toEqual([{ entityNumber: 20, connectorId: 2 }]);

    const count = selectorEntity(20, {
      operation: 'count',
      count_signal: { name: 'iron-plate', quality: 'normal' },
    });
    const bothInputFixture = [constantEntity(1), constantEntity(2), count];
    const bothInputs = analyzeCanonicalBlueprintImport(
      analysisFrom(
        fixtureSource(bothInputFixture, [
          [1, 1, 20, 1],
          [2, 2, 20, 2],
        ]),
      ),
      selectionsFor(bothInputFixture),
      contextFor(),
    );
    expect(bothInputs.state).toBe('complete');
    const countEntity = bothInputs.entities.find((candidate) => candidate.entityNumber === 20);
    if (countEntity?.family !== 'selector') throw new Error('Expected a bridged Count Selector.');
    expect(countEntity.configuration).toMatchObject({
      operation: 'count',
      input: {
        refKind: 'pair',
        networks: [countEntity.inputNetworks.red, countEntity.inputNetworks.green],
      },
      output: { type: 'item', name: 'iron-plate', quality: 'normal' },
    });
    if (countEntity.configuration.operation !== 'count') {
      throw new Error('Expected the decoded Selector Count configuration.');
    }
    expect(Object.hasOwn(countEntity.configuration.output, 'quality')).toBe(true);

    const feedback = selectorEntity(30, selectNumeric);
    const feedbackResult = analyzeCanonicalBlueprintImport(
      analysisFrom(
        fixtureSource(
          [feedback],
          [
            [30, 3, 30, 1],
            [30, 4, 30, 2],
          ],
        ),
      ),
      selectionsFor([feedback]),
      contextFor(),
    );
    expect(feedbackResult.state).toBe('complete');
    const feedbackEntity = feedbackResult.entities[0];
    if (feedbackEntity?.family !== 'selector') throw new Error('Expected a feedback Selector.');
    expect(feedbackEntity.inputNetworks.red).toBe(feedbackEntity.outputNetworks.red);
    expect(feedbackEntity.inputNetworks.green).toBe(feedbackEntity.outputNetworks.green);
  });

  test('rejects ambiguous, mismatched, modded, and unsupported Selector profiles atomically', () => {
    const selector = selectorEntity(9, {
      operation: 'count',
      count_signal: { name: 'iron-plate' },
    });
    const analysis = analysisFrom(fixtureSource([selector]));
    const wrongFamily = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(9, arithmeticProfile.ref)],
      contextFor(),
    );
    expect(wrongFamily.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 9 }),
    );

    const wrongType = {
      ...canonicalProfile('selector', 'profile:selector-wrong-type'),
      prototypeType: 'decider-combinator',
    };
    const wrongTypeResult = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(9, wrongType.ref)],
      contextFor([wrongType, arithmeticProfile]),
    );
    expect(wrongTypeResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 9 }),
    );

    const duplicate = canonicalProfile('selector', 'profile:selector-duplicate');
    const ambiguous = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(9)],
      contextFor([constantProfile, selectorProfile, duplicate]),
    );
    expect(ambiguous.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'ambiguous-canonical-profile', entityNumber: 9 }),
    );

    const modded = canonicalProfile('selector', 'profile:selector-modded');
    const moddedRef = { ...modded.ref, prototypeKey: 'entity:my-selector-combinator' };
    const moddedResult = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(9, moddedRef)],
      contextFor([selectorProfile, { ...modded, ref: moddedRef }]),
    );
    expect(moddedResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 9 }),
    );

    for (const behavior of [
      { operation: 'random' },
      { operation: 'select', select_max: true, index_constant: 2, select_highest_quality: true },
    ]) {
      const rejected = analyzeCanonicalBlueprintImport(
        analysisFrom(fixtureSource([selectorEntity(9, behavior)])),
        [entry(9, selectorProfile.ref)],
        contextFor(),
      );
      expect(rejected.state).toBe('blocked');
      expect(rejected.components).toEqual([]);
      expect(rejected.networks).toEqual([]);
      expect(rejected.entities).toEqual([]);
      expect(rejected.diagnostics).toContainEqual(
        expect.objectContaining({ category: 'unsupported-selector-configuration' }),
      );
    }
  });

  test('uses explicit family endpoint tables and existing deterministic connectivity', () => {
    const entities = [constantEntity(20), arithmeticEntity(10)];
    const analysis = analysisFrom(fixtureSource(entities, [[20, 1, 10, 1]]));
    const result = analyzeCanonicalBlueprintImport(analysis, selectionsFor(entities), contextFor());

    expect(result.state).toBe('complete');
    expect(result.entities.map(({ entityNumber }) => entityNumber)).toEqual([20, 10]);
    expect(result.networks.map(({ network }) => network)).toEqual([
      'network:blueprint-import:1',
      'network:blueprint-import:2',
      'network:blueprint-import:3',
      'network:blueprint-import:4',
      'network:blueprint-import:5',
    ]);
    expect(result.networks[0]?.component.endpoints).toEqual([
      { entityNumber: 10, connectorId: 1 },
      { entityNumber: 20, connectorId: 1 },
    ]);
    expect(result.networks.map(({ component }) => component.color)).toEqual([
      'red',
      'red',
      'green',
      'green',
      'green',
    ]);
    expect(result.entities[1]).toMatchObject({
      family: 'arithmetic',
      inputNetworks: {
        red: 'network:blueprint-import:1',
        green: 'network:blueprint-import:3',
      },
    });

    const unknown = analysisFrom(fixtureSource(entities, [[20, 99, 10, 1]]));
    const unknownResult = analyzeCanonicalBlueprintImport(
      unknown,
      selectionsFor(entities),
      contextFor(),
    );
    expect(unknownResult.state).toBe('blocked');
    expect(unknownResult.components).toEqual([]);
    expect(unknownResult.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unresolved-endpoint',
        path: '$.blueprint.wires[0][1]',
      }),
    );

    const colorConflict = analysisFrom(fixtureSource(entities, [[20, 1, 10, 2]]));
    const conflictResult = analyzeCanonicalBlueprintImport(
      colorConflict,
      selectionsFor(entities),
      contextFor(),
    );
    expect(conflictResult.state).toBe('blocked');
    expect(conflictResult.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'incompatible-mapping' }),
    );
  });

  test('preserves an isolated sparse Constant structurally and refuses the same device when wired', () => {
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
    };
    const sparseEntity: FixtureEntity = {
      entity_number: 1,
      name: 'constant-combinator',
      control_behavior: sparseBehavior,
    };
    const isolated = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource([sparseEntity])),
      [entry(1)],
      contextFor(),
    );

    expect(isolated.state).toBe('complete');
    expect(isolated.components.map(({ endpoints }) => endpoints)).toEqual([
      [{ entityNumber: 1, connectorId: 1 }],
      [{ entityNumber: 1, connectorId: 2 }],
    ]);
    expect(isolated.entities).toMatchObject([
      {
        entityNumber: 1,
        family: 'ordinary',
        nativeName: 'constant-combinator',
        structuralConstant: true,
        endpoints: [],
      },
    ]);
    const imported = isolated.entities[0];
    if (imported?.family !== 'ordinary') throw new Error('Expected a structural Constant.');
    expect(stringifyLosslessJson(imported.configuration)).toBe(
      JSON.stringify({ control_behavior: sparseBehavior }),
    );
    expect(isolated.notices).toEqual([
      expect.objectContaining({
        category: 'structural-configuration-preserved',
        path: '$.blueprint.entities[0].control_behavior',
        message: expect.stringContaining('simulation of this Entity is unavailable'),
      }),
    ]);

    const wiredRows = [sparseEntity, constantEntity(2)];
    const wired = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(wiredRows, [[1, 1, 2, 1]])),
      selectionsFor(wiredRows),
      contextFor(),
    );
    expect(wired.state).toBe('blocked');
    expect(wired.entities).toEqual([]);
    expect(wired.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-canonical-family',
        entityNumber: 1,
        path: '$.blueprint.wires[0][1]',
        message: expect.stringContaining('sparse Constant'),
      }),
    );
  });

  test('requires explicit trusted Decider authority and maps isolated input/output color lanes', () => {
    const rows = [deciderEntity(10)];
    const analysis = analysisFrom(fixtureSource(rows));
    const accepted = analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), contextFor());
    expect(accepted.state).toBe('complete');
    expect(accepted.networks).toHaveLength(4);
    expect(accepted.networks.map(({ component }) => component.color)).toEqual([
      'red',
      'red',
      'green',
      'green',
    ]);
    expect(accepted.entities[0]).toMatchObject({
      entityNumber: 10,
      family: 'decider',
      inputNetworks: {
        red: 'network:blueprint-import:1',
        green: 'network:blueprint-import:3',
      },
      configuration: {
        condition: {
          kind: 'compare',
          left: {
            kind: 'signal',
            signal: { type: 'virtual', name: 'signal-A', quality: 'rare' },
            refKind: 'single',
            network: 'network:blueprint-import:1',
          },
          comparator: '>',
          right: { kind: 'constant', value: 2 },
        },
      },
    });
    const importedDecider = accepted.entities[0]!;
    expect(Object.isFrozen(accepted)).toBe(true);
    expect(Object.isFrozen(accepted.entities)).toBe(true);
    expect(Object.isFrozen(importedDecider)).toBe(true);
    if (importedDecider.family !== 'decider') throw new Error('Expected a Decider bridge entity.');
    expect(Object.isFrozen(importedDecider.configuration)).toBe(true);
    expect(Object.isFrozen(importedDecider.configuration.condition)).toBe(true);
    expect(Object.isFrozen(importedDecider.configuration.outputs)).toBe(true);

    const malformedEntity: FixtureEntity = {
      entity_number: 21,
      name: 'decider-combinator',
      control_behavior: {
        decider_conditions: {
          ...deciderBehavior().decider_conditions,
          outputs: null,
        },
      },
    };
    const malformed = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource([malformedEntity])),
      selectionsFor([malformedEntity]),
      contextFor(),
    );
    expect(malformed.state).toBe('blocked');
    expect(malformed.networks).toEqual([]);
    expect(malformed.entities).toEqual([]);
    expect(malformed.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-decider-configuration',
        path: '$.blueprint.entities[0].control_behavior.decider_conditions.outputs',
      }),
    );

    const missing = analyzeCanonicalBlueprintImport(analysis, [], contextFor());
    expect(missing.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'missing-profile-selection', entityNumber: 10 }),
    );
    const mismatched = analyzeCanonicalBlueprintImport(
      analysis,
      [entry(10, arithmeticProfile.ref)],
      contextFor(),
    );
    expect(mismatched.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'canonical-family-mismatch', entityNumber: 10 }),
    );
    const duplicate = canonicalProfile('decider', 'profile:duplicate-decider-test');
    const ambiguous = analyzeCanonicalBlueprintImport(
      analysis,
      selectionsFor(rows),
      contextFor([deciderProfile, duplicate]),
    );
    expect(ambiguous.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'ambiguous-canonical-profile', entityNumber: 10 }),
    );

    const mixed = [
      constantEntity(1),
      constantEntity(2),
      deciderEntity(
        10,
        deciderBehavior({
          conditionRed: true,
          conditionGreen: true,
          outputNetworks: { red: false, green: true },
        }),
      ),
    ];
    const topology = analyzeCanonicalBlueprintImport(
      analysisFrom(
        fixtureSource(mixed, [
          [1, 1, 10, 1],
          [2, 2, 10, 2],
          [10, 3, 10, 1],
          [10, 4, 2, 2],
        ]),
      ),
      selectionsFor(mixed),
      contextFor(),
    );
    expect(topology.state).toBe('complete');
    const decider = topology.entities.find((candidate) => candidate.entityNumber === 10);
    expect(decider).toMatchObject({
      family: 'decider',
      outputNetworks: {
        red: 'network:blueprint-import:1',
        green: 'network:blueprint-import:4',
      },
    });
  });

  test.each([
    {
      name: 'Each on both comparison sides',
      source:
        '{"blueprint":{"entities":[' +
        '{"entity_number":1,"name":"constant-combinator","position":{"x":0,"y":0},"control_behavior":{"is_on":true,"sections":{"sections":[]}}},' +
        '{"entity_number":2,"name":"constant-combinator","position":{"x":1,"y":0},"control_behavior":{"is_on":true,"sections":{"sections":[]}}},' +
        '{"entity_number":10,"name":"decider-combinator","position":{"x":2,"y":0},"control_behavior":{"decider_conditions":{"conditions":[{"first_signal":{"type":"virtual","name":"signal-each"},"first_signal_networks":{"red":true,"green":false},"comparator":">","second_signal":{"type":"virtual","name":"signal-each"},"second_signal_networks":{"red":false,"green":true},"compare_type":"and"}],"outputs":[{"signal":{"type":"virtual","name":"signal-output"},"copy_count_from_input":false,"constant":1}]}}}' +
        '],"wires":[[1,1,10,1],[2,2,10,2]]}}',
      expectedLeft: 'each',
      expectedLeftColor: 'red',
      expectedRightColor: 'green',
      comparator: '>',
    },
    {
      name: 'concrete left and Each right',
      source:
        '{"blueprint":{"entities":[' +
        '{"entity_number":1,"name":"constant-combinator","position":{"x":0,"y":0},"control_behavior":{"is_on":true,"sections":{"sections":[]}}},' +
        '{"entity_number":2,"name":"constant-combinator","position":{"x":1,"y":0},"control_behavior":{"is_on":true,"sections":{"sections":[]}}},' +
        '{"entity_number":10,"name":"decider-combinator","position":{"x":2,"y":0},"control_behavior":{"decider_conditions":{"conditions":[{"first_signal":{"type":"virtual","name":"signal-A","quality":"rare"},"first_signal_networks":{"red":false,"green":true},"comparator":"≤","second_signal":{"type":"virtual","name":"signal-each"},"second_signal_networks":{"red":true,"green":false},"compare_type":"and"}],"outputs":[{"signal":{"type":"virtual","name":"signal-output"},"copy_count_from_input":false,"constant":1}]}}}' +
        '],"wires":[[1,1,10,1],[2,2,10,2]]}}',
      expectedLeft: 'signal',
      expectedLeftColor: 'green',
      expectedRightColor: 'red',
      comparator: '<=',
    },
  ])('imports and regenerates native right Each fixture: $name', (fixture) => {
    const analysis = analysisFrom(fixture.source);
    const rows = [constantEntity(1), constantEntity(2), deciderEntity(10)];
    const accepted = analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), contextFor());
    if (accepted.state !== 'complete') throw new Error(JSON.stringify(accepted.diagnostics));

    const deciders = accepted.entities.filter(({ family }) => family === 'decider');
    expect(deciders).toHaveLength(1);
    const decider = deciders[0]!;
    if (decider.family !== 'decider') throw new Error('Expected one imported Decider.');
    const leftNetwork =
      fixture.expectedLeftColor === 'red' ? decider.inputNetworks.red : decider.inputNetworks.green;
    const rightNetwork =
      fixture.expectedRightColor === 'red'
        ? decider.inputNetworks.red
        : decider.inputNetworks.green;
    expect(decider.configuration.condition).toEqual({
      kind: 'compare',
      left:
        fixture.expectedLeft === 'each'
          ? { kind: 'wildcard', value: 'each', refKind: 'single', network: leftNetwork }
          : {
              kind: 'signal',
              signal: { type: 'virtual', name: 'signal-A', quality: 'rare' },
              refKind: 'single',
              network: leftNetwork,
            },
      comparator: fixture.comparator,
      right: { kind: 'wildcard', value: 'each', refKind: 'single', network: rightNetwork },
    });
    expect(
      accepted.networks.find(({ network }) => network === leftNetwork)?.component.endpoints,
    ).toContainEqual({
      entityNumber: 10,
      connectorId: fixture.expectedLeftColor === 'red' ? 1 : 2,
    });
    expect(
      accepted.networks.find(({ network }) => network === rightNetwork)?.component.endpoints,
    ).toContainEqual({
      entityNumber: 10,
      connectorId: fixture.expectedRightColor === 'red' ? 1 : 2,
    });

    const regenerated = generateCanonicalBlueprintSource(
      analysis,
      selectionsFor(rows),
      contextFor(),
      { path: 'native-right-each.factorio.ts' },
    );
    if (regenerated.state !== 'complete') throw new Error(JSON.stringify(regenerated.diagnostics));
    expect(regenerated.source.text).toContain('Each(');
    expect(regenerated.source.text).toContain(fixture.comparator);
    if (fixture.expectedLeft === 'signal') {
      const leftSignal = regenerated.source.text.lastIndexOf('signal-A');
      const comparison = regenerated.source.text.lastIndexOf(fixture.comparator);
      const rightEach = regenerated.source.text.lastIndexOf('Each(');
      expect(leftSignal).toBeGreaterThanOrEqual(0);
      expect(leftSignal).toBeLessThan(comparison);
      expect(comparison).toBeLessThan(rightEach);
    }
  });

  test('decodes configurations with entity paths and host component IDs without rewriting lossless input', () => {
    const source =
      '{"blueprint":{"entities":[' +
      '{"entity_number":8,"name":"constant-combinator","control_behavior":' +
      '{"is_on":false,"sections":{"sections":[{"index":1,"active":false,' +
      '"multiplier":1.2300,"group":"","filters":[{"index":1,"name":"iron-plate",' +
      '"quality":"uncommon","comparator":"=","count":17}]},' +
      '{"index":2,"active":true,"multiplier":-0.5,"filters":[]}]}}},' +
      '{"entity_number":3,"name":"arithmetic-combinator","control_behavior":' +
      '{"arithmetic_conditions":{"first_signal":{"name":"signal-A"},' +
      '"first_signal_networks":{"red":true,"green":false},"operation":"+",' +
      '"second_signal":{"name":"signal-C"},"second_signal_networks":' +
      '{"red":true,"green":true},"output_signal":{"name":"signal-B"}}}}],' +
      '"wires":[[8,1,3,1]]}}';
    const analysis = analysisFrom(source);
    const before = stringifyLosslessJson(analysis.document);
    const entities = [constantEntity(8), arithmeticEntity(3)];
    const result = analyzeCanonicalBlueprintImport(analysis, selectionsFor(entities), contextFor());

    expect(result.state).toBe('complete');
    expect(result.analysis).toBe(analysis);
    expect(stringifyLosslessJson(analysis.document)).toBe(before);
    expect(result.entities[0]).toMatchObject({
      entityNumber: 8,
      family: 'constant',
      configuration: {
        isOn: false,
        sections: [
          {
            active: false,
            group: '',
            multiplier: 1.23,
            filters: [
              { signal: { type: 'item', name: 'iron-plate', quality: 'uncommon' }, value: 17 },
            ],
          },
          { active: true, multiplier: -0.5, filters: [] },
        ],
      },
    });
    expect(
      Object.is(
        (result.entities[0] as Extract<(typeof result.entities)[number], { family: 'constant' }>)
          .configuration.sections[1]?.multiplier,
        -0.5,
      ),
    ).toBe(true);

    const arithmetic = result.entities[1];
    expect(arithmetic).toMatchObject({
      entityNumber: 3,
      family: 'arithmetic',
      configuration: {
        operation: 'add',
        left: { kind: 'signal', refKind: 'single', network: 'network:blueprint-import:1' },
        right: {
          kind: 'signal',
          refKind: 'pair',
          networks: ['network:blueprint-import:1', 'network:blueprint-import:3'],
        },
      },
      inputNetworks: {
        red: 'network:blueprint-import:1',
        green: 'network:blueprint-import:3',
      },
    });
    expect(arithmetic?.family === 'arithmetic' && Object.isFrozen(arithmetic.inputNetworks)).toBe(
      true,
    );

    const unsupportedSource = fixtureSource([
      { ...constantEntity(1), control_behavior: { is_on: true } },
    ]);
    const unsupported = analyzeCanonicalBlueprintImport(
      analysisFrom(unsupportedSource),
      [entry(1)],
      contextFor(),
    );
    expect(unsupported.state).toBe('blocked');
    expect(unsupported.entities).toEqual([]);
    expect(unsupported.networks).toEqual([]);
    expect(unsupported.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-constant-configuration',
        path: '$.blueprint.entities[0].control_behavior.sections',
      }),
    );
  });

  test('keeps feedback, fanout, color lanes and output-only physical attachments as components', () => {
    const rows = [
      arithmeticEntity(40, arithmeticBehavior({ red: true, green: false, second: 'green' })),
      constantEntity(10),
      arithmeticEntity(30, arithmeticBehavior({ red: true, green: false, second: 'green' })),
      constantEntity(99),
    ];
    const wires: FixtureWire[] = [
      [10, 1, 40, 1],
      [10, 1, 30, 1],
      [40, 3, 40, 1],
      [40, 4, 30, 2],
      [10, 2, 40, 2],
      [40, 3, 30, 3],
    ];
    const first = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(rows, wires)),
      selectionsFor(rows),
      contextFor(),
    );
    const permutedRows = [...rows].reverse();
    const second = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(permutedRows, [...wires].reverse())),
      selectionsFor(permutedRows),
      contextFor(),
    );

    expect(first.state).toBe('complete');
    expect(first.entities.map(({ entityNumber }) => entityNumber)).toEqual([40, 10, 30, 99]);
    expect(second.entities.map(({ entityNumber }) => entityNumber)).toEqual([99, 30, 10, 40]);
    expect(first.networks).toEqual(second.networks);
    const ids = idsFor(first);
    expect(ids.get('10:1')).toBe(ids.get('40:1'));
    expect(ids.get('10:1')).toBe(ids.get('30:1'));
    expect(ids.get('40:1')).toBe(ids.get('40:3'));
    expect(ids.get('40:3')).toBe(ids.get('30:3'));
    expect(ids.get('10:2')).toBe(ids.get('40:2'));
    expect(ids.get('40:4')).toBe(ids.get('30:2'));

    const constant10 = first.entities.find(
      (candidate) => candidate.entityNumber === 10 && candidate.family === 'constant',
    );
    const constant99 = first.entities.find(
      (candidate) => candidate.entityNumber === 99 && candidate.family === 'constant',
    );
    const arithmetic40 = first.entities.find(
      (candidate) => candidate.entityNumber === 40 && candidate.family === 'arithmetic',
    );
    const arithmetic30 = first.entities.find(
      (candidate) => candidate.entityNumber === 30 && candidate.family === 'arithmetic',
    );
    if (
      constant10?.family !== 'constant' ||
      constant99?.family !== 'constant' ||
      arithmetic40?.family !== 'arithmetic' ||
      arithmetic30?.family !== 'arithmetic'
    ) {
      throw new Error('Expected each bridge fixture to retain its specialized family.');
    }
    expect(constant10?.outputNetworks.red).toBe(ids.get('10:1'));
    expect(constant10?.outputNetworks.green).toBe(ids.get('10:2'));
    expect(constant99?.outputNetworks).toEqual({});
    expect(arithmetic40?.outputNetworks).toEqual({
      red: ids.get('40:3'),
      green: ids.get('40:4'),
    });
    expect(arithmetic30?.outputNetworks).toEqual({ red: ids.get('30:3') });
    expect(first.entities).not.toHaveProperty('producers');
  });

  test('rejects a physically wired unread lane but permits paired and unwired lane references', () => {
    const sourceEntity = constantEntity(5);
    const unreadEntity = arithmeticEntity(10, arithmeticBehavior({ red: true, green: false }));
    const unreadRows = [sourceEntity, unreadEntity];
    const unread = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(unreadRows, [[5, 2, 10, 2]])),
      selectionsFor(unreadRows),
      contextFor(),
    );
    expect(unread.state).toBe('blocked');
    expect(unread.components).toEqual([]);
    expect(unread.networks).toEqual([]);
    expect(unread.entities).toEqual([]);
    expect(unread.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-unread-arithmetic-input',
        path: '$.blueprint.wires[0][3]',
        entityNumber: 10,
      }),
    );

    const pairedEntity = arithmeticEntity(
      10,
      arithmeticBehavior({ red: true, green: false, second: 'pair' }),
    );
    const pairedRows = [sourceEntity, pairedEntity];
    const paired = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(pairedRows, [[5, 2, 10, 2]])),
      selectionsFor(pairedRows),
      contextFor(),
    );
    expect(paired.state).toBe('complete');
    const pairedArithmetic = paired.entities.find(({ entityNumber }) => entityNumber === 10);
    expect(
      pairedArithmetic?.family === 'arithmetic' &&
        pairedArithmetic.configuration.right.kind === 'signal' &&
        pairedArithmetic.configuration.right.refKind === 'pair',
    ).toBe(true);

    const disconnectedRows = [arithmeticEntity(10, arithmeticBehavior())];
    const disconnected = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(disconnectedRows)),
      selectionsFor(disconnectedRows),
      contextFor(),
    );
    expect(disconnected.state).toBe('complete');
    const disconnectedArithmetic = disconnected.entities[0];
    expect(
      disconnectedArithmetic?.family === 'arithmetic' && disconnectedArithmetic.inputNetworks,
    ).toMatchObject({
      red: 'network:blueprint-import:1',
      green: 'network:blueprint-import:3',
    });
  });

  test('counts Decider output masks as input use and refuses only wired unread color lanes', () => {
    const conditionOnly = [constantEntity(1), deciderEntity(10)];
    const conditionResult = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(conditionOnly, [[1, 1, 10, 1]])),
      selectionsFor(conditionOnly),
      contextFor(),
    );
    expect(conditionResult.state).toBe('complete');

    const copyOutputOnly = [
      constantEntity(1),
      deciderEntity(10, deciderBehavior({ outputNetworks: { red: false, green: true } })),
    ];
    const copyOutputResult = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(copyOutputOnly, [[1, 2, 10, 2]])),
      selectionsFor(copyOutputOnly),
      contextFor(),
    );
    expect(copyOutputResult.state).toBe('complete');

    const paired = [
      constantEntity(1),
      deciderEntity(10, deciderBehavior({ conditionRed: true, conditionGreen: true })),
    ];
    const pairedResult = analyzeCanonicalBlueprintImport(
      analysisFrom(
        fixtureSource(paired, [
          [1, 1, 10, 1],
          [1, 2, 10, 2],
        ]),
      ),
      selectionsFor(paired),
      contextFor(),
    );
    expect(pairedResult.state).toBe('complete');

    const unread = analyzeCanonicalBlueprintImport(
      analysisFrom(fixtureSource(conditionOnly, [[1, 2, 10, 2]])),
      selectionsFor(conditionOnly),
      contextFor(),
    );
    expect(unread.state).toBe('blocked');
    expect(unread.components).toEqual([]);
    expect(unread.entities).toEqual([]);
    expect(unread.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-unread-decider-input',
        path: '$.blueprint.wires[0][3]',
        entityNumber: 10,
        message: expect.stringContaining('connector 2'),
      }),
    );
  });

  test('returns detached frozen snapshots and observes pre-abort and own-loop cancellation', () => {
    const rows = [constantEntity(1)];
    const analysis = analysisFrom(fixtureSource(rows));
    const before = stringifyLosslessJson(analysis.document);
    const context = contextFor();
    const contextBefore = JSON.stringify(context);
    const result = analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), context);

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.components)).toBe(true);
    expect(Object.isFrozen(result.networks)).toBe(true);
    expect(Object.isFrozen(result.networks[0])).toBe(true);
    expect(Object.isFrozen(result.entities)).toBe(true);
    expect(Object.isFrozen(result.entities[0])).toBe(true);
    expect(
      result.entities[0]?.family === 'constant' &&
        Object.isFrozen(result.entities[0].outputNetworks),
    ).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
    expect(stringifyLosslessJson(analysis.document)).toBe(before);
    expect(JSON.stringify(context)).toBe(contextBefore);

    const aborted = new AbortController();
    aborted.abort();
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), contextFor(), {
        signal: aborted.signal,
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1002' }));

    let reads = 0;
    const observedSignal = {
      get aborted() {
        reads += 1;
        return reads >= 6;
      },
    } as AbortSignal;
    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), contextFor(), {
        signal: observedSignal,
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1002' }));
    expect(reads).toBe(6);

    expect(() =>
      analyzeCanonicalBlueprintImport(analysis, selectionsFor(rows), contextFor(), {
        maxEndpoints: 1,
      }),
    ).toThrowError(expect.objectContaining({ code: 'BPI1001' }));
  });
});
