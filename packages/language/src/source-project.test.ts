import { describe, expect, it } from 'vitest';

import {
  linkSourceProject,
  normalizeSourceProjectSnapshot,
  sourceProjectModuleReferences,
  sourceProjectLimits,
  sourceProjectDefinitionAt,
} from './source-project.js';

describe('local TypeScript project snapshots and linker', () => {
  it('normalizes contained paths and rejects duplicate or case-colliding entries', () => {
    const normalized = normalizeSourceProjectSnapshot({
      circuitEntry: './src/../main.ts',
      testEntry: 'tests/main.test.ts',
      files: [
        { path: 'src/../main.ts', text: '' },
        { path: './tests/main.test.ts', text: '' },
      ],
    });
    expect(normalized.snapshot).toMatchObject({
      circuitEntry: 'main.ts',
      testEntry: 'tests/main.test.ts',
      files: [{ path: 'main.ts' }, { path: 'tests/main.test.ts' }],
    });
    expect(normalized.diagnostics).toEqual([]);

    const collisions = normalizeSourceProjectSnapshot({
      circuitEntry: 'Main.ts',
      files: [
        { path: 'Main.ts', text: '' },
        { path: 'main.ts', text: '' },
      ],
    });
    expect(collisions.snapshot).toBeUndefined();
    expect(collisions.diagnostics.map(({ message }) => message)).toContain(
      'Project paths collide under case folding: main.ts.',
    );
  });

  it('rejects escapes, non-TypeScript paths and snapshots over central limits', () => {
    for (const path of ['../outside.ts', '/root.ts', 'C:/drive.ts', 'lib\\count.ts', 'main.js']) {
      const normalized = normalizeSourceProjectSnapshot({
        circuitEntry: path,
        files: [{ path, text: '' }],
      });
      expect(normalized.snapshot, path).toBeUndefined();
      expect(normalized.diagnostics.length, path).toBeGreaterThan(0);
    }
    const tooMany = normalizeSourceProjectSnapshot({
      circuitEntry: 'entry.ts',
      files: Array.from({ length: sourceProjectLimits.files + 1 }, (_, index) => ({
        path: `file-${index}.ts`,
        text: '',
      })),
    });
    expect(tooMany.snapshot).toBeUndefined();
    expect(tooMany.diagnostics[0]?.message).toContain('between 1 and');
  });

  it('links each entry independently, preserves aliases and ignores unreachable syntax', () => {
    const linked = linkSourceProject({
      circuitEntry: 'src/main.ts',
      testEntry: 'tests/circuit.test.ts',
      files: [
        {
          path: 'src/main.ts',
          text: `import { makeCount as count } from '../lib/count.ts';\nexport const output = count();`,
        },
        {
          path: 'tests/circuit.test.ts',
          text: `import { expected } from '../lib/count.ts';\ntest('count', () => { if (expected() !== 1) throw new Error('bad'); });`,
        },
        {
          path: 'lib/count.ts',
          text: `export function makeCount(): number { return 1; }\nexport const expected = makeCount;`,
        },
        { path: 'unused/broken.ts', text: 'const unreachable = ;' },
      ],
    });

    expect(linked?.diagnostics).toEqual([]);
    expect(linked?.circuit.modules.map(({ file }) => file.path)).toEqual([
      'lib/count.ts',
      'src/main.ts',
    ]);
    expect(linked?.test?.modules.map(({ file }) => file.path)).toEqual([
      'lib/count.ts',
      'tests/circuit.test.ts',
    ]);
    const main = linked?.circuit.modules.at(-1);
    expect(main?.imports[0]?.bindings[0]).toMatchObject({
      importedName: 'makeCount',
      localName: 'count',
      declaration: { fileId: 'file:lib/count.ts' },
      declarationKind: 'function',
    });
  });

  it('resolves aliased circuit and test imports through named export lists with UTF-16 spans', () => {
    const shared = '/* 🛰️ */\nconst helper = () => 1;\nexport { helper as publicCount };';
    const circuit = `import { publicCount as count } from '../lib/index.ts';
const actual = count();
const record = { count: 1 };
record.count;
const literal = 'count';
// count
function shadow(count: number) { return count; }
function shadowVariable() { const count = 2; return count; }`;
    const tests = `import { publicCount as count } from '../lib/index.ts';
const expected = count();`;
    const project = {
      circuitEntry: 'src/main.ts',
      testEntry: 'tests/main.test.ts',
      files: [
        { path: 'src/main.ts', text: circuit },
        { path: 'tests/main.test.ts', text: tests },
        { path: 'lib/index.ts', text: shared },
      ],
    };
    const expected = {
      declaration: {
        fileId: 'file:lib/index.ts',
        start: shared.indexOf('helper'),
        end: shared.indexOf('helper') + 'helper'.length,
      },
      label: 'helper',
    };

    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('publicCount')),
    ).toEqual(expected);
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('count();') + 1),
    ).toEqual(expected);
    expect(
      sourceProjectDefinitionAt(project, 'tests/main.test.ts', tests.indexOf('count();') + 1),
    ).toEqual(expected);
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('shadow(count') + 8),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('return count') + 8),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('count = 2') + 1),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.lastIndexOf('return count') + 9),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf('record.count') + 8),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.indexOf("'count'") + 2),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(project, 'src/main.ts', circuit.lastIndexOf('// count') + 4),
    ).toBeUndefined();
  });

  it('does not guess definitions for broken or ambiguous named imports', () => {
    const broken = {
      circuitEntry: 'src/main.ts',
      files: [
        { path: 'src/main.ts', text: `import { absent as value } from '../lib/value.ts';\nvalue;` },
        { path: 'lib/value.ts', text: 'export const present = 1;' },
      ],
    };
    expect(
      sourceProjectDefinitionAt(broken, 'src/main.ts', broken.files[0]!.text.indexOf('absent')),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(broken, 'src/main.ts', broken.files[0]!.text.lastIndexOf('value')),
    ).toBeUndefined();

    const ambiguous = {
      circuitEntry: 'src/main.ts',
      files: [
        {
          path: 'src/main.ts',
          text: `import { chosen as value } from '../lib/value.ts';\nvalue;`,
        },
        {
          path: 'lib/value.ts',
          text: 'const first = 1;\nexport { first as chosen };\nconst second = 2;\nexport { second as chosen };',
        },
      ],
    };
    expect(
      sourceProjectDefinitionAt(
        ambiguous,
        'src/main.ts',
        ambiguous.files[0]!.text.indexOf('chosen'),
      ),
    ).toBeUndefined();
    expect(
      sourceProjectDefinitionAt(
        ambiguous,
        'src/main.ts',
        ambiguous.files[0]!.text.lastIndexOf('value'),
      ),
    ).toBeUndefined();

    const duplicateLocalName = {
      circuitEntry: 'src/main.ts',
      files: [
        { path: 'src/main.ts', text: `import { chosen as value } from '../lib/value.ts';\nvalue;` },
        {
          path: 'lib/value.ts',
          text: 'const chosen = 1;\nconst chosen = 2;\nexport { chosen };',
        },
      ],
    };
    expect(
      sourceProjectDefinitionAt(
        duplicateLocalName,
        'src/main.ts',
        duplicateLocalName.files[0]!.text.indexOf('chosen'),
      ),
    ).toBeUndefined();
  });

  it('rejects cycles at the closing import and rejects crossing between entry graphs', () => {
    const cycle = linkSourceProject({
      circuitEntry: 'circuit.ts',
      files: [
        { path: 'circuit.ts', text: `import { b } from './helper.ts'; export const a = b;` },
        { path: 'helper.ts', text: `import { a } from './circuit.ts'; export const b = a;` },
      ],
    });
    expect(cycle?.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'Circular local module dependency: circuit.ts -> helper.ts -> circuit.ts.',
          span: expect.objectContaining({ fileId: 'file:helper.ts' }),
        }),
      ]),
    );

    const crossing = linkSourceProject({
      circuitEntry: 'circuit.ts',
      testEntry: 'test.ts',
      files: [
        {
          path: 'circuit.ts',
          text: `import { testValue } from './test.ts'; export const value = testValue;`,
        },
        { path: 'test.ts', text: 'export const testValue = 1;' },
      ],
    });
    expect(crossing?.diagnostics).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('opposite entrypoint test.ts') }),
    );
  });

  it('enforces exact-case resolution and the named immutable value surface', () => {
    const unsupportedImport = linkSourceProject({
      circuitEntry: 'main.ts',
      files: [
        { path: 'main.ts', text: `import value from './lib.ts'; export const output = value;` },
        { path: 'lib.ts', text: 'export let value = 1;' },
      ],
    });
    expect(unsupportedImport?.diagnostics.map(({ message }) => message)).toEqual(
      expect.arrayContaining([expect.stringContaining('named value imports')]),
    );

    const mutableExport = linkSourceProject({
      circuitEntry: 'main.ts',
      files: [
        { path: 'main.ts', text: `import { value } from './lib.ts'; export const output = value;` },
        { path: 'lib.ts', text: 'export let value = 1;' },
      ],
    });
    expect(mutableExport?.diagnostics.map(({ message }) => message)).toContain(
      'Export "value" must refer to a top-level function or const.',
    );

    const caseMismatch = linkSourceProject({
      circuitEntry: 'main.ts',
      files: [
        { path: 'main.ts', text: `import { value } from './Lib.ts';` },
        { path: 'lib.ts', text: 'export const value = 1;' },
      ],
    });
    expect(caseMismatch?.diagnostics).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining('does not exist with exact case'),
      }),
    );
  });

  it('finds supported and unsupported module references across unreachable project files', () => {
    const source = [
      `import { value } from '../lib/value.ts';`,
      `import type { Shape } from '../types/shape.ts';`,
      `export * from '../lib/all.ts';`,
      `const pending = import('../lib/lazy.ts');`,
      `const legacy = require('../lib/legacy.ts');`,
      `const resolved = require.resolve('../lib/resolved.ts');`,
      `const moduleLoad = module.require('../lib/module.ts');`,
      `type ShapeAgain = import('../types/shape.ts').Shape;`,
      `const url = import.meta.url;`,
    ].join('\n');
    const references = sourceProjectModuleReferences({
      circuitEntry: 'src/main.ts',
      files: [
        { path: 'src/main.ts', text: source },
        { path: 'unused/helper.ts', text: `import { other } from '../lib/other.ts';` },
        { path: 'lib/value.ts', text: 'export const value = 1;' },
      ],
    });

    expect(references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          importerPath: 'src/main.ts',
          kind: 'import',
          specifier: '../lib/value.ts',
          targetPath: 'lib/value.ts',
          safelyRewritable: true,
        }),
        expect.objectContaining({
          kind: 'import',
          specifier: '../types/shape.ts',
          safelyRewritable: false,
        }),
        expect.objectContaining({ kind: 're-export', targetPath: 'lib/all.ts' }),
        expect.objectContaining({ kind: 'dynamic-import', targetPath: 'lib/lazy.ts' }),
        expect.objectContaining({ kind: 'require', targetPath: 'lib/legacy.ts' }),
        expect.objectContaining({ kind: 'require', targetPath: 'lib/resolved.ts' }),
        expect.objectContaining({ kind: 'require', targetPath: 'lib/module.ts' }),
        expect.objectContaining({ kind: 'import-type', targetPath: 'types/shape.ts' }),
        expect.objectContaining({ kind: 'import-meta', safelyRewritable: false }),
        expect.objectContaining({
          importerPath: 'unused/helper.ts',
          kind: 'import',
          targetPath: 'lib/other.ts',
          safelyRewritable: true,
        }),
      ]),
    );
    const primary = references?.find(
      ({ importerPath, kind }) => importerPath === 'src/main.ts' && kind === 'import',
    );
    expect(primary?.specifierStart).toBe(source.indexOf('../lib/value.ts'));
    expect(
      primary === undefined
        ? undefined
        : source.slice(primary.specifierStart, primary.specifierEnd),
    ).toBe('../lib/value.ts');
  });
});
