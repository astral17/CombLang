import { describe, expect, test } from 'vitest';
import { syntheticZeroPortEntityProfile } from '@comblang/compiler/entity-fixtures';
import { createTrustedEntityReplayContext } from '@comblang/compiler/entity-replay-context';
import type { EntityProfile, EntityProfileId } from '@comblang/compiler/entity';
import type { EntityPrototype } from '@comblang/prototypes';
import { importCanonicalBlueprintSource } from './blueprint-source-import.js';

const profile: EntityProfile = {
  ...syntheticZeroPortEntityProfile,
  prototypeType: 'decider-combinator',
  ref: {
    ...syntheticZeroPortEntityProfile.ref,
    prototypeKey: 'entity:decider-combinator',
    profileId: 'profile:associative-decider-import' as EntityProfileId,
  },
};
const context = createTrustedEntityReplayContext({
  database: profile.ref.database,
  source: 'synthetic',
  evidenceIdentity: 'associative-decider-import',
  policyIdentity: 'associative-decider-import',
  profiles: [profile],
});
const prototype: EntityPrototype = {
  key: 'entity:decider-combinator',
  name: 'decider-combinator',
  type: 'decider-combinator',
  tileWidth: 1,
  tileHeight: 1,
};
const environment = {
  trustedEntityReplayContext: context,
  entityPrototypeResolver: {
    database: context.database,
    getEntity: (name: string) =>
      name === prototype.key || name === prototype.name ? prototype : undefined,
  },
};

describe('imported associative Decider conditions', () => {
  test.each([
    ['and', 'and', 'and', 'and'],
    ['and', 'or', 'or', 'or'],
    ['and', 'and', 'or', 'or'],
    ['and', 'and', 'or', 'and'],
  ])('verifies flat native rows against binary source groups: %s/%s/%s/%s', (...operators) => {
    const document = JSON.stringify({
      blueprint: {
        entities: [
          {
            entity_number: 1,
            name: 'decider-combinator',
            position: { x: 0, y: 0 },
            control_behavior: {
              decider_conditions: {
                conditions: operators.map((compare_type, index) => ({
                  first_signal: { type: 'virtual', name: `signal-${'ABCD'[index]}` },
                  comparator: '>',
                  constant: index + 1,
                  compare_type,
                })),
                outputs: [
                  {
                    signal: { type: 'virtual', name: 'signal-A' },
                    copy_count_from_input: false,
                    constant: 1,
                  },
                ],
              },
            },
          },
        ],
      },
    });
    const result = importCanonicalBlueprintSource(
      document,
      { path: 'associative-decider.factorio.ts' },
      environment,
    );
    expect(result.state, JSON.stringify(result.diagnostics)).toBe('verified');
    if (result.state === 'verified') expect(result.verification.entityCount).toBe(1);
  });
});
