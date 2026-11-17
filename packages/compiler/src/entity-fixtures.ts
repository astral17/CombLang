import type {
  EntityConnectorKey,
  EntityFeatureKey,
  EntityLaneKey,
  EntityProfile,
  EntityProfileId,
} from './entity.js';

const connector = (value: string): EntityConnectorKey => value as EntityConnectorKey;
const lane = (value: string): EntityLaneKey => value as EntityLaneKey;
const feature = (value: string): EntityFeatureKey => value as EntityFeatureKey;
const profile = (value: string): EntityProfileId => value as EntityProfileId;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const syntheticDatabase = {
  schemaVersion: 1,
  identity: 'comblang-synthetic-database-v1',
} as const;

/** A valid profile for an Entity that owns no physical connector. */
export const syntheticZeroPortEntityProfile: EntityProfile = deepFreeze({
  ref: {
    prototypeKey: 'entity:synthetic-zero-port',
    database: syntheticDatabase,
    profileId: profile('profile:synthetic-zero-port-v1'),
  },
  connectors: [],
  connectorStructure: 'complete',
  features: [],
  configurationRules: [],
  defaultReadProjection: null,
  synthetic: true,
});

/** A valid profile with one physical circuit connector and explicit red/green endpoints. */
export const syntheticSharedTwoColorEntityProfile: EntityProfile = deepFreeze({
  ref: {
    prototypeKey: 'entity:synthetic-shared-two-color',
    database: syntheticDatabase,
    profileId: profile('profile:synthetic-shared-two-color-v1'),
  },
  connectors: [
    {
      key: connector('circuit'),
      direction: 'bidirectional',
      lanes: [
        {
          key: lane('red'),
          color: 'red',
          nativeEndpoint: {
            endpoint: { connector: connector('circuit'), lane: lane('red'), color: 'red' },
            nativeWireConnectorId: 1,
          },
        },
        {
          key: lane('green'),
          color: 'green',
          nativeEndpoint: {
            endpoint: {
              connector: connector('circuit'),
              lane: lane('green'),
              color: 'green',
            },
            nativeWireConnectorId: 2,
          },
        },
      ],
    },
  ],
  connectorStructure: 'complete',
  features: [
    {
      key: feature('read'),
      connector: connector('circuit'),
      defaultLane: lane('red'),
      allowedLanes: [lane('red'), lane('green')],
    },
  ],
  configurationRules: [
    {
      key: 'shared-circuit-condition' as EntityProfile['configurationRules'][number]['key'],
      kind: 'native-single-condition',
      feature: feature('read'),
      nativeField: 'control_behavior.circuit_condition',
      modes: ['typed'],
      evidence: { status: 'unknown' },
    },
  ],
  defaultReadProjection: {
    feature: feature('read'),
    connector: connector('circuit'),
    lane: lane('red'),
  },
  callProjection: {
    input: {
      connector: connector('circuit'),
      lane: lane('red'),
      color: 'red',
    },
    output: {
      connector: connector('circuit'),
      lane: lane('green'),
      color: 'green',
    },
  },
  synthetic: true,
});

/** A synthetic combinator input/output profile without an inferred read projection. */
export const syntheticCombinatorIoEntityProfile: EntityProfile = deepFreeze({
  ref: {
    prototypeKey: 'entity:synthetic-combinator-io',
    database: syntheticDatabase,
    profileId: profile('profile:synthetic-combinator-io-v1'),
  },
  connectors: [
    {
      key: connector('combinator_input'),
      direction: 'input',
      lanes: [
        {
          key: lane('red'),
          color: 'red',
          nativeEndpoint: {
            endpoint: {
              connector: connector('combinator_input'),
              lane: lane('red'),
              color: 'red',
            },
            nativeWireConnectorId: 1,
          },
        },
        {
          key: lane('green'),
          color: 'green',
          nativeEndpoint: {
            endpoint: {
              connector: connector('combinator_input'),
              lane: lane('green'),
              color: 'green',
            },
            nativeWireConnectorId: 2,
          },
        },
      ],
    },
    {
      key: connector('combinator_output'),
      direction: 'output',
      lanes: [
        {
          key: lane('red'),
          color: 'red',
          nativeEndpoint: {
            endpoint: {
              connector: connector('combinator_output'),
              lane: lane('red'),
              color: 'red',
            },
            nativeWireConnectorId: 3,
          },
        },
        {
          key: lane('green'),
          color: 'green',
          nativeEndpoint: {
            endpoint: {
              connector: connector('combinator_output'),
              lane: lane('green'),
              color: 'green',
            },
            nativeWireConnectorId: 4,
          },
        },
      ],
    },
  ],
  connectorStructure: 'complete',
  features: [
    {
      key: feature('read'),
      connector: connector('combinator_input'),
      allowedLanes: [lane('red'), lane('green')],
    },
  ],
  configurationRules: [],
  defaultReadProjection: null,
  synthetic: true,
});

/** A canonical test profile with the native connector IDs for a standard combinator. */
export function syntheticStandardCombinatorEntityProfile(
  prototypeName:
    'constant-combinator' | 'arithmetic-combinator' | 'decider-combinator' | 'selector-combinator',
  profileId = `profile:synthetic-${prototypeName}-v1`,
): EntityProfile {
  let base: EntityProfile = structuredClone(syntheticCombinatorIoEntityProfile);
  if (prototypeName === 'constant-combinator') {
    const output = base.connectors.find(({ key }) => key === connector('combinator_output'))!;
    const constantOutput: EntityProfile['connectors'][number] = {
      ...output,
      lanes: output.lanes.map((item) =>
        item.nativeEndpoint === undefined
          ? item
          : {
              ...item,
              nativeEndpoint: {
                ...item.nativeEndpoint,
                nativeWireConnectorId: item.color === 'red' ? 1 : 2,
              },
            },
      ),
    };
    base = {
      ...structuredClone(syntheticZeroPortEntityProfile),
      connectors: [constantOutput],
      features: [],
    };
  }
  return {
    ...base,
    ref: {
      ...base.ref,
      prototypeKey: `entity:${prototypeName}`,
      profileId: profile(profileId),
    },
    prototypeType: prototypeName,
  };
}
