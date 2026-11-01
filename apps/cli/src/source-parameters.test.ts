import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createTrustedEntityReplayContext,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';

import { run, type CliCompilationEnvironment } from './main.js';
import {
  parseSourceParameterListOptions,
  readSourceParameterOverrides,
} from './source-parameters.js';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function temporaryFile(name: string, contents?: string | Uint8Array): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'comblang-source-parameters-'));
  directories.push(directory);
  const path = join(directory, name);
  if (contents !== undefined) await writeFile(path, contents);
  return path;
}

async function sourceFile(contents: string): Promise<string> {
  return temporaryFile('main.factorio.ts', contents);
}

async function parameterHost() {
  const families = ['constant-combinator', 'arithmetic-combinator', 'decider-combinator'] as const;
  const database = syntheticPrototypeDatabase() as {
    entities: Array<Record<string, unknown>>;
    virtualSignals: Array<Record<string, unknown>>;
  };
  database.virtualSignals.push({ key: 'virtual:signal-B', name: 'signal-B' });
  database.entities.push(
    ...families.map((family) => ({
      key: `entity:${family}`,
      name: family,
      type: family,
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
      profileId: `profile:cli-parameter-list-${index}` as EntityProfile['ref']['profileId'],
    },
    prototypeType: family,
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: identity,
    source: 'synthetic',
    evidenceIdentity: 'cli-parameter-list-test-evidence',
    policyIdentity: 'cli-parameter-list-test-policy',
    profiles,
  });
  return {
    environment: { prototypes, trustedEntityReplayContext } satisfies CliCompilationEnvironment,
  };
}

describe('source parameter listing CLI options', () => {
  test('parses direct and project source selections with existing environment options', () => {
    expect(
      parseSourceParameterListOptions([
        'list',
        '--json',
        '--prototypes',
        'data.json',
        '--prototype-identity',
        'fixture-id',
        '--',
        'source.ts',
      ]),
    ).toMatchObject({
      files: ['source.ts'],
      json: true,
      prototypePath: 'data.json',
      prototypeIdentity: 'fixture-id',
    });
    expect(parseSourceParameterListOptions(['list', '--', '--source.ts']).files).toEqual([
      '--source.ts',
    ]);
    expect(parseSourceParameterListOptions(['list', 'source.ts'])).toMatchObject({
      files: ['source.ts'],
    });
    expect(parseSourceParameterListOptions(['list', '--project', 'app.json'])).toMatchObject({
      files: [],
      projectPath: 'app.json',
    });
    expect(
      parseSourceParameterListOptions(['list', '--project', 'app.json', 'alternate.ts']),
    ).toMatchObject({ files: ['alternate.ts'], projectPath: 'app.json' });
  });

  test.each([
    [[]],
    [['show']],
    [['list']],
    [['list', 'one.ts', 'two.ts']],
    [['list', '--project', 'app.json', 'one.ts', 'two.ts']],
    [['list', '--project']],
    [['list', '--project', '']],
    [['list', '--unknown']],
    [['list', '--project', 'app.json', '--prototypes', 'data.json']],
    [['list', '--', 'one.ts', 'two.ts']],
  ])('rejects malformed listing arguments before source execution: %j', (args) => {
    expect(() => parseSourceParameterListOptions(args)).toThrowError(
      expect.objectContaining({ code: 'CLI1001' }),
    );
  });

  test('rejects unknown actions and extra sources through run before executing source', async () => {
    const key = '__comblang_cli_parameter_parse_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const output = new Network();`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      for (const args of [
        ['parameters', 'show', '--json', path],
        ['parameters', 'list', '--json', path, 'extra.ts'],
      ]) {
        log.mockClear();
        expect(await run(args)).toBe(2);
        expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
          ok: false,
          error: { code: 'CLI1001' },
        });
        expect(globals[key]).toBe(0);
      }
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('reads an ordinary JSON override array without reshaping adapter values', async () => {
    const path = await temporaryFile(
      'values.json',
      JSON.stringify([
        { id: 0, value: 17 },
        { id: 1, value: { type: 'item', name: 'iron-plate', quality: 'rare' } },
      ]),
    );
    await expect(readSourceParameterOverrides(path)).resolves.toEqual([
      { id: 0, value: 17 },
      { id: 1, value: { type: 'item', name: 'iron-plate', quality: 'rare' } },
    ]);
    const empty = await temporaryFile('empty.json', '[]');
    await expect(readSourceParameterOverrides(empty)).resolves.toEqual([]);
  });

  test.each(['{', '1e400', 'NaN'])(
    'rejects invalid JSON representation %s with its absolute path',
    async (text) => {
      const path = await temporaryFile('invalid.json', text);
      await expect(readSourceParameterOverrides(path)).rejects.toMatchObject({
        code: 'CLI1001',
        message: expect.stringContaining(resolve(path)),
      });
    },
  );

  test('preserves missing, invalid UTF-8, and byte-limit file errors', async () => {
    const missing = await temporaryFile('missing.json');
    await expect(readSourceParameterOverrides(missing)).rejects.toMatchObject({
      code: 'CLIBP1002',
      path: resolve(missing),
    });

    const invalidUtf8 = await temporaryFile('invalid-utf8.json', Uint8Array.of(0xc3, 0x28));
    await expect(readSourceParameterOverrides(invalidUtf8)).rejects.toMatchObject({
      code: 'CLIBP1005',
      path: resolve(invalidUtf8),
    });

    const oversized = await temporaryFile('oversized.json');
    const file = await open(oversized, 'w');
    try {
      await file.truncate(1_048_577);
    } finally {
      await file.close();
    }
    await expect(readSourceParameterOverrides(oversized)).rejects.toMatchObject({
      code: 'CLIBP1002',
      path: resolve(oversized),
    });
  });

  test('lists detached descriptors from one owning compilation and preserves metadata and quality', async () => {
    const key = '__comblang_cli_parameter_list_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const amount = Param.number('Same label', 5, { variable: 'x', formula: 'x * 2', dependent: true });
const channel = Param.signal('Same label', Signal('virtual', 'signal-A', 'rare'));
const duplicate = Param.number('Same label', 5);
const output = new Network();
output += CC(5 * Signal('virtual', 'signal-output'));`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await run(['parameters', 'list', '--json', path])).toBe(0);
      const report = JSON.parse(String(log.mock.calls[0]?.[0]));
      expect(report).toMatchObject({
        ok: true,
        parameters: [
          {
            id: 0,
            kind: 'number',
            label: 'Same label',
            defaultValue: 5,
            metadata: { variable: 'x', formula: 'x * 2', dependent: true },
          },
          {
            id: 1,
            kind: 'signal',
            label: 'Same label',
            defaultValue: { type: 'virtual', name: 'signal-A', quality: 'rare' },
          },
          { id: 2, kind: 'number', label: 'Same label', defaultValue: 5 },
        ],
      });
      expect(report).not.toHaveProperty('parameters.0.parameter');
      expect(Object.getOwnPropertySymbols(report.parameters[0])).toEqual([]);
      expect(() => structuredClone(report.parameters)).not.toThrow();
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(await run(['parameters', 'list', path])).toBe(0);
      expect(String(log.mock.calls[0]?.[0]).split('\n')).toEqual([
        '0\tnumber\t"Same label"\t5',
        '1\tsignal\t"Same label"\t{"type":"virtual","name":"signal-A","quality":"rare"}',
        '2\tnumber\t"Same label"\t5',
      ]);
      expect(globals[key]).toBe(2);
      expect(error.mock.calls.every(([message]) => String(message).includes('warning'))).toBe(true);
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('lists number descriptors without exposing local expression roots or views', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_local_expression_list_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const amount = Param.number('Amount', 5);
const factor = Param.number('Factor', 2);
const count = (amount + 1) * factor;
const right = amount - 1;
const threshold = amount * 2 - 1;
const A = Signal('virtual', 'signal-A', 'rare');
const input = new Network();
const output = new Network();
input += CC(7 * A);
output += Decider({ condition: input[A] > threshold, outputs: [input[A]] });`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(await run(['parameters', 'list', '--json', path], environment)).toBe(0);
      const report = JSON.parse(String(log.mock.calls[0]?.[0]));
      expect(report).toMatchObject({
        ok: true,
        parameters: [
          { id: 0, kind: 'number', label: 'Amount', defaultValue: 5 },
          { id: 1, kind: 'number', label: 'Factor', defaultValue: 2 },
        ],
      });
      expect(report.parameters[0]).not.toHaveProperty('expression');
      expect(report.parameters[1]).not.toHaveProperty('expression');
      expect(Object.getOwnPropertySymbols(report.parameters[0])).toEqual([]);
      expect(JSON.stringify(report.parameters)).not.toMatch(/numericExpression|binary|session/i);
      expect(globals[key]).toBe(1);
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('lists, exports, overrides and resets an automatically defaulted number', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_automatic_number_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: amount + 1 },
] }] });`);
    const overridesPath = await temporaryFile('automatic-overrides.json', '[{"id":0,"value":9}]');
    const resetPath = await temporaryFile('automatic-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await run(['parameters', 'list', '--json', path], environment)).toBe(0);
      expect(JSON.parse(String(log.mock.calls[0]?.[0])).parameters).toEqual([
        expect.objectContaining({ id: 0, kind: 'number', label: 'Count', defaultValue: 2 }),
      ]);
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(await run(['blueprint', 'export', '--parameters', '--json', path], environment)).toBe(
        0,
      );
      const parameterized = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(parameterized.parameters).toEqual([
        { type: 'number', number: '2', name: 'Count', variable: 'count' },
        { type: 'number', number: '3', formula: '(count + 1)', dependent: true },
      ]);
      expect(
        parameterized.entities[0]!.control_behavior.sections.sections[0].filters,
      ).toMatchObject([
        { name: 'signal-A', count: 2 },
        { name: 'signal-B', count: 3 },
      ]);
      expect(globals[key]).toBe(2);

      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridesPath, path],
          environment,
        ),
      ).toBe(0);
      const overridden = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(overridden.entities[0]!.control_behavior.sections.sections[0].filters).toMatchObject([
        { name: 'signal-A', count: 9 },
        { name: 'signal-B', count: 10 },
      ]);
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(3);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', resetPath, path], environment),
      ).toBe(0);
      const reset = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(reset.entities[0]!.control_behavior.sections.sections[0].filters).toMatchObject([
        { name: 'signal-A', count: 2 },
        { name: 'signal-B', count: 3 },
      ]);
      expect(globals[key]).toBe(4);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('lists, exports, overrides and resets an automatic formula-only native dependency', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_formula_only_automatic_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));`);
    const overridePath = await temporaryFile(
      'formula-only-input-override.json',
      '[{"id":0,"value":9}]',
    );
    const resetPath = await temporaryFile('formula-only-input-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await run(['parameters', 'list', '--json', path], environment)).toBe(0);
      const listed = JSON.parse(String(log.mock.calls[0]?.[0])).parameters;
      expect(listed).toHaveLength(2);
      expect(listed[0]).toMatchObject({ id: 0, kind: 'number', label: 'Input' });
      expect(typeof listed[0].defaultValue).toBe('number');
      expect(listed[0].defaultValue).toBeGreaterThan(0);
      expect(listed[0].defaultValue).not.toBe(111);
      expect(listed[1]).toMatchObject({
        id: 1,
        kind: 'number',
        label: 'Result',
        defaultValue: 111,
      });
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(await run(['blueprint', 'export', '--parameters', '--json', path], environment)).toBe(
        0,
      );
      const parameterized = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(parameterized.parameters).toEqual([
        { type: 'number', number: String(listed[0].defaultValue), name: 'Input', variable: 'x' },
        { type: 'number', number: '111', name: 'Result', formula: '2*x+3', dependent: true },
      ]);
      expect(
        parameterized.entities[0]!.control_behavior.sections.sections[0].filters,
      ).toMatchObject([{ name: 'signal-A', count: 111 }]);
      expect(globals[key]).toBe(2);

      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridePath, path],
          environment,
        ),
      ).toBe(0);
      const overridden = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(overridden.entities[0]!.control_behavior.sections.sections[0].filters).toMatchObject([
        { name: 'signal-A', count: 111 },
      ]);
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(3);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', resetPath, path], environment),
      ).toBe(0);
      const reset = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(reset.entities[0]!.control_behavior.sections.sections[0].filters).toMatchObject([
        { name: 'signal-A', count: 111 },
      ]);
      expect(globals[key]).toBe(4);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('exports and binds selected Signal parameters in copied Decider output rows', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_decider_copy_signal_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const alternate = new Network();
const output = new Network();
input += CC(5 * A);
alternate += CC(9 * B);
output += Decider({ condition: input[channel] > 0, outputs: [input[channel]], elseOutputs: [alternate[channel]] });`);
    const overridePath = await temporaryFile(
      'decider-copy-signal-override.json',
      '[{"id":0,"value":{"type":"virtual","name":"signal-B"}}]',
    );
    const resetPath = await temporaryFile('decider-copy-signal-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deciderRows = (blueprint: {
      entities: Array<{ name: string; control_behavior: { decider_conditions: unknown } }>;
    }) =>
      blueprint.entities.find(({ name }) => name === 'decider-combinator')!.control_behavior
        .decider_conditions;
    try {
      expect(await run(['blueprint', 'export', '--parameters', '--json', path], environment)).toBe(
        0,
      );
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toEqual([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(deciderRows(template)).toMatchObject({
        conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
        outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
        else_outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
      });
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridePath, path],
          environment,
        ),
      ).toBe(0);
      const overridden = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(deciderRows(overridden)).toMatchObject({
        conditions: [{ first_signal: { type: 'virtual', name: 'signal-B' }, constant: 0 }],
        outputs: [{ signal: { type: 'virtual', name: 'signal-B' }, copy_count_from_input: true }],
        else_outputs: [
          { signal: { type: 'virtual', name: 'signal-B' }, copy_count_from_input: true },
        ],
      });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(2);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', resetPath, path], environment),
      ).toBe(0);
      const reset = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(deciderRows(reset)).toMatchObject({
        conditions: [{ first_signal: { type: 'virtual', name: 'signal-A' }, constant: 0 }],
        outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, copy_count_from_input: true }],
      });
      expect(globals[key]).toBe(3);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('exports operator Arithmetic formulas and isolates invalid overrides from retry and reset', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_operator_arithmetic_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Gain', 2, { variable: 'x' });
const input = new Network();
const output = new Network();
output += input[A] * (amount + 1);`);
    const invalidPath = await temporaryFile('operator-invalid.json', '[{"id":0,"value":2.5}]');
    const overridePath = await temporaryFile('operator-override.json', '[{"id":0,"value":5}]');
    const resetPath = await temporaryFile('operator-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await run(['blueprint', 'export', '--parameters', '--json', path], environment)).toBe(
        0,
      );
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toEqual([
        { type: 'number', number: '2', name: 'Gain', variable: 'x' },
        { type: 'number', number: '3', formula: '(x + 1)', dependent: true },
      ]);
      expect(template.entities[0]!.control_behavior.arithmetic_conditions).toMatchObject({
        first_signal: { type: 'virtual', name: 'signal-A' },
        second_constant: 3,
        operation: '*',
      });
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', invalidPath, path], environment),
      ).toBe(2);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        ok: false,
        error: { code: 'CP1000', span: expect.any(Object) },
      });
      expect(globals[key]).toBe(2);

      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridePath, path],
          environment,
        ),
      ).toBe(0);
      const overridden = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(overridden.entities[0]!.control_behavior.arithmetic_conditions).toMatchObject({
        first_signal: { type: 'virtual', name: 'signal-A' },
        second_constant: 6,
        operation: '*',
      });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(3);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', resetPath, path], environment),
      ).toBe(0);
      const reset = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(reset.entities[0]!.control_behavior.arithmetic_conditions).toMatchObject({
        second_constant: 3,
      });
      expect(globals[key]).toBe(4);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('lists, exports, overrides and resets output-only quantifier Decider counts', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_decider_output_count_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const amount = Param.number('Count', 2, { variable: 'x' });
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({ condition: input[A] > 0, outputs: [amount * ANYTHING, ANY * amount], elseOutputs: [ALL * amount] });`);
    const overridesPath = await temporaryFile(
      'decider-count-overrides.json',
      '[{"id":0,"value":9}]',
    );
    const resetPath = await temporaryFile('decider-count-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await run(['parameters', 'list', '--json', path], environment)).toBe(0);
      expect(JSON.parse(String(log.mock.calls[0]?.[0])).parameters).toEqual([
        expect.objectContaining({ id: 0, kind: 'number', label: 'Count', defaultValue: 2 }),
      ]);
      expect(globals[key]).toBe(1);

      log.mockClear();
      expect(await run(['blueprint', 'export', '--parameters', '--json', path], environment)).toBe(
        0,
      );
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toEqual([
        { type: 'number', number: '2', name: 'Count', variable: 'x' },
      ]);
      expect(template.entities[0]!.control_behavior.decider_conditions).toMatchObject({
        outputs: [
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2 },
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2 },
        ],
        else_outputs: [{ signal: { type: 'virtual', name: 'signal-everything' }, constant: 2 }],
      });
      expect(globals[key]).toBe(2);

      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridesPath, path],
          environment,
        ),
      ).toBe(0);
      const overridden = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(overridden.entities[0]!.control_behavior.decider_conditions).toMatchObject({
        outputs: [
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 9 },
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 9 },
        ],
        else_outputs: [{ signal: { type: 'virtual', name: 'signal-everything' }, constant: 9 }],
      });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(3);

      log.mockClear();
      expect(
        await run(['blueprint', 'export', '--json', '--overrides', resetPath, path], environment),
      ).toBe(0);
      const reset = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(reset.entities[0]!.control_behavior.decider_conditions).toMatchObject({
        outputs: [
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2 },
          { signal: { type: 'virtual', name: 'signal-anything' }, constant: 2 },
        ],
        else_outputs: [{ signal: { type: 'virtual', name: 'signal-everything' }, constant: 2 }],
      });
      expect(globals[key]).toBe(4);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('exports and binds a Decider condition Signal through the CLI', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_decider_condition_signal_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(7 * A);
output += Decider({ condition: input[channel] > 0, outputs: [2 * A] });`);
    const overridesPath = await temporaryFile(
      'decider-condition-signal-overrides.json',
      '[{"id":0,"value":{"type":"virtual","name":"signal-B"}}]',
    );
    const resetPath = await temporaryFile('decider-condition-signal-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const nativeExit = await run(
        ['blueprint', 'export', '--parameters', '--json', path],
        environment,
      );
      if (nativeExit !== 0) throw new Error(String(log.mock.calls[0]?.[0]));
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toEqual([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
      ]);
      expect(
        template.entities.find((entity: { name: string }) => entity.name === 'decider-combinator')
          .control_behavior.decider_conditions,
      ).toMatchObject({
        conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
      });
      expect(globals[key]).toBe(1);

      const exportSignal = async (overridesFile: string) => {
        log.mockClear();
        expect(
          await run(
            ['blueprint', 'export', '--json', '--overrides', overridesFile, path],
            environment,
          ),
        ).toBe(0);
        return JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      };
      const overridden = await exportSignal(overridesPath);
      expect(
        overridden.entities.find((entity: { name: string }) => entity.name === 'decider-combinator')
          .control_behavior.decider_conditions,
      ).toMatchObject({ conditions: [{ first_signal: { name: 'signal-B' }, constant: 0 }] });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(2);

      const reset = await exportSignal(resetPath);
      expect(
        reset.entities.find((entity: { name: string }) => entity.name === 'decider-combinator')
          .control_behavior.decider_conditions,
      ).toMatchObject({ conditions: [{ first_signal: { name: 'signal-A' }, constant: 0 }] });
      expect(globals[key]).toBe(3);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('exports and binds weighted Constant and Decider Signal rows through the CLI', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_weighted_signal_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const A = Signal('virtual', 'signal-A');
const concrete = Signal('item', 'iron-plate');
const channel = Param.signal('Channel', A);
const amount = Param.number('Count', 5, { variable: 'x' });
const formula = amount * 2 + 1;
const input = new Network();
const output = new Network();
input += CC(7 * A);
output += CC(Section(2 * channel), Section(amount * channel));
output += CC(amount * concrete);
output += CC(concrete * amount);
output += CC(Section(formula * concrete));
output += when(input[A] > 0).then(3 * channel).else(amount * channel);`);
    const overridesPath = await temporaryFile(
      'weighted-signal-overrides.json',
      '[{"id":0,"value":{"type":"virtual","name":"signal-B"}},{"id":1,"value":9}]',
    );
    const resetPath = await temporaryFile('weighted-signal-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const templateExit = await run(
        ['blueprint', 'export', '--parameters', '--json', path],
        environment,
      );
      if (templateExit !== 0) {
        throw new Error(JSON.stringify({ log: log.mock.calls, error: error.mock.calls }));
      }
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toMatchObject([
        {
          type: 'id',
          id: 'parameter-0',
          name: 'Channel',
          'quality-condition': { quality: 'normal', comparator: '=' },
        },
        { type: 'number', name: 'Count', number: '5', variable: 'x' },
        { type: 'number', number: '11', formula: '((x * 2) + 1)', dependent: true },
      ]);
      expect(
        template.entities.find((entity: { name: string }) => entity.name === 'decider-combinator')
          .control_behavior.decider_conditions,
      ).toMatchObject({
        outputs: [{ signal: { name: 'parameter-0' }, constant: 3, copy_count_from_input: false }],
        else_outputs: [
          { signal: { name: 'parameter-0' }, constant: 5, copy_count_from_input: false },
        ],
      });
      const templateConstants = template.entities.filter(
        (entity: { name: string }) => entity.name === 'constant-combinator',
      );
      expect(templateConstants[2]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 5 },
      ]);
      expect(templateConstants[3]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 5 },
      ]);
      expect(templateConstants[4]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 11 },
      ]);
      expect(globals[key]).toBe(1);

      const exportBlueprint = async (overridesFile: string) => {
        log.mockClear();
        expect(
          await run(
            ['blueprint', 'export', '--json', '--overrides', overridesFile, path],
            environment,
          ),
        ).toBe(0);
        return JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      };
      const overridden = await exportBlueprint(overridesPath);
      const constant = overridden.entities.filter(
        (entity: { name: string }) => entity.name === 'constant-combinator',
      )[1]!;
      expect(constant.control_behavior.sections.sections).toMatchObject([
        { filters: [{ name: 'signal-B', count: 2 }] },
        { filters: [{ name: 'signal-B', count: 9 }] },
      ]);
      const concreteConstants = overridden.entities.filter(
        (entity: { name: string }) => entity.name === 'constant-combinator',
      );
      expect(concreteConstants[2]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 9 },
      ]);
      expect(concreteConstants[3]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 9 },
      ]);
      expect(concreteConstants[4]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 19 },
      ]);
      const decider = overridden.entities.find(
        (entity: { name: string }) => entity.name === 'decider-combinator',
      );
      expect(decider.control_behavior.decider_conditions).toMatchObject({
        outputs: [{ signal: { name: 'signal-B' }, constant: 3, copy_count_from_input: false }],
        else_outputs: [{ signal: { name: 'signal-B' }, constant: 9, copy_count_from_input: false }],
      });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(2);

      const reset = await exportBlueprint(resetPath);
      expect(
        reset.entities.filter(
          (entity: { name: string }) => entity.name === 'constant-combinator',
        )[1]!.control_behavior.sections.sections,
      ).toMatchObject([
        { filters: [{ name: 'signal-A', count: 2 }] },
        { filters: [{ name: 'signal-A', count: 5 }] },
      ]);
      const resetConstants = reset.entities.filter(
        (entity: { name: string }) => entity.name === 'constant-combinator',
      );
      expect(resetConstants[2]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 5 },
      ]);
      expect(resetConstants[4]!.control_behavior.sections.sections[0]!.filters).toMatchObject([
        { name: 'iron-plate', count: 11 },
      ]);
      expect(globals[key]).toBe(3);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('exports and binds operator .as(SignalParameter) through the CLI', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_cli_operator_as_signal_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    const path = await sourceFile(`globalThis.${key} = Number(globalThis.${key} ?? 0) + 1;
const A = Signal('virtual', 'signal-A');
const result = Param.signal('Result', Signal('virtual', 'signal-A'));
const input = new Network();
const output = new Network();
input += CC(4 * A);
const first = (input[A] + 1).as(result);
output += first[result] * 2;`);
    const overridesPath = await temporaryFile(
      'operator-as-overrides.json',
      '[{"id":0,"value":{"type":"item","name":"iron-plate","quality":"uncommon"}}]',
    );
    const resetPath = await temporaryFile('operator-as-reset.json', '[]');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const templateExit = await run(
        ['blueprint', 'export', '--parameters', '--json', path],
        environment,
      );
      if (templateExit !== 0) throw new Error(String(log.mock.calls[0]?.[0]));
      const template = JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      expect(template.parameters).toMatchObject([{ id: 'parameter-0', name: 'Result' }]);
      const templateArithmetic = template.entities.filter(
        (entity: { name: string }) => entity.name === 'arithmetic-combinator',
      );
      expect(templateArithmetic).toHaveLength(2);
      expect(templateArithmetic[0].control_behavior.arithmetic_conditions).toMatchObject({
        output_signal: { name: 'parameter-0' },
      });
      expect(templateArithmetic[1].control_behavior.arithmetic_conditions).toMatchObject({
        first_signal: { name: 'parameter-0' },
        output_signal: { name: 'parameter-0' },
      });
      expect(globals[key]).toBe(1);

      const exportOverrides = async (overridesFile: string) => {
        log.mockClear();
        expect(
          await run(
            ['blueprint', 'export', '--json', '--overrides', overridesFile, path],
            environment,
          ),
        ).toBe(0);
        return JSON.parse(String(log.mock.calls[0]?.[0])).document.blueprint;
      };
      const overridden = await exportOverrides(overridesPath);
      const boundArithmetic = overridden.entities.filter(
        (entity: { name: string }) => entity.name === 'arithmetic-combinator',
      );
      expect(boundArithmetic[0].control_behavior.arithmetic_conditions).toMatchObject({
        output_signal: { name: 'iron-plate', quality: 'uncommon' },
      });
      expect(boundArithmetic[1].control_behavior.arithmetic_conditions).toMatchObject({
        first_signal: { name: 'iron-plate', quality: 'uncommon' },
        output_signal: { name: 'iron-plate', quality: 'uncommon' },
      });
      expect(overridden).not.toHaveProperty('parameters');
      expect(globals[key]).toBe(2);

      const reset = await exportOverrides(resetPath);
      const resetArithmetic = reset.entities.filter(
        (entity: { name: string }) => entity.name === 'arithmetic-combinator',
      );
      expect(resetArithmetic[0].control_behavior.arithmetic_conditions).toMatchObject({
        output_signal: { type: 'virtual', name: 'signal-A' },
      });
      expect(resetArithmetic[1].control_behavior.arithmetic_conditions).toMatchObject({
        first_signal: { type: 'virtual', name: 'signal-A' },
        output_signal: { type: 'virtual', name: 'signal-A' },
      });
      expect(globals[key]).toBe(3);
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('prints empty listings and warnings plainly, and never returns a partial listing on compile errors', async () => {
    const warningSource = await sourceFile(`function Double(input) { return input * 2; }
function Triple(input: Network) { return input * 3; }
const input = CC(); const a = Double(input); const b = Double(input); const c = Triple(input);`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await run(['parameters', 'list', warningSource])).toBe(0);
    expect(log.mock.calls[0]?.[0]).toBe('No parameters declared.');
    expect(error.mock.calls.some(([message]) => String(message).includes('warning CL2002'))).toBe(
      true,
    );
    expect(warn).not.toHaveBeenCalled();

    log.mockClear();
    error.mockClear();
    expect(await run(['parameters', 'list', '--json', warningSource])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      ok: true,
      parameters: [],
      diagnostics: [expect.objectContaining({ code: 'CL2002', severity: 'warning' })],
    });
    expect(error).not.toHaveBeenCalled();

    const brokenSource = await sourceFile('const = ;');
    log.mockClear();
    expect(await run(['parameters', 'list', '--json', brokenSource])).toBe(2);
    const failure = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(failure).toMatchObject({
      ok: false,
      error: {
        code: expect.any(String),
        span: { start: expect.any(Number), end: expect.any(Number) },
      },
      diagnostics: [expect.objectContaining({ severity: 'error', span: expect.any(Object) })],
    });
    expect(failure).not.toHaveProperty('parameters');
  });

  test('lists a default-free Signal without inventing a default in JSON or text', async () => {
    const { environment } = await parameterHost();
    const source = await sourceFile(`const channel = Param.signal('Channel');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await run(['parameters', 'list', '--json', source], environment)).toBe(0);
    const json = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(json.parameters).toHaveLength(1);
    expect(json.parameters[0]).toMatchObject({ id: 0, kind: 'signal', label: 'Channel' });
    expect(json.parameters[0]).not.toHaveProperty('defaultValue');

    log.mockClear();
    expect(await run(['parameters', 'list', source], environment)).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain('0\tsignal\t"Channel"\tbinding required');
    expect(error).not.toHaveBeenCalled();
  });
});
