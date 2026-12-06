import {
  createTrustedEntityReplayContext,
  generateBlueprintJson,
  syntheticCombinatorIoEntityProfile,
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
  transformElaborationModule,
} from '@comblang/compiler';
import { signal, SparseBus } from '@comblang/factorio';
import { parseFile, validateDslSemantics } from '@comblang/language';
import {
  loadPrototypeDatabase,
  syntheticPrototypeDatabase,
  type EntityPrototype,
} from '@comblang/prototypes';
import { sourceFileId } from '@comblang/shared';
import { canonicalizeEntityProfile } from '@comblang/compiler/entity-profile';
import type { EntityProfile } from '@comblang/compiler/entity';
import { describe, expect, test } from 'vitest';

import {
  elaborateDirectPlan,
  executeResolvedDirectPlan,
  tryElaborateDirectPlan,
  validateCanonicalDirectPlan,
} from './direct-plan.js';
import { RuntimeDiagnosticError } from './elaboration.js';
import { compileSourceProgram } from './source-compilation.js';
import { runExecutedDirectPlanTests } from './test-runner.js';
import {
  ElaborationExecutionError,
  ElaborationOperationLimitError,
  executeElaborationProgram,
} from './elaboration-program.js';

const loopSource = `const SIGNAL_A = Signal("virtual", "signal-A");

let input = CC(5 * SIGNAL_A);
let output = new Network();
for (let i = 0; i < 10; i++) {
  output += IF(input < i, 1 * SIGNAL_A);
}`;

function syntheticEntityExecutionContext(
  profiles: readonly EntityProfile[] = [
    syntheticZeroPortEntityProfile,
    syntheticSharedTwoColorEntityProfile,
  ],
) {
  return createTrustedEntityReplayContext({
    database: syntheticZeroPortEntityProfile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'comblang-synthetic-evidence-v1',
    policyIdentity: 'comblang-entity-policy-v1',
    profiles,
  });
}

function syntheticCombinatorExecutionEnvironment() {
  const prototypeNames = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles = prototypeNames.map((prototypeType) =>
    canonicalizeEntityProfile({
      ...structuredClone(syntheticCombinatorIoEntityProfile),
      ref: {
        ...syntheticCombinatorIoEntityProfile.ref,
        prototypeKey: `entity:${prototypeType}`,
        profileId: `profile:synthetic-${prototypeType}` as EntityProfile['ref']['profileId'],
      },
      prototypeType,
    }),
  );
  const context = syntheticEntityExecutionContext(profiles);
  const prototypes = new Map(
    prototypeNames.map((name) => [
      `entity:${name}`,
      {
        key: `entity:${name}` as EntityPrototype['key'],
        name,
        type: name,
        tileWidth: name === 'constant-combinator' ? 1 : 2,
        tileHeight: 1,
      },
    ]),
  );
  return {
    context,
    entityPrototypeResolver: {
      database: context.database,
      getEntity(nameOrKey: string) {
        return prototypes.get(nameOrKey);
      },
    },
  };
}

function sharedCallProfile() {
  const profile = structuredClone(syntheticSharedTwoColorEntityProfile) as unknown as Record<
    string,
    unknown
  >;
  delete profile.callProjection;
  profile.defaultReadProjection = null;
  profile.sharedCallConnector = 'circuit';
  return canonicalizeEntityProfile(profile);
}

function sharedCallEntityExecutionContext() {
  return createTrustedEntityReplayContext({
    database: syntheticZeroPortEntityProfile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'comblang-synthetic-shared-call-evidence-v1',
    policyIdentity: 'comblang-entity-policy-v1',
    profiles: [syntheticZeroPortEntityProfile, sharedCallProfile()],
  });
}

function syntheticEntityResolver(
  type = 'container',
  profiles: readonly EntityProfile[] = [
    syntheticZeroPortEntityProfile,
    syntheticSharedTwoColorEntityProfile,
  ],
) {
  const database = syntheticZeroPortEntityProfile.ref.database;
  const prototypeKeys = new Set(profiles.map(({ ref }) => ref.prototypeKey));
  return {
    database,
    getEntity(nameOrKey: string): EntityPrototype | undefined {
      if (!prototypeKeys.has(nameOrKey)) return undefined;
      return {
        key: nameOrKey as EntityPrototype['key'],
        name: nameOrKey.replace('entity:', ''),
        type,
        tileWidth: 1,
        tileHeight: 1,
      };
    },
  };
}

describe('executed elaboration program', () => {
  test('compiles the exact readonly Alias contract without adding topology', () => {
    const result = compileSourceProgram({
      path: 'readonly-alias.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> {
  return input;
}
const input = new Network();
const output = Alias(input);`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan?.networks).toHaveLength(1);
    expect(result.plan?.producers).toEqual([]);
    expect(result.plan?.networkTransfers).toEqual([]);
    expect(result.execution!.network('output').id).toBe(result.execution!.network('input').id);
  });

  test('returns a live readonly alias when static validation is bypassed', () => {
    const parsed = parseFile({
      path: 'readonly-alias-runtime.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
const input = new Network();
const output = Alias(input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.networks).toHaveLength(1);
    expect(plan.producers).toEqual([]);
    expect(plan.networkTransfers).toEqual([]);
    const execution = elaborateDirectPlan(plan);
    expect(execution.network('output').id).toBe(execution.network('input').id);
  });

  test.each([
    'const alias = input; return alias;',
    'return Alias(input);',
    'function Inner(): Readonly<Network> { return input; } return Inner();',
  ])('keeps the readonly alias live through %s', (body) => {
    const result = compileSourceProgram({
      path: 'readonly-nested-alias.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Outer(input: Readonly<Network>): Readonly<Network> { ${body} }
const input = new Network();
const output = Outer(input);
const sink = new Network();
sink += output + 0;`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.networks).toHaveLength(3); // input, sink, actual Arithmetic output
    expect(result.plan!.producers).toHaveLength(1);
    expect(result.plan!.producers[0]).toMatchObject({
      kind: 'arithmetic',
      left: { network: 'input' },
    });
    expect(result.execution!.network('output').id).toBe(result.execution!.network('input').id);
  });

  test('lets the owner write after returning an alias and reads the same electrical Network', () => {
    const result = compileSourceProgram({
      path: 'readonly-alias-owner-write.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
const input = new Network();
const alias = Alias(input);
input += CC(5 * A);
const output = new Network();
output[A] += alias[A] * 2;`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.networks).toHaveLength(4); // two declared Networks + two producer outputs
    expect(result.plan!.producers).toHaveLength(2);
    expect(result.plan!.networkTransfers).toMatchObject([
      { source: '$combinator:1:primary', destination: 'input' },
      { source: '$combinator:2:primary', destination: 'output' },
    ]);
    expect(
      runExecutedDirectPlanTests(
        result.execution!,
        `test('alias reads', ({ network, tick, expectSignal }) => {
      const A = Signal('virtual', 'signal-A');
      tick(2);
      expectSignal(network('alias'), A).toBe(5);
      expectSignal(network('output'), A).toBe(10);
    });`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });
  });

  test.each([
    'const read = (): Readonly<Network> => { return input; };',
    'const read = function (): Readonly<Network> { return input; };',
  ])('returns an ancestor readonly alias through an explicit function expression: %s', (inner) => {
    const result = compileSourceProgram({
      path: 'readonly-expression-alias.factorio.ts',
      text: `function Outer(input: Readonly<Network>): Readonly<Network> {
  ${inner}
  return read();
}
const input = new Network();
const alias = Outer(input);
input += CC();`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.execution!.network('alias').id).toBe(result.execution!.network('input').id);
    expect(result.plan!.producers).toHaveLength(1);
  });

  test('a closure may retain an explicitly returned readonly alias, not its expired parameter', () => {
    const result = compileSourceProgram({
      path: 'readonly-returned-alias-closure.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Capture(input: Readonly<Network>) {
  const alias = Alias(input);
  return () => alias + 0;
}
const input = new Network();
const read = Capture(input);
const output = new Network();
output += read();`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.producers).toHaveLength(1);
    expect(result.plan!.producers[0]).toMatchObject({
      kind: 'arithmetic',
      left: { network: 'input' },
    });
  });

  test.each([
    ['write', '', 'alias += CC(1 * A)', 'alias += CC(1 * A)', 'RT2015'],
    ['take destination', '', 'alias.take(destination)', 'alias.take(destination)', 'RT2015'],
    ['take source', '', 'destination.take(alias)', 'destination.take(alias)', 'RT2015'],
    ['Move argument', '', 'Advance(alias)', 'alias', 'RT2015'],
    ['consumed owner', 'destination.take(input);', 'alias + 0', 'alias + 0', 'RT2012'],
    ['moved owner', 'const moved = Advance(input);', 'alias + 0', 'alias + 0', 'RT2012'],
    ['lost owner', 'Drop(input);', 'alias + 0', 'alias + 0', 'RT2019'],
    [
      'stale return source',
      'destination.take(input);',
      'Dynamic(alias)',
      'return value;',
      'RT2012',
    ],
  ])(
    'rejects %s through a returned readonly alias at its use span',
    (_name, preparation, use, expectedSpan, code) => {
      const parsed = parseFile({
        path: 'readonly-alias-invalid-use.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Dynamic(value: any): Readonly<Network> { return value; }
function Advance(input: Move<Network>): Network { return input; }
function Drop(input: Move<Network>): void {}
const input = new Network();
const destination = new Network();
const alias = Alias(input);
${preparation}
${use};`,
      });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected invalid readonly alias use.');
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe(code);
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expectedSpan);
        if (code === 'RT2012' || code === 'RT2019')
          expect(failure.related!.length).toBeGreaterThan(0);
      }
    },
  );

  test.each([
    ['owned', 'Readonly<Network>', ': Network', 'return input;', 'RT2017'],
    ['unannotated', 'Readonly<Network>', '', 'return input;', 'RT2017'],
    ['array', 'Readonly<Network>', '', 'return [input];', 'RT2017'],
    ['object', 'Readonly<Network>', '', 'return { input };', 'RT2017'],
    ['Ref', 'Ref<Network>', ': Readonly<Network>', 'return input;', 'RT2017'],
    [
      'Ref readonly projection',
      'Ref<Network>',
      ': Readonly<Network>',
      "return input[Signal('virtual', 'signal-A')].network;",
      'RT2017',
    ],
    [
      'pair',
      'Readonly<Network>',
      ': Readonly<Network>',
      'return pair(input, new Network());',
      'RT2022',
    ],
  ])(
    'keeps %s escapes outside the readonly alias exception',
    (_name, parameter, annotation, statement, code) => {
      const parsed = parseFile({
        path: 'readonly-alias-boundary.factorio.ts',
        text: `function Leak(input: ${parameter})${annotation} { ${statement} }
const input = new Network();
const escaped = Leak(input);`,
      });
      expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
        expect.objectContaining({ code }),
      );
    },
  );

  test('cannot promote a readonly result through an unrestricted parameter and owned return', () => {
    const parsed = parseFile({
      path: 'readonly-alias-bare-return.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Wrong(input: Network): Network { return Alias(input); }
const input = new Network();
const output = Wrong(input);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([expect.objectContaining({ code: 'CL1040' })]);
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test.each([
    'return function Delayed(): Readonly<Network> { return input; };',
    'function Inner(): Readonly<Network> { return input; } const alias = Inner(); return () => alias + 0;',
  ])('does not refresh an expired parameter retained by a closure: %s', (body) => {
    const parsed = parseFile({
      path: 'readonly-alias-expired.factorio.ts',
      text: `function Capture(input: Readonly<Network>) { ${body} }
const input = new Network();
const delayed = Capture(input);
const output = delayed();`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test('supports ancestor-owned aliases within the ancestor but rejects re-exporting its local readonly view', () => {
    const source = `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Outer(): Network {
  const input = new Network();
  const alias = Alias(input);
  input += CC();
  const output = new Network();
  output += alias + 0;
  return output;
}
const output = Outer();`;
    const result = compileSourceProgram({ path: 'ancestor-owned-alias.factorio.ts', text: source });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.networks).toHaveLength(4);
    expect(result.plan!.producers).toHaveLength(2);
    const parsed = parseFile({
      path: 'local-readonly-view.factorio.ts',
      text: source
        .replace('Outer(): Network', 'Outer(): Readonly<Network>')
        .replace('return output;', 'return alias;'),
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test.each(['red', 'green'] as const)(
    'preserves return color requirements on the same %s alias',
    (color) => {
      const parsed = parseFile({
        path: 'readonly-alias-color.factorio.ts',
        text: `function Alias(input: Readonly<Network>): Readonly<Network<R>> { return input; }
const input = new Network<${color === 'red' ? 'R' : 'G'}>();
const alias = Alias(input);`,
      });
      if (color === 'green') {
        expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
          expect.objectContaining({ code: 'RT2018' }),
        );
      } else {
        const plan = executeElaborationProgram(transformElaborationModule(parsed));
        expect(plan.networks).toMatchObject([{ name: 'input', fixedColor: 'red' }]);
        expect(plan.producers).toEqual([]);
        expect(plan.networkAliases).toContainEqual(
          expect.objectContaining({ name: 'alias', network: 'input', moved: false }),
        );
      }
    },
  );

  test('retains the owned transfer for a fresh callee-created readonly output', () => {
    const result = compileSourceProgram({
      path: 'fresh-readonly-output.factorio.ts',
      text: `function Build(): Readonly<Network> {
  const local = new Network();
  return local;
}
const output = Build();`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.networks).toHaveLength(1);
    expect(result.plan!.producers).toEqual([]);
    expect(result.plan!.networkAliases).toContainEqual(
      expect.objectContaining({ name: 'output', network: 'local', moved: false }),
    );
    expect(result.execution!.network('output').id).toBe(
      result.execution!.debug.root.child('function Build').network('local').id,
    );
  });

  test('does not promote a readonly alias through a local owned annotation', () => {
    const parsed = parseFile({
      path: 'readonly-alias-annotation.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
const input = new Network();
const alias: Network = Alias(input);
alias += CC();`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2015' }),
    );
  });

  test('a returned readonly alias cannot read while a later Ref borrow is active', () => {
    const parsed = parseFile({
      path: 'readonly-alias-ref-exclusivity.factorio.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
const input = new Network();
const alias = Alias(input);
function Write(output: Ref<Network>): void { const read = alias + 0; }
Write(input);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2016' }),
    );
  });

  test('keeps a successful green readonly return on the original Network', () => {
    const result = compileSourceProgram({
      path: 'green-readonly-alias.factorio.ts',
      text: `function Alias(input: Readonly<Network<G>>): Readonly<Network<G>> { return input; }
const input = new Network();
const alias = Alias(input);`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.plan!.networks).toMatchObject([{ name: 'input', fixedColor: 'green' }]);
    expect(result.plan!.producers).toEqual([]);
    expect(result.execution!.network('alias').id).toBe(result.execution!.network('input').id);
  });

  test('executes DSL parameter and destructuring defaults through the runtime bridge', () => {
    const parsed = parseFile({
      path: 'binding-defaults.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Build(input = CC(2 * A)) { return input + 1; }
let defaultCalls = 0;
function next() { defaultCalls += 1; return 2; }
function Ordinary(first = next(), second = first + 3) { return second; }
if (Ordinary() !== 5 || defaultCalls !== 1) throw new Error('changed default evaluation');
const [first = CC(3 * A)] = [];
const { second = CC(4 * A) } = {};
const output = Build();
const sink = new Network();
sink += first + second;`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toHaveLength(5);
    expect(plan.producers[2]?.instancePath).toEqual(['function Build']);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('returns cyclic Network containers while retaining shared container references', () => {
    const parsed = parseFile({
      path: 'return-shared-network.factorio.ts',
      text: `const ordinary = {};
ordinary.self = ordinary;
function Bundle() {
  const output = new Network();
  const values = [output];
  const result = { values, alias: values, ordinary };
  result.self = result;
  result.values.push(result);
  return result;
}
const result = Bundle();
if (result.self !== result || result.values[1] !== result || result.alias !== result.values) {
  throw new Error('lost returned graph identity');
}
if (result.ordinary !== ordinary) throw new Error('copied an unchanged cycle');
result.values[0] += CC();`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.networks).toHaveLength(2);
    expect(plan.producers).toHaveLength(1);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('preserves identity of ordinary cyclic values returned from functions', () => {
    const parsed = parseFile({
      path: 'return-ordinary-cycle.factorio.ts',
      text: `const value = {};
value.self = value;
function Identity() { return value; }
if (Identity() !== value) throw new Error('ordinary return cloned a cycle');`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).not.toThrow();
  });

  test('preserves frozen and sealed return containers while transferring Networks', () => {
    const parsed = parseFile({
      path: 'return-container-integrity.factorio.ts',
      text: `function Bundle() {
  const output = new Network();
  return Object.freeze({ values: Object.freeze([output]), sealed: Object.seal({ value: 5 }) });
}
const result = Bundle();
if (!Object.isFrozen(result) || !Object.isFrozen(result.values) || !Object.isSealed(result.sealed)) {
  throw new Error('lost container integrity');
}
result.values[0] += CC();`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).not.toThrow();
  });

  test('poisons the recorder after a caught invalid ownership return', () => {
    const parsed = parseFile({
      path: 'return-atomic-validation.factorio.ts',
      text: `const external = new Network();
function Recover() {
  const output = new Network();
  try { return [output, external]; } catch {}
  output += CC();
  return output;
}
const result = Recover();
result += CC();`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2019' }),
    );
  });

  test.each([
    { invalid: '[output, { duplicate: output }]', code: 'RT2012' },
    { invalid: '[output, { borrowed: input }]', code: 'RT2017' },
    { invalid: '[output, pair(new Network(), new Network())]', code: 'RT2020' },
  ])('keeps the first fatal error after catching $invalid', ({ invalid, code }) => {
    const parsed = parseFile({
      path: 'recover-return-validation.factorio.ts',
      text: `function Recover(input: Readonly<Network>): Network {
  const output = new Network();
  function Attempt(value: Move<Network>) {
    const output = value;
    try { return ${invalid}; } catch (error) {
      if (error.code !== '${code}') throw error;
    }
    output += CC();
    return output;
  }
  return Attempt(output);
}
const output = Recover(new Network());
output += CC();`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code }),
    );
  });

  test('invalidates pre-return aliases while allowing the returned cyclic container', () => {
    const parsed = parseFile({
      path: 'return-cycle-stale-alias.factorio.ts',
      text: `const old = [];
function Bundle() {
  const output = new Network();
  old.push(output);
  const result = { output };
  result.self = result;
  return result;
}
const result = Bundle();
result.output += CC();
old[0] += CC();`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the pre-return alias to be invalidated.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2012');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('old[0] += CC()');
    }
  });

  test.each(
    ['to', 'take', 'at', 'as'].flatMap((method) =>
      [false, true].map((computed) => ({ method, computed })),
    ),
  )(
    'preserves getter-before-argument evaluation for $method (computed=$computed)',
    ({ method, computed }) => {
      const parsed = parseFile({
        path: 'ordinary-dsl-named-method.factorio.ts',
        text: `const events = [];
const object = {};
function original(value: number) {
  if (this !== object) throw new Error('lost receiver');
  events.push('call');
  return value + 1;
}
Object.defineProperty(object, '${method}', {
  configurable: true,
  get() { events.push('getter'); return original; }
});
function receiver() { events.push('receiver'); return object; }
function key() { events.push('key'); return '${method}'; }
function argument() {
  events.push('argument');
  Object.defineProperty(object, '${method}', { value() { throw new Error('looked up too late'); } });
  return 5;
}
const result = receiver()${computed ? '[key()]' : `.${method}`}(argument()${method === 'at' ? ', 2' : ''});
if (events.join(',') !== '${computed ? 'receiver,key,getter,argument,call' : 'receiver,getter,argument,call'}') {
  throw new Error('wrong evaluation order: ' + events.join(','));
}
const output = CC(result * Signal('signal-A'));`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);
      const plan = executeElaborationProgram(transformElaborationModule(parsed));
      expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 6 }] }]);
    },
  );

  test.each(['to', 'take', 'at', 'as'])(
    'keeps argument provenance in ordinary .%s calls',
    (method) => {
      const parsed = parseFile({
        path: 'dsl-named-method-source.factorio.ts',
        text: `function Read(input: Readonly<Network>): Network { return input + 0; }
const object = { ${method}: Read };
const values = [5, 6];
object.${method}(...values);`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected the argument contract to reject a number.');
      } catch (error) {
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe('RT2015');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('...values');
      }
    },
  );

  test('dispatches computed DSL methods and spread arguments by the executed receiver', () => {
    const parsed = parseFile({
      path: 'computed-dsl-method.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const mirror = new Network();
const coordinates = [10.5, -2, 8];
const destinations = [output, mirror];
let keyReads = 0;
const placementKey = { [Symbol.toPrimitive]() { keyReads++; return 'at'; } };
(input + 0)[placementKey](...coordinates)['to'](...destinations);
const extra = new Network();
output['take'](...[extra]);
(input + 1).at(...coordinates).to(...[output]);
if (keyReads !== 1) throw new Error('key evaluated repeatedly');`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toHaveLength(2);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      placement: { x: 10.5, y: -2, direction: 8 },
      destinations: [{}, {}],
      placementOrigin: { kind: 'unavailable', reason: 'dynamic-member' },
    });
    expect(plan.producers[1]?.placementOrigin).toMatchObject({
      kind: 'direct',
      reason: 'spread-arguments',
    });
    expect(plan.producers[1]?.placementOrigin).not.toHaveProperty('arguments');
    expect(plan.networkTransfers).toHaveLength(4);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test.each(['[]', '[1]', '[1, 2, 4, 8]'])(
    'rejects executed placement arity from spread %s at the call',
    (values) => {
      const parsed = parseFile({
        path: 'spread-placement-arity.factorio.ts',
        text: `const input = new Network();
const values = ${values};
(input + 0).at(...values);`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected invalid placement arity.');
      } catch (error) {
        const failure = error as ElaborationExecutionError;
        expect(failure.message).toContain('requires two or three arguments');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(
          '(input + 0).at(...values)',
        );
      }
    },
  );

  test('checks callability after arguments, but null receivers before arguments', () => {
    const parsed = parseFile({
      path: 'member-call-failures.factorio.ts',
      text: `let calls = 0;
function argument() { calls++; return 1; }
const missing = { to: 5 };
try { missing.to(argument()); } catch {}
try { null.to(argument()); } catch {}
const broken = { get to() { throw new Error('getter failed'); } };
try { broken.to(argument()); } catch {}
const throwing = { to() { throw new Error('ordinary method failed'); } };
try { throwing.to(); } catch {}
const coercion = { valueOf() { throw new Error('ordinary coercion failed'); } };
try { (coercion as any) + 1; } catch {}
if (calls !== 1) throw new Error('wrong argument evaluation');
const output = CC();`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).not.toThrow();
  });

  test('keeps suspended member-call lookup and argument provenance across yield', () => {
    const parsed = parseFile({
      path: 'yield-call-source.factorio.ts',
      text: `function Read(input: Readonly<Network>): Network { return input + 0; }
let reads = 0;
const object = { get run() { reads++; return Read; } };
const iterator = (function* () { object.run(yield 1); })();
iterator.next();
if (reads !== 1) throw new Error('getter not evaluated before suspension');
iterator.next(5);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the yielded argument to fail the Network contract.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2015');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('yield 1');
    }
  });

  test.each([
    { call: 'alias(values[0])', source: 'values[0]' },
    { call: 'alias(...values)', source: '...values' },
    { call: 'Read(...values)', source: '...values' },
    { call: 'object.read(values[0])', source: 'values[0]' },
    { call: 'functions[0](...values)', source: '...values' },
  ])('attributes Network argument failures in $call', ({ call, source }) => {
    const parsed = parseFile({
      path: 'indirect-argument-source.factorio.ts',
      text: `function Read(input: Readonly<Network>): Network { return input + 0; }
const alias = Read;
const object = { read: Read };
const functions = [Read];
const values = [5];
const output = ${call};`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected a Network argument mismatch.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2015');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(source);
    }
  });

  test('attributes a Producer kind mismatch through an alias and spread', () => {
    const parsed = parseFile({
      path: 'indirect-producer-source.factorio.ts',
      text: `function Configure(value: ArithmeticCombinator): Producer { return value; }
const alias = Configure;
const input = new Network();
const values = [IF(input > 0, input)];
const output = alias(...values);`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected a Producer kind mismatch.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('...values');
    }
  });

  test('does not apply an outer signature to a shadowing ordinary function', () => {
    const parsed = parseFile({
      path: 'runtime-function-shadow.factorio.ts',
      text: `function Gate(input: Readonly<Network>): Network { return input + 0; }
{
  const Gate = (value: number) => [value, value];
  const [a, b] = Gate(5);
  const output = CC((a + b) * Signal('virtual', 'signal-A'));
}`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 10 }] }]);
  });

  test('preserves ordinary spread evaluation order, strict this and direct eval', () => {
    const parsed = parseFile({
      path: 'ordinary-call-semantics.factorio.ts',
      text: `const events = [];
const lexical = 17;
function value(n: number) { events.push(n); return n; }
function sum(...values: number[]) {
  if (this !== undefined) throw new Error('wrong receiver');
  events.push('call');
  return values.reduce((a, b) => a + b, 0) + eval('lexical');
}
const iterable = {
  *[Symbol.iterator]() {
    events.push('spread-start');
    yield value(2);
    events.push('spread-end');
  }
};
const result = sum(value(1), ...iterable, value(3));
if (JSON.stringify(events) !== '[1,"spread-start",2,"spread-end",3,"call"]') {
  throw new Error('wrong argument evaluation order');
}
const output = CC(result * Signal('virtual', 'signal-A'));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 23 }] }]);
  });

  test('preserves computed method receivers, getters and argument evaluation order', () => {
    const parsed = parseFile({
      path: 'computed-method-call.factorio.ts',
      text: `const events = [];
const object = {
  base: 40,
  get method() {
    events.push('get');
    return function(value: number) {
      if (this !== object) throw new Error('wrong this');
      events.push('call');
      return this.base + value;
    };
  }
};
function receiver() { events.push('receiver'); return object; }
function key() { events.push('key'); return 'method'; }
function argument() { events.push('argument'); return 2; }
const result = receiver()[key()](argument());
if (events.join(',') !== 'receiver,key,get,argument,call') throw new Error('wrong order');
const output = CC(result * Signal('virtual', 'signal-A'));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 42 }] }]);
  });

  test('retains native super and private method receivers', () => {
    const parsed = parseFile({
      path: 'class-method-call.factorio.ts',
      text: `class Base { value(n: number) { return n + 1; } }
class Child extends Base {
  #extra() { return 2; }
  value(n: number) { return super.value(n) + this.#extra(); }
}
const instance = new Child();
const output = CC(instance.value(4) * Signal('virtual', 'signal-A'));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 7 }] }]);
  });

  test('keeps yield-containing method arguments in their generator scope', () => {
    const parsed = parseFile({
      path: 'yield-call-argument.factorio.ts',
      text: `const iterator = (function* () {
  const object = { base: 2, run(value: number) { return this.base + value; } };
  return object.run(yield 1);
})();
const first = iterator.next();
const last = iterator.next(5);
if (first.value !== 1 || last.value !== 7 || !last.done) throw new Error('wrong yield behavior');
const output = CC(last.value * Signal('virtual', 'signal-A'));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([{ kind: 'constant', outputs: [{ value: 7 }] }]);
  });

  test('returns Network containers without forcing getters or dropping descriptors', () => {
    const parsed = parseFile({
      path: 'return-data-descriptors.factorio.ts',
      text: `let reads = 0;
const symbolKey = Symbol('network');
function Bundle() {
  const values = [new Network()];
  values.length = 3;
  Object.defineProperty(values, 1, { get() { reads++; return 7; }, enumerable: true });
  const result = Object.create(null);
  Object.defineProperties(result, {
    network: { value: new Network(), enumerable: false, writable: false },
    values: { value: values, enumerable: true },
    lazy: { get() { reads++; return 'ok'; }, enumerable: true }
  });
  result[symbolKey] = new Network();
  return result;
}
const result = Bundle();
if (reads !== 0 || Object.getPrototypeOf(result) !== null || 2 in result.values) {
  throw new Error('return changed container semantics');
}
if (Object.getOwnPropertyDescriptor(result, 'network').enumerable !== false) throw new Error('lost descriptor');
const destination = new Network();
destination.take(result.network);
destination.take(result.values[0]);
destination.take(result[symbolKey]);
destination += CC();
if (result.lazy !== 'ok' || result.values[1] !== 7 || reads !== 2) throw new Error('getters are not lazy');
const shared = { count: 1 };
function Repeated() { return [shared, shared]; }
const repeated = Repeated();
if (repeated[0] !== shared || repeated[1] !== shared) throw new Error('lost ordinary alias');`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.networkTransfers).toHaveLength(4);
    expect(plan.producers).toHaveLength(1);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('unwinds invocation provenance after a caught parameter error', () => {
    const parsed = parseFile({
      path: 'caught-call-source.factorio.ts',
      text: `function Read(input: Readonly<Network>): Network { return input + 0; }
const alias = Read;
const values = [5, 6];
try { alias(values[0]); } catch {}
alias(values[1]);`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the second call to fail.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2015');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('values[1]');
    }
  });

  test('does not attribute an uninstrumented callback invocation to its outer caller', () => {
    const parameter = 'input: Readonly<Network>';
    const parsed = parseFile({
      path: 'native-callback-source.factorio.ts',
      text: `function Read(${parameter}): Network { return input + 0; }
const relay = (callback) => [5].map(callback);
relay(Read);`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the native callback parameter check.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2015');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(parameter);
    }
  });

  test('exposes an explicitly injected immutable prototype environment to source', async () => {
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const parsed = parseFile({
      path: 'prototype-environment.factorio.ts',
      text: `const PLATE = Signal(prototypes.item['iron-plate'].name);
const source = CC(prototypes.item['iron-plate'].stackSize * PLATE);`,
    });

    const plan = executeElaborationProgram(transformElaborationModule(parsed), { prototypes });

    expect(plan.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [{ signal: { type: 'item', name: 'iron-plate' }, value: 100 }],
      },
    ]);
  });

  test('exposes frozen native wire defines without changing ordinary properties', () => {
    const parsed = parseFile({
      path: 'source-defines.factorio.ts',
      text: `const ids = defines.wire_connector_id;
const forwarded = { defines };
const ordinary = { defines: 17 };
if (ids.circuit_red !== 1 || ids.circuit_green !== 2 ||
    ids.combinator_input_red !== 1 || ids.combinator_input_green !== 2 ||
    ids.combinator_output_red !== 3 || ids.combinator_output_green !== 4 ||
    ids.pole_copper !== 5 || ids.power_switch_left_copper !== 5 ||
    ids.power_switch_right_copper !== 6) {
  throw new Error('native wire endpoint IDs changed');
}
if (!Object.isFrozen(defines) || !Object.isFrozen(ids) ||
    forwarded.defines !== defines || ordinary.defines !== 17) {
  throw new Error('source globals or ordinary properties changed');
}
const A = Signal('virtual', 'signal-A');
const output = CC(ids.circuit_red * A);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 1 }] },
    ]);
  });

  test('finalizes executed Entity constructions from one session-local registry', () => {
    const context = createTrustedEntityReplayContext({
      database: syntheticZeroPortEntityProfile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'comblang-synthetic-evidence-v1',
      policyIdentity: 'comblang-entity-policy-v1',
      profiles: [syntheticZeroPortEntityProfile, syntheticSharedTwoColorEntityProfile],
    });
    const resolver = {
      database: context.database,
      getEntity(nameOrKey: string): EntityPrototype | undefined {
        if (
          nameOrKey !== syntheticZeroPortEntityProfile.ref.prototypeKey &&
          nameOrKey !== syntheticSharedTwoColorEntityProfile.ref.prototypeKey
        ) {
          return undefined;
        }
        return {
          key: nameOrKey as EntityPrototype['key'],
          name: nameOrKey.replace('entity:', ''),
          type: 'container',
          tileWidth: 1,
          tileHeight: 1,
        };
      },
    };
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-execution.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const first = t.entity(${JSON.stringify(syntheticZeroPortEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const alias = first;
const second = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 9, end: 18 });
if (alias !== first || first === second) throw new Error('Entity identity was not session-local');
`,
    };

    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: resolver,
    });

    expect(plan).not.toHaveProperty('version');
    if (plan.context === undefined) throw new Error('expected trusted replay context');
    expect(plan.context.profileSetIdentity).toBe(context.profileSetIdentity);
    expect(plan.entities).toHaveLength(2);
    expect(plan.entities.map(({ profile }) => profile.profileId)).toEqual([
      syntheticZeroPortEntityProfile.ref.profileId,
      syntheticSharedTwoColorEntityProfile.ref.profileId,
    ]);
    expect(plan.entities.every(({ connectorBindings }) => connectorBindings.length === 0)).toBe(
      true,
    );
  });

  test('charges one DSL call for each public Entity construction', () => {
    const context = syntheticEntityExecutionContext();
    const resolver = syntheticEntityResolver();
    const call = `t.entityFromPrototype([{ value: ${JSON.stringify(syntheticZeroPortEntityProfile.ref.prototypeKey)}, source: { start: 1, end: 8 } }], { start: 1, end: 8 });`;
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-call-budget.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `const entity = ${call}`,
    };

    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: resolver,
      dslCallBudget: 1,
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.entities).toHaveLength(1);

    expect(() =>
      executeElaborationProgram(
        { ...program, code: `const first = ${call}\nconst second = ${call}` },
        {
          trustedEntityReplayContext: context,
          entityPrototypeResolver: resolver,
          dslCallBudget: 1,
        },
      ),
    ).toThrow(ElaborationOperationLimitError);
  });

  test.each([
    { constructorName: 'Lamp', prototypeType: 'lamp' },
    { constructorName: 'Roboport', prototypeType: 'roboport' },
    { constructorName: 'Constant', prototypeType: 'constant-combinator' },
    { constructorName: 'Selector', prototypeType: 'selector-combinator' },
  ])(
    'charges one DSL call for each public $constructorName construction',
    ({ constructorName, prototypeType }) => {
      const context = syntheticEntityExecutionContext();
      const resolver = syntheticEntityResolver(prototypeType);
      const call = `t.entityFamilyFromPrototype('${constructorName}', [{ value: ${JSON.stringify(syntheticZeroPortEntityProfile.ref.prototypeKey)}, source: { start: 1, end: 8 } }], { start: 1, end: 8 });`;
      const program = {
        format: 'comblang-elaboration-js' as const,
        fileId: sourceFileId('lamp-call-budget.factorio.ts'),
        runtimeParameter: 't',
        containsUnsupportedAsync: false,
        code: `const lamp = ${call}`,
      };

      const plan = executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: resolver,
        dslCallBudget: 1,
      });
      expect(plan).not.toHaveProperty('version');
      expect(plan.entities).toHaveLength(1);

      expect(() =>
        executeElaborationProgram(
          { ...program, code: `const first = ${call}\nconst second = ${call}` },
          {
            trustedEntityReplayContext: context,
            entityPrototypeResolver: resolver,
            dslCallBudget: 1,
          },
        ),
      ).toThrow(ElaborationOperationLimitError);
    },
  );

  test('keeps Entity-family bridge dispatch closed to reviewed constructor pairs', () => {
    const context = syntheticEntityExecutionContext();
    const resolver = syntheticEntityResolver('lamp');
    const call = `t.entityFamilyFromPrototype('Unknown', [{ value: ${JSON.stringify(syntheticZeroPortEntityProfile.ref.prototypeKey)}, source: { start: 1, end: 8 } }], { start: 1, end: 8 });`;
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-family-dispatch.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `const value = ${call}`,
    };

    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: resolver,
      }),
    ).toThrow('Unknown Entity family constructor.');
  });

  test('invokes a callable Entity through the nominal runtime boundary and returns the same view', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-execution.factorio.ts',
      text: `const argument = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const called = entity(argument);
if (!Object.is(called, entity)) throw new Error('Entity call changed the live view');
const inline = Entity('entity:synthetic-shared-two-color')(argument);
if (Object.is(inline, entity)) throw new Error('distinct construction unexpectedly reused identity');`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.entities).toHaveLength(2);
    expect(plan.networks).toHaveLength(1);
    expect(plan.producers).toHaveLength(0);
    expect(plan.entities.every(({ connectorBindings }) => connectorBindings.length === 1)).toBe(
      true,
    );
  });

  test('rejects an Entity invocation when its profile has no call projection at the call span', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-non-callable.factorio.ts',
      text: `const entity = Entity('entity:synthetic-zero-port');
entity({});`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const callStart = parsed.text.indexOf('entity({})');
    expect(callStart).toBeGreaterThanOrEqual(0);
    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2027',
        span: {
          fileId: sourceFileId('entity-non-callable.factorio.ts'),
          start: callStart,
          end: callStart + 'entity({})'.length,
        },
      }),
    );
  });

  test.each(['entity()', 'entity(1, 2)'])(
    'keeps fixed callable Entity arity at exactly one argument: %s',
    (call) => {
      const context = syntheticEntityExecutionContext();
      const parsed = parseFile({
        path: 'entity-call-arity.factorio.ts',
        text: `const entity = Entity('entity:synthetic-shared-two-color');
${call};`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);

      expect(() =>
        executeElaborationProgram(transformElaborationModule(parsed), {
          trustedEntityReplayContext: context,
          entityPrototypeResolver: syntheticEntityResolver(),
        }),
      ).toThrowError(expect.objectContaining({ code: 'RT2027' }));
    },
  );

  test('keeps ordinary and structurally Entity-shaped values on normal JavaScript call errors', () => {
    const parsed = parseFile({
      path: 'entity-call-lookalike.factorio.ts',
      text: `const lookalike = { kind: 'entity', id: 'entity:1' };
lookalike({});`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'EX1001', message: 'Called value is not a function.' }),
    );
  });

  test('binds a callable Entity input once to the declared physical endpoint', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-input-bind.factorio.ts',
      text: `const input = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const first = entity(input);
if (!Object.is(first, entity)) {
  throw new Error('Entity call changed the live view');
}`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.networks).toHaveLength(1);
    expect(plan.networks[0]?.fixedColor).toBe('red');
    expect(plan.producers).toHaveLength(0);
    expect(plan.entities).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings[0]).toMatchObject({
      endpoint: { connector: 'circuit', lane: 'red', color: 'red' },
      network: plan.networks[0]?.name,
      direction: 'input',
    });
  });

  test('selects authorized physical Entity endpoints through native-name and numeric aliases', () => {
    const context = sharedCallEntityExecutionContext();
    const path = 'native-entity-port-aliases.factorio.ts';
    const parsed = parseFile({
      path,
      text: `const input = new Network<R>();
const output = new Network<G>();
const entity = Entity('entity:synthetic-shared-two-color');
const peer = Entity('entity:synthetic-shared-two-color');
entity(input);
peer(input);
output += entity;
output += peer;
if (!Object.is(entity.bind('circuit_red', peer.port('combinator_input_red')), entity)) {
  throw new Error('bind changed the Entity handle');
}
entity.bind('combinator_input_red', peer.port('circuit_red'));
entity.bind('circuit_green', peer.port(2));
entity.bind(2, peer.port('circuit_green'));
`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const compilation = compileSourceProgram(
      { path, text: parsed.text },
      {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      },
    );
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.networks).toHaveLength(2);
    expect(compilation.plan?.mandatoryCircuitWires).toHaveLength(2);
    expect(compilation.resolvedCircuit?.ir.mandatoryCircuitWires).toEqual(
      compilation.plan?.mandatoryCircuitWires,
    );
    const replay = executeResolvedDirectPlan(compilation.plan!, compilation.resolvedCircuit!);
    expect(replay.circuit.ir.mandatoryCircuitWires).toEqual(
      compilation.resolvedCircuit?.ir.mandatoryCircuitWires,
    );
    const wires = generateBlueprintJson(compilation.resolvedCircuit!.ir).blueprint.wires;
    expect(wires).toHaveLength(2);
    expect(wires.some(([, left, , right]) => left === 1 && right === 1)).toBe(true);
    expect(wires.some(([, left, , right]) => left === 2 && right === 2)).toBe(true);

    const tampered = structuredClone(compilation.plan!) as unknown as {
      mandatoryCircuitWires: {
        from: {
          target: { kind: 'entity'; entityId: string } | { kind: 'producer'; captureId: string };
          nativeWireConnectorId: number;
        };
        to: {
          target: { kind: 'entity'; entityId: string } | { kind: 'producer'; captureId: string };
          nativeWireConnectorId: number;
        };
        provenance: unknown;
      }[];
    };
    tampered.mandatoryCircuitWires[0]!.to.target = { kind: 'entity', entityId: 'entity:missing' };
    expect(validateCanonicalDirectPlan(tampered, context).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'RT1001',
        message: expect.stringContaining('$.mandatoryCircuitWires[0].to.target.entityId'),
      }),
    );

    let endpointGetterInvoked = false;
    const accessorEndpoint = Object.defineProperty({}, 'target', {
      get() {
        endpointGetterInvoked = true;
        throw new Error('endpoint target getter must not run');
      },
    });
    const accessorPlan = {
      ...compilation.plan,
      mandatoryCircuitWires: [
        {
          ...compilation.plan!.mandatoryCircuitWires![0]!,
          from: accessorEndpoint,
        },
      ],
    };
    expect(validateCanonicalDirectPlan(accessorPlan, context).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'RT1001',
        message: expect.stringContaining('$.mandatoryCircuitWires[0].from'),
      }),
    );
    expect(endpointGetterInvoked).toBe(false);
  });

  test('binds native endpoints on Constant, Arithmetic, Decider, and Selector producers', () => {
    const { context, entityPrototypeResolver } = syntheticCombinatorExecutionEnvironment();
    const parsed = parseFile({
      path: 'native-combinator-physical-endpoint-bindings.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const inputRed = new Network<R>();
const inputGreen = new Network<G>();
const outputRed = new Network<R>();
const outputGreen = new Network<G>();
const redInput = CC(1 * A);
const greenInput = CC(2 * A);
inputRed += redInput;
inputGreen += greenInput;
const arithmetic = Arithmetic({ left: inputRed[A], operation: 'add', right: inputGreen[A], output: A });
const decider = Decider({ condition: inputRed[A] > 0, outputs: [inputRed[A]] });
const selector = Selector({ input: inputRed, operation: 'count', output: A });
outputRed += arithmetic;
outputGreen += arithmetic;
outputRed += decider;
outputRed += selector;
const redPeer = CC(3 * A);
const greenPeer = CC(4 * A);
outputRed += redPeer;
outputGreen += greenPeer;
redInput.bind(1, arithmetic.port(defines.wire_connector_id.combinator_input_red));
greenInput.bind(2, arithmetic.port('combinator_input_green'));
arithmetic.bind(3, redPeer.port('circuit_red'));
arithmetic.bind(4, greenPeer.port(2));
decider.bind(3, redPeer.port(1));
selector.bind(3, redPeer.port(1));`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver,
    });
    expect(plan.mandatoryCircuitWires).toHaveLength(6);
    const execution = elaborateDirectPlan(plan, context);
    expect(execution.circuit.ir.mandatoryCircuitWires).toHaveLength(6);
    const wires = generateBlueprintJson(execution.circuit.ir).blueprint.wires;
    for (const mandatoryEdge of [
      [1, 1, 3, 1],
      [2, 2, 3, 2],
      [3, 3, 6, 1],
      [3, 4, 7, 2],
      [4, 3, 6, 1],
      [5, 3, 6, 1],
    ]) {
      expect(wires).toContainEqual(mandatoryEdge);
    }

    const staleCapturePlan = structuredClone(plan) as unknown as {
      producers: { debugCaptureIds?: string[] }[];
      mandatoryCircuitWires: {
        from: {
          target: { kind: string; captureId?: string; entityId?: string };
          nativeWireConnectorId: number;
        };
        to: {
          target: { kind: string; captureId?: string; entityId?: string };
          nativeWireConnectorId: number;
        };
      }[];
    };
    const firstProducerEndpoint = [
      staleCapturePlan.mandatoryCircuitWires[0]!.from,
      staleCapturePlan.mandatoryCircuitWires[0]!.to,
    ].find(({ target }) => target.kind === 'producer');
    expect(firstProducerEndpoint).toBeDefined();
    const staleCaptureId = firstProducerEndpoint!.target.captureId!;
    const captureOwner = staleCapturePlan.producers.find(({ debugCaptureIds }) =>
      debugCaptureIds?.includes(staleCaptureId),
    );
    expect(captureOwner).toBeDefined();
    captureOwner!.debugCaptureIds = captureOwner!.debugCaptureIds!.filter(
      (captureId) => captureId !== staleCaptureId,
    );
    expect(validateCanonicalDirectPlan(staleCapturePlan, context).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'RT1001',
        message: expect.stringContaining('captureId'),
      }),
    );

    const constantCaptures = new Set(
      plan.producers
        .filter((candidate) => candidate.kind === 'constant')
        .flatMap((candidate) => candidate.debugCaptureIds ?? []),
    );
    const invalidConstantPlan = structuredClone(plan) as unknown as {
      mandatoryCircuitWires: {
        from: {
          target: { kind: string; captureId?: string; entityId?: string };
          nativeWireConnectorId: number;
        };
        to: {
          target: { kind: string; captureId?: string; entityId?: string };
          nativeWireConnectorId: number;
        };
      }[];
    };
    const constantEndpoint = invalidConstantPlan.mandatoryCircuitWires
      .flatMap((wire) => [wire.from, wire.to])
      .find(
        ({ target, nativeWireConnectorId }) =>
          target.kind === 'producer' &&
          constantCaptures.has(target.captureId ?? '') &&
          nativeWireConnectorId === 1,
      );
    expect(constantEndpoint).toBeDefined();
    constantEndpoint!.nativeWireConnectorId = 3;
    expect(validateCanonicalDirectPlan(invalidConstantPlan, context).diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'RT1001',
        message: expect.stringContaining('Constant producers expose'),
      }),
    );
  });

  test('retains a fixed same-device feedback edge between distinct Arithmetic contacts', () => {
    const { context, entityPrototypeResolver } = syntheticCombinatorExecutionEnvironment();
    const parsed = parseFile({
      path: 'native-combinator-feedback-edge.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const feedback = new Network<R>();
const arithmetic = Arithmetic({ left: feedback[A], operation: 'add', right: 1, output: A });
feedback += arithmetic;
arithmetic.bind(1, arithmetic.port(3));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver,
    });
    expect(plan.mandatoryCircuitWires).toHaveLength(1);
    const execution = elaborateDirectPlan(plan, context);
    const blueprint = generateBlueprintJson(execution.circuit.ir).blueprint;
    expect(blueprint.wires).toEqual([[1, 1, 1, 3]]);
  });

  test.each([
    {
      name: 'an unattached physical contact',
      attachments: '',
      detail: /exactly one resolved Network/i,
    },
    {
      name: 'contacts on separate Networks',
      attachments: `const left = new Network<R>();
const right = new Network<R>();
first(left);
second(right);`,
      detail: /same resolved Network and color/i,
    },
  ])('rejects $name at the mandatory bind call', ({ name, attachments, detail }) => {
    const path = `mandatory-edge-network-proof-${name.replaceAll(' ', '-')}.factorio.ts`;
    const call = "first.bind('circuit_red', second.port('circuit_red'))";
    const text = `const first = Entity('entity:synthetic-shared-two-color');
const second = Entity('entity:synthetic-shared-two-color');
${attachments}
${call};`;
    const compilation = compileSourceProgram(
      { path, text },
      {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      },
    );
    const diagnostic = compilation.pipelineDiagnostics.find(
      ({ code, severity }) => code === 'RT2031' && severity === 'error',
    );
    expect(diagnostic?.message).toMatch(detail);
    const start = text.indexOf(call);
    expect(diagnostic?.span).toEqual({
      fileId: sourceFileId(path),
      start,
      end: start + call.length,
    });
  });

  test.each([
    { selector: "'pole_copper'", message: /does not authorize native copper endpoint/i },
    { selector: "'unknown_endpoint'", message: /unsupported.*circuit endpoint/i },
    { selector: '5', message: /does not authorize native copper endpoint/i },
    { selector: '1.5', message: /unsupported.*circuit endpoint/i },
    {
      selector: "({ get hostile() { throw new Error('selector getter invoked'); } })",
      message: /unsupported.*circuit endpoint/i,
    },
  ])(
    'rejects unsupported native Entity selector $selector at its source span',
    ({ selector, message }) => {
      const path = 'unsupported-native-entity-selector.factorio.ts';
      const call = `entity.port(${selector})`;
      const parsed = parseFile({
        path,
        text: `const entity = Entity('entity:synthetic-shared-two-color');\n${call};`,
      });
      const context = syntheticEntityExecutionContext();

      try {
        executeElaborationProgram(transformElaborationModule(parsed), {
          trustedEntityReplayContext: context,
          entityPrototypeResolver: syntheticEntityResolver(),
        });
        expect.fail('Expected unsupported endpoint selector to fail.');
      } catch (error) {
        const start = parsed.text.indexOf(call);
        expect(error).toMatchObject({
          code: 'RT2031',
          message,
          span: { fileId: sourceFileId(path), start, end: start + call.length },
        });
      }
    },
  );

  test.each([
    { call: "entity.port('circuit', 'red')", code: 'RT2027' },
    { call: "entity.bind('circuit', 'red', input, 'input')", code: 'RT2031' },
    { call: "entity.bind('circuit_red', input)", code: 'RT2031' },
  ])('rejects retired Entity port/bind forms at $call', ({ call, code }) => {
    const path = 'retired-native-entity-arity.factorio.ts';
    const parsed = parseFile({
      path,
      text: `const input = new Network();\nconst entity = Entity('entity:synthetic-shared-two-color');\n${call};`,
    });
    const context = syntheticEntityExecutionContext();

    try {
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      });
      expect.fail('Expected the retired arity to fail.');
    } catch (error) {
      const start = parsed.text.indexOf(call);
      expect(error).toMatchObject({
        code,
        span: { fileId: sourceFileId(path), start, end: start + call.length },
      });
    }
  });

  test('does not synthesize native endpoints for a trusted zero-port Entity profile', () => {
    const path = 'native-endpoint-on-zero-port-entity.factorio.ts';
    const call = "entity.port('circuit_red')";
    const parsed = parseFile({
      path,
      text: `const entity = Entity('entity:synthetic-zero-port');\n${call};`,
    });
    const context = syntheticEntityExecutionContext();

    try {
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      });
      expect.fail('Expected the zero-port profile to reject endpoint selection.');
    } catch (error) {
      const start = parsed.text.indexOf(call);
      expect(error).toMatchObject({
        code: 'RT2031',
        message: expect.stringContaining('does not authorize'),
        span: { fileId: sourceFileId(path), start, end: start + call.length },
      });
    }
  });

  test('preserves an ordinary Entity attachment after its Network is consumed by Move', () => {
    const context = syntheticEntityExecutionContext();
    const compilation = compileSourceProgram(
      {
        path: 'entity-fixed-facet-consumed-move.factorio.ts',
        text: `function Drop(input: Move<Network>): void {}
const input = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
Drop(input);`,
      },
      {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      },
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.networks.find(({ name }) => name === 'input')?.generation).toBe(2);
    expect(compilation.plan?.entities[0]?.connectorBindings).toMatchObject([
      {
        endpoint: { connector: 'circuit', lane: 'red', color: 'red' },
        network: 'input',
        generation: 2,
        direction: 'input',
      },
    ]);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings?.[0]?.generation).toBe(2);
    expect(() => elaborateDirectPlan(compilation.plan!, context)).not.toThrow();
  });

  test('records provider-authorized shared calls without preselecting a lane', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-uncolored.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const result = entity(input);
output += result;
output += result;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.connectorBindings).toEqual([]);
    expect(plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { connector: 'circuit', network: 'input', generation: 0, direction: 'input' },
      { connector: 'circuit', network: 'output', generation: 0, direction: 'output' },
    ]);
    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(2);
    expect(plan.networks.every(({ fixedColor }) => fixedColor === undefined)).toBe(true);
  });

  test('attaches multiple shared-call inputs and deduplicates aliases by Network identity', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-multiple-inputs.factorio.ts',
      text: `const first = new Network();
const second = new Network();
const alias = first;
const entity = Entity('entity:synthetic-shared-two-color');
const result = entity(first, alias, second, first);
if (!Object.is(result, entity)) throw new Error('call changed Entity identity');
first += result;
second += result;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { connector: 'circuit', network: 'first', direction: 'input' },
      { connector: 'circuit', network: 'second', direction: 'input' },
      { connector: 'circuit', network: 'first', direction: 'output' },
      { connector: 'circuit', network: 'second', direction: 'output' },
    ]);
    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(4);
    expect(
      plan.entities[0]?.sharedConnectorAttachments
        ?.filter(({ direction }) => direction === 'input')
        .map(({ provenance }) => provenance.source.start),
    ).toEqual([parsed.text.indexOf('first, alias'), parsed.text.indexOf('second, first')]);

    const execution = elaborateDirectPlan(plan, context);
    const physical = execution.entity(1);
    expect(physical.connectorBindings).toHaveLength(4);
    expect(new Set(physical.connectorBindings.map(({ network }) => network)).size).toBe(2);
    expect(physical.connectorBindings.map(({ direction }) => direction).sort()).toEqual([
      'input',
      'input',
      'output',
      'output',
    ]);
    for (const attachment of plan.entities[0]!.sharedConnectorAttachments!) {
      expect(
        physical.connectorBindings.filter(
          (binding) =>
            binding.network === execution.network(attachment.network).id &&
            binding.generation === attachment.generation &&
            binding.direction === attachment.direction &&
            JSON.stringify(binding.provenance) === JSON.stringify(attachment.provenance),
        ),
      ).toHaveLength(1);
    }
  });

  test('requires at least one input for an authorized shared-call Entity', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-empty-inputs.factorio.ts',
      text: `const entity = Entity('entity:synthetic-shared-two-color');
entity();`,
    });
    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2027' }));
  });

  test('accepts multiple readonly Network inputs without creating writable aliases', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-readonly-inputs.factorio.ts',
      text: `function Read(input: Readonly<Network>): Readonly<Network> { return input; }
const first = Read(new Network());
const second = Read(new Network());
const entity = Entity('entity:synthetic-shared-two-color');
entity(first, second);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: sharedCallEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.sharedConnectorAttachments?.map(({ direction }) => direction)).toEqual(
      ['input', 'input'],
    );
    expect(
      new Set(plan.entities[0]?.sharedConnectorAttachments?.map(({ network }) => network)).size,
    ).toBe(2);
    const physical = elaborateDirectPlan(plan, sharedCallEntityExecutionContext()).entity(1);
    expect(physical.connectorBindings.map(({ direction }) => direction)).toEqual([
      'input',
      'input',
    ]);
  });

  test('rolls back the first shared input when a later moved alias is invalid', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-moved-later-input.factorio.ts',
      text: `const stale = new Network();
const first = new Network();
const destination = new Network();
destination.take(stale);
const entity = Entity('entity:synthetic-shared-two-color');
try { entity(first, stale); throw new Error('moved alias was readable'); } catch (error) {
  if (error.code !== 'RT2012') throw error;
}
const result = entity(first, destination);
first += result;
destination += result;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: sharedCallEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'first', direction: 'input' },
      { network: 'destination', direction: 'input' },
      { network: 'first', direction: 'output' },
      { network: 'destination', direction: 'output' },
    ]);
    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(4);
  });

  test('rejects an expired readonly alias as a later shared-call input', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-expired-later-input.factorio.ts',
      text: `function Capture(input: Readonly<Network>) { return () => input; }
const expired = Capture(new Network())();
const first = new Network();
const second = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
try { entity(first, expired); throw new Error('expired alias was readable'); } catch (error) {
  if (error.code !== 'RT2017') throw error;
}
const result = entity(first, second);
first += result;
second += result;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: sharedCallEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(4);
    expect(plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'first', direction: 'input' },
      { network: 'second', direction: 'input' },
      { network: 'first', direction: 'output' },
      { network: 'second', direction: 'output' },
    ]);
  });

  test('rolls back a failed first shared-call invocation before a valid retry', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-failed-first.factorio.ts',
      text: `const input = new Network();
const second = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
try { entity(input, 123); } catch (error) {
  if (error.code !== 'RT2015') throw error;
}
const result = entity(input, second);
input += result;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: sharedCallEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'input', direction: 'input' },
      { network: 'second', direction: 'input' },
      { network: 'input', direction: 'output' },
    ]);
    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(3);
    expect(
      plan.entities[0]?.sharedConnectorAttachments?.find(
        ({ network, direction }) => network === 'input' && direction === 'input',
      )?.provenance.source.start,
    ).toBe(parsed.text.indexOf('input, second'));
    expect(
      plan.entities[0]?.sharedConnectorAttachments?.find(
        ({ network, direction }) => network === 'second' && direction === 'input',
      )?.provenance.source.start,
    ).toBe(parsed.text.indexOf('second);'));
  });

  test('does not let a shared Entity attachment escape a readonly Network borrow', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-borrow-escape.factorio.ts',
      text: `function Make(input: Readonly<Network>) {
  const entity = Entity('entity:synthetic-shared-two-color');
  entity(input);
  return entity;
}
const input = new Network();
Make(input);`,
    });
    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2017' }));
  });

  test('keeps same-Network input and output roles on one concrete lane', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-loopback.factorio.ts',
      text: `const loop = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const result = entity(loop);
loop += result;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    const execution = elaborateDirectPlan(plan, context);
    const physical = execution.entity(1);

    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(2);
    expect(physical.connectorBindings).toHaveLength(2);
    expect(physical.connectorBindings[0]?.endpoint).toEqual(
      physical.connectorBindings[1]?.endpoint,
    );
    expect(physical.connectorBindings.map(({ direction }) => direction).sort()).toEqual([
      'input',
      'output',
    ]);
    expect(physical.connectorBindings[0]?.network).toBe(physical.connectorBindings[1]?.network);
  });

  test('applies a fixed color requirement added after shared inputs were attached', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-late-color.factorio.ts',
      text: `const first = new Network();
const second = new Network();
const red = new Network<R>();
const entity = Entity('entity:synthetic-shared-two-color');
entity(first, second);
first.take(red);
first += entity;
second += entity;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    const execution = elaborateDirectPlan(plan, context);
    const physical = execution.entity(1);
    const inputByNetwork = new Map(
      physical.connectorBindings
        .filter(({ direction }) => direction === 'input')
        .map(({ network, endpoint }) => [network, endpoint.color]),
    );
    expect(inputByNetwork.get(execution.network('first').id)).toBe('red');
    expect(new Set(inputByNetwork.values())).toEqual(new Set(['red', 'green']));
  });

  test('collapses two shared input intents after their Networks are transferred together', () => {
    const context = sharedCallEntityExecutionContext();
    const source = `const first = new Network();
const second = new Network();
const joined = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(first, second);
joined.take(first);
joined.take(second);
joined += entity;`;
    const parsed = parseFile({
      path: 'entity-shared-call-take-collapse-pair.factorio.ts',
      text: source,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    const physical = elaborateDirectPlan(plan, context).entity(1);
    expect(physical.connectorBindings).toHaveLength(2);
    expect(physical.connectorBindings.map(({ direction }) => direction).sort()).toEqual([
      'input',
      'output',
    ]);
    expect(physical.connectorBindings[0]?.network).toBe(physical.connectorBindings[1]?.network);

    const compilation = compileSourceProgram(
      { path: 'entity-shared-call-take-collapse-pair.factorio.ts', text: source },
      {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings).toHaveLength(2);
  });

  test('resolves an attached input through a later Network transfer without creating another lane', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-take-collapse.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const result = entity(input);
output.take(input);
output += result;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.networkTransfers).toEqual([
      expect.objectContaining({ destination: 'output', source: 'input' }),
    ]);
    const execution = elaborateDirectPlan(plan, context);
    const physical = execution.entity(1);
    expect(physical.connectorBindings).toHaveLength(2);
    expect(physical.connectorBindings[0]?.network).toBe(physical.connectorBindings[1]?.network);
    expect(physical.connectorBindings[0]?.endpoint).toEqual(
      physical.connectorBindings[1]?.endpoint,
    );
    expect(physical.connectorBindings.map(({ direction }) => direction).sort()).toEqual([
      'input',
      'output',
    ]);
  });

  test('reads one repeated shared input identity through a single lazy output', () => {
    const context = sharedCallEntityExecutionContext();
    const source = `const input = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input, input);
const output: Network = entity;
const doubled = output * 2;
const sink = new Network();
sink += doubled;`;
    const compilation = compileSourceProgram(
      { path: 'entity-shared-call-repeated-input-read.factorio.ts', text: source },
      { trustedEntityReplayContext: context, entityPrototypeResolver: syntheticEntityResolver() },
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'input', direction: 'input' },
      { direction: 'output' },
    ]);
    expect(compilation.plan?.entities[0]?.sharedConnectorAttachments).toHaveLength(2);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings).toHaveLength(2);
  });

  test('locates ambiguous shared input reads and cites both attachment sources', () => {
    const context = sharedCallEntityExecutionContext();
    const source = `const first = new Network();
const second = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(first, second);
const doubled = entity * 2;`;
    const path = 'entity-shared-call-ambiguous-read.factorio.ts';
    const parsed = parseFile({ path, text: source });
    const inputStart = source.indexOf('first, second');
    const secondStart = source.indexOf('second);');
    const readStart = source.indexOf('entity * 2');

    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2032',
        span: expect.objectContaining({
          fileId: sourceFileId(path),
          start: readStart,
        }),
        related: expect.arrayContaining([
          expect.objectContaining({
            message: 'Input attachment originates here.',
            span: expect.objectContaining({ fileId: sourceFileId(path), start: inputStart }),
          }),
          expect.objectContaining({
            message: 'Input attachment originates here.',
            span: expect.objectContaining({ fileId: sourceFileId(path), start: secondStart }),
          }),
        ]),
      }),
    );
  });

  test('reuses an ordinary shared output attachment for Entity readable contexts', () => {
    const context = sharedCallEntityExecutionContext();
    const source = `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
output += entity;
const doubled = entity * 2;
const sink = new Network();
sink += doubled;`;
    const compilation = compileSourceProgram(
      { path: 'entity-shared-call-fixed-output-read.factorio.ts', text: source },
      { trustedEntityReplayContext: context, entityPrototypeResolver: syntheticEntityResolver() },
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.entities[0]?.connectorBindings).toEqual([]);
    expect(compilation.plan?.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'input', direction: 'input' },
      { network: 'output', direction: 'output' },
    ]);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings).toHaveLength(2);
  });

  test('rebases an ordinary shared output attachment when its Network is returned', () => {
    const context = sharedCallEntityExecutionContext();
    const source = `function Build(): Network {
  const output = new Network();
  const entity = Entity('entity:synthetic-shared-two-color');
  output += entity;
  return output;
}
const output = Build();
const doubled = output * 2;
const sink = new Network();
sink += doubled;`;
    const compilation = compileSourceProgram(
      { path: 'entity-shared-call-fixed-output-return.factorio.ts', text: source },
      { trustedEntityReplayContext: context, entityPrototypeResolver: syntheticEntityResolver() },
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.entities[0]?.sharedConnectorAttachments).toMatchObject([
      { network: 'output', direction: 'output' },
    ]);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings).toHaveLength(1);
  });

  test.each([
    { input: 'R', output: 'G', inputColor: 'red', outputColor: 'green' },
    { input: 'G', output: 'R', inputColor: 'green', outputColor: 'red' },
  ] as const)(
    'places shared Entity Networks on either solved color order ($input/$output)',
    ({ input, output, inputColor, outputColor }) => {
      const context = sharedCallEntityExecutionContext();
      const parsed = parseFile({
        path: 'entity-shared-call-color-order.factorio.ts',
        text: `const input = new Network<${input}>();
const output = new Network<${output}>();
const entity = Entity('entity:synthetic-shared-two-color');
const result = entity(input);
output += result;`,
      });
      const plan = executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      });
      const physical = elaborateDirectPlan(plan, context).entity(1);
      expect(
        physical.connectorBindings.map(({ direction, endpoint }) => ({
          direction,
          color: endpoint.color,
        })),
      ).toEqual(
        expect.arrayContaining([
          { direction: 'input', color: inputColor },
          { direction: 'output', color: outputColor },
        ]),
      );
    },
  );

  test('includes ordinary shared-call endpoints in the automatic color solution', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-fixed-and-automatic.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
output += entity;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    const physical = elaborateDirectPlan(plan, context).entity(1);
    expect(physical.connectorBindings).toHaveLength(2);
    expect(physical.connectorBindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: 'input',
          endpoint: expect.objectContaining({ color: 'red' }),
        }),
        expect.objectContaining({
          direction: 'output',
          endpoint: expect.objectContaining({ color: 'green' }),
        }),
      ]),
    );
  });

  test.each([
    {
      label: 'same-color distinct Networks',
      source: `const input = new Network<R>();
const output = new Network<R>();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
output += entity;`,
      code: 'RT2010',
    },
    {
      label: 'three distinct Networks',
      source: `const input = new Network();
const output = new Network();
const extra = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
output += entity;
extra += entity;`,
      code: 'RT2009',
    },
    {
      label: 'three distinct shared-call input arguments',
      source: `const first = new Network();
const second = new Network();
const third = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(first, second, third);`,
      code: 'RT2009',
    },
  ])('rejects $label on the two-wire shared connector', ({ source, code }) => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({ path: 'entity-shared-call-capacity.factorio.ts', text: source });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    try {
      elaborateDirectPlan(plan, context);
      expect.fail('Expected the shared connector constraints to reject this topology.');
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeDiagnosticError);
      expect((error as RuntimeDiagnosticError).diagnostic.code).toBe(code);
    }
  });

  test('rejects a readonly output Network for a shared Entity result', () => {
    const parsed = parseFile({
      path: 'entity-shared-call-readonly-output.factorio.ts',
      text: `const input = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
function Attach(output: Readonly<Network>): void { output += entity; }
Attach(new Network());`,
    });
    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2015' }));
  });

  test('remaps moved shared-call attachments through a returned Entity view', () => {
    const context = sharedCallEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-shared-call-return.factorio.ts',
      text: `function make(input: Move<Network>) {
  const entity = Entity('entity:synthetic-shared-two-color');
  entity(input);
  return entity;
}
const input = new Network();
const entity = make(input);
const output = new Network();
output += entity;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });

    expect(plan.entities[0]?.sharedConnectorAttachments).toHaveLength(2);
    expect(plan.entities[0]?.sharedConnectorAttachments?.[0]?.generation).toBe(2);
  });

  test('returns two locally owned shared-call Networks once each with every role intact', () => {
    const source = `function Build() {
  const first = new Network();
  const second = new Network();
  const entity = Entity('entity:synthetic-shared-two-color');
  const result = entity(first, second);
  first += result;
  second += result;
  return entity;
}
const entity = Build();`;
    const compilation = compileSourceProgram(
      { path: 'entity-shared-call-return-two-locals.factorio.ts', text: source },
      {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    const attachments = compilation.plan?.entities[0]?.sharedConnectorAttachments ?? [];
    expect(attachments).toHaveLength(4);
    expect(new Set(attachments.map(({ generation }) => generation))).toEqual(new Set([1]));
    const physical = compilation.resolvedCircuit?.ir.entities[0];
    expect(physical?.connectorBindings).toHaveLength(4);
    expect(new Set(physical?.connectorBindings.map(({ network }) => network)).size).toBe(2);
    expect(physical?.connectorBindings.map(({ direction }) => direction).sort()).toEqual([
      'input',
      'input',
      'output',
      'output',
    ]);
  });

  test('rejects a second shared multi-input invocation through an Entity alias', () => {
    const source = `const first = new Network();
const second = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const alias = entity;
entity(first, second);
alias(first);`;
    const parsed = parseFile({ path: 'entity-shared-call-repeat-alias.factorio.ts', text: source });
    const firstStart = source.indexOf('entity(first, second)');
    const secondStart = source.indexOf('alias(first)');
    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: sharedCallEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2030',
        span: {
          fileId: sourceFileId('entity-shared-call-repeat-alias.factorio.ts'),
          start: secondStart,
          end: secondStart + 'alias(first)'.length,
        },
        related: [
          {
            message: 'The first Entity invocation originates here.',
            span: {
              fileId: sourceFileId('entity-shared-call-repeat-alias.factorio.ts'),
              start: firstStart,
              end: firstStart + 'entity(first, second)'.length,
            },
          },
        ],
      }),
    );
  });

  test.each([
    { setup: '', first: 'entity(input)', second: 'entity(input)' },
    { setup: '', first: 'entity(input)', second: 'entity(other)' },
    { setup: 'const alias = entity;', first: 'entity(input)', second: 'alias(input)' },
    {
      setup: 'const holder = { views: [entity] };',
      first: 'entity(input)',
      second: 'holder.views[0](input)',
    },
    {
      setup: `function make() {
  const view = Entity('entity:synthetic-shared-two-color');
  view(input);
  return view;
}
const returned = make();`,
      first: 'view(input)',
      second: 'returned(input)',
    },
  ])(
    'rejects repeated physical Entity invocation: $second ($first)',
    ({ setup, first, second }) => {
      const parsed = parseFile({
        path: 'entity-repeat-invocation.factorio.ts',
        text: `const input = new Network();
const other = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
${setup}
${first === 'view(input)' ? '' : `${first};`}
${second};`,
      });
      const firstStart = parsed.text.indexOf(first);
      const secondStart = parsed.text.lastIndexOf(second);
      expect(() =>
        executeElaborationProgram(transformElaborationModule(parsed), {
          trustedEntityReplayContext: syntheticEntityExecutionContext(),
          entityPrototypeResolver: syntheticEntityResolver(),
        }),
      ).toThrowError(
        expect.objectContaining({
          code: 'RT2030',
          span: {
            fileId: sourceFileId('entity-repeat-invocation.factorio.ts'),
            start: secondStart,
            end: secondStart + second.length,
          },
          related: [
            {
              message: 'The first Entity invocation originates here.',
              span: {
                fileId: sourceFileId('entity-repeat-invocation.factorio.ts'),
                start: firstStart,
                end: firstStart + first.length,
              },
            },
          ],
        }),
      );
    },
  );

  test.each([
    { call: 'entity()', code: 'RT2027' },
    { call: 'entity(input, input)', code: 'RT2027' },
    { call: 'entity(123)', code: 'RT2015' },
    { call: 'entity(green)', code: 'RT2018' },
  ])(
    'retries a failed callable Entity without consuming its invocation: $call',
    ({ call, code }) => {
      const parsed = parseFile({
        path: 'entity-call-retry.factorio.ts',
        text: `const input = new Network();
const green = new Network<G>();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
let caught = false;
try { ${call}; } catch (error) {
  if (error.code !== '${code}') throw error;
  caught = true;
}
if (!caught) throw new Error('invalid first call succeeded');
if (!Object.is(entity(input), entity)) throw new Error('retry changed view');
try { entity(input); throw new Error('second success'); } catch (error) {
  if (error.code !== 'RT2030') throw error;
}
output += entity;
output += entity;`,
      });
      const plan = executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: syntheticEntityExecutionContext(),
        entityPrototypeResolver: syntheticEntityResolver(),
      });
      expect(plan.networks.map(({ fixedColor }) => fixedColor)).toEqual(['red', 'green', 'green']);
      expect(plan.entities[0]?.connectorBindings).toHaveLength(2);
      expect(plan.producers).toHaveLength(0);
    },
  );

  test('keeps ordinary Entity attachments atomic after a repeated input call', () => {
    const parsed = parseFile({
      path: 'entity-call-projection-rollback.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
try { entity(output); throw new Error('repeated projection accepted'); } catch (error) {
  if (error.code !== 'RT2030') throw error;
}
output += entity;
`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: syntheticEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.networks.map(({ name, fixedColor }) => ({ name, fixedColor }))).toEqual([
      { name: 'input', fixedColor: 'red' },
      { name: 'output', fixedColor: 'green' },
    ]);
    expect(
      plan.entities.map(({ connectorBindings }) => connectorBindings.map(({ network }) => network)),
    ).toEqual([['input', 'output']]);
    // The rejected second call did not add an attachment or consume its ordinal.
    expect(plan.entities[0]?.connectorBindings[1]?.provenance.operationOrdinal).toBe(2);
  });

  test('rolls back color and Producer output-use bookkeeping on a failed Entity call', () => {
    const parsed = parseFile({
      path: 'entity-call-producer-rollback.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const producer = CC(2 * A);
const input = new Network();
const other = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
for (const candidate of [producer, other]) {
  try { entity(candidate); throw new Error('conflict accepted'); } catch (error) {
    if (error.code !== 'RT2030') throw error;
  }
}
const green: Network<G> = other;
`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: syntheticEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan.networks).toHaveLength(3);
    expect(plan.networks.find(({ name }) => name === 'other')?.fixedColor).toBe('green');
    const producerNetwork = plan.producers[0]!.destinations[0]!.network;
    expect(plan.networks.find(({ name }) => name === producerNetwork)).toBeDefined();
    expect(plan.networks.find(({ name }) => name === producerNetwork)?.fixedColor).toBeUndefined();
    expect(plan.diagnostics).toEqual([expect.objectContaining({ code: 'CL2001' })]);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(1);
  });

  test('keeps callable Entity locks local to an execution and catches loop repeats without ghost state', () => {
    const parsed = parseFile({
      path: 'entity-call-sessions.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const first = Entity('entity:synthetic-shared-two-color');
const second = Entity('entity:synthetic-shared-two-color');
for (const entity of [first, second]) {
  entity(input);
  let rejected = 0;
  for (let i = 0; i < 3; i++) {
    try { entity(input); } catch (error) {
      if (error.code !== 'RT2030') throw error;
      rejected += 1;
    }
  }
  if (rejected !== 3) throw new Error('loop repeat bypassed guard');
  output += entity;
}`,
    });
    const program = transformElaborationModule(parsed);
    const options = {
      trustedEntityReplayContext: syntheticEntityExecutionContext(),
      entityPrototypeResolver: syntheticEntityResolver(),
    };
    const first = executeElaborationProgram(program, options);
    const second = executeElaborationProgram(program, options);
    expect(second).toEqual(first);
    expect(first.entities).toHaveLength(2);
    expect(first.entities.every(({ connectorBindings }) => connectorBindings.length === 2)).toBe(
      true,
    );
    expect(first.networks).toHaveLength(2);
  });

  test.each([
    {
      budget: 5,
      body: `const input = new Network();
const argument = Entity('entity:synthetic-shared-two-color');
const entity = Entity('entity:synthetic-shared-two-color');
try { entity(argument); } catch {}
try { entity(input); } catch {}`,
    },
    {
      budget: 5,
      body: `const input = new Network();
const green = new Network<G>();
const entity = Entity('entity:synthetic-shared-two-color');
try { entity(green); } catch {}
try { entity(green); } catch {}
try { entity(input); } catch {}`,
    },
  ])(
    'keeps Entity transaction budget exhaustion fatal without refunding calls: $body',
    ({ budget, body }) => {
      const parsed = parseFile({ path: 'entity-call-budget-rollback.factorio.ts', text: body });
      expect(() =>
        executeElaborationProgram(transformElaborationModule(parsed), {
          trustedEntityReplayContext: syntheticEntityExecutionContext(),
          entityPrototypeResolver: syntheticEntityResolver(),
          dslCallBudget: budget,
        }),
      ).toThrow(ElaborationOperationLimitError);
    },
  );

  test('accepts a readable Producer output as a callable Entity input without adding topology', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-producer-input.factorio.ts',
      text: `const signal = Signal('virtual', 'signal-A');
const source = CC(2 * signal);
const entity = Entity('entity:synthetic-shared-two-color');
entity(source);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.producers).toHaveLength(1);
    expect(plan.networks).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings[0]?.network).toBe(plan.networks[0]?.name);
  });

  test('reports non-Network callable input at the argument span and conflicting repeats at the original invocation', () => {
    const context = syntheticEntityExecutionContext();
    const invalidInput = parseFile({
      path: 'entity-call-invalid-input.factorio.ts',
      text: `const entity = Entity('entity:synthetic-shared-two-color');
entity(123);`,
    });
    expect(validateDslSemantics(invalidInput)).toEqual([]);
    const argumentStart = invalidInput.text.indexOf('123');
    expect(() =>
      executeElaborationProgram(transformElaborationModule(invalidInput), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2015',
        span: {
          fileId: sourceFileId('entity-call-invalid-input.factorio.ts'),
          start: argumentStart,
          end: argumentStart + 3,
        },
      }),
    );

    const conflicting = parseFile({
      path: 'entity-call-conflicting-input.factorio.ts',
      text: `const first = new Network();
const second = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(first);
entity(second);`,
    });
    expect(validateDslSemantics(conflicting)).toEqual([]);
    expect(() =>
      executeElaborationProgram(transformElaborationModule(conflicting), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2030',
        related: [
          expect.objectContaining({ message: 'The first Entity invocation originates here.' }),
        ],
      }),
    );
  });

  test('attaches Network += Entity to the declared output endpoint without creating another Entity', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-output-bind.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
entity(input);
output += entity;
output += entity;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.networks).toHaveLength(2);
    expect(plan.networks.map(({ fixedColor }) => fixedColor)).toEqual(['red', 'green']);
    expect(plan.producers).toHaveLength(0);
    expect(plan.entities).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(2);
    expect(plan.entities[0]?.connectorBindings).toMatchObject([
      {
        endpoint: { connector: 'circuit', lane: 'red', color: 'red' },
        direction: 'input',
      },
      {
        endpoint: { connector: 'circuit', lane: 'green', color: 'green' },
        direction: 'output',
      },
    ]);
  });

  test('supports inline output += Entity(prototype)(input) with one physical Entity and one charge per operation', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-inline-output.factorio.ts',
      text: `const input = new Network();
const output = new Network();
output += Entity('entity:synthetic-shared-two-color')(input);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const program = transformElaborationModule(parsed);
    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
      dslCallBudget: 5,
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.entities).toHaveLength(1);
    expect(plan.networks).toHaveLength(2);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(2);
    expect(plan.producers).toHaveLength(0);
    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
        dslCallBudget: 4,
      }),
    ).toThrow(ElaborationOperationLimitError);
  });

  test('reports a conflicting callable Entity output repeat with the original output binding', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-conflicting-output.factorio.ts',
      text: `const first = new Network();
const second = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
first += entity;
second += entity;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2030',
        related: [
          expect.objectContaining({ message: 'The first Entity binding originates here.' }),
        ],
      }),
    );
  });

  test('does not attach an Entity through a Readonly Network', () => {
    const parsed = parseFile({
      path: 'entity-explicit-output-readonly.factorio.ts',
      text: `const entity = Entity('entity:synthetic-shared-two-color');
function Attach(input: Readonly<Network>) {
  input += entity;
}
Attach(new Network());`,
    });
    expect(validateDslSemantics(parsed)).toContainEqual(
      expect.objectContaining({ code: 'CL1038', severity: 'error' }),
    );
  });

  test('keeps one callable Entity identity across aliases, containers, computed selection, and function returns', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-ownership-aliases.factorio.ts',
      text: `const input = new Network();
const output = new Network();
const entity = Entity('entity:synthetic-shared-two-color');
const alias = entity;
const array = [alias];
const holder = { selected: array[0] };
const key = 'selected';
function identity(value) { return value; }
const selected = identity(holder[key]);
if (!Object.is(selected, entity)) throw new Error('Entity alias changed identity');
selected(input);
const returned = identity(array[0]);
if (!Object.is(returned, entity)) throw new Error('Entity return changed identity');
output += holder[key];`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.entities).toHaveLength(1);
    expect(plan.networks).toHaveLength(2);
    expect(plan.producers).toHaveLength(0);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(2);
    expect(plan.entities[0]?.connectorBindings.map(({ direction }) => direction)).toEqual([
      'input',
      'output',
    ]);
  });

  test('rejects a stale Entity view after function return without reviving its physical identity', () => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({
      path: 'entity-call-stale-view.factorio.ts',
      text: `let stale;
function make() {
  stale = Entity('entity:synthetic-shared-two-color');
  return stale;
}
const live = make();
const input = new Network();
live(input);
stale(input);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const staleCallStart = parsed.text.indexOf('stale(input)');
    expect(staleCallStart).toBeGreaterThanOrEqual(0);

    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2012',
        span: {
          fileId: sourceFileId('entity-call-stale-view.factorio.ts'),
          start: staleCallStart,
          end: staleCallStart + 'stale(input)'.length,
        },
      }),
    );
  });

  test.each([
    {
      name: 'missing projection',
      source: `const output = new Network();
const entity = Entity('entity:synthetic-zero-port');
output += entity;`,
      code: 'RT2027',
    },
    {
      name: 'invalid destination',
      source: `const destination = {};
const entity = Entity('entity:synthetic-shared-two-color');
destination += entity;`,
      code: 'RT2015',
    },
  ])('rejects callable Entity output with $name', ({ source, code }) => {
    const context = syntheticEntityExecutionContext();
    const parsed = parseFile({ path: `entity-call-output-${code}.factorio.ts`, text: source });
    expect(validateDslSemantics(parsed)).toEqual([]);

    expect(() =>
      executeElaborationProgram(transformElaborationModule(parsed), {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code }));
  });

  test('captures Entity references through v3 instantiation without handles', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-capture.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
function Build() {
  t.enterFunction('Build', Build, { start: 9, end: 14 });
  try {
    return t.returnValue({ direct: entity, aliases: [entity, entity] }, { start: 15, end: 40 });
  } finally {
    t.exitInstance({ start: 41, end: 42 });
  }
}
const dut = t.instantiate('dut', Build, { start: 43, end: 54 });`,
    };
    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.debugInstances?.[0]?.value).toMatchObject({ kind: 'object' });
    const execution = elaborateDirectPlan(plan, context);
    const value = execution.instance('dut').value as {
      readonly direct: object;
      readonly aliases: readonly object[];
    };
    expect(value.direct).toBe(execution.debug.root.entity(1));
    expect(value.aliases[0]).toBe(value.direct);
    expect(value.aliases[1]).toBe(value.direct);
    expect(structuredClone(value.direct)).not.toHaveProperty('handle');
  });

  test('rejects capturing an opaque physical endpoint in the test runtime', () => {
    const copperProfile = canonicalizeEntityProfile({
      ...structuredClone(syntheticSharedTwoColorEntityProfile),
      prototypeType: 'electric-pole',
      copperWireConnectorIds: [5],
    });
    const profiles = [syntheticZeroPortEntityProfile, copperProfile];
    const context = syntheticEntityExecutionContext(profiles);
    const path = 'opaque-physical-endpoint-debug.factorio.ts';
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId(path),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(copperProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
function Build() {
  t.enterFunction('Build', Build, { start: 9, end: 14 });
  try {
    return t.returnValue(t.physicalPort(entity, 'pole_copper', { start: 15, end: 24 }), { start: 25, end: 40 });
  } finally {
    t.exitInstance({ start: 41, end: 42 });
  }
}
const dut = t.instantiate('dut', Build, { start: 43, end: 54 });`,
    };
    let failure: unknown;
    try {
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver('electric-pole', profiles),
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ElaborationExecutionError);
    expect(failure).toMatchObject({ code: 'RT2026' });
    expect((failure as Error).message).toMatch(/opaque physical endpoint/i);
  });

  test('caches explicit Entity facets and preserves endpoint bindings', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-facet-execution.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const first = t.entityFacet(entity, 'circuit', 'red', { start: 9, end: 20 });
const second = t.entityFacet(entity, 'circuit', 'red', { start: 21, end: 32 });
if (first !== second) throw new Error('Entity facet was not cached on its authority view');
`,
    };

    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });

    expect(plan).not.toHaveProperty('version');
    expect(plan.networks).toHaveLength(1);
    expect(plan.networks[0]?.fixedColor).toBe('red');
    expect(plan.entities).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings).toEqual([
      {
        endpoint: { connector: 'circuit', lane: 'red', color: 'red' },
        network: plan.networks[0]?.name,
        generation: 0,
        direction: 'input',
        provenance: {
          source: { fileId: sourceFileId('entity-facet-execution.factorio.ts'), start: 9, end: 20 },
          instancePath: [],
          operationOrdinal: 1,
        },
      },
    ]);
    const replay = validateCanonicalDirectPlan(plan, context);
    expect(replay.diagnostics).toEqual([]);
    expect(replay.value?.entities[0]?.connectorBindings[0]?.generation).toBe(0);
  });

  test('adopts a readable external Network once and rejects a conflicting rebind', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-bind-execution.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const external = t.network('external', undefined, { start: 9, end: 17 });
t.bindEntity(entity, 'circuit', 'red', external, 'input', { start: 18, end: 48 });
t.bindEntity(entity, 'circuit', 'red', external, 'input', { start: 49, end: 79 });
const facet = t.entityFacet(entity, 'circuit', 'red', { start: 80, end: 111 });
if (facet.name !== external.name) throw new Error('external Network was not adopted');
const other = t.network('other', undefined, { start: 112, end: 117 });
t.bindEntity(entity, 'circuit', 'red', other, 'input', { start: 118, end: 149 });
`,
    };

    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2030' }));
  });

  test('constrains bound Networks to endpoint colors before recording a facet', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-color-bind.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const external = t.network('external', undefined, { start: 9, end: 17 });
t.bindEntity(entity, 'circuit', 'red', external, 'input', { start: 18, end: 49 });
t.bindEntity(entity, 'circuit', 'green', external, 'input', { start: 50, end: 83 });
`,
    };
    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2018' }));
  });

  test('serializes binding direction and rejects a same-Network direction change', () => {
    const context = syntheticEntityExecutionContext();
    const outputProgram = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-output-bind.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const external = t.network('external', undefined, { start: 9, end: 17 });
t.bindEntity(entity, 'circuit', 'red', external, 'output', { start: 18, end: 49 });
`,
    };
    const outputPlan = executeElaborationProgram(outputProgram, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(outputPlan).not.toHaveProperty('version');
    expect(outputPlan.entities[0]?.connectorBindings[0]?.direction).toBe('output');

    const mismatchProgram = {
      ...outputProgram,
      fileId: sourceFileId('entity-direction-conflict.factorio.ts'),
      code: outputProgram.code.replace(
        "t.bindEntity(entity, 'circuit', 'red', external, 'output', { start: 18, end: 49 });",
        "t.bindEntity(entity, 'circuit', 'red', external, 'input', { start: 18, end: 49 });\nt.bindEntity(entity, 'circuit', 'red', external, 'output', { start: 50, end: 81 });",
      ),
    };
    expect(() =>
      executeElaborationProgram(mismatchProgram, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2030' }));
  });

  test('does not refresh a consumed Entity facet from physical identity', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-stale-facet.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const facet = t.entityFacet(entity, 'circuit', 'red', { start: 9, end: 20 });
const sink = t.network('sink', undefined, { start: 21, end: 27 });
t.take(sink, facet, { start: 28, end: 46 });
t.entityFacet(entity, 'circuit', 'red', { start: 47, end: 78 });
`,
    };

    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2012' }));
  });

  test('uses only the explicit default projection for readable Entity contexts', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-read-projection.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
const input = t.networkArgument(entity, 'Read', 'input', 'readonly', undefined, { start: 9, end: 25 });
const output = t.binary('+', entity, 1, { start: 26, end: 43 });
if (input.name !== output.networks?.[0] && output.kind !== 'combinator') throw new Error('read projection failed');
`,
    };

    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.producers).toHaveLength(1);
    expect(plan.entities[0]?.connectorBindings).toHaveLength(1);

    const noDefault = createTrustedEntityReplayContext({
      database: syntheticSharedTwoColorEntityProfile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'comblang-synthetic-evidence-v1',
      policyIdentity: 'comblang-entity-policy-v1',
      profiles: [
        syntheticZeroPortEntityProfile,
        { ...syntheticSharedTwoColorEntityProfile, defaultReadProjection: null },
      ],
    });
    const noDefaultProgram = {
      ...program,
      fileId: sourceFileId('entity-no-default-read.factorio.ts'),
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
t.networkArgument(entity, 'Read', 'input', 'readonly', undefined, { start: 9, end: 25 });
`,
    };
    expect(() =>
      executeElaborationProgram(noDefaultProgram, {
        trustedEntityReplayContext: noDefault,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2032' }));

    const writableProgram = {
      ...program,
      fileId: sourceFileId('entity-writable-no-implicit-read.factorio.ts'),
      code: `
const entity = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 1, end: 8 });
t.networkArgument(entity, 'Write', 'destination', 'ref', undefined, { start: 9, end: 28 });
`,
    };
    expect(() =>
      executeElaborationProgram(writableProgram, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2015' }));
  });

  test('transfers locally owned Entity facets and preserves safe external connections', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-return-ownership.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
t.enterFunction('Make', { start: 1, end: 5 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 6, end: 13 });
const localFacet = t.entityFacet(local, 'circuit', 'red', { start: 14, end: 25 });
const returned = t.returnValue(local, { start: 26, end: 33 });
t.exitInstance({ start: 34, end: 35 });
const returnedFacet = t.entityFacet(returned, 'circuit', 'red', { start: 36, end: 49 });
if (returnedFacet.name !== localFacet.name) throw new Error('local Entity facet was not preserved');
`,
    };
    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');

    const externalProgram = {
      ...program,
      fileId: sourceFileId('entity-external-return.factorio.ts'),
      code: `
const external = t.network('external', undefined, { start: 1, end: 9 });
t.enterFunction('Make', { start: 10, end: 14 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 15, end: 22 });
t.bindEntity(local, 'circuit', 'red', external, 'input', { start: 23, end: 54 });
t.returnValue(local, { start: 55, end: 67 });
`,
    };
    const externalPlan = executeElaborationProgram(externalProgram, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(externalPlan).not.toHaveProperty('version');
    expect(externalPlan.entities[0]?.connectorBindings[0]?.network).toBe('external');

    const borrowedProgram = {
      ...program,
      fileId: sourceFileId('entity-borrowed-return.factorio.ts'),
      code: `
const external = t.network('external', undefined, { start: 1, end: 9 });
t.enterFunction('Make', { start: 10, end: 14 });
const borrowed = t.borrowParameter(external, 'readonly', 'input', undefined, { start: 15, end: 36 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 37, end: 44 });
t.bindEntity(local, 'circuit', 'red', borrowed, 'input', { start: 45, end: 76 });
t.returnValue(local, { start: 77, end: 89 });
`,
    };
    expect(() =>
      executeElaborationProgram(borrowedProgram, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2017' }));

    const mixedReturnProgram = {
      ...program,
      fileId: sourceFileId('entity-mixed-return.factorio.ts'),
      code: `
t.enterFunction('Make', { start: 1, end: 5 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 6, end: 13 });
const localFacet = t.entityFacet(local, 'circuit', 'red', { start: 14, end: 25 });
t.returnValue([local, localFacet], { start: 26, end: 39 });
`,
    };
    expect(() =>
      executeElaborationProgram(mixedReturnProgram, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2012' }));
  });

  test('retires the pre-return Entity view and preserves duplicate aliases in a return graph', () => {
    const context = syntheticEntityExecutionContext();
    const staleProgram = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-stale-view.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
t.enterFunction('Make', { start: 1, end: 5 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 6, end: 13 });
const oldAlias = local;
t.returnValue(local, { start: 14, end: 25 });
t.entityFacet(oldAlias, 'circuit', 'red', { start: 26, end: 57 });
`,
    };
    expect(() =>
      executeElaborationProgram(staleProgram, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2012' }));

    const aliasProgram = {
      ...staleProgram,
      fileId: sourceFileId('entity-alias-return.factorio.ts'),
      code: `
t.enterFunction('Make', { start: 1, end: 5 });
const local = t.entity(${JSON.stringify(syntheticSharedTwoColorEntityProfile.ref)}, undefined, undefined, { start: 6, end: 13 });
const facet = t.entityFacet(local, 'circuit', 'red', { start: 14, end: 25 });
const result = t.returnValue({ a: local, b: local }, { start: 26, end: 39 });
t.exitInstance({ start: 40, end: 41 });
if (result.a !== result.b) throw new Error('duplicate Entity aliases were not preserved');
if (t.entityFacet(result.a, 'circuit', 'red', { start: 42, end: 73 }).name !== facet.name) throw new Error('returned Entity lost its facet');
`,
    };
    const plan = executeElaborationProgram(aliasProgram, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.entities).toHaveLength(1);
  });

  test('rejects stale Entity placement handles at the placement call span', () => {
    const context = syntheticEntityExecutionContext();
    const program = {
      format: 'comblang-elaboration-js' as const,
      fileId: sourceFileId('entity-stale-placement.factorio.ts'),
      runtimeParameter: 't',
      containsUnsupportedAsync: false,
      code: `
t.enterFunction('Make', { start: 1, end: 5 });
const entity = t.entity(${JSON.stringify(syntheticZeroPortEntityProfile.ref)}, undefined, undefined, { start: 6, end: 13 });
const stale = entity;
t.returnValue(entity, { start: 14, end: 25 });
t.exitInstance({ start: 26, end: 27 });
t.place(stale, 1, 2, { start: 28, end: 41 });`,
    };

    expect(() =>
      executeElaborationProgram(program, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: syntheticEntityResolver(),
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'RT2012',
        span: { fileId: program.fileId, start: 28, end: 41 },
      }),
    );
  });

  test('reports source-linked failure when prototypes are used without an environment', () => {
    const parsed = parseFile({
      path: 'missing-prototype-environment.factorio.ts',
      text: `const plate = prototypes.item['iron-plate'];`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'EX1004', span: expect.any(Object) }),
    );
  });

  test('keeps the source location when a partial prototype database has no circuit facts for an entity', async () => {
    const full = (await loadPrototypeDatabase(syntheticPrototypeDatabase())).database;
    const { prototypes } = await loadPrototypeDatabase({
      ...full,
      capabilities: { ...full.capabilities, entityCircuitCapabilities: false },
      entities: full.entities.map(({ circuit: _circuit, ...entity }) => entity),
    });
    const call = 'prototypes.entityCircuitCapabilities("chemical-plant")';
    const parsed = parseFile({
      path: 'partial-circuit.factorio.ts',
      text: `const unused = 1;\nconst circuit = ${call};`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(parsed), { prototypes });
      expect.fail('Expected missing circuit data to fail.');
    } catch (error) {
      expect(error).toMatchObject({
        message: expect.stringContaining('entity:chemical-plant'),
        span: expect.any(Object),
      });
      const failure = error as { span: { start: number; end: number } };
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(call);
    }
  });

  test('seals the runtime against delayed Promise mutations', async () => {
    const globalKey = '__comblangLateDslMutationTest';
    const parsed = parseFile({
      path: 'late-promise.factorio.ts',
      text: `const input = new Network();
globalThis.${globalKey} = Promise.resolve().then(() => input + 1);`,
    });

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const lateMutation = (globalThis as unknown as Record<string, unknown>)[globalKey];
    try {
      await expect(lateMutation).rejects.toMatchObject({
        code: 'RT2025',
        span: expect.any(Object),
      });
      expect(plan.producers).toEqual([]);
    } finally {
      delete (globalThis as unknown as Record<string, unknown>)[globalKey];
    }
  });

  test('seals the runtime when source throws before finalization', async () => {
    const globalKey = '__comblangLateDslMutationAfterThrowTest';
    const parsed = parseFile({
      path: 'late-promise-after-throw.factorio.ts',
      text: `const input = new Network();
globalThis.${globalKey} = Promise.resolve().then(() => input + 1);
throw new Error('source failed');`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      'source failed',
    );
    const lateMutation = (globalThis as unknown as Record<string, unknown>)[globalKey];
    try {
      await expect(lateMutation).rejects.toMatchObject({
        code: 'RT2025',
        span: expect.any(Object),
      });
    } finally {
      delete (globalThis as unknown as Record<string, unknown>)[globalKey];
    }
  });

  test('assignment provenance does not turn late ordinary JavaScript into a DSL mutation', async () => {
    const globalKey = '__comblangLateOrdinaryAssignmentTest';
    const parsed = parseFile({
      path: 'late-ordinary.factorio.ts',
      text: `let value = 1;
globalThis.${globalKey} = Promise.resolve().then(() => value = 2);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    try {
      await expect((globalThis as unknown as Record<string, unknown>)[globalKey]).resolves.toBe(2);
      expect(plan.networkAliases).toEqual([]);
      expect(plan.networks).toEqual([]);
    } finally {
      delete (globalThis as unknown as Record<string, unknown>)[globalKey];
    }
  });

  test('a contextual color on an existing Network alias constrains the physical bus', () => {
    const parsed = parseFile({
      path: 'colored-alias.factorio.ts',
      text: `const original = new Network<R>(); const alias: Network<G> = original;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2018', span: expect.any(Object) }),
    );
  });

  test('validates the hygienic runtime bridge metadata', () => {
    const program = transformElaborationModule(
      parseFile({ path: 'runtime-envelope.factorio.ts', text: 'const input = new Network();' }),
    );

    expect(() =>
      executeElaborationProgram({ ...program, format: 'other' } as unknown as typeof program),
    ).toThrow(/Unsupported elaboration JavaScript format/);
    expect(() => executeElaborationProgram({ ...program, runtimeParameter: 'bridge) {}' })).toThrow(
      /Invalid elaboration runtime parameter/,
    );

    const asyncProgram = transformElaborationModule(
      parseFile({ path: 'async-envelope.factorio.ts', text: 'async function later() {}' }),
    );
    expect(asyncProgram.containsUnsupportedAsync).toBe(true);
    expect(() => executeElaborationProgram(asyncProgram)).toThrow(
      /Asynchronous syntax is not supported/,
    );
  });

  test('serializes executed capability uses with pair and transfer descriptors', () => {
    const parsed = parseFile({
      path: 'capability-boundary.factorio.ts',
      text: `function Inspect(input: Readonly<Network<R>>, output: Ref<Network<G>>): void {
  output += input + 1;
}
function Pass(input: Move<Network>): Network { return input; }
let red = new Network<R>();
const green = new Network<G>();
Inspect(red, green);
red = Pass(red);
const inputs = pair(red, green);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toMatchObject([
      { network: 'red', capability: 'readonly', parameter: 'input', fixedColor: 'red' },
      { network: 'green', capability: 'ref', parameter: 'output', fixedColor: 'green' },
      { network: 'red', capability: 'move', parameter: 'input' },
    ]);
    expect(
      plan.capabilityUses?.every(
        ({ provenance, instancePath }) =>
          provenance.fileId === parsed.id && instancePath.length > 0,
      ),
    ).toBe(true);
    expect(plan.networkPairs).toMatchObject([{ networks: ['red', 'green'] }]);
  });

  test('limits recorded DSL work rather than empty JavaScript iterations', () => {
    const parsed = parseFile({
      path: 'budget.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
for (let i = 0; i < 100; i++) { CC(i * A); }`,
    });
    const program = transformElaborationModule(parsed);

    expect(() => executeElaborationProgram(program, { dslCallBudget: 12 })).toThrow(
      ElaborationOperationLimitError,
    );

    const emptyLoop = transformElaborationModule(
      parseFile({ path: 'empty-loop.factorio.ts', text: 'for (let i = 0; i < 1000; i++) {}' }),
    );
    expect(executeElaborationProgram(emptyLoop, { dslCallBudget: 1 }).producers).toHaveLength(0);
  });

  test('formats object loop provenance by stable identity', () => {
    const parsed = parseFile({
      path: 'safe-loop-provenance.factorio.ts',
      text: `const object = {};
const input = new Network();
for (const value of [object]) {
  const output: Network = input + 1;
}`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', instancePath: ['for value=object#1'] },
    ]);
  });

  test('retains standalone combinators with an eager output and a source warning', () => {
    const expression = 'input + 0';
    const parsed = parseFile({
      path: 'unused.factorio.ts',
      text: `const input = new Network();
${expression};`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{ network: '$combinator:1:primary' }] },
    ]);
    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
    const warning = plan.diagnostics?.[0];
    expect(warning?.span && parsed.text.slice(warning.span.start, warning.span.end)).toBe(
      expression,
    );
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('preserves a contextual Network<G> color during primary-facet narrowing', () => {
    const parsed = parseFile({
      path: 'context-color.factorio.ts',
      text: `const input = new Network();
let test: Network<G> = input + 0;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);

    expect(plan.networks).toMatchObject([
      { name: 'input' },
      { name: '$combinator:1:primary', fixedColor: 'green' },
    ]);
    const testId = execution.network('test').id;
    expect(execution.circuit.ir.networks.find(({ id }) => id === testId)?.color).toBe('green');
  });

  test('preserves circuit grouping while folding numeric-only subexpressions', () => {
    const parsed = parseFile({
      path: 'arithmetic-grouping.factorio.ts',
      text: `const input = new Network();
const grouped = (input + 1) * 2;
const folded = input + (2 * 3);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const first = plan.producers[0]!.destinations[0]!.network;

    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        operation: 'add',
        left: { kind: 'each', network: 'input' },
        right: { kind: 'constant', value: 1 },
        destinations: [{ network: first }],
      },
      {
        kind: 'arithmetic',
        operation: 'multiply',
        left: { kind: 'each', network: first },
        right: { kind: 'constant', value: 2 },
        destinations: [{}],
      },
      {
        kind: 'arithmetic',
        operation: 'add',
        left: { kind: 'each', network: 'input' },
        right: { kind: 'constant', value: 6 },
        destinations: [{}],
      },
    ]);
    expect(plan.networks.map(({ name }) => name)).toEqual([
      'input',
      '$combinator:1:primary',
      '$combinator:2:primary',
      '$combinator:3:primary',
    ]);
  });

  test('binds an intermediate Arithmetic output without replacing its physical handle', () => {
    const result = compileSourceProgram({
      path: 'arithmetic-as-chain.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const C = Signal('virtual', 'signal-C');
const a = new Network();
const b = new Network();
const d = new Network();
a += CC(3 * A);
b += CC(4 * A);
d += CC(5 * C);
const out = new Network();
const stage = (a + b).as(C).at(7, 9, 8);
const same = stage.as(C);
if (!Object.is(same, stage)) throw new Error('Arithmetic.as must preserve the handle');
out += same * 2 + d;`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    const plan = result.plan!;

    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ signal: { name: 'signal-A' }, value: 3 }] },
      { kind: 'constant', outputs: [{ signal: { name: 'signal-A' }, value: 4 }] },
      { kind: 'constant', outputs: [{ signal: { name: 'signal-C' }, value: 5 }] },
      {
        kind: 'arithmetic',
        operation: 'add',
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-C' } },
        placement: { x: 7, y: 9, direction: 8 },
      },
      { kind: 'arithmetic', operation: 'multiply' },
      { kind: 'arithmetic', operation: 'add' },
    ]);
    const execution = result.execution!;
    expect(execution.circuit.ir.producers).toHaveLength(6);
    expect(generateBlueprintJson(execution.circuit.ir).blueprint.entities).toHaveLength(6);
    expect(
      runExecutedDirectPlanTests(
        execution,
        `test('Arithmetic.as operator chain', ({ network, tick, expectSignal }) => {
          tick(5);
          expectSignal(network('out'), Signal('virtual', 'signal-C')).toBe(19);
        });`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });
  });

  test('refuses .as on non-Arithmetic DSL values and validates executed arguments', () => {
    const cases = [
      ['Decider', `IF(input > 0, input).as(A);`, 'RT2021'],
      ['Constant', `CC(1 * A).as(A);`, 'RT2021'],
      [
        'generic runtime Decider',
        `const value: any = IF(input > 0, input); value.as(A);`,
        'RT2021',
      ],
      ['zero arguments', `(input + 1).as();`, 'RT2027'],
      ['multiple arguments', `(input + 1).as(A, B);`, 'RT2027'],
      ['empty spread', `const args: Signal[] = []; (input + 1).as(...args);`, 'RT2027'],
      [
        'non-authentic Signal object',
        `(input + 1).as({ type: 'virtual', name: 'signal-A' } as any);`,
        'RT2027',
      ],
    ] as const;

    for (const [label, statement, code] of cases) {
      const parsed = parseFile({
        path: `arithmetic-as-refusal-${label.replaceAll(' ', '-')}.factorio.ts`,
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
${statement}`,
      });
      expect(() => executeElaborationProgram(transformElaborationModule(parsed)), label).toThrow(
        expect.objectContaining({ code }),
      );
    }
  });

  test('rejects a Signal handle branded by a different execution session', () => {
    const key = '__comblang_foreign_arithmetic_output_signal__';
    const globalValues = globalThis as unknown as Record<string, unknown>;
    try {
      const foreign = parseFile({
        path: 'arithmetic-as-foreign-signal-source.factorio.ts',
        text: `(globalThis as any)[${JSON.stringify(key)}] = Signal('virtual', 'signal-A');`,
      });
      executeElaborationProgram(transformElaborationModule(foreign));

      const receiver = parseFile({
        path: 'arithmetic-as-foreign-signal-receiver.factorio.ts',
        text: `const input = new Network();
(input + 1).as((globalThis as any)[${JSON.stringify(key)}]);`,
      });
      expect(() => executeElaborationProgram(transformElaborationModule(receiver))).toThrow(
        expect.objectContaining({ code: 'RT2027' }),
      );
    } finally {
      delete globalValues[key];
    }
  });

  test('keeps Arithmetic identity through helpers and runtime-only container receivers', () => {
    const result = compileSourceProgram({
      path: 'arithmetic-as-dynamic-receivers.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Make(a: Readonly<Network>, b: Readonly<Network>): ArithmeticCombinator {
  return a + b;
}
const input = new Network();
const other = new Network();
const fromHelper = Make(input, other);
fromHelper.as(A);`,
    });

    expect(result.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(result.plan?.producers).toMatchObject([
      { kind: 'arithmetic', output: { kind: 'signal', signal: { name: 'signal-A' } } },
    ]);

    const dynamic = parseFile({
      path: 'arithmetic-as-container-receiver.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const list: any[] = [input + 1, input + 2];
const held: any = list[0];
held.as(A);
const untyped = list[1];
untyped.as(B);`,
    });
    const execution = executeElaborationProgram(transformElaborationModule(dynamic));
    expect(execution.producers).toMatchObject([
      { kind: 'arithmetic', output: { kind: 'signal', signal: { name: 'signal-A' } } },
      { kind: 'arithmetic', output: { kind: 'signal', signal: { name: 'signal-B' } } },
    ]);
  });

  test('preserves both output lanes and conflicts with a later destination binding', () => {
    const result = compileSourceProgram({
      path: 'arithmetic-as-two-lanes.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const C = Signal('virtual', 'signal-C');
const a = new Network();
const b = new Network();
a += CC(3 * A);
b += CC(4 * A);
const first = new Network();
const second = new Network();
const stage = (a + b).as(C);
stage.to(first, second);`,
    });
    expect(result.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(result.plan?.networkTransfers).toHaveLength(4);
    expect(
      runExecutedDirectPlanTests(
        result.execution!,
        `test('Arithmetic.as retains two lanes', ({ network, tick, expectSignal }) => {
          tick(3);
          const C = Signal('virtual', 'signal-C');
          expectSignal(network('first'), C).toBe(7);
          expectSignal(network('second'), C).toBe(7);
        });`,
      ),
    ).toMatchObject({ passed: 1, failed: 0 });

    const conflict = parseFile({
      path: 'arithmetic-as-conflict.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
const stage = (input + 1).as(A);
stage.to(output[B]);`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(conflict));
      expect.fail('Expected the later destination output Signal to conflict.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2023', related: expect.any(Array) });
      expect((error as ElaborationExecutionError).related).toContainEqual(
        expect.objectContaining({ message: 'Combinator output Signal was first bound here.' }),
      );
    }
  });

  test('preserves ordinary JavaScript arithmetic and comparison semantics', () => {
    const parsed = parseFile({
      path: 'ordinary-operators.factorio.ts',
      text: `const type = "virt" + "ual";
const name = "signal-" + "A";
const count = "a" < "b" ? 2 : 99;
const loose = "2" == 2 ? 3 : 99;
const strict = "2" === 2 ? 99 : 4;
const A = Signal(type, name);
const input = CC((count + loose + strict) * A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 9 }],
        destinations: [{}],
      },
    ]);
  });

  test('preserves ordinary JavaScript .as and .to methods through runtime dispatch', () => {
    const parsed = parseFile({
      path: 'ordinary-fluent-methods.ts',
      text: `const order: string[] = [];
const formatter = { as(value: string, suffix: string) { order.push("method"); return value + suffix; } };
const target = { to(value: number) { return value + 1; } };
function next(value: string) { order.push(value); return value; }
const formatted = formatter.as(next("ok"), next("!"));
const incremented = target.to(4);
if (formatted !== "ok!" || incremented !== 5 || order.join(",") !== "ok,!,method") {
  throw new Error("ordinary fluent dispatch failed");
}`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('treats Signal quality as part of an output binding constraint', () => {
    const conflict = 'IF(input[normal] > 0, input[normal]).to(output, legendary)';
    const parsed = parseFile({
      path: 'quality-output-conflict.factorio.ts',
      text: `const normal = Signal("item", "iron-plate", "normal");
const legendary = Signal("item", "iron-plate", "legendary");
const input = new Network();
const output = new Network();
${conflict};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected different Signal qualities to conflict.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2023', span: expect.any(Object) });
      expect(
        parsed.text.slice(
          (error as ElaborationExecutionError).span.start,
          (error as ElaborationExecutionError).span.end,
        ),
      ).toBe(conflict);
    }
  });

  test('preserves JavaScript logical short-circuiting without weakening circuit conditions', () => {
    const parsed = parseFile({
      path: 'logical-short-circuit.factorio.ts',
      text: `let calls = 0;
function bump(): boolean { calls++; return true; }
false && bump();
true || bump();
const A = Signal("virtual", "signal-A");
const source = CC((calls + 1) * A);
const output = IF(source > 0 && source < 10, source);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers[0]).toMatchObject({
      kind: 'constant',
      outputs: [{ value: 1 }],
    });
    expect(plan.producers[1]).toMatchObject({
      kind: 'decider',
      condition: {
        kind: 'and',
        conditions: [{ comparator: '>' }, { comparator: '<' }],
      },
    });
  });

  test('preserves ordinary optional element and method-call short-circuiting', () => {
    const parsed = parseFile({
      path: 'ordinary-optional-access.ts',
      text: `let keyCalls = 0;
function key(): string { keyCalls++; return "value"; }
const missing: { value: number } | undefined = undefined;
const skippedElement = missing?.[key()];
const skippedCall = missing?.toString();
const present = { value: 7 };
const read = present?.[key()];
if (skippedElement !== undefined || skippedCall !== undefined || keyCalls !== 1 || read !== 7) {
  throw new Error("optional access semantics changed");
}`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('preserves ordinary signal and network property JavaScript semantics', () => {
    const parsed = parseFile({
      path: 'ordinary-signal-network-properties.ts',
      text: `const events: string[] = [];
const ordinary = {
  get signal() { if (this !== ordinary) throw new Error("signal receiver changed"); events.push("get-signal"); return 2; },
  set signal(value: number) { if (this !== ordinary) throw new Error("signal setter receiver changed"); events.push("set-signal:" + value); },
  get network() { if (this !== ordinary) throw new Error("network receiver changed"); events.push("get-network"); return 3; },
  set network(value: number) { if (this !== ordinary) throw new Error("network setter receiver changed"); events.push("set-network:" + value); },
};
function key() { events.push("key"); return "signal"; }
const read = ordinary.signal + ordinary.network;
const keyed = ordinary[key()];
ordinary.signal = 4;
ordinary.network += 5;
const post = ordinary.signal++;
const pre = ++ordinary.network;
const deleted = delete ordinary.signal;
const missing: { signal: number; network: number } | undefined = undefined;
const skippedSignal = missing?.signal;
const skippedNetwork = missing?.network;
function receiver() { events.push("receiver"); return ordinary; }
const receiverRead = receiver().network;
class Base { get signal() { return 8; } get network() { return 9; } }
class Derived extends Base { read() { return super.signal + super.network; } }
class PrivateValues {
  #signal = 10;
  #network = 11;
  read() { return this.#signal + this.#network; }
}
const derived = new Derived();
const privateValues = new PrivateValues();
if (read !== 5 || post !== 2 || pre !== 4 || !deleted || keyed !== 2 ||
    skippedSignal !== undefined || skippedNetwork !== undefined || receiverRead !== 3 ||
    derived.read() !== 17 || privateValues.read() !== 21 ||
    events.join(",") !== "get-signal,get-network,key,get-signal,set-signal:4,get-network,set-network:8,get-signal,set-signal:3,get-network,set-network:4,receiver,get-network") {
  throw new Error("ordinary signal/network property semantics changed");
}
`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('preserves ordinary value getters, receivers, writes, and access exclusions', () => {
    const parsed = parseFile({
      path: 'ordinary-value-property.ts',
      text: `const events: string[] = [];
let stored = 1;
const ordinary = {
  get value() { if (this !== ordinary) throw new Error("value receiver changed"); events.push("get"); return stored; },
  set value(next: number) { if (this !== ordinary) throw new Error("value setter receiver changed"); events.push("set:" + next); stored = next; },
};
const first = ordinary.value;
ordinary.value = 4;
const post = ordinary.value++;
const missing: { value: number } | undefined = undefined;
const skipped = missing?.value;
function receiver() { events.push("receiver"); return ordinary; }
const received = receiver().value;
class Base { get value() { return 8; } }
class Derived extends Base { read() { return super.value; } }
class PrivateValue { #value = 10; read() { return this.#value; } }
if (first !== 1 || post !== 4 || stored !== 5 || skipped !== undefined || received !== 5 ||
    new Derived().read() !== 8 || new PrivateValue().read() !== 10 ||
    events.join(",") !== "get,set:4,get,set:5,receiver,get") {
  throw new Error("ordinary value property semantics changed");
}`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('keeps transformed DSL arguments behind native optional-call short-circuiting', () => {
    const parsed = parseFile({
      path: 'optional-dsl-arguments.factorio.ts',
      text: `const input = new Network();
const missing = undefined;
missing?.use(input + 1);
const helper = { use: (value) => value };
const output = helper?.use(input + 2);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        right: { kind: 'constant', value: 2 },
        destinations: [{}],
      },
    ]);
  });

  test('executes DSL code when user source binds or references former bridge names', () => {
    const parsed = parseFile({
      path: 'runtime-bridge-hygiene.factorio.ts',
      text: `const __dsl = 7;
const mentioned = typeof __dsl_1;
if (__dsl !== 7 || mentioned !== "undefined") throw new Error("user bindings changed");
const A = Signal("virtual", "signal-A");
const input = CC(5 * A);`,
    });
    const program = transformElaborationModule(parsed);
    const plan = executeElaborationProgram(program);

    expect(program.runtimeParameter).toBe('__dsl_2');
    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ signal: { name: 'signal-A' }, value: 5 }] },
    ]);
  });

  test('carries explicit .at placement into blueprint JSON', () => {
    const placementCall = '(input + 1).at(10.5, -2, 8)';
    const parsed = parseFile({
      path: 'placement.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
const output = ${placementCall};`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const entities = generateBlueprintJson(execution.circuit.ir).blueprint.entities;

    expect(plan.producers[1]).toMatchObject({ placement: { x: 10.5, y: -2, direction: 8 } });
    const origin = plan.producers[1]!.placementOrigin!;
    expect(parsed.text.slice(origin.source!.start, origin.source!.end)).toBe(placementCall);
    expect(parsed.text.slice(origin.receiver!.start, origin.receiver!.end)).toBe('(input + 1)');
    expect(origin.arguments!.map(({ start, end }) => parsed.text.slice(start, end))).toEqual([
      '10.5',
      '-2',
      '8',
    ]);
    expect(origin).toMatchObject({ kind: 'direct', instancePath: [] });
    expect(execution.circuit.ir.producers[1]?.placementOrigin).toEqual(origin);
    expect(tryElaborateDirectPlan(plan).resolvedCircuit?.ir.producers[1]?.placementOrigin).toEqual(
      origin,
    );
    expect(entities[1]).toMatchObject({ position: { x: 10.5, y: -2 }, direction: 8 });
    expect(entities[1]).not.toHaveProperty('placementOrigin');
  });

  test('retains placement origin on Entity and linked Producer physical records', () => {
    const entityContext = syntheticEntityExecutionContext();
    const entityCall = 'entity.at(-2, 3)';
    const entitySource =
      "const entity = Entity('entity:synthetic-zero-port');\n" + `${entityCall};`;
    const entityParsed = parseFile({
      path: 'entity-placement-origin.factorio.ts',
      text: entitySource,
    });
    const entityPlan = executeElaborationProgram(transformElaborationModule(entityParsed), {
      trustedEntityReplayContext: entityContext,
      entityPrototypeResolver: syntheticEntityResolver(),
    });
    const entityOrigin = entityPlan.entities[0]!.placementOrigin!;
    expect(entityPlan.entities[0]).toMatchObject({
      placement: { x: -2, y: 3 },
      placementOrigin: { kind: 'direct', instancePath: [] },
    });
    expect(entitySource.slice(entityOrigin.source!.start, entityOrigin.source!.end)).toBe(
      entityCall,
    );
    expect(
      elaborateDirectPlan(entityPlan, entityContext).circuit.ir.entities[0]?.placementOrigin,
    ).toEqual(entityOrigin);
    expect(
      tryElaborateDirectPlan(entityPlan, entityContext).resolvedCircuit?.ir.entities[0]
        ?.placementOrigin,
    ).toEqual(entityOrigin);

    const { context, entityPrototypeResolver } = syntheticCombinatorExecutionEnvironment();
    const linkedCall = 'producer.at(7, 8, 4)';
    const linkedSource =
      "const producer = CC(1 * Signal('virtual', 'signal-A'));\n" + `${linkedCall};`;
    const linkedParsed = parseFile({
      path: 'linked-placement-origin.factorio.ts',
      text: linkedSource,
    });
    const linkedPlan = executeElaborationProgram(transformElaborationModule(linkedParsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver,
    });
    expect(linkedPlan.producers[0]?.placementOrigin).toMatchObject({ kind: 'direct' });
    expect(linkedPlan.entities[0]?.placementOrigin).toEqual(
      linkedPlan.producers[0]?.placementOrigin,
    );
    const linkedCircuit = elaborateDirectPlan(linkedPlan, context).circuit.ir;
    expect(linkedCircuit.entities[0]?.placementOrigin).toEqual(
      linkedCircuit.producers[0]?.placementOrigin,
    );
    const linkedResolved = tryElaborateDirectPlan(linkedPlan, context).resolvedCircuit?.ir;
    expect(linkedResolved?.entities[0]?.placementOrigin).toEqual(
      linkedResolved?.producers[0]?.placementOrigin,
    );
  });

  test('uses the last executed placement origin for aliases and separates helper instances', () => {
    const firstLastCall = 'alias.at(3, 4)';
    const helperCall = 'return CC(value * A).at(5, 6);';
    const parsed = parseFile({
      path: 'placement-last-origin.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const producer = input + 1;
const alias = producer;
producer.at(1, 2);
${firstLastCall};
function Make(value: number) { ${helperCall} }
const first = Make(7);
const second = Make(8);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const repeated = plan.producers.find(({ placement }) => placement?.x === 3);
    const helperProducers = plan.producers.filter(({ placement }) => placement?.x === 5);

    expect(
      parsed.text.slice(
        repeated!.placementOrigin!.source!.start,
        repeated!.placementOrigin!.source!.end,
      ),
    ).toBe(firstLastCall);
    expect(helperProducers).toHaveLength(2);
    expect(helperProducers[0]!.placementOrigin!.source).toEqual(
      helperProducers[1]!.placementOrigin!.source,
    );
    expect(helperProducers[0]!.placementOrigin!.instancePath).not.toEqual(
      helperProducers[1]!.placementOrigin!.instancePath,
    );
  });

  test('keeps extracted placement methods valid without inventing source arguments', () => {
    const call = 'place(-4, 6)';
    const parsed = parseFile({
      path: 'placement-method-extraction.factorio.ts',
      text:
        `const input = CC(1 * Signal('virtual', 'signal-A'));\n` +
        `const place = input.at;\n${call};`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const placed = plan.producers[0]!;
    const origin = placed.placementOrigin!;

    expect(placed.placement).toEqual({ x: -4, y: 6 });
    expect(origin).toMatchObject({ kind: 'unavailable', reason: 'method-extraction' });
    expect(origin.source).toEqual({
      fileId: sourceFileId('placement-method-extraction.factorio.ts'),
      start: parsed.text.indexOf(call),
      end: parsed.text.indexOf(call) + call.length,
    });
    expect(origin).not.toHaveProperty('receiver');
    expect(origin).not.toHaveProperty('arguments');
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('preserves an ordinary JavaScript .at call with extra arguments', () => {
    const parsed = parseFile({
      path: 'ordinary-at.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const values = [2];
const chosen = values.at(0, "ignored");
const firstCharacter = "xy".at(0);
const input = CC(5 * A);
const output = input * chosen;
const alsoOutput = input * firstCharacter.length;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(3);
    expect(plan.producers[1]).toMatchObject({
      kind: 'arithmetic',
      right: { kind: 'constant', value: 2 },
    });
  });

  test('accepts a compile-time constant and TypeScript enum as .at direction', () => {
    const parsed = parseFile({
      path: 'direction.factorio.ts',
      text: `enum Direction { East = 4, South = 8 }
const chosen = Direction.South;
const input = new Network();
const first = (input + 1).at(1, 2, chosen);
const second = (input + 2).at(3, 4, Direction.East);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      { placement: { x: 1, y: 2, direction: 8 } },
      { placement: { x: 3, y: 4, direction: 4 } },
    ]);
  });

  test('fans one producer out through inferred and typed tuple bindings', () => {
    const parsed = parseFile({
      path: 'tuple-bindings.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
let [a, b]: [Network, Network] = input + 0;
let [c, d] = input + 1;
let [e, f]: [Network<G>, Network] = input + 2;
a += IF(input > 0, input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const colors = new Map(execution.circuit.ir.networks.map(({ name, color }) => [name, color]));
    const aliases = new Map(plan.networkAliases?.map(({ name, network }) => [name, network]));

    expect(plan.producers[1]).toMatchObject({
      destinations: [{ network: aliases.get('a') }, { network: aliases.get('b') }],
    });
    expect(plan.producers[2]).toMatchObject({
      destinations: [{ network: aliases.get('c') }, { network: aliases.get('d') }],
    });
    expect(plan.producers[3]).toMatchObject({
      destinations: [{ network: aliases.get('e') }, { network: aliases.get('f') }],
    });
    expect(plan.networkTransfers).toContainEqual(
      expect.objectContaining({ destination: aliases.get('a') }),
    );
    expect(plan.networks.find(({ name }) => name === aliases.get('e'))).toMatchObject({
      fixedColor: 'green',
    });
    expect(colors.get(aliases.get('a'))).not.toBe(colors.get(aliases.get('b')));
    expect(colors.get(aliases.get('c'))).not.toBe(colors.get(aliases.get('d')));
    expect(colors.get(aliases.get('e'))).toBe('green');
    expect(colors.get(aliases.get('f'))).toBe('red');
  });

  test('supports flat object producer bindings and preserves ordinary destructuring', () => {
    const parsed = parseFile({
      path: 'object-bindings.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
let {left, right}: {left: Network<G>, right: Network} = input + 0;
let {third, fourth} = input + 1;
const [factor] = [2];
const {bias} = {bias: 1};
const output = left * factor + bias;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const aliases = new Map(plan.networkAliases?.map(({ name, network }) => [name, network]));

    expect(plan.producers[1]).toMatchObject({
      destinations: [{ network: aliases.get('left') }, { network: aliases.get('right') }],
    });
    expect(plan.networks.find(({ name }) => name === aliases.get('left'))).toMatchObject({
      fixedColor: 'green',
    });
    expect(plan.producers[2]).toMatchObject({
      destinations: [{ network: aliases.get('third') }, { network: aliases.get('fourth') }],
    });
    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(4);
    expect(
      execution.circuit.ir.networks.find(({ name }) => name === aliases.get('right'))?.color,
    ).toBe('red');
  });

  test('lowers when(...).then(...) output arguments into one native multi-output decider', () => {
    const parsed = parseFile({
      path: 'multi-output-when.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const a = CC(5 * A);
const b = new Network();
when(a > 0).then(a, 2 * A, b);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const decider = plan.producers[1];
    const execution = elaborateDirectPlan(plan);
    const simulation = execution.circuit.createSimulation();
    const output = execution.network(decider!.destinations[0]!.network);

    expect(decider).toMatchObject({ kind: 'decider', destinations: [{}] });
    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
    expect(decider?.kind === 'decider' ? decider.outputs : undefined).toHaveLength(3);
    expect(execution.circuit.ir.producers[1]).toMatchObject({
      kind: 'decider',
      config: { outputs: [{}, {}, {}] },
    });
    simulation.step();
    expect(simulation.step().read(output.id).get(signal('virtual', 'signal-A'))).toBe(7);
  });

  test('lowers then/else branches and recursively flattens array and object outputs', () => {
    const parsed = parseFile({
      path: 'decider-branches.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const input = CC(5 * A);
const first: Network = IF(input > 0, [input, {extra: 2 * B}], {fallback: 3 * A});
const second: Network = when(input < 0).else({fallback: [input[A], 4 * B]});`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const deciders = plan.producers.filter(({ kind }) => kind === 'decider');
    const execution = elaborateDirectPlan(plan);
    const simulation = execution.circuit.createSimulation();

    expect(deciders[0]).toMatchObject({ outputs: [{}, {}], elseOutputs: [{}] });
    expect(deciders[1]).toMatchObject({ outputs: [], elseOutputs: [{}, {}] });
    expect(execution.circuit.ir.producers.filter(({ kind }) => kind === 'decider')).toMatchObject([
      { config: { outputs: [{}, {}], elseOutputs: [{}] } },
      { config: { outputs: [], elseOutputs: [{}, {}] } },
    ]);
    simulation.step();
    const tick = simulation.step();
    expect(tick.read(execution.network('first').id).get(signal('virtual', 'signal-A'))).toBe(5);
    expect(tick.read(execution.network('first').id).get(signal('virtual', 'signal-B'))).toBe(2);
    expect(tick.read(execution.network('second').id).get(signal('virtual', 'signal-A'))).toBe(5);
    expect(tick.read(execution.network('second').id).get(signal('virtual', 'signal-B'))).toBe(4);
    const blueprint = generateBlueprintJson(execution.circuit.ir);
    expect(JSON.stringify(blueprint)).toContain('"else_outputs"');
  });

  test('borrows a Combinator primary facet at a Readonly Network call boundary', () => {
    const parsed = parseFile({
      path: 'producer-network-argument.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
function MemoCell(input: Readonly<Network>): Network {
  const out = new Network();
  out += input + 0;
  return out;
}
const input = CC(5 * A);
const output = new Network();
output.take(MemoCell(input * 2));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(2);
    expect(plan.networkTransfers).toContainEqual(
      expect.objectContaining({ destination: 'output', source: 'out' }),
    );
    expect(plan.capabilityUses).toContainEqual(
      expect.objectContaining({
        network: expect.stringMatching(/^\$combinator:.*:primary$/),
        parameter: 'input',
      }),
    );
  });

  test('narrows a Combinator return to its existing primary Network', () => {
    const parsed = parseFile({
      path: 'network-narrowed-return.factorio.ts',
      text: `function Gate(input: Readonly<Network>): Network {
  return IF(input > 0, input);
}
const input = new Network();
const output = Gate(input);
const next: Network = output + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    const aliases = new Map(plan.networkAliases?.map(({ name, network }) => [name, network]));
    expect(plan.networks.map(({ name }) => name)).toEqual([
      'input',
      '$combinator:1:primary',
      '$combinator:2:primary',
    ]);
    expect(plan.producers).toMatchObject([
      { kind: 'decider', destinations: [{ network: aliases.get('output') }] },
      {
        kind: 'arithmetic',
        left: { network: aliases.get('output') },
        destinations: [{ network: aliases.get('next') }],
      },
    ]);
    expect(plan.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('moves a Combinator primary facet without creating argument topology', () => {
    const parsed = parseFile({
      path: 'producer-move-argument.factorio.ts',
      text: `function Pass(input: Move<Network>): Network { return input; }
const input = new Network();
const output = Pass(input * 2);
const next: Network = output + 1;`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toHaveLength(2);
    expect(plan.capabilityUses).toContainEqual(
      expect.objectContaining({
        capability: 'move',
        network: expect.stringMatching(/^\$combinator:.*:primary$/),
      }),
    );
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test.each(['Read(...values)', 'alias(...values)'])(
    'projects generated Combinator arguments into Network parameters in %s',
    (call) => {
      const parsed = parseFile({
        path: 'spread-network-arguments.factorio.ts',
        text: `function Read(left: Readonly<Network>, right: Readonly<Network>): Network {
  return left + right;
}
const input = new Network();
const values = [input * 2, input + 1];
const alias = Read;
const output = ${call};`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);
      const plan = executeElaborationProgram(transformElaborationModule(parsed));
      expect(plan.producers).toHaveLength(3);
      expect(plan.diagnostics).toEqual([]);
      expect(() => elaborateDirectPlan(plan)).not.toThrow();
    },
  );

  test('attributes reuse after a consuming helper to the later caller expression', () => {
    const reuse = 'input * 2';
    const parsed = parseFile({
      path: 'memo-move-reuse.factorio.ts',
      text: `function MemoCell(input: Move<Network>): Network {
  const out = new Network();
  out += input + 0;
  return out;
}
const input = new Network();
const output = MemoCell(input);
output.take(MemoCell(${reuse}));`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected Move to invalidate the caller input.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2019');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(reuse);
      expect(failure.related).toContainEqual(
        expect.objectContaining({ message: 'Ownership moved here.' }),
      );
    }
  });

  test('does not upgrade a returned Readonly Network through a dynamic Ref argument', () => {
    const argument = 'values[0]';
    const parsed = parseFile({
      path: 'readonly-return-ref.factorio.ts',
      text: `function Build(input: Readonly<Network>): Readonly<Network> { return input + 0; }
function Write(output: Ref<Network>): void { output += output + 1; }
const input = new Network();
const readonlyOutput = Build(input);
const values = [readonlyOutput];
Write(${argument});`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected a Readonly return to reject a writable Ref view.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2015');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(argument);
    }
  });

  test('reports a wrong dynamic Network argument at the call expression', () => {
    const argument = 'values[0]';
    const parsed = parseFile({
      path: 'wrong-network-argument.factorio.ts',
      text: `function Read(input: Readonly<Network>): Network { return input + 0; }
const values = [5];
const output = Read(${argument});`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the executed argument boundary to reject a number.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2015', span: expect.any(Object) });
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(argument);
    }
  });

  test('preserves per-Each concrete-copy and constant row multiplicity end to end', () => {
    const parsed = parseFile({
      path: 'each-concrete-copy.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const C = Signal("virtual", "signal-C");
const D = Signal("virtual", "signal-D");
const input = CC(10 * B, 20 * C, -5 * D);
const output: Network = when(input != 0).then(input[A], 1 * A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const output = execution.network('output');
    const decider = plan.producers.find(({ kind }) => kind === 'decider');

    expect(decider?.kind === 'decider' ? decider.outputs : undefined).toMatchObject([
      { kind: 'signal', signal: signal('virtual', 'signal-A') },
      { kind: 'signal-constant', signal: signal('virtual', 'signal-A'), value: 1 },
    ]);
    expect(execution.circuit.ir.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      config: {
        outputs: [
          { mode: 'copy', signal: { kind: 'signal', signal: signal('virtual', 'signal-A') } },
          {
            mode: 'constant',
            signal: { kind: 'signal', signal: signal('virtual', 'signal-A') },
            value: 1,
          },
        ],
      },
    });

    const simulation = execution.circuit.createSimulation();
    simulation.step();
    expect(simulation.step().read(output.id).get(signal('virtual', 'signal-A'))).toBe(28);
  });

  test('lowers input.into(Signal) as an explicit Each-only copy row with exact provenance', () => {
    const explicitOutput = 'input.into(A)';
    const parsed = parseFile({
      path: 'each-explicit-concrete-copy.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const C = Signal("virtual", "signal-C");
const D = Signal("virtual", "signal-D");
const input = CC(10 * B, 20 * C, -5 * D);
const output: Network = when(input != 0).then(${explicitOutput}, 1 * A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const producer = plan.producers.find(({ kind }) => kind === 'decider');
    if (producer?.kind !== 'decider') throw new Error('Expected one Decider producer.');

    expect(producer.outputs).toMatchObject([
      {
        kind: 'signal',
        signal: signal('virtual', 'signal-A'),
        refKind: 'single',
      },
      { kind: 'signal-constant', signal: signal('virtual', 'signal-A'), value: 1 },
    ]);

    const execution = elaborateDirectPlan(plan);
    const simulation = execution.circuit.createSimulation();
    simulation.step();
    expect(
      simulation.step().read(execution.network('output').id).get(signal('virtual', 'signal-A')),
    ).toBe(28);
  });

  test.each([
    {
      label: 'a final non-Each condition',
      source: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
const output: Network = when(input[A] > 0).then(input.into(A));`,
      failureText: 'input.into(A)',
      message: 'A Decider input.into(Signal) output requires a final condition set that uses Each.',
    },
    {
      label: 'a descriptor used in arithmetic',
      source: `const A = Signal("virtual", "signal-A");
const input = new Network();
const value = input.into(A) + 1;`,
      failureText: 'input.into(A) + 1',
      message: 'input.into(Signal) is a Decider output descriptor and cannot be used as a value.',
    },
    {
      label: 'a descriptor never used as an output',
      source: `const A = Signal("virtual", "signal-A");
const input = new Network();
input.into(A);`,
      failureText: 'input.into(A)',
      message: 'input.into(Signal) is a Decider output descriptor and cannot be used as a value.',
    },
  ])('rejects $label at its source', ({ source, failureText, message }) => {
    const parsed = parseFile({ path: 'invalid-explicit-concrete-copy.factorio.ts', text: source });
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected explicit Decider output intent to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2027');
      expect(failure.message).toContain(message);
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toContain(failureText);
    }
  });

  test('retains Each concrete-copy semantics for generated conditions and outputs', () => {
    const parsed = parseFile({
      path: 'generated-each-concrete-copy.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const C = Signal("virtual", "signal-C");
const D = Signal("virtual", "signal-D");
function BuildCondition(input: Readonly<Network>) {
  const parts = [];
  for (const threshold of [0]) parts.push(input != threshold);
  return parts[0];
}
const input = CC(10 * B, 20 * C, -5 * D);
const outputRows = [];
for (const mode of ["copy", "constant"]) {
  outputRows.push(mode === "copy" ? input[A] : 1 * A);
}
const output: Network = when(BuildCondition(input)).then(...outputRows);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const simulation = execution.circuit.createSimulation();
    simulation.step();

    expect(
      simulation.step().read(execution.network('output').id).get(signal('virtual', 'signal-A')),
    ).toBe(28);
  });

  test('treats a NetworkSignal parameter exactly like its concrete source selection in wildcard comparisons', () => {
    const parsed = parseFile({
      path: 'wildcard-network-signal-comparison.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const left = CC(10 * A, 5 * B);
const right = CC(7 * A);
const direct: Network = when(left[EACH] > right[A]).then(left);
function Compare(input: Readonly<Network>, threshold: NetworkSignal): DeciderCombinator {
  return when(input[EACH] > threshold).then(input);
}
const indirect: Network = Compare(left, right[A]);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const conditions = plan.producers.flatMap((producer) =>
      producer.kind === 'decider' ? [producer.condition] : [],
    );
    expect(conditions).toHaveLength(2);
    expect(conditions[0]).toEqual(conditions[1]);
    expect(conditions[0]).toMatchObject({
      kind: 'compare-inputs',
      left: { kind: 'wildcard', wildcard: 'each' },
      comparator: '>',
      right: { kind: 'signal', signal: signal('virtual', 'signal-A') },
    });

    const execution = elaborateDirectPlan(plan);
    const lowered = execution.circuit.ir.producers.flatMap((producer) =>
      producer.kind === 'decider' ? [producer.config.condition] : [],
    );
    expect(lowered).toHaveLength(2);
    expect(lowered[0]).toEqual(lowered[1]);
    expect(lowered[0]).toMatchObject({
      kind: 'compare',
      left: { kind: 'wildcard', value: 'each' },
      comparator: '>',
      right: { kind: 'signal', signal: signal('virtual', 'signal-A') },
    });
  });

  test('preserves Anything right-signal candidate exclusion through executed source', () => {
    const parsed = parseFile({
      path: 'anything-signal-comparison.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const OUT = Signal("virtual", "signal-O");
const input = CC(10 * A, 5 * B);
const threshold = CC(10 * A);
const output: Network = when(Anything(input) >= threshold[A])
  .then(1 * OUT)
  .else(-1 * OUT);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers.find(({ kind }) => kind === 'decider')).toMatchObject({
      condition: {
        kind: 'compare-inputs',
        left: { kind: 'wildcard', wildcard: 'anything' },
        comparator: '>=',
        right: { kind: 'signal', signal: signal('virtual', 'signal-A') },
      },
    });

    const execution = elaborateDirectPlan(plan);
    const simulation = execution.circuit.createSimulation();
    simulation.step();
    expect(
      simulation.step().read(execution.network('output').id).get(signal('virtual', 'signal-O')),
    ).toBe(-1);
  });

  test.each([
    {
      name: 'Each output without an Each condition',
      condition: 'input[A] > 0',
      row: 'input',
      message: 'Decider Each output requires a final condition set that uses Each',
    },
    {
      name: 'Everything output with an Each condition',
      condition: 'input > 0',
      row: 'Everything(input)',
      message: 'Decider Everything output is invalid when the final condition set uses Each',
    },
  ])('validates generated Decider modes after execution: $name', ({ condition, row, message }) => {
    const parsed = parseFile({
      path: 'generated-invalid-decider-mode.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const rows = [];
for (const enabled of [true]) {
  if (enabled) rows.push(${row});
}
const output: Network = when(${condition}).then(...rows);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const source = parsed.text;
    const rowStart = source.lastIndexOf('...rows');
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected final Decider mode validation to reject the source.');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as { code?: string }).code).toBe('RT2027');
      expect((error as Error).message).toContain(message);
      expect((error as { span?: unknown }).span).toEqual({
        fileId: sourceFileId('generated-invalid-decider-mode.factorio.ts'),
        start: rowStart,
        end: rowStart + '...rows'.length,
      });
      expect((error as { related?: readonly unknown[] }).related).toEqual([
        expect.objectContaining({
          message: 'Physical combinator was created here.',
          span: expect.any(Object),
        }),
      ]);
    }
  });

  test.each([
    {
      name: 'direct IF',
      source: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output: Network = IF(input[A] > 0, Each(input));`,
      marker: 'Each(input)',
    },
    {
      name: 'direct when',
      source: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const gate = when(input[A] > 0);
gate.then(Each(input));`,
      marker: 'Each(input)',
    },
    {
      name: 'computed when alias',
      source: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const gate = when(input[A] > 0);
gate['then'](Each(input));`,
      marker: 'Each(input)',
    },
    {
      name: 'spread when alias',
      source: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const rows = [Each(input)];
const gate = when(input[A] > 0);
gate.then(...rows);`,
      marker: '...rows',
    },
  ])('points final mode diagnostics at the offending $name row', ({ source, marker }) => {
    const parsed = parseFile({ path: 'decider-mode-call-forms.factorio.ts', text: source });
    expect(validateDslSemantics(parsed)).toEqual([]);
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected final Decider mode validation to reject the source.');
    } catch (error) {
      const start = source.indexOf(marker);
      expect((error as { code?: string }).code).toBe('RT2027');
      expect((error as Error).message).toContain('Decider Each output');
      expect((error as { span?: unknown }).span).toEqual({
        fileId: sourceFileId('decider-mode-call-forms.factorio.ts'),
        start,
        end: start + marker.length,
      });
    }
  });

  test('expands IF branch spreads with native arity and preserves single evaluation', () => {
    const parsed = parseFile({
      path: 'if-branch-spreads.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const one = [input];
const two = [input, input[A]];
let evaluations = 0;
const first: Network = IF(input > 0, ...(evaluations += 1, one));
const second: Network = IF(input > 0, ...(evaluations += 1, two));
if (evaluations !== 2) throw new Error('IF spread expression was evaluated more than once');`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const deciders = plan.producers.filter((producer) => producer.kind === 'decider');
    expect(deciders).toHaveLength(2);
    expect(deciders[0]?.kind === 'decider' ? deciders[0].outputs : []).toHaveLength(1);
    expect(deciders[1]?.kind === 'decider' ? deciders[1].outputs : []).toHaveLength(1);
    expect(deciders[1]?.kind === 'decider' ? deciders[1].elseOutputs : []).toHaveLength(1);

    for (const branches of ['[]', '[input, input[A], input]']) {
      const invalid = parseFile({
        path: 'invalid-if-branch-spread.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
IF(input > 0, ...${branches});`,
      });
      expect(validateDslSemantics(invalid)).toEqual([]);
      expect(() => executeElaborationProgram(transformElaborationModule(invalid))).toThrow(
        'IF requires one or two branch output arguments',
      );
    }
  });

  test('keeps ordinary then methods unwrapped and evaluated once', () => {
    const parsed = parseFile({
      path: 'ordinary-then-method.factorio.ts',
      text: `let evaluations = 0;
function value() { evaluations += 1; return 4; }
const ordinary = {
  then(input) {
    if (input !== 4) throw new Error('ordinary method received a descriptor');
    return input + 1;
  },
};
const result = ordinary.then(value());
if (result !== 5 || evaluations !== 1) throw new Error('ordinary method evaluation changed');`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).not.toThrow();
  });

  test('executes fluent deciders, wildcards, output binding, and method fan-out', () => {
    const parsed = parseFile({
      path: 'surface.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const selected: Network = when(Any(input) > 0).then(input[A]);
const painted: Network = IF(input > 0, 2 * EACH);
const rebound: Network = input + 1;
const first = new Network();
const second = new Network();
(input + 2).to(first, second);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);

    expect(plan.producers).toHaveLength(4);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(2);
    expect(execution.circuit.graph.attachments).toHaveLength(5);
    expect(generateBlueprintJson(execution.circuit.ir).blueprint.entities).toHaveLength(4);
  });

  test('rejects .as on a Network-narrowed function result with source provenance', () => {
    const call = 'Gate(input).as(A)';
    const parsed = parseFile({
      path: 'function-return-as.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Gate(input: Readonly<Network>): Network {
  return IF(input > 0, input);
}
const input = new Network();
const output: Network = ${call};`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      ElaborationExecutionError,
    );
    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the function return boundary to reject .as(...).');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2021');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(call);
      expect(failure.message).toContain('.as(SIGNAL) is available only on a physical Arithmetic');
    }
  });

  test('rejects .as directly on a producer', () => {
    const expression = 'IF(input > 0, input).as(A)';
    const parsed = parseFile({
      path: 'local-producer-as.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output: Network = ${expression};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected .as(...) to be rejected.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2021', span: expect.any(Object) });
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(expression);
    }
  });

  test('binds one concrete output Signal through the final .to(...) argument', () => {
    const parsed = parseFile({
      path: 'selected-to.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const first = new Network();
const second = new Network();
(input + 1).to(first, second, A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        destinations: [{}, {}],
      },
    ]);
    const execution = elaborateDirectPlan(plan);
    const colorOf = (alias: string) => {
      const id = execution.network(alias).id;
      return execution.circuit.ir.networks.find((network) => network.id === id)?.color;
    };
    expect(colorOf('first')).not.toBe(colorOf('second'));
  });

  test('binds a free fan-out destination through to(...)[SIGNAL]', () => {
    const parsed = parseFile({
      path: 'selected-free-to.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const first = new Network();
const second = new Network();
to(first, second)[A] += input + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
      destinations: [{}, {}],
    });
  });

  test('creates exact Selector producers from ordinary configuration records', () => {
    const parsed = parseFile({
      path: 'selector-overload.factorio.ts',
      text: `const red = new Network();
const green = new Network();
const producer: SelectorCombinator = Selector({
  input: pair(red, green),
  operation: 'select',
  index: 1,
});
const output = new Network();
output += producer;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([
      {
        kind: 'selector',
        operation: 'select',
        selectMax: true,
        index: 1,
        input: { refKind: 'pair', networks: expect.any(Array) },
        destinations: [{}],
      },
    ]);
  });

  test('keeps exact Selector count defaults, placement, and dynamic configuration boundaries', () => {
    const parsed = parseFile({
      path: 'selector-count-overload.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
function build(configuration: unknown): SelectorCombinator {
  return Selector(configuration).at(3, 4);
}
const configuration = { input, operation: 'count', output: A };
const producer = build(configuration);
const output = new Network();
producer.to(output);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([
      {
        kind: 'selector',
        operation: 'count',
        output: { type: 'virtual', name: 'signal-A' },
        destinations: [{}],
        placement: { x: 3, y: 4 },
      },
    ]);
  });

  test('covers exact Selector defaults, explicit controls, pair input, fan-out, placement, and to', () => {
    const parsed = parseFile({
      path: 'selector-acceptance-matrix.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const index = Signal('virtual', 'signal-index');
const red = new Network();
const green = new Network();
const defaults: SelectorCombinator = Selector({ input: red, operation: 'select' });
const explicit: SelectorCombinator = Selector({
  input: pair(red, green),
  operation: 'select',
  selectMax: false,
  index,
});
const counted: SelectorCombinator = Selector({ input: red, operation: 'count', output: A });
const first = new Network();
const second = new Network();
defaults.to(first);
explicit.at(1, 2).to(first, second);
counted.to(first);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toHaveLength(3);
    expect(plan.producers[0]).toMatchObject({
      kind: 'selector',
      operation: 'select',
      selectMax: true,
      index: 0,
      input: { refKind: 'single' },
      destinations: [{}],
    });
    expect(plan.producers[1]).toMatchObject({
      kind: 'selector',
      operation: 'select',
      selectMax: false,
      index: { type: 'virtual', name: 'signal-index' },
      input: { refKind: 'pair', networks: expect.any(Array) },
      destinations: [{}, {}],
      placement: { x: 1, y: 2 },
    });
    expect(plan.producers[2]).toMatchObject({
      kind: 'selector',
      operation: 'count',
      output: { type: 'virtual', name: 'signal-A' },
      destinations: [{}],
    });
  });

  test('keeps exact Selector concrete return kind through functions, loops, aliases, and unused warnings', () => {
    const parsed = parseFile({
      path: 'selector-function-loop-acceptance.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function build(configuration: unknown): SelectorCombinator {
  return Selector(configuration).at(5, 6);
}
const input = new Network();
const output = new Network();
const configuration = { input, operation: 'select', index: 0 };
const producers: SelectorCombinator[] = [];
for (const marker of [0, 1]) {
  producers.push(build(configuration));
}
for (const producer of producers) producer.to(output);
Selector({ input, operation: 'count', output: A });`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(3);
    expect(plan.producers.slice(0, 2)).toMatchObject([
      { kind: 'selector', operation: 'select', destinations: [{}], placement: { x: 5, y: 6 } },
      { kind: 'selector', operation: 'select', destinations: [{}], placement: { x: 5, y: 6 } },
    ]);
    expect(plan.producers[2]).toMatchObject({
      kind: 'selector',
      operation: 'count',
      destinations: [{ network: '$combinator:3:primary' }],
    });
    expect(plan.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
  });

  test('stores an explicitly typed DeciderCombinator without losing its handle', () => {
    const parsed = parseFile({
      path: 'stored-decider.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
let comb: DeciderCombinator = when(input > 0).then(input);
const output = new Network();
output[A] += comb;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(1);
    expect(plan.producers[0]).toMatchObject({
      kind: 'decider',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
      destinations: [{}],
    });
    expect(plan.networkAliases).toContainEqual(expect.objectContaining({ name: 'comb' }));
  });

  test('preserves producer methods through a DeciderCombinator function return', () => {
    const parsed = parseFile({
      path: 'returned-decider.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Gate(input: Readonly<Network>): DeciderCombinator {
  return when(input > 0).then(input);
}
const input = new Network();
const output = new Network();
output[A] += Gate(input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers[0]).toMatchObject({
      kind: 'decider',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
      destinations: [{}],
    });
  });

  test('rejects an explicitly narrowed Network at the combinator return boundary', () => {
    const returned = 'return tmp;';
    const parsed = parseFile({
      path: 'network-narrowed-combinator-return.factorio.ts',
      text: `function test(input: Readonly<Network>): ArithmeticCombinator {
  let tmp: Network = input + 0;
  ${returned}
}
const input = new Network();
const output = test(input);`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the combinator return contract to reject a Network.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(returned);
    }
  });

  test('checks the concrete combinator kind at annotated declarations', () => {
    const declaration = 'let comb: ArithmeticCombinator = when(input > 0).then(input);';
    const parsed = parseFile({
      path: 'wrong-producer-kind.factorio.ts',
      text: `const input = new Network();
${declaration}`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the concrete producer kind check to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(
        declaration.slice(4, -1),
      );
    }
  });

  test('preserves producers assigned into dynamic array and object slots', () => {
    const parsed = parseFile({
      path: 'container-producer.factorio.ts',
      text: `function fromArray(input: Readonly<Network>): ArithmeticCombinator {
  let tmp = [];
  tmp[1] = input + 0;
  return tmp[1];
}
function fromObject(input: Readonly<Network>): ArithmeticCombinator {
  let tmp = {};
  tmp.value = input + 1;
  return tmp.value;
}
const input = new Network();
const first: Network = fromArray(input);
const second: Network = fromObject(input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
      { kind: 'arithmetic', destinations: [{}] },
    ]);
  });

  test('warns after execution when a producer remains unused in a dynamic container', () => {
    const expression = 'input + 0';
    const parsed = parseFile({
      path: 'unused-container-producer.factorio.ts',
      text: `const input = new Network();
const tmp = [];
tmp[1] = ${expression};`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const warning = plan.diagnostics?.find(({ code }) => code === 'CL2001');

    expect(plan.producers).toHaveLength(1);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      destinations: [{ network: '$combinator:1:primary' }],
    });
    expect(warning).toMatchObject({
      severity: 'warning',
      span: expect.any(Object),
      ruleId: 'producer.unused-output',
      category: 'correctness',
    });
    expect(warning).not.toHaveProperty('instancePath');
    expect(parsed.text.slice(warning!.span!.start, warning!.span!.end)).toBe(expression);
  });

  test('does not finalize an ignored Producer alias before a later attachment', () => {
    const parsed = parseFile({
      path: 'ignored-producer-alias.factorio.ts',
      text: `function same(value: ArithmeticCombinator): ArithmeticCombinator {
  return value;
}
const input = new Network();
const producer: ArithmeticCombinator = input + 1;
same(producer);
const output = new Network();
producer.to(output);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([{ kind: 'arithmetic', destinations: [{}] }]);
  });

  test('keeps one physical Combinator identity across aliases and two output lanes', () => {
    const parsed = parseFile({
      path: 'producer-identity.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const producer: ArithmeticCombinator = input + 0;
const configured: ArithmeticCombinator = producer.at(1, 2);
const first = new Network();
const second = new Network();
first += producer;
second += configured;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(1);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      destinations: [{}, {}],
      placement: { x: 1, y: 2 },
    });
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('preserves Producer identity and concrete kind through function parameters', () => {
    const parsed = parseFile({
      path: 'producer-parameter.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Configure(value: ArithmeticCombinator): ArithmeticCombinator {
  return value.at(1, 2);
}
const input = new Network();
const producer: ArithmeticCombinator = input + 0;
const configured: ArithmeticCombinator = Configure(producer);
const output = new Network();
output += configured;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        destinations: [{}],
      },
    ]);
  });

  test('checks a dynamically selected value at the Producer parameter boundary', () => {
    const parameter = 'value: ArithmeticCombinator';
    const parsed = parseFile({
      path: 'dynamic-producer-parameter.factorio.ts',
      text: `function Configure(${parameter}): ArithmeticCombinator {
  return value;
}
const input = new Network();
const values = [when(input > 0).then(input)];
const output = Configure(values[0]);`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the concrete Producer parameter kind check to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('values[0]');
    }
  });

  test('validates Combinator handles in typed array and object destructuring', () => {
    const parsed = parseFile({
      path: 'producer-destructuring.factorio.ts',
      text: `const input = new Network();
const arithmetic: ArithmeticCombinator = input + 0;
const decider: DeciderCombinator = when(input > 0).then(input);
const values = [arithmetic, decider];
let [firstProducer, secondProducer]: [ArithmeticCombinator, DeciderCombinator] = values;
const record = {producer: secondProducer, label: 'gate'};
let {producer, label}: {producer: DeciderCombinator, label: string} = record;
const first = new Network();
const second = new Network();
first += firstProducer;
second += producer;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
      { kind: 'decider', destinations: [{}] },
    ]);
  });

  test('rejects a wrong dynamic Producer kind in typed destructuring', () => {
    const declaration = 'let [producer]: [ArithmeticCombinator] = values;';
    const parsed = parseFile({
      path: 'wrong-producer-destructuring.factorio.ts',
      text: `const input = new Network();
const values = [when(input > 0).then(input)];
${declaration}`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected typed Producer destructuring to validate the concrete kind.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(
        declaration.slice(4, -1),
      );
    }
  });

  test('does not reinterpret one Combinator as several physical handles', () => {
    const declaration =
      'let [first, second]: [ArithmeticCombinator, ArithmeticCombinator] = input + 0;';
    const parsed = parseFile({
      path: 'cloned-producer-destructuring.factorio.ts',
      text: `const input = new Network();
${declaration}`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      'A single Combinator cannot be destructured into Combinator handles',
    );
  });

  test('keeps Signal-shaped ordinary objects in the JavaScript value domain', () => {
    const parsed = parseFile({
      path: 'signal-lookalike.factorio.ts',
      text: `const lookalike = { type: "virtual", name: "signal-A" };
const product = 5 * lookalike;
if (!Number.isNaN(product)) throw new Error("Signal lookalike entered DSL dispatch");`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('does not accept a structural Signal lookalike as a Network selection', () => {
    const parsed = parseFile({
      path: 'forged-signal.factorio.ts',
      text: `const lookalike = { type: "virtual", name: "signal-A" };
const input = new Network();
input[lookalike];`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrow(
      /Network selection requires a Signal or wildcard/,
    );
  });

  test('exposes a frozen Network handle without mutable ownership internals', () => {
    const parsed = parseFile({
      path: 'opaque-network.factorio.ts',
      text: `const input = new Network();
if ("ownership" in input || "borrow" in input || !Object.isFrozen(input)) {
  throw new Error("Network internals are visible");
}
if (Reflect.set(input, "generation", 99) || Reflect.set(input, "ownership", {})) {
  throw new Error("Network handle accepted mutation");
}
const output = input + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([{ kind: 'arithmetic' }]);
    expect(plan.networks.map(({ name }) => name)).toEqual(['input', '$combinator:1:primary']);
  });

  test('cannot revive a moved Network alias by mutating its frozen generation snapshot', () => {
    const expression = 'alias + 0';
    const parsed = parseFile({
      path: 'opaque-moved-network.factorio.ts',
      text: `function Pass(input: Move<Network>): Network { return input; }
let input = new Network();
const alias = input;
input = Pass(input);
Reflect.set(alias, "generation", input.generation);
${expression};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the stale Network alias to remain invalid.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2012', span: expect.any(Object) });
      const failure = error as ElaborationExecutionError;
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expression);
    }
  });

  test.each([
    ['if', 'if (input > 0) {}', 'input > 0'],
    ['conditional expression', 'const value = input > 0 ? 1 : 2;', 'input > 0'],
    ['while', 'while (input > 0) {}', 'input > 0'],
    ['do-while', 'do {} while (input > 0);', 'input > 0'],
    ['for condition', 'for (; input > 0;) {}', 'input > 0'],
  ])(
    'rejects a circuit Condition used by JavaScript %s control flow',
    (_kind, statement, testText) => {
      const parsed = parseFile({
        path: 'circuit-control-flow.factorio.ts',
        text: `const input = new Network();\n${statement}`,
      });

      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected circuit Condition control flow to be rejected.');
      } catch (error) {
        expect(error).toMatchObject({ code: 'RT2024', span: expect.any(Object) });
        const failure = error as ElaborationExecutionError;
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(testText);
      }
    },
  );

  test('preserves JavaScript truthiness for unary not and guarded control-flow tests', () => {
    const parsed = parseFile({
      path: 'ordinary-truthiness.factorio.ts',
      text: `const zero = !0;
const empty = !"";
const nil = !null;
const object = !{};
const array = ![];
const one = !1;
const selected = zero ? 7 : 9;
let iterations = 0;
while (iterations < 2) iterations++;
do iterations++; while (false);
for (let i = 0; i < 2; i++) iterations++;
if (!zero || !empty || !nil || object || array || one || selected !== 7 || iterations !== 5) {
  throw new Error("ordinary JavaScript truthiness changed");
}`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toEqual([]);
  });

  test('validates later writes to direct, array, and object Producer slots', () => {
    const parsed = parseFile({
      path: 'producer-assignments.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
let direct: ArithmeticCombinator;
direct = input + 0;
let slots: DeciderCombinator[] = [];
slots[0] = when(input > 0).then(input);
let record: {constant: ConstantCombinator} = {};
record.constant = CC(1 * A);
{
  let direct = 1;
  direct = 2;
}
const first = new Network();
const second = new Network();
const third = new Network();
first += direct;
second += slots[0];
third += record.constant;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([]);
    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
      { kind: 'decider', destinations: [{}] },
      { kind: 'constant', destinations: [{}] },
    ]);
  });

  test('checks a dynamically selected value at a typed Producer assignment boundary', () => {
    const assigned = 'values[0]';
    const parsed = parseFile({
      path: 'dynamic-producer-assignment.factorio.ts',
      text: `const input = new Network();
const values = [when(input > 0).then(input)];
let slots: ArithmeticCombinator[] = [];
slots[0] = ${assigned};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the typed Producer assignment check to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2022');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(assigned);
    }
  });

  test('binds one concrete output Signal through a single selected .to(...) destination', () => {
    const parsed = parseFile({
      path: 'single-selected-to.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const output = new Network();
(input + 0).to(output[A]);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
      destinations: [{}],
    });
  });

  test('lets a destination override inferred arithmetic output but not an explicit decider signal', () => {
    const inferred = parseFile({
      path: 'inferred-output.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const input = new Network();
const output = new Network();
(input[A] + 1).to(output[B]);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(inferred));
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-B' } },
    });

    const conflictingCall = 'IF(input[A] > 0, input[A]).to(output[B])';
    const conflicting = parseFile({
      path: 'explicit-output-conflict.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const input = new Network();
const output = new Network();
${conflictingCall};`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(conflicting))).toThrowError(
      'Decider output Signal conflicts with its destination binding.',
    );
    try {
      executeElaborationProgram(transformElaborationModule(conflicting));
      expect.fail('Expected an explicit output conflict.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2023');
      expect(failure.related).toHaveLength(1);
      const span = failure.span;
      expect(conflicting.text.slice(span.start, span.end)).toBe(conflictingCall);
    }
  });

  test.each(['EACH', 'Each'])(
    'binds one existing Arithmetic handle to the %s output selection',
    (selection) => {
      const expression = `(input[N] / Each(divisors)).as(${selection})`;
      const parsed = parseFile({
        path: 'arithmetic-as-each.factorio.ts',
        text: `const N = Signal('virtual', 'signal-N');
const input = new Network();
const divisors = new Network();
const output = new Network();
const arithmetic = ${expression};
const alias = arithmetic;
output += alias;`,
      });
      const plan = executeElaborationProgram(transformElaborationModule(parsed));

      expect(plan.producers).toHaveLength(1);
      expect(plan.producers[0]).toMatchObject({
        kind: 'arithmetic',
        left: { kind: 'signal', signal: { name: 'signal-N' } },
        right: { kind: 'each' },
        output: { kind: 'each' },
        destinations: [{}],
      });
    },
  );

  test('allows a compatible explicit concrete output to override inferred Each', () => {
    const parsed = parseFile({
      path: 'arithmetic-each-concrete-override.factorio.ts',
      text: `const N = Signal('virtual', 'signal-N');
const C = Signal('virtual', 'signal-C');
const input = new Network();
const divisors = new Network();
const output = new Network();
output += (input[N] / Each(divisors)).as(C);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(1);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      output: { kind: 'signal', signal: { name: 'signal-C' } },
    });
  });

  test('rejects an incompatible Each binding with its .as source span', () => {
    const expression = '(input[N] + other[B]).as(EACH)';
    const parsed = parseFile({
      path: 'arithmetic-as-each-without-each-input.factorio.ts',
      text: `const N = Signal('virtual', 'signal-N');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const other = new Network();
const arithmetic = ${expression};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected an Arithmetic Each compatibility error.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2027' });
      const failure = error as ElaborationExecutionError;
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expression);
    }
  });

  test('keeps .as(EACH) and a concrete destination binding in the same conflict policy', () => {
    const expression = 'arithmetic.to(output, C)';
    const parsed = parseFile({
      path: 'arithmetic-each-binding-conflict.factorio.ts',
      text: `const N = Signal('virtual', 'signal-N');
const C = Signal('virtual', 'signal-C');
const input = new Network();
const divisors = new Network();
const output = new Network();
const arithmetic = (input[N] / Each(divisors)).as(EACH);
${expression};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected an output selection conflict.');
    } catch (error) {
      expect(error).toMatchObject({ code: 'RT2023' });
      const failure = error as ElaborationExecutionError;
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expression);
      expect(failure.related).toHaveLength(2);
    }
  });

  test.each(['ANY', 'ANYTHING', 'ALL', 'EVERYTHING'])(
    'rejects %s as an Arithmetic .as output selection',
    (selection) => {
      const parsed = parseFile({
        path: 'arithmetic-as-invalid-wildcard.factorio.ts',
        text: `const N = Signal('virtual', 'signal-N');
const input = new Network();
const divisors = new Network();
const arithmetic = (input[N] / Each(divisors)).as(${selection});`,
      });

      expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
        expect.objectContaining({ code: 'RT2027' }),
      );
    },
  );

  test('rejects a forged Each token as an Arithmetic .as output selection', () => {
    const parsed = parseFile({
      path: 'arithmetic-as-forged-each.factorio.ts',
      text: `const N = Signal('virtual', 'signal-N');
const input = new Network();
const divisors = new Network();
const forged = { kind: 'wildcard-token', value: 'each' };
const arithmetic = (input[N] / Each(divisors)).as(forged);`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2027' }),
    );
  });

  test('uses one attachment path for +=, free to, fluent to, and contextual fan-out', () => {
    const parsed = parseFile({
      path: 'attachment-matrix.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const direct = new Network();
direct += input + 0;
const freeFirst = new Network();
const freeSecond = new Network();
to(freeFirst, freeSecond)[A] += input + 1;
const fluentFirst = new Network();
const fluentSecond = new Network();
(input + 2).to(fluentFirst, fluentSecond, A);
let [left, right] = input + 3;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);

    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
      {
        kind: 'arithmetic',
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        destinations: [{}, {}],
      },
      {
        kind: 'arithmetic',
        output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
        destinations: [{}, {}],
      },
      { kind: 'arithmetic', destinations: [{}, {}] },
    ]);
    const colorOf = (alias: string) => {
      const id = execution.network(alias).id;
      return execution.circuit.ir.networks.find((network) => network.id === id)?.color;
    };
    for (const [first, second] of [
      ['freeFirst', 'freeSecond'],
      ['fluentFirst', 'fluentSecond'],
      ['left', 'right'],
    ] as const) {
      expect(colorOf(first)).not.toBe(colorOf(second));
    }
  });

  test('reports common destination cardinality diagnostics before direct-plan lowering', () => {
    const cases = [
      {
        code: 'RT2003',
        expression: '(input + 0).to(...targets)',
        targets: 'const targets = [];',
      },
      {
        code: 'RT2004',
        expression: '(input + 0).to(output, alias)',
        targets: 'const targets = [];\nconst alias = output;',
      },
      {
        code: 'RT2005',
        expression: '(input + 0).to(...targets)',
        targets: 'const targets = [output, new Network(), new Network()];',
      },
    ] as const;

    for (const expected of cases) {
      const parsed = parseFile({
        path: `${expected.code}.factorio.ts`,
        text: `const input = new Network();
const output = new Network();
${expected.targets}
${expected.expression};`,
      });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail(`Expected ${expected.code}.`);
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe(expected.code);
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expected.expression);
        if (expected.code !== 'RT2003') expect(failure.related?.length).toBeGreaterThan(0);
      }
    }
  });

  test('uses RT2023 for output binding conflicts across every attachment spelling', () => {
    const cases = [
      'output[B] += IF(input[A] > 0, input[A])',
      'to(output)[B] += IF(input[A] > 0, input[A])',
      'IF(input[A] > 0, input[A]).to(output, B)',
    ] as const;

    for (const expression of cases) {
      const parsed = parseFile({
        path: 'output-binding-conflict.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
${expression};`,
      });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected an output binding conflict.');
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe('RT2023');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expression);
        expect(failure.related).toHaveLength(1);
      }
    }
  });

  test('rejects constant and multi-output decider rebinding with RT2023', () => {
    const expressions = [
      'to(output)[A] += CC(1 * A)',
      'when(input > 0).then(input, input).to(output, A)',
    ] as const;

    for (const expression of expressions) {
      const parsed = parseFile({
        path: 'unsupported-output-rebinding.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
${expression};`,
      });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected output rebinding to fail.');
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe('RT2023');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(expression);
      }
    }
  });

  test('keeps decider row origins internal to the v2 direct plan', () => {
    const parsed = parseFile({
      path: 'decider-row-origins.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const comb = when(input > 0).then(input, input).else(input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const producer = plan.producers[0]!;

    expect(producer).toMatchObject({
      kind: 'decider',
      outputs: [{ kind: 'each' }, { kind: 'each' }],
      elseOutputs: [{ kind: 'each' }],
    });
    expect(Object.prototype.hasOwnProperty.call(producer, 'outputOrigins')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(producer, 'elseOutputOrigins')).toBe(false);
  });

  test('points a generated wildcard output rebinding at the offending decider row', () => {
    const row = 'Everything(input)';
    const attachment = `IF(input > threshold, input, ${row}).to(output, A)`;
    const parsed = parseFile({
      path: 'decider-row-origin-diagnostic.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
for (const threshold of [1, 2]) {
  ${attachment};
}`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected wildcard output rebinding to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2023');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(row);
      expect(failure.related).toHaveLength(1);
      expect(failure.related).toContainEqual(
        expect.objectContaining({ message: 'Physical combinator was created here.' }),
      );
    }
  });

  test('rejects selected .to(...) destinations and preserves the call span', () => {
    const call = '(input + 0).to(output[A], tmp[Signal("virtual", "signal-A")])';
    const parsed = parseFile({
      path: 'selected-to.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const output = new Network();
const tmp = new Network();
${call};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected selected destinations to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      expect((error as ElaborationExecutionError).message).toContain(
        'Network[SIGNAL] only for one destination',
      );
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(call);
    }
  });

  test('binds a helper fan-out output Signal through to(...)[SIGNAL]', () => {
    const parsed = parseFile({
      path: 'helper-signal-to.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const first = new Network();
const second = new Network();
to(first, second)[A] += input + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      output: { kind: 'signal', signal: { type: 'virtual', name: 'signal-A' } },
      destinations: [{}, {}],
    });
  });

  test('executes a structural MemoCell function with boolean conditions and feedback', () => {
    const parsed = parseFile({
      path: 'memo.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
function MemoCell(input: Readonly<Network>): Network {
  let out = new Network();
  let mem = new Network();
  to(out, mem) += input + 0;
  to(out, mem) += when(input == 0 && mem != 0).then(mem).else(input);
  return out;
}
let input: Network = CC(42 * A);
let output = MemoCell(input);
output.take(MemoCell(input * 2));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);

    expect(plan.producers).toHaveLength(6);
    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(3);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(2);
    expect(
      plan.producers
        .filter((producer) => producer.kind === 'decider')
        .every((producer) => producer.elseOutputs?.length === 1),
    ).toBe(true);
    expect(plan.networkTransfers?.length).toBeGreaterThanOrEqual(1);
    expect(execution.circuit.graph.attachments.length).toBeGreaterThan(5);
    expect(plan.producers[1]?.instancePath).toEqual(['function MemoCell']);
  });

  test('executes composed functions, selections, colors, CC, and multi-destination attachment', () => {
    const parsed = parseFile({
      path: 'composed.factorio.ts',
      text: `const SIGNAL_A = Signal("virtual", "signal-A");
function Scale(input: Readonly<Network>): Network {
  const factor = 2 + 3;
  const scaled = input * factor;
  return scaled + 1;
}
function Bias(input: Readonly<Network>): Network {
  const bias = 10 / 2;
  return input + bias;
}
function Gate(input: Readonly<Network>, threshold: Readonly<Network>): DeciderCombinator {
  return IF(input[SIGNAL_A] > threshold[SIGNAL_A], input[SIGNAL_A]);
}
const input = new Network<R>();
const middle: Network = Scale(input);
const biased: Network = Bias(middle);
const threshold = new Network();
threshold += CC(40 * SIGNAL_A);
const output = new Network();
const mirror = new Network();
Gate(biased, threshold).to(output, mirror);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const execution = elaborateDirectPlan(plan);
    const colors = new Map(execution.circuit.ir.networks.map(({ name, color }) => [name, color]));

    expect(plan.producers).toHaveLength(5);
    expect(plan.producers[0]?.instancePath).toEqual(['function Scale']);
    expect(plan.producers[2]?.instancePath).toEqual(['function Bias']);
    expect(plan.producers[4]?.instancePath).toEqual(['function Gate']);
    expect(colors.get('input')).toBe('red');
    expect(colors.get('output')).not.toBe(colors.get('mirror'));
    expect(generateBlueprintJson(execution.circuit.ir).blueprint.entities).toHaveLength(5);
  });

  test('accepts an inline Signal factory inside a contextual CC entry', () => {
    const parsed = parseFile({
      path: 'inline-signal.factorio.ts',
      text: `let input: Network = CC(5 * Signal("virtual", "signal-A"));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks.map(({ name }) => name)).toEqual(['$combinator:1:primary']);
    expect(plan.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 5 }],
      },
    ]);
  });

  test('normalizes ordered CC tuples, arrays, maps, and computed-key objects', () => {
    const parsed = parseFile({
      path: 'constant-source-containers.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const SAME_A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const rows = [[A, 2], [[SAME_A, 3]]];
const mapped = new Map([[A, 4], [SAME_A, 5]]);
const dictionary = { [B]: 6, "iron-plate": 7 };
const output = CC(1 * A, rows, mapped, dictionary);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [
          { signal: { type: 'virtual', name: 'signal-A' }, value: 1 },
          { signal: { type: 'virtual', name: 'signal-A' }, value: 2 },
          { signal: { type: 'virtual', name: 'signal-A' }, value: 3 },
          { signal: { type: 'virtual', name: 'signal-A' }, value: 4 },
          { signal: { type: 'virtual', name: 'signal-A' }, value: 5 },
          { signal: { type: 'virtual', name: 'signal-B' }, value: 6 },
          { signal: { type: 'item', name: 'iron-plate' }, value: 7 },
        ],
      },
    ]);
  });

  test('attributes an invalid CC container row to the complete call', () => {
    const call = 'CC([A, 1.5])';
    const parsed = parseFile({
      path: 'invalid-constant-source-container.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const output = ${call};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the invalid tuple count to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.message).toContain('args[0].value');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(call);
    }
  });

  test('creates a nominal Section without topology or an unused-producer warning', () => {
    const parsed = parseFile({
      path: 'standalone-section.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const section = Section({ active: false, group: "backup" }, [A, 1], new Map([[A, 2]]));`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks).toEqual([]);
    expect(plan.producers).toEqual([]);
    expect(plan.diagnostics).toEqual([]);
  });

  test('rejects unknown Section options at the option property span', () => {
    const parsed = parseFile({
      path: 'unknown-section-option.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const section = Section({ typo: true }, 1 * A);`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected unknown Section options to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.message).toContain('active and group');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('typo: true');
    }
  });

  test('scales Section without creating an arithmetic producer', () => {
    const parsed = parseFile({
      path: 'scaled-section.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const section = 0.5 * Section(1 * A);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks).toEqual([]);
    expect(plan.producers).toEqual([]);
    expect(plan.diagnostics).toEqual([]);
  });

  test.each([
    {
      name: 'reverse scaling',
      expression: 'const bad = Section(1 * A) * 2;',
      message: 'finite number * Section',
    },
    {
      name: 'non-finite scaling',
      expression: 'const bad = Infinity * Section(1 * A);',
      message: 'finite numbers',
    },
    {
      name: 'comparison',
      expression: 'const bad = Section(1 * A) === Section(1 * A);',
      message: 'cannot be compared',
    },
    {
      name: 'repeated scaling',
      expression: 'const once = 0.5 * Section(1 * A);\nconst bad = 2 * once;',
      message: 'more than once',
    },
  ])('rejects Section $name at its source expression', ({ expression, message }) => {
    const parsed = parseFile({
      path: `invalid-section-${message}.factorio.ts`,
      text: `const A = Signal("virtual", "signal-A");\n${expression}`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected Section operation to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.message).toContain(message);
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toContain(
        expression.split('\n').at(-1)!.replace('const bad = ', '').replace(/;$/, ''),
      );
    }
  });

  test('rejects mixed and forged CC sections at the offending argument and rolls back', () => {
    const parsed = parseFile({
      path: 'invalid-constant-sections.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const section = Section(1 * A);
const forged = { kind: "section" };
let caught = 0;
try { CC(section, 2 * A); } catch (error) {
  caught += 1;
  if (!String(error).includes("nominal Section")) throw error;
}
try { CC(forged); } catch (error) {
  caught += 1;
  if (!String(error).includes("nominal Section")) throw error;
}
if (caught !== 2) throw new Error("Section failure was not transactional");
let output: Network = new Network();
output += CC(3 * A);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([
      {
        kind: 'constant',
        outputs: [{ value: 3 }],
        destinations: [{ network: '$combinator:1:primary' }],
      },
    ]);
    expect(plan.producers).toHaveLength(1);
    expect(plan.networkTransfers).toContainEqual(
      expect.objectContaining({ destination: 'output', source: '$combinator:1:primary' }),
    );
    expect(plan.diagnostics).toEqual([]);
  });

  test('requires a trusted base Constant profile for exact Section CC form', () => {
    const parsed = parseFile({
      path: 'section-constant-without-profile.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const section = Section(1 * A);
CC(section);`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({
        code: 'RT2027',
        message: expect.stringContaining('requires a trusted base'),
      }),
    );
  });

  test('retains empty constant combinators from literal and generated calls', () => {
    const parsed = parseFile({
      path: 'empty-constant.factorio.ts',
      text: `const outputs = [];
const first = CC();
const second = CC(...outputs);
const third = new Network();
CC().at(1, 2).to(third);
CC();`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toHaveLength(4);
    expect(
      plan.producers.every(
        (producer) =>
          producer.kind === 'constant' &&
          producer.configuration === undefined &&
          producer.outputs.length === 0,
      ),
    ).toBe(true);
    expect(plan.diagnostics).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
      ),
    );
    const execution = elaborateDirectPlan(plan);
    const tick = execution.circuit.createSimulation().step();
    expect(tick.read(execution.network('first').id).get(signal('virtual', 'signal-A'))).toBe(0);
    expect(generateBlueprintJson(execution.circuit.ir).blueprint.entities).toHaveLength(4);
  });

  test('attributes an invalid chained else output to the complete when expression', () => {
    const call = 'when(input > 0).then(input).else(5)';
    const parsed = parseFile({
      path: 'invalid-else-output.factorio.ts',
      text: `const input = new Network();
const invalid: Network = ${call};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected an invalid else output to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('EX1001');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(call);
      expect(failure.message).toContain('Unsupported decider output specification');
    }
  });

  test('uses the default item type for Signal(name) and omits it from blueprint JSON', () => {
    const parsed = parseFile({
      path: 'name-only-signal.factorio.ts',
      text: `const CHEST = Signal("chest");
const input = CC(5 * CHEST);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers[0]).toMatchObject({
      kind: 'constant',
      outputs: [{ signal: { type: 'item', name: 'chest' }, value: 5 }],
    });

    const entity = generateBlueprintJson(elaborateDirectPlan(plan).circuit.ir).blueprint
      .entities[0];
    expect(JSON.stringify(entity)).not.toContain('"type":"item"');
  });

  test('validates dynamic Signal arguments at execution time', () => {
    const call = 'Signal(values[0], values[1])';
    const parsed = parseFile({
      path: 'dynamic-signal.factorio.ts',
      text: `const values = [5, "signal-A"];
const A = ${call};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected dynamic non-string Signal arguments to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      expect((error as ElaborationExecutionError).message).toContain(
        'Signal(...) arguments must evaluate to strings',
      );
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(call);
    }
  });

  test('preserves an optional Signal quality through executed elaboration', () => {
    const parsed = parseFile({
      path: 'quality-signal.factorio.ts',
      text: `const A = Signal("virtual", "signal-A", "legendary");
const input = CC(5 * A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers[0]).toMatchObject({
      kind: 'constant',
      outputs: [
        {
          signal: { type: 'virtual', name: 'signal-A', quality: 'legendary' },
          value: 5,
        },
      ],
    });
  });

  test('gives only source Signal handles canonical computed-property coercion', () => {
    const parsed = parseFile({
      path: 'signal-property-key.factorio.ts',
      text: `const A = Signal("virtual", "signal/A%", "legendary");
const key = String(A);
const descriptor = Object.getOwnPropertyDescriptor(A, Symbol.toPrimitive);
const values = {[A]: 5};
const restored = JSON.parse(JSON.stringify(values));
if (key !== "virtual/signal%2FA%25/legendary" ||
    restored[key] !== 5 || descriptor?.enumerable !== false ||
    typeof descriptor?.value !== "function" || !Object.isFrozen(A) ||
    Object.keys(A).join(",") !== "type,name,quality") {
  throw new Error("Signal property-key coercion was not preserved");
}
let numericRejected = false;
try { Number(A); } catch { numericRejected = true; }
if (!numericRejected) throw new Error("Signal numeric coercion must fail");
let defaultRejected = false;
try { descriptor.value("default"); } catch { defaultRejected = true; }
if (!defaultRejected) throw new Error("Signal default coercion must fail");
const output = CC(1 * A);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers[0]).toMatchObject({
      kind: 'constant',
      outputs: [
        {
          signal: { type: 'virtual', name: 'signal/A%', quality: 'legendary' },
          value: 1,
        },
      ],
    });
  });

  test('keeps untyped combinator declarations as physical handles', () => {
    const parsed = parseFile({
      path: 'inferred-producers.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
const tmp = IF(input < 10, 1 * A);
const output = tmp * 2 + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks.map(({ name }) => name)).toEqual([
      '$combinator:1:primary',
      '$combinator:2:primary',
      '$combinator:3:primary',
      '$combinator:4:primary',
    ]);
    expect(plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(1);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(1);
    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(2);
  });

  test('reuses one Combinator output network without cloning its hardware', () => {
    const parsed = parseFile({
      path: 'producer-reuse.factorio.ts',
      text: `const input = new Network();
const dx = input - 1;
const squared = dx * dx;
const biased = dx + 10;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const dx = plan.producers[0]!.destinations[0]!.network;

    expect(plan.producers).toHaveLength(3);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      destinations: [{ network: dx }],
    });
    expect(plan.producers[1]).toMatchObject({
      kind: 'arithmetic',
      left: { kind: 'each', network: dx },
      right: { kind: 'each', network: dx },
    });
    expect(plan.producers[2]).toMatchObject({
      kind: 'arithmetic',
      left: { kind: 'each', network: dx },
    });
  });

  test('selects an owned local Network returned without a receiving annotation', () => {
    const parsed = parseFile({
      path: 'runtime-selection.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
function MakeInput() {
  const input: Network = CC(5 * A);
  return input;
}
const inferred = MakeInput();
const output = IF(inferred[A] > 0, inferred[A]);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    const input = plan.producers[0]!.destinations[0]!.network;
    const output = plan.producers[1]!.destinations[0]!.network;
    expect(plan.networks.map(({ name }) => name)).toEqual([input, output]);
    expect(plan.producers).toMatchObject([
      { kind: 'constant', destinations: [{ network: input }] },
      {
        kind: 'decider',
        condition: { kind: 'compare-signal', network: input },
        output: { kind: 'signal', network: input },
        destinations: [{ network: output }],
      },
    ]);
  });

  test('resolves name-only Network selections as item signals', () => {
    const parsed = parseFile({
      path: 'name-only-selection.factorio.ts',
      text: `const input = new Network();
const output = input["iron-plate"] + 1;`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      left: {
        kind: 'signal',
        network: 'input',
        signal: { type: 'item', name: 'iron-plate' },
      },
      output: { kind: 'signal', signal: { type: 'item', name: 'iron-plate' } },
    });

    const entity = generateBlueprintJson(elaborateDirectPlan(plan).circuit.ir).blueprint
      .entities[0];
    expect(entity).toMatchObject({
      control_behavior: {
        arithmetic_conditions: {
          first_signal: { name: 'iron-plate' },
          output_signal: { name: 'iron-plate' },
        },
      },
    });
    expect(JSON.stringify(entity)).not.toContain('"type":"item"');
  });

  test('keeps concrete selection state opaque while exposing safe signal and Network members', () => {
    const parsed = parseFile({
      path: 'opaque-concrete-selection.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const selected = input[A];
const destination = new Network();
destination += selected["network"] + 0;
const output = CC(1 * selected.signal);
const directSignal = selected.signal;
const computedSignal = selected["signal"];
const optionalSignal = selected?.signal;
const directNetwork = selected.network;
const computedNetwork = selected["network"];
const optionalNetwork = selected?.network;
const { signal: destructuredSignal, network: destructuredNetwork } = selected;
if (selected.leaked !== undefined || Object.keys(selected).join(",") !== "kind,signal,network" ||
    !Object.getOwnPropertyNames(selected).includes("network") ||
    Object.getOwnPropertyDescriptor(selected, "network") === undefined ||
    !Object.hasOwn({ ...selected }, "network") ||
    !Object.is(directSignal, computedSignal) || !Object.is(directSignal, optionalSignal) ||
    !Object.is(directNetwork, computedNetwork) || !Object.is(directNetwork, optionalNetwork) ||
    !Object.is(destructuredSignal, directSignal) || !Object.is(destructuredNetwork, directNetwork) ||
    directNetwork.capability !== "readonly") {
  throw new Error("concrete selection public projection changed");
}
`,
    });

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const expectedSignal = signal('virtual', 'signal-A');
    expect(plan.networks.slice(0, 2).map(({ name }) => name)).toEqual(['input', 'destination']);
    expect(plan.networks).toHaveLength(4);
    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        left: { kind: 'each', network: 'input' },
      },
      {
        kind: 'constant',
        outputs: [{ signal: expectedSignal, value: 1 }],
      },
    ]);
  });

  test('allows flat concrete selection destructuring while preserving safe projections', () => {
    const parsed = parseFile({
      path: 'opaque-selection-destructure.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const selected = input[A];
const { signal, network } = selected;
const destination = new Network();
destination += network + 0;
const output = CC(1 * signal);`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).producers).toHaveLength(2);
  });

  test('keeps array, pair, and wildcard selection destructuring restricted', () => {
    const parsed = parseFile({
      path: 'opaque-selection-destructure-restrictions.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const red = new Network<R>();
const green = new Network<G>();
const pairSelected = pair(red, green)[A];
const { signal } = pairSelected;`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      'A pair or wildcard Network selection cannot be destructured',
    );

    const arrayParsed = parseFile({
      path: 'opaque-selection-array-destructure.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const selected = input[A];
const [value] = selected;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(arrayParsed))).toThrowError(
      'A Network selection cannot be destructured',
    );
  });

  test('keeps the Network member of a concrete selection readonly', () => {
    const parsed = parseFile({
      path: 'opaque-selection-write.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const selected = input[A];
selected.network.take(input);`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      /Cannot consume Readonly<Network>/,
    );
  });

  test('reads and simulates both pair wire colors in arithmetic and wildcard deciders', () => {
    const parsed = parseFile({
      path: 'pair-input.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const B = Signal("virtual", "signal-B");
const red: Network<R> = CC(2 * A, 1 * B);
const green: Network<G> = CC(3 * A, 4 * B);
const sum: Network = pair(red, green)[A] + 0;
const copied: Network = IF(Anything(pair(red, green)) > 0, Everything(pair(red, green)));`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const red = plan.producers[0]!.destinations[0]!.network;
    const green = plan.producers[1]!.destinations[0]!.network;

    expect(plan.networkPairs).toHaveLength(3);
    expect(plan.producers[2]).toMatchObject({
      kind: 'arithmetic',
      left: { kind: 'signal', refKind: 'pair', networks: [red, green] },
    });
    expect(
      plan.producers[2]?.kind === 'arithmetic' ? plan.producers[2].left : undefined,
    ).not.toHaveProperty('network');
    expect(plan.producers[3]).toMatchObject({
      kind: 'decider',
      condition: {
        kind: 'compare-wildcard',
        wildcard: 'anything',
        networks: [red, green],
      },
      output: { kind: 'wildcard', wildcard: 'everything', networks: [red, green] },
    });

    const execution = elaborateDirectPlan(plan);
    const A = signal('virtual', 'signal-A');
    const B = signal('virtual', 'signal-B');
    const simulation = execution.circuit.createSimulation();
    simulation.step();
    const snapshot = simulation.step();
    expect(snapshot.read(execution.network('sum').id).get(A)).toBe(5);
    expect(snapshot.read(execution.network('copied').id)).toEqual(
      new SparseBus([
        [A, 5],
        [B, 5],
      ]),
    );

    const blueprint = generateBlueprintJson(execution.circuit.ir).blueprint;
    expect(blueprint.wires).toEqual(
      expect.arrayContaining([
        [1, 1, 3, 1],
        [2, 2, 3, 2],
      ]),
    );
  });

  test('enforces standalone pair colors and rejects dynamic destination/ownership misuse', () => {
    const conflicting = parseFile({
      path: 'pair-color.factorio.ts',
      text: `const first = new Network<R>();
const second = new Network<R>();
const inputs = pair(first, second);`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(conflicting));
      expect.fail('Expected the pair color conflict during source execution.');
    } catch (error) {
      const conflict = error as ElaborationExecutionError;
      expect(conflict).toMatchObject({ code: 'RT2010', span: expect.any(Object) });
      expect(conflicting.text.slice(conflict.span.start, conflict.span.end)).toBe(
        'pair(first, second)',
      );
    }

    const destination = parseFile({
      path: 'pair-destination.factorio.ts',
      text: `const a = new Network();
const b = new Network();
const inputs = pair(a, b);
inputs += a + 0;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(destination))).toThrowError(
      expect.objectContaining({ code: 'RT2020' }),
    );

    const escaped = parseFile({
      path: 'pair-return.factorio.ts',
      text: `function Leak(a: Readonly<Network>, b: Readonly<Network>) {
  const inputs = pair(a, b);
  return inputs;
}
const a = new Network();
const b = new Network();
const escaped = Leak(a, b);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(escaped))).toThrowError(
      expect.objectContaining({ code: 'RT2020' }),
    );

    const repeated = parseFile({
      path: 'pair-repeated.factorio.ts',
      text: `const input = new Network();
const invalid = pair(input, input);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(repeated))).toThrowError(
      expect.objectContaining({ code: 'RT2020' }),
    );

    const stale = parseFile({
      path: 'pair-stale.factorio.ts',
      text: `function Pass(input: Move<Network>): Network { return input; }
const first = new Network();
const second = new Network();
const inputs = pair(first, second);
const moved = Pass(first);
const output: Network = inputs + 0;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(stale))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );

    const collapsed = parseFile({
      path: 'pair-collapsed-by-take.factorio.ts',
      text: `const first = new Network();
const second = new Network();
const inputs = pair(first, second);
first.take(second);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(collapsed))).toThrowError(
      expect.objectContaining({ code: 'RT2020', span: expect.any(Object) }),
    );
  });

  test('reports the first conflicting pair online and preserves it after a user catch', () => {
    const secondPair = 'pair(b, c)';
    const parsed = parseFile({
      path: 'online-color-conflict.factorio.ts',
      text: `const a = new Network<R>();
const b = new Network();
const c = new Network<G>();
pair(a, b);
try { ${secondPair}; } catch (error) {
  if (error.code !== 'RT2010') throw error;
}
const ordinary = { to() { return 4; } }.to() + 1;
if (ordinary !== 5) throw new Error('ordinary code did not continue');
CC();`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the first color conflict to poison finalization.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2010');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(secondPair);
    }
  });

  test('stops at an uncaught online conflict and rejects finalization after a caught one', () => {
    const conflict = 'pair(b, c)';
    const prefix = `const a = new Network<R>();
const b = new Network();
const c = new Network<G>();
pair(a, b);`;
    for (const [path, text] of [
      [
        'uncaught-online-color.factorio.ts',
        `${prefix}\n${conflict};\nthrow new Error('sentinel');`,
      ],
      [
        'caught-online-color-finalize.factorio.ts',
        `${prefix}\ntry { ${conflict}; } catch {}\nconst ordinary = 2 + 3;`,
      ],
    ] as const) {
      const parsed = parseFile({ path, text });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected the first online color conflict.');
      } catch (error) {
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe('RT2010');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(conflict);
      }
    }
  });

  test('applies an inferred color constraint when a parameter requires a fixed color', () => {
    const call = 'NeedsRed(inferredGreen)';
    const parsed = parseFile({
      path: 'online-parameter-color.factorio.ts',
      text: `function NeedsRed(input: Readonly<Network<R>>) { return 1; }
const red = new Network<R>();
const inferredGreen = new Network();
pair(red, inferredGreen);
${call};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the parameter color requirement to conflict online.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2010');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe('inferredGreen');
    }
  });

  test('checks producer input and output connector colors at their source operations', () => {
    const inputExpression = 'red + otherRed';
    const input = parseFile({
      path: 'online-input-color.factorio.ts',
      text: `const red = new Network<R>();
const otherRed = new Network<R>();
const output = ${inputExpression};`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(input));
      expect.fail('Expected the input connector conflict during producer creation.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2010');
      expect(input.text.slice(failure.span.start, failure.span.end)).toBe(inputExpression);
    }

    const attachmentExpression = '(input + 0).to(first, second)';
    const output = parseFile({
      path: 'online-output-color.factorio.ts',
      text: `const input = new Network();
const first = new Network<G>();
const second = new Network<G>();
${attachmentExpression};`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(output));
      expect.fail('Expected the output connector conflict during attachment.');
    } catch (error) {
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2010');
      expect(output.text.slice(failure.span.start, failure.span.end)).toBe(attachmentExpression);
    }
  });

  test('keeps color identity through return rebinding, aliases, and take', () => {
    const parsed = parseFile({
      path: 'stable-online-color-identity.factorio.ts',
      text: `function Make(input: Readonly<Network>): Network<R> { return input + 0; }
const source = new Network();
const rebound = Make(source);
const alias = rebound;
const joined = new Network();
rebound.take(joined);
const green = new Network<G>();
pair(alias, green);
const output: Network = alias + 0;`,
    });

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.networkTransfers).toContainEqual(
      expect.objectContaining({ destination: '$combinator:1:primary', source: 'joined' }),
    );
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('feeds eager loop-local combinator outputs into later arithmetic producers', () => {
    const parsed = parseFile({
      path: 'local-loop.factorio.ts',
      text: `const SIGNAL_A = Signal("virtual", "signal-A");
let input: Network = CC(5 * SIGNAL_A);
let output = new Network();
for (let i = 0; i < 10; i++) {
  let tmp: Network = IF(input < i, 1 * SIGNAL_A);
  output += tmp * 2 + 1;
}`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(1);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(10);
    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(20);
    expect(
      plan.producers
        .filter(({ kind }) => kind === 'decider')
        .map(({ instancePath }) => instancePath.at(-1)),
    ).toEqual(Array.from({ length: 10 }, (_, index) => `for i=${index}`));
    expect(plan.networks.map(({ name }) => name).filter((name) => name === 'output')).toEqual([
      'output',
    ]);

    const execution = elaborateDirectPlan(plan);
    const output = execution.network('output');
    const A = signal('virtual', 'signal-A');
    const simulation = execution.circuit.createSimulation();
    expect(simulation.step().read(output.id).get(A)).toBe(0);
    expect(simulation.step().read(output.id).get(A)).toBe(0);
    expect(simulation.step().read(output.id).get(A)).toBe(0);
    expect(simulation.step().read(output.id).get(A)).toBe(12);
    expect(generateBlueprintJson(execution.circuit.ir).blueprint.entities).toHaveLength(31);
  });

  test('attaches producers through runtime Network values in properties and array elements', () => {
    const parsed = parseFile({
      path: 'compound-targets.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = CC(5 * A);
const holder = { output: new Network() };
const outputs = [new Network()];
holder.output += input + 1;
outputs[0] += input + 2;
let count = 1;
count += 2;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(2);
    expect(plan.producers.slice(1).map(({ destinations }) => destinations?.[0])).toMatchObject([
      {},
      {},
    ]);
    expect(plan.diagnostics).toEqual([]);
  });

  test('reads Network[] elements in compile-time loops', () => {
    const parsed = parseFile({
      path: 'network-array-loop.factorio.ts',
      text: `const output = new Network();
const arr: Network[] = [new Network(), new Network(), new Network(), new Network(), new Network()];
for (let i = 0; i < 5; i++) {
  output += arr[i] * 2;
}`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toHaveLength(5);
    expect(plan.producers).toMatchObject(
      Array.from({ length: 5 }, (_, index) => ({
        kind: 'arithmetic',
        left: { kind: 'each', network: `$network:${index + 1}` },
        operation: 'multiply',
        right: { kind: 'constant', value: 2 },
        destinations: [{}],
      })),
    );
  });

  test('rejects a heterogeneous array when execution reaches a non-Network element', () => {
    const assignment = 'output += arr[i] * 2';
    const parsed = parseFile({
      path: 'mixed-array-loop.factorio.ts',
      text: `const output = new Network();
const arr = [new Network(), new Network(), new Network(), 5, new Network()];
for (let i = 0; i < 5; i++) {
  ${assignment};
}`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the numeric array element to be rejected as an attachment.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      expect((error as ElaborationExecutionError).message).toContain(
        'Network += requires a combinator producer',
      );
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(assignment);
    }
  });

  test('rejects Network += constant instead of falling through to JavaScript coercion', () => {
    const assignment = 'output += 5';
    const parsed = parseFile({
      path: 'invalid-network-addition.factorio.ts',
      text: `let output = new Network();
${assignment};`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected Network += constant to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      expect((error as ElaborationExecutionError).message).toContain(
        'Network += requires a combinator producer',
      );
      const span = (error as ElaborationExecutionError).span;
      expect(parsed.text.slice(span.start, span.end)).toBe(assignment);
    }
  });

  test('builds, simulates, and exports hardware created by ordinary JavaScript iteration', () => {
    const parsed = parseFile({ path: 'loop.factorio.ts', text: loopSource });
    const program = transformElaborationModule(parsed);
    const plan = executeElaborationProgram(program);

    expect(plan.networks).toHaveLength(12);
    expect(plan.networks.map(({ name }) => name)).toContain('output');
    expect(plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(1);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(10);
    expect(
      plan.producers
        .filter(({ kind }) => kind === 'decider')
        .map((producer) =>
          producer.kind === 'decider' && producer.condition.kind === 'compare-each'
            ? producer.condition.constant
            : null,
        ),
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const execution = elaborateDirectPlan(plan);
    const output = execution.network('output');
    const A = signal('virtual', 'signal-A');
    const simulation = execution.circuit.createSimulation();
    expect(simulation.step().read(output.id).get(A)).toBe(0);
    expect(simulation.step().read(output.id).get(A)).toBe(4);

    const blueprint = generateBlueprintJson(execution.circuit.ir);
    expect(blueprint.blueprint.entities).toHaveLength(11);
    expect(blueprint.blueprint.entities.map(({ name }) => name)).toEqual([
      'constant-combinator',
      ...Array.from({ length: 10 }, () => 'decider-combinator'),
    ]);
  });

  test('normalizes every executed configuration number at the circuit boundary', () => {
    const parsed = parseFile({
      path: 'circuit-constant-boundary.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input: Network = CC(4294967295 * A);
const arithmetic = new Network();
arithmetic += input + 2147483648;
const decider = new Network();
decider += IF(input > 4294967295, 4294967295 * A);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ value: -1 }] },
      { kind: 'arithmetic', right: { kind: 'constant', value: -2_147_483_648 } },
      {
        kind: 'decider',
        condition: { kind: 'compare-each', constant: -1 },
        output: { kind: 'signal-constant', value: -1 },
      },
    ]);
  });

  test.each(['1.5', 'NaN', 'Infinity', '9007199254740992'])(
    'rejects non-canonical circuit configuration number %s',
    (value) => {
      const expression = `${value} * A`;
      const parsed = parseFile({
        path: 'invalid-circuit-constant.factorio.ts',
        text: `const A = Signal("virtual", "signal-A");
const output: Network = CC(${expression});`,
      });

      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected the invalid circuit configuration number to fail.');
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        expect((error as ElaborationExecutionError).message).toContain('safe integers');
        expect(
          parsed.text.slice(
            (error as ElaborationExecutionError).span.start,
            (error as ElaborationExecutionError).span.end,
          ),
        ).toBe(expression);
      }
    },
  );

  test('executes arrays, objects, branches, and every ordinary JavaScript loop family', () => {
    const parsed = parseFile({
      path: 'control-flow.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input: Network = CC(5 * A);
const output = new Network();
const values = [1, 2, 4];
const config = { enabled: true, limit: 3 };
for (const value of values) {
  if (config.enabled && value <= config.limit) output += IF(input < value, 1 * A);
}
const table = { first: 1, second: 2 };
for (const key in table) output += input + table[key];
let whileIndex = 0;
while (whileIndex < 2) {
  output += input + whileIndex;
  whileIndex++;
}
let doIndex = 0;
do {
  output += input + doIndex;
  doIndex++;
} while (doIndex < 2);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers.filter(({ kind }) => kind === 'constant')).toHaveLength(1);
    expect(plan.producers.filter(({ kind }) => kind === 'decider')).toHaveLength(2);
    expect(plan.producers.filter(({ kind }) => kind === 'arithmetic')).toHaveLength(6);
    expect(
      plan.producers
        .filter(({ kind }) => kind === 'decider')
        .map(({ instancePath }) => instancePath.at(-1)),
    ).toEqual(['for value=1', 'for value=2']);
    expect(
      plan.producers
        .filter(({ kind }) => kind === 'arithmetic')
        .map(({ instancePath }) => instancePath.at(-1)),
    ).toEqual(['for key=first', 'for key=second', 'while #1', 'while #2', 'do #1', 'do #2']);
  });

  test('executes destination.take(source) as one zero-tick Network union', () => {
    const parsed = parseFile({
      path: 'take.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const input: Network = CC(5 * A);
const source: Network = input + 1;
const destination = new Network();
destination.take(source);
const output: Network = destination * 2;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networkTransfers).toEqual([
      expect.objectContaining({
        destination: 'destination',
        source: plan.producers[1]!.destinations[0]!.network,
      }),
    ]);
    const execution = elaborateDirectPlan(plan);
    expect(execution.circuit.graph.networks).toHaveLength(3);
    expect(execution.circuit.ir.networks).toHaveLength(3);
    expect(() => execution.network('source')).toThrowError(RuntimeDiagnosticError);
    const destination = execution.network('destination');
    const sourceProducer = execution.circuit.graph.producers[1]!;
    const outputProducer = execution.circuit.graph.producers[2]!;
    expect(sourceProducer.destinations).toContain(destination.id);
    expect(outputProducer.kind).toBe('arithmetic');
    if (outputProducer.kind === 'arithmetic') {
      expect(outputProducer.config.left).toEqual({
        kind: 'each',
        refKind: 'single',
        network: destination.id,
      });
    }
  });

  test('reports dynamic use-after-move through an array alias with source provenance', () => {
    const parsed = parseFile({
      path: 'take-alias.factorio.ts',
      text: `const destination = new Network();
const source = new Network();
const aliases = [source];
destination.take(source);
const output: Network = aliases[0] + 1;`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      throw new Error('Expected use-after-move failure.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const ownership = error as ElaborationExecutionError;
      expect(ownership.code).toBe('RT2012');
      expect(parsed.text.slice(ownership.span.start, ownership.span.end)).toBe('aliases[0] + 1');
      expect(ownership.related).toHaveLength(2);
      expect(
        parsed.text.slice(ownership.related![0]!.span.start, ownership.related![0]!.span.end),
      ).toBe('destination.take(source)');
    }
  });

  test('reports a repeated move and a fixed-color transfer conflict', () => {
    const repeated = parseFile({
      path: 'double-move.factorio.ts',
      text: `const a = new Network();
const b = new Network();
const c = new Network();
a.take(b);
c.take(b);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(repeated))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );

    const conflicting = parseFile({
      path: 'take-color.factorio.ts',
      text: `const red = new Network<R>();
const green = new Network<G>();
red.take(green);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(conflicting))).toThrowError(
      expect.objectContaining({
        code: 'RT2014',
        span: expect.objectContaining({ start: conflicting.text.indexOf('red.take(green)') }),
        related: expect.any(Array),
      }),
    );
  });

  test('preserves an ordinary JavaScript .take method', () => {
    const parsed = parseFile({
      path: 'ordinary-take.ts',
      text: `const bag = { take(value) { return value + 1; } };
const result = bag.take(2);
if (result !== 3) throw new Error("ordinary take failed");`,
    });

    expect(executeElaborationProgram(transformElaborationModule(parsed)).networks).toEqual([]);
  });

  test('allows Ref attachment and overlapping Readonly parameters', () => {
    const parsed = parseFile({
      path: 'valid-borrows.factorio.ts',
      text: `function Connect(output: Ref<Network>, left: Readonly<Network>, right: Readonly<Network>): void {
  output += left + right;
}
const input = new Network();
const output = new Network();
Connect(output, input, input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        left: { kind: 'each', network: 'input' },
        right: { kind: 'each', network: 'input' },
        destinations: [{}],
      },
    ]);
  });

  test('applies color-qualified borrow requirements to the underlying Network', () => {
    const parsed = parseFile({
      path: 'borrow-colors.factorio.ts',
      text: `function Connect(output: Ref<Network<G>>, input: Readonly<Network<R>>): void {
  output += input + 1;
}
const input = new Network();
const output = new Network();
Connect(output, input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'input', fixedColor: 'red' }),
        expect.objectContaining({ name: 'output', fixedColor: 'green' }),
      ]),
    );

    const conflicting = parseFile({
      path: 'borrow-color-conflict.factorio.ts',
      text: `function Read(input: Readonly<Network<R>>): Network { return input + 1; }
const input = new Network<G>();
const output: Network = Read(input);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(conflicting))).toThrowError(
      expect.objectContaining({ code: 'RT2018' }),
    );
  });

  test('rejects writes and consuming transfer through borrowed parameters', () => {
    const readonlyWrite = parseFile({
      path: 'readonly-write.factorio.ts',
      text: `function Write(output: Readonly<Network>, input: Readonly<Network>): void {
  output += input + 1;
}
Write(new Network(), new Network());`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(readonlyWrite))).toThrowError(
      expect.objectContaining({ code: 'RT2015' }),
    );

    const refTake = parseFile({
      path: 'ref-take.factorio.ts',
      text: `function Merge(destination: Ref<Network>, source: Readonly<Network>): void {
  destination.take(source);
}
Merge(new Network(), new Network());`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(refTake))).toThrowError(
      expect.objectContaining({ code: 'RT2015' }),
    );
  });

  test('rejects overlapping mutable/shared borrows and writes through an outer alias', () => {
    const overlap = parseFile({
      path: 'borrow-overlap.factorio.ts',
      text: `function Invalid(write: Ref<Network>, read: Readonly<Network>): void {}
const network = new Network();
Invalid(network, network);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(overlap))).toThrowError(
      expect.objectContaining({ code: 'RT2016' }),
    );

    const aliasWrite = parseFile({
      path: 'borrow-alias.factorio.ts',
      text: `const network = new Network();
function Invalid(_read: Readonly<Network>): void {
  network += CC(1 * Signal("virtual", "signal-A"));
}
Invalid(network);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(aliasWrite))).toThrowError(
      expect.objectContaining({ code: 'RT2016' }),
    );
  });

  test('rejects a borrowed view escaping through a dynamic container', () => {
    const parsed = parseFile({
      path: 'borrow-escape.factorio.ts',
      text: `function Leak(input: Readonly<Network>) { return [input]; }
const input = new Network();
const escaped = Leak(input);
const output: Network = escaped[0] + 1;`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      throw new Error('Expected borrow escape failure.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const ownership = error as ElaborationExecutionError;
      expect(ownership.code).toBe('RT2017');
      expect(parsed.text.slice(ownership.span.start, ownership.span.end)).toBe('return [input];');
      expect(ownership.related).toHaveLength(1);
    }
  });

  test('moves ownership into a Move parameter and returns a fresh owned view', () => {
    const parsed = parseFile({
      path: 'move-return.factorio.ts',
      text: `function Advance(input: Move<Network<R>>): Network {
  input += input + 1;
  return input;
}
const input = new Network();
const advanced = Advance(input);
const output: Network = advanced * 2;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.networks).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'input', fixedColor: 'red' })]),
    );
    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
      { kind: 'arithmetic', left: { kind: 'each', network: 'input' } },
    ]);

    const conflicting = parseFile({
      path: 'move-color-conflict.factorio.ts',
      text: `function RequireGreen(input: Move<Network<G>>): Network { return input; }
const input = new Network<R>();
const output = RequireGreen(input);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(conflicting))).toThrowError(
      expect.objectContaining({ code: 'RT2018', related: expect.any(Array) }),
    );
  });

  test('invalidates caller aliases and moved container slots', () => {
    const alias = parseFile({
      path: 'move-alias.factorio.ts',
      text: `function Pass(input: Move<Network>): Network { return input; }
const input = new Network();
const alias = input;
const result = Pass(input);
const output: Network = alias + 1;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(alias))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );

    const container = parseFile({
      path: 'move-container.factorio.ts',
      text: `function Pass(input: Move<Network>): Network { return input; }
const values: Network[] = [new Network()];
const result = Pass(values[0]);
const output: Network = values[0] + 1;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(container))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );
  });

  test('replaces moved ownership in direct, array, object, and destructured slots', () => {
    const parsed = parseFile({
      path: 'replace-moved-slots.factorio.ts',
      text: `function Advance(input: Move<Network>): Network {
  input += input + 1;
  return input;
}
let direct = new Network();
const stages: Network[] = [new Network(), new Network()];
const state = { current: new Network() };
let [destructured] = [new Network()];
direct = Advance(direct);
for (let i = 0; i < stages.length; i++) {
  stages[i] = Advance(stages[i]);
}
state.current = Advance(state.current);
destructured = Advance(destructured);
const output: Network = direct + stages[0] + stages[1] + state.current + destructured;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
    expect(plan.producers).toHaveLength(9);
    expect(plan.producers.slice(0, 5).every(({ destinations }) => destinations.length === 1)).toBe(
      true,
    );
    expect(plan.producers.at(-1)?.destinations).toMatchObject([{}]);
  });

  test('keeps aliases usable until a move and invalidates stale slot aliases after replacement', () => {
    const valid = parseFile({
      path: 'local-network-alias.factorio.ts',
      text: `const input = new Network();
const alias = input;
const slots = [alias];
slots[0] += input + 1;`,
    });
    expect(executeElaborationProgram(transformElaborationModule(valid)).producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{}] },
    ]);

    const staleUse = 'alias + 1';
    const stale = parseFile({
      path: 'stale-replaced-slot-alias.factorio.ts',
      text: `function Advance(input: Move<Network>): Network { return input; }
const stages: Network[] = [new Network()];
const alias = stages[0];
stages[0] = Advance(stages[0]);
const valid: Network = stages[0] + 1;
const invalid: Network = ${staleUse};`,
    });
    try {
      executeElaborationProgram(transformElaborationModule(stale));
      expect.fail('Expected the pre-move alias to retain its stale ownership generation.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2012');
      expect(stale.text.slice(failure.span.start, failure.span.end)).toBe(staleUse);
      expect(failure.related).toHaveLength(2);
    }
  });

  test('rejects a closure that uses an expired Network borrow', () => {
    const use = 'input + 1';
    const parsed = parseFile({
      path: 'borrowed-network-closure.factorio.ts',
      text: `function Capture(input: Readonly<Network>) {
  return () => ${use};
}
const input = new Network();
const delayed = Capture(input);
const output: Network = delayed();`,
    });

    try {
      executeElaborationProgram(transformElaborationModule(parsed));
      expect.fail('Expected the closure to retain an expired borrow view.');
    } catch (error) {
      expect(error).toBeInstanceOf(ElaborationExecutionError);
      const failure = error as ElaborationExecutionError;
      expect(failure.code).toBe('RT2017');
      expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(use);
      expect(failure.related).toHaveLength(2);
    }
  });

  test('lets Move parameters participate in take and rejects dropped ownership reuse', () => {
    const merged = parseFile({
      path: 'move-take.factorio.ts',
      text: `function Combine(destination: Move<Network>, source: Move<Network>): Network {
  destination.take(source);
  return destination;
}
const destination = new Network();
const source = new Network();
const merged = Combine(destination, source);
const output: Network = merged + 1;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(merged));
    expect(plan.networkTransfers).toEqual([
      expect.objectContaining({ destination: 'destination', source: 'source' }),
    ]);

    const dropped = parseFile({
      path: 'move-drop.factorio.ts',
      text: `function Drop(input: Move<Network>): void {
  input += CC(1 * Signal("virtual", "signal-A"));
}
const input = new Network();
Drop(input);
const output: Network = input + 1;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(dropped))).toThrowError(
      expect.objectContaining({ code: 'RT2019' }),
    );
  });

  test('rejects returning a foreign owned Network without Move', () => {
    const parsed = parseFile({
      path: 'implicit-steal.factorio.ts',
      text: `const input = new Network();
function Steal(): Network { return input; }
const stolen = Steal();`,
    });

    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2019' }),
    );
  });

  test('transfers owned Networks returned inside arrays and objects', () => {
    const parsed = parseFile({
      path: 'move-container-return.factorio.ts',
      text: `function Bundle(input: Move<Network>) {
  const local = new Network();
  return { input, local };
}
const input = new Network();
const bundle = Bundle(input);
const output: Network = bundle.input + bundle.local;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        left: { kind: 'each', network: 'input' },
        right: { kind: 'each', network: 'local' },
      },
    ]);

    const duplicate = parseFile({
      path: 'duplicate-owner-return.factorio.ts',
      text: `function Duplicate(input: Move<Network>) { return [input, input]; }
const input = new Network();
const values = Duplicate(input);`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(duplicate))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );
  });

  test('charges one DSL call for dynamic Constant structural and invalid-arity dispatch', () => {
    const context = syntheticEntityExecutionContext();
    const resolver = syntheticEntityResolver('constant-combinator');
    const one = transformElaborationModule(
      parseFile({
        path: 'dynamic-constant-budget.factorio.ts',
        text: `function selectPrototype() { return 'entity:synthetic-zero-port'; }
const entity = Constant(selectPrototype());`,
      }),
    );
    const plan = executeElaborationProgram(one, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: resolver,
      dslCallBudget: 1,
    });
    expect(plan).not.toHaveProperty('version');

    const two = transformElaborationModule(
      parseFile({
        path: 'dynamic-constant-budget-two.factorio.ts',
        text: `function selectPrototype() { return 'entity:synthetic-zero-port'; }
const first = Constant(selectPrototype());
const second = Constant(selectPrototype());`,
      }),
    );
    expect(() =>
      executeElaborationProgram(two, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: resolver,
        dslCallBudget: 1,
      }),
    ).toThrow(ElaborationOperationLimitError);

    const invalid = transformElaborationModule(
      parseFile({ path: 'invalid-constant-budget.factorio.ts', text: 'Constant();' }),
    );
    expect(() =>
      executeElaborationProgram(invalid, {
        trustedEntityReplayContext: context,
        entityPrototypeResolver: resolver,
        dslCallBudget: 1,
      }),
    ).toThrowError(expect.objectContaining({ code: 'RT2027' }));
  });

  test('retains CL2001 for an unattached exact Constant producer', () => {
    const profile = {
      ...syntheticZeroPortEntityProfile,
      ref: {
        ...syntheticZeroPortEntityProfile.ref,
        prototypeKey: 'entity:constant-combinator',
        profileId:
          'profile:exact-constant-budget' as typeof syntheticZeroPortEntityProfile.ref.profileId,
      },
      prototypeType: 'constant-combinator',
    };
    const context = createTrustedEntityReplayContext({
      database: profile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'exact-constant-budget-evidence',
      policyIdentity: 'exact-constant-budget-policy',
      profiles: [profile],
    });
    const program = transformElaborationModule(
      parseFile({
        path: 'unattached-exact-constant.factorio.ts',
        text: 'const exact: ConstantCombinator = Constant({ sections: [] });',
      }),
    );
    const plan = executeElaborationProgram(program, {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: {
        database: context.database,
        getEntity(nameOrKey) {
          return nameOrKey === 'entity:constant-combinator'
            ? {
                key: 'entity:constant-combinator' as EntityPrototype['key'],
                name: 'constant-combinator',
                type: 'constant-combinator',
                tileWidth: 1,
                tileHeight: 1,
              }
            : undefined;
        },
      },
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
  });

  test('constructs exact Arithmetic as one linked native Entity in cumulative v5', () => {
    const profile = {
      ...syntheticZeroPortEntityProfile,
      ref: {
        ...syntheticZeroPortEntityProfile.ref,
        prototypeKey: 'entity:arithmetic-combinator',
        profileId:
          'profile:exact-arithmetic-v5' as typeof syntheticZeroPortEntityProfile.ref.profileId,
      },
      prototypeType: 'arithmetic-combinator',
    };
    const context = createTrustedEntityReplayContext({
      database: profile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'exact-arithmetic-v5-evidence',
      policyIdentity: 'exact-arithmetic-v5-policy',
      profiles: [profile],
    });
    const resolver = {
      database: context.database,
      getEntity(nameOrKey: string): EntityPrototype | undefined {
        return nameOrKey === 'entity:arithmetic-combinator'
          ? {
              key: 'entity:arithmetic-combinator' as EntityPrototype['key'],
              name: 'arithmetic-combinator',
              type: 'arithmetic-combinator',
              tileWidth: 1,
              tileHeight: 1,
            }
          : undefined;
      },
    };
    const parsed = parseFile({
      path: 'exact-arithmetic-v5.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const C = Signal('virtual', 'signal-C');
const input = new Network();
const comb: ArithmeticCombinator = Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: A }).as(C);
const output = new Network();
output += comb;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: resolver,
    });
    expect(plan).not.toHaveProperty('version');
    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        entityId: expect.any(String),
        operation: 'multiply',
        left: { kind: 'signal', network: 'input' },
        right: { kind: 'constant', value: 2 },
        output: { kind: 'signal', signal: { name: 'signal-C' } },
      },
    ]);
    expect(plan.entities).toHaveLength(1);
    expect(plan.entities[0]?.configuration).toMatchObject({ mode: 'arithmetic' });
    const lowered = tryElaborateDirectPlan(plan, context);
    expect(lowered.diagnostics).toEqual([]);
    expect(lowered.execution?.circuit.ir).not.toHaveProperty('version');
    expect(lowered.execution?.circuit.ir.entities[0]?.configuration).toMatchObject({
      mode: 'arithmetic',
      left: { kind: 'signal', network: expect.stringMatching(/^network:/) },
    });
    expect(lowered.resolvedCircuit?.format).toBe('comblang-resolved-circuit');
  });

  test('rolls back a caught exact Arithmetic failure before the next valid allocation', () => {
    const profile = {
      ...syntheticZeroPortEntityProfile,
      ref: {
        ...syntheticZeroPortEntityProfile.ref,
        prototypeKey: 'entity:arithmetic-combinator',
        profileId:
          'profile:exact-arithmetic-rollback' as typeof syntheticZeroPortEntityProfile.ref.profileId,
      },
      prototypeType: 'arithmetic-combinator' as const,
    };
    const context = createTrustedEntityReplayContext({
      database: profile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'exact-arithmetic-rollback-evidence',
      policyIdentity: 'exact-arithmetic-rollback-policy',
      profiles: [profile],
    });
    const resolver = {
      database: context.database,
      getEntity(nameOrKey: string): EntityPrototype | undefined {
        return nameOrKey === 'entity:arithmetic-combinator'
          ? {
              key: 'entity:arithmetic-combinator' as EntityPrototype['key'],
              name: 'arithmetic-combinator',
              type: 'arithmetic-combinator',
              tileWidth: 1,
              tileHeight: 1,
            }
          : undefined;
      },
    };
    const parsed = parseFile({
      path: 'exact-arithmetic-rollback.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
let caught = 0;
try { Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: 'wrong' }); } catch { caught += 1; }
if (caught !== 1) throw new Error('invalid exact Arithmetic was accepted');
const valid: ArithmeticCombinator = Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: A });
const output = new Network();
output += valid;`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed), {
      trustedEntityReplayContext: context,
      entityPrototypeResolver: resolver,
    });

    expect(plan).not.toHaveProperty('version');
    expect(plan.producers).toHaveLength(1);
    expect(plan.entities).toHaveLength(1);
    expect(plan.entities[0]?.ordinal).toBe(1);
    expect(plan.producers[0]).toMatchObject({
      kind: 'arithmetic',
      entityId: expect.any(String),
      operation: 'multiply',
    });
  });

  test('keeps callback-local returns inside the surrounding borrow lifetime', () => {
    const parsed = parseFile({
      path: 'callback-borrow.factorio.ts',
      text: `function Pick(input: Readonly<Network>): Network {
  const values = [0].map(() => { return input; });
  return values[0] + 0;
}
const input = new Network();
const output: Network = Pick(input);`,
    });

    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.producers).toMatchObject([
      { kind: 'arithmetic', left: { kind: 'each', network: 'input' } },
    ]);
  });

  test('binds NetworkSignal through aliases and ordinary collections with one readonly borrow', () => {
    const parsed = parseFile({
      path: 'network-signal-parameter.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Read(value: NetworkSignal): Network {
  const output = new Network();
  output += CC(1 * value.signal);
  return output;
}
const input = new Network();
const selected = input[A];
const aliases = [selected];
const records = [{ selected: aliases[0] }];
const output = Read(records[0].selected);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toMatchObject([
      { capability: 'readonly', parameter: 'value', network: 'input' },
    ]);
    expect(plan.capabilityUses).toHaveLength(1);
    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 1 }] },
    ]);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('selects the primitive branch of a NetworkSignal union without borrowing', () => {
    const parsed = parseFile({
      path: 'network-signal-union.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Read(value: NetworkSignal | number): Network {
  const output = new Network();
  if (typeof value !== 'number') output += CC(1 * value.signal);
  return output;
}
const input = new Network();
const selected = input[A];
const numberOutput = Read(3);
const signalOutput = Read(selected);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toMatchObject([
      { capability: 'readonly', parameter: 'value', network: 'input' },
    ]);
    expect(plan.capabilityUses).toHaveLength(1);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('allows only ordinary reads through a live NetworkSignal borrow', () => {
    const parsed = parseFile({
      path: 'network-signal-live-read.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Read(value: NetworkSignal): Network {
  const output = new Network();
  output += value.network + 1;
  output += CC(1 * value.signal);
  return output;
}
const input = new Network();
const output = Read(input[A]);`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toMatchObject([
      { capability: 'readonly', parameter: 'value', network: 'input' },
    ]);
    expect(plan.producers).toHaveLength(2);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test.each([
    {
      label: 'take',
      source: `function Use(value: NetworkSignal): Network {
  value.network.take(new Network());
  return new Network();
}
const input = new Network(); const output = Use(input[Signal('virtual', 'signal-A')]);`,
    },
    {
      label: 'Ref parameter',
      source: `function RefUse(value: Ref<Network>) {}
function Use(value: NetworkSignal): Network {
  RefUse(value.network);
  return new Network();
}
const input = new Network(); const output = Use(input[Signal('virtual', 'signal-A')]);`,
    },
    {
      label: 'Move parameter',
      source: `function MoveUse(value: Move<Network>): Network { return value; }
function Use(value: NetworkSignal): Network {
  MoveUse(value.network);
  return new Network();
}
const input = new Network(); const output = Use(input[Signal('virtual', 'signal-A')]);`,
    },
    {
      label: 'join',
      source: `function Use(value: NetworkSignal): Network {
  join(value.network);
  return new Network();
}
const input = new Network(); const output = Use(input[Signal('virtual', 'signal-A')]);`,
    },
    {
      label: 'attachment destination',
      source: `function Use(value: NetworkSignal): Network {
  value.network += CC();
  return new Network();
}
const input = new Network(); const output = Use(input[Signal('virtual', 'signal-A')]);`,
    },
  ])('rejects a NetworkSignal .network $label operation', ({ source }) => {
    const parsed = parseFile({ path: 'network-signal-backdoor.factorio.ts', text: source });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2015' }),
    );
  });

  test.each(['return value;', 'return [value];', 'return { value };'])(
    'rejects returning a NetworkSignal selection through %s',
    (returnStatement) => {
      const parsed = parseFile({
        path: 'network-signal-return-escape.factorio.ts',
        text: `function Leak(value: NetworkSignal) { ${returnStatement} }
const input = new Network();
const escaped = Leak(input[Signal('virtual', 'signal-A')]);`,
      });
      expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
        expect.objectContaining({ code: 'RT2017' }),
      );
    },
  );

  test('returns only the readonly Network projection, not a NetworkSignal selection', () => {
    const parsed = parseFile({
      path: 'network-signal-network-return.factorio.ts',
      text: `function Leak(value: NetworkSignal): Readonly<Network> { return value.network; }
const input = new Network();
const escaped = Leak(input[Signal('virtual', 'signal-A')]);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    expect(plan.networks).toHaveLength(1);
    expect(plan.producers).toEqual([]);
    const execution = elaborateDirectPlan(plan);
    expect(execution.network('escaped').id).toBe(execution.network('input').id);
  });

  test('reports an expired NetworkSignal selection at a delayed closure use', () => {
    const source = `function Capture(value: NetworkSignal) { return () => value + 0; }
const input = new Network();
const delayed = Capture(input[Signal('virtual', 'signal-A')]);
const output = delayed();`;
    const parsed = parseFile({ path: 'network-signal-closure.factorio.ts', text: source });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test('reports a moved NetworkSignal selection at its later use', () => {
    const source = `function Advance(value: Move<Network>): Network { return value; }
const input = new Network();
const selected = input[Signal('virtual', 'signal-A')];
const moved = Advance(input);
const output = selected + 0;`;
    const parsed = parseFile({ path: 'network-signal-moved.factorio.ts', text: source });
    expect(() => executeElaborationProgram(transformElaborationModule(parsed))).toThrowError(
      expect.objectContaining({ code: 'RT2012' }),
    );
  });

  test('returns the owner NetworkSignal map repro and keeps it usable by a later combinator', () => {
    const parsed = parseFile({
      path: 'network-signal-map-external-return.factorio.ts',
      text: `const inventory = new Network();
const signals = [Signal('item', 'iron-plate')];
const selections = signals.map((signal) => inventory[signal]);
inventory += CC(5 * signals[0]);
const output = new Network();
output[signals[0]] += selections[0] * 2;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toEqual([]);
    expect(plan.networkTransfers).toHaveLength(2);
    expect(plan.networkTransfers?.every(({ destination }) => destination !== 'selected')).toBe(
      true,
    );
    expect(plan.producers).toMatchObject([
      { kind: 'constant', outputs: [{ signal: { type: 'item', name: 'iron-plate' }, value: 5 }] },
      {
        kind: 'arithmetic',
        left: {
          kind: 'signal',
          network: 'inventory',
          signal: { type: 'item', name: 'iron-plate' },
        },
        operation: 'multiply',
        right: { kind: 'constant', value: 2 },
      },
    ]);
    expect(() => elaborateDirectPlan(plan)).not.toThrow();
  });

  test('returns an external selection through ordinary functions and nested aliased containers', () => {
    const parsed = parseFile({
      path: 'network-signal-external-function-return.factorio.ts',
      text: `const IRON = Signal('item', 'iron-plate');
const inventory = new Network();
function Pick(input: Network) {
  const selection = input[IRON];
  return { direct: selection, nested: [{ selection }] };
}
const selected = Pick(inventory);
const output = new Network();
output[IRON] += selected.direct * 2;
output[IRON] += selected.nested[0].selection * 3;`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const plan = executeElaborationProgram(transformElaborationModule(parsed));

    expect(plan.capabilityUses).toEqual([]);
    expect(plan.networkTransfers).toHaveLength(2);
    expect(plan.networkTransfers?.every(({ destination }) => destination === 'output')).toBe(true);
    expect(plan.producers).toHaveLength(2);
    expect(plan.producers).toMatchObject([
      {
        kind: 'arithmetic',
        left: { kind: 'signal', network: 'inventory' },
        right: { kind: 'constant', value: 2 },
      },
      {
        kind: 'arithmetic',
        left: { kind: 'signal', network: 'inventory' },
        right: { kind: 'constant', value: 3 },
      },
    ]);
  });

  test('lets an ancestor borrow selection pass through a nested callback only while it is live', () => {
    const valid = parseFile({
      path: 'network-signal-ancestor-borrow-map.factorio.ts',
      text: `const IRON = Signal('item', 'iron-plate');
function Use(input: Readonly<Network>): Network {
  const selection = [IRON].map((signal) => input[signal])[0];
  const output = new Network();
  output[IRON] += selection * 2;
  return output;
}
const inventory = new Network();
const output = Use(inventory);`,
    });
    expect(validateDslSemantics(valid)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(valid))).not.toThrow();

    const escaped = parseFile({
      path: 'network-signal-borrowed-selection-escape.factorio.ts',
      text: `const IRON = Signal('item', 'iron-plate');
function Leak(input: Readonly<Network>) {
  return [IRON].map((signal) => input[signal]);
}
const inventory = new Network();
const selections = Leak(inventory);
const output = new Network();
output[IRON] += selections[0] * 2;`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(escaped))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test('permits closure capture of an external selection and still rejects local-owner escape', () => {
    const valid = parseFile({
      path: 'network-signal-external-capture.factorio.ts',
      text: `const IRON = Signal('item', 'iron-plate');
const inventory = new Network();
function Pick() { return inventory[IRON]; }
const selected = Pick();
const output = new Network();
output[IRON] += selected * 2;`,
    });
    expect(validateDslSemantics(valid)).toEqual([]);
    expect(() => executeElaborationProgram(transformElaborationModule(valid))).not.toThrow();

    const local = parseFile({
      path: 'network-signal-local-owner-escape.factorio.ts',
      text: `const IRON = Signal('item', 'iron-plate');
function Leak() {
  const inventory = new Network();
  return inventory[IRON];
}
const selected = Leak();`,
    });
    expect(() => executeElaborationProgram(transformElaborationModule(local))).toThrowError(
      expect.objectContaining({ code: 'RT2017' }),
    );
  });

  test.each([
    { label: 'Network', setup: 'const bad = input;', expression: 'bad', source: 'bad' },
    {
      label: 'Signal',
      setup: "const bad = Signal('virtual', 'signal-B');",
      expression: 'bad',
      source: 'bad',
    },
    {
      label: 'wildcard',
      setup: 'const bad = Each(input);',
      expression: 'bad',
      source: 'bad',
    },
    {
      label: 'pair selection',
      setup:
        'const first = new Network<R>(); const second = new Network<G>(); const bad = pair(first, second)[A];',
      expression: 'bad',
      source: 'bad',
    },
    { label: 'producer', setup: 'const bad = CC();', expression: 'bad', source: 'bad' },
    {
      label: 'ordinary lookalike',
      setup: "const bad = { kind: 'selected' };",
      expression: 'bad',
      source: 'bad',
    },
  ])(
    'rejects a $label at the executed NetworkSignal argument span',
    ({ setup, expression, source }) => {
      const text = `function Read(value: NetworkSignal): Network { return new Network(); }
const input = new Network();
const A = Signal('virtual', 'signal-A');
${setup}
const output = Read(${expression});`;
      const parsed = parseFile({ path: 'invalid-network-signal.factorio.ts', text });
      try {
        executeElaborationProgram(transformElaborationModule(parsed));
        expect.fail('Expected NetworkSignal argument rejection.');
      } catch (error) {
        expect(error).toBeInstanceOf(ElaborationExecutionError);
        const failure = error as ElaborationExecutionError;
        expect(failure.code).toBe('RT2015');
        expect(parsed.text.slice(failure.span.start, failure.span.end)).toBe(source);
      }
    },
  );
});
