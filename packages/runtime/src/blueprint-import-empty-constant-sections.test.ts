import { readFileSync } from 'node:fs';
import {
  EntityProvisioningService,
  conservativeEntityProvisioningPolicy,
} from './entity-provisioning.js';
import { loadPrototypeDatabase } from '@comblang/prototypes';
import { expect, test } from 'vitest';

import { importCanonicalBlueprintSource } from './blueprint-source-import.js';

async function bundledImportEnvironment() {
  const database = JSON.parse(
    readFileSync(
      new URL('../../prototypes/generated/space-age-2.1.24.json', import.meta.url),
      'utf8',
    ),
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const provisioned = new EntityProvisioningService().provision(
    prototypes,
    conservativeEntityProvisioningPolicy,
  );
  return {
    prototypes,
    trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
    entityReplayContext: provisioned.entityReplayContext,
  };
}

test('imports two native empty Constant sections wired to an Each-to-Each Decider', async () => {
  const environment = await bundledImportEnvironment();
  const constant = (entity_number: number, y: number) => ({
    entity_number,
    name: 'constant-combinator',
    position: { x: 57.5, y },
    direction: 4,
    control_behavior: { sections: { sections: [{ index: 1 }] } },
  });
  const source = JSON.stringify({
    blueprint: {
      entities: [
        constant(1, 64.5),
        constant(2, 66.5),
        {
          entity_number: 3,
          name: 'decider-combinator',
          position: { x: 59, y: 65.5 },
          direction: 4,
          control_behavior: {
            decider_conditions: {
              conditions: [
                {
                  first_signal: { type: 'virtual', name: 'signal-each' },
                  second_signal: { type: 'virtual', name: 'signal-each' },
                  first_signal_networks: { red: false, green: true },
                  second_signal_networks: { red: true, green: false },
                },
              ],
              outputs: [{ signal: { type: 'virtual', name: 'signal-each' } }],
              else_outputs: [],
            },
          },
        },
      ],
      wires: [
        [1, 2, 3, 2],
        [2, 1, 3, 1],
      ],
    },
  });
  const result = importCanonicalBlueprintSource(
    source,
    { path: 'empty-constants.factorio.ts' },
    environment,
  );
  expect(result.state, JSON.stringify(result.diagnostics)).toBe('verified');
  if (result.state !== 'verified') throw new Error('Expected verified import.');
  expect(result.verification).toMatchObject({ state: 'verified', entityCount: 3 });
  expect(result.source.text).not.toContain('elseOutputs');
  expect(result.correspondence.entities).toMatchObject([
    { entityNumber: 1, family: 'constant' },
    { entityNumber: 2, family: 'constant' },
    { entityNumber: 3, family: 'decider' },
  ]);
  expect(result.source.text.match(/filters: \[\]/g)).toHaveLength(2);
});

test('imports omitted Constant envelopes as explicit zero-section configurations', async () => {
  const environment = await bundledImportEnvironment();
  const cases: readonly {
    readonly label: string;
    readonly controlBehavior?: unknown;
    readonly expectedSource: string;
  }[] = [
    {
      label: 'omitted control_behavior',
      expectedSource: 'Constant({\n  isOn: true,\n  sections: []\n})',
    },
    {
      label: 'omitted sections array',
      controlBehavior: { sections: {} },
      expectedSource: 'Constant({\n  isOn: true,\n  sections: []\n})',
    },
    {
      label: 'explicit empty sections array',
      controlBehavior: { sections: { sections: [] } },
      expectedSource: 'Constant({\n  isOn: true,\n  sections: []\n})',
    },
    {
      label: 'one empty indexed section',
      controlBehavior: { sections: { sections: [{ index: 1 }] } },
      expectedSource:
        'Constant({\n  isOn: true,\n  sections: [\n    {\n      active: true,\n      multiplier: 1,\n      filters: []\n    }\n  ]\n})',
    },
  ];

  for (const { label, controlBehavior, expectedSource } of cases) {
    const entity = {
      entity_number: 1,
      name: 'constant-combinator',
      position: { x: 57.5, y: 64.5 },
      direction: 4,
      ...(controlBehavior === undefined ? {} : { control_behavior: controlBehavior }),
    };
    const documentText = JSON.stringify({ blueprint: { entities: [entity], wires: [] } });
    const result = importCanonicalBlueprintSource(
      documentText,
      { path: 'empty-constant-envelope.factorio.ts' },
      environment,
    );
    expect(result.state, label).toBe('verified');
    if (result.state !== 'verified') throw new Error(`Expected verified import for ${label}.`);
    expect(result.verification, label).toMatchObject({ state: 'verified', entityCount: 1 });
    expect(result.correspondence.entities, label).toMatchObject([
      { entityNumber: 1, family: 'constant' },
    ]);
    expect(result.source.text, label).toContain(expectedSource);
    expect(result.source.text, label).toContain('import_entity_1.at(57.5,64.5,4);');
  }
});

test('imports an omitted-envelope Constant wired to a configured Arithmetic device', async () => {
  const environment = await bundledImportEnvironment();
  const documentText = JSON.stringify({
    blueprint: {
      entities: [
        {
          entity_number: 1,
          name: 'constant-combinator',
          position: { x: 8, y: -1 },
          direction: 15,
        },
        {
          entity_number: 2,
          name: 'arithmetic-combinator',
          position: { x: -2, y: 3 },
          direction: 0,
          control_behavior: {
            arithmetic_conditions: {
              first_signal: { name: 'signal-A' },
              first_signal_networks: { red: true, green: false },
              operation: '+',
              second_constant: 2,
              output_signal: { name: 'signal-B' },
            },
          },
        },
      ],
      wires: [[1, 1, 2, 1]],
    },
  });
  const result = importCanonicalBlueprintSource(
    documentText,
    { path: 'empty-constant-connected.factorio.ts' },
    environment,
  );

  expect(result.state, JSON.stringify(result.diagnostics)).toBe('verified');
  if (result.state !== 'verified') throw new Error('Expected verified connected import.');
  expect(result.verification).toMatchObject({ state: 'verified', entityCount: 2 });
  expect(result.verification.networkCount).toBeGreaterThan(0);
  expect(result.correspondence.entities).toMatchObject([
    { entityNumber: 1, family: 'constant' },
    { entityNumber: 2, family: 'arithmetic' },
  ]);
  expect(result.correspondence.entities[0]?.attachmentSpans).toHaveLength(1);
  expect(result.correspondence.entities[1]?.attachmentSpans).toEqual([]);
  expect(result.source.text).toContain('Constant({\n  isOn: true,\n  sections: []\n})');
  expect(result.source.text).toContain('import_entity_1.at(8,-1,15);');
  expect(result.source.text).toContain('import_entity_2.at(-2,3,0);');
});

test('keeps malformed Constant envelopes blocked through bundled source import', async () => {
  const environment = await bundledImportEnvironment();
  const cases: readonly [unknown, string][] = [
    [null, '$.blueprint.entities[0].control_behavior'],
    [[], '$.blueprint.entities[0].control_behavior'],
    [{}, '$.blueprint.entities[0].control_behavior.sections'],
    [{ is_on: false }, '$.blueprint.entities[0].control_behavior.sections'],
    [{ sections: null }, '$.blueprint.entities[0].control_behavior.sections'],
    [{ sections: [] }, '$.blueprint.entities[0].control_behavior.sections'],
    [
      { sections: { sections: null } },
      '$.blueprint.entities[0].control_behavior.sections.sections',
    ],
    [
      { sections: { sections: [], trash_not_requested: false } },
      '$.blueprint.entities[0].control_behavior.sections.trash_not_requested',
    ],
  ];

  for (const [controlBehavior, path] of cases) {
    const documentText = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 1,
            name: 'constant-combinator',
            position: { x: 0, y: 0 },
            control_behavior: controlBehavior,
          },
        ],
        wires: [],
      },
    });
    const result = importCanonicalBlueprintSource(
      documentText,
      { path: 'malformed-constant-envelope.factorio.ts' },
      environment,
    );
    expect(result.state).toBe('blocked');
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'unsupported-constant-configuration',
        path,
      }),
    );
  }
});
