import { signal, SparseBus } from '@comblang/factorio';
import { expect, test } from 'vitest';

import { compileSourceProgram } from './source-compilation.js';

test.each([
  ['implicit Each on both sides', 'a == b'],
  ['explicit Each on both sides', 'Each(a) == Each(b)'],
  ['implicit left, explicit right', 'a == b[EACH]'],
  ['explicit left, implicit right', 'a[EACH] == b'],
])('compares the same candidate identity with %s', (_label, condition) => {
  const text = `const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(${condition}).then(a);`;
  const result = compileSourceProgram({ path: 'each-comparison.factorio.ts', text });
  expect(result.pipelineDiagnostics).toEqual([]);
  const execution = result.execution!;
  expect(execution.circuit.ir.producers).toHaveLength(1);
  const A = signal('virtual', 'signal-A');
  const B = signal('virtual', 'signal-B');
  const C = signal('virtual', 'signal-C');
  const simulation = execution.circuit.createSimulation([
    {
      network: execution.network('a'),
      values: new SparseBus([
        [A, 2],
        [B, 4],
        [C, 7],
      ]),
    },
    {
      network: execution.network('b'),
      values: new SparseBus([
        [A, 2],
        [B, 9],
        [C, 7],
      ]),
    },
  ]);
  expect(simulation.step().read(execution.network('output').id).toJSON()).toEqual([
    { signal: A, value: 2 },
    { signal: C, value: 7 },
  ]);
});

test('normalizes a pair read to one Each operand on each written side', () => {
  const result = compileSourceProgram({
    path: 'pair-each-comparison.factorio.ts',
    text: `const red = new Network<R>();
const green = new Network<G>();
const inputs = pair(red, green);
const output = new Network();
output += when(inputs == inputs).then(inputs);`,
  });
  expect(result.pipelineDiagnostics).toEqual([]);
  const execution = result.execution!;
  expect(execution.circuit.ir.producers).toHaveLength(1);

  const A = signal('virtual', 'signal-A');
  const B = signal('virtual', 'signal-B');
  const simulation = execution.circuit.createSimulation([
    { network: execution.network('red'), values: new SparseBus([[A, 2]]) },
    {
      network: execution.network('green'),
      values: new SparseBus([
        [A, 3],
        [B, 7],
      ]),
    },
  ]);
  expect(simulation.step().read(execution.network('output').id).toJSON()).toEqual([
    { signal: A, value: 5 },
    { signal: B, value: 7 },
  ]);
});

test.each([
  ['a > b[A]', 'wildcard', 'signal'],
  ['a[A] < b', 'signal', 'wildcard'],
  ['a[A] < b[EACH]', 'signal', 'wildcard'],
  ['a[A] < b[B]', 'signal', 'signal'],
])('preserves operand roles and input masks for %s', (condition, leftKind, rightKind) => {
  const text = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(${condition}).then(a[A]);`;
  const result = compileSourceProgram({ path: 'signal-comparison.factorio.ts', text });
  expect(result.pipelineDiagnostics).toEqual([]);
  expect(result.execution!.circuit.ir.producers).toMatchObject([
    {
      kind: 'decider',
      config: {
        condition: {
          kind: 'compare',
          left: { kind: leftKind, refKind: 'single', network: result.execution!.network('a').id },
          right: { kind: rightKind, refKind: 'single', network: result.execution!.network('b').id },
        },
      },
    },
  ]);
});

test.each([
  'Anything(b)',
  'Everything(b)',
  'Any(b)',
  'All(b)',
  'b[ANYTHING]',
  'b[EVERYTHING]',
  'b[ANY]',
  'b[ALL]',
])('rejects a right-hand %s without moving it to the left', (right) => {
  const text = `const A = Signal('virtual', 'signal-A');
const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(a[A] > ${right}).then(a[A]);`;
  const result = compileSourceProgram({ path: 'invalid-right-wildcard.factorio.ts', text });
  const comparison = `a[A] > ${right}`;
  expect(result.pipelineDiagnostics).toContainEqual(
    expect.objectContaining({
      code: 'EX1001',
      severity: 'error',
      span: {
        fileId: result.fileId,
        start: text.indexOf(comparison),
        end: text.indexOf(comparison) + comparison.length,
      },
    }),
  );
  expect(result.execution).toBeUndefined();
});

test('checks the reported standalone factory without making unused output an error', () => {
  const result = compileSourceProgram({
    path: 'standalone-each-equality.factorio.ts',
    text: 'const a = new Network(), b = new Network(); when(a == b).then(a);',
  });
  expect(result.pipelineDiagnostics).toEqual([
    expect.objectContaining({
      code: 'CL2001',
      severity: 'warning',
    }),
  ]);
  expect(result.execution!.circuit.ir.producers).toHaveLength(1);
});

test.each([
  'Anything(b)',
  'Everything(b)',
  'Any(b)',
  'All(b)',
  'b[ANYTHING]',
  'b[EVERYTHING]',
  'b[ANY]',
  'b[ALL]',
])('rejects a numeric left operand compared to right-hand %s', (right) => {
  const comparison = `0 < ${right}`;
  const text = `const A = Signal('virtual', 'signal-A');\nconst b = new Network();\nconst output = new Network();\noutput += when(${comparison}).then(1 * A);`;
  const result = compileSourceProgram({ path: 'numeric-left-wildcard.factorio.ts', text });
  expect(result.pipelineDiagnostics).toContainEqual(
    expect.objectContaining({
      severity: 'error',
      span: {
        fileId: result.fileId,
        start: text.indexOf(comparison),
        end: text.indexOf(comparison) + comparison.length,
      },
    }),
  );
  expect(result.execution).toBeUndefined();
});
