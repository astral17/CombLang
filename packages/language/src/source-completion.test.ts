import { describe, expect, test } from 'vitest';

import { SourceProjectCompletionIndex } from './source-completion.js';

describe('source project completion index', () => {
  const snapshot = {
    circuitEntry: 'src/main.ts',
    testEntry: 'tests/circuit.test.ts',
    files: [
      { path: 'src/main.ts', text: '' },
      { path: 'tests/circuit.test.ts', text: '' },
      {
        path: 'lib/count.ts',
        text: `export function count() { return 1; }
export const total = 2;
export default 3;`,
      },
      { path: 'lib/other.ts', text: 'export const other = 3;' },
      { path: 'lib/not-source.js', text: 'export const ignored = 4;' },
    ],
  } as const;

  test('suggests only exact supported relative TypeScript module paths', () => {
    const index = new SourceProjectCompletionIndex();
    index.update(snapshot, 'src/main.ts');

    expect(index.modulePaths('src/main.ts', '../lib/co', 'circuit')).toEqual([
      expect.objectContaining({ label: '../lib/count.ts', type: 'module' }),
    ]);
    expect(index.modulePaths('src/main.ts', '../lib/no', 'circuit')).toEqual([]);
    expect(index.modulePaths('src/main.ts', '../Lib/co', 'circuit')).toEqual([]);
    expect(index.modulePaths('src/main.ts', '..\\lib\\co', 'circuit')).toEqual([]);
    expect(index.modulePaths('src/main.ts', '../tests/', 'circuit')).toEqual([]);
  });

  test('offers linked named exports and respects entrypoint role boundaries', () => {
    const index = new SourceProjectCompletionIndex();
    index.update(snapshot, 'src/main.ts');

    expect(index.namedExports('src/main.ts', '../lib/count.ts', 'circuit')).toEqual([
      { label: 'count', declarationKind: 'function' },
      { label: 'total', declarationKind: 'const' },
    ]);
    expect(index.namedExports('src/main.ts', '../tests/circuit.test.ts', 'circuit')).toEqual([]);
    expect(index.namedExports('tests/circuit.test.ts', '../src/main.ts', 'test')).toEqual([]);
    expect(index.namedExports('lib/count.ts', './count.ts', 'module')).toEqual([]);
  });

  test('keeps unchanged module exports cached while the active file is being edited', () => {
    const index = new SourceProjectCompletionIndex();
    index.update(snapshot, 'src/main.ts');
    const generation = index.generation;
    index.update(
      {
        ...snapshot,
        files: snapshot.files.map((file) =>
          file.path === 'src/main.ts' ? { ...file, text: 'const partial = ' } : file,
        ),
      },
      'src/main.ts',
    );

    expect(index.generation).toBe(generation);
    expect(index.namedExports('src/main.ts', '../lib/count.ts', 'circuit')).toHaveLength(2);

    const changedModule = {
      ...snapshot,
      files: snapshot.files.map((file) =>
        file.path === 'lib/other.ts' ? { ...file, text: 'export const changed = 4;' } : file,
      ),
    };
    index.update(changedModule, 'lib/other.ts');
    const activeGeneration = index.generation;
    index.update(changedModule, 'src/main.ts');
    expect(index.generation).toBe(activeGeneration + 1);
    expect(index.namedExports('lib/count.ts', './other.ts', 'module')).toEqual([
      { label: 'changed', declarationKind: 'const' },
    ]);
  });
});
