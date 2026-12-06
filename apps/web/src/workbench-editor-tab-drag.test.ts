import { describe, expect, test } from 'vitest';

import {
  createWorkbenchEditorGroups,
  requestWorkbenchEditorFile,
} from './workbench-editor-groups.js';
import {
  canShowWorkbenchEditorSecondaryDropTarget,
  canDropWorkbenchEditorTab,
  decodeWorkbenchEditorTabDrag,
  encodeWorkbenchEditorTabDrag,
  type WorkbenchEditorTabDrag,
} from './workbench-editor-tab-drag.js';

const path = 'src/helper.ts';
const drag: WorkbenchEditorTabDrag = {
  token: 'drag-1',
  path,
  sourceGroup: 'primary',
  projectGeneration: 3,
};

describe('workbench editor tab drag', () => {
  test('round trips the internal payload and rejects malformed payloads', () => {
    expect(decodeWorkbenchEditorTabDrag(encodeWorkbenchEditorTabDrag(drag))).toEqual(drag);
    expect(decodeWorkbenchEditorTabDrag('{')).toBeUndefined();
    expect(
      decodeWorkbenchEditorTabDrag(
        JSON.stringify({ ...drag, sourceGroup: 'files', projectGeneration: -1 }),
      ),
    ).toBeUndefined();
  });

  test('accepts only the opposite group while the source tab still belongs to this project', () => {
    const groups = {
      ...createWorkbenchEditorGroups('src/main.ts'),
      primaryTabs: ['src/main.ts', path],
    };
    const payload = decodeWorkbenchEditorTabDrag(encodeWorkbenchEditorTabDrag(drag));

    expect(
      canDropWorkbenchEditorTab(drag, payload, groups, ['src/main.ts', path], 3, 'secondary', true),
    ).toBe(true);
    expect(
      canDropWorkbenchEditorTab(drag, payload, groups, ['src/main.ts', path], 3, 'primary', true),
    ).toBe(false);
    expect(
      canDropWorkbenchEditorTab(
        drag,
        payload,
        groups,
        ['src/main.ts', path],
        3,
        'secondary',
        false,
      ),
    ).toBe(false);
  });

  test('only advertises a second pane when a primary tab can actually move there', () => {
    const onePrimaryTab = createWorkbenchEditorGroups(path);
    const twoPrimaryTabs = {
      ...onePrimaryTab,
      primaryTabs: [path, 'src/main.ts'],
    };

    expect(
      canShowWorkbenchEditorSecondaryDropTarget(drag, onePrimaryTab, [path], 3, true, false),
    ).toBe(false);
    expect(
      canShowWorkbenchEditorSecondaryDropTarget(
        drag,
        twoPrimaryTabs,
        [path, 'src/main.ts'],
        3,
        true,
        false,
      ),
    ).toBe(true);
    expect(
      canShowWorkbenchEditorSecondaryDropTarget(
        drag,
        twoPrimaryTabs,
        [path, 'src/main.ts'],
        3,
        true,
        true,
      ),
    ).toBe(false);
    expect(
      canShowWorkbenchEditorSecondaryDropTarget(
        drag,
        { ...twoPrimaryTabs, secondaryTabs: ['src/side.ts'], secondaryFile: 'src/side.ts' },
        [path, 'src/main.ts', 'src/side.ts'],
        3,
        true,
        false,
      ),
    ).toBe(false);
  });

  test('does not advertise a refused single-tab move but allows last-primary promotion', () => {
    const payload = decodeWorkbenchEditorTabDrag(encodeWorkbenchEditorTabDrag(drag));
    const onePrimaryTab = createWorkbenchEditorGroups(path);
    expect(
      canDropWorkbenchEditorTab(drag, payload, onePrimaryTab, [path], 3, 'secondary', true),
    ).toBe(false);

    const occupiedRight = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups(path),
      'src/side.ts',
      'secondary',
    );
    expect(
      canDropWorkbenchEditorTab(
        drag,
        payload,
        occupiedRight,
        [path, 'src/side.ts'],
        3,
        'secondary',
        true,
      ),
    ).toBe(true);
  });

  test('accepts a secondary tab moving back to primary', () => {
    const groups = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('src/main.ts'),
      path,
      'secondary',
    );
    const secondaryDrag: WorkbenchEditorTabDrag = { ...drag, sourceGroup: 'secondary' };

    expect(
      canDropWorkbenchEditorTab(
        secondaryDrag,
        decodeWorkbenchEditorTabDrag(encodeWorkbenchEditorTabDrag(secondaryDrag)),
        groups,
        ['src/main.ts', path],
        3,
        'primary',
        true,
      ),
    ).toBe(true);
  });

  test('rejects stale payloads, a closed tab, a changed workspace and a tab moved since drag start', () => {
    const groups = {
      ...createWorkbenchEditorGroups('src/main.ts'),
      primaryTabs: ['src/main.ts', path],
    };
    const validPayload = decodeWorkbenchEditorTabDrag(encodeWorkbenchEditorTabDrag(drag));

    expect(
      canDropWorkbenchEditorTab(
        drag,
        { ...drag, token: 'old-token' },
        groups,
        ['src/main.ts', path],
        3,
        'secondary',
        true,
      ),
    ).toBe(false);
    expect(
      canDropWorkbenchEditorTab(drag, validPayload, groups, ['src/main.ts'], 3, 'secondary', true),
    ).toBe(false);
    expect(
      canDropWorkbenchEditorTab(
        drag,
        validPayload,
        groups,
        ['src/main.ts', path],
        4,
        'secondary',
        true,
      ),
    ).toBe(false);

    const moved = requestWorkbenchEditorFile(
      createWorkbenchEditorGroups('src/main.ts'),
      path,
      'secondary',
    );
    expect(
      canDropWorkbenchEditorTab(
        drag,
        validPayload,
        moved,
        ['src/main.ts', path],
        3,
        'secondary',
        true,
      ),
    ).toBe(false);
  });
});
