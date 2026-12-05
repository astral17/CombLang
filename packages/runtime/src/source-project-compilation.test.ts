import { describe, expect, test } from 'vitest';

import { Signal } from '@comblang/factorio';
import { offsetToPosition, sourceFileId } from '@comblang/shared';

import { compileSourceProjectProgram } from './source-compilation.js';
import { runSourceCompilationProjectTests } from './source-compilation-test-runner.js';

describe('linked source project execution', () => {
  test.each([
    {
      name: 'reassigned captured binding',
      source: `let value = new Network();
function calc() { return value * 2; }
value = 5;
if (calc() !== 10) throw new Error('expected runtime numeric multiplication');`,
    },
    {
      name: 'local alias of a reassigned captured binding',
      source: `let value = new Network();
function calc() { const copy = value; return copy * 2; }
value = 5;
if (calc() !== 10) throw new Error('expected runtime numeric multiplication');`,
    },
    {
      name: 'destructured block shadow',
      source: `const value = new Network();
{
  const { value } = { value: 5 };
  if (value * 2 !== 10) throw new Error('expected runtime numeric multiplication');
}`,
    },
  ])('executes $name as numeric code without circuit producers', ({ source }) => {
    const result = compileSourceProjectProgram(
      { circuitEntry: 'main.ts', files: [{ path: 'main.ts', text: source }] },
      {},
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.compilation?.plan?.producers).toHaveLength(0);
  });

  test('executes one circuit graph and an independent TypeScript test graph', () => {
    const stages: string[] = [];
    const result = compileSourceProjectProgram(
      {
        circuitEntry: 'src/main.ts',
        testEntry: 'tests/circuit.test.ts',
        files: [
          {
            path: 'src/main.ts',
            text: `const output = new Network();
connect(output);
import { wire as connect } from '../lib/wire.ts';`,
          },
          {
            path: 'lib/wire.ts',
            text: `export { connect as wire };
const A = Signal('virtual', 'signal-A');
function connect(output: Ref<Network>): void {
  output += CC(2 * A);
}`,
          },
          {
            path: 'tests/circuit.test.ts',
            text: `test(\`linked helper output \${expected}\`, ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(expected);
});
import { expected } from './expected.ts';`,
          },
          {
            path: 'tests/expected.ts',
            text: 'export { expected };\nconst expected: number = 2;',
          },
        ],
      },
      {},
      { validateTestGraph: true },
      (stage) => stages.push(stage),
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.compilation?.plan?.producers).toHaveLength(1);
    expect(result.compilation?.plan?.producers[0]?.source.fileId).toBe('file:lib/wire.ts');
    expect(stages.filter((stage) => stage === 'execute')).toHaveLength(1);
    expect(result.linked?.circuit.modules.map(({ file }) => file.path)).toEqual([
      'lib/wire.ts',
      'src/main.ts',
    ]);

    const testGraph = result.linked?.test;
    expect(testGraph).toBeDefined();
    const run = runSourceCompilationProjectTests(result.compilation!, testGraph!);
    expect(run).toMatchObject({
      passed: 1,
      failed: 0,
      results: [{ name: 'linked helper output 2', status: 'passed' }],
    });
  });

  test('maps a type-erased test assertion back to its original module span', () => {
    const testText = `type ExpectedValue = number;

const expected: ExpectedValue = 12345;

test('mapped failure', ({ network, tick, expectSignal }) => {
  tick(1);
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(expected);
});`;
    const result = compileSourceProjectProgram(
      {
        circuitEntry: 'main.ts',
        testEntry: 'tests/circuit.test.ts',
        files: [
          { path: 'main.ts', text: 'const output = new Network();' },
          { path: 'tests/circuit.test.ts', text: testText },
        ],
      },
      {},
      { validateTestGraph: true },
    );

    expect(result.diagnostics).toEqual([]);
    const testGraph = result.linked?.test;
    if (result.compilation === undefined || testGraph === undefined)
      throw new Error('Expected the project test graph and circuit compilation.');

    const run = runSourceCompilationProjectTests(result.compilation, testGraph);
    const failure = run.results[0]!;
    expect(run).toMatchObject({ passed: 0, failed: 1 });
    expect(failure).toMatchObject({
      status: 'failed',
      sourceLocation: {
        path: 'tests/circuit.test.ts',
        kind: 'exact',
        span: { fileId: sourceFileId('tests/circuit.test.ts') },
      },
    });
    const span = failure.sourceLocation!.span;
    const position = offsetToPosition(testText, span.start);
    expect(position.line + 1).toBe(7);
    expect(testText.slice(span.start, span.end)).toContain('expectSignal');
  });

  test.each(['lib/fail.ts', 'lib/fail here.ts'])(
    'maps the first failing frame in %s',
    (helperPath) => {
      const helperText = `export function fail(): never {
  throw new Error('helper failed');
}`;
      const result = compileSourceProjectProgram(
        {
          circuitEntry: 'main.ts',
          testEntry: 'tests/circuit.test.ts',
          files: [
            { path: 'main.ts', text: 'const output = new Network();' },
            { path: helperPath, text: helperText },
            {
              path: 'tests/circuit.test.ts',
              text: `import { fail } from '../${helperPath}';
test('imported helper', () => {
  fail();
});`,
            },
          ],
        },
        {},
        { validateTestGraph: true },
      );

      expect(result.diagnostics).toEqual([]);
      const testGraph = result.linked?.test;
      if (result.compilation === undefined || testGraph === undefined)
        throw new Error('Expected the project test graph and circuit compilation.');
      const run = runSourceCompilationProjectTests(result.compilation, testGraph);
      const failure = run.results[0]!;

      expect(run).toMatchObject({ passed: 0, failed: 1 });
      expect(failure.sourceLocation).toMatchObject({ path: helperPath, kind: 'exact' });
      const position = offsetToPosition(helperText, failure.sourceLocation!.span.start);
      expect(position.line + 1).toBe(2);
      expect(
        helperText.slice(failure.sourceLocation!.span.start, failure.sourceLocation!.span.end),
      ).toContain("throw new Error('helper failed')");
    },
  );

  test('maps each registration of a shared callback when the failure has no stack frame', () => {
    const testText = `const fail = () => {
  throw 'opaque';
};
test('opaque failure', fail);
test('another opaque failure', fail);`;
    const result = compileSourceProjectProgram(
      {
        circuitEntry: 'main.ts',
        testEntry: 'tests/circuit.test.ts',
        files: [
          { path: 'main.ts', text: 'const output = new Network();' },
          { path: 'tests/circuit.test.ts', text: testText },
        ],
      },
      {},
      { validateTestGraph: true },
    );

    expect(result.diagnostics).toEqual([]);
    const testGraph = result.linked?.test;
    if (result.compilation === undefined || testGraph === undefined)
      throw new Error('Expected the project test graph and circuit compilation.');
    const run = runSourceCompilationProjectTests(result.compilation, testGraph);
    expect(run).toMatchObject({ passed: 0, failed: 2 });
    expect(
      run.results.map(({ sourceLocation }) => {
        expect(sourceLocation).toMatchObject({
          path: 'tests/circuit.test.ts',
          kind: 'registration',
        });
        return offsetToPosition(testText, sourceLocation!.span.start).line + 1;
      }),
    ).toEqual([4, 5]);
  });

  test.each([
    {
      name: 'top-level imported module failure',
      helper: `export const value = 1;
throw new Error('module init failed');`,
      entry: `import { value } from '../lib/fail.ts';
const output = new Network();
output += value;`,
      message: 'module init failed',
    },
    {
      name: 'exported function failure during a later call',
      helper: `export function fail(): never {
  throw new Error('later function failed');
}`,
      entry: `import { fail } from '../lib/fail.ts';
fail();`,
      message: 'later function failed',
    },
  ])('attributes $name to its module without inventing a span', ({ helper, entry, message }) => {
    const result = compileSourceProjectProgram(
      {
        circuitEntry: 'src/main.ts',
        files: [
          { path: 'src/main.ts', text: entry },
          { path: 'lib/fail.ts', text: helper },
        ],
      },
      {},
    );

    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'EX1001',
        fileId: 'file:lib/fail.ts',
        message: expect.stringContaining(message),
      }),
    );
    expect(result.diagnostics.find(({ code }) => code === 'EX1001')).not.toHaveProperty('span');
    expect(result.compilation?.plan).toBeUndefined();
  });

  test('keeps an ordinary const temporal dead zone as a runtime failure', () => {
    const result = compileSourceProjectProgram({
      circuitEntry: 'main.ts',
      files: [{ path: 'main.ts', text: 'const first = second;\nconst second = 1;' }],
    });

    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'EX1001',
        fileId: 'file:main.ts',
        message: expect.stringContaining('before initialization'),
      }),
    );
    expect(result.diagnostics[0]).not.toHaveProperty('span');
  });

  test('does not execute the circuit when test graph preflight fails', () => {
    const stages: string[] = [];
    const result = compileSourceProjectProgram(
      {
        circuitEntry: 'main.ts',
        testEntry: 'test.ts',
        files: [
          { path: 'main.ts', text: 'throw new Error("circuit must not execute");' },
          {
            path: 'test.ts',
            text: `import { missing } from './helper.ts'; test('blocked', () => missing);`,
          },
          { path: 'helper.ts', text: 'export const present = 1;' },
        ],
      },
      {},
      { validateTestGraph: true },
      (stage) => stages.push(stage),
    );

    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('does not export "missing"') }),
    );
    expect(stages).not.toContain('execute');
    expect(result.compilation?.execution).toBeUndefined();
  });
});
