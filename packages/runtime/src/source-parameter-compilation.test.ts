import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

import {
  createTrustedEntityReplayContext,
  generateBlueprintJson,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import { signal, SparseBus, type SignalId } from '@comblang/factorio';
import type { EntityProfile } from '@comblang/compiler/entity';
import type { EntityPrototype } from '@comblang/prototypes';
import { parseFile, reservedDslValueNames, validateDslSemantics } from '@comblang/language';

import {
  bindSourceCompilationCircuit,
  bindSourceCompilationParameters,
  compileSourceProgram,
  exportSourceCompilationNativeBlueprint,
  listSourceCompilationParameters,
  sourceCompilationArtifact,
} from './source-compilation.js';
import { createSourceParameterBindingSession } from './source-parameter-binding.js';
import type { LocalSourceCompilation } from './source-compilation.js';
import type { EntityPrototypeResolver } from './entity-registry.js';
import { transformElaborationModule } from '@comblang/compiler';
import { executeElaborationProgram } from './elaboration-program.js';
import { executeElaborationProgramWithParameters } from './elaboration-program.js';
import { bindCapturedSourceConfigurationTemplates } from './executed-blueprint-configuration-binding.js';
import { bindCapturedSourceConfigurationTemplatesWithRelations } from './executed-blueprint-configuration-binding.js';
import { canonicalDirectPlan, canonicalResolvedCircuit } from './canonical-circuit.js';
import { executeResolvedDirectPlan, tryElaborateDirectPlan } from './direct-plan.js';
import { materializeCapturedPlan } from './source-configuration-materialization.js';
import { bindExecutedPlanConfigurationSet } from './executed-blueprint-configuration-binding.js';
import { createExecutedProducerCaptureReference } from './executed-blueprint-configuration-binding.js';
import { createBlueprintConfigurationSet } from '../../compiler/src/blueprint-configuration-set.js';
import { createSelectorConfigurationTemplate } from '../../compiler/src/selector-configuration-template.js';
import { createBlueprintParameterSession } from '../../compiler/src/blueprint-parameters.js';
import {
  canonicalBlueprintParameterHandle,
  findBlueprintParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';

function parameterHost() {
  const families = [
    'arithmetic-combinator',
    'constant-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles = families.map((family, index) => ({
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${family}` as EntityProfile['ref']['prototypeKey'],
      profileId: `profile:source-parameter-${index}` as EntityProfile['ref']['profileId'],
    },
    prototypeType: family,
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profiles[0]!.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'source-parameter-test-evidence',
    policyIdentity: 'source-parameter-test-policy',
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

const source = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5);
const channel = Param.signal('Channel', Signal('virtual', 'signal-C'));
const input = new Network();
const output = new Network();
const arithmetic = Arithmetic({ left: input[A], operation: 'add', right: amount, output: B });
const constant = Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });
const decider = Decider({ condition: input[A] > amount, outputs: [input[A]] });
output += arithmetic;
output += constant;
output += decider;`;

function expectConcreteDataTree(value: unknown, active = new WeakSet<object>()): void {
  if (typeof value === 'string') {
    expect(value).not.toMatch(
      /Amount|Channel|BlueprintParameter|configurationTemplate|numericExpression/i,
    );
    return;
  }
  if (value === null || typeof value !== 'object') {
    expect(typeof value).not.toBe('symbol');
    expect(typeof value).not.toBe('function');
    return;
  }
  expect(active.has(value)).toBe(false);
  if (active.has(value)) return;
  active.add(value);
  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value);
    expect(prototype === Object.prototype || prototype === null).toBe(true);
  }
  for (const key of Reflect.ownKeys(value)) {
    expect(typeof key).toBe('string');
    if (typeof key !== 'string') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    expect(descriptor).toBeDefined();
    if (descriptor === undefined) continue;
    expect(Object.hasOwn(descriptor, 'value')).toBe(true);
    if (Array.isArray(value) && key === 'length') continue;
    expect(descriptor.enumerable).toBe(true);
    expect(key).not.toMatch(
      /Amount|Channel|BlueprintParameter|configurationTemplate|numericExpression/i,
    );
    expectConcreteDataTree(descriptor.value, active);
  }
  active.delete(value);
}

describe('ordinary source parameter declarations', () => {
  test.each([
    ['placement update', 'out += (a[p] + 1).at(1, 2);'],
    ['Network transfer', 'const c = a[p] + 1; b.take(a); out += c;'],
  ])('binds pending symbolic Arithmetic after %s lifecycle updates', (label, body) => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: `pending-symbolic-arithmetic-${label.replaceAll(' ', '-')}.factorio.ts`,
        text: `const p = Param.signal('P');
const a = new Network(), b = new Network(), out = new Network();
${body}`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const parameter = listSourceCompilationParameters(compilation)[0]!;
    const firstSignal = signal('virtual', 'signal-P');
    const first = bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: firstSignal },
    ]);
    const secondSignal = signal('virtual', 'signal-Q');
    const second = bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: secondSignal },
    ]);
    const arithmetic = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
      bound.plan.producers.find(({ kind }) => kind === 'arithmetic');

    for (const [bound, selected] of [
      [first, firstSignal],
      [second, secondSignal],
    ] as const) {
      expect(arithmetic(bound)).toMatchObject({
        kind: 'arithmetic',
        left: { kind: 'signal', signal: selected },
        operation: 'add',
        right: { kind: 'constant', value: 1 },
      });
    }
    if (label === 'placement update') {
      expect(first.resolvedCircuit.ir.entities).toMatchObject([{ placement: { x: 1, y: 2 } }]);
      expect(
        generateBlueprintJson(first.resolvedCircuit.ir).blueprint.entities[0]?.position,
      ).toEqual({ x: 1, y: 2 });
    } else {
      expect(first.plan.networkTransfers).toContainEqual(
        expect.objectContaining({ destination: 'b', source: 'a' }),
      );
      expect(first.resolvedCircuit.ir.networks.map(({ name }) => name)).not.toContain('a');
    }
    expect(sourceExecutions).toBe(1);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('rejects a selected read after its source Network is transferred', () => {
    const text = `const p = Param.signal('P');
const a = new Network(), b = new Network(), out = new Network();
b.take(a);
out += a[p] + 1;`;
    const compilation = compileSourceProgram(
      { path: 'pending-symbolic-arithmetic-moved-read.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toHaveLength(1);
    const diagnostic = compilation.pipelineDiagnostics[0]!;
    expect(diagnostic).toMatchObject({ code: 'RT2012', severity: 'error' });
    expect(text.slice(diagnostic.span!.start, diagnostic.span!.end)).toContain('a[p]');
    expect(
      diagnostic.related?.some(({ span }) =>
        text.slice(span.start, span.end).includes('b.take(a)'),
      ),
    ).toBe(true);
  });

  test('binds two symbolic input Signal handles in opposite Arithmetic slots', () => {
    const compilation = compileSourceProgram(
      {
        path: 'two-symbolic-arithmetic-operands.factorio.ts',
        text: `const left = Param.signal('Left');
const right = Param.signal('Right');
const a = new Network(), b = new Network(), out = new Network();
out += a[left] - b[right];`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const [left, right] = listSourceCompilationParameters(compilation);
    const leftSignal = signal('virtual', 'signal-left');
    const rightSignal = signal('virtual', 'signal-right');
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: left!.parameter, value: leftSignal },
      { parameter: right!.parameter, value: rightSignal },
    ]);

    expect(bound.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
      left: { kind: 'signal', signal: leftSignal },
      operation: 'subtract',
      right: { kind: 'signal', signal: rightSignal },
    });
  });

  test('captures source Signal parameters in both concrete Decider condition slots', () => {
    const text = `const channel = Param.signal('Channel');
const input = new Network(), other = new Network(), output = new Network();
output += when(input[channel] > 0).then(1 * Signal('virtual', 'signal-C'));
output += IF(input[Signal('virtual', 'signal-B')] < other[channel], 1 * Signal('virtual', 'signal-A'));
output += when(input[channel] < Each(other)).then(1 * Signal('virtual', 'signal-D'));`;
    const compilation = compileSourceProgram(
      { path: 'decider-condition-signal-parameters.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declaration = listSourceCompilationParameters(compilation)[0]!;
    const selected = signal('virtual', 'signal-selected');
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: selected },
    ]);
    const conditions = bound.plan.producers.flatMap((producer) =>
      producer.kind === 'decider' ? [producer.condition] : [],
    );

    expect(conditions).toHaveLength(3);
    expect(conditions[0]).toMatchObject({
      kind: 'compare-signal',
      signal: selected,
      comparator: '>',
      constant: 0,
    });
    expect(conditions[1]).toMatchObject({
      kind: 'compare-inputs',
      left: { kind: 'signal', signal: signal('virtual', 'signal-B') },
      comparator: '<',
      right: { kind: 'signal', signal: selected },
    });
    expect(conditions[2]).toMatchObject({
      kind: 'compare-inputs',
      left: { kind: 'signal', signal: selected },
      comparator: '<',
      right: { kind: 'wildcard', wildcard: 'each' },
    });
  });

  test('binds weighted Signal parameters in CC like equivalent exact Constant filter rows', () => {
    const compilation = compileSourceProgram(
      {
        path: 'weighted-signal-parameter-constant-red.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const count = Param.number('Count', 5);
const output = new Network();
output += CC(3 * channel);
output += CC(count * channel);
output += CC(channel * count);
output += Constant({ sections: [{ filters: [{ signal: channel, value: count }] }] });`,
      },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const signalParameter = listSourceCompilationParameters(compilation).find(
      ({ kind }) => kind === 'signal',
    )!.parameter;
    const countParameter = listSourceCompilationParameters(compilation).find(
      ({ kind }) => kind === 'number',
    )!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: signalParameter, value: signal('virtual', 'signal-B') },
      { parameter: countParameter, value: 9 },
    ]);

    expect(bound.plan.producers).toHaveLength(4);
    expect(bound.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    expect(bound.plan.producers).toMatchObject([
      {
        kind: 'constant',
        configuration: {
          sections: [{ filters: [{ signal: signal('virtual', 'signal-B'), value: 3 }] }],
        },
      },
      {
        kind: 'constant',
        configuration: {
          sections: [{ filters: [{ signal: signal('virtual', 'signal-B'), value: 9 }] }],
        },
      },
      {
        kind: 'constant',
        configuration: {
          sections: [{ filters: [{ signal: signal('virtual', 'signal-B'), value: 9 }] }],
        },
      },
      {
        kind: 'constant',
        configuration: {
          sections: [{ filters: [{ signal: signal('virtual', 'signal-B'), value: 9 }] }],
        },
      },
    ]);
  });

  test('preserves concrete weighted count parity across CC, Sections and exact Constant filters', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'weighted-concrete-signal-count.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A', 'uncommon');
const count = Param.number('Count', 5);
const formula = count * 2 + 1;
const output = new Network();
output += CC(count * A);
output += CC(A * count);
output += CC(Section(formula * A));
output += Constant({ sections: [{ filters: [{ signal: A, value: count }] }] });
output += Constant({ sections: [{ filters: [{ signal: A, value: formula }] }] });`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const artifact = sourceCompilationArtifact(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter, value: 9 }]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    const row = (bound: typeof defaults, index: number) =>
      (() => {
        const producer = bound.plan.producers[index];
        return producer?.kind === 'constant' ? producer.configuration?.sections[0] : undefined;
      })();
    const simulate = (bound: typeof defaults) => {
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      return replay.circuit
        .createSimulation([])
        .step()
        .read(replay.network('output').id)
        .get(signal('virtual', 'signal-A', 'uncommon'));
    };

    expect(defaults.plan.producers).toHaveLength(5);
    expect(defaults.plan.producers.every(({ kind }) => kind === 'constant')).toBe(true);
    expect(defaults.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    expect(row(defaults, 0)).toMatchObject({
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 5 }],
    });
    expect(row(defaults, 1)).toEqual(row(defaults, 0));
    expect(row(defaults, 2)).toMatchObject({
      active: true,
      multiplier: 1,
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 11 }],
    });
    expect(row(defaults, 3)).toEqual(row(defaults, 0));
    expect(row(defaults, 4)).toMatchObject({
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 11 }],
    });
    expect(row(overridden, 0)).toMatchObject({
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 9 }],
    });
    expect(row(overridden, 1)).toEqual(row(overridden, 0));
    expect(row(overridden, 2)).toMatchObject({
      multiplier: 1,
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 19 }],
    });
    expect(row(overridden, 3)).toEqual(row(overridden, 0));
    expect(row(overridden, 4)).toMatchObject({
      filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 19 }],
    });
    expect(simulate(defaults)).toBe(37);
    expect(simulate(overridden)).toBe(65);
    expect(reset.plan).toEqual(defaults.plan);
    expect(simulate(reset)).toBe(simulate(defaults));
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(sourceExecutions).toBe(1);
  });

  test.each([
    ['zero', 0, 0],
    ['negative', -3, -3],
    ['int32 wrap', 2147483648, -2147483648],
  ])(
    'matches exact Constant count policy for concrete weighted Signals: %s',
    (_case, value, expected) => {
      const compilation = compileSourceProgram(
        {
          path: 'weighted-concrete-signal-count-policy.factorio.ts',
          text: `const A = Signal('virtual', 'signal-A', 'uncommon');
const count = Param.number('Count', 5);
const output = new Network();
output += CC(count * A, A * count);
output += Constant({ sections: [{ filters: [{ signal: A, value: count }] }] });`,
        },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
      const bound = bindSourceCompilationCircuit(compilation, [{ parameter, value }]);

      expect(bound.plan.producers[0]).toMatchObject({
        kind: 'constant',
        configuration: {
          sections: [
            {
              filters: [
                { signal: signal('virtual', 'signal-A', 'uncommon'), value: expected },
                { signal: signal('virtual', 'signal-A', 'uncommon'), value: expected },
              ],
            },
          ],
        },
      });
      expect(bound.plan.producers[1]).toMatchObject({
        kind: 'constant',
        configuration: {
          sections: [
            {
              filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: expected }],
            },
          ],
        },
      });
    },
  );

  test.each(['EACH', 'ANYTHING', 'EVERYTHING'])(
    'continues to reject wildcard weighted Constant values for %s',
    (wildcard) => {
      const compilation = compileSourceProgram(
        {
          path: 'weighted-wildcard-constant.factorio.ts',
          text: `const count = Param.number('Count', 5);
const output = new Network();
output += CC(count * ${wildcard});`,
        },
        parameterHost(),
      );

      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({ severity: 'error' }),
      ]);
      expect(compilation.resolvedCircuit).toBeUndefined();
    },
  );

  test('binds concrete and parameter Signal rows in mixed and scaled Sections', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'weighted-concrete-signal-mixed-sections.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A', 'uncommon');
const channel = Param.signal('Channel', Signal('virtual', 'signal-C'));
const count = Param.number('Count', 5);
const formula = count * 2 + 1;
const weighted = count * A;
const mixed = new Network();
const scaled = new Network();
const input = new Network();
mixed += CC(weighted, 3 * channel);
mixed += when(input[A] > 0).then(weighted);
scaled += CC(2 * Section({ active: false, group: 'inactive' }, formula * A));`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    const channel = parameters.find(({ label }) => label === 'Channel')!.parameter;
    const count = parameters.find(({ label }) => label === 'Count')!.parameter;
    const artifact = sourceCompilationArtifact(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: channel, value: signal('virtual', 'signal-B') },
      { parameter: count, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);

    expect(defaults.plan.producers).toHaveLength(3);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            filters: [
              { signal: signal('virtual', 'signal-A', 'uncommon'), value: 5 },
              { signal: signal('virtual', 'signal-C'), value: 3 },
            ],
          },
        ],
      },
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            filters: [
              { signal: signal('virtual', 'signal-A', 'uncommon'), value: 9 },
              { signal: signal('virtual', 'signal-B'), value: 3 },
            ],
          },
        ],
      },
    });
    expect(defaults.plan.producers[1]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'signal-constant', signal: signal('virtual', 'signal-A', 'uncommon'), value: 5 },
      ],
    });
    expect(overridden.plan.producers[1]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'signal-constant', signal: signal('virtual', 'signal-A', 'uncommon'), value: 9 },
      ],
    });
    expect(overridden.plan.producers[2]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            active: false,
            group: 'inactive',
            multiplier: 2,
            filters: [{ signal: signal('virtual', 'signal-A', 'uncommon'), value: 19 }],
          },
        ],
      },
    });
    expect(overridden.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(sourceExecutions).toBe(1);
  });

  test('binds weighted Signal parameters in both Decider constant branches without Arithmetic', () => {
    const compilation = compileSourceProgram(
      {
        path: 'weighted-signal-parameter-decider-red.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const count = Param.number('Count', 5);
const input = new Network(), output = new Network();
input += CC(7 * A);
output += when(input[A] > 0).then(3 * channel).else(count * channel);`,
      },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const signalParameter = listSourceCompilationParameters(compilation).find(
      ({ kind }) => kind === 'signal',
    )!.parameter;
    const countParameter = listSourceCompilationParameters(compilation).find(
      ({ kind }) => kind === 'number',
    )!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: signalParameter, value: signal('virtual', 'signal-B') },
      { parameter: countParameter, value: 9 },
    ]);
    const decider = bound.plan.producers.find(({ kind }) => kind === 'decider');

    expect(bound.plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(1);
    expect(bound.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    expect(decider).toMatchObject({
      kind: 'decider',
      outputs: [{ kind: 'signal-constant', signal: signal('virtual', 'signal-B'), value: 3 }],
      elseOutputs: [{ kind: 'signal-constant', signal: signal('virtual', 'signal-B'), value: 9 }],
    });
  });

  test.each([
    [
      'exact Decider rows',
      `output += Decider({ condition: input[A] > 0, outputs: [3 * channel], elseOutputs: [count * channel] });`,
      false,
    ],
    [
      'IF normal and fallback branches',
      `output += IF(input[A] > 0, [3 * channel], { fallback: count * channel });`,
      false,
    ],
    ['false-only fluent branch', `output += when(input[A] > 0).else(count * channel);`, true],
  ])('captures weighted Signal parameters in %s', (_form, body, falseOnly) => {
    const compilation = compileSourceProgram(
      {
        path: `weighted-signal-${_form.replaceAll(' ', '-')}.factorio.ts`,
        text: `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const count = Param.number('Count', 5);
const input = new Network(), output = new Network();
input += CC(1 * A);
${body}`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    const channel = parameters.find(({ kind }) => kind === 'signal')!.parameter;
    const count = parameters.find(({ kind }) => kind === 'number')!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: channel, value: signal('virtual', 'signal-B') },
      { parameter: count, value: 9 },
    ]);
    const decider = bound.plan.producers.find(({ kind }) => kind === 'decider');

    expect(decider).toMatchObject({
      kind: 'decider',
      outputs: falseOnly
        ? []
        : [{ kind: 'signal-constant', signal: signal('virtual', 'signal-B'), value: 3 }],
      elseOutputs: [{ kind: 'signal-constant', signal: signal('virtual', 'signal-B'), value: 9 }],
    });
  });

  test.each([
    ['zero', 0, 0],
    ['negative', -3, -3],
    ['int32 wrap', 2147483648, -2147483648],
  ])(
    'uses the concrete weighted Signal count policy for parameter Signal values: %s',
    (_case, count, expected) => {
      const compilation = compileSourceProgram(
        {
          path: 'weighted-signal-count-policy.factorio.ts',
          text: `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const input = new Network(), output = new Network();
input += CC(1 * A);
output += IF(input[A] > 0, channel * ${count});`,
        },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const channel = listSourceCompilationParameters(compilation).find(
        ({ kind }) => kind === 'signal',
      )!.parameter;
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: channel, value: signal('virtual', 'signal-B') },
      ]);

      expect(bound.plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
        outputs: [
          { kind: 'signal-constant', signal: signal('virtual', 'signal-B'), value: expected },
        ],
      });
      expect(bound.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    },
  );

  test('retains weighted Signal slots through nested and scaled Sections with numeric expressions', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'weighted-signal-section.factorio.ts',
        text: `const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const count = Param.number('Count', 5);
const A = Signal('virtual', 'signal-A');
const first = Section({ active: false, group: 'first' }, 3 * channel, count * channel);
const second = 2 * Section({ active: true, group: 'second' }, count * 2 * channel);
const input = new Network();
input += CC(7 * A);
const output = new Network();
const formula = count * 2 + 1;
output += CC(first, second);
output += when(input[A] > 0).then(formula * channel);`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    const channel = parameters.find(({ kind }) => kind === 'signal')!.parameter;
    const count = parameters.find(({ kind }) => kind === 'number')!.parameter;
    const artifact = sourceCompilationArtifact(compilation);
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: channel, value: signal('virtual', 'signal-B', 'uncommon') },
      { parameter: count, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);

    expect(bound.plan.producers).toHaveLength(3);
    expect(bound.plan.producers[1]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            active: false,
            group: 'first',
            multiplier: 1,
            filters: [
              { signal: signal('virtual', 'signal-B', 'uncommon'), value: 3 },
              { signal: signal('virtual', 'signal-B', 'uncommon'), value: 9 },
            ],
          },
          {
            active: true,
            group: 'second',
            multiplier: 2,
            filters: [{ signal: signal('virtual', 'signal-B', 'uncommon'), value: 18 }],
          },
        ],
      },
    });
    expect(bound.plan.producers.some(({ kind }) => kind === 'arithmetic')).toBe(false);
    expect(bound.plan.producers[2]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'signal-constant', signal: signal('virtual', 'signal-B', 'uncommon'), value: 19 },
      ],
    });
    expect(reset.plan.producers[1]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          { filters: [{ value: 3 }, { value: 5 }] },
          { multiplier: 2, filters: [{ value: 10 }] },
        ],
      },
    });
    expect(reset.plan.producers[2]).toMatchObject({
      kind: 'decider',
      outputs: [{ kind: 'signal-constant', value: 11 }],
    });
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(sourceExecutions).toBe(1);
  });

  test.each([
    [
      'fluent then/else with an aliased builder',
      `const channel = Param.signal('Output channel', Signal('virtual', 'signal-A'));`,
      `const gate = when(input[A] > 0);
const alias = gate;
output += gate;
alias.then(input[channel]);
alias.else(alternate[channel]);`,
    ],
    [
      'exact Decider output arrays',
      `const channel = Param.signal('Output channel', Signal('virtual', 'signal-A'));`,
      `output += Decider({ condition: input[A] > 0, outputs: [input[channel]], elseOutputs: [alternate[channel]] });`,
    ],
    [
      'IF output branches',
      `const channel = Param.signal('Output channel', Signal('virtual', 'signal-A'));`,
      `output += IF(input[A] > 0, [input[channel]], { fallback: alternate[channel] });`,
    ],
    [
      'false-only fluent branch',
      `const channel = Param.signal('Output channel', Signal('virtual', 'signal-A'));`,
      `output += when(input[A] > 0).else(alternate[channel]);`,
    ],
  ])('captures Signal parameters in copied Decider outputs: %s', (_form, declaration, body) => {
    const text = `${declaration}
const A = Signal('virtual', 'signal-A');
const input = new Network(), alternate = new Network(), output = new Network();
${body}`;
    const compilation = compileSourceProgram(
      { path: 'decider-copy-output-signal-parameters.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const bound = bindSourceCompilationCircuit(compilation);
    const decider = bound.plan.producers.find((producer) => producer.kind === 'decider');
    if (decider?.kind !== 'decider') throw new Error('Expected one captured Decider.');
    const falseOnly = _form === 'false-only fluent branch';
    expect(decider.outputs).toEqual(
      falseOnly
        ? []
        : [
            {
              kind: 'signal',
              refKind: 'single',
              network: 'input',
              signal: signal('virtual', 'signal-A'),
            },
          ],
    );
    expect(decider.elseOutputs ?? []).toEqual(
      _form === 'fluent then/else with an aliased builder' ||
        _form === 'exact Decider output arrays' ||
        _form === 'IF output branches' ||
        falseOnly
        ? [
            {
              kind: 'signal',
              refKind: 'single',
              network: 'alternate',
              signal: signal('virtual', 'signal-A'),
            },
          ]
        : [],
    );
  });

  test('binds copied Decider outputs with exact rows, branch masks, quality, reset, and one source run', () => {
    let sourceExecutions = 0;
    const text = `const channel = Param.signal('Copy channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const uncommonIron = Signal('item', 'iron-plate', 'uncommon');
const input = new Network(), alternate = new Network(), output = new Network();
input += CC(5 * A, 12 * uncommonIron);
alternate += CC(9 * B);
const gate = when(input[channel] > 0).then(input[channel]).else(alternate[channel]);
output += gate;`;
    const compilation = compileSourceProgram(
      { path: 'decider-copy-output-signal-binding.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const channel = listSourceCompilationParameters(compilation)[0]!;
    const defaults = bindSourceCompilationCircuit(compilation);
    const byB = bindSourceCompilationCircuit(compilation, [
      { parameter: channel.parameter, value: signal('virtual', 'signal-B') },
    ]);
    const byQuality = bindSourceCompilationCircuit(compilation, [
      { parameter: channel.parameter, value: signal('item', 'iron-plate', 'uncommon') },
    ]);
    const missing = bindSourceCompilationCircuit(compilation, [
      { parameter: channel.parameter, value: signal('virtual', 'signal-C') },
    ]);
    const deciderFor = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const decider = pair.plan.producers.find((producer) => producer.kind === 'decider');
      if (decider?.kind !== 'decider') throw new Error('Expected one bound Decider.');
      return decider;
    };
    for (const pair of [defaults, byB, byQuality, missing]) {
      expect(pair.plan.producers).toHaveLength(3);
      expect(pair.plan.entities).toHaveLength(3);
      expect(deciderFor(pair).outputs).toHaveLength(1);
      expect(deciderFor(pair).elseOutputs).toHaveLength(1);
    }
    expect(deciderFor(defaults)).toMatchObject({
      condition: { kind: 'compare-signal', signal: signal('virtual', 'signal-A') },
      outputs: [{ kind: 'signal', signal: signal('virtual', 'signal-A'), network: 'input' }],
      elseOutputs: [
        { kind: 'signal', signal: signal('virtual', 'signal-A'), network: 'alternate' },
      ],
    });
    expect(deciderFor(byB)).toMatchObject({
      condition: { kind: 'compare-signal', signal: signal('virtual', 'signal-B') },
      outputs: [{ kind: 'signal', signal: signal('virtual', 'signal-B'), network: 'input' }],
      elseOutputs: [
        { kind: 'signal', signal: signal('virtual', 'signal-B'), network: 'alternate' },
      ],
    });
    expect(deciderFor(byQuality)).toMatchObject({
      condition: { kind: 'compare-signal', signal: signal('item', 'iron-plate', 'uncommon') },
      outputs: [
        { kind: 'signal', signal: signal('item', 'iron-plate', 'uncommon'), network: 'input' },
      ],
      elseOutputs: [
        { kind: 'signal', signal: signal('item', 'iron-plate', 'uncommon'), network: 'alternate' },
      ],
    });
    const observe = (
      pair: ReturnType<typeof bindSourceCompilationCircuit>,
      selected: SignalId,
    ): number => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const session = replay.createTestSession();
      session.tick(4);
      return session.read(replay.network('output')).get(selected) ?? 0;
    };
    expect(observe(defaults, signal('virtual', 'signal-A'))).toBe(5);
    expect(observe(byB, signal('virtual', 'signal-B'))).toBe(9);
    expect(observe(byQuality, signal('item', 'iron-plate', 'uncommon'))).toBe(12);
    expect(observe(missing, signal('virtual', 'signal-C'))).toBe(0);
    expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
    expect(sourceExecutions).toBe(1);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('preserves copied Decider output row order and duplicate selections after binding', () => {
    const compilation = compileSourceProgram(
      {
        path: 'decider-copy-output-row-order.factorio.ts',
        text: `const channel = Param.signal('Copy channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const input = new Network(), alternate = new Network(), output = new Network();
output += Decider({
  condition: input[A] > 0,
  outputs: [input[channel], input[A], input[channel]],
  elseOutputs: [alternate[channel], alternate[A], alternate[channel]],
});`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter, value: signal('virtual', 'signal-B') },
    ]);
    const decider = bound.plan.producers.find((producer) => producer.kind === 'decider');
    if (decider?.kind !== 'decider') throw new Error('Expected one bound Decider.');

    expect(decider.outputs).toEqual([
      {
        kind: 'signal',
        refKind: 'single',
        network: 'input',
        signal: signal('virtual', 'signal-B'),
      },
      {
        kind: 'signal',
        refKind: 'single',
        network: 'input',
        signal: signal('virtual', 'signal-A'),
      },
      {
        kind: 'signal',
        refKind: 'single',
        network: 'input',
        signal: signal('virtual', 'signal-B'),
      },
    ]);
    expect(decider.elseOutputs).toEqual([
      {
        kind: 'signal',
        refKind: 'single',
        network: 'alternate',
        signal: signal('virtual', 'signal-B'),
      },
      {
        kind: 'signal',
        refKind: 'single',
        network: 'alternate',
        signal: signal('virtual', 'signal-A'),
      },
      {
        kind: 'signal',
        refKind: 'single',
        network: 'alternate',
        signal: signal('virtual', 'signal-B'),
      },
    ]);
    expect(decider.outputs?.[0]).toEqual(decider.outputs?.[2]);
    expect(decider.elseOutputs?.[0]).toEqual(decider.elseOutputs?.[2]);
  });

  test('requires a concrete default-free copied Decider output binding at its selection use', () => {
    const text = `const channel = Param.signal('Copy channel');
const A = Signal('virtual', 'signal-A');
const input = new Network(), output = new Network();
input += CC(5 * A);
output += when(input[A] > 0).then(input[channel]);`;
    const compilation = compileSourceProgram(
      { path: 'default-free-decider-copy-output.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const useStart = text.lastIndexOf('input[channel]');
    let missing: unknown;
    try {
      bindSourceCompilationCircuit(compilation);
    } catch (error) {
      missing = error;
    }
    expect(missing).toMatchObject({ code: 'CP1002' });
    const span = (missing as { span?: { start: number; end: number } }).span;
    expect(span?.start).toBeGreaterThanOrEqual(useStart);
    expect(span?.end).toBeLessThanOrEqual(useStart + 'input[channel]'.length);
    let wildcard: unknown;
    try {
      bindSourceCompilationCircuit(compilation, [
        {
          parameter: listSourceCompilationParameters(compilation)[0]!.parameter,
          value: { type: 'virtual', name: 'signal-each' } as SignalId,
        },
      ]);
    } catch (error) {
      wildcard = error;
    }
    expect(wildcard).toMatchObject({ code: 'CP1000' });
    const wildcardSpan = (wildcard as { span?: { start: number; end: number } }).span;
    expect(wildcardSpan?.start).toBeGreaterThanOrEqual(useStart);
    expect(wildcardSpan?.end).toBeLessThanOrEqual(useStart + 'input[channel]'.length);
  });

  test.each(['foreign Signal', 'wrong-kind number'] as const)(
    'locates a %s selection error in a copied Decider output',
    (kind) => {
      const globals = globalThis as Record<string, unknown>;
      const key = '__comblang_decider_copy_foreign_signal';
      const previous = globals[key];
      const had = Object.hasOwn(globals, key);
      try {
        if (kind === 'foreign Signal') {
          const foreign = compileSourceProgram(
            {
              path: 'foreign-decider-copy-signal.factorio.ts',
              text: `globalThis.${key} = Param.signal('Foreign', Signal('virtual', 'signal-A'));`,
            },
            parameterHost(),
          );
          expect(foreign.pipelineDiagnostics).toEqual([]);
        }
        const selection =
          kind === 'foreign Signal' ? `globalThis.${key}` : `Param.number('Count', 5)`;
        const text = `const A = Signal('virtual', 'signal-A');
const input = new Network(), output = new Network();
output += when(input[A] > 0).then(input[${selection}]);`;
        const compilation = compileSourceProgram(
          { path: 'invalid-decider-copy-signal.factorio.ts', text },
          parameterHost(),
        );
        expect(compilation.pipelineDiagnostics).toMatchObject([
          {
            code: 'RT2027',
            span: {
              fileId: compilation.fileId,
              start: expect.any(Number),
              end: expect.any(Number),
            },
          },
        ]);
        const selectionStart =
          text.indexOf('input[globalThis.') >= 0
            ? text.indexOf('input[globalThis.')
            : text.indexOf('input[Param.number');
        const diagnostic = compilation.pipelineDiagnostics[0];
        if (diagnostic?.span === undefined) throw new Error('Expected a located output error.');
        expect(diagnostic.span.start).toBeGreaterThanOrEqual(selectionStart);
        expect(diagnostic.span.start).toBeLessThan(text.indexOf(']);'));
      } finally {
        if (had) globals[key] = previous;
        else delete globals[key];
      }
    },
  );

  test('binds defaulted Decider condition Signals with numeric thresholds without rerunning source', () => {
    let sourceExecutions = 0;
    const text = `const channel = Param.signal('Channel', Signal('virtual', 'signal-C'));
const threshold = Param.number('Threshold', 5);
const A = Signal('virtual', 'signal-A');
const input = new Network(), output = new Network();
output += Decider({ condition: input[channel] > threshold, outputs: [input[A]] });`;
    const compilation = compileSourceProgram(
      { path: 'defaulted-decider-condition-signals.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const [channel, thresholdDeclaration] = listSourceCompilationParameters(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const replacementSignal = signal('virtual', 'signal-D');
    const replacement = bindSourceCompilationCircuit(compilation, [
      { parameter: channel!.parameter, value: replacementSignal },
      { parameter: thresholdDeclaration!.parameter, value: 9 },
    ]);
    const condition = (bound: ReturnType<typeof bindSourceCompilationCircuit>) =>
      (() => {
        const producer = bound.plan.producers.find(({ kind }) => kind === 'decider');
        return producer?.kind === 'decider' ? producer.condition : undefined;
      })();

    expect(condition(defaults)).toMatchObject({
      kind: 'compare-signal',
      signal: signal('virtual', 'signal-C'),
      comparator: '>',
      constant: 5,
    });
    expect(condition(replacement)).toMatchObject({
      kind: 'compare-signal',
      signal: replacementSignal,
      comparator: '>',
      constant: 9,
    });
    expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
    expect(replacement.plan.producers).toHaveLength(1);
    expect(replacement.plan.entities).toHaveLength(1);
    expect(sourceExecutions).toBe(1);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
  });

  test('locates missing and wildcard Decider Signal bindings at the condition use', () => {
    const text = `const channel = Param.signal('Channel');
const A = Signal('virtual', 'signal-A');
const input = new Network(), output = new Network();
output += Decider({ condition: input[channel] > 0, outputs: [input[A]] });`;
    const compilation = compileSourceProgram(
      { path: 'decider-condition-signal-required-binding.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!;
    const useStart = text.indexOf('input[channel]');
    const useEnd = useStart + 'input[channel]'.length;
    const expectConditionUse = (error: unknown) => {
      expect(error).toMatchObject({
        span: {
          fileId: compilation.fileId,
          start: expect.any(Number),
          end: expect.any(Number),
        },
      });
      const span = (error as { span: { start: number; end: number } }).span;
      expect(span.start).toBeGreaterThanOrEqual(useStart);
      expect(span.start).toBeLessThan(useEnd);
    };

    let missing: unknown;
    try {
      bindSourceCompilationCircuit(compilation);
    } catch (error) {
      missing = error;
    }
    expect(missing).toMatchObject({ code: 'CP1002' });
    expectConditionUse(missing);

    let wildcard: unknown;
    try {
      bindSourceCompilationCircuit(compilation, [
        {
          parameter: parameter.parameter,
          value: { type: 'virtual', name: 'signal-each' } as SignalId,
        },
      ]);
    } catch (error) {
      wildcard = error;
    }
    expect(wildcard).toMatchObject({ code: expect.any(String) });
    expectConditionUse(wildcard);

    let sessionWildcard: unknown;
    try {
      createSourceParameterBindingSession(compilation).bind([
        { id: 0, value: { type: 'virtual', name: 'signal-each' } },
      ]);
    } catch (error) {
      sessionWildcard = error;
    }
    expect(sessionWildcard).toMatchObject({ code: 'CP1000' });
    expectConditionUse(sessionWildcard);
  });

  test.each(['foreign Signal', 'wrong-kind number'] as const)(
    'locates a %s selection error at the Decider condition use',
    (kind) => {
      const globals = globalThis as Record<string, unknown>;
      const key = '__comblang_decider_condition_foreign_signal';
      const previous = globals[key];
      const had = Object.hasOwn(globals, key);
      try {
        if (kind === 'foreign Signal') {
          const foreign = compileSourceProgram(
            {
              path: 'foreign-decider-condition-signal.factorio.ts',
              text: `globalThis.${key} = Param.signal('Foreign', Signal('virtual', 'signal-A'));`,
            },
            parameterHost(),
          );
          expect(foreign.pipelineDiagnostics).toEqual([]);
        }
        const selection =
          kind === 'foreign Signal' ? `globalThis.${key}` : `Param.number('Count', 5)`;
        const text = `const A = Signal('virtual', 'signal-A');
const input = new Network(), output = new Network();
output += Decider({ condition: input[${selection}] > 0, outputs: [input[A]] });`;
        const compilation = compileSourceProgram(
          { path: 'invalid-decider-condition-signal.factorio.ts', text },
          parameterHost(),
        );
        expect(compilation.pipelineDiagnostics).toEqual([
          expect.objectContaining({
            code: 'RT2027',
            span: {
              fileId: compilation.fileId,
              start: expect.any(Number),
              end: expect.any(Number),
            },
          }),
        ]);
        const useStart = text.indexOf('input[');
        const diagnostic = compilation.pipelineDiagnostics[0];
        if (diagnostic?.span === undefined) throw new Error('Expected a located selection error.');
        expect(diagnostic.span.start).toBeGreaterThanOrEqual(useStart);
        expect(diagnostic.span.start).toBeLessThan(text.indexOf(' > 0'));
      } finally {
        if (had) globals[key] = previous;
        else delete globals[key];
      }
    },
  );

  test('keeps a number parameter opposite a selected right Arithmetic input', () => {
    const compilation = compileSourceProgram(
      {
        path: 'numeric-left-selected-right-arithmetic.factorio.ts',
        text: `const amount = Param.number('Amount', 9);
const channel = Param.signal('Channel');
const input = new Network(), out = new Network();
out += amount - input[channel];`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    const channel = parameters.find(({ kind }) => kind === 'signal')!;
    const amount = parameters.find(({ kind }) => kind === 'number')!;
    const selected = signal('virtual', 'signal-selected');
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: amount.parameter, value: 9 },
      { parameter: channel.parameter, value: selected },
    ]);

    expect(bound.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
      left: { kind: 'constant', value: 9 },
      operation: 'subtract',
      right: { kind: 'signal', signal: selected },
    });
  });

  test('preserves ownership diagnostics for parameterized Arithmetic reads', () => {
    const compile = (operand: string) => {
      const text = `const amount = Param.number('Amount', 2);
const input = new Network();
const destination = new Network();
destination.take(input);
const result = input * ${operand};`;
      return compileSourceProgram({ path: 'moved-operator.factorio.ts', text }, parameterHost())
        .pipelineDiagnostics;
    };
    const ordinary = compile('2');
    const parameterized = compile('amount');
    expect(ordinary).toHaveLength(1);
    expect(parameterized).toHaveLength(1);
    expect(parameterized[0]).toMatchObject({
      code: ordinary[0]!.code,
      related: ordinary[0]!.related,
    });
  });

  test('does not interpret ordinary parameter-shaped JavaScript data as a number handle', () => {
    const compilation = compileSourceProgram(
      {
        path: 'ordinary-shaped-data.factorio.ts',
        text: `const amount = Param.number('Amount', 2);
const data = { kind: 'number', label: 'ordinary', defaultValue: 4 };
if (data + 1 !== '[object Object]1') throw new Error('ordinary JavaScript changed');`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
  });

  test('binds operator Arithmetic beside independent exact templates and projects formulas', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 4, { variable: 'x' });
const input = new Network();
const operatorLeft = new Network();
const exactLeft = new Network();
const operatorRight = new Network();
const exactRight = new Network();
operatorLeft += amount - input[A];
exactLeft += Arithmetic({ left: amount, operation: 'subtract', right: input[A], output: A });
operatorRight += input[A] * (amount + 1);
exactRight += Arithmetic({ left: input[A], operation: 'multiply', right: amount + 1, output: A });`;
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      { path: 'operator-arithmetic-number-parameters.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toMatchObject([
      { kind: 'arithmetic', operation: 'subtract', left: { kind: 'constant', value: 4 } },
      { kind: 'arithmetic', operation: 'subtract', left: { kind: 'constant', value: 4 } },
      { kind: 'arithmetic', operation: 'multiply', right: { kind: 'constant', value: 5 } },
      { kind: 'arithmetic', operation: 'multiply', right: { kind: 'constant', value: 5 } },
    ]);
    expect(compilation.plan?.entities).toHaveLength(4);

    const amount = listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 7 }]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(overridden.resolvedCircuit.ir.entities.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.entities.map(({ id }) => id),
    );
    const results = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const snapshot = replay.circuit
        .createSimulation([
          {
            network: replay.network('input'),
            values: new SparseBus([[signal('virtual', 'signal-A'), 3]]),
          },
        ])
        .step();
      return ['operatorLeft', 'exactLeft', 'operatorRight', 'exactRight'].map((name) =>
        snapshot.read(replay.network(name).id).get(signal('virtual', 'signal-A')),
      );
    };
    for (const [pair, expected] of [
      [defaults, [1, 1, 15, 15]],
      [overridden, [4, 4, 24, 24]],
      [reset, [1, 1, 15, 15]],
    ] as const) {
      expect(results(pair)).toEqual(expected);
    }

    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Operator Arithmetic numeric parameters',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '4', name: 'Amount', variable: 'x' },
      { type: 'number', number: '5', formula: '(x + 1)', dependent: true },
    ]);
    expect(native.entities).toHaveLength(4);
    expect(sourceExecutions).toBe(1);
  });

  test('allocates, overrides and resets automatic numeric defaults in operator Arithmetic', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-operator-arithmetic.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Gain');
const input = new Network();
const selectedOutput = new Network();
const eachOutput = new Network();
selectedOutput[B] += input[A] * amount;
eachOutput += (Each(input) + amount).as(EACH);`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(2);
    expect(compilation.plan?.entities).toHaveLength(2);
    const declaration = listSourceCompilationParameters(compilation)[0]!;
    expect(declaration).toMatchObject({ kind: 'number', label: 'Gain' });
    expect(Number.isSafeInteger(declaration.defaultValue)).toBe(true);

    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: 4 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    const topology = (pair: typeof defaults) => ({
      producers: pair.resolvedCircuit.ir.producers.map(({ id, entityId }) => ({ id, entityId })),
      entities: pair.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      networks: pair.resolvedCircuit.ir.networks,
    });
    expect(topology(overridden)).toEqual(topology(defaults));
    expect(reset.plan).toEqual(defaults.plan);
    const simulate = (pair: typeof defaults) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const snapshot = replay.circuit
        .createSimulation([
          {
            network: replay.network('input'),
            values: new SparseBus([
              [signal('virtual', 'signal-A'), 3],
              [signal('virtual', 'signal-B'), 2],
            ]),
          },
        ])
        .step();
      return {
        selected: snapshot
          .read(replay.network('selectedOutput').id)
          .get(signal('virtual', 'signal-B')),
        eachA: snapshot.read(replay.network('eachOutput').id).get(signal('virtual', 'signal-A')),
        eachB: snapshot.read(replay.network('eachOutput').id).get(signal('virtual', 'signal-B')),
      };
    };
    const automatic = declaration.defaultValue as number;
    expect(simulate(defaults)).toEqual({
      selected: 3 * automatic,
      eachA: 3 + automatic,
      eachB: 2 + automatic,
    });
    expect(simulate(overridden)).toEqual({ selected: 12, eachA: 7, eachB: 6 });
    expect(simulate(reset)).toEqual(simulate(defaults));
    const beforeFailure = structuredClone(overridden);
    expect(() =>
      bindSourceCompilationCircuit(compilation, [
        { parameter: declaration.parameter, value: Infinity },
      ]),
    ).toThrowError(expect.objectContaining({ code: 'CP1000', span: declaration.source }));
    expect(overridden).toEqual(beforeFailure);
    const retry = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: 6 },
    ]);
    expect(topology(retry)).toEqual(topology(defaults));
    expect(simulate(retry)).toEqual({ selected: 18, eachA: 9, eachB: 8 });
    expect(overridden).toEqual(beforeFailure);
    expect(sourceExecutions).toBe(1);
  });

  test('binds typed Constant expressions over an automatic original without rerunning source', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-typed-constant-expression.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC(count * B, (count + 1) * A);`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declaration = listSourceCompilationParameters(compilation)[0]!;
    expect(declaration).toMatchObject({ kind: 'number', label: 'Count', defaultValue: 2 });
    const artifact = structuredClone(sourceCompilationArtifact(compilation));
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(defaults.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            filters: [
              { signal: signal('virtual', 'signal-B'), value: 2 },
              { signal: signal('virtual', 'signal-A'), value: 3 },
            ],
          },
        ],
      },
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            filters: [
              { signal: signal('virtual', 'signal-B'), value: 9 },
              { signal: signal('virtual', 'signal-A'), value: 10 },
            ],
          },
        ],
      },
    });
    expect(reset.plan).toEqual(defaults.plan);
    const native = exportSourceCompilationNativeBlueprint(compilation, {
      label: 'Automatic typed Constant formula',
      maxDeciderConditionRows: 1024,
    });
    expect(native.parameters).toEqual([
      { type: 'number', number: '2', name: 'Count', variable: 'count' },
      { type: 'number', number: '3', formula: '(count + 1)', dependent: true },
    ]);
    expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
    expect(sourceExecutions).toBe(1);
  });

  test('binds automatic typed numeric expressions in each supported producer role', () => {
    const cases = [
      {
        role: 'Constant count',
        body: 'output += CC(amount * A);',
        selectedDefault: 4,
        expectedDefault: 4,
        read: (plan: ReturnType<typeof bindSourceCompilationCircuit>['plan']) => {
          const constants = plan.producers.filter(({ kind }) => kind === 'constant');
          const producer = constants.at(-1);
          return producer?.kind === 'constant'
            ? producer.configuration?.sections[0]?.filters[0]?.value
            : undefined;
        },
      },
      {
        role: 'Arithmetic constant operand',
        body: "output += Arithmetic({ left: input[A], operation: 'add', right: amount + 1, output: B });",
        selectedDefault: 4,
        expectedDefault: 5,
        read: (plan: ReturnType<typeof bindSourceCompilationCircuit>['plan']) => {
          const producer = plan.producers.find(({ kind }) => kind === 'arithmetic');
          return producer?.kind === 'arithmetic' && producer.right.kind === 'constant'
            ? producer.right.value
            : undefined;
        },
      },
      {
        role: 'Decider threshold',
        body: 'output += Decider({ condition: input[A] > amount + 1, outputs: [input[B]] });',
        selectedDefault: 4,
        expectedDefault: 5,
        read: (plan: ReturnType<typeof bindSourceCompilationCircuit>['plan']) => {
          const producer = plan.producers.find(({ kind }) => kind === 'decider');
          return producer?.kind === 'decider' && producer.condition.kind === 'compare-signal'
            ? producer.condition.constant
            : undefined;
        },
      },
      {
        role: 'Decider supported count row',
        body: 'output += Decider({ condition: input[A] > 0, outputs: [(amount + 1) * B] });',
        selectedDefault: 4,
        expectedDefault: 5,
        read: (plan: ReturnType<typeof bindSourceCompilationCircuit>['plan']) => {
          const producer = plan.producers.find(({ kind }) => kind === 'decider');
          const output = producer?.kind === 'decider' ? producer.outputs?.[0] : undefined;
          return output?.kind === 'signal-constant' ? output.value : undefined;
        },
      },
      {
        role: 'Selector index',
        body: "output += Selector({ input, operation: 'select', index: amount + 1 });",
        selectedDefault: 4,
        expectedDefault: 5,
        read: (plan: ReturnType<typeof bindSourceCompilationCircuit>['plan']) => {
          const producer = plan.producers.find(({ kind }) => kind === 'selector');
          return producer?.kind === 'selector' && producer.operation === 'select'
            ? producer.index
            : undefined;
        },
      },
    ] as const;

    for (const [index, example] of cases.entries()) {
      let automaticExecutions = 0;
      const compile = (defaultValue: string) =>
        compileSourceProgram(
          {
            path: `automatic-producer-role-${index}.factorio.ts`,
            text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', ${defaultValue}, { variable: 'amount' });
const input = new Network();
input += CC(3 * A, 2 * B);
const output = new Network();
${example.body}`,
          },
          parameterHost(),
          [],
          (stage) => {
            if (stage === 'execute') automaticExecutions += 1;
          },
        );
      const automatic = compile('undefined');
      expect(
        automatic.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
        example.role,
      ).toEqual([]);
      const declaration = listSourceCompilationParameters(automatic)[0]!;
      expect(declaration.defaultValue, example.role).toBe(example.selectedDefault);
      const explicit = compile(String(declaration.defaultValue));
      expect(
        explicit.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
        example.role,
      ).toEqual([]);

      const automaticDefaults = bindSourceCompilationCircuit(automatic);
      const automaticOverride = bindSourceCompilationCircuit(automatic, [
        { parameter: declaration.parameter, value: 9 },
      ]);
      const automaticReset = bindSourceCompilationCircuit(automatic, []);
      const explicitDeclaration = listSourceCompilationParameters(explicit)[0]!;
      const explicitDefaults = bindSourceCompilationCircuit(explicit);
      const explicitOverride = bindSourceCompilationCircuit(explicit, [
        { parameter: explicitDeclaration.parameter, value: 9 },
      ]);

      expect(example.read(automaticDefaults.plan), example.role).toBe(example.expectedDefault);
      expect(example.read(automaticDefaults.plan), example.role).toBe(
        example.read(explicitDefaults.plan),
      );
      expect(example.read(automaticOverride.plan), example.role).toBe(
        example.role === 'Constant count' ? 9 : 10,
      );
      expect(example.read(automaticOverride.plan), example.role).toBe(
        example.read(explicitOverride.plan),
      );
      expect(example.read(automaticReset.plan), example.role).toBe(example.expectedDefault);
      expect(automaticExecutions, example.role).toBe(2);
    }
  });

  test.each([
    ['fractional', 'count / 3'],
    ['nonfinite', 'count ** 10000'],
  ])('keeps a chosen automatic original on a final %s slot failure', (label, expression) => {
    const text = `const count = Param.number('Count');
const output = new Network();
output += CC((${expression}) * Signal('virtual', 'signal-A'));`;
    const compilation = compileSourceProgram(
      { path: `automatic-expression-${label}-slot.factorio.ts`, text },
      parameterHost(),
    );
    const diagnostic = compilation.pipelineDiagnostics.find(({ severity }) => severity === 'error');
    const slotText = 'CC((' + expression + ") * Signal('virtual', 'signal-A'))";
    const start = text.indexOf(slotText);
    expect(diagnostic).toMatchObject({
      code: 'CP1000',
      span: {
        fileId: compilation.fileId,
        start,
        end: start + slotText.length,
      },
    });
  });

  test('keeps refusing automatic allocation when an Entity has no supported numeric slots', () => {
    const compilation = compileSourceProgram(
      {
        path: 'automatic-number-unlinked-entity.factorio.ts',
        text: `const count = Param.number('Count');
const generic = Entity('constant-combinator');`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({
        code: 'CP1002',
        message: expect.stringContaining(
          'automatic numeric allocation requires exactly one supported linked producer',
        ),
      }),
    );
  });

  test('binds operator captures after fractional expression intermediates and locates invalid finals', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
output += input[A] * (amount * 0.5 * 2);`;
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      { path: 'operator-arithmetic-fractional-intermediate.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toMatchObject([
      {
        kind: 'arithmetic',
        operation: 'multiply',
        right: { kind: 'constant', value: 5 },
      },
    ]);
    const amount = listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 9 }]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    const results = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const snapshot = replay.circuit
        .createSimulation([
          {
            network: replay.network('input'),
            values: new SparseBus([[signal('virtual', 'signal-A'), 3]]),
          },
        ])
        .step();
      return snapshot.read(replay.network('output').id).get(signal('virtual', 'signal-A'));
    };
    expect(results(defaults)).toBe(15);
    expect(results(overridden)).toBe(27);
    expect(results(reset)).toBe(15);
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(sourceExecutions).toBe(1);

    const fractionalText = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
output += input[A] * (amount * 0.5);`;
    const fractional = compileSourceProgram(
      { path: 'operator-arithmetic-fractional-final.factorio.ts', text: fractionalText },
      parameterHost(),
    );
    const operatorStart = fractionalText.indexOf('input[A] *');
    expect(fractional.pipelineDiagnostics).toHaveLength(1);
    expect(fractional.pipelineDiagnostics[0]).toMatchObject({
      severity: 'error',
      span: {
        fileId: fractional.fileId,
        start: operatorStart,
        end: fractionalText.lastIndexOf(';'),
      },
    });
    expect(fractional.plan).toBeUndefined();
  });

  test('retains operator output casts, placement and stage latency through rebinding', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
const first = (input[A] * amount).as(B).at(4, 5, 2);
const alias = first;
const second = alias[B] + amount;
output += second;`;
    const compilation = compileSourceProgram(
      { path: 'operator-arithmetic-stages.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toMatchObject([
      {
        kind: 'arithmetic',
        operation: 'multiply',
        right: { kind: 'constant', value: 2 },
        output: { kind: 'signal', signal: { name: 'signal-B' } },
      },
      {
        kind: 'arithmetic',
        operation: 'add',
        left: { kind: 'signal', signal: { name: 'signal-B' } },
        right: { kind: 'constant', value: 2 },
        output: { kind: 'signal', signal: { name: 'signal-B' } },
      },
    ]);
    const amount = listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 3 }]);
    const topology = (pair: typeof defaults) => ({
      producers: pair.resolvedCircuit.ir.producers.map(({ id, destinations, placement }) => ({
        id,
        destinations,
        placement,
      })),
      entities: pair.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      networks: pair.resolvedCircuit.ir.networks,
      wires: generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.wires,
    });
    expect(topology(overridden)).toEqual(topology(defaults));
    expect(defaults.resolvedCircuit.ir.entities[0]).toMatchObject({
      placement: { x: 4, y: 5, direction: 2 },
    });
    const traceFor = (pair: typeof defaults) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const simulation = replay.circuit.createSimulation([
        {
          network: replay.network('input'),
          values: new SparseBus([[signal('virtual', 'signal-A'), 4]]),
        },
      ]);
      return [1, 2, 3].map(() =>
        simulation.step().read(replay.network('output').id).get(signal('virtual', 'signal-B')),
      );
    };
    expect(traceFor(defaults)).toEqual([2, 10, 2]);
    expect(traceFor(overridden)).toEqual([3, 15, 3]);
    expect(traceFor(bindSourceCompilationCircuit(compilation, []))).toEqual([2, 10, 2]);

    const incompatibleEachText = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
output += (input[A] * amount).as(EACH);`;
    const incompatibleEach = compileSourceProgram(
      { path: 'operator-arithmetic-incompatible-each.factorio.ts', text: incompatibleEachText },
      parameterHost(),
    );
    expect(incompatibleEach.pipelineDiagnostics).toMatchObject([
      { severity: 'error', span: expect.any(Object) },
    ]);
    expect(incompatibleEach.plan).toBeUndefined();

    const conflictText = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
output[A] += (input[A] * amount).as(B);`;
    const conflict = compileSourceProgram(
      { path: 'operator-arithmetic-explicit-output-conflict.factorio.ts', text: conflictText },
      parameterHost(),
    );
    expect(conflict.pipelineDiagnostics).toMatchObject([
      { severity: 'error', span: expect.any(Object) },
    ]);
    expect(conflict.plan).toBeUndefined();
  });

  test('executes the documented Constant multiplier source/binding and preserves non-unit simulator boundaries', () => {
    const page = readFileSync(
      new URL('../../../docs/native-objects-deciders-and-parameters.md', import.meta.url),
      'utf8',
    );
    const section = page.match(
      /### Constant multiplier parameters([\s\S]*?)### Arithmetic output/,
    )?.[1];
    const examples = [...section!.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map((match) => match[1]!);
    expect(examples).toHaveLength(2);
    const key = '__comblang_constant_multiplier_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    try {
      const compilation = compileSourceProgram(
        {
          path: 'documented-multiplier.factorio.ts',
          text: `globalThis.${key} += 1;\n${examples[0]}`,
        },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const original = structuredClone(sourceCompilationArtifact(compilation));
      const defaults = bindSourceCompilationCircuit(compilation);
      const replay = executeResolvedDirectPlan(defaults.plan, defaults.resolvedCircuit);
      expect(
        replay.circuit
          .createSimulation()
          .step()
          .read(replay.network('output').id)
          .get(signal('virtual', 'signal-A')),
      ).toBe(5);
      const override = () =>
        Function(
          'compilation',
          'listSourceCompilationParameters',
          'bindSourceCompilationCircuit',
          `${examples[1]}\nreturn bound;`,
        )(compilation, listSourceCompilationParameters, bindSourceCompilationCircuit) as ReturnType<
          typeof bindSourceCompilationCircuit
        >;
      const bound = override();
      expect(override()).toEqual(bound);
      expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
      const concrete = {
        isOn: true,
        sections: [
          {
            active: true,
            multiplier: 0.5,
            filters: [{ signal: signal('virtual', 'signal-A'), value: 11 }],
          },
        ],
      };
      expect(bound.plan.producers[0]).toEqual({
        ...defaults.plan.producers[0],
        configuration: concrete,
      });
      expect(bound.plan.entities[0]).toEqual({
        ...defaults.plan.entities[0],
        configuration: { mode: 'constant', value: concrete },
      });
      expect(bound.resolvedCircuit.ir.producers[0]).toEqual({
        ...defaults.resolvedCircuit.ir.producers[0],
        config: { configuration: concrete },
      });
      expect(bound.resolvedCircuit.ir.entities[0]).toEqual({
        ...defaults.resolvedCircuit.ir.entities[0],
        configuration: { mode: 'constant', value: concrete },
      });
      const { producers: _dp, entities: _de, ...defaultPlan } = defaults.plan;
      const { producers: _bp, entities: _be, ...boundPlan } = bound.plan;
      expect(boundPlan).toEqual(defaultPlan);
      const { producers: _di, entities: _die, ...defaultIr } = defaults.resolvedCircuit.ir;
      const { producers: _bi, entities: _bie, ...boundIr } = bound.resolvedCircuit.ir;
      expect(boundIr).toEqual(defaultIr);
      expect(Object.isFrozen(bound.plan)).toBe(true);
      expect(Object.isFrozen(bound.resolvedCircuit)).toBe(true);
      const boundReplay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      expect(() => boundReplay.circuit.createSimulation().step()).toThrowError(
        expect.objectContaining({ code: 'FC1003', reasons: ['non-unit-multiplier'] }),
      );
      const session = boundReplay.createTestSession();
      session.tick();
      expect(session.readValue(boundReplay.network('output'))).toEqual({
        kind: 'unknown',
        origins: [
          {
            id: 'unmodeled:producer:1:constant-configuration',
            path: [],
            description: 'Unmodeled Constant configuration for producer:1: non-unit-multiplier.',
          },
        ],
      });
      expect(generateBlueprintJson(bound.resolvedCircuit.ir).blueprint.entities[0]).toMatchObject({
        control_behavior: {
          sections: { sections: [{ multiplier: 0.5, filters: [{ count: 11 }] }] },
        },
      });
      const [scale] = listSourceCompilationParameters(compilation);
      for (const invalid of [Infinity, -Infinity, NaN, '0.5', undefined]) {
        expect(() =>
          bindSourceCompilationCircuit(compilation, [
            { parameter: scale!.parameter, value: invalid },
          ]),
        ).toThrowError(expect.objectContaining({ code: 'CP1000', span: scale!.source }));
        expect(override()).toEqual(bound);
      }
      expect(sourceCompilationArtifact(compilation)).toEqual(original);
      const cloned = structuredClone(sourceCompilationArtifact(compilation));
      expectConcreteDataTree([cloned.plan, cloned.resolvedCircuit]);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test.each([false, true])(
    'captures exact Arithmetic Signal output with numeric operand: %s',
    (numeric) => {
      const text = `const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
${numeric ? "const amount = Param.number('Amount', 5);" : ''}
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: ${numeric ? 'amount' : '5'}, output: channel });`;
      const parsed = parseFile({ path: 'arithmetic-signal-output.factorio.ts', text });
      expect(validateDslSemantics(parsed)).toEqual([]);
      const compilation = compileSourceProgram(
        { path: 'arithmetic-signal-output.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.plan!.producers).toHaveLength(1);
      expect(compilation.plan!.entities).toHaveLength(1);
      expect(compilation.plan!.producers[0]).toMatchObject({
        kind: 'arithmetic',
        output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        right: { kind: 'constant', value: 5 },
      });
      const captured = executeElaborationProgramWithParameters(
        transformElaborationModule(parsed),
        parameterHost(),
      );
      expect(captured.arithmeticTemplates).toHaveLength(1);
      expect(captured.arithmeticTemplates[0]!.template.output).toMatchObject({
        kind: 'signal',
        signal: captured.parameters[0]!.handle,
      });
      const pair = bindSourceCompilationCircuit(compilation);
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      expect(
        replay.circuit
          .createSimulation()
          .step()
          .read(replay.network('output').id)
          .get(signal('virtual', 'signal-B')),
      ).toBe(7);
    },
  );

  test.each(['EACH', 'A', 'channel'])(
    'retains concrete output overrides of pending %s with automatic numeric defaults',
    (configuredOutput) => {
      const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount');
const channel = Param.signal('Channel');
const input = CC(5 * A);
const liveChannel = new Network();
liveChannel += Constant({ sections: [{ filters: [{ signal: channel, value: 1 }] }] });
const first = new Network();
const second = new Network();
first += Arithmetic({ left: input[EACH], operation: 'multiply', right: amount, output: ${configuredOutput} }).as(B);
to(second)[B] += Arithmetic({ left: input[EACH], operation: 'multiply', right: amount, output: ${configuredOutput} });`;
      const compilation = compileSourceProgram(
        { path: 'pending-arithmetic-output-override.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const [amount, channel] = listSourceCompilationParameters(compilation);
      expect(compilation.requiredParameterIds).toEqual([1]);
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 7 },
        { parameter: channel!.parameter, value: signal('item', 'iron-plate') },
      ]);
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      const simulation = replay.circuit.createSimulation();
      simulation.step();
      const snapshot = simulation.step();
      for (const name of ['first', 'second']) {
        expect(snapshot.read(replay.network(name).id).get(signal('virtual', 'signal-B'))).toBe(35);
      }
    },
  );

  test.each([
    {
      label: 'explicit-default',
      declaration: "Param.signal('Result', Signal('virtual', 'signal-C'))",
      defaultSignal: signal('virtual', 'signal-C'),
    },
    {
      label: 'default-free',
      declaration: "Param.signal('Result')",
      defaultSignal: undefined,
    },
  ])(
    'captures operator .as(SignalParameter) with downstream output inference ($label)',
    ({ label, declaration, defaultSignal }) => {
      const globals = globalThis as Record<string, unknown>;
      const keyLabel = label.replaceAll('-', '_');
      const keys = [
        `__comblang_operator_as_${keyLabel}_exact_runs`,
        `__comblang_operator_as_${keyLabel}_runs`,
      ];
      const previous = keys.map((key) => ({
        had: Object.hasOwn(globals, key),
        value: globals[key],
      }));
      keys.forEach((key) => (globals[key] = 0));
      const sourceText = (operator: boolean, key: string): string => `globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const channel = ${declaration};
const input = new Network();
const output = new Network();
input += CC(4 * A);
const first = ${operator ? '(input[A] + 1).as(channel)' : "Arithmetic({ left: input[A], operation: 'add', right: 1, output: channel })"};
output += first[channel] * 2;`;
      const compile = (operator: boolean, key: string) =>
        compileSourceProgram(
          {
            path: `operator-as-${label}-${operator ? 'operator' : 'exact'}.factorio.ts`,
            text: sourceText(operator, key),
          },
          parameterHost(),
        );
      const assertBinding = (
        compilation: ReturnType<typeof compileSourceProgram>,
        selectedSignal: SignalId,
      ) => {
        const [parameter] = listSourceCompilationParameters(compilation);
        const bound = bindSourceCompilationCircuit(compilation, [
          { parameter: parameter!.parameter, value: selectedSignal },
        ]);
        expect(bound.plan.producers).toHaveLength(3);
        const arithmetic = bound.plan.producers.filter(({ kind }) => kind === 'arithmetic');
        expect(arithmetic).toMatchObject([
          {
            left: { kind: 'signal', signal: signal('virtual', 'signal-A') },
            operation: 'add',
            right: { kind: 'constant', value: 1 },
            output: { kind: 'signal', signal: selectedSignal },
          },
          {
            left: { kind: 'signal', signal: selectedSignal },
            operation: 'multiply',
            right: { kind: 'constant', value: 2 },
            output: { kind: 'signal', signal: selectedSignal },
          },
        ]);
        const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
        const simulation = replay.circuit.createSimulation();
        let snapshot;
        for (let tick = 0; tick < 4; tick++) snapshot = simulation.step();
        expect(snapshot!.read(replay.network('output').id).get(selectedSignal)).toBe(10);
      };

      try {
        const exact = compile(false, keys[0]!);
        const operator = compile(true, keys[1]!);
        expect(exact.pipelineDiagnostics).toEqual([]);
        expect(operator.pipelineDiagnostics).toEqual([]);
        if (defaultSignal === undefined) {
          expect(exact.plan).toBeUndefined();
          expect(operator.plan).toBeUndefined();
        } else {
          expect(exact.plan?.producers).toHaveLength(3);
          expect(operator.plan?.producers).toHaveLength(3);
        }
        const parameters = listSourceCompilationParameters(operator);
        expect(parameters).toHaveLength(1);
        const original = structuredClone(sourceCompilationArtifact(operator));
        if (defaultSignal !== undefined) {
          expect(
            operator.plan?.producers.filter(({ kind }) => kind === 'arithmetic'),
          ).toMatchObject([
            { output: { kind: 'signal', signal: defaultSignal } },
            { output: { kind: 'signal', signal: defaultSignal } },
          ]);
        }

        const selectedSignal = signal('virtual', 'signal-B');
        assertBinding(exact, selectedSignal);
        assertBinding(operator, selectedSignal);
        assertBinding(operator, signal('fluid', 'water', 'rare'));
        if (defaultSignal !== undefined) {
          const parameter = parameters[0]!.parameter;
          const reset = bindSourceCompilationCircuit(operator);
          expect(reset.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
            { output: { kind: 'signal', signal: defaultSignal } },
            { output: { kind: 'signal', signal: defaultSignal } },
          ]);
          expect(() =>
            bindSourceCompilationCircuit(operator, [{ parameter, value: selectedSignal }]),
          ).not.toThrow();
        } else {
          expect(() => bindSourceCompilationCircuit(operator)).toThrowError(
            expect.objectContaining({ code: 'CP1002' }),
          );
        }
        expect(sourceCompilationArtifact(operator)).toEqual(original);
        expect(globals[keys[0]!]).toBe(1);
        expect(globals[keys[1]!]).toBe(1);
      } finally {
        keys.forEach((key, index) => {
          const prior = previous[index]!;
          if (prior.had) globals[key] = prior.value;
          else delete globals[key];
        });
      }
    },
  );

  test('uses operator .as(SignalParameter) directly in an unselected arithmetic chain', () => {
    const compilation = compileSourceProgram(
      {
        path: 'operator-as-bare-chain.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const result = Param.signal('Result');
const input = new Network(), output = new Network();
input += CC(4 * A);
output += (input[A] + 1).as(result) * 2;`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const selected = signal('virtual', 'signal-B');
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const bound = bindSourceCompilationCircuit(compilation, [{ parameter, value: selected }]);
    expect(bound.plan.producers).toHaveLength(3);
    expect(bound.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { output: { kind: 'signal', signal: selected } },
      { left: { kind: 'each' }, right: { kind: 'constant', value: 2 }, output: { kind: 'each' } },
    ]);
    const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
    const simulation = replay.circuit.createSimulation();
    let snapshot;
    for (let tick = 0; tick < 4; tick++) snapshot = simulation.step();
    expect(snapshot!.read(replay.network('output').id).get(selected)).toBe(10);
  });

  test.each(['as-before-at', 'at-before-as'])(
    'keeps .as(SignalParameter) on one Arithmetic handle through aliases and placement (%s)',
    (order) => {
      const positioned =
        order === 'as-before-at'
          ? '(input[A] + 1).as(channel).at(2, 3)'
          : '(input[A] + 1).at(2, 3).as(channel)';
      const text = `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Result');
const input = new Network();
const output = new Network();
input += CC(4 * A);
const first = ${positioned};
const alias = first.as(channel);
output += alias[channel] * 2;`;
      const compilation = compileSourceProgram(
        { path: `operator-as-placement-${order}.factorio.ts`, text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const parameter = listSourceCompilationParameters(compilation)[0]!;
      const selected = signal('item', 'iron-plate');
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: parameter.parameter, value: selected },
      ]);
      expect(bound.plan.producers).toHaveLength(3);
      const arithmetic = bound.plan.producers.filter(({ kind }) => kind === 'arithmetic');
      expect(arithmetic).toMatchObject([
        { output: { kind: 'signal', signal: selected } },
        {
          left: { kind: 'signal', signal: selected },
          output: { kind: 'signal', signal: selected },
        },
      ]);
      expect(bound.plan.entities[1]?.placement).toMatchObject({ x: 2, y: 3 });
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      const simulation = replay.circuit.createSimulation();
      let snapshot;
      for (let tick = 0; tick < 4; tick++) snapshot = simulation.step();
      expect(snapshot!.read(replay.network('output').id).get(selected)).toBe(10);
    },
  );

  test('rejects wrong-kind and conflicting concrete bindings for operator .as(SignalParameter)', () => {
    const wrongKindText = `const amount = Param.number('Amount', 5);
const A = Signal('virtual', 'signal-A');
const input = new Network();
const first = (input[A] + 1).as(amount);`;
    const wrongKind = compileSourceProgram(
      { path: 'operator-as-wrong-kind.factorio.ts', text: wrongKindText },
      parameterHost(),
    );
    expect(wrongKind.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2027',
        span: expect.objectContaining({
          start: wrongKindText.indexOf('(input[A] + 1).as(amount)'),
        }),
      }),
    ]);

    const conflictText = `const channel = Param.signal('Result', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
input += CC(4 * A);
const first = (input[A] + 1).as(channel);
output[B] += first;`;
    const conflict = compileSourceProgram(
      { path: 'operator-as-concrete-conflict.factorio.ts', text: conflictText },
      parameterHost(),
    );
    expect(conflict.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2023',
        span: expect.objectContaining({ start: conflictText.indexOf('output[B]') }),
      }),
    ]);

    const wrongArityText = `const channel = Param.signal('Result');
const A = Signal('virtual', 'signal-A');
const input = new Network();
(input[A] + 1).as(channel, A);`;
    const wrongArity = compileSourceProgram(
      { path: 'operator-as-wrong-arity.factorio.ts', text: wrongArityText },
      parameterHost(),
    );
    expect(wrongArity.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({
        code: 'CL1031',
        message: expect.stringContaining('requires exactly one output Signal'),
        span: expect.objectContaining({
          start: wrongArityText.indexOf('(input[A] + 1).as(channel, A)'),
        }),
      }),
    );

    const key = '__comblang_operator_as_foreign_parameter';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const previous = globals[key];
    globals[key] = createBlueprintParameterSession().signal('Foreign', {
      defaultValue: signal('virtual', 'signal-B'),
    });
    try {
      const foreignText = `const A = Signal('virtual', 'signal-A');
const input = new Network();
(input[A] + 1).as(globalThis.${key});`;
      const foreign = compileSourceProgram(
        { path: 'operator-as-foreign-parameter.factorio.ts', text: foreignText },
        parameterHost(),
      );
      expect(foreign.pipelineDiagnostics).toContainEqual(
        expect.objectContaining({
          code: 'RT2027',
          message: expect.stringContaining('current source parameter session'),
          span: expect.objectContaining({
            start: foreignText.indexOf('(input[A] + 1).as(globalThis.'),
          }),
        }),
      );
    } finally {
      if (had) globals[key] = previous;
      else delete globals[key];
    }

    const nonArithmeticText = `const channel = Param.signal('Result');
const A = Signal('virtual', 'signal-A');
const value = CC(1 * A);
value.as(channel);`;
    const nonArithmetic = compileSourceProgram(
      { path: 'operator-as-non-arithmetic.factorio.ts', text: nonArithmeticText },
      parameterHost(),
    );
    expect(nonArithmetic.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL1043' }),
    );
  });

  test('keeps .as(EACH) in the effective parameterized Arithmetic template and reset path', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const channel = Param.signal('Output', Signal('virtual', 'signal-C'));
const amount = Param.number('Amount', 5);
const input = CC(2 * A, 4 * B);
const output = new Network();
output += Arithmetic({ left: Each(input), operation: 'add', right: amount, output: channel }).as(EACH);`;
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      { path: 'parameterized-arithmetic-as-each.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 5 }, output: { kind: 'each' } },
    ]);
    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const amount = listSourceCompilationParameters(compilation).find(
      ({ label }) => label === 'Amount',
    )!;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: amount.parameter, value: 7 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    const arithmetic = (pair: typeof defaults) =>
      pair.plan.producers.find(({ kind }) => kind === 'arithmetic');

    expect(arithmetic(defaults)).toMatchObject({
      right: { kind: 'constant', value: 5 },
      output: { kind: 'each' },
    });
    expect(arithmetic(overridden)).toMatchObject({
      right: { kind: 'constant', value: 7 },
      output: { kind: 'each' },
    });
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);

    const simulated = (pair: typeof defaults) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const simulation = replay.circuit.createSimulation();
      simulation.step();
      return simulation.step().read(replay.network('output').id);
    };
    for (const [pair, expected] of [
      [defaults, [7, 9]],
      [overridden, [9, 11]],
      [reset, [7, 9]],
    ] as const) {
      const bus = simulated(pair);
      expect(bus.get(signal('virtual', 'signal-A'))).toBe(expected[0]);
      expect(bus.get(signal('virtual', 'signal-B'))).toBe(expected[1]);
    }
    expect(sourceExecutions).toBe(1);
  });

  test('binds a default-free Arithmetic output and numeric override without source re-execution', () => {
    const key = '__comblang_default_free_arithmetic_output_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `globalThis.${key} += 1;
const channel = Param.signal('Result');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: amount, output: channel });`;
    try {
      const compilation = compileSourceProgram(
        { path: 'default-free-arithmetic-output.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const original = structuredClone(sourceCompilationArtifact(compilation));
      const [channel, amount] = listSourceCompilationParameters(compilation);
      expect(() => bindSourceCompilationCircuit(compilation)).toThrowError(
        expect.objectContaining({ code: 'CP1002', span: channel!.source }),
      );
      for (const invalid of [11, { type: 'item', name: '' }, { type: 'invalid', name: 'x' }]) {
        expect(() =>
          bindSourceCompilationCircuit(compilation, [
            { parameter: channel!.parameter, value: invalid },
          ]),
        ).toThrowError(expect.objectContaining({ code: 'CP1000', span: channel!.source }));
        expect(sourceCompilationArtifact(compilation)).toEqual(original);
      }

      const replacement = signal('item', 'iron-plate', 'uncommon');
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: channel!.parameter, value: replacement },
        { parameter: amount!.parameter, value: 11 },
      ]);
      expect(bound.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
        kind: 'arithmetic',
        right: { kind: 'constant', value: 11 },
        output: { kind: 'signal', signal: replacement },
      });
      expect(
        bound.plan.entities.find(({ configuration }) => configuration?.mode === 'arithmetic'),
      ).toMatchObject({
        configuration: {
          mode: 'arithmetic',
          right: { kind: 'constant', value: 11 },
          output: { kind: 'signal', signal: replacement },
        },
      });
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      expect(
        replay.circuit.createSimulation().step().read(replay.network('output').id).get(replacement),
      ).toBe(13);
      const resetNumeric = bindSourceCompilationCircuit(compilation, [
        { parameter: channel!.parameter, value: signal('fluid', 'water', 'rare') },
      ]);
      const resetReplay = executeResolvedDirectPlan(
        resetNumeric.plan,
        resetNumeric.resolvedCircuit,
      );
      expect(
        resetReplay.circuit
          .createSimulation()
          .step()
          .read(resetReplay.network('output').id)
          .get(signal('fluid', 'water', 'rare')),
      ).toBe(7);
      expect(sourceCompilationArtifact(compilation)).toEqual(original);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('binds default-free Arithmetic reads while preserving inherited and overridden outputs', () => {
    const key = '__comblang_default_free_arithmetic_reads_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel');
const gain = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
const destination = new Network();
input += Constant({ sections: [{ filters: [{ signal: channel, value: 10 }] }] });
output += input[channel] * gain;
output += (input[channel] + 1).as(A);
destination[A] += input[channel] - 1;`;
    try {
      const compilation = compileSourceProgram(
        { path: 'default-free-arithmetic-reads.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const original = structuredClone(sourceCompilationArtifact(compilation));
      const [channel, gain] = listSourceCompilationParameters(compilation);
      expect(() => bindSourceCompilationCircuit(compilation)).toThrowError(
        expect.objectContaining({ code: 'CP1002', span: channel!.source }),
      );

      const firstSignal = signal('virtual', 'signal-B');
      const first = bindSourceCompilationCircuit(compilation, [
        { parameter: channel!.parameter, value: firstSignal },
        { parameter: gain!.parameter, value: 3 },
      ]);
      expect(first.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toMatchObject([
        {
          left: { kind: 'signal', signal: firstSignal },
          right: { kind: 'constant', value: 3 },
          output: { kind: 'signal', signal: firstSignal },
        },
        {
          left: { kind: 'signal', signal: firstSignal },
          right: { kind: 'constant', value: 1 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          left: { kind: 'signal', signal: firstSignal },
          operation: 'subtract',
          right: { kind: 'constant', value: 1 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
      ]);
      expect(first.plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(3);
      const firstReplay = executeResolvedDirectPlan(first.plan, first.resolvedCircuit);
      const firstSimulation = firstReplay.circuit.createSimulation();
      firstSimulation.step();
      const firstSnapshot = firstSimulation.step();
      const firstBus = firstSnapshot.read(firstReplay.network('output').id);
      expect(firstBus.get(firstSignal)).toBe(30);
      expect(firstBus.get(signal('virtual', 'signal-A'))).toBe(11);
      expect(
        firstSnapshot
          .read(firstReplay.network('destination').id)
          .get(signal('virtual', 'signal-A')),
      ).toBe(9);

      const secondSignal = signal('virtual', 'signal-C');
      const second = bindSourceCompilationCircuit(compilation, [
        { parameter: channel!.parameter, value: secondSignal },
        { parameter: gain!.parameter, value: 4 },
      ]);
      const secondReplay = executeResolvedDirectPlan(second.plan, second.resolvedCircuit);
      const secondSimulation = secondReplay.circuit.createSimulation();
      secondSimulation.step();
      const secondSnapshot = secondSimulation.step();
      const secondBus = secondSnapshot.read(secondReplay.network('output').id);
      expect(secondBus.get(secondSignal)).toBe(40);
      expect(secondBus.get(signal('virtual', 'signal-A'))).toBe(11);
      expect(
        secondSnapshot
          .read(secondReplay.network('destination').id)
          .get(signal('virtual', 'signal-A')),
      ).toBe(9);
      expect(sourceCompilationArtifact(compilation)).toEqual(original);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('keeps a parameterized right read in its noncommutative Arithmetic slot', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const channel = Param.signal('Right channel', Signal('virtual', 'signal-C'));
const input = new Network();
const output = new Network();
input += Constant({ sections: [{ filters: [
  { signal: A, value: 17 }, { signal: B, value: 9 }, { signal: Signal('virtual', 'signal-C'), value: 4 }
] }] });
output += Arithmetic({ left: input[B], operation: 'subtract', right: input[channel], output: A });`;
    const compilation = compileSourceProgram(
      { path: 'parameterized-arithmetic-right-read.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const channel = listSourceCompilationParameters(compilation)[0]!;
    for (const [rightSignal, expected] of [
      [signal('virtual', 'signal-C'), 5],
      [signal('virtual', 'signal-A'), -8],
    ] as const) {
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: channel.parameter, value: rightSignal },
      ]);
      expect(bound.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
        left: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        operation: 'subtract',
        right: { kind: 'signal', signal: rightSignal },
        output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
      });
      const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
      const simulation = replay.circuit.createSimulation();
      simulation.step();
      expect(
        simulation.step().read(replay.network('output').id).get(signal('virtual', 'signal-A')),
      ).toBe(expected);
    }
  });

  test('keeps nested parameterized reads and gives Each output priority over a symbolic left read', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const channel = Param.signal('Channel');
const input = new Network();
const perSignal = new Network();
const eachOutput = new Network();
const nestedOutput = new Network();
input += Constant({ sections: [{ filters: [
  { signal: A, value: 7 }, { signal: B, value: 4 }
] }] });
perSignal += Constant({ sections: [{ filters: [
  { signal: A, value: 2 }, { signal: B, value: 3 }
] }] });
eachOutput += input[channel] + perSignal;
nestedOutput += (input[channel] + 1) * 2;`;
    const compilation = compileSourceProgram(
      { path: 'parameterized-arithmetic-each-and-nested.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!;
    const chosen = signal('virtual', 'signal-B');
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: chosen },
    ]);
    const arithmetic = bound.plan.producers.filter(({ kind }) => kind === 'arithmetic');
    expect(arithmetic).toHaveLength(3);
    expect(arithmetic).toMatchObject([
      {
        left: { kind: 'signal', signal: chosen },
        right: { kind: 'each' },
        output: { kind: 'each' },
      },
      {
        left: { kind: 'signal', signal: chosen },
        right: { kind: 'constant', value: 1 },
        output: { kind: 'signal', signal: chosen },
      },
      {
        left: { kind: 'each' },
        right: { kind: 'constant', value: 2 },
        output: { kind: 'each' },
      },
    ]);
    const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
    const simulation = replay.circuit.createSimulation();
    simulation.step();
    simulation.step();
    simulation.step();
    const snapshot = simulation.step();
    const eachBus = snapshot.read(replay.network('eachOutput').id);
    const nestedBus = snapshot.read(replay.network('nestedOutput').id);
    expect(eachBus?.get(signal('virtual', 'signal-A'))).toBe(6);
    expect(eachBus?.get(chosen)).toBe(7);
    expect(nestedBus?.get(chosen)).toBe(10);
  });

  test('locates forged and cross-session Signal selections before they enter Arithmetic templates', () => {
    const globals = globalThis as Record<string, unknown>;
    const foreignKey = '__comblang_foreign_signal_selection__';
    const forgedKey = '__comblang_forged_signal_selection__';
    const hadForeign = Object.hasOwn(globals, foreignKey);
    const priorForeign = globals[foreignKey];
    const hadForged = Object.hasOwn(globals, forgedKey);
    const priorForged = globals[forgedKey];
    try {
      const foreignCompilation = compileSourceProgram(
        {
          path: 'foreign-selected-signal.factorio.ts',
          text: `const foreign = Param.signal('Foreign', Signal('virtual', 'signal-A'));
globalThis.${foreignKey} = foreign;`,
        },
        parameterHost(),
      );
      expect(foreignCompilation.pipelineDiagnostics).toEqual([]);
      globals[forgedKey] = Object.freeze({ kind: 'signal', type: 'virtual', name: 'signal-A' });
      for (const [key, path] of [
        [foreignKey, 'foreign-selected-signal-use.factorio.ts'],
        [forgedKey, 'forged-selected-signal-use.factorio.ts'],
      ] as const) {
        const text = `const input = new Network();
const output = new Network();
output += input[globalThis.${key}] + 1;`;
        const compilation = compileSourceProgram({ path, text }, parameterHost());
        expect(compilation.pipelineDiagnostics).toEqual([
          expect.objectContaining({ severity: 'error', span: expect.any(Object) }),
        ]);
        expect(compilation.plan).toBeUndefined();
      }
    } finally {
      if (hadForeign) globals[foreignKey] = priorForeign;
      else delete globals[foreignKey];
      if (hadForged) globals[forgedKey] = priorForged;
      else delete globals[forgedKey];
    }
  });

  test.each(['concrete', 'each', 'parameter'] as const)(
    'retains exact Arithmetic wildcard input rules for %s output',
    (mode) => {
      const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const channel = Param.signal('Result', Signal('virtual', 'signal-C'));
const input = CC(2 * A, 4 * B);
const output = new Network();
output += Arithmetic({ left: Each(input), operation: 'add', right: 5,
  output: ${mode === 'parameter' ? 'channel' : mode === 'each' ? 'Each' : "Signal('virtual', 'signal-C')"} });`;
      const compilation = compileSourceProgram(
        { path: 'each-arithmetic-output.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const pair = bindSourceCompilationCircuit(compilation);
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const simulation = replay.circuit.createSimulation();
      simulation.step();
      const result = simulation.step().read(replay.network('output').id);
      if (mode === 'each') {
        expect(result.get(signal('virtual', 'signal-A'))).toBe(7);
        expect(result.get(signal('virtual', 'signal-B'))).toBe(9);
      } else {
        expect(result.get(signal('virtual', 'signal-C'))).toBe(16);
      }
      expect(pair.plan.producers).toHaveLength(2);
      if (mode === 'parameter') {
        const bound = bindSourceCompilationCircuit(compilation, [
          {
            parameter: listSourceCompilationParameters(compilation)[0]!.parameter,
            value: signal('item', 'iron-plate', 'uncommon'),
          },
        ]);
        const rebound = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
        const next = rebound.circuit.createSimulation();
        next.step();
        expect(
          next
            .step()
            .read(rebound.network('output').id)
            .get(signal('item', 'iron-plate', 'uncommon')),
        ).toBe(16);
      }
    },
  );

  test('executes the literal documented Arithmetic output program and host binding example', () => {
    const page = readFileSync(
      new URL('../../../docs/native-objects-deciders-and-parameters.md', import.meta.url),
      'utf8',
    );
    const section = page.match(
      /### Arithmetic output Signal parameters([\s\S]*?)(?=\r?\n### )/,
    )?.[1];
    const examples = [...section!.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map((match) => match[1]!);
    expect(examples).toHaveLength(2);
    const compilation = compileSourceProgram(
      { path: 'documented-output.factorio.ts', text: examples[0]! },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const bound = Function(
      'compilation',
      'listSourceCompilationParameters',
      'bindSourceCompilationCircuit',
      `${examples[1]}\nreturn bound;`,
    )(compilation, listSourceCompilationParameters, bindSourceCompilationCircuit) as ReturnType<
      typeof bindSourceCompilationCircuit
    >;
    const replay = executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
    expect(
      replay.circuit
        .createSimulation()
        .step()
        .read(replay.network('output').id)
        .get(signal('item', 'iron-plate', 'uncommon')),
    ).toBe(13);
  });

  test.each([
    ["Param.number('Wrong', 5)", 'left: 2, right: 5, output: slot'],
    [
      "Param.signal('Result', Signal('virtual', 'signal-B'))",
      "left: slot, right: 5, output: Signal('virtual', 'signal-A')",
    ],
    [
      "Param.signal('Result', Signal('virtual', 'signal-B'))",
      "left: 2, right: slot, output: Signal('virtual', 'signal-A')",
    ],
  ])('rejects wrong-kind output or bare Signal operand: %s / %s', (declaration, fields) => {
    const text = `const slot = ${declaration};\nArithmetic({ ${fields}, operation: 'add' });`;
    const compilation = compileSourceProgram(
      { path: 'arithmetic-wrong-slot.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2027',
        span: {
          fileId: compilation.fileId,
          start: text.indexOf('Arithmetic'),
          end: text.length - 1,
        },
      }),
    ]);
    expect(compilation.plan).toBeUndefined();
  });

  test('binds Arithmetic output and numeric override atomically without rerun or physical/provenance changes', () => {
    const key = '__comblang_arithmetic_output_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `globalThis.${key} += 1;
const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
const amount = Param.number('Amount', 5);
function Make() { return Arithmetic({ left: 2, operation: 'add', right: amount, output: channel }).at(2, 3, 4); }
const device = Make();
const output = new Network<R>();
const mirror = new Network<G>();
device.to(output, mirror);`;
    try {
      const compilation = compileSourceProgram(
        { path: 'paired-arithmetic-output.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const original = structuredClone(sourceCompilationArtifact(compilation));
      const [channel, amount] = listSourceCompilationParameters(compilation);
      const replacement = signal('item', 'iron-plate', 'uncommon');
      const bindings = [
        { parameter: channel!.parameter, value: replacement },
        { parameter: amount!.parameter, value: 11 },
      ];
      const defaults = bindSourceCompilationCircuit(compilation);
      const bound = bindSourceCompilationCircuit(compilation, bindings);
      const foreignCompilation = compileSourceProgram(
        { path: 'foreign-binding.factorio.ts', text: text.replace(`globalThis.${key} += 1;`, '') },
        parameterHost(),
      );
      const foreignParameter = listSourceCompilationParameters(foreignCompilation)[0]!.parameter;
      expect(() =>
        bindSourceCompilationCircuit(compilation, [
          { parameter: foreignParameter, value: replacement },
        ]),
      ).toThrow('different parameter session');
      expect(() =>
        bindSourceCompilationCircuit(compilation, [
          { parameter: { ...channel!.parameter } as never, value: replacement },
        ]),
      ).toThrow('registered parameter handle');
      expect(() => bindSourceCompilationCircuit({ ...compilation }, bindings)).toThrow(
        'no host-local source parameter declarations',
      );
      expect(bindSourceCompilationCircuit(compilation, bindings)).toEqual(bound);
      expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
      expect(Object.isFrozen(bound.plan)).toBe(true);
      expect(Object.isFrozen(bound.resolvedCircuit)).toBe(true);
      expect(bound.plan.producers).toHaveLength(1);
      expect(bound.plan.entities).toHaveLength(1);
      expect(bound.plan.producers[0]).toEqual({
        ...defaults.plan.producers[0],
        right: { kind: 'constant', value: 11 },
        output: { kind: 'signal', signal: replacement },
      });
      expect(bound.plan.entities[0]).toEqual({
        ...defaults.plan.entities[0],
        configuration: {
          ...defaults.plan.entities[0]!.configuration,
          right: { kind: 'constant', value: 11 },
          output: { kind: 'signal', signal: replacement },
        },
      });
      const { producers: _dp, entities: _de, ...defaultPlanData } = defaults.plan;
      const { producers: _bp, entities: _be, ...boundPlanData } = bound.plan;
      expect(boundPlanData).toEqual(defaultPlanData);
      const { producers: _dirp, entities: _dire, ...defaultIrData } = defaults.resolvedCircuit.ir;
      const { producers: _birp, entities: _bire, ...boundIrData } = bound.resolvedCircuit.ir;
      expect(boundIrData).toEqual(defaultIrData);
      expect(bound.resolvedCircuit.ir.producers[0]).toEqual({
        ...defaults.resolvedCircuit.ir.producers[0],
        config: {
          ...defaults.resolvedCircuit.ir.producers[0]!.config,
          right: { kind: 'constant', value: 11 },
          output: { kind: 'signal', signal: replacement },
        },
      });
      expect(bound.resolvedCircuit.ir.entities[0]).toEqual({
        ...defaults.resolvedCircuit.ir.entities[0],
        configuration: {
          ...defaults.resolvedCircuit.ir.entities[0]!.configuration,
          right: { kind: 'constant', value: 11 },
          output: { kind: 'signal', signal: replacement },
        },
      });
      const defaultJson = generateBlueprintJson(defaults.resolvedCircuit.ir);
      const boundJson = generateBlueprintJson(bound.resolvedCircuit.ir);
      expect(boundJson.blueprint.wires).toEqual(defaultJson.blueprint.wires);
      expect(boundJson.blueprint.entities[0]).toEqual({
        ...defaultJson.blueprint.entities[0],
        control_behavior: {
          arithmetic_conditions: {
            first_constant: 2,
            operation: '+',
            second_constant: 11,
            output_signal: { name: 'iron-plate', quality: 'uncommon' },
          },
        },
      });
      for (const [pair, outputSignal, expected] of [
        [defaults, signal('virtual', 'signal-B'), 7],
        [bound, replacement, 13],
      ] as const) {
        const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
        const snapshot = replay.circuit.createSimulation().step();
        for (const network of ['output', 'mirror'])
          expect(snapshot.read(replay.network(network).id).get(outputSignal)).toBe(expected);
      }
      expect(() => executeResolvedDirectPlan(defaults.plan, bound.resolvedCircuit)).toThrow();
      for (const invalid of [
        11,
        null,
        { type: 'invalid', name: 'x' },
        { type: 'item', name: '' },
        { type: 'item', name: 'iron-plate', quality: 3 },
      ]) {
        let failure: unknown;
        try {
          bindSourceCompilationCircuit(compilation, [
            { parameter: amount!.parameter, value: 12 },
            { parameter: channel!.parameter, value: invalid },
          ]);
        } catch (error) {
          failure = error;
        }
        expect(failure).toMatchObject({ code: 'CP1000', span: channel!.source });
        expect(sourceCompilationArtifact(compilation)).toEqual(original);
        expect(bindSourceCompilationCircuit(compilation, bindings)).toEqual(bound);
      }
      let wildcardFailure: unknown;
      try {
        bindSourceCompilationCircuit(compilation, [
          { parameter: amount!.parameter, value: 12 },
          { parameter: channel!.parameter, value: { type: 'virtual', name: 'signal-each' } },
        ]);
      } catch (error) {
        wildcardFailure = error;
      }
      expect(wildcardFailure).toMatchObject({
        code: 'CP1000',
        path: '$.entries[0].output.signal.name',
        span: channel!.source,
      });
      expect(sourceCompilationArtifact(compilation)).toEqual(original);
      expect(bindSourceCompilationCircuit(compilation, bindings)).toEqual(bound);
      const cloned = structuredClone(sourceCompilationArtifact(compilation));
      expectConcreteDataTree([cloned.plan, cloned.resolvedCircuit]);
      expect(cloned.plan).toEqual(original.plan);
      expect(cloned.resolvedCircuit).toEqual(original.resolvedCircuit);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('rejects foreign, copied and structural Signal output handles at the exact Arithmetic use', () => {
    const key = '__comblang_arithmetic_output_handle';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    const foreign = createBlueprintParameterSession().signal('foreign', {
      defaultValue: signal('virtual', 'signal-B'),
    });
    try {
      for (const candidate of [
        foreign,
        { ...foreign },
        { kind: 'signal', label: 'lookalike', defaultValue: signal('virtual', 'signal-B') },
      ]) {
        globals[key] = candidate;
        const text = `const local = Param.signal('Local', Signal('virtual', 'signal-A'));
Arithmetic({ left: 2, operation: 'add', right: 5, output: globalThis.${key} });`;
        const compilation = compileSourceProgram(
          { path: 'foreign-output.factorio.ts', text },
          parameterHost(),
        );
        expect(compilation.pipelineDiagnostics).toEqual([
          expect.objectContaining({
            code: 'RT2027',
            message: expect.stringContaining(
              candidate === foreign
                ? 'different parameter session'
                : 'unregistered parameter-like object',
            ),
            span: {
              fileId: compilation.fileId,
              start: text.indexOf('Arithmetic'),
              end: text.length - 1,
            },
          }),
        ]);
        expect(compilation.plan).toBeUndefined();
      }
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('rolls back Signal-output templates and hardware after caught construction and failed instance', () => {
    const text = `const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
const wrong = Param.number('Wrong', 5);
function Broken() {
  const device = Arithmetic({ left: 2, operation: 'add', right: 5, output: channel });
  const sink = new Network(); sink += device;
  Arithmetic({ left: 2, operation: 'add', right: 5, output: wrong });
}
try { t.instantiate(Broken); } catch {}
try { Arithmetic({ left: 2, operation: 'add', right: 5, output: wrong }); } catch {}
const device = Arithmetic({ left: 2, operation: 'add', right: 5, output: channel });
const output = new Network(); output += device;`;
    const environment = parameterHost();
    const captured = executeElaborationProgramWithParameters(
      transformElaborationModule(
        parseFile({ path: 'arithmetic-output-rollback.factorio.ts', text }),
        { testContextName: 't' },
      ),
      environment,
    );
    expect(captured.plan.producers).toHaveLength(1);
    expect(captured.plan.entities).toHaveLength(1);
    expect(captured.plan.entities[0]!.ordinal).toBe(1);
    expect(captured.plan.debugInstances).toEqual([]);
    expect(captured.arithmeticTemplates).toHaveLength(1);
    const execution = tryElaborateDirectPlan(
      captured.plan,
      environment.trustedEntityReplayContext,
    ).execution!;
    const bound = bindCapturedSourceConfigurationTemplates(captured, execution, [
      { parameter: captured.parameters[0]!.handle, value: signal('item', 'iron-plate') },
    ]);
    expect(bound.producers[0]!.config).toMatchObject({
      output: { kind: 'signal', signal: signal('item', 'iron-plate') },
    });
  });

  test.each([
    "Param.signal('Bad', { type: 'virtual', name: '' })",
    "Param.signal('Bad', { type: 'bad', name: 'x' })",
  ])('invalid Signal default retains declaration context: %s', (declaration) => {
    const text = `const channel = ${declaration};\nArithmetic({ left: 2, operation: 'add', right: 5, output: channel });`;
    const compilation = compileSourceProgram(
      { path: 'invalid-output-default.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'EX1001',
        span: {
          fileId: compilation.fileId,
          start: text.indexOf('Param.signal'),
          end: text.indexOf(';'),
        },
      }),
    ]);
    expect(compilation.plan).toBeUndefined();
  });

  test.each([
    "Signal('virtual', 'signal-A\\u0000bad')",
    "Signal('virtual', 'signal-A', 'rare\\u0000bad')",
  ])('rejects NUL in a Signal parameter default at the failing call: %s', (expression) => {
    const text = `const channel = Param.signal('Bad', ${expression});`;
    const compilation = compileSourceProgram(
      { path: 'nul-output-default.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'EX1001',
        message: expect.stringMatching(/NUL/i),
        span: {
          fileId: compilation.fileId,
          start: text.indexOf(expression),
          end: text.indexOf(expression) + expression.length,
        },
      }),
    ]);
    expect(compilation.plan).toBeUndefined();
  });

  test.each(['signal-each', 'signal-anything', 'signal-everything'])(
    'rejects wildcard-domain Signal %s as a source parameter default at the constructor call',
    (name) => {
      const expression = `Signal('virtual', '${name}', 'legendary')`;
      const text = `const channel = Param.signal('Bad', ${expression});`;
      const compilation = compileSourceProgram(
        { path: 'wildcard-output-default.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({
          code: 'EX1001',
          message: expect.stringContaining('wildcard domain'),
          span: {
            fileId: compilation.fileId,
            start: text.indexOf(expression),
            end: text.indexOf(expression) + expression.length,
          },
        }),
      ]);
      expect(compilation.plan).toBeUndefined();
      expect(compilation.resolvedCircuit).toBeUndefined();
    },
  );

  test('rejects a concrete wildcard-domain Arithmetic input at the Signal call', () => {
    const expression = "Signal('virtual', 'signal-each')";
    const text = `const input = new Network();
const output = new Network();
output += Arithmetic({ left: input[${expression}], operation: 'add', right: 5,
  output: Signal('virtual', 'signal-C') });`;
    const compilation = compileSourceProgram(
      { path: 'wildcard-arithmetic-input.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'EX1001',
        message: expect.stringContaining('wildcard domain'),
        span: {
          fileId: compilation.fileId,
          start: text.indexOf(expression),
          end: text.indexOf(expression) + expression.length,
        },
      }),
    ]);
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test.each(['signal-anything', 'signal-everything'])(
    'rejects concrete Decider condition %s at the Signal call',
    (name) => {
      const expression = `Signal('virtual', '${name}')`;
      const text = `const input = new Network();
const output = new Network();
output += Decider({ condition: input[${expression}] > 0, outputs: [input[Signal('virtual', 'signal-A')]] });`;
      const compilation = compileSourceProgram(
        { path: 'wildcard-decider-condition.factorio.ts', text },
        parameterHost(),
      );

      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({
          code: 'EX1001',
          message: expect.stringContaining('wildcard domain'),
          span: {
            fileId: compilation.fileId,
            start: text.indexOf(expression),
            end: text.indexOf(expression) + expression.length,
          },
        }),
      ]);
      expect(compilation.plan).toBeUndefined();
      expect(compilation.resolvedCircuit).toBeUndefined();
    },
  );

  test.each([
    'const input = new Network(); input[channel] += CC(1 * A);',
    'const input = new Network(); input + channel;',
    'const input = new Network(); IF(input[A] > 0, channel);',
    'const input = new Network(); when(input[A] > 0).then(channel);',
    'const input = new Network(); input[channel] > 0;',
    `const input = new Network();
const output = new Network();
output[input[channel].signal];`,
    `const recipe = Param.signal('Recipe');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: recipe.ingredient(input[channel]).signal, value: 1 }
] }] });`,
    `const input = new Network();
const producer = Arithmetic({ left: 1, operation: 'add', right: 2, output: A });
producer.to(input[channel]);`,
  ])('does not widen unrelated source Signal parameter use: %s', (use) => {
    const text = `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
${use}`;
    const compilation = compileSourceProgram(
      { path: 'unsupported-output-context.factorio.ts', text },
      parameterHost(),
    );
    const errors = compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.span).toMatchObject({ fileId: compilation.fileId });
    expect(compilation.plan).toBeUndefined();
  });

  test('evaluates metadata once after label/default and keeps formulas independent of concrete binding', () => {
    const text = `const order = [];
function label() { order.push('label'); return 'Amount'; }
function value() { order.push('default'); return 5; }
const options = { formula: ' unknown(x) + ( ', variable: 'x', dependent: true };
function metadata() { order.push('metadata'); return options; }
const amount = Param.number(label(), value(), metadata());
if (order.join(',') !== 'label,default,metadata') throw new Error('wrong evaluation order');
options.formula = 'mutated';
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: amount, output: Signal('virtual', 'signal-A') });`;
    const compilation = compileSourceProgram(
      { path: 'numeric-metadata.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declarations = listSourceCompilationParameters(compilation);
    expect(declarations[0]).toMatchObject({
      defaultValue: 5,
      metadata: { variable: 'x', formula: ' unknown(x) + ( ', dependent: true },
    });
    expect(Object.isFrozen(declarations[0]!.metadata)).toBe(true);
    const start = text.indexOf('Param.number');
    expect(declarations[0]!.source).toEqual({
      fileId: compilation.fileId,
      start,
      end: start + 'Param.number(label(), value(), metadata())'.length,
    });
    const defaults = bindSourceCompilationCircuit(compilation);
    const override = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: 12 },
    ]);
    for (const [pair, expected] of [
      [defaults, 7],
      [override, 14],
    ] as const) {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      expect(
        replay.circuit
          .createSimulation()
          .step()
          .read(replay.network('output').id)
          .get(signal('virtual', 'signal-A')),
      ).toBe(expected);
      expect(pair.plan.networks).toEqual(defaults.plan.networks);
      expect(pair.plan.entities.map(({ id }) => id)).toEqual(
        defaults.plan.entities.map(({ id }) => id),
      );
    }
    const artifact = sourceCompilationArtifact(compilation);
    expect(artifact).not.toHaveProperty('parameters');
    expect(JSON.stringify([artifact.plan, artifact.resolvedCircuit])).not.toContain('unknown(x)');
  });

  test.each([
    ['{ variable: undefined }', '$.metadata.variable'],
    ['{ formula: 7 }', '$.metadata.formula'],
    ['{ dependent: null }', '$.metadata.dependent'],
    ['{ future: true }', '$.metadata.future'],
    ['null', '$.metadata'],
    ['[]', '$.metadata'],
  ])('reports invalid numeric metadata at the declaration: %s', (metadata, path) => {
    const text = `const amount = Param.number('Amount', 5, ${metadata});`;
    const compilation = compileSourceProgram({ path: 'invalid-numeric-metadata.ts', text });
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'CP1000',
        message: expect.stringContaining(path),
        span: {
          fileId: compilation.fileId,
          start: text.indexOf('Param.number'),
          end: text.length - 1,
        },
      }),
    ]);
  });

  test('rejects metadata accessors without executing them and retains opaque parameter views', () => {
    const text = `let reads = 0;
const metadata = Object.defineProperty({}, 'formula', { enumerable: true, get() { reads += 1; return 'x'; } });
try { Param.number('N', 5, metadata); } catch {}
if (reads !== 0) throw new Error('getter executed');`;
    const compilation = compileSourceProgram({ path: 'metadata-getter.ts', text });
    expect(compilation.pipelineDiagnostics[0]).toMatchObject({
      code: 'CP1000',
      message: expect.stringContaining('$.metadata.formula'),
    });
    for (const read of [
      'amount.metadata;',
      "amount['formula'];",
      "Object.getOwnPropertyDescriptor(amount, 'metadata');",
      'Reflect.ownKeys(amount);',
      '({ ...amount });',
    ]) {
      const escaped = compileSourceProgram({
        path: 'metadata-escape.ts',
        text: `const amount = Param.number('N', 5, { formula: 'x' }); ${read}`,
      });
      expect(escaped.pipelineDiagnostics[0]?.code, read).toMatch(/^(CP1001|RT2029)$/);
    }
    const bypass = transformElaborationModule(
      parseFile({
        path: 'signal-metadata-bypass.ts',
        text: "Param.signal('S', Signal('signal-A'), { formula: 'x' });",
      }),
    );
    expect(() => executeElaborationProgramWithParameters(bypass)).toThrowError(
      expect.objectContaining({ code: 'CP1000' }),
    );
  });

  test('keeps a bound circuit paired with a replayable concrete plan', () => {
    const compilation = compileSourceProgram(
      {
        path: 'paired-source-parameter.factorio.ts',
        text: `const amount = Param.number('Amount', 5);
const output = new Network();
const arithmetic = Arithmetic({
  left: 2,
  operation: 'add',
  right: amount,
  output: Signal('virtual', 'signal-A'),
});
output += arithmetic;`,
      },
      parameterHost(),
    );
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const boundIr = bindSourceCompilationParameters(compilation, [{ parameter, value: 12 }]);

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(() =>
      executeResolvedDirectPlan(
        compilation.plan!,
        canonicalResolvedCircuit(compilation.resolvedCircuit, compilation.plan, boundIr),
      ),
    ).toThrow(/Producer/);

    const pair = bindSourceCompilationCircuit(compilation, [{ parameter, value: 12 }]);
    const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);

    expect(pair.plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      right: { kind: 'constant', value: 12 },
    });
    expect(
      replay.circuit
        .createSimulation()
        .step()
        .read(replay.network('output').id)
        .get(signal('virtual', 'signal-A')),
    ).toBe(14);
  });

  test('keeps repeated and failed pair binds atomic to one host compilation', () => {
    let sourceExecutions = 0;
    const file = {
      path: 'paired-binding-ownership.factorio.ts',
      text: `const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({
  left: 2,
  operation: 'add',
  right: amount,
  output: Signal('virtual', 'signal-A'),
});`,
    };
    const compilation = compileSourceProgram(file, parameterHost(), [], (stage) => {
      if (stage === 'execute') sourceExecutions += 1;
    });
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const originalPlan = compilation.plan;
    const originalResolvedCircuit = compilation.resolvedCircuit;
    const first = bindSourceCompilationCircuit(compilation, [{ parameter, value: 8 }]);
    const second = bindSourceCompilationCircuit(compilation, [{ parameter, value: 13 }]);

    expect(first.plan.producers[0]).toMatchObject({ right: { kind: 'constant', value: 8 } });
    expect(second.plan.producers[0]).toMatchObject({ right: { kind: 'constant', value: 13 } });
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.plan)).toBe(true);
    expect(Object.isFrozen(first.resolvedCircuit)).toBe(true);
    expect(Object.isFrozen(first.resolvedCircuit.ir.producers[0])).toBe(true);
    expect(sourceExecutions).toBe(1);

    expect(() =>
      bindSourceCompilationCircuit(compilation, [
        { parameter, value: Number.MAX_SAFE_INTEGER + 1 },
      ]),
    ).toThrow();
    expect(first.plan.producers[0]).toMatchObject({ right: { kind: 'constant', value: 8 } });
    expect(compilation.plan).toBe(originalPlan);
    expect(compilation.resolvedCircuit).toBe(originalResolvedCircuit);
    expect(bindSourceCompilationCircuit(compilation).plan).toEqual(originalPlan);

    const foreign = compileSourceProgram(file, parameterHost());
    const foreignParameter = listSourceCompilationParameters(foreign)[0]!.parameter;
    expect(() =>
      bindSourceCompilationCircuit(compilation, [{ parameter: foreignParameter, value: 2 }]),
    ).toThrow('parameter belongs to a different parameter session');
    const copiedCompilation = { ...compilation } as LocalSourceCompilation;
    expect(() => bindSourceCompilationCircuit(copiedCompilation)).toThrow(
      'Compilation has no host-local source parameter declarations',
    );
    expect(compilation.plan?.context).toEqual(compilation.resolvedCircuit?.ir.context);
    expect(sourceExecutions).toBe(1);
  });

  test('materializes exact Arithmetic and Constant configs without changing physical identity', () => {
    const compilation = compileSourceProgram(
      {
        path: 'paired-arithmetic-constant.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5);
const channel = Param.signal('Channel', Signal('virtual', 'signal-C'));
const input = new Network();
const output = new Network();
const arithmetic = Arithmetic({ left: input[A], operation: 'add', right: amount, output: B });
const constant = Constant({
  isOn: true,
  sections: [
    { active: true, multiplier: 0.5, filters: [{ signal: channel, value: amount }] },
    { active: false, group: 'backup', multiplier: 3, filters: [{ signal: A, value: 4 }] },
  ],
});
output += arithmetic;
output += constant;
output += CC(2 * A);`,
      },
      parameterHost(),
    );
    const declarations = listSourceCompilationParameters(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: 11 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
    ]);
    const reset = bindSourceCompilationCircuit(compilation);

    expect(overridden.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
      kind: 'arithmetic',
      right: { kind: 'constant', value: 11 },
    });
    expect(
      overridden.plan.producers.find(
        (producer) => producer.kind === 'constant' && 'configuration' in producer,
      ),
    ).toMatchObject({
      kind: 'constant',
      configuration: {
        isOn: true,
        sections: [
          {
            active: true,
            multiplier: 0.5,
            filters: [{ signal: { type: 'virtual', name: 'signal-D' }, value: 11 }],
          },
          {
            active: false,
            group: 'backup',
            multiplier: 3,
            filters: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 4 }],
          },
        ],
      },
    });
    expect(overridden.plan.producers[2]).toEqual(defaults.plan.producers[2]);
    expect(reset.plan).toEqual(defaults.plan);
    expect(reset.resolvedCircuit).toEqual(defaults.resolvedCircuit);
    expect(overridden.plan.networks.map(({ name }) => name)).toEqual(
      defaults.plan.networks.map(({ name }) => name),
    );
    expect(overridden.resolvedCircuit.ir.networks.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.networks.map(({ id }) => id),
    );
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(overridden.resolvedCircuit.ir.entities.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.entities.map(({ id }) => id),
    );
    for (const producer of overridden.plan.producers) {
      if (producer.entityId === undefined) continue;
      const linkedEntity = overridden.resolvedCircuit.ir.entities.find(
        ({ id }) => id === producer.entityId,
      );
      expect(linkedEntity?.configuration?.mode).toBe(producer.kind);
    }
    expect(JSON.stringify(overridden)).not.toMatch(
      /Amount|Channel|declareBlueprint|BlueprintParameter|configurationTemplate/i,
    );
  });

  test('reserves Param and compiles exact supported defaults into a concrete plan', () => {
    const parsed = parseFile({ path: 'source-parameters.factorio.ts', text: source });
    expect(reservedDslValueNames.has('Param')).toBe(true);
    expect(validateDslSemantics(parsed)).toEqual([]);

    const compilation = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers.map(({ kind }) => kind)).toEqual([
      'arithmetic',
      'constant',
      'decider',
    ]);
    expect(compilation.plan?.entities).toHaveLength(3);
    expect(compilation.plan?.producers.every(({ entityId }) => entityId !== undefined)).toBe(true);
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(3);
    expect(JSON.stringify(compilation.plan)).not.toContain('Amount');
    expect(JSON.stringify(compilation.plan)).not.toContain('Channel');
    expect(compilation.plan?.producers.find(({ kind }) => kind === 'constant')).toMatchObject({
      configuration: {
        sections: [{ filters: [{ signal: { type: 'virtual', name: 'signal-C' }, value: 5 }] }],
      },
    });
  });

  test('preserves source-view identity through aliases and ordinary containers', () => {
    const compilation = compileSourceProgram(
      {
        path: 'parameter-view-aliases.factorio.ts',
        text: `const amount = Param.number('Amount', 5);
const alias = amount;
const box = { values: [alias] };
const input = new Network();
const output = new Network();
const arithmetic = Arithmetic({
  left: input[Signal('virtual', 'signal-A')],
  operation: 'add',
  right: box.values[0],
  output: Signal('virtual', 'signal-B'),
});
output += arithmetic;`,
      },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 5 } },
    ]);
    expect(listSourceCompilationParameters(compilation)).toMatchObject([
      { kind: 'number', label: 'Amount', defaultValue: 5 },
    ]);
  });

  test('keeps the escaped source view distinct from the host-listed handle', () => {
    const key = Symbol.for('comblang.test.source-parameter-view');
    const globalRecord = globalThis as Record<PropertyKey, unknown>;
    const hadPriorValue = Object.hasOwn(globalRecord, key);
    const priorValue = globalRecord[key];
    try {
      const compilation = compileSourceProgram(
        {
          path: 'parameter-view-host-boundary.factorio.ts',
          text: `const amount = Param.number('Amount', 5);
globalThis[Symbol.for('comblang.test.source-parameter-view')] = amount;
const input = new Network();
const output = new Network();
const arithmetic = Arithmetic({
  left: input[Signal('virtual', 'signal-A')],
  operation: 'add',
  right: amount,
  output: Signal('virtual', 'signal-B'),
});
output += arithmetic;`,
        },
        parameterHost(),
      );
      const sourceView = globalRecord[key] as object;
      const hostHandle = listSourceCompilationParameters(compilation)[0]!.parameter;

      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(Object.is(sourceView, hostHandle)).toBe(false);
      expect(canonicalBlueprintParameterHandle(sourceView)).toBe(hostHandle);
      expect(findBlueprintParameterHandle(sourceView)).toMatchObject({
        kind: 'number',
        label: 'Amount',
        defaultValue: 5,
      });
      expect(() => Reflect.ownKeys(sourceView)).toThrowError(
        expect.objectContaining({ code: 'CP1001' }),
      );
      expect(
        bindSourceCompilationParameters(compilation, [
          { parameter: sourceView as never, value: 9 },
        ]).producers.find(({ kind }) => kind === 'arithmetic'),
      ).toMatchObject({ kind: 'arithmetic', config: { right: { kind: 'constant', value: 9 } } });
      const artifact = sourceCompilationArtifact(compilation);
      expect(artifact).not.toHaveProperty('parameters');
      expect(JSON.stringify(artifact.plan)).not.toContain('Amount');
      expect(JSON.stringify(artifact.resolvedCircuit)).not.toContain('Amount');
    } finally {
      if (!hadPriorValue) delete globalRecord[key];
      else globalRecord[key] = priorValue;
    }
  });

  test('lists host-local declarations and atomically binds them into a fresh concrete NCIR', () => {
    const compilation = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );
    const declarations = listSourceCompilationParameters(compilation);

    expect(
      declarations.map(({ kind, label, defaultValue }) => ({ kind, label, defaultValue })),
    ).toEqual([
      { kind: 'number', label: 'Amount', defaultValue: 5 },
      { kind: 'signal', label: 'Channel', defaultValue: { type: 'virtual', name: 'signal-C' } },
    ]);

    const bound = bindSourceCompilationParameters(compilation, [
      { parameter: declarations[0]!.parameter, value: 12 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
    ]);

    expect(bound).not.toBe(compilation.execution?.circuit.ir);
    expect(bound.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
      config: { right: { kind: 'constant', value: 12 } },
    });
    expect(bound.producers.find(({ kind }) => kind === 'constant')).toMatchObject({
      config: {
        configuration: {
          sections: [{ filters: [{ signal: { type: 'virtual', name: 'signal-D' }, value: 12 }] }],
        },
      },
    });
    expect(bound.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      config: {
        condition: {
          kind: 'compare',
          right: { kind: 'constant', value: 12 },
        },
      },
    });
    expect(compilation.execution?.circuit.ir.producers).not.toEqual(bound.producers);
  });

  test('keeps nominal handles, templates and host binding state out of the artifact', () => {
    const compilation = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );
    const artifact = sourceCompilationArtifact(compilation);

    expect(structuredClone(artifact)).toEqual(artifact);
    expect(artifact).not.toHaveProperty('parameters');
    expect(artifact).not.toHaveProperty('parameterTemplates');
    expect(artifact).not.toHaveProperty('session');
    expect(artifact).not.toHaveProperty('elaborationJavaScript');
    expect(JSON.stringify(artifact)).not.toContain('declareBlueprint');
    expect(artifact.plan?.producers.some(({ kind }) => kind === 'constant')).toBe(true);
    expect('execution' in artifact).toBe(false);
  });

  test('retains parameter-free output and rejects invalid declarations with source spans', () => {
    const parameterFreeSource = {
      path: 'parameter-free.factorio.ts',
      text: "const A = Signal('virtual', 'signal-A'); const output = new Network(); output += CC(2 * A);",
    };
    const parameterFree = compileSourceProgram(parameterFreeSource);
    const ordinarySource = parameterFree.elaborationJavaScript;
    expect(listSourceCompilationParameters(parameterFree)).toEqual([]);
    expect(JSON.stringify(sourceCompilationArtifact(parameterFree))).not.toContain('parameters');
    expect(ordinarySource).not.toContain('declareBlueprint');
    const directPlan = canonicalDirectPlan(
      executeElaborationProgram(transformElaborationModule(parseFile(parameterFreeSource))),
    );
    expect(parameterFree.plan).toEqual(directPlan);
    expect(parameterFree.plan?.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 2 }],
      },
    ]);
    expect(parameterFree.resolvedCircuit).toEqual(
      tryElaborateDirectPlan(directPlan).resolvedCircuit,
    );
    const incidentalRuntimeName = compileSourceProgram({
      path: 'incidental-runtime-name.factorio.ts',
      text: 'const declareBlueprintNumberParameter = 5; const output = new Network();',
    });
    expect(listSourceCompilationParameters(incidentalRuntimeName)).toEqual([]);
    expect(sourceCompilationArtifact(incidentalRuntimeName)).toHaveProperty(
      'elaborationJavaScript',
    );

    for (const invalid of [
      `Param.number('too many', 1, 2);`,
      `Param.unknown('not supported', 1);`,
      `Param.number('invalid default', NaN);`,
      `Param.number('wrong default kind', '5');`,
      `Param.signal('forged default', { type: 'virtual', name: 'signal-A' });`,
    ]) {
      const compilation = compileSourceProgram({
        path: 'invalid-parameter.factorio.ts',
        text: invalid,
      });
      expect(compilation.pipelineDiagnostics).toEqual([
        expect.objectContaining({
          code: expect.stringMatching(/^(CL1050|CP1000|EX1001)$/),
          severity: 'error',
          span: expect.any(Object),
        }),
      ]);
    }
  });

  test.each([
    [
      'a derived right operand',
      `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network(), output = new Network();
input += CC(3 * A);
const scaled = (amount + 1) * 2;
output += Arithmetic({ left: input[A], operation: 'add', right: scaled, output: A });`,
      12,
      20,
      'right',
    ],
    [
      'a derived left operand',
      `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network(), output = new Network();
input += CC(3 * A);
const offset = amount + 1;
output += Arithmetic({ left: offset, operation: 'add', right: input[A], output: A });`,
      6,
      10,
      'left',
    ],
    [
      'symbolic unary negation with subtraction',
      `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network(), output = new Network();
input += CC(3 * A);
const negative = -amount;
output += Arithmetic({ left: input[A], operation: 'subtract', right: negative, output: A });`,
      -5,
      -9,
      'right',
    ],
  ] as const)(
    'captures %s in an exact Arithmetic slot',
    (_label, text, defaultValue, overrideValue, side) => {
      const compilation = compileSourceProgram(
        { path: 'source-numeric-expression.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.plan?.producers).toHaveLength(2);
      expect(compilation.plan?.entities).toHaveLength(2);
      expect(compilation.plan?.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
        [side]: { kind: 'constant', value: defaultValue },
      });
      const amount = listSourceCompilationParameters(compilation).find(
        ({ kind }) => kind === 'number',
      );
      expect(amount).toBeDefined();
      const bound = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 9 },
      ]);
      expect(bound.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
        [side]: { kind: 'constant', value: overrideValue },
      });
    },
  );

  test('reuses opaque numeric expression DAGs across operands, locals, functions and arrays', () => {
    const text = `const amount = Param.number('Amount', 5);
const factor = Param.number('Factor', 2);
const shifted = amount + 1;
const reversed = 1 + amount;
const product = amount * factor;
const shared = shifted + product;
const values = [{ value: shared }];
function selected() { return values; }
const output = new Network();
output += Arithmetic({ left: reversed, operation: 'add', right: selected()[0].value, output: Signal('virtual', 'signal-A') });`;
    const compilation = compileSourceProgram(
      { path: 'reused-source-numeric-expression.factorio.ts', text },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toHaveLength(1);
    expect(compilation.plan?.entities).toHaveLength(1);
    expect(compilation.plan?.producers[0]).toMatchObject({
      kind: 'arithmetic',
      left: { kind: 'constant', value: 6 },
      right: { kind: 'constant', value: 16 },
    });
    const parameters = listSourceCompilationParameters(compilation);
    const bound = bindSourceCompilationCircuit(compilation, [
      { parameter: parameters[0]!.parameter, value: 9 },
      { parameter: parameters[1]!.parameter, value: 3 },
    ]);
    expect(bound.plan.producers[0]).toMatchObject({
      left: { kind: 'constant', value: 10 },
      right: { kind: 'constant', value: 37 },
    });
  });

  test('binds source expressions as full snapshots without rerun or topology changes', () => {
    const key = '__comblang_source_numeric_expression_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `globalThis.${key} += 1;
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network(), output = new Network();
input += CC(3 * A);
const scaled = (amount + 1) * 2;
output += Arithmetic({ left: input[A], operation: 'add', right: scaled, output: A });`;
    try {
      const compilation = compileSourceProgram(
        { path: 'bound-source-numeric-expression.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
      const amount = listSourceCompilationParameters(compilation)[0]!.parameter;
      const defaults = bindSourceCompilationCircuit(compilation);
      const overridden = bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 9 },
      ]);
      const reset = bindSourceCompilationCircuit(compilation, []);
      const fullSnapshot = bindSourceCompilationCircuit(compilation, [
        { parameter: amount, value: 7 },
      ]);
      const defaultSnapshot = structuredClone(defaults);
      const overriddenSnapshot = structuredClone(overridden);

      const rightConstant = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
        const arithmetic = generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities.find(
          ({ name }) => name === 'arithmetic-combinator',
        );
        return (
          arithmetic!.control_behavior as {
            arithmetic_conditions: { second_constant: number };
          }
        ).arithmetic_conditions.second_constant;
      };
      expect(rightConstant(defaults)).toBe(12);
      expect(rightConstant(overridden)).toBe(20);
      expect(rightConstant(reset)).toBe(12);
      expect(rightConstant(fullSnapshot)).toBe(16);
      expect(defaults.plan.entities).toHaveLength(2);
      expect(overridden.plan.entities).toHaveLength(2);

      const readings = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
        const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
        const testSession = replay.createTestSession();
        const output = replay.network('output');
        return [0, 1, 2].map(() => {
          const result = testSession.read(output).get(signal('virtual', 'signal-A')) ?? 0;
          testSession.tick();
          return result;
        });
      };
      expect(readings(defaults)).toEqual([0, 12, 15]);
      expect(readings(overridden)).toEqual([0, 20, 23]);
      expect(readings(reset)).toEqual([0, 12, 15]);

      const topology = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => ({
        networks: pair.resolvedCircuit.ir.networks,
        entities: pair.resolvedCircuit.ir.entities.map(
          ({ id, profile, prototypeName, placement, connectorBindings, ordinal, provenance }) => ({
            id,
            profile,
            prototypeName,
            placement,
            connectorBindings,
            ordinal,
            provenance,
          }),
        ),
        wires: generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.wires,
        producers: pair.plan.producers.map(({ kind, entityId, destinations, placement }) => ({
          kind,
          entityId,
          destinations,
          placement,
        })),
      });
      expect(topology(overridden)).toEqual(topology(defaults));
      expect(topology(reset)).toEqual(topology(defaults));
      expect(topology(fullSnapshot)).toEqual(topology(defaults));

      expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
      expect(bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 9 }])).toEqual(
        overridden,
      );
      expect(defaults).toEqual(defaultSnapshot);
      expect(overridden).toEqual(overriddenSnapshot);
      expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
      expect(globals[key]).toBe(1);
      expect(() =>
        bindSourceCompilationCircuit(compilation, [{ parameter: amount, value: 5.25 }]),
      ).toThrow();
      expect(defaults).toEqual(defaultSnapshot);
      expect(overridden).toEqual(overriddenSnapshot);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('binds direct Constant expression counts as full defaults, overrides and resets', () => {
    const runsKey = '__comblang_constant_numeric_expression_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, runsKey);
    const before = globals[runsKey];
    globals[runsKey] = 0;
    const text = `globalThis.${runsKey} += 1;
const A = Signal('item', 'iron-plate', 'normal');
const B = Signal('virtual', 'signal-B', 'excellent');
const amount = Param.number('Amount', 5);
const factor = Param.number('Factor', 2);
const count = (amount + 1) * factor;
const negative = -(amount - 1);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: count }, { signal: B, value: negative }] }] });`;
    try {
      const compilation = compileSourceProgram(
        { path: 'bound-constant-numeric-expressions.factorio.ts', text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);

      const [amount, factor] = listSourceCompilationParameters(compilation);
      const defaults = bindSourceCompilationCircuit(compilation);
      const overridden = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 9 },
        { parameter: factor!.parameter, value: 3 },
      ]);
      const reset = bindSourceCompilationCircuit(compilation, []);
      expect(defaults.plan.producers).toHaveLength(1);
      expect(defaults.plan.entities).toHaveLength(1);
      expect(defaults.plan.producers[0]).toMatchObject({
        configuration: {
          sections: [{ filters: [{ value: 12 }, { value: -4 }] }],
        },
      });
      expect(overridden.plan.producers[0]).toMatchObject({
        configuration: {
          sections: [{ filters: [{ value: 30 }, { value: -8 }] }],
        },
      });
      expect(reset.plan.producers[0]).toEqual(defaults.plan.producers[0]);

      const readings = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
        const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
        const session = replay.createTestSession();
        const output = replay.network('output');
        return [0, 1, 2].map(() => {
          const snapshot = session.read(output);
          const values = [
            snapshot.get(signal('item', 'iron-plate')) ?? 0,
            snapshot.get(signal('virtual', 'signal-B', 'excellent')) ?? 0,
          ];
          session.tick();
          return values;
        });
      };
      expect(readings(defaults)).toEqual([
        [0, 0],
        [12, -4],
        [12, -4],
      ]);
      expect(readings(overridden)).toEqual([
        [0, 0],
        [30, -8],
        [30, -8],
      ]);
      expect(readings(reset)).toEqual([
        [0, 0],
        [12, -4],
        [12, -4],
      ]);
      expect(overridden.plan.networks.map(({ name }) => name)).toEqual(
        defaults.plan.networks.map(({ name }) => name),
      );
      expect(overridden.plan.entities.map(({ id }) => id)).toEqual(
        defaults.plan.entities.map(({ id }) => id),
      );
      expect(generateBlueprintJson(overridden.resolvedCircuit.ir).blueprint.wires).toEqual(
        generateBlueprintJson(defaults.resolvedCircuit.ir).blueprint.wires,
      );
      expect(globals[runsKey]).toBe(1);
    } finally {
      if (had) globals[runsKey] = before;
      else delete globals[runsKey];
    }
  });

  test('enforces Constant count and multiplier expression boundaries during atomic binding', () => {
    const fractional = compileSourceProgram(
      {
        path: 'constant-fractional-count.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount * 0.5 * 2 }] }] });`,
      },
      parameterHost(),
    );
    expect(fractional.pipelineDiagnostics).toEqual([]);
    const amount = listSourceCompilationParameters(fractional)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(fractional);
    const accepted = bindSourceCompilationCircuit(fractional, [{ parameter: amount, value: 9 }]);
    expect(defaults.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ filters: [{ value: 5 }] }] },
    });
    expect(accepted.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ filters: [{ value: 9 }] }] },
    });
    const acceptedSnapshot = structuredClone(accepted);
    expect(() =>
      bindSourceCompilationCircuit(fractional, [
        { parameter: amount, value: Number.MAX_SAFE_INTEGER + 1 },
      ]),
    ).toThrowError(expect.objectContaining({ code: 'CP1000' }));
    expect(accepted).toEqual(acceptedSnapshot);
    expect(bindSourceCompilationCircuit(fractional)).toEqual(defaults);

    const wrapping = compileSourceProgram(
      {
        path: 'constant-expression-int32-wrap.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 1);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount + 0 }] }] });`,
      },
      parameterHost(),
    );
    expect(wrapping.pipelineDiagnostics).toEqual([]);
    expect(
      bindSourceCompilationCircuit(wrapping, [
        {
          parameter: listSourceCompilationParameters(wrapping)[0]!.parameter,
          value: 2147483648,
        },
      ]).plan.producers[0],
    ).toMatchObject({ configuration: { sections: [{ filters: [{ value: -2147483648 }] }] } });

    const scaleCompilation = compileSourceProgram(
      {
        path: 'constant-expression-multiplier.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const scale = Param.number('Scale', 2);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale * 0.5, filters: [{ signal: A, value: 5 }] }] });`,
      },
      parameterHost(),
    );
    expect(scaleCompilation.pipelineDiagnostics).toEqual([]);
    const scale = listSourceCompilationParameters(scaleCompilation)[0]!.parameter;
    const scaled = bindSourceCompilationCircuit(scaleCompilation, [{ parameter: scale, value: 3 }]);
    expect(scaled.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ multiplier: 1.5, filters: [{ value: 5 }] }] },
    });
    const replay = executeResolvedDirectPlan(scaled.plan, scaled.resolvedCircuit);
    expect(() => replay.circuit.createSimulation().step()).toThrowError(
      expect.objectContaining({ code: 'FC1003', reasons: ['non-unit-multiplier'] }),
    );
    const testSession = replay.createTestSession();
    testSession.tick();
    expect(testSession.readValue(replay.network('output'))).toMatchObject({
      kind: 'unknown',
      origins: [
        expect.objectContaining({ description: expect.stringContaining('non-unit-multiplier') }),
      ],
    });

    const nonfinite = compileSourceProgram(
      {
        path: 'constant-expression-nonfinite.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 1);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount * 2 }] }] });`,
      },
      parameterHost(),
    );
    expect(nonfinite.pipelineDiagnostics).toEqual([]);
    expect(() =>
      bindSourceCompilationCircuit(nonfinite, [
        {
          parameter: listSourceCompilationParameters(nonfinite)[0]!.parameter,
          value: Number.MAX_VALUE,
        },
      ]),
    ).toThrowError(expect.objectContaining({ code: 'CP1000' }));
  });

  test('valid overrides are checked against the final derived Constant count', () => {
    const fractionalText = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount * 0.5 }] }] });`;
    const fractional = compileSourceProgram(
      { path: 'constant-fractional-final-count.factorio.ts', text: fractionalText },
      parameterHost(),
    );
    const callStart = fractionalText.indexOf('Constant(');
    const callEnd = fractionalText.lastIndexOf(';');
    expect(fractional.pipelineDiagnostics).toHaveLength(1);
    expect(fractional.pipelineDiagnostics[0]).toMatchObject({
      severity: 'error',
      span: {
        fileId: fractional.fileId,
        start: callStart,
        end: callEnd,
      },
    });
    expect(fractional.plan).toBeUndefined();

    for (const [index, factor, binding] of [
      [0, '1e16', 1],
      [1, '1e308', 2],
    ] as const) {
      const compilation = compileSourceProgram(
        {
          path: `constant-invalid-final-count-${index}.factorio.ts`,
          text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 0);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount * ${factor} }] }] });`,
        },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const baseline = bindSourceCompilationCircuit(compilation);
      expect(baseline.plan.producers[0]).toMatchObject({
        configuration: { sections: [{ filters: [{ value: 0 }] }] },
      });
      const snapshot = structuredClone(baseline);
      expect(() =>
        bindSourceCompilationCircuit(compilation, [
          { parameter: listSourceCompilationParameters(compilation)[0]!.parameter, value: binding },
        ]),
      ).toThrowError(expect.objectContaining({ code: 'CP1000' }));
      expect(baseline).toEqual(snapshot);
      expect(bindSourceCompilationCircuit(compilation)).toEqual(baseline);
    }
  });

  test('keeps shared roots and both nominal dependencies while enforcing expression result bounds', () => {
    const sharedText = `const amount = Param.number('Amount', 5);
const offset = Param.number('Offset', 3);
const shared = amount * 0;
const output = new Network();
output += Arithmetic({ left: shared, operation: 'add', right: shared + offset, output: Signal('virtual', 'signal-A') });`;
    const shared = compileSourceProgram(
      { path: 'shared-source-numeric-expression.factorio.ts', text: sharedText },
      parameterHost(),
    );
    expect(shared.pipelineDiagnostics).toEqual([]);
    expect(shared.plan?.producers[0]).toMatchObject({
      left: { kind: 'constant', value: 0 },
      right: { kind: 'constant', value: 3 },
    });
    const [amount, offset] = listSourceCompilationParameters(shared);
    const sharedBound = bindSourceCompilationCircuit(shared, [
      { parameter: amount!.parameter, value: 9 },
      { parameter: offset!.parameter, value: 11 },
    ]);
    expect(sharedBound.plan.producers[0]).toMatchObject({
      left: { kind: 'constant', value: 0 },
      right: { kind: 'constant', value: 11 },
    });

    const fractionalIntermediate = compileSourceProgram(
      {
        path: 'fractional-intermediate.factorio.ts',
        text: `const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: amount * 0.5 * 2, operation: 'add', right: 0, output: Signal('virtual', 'signal-A') });`,
      },
      parameterHost(),
    );
    expect(fractionalIntermediate.pipelineDiagnostics).toEqual([]);
    expect(fractionalIntermediate.plan?.producers[0]).toMatchObject({
      left: { kind: 'constant', value: 5 },
    });
    expect(
      bindSourceCompilationCircuit(fractionalIntermediate, [
        {
          parameter: listSourceCompilationParameters(fractionalIntermediate)[0]!.parameter,
          value: 9,
        },
      ]).plan.producers[0],
    ).toMatchObject({ left: { kind: 'constant', value: 9 } });

    const fractionalFinal = compileSourceProgram(
      {
        path: 'fractional-final.factorio.ts',
        text: `const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: amount * 0.5, operation: 'add', right: 0, output: Signal('virtual', 'signal-A') });`,
      },
      parameterHost(),
    );
    expect(fractionalFinal.pipelineDiagnostics).toHaveLength(1);
    expect(fractionalFinal.plan).toBeUndefined();
    expect(fractionalFinal.pipelineDiagnostics[0]?.span).toBeDefined();

    for (const [index, factor, binding] of [
      [0, '1e308', 2],
      [1, '1e16', 1],
    ] as const) {
      const compilation = compileSourceProgram(
        {
          path: `expression-boundary-${index}.factorio.ts`,
          text: `const amount = Param.number('Amount', 0);
const output = new Network();
output += Arithmetic({ left: amount * ${factor}, operation: 'add', right: 0, output: Signal('virtual', 'signal-A') });`,
        },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const usable = bindSourceCompilationCircuit(compilation);
      expect(() =>
        bindSourceCompilationCircuit(compilation, [
          { parameter: listSourceCompilationParameters(compilation)[0]!.parameter, value: binding },
        ]),
      ).toThrow();
      expect(bindSourceCompilationCircuit(compilation)).toEqual(usable);
    }

    const wrapping = compileSourceProgram(
      {
        path: 'expression-int32-wrap.factorio.ts',
        text: `const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: amount + 1, operation: 'add', right: 0, output: Signal('virtual', 'signal-A') });`,
      },
      parameterHost(),
    );
    expect(wrapping.pipelineDiagnostics).toEqual([]);
    const wrapped = bindSourceCompilationCircuit(wrapping, [
      { parameter: listSourceCompilationParameters(wrapping)[0]!.parameter, value: 2147483648 },
    ]);
    expect(wrapped.plan.producers[0]).toMatchObject({
      left: { kind: 'constant', value: -2147483647 },
    });
  });

  test('rejects derived expressions outside their reviewed numeric slots with locations', () => {
    const cases = [
      {
        name: 'weighted Signal parameter as a bare Network operand',
        text: `const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += channel * 2;`,
        anchor: 'output += channel * 2;',
      },
      {
        name: 'unsupported modulo operator',
        text: `const amount = Param.number('Amount', 5);
const result = amount % 1;`,
        anchor: 'amount % 1',
      },
      {
        name: 'unsupported bitwise XOR operator',
        text: `const amount = Param.number('Amount', 5);
const result = amount ^ 2;`,
        anchor: 'amount ^ 2',
      },
      {
        name: 'unsupported bitwise operator',
        text: `const amount = Param.number('Amount', 5);
const result = amount & 1;`,
        anchor: 'amount & 1',
      },
      {
        name: 'control flow',
        text: `const amount = Param.number('Amount', 5);
const result = amount + 1;
if (result) {}`,
        anchor: 'if (result)',
      },
      {
        name: 'comparison',
        text: `const amount = Param.number('Amount', 5);
const result = amount + 1;
const comparison = result > 2;`,
        anchor: 'result > 2',
      },
      {
        name: 'coercion',
        text: `const amount = Param.number('Amount', 5);
const result = amount + 1;
String(result);`,
        anchor: 'amount + 1',
      },
      {
        name: 'property access',
        text: `const amount = Param.number('Amount', 5);
const result = amount + 1;
result.value;`,
        anchor: 'amount + 1',
      },
      {
        name: 'unsupported Constant control field',
        text: `const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ active: amount + 1 }] });`,
        anchor: 'active: amount + 1',
      },
    ];
    for (const [index, item] of cases.entries()) {
      const compilation = compileSourceProgram(
        { path: `derived-expression-boundary-${index}.factorio.ts`, text: item.text },
        parameterHost(),
      );
      expect(compilation.pipelineDiagnostics, item.name).toHaveLength(1);
      expect(compilation.pipelineDiagnostics[0], item.name).toMatchObject({
        severity: 'error',
        span: {
          fileId: compilation.fileId,
          start: expect.any(Number),
          end: expect.any(Number),
        },
      });
      expect(compilation.plan, item.name).toBeUndefined();
      expect(compilation.resolvedCircuit, item.name).toBeUndefined();
      const anchorStart = item.text.indexOf(item.anchor);
      const diagnosticSpan = compilation.pipelineDiagnostics[0]!.span!;
      expect(diagnosticSpan.start, item.name).toBeLessThan(anchorStart + item.anchor.length);
      expect(diagnosticSpan.end, item.name).toBeGreaterThan(anchorStart);
    }
  });

  test('compiles derived expressions in exact Constant filter-count and multiplier slots', () => {
    const compilation = compileSourceProgram(
      {
        path: 'derived-constant-slots.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const scale = Param.number('Scale', 2);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale * 0.5, filters: [{ signal: A, value: amount - amount }] }] });`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers[0]).toMatchObject({
      configuration: { sections: [{ multiplier: 1, filters: [{ value: 0 }] }] },
    });
    const [amount, scale] = listSourceCompilationParameters(compilation);
    expect(
      bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 8 },
        { parameter: scale!.parameter, value: 3 },
      ]).plan.producers[0],
    ).toMatchObject({
      configuration: { sections: [{ multiplier: 1.5, filters: [{ value: 0 }] }] },
    });
  });

  test('binds division across reviewed local slots with located failures and reusable topology', () => {
    const key = '__comblang_division_expression_source_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 10);
const denominator = Param.number('Denominator', 5);
const input = new Network();
const arithmeticOutput = new Network();
const constantOutput = new Network();
const exactOutput = new Network();
const ifOutput = new Network();
const fluentOutput = new Network();
const selectorOutput = new Network();
const derived = amount / 2 + 3;
arithmeticOutput += Arithmetic({ left: derived, operation: 'add', right: 0, output: A });
constantOutput += Constant({ sections: [{ multiplier: amount / 4, filters: [{ signal: A, value: derived }] }] });
exactOutput += Decider({ condition: input[A] > derived, outputs: [input[A]] });
ifOutput += IF(input[A] > derived, input[A]);
fluentOutput += when(input[A] > derived).then(input[A]);
selectorOutput += Selector({ input, operation: 'select', index: amount / 2 });
selectorOutput += Selector({ input, operation: 'select', index: 20 / denominator });`;
    try {
      const compilation = compileSourceProgram(
        { path: 'division-parameter-slots.factorio.ts', text },
        parameterHost(),
        [],
        (stage) => {
          if (stage === 'execute') globals[key] = Number(globals[key]) + 1;
        },
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(globals[key]).toBe(1);
      const [amount, denominator] = listSourceCompilationParameters(compilation);
      const artifact = structuredClone(sourceCompilationArtifact(compilation));
      const originalIr = structuredClone(compilation.execution?.circuit.ir);
      const defaults = bindSourceCompilationCircuit(compilation);
      const overridden = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 14 },
      ]);
      const values = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => ({
        arithmetic: pair.plan.producers.find(({ kind }) => kind === 'arithmetic'),
        constant: pair.plan.producers.find(({ kind }) => kind === 'constant'),
        deciders: pair.plan.producers.filter(({ kind }) => kind === 'decider'),
        selectors: pair.plan.producers.filter(({ kind }) => kind === 'selector'),
      });
      const defaultValues = values(defaults);
      const reboundValues = values(overridden);
      expect(defaultValues.arithmetic).toMatchObject({ left: { kind: 'constant', value: 8 } });
      expect(defaultValues.constant).toMatchObject({
        configuration: { sections: [{ multiplier: 2.5, filters: [{ value: 8 }] }] },
      });
      expect(defaultValues.deciders).toHaveLength(3);
      for (const producer of defaultValues.deciders) {
        expect(producer).toMatchObject({ condition: { constant: 8 } });
      }
      expect(defaultValues.selectors).toMatchObject([
        { operation: 'select', index: 5 },
        { operation: 'select', index: 4 },
      ]);
      expect(reboundValues.arithmetic).toMatchObject({ left: { kind: 'constant', value: 10 } });
      expect(reboundValues.constant).toMatchObject({
        configuration: { sections: [{ multiplier: 3.5, filters: [{ value: 10 }] }] },
      });
      for (const producer of reboundValues.deciders) {
        expect(producer).toMatchObject({ condition: { constant: 10 } });
      }
      expect(reboundValues.selectors).toMatchObject([
        { operation: 'select', index: 7 },
        { operation: 'select', index: 4 },
      ]);

      const failLocated = (
        bindings: Parameters<typeof bindSourceCompilationCircuit>[1],
        source: { readonly fileId: string; readonly start: number; readonly end: number },
      ) => {
        try {
          bindSourceCompilationCircuit(compilation, bindings);
        } catch (error) {
          expect(error).toMatchObject({ code: 'CP1000', span: source });
          return;
        }
        throw new Error('Expected a located invalid division result.');
      };
      failLocated([{ parameter: amount!.parameter, value: 11 }], amount!.source);
      failLocated([{ parameter: denominator!.parameter, value: 0 }], denominator!.source);

      const retry = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 14 },
      ]);
      expect(retry).toEqual(overridden);
      expect(retry.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
        defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
      );
      expect(
        retry.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      ).toEqual(
        defaults.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      );
      expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
      expect(compilation.execution?.circuit.ir).toEqual(originalIr);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('binds power across reviewed local slots and preserves topology after invalid overrides', () => {
    const key = '__comblang_power_expression_source_runs';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    globals[key] = 0;
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 3);
const rootBase = Param.number('Root base', 9);
const negativeBase = Param.number('Negative base', -2);
const exponent = Param.number('Exponent', 3);
const input = new Network();
const arithmeticOutput = new Network();
const rootOutput = new Network();
const groupingOutput = new Network();
const constantOutput = new Network();
const exactOutput = new Network();
const ifOutput = new Network();
const fluentOutput = new Network();
const selectorOutput = new Network();
const derived = amount ** 2 + 1;
arithmeticOutput += Arithmetic({ left: derived, operation: 'add', right: 0, output: A });
rootOutput += Arithmetic({ left: rootBase ** 0.5, operation: 'add', right: 0, output: A });
groupingOutput += Arithmetic({ left: (-amount) ** 2, operation: 'add', right: 0, output: A });
groupingOutput += Arithmetic({ left: -(amount ** 2), operation: 'add', right: 0, output: A });
constantOutput += Constant({ sections: [{ multiplier: amount ** -1, filters: [{ signal: A, value: derived }] }] });
exactOutput += Decider({ condition: input[A] > derived, outputs: [input[A]] });
ifOutput += IF(input[A] > derived, input[A]);
fluentOutput += when(input[A] > derived).then(input[A]);
selectorOutput += Selector({ input, operation: 'select', index: amount ** 2 });
selectorOutput += Selector({ input, operation: 'select', index: 2 ** amount });
arithmeticOutput += Arithmetic({ left: negativeBase ** exponent, operation: 'add', right: 0, output: A });`;
    try {
      const compilation = compileSourceProgram(
        { path: 'power-parameter-slots.factorio.ts', text },
        parameterHost(),
        [],
        (stage) => {
          if (stage === 'execute') globals[key] = Number(globals[key]) + 1;
        },
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(globals[key]).toBe(1);
      const [amount, rootBase, negativeBase, exponent] =
        listSourceCompilationParameters(compilation);
      const artifact = structuredClone(sourceCompilationArtifact(compilation));
      const originalIr = structuredClone(compilation.execution?.circuit.ir);
      const defaults = bindSourceCompilationCircuit(compilation);
      const overridden = bindSourceCompilationCircuit(compilation, [
        { parameter: amount!.parameter, value: 4 },
        { parameter: rootBase!.parameter, value: 4 },
      ]);
      const values = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => ({
        arithmetic: pair.plan.producers.filter(({ kind }) => kind === 'arithmetic'),
        constant: pair.plan.producers.find(({ kind }) => kind === 'constant'),
        deciders: pair.plan.producers.filter(({ kind }) => kind === 'decider'),
        selectors: pair.plan.producers.filter(({ kind }) => kind === 'selector'),
      });
      const defaultValues = values(defaults);
      const reboundValues = values(overridden);
      expect(defaultValues.arithmetic).toMatchObject([
        { left: { kind: 'constant', value: 10 } },
        { left: { kind: 'constant', value: 3 } },
        { left: { kind: 'constant', value: 9 } },
        { left: { kind: 'constant', value: -9 } },
        { left: { kind: 'constant', value: -8 } },
      ]);
      expect(defaultValues.constant).toMatchObject({
        configuration: { sections: [{ multiplier: 1 / 3, filters: [{ value: 10 }] }] },
      });
      expect(defaultValues.deciders).toHaveLength(3);
      for (const producer of defaultValues.deciders) {
        expect(producer).toMatchObject({ condition: { constant: 10 } });
      }
      expect(defaultValues.selectors).toMatchObject([
        { operation: 'select', index: 9 },
        { operation: 'select', index: 8 },
      ]);
      expect(reboundValues.arithmetic).toMatchObject([
        { left: { kind: 'constant', value: 17 } },
        { left: { kind: 'constant', value: 2 } },
        { left: { kind: 'constant', value: 16 } },
        { left: { kind: 'constant', value: -16 } },
        { left: { kind: 'constant', value: -8 } },
      ]);
      expect(reboundValues.constant).toMatchObject({
        configuration: { sections: [{ multiplier: 0.25, filters: [{ value: 17 }] }] },
      });
      for (const producer of reboundValues.deciders) {
        expect(producer).toMatchObject({ condition: { constant: 17 } });
      }
      expect(reboundValues.selectors).toMatchObject([
        { operation: 'select', index: 16 },
        { operation: 'select', index: 16 },
      ]);

      for (const bindings of [
        [{ parameter: rootBase!.parameter, value: 2 }],
        [{ parameter: amount!.parameter, value: 0 }],
        [{ parameter: exponent!.parameter, value: 0.5 }],
      ]) {
        expect(() => bindSourceCompilationCircuit(compilation, bindings)).toThrowError(
          expect.objectContaining({ code: 'CP1000', span: expect.any(Object) }),
        );
      }
      expect(() =>
        bindSourceCompilationCircuit(compilation, [
          { parameter: negativeBase!.parameter, value: -2 },
          { parameter: exponent!.parameter, value: 0.5 },
        ]),
      ).toThrowError(expect.objectContaining({ code: 'CP1000', span: expect.any(Object) }));

      expect(bindSourceCompilationCircuit(compilation)).toEqual(defaults);
      expect(
        bindSourceCompilationCircuit(compilation, [
          { parameter: amount!.parameter, value: 4 },
          { parameter: rootBase!.parameter, value: 4 },
        ]),
      ).toEqual(overridden);
      expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
        defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
      );
      expect(
        overridden.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      ).toEqual(
        defaults.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
      );
      expect(sourceCompilationArtifact(compilation)).toEqual(artifact);
      expect(compilation.execution?.circuit.ir).toEqual(originalIr);
      expect(globals[key]).toBe(1);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('preserves parameter-free JavaScript arithmetic, comparison and short-circuit order', () => {
    const key = '__comblang_parameter_free_operator_semantics';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    try {
      const compilation = compileSourceProgram({
        path: 'parameter-free-operators.factorio.ts',
        text: `let calls = 0;
function sideEffect() { calls += 1; return true; }
globalThis.${key} = ['a' + 'b', 20 / 4, 2 ** 3, 1 < 2, false && sideEffect(), calls];`,
      });
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(globals[key]).toEqual(['ab', 5, 8, true, false, 0]);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('keeps Network power dispatch on the existing arithmetic producer path', () => {
    const compilation = compileSourceProgram({
      path: 'network-power-dispatch.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(3 * A);
output += input[A] ** 2;`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toHaveLength(2);
    expect(compilation.plan?.producers[1]).toMatchObject({
      kind: 'arithmetic',
      operation: 'power',
      left: { kind: 'signal', network: 'input', signal: { name: 'signal-A' } },
      right: { kind: 'constant', value: 2 },
    });
  });

  test('keeps ordinary unary minus native for negative zero, coercion and throws', () => {
    const key = '__comblang_native_unary_minus_semantics';
    const globals = globalThis as Record<string, unknown>;
    const had = Object.hasOwn(globals, key);
    const before = globals[key];
    try {
      const compilation = compileSourceProgram({
        path: 'native-unary-minus.factorio.ts',
        text: `let evaluations = 0;
const value = { valueOf() { evaluations += 1; return 3; } };
const negativeZero = -0;
const negative = -value;
const throwing = { valueOf() { throw 17; } };
let caught = false;
try { const unused = -throwing; } catch (error) { caught = error === 17; }
globalThis.${key} = [1 / negativeZero === -Infinity, negative, evaluations, caught];`,
      });
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(globals[key]).toEqual([true, -3, 1, true]);
    } finally {
      if (had) globals[key] = before;
      else delete globals[key];
    }
  });

  test('preserves a returned expression container identity and mutation aliases', () => {
    const compilation = compileSourceProgram({
      path: 'expression-return-identity.factorio.ts',
      text: `const amount = Param.number('Amount', 5);
const box = { expression: amount + 1, tag: 0 };
function selected() { return box; }
const returned = selected();
if (returned !== box) throw new Error('Returned expression container was copied.');
returned.tag = 7;
if (box.tag !== 7) throw new Error('Returned expression container lost its mutation alias.');`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.resolvedCircuit).toBeDefined();
  });

  test.each([
    ['unary minus', '-value', -3],
    ['binary addition', 'value + 1', 4],
  ] as const)(
    'preserves ordinary %s for a record with a parameter-like kind',
    (_name, operation, expected) => {
      const compilation = compileSourceProgram({
        path: 'ordinary-parameter-like-record.factorio.ts',
        text: `let coercions = 0;
const value = { kind: 'number', valueOf() { coercions += 1; return 3; } };
const result = ${operation};
if (result !== ${expected}) throw new Error('Ordinary JavaScript value was misclassified.');
if (coercions !== 1) throw new Error('Ordinary coercion count changed.');`,
      });
      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.resolvedCircuit).toBeDefined();
    },
  );

  test('preserves an ordinary unary-minus Error object caught by source', () => {
    const compilation = compileSourceProgram({
      path: 'native-unary-minus-error-identity.factorio.ts',
      text: `const failure = new Error('Native valueOf failure.');
const value = { valueOf() { throw failure; } };
let caught;
try { const result = -value; } catch (error) { caught = error; }
if (caught !== failure) throw new Error('Native unary-minus exception identity changed.');`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.resolvedCircuit).toBeDefined();
  });

  test('keeps a caught fatal symbolic operand failure source-located and unpublished', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const forged = { kind: 'number', value: 9 };
try { const invalid = amount + forged; } catch (error) {}
const input = new Network(), output = new Network();
output += Arithmetic({ left: input[A], operation: 'add', right: amount, output: A });`;
    const compilation = compileSourceProgram(
      { path: 'caught-fatal-symbolic-operand.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toHaveLength(1);
    const [diagnostic] = compilation.pipelineDiagnostics;
    expect(diagnostic).toMatchObject({
      code: 'RT2027',
      severity: 'error',
      span: { fileId: compilation.fileId, start: expect.any(Number), end: expect.any(Number) },
    });
    expect(text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe('amount + forged');
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test('rejects handles escaping through control flow, coercion, arbitrary calls and wrong slots', () => {
    const unsupported = [
      `const amount = Param.number('Amount', 5); if (amount) {}`,
      `const amount = Param.number('Amount', 5); const gate = !amount; if (gate) {}`,
      `const amount = Param.number('Amount', 5); amount % 1;`,
      `const amount = Param.number('Amount', 5); const record = { [amount]: 1 };`,
      `const amount = Param.number('Amount', 5); for (let index = 0; index < amount; index++) {}`,
      `const amount = Param.number('Amount', 5); Number(amount);`,
      `const amount = Param.number('Amount', 5); Boolean(amount);`,
      `const A = Signal('virtual', 'signal-A'); const input = new Network(); const amount = Param.number('Amount', 5); IF(input[A] > amount, input[A]);`,
      `const A = Signal('virtual', 'signal-A'); const input = new Network(); const amount = Param.number('Amount', 5); when(input[A] > amount).then(input[A]);`,
    ];
    for (const text of unsupported) {
      const compilation = compileSourceProgram({ path: 'parameter-misuse.factorio.ts', text });
      expect(compilation.pipelineDiagnostics).toHaveLength(1);
      if (compilation.pipelineDiagnostics[0]?.span === undefined) {
        throw new Error(`Missing source location for misuse: ${text}`);
      }
      expect(compilation.pipelineDiagnostics[0]).toMatchObject({
        severity: 'error',
        span: expect.any(Object),
      });
    }

    const wrongSlot = `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', Signal('virtual', 'signal-B'));
const input = new Network();
const sum = Arithmetic({ left: input[A], operation: 'add', right: channel, output: A });`;
    const wrongSlotCompilation = compileSourceProgram(
      { path: 'parameter-wrong-slot.factorio.ts', text: wrongSlot },
      parameterHost(),
    );
    expect(wrongSlotCompilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({ severity: 'error', span: expect.any(Object) }),
    ]);
  });

  test('seals delayed declarations and keeps nominal ownership isolated between compilations', () => {
    const globalKey = '__comblang_source_parameter_delayed_call__';
    const globalRecord = globalThis as Record<string, unknown>;
    const hadPriorValue = Object.hasOwn(globalRecord, globalKey);
    const priorValue = globalRecord[globalKey];
    const text = `const amount = Param.number('Amount', 5);
globalThis.${globalKey} = () => Param.number('Late', 6);`;
    try {
      const first = compileSourceProgram({ path: 'parameter-isolation.factorio.ts', text });
      const second = compileSourceProgram({ path: 'parameter-isolation.factorio.ts', text });
      const firstParameter = listSourceCompilationParameters(first)[0]!.parameter;
      const secondParameter = listSourceCompilationParameters(second)[0]!.parameter;
      expect(firstParameter).not.toBe(secondParameter);
      expect(() =>
        bindSourceCompilationParameters(first, [{ parameter: secondParameter, value: 7 }]),
      ).toThrow('parameter belongs to a different parameter session');
      expect(() => bindSourceCompilationParameters({ ...first }, [])).toThrow(
        'Compilation has no host-local source parameter declarations',
      );

      const delayed = globalRecord[globalKey] as () => unknown;
      expect(() => delayed()).toThrow('elaboration runtime is sealed');
    } finally {
      if (!hadPriorValue) delete globalRecord[globalKey];
      else globalRecord[globalKey] = priorValue;
    }
  });

  test('preserves default binding, topology and physical identities', () => {
    const compilation = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );
    if (compilation.execution === undefined) throw new Error('Expected a canonical execution.');

    const defaults = bindSourceCompilationParameters(compilation);
    expect(defaults).toEqual(compilation.execution.circuit.ir);
    const overridden = bindSourceCompilationParameters(compilation, [
      { parameter: listSourceCompilationParameters(compilation)[0]!.parameter, value: 12 },
    ]);
    expect(overridden.networks).toEqual(compilation.execution.circuit.ir.networks);
    expect(overridden.entities.map(({ id }) => id)).toEqual(
      compilation.execution.circuit.ir.entities.map(({ id }) => id),
    );
    expect(overridden.producers.map(({ id }) => id)).toEqual(
      compilation.execution.circuit.ir.producers.map(({ id }) => id),
    );
  });

  test('validates malformed, duplicate, foreign and kind-mismatched bindings atomically', () => {
    const first = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );
    const second = compileSourceProgram(
      { path: 'source-parameters.factorio.ts', text: source },
      parameterHost(),
    );
    const firstParameters = listSourceCompilationParameters(first);
    const secondParameters = listSourceCompilationParameters(second);

    expect(() =>
      bindSourceCompilationParameters(first, [
        { parameter: firstParameters[0]!.parameter, value: 2 },
        { parameter: firstParameters[0]!.parameter, value: 3 },
      ]),
    ).toThrow('duplicate binding');
    expect(() =>
      bindSourceCompilationParameters(first, [
        { parameter: secondParameters[0]!.parameter, value: 2 },
      ]),
    ).toThrow('parameter belongs to a different parameter session');
    expect(() =>
      bindSourceCompilationParameters(first, [
        { parameter: firstParameters[0]!.parameter } as never,
      ]),
    ).toThrow('value is required');

    const before = structuredClone(first.execution?.circuit.ir);
    expect(() =>
      bindSourceCompilationParameters(first, [
        { parameter: firstParameters[0]!.parameter, value: 11 },
        { parameter: firstParameters[1]!.parameter, value: 11 },
      ]),
    ).toThrow();
    expect(first.execution?.circuit.ir).toEqual(before);
  });

  test('captures the three exact Selector parameter slots and binds paired NCIR atomically', () => {
    let sourceExecutions = 0;
    const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const numberIndex = Param.number('Index', 2);
const signalIndex = Param.signal('Selected signal', Signal('virtual', 'signal-B'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-C'));
const input = new Network();
const secondary = new Network();
const output = new Network();
const fanout = new Network();
const byNumber = Selector({ input, operation: 'select', index: numberIndex }).at(2, 3);
const bySignal = Selector({ input: pair(input, secondary), operation: 'select', selectMax: false, index: signalIndex });
const counted = Selector({ input, operation: 'count', output: countOutput });
byNumber.to(output, fanout);
output += bySignal;
output += counted;
const consumerOutput = new Network();
consumerOutput += Arithmetic({ left: output[A], operation: 'add', right: 1, output: B });`;
    const compilation = compileSourceProgram(
      { path: 'source-selector-parameters.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(JSON.stringify(compilation.plan)).not.toMatch(/Index|Selected signal|Count output/);
    expect(compilation.plan?.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', selectMax: true, index: 2 },
      {
        operation: 'select',
        selectMax: false,
        index: { type: 'virtual', name: 'signal-B' },
      },
      { operation: 'count', output: { type: 'virtual', name: 'signal-C' } },
    ]);
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(4);
    expect(
      listSourceCompilationParameters(compilation).map(({ kind, label, defaultValue }) => ({
        kind,
        label,
        defaultValue,
      })),
    ).toEqual([
      { kind: 'number', label: 'Index', defaultValue: 2 },
      {
        kind: 'signal',
        label: 'Selected signal',
        defaultValue: { type: 'virtual', name: 'signal-B' },
      },
      {
        kind: 'signal',
        label: 'Count output',
        defaultValue: { type: 'virtual', name: 'signal-C' },
      },
    ]);

    const declarations = listSourceCompilationParameters(compilation);
    const before = compilation.execution?.circuit.ir;
    const overrides = [
      { parameter: declarations[0]!.parameter, value: 7 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
      {
        parameter: declarations[2]!.parameter,
        value: { type: 'virtual', name: 'signal-E' },
      },
    ];
    const bound = bindSourceCompilationParameters(compilation, overrides);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, overrides);
    const reset = bindSourceCompilationCircuit(compilation, []);

    const boundSelectors = bound.producers.filter(({ kind }) => kind === 'selector');
    expect(boundSelectors.map(({ config }) => config)).toMatchObject([
      { operation: 'select', selectMax: true, index: 7 },
      {
        operation: 'select',
        selectMax: false,
        index: { type: 'virtual', name: 'signal-D' },
      },
      { operation: 'count', output: { type: 'virtual', name: 'signal-E' } },
    ]);
    for (const producer of boundSelectors) {
      expect(
        bound.entities.find(({ id }) => id === producer.entityId)?.configuration,
      ).toMatchObject({ mode: 'selector' });
    }
    expect(bound.networks).toEqual(before?.networks);
    expect(bound.entities.map(({ id }) => id)).toEqual(before?.entities.map(({ id }) => id));
    expect(bound.entities.map(({ placement }) => placement)).toEqual(
      before?.entities.map(({ placement }) => placement),
    );
    expect(bound.producers.map(({ id }) => id)).toEqual(before?.producers.map(({ id }) => id));
    const selectorConfigurations = (pair: ReturnType<typeof bindSourceCompilationCircuit>) =>
      pair.plan.producers.filter(({ kind }) => kind === 'selector');
    expect(reset.plan).toEqual(defaults.plan);
    expect(selectorConfigurations(defaults)).toMatchObject([
      { operation: 'select', index: 2 },
      { operation: 'select', index: { type: 'virtual', name: 'signal-B' } },
      { operation: 'count', output: { type: 'virtual', name: 'signal-C' } },
    ]);
    expect(selectorConfigurations(overridden)).toMatchObject([
      { operation: 'select', index: 7 },
      { operation: 'select', index: { type: 'virtual', name: 'signal-D' } },
      { operation: 'count', output: { type: 'virtual', name: 'signal-E' } },
    ]);
    expect(
      overridden.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    ).toEqual(
      defaults.plan.producers.map(({ kind, debugCaptureIds }) => ({ kind, debugCaptureIds })),
    );
    expect(compilation.execution?.circuit.ir).toEqual(before);
    const artifact = sourceCompilationArtifact(compilation);
    expect(artifact).not.toHaveProperty('selectorTemplates');
    expect(artifact).not.toHaveProperty('execution');
    expect(artifact).not.toHaveProperty('elaborationJavaScript');
    expect(structuredClone(artifact)).toEqual(artifact);
    expect(JSON.stringify(generateBlueprintJson(bound))).not.toMatch(
      /Index|Selected signal|Count output|BlueprintParameter/,
    );
    expect(() =>
      bindSourceCompilationParameters(compilation, [
        { parameter: declarations[0]!.parameter, value: 1.5 },
      ]),
    ).toThrow();
    expect(() =>
      bindSourceCompilationParameters(compilation, [
        { parameter: declarations[1]!.parameter, value: 7 },
      ]),
    ).toThrow();
    expect(compilation.execution?.circuit.ir).toEqual(before);
    expect(sourceExecutions).toBe(1);
  });

  test('keeps invalid Selector index validation catchable before a later parameterized Selector', () => {
    let sourceExecutions = 0;
    const text = `const index = Param.number('Valid index', 2);
const input = new Network();
try { Selector({ input, operation: 'select', index: 1.5 }); } catch {}
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
output += Selector({ input: pair(red, green), operation: 'select', index });`;
    const compilation = compileSourceProgram(
      { path: 'selector-call-boundary-catch.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers.filter(({ kind }) => kind === 'selector')).toMatchObject([
      { operation: 'select', selectMax: true, index: 2, debugCaptureIds: [expect.any(String)] },
    ]);
    expect(compilation.plan?.entities).toHaveLength(1);
    expect(compilation.execution?.circuit.ir.producers).toHaveLength(1);
    expect(sourceExecutions).toBe(1);
  });

  test('captures repeated numeric Selector expressions and rebinds concrete indices without rerunning source', () => {
    let sourceExecutions = 0;
    const text = `const amount = Param.number('Amount', 5);
const index = amount + 1;
const input = new Network();
const secondary = new Network();
const firstOutput = new Network();
const secondOutput = new Network();
firstOutput += Selector({ input: pair(input, secondary), operation: 'select', index }).at(2, 3);
secondOutput += Selector({ input, operation: 'select', index: amount });`;
    const compilation = compileSourceProgram(
      { path: 'source-selector-numeric-expression.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declaration = listSourceCompilationParameters(compilation)[0]!;
    const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
    const originalIr = structuredClone(compilation.execution?.circuit.ir);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration.parameter, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    const selectorIndices = (pair: ReturnType<typeof bindSourceCompilationCircuit>) =>
      pair.plan.producers
        .filter((producer) => producer.kind === 'selector')
        .map((producer) =>
          producer.kind === 'selector' && producer.operation === 'select'
            ? producer.index
            : undefined,
        );

    expect(selectorIndices(defaults)).toEqual([6, 5]);
    expect(selectorIndices(overridden)).toEqual([10, 9]);
    expect(reset).toEqual(defaults);
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(
      overridden.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })),
    ).toEqual(defaults.resolvedCircuit.ir.entities.map(({ id, placement }) => ({ id, placement })));
    expect(compilation.execution?.circuit.ir).toEqual(originalIr);
    expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
    expect(sourceExecutions).toBe(1);
  });

  test('executes the documented numeric Selector index example', () => {
    const documentation = readFileSync(
      new URL('../../../docs/api/selector.md', import.meta.url),
      'utf8',
    );
    const example = documentation.match(
      /## Numeric parameter index[\s\S]*?```ts\r?\n([\s\S]*?)\r?\n```/,
    )?.[1];
    if (example === undefined) throw new Error('Expected the complete numeric Selector example.');
    const compilation = compileSourceProgram(
      { path: 'documented-selector-parameter-index.factorio.ts', text: example },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const rank = listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter: rank, value: 1 }]);
    const indices = (pair: ReturnType<typeof bindSourceCompilationCircuit>) =>
      pair.plan.producers
        .filter((producer) => producer.kind === 'selector')
        .map((producer) =>
          producer.kind === 'selector' && producer.operation === 'select'
            ? producer.index
            : undefined,
        );
    expect(indices(defaults)).toEqual([0, 1]);
    expect(indices(overridden)).toEqual([1, 2]);
  });

  test('materializes nested Decider branches and Selector modes through strict replay', () => {
    const compilation = compileSourceProgram(
      {
        path: 'paired-decider-selector.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const amount = Param.number('Threshold', 5);
const numberIndex = Param.number('Index', 2);
const signalIndex = Param.signal('Selected signal', B);
const countOutput = Param.signal('Count output', C);
const input = new Network();
const secondary = new Network();
const deciderOutput = new Network();
const selectorOutput = new Network();
const gate = Decider({
  condition: (input[A] > amount) && (input[B] <= 2 || input[A] != 0),
  outputs: [input[A], input[A], 4 * C],
  elseOutputs: [input[B], input[B]],
});
const byNumber = Selector({ input, operation: 'select', index: numberIndex }).at(2, 3);
const bySignal = Selector({
  input: pair(input, secondary),
  operation: 'select',
  selectMax: false,
  index: signalIndex,
});
const counted = Selector({ input, operation: 'count', output: countOutput });
deciderOutput += gate;
selectorOutput += byNumber;
selectorOutput += bySignal;
selectorOutput += counted;`,
      },
      parameterHost(),
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declarations = listSourceCompilationParameters(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: 9 },
      { parameter: declarations[1]!.parameter, value: 7 },
      {
        parameter: declarations[2]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
      {
        parameter: declarations[3]!.parameter,
        value: { type: 'virtual', name: 'signal-E' },
      },
    ]);
    const replay = executeResolvedDirectPlan(overridden.plan, overridden.resolvedCircuit);
    const decider = overridden.plan.producers.find(({ kind }) => kind === 'decider');
    const defaultDecider = defaults.plan.producers.find(({ kind }) => kind === 'decider');
    const selectors = overridden.plan.producers.filter(({ kind }) => kind === 'selector');

    expect(decider).toMatchObject({
      kind: 'decider',
      condition: {
        kind: 'and',
        conditions: [
          { kind: 'compare-signal', constant: 9 },
          {
            kind: 'or',
            conditions: [
              { kind: 'compare-signal', constant: 2 },
              { kind: 'compare-signal', constant: 0 },
            ],
          },
        ],
      },
      outputs: [
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-C' }, value: 4 },
      ],
      elseOutputs: [
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-B' } },
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-B' } },
      ],
    });
    if (decider?.kind !== 'decider') throw new Error('Expected a replayed Decider.');
    if (defaultDecider?.kind !== 'decider') throw new Error('Expected a default Decider.');
    expect(decider.output).toEqual(decider.outputs?.[0]);
    expect(decider.outputs?.[0]).toEqual(decider.outputs?.[1]);
    expect(decider.elseOutputs?.[0]).toEqual(decider.elseOutputs?.[1]);
    expect(decider.outputOrigins).toEqual(defaultDecider.outputOrigins);
    expect(decider.elseOutputOrigins).toEqual(defaultDecider.elseOutputOrigins);
    expect(selectors).toMatchObject([
      { operation: 'select', selectMax: true, index: 7 },
      {
        operation: 'select',
        selectMax: false,
        index: { type: 'virtual', name: 'signal-D' },
      },
      { operation: 'count', output: { type: 'virtual', name: 'signal-E' } },
    ]);

    for (const producer of overridden.plan.producers) {
      const matchingDebugEntries = replay.debug.scopes.flatMap(({ producers: entries }) =>
        entries.filter(({ descriptor }) =>
          producer.debugCaptureIds?.some((captureId) =>
            descriptor.debugCaptureIds?.includes(captureId),
          ),
        ),
      );
      expect(matchingDebugEntries).toHaveLength(1);
      expect(matchingDebugEntries[0]?.descriptor).toEqual(producer);
    }
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );
    expect(overridden.resolvedCircuit.ir.entities.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.entities.map(({ id }) => id),
    );
    expect(generateBlueprintJson(overridden.resolvedCircuit.ir)).not.toEqual(
      generateBlueprintJson(defaults.resolvedCircuit.ir),
    );

    const simulateDecider = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const execution = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      return execution.circuit
        .createSimulation([
          {
            network: execution.network('input'),
            values: new SparseBus([
              [signal('virtual', 'signal-A'), 7],
              [signal('virtual', 'signal-B'), 3],
            ]),
          },
        ])
        .step()
        .read(execution.network('deciderOutput').id);
    };
    expect(simulateDecider(defaults).get(signal('virtual', 'signal-A'))).toBeGreaterThan(0);
    expect(simulateDecider(overridden).get(signal('virtual', 'signal-A'))).toBe(0);
    expect(simulateDecider(overridden).get(signal('virtual', 'signal-B'))).toBeGreaterThan(0);
  });

  test('keeps aggregate parameter pairs aligned across compilation, simulation, tests, and JSON', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'paired-aggregate-parameters.factorio.ts',
        text: `${source}
const secondary = new Network();
const selectorOutput = new Network();
const byNumber = Selector({ input, operation: 'select', index: amount });
const bySignal = Selector({
  input: pair(input, secondary),
  operation: 'select',
  selectMax: false,
  index: channel,
});
const counted = Selector({ input, operation: 'count', output: channel });
selectorOutput += byNumber;
selectorOutput += bySignal;
selectorOutput += counted;`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const declarations = listSourceCompilationParameters(compilation);
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: 10 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
    ]);
    const alternate = bindSourceCompilationCircuit(compilation, [
      { parameter: declarations[0]!.parameter, value: 7 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-E' },
      },
    ]);

    expect(overridden.plan.producers).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 10 } },
      {
        kind: 'constant',
        configuration: {
          sections: [{ filters: [{ signal: { type: 'virtual', name: 'signal-D' }, value: 10 }] }],
        },
      },
      {
        kind: 'decider',
        condition: { kind: 'compare-signal', constant: 10 },
      },
      { kind: 'selector', operation: 'select', index: 10 },
      {
        kind: 'selector',
        operation: 'select',
        index: { type: 'virtual', name: 'signal-D' },
      },
      { kind: 'selector', operation: 'count', output: { type: 'virtual', name: 'signal-D' } },
    ]);
    expect(alternate.plan.producers.find(({ kind }) => kind === 'arithmetic')).toMatchObject({
      right: { kind: 'constant', value: 7 },
    });
    expect(alternate.plan.producers[0]).not.toEqual(overridden.plan.producers[0]);
    expect(overridden.resolvedCircuit.ir.producers.map(({ id }) => id)).toEqual(
      defaults.resolvedCircuit.ir.producers.map(({ id }) => id),
    );

    const runModel = (pair: ReturnType<typeof bindSourceCompilationCircuit>) => {
      const replay = executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
      const simulationRun = replay.circuit.createSimulation();
      simulationRun.step();
      simulationRun.step();
      const simulation = simulationRun.step();
      const session = replay.createTestSession();
      session.tick(3);
      return {
        simulation: simulation.read(replay.network('output').id),
        testSession: session.read(replay.network('output')),
        replay,
      };
    };
    const defaultModel = runModel(defaults);
    const overriddenModel = runModel(overridden);
    expect(defaultModel.simulation.toJSON()).toEqual(defaultModel.testSession.toJSON());
    expect(overriddenModel.simulation.toJSON()).toEqual(overriddenModel.testSession.toJSON());
    expect(defaultModel.simulation.get(signal('virtual', 'signal-B'))).toBe(5);
    expect(overriddenModel.simulation.get(signal('virtual', 'signal-B'))).toBe(10);
    expect(overriddenModel.simulation.get(signal('virtual', 'signal-D'))).toBe(10);

    const blueprintEntities = (pair: ReturnType<typeof bindSourceCompilationCircuit>) =>
      generateBlueprintJson(pair.resolvedCircuit.ir).blueprint.entities;
    const arithmeticConditions = (
      entities: ReturnType<typeof blueprintEntities>,
    ): Record<string, unknown> => {
      const matches = entities.filter(({ name }) => name === 'arithmetic-combinator');
      expect(matches).toHaveLength(1);
      return (matches[0]!.control_behavior as { arithmetic_conditions: Record<string, unknown> })
        .arithmetic_conditions;
    };
    const constantFilters = (
      entities: ReturnType<typeof blueprintEntities>,
    ): Record<string, unknown>[] => {
      const matches = entities.filter(({ name }) => name === 'constant-combinator');
      expect(matches).toHaveLength(1);
      return (
        matches[0]!.control_behavior as {
          sections: { sections: { filters: Record<string, unknown>[] }[] };
        }
      ).sections.sections[0]!.filters;
    };
    expect(arithmeticConditions(blueprintEntities(defaults))).toMatchObject({
      first_signal: { type: 'virtual', name: 'signal-A' },
      operation: '+',
      second_constant: 5,
      output_signal: { type: 'virtual', name: 'signal-B' },
    });
    expect(arithmeticConditions(blueprintEntities(overridden))).toMatchObject({
      first_signal: { type: 'virtual', name: 'signal-A' },
      operation: '+',
      second_constant: 10,
      output_signal: { type: 'virtual', name: 'signal-B' },
    });
    expect(constantFilters(blueprintEntities(defaults))).toEqual([
      {
        index: 1,
        name: 'signal-C',
        type: 'virtual',
        quality: 'normal',
        comparator: '=',
        count: 5,
      },
    ]);
    expect(constantFilters(blueprintEntities(overridden))).toEqual([
      {
        index: 1,
        name: 'signal-D',
        type: 'virtual',
        quality: 'normal',
        comparator: '=',
        count: 10,
      },
    ]);
    expect(generateBlueprintJson(overridden.resolvedCircuit.ir)).toEqual(
      generateBlueprintJson(overriddenModel.replay.circuit.ir),
    );
    expectConcreteDataTree(defaults);
    expectConcreteDataTree(overridden);
    expect(structuredClone(overridden)).toEqual(overridden);
    expect(() =>
      bindSourceCompilationCircuit(compilation, [
        { parameter: declarations[0]!.parameter, value: 1.5 },
      ]),
    ).toThrow();
    expect(compilation.execution?.circuit.ir).toEqual(compilation.resolvedCircuit?.ir);
    expect(sourceExecutions).toBe(1);
  });

  test('rejects missing and duplicate physical Selector capture assignments', () => {
    const compilation = compileSourceProgram(
      {
        path: 'selector-capture-assignment.factorio.ts',
        text: `const index = Param.number('Index', 1);
const input = new Network();
const output = new Network();
const selector = Selector({ input, operation: 'select', index });
output += selector;`,
      },
      parameterHost(),
    );
    const execution = compilation.execution;
    const producer = execution?.circuit.ir.producers.find(({ kind }) => kind === 'selector');
    const planSelector = compilation.plan?.producers.find(({ kind }) => kind === 'selector');
    const captureId = planSelector?.debugCaptureIds?.[0];
    if (execution === undefined || producer?.kind !== 'selector' || captureId === undefined) {
      throw new Error('Expected a captured exact Selector Producer.');
    }
    const session = createBlueprintParameterSession();
    const parameter = session.number('Index', { defaultValue: 0 });
    const template = createSelectorConfigurationTemplate(session, {
      operation: 'select',
      input: producer.config.input,
      selectMax: true,
      index: parameter,
    });
    const capture = createExecutedProducerCaptureReference(execution, captureId);
    const missingSet = createBlueprintConfigurationSet(session, [
      { key: 'selector', kind: 'selector', template },
    ]);
    expect(() => bindExecutedPlanConfigurationSet(execution, missingSet, [])).toThrow(
      'missing Producer capture assignment',
    );

    const duplicateSet = createBlueprintConfigurationSet(session, [
      { key: 'selector-a', kind: 'selector', template },
      { key: 'selector-b', kind: 'selector', template },
    ]);
    expect(() =>
      bindExecutedPlanConfigurationSet(execution, duplicateSet, [
        { key: 'selector-a', captureId: capture },
        { key: 'selector-b', captureId: capture },
      ]),
    ).toThrow('Producer capture');
  });

  test('preserves parameter-free Selector defaults and reports wrong slot kinds at the value span', () => {
    const parameterFreeSource = {
      path: 'parameter-free-selector.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const selected = Selector({ input, operation: 'select' });
output += selected;`,
    };
    const parameterFree = compileSourceProgram(parameterFreeSource, parameterHost());
    const directPlan = canonicalDirectPlan(
      executeElaborationProgram(transformElaborationModule(parseFile(parameterFreeSource)), {
        trustedEntityReplayContext: parameterHost().trustedEntityReplayContext,
        entityPrototypeResolver: parameterHost().entityPrototypeResolver,
      }),
    );
    expect(parameterFree.pipelineDiagnostics).toEqual([]);
    expect(listSourceCompilationParameters(parameterFree)).toEqual([]);
    expect(parameterFree.plan).toEqual(directPlan);
    expect(parameterFree.plan?.producers).toMatchObject([
      { kind: 'selector', operation: 'select', selectMax: true, index: 0 },
    ]);

    const wrongSlotSource = `const numberParameter = Param.number('Not a signal', 4);
const input = new Network();
Selector({ input, operation: 'count', output: numberParameter });`;
    const wrongSlot = compileSourceProgram(
      { path: 'selector-wrong-parameter-kind.factorio.ts', text: wrongSlotSource },
      parameterHost(),
    );
    expect(wrongSlot.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2027',
        message: expect.stringContaining('$.output'),
        severity: 'error',
        span: expect.objectContaining({ start: wrongSlotSource.lastIndexOf('numberParameter') }),
      }),
    ]);

    const variableConfigurationSource = `const numberParameter = Param.number('Not a signal', 4);
const input = new Network();
const configuration: unknown = { input, operation: 'count', output: numberParameter };
Selector(configuration);`;
    const variableConfiguration = compileSourceProgram(
      { path: 'selector-variable-configuration.factorio.ts', text: variableConfigurationSource },
      parameterHost(),
    );
    expect(variableConfiguration.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2027',
        message: expect.stringContaining('$.output'),
        span: expect.objectContaining({
          start: variableConfigurationSource.lastIndexOf('configuration'),
          end: variableConfigurationSource.lastIndexOf('configuration') + 'configuration'.length,
        }),
      }),
    ]);

    const symbolicMaxSource = `const max = Param.signal('Max', Signal('virtual', 'signal-max'));
const input = new Network();
Selector({ input, operation: 'select', selectMax: max, index: 0 });`;
    const symbolicMax = compileSourceProgram(
      { path: 'selector-symbolic-max.factorio.ts', text: symbolicMaxSource },
      parameterHost(),
    );
    expect(symbolicMax.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        span: expect.objectContaining({ start: symbolicMaxSource.lastIndexOf('max') }),
      }),
    ]);
  });

  test('rejects foreign and forged handles in exact Selector parameter slots', () => {
    const foreignKey = Symbol.for('comblang.test.foreign-selector-parameter');
    const forgedKey = Symbol.for('comblang.test.forged-selector-parameter');
    const globalRecord = globalThis as Record<PropertyKey, unknown>;
    const previous = new Map<PropertyKey, { readonly had: boolean; readonly value: unknown }>([
      [
        foreignKey,
        { had: Object.hasOwn(globalRecord, foreignKey), value: globalRecord[foreignKey] },
      ],
      [forgedKey, { had: Object.hasOwn(globalRecord, forgedKey), value: globalRecord[forgedKey] }],
    ]);
    globalRecord[foreignKey] = createBlueprintParameterSession().number('foreign', {
      defaultValue: 5,
    });
    globalRecord[forgedKey] = { kind: 'number', label: 'forged', defaultValue: 5 };
    try {
      for (const [key, message] of [
        ['comblang.test.foreign-selector-parameter', 'different parameter session'],
        ['comblang.test.forged-selector-parameter', 'unregistered parameter-like object'],
      ] as const) {
        const text = `const local = Param.number('Local', 1);
const input = new Network();
Selector({ input, operation: 'select', index: globalThis[Symbol.for('${key}')] });`;
        const compilation = compileSourceProgram(
          { path: 'selector-foreign-parameter.factorio.ts', text },
          parameterHost(),
        );
        expect(compilation.pipelineDiagnostics).toEqual([
          expect.objectContaining({
            code: 'RT2027',
            message: expect.stringContaining(message),
            span: expect.objectContaining({ start: text.lastIndexOf('globalThis') }),
          }),
        ]);
      }
    } finally {
      for (const [key, value] of previous) {
        if (value.had) globalRecord[key] = value.value;
        else delete globalRecord[key];
      }
    }
  });

  test('maps captured Selector templates by stable IDs after Plan producer reordering', () => {
    const environment = parameterHost();
    const program = transformElaborationModule(
      parseFile({
        path: 'selector-reordered-plan-captures.factorio.ts',
        text: `const firstIndex = Param.number('First index', 1);
const secondIndex = Param.number('Second index', 2);
const inputA = new Network();
const inputB = new Network();
const outputA = new Network();
const outputB = new Network();
outputA += Selector({ input: inputA, operation: 'select', index: firstIndex });
outputB += Selector({ input: inputB, operation: 'select', index: secondIndex });`,
      }),
      { testContextName: 't' },
    );
    const dynamic = executeElaborationProgramWithParameters(program, environment);
    expect(dynamic.selectorTemplates).toHaveLength(2);
    const captureValues = new Map([
      [dynamic.selectorTemplates[0]!.captureId, 8],
      [dynamic.selectorTemplates[1]!.captureId, 13],
    ]);
    const reorderedPlan = {
      ...dynamic.plan,
      producers: [...dynamic.plan.producers].reverse(),
    };
    const reordered = { ...dynamic, plan: reorderedPlan };
    const lowered = tryElaborateDirectPlan(reorderedPlan, environment.trustedEntityReplayContext);
    expect(lowered.diagnostics).toEqual([]);

    const bound = bindCapturedSourceConfigurationTemplates(reordered, lowered.execution!, [
      { parameter: dynamic.parameters[0]!.handle, value: 8 },
      { parameter: dynamic.parameters[1]!.handle, value: 13 },
    ]);
    const physicalCaptures = lowered.execution!.debug.scopes.flatMap((scope) => scope.producers);
    for (const physical of physicalCaptures) {
      const captureId = physical.descriptor.debugCaptureIds?.find((id) => captureValues.has(id));
      if (captureId === undefined) throw new Error('Expected a captured Selector producer.');
      expect(bound.producers.find(({ id }) => id === physical.id)).toMatchObject({
        kind: 'selector',
        config: { index: captureValues.get(captureId) },
      });
    }
  });

  test('rejects a capture ID shared by distinct Plan producers during lowering', () => {
    const environment = parameterHost();
    const program = transformElaborationModule(
      parseFile({
        path: 'selector-duplicate-plan-capture.factorio.ts',
        text: `const firstIndex = Param.number('First index', 1);
const secondIndex = Param.number('Second index', 2);
const inputA = new Network();
const inputB = new Network();
const outputA = new Network();
const outputB = new Network();
outputA += Selector({ input: inputA, operation: 'select', index: firstIndex });
outputB += Selector({ input: inputB, operation: 'select', index: secondIndex });`,
      }),
      { testContextName: 't' },
    );
    const dynamic = executeElaborationProgramWithParameters(program, environment);
    const duplicateId = dynamic.plan.producers[0]!.debugCaptureIds![0]!;
    const duplicatePlan = {
      ...dynamic.plan,
      producers: dynamic.plan.producers.map((producer, index) =>
        index === 1 ? { ...producer, debugCaptureIds: [duplicateId] } : producer,
      ),
    };
    const lowered = tryElaborateDirectPlan(duplicatePlan, environment.trustedEntityReplayContext);
    expect(lowered.diagnostics).toEqual([
      expect.objectContaining({
        code: 'RT1001',
        message: expect.stringContaining('$.producers[1].debugCaptureIds[0]'),
      }),
    ]);
  });

  test('rejects duplicate Plan and linked Entity materialization targets atomically', () => {
    const environment = parameterHost();
    const program = transformElaborationModule(
      parseFile({
        path: 'selector-duplicate-materialization-targets.factorio.ts',
        text: `const firstIndex = Param.number('First index', 1);
const secondIndex = Param.number('Second index', 2);
const inputA = new Network();
const inputB = new Network();
const outputA = new Network();
const outputB = new Network();
outputA += Selector({ input: inputA, operation: 'select', index: firstIndex });
outputB += Selector({ input: inputB, operation: 'select', index: secondIndex });`,
      }),
      { testContextName: 't' },
    );
    const dynamic = executeElaborationProgramWithParameters(program, environment);
    const lowered = tryElaborateDirectPlan(dynamic.plan, environment.trustedEntityReplayContext);
    expect(lowered.diagnostics).toEqual([]);
    const bound = bindCapturedSourceConfigurationTemplatesWithRelations(
      dynamic,
      lowered.execution!,
    );
    expect(bound.captureRelations).toHaveLength(2);
    const [first, second] = bound.captureRelations;
    if (first === undefined || second === undefined) {
      throw new Error('Expected two validated Selector capture relations.');
    }
    const originalPlan = structuredClone(dynamic.plan);
    const originalCircuit = structuredClone(bound.circuit);

    expect(() => materializeCapturedPlan(dynamic.plan, [first, first], bound.circuit)).toThrow(
      'Captured configuration no longer matches its Direct Plan producer.',
    );

    const firstEntityId = dynamic.plan.producers[first.planIndex]?.entityId;
    const secondEntityId = dynamic.plan.producers[second.planIndex]?.entityId;
    if (firstEntityId === undefined || secondEntityId === undefined) {
      throw new Error('Expected linked physical Entities for both Selector producers.');
    }
    expect(firstEntityId).not.toBe(secondEntityId);
    const duplicateEntityPlan = {
      ...dynamic.plan,
      producers: dynamic.plan.producers.map((producer, index) =>
        index === second.planIndex ? { ...producer, entityId: firstEntityId } : producer,
      ),
    };
    expect(() =>
      materializeCapturedPlan(duplicateEntityPlan, [first, second], bound.circuit),
    ).toThrow('Captured configuration no longer matches its Direct Plan producer.');
    expect(dynamic.plan).toEqual(originalPlan);
    expect(bound.circuit).toEqual(originalCircuit);
  });

  test('captures repeated physical Selectors and rolls back templates with failed instances', () => {
    const environment = parameterHost();
    const source = `const index = Param.number('Index', 1);
const inputA = new Network();
const inputB = new Network();
function Gate(input: Network) {
  const selector = Selector({ input, operation: 'select', index });
  const sink = new Network();
  sink += selector;
  return selector;
}
const first = t.instantiate(Gate, inputA);
const second = t.instantiate(Gate, inputB);
const outputA = new Network();
const outputB = new Network();
outputA += first.value;
outputB += second.value;`;
    const parsed = parseFile({ path: 'selector-capture-rollback.factorio.ts', text: source });
    const program = transformElaborationModule(parsed, { testContextName: 't' });
    const dynamic = executeElaborationProgramWithParameters(program, environment);

    expect(dynamic.plan.producers.filter(({ kind }) => kind === 'selector')).toHaveLength(2);
    expect(dynamic.plan.entities).toHaveLength(2);
    expect(dynamic.selectorTemplates).toHaveLength(2);
    expect(new Set(dynamic.selectorTemplates.map(({ captureId }) => captureId)).size).toBe(2);
    const lowered = tryElaborateDirectPlan(dynamic.plan, environment.trustedEntityReplayContext);
    expect(lowered.diagnostics).toEqual([]);
    const bound = bindCapturedSourceConfigurationTemplates(dynamic, lowered.execution!, [
      { parameter: dynamic.parameters[0]!.handle, value: 8 },
    ]);
    expect(
      bound.producers.filter(({ kind }) => kind === 'selector').map(({ config }) => config),
    ).toMatchObject([
      { operation: 'select', index: 8 },
      { operation: 'select', index: 8 },
    ]);
    const missingCapture = {
      ...dynamic,
      selectorTemplates: dynamic.selectorTemplates.map((entry) => ({
        ...entry,
        captureId: 'missing-selector-capture',
      })),
    };
    expect(() =>
      bindCapturedSourceConfigurationTemplates(missingCapture, lowered.execution!),
    ).toThrow('capture must identify exactly one source Selector Producer');
    const duplicateCapture = {
      ...dynamic,
      selectorTemplates: [...dynamic.selectorTemplates, dynamic.selectorTemplates[0]!],
    };
    expect(() =>
      bindCapturedSourceConfigurationTemplates(duplicateCapture, lowered.execution!),
    ).toThrow('Selector capture IDs must be unique');

    const rollbackSource = `const index = Param.number('Index', 1);
function Broken(input: Network) {
  const selector = Selector({ input, operation: 'select', index });
  const sink = new Network();
  sink += selector;
  const invalid: unknown = 1;
  Selector(invalid);
}
const input = new Network();
try { t.instantiate(Broken, input); } catch {}
const selector = Selector({ input, operation: 'select', index });
const output = new Network();
output += selector;`;
    const rollbackProgram = transformElaborationModule(
      parseFile({ path: 'selector-failed-instance.factorio.ts', text: rollbackSource }),
      { testContextName: 't' },
    );
    const rolledBack = executeElaborationProgramWithParameters(rollbackProgram, environment);
    expect(rolledBack.plan.producers.filter(({ kind }) => kind === 'selector')).toHaveLength(1);
    expect(rolledBack.plan.entities).toHaveLength(1);
    expect(rolledBack.plan.debugInstances).toEqual([]);
    expect(rolledBack.selectorTemplates).toHaveLength(1);
    expect(rolledBack.selectorTemplates[0]?.captureId).toBe(
      rolledBack.plan.producers[0]?.debugCaptureIds?.[0],
    );
  });

  test('binds Selector parameters alongside Arithmetic, Constant, and Decider captures', () => {
    const text = `${source}
const selector = Selector({ input, operation: 'select', index: amount });
const literalSelector = Selector({ input, operation: 'select', index: 4 });
const selectorInput = new Network();
selectorInput += selector;
selectorInput += literalSelector;
const consumer = Arithmetic({ left: selectorInput[A], operation: 'add', right: amount, output: B });
output += consumer;`;
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      { path: 'mixed-source-configuration-parameters.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers.map(({ kind }) => kind)).toEqual([
      'arithmetic',
      'constant',
      'decider',
      'selector',
      'selector',
      'arithmetic',
    ]);

    const declarations = listSourceCompilationParameters(compilation);
    const original = compilation.execution?.circuit.ir;
    const originalCaptureIds = compilation.plan?.producers.map(
      ({ debugCaptureIds }) => debugCaptureIds,
    );
    const defaults = bindSourceCompilationParameters(compilation, []);
    expect(defaults).toEqual(original);
    const bound = bindSourceCompilationParameters(compilation, [
      { parameter: declarations[0]!.parameter, value: 9 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
    ]);
    expect(bound.producers.find(({ kind }) => kind === 'selector')).toMatchObject({
      kind: 'selector',
      config: { operation: 'select', index: 9 },
    });
    expect(
      bound.producers.filter(({ kind }) => kind === 'arithmetic').map(({ config }) => config),
    ).toMatchObject([
      {
        right: { kind: 'constant', value: 9 },
        output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
      },
      {
        right: { kind: 'constant', value: 9 },
        output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
      },
    ]);
    expect(bound.networks).toEqual(original?.networks);
    expect(bound.entities.map(({ id }) => id)).toEqual(original?.entities.map(({ id }) => id));
    expect(bound.producers.map(({ id }) => id)).toEqual(original?.producers.map(({ id }) => id));
    expect(compilation.plan?.producers.map(({ debugCaptureIds }) => debugCaptureIds)).toEqual(
      originalCaptureIds,
    );
    expect(compilation.execution?.circuit.ir).toEqual(original);
    expect(bindSourceCompilationParameters(compilation, [])).toEqual(defaults);
    const rebound = bindSourceCompilationParameters(compilation, [
      { parameter: declarations[0]!.parameter, value: 11 },
      {
        parameter: declarations[1]!.parameter,
        value: { type: 'virtual', name: 'signal-D' },
      },
    ]);
    expect(
      rebound.producers.filter(({ kind }) => kind === 'arithmetic').map(({ config }) => config),
    ).toMatchObject([
      { right: { kind: 'constant', value: 11 } },
      { right: { kind: 'constant', value: 11 } },
    ]);
    expect(rebound.producers.map(({ id }) => id)).toEqual(original?.producers.map(({ id }) => id));
    expect(compilation.plan?.producers.map(({ debugCaptureIds }) => debugCaptureIds)).toEqual(
      originalCaptureIds,
    );
    const artifact = sourceCompilationArtifact(compilation);
    expect(artifact).not.toHaveProperty('selectorTemplates');
    expect(JSON.stringify(bound)).not.toContain('Amount');
    expect(JSON.stringify(bound)).not.toContain('Selected signal');
    expect(sourceExecutions).toBe(1);
  });

  test.each(['to', 'as'] as const)(
    'keeps pending Arithmetic topology, placement, and linked output after .%s binding',
    (binding) => {
      let sourceExecutions = 0;
      const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const initialOutput = Param.signal('Initial output', A);
const amount = Param.number('Amount', 5);
const red = new Network<R>();
const green = new Network<G>();
const destination = new Network();
const equalDestination = new Network();
const unshadowedDestination = new Network();
const arithmetic = Arithmetic({
  left: Each(pair(red, green)), operation: 'add', right: (amount + 1) * 2, output: initialOutput,
}).at(4, 5);
${binding === 'as' ? 'arithmetic.as(B); arithmetic.to(destination);' : 'arithmetic.to(destination, B);'}
to(equalDestination)[A] += Arithmetic({
  left: 1, operation: 'add', right: amount, output: initialOutput,
});
unshadowedDestination += Arithmetic({
  left: 1, operation: 'add', right: 2, output: initialOutput,
});`;
      const compilation = compileSourceProgram(
        { path: `pending-arithmetic-${binding}-output-binding.factorio.ts`, text },
        parameterHost(),
        [],
        (stage) => {
          if (stage === 'execute') sourceExecutions += 1;
        },
      );

      expect(compilation.pipelineDiagnostics).toEqual([]);
      expect(compilation.plan?.producers).toMatchObject([
        {
          kind: 'arithmetic',
          left: { kind: 'each', refKind: 'pair', networks: ['red', 'green'] },
          operation: 'add',
          right: { kind: 'constant', value: 12 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
          debugCaptureIds: [expect.any(String)],
        },
        {
          kind: 'arithmetic',
          right: { kind: 'constant', value: 5 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          kind: 'arithmetic',
          right: { kind: 'constant', value: 2 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
      ]);
      expect(compilation.plan?.entities).toMatchObject([
        {
          placement: { x: 4, y: 5 },
          configuration: {
            mode: 'arithmetic',
            left: { kind: 'each', refKind: 'pair', networks: ['red', 'green'] },
            right: { kind: 'constant', value: 12 },
            output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
          },
        },
        {
          configuration: {
            mode: 'arithmetic',
            right: { kind: 'constant', value: 5 },
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
        },
        {
          configuration: {
            mode: 'arithmetic',
            right: { kind: 'constant', value: 2 },
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
        },
      ]);
      expect(compilation.execution?.circuit.ir.entities).toMatchObject([
        {
          configuration: {
            mode: 'arithmetic',
            output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
          },
        },
        {
          configuration: {
            mode: 'arithmetic',
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
        },
        {
          configuration: {
            mode: 'arithmetic',
            output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
          },
        },
      ]);
      expect(JSON.stringify(compilation.plan)).not.toContain('pendingConfiguration');
      expect(
        listSourceCompilationParameters(compilation).map(({ kind, label }) => ({ kind, label })),
      ).toEqual([
        { kind: 'signal', label: 'Initial output' },
        { kind: 'number', label: 'Amount' },
      ]);
      const parameters = listSourceCompilationParameters(compilation);
      const originalArtifact = structuredClone(sourceCompilationArtifact(compilation));
      const originalCaptureIds = compilation.plan?.producers.map(
        ({ debugCaptureIds }) => debugCaptureIds,
      );
      const rebound = bindSourceCompilationParameters(compilation, [
        {
          parameter: parameters[0]!.parameter,
          value: signal('virtual', 'signal-C'),
        },
        { parameter: parameters[1]!.parameter, value: 9 },
      ]);
      expect(
        rebound.producers.filter(({ kind }) => kind === 'arithmetic').map(({ config }) => config),
      ).toMatchObject([
        {
          right: { kind: 'constant', value: 20 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        },
        {
          right: { kind: 'constant', value: 9 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          right: { kind: 'constant', value: 2 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-C') },
        },
      ]);
      expect(rebound.entities.map(({ configuration }) => configuration)).toMatchObject([
        {
          mode: 'arithmetic',
          right: { kind: 'constant', value: 20 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        },
        {
          mode: 'arithmetic',
          right: { kind: 'constant', value: 9 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          mode: 'arithmetic',
          right: { kind: 'constant', value: 2 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-C') },
        },
      ]);
      const reset = bindSourceCompilationParameters(compilation, []);
      expect(
        reset.producers.filter(({ kind }) => kind === 'arithmetic').map(({ config }) => config),
      ).toMatchObject([
        {
          right: { kind: 'constant', value: 12 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        },
        {
          right: { kind: 'constant', value: 5 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          right: { kind: 'constant', value: 2 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
      ]);
      const reboundAgain = bindSourceCompilationParameters(compilation, [
        { parameter: parameters[0]!.parameter, value: signal('virtual', 'signal-D') },
        { parameter: parameters[1]!.parameter, value: 7 },
      ]);
      expect(
        reboundAgain.producers
          .filter(({ kind }) => kind === 'arithmetic')
          .map(({ config }) => config),
      ).toMatchObject([
        {
          right: { kind: 'constant', value: 16 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-B') },
        },
        {
          right: { kind: 'constant', value: 7 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-A') },
        },
        {
          right: { kind: 'constant', value: 2 },
          output: { kind: 'signal', signal: signal('virtual', 'signal-D') },
        },
      ]);
      expect(compilation.plan?.producers.map(({ debugCaptureIds }) => debugCaptureIds)).toEqual(
        originalCaptureIds,
      );
      expect(sourceCompilationArtifact(compilation)).toEqual(originalArtifact);
      expect(sourceExecutions).toBe(1);
    },
  );

  test('catches invalid Arithmetic construction before a later pending producer', () => {
    let sourceExecutions = 0;
    const text = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network();
try { Arithmetic({ left: 1.5, operation: 'add', right: 2, output: A }); } catch {}
const output = new Network();
output += Arithmetic({ left: Each(input), operation: 'add', right: amount, output: A });`;
    const compilation = compileSourceProgram(
      { path: 'pending-arithmetic-catch-boundary.factorio.ts', text },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.producers).toMatchObject([
      {
        kind: 'arithmetic',
        left: { kind: 'each', refKind: 'single', network: 'input' },
        right: { kind: 'constant', value: 5 },
        debugCaptureIds: [expect.any(String)],
      },
    ]);
    expect(compilation.plan?.entities).toHaveLength(1);
    expect(compilation.execution?.circuit.ir.producers).toHaveLength(1);
    expect(sourceExecutions).toBe(1);
  });

  test('checks pending Arithmetic input topology before final installation', () => {
    const text = `const channel = Param.signal('Channel', Signal('virtual', 'signal-C'));
const first = new Network();
const second = new Network();
const third = new Network();
Arithmetic({
  left: Each(pair(first, second)), operation: 'add', right: Each(third), output: channel,
});`;
    const compilation = compileSourceProgram(
      { path: 'pending-arithmetic-input-topology.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'RT2009',
        message: expect.stringContaining('needs 3 logical networks on two wires'),
      }),
    ]);
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test('rejects source parameter property and reflection escapes while retaining host metadata', () => {
    const reads = [
      'amount.defaultValue;',
      'const alias = amount; alias.label;',
      'amount?.kind;',
      "amount['source'];",
      'const { defaultValue } = amount;',
      "const key = 'label'; amount[key];",
      'Object.keys(amount);',
      'Reflect.ownKeys(amount);',
      "Object.getOwnPropertyDescriptor(amount, 'label');",
      '({ ...amount });',
      'JSON.stringify(amount);',
      'if (amount.defaultValue) {}',
    ];

    for (const read of reads) {
      const text = `const amount = Param.number('Amount', 5);\n${read}`;
      const declarationStart = text.indexOf('Param.number');
      const declarationEnd = text.indexOf(');') + 1;
      const compilation = compileSourceProgram({
        path: 'parameter-property-escape.factorio.ts',
        text,
      });

      expect(compilation.pipelineDiagnostics, read).toHaveLength(1);
      const [diagnostic] = compilation.pipelineDiagnostics;
      expect(diagnostic?.severity).toBe('error');
      expect(['CP1001', 'RT2029']).toContain(diagnostic?.code);
      expect(diagnostic?.span).toBeDefined();
      expect([declarationStart, text.indexOf(read)]).toContain(diagnostic?.span?.start);
    }

    const hostCompilation = compileSourceProgram({
      path: 'parameter-host-metadata.factorio.ts',
      text: `const amount = Param.number('Amount', 5);
const ordinary = { label: 'ordinary' };
ordinary.label;`,
    });
    expect(hostCompilation.pipelineDiagnostics).toEqual([]);
    expect(listSourceCompilationParameters(hostCompilation)).toMatchObject([
      { kind: 'number', label: 'Amount', defaultValue: 5 },
    ]);
  });

  test('allocates an automatic NUMBER from all exact Constant numeric slots and keeps it on reset', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-number-constant.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Count');
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: 2 },
] }] });
const input = new Network();
const arithmeticOutput = new Network();
arithmeticOutput += Arithmetic({ left: input[A], operation: 'add', right: amount, output: B });
const selectorOutput = new Network();
selectorOutput += Selector({ input, operation: 'select', index: amount });
const deciderOutput = new Network();
deciderOutput += Decider({ condition: input[A] > amount, outputs: [amount * A] });
const lateDecider = Decider({ condition: input[A] > 0, outputs: [input[A]] });
lateDecider.then(amount * A).else(amount * A);
deciderOutput += lateDecider;`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const [declaration] = listSourceCompilationParameters(compilation);
    expect(declaration).toMatchObject({ kind: 'number', label: 'Count', defaultValue: 3 });
    expect(compilation.plan?.producers[0]).toMatchObject({
      kind: 'constant',
      configuration: {
        sections: [
          {
            multiplier: 1,
            filters: [
              { signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
              { signal: { type: 'virtual', name: 'signal-B' }, value: 2 },
            ],
          },
        ],
      },
    });
    expect(compilation.plan?.producers.slice(1)).toMatchObject([
      { kind: 'arithmetic', right: { kind: 'constant', value: 3 } },
      { kind: 'selector', operation: 'select', index: 3 },
      {
        kind: 'decider',
        condition: { kind: 'compare-signal', constant: 3 },
        outputs: [
          { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
        ],
      },
      {
        kind: 'decider',
        condition: { kind: 'compare-signal', constant: 0 },
        outputs: [
          { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
          { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
        ],
        elseOutputs: [
          { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
        ],
      },
    ]);

    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: declaration!.parameter, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(defaults.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ filters: [{ value: 3 }, { value: 2 }] }] },
    });
    expect(defaults.plan.producers[3]).toMatchObject({
      outputs: [
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
      ],
    });
    expect(defaults.plan.producers[4]).toMatchObject({
      outputs: [
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
      ],
      elseOutputs: [
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
      ],
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      configuration: { sections: [{ filters: [{ value: 9 }, { value: 2 }] }] },
    });
    expect(overridden.plan.producers[3]).toMatchObject({
      outputs: [
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 9 },
      ],
    });
    expect(overridden.plan.producers[4]).toMatchObject({
      outputs: [
        { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 9 },
      ],
      elseOutputs: [
        { kind: 'signal-constant', signal: { type: 'virtual', name: 'signal-A' }, value: 9 },
      ],
    });
    expect(reset.plan).toEqual(defaults.plan);
    expect(compilation.execution?.circuit.ir).toEqual(defaults.resolvedCircuit.ir);
    expect(sourceExecutions).toBe(1);
  });

  test.each([
    ['when with parameter first', 'output += when(input[EACH] > 0).then(amount * EACH);'],
    ['when with EACH first', 'output += when(input[EACH] > 0).then(EACH * amount);'],
    ['IF with parameter first', 'output += IF(input[EACH] > 0, amount * EACH);'],
    [
      'exact Decider with EACH first',
      'output += Decider({ condition: input[EACH] > 0, outputs: [EACH * amount] });',
    ],
  ])('binds a number parameter in an EACH constant output: %s', (_form, outputSource) => {
    for (const defaultValue of ['5', 'undefined']) {
      let sourceExecutions = 0;
      const compilation = compileSourceProgram(
        {
          path: 'parameter-each-output.factorio.ts',
          text: `const amount = Param.number('Count', ${defaultValue});
const input = new Network();
const output = new Network();
${outputSource}`,
        },
        parameterHost(),
        [],
        (stage) => {
          if (stage === 'execute') sourceExecutions += 1;
        },
      );
      expect(compilation.pipelineDiagnostics).toEqual([]);
      const declaration = listSourceCompilationParameters(compilation)[0]!;
      const parameter = declaration.parameter;
      const originalDefault = declaration.defaultValue;
      const original = bindSourceCompilationCircuit(compilation);
      const overridden = bindSourceCompilationCircuit(compilation, [{ parameter, value: 9 }]);
      const reset = bindSourceCompilationCircuit(compilation, []);
      expect(original.plan.producers[0]).toMatchObject({
        kind: 'decider',
        outputs: [{ kind: 'each-constant', value: originalDefault }],
      });
      expect(overridden.plan.producers[0]).toMatchObject({
        kind: 'decider',
        outputs: [{ kind: 'each-constant', value: 9 }],
      });
      expect(reset.plan).toEqual(original.plan);
      const topology = (pair: typeof original) => ({
        planEntities: pair.plan.entities.map(({ id, profile }) => ({
          id,
          profile: profile.profileId,
        })),
        planProducers: pair.plan.producers.map(({ entityId, kind }) => ({ entityId, kind })),
        circuitEntities: pair.resolvedCircuit.ir.entities.map(({ id, placement }) => ({
          id,
          placement,
        })),
        circuitProducers: pair.resolvedCircuit.ir.producers.map(({ id, entityId }) => ({
          id,
          entityId,
        })),
        networks: pair.resolvedCircuit.ir.networks,
        networkPairs: pair.plan.networkPairs,
      });
      expect(topology(overridden)).toEqual(topology(original));
      expect(topology(reset)).toEqual(topology(original));
      expect(sourceExecutions).toBe(1);
    }
  });

  test.each([
    ['qualified Anything selection', 'amount * Anything(input)'],
    ['qualified Everything selection', 'amount * Everything(input)'],
    ['reversed qualified Anything selection', 'Anything(input) * amount'],
    ['reversed qualified Everything selection', 'Everything(input) * amount'],
    ['Signal parameter', 'channel * EACH'],
  ])('does not accept %s as a parameterized Decider count output', (_kind, expression) => {
    const text = `const amount = Param.number('Count', 5);
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
output += when(input[Signal('virtual', 'signal-A')] > 0).then(${expression});`;
    const compilation = compileSourceProgram(
      { path: 'unsupported-parameterized-decider-count.factorio.ts', text },
      parameterHost(),
    );

    expect(compilation.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({
        code: 'RT2027',
        severity: 'error',
        span: expect.objectContaining({
          fileId: compilation.fileId,
          start: text.indexOf(expression),
          end: text.indexOf(expression) + expression.length,
        }),
      }),
    );
  });

  test('reserves a later EACH constant count before choosing an automatic Decider output count', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-parameter-each-output.factorio.ts',
        text: `const amount = Param.number('Count');
const input = new Network();
const output = new Network();
const parameterized = Decider({ condition: input[EACH] > amount, outputs: [amount * EACH] });
output += parameterized;
parameterized.then(EACH * amount).else(amount * EACH);
const laterReservation = Decider({ condition: input[EACH] > 0, outputs: [1 * EACH] });
output += laterReservation;`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!;
    expect(parameter).toMatchObject({ kind: 'number', defaultValue: 2 });

    const original = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(original.plan.producers).toMatchObject([
      {
        kind: 'decider',
        condition: { kind: 'compare-each', constant: 2 },
        outputs: [
          { kind: 'each-constant', value: 2 },
          { kind: 'each-constant', value: 2 },
        ],
        elseOutputs: [{ kind: 'each-constant', value: 2 }],
      },
      { kind: 'decider', outputs: [{ kind: 'each-constant', value: 1 }] },
    ]);
    expect(overridden.plan.producers).toMatchObject([
      {
        outputs: [
          { kind: 'each-constant', value: 9 },
          { kind: 'each-constant', value: 9 },
        ],
        elseOutputs: [{ kind: 'each-constant', value: 9 }],
      },
      { outputs: [{ kind: 'each-constant', value: 1 }] },
    ]);
    expect(reset.plan).toEqual(original.plan);
    expect(overridden.plan.entities.map(({ id }) => id)).toEqual(
      original.plan.entities.map(({ id }) => id),
    );
    expect(sourceExecutions).toBe(1);
  });

  test('reserves derived and literal Decider output counts before automatic defaults', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-default-derived-decider-output.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Base', 0);
const automatic = Param.number('Automatic');
const next = amount + 1;
const input = new Network();
const output = new Network();
output += Decider({ condition: input[EACH] > 0, outputs: [next * A, 1 * B, automatic * EACH] });`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameters = listSourceCompilationParameters(compilation);
    expect(parameters.map(({ defaultValue }) => defaultValue)).toEqual([0, 2]);
    const base = parameters[0]!.parameter;
    const automatic = parameters[1]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: base, value: 4 },
      { parameter: automatic, value: 8 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);

    expect(defaults.plan.producers).toMatchObject([
      {
        kind: 'decider',
        outputs: [
          { kind: 'signal-constant', value: 1 },
          { kind: 'signal-constant', value: 1 },
          { kind: 'each-constant', value: 2 },
        ],
      },
    ]);
    expect(overridden.plan.producers).toMatchObject([
      {
        kind: 'decider',
        outputs: [
          { kind: 'signal-constant', value: 5 },
          { kind: 'signal-constant', value: 1 },
          { kind: 'each-constant', value: 8 },
        ],
      },
    ]);
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceExecutions).toBe(1);
  });

  test('reserves later quantifier constant counts before choosing an automatic parameter default', () => {
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'automatic-parameter-quantifier-output.factorio.ts',
        text: `const amount = Param.number('Count');
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
const gate = when(input[A] > 0).then(amount * ANYTHING);
output += gate;
gate.else(ALL * amount);
const laterReservation = Decider({ condition: input[A] > 0, outputs: [1 * EVERYTHING] });
output += laterReservation;`,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const parameter = listSourceCompilationParameters(compilation)[0]!;
    expect(parameter).toMatchObject({ kind: 'number', defaultValue: 2 });

    const original = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [
      { parameter: parameter.parameter, value: 9 },
    ]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(original.plan.producers).toMatchObject([
      {
        kind: 'decider',
        outputs: [{ kind: 'wildcard-constant', wildcard: 'anything', value: 2 }],
        elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 2 }],
      },
      {
        kind: 'decider',
        outputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 1 }],
      },
    ]);
    expect(overridden.plan.producers).toMatchObject([
      {
        outputs: [{ kind: 'wildcard-constant', wildcard: 'anything', value: 9 }],
        elseOutputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 9 }],
      },
      { outputs: [{ kind: 'wildcard-constant', wildcard: 'everything', value: 1 }] },
    ]);
    expect(reset.plan).toEqual(original.plan);
    expect(overridden.plan.entities.map(({ id }) => id)).toEqual(
      original.plan.entities.map(({ id }) => id),
    );
    expect(sourceExecutions).toBe(1);
  });

  test('executes the documented automatic numeric default example with the same reset value', () => {
    const page = readFileSync(new URL('../../../docs/api/parameters.md', import.meta.url), 'utf8');
    const section = page.match(
      /^### Automatic numeric defaults\r?\n([\s\S]*?)^## Complete circuit example/m,
    )?.[1];
    const example = section?.match(/```javascript\r?\n([\s\S]*?)```/)?.[1];
    if (example === undefined)
      throw new Error('Expected the documented automatic-default example.');
    let sourceExecutions = 0;
    const compilation = compileSourceProgram(
      {
        path: 'documented-automatic-number.factorio.ts',
        text: example,
      },
      parameterHost(),
      [],
      (stage) => {
        if (stage === 'execute') sourceExecutions += 1;
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(listSourceCompilationParameters(compilation)).toMatchObject([
      { kind: 'number', label: 'Count', defaultValue: 3 },
    ]);
    const parameter = listSourceCompilationParameters(compilation)[0]!.parameter;
    const defaults = bindSourceCompilationCircuit(compilation);
    const overridden = bindSourceCompilationCircuit(compilation, [{ parameter, value: 9 }]);
    const reset = bindSourceCompilationCircuit(compilation, []);
    expect(defaults.plan.producers[0]).toMatchObject({
      configuration: {
        sections: [{ multiplier: 1, filters: [{ value: 3 }, { value: 2 }] }],
      },
    });
    expect(overridden.plan.producers[0]).toMatchObject({
      configuration: {
        sections: [{ multiplier: 1, filters: [{ value: 9 }, { value: 2 }] }],
      },
    });
    expect(reset.plan).toEqual(defaults.plan);
    expect(sourceExecutions).toBe(1);
  });
});
