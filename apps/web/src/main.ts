import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { FactorioBlueprintJson } from '@comblang/compiler/blueprint-json';
import { signal, type SignalId, type SignalType } from '@comblang/factorio';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import { offsetToPosition, sourceFileId, sourceSpan, type Diagnostic } from '@comblang/shared';
import type { SourceParameterOverride } from '@comblang/runtime/source-parameter-binding';

import { blueprintJsonForArtifact } from './blueprint-demo.js';
import {
  blueprintExportRequest,
  selectBlueprintPanel,
  blueprintCopyIsCurrent,
  type BlueprintPanelView,
} from './blueprint-panel.js';
import './blueprint-schema-catalog.js';
import { builtinPrototypeAsset, fetchBuiltinPrototypeAsset } from './builtin-prototype-asset.js';
import {
  codeMirrorInputPolicy,
  createSourceEditor,
  type SourceEditor,
  type SourceEditorKind,
} from './code-editor.js';
import {
  EditorInputDiagnosticRecorder,
  serializeEditorInputDiagnosticTrace,
  type EditorInputDiagnosticEditorInfo,
  type EditorInputDiagnosticRole,
} from './editor-input-diagnostics.js';
import { CompilerWorkerProgressTracker } from './compiler-worker-progress.js';
import {
  COMPILER_WORKER_BOOTSTRAP_TIMEOUT_MS,
  CompilerWorkerScheduler,
  compilerWorkerBootstrapTimeoutReason,
} from './compiler-worker-scheduler.js';
import { registerOfflineSupport, warmOfflineCache } from './offline.js';
import {
  browserPrototypeProfileStore,
  type StoredPrototypeProfile,
} from './prototype-profile-store.js';
import { rollbackPrototypeProfile } from './prototype-profile-transition.js';
import {
  PROFILE_SELECTION_KEY,
  resolvePrototypeProfileSelection,
} from './prototype-profile-selection.js';
import { loadSourceDraft, saveSourceDraft, type SourceDraftStorage } from './source-draft.js';
import { formatSourceDiagnostic, sourcePreviewDiagnostic } from './source-diagnostics.js';
import { sourceNavigationRange, testFailureRange } from './source-navigation.js';
import { inspectPlacementOrigin } from './circuit-schematic-placement.js';
import {
  bindPlacementEditControls,
  createPlacementEditController,
  type PlacementEditController,
  type PlacementEditControllerState,
} from './placement-edit.js';
import {
  sourceCircuitSummary,
  SourceSimulationController,
  type CircuitTimelineSample,
  type SourceCircuitSummary,
} from './source-demo.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import type { CircuitSchematicView } from './circuit-schematic-view-contract.js';
import { createPhysicalBlueprintSchematicView } from './physical-blueprint-schematic-view.js';
import { createCircuitSchematicLiveView } from './circuit-schematic-live-view.js';
import { createSourceSchematicChooserView } from './source-schematic-chooser-view.js';
import { isSourceOriginLookupCurrent } from './source-schematic-navigation.js';
import { renderSchematicPortWindow } from './circuit-schematic-inspector.js';
import {
  isCircuitSchematicCurrent,
  type CircuitSchematicIdentity,
} from './circuit-schematic-freshness.js';
import type { SchematicNode } from './circuit-schematic-data.js';
import {
  BlueprintImportSession,
  type BlueprintImportSnapshot,
} from './blueprint-import-session.js';
import { blueprintImportDocumentFormat } from './blueprint-import.js';
import {
  renderBlueprintImportPanel,
  selectBlueprintImportPanel,
} from './blueprint-import-panel.js';
import { ParameterPanel } from './parameter-panel.js';
import { loadTestDraft, saveTestDraft } from './test-draft.js';
import { TestTracePanel } from './test-trace-panel.js';
import {
  activateWorkbenchTestInspection,
  activateWorkbenchDocument,
  activateWorkbenchMobilePanel,
  activateWorkbenchOutput,
  activateWorkspaceInspection,
  applyWorkbenchSchematicSelection,
  clearWorkbenchTestSelection,
  initialWorkbenchViewState,
  isEditableDocumentSnapshotCurrent,
  isWorkbenchTestRunSnapshotCurrent,
  reconcileWorkbenchTestRun,
  selectWorkbenchTest,
  testCaseDisplayStatus,
  toggleWorkbenchPanel,
  type EditableDocumentSnapshot,
  type WorkbenchDocumentId,
  type WorkbenchCollapsiblePanel,
  type WorkbenchMobilePanelId,
  type WorkbenchOutputPanelId,
  type WorkbenchTestRunSnapshot,
} from './workbench-view-state.js';
import type {
  TestWorkerBindRequest,
  TestWorkerRequest,
  TestWorkerResponse,
  TestWorkerSourceRequest,
  TestWorkerTestedResponse,
} from './test-worker-protocol.js';
import {
  shouldTerminateTestRunForInvalidation,
  TestBindingController,
  type TestBindingRunSnapshot,
} from './test-binding-controller.js';
import {
  buildDetailTimeline,
  buildOverviewTimeline,
  displayNetworkName,
  signalLabel,
} from './timeline-view.js';
import { liveValuesSnapshot } from './live-values-view.js';
import {
  clampWorkbenchPanelDimension,
  workbenchPanelDimensionBounds,
  type ResizableWorkbenchPanel,
} from './workbench-panel-resize.js';
import type {
  BrowserPrototypeProfile,
  CompilerWorkerBindRequest,
  CompilerWorkerImportRequest,
  CompilerWorkerMessageRequest,
  CompilerWorkerMessageResponse,
  CompilerWorkerRequest,
} from './worker-protocol.js';
import './styles.css';

const sampleSource = `const SIGNAL_A = Signal("virtual", "signal-A");

function Scale(input: Readonly<Network>): Network {
  const factor = 2 + 3;
  const scaled = input * factor;
  return scaled + 1;
}

function Bias(input: Readonly<Network>): Network {
  const bias = 10 / 2;
  return input + bias;
}

function Gate(input: Readonly<Network>, threshold: Readonly<Network>): DeciderCombinator {
  return IF(input[SIGNAL_A] > threshold[SIGNAL_A], input[SIGNAL_A]);
}

const input = new Network<R>();
const middle = Scale(input);
const biased = Bias(middle);
const threshold = new Network();
threshold += CC(40 * SIGNAL_A).at(0.5, 2.5, 4);
const output = new Network();
const mirror = new Network();
Gate(biased, threshold).to(output, mirror);
`;

const sampleTests = `const SIGNAL_A = Signal("virtual", "signal-A");

test("gate opens above the threshold", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("input"), network("output"));
  drive(network("input"), [[SIGNAL_A, 7]]);
  tick(5);
  expectSignal(network("output"), SIGNAL_A).toBe(41);
});

test("gate stays closed below the threshold", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("input"), network("output"));
  drive(network("input"), [[SIGNAL_A, 2]]);
  tick(5);
  expectSignal(network("output"), SIGNAL_A).toBe(0);
});
`;

function tabDraftStorage(): SourceDraftStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

const draftStorage = tabDraftStorage();
const initialSource = loadSourceDraft(draftStorage) ?? sampleSource;
const initialTests = loadTestDraft(draftStorage) ?? sampleTests;

function requiredElement<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);
  if (element === null) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

const sourceHost = requiredElement<HTMLElement>('#source-editor');
const workbenchShell = requiredElement<HTMLElement>('#workbench-shell');
const documentPanels: Readonly<Record<WorkbenchDocumentId, HTMLElement>> = {
  source: requiredElement<HTMLElement>('#source-document'),
  tests: requiredElement<HTMLElement>('#tests-document'),
  schematic: requiredElement<HTMLElement>('#schematic-document'),
};
const outputPanels: Readonly<Record<WorkbenchOutputPanelId, HTMLElement>> = {
  tests: requiredElement<HTMLElement>('#test-output-view'),
  'blueprint-import': requiredElement<HTMLElement>('#blueprint-import-view'),
  'blueprint-export': requiredElement<HTMLElement>('#blueprint-document'),
};
const outputDock = requiredElement<HTMLElement>('.output-dock');
const outputTabs = requiredElement<HTMLElement>('.dock-tabs');
const testStopButton = requiredElement<HTMLButtonElement>('#test-stop');
const inspectorViews = {
  workspace: requiredElement<HTMLElement>('#live-inspector'),
  test: requiredElement<HTMLElement>('#test-inspector'),
};
const inspectorContext = requiredElement<HTMLOutputElement>('#inspector-context');
const inspectorTestTab = requiredElement<HTMLButtonElement>('#inspector-test-tab');
const inspectorTabs = requiredElement<HTMLElement>('.inspector-tabs');
const propertiesPanel = requiredElement<HTMLElement>('#properties-panel');
const inspectorPanel = requiredElement<HTMLElement>('#inspector-panel');
const explorerPanel = requiredElement<HTMLElement>('#explorer-panel');
const debugWorkspace = requiredElement<HTMLElement>('#debug-workspace');
const debugWorkspaceHeader = requiredElement<HTMLElement>('#debug-workspace-header');
const debugWorkspaceContent = requiredElement<HTMLElement>('#debug-workspace-content');
const debugWorkspaceContext = requiredElement<HTMLElement>('.debug-workspace-context');
const debugWorkspaceOutputControls = requiredElement<HTMLElement>(
  '.debug-workspace-output-controls',
);
const testExplorerStatus = requiredElement<HTMLOutputElement>('#test-explorer-status');
const testExplorerEmpty = requiredElement<HTMLParagraphElement>('#test-explorer-empty');
const testExplorerList = requiredElement<HTMLElement>('#test-explorer-list');
const editorMode = requiredElement<HTMLButtonElement>('#editor-mode');
const editorLabel = requiredElement<HTMLElement>('#editor-label');
const editorInputDiagnosticsToggle = requiredElement<HTMLButtonElement>(
  '#editor-input-diagnostics-toggle',
);
const editorInputDiagnosticsClear = requiredElement<HTMLButtonElement>(
  '#editor-input-diagnostics-clear',
);
const editorInputDiagnosticsCopy = requiredElement<HTMLButtonElement>(
  '#editor-input-diagnostics-copy',
);
const editorInputDiagnosticsStatus = requiredElement<HTMLOutputElement>(
  '#editor-input-diagnostics-status',
);
const findInSchematic = requiredElement<HTMLButtonElement>('#find-in-schematic');
const findInSchematicStatus = requiredElement<HTMLOutputElement>('#find-in-schematic-status');
const status = requiredElement<HTMLOutputElement>('#status');
const proof = requiredElement<HTMLElement>('.proof');
const proofTitle = requiredElement<HTMLHeadingElement>('#proof-title');
const proofDescription = requiredElement<HTMLParagraphElement>('#proof-description');
const proofCombinators = requiredElement<HTMLElement>('#proof-combinators');
const proofAttachments = requiredElement<HTMLElement>('#proof-attachments');
const proofStages = requiredElement<HTMLElement>('#proof-stages');
const proofFeedback = requiredElement<HTMLElement>('#proof-feedback');
const proofLatency = requiredElement<HTMLElement>('#proof-latency');
const proofFolds = requiredElement<HTMLElement>('#proof-folds');
const waveform = requiredElement<HTMLElement>('#waveform');
const waveformNetwork = requiredElement<HTMLSelectElement>('#waveform-network');
const waveformViewLabel = requiredElement<HTMLElement>('#waveform-view-label');
const liveValuesTab = requiredElement<HTMLButtonElement>('#live-values-tab');
const liveHistoryTab = requiredElement<HTMLButtonElement>('#live-history-tab');
const liveValuesView = requiredElement<HTMLElement>('#live-values-view');
const liveHistoryView = requiredElement<HTMLElement>('#live-history-view');
const liveValuesSnapshotElement = requiredElement<HTMLElement>('#live-values-snapshot');
const liveValuesStatus = requiredElement<HTMLOutputElement>('#live-values-status');
const liveValuesTable = requiredElement<HTMLElement>('#live-values-table');
const selectedNetworkEmpty = requiredElement<HTMLElement>('#selected-network-empty');
const simulationStatus = requiredElement<HTMLOutputElement>('#simulation-status');
const simulationReset = requiredElement<HTMLButtonElement>('#simulation-reset');
const simulationPlay = requiredElement<HTMLButtonElement>('#simulation-play');
const simulationStep = requiredElement<HTMLButtonElement>('#simulation-step');
const simulationTick = requiredElement<HTMLInputElement>('#simulation-tick');
const simulationSelectTick = requiredElement<HTMLButtonElement>('#simulation-select-tick');
const simulationStepCount = requiredElement<HTMLInputElement>('#simulation-step-count');
const simulationRun = requiredElement<HTMLButtonElement>('#simulation-run');
const timelineWindow = requiredElement<HTMLInputElement>('#timeline-window');
const stateEditor = requiredElement<HTMLFormElement>('#state-editor');
const stateEditorDetails = requiredElement<HTMLDetailsElement>('#state-editor-details');
const stateNetwork = requiredElement<HTMLSelectElement>('#state-network');
const stateSignalType = requiredElement<HTMLSelectElement>('#state-signal-type');
const stateSignalName = requiredElement<HTMLInputElement>('#state-signal-name');
const stateSignalQuality = requiredElement<HTMLInputElement>('#state-signal-quality');
const stateSignalValue = requiredElement<HTMLInputElement>('#state-signal-value');
const stateRemoveSignal = requiredElement<HTMLButtonElement>('#state-remove-signal');
const stateClearNetwork = requiredElement<HTMLButtonElement>('#state-clear-network');
const stateStatus = requiredElement<HTMLOutputElement>('#state-status');
const instancePaths = requiredElement<HTMLElement>('#instance-paths');
const networkColors = requiredElement<HTMLElement>('#network-colors');
const blueprintStatus = requiredElement<HTMLOutputElement>('#blueprint-status');
const blueprintResult = requiredElement<HTMLPreElement>('#blueprint-result');
const copyBlueprint = requiredElement<HTMLButtonElement>('#copy-blueprint');
const includeNumericParameters = requiredElement<HTMLInputElement>('#blueprint-parameters');
const schematicSelectionPanel = requiredElement<HTMLElement>('#schematic-selection-details');
const schematicSelectionTitle = requiredElement<HTMLHeadingElement>('#schematic-selection-title');
const schematicSelectionFields = requiredElement<HTMLElement>('#schematic-selection-fields');
const schematicNetworkParticipants = requiredElement<HTMLElement>(
  '#schematic-network-participants',
);
const schematicNetworkParticipantCount = requiredElement<HTMLOutputElement>(
  '#schematic-network-participant-count',
);
const schematicNetworkParticipantList = requiredElement<HTMLUListElement>(
  '#schematic-network-participant-list',
);
const schematicNetworkParticipantPrevious = requiredElement<HTMLButtonElement>(
  '#schematic-network-participant-prev',
);
const schematicNetworkParticipantNext = requiredElement<HTMLButtonElement>(
  '#schematic-network-participant-next',
);
const schematicNetworkParticipantPageStatus = requiredElement<HTMLOutputElement>(
  '#schematic-network-participant-page',
);
const schematicSourceJump = requiredElement<HTMLButtonElement>('#schematic-source-jump');
const schematicSourceReason = requiredElement<HTMLOutputElement>('#schematic-source-reason');
const schematicPlacementJump = requiredElement<HTMLButtonElement>('#schematic-placement-jump');
const schematicPlacementReason = requiredElement<HTMLOutputElement>('#schematic-placement-reason');
const placementEditControlsSection = requiredElement<HTMLElement>('#placement-edit-controls');
const placementEditX = requiredElement<HTMLInputElement>('#placement-edit-x');
const placementEditY = requiredElement<HTMLInputElement>('#placement-edit-y');
const placementEditPreviewButton = requiredElement<HTMLButtonElement>('#placement-edit-preview');
const placementEditCancelButton = requiredElement<HTMLButtonElement>('#placement-edit-cancel');
const placementEditApplyButton = requiredElement<HTMLButtonElement>('#placement-edit-apply');
const placementEditUndoButton = requiredElement<HTMLButtonElement>('#placement-edit-undo');
const placementEditStatus = requiredElement<HTMLOutputElement>('#placement-edit-status');
const placementEditGlobalStatus = requiredElement<HTMLOutputElement>(
  '#placement-edit-global-status',
);
const placementEditPreviewDetails = requiredElement<HTMLElement>('#placement-edit-preview-details');
const placementEditValues = requiredElement<HTMLElement>('#placement-edit-values');
const placementEditBefore = requiredElement<HTMLPreElement>('#placement-edit-before');
const placementEditAfter = requiredElement<HTMLPreElement>('#placement-edit-after');
const selectedNetworkPanel = requiredElement<HTMLElement>('#selected-network-live');
const selectedNetworkTitle = requiredElement<HTMLHeadingElement>('#selected-network-title');
const selectedNetworkContext = requiredElement<HTMLElement>('#selected-network-context');
const selectedNetworkFilter = requiredElement<HTMLInputElement>('#selected-network-filter');
const selectedNetworkStatus = requiredElement<HTMLOutputElement>('#selected-network-status');
const selectedNetworkMetrics = requiredElement<HTMLOutputElement>('#selected-network-metrics');
const selectedNetworkSignals = requiredElement<HTMLUListElement>('#selected-network-signals');
const selectedNetworkPrevious = requiredElement<HTMLButtonElement>('#selected-network-prev');
const selectedNetworkNext = requiredElement<HTMLButtonElement>('#selected-network-next');
const selectedNetworkPageStatus = requiredElement<HTMLOutputElement>('#selected-network-page');
const returnToSchematic = requiredElement<HTMLButtonElement>('#return-to-schematic');
const sourceOriginChooser = createSourceSchematicChooserView(
  {
    panel: requiredElement<HTMLElement>('#source-origin-chooser'),
    summary: requiredElement<HTMLElement>('#source-origin-summary'),
    filter: requiredElement<HTMLInputElement>('#source-origin-filter'),
    status: requiredElement<HTMLOutputElement>('#source-origin-status'),
    groupsView: requiredElement<HTMLElement>('#source-origin-groups-view'),
    groups: requiredElement<HTMLUListElement>('#source-origin-groups'),
    groupPrevious: requiredElement<HTMLButtonElement>('#source-origin-group-prev'),
    groupNext: requiredElement<HTMLButtonElement>('#source-origin-group-next'),
    groupPage: requiredElement<HTMLOutputElement>('#source-origin-group-page'),
    membersView: requiredElement<HTMLElement>('#source-origin-members-view'),
    memberHeading: requiredElement<HTMLHeadingElement>('#source-origin-member-heading'),
    backToGroups: requiredElement<HTMLButtonElement>('#source-origin-back'),
    members: requiredElement<HTMLUListElement>('#source-origin-members'),
    memberPrevious: requiredElement<HTMLButtonElement>('#source-origin-member-prev'),
    memberNext: requiredElement<HTMLButtonElement>('#source-origin-member-next'),
    memberPage: requiredElement<HTMLOutputElement>('#source-origin-member-page'),
    close: requiredElement<HTMLButtonElement>('#source-origin-close'),
  },
  selectSourceOriginNode,
  closeSourceOriginChooser,
);
const selectedNetworkLiveView = createCircuitSchematicLiveView(
  {
    panel: selectedNetworkPanel,
    title: selectedNetworkTitle,
    context: selectedNetworkContext,
    filter: selectedNetworkFilter,
    status: selectedNetworkStatus,
    metrics: selectedNetworkMetrics,
    signals: selectedNetworkSignals,
    previous: selectedNetworkPrevious,
    next: selectedNetworkNext,
    pageStatus: selectedNetworkPageStatus,
    returnToSchematic,
  },
  () => activateDocument('schematic'),
);
const parameterPanel = new ParameterPanel(
  {
    fields: requiredElement<HTMLElement>('#parameter-fields'),
    empty: requiredElement<HTMLElement>('#parameter-empty'),
    status: requiredElement<HTMLOutputElement>('#parameter-panel-status'),
    apply: requiredElement<HTMLButtonElement>('#parameter-apply'),
    reset: requiredElement<HTMLButtonElement>('#parameter-reset'),
    recompile: requiredElement<HTMLButtonElement>('#parameter-recompile'),
  },
  submitParameterBinding,
  submitParameterReset,
  () => scheduleRender(false),
);
const testHost = requiredElement<HTMLElement>('#test-editor');
const testEditorMode = requiredElement<HTMLButtonElement>('#test-editor-mode');
const testEditorLabel = requiredElement<HTMLElement>('#test-editor-label');
const testStatus = requiredElement<HTMLOutputElement>('#test-status');
const testResults = requiredElement<HTMLElement>('#test-results');
let workbenchViewState = initialWorkbenchViewState;
let selectedSchematicNode: SchematicNode | undefined;
let placementEditController: PlacementEditController | undefined;
let placementEditInputIdentity = '';
let selectedNetworkParticipantNodeId: string | undefined;
let selectedNetworkParticipantPage = 0;
let sourceOriginQueryIdentity: CircuitSchematicIdentity | undefined;
let schematicBuildIdentity = 0;
const circuitSchematic: CircuitSchematicView = createPhysicalBlueprintSchematicView(
  requiredElement<HTMLElement>('#circuit-schematic'),
  (node, reason) => {
    if (selectedSchematicNode?.id !== node?.id)
      placementEditController?.invalidateProposal('Preview cleared because the selection changed.');
    workbenchViewState = applyWorkbenchSchematicSelection(
      workbenchViewState,
      reason,
      node !== undefined,
    );
    selectedSchematicNode = node;
    renderSchematicSelection();
    renderSelectedNetworkValues();
    if (reason === 'explicit' && node !== undefined) {
      renderWorkbenchView();
    }
  },
);
let currentTestRun: TestWorkerTestedResponse['run'] | undefined;
let currentTestRunSnapshot: WorkbenchTestRunSnapshot | undefined;
const testTracePanel = new TestTracePanel(
  requiredElement<HTMLElement>('#test-trace'),
  (span) => revealCurrentSourceSpan(span),
  (index) => syncSelectedTestContext(index),
);
// Move the existing live and recorded inspectors into one wide workspace. Controllers and IDs
// remain singletons; compact source/placement properties stay in the right sidebar.
propertiesPanel.append(schematicSelectionPanel);
debugWorkspaceContext.append(inspectorContext, inspectorTabs);
debugWorkspaceOutputControls.append(outputTabs, testStopButton);
outputDock.replaceChildren(...Object.values(outputPanels));
debugWorkspaceContent.append(inspectorViews.workspace, inspectorViews.test, outputDock);
const addTest = requiredElement<HTMLButtonElement>('#add-test');
const prototypeProfileFile = requiredElement<HTMLInputElement>('#prototype-profile-file');
const prototypeProfileClear = requiredElement<HTMLButtonElement>('#prototype-profile-clear');
const prototypeProfileStatus = requiredElement<HTMLOutputElement>('#prototype-profile-status');
const prototypeProfileTitle = requiredElement<HTMLElement>('#prototype-profile-title');
const prototypeProfileVersion = requiredElement<HTMLOutputElement>('#prototype-profile-version');
const prototypeProfileState = requiredElement<HTMLOutputElement>('#prototype-profile-state');
const blueprintImportInput = requiredElement<HTMLTextAreaElement>('#blueprint-import-json');
const blueprintImportConvert = requiredElement<HTMLButtonElement>('#blueprint-import-convert');
const blueprintImportApply = requiredElement<HTMLButtonElement>('#blueprint-import-apply');
const blueprintImportStatus = requiredElement<HTMLOutputElement>('#blueprint-import-status');
const blueprintImportPreview = requiredElement<HTMLPreElement>('#blueprint-import-preview');
const blueprintImportDiagnostics = requiredElement<HTMLUListElement>(
  '#blueprint-import-diagnostics',
);
const blueprintImportPanelElements = {
  convert: blueprintImportConvert,
  apply: blueprintImportApply,
  status: blueprintImportStatus,
  preview: blueprintImportPreview,
  diagnostics: blueprintImportDiagnostics,
};
let parserWorker: Worker | undefined;
const compilerWorkerScheduler = new CompilerWorkerScheduler();
const compilerWorkerProgress = new CompilerWorkerProgressTracker();
const blueprintImportSession = new BlueprintImportSession();
const testBindingController = new TestBindingController();
let parserWorkerId: number | undefined;
let workerBootstrapTimeout: ReturnType<typeof setTimeout> | undefined;
let operationCounter = 0;
let currentRevision = 0;
let sourceEditIdentity = 0;
let parameterSourceRevision: number | undefined;
let sourcePipelineDiagnostics: readonly Diagnostic[] = [];
let currentFoldedOperations = 0;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;
let currentBlueprintJson: string | undefined;
const editorInputDiagnosticRecorder = new EditorInputDiagnosticRecorder();
const sourceEditorDiagnostics = {
  recorder: editorInputDiagnosticRecorder,
  role: 'source' as const,
};
const testEditorDiagnostics = { recorder: editorInputDiagnosticRecorder, role: 'tests' as const };
let currentPlan: DirectElaborationPlan | undefined;
let currentResolvedCircuit: ResolvedCircuit | undefined;
let currentSourceParameterCount = 0;
interface SourcePreview extends SourceCircuitSummary {
  readonly timeline: readonly CircuitTimelineSample[];
}

let currentDemo: SourcePreview | undefined;
let sourceSimulation: SourceSimulationController | undefined;
let selectedSimulationTick = 0;
let simulationTimer: ReturnType<typeof setInterval> | undefined;
let testWorker: Worker | undefined;
let testRenderTimer: ReturnType<typeof setTimeout> | undefined;
let testRevision = 0;
let addedTestNumber = 1;
let activePrototypeProfile: StoredPrototypeProfile | undefined;
let activePrototypeProfileIsBuiltin = false;
let profileBeforeSelection: StoredPrototypeProfile | undefined;
let profileBeforeSelectionIsBuiltin = false;
let workerIdentityBeforeSelection: string | undefined;
let workerFactorioVersionBeforeSelection: string | undefined;
let pendingProfileSelection = false;
let workerPrototypeIdentity: string | undefined;
let workerPrototypeFactorioVersion: string | undefined;
let profileSelectionRevision = 0;
let profileReady = false;
let profileRestoreError: string | undefined;
let profileNotice: string | undefined;
let blueprintImportInputEditGeneration = 0;
let blueprintImportRequestRevision = 0;
let blueprintImportProfileWarnings: readonly string[] = [];
let parameterImportNoticeShown = false;

function setPrototypeProfileStatus(
  message: string,
  state: 'valid' | 'pending' | 'warning' | 'invalid' | 'none',
): void {
  prototypeProfileStatus.textContent = message;
  prototypeProfileStatus.dataset.state = state;
  prototypeProfileTitle.textContent = activePrototypeProfile?.name ?? 'None';
  const versionIsInName =
    workerPrototypeFactorioVersion !== undefined &&
    activePrototypeProfile?.name
      .toLowerCase()
      .includes(workerPrototypeFactorioVersion.toLowerCase());
  prototypeProfileVersion.textContent =
    workerPrototypeFactorioVersion === undefined || versionIsInName
      ? ''
      : `Factorio ${workerPrototypeFactorioVersion}`;
  prototypeProfileVersion.hidden = prototypeProfileVersion.textContent.length === 0;
  prototypeProfileState.textContent =
    state === 'pending'
      ? 'Loading…'
      : state === 'warning'
        ? 'Warning'
        : state === 'invalid'
          ? 'Unavailable'
          : '';
  prototypeProfileState.dataset.state = state;
  prototypeProfileState.hidden = prototypeProfileState.textContent.length === 0;
}

function snapshot(document: EditableDocumentSnapshot['document']): EditableDocumentSnapshot {
  return document === 'source'
    ? { document, revision: currentRevision, text: sourceEditor.getValue() }
    : { document, revision: testRevision, text: testEditor.getValue() };
}

function currentTestSnapshot(runRevision: number): WorkbenchTestRunSnapshot {
  return {
    runRevision,
    source: snapshot('source'),
    tests: snapshot('tests'),
  };
}

function testRunSnapshotIsCurrent(snapshotToCheck = currentTestRunSnapshot): boolean {
  return (
    snapshotToCheck !== undefined &&
    isWorkbenchTestRunSnapshotCurrent(
      snapshotToCheck,
      currentTestSnapshot(snapshotToCheck.runRevision),
    )
  );
}

const SOURCE_ORIGIN_STALE_MESSAGE =
  'Source, profile, or workspace build changed. Find again when the current workspace is ready.';

function clearSourceOriginQuery(message = ''): void {
  sourceOriginQueryIdentity = undefined;
  sourceOriginChooser.clear();
  findInSchematicStatus.textContent = message;
}

function sourceOriginQueryIsFresh(): boolean {
  return isSourceOriginLookupCurrent(
    sourceOriginQueryIdentity,
    circuitSchematic.currentIdentity(),
    currentSchematicIdentity(),
  );
}

function clearStaleSourceOriginQuery(): void {
  if (sourceOriginQueryIdentity !== undefined && !sourceOriginQueryIsFresh())
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
}

function renderWorkbenchView(): void {
  workbenchShell.dataset.mobilePanel = workbenchViewState.mobilePanel;
  workbenchShell.dataset.explorerVisible = String(workbenchViewState.panels.explorer);
  workbenchShell.dataset.propertiesVisible = String(workbenchViewState.panels.properties);
  workbenchShell.dataset.debugVisible = String(workbenchViewState.panels.debug);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-panel-toggle]')) {
    const panel = button.dataset.panelToggle as WorkbenchCollapsiblePanel;
    button.setAttribute('aria-expanded', String(workbenchViewState.panels[panel]));
  }
  for (const [document, panel] of Object.entries(documentPanels) as [
    WorkbenchDocumentId,
    HTMLElement,
  ][]) {
    panel.hidden = document !== workbenchViewState.activeDocument;
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-workbench-document]')) {
    const documentId = button.dataset.workbenchDocument as WorkbenchDocumentId | undefined;
    if (documentId === undefined) continue;
    const active = documentId === workbenchViewState.activeDocument;
    if (button.getAttribute('role') === 'tab') {
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    } else if (active) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  }
  for (const [output, panel] of Object.entries(outputPanels) as [
    WorkbenchOutputPanelId,
    HTMLElement,
  ][]) {
    panel.hidden = output !== workbenchViewState.activeOutput;
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-output-panel]')) {
    const active =
      workbenchViewState.bottomView === 'output' &&
      button.dataset.outputPanel === workbenchViewState.activeOutput;
    if (button.getAttribute('role') === 'tab') {
      button.setAttribute('aria-selected', String(active));
      button.tabIndex =
        active ||
        (workbenchViewState.bottomView !== 'output' && button.dataset.outputPanel === 'tests')
          ? 0
          : -1;
    } else if (active) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mobile-panel]')) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.mobilePanel === workbenchViewState.mobilePanel),
    );
  }
  const inTestContext = workbenchViewState.inspectionContext.kind === 'test';
  const showingOutput = workbenchViewState.bottomView === 'output';
  outputDock.hidden = !showingOutput;
  testStopButton.hidden = !showingOutput || workbenchViewState.activeOutput !== 'tests';
  inspectorViews.workspace.hidden = showingOutput || inTestContext;
  inspectorViews.test.hidden = showingOutput || !inTestContext;
  inspectorTestTab.disabled =
    currentTestRun === undefined ||
    currentTestRun.results.length === 0 ||
    !testRunSnapshotIsCurrent();
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-inspector-context]')) {
    const active =
      !showingOutput &&
      button.dataset.inspectorContext === workbenchViewState.inspectionContext.kind;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex =
      active || (showingOutput && button.dataset.inspectorContext === 'workspace') ? 0 : -1;
  }
  const selected = workbenchViewState.selectedTest;
  const selectedRunIsCurrent =
    selected !== undefined &&
    selected.runRevision === currentTestRunSnapshot?.runRevision &&
    selected.resultIndex < (currentTestRun?.results.length ?? 0) &&
    testRunSnapshotIsCurrent();
  for (const button of testExplorerList.querySelectorAll<HTMLButtonElement>(
    '[data-test-result-index]',
  )) {
    button.setAttribute(
      'aria-pressed',
      String(
        selectedRunIsCurrent && Number(button.dataset.testResultIndex) === selected.resultIndex,
      ),
    );
  }
  if (workbenchViewState.inspectionContext.kind === 'workspace') {
    inspectorContext.textContent = 'Live workspace';
    inspectorContext.dataset.context = 'workspace';
  } else {
    const result = selectedRunIsCurrent ? currentTestRun?.results[selected.resultIndex] : undefined;
    inspectorContext.textContent = `Test snapshot · ${result?.name ?? 'selected case'}`;
    inspectorContext.dataset.context = 'test';
  }
  clearStaleSourceOriginQuery();
  placementEditController?.refresh();
  renderSelectedNetworkValues();
}

function currentSchematicIdentity(): CircuitSchematicIdentity {
  return {
    sourceRevision: currentRevision,
    sourceText: sourceEditor.getValue(),
    profileSelectionRevision,
    buildIdentity: schematicBuildIdentity,
  };
}

function appendSchematicDetail(label: string, value: string, wide = false): void {
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  description.textContent = value;
  if (wide) {
    term.className = 'schematic-field-wide';
    description.className = 'schematic-field-wide';
  }
  schematicSelectionFields.append(term, description);
}

function placementNumberText(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

function renderPlacementEditState(state: PlacementEditControllerState): void {
  placementEditStatus.textContent = state.status;
  placementEditGlobalStatus.textContent = state.undoAvailable ? state.status : '';
  placementEditUndoButton.hidden = !state.undoAvailable;
  placementEditUndoButton.disabled = !state.undoAvailable;
  placementEditApplyButton.disabled = state.proposal === undefined;
  placementEditCancelButton.disabled = state.proposal === undefined;
  placementEditPreviewDetails.hidden = state.proposal === undefined;
  if (state.proposal === undefined) {
    placementEditValues.textContent = '';
    placementEditBefore.textContent = '';
    placementEditAfter.textContent = '';
    return;
  }
  const { current, requested } = state.proposal.values;
  placementEditValues.textContent = `Physical x/y: ${placementNumberText(current.x)}, ${placementNumberText(current.y)} · requested: ${placementNumberText(requested.x)}, ${placementNumberText(requested.y)}`;
  placementEditBefore.textContent = state.proposal.before;
  placementEditAfter.textContent = state.proposal.after;
}

function displaySchematicValue(value: string, limit = 96): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function renderSchematicNetworkParticipants(node: SchematicNode | undefined): void {
  if (node?.kind !== 'network') {
    schematicNetworkParticipants.hidden = true;
    schematicNetworkParticipantList.replaceChildren();
    schematicNetworkParticipantCount.textContent = '';
    schematicNetworkParticipantPageStatus.textContent = '0 of 0';
    schematicNetworkParticipantPrevious.disabled = true;
    schematicNetworkParticipantNext.disabled = true;
    selectedNetworkParticipantNodeId = undefined;
    selectedNetworkParticipantPage = 0;
    return;
  }

  schematicNetworkParticipants.hidden = false;
  if (selectedNetworkParticipantNodeId !== node.id) {
    selectedNetworkParticipantNodeId = node.id;
    selectedNetworkParticipantPage = 0;
  }
  const page = circuitSchematic.networkParticipants(node.id, selectedNetworkParticipantPage);
  selectedNetworkParticipantPage = page.page;
  schematicNetworkParticipantCount.textContent = `${page.total} topology participants across the workspace artifact.`;
  schematicNetworkParticipantPageStatus.textContent =
    page.pageCount === 0 ? '0 of 0' : `${page.page + 1} of ${page.pageCount}`;
  schematicNetworkParticipantPrevious.disabled = page.page <= 0;
  schematicNetworkParticipantNext.disabled = page.page + 1 >= page.pageCount;
  schematicNetworkParticipantList.replaceChildren();
  if (page.participants.length === 0) {
    const empty = document.createElement('li');
    empty.textContent = 'No Entity or Producer participants are indexed for this Network.';
    schematicNetworkParticipantList.append(empty);
    return;
  }
  for (const participant of page.participants) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.participantNodeId = participant.nodeId;
    button.textContent = `${participant.kind} · ${participant.label}`;
    button.title = participant.id;
    button.addEventListener('click', () => circuitSchematic.revealNode(participant.nodeId));
    item.append(button);
    schematicNetworkParticipantList.append(item);
  }
}

function renderSelectedNetworkValues(): void {
  const identity = circuitSchematic.currentIdentity();
  const fresh =
    identity !== undefined && isCircuitSchematicCurrent(identity, currentSchematicIdentity());
  selectedNetworkLiveView.render({
    context: workbenchViewState.inspectionContext.kind,
    selectedNode: selectedSchematicNode,
    timeline: sourceSimulation?.timeline,
    tick: selectedSimulationTick,
    current: fresh,
    graphMetrics: currentDemo?.graphMetrics,
  });
  renderLiveValuesSnapshot();
}

function renderLiveValuesSnapshot(): void {
  liveValuesSnapshotElement.hidden = !selectedNetworkPanel.hidden;
  if (liveValuesSnapshotElement.hidden) return;

  const snapshot = liveValuesSnapshot(
    sourceSimulation?.timeline ?? currentDemo?.timeline ?? [],
    selectedSimulationTick,
    waveformNetwork.value,
  );
  liveValuesStatus.textContent = snapshot.tick === undefined ? '' : `T${snapshot.tick}`;
  selectedNetworkEmpty.hidden = snapshot.emptyMessage === undefined;
  selectedNetworkEmpty.textContent = snapshot.emptyMessage ?? '';
  liveValuesTable.replaceChildren();
  if (snapshot.rows.length === 0) return;

  const table = document.createElement('table');
  table.className = 'live-values-table';
  const caption = document.createElement('caption');
  caption.className = 'visually-hidden';
  caption.textContent = `Network values at T${snapshot.tick}`;
  table.append(caption);
  const head = table.createTHead().insertRow();
  if (!snapshot.selectedNetwork) {
    const networkHeading = document.createElement('th');
    networkHeading.scope = 'col';
    networkHeading.textContent = 'Network';
    head.append(networkHeading);
  }
  for (const label of ['Signal', 'Value']) {
    const heading = document.createElement('th');
    heading.scope = 'col';
    heading.textContent = label;
    head.append(heading);
  }
  const body = table.createTBody();
  for (const row of snapshot.rows) {
    const line = body.insertRow();
    if (!snapshot.selectedNetwork) {
      const network = line.insertCell();
      network.textContent = row.networkName;
    }
    const signalCell = line.insertCell();
    signalCell.textContent = row.signal;
    const valueCell = line.insertCell();
    valueCell.textContent = String(row.value);
    if (row.value === 0) valueCell.className = 'timeline-zero';
  }
  liveValuesTable.replaceChildren(table);
}

function renderSchematicSelection(): void {
  placementEditController?.refresh();
  const node = selectedSchematicNode;
  renderSchematicNetworkParticipants(node);
  schematicSelectionPanel.hidden = node === undefined;
  schematicSelectionFields.replaceChildren();
  schematicSourceJump.disabled = true;
  schematicSourceReason.textContent = '';
  schematicPlacementJump.disabled = true;
  schematicPlacementReason.textContent = '';
  if (node === undefined) {
    placementEditControlsSection.hidden = true;
    placementEditX.disabled = true;
    placementEditY.disabled = true;
    placementEditPreviewButton.disabled = true;
    placementEditInputIdentity = '';
    return;
  }

  schematicSelectionTitle.textContent = node.label;
  appendSchematicDetail('Kind', node.subtitle);
  if (node.networkColor !== undefined) appendSchematicDetail('Resolved color', node.networkColor);
  if (node.aliasCount !== undefined) {
    appendSchematicDetail(
      'Aliases',
      displaySchematicValue(
        node.facets.filter((facet) => facet.startsWith('Alias:')).join(', '),
        1000,
      ) || 'No readable aliases on this page',
    );
    if ((node.omittedAliases ?? 0) > 0)
      appendSchematicDetail('Additional aliases', String(node.omittedAliases));
  }
  if (node.facets.length > 0 && node.kind !== 'network') {
    appendSchematicDetail('Producer', displaySchematicValue(node.facets.join(' · '), 2000), true);
  }
  if (node.omittedFacets > 0)
    appendSchematicDetail('Additional producer facets', String(node.omittedFacets));
  if (node.instancePath.length > 0)
    appendSchematicDetail(
      'Instance path',
      displaySchematicValue(node.instancePath.join(' → '), 512),
      true,
    );
  if (node.source !== undefined) {
    appendSchematicDetail(
      'Source origin',
      `${displaySchematicValue(node.source.fileId)} · offsets ${node.source.start}–${node.source.end}`,
      true,
    );
  } else {
    appendSchematicDetail('Source origin', 'Not recorded', true);
  }
  const identity = circuitSchematic.currentIdentity();
  const fresh =
    identity !== undefined && isCircuitSchematicCurrent(identity, currentSchematicIdentity());
  const placement = node.placement;
  const liveWorkspace = workbenchViewState.inspectionContext.kind === 'workspace';
  placementEditControlsSection.hidden = placement === undefined;
  const editInputIdentity =
    placement === undefined || identity === undefined
      ? ''
      : [
          node.id,
          identity.sourceRevision,
          identity.profileSelectionRevision,
          identity.buildIdentity,
          placementNumberText(placement.x),
          placementNumberText(placement.y),
          placement.direction === undefined
            ? 'direction-unspecified'
            : placementNumberText(placement.direction),
        ].join('|');
  if (editInputIdentity !== '' && editInputIdentity !== placementEditInputIdentity) {
    placementEditX.value = placementNumberText(placement!.x);
    placementEditY.value = placementNumberText(placement!.y);
    placementEditInputIdentity = editInputIdentity;
  } else if (editInputIdentity === '') {
    placementEditInputIdentity = '';
  }
  placementEditX.disabled = !fresh || !liveWorkspace || placement === undefined;
  placementEditY.disabled = placementEditX.disabled;
  placementEditPreviewButton.disabled = placementEditX.disabled;
  if (placement !== undefined) {
    appendSchematicDetail(
      'Effective physical placement',
      `x ${placement.x}, y ${placement.y}, direction ${placement.direction ?? 'not explicitly specified'}`,
    );
  }
  if (node.placementOrigin !== undefined) {
    const origin = node.placementOrigin;
    if (origin.source !== undefined) {
      appendSchematicDetail(
        'Placement origin',
        `${origin.kind} · ${displaySchematicValue(origin.source.fileId)} · offsets ${origin.source.start}–${origin.source.end}`,
      );
    } else {
      appendSchematicDetail('Placement origin', `${origin.kind} · source span not recorded`);
    }
    if ((node.placementOriginInstanceCount ?? 0) > 1)
      appendSchematicDetail(
        'Instances at this placement site',
        String(node.placementOriginInstanceCount),
      );
    const text = sourceEditor.getValue();
    const expectedFileId = sourceFileId('main.factorio.ts');
    const inspection = inspectPlacementOrigin(
      origin,
      node.placementOriginInstanceCount,
      text,
      expectedFileId,
      fresh,
    );
    schematicPlacementReason.textContent = inspection.reason;
    if (inspection.sourceRange !== undefined) {
      schematicPlacementJump.disabled = false;
    }
  } else if (placement !== undefined) {
    appendSchematicDetail(
      'Placement origin',
      'Not recorded; constructor placement is not inferred.',
    );
    schematicPlacementReason.textContent =
      'No effective .at source call was captured, so placement-source navigation is unavailable.';
  }

  const hasPortDetails =
    node.kind === 'network' ||
    node.ports.length > 0 ||
    (node.portCount ?? 0) > 0 ||
    node.omittedPorts > 0 ||
    node.omittedRoleAnnotations > 0;
  if (hasPortDetails) {
    const term = document.createElement('dt');
    term.textContent = node.kind === 'network' ? 'Recorded participants' : 'Port entries';
    const description = document.createElement('dd');
    renderSchematicPortWindow(description, node, circuitSchematic.currentPage(), (nodeId) =>
      circuitSchematic.revealNode(nodeId),
    );
    schematicSelectionFields.append(term, description);
  } else if (node.kind === 'entity') {
    appendSchematicDetail('Recorded ports', 'No port bindings were recorded for this Entity.');
  }
  if (node.configuration !== undefined) {
    appendSchematicDetail('Configuration', node.configuration, true);
  }

  if (!fresh) {
    schematicSourceReason.textContent =
      'This schematic is stale; navigation is disabled until the current workspace finishes compiling.';
    return;
  }
  if (node.source === undefined) {
    schematicSourceReason.textContent = 'No source span was recorded for this object.';
    return;
  }
  const range = sourceNavigationRange(
    sourceEditor.getValue(),
    sourceFileId('main.factorio.ts'),
    node.source,
  );
  if (range === undefined) {
    schematicSourceReason.textContent =
      'The recorded source span does not belong to the current source snapshot.';
    return;
  }
  schematicSourceJump.disabled = false;
}

function clearCircuitSchematic(message: string): void {
  if (sourceOriginQueryIdentity !== undefined) clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
  circuitSchematic.clear(message);
  renderSchematicSelection();
}

function requestActiveEditorMeasure(): void {
  if (workbenchViewState.activeDocument === 'source') sourceEditor.requestMeasure();
  else if (workbenchViewState.activeDocument === 'tests') testEditor.requestMeasure();
}

function activateDocument(documentId: WorkbenchDocumentId): void {
  workbenchViewState = activateWorkbenchDocument(workbenchViewState, documentId);
  renderWorkbenchView();
  requestAnimationFrame(() => {
    if (documentId === 'source') sourceEditor.requestMeasure();
    if (documentId === 'tests') testEditor.requestMeasure();
  });
}

function activateOutput(output: WorkbenchOutputPanelId): void {
  workbenchViewState = activateWorkbenchOutput(workbenchViewState, output);
  renderWorkbenchView();
}

function activateMobilePanel(panel: WorkbenchMobilePanelId): void {
  const returningToEditor = panel === 'editor' && workbenchViewState.mobilePanel !== 'editor';
  workbenchViewState = activateWorkbenchMobilePanel(workbenchViewState, panel);
  renderWorkbenchView();
  if (returningToEditor) requestAnimationFrame(requestActiveEditorMeasure);
}

function activateLiveInspection(): void {
  workbenchViewState = activateWorkspaceInspection(workbenchViewState);
  renderWorkbenchView();
}

function activateTestInspection(): void {
  const run = currentTestRun;
  const runSnapshot = currentTestRunSnapshot;
  if (run === undefined || runSnapshot === undefined || !testRunSnapshotIsCurrent(runSnapshot)) {
    workbenchViewState = clearWorkbenchTestSelection(workbenchViewState);
    renderWorkbenchView();
    return;
  }
  workbenchViewState = activateWorkbenchTestInspection(
    workbenchViewState,
    runSnapshot.runRevision,
    run.results.length,
  );
  renderWorkbenchView();
  const selected = workbenchViewState.selectedTest;
  if (selected === undefined) return;
  testTracePanel.show(selected.resultIndex, false);
  requestAnimationFrame(requestActiveEditorMeasure);
}

function syncSelectedTestContext(index: number): boolean {
  const snapshotToCheck = currentTestRunSnapshot;
  if (
    currentTestRun === undefined ||
    snapshotToCheck === undefined ||
    currentTestRun.results[index] === undefined ||
    !testRunSnapshotIsCurrent(snapshotToCheck)
  ) {
    return false;
  }
  workbenchViewState = selectWorkbenchTest(workbenchViewState, snapshotToCheck.runRevision, index);
  renderWorkbenchView();
  requestAnimationFrame(requestActiveEditorMeasure);
  return true;
}

function selectTestResult(index: number): void {
  if (!syncSelectedTestContext(index)) return;
  testTracePanel.show(index, false);
}

function revealCurrentSourceSpan(span: Parameters<typeof sourceNavigationRange>[2]): void {
  const sourceSnapshot = currentTestRunSnapshot?.source;
  if (
    sourceSnapshot === undefined ||
    !isEditableDocumentSnapshotCurrent(sourceSnapshot, snapshot('source'))
  ) {
    return;
  }
  const range = sourceNavigationRange(
    sourceEditor.getValue(),
    sourceFileId('main.factorio.ts'),
    span,
  );
  if (range === undefined) return;
  activateDocument('source');
  sourceEditor.revealRange(range.start, range.end);
}

function clearTestExplorer(message: string, state: 'pending' | 'invalid' = 'pending'): void {
  currentTestRun = undefined;
  currentTestRunSnapshot = undefined;
  testTracePanel.clear(message);
  workbenchViewState = clearWorkbenchTestSelection(workbenchViewState);
  testExplorerList.replaceChildren();
  testExplorerEmpty.hidden = false;
  testExplorerEmpty.textContent = message;
  testExplorerStatus.textContent = state === 'pending' ? 'Pending' : 'Unavailable';
  testExplorerStatus.dataset.state = state;
  if (testResults.childElementCount > 0) testResults.dataset.state = 'stale';
  renderWorkbenchView();
}

function renderTestExplorer(run: TestWorkerTestedResponse['run']): void {
  currentTestRun = run;
  testExplorerEmpty.hidden = run.results.length > 0;
  testExplorerEmpty.textContent = 'No test(...) blocks were registered in this run.';
  testExplorerStatus.textContent = `${run.passed} passed · ${run.failed} failed`;
  testExplorerStatus.dataset.state = run.failed === 0 ? 'valid' : 'invalid';
  testExplorerList.replaceChildren(
    ...run.results.map((result, index) => {
      const statusValue = testCaseDisplayStatus(result.status);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'explorer-item test-explorer-item';
      button.dataset.state = statusValue;
      button.dataset.testResultIndex = String(index);
      button.setAttribute('aria-pressed', 'false');
      const marker = document.createElement('span');
      marker.className = 'test-state-mark';
      marker.textContent =
        statusValue === 'passed'
          ? 'PASS'
          : statusValue === 'failed'
            ? 'FAIL'
            : statusValue.toUpperCase();
      const name = document.createElement('span');
      name.className = 'test-case-name';
      name.textContent = result.name;
      button.append(marker, name);
      button.addEventListener('click', () => selectTestResult(index));
      return button;
    }),
  );
  delete testResults.dataset.state;
}

function bindTabList(
  tabList: HTMLElement,
  selector: string,
  activate: (button: HTMLButtonElement) => void,
): void {
  const tabs = [...tabList.querySelectorAll<HTMLButtonElement>(selector)];
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', (event) => {
      const nextIndex =
        event.key === 'ArrowRight'
          ? (index + 1) % tabs.length
          : event.key === 'ArrowLeft'
            ? (index - 1 + tabs.length) % tabs.length
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? tabs.length - 1
                : -1;
      if (nextIndex < 0) return;
      event.preventDefault();
      const next = tabs[nextIndex];
      if (next === undefined || next.disabled) return;
      next.focus();
      activate(next);
    });
  }
}

function onSourceChanged(): void {
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
  scheduleRender();
}

function findCurrentSourceSelectionInSchematic(): void {
  const selection = sourceEditor.getSelection();
  const sourceText = sourceEditor.getValue();
  const artifactIdentity = circuitSchematic.currentIdentity();
  findInSchematicStatus.textContent = '';
  if (artifactIdentity === undefined) {
    clearSourceOriginQuery('No current compiled workspace schematic is available.');
    return;
  }
  if (
    !isSourceOriginLookupCurrent(artifactIdentity, artifactIdentity, currentSchematicIdentity())
  ) {
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
    return;
  }

  const lookup = circuitSchematic.sourceOrigins(
    sourceText,
    sourceFileId('main.factorio.ts'),
    selection,
  );
  if (lookup.matches.length === 0) {
    clearSourceOriginQuery('No recorded source origin overlaps this selection.');
    return;
  }
  if (lookup.matches.length === 1) {
    clearSourceOriginQuery();
    if (!circuitSchematic.revealNode(lookup.matches[0]!.nodeId)) {
      findInSchematicStatus.textContent =
        'The matching object is no longer present in the current workspace artifact.';
      return;
    }
    activateDocument('schematic');
    return;
  }

  sourceOriginQueryIdentity = { ...artifactIdentity };
  sourceOriginChooser.show(lookup, sourceText, selection);
  activateDocument('schematic');
  requestAnimationFrame(() => {
    if (sourceOriginQueryIsFresh()) sourceOriginChooser.focus();
  });
}

function selectSourceOriginNode(nodeId: string): void {
  if (!sourceOriginQueryIsFresh()) {
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
    return;
  }
  if (!circuitSchematic.revealNode(nodeId)) {
    clearSourceOriginQuery(
      'The matching object is no longer present in the current workspace artifact.',
    );
    return;
  }
  findInSchematicStatus.textContent = '';
}

function closeSourceOriginChooser(): void {
  clearSourceOriginQuery();
  activateDocument('source');
  findInSchematic.focus();
}

let sourceEditor = createSourceEditor(
  sourceHost,
  initialSource,
  onSourceChanged,
  'auto',
  undefined,
  sourceEditorDiagnostics,
);
let testEditor = createSourceEditor(
  testHost,
  initialTests,
  scheduleTestRender,
  'auto',
  'CombLang test editor, circuit.test.js',
  testEditorDiagnostics,
);

placementEditController = createPlacementEditController(
  () => {
    const node = selectedSchematicNode;
    const artifactIdentity = circuitSchematic.currentIdentity();
    return {
      workspace: workbenchViewState.inspectionContext.kind === 'workspace',
      sourceFileId: sourceFileId('main.factorio.ts'),
      currentIdentity: currentSchematicIdentity(),
      ...(artifactIdentity === undefined ? {} : { artifactIdentity }),
      sourceEditIdentity,
      ...(node === undefined ? {} : { selectedNodeId: node.id }),
      ...(node?.placement === undefined ? {} : { placement: node.placement }),
      ...(node?.placementOrigin === undefined ? {} : { placementOrigin: node.placementOrigin }),
      ...(node?.placementOriginInstanceCount === undefined
        ? {}
        : { instanceCount: node.placementOriginInstanceCount }),
    };
  },
  {
    getValue: () => sourceEditor.getValue(),
    replaceRanges: (ranges) => sourceEditor.replaceRanges(ranges),
  },
  renderPlacementEditState,
);
bindPlacementEditControls(
  {
    x: placementEditX,
    y: placementEditY,
    preview: placementEditPreviewButton,
    cancel: placementEditCancelButton,
    apply: placementEditApplyButton,
    undo: placementEditUndoButton,
  },
  placementEditController,
);
renderPlacementEditState(placementEditController.state());

function editorInputDiagnosticInfo(
  role: EditorInputDiagnosticRole,
  editor: SourceEditor,
): EditorInputDiagnosticEditorInfo {
  if (editor.kind === 'native')
    return { role, mode: 'native', compatibilityPolicy: 'native textarea fallback' };
  const policy = codeMirrorInputPolicy(navigator.userAgent);
  return {
    role,
    mode: 'codemirror',
    compatibilityPolicy:
      policy.compatibilityPolicy === 'android-edit-context-disabled'
        ? 'Android EditContext disabled; automatic completion off'
        : 'CodeMirror default; automatic completion on',
  };
}

function refreshEditorInputDiagnosticsStatus(message?: string): void {
  const snapshot = editorInputDiagnosticRecorder.read();
  editorInputDiagnosticsToggle.textContent = snapshot.recording ? 'Stop capture' : 'Start capture';
  editorInputDiagnosticsStatus.textContent =
    message ??
    (snapshot.recording
      ? 'Capture is on and remains local. Stop or copy to review record and drop counts.'
      : `Capture off · ${snapshot.records.length} records · ${snapshot.droppedRecordCount} dropped`);
}

editorInputDiagnosticsToggle.addEventListener('click', () => {
  if (editorInputDiagnosticRecorder.isRecording) editorInputDiagnosticRecorder.stop();
  else editorInputDiagnosticRecorder.start();
  refreshEditorInputDiagnosticsStatus();
});
editorInputDiagnosticsClear.addEventListener('click', () => {
  editorInputDiagnosticRecorder.clear();
  refreshEditorInputDiagnosticsStatus('Trace cleared.');
});
editorInputDiagnosticsCopy.addEventListener('click', async () => {
  const snapshot = editorInputDiagnosticRecorder.read();
  const trace = serializeEditorInputDiagnosticTrace(
    navigator.userAgent,
    [
      editorInputDiagnosticInfo('source', sourceEditor),
      editorInputDiagnosticInfo('tests', testEditor),
    ],
    snapshot,
  );
  try {
    await navigator.clipboard.writeText(trace);
    refreshEditorInputDiagnosticsStatus(
      `Copied ${snapshot.records.length} records · ${snapshot.droppedRecordCount} dropped.`,
    );
  } catch {
    refreshEditorInputDiagnosticsStatus('Clipboard copy failed; the trace remains local.');
  }
});

function updateEditorModeUi(): void {
  const native = sourceEditor.kind === 'native';
  editorLabel.textContent = `main.factorio.ts · ${native ? 'native mobile editor' : 'CodeMirror 6'}`;
  editorMode.textContent = native ? 'CodeMirror' : 'Native editor';
  refreshEditorInputDiagnosticsStatus();
}

function replaceSourceEditor(kind: SourceEditorKind): void {
  placementEditController?.invalidateProposal('Preview cleared because the editor mode changed.');
  const value = sourceEditor.getValue();
  sourceEditor.destroy();
  sourceEditor = createSourceEditor(
    sourceHost,
    value,
    onSourceChanged,
    kind,
    undefined,
    sourceEditorDiagnostics,
  );
  updateEditorModeUi();
  scheduleRender();
}

editorMode.addEventListener('click', () => {
  replaceSourceEditor(sourceEditor.kind === 'native' ? 'codemirror' : 'native');
});
findInSchematic.addEventListener('click', findCurrentSourceSelectionInSchematic);
updateEditorModeUi();

schematicSourceJump.addEventListener('click', () => {
  const node = selectedSchematicNode;
  const captured = circuitSchematic.currentIdentity();
  if (node?.source === undefined || captured === undefined) return;
  if (!isCircuitSchematicCurrent(captured, currentSchematicIdentity())) {
    clearCircuitSchematic(
      'Source or profile changed; waiting for a current workspace compilation.',
    );
    return;
  }
  const range = sourceNavigationRange(
    sourceEditor.getValue(),
    sourceFileId('main.factorio.ts'),
    node.source,
  );
  if (range === undefined) {
    renderSchematicSelection();
    return;
  }
  activateDocument('source');
  sourceEditor.revealRange(range.start, range.end);
});

schematicPlacementJump.addEventListener('click', () => {
  const origin = selectedSchematicNode?.placementOrigin;
  const captured = circuitSchematic.currentIdentity();
  if (origin?.source === undefined || captured === undefined || origin.kind === 'inherited') return;
  if (!isCircuitSchematicCurrent(captured, currentSchematicIdentity())) {
    clearCircuitSchematic(
      'Source or profile changed; waiting for a current workspace compilation.',
    );
    return;
  }
  const range = sourceNavigationRange(
    sourceEditor.getValue(),
    sourceFileId('main.factorio.ts'),
    origin.source,
  );
  if (range === undefined) {
    renderSchematicSelection();
    return;
  }
  activateDocument('source');
  sourceEditor.revealRange(range.start, range.end);
});

function updateTestEditorModeUi(): void {
  const native = testEditor.kind === 'native';
  testEditorLabel.textContent = `circuit.test.js · ${native ? 'native mobile editor' : 'CodeMirror 6'}`;
  testEditorMode.textContent = native ? 'CodeMirror' : 'Native editor';
}

function replaceTestEditor(kind: SourceEditorKind): void {
  const value = testEditor.getValue();
  testEditor.destroy();
  testEditor = createSourceEditor(
    testHost,
    value,
    scheduleTestRender,
    kind,
    'CombLang test editor, circuit.test.js',
    testEditorDiagnostics,
  );
  updateTestEditorModeUi();
  scheduleTestRender();
}

testEditorMode.addEventListener('click', () => {
  replaceTestEditor(testEditor.kind === 'native' ? 'codemirror' : 'native');
});
updateTestEditorModeUi();

bindTabList(requiredElement<HTMLElement>('.document-tabs'), '[role="tab"]', (button) =>
  activateDocument(button.dataset.workbenchDocument as WorkbenchDocumentId),
);
for (const button of document.querySelectorAll<HTMLButtonElement>(
  '.explorer-panel [data-workbench-document]',
)) {
  button.addEventListener('click', () => {
    const documentId = button.dataset.workbenchDocument as WorkbenchDocumentId | undefined;
    if (documentId !== undefined) activateDocument(documentId);
  });
}
bindTabList(requiredElement<HTMLElement>('.dock-tabs'), '[role="tab"]', (button) =>
  activateOutput(button.dataset.outputPanel as WorkbenchOutputPanelId),
);
for (const button of document.querySelectorAll<HTMLButtonElement>(
  '.explorer-panel [data-output-panel]',
)) {
  button.addEventListener('click', () =>
    activateOutput(button.dataset.outputPanel as WorkbenchOutputPanelId),
  );
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-panel-toggle]')) {
  button.addEventListener('click', () => {
    workbenchViewState = toggleWorkbenchPanel(
      workbenchViewState,
      button.dataset.panelToggle as WorkbenchCollapsiblePanel,
    );
    renderWorkbenchView();
    requestAnimationFrame(requestActiveEditorMeasure);
  });
}
bindTabList(requiredElement<HTMLElement>('.inspector-tabs'), '[role="tab"]', (button) => {
  if (button.dataset.inspectorContext === 'workspace') activateLiveInspection();
  else activateTestInspection();
});
for (const button of document.querySelectorAll<HTMLButtonElement>(
  '.mobile-panel-switcher [data-mobile-panel]',
)) {
  button.addEventListener('click', () => {
    const panel = button.dataset.mobilePanel as WorkbenchMobilePanelId | undefined;
    if (panel !== undefined) activateMobilePanel(panel);
  });
}
renderWorkbenchView();

schematicNetworkParticipantPrevious.addEventListener('click', () => {
  selectedNetworkParticipantPage = Math.max(0, selectedNetworkParticipantPage - 1);
  renderSchematicNetworkParticipants(selectedSchematicNode);
});
schematicNetworkParticipantNext.addEventListener('click', () => {
  selectedNetworkParticipantPage += 1;
  renderSchematicNetworkParticipants(selectedSchematicNode);
});
addTest.addEventListener('click', () => {
  activateDocument('tests');
  const number = addedTestNumber;
  addedTestNumber += 1;
  testEditor.insertText(`test("new circuit test ${number}", ({ network, tick, expectSignal, session }) => {
  const SIGNAL_A = Signal("virtual", "signal-A");
  session.trace(network("output"));
  tick(1);
  expectSignal(network("output"), SIGNAL_A).toBe(0);
});
`);
});

function resetCopyButton(): void {
  if (copyResetTimer !== undefined) clearTimeout(copyResetTimer);
  copyResetTimer = undefined;
  copyBlueprint.textContent = 'Copy blueprint';
  delete copyBlueprint.dataset.state;
}

async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard !== undefined) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const fallback = document.createElement('textarea');
  fallback.name = 'clipboard-copy-fallback';
  fallback.autocomplete = 'off';
  fallback.setAttribute('aria-label', 'Clipboard copy fallback');
  fallback.value = text;
  fallback.setAttribute('readonly', '');
  fallback.style.position = 'fixed';
  fallback.style.opacity = '0';
  document.body.append(fallback);
  fallback.select();
  const copied = document.execCommand('copy');
  fallback.remove();
  if (!copied) throw new Error('The browser rejected clipboard access.');
}

function timelineTable(headers: readonly (string | HTMLElement)[]): HTMLTableElement {
  const table = document.createElement('table');
  table.className = 'timeline-table';
  const row = document.createElement('tr');
  for (const header of headers) {
    const cell = document.createElement('th');
    if (typeof header === 'string') cell.textContent = header;
    else cell.append(header);
    row.append(cell);
  }
  const head = document.createElement('thead');
  head.append(row);
  table.append(head, document.createElement('tbody'));
  return table;
}

function pauseSimulation(): void {
  if (simulationTimer !== undefined) clearInterval(simulationTimer);
  simulationTimer = undefined;
  simulationPlay.textContent = 'Play';
}

function setSimulationEnabled(enabled: boolean): void {
  for (const control of [
    simulationReset,
    simulationPlay,
    simulationStep,
    simulationTick,
    simulationSelectTick,
    simulationStepCount,
    simulationRun,
    timelineWindow,
    stateNetwork,
    stateSignalType,
    stateSignalName,
    stateSignalQuality,
    stateSignalValue,
    stateRemoveSignal,
    stateClearNetwork,
    ...stateEditor.querySelectorAll<HTMLButtonElement>('button'),
  ]) {
    control.disabled = !enabled;
  }
}

function boundedInputValue(input: HTMLInputElement, fallback: number, maximum: number): number {
  const value = Number(input.value);
  return Number.isSafeInteger(value) && value >= 1 && value <= maximum ? value : fallback;
}

function visibleTimeline(): readonly CircuitTimelineSample[] {
  const timeline = sourceSimulation?.timeline ?? currentDemo?.timeline ?? [];
  const windowSize = boundedInputValue(timelineWindow, 32, 512);
  if (timeline.length <= windowSize) return timeline;
  const selectedIndex = Math.max(
    0,
    timeline.findIndex(({ tick }) => tick === selectedSimulationTick),
  );
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor((windowSize - 1) / 2)),
    timeline.length - windowSize,
  );
  return timeline.slice(start, start + windowSize);
}

function syncSimulationDemo(): void {
  if (currentDemo === undefined || sourceSimulation === undefined) return;
  currentDemo = { ...currentDemo, timeline: sourceSimulation.timeline };
}

function workbenchPanelAvailableSpace(panel: ResizableWorkbenchPanel): number {
  const style = getComputedStyle(workbenchShell);
  if (panel === 'debug') {
    return Math.max(
      0,
      workbenchShell.clientHeight -
        Number.parseFloat(style.paddingTop) -
        Number.parseFloat(style.paddingBottom) -
        Number.parseFloat(style.rowGap),
    );
  }
  return Math.max(
    0,
    workbenchShell.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight) -
      Number.parseFloat(style.columnGap) * 2,
  );
}

function workbenchPanelDimension(panel: ResizableWorkbenchPanel): number {
  const element =
    panel === 'explorer' ? explorerPanel : panel === 'properties' ? inspectorPanel : debugWorkspace;
  const bounds = element.getBoundingClientRect();
  return panel === 'debug' ? bounds.height : bounds.width;
}

function adjacentWorkbenchPanelDimension(panel: ResizableWorkbenchPanel): number {
  return panel === 'explorer'
    ? inspectorPanel.getBoundingClientRect().width
    : explorerPanel.getBoundingClientRect().width;
}

function updateWorkbenchResizerValues(): void {
  for (const resizer of document.querySelectorAll<HTMLElement>('[data-panel-resizer]')) {
    const panel = resizer.dataset.panelResizer as ResizableWorkbenchPanel | undefined;
    if (panel === undefined) continue;
    const available = workbenchPanelAvailableSpace(panel);
    const { min, max } = workbenchPanelDimensionBounds(
      panel,
      available,
      adjacentWorkbenchPanelDimension(panel),
    );
    resizer.setAttribute('aria-valuemin', String(min));
    resizer.setAttribute('aria-valuemax', String(max));
    resizer.setAttribute('aria-valuenow', String(Math.round(workbenchPanelDimension(panel))));
  }
}

function resizeWorkbenchPanel(panel: ResizableWorkbenchPanel, proposed: number): void {
  const available = workbenchPanelAvailableSpace(panel);
  const dimension = clampWorkbenchPanelDimension(
    panel,
    proposed,
    available,
    adjacentWorkbenchPanelDimension(panel),
  );
  const variable =
    panel === 'explorer'
      ? '--workspace-explorer-width'
      : panel === 'properties'
        ? '--workspace-properties-width'
        : '--workspace-debug-height';
  document.body.style.setProperty(variable, `${dimension}px`);
  updateWorkbenchResizerValues();
  requestAnimationFrame(requestActiveEditorMeasure);
}

for (const resizer of document.querySelectorAll<HTMLElement>('[data-panel-resizer]')) {
  const panel = resizer.dataset.panelResizer as ResizableWorkbenchPanel | undefined;
  if (panel === undefined) continue;
  resizer.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const start = panel === 'debug' ? event.clientY : event.clientX;
    const initialDimension = workbenchPanelDimension(panel);
    const pointerId = event.pointerId;
    document.body.dataset.workbenchResizing = panel;
    resizer.setPointerCapture(pointerId);

    const move = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return;
      const current = panel === 'debug' ? moveEvent.clientY : moveEvent.clientX;
      const delta = current - start;
      resizeWorkbenchPanel(panel, initialDimension + (panel === 'explorer' ? delta : -delta));
    };
    const finish = (finishEvent: PointerEvent): void => {
      if (finishEvent.pointerId !== pointerId) return;
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', finish);
      resizer.removeEventListener('pointercancel', finish);
      delete document.body.dataset.workbenchResizing;
      if (resizer.hasPointerCapture(pointerId)) resizer.releasePointerCapture(pointerId);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', finish);
    resizer.addEventListener('pointercancel', finish);
  });
  resizer.addEventListener('keydown', (event: KeyboardEvent) => {
    const step = event.shiftKey ? 32 : 12;
    const delta =
      panel === 'debug'
        ? event.key === 'ArrowUp'
          ? step
          : event.key === 'ArrowDown'
            ? -step
            : 0
        : event.key === 'ArrowLeft'
          ? panel === 'properties'
            ? step
            : -step
          : event.key === 'ArrowRight'
            ? panel === 'properties'
              ? -step
              : step
            : 0;
    if (delta === 0) return;
    event.preventDefault();
    resizeWorkbenchPanel(panel, workbenchPanelDimension(panel) + delta);
  });
}
window.addEventListener('resize', updateWorkbenchResizerValues);
requestAnimationFrame(updateWorkbenchResizerValues);

function refreshSimulationSummary(): void {
  const controller = sourceSimulation;
  if (controller === undefined || currentDemo === undefined) {
    simulationStatus.textContent = 'No simulation';
    setSimulationEnabled(false);
    return;
  }
  setSimulationEnabled(true);
  const latest = controller.currentTick;
  simulationTick.max = String(latest);
  simulationTick.value = String(selectedSimulationTick);
  simulationStatus.textContent = `T${selectedSimulationTick} · ${simulationTimer === undefined ? 'paused' : 'playing'}`;
  proofTitle.textContent = `T${selectedSimulationTick} selected`;
  proofDescription.textContent =
    selectedSimulationTick === 0
      ? 'Simulation starts paused at T0 with every Network empty; every absent signal reads as zero. Edit this snapshot or advance time.'
      : 'Select any captured row to inspect it. Editing or stepping from an older tick creates a new branch and discards its computed future.';
}

function renderSimulation(): void {
  syncSimulationDemo();
  refreshSimulationSummary();
  renderTimeline();
  renderSelectedNetworkValues();
}

function selectSimulationTick(tick: number): void {
  if (!sourceSimulation?.timeline.some((sample) => sample.tick === tick)) return;
  pauseSimulation();
  selectedSimulationTick = tick;
  stateStatus.textContent = '';
  renderSimulation();
}

function advanceSimulation(count: number): void {
  const controller = sourceSimulation;
  if (controller === undefined) return;
  controller.stepFrom(selectedSimulationTick, count);
  selectedSimulationTick = controller.currentTick;
  stateStatus.textContent = '';
  renderSimulation();
}

function selectedStateSignal(): SignalId {
  const name = stateSignalName.value.trim();
  const quality = stateSignalQuality.value.trim();
  if (name.length === 0) throw new TypeError('Signal name cannot be empty.');
  return signal(
    stateSignalType.value as SignalType,
    name,
    quality.length === 0 ? undefined : quality,
  );
}

function editSelectedSignal(value: number): void {
  const controller = sourceSimulation;
  if (controller === undefined) return;
  if (!Number.isSafeInteger(value)) throw new RangeError('Signal value must be a safe integer.');
  controller.setSignalAt(
    selectedSimulationTick,
    stateNetwork.value as CircuitTimelineSample['networks'][number]['id'],
    selectedStateSignal(),
    value,
  );
  pauseSimulation();
  stateStatus.textContent =
    value === 0
      ? `Signal removed at T${selectedSimulationTick}.`
      : `Snapshot T${selectedSimulationTick} updated.`;
  renderSimulation();
}

function reportStateEdit(error: unknown): void {
  stateStatus.textContent = error instanceof Error ? error.message : String(error);
}

function openStateEditor(
  tick: number,
  networkId: string,
  entry?: { readonly signal: SignalId; readonly value: number },
): void {
  selectSimulationTick(tick);
  stateEditorDetails.open = true;
  stateNetwork.value = networkId;
  if (entry === undefined) {
    stateStatus.textContent = `Editing Network at T${tick}; enter a Signal that is currently absent.`;
    stateSignalName.focus();
    stateSignalName.select();
    return;
  }
  stateSignalType.value = entry.signal.type;
  stateSignalName.value = entry.signal.name;
  stateSignalQuality.value = entry.signal.quality ?? '';
  stateSignalValue.value = String(entry.value);
  stateStatus.textContent = `Loaded ${signalLabel(entry.signal)} from T${tick}.`;
  stateSignalValue.focus();
  stateSignalValue.select();
}

function renderTimeline(): void {
  renderLiveValuesSnapshot();
  const demo = currentDemo;
  if (demo === undefined || demo.timeline.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'proof-empty';
    empty.textContent = 'Compile a circuit to inspect its Network timeline.';
    waveform.replaceChildren(empty);
    return;
  }

  const timeline = visibleTimeline();
  const selected = waveformNetwork.value;
  if (selected === '') {
    waveformViewLabel.textContent = 'Networks overview';
    const model = buildOverviewTimeline(timeline);
    const headers: (string | HTMLElement)[] = ['Tick'];
    for (const network of model.networks) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.color = network.color;
      const displayName = displayNetworkName(network.name);
      button.textContent = displayName;
      button.title = `Show signals for ${displayName}`;
      button.addEventListener('click', () => {
        waveformNetwork.value = network.id;
        renderTimeline();
      });
      headers.push(button);
    }
    const table = timelineTable(headers);
    table.classList.add('timeline-overview');
    const body = table.tBodies[0]!;
    for (const row of model.rows) {
      const element = document.createElement('tr');
      element.dataset.selected = String(row.tick === selectedSimulationTick);
      element.title = `Select T${row.tick}`;
      element.addEventListener('click', () => selectSimulationTick(row.tick));
      const tick = document.createElement('th');
      tick.scope = 'row';
      tick.textContent = `T${row.tick}`;
      element.append(tick);
      row.cells.forEach((cell, networkIndex) => {
        const value = document.createElement('td');
        const network = model.networks[networkIndex]!;
        const sourceEntry = timeline
          .find(({ tick }) => tick === row.tick)
          ?.networks.find(({ id }) => id === network.id)?.signals[0];
        value.title = 'Double-click to edit this Network snapshot';
        value.addEventListener('dblclick', (event) => {
          event.stopPropagation();
          openStateEditor(row.tick, network.id, cell.lines.length === 1 ? sourceEntry : undefined);
        });
        if (cell.lines.length === 0) {
          value.className = 'timeline-empty';
          value.textContent = '0';
        } else {
          for (const line of cell.lines) {
            const item = document.createElement('span');
            item.textContent = line;
            value.append(item);
          }
          if (cell.hidden > 0) {
            const more = document.createElement('em');
            more.textContent = `… +${cell.hidden}`;
            value.append(more);
          }
        }
        element.append(value);
      });
      body.append(element);
    }
    waveform.replaceChildren(table);
    return;
  }

  const detail = buildDetailTimeline(timeline, selected);
  if (detail === undefined) {
    waveformNetwork.value = '';
    renderTimeline();
    return;
  }
  waveformViewLabel.textContent = displayNetworkName(detail.network.name);
  const table = timelineTable(['Tick', ...detail.signals.map(signalLabel)]);
  table.classList.add('timeline-detail');
  const body = table.tBodies[0]!;
  for (const row of detail.rows) {
    const element = document.createElement('tr');
    element.dataset.selected = String(row.tick === selectedSimulationTick);
    element.title = `Select T${row.tick}`;
    element.addEventListener('click', () => selectSimulationTick(row.tick));
    const tick = document.createElement('th');
    tick.scope = 'row';
    tick.textContent = `T${row.tick}`;
    element.append(tick);
    row.values.forEach((value, signalIndex) => {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      if (value === 0) cell.className = 'timeline-zero';
      const signalId = detail.signals[signalIndex]!;
      cell.title = `Double-click to edit ${signalLabel(signalId)}`;
      cell.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        openStateEditor(row.tick, detail.network.id, { signal: signalId, value });
      });
      element.append(cell);
    });
    body.append(element);
  }
  if (detail.signals.length === 0) {
    const row = document.createElement('tr');
    const empty = document.createElement('td');
    empty.colSpan = 2;
    empty.className = 'timeline-empty';
    empty.textContent = 'No non-zero signals in this window; every signal reads as 0.';
    row.append(empty);
    body.replaceChildren(row);
  }
  waveform.replaceChildren(table);
}

function updateTimelineTargets(demo: SourcePreview): void {
  const previous = waveformNetwork.value;
  const previousStateNetwork = stateNetwork.value;
  const networks = demo.timeline[0]?.networks ?? [];
  waveformNetwork.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: 'All Networks' }),
    ...networks.map((network) =>
      Object.assign(document.createElement('option'), {
        value: network.id,
        textContent: displayNetworkName(network.displayName ?? network.name),
      }),
    ),
  );
  waveformNetwork.value = networks.some(({ id }) => id === previous) ? previous : '';
  stateNetwork.replaceChildren(
    ...networks.map((network) =>
      Object.assign(document.createElement('option'), {
        value: network.id,
        textContent: displayNetworkName(network.displayName ?? network.name),
      }),
    ),
  );
  const stateDefault = networks[0];
  stateNetwork.value = networks.some(({ id }) => id === previousStateNetwork)
    ? previousStateNetwork
    : (stateDefault?.id ?? '');
  renderTimeline();
}

function selectLiveInspectorView(view: 'values' | 'history'): void {
  const showValues = view === 'values';
  liveValuesView.hidden = !showValues;
  liveHistoryView.hidden = showValues;
  liveValuesTab.setAttribute('aria-selected', String(showValues));
  liveHistoryTab.setAttribute('aria-selected', String(!showValues));
  liveValuesTab.tabIndex = showValues ? 0 : -1;
  liveHistoryTab.tabIndex = showValues ? -1 : 0;
}

liveValuesTab.addEventListener('click', () => selectLiveInspectorView('values'));
liveHistoryTab.addEventListener('click', () => selectLiveInspectorView('history'));
for (const tab of [liveValuesTab, liveHistoryTab])
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab === liveValuesTab ? liveHistoryTab : liveValuesTab;
    selectLiveInspectorView(next === liveValuesTab ? 'values' : 'history');
    next.focus();
  });

waveformNetwork.addEventListener('change', renderTimeline);
timelineWindow.addEventListener('input', renderTimeline);
simulationReset.addEventListener('click', () => {
  pauseSimulation();
  sourceSimulation?.reset();
  selectedSimulationTick = 0;
  stateStatus.textContent = 'Reset to all-zero T0.';
  renderSimulation();
});
simulationPlay.addEventListener('click', () => {
  if (simulationTimer !== undefined) {
    pauseSimulation();
    refreshSimulationSummary();
    return;
  }
  if (sourceSimulation === undefined) return;
  simulationPlay.textContent = 'Pause';
  simulationTimer = setInterval(() => advanceSimulation(1), 350);
  refreshSimulationSummary();
});
simulationStep.addEventListener('click', () => {
  pauseSimulation();
  advanceSimulation(1);
});
simulationSelectTick.addEventListener('click', () => {
  const tick = Number(simulationTick.value);
  if (
    !Number.isSafeInteger(tick) ||
    tick < 0 ||
    !sourceSimulation?.timeline.some((sample) => sample.tick === tick)
  ) {
    stateStatus.textContent = `Tick must be an integer from 0 to ${sourceSimulation?.currentTick ?? 0}.`;
    return;
  }
  selectSimulationTick(tick);
});
simulationRun.addEventListener('click', () => {
  pauseSimulation();
  advanceSimulation(boundedInputValue(simulationStepCount, 10, 10_000));
});
stateEditor.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    editSelectedSignal(Number(stateSignalValue.value));
  } catch (error) {
    reportStateEdit(error);
  }
});
stateRemoveSignal.addEventListener('click', () => {
  try {
    editSelectedSignal(0);
  } catch (error) {
    reportStateEdit(error);
  }
});
stateClearNetwork.addEventListener('click', () => {
  try {
    const controller = sourceSimulation;
    if (controller === undefined) return;
    pauseSimulation();
    controller.clearNetworkAt(
      selectedSimulationTick,
      stateNetwork.value as CircuitTimelineSample['networks'][number]['id'],
    );
    stateStatus.textContent = `Network cleared at T${selectedSimulationTick}.`;
    renderSimulation();
  } catch (error) {
    reportStateEdit(error);
  }
});

function renderBlueprintPanel(view: BlueprintPanelView): void {
  blueprintStatus.textContent = view.status;
  blueprintStatus.dataset.state = view.state;
  blueprintResult.textContent = view.text;
  currentBlueprintJson = view.copyPayload;
  copyBlueprint.disabled = view.copyPayload === undefined;
  resetCopyButton();
}

function renderProofPending(): void {
  clearCircuitSchematic('Compilation is pending; the previous workspace schematic was cleared.');
  pauseSimulation();
  setSimulationEnabled(false);
  currentPlan = undefined;
  currentResolvedCircuit = undefined;
  testRevision += 1;
  terminateTestWorker();
  proof.dataset.state = 'pending';
  proof.setAttribute('aria-busy', 'true');
  renderBlueprintPanel(
    selectBlueprintPanel({ parameters: includeNumericParameters.checked, pending: true }),
  );
}

function renderProofError(
  message: string,
  compiledPlan?: DirectElaborationPlan,
  compiledResolvedCircuit?: ResolvedCircuit,
): void {
  clearCircuitSchematic('No current concrete workspace artifact is available.');
  pauseSimulation();
  currentPlan = compiledPlan;
  currentResolvedCircuit = compiledResolvedCircuit;
  currentDemo = undefined;
  sourceSimulation = undefined;
  selectedSimulationTick = 0;
  setSimulationEnabled(false);
  simulationStatus.textContent = 'No simulation';
  stateStatus.textContent = '';
  proof.dataset.state = 'invalid';
  proof.setAttribute('aria-busy', 'false');
  proofTitle.textContent =
    compiledPlan === undefined
      ? 'Current source is not simulatable yet'
      : 'Circuit compiled; preview failed';
  proofDescription.textContent = message;
  proofCombinators.textContent = '—';
  proofAttachments.textContent = '—';
  proofStages.textContent = '—';
  proofFeedback.textContent = '—';
  proofLatency.textContent = '—';
  proofFolds.textContent = '—';
  const empty = document.createElement('p');
  empty.className = 'proof-empty';
  empty.textContent =
    compiledPlan === undefined
      ? 'Fix the source diagnostic to resume the live proof.'
      : 'The source compiled successfully, but the preview failed. Circuit tests remain available.';
  waveform.replaceChildren(empty);
  waveformNetwork.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: 'All Networks' }),
  );
  waveformViewLabel.textContent = 'Networks overview';
  instancePaths.replaceChildren();
  networkColors.replaceChildren();
  renderBlueprintPanel(
    selectBlueprintPanel({ parameters: includeNumericParameters.checked, error: message }),
  );
}

function renderSymbolicProofWaiting(): void {
  clearCircuitSchematic('A concrete parameter binding is required for a workspace schematic.');
  pauseSimulation();
  currentPlan = undefined;
  currentResolvedCircuit = undefined;
  currentDemo = undefined;
  sourceSimulation = undefined;
  selectedSimulationTick = 0;
  setSimulationEnabled(false);
  simulationStatus.textContent = 'No simulation';
  stateStatus.textContent = 'Tests bind each case independently.';
  proof.dataset.state = 'valid';
  proof.setAttribute('aria-busy', 'false');
  proofTitle.textContent = 'Concrete preview is waiting for parameter values';
  proofDescription.textContent =
    'The source is valid, but it has no single public circuit plan. Test cases can bind their own values.';
  proofCombinators.textContent = '—';
  proofAttachments.textContent = '—';
  proofStages.textContent = '—';
  proofFeedback.textContent = '—';
  proofLatency.textContent = '—';
  proofFolds.textContent = String(currentFoldedOperations);
  const empty = document.createElement('p');
  empty.className = 'proof-empty';
  empty.textContent = 'Add { parameters: [...] } to test cases that need explicit values.';
  waveform.replaceChildren(empty);
  waveformNetwork.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: 'All Networks' }),
  );
  waveformViewLabel.textContent = 'Networks overview';
  instancePaths.replaceChildren();
  networkColors.replaceChildren();
}

function renderSourceProof(
  plan: DirectElaborationPlan,
  foldedOperations: number,
  resolvedCircuit?: ResolvedCircuit,
): FactorioBlueprintJson {
  pauseSimulation();
  const artifact =
    resolvedCircuit === undefined
      ? createSourceCircuitArtifact(plan)
      : createSourceCircuitArtifact(plan, resolvedCircuit);
  schematicBuildIdentity += 1;
  circuitSchematic.setArtifact(artifact, {
    sourceRevision: currentRevision,
    sourceText: sourceEditor.getValue(),
    profileSelectionRevision,
    buildIdentity: schematicBuildIdentity,
  });
  const controller = new SourceSimulationController(artifact);
  sourceSimulation = controller;
  selectedSimulationTick = 0;
  const demo = { ...sourceCircuitSummary(artifact), timeline: controller.timeline };
  currentDemo = demo;
  proof.dataset.state = 'valid';
  proof.setAttribute('aria-busy', 'false');
  stateStatus.textContent = '';
  proofCombinators.textContent = String(demo.combinators);
  proofAttachments.textContent = String(demo.attachments);
  proofStages.textContent = demo.graphMetrics.depth?.toString() ?? 'unknown';
  proofFeedback.textContent = String(demo.graphMetrics.feedbackComponents.length);
  proofLatency.textContent = demo.graphMetrics.unknownLatency ? 'unknown' : 'known';
  proofFolds.textContent = String(foldedOperations);
  const callPaths = new Map<string, Set<string>>();
  for (const producer of plan.producers) {
    for (const path of producer.instancePath) {
      const kinds = callPaths.get(path) ?? new Set<string>();
      kinds.add(producer.kind);
      callPaths.set(path, kinds);
    }
  }
  instancePaths.replaceChildren(
    ...[...callPaths].map(([path, kinds], index) => {
      const item = document.createElement('span');
      item.dataset.step = String(index + 1);
      const name = document.createTextNode(path);
      const kind = document.createElement('b');
      kind.textContent = [...kinds].join('+');
      item.replaceChildren(name, kind);
      return item;
    }),
  );
  updateTimelineTargets(demo);
  refreshSimulationSummary();
  networkColors.replaceChildren(
    ...demo.colors.map((network) => {
      const item = document.createElement('span');
      item.dataset.color = network.color;
      const displayName = displayNetworkName(network.name);
      item.textContent = `${displayName} · ${network.color}`;
      item.title = network.name;
      return item;
    }),
  );
  return blueprintJsonForArtifact(artifact);
}

copyBlueprint.addEventListener('click', () => {
  if (currentBlueprintJson === undefined) return;
  const capturedOperation = operationCounter;
  const captured = {
    revision: currentRevision,
    parameters: includeNumericParameters.checked,
    json: currentBlueprintJson,
  };
  const isCurrentCopy = () =>
    capturedOperation === operationCounter &&
    blueprintCopyIsCurrent(captured, {
      revision: currentRevision,
      parameters: includeNumericParameters.checked,
      json: currentBlueprintJson,
    });
  resetCopyButton();
  void copyText(captured.json)
    .then(() => {
      if (!isCurrentCopy()) return;
      copyBlueprint.textContent = 'Copied';
      copyBlueprint.dataset.state = 'copied';
    })
    .catch(() => {
      if (!isCurrentCopy()) return;
      copyBlueprint.textContent = 'Copy failed';
      copyBlueprint.dataset.state = 'failed';
    })
    .finally(() => {
      if (!isCurrentCopy()) return;
      copyResetTimer = setTimeout(() => {
        if (isCurrentCopy()) resetCopyButton();
      }, 1800);
    });
});

function setTestsWaiting(message: string): void {
  testTracePanel.clear(message);
  for (const button of testResults.querySelectorAll('button')) button.disabled = true;
  if (testResults.childElementCount > 0) testResults.dataset.state = 'stale';
  testStatus.textContent = message;
  testStatus.dataset.state = 'pending';
  renderWorkbenchView();
}

function renderTestsBlocked(message: string): void {
  clearTestExplorer(message, 'invalid');
  testEditor.setDiagnostics([]);
  testStatus.textContent = 'Tests not run';
  testStatus.dataset.state = 'invalid';
  const empty = document.createElement('p');
  empty.className = 'test-empty';
  empty.textContent = message;
  testResults.replaceChildren(empty);
}

function offsetForTestLine(source: string, line: number): { start: number; end: number } {
  const lines = source.split('\n');
  const safeLine = Math.min(Math.max(1, line), lines.length);
  let start = 0;
  for (let index = 0; index < safeLine - 1; index += 1) start += (lines[index]?.length ?? 0) + 1;
  return { start, end: start + (lines[safeLine - 1]?.length ?? 0) };
}

function renderTestRun(run: TestWorkerTestedResponse['run']): void {
  const runSnapshot = currentTestRunSnapshot;
  if (runSnapshot === undefined || !testRunSnapshotIsCurrent(runSnapshot)) return;
  workbenchViewState = reconcileWorkbenchTestRun(
    workbenchViewState,
    runSnapshot.runRevision,
    run.results.length,
  );
  testStatus.textContent = `${run.passed} passed · ${run.failed} failed`;
  testStatus.dataset.state = run.failed === 0 ? 'valid' : 'invalid';
  const source = runSnapshot.tests.text;
  const fileId = sourceFileId('circuit.test.js');
  const diagnostics: Diagnostic[] = [];
  const items = run.results.map((testResult, index) => {
    const item = document.createElement('article');
    item.className = 'test-result';
    item.dataset.state = testResult.status;
    const heading = document.createElement('div');
    const marker = document.createElement('span');
    marker.className = 'test-result-marker';
    marker.textContent = testResult.status === 'passed' ? 'PASS' : 'FAIL';
    const name = document.createElement('strong');
    name.textContent = testResult.name;
    heading.append(marker, name);
    if (testResult.trace !== undefined) {
      const trace = document.createElement('button');
      trace.type = 'button';
      trace.className = 'view-test-trace';
      trace.textContent = 'View trace';
      trace.addEventListener('click', () => selectTestResult(index));
      heading.append(trace);
    }
    if (testResult.code !== undefined) {
      const code = document.createElement('code');
      code.textContent = testResult.code;
      heading.append(code);
    }
    if (testResult.line !== undefined) {
      const location = document.createElement('button');
      location.type = 'button';
      location.textContent = `line ${testResult.line}${testResult.column === undefined ? '' : `:${testResult.column}`}`;
      location.title = 'Failure location in circuit.test.js';
      const selection = testFailureRange(source, testResult.line, testResult.column);
      location.disabled = selection === undefined;
      location.addEventListener('click', () => {
        if (selection === undefined || !testRunSnapshotIsCurrent(runSnapshot)) return;
        activateDocument('tests');
        testEditor.revealRange(selection.start, selection.end);
      });
      heading.append(location);
      const span = offsetForTestLine(source, testResult.line);
      diagnostics.push({
        code: 'WT1001',
        severity: 'error',
        message: testResult.message ?? 'Test failed.',
        span: sourceSpan(fileId, span.start, span.end),
      });
    }
    item.append(heading);
    if (testResult.message !== undefined || testResult.candidates !== undefined) {
      const message = document.createElement('pre');
      message.textContent = [
        ...(testResult.message === undefined ? [] : [testResult.message]),
        ...(testResult.candidates === undefined || testResult.candidates.length === 0
          ? []
          : [
              `Candidates:\n${testResult.candidates.map((candidate) => `  - ${candidate}`).join('\n')}`,
            ]),
      ].join('\n');
      item.append(message);
    }
    return item;
  });
  testEditor.setDiagnostics(diagnostics);
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'test-empty';
    empty.textContent = 'No test(...) blocks are registered yet.';
    testResults.replaceChildren(empty);
  } else {
    testResults.replaceChildren(...items);
  }
  renderTestExplorer(run);
  testTracePanel.setRun(run, runSnapshot.runRevision);
  renderWorkbenchView();
}

function terminateTestWorker(): void {
  testWorker?.terminate();
  testWorker = undefined;
  testBindingController.cancel();
}

function cancelTestsForOperation(message: string): void {
  const wasActive =
    testWorker !== undefined ||
    testBindingController.snapshot !== undefined ||
    testRenderTimer !== undefined;
  testRevision += 1;
  if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
  testRenderTimer = undefined;
  terminateTestWorker();
  if (wasActive) renderTestsBlocked(message);
}

function isTestBindingSnapshotCurrent(snapshot: TestBindingRunSnapshot): boolean {
  const capture = compilerWorkerScheduler.bindingCapture;
  const profileIdentity = activePrototypeProfile?.identity ?? workerPrototypeIdentity;
  return (
    testWorker !== undefined &&
    snapshot.revision === testRevision &&
    snapshot.sourceRevision === currentRevision &&
    snapshot.profileSelectionRevision === profileSelectionRevision &&
    snapshot.profileIdentity === profileIdentity &&
    parserWorkerId === snapshot.workerId &&
    compilerWorkerScheduler.isCurrent(snapshot.workerId) &&
    parameterSourceRevision === snapshot.sourceRevision &&
    capture?.workerId === snapshot.workerId &&
    capture.sourceRevision === snapshot.sourceRevision &&
    capture.token === snapshot.token
  );
}

function dispatchPendingTestBinding(): void {
  const snapshot = testBindingController.snapshot;
  if (snapshot === undefined || !testBindingController.hasPendingCase) return;
  if (!isTestBindingSnapshotCurrent(snapshot)) {
    terminateTestWorker();
    renderTestsBlocked(
      'The source, profile, or compiler capture changed while tests were waiting.',
    );
    return;
  }
  if (
    compilerWorkerScheduler.phase !== 'ready' ||
    compilerWorkerScheduler.hasQueuedRequest ||
    compilerWorkerScheduler.activeRequest !== undefined
  ) {
    return;
  }
  const revision = ++operationCounter;
  const request = testBindingController.takeForDispatch(revision);
  if (request === undefined) return;
  if (!compilerWorkerScheduler.enqueueBinding(request)) {
    testBindingController.releaseForRetry(revision);
    terminateTestWorker();
    renderTestsBlocked('The compiler capture could not accept a test-case binding.');
    return;
  }
  setTestsWaiting('Binding test-case parameters…');
  pumpCompilerWorker();
}

function runTests(): void {
  const plan = currentPlan;
  const resolvedCircuit = currentResolvedCircuit;
  const capture = compilerWorkerScheduler.bindingCapture;
  const hasCurrentCapture =
    parameterSourceRevision === currentRevision &&
    capture !== undefined &&
    capture.sourceRevision === currentRevision &&
    capture.workerId === parserWorkerId;
  const needsPerCaseBinding = plan === undefined || currentSourceParameterCount > 0;
  if (needsPerCaseBinding && !hasCurrentCapture) {
    clearTestExplorer('Waiting for the current source parameter capture…');
    setTestsWaiting('Waiting for the current source parameter capture…');
    return;
  }
  testRevision += 1;
  const revision = testRevision;
  clearTestExplorer('Test cases appear after this run finishes.');
  currentTestRunSnapshot = currentTestSnapshot(revision);
  const testSource = currentTestRunSnapshot.tests.text;
  terminateTestWorker();
  const worker = new Worker(new URL('./test.worker.ts', import.meta.url), { type: 'module' });
  testWorker = worker;
  let request: TestWorkerRequest | TestWorkerSourceRequest;
  if (needsPerCaseBinding) {
    const profileIdentity = activePrototypeProfile?.identity ?? workerPrototypeIdentity;
    const snapshot: TestBindingRunSnapshot = {
      revision,
      sourceRevision: currentRevision,
      workerId: capture!.workerId,
      profileSelectionRevision,
      ...(profileIdentity === undefined ? {} : { profileIdentity }),
      token: capture!.token,
    };
    testBindingController.begin(snapshot);
    request = {
      kind: 'test-source',
      revision,
      sourceRevision: currentRevision,
      source: testSource,
    };
    setTestsWaiting('Running per-case tests…');
  } else {
    request = {
      kind: 'test',
      revision,
      plan: plan!,
      ...(resolvedCircuit === undefined ? {} : { resolvedCircuit }),
      source: testSource,
    };
    setTestsWaiting('Running tests…');
  }
  worker.addEventListener('message', (event: MessageEvent<TestWorkerResponse>) => {
    if (testWorker !== worker || event.data.revision !== testRevision) return;
    if (event.data.kind === 'test-phase') {
      if (event.data.phase === 'waiting-for-binding') {
        setTestsWaiting('Waiting for a test-case binding…');
      } else {
        setTestsWaiting('Running tests…');
      }
      return;
    }
    if (event.data.kind === 'test-bind-request') {
      if (!testBindingController.requestCase(event.data)) {
        terminateTestWorker();
        renderTestsBlocked('The test Worker sent an unexpected or duplicate binding request.');
        return;
      }
      dispatchPendingTestBinding();
      return;
    }
    terminateTestWorker();
    renderTestRun(event.data.run);
  });
  worker.addEventListener('error', (event) => {
    if (testWorker !== worker) return;
    terminateTestWorker();
    renderTestsBlocked(event.message || 'The test worker crashed.');
  });
  worker.postMessage(request);
}

function scheduleTestRender(): void {
  saveTestDraft(draftStorage, testEditor.getValue());
  testRevision += 1;
  clearTestExplorer('Test results are stale after this document changed.');
  terminateTestWorker();
  if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
  testEditor.setDiagnostics([]);
  setTestsWaiting(
    currentPlan === undefined
      ? parameterSourceRevision === currentRevision
        ? 'Waiting for per-case test values…'
        : 'Waiting for valid source…'
      : 'Waiting for input…',
  );
  testRenderTimer = setTimeout(() => {
    testRenderTimer = undefined;
    runTests();
  }, 220);
}

function render(): void {
  if (!profileReady) {
    refreshBlueprintImportPanel();
    return;
  }
  invalidateBlueprintImportPreview('Source/profile recompilation started; convert again.');
  if (profileRestoreError !== undefined) {
    status.textContent = 'Profile unavailable';
    status.dataset.state = 'invalid';
    renderProofError(profileRestoreError);
    renderTestsBlocked('Load or disable the unavailable prototype profile.');
    return;
  }
  currentRevision = ++operationCounter;
  parameterSourceRevision = undefined;
  currentSourceParameterCount = 0;
  parameterPanel.setParameters(undefined);
  parameterPanel.setAvailability(false, 'Waiting for source compilation.', 'pending');
  const prototypeProfile = selectedPrototypeProfileRequest();
  const request: CompilerWorkerRequest = {
    kind: 'parse',
    revision: currentRevision,
    file: { path: 'main.factorio.ts', text: sourceEditor.getValue() },
    parameterBinding: true,
    ...blueprintExportRequest(includeNumericParameters.checked),
    ...(prototypeProfile === undefined ? {} : { prototypeProfile }),
  };
  status.textContent = 'Parsing…';
  status.dataset.state = 'pending';
  renderProofPending();
  startCompilerWorker(request);
}

function scheduleRender(saveDraft = true): void {
  placementEditController?.invalidateProposal(
    'Preview cleared because the source or profile changed.',
  );
  if (saveDraft) saveSourceDraft(draftStorage, sourceEditor.getValue());
  invalidateBlueprintImportPreview('Source or profile changed; convert again.');
  currentRevision = ++operationCounter;
  clearTestExplorer('Test results are stale after the source or environment changed.');
  parameterSourceRevision = undefined;
  currentSourceParameterCount = 0;
  parameterPanel.setParameters(undefined);
  parameterPanel.setAvailability(
    false,
    includeNumericParameters.checked
      ? 'Include parameters exports the original template; turn it off to bind values.'
      : 'Source or profile changed; waiting for recompilation.',
    'pending',
  );
  testRevision += 1;
  terminateTestWorker();
  if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
  testRenderTimer = undefined;
  if (renderTimer !== undefined) clearTimeout(renderTimer);
  sourceEditor.setDiagnostics([]);
  status.textContent = 'Waiting for input…';
  status.dataset.state = 'pending';
  renderProofPending();
  setTestsWaiting('Waiting for valid source…');
  renderTimer = setTimeout(() => {
    renderTimer = undefined;
    render();
  }, 180);
  refreshBlueprintImportPanel();
}

includeNumericParameters.addEventListener('change', () => {
  scheduleRender(false);
});

function selectedPrototypeProfileRequest(): BrowserPrototypeProfile | undefined {
  const profile = activePrototypeProfile;
  if (profile === undefined) return undefined;
  const kind = activePrototypeProfileIsBuiltin ? 'builtin' : 'custom';
  if (workerPrototypeIdentity !== undefined && workerPrototypeIdentity === profile.identity) {
    return { identity: workerPrototypeIdentity, kind };
  }
  return {
    source: profile.source,
    kind,
    ...(profile.factorioDumpMetadata === undefined
      ? {}
      : { factorioDumpMetadata: profile.factorioDumpMetadata }),
    ...(profile.assetManifest === undefined ? {} : { assetManifest: profile.assetManifest }),
    ...(profile.identity === undefined ? {} : { expectedIdentity: profile.identity }),
  };
}

function blueprintImportAvailability(): { readonly available: boolean; readonly message: string } {
  if (!profileReady) return { available: false, message: 'Waiting for the selected profile.' };
  if (profileRestoreError !== undefined) {
    return { available: false, message: 'Resolve the prototype profile error before converting.' };
  }
  if (pendingProfileSelection) {
    return { available: false, message: 'Wait for the selected prototype profile to validate.' };
  }
  if (activePrototypeProfile === undefined) {
    return { available: false, message: 'Select a validated prototype profile to convert.' };
  }
  if ((activePrototypeProfile.identity ?? workerPrototypeIdentity) === undefined) {
    return { available: false, message: 'Wait for the selected profile identity to be confirmed.' };
  }
  if (renderTimer !== undefined) {
    return { available: false, message: 'Wait for the current source/profile change to settle.' };
  }
  const workerId = parserWorkerId;
  if (
    parserWorker === undefined ||
    workerId === undefined ||
    !compilerWorkerScheduler.isCurrent(workerId)
  ) {
    return {
      available: false,
      message: 'Use Recompile source to start the compiler Worker first.',
    };
  }
  const phase = compilerWorkerScheduler.phase;
  const acceptsImport =
    phase === 'ready' ||
    (phase === 'busy' && compilerWorkerScheduler.activeRequest?.kind === 'import-blueprint');
  if (!acceptsImport || compilerWorkerScheduler.hasQueuedRequest) {
    return { available: false, message: 'Wait for the current compiler operation to finish.' };
  }
  return {
    available: true,
    message: 'Paste blueprint JSON or a Factorio exchange string.',
  };
}

function currentBlueprintImportSnapshot(): BlueprintImportSnapshot | undefined {
  const workerId = parserWorkerId;
  const profile = activePrototypeProfile;
  const profileIdentity = profile?.identity ?? workerPrototypeIdentity;
  if (workerId === undefined || profile === undefined || profileIdentity === undefined) {
    return undefined;
  }
  return {
    requestRevision: blueprintImportRequestRevision,
    workerId,
    sourceRevision: currentRevision,
    profileSelectionRevision,
    profileIdentity,
    inputEditGeneration: blueprintImportInputEditGeneration,
  };
}

function refreshBlueprintImportPanel(): void {
  const availability = blueprintImportAvailability();
  const snapshot = currentBlueprintImportSnapshot();
  renderBlueprintImportPanel(
    blueprintImportPanelElements,
    selectBlueprintImportPanel(
      blueprintImportSession.state,
      availability.available,
      blueprintImportSession.canApply(snapshot),
      availability.message,
      blueprintImportProfileWarnings,
    ),
  );
}

function invalidateBlueprintImportPreview(message: string): void {
  blueprintImportProfileWarnings = [];
  blueprintImportSession.invalidate(message);
  refreshBlueprintImportPanel();
}

function submitBlueprintImport(): void {
  const availability = blueprintImportAvailability();
  if (!availability.available) {
    refreshBlueprintImportPanel();
    return;
  }
  cancelTestsForOperation('Blueprint import started; test cases were cancelled.');
  const revision = ++operationCounter;
  blueprintImportRequestRevision = revision;
  const snapshot = currentBlueprintImportSnapshot();
  const prototypeProfile = selectedPrototypeProfileRequest();
  if (snapshot === undefined || prototypeProfile === undefined) {
    blueprintImportSession.invalidate('The selected profile or Worker changed; convert again.');
    refreshBlueprintImportPanel();
    return;
  }
  blueprintImportProfileWarnings = [];
  blueprintImportSession.begin(snapshot);
  refreshBlueprintImportPanel();
  const request: CompilerWorkerImportRequest = {
    kind: 'import-blueprint',
    revision,
    document: {
      text: blueprintImportInput.value,
      format: blueprintImportDocumentFormat(blueprintImportInput.value),
    },
    sourcePath: 'main.factorio.ts',
    prototypeProfile,
  };
  if (!compilerWorkerScheduler.enqueueImport(request)) {
    blueprintImportSession.fail(
      snapshot,
      'The compiler Worker no longer has an import slot; wait and convert again.',
    );
    refreshBlueprintImportPanel();
    return;
  }
  refreshBlueprintImportPanel();
  pumpCompilerWorker();
}

function applyBlueprintImport(): void {
  const beforeConfirmation = currentBlueprintImportSnapshot();
  if (!blueprintImportSession.canApply(beforeConfirmation)) {
    refreshBlueprintImportPanel();
    return;
  }
  if (
    !window.confirm(
      'Replace the current main.factorio.ts source with this verified generated source? The circuit test draft will remain unchanged.',
    )
  ) {
    return;
  }
  const generated = blueprintImportSession.consume(currentBlueprintImportSnapshot());
  if (generated === undefined) {
    refreshBlueprintImportPanel();
    return;
  }
  const editorKind = sourceEditor.kind;
  sourceEditor.destroy();
  sourceEditor = createSourceEditor(
    sourceHost,
    generated.source.text,
    onSourceChanged,
    editorKind,
    undefined,
    sourceEditorDiagnostics,
  );
  updateEditorModeUi();
  blueprintImportProfileWarnings = [];
  refreshBlueprintImportPanel();
  onSourceChanged();
}

blueprintImportInput.addEventListener('input', () => {
  blueprintImportInputEditGeneration += 1;
  invalidateBlueprintImportPreview('Blueprint input changed; convert again.');
});
blueprintImportConvert.addEventListener('click', submitBlueprintImport);
blueprintImportApply.addEventListener('click', applyBlueprintImport);
refreshBlueprintImportPanel();

function submitParameterBinding(overrides: readonly SourceParameterOverride[]): void {
  cancelTestsForOperation('Preview parameter binding started; tests will rerun afterward.');
  const capture = compilerWorkerScheduler.bindingCapture;
  const sourceRevision = parameterSourceRevision;
  if (
    !profileReady ||
    profileRestoreError !== undefined ||
    includeNumericParameters.checked ||
    sourceRevision === undefined ||
    sourceRevision !== currentRevision ||
    capture === undefined ||
    capture.sourceRevision !== sourceRevision
  ) {
    parameterPanel.setAvailability(
      false,
      includeNumericParameters.checked
        ? 'Turn off Include parameters to bind concrete values.'
        : 'The parameter capture is unavailable; recompile source to continue.',
      'warning',
    );
    return;
  }
  if (
    compilerWorkerScheduler.phase === 'busy' &&
    compilerWorkerScheduler.activeRequest?.kind === 'import-blueprint'
  ) {
    parameterImportNoticeShown = true;
    parameterPanel.setStatus(
      'Blueprint conversion is in progress; the current parameter values and capture are retained.',
      'warning',
    );
    return;
  }
  const request: CompilerWorkerBindRequest = {
    kind: 'bind-parameters',
    revision: ++operationCounter,
    sourceRevision,
    token: capture.token,
    overrides: [...overrides],
  };
  if (!compilerWorkerScheduler.enqueueBinding(request)) {
    parameterSourceRevision = undefined;
    parameterPanel.setAvailability(
      false,
      'The parameter capture expired; recompile source to continue.',
      'warning',
    );
    return;
  }
  if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
  testRenderTimer = undefined;
  clearTestExplorer('Test results are stale after parameter binding changed.');
  renderProofPending();
  setTestsWaiting('Binding parameters; tests will rerun on the resulting circuit.');
  parameterPanel.setPending();
  pumpCompilerWorker();
}

function restoreParameterPanelAfterImport(): void {
  if (!parameterImportNoticeShown) return;
  parameterImportNoticeShown = false;
  const capture = compilerWorkerScheduler.bindingCapture;
  if (
    parameterSourceRevision === currentRevision &&
    capture?.sourceRevision === currentRevision &&
    !includeNumericParameters.checked
  ) {
    parameterPanel.setStatus(
      'Edit values and Apply, or Reset to the original source defaults.',
      'valid',
    );
  }
}

function submitParameterReset(): void {
  submitParameterBinding([]);
}

function handleWorkerMessage(
  event: MessageEvent<CompilerWorkerMessageResponse>,
  worker: Worker,
  workerId: number,
): void {
  if (parserWorker !== worker || !compilerWorkerScheduler.isCurrent(workerId)) return;
  if (event.data.kind === 'ready') {
    if (!compilerWorkerScheduler.markReady(workerId)) return;
    if (workerBootstrapTimeout !== undefined) clearTimeout(workerBootstrapTimeout);
    workerBootstrapTimeout = undefined;
    pumpCompilerWorker();
    return;
  }
  if (event.data.kind === 'progress') {
    const activeRequest = compilerWorkerScheduler.activeRequest;
    if (
      (activeRequest?.kind !== 'parse' && activeRequest?.kind !== 'import-blueprint') ||
      activeRequest.revision !== event.data.revision
    ) {
      return;
    }
    compilerWorkerProgress.report(workerId, event.data.revision, event.data.stage);
    return;
  }
  if (
    event.data.kind === 'bound' &&
    testBindingController.ownsCompilerRevision(event.data.revision)
  ) {
    const completion = compilerWorkerScheduler.complete(workerId, event.data);
    if (completion === 'ignored') return;
    testBindingController.forgetCompilerRevision(event.data.revision);
    compilerWorkerProgress.clear();
    const bindingCompletion = testBindingController.complete(
      workerId,
      event.data,
      isTestBindingSnapshotCurrent,
    );
    if (
      bindingCompletion?.kind === 'test-run-invalidated' &&
      shouldTerminateTestRunForInvalidation(
        bindingCompletion,
        testRevision,
        currentRevision,
        testWorker !== undefined,
      )
    ) {
      testRevision += 1;
      if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
      testRenderTimer = undefined;
      terminateTestWorker();
      parameterSourceRevision = undefined;
      parameterPanel.setAvailability(
        false,
        `${bindingCompletion.message} Recompile source to continue.`,
        'invalid',
      );
      renderTestsBlocked(bindingCompletion.message);
    } else if (bindingCompletion?.kind === 'test-bind-response' && testWorker !== undefined) {
      testWorker.postMessage(bindingCompletion);
    }
    pumpCompilerWorker();
    return;
  }
  const completion = compilerWorkerScheduler.complete(workerId, event.data);
  if (completion === 'ignored') return;
  compilerWorkerProgress.clear();
  if (event.data.kind === 'parsed') warmOfflineCache();
  if (completion === 'stale') {
    pumpCompilerWorker();
    return;
  }
  if (event.data.kind === 'blueprint-imported') {
    const requested = blueprintImportSession.activeSnapshot;
    const completed =
      requested !== undefined &&
      requested.requestRevision === event.data.revision &&
      requested.workerId === workerId &&
      blueprintImportSession.complete(requested, event.data, currentBlueprintImportSnapshot());
    if (completed) {
      blueprintImportProfileWarnings = (event.data.prototypeEnvironment?.warnings ?? []).map(
        ({ code, path, message }) => `Profile warning · ${code} · ${path} · ${message}`,
      );
    }
    restoreParameterPanelAfterImport();
    pumpCompilerWorker();
    return;
  }
  if (event.data.kind === 'bound') {
    if (event.data.sourceRevision !== currentRevision) {
      pumpCompilerWorker();
      return;
    }
    if (!event.data.result.ok) {
      const diagnostic = event.data.result.diagnostics[0];
      const message =
        diagnostic === undefined
          ? 'Parameter binding failed.'
          : formatSourceDiagnostic(diagnostic, sourceEditor.getValue());
      status.textContent = 'Parameter binding failed';
      status.dataset.state = 'invalid';
      renderProofError(message);
      renderTestsBlocked('Parameter binding failed, so tests were not run.');
      sourceEditor.setDiagnostics([...sourcePipelineDiagnostics, ...event.data.result.diagnostics]);
      if (compilerWorkerScheduler.bindingCapture === undefined) {
        parameterSourceRevision = undefined;
        parameterPanel.setAvailability(
          false,
          `${message} Recompile source to continue.`,
          'invalid',
        );
      } else {
        parameterPanel.setStatus(message, 'invalid');
      }
    } else {
      const bound = event.data.result;
      try {
        const concrete = renderSourceProof(
          bound.plan,
          currentFoldedOperations,
          bound.resolvedCircuit,
        );
        currentPlan = bound.plan;
        currentResolvedCircuit = bound.resolvedCircuit;
        sourceEditor.setDiagnostics(sourcePipelineDiagnostics);
        renderBlueprintPanel(selectBlueprintPanel({ parameters: false, concrete }));
        scheduleTestRender();
        status.textContent = 'Parameters applied';
        status.dataset.state = 'valid';
        parameterPanel.setStatus('Applied concrete values; simulation restarted at T0.', 'valid');
      } catch (error) {
        const diagnostic = sourcePreviewDiagnostic(error);
        const message = formatSourceDiagnostic(diagnostic, sourceEditor.getValue());
        sourceEditor.setDiagnostics([...sourcePipelineDiagnostics, diagnostic]);
        status.textContent = 'Bound circuit preview failed';
        status.dataset.state = 'invalid';
        renderProofError(message);
        renderTestsBlocked('Bound circuit preview failed, so tests were not run.');
        parameterPanel.setStatus(message, 'invalid');
      }
    }
    pumpCompilerWorker();
    return;
  }
  if (event.data.revision !== currentRevision) {
    pumpCompilerWorker();
    return;
  }

  const parsed = event.data.result;
  if (event.data.prototypeEnvironment !== undefined && activePrototypeProfile !== undefined) {
    workerPrototypeIdentity = event.data.prototypeEnvironment.identity;
    workerPrototypeFactorioVersion = event.data.prototypeEnvironment.factorioVersion;
    const needsSave =
      !activePrototypeProfileIsBuiltin && activePrototypeProfile.identity === undefined;
    activePrototypeProfile = {
      ...activePrototypeProfile,
      identity: event.data.prototypeEnvironment.identity,
    };
    pendingProfileSelection = false;
    profileBeforeSelection = undefined;
    profileBeforeSelectionIsBuiltin = false;
    workerIdentityBeforeSelection = undefined;
    const formatLabel =
      event.data.prototypeEnvironment.format === 'factorio-data-raw' ? 'raw dump' : 'normalized';
    const warningLabel =
      event.data.prototypeEnvironment.warnings.length === 0
        ? ''
        : ` · ${event.data.prototypeEnvironment.warnings.length} warning(s)`;
    const profileStatus = `${activePrototypeProfile.name} · ${formatLabel} · Factorio ${event.data.prototypeEnvironment.factorioVersion}${warningLabel} · ${event.data.prototypeEnvironment.identity}`;
    setPrototypeProfileStatus(
      profileNotice ?? profileStatus,
      profileNotice === undefined && event.data.prototypeEnvironment.warnings.length === 0
        ? 'valid'
        : 'warning',
    );
    profileNotice = undefined;
    prototypeProfileClear.disabled = false;
    if (needsSave) {
      const selected = activePrototypeProfile;
      const selectionRevision = profileSelectionRevision;
      void browserPrototypeProfileStore(event.data.prototypeEnvironment.identity)
        .save(selected)
        .then((saved) => {
          if (selectionRevision !== profileSelectionRevision) return;
          try {
            if (!saved || draftStorage === undefined) throw new Error('Storage unavailable');
            draftStorage.setItem(PROFILE_SELECTION_KEY, selected.identity!);
          } catch {
            setPrototypeProfileStatus(
              `${prototypeProfileStatus.textContent} · not saved: browser storage unavailable`,
              'warning',
            );
          }
        });
    }
  } else if (activePrototypeProfile !== undefined) {
    workerPrototypeIdentity = undefined;
    const profileError = parsed.compilerDiagnostics.find(({ code }) => /^(PA|PT|WP)/.test(code));
    const importError = parsed.compilerDiagnostics.find(({ code }) =>
      /^(PA|PI|PD|PT|WP)/.test(code),
    );
    if (activePrototypeProfileIsBuiltin && importError !== undefined) {
      activePrototypeProfile = undefined;
      activePrototypeProfileIsBuiltin = false;
      workerPrototypeIdentity = undefined;
      workerPrototypeFactorioVersion = undefined;
      pendingProfileSelection = false;
      const notice = `Built-in prototype profile unavailable (${importError.code}): ${importError.message}; ordinary circuits remain available.`;
      profileNotice = undefined;
      setPrototypeProfileStatus(notice, 'warning');
      prototypeProfileClear.disabled = true;
      scheduleRender();
      return;
    }
    if (pendingProfileSelection && importError !== undefined) {
      if (
        rollbackPendingPrototypeProfile(
          `import failed (${importError.code}): ${importError.message}`,
        )
      ) {
        scheduleRender();
      }
      return;
    }
    setPrototypeProfileStatus(
      profileError === undefined
        ? `${activePrototypeProfile.name} · loading…`
        : `${activePrototypeProfile.name} · ${profileError.code}: ${profileError.message}`,
      profileError === undefined ? 'pending' : 'invalid',
    );
    prototypeProfileClear.disabled = false;
  }
  const syntaxDiagnostics = parsed.diagnostics.map((diagnostic) => {
    const position =
      diagnostic.span === undefined
        ? undefined
        : offsetToPosition(sourceEditor.getValue(), diagnostic.span.start);
    return {
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
      line: position === undefined ? undefined : position.line + 1,
      column: position === undefined ? undefined : position.column + 1,
    };
  });

  const diagnostics = parsed.pipelineDiagnostics.map((diagnostic) => {
    const position =
      diagnostic.span === undefined
        ? undefined
        : offsetToPosition(sourceEditor.getValue(), diagnostic.span.start);
    return {
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
      line: position === undefined ? undefined : position.line + 1,
      column: position === undefined ? undefined : position.column + 1,
    };
  });
  sourceEditor.setDiagnostics(parsed.pipelineDiagnostics);
  sourcePipelineDiagnostics = parsed.pipelineDiagnostics;
  const foldedOperations = parsed.semantics.filter(
    (summary) => summary.operatorDomain === 'compile-time',
  ).length;
  const sourceFunctions = parsed.semantics.filter((summary) => summary.kind === 'function').length;
  currentFoldedOperations = foldedOperations;
  const syntaxErrors = syntaxDiagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  const compilerErrors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  const warnings = diagnostics.filter((diagnostic) => diagnostic.severity === 'warning');
  const notes = diagnostics.filter((diagnostic) => diagnostic.severity === 'note');
  const hints = diagnostics.filter((diagnostic) => diagnostic.severity === 'hint');
  const advisories = warnings.length + notes.length + hints.length;
  const advisorySummary = [
    warnings.length === 0 ? '' : `${warnings.length} warning(s)`,
    notes.length === 0 ? '' : `${notes.length} note(s)`,
    hints.length === 0 ? '' : `${hints.length} hint(s)`,
  ]
    .filter(Boolean)
    .join(' · ');
  const valid = syntaxErrors.length === 0 && compilerErrors.length === 0;
  const binding = event.data.parameterBinding;
  if (valid && binding?.ok === true) {
    parameterPanel.setParameters(binding.parameters);
    currentSourceParameterCount = binding.parameters.length;
    const capture = compilerWorkerScheduler.bindingCapture;
    parameterSourceRevision =
      capture?.sourceRevision === currentRevision ? currentRevision : undefined;
    parameterPanel.setAvailability(
      parameterSourceRevision !== undefined && profileReady && !includeNumericParameters.checked,
      includeNumericParameters.checked
        ? 'Include parameters exports the original template; turn it off to bind values.'
        : binding.parameters.length === 0
          ? 'This source declares no editable parameters.'
          : parameterSourceRevision === undefined
            ? 'The parameter capture is unavailable; recompile source to continue.'
            : parsed.plan === undefined
              ? 'Use per-case test metadata; preview binding remains a separate operation.'
              : 'Edit values and Apply, or Reset to the original source defaults.',
      includeNumericParameters.checked ? 'warning' : 'none',
    );
  } else {
    parameterSourceRevision = undefined;
    parameterPanel.setParameters(undefined);
    const diagnostic = binding?.ok === false ? binding.diagnostics[0] : undefined;
    parameterPanel.setAvailability(
      false,
      diagnostic === undefined
        ? 'Parameters unavailable; fix or recompile source to continue.'
        : formatSourceDiagnostic(diagnostic, sourceEditor.getValue()),
      'invalid',
    );
  }
  status.textContent =
    syntaxErrors.length > 0
      ? `${syntaxErrors.length} syntax error(s)`
      : compilerErrors.length > 0
        ? `${compilerErrors.length} compiler error(s)`
        : advisories > 0
          ? `${advisorySummary} · ${parsed.plan?.producers.length ?? 0} producers checked`
          : parsed.plan === undefined && parameterSourceRevision !== undefined
            ? `valid symbolic source · ${currentSourceParameterCount} parameter(s) · tests bind per case`
            : `executed JS · ${sourceFunctions} functions · ${parsed.plan?.producers.length ?? 0} producers · ${foldedOperations} folds ready`;
  const symbolicCaptureReady =
    parsed.plan === undefined && parameterSourceRevision !== undefined && binding?.ok === true;
  status.dataset.state =
    valid && (parsed.plan !== undefined || symbolicCaptureReady)
      ? advisories > 0
        ? 'warning'
        : 'valid'
      : 'invalid';
  if (!valid) {
    const firstError = parsed.pipelineDiagnostics.find(({ severity }) => severity === 'error');
    renderProofError(
      firstError === undefined
        ? 'The source produced no executable direct plan.'
        : formatSourceDiagnostic(firstError, sourceEditor.getValue()),
    );
    renderTestsBlocked('Fix the circuit source before running its tests.');
  } else if (parsed.plan === undefined) {
    if (!symbolicCaptureReady) {
      const diagnostic = binding?.ok === false ? binding.diagnostics[0] : undefined;
      const message =
        diagnostic === undefined
          ? 'The source produced no executable direct plan or current parameter capture.'
          : formatSourceDiagnostic(diagnostic, sourceEditor.getValue());
      renderProofError(message);
      renderTestsBlocked('A current source parameter capture is required to bind test cases.');
    } else {
      renderSymbolicProofWaiting();
      scheduleTestRender();
      renderBlueprintPanel(
        selectBlueprintPanel(
          { parameters: includeNumericParameters.checked, exported: parsed.blueprintExport },
          (diagnostic) => formatSourceDiagnostic(diagnostic, sourceEditor.getValue()),
        ),
      );
    }
  } else {
    const previewPlan = parsed.plan;
    const previewResolvedCircuit = parsed.resolvedCircuit;
    let concrete: FactorioBlueprintJson | undefined;
    try {
      currentPlan = previewPlan;
      currentResolvedCircuit = previewResolvedCircuit;
      concrete = renderSourceProof(previewPlan, foldedOperations, previewResolvedCircuit);
      scheduleTestRender();
    } catch (error) {
      const diagnostic = sourcePreviewDiagnostic(error);
      status.textContent = diagnostic.code === 'WEB1001' ? 'preview error' : 'runtime diagnostic';
      status.dataset.state = 'invalid';
      sourceEditor.setDiagnostics([...parsed.pipelineDiagnostics, diagnostic]);
      renderProofError(
        formatSourceDiagnostic(diagnostic, sourceEditor.getValue()),
        previewPlan,
        previewResolvedCircuit,
      );
      // Preview failures do not turn a successfully compiled circuit into invalid source.
      scheduleTestRender();
    }
    if (includeNumericParameters.checked || concrete !== undefined) {
      renderBlueprintPanel(
        selectBlueprintPanel(
          {
            parameters: includeNumericParameters.checked,
            ...(concrete === undefined ? {} : { concrete }),
            exported: parsed.blueprintExport,
          },
          (diagnostic) => formatSourceDiagnostic(diagnostic, sourceEditor.getValue()),
        ),
      );
    }
  }
  pumpCompilerWorker();
}

function handleWorkerBootstrapTimeout(worker: Worker, workerId: number): void {
  if (
    parserWorker !== worker ||
    !compilerWorkerScheduler.isCurrent(workerId) ||
    compilerWorkerScheduler.phase !== 'booting'
  ) {
    return;
  }
  if (testBindingController.snapshot !== undefined || testWorker !== undefined) {
    cancelTestsForOperation('Compiler Worker was lost while test cases were waiting for bindings.');
  }
  workerBootstrapTimeout = undefined;
  compilerWorkerProgress.clear();
  worker.terminate();
  parserWorker = undefined;
  parserWorkerId = undefined;
  workerPrototypeIdentity = undefined;
  compilerWorkerScheduler.fail(workerId);
  testBindingController.clearCompilerRevisions();
  invalidateBlueprintImportPreview('Compiler Worker was lost; convert again after recompilation.');
  const bootstrapFailure = compilerWorkerBootstrapTimeoutReason();
  const rolledBack = rollbackPendingPrototypeProfile(
    `Worker bootstrap timeout: ${bootstrapFailure}`,
  );
  status.textContent = 'Compiler Worker did not become ready';
  status.dataset.state = 'invalid';
  renderProofError(bootstrapFailure);
  renderTestsBlocked('The compiler Worker did not become ready.');
  if (rolledBack) scheduleRender();
  else pumpCompilerWorker();
}

function handleWorkerError(event: ErrorEvent, worker: Worker, workerId: number): void {
  if (parserWorker !== worker || !compilerWorkerScheduler.isCurrent(workerId)) return;
  const failedRequest = compilerWorkerScheduler.activeRequest;
  const failedTestBinding =
    failedRequest?.kind === 'bind-parameters' &&
    testBindingController.ownsCompilerRevision(failedRequest.revision);
  if (testBindingController.snapshot !== undefined || testWorker !== undefined) {
    cancelTestsForOperation('Compiler Worker was lost while test cases were waiting for bindings.');
  }
  const wasBooting = compilerWorkerScheduler.phase === 'booting';
  if (workerBootstrapTimeout !== undefined) clearTimeout(workerBootstrapTimeout);
  workerBootstrapTimeout = undefined;
  compilerWorkerProgress.clear();
  worker.terminate();
  parserWorker = undefined;
  parserWorkerId = undefined;
  workerPrototypeIdentity = undefined;
  compilerWorkerScheduler.fail(workerId);
  testBindingController.clearCompilerRevisions();
  const failureMessage = event.message || 'the compiler Worker crashed.';
  const importFailed = failedRequest?.kind === 'import-blueprint';
  if (importFailed) {
    const pending = blueprintImportSession.activeSnapshot;
    if (
      pending !== undefined &&
      failedRequest?.kind === 'import-blueprint' &&
      pending.requestRevision === failedRequest.revision
    ) {
      blueprintImportSession.fail(pending, failureMessage);
      blueprintImportProfileWarnings = [];
    } else {
      invalidateBlueprintImportPreview(
        'Compiler Worker was lost before the queued conversion completed; convert again after recompilation.',
      );
    }
  } else {
    invalidateBlueprintImportPreview(
      'Compiler Worker was lost; convert again after recompilation.',
    );
  }
  if (importFailed) {
    parameterImportNoticeShown = false;
    parameterSourceRevision = undefined;
    parameterPanel.setAvailability(
      false,
      `${failureMessage} Recompile source to continue.`,
      'invalid',
    );
  } else if (parameterSourceRevision === currentRevision) {
    parameterSourceRevision = undefined;
    parameterPanel.setAvailability(
      false,
      `${failureMessage} Recompile source to continue.`,
      'invalid',
    );
  }
  const bindingFailed = failedRequest?.kind === 'bind-parameters';
  const rolledBack =
    bindingFailed || importFailed
      ? false
      : rollbackPendingPrototypeProfile(`Worker failed: ${failureMessage}`);
  if (wasBooting) {
    const bootstrapFailure = `Compiler Worker failed before readiness: ${failureMessage}`;
    status.textContent = 'Compiler Worker failed to start';
    status.dataset.state = 'invalid';
    renderProofError(bootstrapFailure);
    renderTestsBlocked('The compiler Worker failed before it became ready.');
  } else if (failedTestBinding) {
    status.textContent = 'Compiler Worker lost during test binding';
    status.dataset.state = 'warning';
  } else if (
    failedRequest?.kind === 'bind-parameters' &&
    failedRequest.sourceRevision === currentRevision
  ) {
    status.textContent = 'Parameter binding failed';
    status.dataset.state = 'invalid';
    renderProofError(failureMessage);
    renderTestsBlocked('Parameter binding failed, so tests were not run.');
    parameterSourceRevision = undefined;
    parameterPanel.setAvailability(
      false,
      `${failureMessage} Recompile source to continue.`,
      'invalid',
    );
  } else if (failedRequest?.kind === 'parse' && failedRequest.revision === currentRevision) {
    status.textContent = 'Worker failed';
    status.dataset.state = 'invalid';
    renderProofError(failureMessage);
    renderTestsBlocked('The compiler circuit Worker failed.');
  }
  if (rolledBack) scheduleRender();
  else pumpCompilerWorker();
}

function rollbackPendingPrototypeProfile(failureMessage: string): boolean {
  if (!pendingProfileSelection || activePrototypeProfile === undefined) return false;
  const result = rollbackPrototypeProfile(
    activePrototypeProfile.name,
    profileBeforeSelection,
    workerIdentityBeforeSelection,
    failureMessage,
  );
  pendingProfileSelection = false;
  activePrototypeProfile = result.activeProfile;
  activePrototypeProfileIsBuiltin = result.restored && profileBeforeSelectionIsBuiltin;
  workerPrototypeIdentity = result.workerIdentity;
  workerPrototypeFactorioVersion = result.restored
    ? workerFactorioVersionBeforeSelection
    : undefined;
  profileBeforeSelection = undefined;
  profileBeforeSelectionIsBuiltin = false;
  workerIdentityBeforeSelection = undefined;
  workerFactorioVersionBeforeSelection = undefined;
  profileReady = true;
  profileRestoreError = undefined;
  profileNotice = result.restored ? result.message : undefined;
  setPrototypeProfileStatus(result.message, result.restored ? 'valid' : 'invalid');
  prototypeProfileClear.disabled = !result.restored;
  return true;
}

function startCompilerWorker(request: CompilerWorkerRequest): void {
  compilerWorkerScheduler.enqueue(request);
  pumpCompilerWorker();
}

function ensureCompilerWorker(): Worker {
  if (parserWorker !== undefined) return parserWorker;
  workerPrototypeIdentity = undefined;
  const worker = new Worker(new URL('./parser.worker.ts', import.meta.url), { type: 'module' });
  parserWorker = worker;
  const workerId = compilerWorkerScheduler.createWorker();
  parserWorkerId = workerId;
  worker.addEventListener('message', (event: MessageEvent<CompilerWorkerMessageResponse>) =>
    handleWorkerMessage(event, worker, workerId),
  );
  worker.addEventListener('error', (event) => handleWorkerError(event, worker, workerId));
  workerBootstrapTimeout = setTimeout(() => {
    handleWorkerBootstrapTimeout(worker, workerId);
  }, COMPILER_WORKER_BOOTSTRAP_TIMEOUT_MS);
  return worker;
}

function pumpCompilerWorker(): void {
  if (
    compilerWorkerScheduler.phase === 'ready' &&
    compilerWorkerScheduler.activeRequest === undefined &&
    !compilerWorkerScheduler.hasQueuedRequest &&
    testBindingController.hasPendingCase
  ) {
    dispatchPendingTestBinding();
  }
  if (!compilerWorkerScheduler.hasQueuedRequest || compilerWorkerScheduler.phase === 'busy') {
    refreshBlueprintImportPanel();
    return;
  }
  const worker = ensureCompilerWorker();
  if (compilerWorkerScheduler.phase !== 'ready') return;
  const dispatch = compilerWorkerScheduler.takeForDispatch();
  if (dispatch === undefined) return;
  let request: CompilerWorkerMessageRequest = dispatch.request;
  if (
    (request.kind === 'parse' || request.kind === 'import-blueprint') &&
    request.prototypeProfile !== undefined &&
    'identity' in request.prototypeProfile &&
    request.prototypeProfile.identity !== workerPrototypeIdentity &&
    activePrototypeProfile?.identity === request.prototypeProfile.identity
  ) {
    request = {
      ...request,
      prototypeProfile: {
        source: activePrototypeProfile.source,
        ...(request.prototypeProfile.kind === undefined
          ? {}
          : { kind: request.prototypeProfile.kind }),
        ...(activePrototypeProfile.factorioDumpMetadata === undefined
          ? {}
          : { factorioDumpMetadata: activePrototypeProfile.factorioDumpMetadata }),
        ...(activePrototypeProfile.assetManifest === undefined
          ? {}
          : { assetManifest: activePrototypeProfile.assetManifest }),
        expectedIdentity: request.prototypeProfile.identity,
      },
    };
  }
  const workerId = parserWorkerId;
  if (workerId === undefined)
    throw new Error('Compiler Worker scheduler lost its Worker identity.');
  if (request.kind === 'parse' || request.kind === 'import-blueprint') {
    compilerWorkerProgress.begin(workerId, request.revision);
  }
  worker.postMessage(request);
  refreshBlueprintImportPanel();
}

registerOfflineSupport();

function stopCompilation(): void {
  const worker = parserWorker;
  const workerId = parserWorkerId;
  const active = worker !== undefined && compilerWorkerScheduler.phase !== 'ready';
  if (!active && renderTimer === undefined && !compilerWorkerScheduler.hasQueuedRequest) return;
  cancelTestsForOperation('Compilation cancelled; tests were stopped.');
  if (renderTimer !== undefined) clearTimeout(renderTimer);
  renderTimer = undefined;
  if (workerBootstrapTimeout !== undefined) clearTimeout(workerBootstrapTimeout);
  workerBootstrapTimeout = undefined;
  worker?.terminate();
  parserWorker = undefined;
  parserWorkerId = undefined;
  workerPrototypeIdentity = undefined;
  if (workerId !== undefined) compilerWorkerScheduler.cancel(workerId);
  compilerWorkerProgress.clear();
  testBindingController.clearCompilerRevisions();
  invalidateBlueprintImportPreview('Compilation cancelled; convert again after recompilation.');
  parameterSourceRevision = undefined;
  parameterPanel.setAvailability(
    false,
    'Compilation cancelled. Recompile source to continue.',
    'invalid',
  );
  rollbackPendingPrototypeProfile('Compilation cancelled.');
  status.textContent = 'Compilation cancelled';
  status.dataset.state = 'warning';
  renderProofError('Compilation cancelled.');
}

requiredElement<HTMLButtonElement>('#compiler-stop').addEventListener('click', stopCompilation);

requiredElement<HTMLButtonElement>('#test-stop').addEventListener('click', () => {
  const active = compilerWorkerScheduler.activeRequest;
  if (
    active?.kind === 'bind-parameters' &&
    testBindingController.ownsCompilerRevision(active.revision)
  ) {
    stopCompilation();
    return;
  }
  cancelTestsForOperation('Test execution cancelled.');
});

prototypeProfileFile.addEventListener('change', () => {
  const files = [...(prototypeProfileFile.files ?? [])];
  if (files.length === 0) return;
  const selectionRevision = ++profileSelectionRevision;
  invalidateBlueprintImportPreview('Prototype profile selection changed; convert again.');
  profileBeforeSelection = activePrototypeProfile;
  profileBeforeSelectionIsBuiltin = activePrototypeProfileIsBuiltin;
  workerIdentityBeforeSelection = workerPrototypeIdentity;
  workerFactorioVersionBeforeSelection = workerPrototypeFactorioVersion;
  pendingProfileSelection = false;
  profileNotice = undefined;
  workerPrototypeIdentity = undefined;
  profileReady = false;
  setPrototypeProfileStatus(`${files.map(({ name }) => name).join(' + ')} · reading…`, 'pending');
  prototypeProfileClear.disabled = false;
  scheduleRender();
  const metadataName = (file: File): boolean =>
    /(^|[._-])(metadata|environment|profile)([._-]|$)/i.test(file.name);
  let sourceFile: File;
  let metadataFile: File | undefined;
  try {
    if (files.length === 1) {
      sourceFile = files[0]!;
    } else if (files.length === 2 && files.filter(metadataName).length === 1) {
      metadataFile = files.find(metadataName)!;
      sourceFile = files.find((file) => file !== metadataFile)!;
    } else {
      throw new Error(
        'Select one normalized prototype JSON, or exactly two files: a raw dump and a metadata JSON named metadata/environment/profile.',
      );
    }
  } catch (error) {
    const previous = profileBeforeSelection;
    profileReady = true;
    activePrototypeProfile = previous;
    activePrototypeProfileIsBuiltin = profileBeforeSelectionIsBuiltin;
    workerPrototypeIdentity = workerIdentityBeforeSelection;
    workerPrototypeFactorioVersion = workerFactorioVersionBeforeSelection;
    profileBeforeSelection = undefined;
    profileBeforeSelectionIsBuiltin = false;
    workerIdentityBeforeSelection = undefined;
    workerFactorioVersionBeforeSelection = undefined;
    const message = error instanceof Error ? error.message : String(error);
    profileRestoreError = previous === undefined ? message : undefined;
    setPrototypeProfileStatus(
      previous === undefined
        ? message
        : `${previous.name} · selection failed; previous profile kept`,
      previous === undefined ? 'invalid' : 'valid',
    );
    prototypeProfileClear.disabled = previous === undefined;
    if (previous === undefined) scheduleRender();
    return;
  }
  void Promise.all([sourceFile.text(), metadataFile?.text()])
    .then(([source, factorioDumpMetadata]) => {
      if (selectionRevision !== profileSelectionRevision) return;
      profileReady = true;
      profileRestoreError = undefined;
      pendingProfileSelection = true;
      activePrototypeProfile = {
        name: metadataFile === undefined ? sourceFile.name : `${sourceFile.name} + metadata`,
        source,
        ...(factorioDumpMetadata === undefined ? {} : { factorioDumpMetadata }),
      };
      activePrototypeProfileIsBuiltin = false;
      workerPrototypeIdentity = undefined;
      workerPrototypeFactorioVersion = undefined;
      setPrototypeProfileStatus(`${activePrototypeProfile.name} · validating…`, 'pending');
      prototypeProfileClear.disabled = false;
      prototypeProfileFile.value = '';
      scheduleRender();
    })
    .catch((error: unknown) => {
      if (selectionRevision !== profileSelectionRevision) return;
      profileReady = true;
      pendingProfileSelection = false;
      const previous = profileBeforeSelection;
      activePrototypeProfile = profileBeforeSelection;
      activePrototypeProfileIsBuiltin = profileBeforeSelectionIsBuiltin;
      workerPrototypeIdentity = workerIdentityBeforeSelection;
      workerPrototypeFactorioVersion = workerFactorioVersionBeforeSelection;
      profileBeforeSelection = undefined;
      profileBeforeSelectionIsBuiltin = false;
      workerIdentityBeforeSelection = undefined;
      workerFactorioVersionBeforeSelection = undefined;
      const message = `Cannot read profile: ${error instanceof Error ? error.message : String(error)}`;
      profileRestoreError = previous === undefined ? message : undefined;
      setPrototypeProfileStatus(
        previous === undefined
          ? message
          : `${previous.name} · new import failed; previous profile kept`,
        previous === undefined ? 'invalid' : 'valid',
      );
      prototypeProfileClear.disabled = previous === undefined;
      scheduleRender();
    });
});

prototypeProfileClear.addEventListener('click', () => {
  profileSelectionRevision += 1;
  invalidateBlueprintImportPreview('Prototype profile selection changed; convert again.');
  profileReady = true;
  profileRestoreError = undefined;
  profileNotice = undefined;
  pendingProfileSelection = false;
  profileBeforeSelection = undefined;
  profileBeforeSelectionIsBuiltin = false;
  workerIdentityBeforeSelection = undefined;
  workerFactorioVersionBeforeSelection = undefined;
  activePrototypeProfile = undefined;
  activePrototypeProfileIsBuiltin = false;
  workerPrototypeIdentity = undefined;
  workerPrototypeFactorioVersion = undefined;
  setPrototypeProfileStatus('None · ordinary circuits remain available', 'none');
  prototypeProfileClear.disabled = true;
  try {
    draftStorage?.setItem(PROFILE_SELECTION_KEY, '');
  } catch {
    setPrototypeProfileStatus(
      `${prototypeProfileStatus.textContent} · could not save selection`,
      'warning',
    );
  }
  scheduleRender();
});

async function restorePrototypeProfile(): Promise<void> {
  const selectionRevision = profileSelectionRevision;
  let selection: string | null;
  try {
    selection = draftStorage?.getItem(PROFILE_SELECTION_KEY) ?? null;
  } catch {
    selection = null;
  }
  if (selection === null) {
    prototypeProfileTitle.textContent = builtinPrototypeAsset.name;
    prototypeProfileState.textContent = 'Loading…';
    prototypeProfileState.dataset.state = 'pending';
    prototypeProfileState.hidden = false;
  }
  try {
    const savedProfile =
      selection !== null && selection !== ''
        ? await browserPrototypeProfileStore(selection).load()
        : undefined;
    const builtinProfile =
      selection === null
        ? await fetchBuiltinPrototypeAsset().then(({ source, assetManifest }) => ({
            name: builtinPrototypeAsset.name,
            source,
            assetManifest,
          }))
        : undefined;
    if (selectionRevision !== profileSelectionRevision) return;
    const resolved = resolvePrototypeProfileSelection(selection, savedProfile, builtinProfile);
    if (resolved.kind === 'builtin' || resolved.kind === 'custom') {
      activePrototypeProfile = resolved.profile;
      activePrototypeProfileIsBuiltin = resolved.kind === 'builtin';
      workerPrototypeFactorioVersion = undefined;
      profileRestoreError = undefined;
      setPrototypeProfileStatus(`${resolved.profile.name} · restoring…`, 'pending');
      prototypeProfileClear.disabled = false;
    } else if (resolved.kind === 'disabled') {
      activePrototypeProfile = undefined;
      activePrototypeProfileIsBuiltin = false;
      workerPrototypeFactorioVersion = undefined;
      setPrototypeProfileStatus('None · ordinary circuits remain available', 'none');
      prototypeProfileClear.disabled = true;
    } else if (resolved.kind === 'builtin-unavailable') {
      activePrototypeProfile = undefined;
      activePrototypeProfileIsBuiltin = false;
      workerPrototypeFactorioVersion = undefined;
      profileRestoreError = undefined;
      setPrototypeProfileStatus(resolved.message, 'warning');
      prototypeProfileClear.disabled = true;
    } else {
      activePrototypeProfile = undefined;
      activePrototypeProfileIsBuiltin = false;
      workerPrototypeFactorioVersion = undefined;
      throw new Error(resolved.message);
    }
  } catch (error) {
    if (selectionRevision !== profileSelectionRevision) return;
    if (selection === null) {
      activePrototypeProfile = undefined;
      activePrototypeProfileIsBuiltin = false;
      profileRestoreError = undefined;
      const message =
        error instanceof Error ? error.message : 'The built-in prototype profile could not load.';
      setPrototypeProfileStatus(`${message} Ordinary circuits remain available.`, 'warning');
      prototypeProfileClear.disabled = true;
      profileReady = true;
      render();
      return;
    }
    profileRestoreError =
      error instanceof Error ? error.message : 'Prototype profile restoration failed.';
    setPrototypeProfileStatus(profileRestoreError, 'invalid');
    prototypeProfileClear.disabled = false;
  }
  if (selectionRevision !== profileSelectionRevision) return;
  profileReady = true;
  render();
}
void restorePrototypeProfile();
