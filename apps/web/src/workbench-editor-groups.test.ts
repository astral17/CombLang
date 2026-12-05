import { describe, expect, test } from 'vitest';

import {
  closeWorkbenchSecondaryEditor,
  collapseWorkbenchEditorGroupsToFile,
  createWorkbenchEditorGroups,
  focusWorkbenchEditorGroup,
  reconcileWorkbenchEditorGroups,
  renameWorkbenchEditorGroupFile,
  requestWorkbenchEditorFile,
  workbenchEditorBindingMatches,
  workbenchEditorBindingOwnsFile,
  workbenchEditorGroupForPath,
} from './workbench-editor-groups.js';
import { createWorkbenchProject, editWorkbenchProjectFile } from './workbench-project.js';

describe('workbench editor groups', () => {
  test('opens one secondary file without changing the primary selection', () => {
    const primary = createWorkbenchEditorGroups('main.ts');
    const opened = requestWorkbenchEditorFile(primary, 'tests/circuit.test.ts', 'secondary');

    expect(opened).toEqual({
      primaryFile: 'main.ts',
      secondaryFile: 'tests/circuit.test.ts',
      focusedGroup: 'secondary',
    });
    expect(requestWorkbenchEditorFile(opened, 'lib/helper.ts', 'secondary')).toEqual({
      primaryFile: 'main.ts',
      secondaryFile: 'lib/helper.ts',
      focusedGroup: 'secondary',
    });
  });

  test('focuses an existing owner instead of opening the same path twice', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'tests/circuit.test.ts',
      'secondary',
    );

    expect(requestWorkbenchEditorFile(opened, 'tests/circuit.test.ts', 'primary')).toEqual(opened);
    expect(requestWorkbenchEditorFile(opened, 'main.ts', 'secondary')).toEqual({
      ...opened,
      focusedGroup: 'primary',
    });
    expect(focusWorkbenchEditorGroup(opened, 'secondary')).toEqual(opened);
    expect(focusWorkbenchEditorGroup(createWorkbenchEditorGroups('main.ts'), 'secondary')).toEqual(
      createWorkbenchEditorGroups('main.ts'),
    );
  });

  test('routes edits in both panes into the one current project snapshot by file path', () => {
    const created = createWorkbenchProject({
      files: [
        { path: 'main.ts', text: 'const source = 1;' },
        { path: 'lib/helper.ts', text: 'export const helper = 1;' },
        { path: 'tests/circuit.test.ts', text: 'test("old", () => {});' },
      ],
      circuitEntry: 'main.ts',
      testEntry: 'tests/circuit.test.ts',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const groups = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'tests/circuit.test.ts',
      'secondary',
    );
    expect(workbenchEditorGroupForPath(groups, 'main.ts')).toBe('primary');
    expect(workbenchEditorGroupForPath(groups, 'tests/circuit.test.ts')).toBe('secondary');
    expect(workbenchEditorGroupForPath(groups, 'lib/helper.ts')).toBeUndefined();

    const sourceEdit = editWorkbenchProjectFile(created.project, 'main.ts', 'const source = 2;');
    expect(sourceEdit.ok).toBe(true);
    if (!sourceEdit.ok) return;
    const testEdit = editWorkbenchProjectFile(
      sourceEdit.project,
      'tests/circuit.test.ts',
      'test("new", () => {});',
    );
    expect(testEdit.ok).toBe(true);
    if (!testEdit.ok) return;
    expect(testEdit.project.snapshot.files).toMatchObject([
      { path: 'main.ts', text: 'const source = 2;' },
      { path: 'lib/helper.ts', text: 'export const helper = 1;' },
      { path: 'tests/circuit.test.ts', text: 'test("new", () => {});' },
    ]);
  });

  test('closes the secondary pane and returns focus to the primary file', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'lib/helper.ts',
      'secondary',
    );

    expect(closeWorkbenchSecondaryEditor(opened)).toEqual(createWorkbenchEditorGroups('main.ts'));
  });

  test('follows a renamed file and releases a deleted secondary file', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'lib/helper.ts',
      'secondary',
    );
    const renamed = renameWorkbenchEditorGroupFile(opened, 'lib/helper.ts', 'src/helper.ts');
    expect(renamed.secondaryFile).toBe('src/helper.ts');
    expect(
      reconcileWorkbenchEditorGroups(renamed, ['main.ts', 'circuit.test.ts'], 'main.ts'),
    ).toEqual(createWorkbenchEditorGroups('main.ts'));
  });

  test('drops a duplicate secondary when an entry reassignment makes it the primary file', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'tests/circuit.test.ts',
      'secondary',
    );

    expect(
      reconcileWorkbenchEditorGroups(
        { ...opened, primaryFile: 'tests/circuit.test.ts' },
        ['main.ts', 'tests/circuit.test.ts'],
        'tests/circuit.test.ts',
      ),
    ).toEqual(createWorkbenchEditorGroups('tests/circuit.test.ts'));
  });

  test('collapses to the focused file so responsive layout keeps its latest project draft visible', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'lib/helper.ts',
      'secondary',
    );

    expect(collapseWorkbenchEditorGroupsToFile(opened)).toEqual({
      state: createWorkbenchEditorGroups('lib/helper.ts'),
      activeFile: 'lib/helper.ts',
    });
  });

  test('rejects callbacks captured by a previous editor binding', () => {
    const previous = { filePath: 'lib/helper.ts', generation: 4 };
    expect(workbenchEditorBindingMatches(previous, previous)).toBe(true);
    expect(
      workbenchEditorBindingMatches(previous, { filePath: 'lib/helper.ts', generation: 5 }),
    ).toBe(false);
    expect(
      workbenchEditorBindingMatches(previous, { filePath: 'src/helper.ts', generation: 4 }),
    ).toBe(false);
  });

  test('project replacement releases the second group and rejects callbacks from both old editors', () => {
    const oldPrimaryBinding = { filePath: 'main.ts', generation: 4 };
    const oldSecondaryBinding = { filePath: 'lib/helper.ts', generation: 9 };
    const newPrimaryBinding = { filePath: 'main.ts', generation: 5 };
    const newSecondaryBinding = { filePath: 'lib/helper.ts', generation: 10 };
    const replacement = createWorkbenchProject({
      files: [
        { path: 'main.ts', text: 'replacement source' },
        { path: 'lib/helper.ts', text: 'replacement helper' },
      ],
      circuitEntry: 'main.ts',
    });
    expect(replacement.ok).toBe(true);
    if (!replacement.ok) return;

    expect(createWorkbenchEditorGroups('main.ts')).toEqual({
      primaryFile: 'main.ts',
      secondaryFile: undefined,
      focusedGroup: 'primary',
    });
    expect(workbenchEditorBindingOwnsFile(oldPrimaryBinding, newPrimaryBinding, 'main.ts')).toBe(
      false,
    );
    expect(
      workbenchEditorBindingOwnsFile(oldSecondaryBinding, newSecondaryBinding, 'lib/helper.ts'),
    ).toBe(false);
    expect(replacement.project.snapshot.files).toMatchObject([
      { path: 'main.ts', text: 'replacement source' },
      { path: 'lib/helper.ts', text: 'replacement helper' },
    ]);
  });
});
