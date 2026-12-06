import { describe, expect, test } from 'vitest';

import {
  createWorkbenchProject,
  editWorkbenchProjectFile,
  removeWorkbenchProjectFile,
  renameWorkbenchProjectFile,
  saveWorkbenchProject,
} from './workbench-project.js';
import {
  closeWorkbenchOpenFileTab,
  loadWorkbenchOpenFileState,
  loadWorkbenchOpenFiles,
  persistWorkbenchOpenFileStateForSavedProject,
  persistWorkbenchOpenFilesForSavedProject,
  renameWorkbenchOpenFileTab,
  resetWorkbenchOpenFiles,
  saveWorkbenchOpenFileState,
  saveWorkbenchOpenFiles,
  workbenchOpenFilesScope,
  WORKBENCH_OPEN_FILES_KEY,
} from './workbench-open-file-tabs.js';
import {
  createWorkbenchEditorGroups,
  reconcileWorkbenchEditorGroups,
  renameWorkbenchEditorGroupFile,
  requestWorkbenchEditorFile,
} from './workbench-editor-groups.js';

function project(
  activeFile: string,
  source = 'const value = 1;',
  files = [
    { path: 'main.ts', text: source },
    { path: 'lib/helper.ts', text: 'export const helper = 1;' },
    { path: 'circuit.test.ts', text: 'test("circuit", () => {});' },
  ],
) {
  const created = createWorkbenchProject(
    { files, circuitEntry: 'main.ts', testEntry: 'circuit.test.ts' },
    activeFile,
  );
  if (!created.ok) throw new Error(created.message);
  return created.project;
}

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    writes: 0,
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      this.writes += 1;
      values.set(key, value);
    },
  };
}

describe('persisted workbench open file tabs', () => {
  test('restores both ordered desktop groups and their selections from the bounded tab record', () => {
    const workspace = project('lib/helper.ts');
    const storage = memoryStorage();
    let groups = createWorkbenchEditorGroups('lib/helper.ts');
    groups = requestWorkbenchEditorFile(groups, 'main.ts', 'secondary');
    groups = requestWorkbenchEditorFile(groups, 'circuit.test.ts', 'secondary');
    groups = requestWorkbenchEditorFile(groups, 'circuit.test.ts', 'secondary');

    expect(saveWorkbenchOpenFileState(storage, workspace, groups)).toBe(true);
    const stored = JSON.parse(storage.values.get(WORKBENCH_OPEN_FILES_KEY)!);
    expect(stored.version).toBe(2);
    expect(stored.editorGroups).toMatchObject({
      primaryTabs: ['lib/helper.ts'],
      primaryFile: 'lib/helper.ts',
      secondaryTabs: ['main.ts', 'circuit.test.ts'],
      secondaryFile: 'circuit.test.ts',
    });
    expect(loadWorkbenchOpenFileState(storage, workspace)).toEqual({
      openFiles: ['lib/helper.ts', 'main.ts', 'circuit.test.ts'],
      editorGroups: {
        primaryTabs: ['lib/helper.ts'],
        primaryFile: 'lib/helper.ts',
        secondaryTabs: ['main.ts', 'circuit.test.ts'],
        secondaryFile: 'circuit.test.ts',
      },
    });
  });

  test('uses the flat version-one record when group metadata is absent or malformed', () => {
    const workspace = project('lib/helper.ts');
    const storage = memoryStorage({
      [WORKBENCH_OPEN_FILES_KEY]: JSON.stringify({
        version: 1,
        scope: workbenchOpenFilesScope(workspace),
        openFiles: ['main.ts', 'circuit.test.ts'],
      }),
    });
    expect(loadWorkbenchOpenFileState(storage, workspace)).toEqual({
      openFiles: ['main.ts', 'circuit.test.ts', 'lib/helper.ts'],
      editorGroups: undefined,
    });

    storage.values.set(
      WORKBENCH_OPEN_FILES_KEY,
      JSON.stringify({
        version: 2,
        scope: workbenchOpenFilesScope(workspace),
        openFiles: ['main.ts', 'circuit.test.ts'],
        editorGroups: { primaryTabs: 'not-an-array', secondaryTabs: [] },
      }),
    );
    expect(loadWorkbenchOpenFileState(storage, workspace)).toEqual({
      openFiles: ['main.ts', 'circuit.test.ts', 'lib/helper.ts'],
      editorGroups: undefined,
    });
  });

  test('drops deleted paths, resolves duplicate ownership to primary, and repairs a missing selection', () => {
    const workspace = project('main.ts');
    const storage = memoryStorage({
      [WORKBENCH_OPEN_FILES_KEY]: JSON.stringify({
        version: 2,
        scope: workbenchOpenFilesScope(workspace),
        openFiles: ['main.ts', 'lib/helper.ts', 'circuit.test.ts'],
        editorGroups: {
          primaryTabs: ['main.ts', 'missing.ts'],
          primaryFile: 'main.ts',
          secondaryTabs: [
            'missing-1.ts',
            'lib/helper.ts',
            'missing-2.ts',
            'deleted.ts',
            'main.ts',
            'circuit.test.ts',
          ],
          secondaryFile: 'deleted.ts',
        },
      }),
    });

    expect(loadWorkbenchOpenFileState(storage, workspace)).toEqual({
      openFiles: ['main.ts', 'lib/helper.ts', 'circuit.test.ts'],
      editorGroups: {
        primaryTabs: ['main.ts'],
        primaryFile: 'main.ts',
        secondaryTabs: ['lib/helper.ts', 'circuit.test.ts'],
        secondaryFile: 'circuit.test.ts',
      },
    });
  });

  test('round-trips the maximum number of tabs with long file paths', () => {
    const files = [
      { path: 'main.ts', text: '' },
      { path: 'circuit.test.ts', text: '' },
      ...Array.from({ length: 254 }, (_, index) => ({
        path: `${'nested/'.repeat(70)}${String(index).padStart(3, '0')}.ts`,
        text: '',
      })),
    ];
    const workspace = project('main.ts', '', files);
    const paths = files.map(({ path }) => path);
    const storage = memoryStorage();
    expect(saveWorkbenchOpenFiles(storage, workspace, paths)).toBe(true);
    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual(paths);

    const primaryTabs = paths.slice(0, 128);
    const secondaryTabs = paths.slice(128);
    const groups = {
      ...createWorkbenchEditorGroups('main.ts', primaryTabs),
      secondaryTabs,
      secondaryFile: secondaryTabs.at(-1),
    };
    expect(saveWorkbenchOpenFileState(storage, workspace, groups)).toBe(true);
    expect(loadWorkbenchOpenFileState(storage, workspace)).toMatchObject({
      openFiles: paths,
      editorGroups: { primaryTabs, secondaryTabs, secondaryFile: groups.secondaryFile },
    });
  });

  test('persists renamed and deleted group members, while replacement resets groups even with identical paths', () => {
    const original = project('lib/helper.ts');
    const storage = memoryStorage();
    let groups = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('lib/helper.ts', ['main.ts', 'lib/helper.ts']),
      'circuit.test.ts',
      'secondary',
    );
    expect(saveWorkbenchOpenFileState(storage, original, groups)).toBe(true);

    const renamed = renameWorkbenchProjectFile(original, 'lib/helper.ts', 'src/helper.ts');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    groups = renameWorkbenchEditorGroupFile(groups, 'lib/helper.ts', 'src/helper.ts');
    expect(saveWorkbenchOpenFileState(storage, renamed.project, groups)).toBe(true);
    expect(loadWorkbenchOpenFileState(storage, renamed.project).editorGroups).toMatchObject({
      primaryTabs: ['main.ts', 'src/helper.ts'],
      primaryFile: 'src/helper.ts',
      secondaryTabs: ['circuit.test.ts'],
    });

    const removed = removeWorkbenchProjectFile(renamed.project, 'circuit.test.ts');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    groups = reconcileWorkbenchEditorGroups(
      groups,
      removed.project.snapshot.files.map(({ path }) => path),
      removed.project.activeFile,
    );
    expect(saveWorkbenchOpenFileState(storage, removed.project, groups)).toBe(true);
    expect(loadWorkbenchOpenFileState(storage, removed.project).editorGroups).toMatchObject({
      secondaryTabs: [],
      secondaryFile: undefined,
    });

    const replacement = project('main.ts', 'const replacement = true;');
    expect(workbenchOpenFilesScope(original)).toBe(workbenchOpenFilesScope(replacement));
    expect(resetWorkbenchOpenFiles(storage, replacement)).toEqual(['main.ts']);
    expect(loadWorkbenchOpenFileState(storage, replacement)).toEqual({
      openFiles: ['main.ts'],
      editorGroups: undefined,
    });
  });

  test('keeps unsaved project state from overwriting the group record', () => {
    const workspace = project('main.ts');
    const storage = memoryStorage();
    const groups = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'lib/helper.ts',
      'secondary',
    );
    saveWorkbenchOpenFileState(storage, workspace, groups);
    const before = storage.values.get(WORKBENCH_OPEN_FILES_KEY);
    expect(persistWorkbenchOpenFileStateForSavedProject(storage, workspace, groups, false)).toBe(
      false,
    );
    expect(storage.values.get(WORKBENCH_OPEN_FILES_KEY)).toBe(before);
  });

  test('restores validated paths in saved order and keeps the active file visible', () => {
    const workspace = project('lib/helper.ts');
    const storage = memoryStorage();

    expect(
      saveWorkbenchOpenFiles(storage, workspace, [
        'circuit.test.ts',
        'missing.ts',
        'main.ts',
        'circuit.test.ts',
      ]),
    ).toBe(true);
    const writes = storage.writes;
    expect(
      saveWorkbenchOpenFiles(storage, workspace, [
        'circuit.test.ts',
        'missing.ts',
        'main.ts',
        'circuit.test.ts',
      ]),
    ).toBe(true);
    expect(storage.writes).toBe(writes);

    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual([
      'circuit.test.ts',
      'main.ts',
      'lib/helper.ts',
    ]);
  });

  test('restores a selected test file along with the remembered source tabs', () => {
    const workspace = project('circuit.test.ts');
    const storage = memoryStorage();
    saveWorkbenchOpenFiles(storage, workspace, ['main.ts', 'lib/helper.ts']);

    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual([
      'main.ts',
      'lib/helper.ts',
      'circuit.test.ts',
    ]);
  });

  test('falls back to the active file for malformed, oversized, or stale state', () => {
    const workspace = project('lib/helper.ts');
    const storage = memoryStorage({ [WORKBENCH_OPEN_FILES_KEY]: '{bad json' });
    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual(['lib/helper.ts']);

    storage.values.set(WORKBENCH_OPEN_FILES_KEY, 'x'.repeat(2_000_000));
    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual(['lib/helper.ts']);

    storage.values.set(
      WORKBENCH_OPEN_FILES_KEY,
      JSON.stringify({ version: 1, scope: 'different-workspace', openFiles: ['main.ts'] }),
    );
    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual(['lib/helper.ts']);
  });

  test('renames an open path in place while preserving tab order across reload', () => {
    const before = project('lib/helper.ts');
    const storage = memoryStorage();
    saveWorkbenchOpenFiles(storage, before, ['main.ts', 'lib/helper.ts', 'circuit.test.ts']);

    const renamedProject = renameWorkbenchProjectFile(before, 'lib/helper.ts', 'src/helper.ts');
    expect(renamedProject.ok).toBe(true);
    if (!renamedProject.ok) return;
    const renamed = renameWorkbenchOpenFileTab(
      loadWorkbenchOpenFiles(storage, before),
      'lib/helper.ts',
      'src/helper.ts',
    );
    saveWorkbenchOpenFiles(storage, renamedProject.project, renamed);

    expect(loadWorkbenchOpenFiles(storage, renamedProject.project)).toEqual([
      'main.ts',
      'src/helper.ts',
      'circuit.test.ts',
    ]);
  });

  test('preserves ordered tabs when each file in a folder is moved to another folder', () => {
    const before = project('lib/two.ts', undefined, [
      { path: 'main.ts', text: 'const value = 1;' },
      { path: 'lib/one.ts', text: 'export const one = 1;' },
      { path: 'lib/two.ts', text: 'export const two = 2;' },
      { path: 'circuit.test.ts', text: 'test("circuit", () => {});' },
    ]);
    const storage = memoryStorage();
    saveWorkbenchOpenFiles(storage, before, [
      'lib/one.ts',
      'main.ts',
      'lib/two.ts',
      'circuit.test.ts',
    ]);

    const firstMove = renameWorkbenchProjectFile(before, 'lib/one.ts', 'src/one.ts');
    expect(firstMove.ok).toBe(true);
    if (!firstMove.ok) return;
    const afterFirstMove = renameWorkbenchOpenFileTab(
      loadWorkbenchOpenFiles(storage, before),
      'lib/one.ts',
      'src/one.ts',
    );
    saveWorkbenchOpenFiles(storage, firstMove.project, afterFirstMove);

    const secondMove = renameWorkbenchProjectFile(firstMove.project, 'lib/two.ts', 'src/two.ts');
    expect(secondMove.ok).toBe(true);
    if (!secondMove.ok) return;
    const afterSecondMove = renameWorkbenchOpenFileTab(
      loadWorkbenchOpenFiles(storage, firstMove.project),
      'lib/two.ts',
      'src/two.ts',
    );
    saveWorkbenchOpenFiles(storage, secondMove.project, afterSecondMove);

    expect(loadWorkbenchOpenFiles(storage, secondMove.project)).toEqual([
      'src/one.ts',
      'main.ts',
      'src/two.ts',
      'circuit.test.ts',
    ]);
  });

  test('drops deleted paths and deduplicates the survivors', () => {
    const before = project('lib/helper.ts');
    const storage = memoryStorage();
    saveWorkbenchOpenFiles(storage, before, ['main.ts', 'lib/helper.ts', 'circuit.test.ts']);

    const removed = removeWorkbenchProjectFile(before, 'lib/helper.ts');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    saveWorkbenchOpenFiles(storage, removed.project, loadWorkbenchOpenFiles(storage, before));

    expect(loadWorkbenchOpenFiles(storage, removed.project)).toEqual([
      'main.ts',
      'circuit.test.ts',
    ]);
  });

  test('chooses the next surviving tab, then the previous tab, when closing the active tab', () => {
    const openFiles = ['main.ts', 'lib/helper.ts', 'circuit.test.ts'];
    const closedMiddle = closeWorkbenchOpenFileTab(openFiles, 'lib/helper.ts', 'lib/helper.ts');
    expect(closedMiddle).toEqual({
      openFiles: ['main.ts', 'circuit.test.ts'],
      activeFile: 'circuit.test.ts',
    });

    const closedLast = closeWorkbenchOpenFileTab(
      closedMiddle.openFiles,
      'circuit.test.ts',
      'circuit.test.ts',
    );
    expect(closedLast).toEqual({ openFiles: ['main.ts'], activeFile: 'main.ts' });
  });

  test('keeps the active tab unchanged when another tab closes', () => {
    expect(
      closeWorkbenchOpenFileTab(
        ['main.ts', 'lib/helper.ts', 'circuit.test.ts'],
        'main.ts',
        'lib/helper.ts',
      ),
    ).toEqual({
      openFiles: ['lib/helper.ts', 'circuit.test.ts'],
      activeFile: 'lib/helper.ts',
    });
  });

  test('resets tabs when a replacement project reuses every file name', () => {
    const oldWorkspace = project('lib/helper.ts');
    const replacement = project('main.ts', 'const replacement = true;');
    const storage = memoryStorage();
    saveWorkbenchOpenFiles(storage, oldWorkspace, ['main.ts', 'lib/helper.ts', 'circuit.test.ts']);
    expect(workbenchOpenFilesScope(oldWorkspace)).toBe(workbenchOpenFilesScope(replacement));

    expect(resetWorkbenchOpenFiles(storage, replacement)).toEqual(['main.ts']);
    expect(loadWorkbenchOpenFiles(storage, replacement)).toEqual(['main.ts']);
  });

  test('keeps tab persistence separate from source edits and project snapshots', () => {
    const workspace = project('lib/helper.ts');
    const tabStorage = memoryStorage();
    const projectStorage = memoryStorage();
    saveWorkbenchOpenFiles(tabStorage, workspace, ['main.ts', 'lib/helper.ts']);
    const tabWritesBeforeEdit = tabStorage.writes;

    const edited = editWorkbenchProjectFile(workspace, 'main.ts', 'const value = 2;');
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(saveWorkbenchProject(projectStorage, edited.project)).toBe(true);
    expect(tabStorage.writes).toBe(tabWritesBeforeEdit);
    expect(loadWorkbenchOpenFiles(tabStorage, edited.project)).toEqual([
      'main.ts',
      'lib/helper.ts',
    ]);
  });

  test('keeps old tabs intact after a failed replacement save and resumes after it succeeds', () => {
    const savedWorkspace = project('main.ts');
    const replacement = project('lib/helper.ts', 'const replacement = true;');
    const tabStorage = memoryStorage();
    saveWorkbenchOpenFiles(tabStorage, savedWorkspace, [
      'main.ts',
      'lib/helper.ts',
      'circuit.test.ts',
    ]);
    const writesBeforeFailure = tabStorage.writes;
    const blockedProjectStorage = {
      getItem() {
        return null;
      },
      setItem() {
        throw new Error('quota exceeded');
      },
    };

    expect(saveWorkbenchProject(blockedProjectStorage, replacement)).toBe(false);
    expect(
      persistWorkbenchOpenFilesForSavedProject(tabStorage, replacement, ['lib/helper.ts'], false),
    ).toBe(false);
    expect(tabStorage.writes).toBe(writesBeforeFailure);
    expect(loadWorkbenchOpenFiles(tabStorage, savedWorkspace)).toEqual([
      'main.ts',
      'lib/helper.ts',
      'circuit.test.ts',
    ]);

    const recoveredProjectStorage = memoryStorage();
    expect(saveWorkbenchProject(recoveredProjectStorage, replacement)).toBe(true);
    expect(
      persistWorkbenchOpenFilesForSavedProject(tabStorage, replacement, ['lib/helper.ts'], true),
    ).toBe(true);
    expect(loadWorkbenchOpenFiles(tabStorage, replacement)).toEqual(['lib/helper.ts']);
  });

  test('treats unavailable storage as a recoverable fallback', () => {
    const workspace = project('lib/helper.ts');
    const storage = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };

    expect(loadWorkbenchOpenFiles(storage, workspace)).toEqual(['lib/helper.ts']);
    expect(saveWorkbenchOpenFiles(storage, workspace, ['main.ts'])).toBe(false);
  });
});
