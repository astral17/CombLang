import { describe, expect, test } from 'vitest';

import {
  closeWorkbenchSecondaryEditor,
  closeWorkbenchEditorFile,
  collapseWorkbenchEditorGroupsToFile,
  createWorkbenchEditorGroups,
  focusWorkbenchEditorGroup,
  foldWorkbenchEditorSecondaryTabsToPrimary,
  moveWorkbenchEditorFileToGroup,
  restoreWorkbenchEditorGroups,
  reconcileWorkbenchEditorGroups,
  renameWorkbenchEditorGroupFile,
  requestWorkbenchEditorFile,
  workbenchEditorBindingMatches,
  workbenchEditorBindingOwnsFile,
  workbenchEditorGroupForPath,
} from './workbench-editor-groups.js';
import { createWorkbenchProject, editWorkbenchProjectFile } from './workbench-project.js';

describe('workbench editor groups', () => {
  test('keeps an ordered tab list and a separate selected file in each group', () => {
    const primary = createWorkbenchEditorGroups('main.ts');
    const first = requestWorkbenchEditorFile(primary, 'tests/circuit.test.ts', 'secondary');
    const opened = requestWorkbenchEditorFile(first, 'lib/helper.ts', 'secondary');

    expect(opened).toEqual({
      primaryTabs: ['main.ts'],
      primaryFile: 'main.ts',
      secondaryTabs: ['tests/circuit.test.ts', 'lib/helper.ts'],
      secondaryFile: 'lib/helper.ts',
      focusedGroup: 'secondary',
    });
    expect(requestWorkbenchEditorFile(opened, 'tests/circuit.test.ts', 'secondary')).toMatchObject({
      secondaryTabs: ['tests/circuit.test.ts', 'lib/helper.ts'],
      secondaryFile: 'tests/circuit.test.ts',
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
      primaryFile: 'main.ts',
      focusedGroup: 'primary',
    });
    expect(focusWorkbenchEditorGroup(opened, 'secondary')).toEqual(opened);
    expect(focusWorkbenchEditorGroup(createWorkbenchEditorGroups('main.ts'), 'secondary')).toEqual(
      createWorkbenchEditorGroups('main.ts'),
    );
  });

  test('restores ordered groups but keeps the project active file primary and avoids duplicate owners', () => {
    expect(
      restoreWorkbenchEditorGroups(
        createWorkbenchEditorGroups('main.ts'),
        ['helper.ts', 'main.ts', 'test.ts', 'other.ts'],
        {
          primaryTabs: ['helper.ts'],
          primaryFile: 'helper.ts',
          secondaryTabs: ['test.ts', 'other.ts', 'main.ts'],
          secondaryFile: 'other.ts',
        },
      ),
    ).toEqual({
      primaryTabs: ['helper.ts', 'main.ts'],
      primaryFile: 'main.ts',
      secondaryTabs: ['test.ts', 'other.ts'],
      secondaryFile: 'other.ts',
      focusedGroup: 'primary',
    });
  });

  test('presents all files in one group on an initial mobile load', () => {
    expect(
      restoreWorkbenchEditorGroups(createWorkbenchEditorGroups('test.ts'), [
        'main.ts',
        'helper.ts',
        'test.ts',
      ]),
    ).toEqual(createWorkbenchEditorGroups('test.ts', ['main.ts', 'helper.ts', 'test.ts']));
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

  test('folds secondary tabs into primary in order while preserving primary selection', () => {
    const opened = requestWorkbenchEditorFile(
      requestWorkbenchEditorFile(
        requestWorkbenchEditorFile(
          createWorkbenchEditorGroups('main.ts', ['main.ts', 'helper.ts']),
          'right-a.ts',
          'secondary',
        ),
        'right-b.ts',
        'secondary',
      ),
      'right-a.ts',
      'secondary',
    );

    expect(foldWorkbenchEditorSecondaryTabsToPrimary(opened)).toEqual({
      primaryTabs: ['main.ts', 'helper.ts', 'right-a.ts', 'right-b.ts'],
      primaryFile: 'main.ts',
      secondaryTabs: [],
      secondaryFile: undefined,
      focusedGroup: 'primary',
    });
  });

  test('moves tabs in both directions without duplication and keeps a primary tab available', () => {
    const twoRightTabs = requestWorkbenchEditorFile(
      requestWorkbenchEditorFile(createWorkbenchEditorGroups('main.ts'), 'right-a.ts', 'secondary'),
      'right-b.ts',
      'secondary',
    );
    const toPrimary = moveWorkbenchEditorFileToGroup(twoRightTabs, 'right-a.ts', 'primary');
    expect(toPrimary).toEqual({
      primaryTabs: ['main.ts', 'right-a.ts'],
      primaryFile: 'right-a.ts',
      secondaryTabs: ['right-b.ts'],
      secondaryFile: 'right-b.ts',
      focusedGroup: 'primary',
    });
    const backToSecondary = moveWorkbenchEditorFileToGroup(toPrimary, 'right-a.ts', 'secondary');
    expect(backToSecondary).toEqual({
      primaryTabs: ['main.ts'],
      primaryFile: 'main.ts',
      secondaryTabs: ['right-b.ts', 'right-a.ts'],
      secondaryFile: 'right-a.ts',
      focusedGroup: 'secondary',
    });

    const lastPrimary = moveWorkbenchEditorFileToGroup(
      { ...twoRightTabs, primaryTabs: ['main.ts'], primaryFile: 'main.ts' },
      'main.ts',
      'secondary',
    );
    expect(lastPrimary).toMatchObject({
      primaryTabs: ['right-b.ts'],
      primaryFile: 'right-b.ts',
      secondaryTabs: ['right-a.ts', 'main.ts'],
      secondaryFile: 'main.ts',
    });
    expect(
      moveWorkbenchEditorFileToGroup(
        createWorkbenchEditorGroups('only.ts'),
        'only.ts',
        'secondary',
      ),
    ).toEqual(createWorkbenchEditorGroups('only.ts'));
  });

  test('closing chooses the next tab then the previous one and closes an empty right group', () => {
    const opened = requestWorkbenchEditorFile(
      requestWorkbenchEditorFile(
        requestWorkbenchEditorFile(
          createWorkbenchEditorGroups('main.ts'),
          'right-a.ts',
          'secondary',
        ),
        'right-b.ts',
        'secondary',
      ),
      'right-c.ts',
      'secondary',
    );
    const selectMiddle = requestWorkbenchEditorFile(opened, 'right-b.ts', 'secondary');
    const closeMiddle = closeWorkbenchEditorFile(selectMiddle, 'right-b.ts');
    expect(closeMiddle.secondaryFile).toBe('right-c.ts');
    const closeLast = closeWorkbenchEditorFile(closeMiddle, 'right-c.ts');
    expect(closeLast.secondaryFile).toBe('right-a.ts');
    const closeLastRight = closeWorkbenchEditorFile(closeLast, 'right-a.ts');
    expect(closeLastRight.secondaryTabs).toEqual([]);
    expect(closeLastRight.secondaryFile).toBeUndefined();
    expect(closeLastRight.focusedGroup).toBe('primary');

    const promote = closeWorkbenchEditorFile(
      requestWorkbenchEditorFile(createWorkbenchEditorGroups('main.ts'), 'right.ts', 'secondary'),
      'main.ts',
    );
    expect(promote.primaryTabs).toEqual(['right.ts']);
    expect(promote.secondaryTabs).toEqual([]);
  });

  test('follows a renamed file and releases a deleted secondary file', () => {
    const opened = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('main.ts'),
      'lib/helper.ts',
      'secondary',
    );
    const renamed = renameWorkbenchEditorGroupFile(opened, 'lib/helper.ts', 'src/helper.ts');
    expect(renamed.secondaryFile).toBe('src/helper.ts');
    expect(renamed.secondaryTabs).toEqual(['src/helper.ts']);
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

    const reconciled = reconcileWorkbenchEditorGroups(
      { ...opened, primaryFile: 'tests/circuit.test.ts' },
      ['main.ts', 'tests/circuit.test.ts'],
      'tests/circuit.test.ts',
    );
    expect(reconciled.primaryTabs).toEqual(['main.ts', 'tests/circuit.test.ts']);
    expect(reconciled.secondaryTabs).toEqual([]);
    expect(reconciled.primaryFile).toBe('tests/circuit.test.ts');
  });

  test('flattens the tab order on mobile collapse and folded tabs are available after reload', () => {
    const opened = requestWorkbenchEditorFile(
      requestWorkbenchEditorFile(
        createWorkbenchEditorGroups('main.ts', ['main.ts', 'first.ts']),
        'lib/helper.ts',
        'secondary',
      ),
      'test.ts',
      'secondary',
    );

    const collapsed = collapseWorkbenchEditorGroupsToFile(opened);
    expect(collapsed).toEqual({
      state: createWorkbenchEditorGroups('test.ts', [
        'main.ts',
        'first.ts',
        'lib/helper.ts',
        'test.ts',
      ]),
      activeFile: 'test.ts',
    });
    expect(
      restoreWorkbenchEditorGroups(collapsed.state, [
        'main.ts',
        'first.ts',
        'lib/helper.ts',
        'test.ts',
      ]).primaryTabs,
    ).toEqual(['main.ts', 'first.ts', 'lib/helper.ts', 'test.ts']);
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
      primaryTabs: ['main.ts'],
      primaryFile: 'main.ts',
      secondaryTabs: [],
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
