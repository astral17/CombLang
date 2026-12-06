import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  decodeBlueprintExchange,
  encodeBlueprintExchange,
  parseLosslessJson,
  stringifyLosslessJson,
} from '@comblang/blueprint';
import {
  createTrustedEntityReplayContext,
  generateBlueprintJson,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import { signal, SparseBus } from '@comblang/factorio';
import {
  evaluateDeciderCondition,
  evaluateSelector,
  type Comparator as SimulatorComparator,
  type DeciderCondition,
} from '@comblang/simulator';
import {
  loadPrototypeDatabase,
  type EntityPrototype,
  type PrototypeProvider,
} from '@comblang/prototypes';
import builtinPrototypeDatabase from '../../prototypes/generated/space-age-2.1.24.json';
import { emitNativeBlueprintJson } from '../../compiler/src/native-blueprint-emitter.js';
import { buildNativeBlueprintFcir } from '../../compiler/src/native-blueprint-projector.js';
import {
  BlueprintParameterError,
  inspectBlueprintParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';
import { validateNativeBlueprintFcir } from '../../compiler/src/native-blueprint-ir.js';
import { collectResolvedNativeNumericSlots } from './source-preinstallation-number-slots.js';
import * as sourceApi from './source-compilation.js';
import type { EntityPrototypeResolver } from './entity-registry.js';
import { executeResolvedDirectPlan } from './direct-plan.js';
import { runSourceCompilationTests } from './source-compilation-test-runner.js';
import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from './entity-provisioning.js';

const options = { label: 'Source parameter export', maxDeciderConditionRows: 1024 };

function parameterHost() {
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles = families.map((family, index) => ({
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${family}` as EntityProfile['ref']['prototypeKey'],
      profileId: `profile:source-native-parameter-${index}` as EntityProfile['ref']['profileId'],
    },
    prototypeType: family,
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profiles[0]!.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'source-native-parameter-test-evidence',
    policyIdentity: 'source-native-parameter-test-policy',
    profiles,
  });
  const prototypes = families.map((family) => ({
    key: `entity:${family}` as EntityPrototype['key'],
    name: family,
    type: family,
    tileWidth: 1,
    tileHeight: 1,
  })) as EntityPrototype[];
  const entityPrototypeResolver: EntityPrototypeResolver = {
    database: trustedEntityReplayContext.database,
    getEntity(nameOrKey) {
      return prototypes.find(({ key, name }) => key === nameOrKey || name === nameOrKey);
    },
  };
  return { trustedEntityReplayContext, entityPrototypeResolver };
}

function compile(text: string) {
  const compilation = sourceApi.compileSourceProgram(
    { path: 'source-native-parameters.factorio.ts', text },
    parameterHost(),
  );
  expect(compilation.pipelineDiagnostics).toEqual([]);
  if (compilation.requiredParameterIds === undefined) {
    expect(compilation.resolvedCircuit).toBeDefined();
  } else {
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
    expect(compilation.execution).toBeUndefined();
  }
  return compilation;
}

const nativeEntityHosts = new WeakMap<
  PrototypeProvider,
  ReturnType<EntityProvisioningService['provision']>
>();

function compileWithProvider(text: string, prototypes: PrototypeProvider) {
  let host = nativeEntityHosts.get(prototypes);
  if (host === undefined) {
    host = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    nativeEntityHosts.set(prototypes, host);
  }
  const compilation = sourceApi.compileSourceProgram(
    { path: 'source-native-provider-preflight.factorio.ts', text },
    {
      prototypes,
      trustedEntityReplayContext: host.trustedEntityReplayContext,
      entityPrototypeResolver: host.entityPrototypeResolver,
    },
  );
  expect(compilation.pipelineDiagnostics).toEqual([]);
  return compilation;
}

let bundledPrototypeLoad: ReturnType<typeof loadPrototypeDatabase> | undefined;

function loadBundledPrototypes() {
  bundledPrototypeLoad ??= loadPrototypeDatabase(builtinPrototypeDatabase);
  return bundledPrototypeLoad;
}

function exportFailure(compilation: sourceApi.LocalSourceCompilation): BlueprintParameterError {
  try {
    sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
  } catch (error) {
    expect(error).toBeInstanceOf(BlueprintParameterError);
    return error as BlueprintParameterError;
  }
  throw new Error('Expected an atomic native export rejection.');
}

const exactSource = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
const constant = Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });
output += constant;`;

const mixedSource = `${exactSource}
const input = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: amount, output: A });
output += Decider({ condition: input[A] > amount, outputs: [input[A]], elseOutputs: [1 * A] });
output += Selector({ input, operation: 'select', index: amount });`;

describe('owning source native parameter export', () => {
  test('retains a final original when a default item stack size is rebound to fluid', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const runKey = '__comblang_stack_original_source_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, runKey);
    const previous = globals[runKey];
    globals[runKey] = 0;
    try {
      const compilation = compileWithProvider(
        `globalThis.${runKey} = Number(globalThis.${runKey} ?? 0) + 1;
const material = Param.signal('Material', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 2, { variable: 'x' });
const direct = material.stackSize;
const composed = direct * scale + 3;
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: direct },
  { signal: Signal('virtual', 'signal-B'), value: direct },
  { signal: Signal('virtual', 'signal-C'), value: 50 }
] }] });
output += CC(composed * Signal('virtual', 'signal-A'), composed * Signal('virtual', 'signal-B'));`,
        prototypes,
      );
      expect(globals[runKey]).toBe(1);
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const material = declarations.find(({ label }) => label === 'Material')!;
      const scale = declarations.find(({ label }) => label === 'Scale')!;
      const parameterHandles = declarations.map(({ parameter }) => parameter);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const nativeIds = (native.parameters ?? [])
        .filter((parameter) => parameter.type === 'id')
        .map((parameter) => parameter.id);
      const formulaRows = (native.parameters ?? []).filter(
        (parameter) => parameter.type === 'number' && parameter.formula?.includes('p0_s'),
      );
      const directRow = formulaRows.find(
        (parameter) => parameter.type === 'number' && parameter.formula === 'p0_s',
      );
      const composedRow = formulaRows.find(
        (parameter) => parameter.type === 'number' && parameter.formula !== 'p0_s',
      );
      if (directRow?.type !== 'number' || composedRow?.type !== 'number') {
        throw new Error('Expected native rows for direct and composed stackSize roots.');
      }
      const directOriginal = Number(directRow.number);
      const composedOriginal = Number(composedRow.number);
      expect(directRow).toMatchObject({ formula: 'p0_s', dependent: true });
      expect(composedRow).toMatchObject({ dependent: true });
      expect(directOriginal).not.toBe(50);
      expect(composedOriginal).not.toBe(103);
      expect(directOriginal).not.toBe(composedOriginal);
      expect(formulaRows).toHaveLength(2);

      const counts = (bindings?: Parameters<typeof sourceApi.bindSourceCompilationCircuit>[1]) => {
        const bound = sourceApi.bindSourceCompilationCircuit(compilation, bindings);
        return bound.plan.producers.flatMap((producer) =>
          producer.kind === 'constant'
            ? (producer.configuration?.sections.flatMap(({ filters }) =>
                filters.map(({ value }) => value),
              ) ?? [])
            : [],
        );
      };
      expect(counts()).toEqual([50, 50, 50, 103, 103]);
      const fluid = counts([
        { parameter: material.parameter, value: signal('fluid', 'water') },
        { parameter: scale.parameter, value: 4 },
      ]);
      expect(fluid).toEqual([
        directOriginal,
        directOriginal,
        50,
        composedOriginal,
        composedOriginal,
      ]);
      const virtual = counts([
        { parameter: material.parameter, value: signal('virtual', 'signal-A') },
        { parameter: scale.parameter, value: 7 },
      ]);
      expect(virtual).toEqual(fluid);
      expect(
        counts([
          { parameter: material.parameter, value: signal('item', 'iron-plate') },
          { parameter: scale.parameter, value: 4 },
        ]),
      ).toEqual([100, 100, 50, 403, 403]);
      expect(counts()).toEqual([50, 50, 50, 103, 103]);
      expect(
        sourceApi.listSourceCompilationParameters(compilation).map(({ parameter }) => parameter),
      ).toEqual(parameterHandles);
      expect(
        sourceApi
          .exportSourceCompilationNativeBlueprint(compilation, options)
          .parameters?.filter((parameter) => parameter.type === 'id')
          .map((parameter) => parameter.id),
      ).toEqual(nativeIds);
      expect(globals[runKey]).toBe(1);
    } finally {
      if (existed) globals[runKey] = previous;
      else delete globals[runKey];
    }
  });

  test('resolves Constant stackSize counts and exports the owning pN_s formula', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const material = Param.signal('Material', Signal('item', 'engine-unit', 'rare'));
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: material.stackSize
}] }] });`,
      prototypes,
    );
    const material = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.slice(0, 1)).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const nativeOriginal = native.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_s',
    );
    expect(nativeOriginal).toMatchObject({ type: 'number', formula: 'p0_s', dependent: true });
    if (nativeOriginal?.type !== 'number') throw new Error('Missing direct stackSize original.');
    expect(Number(nativeOriginal.number)).not.toBe(50);

    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: material.parameter, value: signal('item', 'iron-plate') },
    ]);
    expect(
      bound.plan.producers.flatMap((producer) =>
        producer.kind === 'constant'
          ? (producer.configuration?.sections.flatMap(({ filters }) => filters) ?? [])
          : [],
      ),
    ).toEqual([{ signal: signal('virtual', 'signal-A'), value: 100 }]);
  });

  test('renders stack-size formulas against allocated owning Signal indices', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const unrelated = Param.signal('Unrelated', Signal('virtual', 'signal-A'));
const material = Param.signal('Material', Signal('item', 'engine-unit'));
const reserve = Param.signal('Reserve', Signal('item', 'iron-plate'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: unrelated, value: 1 },
  { signal: Signal('virtual', 'signal-B'), value: material.stackSize + reserve['stackSize'] }
] }] });`,
      prototypes,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Unrelated',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-2',
        name: 'Reserve',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const formula = native.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === '(p1_s + p2_s)',
    );
    expect(formula).toMatchObject({ type: 'number', formula: '(p1_s + p2_s)', dependent: true });
    if (formula?.type !== 'number') throw new Error('Missing composed stackSize formula.');
    expect(Number(formula.number)).not.toBe(150);
  });

  test('renders stack-size formulas after an ingredient child ID row', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const recipe = Param.signal('Recipe');
const material = Param.signal('Material', Signal('item', 'engine-unit'));
const reserve = Param.signal('Reserve', Signal('item', 'iron-plate'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(0).signal, value: 1 },
  { signal: Signal('virtual', 'signal-B'), value: material.stackSize + reserve.stackSize }
] }] });`,
      prototypes,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const idRows = (native.parameters ?? []).filter((parameter) => parameter.type === 'id');
    expect(idRows[0]).toMatchObject({ id: 'parameter-0', name: 'Recipe' });
    const childRow = idRows.find(
      (parameter) => parameter.type === 'id' && parameter['ingredient-of'] === 'parameter-0',
    );
    expect(childRow).toMatchObject({ type: 'id', id: 'parameter-3' });
    const materialRow = idRows.find(
      (parameter) => parameter.type === 'id' && parameter.name === 'Material',
    );
    const reserveRow = idRows.find(
      (parameter) => parameter.type === 'id' && parameter.name === 'Reserve',
    );
    if (materialRow?.type !== 'id' || reserveRow?.type !== 'id') {
      throw new Error('Missing stack-size parent ID rows.');
    }
    const indexOf = (id: string) => {
      const match = /^parameter-(\d+)$/.exec(id);
      if (match === null) throw new Error(`Invalid native ID ${id}.`);
      return Number(match[1]);
    };
    const formula = `(p${indexOf(materialRow.id)}_s + p${indexOf(reserveRow.id)}_s)`;
    const formulaRow = native.parameters?.find(
      (parameter) => parameter.type === 'number' && parameter.formula === formula,
    );
    expect(formulaRow).toMatchObject({ type: 'number', formula, dependent: true });
    expect(native.parameters!.indexOf(formulaRow!)).toBeGreaterThan(
      native.parameters!.indexOf(childRow!),
    );
  });

  test('shares one native original for a mixed ingredient and stackSize root', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const recipe = Param.signal('Recipe', Signal('item', 'iron-gear-wheel'));
const material = Param.signal('Material', Signal('item', 'engine-unit'));
const mixed = material.stackSize + recipe.ingredient(0).amount;
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: mixed },
  { signal: Signal('virtual', 'signal-B'), value: mixed }
] }] });`,
      prototypes,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const formulaRows = (native.parameters ?? []).filter(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.formula?.includes('p0_i1') === true &&
        parameter.formula.includes('p1_s'),
    );
    expect(formulaRows).toHaveLength(1);
    const formulaRow = formulaRows[0]!;
    if (formulaRow.type !== 'number') throw new Error('Missing mixed amount/stack formula row.');
    const original = Number(formulaRow.number);
    const nativeBehavior = native.entities[0]!.native.control_behavior as {
      readonly sections: {
        readonly sections: readonly { readonly filters: readonly { readonly count: number }[] }[];
      };
    };
    expect(nativeBehavior.sections.sections[0]!.filters.map(({ count }) => count)).toEqual([
      original,
      original,
    ]);

    const bound = sourceApi.bindSourceCompilationCircuit(compilation);
    const localCounts = bound.plan.producers.flatMap((producer) =>
      producer.kind === 'constant'
        ? (producer.configuration?.sections.flatMap(({ filters }) =>
            filters.map(({ value }) => value),
          ) ?? [])
        : [],
    );
    expect(localCounts).toHaveLength(2);
    expect(localCounts[0]).toBe(localCounts[1]);
    expect(localCounts[0]).not.toBe(original);
  });

  test('shares stackSize roots across the existing Arithmetic, Decider and Selector slots', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const material = Param.signal('Material', Signal('item', 'engine-unit'));
const recipe = Param.signal('Recipe', Signal('item', 'advanced-circuit'));
const scale = Param.number('Scale', 2, { variable: 'x' });
const direct = material.stackSize;
const directAlias = material['stackSize'];
const composed = direct * scale + 3;
const mixed = direct + recipe.ingredient(2).amount;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const E = Signal('virtual', 'signal-E');
const F = Signal('virtual', 'signal-F');
const G = Signal('virtual', 'signal-G');
const input = new Network();
const output = new Network();
const selected = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-H'), value: directAlias },
  { signal: Signal('virtual', 'signal-I'), value: composed },
  { signal: Signal('virtual', 'signal-J'), value: mixed }
] }] });
output += Arithmetic({ left: directAlias, operation: 'add', right: composed, output: A });
output += input[A] + mixed;
output += Decider({ condition: input[A] > mixed,
  outputs: [directAlias * B], elseOutputs: [composed * C] });
output += IF(input[A] > composed, directAlias * D, mixed * E);
output += when(directAlias < input[A]).then(composed * F).else(directAlias * G);
selected += Selector({ input, operation: 'select', index: directAlias });
selected += Selector({ input, operation: 'select', index: composed });
selected += Selector({ input, operation: 'select', index: mixed });`,
      prototypes,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const formulaRows = (native.parameters ?? []).flatMap((parameter) =>
      parameter.type === 'number' && parameter.formula !== undefined ? [parameter] : [],
    );
    const directRow = formulaRows.find(
      (parameter) => parameter.type === 'number' && /^p\d+_s$/.test(parameter.formula ?? ''),
    );
    const composedRow = formulaRows.find(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.formula?.includes('_s') === true &&
        parameter.formula.includes('x') &&
        parameter.formula !== directRow?.formula,
    );
    const mixedRow = formulaRows.find(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.formula?.includes('_s') === true &&
        parameter.formula.includes('_i3'),
    );
    if (
      directRow?.type !== 'number' ||
      composedRow?.type !== 'number' ||
      mixedRow?.type !== 'number'
    ) {
      throw new Error('Expected native rows for direct, composed, and mixed stackSize roots.');
    }
    const originals = {
      direct: Number(directRow.number),
      composed: Number(composedRow.number),
      mixed: Number(mixedRow.number),
    };
    expect(new Set(Object.values(originals)).size).toBe(3);
    const materialId = (native.parameters ?? []).find(
      (parameter) => parameter.type === 'id' && parameter.name === 'Material',
    );
    if (materialId?.type !== 'id') throw new Error('Missing owning Material ID row.');
    const materialIndex = Number(/^parameter-(\d+)$/.exec(materialId.id)?.[1]);
    for (const row of [directRow, composedRow, mixedRow]) {
      expect(row.formula).toContain(`p${materialIndex}_s`);
    }
    expect(mixedRow.formula).toContain('_i3');
    expect((native.parameters ?? []).filter((parameter) => parameter.type === 'id')).toHaveLength(
      2,
    );

    const numericSlots = (
      bindings?: Parameters<typeof sourceApi.bindSourceCompilationCircuit>[1],
    ) =>
      collectResolvedNativeNumericSlots(
        sourceApi.bindSourceCompilationCircuit(compilation, bindings).resolvedCircuit.ir.producers,
      );
    const values = (
      slots: ReturnType<typeof collectResolvedNativeNumericSlots>,
      family: string,
      role: string,
    ) =>
      slots
        .filter((slot) => slot.family === family && slot.role === role)
        .map(({ value }) => value);
    const defaultSlots = numericSlots();
    expect(values(defaultSlots, 'constant', 'filter-value')).toEqual([50, 103, expect.any(Number)]);
    expect(values(defaultSlots, 'arithmetic', 'operand')).toEqual([50, 103, expect.any(Number)]);
    expect(values(defaultSlots, 'decider', 'condition-threshold')).toEqual([
      expect.any(Number),
      103,
      50,
    ]);
    expect(values(defaultSlots, 'decider', 'output-value')).toEqual([
      50,
      103,
      50,
      expect.any(Number),
      103,
      50,
    ]);
    expect(values(defaultSlots, 'selector', 'select-index')).toEqual([50, 103, expect.any(Number)]);

    const fluidSlots = numericSlots([
      {
        parameter: sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter,
        value: signal('fluid', 'water'),
      },
    ]);
    for (const [family, role] of [
      ['constant', 'filter-value'],
      ['arithmetic', 'operand'],
      ['decider', 'condition-threshold'],
      ['decider', 'output-value'],
      ['selector', 'select-index'],
    ] as const) {
      expect(values(fluidSlots, family, role), `${family}/${role}`).toContain(originals.direct);
      expect(values(fluidSlots, family, role), `${family}/${role}`).toContain(originals.composed);
      expect(values(fluidSlots, family, role), `${family}/${role}`).toContain(originals.mixed);
    }
    const itemSlots = numericSlots([
      {
        parameter: sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter,
        value: signal('item', 'iron-plate'),
      },
    ]);
    const mixedItemValue = values(defaultSlots, 'selector', 'select-index')[2]! + 50;
    expect(values(itemSlots, 'constant', 'filter-value')).toEqual([100, 203, mixedItemValue]);
    expect(values(itemSlots, 'arithmetic', 'operand')).toEqual([100, 203, mixedItemValue]);
    expect(values(itemSlots, 'decider', 'condition-threshold')).toEqual([mixedItemValue, 203, 100]);
    expect(values(itemSlots, 'decider', 'output-value')).toEqual([
      100,
      203,
      100,
      mixedItemValue,
      203,
      100,
    ]);
    expect(values(itemSlots, 'selector', 'select-index')).toEqual([100, 203, mixedItemValue]);
    expect(values(numericSlots(), 'selector', 'select-index')).toEqual(
      values(defaultSlots, 'selector', 'select-index'),
    );
    const material = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const virtualSlots = numericSlots([
      { parameter: material, value: signal('virtual', 'signal-A') },
    ]);
    for (const [family, role] of [
      ['constant', 'filter-value'],
      ['arithmetic', 'operand'],
      ['decider', 'condition-threshold'],
      ['decider', 'output-value'],
      ['selector', 'select-index'],
    ] as const) {
      expect(values(virtualSlots, family, role)).toEqual(values(fluidSlots, family, role));
    }
  });

  test('captures a default-free property-only parent in Arithmetic, Decider and Selector slots', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const material = Param.signal('Material');
const direct = material['stackSize'];
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
const selected = new Network();
output += Arithmetic({ left: direct, operation: 'add', right: 1, output: A });
output += Decider({ condition: input[A] > direct, outputs: [direct * A] });
selected += Selector({ input, operation: 'select', index: direct });`,
      prototypes,
    );
    const [material] = sourceApi.listSourceCompilationParameters(compilation);
    if (material === undefined) throw new Error('Missing default-free Material declaration.');
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Material' },
    ]);
    expect(native.parameters?.find((parameter) => parameter.type === 'number')).toMatchObject({
      formula: 'p0_s',
      dependent: true,
    });
    const originalSlots = collectResolvedNativeNumericSlots(
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: material.parameter, value: signal('fluid', 'water') },
      ]).resolvedCircuit.ir.producers,
    );
    const originalValues = [
      ...originalSlots
        .filter((slot) => slot.family === 'arithmetic' && slot.role === 'operand')
        .slice(0, 1),
      ...originalSlots.filter(
        (slot) => slot.family === 'decider' && slot.role === 'condition-threshold',
      ),
      ...originalSlots.filter((slot) => slot.family === 'decider' && slot.role === 'output-value'),
      ...originalSlots.filter((slot) => slot.family === 'selector' && slot.role === 'select-index'),
    ].map(({ value }) => value);
    expect(originalValues).toHaveLength(4);
    expect(new Set(originalValues).size).toBe(1);
    const boundItem = collectResolvedNativeNumericSlots(
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: material.parameter, value: signal('item', 'iron-plate') },
      ]).resolvedCircuit.ir.producers,
    );
    expect(
      boundItem.filter((slot) => slot.family === 'arithmetic').map(({ value }) => value),
    ).toEqual([100, 1]);
    expect(boundItem.filter((slot) => slot.family === 'decider').map(({ value }) => value)).toEqual(
      [100, 100],
    );
    expect(
      boundItem.filter((slot) => slot.family === 'selector').map(({ value }) => value),
    ).toEqual([100]);
    const boundFluid = collectResolvedNativeNumericSlots(
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: material.parameter, value: signal('fluid', 'water') },
      ]).resolvedCircuit.ir.producers,
    );
    expect(
      boundFluid.filter((slot) => slot.family !== 'arithmetic').map(({ value }) => value),
    ).toEqual(originalValues.slice(1));
    expect(boundFluid.filter((slot) => slot.family === 'arithmetic')[0]?.value).toBe(
      originalValues[0],
    );
    const boundVirtual = collectResolvedNativeNumericSlots(
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: material.parameter, value: signal('virtual', 'signal-A') },
      ]).resolvedCircuit.ir.producers,
    );
    expect(boundVirtual.map(({ value }) => value)).toEqual(originalSlots.map(({ value }) => value));
  });

  test('retains a whole-expression original for fluid and resolves default-free item bindings', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const fluidCompilation = compileWithProvider(
      `const material = Param.signal('Material', Signal('fluid', 'water'));
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: material.stackSize * 2
}] }] });`,
      prototypes,
    );
    const fluidNative = sourceApi.exportSourceCompilationNativeBlueprint(fluidCompilation, options);
    expect(fluidNative.parameters?.find((parameter) => parameter.type === 'number')).toMatchObject({
      formula: '(p0_s * 2)',
      dependent: true,
    });

    const requiredCompilation = compileWithProvider(
      `const material = Param.signal('Material');
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: material['stackSize']
}] }] });`,
      prototypes,
    );
    const required = sourceApi.listSourceCompilationParameters(requiredCompilation)[0]!;
    const requiredNative = sourceApi.exportSourceCompilationNativeBlueprint(
      requiredCompilation,
      options,
    );
    expect(
      requiredNative.parameters?.find((parameter) => parameter.type === 'number'),
    ).toMatchObject({
      formula: 'p0_s',
      dependent: true,
    });
    const bound = sourceApi.bindSourceCompilationCircuit(requiredCompilation, [
      { parameter: required.parameter, value: signal('item', 'engine-unit') },
    ]);
    expect(
      bound.plan.producers.flatMap((producer) =>
        producer.kind === 'constant'
          ? (producer.configuration?.sections.flatMap(({ filters }) => filters) ?? [])
          : [],
      ),
    ).toEqual([{ signal: signal('virtual', 'signal-A'), value: 50 }]);
  });

  test('rejects stackSize access through a fixed-quality Signal view', () => {
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'fixed-quality-stack-size.factorio.ts',
        text: `const material = Param.signal('Material');
const fixed = material.withQuality('rare');
const size = fixed.stackSize;`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toMatchObject([
      {
        code: 'CP1001',
        message: expect.stringContaining('owning Signal parameter'),
      },
    ]);
  });

  test('binds default-free fixed-quality views through one Signal parameter', () => {
    const compilation = compile(`const material = Param.signal('Material');
const normal = material.withQuality('normal');
const legendary = material.withQuality('legendary');
const output = new Network();
output += CC(
  2 * normal,
  3 * legendary,
  4 * Signal('item', 'iron-plate', 'uncommon'),
);`);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const material = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const bind = (name: string, quality: string) =>
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: material.parameter, value: signal('item', name, quality) },
      ]);
    const first = bind('iron-plate', 'rare');
    const firstConstant = first.plan.producers.find((producer) => producer.kind === 'constant');
    expect(
      firstConstant?.kind === 'constant'
        ? firstConstant.configuration?.sections[0]?.filters
        : undefined,
    ).toEqual([
      { signal: signal('item', 'iron-plate', 'normal'), value: 2 },
      { signal: signal('item', 'iron-plate', 'legendary'), value: 3 },
      { signal: signal('item', 'iron-plate', 'uncommon'), value: 4 },
    ]);
    const rebound = bind('copper-plate', 'uncommon');
    const reboundConstant = rebound.plan.producers.find((producer) => producer.kind === 'constant');
    expect(
      reboundConstant?.kind === 'constant'
        ? reboundConstant.configuration?.sections[0]?.filters
        : undefined,
    ).toEqual([
      { signal: signal('item', 'copper-plate', 'normal'), value: 2 },
      { signal: signal('item', 'copper-plate', 'legendary'), value: 3 },
      { signal: signal('item', 'iron-plate', 'uncommon'), value: 4 },
    ]);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Material' },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { name: 'parameter-0', quality: 'normal', count: 2 },
              { name: 'parameter-0', quality: 'legendary', count: 3 },
              { name: 'iron-plate', quality: 'uncommon', count: 4 },
            ],
          },
        ],
      },
    });
  });

  test('keeps fixed qualities while a defaulted parent retains full-Signal binding and reset', () => {
    const compilation =
      compile(`const material = Param.signal('Material', Signal('item', 'iron-plate', 'normal'));
const normal = material.withQuality('normal');
const legendary = normal.withQuality('legendary');
const output = new Network();
output += CC(1 * material);
output += CC(2 * normal, 3 * legendary);`);
    const material = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const readFilters = (result: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) =>
      result.plan.producers.flatMap((producer) =>
        producer.kind === 'constant'
          ? (producer.configuration?.sections.flatMap(({ filters }) => filters) ?? [])
          : [],
      );
    expect(readFilters(sourceApi.bindSourceCompilationCircuit(compilation))).toEqual([
      { signal: signal('item', 'iron-plate', 'normal'), value: 1 },
      { signal: signal('item', 'iron-plate', 'normal'), value: 2 },
      { signal: signal('item', 'iron-plate', 'legendary'), value: 3 },
    ]);
    const rebound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: material.parameter, value: signal('item', 'copper-plate', 'uncommon') },
    ]);
    expect(readFilters(rebound)).toEqual([
      { signal: signal('item', 'copper-plate', 'uncommon'), value: 1 },
      { signal: signal('item', 'copper-plate', 'normal'), value: 2 },
      { signal: signal('item', 'copper-plate', 'legendary'), value: 3 },
    ]);
    expect(readFilters(sourceApi.bindSourceCompilationCircuit(compilation))).toEqual([
      { signal: signal('item', 'iron-plate', 'normal'), value: 1 },
      { signal: signal('item', 'iron-plate', 'normal'), value: 2 },
      { signal: signal('item', 'iron-plate', 'legendary'), value: 3 },
    ]);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Material' },
    ]);
    const nativeEntities = emitNativeBlueprintJson(native).blueprint.entities as unknown as {
      readonly control_behavior?: {
        readonly sections?: {
          readonly sections?: readonly { readonly filters?: readonly unknown[] }[];
        };
      };
    }[];
    expect(
      nativeEntities.flatMap(
        (entity) =>
          entity.control_behavior?.sections?.sections?.flatMap(
            (section) => section.filters ?? [],
          ) ?? [],
      ),
    ).toMatchObject([
      { name: 'parameter-0', quality: 'normal', count: 1 },
      { name: 'parameter-0', quality: 'normal', count: 2 },
      { name: 'parameter-0', quality: 'legendary', count: 3 },
    ]);
  });

  test('keeps fixed-quality uses in every parameterized Signal slot family', async () => {
    const compilation =
      compile(`const material = Param.signal('Material', Signal('item', 'iron-plate', 'rare'));
const qualify = material.withQuality;
const normal = qualify('normal');
const legendary = normal.withQuality('rare').withQuality('legendary');
const input = new Network();
const output = new Network();
const counted = new Network();
input += CC(1 * Signal('virtual', 'signal-A'));
output += Arithmetic({ left: input[legendary], operation: 'add', right: input[normal], output: legendary });
output += (input[normal] + 1).as(legendary);
output += Decider({ condition: input[normal] > input[legendary], outputs: [input[legendary]], elseOutputs: [2 * normal] });
output += Selector({ input, operation: 'select', index: legendary });
counted += Selector({ input, operation: 'count', output: normal });`);
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const selected = signal('item', 'copper-plate', 'uncommon');
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: selected },
    ]);
    const arithmetic = bound.plan.producers.filter((producer) => producer.kind === 'arithmetic');
    expect(arithmetic).toMatchObject([
      {
        left: { kind: 'signal', signal: signal('item', 'copper-plate', 'legendary') },
        right: { kind: 'signal', signal: signal('item', 'copper-plate', 'normal') },
        output: { kind: 'signal', signal: signal('item', 'copper-plate', 'legendary') },
      },
      {
        left: { kind: 'signal', signal: signal('item', 'copper-plate', 'normal') },
        output: { kind: 'signal', signal: signal('item', 'copper-plate', 'legendary') },
      },
    ]);
    expect(bound.plan.producers.filter((producer) => producer.kind === 'decider')).toMatchObject([
      {
        condition: {
          kind: 'compare-inputs',
          left: { kind: 'signal', signal: signal('item', 'copper-plate', 'normal') },
          right: { kind: 'signal', signal: signal('item', 'copper-plate', 'legendary') },
        },
        outputs: [{ signal: signal('item', 'copper-plate', 'legendary') }],
        elseOutputs: [{ signal: signal('item', 'copper-plate', 'normal'), value: 2 }],
      },
    ]);
    expect(bound.plan.producers.filter((producer) => producer.kind === 'selector')).toMatchObject([
      { operation: 'select', index: signal('item', 'copper-plate', 'legendary') },
      { operation: 'count', output: signal('item', 'copper-plate', 'normal') },
    ]);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((candidate) => candidate.type === 'id')).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const serialized = JSON.stringify(emitNativeBlueprintJson(native).blueprint);
    expect(serialized.match(/"name":"parameter-0"/g)).toHaveLength(11);
    expect(serialized.match(/"quality":"legendary"/g)).toHaveLength(6);
    const nativeDocument = parseLosslessJson(JSON.stringify(emitNativeBlueprintJson(native)));
    const exchange = await encodeBlueprintExchange(nativeDocument);
    const decodedExchange = await decodeBlueprintExchange(exchange);
    const decodedJson = stringifyLosslessJson(decodedExchange);
    expect(decodedJson).toBe(stringifyLosslessJson(nativeDocument));
    expect(decodedJson.match(/"quality":"legendary"/g)).toHaveLength(6);
    const nativeEntities = emitNativeBlueprintJson(native).blueprint.entities;
    const arithmeticEntities = nativeEntities.filter(
      ({ name }) => name === 'arithmetic-combinator',
    );
    expect(arithmeticEntities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        arithmetic_conditions: {
          first_signal: { name: 'parameter-0', quality: 'legendary' },
          second_signal: { name: 'parameter-0', quality: 'normal' },
          output_signal: { name: 'parameter-0', quality: 'legendary' },
        },
      },
      {
        arithmetic_conditions: {
          first_signal: { name: 'parameter-0', quality: 'normal' },
          output_signal: { name: 'parameter-0', quality: 'legendary' },
        },
      },
    ]);
    expect(
      nativeEntities.find(({ name }) => name === 'decider-combinator')?.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        conditions: [
          {
            first_signal: { name: 'parameter-0', quality: 'normal' },
            second_signal: { name: 'parameter-0', quality: 'legendary' },
          },
        ],
        outputs: [{ signal: { name: 'parameter-0', quality: 'legendary' } }],
        else_outputs: [{ signal: { name: 'parameter-0', quality: 'normal' }, constant: 2 }],
      },
    });
    expect(
      nativeEntities
        .filter(({ name }) => name === 'selector-combinator')
        .map(({ control_behavior }) => control_behavior),
    ).toMatchObject([
      { operation: 'select', index_signal: { name: 'parameter-0', quality: 'legendary' } },
      { operation: 'count', count_signal: { name: 'parameter-0', quality: 'normal' } },
    ]);
  });

  test.each([
    ['no quality argument', `material.withQuality()`],
    ['multiple quality arguments', `material.withQuality('normal', 'legendary')`],
    ['empty quality', `material.withQuality('')`],
    ['non-string quality', `material.withQuality(7)`],
    [
      'ingredient derivation from a fixed-quality view',
      `material.withQuality('legendary').ingredient(0)`,
    ],
  ])('reports a located error for %s', (_label, expression) => {
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'source-native-invalid-quality-view.factorio.ts',
        text: `const material = Param.signal('Material');\nconst invalid = ${expression};`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toHaveLength(1);
    expect(compilation.pipelineDiagnostics[0]).toMatchObject({
      severity: 'error',
      span: { fileId: 'file:source-native-invalid-quality-view.factorio.ts' },
    });
  });

  test('shares native IDs across repeated qualified uses and validates quality with provider capability', async () => {
    const { database, prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const material = Param.signal('Material');
const channel = Param.signal('Channel');
const input = new Network();
const output = new Network();
output += CC(1 * material.withQuality('rare'));
output += Decider({ condition: input[channel.withQuality('legendary')] > 0, outputs: [input[material.withQuality('rare')]] });`,
      prototypes,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      { type: 'id', id: 'parameter-1', name: 'Channel' },
    ]);
    const blueprint = emitNativeBlueprintJson(native).blueprint;
    const serialized = JSON.stringify(blueprint);
    expect(serialized.match(/"name":"parameter-0"/g)).toHaveLength(2);
    expect(serialized.match(/"name":"parameter-1"/g)).toHaveLength(1);
    expect(serialized.match(/"quality":"rare"/g)).toHaveLength(2);
    expect(serialized.match(/"quality":"legendary"/g)).toHaveLength(1);

    const invalidQuality = compileWithProvider(
      `const material = Param.signal('Material');
const output = new Network();
output += CC(1 * material.withQuality('profile-missing-quality'));`,
      prototypes,
    );
    expect(exportFailure(invalidQuality)).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0].quality',
      span: expect.objectContaining({ fileId: invalidQuality.fileId }),
    });

    const invalidDefaultQuality = compileWithProvider(
      `const material = Param.signal('Material', Signal('item', 'iron-plate', 'profile-missing-quality'));
const output = new Network();
output += CC(1 * material);`,
      prototypes,
    );
    expect(exportFailure(invalidDefaultQuality)).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0].quality',
      span: expect.objectContaining({ fileId: invalidDefaultQuality.fileId }),
    });

    const withoutQualityCapability = await loadPrototypeDatabase({
      ...database,
      capabilities: { ...database.capabilities, qualities: false },
    });
    const unchecked = compileWithProvider(
      `const material = Param.signal('Material');
const output = new Network();
output += CC(1 * material.withQuality('profile-missing-quality'));`,
      withoutQualityCapability.prototypes,
    );
    expect(() =>
      sourceApi.exportSourceCompilationNativeBlueprint(unchecked, options),
    ).not.toThrow();
  });

  test('keeps captured Constant quality evidence separate from source full- and fixed-quality binding', () => {
    const placed = JSON.parse(
      readFileSync(
        new URL(
          '../../compiler/src/fixtures/native-parameter-matrix-placed.blueprint.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      blueprint: {
        entities: readonly {
          entity_number: number;
          control_behavior?: {
            sections?: {
              sections?: readonly {
                multiplier?: number;
                filters?: readonly { name: string; quality?: string; count?: number }[];
              }[];
            };
          };
        }[];
      };
    };
    const provenance = JSON.parse(
      readFileSync(
        new URL(
          '../../compiler/src/fixtures/native-parameter-matrix-placed.provenance.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      roots: readonly {
        recipe: string;
        selectedQuality?: string;
        qualityOccurrences?: readonly { quality: string; markerCount: number }[];
      }[];
    };
    const rootMarker = placed.blueprint.entities.find(({ entity_number }) => entity_number === 13);
    const capturedEngineQualities = rootMarker?.control_behavior?.sections?.sections?.[0]?.filters
      ?.filter(({ name }) => name === 'engine-unit')
      .map(({ quality, count }) => ({ quality, count }));
    expect(provenance.roots.find(({ recipe }) => recipe === 'engine-unit')).toMatchObject({
      selectedQuality: 'normal',
      qualityOccurrences: [
        { quality: 'rare', markerCount: 41001 },
        { quality: 'normal', markerCount: 41002 },
        { quality: 'legendary', markerCount: 41003 },
      ],
    });
    expect(capturedEngineQualities).toEqual([
      { quality: 'rare', count: 41001 },
      { quality: 'normal', count: 41002 },
      { quality: 'legendary', count: 41003 },
    ]);
    const rawSection = placed.blueprint.entities.find(({ entity_number }) => entity_number === 39);
    expect(
      rawSection?.control_behavior?.sections?.sections?.map(({ multiplier }) => multiplier),
    ).toEqual([900001, 900002, 900003]);

    const compilation =
      compile(`const material = Param.signal('Material', Signal('item', 'iron-plate', 'rare'));
const normal = material.withQuality('normal');
const legendary = material.withQuality('legendary');
const output = new Network();
output += CC(1 * material, 2 * normal, 3 * legendary);`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const bound = sourceApi.bindSourceCompilationCircuit(compilation);
    expect(bound.plan.producers).toMatchObject([
      {
        kind: 'constant',
        configuration: {
          sections: [
            {
              filters: [
                { signal: signal('item', 'iron-plate', 'rare'), value: 1 },
                { signal: signal('item', 'iron-plate', 'normal'), value: 2 },
                { signal: signal('item', 'iron-plate', 'legendary'), value: 3 },
              ],
            },
          ],
        },
      },
    ]);
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const rebound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: signal('item', 'copper-plate', 'uncommon') },
    ]);
    expect(rebound.plan.producers).toMatchObject([
      {
        kind: 'constant',
        configuration: {
          sections: [
            {
              filters: [
                { signal: signal('item', 'copper-plate', 'uncommon'), value: 1 },
                { signal: signal('item', 'copper-plate', 'normal'), value: 2 },
                { signal: signal('item', 'copper-plate', 'legendary'), value: 3 },
              ],
            },
          ],
        },
      },
    ]);
    expect(sourceApi.bindSourceCompilationCircuit(compilation).plan.producers).toEqual(
      bound.plan.producers,
    );

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((candidate) => candidate.type === 'id')).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { name: 'parameter-0', quality: 'rare', count: 1 },
              { name: 'parameter-0', quality: 'normal', count: 2 },
              { name: 'parameter-0', quality: 'legendary', count: 3 },
            ],
          },
        ],
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('keeps fixed-quality views inside the existing ten-ID placeholder budget', () => {
    const sourceFor = (count: number) =>
      `${Array.from({ length: count }, (_, index) => `const channel${index} = Param.signal('Channel ${index}');`).join('\n')}\nconst output = new Network();\n${Array.from({ length: count }, (_, index) => `output += CC(${index + 1} * channel${index}.withQuality('rare'));`).join('\n')}`;
    const maximum = compile(sourceFor(10));
    expect(
      sourceApi
        .exportSourceCompilationNativeBlueprint(maximum, options)
        .parameters?.filter((parameter) => parameter.type === 'id'),
    ).toHaveLength(10);
    const overflowing = sourceApi.compileSourceProgram(
      { path: 'source-native-placeholder-overflow.factorio.ts', text: sourceFor(11) },
      parameterHost(),
    );
    expect(overflowing.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({
        code: 'CP1002',
        message: expect.stringContaining('parameter-0 through parameter-9'),
      }),
    );
  });

  test('does not relax same-name collision checks for unrelated literal qualities', () => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += CC(1 * channel.withQuality('legendary'), 2 * Signal('virtual', 'signal-A', 'rare'));`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0].defaultValue',
      message: expect.stringContaining('different namespace or quality'),
    });
  });

  test('rejects an unknown final Signal reference with the retained selected provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const compilation = compileWithProvider(
      `const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: 5 },
  { signal: Signal('virtual', 'profile-missing-signal'), value: 7 }
] }] });`,
      prototypes,
    );
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(compilation).not.toHaveProperty('prototypes');
    expect(sourceApi.sourceCompilationArtifact(compilation)).not.toHaveProperty('prototypes');

    const error = exportFailure(compilation);
    expect(error).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1]',
      span: expect.objectContaining({ fileId: compilation.fileId }),
    });
    expect(error.message).toContain('virtual:profile-missing-signal');
    expect(error.message).toContain('not found in selected prototype profile');
    expect(error.message).toContain(prototypes.identity);
    expect(error.message).toContain(prototypes.environment.factorioVersion);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    expect(() => sourceApi.bindSourceCompilationCircuit(compilation)).not.toThrow();
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test.each([
    {
      role: 'Constant filter',
      body: `output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'profile-missing-signal'), value: 5 }
] }] });`,
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0]',
    },
    {
      role: 'Arithmetic first operand',
      body: `output += Arithmetic({ left: input[Signal('virtual', 'profile-missing-signal')], operation: 'add', right: 1, output: Signal('item', 'iron-plate') });`,
      path: '$.blueprint.entities[0].control_behavior.arithmetic_conditions.first_signal',
    },
    {
      role: 'Arithmetic second operand',
      body: `output += Arithmetic({ left: 1, operation: 'add', right: input[Signal('virtual', 'profile-missing-signal')], output: Signal('item', 'iron-plate') });`,
      path: '$.blueprint.entities[0].control_behavior.arithmetic_conditions.second_signal',
    },
    {
      role: 'Arithmetic output',
      body: `output += Arithmetic({ left: 1, operation: 'add', right: 2, output: Signal('virtual', 'profile-missing-signal') });`,
      path: '$.blueprint.entities[0].control_behavior.arithmetic_conditions.output_signal',
    },
    {
      role: 'Selector index',
      body: `selected += Selector({ input, operation: 'select', index: Signal('virtual', 'profile-missing-signal') });`,
      path: '$.blueprint.entities[0].control_behavior.index_signal',
    },
    {
      role: 'Selector count output',
      body: `counted += Selector({ input, operation: 'count', output: Signal('virtual', 'profile-missing-signal') });`,
      path: '$.blueprint.entities[0].control_behavior.count_signal',
    },
    {
      role: 'Decider first condition Signal',
      body: `output += Decider({ condition: input[Signal('virtual', 'profile-missing-signal')] > 0, outputs: [input[Signal('item', 'iron-plate')]] });`,
      path: '$.blueprint.entities[0].control_behavior.decider_conditions.conditions[0].first_signal',
    },
    {
      role: 'Decider second condition Signal',
      body: `output += Decider({ condition: input[Signal('item', 'iron-plate')] > input[Signal('virtual', 'profile-missing-signal')], outputs: [input[Signal('item', 'iron-plate')]] });`,
      path: '$.blueprint.entities[0].control_behavior.decider_conditions.conditions[0].second_signal',
    },
    {
      role: 'Decider output Signal',
      body: `output += Decider({ condition: input[Signal('item', 'iron-plate')] > 0, outputs: [input[Signal('virtual', 'profile-missing-signal')]] });`,
      path: '$.blueprint.entities[0].control_behavior.decider_conditions.outputs[0].signal',
    },
    {
      role: 'Decider else-output Signal',
      body: `output += Decider({ condition: input[Signal('item', 'iron-plate')] > 0, outputs: [input[Signal('item', 'iron-plate')]], elseOutputs: [input[Signal('virtual', 'profile-missing-signal')]] });`,
      path: '$.blueprint.entities[0].control_behavior.decider_conditions.else_outputs[0].signal',
    },
  ])('validates the final $role reference at its native field path', async ({ body, path }) => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
const selected = new Network();
const counted = new Network();
${body}
output += Constant({ sections: [{ filters: [{ signal: Signal('item', 'iron-plate'), value: amount }] }] });`,
      prototypes,
    );
    const error = exportFailure(compilation);
    expect(error).toMatchObject({
      code: 'CP1002',
      path,
      span: expect.objectContaining({ fileId: compilation.fileId }),
    });
    expect(error.message).toContain('virtual:profile-missing-signal');
    expect(error.message).toContain(prototypes.identity);
  });

  test('accepts known item, fluid and virtual references across all native Signal roles', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const amount = Param.number('Amount', 5, { variable: 'amount' });
const input = new Network();
const constants = new Network();
const arithmetic = new Network();
const selected = new Network();
const counted = new Network();
const decision = new Network();
constants += Constant({ sections: [{ filters: [
  { signal: Signal('item', 'iron-plate'), value: amount * 2 },
  { signal: Signal('fluid', 'water'), value: 2 },
  { signal: Signal('virtual', 'signal-A'), value: 3 }
] }] });
arithmetic += Arithmetic({ left: input[Signal('virtual', 'signal-A')], operation: 'add', right: input[Signal('item', 'iron-plate')], output: Signal('fluid', 'water') });
selected += Selector({ input, operation: 'select', index: Signal('item', 'iron-plate') });
counted += Selector({ input, operation: 'count', output: Signal('fluid', 'water') });
decision += Decider({ condition: input[Signal('virtual', 'signal-A')] > input[Signal('item', 'iron-plate')], outputs: [input[Signal('fluid', 'water')]], elseOutputs: [input[Signal('item', 'iron-plate')]] });`,
      prototypes,
    );
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).entities,
    ).toHaveLength(5);
    expect(() => sourceApi.bindSourceCompilationCircuit(compilation)).not.toThrow();
  });

  test('enumerates captured space locations and asteroid chunks for source Signals and native export', async () => {
    const { database } = await loadBundledPrototypes();
    const { prototypes } = await loadPrototypeDatabase({
      ...database,
      capabilities: {
        ...database.capabilities,
        spaceLocations: true,
        asteroidChunks: true,
      },
      spaceLocations: [
        ...database.spaceLocations,
        { key: 'space-location:modded-orbit', name: 'modded-orbit' },
      ],
      asteroidChunks: [
        ...database.asteroidChunks,
        { key: 'asteroid-chunk:modded-chunk', name: 'modded-chunk' },
      ],
    });
    const compilation = compileWithProvider(
      `const locations = Object.keys(prototypes.space_location).sort();
const chunks = Object.keys(prototypes.asteroid_chunk).sort();
const location = prototypes.getSpaceLocation('space-location:modded-orbit');
const chunk = prototypes.getAsteroidChunk('asteroid-chunk:modded-chunk');
if (locations.indexOf('modded-orbit') < 0 || chunks.indexOf('modded-chunk') < 0 || location === undefined || chunk === undefined) throw new Error('prototype enumeration failed');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('space-location', location.name), value: amount },
  { signal: Signal('asteroid-chunk', chunk.name), value: amount }
] }] });`,
      prototypes,
    );

    const document = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    );
    expect(document.blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { type: 'space-location', name: 'modded-orbit', count: 5 },
              { type: 'asteroid-chunk', name: 'modded-chunk', count: 5 },
            ],
          },
        ],
      },
    });
  });

  test.each([
    { type: 'space-location', name: 'missing-orbit', key: 'space-location:missing-orbit' },
    { type: 'asteroid-chunk', name: 'missing-chunk', key: 'asteroid-chunk:missing-chunk' },
  ])(
    'rejects an uncaptured $type Signal when that namespace has coverage',
    async ({ type, name }) => {
      const { database } = await loadBundledPrototypes();
      const { prototypes } = await loadPrototypeDatabase({
        ...database,
        capabilities: {
          ...database.capabilities,
          spaceLocations: true,
          asteroidChunks: true,
        },
        spaceLocations: [
          ...database.spaceLocations,
          { key: 'space-location:known-orbit', name: 'known-orbit' },
        ],
        asteroidChunks: [
          ...database.asteroidChunks,
          { key: 'asteroid-chunk:known-chunk', name: 'known-chunk' },
        ],
      });
      const compilation = compileWithProvider(
        `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('${type}', '${name}'), value: amount }] }] });`,
        prototypes,
      );

      const error = exportFailure(compilation);
      expect(error).toMatchObject({
        code: 'CP1002',
        path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0]',
      });
      expect(error.message).toContain(`${type}:${name}`);
    },
  );

  test('checks item, fluid and virtual namespaces against the selected provider', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const cases = [
      { expression: "Signal('profile-missing-item')", expected: 'item:profile-missing-item' },
      {
        expression: "Signal('fluid', 'profile-missing-fluid')",
        expected: 'fluid:profile-missing-fluid',
      },
      {
        expression: "Signal('virtual', 'parameter-0')",
        expected: 'virtual:parameter-0',
      },
    ];

    for (const { expression, expected } of cases) {
      const source = `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: ${expression}, value: amount }] }] });`;
      const compilation = compileWithProvider(source, prototypes);
      const error = exportFailure(compilation);
      expect(error).toMatchObject({
        code: 'CP1002',
        path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0]',
        span: expect.objectContaining({ fileId: compilation.fileId }),
      });
      expect(error.message).toContain(expected);
      expect(error.message).toContain(prototypes.identity);
    }
  });

  test('keeps structural-only export when no provider is selected', () => {
    const compilation = compile(`const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'profile-missing-virtual'), value: amount }] }] });`);

    const document = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    );
    expect(document.blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [{ filters: [{ type: 'virtual', name: 'profile-missing-virtual', count: 5 }] }],
      },
    });
  });

  test('skips only unavailable fluid, virtual-signal and quality checks while retaining item checks', async () => {
    const { database } = await loadBundledPrototypes();
    const limited = await loadPrototypeDatabase({
      ...database,
      capabilities: {
        ...database.capabilities,
        fluids: false,
        virtualSignals: false,
        qualities: false,
      },
    });
    const accepted = compileWithProvider(
      `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('fluid', 'profile-missing-fluid'), value: amount },
  { signal: Signal('virtual', 'profile-missing-virtual'), value: 2 },
  { signal: Signal('item', 'iron-plate', 'profile-missing-quality'), value: 3 }
] }] });`,
      limited.prototypes,
    );
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(accepted, options).entities,
    ).toHaveLength(1);

    const rejected = compileWithProvider(
      `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('profile-missing-item'), value: amount }] }] });`,
      limited.prototypes,
    );
    expect(exportFailure(rejected)).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0]',
    });
  });

  test('validates explicit qualities when selected profile quality data is available', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const source = (quality: string) => `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('item', 'iron-plate', '${quality}'), value: amount }] }] });`;
    const valid = compileWithProvider(source('rare'), prototypes);
    const validDocument = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(valid, options),
    );
    expect(validDocument.blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ quality: 'rare' }] }] },
    });

    const invalid = compileWithProvider(source('profile-missing-quality'), prototypes);
    expect(exportFailure(invalid)).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[0].quality',
      span: expect.objectContaining({ fileId: invalid.fileId }),
    });
    expect(exportFailure(invalid).message).toContain(prototypes.identity);
  });

  test('accepts a wildcard Signal omitted from the selected profile', async () => {
    const { database } = await loadBundledPrototypes();
    const withoutWildcard = await loadPrototypeDatabase({
      ...database,
      virtualSignals: database.virtualSignals.filter(({ name }) => name !== 'signal-each'),
    });
    const compilation = compileWithProvider(
      `const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
output += Decider({ condition: Each(input) > amount, outputs: [input[Signal('item', 'iron-plate')]] });`,
      withoutWildcard.prototypes,
    );

    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).entities,
    ).toHaveLength(1);
  });

  test('accepts a custom Signal only in the provider profile that defines it', async () => {
    const { database, prototypes: standard } = await loadBundledPrototypes();
    const custom = await loadPrototypeDatabase({
      ...database,
      environment: {
        ...database.environment,
        mods: [...database.environment.mods, { name: 'signal-preflight-fixture', version: '1.0' }],
      },
      virtualSignals: [
        ...database.virtualSignals,
        {
          key: 'virtual:profile-only-signal' as (typeof database.virtualSignals)[number]['key'],
          name: 'profile-only-signal',
        },
      ],
    });
    const source = `const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: amount },
  { signal: Signal('virtual', 'profile-only-signal'), value: 2 }
] }] });`;

    const matching = compileWithProvider(source, custom.prototypes);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(matching, options).entities,
    ).toHaveLength(1);

    const mismatched = compileWithProvider(source, standard);
    const error = exportFailure(mismatched);
    expect(error).toMatchObject({
      code: 'CP1002',
      path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1]',
      span: expect.objectContaining({ fileId: mismatched.fileId }),
    });
    expect(error.message).toContain(standard.identity);
    expect(error.message).toContain(standard.environment.factorioVersion);
    expect(error.message).not.toContain(custom.prototypes.identity);
  });

  test('exports grouped power formulas while retaining exact physical Constant defaults', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const E = Signal('virtual', 'signal-E');
const amount = Param.number('Amount', 3, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: (-amount) ** 2 },
  { signal: C, value: -(amount ** 2) },
  { signal: D, value: (-2) ** amount },
  { signal: E, value: 2 ** amount },
] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '3', name: 'Amount', variable: 'x' },
      { type: 'number', number: '9', formula: '(((-x)) ^ (2))', dependent: true },
      { type: 'number', number: '-9', formula: '(-((x) ^ (2)))', dependent: true },
      { type: 'number', number: '-8', formula: '((-2) ^ (x))', dependent: true },
      { type: 'number', number: '8', formula: '((2) ^ (x))', dependent: true },
    ]);
    const json = emitNativeBlueprintJson(native);
    expect(json.blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: {
          sections: [
            {
              filters: [
                { name: 'signal-A', count: 3 },
                { name: 'signal-B', count: 9 },
                { name: 'signal-C', count: -9 },
                { name: 'signal-D', count: -8 },
                { name: 'signal-E', count: 8 },
              ],
            },
          ],
        },
      },
    });
  });

  test('projects fractional and large formula literals while keeping raw defaults in int32', () => {
    const compilation = compile(
      [
        "const A = Signal('virtual', 'signal-A');",
        "const B = Signal('virtual', 'signal-B');",
        "const C = Signal('virtual', 'signal-C');",
        "const D = Signal('virtual', 'signal-D');",
        "const E = Signal('virtual', 'signal-E');",
        "const amount = Param.number('Amount', 10, { variable: 'x' });",
        "const root = Param.number('Root', 9, { variable: 'y' });",
        'const output = new Network();',
        'output += Constant({ sections: [{ filters: [',
        '{ signal: A, value: amount },',
        '{ signal: B, value: amount * 0.5 + 1 },',
        '{ signal: C, value: (amount + 2147483648) - 2147483647 },',
        '{ signal: D, value: root },',
        '{ signal: E, value: root ** 0.5 },',
        '] }] });',
      ].join('\n'),
    );
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const amount = declarations.find(({ label }) => label === 'Amount')!.parameter;
    const root = declarations.find(({ label }) => label === 'Root')!.parameter;
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);

    expect(native.parameters).toEqual([
      { type: 'number', number: '10', name: 'Amount', variable: 'x' },
      { type: 'number', number: '9', name: 'Root', variable: 'y' },
      { type: 'number', number: '6', formula: '((x * 0.5) + 1)', dependent: true },
      {
        type: 'number',
        number: '11',
        formula: '((x + 2147483648) - 2147483647)',
        dependent: true,
      },
      { type: 'number', number: '3', formula: '((y) ^ (0.5))', dependent: true },
    ]);

    const counts = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) => {
      const behavior = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!
        .control_behavior as {
        sections: { sections: { filters: { count: number }[] }[] };
      };
      return behavior.sections.sections[0]!.filters.map(({ count }) => count);
    };
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount, value: 14 },
      { parameter: root, value: 16 },
    ]);
    expect(counts(defaults)).toEqual([10, 6, 11, 9, 3]);
    expect(counts(overridden)).toEqual([14, 8, 15, 16, 4]);
    expect(() =>
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 11 },
        { parameter: root, value: 16 },
      ]),
    ).toThrow(expect.objectContaining({ code: 'CP1000' }));
    expect(() =>
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 14 },
        { parameter: root, value: 2 },
      ]),
    ).toThrow(expect.objectContaining({ code: 'CP1000' }));

    const nativeJson = emitNativeBlueprintJson(native);
    expect(nativeJson.blueprint.entities[0]!.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { name: 'signal-A', count: 10 },
              { name: 'signal-B', count: 6 },
              { name: 'signal-C', count: 11 },
              { name: 'signal-D', count: 9 },
              { name: 'signal-E', count: 3 },
            ],
          },
        ],
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test.each([false, true])(
    'exports authenticated Arithmetic Signal output metadata (mixed numeric: %s)',
    (mixed) => {
      const text = `${mixed ? "const amount = Param.number('Amount', 5);\n" : ''}const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: ${mixed ? 'amount' : '5'}, output: channel });`;
      const compilation = compile(text);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        ...(mixed ? [{ type: 'number', number: '5', name: 'Amount' }] : []),
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Result',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      const projected = emitNativeBlueprintJson(native).blueprint.entities[0]!;
      expect(projected.control_behavior).toMatchObject({
        arithmetic_conditions: {
          first_constant: 2,
          second_constant: 5,
          output_signal: { name: 'parameter-0' },
        },
      });
      expect(
        (projected.control_behavior as { arithmetic_conditions: Record<string, unknown> })
          .arithmetic_conditions.output_signal,
      ).not.toHaveProperty('type');
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
      );
      const concrete = generateBlueprintJson(compilation.resolvedCircuit!.ir);
      expect(concrete.blueprint).not.toHaveProperty('parameters');
      expect(concrete.blueprint.entities).toHaveLength(1);
      expect(concrete.blueprint.entities[0]).toMatchObject({
        control_behavior: {
          arithmetic_conditions: {
            first_constant: 2,
            second_constant: 5,
            output_signal: { name: 'signal-B' },
          },
        },
      });
      const signalParameter = declarations.find(({ label }) => label === 'Result')!;
      const numericParameter = declarations.find(({ label }) => label === 'Amount');
      const defaultPair = sourceApi.bindSourceCompilationCircuit(compilation);
      const defaultReplay = executeResolvedDirectPlan(
        defaultPair.plan,
        defaultPair.resolvedCircuit,
      );
      expect(
        defaultReplay.circuit
          .createSimulation()
          .step()
          .read(defaultReplay.network('output').id)
          .get(signal('virtual', 'signal-B')),
      ).toBe(7);
      const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: signalParameter.parameter, value: signal('item', 'iron-plate') },
        ...(numericParameter === undefined
          ? []
          : [{ parameter: numericParameter.parameter, value: 8 }]),
      ]);
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      expect(
        replay.circuit
          .createSimulation()
          .step()
          .read(replay.network('output').id)
          .get(signal('item', 'iron-plate')),
      ).toBe(mixed ? 10 : 7);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation);
      const resetReplay = executeResolvedDirectPlan(reset.plan, reset.resolvedCircuit);
      expect(
        resetReplay.circuit
          .createSimulation()
          .step()
          .read(resetReplay.network('output').id)
          .get(signal('virtual', 'signal-B')),
      ).toBe(7);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test('does not project a shadowed Arithmetic output parameter equal to its default', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const output = new Network();
const channel = Param.signal('Result', A);
to(output)[A] += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));

    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unused declarations'),
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('a destination binding shadows one default-free output but preserves its live second use', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Result');
const asDestination = new Network();
const asArithmetic = Arithmetic({ left: 0, operation: 'add', right: 1, output: channel });
asArithmetic.as(A);
asArithmetic.to(asDestination);
const shadowedOutput = new Network();
const liveOutput = new Network();
to(shadowedOutput)[A] += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });
liveOutput += Arithmetic({ left: 3, operation: 'add', right: 4, output: channel });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);

    expect(native.parameters).toMatchObject([{ type: 'id', id: 'parameter-0', name: 'Result' }]);
    const outputs = emitNativeBlueprintJson(native).blueprint.entities.map((entity) => {
      const behavior = entity.control_behavior as {
        arithmetic_conditions: { output_signal: Record<string, unknown> };
      };
      return behavior.arithmetic_conditions.output_signal;
    });
    expect(outputs).toEqual([
      { type: 'virtual', name: 'signal-A' },
      { type: 'virtual', name: 'signal-A' },
      { name: 'parameter-0' },
    ]);

    const [result] = sourceApi.listSourceCompilationParameters(compilation);
    expect(sourceApi.listSourceCompilationParameters(compilation)).toHaveLength(1);
    const replacement = signal('item', 'iron-plate', 'uncommon');
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: result!.parameter, value: replacement },
    ]);
    expect(bound.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { output: { kind: 'signal', signal: signal('virtual', 'signal-A') } },
      { output: { kind: 'signal', signal: signal('virtual', 'signal-A') } },
      { output: { kind: 'signal', signal: replacement } },
    ]);
    expect(
      bound.plan.entities.filter(({ configuration }) => configuration?.mode === 'arithmetic'),
    ).toMatchObject([
      { configuration: { output: { kind: 'signal', signal: signal('virtual', 'signal-A') } } },
      { configuration: { output: { kind: 'signal', signal: signal('virtual', 'signal-A') } } },
      { configuration: { output: { kind: 'signal', signal: replacement } } },
    ]);
  });

  test('projects an Arithmetic output parameter only at its unshadowed producer', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Result', A);
const shadowedOutput = new Network();
const liveOutput = new Network();
to(shadowedOutput)[A] += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });
liveOutput += Arithmetic({ left: 3, operation: 'add', right: 4, output: channel });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);

    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Result',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const outputs = emitNativeBlueprintJson(native).blueprint.entities.map((entity) => {
      const behavior = entity.control_behavior as {
        arithmetic_conditions: { output_signal: Record<string, unknown> };
      };
      return behavior.arithmetic_conditions.output_signal;
    });
    expect(outputs).toEqual([{ type: 'virtual', name: 'signal-A' }, { name: 'parameter-0' }]);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test.each([
    { defaultValue: "Signal('item', 'iron-plate')" },
    { defaultValue: "Signal('item', 'iron-plate', 'normal')", quality: 'normal' },
    { defaultValue: "Signal('fluid', 'water')" },
    { defaultValue: "Signal('fluid', 'water', 'normal')", quality: 'normal' },
    { defaultValue: "Signal('virtual', 'signal-A')" },
    { defaultValue: "Signal('virtual', 'signal-A', 'normal')", quality: 'normal' },
  ])(
    'exports native Arithmetic output default $defaultValue in the exact output slot',
    ({ defaultValue, quality }) => {
      const compilation = compile(`const result = Param.signal('Result', ${defaultValue});
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: 3, output: result });`);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Result',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      const arithmetic = emitNativeBlueprintJson(native).blueprint.entities[0]!
        .control_behavior as { arithmetic_conditions: Record<string, unknown> };
      expect(arithmetic.arithmetic_conditions.output_signal).toEqual({
        name: 'parameter-0',
        ...(quality === undefined ? {} : { quality }),
      });
      expect(arithmetic.arithmetic_conditions).toMatchObject({
        first_constant: 2,
        second_constant: 3,
      });
    },
  );

  test('still rejects duplicate Constant filters when their required ID is also a Selector index', () => {
    const compilation = compile(`const channel = Param.signal('Shared channel');
const input = new Network();
const output = new Network();
input += Constant({ sections: [{ filters: [
  { signal: channel, value: 5 },
  { signal: channel, value: 13 },
] }] });
output += Selector({ input, operation: 'select', index: channel });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));

    const error = exportFailure(compilation);
    expect(error.code).toBe('CP1002');
    expect(error.path).toContain('filters[1]');
    expect(error.message).toMatch(/duplicate native Constant filter identity/i);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test.each([
    { operation: 'select', field: 'index_signal', type: 'item', name: 'iron-plate' },
    {
      operation: 'select',
      field: 'index_signal',
      type: 'item',
      name: 'iron-plate',
      quality: 'normal',
    },
    { operation: 'select', field: 'index_signal', type: 'fluid', name: 'water' },
    { operation: 'select', field: 'index_signal', type: 'fluid', name: 'water', quality: 'normal' },
    { operation: 'select', field: 'index_signal', type: 'virtual', name: 'signal-A' },
    {
      operation: 'select',
      field: 'index_signal',
      type: 'virtual',
      name: 'signal-A',
      quality: 'normal',
    },
    { operation: 'count', field: 'count_signal', type: 'item', name: 'iron-plate' },
    {
      operation: 'count',
      field: 'count_signal',
      type: 'item',
      name: 'iron-plate',
      quality: 'normal',
    },
    { operation: 'count', field: 'count_signal', type: 'fluid', name: 'water' },
    { operation: 'count', field: 'count_signal', type: 'fluid', name: 'water', quality: 'normal' },
    { operation: 'count', field: 'count_signal', type: 'virtual', name: 'signal-A' },
    {
      operation: 'count',
      field: 'count_signal',
      type: 'virtual',
      name: 'signal-A',
      quality: 'normal',
    },
  ] as const)(
    'exports a native Selector $operation Signal parameter with $type default $name',
    ({ operation, field, type, name, ...qualityOption }) => {
      const defaultValue = `Signal('${type}', '${name}'${
        'quality' in qualityOption ? `, '${qualityOption.quality}'` : ''
      })`;
      const selector =
        operation === 'select'
          ? `Selector({ input, operation: 'select', index: channel, selectMax: false })`
          : `Selector({ input, operation: 'count', output: channel })`;
      const compilation = compile(`const channel = Param.signal('Channel', ${defaultValue});
const input = new Network();
const output = new Network();
output += ${selector}.at(3, 4);`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      const entity = emitNativeBlueprintJson(native).blueprint.entities[0]!;
      const nativeSignal = (entity.control_behavior as Record<string, unknown>)[field] as
        Record<string, unknown> | undefined;
      expect(entity).toMatchObject({
        entity_number: 1,
        position: { x: 3, y: 4 },
        control_behavior: {
          operation,
          [field]: { name: 'parameter-0' },
        },
      });
      expect(nativeSignal).toEqual({
        name: 'parameter-0',
        ...('quality' in qualityOption ? { quality: qualityOption.quality } : {}),
      });
      expect(nativeSignal).not.toHaveProperty('type');
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
      );
      const declaration = sourceApi.listSourceCompilationParameters(compilation)[0]!;
      const override = signal('virtual', 'signal-override');
      const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: declaration.parameter, value: override },
      ]);
      const selectorProducer = bound.resolvedCircuit.ir.producers.find(
        (producer) => producer.kind === 'selector',
      );
      expect(selectorProducer?.kind).toBe('selector');
      if (selectorProducer?.kind === 'selector') {
        expect(
          selectorProducer.config.operation === 'select'
            ? selectorProducer.config.index
            : selectorProducer.config.output,
        ).toEqual(override);
      }
      const reset = sourceApi.bindSourceCompilationCircuit(compilation);
      expect(reset.resolvedCircuit.ir.producers).toEqual(compilation.resolvedCircuit!.ir.producers);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    },
  );

  test('replaces matching Selector Signal fields across Constant, Arithmetic and Selector', () => {
    const compilation = compile(`const original = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
const constant = Constant({ sections: [{ filters: [{ signal: original, value: 1 }] }] });
output += constant;
output += Arithmetic({ left: input[original], operation: 'add', right: input[original], output: original }).at(2, 3);
output += Selector({ input, operation: 'select', index: original, selectMax: false }).at(4, 5);
output += Selector({ input, operation: 'count', output: original }).at(6, 7);
output += Selector({ input, operation: 'select', index: 2, selectMax: true }).at(8, 9);
const channel = Param.signal('Channel', original);
const marked = Constant({ sections: [{ filters: [{ signal: channel, value: 9 }] }] });
output += marked;`);
    const baseline = emitNativeBlueprintJson(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options),
    ).blueprint.entities;
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const actual = emitNativeBlueprintJson(native).blueprint.entities;
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(actual).toHaveLength(baseline.length);
    for (const [index, entity] of baseline.entries()) {
      expect(actual[index]!.entity_number).toBe(entity!.entity_number);
      if (entity!.name === 'arithmetic-combinator') {
        expect(actual[index]!.control_behavior).toMatchObject({
          arithmetic_conditions: {
            first_signal: { name: 'parameter-0' },
            second_signal: { name: 'parameter-0' },
            output_signal: { name: 'parameter-0' },
          },
        });
      } else if (entity!.name === 'selector-combinator') {
        const behavior = actual[index]!.control_behavior as Record<string, unknown>;
        if (behavior.operation === 'select' && 'index_constant' in behavior) {
          expect(actual[index]).toEqual(entity);
        } else {
          const selectorSignal =
            behavior.operation === 'select' ? behavior.index_signal : behavior.count_signal;
          expect(selectorSignal).toMatchObject({ name: 'parameter-0' });
          expect(selectorSignal).not.toHaveProperty('type');
        }
      }
    }
    expect(actual[actual.length - 1]!.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ name: 'parameter-0' }] }] },
    });
    expect(native.wires).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
    );
  });

  test.each([
    [
      'select.index_signal',
      "Selector({ input, operation: 'select', index: Signal('item', 'signal-A') })",
    ],
    [
      'count.count_signal',
      "Selector({ input, operation: 'count', output: Signal('virtual', 'signal-A', 'rare') })",
    ],
  ])(
    'rejects Selector same-name namespace/quality ambiguity in %s atomically',
    (_slot, selector) => {
      const compilation =
        compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
const input = new Network();
output += ${selector};`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      expect(exportFailure(compilation)).toMatchObject({
        code: 'CP1002',
        path: '$.parameters[0].defaultValue',
        message: expect.stringContaining('different namespace or quality'),
      });
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    },
  );

  test('uses a Signal index as the numeric selector index, while count Signal names its output', () => {
    const compilation =
      compile(`const index = Param.signal('Index', Signal('virtual', 'signal-index'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-count'));
const indexSignal = Signal('virtual', 'signal-index');
const red = Signal('virtual', 'signal-red');
const blue = Signal('virtual', 'signal-blue');
const input = new Network();
const selectOutput = new Network();
const countNetwork = new Network();
input += CC(1 * indexSignal, 8 * red, 4 * blue);
selectOutput += Selector({ input, operation: 'select', index, selectMax: true });
countNetwork += Selector({ input, operation: 'count', output: countOutput });`);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const index = declarations.find(({ label }) => label === 'Index')!;
    const countOutput = declarations.find(({ label }) => label === 'Count output')!;
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: index.parameter, value: signal('virtual', 'signal-override-index') },
      { parameter: countOutput.parameter, value: signal('item', 'iron-plate') },
    ]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation);
    const run = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) => {
      const selectors = pair.resolvedCircuit.ir.producers.filter(
        (producer) => producer.kind === 'selector',
      );
      const select = selectors.find(
        (producer) => producer.kind === 'selector' && producer.config.operation === 'select',
      );
      const count = selectors.find(
        (producer) => producer.kind === 'selector' && producer.config.operation === 'count',
      );
      if (
        select?.kind !== 'selector' ||
        select.config.operation !== 'select' ||
        count?.kind !== 'selector' ||
        count.config.operation !== 'count'
      ) {
        throw new Error('Expected bound select and count Selector configurations.');
      }
      const busInput = {
        red: new SparseBus([
          [signal('virtual', 'signal-index'), 1],
          [signal('virtual', 'signal-red'), 8],
          [signal('virtual', 'signal-blue'), 4],
        ]),
        green: new SparseBus(),
      };
      const selected = evaluateSelector(
        {
          operation: 'select',
          index: select.config.index,
          selectMax: select.config.selectMax,
        },
        busInput,
      );
      const counted = evaluateSelector(
        { operation: 'count', output: count.config.output },
        busInput,
      );
      return { selected, counted };
    };
    const defaultSignals = run(defaults);
    expect(defaultSignals.selected.get(signal('virtual', 'signal-blue'))).toBe(4);
    expect(defaultSignals.selected.get(signal('virtual', 'signal-index'))).toBe(0);
    expect(defaultSignals.counted.get(signal('virtual', 'signal-count'))).toBe(3);
    const overriddenSignals = run(overridden);
    expect(overriddenSignals.selected.get(signal('virtual', 'signal-red'))).toBe(8);
    expect(overriddenSignals.counted.get(signal('item', 'iron-plate'))).toBe(3);
    expect(run(reset)).toEqual(defaultSignals);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('keeps numeric formula indices distinct from a parameterized count output', () => {
    const compilation = compile(`const amount = Param.number('Amount', 2, { variable: 'x' });
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-count'));
const input = new Network();
const selectOutput = new Network();
const countNetwork = new Network();
selectOutput += Selector({ input, operation: 'select', index: amount + 1 });
countNetwork += Selector({ input, operation: 'count', output: countOutput });`);
    const amount = sourceApi
      .listSourceCompilationParameters(compilation)
      .find(({ label }) => label === 'Amount')!;
    const countOutput = sourceApi
      .listSourceCompilationParameters(compilation)
      .find(({ label }) => label === 'Count output')!;
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '2', name: 'Amount', variable: 'x' },
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Count output',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      { type: 'number', number: '3', formula: '(x + 1)', dependent: true },
    ]);
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities[0]!.control_behavior).toMatchObject({ operation: 'select', index_constant: 3 });
    expect(entities[1]!.control_behavior).toMatchObject({
      operation: 'count',
      count_signal: { name: 'parameter-0' },
    });
    const rebound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount.parameter, value: 5 },
      { parameter: countOutput.parameter, value: signal('item', 'iron-plate') },
    ]);
    expect(rebound.resolvedCircuit.ir.producers).toMatchObject([
      { kind: 'selector', config: { operation: 'select', index: 6 } },
      {
        kind: 'selector',
        config: { operation: 'count', output: { type: 'item', name: 'iron-plate' } },
      },
    ]);
  });

  test('exports and binds both Selector Signal slots without re-running the source', () => {
    const key = '__comblang_selector_signal_capture_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const index = Param.signal('Index', Signal('virtual', 'signal-index'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-count'));
const input = new Network();
const selectOutput = new Network();
const countNetwork = new Network();
selectOutput += Selector({ input, operation: 'select', index });
countNetwork += Selector({ input, operation: 'count', output: countOutput });`);
      expect(globals[key]).toBe(1);
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      sourceApi.bindSourceCompilationCircuit(
        compilation,
        declarations.map(({ parameter, defaultValue }) => ({ parameter, value: defaultValue })),
      );
      sourceApi.bindSourceCompilationCircuit(compilation);
      sourceApi.sourceCompilationArtifact(compilation);
      expect(globals[key]).toBe(1);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('replaces matching Constant and Arithmetic Signal slots without changing other native fields', () => {
    const compilation = compile(`const original = Signal('virtual', 'signal-A', 'normal');
const result = Param.signal('Result', original);
const plate = Signal('item', 'iron-plate');
const input = CC(3 * original, 4 * plate);
const output = new Network();
output += Arithmetic({ left: input[original], operation: 'add', right: input[original], output: result }).at(2, 3);
output += Arithmetic({ left: input[original], operation: 'multiply', right: input[plate], output: original }).at(4, 5);
output += Arithmetic({ left: Each(input), operation: 'subtract', right: 9, output: Each }).at(6, 7);`);
    const concrete = structuredClone(
      emitNativeBlueprintJson(buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options))
        .blueprint.entities,
    );
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const actual = emitNativeBlueprintJson(native).blueprint.entities;
    const replacePlaceholder = (signalField: Record<string, unknown>) => {
      const { type: _type, ...preserved } = signalField;
      return { ...preserved, name: 'parameter-0' };
    };
    const constantBehavior = concrete[0]!.control_behavior as {
      sections: { sections: { filters: Record<string, unknown>[] }[] };
    };
    const firstFilter = constantBehavior.sections.sections[0]!.filters[0]!;
    const { type: _constantType, ...preservedFilter } = firstFilter;
    constantBehavior.sections.sections[0]!.filters[0] = {
      ...preservedFilter,
      name: 'parameter-0',
    };
    const arithmeticEntities = concrete.slice(1);
    for (const [index, entity] of arithmeticEntities.slice(0, 2).entries()) {
      const behavior = entity.control_behavior as {
        arithmetic_conditions: Record<string, unknown>;
      };
      const conditions = behavior.arithmetic_conditions;
      conditions.first_signal = replacePlaceholder(
        conditions.first_signal as Record<string, unknown>,
      );
      if (index === 0) {
        conditions.second_signal = replacePlaceholder(
          conditions.second_signal as Record<string, unknown>,
        );
      }
      conditions.output_signal = replacePlaceholder(
        conditions.output_signal as Record<string, unknown>,
      );
    }
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Result',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(actual).toEqual(concrete);
    expect(actual[3]).toEqual(concrete[3]);
    expect(native.wires).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
    );
  });

  test('compiles the complete documented numeric metadata example and exports its exact rows', () => {
    const page = readFileSync(
      new URL('../../../docs/native-objects-deciders-and-parameters.md', import.meta.url),
      'utf8',
    );
    const example = page.match(/### Numeric metadata[\s\S]*?```ts\r?\n([\s\S]*?)```/)?.[1];
    expect(example).toBeDefined();
    const compilation = compile(example!);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).parameters,
    ).toEqual([
      { type: 'number', number: '5', name: 'Multiplier', variable: 'x' },
      { type: 'number', number: '111', name: 'Limit', formula: 'x * 2', dependent: true },
    ]);
  });

  test.each([
    { variable: '', formula: '', dependent: false },
    { formula: ' 未知(x) + ( \n', dependent: true },
    { variable: 'x', formula: 'x + missing', dependent: false },
    { variable: 'same', formula: 'other + 1' },
  ])('copies opaque metadata and keeps exact declaration order: %j', (metadata) => {
    const compilation =
      compile(`const first = Param.number('First', 5, ${JSON.stringify(metadata)});
const second = Param.number('Second', 111, { variable: 'same', formula: 'same + (', dependent: true });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: first },
  { signal: Signal('virtual', 'signal-B'), value: second },
  { signal: Signal('virtual', 'signal-C'), value: first },
] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'First', ...metadata },
      {
        type: 'number',
        number: '111',
        name: 'Second',
        variable: 'same',
        formula: 'same + (',
        dependent: true,
      },
    ]);
    expect(native.entities).toHaveLength(1);
    expect(native.parameters!.every(Object.isFrozen)).toBe(true);
    validateNativeBlueprintFcir(native);
    expect(
      JSON.parse(JSON.stringify(emitNativeBlueprintJson(native))).blueprint.parameters,
    ).toEqual(native.parameters);
  });

  test.each(['', ', {}', ', undefined'])(
    'keeps absent and empty metadata native shapes unchanged: %s',
    (suffix) => {
      const compilation = compile(
        exactSource.replace("Param.number('Amount', 5)", `Param.number('Amount', 5${suffix})`),
      );
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      expect(declarations[0]).not.toHaveProperty('metadata');
      expect(
        sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).parameters,
      ).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
    },
  );

  test('exports repeated metadata handles across families without source rerun or artifact mutation', () => {
    const key = '__comblang_formula_metadata_executions';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(
        `globalThis.${key} += 1;\n${mixedSource.replace("Param.number('Amount', 5)", "Param.number('Amount', 5, { variable: 'x', formula: 'unknown(x)', dependent: false })")}`,
      );
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const plan = compilation.plan;
      const circuit = compilation.resolvedCircuit;
      const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      sourceApi.bindSourceCompilationCircuit(compilation, [{ parameter, value: 41 }]);
      const first = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const second = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(second).toEqual(first);
      expect(first.parameters).toEqual([
        {
          type: 'number',
          number: '5',
          name: 'Amount',
          variable: 'x',
          formula: 'unknown(x)',
          dependent: false,
        },
      ]);
      expect(first.entities).toEqual(buildNativeBlueprintFcir(circuit!.ir, options).entities);
      expect(first.wires).toEqual(buildNativeBlueprintFcir(circuit!.ir, options).wires);
      expect(globals[key]).toBe(1);
      expect(compilation.plan).toBe(plan);
      expect(compilation.resolvedCircuit).toBe(circuit);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test.each([
    {
      declarations:
        "const amount = Param.number('Unused formula', 5, { formula: 'x + 1', dependent: true });",
      value: '3',
      path: '$.parameters[0]',
    },
    {
      declarations: "const amount = Param.number('Out of range', 2147483648, { formula: '0' });",
      value: 'amount',
      path: '$.parameters[0].defaultValue',
    },
    {
      declarations:
        "const amount = Param.number('First', 5, { variable: 'x' }); const duplicate = Param.number('Second', 5, { variable: 'y', formula: 'x' });",
      value: 'amount',
      path: '$.parameters[1].defaultValue',
    },
  ])(
    'metadata does not relax unused/int32/original constraints: $path',
    ({ declarations, value, path }) => {
      const compilation = compile(`${declarations}
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: ${value} },
  ${declarations.includes('duplicate') ? "{ signal: Signal('virtual', 'signal-B'), value: duplicate }," : ''}
] }] });`);
      expect(exportFailure(compilation)).toMatchObject({ code: 'CP1002', path });
    },
  );

  test('preserves positional numeric formula metadata with defaults in actual Constant slots', () => {
    const compilation =
      compile(`const multiplier = Param.number('Multiplier', 5, { variable: 'x' });
const limit = Param.number('Limit', 111, { formula: ${JSON.stringify(' x * 2\n')}, dependent: true });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: multiplier },
  { signal: Signal('virtual', 'signal-B'), value: limit },
] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Multiplier', variable: 'x' },
      { type: 'number', number: '111', name: 'Limit', formula: ' x * 2\n', dependent: true },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.parameters).toEqual(native.parameters);
    expect(
      sourceApi
        .listSourceCompilationParameters(compilation)
        .map(({ defaultValue }) => defaultValue),
    ).toEqual([5, 111]);
  });

  test('retains explicit native formula dependencies without evaluating or changing topology', () => {
    const key = '__comblang_explicit_formula_dependency_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const input = Param.number('Input', 4, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const result = declarations.find(({ label }) => label === 'Result')!;
      const count = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) => {
        const json = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint;
        const constant = json.entities.find(({ name }) => name === 'constant-combinator');
        return (
          constant!.control_behavior as {
            sections: { sections: { filters: { count: number }[] }[] };
          }
        ).sections.sections[0]!.filters[0]!.count;
      };

      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      expect(count(defaults)).toBe(111);
      const explicitResultOverride = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: result.parameter, value: 222 },
      ]);
      expect(count(explicitResultOverride)).toBe(222);

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '4', name: 'Input', variable: 'x' },
        { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
      ]);
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(defaults.resolvedCircuit.ir, options).entities,
      );
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(defaults.resolvedCircuit.ir, options).wires,
      );
      expect(native.entities).toHaveLength(1);
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('keeps local nominal binding separate from native global formula replacement', () => {
    const key = '__comblang_local_native_formula_boundary_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const input = Param.number('Input x', 17, { variable: 'x' });
const typed = input * 2 + 3;
const opaque = Param.number('Final z', 700003, { formula: 'y*2', dependent: true });
const output = new Network();
output += CC(
  input * Signal('virtual', 'signal-A'),
  typed * Signal('virtual', 'signal-C'),
  17 * Signal('virtual', 'signal-D'),
  opaque * Signal('virtual', 'signal-E'),
);`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const input = declarations.find(({ label }) => label === 'Input x')!;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: input.parameter, value: 4 },
      ]);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
      const counts = (pair: typeof defaults) => {
        const filters = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!
          .control_behavior as {
          sections: { sections: { filters: { name: string; count: number }[] }[] };
        };
        return Object.fromEntries(
          filters.sections.sections.flatMap((section) =>
            section.filters.map(({ name, count }) => [name, count]),
          ),
        );
      };

      expect(counts(defaults)).toEqual({
        'signal-A': 17,
        'signal-C': 37,
        'signal-D': 17,
        'signal-E': 700003,
      });
      expect(counts(bound)).toEqual({
        'signal-A': 4,
        'signal-C': 11,
        'signal-D': 17,
        'signal-E': 700003,
      });
      expect(reset).toEqual(defaults);
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('retains automatically defaulted numeric formula dependencies when they have hardware slots', () => {
    const compilation = compile(`const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(input * Signal('virtual', 'signal-B'), result * Signal('virtual', 'signal-A'));`);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const inputDefault = declarations[0]!.defaultValue as number;
    expect(declarations).toMatchObject([
      { label: 'Input', metadata: { variable: 'x' } },
      { label: 'Result', defaultValue: 111 },
    ]);
    expect(inputDefault).toBeGreaterThan(0);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: String(inputDefault), name: 'Input', variable: 'x' },
      { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
    ]);
    expect(
      generateBlueprintJson(compilation.resolvedCircuit!.ir).blueprint.entities[0]!
        .control_behavior,
    ).toMatchObject({
      sections: { sections: [{ filters: [{ count: inputDefault }, { count: 111 }] }] },
    });
  });

  test('exports transitive formula-only automatic dependencies in declaration order', () => {
    const compilation =
      compile(`const result = Param.number('Result', 111, { formula: 'middle + y', dependent: true });
const middle = Param.number('Middle', 20, { variable: 'middle', formula: 'x * 2', dependent: true });
const input = Param.number('Input', undefined, { variable: 'x' });
const offset = Param.number('Offset', undefined, { variable: 'y' });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const inputDefault = declarations[2]!.defaultValue as number;
    const offsetDefault = declarations[3]!.defaultValue as number;
    expect(new Set([111, 20, inputDefault, offsetDefault]).size).toBe(4);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '111', name: 'Result', formula: 'middle + y', dependent: true },
      {
        type: 'number',
        number: '20',
        name: 'Middle',
        variable: 'middle',
        formula: 'x * 2',
        dependent: true,
      },
      { type: 'number', number: String(inputDefault), name: 'Input', variable: 'x' },
      { type: 'number', number: String(offsetDefault), name: 'Offset', variable: 'y' },
    ]);

    const pair = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[2]!.parameter, value: 9 },
      { parameter: declarations[3]!.parameter, value: 12 },
    ]);
    expect(
      generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!.control_behavior,
    ).toMatchObject({ sections: { sections: [{ filters: [{ count: 111 }] }] } });
  });

  test('avoids native formula-only automatic defaults colliding with literal and explicit originals', () => {
    const compilation = compile(`const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const fixed = Param.number('Fixed', 3);
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'), 2 * Signal('virtual', 'signal-B'), fixed * Signal('virtual', 'signal-C'));`);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const inputDefault = declarations[0]!.defaultValue as number;
    expect(inputDefault).not.toBe(2);
    expect(inputDefault).not.toBe(3);
    expect(inputDefault).not.toBe(111);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: String(inputDefault), name: 'Input', variable: 'x' },
      { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
      { type: 'number', number: '3', name: 'Fixed' },
    ]);
    expect(
      generateBlueprintJson(compilation.resolvedCircuit!.ir).blueprint.entities[0]!
        .control_behavior,
    ).toMatchObject({
      sections: { sections: [{ filters: [{ count: 111 }, { count: 2 }, { count: 3 }] }] },
    });
  });

  test('retains automatic formula cycles without evaluation or binding their cycle peers', () => {
    const compilation =
      compile(`const first = Param.number('First', undefined, { variable: 'first', formula: 'second + 1', dependent: true });
const second = Param.number('Second', undefined, { variable: 'second', formula: 'first + 1', dependent: true });
const output = new Network();
output += CC(first * Signal('virtual', 'signal-A'));`);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    const firstDefault = declarations[0]!.defaultValue as number;
    const secondDefault = declarations[1]!.defaultValue as number;
    expect(firstDefault).not.toBe(secondDefault);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      {
        type: 'number',
        number: String(firstDefault),
        name: 'First',
        variable: 'first',
        formula: 'second + 1',
        dependent: true,
      },
      {
        type: 'number',
        number: String(secondDefault),
        name: 'Second',
        variable: 'second',
        formula: 'first + 1',
        dependent: true,
      },
    ]);
    const overriddenCyclePeer = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[1]!.parameter, value: 99 },
    ]);
    expect(
      generateBlueprintJson(overriddenCyclePeer.resolvedCircuit.ir).blueprint.entities[0]!
        .control_behavior,
    ).toMatchObject({ sections: { sections: [{ filters: [{ count: firstDefault }] }] } });
  });

  test('binds and exports automatic formula-only dependencies without changing local hardware', () => {
    const key = '__comblang_automatic_formula_only_dependency_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const input = declarations[0]!;
      const result = declarations[1]!;
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const count = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) => {
        const json = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint;
        const constant = json.entities.find(({ name }) => name === 'constant-combinator');
        return (
          constant!.control_behavior as {
            sections: { sections: { filters: { count: number }[] }[] };
          }
        ).sections.sections[0]!.filters[0]!.count;
      };

      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const inputOverride = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: input.parameter, value: 9 },
      ]);
      const resultOverride = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: result.parameter, value: 222 },
      ]);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);

      expect(input.defaultValue).toBeGreaterThan(0);
      expect(input.defaultValue).not.toBe(111);
      expect(count(defaults)).toBe(111);
      expect(count(inputOverride)).toBe(111);
      expect(count(resultOverride)).toBe(222);
      expect(reset).toEqual(defaults);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        {
          type: 'number',
          number: String(input.defaultValue),
          name: 'Input',
          variable: 'x',
        },
        { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
      ]);
      expect(native.entities).toHaveLength(1);
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('allows an explicit original formula-only Input override without a hardware effect', () => {
    const compilation = compile(`const input = Param.number('Input', 4, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    const input = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: input.parameter, value: 9 },
    ]);
    expect(
      generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint.entities[0]!.control_behavior,
    ).toMatchObject({ sections: { sections: [{ filters: [{ count: 111 }] }] } });
  });

  test('still refuses unrelated automatic numbers during source configuration binding', () => {
    const compilation = compile(`const input = Param.number('Input', undefined, { variable: 'x' });
const unrelated = Param.number('Unrelated');
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);

    expect(() => sourceApi.bindSourceCompilationCircuit(compilation)).toThrow(
      expect.objectContaining({
        code: 'CP1001',
        path: '$.bindings',
        message: expect.stringContaining(
          'parameter "Unrelated" is not used by this configuration set',
        ),
      }),
    );
  });

  test('does not authorize automatic dependencies hidden by opaque formula syntax', () => {
    const compilation = compile(`const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: 'x + unknown(x)', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);

    expect(() => sourceApi.bindSourceCompilationCircuit(compilation)).toThrow(
      expect.objectContaining({
        code: 'CP1001',
        path: '$.bindings',
        message: expect.stringContaining('parameter "Input" is not used by this configuration set'),
      }),
    );
  });

  test('authenticates formula-only overrides against the exact owning parameter session', () => {
    const text = `const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`;
    const owner = compile(text);
    const foreign = compile(text);
    const foreignInput = sourceApi.listSourceCompilationParameters(foreign)[0]!;

    expect(() =>
      sourceApi.bindSourceCompilationCircuit(owner, [
        { parameter: foreignInput.parameter, value: 9 },
      ]),
    ).toThrow(expect.objectContaining({ path: '$.bindings[0].parameter' }));
  });

  test('retains formula-only overrides in complete source test snapshots for typed roots', () => {
    const key = '__comblang_formula_only_test_snapshot_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const input = Param.number('Input', 4, { variable: 'input', formula: '2*x+3', dependent: true });
const hidden = Param.number('Hidden', undefined, { variable: 'x' });
const output = new Network();
output += CC((input + 1) * Signal('virtual', 'signal-A'));`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const snapshot = [{ id: 1, value: 9 }];
      const result = runSourceCompilationTests(
        compilation,
        `test('complete formula dependency snapshot', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(5);
});`,
        { parameters: snapshot },
      );

      expect(result).toMatchObject({ passed: 1, failed: 0 });
      expect(snapshot).toEqual([{ id: 1, value: 9 }]);
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('does not synthesize dependencies for constant explicit formulas', () => {
    const compilation =
      compile(`const result = Param.number('Result', 111, { formula: '2 + 3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).parameters,
    ).toEqual([
      { type: 'number', number: '111', name: 'Result', formula: '2 + 3', dependent: true },
    ]);
  });

  test('retains transitive explicit formula dependencies in declaration order and terminates cycles', () => {
    const transitive =
      compile(`const result = Param.number('Result', 111, { formula: 'middle + 1', dependent: true });
const middle = Param.number('Middle', 20, { variable: 'middle', formula: 'x * 2', dependent: true });
const input = Param.number('Input', 4, { variable: 'x' });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    const transitiveNative = sourceApi.exportSourceCompilationNativeBlueprint(transitive, options);
    expect(transitiveNative.parameters).toEqual([
      { type: 'number', number: '111', name: 'Result', formula: 'middle + 1', dependent: true },
      {
        type: 'number',
        number: '20',
        name: 'Middle',
        variable: 'middle',
        formula: 'x * 2',
        dependent: true,
      },
      { type: 'number', number: '4', name: 'Input', variable: 'x' },
    ]);

    const cycle =
      compile(`const first = Param.number('First', 10, { variable: 'first', formula: 'second + 1', dependent: true });
const second = Param.number('Second', 20, { variable: 'second', formula: 'first + 1', dependent: true });
const output = new Network();
output += CC(first * Signal('virtual', 'signal-A'));`);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(cycle, options).parameters).toEqual([
      {
        type: 'number',
        number: '10',
        name: 'First',
        variable: 'first',
        formula: 'second + 1',
        dependent: true,
      },
      {
        type: 'number',
        number: '20',
        name: 'Second',
        variable: 'second',
        formula: 'first + 1',
        dependent: true,
      },
    ]);
  });

  test('preserves unknown variables and opaque native formula syntax without inferring partial dependencies', () => {
    const unknownVariable =
      compile(`const result = Param.number('Result', 111, { formula: 'futureValue + 1', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(unknownVariable, options).parameters,
    ).toEqual([
      {
        type: 'number',
        number: '111',
        name: 'Result',
        formula: 'futureValue + 1',
        dependent: true,
      },
    ]);

    const opaque = compile(`const first = Param.number('First', 4, { variable: 'shared' });
const second = Param.number('Second', 6, { variable: 'shared' });
const result = Param.number('Result', 111, { formula: 'unknown(shared)', dependent: true });
const output = new Network();
output += CC(first * Signal('virtual', 'signal-A'), second * Signal('virtual', 'signal-B'), result * Signal('virtual', 'signal-C'));`);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(opaque, options).parameters).toEqual([
      { type: 'number', number: '4', name: 'First', variable: 'shared' },
      { type: 'number', number: '6', name: 'Second', variable: 'shared' },
      {
        type: 'number',
        number: '111',
        name: 'Result',
        formula: 'unknown(shared)',
        dependent: true,
      },
    ]);
  });

  test('rejects ambiguous reachable numeric variable owners at the referring formula', () => {
    const compilation = compile(`const first = Param.number('First', 4, { variable: 'shared' });
const second = Param.number('Second', 6, { variable: 'shared' });
const result = Param.number('Result', 111, { formula: 'shared + 1', dependent: true });
const output = new Network();
output += CC(first * Signal('virtual', 'signal-A'), second * Signal('virtual', 'signal-B'), result * Signal('virtual', 'signal-C'));`);
    const resultSource = sourceApi
      .listSourceCompilationParameters(compilation)
      .find(({ label }) => label === 'Result')!.source;
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[2].metadata.formula',
      span: resultSource,
      message: expect.stringContaining('multiple numeric variable owners'),
    });
  });

  test('keeps unused declarations subject to the existing native export policy', () => {
    const compilation = compile(`const unused = Param.number('Unused', 4, { variable: 'x' });
const result = Param.number('Result', 111, { formula: 'futureValue + 1', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unused declarations'),
    });
  });

  test('emits an explicit-string dependency once when typed formulas use it too', () => {
    const compilation = compile(`const input = Param.number('Input', 4, { variable: 'x' });
const result = Param.number('Result', 111, { formula: 'x + 1', dependent: true });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: input * 2 },
  { signal: Signal('virtual', 'signal-B'), value: result },
] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '4', name: 'Input', variable: 'x' },
      { type: 'number', number: '111', name: 'Result', formula: 'x + 1', dependent: true },
      { type: 'number', number: '8', formula: '(x * 2)', dependent: true },
    ]);
    expect(
      native.parameters!.filter(
        (parameter) => parameter.type === 'number' && parameter.name === 'Input',
      ),
    ).toHaveLength(1);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ count: 8 }, { count: 111 }] }] },
    });
  });

  test.each([
    ['AND', 'input[A] > amount && input[A] < upper', [5, 19], ['and', 'and']],
    ['OR', 'input[A] > amount || input[A] < upper', [5, 19], ['and', 'or']],
    [
      'distributed AND',
      '(input[A] > amount || input[A] == 0) && (input[A] < upper || input[A] == 5)',
      [5, 19, 5, 5, 0, 19, 0, 5],
      ['and', 'and', 'or', 'and', 'or', 'and', 'or', 'and'],
    ],
    [
      'repeated handle',
      'input[A] > amount && (input[A] < upper || input[A] != amount)',
      [5, 19, 5, 5],
      ['and', 'and', 'or', 'and'],
    ],
    [
      'two repeated handles',
      '(input[A] > upper || input[A] > amount) && (input[A] <= upper || input[A] != amount)',
      [19, 19, 19, 5, 5, 19, 5, 5],
      ['and', 'and', 'or', 'and', 'or', 'and', 'or', 'and'],
    ],
  ])(
    'exports %s leaf occurrences in the existing native row order',
    (_name, condition, constants, types) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
const upper = Param.number('Upper', 19);
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
output += Decider({ condition: ${condition}, outputs: [input[A], 2 * A], elseOutputs: [3 * A] });`);
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      sourceApi.bindSourceCompilationParameters(
        compilation,
        declarations.map(({ parameter }, index) => ({ parameter, value: 70 + index })),
      );
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '19', name: 'Upper' },
        { type: 'number', number: '5', name: 'Amount' },
      ]);
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
      );
      expect(native.entities).toHaveLength(1);
      const behavior = emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
        decider_conditions: { conditions: { constant: number; compare_type: string }[] };
      };
      expect(behavior.decider_conditions.conditions.map(({ constant }) => constant)).toEqual(
        constants,
      );
      expect(
        behavior.decider_conditions.conditions.map(({ compare_type }) => compare_type),
      ).toEqual(types);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    },
  );

  test('retains row expansion limits and retryability for parameterized compound conditions', () => {
    const compilation = compile(`${exactSource}
const input = new Network();
output += Decider({ condition: (input[A] > amount || input[A] == 0) && (input[A] < 19 || input[A] == 5), outputs: [input[A]] });`);
    const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(() =>
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, {
        ...options,
        maxDeciderConditionRows: 7,
      }),
    ).toThrow(/limit of 7 rows/);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, {
      ...options,
      maxDeciderConditionRows: 8,
    });
    expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
    expect(native.entities).toHaveLength(2);
  });

  test('rejects equal originals across two compound leaves without returning partial metadata', () => {
    const compilation = compile(`${exactSource}
const other = Param.number('Other', 5);
const input = new Network();
output += Decider({ condition: input[A] > amount || input[A] < other, outputs: [input[A]] });`);
    const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[1].defaultValue',
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
  });

  test.each(['selector', 'scalar decider', 'wildcard decider'])(
    'exports a real %s numeric slot without changing concrete artifacts',
    (family) => {
      const device =
        family === 'selector'
          ? "Selector({ input, operation: 'select', index: amount, selectMax: false })"
          : `Decider({ condition: ${family === 'scalar decider' ? 'input[A]' : 'Each(input)'} > amount, outputs: [input[A]] })`;
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
output += ${device};`);
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const concrete = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
      expect(native.entities).toEqual(concrete.entities);
      expect(native.wires).toEqual(concrete.wires);
      const json = emitNativeBlueprintJson(native);
      expect(json.blueprint.parameters).toEqual(native.parameters);
      expect(json.blueprint.entities[0]).toMatchObject({
        control_behavior:
          family === 'selector'
            ? { operation: 'select', index_constant: 5, select_max: false }
            : {
                decider_conditions: {
                  conditions: [
                    {
                      constant: 5,
                      comparator: '>',
                      first_signal: {
                        type: 'virtual',
                        name: family === 'scalar decider' ? 'signal-A' : 'signal-each',
                      },
                    },
                  ],
                },
              },
      });
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    },
  );

  test('exports a real Constant count through the normal emitter without changing concrete artifacts', () => {
    const compilation = compile(exactSource);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const concrete = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const json = emitNativeBlueprintJson(native);
    expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
    expect(native.entities).toEqual(concrete.entities);
    expect(native.wires).toEqual(concrete.wires);
    expect(native.entities).toHaveLength(1);
    expect(json.blueprint.entities[0]).toMatchObject({
      name: 'constant-combinator',
      control_behavior: {
        sections: { sections: [{ filters: [{ type: 'virtual', name: 'signal-A', count: 5 }] }] },
      },
    });
    expect(json.blueprint.parameters).toEqual(native.parameters);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('projects authenticated Constant Signal defaults to placeholders without changing local binding', () => {
    const key = '__comblang_native_signal_export_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const amount = Param.number('Amount', 5);
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: amount },
  { signal: Signal('item', 'iron-plate'), value: 7 },
  { signal: Signal('fluid', 'water'), value: 11 },
] }] });
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: 13 }] }] });
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: 17 }] }] });`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const localParameter = declarations.find(({ kind }) => kind === 'signal')!.parameter;
      const local = sourceApi.bindSourceCompilationParameters(compilation, [
        { parameter: localParameter, value: signal('virtual', 'signal-B') },
      ]);
      const filtersByEntity = (
        entities: ReturnType<typeof generateBlueprintJson>['blueprint']['entities'],
      ) =>
        entities.map(
          (entity) =>
            (
              entity.control_behavior as {
                sections: {
                  sections: { filters: { type?: string; name: string; count: number }[] }[];
                };
              }
            ).sections.sections[0]!.filters,
        );
      const localRows = filtersByEntity(generateBlueprintJson(local).blueprint.entities);
      expect(
        localRows.map((rows) => rows.map(({ type, name, count }) => ({ type, name, count }))),
      ).toEqual([
        [
          { type: 'virtual', name: 'signal-B', count: 5 },
          { type: undefined, name: 'iron-plate', count: 7 },
          { type: 'fluid', name: 'water', count: 11 },
        ],
        [{ type: 'virtual', name: 'signal-B', count: 5 }],
        [{ type: 'virtual', name: 'signal-A', count: 13 }],
        [{ type: 'virtual', name: 'signal-A', count: 17 }],
      ]);

      const defaultPair = sourceApi.bindSourceCompilationCircuit(compilation);
      const defaultRows = filtersByEntity(
        generateBlueprintJson(defaultPair.resolvedCircuit.ir).blueprint.entities,
      );
      expect(
        defaultRows.map((rows) => rows.map(({ type, name, count }) => ({ type, name, count }))),
      ).toEqual([
        [
          { type: 'virtual', name: 'signal-A', count: 5 },
          { type: undefined, name: 'iron-plate', count: 7 },
          { type: 'fluid', name: 'water', count: 11 },
        ],
        [{ type: 'virtual', name: 'signal-A', count: 5 }],
        [{ type: 'virtual', name: 'signal-A', count: 13 }],
        [{ type: 'virtual', name: 'signal-A', count: 17 }],
      ]);

      expect(() =>
        sourceApi.exportSourceCompilationNativeBlueprint(compilation, {
          ...options,
          maxDeciderConditionRows: 0,
        }),
      ).toThrow(RangeError);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const retry = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(retry).toEqual(native);
      expect(globals[key]).toBe(1);
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount' },
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      const rows = filtersByEntity(emitNativeBlueprintJson(native).blueprint.entities);
      expect(
        rows.map((entityRows) =>
          entityRows.map(({ type, name, count }) => ({ type, name, count })),
        ),
      ).toEqual([
        [
          { type: undefined, name: 'parameter-0', count: 5 },
          { type: undefined, name: 'iron-plate', count: 7 },
          { type: 'fluid', name: 'water', count: 11 },
        ],
        [{ type: undefined, name: 'parameter-0', count: 5 }],
        [{ type: undefined, name: 'parameter-0', count: 13 }],
        [{ type: undefined, name: 'parameter-0', count: 17 }],
      ]);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
      );
      expect(native.entities).toHaveLength(4);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('projects normal-quality item, fluid, and virtual defaults across matching Constant rows', () => {
    const compilation = compile(`const plate = Param.signal('Plate', Signal('iron-plate'));
const amount = Param.number('Amount', 9, { variable: 'x' });
const water = Param.signal('Water', Signal('fluid', 'water', 'normal'));
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ isOn: false, sections: [
  { active: false, multiplier: 1.5, group: 'Mixed', filters: [
    { signal: plate, value: amount * 2 },
    { signal: water, value: 3 },
    { signal: channel, value: 5 },
    { signal: Signal('item', 'iron-gear-wheel', 'rare'), value: 7 },
  ] },
  { active: false, multiplier: 1, group: 'Concrete matches', filters: [
    { signal: Signal('item', 'iron-plate', 'normal'), value: 2 },
    { signal: Signal('fluid', 'water'), value: 4 },
    { signal: Signal('virtual', 'signal-A', 'normal'), value: 6 },
  ] },
  { active: true, multiplier: -2, filters: [
    { signal: plate, value: 8 },
    { signal: water, value: 10 },
  ] },
] }).at(4.5, -0.5);
output += Constant({ sections: [{ filters: [
  { signal: Signal('iron-plate'), value: 11 },
  { signal: Signal('fluid', 'water', 'normal'), value: 12 },
] }] }).at(-4.5, 0.5);`);

    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const localParameterByLabel = new Map(
      sourceApi
        .listSourceCompilationParameters(compilation)
        .map(({ label, kind, parameter }) => [label, { kind, parameter }] as const),
    );
    const local = sourceApi.bindSourceCompilationParameters(compilation, [
      { parameter: localParameterByLabel.get('Plate')!.parameter, value: signal('copper-plate') },
      {
        parameter: localParameterByLabel.get('Water')!.parameter,
        value: signal('fluid', 'crude-oil'),
      },
      {
        parameter: localParameterByLabel.get('Channel')!.parameter,
        value: signal('virtual', 'signal-B'),
      },
    ]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const emitted = emitNativeBlueprintJson(native);
    type ProjectedFilter = {
      type?: string;
      name?: string;
      quality?: string;
      [key: string]: unknown;
    };
    type ProjectedEntity = {
      control_behavior?: {
        sections?: { sections?: { filters?: ProjectedFilter[] }[] };
      };
    };
    const expectedEntities = structuredClone(
      emitNativeBlueprintJson(buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options))
        .blueprint.entities,
    ) as unknown as ProjectedEntity[];
    const placeholderByIdentity = new Map([
      ['item\u0000iron-plate\u0000', 'parameter-0'],
      ['fluid\u0000water\u0000', 'parameter-1'],
      ['virtual\u0000signal-A\u0000', 'parameter-2'],
    ]);
    for (const entity of expectedEntities) {
      for (const section of entity.control_behavior?.sections?.sections ?? []) {
        for (const filter of section.filters ?? []) {
          const identity = `${filter.type ?? 'item'}\u0000${filter.name}\u0000${filter.quality === 'normal' ? '' : (filter.quality ?? '')}`;
          const placeholder = placeholderByIdentity.get(identity);
          if (placeholder === undefined) continue;
          delete filter.type;
          filter.name = placeholder;
        }
      }
    }

    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Plate',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      { type: 'number', number: '9', name: 'Amount', variable: 'x' },
      {
        type: 'id',
        id: 'parameter-1',
        name: 'Water',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-2',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      { type: 'number', number: '18', formula: '(x * 2)', dependent: true },
    ]);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(native);
    expect(emitted.blueprint.entities).toEqual(expectedEntities);

    const rowsByEntity = (
      entities: ReturnType<typeof generateBlueprintJson>['blueprint']['entities'],
    ) =>
      entities.map((entity) => {
        const behavior = entity.control_behavior as {
          sections: { sections: { filters: { type?: string; name: string; count: number }[] }[] };
        };
        return behavior.sections.sections.flatMap(({ filters: rows }) =>
          rows.map(({ type, name, count }) => ({ type, name, count })),
        );
      });
    const localRows = rowsByEntity(generateBlueprintJson(local).blueprint.entities);
    const defaultRows = rowsByEntity(
      generateBlueprintJson(compilation.resolvedCircuit!.ir).blueprint.entities,
    );
    expect(defaultRows).toEqual([
      [
        { type: undefined, name: 'iron-plate', count: 18 },
        { type: 'fluid', name: 'water', count: 3 },
        { type: 'virtual', name: 'signal-A', count: 5 },
        { type: undefined, name: 'iron-gear-wheel', count: 7 },
        { type: undefined, name: 'iron-plate', count: 2 },
        { type: 'fluid', name: 'water', count: 4 },
        { type: 'virtual', name: 'signal-A', count: 6 },
        { type: undefined, name: 'iron-plate', count: 8 },
        { type: 'fluid', name: 'water', count: 10 },
      ],
      [
        { type: undefined, name: 'iron-plate', count: 11 },
        { type: 'fluid', name: 'water', count: 12 },
      ],
    ]);
    expect(localRows).toEqual([
      [
        { type: undefined, name: 'copper-plate', count: 18 },
        { type: 'fluid', name: 'crude-oil', count: 3 },
        { type: 'virtual', name: 'signal-B', count: 5 },
        { type: undefined, name: 'iron-gear-wheel', count: 7 },
        { type: undefined, name: 'iron-plate', count: 2 },
        { type: 'fluid', name: 'water', count: 4 },
        { type: 'virtual', name: 'signal-A', count: 6 },
        { type: undefined, name: 'copper-plate', count: 8 },
        { type: 'fluid', name: 'crude-oil', count: 10 },
      ],
      [
        { type: undefined, name: 'iron-plate', count: 11 },
        { type: 'fluid', name: 'water', count: 12 },
      ],
    ]);

    expect(native.wires).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
    );
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('replays the generated Constant Signal template against the reported placed export', async () => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: channel, value: 5 },
        { signal: Signal('item', 'iron-plate'), value: 7 },
        { signal: Signal('fluid', 'water'), value: 11 },
      ],
    },
  ],
}).at(4.5, -0.5);
output += Constant({
  sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: 13 }] }],
}).at(4.5, 0.5);`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const generated = emitNativeBlueprintJson(native);
    type EvidenceFilter = { type?: string; name: string; count: number };
    type EvidenceEntity = {
      position: { x: number; y: number };
      direction?: number;
      control_behavior?: unknown;
    };
    type EvidenceBlueprint = {
      entities: readonly EvidenceEntity[];
      parameters?: readonly unknown[];
      wires: readonly (readonly number[])[];
    };
    const generatedBlueprint = generated.blueprint as unknown as EvidenceBlueprint;
    const exchange = readFileSync(
      new URL(
        '../../../fixtures/blueprint-exchange/factorio-2.1.21/generated-signal-placed.txt',
        import.meta.url,
      ),
      'utf8',
    ).replace(/\r?\n$/, '');
    const placedDocument = await decodeBlueprintExchange(exchange);
    const placed = JSON.parse(stringifyLosslessJson(placedDocument)) as {
      blueprint: EvidenceBlueprint;
    };

    expect(generated.blueprint.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const filterRows = (blueprint: EvidenceBlueprint) =>
      blueprint.entities.map((entity) => {
        const behavior = entity.control_behavior as {
          sections: { sections: { filters: EvidenceFilter[] }[] };
        };
        return behavior.sections.sections.flatMap((section) => section.filters);
      });
    const summarize = (rows: ReturnType<typeof filterRows>[number]) =>
      rows.map(({ type, name, count }) => ({ type, name, count }));
    const generatedRows = filterRows(generatedBlueprint);
    expect(generatedRows.map(summarize)).toEqual([
      [
        { type: undefined, name: 'parameter-0', count: 5 },
        { type: undefined, name: 'iron-plate', count: 7 },
        { type: 'fluid', name: 'water', count: 11 },
      ],
      [{ type: undefined, name: 'parameter-0', count: 13 }],
    ]);
    for (const entityRows of generatedRows) {
      for (const row of entityRows.filter(({ name }) => name === 'parameter-0')) {
        expect(row).not.toHaveProperty('type');
      }
    }

    expect(placed.blueprint).not.toHaveProperty('parameters');
    const placedRows = filterRows(placed.blueprint);
    expect(placedRows.map(summarize)).toEqual(
      generatedRows.map((rows) =>
        rows.map((row) =>
          row.name === 'parameter-0'
            ? { type: 'virtual', name: 'signal-B', count: row.count }
            : { type: row.type, name: row.name, count: row.count },
        ),
      ),
    );
    expect(placed.blueprint.wires).toEqual([[1, 1, 2, 1]]);
    expect(generatedBlueprint.wires).toEqual(placed.blueprint.wires);
    expect(
      placed.blueprint.entities.map(({ position, direction }) => ({
        position: { x: position.x - 12, y: position.y + 1 },
        direction,
      })),
    ).toEqual(
      generatedBlueprint.entities.map(({ position, direction }) => ({
        position,
        direction,
      })),
    );
  });

  test('replays the generated Constant numeric formula against the reported placed export', async () => {
    const key = '__comblang_native_constant_number_formula_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      type EvidenceFilter = {
        type?: string;
        name: string;
        quality?: string;
        comparator?: string;
        count: number;
      };
      type EvidenceEntity = {
        name: string;
        position: { x: number; y: number };
        direction?: number;
        control_behavior: unknown;
      };
      type EvidenceBlueprint = {
        entities: readonly EvidenceEntity[];
        parameters?: readonly unknown[];
        wires?: readonly unknown[];
      };
      const compilation = compile(`globalThis.${key} += 1;
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: amount },
        { signal: Signal('virtual', 'signal-B'), value: amount * 2 },
      ],
    },
  ],
}).at(0.5, 0.5);`);
      const amount = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 9 },
      ]);
      const counts = (pair: typeof defaults) => {
        const behavior = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!
          .control_behavior as {
          sections: { sections: { filters: { count: number }[] }[] };
        };
        return behavior.sections.sections.flatMap((section) =>
          section.filters.map(({ count }) => count),
        );
      };
      expect(counts(defaults)).toEqual([5, 10]);
      expect(counts(overridden)).toEqual([9, 18]);

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      ]);
      const nativeTemplate = emitNativeBlueprintJson(native)
        .blueprint as unknown as EvidenceBlueprint;
      const exchange = readFileSync(
        new URL(
          '../../../fixtures/blueprint-exchange/factorio-2.1.21/generated-number-formula-placed.txt',
          import.meta.url,
        ),
        'utf8',
      ).replace(/\r?\n$/, '');
      const placedDocument = await decodeBlueprintExchange(exchange);
      const placed = JSON.parse(stringifyLosslessJson(placedDocument)) as {
        blueprint: EvidenceBlueprint;
      };
      expect(placed.blueprint).not.toHaveProperty('parameters');
      expect(placed.blueprint).not.toHaveProperty('wires');
      expect(nativeTemplate.entities).toHaveLength(1);
      expect(placed.blueprint.entities).toHaveLength(1);

      const filterRows = (entity: EvidenceEntity) => {
        const behavior = entity.control_behavior as {
          sections: { sections: { filters: EvidenceFilter[] }[] };
        };
        return behavior.sections.sections.flatMap((section) => section.filters);
      };
      expect(filterRows(nativeTemplate.entities[0]!)).toMatchObject([{ count: 5 }, { count: 10 }]);
      const generated = generateBlueprintJson(overridden.resolvedCircuit.ir)
        .blueprint as unknown as EvidenceBlueprint;
      const summarize = (entity: EvidenceEntity, position: EvidenceEntity['position']) => ({
        name: entity.name,
        position,
        direction: entity.direction,
        filters: filterRows(entity).map(({ type, name, quality, comparator, count }) => ({
          type,
          name,
          quality,
          comparator,
          count,
        })),
      });
      const generatedEntity = generated.entities[0]!;
      const placedEntity = placed.blueprint.entities[0]!;
      expect(
        summarize(placedEntity, {
          x: placedEntity.position.x - 12,
          y: placedEntity.position.y + 2,
        }),
      ).toEqual(summarize(generatedEntity, generatedEntity.position));
      expect(globals[key]).toBe(1);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('allocates distinct Signal originals in source order and changes only Constant identities', () => {
    const compilation =
      compile(`const first = Param.signal('First', Signal('virtual', 'signal-B', 'normal'));
const amount = Param.number('Amount', 19, { variable: 'amount', formula: '2 + 17' });
const second = Param.signal('Second', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ isOn: false, sections: [
  { active: false, multiplier: 1.5, group: 'Stored', filters: [
    { signal: second, value: amount },
    { signal: Signal('item', 'parameter-0'), value: 3 },
    { signal: Signal('item', 'iron-plate', 'rare'), value: 7 },
  ] },
  { multiplier: -2, filters: [
    { signal: first, value: 13 },
    { signal: Signal('virtual', 'signal-A', 'normal'), value: 5 },
  ] },
] }).at(4, -2);
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-B'), value: 11 },
] }] }).at(-4, 2);`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-1',
        name: 'First',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      { type: 'number', number: '19', name: 'Amount', variable: 'amount', formula: '2 + 17' },
      {
        type: 'id',
        id: 'parameter-2',
        name: 'Second',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const document = emitNativeBlueprintJson(native);
    const restored = structuredClone(document);
    const seen: string[] = [];
    for (const entity of restored.blueprint.entities) {
      const behavior = entity.control_behavior as {
        sections: { sections: { filters: { name: string; type?: string }[] }[] };
      };
      for (const section of behavior.sections.sections) {
        for (const filter of section.filters) {
          if (filter.name !== 'parameter-1' && filter.name !== 'parameter-2') continue;
          seen.push(filter.name);
          expect(filter).not.toHaveProperty('type');
          filter.name = filter.name === 'parameter-1' ? 'signal-B' : 'signal-A';
          filter.type = 'virtual';
        }
      }
    }
    expect(seen).toEqual(['parameter-2', 'parameter-1', 'parameter-2', 'parameter-1']);
    const { parameters: _parameters, ...restoredBlueprint } = restored.blueprint;
    expect(restoredBlueprint).toEqual(
      emitNativeBlueprintJson(buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options))
        .blueprint,
    );
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(Object.isFrozen(native)).toBe(true);
    expect(Object.isFrozen(native.entities)).toBe(true);
    expect(Object.isFrozen(native.entities[0]!.native.control_behavior)).toBe(true);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(native);
  });

  test('reserves placeholder names across all Signal fields and rejects cross-family exhaustion', () => {
    const skipped = compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('item', 'parameter-0'), value: 1 },
  { signal: Signal('virtual', 'parameter-1'), value: 2 },
  { signal: Signal('fluid', 'parameter-2'), value: 2 },
] }] });
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });`);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(skipped, options).parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-3',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);

    const selectorSlots =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'select', index: Signal('virtual', 'parameter-0') });
output += Selector({ input, operation: 'count', output: Signal('item', 'parameter-1') });
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });`);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(selectorSlots, options).parameters,
    ).toMatchObject([{ id: 'parameter-2' }]);

    const occupiedSlots = Array.from({ length: 10 }, (_, index) =>
      index < 3
        ? `output += Constant({ sections: [{ filters: [{ signal: Signal('item', 'parameter-${index}'), value: ${index} }] }] });`
        : index < 6
          ? `output += Arithmetic({ left: ${index}, operation: 'add', right: 1, output: Signal('item', 'parameter-${index}') });`
          : index === 6
            ? `output += Decider({ condition: input[Signal('item', 'parameter-${index}')] > 0, outputs: [input[Signal('item', 'parameter-${index}')]] });`
            : `output += Selector({ input, operation: 'count', output: Signal('item', 'parameter-${index}') });`,
    ).join('\n');
    const exhausted =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
${occupiedSlots}
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(exhausted));
    expect(exportFailure(exhausted)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      span: sourceApi.listSourceCompilationParameters(exhausted)[0]!.source,
      message: expect.stringContaining('parameter-9'),
    });
    expect(sourceApi.sourceCompilationArtifact(exhausted)).toEqual(artifact);
  });

  test('reserves placeholder-like names found only in Arithmetic Signal inputs', () => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
output += Arithmetic({ left: input[Signal('item', 'parameter-0')], operation: 'add', right: input[Signal('virtual', 'parameter-1')], output: Signal('fluid', 'parameter-2') });
output += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });`);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).parameters,
    ).toEqual([
      {
        type: 'id',
        id: 'parameter-3',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
  });

  test.each([
    ["Signal('virtual', 'parameter-0')", '$.parameters[0].defaultValue'],
    ["Signal('item', 'parameter-0')", '$.parameters[0].defaultValue'],
  ])('rejects reserved native Signal default %s at its declaration', (defaultValue, path) => {
    const compilation = compile(`const channel = Param.signal('Channel', ${defaultValue});
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path,
      span: sourceApi.listSourceCompilationParameters(compilation)[0]!.source,
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test.each(["Signal('item', 'signal-A')", "Signal('virtual', 'signal-A', 'legendary')"])(
    'rejects same-name namespace/quality ambiguity from %s at the declaration',
    (conflictingSignal) => {
      const compilation =
        compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Constant({ sections: [{ filters: [{ signal: ${conflictingSignal}, value: 7 }] }] });`);
      expect(exportFailure(compilation)).toMatchObject({
        code: 'CP1002',
        path: '$.parameters[0].defaultValue',
        span: sourceApi.listSourceCompilationParameters(compilation)[0]!.source,
      });
    },
  );

  test('rejects same-name namespace conflicts between declarations without relying on literal rows', () => {
    const compilation = compile(`const item = Param.signal('Item', Signal('signal-A'));
const fluid = Param.signal('Fluid', Signal('fluid', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: item, value: 5 }] }] });
output += Constant({ sections: [{ filters: [{ signal: fluid, value: 7 }] }] });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));

    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[1].defaultValue',
      span: sourceApi.listSourceCompilationParameters(compilation)[1]!.source,
      message: expect.stringContaining('different namespace or quality'),
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('rejects unused Signal handles and duplicate canonical originals atomically', () => {
    const unused = compile(`const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: 5 }] }] });`);
    expect(exportFailure(unused)).toMatchObject({ code: 'CP1002', path: '$.parameters[0]' });

    const duplicate = compile(`const first = Param.signal('First', Signal('virtual', 'signal-A'));
const second = Param.signal('Second', Signal('virtual', 'signal-A', 'normal'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: first, value: 5 },
  { signal: second, value: 7 },
] }] });`);
    expect(exportFailure(duplicate)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[1].defaultValue',
    });
  });

  test('rejects unused or duplicate Signal declarations used only beside Selector or Decider literals', () => {
    const unused = compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'count', output: Signal('virtual', 'signal-A') });`);
    expect(exportFailure(unused)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unused declarations'),
    });

    const unusedDecider =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [input[A]] });`);
    expect(exportFailure(unusedDecider)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unused declarations'),
    });

    const duplicate = compile(`const index = Param.signal('Index', Signal('virtual', 'signal-A'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-A', 'normal'));
const input = new Network();
const selectOutput = new Network();
const countNetwork = new Network();
selectOutput += Selector({ input, operation: 'select', index });
countNetwork += Selector({ input, operation: 'count', output: countOutput });`);
    expect(exportFailure(duplicate)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[1].defaultValue',
    });
  });

  test('replaces concrete Decider Signals when a Signal handle is authenticated elsewhere', () => {
    const key = '__comblang_decider_signal_projection_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel }).at(2, 3);
output += Selector({ input, operation: 'select', index: channel }).at(3, 4);
output += Decider({ condition: (input[A] > input[B] || input[B] < input[A]) && input[A] > 2,
  outputs: [input[A], 2 * A, 2 * A], elseOutputs: [input[A], 3 * A] }).at(1, 2, 4);`);
      const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const baseline = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
      const expectedEntities = structuredClone(baseline.entities) as {
        entityNumber: number;
        native: Record<string, unknown>;
      }[];
      const replaceExpectedSignal = (value: unknown): Record<string, unknown> => {
        const signalField = value as Record<string, unknown>;
        const { type: _type, ...preserved } = signalField;
        return { ...preserved, name: 'parameter-0' };
      };
      const expectedConstantBehavior = expectedEntities[0]!.native.control_behavior as Record<
        string,
        unknown
      >;
      const expectedSections = expectedConstantBehavior.sections as {
        sections: { filters: Record<string, unknown>[] }[];
      };
      const expectedFilter = expectedSections.sections[0]!.filters[0]!;
      expectedSections.sections[0]!.filters[0] = replaceExpectedSignal(expectedFilter);
      const expectedArithmeticBehavior = expectedEntities[1]!.native.control_behavior as Record<
        string,
        unknown
      >;
      const expectedArithmetic = expectedArithmeticBehavior.arithmetic_conditions as Record<
        string,
        unknown
      >;
      expectedArithmetic.output_signal = replaceExpectedSignal(expectedArithmetic.output_signal);
      const expectedSelectorBehavior = expectedEntities[2]!.native.control_behavior as Record<
        string,
        unknown
      >;
      expectedSelectorBehavior.index_signal = replaceExpectedSignal(
        expectedSelectorBehavior.index_signal,
      );
      const expectedDeciderBehavior = expectedEntities[3]!.native.control_behavior as Record<
        string,
        unknown
      >;
      const expectedDecider = expectedDeciderBehavior.decider_conditions as {
        conditions: Record<string, unknown>[];
        outputs: Record<string, unknown>[];
        else_outputs: Record<string, unknown>[];
      };
      for (const row of expectedDecider.conditions) {
        for (const field of ['first_signal', 'second_signal'] as const) {
          const signalField = row[field] as Record<string, unknown> | undefined;
          if (signalField?.name === 'signal-A') {
            row[field] = replaceExpectedSignal(signalField);
          }
        }
      }
      for (const row of [...expectedDecider.outputs, ...expectedDecider.else_outputs]) {
        const signalField = row.signal as Record<string, unknown> | undefined;
        if (signalField?.name === 'signal-A') row.signal = replaceExpectedSignal(signalField);
      }

      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const channel = declarations.find(({ kind }) => kind === 'signal')!.parameter;
      const local = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: channel, value: signal('virtual', 'signal-B') },
      ]);
      const localEntities = generateBlueprintJson(local.resolvedCircuit.ir).blueprint.entities;
      expect(localEntities[0]!.control_behavior).toMatchObject({
        sections: { sections: [{ filters: [{ name: 'signal-B' }] }] },
      });
      expect(localEntities[1]!.control_behavior).toMatchObject({
        arithmetic_conditions: { output_signal: { name: 'signal-B' } },
      });
      expect(localEntities[2]!.control_behavior).toMatchObject({
        index_signal: { name: 'signal-B' },
      });
      expect(localEntities[3]!.control_behavior).toMatchObject({
        decider_conditions: {
          conditions: [
            { first_signal: { name: 'signal-A' }, second_signal: { name: 'signal-B' } },
            { first_signal: { name: 'signal-A' } },
            { first_signal: { name: 'signal-B' }, second_signal: { name: 'signal-A' } },
            { first_signal: { name: 'signal-A' } },
          ],
          outputs: [
            { signal: { name: 'signal-A' } },
            { signal: { name: 'signal-A' }, constant: 2 },
            { signal: { name: 'signal-A' }, constant: 2 },
          ],
        },
      });
      expect(local.resolvedCircuit.ir.networks).toEqual(compilation.resolvedCircuit!.ir.networks);
      expect(
        local.resolvedCircuit.ir.producers.map(({ id, entityId, destinations }) => ({
          id,
          entityId,
          destinations,
        })),
      ).toEqual(
        compilation.resolvedCircuit!.ir.producers.map(({ id, entityId, destinations }) => ({
          id,
          entityId,
          destinations,
        })),
      );
      expect(local.resolvedCircuit.ir.entities?.map(({ id }) => id)).toEqual(
        compilation.resolvedCircuit!.ir.entities?.map(({ id }) => id),
      );

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const retry = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const json = emitNativeBlueprintJson(native).blueprint;
      expect(native.parameters).toEqual([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(native.entities).toEqual(expectedEntities);
      expect(native.wires).toEqual(baseline.wires);
      expect(json.entities[3]).toMatchObject({
        name: 'decider-combinator',
        position: { x: 1, y: 2 },
        direction: 4,
        control_behavior: {
          decider_conditions: {
            conditions: [
              { first_signal: { name: 'parameter-0' }, second_signal: { name: 'signal-B' } },
              { first_signal: { name: 'parameter-0' }, constant: 2 },
              { first_signal: { name: 'signal-B' }, second_signal: { name: 'parameter-0' } },
              { first_signal: { name: 'parameter-0' }, constant: 2 },
            ],
            outputs: [
              { signal: { name: 'parameter-0' }, copy_count_from_input: true },
              { signal: { name: 'parameter-0' }, constant: 2 },
              { signal: { name: 'parameter-0' }, constant: 2 },
            ],
            else_outputs: [
              { signal: { name: 'parameter-0' }, copy_count_from_input: true },
              { signal: { name: 'parameter-0' }, constant: 3 },
            ],
          },
        },
      });
      expect(retry).toEqual(native);
      expect(
        sourceApi.bindSourceCompilationCircuit(compilation).resolvedCircuit.ir.producers,
      ).toEqual(compilation.resolvedCircuit!.ir.producers);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
      expect(globals[key]).toBe(1);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test.each([
    ['IF', 'output += IF(input[A] > 0, [input[A], 2 * A], { fallback: 3 * A });'],
    [
      'when().then().else()',
      'const gate = when(input[A] > 0).then(input[A], 2 * A); gate.else(3 * A); output += gate;',
    ],
  ])('replaces concrete Signals from the %s capture path', (_form, deciderSource) => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
${deciderSource}`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const decider = native.entities.find(
      ({ native: entity }) => entity.name === 'decider-combinator',
    );
    const behavior = decider?.native.control_behavior as Record<string, unknown> | undefined;
    expect(behavior?.decider_conditions).toMatchObject({
      conditions: [{ first_signal: { name: 'parameter-0' } }],
      outputs: [{ signal: { name: 'parameter-0' } }, { signal: { name: 'parameter-0' } }],
      else_outputs: [{ signal: { name: 'parameter-0' } }],
    });
  });

  test.each([
    ['item', 'iron-plate'],
    ['fluid', 'water'],
    ['virtual', 'signal-A'],
  ])('preserves explicit normal quality when replacing Decider %s Signal %s', (type, name) => {
    const concrete = `Signal('${type}', '${name}', 'normal')`;
    const compilation = compile(`const channel = Param.signal('Channel', ${concrete});
const A = ${concrete};
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Decider({ condition: input[A] > 0, outputs: [input[A]], elseOutputs: [2 * A] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const decider = native.entities.find(
      ({ native: entity }) => entity.name === 'decider-combinator',
    );
    const behavior = decider?.native.control_behavior as Record<string, unknown> | undefined;
    const config = behavior?.decider_conditions as
      | {
          readonly conditions: readonly { readonly first_signal?: unknown }[];
          readonly outputs: readonly { readonly signal?: unknown }[];
          readonly else_outputs: readonly { readonly signal?: unknown }[];
        }
      | undefined;
    const conditions = config?.conditions;
    const outputRows = config?.outputs;
    const elseRows = config?.else_outputs;
    expect(conditions?.[0]?.first_signal).toEqual({ name: 'parameter-0', quality: 'normal' });
    expect(outputRows?.[0]?.signal).toEqual({ name: 'parameter-0', quality: 'normal' });
    expect(elseRows?.[0]?.signal).toEqual({ name: 'parameter-0', quality: 'normal' });
  });

  test.each([
    [
      'first_signal',
      'input[reserved] > 0',
      'outputs: [input[A]]',
      '',
      {
        conditions: [{ first_signal: { name: 'parameter-0' } }],
        outputs: [{ signal: { name: 'parameter-1' } }],
      },
    ],
    [
      'second_signal',
      'input[A] > input[reserved]',
      'outputs: [input[A]]',
      '',
      {
        conditions: [
          { first_signal: { name: 'parameter-1' }, second_signal: { name: 'parameter-0' } },
        ],
        outputs: [{ signal: { name: 'parameter-1' } }],
      },
    ],
    [
      'outputs[].signal',
      'input[A] > 0',
      'outputs: [input[reserved], input[A]]',
      '',
      {
        conditions: [{ first_signal: { name: 'parameter-1' } }],
        outputs: [{ signal: { name: 'parameter-0' } }, { signal: { name: 'parameter-1' } }],
      },
    ],
    [
      'else_outputs[].signal',
      'input[A] > 0',
      'outputs: [input[A]]',
      ', elseOutputs: [3 * reserved]',
      {
        conditions: [{ first_signal: { name: 'parameter-1' } }],
        outputs: [{ signal: { name: 'parameter-1' } }],
        else_outputs: [{ signal: { name: 'parameter-0' } }],
      },
    ],
  ])(
    'reserves a placeholder-like name found only in Decider %s',
    (_slot, condition, outputs, elseOutputs, expected) => {
      const compilation =
        compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const reserved = Signal('virtual', 'parameter-0');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Decider({ condition: ${condition}, ${outputs}${elseOutputs} });`);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toMatchObject([{ id: 'parameter-1' }]);
      expect(emitNativeBlueprintJson(native).blueprint.entities[1]!.control_behavior).toMatchObject(
        {
          decider_conditions: expected,
        },
      );
    },
  );

  test.each([
    ['right operand namespace', "Signal('item', 'signal-A')", 'right'],
    ['right operand quality', "Signal('virtual', 'signal-A', 'rare')", 'right'],
    ['else output namespace', "Signal('item', 'signal-A')", 'else'],
    ['else output quality', "Signal('virtual', 'signal-A', 'rare')", 'else'],
  ])('rejects a Decider-only same-name conflict in its %s', (_label, conflicting, slot) => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const conflicting = ${conflicting};
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Decider({ condition: input[A] > ${slot === 'right' ? 'input[conflicting]' : '0'},
  outputs: [input[A]]${slot === 'else' ? ', elseOutputs: [3 * conflicting]' : ''} });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0].defaultValue',
      message: expect.stringContaining('different namespace or quality'),
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test.each([false, true])(
    'retains a qualified parameter when right Each swaps native condition slots (default: %s)',
    (hasDefault) => {
      const compilation =
        compile(`const channel = Param.signal('Channel'${hasDefault ? ", Signal('virtual', 'signal-A', 'rare')" : ''});
const A = Signal('virtual', 'signal-B');
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
output += when(red[channel.withQuality('legendary')] < Each(green)).then(1 * A);`);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters?.filter((parameter) => parameter.type === 'id')).toHaveLength(1);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject(
        {
          decider_conditions: {
            conditions: [
              {
                first_signal: { type: 'virtual', name: 'signal-each' },
                first_signal_networks: { red: false, green: true },
                comparator: '>',
                second_signal: { name: 'parameter-0', quality: 'legendary' },
                second_signal_networks: { red: true, green: false },
              },
            ],
          },
        },
      );
    },
  );

  test('normalizes a concrete left Signal and right Each for native Decider export', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const A = Signal('virtual', 'signal-A');
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
red += CC(5 * A);
green += CC(7 * A);
output += Decider({ condition: red[A] < Each(green), outputs: [red[A]] });`,
      prototypes,
    );
    const blueprint = generateBlueprintJson(compilation.resolvedCircuit!.ir, options).blueprint;
    const decider = blueprint.entities.find(({ name }) => name === 'decider-combinator')!;
    const conditions = (
      decider.control_behavior as {
        decider_conditions: { conditions: Record<string, unknown>[] };
      }
    ).decider_conditions.conditions;

    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toMatchObject({
      first_signal: { type: 'virtual', name: 'signal-each' },
      first_signal_networks: { red: false, green: true },
      comparator: '>',
      second_signal: { type: 'virtual', name: 'signal-A' },
      second_signal_networks: { red: true, green: false },
    });
  });

  test('matches implicit Each-copy rows across native export and host simulation', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const matrixSource = (explicit: boolean): string => {
      const copy = (network: string, output: string): string =>
        explicit ? `${network}.into(${output})` : `${network}[${output}]`;
      return `const outputA = Signal('virtual', 'signal-A');
const outputB = Signal('virtual', 'signal-B');
const outputC = Signal('virtual', 'signal-C');
const outputD = Signal('virtual', 'signal-D');
const outputE = Signal('virtual', 'signal-E');
const sentinel = Signal('virtual', 'signal-X');
const F = Signal('virtual', 'signal-F');
const G = Signal('virtual', 'signal-G');
const H = Signal('virtual', 'signal-H');
const I = Signal('virtual', 'signal-I');
const J = Signal('virtual', 'signal-J');
const K = Signal('virtual', 'signal-K');
const L = Signal('virtual', 'signal-L');
const M = Signal('virtual', 'signal-M');
const N = Signal('virtual', 'signal-N');
const O = Signal('virtual', 'signal-O');
const P = Signal('virtual', 'signal-P');
const Q = Signal('virtual', 'signal-Q');
const copyInput = new Network<R>();
copyInput += CC(5 * F, 11 * G);
const copyPlusConstantInput = new Network<R>();
copyPlusConstantInput += CC(7 * H, 19 * I);
const duplicateInput = new Network<R>();
duplicateInput += CC(13 * J, 29 * K);
const subsetInput = new Network<R>();
subsetInput += CC(4 * L, 15 * M, 27 * N);
const pairRed = new Network<R>();
pairRed += CC(13 * O, 7 * P);
const pairGreen = new Network<G>();
pairGreen += CC(17 * O, 19 * Q);
const pairInput = pair(pairRed, pairGreen);
const readout: Network<G> = new Network<G>();
readout += when(copyInput[EACH] > 0).then(${copy('copyInput', 'outputA')});
readout += when(copyPlusConstantInput[EACH] > 0).then(${copy('copyPlusConstantInput', 'outputB')}, 3 * outputB);
readout += when(duplicateInput[EACH] > 0).then(${copy('duplicateInput', 'outputC')}, ${copy('duplicateInput', 'outputC')});
readout += when(subsetInput[EACH] > 10).then(${copy('subsetInput', 'outputD')});
readout += when(pairInput[EACH] > 0).then(${copy('pairInput', 'outputE')});
readout += CC(12345 * sentinel);`;
    };
    const tests = `test('native Each-to-concrete matrix host outputs', ({ network, tick, expectSignal }) => {
  tick();
  tick();
  const readout = network('readout');
  expectSignal(readout, Signal('virtual', 'signal-A')).toBe(16);
  expectSignal(readout, Signal('virtual', 'signal-B')).toBe(32);
  expectSignal(readout, Signal('virtual', 'signal-C')).toBe(84);
  expectSignal(readout, Signal('virtual', 'signal-D')).toBe(42);
  expectSignal(readout, Signal('virtual', 'signal-E')).toBe(56);
  expectSignal(readout, Signal('virtual', 'signal-X')).toBe(12345);
});`;
    const implicit = compileWithProvider(matrixSource(false), prototypes);
    const explicit = compileWithProvider(matrixSource(true), prototypes);
    const implicitBlueprint = generateBlueprintJson(
      implicit.resolvedCircuit!.ir,
      options,
    ).blueprint;
    const explicitBlueprint = generateBlueprintJson(
      explicit.resolvedCircuit!.ir,
      options,
    ).blueprint;
    const explicitPlanDeciders = explicit.plan!.producers.filter(
      (producer) => producer.kind === 'decider',
    );

    expect(explicitBlueprint).toEqual(implicitBlueprint);
    expect(explicitPlanDeciders).toHaveLength(5);
    expect(
      explicitPlanDeciders.map((producer) =>
        producer.kind === 'decider' ? producer.outputs?.map((row) => row.kind) : [],
      ),
    ).toEqual([
      ['signal'],
      ['signal', 'signal-constant'],
      ['signal', 'signal'],
      ['signal'],
      ['signal'],
    ]);
    expect(
      explicitPlanDeciders.map((producer) =>
        producer.kind === 'decider'
          ? producer.outputOrigins?.map((origin) => origin.syntaxIntent)
          : [],
      ),
    ).toEqual([
      ['explicit-concrete-copy'],
      ['explicit-concrete-copy', 'explicit-constant'],
      ['explicit-concrete-copy', 'explicit-concrete-copy'],
      ['explicit-concrete-copy'],
      ['explicit-concrete-copy'],
    ]);
    expect(
      explicitPlanDeciders[0]?.kind === 'decider'
        ? matrixSource(true).slice(
            explicitPlanDeciders[0].outputOrigins?.[0]?.source.start,
            explicitPlanDeciders[0].outputOrigins?.[0]?.source.end,
          )
        : undefined,
    ).toBe('copyInput.into(outputA)');
    const resolvedOrigins = explicit
      .execution!.circuit.ir.producers.filter((producer) => producer.kind === 'decider')
      .map((producer) => (producer.kind === 'decider' ? producer.outputOrigins : undefined));
    expect(resolvedOrigins?.flat()?.map((origin) => origin?.syntaxIntent)).toEqual([
      'explicit-concrete-copy',
      'explicit-concrete-copy',
      'explicit-constant',
      'explicit-concrete-copy',
      'explicit-concrete-copy',
      'explicit-concrete-copy',
      'explicit-concrete-copy',
    ]);
    const implicitRun = runSourceCompilationTests(implicit, tests);
    const explicitRun = runSourceCompilationTests(explicit, tests);
    expect(implicitRun).toMatchObject({ passed: 1, failed: 0 });
    expect(explicitRun).toMatchObject({ passed: 1, failed: 0 });
    expect(explicitRun.results.map(({ status }) => status)).toEqual(
      implicitRun.results.map(({ status }) => status),
    );
  });

  test.each([
    { source: '>', native: '<', sourceComparator: '>', quality: 'rare' },
    { source: '<', native: '>', sourceComparator: '<', quality: 'uncommon' },
    { source: '>=', native: '≤', sourceComparator: '>=', quality: 'rare' },
    { source: '<=', native: '≥', sourceComparator: '<=', quality: 'uncommon' },
    { source: '==', native: '=', sourceComparator: '=', quality: 'rare' },
    { source: '!=', native: '≠', sourceComparator: '!=', quality: 'uncommon' },
  ] as const)(
    'preserves right-Each candidate semantics for $source with asymmetric input masks',
    async ({ source, native: nativeComparator, sourceComparator, quality }) => {
      const { prototypes } = await loadBundledPrototypes();
      const comparisonSignal = signal('virtual', 'signal-A', quality);
      const normalA = signal('virtual', 'signal-A');
      const B = signal('virtual', 'signal-B');
      const C = signal('virtual', 'signal-C');
      const redOnly = { red: true, green: false } as const;
      const greenOnly = { red: false, green: true } as const;
      const compilation = compileWithProvider(
        `const A = Signal('virtual', 'signal-A', '${quality}');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
red += CC(5 * A, 7 * B);
green += CC(2 * A, 5 * B, 8 * C);
output += Decider({ condition: red[A] ${source} Each(green), outputs: [red[A]] });`,
        prototypes,
      );
      const blueprint = generateBlueprintJson(compilation.resolvedCircuit!.ir, options).blueprint;
      const decider = blueprint.entities.find(({ name }) => name === 'decider-combinator')!;
      const row = (
        decider.control_behavior as {
          decider_conditions: {
            conditions: {
              first_signal: { type: string; name: string; quality?: string };
              first_signal_networks: { red: boolean; green: boolean };
              comparator: string;
              second_signal: { type: string; name: string; quality?: string };
              second_signal_networks: { red: boolean; green: boolean };
            }[];
          };
        }
      ).decider_conditions.conditions[0]!;

      expect(row).toMatchObject({
        first_signal: { type: 'virtual', name: 'signal-each' },
        first_signal_networks: greenOnly,
        comparator: nativeComparator,
        second_signal: { type: 'virtual', name: 'signal-A', quality },
        second_signal_networks: redOnly,
      });

      const simulatorComparator = (value: string): SimulatorComparator => {
        switch (value) {
          case '≥':
            return '>=';
          case '≤':
            return '<=';
          case '≠':
            return '!=';
          default:
            return value as SimulatorComparator;
        }
      };
      const toOperand = (
        nativeSignal: { type: string; name: string; quality?: string },
        networks: { red: boolean; green: boolean },
      ) =>
        nativeSignal.name === 'signal-each'
          ? { kind: 'wildcard' as const, value: 'each' as const, networks }
          : {
              kind: 'signal' as const,
              signal: signal('virtual', nativeSignal.name, nativeSignal.quality as typeof quality),
              networks,
            };
      const nativeCondition: DeciderCondition = {
        kind: 'compare',
        left: toOperand(row.first_signal, row.first_signal_networks),
        comparator: simulatorComparator(row.comparator),
        right: toOperand(row.second_signal, row.second_signal_networks),
      };
      const sourceCondition: DeciderCondition = {
        kind: 'compare',
        left: { kind: 'signal', signal: comparisonSignal, networks: redOnly },
        comparator: sourceComparator,
        right: { kind: 'wildcard', value: 'each', networks: greenOnly },
      };
      const inputs = [
        {
          red: new SparseBus([
            [comparisonSignal, 5],
            [B, 7],
          ]),
          green: new SparseBus([
            [normalA, 2],
            [B, 5],
            [C, 8],
          ]),
        },
        {
          red: new SparseBus([[B, 7]]),
          green: new SparseBus([
            [B, -1],
            [C, 0],
          ]),
        },
        {
          red: new SparseBus(),
          green: new SparseBus([
            [normalA, 4],
            [C, 1],
          ]),
        },
      ];
      for (const input of inputs) {
        for (const [candidate] of input.green.entries()) {
          expect(evaluateDeciderCondition(nativeCondition, input, candidate)).toBe(
            evaluateDeciderCondition(sourceCondition, input, candidate),
          );
        }
      }
    },
  );

  test('normalizes typed Decider, when, and IF conditions without changing groups or branches', async () => {
    const { prototypes } = await loadBundledPrototypes();
    const compilation = compileWithProvider(
      `const A = Signal('virtual', 'signal-A');
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
red += CC(5 * A);
green += CC(1 * A);
const exact = Decider({
  condition: (red[A] < Each(green) && Each(red) > Each(green)) || red[A] <= Each(green),
  outputs: [red[A], 2 * A],
  elseOutputs: [3 * A],
});
const fluent = when(red[A] < Each(green)).then(red[A]);
fluent.else(4 * A);
const branched = IF(red[A] != Each(green), red[A], { fallback: 5 * A });
output += exact;
output += fluent;
output += branched;`,
      prototypes,
    );
    const blueprint = generateBlueprintJson(compilation.resolvedCircuit!.ir, options).blueprint;
    const deciders = blueprint.entities.filter(({ name }) => name === 'decider-combinator');
    expect(deciders).toHaveLength(3);

    const exactBehavior = deciders[0]!.control_behavior as {
      decider_conditions: {
        conditions: Record<string, unknown>[];
        outputs: Record<string, unknown>[];
        else_outputs: Record<string, unknown>[];
      };
    };
    expect(exactBehavior.decider_conditions.conditions).toMatchObject([
      {
        first_signal: { name: 'signal-each' },
        first_signal_networks: { red: false, green: true },
        comparator: '>',
        second_signal: { type: 'virtual', name: 'signal-A' },
        second_signal_networks: { red: true, green: false },
        compare_type: 'and',
      },
      {
        first_signal: { name: 'signal-each' },
        first_signal_networks: { red: true, green: false },
        comparator: '>',
        second_signal: { name: 'signal-each' },
        second_signal_networks: { red: false, green: true },
        compare_type: 'and',
      },
      {
        first_signal: { name: 'signal-each' },
        first_signal_networks: { red: false, green: true },
        comparator: '≥',
        second_signal: { type: 'virtual', name: 'signal-A' },
        second_signal_networks: { red: true, green: false },
        compare_type: 'or',
      },
    ]);
    expect(exactBehavior.decider_conditions.outputs).toHaveLength(2);
    expect(exactBehavior.decider_conditions.else_outputs).toHaveLength(1);
    expect(exactBehavior.decider_conditions.outputs[1]).toMatchObject({
      signal: { type: 'virtual', name: 'signal-A' },
      constant: 2,
    });
    expect(exactBehavior.decider_conditions.else_outputs[0]).toMatchObject({
      signal: { type: 'virtual', name: 'signal-A' },
      constant: 3,
    });

    for (const [index, expectedConstant] of [4, 5].entries()) {
      const behavior = deciders[index + 1]!.control_behavior as {
        decider_conditions: {
          conditions: Record<string, unknown>[];
          outputs: Record<string, unknown>[];
          else_outputs: Record<string, unknown>[];
        };
      };
      expect(behavior.decider_conditions.conditions[0]).toMatchObject({
        first_signal: { name: 'signal-each' },
        first_signal_networks: { red: false, green: true },
        second_signal: { type: 'virtual', name: 'signal-A' },
        second_signal_networks: { red: true, green: false },
      });
      expect(behavior.decider_conditions.outputs).toHaveLength(1);
      expect(behavior.decider_conditions.else_outputs).toHaveLength(1);
      expect(behavior.decider_conditions.else_outputs[0]).toMatchObject({
        constant: expectedConstant,
      });
    }
  });

  test('does not treat wildcard-tagged Decider Signals as concrete or add absent comparison slots', () => {
    const compilation =
      compile(`const channel = Param.signal('Wildcard-like name', Signal('item', 'signal-each'));
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Decider({ condition: (Each(input) > input[B]) || input[B] > 0,
  outputs: [Each(input), 2 * EACH] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const decider = emitNativeBlueprintJson(native).blueprint.entities[1]!;
    const behavior = decider.control_behavior as {
      decider_conditions: {
        conditions: Record<string, unknown>[];
        outputs: Record<string, unknown>[];
      };
    };
    expect(behavior.decider_conditions.conditions[0]).toMatchObject({
      first_signal: { name: 'signal-each' },
      second_signal: { name: 'signal-B' },
    });
    expect(behavior.decider_conditions.conditions[1]).toMatchObject({
      first_signal: { name: 'signal-B' },
      constant: 0,
    });
    expect(behavior.decider_conditions.conditions[1]).not.toHaveProperty('second_signal');
    expect(behavior.decider_conditions.outputs[0]).toMatchObject({
      signal: { name: 'signal-each', type: 'virtual' },
    });
    expect(behavior.decider_conditions.outputs[1]).toMatchObject({
      signal: { name: 'signal-each' },
    });
  });

  test('rejects unlinked physical Entities in Signal export while leaving numeric export unaffected', () => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const extra = Entity('constant-combinator');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
void extra;`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unlinked physical Entities'),
    });
  });

  test.each([
    ['first_signal', "Signal('item', 'signal-A')"],
    ['second_signal', "Signal('virtual', 'signal-A', 'rare')"],
    ['output_signal', "Signal('item', 'signal-A')"],
  ])('rejects an Arithmetic %s same-name namespace/quality conflict', (slot, conflict) => {
    const left = slot === 'first_signal' ? conflict : "Signal('virtual', 'signal-C')";
    const right = slot === 'second_signal' ? conflict : "Signal('virtual', 'signal-D')";
    const extraOutput =
      slot === 'output_signal'
        ? `output += Arithmetic({ left: 1, operation: 'add', right: 2, output: ${conflict} });`
        : '';
    const compilation =
      compile(`const result = Param.signal('Result', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
output += Arithmetic({ left: input[${left}], operation: 'add', right: input[${right}], output: result });
${extraOutput}`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0].defaultValue',
      message: expect.stringContaining('different namespace or quality'),
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('exports a non-normal Signal default in an Arithmetic output slot', () => {
    const compilation =
      compile(`const result = Param.signal('Result', Signal('virtual', 'signal-A', 'legendary'));
const output = new Network();
output += Arithmetic({ left: 1, operation: 'add', right: 2, output: result });`);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Result',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        output_signal: { name: 'parameter-0', quality: 'legendary' },
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test('rejects a reserved native placeholder Signal default in an Arithmetic output slot', () => {
    const compilation =
      compile(`const result = Param.signal('Result', Signal('item', 'parameter-0'));
const output = new Network();
output += Arithmetic({ left: 1, operation: 'add', right: 2, output: result });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0].defaultValue',
      span: sourceApi.listSourceCompilationParameters(compilation)[0]!.source,
    });
  });

  test('rejects an unused Signal default even when an equal concrete Arithmetic output exists', () => {
    const compilation =
      compile(`const result = Param.signal('Result', Signal('virtual', 'signal-A'));
const output = new Network();
output += Arithmetic({ left: 1, operation: 'add', right: 2, output: Signal('virtual', 'signal-A') });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0]',
      message: expect.stringContaining('unused declarations'),
    });
  });

  test.each([-2147483648, -0, 0, 2147483647])(
    'exports Selector original %s with either ordering and a concrete Signal index',
    (original) => {
      for (const selectMax of [false, true]) {
        const compilation = compile(`const A = Signal('virtual', 'signal-A', 'legendary');
const amount = Param.number('Amount', ${Object.is(original, -0) ? '-0' : original});
const input = new Network();
const secondary = new Network();
const output = new Network();
output += Selector({ input: pair(input, secondary), operation: 'select', index: A, selectMax: false });
output += Selector({ input: pair(input, secondary), operation: 'select', index: amount, selectMax: ${selectMax} }).at(2, 3);
output += Selector({ input, operation: 'count', output: A });`);
        const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        expect(native.parameters).toEqual([
          { type: 'number', number: String(original), name: 'Amount' },
        ]);
        const baseline = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
        expect(native.entities).toEqual(baseline.entities);
        expect(native.wires).toEqual(baseline.wires);
        const entities = emitNativeBlueprintJson(native).blueprint.entities;
        expect(entities[0]).toMatchObject({
          entity_number: 1,
          control_behavior: {
            operation: 'select',
            index_signal: { name: 'signal-A', quality: 'legendary' },
          },
        });
        expect(entities[1]).toMatchObject({
          entity_number: 2,
          position: { x: 2, y: 3 },
          control_behavior: {
            operation: 'select',
            select_max: selectMax,
            index_constant: original === 0 ? 0 : original,
          },
        });
        expect(entities[2]).toMatchObject({
          entity_number: 3,
          control_behavior: {
            operation: 'count',
            count_signal: { name: 'signal-A', quality: 'legendary' },
          },
        });
      }
    },
  );

  test.each([
    ['>', 0, '>'],
    ['<', -7, '<'],
    ['>=', -2147483648, '≥'],
    ['<=', 2147483647, '≤'],
    ['==', -0, '='],
    ['!=', -5, '≠'],
  ] as const)(
    'exports Decider comparison %s with original %s and unchanged ordered then/else rows',
    (operator, original, comparator) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A', 'legendary');
const amount = Param.number('Amount', ${Object.is(original, -0) ? '-0' : original});
const input = new Network();
const secondary = new Network();
const output = new Network();
output += Decider({ condition: pair(input, secondary)[A] ${operator} amount, outputs: [input[A], 2 * A, 2 * A], elseOutputs: [secondary[A], 3 * A] }).at(4, 5, 2);`);
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: String(original), name: 'Amount' },
      ]);
      const baseline = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
      expect(native.entities).toEqual(baseline.entities);
      expect(native.wires).toEqual(baseline.wires);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]).toMatchObject({
        position: { x: 4, y: 5 },
        direction: 2,
        control_behavior: {
          decider_conditions: {
            conditions: [
              {
                constant: original === 0 ? 0 : original,
                comparator,
                first_signal: { name: 'signal-A', quality: 'legendary' },
                first_signal_networks: { red: true, green: true },
              },
            ],
            outputs: [{ copy_count_from_input: true }, { constant: 2 }, { constant: 2 }],
            else_outputs: [{ copy_count_from_input: true }, { constant: 3 }],
          },
        },
      });
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    },
  );

  test('shares one nominal handle across four families without allocating extra topology', () => {
    const compilation = compile(mixedSource);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
    expect(native.entities).toHaveLength(4);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities[1]).toMatchObject({
      control_behavior: { arithmetic_conditions: { first_constant: 5, second_constant: 5 } },
    });
    expect(entities[2]).toMatchObject({
      control_behavior: { decider_conditions: { conditions: [{ constant: 5 }] } },
    });
    expect(entities[3]).toMatchObject({ control_behavior: { index_constant: 5 } });
  });

  test('orders distinct metadata by declarations rather than new-family occurrence order', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const first = Param.number('First', 5);
const second = Param.number('Second', -9);
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'select', index: second });
output += Decider({ condition: input[A] > first, outputs: [input[A]] });
output += Arithmetic({ left: second, operation: 'add', right: first, output: A });
output += Constant({ sections: [{ filters: [{ signal: A, value: first }] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'First' },
      { type: 'number', number: '-9', name: 'Second' },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
  });

  test('retains nominal declaration order, repeated uses, duplicate labels and matching concrete literals', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const first = Param.number('Same label', 7);
const second = Param.number('Same label', -9);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: second }, { signal: B, value: first }] }] });
output += Constant({ sections: [{ filters: [{ signal: A, value: first }, { signal: B, value: 7 }] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const baseline = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '7', name: 'Same label' },
      { type: 'number', number: '-9', name: 'Same label' },
    ]);
    expect(native.entities).toHaveLength(2);
    expect(native.entities).toEqual(baseline.entities);
    expect(native.wires).toEqual(baseline.wires);
    expect(emitNativeBlueprintJson(native).blueprint.entities[1]).toMatchObject({
      control_behavior: { sections: { sections: [{ filters: [{ count: 7 }, { count: 7 }] }] } },
    });
  });

  test.each([-2147483648, -5, -0, 0, 2147483647])(
    'preserves int32 original %s including an explicit zero filter',
    (original) => {
      const compilation = compile(
        exactSource.replace(
          "'Amount', 5",
          `'Amount', ${Object.is(original, -0) ? '-0' : String(original)}`,
        ),
      );
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: String(original), name: 'Amount' },
      ]);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]).toMatchObject({
        control_behavior: {
          sections: { sections: [{ filters: [{ count: original === 0 ? 0 : original }] }] },
        },
      });
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
    },
  );

  test.each(['5', '-0'])(
    'rejects distinct handles sharing original %s at the second declaration',
    (original) => {
      const text = `const A = Signal('virtual', 'signal-A');
const first = Param.number('First', ${original});
const second = Param.number('Second', ${original === '-0' ? '0' : original});
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: first }] }] });
output += Constant({ sections: [{ filters: [{ signal: A, value: second }] }] });`;
      const compilation = compile(text);
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      expect(() =>
        sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
      ).toThrowError(
        expect.objectContaining({
          code: 'CP1002',
          path: '$.parameters[1].defaultValue',
          span: declarations[1]!.source,
          message: expect.stringContaining(
            `"First" at ${declarations[0]!.source.fileId}:${declarations[0]!.source.start}-${declarations[0]!.source.end}`,
          ),
        }),
      );
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
      expect(sourceApi.bindSourceCompilationParameters(compilation).producers).toHaveLength(2);
    },
  );

  test('returns deeply immutable validated FCIR', () => {
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compile(exactSource), options);
    validateNativeBlueprintFcir(native);
    expect(Object.isFrozen(native)).toBe(true);
    expect(Object.isFrozen(native.parameters)).toBe(true);
    expect(Object.isFrozen(native.parameters![0])).toBe(true);
    expect(Object.isFrozen(native.entities[0]!.native)).toBe(true);
    expect(() => Reflect.set(native.parameters![0]!, 'number', '19')).not.toThrow();
    expect(native.parameters![0]).toMatchObject({ number: '5' });
  });

  test('exports both Arithmetic constant operands and shares declarations with Constant counts', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const first = Param.number('First', 5);
const second = Param.number('Second', -9);
const output = new Network();
output += Arithmetic({ left: second, operation: 'add', right: first, output: A });
output += Constant({ sections: [{ filters: [{ signal: A, value: first }] }] });
output += Arithmetic({ left: first, operation: 'multiply', right: first, output: A });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const concrete = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'First' },
      { type: 'number', number: '-9', name: 'Second' },
    ]);
    expect(native.entities).toEqual(concrete.entities);
    expect(native.wires).toEqual(concrete.wires);
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities[0]).toMatchObject({
      control_behavior: { arithmetic_conditions: { first_constant: -9, second_constant: 5 } },
    });
    expect(entities[2]).toMatchObject({
      control_behavior: { arithmetic_conditions: { first_constant: 5, second_constant: 5 } },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test.each([-2147483648, -0, 0, 2147483647])(
    'exports Arithmetic original %s on either operand without capturing the signal input',
    (original) => {
      for (const side of ['left', 'right'] as const) {
        const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', ${Object.is(original, -0) ? '-0' : original});
const input = new Network();
const output = new Network();
output += Arithmetic({ left: ${side === 'left' ? 'amount' : 'input[A]'}, operation: 'add', right: ${side === 'right' ? 'amount' : 'input[A]'}, output: A });`);
        const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        expect(native.parameters).toEqual([
          { type: 'number', number: String(original), name: 'Amount' },
        ]);
        expect(native.entities).toEqual(
          buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
        );
        expect(emitNativeBlueprintJson(native).blueprint.entities[0]).toMatchObject({
          control_behavior: {
            arithmetic_conditions: {
              [side === 'left' ? 'first_constant' : 'second_constant']:
                original === 0 ? 0 : original,
              [side === 'left' ? 'second_signal' : 'first_signal']: {
                type: 'virtual',
                name: 'signal-A',
              },
            },
          },
        });
      }
    },
  );

  test.each([
    "Arithmetic({ left: other, operation: 'add', right: 2, output: A })",
    "Selector({ input, operation: 'select', index: other })",
  ])(
    'rejects equal originals across Constant and supported %s without changing either capture',
    (device) => {
      const compilation = compile(`${exactSource}
const other = Param.number('Other', 5);
const input = new Network();
output += ${device};`);
      const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      expect(exportFailure(compilation)).toMatchObject({
        code: 'CP1002',
        path: '$.parameters[1].defaultValue',
        span: sourceApi.listSourceCompilationParameters(compilation)[1]!.source,
        message: expect.stringContaining('"Amount" at'),
      });
      expect(sourceApi.bindSourceCompilationParameters(compilation).producers).toHaveLength(2);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    },
  );

  test('exports Arithmetic defaults independently of previous concrete overrides', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: amount, operation: 'multiply', right: 2, output: A });`);
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    sourceApi.bindSourceCompilationParameters(compilation, [{ parameter, value: 17 }]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]).toMatchObject({
      control_behavior: { arithmetic_conditions: { first_constant: 5, second_constant: 2 } },
    });
  });

  test.each([
    [
      'unused number',
      "Param.number('Amount', 5)",
      'Constant({ sections: [{ filters: [{ signal: A, value: 3 }] }] })',
      '$.parameters[0]',
    ],
    [
      'above int32',
      "Param.number('Amount', 2147483648)",
      'Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] })',
      '$.parameters[0].defaultValue',
    ],
    [
      'below int32',
      "Param.number('Amount', -2147483649)",
      'Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] })',
      '$.parameters[0].defaultValue',
    ],
    [
      'fractional original',
      "Param.number('Amount', 1.5)",
      'Constant({ sections: [{ filters: [{ signal: A, value: 3 }] }] })',
      '$.parameters[0].defaultValue',
    ],
  ])(
    'rejects %s with a located semantic path while concrete binding still works',
    (_name, declaration, device, path) => {
      const text = `const A = Signal('virtual', 'signal-A');
const amount = ${declaration};
const input = new Network();
const output = new Network();
output += ${device};`;
      const compilation = compile(text);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const error = exportFailure(compilation);
      expect(error).toMatchObject({ code: 'CP1002', path, span: { fileId: compilation.fileId } });
      expect(error.span!.end).toBeGreaterThan(error.span!.start);
      if (path.startsWith('$.parameters')) {
        expect(error.span).toEqual(
          sourceApi.listSourceCompilationParameters(compilation)[0]!.source,
        );
      } else {
        expect(text.slice(error.span!.start, error.span!.end)).toContain(device);
      }
      expect(sourceApi.bindSourceCompilationParameters(compilation).producers).toHaveLength(1);
      expect(
        sourceApi.bindSourceCompilationCircuit(compilation).resolvedCircuit.ir.producers,
      ).toHaveLength(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test.each([
    [
      'AND condition',
      'output += Decider({ condition: (input[A] > amount) && (input[A] < 9), outputs: [input[A]] });',
    ],
    [
      'OR condition',
      'output += Decider({ condition: (input[A] > amount) || (input[A] < 9), outputs: [input[A]] });',
    ],
  ])(
    'exports a count also used in compound %s without changing the owning artifact',
    (_name, extra) => {
      const compilation = compile(`${mixedSource}\n${extra}`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
      expect(sourceApi.bindSourceCompilationParameters(compilation).producers).toHaveLength(5);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test('allows plain unparameterized Arithmetic and Selector beside a marked count', () => {
    const compilation = compile(`${exactSource}
const input = new Network();
output += Arithmetic({ left: input[A], operation: 'add', right: 2, output: A });
output += Selector({ input, operation: 'select', index: 1 });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.entities).toHaveLength(3);
    expect(native.parameters).toHaveLength(1);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
  });

  test.each([false, true])(
    'rejects native multiplier metadata after successful source compilation (count use: %s)',
    (alsoCount) => {
      const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 1);
const output = new Network();
output += Constant({ sections: [{ multiplier: amount, filters: [{ signal: A, value: ${alsoCount ? 'amount' : '3'} }] }] });`;
      const compilation = compile(text);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const error = exportFailure(compilation);
      expect(error).toMatchObject({
        code: 'CP1002',
        path: '$.constantTemplates[0].sections[0].multiplier',
        span: expect.objectContaining({
          start: text.indexOf('Constant('),
          end: text.lastIndexOf(';'),
        }),
      });
      expect(error.message).toContain('symbolic multipliers');
      const concrete = generateBlueprintJson(compilation.resolvedCircuit!.ir);
      expect(concrete.blueprint).not.toHaveProperty('parameters');
      expect(concrete.blueprint.entities[0]).toMatchObject({
        control_behavior: {
          sections: { sections: [{ multiplier: 1, filters: [{ count: alsoCount ? 1 : 3 }] }] },
        },
      });
      expect(sourceApi.bindSourceCompilationCircuit(compilation).plan).toEqual(compilation.plan);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test('fractional multiplier declaration retains native original-int32 preflight precedence', () => {
    const compilation = compile(`const scale = Param.number('Scale', 0.5);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale, filters: [] }] });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[0].defaultValue',
      span: sourceApi.listSourceCompilationParameters(compilation)[0]!.source,
    });
    expect(compilation.plan!.producers[0]).toMatchObject({
      configuration: { sections: [{ multiplier: 0.5 }] },
    });
  });

  test('exports a typed Arithmetic formula while preserving its concrete local binding', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
const constantEquivalent = amount * 0;
output += Arithmetic({ left: amount, operation: 'add', right: constantEquivalent, output: A });`;
    const compilation = sourceApi.compileSourceProgram(
      { path: 'native-derived-arithmetic.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const originalArtifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const originalPair = sourceApi.bindSourceCompilationCircuit(compilation);
    const originalJson = generateBlueprintJson(originalPair.resolvedCircuit.ir);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '0', formula: '(x * 0)', dependent: true },
    ]);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter, value: 9 },
    ]);
    expect(
      generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint.entities.find(
        ({ name }) => name === 'arithmetic-combinator',
      )!.control_behavior,
    ).toMatchObject({ arithmetic_conditions: { second_constant: 0 } });
    expect(generateBlueprintJson(originalPair.resolvedCircuit.ir)).toEqual(originalJson);
    expect(sourceApi.bindSourceCompilationCircuit(compilation)).toEqual(originalPair);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('retains a Math formula-only Constant dependency without adding its original physically', () => {
    const key = '__comblang_native_constant_formula_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-B'), value: Math.abs(amount * 2) },
] }] });`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const amount = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 9 },
      ]);
      const counts = (pair: typeof defaults) => {
        const behavior = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!
          .control_behavior as {
          sections: { sections: { filters: { count: number }[] }[] };
        };
        return behavior.sections.sections.flatMap((section) =>
          section.filters.map(({ count }) => count),
        );
      };
      expect(counts(defaults)).toEqual([10]);
      expect(counts(overridden)).toEqual([18]);
      expect(generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint).not.toHaveProperty(
        'parameters',
      );

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        { type: 'number', number: '10', formula: 'abs((x * 2))', dependent: true },
      ]);
      expect(native.entities).toHaveLength(1);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject(
        {
          sections: {
            sections: [{ filters: [{ count: 10 }] }],
          },
        },
      );
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
      expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(
        native,
      );
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('projects a typed formula over an automatic original and leaves literals unreserved inside it', () => {
    const compilation =
      compile(`const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * Signal('virtual', 'signal-A'));`);
    const declaration = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    expect(declaration.defaultValue).toBe(2);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '2', name: 'Count', variable: 'count' },
      { type: 'number', number: '4', formula: '(count + 2)', dependent: true },
    ]);
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: 9 },
    ]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: { sections: [{ filters: [{ value: 4 }] }] },
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: { sections: [{ filters: [{ value: 11 }] }] },
    });
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(native);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('keeps the one-shot automatic original when a native typed formula collides', () => {
    const compilation =
      compile(`const count = Param.number('Count', undefined, { variable: 'count' });
const fixed = Param.number('Fixed', 1);
const output = new Network();
output += CC((count - 1) * Signal('virtual', 'signal-A'), fixed * Signal('virtual', 'signal-B'));`);
    const [count, fixed] = sourceApi.listSourceCompilationParameters(compilation);
    expect(count?.defaultValue).toBe(2);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: { sections: [{ filters: [{ value: 1 }, { value: 1 }] }] },
    });
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.constantTemplates[0].sections[0].filters[0].value',
      message: expect.stringContaining(
        'derived original 1 collides with a declared number original',
      ),
    });
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]?.defaultValue).toBe(2);
    expect(sourceApi.bindSourceCompilationCircuit(compilation)).toEqual(defaults);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    expect(fixed?.defaultValue).toBe(1);
  });

  test('rejects a formula original matching a literal in a separate unparameterized producer', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A);
output += CC(4 * B);`);
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]!.defaultValue).toBe(2);
    expect(exportFailure(compilation)).toMatchObject({ code: 'CP1002' });
  });

  test.each([
    ['Constant filter count', 'output += CC(4 * B);', '$.producers[2].config.outputs[0].value'],
    [
      'Constant section multiplier',
      'output += Constant({ sections: [{ multiplier: 4, filters: [{ signal: B, value: 1 }] }] });',
      '$.producers[2].config.configuration.sections[0].multiplier',
    ],
    [
      'Arithmetic operand',
      "output += Arithmetic({ left: input[A], operation: 'add', right: 4, output: B });",
      '$.producers[2].config.right.value',
    ],
    [
      'Decider threshold',
      'output += Decider({ condition: input[A] > 4, outputs: [input[A]] });',
      '$.producers[2].config.condition.right.value',
    ],
    [
      'Decider normal output count',
      'output += Decider({ condition: input[A] > 0, outputs: [4 * B] });',
      '$.producers[2].config.outputs[0].value',
    ],
    [
      'Decider else output count',
      'output += Decider({ condition: input[A] > 0, outputs: [input[A]], elseOutputs: [4 * B] });',
      '$.producers[2].config.elseOutputs[0].value',
    ],
    [
      'Selector select index',
      "output += Selector({ input, operation: 'select', index: 4 });",
      '$.producers[2].config.index',
    ],
  ])(
    'rejects an original colliding with an unparameterized %s slot',
    (_role, producer, slotPath) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const input = new Network();
input += CC(1 * A, 1 * B);
const output = new Network();
output += CC((count + 2) * A);
${producer}`);
      expect(sourceApi.listSourceCompilationParameters(compilation)[0]!.defaultValue).toBe(2);
      expect(exportFailure(compilation)).toMatchObject({
        code: 'CP1002',
        path: '$.constantTemplates[0].sections[0].filters[0].value',
        message: expect.stringContaining(slotPath),
      });
    },
  );

  test('includes the implicit section multiplier of an unparameterized legacy Constant', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
input += CC(5 * A);
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += Arithmetic({ left: input[A], operation: 'add', right: count - 1, output: B });`);
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]!.defaultValue).toBe(2);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      message: expect.stringContaining(
        '$.producers[0].config.outputs[0] (implicit section multiplier)',
      ),
    });
  });

  test('compares a generated original with the int32-normalized concrete slot', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A);
output += CC(4294967300 * B);`);
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]!.defaultValue).toBe(2);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      message: expect.stringContaining('$.producers[1].config.outputs[0].value'),
    });
  });

  test('compares captured literal slots after their int32 normalization', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A, 4294967300 * B);`);
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]!.defaultValue).toBe(2);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      message: expect.stringContaining('collides with a concrete numeric literal'),
    });
  });

  test('keeps a noncolliding literal and geometry value out of formula collision checks', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A);
output += CC(5 * B).at(4, 0);`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toContainEqual({
      type: 'number',
      number: '4',
      formula: '(count + 2)',
      dependent: true,
    });
    expect(native.entities.map(({ native: entity }) => entity.position)).toContainEqual({
      x: 4,
      y: 0,
    });
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(native);
  });

  test('keeps separate-producer collision failures atomic and repeatable', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A);
output += CC(4 * B);`);
    const count = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const artifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const first = exportFailure(compilation);
    const repeat = exportFailure(compilation);
    expect({
      code: repeat.code,
      path: repeat.path,
      message: repeat.message,
      span: repeat.span,
    }).toEqual({ code: first.code, path: first.path, message: first.message, span: first.span });
    expect(first.message).toContain('$.producers[1].config.outputs[0].value');
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]?.defaultValue).toBe(2);
    expect(sourceApi.bindSourceCompilationCircuit(compilation)).toEqual(defaults);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(count.defaultValue).toBe(2);
  });

  test('does not reselect an automatic original when its formula matches an unowned literal', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC((count + 2) * A, 4 * B);`);
    const count = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    expect(count.defaultValue).toBe(2);
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: { sections: [{ filters: [{ value: 4 }, { value: 4 }] }] },
    });
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      message: expect.stringContaining('collides with a concrete numeric literal'),
    });
    expect(sourceApi.listSourceCompilationParameters(compilation)[0]?.defaultValue).toBe(2);
    expect(sourceApi.bindSourceCompilationCircuit(compilation)).toEqual(defaults);
  });

  test('renders multiple explicit variables and every supported operator without reassociation', () => {
    const compilation = compile(`const amount = Param.number('Amount', 5, { variable: 'x' });
const second = Param.number('Second', 4, { variable: 'y' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('virtual', 'signal-B'), value: second },
  { signal: Signal('virtual', 'signal-C'), value: -(amount + second * 2 - 3) },
] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '4', name: 'Second', variable: 'y' },
      { type: 'number', number: '-10', formula: '(-((x + (y * 2)) - 3))', dependent: true },
    ]);
    expect(native.entities[0]!.native.control_behavior).toMatchObject({
      sections: {
        sections: [{ filters: [{ count: 5 }, { count: 4 }, { count: -10 }] }],
      },
    });
  });

  test('retains nested multiplication and addition precedence in a native Constant formula', () => {
    const key = '__comblang_native_constant_nested_formula_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('virtual', 'signal-B'), value: (amount * 2 + 3) * 5 },
] }] });`);
      const amount = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 9 },
      ]);
      const counts = (pair: typeof defaults) => {
        const behavior = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities[0]!
          .control_behavior as {
          sections: { sections: { filters: { count: number }[] }[] };
        };
        return behavior.sections.sections.flatMap((section) =>
          section.filters.map(({ count }) => count),
        );
      };
      expect(counts(defaults)).toEqual([5, 65]);
      expect(counts(overridden)).toEqual([9, 105]);

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        {
          type: 'number',
          number: '65',
          formula: '(((x * 2) + 3) * 5)',
          dependent: true,
        },
      ]);
      expect(globals[key]).toBe(1);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('projects concrete weighted CC counts through existing Constant numeric formulas', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A', 'uncommon');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', 5, { variable: 'x' });
const formula = count * 2 + 3;
const weighted = count * A;
const input = new Network();
const output = new Network();
output += CC(weighted);
output += CC(A * count);
output += CC(Section(formula * A));
output += Constant({ sections: [{ filters: [
  { signal: A, value: count },
  { signal: B, value: formula },
] }] });
output += when(input[A] > 0).then(weighted);`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;
    const countParameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: countParameter, value: 9 },
    ]);
    const concrete = generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint;

    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Count', variable: 'x' },
      { type: 'number', number: '13', formula: '((x * 2) + 3)', dependent: true },
    ]);
    expect(native.parameters!.every(({ type }) => type === 'number')).toBe(true);
    expect(native.entities).toHaveLength(5);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
    expect(
      document.entities.slice(0, 4).map(({ control_behavior }) => control_behavior),
    ).toMatchObject([
      {
        sections: {
          sections: [
            { filters: [{ type: 'virtual', name: 'signal-A', quality: 'uncommon', count: 5 }] },
          ],
        },
      },
      {
        sections: {
          sections: [
            { filters: [{ type: 'virtual', name: 'signal-A', quality: 'uncommon', count: 5 }] },
          ],
        },
      },
      {
        sections: {
          sections: [
            { filters: [{ type: 'virtual', name: 'signal-A', quality: 'uncommon', count: 13 }] },
          ],
        },
      },
      {
        sections: {
          sections: [
            {
              filters: [
                { type: 'virtual', name: 'signal-A', quality: 'uncommon', count: 5 },
                { type: 'virtual', name: 'signal-B', count: 13 },
              ],
            },
          ],
        },
      },
    ]);
    expect(document.entities[4]!.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [
          {
            signal: { type: 'virtual', name: 'signal-A', quality: 'uncommon' },
            constant: 5,
          },
        ],
      },
    });
    expect(
      concrete.entities.slice(0, 4).map(({ control_behavior }) => control_behavior),
    ).toMatchObject([
      { sections: { sections: [{ filters: [{ count: 9 }] }] } },
      { sections: { sections: [{ filters: [{ count: 9 }] }] } },
      { sections: { sections: [{ filters: [{ count: 21 }] }] } },
      {
        sections: {
          sections: [{ filters: [{ count: 9 }, { count: 21 }] }],
        },
      },
    ]);
    expect(concrete.entities[4]!.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [{ constant: 9 }],
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('deduplicates repeated same-default formula rows in first captured occurrence order', () => {
    const compilation = compile(`const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
for (let index = 0; index < 2; index += 1) {
  output += Constant({ sections: [{ filters: [
    { signal: Signal('virtual', 'signal-A'), value: amount },
    { signal: Signal('virtual', 'signal-B'), value: amount * 2 },
  ] }] });
}`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(2);
    expect(
      native.entities.map(({ native: entity }) => {
        const behavior = entity.control_behavior as {
          sections: { sections: { filters: { count: number }[] }[] };
        };
        return behavior.sections.sections[0]!.filters.map(({ count }) => count);
      }),
    ).toEqual([
      [5, 10],
      [5, 10],
    ]);
  });

  test('shares numeric formulas across Arithmetic and Constant in deterministic capture order', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const factor = Param.number('Factor', 2, { variable: 'y' });
const output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: (amount * 2 + 3) * 5, output: A });
output += Arithmetic({ left: (amount + factor) * 2, operation: 'multiply', right: factor, output: B });
output += Arithmetic({ left: amount, operation: 'add', right: amount * 2, output: A });
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: amount * 2 },
] }] });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '2', name: 'Factor', variable: 'y' },
      { type: 'number', number: '65', formula: '(((x * 2) + 3) * 5)', dependent: true },
      { type: 'number', number: '14', formula: '((x + y) * 2)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
    expect(native.wires).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
    );
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities[0]!.control_behavior).toMatchObject({
      arithmetic_conditions: { first_constant: 5, second_constant: 65 },
    });
    expect(entities[1]!.control_behavior).toMatchObject({
      arithmetic_conditions: { first_constant: 14, second_constant: 2 },
    });
    expect(entities[2]!.control_behavior).toMatchObject({
      arithmetic_conditions: { first_constant: 5, second_constant: 10 },
    });
    expect(entities[3]!.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ count: 5 }, { count: 10 }] }] },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('exports divided formula defaults exactly and rejects same-original collisions', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 10, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: (amount / 2) + 3 },
] }] });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '10', name: 'Amount', variable: 'x' },
      { type: 'number', number: '8', formula: '((x / 2) + 3)', dependent: true },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ count: 10 }, { count: 8 }] }] },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    const amount = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount, value: 14 },
    ]);
    expect(bound.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ filters: [{ value: 14 }, { value: 10 }] }] },
    });
    expect(generateBlueprintJson(bound.resolvedCircuit.ir).blueprint).not.toHaveProperty(
      'parameters',
    );

    const collision = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const amount = Param.number('Amount', 10, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: amount / 2 + 3 },
  { signal: C, value: amount - 2 },
] }] });`);
    expect(exportFailure(collision)).toMatchObject({ code: 'CP1002' });

    const rightSide = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: 20 / amount },
] }] });`);
    const rightSideNative = sourceApi.exportSourceCompilationNativeBlueprint(rightSide, options);
    expect(rightSideNative.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '4', formula: '(20 / x)', dependent: true },
    ]);
  });

  test('keeps the documented native Arithmetic formula example executable', () => {
    const page = readFileSync(new URL('../../../docs/api/parameters.md', import.meta.url), 'utf8');
    const source = page.match(
      /### Bounded typed native numeric formulas[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    expect(source).toBeDefined();
    const compilation = compile(source!);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '15', formula: '(x * 3)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      { type: 'number', number: '65', formula: '(((x * 2) + 3) * 5)', dependent: true },
    ]);
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities).toHaveLength(3);
    const arithmetic = entities.find(({ name }) => name === 'arithmetic-combinator');
    expect(arithmetic?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_signal: { type: 'virtual', name: 'signal-A' },
        second_constant: 65,
        output_signal: { type: 'virtual', name: 'signal-A' },
        operation: '*',
      },
    });
  });

  test('keeps the documented fixed-quality Signal parameter example executable', () => {
    const page = readFileSync(new URL('../../../docs/api/parameters.md', import.meta.url), 'utf8');
    const source = page.match(
      /#### Fixed-quality Signal parameter uses[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    expect(source).toBeDefined();
    const compilation = compile(source!);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Material',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [
              { name: 'parameter-0', count: 1, quality: 'rare' },
              { name: 'parameter-0', count: 2, quality: 'normal' },
              { name: 'parameter-0', count: 3, quality: 'legendary' },
            ],
          },
        ],
      },
    });
  });

  test.each([
    ['left', 'literal'],
    ['right', 'literal'],
    ['left', 'signal'],
    ['right', 'signal'],
  ] as const)(
    'exports an Arithmetic formula on the %s with a parameterless or signal opposite operand (%s)',
    (side, otherKind) => {
      const opposite = otherKind === 'signal' ? 'input[A]' : '7';
      const left = side === 'left' ? 'amount * 2' : opposite;
      const right = side === 'right' ? 'amount * 2' : opposite;
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Arithmetic({ left: ${left}, operation: 'add', right: ${right}, output: A });
output += Arithmetic({ left: amount, operation: 'add', right: 1, output: A });`);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      ]);
      const behavior = emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
        arithmetic_conditions: Record<string, unknown>;
      };
      const constantField = side === 'left' ? 'first_constant' : 'second_constant';
      expect(behavior.arithmetic_conditions[constantField]).toBe(10);
      if (otherKind === 'signal') {
        const signalField = side === 'left' ? 'second_signal' : 'first_signal';
        expect(behavior.arithmetic_conditions[signalField]).toMatchObject({ name: 'signal-A' });
      } else {
        const otherConstantField = side === 'left' ? 'second_constant' : 'first_constant';
        expect(behavior.arithmetic_conditions[otherConstantField]).toBe(7);
      }
    },
  );

  test('uses original defaults across rebind, reset and retry without re-executing source', () => {
    const key = '__comblang_native_arithmetic_formula_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: (amount * 2 + 3) * 5, output: A });`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const values = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) =>
        emitNativeBlueprintJson(buildNativeBlueprintFcir(pair.resolvedCircuit.ir, options))
          .blueprint.entities[0]!.control_behavior;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter, value: 9 },
      ]);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation);
      expect(values(defaults)).toMatchObject({
        arithmetic_conditions: { first_constant: 5, second_constant: 65 },
      });
      expect(values(overridden)).toMatchObject({
        arithmetic_conditions: { first_constant: 9, second_constant: 105 },
      });
      expect(values(reset)).toMatchObject({
        arithmetic_conditions: { first_constant: 5, second_constant: 65 },
      });
      const first = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(first.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        { type: 'number', number: '65', formula: '(((x * 2) + 3) * 5)', dependent: true },
      ]);
      expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(first);
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('retains a formula-only Arithmetic dependency without adding its original physically', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Arithmetic({ left: amount * 2, operation: 'add', right: 1, output: A });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(1);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_constant: 10,
        second_constant: 1,
        operation: '+',
      },
    });
  });

  test('retains two formula-only leaves used by both Arithmetic constant operands', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const factor = Param.number('Factor', 2, { variable: 'y' });
const output = new Network();
output += Arithmetic({ left: (amount + factor) * 2, operation: 'add', right: Math.abs(amount - factor), output: A });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '2', name: 'Factor', variable: 'y' },
      { type: 'number', number: '14', formula: '((x + y) * 2)', dependent: true },
      { type: 'number', number: '3', formula: 'abs((x - y))', dependent: true },
    ]);
    expect(native.entities).toHaveLength(1);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_constant: 14,
        second_constant: 3,
        operation: '+',
      },
    });
  });

  test('allows a direct Selector index to retain an Arithmetic formula dependency', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Arithmetic({ left: amount * 2, operation: 'add', right: 1, output: A });
output += Selector({ input, operation: 'select', index: amount });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(2);
    expect(
      emitNativeBlueprintJson(native).blueprint.entities.map(({ control_behavior }) => {
        const behavior = control_behavior as { index_constant?: number } | undefined;
        return behavior?.index_constant;
      }),
    ).toEqual([undefined, 5]);
  });

  test('allows a direct Decider threshold to retain an Arithmetic formula dependency', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Arithmetic({ left: input[A], operation: 'add', right: amount * 2, output: A });
output += Decider({ condition: input[A] > amount, outputs: [input[A]] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(2);
  });

  test('retains a formula-only Decider expression dependency without adding its original physically', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Decider({ condition: input[A] > amount * 2, outputs: [input[A]] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(1);
    const conditions = (
      emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
        decider_conditions: { conditions: { constant: number }[] };
      }
    ).decider_conditions.conditions;
    expect(conditions.map(({ constant }) => constant)).toEqual([10]);
  });

  test.each([
    {
      name: 'missing explicit variable',
      declaration: "const amount = Param.number('Amount', 5);",
      expression: 'amount + 1',
      expectedPath: '$.parameters[0].metadata.variable',
      expectedMessage: 'require an explicit variable name',
    },
    {
      name: 'evaluated default outside signed int32',
      declaration: "const amount = Param.number('Amount', 2147483647, { variable: 'x' });",
      expression: 'amount + 1',
      expectedPath: '$.deciderTemplates[0].condition.conditions[1].right.value',
      expectedMessage: 'signed int32 integers',
    },
  ])(
    'rejects derived Decider formula: $name',
    ({ declaration, expression, expectedPath, expectedMessage }) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
${declaration}
const input = new Network(), output = new Network();
output += Decider({ condition: input[A] > amount && input[A] < ${expression}, outputs: [input[A]] });`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const error = exportFailure(compilation);
      expect(error).toMatchObject({ code: 'CP1002', path: expectedPath });
      expect(error.message).toContain(expectedMessage);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test.each([
    [
      'exact Decider',
      'output += Decider({ condition: input[A] > amount + 1 && input[A] < (amount * 2) + 3, outputs: [input[A]] });',
    ],
    [
      'IF',
      'output += IF(input[A] > amount + 1 && input[A] < (amount * 2) + 3, [input[A]], { fallback: 1 * A });',
    ],
  ])('exports formula-only derived thresholds in %s configurations', (_form, configuration) => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
${configuration}`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '13', formula: '((x * 2) + 3)', dependent: true },
    ]);
    const rows = (
      emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
        decider_conditions: { conditions: { constant: number }[] };
      }
    ).decider_conditions.conditions;
    expect(rows.map(({ constant }) => constant)).toEqual([6, 13]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
  });

  test.each([
    ['>', '>'],
    ['<', '<'],
    ['>=', '≥'],
    ['<=', '≤'],
    ['==', '='],
    ['!=', '≠'],
  ] as const)(
    'exports scalar and Each Decider threshold formulas with comparator %s',
    (operator, projectedComparator) => {
      for (const quantifier of ['scalar', 'Each'] as const) {
        const left = quantifier === 'Each' ? 'Each(input)' : 'input[A]';
        const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Decider({ condition: ${left} >= amount && ${left} ${operator} amount + 1, outputs: [input[A]] });`);
        const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        expect(native.parameters).toEqual([
          { type: 'number', number: '5', name: 'Amount', variable: 'x' },
          { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
        ]);
        const rows = (
          emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
            decider_conditions: {
              conditions: {
                constant: number;
                comparator: string;
                first_signal: { name: string };
              }[];
            };
          }
        ).decider_conditions.conditions;
        expect(rows.map(({ constant }) => constant)).toEqual([5, 6]);
        expect(rows[1]?.comparator).toBe(projectedComparator);
        expect(rows.map(({ first_signal }) => first_signal.name)).toEqual(
          quantifier === 'Each' ? ['signal-each', 'signal-each'] : ['signal-A', 'signal-A'],
        );
        expect(native.entities).toEqual(
          buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
        );
      }
    },
  );

  test.each([
    {
      name: 'missing explicit variable',
      declaration: "const amount = Param.number('Amount', 5);",
      expression: 'amount * 2',
      expectedPath: '$.parameters[0].metadata.variable',
      expectedMessage: 'require an explicit variable name',
    },
    {
      name: 'dependent formula leaf',
      declaration:
        "const amount = Param.number('Amount', 5, { variable: 'x', formula: '', dependent: true });",
      expression: 'amount * 2',
      expectedPath: '$.parameters[0].metadata',
      expectedMessage: 'direct leaf parameters without formula metadata',
    },
    {
      name: 'formula default outside signed int32',
      declaration: "const amount = Param.number('Amount', 2147483647, { variable: 'x' });",
      expression: 'amount + 1',
      expectedPath: '$.arithmeticTemplates[0].right.value',
      expectedMessage: 'signed int32 integers',
    },
    {
      name: 'raw declared original outside signed int32',
      declaration: "const amount = Param.number('Amount', 2147483648, { variable: 'x' });",
      expression: 'amount * 2',
      expectedPath: '$.parameters[0].defaultValue',
      expectedMessage: 'signed int32 integer',
    },
    {
      name: 'large literal produces a final default outside signed int32',
      declaration: "const amount = Param.number('Amount', 5, { variable: 'x' });",
      expression: 'amount + 2147483648',
      expectedPath: '$.arithmeticTemplates[0].right.value',
      expectedMessage: 'signed int32 integers',
    },
  ])(
    'rejects Arithmetic formula dependency case: $name',
    ({ declaration, expression, expectedPath, expectedMessage }) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
${declaration}
const output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: ${expression}, output: A });`);
      const error = exportFailure(compilation);
      expect(error).toMatchObject({ code: 'CP1002', path: expectedPath });
      expect(error.message).toContain(expectedMessage);
    },
  );

  test('rejects a derived original collision with a declaration and conflicting formulas atomically', () => {
    const declaredCollision = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const target = Param.number('Target', 10, { variable: 'y' });
const output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: amount * 2, output: A });
output += Arithmetic({ left: target, operation: 'add', right: 1, output: A });`);
    const declaredCollisionArtifact = structuredClone(
      sourceApi.sourceCompilationArtifact(declaredCollision),
    );
    expect(exportFailure(declaredCollision)).toMatchObject({
      code: 'CP1002',
      path: '$.arithmeticTemplates[0].right.value',
      message: expect.stringContaining('collides with a declared number original'),
    });
    expect(sourceApi.sourceCompilationArtifact(declaredCollision)).toEqual(
      declaredCollisionArtifact,
    );

    const conflicting = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const other = Param.number('Other', 7, { variable: 'y' });
const output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: amount + 1, output: A });
output += Arithmetic({ left: other, operation: 'add', right: other - 1, output: A });`);
    const conflictingArtifact = structuredClone(sourceApi.sourceCompilationArtifact(conflicting));
    expect(exportFailure(conflicting)).toMatchObject({
      code: 'CP1002',
      path: '$.arithmeticTemplates[1].right.value',
      message: expect.stringContaining('already used by a different formula'),
    });
    expect(sourceApi.sourceCompilationArtifact(conflicting)).toEqual(conflictingArtifact);
  });

  test('allows linked Selector producers in the closed native formula circuit', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Arithmetic({ left: amount, operation: 'add', right: amount * 2, output: A });
output += Selector({ input, operation: 'select', index: amount });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
  });

  test('rejects unlinked physical Entities in Decider formula mode', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
const orphan = Entity('entity:constant-combinator');
void orphan;
output += Decider({ condition: input[A] > amount && input[A] < amount * 2, outputs: [input[A]] });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.deciderTemplates[0].condition.conditions[1].right.value',
      message: expect.stringContaining('unlinked physical Entities'),
    });
  });

  test('rejects an unlinked physical Entity in a Constant/Arithmetic formula circuit', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
const orphan = Entity('entity:constant-combinator');
void orphan;
output += Arithmetic({ left: amount, operation: 'add', right: amount * 2, output: A });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.arithmeticTemplates[0].right.value',
      message: expect.stringContaining('unlinked physical Entities'),
    });
  });

  test.each([
    {
      name: 'missing explicit variable',
      declarations: `const amount = Param.number('Amount', 5);`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[0].metadata.variable',
      message: 'require an explicit variable name',
    },
    {
      name: 'unreferenced declaration remains unsupported',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x' });
const unused = Param.number('Unused', 7, { variable: 'y' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[1]',
      message: 'does not support unused declarations',
    },
    {
      name: 'reserved builtin variable',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'abs' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[0].metadata.variable',
      message: 'non-reserved identifiers',
    },
    {
      name: 'malformed variable identifier',
      declarations: `const amount = Param.number('Amount', 5, { variable: '1bad' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[0].metadata.variable',
      message: 'non-reserved identifiers',
    },
    {
      name: 'duplicate typed-mode variables',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x' });
const other = Param.number('Other', 7, { variable: 'x' });`,
      filters: `{ signal: Signal('virtual', 'signal-A'), value: amount + 1 },
  { signal: Signal('virtual', 'signal-B'), value: other - 1 },
  { signal: Signal('virtual', 'signal-C'), value: amount + other }`,
      path: '$.parameters[1].metadata.variable',
      message: 'already used by declaration',
    },
    {
      name: 'dependent formula leaf',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x', formula: '', dependent: true });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[0].metadata',
      message: 'direct leaf parameters without formula metadata',
    },
    {
      name: 'raw formula metadata on dependency leaf',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x', formula: 'x * 2' });`,
      filters: `{ signal: Signal('virtual', 'signal-A'), value: amount * 3 }`,
      path: '$.parameters[0].metadata',
      message: 'direct leaf parameters without formula metadata',
    },
    {
      name: 'derived original collides with a declared original absent from physical slots',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x' });
const target = Param.number('Target', 10, { variable: 'y' });`,
      filters: `{ signal: Signal('virtual', 'signal-A'), value: amount * 2 },
  { signal: Signal('virtual', 'signal-B'), value: target + 1 }`,
      path: '$.constantTemplates[0].sections[0].filters[0].value',
      message: 'collides with a declared number original',
    },
    {
      name: 'equal derived original has a different formula',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x' });
const other = Param.number('Other', 7, { variable: 'y' });`,
      filters: `{ signal: Signal('virtual', 'signal-C'), value: amount + 1 },
  { signal: Signal('virtual', 'signal-D'), value: other - 1 }`,
      path: '$.constantTemplates[0].sections[0].filters[1].value',
      message: 'already used by a different formula',
    },
    {
      name: 'evaluated default is outside int32',
      declarations: `const amount = Param.number('Amount', 2147483647, { variable: 'x' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount + 1 }`,
      path: '$.constantTemplates[0].sections[0].filters[0].value',
      message: 'signed int32 integers',
    },
    {
      name: 'large expression literal produces a final default outside int32',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'x' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount + 2147483648 }`,
      path: '$.constantTemplates[0].sections[0].filters[0].value',
      message: 'signed int32 integers',
    },
    {
      name: 'reserved recipe reference variable',
      declarations: `const amount = Param.number('Amount', 5, { variable: 'p12_recipe' });`,
      filters: `{ signal: Signal('virtual', 'signal-B'), value: amount * 2 }`,
      path: '$.parameters[0].metadata.variable',
      message: 'non-reserved identifiers',
    },
  ])('rejects typed native formula: $name', ({ declarations, filters, path, message }) => {
    const compilation = compile(`${declarations}
const output = new Network();
output += Constant({ sections: [{ filters: [${filters}] }] });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const error = exportFailure(compilation);
    expect(error).toMatchObject({ code: 'CP1002', path });
    expect(error.message).toContain(message);
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint.bind(null, compilation, options),
    ).toThrow(expect.objectContaining({ code: 'CP1002', path }));
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('allows linked Constant and Arithmetic producers with a typed formula', () => {
    const mixed = compile(`const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network(), output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('virtual', 'signal-B'), value: amount * 2 },
] }] });
output += Arithmetic({ left: input[Signal('virtual', 'signal-A')], operation: 'add', right: 1, output: Signal('virtual', 'signal-B') });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(mixed, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(2);
  });

  test('deduplicates shared formulas across Selector, Decider, Arithmetic and Constant in family order', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const E = Signal('virtual', 'signal-E');
const amount = Param.number('Amount', 5, { variable: 'x' });
const factor = Param.number('Factor', 2, { variable: 'y' });
const input = new Network(), output = new Network();
const selectorInput = new Network();
const directSelectorOutput = new Network(), formulaSelectorOutput = new Network();
const next = factor + 1;
directSelectorOutput += Selector({ input: selectorInput, operation: 'select', index: amount });
formulaSelectorOutput += Selector({ input: selectorInput, operation: 'select', index: next });
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: amount * 2 },
  { signal: C, value: amount * 3 },
  { signal: D, value: (amount + factor) * 2 },
  { signal: E, value: factor + 1 },
] }] });
output += Arithmetic({ left: input[A], operation: 'add', right: (amount + factor) * 2, output: B });
output += Decider({ condition: input[A] > amount && input[A] < amount + 1 && input[A] != amount * 2, outputs: [input[A]] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '2', name: 'Factor', variable: 'y' },
      { type: 'number', number: '3', formula: '(y + 1)', dependent: true },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      { type: 'number', number: '14', formula: '((x + y) * 2)', dependent: true },
      { type: 'number', number: '15', formula: '(x * 3)', dependent: true },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities[0]!.control_behavior).toMatchObject({ operation: 'select', index_constant: 5 });
    expect(entities[1]!.control_behavior).toMatchObject({ operation: 'select', index_constant: 3 });
    expect(entities[2]!.control_behavior).toMatchObject({
      sections: {
        sections: [
          { filters: [{ count: 5 }, { count: 10 }, { count: 15 }, { count: 14 }, { count: 3 }] },
        ],
      },
    });
    expect(entities[3]!.control_behavior).toMatchObject({
      arithmetic_conditions: { second_constant: 14 },
    });
    expect(entities[4]!.control_behavior).toMatchObject({
      decider_conditions: { conditions: [{ constant: 5 }, { constant: 6 }, { constant: 10 }] },
    });
  });

  test('preserves declaration order while formulas remain stable across reordered source captures', () => {
    const first = compile(`const amount = Param.number('Amount', 5, { variable: 'x' });
const factor = Param.number('Factor', 2, { variable: 'y' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount * 2 },
  { signal: Signal('virtual', 'signal-B'), value: factor + 1 },
] }] });`);
    const reordered = compile(`const factor = Param.number('Factor', 2, { variable: 'y' });
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-B'), value: factor + 1 },
  { signal: Signal('virtual', 'signal-A'), value: amount * 2 },
] }] });`);
    const firstNative = sourceApi.exportSourceCompilationNativeBlueprint(first, options);
    const reorderedNative = sourceApi.exportSourceCompilationNativeBlueprint(reordered, options);
    const formulaRows = (native: typeof firstNative) =>
      (native.parameters ?? [])
        .filter((parameter) => 'formula' in parameter)
        .map((parameter) => JSON.stringify(parameter))
        .sort();

    expect((firstNative.parameters ?? []).slice(0, 2)).toMatchObject([
      { number: '5', name: 'Amount', variable: 'x' },
      { number: '2', name: 'Factor', variable: 'y' },
    ]);
    expect((reorderedNative.parameters ?? []).slice(0, 2)).toMatchObject([
      { number: '2', name: 'Factor', variable: 'y' },
      { number: '5', name: 'Amount', variable: 'x' },
    ]);
    expect(formulaRows(firstNative)).toEqual(formulaRows(reorderedNative));
    expect(formulaRows(firstNative)).toHaveLength(2);
  });

  test('rejects conflicting formula originals across Selector and Arithmetic families', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const other = Param.number('Other', 7, { variable: 'y' });
const input = new Network(), output = new Network();
const selectorInput = new Network();
const directIndexOutput = new Network(), formulaIndexOutput = new Network();
directIndexOutput += Selector({ input: selectorInput, operation: 'select', index: amount });
formulaIndexOutput += Selector({ input: selectorInput, operation: 'select', index: amount + 1 });
output += Decider({ condition: input[A] > other, outputs: [input[A]] });
output += Arithmetic({ left: input[A], operation: 'add', right: other - 1, output: A });`);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.arithmeticTemplates[0].right.value',
      message: expect.stringContaining('already used by a different formula'),
    });
  });

  test('retains a formula-only Selector index dependency without adding its original physically', () => {
    let sourceExecutions = 0;
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'native-selector-index-formula.factorio.ts',
        text: `const amount = Param.number('Amount', 5, { variable: 'x' });
const next = amount + 1;
const input = new Network();
const formulaOutput = new Network();
formulaOutput += Selector({ input, operation: 'select', index: next });`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter, value: 9 },
    ]);
    expect(() =>
      sourceApi.bindSourceCompilationCircuit(compilation, [{ parameter, value: 9.5 }]),
    ).toThrow();
    const retry = sourceApi.bindSourceCompilationCircuit(compilation, [{ parameter, value: 9 }]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);

    expect(defaults.plan.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', index: 6 },
    ]);
    expect(overridden.plan.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', index: 10 },
    ]);
    expect(retry.plan).toEqual(overridden.plan);
    expect(defaults.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      overridden.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(reset).toEqual(defaults);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
    expect(
      emitNativeBlueprintJson(native).blueprint.entities.map(({ control_behavior }) => {
        const behavior = control_behavior as
          { operation?: string; index_constant?: number; index_signal?: unknown } | undefined;
        return behavior?.operation === undefined
          ? undefined
          : [behavior.operation, behavior.index_constant, behavior.index_signal];
      }),
    ).toEqual([['select', 6, undefined]]);
    expect(native.entities).toHaveLength(1);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    expect(sourceExecutions).toBe(1);
  });

  test.each([{ original: 2147483647, message: 'signed int32 integers' }])(
    'keeps Selector formula-only native default bounds strict ($original)',
    ({ original, message }) => {
      const compilation =
        compile(`const amount = Param.number('Amount', ${original}, { variable: 'x' });
const input = new Network();
const output = new Network();
output += Selector({ input, operation: 'select', index: amount + 1 });`);
      const error = exportFailure(compilation);
      expect(error.code).toBe('CP1002');
      expect(error.path).toBe('$.selectorTemplates[0].index');
      expect(error.message).toContain(message);
    },
  );

  test('exports registered formulas in final fluent Decider thresholds without changing rows', () => {
    const key = '__comblang_native_decider_formula_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = 0;
    try {
      const compilation = compile(`globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
const gate = when((input[A] >= amount + 1) && ((input[A] > amount * 2 || input[A] == 0) && (input[A] < 11 || input[A] != 1)))
  .at(4, 5, 2)
  .then(input[A]);
output += gate;
gate.else(2 * B);
gate.then(3 * B);
gate.else(4 * B);`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter, value: 9 },
      ]);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
      expect(() =>
        sourceApi.bindSourceCompilationCircuit(compilation, [
          { parameter, value: Number.MAX_SAFE_INTEGER },
        ]),
      ).toThrow();
      const beforeLimitedExport = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      expect(() =>
        sourceApi.exportSourceCompilationNativeBlueprint(compilation, {
          ...options,
          maxDeciderConditionRows: 11,
        }),
      ).toThrow(/limit of 11 rows/);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(beforeLimitedExport);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, {
        ...options,
        maxDeciderConditionRows: 12,
      });
      expect(native.parameters).toEqual([
        { type: 'number', number: '5', name: 'Amount', variable: 'x' },
        { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
        { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      ]);
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
      const exportedDecider = emitNativeBlueprintJson(native).blueprint.entities[0]!;
      const conditionRows = (
        exportedDecider.control_behavior as {
          decider_conditions: { conditions: { constant: number; comparator: string }[] };
        }
      ).decider_conditions.conditions;
      expect(conditionRows).toHaveLength(12);
      expect(
        conditionRows.filter(({ constant, comparator }) => constant === 10 && comparator === '>'),
      ).toHaveLength(2);
      expect(
        conditionRows.filter(({ constant, comparator }) => constant === 11 && comparator === '<'),
      ).toHaveLength(2);
      expect(exportedDecider).toMatchObject({
        entity_number: 1,
        position: { x: 4, y: 5 },
        direction: 2,
        control_behavior: {
          decider_conditions: {
            outputs: [
              { copy_count_from_input: true, signal: { name: 'signal-A' } },
              { constant: 3, signal: { name: 'signal-B' } },
            ],
            else_outputs: [
              { constant: 2, signal: { name: 'signal-B' } },
              { constant: 4, signal: { name: 'signal-B' } },
            ],
          },
        },
      });
      const conditionConstants = (pair: typeof defaults) =>
        emitNativeBlueprintJson(buildNativeBlueprintFcir(pair.resolvedCircuit.ir, options))
          .blueprint.entities[0]!.control_behavior as {
          decider_conditions: { conditions: { constant: number }[] };
        };
      const defaultsRows = conditionConstants(defaults).decider_conditions.conditions;
      const overriddenRows = conditionConstants(overridden).decider_conditions.conditions;
      expect(defaultsRows.some(({ constant }) => constant === 5)).toBe(false);
      expect(overriddenRows.some(({ constant }) => constant === 5)).toBe(false);
      expect(defaultsRows.filter(({ constant }) => constant === 10)).toHaveLength(2);
      expect(defaultsRows.filter(({ constant }) => constant === 11)).toHaveLength(2);
      expect(overriddenRows.filter(({ constant }) => constant === 18)).toHaveLength(2);
      expect(reset.plan).toEqual(defaults.plan);
      expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(
        native,
      );
      expect(globals[key]).toBe(1);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    } finally {
      if (existed) globals[key] = previous;
      else delete globals[key];
    }
  });

  test('rejects an unlinked physical Entity in an otherwise Constant-only formula circuit', () => {
    const compilation = compile(`const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
const orphan = Entity('entity:constant-combinator');
void orphan;
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('virtual', 'signal-B'), value: amount * 2 },
] }] });`);
    const error = exportFailure(compilation);
    expect(error).toMatchObject({
      code: 'CP1002',
      path: '$.constantTemplates[0].sections[0].filters[1].value',
    });
    expect(error.message).toContain('unlinked physical Entities');
  });

  test('rejects an unaccounted physical Entity in a stackSize-only Constant context', () => {
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'stack-size-entity-coverage.factorio.ts',
        text: `const material = Param.signal('Material', Signal('item', 'engine-unit'));
const output = new Network();
const orphan = Entity('entity:constant-combinator');
void orphan;
output += CC(material.stackSize * Signal('virtual', 'signal-A'));`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toMatchObject([
      {
        code: 'CP1002',
        message: expect.stringContaining('exactly one supported linked producer'),
        span: expect.objectContaining({ fileId: 'file:stack-size-entity-coverage.factorio.ts' }),
      },
    ]);
  });

  test.each([
    [
      'zero-default filter count',
      `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: amount - amount }] }] });`,
      'filter',
    ],
    [
      'reciprocal section multiplier',
      `const scale = Param.number('Scale', 2);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale ** -1, filters: [] }] });`,
      'power-multiplier',
    ],
    [
      'unit-default section multiplier',
      `const scale = Param.number('Scale', 2);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale * 0.5, filters: [] }] });`,
      'multiplier',
    ],
  ])(
    'keeps a derived Constant %s root local and rejects native formula export',
    (_name, body, slot) => {
      const compilation = compile(body);
      const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter, value: slot === 'filter' ? 9 : 3 },
      ]);
      expect(bound.plan.producers[0]).toMatchObject(
        slot === 'filter'
          ? { configuration: { sections: [{ multiplier: 1, filters: [{ value: 0 }] }] } }
          : {
              configuration: {
                sections: [{ multiplier: slot === 'power-multiplier' ? 1 / 3 : 1.5, filters: [] }],
              },
            },
      );
      expect(exportFailure(compilation)).toMatchObject({
        code: 'CP1002',
        span: expect.objectContaining({ fileId: compilation.fileId }),
      });
    },
  );

  test.each([
    ['normal', 'Decider({ condition: input[A] > amount, outputs: [amount * A] })', 'outputs'],
    [
      'else',
      'Decider({ condition: input[A] > amount, outputs: [input[A]], elseOutputs: [amount * A] })',
      'elseOutputs',
    ],
  ])(
    'exports a direct number parameter in a Decider %s constant output',
    (_branch, device, field) => {
      const text = `${exactSource}\nconst input = new Network();\noutput += ${device};`;
      const compilation = sourceApi.compileSourceProgram(
        { path: 'decider-parameter-output.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.resolvedCircuit).toBeDefined();
      const originalArtifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
      const getOutputs = (pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>) => {
        const decider = pair.plan.producers.find(({ kind }) => kind === 'decider');
        if (decider?.kind !== 'decider') throw new Error('Expected the captured Decider.');
        return field === 'outputs' ? decider.outputs : decider.elseOutputs;
      };
      const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
      const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter, value: 9 },
      ]);
      const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
      expect(getOutputs(defaults)).toContainEqual(
        expect.objectContaining({ kind: 'signal-constant', value: 5 }),
      );
      expect(getOutputs(overridden)).toContainEqual(
        expect.objectContaining({ kind: 'signal-constant', value: 9 }),
      );
      expect(reset.plan).toEqual(defaults.plan);

      const native = emitNativeBlueprintJson(
        sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
      ).blueprint;
      expect(native.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
      const decider = native.entities.find(({ name }) => name === 'decider-combinator');
      expect(decider?.control_behavior).toMatchObject({
        decider_conditions: {
          [field === 'outputs' ? 'outputs' : 'else_outputs']: [
            expect.objectContaining({
              signal: { type: 'virtual', name: 'signal-A' },
              copy_count_from_input: false,
              constant: 5,
            }),
          ],
        },
      });
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
    },
  );

  test('exports a parameterized EACH Decider count and keeps binding local', () => {
    const compilation = compile(`const amount = Param.number('Count', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
output += Decider({ condition: input[EACH] > 0, outputs: [EACH * amount] });`);
    const originalArtifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter, value: 9 },
    ]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);

    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'decider',
      outputs: [{ kind: 'each-constant', value: 5 }],
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      kind: 'decider',
      outputs: [{ kind: 'each-constant', value: 9 }],
    });
    expect(reset.plan).toEqual(defaults.plan);
    const native = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    ).blueprint;
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Count', variable: 'x' },
    ]);
    expect(
      native.entities.find(({ name }) => name === 'decider-combinator')?.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        outputs: [
          {
            signal: { type: 'virtual', name: 'signal-each' },
            copy_count_from_input: false,
            constant: 5,
          },
        ],
      },
    });
    const concrete = generateBlueprintJson(overridden.resolvedCircuit.ir);
    expect(concrete.blueprint.entities[0]?.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [
          {
            signal: { type: 'virtual', name: 'signal-each' },
            copy_count_from_input: false,
            constant: 9,
          },
        ],
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('exports .as(EACH) from a parameterized Arithmetic output template', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Overridden output', Signal('virtual', 'signal-C'));
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
const signalOutput = new Network();
output += Arithmetic({ left: Each(input), operation: 'add', right: amount, output: channel }).as(EACH);
signalOutput += Arithmetic({ left: 1, operation: 'add', right: amount, output: channel });`);
    const originalArtifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const amount = sourceApi
      .listSourceCompilationParameters(compilation)
      .find(({ label }) => label === 'Amount')!;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount.parameter, value: 9 },
    ]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);

    expect(defaults.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 5 }, output: { kind: 'each' } },
      {
        kind: 'arithmetic',
        right: { kind: 'constant', value: 5 },
        output: { kind: 'signal', signal: { name: 'signal-C' } },
      },
    ]);
    expect(overridden.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 9 }, output: { kind: 'each' } },
      {
        kind: 'arithmetic',
        right: { kind: 'constant', value: 9 },
        output: { kind: 'signal', signal: { name: 'signal-C' } },
      },
    ]);
    expect(reset.plan).toEqual(defaults.plan);

    const native = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    ).blueprint;
    expect(native.parameters).toMatchObject([
      { type: 'id', id: 'parameter-0', name: 'Overridden output' },
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
    ]);
    expect(
      native.entities.find(({ name }) => name === 'arithmetic-combinator')?.control_behavior,
    ).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'signal-each' },
        second_constant: 5,
        output_signal: { name: 'signal-each' },
      },
    });
    expect(
      generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint.entities.find(
        ({ name }) => name === 'arithmetic-combinator',
      )?.control_behavior,
    ).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'signal-each' },
        second_constant: 9,
        output_signal: { name: 'signal-each' },
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('exports direct number parameters in ANYTHING and EVERYTHING rows on both branches', () => {
    const compilation =
      compile(`const amount = Param.number('Count', -2147483648, { variable: 'x' });
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({
  condition: input[A] > 0,
  outputs: [amount * ANYTHING, 3 * EVERYTHING, ANY * amount],
  elseOutputs: [ALL * amount],
});`);
    const originalArtifact = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter, value: 2147483647 },
    ]);
    const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
    const foreign = compile(`const amount = Param.number('Count', 5);
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += IF(input[A] > 0, amount * ANYTHING);`);
    expect(() =>
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: sourceApi.listSourceCompilationParameters(foreign)[0]!.parameter, value: 9 },
      ]),
    ).toThrow('different parameter session');
    expect(() =>
      sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: { ...parameter } as never, value: 9 },
      ]),
    ).toThrow('registered parameter handle');

    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'wildcard-constant', wildcard: 'anything', value: -2147483648 },
        { kind: 'wildcard-constant', wildcard: 'everything', value: 3 },
        { kind: 'wildcard-constant', wildcard: 'anything', value: -2147483648 },
      ],
      elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: -2147483648 }],
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'wildcard-constant', wildcard: 'anything', value: 2147483647 },
        { kind: 'wildcard-constant', wildcard: 'everything', value: 3 },
        { kind: 'wildcard-constant', wildcard: 'anything', value: 2147483647 },
      ],
      elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 2147483647 }],
    });
    expect(reset.plan).toEqual(defaults.plan);
    expect(defaults.plan.entities).toHaveLength(1);
    const native = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    ).blueprint;
    expect(native.parameters).toEqual([
      { type: 'number', number: '-2147483648', name: 'Count', variable: 'x' },
    ]);
    expect(
      native.entities.find(({ name }) => name === 'decider-combinator')?.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        outputs: [
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: -2147483648 },
          { signal: { type: 'virtual', name: 'signal-everything' }, constant: 3 },
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: -2147483648 },
        ],
        else_outputs: [
          { signal: { type: 'virtual', name: 'signal-everything' }, constant: -2147483648 },
        ],
      },
    });
    const concrete = generateBlueprintJson(overridden.resolvedCircuit.ir);
    expect(concrete.blueprint.entities[0]?.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2147483647 },
          { signal: { type: 'virtual', name: 'signal-everything' }, constant: 3 },
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2147483647 },
        ],
        else_outputs: [
          { signal: { type: 'virtual', name: 'signal-everything' }, constant: 2147483647 },
        ],
      },
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test.each([
    [
      'exact Decider',
      `output += Decider({ condition: input[A] > 0, outputs: [A * amount, input[A], amount * A], elseOutputs: [amount * A] }).at(4, 5, 2);`,
    ],
    [
      'IF',
      `output += IF(input[A] > 0, [A * amount, input[A], amount * A], { fallback: amount * A });`,
    ],
    [
      'late fluent branches',
      `const gate = when(input[A] > 0).at(4, 5, 2).then(A * amount, input[A]);
output += gate;
gate.then(amount * A);
gate.else(A * amount);`,
    ],
  ])(
    'exports output-only direct number counts in %s without row/topology changes',
    (_form, body) => {
      const key = '__comblang_native_decider_output_only_runs';
      const globals = globalThis as Record<string, unknown>;
      const existed = Object.hasOwn(globals, key);
      const previous = globals[key];
      globals[key] = 0;
      try {
        const compilation = sourceApi.compileSourceProgram(
          {
            path: 'native-decider-output-only.factorio.ts',
            text: `globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Count', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
${body}`,
          },
          parameterHost(),
        );
        expect(compilation.pipelineDiagnostics).toEqual([]);
        const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
        const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
        const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
        const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
          { parameter, value: 9 },
        ]);
        const reset = sourceApi.bindSourceCompilationCircuit(compilation, []);
        const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        const json = emitNativeBlueprintJson(native).blueprint;
        const entity = json.entities[0]!;
        const behavior = entity.control_behavior as {
          decider_conditions: {
            outputs: {
              signal?: { name?: string };
              constant?: number;
              copy_count_from_input?: boolean;
            }[];
            else_outputs: {
              signal?: { name?: string };
              constant?: number;
              copy_count_from_input?: boolean;
            }[];
          };
        };

        expect(native.parameters).toEqual([
          { type: 'number', number: '5', name: 'Count', variable: 'x' },
        ]);
        expect(behavior.decider_conditions.outputs).toEqual([
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: false,
            constant: 5,
          },
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: true,
            networks: { red: true, green: false },
          },
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: false,
            constant: 5,
          },
        ]);
        expect(behavior.decider_conditions.else_outputs).toEqual([
          {
            signal: { type: 'virtual', name: 'signal-A' },
            copy_count_from_input: false,
            constant: 5,
          },
        ]);
        expect(native.entities).toEqual(
          buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
        );
        expect(native.wires).toEqual(
          buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
        );
        expect(entity).toMatchObject({ entity_number: 1 });
        expect(defaults.plan.producers.map(({ entityId }) => entityId)).toEqual(
          overridden.plan.producers.map(({ entityId }) => entityId),
        );
        expect(
          defaults.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
        ).toEqual(
          overridden.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
        );
        expect(reset.plan).toEqual(defaults.plan);
        expect(globals[key]).toBe(1);
        expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
      } finally {
        if (existed) globals[key] = previous;
        else delete globals[key];
      }
    },
  );

  test.each([
    ['explicit zero', `Param.number('Count', 0)`, 0],
    ['automatic nonzero', `Param.number('Count')`, undefined],
  ])('exports a Decider output original for %s', (_label, declaration, explicitDefault) => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const amount = ${declaration};
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [amount * A] });`);
    const listed = sourceApi.listSourceCompilationParameters(compilation);
    const effectiveDefault = listed[0]!.defaultValue;
    expect(typeof effectiveDefault).toBe('number');
    if (explicitDefault !== undefined) expect(effectiveDefault).toBe(explicitDefault);
    else expect(effectiveDefault).toBeGreaterThan(0);
    const native = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    ).blueprint;
    expect(native.parameters).toEqual([
      { type: 'number', number: String(effectiveDefault), name: 'Count' },
    ]);
    expect(native.entities[0]?.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, constant: effectiveDefault }],
      },
    });
  });

  test('exports reused and distinct Decider output-count formulas on both branches', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Count', 5, { variable: 'x' });
const plusOne = amount + 1;
const doubled = amount * 2;
const input = new Network();
const output = new Network();
output += Decider({
  condition: input[A] > 0,
  outputs: [plusOne * A, (amount + 1) * A, doubled * ANYTHING],
  elseOutputs: [doubled * EVERYTHING, (amount + 3) * B],
});`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Count', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      { type: 'number', number: '8', formula: '(x + 3)', dependent: true },
    ]);
    const behavior = emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior as {
      decider_conditions: {
        outputs: { signal: { name: string }; constant: number; copy_count_from_input: boolean }[];
        else_outputs: {
          signal: { name: string };
          constant: number;
          copy_count_from_input: boolean;
        }[];
      };
    };
    expect(behavior.decider_conditions.outputs).toEqual([
      { signal: { type: 'virtual', name: 'signal-A' }, constant: 6, copy_count_from_input: false },
      { signal: { type: 'virtual', name: 'signal-A' }, constant: 6, copy_count_from_input: false },
      {
        signal: { type: 'virtual', name: 'signal-anything' },
        constant: 10,
        copy_count_from_input: false,
      },
    ]);
    expect(behavior.decider_conditions.else_outputs).toEqual([
      {
        signal: { type: 'virtual', name: 'signal-everything' },
        constant: 10,
        copy_count_from_input: false,
      },
      { signal: { type: 'virtual', name: 'signal-B' }, constant: 8, copy_count_from_input: false },
    ]);
    expect(native.entities).toEqual(
      buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
    );
  });

  test('composes Decider formulas with automatic originals and literal output counts', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Base', 3, { variable: 'x' });
const automatic = Param.number('Automatic');
const next = amount + 1;
const input = new Network();
const output = new Network();
output += Decider({ condition: input[EACH] > 0, outputs: [next * A, 1 * B, automatic * EACH] });`);
    expect(sourceApi.listSourceCompilationParameters(compilation)).toMatchObject([
      { label: 'Base', defaultValue: 3 },
      { label: 'Automatic', defaultValue: 2 },
    ]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      { type: 'number', number: '3', name: 'Base', variable: 'x' },
      { type: 'number', number: '2', name: 'Automatic' },
      { type: 'number', number: '4', formula: '(x + 1)', dependent: true },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]!.control_behavior).toMatchObject({
      decider_conditions: {
        outputs: [
          { signal: { name: 'signal-A' }, constant: 4 },
          { signal: { name: 'signal-B' }, constant: 1 },
          { signal: { name: 'signal-each' }, constant: 2 },
        ],
      },
    });
  });

  test.each([
    {
      name: 'missing explicit variable',
      declaration: "const amount = Param.number('Count', 5);",
      expression: 'amount + 1',
      expectedPath: '$.parameters[0].metadata.variable',
      expectedMessage: 'require an explicit variable name',
    },
    {
      name: 'evaluated default outside signed int32',
      declaration: "const amount = Param.number('Count', 2147483647, { variable: 'x' });",
      expression: 'amount + 1',
      expectedPath: '$.deciderTemplates[0].outputs[0].value',
      expectedMessage: 'signed int32 integers',
    },
  ])(
    'rejects Decider output-count formula: $name',
    ({ declaration, expression, expectedPath, expectedMessage }) => {
      const compilation = compile(`const A = Signal('virtual', 'signal-A');
${declaration}
const count = ${expression};
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [count * A] });`);
      const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
      const error = exportFailure(compilation);
      expect(error).toMatchObject({ code: 'CP1002', path: expectedPath });
      expect(error.message).toContain(expectedMessage);
      expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    },
  );

  test('rejects Decider output formula originals that collide with declarations or other formulas', () => {
    const declaredCollision = compile(`const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [(amount * 0 + 5) * A] });`);
    const declaredArtifact = structuredClone(
      sourceApi.sourceCompilationArtifact(declaredCollision),
    );
    expect(exportFailure(declaredCollision)).toMatchObject({
      code: 'CP1002',
      path: '$.deciderTemplates[0].outputs[0].value',
      message: expect.stringContaining('collides with a declared number original'),
    });
    expect(sourceApi.sourceCompilationArtifact(declaredCollision)).toEqual(declaredArtifact);

    const formulaCollision = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [(amount * 2) * A, (amount + 5) * B] });`);
    const formulaArtifact = structuredClone(sourceApi.sourceCompilationArtifact(formulaCollision));
    expect(exportFailure(formulaCollision)).toMatchObject({
      code: 'CP1002',
      path: '$.deciderTemplates[0].outputs[1].value',
      message: expect.stringContaining('already used by a different formula'),
    });
    expect(sourceApi.sourceCompilationArtifact(formulaCollision)).toEqual(formulaArtifact);
  });

  test('keeps output-only bindings and concrete export intact after duplicate originals reject native export', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const first = Param.number('First', 5);
const second = Param.number('Second', 5);
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [first * A] });
output += Decider({ condition: input[A] > 0, outputs: [second * A] });`);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: '$.parameters[1].defaultValue',
    });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
    const parameters = sourceApi.listSourceCompilationParameters(compilation);
    const amount = parameters.find(({ label }) => label === 'First')!;
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount.parameter, value: 9 },
    ]);
    expect(bound.plan.producers).toMatchObject([
      { outputs: [{ kind: 'signal-constant', value: 9 }] },
      { outputs: [{ kind: 'signal-constant', value: 5 }] },
    ]);
    const concrete = generateBlueprintJson(bound.resolvedCircuit.ir);
    expect(
      concrete.blueprint.entities.map(({ control_behavior }) => control_behavior),
    ).toMatchObject([
      { decider_conditions: { outputs: [{ constant: 9 }] } },
      { decider_conditions: { outputs: [{ constant: 5 }] } },
    ]);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('binds a derived Decider threshold locally but refuses native-template export', () => {
    const text = `${exactSource}
const input = new Network();
const threshold = amount + 1;
const gate = when(input[A] > threshold).at(4, 5, 2).then(input[A]);
output += gate;
gate.else(1 * A);`;
    const compilation = compile(text);
    const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const amount = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation);
    const overridden = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: amount, value: 9 },
    ]);
    const condition = (pair: typeof defaults) => {
      const decider = pair.plan.producers.find(({ kind }) => kind === 'decider');
      if (decider?.kind !== 'decider') throw new Error('Expected an exact Decider.');
      return decider.condition;
    };

    expect(condition(defaults)).toMatchObject({ kind: 'compare-signal', constant: 6 });
    expect(condition(overridden)).toMatchObject({ kind: 'compare-signal', constant: 10 });
    expect(defaults.plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      outputs: [{ kind: 'signal' }],
      elseOutputs: [{ kind: 'signal-constant', value: 1 }],
    });
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      span: expect.objectContaining({ fileId: compilation.fileId }),
    });
    expect(
      condition(
        sourceApi.bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 7 }]),
      ),
    ).toMatchObject({ kind: 'compare-signal', constant: 8 });
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
  });

  test('exports direct-number fluent Deciders from their final attached branch configuration', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
const gate = when(input[A] > amount).at(4, 5, 2).then(input[A]);
output += gate;
gate.else(2 * B);
gate.then(3 * B);
gate.else(4 * B);`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.entities).toHaveLength(1);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]).toMatchObject({
      position: { x: 4, y: 5 },
      direction: 2,
      control_behavior: {
        decider_conditions: {
          conditions: [{ constant: 5 }],
          outputs: [{ copy_count_from_input: true }, { constant: 3 }],
          else_outputs: [{ constant: 2 }, { constant: 4 }],
        },
      },
    });
  });

  test('does not grant export authority to copied compilations or transport artifacts', () => {
    const compilation = compile(mixedSource);
    expect(() => structuredClone(compilation)).toThrow();
    const { execution, ...cloneable } = compilation;
    for (const copy of [
      { ...compilation },
      structuredClone(cloneable),
      sourceApi.sourceCompilationArtifact(compilation),
      structuredClone(sourceApi.sourceCompilationArtifact(compilation)),
      { ...structuredClone(cloneable), execution: execution! },
      { ...compilation, parameters: sourceApi.listSourceCompilationParameters(compilation) },
    ]) {
      expect(() => sourceApi.exportSourceCompilationNativeBlueprint(copy, options)).toThrow(
        'Compilation has no host-local source parameter declarations.',
      );
    }
    expect(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options).parameters,
    ).toHaveLength(1);
  });

  test('keeps two owning compilations independent of concrete overrides and foreign handles', () => {
    const first = compile(mixedSource);
    const second = compile(mixedSource.replace("'Amount', 5", "'Amount', 9"));
    const firstParameter = sourceApi.listSourceCompilationParameters(first)[0]!.parameter;
    const secondParameter = sourceApi.listSourceCompilationParameters(second)[0]!.parameter;
    expect(firstParameter).not.toBe(secondParameter);
    sourceApi.bindSourceCompilationParameters(first, [{ parameter: firstParameter, value: 30 }]);
    sourceApi.bindSourceCompilationParameters(second, [{ parameter: secondParameter, value: 40 }]);
    expect(() =>
      sourceApi.bindSourceCompilationParameters(first, [{ parameter: secondParameter, value: 99 }]),
    ).toThrow('different parameter session');
    expect(sourceApi.exportSourceCompilationNativeBlueprint(first, options).parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount' },
    ]);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(second, options).parameters).toEqual([
      { type: 'number', number: '9', name: 'Amount' },
    ]);
    for (const compilation of [first, second]) {
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.entities).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).entities,
      );
      expect(native.wires).toEqual(
        buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options).wires,
      );
    }
  });

  test.each([false, true])(
    'exports repeated mixed loop captures without source re-execution or concrete changes (rich sections: %s)',
    (richSections) => {
      const key = '__comblangSourceNativeExportExecutions';
      const globalRecord = globalThis as Record<string, unknown>;
      const had = Object.hasOwn(globalRecord, key);
      const previous = globalRecord[key];
      globalRecord[key] = 0;
      try {
        const compilation = compile(`globalThis.${key} += 1;
const normal = Signal('item', 'iron-plate', 'normal');
const legendary = Signal('item', 'iron-plate', 'legendary');
const amount = Param.number('Amount', 5);
const input = new Network();
const arithmeticOutput = new Network();
const output = new Network();
for (let i = 0; i < 3; i += 1) {
  output += Constant({ isOn: false, sections: [
    { active: true, ${richSections ? "group: 'primary', multiplier: 0.5," : ''} filters: [{ signal: normal, value: amount }, { signal: legendary, value: amount }] },
    { active: false, ${richSections ? "group: 'backup', multiplier: 3," : ''} filters: [{ signal: normal, value: amount }] }
  ] });
  arithmeticOutput += Arithmetic({ left: amount, operation: 'add', right: amount, output: normal }).at(i, 4);
  output += Decider({ condition: input[normal] > amount && (input[normal] < i + 9 || input[normal] != amount), outputs: [input[legendary], 2 * normal], elseOutputs: [3 * legendary] }).at(i, 5);
  output += Selector({ input, operation: 'select', index: amount, selectMax: false }).at(i, 6);
}`);
        const original = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
        const declarations = sourceApi.listSourceCompilationParameters(compilation);
        const parameter = declarations[0]!.parameter;
        const bindings = [{ parameter, value: 13 }];
        const before = sourceApi.bindSourceCompilationCircuit(compilation, bindings);
        const baseline = buildNativeBlueprintFcir(compilation.resolvedCircuit!.ir, options);
        const first = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        const second = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
        expect(first).toEqual(second);
        expect(first).not.toBe(second);
        expect(first.parameters).toEqual([{ type: 'number', number: '5', name: 'Amount' }]);
        expect(first.entities).toHaveLength(12);
        expect(first.entities).toEqual(baseline.entities);
        expect(first.wires).toEqual(baseline.wires);
        const json = emitNativeBlueprintJson(first);
        expect(structuredClone(json)).toEqual(json);
        expect(JSON.parse(JSON.stringify(json))).toEqual(json);
        for (const entity of json.blueprint.entities.filter(
          ({ name }) => name === 'constant-combinator',
        )) {
          expect(entity).toMatchObject({
            control_behavior: {
              is_on: false,
              sections: {
                sections: [
                  {
                    active: true,
                    ...(richSections ? { group: 'primary', multiplier: 0.5 } : { multiplier: 1 }),
                    filters: [
                      { name: 'iron-plate', quality: 'normal', count: 5 },
                      { name: 'iron-plate', quality: 'legendary', count: 5 },
                    ],
                  },
                  {
                    active: false,
                    ...(richSections ? { group: 'backup', multiplier: 3 } : { multiplier: 1 }),
                    filters: [{ count: 5 }],
                  },
                ],
              },
            },
          });
        }
        for (let i = 0; i < 3; i += 1) {
          expect(json.blueprint.entities[4 * i + 1]).toMatchObject({
            position: { x: i, y: 4 },
            control_behavior: { arithmetic_conditions: { first_constant: 5, second_constant: 5 } },
          });
          expect(json.blueprint.entities[4 * i + 2]).toMatchObject({
            position: { x: i, y: 5 },
            control_behavior: {
              decider_conditions: {
                conditions: [
                  { constant: 5, compare_type: 'and' },
                  { constant: i + 9, compare_type: 'and' },
                  { constant: 5, compare_type: 'or' },
                  { constant: 5, compare_type: 'and' },
                ],
                outputs: [{ signal: { quality: 'legendary' } }, { constant: 2 }],
                else_outputs: [{ signal: { quality: 'legendary' }, constant: 3 }],
              },
            },
          });
          expect(json.blueprint.entities[4 * i + 3]).toMatchObject({
            position: { x: i, y: 6 },
            control_behavior: { operation: 'select', index_constant: 5, select_max: false },
          });
        }
        const after = sourceApi.bindSourceCompilationCircuit(compilation, bindings);
        expect(after).toEqual(before);
        const defaultsPair = sourceApi.bindSourceCompilationCircuit(compilation);
        const simulateArithmetic = (
          pair: ReturnType<typeof sourceApi.bindSourceCompilationCircuit>,
        ) => {
          const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
          return replay.circuit
            .createSimulation()
            .step()
            .read(replay.network('arithmeticOutput').id)
            .get(signal('item', 'iron-plate', 'normal'));
        };
        if (richSections) {
          expect(() => simulateArithmetic(defaultsPair)).toThrow(
            'Constant configuration is unsupported for evaluation: non-unit-multiplier, group.',
          );
          expect(() => simulateArithmetic(after)).toThrow(
            'Constant configuration is unsupported for evaluation: non-unit-multiplier, group.',
          );
        } else {
          expect(simulateArithmetic(defaultsPair)).toBe(30);
          expect(simulateArithmetic(before)).toBe(78);
          expect(simulateArithmetic(after)).toBe(78);
        }
        const boundNative = buildNativeBlueprintFcir(after.resolvedCircuit.ir, options);
        expect(boundNative.wires).toEqual(first.wires);
        const boundJson = emitNativeBlueprintJson(boundNative);
        expect(boundJson.blueprint.entities[1]).toMatchObject({
          control_behavior: { arithmetic_conditions: { first_constant: 13, second_constant: 13 } },
        });
        expect(boundJson.blueprint.entities[2]).toMatchObject({
          control_behavior: {
            decider_conditions: {
              conditions: [{ constant: 13 }, { constant: 9 }, { constant: 13 }, { constant: 13 }],
            },
          },
        });
        expect(boundJson.blueprint.entities[3]).toMatchObject({
          control_behavior: { index_constant: 13 },
        });
        const overridden = sourceApi.bindSourceCompilationParameters(compilation, [
          { parameter, value: 17 },
        ]);
        expect(overridden.producers.map(({ id }) => id)).toEqual(
          compilation.resolvedCircuit!.ir.producers.map(({ id }) => id),
        );
        expect(overridden.entities.map(({ id }) => id)).toEqual(
          compilation.resolvedCircuit!.ir.entities.map(({ id }) => id),
        );
        expect(overridden.networks).toEqual(compilation.resolvedCircuit!.ir.networks);
        expect(sourceApi.bindSourceCompilationCircuit(compilation).plan).toEqual(compilation.plan);
        expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(original);
        expect(sourceApi.listSourceCompilationParameters(compilation)).toEqual(declarations);
        expect(globalRecord[key]).toBe(1);
      } finally {
        if (had) globalRecord[key] = previous;
        else delete globalRecord[key];
      }
    },
  );

  test('emits ordinary cloneable JSON without handles, symbols or provenance', () => {
    const json = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compile(exactSource), options),
    );
    expect(structuredClone(json)).toEqual(json);
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
    function assertJson(value: unknown) {
      expect(typeof value).not.toBe('symbol');
      expect(typeof value).not.toBe('function');
      if (value === null || typeof value !== 'object') return;
      expect(Object.getPrototypeOf(value)).toBe(
        Array.isArray(value) ? Array.prototype : Object.prototype,
      );
      expect(Object.getOwnPropertySymbols(value)).toEqual([]);
      expect(value).not.toHaveProperty('captureId');
      expect(value).not.toHaveProperty('source');
      expect(value).not.toHaveProperty('parameter');
      Object.values(value).forEach(assertJson);
    }
    assertJson(json);
  });

  test('preserves exact parameter-free bytes and rejects its lack of captured declarations', () => {
    const compilation = compile(exactSource.replace("Param.number('Amount', 5)", '5'));
    expect(() => sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toThrow(
      TypeError,
    );
    expect(JSON.stringify(generateBlueprintJson(compilation.resolvedCircuit!.ir, options))).toBe(
      '{"blueprint":{"item":"blueprint","label":"Source parameter export","version":562949953421312,"icons":[{"signal":{"type":"item","name":"blueprint"},"index":1}],"entities":[{"entity_number":1,"name":"constant-combinator","control_behavior":{"is_on":true,"sections":{"sections":[{"index":1,"active":true,"multiplier":1,"filters":[{"index":1,"type":"virtual","name":"signal-A","quality":"normal","comparator":"=","count":5}]}]}},"position":{"x":0.5,"y":0.5},"direction":4}],"wires":[]}}',
    );
  });
});

describe('native Constant placeholder collision guard', () => {
  function expectCollision(source: string, nativeFilterPath: string): void {
    const compilation = compile(source);
    const before = structuredClone(sourceApi.sourceCompilationArtifact(compilation));
    const first = exportFailure(compilation);
    expect(first).toMatchObject({
      code: 'CP1002',
      path: nativeFilterPath,
      span: expect.objectContaining({ fileId: compilation.fileId }),
    });
    expect(first.message).toMatch(/duplicate native Constant filter/i);
    expect(first.message).toMatch(/separate sections|different Signals/i);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(before);
    expect(exportFailure(compilation)).toMatchObject({
      code: 'CP1002',
      path: nativeFilterPath,
      span: expect.objectContaining({ fileId: compilation.fileId }),
    });
  }

  test('rejects a marked row colliding with a concrete row after global substitution', () => {
    expectCollision(
      `const original = Signal('iron-plate');
const channel = Param.signal('Channel', original);
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: amount },
  { signal: original, value: 13 }
] }] });`,
      '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1]',
    );
  });

  test('rejects repeated marked rows even when their counts differ', () => {
    expectCollision(
      `const original = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', original);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: 5 },
  { signal: channel, value: 13 }
] }] });`,
      '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1]',
    );
  });

  test('finds collisions in another Constant device reached by global substitution', () => {
    expectCollision(
      `const original = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', original);
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });
output += Constant({ sections: [{ filters: [
  { signal: original, value: 7 },
  { signal: original, value: 19 }
] }] });`,
      '$.blueprint.entities[1].control_behavior.sections.sections[0].filters[1]',
    );
  });

  test('allows equal final filters across sections and Constant devices', () => {
    const compilation = compile(`const original = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', original);
const output = new Network();
output += Constant({ sections: [
  { filters: [{ signal: channel, value: 5 }] },
  { filters: [{ signal: channel, value: 13 }] }
] });
output += Constant({ sections: [{ filters: [{ signal: channel, value: 7 }] }] });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.entities).toHaveLength(2);
    const json = emitNativeBlueprintJson(native);
    expect(json.blueprint.entities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        sections: {
          sections: [
            { filters: [{ name: 'parameter-0', count: 5 }] },
            { filters: [{ name: 'parameter-0', count: 13 }] },
          ],
        },
      },
      { sections: { sections: [{ filters: [{ name: 'parameter-0', count: 7 }] }] } },
    ]);
  });

  test('allows distinct final Signal identities within one section', () => {
    const compilation = compile(`const first = Param.signal('First', Signal('virtual', 'signal-A'));
const second = Param.signal('Second', Signal('virtual', 'signal-B'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: first, value: 5 },
  { signal: second, value: 13 }
] }] });`);
    const json = emitNativeBlueprintJson(
      sourceApi.exportSourceCompilationNativeBlueprint(compilation, options),
    );
    expect(json.blueprint.entities[0]?.control_behavior).toMatchObject({
      sections: {
        sections: [{ filters: [{ name: 'parameter-0' }, { name: 'parameter-1' }] }],
      },
    });
  });

  test.each([
    {
      family: 'Arithmetic',
      tail: `result += Arithmetic({ left: amount, operation: 'add', right: 1, output: Signal('virtual', 'signal-B') });`,
    },
    {
      family: 'Selector',
      tail: `result += Selector({ input: output, operation: 'select', index: amount });`,
    },
  ])('keeps unrelated defaulted $family slots usable beside a symbolic Constant', ({ tail }) => {
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'symbolic-constant-composition.factorio.ts',
        text: `const channel = Param.signal('Channel');
const amount = Param.number('Amount', 1);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
const result = new Network();
${tail}`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const channel = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const before = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: channel.parameter, value: signal('virtual', 'signal-A') },
    ]);
    expect(() => executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit)).not.toThrow();
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(before);
  });

  test('keeps default-free Constant Signals private until binding and reuses their native IDs', () => {
    const sourceCallsKey = '__comblang_default_free_signal_source_calls';
    const getterCallsKey = '__comblang_default_free_signal_getter_calls';
    const globals = globalThis as typeof globalThis & Record<string, unknown>;
    globals[sourceCallsKey] = 0;
    globals[getterCallsKey] = 0;
    const compilation = compile(`
globalThis.${sourceCallsKey} += 1;
const defaults = { get value() {
  globalThis.${getterCallsKey} += 1;
  return Signal('virtual', 'signal-default');
} };
const explicit = Param.signal('Defaulted', defaults.value);
const required = Param.signal('Required');
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('item', 'parameter-0'), value: 3 },
  { signal: explicit, value: 5 },
  { signal: required, value: 7 }
] }] });`);

    try {
      expect(compilation.requiredParameterIds).toEqual([1]);
      expect(
        sourceApi
          .listSourceCompilationParameters(compilation)
          .map(({ defaultValue }) => defaultValue),
      ).toEqual([{ type: 'virtual', name: 'signal-default' }, undefined]);
      const artifact = sourceApi.sourceCompilationArtifact(compilation);
      expect(structuredClone(artifact)).toEqual(artifact);
      expect(artifact).toMatchObject({ requiredParameterIds: [1] });
      expect(artifact).not.toHaveProperty('plan');
      expect(artifact).not.toHaveProperty('resolvedCircuit');
      expect(() => sourceApi.bindSourceCompilationCircuit({ ...compilation } as never)).toThrow(
        TypeError,
      );
      expect(() =>
        sourceApi.exportSourceCompilationNativeBlueprint(artifact as never, options),
      ).toThrow(TypeError);

      const required = sourceApi.listSourceCompilationParameters(compilation)[1]!;
      expect(() => sourceApi.bindSourceCompilationCircuit(compilation)).toThrowError(
        expect.objectContaining({ code: 'CP1002', span: required.source }),
      );
      const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: required.parameter, value: signal('fluid', 'water', 'rare') },
      ]);
      expect(bound.plan.producers.find(({ kind }) => kind === 'constant')).toMatchObject({
        configuration: {
          sections: [
            {
              filters: [
                { signal: { type: 'item', name: 'parameter-0' }, value: 3 },
                { signal: { type: 'virtual', name: 'signal-default' }, value: 5 },
                { signal: { type: 'fluid', name: 'water', quality: 'rare' }, value: 7 },
              ],
            },
          ],
        },
      });

      const firstNative = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const secondNative = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(secondNative).toEqual(firstNative);
      expect(firstNative.parameters).toMatchObject([
        { type: 'id', id: 'parameter-1', name: 'Defaulted' },
        { type: 'id', id: 'parameter-2', name: 'Required' },
      ]);
      expect(
        emitNativeBlueprintJson(firstNative).blueprint.entities[0]?.control_behavior,
      ).toMatchObject({
        sections: {
          sections: [
            {
              filters: [
                { name: 'parameter-0', count: 3 },
                { name: 'parameter-1', count: 5 },
                { name: 'parameter-2', count: 7 },
              ],
            },
          ],
        },
      });
      expect(globals[sourceCallsKey]).toBe(1);
      expect(globals[getterCallsKey]).toBe(1);
      expect(sourceApi.listSourceCompilationParameters(compilation)[1]).not.toHaveProperty(
        'defaultValue',
      );
    } finally {
      delete globals[sourceCallsKey];
      delete globals[getterCallsKey];
    }
  });

  test.each([
    {
      label: 'shared placeholder pool overflow',
      source: `const output = new Network();
${Array.from({ length: 11 }, (_, index) => `const p${index} = Param.signal('P${index}');`).join('\n')}
output += Constant({ sections: [{ filters: [${Array.from({ length: 11 }, (_, index) => `({ signal: p${index}, value: ${index + 1} })`).join(', ')}] }] });`,
    },
  ])('reports a located CP1002 for $label', ({ source: sourceText }) => {
    const compilation = sourceApi.compileSourceProgram(
      { path: 'unsupported-default-free-signal.factorio.ts', text: sourceText },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'CP1002', severity: 'error', span: expect.any(Object) }),
    ]);
  });

  test('composes automatic numeric defaults with required Constant Signal templates', () => {
    const sourceCallsKey = '__comblang_mixed_symbolic_auto_number_source_calls';
    const numberGetterKey = '__comblang_mixed_symbolic_auto_number_getter_calls';
    const globals = globalThis as typeof globalThis & Record<string, unknown>;
    globals[sourceCallsKey] = 0;
    globals[numberGetterKey] = 0;
    try {
      const compilation = compile(`
globalThis.${sourceCallsKey} += 1;
const defaults = { get automatic() {
  globalThis.${numberGetterKey} += 1;
  return undefined;
} };
const amount = Param.number('Amount', defaults.automatic);
const channel = Param.signal('Channel');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });`);

      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.requiredParameterIds).toEqual([1]);
      expect(compilation.plan).toBeUndefined();
      expect(compilation.resolvedCircuit).toBeUndefined();
      expect(compilation.execution).toBeUndefined();
      const declarations = sourceApi.listSourceCompilationParameters(compilation);
      expect(declarations.map(({ kind, defaultValue }) => ({ kind, defaultValue }))).toEqual([
        { kind: 'number', defaultValue: 2 },
        { kind: 'signal', defaultValue: undefined },
      ]);

      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(
        native,
      );
      expect(native.parameters).toEqual([
        { type: 'number', number: '2', name: 'Amount' },
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject(
        {
          sections: {
            sections: [{ filters: [{ name: 'parameter-0', count: 2 }] }],
          },
        },
      );

      const channel = declarations[1]!;
      expect(() => sourceApi.bindSourceCompilationCircuit(compilation, [])).toThrowError(
        expect.objectContaining({ code: 'CP1002', span: channel.source }),
      );
      const concrete = sourceApi.bindSourceCompilationCircuit(compilation, [
        { parameter: channel.parameter, value: signal('item', 'iron-plate', 'uncommon') },
      ]);
      expect(concrete.plan.producers.find(({ kind }) => kind === 'constant')).toMatchObject({
        configuration: {
          sections: [
            {
              filters: [
                { signal: { type: 'item', name: 'iron-plate', quality: 'uncommon' }, value: 2 },
              ],
            },
          ],
        },
      });
      expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(
        native,
      );
      expect(globals[sourceCallsKey]).toBe(1);
      expect(globals[numberGetterKey]).toBe(1);
      expect(
        inspectBlueprintParameterHandle(channel.parameter, '$.channel').defaultValue,
      ).toBeUndefined();
    } finally {
      delete globals[sourceCallsKey];
      delete globals[numberGetterKey];
    }
  });

  test('exports required Signal parameters from the exact Selector index and count slots', () => {
    const compilation = compile(`const index = Param.signal('Index channel');
const count = Param.signal('Count channel', Signal('virtual', 'signal-count'));
const constantChannel = Param.signal('Constant-only channel');
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const selectedOutput = new Network();
const selectedFanout = new Network();
const counted = new Network();
input += Constant({ sections: [{ filters: [
  { signal: A, value: 5 },
  { signal: B, value: 3 },
  { signal: index, value: 1 },
  { signal: constantChannel, value: 0 },
] }] });
const selected = Selector({ input, operation: 'select', index }).at(2, 3);
selected.to(selectedOutput, selectedFanout);
counted += Selector({ input, operation: 'count', output: count });`);

    expect(compilation.requiredParameterIds).toEqual([0, 2]);
    const declarations = sourceApi.listSourceCompilationParameters(compilation);
    expect(
      declarations.map(({ kind, label, defaultValue }) => ({ kind, label, defaultValue })),
    ).toEqual([
      { kind: 'signal', label: 'Index channel', defaultValue: undefined },
      {
        kind: 'signal',
        label: 'Count channel',
        defaultValue: { type: 'virtual', name: 'signal-count' },
      },
      { kind: 'signal', label: 'Constant-only channel', defaultValue: undefined },
    ]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Index channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        name: 'Count channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-2',
        name: 'Constant-only channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const entities = emitNativeBlueprintJson(native).blueprint.entities;
    expect(entities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        sections: {
          sections: [
            {
              index: 1,
              filters: [
                { index: 1, name: 'signal-A', count: 5 },
                { index: 2, name: 'signal-B', count: 3 },
                { index: 3, name: 'parameter-0', count: 1 },
                { index: 4, name: 'parameter-2', count: 0 },
              ],
            },
          ],
        },
      },
      { operation: 'select', select_max: true, index_signal: { name: 'parameter-0' } },
      { operation: 'count', count_signal: { name: 'parameter-1' } },
    ]);
    expect(entities[1]?.position).toEqual({ x: 2, y: 3 });
    expect(emitNativeBlueprintJson(native).blueprint.wires.length).toBeGreaterThan(0);

    const before = structuredClone(native);
    const defaults = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: signal('virtual', 'signal-B', 'rare') },
      { parameter: declarations[2]!.parameter, value: signal('fluid', 'water', 'rare') },
    ]);
    expect(defaults.plan.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', index: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
      { operation: 'count', output: { type: 'virtual', name: 'signal-count' } },
    ]);
    expect(() => sourceApi.bindSourceCompilationCircuit(compilation, [])).toThrowError(
      expect.objectContaining({ code: 'CP1002' }),
    );
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: signal('virtual', 'signal-B', 'rare') },
      { parameter: declarations[1]!.parameter, value: signal('item', 'iron-plate', 'uncommon') },
      { parameter: declarations[2]!.parameter, value: signal('fluid', 'water', 'rare') },
    ]);
    expect(bound.plan.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', index: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
      { operation: 'count', output: { type: 'item', name: 'iron-plate', quality: 'uncommon' } },
    ]);
    const boundIndexSelector = bound.plan.producers.find(
      (producer) => producer.kind === 'selector' && producer.operation === 'select',
    );
    expect(boundIndexSelector).toMatchObject({
      source: { fileId: expect.any(String), start: expect.any(Number), end: expect.any(Number) },
      debugCaptureIds: [expect.any(String)],
    });
    expect(bound.plan.producers.find(({ kind }) => kind === 'constant')).toMatchObject({
      configuration: {
        sections: [
          {
            filters: [
              { signal: { type: 'virtual', name: 'signal-A' } },
              { signal: { type: 'virtual', name: 'signal-B' } },
              { signal: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
              { signal: { type: 'fluid', name: 'water', quality: 'rare' } },
            ],
          },
        ],
      },
    });
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(before);
  });

  test.each([
    {
      operation: 'select',
      slot: 'index',
      nativeField: 'index_signal',
      source: `const channel = Param.signal('Channel');
const input = new Network();
const selected = new Network();
selected += Selector({ input, operation: 'select', index: channel });`,
    },
    {
      operation: 'count',
      slot: 'output',
      nativeField: 'count_signal',
      source: `const channel = Param.signal('Channel');
const input = new Network();
const counted = new Network();
counted += Selector({ input, operation: 'count', output: channel });`,
    },
  ] as const)(
    'supports a default-free Selector $operation $slot Signal without other template slots',
    ({ source: sourceText, nativeField }) => {
      const compilation = compile(sourceText);
      expect(compilation.requiredParameterIds).toEqual([0]);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      expect(native.parameters).toMatchObject([{ id: 'parameter-0', name: 'Channel' }]);
      expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject(
        { [nativeField]: { name: 'parameter-0' } },
      );
    },
  );

  test('exports a default-free Arithmetic output through one allocated native ID', () => {
    const compilation = compile(`const channel = Param.signal('Result');
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: 5, output: channel });`);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!;
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Result',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      arithmetic_conditions: { output_signal: { name: 'parameter-0' } },
    });

    const replacement = signal('item', 'iron-plate', 'uncommon');
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: replacement },
    ]);
    expect(bound.plan.producers).toMatchObject([
      { kind: 'arithmetic', output: { kind: 'signal', signal: replacement } },
    ]);
    expect(sourceApi.exportSourceCompilationNativeBlueprint(compilation, options)).toEqual(native);
  });

  test('exports operator .as(SignalParameter) through one shared native output/input ID', () => {
    const compilation = compile(`const A = Signal('virtual', 'signal-A');
const result = Param.signal('Result');
const input = new Network();
const parameterSource = new Network();
const output = new Network();
input += CC(4 * A);
parameterSource += Constant({ sections: [{ filters: [{ signal: result, value: 1 }] }] });
const first = (input[A] + 1).as(result);
output += first[result] * 2;`);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters).toMatchObject([{ id: 'parameter-0', name: 'Result' }]);
    const document = emitNativeBlueprintJson(native).blueprint;
    expect(document.entities[1]?.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ name: 'parameter-0' }] }] },
    });
    const arithmetic = document.entities.filter(({ name }) => name === 'arithmetic-combinator');
    expect(arithmetic).toHaveLength(2);
    expect(arithmetic[0]?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'signal-A' },
        output_signal: { name: 'parameter-0' },
      },
    });
    expect(arithmetic[1]?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'parameter-0' },
        second_constant: 2,
        output_signal: { name: 'parameter-0' },
      },
    });

    const selected = signal('fluid', 'water', 'rare');
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      {
        parameter: sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter,
        value: selected,
      },
    ]);
    expect(bound.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { output: { kind: 'signal', signal: selected } },
      {
        left: { kind: 'signal', signal: selected },
        output: { kind: 'signal', signal: selected },
      },
    ]);
  });

  test('exports default-free Arithmetic input Signals through exact native fields', () => {
    const shared = compile(`const channel = Param.signal('Shared channel');
const input = new Network();
const output = new Network();
input += Constant({ sections: [{ filters: [{ signal: channel, value: 3 }] }] });
output += Arithmetic({ left: input[channel], operation: 'add', right: input[channel], output: channel });`);
    expect(shared.requiredParameterIds).toEqual([0]);
    const sharedNative = sourceApi.exportSourceCompilationNativeBlueprint(shared, options);
    const sharedDocument = emitNativeBlueprintJson(sharedNative).blueprint;
    expect(sharedNative.parameters).toMatchObject([{ id: 'parameter-0', name: 'Shared channel' }]);
    expect(sharedDocument.entities[0]?.control_behavior).toMatchObject({
      sections: { sections: [{ filters: [{ name: 'parameter-0' }] }] },
    });
    expect(sharedDocument.entities[1]?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'parameter-0' },
        second_signal: { name: 'parameter-0' },
        output_signal: { name: 'parameter-0' },
      },
    });

    const distinct = compile(`const leftChannel = Param.signal('Left channel');
const rightChannel = Param.signal('Right channel');
const input = new Network();
const output = new Network();
output += Arithmetic({ left: input[leftChannel], operation: 'subtract', right: input[rightChannel], output: Signal('virtual', 'signal-result') });`);
    const distinctNative = sourceApi.exportSourceCompilationNativeBlueprint(distinct, options);
    const distinctDocument = emitNativeBlueprintJson(distinctNative).blueprint;
    expect(distinctNative.parameters).toMatchObject([
      { id: 'parameter-0', name: 'Left channel' },
      { id: 'parameter-1', name: 'Right channel' },
    ]);
    expect(distinctDocument.entities[0]?.control_behavior).toMatchObject({
      arithmetic_conditions: {
        first_signal: { name: 'parameter-0' },
        second_signal: { name: 'parameter-1' },
        output_signal: { name: 'signal-result' },
      },
    });

    const shadowed = compile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const channel = Param.signal('Read channel', A);
const input = new Network();
const asOutput = new Network();
const destinationOutput = new Network();
asOutput += (input[channel] + 1).as(A);
destinationOutput[B] += input[channel] - 1;`);
    const shadowedNative = sourceApi.exportSourceCompilationNativeBlueprint(shadowed, options);
    const shadowedDocument = emitNativeBlueprintJson(shadowedNative).blueprint;
    expect(shadowedNative.parameters).toMatchObject([{ id: 'parameter-0', name: 'Read channel' }]);
    expect(shadowedDocument.entities).toMatchObject([
      {
        control_behavior: {
          arithmetic_conditions: {
            first_signal: { name: 'parameter-0' },
            output_signal: { name: 'signal-A' },
          },
        },
      },
      {
        control_behavior: {
          arithmetic_conditions: {
            first_signal: { name: 'parameter-0' },
            output_signal: { name: 'signal-B' },
          },
        },
      },
    ]);
  });

  test('exports default-free Decider condition Signals in both native input slots', () => {
    const compilation = compile(`const channel = Param.signal('Condition channel');
const A = Signal('virtual', 'signal-A');
const input = new Network();
const other = new Network();
const output = new Network();
output += Decider({ condition: input[channel] > 0, outputs: [input[A]] });
output += IF(input[A] < other[channel], 1 * A);
output += when(input[channel] < Each(other)).then(input[A]);`);

    expect(compilation.requiredParameterIds).toEqual([0]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;
    expect(native.parameters).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Condition channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(document.entities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        decider_conditions: {
          conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
        },
      },
      {
        decider_conditions: {
          conditions: [
            {
              first_signal: { name: 'signal-A' },
              second_signal: { name: 'parameter-0' },
            },
          ],
        },
      },
      {
        decider_conditions: {
          conditions: [
            {
              first_signal: { name: 'signal-each' },
              comparator: '>',
              second_signal: { name: 'parameter-0' },
            },
          ],
        },
      },
    ]);
  });

  test('shares one default-free Signal placeholder across Constant, condition, and copied Decider output slots', () => {
    const compilation = compile(`const channel = Param.signal('Shared channel');
const A = Signal('virtual', 'signal-A');
const input = new Network<R>();
const alternate = new Network<G>();
const output = new Network();
input += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
alternate += Constant({ sections: [{ filters: [{ signal: channel, value: 7 }] }] });
output += Decider({ condition: input[channel] > 0,
  outputs: [input[channel], input[A], input[channel]],
  elseOutputs: [alternate[channel], alternate[A], alternate[channel]] });`);

    expect(compilation.requiredParameterIds).toEqual([0]);
    const channel = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaultPair = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter: channel, value: signal('virtual', 'signal-A') },
    ]);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;
    expect(native.parameters).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Shared channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(document.entities).toHaveLength(3);
    expect(document.entities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        sections: {
          sections: [{ filters: [{ name: 'parameter-0', count: 5 }] }],
        },
      },
      {
        sections: {
          sections: [{ filters: [{ name: 'parameter-0', count: 7 }] }],
        },
      },
      {
        decider_conditions: {
          conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
          outputs: [
            { signal: { name: 'parameter-0' }, copy_count_from_input: true },
            { signal: { name: 'signal-A' }, copy_count_from_input: true },
            { signal: { name: 'parameter-0' }, copy_count_from_input: true },
          ],
          else_outputs: [
            { signal: { name: 'parameter-0' }, copy_count_from_input: true },
            { signal: { name: 'signal-A' }, copy_count_from_input: true },
            { signal: { name: 'parameter-0' }, copy_count_from_input: true },
          ],
        },
      },
    ]);
    expect(native.wires).toEqual(
      buildNativeBlueprintFcir(defaultPair.resolvedCircuit.ir, options).wires,
    );
  });

  test('projects weighted Decider output Signal parameters through the shared placeholder pool', () => {
    const compilation = compile(`const channel = Param.signal('Shared channel');
const amount = Param.number('Amount', 5);
const A = Signal('virtual', 'signal-A');
const constants = new Network();
const input = new Network();
const output = new Network();
constants += CC(Section(2 * channel), Section(amount * channel));
input += CC(7 * A);
const gate = when(input[A] > 0).then(amount * channel).else(3 * channel);
output += gate;
gate.then(input[A]);
gate.then(1 * A);
gate.else(input[channel]);
output += input[channel] * amount;`);

    expect(compilation.requiredParameterIds).toEqual([0]);
    const parameter = sourceApi.listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = sourceApi.bindSourceCompilationCircuit(compilation, [
      { parameter, value: signal('fluid', 'water', 'rare') },
    ]);
    const artifact = sourceApi.sourceCompilationArtifact(compilation);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;

    expect(native.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'number', name: 'Amount', number: '5' }),
        expect.objectContaining({
          type: 'id',
          id: 'parameter-0',
          name: 'Shared channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        }),
      ]),
    );
    expect(bound.plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      outputs: [
        { kind: 'signal-constant', signal: signal('fluid', 'water', 'rare'), value: 5 },
        { kind: 'signal', signal: signal('virtual', 'signal-A') },
        { kind: 'signal-constant', signal: signal('virtual', 'signal-A'), value: 1 },
      ],
      elseOutputs: [
        { kind: 'signal-constant', signal: signal('fluid', 'water', 'rare'), value: 3 },
        { kind: 'signal', signal: signal('fluid', 'water', 'rare') },
      ],
    });
    expect(document.entities.map(({ control_behavior }) => control_behavior)).toMatchObject([
      {
        sections: {
          sections: [
            { filters: [{ name: 'parameter-0', count: 2 }] },
            { filters: [{ name: 'parameter-0', count: 5 }] },
          ],
        },
      },
      { sections: { sections: [{ filters: [{ type: 'virtual', name: 'signal-A', count: 7 }] }] } },
      {
        decider_conditions: {
          outputs: [
            { signal: { name: 'parameter-0' }, constant: 5, copy_count_from_input: false },
            { signal: { type: 'virtual', name: 'signal-A' }, copy_count_from_input: true },
            {
              signal: { type: 'virtual', name: 'signal-A' },
              constant: 1,
              copy_count_from_input: false,
            },
          ],
          else_outputs: [
            { signal: { name: 'parameter-0' }, constant: 3, copy_count_from_input: false },
            { signal: { name: 'parameter-0' }, copy_count_from_input: true },
          ],
        },
      },
      {
        arithmetic_conditions: {
          first_signal: { name: 'parameter-0' },
          second_constant: 5,
          output_signal: { name: 'parameter-0' },
        },
      },
    ]);
    expect(sourceApi.sourceCompilationArtifact(compilation)).toEqual(artifact);
  });

  test.each([
    ['item', 'iron-plate'],
    ['fluid', 'water'],
    ['virtual', 'signal-C'],
  ] as const)(
    'exports a defaulted Decider condition and copied-output Signal in the %s namespace',
    (type, name) => {
      const compilation =
        compile(`const channel = Param.signal('Channel', Signal('${type}', '${name}'));
const input = new Network();
const output = new Network();
output += Decider({ condition: input[channel] > 0, outputs: [input[channel]], elseOutputs: [input[channel]] });`);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const document = emitNativeBlueprintJson(native).blueprint;

      expect(native.parameters).toMatchObject([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(document.entities[0]?.control_behavior).toMatchObject({
        decider_conditions: {
          conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
          outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
          else_outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
        },
      });
    },
  );

  test('projects a non-normal default through a Decider condition Signal slot', () => {
    const compilation =
      compile(`const channel = Param.signal('Channel', Signal('virtual', 'signal-A', 'rare'));
const input = new Network();
const output = new Network();
output += Decider({ condition: input[channel] > 0, outputs: [input[Signal('virtual', 'signal-B')]] });`);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    expect(native.parameters?.filter((candidate) => candidate.type === 'id')).toMatchObject([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(emitNativeBlueprintJson(native).blueprint.entities[0]?.control_behavior).toMatchObject({
      decider_conditions: {
        conditions: [{ first_signal: { name: 'parameter-0', quality: 'rare' } }],
      },
    });
  });

  test('uses bundled item prototypes for every default-free native Signal placeholder role', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const compilation = sourceApi.compileSourceProgram(
      {
        path: 'bundled-native-signal-placeholders.factorio.ts',
        text: `const channel = Param.signal('Shared channel');
const reserved = Signal('item', 'parameter-0');
const input = new Network();
const arithmeticOutput = new Network();
const selected = new Network();
const counted = new Network();
input += Constant({ sections: [{ filters: [
  { signal: reserved, value: 13 },
  { signal: channel, value: 5 }
] }] });
arithmeticOutput += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });
selected += Selector({ input, operation: 'select', index: channel });
counted += Selector({ input, operation: 'count', output: channel });`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);

    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;
    expect(native.parameters).toMatchObject([{ id: 'parameter-1', name: 'Shared channel' }]);
    expect(document.entities.map(({ name }) => name)).toEqual([
      'constant-combinator',
      'arithmetic-combinator',
      'selector-combinator',
      'selector-combinator',
    ]);
    expect(document.entities).toHaveLength(4);

    const constant = document.entities[0]!.control_behavior as {
      sections: { sections: { filters: { type?: string; name: string; count: number }[] }[] };
    };
    const arithmetic = document.entities[1]!.control_behavior as {
      arithmetic_conditions: { output_signal: { type?: string; name: string } };
    };
    const selectorIndex = document.entities[2]!.control_behavior as {
      index_signal: { type?: string; name: string };
    };
    const selectorCount = document.entities[3]!.control_behavior as {
      count_signal: { type?: string; name: string };
    };
    const authoredReserved = constant.sections.sections[0]!.filters[0]!;
    expect(authoredReserved).toMatchObject({ name: 'parameter-0', count: 13 });
    expect(authoredReserved.type ?? 'item').toBe('item');
    expect(prototypes.getItem('parameter-0')).toBeDefined();
    expect(prototypes.getVirtualSignal('parameter-0')).toBeUndefined();

    const placeholderFields: { type?: string; name: string }[] = [
      constant.sections.sections[0]!.filters[1]!,
      arithmetic.arithmetic_conditions.output_signal,
      selectorIndex.index_signal,
      selectorCount.count_signal,
    ];
    expect(placeholderFields).toHaveLength(4);
    const invalidVirtualPlaceholder = signal('virtual', 'parameter-1');
    expect(prototypes.getVirtualSignal(invalidVirtualPlaceholder.name)).toBeUndefined();
    expect(prototypes.getItem(invalidVirtualPlaceholder.name)).toBeDefined();
    for (const field of placeholderFields) {
      expect(field).toMatchObject({ name: 'parameter-1' });
      expect(field.type ?? 'item').toBe('item');
      expect(prototypes.getItem(field.name)).toBeDefined();
      expect(prototypes.getVirtualSignal(field.name)).toBeUndefined();
    }
  });

  test('shares one reserved placeholder across Constant, Arithmetic, and Selector Signal roles', () => {
    const compilation = compile(`const channel = Param.signal('Shared channel');
const authored = Signal('item', 'parameter-0');
const input = new Network();
const arithmeticOutput = new Network();
const selected = new Network();
const counted = new Network();
input += Constant({ sections: [{ filters: [
  { signal: authored, value: 1 },
  { signal: channel, value: 4 }
] }] });
arithmeticOutput += Arithmetic({ left: 1, operation: 'add', right: 2, output: channel });
selected += Selector({ input, operation: 'select', index: channel });
counted += Selector({ input, operation: 'count', output: channel });`);
    const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
    const document = emitNativeBlueprintJson(native).blueprint;

    expect(native.parameters).toMatchObject([{ id: 'parameter-1', name: 'Shared channel' }]);
    expect(document.entities[0]!.control_behavior).toMatchObject({
      sections: {
        sections: [
          {
            filters: [{ name: 'parameter-0' }, { name: 'parameter-1' }],
          },
        ],
      },
    });
    expect(document.entities[1]!.control_behavior).toMatchObject({
      arithmetic_conditions: { output_signal: { name: 'parameter-1' } },
    });
    expect(document.entities[2]!.control_behavior).toMatchObject({
      operation: 'select',
      index_signal: { name: 'parameter-1' },
    });
    expect(document.entities[3]!.control_behavior).toMatchObject({
      operation: 'count',
      count_signal: { name: 'parameter-1' },
    });
  });

  test.each([
    {
      family: 'arithmetic-combinator',
      tail: `const arithmetic = new Network();
arithmetic += Arithmetic({ left: 3, operation: 'add', right: 5, output: Signal('virtual', 'signal-arithmetic') });`,
    },
    {
      family: 'selector-combinator',
      tail: `const input = new Network();
const selected = new Network();
selected += Selector({ input, operation: 'select', index: 1 });`,
    },
    {
      family: 'decider-combinator',
      tail: `const input = new Network();
const decision = new Network();
decision += Decider({ condition: input[Signal('virtual', 'signal-input')] > 5, outputs: [input[Signal('virtual', 'signal-output')]] });`,
    },
  ])(
    'preserves independent $family setup alongside composed parameter contexts',
    ({ family, tail }) => {
      const compilation = compile(`const amount = Param.number('Amount');
const channel = Param.signal('Channel');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });
${tail}`);
      expect(compilation.requiredParameterIds).toEqual([1]);
      const native = sourceApi.exportSourceCompilationNativeBlueprint(compilation, options);
      const document = emitNativeBlueprintJson(native).blueprint;
      expect(document.parameters).toEqual([
        { type: 'number', number: '2', name: 'Amount' },
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(document.entities.map(({ name }) => name)).toEqual(['constant-combinator', family]);
    },
  );
});
