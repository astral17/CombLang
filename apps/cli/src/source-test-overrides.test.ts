import { mkdtemp, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createTrustedEntityReplayContext,
  generateBlueprintJson,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import * as sourceApi from '@comblang/runtime/source-compilation';
import * as bindingApi from '@comblang/runtime/source-parameter-binding';
import * as runtime from '@comblang/runtime';
import { parseDiagnosticPolicy } from '@comblang/shared';
import { run, type CliCompilationEnvironment } from './main.js';

const directories: string[] = [];
const sourceCounter = '__comblang_cli_test_override_source_runs';
const testCounter = '__comblang_cli_test_override_registration_runs';
const globals = globalThis as Record<string, unknown>;
const counted = `globalThis.${sourceCounter} += 1;\n`;
const registered = `globalThis.${testCounter} += 1;\n`;
const source = `${counted}const amount = Param.number('Amount', 5, { formula: 'opaque not evaluated', dependent: true });
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const scale = Param.number('Scale', 1);
const input = new Network();
const output = new Network();
const outputAlias = output;
input += Constant({ sections: [{ multiplier: scale, filters: [{ signal: channel, value: amount }] }] });
output += Arithmetic({ left: input[Signal('virtual', 'signal-A')], operation: 'add', right: amount, output: channel });`;
const chosen = [
  { id: 0, value: 8 },
  { id: 1, value: { type: 'virtual', name: 'signal-C', quality: 'rare' } },
  { id: 2, value: 1 },
];

// Private synthetic authority fixture: exercises replay, not native Factorio behavior.
async function parameterHost() {
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'structural',
    'decider-combinator',
  ] as const;
  const database = syntheticPrototypeDatabase() as { entities: Array<Record<string, unknown>> };
  database.entities.push(
    ...families.map((family) => ({
      key: `entity:${family}`,
      name: family,
      type: family === 'structural' ? 'container' : family,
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
    })),
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const identity = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const profiles = families.map((family, index): EntityProfile => ({
    ...structuredClone(syntheticZeroPortEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: identity,
      prototypeKey: `entity:${family}`,
      profileId: `profile:cli-test-${index}` as EntityProfile['ref']['profileId'],
    },
    prototypeType: family === 'structural' ? 'container' : family,
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: identity,
    source: 'synthetic',
    evidenceIdentity: 'cli-test-parameter-evidence',
    policyIdentity: 'cli-test-parameter-policy',
    profiles,
  });
  return {
    database,
    environment: { prototypes, trustedEntityReplayContext } satisfies CliCompilationEnvironment,
  };
}

function capture() {
  vi.stubGlobal(sourceCounter, 0);
  vi.stubGlobal(testCounter, 0);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return { log, error, warn, report: () => JSON.parse(String(log.mock.calls.at(-1)?.[0])) };
}

async function files(
  text = source,
  tests = `${registered}test('registered', () => {});`,
  values: unknown = chosen,
) {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-test-overrides-'));
  directories.push(directory);
  const sourcePath = join(directory, 'source.factorio.ts');
  const testPath = join(directory, 'circuit.test.js');
  const valuesPath = join(directory, 'values.json');
  await Promise.all([
    writeFile(sourcePath, text),
    writeFile(testPath, tests),
    writeFile(valuesPath, JSON.stringify(values)),
  ]);
  return { directory, sourcePath, testPath, valuesPath };
}

function assertions(
  amount: number,
  channel: { type: string; name: string; quality?: string },
  inputCount: number,
  outputCount: number,
  normalOutputCount = outputCount,
  register = true,
) {
  return `${register ? registered : ''}const S = Signal(${JSON.stringify(channel.type)}, ${JSON.stringify(channel.name)}, ${JSON.stringify(channel.quality)});
test('fresh concrete values', ({ network, session, tick, expectSignal, execution }) => {
  const input = network('input'); const output = network('outputAlias');
  expectSignal(input, S).toBe(0); expectSignal(output, S).toBe(0);
  session.trace(output);
  tick(); expectSignal(input, S).toBe(${inputCount}); expectSignal(output, S).toBe(${amount});
  tick(); expectSignal(output, S).toBe(${outputCount});
  expectSignal(output, Signal(${JSON.stringify(channel.type)}, ${JSON.stringify(channel.name)})).toBe(${normalOutputCount});
  expectSignal(output, Signal(${JSON.stringify(channel.type)}, ${JSON.stringify(channel.name)}, 'normal')).toBe(${normalOutputCount});
  if (${JSON.stringify(channel.name)} !== 'signal-A') {
    expectSignal(output, Signal('virtual', 'signal-A')).toBe(0);
  }
  expectSignal(output, Signal('virtual', 'signal-B')).toBe(0);
  if (execution.debug.root.network('output').id !== output.id) throw new Error('debug alias lost');
});`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('CLI test concrete override ingress', () => {
  test.each([
    ['missing', undefined, 'CLIBP1002'],
    ['utf8', new Uint8Array([0xff]), 'CLIBP1005'],
    ['json', '{', 'CLI1001'],
    ['overflow', '[{"id":0,"value":1e400}]', 'CLI1001'],
    ['oversize', 'sparse', 'CLIBP1002'],
  ] as const)(
    'reports %s before project/provider/source/test work',
    async (kind, content, code) => {
      const f = await files();
      const c = capture();
      const valuesPath = join(f.directory, `${kind}.json`);
      if (kind === 'oversize') {
        const handle = await open(valuesPath, 'w');
        try {
          await handle.truncate(1_048_577);
        } finally {
          await handle.close();
        }
      } else if (content !== undefined) await writeFile(valuesPath, content);
      expect(
        await run([
          'test',
          '--json',
          '--overrides',
          valuesPath,
          '--project',
          join(f.directory, 'missing-project.json'),
          f.sourcePath,
          f.testPath,
        ]),
      ).toBe(2);
      const report = c.report();
      expect(report).toMatchObject({ diagnostics: [{ code, severity: 'error' }] });
      expect(report).not.toHaveProperty('tests');
      expect(report).not.toHaveProperty('ok');
      if (code.startsWith('CLIBP')) expect(report.diagnostics[0].path).toBe(valuesPath);
      else expect(report.diagnostics[0].message).toContain(valuesPath);
      expect(globals[sourceCounter]).toBe(0);
      expect(globals[testCounter]).toBe(0);
    },
  );

  test.each(
    [
      ['--parameters', 'a', 'b'],
      ['--output', 'out', 'a', 'b'],
      ['a'],
      ['a', 'b', 'c'],
      ['--project', 'missing-project.json', 'a'],
      ['--project', 'p', '--prototypes', 'db'],
    ].map((args) => ({ args })),
  )('rejects malformed arguments before reading missing overrides: %j', async ({ args }) => {
    const c = capture();
    expect(await run(['test', '--json', '--overrides', 'missing-values.json', ...args])).toBe(2);
    expect(c.report().diagnostics[0]).toMatchObject({ code: 'CLI1001' });
    expect(c.report().diagnostics[0].message).not.toContain('Unable to open');
    expect(globals[sourceCounter]).toBe(0);
    expect(globals[testCounter]).toBe(0);
  });

  test('check rejects overrides and provider pin failure remains ingress exit 2', async () => {
    const f = await files();
    const c = capture();
    expect(await run(['check', '--json', '--overrides', f.valuesPath, f.sourcePath])).toBe(2);
    expect(c.report().diagnostics[0].code).toBe('CLI1001');
    expect(
      await run([
        'test',
        '--json',
        '--overrides',
        f.valuesPath,
        '--prototype-identity',
        'missing',
        f.sourcePath,
        f.testPath,
      ]),
    ).toBe(2);
    expect(c.report().diagnostics[0].code).toBe('CLI1003');
    expect(globals[sourceCounter]).toBe(0);
    expect(globals[testCounter]).toBe(0);
  });

  test.each(['--project', '--prototypes', '--prototype-identity'])(
    'does not turn a missing common value into valid file roles: %s',
    async (option) => {
      const c = capture();
      expect(
        await run(['test', '--json', option, '--overrides', 'missing-values.json', 'a', 'b', 'c']),
      ).toBe(2);
      expect(c.report().diagnostics[0]).toMatchObject({
        code: 'CLI1001',
        message: `${option} requires a value.`,
      });
      expect(globals[sourceCounter]).toBe(0);
      expect(globals[testCounter]).toBe(0);
    },
  );

  test('preserves injected-provider conflicts and matching host authority checks', async () => {
    const { database, environment } = await parameterHost();
    const f = await files();
    const c = capture();
    const databasePath = join(f.directory, 'db.json');
    await writeFile(databasePath, JSON.stringify(database));
    expect(
      await run(
        [
          'test',
          '--json',
          '--overrides',
          f.valuesPath,
          '--prototypes',
          databasePath,
          f.sourcePath,
          f.testPath,
        ],
        environment,
      ),
    ).toBe(2);
    expect(c.report().diagnostics[0].code).toBe('CLI1001');
    const other = await loadPrototypeDatabase(syntheticPrototypeDatabase());
    expect(
      await run(['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath], {
        prototypes: other.prototypes,
        trustedEntityReplayContext: environment.trustedEntityReplayContext,
      }),
    ).toBe(2);
    expect(c.report().diagnostics[0].code).toBe('ER1001');
    expect(globals[sourceCounter]).toBe(0);
    expect(globals[testCounter]).toBe(0);
  });
});

describe('CLI test owning compilation and setup diagnostics', () => {
  test.each([
    [[{ id: 0, value: 'five' }], 'CP1000', '$.overrides[0].value', true],
    [
      [{ id: 1, value: { type: 'virtual', name: 'signal-each' } }],
      'CP1000',
      '$.overrides[0].value.name',
      true,
    ],
    [[{ id: 99, value: 5 }], 'CP1000', '$.overrides[0].id', false],
    [
      [
        { id: 0, value: 5 },
        { id: 0, value: 6 },
      ],
      'CP1000',
      '$.overrides[1].id',
      true,
    ],
    [[{ id: 3, value: 9 }], 'CP1001', '$.bindings', true],
    [[{ id: 0, value: 1.5 }], 'CP1000', 'filters[0].value', true],
    [{ overrides: [] }, 'CP1000', '$.overrides', false],
  ] as const)(
    'keeps per-case adapter code/path/span for %j',
    async (values, code, path, hasSpan) => {
      const { environment } = await parameterHost();
      const f = await files(
        `${source}\nconst unused = Param.number('Unused', 9);\nconst warningInput = new Network(); const warningProducer = warningInput + 0;`,
        undefined,
        values,
      );
      const c = capture();
      expect(
        await run(
          ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
          environment,
        ),
      ).toBe(1);
      const report = c.report();
      expect(report.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
      );
      expect(report.tests).toMatchObject({
        passed: 0,
        failed: 1,
        results: [
          {
            name: 'registered',
            status: 'failed',
            failureKind: 'runtime',
            code,
            message: expect.stringContaining(path),
          },
        ],
      });
      const failure = report.tests.results[0];
      if (hasSpan)
        expect(failure.details.source).toMatchObject({
          fileId: expect.any(String),
          start: expect.any(Number),
          end: expect.any(Number),
        });
      else expect(failure.details).not.toHaveProperty('source');
      expect(failure).not.toHaveProperty('line');
      expect(globals[sourceCounter]).toBe(1);
      expect(globals[testCounter]).toBe(1);
    },
  );

  test('formats a located binding failure using the circuit file, not the test file', async () => {
    const { environment } = await parameterHost();
    const f = await files(source, undefined, [{ id: 0, value: 'bad' }]);
    const c = capture();
    expect(
      await run(['test', '--overrides', f.valuesPath, f.sourcePath, f.testPath], environment),
    ).toBe(1);
    const output = c.error.mock.calls.map(([text]) => String(text)).join('\n');
    expect(output).toContain('FAIL registered CP1000');
    expect(output).toContain(
      `[binding ${relative(process.cwd(), f.sourcePath).replaceAll('\\', '/')}:2:`,
    );
    expect(output).not.toContain(`${relative(process.cwd(), f.testPath).replaceAll('\\', '/')}:`);
  });

  test('unexpected binding failure stays a case setup error with no fallback or source rerun', async () => {
    const { environment } = await parameterHost();
    const bodyKey = '__comblang_cli_unexpected_binding_body_runs';
    vi.stubGlobal(bodyKey, 0);
    const f = await files(
      source,
      `${registered}test('must not use the original execution', () => { globalThis.${bodyKey} += 1; });`,
    );
    const c = capture();
    vi.spyOn(bindingApi, 'createSourceParameterBindingSession').mockImplementation(() => {
      throw new Error('binding fault');
    });
    const originalRunner = vi.spyOn(runtime, 'runExecutedDirectPlanTests');
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(1);
    expect(c.report().tests).toMatchObject({
      passed: 0,
      failed: 1,
      results: [
        {
          name: 'must not use the original execution',
          status: 'failed',
          failureKind: 'runtime',
          message: 'binding fault',
        },
      ],
    });
    expect(originalRunner).not.toHaveBeenCalled();
    expect(globals[bodyKey]).toBe(0);
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test.each([[], [{ id: 0, value: 5 }], {}].map((values) => ({ values })))(
    'without declarations only [] succeeds: %j',
    async ({ values }) => {
      const f = await files(
        `${counted}const A = Signal('virtual', 'signal-A');\nconst output = new Network();\noutput += CC(5 * A);`,
        undefined,
        values,
      );
      const c = capture();
      const succeeds = Array.isArray(values) && values.length === 0;
      expect(
        await run(['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath]),
      ).toBe(succeeds ? 0 : 1);
      if (succeeds) expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
      else {
        expect(c.report().tests).toMatchObject({
          passed: 0,
          failed: 1,
          results: [{ status: 'failed', code: 'CP1000', failureKind: 'runtime' }],
        });
      }
      expect(globals[sourceCounter]).toBe(1);
      expect(globals[testCounter]).toBe(1);
    },
  );

  test.each(['const broken = ;', `${counted}const output = new Network(); output += 5;`])(
    'parse/pipeline failure blocks binding and tests',
    async (text) => {
      const f = await files(text);
      const c = capture();
      const bind = vi.spyOn(bindingApi, 'createSourceParameterBindingSession');
      expect(
        await run(['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath]),
      ).toBe(1);
      expect(c.report()).not.toHaveProperty('tests');
      expect(bind).not.toHaveBeenCalled();
      expect(globals[testCounter]).toBe(0);
    },
  );

  test('a project diagnostic policy error prevents registration and binding', async () => {
    const base = await parameterHost();
    const environment = {
      ...base.environment,
      diagnosticPolicy: parseDiagnosticPolicy({
        rules: { 'producer.unused-output': { severity: 'error' } },
      }),
    } satisfies CliCompilationEnvironment;
    const text = `${counted}const warningInput = new Network(); const warningProducer = warningInput + 0;`;
    const f = await files(text);
    const c = capture();
    const bind = vi.spyOn(bindingApi, 'createSourceParameterBindingSession');
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(1);
    expect(c.report().diagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'error' }),
    );
    expect(c.report()).not.toHaveProperty('tests');
    expect(bind).not.toHaveBeenCalled();
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(0);
  });
});

describe('CLI test selected pair and fresh sessions', () => {
  test('binds one Signal root while CLI test cases preserve fixed qualities and reset defaults', async () => {
    const { environment } = await parameterHost();
    const fixedSource = `${counted}const material = Param.signal('Material', Signal('item', 'iron-plate', 'rare'));
const normal = material.withQuality('normal');
const legendary = normal.withQuality('legendary');
const output = new Network();
output += CC(1 * material, 2 * normal, 3 * legendary);`;
    const tests = `${registered}
test('source default', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('item', 'iron-plate', 'rare')).toBe(1);
  expectSignal(network('output'), Signal('item', 'iron-plate', 'normal')).toBe(2);
  expectSignal(network('output'), Signal('item', 'iron-plate', 'legendary')).toBe(3);
});
test('one root override keeps each use quality', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('item', 'copper-plate', 'uncommon')).toBe(1);
  expectSignal(network('output'), Signal('item', 'copper-plate', 'normal')).toBe(2);
  expectSignal(network('output'), Signal('item', 'copper-plate', 'legendary')).toBe(3);
}, { parameters: [{ id: 0, value: Signal('item', 'copper-plate', 'uncommon') }] });
test('empty case snapshot resets source defaults', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('item', 'iron-plate', 'rare')).toBe(1);
  expectSignal(network('output'), Signal('item', 'iron-plate', 'normal')).toBe(2);
  expectSignal(network('output'), Signal('item', 'iron-plate', 'legendary')).toBe(3);
}, { parameters: [] });`;
    const f = await files(fixedSource, tests, []);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 3, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test('routes run defaults and independent case snapshots without source or registration reruns', async () => {
    const { environment } = await parameterHost();
    const tests = `const C = Signal('virtual', 'signal-A');
test('failed driven session', ({ network, drive, tick, expectSignal }) => {
  drive(network('input'), [[C, 100]]); tick(3);
  expectSignal(network('output'), C).toBe(-999);
});
${assertions(8, { type: 'virtual', name: 'signal-C', quality: 'rare' }, 8, 8, 0)}
test('case replaces the full run snapshot', ({ network, tick, expectSignal }) => {
  const rare = Signal('virtual', 'signal-B', 'rare');
  expectSignal(network('input'), rare).toBe(0);
  expectSignal(network('output'), rare).toBe(0);
  tick(); expectSignal(network('input'), rare).toBe(6);
  expectSignal(network('output'), rare).toBe(6);
  expectSignal(network('output'), Signal('virtual', 'signal-C', 'rare')).toBe(0);
}, { parameters: [
  { id: 0, value: 6 },
  { id: 1, value: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
  { id: 2, value: 1 }
] });
test('empty case snapshot restores source originals', ({ network, tick, expectSignal }) => {
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(0);
  tick(); expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(5);
}, { parameters: [] });`;
    const f = await files(source, tests);
    const c = capture();
    const original = bindingApi.createSourceParameterBindingSession;
    const bind = vi.fn();
    const owner = vi
      .spyOn(bindingApi, 'createSourceParameterBindingSession')
      .mockImplementation((compilation) => {
        const session = original(compilation);
        bind.mockImplementation((raw) => session.bind(raw));
        return { parameters: session.parameters, bind };
      });
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(1);
    expect(owner).toHaveBeenCalledTimes(1);
    expect(bind).toHaveBeenCalledTimes(4);
    expect(bind).toHaveBeenNthCalledWith(1, chosen);
    expect(bind).toHaveBeenNthCalledWith(2, chosen);
    expect(bind).toHaveBeenNthCalledWith(3, [
      { id: 0, value: 6 },
      { id: 1, value: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
      { id: 2, value: 1 },
    ]);
    expect(bind).toHaveBeenNthCalledWith(4, []);
    expect(c.report().tests.results[2].message).toBeUndefined();
    expect(c.report().tests).toMatchObject({
      passed: 3,
      failed: 1,
      results: [
        { name: 'failed driven session', status: 'failed', line: 4 },
        {
          name: 'fresh concrete values',
          status: 'passed',
          trace: { endTick: 2 },
          debug: { format: 'comblang-debug' },
        },
        { name: 'case replaces the full run snapshot', status: 'passed' },
        { name: 'empty case snapshot restores source originals', status: 'passed' },
      ],
    });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    expect(await run(['blueprint', 'export', '--json', f.sourcePath], environment)).toBe(0);
    expect(
      c.report().document.blueprint.entities[0].control_behavior.sections.sections[0].filters[0],
    ).toMatchObject({
      name: 'signal-A',
      count: 5,
    });
    expect(globals[sourceCounter]).toBe(2);
  });

  test('isolates invalid case bindings between passing run-default cases', async () => {
    const { environment } = await parameterHost();
    const badBodyKey = '__comblang_cli_invalid_case_body_runs';
    vi.stubGlobal(badBodyKey, 0);
    const testSource = `${assertions(8, { type: 'virtual', name: 'signal-C', quality: 'rare' }, 8, 8, 0)}
test('duplicate IDs', () => { globalThis.${badBodyKey} += 1; }, { parameters: [{ id: 0, value: 3 }, { id: 0, value: 4 }] });
test('unknown ID', () => { globalThis.${badBodyKey} += 1; }, { parameters: [{ id: 99, value: 3 }] });
test('invalid number', () => { globalThis.${badBodyKey} += 1; }, { parameters: [{ id: 0, value: 1.5 }] });
test('invalid Signal', () => { globalThis.${badBodyKey} += 1; }, { parameters: [{ id: 1, value: 'signal-C' }] });
test('passing fallback after invalid cases', ({ network, tick, expectSignal }) => {
  tick(); expectSignal(network('input'), Signal('virtual', 'signal-C', 'rare')).toBe(8);
});`;
    const f = await files(source, testSource, chosen);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(1);
    const results = c.report().tests.results;
    expect(c.report().tests).toMatchObject({ passed: 2, failed: 4 });
    expect(
      results.map(({ status, code }: { status: string; code?: string }) => [status, code]),
    ).toEqual([
      ['passed', undefined],
      ['failed', 'CP1000'],
      ['failed', 'CP1000'],
      ['failed', 'CP1000'],
      ['failed', 'CP1000'],
      ['passed', undefined],
    ]);
    expect(
      results.slice(1, 5).every((result: { line?: number }) => result.line === undefined),
    ).toBe(true);
    expect(globals[badBodyKey]).toBe(0);
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test('an invalid run default fails only inherited cases while [] and explicit values reset it', async () => {
    const { environment } = await parameterHost();
    const badBodyKey = '__comblang_cli_invalid_run_default_body_runs';
    vi.stubGlobal(badBodyKey, 0);
    const tests = `${registered}
test('inherits invalid run values', () => { globalThis.${badBodyKey} += 1; });
test('empty snapshot resets defaults', ({ network, tick, expectSignal }) => {
  tick(); expectSignal(network('input'), Signal('virtual', 'signal-A')).toBe(5);
}, { parameters: [] });
test('explicit snapshot replaces invalid run values', ({ network, tick, expectSignal }) => {
  tick(); expectSignal(network('input'), Signal('virtual', 'signal-A')).toBe(9);
}, { parameters: [{ id: 0, value: 9 }] });`;
    const f = await files(source, tests, [{ id: 0, value: 1.5 }]);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(1);
    expect(c.report().tests).toMatchObject({
      passed: 2,
      failed: 1,
      results: [
        { name: 'inherits invalid run values', status: 'failed', code: 'CP1000' },
        { name: 'empty snapshot resets defaults', status: 'passed' },
        { name: 'explicit snapshot replaces invalid run values', status: 'passed' },
      ],
    });
    expect(globals[badBodyKey]).toBe(0);
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test('same-label numeric IDs stay independent when case order is reversed', async () => {
    const { environment } = await parameterHost();
    const numericSource = `${counted}const first = Param.number('Amount', 5);
const second = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: first },
  { signal: Signal('virtual', 'signal-B'), value: second }
] }] });`;
    const firstCase = `test('first declaration', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(11);
  expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(5);
}, { parameters: [{ id: 0, value: 11 }] });`;
    const secondCase = `test('second declaration', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(5);
  expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(13);
}, { parameters: [{ id: 1, value: 13 }] });`;
    for (const cases of [
      [firstCase, secondCase],
      [secondCase, firstCase],
    ]) {
      const f = await files(numericSource, `${registered}\n${cases.join('\n')}`);
      const c = capture();
      expect(await run(['test', '--json', f.sourcePath, f.testPath], environment)).toBe(0);
      expect(c.report().tests).toMatchObject({ passed: 2, failed: 0 });
      expect(globals[sourceCounter]).toBe(1);
      expect(globals[testCounter]).toBe(1);
    }
  });

  test('uses run and per-case overrides for parameterized quantifier output counts', async () => {
    const { environment } = await parameterHost();
    const sourceKey = '__comblang_cli_quantifier_output_source_runs';
    const testsKey = '__comblang_cli_quantifier_output_test_runs';
    vi.stubGlobal(sourceKey, 0);
    vi.stubGlobal(testsKey, 0);
    const expressionSource = `globalThis.${sourceKey} = Number(globalThis.${sourceKey} ?? 0) + 1;
const amount = Param.number('Count', 2);
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [amount * ANYTHING, 3 * EVERYTHING, ANY * amount], elseOutputs: [ALL * amount] });`;
    const testSource = `globalThis.${testsKey} = Number(globalThis.${testsKey} ?? 0) + 1;
function assertCounts(execution, expected) {
  const entity = execution.circuit.ir.entities.find(({ configuration }) => configuration?.mode === 'decider');
  const config = entity?.configuration;
  if (JSON.stringify(config?.outputs?.map(({ value }) => value)) !== JSON.stringify([expected, 3, expected]) ||
      JSON.stringify(config?.elseOutputs?.map(({ value }) => value)) !== JSON.stringify([expected])) {
    throw new Error('The case used incorrect wildcard output counts.');
  }
}
test('inherits run count', ({ execution }) => assertCounts(execution, 7));
test('uses explicit case count', ({ execution }) => assertCounts(execution, 9), { parameters: [{ id: 0, value: 9 }] });
test('empty case snapshot resets count', ({ execution }) => assertCounts(execution, 2), { parameters: [] });`;
    const f = await files(expressionSource, testSource, [{ id: 0, value: 7 }]);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 3, failed: 0 });
    expect(globals[sourceKey]).toBe(1);
    expect(globals[testsKey]).toBe(1);
  });

  test('replays a bound Entity-bearing source through the matching host authority', async () => {
    const { environment } = await parameterHost();
    const entitySource = `${source}\nconst structural = Entity('structural');\nvoid structural;`;
    const tests = `${registered}test('bound pair keeps its trusted Entity context', ({ execution }) => {
  const entity = execution.circuit.ir.entities.find(({ configuration }) => configuration?.mode === 'constant');
  if (entity?.configuration?.value?.sections?.[0]?.filters?.[0]?.value !== 13) {
    throw new Error('The bound Entity-bearing execution did not use the selected value.');
  }
});`;
    const f = await files(entitySource, tests, [{ id: 0, value: 13 }]);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
    expect(c.report().entityReplayIdentity).toBeTypeOf('string');
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test.each([
    [[], 5, { type: 'virtual', name: 'signal-A' }, 5, 10, 10],
    [[{ id: 0, value: 8 }], 8, { type: 'virtual', name: 'signal-A' }, 8, 16, 16],
    [
      [
        { id: 0, value: 8 },
        { id: 1, value: { type: 'virtual', name: 'signal-A', quality: 'normal' } },
      ],
      8,
      { type: 'virtual', name: 'signal-A', quality: 'normal' },
      8,
      16,
      16,
    ],
    [
      [
        { id: 0, value: 8 },
        { id: 1, value: { type: 'virtual', name: 'signal-A', quality: 'rare' } },
      ],
      8,
      { type: 'virtual', name: 'signal-A', quality: 'rare' },
      8,
      8,
      0,
    ],
    [chosen, 8, { type: 'virtual', name: 'signal-C', quality: 'rare' }, 8, 8, 0],
  ] as const)(
    'agrees with API binding and concrete export with independent expectations: %j',
    async (values, amount, channel, inputCount, outputCount, normalOutputCount) => {
      const { environment } = await parameterHost();
      const f = await files(
        source,
        assertions(amount, channel, inputCount, outputCount, normalOutputCount),
        values,
      );
      const c = capture();
      const compilation = sourceApi.compileSourceProgram(
        { path: f.sourcePath, text: source },
        environment,
      );
      expect(
        compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
      ).toEqual([]);
      const pair = bindingApi.createSourceParameterBindingSession(compilation).bind(values);
      expect(
        pair.resolvedCircuit.ir.entities.find(
          ({ profile }) => profile.prototypeKey === 'entity:constant-combinator',
        )?.configuration,
      ).toMatchObject({
        mode: 'constant',
        value: {
          sections: [
            {
              multiplier: 1,
              filters: [{ signal: channel, value: amount }],
            },
          ],
        },
      });
      const apiTests = runtime.runResolvedDirectPlanTests(
        pair.plan,
        pair.resolvedCircuit,
        assertions(amount, channel, inputCount, outputCount, normalOutputCount),
      );
      expect(apiTests.results.map(({ message }) => message)).toEqual([undefined]);
      expect(apiTests).toMatchObject({ passed: 1, failed: 0 });
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', f.valuesPath, f.sourcePath],
          environment,
        ),
      ).toBe(0);
      expect(c.report().document).toEqual(
        generateBlueprintJson(pair.resolvedCircuit.ir, {
          label: 'CombLang generated circuit',
          maxDeciderConditionRows: 1024,
        }),
      );
      expect(
        c
          .report()
          .document.blueprint.entities.find(
            (entity: { name: string }) => entity.name === 'constant-combinator',
          ),
      ).toMatchObject({
        control_behavior: {
          sections: {
            sections: [
              {
                filters: [
                  {
                    name: channel.name,
                    quality: 'quality' in channel ? channel.quality : 'normal',
                    count: amount,
                  },
                ],
              },
            ],
          },
        },
      });
      expect(
        await run(
          ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
          environment,
        ),
      ).toBe(0);
      expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
      expect(globals[sourceCounter]).toBe(3); // API compilation + export invocation + test invocation, never bind/replay.
    },
  );

  test('keeps no-overrides JSON/plain results and original execution path', async () => {
    const { environment } = await parameterHost();
    const f = await files(source, assertions(5, { type: 'virtual', name: 'signal-A' }, 5, 10));
    const c = capture();
    const sourceRunner = vi.spyOn(runtime, 'runSourceCompilationTests');
    expect(await run(['test', '--json', f.sourcePath, f.testPath], environment)).toBe(0);
    const report = c.report();
    expect(report.tests).toMatchObject({ passed: 1, failed: 0 });
    expect(report.prototypeEnvironment.identity).toBe(environment.prototypes.identity);
    expect(report.entityReplayIdentity).toEqual(expect.any(String));
    expect(report).not.toHaveProperty('ok');
    expect(await run(['test', f.sourcePath, f.testPath], environment)).toBe(0);
    expect(c.log).toHaveBeenCalledWith('PASS fresh concrete values');
    expect(c.log).toHaveBeenCalledWith('1 passed, 0 failed.');
    expect(sourceRunner).toHaveBeenCalledTimes(2);
    expect(
      sourceRunner.mock.calls.every(([, , options]) => options?.parameters === undefined),
    ).toBe(true);
    expect(globals[sourceCounter]).toBe(2);
  });

  test('tests primary Constant and Arithmetic expressions at defaults and from one override snapshot', async () => {
    const { environment } = await parameterHost();
    const expressionSource = `${counted}const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const factor = Param.number('Factor', 2);
const input = new Network();
const output = new Network();
input += Constant({ sections: [{ filters: [{ signal: A, value: (amount + 1) * factor }] }] });
output += Arithmetic({ left: input[A], operation: 'multiply', right: amount - 1, output: A });`;
    const testSource = (inputCount: number, outputCount: number) => `${registered}
const A = Signal('virtual', 'signal-A');
test('primary fresh session one', ({ network, tick, expectSignal }) => {
  expectSignal(network('input'), A).toBe(0);
  expectSignal(network('output'), A).toBe(0);
  tick();
  expectSignal(network('input'), A).toBe(${inputCount});
  expectSignal(network('output'), A).toBe(0);
  tick();
  expectSignal(network('output'), A).toBe(${outputCount});
});
test('primary fresh session two', ({ network, tick, expectSignal }) => {
  expectSignal(network('input'), A).toBe(0);
  expectSignal(network('output'), A).toBe(0);
  tick();
  expectSignal(network('input'), A).toBe(${inputCount});
  expectSignal(network('output'), A).toBe(0);
  tick();
  expectSignal(network('output'), A).toBe(${outputCount});
});`;

    const defaults = await files(expressionSource, testSource(12, 48), []);
    const defaultCapture = capture();
    expect(await run(['test', '--json', defaults.sourcePath, defaults.testPath], environment)).toBe(
      0,
    );
    expect(defaultCapture.report().tests).toMatchObject({ passed: 2, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    const overrides = [
      { id: 0, value: 9 },
      { id: 1, value: 3 },
    ];
    const boundFiles = await files(expressionSource, testSource(30, 240), overrides);
    const boundCapture = capture();
    expect(
      await run(
        [
          'test',
          '--json',
          '--overrides',
          boundFiles.valuesPath,
          boundFiles.sourcePath,
          boundFiles.testPath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(boundCapture.report().tests).toMatchObject({ passed: 2, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    expect(
      await run(
        [
          'blueprint',
          'export',
          '--json',
          '--overrides',
          boundFiles.valuesPath,
          boundFiles.sourcePath,
        ],
        environment,
      ),
    ).toBe(0);
    const document = boundCapture.report().document;
    const constant = document.blueprint.entities.find(
      (entity: { name: string }) => entity.name === 'constant-combinator',
    );
    const arithmetic = document.blueprint.entities.find(
      (entity: { name: string }) => entity.name === 'arithmetic-combinator',
    );
    expect(constant.control_behavior.sections.sections[0].filters[0].count).toBe(30);
    expect(arithmetic.control_behavior.arithmetic_conditions.second_constant).toBe(8);
    expect(globals[sourceCounter]).toBe(2);
    expect(globals[testCounter]).toBe(1);
  });

  test('tests exact derived Decider thresholds at defaults and one override snapshot', async () => {
    const { environment } = await parameterHost();
    const expressionSource = `${counted}const A = Signal('virtual', 'signal-A', 'rare');
const amount = Param.number('Amount', 5);
const threshold = amount * 2 - 1;
const input = new Network();
const output = new Network();
input += CC(7 * A);
output += Decider({ condition: input[A] > threshold, outputs: [input[A]] });`;
    const testSource = (expected: number) => `${registered}
const A = Signal('virtual', 'signal-A', 'rare');
test('a driven session is discarded', ({ network, drive, tick, expectSignal }) => {
  expectSignal(network('input'), A).toBe(0);
  drive(network('input'), [[A, 100]]);
  tick(3);
});
test('fresh T0 uses the selected threshold', ({ network, tick, expectSignal }) => {
  expectSignal(network('input'), A).toBe(0);
  expectSignal(network('output'), A).toBe(0);
  tick(2);
  expectSignal(network('input'), A).toBe(7);
  expectSignal(network('output'), A).toBe(${expected});
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(0);
});`;

    const defaults = await files(expressionSource, testSource(0), []);
    const defaultCapture = capture();
    expect(await run(['test', '--json', defaults.sourcePath, defaults.testPath], environment)).toBe(
      0,
    );
    expect(defaultCapture.report().tests).toMatchObject({ passed: 2, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    const overrides = await files(expressionSource, testSource(7), [{ id: 0, value: 3 }]);
    const overrideCapture = capture();
    expect(
      await run(
        [
          'test',
          '--json',
          '--overrides',
          overrides.valuesPath,
          overrides.sourcePath,
          overrides.testPath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(overrideCapture.report().tests).toMatchObject({ passed: 2, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    const invalid = await files(expressionSource, `${registered}test('must not run', () => {});`, [
      { id: 0, value: 0.25 },
    ]);
    const invalidCapture = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', invalid.valuesPath, invalid.sourcePath, invalid.testPath],
        environment,
      ),
    ).toBe(1);
    const failure = invalidCapture.report();
    const bindingFailure = failure.tests.results[0];
    expect(bindingFailure).toMatchObject({
      code: 'CP1000',
      status: 'failed',
      failureKind: 'runtime',
      message: expect.stringContaining('Decider constant values must be safe integers'),
      details: {
        source: { fileId: expect.any(String), start: expect.any(Number), end: expect.any(Number) },
      },
    });
    const span = bindingFailure.details.source;
    expect(span.fileId).toContain(invalid.sourcePath.replaceAll('\\', '/'));
    expect(expressionSource.slice(span.start, span.end)).toContain("Param.number('Amount', 5)");
    expect(bindingFailure).not.toHaveProperty('line');
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test('runs recipe amount Decider thresholds and both branches against each concrete CLI binding', async () => {
    const { environment } = await parameterHost();
    const source = `${counted}const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const scale = Param.number('Scale', 2);
const direct = recipe.ingredient(0).amount;
const limit = direct * scale + 3;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
input += CC(10 * A);
output += when(input[A] > limit).then(direct * A).else(limit * B);`;
    const testSource = (expectedA: number, expectedB: number) => `${registered}
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
test('each bound source keeps one physical Decider', ({ network, tick, expectSignal }) => {
  tick(2);
  expectSignal(network('input'), A).toBe(10);
  expectSignal(network('output'), A).toBe(${expectedA});
  expectSignal(network('output'), B).toBe(${expectedB});
});`;

    const defaults = await files(source, testSource(3, 0), []);
    const defaultCapture = capture();
    expect(await run(['test', '--json', defaults.sourcePath, defaults.testPath], environment)).toBe(
      0,
    );
    expect(defaultCapture.report().tests).toMatchObject({ passed: 1, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    const overrides = await files(source, testSource(0, 15), [{ id: 1, value: 4 }]);
    const overrideCapture = capture();
    expect(
      await run(
        [
          'test',
          '--json',
          '--overrides',
          overrides.valuesPath,
          overrides.sourcePath,
          overrides.testPath,
        ],
        environment,
      ),
    ).toBe(0);
    expect(overrideCapture.report().tests).toMatchObject({ passed: 1, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);
  });

  test('preserves Signal quality beside a derived Constant count through CLI tests and JSON', async () => {
    const { environment } = await parameterHost();
    const expressionSource = `${counted}const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount + 1 }] }] });`;
    const testSource = `${registered}
const rare = Signal('virtual', 'signal-B', 'rare');
test('rare Signal and derived count', ({ network, tick, expectSignal }) => {
  expectSignal(network('output'), rare).toBe(0);
  tick();
  expectSignal(network('output'), rare).toBe(10);
  expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(0);
  expectSignal(network('output'), Signal('virtual', 'signal-B', 'normal')).toBe(0);
});
test('same choice starts in a fresh session', ({ network, tick, expectSignal }) => {
  expectSignal(network('output'), rare).toBe(0);
  tick();
  expectSignal(network('output'), rare).toBe(10);
});`;
    const overrides = [
      { id: 0, value: { type: 'virtual', name: 'signal-B', quality: 'rare' } },
      { id: 1, value: 9 },
    ];
    const f = await files(expressionSource, testSource, overrides);
    const c = capture();
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 2, failed: 0 });
    expect(globals[sourceCounter]).toBe(1);
    expect(globals[testCounter]).toBe(1);

    expect(
      await run(
        ['blueprint', 'export', '--json', '--overrides', f.valuesPath, f.sourcePath],
        environment,
      ),
    ).toBe(0);
    const filter =
      c.report().document.blueprint.entities[0].control_behavior.sections.sections[0].filters[0];
    expect(filter).toMatchObject({ name: 'signal-B', quality: 'rare', count: 10 });
    expect(globals[sourceCounter]).toBe(2);
    expect(globals[testCounter]).toBe(1);
  });

  test('accepts fractional multiplier structurally and exposes existing Unknown simulation semantics', async () => {
    const { environment } = await parameterHost();
    const fractionalSource = source
      .replace("Param.number('Scale', 1)", "Param.number('Scale', 2)")
      .replace('multiplier: scale,', 'multiplier: scale * 0.5,');
    const values = [{ id: 2, value: 3 }];
    const tests = `${registered}test('fractional configuration', ({ execution, network, session, tick }) => {
  const entity = execution.circuit.ir.entities.find(e => e.prototypeName === 'constant-combinator');
  const section = entity.configuration.value.sections[0];
  if (section.multiplier !== 1.5 || section.filters[0].value !== 5) throw new Error('fraction clamped or count changed');
  tick();
  const value = session.readValue(network('input'));
  if (value.kind !== 'unknown' || !value.origins.some(o => o.description.includes('non-unit-multiplier'))) {
    throw new Error('unmodeled multiplier silently simulated');
  }
});`;
    const f = await files(fractionalSource, tests, values);
    const c = capture();
    const compilation = sourceApi.compileSourceProgram(
      { path: f.sourcePath, text: fractionalSource },
      environment,
    );
    const pair = bindingApi.createSourceParameterBindingSession(compilation).bind(values);
    expect(
      runtime.runResolvedDirectPlanTests(pair.plan, pair.resolvedCircuit, tests),
    ).toMatchObject({ passed: 1, failed: 0 });
    expect(
      await run(
        ['blueprint', 'export', '--json', '--overrides', f.valuesPath, f.sourcePath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().document).toEqual(
      generateBlueprintJson(pair.resolvedCircuit.ir, {
        label: 'CombLang generated circuit',
        maxDeciderConditionRows: 1024,
      }),
    );
    expect(
      c
        .report()
        .document.blueprint.entities.find(
          (e: { name: string }) => e.name === 'constant-combinator',
        ),
    ).toMatchObject({
      control_behavior: { sections: { sections: [{ multiplier: 1.5, filters: [{ count: 5 }] }] } },
    });
    expect(
      await run(
        ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
        environment,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
    expect(globals[sourceCounter]).toBe(3);
  });

  test.each(['test(', `test('before throw', () => {});\nthrow new Error('registration failed');`])(
    'registration failures retain existing test report',
    async (tests) => {
      const { environment } = await parameterHost();
      const f = await files(source, tests);
      const c = capture();
      expect(
        await run(
          ['test', '--json', '--overrides', f.valuesPath, f.sourcePath, f.testPath],
          environment,
        ),
      ).toBe(1);
      expect(c.report().tests).toMatchObject({
        passed: 0,
        failed: 1,
        results: [{ status: 'failed', failureKind: 'runtime' }],
      });
      expect(globals[sourceCounter]).toBe(1);
    },
  );
});

describe('CLI test project paths, pins and policy', () => {
  test('uses configured paths but explicit source/test/override paths remain cwd-relative', async () => {
    const { database, environment } = await parameterHost();
    const c = capture();
    const f = await files(
      `${source}\nconst structural = Entity('structural');`,
      assertions(8, { type: 'virtual', name: 'signal-C', quality: 'rare' }, 8, 8, 0),
    );
    const projectDirectory = join(f.directory, 'project');
    await mkdir(projectDirectory);
    await writeFile(join(projectDirectory, 'db.json'), JSON.stringify(database));
    await writeFile(join(projectDirectory, 'configured.ts'), source);
    await writeFile(
      join(projectDirectory, 'configured.js'),
      assertions(8, { type: 'virtual', name: 'signal-C', quality: 'rare' }, 8, 8, 0),
    );
    const projectPath = join(projectDirectory, 'comblang.json');
    const profile = {
      schemaVersion: 1,
      source: 'configured.ts',
      tests: 'configured.js',
      prototypes: { path: 'db.json', identity: environment.prototypes.identity },
      diagnostics: { rules: { 'producer.unused-output': { enabled: false } } },
    };
    await writeFile(projectPath, JSON.stringify(profile));
    const hostOnly = { trustedEntityReplayContext: environment.trustedEntityReplayContext };
    const relativeValues = relative(process.cwd(), f.valuesPath);
    expect(
      await run(
        ['test', '--json', '--project', projectPath, '--overrides', relativeValues],
        hostOnly,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
    expect(c.report().diagnostics).toEqual([]);
    expect(c.report().prototypeEnvironment.identity).toBe(environment.prototypes.identity);
    await writeFile(
      projectPath,
      JSON.stringify({ ...profile, source: 'missing.ts', tests: 'missing.js' }),
    );
    expect(
      await run(
        [
          'test',
          '--json',
          '--project',
          projectPath,
          '--overrides',
          relativeValues,
          relative(process.cwd(), f.sourcePath),
          relative(process.cwd(), f.testPath),
          '--prototype-identity',
          environment.prototypes.identity,
        ],
        hostOnly,
      ),
    ).toBe(0);
    expect(c.report().tests).toMatchObject({ passed: 1, failed: 0 });
    const compileRuns = globals[sourceCounter];
    expect(
      await run(
        [
          'test',
          '--json',
          '--project',
          projectPath,
          '--overrides',
          relativeValues,
          '--prototype-identity',
          'conflict',
        ],
        hostOnly,
      ),
    ).toBe(2);
    expect(c.report().diagnostics[0].code).toBe('CLI1003');
    expect(c.report()).not.toHaveProperty('tests');
    expect(globals[sourceCounter]).toBe(compileRuns);
  });
});
