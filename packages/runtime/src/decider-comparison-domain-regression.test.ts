import { signal, SparseBus } from '@comblang/factorio';
import { generateBlueprintJson } from '@comblang/compiler/blueprint-json';
import {
  createTrustedEntityReplayContext,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import type { EntityPrototype } from '@comblang/prototypes';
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

const A = signal('virtual', 'signal-A');
const B = signal('virtual', 'signal-B');
const C = signal('virtual', 'signal-C');
const comparisonCases = [
  ['>', '>', '>', [{ signal: C, value: 7 }], []],
  ['<', '<', '<', [{ signal: B, value: 5 }], [{ signal: A, value: 2 }]],
  ['==', '=', '=', [{ signal: A, value: 3 }], [{ signal: A, value: 1 }]],
  [
    '!=',
    '!=',
    '≠',
    [
      { signal: B, value: 5 },
      { signal: C, value: 7 },
    ],
    [{ signal: A, value: 2 }],
  ],
  [
    '>=',
    '>=',
    '≥',
    [
      { signal: A, value: 3 },
      { signal: C, value: 7 },
    ],
    [{ signal: A, value: 1 }],
  ],
  [
    '<=',
    '<=',
    '≤',
    [
      { signal: A, value: 3 },
      { signal: B, value: 5 },
    ],
    [{ signal: A, value: 3 }],
  ],
] as const;

const comparisonInputs = [
  {
    network: 'a',
    values: new SparseBus([
      [A, 3],
      [B, 5],
      [C, 7],
    ]),
  },
  {
    network: 'b',
    values: new SparseBus([
      [A, 3],
      [B, 7],
      [C, 5],
    ]),
  },
] as const;

test.each(comparisonCases)(
  'source Each/Each %s preserves written operands and fixed passing bus',
  (operator, comparator, nativeComparator, expected) => {
    const result = compileSourceProgram({
      path: 'each-each-comparison-matrix.factorio.ts',
      text: `const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(a ${operator} b).then(a);`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    const execution = result.execution!;
    expect(execution.circuit.ir.producers).toHaveLength(1);
    expect(execution.circuit.ir.producers[0]).toMatchObject({
      kind: 'decider',
      config: {
        condition: {
          kind: 'compare',
          comparator,
          left: {
            kind: 'wildcard',
            value: 'each',
            refKind: 'single',
            network: execution.network('a').id,
          },
          right: {
            kind: 'wildcard',
            value: 'each',
            refKind: 'single',
            network: execution.network('b').id,
          },
        },
      },
    });
    const exportedDecider = generateBlueprintJson(
      result.resolvedCircuit!.ir,
    ).blueprint.entities.find(({ name }) => name === 'decider-combinator');
    expect(exportedDecider?.control_behavior).toMatchObject({
      decider_conditions: {
        conditions: [
          {
            first_signal: { type: 'virtual', name: 'signal-each' },
            first_signal_networks: { red: true, green: false },
            comparator: nativeComparator,
            second_signal: { type: 'virtual', name: 'signal-each' },
            second_signal_networks: { red: false, green: true },
          },
        ],
      },
    });
    const simulation = execution.circuit.createSimulation(
      comparisonInputs.map(({ network, values }) => ({
        network: execution.network(network),
        values,
      })),
    );
    expect(simulation.step().read(execution.network('output').id).toJSON()).toEqual(expected);
  },
);

test.each(comparisonCases)(
  'source concrete/Each %s preserves source semantics and normalizes its native row',
  (operator, comparator, nativeComparator, _eachExpected, expected) => {
    const result = compileSourceProgram({
      path: 'concrete-each-comparison-matrix.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(a[A] ${operator} b).then(1 * A);`,
    });
    expect(result.pipelineDiagnostics).toEqual([]);
    const execution = result.execution!;
    expect(execution.circuit.ir.producers).toHaveLength(1);
    expect(execution.circuit.ir.producers[0]).toMatchObject({
      kind: 'decider',
      config: {
        condition: {
          kind: 'compare',
          comparator,
          left: {
            kind: 'signal',
            signal: A,
            refKind: 'single',
            network: execution.network('a').id,
          },
          right: {
            kind: 'wildcard',
            value: 'each',
            refKind: 'single',
            network: execution.network('b').id,
          },
        },
      },
    });
    const exportedDecider = generateBlueprintJson(
      result.resolvedCircuit!.ir,
    ).blueprint.entities.find(({ name }) => name === 'decider-combinator');
    const normalizedComparator =
      nativeComparator === '>'
        ? '<'
        : nativeComparator === '<'
          ? '>'
          : nativeComparator === '≥'
            ? '≤'
            : nativeComparator === '≤'
              ? '≥'
              : nativeComparator;
    expect(exportedDecider?.control_behavior).toMatchObject({
      decider_conditions: {
        conditions: [
          {
            first_signal: { type: 'virtual', name: 'signal-each' },
            first_signal_networks: { red: false, green: true },
            comparator: normalizedComparator,
            second_signal: { type: 'virtual', name: 'signal-A' },
            second_signal_networks: { red: true, green: false },
          },
        ],
      },
    });
    const simulation = execution.circuit.createSimulation(
      comparisonInputs.map(({ network, values }) => ({
        network: execution.network(network),
        values,
      })),
    );
    expect(simulation.step().read(execution.network('output').id).toJSON()).toEqual(expected);
  },
);

test('preserves right Each through IF negation and exact compound conditions', () => {
  const profile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: 'entity:decider-combinator',
      profileId: 'profile:right-each-composition-decider' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'decider-combinator',
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'right-each-composition-evidence',
    policyIdentity: 'right-each-composition-policy',
    profiles: [profile],
  });
  const deciderPrototype: EntityPrototype = {
    key: 'entity:decider-combinator',
    name: 'decider-combinator',
    type: 'decider-combinator',
    tileWidth: 1,
    tileHeight: 1,
  };
  const result = compileSourceProgram(
    {
      path: 'right-each-composition.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const X = Signal('virtual', 'signal-X');
const a = new Network<R>();
const b = new Network<G>();
const inverted = IF(!(a[A] > b), 1 * X);
const exact = Decider({ condition: (a[A] > b) || (a[A] == b), outputs: [1 * X] });
const invertedOutput = new Network();
const exactOutput = new Network();
invertedOutput += inverted;
exactOutput += exact;`,
    },
    {
      trustedEntityReplayContext,
      entityPrototypeResolver: {
        database: trustedEntityReplayContext.database,
        getEntity(nameOrKey) {
          return nameOrKey === deciderPrototype.key || nameOrKey === deciderPrototype.name
            ? deciderPrototype
            : undefined;
        },
      },
    },
  );
  expect(result.pipelineDiagnostics).toEqual([]);
  const execution = result.execution!;
  expect(execution.circuit.ir.producers).toHaveLength(2);
  expect(execution.circuit.ir.producers[0]).toMatchObject({
    kind: 'decider',
    config: {
      condition: {
        kind: 'compare',
        comparator: '<=',
        left: {
          kind: 'signal',
          signal: A,
          refKind: 'single',
          network: execution.network('a').id,
        },
        right: {
          kind: 'wildcard',
          value: 'each',
          refKind: 'single',
          network: execution.network('b').id,
        },
      },
    },
  });
  expect(execution.circuit.ir.producers[1]).toMatchObject({
    kind: 'decider',
    config: {
      condition: {
        kind: 'or',
        conditions: [
          {
            kind: 'compare',
            comparator: '>',
            left: { kind: 'signal', signal: A, network: execution.network('a').id },
            right: { kind: 'wildcard', value: 'each', network: execution.network('b').id },
          },
          {
            kind: 'compare',
            comparator: '=',
            left: { kind: 'signal', signal: A, network: execution.network('a').id },
            right: { kind: 'wildcard', value: 'each', network: execution.network('b').id },
          },
        ],
      },
    },
  });
  const simulation = execution.circuit.createSimulation(
    comparisonInputs.map(({ network, values }) => ({
      network: execution.network(network),
      values,
    })),
  );
  const snapshot = simulation.step();
  expect(snapshot.read(execution.network('invertedOutput').id).toJSON()).toEqual([
    { signal: signal('virtual', 'signal-X'), value: 3 },
  ]);
  expect(snapshot.read(execution.network('exactOutput').id).toJSON()).toEqual([
    { signal: signal('virtual', 'signal-X'), value: 1 },
  ]);
});

test('locates a same-color conflict introduced by the right Each network', () => {
  const condition = 'a[A] > b';
  const expression = `when(${condition})`;
  const text = `const A = Signal('virtual', 'signal-A');
const a = new Network<R>();
const b = new Network<R>();
const output = new Network();
output += when(${condition}).then(1 * A);`;
  const result = compileSourceProgram({ path: 'right-each-same-color.factorio.ts', text });
  expect(result.pipelineDiagnostics).toContainEqual(
    expect.objectContaining({
      code: 'RT2010',
      severity: 'error',
      span: {
        fileId: result.fileId,
        start: text.indexOf(expression),
        end: text.indexOf(expression) + expression.length,
      },
      related: [
        expect.objectContaining({ message: expect.stringContaining('Network a') }),
        expect.objectContaining({ message: expect.stringContaining('Network b') }),
      ],
    }),
  );
  expect(result.execution).toBeUndefined();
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
