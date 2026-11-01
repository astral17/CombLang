import { generateBlueprintJson } from '@comblang/compiler/blueprint-json';
import { loadPrototypeDatabase, validateBlueprintEntityFragment } from '@comblang/prototypes';
import { describe, expect, test } from 'vitest';

import builtinPrototypeDatabase from '../../prototypes/generated/space-age-2.1.17.json';
import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from './entity-provisioning.js';
import { compileSourceProgram } from './source-compilation.js';

describe('Lab Entity support boundary', () => {
  test('provisions the bundled shared connector and accepts a checked Blueprint fragment', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const lab = prototypes.getEntity('lab');
    expect(lab).toMatchObject({
      key: 'entity:lab',
      name: 'lab',
      type: 'lab',
      blueprintEligible: true,
    });
    if (lab === undefined) throw new Error('Expected the pinned provider to include Lab.');

    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const profile = provisioned.profiles.find(({ ref }) => ref.prototypeKey === 'entity:lab');
    expect(profile).toMatchObject({
      connectorStructure: 'complete',
      connectors: [
        {
          key: 'circuit',
          direction: 'bidirectional',
        },
      ],
      sharedCallConnector: 'circuit',
      features: [],
      configurationRules: [],
      defaultReadProjection: null,
      synthetic: false,
    });
    expect(
      profile?.connectors[0]?.lanes.map(({ color, nativeEndpoint }) => ({
        color,
        nativeWireConnectorId: nativeEndpoint?.nativeWireConnectorId,
      })),
    ).toEqual([
      { color: 'green', nativeWireConnectorId: 2 },
      { color: 'red', nativeWireConnectorId: 1 },
    ]);
    expect(profile).not.toHaveProperty('callProjection');
    if (profile === undefined) throw new Error('Expected the provisioned Lab profile.');

    const compilation = compileSourceProgram(
      {
        path: 'lab-checked-blueprint.factorio.ts',
        text: `Entity('entity:lab', {
  control_behavior: {
    read_contents: true,
    technology_level_signal: Signal('virtual', 'signal-A'),
  },
});`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.entities).toHaveLength(1);
    expect(compilation.plan?.entities[0]?.profile).toEqual(profile.ref);
    expect(compilation.plan?.entities[0]?.connectorBindings).toEqual([]);
    if (compilation.resolvedCircuit === undefined) {
      throw new Error('Expected checked Lab configuration to reach concrete Blueprint IR.');
    }

    const labEntity = generateBlueprintJson(compilation.resolvedCircuit.ir).blueprint.entities[0];
    expect(labEntity?.name).toBe('lab');
    expect(labEntity?.control_behavior).toEqual({
      read_contents: true,
      technology_level_signal: { type: 'virtual', name: 'signal-A' },
    });
    expect(
      validateBlueprintEntityFragment({ control_behavior: labEntity?.control_behavior }, lab),
    ).toEqual({ status: 'valid', structuralStatus: 'documented' });
  });

  test('allows the provider call without adding a read projection or research simulation', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const compilation = compileSourceProgram(
      {
        path: 'lab-shared-call.factorio.ts',
        text: `const input = new Network();
const output = new Network();
const lab = Entity('entity:lab');
output += lab(input);`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(1);
    expect(compilation.resolvedCircuit?.ir.entities[0]?.prototypeName).toBe('lab');
    expect(compilation.resolvedCircuit?.ir.entities[0]?.connectorBindings).toHaveLength(2);

    const read = compileSourceProgram(
      {
        path: 'lab-read-without-projection.factorio.ts',
        text: `const lab = Entity('entity:lab');
const input = lab + 0;`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    expect(read.pipelineDiagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'RT2032' })]),
    );
    expect(read.resolvedCircuit).toBeUndefined();
  });

  test('resolves native circuit selectors from the bundled Lab profile', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    const compilation = compileSourceProgram(
      {
        path: 'lab-native-circuit-selectors.factorio.ts',
        text: `const lab = Entity('entity:lab');
const peer = Entity('entity:lab');
const red = new Network<R>();
const green = new Network<G>();
lab(red, green);
peer(red, green);
const redPort = lab.port('circuit_red');
const redAlias = lab.port('combinator_input_red');
const greenPort = lab.port(defines.wire_connector_id.combinator_input_green);
if (!Object.is(redPort, redAlias)) throw new Error('red aliases split the Lab facet');
if (!Object.is(greenPort, lab.port('combinator_input_green'))) throw new Error('green aliases split the Lab facet');
lab.bind('circuit_red', peer.port('circuit_red'));
lab.bind('circuit_green', peer.port('circuit_green'));`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    const ir = compilation.resolvedCircuit?.ir;
    if (ir === undefined) throw new Error('Expected selector-backed Lab endpoints to resolve.');
    const physical = ir.entities.find(({ prototypeName }) => prototypeName === 'lab')!;
    expect(
      physical.connectorBindings
        .map(({ nativeWireConnectorId }) => nativeWireConnectorId)
        .sort((left, right) => (left ?? 0) - (right ?? 0)),
    ).toEqual([1, 2]);
    const blueprint = generateBlueprintJson(ir).blueprint;
    expect(blueprint.wires).toHaveLength(2);
    const entityNumber = blueprint.entities.find(({ name }) => name === 'lab')?.entity_number;
    expect(
      blueprint.wires
        .flatMap(([from, fromConnector, to, toConnector]) =>
          from === entityNumber ? [fromConnector] : to === entityNumber ? [toConnector] : [],
        )
        .sort((left, right) => (left ?? 0) - (right ?? 0)),
    ).toEqual([1, 2]);
  });
});
