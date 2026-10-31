import { transformElaborationModule } from '@comblang/compiler/elaboration-transform';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import { signal, SparseBus } from '@comblang/factorio';
import { parseFile } from '@comblang/language';
import type { SourceFileId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { elaborateDirectPlan, tryElaborateDirectPlan } from './direct-plan.js';
import { RuntimeDiagnosticError } from './elaboration.js';
import { executeElaborationProgram } from './elaboration-program.js';
import { compileSourceProgram } from './source-compilation.js';

describe('direct plan execution', () => {
  test('materializes a pair Selector through replay, color solving, debug, and simulation', () => {
    const A = signal('virtual', 'signal-A');
    const B = signal('virtual', 'signal-B');
    const plan: DirectElaborationPlan = {
      format: 'comblang-direct-plan',
      networks: [
        {
          name: 'red',
          fixedColor: 'red',
          source: { fileId: 'selector.ts' as SourceFileId, start: 0, end: 1 },
          instancePath: [],
        },
        {
          name: 'green',
          fixedColor: 'green',
          source: { fileId: 'selector.ts' as SourceFileId, start: 2, end: 3 },
          instancePath: [],
        },
        {
          name: 'out',
          source: { fileId: 'selector.ts' as SourceFileId, start: 4, end: 5 },
          instancePath: [],
        },
      ],
      producers: [
        {
          kind: 'selector',
          operation: 'select',
          input: { refKind: 'pair', networks: ['red', 'green'] },
          selectMax: true,
          index: 0,
          destinations: [
            {
              network: 'out',
              source: { fileId: 'selector.ts' as SourceFileId, start: 6, end: 7 },
              instancePath: [],
            },
          ],
          source: { fileId: 'selector.ts' as SourceFileId, start: 6, end: 7 },
          instancePath: [],
        },
      ],
      entities: [],
    };

    const executed = elaborateDirectPlan(plan);

    expect(executed.circuit.ir.producers).toHaveLength(1);
    expect(executed.circuit.ir.producers[0]).toMatchObject({
      kind: 'selector',
      config: { operation: 'select', selectMax: true, index: 0 },
    });
    expect(executed.circuit.ir.networks.map(({ name, color }) => ({ name, color }))).toEqual([
      { name: 'red', color: 'red' },
      { name: 'green', color: 'green' },
      { name: 'out', color: 'red' },
    ]);
    executed.structure().toHaveProducerCounts({ selector: 1 });

    const simulation = executed.circuit.createSimulation([
      { network: executed.network('red'), values: new SparseBus([[A, 2]]) },
      { network: executed.network('green'), values: new SparseBus([[B, 1]]) },
    ]);
    const snapshot = simulation.step();

    expect(snapshot.read(executed.network('out').id).toJSON()).toEqual([{ signal: A, value: 2 }]);
  });

  test('rejects malformed and ambiguous root Network alias descriptors', () => {
    const parsed = parseFile({
      path: 'alias-schema.factorio.ts',
      text: 'const first = new Network(); const second = new Network(); const alias = first;',
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const malformed = {
      ...plan,
      networkAliases: [{ ...plan.networkAliases![0]!, network: 'missing' }],
    };
    expect(tryElaborateDirectPlan(malformed).diagnostics).toMatchObject([
      { code: 'RT1001', message: 'Invalid Network alias descriptor in direct plan.' },
    ]);
    const ambiguous = {
      ...plan,
      networkAliases: [
        plan.networkAliases![0]!,
        { ...plan.networkAliases![0]!, network: 'second' },
      ],
    };
    const execution = elaborateDirectPlan(ambiguous);
    expect(() => execution.network('alias')).toThrowError(
      expect.objectContaining({ code: 'DBG1002', scopePath: [] }),
    );
  });

  test('rejects the pre-discriminant direct-plan schema', () => {
    const parsed = parseFile({ path: 'schema.factorio.ts', text: 'const input = new Network();' });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const legacy = { ...plan, version: 1 } as unknown as DirectElaborationPlan;

    expect(() => elaborateDirectPlan(legacy)).toThrowError(RuntimeDiagnosticError);
    expect(tryElaborateDirectPlan(legacy).diagnostics).toMatchObject([
      { code: 'RT1001', severity: 'error' },
    ]);
  });

  test('retains capability audit metadata after direct-plan lowering', () => {
    const parsed = parseFile({
      path: 'capability-audit.factorio.ts',
      text: `function Scale(input: Readonly<Network<R>>): Network { return input + 1; }
const input = new Network<R>();
const output: Network = Scale(input);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const executed = elaborateDirectPlan(plan);

    expect(executed.capabilityUses).toMatchObject([
      { network: 'input', capability: 'readonly', parameter: 'input', fixedColor: 'red' },
    ]);
    expect(executed.capabilityUses).toEqual(plan.capabilityUses);
  });

  test('carries every Phase 4 descriptor through executed source into EG and NCIR', () => {
    const parsed = parseFile({
      path: 'phase-4-acceptance.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
function Inspect(input: Readonly<Network<R>>, output: Ref<Network<G>>): void {
  output += input + 1;
}
function Pass(input: Move<Network>): Network { return input; }
const red = new Network<R>();
const green = new Network<G>();
Inspect(red, green);
const observed: Network = pair(red, green)[A] + 0;
let moving = new Network();
moving = Pass(moving);
const destination = new Network();
const source = new Network();
destination.take(source);`,
    });
    const plan = executeElaborationProgram(transformElaborationModule(parsed));
    const executed = elaborateDirectPlan(plan);

    expect(plan.capabilityUses).toMatchObject([
      { network: 'red', capability: 'readonly', parameter: 'input', fixedColor: 'red' },
      { network: 'green', capability: 'ref', parameter: 'output', fixedColor: 'green' },
      { network: 'moving', capability: 'move', parameter: 'input' },
    ]);
    expect(plan.networkPairs).toMatchObject([{ networks: ['red', 'green'] }]);
    expect(plan.networkTransfers).toContainEqual(
      expect.objectContaining({ destination: 'destination', source: 'source' }),
    );
    expect(executed.capabilityUses).toEqual(plan.capabilityUses);
    expect(executed.circuit.graph.networks.map(({ name }) => name)).toContain('destination');
    expect(executed.circuit.ir.networks.map(({ name }) => name)).not.toContain('source');
    expect(executed.circuit.ir.producers).toContainEqual(
      expect.objectContaining({
        kind: 'arithmetic',
        config: expect.objectContaining({
          left: expect.objectContaining({ kind: 'signal', refKind: 'pair' }),
        }),
      }),
    );
  });

  test('returns a source-aware runtime diagnostic for a mutated current plan', () => {
    const compilation = compileSourceProgram({
      path: 'invalid-plan.factorio.ts',
      text: `function Scale(input: Readonly<Network>): Network {
  return input * 10;
}
const input = new Network<R>();
const output: Network = Scale(input);`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const plan = compilation.plan!;
    const producer = plan.producers[0]!;
    const attachment = producer.destinations[0]!;
    const invalidPlan = {
      ...plan,
      producers: [
        {
          ...producer,
          destinations: [{ ...attachment, network: 'missing' }],
        },
      ],
    };

    const result = tryElaborateDirectPlan(invalidPlan);
    expect(result.execution).toBeUndefined();
    expect(result.diagnostics).toEqual([
      {
        code: 'RT1004',
        severity: 'error',
        message: '$.producers[0].destinations[0]: invalid attachment destination.',
        span: attachment.source,
      },
    ]);
    expect(() => elaborateDirectPlan(invalidPlan)).toThrowError(RuntimeDiagnosticError);
  });

  test('keeps MemoCell feedback values on the executed-source path', () => {
    const compilation = compileSourceProgram({
      path: 'memo-cell.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
function MemoCell(input: Readonly<Network>): Network {
  let out = new Network();
  let mem = new Network();
  to(out, mem) += input + 0;
  to(out, mem) += when(input == 0 && mem != 0).then(mem);
  return out;
}
const input = new Network();
const output: Network = MemoCell(input);`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const execution = compilation.execution!;
    const A = signal('virtual', 'signal-A');
    const simulation = execution.circuit.createSimulation([
      { network: execution.network('input'), values: new SparseBus([[A, 42]]) },
    ]);

    expect(execution.circuit.graph.producers).toHaveLength(2);
    expect(execution.circuit.graph.attachments).toHaveLength(4);
    const values = [simulation.step(), simulation.step(), simulation.step()].map((tick) =>
      tick.read(execution.network('output').id).get(A),
    );
    expect(values).toEqual([42, 42, 42]);
  });

  test('solves source Arithmetic fan-out colors and preserves both buses', () => {
    const compilation = compileSourceProgram({
      path: 'fan-out.factorio.ts',
      text: `const input = new Network<R>();
const output = new Network();
const mirror = new Network();
const producer = input + 0;
producer.to(output, mirror);`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const execution = compilation.execution!;
    const A = signal('virtual', 'signal-A');
    const simulation = execution.circuit.createSimulation([
      { network: execution.network('input'), values: new SparseBus([[A, 7]]) },
    ]);
    const snapshot = simulation.step();
    const colors = new Map(execution.circuit.ir.networks.map(({ name, color }) => [name, color]));

    expect(execution.circuit.graph.attachments).toHaveLength(2);
    expect(colors.get('output')).not.toBe(colors.get('mirror'));
    expect(snapshot.read(execution.network('output').id).get(A)).toBe(7);
    expect(snapshot.read(execution.network('mirror').id).get(A)).toBe(7);

    const conflict = compileSourceProgram({
      path: 'fan-out-color-conflict.factorio.ts',
      text: `const input = new Network();
const output = new Network<R>();
const mirror = new Network<R>();
const producer = input + 0;
producer.to(output, mirror);`,
    });
    expect(conflict.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'RT2010', severity: 'error' }),
    );
    expect(conflict.execution).toBeUndefined();
  });

  test('solves source Constant fan-out colors and preserves both buses', () => {
    const compilation = compileSourceProgram({
      path: 'constant-fanout.factorio.ts',
      text: `const A = Signal("virtual", "signal-A");
const first = new Network();
const second = new Network();
to(first, second) += CC(9 * A);`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const execution = compilation.execution!;
    const A = signal('virtual', 'signal-A');
    const snapshot = execution.circuit.createSimulation().step();
    const colors = new Map(execution.circuit.ir.networks.map(({ name, color }) => [name, color]));

    expect(colors.get('first')).not.toBe(colors.get('second'));
    expect(snapshot.read(execution.network('first').id).get(A)).toBe(9);
    expect(snapshot.read(execution.network('second').id).get(A)).toBe(9);
  });

  test('keeps two-Network signal comparison colors, output, and fixed-color refusal', () => {
    const source = `const A = Signal("virtual", "signal-A");
function Greater(value: Readonly<Network>, threshold: Readonly<Network>): DeciderCombinator {
  return IF(value[A] > threshold[A], value[A]);
}
const value = new Network<R>();
const threshold = new Network();
const output = new Network();
output += Greater(value, threshold);`;
    const compilation = compileSourceProgram({
      path: 'network-comparison.factorio.ts',
      text: source,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const execution = compilation.execution!;
    const A = signal('virtual', 'signal-A');
    const simulation = execution.circuit.createSimulation([
      { network: execution.network('value'), values: new SparseBus([[A, 41]]) },
      { network: execution.network('threshold'), values: new SparseBus([[A, 40]]) },
    ]);
    const colors = new Map(execution.circuit.ir.networks.map(({ name, color }) => [name, color]));

    expect(colors.get('value')).toBe('red');
    expect(colors.get('threshold')).toBe('green');
    expect(simulation.step().read(execution.network('output').id).get(A)).toBe(41);

    const conflict = compileSourceProgram({
      path: 'network-comparison-conflict.factorio.ts',
      text: source.replace(
        'const threshold = new Network();',
        'const threshold = new Network<R>();',
      ),
    });
    expect(conflict.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'RT2010', severity: 'error' }),
    );
    expect(conflict.execution).toBeUndefined();
  });

  test('retains compound and negated source IF comparisons in one Decider', () => {
    const compilation = compileSourceProgram({
      path: 'compound-if.factorio.ts',
      text: `function Window(input: Readonly<Network>): DeciderCombinator {
  return IF(!(40 >= input || input >= 50) || input === 100, input);
}
const input = new Network<R>();
const output = new Network();
output += Window(input);`,
    });
    expect(compilation.pipelineDiagnostics).toEqual([]);
    const execution = compilation.execution!;
    const producer = compilation.plan?.producers[0];
    expect(compilation.plan?.producers).toHaveLength(1);
    expect(producer).toMatchObject({
      kind: 'decider',
      condition: {
        kind: 'or',
        conditions: [
          {
            kind: 'and',
            conditions: [
              { kind: 'compare-each', comparator: '>', constant: 40 },
              { kind: 'compare-each', comparator: '<', constant: 50 },
            ],
          },
          { kind: 'compare-each', comparator: '=', constant: 100 },
        ],
      },
    });

    const A = signal('virtual', 'signal-A');
    const read = (value: number) => {
      const simulation = execution.circuit.createSimulation([
        { network: execution.network('input'), values: new SparseBus([[A, value]]) },
      ]);
      return simulation.step().read(execution.network('output').id).get(A);
    };
    expect([read(41), read(40), read(50), read(100)]).toEqual([41, 0, 0, 100]);
  });

  test('checks standalone producer topology after its unused-output warning', () => {
    const compilation = compileSourceProgram({
      path: 'standalone-arithmetic.factorio.ts',
      text: `const a = new Network();
const b = new Network();
a + b;`,
    });

    expect(compilation.plan?.producers).toMatchObject([
      { kind: 'arithmetic', destinations: [{ network: expect.any(String) }] },
    ]);
    const primary = compilation.plan!.producers[0]!.destinations[0]!.network;
    expect(primary).toMatch(/^\$combinator:/);
    expect(compilation.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
    expect(compilation.execution?.circuit.graph.producers).toHaveLength(1);
    const attachments = compilation.execution!.circuit.graph.attachments;
    expect(attachments).toHaveLength(1);
    expect(attachments[0]?.network).toBe(compilation.execution!.network(primary).id);

    const conflict = compileSourceProgram({
      path: 'standalone-arithmetic-color-conflict.factorio.ts',
      text: `const a = new Network<R>();
const b = new Network<R>();
a + b;`,
    });
    expect(conflict.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'RT2010', severity: 'error' }),
    );
    expect(conflict.execution).toBeUndefined();
  });

  test('rejects a global odd cycle of source Arithmetic color constraints', () => {
    const compilation = compileSourceProgram({
      path: 'odd-color-cycle.factorio.ts',
      text: `const a = new Network();
const b = new Network();
const c = new Network();
const first = new Network();
const second = new Network();
const third = new Network();
first += a + b;
second += b + c;
third += c + a;`,
    });

    expect(compilation.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'RT2010', severity: 'error' }),
    );
    expect(compilation.execution).toBeUndefined();
  });
});
