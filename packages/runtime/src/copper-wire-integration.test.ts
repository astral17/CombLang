import { loadPrototypeDatabase } from '@comblang/prototypes';
import { transformElaborationModule } from '@comblang/compiler';
import { generateBlueprintJson } from '@comblang/compiler/blueprint-json';
import { validateResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import { parseFile } from '@comblang/language';
import builtinPrototypeDatabase from '../../prototypes/generated/space-age-2.1.24.json';
import { describe, expect, test } from 'vitest';

import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from './entity-provisioning.js';
import { executeResolvedDirectPlan, validateCanonicalDirectPlan } from './direct-plan.js';
import { validateDirectPlanEnvelope } from './direct-plan-validation.js';
import {
  ElaborationOperationLimitError,
  executeElaborationProgram,
} from './elaboration-program.js';
import { compileSourceProgram } from './source-compilation.js';

async function compileCopperSource(path: string, text: string) {
  const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
  const provisioned = new EntityProvisioningService().provision(
    prototypes,
    conservativeEntityProvisioningPolicy,
  );
  const compilation = compileSourceProgram(
    { path, text },
    {
      prototypes,
      trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
      entityPrototypeResolver: provisioned.entityPrototypeResolver,
    },
  );
  return { provisioned, compilation };
}

describe('provider-backed copper wire endpoints', () => {
  test('binds standard combinator contacts through provider authority and native export', async () => {
    const source = [
      "const A = Signal('virtual', 'signal-A');",
      'const inputRed = new Network<R>();',
      'const inputGreen = new Network<G>();',
      'const outputRed = new Network<R>();',
      'const outputGreen = new Network<G>();',
      'const redInput = CC(1 * A);',
      'const greenInput = CC(2 * A);',
      'inputRed += redInput;',
      'inputGreen += greenInput;',
      "const arithmetic = Arithmetic({ left: inputRed[A], operation: 'add', right: inputGreen[A], output: A });",
      'const decider = Decider({ condition: inputRed[A] > 0, outputs: [inputRed[A]] });',
      "const selector = Selector({ input: inputRed, operation: 'count', output: A });",
      'outputRed += arithmetic;',
      'outputGreen += arithmetic;',
      'outputRed += decider;',
      'outputRed += selector;',
      'const redPeer = CC(3 * A);',
      'const greenPeer = CC(4 * A);',
      'outputRed += redPeer;',
      'outputGreen += greenPeer;',
      'redInput.bind(1, arithmetic.port(1));',
      "greenInput.bind(2, arithmetic.port('combinator_input_green'));",
      "arithmetic.bind(3, redPeer.port('circuit_red'));",
      'arithmetic.bind(4, greenPeer.port(2));',
      'decider.bind(3, redPeer.port(1));',
      'selector.bind(3, redPeer.port(1));',
    ].join('\n');
    const { provisioned, compilation } = await compileCopperSource(
      'provider-combinator-physical-endpoints.factorio.ts',
      source,
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(
      validateCanonicalDirectPlan(compilation.plan!, provisioned.trustedEntityReplayContext)
        .diagnostics,
    ).toEqual([]);

    const replay = executeResolvedDirectPlan(compilation.plan!, compilation.resolvedCircuit!);
    const blueprint = generateBlueprintJson(replay.circuit.ir).blueprint;
    const constants = blueprint.entities
      .filter(({ name }) => name === 'constant-combinator')
      .map(({ entity_number }) => entity_number);
    const entityByName = new Map(
      blueprint.entities
        .filter(({ name }) => name !== 'constant-combinator')
        .map(({ name, entity_number }) => [name, entity_number]),
    );
    const arithmetic = entityByName.get('arithmetic-combinator')!;
    const decider = entityByName.get('decider-combinator')!;
    const selector = entityByName.get('selector-combinator')!;
    const expectedEdges = [
      [constants[0], 1, arithmetic, 1],
      [constants[1], 2, arithmetic, 2],
      [arithmetic, 3, constants[2], 1],
      [arithmetic, 4, constants[3], 2],
      [decider, 3, constants[2], 1],
      [selector, 3, constants[2], 1],
    ];
    for (const edge of expectedEdges) expect(blueprint.wires).toContainEqual(edge);
  });

  test.each([
    'port + 1',
    '1 * port',
    'port > 0',
    'port == 1',
    '-port',
    'Number(port)',
    'Number([port])',
    'String(port)',
  ])('rejects numeric use of an opaque electrical endpoint: %s', async (expression) => {
    const text = `const pole = Entity('small-electric-pole');\nconst port = pole.port('pole_copper');\nconst invalid = ${expression};`;
    const { compilation } = await compileCopperSource('copper-endpoint-domain.factorio.ts', text);
    const failure = compilation.pipelineDiagnostics.find(({ severity }) => severity === 'error');
    expect(failure).toMatchObject({
      code: 'RT2031',
      message: expect.stringMatching(/physical|copper|electrical/i),
      span: {
        fileId: compilation.fileId,
        start: text.indexOf(expression),
        end: text.indexOf(expression) + expression.length,
      },
    });
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test('preserves object identity checks for opaque electrical endpoints', async () => {
    const { compilation } = await compileCopperSource(
      'copper-endpoint-identity.factorio.ts',
      [
        "const pole = Entity('small-electric-pole');",
        "const port = pole.port('pole_copper');",
        'const same = port === port;',
        'const sameByObjectIs = Object.is(port, port);',
      ].join('\n'),
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan?.copperWires).toBeUndefined();
  });

  test('charges each public copper port operation once against the DSL-call budget', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const program = transformElaborationModule(
      parseFile({
        path: 'copper-port-budget.factorio.ts',
        text: [
          "const pole = Entity('small-electric-pole');",
          "const first = pole.port('pole_copper');",
          "const second = pole.port('pole_copper');",
        ].join('\n'),
      }),
    );
    const options = {
      prototypes,
      trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
      entityPrototypeResolver: provisioned.entityPrototypeResolver,
    };

    expect(() =>
      executeElaborationProgram(program, { ...options, dslCallBudget: 3 }),
    ).not.toThrow();
    expect(() => executeElaborationProgram(program, { ...options, dslCallBudget: 2 })).toThrow(
      ElaborationOperationLimitError,
    );
  });

  test('captures, replays and exports separate copper wires with exact native IDs', async () => {
    const source = [
      "const A = Signal('virtual', 'signal-A');",
      'const red = new Network<R>();',
      'const green = new Network<G>();',
      'red += CC(1 * A);',
      'green += CC(2 * A);',
      "const first = Entity('small-electric-pole').at(0, 0);",
      "const second = Entity('big-electric-pole').at(3, 0);",
      "const sw = Entity('power-switch').at(1, 1);",
      'first(red);',
      'green += first;',
      "first.bind('pole_copper', second.port('pole_copper'));",
      "const leftPorts = [sw.port('power_switch_left_copper')];",
      'function SwitchLeft() { return leftPorts[0]; }',
      'first.bind(defines.wire_connector_id.pole_copper, SwitchLeft());',
      "second.bind('pole_copper', sw.port(defines.wire_connector_id.power_switch_right_copper));",
      "second.bind('pole_copper', first.port('pole_copper'));",
    ].join('\n');
    const { provisioned, compilation } = await compileCopperSource(
      'provider-copper-pole-switch.factorio.ts',
      source,
    );
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    const plan = compilation.plan!;
    const resolved = compilation.resolvedCircuit!;
    expect(plan.copperWires).toHaveLength(3);
    expect(resolved.ir.copperWires).toEqual(plan.copperWires);
    expect(
      resolved.ir.entities
        .filter(({ prototypeName }) =>
          ['small-electric-pole', 'big-electric-pole', 'power-switch'].includes(prototypeName),
        )
        .map(({ prototypeName, copperWireConnectorIds }) => [
          prototypeName,
          copperWireConnectorIds,
        ]),
    ).toEqual([
      ['small-electric-pole', [5]],
      ['big-electric-pole', [5]],
      ['power-switch', [5, 6]],
    ]);
    expect(
      validateCanonicalDirectPlan(plan, provisioned.trustedEntityReplayContext).diagnostics,
    ).toEqual([]);

    const replay = executeResolvedDirectPlan(plan, resolved);
    const blueprint = generateBlueprintJson(replay.circuit.ir).blueprint;
    const entityNumbers = new Map(
      blueprint.entities.map(({ entity_number, name }) => [name, entity_number]),
    );
    const firstNumber = entityNumbers.get('small-electric-pole');
    const secondNumber = entityNumbers.get('big-electric-pole');
    const switchNumber = entityNumbers.get('power-switch');
    expect(firstNumber).toBeDefined();
    expect(secondNumber).toBeDefined();
    expect(switchNumber).toBeDefined();
    const nativeCopperWires = blueprint.wires
      .filter(([, fromConnector, , toConnector]) => fromConnector >= 5 || toConnector >= 5)
      .map((wire) => [...wire]);
    expect(nativeCopperWires).toEqual([
      [firstNumber, 5, secondNumber, 5],
      [firstNumber, 5, switchNumber, 5],
      [secondNumber, 5, switchNumber, 6],
    ]);
    const firstPoleConnectorIds = blueprint.wires
      .flatMap(([from, fromConnector, to, toConnector]) =>
        from === firstNumber ? [fromConnector] : to === firstNumber ? [toConnector] : [],
      )
      .sort((left, right) => left - right);
    expect(firstPoleConnectorIds).toEqual([1, 2, 5, 5]);
  });

  test('exports a copper wire between the two endpoints of the same switch', async () => {
    const { compilation, provisioned } = await compileCopperSource(
      'self-wired-switch.factorio.ts',
      [
        "const sw = Entity('power-switch');",
        "sw.bind('power_switch_left_copper', sw.port('power_switch_right_copper'));",
        "sw.bind('power_switch_right_copper', sw.port('power_switch_left_copper'));",
      ].join('\n'),
    );
    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    expect(compilation.plan!.copperWires).toHaveLength(1);
    expect(
      validateCanonicalDirectPlan(compilation.plan!, provisioned.trustedEntityReplayContext)
        .diagnostics,
    ).toEqual([]);
    const replay = executeResolvedDirectPlan(compilation.plan!, compilation.resolvedCircuit!);
    const blueprint = generateBlueprintJson(replay.circuit.ir).blueprint;
    const sw = blueprint.entities.find(({ name }) => name === 'power-switch')!;
    expect(blueprint.wires).toContainEqual([sw.entity_number, 5, sw.entity_number, 6]);
  });

  test('gives identical native rows for string names and source defines', async () => {
    const compilePair = (port: string, endpoint: string, revision: string) =>
      compileCopperSource(
        `provider-copper-selectors-${revision}.factorio.ts`,
        [
          "const pole = Entity('small-electric-pole');",
          "const sw = Entity('power-switch');",
          `pole.bind(${port}, sw.port(${endpoint}));`,
        ].join('\n'),
      );
    const named = await compilePair("'pole_copper'", "'power_switch_right_copper'", 'named');
    const defined = await compilePair(
      'defines.wire_connector_id.pole_copper',
      'defines.wire_connector_id.power_switch_right_copper',
      'defined',
    );
    for (const result of [named, defined]) {
      expect(
        result.compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
      ).toEqual([]);
    }
    const namedBlueprint = generateBlueprintJson(named.compilation.resolvedCircuit!.ir).blueprint;
    const definedBlueprint = generateBlueprintJson(
      defined.compilation.resolvedCircuit!.ir,
    ).blueprint;
    expect(definedBlueprint.wires).toEqual(namedBlueprint.wires);
    expect(namedBlueprint.wires).toHaveLength(1);
    expect(namedBlueprint.wires[0]?.slice(1)).toEqual([5, 2, 6]);
  });

  test.each([
    {
      name: 'unsupported provider family',
      source: [
        "const machine = Entity('assembling-machine-3');",
        "machine.port('pole_copper');",
      ].join('\n'),
    },
    {
      name: 'forged endpoint object',
      source: [
        "const first = Entity('small-electric-pole');",
        "first.bind('pole_copper', { entityId: 'entity:forged', nativeWireConnectorId: 5 });",
      ].join('\n'),
    },
    {
      name: 'circuit role argument',
      source: [
        "const first = Entity('small-electric-pole');",
        "const second = Entity('big-electric-pole');",
        "first.bind('pole_copper', second.port('pole_copper'), 'input');",
      ].join('\n'),
    },
    {
      name: 'explicit undefined role argument',
      source: [
        "const first = Entity('small-electric-pole');",
        "const second = Entity('big-electric-pole');",
        "first.bind('pole_copper', second.port('pole_copper'), undefined);",
      ].join('\n'),
    },
    {
      name: 'same endpoint self-wire',
      source: [
        "const pole = Entity('small-electric-pole');",
        "pole.bind('pole_copper', pole.port('pole_copper'));",
      ].join('\n'),
    },
    {
      name: 'circuit copper mixing',
      source: [
        "const first = Entity('small-electric-pole');",
        "const second = Entity('big-electric-pole');",
        "first.bind('circuit_red', second.port('pole_copper'));",
      ].join('\n'),
    },
  ])('rejects $name with a located diagnostic', async ({ name, source }) => {
    const { compilation } = await compileCopperSource(`invalid-copper-${name}.factorio.ts`, source);
    expect(
      compilation.pipelineDiagnostics.some(
        ({ severity, code }) => severity === 'error' && (code === 'RT2031' || code === 'RT2015'),
      ),
    ).toBe(true);
    expect(
      compilation.pipelineDiagnostics.find(({ severity }) => severity === 'error')?.span,
    ).toBeDefined();
  });

  test('rejects forged capabilities and stale plan/resolved pairings', async () => {
    const { provisioned, compilation } = await compileCopperSource(
      'forged-copper-transport.factorio.ts',
      [
        "const first = Entity('small-electric-pole');",
        "const second = Entity('power-switch');",
        "first.bind('pole_copper', second.port('power_switch_right_copper'));",
      ].join('\n'),
    );
    const plan = compilation.plan!;
    const resolved = compilation.resolvedCircuit!;
    const wire = plan.copperWires![0]!;
    let endpointGetterInvoked = false;
    const accessorEndpoint = Object.defineProperty({ ...wire.from }, 'entityId', {
      get() {
        endpointGetterInvoked = true;
        return wire.from.entityId;
      },
    });
    let sourceGetterInvoked = false;
    const accessorSource = Object.defineProperty({ ...wire.provenance.source }, 'start', {
      get() {
        sourceGetterInvoked = true;
        return wire.provenance.source.start;
      },
    });
    const malformedCases: readonly (readonly [unknown, string])[] = [
      [{}, '$.copperWires[0]'],
      [{ ...wire, from: null }, '$.copperWires[0].from'],
      [{ ...wire, provenance: null }, '$.copperWires[0].provenance'],
      [
        { ...wire, from: { ...wire.from, nativeWireConnectorId: '5' } },
        '$.copperWires[0].from.nativeWireConnectorId',
      ],
      [{ ...wire, to: { ...wire.to, entityId: 7 } }, '$.copperWires[0].to.entityId'],
      [
        { ...wire, provenance: { ...wire.provenance, source: null } },
        '$.copperWires[0].provenance.source',
      ],
      [
        { ...wire, provenance: { ...wire.provenance, instancePath: Array(1) } },
        '$.copperWires[0].provenance.instancePath',
      ],
      [
        { ...wire, provenance: { ...wire.provenance, operationOrdinal: 0 } },
        '$.copperWires[0].provenance.operationOrdinal',
      ],
      [{ ...wire, from: accessorEndpoint }, '$.copperWires[0].from'],
      [
        { ...wire, provenance: { ...wire.provenance, source: accessorSource } },
        '$.copperWires[0].provenance.source',
      ],
    ];
    for (const [malformed, path] of malformedCases) {
      const malformedPlan = { ...plan, copperWires: [malformed] };
      const envelope = validateDirectPlanEnvelope(malformedPlan);
      expect(envelope.diagnostics).toContainEqual(
        expect.objectContaining({
          code: 'RT1001',
          message: expect.stringContaining(path),
        }),
      );
      expect(() =>
        validateCanonicalDirectPlan(malformedPlan, provisioned.trustedEntityReplayContext),
      ).not.toThrow();
      expect(
        validateCanonicalDirectPlan(malformedPlan, provisioned.trustedEntityReplayContext)
          .diagnostics,
      ).toContainEqual(expect.objectContaining({ severity: 'error' }));
    }
    expect(endpointGetterInvoked).toBe(false);
    expect(sourceGetterInvoked).toBe(false);
    const forgedPlan = {
      ...structuredClone(plan),
      copperWires: plan.copperWires!.map((candidate, index) =>
        index === 0
          ? { ...candidate, from: { ...candidate.from, nativeWireConnectorId: 6 as const } }
          : candidate,
      ),
    };
    expect(
      validateCanonicalDirectPlan(forgedPlan, provisioned.trustedEntityReplayContext).diagnostics,
    ).toContainEqual(expect.objectContaining({ code: 'RT3003', severity: 'error' }));
    expect(
      validateCanonicalDirectPlan(
        { ...plan, copperWires: [...plan.copperWires!, ...plan.copperWires!] },
        provisioned.trustedEntityReplayContext,
      ).diagnostics,
    ).toContainEqual(expect.objectContaining({ code: 'RT3003', severity: 'error' }));
    expect(
      validateCanonicalDirectPlan(
        { ...plan, copperWires: [{ ...wire, from: wire.to, to: wire.from }] },
        provisioned.trustedEntityReplayContext,
      ).diagnostics,
    ).toContainEqual(expect.objectContaining({ code: 'RT3003', severity: 'error' }));

    const forgedResolved = {
      ...structuredClone(resolved),
      ir: {
        ...resolved.ir,
        copperWires: resolved.ir.copperWires!.map((candidate, index) =>
          index === 0
            ? { ...candidate, from: { ...candidate.from, nativeWireConnectorId: 6 as const } }
            : candidate,
        ),
      },
    };
    expect(validateResolvedCircuit(forgedResolved).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'RSC1001', severity: 'error' }),
    );
    expect(() =>
      executeResolvedDirectPlan(
        {
          ...plan,
          copperWires: [{ ...wire, from: { ...wire.from, nativeWireConnectorId: 6 } }],
        },
        resolved,
      ),
    ).toThrow(/fingerprint|differs/i);
  });
});
