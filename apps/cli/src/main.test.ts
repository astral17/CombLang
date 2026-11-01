import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  loadPrototypeDatabase,
  syntheticPrototypeDatabase,
  validatePrototypeDatabase,
} from '@comblang/prototypes';
import { syntheticZeroPortEntityProfile } from '@comblang/compiler/entity-fixtures';
import type { EntityProfile } from '@comblang/compiler/entity';
import {
  createTrustedEntityReplayContext,
  entityReplayContextTransport,
} from '@comblang/compiler/entity-replay-context';
import {
  compileSourceProgram,
  sourceCompilationArtifact,
} from '@comblang/runtime/source-compilation';
import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from '@comblang/runtime/entity-provisioning';
import builtinPrototypeDatabase from '../../../packages/prototypes/generated/space-age-2.1.17.json';

import { run } from './main.js';

const temporaryDirectories: string[] = [];

async function sourceFile(text: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-cli-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'main.factorio.ts');
  await writeFile(path, text, 'utf8');
  return path;
}

async function circuitTestFiles(
  source: string,
  tests: string,
): Promise<readonly [source: string, tests: string]> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-cli-test-'));
  temporaryDirectories.push(directory);
  const sourcePath = join(directory, 'main.factorio.ts');
  const testPath = join(directory, 'circuit.test.js');
  await Promise.all([writeFile(sourcePath, source, 'utf8'), writeFile(testPath, tests, 'utf8')]);
  return [sourcePath, testPath];
}

async function deciderPrototypeProvider() {
  const database = structuredClone(syntheticPrototypeDatabase()) as {
    entities: Array<Record<string, unknown>>;
  };
  database.entities.push({
    key: 'entity:decider-combinator',
    name: 'decider-combinator',
    type: 'decider-combinator',
    blueprintEligible: true,
    tileWidth: 1,
    tileHeight: 2,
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
  return loadPrototypeDatabase(database);
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('CLI prototype profiles', () => {
  test.each([
    ['successful warning', 'const output = CC();', 0],
    ['parser error', 'const = ;', 1],
    ['semantic error', 'const ANY = 5;', 1],
    ['execution error', `throw new Error('stop');`, 1],
    [
      'runtime topology error',
      'const first = new Network<R>(); const second = new Network<R>(); pair(first, second);',
      1,
    ],
  ] as const)('matches shared pipeline diagnostics for a %s', async (_name, text, exitCode) => {
    const path = await sourceFile(text);
    const source = {
      path: relative(process.cwd(), resolve(path)).replaceAll('\\', '/'),
      text,
    };
    const expected = sourceCompilationArtifact(compileSourceProgram(source));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(exitCode);
    const report = JSON.parse(String(log.mock.calls[0]?.[0])) as {
      readonly diagnostics: unknown;
    };
    expect(report.diagnostics).toEqual(expected.pipelineDiagnostics);
  });

  test('accepts implicit Network parameters and reports declaration warnings with exit zero', async () => {
    const text = `function Double(input) { return input * 2; }
function Triple(input: Network) { return input * 3; }
const input = CC(); const a = Double(input); const b = Double(input); const c = Triple(input);`;
    const path = await sourceFile(text);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      producerCount: 4,
      diagnostics: [{ code: 'CL2002', severity: 'warning' }],
    });
  });

  test('checks a NetworkSignal-authored circuit through the CLI pipeline', async () => {
    const text = `const A = Signal('virtual', 'signal-A');
function Scale(value: NetworkSignal): Network {
  const output = new Network();
  output += value.network + 1;
  return output;
}
const input = new Network();
const output = Scale(input[A]);`;
    const path = await sourceFile(text);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 1,
      capabilityUses: [{ capability: 'readonly', parameter: 'value', network: 'input' }],
    });
  });

  test('checks the generated lookup fixture through the CLI pipeline', async () => {
    const text = `const KEY = Signal('virtual', 'signal-key');
const VALUE = Signal('virtual', 'signal-value');
const source = new Network();
function Lookup(input: Readonly<Network>): Network {
  const keys = [10, 20, 30];
  let member = input[KEY] === keys[0];
  for (const key of keys.slice(1)) member = member || input[KEY] === key;
  return IF(member, [100 * VALUE, 103 * VALUE]);
}
const result = Lookup(source);`;
    const path = await sourceFile(text);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 1,
    });
  });

  test('threads the cloneable v3 context through programmatic CLI compilation', async () => {
    const path = await sourceFile('const output = new Network();');
    const trusted = createTrustedEntityReplayContext({
      database: syntheticZeroPortEntityProfile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'comblang-synthetic-evidence-v1',
      policyIdentity: 'comblang-entity-policy-v1',
      profiles: [syntheticZeroPortEntityProfile],
    });
    const entityReplayContext = entityReplayContextTransport(trusted);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path], { entityReplayContext })).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      entityReplayContext,
      entityReplayIdentity: expect.stringContaining('comblang-synthetic-evidence-v1'),
    });
  });

  test('prints a successful linked Decider v6 result through check and test output', async () => {
    const { prototypes } = await deciderPrototypeProvider();
    const [source, tests] = await circuitTestFiles(
      `const A = Signal('virtual', 'signal-A');
const input: Network = CC(5 * A);
const gate: DeciderCombinator = Decider({ condition: input[A] > 0, outputs: [input[A]], elseOutputs: [1 * A] });
const output = new Network();
output += gate;`,
      `test('linked v6 Decider is executable', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(1);
});`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', source], { prototypes })).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 2,
      prototypeEnvironment: { identity: prototypes.identity },
    });
    log.mockClear();

    const testExit = await run(['test', '--json', source, tests], { prototypes });
    const testReport = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ testExit, report: testReport }).toMatchObject({
      testExit: 0,
      report: {
        diagnostics: [],
        tests: { passed: 1, failed: 0, results: [{ status: 'passed' }] },
        prototypeEnvironment: { identity: prototypes.identity },
      },
    });
  });

  test('executes Anything and Everything constant and copy rows through the CLI test runner', async () => {
    const { prototypes } = await deciderPrototypeProvider();
    const [source, tests] = await circuitTestFiles(
      `const A = Signal('virtual', 'signal-A');
const input: Network = CC(5 * A);
const output = new Network();
output += IF(Anything(input) > 0, [3 * ANYTHING, 7 * EVERYTHING, Anything(input), Everything(input)]);`,
      `test('wildcard constant and copy rows add for one selected candidate', ({ network, tick, expectSignal }) => {
  tick(2);
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(20);
});`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['test', '--json', source, tests], { prototypes });
    expect({ exitCode, report: JSON.parse(String(log.mock.calls[0]?.[0])) }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        tests: { passed: 1, failed: 0, results: [{ status: 'passed' }] },
      },
    });
  });

  test('rejects an unbound provider replay context before CLI source execution', async () => {
    const path = await sourceFile(`throw new Error('source executed');`);
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const trusted = createTrustedEntityReplayContext({
      database: { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity },
      source: 'provider',
      evidenceIdentity: 'provider-evidence-v1',
      policyIdentity: 'provider-policy-v1',
      profiles: [
        {
          ...structuredClone(syntheticZeroPortEntityProfile),
          ref: {
            ...syntheticZeroPortEntityProfile.ref,
            database: { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity },
          },
        },
      ],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(
      await run(['check', '--json', path], {
        prototypes,
        entityReplayContext: entityReplayContextTransport(trusted),
      }),
    ).toBe(2);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'ER1001' })],
    });
    expect(String(log.mock.calls[0]?.[0])).not.toContain('source executed');
  });

  test('keeps a cloneable Entity transport powerless without CLI host authority', async () => {
    const path = await sourceFile(`const entity = Entity('entity:synthetic-zero-port');`);
    const trusted = createTrustedEntityReplayContext({
      database: syntheticZeroPortEntityProfile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'comblang-synthetic-evidence-v1',
      policyIdentity: 'comblang-entity-policy-v1',
      profiles: [syntheticZeroPortEntityProfile],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(
      await run(['check', '--json', path], {
        entityReplayContext: entityReplayContextTransport(trusted),
      }),
    ).toBe(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'RT2027', severity: 'error' })],
    });
  });

  test('accepts host-bound Entity source through the programmatic CLI environment', async () => {
    const path = await sourceFile(`const entity = Entity('assembling-machine-3');`);
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const profile: EntityProfile = {
      ...structuredClone(syntheticZeroPortEntityProfile),
      ref: {
        ...syntheticZeroPortEntityProfile.ref,
        prototypeKey: 'entity:assembling-machine-3',
        database: {
          schemaVersion: prototypes.schemaVersion,
          identity: prototypes.identity,
        },
      },
    };
    const trustedEntityReplayContext = createTrustedEntityReplayContext({
      database: profile.ref.database,
      source: 'provider',
      evidenceIdentity: 'provider-evidence-v1',
      policyIdentity: 'provider-policy-v1',
      profiles: [profile],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(
      await run(['check', '--json', path], {
        prototypes,
        trustedEntityReplayContext,
      }),
    ).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 0,
    });
  });

  test('exports multiple shared-call Entity inputs through the selected CLI provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const path = await sourceFile(`const A = Signal('virtual', 'signal-A');
const a = new Network();
const b = new Network();
a += CC(1 * A);
b += CC(2 * A);
const machine = Entity('assembling-machine-3');
const x = machine(a, b);
a += x;
b += x;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
    const response = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(response.ok).toBe(true);
    const blueprint = response.document.blueprint;
    expect(
      blueprint.entities.filter(({ name }: { name: string }) => name === 'assembling-machine-3'),
    ).toHaveLength(1);
    expect(blueprint.entities).toHaveLength(3);
    expect(blueprint.wires).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports equivalent native-name and defines Entity selectors through the CLI provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exportWith = async (redSelector: string, greenSelector: string) => {
      const path = await sourceFile(`const A = Signal('virtual', 'signal-A');
const red = new Network<R>();
const green = new Network<G>();
red += CC(1 * A);
green += CC(2 * A);
const machine = Entity('assembling-machine-3');
machine.bind(${redSelector}, red);
machine.bind(${greenSelector}, green);`);
      expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
      const response = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
      expect(response.ok).toBe(true);
      return response.document.blueprint;
    };

    const named = await exportWith("'circuit_red'", "'circuit_green'");
    const defined = await exportWith(
      'defines.wire_connector_id.combinator_input_red',
      'defines.wire_connector_id.combinator_input_green',
    );
    expect(named.wires).toHaveLength(2);
    expect(defined.wires).toEqual(named.wires);
    const entityNumber = named.entities.find(
      ({ name }: { name: string }) => name === 'assembling-machine-3',
    )?.entity_number;
    const endpointIds = named.wires
      .flatMap(([from, fromConnector, to, toConnector]: readonly number[]) =>
        from === entityNumber ? [fromConnector] : to === entityNumber ? [toConnector] : [],
      )
      .sort((left: number, right: number) => left - right);
    expect(endpointIds).toEqual([1, 2]);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports equivalent native-name and defines copper selectors through the CLI provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exportWith = async (poleSelector: string, switchSelector: string) => {
      const path = await sourceFile(`const pole = Entity('small-electric-pole');
const sw = Entity('power-switch');
pole.bind(${poleSelector}, sw.port(${switchSelector}));`);
      expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
      const response = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
      expect(response.ok).toBe(true);
      return response.document.blueprint;
    };

    const named = await exportWith("'pole_copper'", "'power_switch_right_copper'");
    const defined = await exportWith(
      'defines.wire_connector_id.pole_copper',
      'defines.wire_connector_id.power_switch_right_copper',
    );
    expect(defined.wires).toEqual(named.wires);
    expect(named.wires).toHaveLength(1);
    expect(named.wires[0]?.slice(1)).toEqual([5, 2, 6]);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports a shared big electric pole as one circuit-only Entity', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const path = await sourceFile(`const A = Signal('virtual', 'signal-A');
const input = CC(1 * A);
const output = CC(2 * A);
const pole = Entity('big-electric-pole').at(4, 5, 8);
pole(input);
output += pole;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
    const response = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(response.ok).toBe(true);
    const blueprint = response.document.blueprint;
    expect(blueprint.entities).toHaveLength(3);
    const poleEntity = blueprint.entities.find(
      ({ name }: { name: string }) => name === 'big-electric-pole',
    );
    expect(poleEntity).toMatchObject({
      name: 'big-electric-pole',
      position: { x: 4, y: 5 },
      direction: 8,
    });
    expect(poleEntity).not.toHaveProperty('connections');
    expect(blueprint.wires).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports a shared Entity lazy output through the selected CLI provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const path = await sourceFile(`const input = new Network();
const machine = Entity('iron-chest');
machine(input);
const output: Network = machine;
const doubled = output * 2;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
    const response = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(response.ok).toBe(true);
    const blueprint = response.document.blueprint;
    expect(
      blueprint.entities.filter(({ name }: { name: string }) => name === 'iron-chest'),
    ).toHaveLength(1);
    expect(
      blueprint.entities.filter(({ name }: { name: string }) => name === 'arithmetic-combinator'),
    ).toHaveLength(1);
    expect(blueprint.wires).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports a callable bundled small-lamp through the CLI provider', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const path = await sourceFile(
      [
        "const signal = Signal('virtual', 'signal-A');",
        'const state = new Network<R>();',
        'state += CC(1 * signal);',
        "const lamp = Lamp('small-lamp', {",
        '  control_behavior: {',
        '    circuit_enabled: true,',
        "    circuit_condition: { first_signal: signal, comparator: '>', constant: 0 },",
        '  },',
        '}).at(4, 5, 8);',
        'lamp(state);',
      ].join('\n'),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
    const response = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(response.ok).toBe(true);
    const blueprint = response.document.blueprint;
    expect(
      blueprint.entities.filter(({ name }: { name: string }) => name === 'small-lamp'),
    ).toEqual([
      expect.objectContaining({
        name: 'small-lamp',
        position: { x: 4, y: 5 },
        direction: 8,
        control_behavior: expect.objectContaining({ circuit_enabled: true }),
      }),
    ]);
    expect(
      blueprint.entities.filter(({ name }: { name: string }) => name === 'constant-combinator'),
    ).toHaveLength(1);
    expect(blueprint.wires).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  test('exports a configured provider-backed inserter with its shared input and output wires', async () => {
    const { prototypes } = await loadPrototypeDatabase(builtinPrototypeDatabase);
    const path = await sourceFile(
      [
        "const A = Signal('virtual', 'signal-A');",
        'const input = CC(1 * A);',
        'const output = CC(2 * A);',
        "const inserter = Entity('inserter', {",
        '  control_behavior: { circuit_read_hand_contents: true },',
        '}).at(7, 8, 4);',
        'inserter(input);',
        'output += inserter;',
      ].join('\n'),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['blueprint', 'export', '--json', path], { prototypes })).toBe(0);
    const response = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(response.ok).toBe(true);
    const blueprint = response.document.blueprint;
    const inserters = blueprint.entities.filter(
      ({ name }: { name: string }) => name === 'inserter',
    );
    expect(inserters).toEqual([
      expect.objectContaining({
        name: 'inserter',
        position: { x: 7, y: 8 },
        direction: 4,
        control_behavior: { circuit_read_hand_contents: true },
      }),
    ]);
    expect(blueprint.entities).toHaveLength(3);
    expect(blueprint.wires).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  test('rejects a host-bound Entity context for a different selected provider before execution', async () => {
    const path = await sourceFile(`throw new Error('source executed');`);
    const firstDatabase = syntheticPrototypeDatabase();
    const secondDatabase = structuredClone(firstDatabase) as {
      environment: { factorioVersion: string };
    };
    secondDatabase.environment.factorioVersion = '2.1.18';
    const [{ prototypes: first }, { prototypes: second }] = await Promise.all([
      loadPrototypeDatabase(firstDatabase),
      loadPrototypeDatabase(secondDatabase),
    ]);
    const trustedEntityReplayContext = createTrustedEntityReplayContext({
      database: { schemaVersion: first.schemaVersion, identity: first.identity },
      source: 'provider',
      evidenceIdentity: 'provider-evidence-v1',
      policyIdentity: 'provider-policy-v1',
      profiles: [],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(
      await run(['check', '--json', path], { prototypes: second, trustedEntityReplayContext }),
    ).toBe(2);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'ER1001', severity: 'error' })],
    });
    expect(String(log.mock.calls[0]?.[0])).not.toContain('source executed');
  });

  test('provisions Entity construction from an explicitly selected CLI provider', async () => {
    const source = await sourceFile(`const entity = Entity('assembling-machine-3').at(2, 3, 8);`);
    const profile = await profileFile();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', '--prototypes', profile, source])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 0,
      entityReplayContext: {
        source: 'provider',
        profileSetIdentity: expect.stringMatching(/^entity-profile-set-sha256:[0-9a-f]{64}$/),
      },
    });
  });

  test('retains provider prototype types for generic and family Entity paths', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-lamp',
      name: 'fixture-lamp',
      type: 'lamp',
      blueprintEligible: true,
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
    const { prototypes } = await loadPrototypeDatabase(database);
    const provisioned = new EntityProvisioningService().provision(
      prototypes,
      conservativeEntityProvisioningPolicy,
    );
    expect(
      provisioned.profiles.find(({ ref }) => ref.prototypeKey === 'entity:assembling-machine-3'),
    ).toMatchObject({ prototypeType: 'assembling-machine' });
    expect(
      provisioned.profiles.find(({ ref }) => ref.prototypeKey === 'entity:fixture-lamp'),
    ).toMatchObject({ prototypeType: 'lamp' });

    const source = await sourceFile(`const machine = Entity('assembling-machine-3');
const lamp = Lamp('fixture-lamp');`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', source], { prototypes })).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 0,
      entityReplayContext: { source: 'provider' },
    });
  });

  test('accepts bounded raw Entity configuration through the selected CLI provider', async () => {
    const source = await sourceFile(`const machine = Entity('assembling-machine-3', {
  raw: {
    recipe: 'iron-gear-wheel',
    quality: 'normal',
    control_behavior: { read_contents: true, enabled: false },
    sections: [{ filters: [{ name: 'iron-plate', count: 0 }], active: false }],
    modded_field: { empty: [], zero: 0, disabled: false },
  },
}).at(2, 3, 8);`);
    const profile = await profileFile();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', '--prototypes', profile, source])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 0,
      entityReplayContext: { source: 'provider' },
    });
  });

  test('accepts schema-checked Entity fragments through the selected CLI provider', async () => {
    const source = await sourceFile(`const signal = Signal('virtual', 'signal-A');
const machine = Entity('assembling-machine-3', {
  recipe: 'iron-gear-wheel',
  recipe_quality: 'normal',
  control_behavior: { read_contents: false, working_signal: signal },
}).at(2, 3, 8);`);
    const profile = await profileFile();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', '--prototypes', profile, source])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 0,
      entityReplayContext: { source: 'provider' },
    });
  });

  test('accepts a schema-checked logistics Entity through the selected CLI provider', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-logistics',
      name: 'fixture-logistics',
      type: 'logistic-container',
      blueprintEligible: true,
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
    const source = await sourceFile(`const chest = Entity('fixture-logistics', {
  request_filters: {
    request_from_buffers: false,
    trash_not_requested: false,
    sections: [{
      active: true,
      index: 0,
      group: 'logistics',
      multiplier: 1,
      filters: [{ index: 0, name: 'iron-plate', type: 'item', count: 1, request_from: 'all' }],
    }],
  },
}).at(2, 3, 8);`);
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 0,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('constructs a Lamp facade through the selected CLI provider', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-lamp',
      name: 'fixture-lamp',
      type: 'lamp',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const lamp = Lamp('fixture-lamp', { always_on: false }).at(2, 3, 8);`,
    );
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 0,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('constructs a Roboport facade through the selected CLI provider', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-roboport',
      name: 'fixture-roboport',
      type: 'roboport',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const roboport = Roboport('fixture-roboport', { raw: { request_filters: { sections: [] } } }).at(2, 3, 8);`,
    );
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 0,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('constructs a Constant Entity facade through the selected CLI provider', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-constant',
      name: 'fixture-constant',
      type: 'constant-combinator',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const constant = Constant('fixture-constant', { player_description: 'cli fixture', control_behavior: { is_on: false, sections: { sections: [] } } }).at(2, 3, 8);`,
    );
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 0,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('constructs a checked Selector facade through the selected CLI provider', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:fixture-selector',
      name: 'fixture-selector',
      type: 'selector-combinator',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const selector = Selector('fixture-selector', { control_behavior: { operation: 'select', select_max: false, index_constant: 0 } }).at(2, 3, 8);`,
    );
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 0,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('checks exact Arithmetic through the selected CLI provider as cumulative v5', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:arithmetic-combinator',
      name: 'arithmetic-combinator',
      type: 'arithmetic-combinator',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const A = Signal('virtual', 'signal-A');
const input = new Network();
const exact: ArithmeticCombinator = Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: A }).at(2, 3, 8);
const output = new Network();
output += exact;`,
    );
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['check', '--json', '--prototypes', profile, source]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        producerCount: 1,
        entityReplayContext: { source: 'provider' },
      },
    });
  });

  test('runs an exact Selector through the CLI testbench as cumulative v7', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      entities: Array<Record<string, unknown>>;
    };
    database.entities.push({
      key: 'entity:selector-combinator',
      name: 'selector-combinator',
      type: 'selector-combinator',
      blueprintEligible: true,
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
    const source = await sourceFile(
      `const A = Signal('virtual', 'signal-A');
const input = new Network();
const exact: SelectorCombinator = Selector({ input, operation: 'count', output: A });
const output = new Network();
output += exact;`,
    );
    const tests =
      await sourceFile(`test('selector count', ({ network, drive, tick, expectSignal }) => {
  drive(network('input'), [[Signal('virtual', 'signal-A'), 2]]);
  tick(2);
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(1);
});`);
    const profile = await profileFile(JSON.stringify(database));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await run(['test', '--json', '--prototypes', profile, source, tests]);
    const report = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(report.tests.results[0]).toMatchObject({ status: 'passed' });
    expect({ exitCode, report }).toMatchObject({
      exitCode: 0,
      report: {
        diagnostics: [],
        tests: { passed: 1, failed: 0 },
      },
    });
  });

  test('does not provision an explicitly non-blueprintable CLI Entity', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      capabilities: { entityCircuitCapabilities: boolean };
      entities: Array<Record<string, unknown>>;
    };
    database.capabilities.entityCircuitCapabilities = false;
    database.entities.push({
      key: 'entity:grenade',
      name: 'grenade',
      type: 'projectile',
      blueprintEligible: false,
    });
    const profile = await profileFile(JSON.stringify(database));
    const source = await sourceFile(
      `const entity = Entity('grenade');
throw new Error('source executed');`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', '--prototypes', profile, source])).toBe(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'RT2027', severity: 'error' })],
    });
    expect(String(log.mock.calls[0]?.[0])).not.toContain('source executed');
  });

  test('reports a recursive union parameter mismatch at the executed call site', async () => {
    const argument = "'wrong'";
    const text = `function Read(input: Readonly<Network> | number) { return input; }
const result = Read(${argument});`;
    const path = await sourceFile(text);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const report = JSON.parse(String(log.mock.calls[0]?.[0])) as {
      readonly diagnostics: readonly { code: string; span?: { start: number; end: number } }[];
    };
    const diagnostic = report.diagnostics.find(({ code }) => code === 'RT2015');
    expect(diagnostic?.span).toBeDefined();
    expect(text.slice(diagnostic!.span!.start, diagnostic!.span!.end)).toBe(argument);
  });

  async function profileFile(text = JSON.stringify(syntheticPrototypeDatabase())) {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-prototypes-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'profile with spaces.json');
    await writeFile(path, text, 'utf8');
    return path;
  }

  test('loads a validated database and reports its identity for check and test', async () => {
    const profile = await profileFile();
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const [source, tests] = await circuitTestFiles(
      `const PLATE = Signal(prototypes.item['iron-plate'].name);
const output = CC(prototypes.item['iron-plate'].stackSize * PLATE);`,
      `test('stack size from profile', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('iron-plate')).toBe(100);
});`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const options = [
      '--json',
      '--prototypes',
      profile,
      '--prototype-identity',
      prototypes.identity,
    ];
    expect(await run(['check', source, ...options])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 1,
      prototypeEnvironment: {
        identity: prototypes.identity,
        factorioVersion: '2.1.16',
        capabilities: prototypes.capabilities,
      },
    });
    log.mockClear();
    expect(await run(['test', ...options, source, tests])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      tests: { passed: 1, failed: 0 },
      prototypeEnvironment: { identity: prototypes.identity },
    });
    log.mockClear();
    expect(await run(['check', '--json', source])).toBe(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'EX1004' })],
    });
  });

  test('serializes space-location and asteroid-chunk collections into CLI source evaluation', async () => {
    const database = structuredClone(syntheticPrototypeDatabase()) as {
      capabilities: Record<string, boolean>;
      spaceLocations: { key: string; name: string }[];
      asteroidChunks: { key: string; name: string }[];
    };
    database.capabilities.spaceLocations = true;
    database.capabilities.asteroidChunks = true;
    database.spaceLocations = [{ key: 'space-location:cli-orbit', name: 'cli-orbit' }];
    database.asteroidChunks = [{ key: 'asteroid-chunk:cli-chunk', name: 'cli-chunk' }];
    const profile = await profileFile(JSON.stringify(database));
    const source =
      await sourceFile(`const locations = Object.keys(prototypes.space_location).sort();
const chunks = Object.keys(prototypes.asteroid_chunk).sort();
if (locations[0] !== 'cli-orbit' || chunks[0] !== 'cli-chunk') throw new Error('prototype profile missing collections');
const output = CC(1 * Signal('space-location', locations[0]), 2 * Signal('asteroid-chunk', chunks[0]));`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', '--prototypes', profile, source])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      producerCount: 1,
      prototypeEnvironment: {
        capabilities: { spaceLocations: true, asteroidChunks: true },
      },
    });
  });

  test('accepts distinct modified profiles without sharing global state', async () => {
    const original = validatePrototypeDatabase(syntheticPrototypeDatabase());
    const modified = {
      ...original,
      items: original.items.map((item) => ({ ...item, stackSize: 250 })),
    };
    const [basePath, moddedPath] = await Promise.all([
      profileFile(JSON.stringify(original)),
      profileFile(JSON.stringify(modified)),
    ]);
    const source = await sourceFile(
      'const output = CC(prototypes.item["iron-plate"].stackSize * Signal("iron-plate"));',
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await run(['check', '--json', '--prototypes', basePath, source])).toBe(0);
    const modifiedSource =
      await sourceFile(`if (prototypes.item['iron-plate'].stackSize !== 250) throw new Error('wrong profile');
const output = CC(prototypes.item['iron-plate'].stackSize * Signal('iron-plate'));`);
    expect(await run(['check', '--json', '--prototypes', moddedPath, modifiedSource])).toBe(0);
    const results = log.mock.calls.map(([value]) => JSON.parse(String(value)));
    expect(results[0].prototypeEnvironment.identity).not.toBe(
      results[1].prototypeEnvironment.identity,
    );
  });

  test.each([
    { text: '{', code: 'PT1006', path: '<json>' },
    { text: '{"schemaVersion":99}', code: 'PT1000', path: 'schemaVersion' },
  ])(
    'reports invalid profile $code as structured JSON before reading source',
    async ({ text, code, path }) => {
      const profile = await profileFile(text);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(await run(['check', '--json', '--prototypes', profile, 'does-not-exist.ts'])).toBe(2);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        diagnostics: [{ code, path }],
      });
      expect(error).not.toHaveBeenCalled();
    },
  );

  test('rejects missing files, mismatched pins, missing pinned providers and conflicting inputs', async () => {
    const profile = await profileFile();
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const cases = [
      { args: ['--prototypes', `${profile}.missing`], code: 'CLI1002' },
      { args: ['--prototype-identity', prototypes.identity], code: 'CLI1003' },
      { args: ['--prototypes', profile, '--prototype-identity', 'wrong'], code: 'CLI1003' },
      { args: ['--prototypes', profile], code: 'CLI1001', environment: { prototypes } },
    ];
    for (const entry of cases) {
      log.mockClear();
      expect(
        await run(['check', '--json', ...entry.args, 'does-not-exist.ts'], entry.environment),
      ).toBe(2);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        diagnostics: [{ code: entry.code }],
      });
    }
  });

  test('shows the selected profile in human output and validates injected pins', async () => {
    const source = await sourceFile('const output = CC();');
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(
      await run(['check', '--prototype-identity', prototypes.identity, source], { prototypes }),
    ).toBe(0);
    expect(log.mock.calls[0]?.[0]).toContain(prototypes.identity);
  });

  test('keeps usage and source I/O errors machine-readable in JSON mode', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const [args, code] of [
      [['check', '--json', '--prototypes'], 'CLI1001'],
      [['test', '--json', 'only-source.ts'], 'CLI1001'],
      [['check', '--json', 'missing-source-file.ts'], 'CLI1004'],
    ] as const) {
      log.mockClear();
      expect(await run(args)).toBe(2);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ diagnostics: [{ code }] });
    }
  });
});

describe('factorio-dsl check', () => {
  test('prints the call location for an executed spread placement error', async () => {
    const path = await sourceFile(`const coordinates = [1, 2, 4, 8];
CC().at(...coordinates);`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run(['check', path])).toBe(1);
    expect(error.mock.calls).toEqual([
      [
        expect.stringContaining(
          'main.factorio.ts:2:1 - error EX1001: .at(x, y, direction?) requires two or three arguments.',
        ),
      ],
    ]);
  });

  test('prints the caller line and column for an aliased spread argument failure', async () => {
    const path =
      await sourceFile(`function Read(input: Readonly<Network>): Network { return input + 0; }
const alias = Read;
const values = [5];
alias(...values);`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run(['check', path])).toBe(1);
    expect(error.mock.calls).toEqual([
      [expect.stringContaining('main.factorio.ts:4:7 - error RT2015:')],
    ]);
  });

  test('uses an explicitly injected prototype environment', async () => {
    const path = await sourceFile(`const PLATE = Signal(prototypes.item['iron-plate'].name);
const source = CC(prototypes.item['iron-plate'].stackSize * PLATE);`);
    const { prototypes } = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path], { prototypes })).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 1,
    });
  });

  test('rejects a reserved DSL binding before executed elaboration', async () => {
    const path = await sourceFile(`const CC = () => 123;
CC();`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL1045', severity: 'error', span: expect.any(Object) }),
    ]);
    expect(result.producerCount).toBe(0);
  });

  test('runs executed circuit validation and reports producer totals as JSON', async () => {
    const path = await sourceFile(`const CHEST = Signal("chest");
const input = CC(5 * CHEST);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 1,
    });
  });

  test('reports executed capability descriptors as JSON audit data', async () => {
    const path = await sourceFile(`function Scale(input: Readonly<Network<R>>): Network {
  return input + 1;
}
const input = new Network<R>();
const output: Network = Scale(input);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).capabilityUses).toMatchObject([
      { network: 'input', capability: 'readonly', parameter: 'input', fixedColor: 'red' },
    ]);
  });

  test('reports successful transfer and pair descriptors as JSON audit data', async () => {
    const path = await sourceFile(`const A = Signal("virtual", "signal-A");
const red = new Network<R>();
const green = new Network<G>();
const observed: Network = pair(red, green)[A] + 0;
const destination = new Network();
const source = new Network();
destination.take(source);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.networkPairs).toMatchObject([{ networks: ['red', 'green'] }]);
    expect(result.networkTransfers).toMatchObject([
      { destination: 'destination', source: 'source' },
    ]);
  });

  test('reports semantic errors in branches that execution would skip', async () => {
    const path = await sourceFile(`const output = new Network();
if (false) {
  output += 5;
}`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['check', path])).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain(
      '3:3 - error CL1034: Network += requires a combinator producer',
    );
  });

  test('preserves structured ownership diagnostics from executed aliases', async () => {
    const path = await sourceFile(`const destination = new Network();
const source = new Network();
const aliases = [source];
destination.take(source);
const output: Network = aliases[0] + 1;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2012', severity: 'error', related: expect.any(Array) }),
    ]);
  });

  test('reports runtime borrow conflicts that conservative semantics cannot prove', async () => {
    const path = await sourceFile(`const network = new Network();
function Invalid(_read: Readonly<Network>): void {
  network += CC(1 * Signal("virtual", "signal-A"));
}
Invalid(network);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2016', severity: 'error', related: expect.any(Array) }),
    ]);
  });

  test('reports caller-side use after a Move parameter transfer', async () => {
    const path = await sourceFile(`function Pass(input: Move<Network>): Network { return input; }
const input = new Network();
const result = Pass(input);
const output: Network = input + 1;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2012', severity: 'error', related: expect.any(Array) }),
    ]);
  });

  test('reports a duplicate to(...) destination at the attachment statement', async () => {
    const statement = 'to(a, a) += input + 0;';
    const path = await sourceFile(`const input = new Network();
const a = new Network();
${statement}`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2004', severity: 'error', span: expect.any(Object) }),
    ]);
  });

  test('checks a both-colors pair input through the executed pipeline', async () => {
    const path = await sourceFile(`const A = Signal("virtual", "signal-A");
const red: Network<R> = CC(2 * A);
const green: Network<G> = CC(3 * A);
const output: Network = pair(red, green)[A] + 0;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 3,
    });
  });

  test('checks stored combinators and selected free fan-out destinations', async () => {
    const path = await sourceFile(`const A = Signal("virtual", "signal-A");
const input = new Network();
let comb: DeciderCombinator = when(input > 0).then(input);
const first = new Network();
const second = new Network();
to(first, second)[A] += comb;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 1,
    });
  });

  test('reports an explicitly narrowed Network at its combinator return statement', async () => {
    const path = await sourceFile(`function test(input: Readonly<Network>): ArithmeticCombinator {
  let tmp: Network = input + 0;
  return tmp;
}
const input = new Network();
const output = test(input);`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['check', path])).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain(
      '3:3 - error CL1044: ArithmeticCombinator function must return',
    );
  });

  test('keeps a producer stored in a dynamic container slot live', async () => {
    const path = await sourceFile(`function test(input: Readonly<Network>): ArithmeticCombinator {
  let tmp = [];
  tmp[1] = input + 0;
  return tmp[1];
}
const input = new Network();
const output: Network = test(input);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 1,
    });
  });

  test('reports a third Combinator attachment through a fluent alias', async () => {
    const path = await sourceFile(`const A = Signal('virtual', 'signal-A');
const input = new Network();
const producer: ArithmeticCombinator = input + 0;
const configured: ArithmeticCombinator = producer.at(1, 2);
const first = new Network();
const second = new Network();
const third = new Network();
first += producer;
second += configured;
third += configured;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2028', related: expect.any(Array) }),
    ]);
  });

  test('warns only after execution for an unused producer in a container', async () => {
    const path = await sourceFile(`const input = new Network();
const tmp = [];
tmp[1] = input + 0;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
  });

  test('passes a stored Producer through a concrete function parameter', async () => {
    const path =
      await sourceFile(`function Identity(value: ArithmeticCombinator): ArithmeticCombinator {
  return value;
}
const input = new Network();
const producer: ArithmeticCombinator = input + 0;
const output: Network = Identity(producer);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 1,
    });
  });

  test('checks concrete Producer types through container destructuring', async () => {
    const path = await sourceFile(`const input = new Network();
const arithmetic: ArithmeticCombinator = input + 0;
const decider: DeciderCombinator = when(input > 0).then(input);
const values = [arithmetic, decider];
let [firstProducer, secondProducer]: [ArithmeticCombinator, DeciderCombinator] = values;
const first = new Network();
const second = new Network();
first += firstProducer;
second += secondProducer;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 2,
    });
  });

  test('checks concrete Producer types on later typed slot assignments', async () => {
    const path = await sourceFile(`const input = new Network();
let direct: ArithmeticCombinator;
direct = input + 0;
let slots: DeciderCombinator[] = [];
slots[0] = when(input > 0).then(input);
const first = new Network();
const second = new Network();
first += direct;
second += slots[0];`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [],
      producerCount: 2,
    });
  });

  test('reports a structured output Signal conflict from fluent attachment', async () => {
    const path = await sourceFile(`const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
IF(input[A] > 0, input[A]).to(output, B);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).diagnostics).toEqual([
      expect.objectContaining({ code: 'RT2023', severity: 'error', related: expect.any(Array) }),
    ]);
  });

  test('reports the second physical output binding with both source locations', async () => {
    const secondBinding = 'second[B] += comb';
    const text = `const input = new Network();
const first = new Network();
const second = new Network();
const comb = input + 1;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
first[A] += comb;
${secondBinding};`;
    const path = await sourceFile(text);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(1);
    const diagnostic = JSON.parse(String(log.mock.calls[0]?.[0])).diagnostics.find(
      ({ code }: { code: string }) => code === 'RT2023',
    );
    expect(diagnostic).toMatchObject({ code: 'RT2023', severity: 'error' });
    expect(text.slice(diagnostic.span.start, diagnostic.span.end)).toBe(secondBinding);
    expect(diagnostic.related).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'Combinator output Signal was first bound here.' }),
      ]),
    );
  });

  test('accepts ordinary assignment as moved container-slot replacement', async () => {
    const path = await sourceFile(`function Advance(input: Move<Network>): Network {
  input += input + 1;
  return input;
}
const stages: Network[] = [new Network()];
stages[0] = Advance(stages[0]);
const output: Network = stages[0] + 1;`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['check', '--json', path])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      diagnostics: [{ code: 'CL2001', severity: 'warning' }],
      producerCount: 2,
    });
  });
});

test.each(['observations', 'compare-observations'] as const)(
  'rejects removed prototype command %s instead of treating it as a data format',
  async (removedCommand) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run(['prototypes', removedCommand])).toBe(2);
    const message = String(error.mock.calls[0]?.[0]);
    expect(message).toContain('factorio-dsl prototypes normalize');
    expect(message).not.toContain(removedCommand);
  },
);

describe('factorio-dsl prototypes normalize', () => {
  test('writes a validated Prototype DB from a native dump and explicit metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-prototype-dump-'));
    temporaryDirectories.push(directory);
    const dumpPath = join(directory, 'data-raw-dump.json');
    const metadataPath = join(directory, 'metadata.json');
    const outputPath = join(directory, 'prototypes.json');
    await Promise.all([
      writeFile(
        dumpPath,
        JSON.stringify({
          item: { plate: { type: 'item', name: 'plate', stack_size: 100 } },
          fluid: { water: { type: 'fluid', name: 'water' } },
          recipe: {
            plate: {
              type: 'recipe',
              name: 'plate',
              ingredients: [],
              results: [{ type: 'item', name: 'plate', amount: 1 }],
            },
          },
          'recipe-category': {
            crafting: { type: 'recipe-category', name: 'crafting' },
          },
          quality: { normal: { type: 'quality', name: 'normal', level: 0 } },
          'virtual-signal': {
            'signal-A': { type: 'virtual-signal', name: 'signal-A' },
          },
        }),
        'utf8',
      ),
      writeFile(
        metadataPath,
        JSON.stringify({
          factorioVersion: '2.1.16',
          expansions: [],
          mods: [{ name: 'base', version: '2.1.16' }],
        }),
        'utf8',
      ),
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await run(['prototypes', 'normalize', dumpPath, metadataPath, outputPath])).toBe(0);
    const database = validatePrototypeDatabase(JSON.parse(await readFile(outputPath, 'utf8')));
    expect(database.items).toEqual([{ key: 'item:plate', name: 'plate', stackSize: 100 }]);
    expect(database.recipes[0]).toMatchObject({ categories: ['crafting'], energy: 0.5 });
    expect(String(log.mock.calls[0]?.[0])).toContain('1 item(s), 1 recipe(s)');
  });

  test('writes and checks a reproducible asset with its provenance manifest', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'comblang-prototype-asset-'));
    temporaryDirectories.push(directory);
    const dumpPath = join(directory, 'data-raw-dump.json');
    const metadataPath = join(directory, 'metadata.json');
    const outputPath = join(directory, 'prototypes.json');
    await Promise.all([
      writeFile(
        dumpPath,
        JSON.stringify({
          item: { plate: { type: 'item', name: 'plate', stack_size: 100 } },
          fluid: { water: { type: 'fluid', name: 'water' } },
          recipe: {
            plate: {
              type: 'recipe',
              name: 'plate',
              ingredients: [],
              results: [{ type: 'item', name: 'plate', amount: 1 }],
            },
          },
          'recipe-category': {
            crafting: { type: 'recipe-category', name: 'crafting' },
          },
          quality: { normal: { type: 'quality', name: 'normal', level: 0 } },
          'virtual-signal': {
            'signal-A': { type: 'virtual-signal', name: 'signal-A' },
          },
        }),
        'utf8',
      ),
      writeFile(
        metadataPath,
        JSON.stringify({
          factorioVersion: '2.1.17',
          expansions: [],
          mods: [{ name: 'base', version: '2.1.17' }],
        }),
        'utf8',
      ),
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await run(['prototypes', 'asset', 'generate', dumpPath, metadataPath, outputPath])).toBe(
      0,
    );
    const manifest = JSON.parse(await readFile(`${outputPath}.manifest.json`, 'utf8')) as {
      readonly databaseIdentity: string;
      readonly input: { readonly rawDumpSha256: string; readonly metadataSha256: string };
    };
    expect(manifest).toMatchObject({
      kind: 'comblang-prototype-database-asset',
      databaseIdentity: expect.stringMatching(/^comblang-prototypes-v1-sha256:/),
      input: {
        rawDumpSha256: expect.stringMatching(/^sha256:/),
        metadataSha256: expect.stringMatching(/^sha256:/),
      },
    });
    expect(
      await run(['prototypes', 'asset', 'generate', '--check', dumpPath, metadataPath, outputPath]),
    ).toBe(0);
    expect(String(log.mock.calls.at(-1)?.[0])).toContain('reproducible');
  });

  test('does not silently consume asset-only --check on another prototype command', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(
      await run(['prototypes', 'normalize', '--check', 'dump.json', 'metadata.json', 'out.json']),
    ).toBe(2);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('factorio-dsl prototypes normalize'),
    );
  });
});

describe('factorio-dsl test', () => {
  test.each(['memo', 'object'])(
    'runs the checked-in %s acceptance testbench through CLI JSON',
    async (name) => {
      const base = new URL(`../../../examples/testbench-${name}/`, import.meta.url);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      expect(
        await run([
          'test',
          '--json',
          fileURLToPath(new URL('main.factorio.ts', base)),
          fileURLToPath(new URL('circuit.test.js', base)),
        ]),
      ).toBe(0);
      const result = JSON.parse(String(log.mock.calls[0]?.[0]));
      expect(
        result.diagnostics.filter(({ severity }: { severity: string }) => severity === 'error'),
      ).toEqual([]);
      expect(result.tests).toMatchObject({ passed: 3, failed: 0 });
      for (const entry of result.tests.results) {
        expect(entry.trace).toMatchObject({
          format: 'comblang-trace',
          endTick: expect.any(Number),
        });
        expect(entry.debug).toMatchObject({ format: 'comblang-debug', version: 1 });
      }
    },
  );

  test('returns shared structured results and trace documents as JSON', async () => {
    const [sourcePath, testPath] = await circuitTestFiles(
      `const A = Signal("virtual", "signal-A");
const input = new Network();
const output: Network = input + 1;`,
      `const A = Signal("virtual", "signal-A");
test("traced pass", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("output"));
  drive(network("input"), [[A, 4]]);
  tick(2);
  expectSignal(network("output"), A).toBe(5);
});
test("debug failure", ({ execution }) => {
  execution.debug.root.network("missing");
});`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['test', '--json', sourcePath, testPath])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
    expect(result.tests).toMatchObject({ passed: 1, failed: 1 });
    expect(result.tests.results[0]).toMatchObject({
      name: 'traced pass',
      status: 'passed',
      debug: {
        format: 'comblang-debug',
        version: 1,
        scopes: [{ path: [], producers: [{ producerKind: 'arithmetic' }] }],
      },
      trace: {
        format: 'comblang-trace',
        version: 1,
        endTick: 2,
        targets: [{ kind: 'network' }],
      },
    });
    expect(result.tests.results[1]).toMatchObject({
      name: 'debug failure',
      status: 'failed',
      failureKind: 'debug-query',
      code: 'DBG1001',
      candidates: expect.any(Array),
      debugScopePath: [],
    });
    const tracedNetworkId = result.tests.results[0].trace.targets[0].networkId;
    expect(result.tests.results[0].debug.scopes[0].producers[0].outputs).toContain(tracedNetworkId);
  });

  test('does not execute a test file when circuit compilation fails', async () => {
    const [sourcePath, testPath] = await circuitTestFiles(
      'const output = new Network();\noutput += 5;',
      'throw new Error("must not run");',
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(await run(['test', '--json', sourcePath, testPath])).toBe(1);
    const result = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(result.diagnostics).not.toEqual([]);
    expect(result).not.toHaveProperty('tests');
  });
});
