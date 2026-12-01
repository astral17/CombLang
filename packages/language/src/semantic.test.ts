import { describe, expect, test } from 'vitest';

import { parseFile } from './parser.js';
import { classifyDslSemantics, validateDslSemantics } from './semantic.js';

describe('DSL semantic classifier', () => {
  test('accepts a literal Decider asset producer in a Network write', () => {
    const parsed = parseFile({
      path: 'decider-from-asset.ts',
      text: `const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
output += Decider.fromAsset('starter-decider', red, green);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('requires a literal ID and exactly two explicit input Networks for a Decider asset', () => {
    const parsed = parseFile({
      path: 'decider-from-asset-invalid.ts',
      text: `const red = new Network<R>();
const green = new Network<G>();
const assetId = 'starter-decider';
Decider.fromAsset(assetId, red, green);
Decider.fromAsset('starter-decider', red);`,
    });

    expect(validateDslSemantics(parsed).filter(({ code }) => code === 'CL1051')).toHaveLength(2);
  });

  test('resolves function annotations lexically instead of matching shadowed names', () => {
    const parsed = parseFile({
      path: 'shadowed-functions.ts',
      text: `function Gate(input: Readonly<Network>): Network { return input + 0; }
function Clock(): Readonly<Network> { return new Network(); }
{
  const Gate = (value: number) => [value, value];
  const Clock = () => new Network();
  let [first, second] = Gate(5);
  const out = Clock();
  out += CC();
}
function Outer(Gate: unknown) {
  let [first, second] = Gate(7);
}
{
  function Gate(value: number) { return [value]; }
  const [first] = Gate(2);
}`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test.each([
    'Gate = () => [1, 2];',
    '[Gate] = [() => [1, 2]];',
    '({ Gate } = { Gate: () => [1, 2] });',
    'for (Gate of [() => [1, 2]]) {}',
  ])('defers annotations of a reassigned function: %s', (assignment) => {
    const parsed = parseFile({
      path: 'reassigned-function.ts',
      text: `function Gate(): Network { return new Network(); }
${assignment}
const [first, second] = Gate();`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('checks nested function declarations at their actual call sites', () => {
    const parsed = parseFile({
      path: 'nested-function.ts',
      text: `function Outer() {
  function Gate(): Network { return new Network(); }
  const [a, b] = Gate();
}`,
    });
    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('CL1046');
    expect(parsed.text.slice(diagnostics[0]!.span!.start, diagnostics[0]!.span!.end)).toBe(
      'Gate()',
    );
  });

  test('classifies Network arithmetic separately from compile-time arithmetic', () => {
    const parsed = parseFile({
      path: 'scale.ts',
      text: `function Scale(input: Readonly<Network>): Network {
  const compileTime = 2 * 5;
  return input * compileTime;
}`,
    });

    expect(classifyDslSemantics(parsed)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'operator',
          text: '2 * 5',
          operatorDomain: 'compile-time',
        }),
        expect.objectContaining({
          kind: 'operator',
          text: 'input * compileTime',
          operatorDomain: 'circuit-arithmetic',
        }),
      ]),
    );
  });

  test('keeps operator domains lexical and invalidates types after incompatible reassignment', () => {
    const parsed = parseFile({
      path: 'lexical-operator-domains.ts',
      text: `function Scale(input: Readonly<Network>) {
  {
    const input = 3;
    const local = input * 2;
  }
  return input * 2;
}
const calculate = (input: Readonly<Network>) => input * 2;
let changing: Readonly<Network> = new Network();
changing = 4;
const uncertain = changing * 2;
function SwitchScale(input: Readonly<Network>, code: number) {
  switch (code) {
    case 1:
      const input = 5;
      const local = input * 2;
      break;
  }
  return input * 2;
}`,
    });
    const multiplications = classifyDslSemantics(parsed).filter(
      (summary) => summary.kind === 'operator' && summary.operator === '*',
    );

    expect(multiplications.map(({ operatorDomain }) => operatorDomain)).toEqual([
      'compile-time',
      'circuit-arithmetic',
      'circuit-arithmetic',
      'runtime-dependent',
      'compile-time',
      'circuit-arithmetic',
    ]);
  });

  test('recognizes owned and readonly Network declarations', () => {
    const parsed = parseFile({
      path: 'networks.ts',
      text: `const red = new Network<R>();
const alias: Readonly<Network> = red;`,
    });

    expect(
      classifyDslSemantics(parsed).filter((summary) => summary.kind === 'network-declaration'),
    ).toHaveLength(2);
  });

  test('rejects definite Network += non-producers even in an unexecuted branch', () => {
    const parsed = parseFile({
      path: 'invalid-attachment.ts',
      text: `const input = new Network();
if (false) {
  input += 5;
}
let count = 1;
count += 2;`,
    });

    expect(validateDslSemantics(parsed)).toEqual([
      expect.objectContaining({
        code: 'CL1034',
        severity: 'error',
        message: expect.stringContaining('Network += requires a combinator producer'),
      }),
    ]);
    const span = validateDslSemantics(parsed)[0]!.span!;
    expect(parsed.text.slice(span.start, span.end)).toBe('input += 5');
  });

  test('separates producer expressions from Network-returning structural calls', () => {
    const parsed = parseFile({
      path: 'valid-attachments.ts',
      text: `function Delay(input: Readonly<Network>): Network { return input + 0; }
const input = new Network();
const output = new Network();
output += input + 1;
output += IF(input > 0, input);
const delayed = Delay(input);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('accepts .as on definite Arithmetic and rejects definite Decider or Network values', () => {
    const parsed = parseFile({
      path: 'arithmetic-as-semantics.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const decider = IF(input > 0, input);
const output = (input + 1).as(A);
const eachOutput = (input + 1).as(EACH);
decider.as(A);
input.as(A);`,
    });
    const diagnostics = validateDslSemantics(parsed);

    const rejected = diagnostics.filter(({ code }) => code === 'CL1043');
    expect(rejected.map(({ span }) => parsed.text.slice(span!.start, span!.end))).toEqual([
      'decider.as(A)',
      'input.as(A)',
    ]);
  });

  test('defers unknown or generic .as receivers to runtime family validation', () => {
    const parsed = parseFile({
      path: 'generic-as-semantics.ts',
      text: `const A = Signal('virtual', 'signal-A');
function Bind(value: any) { return value.as(A); }
const input = new Network();
Bind(input);`,
    });

    expect(validateDslSemantics(parsed).filter(({ code }) => code === 'CL1043')).toEqual([]);
  });

  test('does not destructure one Network returned by a function into several outputs', () => {
    const call = 'Gate(input, threshold)';
    const parsed = parseFile({
      path: 'network-return-destructuring.ts',
      text: `function Gate(input: Readonly<Network>, threshold: Readonly<Network>): Network {
  return IF(input > threshold, input);
}
const input = new Network();
const threshold = new Network();
let [output, mirror]: [Network, Network] = ${call};`,
    });
    const diagnostic = validateDslSemantics(parsed).find(({ code }) => code === 'CL1046');

    expect(diagnostic).toMatchObject({ severity: 'error', span: expect.any(Object) });
    expect(parsed.text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe(call);
  });

  test.each(['input', 'alias', 'Alias(input)'])(
    'allows an explicit readonly alias return of %s without promoting access',
    (expression) => {
      const parsed = parseFile({
        path: 'readonly-alias-return.ts',
        text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
function Outer(input: Readonly<Network>): Readonly<Network> {
  const alias = input;
  return ${expression};
}
const input = new Network();
const output = Outer(input);`,
      });
      expect(validateDslSemantics(parsed)).toEqual([]);
    },
  );

  test('preserves a Readonly Network function return in an inferred binding', () => {
    const write = 'time += CC(1 * CLOCK)';
    const parsed = parseFile({
      path: 'readonly-return.ts',
      text: `const CLOCK = Signal('virtual', 'signal-C');
function Timer(): Readonly<Network> {
  const out = new Network();
  return out;
}
let time = Timer();
${write};`,
    });
    const diagnostic = validateDslSemantics(parsed).find(({ code }) => code === 'CL1038');

    expect(diagnostic).toMatchObject({ severity: 'error', span: expect.any(Object) });
    expect(parsed.text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe('time');
  });

  test.each([
    ['Readonly<Network>', ': Network', 'input'],
    ['Readonly<Network>', '', 'input'],
    ['Ref<Network>', ': Readonly<Network>', 'input'],
    ['Readonly<Network>', ': Readonly<Network>', "input[Signal('virtual', 'signal-A')]"],
  ])(
    'keeps static escape rejection for %s -> %s returning %s',
    (parameter, annotation, expression) => {
      const statement = `return ${expression};`;
      const parsed = parseFile({
        path: 'readonly-return-rejection.ts',
        text: `function Wrong(input: ${parameter})${annotation} { ${statement} }`,
      });
      const diagnostics = validateDslSemantics(parsed);
      expect(diagnostics).toEqual([expect.objectContaining({ code: 'CL1040' })]);
      expect(parsed.text.slice(diagnostics[0]!.span!.start, diagnostics[0]!.span!.end)).toBe(
        statement,
      );
    },
  );

  test('keeps inferred readonly result writes and consumption statically forbidden', () => {
    const parsed = parseFile({
      path: 'readonly-alias-access.ts',
      text: `function Alias(input: Readonly<Network>): Readonly<Network> { return input; }
const input = new Network();
const output = Alias(input);
output += CC();
input.take(output);`,
    });
    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual(['CL1038', 'CL1039']);
  });

  test.each([
    'const read = (): Readonly<Network> => { return input; };',
    'const read = function (): Readonly<Network> { return input; };',
  ])('honors only the nearest explicit return annotation: %s', (inner) => {
    const parsed = parseFile({
      path: 'readonly-expression-return.ts',
      text: `function Outer(input: Readonly<Network>) { ${inner} return read; }`,
    });
    expect(validateDslSemantics(parsed)).toEqual([]);
    const unannotated = parseFile({
      path: parsed.path,
      text: parsed.text.replace('(): Readonly<Network>', '()'),
    });
    expect(validateDslSemantics(unannotated)).toEqual([
      expect.objectContaining({ code: 'CL1040' }),
    ]);
  });

  test('checks definite Network function arguments at the call site', () => {
    const invalidArgument = '5';
    const missingCall = 'Read()';
    const parsed = parseFile({
      path: 'network-arguments.ts',
      text: `function Read(input: Readonly<Network>): Network { return input + 0; }
const invalid = Read(${invalidArgument});
const missing = ${missingCall};
const input = new Network();
const contextual = Read(input * 2);`,
    });
    const diagnostics = validateDslSemantics(parsed).filter(({ code }) => code === 'CL1047');

    expect(diagnostics).toHaveLength(2);
    expect(parsed.text.slice(diagnostics[0]!.span!.start, diagnostics[0]!.span!.end)).toBe(
      invalidArgument,
    );
    expect(parsed.text.slice(diagnostics[1]!.span!.start, diagnostics[1]!.span!.end)).toBe(
      missingCall,
    );
  });

  test('checks only definite direct NetworkSignal mismatches and defers aliases to runtime', () => {
    const parsed = parseFile({
      path: 'network-signal-arguments.ts',
      text: `function Read(value: NetworkSignal) {}
const input = new Network();
const A = Signal('virtual', 'signal-A');
const selected = input[A];
const aliases = [selected];
Read(aliases[0]);
Read(input);
Read(Signal('virtual', 'signal-B'));
Read(Each(input));
const first = new Network<R>();
const second = new Network<G>();
Read(pair(first, second)[A]);
Read({ kind: 'selected' });`,
    });
    const diagnostics = validateDslSemantics(parsed).filter(({ code }) => code === 'CL1047');

    expect(diagnostics).toHaveLength(5);
    expect(diagnostics.map(({ span }) => parsed.text.slice(span!.start, span!.end))).toEqual([
      'input',
      "Signal('virtual', 'signal-B')",
      'Each(input)',
      'pair(first, second)[A]',
      "{ kind: 'selected' }",
    ]);
  });

  test('accepts stored Combinator handles and rejects definite non-combinator initializers', () => {
    const valid = parseFile({
      path: 'stored-producer.ts',
      text: `const input = new Network();
let comb: DeciderCombinator = when(input > 0).then(input);
const output = new Network();
output += comb;`,
    });
    const invalid = parseFile({
      path: 'invalid-stored-producer.ts',
      text: `let comb: DeciderCombinator = 5;`,
    });

    expect(validateDslSemantics(valid)).toEqual([]);
    expect(validateDslSemantics(invalid)).toContainEqual(
      expect.objectContaining({ code: 'CL1044', severity: 'error' }),
    );
  });

  test('preserves an inferred combinator handle across a local binding', () => {
    const parsed = parseFile({
      path: 'inferred-combinator-return.ts',
      text: `function test(input: Readonly<Network>): ArithmeticCombinator {
  let tmp = input + 0;
  return tmp;
}`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('reports an explicitly narrowed Network at its incompatible combinator return', () => {
    const returned = 'return tmp;';
    const parsed = parseFile({
      path: 'narrowed-network-return.ts',
      text: `function test(input: Readonly<Network>): ArithmeticCombinator {
  let tmp: Network = input + 0;
  ${returned}
}`,
    });
    const diagnostic = validateDslSemantics(parsed).find(({ code }) => code === 'CL1044');

    expect(diagnostic).toMatchObject({ severity: 'error', span: expect.any(Object) });
    expect(parsed.text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe(returned);
  });

  test('rejects a definitely wrong concrete combinator kind', () => {
    const parsed = parseFile({
      path: 'wrong-producer-kind.ts',
      text: `const input = new Network();
function test(): ArithmeticCombinator {
  return when(input > 0).then(input);
}`,
    });

    expect(validateDslSemantics(parsed)).toContainEqual(
      expect.objectContaining({ code: 'CL1044', severity: 'error' }),
    );
  });

  test('checks statically known concrete Producer function arguments', () => {
    const call = 'Configure(when(input > 0).then(input))';
    const parsed = parseFile({
      path: 'wrong-producer-parameter.ts',
      text: `function Configure(value: ArithmeticCombinator): Producer {
  return value;
}
const input = new Network();
const output: Network = ${call};`,
    });
    const diagnostic = validateDslSemantics(parsed).find(({ code }) => code === 'CL1044');

    expect(diagnostic).toMatchObject({ severity: 'error', span: expect.any(Object) });
    expect(parsed.text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe(
      'when(input > 0).then(input)',
    );

    const missing = parseFile({
      path: 'missing-producer-parameter.ts',
      text: `function Configure(value: ArithmeticCombinator): Producer { return value; }
const output = Configure();`,
    });
    expect(validateDslSemantics(missing)).toContainEqual(
      expect.objectContaining({ code: 'CL1044', severity: 'error' }),
    );
  });

  test('treats a typed Combinator parameter as a readonly Network subtype', () => {
    const parsed = parseFile({
      path: 'readonly-combinator-parameter.factorio.ts',
      text: `function Inspect(comb: ArithmeticCombinator) {
  const doubled = comb * 2;
  comb += doubled;
}`,
    });

    expect(validateDslSemantics(parsed)).toContainEqual(
      expect.objectContaining({ code: 'CL1038', severity: 'error' }),
    );
  });

  test('checks definite writes to typed Producer variables and container slots', () => {
    const wrongDirect = 'when(input > 0).then(input)';
    const wrongArray = 'CC(1 * A)';
    const wrongProperty = 'input + 0';
    const parsed = parseFile({
      path: 'wrong-producer-assignments.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
let direct: ArithmeticCombinator;
direct = ${wrongDirect};
let slots: DeciderCombinator[] = [];
slots[0] = ${wrongArray};
let record: {constant: ConstantCombinator} = {};
record.constant = ${wrongProperty};`,
    });
    const diagnostics = validateDslSemantics(parsed).filter(({ code }) => code === 'CL1044');

    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.map(({ span }) => parsed.text.slice(span!.start, span!.end))).toEqual([
      wrongDirect,
      wrongArray,
      wrongProperty,
    ]);
  });

  test('defers uncertain Producer assignments to runtime and respects lexical shadows', () => {
    const parsed = parseFile({
      path: 'dynamic-producer-assignments.ts',
      text: `let value: ArithmeticCombinator;
const values = getValues();
value = values[0];
{
  let value = 1;
  value = 2;
}
let slots: ArithmeticCombinator[] = [];
slots[0] = values[1];`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('reserves the third Signal argument for fluent .to(...) only', () => {
    const parsed = parseFile({
      path: 'free-to-third-argument.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const first = new Network();
const second = new Network();
to(first, second, A) += input + 0;`,
    });

    expect(validateDslSemantics(parsed)).toContainEqual(
      expect.objectContaining({ code: 'CL1021', severity: 'error' }),
    );
  });

  test('rejects a definitely non-Signal third fluent .to(...) argument', () => {
    const third = 'second';
    const parsed = parseFile({
      path: 'fluent-to-third-destination.ts',
      text: `const input = new Network();
const first = new Network();
const second = new Network();
(input + 0).to(first, second, ${third});`,
    });
    const diagnostic = validateDslSemantics(parsed).find(({ code }) => code === 'CL1021');

    expect(diagnostic).toMatchObject({ severity: 'error', span: expect.any(Object) });
    expect(parsed.text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe(third);
  });

  test('checks definite DSL call arity without executing the branch', () => {
    const parsed = parseFile({
      path: 'invalid-builtins.ts',
      text: `if (false) {
  Signal();
  new Network(1);
  CC();
  IF(new Network());
  (new Network() + 1).as();
  (new Network() + 1).at(1);
  (new Network() + 1).to();
  when(new Network() > 0).then();
}`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual([
      'CL1019',
      'CL1035',
      'CL1014',
      'CL1031',
      'CL1035',
      'CL1021',
      'CL1014',
    ]);
  });

  test('checks a standalone mutable when constructor arity', () => {
    const parsed = parseFile({
      path: 'invalid-when-start.ts',
      text: `when();
when(new Network() > 0, new Network() > 1);`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual(['CL1014', 'CL1014']);
  });

  test('does not claim ordinary JavaScript methods with DSL-like names', () => {
    const parsed = parseFile({
      path: 'ordinary-methods.ts',
      text: `const value = {
  as() { return 1; },
  at() { return 2; },
  to() { return 3; },
};
value.as();
value.at();
value.to();`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('tracks Network arrays and defers heterogeneous element values to runtime', () => {
    const typed = parseFile({
      path: 'network-array.ts',
      text: `const output = new Network();
const arr: Network[] = [new Network(), new Network()];
for (let i = 0; i < arr.length; i++) output += arr[i] * 2;`,
    });
    const heterogeneous = parseFile({
      path: 'mixed-array.ts',
      text: `const output = new Network();
const arr = [new Network(), 5];
for (let i = 0; i < arr.length; i++) output += arr[i] * 2;`,
    });

    expect(validateDslSemantics(typed)).toEqual([]);
    expect(validateDslSemantics(heterogeneous)).toEqual([]);
  });

  test('rejects bindings that shadow reserved free DSL identifiers', () => {
    const parsed = parseFile({
      path: 'reserved-builtins.ts',
      text: `function Signal(value: string) { return value; }
function Param(value: string) { return value; }
function Section(value: string) { return value; }
function Entity(value: string) { return value; }
function Lamp(value: string) { return value; }
function Roboport(value: string) { return value; }
function Constant(value: string) { return value; }
function Selector(value: string) { return value; }
function NativeCondition(signal: unknown, comparator: string, constant: number) { return signal; }
function CC() { return 1; }
function Decider(value: unknown) { return value; }
function join() { return 1; }
class Network { constructor(value: number) {} }
Signal("ordinary");
CC();
new Network(1);
const { Any } = values;
function configure(All: number) { return All; }
const EACH = 5;
const prototypes = {};
const defines = {};`,
    });

    const reserved = validateDslSemantics(parsed).filter(({ code }) => code === 'CL1045');
    expect(reserved).toHaveLength(18);
    expect(
      reserved.map(({ span }) =>
        span === undefined ? undefined : parsed.text.slice(span.start, span.end),
      ),
    ).toEqual([
      'Signal',
      'Param',
      'Section',
      'Entity',
      'Lamp',
      'Roboport',
      'Constant',
      'Selector',
      'NativeCondition',
      'CC',
      'Decider',
      'join',
      'Network',
      'Any',
      'All',
      'EACH',
      'prototypes',
      'defines',
    ]);
  });

  test('validates the closed source parameter declaration forms and their spans', () => {
    const valid = parseFile({
      path: 'source-parameter-declarations.ts',
      text: `Param.number('Amount', 5); Param.number('Automatic'); Param.number('Automatic undefined', undefined); Param.signal('Channel'); Param.signal('Channel undefined', undefined); Param.signal('Concrete', Signal('virtual', 'signal-A'));`,
    });
    expect(validateDslSemantics(valid)).toEqual([]);

    const invalid = parseFile({
      path: 'invalid-source-parameter-declarations.ts',
      text: `Param.number('too many', 1, {}, 4); Param.unknown('bad', 1); const value = Param;`,
    });
    const diagnostics = validateDslSemantics(invalid).filter(({ code }) => code === 'CL1050');
    expect(diagnostics).toHaveLength(3);
    expect(
      diagnostics.map(({ span }) =>
        span === undefined ? undefined : invalid.text.slice(span.start, span.end),
      ),
    ).toEqual([`Param.number('too many', 1, {}, 4)`, `Param.unknown('bad', 1)`, 'Param']);
  });

  test('accepts dynamic numeric metadata but keeps the closed Param declaration syntax', () => {
    const valid = parseFile({
      path: 'numeric-metadata.ts',
      text: `const metadata = { formula: 'x' };
Param.number('N', 1, metadata); Param.number('Empty', 2, {}); Param.number('Plain', 3); Param.number('Automatic', undefined, metadata);`,
    });
    expect(validateDslSemantics(valid)).toEqual([]);
    for (const call of [
      "Param.number('N', 1, {}, 4)",
      'Param.number(...values)',
      'Param.signal()',
      "Param.signal('Too many', Signal('virtual', 'signal-A'), undefined)",
      "Param.signal('S', Signal('signal-A'), {})",
      "Param.number?.('N', 1, {})",
      "const alias = Param.number; alias('N', 1, {})",
      "Param.unknown('N', 1, {})",
    ]) {
      const parsed = parseFile({ path: 'invalid-metadata.ts', text: `${call};` });
      expect(
        validateDslSemantics(parsed).some(({ code }) => code === 'CL1050'),
        call,
      ).toBe(true);
    }
  });

  test('validates join arity and rejects borrowed or pair inputs statically', () => {
    const parsed = parseFile({
      path: 'join-validation.ts',
      text: `const first = new Network();
const second = new Network();
join();
join(pair(first, second));
join(1);
join(first, second);`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual([
      'CL1049',
      'CL1049',
      'CL1049',
    ]);
  });

  test('separates invalid Network selections from collection indexing', () => {
    const parsed = parseFile({
      path: 'selections.ts',
      text: `const A = Signal("virtual", "signal-A");
const input = new Network();
const networks: Network[] = [input];
const dynamic = getSignal();
input[5];
input["signal-A"];
input[dynamic];
input[A];
networks[0];`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics.map(({ code }) => code)).toEqual(['CL1019']);
    expect(diagnostics.map(({ span }) => span && parsed.text.slice(span.start, span.end))).toEqual([
      'input[5]',
    ]);
  });

  test('rejects only definitely non-string Signal factory arguments', () => {
    const parsed = parseFile({
      path: 'signal-arguments.ts',
      text: `const dynamicType = getType();
Signal("chest");
Signal(dynamicType, "signal-A");
Signal("virtual", "signal-A", "legendary");
Signal(5);
Signal(5, "signal-A");
Signal("virtual", false);`,
    });

    expect(
      validateDslSemantics(parsed).map(
        ({ span }) => span && parsed.text.slice(span.start, span.end),
      ),
    ).toEqual(['Signal(5)', 'Signal(5, "signal-A")', 'Signal("virtual", false)']);
  });

  test('diagnoses source outside the single-file synchronous module boundary', () => {
    const parsed = parseFile({
      path: 'module-boundary.ts',
      text: `import type { External } from "./external.js";
export const value = 1;
const lazy = import("./lazy.js");
const url = import.meta.url;
await Promise.resolve();
async function allowed() { await Promise.resolve(); }`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics.map(({ code }) => code)).toEqual([
      'CL1036',
      'CL1036',
      'CL1036',
      'CL1036',
      'CL1036',
      'CL1036',
    ]);
    expect(diagnostics.map(({ message }) => message)).toEqual([
      expect.stringContaining('one self-contained source file'),
      expect.stringContaining('export/default'),
      expect.stringContaining('Dynamic import'),
      expect.stringContaining('Dynamic import'),
      expect.stringContaining('Top-level await'),
      expect.stringContaining('Async functions'),
    ]);
  });

  test('rejects every asynchronous function spelling explicitly', () => {
    const parsed = parseFile({
      path: 'async-function.ts',
      text: `async function load() {
  await Promise.resolve(1);
}
const expression = async function() {};
const arrow = async () => 1;
const object = { async method() {} };`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics.map(({ code }) => code)).toEqual(['CL1036', 'CL1036', 'CL1036', 'CL1036']);
    expect(diagnostics.map(({ span }) => span && parsed.text.slice(span.start, span.end))).toEqual([
      'async',
      'async',
      'async',
      'async',
    ]);
  });

  test('keeps Network facts inside lexical block and loop scopes', () => {
    const parsed = parseFile({
      path: 'lexical-scopes.ts',
      text: `{
  const inner = new Network();
  inner += 5;
}
inner += 5;
for (let loopNet = new Network(); false;) {
  loopNet += 5;
}
loopNet += 5;`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics.map(({ span }) => span && parsed.text.slice(span.start, span.end))).toEqual([
      'inner += 5',
      'loopNet += 5',
    ]);
  });

  test('stops Network fact lookup at ordinary lexical shadows', () => {
    const parsed = parseFile({
      path: 'lexical-shadows.ts',
      text: `const input = new Network();
function numeric(input) { input += 1; }
const arrow = (input) => { input += 1; };
const object = { method(input) { input += 1; } };
{ let input = 1; input += 1; }
for (let input = 0; input < 1; input++) { input += 1; }
switch (0) { case 0: let input = 1; input += 1; break; }
try {} catch (input) { input += 1; }
input += 5;`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics.map(({ code }) => code)).toEqual(['CL1034']);
    expect(diagnostics.map(({ span }) => span && parsed.text.slice(span.start, span.end))).toEqual([
      'input += 5',
    ]);
  });

  test('classifies only when-builder then and else calls as decider producers', () => {
    const parsed = parseFile({
      path: 'then-members.ts',
      text: `const box = {
  then() { return 1; },
  else() { return 2; },
};
const first: ConstantCombinator = box.then();
const second: ConstantCombinator = box.else();
const input = new Network();
const gate: DeciderCombinator = when(input > 0).then(input);
const fallback: DeciderCombinator = when(input > 0).else(input);`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('classifies exact Constant as a producer while keeping structural Constant non-producer', () => {
    const parsed = parseFile({
      path: 'constant-overloads.ts',
      text: `function make(): ConstantCombinator {
  return Constant({ sections: [] });
}
const exact: ConstantCombinator = make();
const structural = Constant('constant-combinator');
const output = new Network();
output += exact;
output += Constant('constant-combinator');`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1034',
        message: expect.stringContaining('Network += requires a combinator producer'),
      }),
    ]);
    expect(parsed.text.slice(diagnostics[0]!.span!.start, diagnostics[0]!.span!.end)).toBe(
      "output += Constant('constant-combinator')",
    );
  });

  test('classifies exact Arithmetic records without rejecting dynamic configuration records', () => {
    const parsed = parseFile({
      path: 'arithmetic-overload.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const exact: ArithmeticCombinator = Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: A });
function make(): ArithmeticCombinator {
  return Arithmetic({ left: input[A], operation: 'add', right: 1, output: A });
}
const dynamic = makeConfig();
const runtime = Arithmetic(dynamic);
input += runtime;
Arithmetic();`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1014',
        message: 'Arithmetic(configuration) requires exactly one configuration argument.',
      }),
    ]);
  });

  test('classifies exact Decider records without rejecting dynamic configuration records', () => {
    const parsed = parseFile({
      path: 'decider-overload.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const exact: DeciderCombinator = Decider({ condition: input[A] > 0, outputs: [input[A], 1 * A] });
function make(): DeciderCombinator {
  return Decider({ condition: input[A] > 0, outputs: input[A] });
}
const dynamic = makeConfig();
const runtime = Decider(dynamic);
input += runtime;
Decider();`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1014',
        message: 'Decider(configuration) requires exactly one configuration argument.',
      }),
    ]);
  });

  test('classifies exact Selector records and preserves the nominal producer kind', () => {
    const parsed = parseFile({
      path: 'selector-overload.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const exact: SelectorCombinator = Selector({ input, operation: 'count', output: A });
function make(): SelectorCombinator {
  return Selector({ input, operation: 'select', index: 1 });
}
const dynamic = makeConfig();
const runtime = Selector(dynamic);
input += runtime;
const wrong: ArithmeticCombinator = Selector({ input, operation: 'count', output: A });`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1044',
        message: 'ArithmeticCombinator requires a combinator producer initializer.',
      }),
    ]);
  });

  test('infers direct Decider producers and rejects incompatible nominal annotations', () => {
    const parsed = parseFile({
      path: 'decider-inference.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const inferred = Decider({ condition: input[A] > 0, outputs: input[A] });
const output = new Network();
output += inferred;
const wrong: ArithmeticCombinator = Decider({ condition: input[A] > 0, outputs: input[A] });`,
    });

    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1044',
        message: 'ArithmeticCombinator requires a combinator producer initializer.',
      }),
    ]);
  });

  test('continues enum constants and rejects implicit values after dynamic initializers', () => {
    const valid = parseFile({
      path: 'constant-enum.ts',
      text: `enum Direction { North = 1 << 2, East, South = Direction.North + 4, West }`,
    });
    const invalid = parseFile({
      path: 'dynamic-enum.ts',
      text: `function base() { return 4; }
enum Dynamic { First = base(), Missing, Reset = 10, Next }`,
    });

    expect(validateDslSemantics(valid)).toEqual([]);
    const diagnostics = validateDslSemantics(invalid);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'CL1048',
        message: expect.stringContaining('requires its own explicit value'),
      }),
    ]);
    expect(invalid.text.slice(diagnostics[0]!.span!.start, diagnostics[0]!.span!.end)).toBe(
      'Missing',
    );
  });

  test('tracks provable aliases and homogeneous Network containers', () => {
    const parsed = parseFile({
      path: 'aliases.ts',
      text: `const input = new Network();
const output = new Network();
const alias = input;
const networks = [alias, new Network()];
output += alias + 1;
output += networks[0] + 2;
const holder = { dynamic: input };
output += holder.dynamic + 3;`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('validates .take arity only for a definite Network receiver', () => {
    const parsed = parseFile({
      path: 'take-arity.ts',
      text: `const destination = new Network();
destination.take();
destination.take(new Network(), new Network());
const ordinary = { take() {} };
ordinary.take();`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual(['CL1037', 'CL1037']);
  });

  test('enforces definite Readonly and Ref parameter capabilities', () => {
    const parsed = parseFile({
      path: 'capabilities.ts',
      text: `function Invalid(readonlyOutput: Readonly<Network>, refOutput: Ref<Network>, input: Readonly<Network>): Network {
  const alias = readonlyOutput;
  readonlyOutput += input + 1;
  alias += input + 1;
  (input + 2).to(readonlyOutput);
  to(readonlyOutput) += input + 3;
  refOutput += input + 4;
  refOutput.take(input);
  return input;
}`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual([
      'CL1038',
      'CL1038',
      'CL1038',
      'CL1038',
      'CL1039',
      'CL1040',
    ]);
  });

  test('recognizes color-qualified Ref and Move Network annotations', () => {
    const parsed = parseFile({
      path: 'capability-types.ts',
      text: `function Connect(output: Ref<Network<G>>, input: Readonly<Network<R>>, owned: Move<Network>): void {
  output += input + 1;
  owned.take(new Network());
}`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('allows unrestricted Network parameters to return the unchanged caller alias', () => {
    const parsed = parseFile({
      path: 'bare-parameter.ts',
      text: `function Implicit(input: Network): Network { return input; }
function Explicit(input: Move<Network>): Network { return input; }`,
    });

    expect(validateDslSemantics(parsed)).toEqual([]);
  });

  test('allows bare Network writes but leaves untyped parameters to executed dispatch', () => {
    const parsed = parseFile({
      path: 'implicit-parameter.ts',
      text: `
function Read(input: Network) { return input * 2; }
function Write(input: Network) { input += CC(); }
function Generic(input) { input += 2; return input; }
Generic(5);
`,
    });
    const diagnostics = validateDslSemantics(parsed);
    expect(diagnostics).toEqual([]);
  });

  test('rejects definite pair ownership and destination misuse', () => {
    const parsed = parseFile({
      path: 'pair-misuse.ts',
      text: `const a = new Network();
const b = new Network();
const input = pair(a, b);
const owner: Network = pair(a, b);
pair(a, b) += a + 0;
to(pair(a, b)) += a + 0;
(a + 0).to(pair(a, b));
a.take(pair(a, b));
function Leak(): Network { return pair(a, b); }
pair(a);
pair(a, a);`,
    });

    expect(validateDslSemantics(parsed).map(({ code }) => code)).toEqual([
      'CL1042',
      'CL1042',
      'CL1042',
      'CL1042',
      'CL1042',
      'CL1042',
      'CL1042',
      'CL1042',
    ]);
  });
});
