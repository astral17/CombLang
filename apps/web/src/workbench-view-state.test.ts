import { describe, expect, test } from 'vitest';

import {
  activateWorkbenchBlueprintTool,
  activateWorkbenchTestInspection,
  activateWorkbenchDocument,
  activateWorkbenchMobilePanel,
  activateWorkbenchOutput,
  activateWorkspaceInspection,
  applyWorkbenchSchematicSelection,
  initialWorkbenchViewState,
  transitionWorkbenchProjectActiveFile,
  isEditableDocumentSnapshotCurrent,
  isWorkbenchTestRunSnapshotCurrent,
  reconcileWorkbenchTestRun,
  selectedWorkbenchDockView,
  selectWorkbenchTest,
  testCaseDisplayStatus,
  toggleWorkbenchPanel,
} from './workbench-view-state.js';

describe('workbench view state', () => {
  test('switches editor role for either active-file transition while preserving Test context', () => {
    const testContext = {
      ...initialWorkbenchViewState,
      inspectionContext: { kind: 'test' } as const,
      selectedTest: { runRevision: 7, resultIndex: 2 },
    };
    const sourceToTests = transitionWorkbenchProjectActiveFile(
      testContext,
      'tests/circuit.test.ts',
      'tests/circuit.test.ts',
    );
    expect(sourceToTests).toMatchObject({
      editableDocument: 'tests',
      viewState: { activeDocument: 'tests', inspectionContext: testContext.inspectionContext },
    });

    const testsToSource = transitionWorkbenchProjectActiveFile(
      sourceToTests.viewState,
      'main.ts',
      'tests/circuit.test.ts',
    );
    expect(testsToSource).toMatchObject({
      editableDocument: 'source',
      viewState: { activeDocument: 'source', inspectionContext: testContext.inspectionContext },
    });
    expect(testsToSource.viewState.selectedTest).toEqual({ runRevision: 7, resultIndex: 2 });
  });

  test('reconciles the editor target when returning from Schematic after closing its active file', () => {
    const testContext = {
      ...initialWorkbenchViewState,
      inspectionContext: { kind: 'test' } as const,
      selectedTest: { runRevision: 7, resultIndex: 2 },
    };
    const schematic = { ...testContext, activeDocument: 'schematic' as const };
    const closed = transitionWorkbenchProjectActiveFile(
      schematic,
      'src/neighbor.ts',
      'tests/circuit.test.ts',
      true,
    );
    expect(closed.viewState).toBe(schematic);
    expect(closed.editableDocument).toBe('source');

    const returned = activateWorkbenchDocument(closed.viewState, closed.editableDocument);
    expect(returned).toMatchObject({
      activeDocument: 'source',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 7, resultIndex: 2 },
    });
  });

  test('derives the shared dock tab from bottom view and inspection context', () => {
    expect(selectedWorkbenchDockView(initialWorkbenchViewState)).toBe('live');

    const test = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    expect(selectedWorkbenchDockView(test)).toBe('test');

    const output = activateWorkbenchOutput(test, 'tests');
    expect(selectedWorkbenchDockView(output)).toBe('output');
    expect(selectedWorkbenchDockView(activateWorkspaceInspection(output))).toBe('live');
  });

  test('opens test output below the remembered code document and restores a collapsed dock', () => {
    const hidden = toggleWorkbenchPanel(initialWorkbenchViewState, 'debug');
    const opened = activateWorkbenchOutput(hidden, 'tests');
    expect(opened.activeDocument).toBe('source');
    expect(opened).toMatchObject({
      activeOutput: 'tests',
      bottomView: 'output',
      panels: { debug: true },
    });
    const inspecting = activateWorkspaceInspection(opened);
    expect(inspecting.activeDocument).toBe('source');
    expect(inspecting.bottomView).toBe('inspection');
    expect(activateWorkbenchMobilePanel(opened, 'values').bottomView).toBe('inspection');
  });

  test('opens and closes Blueprint tools without changing debugger or document context', () => {
    const live = {
      ...initialWorkbenchViewState,
      bottomView: 'inspection' as const,
      mobilePanel: 'values' as const,
    };
    const testState = activateWorkbenchOutput(selectWorkbenchTest(live, 12, 1), 'tests');
    const hiddenFiles = toggleWorkbenchPanel(live, 'explorer');
    expect(activateWorkbenchBlueprintTool(hiddenFiles, 'import').panels.explorer).toBe(true);
    for (const state of [live, testState]) {
      for (const tool of ['import', 'export'] as const) {
        const opened = activateWorkbenchBlueprintTool(state, tool);
        expect(opened).toEqual({
          ...state,
          activeBlueprintTool: tool,
          mobilePanel: 'files',
          panels: { ...state.panels, explorer: true },
        });
        expect(activateWorkbenchBlueprintTool(opened, 'closed')).toEqual({
          ...opened,
          activeBlueprintTool: 'closed',
        });
      }
    }
  });

  test('toggles each surrounding panel without replacing the document or test selection', () => {
    const selected = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    for (const panel of ['explorer', 'properties', 'debug'] as const) {
      const collapsed = toggleWorkbenchPanel(selected, panel);
      expect(collapsed.panels[panel]).toBe(false);
      expect(collapsed.activeDocument).toBe(selected.activeDocument);
      expect(collapsed.selectedTest).toBe(selected.selectedTest);
      expect(collapsed.inspectionContext).toBe(selected.inspectionContext);
      expect(toggleWorkbenchPanel(collapsed, panel)).toEqual(selected);
    }
  });

  test('only explicit schematic selection opens Values; refresh preserves panel and Return selects Schematic', () => {
    const inSource = activateWorkbenchDocument(initialWorkbenchViewState, 'source');
    const selected = applyWorkbenchSchematicSelection(inSource, 'explicit', true);
    expect(selected).toMatchObject({
      activeDocument: 'source',
      mobilePanel: 'values',
      inspectionContext: { kind: 'workspace' },
    });

    const returned = activateWorkbenchDocument(selected, 'schematic');
    expect(returned).toMatchObject({
      activeDocument: 'schematic',
      mobilePanel: 'editor',
      inspectionContext: { kind: 'workspace' },
    });
    expect(applyWorkbenchSchematicSelection(returned, 'refresh', true)).toBe(returned);
    expect(applyWorkbenchSchematicSelection(returned, 'clear', false)).toBe(returned);
  });

  test('keeps document navigation and live/test inspection contexts distinct', () => {
    const testContext = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    expect(testContext).toMatchObject({
      activeDocument: 'tests',
      activeOutput: 'tests',
      mobilePanel: 'values',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 12, resultIndex: 1 },
    });

    const source = activateWorkbenchDocument(testContext, 'source');
    expect(source).toMatchObject({
      activeDocument: 'source',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 12, resultIndex: 1 },
    });
    expect(activateWorkbenchBlueprintTool(source, 'import')).toMatchObject({
      activeBlueprintTool: 'import',
      mobilePanel: 'files',
      activeDocument: 'source',
      inspectionContext: { kind: 'test' },
    });
    expect(activateWorkbenchMobilePanel(source, 'files').mobilePanel).toBe('files');
    expect(activateWorkbenchDocument(testContext, 'schematic')).toMatchObject({
      activeDocument: 'schematic',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 12, resultIndex: 1 },
    });
  });

  test('preserves the selected Test inspection through schematic selection and mobile navigation', () => {
    const selected = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    const schematic = activateWorkbenchDocument(selected, 'schematic');
    const network = applyWorkbenchSchematicSelection(schematic, 'explicit', true);
    const source = activateWorkbenchDocument(network, 'source');
    const tests = activateWorkbenchDocument(source, 'tests');

    for (const state of [schematic, network, source, tests]) {
      expect(selectedWorkbenchDockView(state)).toBe('test');
      expect(state.selectedTest).toEqual({ runRevision: 12, resultIndex: 1 });
    }
    expect(network).toMatchObject({ mobilePanel: 'values', inspectionContext: { kind: 'test' } });
    expect(activateWorkbenchMobilePanel(tests, 'editor').inspectionContext).toEqual({
      kind: 'test',
    });
    expect(activateWorkbenchMobilePanel(tests, 'values').inspectionContext).toEqual({
      kind: 'test',
    });

    const live = activateWorkspaceInspection(tests);
    expect(selectedWorkbenchDockView(live)).toBe('live');
    expect(selectedWorkbenchDockView(activateWorkbenchTestInspection(live, 12, 3))).toBe('test');
  });

  test('restores the remembered valid case from Live without changing the current document or panel', () => {
    const selected = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    const live = activateWorkbenchMobilePanel(
      activateWorkbenchDocument(selected, 'source'),
      'files',
    );
    const restored = activateWorkbenchTestInspection(live, 12, 3);

    expect(restored).toMatchObject({
      activeDocument: 'source',
      mobilePanel: 'files',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 12, resultIndex: 1 },
    });
    expect(activateWorkbenchTestInspection(live, 12, 3).activeOutput).toBe(live.activeOutput);
  });

  test('chooses the first actual case when Test is opened without a remembered selection', () => {
    const files = activateWorkbenchMobilePanel(
      activateWorkbenchDocument(initialWorkbenchViewState, 'source'),
      'files',
    );
    expect(activateWorkbenchTestInspection(files, 8, 2)).toMatchObject({
      activeDocument: 'source',
      mobilePanel: 'files',
      inspectionContext: { kind: 'test' },
      selectedTest: { runRevision: 8, resultIndex: 0 },
    });
  });

  test('passive run publication preserves navigation and clears stale or empty selections', () => {
    const selected = selectWorkbenchTest(initialWorkbenchViewState, 12, 1);
    const liveFiles = activateWorkbenchMobilePanel(
      activateWorkbenchDocument(selected, 'source'),
      'files',
    );
    expect(reconcileWorkbenchTestRun(liveFiles, 12, 3)).toBe(liveFiles);

    const stale = reconcileWorkbenchTestRun(liveFiles, 13, 3);
    expect(stale).toMatchObject({
      activeDocument: 'source',
      mobilePanel: 'files',
      inspectionContext: { kind: 'workspace' },
      selectedTest: undefined,
    });

    const empty = reconcileWorkbenchTestRun(selectWorkbenchTest(selected, 12, 1), 13, 0);
    expect(empty).toMatchObject({
      inspectionContext: { kind: 'workspace' },
      selectedTest: undefined,
    });
  });

  test('rejects same-length edits and mismatched editor snapshots', () => {
    const sourceSnapshot = { document: 'source' as const, revision: 4, text: 'let x = 1;' };
    const testSnapshot = { document: 'tests' as const, revision: 9, text: 'test("a", () => {});' };
    expect(isEditableDocumentSnapshotCurrent(sourceSnapshot, sourceSnapshot)).toBe(true);
    expect(
      isEditableDocumentSnapshotCurrent(sourceSnapshot, {
        ...sourceSnapshot,
        text: 'let y = 1;',
      }),
    ).toBe(false);
    expect(
      isEditableDocumentSnapshotCurrent(testSnapshot, {
        ...testSnapshot,
        text: 'test("b", () => {});',
      }),
    ).toBe(false);
    expect(
      isEditableDocumentSnapshotCurrent(sourceSnapshot, {
        ...sourceSnapshot,
        document: 'tests',
      }),
    ).toBe(false);
  });

  test('accepts a run only while both source and test snapshots still match', () => {
    const snapshot = {
      runRevision: 6,
      project: {
        circuitEntry: 'src/main.ts',
        testEntry: 'tests/main.test.ts',
        files: [
          { path: 'src/main.ts', text: 'const output = new Network();' },
          { path: 'lib/helper.ts', text: 'export const value = 1;' },
          { path: 'tests/main.test.ts', text: 'test("case", () => {});' },
        ],
      },
      source: { document: 'source' as const, revision: 3, text: 'const output = new Network();' },
      tests: { document: 'tests' as const, revision: 8, text: 'test("case", () => {});' },
    };
    expect(isWorkbenchTestRunSnapshotCurrent(snapshot, snapshot)).toBe(true);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        tests: { ...snapshot.tests, text: 'test("edit", () => {});' },
      }),
    ).toBe(false);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        source: { ...snapshot.source, revision: 4 },
      }),
    ).toBe(false);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        project: {
          ...snapshot.project,
          files: snapshot.project.files.map((file) =>
            file.path === 'lib/helper.ts' ? { ...file, text: 'export const value = 2;' } : file,
          ),
        },
      }),
    ).toBe(false);
    expect(
      isWorkbenchTestRunSnapshotCurrent(snapshot, {
        ...snapshot,
        project: {
          ...snapshot.project,
          files: snapshot.project.files.map((file) =>
            file.path === 'lib/helper.ts' ? { ...file, path: 'lib/renamed.ts' } : file,
          ),
        },
      }),
    ).toBe(false);
  });

  test('maps only actual test outcomes to result labels', () => {
    expect(testCaseDisplayStatus(undefined)).toBe('pending');
    expect(testCaseDisplayStatus('passed')).toBe('passed');
    expect(testCaseDisplayStatus('failed')).toBe('failed');
    expect(testCaseDisplayStatus('unexpected-status')).toBe('unknown');
  });
});
