import { expect, test } from 'vitest';
import { compileSourceProgram } from './source-compilation.js';

// This checks the target syntax for a future import planner, not its generation.
test('a topologically ordered IF binds two fixed colors without creating a second Decider', () => {
  const built = compileSourceProgram(
    {
      path: 'example.factorio.ts',
      text: `
const A = Signal("virtual", "signal-A");
const input: Network<R> = CC(5 * A);
let [red, green]: [Network<R>, Network<G>] = IF(input[A] > 0, 1 * A);
const redResult: Network<R> = red[A] + 1;
const greenResult: Network<G> = green[A] + 2;
`,
    },
    {},
  );
  expect(built.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual([]);
  const ir = built.resolvedCircuit?.ir;
  if (ir === undefined) throw new Error('Expected compiled circuit.');
  expect(ir.producers.map(({ kind }) => kind)).toEqual([
    'constant',
    'decider',
    'arithmetic',
    'arithmetic',
  ]);
  const decider = ir.producers[1]!;
  const consumers = ir.producers.slice(2);
  const inputIds = consumers.map((producer) => {
    if (producer.kind !== 'arithmetic' || producer.config.left.kind !== 'signal') {
      throw new Error('Expected a consumer of one Signal.');
    }
    const operand = producer.config.left;
    if (operand.refKind !== 'single') throw new Error('Expected one Network input.');
    return operand.network;
  });
  const outputIds = decider.destinations;
  expect(inputIds).toEqual(outputIds);
  expect(
    inputIds.map((id) => ir.networks.find((network) => network.id === id)?.fixedColor),
  ).toEqual(['red', 'green']);
});
