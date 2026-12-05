import { describe, expect, test } from 'vitest';

import {
  sameWorkbenchEditorVisibilityIdentity,
  visibleWorkbenchEditorIdentity,
  workbenchEditorVisibilityKey,
  type WorkbenchEditorVisibilityState,
} from './workbench-editor-visibility.js';

const sourceEditor = {};
const testEditor = {};
const secondaryEditor = {};

function state(): WorkbenchEditorVisibilityState {
  return {
    desktop: true,
    activeDocument: 'source',
    sidecarKind: 'editor',
    primaryFile: 'src/main.ts',
    secondaryFile: 'src/helper-b.ts',
    revision: 4,
    source: { path: 'src/main.ts', editor: sourceEditor, generation: 3 },
    tests: { path: 'tests/circuit.test.ts', editor: testEditor, generation: 2 },
    secondary: { path: 'src/helper-b.ts', editor: secondaryEditor, generation: 7 },
  };
}

describe('visible workbench editor identity', () => {
  test('requires the selected primary tab and its active mounted editor', () => {
    const current = state();
    expect(visibleWorkbenchEditorIdentity('src/main.ts', sourceEditor, current)).toMatchObject({
      group: 'primary',
      pane: 'source',
      generation: 3,
      revision: 4,
    });
    expect(visibleWorkbenchEditorIdentity('tests/circuit.test.ts', testEditor, current)).toBe(
      undefined,
    );
    expect(visibleWorkbenchEditorIdentity('src/main.ts', {}, current)).toBeUndefined();
  });

  test('requires the selected secondary tab, visible editor sidecar, and current owner', () => {
    const current = state();
    const visible = visibleWorkbenchEditorIdentity('src/helper-b.ts', secondaryEditor, current);
    expect(visible).toMatchObject({
      group: 'secondary',
      pane: 'secondary',
      generation: 7,
      revision: 4,
    });
    expect(visibleWorkbenchEditorIdentity('src/helper-a.ts', {}, current)).toBeUndefined();
    expect(
      visibleWorkbenchEditorIdentity('src/helper-b.ts', secondaryEditor, {
        ...current,
        sidecarKind: 'schematic',
      }),
    ).toBeUndefined();
  });

  test('invalidates pending identities after selection changes or an editor is recreated', () => {
    const current = state();
    const pending = visibleWorkbenchEditorIdentity('src/helper-b.ts', secondaryEditor, current);
    expect(pending).toBeDefined();
    const changedEditor = {};
    const changedSelection = visibleWorkbenchEditorIdentity('src/helper-a.ts', changedEditor, {
      ...current,
      secondaryFile: 'src/helper-a.ts',
      secondary: { path: 'src/helper-a.ts', editor: changedEditor, generation: 8 },
      revision: 5,
    });
    expect(changedSelection).toBeDefined();
    expect(sameWorkbenchEditorVisibilityIdentity(pending!, changedSelection!)).toBe(false);

    const recreatedEditor = {};
    const recreated = visibleWorkbenchEditorIdentity('src/helper-b.ts', recreatedEditor, {
      ...current,
      secondary: { path: 'src/helper-b.ts', editor: recreatedEditor, generation: 8 },
      revision: 5,
    });
    expect(recreated).toBeDefined();
    expect(sameWorkbenchEditorVisibilityIdentity(pending!, recreated!)).toBe(false);
  });

  test('changes the visibility key when a selected path or mounted editor generation changes', () => {
    const original = state();
    expect(workbenchEditorVisibilityKey(original)).not.toBe(
      workbenchEditorVisibilityKey({ ...original, secondaryFile: 'src/helper-a.ts' }),
    );
    expect(workbenchEditorVisibilityKey(original)).not.toBe(
      workbenchEditorVisibilityKey({
        ...original,
        secondary: { ...original.secondary, generation: original.secondary.generation + 1 },
      }),
    );
  });
});
