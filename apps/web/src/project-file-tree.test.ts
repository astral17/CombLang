import { expect, test } from 'vitest';

import { buildProjectFileTree, projectFileDropPath } from './project-file-tree.js';

test('groups project files by full directory path and keeps same-name files distinct', () => {
  const tree = buildProjectFileTree([
    'z/util.ts',
    'main.ts',
    'lib/generated/util.ts',
    'lib/util.ts',
    'lib2/util.ts',
  ]);
  expect([...tree.folders.keys()]).toEqual(['lib', 'lib2', 'z']);
  expect(tree.files).toEqual([{ name: 'main.ts', path: 'main.ts' }]);
  expect(tree.folders.get('lib')?.files).toEqual([{ name: 'util.ts', path: 'lib/util.ts' }]);
  expect(tree.folders.get('lib2')?.files).toEqual([{ name: 'util.ts', path: 'lib2/util.ts' }]);
  expect(tree.folders.get('lib')?.folders.get('generated')?.files).toEqual([
    { name: 'util.ts', path: 'lib/generated/util.ts' },
  ]);
});

test('includes explicitly created folders before they contain any source files', () => {
  const tree = buildProjectFileTree(['main.ts'], ['lib/generated', 'examples']);
  expect(tree.folders.get('lib')?.folders.get('generated')?.files).toEqual([]);
  expect(tree.folders.get('examples')?.files).toEqual([]);
  expect(tree.files).toHaveLength(1);
});

test('moves to the root, folder or parent of a file and rejects no-op drops', () => {
  expect(projectFileDropPath('lib/util.ts', { kind: 'root' })).toBe('util.ts');
  expect(projectFileDropPath('lib/util.ts', { kind: 'file', path: 'main.ts' })).toBe('util.ts');
  expect(projectFileDropPath('util.ts', { kind: 'folder', path: 'lib/nested/' })).toBe(
    'lib/nested/util.ts',
  );
  expect(projectFileDropPath('util.ts', { kind: 'file', path: 'lib/nested/main.ts' })).toBe(
    'lib/nested/util.ts',
  );
  expect(projectFileDropPath('lib/util.ts', { kind: 'file', path: 'lib/main.ts' })).toBeUndefined();
  expect(projectFileDropPath('util.ts', { kind: 'root' })).toBeUndefined();
});
