import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { classifyBlueprintDocument, parseLosslessJson } from '@comblang/blueprint';
import {
  createTrustedEntityReplayContext,
  syntheticCombinatorIoEntityProfile,
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile, EntityProfileId } from '@comblang/compiler/entity';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import { expect, test } from 'vitest';

import { importCanonicalBlueprintSource } from './blueprint-source-import.js';

const guidePath = fileURLToPath(
  new URL('../../../docs/blueprint-source-import.md', import.meta.url),
);

function fencedExample(guide: string, heading: string, language: string): string {
  const headingStart = guide.indexOf(heading);
  if (headingStart < 0) throw new Error(`Missing example heading ${heading}.`);
  const section = guide.slice(headingStart);
  const fence = `\`\`\`${language}`;
  const start = section.indexOf(fence);
  if (start < 0) throw new Error(`Missing ${language} example after ${heading}.`);
  const contentStart = section.indexOf('\n', start) + 1;
  const end = section.indexOf('\n```', contentStart);
  if (contentStart === 0 || end < 0)
    throw new Error(`Unclosed ${language} example after ${heading}.`);
  return section.slice(contentStart, end).trimEnd();
}

async function trustedExampleEnvironment() {
  const database = structuredClone(syntheticPrototypeDatabase()) as {
    entities: Array<Record<string, unknown>>;
  };
  database.entities.push({
    key: 'entity:constant-combinator',
    name: 'constant-combinator',
    type: 'constant-combinator',
    blueprintEligible: true,
    tileWidth: 1,
    tileHeight: 1,
    circuit: {
      read: false,
      enableDisable: false,
      readContents: false,
      setFilters: false,
      setRequests: false,
      setRecipe: false,
      readRecipe: false,
      readFinishedCraft: false,
      outputSignals: false,
    },
  });
  database.entities.push({
    key: 'entity:small-lamp',
    name: 'small-lamp',
    type: 'lamp',
    blueprintEligible: true,
    tileWidth: 1,
    tileHeight: 1,
    circuit: {
      read: false,
      enableDisable: false,
      readContents: false,
      setFilters: false,
      setRequests: false,
      setRecipe: false,
      readRecipe: false,
      readFinishedCraft: false,
      outputSignals: false,
    },
  });
  database.entities.push(
    {
      key: 'entity:small-electric-pole',
      name: 'small-electric-pole',
      type: 'electric-pole',
      blueprintEligible: true,
      tileWidth: 1,
      tileHeight: 1,
      circuit: {
        read: false,
        enableDisable: false,
        readContents: false,
        setFilters: false,
        setRequests: false,
        setRecipe: false,
        readRecipe: false,
        readFinishedCraft: false,
        outputSignals: false,
      },
    },
    {
      key: 'entity:power-switch',
      name: 'power-switch',
      type: 'power-switch',
      blueprintEligible: true,
      tileWidth: 1,
      tileHeight: 1,
      circuit: {
        read: false,
        enableDisable: false,
        readContents: false,
        setFilters: false,
        setRequests: false,
        setRecipe: false,
        readRecipe: false,
        readFinishedCraft: false,
        outputSignals: false,
      },
    },
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const databaseRef = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const ioProfile = structuredClone(syntheticCombinatorIoEntityProfile);
  const output = ioProfile.connectors.find(({ key }) => key === 'combinator_output')!;
  const constantOutput: EntityProfile['connectors'][number] = {
    ...output,
    lanes: output.lanes.map((lane) =>
      lane.nativeEndpoint === undefined
        ? lane
        : {
            ...lane,
            nativeEndpoint: {
              ...lane.nativeEndpoint,
              nativeWireConnectorId: lane.color === 'red' ? 1 : 2,
            },
          },
    ),
  };
  const profile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    connectors: [constantOutput],
    features: [],
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: databaseRef,
      prototypeKey: 'entity:constant-combinator',
      profileId: 'profile:blueprint-source-import-documentation' as EntityProfileId,
    },
    prototypeType: 'constant-combinator',
  };
  const lampBase = structuredClone(syntheticSharedTwoColorEntityProfile);
  const { callProjection: _callProjection, ...lampWithoutProjection } = lampBase;
  const lampProfile: EntityProfile = {
    ...lampWithoutProjection,
    ref: {
      ...lampBase.ref,
      database: databaseRef,
      prototypeKey: 'entity:small-lamp',
      profileId: 'profile:blueprint-source-import-documentation-lamp' as EntityProfileId,
    },
    prototypeType: 'lamp',
    sharedCallConnector: 'circuit' as NonNullable<EntityProfile['sharedCallConnector']>,
  };
  const poleProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: databaseRef,
      prototypeKey: 'entity:small-electric-pole',
      profileId: 'profile:blueprint-source-import-documentation-pole' as EntityProfileId,
    },
    prototypeType: 'electric-pole',
    copperWireConnectorIds: [5],
  };
  const switchProfile: EntityProfile = {
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: databaseRef,
      prototypeKey: 'entity:power-switch',
      profileId: 'profile:blueprint-source-import-documentation-switch' as EntityProfileId,
    },
    prototypeType: 'power-switch',
    copperWireConnectorIds: [5, 6],
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: databaseRef,
    source: 'synthetic',
    evidenceIdentity: 'blueprint-source-import-documentation-test-evidence',
    policyIdentity: 'blueprint-source-import-documentation-test-policy',
    profiles: [profile, lampProfile, poleProfile, switchProfile],
  });
  return { prototypes, trustedEntityReplayContext };
}

test('the documented Constant example imports and matches its generated source fence', async () => {
  const guide = readFileSync(guidePath, 'utf8');
  const nativeJson = fencedExample(guide, '## Minimal supported document', 'json');
  const documentedSource = fencedExample(
    guide,
    '### Generated source for the minimal example',
    'ts',
  );
  const classification = classifyBlueprintDocument(parseLosslessJson(nativeJson));
  expect(classification.kind).toBe('blueprint');

  const result = importCanonicalBlueprintSource(
    nativeJson,
    { path: 'guide/constant.factorio.ts' },
    await trustedExampleEnvironment(),
  );

  expect(result.state).toBe('verified');
  if (result.state !== 'verified') throw new Error('Expected the guide example to verify.');
  expect(result.verification).toEqual({ state: 'verified', entityCount: 1, networkCount: 2 });
  expect(result.correspondence.entities).toMatchObject([
    { entityNumber: 1, family: 'constant', placementSpan: expect.any(Object) },
  ]);
  expect(result.source.text.trimEnd()).toBe(documentedSource);
  expect(result.source.text).toContain('signal-A');
  expect(result.source.text).toContain('5 * Signal(');
  expect(result.source.text).toContain('.at(0,0,0)');
});

test('the documented mixed Lamp example imports and matches its generated source fence', async () => {
  const guide = readFileSync(guidePath, 'utf8');
  const nativeJson = fencedExample(
    guide,
    '## Mixed combinator and ordinary Entity example',
    'json',
  );
  const documentedSource = fencedExample(guide, '### Generated source for the mixed example', 'ts');
  const classification = classifyBlueprintDocument(parseLosslessJson(nativeJson));
  expect(classification.kind).toBe('blueprint');

  const result = importCanonicalBlueprintSource(
    nativeJson,
    { path: 'guide/mixed.factorio.ts' },
    await trustedExampleEnvironment(),
  );

  expect(result.state).toBe('verified');
  if (result.state !== 'verified') throw new Error('Expected the mixed guide example to verify.');
  expect(result.verification).toEqual({ state: 'verified', entityCount: 2, networkCount: 2 });
  expect(result.correspondence.entities).toMatchObject([
    { entityNumber: 10, family: 'constant', placementSpan: expect.any(Object) },
    { entityNumber: 20, family: 'ordinary', attachmentSpans: [expect.any(Object)] },
  ]);
  expect(result.source.text.trimEnd()).toBe(documentedSource);
  expect(result.source.text).toContain('Entity("small-lamp",');
  expect(result.source.text).not.toContain('raw: {');
  expect(result.source.text).toContain('e2(net1);');
});

test('the documented circuit and copper example imports and matches its generated source fence', async () => {
  const guide = readFileSync(guidePath, 'utf8');
  const nativeJson = fencedExample(guide, '## Mixed circuit and copper connection example', 'json');
  const documentedSource = fencedExample(
    guide,
    '### Generated source for the circuit and copper example',
    'ts',
  );
  const result = importCanonicalBlueprintSource(
    nativeJson,
    { path: 'guide/circuit-copper.factorio.ts' },
    await trustedExampleEnvironment(),
  );

  expect(result.state).toBe('verified');
  if (result.state !== 'verified')
    throw new Error('Expected the circuit and copper example to verify.');
  expect(result.verification).toEqual({ state: 'verified', entityCount: 5, networkCount: 2 });
  expect(result.correspondence.wires.map(({ domain }) => domain)).toEqual([
    'circuit',
    'copper',
    'copper',
  ]);
  expect(result.source.text.trimEnd()).toBe(documentedSource);
  expect(result.source.text).toContain("bind('pole_copper'");
  expect(result.source.text).toContain("'power_switch_right_copper'");
});

test('retains copper endpoints and colors when every position can be regenerated', async () => {
  const guide = readFileSync(guidePath, 'utf8');
  const nativeJson = fencedExample(guide, '## Mixed circuit and copper connection example', 'json');
  const env = await trustedExampleEnvironment();
  for (const [omitPlacement, rerouteCircuitWires] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const result = importCanonicalBlueprintSource(
      nativeJson,
      { path: 'guide/compact.factorio.ts', omitPlacement, rerouteCircuitWires },
      env,
    );
    expect(result.state, JSON.stringify(result.diagnostics)).toBe('verified');
    if (result.state !== 'verified') throw new Error('Expected reconstructed source to verify.');
    expect(result.verification).toEqual({ state: 'verified', entityCount: 5, networkCount: 2 });
    expect(result.source.text).toContain('new Network<R>()');
    expect(result.source.text).toContain(
      "e4.bind('power_switch_right_copper', e5.port('pole_copper'))",
    );
    expect(result.correspondence.wires.map((x) => x.domain)).toEqual(
      rerouteCircuitWires ? ['copper', 'copper'] : ['circuit', 'copper', 'copper'],
    );
    expect(result.source.text.match(/\.at\(/g) ?? []).toHaveLength(omitPlacement ? 0 : 5);
    expect(result.source.text.includes('Entity("power-switch").at(6,0,0)')).toBe(!omitPlacement);
    expect(result.source.text.includes("e1.bind('circuit_red'")).toBe(!rerouteCircuitWires);
  }
});

test('allows rebuilding a redundant circuit route without changing its three participants', async () => {
  const guide = readFileSync(guidePath, 'utf8');
  const nativeJson = fencedExample(guide, '## Mixed circuit and copper connection example', 'json');
  const data = JSON.parse(nativeJson);
  const oldLamp = data.blueprint.entities.find((e: { name: string }) => e.name === 'small-lamp');
  const constant = data.blueprint.entities.find(
    (e: { name: string }) => e.name === 'constant-combinator',
  );
  data.blueprint.entities.push({ ...oldLamp, entity_number: 99, position: { x: 4, y: 1 } });
  data.blueprint.wires.push([constant.entity_number, 1, 99, 1], [oldLamp.entity_number, 1, 99, 1]);
  const env = await trustedExampleEnvironment();
  const result = importCanonicalBlueprintSource(
    JSON.stringify(data),
    { path: 'guide/compact-triangle.factorio.ts', rerouteCircuitWires: true },
    env,
  );
  expect(result.state, JSON.stringify(result.diagnostics)).toBe('verified');
  if (result.state !== 'verified') throw new Error('Expected the same circuit component.');
  expect(result.verification).toEqual({ state: 'verified', entityCount: 6, networkCount: 2 });
  expect(result.correspondence.wires.map((x) => x.domain)).toEqual(['copper', 'copper']);
  expect(result.source.text).toContain('new Network<R>()');
});
