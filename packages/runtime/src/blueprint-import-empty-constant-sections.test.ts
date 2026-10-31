import { readFileSync } from 'node:fs';
import {
  EntityProvisioningService,
  conservativeEntityProvisioningPolicy,
} from './entity-provisioning.js';
import { loadPrototypeDatabase } from '@comblang/prototypes';
import { expect, test } from 'vitest';

import { importCanonicalBlueprintSource } from './blueprint-source-import.js';

test('imports two native empty Constant sections wired to an Each-to-Each Decider', async () => {
  const database = JSON.parse(
    readFileSync(
      new URL('../../prototypes/generated/space-age-2.1.17.json', import.meta.url),
      'utf8',
    ),
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const provisioned = new EntityProvisioningService().provision(
    prototypes,
    conservativeEntityProvisioningPolicy,
  );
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
    {
      prototypes,
      trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
      entityReplayContext: provisioned.entityReplayContext,
    },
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
  expect(result.source.text.match(/filters:\[\]/g)).toHaveLength(2);
});
