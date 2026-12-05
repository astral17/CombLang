import type { SourceProjectSnapshot } from '@comblang/language';

export type WorkbenchDocumentId = 'source' | 'tests' | 'schematic';
export type WorkbenchOutputPanelId = 'tests';
export type WorkbenchBlueprintToolId = 'closed' | 'import' | 'export';
export type WorkbenchCollapsiblePanel = 'explorer' | 'properties' | 'debug';
export type WorkbenchMobilePanelId = 'files' | 'editor' | 'values' | 'output';
export type EditableDocumentId = 'source' | 'tests';

export interface WorkbenchTestSelection {
  readonly runRevision: number;
  readonly resultIndex: number;
}

export type WorkbenchInspectionContext = { readonly kind: 'workspace' } | { readonly kind: 'test' };
export type WorkbenchDockView = 'live' | 'test' | 'output';
export type WorkbenchSchematicSelectionIntent = 'explicit' | 'refresh' | 'clear';

export interface WorkbenchViewState {
  readonly activeDocument: WorkbenchDocumentId;
  readonly activeOutput: WorkbenchOutputPanelId;
  readonly activeBlueprintTool: WorkbenchBlueprintToolId;
  readonly mobilePanel: WorkbenchMobilePanelId;
  readonly inspectionContext: WorkbenchInspectionContext;
  readonly selectedTest: WorkbenchTestSelection | undefined;
  readonly bottomView: 'inspection' | 'output';
  readonly panels: Readonly<Record<WorkbenchCollapsiblePanel, boolean>>;
}

export interface EditableDocumentSnapshot {
  readonly document: EditableDocumentId;
  readonly revision: number;
  readonly text: string;
}

export interface WorkbenchTestRunSnapshot {
  readonly runRevision: number;
  readonly project: SourceProjectSnapshot;
  readonly source: EditableDocumentSnapshot;
  readonly tests: EditableDocumentSnapshot;
}

export type TestCaseDisplayStatus = 'pending' | 'passed' | 'failed' | 'unknown';

export const initialWorkbenchViewState: WorkbenchViewState = {
  activeDocument: 'source',
  activeOutput: 'tests',
  activeBlueprintTool: 'closed',
  mobilePanel: 'editor',
  inspectionContext: { kind: 'workspace' },
  selectedTest: undefined,
  bottomView: 'inspection',
  panels: { explorer: true, properties: true, debug: true },
};

export function transitionWorkbenchProjectActiveFile(
  state: WorkbenchViewState,
  activeFile: string,
  testEntry: string | undefined,
  preserveSchematic = false,
): { readonly viewState: WorkbenchViewState; readonly editableDocument: 'source' | 'tests' } {
  const editableDocument: 'source' | 'tests' =
    testEntry !== undefined && activeFile === testEntry ? 'tests' : 'source';
  return {
    viewState:
      preserveSchematic && state.activeDocument === 'schematic'
        ? state
        : activateWorkbenchDocument(state, editableDocument),
    editableDocument,
  };
}

export function selectedWorkbenchDockView(state: WorkbenchViewState): WorkbenchDockView {
  if (state.bottomView === 'output') return 'output';
  return state.inspectionContext.kind === 'test' ? 'test' : 'live';
}

export function activateWorkbenchDocument(
  state: WorkbenchViewState,
  document: WorkbenchDocumentId,
): WorkbenchViewState {
  return {
    ...state,
    activeDocument: document,
    mobilePanel: 'editor',
  };
}

export function activateWorkbenchOutput(
  state: WorkbenchViewState,
  output: WorkbenchOutputPanelId,
): WorkbenchViewState {
  return {
    ...state,
    activeOutput: output,
    bottomView: 'output',
    panels: { ...state.panels, debug: true },
    mobilePanel: 'output',
  };
}

export function activateWorkbenchBlueprintTool(
  state: WorkbenchViewState,
  tool: WorkbenchBlueprintToolId,
): WorkbenchViewState {
  return {
    ...state,
    activeBlueprintTool: tool,
    mobilePanel: 'files',
    panels: { ...state.panels, explorer: true },
  };
}

export function activateWorkbenchMobilePanel(
  state: WorkbenchViewState,
  panel: WorkbenchMobilePanelId,
): WorkbenchViewState {
  return {
    ...state,
    mobilePanel: panel,
    ...(panel === 'output' ? { bottomView: 'output' as const } : {}),
    ...(panel === 'values' ? { bottomView: 'inspection' as const } : {}),
  };
}

export function toggleWorkbenchPanel(
  state: WorkbenchViewState,
  panel: WorkbenchCollapsiblePanel,
): WorkbenchViewState {
  return { ...state, panels: { ...state.panels, [panel]: !state.panels[panel] } };
}

export function selectWorkbenchTest(
  state: WorkbenchViewState,
  runRevision: number,
  resultIndex: number,
): WorkbenchViewState {
  if (!Number.isSafeInteger(runRevision) || runRevision < 0)
    throw new RangeError('Test run revision must be a non-negative safe integer.');
  if (!Number.isSafeInteger(resultIndex) || resultIndex < 0)
    throw new RangeError('Test result index must be a non-negative safe integer.');
  return {
    ...state,
    activeDocument: 'tests',
    activeOutput: 'tests',
    mobilePanel: 'values',
    inspectionContext: { kind: 'test' },
    selectedTest: { runRevision, resultIndex },
    bottomView: 'inspection',
    panels: { ...state.panels, debug: true },
  };
}

export function activateWorkbenchTestInspection(
  state: WorkbenchViewState,
  runRevision: number,
  resultCount: number,
): WorkbenchViewState {
  const current = reconcileWorkbenchTestRun(state, runRevision, resultCount);
  if (resultCount === 0) return current;
  const resultIndex = current.selectedTest?.resultIndex ?? 0;
  return {
    ...current,
    inspectionContext: { kind: 'test' },
    selectedTest: { runRevision, resultIndex },
    bottomView: 'inspection',
    panels: { ...current.panels, debug: true },
  };
}

export function reconcileWorkbenchTestRun(
  state: WorkbenchViewState,
  runRevision: number,
  resultCount: number,
): WorkbenchViewState {
  if (!Number.isSafeInteger(runRevision) || runRevision < 0)
    throw new RangeError('Test run revision must be a non-negative safe integer.');
  if (!Number.isSafeInteger(resultCount) || resultCount < 0)
    throw new RangeError('Test result count must be a non-negative safe integer.');
  const selected = state.selectedTest;
  if (
    resultCount > 0 &&
    selected !== undefined &&
    selected.runRevision === runRevision &&
    selected.resultIndex < resultCount
  ) {
    return state;
  }
  return clearWorkbenchTestSelection(state);
}

export function clearWorkbenchTestSelection(state: WorkbenchViewState): WorkbenchViewState {
  return {
    ...state,
    selectedTest: undefined,
    ...(state.inspectionContext.kind === 'test'
      ? { inspectionContext: { kind: 'workspace' as const } }
      : {}),
  };
}

export function activateWorkspaceInspection(state: WorkbenchViewState): WorkbenchViewState {
  return {
    ...state,
    inspectionContext: { kind: 'workspace' },
    bottomView: 'inspection',
    panels: { ...state.panels, debug: true },
  };
}

/** Applies only deliberate schematic selection to workbench navigation state. */
export function applyWorkbenchSchematicSelection(
  state: WorkbenchViewState,
  intent: WorkbenchSchematicSelectionIntent,
  hasSelection: boolean,
): WorkbenchViewState {
  if (!hasSelection || intent !== 'explicit') return state;
  return {
    ...state,
    mobilePanel: 'values',
    bottomView: 'inspection',
    panels: { ...state.panels, properties: true, debug: true },
  };
}

export function isEditableDocumentSnapshotCurrent(
  snapshot: EditableDocumentSnapshot,
  current: EditableDocumentSnapshot,
): boolean {
  return (
    snapshot.document === current.document &&
    snapshot.revision === current.revision &&
    snapshot.text === current.text
  );
}

export function isWorkbenchTestRunSnapshotCurrent(
  snapshot: WorkbenchTestRunSnapshot,
  current: WorkbenchTestRunSnapshot,
): boolean {
  return (
    snapshot.runRevision === current.runRevision &&
    isSourceProjectSnapshotCurrent(snapshot.project, current.project) &&
    isEditableDocumentSnapshotCurrent(snapshot.source, current.source) &&
    isEditableDocumentSnapshotCurrent(snapshot.tests, current.tests)
  );
}

function isSourceProjectSnapshotCurrent(
  snapshot: SourceProjectSnapshot,
  current: SourceProjectSnapshot,
): boolean {
  return (
    snapshot.circuitEntry === current.circuitEntry &&
    snapshot.testEntry === current.testEntry &&
    snapshot.files.length === current.files.length &&
    snapshot.files.every(
      (file, index) =>
        file.path === current.files[index]?.path && file.text === current.files[index]?.text,
    )
  );
}

export function testCaseDisplayStatus(status: string | undefined): TestCaseDisplayStatus {
  if (status === undefined) return 'pending';
  if (status === 'passed' || status === 'failed') return status;
  return 'unknown';
}
