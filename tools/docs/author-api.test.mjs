import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { generateBlueprintJson } from '@comblang/compiler';
import { loadPrototypeDatabase } from '@comblang/prototypes';
import builtinDatabase from '../../packages/prototypes/generated/space-age-2.1.24.json';
import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from '../../packages/runtime/src/entity-provisioning.js';
import {
  compileSourceProgram,
  exportSourceCompilationNativeBlueprint,
} from '../../packages/runtime/src/source-compilation.js';
import { createSourceParameterBindingSession } from '@comblang/runtime/source-parameter-binding';
import { runSourceCompilationTests } from '../../packages/runtime/src/source-compilation-test-runner.js';
import {
  runExecutedDirectPlanTests,
  runResolvedDirectPlanTests,
} from '../../packages/runtime/src/test-runner.js';

const pages = ['functions', 'prototypes', 'entity', 'parameters'];
const pageUrl = (name) => new URL(`../../docs/api/${name}.md`, import.meta.url);
const read = (name) => readFileSync(pageUrl(name), 'utf8');
const blocks = (name) =>
  [...read(name).matchAll(/```ts\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
const bundled = loadPrototypeDatabase(builtinDatabase).then(({ prototypes }) => {
  const provisioned = new EntityProvisioningService().provision(
    prototypes,
    conservativeEntityProvisioningPolicy,
  );
  return {
    prototypes,
    trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
    entityPrototypeResolver: provisioned.entityPrototypeResolver,
  };
});
const result = (text, environment = {}) =>
  compileSourceProgram({ path: 'author-api.factorio.ts', text }, environment);
function compile(text, environment = {}, warnings = []) {
  const compilation = result(text, environment);
  expect(compilation.pipelineDiagnostics.map(({ code, severity }) => ({ code, severity }))).toEqual(
    warnings.map((code) => ({ code, severity: 'warning' })),
  );
  expect(compilation.resolvedCircuit).toBeDefined();
  expect(compilation.execution).toBeDefined();
  return compilation;
}
function run(compilation, body) {
  expect(
    runExecutedDirectPlanTests(
      compilation.execution,
      `test('documented result', ({ network, tick, expectSignal }) => { ${body} });`,
    ),
  ).toMatchObject({ passed: 1, failed: 0 });
}

describe('author API documentation', () => {
  test('runs the separate symbolic Constant source and its documented bound test file', async () => {
    const example = read('parameters').match(
      /#### Automatic numeric defaults with a required Signal[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    );
    if (example === null) throw new Error('Missing symbolic source/test documentation pair');
    const compilation = result(example[1], await bundled);
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([1]);
    expect(compilation.execution).toBeUndefined();
    expect(runSourceCompilationTests(compilation, example[2])).toMatchObject({
      passed: 1,
      failed: 0,
    });
    expect(createSourceParameterBindingSession(compilation).parameters[1]).not.toHaveProperty(
      'defaultValue',
    );
  });

  test('runs the complete weighted Signal example and its case binding', async () => {
    const section = read('parameters')
      .split('#### Weighted Signal values\n')[1]
      ?.split('\n#### ')[0];
    if (section === undefined) throw new Error('Missing weighted Signal documentation section');
    const examples = [...section.matchAll(/```javascript\r?\n([\s\S]*?)\r?\n```/g)].map(
      (match) => match[1],
    );
    if (examples.length !== 2) {
      throw new Error(`Expected the weighted source and case examples, found ${examples.length}`);
    }
    const compilation = result(examples[0], await bundled);
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    const scenario = runSourceCompilationTests(compilation, examples[1]);
    if (scenario.failed > 0) throw new Error(JSON.stringify(scenario.results[0]));
    expect(scenario).toMatchObject({
      passed: 1,
      failed: 0,
    });

    const session = createSourceParameterBindingSession(compilation);
    const bound = session.bind([
      { id: 0, value: { type: 'virtual', name: 'signal-B' } },
      { id: 1, value: 9 },
    ]);
    const json = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(json.entities).toHaveLength(7);
    const constantRows = json.entities
      .filter(({ name }) => name === 'constant-combinator')
      .flatMap(({ control_behavior }) =>
        control_behavior.sections.sections.flatMap(({ filters }) => filters),
      );
    expect(constantRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'virtual', name: 'signal-A', count: 9 }),
        expect.objectContaining({ type: 'virtual', name: 'signal-A', count: 19 }),
      ]),
    );
    expect(
      json.entities.find(({ name }) => name === 'decider-combinator')?.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        outputs: [{ signal: { type: 'virtual', name: 'signal-B' }, constant: 2 }],
        else_outputs: [{ signal: { type: 'virtual', name: 'signal-B' }, constant: 9 }],
      },
    });
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented weighted Signal slots',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toContainEqual(
      expect.objectContaining({ type: 'id', id: 'parameter-0', name: 'Channel' }),
    );
    expect(native.parameters).toContainEqual(
      expect.objectContaining({ type: 'number', number: '3', name: 'Count', variable: 'x' }),
    );
    expect(native.parameters).toContainEqual(
      expect.objectContaining({
        type: 'number',
        number: '7',
        formula: '((x * 2) + 1)',
        dependent: true,
      }),
    );
    expect(native.parameters.filter(({ type }) => type === 'id').map(({ id }) => id)).toEqual([
      'parameter-0',
    ]);
    expect(native.entities).toHaveLength(7);
  });

  test('runs separate symbolic Selector index and count source/test pairs', async () => {
    const section = read('parameters')
      .split('#### Default-free Selector Signal slots\n')[1]
      ?.split('\n#### Default-free Arithmetic output Signal slot')[0];
    if (section === undefined) throw new Error('Missing default-free Selector examples');
    const examples = [...section.matchAll(/```javascript\r?\n([\s\S]*?)\r?\n```/g)].map(
      (match) => match[1],
    );
    if (examples.length !== 4) {
      throw new Error(`Expected two separate Selector source/test pairs, found ${examples.length}`);
    }
    const labels = ['Index channel', 'Count channel'];
    for (const [index, label] of labels.entries()) {
      const compilation = result(examples[index * 2], await bundled);
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.requiredParameterIds).toEqual([0]);
      expect(compilation.plan).toBeUndefined();
      expect(compilation.execution).toBeUndefined();
      const scenario = runSourceCompilationTests(compilation, examples[index * 2 + 1]);
      expect(scenario).toMatchObject({
        passed: 1,
        failed: 0,
      });
      const native = exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Documented default-free Selector Signal',
        maxDeciderConditionRows: 1024,
      });
      expect(native.parameters).toMatchObject([{ id: 'parameter-0', name: label }]);
      expect(native.entities).toHaveLength(2);
      expect(createSourceParameterBindingSession(compilation).parameters[0]).not.toHaveProperty(
        'defaultValue',
      );
    }
  });

  test('runs and exports the documented recipe ingredient Selector index pair', async () => {
    const section = read('parameters')
      .split('## Recipe ingredient Signal in Selector select-index\n')[1]
      ?.split('\n## ')[0];
    if (section === undefined) throw new Error('Missing recipe ingredient Selector example');
    const examples = [...section.matchAll(/```javascript\r?\n([\s\S]*?)\r?\n```/g)].map(
      (match) => match[1],
    );
    if (examples.length !== 2) {
      throw new Error(`Expected a Selector source/test pair, found ${examples.length} examples`);
    }

    const compilation = result(examples[0], await bundled);
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    expect(compilation.plan).toBeUndefined();
    expect(compilation.execution).toBeUndefined();
    const scenario = runSourceCompilationTests(compilation, examples[1]);
    expect(scenario, scenario.results.map(({ message }) => message).join('\n')).toMatchObject({
      passed: 1,
      failed: 0,
    });

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented recipe ingredient Selector index',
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
      {
        type: 'id',
        id: 'parameter-2',
        'ingredient-of': 'parameter-0',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(native.entities).toHaveLength(2);
    expect(
      native.entities.find(({ native: entity }) => entity.name === 'selector-combinator')?.native
        .control_behavior,
    ).toMatchObject({ operation: 'select', index_signal: { name: 'parameter-2' } });
    expect(createSourceParameterBindingSession(compilation).parameters[0]).not.toHaveProperty(
      'defaultValue',
    );
  });

  test('runs and exports the documented default-free Arithmetic output example', async () => {
    const section = read('parameters')
      .split('#### Default-free Arithmetic output Signal slot\n')[1]
      ?.split('\nThis nominal Signal slot matrix')[0];
    if (section === undefined) throw new Error('Missing default-free Arithmetic output examples');
    const examples = [...section.matchAll(/```javascript\r?\n([\s\S]*?)\r?\n```/g)].map(
      (match) => match[1],
    );
    if (examples.length !== 2) {
      throw new Error(`Expected an Arithmetic source/test pair, found ${examples.length}`);
    }

    const compilation = result(examples[0], await bundled);
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.requiredParameterIds).toEqual([0]);
    expect(compilation.plan).toBeUndefined();
    expect(compilation.execution).toBeUndefined();
    const sourceTestRun = runSourceCompilationTests(compilation, examples[1]);
    expect(
      sourceTestRun,
      sourceTestRun.results.map(({ message }) => message).join('\n'),
    ).toMatchObject({
      passed: 1,
      failed: 0,
    });
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented default-free Arithmetic output',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toHaveLength(2);
    expect(native.parameters[0]).toMatchObject({ id: 'parameter-0', name: 'Result' });
    const arithmetic = native.entities.find(
      ({ native: entity }) => entity.name === 'arithmetic-combinator',
    );
    expect(arithmetic?.native.control_behavior.arithmetic_conditions.output_signal).toEqual({
      name: 'parameter-0',
    });
    expect(createSourceParameterBindingSession(compilation).parameters[0]).not.toHaveProperty(
      'defaultValue',
    );
  });

  test('runs the documented formula-only dependency through local binding and native projection', async () => {
    const source = read('parameters').match(
      /#### Formula-only dependency example[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing formula-only dependency example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');
    const counts = (circuit) =>
      generateBlueprintJson(
        circuit,
      ).blueprint.entities[0].control_behavior.sections.sections[0].filters.map(
        ({ count }) => count,
      );

    expect(counts(compilation.resolvedCircuit.ir)).toEqual([10]);
    expect(counts(session.bind([{ id: amount.id, value: 7 }]).resolvedCircuit.ir)).toEqual([14]);
    expect(counts(session.bind([]).resolvedCircuit.ir)).toEqual([10]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented formula-only dependency',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: 'abs((x * 2))', dependent: true },
    ]);
    expect(native.entities).toHaveLength(1);
  });

  test('runs the bounded typed formula example across Arithmetic and final fluent Decider capture', async () => {
    const source = read('parameters').match(
      /### Bounded typed native numeric formulas[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing bounded native formula example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');
    const bound = session.bind([{ id: amount.id, value: 9 }]);
    expect(generateBlueprintJson(bound.resolvedCircuit.ir).blueprint).not.toHaveProperty(
      'parameters',
    );
    const concrete = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(concrete.entities[1]).toMatchObject({
      control_behavior: {
        arithmetic_conditions: {
          first_signal: { name: 'signal-A' },
          second_constant: 105,
        },
      },
    });
    expect(concrete.entities[2]).toMatchObject({
      control_behavior: {
        decider_conditions: {
          conditions: [{ constant: 9 }, { constant: 18 }],
          outputs: [{ copy_count_from_input: true }, { constant: 2 }, { constant: 10 }],
          else_outputs: [{ constant: 27 }],
        },
      },
    });
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented typed formula',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '15', formula: '(x * 3)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      { type: 'number', number: '65', formula: '(((x * 2) + 3) * 5)', dependent: true },
    ]);
  });

  test('runs the documented registered Math formula example locally and through native projection', async () => {
    const source = read('parameters').match(
      /### Registered Math functions[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing registered Math function example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');
    const counts = (circuit) =>
      generateBlueprintJson(
        circuit,
      ).blueprint.entities[0].control_behavior.sections.sections[0].filters.map(
        ({ count }) => count,
      );
    expect(counts(compilation.resolvedCircuit.ir)).toEqual([8, 12, 3, -1, 16, 4]);
    expect(counts(session.bind([{ id: amount.id, value: 16 }]).resolvedCircuit.ir)).toEqual([
      16, 4, 4, -1, 16, 4,
    ]);

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented Math formulas',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '8', name: 'Amount', variable: 'x' },
      { type: 'number', number: '12', formula: 'abs((x - 20))', dependent: true },
      { type: 'number', number: '3', formula: 'log2(x)', dependent: true },
      { type: 'number', number: '-1', formula: 'sign((x - 20))', dependent: true },
      { type: 'number', number: '16', formula: 'max(x, 16)', dependent: true },
      { type: 'number', number: '4', formula: 'min(x, 4)', dependent: true },
    ]);
  });

  test('runs the documented bounded division default, override, failure, and native projection', async () => {
    const source = read('parameters').match(
      /### Bounded division example[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing bounded division example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented division formula',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '10', name: 'Amount', variable: 'x' },
      { type: 'number', number: '8', formula: '((x / 2) + 3)', dependent: true },
    ]);
    const defaults = generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint;
    const bound = session.bind([{ id: amount.id, value: 14 }]);
    const overridden = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(
      defaults.entities[0].control_behavior.sections.sections[0].filters.map(({ count }) => count),
    ).toEqual([10, 8]);
    expect(
      overridden.entities[0].control_behavior.sections.sections[0].filters.map(
        ({ count }) => count,
      ),
    ).toEqual([14, 10]);
    expect(() => session.bind([{ id: amount.id, value: 11 }])).toThrow(
      expect.objectContaining({ code: 'CP1000' }),
    );
  });

  test('runs the documented finite-literal default, override, failure, and native projection', async () => {
    const source = read('parameters').match(
      /#### Bounded finite-literal example[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing bounded finite-literal example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented finite-literal formulas',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '10', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '((x * 0.5) + 1)', dependent: true },
      {
        type: 'number',
        number: '11',
        formula: '((x + 2147483648) - 2147483647)',
        dependent: true,
      },
    ]);
    const counts = (circuit) =>
      circuit.entities[0].control_behavior.sections.sections[0].filters.map(({ count }) => count);
    const defaults = generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint;
    const bound = session.bind([{ id: amount.id, value: 14 }]);
    const overridden = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(counts(defaults)).toEqual([10, 6, 11]);
    expect(counts(overridden)).toEqual([14, 8, 15]);
    expect(overridden).not.toHaveProperty('parameters');
    expect(() => session.bind([{ id: amount.id, value: 11 }])).toThrow(
      expect.objectContaining({ code: 'CP1000' }),
    );
    const retry = session.bind([{ id: amount.id, value: 14 }]);
    expect(counts(generateBlueprintJson(retry.resolvedCircuit.ir).blueprint)).toEqual([14, 8, 15]);
  });

  test('runs the documented bounded power defaults, override, and native projection', async () => {
    const source = read('parameters').match(
      /#### Bounded power example[\s\S]*?```javascript\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing bounded power example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const amount = session.parameters[0];
    if (amount === undefined) throw new Error('Missing documented Amount parameter');

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented power formulas',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '3', name: 'Amount', variable: 'x' },
      { type: 'number', number: '10', formula: '(((x) ^ (2)) + 1)', dependent: true },
      { type: 'number', number: '8', formula: '((2) ^ (x))', dependent: true },
    ]);
    const counts = (circuit) =>
      circuit.entities[0].control_behavior.sections.sections[0].filters.map(({ count }) => count);
    const defaults = generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint;
    const bound = session.bind([{ id: amount.id, value: 4 }]);
    const overridden = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(counts(defaults)).toEqual([3, 10, 8]);
    expect(counts(overridden)).toEqual([4, 17, 16]);
  });

  test.each(pages)('provides the standalone %s reference contract', (name) => {
    expect(existsSync(pageUrl(name))).toBe(true);
    const page = read(name);
    expect(page).toContain('[Documentation](../README.md)');
    expect(page).toContain('## Signatures');
    expect(page).toContain('## Restrictions');
    expect(blocks(name).length).toBeGreaterThan(0);
  });

  test.each([
    [0, 2],
    [1, 1],
    [2, 1],
    [3, 2],
    [4, 1],
  ])('compiles literal parameter example %i with %i physical devices', async (index, count) => {
    expect(blocks('parameters')).toHaveLength(5);
    const text = blocks('parameters')[index];
    expect(text).not.toMatch(/\b(import|await)\s/);
    expect(compile(text, await bundled).resolvedCircuit.ir.producers).toHaveLength(count);
  });

  test('matches the parameter example defaults and pipeline timing', async () => {
    const compilation = compile(blocks('parameters')[0], await bundled);
    run(
      compilation,
      `const B = Signal('virtual', 'signal-B');
const output = network('output');
expectSignal(output, B).toBe(0);
tick(); expectSignal(output, B).toBe(5);
tick(); expectSignal(output, B).toBe(7);`,
    );
  });

  test('matches local expression defaults, bound timing and concrete JSON', async () => {
    const compilation = compile(blocks('parameters')[3], await bundled);
    expect(compilation.resolvedCircuit.ir.producers).toHaveLength(2);
    run(
      compilation,
      `const A = Signal('virtual', 'signal-A');
const output = network('output');
expectSignal(output, A).toBe(0);
tick(); expectSignal(output, A).toBe(12);
tick(); expectSignal(output, A).toBe(15);`,
    );
    const session = createSourceParameterBindingSession(compilation);
    expect(session.parameters).toMatchObject([
      { id: 0, kind: 'number', label: 'Amount', defaultValue: 5 },
    ]);
    const original = generateBlueprintJson(compilation.resolvedCircuit.ir);
    const bound = session.bind([{ id: 0, value: 9 }]);
    expect(
      runResolvedDirectPlanTests(
        bound.plan,
        bound.resolvedCircuit,
        `test('bound local expression', ({ network, tick, expectSignal }) => {
  const A = Signal('virtual', 'signal-A');
  const output = network('output');
  expectSignal(output, A).toBe(0);
  tick(); expectSignal(output, A).toBe(20);
  tick(); expectSignal(output, A).toBe(23);
});`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });
    const chosen = generateBlueprintJson(bound.resolvedCircuit.ir);
    expect(chosen.blueprint.entities).toHaveLength(2);
    expect(chosen.blueprint.wires).toEqual(original.blueprint.wires);
    expect(
      chosen.blueprint.entities.find(({ name }) => name === 'arithmetic-combinator')
        .control_behavior.arithmetic_conditions,
    ).toMatchObject({ second_constant: 20 });
    expect(generateBlueprintJson(session.bind([]).resolvedCircuit.ir)).toEqual(original);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented operator Arithmetic formula',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '12', formula: '((x + 1) * 2)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(2);
  });

  test('executes and binds the Constant example while rejecting its symbolic multiplier', async () => {
    const compilation = compile(blocks('parameters')[4], await bundled);
    run(
      compilation,
      `tick();
expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(12);
tick(); expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(12);`,
    );
    const session = createSourceParameterBindingSession(compilation);
    expect(session.parameters).toMatchObject([
      { id: 0, kind: 'number', label: 'Amount', defaultValue: 5 },
      { id: 1, kind: 'number', label: 'Factor', defaultValue: 2 },
      { id: 2, kind: 'number', label: 'Scale', defaultValue: 2 },
    ]);
    const original = generateBlueprintJson(compilation.resolvedCircuit.ir);
    const bound = session.bind([
      { id: 0, value: 9 },
      { id: 1, value: 3 },
      { id: 2, value: 3 },
    ]);
    expect(bound.resolvedCircuit.ir.entities).toHaveLength(1);
    expect(generateBlueprintJson(bound.resolvedCircuit.ir).blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: { sections: [{ multiplier: 1.5, filters: [{ count: 30 }] }] },
      },
    });
    expect(generateBlueprintJson(session.bind([]).resolvedCircuit.ir)).toEqual(original);
    try {
      exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Derived Constant parameters',
        maxDeciderConditionRows: 1024,
      });
      throw new Error('Expected symbolic multiplier rejection');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'CP1002',
        path: '$.constantTemplates[0].sections[0].multiplier',
      });
      expect(error.message).toContain('symbolic multipliers');
    }
  });

  test('binds the literal documented ID values and resets against original defaults', async () => {
    const compilation = compile(blocks('parameters')[0], await bundled);
    const session = createSourceParameterBindingSession(compilation);
    expect(session.parameters).toMatchObject([
      { id: 0, kind: 'number', label: 'Amount', defaultValue: 5 },
      { id: 1, kind: 'signal', label: 'Result', defaultValue: { name: 'signal-B' } },
    ]);
    const jsonBlocks = [...read('parameters').matchAll(/```json\r?\n([\s\S]*?)```/g)];
    expect(jsonBlocks).toHaveLength(1);
    const original = generateBlueprintJson(compilation.resolvedCircuit.ir);
    const bound = session.bind(JSON.parse(jsonBlocks[0][1]));
    expect(
      runResolvedDirectPlanTests(
        bound.plan,
        bound.resolvedCircuit,
        `test('chosen result', ({ network, tick, expectSignal }) => {
  const C = Signal('virtual', 'signal-C', 'rare');
  const output = network('output');
  expectSignal(output, C).toBe(0);
  tick(); expectSignal(output, C).toBe(11);
  tick(); expectSignal(output, C).toBe(13);
});`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });
    const chosen = generateBlueprintJson(bound.resolvedCircuit.ir);
    expect(chosen.blueprint.entities).toHaveLength(2);
    expect(chosen.blueprint).not.toHaveProperty('parameters');
    expect(chosen.blueprint.wires).toEqual(original.blueprint.wires);
    expect(
      chosen.blueprint.entities.find(({ name }) => name === 'arithmetic-combinator')
        .control_behavior.arithmetic_conditions,
    ).toMatchObject({
      second_constant: 11,
      output_signal: { type: 'virtual', name: 'signal-C', quality: 'rare' },
    });
    const reset = session.bind([]);
    expect(generateBlueprintJson(reset.resolvedCircuit.ir)).toEqual(original);
    expect(generateBlueprintJson(compilation.resolvedCircuit.ir)).toEqual(original);
  });

  test('exports the complete automatic formula dependency example without a dummy hardware use', async () => {
    const example = read('parameters')
      .split('Complete metadata example; requires trusted canonical Constant authority:\n')[1]
      ?.split('\nNative export recognizes')[0]
      ?.match(/```ts\r?\n([\s\S]*?)\r?\n```/);
    if (example === undefined || example === null) {
      throw new Error('Missing complete automatic formula dependency example');
    }
    const compilation = compile(example[1], await bundled);
    run(
      compilation,
      `tick(); expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(111);`,
    );
    const session = createSourceParameterBindingSession(compilation);
    const inputDefault = session.parameters[0]?.defaultValue;
    expect(typeof inputDefault).toBe('number');
    expect(inputDefault).not.toBe(111);
    const overridden = session.bind([{ id: 0, value: 9 }]);
    const filters = generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint.entities[0]
      .control_behavior.sections.sections[0].filters;
    expect(filters).toMatchObject([{ count: 111 }]);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented automatic formula dependency',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: String(inputDefault), name: 'Input', variable: 'x' },
      { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
    ]);
    expect(native.entities).toHaveLength(1);
  });

  test('binds and exports the documented typed expression over an automatic default', async () => {
    const section = read('parameters')
      .split('#### Typed expressions over automatic defaults\n')[1]
      ?.split('\n### Bounded typed native numeric formulas')[0];
    const source = section?.match(/```javascript\r?\n([\s\S]*?)\r?\n```/)?.[1];
    if (source === undefined) throw new Error('Missing automatic typed-expression example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    expect(session.parameters).toMatchObject([
      { id: 0, kind: 'number', label: 'Count', defaultValue: 2 },
    ]);
    const defaults = session.bind([]);
    const overridden = session.bind([{ id: 0, value: 9 }]);
    const reset = session.bind([]);
    const filters = (bound) =>
      generateBlueprintJson(bound.resolvedCircuit.ir).blueprint.entities[0].control_behavior
        .sections.sections[0].filters;
    expect(filters(defaults)).toMatchObject([
      { name: 'signal-B', count: 2 },
      { name: 'signal-A', count: 3 },
    ]);
    expect(filters(overridden)).toMatchObject([
      { name: 'signal-B', count: 9 },
      { name: 'signal-A', count: 10 },
    ]);
    expect(filters(reset)).toEqual(filters(defaults));
    expect(
      exportSourceCompilationNativeBlueprint(compilation, {
        label: 'Documented typed expression with automatic default',
        maxDeciderConditionRows: 1024,
      }).parameters,
    ).toEqual([
      { type: 'number', number: '2', name: 'Count', variable: 'count' },
      { type: 'number', number: '3', formula: '(count + 1)', dependent: true },
    ]);
  });

  test('exports the mixed-namespace Constant Signal example and keeps local overrides nominal', async () => {
    const compilation = compile(blocks('parameters')[1], await bundled);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented Constant Signal',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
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
        name: 'Coolant',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(native.entities[0].native.control_behavior.sections.sections[0].filters).toEqual([
      { index: 1, name: 'parameter-0', quality: 'normal', comparator: '=', count: 5 },
      {
        index: 2,
        name: 'signal-C',
        type: 'virtual',
        quality: 'normal',
        comparator: '=',
        count: 13,
      },
      { index: 3, name: 'parameter-1', quality: 'rare', comparator: '=', count: 7 },
      { index: 4, name: 'parameter-1', quality: 'legendary', comparator: '=', count: 8 },
      { index: 5, name: 'copper-plate', quality: 'normal', comparator: '=', count: 17 },
      { index: 6, name: 'parameter-2', quality: 'normal', comparator: '=', count: 11 },
      { index: 7, name: 'crude-oil', type: 'fluid', quality: 'normal', comparator: '=', count: 19 },
    ]);
    const session = createSourceParameterBindingSession(compilation);
    const bound = session.bind([{ id: 0, value: { type: 'virtual', name: 'signal-B' } }]);
    const boundBlueprint = generateBlueprintJson(bound.resolvedCircuit.ir).blueprint;
    expect(boundBlueprint).not.toHaveProperty('parameters');
    expect(
      boundBlueprint.entities[0].control_behavior.sections.sections[0].filters.map(
        ({ type, name, count }) => ({ type, name, count }),
      ),
    ).toEqual([
      { type: 'virtual', name: 'signal-B', count: 5 },
      { type: 'virtual', name: 'signal-C', count: 13 },
      { name: 'iron-plate', count: 7 },
      { name: 'iron-plate', count: 8 },
      { name: 'copper-plate', count: 17 },
      { type: 'fluid', name: 'water', count: 11 },
      { type: 'fluid', name: 'crude-oil', count: 19 },
    ]);
    expect(
      runResolvedDirectPlanTests(
        bound.plan,
        bound.resolvedCircuit,
        `test('nominal documented Signal', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-C')).toBe(13);
  expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(5);
});`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });
  });

  test('exports the executable mixed Constant and Arithmetic Signal example', async () => {
    const page = readFileSync(new URL('../../docs/api/parameters.md', import.meta.url), 'utf8');
    const source = page.match(
      /Mixed Constant\/Arithmetic example:\r?\n\r?\n```javascript\r?\n([\s\S]*?)```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing mixed native Signal example');
    const compilation = compile(source, await bundled);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented mixed Signal slots',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const arithmetic = native.entities.find(
      ({ native: entity }) => entity.name === 'arithmetic-combinator',
    );
    expect(arithmetic?.native.control_behavior.arithmetic_conditions.output_signal).toEqual({
      name: 'parameter-0',
    });
  });

  test('keeps documented local Decider binding nominal while native export replaces concrete matches', async () => {
    const source = read('parameters').match(
      /Mixed Constant\/Decider replacement example:\r?\n\r?\n```javascript\r?\n([\s\S]*?)```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing mixed Constant/Decider example');
    const compilation = compile(source, await bundled);
    const session = createSourceParameterBindingSession(compilation);
    const channel = session.parameters.find(({ label }) => label === 'Channel');
    if (channel === undefined) throw new Error('Missing documented Channel parameter');
    const local = generateBlueprintJson(
      session.bind([{ id: channel.id, value: { type: 'virtual', name: 'signal-B' } }])
        .resolvedCircuit.ir,
    ).blueprint;
    expect(local.entities[0].control_behavior.sections.sections[0].filters[0]).toMatchObject({
      name: 'signal-B',
    });
    expect(local.entities[1].control_behavior.decider_conditions).toMatchObject({
      conditions: [{ first_signal: { name: 'signal-A' } }],
      outputs: [{ signal: { name: 'signal-A' } }],
      else_outputs: [{ signal: { name: 'signal-A' } }],
    });

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented Constant and Decider Signal replacement',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const constant = native.entities.find(
      ({ native: entity }) => entity.name === 'constant-combinator',
    );
    const decider = native.entities.find(
      ({ native: entity }) => entity.name === 'decider-combinator',
    );
    expect(constant?.native.control_behavior.sections.sections[0].filters[0]).toMatchObject({
      name: 'parameter-0',
    });
    expect(decider?.native.control_behavior.decider_conditions).toMatchObject({
      conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
      outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
      else_outputs: [{ signal: { name: 'parameter-0' }, constant: 2 }],
    });
  });

  test('exports the executable Selector index/count Signal example', async () => {
    const page = readFileSync(new URL('../../docs/api/parameters.md', import.meta.url), 'utf8');
    const source = page.match(
      /Selector index\/count example:\r?\n\r?\n```javascript\r?\n([\s\S]*?)```/,
    )?.[1];
    if (source === undefined) throw new Error('Missing Selector index/count Signal example');
    const compilation = compile(source, await bundled);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Documented Selector Signal slots',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Index',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
      {
        type: 'id',
        id: 'parameter-1',
        name: 'Count output',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    const select = native.entities.find(
      ({ native: entity }) =>
        entity.name === 'selector-combinator' && entity.control_behavior.operation === 'select',
    );
    const count = native.entities.find(
      ({ native: entity }) =>
        entity.name === 'selector-combinator' && entity.control_behavior.operation === 'count',
    );
    expect(select?.native.control_behavior.index_signal).toEqual({ name: 'parameter-0' });
    expect(count?.native.control_behavior.count_signal).toEqual({ name: 'parameter-1' });
  });

  test.each(['amount % 1;', 'amount.defaultValue;'])(
    'does not give opaque source parameters unsupported ordinary-value APIs: %s',
    async (suffix) => {
      const compilation = result(`${blocks('parameters')[0]}\n${suffix}`, await bundled);
      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({ severity: 'error', span: expect.any(Object) }),
      ]);
      expect(compilation.resolvedCircuit).toBeUndefined();
    },
  );

  test('keeps a weighted Signal parameter out of ordinary Network operands', async () => {
    const compilation = result(
      `const channel = Param.signal('Channel');
const output = new Network();
output += 5 * channel;`,
      await bundled,
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({ severity: 'error', span: expect.any(Object) }),
    ]);
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test('keeps parameter-free Math ordinary and captures only the supported source Math calls', async () => {
    const environment = await bundled;
    const ordinary = result(
      `const amount = Math.abs(-5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: amount }] }] });`,
      environment,
    );
    expect(ordinary.pipelineDiagnostics).toEqual([]);
    if (ordinary.resolvedCircuit === undefined)
      throw new Error('Parameter-free Math call did not produce a circuit');
    expect(
      generateBlueprintJson(ordinary.resolvedCircuit.ir).blueprint.entities[0].control_behavior
        .sections.sections[0].filters[0].count,
    ).toBe(5);

    const supported = result(
      `const amount = Param.number('Amount', -5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: amount },
  { signal: Signal('virtual', 'signal-B'), value: Math.abs(amount) },
  { signal: Signal('virtual', 'signal-C'), value: Math.abs(amount + 1) },
] }] });`,
      environment,
    );
    expect(supported.pipelineDiagnostics).toEqual([]);
    if (supported.resolvedCircuit === undefined)
      throw new Error('Registered Math calls did not produce a concrete circuit');
    expect(
      generateBlueprintJson(
        supported.resolvedCircuit.ir,
      ).blueprint.entities[0].control_behavior.sections.sections[0].filters.map(
        ({ count }) => count,
      ),
    ).toEqual([-5, 5, 4]);
    expect(
      exportSourceCompilationNativeBlueprint(supported, {
        label: 'Registered Math example',
        maxDeciderConditionRows: 1024,
      }).parameters,
    ).toEqual([
      { type: 'number', number: '-5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '5', formula: 'abs(x)', dependent: true },
      { type: 'number', number: '4', formula: 'abs((x + 1))', dependent: true },
    ]);

    for (const expression of ['Math.floor(amount)', 'Math.abs.bind(Math)(amount)']) {
      const unsupported = result(
        `const amount = Param.number('Amount', -5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: Signal('virtual', 'signal-A'), value: ${expression} }] }] });`,
        environment,
      );
      expect(unsupported.pipelineDiagnostics).toEqual([
        expect.objectContaining({ severity: 'error', span: expect.any(Object) }),
      ]);
      expect(unsupported.resolvedCircuit).toBeUndefined();
    }
  });

  test.each([
    [0, 2],
    [1, 0],
    [2, 2],
    [3, 1],
    [4, 0],
    [5, 2],
  ])('compiles literal function example %i with %i physical producers', (index, count) => {
    expect(blocks('functions')).toHaveLength(6);
    const source = blocks('functions')[index];
    expect(source).not.toMatch(/\b(import|await)\s/);
    expect(
      compile(source, {}, index === 0 || index === 4 ? ['CL2002'] : []).resolvedCircuit.ir
        .producers,
    ).toHaveLength(count);
  });
  test.each([
    [0, 10],
    [2, 6],
    [5, 10],
  ])('pins function example %i timing', (index, value) => {
    run(
      compile(blocks('functions')[index], {}, index === 0 ? ['CL2002'] : []),
      `const A = Signal('virtual', 'signal-A'); tick(1); expectSignal(network('output'), A).toBe(0); tick(1); expectSignal(network('output'), A).toBe(${value});`,
    );
  });
  test.each([1, 4])('keeps reference identity in alias example %i', (index) => {
    const compilation = compile(blocks('functions')[index], {}, index === 4 ? ['CL2002'] : []);
    expect(compilation.plan.networks).toHaveLength(1);
    expect(compilation.plan.networkTransfers).toEqual([]);
    expect(compilation.execution.network('input').id).toBe(
      compilation.execution.network('output').id,
    );
  });
  test('preserves the untyped physical return and its placement', () => {
    const compilation = compile(blocks('functions')[0], {}, ['CL2002']);
    expect(compilation.plan.producers.find(({ kind }) => kind === 'arithmetic').placement).toEqual({
      x: 4,
      y: 2,
    });
    expect(
      generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint.entities.filter(
        ({ name }) => name === 'arithmetic-combinator',
      ),
    ).toHaveLength(1);
  });
  test('preserves any and explicitly physical returns but narrows a typed Network return', () => {
    const source = blocks('functions')[0];
    const any = compile(source.replace('input, factor)', 'input: any, factor)'), {}, ['CL2002']);
    expect(any.resolvedCircuit.ir.producers).toHaveLength(2);
    const physicalSource = source
      .replace(/if \(Scale\(4, 2\).*\r?\n/, '')
      .replace('Scale(input, factor)', 'Scale(input, factor): ArithmeticCombinator');
    expect(compile(physicalSource, {}, ['CL2002']).resolvedCircuit.ir.producers).toHaveLength(2);
    const narrowed = result(physicalSource.replace(': ArithmeticCombinator', ': Network'));
    expect(narrowed.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'EX1001',
        severity: 'error',
        message: expect.stringContaining('combinator'),
      }),
    ]);
    expect(narrowed.resolvedCircuit).toBeUndefined();
  });
  test('uses Ref for owner attachment while the returned alias remains readonly', () => {
    const compilation = compile(`${blocks('functions')[1]}
function Attach(destination: Ref<Network>): void { destination += CC(); }
Attach(input);`);
    expect(compilation.resolvedCircuit.ir.producers).toHaveLength(1);
    expect(compilation.execution.network('output').id).toBe(
      compilation.execution.network('input').id,
    );
  });
  test('returns the moved owner, invalidates old aliases and adds no hardware or delay', () => {
    const source = blocks('functions')[3];
    const compilation = compile(source);
    run(
      compilation,
      `const A = Signal('virtual', 'signal-A'); tick(1); expectSignal(network('advanced'), A).toBe(5);`,
    );
    expect(compilation.execution.debug.root.network('oldAlias')).toMatchObject({
      moved: true,
      planName: 'input',
    });
    expect(result(`${source}\nconst stale = oldAlias + 0;`).pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'RT2012' }),
    ]);
  });
  test.each([
    [1, 'output += CC();', 'CL1038'],
    [1, 'input.take(output);', 'CL1039'],
    [
      2,
      'const values = [output]; function Write(value: Ref<Network>): void {} Write(values[0]);',
      'RT2015',
    ],
    [5, 'Double({});', 'RT2015'],
  ])('keeps capability failures in function example %i: %s', (index, suffix, code) => {
    expect(result(`${blocks('functions')[index]}\n${suffix}`).pipelineDiagnostics).toEqual([
      expect.objectContaining({ code, severity: 'error' }),
    ]);
  });
  test.each([
    ['Readonly<Network>', 'Network'],
    ['Ref<Network>', 'Readonly<Network>'],
  ])('does not grant %s -> %s borrow escapes', (parameter, output) => {
    const source = blocks('functions')[1]
      .replace('input: Readonly<Network>', `input: ${parameter}`)
      .replace('): Readonly<Network>', `): ${output}`);
    expect(result(source).pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'CL1040' }),
    ]);
  });

  test('compiles the literal prototype stack example against one bundled provider', async () => {
    expect(blocks('prototypes')).toHaveLength(1);
    const environment = await bundled;
    const compilation = compile(blocks('prototypes')[0], environment);
    expect(compilation.resolvedCircuit.ir.producers).toHaveLength(1);
    expect(environment.prototypes.stackSize('iron-plate')).toBe(100);
    run(
      compilation,
      `const PLATE = Signal('item', 'iron-plate'); tick(1); expectSignal(network('output'), PLATE).toBe(100);`,
    );
  });
  test('reports EX1004 when a literal prototype program has no provider', () => {
    expect(result(blocks('prototypes')[0]).pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'EX1004' }),
    ]);
  });
  test('uses singular name tables, immutable records, canonical collections and actual query limits', async () => {
    const { prototypes: provider } = await bundled;
    const plate = provider.item['iron-plate'];
    expect(provider.getItem('item:iron-plate')).toBe(plate);
    expect(provider.item['item:iron-plate']).toBeUndefined();
    expect(provider.getItem('not-an-item')).toBeUndefined();
    expect(provider.collections.all['item:iron-plate']).toBe(plate);
    for (const value of [provider, provider.item, plate]) expect(Object.isFrozen(value)).toBe(true);
    expect(provider.recipesProducing('item:iron-gear-wheel')).toEqual(
      provider.collections.recipesByProduct['item:iron-gear-wheel'],
    );
    expect(provider.recipesProducing('item:not-a-product')).toEqual([]);
    expect(provider.isBasicCraftingCompatible('assembling-machine-3', 'iron-gear-wheel')).toBe(
      true,
    );
    expect(() => provider.stackSize('not-an-item')).toThrow('Unknown item prototype');
    expect(() => provider.isBasicCraftingCompatible('lab', 'iron-gear-wheel')).toThrow(
      'crafting data',
    );
    const lab = provider.entity.lab;
    if (lab.circuit === undefined)
      expect(() => provider.entityCircuitCapabilities('lab')).toThrow('entityCircuitCapabilities');
    else expect(provider.entityCircuitCapabilities('entity:lab')).toBe(lab.circuit);
  });

  test.each([
    [0, 1],
    [1, 1],
    [2, 2],
    [3, 1],
  ])(
    'compiles literal Entity example %i without pretending it is a simulator device',
    async (index, entityCount) => {
      expect(blocks('entity')).toHaveLength(7);
      const compilation = compile(blocks('entity')[index], await bundled);
      expect(compilation.plan.entities).toHaveLength(entityCount);
      expect(compilation.plan.producers).toEqual([]);
      expect(compilation.resolvedCircuit.ir.producers).toEqual([]);
      if (index === 2) expect(compilation.plan.copperWires).toHaveLength(2);
    },
  );
  test('exports checked Lab SignalID, placement and raw explicit false', async () => {
    const environment = await bundled;
    const checked = compile(blocks('entity')[0], environment);
    const entity = generateBlueprintJson(checked.resolvedCircuit.ir).blueprint.entities[0];
    expect(entity).toMatchObject({
      name: 'lab',
      position: { x: 10, y: -2 },
      direction: 8,
      control_behavior: {
        read_contents: true,
        technology_level_signal: { type: 'virtual', name: 'signal-A' },
      },
    });
    expect(checked.plan.entities[0].connectorBindings).toEqual([]);
    const labProfile = environment.trustedEntityReplayContext.profiles.find(
      ({ ref }) => ref.prototypeKey === 'entity:lab',
    );
    expect(labProfile).toMatchObject({
      connectorStructure: 'complete',
      connectors: [
        {
          key: 'circuit',
          direction: 'bidirectional',
        },
      ],
      sharedCallConnector: 'circuit',
      features: [],
      defaultReadProjection: null,
    });
    expect(
      labProfile.connectors[0].lanes.map(({ color, nativeEndpoint }) => ({
        color,
        nativeWireConnectorId: nativeEndpoint.nativeWireConnectorId,
      })),
    ).toEqual([
      { color: 'green', nativeWireConnectorId: 2 },
      { color: 'red', nativeWireConnectorId: 1 },
    ]);
    expect(labProfile).not.toHaveProperty('callProjection');
    const raw = compile(blocks('entity')[1], environment);
    expect(generateBlueprintJson(raw.resolvedCircuit.ir).blueprint.entities[0]).toMatchObject({
      name: 'lab',
      position: { x: 2, y: 3 },
      control_behavior: { read_contents: false },
    });
  });
  test('requires exact provider record identity, not a same-shape copied prototype', async () => {
    const compilation = result(
      blocks('entity')[0].replace('Entity(prototype,', 'Entity({ ...prototype },'),
      await bundled,
    );
    expect(compilation.pipelineDiagnostics).toEqual([expect.objectContaining({ code: 'RT2027' })]);
    expect(compilation.resolvedCircuit).toBeUndefined();
  });
  test.each([
    [0, 'const read = lab + 0;', 'RT2032'],
    [1, "Entity('lab', { raw: { name: 'another-entity' } });", 'RT2027'],
    [1, "Entity('lab', { control_behavior: { read_contents: 'yes' } });", 'RT2027'],
  ])(
    'does not infer read or configuration capabilities for Entity example %i: %s',
    async (index, suffix, code) => {
      const compilation = result(`${blocks('entity')[index]}\n${suffix}`, await bundled);
      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({ code, severity: 'error' }),
      ]);
      expect(compilation.resolvedCircuit).toBeUndefined();
    },
  );
  test('compiles the provider shared-call Entity example through final physical projection', async () => {
    const source = blocks('entity')[3];
    const compilation = compile(source, await bundled);
    expect(compilation.plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { connector: 'circuit', network: 'a', direction: 'input' },
      { connector: 'circuit', network: 'b', direction: 'input' },
      { connector: 'circuit', network: 'a', direction: 'output' },
      { connector: 'circuit', network: 'b', direction: 'output' },
    ]);
    expect(compilation.resolvedCircuit.ir.entities).toHaveLength(1);
    expect(compilation.resolvedCircuit.ir.entities[0]?.prototypeName).toBe('assembling-machine-3');
    expect(compilation.resolvedCircuit.ir.entities[0]?.connectorBindings).toHaveLength(4);
    expect(
      new Set(
        compilation.resolvedCircuit.ir.entities[0]?.connectorBindings.map(({ network }) => network),
      ).size,
    ).toBe(2);
    expect(
      compilation.resolvedCircuit.ir.entities[0]?.connectorBindings
        .map(({ direction }) => direction)
        .sort(),
    ).toEqual(['input', 'input', 'output', 'output']);
    expect(
      new Set(
        compilation.resolvedCircuit.ir.entities[0]?.connectorBindings.map(
          ({ endpoint }) => endpoint.color,
        ),
      ),
    ).toEqual(new Set(['red', 'green']));
    expect(generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint.entities).toHaveLength(
      1,
    );
    expect(generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint.wires).toEqual([]);
  });
  test('validates local links, anchors and index navigation without another docs framework', () => {
    for (const name of pages) {
      expect(readFileSync(new URL('../../docs/README.md', import.meta.url), 'utf8')).toContain(
        `api/${name}.md`,
      );
      for (const [, href] of read(name).matchAll(/\]\(([^)]+)\)/g)) {
        const [path, anchor] = href.split('#');
        const target = new URL(path, pageUrl(name));
        expect(existsSync(fileURLToPath(target)), href).toBe(true);
        if (!anchor) continue;
        const headings = [...readFileSync(target, 'utf8').matchAll(/^#{1,6} (.+)$/gm)].map(
          ([, title]) =>
            title
              .trim()
              .toLowerCase()
              .replace(/[^\p{L}\p{N}_\- ]/gu, '')
              .replace(/ /g, '-'),
        );
        expect(headings, href).toContain(anchor);
      }
    }
  });
});
