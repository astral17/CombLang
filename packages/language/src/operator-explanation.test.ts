import { describe, expect, test } from 'vitest';

import { createSourceProjectOperatorResolver } from './operator-explanation.js';

function resolveProject(
  files: readonly { readonly path: string; readonly text: string }[],
  circuitEntry: string,
  testEntry?: string,
) {
  const resolve = createSourceProjectOperatorResolver({ files, circuitEntry, testEntry });
  if (resolve === undefined) throw new Error('Expected a linked source project.');
  return resolve;
}

describe('source project operator explanations', () => {
  test('distinguishes numeric and circuit uses of the same operator', () => {
    const text = `const input: Readonly<Network> = new Network();
const numeric = 7 * 5;
const circuit = input * 5;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.indexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'compile-time',
      span: { fileId: 'file:main.ts', start: text.indexOf('*'), end: text.indexOf('*') + 1 },
    });
    expect(resolve('main.ts', text.lastIndexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'circuit-arithmetic',
    });
  });

  test('identifies a typed signal count without treating it as Network arithmetic', () => {
    const text = `const A = Signal('virtual', 'signal-A');
const scaled = 5 * A;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.lastIndexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'typed-constant',
    });
  });

  test('returns the exact token for nested operators and preserves UTF-16 offsets', () => {
    const text = `const marker = '🛰️';
const input: Readonly<Network> = new Network();
const result = (input + 1) * 2;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');
    const plus = text.lastIndexOf('+');
    const multiply = text.lastIndexOf('*');

    expect(resolve('main.ts', plus, 'circuit')).toMatchObject({
      operator: '+',
      domain: 'circuit-arithmetic',
      span: { start: plus, end: plus + 1 },
    });
    expect(resolve('main.ts', multiply, 'circuit')).toMatchObject({
      operator: '*',
      domain: 'circuit-arithmetic',
      span: { start: multiply, end: multiply + 1 },
    });
  });

  test('does not answer for comments, strings, or unrelated punctuation', () => {
    const text = `const label = 'a * b'; // c + d
const input: Readonly<Network> = new Network();
const result = input * 2;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.indexOf('*'), 'circuit')).toBeUndefined();
    expect(resolve('main.ts', text.indexOf('+'), 'circuit')).toBeUndefined();
    expect(resolve('main.ts', text.indexOf('='), 'circuit')).toBeUndefined();
  });

  test('marks unresolved operands runtime-dependent', () => {
    const text = `declare const dynamic: unknown;
const result = dynamic * 2;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.lastIndexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'runtime-dependent',
    });
  });

  test.each(['return value * 2;', 'const copy = value; return copy * 2;'])(
    'does not use an earlier captured type in %s',
    (body) => {
      const text = `let value = new Network();
function calc() { ${body} }
value = 5;`;
      const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

      expect(resolve('main.ts', text.indexOf('*'), 'circuit')).toMatchObject({
        operator: '*',
        domain: 'runtime-dependent',
      });
    },
  );

  test('uses destructured lexical declarations to shadow outer bindings', () => {
    const text = `const value = new Network();
{
  const { value } = { value: 5 };
  const result = value * 2;
}`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.indexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'runtime-dependent',
    });
  });

  test('treats destructured parameters and catch bindings as shadows', () => {
    const text = `const value = new Network();
function fromParameter({ value }: { value: number }) { return value * 2; }
try { throw 5; } catch (value) { const caught = value * 3; }`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');
    const operators = [...text.matchAll(/[*/]/g)].map(({ index }) => index!);

    expect(resolve('main.ts', operators[0]!, 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
    expect(resolve('main.ts', operators[1]!, 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
  });

  test('invalidates known bindings after destructuring assignments', () => {
    const text = `let value: Readonly<Network> = new Network();
({ value } = { value: 5 });
const result = value * 2;`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');

    expect(resolve('main.ts', text.indexOf('*'), 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
  });

  test('does not resolve a destructured local through a shadowed imported function', () => {
    const files = [
      { path: 'main.ts', text: `import { selected } from './helper.ts';\nselected();` },
      {
        path: 'helper.ts',
        text: `import { read as value } from './library.ts';
export function selected() {
  const { value } = { value: () => 5 };
  return value() * 2;
}`,
      },
      {
        path: 'library.ts',
        text: 'export function read(): Readonly<Network> { return new Network(); }',
      },
    ];
    const resolve = resolveProject(files, 'main.ts');

    expect(resolve('helper.ts', files[1]!.text.indexOf('*'), 'circuit')).toMatchObject({
      operator: '*',
      domain: 'runtime-dependent',
    });
  });

  test('does not infer domains from mutable values whose type depends on loop or branch flow', () => {
    const text = `function calculate(flag: boolean) {
  let value: Readonly<Network> = new Network();
  if (flag) value = 5;
  for (let count = 0; count < 2;) {
    const loopResult = count * 2;
    break;
  }
  return value * 2;
}`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');
    const operators = [...text.matchAll(/\*/g)].map(({ index }) => index!);

    expect(resolve('main.ts', operators[0]!, 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
    expect(resolve('main.ts', operators[1]!, 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
  });

  test('keeps definite Network values in the current callable informative', () => {
    const text = `function calc(input: Readonly<Network>) {
  const local = new Network();
  return input * 2 + local;
}`;
    const resolve = resolveProject([{ path: 'main.ts', text }], 'main.ts');
    const operators = [...text.matchAll(/[+*]/g)].map(({ index }) => index!);

    expect(resolve('main.ts', operators[0]!, 'circuit')).toMatchObject({
      operator: '*',
      domain: 'circuit-arithmetic',
    });
    expect(resolve('main.ts', operators[1]!, 'circuit')).toMatchObject({
      operator: '+',
      domain: 'circuit-arithmetic',
    });
  });

  test('resolves linked helpers and respects lexical shadowing of imported functions', () => {
    const files = [
      {
        path: 'main.ts',
        text: `import { selected } from './helper.ts';\nselected();`,
      },
      {
        path: 'helper.ts',
        text: `import { read as value } from './library.ts';
export function selected() {
  const networkValue = value() * 2;
  function numeric(value: number) { return value * 3; }
  return networkValue;
}`,
      },
      {
        path: 'library.ts',
        text: 'export function read(): Readonly<Network> { return new Network(); }',
      },
    ];
    const helperText = files[1]!.text;
    const resolve = resolveProject(files, 'main.ts');

    expect(resolve('helper.ts', helperText.indexOf('*'), 'circuit')).toMatchObject({
      domain: 'circuit-arithmetic',
    });
    expect(resolve('helper.ts', helperText.lastIndexOf('*'), 'circuit')).toMatchObject({
      domain: 'compile-time',
    });
  });

  test('uses ordinary test semantics and marks shared helper context as dependent', () => {
    const files = [
      { path: 'main.ts', text: `import { scale } from './helper.ts';\nscale();` },
      {
        path: 'tests.ts',
        text: `import { scale } from './helper.ts';\nscale();\nconst testValue = 7 * 5;`,
      },
      { path: 'helper.ts', text: 'export function scale() { return 7 * 5; }' },
    ];
    const resolve = resolveProject(files, 'main.ts', 'tests.ts');
    const offset = files[2]!.text.indexOf('*');

    expect(resolve('tests.ts', files[1]!.text.indexOf('*'), 'test')).toMatchObject({
      domain: 'test-runtime',
    });
    expect(resolve('helper.ts', offset, 'circuit')).toMatchObject({
      domain: 'runtime-dependent',
    });
    expect(resolve('helper.ts', offset, 'test')).toMatchObject({ domain: 'test-runtime' });
  });
});
