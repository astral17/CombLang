import { describe, expect, test } from 'vitest';

import {
  createWorkbenchEditorGroups,
  restoreWorkbenchEditorGroups,
  requestWorkbenchEditorFile,
} from './workbench-editor-groups.js';
import { createWorkbenchProject, type WorkbenchProjectState } from './workbench-project.js';
import {
  createWorkbenchEditorApplicationFile,
  moveWorkbenchEditorApplicationFile,
  replaceWorkbenchEditorApplicationFile,
  selectWorkbenchEditorApplicationFile,
  serializeWorkbenchEditorApplication,
  type WorkbenchEditorApplicationState,
  type WorkbenchEditorMountDraft,
} from './workbench-editor-application.js';
import { visibleWorkbenchEditorIdentity } from './workbench-editor-visibility.js';

const circuitPath = 'src/main.ts';
const helperPath = 'src/helper.ts';
const otherPath = 'src/other.ts';
const testPath = 'tests/circuit.test.ts';
const generatedCircuit = 'const generated = true;\nexport { generated };';

function makeProject(activeFile = circuitPath): WorkbenchProjectState {
  const result = createWorkbenchProject(
    {
      files: [
        { path: circuitPath, text: 'const circuit = 1;' },
        { path: helperPath, text: 'export const helper = 1;' },
        { path: otherPath, text: 'export const other = 1;' },
        { path: testPath, text: 'test("kept", () => {});' },
      ],
      circuitEntry: circuitPath,
      testEntry: testPath,
    },
    activeFile,
  );
  if (!result.ok) throw new Error(result.message);
  return result.project;
}

function makeState(
  activeFile: string,
  secondaryPath: string | undefined,
  drafts: Readonly<Record<string, { text: string; anchor: number; head: number }>>,
): WorkbenchEditorApplicationState {
  let groups = createWorkbenchEditorGroups(activeFile);
  if (secondaryPath !== undefined)
    groups = requestWorkbenchEditorFile(groups, secondaryPath, 'secondary');
  const sourcePath = activeFile === testPath ? circuitPath : activeFile;
  const draftFor = (path: string) =>
    drafts[path] ?? { text: `snapshot:${path}`, anchor: 0, head: 0 };
  const sourceDraft = draftFor(sourcePath);
  const testDraft = draftFor(testPath);
  const mounts: WorkbenchEditorMountDraft[] = [
    {
      kind: 'source',
      path: sourcePath,
      text: sourceDraft.text,
      selection: { anchor: sourceDraft.anchor, head: sourceDraft.head },
    },
    {
      kind: 'tests',
      path: testPath,
      text: testDraft.text,
      selection: { anchor: testDraft.anchor, head: testDraft.head },
    },
  ];
  if (secondaryPath !== undefined && secondaryPath !== sourcePath && secondaryPath !== testPath) {
    const secondaryDraft = draftFor(secondaryPath);
    mounts.push({
      kind: 'secondary',
      path: secondaryPath,
      text: secondaryDraft.text,
      selection: { anchor: secondaryDraft.anchor, head: secondaryDraft.head },
    });
  }
  return { project: makeProject(activeFile), groups, mounts };
}

function fileText(project: WorkbenchProjectState, path: string): string | undefined {
  return project.snapshot.files.find((file) => file.path === path)?.text;
}

function exportedFiles(state: WorkbenchEditorApplicationState): Record<string, string> {
  const serialized = serializeWorkbenchEditorApplication(state);
  if (!serialized.ok) throw new Error(serialized.message);
  const document = JSON.parse(serialized.text) as {
    snapshot: { files: { path: string; text: string }[] };
  };
  return Object.fromEntries(document.snapshot.files.map(({ path, text }) => [path, text]));
}

describe('workbench editor application transitions', () => {
  test('restored secondary selection remains the editor owner for edits and export', () => {
    const base = makeState(helperPath, undefined, {
      [helperPath]: { text: 'export const primaryDraft = 2;', anchor: 4, head: 12 },
      [testPath]: { text: 'test("restored", () => {});', anchor: 3, head: 11 },
    });
    const groups = restoreWorkbenchEditorGroups(
      base.groups,
      [helperPath, circuitPath, otherPath, testPath],
      {
        primaryTabs: [helperPath],
        primaryFile: helperPath,
        secondaryTabs: [circuitPath, otherPath],
        secondaryFile: otherPath,
      },
    );
    const restored = { ...base, groups };

    const selected = selectWorkbenchEditorApplicationFile(restored, otherPath, 'secondary');
    expect(selected.ok).toBe(true);
    if (!selected.ok) return;
    expect(selected.state.mounts).toMatchObject([
      { kind: 'source', path: helperPath, text: 'export const primaryDraft = 2;' },
      { kind: 'tests', path: testPath, text: 'test("restored", () => {});' },
      { kind: 'secondary', path: otherPath, text: 'export const other = 1;' },
    ]);

    const edited = replaceWorkbenchEditorApplicationFile(
      selected.state,
      otherPath,
      'export const restoredSecondary = true;',
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.owner).toMatchObject({
      kind: 'secondary',
      path: otherPath,
      text: 'export const restoredSecondary = true;',
    });
    expect(exportedFiles(edited.state)).toMatchObject({
      [helperPath]: 'export const primaryDraft = 2;',
      [otherPath]: 'export const restoredSecondary = true;',
      [testPath]: 'test("restored", () => {});',
    });
  });

  test('moves an edited file between groups with its text and caret and keeps one exported snapshot', () => {
    let state = makeState(helperPath, circuitPath, {
      [helperPath]: { text: 'export const helperDraft = 2;', anchor: 8, head: 13 },
      [circuitPath]: { text: 'const circuitDraft = 3;', anchor: 6, head: 10 },
      [testPath]: { text: 'test("preserved", () => {});', anchor: 5, head: 12 },
    });
    state = {
      ...state,
      groups: requestWorkbenchEditorFile(state.groups, otherPath, 'secondary'),
    };

    const toPrimary = moveWorkbenchEditorApplicationFile(state, circuitPath, 'primary');
    expect(toPrimary.ok).toBe(true);
    if (!toPrimary.ok) return;
    expect(toPrimary.state.project.activeFile).toBe(circuitPath);
    expect(toPrimary.state.groups).toMatchObject({
      primaryTabs: [helperPath, circuitPath],
      primaryFile: circuitPath,
      secondaryTabs: [otherPath],
      secondaryFile: otherPath,
    });
    expect(toPrimary.state.mounts).toMatchObject([
      {
        kind: 'source',
        path: circuitPath,
        text: 'const circuitDraft = 3;',
        selection: { anchor: 6, head: 10 },
      },
      {
        kind: 'tests',
        path: testPath,
        text: 'test("preserved", () => {});',
        selection: { anchor: 5, head: 12 },
      },
      { kind: 'secondary', path: otherPath },
    ]);

    const toSecondary = moveWorkbenchEditorApplicationFile(
      toPrimary.state,
      circuitPath,
      'secondary',
    );
    expect(toSecondary.ok).toBe(true);
    if (!toSecondary.ok) return;
    expect(toSecondary.state.project.activeFile).toBe(helperPath);
    expect(toSecondary.state.groups).toMatchObject({
      primaryFile: helperPath,
      secondaryTabs: [otherPath, circuitPath],
      secondaryFile: circuitPath,
    });
    expect(toSecondary.state.mounts).toMatchObject([
      {
        kind: 'source',
        path: helperPath,
        text: 'export const helperDraft = 2;',
      },
      {
        kind: 'tests',
        path: testPath,
        text: 'test("preserved", () => {});',
        selection: { anchor: 5, head: 12 },
      },
      {
        kind: 'secondary',
        path: circuitPath,
        text: 'const circuitDraft = 3;',
        selection: { anchor: 6, head: 10 },
      },
    ]);
    expect(fileText(toSecondary.state.project, circuitPath)).toBe('const circuitDraft = 3;');
    expect(fileText(toSecondary.state.project, helperPath)).toBe('export const helperDraft = 2;');
    expect(exportedFiles(toSecondary.state)).toMatchObject({
      [circuitPath]: 'const circuitDraft = 3;',
      [helperPath]: 'export const helperDraft = 2;',
      [testPath]: 'test("preserved", () => {});',
    });

    const applied = replaceWorkbenchEditorApplicationFile(
      toSecondary.state,
      circuitPath,
      generatedCircuit,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.owner).toMatchObject({
      kind: 'secondary',
      path: circuitPath,
      text: generatedCircuit,
      selection: { anchor: 6, head: 10 },
    });
    expect(exportedFiles(applied.state)[circuitPath]).toBe(generatedCircuit);
  });

  test('selects a background secondary through the application transition and applies blueprint to that owner', () => {
    let state = makeState(helperPath, otherPath, {
      [helperPath]: { text: 'const primaryDraft = 2;', anchor: 4, head: 12 },
      [otherPath]: { text: 'const rightB = 3;', anchor: 5, head: 12 },
      [testPath]: { text: 'test("preserved", () => {});', anchor: 3, head: 9 },
    });
    state = {
      ...state,
      groups: requestWorkbenchEditorFile(state.groups, circuitPath, 'secondary'),
    };
    state = {
      ...state,
      groups: requestWorkbenchEditorFile(state.groups, otherPath, 'secondary'),
    };

    const selected = selectWorkbenchEditorApplicationFile(state, circuitPath, 'primary');
    expect(selected.ok).toBe(true);
    if (!selected.ok) return;
    expect(selected.state.groups).toMatchObject({
      primaryFile: helperPath,
      secondaryTabs: [otherPath, circuitPath],
      secondaryFile: circuitPath,
      focusedGroup: 'secondary',
    });
    expect(selected.state.mounts).toMatchObject([
      {
        kind: 'source',
        path: helperPath,
        text: 'const primaryDraft = 2;',
        selection: { anchor: 4, head: 12 },
      },
      {
        kind: 'tests',
        path: testPath,
        text: 'test("preserved", () => {});',
        selection: { anchor: 3, head: 9 },
      },
      { kind: 'secondary', path: circuitPath, text: 'const circuit = 1;' },
    ]);

    const applied = replaceWorkbenchEditorApplicationFile(
      selected.state,
      circuitPath,
      generatedCircuit,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.owner).toMatchObject({
      kind: 'secondary',
      path: circuitPath,
      text: generatedCircuit,
    });
    const mountedEditor = {};
    expect(
      visibleWorkbenchEditorIdentity(circuitPath, mountedEditor, {
        desktop: true,
        activeDocument: 'source',
        sidecarKind: 'editor',
        primaryFile: helperPath,
        secondaryFile: circuitPath,
        revision: 1,
        source: { path: helperPath, editor: {}, generation: 3 },
        tests: { path: testPath, editor: {}, generation: 2 },
        secondary: { path: circuitPath, editor: mountedEditor, generation: 4 },
      }),
    ).toMatchObject({ group: 'secondary', pane: 'secondary', path: circuitPath });
    expect(applied.owner?.text).toBe(generatedCircuit);
    expect(exportedFiles(applied.state)[circuitPath]).toBe(generatedCircuit);
    expect(exportedFiles(applied.state)[helperPath]).toBe('const primaryDraft = 2;');
  });

  test('blueprint replacement updates a circuit file in the primary source editor and export', () => {
    const state = makeState(circuitPath, testPath, {
      [circuitPath]: { text: 'const oldDraft = true;', anchor: 5, head: 8 },
      [testPath]: { text: 'test("unsaved", () => {});', anchor: 7, head: 12 },
    });

    const result = replaceWorkbenchEditorApplicationFile(state, circuitPath, generatedCircuit);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(fileText(result.state.project, circuitPath)).toBe(generatedCircuit);
    expect(result.owner).toMatchObject({
      kind: 'source',
      path: circuitPath,
      text: generatedCircuit,
      selection: { anchor: 5, head: 8 },
    });
    expect(result.state.mounts.find((mount) => mount.path === testPath)).toMatchObject({
      text: 'test("unsaved", () => {});',
      selection: { anchor: 7, head: 12 },
    });
    expect(exportedFiles(result.state)).toMatchObject({
      [circuitPath]: generatedCircuit,
      [testPath]: 'test("unsaved", () => {});',
    });
  });

  test('blueprint replacement updates a circuit file shown in the reused source host beside Tests', () => {
    const state = makeState(testPath, circuitPath, {
      [circuitPath]: { text: 'const visibleCircuitDraft = true;', anchor: 4, head: 11 },
      [testPath]: { text: 'test("visible tests", () => {});', anchor: 3, head: 9 },
    });

    const result = replaceWorkbenchEditorApplicationFile(state, circuitPath, generatedCircuit);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.groups).toMatchObject({
      primaryFile: testPath,
      secondaryFile: circuitPath,
    });
    expect(fileText(result.state.project, circuitPath)).toBe(generatedCircuit);
    expect(result.owner).toMatchObject({
      kind: 'source',
      path: circuitPath,
      text: generatedCircuit,
      selection: { anchor: 4, head: 11 },
    });
    expect(result.state.mounts.find((mount) => mount.path === testPath)).toMatchObject({
      kind: 'tests',
      text: 'test("visible tests", () => {});',
      selection: { anchor: 3, head: 9 },
    });
    expect(exportedFiles(result.state)).toMatchObject({
      [circuitPath]: generatedCircuit,
      [testPath]: 'test("visible tests", () => {});',
    });
  });

  test('blueprint replacement updates a generic secondary editor and export', () => {
    const state = makeState(helperPath, circuitPath, {
      [helperPath]: { text: 'export const helper = 2;', anchor: 3, head: 8 },
      [circuitPath]: { text: 'const genericSecondaryDraft = true;', anchor: 6, head: 10 },
      [testPath]: { text: 'test("stable", () => {});', anchor: 2, head: 6 },
    });

    const result = replaceWorkbenchEditorApplicationFile(state, circuitPath, generatedCircuit);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.owner).toMatchObject({
      kind: 'secondary',
      path: circuitPath,
      text: generatedCircuit,
      selection: { anchor: 6, head: 10 },
    });
    expect(result.state.mounts.find((mount) => mount.path === helperPath)).toMatchObject({
      text: 'export const helper = 2;',
      selection: { anchor: 3, head: 8 },
    });
    expect(exportedFiles(result.state)).toMatchObject({
      [circuitPath]: generatedCircuit,
      [helperPath]: 'export const helper = 2;',
      [testPath]: 'test("stable", () => {});',
    });
  });

  test('creating a file beside a plain primary keeps the secondary owner and exports all drafts', () => {
    const state = makeState(circuitPath, helperPath, {
      [circuitPath]: { text: 'const unsavedCircuit = 2;', anchor: 5, head: 9 },
      [helperPath]: { text: 'export const unsavedHelper = 3;', anchor: 4, head: 10 },
      [testPath]: { text: 'test("unsaved", () => {});', anchor: 3, head: 7 },
    });

    const result = createWorkbenchEditorApplicationFile(state, 'src/new-file.ts');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.project.activeFile).toBe('src/new-file.ts');
    expect(result.state.groups).toMatchObject({
      primaryFile: 'src/new-file.ts',
      secondaryFile: helperPath,
      focusedGroup: 'primary',
    });
    expect(result.state.mounts).toMatchObject([
      { kind: 'source', path: 'src/new-file.ts', text: '', selection: { anchor: 0, head: 0 } },
      { kind: 'tests', path: testPath, text: 'test("unsaved", () => {});' },
      {
        kind: 'secondary',
        path: helperPath,
        text: 'export const unsavedHelper = 3;',
        selection: { anchor: 4, head: 10 },
      },
    ]);
    expect(exportedFiles(result.state)).toMatchObject({
      [circuitPath]: 'const unsavedCircuit = 2;',
      [helperPath]: 'export const unsavedHelper = 3;',
      [testPath]: 'test("unsaved", () => {});',
      'src/new-file.ts': '',
    });
  });

  test('creating a file with Tests primary moves the circuit draft into the surviving secondary owner', () => {
    const state = makeState(testPath, circuitPath, {
      [circuitPath]: { text: 'const circuitDraft = 4;', anchor: 6, head: 10 },
      [testPath]: { text: 'test("primary", () => {});', anchor: 4, head: 13 },
    });

    const result = createWorkbenchEditorApplicationFile(state, 'src/new-file.ts');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.project.activeFile).toBe('src/new-file.ts');
    expect(result.state.groups).toMatchObject({
      primaryFile: 'src/new-file.ts',
      secondaryFile: circuitPath,
      focusedGroup: 'primary',
    });
    expect(result.state.mounts).toMatchObject([
      { kind: 'source', path: 'src/new-file.ts', text: '' },
      {
        kind: 'tests',
        path: testPath,
        text: 'test("primary", () => {});',
        selection: { anchor: 4, head: 13 },
      },
      {
        kind: 'secondary',
        path: circuitPath,
        text: 'const circuitDraft = 4;',
        selection: { anchor: 6, head: 10 },
      },
    ]);
    expect(exportedFiles(result.state)).toMatchObject({
      [circuitPath]: 'const circuitDraft = 4;',
      [testPath]: 'test("primary", () => {});',
      'src/new-file.ts': '',
    });
  });
});
