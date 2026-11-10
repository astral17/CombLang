import { readFileSync } from 'node:fs';
import {
  decodeBlueprintExchange,
  encodeBlueprintExchange,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint';
import { signal } from '@comblang/factorio';
import {
  createTrustedEntityReplayContext,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import builtinPrototypeDatabase from '../../prototypes/generated/space-age-2.1.17.json';
import type { EntityProfile } from '@comblang/compiler/entity';
import { loadPrototypeDatabase, type PrototypeProvider } from '../../prototypes/src/provider.js';
import { syntheticPrototypeDatabase } from '../../prototypes/src/fixtures.js';
import type {
  EntityPrototype,
  PrototypeDatabaseV1,
  RecipeIngredient,
} from '../../prototypes/src/schema.js';
import { emitNativeBlueprintJson } from '../../compiler/src/native-blueprint-emitter.js';
import type { NativeBlueprintParameter } from '../../compiler/src/native-blueprint-ir.js';
import { describe, expect, test } from 'vitest';

import {
  bindSourceCompilationCircuit,
  bindSourceCompilationParameters,
  compileSourceProgram,
  exportSourceCompilationNativeBlueprint,
  listSourceCompilationParameters,
  sourceCompilationArtifact,
} from './source-compilation.js';
import type { EntityPrototypeResolver } from './entity-registry.js';
import {
  EntityProvisioningService,
  conservativeEntityProvisioningPolicy,
} from './entity-provisioning.js';

async function recipeProvider(options: { readonly fractionalWater?: boolean } = {}) {
  const base = syntheticPrototypeDatabase() as PrototypeDatabaseV1;
  const recipes = [...base.recipes];
  const moddedIndex = recipes.findIndex(({ name }) => name === 'modded-gear-wheel');
  const modded = recipes[moddedIndex]!;
  recipes[moddedIndex] = {
    ...modded,
    ingredients: [
      ...modded.ingredients,
      { prototype: 'item:iron-plate', amount: 4 } as RecipeIngredient,
    ],
  };
  if (options.fractionalWater) {
    const waterIndex = recipes.findIndex(({ name }) => name === 'water-cycle');
    const water = recipes[waterIndex]!;
    recipes[waterIndex] = {
      ...water,
      ingredients: [{ ...water.ingredients[0]!, amount: 0.25 }],
    };
  }
  return loadPrototypeDatabase({
    ...base,
    items: [...base.items, { key: 'item:parameter-3', name: 'parameter-3', stackSize: 100 }],
    recipes,
  });
}

function sourceHost(prototypes: PrototypeProvider) {
  const constantProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: {
        schemaVersion: prototypes.schemaVersion,
        identity: prototypes.identity,
      } as EntityProfile['ref']['database'],
      prototypeKey: 'entity:constant-combinator' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:recipe-ingredient-constant' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'constant-combinator',
  };
  const selectorProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: {
        schemaVersion: prototypes.schemaVersion,
        identity: prototypes.identity,
      } as EntityProfile['ref']['database'],
      prototypeKey: 'entity:selector-combinator' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:recipe-ingredient-selector' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'selector-combinator',
  };
  const arithmeticProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: {
        schemaVersion: prototypes.schemaVersion,
        identity: prototypes.identity,
      } as EntityProfile['ref']['database'],
      prototypeKey: 'entity:arithmetic-combinator' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:recipe-ingredient-arithmetic' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'arithmetic-combinator',
  };
  const deciderProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: {
        schemaVersion: prototypes.schemaVersion,
        identity: prototypes.identity,
      } as EntityProfile['ref']['database'],
      prototypeKey: 'entity:decider-combinator' as EntityProfile['ref']['prototypeKey'],
      profileId: 'profile:recipe-ingredient-decider' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'decider-combinator',
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: constantProfile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'recipe-ingredient-source-evidence',
    policyIdentity: 'recipe-ingredient-source-policy',
    profiles: [constantProfile, selectorProfile, arithmeticProfile, deciderProfile],
  });
  const entities: EntityPrototype[] = [
    {
      key: 'entity:constant-combinator' as EntityPrototype['key'],
      name: 'constant-combinator',
      type: 'constant-combinator',
      tileWidth: 1,
      tileHeight: 1,
    },
    {
      key: 'entity:selector-combinator' as EntityPrototype['key'],
      name: 'selector-combinator',
      type: 'selector-combinator' as EntityPrototype['type'],
      tileWidth: 1,
      tileHeight: 1,
    },
    {
      key: 'entity:arithmetic-combinator' as EntityPrototype['key'],
      name: 'arithmetic-combinator',
      type: 'arithmetic-combinator' as EntityPrototype['type'],
      tileWidth: 1,
      tileHeight: 1,
    },
    {
      key: 'entity:decider-combinator' as EntityPrototype['key'],
      name: 'decider-combinator',
      type: 'decider-combinator' as EntityPrototype['type'],
      tileWidth: 1,
      tileHeight: 1,
    },
  ];
  const entityPrototypeResolver: EntityPrototypeResolver = {
    database: trustedEntityReplayContext.database,
    getEntity(nameOrKey) {
      return entities.find(({ key, name }) => key === nameOrKey || name === nameOrKey);
    },
  };
  return { prototypes, trustedEntityReplayContext, entityPrototypeResolver };
}

function configurationOf(value: ReturnType<typeof bindSourceCompilationCircuit>) {
  const constant = value.plan.producers.find(({ kind }) => kind === 'constant');
  if (constant?.kind !== 'constant') throw new Error('Expected a Constant producer.');
  if (constant.configuration === undefined) throw new Error('Expected a Constant configuration.');
  return constant.configuration;
}

function arithmeticConfigurations(value: ReturnType<typeof bindSourceCompilationCircuit>) {
  return value.plan.producers.flatMap((producer) =>
    producer.kind === 'arithmetic'
      ? [
          {
            left: producer.left,
            operation: producer.operation,
            right: producer.right,
            output: producer.output,
          },
        ]
      : [],
  );
}

describe('source recipe ingredient references in source configuration slots', () => {
  test('pins paired native evidence without conflating formula and quality observations', () => {
    const evidence = JSON.parse(
      readFileSync(
        new URL('./recipe-ingredient-native-evidence.fixture.json', import.meta.url),
        'utf8',
      ),
    ) as {
      gameVersion: string;
      sessions: readonly {
        label: string;
        session: string;
        report: string;
        sha256: string;
        roots: object;
      }[];
      formulaControls: readonly { formula: string; observed: number }[];
      ingredientFormulaObservations: readonly {
        state: string;
        original: number;
        observed: number;
      }[];
      constantQualityControls: readonly {
        signal: string;
        sourceQuality: { present: boolean; value?: string };
        observed: { state: string; value: number };
      }[];
      nativeQuantityCapture: {
        rawSha256: string;
        blueprintSha256: string;
        exchangeSha256: string;
        activeMods: Record<string, string>;
        roots: readonly {
          parameter: string;
          recipe: string;
          type: string;
          ingredients: readonly { index: number; type: string; name: string; amount: number }[];
          productStackSize?: number;
          observations: readonly { formula: string; original: number; observed: number }[];
        }[];
        controls: readonly { formula: string; original: number; observed: number }[];
        stateCounts: Record<string, number>;
      };
    };

    expect(evidence.gameVersion).toBe('2.1.24');
    expect(evidence.sessions).toEqual([
      {
        label: 'A',
        session: 'failed-next capture before collector deletion',
        report: 'failed-next.json',
        sha256: '8c6221c5d786e34059682488b9f295ff1a927148d3a9cd3cc98c99ef6fb6710d',
        roots: { 'parameter-0': 'sulfuric-acid', 'parameter-1': 'plastic-bar' },
      },
      {
        label: 'B',
        session: 'independent recovery capture',
        report: 'recovery-b.json',
        sha256: '3300d9b32ca1fa043351ec4753feb35348fff7667b40f526d213e0e9b761b339',
        roots: { 'parameter-0': 'sulfuric-acid', 'parameter-1': 'plastic-bar' },
      },
    ]);
    expect(evidence.formulaControls).toEqual([
      { formula: '2*3+1', original: 51001, observed: 7 },
      { formula: '2*x+3', original: 51002, x: 4, observed: 11 },
    ]);
    expect(
      evidence.ingredientFormulaObservations.filter(({ state }) => state === 'numeric-value'),
    ).toEqual([
      { formula: 'p0_i1', original: 51003, observed: 1, state: 'numeric-value' },
      { formula: 'p0_i2', original: 51004, observed: 5, state: 'numeric-value' },
      { formula: '2*p0_i1+3', original: 51007, observed: 5, state: 'numeric-value' },
      { formula: 'p1_i1', original: 51008, observed: 1, state: 'numeric-value' },
      { formula: '2*p1_i1+3', original: 51011, observed: 5, state: 'numeric-value' },
    ]);
    expect(
      evidence.ingredientFormulaObservations.filter(({ state }) => state === 'retained-original'),
    ).toEqual([
      { formula: 'p0_i3', original: 51005, observed: 51005, state: 'retained-original' },
      { formula: 'p0_i4', original: 51006, observed: 51006, state: 'retained-original' },
      { formula: 'p1_i2', original: 51009, observed: 51009, state: 'retained-original' },
      { formula: 'p1_i3', original: 51010, observed: 51010, state: 'retained-original' },
    ]);
    expect(evidence.constantQualityControls).toEqual([
      {
        signal: 'signal-Y',
        original: 1337,
        sourceQuality: { present: true, value: 'normal' },
        observed: { state: 'numeric-value', value: 1337 },
      },
      {
        signal: 'signal-Z',
        original: 1337,
        sourceQuality: { present: false },
        observed: { state: 'explicit-zero', value: 0 },
      },
    ]);
    const quantityCapture = evidence.nativeQuantityCapture;
    expect({
      rawSha256: quantityCapture.rawSha256,
      blueprintSha256: quantityCapture.blueprintSha256,
      exchangeSha256: quantityCapture.exchangeSha256,
    }).toEqual({
      rawSha256: '8c0e1538f0ba20d33c97bc0bdbda8f47dc339efd4b68272e557008cf1c852fae',
      blueprintSha256: 'd9ae2e90b51bff33f2f77461edd66589ac1e2ec457d7fd7ed9b294612d4105d8',
      exchangeSha256: '17599713c9c4ec88cb49e359d61b126e385e5958c3a4283bd8012ba2ae37737f',
    });
    expect(
      quantityCapture.roots.map(({ parameter, recipe, type }) => [parameter, recipe, type]),
    ).toEqual([
      ['parameter-0', 'engine-unit', 'item'],
      ['parameter-1', 'concrete', 'item'],
      ['parameter-2', 'sulfuric-acid', 'fluid'],
    ]);
    expect(quantityCapture.roots.map(({ ingredients }) => ingredients)).toEqual([
      [
        { index: 0, type: 'item', name: 'steel-plate', amount: 1 },
        { index: 1, type: 'item', name: 'iron-gear-wheel', amount: 1 },
        { index: 2, type: 'item', name: 'pipe', amount: 2 },
      ],
      [
        { index: 0, type: 'item', name: 'iron-ore', amount: 1 },
        { index: 1, type: 'item', name: 'stone-brick', amount: 5 },
        { index: 2, type: 'fluid', name: 'water', amount: 100 },
      ],
      [
        { index: 0, type: 'item', name: 'iron-plate', amount: 1 },
        { index: 1, type: 'item', name: 'sulfur', amount: 5 },
        { index: 2, type: 'fluid', name: 'water', amount: 100 },
      ],
    ]);
    expect(quantityCapture.roots.map(({ observations }) => observations)).toEqual([
      [
        { formula: 'p0_i1', original: 61001, observed: 1 },
        { formula: 'p0_i2', original: 61002, observed: 1 },
        { formula: 'p0_i3', original: 61003, observed: 2 },
        { formula: 'p0_i4', original: 61004, observed: 61004 },
        { formula: 'p0_s', original: 61005, observed: 50 },
      ],
      [
        { formula: 'p1_i1', original: 62001, observed: 1 },
        { formula: 'p1_i2', original: 62002, observed: 5 },
        { formula: 'p1_i3', original: 62003, observed: 62003 },
        { formula: 'p1_i4', original: 62004, observed: 62004 },
        { formula: 'p1_s', original: 62005, observed: 100 },
      ],
      [
        { formula: 'p2_i1', original: 63001, observed: 1 },
        { formula: 'p2_i2', original: 63002, observed: 5 },
        { formula: 'p2_i3', original: 63003, observed: 63003 },
        { formula: 'p2_i4', original: 63004, observed: 63004 },
        { formula: 'p2_s', original: 63005, observed: 63005 },
      ],
    ]);
    expect(quantityCapture.controls).toEqual([
      { formula: 'x', original: 4, observed: 4 },
      { formula: '7', original: 64001, observed: 7 },
      { formula: '2*x+3', original: 64002, observed: 11 },
    ]);
    expect(quantityCapture.stateCounts).toMatchObject({
      'replaced-numeric-value': 9,
      'retained-original': 6,
      'failed-control': 0,
      'missing-filter/count': 0,
    });
  });

  test('allocates native amount formulas from the authentic root and keeps amount-only roots reachable', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-native.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(2).amount },
  { signal: Signal('item', 'copper-plate'), value: recipe.ingredient(2).amount },
  { signal: Signal('item', 'iron-plate'), value: recipe.ingredient(3).amount }
] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const weighted = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-weighted-native.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += CC(
  recipe.ingredient(2).amount * Signal('virtual', 'signal-A'),
  Signal('item', 'copper-plate') * recipe.ingredient(2).amount,
  recipe.ingredient(3).amount * Signal('item', 'iron-plate')
);`,
      },
      sourceHost(prototypes),
    );
    expect(weighted.pipelineDiagnostics).toEqual([]);

    const nativeOptions = {
      label: 'Recipe ingredient amount native export',
      maxDeciderConditionRows: 1024,
    };
    const native = exportSourceCompilationNativeBlueprint(compilation, nativeOptions);
    const weightedNative = exportSourceCompilationNativeBlueprint(weighted, nativeOptions);
    expect(weightedNative.parameters).toEqual(native.parameters);
    expect(weightedNative.entities.map(({ native: entity }) => entity)).toEqual(
      native.entities.map(({ native: entity }) => entity),
    );
    const nativeParameters = native.parameters ?? [];
    expect(nativeParameters).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p0_i3', dependent: true }),
    );
    expect(nativeParameters).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p0_i4', dependent: true }),
    );
    expect(nativeParameters.filter(({ type }) => type === 'id')).toEqual([
      expect.objectContaining({ type: 'id', id: 'parameter-0', name: 'Recipe' }),
    ]);
    const expectedDocument = parseLosslessJson(JSON.stringify(emitNativeBlueprintJson(native)));
    const exchange = await encodeBlueprintExchange(expectedDocument);
    const decoded = await decodeBlueprintExchange(exchange);
    expect(stringifyLosslessJson(decoded)).toBe(stringifyLosslessJson(expectedDocument));
    const weightedDocument = parseLosslessJson(
      JSON.stringify(emitNativeBlueprintJson(weightedNative)),
    );
    const weightedExchange = await encodeBlueprintExchange(weightedDocument);
    const weightedDecoded = await decodeBlueprintExchange(weightedExchange);
    expect(stringifyLosslessJson(weightedDecoded)).toBe(stringifyLosslessJson(expectedDocument));
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const itemBound = configurationOf(
      bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('item', 'engine-unit') },
      ]),
    ).sections[0]!.filters;
    expect(itemBound.slice(0, 2)).toEqual([
      { signal: signal('virtual', 'signal-A'), value: 2 },
      { signal: signal('item', 'copper-plate'), value: 2 },
    ]);
    const absentOriginal = nativeParameters.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i4',
    );
    expect(itemBound[2]!.value).toBe(
      Number(absentOriginal?.type === 'number' ? absentOriginal.number : NaN),
    );
    const weightedRecipe = listSourceCompilationParameters(weighted)[0]!.parameter;
    const weightedBound = bindSourceCompilationCircuit(weighted, [
      { parameter: weightedRecipe, value: signal('item', 'engine-unit') },
    ]);
    expect(weightedBound.plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(1);
    expect(configurationOf(weightedBound).sections[0]!.filters).toEqual(itemBound);
  });

  test('evaluates amount expressions as whole Constant counts with final-slot originals', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const sourceFor = (form: 'weighted' | 'exact') => {
      const rows =
        form === 'weighted'
          ? `output += CC(
  recipe.ingredient(2).amount * A,
  itemCount * B,
  absentCount * C
);`
          : `output += Constant({ sections: [{ filters: [
  { signal: A, value: recipe.ingredient(2).amount },
  { signal: B, value: itemCount },
  { signal: C, value: absentCount }
] }] });`;
      return `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const itemCount = recipe.ingredient(2).amount * 2 + 3;
const absentCount = recipe.ingredient(3).amount * 2 + 3;
const output = new Network();
${rows}`;
    };
    const executions = { weighted: 0, exact: 0 };
    const compile = (form: 'weighted' | 'exact') =>
      compileSourceProgram(
        { path: `amount-expression-${form}.factorio.ts`, text: sourceFor(form) },
        sourceHost(prototypes),
        [],
        (stage) => {
          if (stage === 'execute') executions[form] += 1;
        },
      );
    const weighted = compile('weighted');
    const exact = compile('exact');
    expect(weighted.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(executions).toEqual({ weighted: 1, exact: 1 });

    const options = {
      label: 'Recipe amount expressions',
      maxDeciderConditionRows: 1024,
    };
    const weightedNative = exportSourceCompilationNativeBlueprint(weighted, options);
    const exactNative = exportSourceCompilationNativeBlueprint(exact, options);
    expect(weightedNative.parameters).toEqual(exactNative.parameters);
    const parameters = weightedNative.parameters ?? [];
    const nativeOriginal = (formula: string): number => {
      const row = parameters.find(
        (parameter) => parameter.type === 'number' && parameter.formula === formula,
      );
      if (row?.type !== 'number') throw new Error(`Missing native original for ${formula}.`);
      return Number(row.number);
    };
    const expressionOriginal = (root: string): { formula: string; value: number } => {
      const row = parameters.find(
        (parameter) =>
          parameter.type === 'number' &&
          parameter.dependent === true &&
          typeof parameter.formula === 'string' &&
          parameter.formula !== root &&
          parameter.formula.includes(root),
      );
      if (row?.type !== 'number' || typeof row.formula !== 'string') {
        throw new Error(`Missing final expression original for ${root}.`);
      }
      return { formula: row.formula, value: Number(row.number) };
    };
    const directThirdOriginal = nativeOriginal('p0_i3');
    const thirdExpression = expressionOriginal('p0_i3');
    const fourthExpression = expressionOriginal('p0_i4');
    expect(thirdExpression.value).not.toBe(2 * directThirdOriginal + 3);

    const recipe = listSourceCompilationParameters(weighted).find(
      ({ label }) => label === 'Recipe',
    )!.parameter;
    const artifact = structuredClone(sourceCompilationArtifact(weighted));
    const defaults = configurationOf(bindSourceCompilationCircuit(weighted));
    expect(defaults).toEqual(configurationOf(bindSourceCompilationCircuit(exact)));
    expect(defaults.sections[0]!.filters.map(({ value }) => value)).toEqual([
      2,
      7,
      fourthExpression.value,
    ]);
    const fluidBound = configurationOf(
      bindSourceCompilationCircuit(weighted, [
        { parameter: recipe, value: signal('item', 'concrete') },
      ]),
    );
    expect(fluidBound.sections[0]!.filters.map(({ value }) => value)).toEqual([
      directThirdOriginal,
      thirdExpression.value,
      fourthExpression.value,
    ]);
    expect(fluidBound.sections[0]!.filters[1]!.value).not.toBe(203);
    expect(fluidBound.sections[0]!.filters[1]!.value).not.toBe(
      2 * fluidBound.sections[0]!.filters[0]!.value + 3,
    );
    expect(fluidBound).toEqual(
      configurationOf(
        bindSourceCompilationCircuit(exact, [
          {
            parameter: listSourceCompilationParameters(exact).find(
              ({ label }) => label === 'Recipe',
            )!.parameter,
            value: signal('item', 'concrete'),
          },
        ]),
      ),
    );
    expect(sourceCompilationArtifact(weighted)).toEqual(artifact);
    expect(executions).toEqual({ weighted: 1, exact: 1 });
  });

  test('composes amount leaves, Number variables, Math functions, and aliases in Constant counts', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-composed-count.factorio.ts',
        text: `const firstRecipe = Param.signal('First', Signal('item', 'engine-unit'));
const secondRecipe = Param.signal('Second');
const factor = Param.number('Factor', 2, { variable: 'factor' });
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const output = new Network();
const firstAmount = firstRecipe.ingredient(2).amount;
const expression = Math.abs(
  firstAmount * factor + firstAmount +
  secondRecipe.ingredient(2).amount - 3
);
const alias = expression;
const forward = expression * A;
const reverse = B * alias;
const rows = { forward: [forward], nested: { reverse } };
const section = Section({ active: false, group: 'composed' }, rows);
const sectionAlias = section;
output += CC(sectionAlias);
output += Constant({ sections: [{ filters: [{ signal: C, value: expression }] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const artifact = structuredClone(sourceCompilationArtifact(compilation));
    const configurations = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
      bound.plan.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.configuration !== undefined
          ? [producer.configuration]
          : [],
      );
    const defaultBound = bindSourceCompilationCircuit(compilation, [
      {
        parameter: listSourceCompilationParameters(compilation).find(
          ({ label }) => label === 'Second',
        )!.parameter,
        value: signal('item', 'engine-unit'),
      },
    ]);
    expect(configurations(defaultBound).map(({ sections }) => sections[0]!.filters)).toEqual([
      [
        { signal: signal('virtual', 'signal-A'), value: 5 },
        { signal: signal('virtual', 'signal-B'), value: 5 },
      ],
      [{ signal: signal('virtual', 'signal-C'), value: 5 }],
    ]);

    const parameters = listSourceCompilationParameters(compilation);
    const firstRecipe = parameters.find(({ label }) => label === 'First')!.parameter;
    const secondRecipe = parameters.find(({ label }) => label === 'Second')!.parameter;
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Composed recipe amount counts',
      maxDeciderConditionRows: 1024,
    });
    const formulaRows = (native.parameters ?? []).filter(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.dependent === true &&
        parameter.formula?.includes('p0_i3') === true &&
        parameter.formula.includes('p1_i3'),
    );
    expect(formulaRows).toHaveLength(1);
    const finalOriginal = Number(formulaRows[0]!.type === 'number' ? formulaRows[0]!.number : NaN);
    expect(native.parameters?.filter(({ type }) => type === 'id')).toHaveLength(2);

    const fluidBound = bindSourceCompilationCircuit(compilation, [
      { parameter: secondRecipe, value: signal('item', 'concrete') },
    ]);
    expect(configurations(fluidBound).map(({ sections }) => sections[0]!.filters)).toEqual([
      [
        { signal: signal('virtual', 'signal-A'), value: finalOriginal },
        { signal: signal('virtual', 'signal-B'), value: finalOriginal },
      ],
      [{ signal: signal('virtual', 'signal-C'), value: finalOriginal }],
    ]);
    expect(finalOriginal).not.toBe(103);
    const unresolvedBound = bindSourceCompilationCircuit(compilation, [
      { parameter: secondRecipe, value: signal('item', 'copper-plate') },
    ]);
    expect(configurations(unresolvedBound).map(({ sections }) => sections[0]!.filters)).toEqual([
      [
        { signal: signal('virtual', 'signal-A'), value: finalOriginal },
        { signal: signal('virtual', 'signal-B'), value: finalOriginal },
      ],
      [{ signal: signal('virtual', 'signal-C'), value: finalOriginal }],
    ]);
    expect(
      configurations(
        bindSourceCompilationCircuit(compilation, [
          { parameter: firstRecipe, value: signal('item', 'engine-unit') },
          { parameter: secondRecipe, value: signal('item', 'engine-unit') },
        ]),
      ).map(({ sections }) => sections[0]!.filters.map(({ value }) => value)),
    ).toEqual([[5, 5], [5]]);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('omits an absent selected row before resolving a shared amount expression used by a survivor', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-expression-selection-first.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const A = Signal('virtual', 'signal-A');
const output = new Network();
const count = recipe.ingredient(2).amount * 2 + 3;
output += CC(count * recipe.ingredient(3).signal, count * A);`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const defaults = configurationOf(bindSourceCompilationCircuit(compilation));
    expect(defaults.sections[0]!.filters).toEqual([
      { signal: signal('virtual', 'signal-A'), value: 7 },
    ]);
    const fluid = configurationOf(
      bindSourceCompilationCircuit(compilation, [
        {
          parameter: listSourceCompilationParameters(compilation)[0]!.parameter,
          value: signal('item', 'concrete'),
        },
      ]),
    );
    expect(fluid.sections[0]!.filters).toHaveLength(1);
    expect(fluid.sections[0]!.filters[0]!.value).not.toBe(203);
  });

  test('does not replace a fluid ingredient amount with its raw prototype quantity', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-fallback.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(2).amount
}] }] });`,
      },
      sourceHost(prototypes),
    );
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'concrete') },
    ]);
    const count = configurationOf(bound).sections[0]!.filters[0]!.value;
    expect(count).not.toBe(100);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Recipe ingredient amount fallback export',
      maxDeciderConditionRows: 1024,
    });
    const nativeParameters = native.parameters ?? [];
    const originalFor = (formula: string): number => {
      const row = nativeParameters.find(
        (parameter) => parameter.type === 'number' && parameter.formula === formula,
      );
      if (row?.type !== 'number') throw new Error(`Missing native original for ${formula}.`);
      return Number(row.number);
    };
    expect(count).toBe(originalFor('p0_i3'));
  });

  test('uses the same native original when a selected recipe has no ingredient at the index', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-absent-amount-fallback.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(3).amount
}] }] });`,
      },
      sourceHost(prototypes),
    );
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'engine-unit') },
    ]);
    const count = configurationOf(bound).sections[0]!.filters[0]!.value;
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Recipe ingredient absent amount fallback export',
      maxDeciderConditionRows: 1024,
    });
    const original = (native.parameters ?? []).find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i4',
    );
    expect(original?.type).toBe('number');
    if (original?.type !== 'number') throw new Error('Missing absent amount native original.');
    expect(count).toBe(Number(original.number));
  });

  test('keeps an amount-only formula unresolved for a valid prototype without a recipe', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    expect(prototypes.getFluid('steam')).toBeDefined();
    expect(prototypes.getRecipe('steam')).toBeUndefined();
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-unresolved-amount.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount
}] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('fluid', 'steam') },
    ]);
    const count = configurationOf(bound).sections[0]!.filters[0]!.value;
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Unresolved recipe ingredient amount native export',
      maxDeciderConditionRows: 1024,
    });
    const nativeParameters = native.parameters ?? [];
    const original = nativeParameters.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i1',
    );
    expect(original?.type).toBe('number');
    if (original?.type !== 'number') throw new Error('Missing unresolved amount native original.');
    expect(count).toBe(Number(original.number));
    expect(nativeParameters.filter((parameter) => parameter.type === 'id')).toEqual([
      expect.objectContaining({ type: 'id', id: 'parameter-0', name: 'Recipe' }),
    ]);

    const providerHost = sourceHost(prototypes);
    const hostWithoutProvider = {
      trustedEntityReplayContext: providerHost.trustedEntityReplayContext,
      entityPrototypeResolver: providerHost.entityPrototypeResolver,
    };
    const unavailable = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-no-provider.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount
}] }] });`,
      },
      hostWithoutProvider,
    );
    expect(unavailable.pipelineDiagnostics).toEqual([]);
    expect(
      exportSourceCompilationNativeBlueprint(unavailable, {
        label: 'Provider-independent native amount formula',
        maxDeciderConditionRows: 1024,
      }).parameters,
    ).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p0_i1', dependent: true }),
    );
    const unavailableRecipe = listSourceCompilationParameters(unavailable)[0]!.parameter;
    expect(() =>
      bindSourceCompilationCircuit(unavailable, [
        { parameter: unavailableRecipe, value: signal('fluid', 'steam') },
      ]),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        message: expect.stringContaining('PrototypeProvider with recipe data is required'),
      }),
    );
  });

  test.each([
    {
      name: 'default-free',
      declaration: "Param.signal('Recipe')",
      defaultFree: true,
    },
    {
      name: 'source-defaulted',
      declaration: "Param.signal('Recipe', Signal('virtual', 'signal-A'))",
      defaultFree: false,
    },
  ])(
    'retains and resets the amount original for a valid virtual root without a recipe ($name)',
    async ({ name, declaration, defaultFree }) => {
      const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
      let sourceExecutions = 0;
      const compilation = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-virtual-root-${name}.factorio.ts`,
          text: `const recipe = ${declaration};
const output = new Network();
output += Constant({sections:[{filters:[{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(1).amount
}]}]});`,
        },
        sourceHost(prototypes),
        [],
        (event) => {
          if (event === 'execute') sourceExecutions += 1;
        },
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const exported = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Unresolved virtual root quantity',
        maxDeciderConditionRows: 1024,
      });
      const original = exported.parameters?.find(
        (row) => row.type === 'number' && row.formula === 'p0_i2' && row.dependent === true,
      );
      if (original?.type !== 'number') throw new Error('Expected the native quantity original.');
      expect(listSourceCompilationParameters(compilation)).toHaveLength(1);
      const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
      const virtualBinding = defaultFree
        ? [{ parameter, value: signal('virtual', 'signal-A') }]
        : [];
      const originalValue = Number(original.number);
      const first = bindSourceCompilationCircuit(compilation, virtualBinding);
      expect(configurationOf(first).sections[0]!.filters[0]!.value).toBe(originalValue);
      const changed = bindSourceCompilationCircuit(compilation, [
        { parameter, value: signal('item', 'concrete') },
      ]);
      expect(configurationOf(changed).sections[0]!.filters[0]!.value).toBe(5);
      const reset = bindSourceCompilationCircuit(compilation, virtualBinding);
      expect(configurationOf(reset).sections[0]!.filters[0]!.value).toBe(originalValue);
      expect(configurationOf(bindSourceCompilationCircuit(compilation, virtualBinding))).toEqual(
        configurationOf(reset),
      );
      expect(
        exportSourceCompilationNativeBlueprint(compilation, {
          label: 'Unresolved virtual root quantity',
          maxDeciderConditionRows: 1024,
        }).parameters,
      ).toEqual(exported.parameters);
      expect(sourceExecutions).toBe(1);
    },
  );

  test('does not treat unknown virtual names or unavailable virtual data as valid amount roots', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const source = {
      path: 'recipe-ingredient-amount-invalid-virtual-root.factorio.ts',
      text: `const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({sections:[{filters:[{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount
}]}]});`,
    };
    const compilation = compileSourceProgram(source, sourceHost(prototypes));
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    expect(() =>
      bindSourceCompilationCircuit(compilation, [
        { parameter, value: signal('virtual', 'not-a-prototype') },
      ]),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        message: expect.stringContaining('no recipe has the exact selected Signal name'),
      }),
    );

    const sourceDatabase = builtinPrototypeDatabase as PrototypeDatabaseV1;
    const { prototypes: providerWithoutVirtualSignals } = await loadPrototypeDatabase({
      ...sourceDatabase,
      capabilities: { ...sourceDatabase.capabilities, virtualSignals: false },
    });
    const unavailable = compileSourceProgram(source, sourceHost(providerWithoutVirtualSignals));
    expect(unavailable.pipelineDiagnostics).toEqual([]);
    const unavailableParameter = listSourceCompilationParameters(unavailable)[0]!.parameter;
    expect(() =>
      bindSourceCompilationCircuit(unavailable, [
        { parameter: unavailableParameter, value: signal('virtual', 'signal-A') },
      ]),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        message: expect.stringContaining('virtual Signal data'),
      }),
    );
  });

  test.each([
    { name: 'default-free', declaration: "Param.signal('Recipe')" },
    {
      name: 'source-defaulted',
      declaration: "Param.signal('Recipe', Signal('item', 'engine-unit'))",
    },
  ])(
    'checks Entity numeric coverage for amount originals with a $name root',
    async ({ name, declaration }) => {
      const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
      const compilation = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-unaccounted-entity-${name}.factorio.ts`,
          text: `const recipe = ${declaration};
const output = new Network();
output += Constant({sections:[{filters:[{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount
}]}]});
const generic = Entity('constant-combinator');`,
        },
        sourceHost(prototypes),
      );
      expect(compilation.pipelineDiagnostics).toContainEqual(
        expect.objectContaining({
          code: 'CP1002',
          message: expect.stringContaining(
            'automatic numeric allocation requires exactly one supported linked producer',
          ),
        }),
      );
      const shorthand = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-weighted-unaccounted-entity-${name}.factorio.ts`,
          text: `const recipe = ${declaration};
const output = new Network();
output += CC(recipe.ingredient(0).amount * Signal('virtual', 'signal-A'));
const generic = Entity('constant-combinator');`,
        },
        sourceHost(prototypes),
      );
      expect(shorthand.pipelineDiagnostics).toContainEqual(
        expect.objectContaining({
          code: 'CP1002',
          message: expect.stringContaining(
            'automatic numeric allocation requires exactly one supported linked producer',
          ),
        }),
      );
    },
  );

  test.each([
    {
      name: 'default-free',
      declaration: "Param.signal('Recipe')",
      defaultFree: true,
    },
    {
      name: 'source-defaulted',
      declaration: "Param.signal('Recipe', Signal('item', 'engine-unit'))",
      defaultFree: false,
    },
  ])(
    'allows amount originals with complete supported Entity coverage ($name)',
    async ({ name, declaration, defaultFree }) => {
      const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
      const compilation = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-supported-entity-${name}.factorio.ts`,
          text: `const recipe = ${declaration};
const output = new Network();
output += Constant({sections:[{filters:[{
  signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount
}]}]});`,
        },
        sourceHost(prototypes),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
      const bindings = defaultFree ? [{ parameter, value: signal('item', 'engine-unit') }] : [];
      const bound = bindSourceCompilationCircuit(compilation, bindings);
      expect(configurationOf(bound).sections[0]!.filters[0]!.value).toBe(1);
      const exported = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Supported Entity quantity original',
        maxDeciderConditionRows: 1024,
      });
      expect(exported.parameters).toContainEqual(
        expect.objectContaining({ type: 'number', formula: 'p0_i1', dependent: true }),
      );
      expect(exported.parameters?.filter((row) => row.type === 'id')).toHaveLength(1);
    },
  );

  test('deduplicates amount aliases across roots and reserves ordinary and automatic numeric values', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-allocation.factorio.ts',
        text: `const first = Param.signal('First recipe', Signal('item', 'concrete'));
const second = Param.signal('Second recipe', Signal('item', 'sulfuric-acid'));
const automatic = Param.number('Automatic count', undefined, { variable: 'automatic' });
const expression = automatic + 1;
const firstAmount = first.ingredient(2).amount;
const firstAlias = firstAmount;
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('item', 'parameter-0'), value: 1 },
  { signal: Signal('virtual', 'signal-A'), value: firstAmount },
  { signal: Signal('virtual', 'signal-B'), value: firstAlias },
  { signal: Signal('virtual', 'signal-C'), value: second.ingredient(2).amount },
  { signal: Signal('virtual', 'signal-D'), value: automatic },
  { signal: Signal('virtual', 'signal-G'), value: expression },
  { signal: Signal('virtual', 'signal-E'), value: 2 },
  { signal: Signal('virtual', 'signal-F'), value: 3 }
] }] });`,
      },
      sourceHost(prototypes),
      [],
      (event) => {
        if (event === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(sourceExecutions).toBe(1);
    expect(compilation.resolvedCircuit?.ir.producers).toHaveLength(1);
    expect(listSourceCompilationParameters(compilation).map(({ label }) => label)).toEqual([
      'First recipe',
      'Second recipe',
      'Automatic count',
    ]);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Recipe ingredient amount collision export',
      maxDeciderConditionRows: 1024,
    });
    const amountRows =
      native.parameters?.filter(
        (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
          parameter.type === 'number' &&
          parameter.dependent === true &&
          parameter.formula?.startsWith('p') === true,
      ) ?? [];
    expect(amountRows).toHaveLength(2);
    expect(amountRows.map(({ formula }) => formula)).toEqual(['p1_i3', 'p2_i3']);
    expect(amountRows.map(({ number }) => Number(number))).not.toContain(1);
    expect(amountRows.map(({ number }) => Number(number))).not.toContain(2);
    expect(amountRows.map(({ number }) => Number(number))).not.toContain(3);
    const automaticValue = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Automatic count',
    )?.defaultValue;
    expect(amountRows.map(({ number }) => Number(number))).not.toContain(automaticValue);
    expect(amountRows.map(({ number }) => Number(number))).not.toContain(
      Number(automaticValue) + 1,
    );

    const firstBound = configurationOf(bindSourceCompilationCircuit(compilation)).sections[0]!
      .filters;
    const repeatedBound = configurationOf(bindSourceCompilationCircuit(compilation)).sections[0]!
      .filters;
    expect(firstBound).toEqual(repeatedBound);
    const repeatedNative = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Recipe ingredient amount collision export',
      maxDeciderConditionRows: 1024,
    });
    expect(repeatedNative.parameters).toEqual(native.parameters);
  });

  test('accepts weighted ingredient Signals in both orders through CC and Section collections', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const shorthandText = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const itemSignal = recipe.ingredient(0).signal;
const secondItemSignal = recipe.ingredient(1).signal;
const absentSignal = recipe.ingredient(2).signal;
const first = 2 * itemSignal;
const firstAlias = first;
const second = secondItemSignal * 3;
const absent = 4 * absentSignal;
const rows = [firstAlias, [second], absent];
const sectionRows = [second, [firstAlias], absent];
const output = new Network();
output += CC(rows);
output += CC(1.5 * Section({ active: false, group: 'fallback' }, sectionRows));`;
    const exactText = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const itemSignal = recipe.ingredient(0).signal;
const secondItemSignal = recipe.ingredient(1).signal;
const absentSignal = recipe.ingredient(2).signal;
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: itemSignal, value: 2 },
  { signal: secondItemSignal, value: 3 },
  { signal: absentSignal, value: 4 }
] }] });
output += Constant({ sections: [{ active: false, group: 'fallback', multiplier: 1.5, filters: [
  { signal: secondItemSignal, value: 3 },
  { signal: itemSignal, value: 2 },
  { signal: absentSignal, value: 4 }
] }] });`;
    const shorthand = compileSourceProgram(
      { path: 'recipe-ingredient-weighted-signal.factorio.ts', text: shorthandText },
      host,
    );
    const exact = compileSourceProgram(
      { path: 'recipe-ingredient-weighted-exact.factorio.ts', text: exactText },
      host,
    );
    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    const shorthandDefaults = bindSourceCompilationCircuit(shorthand);
    const exactDefaults = bindSourceCompilationCircuit(exact);
    expect(listSourceCompilationParameters(shorthand).map(({ label }) => label)).toEqual([
      'Recipe',
    ]);
    const configurations = (value: ReturnType<typeof bindSourceCompilationCircuit>) =>
      value.plan.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.configuration !== undefined
          ? [producer.configuration]
          : [],
      );
    expect(configurations(shorthandDefaults)).toEqual(configurations(exactDefaults));
    expect(configurations(shorthandDefaults).map(({ sections }) => sections[0])).toEqual([
      {
        active: true,
        multiplier: 1,
        filters: [
          { signal: signal('item', 'copper-plate'), value: 2 },
          { signal: signal('item', 'iron-plate'), value: 3 },
        ],
      },
      {
        active: false,
        group: 'fallback',
        multiplier: 1.5,
        filters: [
          { signal: signal('item', 'iron-plate'), value: 3 },
          { signal: signal('item', 'copper-plate'), value: 2 },
        ],
      },
    ]);
    const nativeOptions = {
      label: 'Weighted ingredient Signal parity',
      maxDeciderConditionRows: 1024,
    };
    const shorthandNative = exportSourceCompilationNativeBlueprint(shorthand, nativeOptions);
    const exactNative = exportSourceCompilationNativeBlueprint(exact, nativeOptions);
    expect(shorthandNative.parameters).toEqual(exactNative.parameters);
    expect(shorthandNative.entities.map(({ native }) => native)).toEqual(
      exactNative.entities.map(({ native }) => native),
    );
    expect(shorthandNative.wires.map(({ source: _source, ...wire }) => wire)).toEqual(
      exactNative.wires.map(({ source: _source, ...wire }) => wire),
    );
    const shorthandArtifact = sourceCompilationArtifact(shorthand);
    expect(exportSourceCompilationNativeBlueprint(shorthand, nativeOptions)).toEqual(
      shorthandNative,
    );
    expect(sourceCompilationArtifact(shorthand)).toEqual(shorthandArtifact);

    const recipe = listSourceCompilationParameters(shorthand)[0]!.parameter;
    const fluidOnly = bindSourceCompilationCircuit(shorthand, [
      { parameter: recipe, value: signal('item', 'water-cycle') },
    ]);
    const fluidOnlyExact = bindSourceCompilationCircuit(exact, [
      {
        parameter: listSourceCompilationParameters(exact)[0]!.parameter,
        value: signal('item', 'water-cycle'),
      },
    ]);
    expect(configurations(fluidOnly)).toEqual(configurations(fluidOnlyExact));
    expect(configurations(fluidOnly).map(({ sections }) => sections[0]!.filters)).toEqual([
      [{ signal: signal('fluid', 'water'), value: 2 }],
      [{ signal: signal('fluid', 'water'), value: 2 }],
    ]);
    expect(() =>
      bindSourceCompilationCircuit(shorthand, [
        { parameter: recipe, value: signal('item', 'missing-recipe') },
      ]),
    ).toThrowError(expect.objectContaining({ code: 'CP1002' }));
  });

  test.each([
    {
      name: 'default-free',
      declaration: "Param.signal('Recipe')",
      defaultFree: true,
    },
    {
      name: 'source-defaulted',
      declaration: "Param.signal('Recipe', Signal('item', 'modded-gear-wheel'))",
      defaultFree: false,
    },
  ])(
    'matches exact Constant rows for amount-weighted Signal shorthand ($name)',
    async ({ name, declaration, defaultFree }) => {
      const { prototypes } = await recipeProvider();
      const host = sourceHost(prototypes);
      const makeSource = (weighted: boolean) => {
        const recipeDeclaration = `const recipe = ${declaration};`;
        const common = `${recipeDeclaration}
const selectedSignal = Param.signal('Selected signal', Signal('item', 'iron-gear-wheel'));
const amount = recipe.ingredient(0).amount;
const amountAlias = amount;
const secondAmount = recipe.ingredient(1).amount;
const derivedSignal = recipe.ingredient(0).signal;
const output = new Network();`;
        return weighted
          ? `${common}
const direct = amount * Signal('virtual', 'signal-A');
const directAlias = direct;
const reversed = Signal('item', 'iron-plate') * secondAmount;
const parameterized = amountAlias * selectedSignal;
const derived = amount * derivedSignal;
const sharedExactIdentity = amount * Signal('fluid', 'water');
output += CC({ direct: directAlias, nested: [reversed, { parameterized, derived, sharedExactIdentity }] });`
          : `${common}
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('item', 'iron-plate'), value: secondAmount },
  { signal: selectedSignal, value: amountAlias },
  { signal: derivedSignal, value: amount },
  { signal: Signal('fluid', 'water'), value: amount }
] }] });`;
      };
      const executions = { shorthand: 0, exact: 0 };
      const shorthand = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-weighted-${name}.factorio.ts`,
          text: makeSource(true),
        },
        host,
        [],
        (event) => {
          if (event === 'execute') executions.shorthand += 1;
        },
      );
      const exact = compileSourceProgram(
        {
          path: `recipe-ingredient-amount-exact-${name}.factorio.ts`,
          text: makeSource(false),
        },
        host,
        [],
        (event) => {
          if (event === 'execute') executions.exact += 1;
        },
      );

      expect(shorthand.pipelineDiagnostics).toEqual([]);
      expect(exact.pipelineDiagnostics).toEqual([]);
      expect(executions).toEqual({ shorthand: 1, exact: 1 });
      expect(listSourceCompilationParameters(shorthand).map(({ label }) => label)).toEqual([
        'Recipe',
        'Selected signal',
      ]);
      const shorthandArtifact = sourceCompilationArtifact(shorthand);
      const nativeOptions = {
        label: 'Amount-weighted Signal parity',
        maxDeciderConditionRows: 1024,
      };
      const shorthandNative = exportSourceCompilationNativeBlueprint(shorthand, nativeOptions);
      const exactNative = exportSourceCompilationNativeBlueprint(exact, nativeOptions);
      expect(shorthandNative.parameters).toEqual(exactNative.parameters);
      expect(
        shorthandNative.parameters
          ?.filter(
            (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
              parameter.type === 'number' &&
              parameter.dependent === true &&
              parameter.formula?.startsWith('p0_i') === true,
          )
          .map(({ formula }) => formula),
      ).toEqual(['p0_i1', 'p0_i2']);
      expect(shorthandNative.entities.map(({ native }) => native)).toEqual(
        exactNative.entities.map(({ native }) => native),
      );

      const recipe = listSourceCompilationParameters(shorthand)[0]!.parameter;
      const exactRecipe = listSourceCompilationParameters(exact)[0]!.parameter;
      for (const selectedRecipe of [
        signal('item', 'modded-gear-wheel'),
        signal('item', 'water-cycle'),
      ]) {
        const usesSourceDefault =
          !defaultFree &&
          selectedRecipe.type === 'item' &&
          selectedRecipe.name === 'modded-gear-wheel';
        const shorthandBindings =
          defaultFree || !usesSourceDefault ? [{ parameter: recipe, value: selectedRecipe }] : [];
        const exactBindings =
          defaultFree || !usesSourceDefault
            ? [{ parameter: exactRecipe, value: selectedRecipe }]
            : [];
        const shorthandBound = bindSourceCompilationCircuit(shorthand, shorthandBindings);
        const exactBound = bindSourceCompilationCircuit(exact, exactBindings);
        const configurations = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
          bound.plan.producers.flatMap((producer) =>
            producer.kind === 'constant' && producer.configuration !== undefined
              ? [producer.configuration]
              : [],
          );
        expect(
          shorthandBound.plan.producers.filter(({ kind }) => kind === 'constant'),
        ).toHaveLength(1);
        expect(configurations(shorthandBound)).toHaveLength(1);
        expect(configurations(shorthandBound)).toEqual(configurations(exactBound));
        expect(configurations(shorthandBound)[0]!.sections[0]!.filters).toHaveLength(5);
      }
      expect(sourceCompilationArtifact(shorthand)).toEqual(shorthandArtifact);
      expect(exportSourceCompilationNativeBlueprint(shorthand, nativeOptions)).toEqual(
        shorthandNative,
      );
    },
  );

  test('matches exact Constant rows when an amount-weighted ingredient selection is absent', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const declaration = "const recipe = Param.signal('Recipe', Signal('item', 'water-cycle'));";
    const shorthand = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-weighted-absent-selection.factorio.ts',
        text: `${declaration}
const output = new Network();
output += CC(recipe.ingredient(0).amount * recipe.ingredient(99).signal);`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-exact-absent-selection.factorio.ts',
        text: `${declaration}
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: recipe.ingredient(99).signal, value: recipe.ingredient(0).amount
}] }] });`,
      },
      host,
    );

    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(configurationOf(bindSourceCompilationCircuit(shorthand)).sections[0]!.filters).toEqual(
      [],
    );
    expect(configurationOf(bindSourceCompilationCircuit(shorthand))).toEqual(
      configurationOf(bindSourceCompilationCircuit(exact)),
    );
  });

  test('normalizes amount-weighted rows through aliased Sections and nested object collections', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const shorthand = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-weighted-section.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const output = new Network();
const direct = recipe.ingredient(0).amount * Signal('virtual', 'signal-A');
const directAlias = direct;
const reversed = Signal('item', 'iron-plate') * recipe.ingredient(1).amount;
const rows = { direct: directAlias, nested: [reversed] };
const section = Section({ active: false, group: 'fallback' }, rows);
const sectionAlias = section;
output += CC(1.5 * sectionAlias);`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-exact-section.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ active: false, group: 'fallback', multiplier: 1.5, filters: [
  { signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount },
  { signal: Signal('item', 'iron-plate'), value: recipe.ingredient(1).amount }
] }] });`,
      },
      host,
    );

    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    const nativeOptions = {
      label: 'Amount-weighted Section parity',
      maxDeciderConditionRows: 1024,
    };
    const shorthandNative = exportSourceCompilationNativeBlueprint(shorthand, nativeOptions);
    const exactNative = exportSourceCompilationNativeBlueprint(exact, nativeOptions);
    expect(shorthandNative.parameters).toEqual(exactNative.parameters);
    expect(shorthandNative.entities.map(({ native }) => native)).toEqual(
      exactNative.entities.map(({ native }) => native),
    );
    const recipe = listSourceCompilationParameters(shorthand)[0]!.parameter;
    const exactRecipe = listSourceCompilationParameters(exact)[0]!.parameter;
    for (const value of [signal('item', 'modded-gear-wheel'), signal('item', 'water-cycle')]) {
      const shorthandBound = bindSourceCompilationCircuit(shorthand, [
        { parameter: recipe, value },
      ]);
      const exactBound = bindSourceCompilationCircuit(exact, [{ parameter: exactRecipe, value }]);
      expect(shorthandBound.plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(
        1,
      );
      expect(configurationOf(shorthandBound)).toEqual(configurationOf(exactBound));
      expect(configurationOf(shorthandBound).sections[0]!.filters).toHaveLength(2);
    }
  });

  test('matches exact Constant templates for owning numeric counts and expressions', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const declarations = `const recipe = Param.signal('Recipe');
const count = Param.number('Count', 2, { variable: 'count' });
const increased = count + 1;
const output = new Network();`;
    const shorthandText = `${declarations}
const first = count * recipe.ingredient(0).signal;
const firstAlias = first;
const second = recipe.ingredient(1).signal * count;
const directRows = [firstAlias, [second]];
const raised = increased * recipe.ingredient(0).signal;
const raisedOther = recipe.ingredient(1).signal * increased;
const expressionRows = [raised, [raisedOther]];
const sparse = increased * recipe.ingredient(2).signal;
output += CC(directRows);
output += CC(1.5 * Section({ active: false, group: 'symbolic' }, expressionRows));
output += CC(sparse);`;
    const exactText = `${declarations}
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(0).signal, value: count },
  { signal: recipe.ingredient(1).signal, value: count }
] }] });
output += Constant({ sections: [{ active: false, group: 'symbolic', multiplier: 1.5, filters: [
  { signal: recipe.ingredient(0).signal, value: increased },
  { signal: recipe.ingredient(1).signal, value: increased }
] }] });`;
    const exactWithSparse = `${exactText}
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(2).signal, value: increased }
] }] });`;
    const shorthand = compileSourceProgram(
      { path: 'recipe-ingredient-symbolic-counts.factorio.ts', text: shorthandText },
      host,
    );
    const exact = compileSourceProgram(
      { path: 'recipe-ingredient-symbolic-exact.factorio.ts', text: exactWithSparse },
      host,
    );

    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(listSourceCompilationParameters(shorthand).map(({ label }) => label)).toEqual([
      'Recipe',
      'Count',
    ]);
    const artifact = sourceCompilationArtifact(shorthand);
    const configurations = (value: ReturnType<typeof bindSourceCompilationCircuit>) =>
      value.plan.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.configuration !== undefined
          ? [producer.configuration]
          : [],
      );
    const declarationsByLabel = (compilation: typeof shorthand) =>
      new Map(listSourceCompilationParameters(compilation).map((entry) => [entry.label, entry]));
    const shorthandParameters = declarationsByLabel(shorthand);
    const exactParameters = declarationsByLabel(exact);
    const recipeDefaultBinding = (parameters: ReturnType<typeof declarationsByLabel>) => [
      {
        parameter: parameters.get('Recipe')!.parameter,
        value: signal('item', 'modded-gear-wheel'),
      },
    ];
    const shorthandDefaults = bindSourceCompilationCircuit(
      shorthand,
      recipeDefaultBinding(shorthandParameters),
    );
    const exactDefaults = bindSourceCompilationCircuit(
      exact,
      recipeDefaultBinding(exactParameters),
    );
    expect(configurations(shorthandDefaults)).toEqual(configurations(exactDefaults));
    expect(configurations(shorthandDefaults).map(({ sections }) => sections[0]!.filters)).toEqual([
      [
        { signal: signal('item', 'copper-plate'), value: 2 },
        { signal: signal('item', 'iron-plate'), value: 2 },
      ],
      [
        { signal: signal('item', 'copper-plate'), value: 3 },
        { signal: signal('item', 'iron-plate'), value: 3 },
      ],
      [],
    ]);

    const bindings = (parameters: ReturnType<typeof declarationsByLabel>) => [
      {
        parameter: parameters.get('Recipe')!.parameter,
        value: signal('item', 'water-cycle'),
      },
      { parameter: parameters.get('Count')!.parameter, value: 4 },
    ];
    const shorthandBound = bindSourceCompilationCircuit(shorthand, bindings(shorthandParameters));
    const exactBound = bindSourceCompilationCircuit(exact, bindings(exactParameters));
    expect(configurations(shorthandBound)).toEqual(configurations(exactBound));
    expect(configurations(shorthandBound).map(({ sections }) => sections[0]!.filters)).toEqual([
      [{ signal: signal('fluid', 'water'), value: 4 }],
      [{ signal: signal('fluid', 'water'), value: 5 }],
      [],
    ]);

    const nativeOptions = {
      label: 'Symbolic ingredient count parity',
      maxDeciderConditionRows: 1024,
    };
    const shorthandNative = exportSourceCompilationNativeBlueprint(shorthand, nativeOptions);
    const exactNative = exportSourceCompilationNativeBlueprint(exact, nativeOptions);
    expect(shorthandNative.parameters).toEqual(exactNative.parameters);
    const nativeParameters = shorthandNative.parameters ?? [];
    expect(nativeParameters).toContainEqual({
      type: 'number',
      number: '2',
      name: 'Count',
      variable: 'count',
    });
    expect(nativeParameters).toContainEqual({
      type: 'number',
      number: '3',
      formula: '(count + 1)',
      dependent: true,
    });
    expect(
      nativeParameters.filter((parameter) => parameter.type === 'number' && 'formula' in parameter),
    ).toHaveLength(1);
    const ingredientParameters = nativeParameters.filter(
      (parameter) => parameter.type === 'id' && parameter['ingredient-of'] !== undefined,
    );
    expect(ingredientParameters).toHaveLength(3);
    expect(
      nativeParameters.flatMap((parameter) =>
        parameter.type === 'id' && parameter['ingredient-of'] !== undefined ? [parameter.id] : [],
      ),
    ).toEqual(['parameter-1', 'parameter-2', 'parameter-3']);
    expect(
      ingredientParameters.every(
        (parameter) =>
          parameter.type === 'id' && parameter['quality-condition']?.quality === 'normal',
      ),
    ).toBe(true);
    expect(shorthandNative.entities.map(({ native }) => native)).toEqual(
      exactNative.entities.map(({ native }) => native),
    );
    expect(shorthandNative.wires.map(({ source: _source, ...wire }) => wire)).toEqual(
      exactNative.wires.map(({ source: _source, ...wire }) => wire),
    );
    expect(sourceCompilationArtifact(shorthand)).toEqual(artifact);
    expect(exportSourceCompilationNativeBlueprint(shorthand, nativeOptions)).toEqual(
      shorthandNative,
    );
    expect(sourceCompilationArtifact(shorthand)).toEqual(artifact);
  });

  test('binds automatic typed counts for weighted ingredient rows in CC and Section', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const compile = (countDefault: string, path: string, onExecute?: () => void) =>
      compileSourceProgram(
        {
          path,
          text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const count = Param.number('Count', ${countDefault}, { variable: 'count' });
const output = new Network();
const weighted = (count + 1) * recipe.ingredient(0).signal;
output += CC(weighted);
output += CC(Section({ active: false, group: 'automatic' }, weighted));`,
        },
        host,
        [],
        (stage) => {
          if (stage === 'execute') onExecute?.();
        },
      );
    let sourceExecutions = 0;
    const automatic = compile(
      'undefined',
      'automatic-weighted-ingredient-expression.factorio.ts',
      () => {
        sourceExecutions += 1;
      },
    );
    expect(automatic.pipelineDiagnostics).toEqual([]);
    const automaticCount = listSourceCompilationParameters(automatic).find(
      ({ label }) => label === 'Count',
    )!;
    expect(automaticCount.defaultValue).toBe(2);
    const explicit = compile(
      String(automaticCount.defaultValue),
      'explicit-weighted-ingredient-expression.factorio.ts',
    );
    expect(explicit.pipelineDiagnostics).toEqual([]);

    const automaticArtifact = structuredClone(sourceCompilationArtifact(automatic));
    const automaticDefaults = bindSourceCompilationCircuit(automatic);
    const automaticOverride = bindSourceCompilationCircuit(automatic, [
      { parameter: automaticCount.parameter, value: 9 },
    ]);
    const automaticReset = bindSourceCompilationCircuit(automatic, []);
    const explicitDefaults = bindSourceCompilationCircuit(explicit);
    const explicitCount = listSourceCompilationParameters(explicit).find(
      ({ label }) => label === 'Count',
    )!;
    const explicitOverride = bindSourceCompilationCircuit(explicit, [
      { parameter: explicitCount.parameter, value: 9 },
    ]);
    const configurations = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
      bound.plan.producers.flatMap((producer) =>
        producer.kind === 'constant' && producer.configuration !== undefined
          ? [producer.configuration]
          : [],
      );
    const automaticDefaultConfigurations = configurations(automaticDefaults);
    expect(automaticDefaultConfigurations).toEqual(configurations(explicitDefaults));
    expect(automaticDefaultConfigurations.map(({ sections }) => sections[0]!.filters)).toEqual([
      [{ signal: signal('item', 'copper-plate'), value: 3 }],
      [{ signal: signal('item', 'copper-plate'), value: 3 }],
    ]);
    expect(configurations(automaticOverride)).toEqual(configurations(explicitOverride));
    expect(configurations(automaticOverride).map(({ sections }) => sections[0]!.filters)).toEqual([
      [{ signal: signal('item', 'copper-plate'), value: 10 }],
      [{ signal: signal('item', 'copper-plate'), value: 10 }],
    ]);
    expect(configurations(automaticReset)).toEqual(automaticDefaultConfigurations);
    expect(sourceCompilationArtifact(automatic)).toEqual(automaticArtifact);
    expect(sourceExecutions).toBe(1);
  });

  test('omits an absent symbolic ingredient row before requiring its count binding', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const declarations = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const count = Param.number('Required Count');
const output = new Network();`;
    const shorthand = compileSourceProgram(
      {
        path: 'recipe-ingredient-absent-symbolic-count.factorio.ts',
        text: `${declarations}
output += CC(count * recipe.ingredient(99).signal, [Signal('virtual', 'signal-A'), 7]);`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-absent-symbolic-exact.factorio.ts',
        text: `${declarations}
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(99).signal, value: count },
  { signal: Signal('virtual', 'signal-A'), value: 7 }
] }] });`,
      },
      host,
    );

    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(configurationOf(bindSourceCompilationCircuit(shorthand)).sections[0]!.filters).toEqual([
      { signal: signal('virtual', 'signal-A'), value: 7 },
    ]);
    expect(configurationOf(bindSourceCompilationCircuit(shorthand))).toEqual(
      configurationOf(bindSourceCompilationCircuit(exact)),
    );
  });

  test('keeps native expression variable requirements identical to exact Constant rows', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const declarations = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const count = Param.number('Count', 2);
const output = new Network();`;
    const shorthandText = `${declarations}
output += CC((count + 1) * recipe.ingredient(0).signal);`;
    const exactText = `${declarations}
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(0).signal, value: count + 1 }
] }] });`;
    const shorthand = compileSourceProgram(
      { path: 'recipe-ingredient-native-missing-variable.factorio.ts', text: shorthandText },
      host,
    );
    const exact = compileSourceProgram(
      { path: 'recipe-ingredient-native-missing-variable-exact.factorio.ts', text: exactText },
      host,
    );
    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);

    for (const [compilation, expectedText] of [
      [shorthand, shorthandText],
      [exact, exactText],
    ] as const) {
      try {
        exportSourceCompilationNativeBlueprint(compilation, {
          label: 'Missing numeric formula variable',
          maxDeciderConditionRows: 1024,
        });
        throw new Error('Expected native formula export to require a variable name.');
      } catch (error) {
        expect(error).toMatchObject({
          code: 'CP1002',
          path: '$.parameters[1].metadata.variable',
          span: { fileId: compilation.fileId },
        });
        expect(error).toHaveProperty('span.start');
        expect(expectedText).toContain("Param.number('Count', 2)");
      }
    }
  });

  test('uses the same signed-int32 count normalization as exact Constant rows', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const weighted = compileSourceProgram(
      {
        path: 'recipe-ingredient-int32-count.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const output = new Network();
output += CC(2147483648 * recipe.ingredient(0).signal);`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-int32-exact.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(0).signal, value: 2147483648 }
] }] });`,
      },
      host,
    );
    expect(weighted.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(configurationOf(bindSourceCompilationCircuit(weighted)).sections[0]!.filters).toEqual(
      configurationOf(bindSourceCompilationCircuit(exact)).sections[0]!.filters,
    );
    expect(configurationOf(bindSourceCompilationCircuit(weighted)).sections[0]!.filters).toEqual([
      { signal: signal('item', 'copper-plate'), value: -2147483648 },
    ]);
  });

  test.each([
    {
      label: 'wrong operator',
      body: 'const invalid = leaf + 2;',
      needle: 'leaf + 2',
      code: 'CP1001',
    },
    {
      label: 'incompatible Signal parameter count',
      body: `const wrong = Param.signal('Wrong', Signal('item', 'iron-gear-wheel'));
const invalid = leaf * wrong;`,
      needle: 'leaf * wrong',
      code: 'CP1001',
    },
    {
      label: 'runtime Network count operand',
      body: 'const network = new Network();\nconst invalid = leaf * network;',
      needle: 'leaf * network',
      code: 'CP1001',
    },
    {
      label: 'forged numeric expression count',
      body: `const forged = { kind: 'binary', operator: 'add', left: 1, right: 2 };
const invalid = leaf * forged;`,
      needle: 'leaf * forged',
      code: 'CP1001',
    },
    {
      label: 'amount arithmetic',
      body: "const invalid = recipe.ingredient(0).amount + Signal('virtual', 'signal-A');",
      needle: "recipe.ingredient(0).amount + Signal('virtual', 'signal-A')",
      code: 'CP1001',
    },
    {
      label: 'Network selection',
      body: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const invalid = recipe.ingredient(0).amount * input[A];`,
      needle: 'recipe.ingredient(0).amount * input[A]',
      code: 'CL2001',
    },
    {
      label: 'finished amount row chaining',
      body: `const amountRow = recipe.ingredient(0).amount * Signal('virtual', 'signal-A');
const invalid = amountRow * 2;`,
      needle: 'amountRow * 2',
      code: 'CP1001',
    },
    {
      label: 'amount row unary coercion',
      body: `const amountRow = recipe.ingredient(0).amount * Signal('virtual', 'signal-A');
const invalid = -amountRow;`,
      needle: '-amountRow',
      code: 'RT2027',
    },
    {
      label: 'unsafe count',
      body: 'const invalid = 9007199254740992 * leaf;',
      needle: '9007199254740992 * leaf',
      code: 'RT2027',
    },
    {
      label: 'JavaScript coercion',
      body: 'const invalid = String(weighted);',
      needle: '2 * leaf',
      code: 'RT2027',
    },
    {
      label: 'computed member inspection',
      body: "const key = 'value';\nconst invalid = weighted[key];",
      needle: 'weighted[key]',
      code: 'RT2027',
    },
    {
      label: 'named member inspection',
      body: 'const invalid = weighted.value;',
      needle: 'weighted.value',
      code: 'RT2027',
    },
    {
      label: 'unary negation',
      body: 'const invalid = -weighted;',
      needle: '-weighted',
      code: 'RT2027',
    },
    {
      label: 'return as a JavaScript primitive',
      body: `function primitive(): number {
  return Number(weighted);
}
const invalid = primitive();`,
      needle: '2 * leaf',
      code: 'RT2027',
    },
    {
      label: 'Arithmetic operand',
      body: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(1 * A);
output += Arithmetic({ left: weighted, operation: 'add', right: 1, output: A });`,
      needle: "Arithmetic({ left: weighted, operation: 'add', right: 1, output: A })",
      code: 'RT2027',
    },
    {
      label: 'Decider output',
      body: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(1 * A);
output += IF(input[A] > 0, weighted, 1 * A);`,
      needle: 'recipe.ingredient(0).signal',
      code: 'CP1001',
    },
  ])('rejects weighted ingredient Signal values outside Constant rows: $label', async (example) => {
    const { prototypes } = await recipeProvider();
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const text = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const leaf = recipe.ingredient(0).signal;
const weighted = 2 * leaf;
${example.body}`;
    const compilation = compileSourceProgram(
      { path: `recipe-ingredient-reject-${example.label.replace(/\W+/g, '-')}.factorio.ts`, text },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    const diagnostic = compilation.pipelineDiagnostics[0];
    const start = text.lastIndexOf(example.needle);
    expect(diagnostic).toMatchObject({
      code: example.code,
      span: {
        fileId: compilation.fileId,
        start,
        end: start + example.needle.length,
      },
    });
  });

  test('rejects native object spread before opaque weighted row state can be copied', async () => {
    const { prototypes } = await recipeProvider();
    const text = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const weighted = 2 * recipe.ingredient(0).signal;
const copied = { ...weighted };`;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-weighted-spread.factorio.ts', text },
      sourceHost(prototypes),
    );
    const creation = '2 * recipe.ingredient(0).signal';
    const start = text.indexOf(creation);

    expect(compilation.pipelineDiagnostics[0]).toMatchObject({
      code: 'RT2027',
      span: {
        fileId: compilation.fileId,
        start,
        end: start + creation.length,
      },
    });
  });

  test.each([
    ['foreign number handle', "const count = Param.number('Foreign', 2);"],
    ['foreign numeric expression', "const count = Param.number('Foreign', 2) + 1;"],
  ])('rejects a %s at the weighted multiplication span', async (_label, declaration) => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const key = '__comblang_foreign_weighted_count';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    try {
      const first = compileSourceProgram(
        {
          path: 'recipe-ingredient-foreign-count-source.factorio.ts',
          text: `${declaration}\nglobalThis.${key} = count;`,
        },
        host,
      );
      expect(first.pipelineDiagnostics).toEqual([]);
      const text = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const foreign = globalThis.${key};
const invalid = foreign * recipe.ingredient(0).signal;`;
      const compilation = compileSourceProgram(
        { path: 'recipe-ingredient-foreign-weighted-count.factorio.ts', text },
        host,
      );
      const multiplication = 'foreign * recipe.ingredient(0).signal';
      const start = text.indexOf(multiplication);

      expect(compilation.pipelineDiagnostics[0]).toMatchObject({
        code: 'CP1001',
        span: {
          fileId: compilation.fileId,
          start,
          end: start + multiplication.length,
        },
      });
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('rejects copied and cross-session ingredient leaves', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const copiedText = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const output = new Network();
const copied = { ...recipe.ingredient(0).signal };
output += CC(copied);`;
    const copied = compileSourceProgram(
      { path: 'recipe-ingredient-copied-leaf.factorio.ts', text: copiedText },
      host,
    );
    const copiedReference = 'recipe.ingredient(0).signal';
    const copiedReferenceStart = copiedText.indexOf(copiedReference);
    expect(copied.pipelineDiagnostics[0]).toMatchObject({
      code: 'CP1001',
      span: {
        fileId: copied.fileId,
        start: copiedReferenceStart,
        end: copiedReferenceStart + copiedReference.length,
      },
    });

    const key = '__comblang_foreign_recipe_ingredient_leaf';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    try {
      const firstText = `const recipe = Param.signal('First', Signal('item', 'modded-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: recipe.ingredient(0).signal, value: 1 }] }] });
globalThis.${key} = recipe.ingredient(0).signal;`;
      const first = compileSourceProgram(
        { path: 'recipe-ingredient-first-session.factorio.ts', text: firstText },
        host,
      );
      expect(first.pipelineDiagnostics).toEqual([]);
      const secondText = `const recipe = Param.signal('Second', Signal('item', 'modded-gear-wheel'));
const foreign = globalThis.${key};
const output = new Network();
output += CC(2 * foreign);`;
      const second = compileSourceProgram(
        { path: 'recipe-ingredient-second-session.factorio.ts', text: secondText },
        host,
      );
      const foreignUse = '2 * foreign';
      const foreignUseStart = secondText.indexOf(foreignUse);
      expect(second.pipelineDiagnostics[0]).toMatchObject({
        code: 'CP1001',
        span: {
          fileId: second.fileId,
          start: foreignUseStart,
          end: foreignUseStart + foreignUse.length,
        },
      });
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('rejects a structurally forged weighted ingredient value', async () => {
    const { prototypes } = await recipeProvider();
    const text = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const leaf = recipe.ingredient(0).signal;
const forged = {
  kind: 'recipe-ingredient-signal-count-value',
  reference: leaf,
  value: 2,
  source: { fileId: 'forged', start: 0, end: 1 },
};
const output = new Network();
output += CC(forged);`;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-forged-value.factorio.ts', text },
      sourceHost(prototypes),
    );
    const call = 'CC(forged)';
    const callStart = text.indexOf(call);
    expect(compilation.pipelineDiagnostics[0]).toMatchObject({
      code: 'EX1001',
      span: {
        fileId: compilation.fileId,
        start: callStart,
        end: callStart + call.length,
      },
    });
  });

  test.each([
    {
      label: 'foreign amount reference',
      stored: 'recipe.ingredient(0).amount',
      use: "foreign * Signal('virtual', 'signal-A')",
    },
    {
      label: 'foreign Signal selection',
      stored: 'recipe.ingredient(0).signal',
      use: 'recipe.ingredient(0).amount * foreign',
    },
  ])('rejects a $label in amount-weighted Constant shorthand', async ({ label, stored, use }) => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const key = '__comblang_foreign_amount_weighted_slot';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    try {
      const first = compileSourceProgram(
        {
          path: `recipe-ingredient-foreign-${label.replace(/\W+/g, '-')}.factorio.ts`,
          text: `const recipe = Param.signal('Foreign', Signal('item', 'modded-gear-wheel'));
globalThis.${key} = ${stored};`,
        },
        host,
      );
      expect(first.pipelineDiagnostics).toEqual([]);
      const text = `const recipe = Param.signal('Local', Signal('item', 'modded-gear-wheel'));
const foreign = globalThis.${key};
const output = new Network();
output += CC(${use});`;
      const compilation = compileSourceProgram(
        { path: 'recipe-ingredient-foreign-amount-weighted-use.factorio.ts', text },
        host,
      );
      const start = text.indexOf(use);
      expect(compilation.pipelineDiagnostics[0]).toMatchObject({
        code: 'CP1001',
        span: {
          fileId: compilation.fileId,
          start,
          end: start + use.length,
        },
      });
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('rejects a weighted Constant row retained from a sealed source session', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const key = '__comblang_stale_amount_weighted_row';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    try {
      const first = compileSourceProgram(
        {
          path: 'recipe-ingredient-stale-weighted-row-source.factorio.ts',
          text: `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
globalThis.${key} = recipe.ingredient(0).amount * Signal('virtual', 'signal-A');`,
        },
        host,
      );
      expect(first.pipelineDiagnostics).toEqual([]);
      const second = compileSourceProgram(
        {
          path: 'recipe-ingredient-stale-weighted-row-use.factorio.ts',
          text: `const output = new Network();
output += CC(globalThis.${key});`,
        },
        host,
      );
      expect(second.pipelineDiagnostics[0]).toMatchObject({ code: 'RT2027' });
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test.each(['weighted', 'exact'])(
    'omits an absent selection before resolving an unused source-defaulted amount (%s)',
    async (form) => {
      const { prototypes } = await recipeProvider();
      const text = `const amountRecipe = Param.signal('Amount recipe', Signal('item', 'missing-recipe'));
const selectionRecipe = Param.signal('Selection recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
output += ${
        form === 'weighted'
          ? 'CC(amountRecipe.ingredient(0).amount * selectionRecipe.ingredient(99).signal)'
          : 'Constant({ sections: [{ filters: [{signal: selectionRecipe.ingredient(99).signal, value: amountRecipe.ingredient(0).amount}] }] })'
      };`;
      const compilation = compileSourceProgram(
        { path: `unused-default-amount-${form}.factorio.ts`, text },
        sourceHost(prototypes),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(
        configurationOf(bindSourceCompilationCircuit(compilation, [])).sections[0]!.filters,
      ).toEqual([]);
    },
  );

  test.each(['weighted', 'exact'])(
    'keeps neighboring Constant sections and source artifacts when an initial row is omitted (%s)',
    async (form) => {
      const { prototypes } = await recipeProvider();
      const row =
        form === 'weighted'
          ? `const omitted = amountRecipe.ingredient(0).amount * selectionRecipe.ingredient(1).signal;
const section = Section({ active: false, group: 'omitted' }, omitted);
const sectionAlias = section;
const neighbor = Section({ active: true, group: 'neighbor' }, 5 * Signal('virtual', 'signal-A'));
output += CC(sectionAlias, neighbor);`
          : `output += Constant({ sections: [
  { active: false, group: 'omitted', filters: [{
    signal: selectionRecipe.ingredient(1).signal,
    value: amountRecipe.ingredient(0).amount
  }] },
  { active: true, group: 'neighbor', filters: [{ signal: Signal('virtual', 'signal-A'), value: 5 }] }
] });`;
      const text = `const amountRecipe = Param.signal('Amount recipe', Signal('item', 'missing-recipe'));
const selectionRecipe = Param.signal('Selection recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
${row}
output += Constant({ sections: [{ filters: [{
  signal: Signal('item', 'iron-plate'), value: 7, importFrom: 'nauvis'
}] }] });`;
      const executions = { weighted: 0, exact: 0 };
      const compile = (kind: 'weighted' | 'exact') =>
        compileSourceProgram(
          { path: `omitted-initial-row-${kind}.factorio.ts`, text },
          sourceHost(prototypes),
          [],
          (stage) => {
            if (stage === 'execute') executions[kind] += 1;
          },
        );
      const shorthand = compile('weighted');
      const exact = compile('exact');
      expect(shorthand.pipelineDiagnostics).toEqual([]);
      expect(exact.pipelineDiagnostics).toEqual([]);
      expect(executions).toEqual({ weighted: 1, exact: 1 });

      const configurations = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
        bound.plan.producers.flatMap((producer) =>
          producer.kind === 'constant' && producer.configuration !== undefined
            ? [producer.configuration]
            : [],
        );
      const topology = (bound: ReturnType<typeof bindSourceCompilationCircuit>) => ({
        networks: bound.plan.networks,
        producers: bound.plan.producers.map(({ kind }) => kind),
        ids: bound.resolvedCircuit.ir.producers.map(({ id }) => id),
      });
      const shorthandArtifact = structuredClone(sourceCompilationArtifact(shorthand));
      const exactArtifact = structuredClone(sourceCompilationArtifact(exact));
      const nativeOptions = {
        label: 'Initial omitted amount row',
        maxDeciderConditionRows: 1024,
      };
      const shorthandNative = exportSourceCompilationNativeBlueprint(shorthand, nativeOptions);
      const exactNative = exportSourceCompilationNativeBlueprint(exact, nativeOptions);
      expect(shorthandNative.parameters).toEqual(exactNative.parameters);
      expect(shorthandNative.entities.map(({ native }) => native)).toEqual(
        exactNative.entities.map(({ native }) => native),
      );
      const amountOriginal = shorthandNative.parameters?.find(
        (parameter) =>
          parameter.type === 'number' &&
          parameter.formula === 'p0_i1' &&
          parameter.dependent === true,
      );
      expect(amountOriginal?.type).toBe('number');
      const originalCount = Number(amountOriginal?.type === 'number' ? amountOriginal.number : NaN);

      const defaults = bindSourceCompilationCircuit(shorthand);
      const exactDefaults = bindSourceCompilationCircuit(exact);
      expect(configurations(defaults)).toEqual(configurations(exactDefaults));
      expect(configurations(defaults)).toHaveLength(2);
      expect(configurations(defaults)[0]!.sections).toMatchObject([
        { active: false, group: 'omitted', filters: [] },
        {
          active: true,
          group: 'neighbor',
          filters: [{ signal: signal('virtual', 'signal-A'), value: 5 }],
        },
      ]);
      expect(configurations(defaults)[1]!.sections[0]!.filters).toEqual([
        { signal: signal('item', 'iron-plate'), value: 7, importFrom: 'nauvis' },
      ]);

      const bindingsFor = (
        compilation: typeof shorthand,
        amount: ReturnType<typeof signal>,
        selection: ReturnType<typeof signal>,
      ) => {
        const parameters = listSourceCompilationParameters(compilation);
        return [
          {
            parameter: parameters.find(({ label }) => label === 'Amount recipe')!.parameter,
            value: amount,
          },
          {
            parameter: parameters.find(({ label }) => label === 'Selection recipe')!.parameter,
            value: selection,
          },
        ];
      };
      for (const [amount, expectedCount] of [
        [signal('item', 'modded-gear-wheel'), 3],
        [signal('item', 'water-cycle'), originalCount],
      ] as const) {
        const shorthandBound = bindSourceCompilationCircuit(
          shorthand,
          bindingsFor(shorthand, amount, signal('item', 'modded-gear-wheel')),
        );
        const exactBound = bindSourceCompilationCircuit(
          exact,
          bindingsFor(exact, amount, signal('item', 'modded-gear-wheel')),
        );
        expect(configurations(shorthandBound)).toEqual(configurations(exactBound));
        expect(configurations(shorthandBound)[0]!.sections[0]!.filters).toEqual([
          { signal: signal('item', 'iron-plate'), value: expectedCount },
        ]);
        expect(topology(shorthandBound)).toEqual(topology(defaults));
      }
      expect(originalCount).not.toBe(100);
      expect(bindSourceCompilationCircuit(shorthand).plan).toEqual(defaults.plan);
      expect(bindSourceCompilationCircuit(exact).plan).toEqual(exactDefaults.plan);
      expect(sourceCompilationArtifact(shorthand)).toEqual(shorthandArtifact);
      expect(sourceCompilationArtifact(exact)).toEqual(exactArtifact);
      expect(exportSourceCompilationNativeBlueprint(shorthand, nativeOptions)).toEqual(
        shorthandNative,
      );
      expect(executions).toEqual({ weighted: 1, exact: 1 });
    },
  );

  test.each(['weighted', 'exact'])(
    'resolves a shared amount if any default-free row survives (%s)',
    async (form) => {
      const { prototypes } = await recipeProvider();
      const rows =
        form === 'weighted'
          ? `const sharedAmount = amountRecipe.ingredient(0).amount;
const absentRow = sharedAmount * selectionRecipe.ingredient(1).signal;
const survivingRow = sharedAmount * Signal('virtual', 'signal-A');
output += CC(absentRow, survivingRow);`
          : `const sharedAmount = amountRecipe.ingredient(0).amount;
output += Constant({ sections: [{ filters: [
  { signal: selectionRecipe.ingredient(1).signal, value: sharedAmount },
  { signal: Signal('virtual', 'signal-A'), value: sharedAmount }
] }] });`;
      const text = `const amountRecipe = Param.signal('Amount recipe');
const selectionRecipe = Param.signal('Selection recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
${rows}`;
      let executions = 0;
      const compilation = compileSourceProgram(
        { path: `shared-omitted-amount-${form}.factorio.ts`, text },
        sourceHost(prototypes),
        [],
        (stage) => {
          if (stage === 'execute') executions += 1;
        },
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(executions).toBe(1);
      const parameters = listSourceCompilationParameters(compilation);
      const amountRecipe = parameters.find(({ label }) => label === 'Amount recipe')!.parameter;
      const selectionRecipe = parameters.find(
        ({ label }) => label === 'Selection recipe',
      )!.parameter;
      const artifact = structuredClone(sourceCompilationArtifact(compilation));
      const missingAmount = [{ parameter: amountRecipe, value: signal('item', 'missing-recipe') }];
      expect(() => bindSourceCompilationCircuit(compilation, missingAmount)).toThrowError(
        expect.objectContaining({ code: 'CP1002' }),
      );

      const itemAmount = [{ parameter: amountRecipe, value: signal('item', 'modded-gear-wheel') }];
      const itemBound = bindSourceCompilationCircuit(compilation, itemAmount);
      expect(configurationOf(itemBound).sections[0]!.filters).toEqual([
        { signal: signal('virtual', 'signal-A'), value: 3 },
      ]);
      const bothPresent = bindSourceCompilationCircuit(compilation, [
        ...itemAmount,
        { parameter: selectionRecipe, value: signal('item', 'modded-gear-wheel') },
      ]);
      expect(configurationOf(bothPresent).sections[0]!.filters).toEqual([
        { signal: signal('item', 'iron-plate'), value: 3 },
        { signal: signal('virtual', 'signal-A'), value: 3 },
      ]);
      expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
      expect(executions).toBe(1);
    },
  );

  test('omits an absent selection before resolving an amount from a different parent', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const declarations = `const amountRecipe = Param.signal('Amount recipe', Signal('item', 'modded-gear-wheel'));
const selectionRecipe = Param.signal('Selection recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();`;
    const shorthand = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-weighted-absent-parent.factorio.ts',
        text: `${declarations}
output += CC(amountRecipe.ingredient(0).amount * selectionRecipe.ingredient(99).signal);`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-exact-absent-parent.factorio.ts',
        text: `${declarations}
output += Constant({ sections: [{ filters: [{
  signal: selectionRecipe.ingredient(99).signal,
  value: amountRecipe.ingredient(0).amount
}] }] });`,
      },
      host,
    );
    expect(shorthand.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    const amountBinding = (compilation: typeof shorthand) => [
      {
        parameter: listSourceCompilationParameters(compilation).find(
          ({ label }) => label === 'Amount recipe',
        )!.parameter,
        value: signal('item', 'missing-recipe'),
      },
    ];
    const shorthandBound = bindSourceCompilationCircuit(shorthand, amountBinding(shorthand));
    const exactBound = bindSourceCompilationCircuit(exact, amountBinding(exact));
    expect(configurationOf(shorthandBound).sections[0]!.filters).toEqual([]);
    expect(configurationOf(shorthandBound)).toEqual(configurationOf(exactBound));

    const selectedAmount = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-weighted-present-parent.factorio.ts',
        text: `${declarations}
output += CC(amountRecipe.ingredient(0).amount * selectionRecipe.ingredient(0).signal);`,
      },
      host,
    );
    expect(selectedAmount.pipelineDiagnostics).toEqual([]);
    expect(() =>
      bindSourceCompilationCircuit(selectedAmount, amountBinding(selectedAmount)),
    ).toThrow();

    const selectedExact = compileSourceProgram(
      {
        path: 'recipe-ingredient-amount-exact-present-parent.factorio.ts',
        text: `${declarations}
output += Constant({ sections: [{ filters: [{
  signal: selectionRecipe.ingredient(0).signal,
  value: amountRecipe.ingredient(0).amount
}] }] });`,
      },
      host,
    );
    expect(selectedExact.pipelineDiagnostics).toEqual([]);
    expect(() =>
      bindSourceCompilationCircuit(selectedExact, amountBinding(selectedExact)),
    ).toThrow();
  });

  test('binds slots from the regenerated bundled Factorio-order provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compileSlots = (slots: readonly number[]) => {
      const filters = slots
        .map(
          (index) =>
            `{ signal: part.ingredient(${index}).signal, value: part.ingredient(${index}).amount }`,
        )
        .join(',\n');
      const compilation = compileSourceProgram(
        {
          path: 'recipe-ingredient-bundled-order.factorio.ts',
          text: `const part = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [${filters}] }] });`,
        },
        sourceHost(prototypes),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const declaration = listSourceCompilationParameters(compilation).find(
        ({ label }) => label === 'Recipe',
      );
      if (declaration === undefined) throw new Error('Missing Recipe parameter.');
      return (recipeName: string) => {
        const filters = configurationOf(
          bindSourceCompilationCircuit(compilation, [
            { parameter: declaration.parameter, value: signal('item', recipeName) },
          ]),
        ).sections[0]!.filters;
        const native = exportSourceCompilationNativeBlueprint(compilation, {
          label: 'Bundled ingredient amount original',
          maxDeciderConditionRows: 1024,
        });
        return {
          filters,
          originalForIndex(index: number) {
            const row = native.parameters?.find(
              (parameter) =>
                parameter.type === 'number' &&
                parameter.formula === `p0_i${index + 1}` &&
                parameter.dependent === true,
            );
            return row?.type === 'number' ? Number(row.number) : undefined;
          },
        };
      };
    };

    const concrete = compileSlots([0, 1, 2])('concrete');
    expect(concrete.filters).toEqual([
      { signal: signal('item', 'iron-ore'), value: 1 },
      { signal: signal('item', 'stone-brick'), value: 5 },
      { signal: signal('fluid', 'water'), value: concrete.originalForIndex(2) },
    ]);
    expect(concrete.filters[2]!.value).not.toBe(100);
    const plasticBar = compileSlots([0, 1])('plastic-bar');
    expect(plasticBar.filters).toEqual([
      { signal: signal('item', 'coal'), value: 1 },
      { signal: signal('fluid', 'petroleum-gas'), value: plasticBar.originalForIndex(1) },
    ]);
  });

  test('accepts a bound count parameter when its ingredient filter is absent', async () => {
    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-omitted-count.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const count = Param.number('Count', 7);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(1).signal, value: count }
] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    const recipe = parameters.find(({ label }) => label === 'Recipe')!.parameter;
    const count = parameters.find(({ label }) => label === 'Count')!.parameter;
    const absent = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'iron-gear-wheel') },
      { parameter: count, value: 9 },
    ]);
    expect(configurationOf(absent).sections[0]!.filters).toEqual([]);
    const present = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'modded-gear-wheel') },
      { parameter: count, value: 9 },
    ]);
    expect(configurationOf(present).sections[0]!.filters).toEqual([
      { signal: signal('item', 'iron-plate'), value: 9 },
    ]);
  });

  test('executes the documented source example and local binding', async () => {
    const page = readFileSync(new URL('../../../docs/api/parameters.md', import.meta.url), 'utf8');
    const section = page.match(
      /^## Recipe ingredient references in Constant filters and Arithmetic inputs\r?\n([\s\S]*?)^## Native ingredient Signal export/m,
    )?.[1];
    if (section === undefined) throw new Error('Missing recipe ingredient documentation section.');
    const examples = [...section.matchAll(/```typescript\r?\n([\s\S]*?)```/g)].map(
      (match) => match[1]!,
    );
    const [source, exactSource] = examples;
    if (source === undefined || exactSource === undefined) {
      throw new Error('Missing shorthand or exact Constant recipe ingredient example.');
    }

    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      { path: 'documented-recipe-ingredient.factorio.ts', text: source },
      sourceHost(prototypes),
    );
    const exact = compileSourceProgram(
      { path: 'documented-recipe-ingredient-exact.factorio.ts', text: exactSource },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    const defaults = bindSourceCompilationCircuit(compilation);
    const sourceRecipe = prototypes.getRecipe('modded-gear-wheel');
    if (sourceRecipe === undefined) throw new Error('Missing documented source recipe fixture.');
    const expectedRows = [
      { signal: signal('virtual', 'signal-A'), value: sourceRecipe.ingredients[0]!.amount },
      { signal: signal('item', 'iron-plate'), value: sourceRecipe.ingredients[1]!.amount },
      { signal: signal('item', 'iron-gear-wheel'), value: sourceRecipe.ingredients[0]!.amount },
    ];
    expect(configurationOf(defaults).sections[0]).toMatchObject({
      active: false,
      group: 'fallback',
      multiplier: 1.5,
      filters: expectedRows,
    });
    expect(configurationOf(defaults)).toEqual(configurationOf(bindSourceCompilationCircuit(exact)));

    const recipe = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Recipe',
    );
    if (recipe === undefined) throw new Error('Missing documented Recipe parameter.');
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe.parameter, value: signal('item', 'water-cycle') },
    ]);
    expect(configurationOf(bound).sections[0]!.filters).toHaveLength(3);
    const exactRecipe = listSourceCompilationParameters(exact).find(
      ({ label }) => label === 'Recipe',
    );
    expect(exactRecipe).toBeDefined();
    expect(
      configurationOf(
        bindSourceCompilationCircuit(exact, [
          { parameter: exactRecipe!.parameter, value: signal('item', 'water-cycle') },
        ]),
      ),
    ).toEqual(configurationOf(bound));

    const sectionSource = examples.find((example) =>
      example.includes("const itemRecipe = Param.signal('Item recipe'"),
    );
    if (sectionSource === undefined) {
      throw new Error('Missing documented composed Section example.');
    }
    const { prototypes: builtinPrototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const sectionCompilation = compileSourceProgram(
      { path: 'documented-recipe-amount-section.factorio.ts', text: sectionSource },
      sourceHost(builtinPrototypes),
    );
    expect(sectionCompilation.pipelineDiagnostics).toEqual([]);
    const sectionRows = configurationOf(bindSourceCompilationCircuit(sectionCompilation))
      .sections[0]!.filters;
    const sectionNative = exportSourceCompilationNativeBlueprint(sectionCompilation, {
      label: 'Documented recipe amount Section',
      maxDeciderConditionRows: 1024,
    });
    const fluidOriginal = sectionNative.parameters?.find(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.dependent === true &&
        parameter.formula?.includes('p1_i3') === true,
    );
    if (fluidOriginal?.type !== 'number') {
      throw new Error('Missing documented fluid expression original.');
    }
    expect(sectionRows.map(({ value }) => value)).toEqual([7, Number(fluidOriginal.number)]);
    expect(sectionRows[1]!.value).not.toBe(203);
  });

  test('executes the documented native ingredient Signal export example', async () => {
    const page = readFileSync(new URL('../../../docs/api/parameters.md', import.meta.url), 'utf8');
    const source = page.match(
      /^## Native ingredient Signal export\r?\n[\s\S]*?```typescript\r?\n([\s\S]*?)```/m,
    )?.[1];
    if (source === undefined) throw new Error('Missing native ingredient Signal example.');
    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      { path: 'documented-native-ingredient.factorio.ts', text: source },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented native ingredient export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Recipe',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        'ingredient-of': 'parameter-0',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const behavior = native.entities[0]!.native.control_behavior as {
      sections: { sections: readonly { filters: readonly Record<string, unknown>[] }[] };
    };
    expect(behavior.sections.sections[0]!.filters).toMatchObject([
      { name: 'parameter-1', count: 2 },
    ]);
  });

  test('re-resolves the exact recipe per binding, omits absent rows and preserves topology', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const text = `const part = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: part.ingredient(1).signal, value: part.ingredient(1).amount },
  { signal: part.ingredient(0).signal, value: 5 },
  { signal: Signal('virtual', 'signal-A'), value: part.ingredient(0).amount }
] }] });`;
    let executions = 0;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-source.factorio.ts', text },
      host,
      [],
      (stage) => {
        if (stage === 'execute') executions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(executions).toBe(1);
    expect(listSourceCompilationParameters(compilation)).toMatchObject([
      { label: 'Recipe', kind: 'signal' },
    ]);

    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const defaults = bindSourceCompilationCircuit(compilation);
    expect(configurationOf(defaults).sections[0]!.filters).toEqual([
      { signal: signal('item', 'iron-plate'), value: 5 },
      { signal: signal('virtual', 'signal-A'), value: 2 },
    ]);
    const declarations = listSourceCompilationParameters(compilation);
    const recipe = declarations[0]!.parameter;
    const present = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'modded-gear-wheel') },
    ]);
    expect(configurationOf(present).sections[0]!.filters).toEqual([
      { signal: signal('item', 'iron-plate'), value: 4 },
      { signal: signal('item', 'copper-plate'), value: 5 },
      { signal: signal('virtual', 'signal-A'), value: 3 },
    ]);
    const direct = bindSourceCompilationParameters(compilation, [
      { parameter: recipe, value: signal('item', 'modded-gear-wheel') },
    ]);
    expect(direct.producers.find(({ kind }) => kind === 'constant')?.config).toMatchObject({
      configuration: { sections: [{ filters: configurationOf(present).sections[0]!.filters }] },
    });
    expect(present.plan.networks).toEqual(defaults.plan.networks);
    expect(
      present.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    ).toEqual(
      defaults.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    );
    expect(present.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(bindSourceCompilationCircuit(compilation).plan).toEqual(defaults.plan);
    expect(
      bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('item', 'iron-gear-wheel') },
      ]).plan,
    ).toEqual(defaults.plan);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
    expect(executions).toBe(1);
  });

  test('exports a default-free parent root and its derived ingredient Signal', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const text = `const part = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: part.ingredient(0).signal,
  value: 3
}] }] });`;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-required.factorio.ts', text },
      host,
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const artifact = sourceCompilationArtifact(compilation);
    expect(artifact).not.toHaveProperty('plan');
    expect(artifact).not.toHaveProperty('resolvedCircuit');
    expect(JSON.stringify(artifact)).not.toMatch(/parameter-ingredient|ingredient-template-/);
    const [declaration] = listSourceCompilationParameters(compilation);
    expect(declaration).toMatchObject({ label: 'Recipe', kind: 'signal' });
    expect(
      configurationOf(
        bindSourceCompilationCircuit(compilation, [
          { parameter: declaration!.parameter, value: signal('item', 'iron-gear-wheel') },
        ]),
      ).sections[0]!.filters,
    ).toEqual([{ signal: signal('item', 'iron-plate'), value: 3 }]);
    const beforeExport = sourceCompilationArtifact(compilation);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Recipe ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Recipe',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        'ingredient-of': 'parameter-0',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const behavior = native.entities[0]!.native.control_behavior as {
      sections: { sections: readonly { filters: readonly unknown[] }[] };
    };
    expect(behavior.sections.sections[0]!.filters).toEqual([
      { index: 1, name: 'parameter-1', quality: 'normal', comparator: '=', count: 3 },
    ]);
    expect(sourceCompilationArtifact(compilation)).toEqual(beforeExport);
    expect(JSON.stringify(native)).not.toMatch(/parameter-ingredient|ingredient-template-/);
  });

  test('retains sparse derived rows when a defaulted parent has no local ingredient at that index', async () => {
    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-native-sparse.factorio.ts',
        text: `const part = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: part.ingredient(2).signal,
  value: 7
}] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(configurationOf(bindSourceCompilationCircuit(compilation)).sections[0]!.filters).toEqual(
      [],
    );

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Sparse recipe ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Recipe',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      ...[1, 2, 3].map((id) => ({
        type: 'id' as const,
        id: `parameter-${id}`,
        'ingredient-of': 'parameter-0',
        'quality-condition': { quality: 'normal', comparator: '=' },
      })),
    ]);
    const behavior = native.entities[0]!.native.control_behavior as {
      sections: { sections: readonly { filters: readonly unknown[] }[] };
    };
    expect(behavior.sections.sections[0]!.filters).toEqual([
      { index: 1, name: 'parameter-3', quality: 'normal', comparator: '=', count: 7 },
    ]);
    const nativeJson = emitNativeBlueprintJson(native);
    const expectedDocument = parseLosslessJson(JSON.stringify(nativeJson));
    const exchange = await encodeBlueprintExchange(expectedDocument);
    const decoded = await decodeBlueprintExchange(exchange);
    expect(stringifyLosslessJson(decoded)).toBe(stringifyLosslessJson(expectedDocument));
  });

  test('deduplicates repeated derived uses while keeping independent parent chains', async () => {
    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-native-parents.factorio.ts',
        text: `const first = Param.signal('First');
const second = Param.signal('Second');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: first.ingredient(0).signal, value: 1 }] }] });
output += Constant({ sections: [{ filters: [{ signal: first.ingredient(0).signal, value: 2 }] }] });
output += Constant({ sections: [{ filters: [{ signal: second.ingredient(0).signal, value: 3 }] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);

    const artifactBefore = sourceCompilationArtifact(compilation);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Multiple recipe ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'First',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        name: 'Second',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-2',
        'ingredient-of': 'parameter-0',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-3',
        'ingredient-of': 'parameter-1',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const filters = native.entities.map((entity) => {
      const behavior = entity.native.control_behavior as {
        sections: { sections: readonly { filters: readonly unknown[] }[] };
      };
      return behavior.sections.sections[0]!.filters;
    });
    expect(filters).toEqual([
      [{ index: 1, name: 'parameter-2', quality: 'normal', comparator: '=', count: 1 }],
      [{ index: 1, name: 'parameter-2', quality: 'normal', comparator: '=', count: 2 }],
      [{ index: 1, name: 'parameter-3', quality: 'normal', comparator: '=', count: 3 }],
    ]);
    const [first, second] = listSourceCompilationParameters(compilation);
    const sameRecipeBinding = bindSourceCompilationCircuit(compilation, [
      { parameter: first!.parameter, value: signal('item', 'iron-gear-wheel') },
      { parameter: second!.parameter, value: signal('item', 'iron-gear-wheel') },
    ]);
    expect(
      sameRecipeBinding.plan.producers
        .filter(({ kind }) => kind === 'constant')
        .map((producer) =>
          producer.kind === 'constant' ? producer.configuration?.sections[0]?.filters : undefined,
        ),
    ).toEqual([
      [{ signal: signal('item', 'iron-plate'), value: 1 }],
      [{ signal: signal('item', 'iron-plate'), value: 2 }],
      [{ signal: signal('item', 'iron-plate'), value: 3 }],
    ]);
    expect(
      exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Multiple recipe ingredient native export',
        maxDeciderConditionRows: 1024,
      }),
    ).toEqual(native);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifactBefore);
  });

  test('keeps direct and derived slots distinct from a matching concrete Signal', async () => {
    const { prototypes } = await recipeProvider();
    const compilation = compileSourceProgram(
      {
        path: 'recipe-ingredient-native-direct-and-derived.factorio.ts',
        text: `const part = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: part, value: 1 },
  { signal: part.ingredient(0).signal, value: 2 },
  { signal: Signal('item', 'iron-gear-wheel'), value: 3 }
] }] });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Direct and derived recipe ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Recipe' },
      { type: 'id', id: 'parameter-1', 'ingredient-of': 'parameter-0' },
    ]);
    const behavior = native.entities[0]!.native.control_behavior as {
      sections: { sections: readonly { filters: readonly Record<string, unknown>[] }[] };
    };
    expect(behavior.sections.sections[0]!.filters.map(({ name }) => name)).toEqual([
      'parameter-0',
      'parameter-1',
      'iron-gear-wheel',
    ]);
  });

  test.each([0, 3])(
    'combines automatic numeric defaults with ingredient Selector index %s',
    async (index) => {
      const { prototypes } = await recipeProvider();
      const host = sourceHost(prototypes);
      const compilation = compileSourceProgram(
        {
          path: 'automatic-count-with-ingredient-selector.factorio.ts',
          text: `const recipe = Param.signal('Recipe');
const amount = Param.number('Amount');
const A = Signal('virtual', 'signal-A');
const input = new Network();
input += CC(1 * A);
const output = new Network();
output += CC(amount * A);
output += Selector({ input, operation: 'select', index: recipe.ingredient(${index}).signal });`,
        },
        host,
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const declarations = listSourceCompilationParameters(compilation);
      expect(declarations.find(({ label }) => label === 'Amount')!.defaultValue).toBe(2);
      const root = declarations.find(({ label }) => label === 'Recipe')!;
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: root.parameter, value: signal('item', 'modded-gear-wheel') },
      ]);
      const selector = bound.plan.producers.find(({ kind }) => kind === 'selector');
      expect(selector).toMatchObject({ index: index === 0 ? signal('item', 'copper-plate') : 0 });
      expect(bound.plan.producers).toHaveLength(3);
      const native = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Automatic numeric defaults with ingredient Selector index',
        maxDeciderConditionRows: 1024,
      });
      expect(native.entities).toHaveLength(3);
    },
  );

  test('binds ingredient Signals as Selector indices and shares native child IDs', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const text = `const itemRecipe = Param.signal('Item recipe');
const fluidRecipe = Param.signal('Fluid recipe');
const sparseRecipe = Param.signal('Sparse recipe');
const shared = itemRecipe.ingredient(0).signal;
const input = new Network();
const selectedItem = new Network();
const selectedFluid = new Network();
const selectedSparse = new Network();
const constants = new Network();
const reserved = Signal('item', 'parameter-3');
selectedItem += Selector({ input, operation: 'select', index: shared });
selectedFluid += Selector({ input, operation: 'select', index: fluidRecipe.ingredient(0).signal });
selectedSparse += Selector({ input, operation: 'select', index: sparseRecipe.ingredient(2).signal });
constants += Constant({ sections: [{ filters: [
  { signal: shared, value: 4 },
  { signal: reserved, value: 7 }
] }] });`;
    let executions = 0;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-selector-index.factorio.ts', text },
      host,
      [],
      (stage) => {
        if (stage === 'execute') executions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(executions).toBe(1);
    expect(compilation.requiredParameterIds).toEqual([0, 1, 2]);
    const declarations = listSourceCompilationParameters(compilation);
    const recipeBindings = [
      { parameter: declarations[0]!.parameter, value: signal('item', 'iron-gear-wheel') },
      { parameter: declarations[1]!.parameter, value: signal('item', 'water-cycle') },
      { parameter: declarations[2]!.parameter, value: signal('item', 'iron-gear-wheel') },
    ];
    const bound = bindSourceCompilationCircuit(compilation, recipeBindings);
    expect(
      bound.resolvedCircuit.ir.producers
        .filter((producer) => producer.kind === 'selector')
        .map((producer) =>
          producer.kind === 'selector' && producer.config.operation === 'select'
            ? producer.config.index
            : undefined,
        ),
    ).toEqual([signal('item', 'iron-plate'), signal('fluid', 'water'), 0]);
    const sourceParameters = bindSourceCompilationParameters(compilation, recipeBindings);
    expect(
      sourceParameters.producers
        .filter((producer) => producer.kind === 'selector')
        .map((producer) =>
          producer.kind === 'selector' && producer.config.operation === 'select'
            ? producer.config.index
            : undefined,
        ),
    ).toEqual([signal('item', 'iron-plate'), signal('fluid', 'water'), 0]);
    const rebound = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: signal('item', 'modded-gear-wheel') },
      ...recipeBindings.slice(1),
    ]);
    expect(bound.plan.networks).toEqual(rebound.plan.networks);
    expect(
      bound.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    ).toEqual(
      rebound.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    );
    expect(bound.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      rebound.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(executions).toBe(1);

    const artifactBeforeExport = sourceCompilationArtifact(compilation);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Selector ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Item recipe' },
      { type: 'id', id: 'parameter-1', name: 'Fluid recipe' },
      { type: 'id', id: 'parameter-2', name: 'Sparse recipe' },
      { type: 'id', id: 'parameter-4', 'ingredient-of': 'parameter-0' },
      { type: 'id', id: 'parameter-5', 'ingredient-of': 'parameter-1' },
      { type: 'id', id: 'parameter-6', 'ingredient-of': 'parameter-2' },
      { type: 'id', id: 'parameter-7', 'ingredient-of': 'parameter-2' },
      { type: 'id', id: 'parameter-8', 'ingredient-of': 'parameter-2' },
    ]);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id').slice(3)).toEqual(
      [4, 5, 6, 7, 8].map((index, offset) => ({
        type: 'id',
        id: `parameter-${index}`,
        'ingredient-of': `parameter-${offset < 1 ? 0 : offset < 2 ? 1 : 2}`,
        'quality-condition': { quality: 'normal', comparator: '=' },
      })),
    );
    const selectorEntities = native.entities.filter(
      ({ native: entity }) => entity.name === 'selector-combinator',
    );
    expect(selectorEntities).toHaveLength(3);
    expect(selectorEntities.map(({ native: entity }) => entity.control_behavior)).toMatchObject([
      { operation: 'select', index_signal: { name: 'parameter-4' } },
      { operation: 'select', index_signal: { name: 'parameter-5' } },
      { operation: 'select', index_signal: { name: 'parameter-8' } },
    ]);
    const constant = native.entities.find(
      ({ native: entity }) => entity.name === 'constant-combinator',
    );
    expect(constant?.native.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { name: 'parameter-4', count: 4 },
              { name: 'parameter-3', count: 7 },
            ],
          },
        ],
      },
    });
    expect(
      exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Selector ingredient native export',
        maxDeciderConditionRows: 1024,
      }),
    ).toEqual(native);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifactBeforeExport);
  });

  test('locates Selector ingredient resolution failures and enforces the shared placeholder pool', async () => {
    const { prototypes } = await recipeProvider();
    const host = sourceHost(prototypes);
    const text = `const recipe = Param.signal('Recipe');
const input = new Network();
const selected = new Network();
selected += Selector({ input, operation: 'select', index: recipe.ingredient(0).signal });`;
    const compilation = compileSourceProgram(
      { path: 'recipe-ingredient-selector-errors.factorio.ts', text },
      host,
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const selectedExpression = text.indexOf('recipe.ingredient(0).signal');
    expect(() =>
      bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('item', 'unknown-recipe') },
      ]),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        span: {
          fileId: compilation.fileId,
          start: selectedExpression,
          end: selectedExpression + 'recipe.ingredient(0).signal'.length,
        },
      }),
    );

    const withoutProvider = compileSourceProgram({
      path: 'recipe-ingredient-selector-no-provider.factorio.ts',
      text,
    });
    expect(withoutProvider.pipelineDiagnostics).toEqual([]);
    const noProviderRecipe = listSourceCompilationParameters(withoutProvider)[0]!.parameter;
    expect(() =>
      bindSourceCompilationCircuit(withoutProvider, [
        { parameter: noProviderRecipe, value: signal('item', 'iron-gear-wheel') },
      ]),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        span: {
          fileId: withoutProvider.fileId,
          start: selectedExpression,
          end: selectedExpression + 'recipe.ingredient(0).signal'.length,
        },
      }),
    );

    const poolText = `const recipe = Param.signal('Recipe');
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const selected = new Network();
selected += Selector({ input, operation: 'select', index: recipe.ingredient(8).signal });
selected += Selector({ input, operation: 'select', index: channel });`;
    const fullPool = compileSourceProgram(
      {
        path: 'recipe-ingredient-selector-pool.factorio.ts',
        text: poolText,
      },
      host,
    );
    expect(fullPool.pipelineDiagnostics).toEqual([]);
    const poolExpression = poolText.indexOf('recipe.ingredient(8).signal');
    expect(() =>
      exportSourceCompilationNativeBlueprint(fullPool, {
        label: 'Selector ingredient full placeholder pool',
        maxDeciderConditionRows: 1024,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        span: {
          fileId: fullPool.fileId,
          start: poolExpression,
          end: poolExpression + 'recipe.ingredient(8).signal'.length,
        },
      }),
    );
  });

  test('keeps unrelated concrete Decider Signals when a recipe root is used only by an ingredient', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const environment = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const compilation = compileSourceProgram(
      {
        path: 'ingredient-concrete-decider.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(0).signal, value: 2 }
] }] });
const gear = Signal('item', 'iron-gear-wheel');
output += IF(input[gear] > input[gear], [input[gear]], { fallback: input[gear] });
const arithmeticOutput = new Network();
arithmeticOutput += Arithmetic({ left: input[gear], operation: 'add', right: input[gear], output: gear });
const selected = new Network();
selected += Selector({ input, operation: 'select', index: gear });
const counted = new Network();
counted += Selector({ input, operation: 'count', output: gear });`,
      },
      {
        prototypes,
        trustedEntityReplayContext: environment.trustedEntityReplayContext,
        entityPrototypeResolver: environment.entityPrototypeResolver,
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Ingredient with concrete Decider',
      maxDeciderConditionRows: 1024,
    });
    const decider = native.entities.find(
      ({ native: value }) => value.name === 'decider-combinator',
    );
    const behavior = decider?.native.control_behavior as {
      decider_conditions: {
        conditions: readonly {
          first_signal: { name: string };
          second_signal: { name: string };
        }[];
        outputs: readonly { signal: { name: string } }[];
        else_outputs: readonly { signal: { name: string } }[];
      };
    };
    expect(behavior.decider_conditions.conditions[0]?.first_signal.name).toBe('iron-gear-wheel');
    expect(behavior.decider_conditions.conditions[0]?.second_signal.name).toBe('iron-gear-wheel');
    expect(behavior.decider_conditions.outputs[0]?.signal.name).toBe('iron-gear-wheel');
    expect(behavior.decider_conditions.else_outputs[0]?.signal.name).toBe('iron-gear-wheel');

    const arithmetic = native.entities.find(
      ({ native: value }) => value.name === 'arithmetic-combinator',
    );
    const arithmeticBehavior = arithmetic?.native.control_behavior as {
      arithmetic_conditions: {
        first_signal: { name: string };
        second_signal: { name: string };
        output_signal: { name: string };
      };
    };
    expect(arithmeticBehavior.arithmetic_conditions).toMatchObject({
      first_signal: { name: 'iron-gear-wheel' },
      second_signal: { name: 'iron-gear-wheel' },
      output_signal: { name: 'iron-gear-wheel' },
    });

    const selectors = native.entities.filter(
      ({ native: value }) => value.name === 'selector-combinator',
    );
    expect(selectors.map(({ native: value }) => value.control_behavior)).toMatchObject([
      { index_signal: { name: 'iron-gear-wheel' } },
      { count_signal: { name: 'iron-gear-wheel' } },
    ]);
  });

  test('rebinds mixed direct and derived slots by parameter identity', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const compilation = compileSourceProgram(
      {
        path: 'ingredient-mixed-direct-identities.factorio.ts',
        text: `const first = Param.signal('First recipe', Signal('item', 'iron-gear-wheel'));
const second = Param.signal('Second recipe', Signal('item', 'iron-plate'));
const input = new Network();
const constants = new Network();
constants += Constant({ sections: [{ filters: [
  { signal: first.ingredient(0).signal, value: 2 },
  { signal: second.ingredient(0).signal, value: 3 },
  { signal: Signal('item', 'iron-gear-wheel'), value: 4 }
] }] });
const arithmeticOutput = new Network();
arithmeticOutput += Arithmetic({ left: 1, operation: 'add', right: 2, output: first });
const selected = new Network();
selected += Selector({ input, operation: 'select', index: second });
const counted = new Network();
counted += Selector({ input, operation: 'count', output: first });`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Mixed direct and derived ingredient Signal export',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'First recipe' },
      { type: 'id', id: 'parameter-1', name: 'Second recipe' },
      { type: 'id', id: 'parameter-2', 'ingredient-of': 'parameter-0' },
      { type: 'id', id: 'parameter-3', 'ingredient-of': 'parameter-1' },
    ]);
    const constant = native.entities.find(
      ({ native: value }) => value.name === 'constant-combinator',
    );
    const constantBehavior = constant?.native.control_behavior as {
      sections: { sections: readonly { filters: readonly { name: string }[] }[] };
    };
    expect(constantBehavior.sections.sections[0]?.filters.map(({ name }) => name)).toEqual([
      'parameter-2',
      'parameter-3',
      'iron-gear-wheel',
    ]);
    const arithmetic = native.entities.find(
      ({ native: value }) => value.name === 'arithmetic-combinator',
    );
    const arithmeticBehavior = arithmetic?.native.control_behavior as {
      arithmetic_conditions: { output_signal: { name: string } };
    };
    expect(arithmeticBehavior.arithmetic_conditions.output_signal.name).toBe('parameter-0');
    const selectors = native.entities.filter(
      ({ native: value }) => value.name === 'selector-combinator',
    );
    expect(selectors.map(({ native: value }) => value.control_behavior)).toMatchObject([
      { index_signal: { name: 'parameter-1' } },
      { count_signal: { name: 'parameter-0' } },
    ]);
  });

  test('uses only the remaining reserved placeholder pool and bounds sparse and huge indices', async () => {
    const { prototypes } = await recipeProvider();
    const provisionedHost = sourceHost(prototypes);
    const structuralHost = {
      trustedEntityReplayContext: provisionedHost.trustedEntityReplayContext,
      entityPrototypeResolver: provisionedHost.entityPrototypeResolver,
    };
    const fillers = Array.from({ length: 6 }, (_, index) => {
      const name = `parameter-${index + 4}`;
      return `[Signal('item', '${name}'), ${index + 20}]`;
    }).join(',\n');
    const exactBudgetSource = `const part = Param.signal('Recipe');
const count = Param.number('Count', 5, { variable: 'count' });
const output = new Network();
output += CC(
  (count + 1) * part.ingredient(2).signal,
  ${fillers}
);`;
    const fullBudgetSource = `const part = Param.signal('Recipe');
const count = Param.number('Count', 5, { variable: 'count' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: part.ingredient(2).signal, value: count + 1 },
  ${fillers}
] }] });`;
    const exactBudget = compileSourceProgram(
      { path: 'recipe-ingredient-native-budget.factorio.ts', text: exactBudgetSource },
      structuralHost,
    );
    const fullBudget = compileSourceProgram(
      { path: 'recipe-ingredient-native-full-budget.factorio.ts', text: fullBudgetSource },
      structuralHost,
    );
    expect(exactBudget.pipelineDiagnostics).toEqual([]);
    expect(fullBudget.pipelineDiagnostics).toEqual([]);
    const full = exportSourceCompilationNativeBlueprint(exactBudget, {
      label: 'Bounded recipe ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    const fullExact = exportSourceCompilationNativeBlueprint(fullBudget, {
      label: 'Bounded exact Constant ingredient native export',
      maxDeciderConditionRows: 1024,
    });
    expect(full.parameters).toEqual(fullExact.parameters);
    expect(full.entities.map(({ native }) => native)).toEqual(
      fullExact.entities.map(({ native }) => native),
    );
    expect(
      full.parameters?.filter((parameter) => parameter.type === 'id').map(({ id }) => id),
    ).toEqual(['parameter-0', 'parameter-1', 'parameter-2', 'parameter-3']);
    const fullBehavior = full.entities[0]!.native.control_behavior as {
      sections: { sections: readonly { filters: readonly Record<string, unknown>[] }[] };
    };
    expect(fullBehavior.sections.sections[0]!.filters.slice(0, 1)).toMatchObject([
      { name: 'parameter-3', count: 6 },
    ]);
    expect(fullBehavior.sections.sections[0]!.filters.slice(1).map(({ name }) => name)).toEqual(
      Array.from({ length: 6 }, (_, index) => `parameter-${index + 4}`),
    );

    const overflowSource = exactBudgetSource.replace(
      '  (count + 1) * part.ingredient(2).signal,',
      "  (count + 1) * part.ingredient(2).signal,\n  [Signal('item', 'parameter-3'), 0],",
    );
    const overflow = compileSourceProgram(
      { path: 'recipe-ingredient-native-overflow.factorio.ts', text: overflowSource },
      structuralHost,
    );
    const overflowReference = overflowSource.indexOf('part.ingredient(2)');
    expect(() =>
      exportSourceCompilationNativeBlueprint(overflow, {
        label: 'Overflow recipe ingredient native export',
        maxDeciderConditionRows: 1024,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        span: {
          fileId: overflow.fileId,
          start: overflowReference,
          end: overflowReference + 'part.ingredient(2).signal'.length,
        },
      }),
    );

    const fullPool = compileSourceProgram(
      {
        path: 'recipe-ingredient-native-full-pool.factorio.ts',
        text: `const part = Param.signal('Recipe');
const output = new Network();
output += CC(9 * part.ingredient(8).signal);`,
      },
      structuralHost,
    );
    expect(
      exportSourceCompilationNativeBlueprint(fullPool, {
        label: 'Full recipe ingredient native pool',
        maxDeciderConditionRows: 1024,
      }).parameters,
    ).toHaveLength(10);

    const hugeSource = `const part = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: part.ingredient(9007199254740991).signal, value: 1 }] }] });`;
    const huge = compileSourceProgram(
      { path: 'recipe-ingredient-native-huge-index.factorio.ts', text: hugeSource },
      structuralHost,
    );
    const artifactBefore = sourceCompilationArtifact(huge);
    const hugeReference = hugeSource.indexOf('part.ingredient(9007199254740991)');
    expect(() =>
      exportSourceCompilationNativeBlueprint(huge, {
        label: 'Huge recipe ingredient native index',
        maxDeciderConditionRows: 1024,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1002',
        span: {
          fileId: huge.fileId,
          start: hugeReference,
          end: hugeReference + 'part.ingredient(9007199254740991).signal'.length,
        },
      }),
    );
    expect(sourceCompilationArtifact(huge)).toEqual(artifactBefore);
  });

  test('rejects an ingredient Signal outside an exact Constant filter Signal slot', () => {
    const text = `const recipe = Param.signal('Recipe');
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'count', output: recipe.ingredient(0).signal });`;
    const compilation = compileSourceProgram({
      path: 'recipe-ingredient-native-unsupported-role.factorio.ts',
      text,
    });
    expect(compilation.pipelineDiagnostics[0]).toMatchObject({
      code: 'RT2027',
      span: {
        fileId: compilation.fileId,
        start: text.indexOf('recipe.ingredient(0).signal'),
        end: text.indexOf('recipe.ingredient(0).signal') + 'recipe.ingredient(0).signal'.length,
      },
    });
  });

  test('preserves originals for absent and fractional fluid amounts while retaining unknown Signal errors', async () => {
    const { prototypes } = await recipeProvider({ fractionalWater: true });
    const host = sourceHost(prototypes);
    const missingAmount = `const part = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('item', 'iron-plate'),
  value: part.ingredient(1).amount
}] }] });`;
    const absentCompilation = compileSourceProgram(
      { path: 'recipe-ingredient-absent-amount.factorio.ts', text: missingAmount },
      host,
    );
    expect(absentCompilation.pipelineDiagnostics).toEqual([]);
    const absentNative = exportSourceCompilationNativeBlueprint(absentCompilation, {
      label: 'Absent ingredient amount native export',
      maxDeciderConditionRows: 1024,
    });
    const absentOriginal = absentNative.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i2',
    );
    if (absentOriginal?.type !== 'number') throw new Error('Missing absent amount original.');
    const amountParameter = listSourceCompilationParameters(absentCompilation)[0]!.parameter;
    const absentBound = bindSourceCompilationCircuit(absentCompilation, [
      { parameter: amountParameter, value: signal('item', 'iron-gear-wheel') },
    ]);
    expect(configurationOf(absentBound).sections[0]!.filters).toEqual([
      { signal: signal('item', 'iron-plate'), value: Number(absentOriginal.number) },
    ]);

    const fractional = `const part = Param.signal('Recipe');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'),
  value: part.ingredient(0).amount
}] }] });`;
    const fractionalCompilation = compileSourceProgram(
      { path: 'recipe-ingredient-fractional.factorio.ts', text: fractional },
      host,
    );
    expect(fractionalCompilation.pipelineDiagnostics).toEqual([]);
    const fractionalParameter =
      listSourceCompilationParameters(fractionalCompilation)[0]!.parameter;
    const fractionalNative = exportSourceCompilationNativeBlueprint(fractionalCompilation, {
      label: 'Fractional fluid ingredient amount native export',
      maxDeciderConditionRows: 1024,
    });
    const fractionalOriginal = fractionalNative.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i1',
    );
    if (fractionalOriginal?.type !== 'number')
      throw new Error('Missing fractional amount native original.');
    expect(
      configurationOf(
        bindSourceCompilationCircuit(fractionalCompilation, [
          { parameter: fractionalParameter, value: signal('item', 'water-cycle') },
        ]),
      ).sections[0]!.filters,
    ).toEqual([
      { signal: signal('virtual', 'signal-A'), value: Number(fractionalOriginal.number) },
    ]);

    const unknown = `const part = Param.signal('Recipe', Signal('item', 'missing-recipe'));
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: part.ingredient(0).signal,
  value: 3
}] }] });`;
    const unknownCompilation = compileSourceProgram(
      { path: 'recipe-ingredient-unknown.factorio.ts', text: unknown },
      host,
    );
    expect(unknownCompilation.pipelineDiagnostics[0]).toMatchObject({
      code: 'CP1002',
      span: {
        fileId: unknownCompilation.fileId,
        start: unknown.indexOf('part.ingredient(0)'),
        end: unknown.indexOf('part.ingredient(0)') + 'part.ingredient(0)'.length,
      },
    });
  });

  test('accepts direct and derived ingredient amounts as exact and operator Arithmetic numeric inputs', async () => {
    const { prototypes } = await recipeProvider({ fractionalWater: true });
    const host = sourceHost(prototypes);
    const declarations = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const scale = Param.number('Scale', 2, { variable: 'scale' });
const gain = recipe.ingredient(0).amount * scale + 3;
const direct = recipe.ingredient(1).amount;`;
    const operator = compileSourceProgram(
      {
        path: 'recipe-ingredient-arithmetic-operator.factorio.ts',
        text: `${declarations}
output += input[A] + gain;
output += direct + input[B];`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'recipe-ingredient-arithmetic-exact.factorio.ts',
        text: `${declarations}
output += Arithmetic({ left: input[A], operation: 'add', right: gain, output: A });
output += Arithmetic({ left: direct, operation: 'add', right: input[B], output: B });`,
      },
      host,
    );

    expect(operator.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    const operatorBound = arithmeticConfigurations(bindSourceCompilationCircuit(operator));
    const exactBound = arithmeticConfigurations(bindSourceCompilationCircuit(exact));
    expect(operatorBound).toEqual(exactBound);
    expect(operatorBound).toHaveLength(2);
    expect(operatorBound[0]!.right).toEqual({ kind: 'constant', value: 9 });
    expect(operatorBound[1]!.left).toEqual({ kind: 'constant', value: 4 });
    const scaleParameter = listSourceCompilationParameters(operator).find(
      ({ label }) => label === 'Scale',
    )!.parameter;
    const rebound = arithmeticConfigurations(
      bindSourceCompilationCircuit(operator, [{ parameter: scaleParameter, value: 4 }]),
    );
    expect(rebound[0]!.right).toEqual({ kind: 'constant', value: 15 });
  });

  test('uses direct and derived ingredient roots in one-device Decider thresholds and both count branches', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const host = sourceHost(prototypes);
    const forms = [
      [
        'exact',
        (condition: string) =>
          `output += Decider({ condition: ${condition}, outputs: [count * A], elseOutputs: [otherCount * A] });`,
      ],
      [
        'fluent',
        (condition: string) => `output += when(${condition}).then(count * A).else(otherCount * A);`,
      ],
      ['IF', (condition: string) => `output += IF(${condition}, count * A, otherCount * A);`],
    ] as const;
    const configurations: Array<{
      readonly form: string;
      readonly threshold: string;
      readonly condition: unknown;
      readonly outputs: unknown;
      readonly elseOutputs: unknown;
    }> = [];

    for (const thresholdKind of ['direct', 'derived'] as const) {
      for (const [form, makeOutput] of forms) {
        const threshold = thresholdKind === 'direct' ? 'direct' : 'limit';
        const count = thresholdKind === 'direct' ? 'direct' : 'limit';
        const condition =
          form === 'IF' && thresholdKind === 'direct'
            ? `${threshold} < input[A]`
            : `input[A] > ${threshold}`;
        const compilation = compileSourceProgram(
          {
            path: `recipe-amount-decider-${thresholdKind}-${form}.factorio.ts`,
            text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const direct = recipe.ingredient(2).amount;
const limit = direct * 2 + 3;
const count = ${count};
const otherCount = recipe.ingredient(0).amount;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
${makeOutput(condition)}`,
          },
          host,
        );
        expect(compilation.pipelineDiagnostics, `${thresholdKind} ${form}`).toEqual([]);
        const bound = bindSourceCompilationCircuit(compilation);
        const deciders = bound.plan.producers.filter(({ kind }) => kind === 'decider');
        expect(deciders, `${thresholdKind} ${form} device count`).toHaveLength(1);
        expect(bound.plan.producers, `${thresholdKind} ${form} producer count`).toHaveLength(1);
        const decider = deciders[0];
        if (decider?.kind !== 'decider') throw new Error('Expected a Decider producer.');
        configurations.push({
          form,
          threshold: thresholdKind,
          condition: decider.condition,
          outputs: decider.outputs,
          elseOutputs: decider.elseOutputs,
        });
        expect(decider.condition).toMatchObject({ constant: thresholdKind === 'direct' ? 2 : 7 });
        expect(decider.outputs).toMatchObject([
          { kind: 'signal-constant', value: thresholdKind === 'direct' ? 2 : 7 },
        ]);
        expect(decider.elseOutputs).toMatchObject([{ kind: 'signal-constant', value: 1 }]);
      }
    }

    for (const thresholdKind of ['direct', 'derived'] as const) {
      const signatures = configurations
        .filter(({ threshold }) => threshold === thresholdKind)
        .map(({ condition, outputs, elseOutputs }) => ({ condition, outputs, elseOutputs }));
      expect(signatures[1]).toEqual(signatures[0]);
      expect(signatures[2]).toEqual(signatures[0]);
    }
  });

  test('resolves Selector amount indices and keeps final originals for fluid and absent roots', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    let executions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'selector-recipe-amount-indices.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const fluidRecipe = Param.signal('Fluid recipe', Signal('item', 'sulfuric-acid'));
const absentRecipe = Param.signal('Absent recipe', Signal('item', 'iron-gear-wheel'));
const sharedRecipe = Param.signal('Shared recipe', Signal('item', 'steel-plate'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const offset = Param.number('Offset', 3, { variable: 'offset' });
const direct = recipe.ingredient(2).amount;
const derived = direct * scale + offset;
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'select', index: direct });
output += Selector({ input, operation: 'select', index: derived });
output += Selector({ input, operation: 'select', index: fluidRecipe.ingredient(2).amount * scale + offset });
output += Selector({ input, operation: 'select', index: absentRecipe.ingredient(2).amount });
output += Selector({ input, operation: 'select', index: sharedRecipe.ingredient(2).signal });
output += Selector({ input, operation: 'select', index: sharedRecipe.ingredient(2).amount });`,
      },
      sourceHost(prototypes),
      [],
      (stage) => {
        if (stage === 'execute') executions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(executions).toBe(1);
    const defaultBound = bindSourceCompilationCircuit(compilation);
    const indices = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
      bound.resolvedCircuit.ir.producers
        .filter((producer) => producer.kind === 'selector')
        .map((producer) =>
          producer.kind === 'selector' && producer.config.operation === 'select'
            ? producer.config.index
            : undefined,
        );
    const defaults = indices(defaultBound);
    expect(defaults).toHaveLength(6);
    expect(defaults.slice(0, 2)).toEqual([2, 7]);
    expect(defaults[2]).toEqual(expect.any(Number));
    expect(defaults[2]).not.toBe(203);
    expect(defaults[3]).toEqual(expect.any(Number));
    expect(defaults[4]).toBe(0);
    expect(defaults[5]).toEqual(expect.any(Number));
    expect(defaults[5]).not.toBe(0);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Selector ingredient amount indices',
      maxDeciderConditionRows: 1024,
    });
    const nativeIds = (native.parameters ?? []).filter((parameter) => parameter.type === 'id');
    const ingredientIds = nativeIds.filter((parameter) => 'ingredient-of' in parameter);
    expect(ingredientIds).toHaveLength(3);
    expect(ingredientIds.every((parameter) => parameter['ingredient-of'] === 'parameter-3')).toBe(
      true,
    );
    expect(native.parameters).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p0_i3', dependent: true }),
    );
    expect(native.parameters).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p2_i3', dependent: true }),
    );
    expect(native.entities).toHaveLength(6);

    const declarations = listSourceCompilationParameters(compilation);
    const byLabel = new Map(declarations.map((declaration) => [declaration.label, declaration]));
    const itemBound = bindSourceCompilationCircuit(compilation, [
      { parameter: byLabel.get('Fluid recipe')!.parameter, value: signal('item', 'engine-unit') },
      {
        parameter: byLabel.get('Absent recipe')!.parameter,
        value: signal('item', 'iron-gear-wheel'),
      },
    ]);
    const itemIndices = indices(itemBound);
    expect(itemIndices.slice(0, 4)).toEqual([2, 7, 7, defaults[3]]);
    expect(itemIndices.slice(4)).toEqual([0, defaults[5]]);

    const unresolvedRecipeIndices = indices(
      bindSourceCompilationCircuit(compilation, [
        { parameter: byLabel.get('Recipe')!.parameter, value: signal('item', 'sulfuric-acid') },
      ]),
    );
    const fluidBound = bindSourceCompilationCircuit(compilation, [
      { parameter: byLabel.get('Recipe')!.parameter, value: signal('item', 'sulfuric-acid') },
      { parameter: byLabel.get('Fluid recipe')!.parameter, value: signal('item', 'sulfuric-acid') },
    ]);
    const fluidIndices = indices(fluidBound);
    expect(fluidIndices.slice(0, 2)).toEqual(unresolvedRecipeIndices.slice(0, 2));
    expect(fluidIndices[2]).toBe(defaults[2]);
    expect(fluidIndices[4]).toBe(0);
    expect(fluidIndices[5]).toBe(defaults[5]);
    expect(
      indices(
        bindSourceCompilationCircuit(compilation, [
          { parameter: byLabel.get('Recipe')!.parameter, value: signal('virtual', 'signal-A') },
        ]),
      ).slice(0, 2),
    ).toEqual(unresolvedRecipeIndices.slice(0, 2));
    expect(indices(bindSourceCompilationCircuit(compilation))).toEqual(defaults);
    expect(bindSourceCompilationCircuit(compilation).plan.producers).toHaveLength(6);
    expect(executions).toBe(1);
  });

  test('supports default-free Selector amount expressions without turning the placeholder into a quantity', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    let executions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'selector-default-free-recipe-amount.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'select', index: recipe.ingredient(2).amount * 2 + 3 });`,
      },
      sourceHost(prototypes),
      [],
      (stage) => {
        if (stage === 'execute') executions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    expect(executions).toBe(1);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Default-free Selector ingredient amount expression',
      maxDeciderConditionRows: 1024,
    });
    const ids = (native.parameters ?? []).filter((parameter) => parameter.type === 'id');
    expect(ids).toHaveLength(1);
    expect(ids.every((parameter) => !('ingredient-of' in parameter))).toBe(true);
    const original = native.parameters?.find(
      (parameter) =>
        parameter.type === 'number' &&
        typeof parameter.formula === 'string' &&
        parameter.formula.includes('p0_i3'),
    );
    if (original?.type !== 'number') throw new Error('Missing Selector expression original.');
    const selectorIndex = (bound: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const selector = bound.resolvedCircuit.ir.producers.find(
        (producer) => producer.kind === 'selector',
      );
      if (selector?.kind !== 'selector' || selector.config.operation !== 'select') {
        throw new Error('Missing Selector configuration.');
      }
      return selector.config.index;
    };
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const unresolvedBinding = [{ parameter: recipe, value: signal('item', 'concrete') }];
    expect(selectorIndex(bindSourceCompilationCircuit(compilation, unresolvedBinding))).toBe(
      Number(original.number),
    );
    expect(
      selectorIndex(
        bindSourceCompilationCircuit(compilation, [
          {
            parameter: recipe,
            value: signal('item', 'engine-unit'),
          },
        ]),
      ),
    ).toBe(7);
    expect(selectorIndex(bindSourceCompilationCircuit(compilation, unresolvedBinding))).toBe(
      Number(original.number),
    );
    expect(executions).toBe(1);
  });

  test('shares one amount original across Constant, Arithmetic, Decider, and Selector', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const nativeProvenance = JSON.parse(
      readFileSync(
        new URL(
          '../../compiler/src/fixtures/native-parameter-matrix-placed.provenance.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      quantityObservations: readonly {
        readonly recipe: string;
        readonly variant: string;
        readonly original: number;
        readonly observed: number;
      }[];
    };
    const capturedItemDirect = nativeProvenance.quantityObservations.find(
      ({ recipe, variant }) => recipe === 'engine-unit' && variant === 'direct',
    );
    expect(capturedItemDirect).toMatchObject({ original: 3, observed: 2 });
    if (capturedItemDirect === undefined) throw new Error('Missing native item-quantity evidence.');
    const compilation = compileSourceProgram(
      {
        path: 'selector-shared-recipe-amount-original.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const amount = recipe.ingredient(2).amount;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: recipe.ingredient(2).signal, value: amount }] }] });
output += input[A] + amount;
output += when(input[A] > amount).then(amount * A);
output += Selector({ input, operation: 'select', index: amount });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Shared recipe amount original across producer families',
      maxDeciderConditionRows: 1024,
    });
    const originals = (native.parameters ?? []).filter(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i3',
    );
    expect(originals).toHaveLength(1);
    const original = Number(originals[0]!.type === 'number' ? originals[0]!.number : NaN);

    const familyValues = (bound: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const producers = bound.resolvedCircuit.ir.producers;
      const constant = producers.find((producer) => producer.kind === 'constant');
      const arithmetic = producers.find((producer) => producer.kind === 'arithmetic');
      const decider = producers.find((producer) => producer.kind === 'decider');
      const selector = producers.find((producer) => producer.kind === 'selector');
      if (
        constant?.kind !== 'constant' ||
        arithmetic?.kind !== 'arithmetic' ||
        decider?.kind !== 'decider' ||
        selector?.kind !== 'selector' ||
        selector.config.operation !== 'select'
      ) {
        throw new Error('Expected all four amount-consuming producer families.');
      }
      return {
        constant: constant.config.configuration?.sections[0]?.filters ?? [],
        arithmetic:
          arithmetic.config.right.kind === 'constant' ? arithmetic.config.right.value : NaN,
        decider:
          decider.config.condition.kind === 'compare'
            ? decider.config.condition.right.kind === 'constant'
              ? decider.config.condition.right.value
              : NaN
            : NaN,
        selector: selector.config.index,
      };
    };
    expect(familyValues(bindSourceCompilationCircuit(compilation))).toEqual({
      constant: [{ signal: signal('item', 'pipe'), value: capturedItemDirect.observed }],
      arithmetic: capturedItemDirect.observed,
      decider: capturedItemDirect.observed,
      selector: capturedItemDirect.observed,
    });
    const absent = familyValues(
      bindSourceCompilationCircuit(compilation, [
        {
          parameter: listSourceCompilationParameters(compilation)[0]!.parameter,
          value: signal('item', 'iron-gear-wheel'),
        },
      ]),
    );
    expect(absent.constant).toEqual([]);
    expect(absent.arithmetic).toBe(original);
    expect(absent.decider).toBe(original);
    expect(absent.selector).toBe(original);
  });

  test('matches the captured item amount 2 and composed result 11 across shared source families', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const nativeProvenance = JSON.parse(
      readFileSync(
        new URL(
          '../../compiler/src/fixtures/native-parameter-matrix-placed.provenance.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      quantityObservations: readonly {
        readonly recipe: string;
        readonly variant: string;
        readonly original: number;
        readonly observed: number;
      }[];
    };
    const observedFor = (variant: string) =>
      nativeProvenance.quantityObservations.find(
        ({ recipe, variant: rowVariant }) => recipe === 'engine-unit' && rowVariant === variant,
      );
    const capturedDirect = observedFor('direct');
    const capturedComposed = observedFor('composed');
    expect(capturedDirect).toMatchObject({ observed: 2 });
    expect(capturedComposed).toMatchObject({ observed: 11 });
    if (capturedDirect === undefined || capturedComposed === undefined) {
      throw new Error('Missing captured direct or composed item amount observation.');
    }

    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'native-matrix-item-amount-conformance.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 4, { variable: 'x' });
const direct = recipe.ingredient(2).amount;
const composed = direct * scale + 3;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(2).signal, value: direct },
  { signal: A, value: composed },
] }] });
output += input[A] + direct;
output += input[B] + composed;
output += when(input[A] > direct).then(direct * A).else(direct * B);
output += when(input[B] > composed).then(composed * A).else(composed * B);
output += Selector({ input, operation: 'select', index: direct });
output += Selector({ input, operation: 'select', index: composed });`,
      },
      sourceHost(prototypes),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const defaults = bindSourceCompilationCircuit(compilation);
    const declarations = listSourceCompilationParameters(compilation);
    const recipeParameter = declarations.find(({ label }) => label === 'Recipe')!.parameter;
    const scaleParameter = declarations.find(({ label }) => label === 'Scale')!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipeParameter, value: signal('item', 'engine-unit') },
      { parameter: scaleParameter, value: 4 },
    ]);
    const constants = configurationOf(bound).sections.flatMap(({ filters }) =>
      filters.map(({ signal: rowSignal, value }) => ({ signal: rowSignal, value })),
    );
    expect(constants).toEqual([
      { signal: signal('item', 'pipe'), value: capturedDirect.observed },
      { signal: signal('virtual', 'signal-A'), value: capturedComposed.observed },
    ]);

    const arithmeticValues = arithmeticConfigurations(bound).map(({ right }) =>
      right.kind === 'constant' ? right.value : NaN,
    );
    expect(arithmeticValues).toEqual([capturedDirect.observed, capturedComposed.observed]);
    const deciders = bound.plan.producers.filter((producer) => producer.kind === 'decider');
    expect(deciders).toHaveLength(2);
    expect(
      deciders.map((producer) => {
        if (producer.kind !== 'decider' || !('constant' in producer.condition)) {
          throw new Error('Expected one compare condition per captured Decider case.');
        }
        const threshold = producer.condition.constant;
        const thenOutput = producer.outputs?.[0] ?? producer.output;
        const elseOutput = producer.elseOutputs?.[0];
        return [
          threshold,
          thenOutput.kind === 'signal-constant' ? thenOutput.value : NaN,
          elseOutput?.kind === 'signal-constant' ? elseOutput.value : NaN,
        ];
      }),
    ).toEqual([
      [capturedDirect.observed, capturedDirect.observed, capturedDirect.observed],
      [capturedComposed.observed, capturedComposed.observed, capturedComposed.observed],
    ]);
    const selectorValues = bound.plan.producers.flatMap((producer) =>
      producer.kind === 'selector' && producer.operation === 'select' ? [producer.index] : [],
    );
    expect(selectorValues).toEqual([capturedDirect.observed, capturedComposed.observed]);
    expect(bound.plan.producers.map(({ kind }) => kind)).toEqual(
      defaults.plan.producers.map(({ kind }) => kind),
    );
    expect(bindSourceCompilationCircuit(compilation, [])).toEqual(defaults);
    expect(sourceExecutions).toBe(1);
  });

  test.each([
    [
      'Section multiplier',
      `output += Constant({ sections: [{ multiplier: recipe.ingredient(2).amount, filters: [{ signal: A, value: 1 }] }] });`,
    ],
  ])('keeps recipe amounts unsupported in %s slots with a source location', async (_slot, use) => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const text = `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
${use}`;
    const compilation = compileSourceProgram(
      { path: 'unsupported-recipe-amount-slot.factorio.ts', text },
      sourceHost(prototypes),
    );
    const diagnostic = compilation.pipelineDiagnostics[0];
    const amountStart = text.indexOf('recipe.ingredient(2).amount');

    expect(diagnostic).toMatchObject({
      severity: 'error',
      span: {
        fileId: compilation.fileId,
        start: expect.any(Number),
        end: expect.any(Number),
      },
    });
    expect(diagnostic!.span!.start).toBeLessThan(
      amountStart + 'recipe.ingredient(2).amount'.length,
    );
    expect(diagnostic!.span!.end).toBeGreaterThan(amountStart);
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test.each([
    ['JavaScript branch', 'if (recipe.ingredient(2).amount) {}'],
    ['JavaScript coercion', 'Boolean(recipe.ingredient(2).amount);'],
  ])('keeps a recipe amount out of %s with a source location', async (_context, use) => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const text = `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
${use}`;
    const compilation = compileSourceProgram(
      { path: 'recipe-amount-control-flow.factorio.ts', text },
      sourceHost(prototypes),
    );
    const diagnostic = compilation.pipelineDiagnostics[0];
    const amountStart = text.indexOf('recipe.ingredient(2).amount');

    expect(diagnostic).toMatchObject({
      severity: 'error',
      span: {
        fileId: compilation.fileId,
        start: expect.any(Number),
        end: expect.any(Number),
      },
    });
    expect(diagnostic!.span!.start).toBeLessThan(
      amountStart + 'recipe.ingredient(2).amount'.length,
    );
    expect(diagnostic!.span!.end).toBeGreaterThan(amountStart);
    expect(compilation.plan).toBeUndefined();
  });

  test('keeps an unrelated Selector valid when a Decider amount is unresolved', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'unresolved-decider-amount-with-selector.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('fluid', 'steam'));
const index = Param.number('Index', 0);
const amount = recipe.ingredient(2).amount;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += when(input[A] > amount).then(1 * A);
output += Selector({ input, operation: 'select', index });`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Unresolved amount with unrelated Selector',
      maxDeciderConditionRows: 1024,
    });
    const formula = native.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i3',
    );
    if (formula?.type !== 'number') throw new Error('Missing direct quantity original.');
    const defaults = bindSourceCompilationCircuit(compilation);
    expect(defaults.plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      condition: { constant: Number(formula.number) },
    });
    const recipe = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipe, value: signal('item', 'engine-unit') },
    ]);
    expect(bound.plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      condition: { constant: 2 },
    });
  });

  test('projects Decider ingredient thresholds and both count branches to shared native formulas', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'recipe-amount-decider-native-formulas.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const direct = recipe.ingredient(2).amount;
const derived = direct * scale + 3;
const absent = recipe.ingredient(3).amount * scale + 3;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: direct }] }] });
output += input[B] + derived;
output += when(((input[B] > direct) || (input[B] < derived)) && (input[B] > absent))
  .then(direct * A)
  .else(derived * A);`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Decider ingredient amount formulas',
      maxDeciderConditionRows: 1024,
    });
    const numberRows = (native.parameters ?? []).filter(
      (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
        parameter.type === 'number',
    );
    const directRows = numberRows.filter((parameter) => parameter.formula === 'p0_i3');
    expect(directRows).toHaveLength(1);
    const directOriginal = Number(directRows[0]!.number);
    const derivedRow = numberRows.find(
      (parameter) => parameter.formula === '((p0_i3 * scale) + 3)',
    );
    expect(derivedRow).toBeDefined();
    const derivedOriginal = Number(derivedRow?.number);
    expect(numberRows).toContainEqual(
      expect.objectContaining({
        type: 'number',
        formula: '((p0_i3 * scale) + 3)',
        dependent: true,
      }),
    );
    const absentRow = numberRows.find((parameter) => parameter.formula === '((p0_i4 * scale) + 3)');
    expect(absentRow).toBeDefined();
    expect(native.parameters?.filter(({ type }) => type === 'id')).toEqual([
      expect.objectContaining({ type: 'id', id: 'parameter-0', name: 'Recipe' }),
    ]);
    expect(native.entities).toHaveLength(3);

    const exported = emitNativeBlueprintJson(native).blueprint.entities.find(
      ({ name }) => name === 'decider-combinator',
    )!;
    const behavior = exported.control_behavior as {
      decider_conditions: {
        conditions: readonly { constant: number }[];
        outputs: readonly { constant: number }[];
        else_outputs: readonly { constant: number }[];
      };
    };
    expect(behavior.decider_conditions.conditions.map(({ constant }) => constant)).toEqual([
      directOriginal,
      Number(absentRow?.number),
      derivedOriginal,
      Number(absentRow?.number),
    ]);
    expect(behavior.decider_conditions.outputs.map(({ constant }) => constant)).toEqual([
      directOriginal,
    ]);
    expect(behavior.decider_conditions.else_outputs.map(({ constant }) => constant)).toEqual([
      derivedOriginal,
    ]);

    const recipeParameter = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Recipe',
    )!.parameter;
    const scaleParameter = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Scale',
    )!.parameter;
    const collectConstants = (condition: unknown): number[] => {
      if (condition === null || typeof condition !== 'object') return [];
      const record = condition as Record<string, unknown>;
      if (typeof record.constant === 'number') return [record.constant];
      return Array.isArray(record.conditions) ? record.conditions.flatMap(collectConstants) : [];
    };
    const deciderConstants = (pair: ReturnType<typeof bindSourceCompilationCircuit>): number[] => {
      const decider = pair.plan.producers.find(({ kind }) => kind === 'decider');
      if (decider?.kind !== 'decider') throw new Error('Expected one Decider producer.');
      return collectConstants(decider.condition);
    };
    expect(
      bindSourceCompilationCircuit(compilation).plan.producers.filter(
        ({ kind }) => kind === 'decider',
      ),
    ).toHaveLength(1);
    expect(deciderConstants(bindSourceCompilationCircuit(compilation))).toEqual([
      2,
      7,
      Number(absentRow?.number),
    ]);
    expect(
      deciderConstants(
        bindSourceCompilationCircuit(compilation, [{ parameter: scaleParameter, value: 4 }]),
      ),
    ).toEqual([2, 11, Number(absentRow?.number)]);
    expect(
      deciderConstants(
        bindSourceCompilationCircuit(compilation, [
          { parameter: recipeParameter, value: signal('fluid', 'steam') },
          { parameter: scaleParameter, value: 4 },
        ]),
      ),
    ).toEqual([directOriginal, derivedOriginal, Number(absentRow?.number)]);

    const defaultFree = compileSourceProgram(
      {
        path: 'recipe-amount-decider-native-formulas-default-free.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const direct = recipe.ingredient(2).amount;
const derived = direct * 2 + 3;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += when(input[A] > direct).then(direct * A).else(derived * A);`,
      },
      sourceHost(prototypes),
    );
    expect(defaultFree.pipelineDiagnostics).toEqual([]);
    expect(defaultFree.requiredParameterIds).toEqual([0]);
    const defaultFreeNative = exportSourceCompilationNativeBlueprint(defaultFree, {
      label: 'Default-free Decider ingredient amount formula',
      maxDeciderConditionRows: 1024,
    });
    const freeDirect = defaultFreeNative.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i3',
    );
    if (freeDirect?.type !== 'number') {
      throw new Error('Missing default-free Decider direct amount original.');
    }
    const freeDirectOriginal = Number(freeDirect.number);
    const defaultFreeDeciders = (
      pair: ReturnType<typeof bindSourceCompilationCircuit>,
    ): number[] => {
      const decider = pair.plan.producers.find(({ kind }) => kind === 'decider');
      if (decider?.kind !== 'decider') throw new Error('Expected a default-free Decider.');
      return collectConstants(decider.condition);
    };
    const freeRecipe = listSourceCompilationParameters(defaultFree).find(
      ({ label }) => label === 'Recipe',
    )!.parameter;
    expect(
      defaultFreeDeciders(
        bindSourceCompilationCircuit(defaultFree, [
          { parameter: freeRecipe, value: signal('item', 'engine-unit') },
        ]),
      ),
    ).toEqual([2]);
    expect(
      defaultFreeDeciders(
        bindSourceCompilationCircuit(defaultFree, [
          { parameter: freeRecipe, value: signal('fluid', 'steam') },
        ]),
      ),
    ).toEqual([freeDirectOriginal]);
    expect(() => bindSourceCompilationCircuit(defaultFree)).toThrow(/requires an explicit binding/);
  });

  test('executes the documented fluent and exact Decider ingredient examples', async () => {
    const page = readFileSync(new URL('../../../docs/api/decider.md', import.meta.url), 'utf8');
    const section = page.match(
      /^## Recipe ingredient amounts in thresholds and counts\r?\n([\s\S]*?)(?=^#{2,3} |$(?![\s\S]))/m,
    )?.[1];
    if (section === undefined) throw new Error('Missing Decider recipe amount documentation.');
    const examples = [...section.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map((match) => match[1]!);
    if (examples.length !== 2) {
      throw new Error('Expected fluent and exact Decider recipe amount examples.');
    }
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilations = examples.map((text, index) =>
      compileSourceProgram(
        { path: `documented-decider-recipe-amount-${index}.factorio.ts`, text },
        sourceHost(prototypes),
      ),
    );
    for (const compilation of compilations) {
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const bound = bindSourceCompilationCircuit(compilation);
      expect(bound.plan.producers).toHaveLength(1);
      expect(bound.plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(1);
      expect(bound.plan.producers[0]).toMatchObject({
        kind: 'decider',
        condition: { constant: 7 },
        outputs: [{ kind: 'signal-constant', value: 2 }],
        elseOutputs: [{ kind: 'signal-constant', value: 7 }],
      });
    }
    const parameterRows = compilations.map((compilation) => {
      const native = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Documented Decider recipe amounts',
        maxDeciderConditionRows: 1024,
      });
      const rows = (native.parameters ?? []).filter(
        (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
          parameter.type === 'number',
      );
      const direct = rows.find((parameter) => parameter.formula === 'p0_i3');
      const derived = rows.find(
        (parameter) =>
          parameter.formula?.includes('p0_i3') === true && parameter.formula !== 'p0_i3',
      );
      if (direct === undefined || derived === undefined) {
        throw new Error('Missing documented Decider native amount formulas.');
      }
      return { direct: Number(direct.number), derived: Number(derived.number) };
    });
    expect(parameterRows[1]).toEqual(parameterRows[0]);
    for (const [index, compilation] of compilations.entries()) {
      const recipe = listSourceCompilationParameters(compilation).find(
        ({ label }) => label === 'Recipe',
      )!.parameter;
      const fluid = bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('fluid', 'steam') },
      ]);
      expect(fluid.plan.producers[0]).toMatchObject({
        kind: 'decider',
        condition: { constant: parameterRows[index]!.derived },
        outputs: [{ kind: 'signal-constant', value: parameterRows[index]!.direct }],
        elseOutputs: [{ kind: 'signal-constant', value: parameterRows[index]!.derived }],
      });
    }
  });

  test('keeps same-label amount parents distinct across fixed-quality and wildcard Decider rows', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'decider-same-label-recipe-amount-parents.factorio.ts',
        text: `const first = Param.signal('Recipe', Signal('item', 'engine-unit'));
const second = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const channel = Param.signal('Channel', Signal('virtual', 'signal-A')).withQuality('legendary');
const direct = first.ingredient(0).amount;
const next = second.ingredient(0).amount + 5;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({
  condition: input[A] > direct,
  outputs: [direct * channel, next * ANYTHING, next * EVERYTHING],
  elseOutputs: [ALL * next],
});`,
      },
      sourceHost(prototypes),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declarations = listSourceCompilationParameters(compilation);
    const recipeParameters = declarations.filter(({ label }) => label === 'Recipe');
    expect(recipeParameters).toHaveLength(2);
    const defaults = bindSourceCompilationCircuit(compilation);
    expect(defaults.plan.producers).toHaveLength(1);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'decider',
      condition: { constant: 1 },
      outputs: [
        {
          kind: 'signal-constant',
          signal: signal('virtual', 'signal-A', 'legendary'),
          value: 1,
        },
        { kind: 'wildcard-constant', wildcard: 'anything', value: 7 },
        { kind: 'wildcard-constant', wildcard: 'everything', value: 7 },
      ],
      elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 7 }],
    });

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Same-label Decider amount parents',
      maxDeciderConditionRows: 1024,
    });
    expect(native.entities).toHaveLength(1);
    const nativeIds =
      native.parameters?.filter(
        (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'id' }> =>
          parameter.type === 'id',
      ) ?? [];
    expect(nativeIds.map(({ id }) => id)).toEqual(['parameter-0', 'parameter-1', 'parameter-2']);
    expect(nativeIds.every((parameter) => !('ingredient-of' in parameter))).toBe(true);
    const numberRows = (native.parameters ?? []).filter(
      (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
        parameter.type === 'number',
    );
    expect(numberRows).toContainEqual(
      expect.objectContaining({ type: 'number', formula: 'p0_i1', dependent: true }),
    );
    expect(numberRows).toContainEqual(
      expect.objectContaining({ type: 'number', formula: '(p1_i1 + 5)', dependent: true }),
    );
    const nativeOutput = emitNativeBlueprintJson(native).blueprint.entities[0]!
      .control_behavior as {
      decider_conditions: {
        outputs: readonly { signal: { name: string; quality?: string } }[];
      };
    };
    expect(nativeOutput.decider_conditions.outputs[0]).toMatchObject({
      signal: { name: 'parameter-2', quality: 'legendary' },
    });

    const rebound = bindSourceCompilationCircuit(compilation, [
      { parameter: recipeParameters[0]!.parameter, value: signal('item', 'iron-gear-wheel') },
      { parameter: recipeParameters[1]!.parameter, value: signal('item', 'engine-unit') },
    ]);
    expect(rebound.plan.producers[0]).toMatchObject({
      condition: { constant: 2 },
      outputs: [
        { kind: 'signal-constant', signal: signal('virtual', 'signal-A', 'legendary'), value: 2 },
        { kind: 'wildcard-constant', wildcard: 'anything', value: 6 },
        { kind: 'wildcard-constant', wildcard: 'everything', value: 6 },
      ],
      elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 6 }],
    });
    expect(bindSourceCompilationCircuit(compilation, [])).toEqual(defaults);
    expect(sourceExecutions).toBe(1);
  });

  test('keeps Arithmetic ingredient formulas and final originals across item, fluid, and absent binds', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const host = sourceHost(prototypes);
    const declarations = `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const E = Signal('virtual', 'signal-E');
const direct = recipe.ingredient(2).amount;
const derived = recipe.ingredient(2).amount * scale + 3;
const absent = recipe.ingredient(3).amount * scale + 3;`;
    const operator = compileSourceProgram(
      {
        path: 'arithmetic-recipe-amount-operator.factorio.ts',
        text: `${declarations}
output += input[A] + direct;
output += derived + input[B];
output += input[C] + derived;
output += direct + input[D];
output += input[E] + absent;`,
      },
      host,
    );
    const exact = compileSourceProgram(
      {
        path: 'arithmetic-recipe-amount-exact.factorio.ts',
        text: `${declarations}
output += Arithmetic({ left: input[A], operation: 'add', right: direct, output: A });
output += Arithmetic({ left: derived, operation: 'add', right: input[B], output: B });
output += Arithmetic({ left: input[C], operation: 'add', right: derived, output: C });
output += Arithmetic({ left: direct, operation: 'add', right: input[D], output: D });
output += Arithmetic({ left: input[E], operation: 'add', right: absent, output: E });`,
      },
      host,
    );
    expect(operator.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);

    const operatorArtifact = structuredClone(sourceCompilationArtifact(operator));
    const operatorDefaultBound = bindSourceCompilationCircuit(operator);
    const operatorDefaults = arithmeticConfigurations(operatorDefaultBound);
    const exactDefaults = arithmeticConfigurations(bindSourceCompilationCircuit(exact));
    expect(operatorDefaults).toEqual(exactDefaults);
    expect(operatorDefaults).toHaveLength(5);
    expect(operatorDefaults.map(({ output }) => output)).toEqual(
      ['A', 'B', 'C', 'D', 'E'].map((name) => ({
        kind: 'signal',
        signal: signal('virtual', `signal-${name}`),
      })),
    );
    expect(operatorDefaults[0]!.right).toEqual({ kind: 'constant', value: 2 });
    expect(operatorDefaults[1]!.left).toEqual({ kind: 'constant', value: 7 });
    expect(operatorDefaults[2]!.right).toEqual({ kind: 'constant', value: 7 });
    expect(operatorDefaults[3]!.left).toEqual({ kind: 'constant', value: 2 });

    const native = exportSourceCompilationNativeBlueprint(operator, {
      label: 'Arithmetic ingredient amount formulas',
      maxDeciderConditionRows: 1024,
    });
    const exactNative = exportSourceCompilationNativeBlueprint(exact, {
      label: 'Exact Arithmetic ingredient amount formulas',
      maxDeciderConditionRows: 1024,
    });
    expect(native.entities).toHaveLength(5);
    expect(exactNative.parameters).toEqual(native.parameters);
    const arithmeticFields = (blueprint: typeof native) =>
      blueprint.entities.map(
        (entity) =>
          (
            entity.native.control_behavior as {
              readonly arithmetic_conditions?: Readonly<Record<string, unknown>>;
            }
          ).arithmetic_conditions,
      );
    expect(arithmeticFields(exactNative)).toEqual(arithmeticFields(native));
    const numberRows = (native.parameters ?? []).filter(
      (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
        parameter.type === 'number',
    );
    const originalFor = (predicate: (formula: string) => boolean): number => {
      const row = numberRows.find(
        (parameter) => typeof parameter.formula === 'string' && predicate(parameter.formula),
      );
      if (row === undefined) throw new Error('Missing native Arithmetic formula original.');
      return Number(row.number);
    };
    const directOriginal = originalFor((formula) => formula === 'p0_i3');
    const derivedOriginal = originalFor(
      (formula) => formula.includes('p0_i3') && formula.includes('scale'),
    );
    const absentOriginal = originalFor(
      (formula) => formula.includes('p0_i4') && formula.includes('scale'),
    );
    expect(operatorDefaults[4]!.right).toEqual({ kind: 'constant', value: absentOriginal });
    expect(new Set([directOriginal, derivedOriginal, absentOriginal]).size).toBe(3);
    expect(arithmeticFields(native)[0]).toMatchObject({ second_constant: directOriginal });
    expect(arithmeticFields(native)[1]).toMatchObject({ first_constant: derivedOriginal });
    expect(arithmeticFields(native)[2]).toMatchObject({ second_constant: derivedOriginal });
    expect(arithmeticFields(native)[3]).toMatchObject({ first_constant: directOriginal });
    expect(arithmeticFields(native)[4]).toMatchObject({ second_constant: absentOriginal });

    const recipe = listSourceCompilationParameters(operator).find(
      ({ label }) => label === 'Recipe',
    )!.parameter;
    const scale = listSourceCompilationParameters(operator).find(
      ({ label }) => label === 'Scale',
    )!.parameter;
    const fluidAndRebound = arithmeticConfigurations(
      bindSourceCompilationCircuit(operator, [
        { parameter: recipe, value: signal('item', 'concrete') },
        { parameter: scale, value: 4 },
      ]),
    );
    const exactFluidAndRebound = arithmeticConfigurations(
      bindSourceCompilationCircuit(exact, [
        {
          parameter: listSourceCompilationParameters(exact).find(({ label }) => label === 'Recipe')!
            .parameter,
          value: signal('item', 'concrete'),
        },
        {
          parameter: listSourceCompilationParameters(exact).find(({ label }) => label === 'Scale')!
            .parameter,
          value: 4,
        },
      ]),
    );
    expect(fluidAndRebound).toEqual(exactFluidAndRebound);
    expect(fluidAndRebound[0]!.right).toEqual({ kind: 'constant', value: directOriginal });
    expect(fluidAndRebound[1]!.left).toEqual({ kind: 'constant', value: derivedOriginal });
    expect(fluidAndRebound[2]!.right).toEqual({ kind: 'constant', value: derivedOriginal });
    expect(fluidAndRebound[3]!.left).toEqual({ kind: 'constant', value: directOriginal });
    expect(fluidAndRebound[4]!.right).toEqual({ kind: 'constant', value: absentOriginal });
    const topology = (bound: ReturnType<typeof bindSourceCompilationCircuit>) => ({
      networks: bound.plan.networks,
      producers: bound.plan.producers.map(({ kind, entityId, debugCaptureIds, instancePath }) => ({
        kind,
        entityId,
        debugCaptureIds,
        instancePath,
      })),
    });
    expect(
      topology(
        bindSourceCompilationCircuit(operator, [
          { parameter: recipe, value: signal('item', 'concrete') },
          { parameter: scale, value: 4 },
        ]),
      ),
    ).toEqual(topology(operatorDefaultBound));

    const itemAndRebound = arithmeticConfigurations(
      bindSourceCompilationCircuit(operator, [{ parameter: scale, value: 4 }]),
    );
    expect(itemAndRebound[1]!.left).toEqual({ kind: 'constant', value: 11 });
    expect(itemAndRebound[2]!.right).toEqual({ kind: 'constant', value: 11 });
    expect(itemAndRebound[4]!.right).toEqual({ kind: 'constant', value: absentOriginal });
    expect(sourceCompilationArtifact(operator)).toEqual(operatorArtifact);
  });

  test('reserves automatic numbers and literal slots before Arithmetic amount originals', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'arithmetic-ingredient-automatic-collisions.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'concrete'));
const automatic = Param.number('Automatic');
const reserved = Param.number('Reserved', 3);
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const direct = recipe.ingredient(2).amount;
const derived = direct * automatic + reserved;
output += input[A] + direct;
output += derived + input[B];
output += input[C] + 3;`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declarations = listSourceCompilationParameters(compilation);
    const automatic = declarations.find(({ label }) => label === 'Automatic');
    if (typeof automatic?.defaultValue !== 'number') {
      throw new Error('Missing automatic Arithmetic Number default.');
    }
    const artifact = structuredClone(sourceCompilationArtifact(compilation));
    const defaults = bindSourceCompilationCircuit(compilation);
    const defaultOperands = arithmeticConfigurations(defaults);
    const directOriginal = defaultOperands[0]!.right;
    const expressionOriginal = defaultOperands[1]!.left;
    if (directOriginal.kind !== 'constant' || expressionOriginal.kind !== 'constant') {
      throw new Error('Expected direct and derived Arithmetic numeric roots.');
    }
    const itemBound = bindSourceCompilationCircuit(compilation, [
      {
        parameter: declarations.find(({ label }) => label === 'Recipe')!.parameter,
        value: signal('item', 'engine-unit'),
      },
      { parameter: automatic.parameter, value: 4 },
    ]);
    const itemOperands = arithmeticConfigurations(itemBound);
    expect(itemOperands[0]!.right).toEqual({ kind: 'constant', value: 2 });
    expect(itemOperands[1]!.left).toEqual({ kind: 'constant', value: 11 });
    expect(itemOperands[2]!.right).toEqual({ kind: 'constant', value: 3 });
    expect(
      new Set([
        automatic.defaultValue,
        3,
        2 * automatic.defaultValue + 3,
        directOriginal.value,
        expressionOriginal.value,
      ]).size,
    ).toBe(5);

    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(
      itemBound.plan.producers.map(({ kind, entityId, instancePath }) => ({
        kind,
        entityId,
        instancePath,
      })),
    ).toEqual(
      defaults.plan.producers.map(({ kind, entityId, instancePath }) => ({
        kind,
        entityId,
        instancePath,
      })),
    );
  });

  test.each([false, true])(
    'keeps default-free ingredient Signal placeholders separate from Arithmetic quantity resolution (direct amount: %s)',
    async (hasDirectAmount) => {
      const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
      const compilation = compileSourceProgram(
        {
          path: 'default-free-shared-ingredient-signal-and-amount.factorio.ts',
          text: `const recipe = Param.signal('Recipe');
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const part = recipe.ingredient(2);
output += Constant({ sections: [{ filters: [{ signal: part.signal, value: 1 }] }] });
output += input[A] + (part.amount * 2 + 3);
${hasDirectAmount ? 'output += input[A] + part.amount;' : ''}`,
        },
        sourceHost(prototypes),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const native = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Shared ingredient Signal and amount',
        maxDeciderConditionRows: 1024,
      });
      expect(native.entities).toHaveLength(hasDirectAmount ? 3 : 2);
      const formula = native.parameters?.find(
        (parameter) => parameter.type === 'number' && parameter.formula?.includes(' + 3)') === true,
      );
      if (formula?.type !== 'number')
        throw new Error('Missing final quantity expression original.');
      const recipe = listSourceCompilationParameters(compilation).find(
        ({ label }) => label === 'Recipe',
      )!.parameter;
      const bound = arithmeticConfigurations(
        bindSourceCompilationCircuit(compilation, [
          { parameter: recipe, value: signal('item', 'engine-unit') },
        ]),
      );
      expect(bound[0]!.right).toEqual({ kind: 'constant', value: 7 });
    },
  );

  test('binds and exports default-free Arithmetic ingredient roots', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'arithmetic-recipe-amount-default-free.factorio.ts',
        text: `const recipe = Param.signal('Recipe');
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const direct = recipe.ingredient(2).amount;
const derived = recipe.ingredient(2).amount * 2 + 3;
output += input[A] + direct;
output += derived + input[B];`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Default-free Arithmetic ingredient roots',
      maxDeciderConditionRows: 1024,
    });
    expect(native.entities).toHaveLength(2);
    expect(
      native.parameters?.some(
        (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i3',
      ),
    ).toBe(true);
    expect(
      native.parameters?.some(
        (parameter) =>
          parameter.type === 'number' &&
          parameter.dependent === true &&
          parameter.formula?.includes('p0_i3') === true &&
          parameter.formula !== 'p0_i3',
      ),
    ).toBe(true);

    const recipe = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Recipe',
    )!.parameter;
    const itemBound = arithmeticConfigurations(
      bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('item', 'engine-unit') },
      ]),
    );
    expect(
      itemBound.map(({ left, right }) =>
        left.kind === 'constant' ? left.value : right.kind === 'constant' ? right.value : undefined,
      ),
    ).toEqual([2, 7]);

    const directRow = native.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i3',
    );
    if (directRow?.type !== 'number') throw new Error('Missing default-free direct original.');
    const directOriginal = Number(directRow.number);
    const expressionRow = native.parameters?.find(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.dependent === true &&
        parameter.formula?.includes('p0_i3') === true &&
        parameter.formula !== 'p0_i3',
    );
    if (expressionRow?.type !== 'number') throw new Error('Missing default-free final original.');
    const expressionOriginal = Number(expressionRow.number);
    const fluidBound = arithmeticConfigurations(
      bindSourceCompilationCircuit(compilation, [
        { parameter: recipe, value: signal('item', 'concrete') },
      ]),
    );
    expect(fluidBound[0]!.right).toEqual({ kind: 'constant', value: directOriginal });
    expect(fluidBound[1]!.left).toEqual({ kind: 'constant', value: expressionOriginal });
  });

  test('shares amount roots with Constant and resolves them when Constant rows are omitted', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileSourceProgram(
      {
        path: 'shared-constant-arithmetic-ingredient-roots.factorio.ts',
        text: `const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const input = new Network();
const output = new Network();
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const direct = recipe.ingredient(2).amount;
const derived = direct * scale + 3;
output += Constant({ sections: [{ filters: [{
  signal: recipe.ingredient(2).signal,
  value: direct
}] }] });
output += Constant({ sections: [{ filters: [{
  signal: recipe.ingredient(2).signal,
  value: derived
}] }] });
output += input[A] + direct;
output += derived + input[B];`,
      },
      sourceHost(prototypes),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Shared Constant and Arithmetic ingredient roots',
      maxDeciderConditionRows: 1024,
    });
    const rows = (native.parameters ?? []).filter(
      (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
        parameter.type === 'number',
    );
    const directRow = rows.find((parameter) => parameter.formula === 'p0_i3');
    const expressionRow = rows.find(
      (parameter) =>
        parameter.formula?.includes('p0_i3') === true && parameter.formula.includes('scale'),
    );
    if (directRow === undefined || expressionRow === undefined) {
      throw new Error('Missing shared direct or expression native original.');
    }
    expect(rows.filter((parameter) => parameter.formula === 'p0_i3')).toHaveLength(1);
    expect(
      rows.filter(
        (parameter) =>
          parameter.formula?.includes('p0_i3') === true && parameter.formula.includes('scale'),
      ),
    ).toHaveLength(1);

    const defaults = bindSourceCompilationCircuit(compilation);
    const defaultConstants = defaults.plan.producers.flatMap((producer) =>
      producer.kind === 'constant' && producer.configuration !== undefined
        ? producer.configuration.sections.flatMap((section) => section.filters)
        : [],
    );
    expect(defaultConstants.map(({ value }) => value)).toEqual([2, 7]);
    const defaultArithmetic = arithmeticConfigurations(defaults);
    expect(
      defaultArithmetic.map(({ left, right }) =>
        left.kind === 'constant' ? left.value : right.kind === 'constant' ? right.value : undefined,
      ),
    ).toEqual([2, 7]);

    const absent = bindSourceCompilationCircuit(compilation, [
      {
        parameter: listSourceCompilationParameters(compilation).find(
          ({ label }) => label === 'Recipe',
        )!.parameter,
        value: signal('item', 'iron-gear-wheel'),
      },
    ]);
    const absentConstants = absent.plan.producers.flatMap((producer) =>
      producer.kind === 'constant' && producer.configuration !== undefined
        ? producer.configuration.sections.flatMap((section) => section.filters)
        : [],
    );
    expect(absentConstants).toEqual([]);
    const absentArithmetic = arithmeticConfigurations(absent);
    expect(absentArithmetic[0]!.right).toEqual({
      kind: 'constant',
      value: Number(directRow.number),
    });
    expect(absentArithmetic[1]!.left).toEqual({
      kind: 'constant',
      value: Number(expressionRow.number),
    });
  });

  test('executes the documented Arithmetic ingredient examples and their fallback rules', async () => {
    const page = readFileSync(new URL('../../../docs/api/arithmetic.md', import.meta.url), 'utf8');
    const section = page.match(
      /^## Recipe ingredient amounts in numeric operands\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/m,
    )?.[0];
    if (section === undefined) throw new Error('Missing documented Arithmetic amount section.');
    const examples = [...section.matchAll(/```typescript\r?\n([\s\S]*?)```/g)].map(
      ([, source]) => source!,
    );
    if (examples.length !== 2) throw new Error('Expected operator and exact Arithmetic examples.');
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const operator = compileSourceProgram(
      { path: 'documented-arithmetic-amount-operator.factorio.ts', text: examples[0]! },
      sourceHost(prototypes),
    );
    const exact = compileSourceProgram(
      { path: 'documented-arithmetic-amount-exact.factorio.ts', text: examples[1]! },
      sourceHost(prototypes),
    );
    expect(operator.pipelineDiagnostics).toEqual([]);
    expect(exact.pipelineDiagnostics).toEqual([]);
    expect(arithmeticConfigurations(bindSourceCompilationCircuit(operator))).toEqual(
      arithmeticConfigurations(bindSourceCompilationCircuit(exact)),
    );

    const native = exportSourceCompilationNativeBlueprint(operator, {
      label: 'Documented Arithmetic ingredient formulas',
      maxDeciderConditionRows: 1024,
    });
    expect(native.entities).toHaveLength(2);
    const nativeDocument = parseLosslessJson(JSON.stringify(emitNativeBlueprintJson(native)));
    const exchange = await encodeBlueprintExchange(nativeDocument);
    const decoded = await decodeBlueprintExchange(exchange);
    expect(stringifyLosslessJson(decoded)).toBe(stringifyLosslessJson(nativeDocument));
    const numberRows = (native.parameters ?? []).filter(
      (parameter): parameter is Extract<NativeBlueprintParameter, { type: 'number' }> =>
        parameter.type === 'number',
    );
    const directRow = numberRows.find((parameter) => parameter.formula === 'p0_i3');
    const expressionRow = numberRows.find(
      (parameter) =>
        parameter.formula?.includes('p0_i3') === true && parameter.formula.includes('scale'),
    );
    if (directRow === undefined || expressionRow === undefined) {
      throw new Error('Documented Arithmetic formulas were not exported.');
    }
    const expectedOriginals = [Number(directRow.number), Number(expressionRow.number)];
    const values = (
      compilation: ReturnType<typeof compileSourceProgram>,
      recipeValue: ReturnType<typeof signal>,
      scaleValue?: number,
    ) => {
      const declarations = listSourceCompilationParameters(compilation);
      const bindings = [
        {
          parameter: declarations.find(({ label }) => label === 'Recipe')!.parameter,
          value: recipeValue,
        },
        ...(scaleValue === undefined
          ? []
          : [
              {
                parameter: declarations.find(({ label }) => label === 'Scale')!.parameter,
                value: scaleValue,
              },
            ]),
      ];
      return arithmeticConfigurations(bindSourceCompilationCircuit(compilation, bindings)).map(
        ({ left, right }) =>
          left.kind === 'constant'
            ? left.value
            : right.kind === 'constant'
              ? right.value
              : undefined,
      );
    };
    expect(values(operator, signal('item', 'engine-unit'))).toEqual([2, 7]);
    expect(values(operator, signal('item', 'engine-unit'), 4)).toEqual([2, 11]);
    expect(values(operator, signal('item', 'concrete'), 4)).toEqual(expectedOriginals);
    expect(values(operator, signal('item', 'iron-gear-wheel'), 4)).toEqual(expectedOriginals);
    expect(values(exact, signal('item', 'concrete'), 4)).toEqual(expectedOriginals);
  });
});
