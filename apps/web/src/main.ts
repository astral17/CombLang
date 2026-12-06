import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type {
  BlueprintExportAdvisory,
  BlueprintJsonProjection,
  BlueprintPresentationSidecar,
  FactorioBlueprintJson,
} from '@comblang/compiler/blueprint-json';
import type { CircuitProducerNode } from '@comblang/compiler/ir';
import type { SignalId } from '@comblang/factorio';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import {
  offsetToPosition,
  sourceFileId,
  sourceSpan,
  type Diagnostic,
  type NetworkId,
} from '@comblang/shared';
import type { SourceParameterOverride } from '@comblang/runtime/source-parameter-binding';
import {
  SourceProjectCompletionIndex,
  type SourceProjectCompletionRole,
  SourceProjectModuleReference,
  SourceProjectOperatorExplanation,
  SourceProjectOperatorRole,
  SourceProjectSnapshot,
} from '@comblang/language';

import {
  blueprintExportFailure,
  exportConcreteBlueprintWithSourceComments,
  type BlueprintExportResult,
} from './blueprint-export.js';
import { blueprintJsonForArtifact } from './blueprint-demo.js';
import {
  blueprintExportRequest,
  blueprintExportWorkerFailureIsCurrent,
  selectBlueprintPanel,
  blueprintCopyIsCurrent,
  encodeBlueprintPanelExchangeString,
  type BlueprintPanelView,
} from './blueprint-panel.js';
import './blueprint-schema-catalog.js';
import { builtinPrototypeAsset, fetchBuiltinPrototypeAsset } from './builtin-prototype-asset.js';
import {
  codeMirrorInputPolicy,
  createSourceEditor,
  type OperatorHoverProvider,
  type SourceEditor,
  type SourceEditorDiagnosticActionProvider,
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
  COMPILER_WORKER_BOOTSTRAP_NOTICE_DELAY_MS,
  CompilerWorkerScheduler,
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
import type { SourceDraftStorage } from './source-draft.js';
import { formatSourceDiagnostic, sourcePreviewDiagnostic } from './source-diagnostics.js';
import {
  bindEachConcreteCopyHintPreference,
  loadEachConcreteCopyHintPreference,
  visibleWorkbenchDiagnostics,
  workbenchDiagnosticPolicy,
} from './diagnostic-preferences.js';
import {
  createEachConcreteCopyCodeAction,
  createEachConcreteCopyEditPlanner,
} from './each-concrete-copy-code-action.js';
import { sourceNavigationRange, testFailureRange } from './source-navigation.js';
import {
  renderNativeDeciderInspector,
  type NativeDeciderInspectorState,
} from './physical-blueprint-labels.js';
import { inspectPlacementOrigin } from './circuit-schematic-placement.js';
import {
  bindPlacementEditControls,
  createPlacementEditController,
  inspectPlacementEditCapability,
  placementCandidateProjectSnapshot,
  type PlacementEditController,
  type PlacementEditControllerState,
  type PlacementEditContext,
  type PlacementEditProposal,
} from './placement-edit.js';
import type { PlacementCandidate } from './placement-candidate.js';
import { compilePlacementCandidateInWorker } from './placement-candidate-worker.js';
import { sourceCircuitSummary, type SourceCircuitSummary } from './source-demo.js';
import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
} from './source-circuit-artifact.js';
import { sampleSource } from './sample-source.js';
import { sampleTests } from './sample-tests.js';
import { LiveValuesPaging, revealHistoryRow } from './live-simulation-navigation.js';
import { createPhysicalBlueprintSchematicView } from './physical-blueprint-schematic-view.js';
import { createCircuitSchematicLiveView } from './circuit-schematic-live-view.js';
import { createSourceSchematicChooserView } from './source-schematic-chooser-view.js';
import { SourceOriginQueryState } from './source-schematic-navigation.js';
import {
  renderSchematicPortWindow,
  schematicDirectionLabel,
} from './circuit-schematic-inspector.js';
import {
  sourceCommentPreviewByOwner,
  sourceCommentPreviewForSelection,
} from './source-comment-preview.js';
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
import {
  addWorkbenchProjectFile,
  addWorkbenchProjectFolder,
  createWorkbenchProject,
  DEFAULT_CIRCUIT_PATH,
  DEFAULT_TEST_PATH,
  editWorkbenchProjectFile,
  loadWorkbenchProject,
  commitWorkbenchProjectImport,
  removeWorkbenchProjectFile,
  readWorkbenchProjectImportFile,
  renameWorkbenchProjectFile,
  saveWorkbenchProject,
  serializeWorkbenchProjectDocument,
  setWorkbenchActiveFile,
  setWorkbenchCircuitEntry,
  setWorkbenchTestEntry,
  type WorkbenchProjectState,
  type WorkbenchProjectStorage,
  type WorkbenchProjectUpdate,
  type WorkbenchProjectImportRequest,
  WorkbenchProjectImportRequestGate,
} from './workbench-project.js';
import {
  loadWorkbenchOpenFileState,
  persistWorkbenchOpenFileStateForSavedProject,
  renameWorkbenchOpenFileTab,
  resetWorkbenchOpenFiles,
} from './workbench-open-file-tabs.js';
import {
  buildProjectFileTree,
  projectFileDropPath,
  type ProjectFileFolder,
} from './project-file-tree.js';
import { TestTracePanel } from './test-trace-panel.js';
import { nextEnabledTabIndex } from './tab-list-navigation.js';
import type { ProjectFileReferenceResponse } from './project-file-reference.js';
import {
  projectDefinitionResponseMatches,
  type ProjectDefinitionQueryIdentity,
  type ProjectDefinitionRequest,
  type ProjectDefinitionResponse,
} from './project-definition.js';
import {
  projectOperatorExplanationResponseMatches,
  type ProjectOperatorExplanationRequest,
  type ProjectOperatorExplanationResponse,
  type ProjectOperatorQueryIdentity,
} from './project-definition.js';
import { operatorExplanationText } from './operator-explanation-text.js';
import { createSourceProjectCompletionSource } from './project-completions.js';
import {
  activateWorkbenchTestInspection,
  activateWorkbenchBlueprintTool,
  activateWorkbenchDocument,
  activateWorkbenchMobilePanel,
  activateWorkbenchOutput,
  activateWorkspaceInspection,
  applyWorkbenchSchematicSelection,
  clearWorkbenchTestSelection,
  initialWorkbenchViewState,
  isWorkbenchTestRunSnapshotCurrent,
  reconcileWorkbenchTestRun,
  selectedWorkbenchDockView,
  selectWorkbenchTest,
  testCaseDisplayStatus,
  transitionWorkbenchProjectActiveFile,
  toggleWorkbenchPanel,
  type EditableDocumentSnapshot,
  type WorkbenchDocumentId,
  type WorkbenchBlueprintToolId,
  type WorkbenchCollapsiblePanel,
  type WorkbenchOutputPanelId,
  type WorkbenchTestRunSnapshot,
} from './workbench-view-state.js';
import type {
  TestWorkerBindRequest,
  TestWorkerResponse,
  TestWorkerProjectSourceRequest,
  TestWorkerTestedResponse,
} from './test-worker-protocol.js';
import {
  shouldTerminateTestRunForInvalidation,
  TestBindingController,
  type TestBindingRunSnapshot,
} from './test-binding-controller.js';
import { displayNetworkName, signalLabel } from './timeline-view.js';
import { SimulationWorkerClient } from './simulation-worker-client.js';
import type { SimulationWorkerResponse } from './simulation-worker-protocol.js';
import {
  availableTickRangeLabel,
  evictedTickMessage,
  simulationTickRequestError,
} from './simulation-tick-range.js';
import {
  SimulationNetworkSelectController,
  type SimulationNetworkOption,
  type SimulationNetworkSelectPort,
} from './simulation-network-select.js';
import {
  SimulationStateEditController,
  runSimulationStateCallback,
} from './simulation-state-edit.js';
import {
  SimulationTransportController,
  type SimulationBranchConfirmation,
  type SimulationResetConfirmation,
} from './simulation-transport.js';
import {
  SIMULATION_VIEW_MAX_NETWORKS,
  SIMULATION_VIEW_MAX_SIGNALS,
  type SimulationDetailView,
  type SimulationNetworkDescriptor,
  type SimulationNetworkPage,
  type SimulationOverviewView,
  type SimulationValuesMatrix,
} from './simulation-worker-views.js';
import type {
  CircuitSchematicLiveValuesRequest,
  CircuitSchematicLiveValuesResult,
} from './circuit-schematic-live-view.js';
import {
  clampWorkbenchPanelDimension,
  workbenchPanelDimensionBounds,
  type ResizableWorkbenchPanel,
} from './workbench-panel-resize.js';
import {
  closeWorkbenchSecondaryEditor,
  closeWorkbenchEditorFile,
  collapseWorkbenchEditorGroupsToFile,
  createWorkbenchEditorGroups,
  foldWorkbenchEditorSecondaryTabsToPrimary,
  focusWorkbenchEditorGroup,
  reconcileWorkbenchEditorGroups,
  renameWorkbenchEditorGroupFile,
  restoreWorkbenchEditorGroups,
  requestWorkbenchEditorFile,
  workbenchEditorBindingMatches,
  workbenchEditorBindingOwnsFile,
  workbenchEditorGroupForPath,
  workbenchEditorGroupFiles,
  type WorkbenchEditorBinding,
  type WorkbenchEditorGroupId,
  type WorkbenchEditorGroupsState,
} from './workbench-editor-groups.js';
import {
  createWorkbenchEditorApplicationFile,
  materializeWorkbenchEditorApplication,
  moveWorkbenchEditorApplicationFile,
  replaceWorkbenchEditorApplicationFile,
  selectWorkbenchEditorApplicationFile,
  type WorkbenchEditorApplicationState,
  type WorkbenchEditorMountDraft,
} from './workbench-editor-application.js';
import {
  canDropWorkbenchEditorTab,
  canShowWorkbenchEditorSecondaryDropTarget,
  decodeWorkbenchEditorTabDrag,
  encodeWorkbenchEditorTabDrag,
  WORKBENCH_EDITOR_TAB_DRAG_TYPE,
  type WorkbenchEditorTabDrag,
} from './workbench-editor-tab-drag.js';
import {
  sameWorkbenchEditorVisibilityIdentity,
  visibleWorkbenchEditorIdentity,
  workbenchEditorVisibilityKey,
  type WorkbenchEditorVisibilityIdentity,
  type WorkbenchEditorVisibilityState,
} from './workbench-editor-visibility.js';
import type {
  BrowserPrototypeProfile,
  CompilerWorkerBlueprintExportResponse,
  CompilerWorkerBindRequest,
  CompilerWorkerImportRequest,
  CompilerWorkerMessageRequest,
  CompilerWorkerMessageResponse,
  CompilerWorkerProjectRequest,
  CompilerWorkerRequest,
} from './worker-protocol.js';
import './styles.css';
import './desktop-workbench.css';

function tabDraftStorage(): SourceDraftStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

const draftStorage = tabDraftStorage();
function localWorkbenchStorage(): WorkbenchProjectStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const workbenchStorage = localWorkbenchStorage();
let showEachConcreteCopyHint = loadEachConcreteCopyHintPreference(workbenchStorage);
const loadedWorkbenchProject = loadWorkbenchProject(
  workbenchStorage,
  draftStorage,
  sampleSource,
  sampleTests,
);
let workbenchProject: WorkbenchProjectState = loadedWorkbenchProject.project;
let workbenchProjectWritable = loadedWorkbenchProject.writable;
let workbenchProjectStorageMessage = loadedWorkbenchProject.saveMessage ?? '';
let workbenchProjectSaved =
  loadedWorkbenchProject.writable && loadedWorkbenchProject.saveMessage === undefined;
let pendingWorkbenchImport:
  | {
      readonly project: WorkbenchProjectState;
      readonly expectedCurrent: WorkbenchProjectState;
      readonly fileName: string;
    }
  | undefined;
const workbenchProjectImportRequests = new WorkbenchProjectImportRequestGate();
let projectFileReferenceRequestId = 0;
function projectFileText(path: string | undefined): string {
  return workbenchProject.snapshot.files.find((file) => file.path === path)?.text ?? '';
}
const initialActiveFile = workbenchProject.activeFile;
let workbenchEditorGroups = createWorkbenchEditorGroups(initialActiveFile);
let desktopSidecarKind: 'schematic' | 'editor' | undefined;
const initialWorkbenchTransition = transitionWorkbenchProjectActiveFile(
  initialWorkbenchViewState,
  initialActiveFile,
  workbenchProject.snapshot.testEntry,
);
const initialWorkbenchDocument = initialWorkbenchTransition.editableDocument;
const initialSource = projectFileText(
  initialActiveFile === workbenchProject.snapshot.testEntry
    ? workbenchProject.snapshot.circuitEntry
    : initialActiveFile,
);
const initialTests = projectFileText(workbenchProject.snapshot.testEntry);

function requiredElement<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);
  if (element === null) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

function simulationNetworkSelectPort(select: HTMLSelectElement): SimulationNetworkSelectPort {
  return {
    get value() {
      return select.value;
    },
    set value(value: string) {
      select.value = value;
    },
    options() {
      return [...select.options].map((option) => ({
        id: option.value,
        label: option.textContent ?? option.value,
      }));
    },
    replace(options: readonly SimulationNetworkOption[]) {
      select.replaceChildren(
        ...options.map((option) =>
          Object.assign(document.createElement('option'), {
            value: option.id,
            textContent: option.label,
          }),
        ),
      );
    },
  };
}

const sourceHost = requiredElement<HTMLElement>('#source-editor');
const projectFileList = requiredElement<HTMLElement>('#project-file-list');
const mobileFileSearchToggle = requiredElement<HTMLButtonElement>('#mobile-file-search-toggle');
const mobileFileDrawerClose = requiredElement<HTMLButtonElement>('#mobile-file-drawer-close');
const mobileFileSearchField = requiredElement<HTMLLabelElement>('#mobile-file-search-field');
const mobileFileSearch = requiredElement<HTMLInputElement>('#mobile-file-search');
const projectFileCreate = requiredElement<HTMLButtonElement>('#project-file-create');
const projectFolderCreate = requiredElement<HTMLButtonElement>('#project-folder-create');
const projectCreateForm = requiredElement<HTMLFormElement>('#project-create-form');
const projectCreatePath = requiredElement<HTMLInputElement>('#project-create-path');
const projectCreateLabel = requiredElement<HTMLLabelElement>('#project-create-label');
const projectCreateError = requiredElement<HTMLOutputElement>('#project-create-error');
const projectCreateCancel = requiredElement<HTMLButtonElement>('#project-create-cancel');
const projectCreateSubmit = requiredElement<HTMLButtonElement>('#project-create-submit');
const projectDropSurface = requiredElement<HTMLElement>('.project-explorer');
const projectRootDropZone = requiredElement<HTMLElement>('#project-root-drop-zone');
let projectPathEdit:
  | {
      readonly kind: 'file' | 'folder' | 'rename';
      readonly sourcePath?: string;
      readonly folder: string;
      readonly initiator: HTMLElement;
      confirmation?: {
        readonly project: WorkbenchProjectState;
        readonly path: string;
        readonly update: Extract<WorkbenchProjectUpdate, { readonly ok: true }>;
      };
    }
  | undefined;
let draggedProjectFile:
  { readonly path: string; readonly project: WorkbenchProjectState } | undefined;
let projectDragTarget: HTMLElement | undefined;
let projectDragExpandTimer: number | undefined;
const PROJECT_FILE_DRAG_TYPE = 'application/x-comblang-project-file';
let draggedWorkbenchEditorTab: WorkbenchEditorTabDrag | undefined;
let workbenchProjectGeneration = 0;
let workbenchEditorTabDragSequence = 0;
let workbenchEditorTabDropTarget: HTMLElement | undefined;
let selectedProjectFolder = '';
const projectStorageStatus = requiredElement<HTMLOutputElement>('#project-storage-status');
const projectExportButton = requiredElement<HTMLButtonElement>('#project-export');
const projectImportButton = requiredElement<HTMLButtonElement>('#project-import');
const projectImportInput = requiredElement<HTMLInputElement>('#project-import-file');
const projectImportDialog = requiredElement<HTMLDialogElement>('#project-import-dialog');
const projectImportSummary = requiredElement<HTMLElement>('#project-import-summary');
const projectImportFiles = requiredElement<HTMLUListElement>('#project-import-files');
const projectImportCancel = requiredElement<HTMLButtonElement>('#project-import-cancel');
const projectImportApply = requiredElement<HTMLButtonElement>('#project-import-apply');
const projectActiveFileLabel = requiredElement<HTMLOutputElement>('#project-active-file');
const desktopCircuitEntry = requiredElement<HTMLOutputElement>('#desktop-circuit-entry');
const projectSetCircuit = requiredElement<HTMLButtonElement>('#project-set-circuit');
const projectSetTest = requiredElement<HTMLButtonElement>('#project-set-test');
const projectClearTest = requiredElement<HTMLButtonElement>('#project-clear-test');
const projectEditorTabs = requiredElement<HTMLElement>('#project-editor-tabs');
const secondaryProjectEditorTabs = requiredElement<HTMLElement>('#secondary-project-editor-tabs');
const desktopSchematicOpenBeside = requiredElement<HTMLButtonElement>(
  '#desktop-schematic-open-beside',
);
const desktopSchematicView = requiredElement<HTMLButtonElement>('#desktop-schematic-view');
const desktopSchematicClose = requiredElement<HTMLButtonElement>('#desktop-schematic-close');
const documentViews = requiredElement<HTMLElement>('.document-views');
const editorSecondaryDropTarget = requiredElement<HTMLElement>('#editor-secondary-drop-target');
const schematicSidecar = requiredElement<HTMLElement>('#schematic-sidecar');
const desktopSecondaryProjectGroup = requiredElement<HTMLElement>(
  '#desktop-secondary-project-group',
);
const schematicSidecarDefinition = requiredElement<HTMLButtonElement>(
  '#schematic-sidecar-go-to-definition',
);
const schematicDocument = requiredElement<HTMLElement>('#schematic-document');
const schematicDocumentPosition = document.createComment('Central schematic document');
schematicDocument.before(schematicDocumentPosition);
const sourceDocument = requiredElement<HTMLElement>('#source-document');
const sourceDocumentPosition = document.createComment('Primary source document position');
sourceDocument.after(sourceDocumentPosition);
const testsDocument = requiredElement<HTMLElement>('#tests-document');
const testsDocumentPosition = document.createComment('Primary tests document position');
testsDocument.after(testsDocumentPosition);
const secondaryEditorDocument = requiredElement<HTMLElement>('#secondary-editor-document');
const secondaryEditorDocumentPosition = document.createComment(
  'Secondary editor document position',
);
secondaryEditorDocument.after(secondaryEditorDocumentPosition);
const secondaryEditorHost = requiredElement<HTMLElement>('#secondary-editor');
const desktopOpenTests = requiredElement<HTMLButtonElement>('#desktop-open-tests');
const initialOpenFileState = loadWorkbenchOpenFileState(
  workbenchProjectSaved ? workbenchStorage : undefined,
  workbenchProject,
);
const desktopOpenFiles = new Set(initialOpenFileState.openFiles);
workbenchEditorGroups = restoreWorkbenchEditorGroups(
  workbenchEditorGroups,
  [...desktopOpenFiles],
  initialOpenFileState.editorGroups,
);
const sourceGoToDefinition = requiredElement<HTMLButtonElement>('#source-go-to-definition');
const testGoToDefinition = requiredElement<HTMLButtonElement>('#test-go-to-definition');
const sourceExplainOperator = requiredElement<HTMLButtonElement>('#source-explain-operator');
const testExplainOperator = requiredElement<HTMLButtonElement>('#test-explain-operator');
const sourceOperatorExplanation = requiredElement<HTMLDivElement>('#source-operator-explanation');
const testOperatorExplanation = requiredElement<HTMLDivElement>('#test-operator-explanation');
const workbenchShell = requiredElement<HTMLElement>('#workbench-shell');
const mobileWorkbenchShade = requiredElement<HTMLButtonElement>('#mobile-workbench-shade');
const mobileRecordedContext = requiredElement<HTMLDivElement>('#mobile-recorded-context');
const mobileRecordedStatus = requiredElement<HTMLOutputElement>('#mobile-recorded-status');
const mobileContextLive = requiredElement<HTMLButtonElement>('#mobile-context-live');
const testShowSchematic = requiredElement<HTMLButtonElement>('#test-show-schematic');
const documentPanels: Readonly<Record<WorkbenchDocumentId, HTMLElement>> = {
  source: requiredElement<HTMLElement>('#source-document'),
  tests: requiredElement<HTMLElement>('#tests-document'),
  schematic: schematicDocument,
};
const outputPanels: Readonly<Record<WorkbenchOutputPanelId, HTMLElement>> = {
  tests: requiredElement<HTMLElement>('#test-output-view'),
};
const blueprintToolPanels = {
  import: requiredElement<HTMLElement>('#blueprint-import-view'),
  export: requiredElement<HTMLElement>('#blueprint-document'),
} as const;
const outputDock = requiredElement<HTMLElement>('.output-dock');
const blueprintToolHost = requiredElement<HTMLElement>('#blueprint-tool-host');
const blueprintToolHeading = requiredElement<HTMLElement>('#blueprint-tool-heading-text');
const blueprintToolClose = requiredElement<HTMLButtonElement>('#blueprint-tool-close');
const testStopButton = requiredElement<HTMLButtonElement>('#test-stop');
const inspectorViews = {
  workspace: requiredElement<HTMLElement>('#live-inspector'),
  test: requiredElement<HTMLElement>('#test-inspector'),
};
const inspectorTestTab = requiredElement<HTMLButtonElement>('#inspector-test-tab');
const inspectorTabs = requiredElement<HTMLElement>('.inspector-tabs');
const propertiesPanel = requiredElement<HTMLElement>('#properties-panel');
const inspectorPanel = requiredElement<HTMLElement>('#inspector-panel');
const explorerPanel = requiredElement<HTMLElement>('#explorer-panel');
const debugWorkspace = requiredElement<HTMLElement>('#debug-workspace');
const debugWorkspaceHeader = requiredElement<HTMLElement>('#debug-workspace-header');
const debugWorkspaceContent = requiredElement<HTMLElement>('#debug-workspace-content');
const simulationToolbar = requiredElement<HTMLElement>('.simulation-toolbar');
const debugWorkspaceContext = requiredElement<HTMLElement>('.debug-workspace-context');
const debugWorkspaceOutputControls = requiredElement<HTMLElement>(
  '.debug-workspace-output-controls',
);
const mobileDebugStatus = requiredElement<HTMLOutputElement>('#mobile-debug-status');
const testExplorerStatus = requiredElement<HTMLOutputElement>('#test-explorer-status');
const desktopTestSummary = requiredElement<HTMLOutputElement>('#desktop-test-summary');
const testExplorerEmpty = requiredElement<HTMLParagraphElement>('#test-explorer-empty');
const testExplorerList = requiredElement<HTMLElement>('#test-explorer-list');
const editorMode = requiredElement<HTMLButtonElement>('#editor-mode');
const editorLabel = requiredElement<HTMLElement>('#editor-label');
const editorInputDiagnosticsToggle = requiredElement<HTMLButtonElement>(
  '#editor-input-diagnostics-toggle',
);
const eachConcreteCopyHint = requiredElement<HTMLInputElement>('#each-concrete-copy-hint');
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
const explorerCompileStatus = requiredElement<HTMLElement>('#explorer-compile-status');
const desktopCompileStatus = requiredElement<HTMLElement>('#desktop-compile-status');
const compileStatusGroup = requiredElement<HTMLElement>('.header-compile-status');
const workspaceHeader = requiredElement<HTMLElement>('.workspace-header');
const prototypeEnvironment = requiredElement<HTMLElement>('.prototype-environment');
const desktopEnvironment = requiredElement<HTMLElement>('#desktop-environment');
const desktopLayout = window.matchMedia('(min-width: 861px)');
if (!desktopLayout.matches && workbenchEditorGroups.secondaryTabs.length > 0) {
  workbenchEditorGroups = restoreWorkbenchEditorGroups(workbenchEditorGroups, [
    ...desktopOpenFiles,
  ]);
} else if (workbenchEditorGroups.secondaryTabs.length > 0) {
  desktopSidecarKind = 'editor';
}
function placeWorkspaceStatus(): void {
  const host = desktopLayout.matches ? desktopCompileStatus : explorerCompileStatus;
  host.append(compileStatusGroup);
  (desktopLayout.matches ? desktopEnvironment : workspaceHeader).append(prototypeEnvironment);
}
placeWorkspaceStatus();
const proof = requiredElement<HTMLElement>('.proof');
const proofTitle = requiredElement<HTMLHeadingElement>('#proof-title');
const waveform = requiredElement<HTMLElement>('#waveform');
const waveformNetwork = requiredElement<HTMLSelectElement>('#waveform-network');
const waveformViewLabel = requiredElement<HTMLElement>('#waveform-view-label');
const liveValuesTab = requiredElement<HTMLButtonElement>('#live-values-tab');
const liveHistoryTab = requiredElement<HTMLButtonElement>('#live-history-tab');
const liveValuesView = requiredElement<HTMLElement>('#live-values-view');
const liveHistoryView = requiredElement<HTMLElement>('#live-history-view');
const liveValuesTable = requiredElement<HTMLElement>('#live-values-table');
const selectedNetworkEmpty = requiredElement<HTMLElement>('#selected-network-empty');
const liveValuesPrevious = requiredElement<HTMLButtonElement>('#live-values-prev');
const liveValuesNext = requiredElement<HTMLButtonElement>('#live-values-next');
const liveValuesPageStatus = requiredElement<HTMLOutputElement>('#live-values-page');
const liveValuesNetworkPaging = requiredElement<HTMLElement>('#live-values-paging');
const liveValuesSignalPaging = requiredElement<HTMLElement>('#live-values-signal-paging');
const liveValuesSignalPrevious = requiredElement<HTMLButtonElement>('#live-values-signals-prev');
const liveValuesSignalNext = requiredElement<HTMLButtonElement>('#live-values-signals-next');
const liveValuesSignalPage = requiredElement<HTMLOutputElement>('#live-values-signals-page');
const schematicValuesDetails = requiredElement<HTMLDetailsElement>(
  '#selected-network-values-details',
);
const simulationStatus = requiredElement<HTMLOutputElement>('#simulation-status');
const simulationReset = requiredElement<HTMLButtonElement>('#simulation-reset');
const simulationPlay = requiredElement<HTMLButtonElement>('#simulation-play');
const simulationPlayLabel = requiredElement<HTMLSpanElement>('#simulation-play-label');
const simulationStop = requiredElement<HTMLButtonElement>('#simulation-stop');
const simulationStep = requiredElement<HTMLButtonElement>('#simulation-step');
const simulationTick = requiredElement<HTMLInputElement>('#simulation-tick');
const simulationSelectTick = requiredElement<HTMLButtonElement>('#simulation-select-tick');
const simulationStepCount = requiredElement<HTMLInputElement>('#simulation-step-count');
const simulationRun = requiredElement<HTMLButtonElement>('#simulation-run');
const simulationLatest = requiredElement<HTMLButtonElement>('#simulation-latest');
const simulationConfirmationDialog = requiredElement<HTMLDialogElement>('#simulation-confirmation');
const simulationConfirmationTitle = requiredElement<HTMLElement>('#simulation-confirmation-title');
const simulationConfirmationDetail = requiredElement<HTMLElement>(
  '#simulation-confirmation-detail',
);
const simulationConfirmationAccept = requiredElement<HTMLButtonElement>(
  '#simulation-confirmation-accept',
);
const simulationConfirmationCancel = requiredElement<HTMLButtonElement>(
  '#simulation-confirmation-cancel',
);
const timelineWindow = requiredElement<HTMLInputElement>('#timeline-window');
const mobileSimulationFooter = requiredElement<HTMLElement>('#mobile-simulation-footer');
const mobileTransportActions = requiredElement<HTMLElement>('#mobile-transport-actions');
const mobileTickMenu = requiredElement<HTMLDetailsElement>('#mobile-tick-menu');
const mobileTickLabel = requiredElement<HTMLElement>('#mobile-tick-label');
const mobileTickControls = requiredElement<HTMLElement>('#mobile-tick-controls');
const mobileLiveViewTitle = requiredElement<HTMLElement>('#mobile-live-view-title');
const mobileLiveTickStatus = requiredElement<HTMLOutputElement>('#mobile-live-tick-status');
const networkOptionsPrevious = requiredElement<HTMLButtonElement>('#network-options-prev');
const networkOptionsNext = requiredElement<HTMLButtonElement>('#network-options-next');
const networkOptionsPageStatus = requiredElement<HTMLOutputElement>('#network-options-page');
const networkOptionsPaging = requiredElement<HTMLElement>('#network-options-paging');
const overviewNetworkPaging = requiredElement<HTMLElement>('#overview-network-paging');
const overviewNetworkPrevious = requiredElement<HTMLButtonElement>('#overview-network-prev');
const overviewNetworkNext = requiredElement<HTMLButtonElement>('#overview-network-next');
const overviewNetworkPageStatus = requiredElement<HTMLOutputElement>('#overview-network-page');
const detailSignalPaging = requiredElement<HTMLElement>('#detail-signal-paging');
const detailSignalPrevious = requiredElement<HTMLButtonElement>('#detail-signal-prev');
const detailSignalNext = requiredElement<HTMLButtonElement>('#detail-signal-next');
const detailSignalPageStatus = requiredElement<HTMLOutputElement>('#detail-signal-page');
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
const waveformNetworkTargets = new SimulationNetworkSelectController(
  simulationNetworkSelectPort(waveformNetwork),
  { emptyOption: { id: '', label: 'All Networks' } },
);
const stateNetworkTargets = new SimulationNetworkSelectController(
  simulationNetworkSelectPort(stateNetwork),
  { defaultToFirst: true },
);
const blueprintStatus = requiredElement<HTMLOutputElement>('#blueprint-status');
const blueprintAdvisories = requiredElement<HTMLElement>('#blueprint-advisories');
const blueprintResult = requiredElement<HTMLPreElement>('#blueprint-result');
const copyBlueprintButtons = [
  requiredElement<HTMLButtonElement>('#copy-blueprint'),
  requiredElement<HTMLButtonElement>('#desktop-copy-blueprint'),
];
const includeNumericParameters = requiredElement<HTMLInputElement>('#blueprint-parameters');
const includeSourceComments = requiredElement<HTMLInputElement>('#blueprint-source-comments');
const schematicSelectionPanel = requiredElement<HTMLElement>('#schematic-selection-details');
const schematicSelectionContext = requiredElement<HTMLElement>('#schematic-selection-context');
const schematicSelectionTitle = requiredElement<HTMLHeadingElement>('#schematic-selection-title');
const schematicSelectionFields = requiredElement<HTMLElement>('#schematic-selection-fields');
const schematicTechnicalFields = requiredElement<HTMLElement>('#schematic-technical-fields');
const schematicTechnicalDetails = requiredElement<HTMLDetailsElement>(
  '#schematic-technical-details',
);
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
const placementEditControlsSection = requiredElement<HTMLDetailsElement>(
  '#placement-edit-controls',
);
const placementEditX = requiredElement<HTMLInputElement>('#placement-edit-x');
const placementEditY = requiredElement<HTMLInputElement>('#placement-edit-y');
const placementEditPreviewButton = requiredElement<HTMLButtonElement>('#placement-edit-preview');
const placementEditCancelButton = requiredElement<HTMLButtonElement>('#placement-edit-cancel');
const placementEditApplyButton = requiredElement<HTMLButtonElement>('#placement-edit-apply');
const placementEditWarningAcceptance = requiredElement<HTMLLabelElement>(
  '#placement-edit-warning-acceptance',
);
const placementEditAcceptWarnings = requiredElement<HTMLInputElement>(
  '#placement-edit-accept-warnings',
);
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
  requestSelectedNetworkValues,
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
let workbenchViewState = initialWorkbenchTransition.viewState;
let mobileDebugOpen = false;
let mobileFilesOpen = false;
let lastEditableDocument: 'source' | 'tests' = initialWorkbenchDocument;
let renderedPlacementInspectionContext = workbenchViewState.inspectionContext.kind;
let selectedSchematicNode: SchematicNode | undefined;
let mobilePropertiesDismissed = false;
let recordedTestSchematicNotice: string | undefined;
let selectedDeciderInspectorKey = '';
let selectedDeciderInspectorState: NativeDeciderInspectorState = {
  section: 'conditions',
  page: 0,
};
let sourceCommentPreviews: ReadonlyMap<string, string> = new Map();
let placementEditController: PlacementEditController | undefined;
let displayedPlacementCandidate: PlacementCandidate | undefined;
let displayedPlacementCandidateDragGeneration = 0;
let placementCameraPreservedForStatus = '';
let placementEditInputIdentity = '';
let selectedNetworkParticipantNodeId: string | undefined;
let selectedNetworkParticipantPage = 0;
const sourceOriginQueryState = new SourceOriginQueryState();
let schematicBuildIdentity = 0;
const circuitSchematic = createPhysicalBlueprintSchematicView(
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
    if (node === undefined || reason === 'explicit') mobilePropertiesDismissed = false;
    if (node === undefined || reason === 'clear') {
      recordedTestSchematicNotice = undefined;
    } else if (reason === 'explicit') {
      recordedTestSchematicNotice = undefined;
      if (node.kind === 'network' && workbenchViewState.inspectionContext.kind === 'test') {
        const previousInspection = testTracePanel.inspectionState();
        const retainedInspectionMessage =
          previousInspection === undefined
            ? 'No recorded Network values are selected in the Test dock.'
            : 'The Test dock keeps its recorded selection.';
        const selectedTest = workbenchViewState.selectedTest;
        const runSnapshot = currentTestRunSnapshot;
        const schematicIdentity = circuitSchematic.currentIdentity();
        if (
          selectedTest === undefined ||
          runSnapshot === undefined ||
          selectedTest.runRevision !== runSnapshot.runRevision ||
          !testRunSnapshotIsCurrent(runSnapshot)
        ) {
          recordedTestSchematicNotice = `The selected Test run is no longer current. ${retainedInspectionMessage}`;
        } else if (
          schematicIdentity === undefined ||
          !isCircuitSchematicCurrent(schematicIdentity, currentSchematicIdentity())
        ) {
          recordedTestSchematicNotice = `The displayed schematic does not match the current workspace. ${retainedInspectionMessage}`;
        } else {
          const networkId = node.id.slice('network:'.length) as NetworkId;
          const result = testTracePanel.selectRecordedNetwork(
            networkId,
            selectedTest.runRevision,
            selectedTest.resultIndex,
          );
          if (result.kind === 'selected') {
            recordedTestSchematicNotice = undefined;
          } else {
            recordedTestSchematicNotice =
              result.reason === 'network-not-recorded'
                ? `${node.label} is not recorded in this Test. ${retainedInspectionMessage}`
                : result.reason === 'trace-unavailable'
                  ? `This Test has no readable trace for the selected Network. ${retainedInspectionMessage}`
                  : `The selected Test run or case no longer matches. ${retainedInspectionMessage}`;
          }
        }
      }
    }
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
  () => {
    refreshMobileDebugSummary();
    refreshMobileRecordedContext();
  },
);
// Move the existing live and recorded inspectors into one wide workspace. Controllers and IDs
// remain singletons; compact source/placement properties stay in the right sidebar.
propertiesPanel.append(schematicSelectionPanel);
debugWorkspaceContext.append(inspectorTabs);
debugWorkspaceHeader.insertBefore(simulationToolbar, debugWorkspaceOutputControls);
const mobileTraceRange = requiredElement<HTMLDetailsElement>('#mobile-trace-range');
const mobileTraceRangeControls = requiredElement<HTMLElement>('#mobile-trace-range-controls');
const mobileTestPaging = requiredElement<HTMLElement>('#mobile-test-paging');
const mobileTransportControls = [
  [requiredElement<HTMLElement>('.simulation-buttons'), mobileTransportActions],
  [simulationSelectTick.parentElement!, mobileTickControls],
  [simulationLatest, mobileTickControls],
  [timelineWindow.parentElement!, mobileTickControls],
  [simulationStop, mobileTickControls],
  [requiredElement<HTMLElement>('#state-editor-details'), mobileTickControls],
  [requiredElement<HTMLElement>('.parameter-panel-details'), mobileTickControls],
  [requiredElement<HTMLInputElement>('#trace-start').parentElement!, mobileTraceRangeControls],
  [requiredElement<HTMLInputElement>('#trace-window').parentElement!, mobileTraceRangeControls],
  [requiredElement<HTMLElement>('#trace-previous'), mobileTestPaging],
  [requiredElement<HTMLElement>('#trace-next'), mobileTestPaging],
] as const;
const mobileTransportPositions = mobileTransportControls.map(([control, destination]) => {
  const originalPosition = document.createComment('Desktop simulation control');
  control.before(originalPosition);
  return { control, destination, originalPosition };
});
function placeSimulationControls(): void {
  for (const { control, destination, originalPosition } of mobileTransportPositions) {
    if (desktopLayout.matches) originalPosition.after(control);
    else destination.append(control);
  }
  mobileTickMenu.open = false;
  mobileTraceRange.open = false;
}
desktopLayout.addEventListener('change', placeSimulationControls);
placeSimulationControls();
outputDock.replaceChildren(...Object.values(outputPanels));
blueprintToolHost.append(...Object.values(blueprintToolPanels));
debugWorkspaceContent.append(inspectorViews.workspace, inspectorViews.test, outputDock);
const addTest = requiredElement<HTMLButtonElement>('#add-test');
const prototypeProfileFile = requiredElement<HTMLInputElement>('#prototype-profile-file');
const prototypeProfileLoadMore = requiredElement<HTMLButtonElement>('#prototype-profile-load-more');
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
let workerBootstrapNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let operationCounter = 0;
let currentRevision = 0;
let sourceEditIdentity = 0;
let projectDefinitionRequestId = 0;
interface PendingProjectDefinitionQuery {
  readonly identity: ProjectDefinitionQueryIdentity;
  readonly editor: SourceEditor;
  readonly visibility: WorkbenchEditorVisibilityIdentity;
}
let activeProjectDefinitionQuery: PendingProjectDefinitionQuery | undefined;
let lastWorkbenchEditorVisibilityKey: string | undefined;
let workbenchEditorVisibilityRevision = 0;
type OperatorQueryIntent = 'hover' | 'caret';
interface PendingProjectOperatorQuery {
  readonly identity: ProjectOperatorQueryIdentity;
  readonly editor: SourceEditor;
  readonly visibility: WorkbenchEditorVisibilityIdentity;
  readonly intents: Set<OperatorQueryIntent>;
  readonly promise: Promise<SourceProjectOperatorExplanation | undefined>;
  readonly resolve: (value: SourceProjectOperatorExplanation | undefined) => void;
}
const pendingProjectOperatorQueries = new Map<number, PendingProjectOperatorQuery>();
const projectOperatorQueriesByKey = new Map<string, PendingProjectOperatorQuery>();
const completedProjectOperatorQueries = new Map<
  string,
  {
    readonly identity: ProjectOperatorQueryIdentity;
    readonly explanation: SourceProjectOperatorExplanation | undefined;
  }
>();
let activeHoverOperatorQuery: ProjectOperatorQueryIdentity | undefined;
let activeCaretOperatorQuery: ProjectOperatorQueryIdentity | undefined;
let parameterSourceRevision: number | undefined;
let appliedParameterOverrides: readonly SourceParameterOverride[] = [];
let pendingParameterOverrides: readonly SourceParameterOverride[] | undefined;
let acceptedSourceArtifact: SourceCircuitArtifact | undefined;
let placementCandidateWorkerRevision = 0;
let sourcePipelineDiagnostics: readonly Diagnostic[] = [];
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;
let currentBlueprintJson: string | undefined;
let currentBlueprintExchangePayload: string | undefined;
let currentBlueprintExchange: string | undefined;
let blueprintExchangeEncodingRevision = 0;
let currentParsedBlueprintExport: BlueprintExportResult | undefined;
let currentParsedBlueprintExportRevision: number | undefined;
let currentConcreteBlueprintExport:
  | {
      readonly document: FactorioBlueprintJson;
      readonly presentation: BlueprintPresentationSidecar;
      readonly producers: readonly CircuitProducerNode[];
      readonly source: { readonly path: string; readonly text: string };
      readonly fileId: ReturnType<typeof sourceFileId>;
      readonly bound: boolean;
      readonly blueprintAdvisories?: readonly BlueprintExportAdvisory[];
    }
  | undefined;
let blueprintExportRequestCounter = 0;
let activeBlueprintExportRequest:
  | {
      readonly revision: number;
      readonly sourceRevision: number;
      readonly profileRevision: number;
      readonly parameters: boolean;
    }
  | undefined;
let concretePreviewPending = false;
const editorInputDiagnosticRecorder = new EditorInputDiagnosticRecorder();
const sourceEditorDiagnostics = {
  recorder: editorInputDiagnosticRecorder,
  role: 'source' as const,
};
const testEditorDiagnostics = { recorder: editorInputDiagnosticRecorder, role: 'tests' as const };
let currentPlan: DirectElaborationPlan | undefined;
let currentResolvedCircuit: ResolvedCircuit | undefined;
let currentSourceParameterCount = 0;
type SimulationRunState =
  'unavailable' | 'starting' | 'ready' | 'running' | 'pausing' | 'error' | 'terminated';

let currentDemo: SourceCircuitSummary | undefined;
let simulationInputs:
  { readonly plan: DirectElaborationPlan; readonly resolvedCircuit: ResolvedCircuit } | undefined;
let simulationReady = false;
let simulationRunState: SimulationRunState = 'unavailable';
let selectedSimulationTick = 0;
let currentSimulationTick = 0;
let oldestSimulationTick = 0;
let simulationRunId: number | undefined;
let pendingAfterSimulationPause: (() => void) | undefined;
let simulationNetworkPage: SimulationNetworkPage | undefined;
let networkOptionsOffset = 0;
let overviewNetworkOffset = 0;
let detailSignalOffset = 0;
const liveValuesPaging = new LiveValuesPaging();
let overviewView: SimulationOverviewView | undefined;
let detailView: SimulationDetailView | undefined;
let currentLiveValuesPage: SimulationValuesMatrix | undefined;
let selectedNetworkValuesResult: CircuitSchematicLiveValuesResult | undefined;
let requestedTimelineViewKey = '';
let requestedLiveValuesKey = '';
let historyRequestId: number | undefined;
let historyRevealTick: number | undefined;
let historyScroll = { top: 0, left: 0 };
let pendingAfterTickSelection: (() => void) | undefined;
let pendingTickSelectionRequestId: number | undefined;
let pendingSelectedSimulationTick: number | undefined;
let latestSimulationEditRequestId: number | undefined;
const simulationWorkerClient = new SimulationWorkerClient({
  onResponse: handleSimulationWorkerResponse,
  onFailure: handleSimulationWorkerFailure,
});
const simulationStateEdits = new SimulationStateEditController({
  pause: (afterPaused) => pauseSimulation(afterPaused),
  setSignal: (tick, networkId, signal, value) =>
    simulationWorkerClient.setSignal(tick, networkId, signal, value),
  clearNetwork: (tick, networkId) => simulationWorkerClient.clearNetwork(tick, networkId),
  onRequest(request) {
    latestSimulationEditRequestId = request.requestId;
    stateStatus.textContent =
      request.kind === 'clear-network'
        ? `Clearing Network at T${request.tick}…`
        : request.value === 0
          ? `Removing Signal at T${request.tick}…`
          : `Updating snapshot T${request.tick}…`;
  },
  onError: reportStateEdit,
});
const simulationTransport = new SimulationTransportController({
  snapshot: () => ({
    generation: simulationWorkerClient.generation,
    selectedTick: selectedSimulationTick,
    latestTick: currentSimulationTick,
    ready: simulationReady && pendingTickSelectionRequestId === undefined,
    canRun:
      simulationReady &&
      simulationRunState === 'ready' &&
      pendingTickSelectionRequestId === undefined,
    running: simulationRunState === 'running' || simulationRunState === 'pausing',
    hasSimulation: simulationInputs !== undefined,
  }),
  confirmBranch: confirmSimulationBranch,
  confirmReset: confirmSimulationReset,
  pause: (afterPaused) => pauseSimulation(afterPaused),
  run: (tick, count) => startSimulationRun(count, tick),
  reset: resetSimulationWorkerNow,
  selectTick: selectHistoryTick,
  onStaleConfirmation() {
    stateStatus.textContent =
      'The simulation changed while confirmation was open. Review the current tick and try again.';
  },
});
let resolveSimulationConfirmation: ((accepted: boolean) => void) | undefined;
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
    ? {
        document,
        revision: currentRevision,
        text: projectFileText(workbenchProject.snapshot.circuitEntry),
      }
    : {
        document,
        revision: testRevision,
        text: projectFileText(workbenchProject.snapshot.testEntry),
      };
}

function currentTestSnapshot(runRevision: number): WorkbenchTestRunSnapshot {
  return {
    runRevision,
    project: workbenchProject.snapshot,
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
  sourceOriginQueryState.clear(message);
  sourceOriginChooser.clear();
  findInSchematicStatus.textContent = message;
}

function sourceOriginQueryIsFresh(): boolean {
  return sourceOriginQueryState.isCurrent(
    circuitSchematic.currentIdentity(),
    currentSchematicIdentity(),
  );
}

function clearStaleSourceOriginQuery(): void {
  if (sourceOriginQueryState.captured !== undefined && !sourceOriginQueryIsFresh())
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
}

function refreshMobileDebugSummary(): void {
  mobileTickLabel.textContent = `Tick ${selectedSimulationTick}`;
  mobileLiveTickStatus.textContent = !simulationReady
    ? ''
    : selectedSimulationTick < currentSimulationTick
      ? `Viewing T${selectedSimulationTick} · latest T${currentSimulationTick}`
      : `T${selectedSimulationTick}`;
  const dockView = selectedWorkbenchDockView(workbenchViewState);
  if (dockView === 'live') {
    const state = simulationStatus.textContent.replace(/^T\d+ /, '');
    mobileDebugStatus.textContent = state.charAt(0).toUpperCase() + state.slice(1);
  } else if (dockView === 'test') {
    const selected = workbenchViewState.selectedTest;
    const trace = testTracePanel.recordedPosition();
    const tick =
      trace !== undefined && trace.caseIndex === selected?.resultIndex ? ` · T${trace.tick}` : '';
    mobileDebugStatus.textContent =
      selected === undefined
        ? testExplorerStatus.textContent
        : `Recorded${tick} · case ${selected.resultIndex + 1}`;
  } else {
    mobileDebugStatus.textContent = testStatus.textContent || 'Test output';
  }
}

function refreshMobileRecordedContext(): void {
  const selected = workbenchViewState.selectedTest;
  const isCurrentTestContext =
    workbenchViewState.inspectionContext.kind === 'test' &&
    selected !== undefined &&
    selected.runRevision === currentTestRunSnapshot?.runRevision &&
    testRunSnapshotIsCurrent();
  const trace = isCurrentTestContext ? testTracePanel.recordedPosition() : undefined;
  const tick =
    trace !== undefined && trace.caseIndex === selected?.resultIndex ? ` · T${trace.tick}` : '';
  mobileRecordedStatus.textContent = isCurrentTestContext
    ? `Recorded${tick} · case ${selected.resultIndex + 1}`
    : '';
  mobileRecordedContext.hidden = !isCurrentTestContext || mobileFilesOpen || mobileDebugOpen;
  testShowSchematic.disabled = trace === undefined;
  workbenchShell.dataset.mobileRecorded = String(!mobileRecordedContext.hidden);
}

function secondaryDocumentForPath(path: string | undefined): HTMLElement | undefined {
  if (path === undefined) return undefined;
  if (path === sourceEditorPath) return sourceDocument;
  if (path === testEditorPath) return testsDocument;
  return secondaryEditorDocument;
}

function restoreSidecarDocument(panel: HTMLElement): void {
  if (panel === schematicDocument) schematicDocumentPosition.after(panel);
  else if (panel === sourceDocument) sourceDocumentPosition.after(panel);
  else if (panel === testsDocument) testsDocumentPosition.after(panel);
  else if (panel === secondaryEditorDocument) secondaryEditorDocumentPosition.after(panel);
}

function renderDesktopSidecar(): boolean {
  const isOpen = desktopLayout.matches && desktopSidecarKind !== undefined;
  const sidecarEditorDocument =
    isOpen && desktopSidecarKind === 'editor'
      ? secondaryDocumentForPath(workbenchEditorGroups.secondaryFile)
      : undefined;
  const visibleDocument = !isOpen
    ? undefined
    : desktopSidecarKind === 'schematic'
      ? schematicDocument
      : sidecarEditorDocument;
  for (const panel of [schematicDocument, sourceDocument, testsDocument, secondaryEditorDocument]) {
    if (panel !== visibleDocument && panel.parentElement === schematicSidecar)
      restoreSidecarDocument(panel);
  }
  if (visibleDocument !== undefined && visibleDocument.parentElement !== schematicSidecar)
    schematicSidecar.append(visibleDocument);
  if (visibleDocument === secondaryEditorDocument) secondaryEditorDocument.hidden = false;
  schematicSidecar.hidden = !isOpen;
  desktopSecondaryProjectGroup.hidden = !isOpen;
  schematicSidecar.dataset.editorGroup = 'secondary';
  schematicSidecar.dataset.focused = String(
    isOpen && desktopSidecarKind === 'editor' && workbenchEditorGroups.focusedGroup === 'secondary',
  );
  schematicSidecarDefinition.hidden = desktopSidecarKind !== 'editor';
  documentViews.dataset.schematicSplit = String(isOpen);
  workbenchShell.dataset.schematicSplit = String(isOpen);
  desktopSchematicOpenBeside.setAttribute(
    'aria-pressed',
    String(isOpen && desktopSidecarKind === 'schematic'),
  );
  return isOpen && desktopSidecarKind === 'schematic';
}

function renderWorkbenchView(): void {
  updateWorkbenchEditorVisibilityRevision();
  const schematicBesideEditor = renderDesktopSidecar();
  updateProjectFileTabSelection();
  workbenchShell.dataset.mobilePage =
    workbenchViewState.activeDocument === 'schematic' ? 'schematic' : 'editor';
  workbenchShell.dataset.mobileFilesOpen = String(mobileFilesOpen);
  workbenchShell.dataset.mobileDebugOpen = String(mobileDebugOpen);
  workbenchShell.dataset.explorerVisible = String(workbenchViewState.panels.explorer);
  workbenchShell.dataset.propertiesVisible = String(workbenchViewState.panels.properties);
  workbenchShell.dataset.debugVisible = String(workbenchViewState.panels.debug);
  workbenchShell.dataset.focusedEditorGroup = workbenchEditorGroups.focusedGroup;
  mobileWorkbenchShade.hidden = !mobileFilesOpen;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mobile-action]')) {
    const action = button.dataset.mobileAction;
    const pressed =
      action === 'files'
        ? mobileFilesOpen
        : action === 'editor'
          ? !mobileFilesOpen &&
            !mobileDebugOpen &&
            workbenchViewState.activeDocument !== 'schematic'
          : action === 'schematic'
            ? !mobileFilesOpen &&
              !mobileDebugOpen &&
              workbenchViewState.activeDocument === 'schematic'
            : action === 'debug' && mobileDebugOpen;
    button.setAttribute('aria-pressed', String(pressed));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-panel-toggle]')) {
    const panel = button.dataset.panelToggle as WorkbenchCollapsiblePanel;
    button.setAttribute('aria-expanded', String(workbenchViewState.panels[panel]));
  }
  for (const [document, panel] of Object.entries(documentPanels) as [
    WorkbenchDocumentId,
    HTMLElement,
  ][]) {
    const remainsVisibleBesideEditor = document === 'schematic' && schematicBesideEditor;
    const isSecondaryEditorPanel =
      desktopSidecarKind === 'editor' &&
      panel === secondaryDocumentForPath(workbenchEditorGroups.secondaryFile);
    panel.hidden =
      !isSecondaryEditorPanel &&
      document !== workbenchViewState.activeDocument &&
      !remainsVisibleBesideEditor;
    if (isSecondaryEditorPanel) panel.dataset.editorGroup = 'secondary';
    else if (document !== 'schematic') panel.dataset.editorGroup = 'primary';
    panel.dataset.focused = String(
      workbenchEditorGroups.focusedGroup === (isSecondaryEditorPanel ? 'secondary' : 'primary'),
    );
  }
  secondaryEditorDocument.hidden = !(
    desktopSidecarKind === 'editor' &&
    secondaryDocumentForPath(workbenchEditorGroups.secondaryFile) === secondaryEditorDocument
  );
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
  blueprintToolHost.hidden = workbenchViewState.activeBlueprintTool === 'closed';
  blueprintToolHeading.textContent =
    workbenchViewState.activeBlueprintTool === 'import' ? 'Import blueprint' : 'Export blueprint';
  for (const [tool, panel] of Object.entries(blueprintToolPanels) as [
    Exclude<WorkbenchBlueprintToolId, 'closed'>,
    HTMLElement,
  ][]) {
    panel.hidden = tool !== workbenchViewState.activeBlueprintTool;
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-blueprint-tool]')) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.blueprintTool === workbenchViewState.activeBlueprintTool),
    );
  }
  const inTestContext = workbenchViewState.inspectionContext.kind === 'test';
  const placementInspectionContext = inTestContext ? 'test' : 'workspace';
  if (placementInspectionContext !== renderedPlacementInspectionContext) {
    renderedPlacementInspectionContext = placementInspectionContext;
    if (inTestContext) {
      circuitSchematic.setPlacementDragTarget(undefined);
      simulationWorkerClient.invalidateViewRequest('schematic-values');
      pendingSchematicValuesRequest = undefined;
      selectedNetworkValuesResult = undefined;
      selectedNetworkLiveView.invalidateRequest();
    } else renderSchematicSelection();
  }
  const showingOutput = workbenchViewState.bottomView === 'output';
  simulationToolbar.hidden = showingOutput || inTestContext;
  mobileSimulationFooter.hidden = showingOutput || inTestContext;
  if (mobileSimulationFooter.hidden || !mobileDebugOpen) mobileTickMenu.open = false;
  debugWorkspaceOutputControls.hidden = !showingOutput;
  outputDock.hidden = !showingOutput;
  testStopButton.hidden = !showingOutput || workbenchViewState.activeOutput !== 'tests';
  inspectorViews.workspace.hidden = showingOutput || inTestContext;
  inspectorViews.test.hidden = showingOutput || !inTestContext;
  if (
    historyRevealTick !== undefined &&
    !inspectorViews.workspace.hidden &&
    waveform.clientHeight > 0
  )
    renderTimeline();
  inspectorTestTab.disabled =
    currentTestRun === undefined ||
    currentTestRun.results.length === 0 ||
    !testRunSnapshotIsCurrent();
  const selectedDockView = selectedWorkbenchDockView(workbenchViewState);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-debug-view]')) {
    const active = button.dataset.debugView === selectedDockView;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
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
  clearStaleSourceOriginQuery();
  placementEditController?.refresh();
  renderSelectedNetworkValues();
  refreshMobileDebugSummary();
  refreshMobileRecordedContext();
}

function currentSchematicIdentity(): CircuitSchematicIdentity {
  return {
    sourceRevision: currentRevision,
    sourceText: projectFileText(workbenchProject.snapshot.circuitEntry),
    profileSelectionRevision,
    buildIdentity: schematicBuildIdentity,
  };
}

function appendSchematicDetail(label: string, value: string, wide = false): void {
  appendSchematicDetailTo(schematicSelectionFields, label, value, wide);
}

function appendSchematicTechnicalDetail(label: string, value: string, wide = false): void {
  appendSchematicDetailTo(schematicTechnicalFields, label, value, wide);
}

function appendSchematicDetailTo(
  target: HTMLElement,
  label: string,
  value: string,
  wide: boolean,
): void {
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  description.textContent = value;
  if (wide) {
    term.className = 'schematic-field-wide';
    description.className = 'schematic-field-wide';
  }
  target.append(term, description);
}

function appendSchematicDescription(value: string): void {
  const term = document.createElement('dt');
  term.textContent = 'Source comment';
  const description = document.createElement('dd');
  description.className = 'schematic-field-wide schematic-source-description';
  description.textContent = value;
  schematicTechnicalFields.append(term, description);
}

function placementNumberText(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

function currentPlacementEditContext(): PlacementEditContext {
  const node = selectedSchematicNode;
  const artifactIdentity = circuitSchematic.currentIdentity();
  const placementOwner = node?.placementOrigin?.source ?? node?.source;
  return {
    workspace: workbenchViewState.inspectionContext.kind === 'workspace',
    sourceFileId: placementOwner?.fileId ?? sourceFileId(sourceEditorPath),
    currentIdentity: currentSchematicIdentity(),
    ...(artifactIdentity === undefined ? {} : { artifactIdentity }),
    sourceEditIdentity,
    projectSnapshot: workbenchProject.snapshot,
    ...(node === undefined ? {} : { selectedNodeId: node.id }),
    ...(node?.placement === undefined ? {} : { placement: node.placement }),
    ...(node?.placementOrigin === undefined ? {} : { placementOrigin: node.placementOrigin }),
    ...((node?.placementOriginInstanceCount ?? node?.sourceOriginInstanceCount) === undefined
      ? {}
      : { instanceCount: node!.placementOriginInstanceCount ?? node!.sourceOriginInstanceCount }),
    ...(node?.source === undefined ? {} : { sourceOrigin: node.source }),
    ...(node?.instancePath === undefined ? {} : { sourceInstancePath: node.instancePath }),
    ...(node?.sourceOriginInstanceCount === undefined
      ? {}
      : { sourceInstanceCount: node.sourceOriginInstanceCount }),
  };
}

function renderPlacementEditState(state: PlacementEditControllerState): void {
  if (state.proposal !== undefined) placementEditControlsSection.open = true;
  placementEditStatus.textContent = state.status;
  placementEditGlobalStatus.textContent = state.undoAvailable ? state.status : '';
  placementEditUndoButton.hidden = !state.undoAvailable;
  placementEditUndoButton.disabled = !state.undoAvailable;
  if (state.candidate !== displayedPlacementCandidate) {
    if (state.candidate === undefined) {
      circuitSchematic.clearPreview();
      displayedPlacementCandidate = undefined;
    } else if (
      circuitSchematic.previewArtifact(
        state.candidate.artifact,
        state.candidate.identity,
        state.candidate.selectedNodeId,
      )
    ) {
      displayedPlacementCandidate = state.candidate;
      displayedPlacementCandidateDragGeneration += 1;
    } else {
      displayedPlacementCandidate = undefined;
      placementEditStatus.textContent =
        'Candidate schematic could not be displayed; cancel and preview again.';
    }
  }
  const preserveCameraAfterEdit =
    state.status === 'Placement applied. Undo is available while the source remains unchanged.' ||
    state.status === 'Placement edit undone.';
  if (preserveCameraAfterEdit && placementCameraPreservedForStatus !== state.status) {
    circuitSchematic.preserveCameraOnNextArtifact();
    placementCameraPreservedForStatus = state.status;
  } else if (!preserveCameraAfterEdit) {
    placementCameraPreservedForStatus = '';
  }
  placementEditWarningAcceptance.hidden =
    state.proposal === undefined ||
    state.compilingCandidate ||
    state.candidate?.requiresWarningAcceptance !== true;
  placementEditAcceptWarnings.checked = state.warningAccepted;
  placementEditApplyButton.disabled =
    state.proposal === undefined ||
    state.candidate === undefined ||
    displayedPlacementCandidate !== state.candidate ||
    (state.candidate.requiresWarningAcceptance && !state.warningAccepted);
  placementEditCancelButton.disabled =
    state.proposal === undefined && !state.compilingCandidate && state.candidate === undefined;
  placementEditPreviewDetails.hidden = state.proposal === undefined;
  armDisplayedPlacementCandidateDragTarget();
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

function armDisplayedPlacementCandidateDragTarget(): void {
  const candidate = displayedPlacementCandidate;
  const current = placementEditController?.state();
  if (
    candidate === undefined ||
    current?.candidate !== candidate ||
    workbenchViewState.inspectionContext.kind !== 'workspace' ||
    pendingParameterOverrides !== undefined
  )
    return;
  circuitSchematic.setPlacementDragTarget({
    nodeId: candidate.selectedNodeId,
    contextKey: `verified-placement-candidate:${displayedPlacementCandidateDragGeneration}:${candidate.selectedNodeId}`,
    onDrop: ({ x, y }) => placementEditController?.preview(x, y),
  });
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
  if (liveValuesView.hidden) return;
  const identity = circuitSchematic.currentIdentity();
  const fresh =
    identity !== undefined && isCircuitSchematicCurrent(identity, currentSchematicIdentity());
  const canInspect =
    fresh &&
    simulationReady &&
    workbenchViewState.inspectionContext.kind === 'workspace' &&
    selectedSchematicNode?.kind === 'network';
  schematicValuesDetails.hidden = !canInspect;
  if (!canInspect) schematicValuesDetails.open = false;
  selectedNetworkLiveView.render({
    context: workbenchViewState.inspectionContext.kind,
    selectedNode: selectedSchematicNode,
    tick: selectedSimulationTick,
    sessionGeneration: simulationWorkerClient.generation,
    current: canInspect && schematicValuesDetails.open,
    graphMetrics: currentDemo?.graphMetrics,
    values: selectedNetworkValuesResult,
  });
  renderLiveValuesSnapshot();
}

let pendingSchematicValuesRequest: CircuitSchematicLiveValuesRequest | undefined;

function requestSelectedNetworkValues(request: CircuitSchematicLiveValuesRequest): void {
  if (!simulationReady || liveValuesView.hidden) return;
  pendingSchematicValuesRequest = request;
  selectedNetworkValuesResult = undefined;
  simulationWorkerClient.query({
    kind: 'schematic-values',
    tick: request.tick,
    networkId: request.networkId,
    filter: request.filter,
    offset: request.offset,
    limit: request.limit,
  });
}

function liveValuesKey(offsets = liveValuesPaging.offsets): string {
  return JSON.stringify([
    simulationWorkerClient.generation,
    selectedSimulationTick,
    waveformNetwork.value,
    offsets.networkOffset,
    offsets.signalOffset,
  ]);
}

function requestLiveValuesIfChanged(): void {
  if (!simulationReady) return;
  const selectedNetworkId = waveformNetwork.value;
  liveValuesPaging.selectScope(simulationWorkerClient.generation, selectedNetworkId);
  const key = liveValuesKey();
  if (key === requestedLiveValuesKey) return;
  requestedLiveValuesKey = key;
  currentLiveValuesPage = undefined;
  simulationWorkerClient.query({
    kind: 'values',
    tick: selectedSimulationTick,
    ...(selectedNetworkId === '' ? {} : { networkId: selectedNetworkId as NetworkId }),
    ...liveValuesPaging.offsets,
  });
}

function renderLiveValuesSnapshot(): void {
  if (liveValuesView.hidden || workbenchViewState.inspectionContext.kind !== 'workspace') return;
  requestLiveValuesIfChanged();
  const snapshot = currentLiveValuesPage;
  let emptyMessage = '';
  if (simulationReady && snapshot === undefined) emptyMessage = 'Loading Network values…';
  else if (snapshot?.state === 'unavailable')
    emptyMessage =
      snapshot.unavailableReason === 'tick'
        ? `No captured sample exists at T${selectedSimulationTick}.`
        : `The selected Network is not present at T${selectedSimulationTick}.`;
  else if (snapshot?.state === 'observed' && snapshot.signals.length === 0)
    emptyMessage = `No non-zero signals at T${selectedSimulationTick}. Any absent signal reads as 0.`;
  selectedNetworkEmpty.hidden = emptyMessage.length === 0;
  selectedNetworkEmpty.textContent = emptyMessage;
  liveValuesTable.replaceChildren();
  liveValuesTable.hidden = true;
  liveValuesNetworkPaging.hidden = true;
  liveValuesSignalPaging.hidden = true;
  if (snapshot === undefined || snapshot.state === 'unavailable' || snapshot.signals.length === 0) {
    return;
  }

  const table = timelineTable(['Signal', ...snapshot.networks.map(liveNetworkColumn)]);
  const caption = document.createElement('caption');
  caption.className = 'visually-hidden';
  caption.textContent = `Network values at T${snapshot.tick}`;
  table.prepend(caption);
  const body = table.tBodies[0]!;
  for (const [signalIndex, signal] of snapshot.signals.entries()) {
    const line = body.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = signalLabel(signal);
    line.append(heading);
    for (const networkValues of snapshot.values) {
      const value = networkValues[signalIndex]!;
      const cell = line.insertCell();
      cell.textContent = String(value);
      if (value === 0) cell.className = 'timeline-zero';
    }
  }
  liveValuesTable.hidden = false;
  liveValuesTable.replaceChildren(table);
  liveValuesNetworkPaging.hidden = snapshot.networkTotal <= snapshot.networks.length;
  liveValuesPageStatus.textContent = `${snapshot.networkOffset + 1}–${snapshot.networkOffset + snapshot.networks.length} of ${snapshot.networkTotal}`;
  liveValuesPrevious.disabled = snapshot.networkOffset === 0;
  liveValuesNext.disabled =
    snapshot.networkOffset + snapshot.networks.length >= snapshot.networkTotal;
  liveValuesSignalPaging.hidden = snapshot.signalTotal <= snapshot.signals.length;
  liveValuesSignalPage.textContent = `${snapshot.signalOffset + 1}–${snapshot.signalOffset + snapshot.signals.length} of ${snapshot.signalTotal}`;
  liveValuesSignalPrevious.disabled = snapshot.signalOffset === 0;
  liveValuesSignalNext.disabled =
    snapshot.signalOffset + snapshot.signals.length >= snapshot.signalTotal;
}

function renderSchematicSelection(): void {
  placementEditController?.refresh();
  const node = selectedSchematicNode;
  workbenchShell.dataset.schematicSelection = node === undefined ? 'none' : 'selected';
  workbenchShell.dataset.mobilePropertiesDismissed = String(mobilePropertiesDismissed);
  renderSchematicNetworkParticipants(node);
  schematicSelectionPanel.hidden = node === undefined;
  schematicSelectionFields.replaceChildren();
  schematicTechnicalFields.replaceChildren();
  schematicTechnicalDetails.hidden = true;
  schematicSourceJump.disabled = true;
  schematicSourceReason.textContent = '';
  schematicPlacementJump.disabled = true;
  schematicPlacementReason.textContent = '';
  if (node === undefined) {
    schematicSelectionContext.textContent = 'Schematic selection';
    schematicSourceJump.hidden = false;
    schematicPlacementJump.hidden = false;
    selectedDeciderInspectorKey = '';
    selectedDeciderInspectorState = { section: 'conditions', page: 0 };
    circuitSchematic.setPlacementDragTarget(undefined);
    armDisplayedPlacementCandidateDragTarget();
    placementEditControlsSection.hidden = true;
    placementEditControlsSection.open = false;
    placementEditX.disabled = true;
    placementEditY.disabled = true;
    placementEditPreviewButton.disabled = true;
    placementEditInputIdentity = '';
    if (placementEditController?.state().proposal === undefined)
      placementEditStatus.textContent = 'Select a physical object to inspect its move options.';
    return;
  }

  schematicSelectionContext.textContent =
    workbenchViewState.inspectionContext.kind === 'test' ? 'Recorded Test' : 'Schematic selection';
  schematicSourceJump.hidden = node.kind === 'network';
  schematicPlacementJump.hidden = node.kind === 'network';
  schematicSelectionTitle.textContent =
    node.kind === 'entity'
      ? node.label
          .split(/[-_\s]+/)
          .filter(Boolean)
          .map((part) => `${part[0]!.toLocaleUpperCase()}${part.slice(1)}`)
          .join(' ')
      : node.label;
  appendSchematicDetail(
    'Kind',
    node.kind === 'entity'
      ? 'Physical device'
      : node.kind === 'network'
        ? 'Network'
        : node.subtitle,
  );
  if (node.networkColor !== undefined) appendSchematicDetail('Color', node.networkColor);
  if (node.aliasCount !== undefined) {
    appendSchematicTechnicalDetail(
      'Aliases',
      displaySchematicValue(
        node.facets.filter((facet) => facet.startsWith('Alias:')).join(', '),
        1000,
      ) || 'No readable aliases on this page',
    );
    if ((node.omittedAliases ?? 0) > 0)
      appendSchematicTechnicalDetail('Additional aliases', String(node.omittedAliases));
  }
  if (node.facets.length > 0 && node.kind !== 'network') {
    appendSchematicTechnicalDetail(
      'Producer facets',
      displaySchematicValue(node.facets.join(' · '), 2000),
      true,
    );
  }
  if (node.omittedFacets > 0)
    appendSchematicTechnicalDetail('Additional producer facets', String(node.omittedFacets));
  if (node.instancePath.length > 0)
    appendSchematicTechnicalDetail(
      'Instance path',
      displaySchematicValue(node.instancePath.join(' → '), 512),
      true,
    );
  if (node.source !== undefined) {
    appendSchematicTechnicalDetail(
      'Source origin',
      `${displaySchematicValue(node.source.fileId)} · offsets ${node.source.start}–${node.source.end}`,
      true,
    );
  } else if (node.kind !== 'network') {
    appendSchematicTechnicalDetail('Source origin', 'Not recorded', true);
  }
  if (
    workbenchViewState.inspectionContext.kind === 'test' &&
    recordedTestSchematicNotice !== undefined
  ) {
    appendSchematicDetail('Recorded Test', recordedTestSchematicNotice, true);
  }
  const identity = circuitSchematic.currentIdentity();
  const fresh =
    identity !== undefined && isCircuitSchematicCurrent(identity, currentSchematicIdentity());
  const sourceComment = sourceCommentPreviewForSelection(sourceCommentPreviews, node.id, fresh);
  if (sourceComment !== undefined) appendSchematicDescription(sourceComment);
  const placement = node.placement;
  const liveWorkspace = workbenchViewState.inspectionContext.kind === 'workspace';
  placementEditControlsSection.hidden = node.kind === 'network';
  if (placementEditController?.state().proposal !== undefined)
    placementEditControlsSection.open = true;
  const placementContext = currentPlacementEditContext();
  const placementCapability = inspectPlacementEditCapability(placementContext);
  const parameterBindingPending = pendingParameterOverrides !== undefined;
  const dragEnabled =
    fresh &&
    liveWorkspace &&
    !parameterBindingPending &&
    placement !== undefined &&
    node.kind !== 'network' &&
    placementCapability.kind !== 'blocked';
  circuitSchematic.setPlacementDragTarget(
    dragEnabled
      ? {
          nodeId: node.id,
          contextKey: [
            node.id,
            placementContext.sourceEditIdentity,
            placementContext.currentIdentity.sourceRevision,
            placementContext.currentIdentity.profileSelectionRevision,
            placementContext.currentIdentity.buildIdentity,
            placementNumberText(placement!.x),
            placementNumberText(placement!.y),
            placementCapability.kind,
          ].join('|'),
          onDrop: ({ x, y }) => placementEditController?.preview(x, y),
        }
      : undefined,
  );
  armDisplayedPlacementCandidateDragTarget();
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
    if (placement === undefined) {
      placementEditX.value = '';
      placementEditY.value = '';
    }
  }
  placementEditX.disabled =
    !fresh ||
    !liveWorkspace ||
    placement === undefined ||
    parameterBindingPending ||
    placementCapability.kind === 'blocked';
  placementEditY.disabled = placementEditX.disabled;
  placementEditPreviewButton.disabled = placementEditX.disabled;
  if (placementEditController?.state().proposal === undefined)
    placementEditStatus.textContent = parameterBindingPending
      ? 'Wait for the parameter values to finish binding before moving this object.'
      : placementCapability.kind === 'blocked'
        ? placementCapability.reason
        : 'Drag the selected device in the schematic, or enter X/Y here, then Preview.';
  if (placement !== undefined) {
    appendSchematicDetail('Position', `x ${placement.x}, y ${placement.y}`);
    appendSchematicDetail('Direction', schematicDirectionLabel(placement.direction));
  }
  if (node.placementOrigin !== undefined) {
    const origin = node.placementOrigin;
    if (origin.source !== undefined) {
      appendSchematicTechnicalDetail(
        'Placement origin',
        `${origin.kind} · ${displaySchematicValue(origin.source.fileId)} · offsets ${origin.source.start}–${origin.source.end}`,
      );
    } else {
      appendSchematicTechnicalDetail(
        'Placement origin',
        `${origin.kind} · source span not recorded`,
      );
    }
    if ((node.placementOriginInstanceCount ?? 0) > 1)
      appendSchematicTechnicalDetail(
        'Instances at this placement site',
        String(node.placementOriginInstanceCount),
      );
    const originPath =
      projectPathForFileId(origin.source?.fileId) ?? workbenchProject.snapshot.circuitEntry;
    const text = projectFileText(originPath);
    const expectedFileId = sourceFileId(originPath);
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
    appendSchematicTechnicalDetail(
      'Placement origin',
      'Not recorded; constructor placement is not inferred.',
    );
    schematicPlacementReason.textContent =
      'This position is automatic. A unique source-backed creation expression can receive explicit coordinates.';
  } else if (node.kind !== 'network') {
    schematicPlacementReason.textContent =
      'No native physical coordinates are available for this object.';
  }

  const hasPortDetails =
    node.kind !== 'network' &&
    (node.ports.length > 0 ||
      (node.portCount ?? 0) > 0 ||
      node.omittedPorts > 0 ||
      node.omittedRoleAnnotations > 0);
  if (hasPortDetails) {
    const term = document.createElement('dt');
    term.textContent = 'Port entries';
    const description = document.createElement('dd');
    renderSchematicPortWindow(description, node, circuitSchematic.currentPage(), (nodeId) =>
      circuitSchematic.revealNode(nodeId),
    );
    schematicTechnicalFields.append(term, description);
  } else if (node.kind === 'entity') {
    appendSchematicTechnicalDetail('Recorded ports', 'No port bindings were recorded.');
  }
  if (node.configuration !== undefined) {
    appendSchematicDetail('Configuration', node.configuration, true);
  }

  const physicalNode = circuitSchematic.physicalNode(node.id);
  const nativeBehavior = physicalNode?.native.control_behavior;
  const nativeBehaviorRecord =
    nativeBehavior !== null && typeof nativeBehavior === 'object' && !Array.isArray(nativeBehavior)
      ? (nativeBehavior as Record<string, unknown>)
      : undefined;
  const nativeDecider = nativeBehaviorRecord?.decider_conditions;
  if (
    nativeDecider !== null &&
    typeof nativeDecider === 'object' &&
    !Array.isArray(nativeDecider)
  ) {
    const inspectorKey = [
      node.id,
      identity?.sourceRevision ?? '',
      identity?.profileSelectionRevision ?? '',
      identity?.buildIdentity ?? '',
    ].join('|');
    if (inspectorKey !== selectedDeciderInspectorKey) {
      selectedDeciderInspectorKey = inspectorKey;
      selectedDeciderInspectorState = { section: 'conditions', page: 0 };
    }
    selectedDeciderInspectorState = renderNativeDeciderInspector(
      schematicSelectionFields,
      nativeBehaviorRecord,
      selectedDeciderInspectorState,
      (state) => {
        selectedDeciderInspectorState = state;
        renderSchematicSelection();
      },
    );
  } else {
    selectedDeciderInspectorKey = '';
    selectedDeciderInspectorState = { section: 'conditions', page: 0 };
  }

  schematicTechnicalDetails.hidden = schematicTechnicalFields.childElementCount === 0;
  if (node.kind === 'network') return;
  if (!fresh) {
    schematicSourceReason.textContent =
      'This schematic is stale; navigation is disabled until the current workspace finishes compiling.';
    return;
  }
  if (node.source === undefined) {
    schematicSourceReason.textContent = 'No source span was recorded for this object.';
    return;
  }
  const sourcePath = projectPathForFileId(node.source.fileId);
  const range =
    sourcePath === undefined
      ? undefined
      : sourceNavigationRange(projectFileText(sourcePath), sourceFileId(sourcePath), node.source);
  if (range === undefined) {
    schematicSourceReason.textContent =
      'The recorded source span does not belong to the current source snapshot.';
    return;
  }
  schematicSourceJump.disabled = false;
}

function clearCircuitSchematic(message: string): void {
  acceptedSourceArtifact = undefined;
  circuitSchematic.clearPreview();
  sourceCommentPreviews = new Map();
  if (sourceOriginQueryState.captured !== undefined)
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
  invalidateSimulationWorker();
  currentDemo = undefined;
  circuitSchematic.clear(message);
  renderSchematicSelection();
}

function requestActiveEditorMeasure(): void {
  if (workbenchViewState.activeDocument === 'source') sourceEditor.requestMeasure();
  else if (workbenchViewState.activeDocument === 'tests') testEditor.requestMeasure();
}

function activateDocument(documentId: WorkbenchDocumentId): void {
  if (documentId === 'schematic' && desktopLayout.matches && desktopSidecarKind !== undefined) {
    if (desktopSidecarKind === 'editor') {
      foldSecondaryEditorTabsIntoPrimary();
      desktopSidecarKind = 'schematic';
      renderProjectFileTabs();
    }
    renderWorkbenchView();
    return;
  }
  if (workbenchViewState.activeDocument !== documentId) clearPendingProjectOperatorQueries();
  if (documentId !== 'source') dismissOperatorExplanation(sourceOperatorExplanation);
  if (documentId !== 'tests') dismissOperatorExplanation(testOperatorExplanation);
  mobileFilesOpen = false;
  mobileDebugOpen = false;
  if (documentId === 'source' || documentId === 'tests') lastEditableDocument = documentId;
  workbenchViewState = activateWorkbenchDocument(workbenchViewState, documentId);
  renderWorkbenchView();
  requestAnimationFrame(() => {
    if (documentId === 'source') sourceEditor.requestMeasure();
    if (documentId === 'tests') testEditor.requestMeasure();
  });
}

function setDesktopSchematicSplit(open: boolean): void {
  if (open && !desktopLayout.matches) return;
  if (open) {
    if (workbenchViewState.activeDocument === 'schematic') {
      workbenchViewState = activateWorkbenchDocument(workbenchViewState, lastEditableDocument);
    }
    foldSecondaryEditorTabsIntoPrimary();
    desktopSidecarKind = 'schematic';
  } else {
    if (desktopSidecarKind === 'editor') clearSecondaryEditorState();
    if (workbenchViewState.activeDocument === 'schematic') {
      workbenchViewState = activateWorkbenchDocument(workbenchViewState, lastEditableDocument);
    }
    desktopSidecarKind = undefined;
  }
  renderProjectFileTabs();
  renderWorkbenchView();
  requestAnimationFrame(requestActiveEditorMeasure);
}

function activateOutput(output: WorkbenchOutputPanelId): void {
  mobileFilesOpen = false;
  mobileDebugOpen = true;
  workbenchViewState = activateWorkbenchOutput(workbenchViewState, output);
  renderWorkbenchView();
}

function activateBlueprintTool(tool: WorkbenchBlueprintToolId): void {
  mobileFilesOpen = tool !== 'closed';
  workbenchViewState = activateWorkbenchBlueprintTool(workbenchViewState, tool);
  renderWorkbenchView();
}

function activateLiveInspection(): void {
  recordedTestSchematicNotice = undefined;
  mobileFilesOpen = false;
  mobileDebugOpen = true;
  workbenchViewState = activateWorkbenchMobilePanel(workbenchViewState, 'values');
  workbenchViewState = activateWorkspaceInspection(workbenchViewState);
  renderWorkbenchView();
}

function activateTestInspection(): void {
  const run = currentTestRun;
  const runSnapshot = currentTestRunSnapshot;
  mobileFilesOpen = false;
  mobileDebugOpen = true;
  if (run === undefined || runSnapshot === undefined || !testRunSnapshotIsCurrent(runSnapshot)) {
    workbenchViewState = clearWorkbenchTestSelection(workbenchViewState);
    renderWorkbenchView();
    return;
  }
  workbenchViewState = activateWorkbenchMobilePanel(workbenchViewState, 'values');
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
  recordedTestSchematicNotice = undefined;
  workbenchViewState = selectWorkbenchTest(workbenchViewState, snapshotToCheck.runRevision, index);
  renderWorkbenchView();
  requestAnimationFrame(requestActiveEditorMeasure);
  return true;
}

function selectTestResult(index: number): void {
  mobileFilesOpen = false;
  mobileDebugOpen = true;
  if (!syncSelectedTestContext(index)) return;
  testTracePanel.show(index, false);
}

function revealCurrentSourceSpan(span: Parameters<typeof sourceNavigationRange>[2]): void {
  if (!testRunSnapshotIsCurrent()) return;
  revealWorkbenchSourceSpan(span);
}

function revealWorkbenchSourceSpan(span: Parameters<typeof sourceNavigationRange>[2]): void {
  const path = projectPathForFileId(span.fileId);
  if (path === undefined) return;
  const range = sourceNavigationRange(projectFileText(path), sourceFileId(path), span);
  if (range === undefined) return;
  openWorkbenchProjectFile(path);
  projectEditorForPath(path)?.revealRange(range.start, range.end);
}

function requestProjectDefinition(filePath: string, editor: SourceEditor, offset: number): void {
  const visibility = workbenchEditorVisibilityIdentity(filePath, editor);
  if (
    visibility === undefined ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > editor.getValue().length
  ) {
    return;
  }
  const query: ProjectDefinitionQueryIdentity = {
    requestId: ++projectDefinitionRequestId,
    sourceRevision: currentRevision,
    filePath,
    offset,
  };
  activeProjectDefinitionQuery = { identity: query, editor, visibility };
  const request: ProjectDefinitionRequest = {
    kind: 'resolve-project-definition',
    ...query,
    snapshot: workbenchProject.snapshot,
  };
  ensureCompilerWorker().postMessage(request);
}

function requestProjectOperatorExplanation(
  filePath: string,
  role: SourceProjectOperatorRole,
  editor: SourceEditor,
  offset: number | undefined,
  intent: OperatorQueryIntent,
  bias: 'exact' | 'left',
): Promise<SourceProjectOperatorExplanation | undefined> {
  if (intent === 'hover' && offset === undefined) {
    if (activeHoverOperatorQuery?.filePath === filePath && activeHoverOperatorQuery.role === role) {
      activeHoverOperatorQuery = undefined;
    }
    return Promise.resolve(undefined);
  }
  const visibility = workbenchEditorVisibilityIdentity(filePath, editor);
  if (
    offset === undefined ||
    visibility === undefined ||
    (role === 'test') !== (filePath === workbenchProject.snapshot.testEntry) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > editor.getValue().length
  ) {
    return Promise.resolve(undefined);
  }

  const key = projectOperatorQueryKey(currentRevision, filePath, role, offset, bias);
  const completed = completedProjectOperatorQueries.get(key);
  if (completed !== undefined) {
    if (intent === 'hover') activeHoverOperatorQuery = completed.identity;
    else activeCaretOperatorQuery = completed.identity;
    return Promise.resolve(completed.explanation);
  }
  const existing = projectOperatorQueriesByKey.get(key);
  if (existing !== undefined) {
    existing.intents.add(intent);
    if (intent === 'hover') activeHoverOperatorQuery = existing.identity;
    else activeCaretOperatorQuery = existing.identity;
    return existing.promise;
  }
  if (pendingProjectOperatorQueries.size >= 24) return Promise.resolve(undefined);

  const identity: ProjectOperatorQueryIdentity = {
    requestId: ++projectDefinitionRequestId,
    sourceRevision: currentRevision,
    filePath,
    offset,
    role,
    bias,
  };
  let resolve!: (value: SourceProjectOperatorExplanation | undefined) => void;
  const promise = new Promise<SourceProjectOperatorExplanation | undefined>((complete) => {
    resolve = complete;
  });
  const pending: PendingProjectOperatorQuery = {
    identity,
    editor,
    visibility,
    intents: new Set([intent]),
    promise,
    resolve,
  };
  pendingProjectOperatorQueries.set(identity.requestId, pending);
  projectOperatorQueriesByKey.set(key, pending);
  if (intent === 'hover') activeHoverOperatorQuery = identity;
  else activeCaretOperatorQuery = identity;
  const request: ProjectOperatorExplanationRequest = {
    kind: 'explain-project-operator',
    ...identity,
    snapshot: workbenchProject.snapshot,
  };
  ensureCompilerWorker().postMessage(request);
  return promise;
}

function projectOperatorQueryKey(
  sourceRevision: number,
  filePath: string,
  role: SourceProjectOperatorRole,
  offset: number,
  bias: 'exact' | 'left',
): string {
  return JSON.stringify([sourceRevision, filePath, role, offset, bias]);
}

function sourceOperatorHoverProvider(offset: number | undefined) {
  return requestProjectOperatorExplanation(
    sourceEditorPath,
    'circuit',
    sourceEditor,
    offset,
    'hover',
    'exact',
  );
}

function testOperatorHoverProvider(offset: number | undefined) {
  return testEditorPath === undefined
    ? Promise.resolve(undefined)
    : requestProjectOperatorExplanation(
        testEditorPath,
        'test',
        testEditor,
        offset,
        'hover',
        'exact',
      );
}

function dismissOperatorExplanation(panel: HTMLElement): void {
  panel.hidden = true;
  const text = panel.querySelector<HTMLElement>('[data-operator-explanation-text]');
  if (text !== null) text.textContent = '';
}

function clearPendingProjectOperatorQueries(): void {
  for (const pending of pendingProjectOperatorQueries.values()) pending.resolve(undefined);
  pendingProjectOperatorQueries.clear();
  projectOperatorQueriesByKey.clear();
  activeHoverOperatorQuery = undefined;
  activeCaretOperatorQuery = undefined;
}

function showOperatorExplanation(
  panel: HTMLElement,
  explanation: SourceProjectOperatorExplanation | undefined,
): void {
  const text = panel.querySelector<HTMLElement>('[data-operator-explanation-text]');
  if (text === null) return;
  text.textContent =
    explanation === undefined
      ? 'No statically classifiable operator at the caret.'
      : operatorExplanationText(explanation);
  panel.hidden = false;
}

let sourceOperatorActionId = 0;
let testOperatorActionId = 0;

function explainOperatorAtCaret(
  filePath: string | undefined,
  role: SourceProjectOperatorRole,
  editor: SourceEditor,
  panel: HTMLElement,
): void {
  if (filePath === undefined) return;
  const actionId = role === 'test' ? ++testOperatorActionId : ++sourceOperatorActionId;
  const offset = editor.getSelection().head;
  const revision = currentRevision;
  dismissOperatorExplanation(panel);
  void requestProjectOperatorExplanation(filePath, role, editor, offset, 'caret', 'left').then(
    (explanation) => {
      const currentActionId = role === 'test' ? testOperatorActionId : sourceOperatorActionId;
      if (
        actionId !== currentActionId ||
        revision !== currentRevision ||
        !isWorkbenchEditorVisible(filePath, editor) ||
        editor.getSelection().head !== offset
      ) {
        return;
      }
      showOperatorExplanation(panel, explanation);
    },
  );
}

function setTestSummary(text: string, state: 'pending' | 'valid' | 'invalid'): void {
  for (const summary of [testExplorerStatus, desktopTestSummary]) {
    summary.textContent = text;
    summary.dataset.state = state;
  }
}

function clearTestExplorer(message: string, state: 'pending' | 'invalid' = 'pending'): void {
  recordedTestSchematicNotice = undefined;
  currentTestRun = undefined;
  currentTestRunSnapshot = undefined;
  testTracePanel.clear(message);
  workbenchViewState = clearWorkbenchTestSelection(workbenchViewState);
  testExplorerList.replaceChildren();
  currentTestFailureDiagnostics = [];
  applyCurrentProjectDiagnostics();
  testExplorerEmpty.hidden = false;
  testExplorerEmpty.textContent = message;
  setTestSummary(state === 'pending' ? 'Pending' : 'Unavailable', state);
  if (testResults.childElementCount > 0) testResults.dataset.state = 'stale';
  renderWorkbenchView();
}

function renderTestExplorer(run: TestWorkerTestedResponse['run']): void {
  recordedTestSchematicNotice = undefined;
  currentTestRun = run;
  testExplorerEmpty.hidden = run.results.length > 0;
  testExplorerEmpty.textContent = 'No test(...) blocks were registered in this run.';
  setTestSummary(
    `${run.passed} passed · ${run.failed} failed`,
    run.failed === 0 ? 'valid' : 'invalid',
  );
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
  restoreKeyboardFocus = false,
): void {
  const tabs = [...tabList.querySelectorAll<HTMLButtonElement>(selector)];
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', (event) => {
      const nextIndex = nextEnabledTabIndex(
        tabs.map((candidate) => candidate.disabled),
        index,
        event.key,
      );
      if (nextIndex === undefined) return;
      event.preventDefault();
      const next = tabs[nextIndex];
      if (next === undefined) return;
      next.focus();
      activate(next);
      if (restoreKeyboardFocus)
        requestAnimationFrame(() => {
          if (next.isConnected) next.focus();
        });
    });
  }
}

function onSourceChanged(binding: WorkbenchEditorBinding, editor: SourceEditor): void {
  if (
    binding.filePath === undefined ||
    !workbenchEditorBindingOwnsFile(binding, sourceEditorBinding, sourceEditorPath) ||
    editor !== sourceEditor
  )
    return;
  dismissOperatorExplanation(sourceOperatorExplanation);
  const update = editWorkbenchProjectFile(workbenchProject, binding.filePath, editor.getValue());
  if (update.ok) {
    workbenchProject = update.project;
    persistWorkbenchProject();
  }
  sourceEditIdentity += 1;
  sourceCommentPreviews = new Map();
  placementEditController?.sourceChanged();
  clearSourceOriginQuery();
  renderSchematicSelection();
  scheduleRender(false);
}

function onTestChanged(binding: WorkbenchEditorBinding, editor: SourceEditor): void {
  if (
    !workbenchEditorBindingOwnsFile(binding, testEditorBinding, testEditorPath) ||
    editor !== testEditor
  )
    return;
  dismissOperatorExplanation(testOperatorExplanation);
  const testEntry = workbenchProject.snapshot.testEntry;
  if (testEntry === undefined || binding.filePath !== testEntry) return;
  const update = editWorkbenchProjectFile(workbenchProject, testEntry, editor.getValue());
  if (update.ok) {
    workbenchProject = update.project;
    persistWorkbenchProject();
  }
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  scheduleRender(false);
}

function onSecondaryEditorChanged(
  binding: WorkbenchEditorBinding,
  path: string,
  editor: SourceEditor,
): void {
  if (
    !workbenchEditorBindingOwnsFile(binding, secondaryEditorBinding, path) ||
    secondaryEditor !== editor ||
    workbenchEditorGroups.secondaryFile !== path
  )
    return;
  const update = editWorkbenchProjectFile(workbenchProject, path, editor.getValue());
  if (!update.ok) return;
  workbenchProject = update.project;
  persistWorkbenchProject();
  sourceEditIdentity += 1;
  sourceCommentPreviews = new Map();
  placementEditController?.sourceChanged();
  clearSourceOriginQuery();
  renderSchematicSelection();
  scheduleRender(false);
}

function clearSecondaryEditorState(): void {
  workbenchEditorGroups = closeWorkbenchSecondaryEditor(workbenchEditorGroups);
  disposeSecondaryEditor();
}

function foldSecondaryEditorTabsIntoPrimary(): void {
  const folded = foldWorkbenchEditorSecondaryTabsToPrimary(workbenchEditorGroups);
  if (folded === workbenchEditorGroups) return;
  workbenchEditorGroups = folded;
  disposeSecondaryEditor();
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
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
  if (!sourceOriginQueryState.isCurrent(artifactIdentity, currentSchematicIdentity())) {
    clearSourceOriginQuery(SOURCE_ORIGIN_STALE_MESSAGE);
    return;
  }

  const lookup = circuitSchematic.sourceOrigins(
    sourceText,
    sourceFileId(sourceEditorPath),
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

  sourceOriginQueryState.begin(artifactIdentity);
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
  openWorkbenchProjectFile(sourceEditorPath);
  findInSchematic.focus();
}

let sourceEditorPath =
  initialActiveFile === workbenchProject.snapshot.testEntry
    ? workbenchProject.snapshot.circuitEntry
    : initialActiveFile;
let testEditorPath = workbenchProject.snapshot.testEntry;
let sourceEditorBinding: WorkbenchEditorBinding = { filePath: sourceEditorPath, generation: 0 };
let testEditorBinding: WorkbenchEditorBinding = { filePath: testEditorPath, generation: 0 };
let secondaryEditorBinding: WorkbenchEditorBinding = { filePath: undefined, generation: 0 };
let secondaryEditorPath: string | undefined;
let secondaryEditor: SourceEditor | undefined;
const sourceProjectCompletionIndex = new SourceProjectCompletionIndex();

function projectEditorForPath(path: string): SourceEditor | undefined {
  if (path === sourceEditorPath) return sourceEditor;
  if (path === testEditorPath) return testEditor;
  if (path === secondaryEditorPath) return secondaryEditor;
  return undefined;
}

function currentWorkbenchEditorApplicationState(): WorkbenchEditorApplicationState {
  const mounts: WorkbenchEditorMountDraft[] = [
    {
      kind: 'source',
      path: sourceEditorPath,
      text: sourceEditor.getValue(),
      selection: sourceEditor.getSelection(),
    },
    ...(testEditorPath === undefined
      ? []
      : [
          {
            kind: 'tests' as const,
            path: testEditorPath,
            text: testEditor.getValue(),
            selection: testEditor.getSelection(),
          },
        ]),
    ...(secondaryEditorPath === undefined || secondaryEditor === undefined
      ? []
      : [
          {
            kind: 'secondary' as const,
            path: secondaryEditorPath,
            text: secondaryEditor.getValue(),
            selection: secondaryEditor.getSelection(),
          },
        ]),
  ];
  return { project: workbenchProject, groups: workbenchEditorGroups, mounts };
}

function syncWorkbenchEditorMountDraft(path: string, draft: WorkbenchEditorMountDraft): void {
  const editor = projectEditorForPath(path);
  if (editor === undefined) return;
  const current = editor.getValue();
  if (current !== draft.text)
    editor.replaceRanges([{ from: 0, to: current.length, insert: draft.text }]);
  editor.setSelection(draft.selection.anchor, draft.selection.head);
}

function readWorkbenchEditorVisibilityState(): WorkbenchEditorVisibilityState {
  return {
    desktop: desktopLayout.matches,
    activeDocument: workbenchViewState.activeDocument,
    sidecarKind: desktopSidecarKind,
    primaryFile: workbenchEditorGroups.primaryFile,
    secondaryFile: workbenchEditorGroups.secondaryFile,
    revision: workbenchEditorVisibilityRevision,
    source: {
      path: sourceEditorPath,
      editor: sourceEditor,
      generation: sourceEditorBinding.generation,
    },
    tests: {
      path: testEditorPath,
      editor: testEditor,
      generation: testEditorBinding.generation,
    },
    secondary: {
      path: secondaryEditorPath,
      editor: secondaryEditor,
      generation: secondaryEditorBinding.generation,
    },
  };
}

function updateWorkbenchEditorVisibilityRevision(): WorkbenchEditorVisibilityState {
  let state = readWorkbenchEditorVisibilityState();
  let key = workbenchEditorVisibilityKey(state);
  if (key !== lastWorkbenchEditorVisibilityKey) {
    if (lastWorkbenchEditorVisibilityKey !== undefined) {
      workbenchEditorVisibilityRevision += 1;
      activeProjectDefinitionQuery = undefined;
      clearPendingProjectOperatorQueries();
      state = readWorkbenchEditorVisibilityState();
      key = workbenchEditorVisibilityKey(state);
    } else {
      workbenchEditorVisibilityRevision = 1;
      state = readWorkbenchEditorVisibilityState();
      key = workbenchEditorVisibilityKey(state);
    }
    lastWorkbenchEditorVisibilityKey = key;
  }
  return state;
}

function workbenchEditorVisibilityIdentity(
  path: string,
  editor: SourceEditor,
): WorkbenchEditorVisibilityIdentity | undefined {
  return visibleWorkbenchEditorIdentity(path, editor, updateWorkbenchEditorVisibilityRevision());
}

function isWorkbenchEditorVisible(path: string, editor: SourceEditor): boolean {
  return workbenchEditorVisibilityIdentity(path, editor) !== undefined;
}

function focusWorkbenchEditor(group: WorkbenchEditorGroupId): void {
  workbenchEditorGroups = focusWorkbenchEditorGroup(workbenchEditorGroups, group);
  updateProjectFileTabSelection();
  for (const [panel, path] of [
    [sourceDocument, sourceEditorPath],
    [testsDocument, testEditorPath],
    [secondaryEditorDocument, workbenchEditorGroups.secondaryFile],
  ] as const) {
    const owner =
      path === undefined ? undefined : workbenchEditorGroupForPath(workbenchEditorGroups, path);
    panel.dataset.focused = String(owner === workbenchEditorGroups.focusedGroup);
  }
  schematicSidecar.dataset.focused = String(
    desktopSidecarKind === 'editor' && workbenchEditorGroups.focusedGroup === 'secondary',
  );
  workbenchShell.dataset.focusedEditorGroup = workbenchEditorGroups.focusedGroup;
}

function focusProjectEditorPath(path: string): void {
  const panel = secondaryDocumentForPath(path);
  const editor = projectEditorForPath(path);
  if (panel === undefined || editor === undefined) return;
  const content = panel.querySelector<HTMLElement>('.cm-content, .native-source-editor');
  content?.focus({ preventScroll: true });
  requestAnimationFrame(() => editor.requestMeasure());
}

for (const [panel, pathForPanel] of [
  [sourceDocument, () => sourceEditorPath],
  [testsDocument, () => testEditorPath],
] as const) {
  panel.addEventListener('focusin', () => {
    const path = pathForPanel();
    const group =
      path === undefined ? undefined : workbenchEditorGroupForPath(workbenchEditorGroups, path);
    focusWorkbenchEditor(group ?? 'primary');
  });
}
secondaryEditorDocument.addEventListener('focusin', () => focusWorkbenchEditor('secondary'));
schematicSidecar.addEventListener('focusin', () => {
  if (desktopSidecarKind === 'editor') focusWorkbenchEditor('secondary');
});

schematicSidecarDefinition.addEventListener('click', () => {
  const path = workbenchEditorGroups.secondaryFile;
  const editor = path === undefined ? undefined : projectEditorForPath(path);
  if (path !== undefined && editor !== undefined)
    requestProjectDefinition(path, editor, editor.getSelection().head);
});

function completionRoleForFile(filePath: string): SourceProjectCompletionRole {
  if (filePath === workbenchProject.snapshot.circuitEntry) return 'circuit';
  if (filePath === workbenchProject.snapshot.testEntry) return 'test';
  return 'module';
}

const sourceProjectCompletionSource = createSourceProjectCompletionSource(
  sourceProjectCompletionIndex,
  () => {
    const filePath = sourceEditorPath;
    const role = completionRoleForFile(filePath);
    return {
      snapshot: workbenchProject.snapshot,
      filePath,
      role,
      isCurrent: () =>
        sourceEditorPath === filePath && isWorkbenchEditorVisible(filePath, sourceEditor),
    };
  },
);

const testProjectCompletionSource = createSourceProjectCompletionSource(
  sourceProjectCompletionIndex,
  () => {
    const filePath = testEditorPath;
    if (filePath === undefined) return undefined;
    return {
      snapshot: workbenchProject.snapshot,
      filePath,
      role: 'test',
      isCurrent: () =>
        testEditorPath === filePath && isWorkbenchEditorVisible(filePath, testEditor),
    };
  },
);

function createBoundSourceEditor(
  path: string,
  value: string,
  kind: SourceEditorKind | 'auto',
): SourceEditor {
  const binding = { filePath: path, generation: sourceEditorBinding.generation + 1 };
  sourceEditorBinding = binding;
  let editor!: SourceEditor;
  editor = createSourceEditor(
    sourceHost,
    value,
    () => {
      if (workbenchEditorBindingMatches(binding, sourceEditorBinding))
        onSourceChanged(binding, editor);
    },
    kind,
    `CombLang source editor, ${path}`,
    sourceEditorDiagnostics,
    (offset) => requestProjectDefinition(path, editor, offset),
    sourceOperatorHoverProvider,
    sourceProjectCompletionSource,
  );
  return editor;
}

function createBoundTestEditor(
  path: string | undefined,
  value: string,
  kind: SourceEditorKind | 'auto',
): SourceEditor {
  const binding = { filePath: path, generation: testEditorBinding.generation + 1 };
  testEditorBinding = binding;
  let editor!: SourceEditor;
  editor = createSourceEditor(
    testHost,
    value,
    () => {
      if (workbenchEditorBindingMatches(binding, testEditorBinding)) onTestChanged(binding, editor);
    },
    kind,
    `CombLang test editor, ${path ?? 'no test entry'}`,
    testEditorDiagnostics,
    (offset) => {
      if (path !== undefined) requestProjectDefinition(path, editor, offset);
    },
    testOperatorHoverProvider,
    testProjectCompletionSource,
  );
  return editor;
}

function disposeSecondaryEditor(): void {
  secondaryEditorBinding = {
    filePath: undefined,
    generation: secondaryEditorBinding.generation + 1,
  };
  const editor = secondaryEditor;
  secondaryEditor = undefined;
  secondaryEditorPath = undefined;
  editor?.destroy();
  secondaryEditorHost.replaceChildren();
  secondaryEditorDocument.hidden = true;
}

function refreshSecondaryEditorForCurrentPath(force = false): void {
  const path = workbenchEditorGroups.secondaryFile;
  const previousOwner = path === undefined ? undefined : projectEditorForPath(path);
  const previousSelection = previousOwner?.getSelection();
  if (path === undefined || secondaryDocumentForPath(path) !== secondaryEditorDocument) {
    if (path !== undefined && force && path === sourceEditorPath) {
      const kind = sourceEditor.kind;
      sourceEditor.destroy();
      sourceEditor = createBoundSourceEditor(path, projectFileText(path), kind);
      if (previousSelection !== undefined)
        sourceEditor.setSelection(previousSelection.anchor, previousSelection.head);
      updateEditorModeUi();
      applyCurrentProjectDiagnostics();
    } else if (path !== undefined && force && path === testEditorPath) {
      const kind = testEditor.kind;
      testEditor.destroy();
      testEditor = createBoundTestEditor(path, projectFileText(path), kind);
      if (previousSelection !== undefined)
        testEditor.setSelection(previousSelection.anchor, previousSelection.head);
      updateTestEditorModeUi();
      applyCurrentProjectDiagnostics();
    }
    disposeSecondaryEditor();
    return;
  }
  if (!force && secondaryEditorPath === path && secondaryEditor !== undefined) return;

  const oldEditor = secondaryEditor;
  const binding = { filePath: path, generation: secondaryEditorBinding.generation + 1 };
  secondaryEditorBinding = binding;
  secondaryEditorPath = path;
  oldEditor?.destroy();
  let editor!: SourceEditor;
  const role = completionRoleForFile(path);
  const completionSource = createSourceProjectCompletionSource(sourceProjectCompletionIndex, () => {
    const current =
      secondaryEditor === editor &&
      secondaryEditorPath === path &&
      workbenchEditorGroups.secondaryFile === path;
    if (!current) return undefined;
    return {
      snapshot: workbenchProject.snapshot,
      filePath: path,
      role,
      isCurrent: () =>
        secondaryEditor === editor &&
        secondaryEditorPath === path &&
        workbenchEditorGroups.secondaryFile === path,
    };
  });
  editor = createSourceEditor(
    secondaryEditorHost,
    projectFileText(path),
    () => {
      if (
        !workbenchEditorBindingMatches(binding, secondaryEditorBinding) ||
        secondaryEditor !== editor ||
        workbenchEditorGroups.secondaryFile !== path
      )
        return;
      onSecondaryEditorChanged(binding, path, editor);
    },
    sourceEditor.kind,
    `CombLang secondary editor, ${path}`,
    sourceEditorDiagnostics,
    (offset) => requestProjectDefinition(path, editor, offset),
    (offset) =>
      requestProjectOperatorExplanation(
        path,
        path === workbenchProject.snapshot.testEntry ? 'test' : 'circuit',
        editor,
        offset,
        'hover',
        'exact',
      ),
    completionSource,
  );
  secondaryEditor = editor;
  if (previousSelection !== undefined)
    editor.setSelection(previousSelection.anchor, previousSelection.head);
  secondaryEditorDocument.hidden = false;
  applyCurrentProjectDiagnostics();
}

let sourceEditor: SourceEditor = createBoundSourceEditor(sourceEditorPath, initialSource, 'auto');
let testEditor: SourceEditor = createBoundTestEditor(testEditorPath, initialTests, 'auto');
let currentProjectDiagnostics: readonly Diagnostic[] = [];
let currentTestFailureDiagnostics: readonly Diagnostic[] = [];
if (desktopSidecarKind === 'editor') refreshSecondaryEditorForCurrentPath(true);

function persistWorkbenchProject(): void {
  const wasSaved = workbenchProjectSaved;
  if (workbenchProjectWritable) {
    workbenchProjectSaved = saveWorkbenchProject(workbenchStorage, workbenchProject);
    if (!workbenchProjectSaved) {
      workbenchProjectStorageMessage =
        'Project save failed; editor contents remain available in this page.';
    } else {
      workbenchProjectStorageMessage = '';
    }
  } else {
    workbenchProjectSaved = false;
  }
  if (!workbenchProjectWritable && workbenchProjectStorageMessage.length === 0) {
    workbenchProjectStorageMessage = 'Saved project was left untouched; edits remain in this page.';
  }
  projectStorageStatus.textContent = workbenchProjectStorageMessage;
  projectStorageStatus.dataset.state =
    workbenchProjectStorageMessage.length === 0 ? 'saved' : 'warning';
  if (!wasSaved && workbenchProjectSaved) persistWorkbenchOpenFiles();
}

function persistWorkbenchOpenFiles(): void {
  persistWorkbenchOpenFileStateForSavedProject(
    workbenchStorage,
    workbenchProject,
    workbenchEditorGroups,
    workbenchProjectSaved,
  );
}

function projectFileRole(path: string): string {
  const roles: string[] = [];
  if (path === workbenchProject.snapshot.circuitEntry) roles.push('Circuit');
  if (path === workbenchProject.snapshot.testEntry) roles.push('Tests');
  return roles.length === 0 ? 'Helper file' : roles.join(' · ');
}

function projectPathForFileId(fileId: string | undefined): string | undefined {
  return workbenchProject.snapshot.files.find((file) => sourceFileId(file.path) === fileId)?.path;
}

function projectTextForFileId(fileId: string | undefined): string {
  return projectFileText(projectPathForFileId(fileId) ?? workbenchProject.snapshot.circuitEntry);
}

function formatProjectDiagnostic(diagnostic: Diagnostic): string {
  return formatSourceDiagnostic(diagnostic, projectTextForFileId(diagnostic.span?.fileId));
}

function eachConcreteCopyActionProviderForEditor(
  path: string,
  editor: SourceEditor,
): SourceEditorDiagnosticActionProvider | undefined {
  if (path === workbenchProject.snapshot.testEntry || editor.getValue() !== projectFileText(path)) {
    return undefined;
  }
  const project = workbenchProject;
  const sourceText = editor.getValue();
  const sourceRevision = currentRevision;
  const editIdentity = sourceEditIdentity;
  const planEdit = createEachConcreteCopyEditPlanner(path, sourceText);
  return (diagnostic) =>
    createEachConcreteCopyCodeAction(
      path,
      sourceText,
      diagnostic,
      sourceRevision,
      editIdentity,
      () => ({
        filePath: projectPathForFileId(diagnostic.span?.fileId) ?? '',
        sourceText: editor.getValue(),
        sourceRevision: currentRevision,
        sourceEditIdentity,
        diagnosticIsCurrent:
          showEachConcreteCopyHint && currentProjectDiagnostics.includes(diagnostic),
        editorIsCurrent:
          workbenchProject === project &&
          projectEditorForPath(path) === editor &&
          isWorkbenchEditorVisible(path, editor),
      }),
      (edit) => editor.replaceRanges([{ from: edit.from, to: edit.to, insert: edit.insert }]),
      planEdit,
    );
}

function applyCurrentProjectDiagnostics(
  visibleProjectDiagnostics = visibleWorkbenchDiagnostics(
    currentProjectDiagnostics,
    showEachConcreteCopyHint,
  ),
): void {
  sourceEditor.setDiagnostics(
    [
      ...visibleProjectDiagnostics.filter(
        (diagnostic) =>
          diagnostic.span === undefined ||
          diagnostic.span.fileId === sourceFileId(sourceEditorPath),
      ),
      ...currentTestFailureDiagnostics.filter(
        (diagnostic) => diagnostic.span?.fileId === sourceFileId(sourceEditorPath),
      ),
    ],
    eachConcreteCopyActionProviderForEditor(sourceEditorPath, sourceEditor),
  );
  if (testEditorPath !== undefined) {
    testEditor.setDiagnostics([
      ...visibleProjectDiagnostics.filter(
        (diagnostic) =>
          diagnostic.span !== undefined && diagnostic.span.fileId === sourceFileId(testEditorPath!),
      ),
      ...currentTestFailureDiagnostics.filter(
        (diagnostic) => diagnostic.span?.fileId === sourceFileId(testEditorPath!),
      ),
    ]);
  } else {
    testEditor.setDiagnostics([]);
  }
  if (secondaryEditor !== undefined && secondaryEditorPath !== undefined) {
    const fileId = sourceFileId(secondaryEditorPath);
    secondaryEditor.setDiagnostics(
      [
        ...visibleProjectDiagnostics.filter((diagnostic) => diagnostic.span?.fileId === fileId),
        ...currentTestFailureDiagnostics.filter((diagnostic) => diagnostic.span?.fileId === fileId),
      ],
      eachConcreteCopyActionProviderForEditor(secondaryEditorPath, secondaryEditor),
    );
  }
}

function setCurrentProjectDiagnostics(
  diagnostics: readonly Diagnostic[],
  navigateToFirstError = false,
): void {
  currentProjectDiagnostics = diagnostics;
  if (navigateToFirstError) {
    const firstError = diagnostics.find(
      ({ severity, span }) =>
        severity === 'error' && projectPathForFileId(span?.fileId) !== undefined,
    );
    const path = projectPathForFileId(firstError?.span?.fileId);
    if (path !== undefined && path !== workbenchProject.activeFile) openWorkbenchProjectFile(path);
  }
  applyCurrentProjectDiagnostics();
}

function updateProjectFileTabSelection(): void {
  const documentId = workbenchViewState.activeDocument;
  projectEditorTabs.hidden = documentId === 'schematic' && !desktopLayout.matches;
  secondaryProjectEditorTabs.hidden =
    !desktopLayout.matches ||
    desktopSidecarKind !== 'editor' ||
    workbenchEditorGroups.secondaryTabs.length === 0;
  projectEditorTabs.dataset.focused = String(workbenchEditorGroups.focusedGroup === 'primary');
  secondaryProjectEditorTabs.dataset.focused = String(
    workbenchEditorGroups.focusedGroup === 'secondary',
  );
  desktopSchematicView.setAttribute('aria-pressed', String(documentId === 'schematic'));

  for (const [strip, selectedPath] of [
    [projectEditorTabs, workbenchEditorGroups.primaryFile],
    [secondaryProjectEditorTabs, workbenchEditorGroups.secondaryFile],
  ] as const) {
    for (const tab of strip.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
      const selected = tab.dataset.projectFile === selectedPath;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
  }
}

function syncDesktopOpenFilesFromGroups(): void {
  desktopOpenFiles.clear();
  for (const path of workbenchEditorGroupFiles(workbenchEditorGroups)) desktopOpenFiles.add(path);
}

function closeDesktopFileTab(path: string): void {
  const previous = workbenchEditorGroups;
  const next = closeWorkbenchEditorFile(previous, path);
  if (next === previous) return;
  workbenchEditorGroups = next;

  const primaryChanged = next.primaryFile !== previous.primaryFile;
  if (primaryChanged) {
    const update = setWorkbenchActiveFile(workbenchProject, next.primaryFile);
    if (!update.ok) {
      workbenchEditorGroups = previous;
      workbenchProjectStorageMessage = update.message;
      renderProjectFiles();
      return;
    }
    workbenchProject = update.project;
    persistWorkbenchProject();
    if (workbenchViewState.activeDocument === 'schematic') {
      const transition = transitionWorkbenchProjectActiveFile(
        workbenchViewState,
        next.primaryFile,
        workbenchProject.snapshot.testEntry,
        true,
      );
      workbenchViewState = transition.viewState;
      lastEditableDocument = transition.editableDocument;
      mountWorkbenchProjectFile(next.primaryFile, false);
    } else mountWorkbenchProjectFile(next.primaryFile);
  }

  if (next.secondaryFile === undefined) {
    disposeSecondaryEditor();
    if (desktopSidecarKind === 'editor') desktopSidecarKind = undefined;
  } else if (next.secondaryFile !== previous.secondaryFile) {
    refreshSecondaryEditorForCurrentPath();
  }
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
  renderProjectFileTabs();
  renderWorkbenchView();
  const focusedPath = next.focusedGroup === 'secondary' ? next.secondaryFile : next.primaryFile;
  requestAnimationFrame(() => {
    if (focusedPath !== undefined) focusProjectEditorPath(focusedPath);
  });
}

function renderProjectFileTabs(): void {
  const paths = workbenchProject.snapshot.files.map(({ path }) => path);
  workbenchEditorGroups = reconcileWorkbenchEditorGroups(
    workbenchEditorGroups,
    paths,
    workbenchProject.activeFile,
  );
  syncDesktopOpenFilesFromGroups();
  if (
    draggedWorkbenchEditorTab !== undefined &&
    (draggedWorkbenchEditorTab.projectGeneration !== workbenchProjectGeneration ||
      !paths.includes(draggedWorkbenchEditorTab.path) ||
      workbenchEditorGroupForPath(workbenchEditorGroups, draggedWorkbenchEditorTab.path) !==
        draggedWorkbenchEditorTab.sourceGroup)
  )
    clearWorkbenchEditorTabDrag();

  const renderTabStrip = (
    strip: HTMLElement,
    group: WorkbenchEditorGroupId,
    visiblePaths: readonly string[],
  ): void => {
    strip.dataset.editorGroup = group;
    const existing = strip.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    if (
      existing.length !== visiblePaths.length ||
      visiblePaths.some((path, index) => existing[index]?.dataset.projectFile !== path)
    ) {
      const tabs = visiblePaths.map((path) => {
        const tab = document.createElement('span');
        tab.className = 'project-file-tab';
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'tab');
        button.textContent = path.slice(path.lastIndexOf('/') + 1);
        button.dataset.projectFile = path;
        button.draggable = desktopLayout.matches;
        button.addEventListener('dragstart', (event) => {
          if (!desktopLayout.matches || event.dataTransfer === null) {
            event.preventDefault();
            return;
          }
          const currentGroup = workbenchEditorGroupForPath(workbenchEditorGroups, path);
          if (currentGroup !== group) {
            event.preventDefault();
            return;
          }
          const drag: WorkbenchEditorTabDrag = {
            token: `editor-tab-${++workbenchEditorTabDragSequence}-${Math.random().toString(36).slice(2)}`,
            path,
            sourceGroup: group,
            projectGeneration: workbenchProjectGeneration,
          };
          draggedWorkbenchEditorTab = drag;
          editorSecondaryDropTarget.hidden = !canShowWorkbenchEditorSecondaryDropTarget(
            drag,
            workbenchEditorGroups,
            workbenchProject.snapshot.files.map(({ path }) => path),
            workbenchProjectGeneration,
            desktopLayout.matches,
            desktopSidecarKind !== undefined,
          );
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(
            WORKBENCH_EDITOR_TAB_DRAG_TYPE,
            encodeWorkbenchEditorTabDrag(drag),
          );
        });
        button.addEventListener('dragend', clearWorkbenchEditorTabDrag);

        const actions = document.createElement('span');
        actions.className = 'project-file-tab-actions';
        const move = document.createElement('button');
        move.type = 'button';
        move.className = 'project-file-tab-move';
        move.textContent = '↔';
        const targetGroup = group === 'primary' ? 'secondary' : 'primary';
        move.setAttribute('aria-label', `Move ${path} to ${targetGroup} editor group`);
        move.title = `Move to ${targetGroup} editor group`;
        move.addEventListener('click', () => moveWorkbenchProjectFile(path, targetGroup));

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'project-file-tab-close';
        close.textContent = '×';
        close.setAttribute('aria-label', `Close ${path}`);
        close.title = `Close ${path}`;
        close.addEventListener('click', () => closeDesktopFileTab(path));
        actions.append(move, close);
        tab.append(button, actions);
        return tab;
      });
      strip.replaceChildren(...tabs);
      bindTabList(
        strip,
        '[role="tab"]',
        (button) => {
          const path = button.dataset.projectFile!;
          if (group === 'primary') openWorkbenchProjectFile(path);
          else openWorkbenchProjectFileBeside(path);
        },
        true,
      );
    }

    const groupPaths =
      group === 'primary' ? workbenchEditorGroups.primaryTabs : workbenchEditorGroups.secondaryTabs;
    for (const tab of strip.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
      const path = tab.dataset.projectFile!;
      tab.draggable = desktopLayout.matches;
      const container = tab.parentElement;
      const move = container?.querySelector<HTMLButtonElement>('.project-file-tab-move');
      const close = container?.querySelector<HTMLButtonElement>('.project-file-tab-close');
      tab.title = `${path} · ${projectFileRole(path)}`;
      tab.setAttribute(
        'aria-controls',
        path === workbenchProject.snapshot.testEntry
          ? 'tests-document'
          : group === 'secondary' && path !== sourceEditorPath
            ? 'secondary-editor-document'
            : 'source-document',
      );
      if (move !== null && move !== undefined)
        move.disabled =
          group === 'primary' &&
          groupPaths.length === 1 &&
          workbenchEditorGroups.secondaryTabs.length === 0;
      if (close !== null && close !== undefined)
        close.disabled = workbenchEditorGroupFiles(workbenchEditorGroups).length <= 1;
    }
  };

  renderTabStrip(
    projectEditorTabs,
    'primary',
    desktopLayout.matches ? workbenchEditorGroups.primaryTabs : paths,
  );
  renderTabStrip(secondaryProjectEditorTabs, 'secondary', workbenchEditorGroups.secondaryTabs);
  updateProjectFileTabSelection();
}

function renderProjectFiles(): void {
  if (draggedProjectFile !== undefined && draggedProjectFile.project !== workbenchProject) {
    draggedProjectFile = undefined;
    delete projectDropSurface.dataset.fileDrag;
    clearProjectDragTarget();
  }
  const active = workbenchProject.activeFile;
  const testEntry = workbenchProject.snapshot.testEntry;
  const previousActive =
    projectFileList.querySelector<HTMLButtonElement>('[aria-current="page"]')?.dataset.filePath;
  const folderStates = new Map(
    Array.from(
      projectFileList.querySelectorAll<HTMLDetailsElement>('details[data-folder]'),
      (item) => [item.dataset.folder!, item.open],
    ),
  );
  const focusedFile = projectFileList.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.filePath
    : undefined;
  let replacementFocus: HTMLButtonElement | undefined;
  const scrollTop = projectFileList.scrollTop;

  function renderFile(file: ProjectFileFolder['files'][number]): HTMLLIElement {
    const row = document.createElement('li');
    row.className = 'project-file-row';
    row.dataset.filePath = file.path;
    const button = document.createElement('button');
    button.className = 'project-tree-file';
    button.type = 'button';
    button.dataset.filePath = file.path;
    if (file.path === active) button.setAttribute('aria-current', 'page');
    if (file.path === focusedFile) replacementFocus = button;
    const role = projectFileRole(file.path);
    button.setAttribute('aria-label', `${file.path}, ${role}`);
    button.title = file.path;
    const glyph = document.createElement('span');
    glyph.className = 'project-tree-file-icon';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = 'TS';
    const name = document.createElement('span');
    name.className = 'project-tree-name';
    name.textContent = file.name;
    button.append(glyph, name);
    if (file.path === workbenchProject.snapshot.circuitEntry || file.path === testEntry) {
      const badge = document.createElement('span');
      badge.className = 'project-tree-entry';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = role;
      button.append(badge);
    }
    button.addEventListener('click', () => {
      selectedProjectFolder = file.path.slice(0, file.path.lastIndexOf('/') + 1);
      openWorkbenchProjectFile(file.path);
    });
    button.draggable = true;
    button.addEventListener('dragstart', (event) => {
      if (event.dataTransfer === null) return;
      draggedProjectFile = { path: file.path, project: workbenchProject };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(PROJECT_FILE_DRAG_TYPE, file.path);
      row.dataset.dragging = '';
      projectDropSurface.dataset.fileDrag = file.path.includes('/') ? 'nested' : 'root';
    });
    button.addEventListener('dragend', () => {
      draggedProjectFile = undefined;
      delete row.dataset.dragging;
      delete projectDropSurface.dataset.fileDrag;
      clearProjectDragTarget();
    });
    const actions = document.createElement('span');
    actions.className = 'project-file-actions';
    const openBeside = document.createElement('button');
    openBeside.type = 'button';
    openBeside.className = 'desktop-workbench-only';
    openBeside.textContent = '↗';
    openBeside.title = `Open ${file.path} beside the current editor`;
    openBeside.setAttribute('aria-label', `Open ${file.path} beside`);
    openBeside.addEventListener('click', (event) => {
      event.stopPropagation();
      selectedProjectFolder = file.path.slice(0, file.path.lastIndexOf('/') + 1);
      openWorkbenchProjectFileBeside(file.path);
    });
    const rename = document.createElement('button');
    rename.type = 'button';
    rename.textContent = '✎';
    rename.title = `Rename ${file.path}`;
    rename.setAttribute('aria-label', `Rename ${file.path}`);
    rename.addEventListener('click', () => showProjectPathEditor('rename', rename, file.path));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'F2') return;
      event.preventDefault();
      showProjectPathEditor('rename', button, file.path);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = `Remove ${file.path}`;
    remove.setAttribute('aria-label', `Remove ${file.path}`);
    remove.addEventListener('click', () => removeWorkbenchProjectFileFromList(file.path));
    actions.append(openBeside, rename, remove);
    row.append(button, actions);
    return row;
  }

  function renderFolder(folder: ProjectFileFolder, prefix: string): HTMLUListElement {
    const list = document.createElement('ul');
    list.className = 'project-tree';
    for (const [name, child] of [...folder.folders].sort(([a], [b]) => a.localeCompare(b))) {
      const path = `${prefix}${name}/`;
      const item = document.createElement('li');
      const details = document.createElement('details');
      details.dataset.folder = path;
      details.open =
        active.startsWith(path) && active !== previousActive
          ? true
          : (folderStates.get(path) ?? false);
      const summary = document.createElement('summary');
      summary.title = path;
      if (path === selectedProjectFolder) summary.dataset.selected = '';
      summary.addEventListener('click', () => {
        projectFileList.querySelector('[data-selected]')?.removeAttribute('data-selected');
        selectedProjectFolder = path;
        summary.dataset.selected = '';
      });
      const icon = document.createElement('span');
      icon.className = 'project-tree-folder-icon';
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'project-tree-name';
      label.textContent = name;
      summary.append(icon, label);
      details.append(summary, renderFolder(child, path));
      item.append(details);
      list.append(item);
    }
    for (const file of folder.files) list.append(renderFile(file));
    return list;
  }

  const tree = buildProjectFileTree(
    workbenchProject.snapshot.files.map(({ path }) => path),
    workbenchProject.folders,
  );
  const editHadFocus = projectCreateForm.contains(document.activeElement);
  if (projectFileList.contains(projectCreateForm)) projectFileList.before(projectCreateForm);
  projectFileList.replaceChildren(renderFolder(tree, ''));
  if (projectPathEdit !== undefined) placeProjectPathEditor();
  applyMobileFileSearch();
  projectFileList.scrollTop = scrollTop;
  if (editHadFocus) projectCreatePath.focus({ preventScroll: true });
  else replacementFocus?.focus({ preventScroll: true });
  desktopCircuitEntry.textContent = workbenchProject.snapshot.circuitEntry;
  desktopCircuitEntry.title = workbenchProject.snapshot.circuitEntry;
  projectActiveFileLabel.textContent = `${active} · ${projectFileRole(active)}`;
  projectSetCircuit.disabled =
    active === workbenchProject.snapshot.circuitEntry || active === testEntry;
  projectSetTest.disabled =
    active === testEntry || active === workbenchProject.snapshot.circuitEntry;
  projectClearTest.disabled = testEntry === undefined;
  const testDocumentTab = document.querySelector<HTMLButtonElement>(
    '.document-tabs [data-workbench-document="tests"]',
  );
  if (testDocumentTab !== null) testDocumentTab.disabled = testEntry === undefined;
  desktopOpenTests.disabled = testEntry === undefined;
  projectSetTest.title =
    active === workbenchProject.snapshot.circuitEntry
      ? 'Circuit and test entries must be separate files.'
      : 'Use this file as the test entry.';
  renderProjectFileTabs();
  projectStorageStatus.textContent = workbenchProjectStorageMessage;
  projectStorageStatus.dataset.state =
    workbenchProjectStorageMessage.length === 0 ? 'saved' : 'warning';
}

function applyMobileFileSearch(): void {
  const query = mobileFileSearch.value.trim().toLocaleLowerCase();
  for (const row of projectFileList.querySelectorAll<HTMLElement>('.project-file-row'))
    row.hidden = query !== '' && !row.dataset.filePath?.toLocaleLowerCase().includes(query);
  for (const folder of projectFileList.querySelectorAll<HTMLDetailsElement>(
    'details[data-folder]',
  )) {
    const hasMatch = folder.querySelector('.project-file-row:not([hidden])') !== null;
    folder.hidden = query !== '' && !hasMatch;
    if (query !== '' && hasMatch) folder.open = true;
  }
}

function mountWorkbenchProjectFile(path: string, activate = true): void {
  const text = projectFileText(path);
  if (path === workbenchProject.snapshot.testEntry) {
    testEditorPath = path;
    const kind = testEditor.kind;
    testEditor.destroy();
    testEditor = createBoundTestEditor(path, text, kind);
    updateTestEditorModeUi();
    applyCurrentProjectDiagnostics();
    if (activate) activateDocument('tests');
  } else {
    sourceEditorPath = path;
    const kind = sourceEditor.kind;
    sourceEditor.destroy();
    sourceEditor = createBoundSourceEditor(path, text, kind);
    updateEditorModeUi();
    applyCurrentProjectDiagnostics();
    if (activate) activateDocument('source');
  }
  renderProjectFiles();
  requestAnimationFrame(requestActiveEditorMeasure);
}

function mountWorkbenchProjectState(): void {
  placementEditController?.sourceChanged();
  sourceEditIdentity += 1;
  workbenchEditorGroups = reconcileWorkbenchEditorGroups(
    { ...workbenchEditorGroups, primaryFile: workbenchProject.activeFile },
    workbenchProject.snapshot.files.map(({ path }) => path),
    workbenchProject.activeFile,
  );
  if (workbenchEditorGroups.secondaryFile === undefined && desktopSidecarKind === 'editor')
    desktopSidecarKind = undefined;
  const testEntry = workbenchProject.snapshot.testEntry;
  const activeIsTest = workbenchProject.activeFile === testEntry;
  const transition = transitionWorkbenchProjectActiveFile(
    workbenchViewState,
    workbenchProject.activeFile,
    testEntry,
  );
  workbenchViewState = transition.viewState;
  lastEditableDocument = transition.editableDocument;
  sourceEditorPath = activeIsTest
    ? workbenchProject.snapshot.circuitEntry
    : workbenchProject.activeFile;
  testEditorPath = testEntry;
  const sourceKind = sourceEditor.kind;
  const testKind = testEditor.kind;
  sourceEditor.destroy();
  testEditor.destroy();
  sourceEditor = createBoundSourceEditor(
    sourceEditorPath,
    projectFileText(sourceEditorPath),
    sourceKind,
  );
  testEditor = createBoundTestEditor(testEntry, projectFileText(testEntry), testKind);
  refreshSecondaryEditorForCurrentPath(true);
  currentProjectDiagnostics = [];
  updateEditorModeUi();
  updateTestEditorModeUi();
  applyCurrentProjectDiagnostics();
  renderProjectFiles();
  activateDocument(activeIsTest ? 'tests' : 'source');
  requestAnimationFrame(requestActiveEditorMeasure);
}

function applyWorkbenchProjectFileMutation(
  update: ReturnType<typeof renameWorkbenchProjectFile>,
): void {
  if (!update.ok) {
    workbenchProjectStorageMessage = update.message;
    renderProjectFiles();
    return;
  }
  workbenchProject = update.project;
  workbenchEditorGroups = reconcileWorkbenchEditorGroups(
    workbenchEditorGroups,
    workbenchProject.snapshot.files.map(({ path }) => path),
    workbenchProject.activeFile,
  );
  if (workbenchEditorGroups.secondaryFile === undefined && desktopSidecarKind === 'editor') {
    desktopSidecarKind = undefined;
    disposeSecondaryEditor();
  }
  persistWorkbenchProject();
  mountWorkbenchProjectState();
  persistWorkbenchOpenFiles();
  scheduleRender(false);
}

function inspectWorkbenchProjectReferences(
  snapshot: SourceProjectSnapshot,
): Promise<readonly SourceProjectModuleReference[] | undefined> {
  return new Promise((resolve) => {
    const requestId = ++projectFileReferenceRequestId;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./parser.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve(undefined);
      return;
    }
    let settled = false;
    const finish = (references: readonly SourceProjectModuleReference[] | undefined): void => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve(references);
    };
    worker.addEventListener('message', (event: MessageEvent<ProjectFileReferenceResponse>) => {
      if (event.data.kind !== 'project-file-references') return;
      if (event.data.requestId !== requestId) return;
      finish(event.data.ok ? event.data.references : undefined);
    });
    worker.addEventListener(
      'error',
      (event) => {
        event.preventDefault();
        finish(undefined);
      },
      { once: true },
    );
    try {
      worker.postMessage({ kind: 'inspect-project-file-references', requestId, snapshot });
    } catch {
      finish(undefined);
    }
  });
}

async function submitProjectRename(path: string, requestedPath: string): Promise<void> {
  const editor = projectPathEdit;
  if (editor === undefined) return;
  const expectedProject = workbenchProject;
  const confirmed = editor.confirmation;
  let update: WorkbenchProjectUpdate;
  if (confirmed?.project === expectedProject && confirmed.path === requestedPath) {
    update = confirmed.update;
  } else {
    update = renameWorkbenchProjectFile(expectedProject, path, requestedPath);
    if (update.ok && update.project !== expectedProject) {
      projectCreatePath.readOnly = true;
      projectCreateSubmit.disabled = true;
      const references = await inspectWorkbenchProjectReferences(expectedProject.snapshot);
      if (projectPathEdit !== editor) return;
      projectCreatePath.readOnly = false;
      projectCreateSubmit.disabled = false;
      update =
        workbenchProject !== expectedProject
          ? { ok: false, message: 'The project changed. Try the rename again.' }
          : references === undefined
            ? { ok: false, message: 'Project imports could not be checked. Try again.' }
            : renameWorkbenchProjectFile(expectedProject, path, requestedPath, references);
      if (update.ok && update.warnings?.length) {
        editor.confirmation = { project: expectedProject, path: requestedPath, update };
        projectCreateError.textContent = `Some imports cannot be updated automatically. Submit again to continue. ${update.warnings.join(' ')}`;
        projectCreatePath.focus();
        return;
      }
    }
  }
  if (!update.ok) {
    projectCreateError.textContent = update.message;
    projectCreatePath.focus();
    return;
  }
  closeProjectCreation();
  if (update.project === expectedProject) return;
  const fileIndex = expectedProject.snapshot.files.findIndex((file) => file.path === path);
  const renamedPath = update.project.snapshot.files[fileIndex]?.path;
  if (renamedPath !== undefined)
    workbenchEditorGroups = renameWorkbenchEditorGroupFile(
      workbenchEditorGroups,
      path,
      renamedPath,
    );
  if (renamedPath !== undefined && desktopOpenFiles.has(path)) {
    const tabs = renameWorkbenchOpenFileTab([...desktopOpenFiles], path, renamedPath);
    desktopOpenFiles.clear();
    for (const tab of tabs) desktopOpenFiles.add(tab);
  }
  applyWorkbenchProjectFileMutation(update);
}

async function removeWorkbenchProjectFileFromList(path: string): Promise<void> {
  const update = removeWorkbenchProjectFile(workbenchProject, path);
  if (!update.ok) {
    workbenchProjectStorageMessage = update.message;
    renderProjectFiles();
    return;
  }
  const expectedProject = workbenchProject;
  const references = await inspectWorkbenchProjectReferences(expectedProject.snapshot);
  if (workbenchProject !== expectedProject) {
    workbenchProjectStorageMessage =
      'Removal canceled because the project changed during reference inspection.';
    renderProjectFiles();
    return;
  }
  if (references === undefined) {
    workbenchProjectStorageMessage =
      'Project references could not be inspected; removal was canceled.';
    renderProjectFiles();
    return;
  }
  const direct =
    references?.filter(
      (reference) => reference.importerPath !== path && reference.targetPath === path,
    ) ?? [];
  const uncertain =
    references?.filter(
      (reference) =>
        reference.importerPath !== path &&
        reference.targetPath === undefined &&
        (reference.specifier === undefined ||
          reference.specifier.startsWith('./') ||
          reference.specifier.startsWith('../')),
    ) ?? [];
  const warningLines = [
    ...direct.map(
      (reference) =>
        `${reference.importerPath}: ${reference.kind}${reference.specifier === undefined ? '' : ` ${JSON.stringify(reference.specifier)}`}`,
    ),
    ...uncertain.map(
      (reference) =>
        `${reference.importerPath}: ${reference.kind} dependency could not be resolved automatically`,
    ),
  ];
  if (references === undefined) warningLines.push('Project references could not be inspected.');
  if (
    warningLines.length > 0 &&
    !window.confirm(
      `Removing ${path} may affect these references:\n\n${warningLines.join('\n')}\n\nRemove anyway?`,
    )
  )
    return;
  applyWorkbenchProjectFileMutation(update);
}

function currentWorkbenchProjectForExport():
  | { readonly ok: true; readonly project: WorkbenchProjectState }
  | { readonly ok: false; readonly message: string } {
  return materializeWorkbenchEditorApplication(currentWorkbenchEditorApplicationState());
}

function exportWorkbenchProject(): void {
  const current = currentWorkbenchProjectForExport();
  if (!current.ok) {
    workbenchProjectStorageMessage = current.message;
    renderProjectFiles();
    return;
  }
  const exported = serializeWorkbenchProjectDocument(current.project);
  if (!exported.ok) {
    workbenchProjectStorageMessage = exported.message;
    renderProjectFiles();
    return;
  }
  try {
    const blob = new Blob([exported.text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'comblang-project.json';
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    workbenchProjectStorageMessage = 'Project export could not be started in this browser.';
    renderProjectFiles();
  }
}

async function prepareWorkbenchProjectImport(
  file: File,
  request: WorkbenchProjectImportRequest,
): Promise<void> {
  const result = await readWorkbenchProjectImportFile(
    file,
    workbenchProjectImportRequests,
    request,
    () => workbenchProject,
  );
  if (
    result.status === 'obsolete' ||
    !workbenchProjectImportRequests.isCurrent(request, workbenchProject)
  )
    return;
  if (result.status === 'invalid') {
    workbenchProjectStorageMessage = result.message;
    renderProjectFiles();
    return;
  }
  pendingWorkbenchImport = {
    project: result.project,
    expectedCurrent: request.expectedProject,
    fileName: file.name,
  };
  const snapshot = result.project.snapshot;
  projectImportSummary.textContent = `${file.name} · ${snapshot.files.length} files · ${file.size.toLocaleString()} bytes. Applying replaces the complete open project.`;
  projectImportFiles.replaceChildren(
    ...snapshot.files.map((fileEntry) => {
      const item = document.createElement('li');
      const roles = [
        ...(fileEntry.path === snapshot.circuitEntry ? ['circuit entry'] : []),
        ...(fileEntry.path === snapshot.testEntry ? ['test entry'] : []),
        ...(fileEntry.path === result.project.activeFile ? ['active file'] : []),
      ];
      item.textContent = `${fileEntry.path}${roles.length === 0 ? '' : ` · ${roles.join(' · ')}`}`;
      return item;
    }),
  );
  projectImportDialog.showModal();
  projectImportApply.focus();
}

function cancelWorkbenchProjectImport(): void {
  workbenchProjectImportRequests.invalidate();
  pendingWorkbenchImport = undefined;
  projectImportDialog.close();
}

function applyWorkbenchProjectImport(): void {
  workbenchProjectImportRequests.invalidate();
  const pending = pendingWorkbenchImport;
  if (pending === undefined) {
    projectImportDialog.close();
    return;
  }
  const result = commitWorkbenchProjectImport(
    workbenchStorage,
    workbenchProject,
    pending.expectedCurrent,
    pending.project,
    workbenchProjectWritable,
  );
  pendingWorkbenchImport = undefined;
  projectImportDialog.close();
  if (result.status === 'stale') {
    workbenchProjectStorageMessage =
      'Import canceled because the open project changed. Choose the file again to review it.';
    renderProjectFiles();
    return;
  }
  if (result.status === 'invalid') {
    workbenchProjectStorageMessage = result.message;
    renderProjectFiles();
    return;
  }
  clearWorkbenchEditorTabDrag();
  workbenchProjectGeneration += 1;
  workbenchProject = result.project;
  workbenchProjectSaved = result.saved;
  clearSecondaryEditorState();
  workbenchEditorGroups = createWorkbenchEditorGroups(workbenchProject.activeFile);
  desktopSidecarKind = undefined;
  desktopOpenFiles.clear();
  const replacementOpenFiles = result.saved
    ? resetWorkbenchOpenFiles(workbenchStorage, workbenchProject)
    : [workbenchProject.activeFile];
  for (const path of replacementOpenFiles) desktopOpenFiles.add(path);
  selectedProjectFolder = '';
  workbenchProjectStorageMessage = result.saved
    ? ''
    : 'Imported project is open in memory but was not saved. The previous saved project remains unchanged.';
  mountWorkbenchProjectState();
  if (result.saved) persistWorkbenchOpenFiles();
  scheduleRender(false);
}

function activateSecondaryWorkbenchProjectFile(
  path: string,
  requestedGroup: WorkbenchEditorGroupId,
): void {
  const previousProject = workbenchProject;
  const transition = selectWorkbenchEditorApplicationFile(
    currentWorkbenchEditorApplicationState(),
    path,
    requestedGroup,
  );
  if (!transition.ok) {
    workbenchProjectStorageMessage = transition.message;
    renderProjectFiles();
    return;
  }
  if (transition.state.groups.focusedGroup !== 'secondary') return;

  workbenchProject = transition.state.project;
  workbenchEditorGroups = transition.state.groups;
  if (desktopLayout.matches) desktopSidecarKind = 'editor';
  if (workbenchViewState.activeDocument === 'schematic') {
    workbenchViewState = activateWorkbenchDocument(workbenchViewState, lastEditableDocument);
  }
  refreshSecondaryEditorForCurrentPath();
  for (const mount of transition.state.mounts) syncWorkbenchEditorMountDraft(mount.path, mount);
  if (workbenchProject !== previousProject) persistWorkbenchProject();
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
  renderProjectFileTabs();
  renderWorkbenchView();
  requestAnimationFrame(() => focusProjectEditorPath(path));
}

function openWorkbenchProjectFile(path: string): void {
  const previous = workbenchEditorGroups;
  const requested = requestWorkbenchEditorFile(workbenchEditorGroups, path, 'primary');
  if (requested.focusedGroup === 'secondary') {
    activateSecondaryWorkbenchProjectFile(path, 'primary');
    return;
  }
  workbenchEditorGroups = requested;
  if (workbenchProject.activeFile === path) {
    const expectedDocument = path === workbenchProject.snapshot.testEntry ? 'tests' : 'source';
    const mountedPath = expectedDocument === 'tests' ? testEditorPath : sourceEditorPath;
    if (mountedPath !== path) {
      mountWorkbenchProjectFile(path);
      refreshSecondaryEditorForCurrentPath();
      syncDesktopOpenFilesFromGroups();
      persistWorkbenchOpenFiles();
    } else {
      if (workbenchViewState.activeDocument !== expectedDocument)
        activateDocument(expectedDocument);
      renderProjectFileTabs();
      renderWorkbenchView();
      syncDesktopOpenFilesFromGroups();
      persistWorkbenchOpenFiles();
      requestAnimationFrame(() => focusProjectEditorPath(path));
    }
    return;
  }
  const update = setWorkbenchActiveFile(workbenchProject, path);
  if (!update.ok) {
    workbenchEditorGroups = previous;
    workbenchProjectStorageMessage = update.message;
    renderProjectFiles();
    return;
  }
  workbenchProject = update.project;
  persistWorkbenchProject();
  mountWorkbenchProjectFile(path);
  refreshSecondaryEditorForCurrentPath();
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
}

function openWorkbenchProjectFileBeside(path: string): void {
  if (!desktopLayout.matches) return;
  const requested = requestWorkbenchEditorFile(workbenchEditorGroups, path, 'secondary');
  if (requested.focusedGroup === 'primary') {
    openWorkbenchProjectFile(path);
    return;
  }
  activateSecondaryWorkbenchProjectFile(path, 'secondary');
}

function moveWorkbenchProjectFile(path: string, targetGroup: WorkbenchEditorGroupId): void {
  if (!desktopLayout.matches) return;
  const previous = workbenchEditorGroups;
  const transition = moveWorkbenchEditorApplicationFile(
    currentWorkbenchEditorApplicationState(),
    path,
    targetGroup,
  );
  if (!transition.ok) {
    workbenchProjectStorageMessage = transition.message;
    renderProjectFiles();
    return;
  }
  if (transition.state.groups === previous) return;

  workbenchProject = transition.state.project;
  workbenchEditorGroups = transition.state.groups;
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();

  if (workbenchEditorGroups.secondaryTabs.length > 0) {
    desktopSidecarKind = 'editor';
  } else if (desktopSidecarKind === 'editor') {
    desktopSidecarKind = undefined;
  }

  const preserveSchematic = workbenchViewState.activeDocument === 'schematic';
  if (workbenchProject.activeFile !== previous.primaryFile) {
    const activeTransition = transitionWorkbenchProjectActiveFile(
      workbenchViewState,
      workbenchProject.activeFile,
      workbenchProject.snapshot.testEntry,
      preserveSchematic,
    );
    workbenchViewState = activeTransition.viewState;
    lastEditableDocument = activeTransition.editableDocument;
    mountWorkbenchProjectFile(workbenchProject.activeFile, !preserveSchematic);
  }
  refreshSecondaryEditorForCurrentPath();
  for (const mount of transition.state.mounts) syncWorkbenchEditorMountDraft(mount.path, mount);
  persistWorkbenchProject();
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
  renderProjectFileTabs();
  renderWorkbenchView();
  const focusedPath =
    workbenchEditorGroups.focusedGroup === 'secondary'
      ? workbenchEditorGroups.secondaryFile
      : workbenchEditorGroups.primaryFile;
  requestAnimationFrame(() => {
    if (focusedPath !== undefined) focusProjectEditorPath(focusedPath);
  });
}

function closeDesktopSidecar(): void {
  if (desktopSidecarKind === 'editor') clearSecondaryEditorState();
  desktopSidecarKind = undefined;
  syncDesktopOpenFilesFromGroups();
  persistWorkbenchOpenFiles();
  if (workbenchViewState.activeDocument === 'schematic') {
    workbenchViewState = activateWorkbenchDocument(workbenchViewState, lastEditableDocument);
  }
  renderProjectFileTabs();
  renderWorkbenchView();
  requestAnimationFrame(() => {
    focusProjectEditorPath(workbenchEditorGroups.primaryFile);
    requestActiveEditorMeasure();
  });
}

function applyWorkbenchProjectUpdate(
  update: ReturnType<typeof setWorkbenchCircuitEntry>,
  compile: boolean,
): void {
  if (!update.ok) {
    workbenchProjectStorageMessage = update.message;
    renderProjectFiles();
    return;
  }
  workbenchProject = update.project;
  persistWorkbenchProject();
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  workbenchEditorGroups = reconcileWorkbenchEditorGroups(
    workbenchEditorGroups,
    workbenchProject.snapshot.files.map(({ path }) => path),
    workbenchProject.activeFile,
  );
  mountWorkbenchProjectState();
  persistWorkbenchOpenFiles();
  if (compile) scheduleRender(false);
}

function placeProjectPathEditor(): void {
  const editor = projectPathEdit;
  if (editor === undefined) return;
  if (editor.sourcePath !== undefined) {
    const row = projectFileList.querySelector(
      `li[data-file-path="${CSS.escape(editor.sourcePath)}"]`,
    );
    if (row !== null) {
      row.append(projectCreateForm);
      return;
    }
  } else if (editor.folder !== '') {
    const folder = projectFileList.querySelector<HTMLDetailsElement>(
      `details[data-folder="${CSS.escape(editor.folder)}"]`,
    );
    if (folder !== null) {
      folder.open = true;
      folder.querySelector('summary')?.after(projectCreateForm);
      return;
    }
  }
  projectFileList.before(projectCreateForm);
}

function showProjectPathEditor(
  kind: 'file' | 'folder' | 'rename',
  initiator: HTMLElement,
  sourcePath?: string,
  requestedPath?: string,
): void {
  projectPathEdit = {
    kind,
    ...(sourcePath === undefined ? {} : { sourcePath }),
    initiator,
    folder: selectedProjectFolder,
  };
  projectCreateLabel.textContent =
    kind === 'rename'
      ? 'Rename or move file'
      : kind === 'file'
        ? 'New TypeScript file'
        : 'New folder';
  projectCreatePath.placeholder = kind === 'folder' ? 'lib' : 'file.ts';
  projectCreatePath.value = requestedPath ?? sourcePath ?? selectedProjectFolder;
  projectCreatePath.readOnly = false;
  projectCreateSubmit.disabled = false;
  projectCreateError.textContent = '';
  projectCreateForm.hidden = false;
  projectCreateForm.dataset.kind = kind;
  placeProjectPathEditor();
  projectCreatePath.focus();
  const value = projectCreatePath.value;
  projectCreatePath.setSelectionRange(
    value.lastIndexOf('/') + 1,
    kind === 'rename' && value.endsWith('.ts') ? value.length - 3 : value.length,
  );
}

function closeProjectCreation(): void {
  const initiator = projectPathEdit?.initiator;
  projectPathEdit = undefined;
  projectCreateForm.hidden = true;
  projectFileList.before(projectCreateForm);
  (initiator?.isConnected ? initiator : projectFileCreate).focus();
}

function submitProjectCreation(event: SubmitEvent): void {
  event.preventDefault();
  const editor = projectPathEdit;
  if (editor === undefined || projectCreatePath.readOnly) return;
  const path = projectCreatePath.value.trim();
  const isFolder = editor.kind === 'folder';
  if (path.length === 0 || path.endsWith('/')) {
    projectCreateError.textContent = isFolder ? 'Enter a folder name.' : 'Enter a file name.';
    projectCreatePath.focus();
    return;
  }
  const filePath = path.endsWith('.ts') ? path : `${path}.ts`;
  if (editor.sourcePath !== undefined) {
    void submitProjectRename(editor.sourcePath, filePath);
    return;
  }
  let transitionMounts: readonly WorkbenchEditorMountDraft[] | undefined;
  if (isFolder) {
    const update = addWorkbenchProjectFolder(workbenchProject, path);
    if (!update.ok) {
      projectCreateError.textContent = update.message;
      projectCreatePath.focus();
      return;
    }
    workbenchProject = update.project;
  } else {
    const transition = createWorkbenchEditorApplicationFile(
      currentWorkbenchEditorApplicationState(),
      filePath,
    );
    if (!transition.ok) {
      projectCreateError.textContent = transition.message;
      projectCreatePath.focus();
      return;
    }
    workbenchProject = transition.state.project;
    workbenchEditorGroups = transition.state.groups;
    transitionMounts = transition.state.mounts;
  }
  persistWorkbenchProject();
  closeProjectCreation();
  if (isFolder) {
    selectedProjectFolder = `${path}/`;
    renderProjectFiles();
    for (const folder of projectFileList.querySelectorAll<HTMLDetailsElement>(
      'details[data-folder]',
    ))
      if (selectedProjectFolder.startsWith(folder.dataset.folder!)) folder.open = true;
    projectFileList.querySelector<HTMLElement>('summary[data-selected]')?.focus();
    return;
  }
  selectedProjectFolder = workbenchProject.activeFile.slice(
    0,
    workbenchProject.activeFile.lastIndexOf('/') + 1,
  );
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  openWorkbenchProjectFile(workbenchProject.activeFile);
  for (const mount of transitionMounts ?? []) syncWorkbenchEditorMountDraft(mount.path, mount);
  persistWorkbenchOpenFiles();
  scheduleRender(false);
}

function clearProjectDragTarget(): void {
  projectDragTarget?.removeAttribute('data-file-drop');
  projectDragTarget = undefined;
  delete projectDropSurface.dataset.rootDrop;
  window.clearTimeout(projectDragExpandTimer);
  projectDragExpandTimer = undefined;
}

function clearWorkbenchEditorTabDropTarget(): void {
  workbenchEditorTabDropTarget?.removeAttribute('data-editor-tab-drop-target');
  workbenchEditorTabDropTarget = undefined;
}

function clearWorkbenchEditorTabDrag(): void {
  draggedWorkbenchEditorTab = undefined;
  clearWorkbenchEditorTabDropTarget();
  editorSecondaryDropTarget.hidden = true;
}

function workbenchEditorTabDropSurface(
  event: DragEvent,
): { readonly element: HTMLElement; readonly group: WorkbenchEditorGroupId } | undefined {
  if (!desktopLayout.matches) return undefined;
  const path = event.composedPath();
  if (
    !editorSecondaryDropTarget.hidden &&
    path.some((target) => target instanceof Node && documentViews.contains(target))
  ) {
    const bounds = editorSecondaryDropTarget.getBoundingClientRect();
    if (
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom
    )
      return { element: editorSecondaryDropTarget, group: 'secondary' };
  }
  const selector =
    '.project-editor-tabs[data-editor-group], .document-view[data-editor-group], #schematic-sidecar[data-editor-group], .editor-secondary-drop-target[data-editor-group]';
  const element = path.find(
    (target): target is HTMLElement => target instanceof HTMLElement && target.matches(selector),
  );
  if (element === undefined || element.closest('[hidden]') !== null) return undefined;
  const group = element.dataset.editorGroup;
  return group === 'primary' || group === 'secondary' ? { element, group } : undefined;
}

document.addEventListener(
  'dragover',
  (event) => {
    const transfer = event.dataTransfer;
    if (transfer === null || !transfer.types.includes(WORKBENCH_EDITOR_TAB_DRAG_TYPE)) return;
    event.preventDefault();
    const surface = workbenchEditorTabDropSurface(event);
    const drag = draggedWorkbenchEditorTab;
    const canDrop =
      surface !== undefined &&
      canDropWorkbenchEditorTab(
        drag,
        drag,
        workbenchEditorGroups,
        workbenchProject.snapshot.files.map(({ path }) => path),
        workbenchProjectGeneration,
        surface.group,
        desktopLayout.matches,
      );
    clearWorkbenchEditorTabDropTarget();
    if (canDrop && surface !== undefined) {
      workbenchEditorTabDropTarget = surface.element;
      surface.element.dataset.editorTabDropTarget = '';
    }
    transfer.dropEffect = canDrop ? 'move' : 'none';
  },
  true,
);
document.addEventListener(
  'dragleave',
  (event) => {
    if (!event.dataTransfer?.types.includes(WORKBENCH_EDITOR_TAB_DRAG_TYPE)) return;
    const target = workbenchEditorTabDropTarget;
    if (target === undefined) return;
    if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
    clearWorkbenchEditorTabDropTarget();
  },
  true,
);
document.addEventListener(
  'drop',
  (event) => {
    const transfer = event.dataTransfer;
    if (transfer === null || !transfer.types.includes(WORKBENCH_EDITOR_TAB_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = draggedWorkbenchEditorTab;
    const payload = decodeWorkbenchEditorTabDrag(transfer.getData(WORKBENCH_EDITOR_TAB_DRAG_TYPE));
    const surface = workbenchEditorTabDropSurface(event);
    const canDrop =
      surface !== undefined &&
      canDropWorkbenchEditorTab(
        drag,
        payload,
        workbenchEditorGroups,
        workbenchProject.snapshot.files.map(({ path }) => path),
        workbenchProjectGeneration,
        surface.group,
        desktopLayout.matches,
      );
    clearWorkbenchEditorTabDrag();
    if (canDrop && drag !== undefined && surface !== undefined)
      moveWorkbenchProjectFile(drag.path, surface.group);
  },
  true,
);
window.addEventListener('blur', clearWorkbenchEditorTabDrag);

function projectDropTarget(event: DragEvent) {
  const drag = draggedProjectFile;
  const element = event.target;
  if (drag?.project !== workbenchProject || !(element instanceof Element)) return undefined;
  const file = element.closest<HTMLElement>('li[data-file-path]');
  const inTree = projectFileList.contains(element);
  if (!inTree && !element.closest('.project-files-heading, #project-root-drop-zone'))
    return undefined;
  const folder = element.closest<HTMLDetailsElement>('details[data-folder]');
  const path = file?.dataset.filePath;
  const root = folder === null;
  const destination = projectFileDropPath(
    drag.path,
    path !== undefined
      ? { kind: 'file', path }
      : root
        ? { kind: 'root' }
        : { kind: 'folder', path: folder.dataset.folder! },
  );
  const highlight = folder?.querySelector('summary') ?? projectRootDropZone;
  return destination === undefined ? undefined : { drag, destination, highlight, folder };
}

function ensureWorkbenchTestEntry(): string | undefined {
  if (workbenchProject.snapshot.testEntry !== undefined) return workbenchProject.snapshot.testEntry;
  let index = 1;
  let path = DEFAULT_TEST_PATH;
  while (workbenchProject.snapshot.files.some((file) => file.path === path)) {
    index += 1;
    path = `circuit.test-${index}.ts`;
  }
  const added = addWorkbenchProjectFile(workbenchProject, path);
  if (!added.ok) {
    workbenchProjectStorageMessage = added.message;
    renderProjectFiles();
    return undefined;
  }
  const assigned = setWorkbenchTestEntry(added.project, path);
  if (!assigned.ok) {
    workbenchProjectStorageMessage = assigned.message;
    renderProjectFiles();
    return undefined;
  }
  workbenchProject = assigned.project;
  persistWorkbenchProject();
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  renderProjectFiles();
  scheduleRender(false);
  return path;
}

projectDropSurface.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes(PROJECT_FILE_DRAG_TYPE)) return;
  const drop = projectDropTarget(event);
  if (drop === undefined) {
    clearProjectDragTarget();
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  if (projectDragTarget === drop.highlight) return;
  clearProjectDragTarget();
  projectDragTarget = drop.highlight;
  drop.highlight.dataset.fileDrop = '';
  if (drop.folder === null) projectDropSurface.dataset.rootDrop = '';
  if (drop.folder?.open === false) {
    const folder = drop.folder;
    projectDragExpandTimer = window.setTimeout(() => {
      if (folder.isConnected && projectDragTarget === drop.highlight) folder.open = true;
    }, 500);
  }
});
projectDropSurface.addEventListener('dragleave', (event) => {
  if (!(event.relatedTarget instanceof Node) || !projectDropSurface.contains(event.relatedTarget))
    clearProjectDragTarget();
});
projectDropSurface.addEventListener('drop', (event) => {
  const drop = projectDropTarget(event);
  clearProjectDragTarget();
  if (drop === undefined || event.dataTransfer?.getData(PROJECT_FILE_DRAG_TYPE) !== drop.drag.path)
    return;
  event.preventDefault();
  draggedProjectFile = undefined;
  delete projectDropSurface.dataset.fileDrag;
  if (drop.folder !== null) drop.folder.open = true;
  showProjectPathEditor('rename', drop.highlight, drop.drag.path, drop.destination);
  projectCreateForm.requestSubmit();
});
projectFileCreate.addEventListener('click', () => showProjectPathEditor('file', projectFileCreate));
projectFolderCreate.addEventListener('click', () =>
  showProjectPathEditor('folder', projectFolderCreate),
);
projectCreateForm.addEventListener('submit', submitProjectCreation);
projectCreateCancel.addEventListener('click', closeProjectCreation);
projectCreatePath.addEventListener('input', () => {
  if (projectPathEdit !== undefined) delete projectPathEdit.confirmation;
  projectCreateError.textContent = '';
});
projectCreateForm.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closeProjectCreation();
});
projectExportButton.addEventListener('click', exportWorkbenchProject);
projectImportButton.addEventListener('click', () => projectImportInput.click());
projectImportInput.addEventListener('change', () => {
  const file = projectImportInput.files?.[0];
  projectImportInput.value = '';
  if (file === undefined) {
    workbenchProjectImportRequests.invalidate();
    return;
  }
  const request = workbenchProjectImportRequests.begin(workbenchProject);
  void prepareWorkbenchProjectImport(file, request);
});
projectImportCancel.addEventListener('click', cancelWorkbenchProjectImport);
projectImportApply.addEventListener('click', applyWorkbenchProjectImport);
projectImportDialog.addEventListener('cancel', () => {
  workbenchProjectImportRequests.invalidate();
  pendingWorkbenchImport = undefined;
});
projectImportDialog.addEventListener('close', () => {
  workbenchProjectImportRequests.invalidate();
  pendingWorkbenchImport = undefined;
});
projectSetCircuit.addEventListener('click', () =>
  applyWorkbenchProjectUpdate(
    setWorkbenchCircuitEntry(workbenchProject, workbenchProject.activeFile),
    true,
  ),
);
projectSetTest.addEventListener('click', () =>
  applyWorkbenchProjectUpdate(
    setWorkbenchTestEntry(workbenchProject, workbenchProject.activeFile),
    true,
  ),
);
projectClearTest.addEventListener('click', () =>
  applyWorkbenchProjectUpdate(setWorkbenchTestEntry(workbenchProject, undefined), true),
);
renderProjectFiles();

placementEditController = createPlacementEditController(
  currentPlacementEditContext,
  {
    getValue: () => projectTextForFileId(currentPlacementEditContext().sourceFileId),
    replaceRanges: (ranges) => {
      const context = currentPlacementEditContext();
      const path = projectPathForFileId(context.sourceFileId);
      if (path === undefined || path === workbenchProject.snapshot.testEntry)
        throw new Error('The placement owner file is no longer an editable circuit source.');
      let editor = projectEditorForPath(path);
      if (editor === undefined || !isWorkbenchEditorVisible(path, editor)) {
        const ownerSpan = context.placementOrigin?.source ?? context.sourceOrigin;
        if (ownerSpan === undefined || ownerSpan.fileId !== context.sourceFileId)
          throw new Error('The placement owner source range is unavailable for navigation.');
        revealWorkbenchSourceSpan(ownerSpan);
        editor = projectEditorForPath(path);
      }
      if (editor === undefined || !isWorkbenchEditorVisible(path, editor))
        throw new Error('Could not open the placement owner source file.');
      editor.replaceRanges(ranges);
    },
  },
  renderPlacementEditState,
  compilePlacementCandidate,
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
placementEditAcceptWarnings.addEventListener('change', () =>
  placementEditController?.acceptWarnings(placementEditAcceptWarnings.checked),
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

bindEachConcreteCopyHintPreference(
  eachConcreteCopyHint,
  workbenchStorage,
  showEachConcreteCopyHint,
  () => currentProjectDiagnostics,
  (visibleDiagnostics, enabled) => {
    showEachConcreteCopyHint = enabled;
    applyCurrentProjectDiagnostics(visibleDiagnostics);
  },
);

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
  editorLabel.textContent = sourceEditorPath;
  editorLabel.title = sourceEditorPath;
  editorMode.textContent = native ? 'CodeMirror' : 'Native editor';
  refreshEditorInputDiagnosticsStatus();
}

function replaceSourceEditor(kind: SourceEditorKind): void {
  placementEditController?.invalidateProposal('Preview cleared because the editor mode changed.');
  const value = sourceEditor.getValue();
  sourceEditor.destroy();
  sourceEditor = createBoundSourceEditor(sourceEditorPath, value, kind);
  refreshSecondaryEditorForCurrentPath(true);
  updateEditorModeUi();
}

editorMode.addEventListener('click', () => {
  replaceSourceEditor(sourceEditor.kind === 'native' ? 'codemirror' : 'native');
  if (!desktopLayout.matches) {
    const settings = editorMode.closest('details');
    if (settings !== null) {
      settings.open = false;
      settings.querySelector('summary')?.focus();
    }
  }
});
sourceGoToDefinition.addEventListener('click', () =>
  requestProjectDefinition(sourceEditorPath, sourceEditor, sourceEditor.getSelection().head),
);
sourceExplainOperator.addEventListener('click', () =>
  explainOperatorAtCaret(sourceEditorPath, 'circuit', sourceEditor, sourceOperatorExplanation),
);
sourceOperatorExplanation
  .querySelector('button')
  ?.addEventListener('click', () => dismissOperatorExplanation(sourceOperatorExplanation));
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
  if (projectPathForFileId(node.source.fileId) === undefined) {
    renderSchematicSelection();
    return;
  }
  revealWorkbenchSourceSpan(node.source);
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
  if (projectPathForFileId(origin.source.fileId) === undefined) {
    renderSchematicSelection();
    return;
  }
  revealWorkbenchSourceSpan(origin.source);
});

function updateTestEditorModeUi(): void {
  const native = testEditor.kind === 'native';
  testEditorLabel.textContent = testEditorPath ?? 'No test entry';
  testEditorLabel.title = testEditorPath ?? '';
  testEditorMode.textContent = native ? 'CodeMirror' : 'Native editor';
}

function replaceTestEditor(kind: SourceEditorKind): void {
  const value = testEditor.getValue();
  testEditor.destroy();
  testEditor = createBoundTestEditor(testEditorPath, value, kind);
  updateTestEditorModeUi();
}

testEditorMode.addEventListener('click', () => {
  replaceTestEditor(testEditor.kind === 'native' ? 'codemirror' : 'native');
});
testGoToDefinition.addEventListener('click', () => {
  if (testEditorPath !== undefined)
    requestProjectDefinition(testEditorPath, testEditor, testEditor.getSelection().head);
});
testExplainOperator.addEventListener('click', () =>
  explainOperatorAtCaret(testEditorPath, 'test', testEditor, testOperatorExplanation),
);
testOperatorExplanation
  .querySelector('button')
  ?.addEventListener('click', () => dismissOperatorExplanation(testOperatorExplanation));
updateTestEditorModeUi();

desktopLayout.addEventListener('change', () => {
  if (!desktopLayout.matches) {
    clearWorkbenchEditorTabDrag();
    const collapsed = collapseWorkbenchEditorGroupsToFile(workbenchEditorGroups);
    const update =
      collapsed.activeFile === workbenchProject.activeFile
        ? undefined
        : setWorkbenchActiveFile(workbenchProject, collapsed.activeFile);
    workbenchEditorGroups = collapsed.state;
    desktopSidecarKind = undefined;
    disposeSecondaryEditor();
    if (update?.ok) {
      workbenchProject = update.project;
      persistWorkbenchProject();
      mountWorkbenchProjectState();
    }
    syncDesktopOpenFilesFromGroups();
    persistWorkbenchOpenFiles();
  }
  placeWorkspaceStatus();
  placeMobileEditorChrome();
  renderProjectFileTabs();
  renderWorkbenchView();
  requestAnimationFrame(requestActiveEditorMeasure);
});
const mobileDocumentSlot = requiredElement<HTMLElement>('#mobile-document-slot');
const mobileEditorModeSlot = requiredElement<HTMLElement>('#mobile-editor-mode-slot');
const desktopEditorModePosition = document.createComment('Desktop editor mode');
editorMode.before(desktopEditorModePosition);
function placeMobileEditorChrome(): void {
  if (desktopLayout.matches) {
    desktopSchematicView.before(projectEditorTabs);
    desktopEditorModePosition.after(editorMode);
  } else {
    mobileDocumentSlot.prepend(projectEditorTabs);
    mobileEditorModeSlot.append(editorMode);
  }
}
placeMobileEditorChrome();

requiredElement<HTMLButtonElement>('#mobile-schematic-properties-close').addEventListener(
  'click',
  () => {
    if (desktopLayout.matches || selectedSchematicNode === undefined) return;
    mobilePropertiesDismissed = true;
    workbenchShell.dataset.mobilePropertiesDismissed = 'true';
    document.querySelector<HTMLElement>('.physical-schematic-viewport')?.focus({
      preventScroll: true,
    });
  },
);
desktopSchematicOpenBeside.addEventListener('click', () => setDesktopSchematicSplit(true));
desktopSchematicView.addEventListener('click', () => {
  if (desktopLayout.matches && desktopSidecarKind === 'editor') {
    activateDocument('schematic');
    return;
  }
  setDesktopSchematicSplit(false);
  activateDocument('schematic');
});
desktopSchematicClose.addEventListener('click', closeDesktopSidecar);
desktopOpenTests.addEventListener('click', () => {
  const path = workbenchProject.snapshot.testEntry;
  if (path !== undefined) openWorkbenchProjectFile(path);
});
bindTabList(requiredElement<HTMLElement>('.document-tabs'), '[role="tab"]', (button) => {
  const documentId = button.dataset.workbenchDocument as WorkbenchDocumentId | undefined;
  if (documentId === 'source') openWorkbenchProjectFile(workbenchProject.snapshot.circuitEntry);
  else if (documentId === 'tests') {
    if (workbenchProject.snapshot.testEntry !== undefined)
      openWorkbenchProjectFile(workbenchProject.snapshot.testEntry);
    else renderTestsBlocked('Assign a project file as the test entry to run tests.');
  } else if (documentId !== undefined) activateDocument(documentId);
});
for (const button of document.querySelectorAll<HTMLButtonElement>(
  '.explorer-panel [data-workbench-document]',
)) {
  button.addEventListener('click', () => {
    const documentId = button.dataset.workbenchDocument as WorkbenchDocumentId | undefined;
    if (documentId !== undefined) activateDocument(documentId);
  });
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-blueprint-tool]')) {
  button.addEventListener('click', () => {
    const tool = button.dataset.blueprintTool as Exclude<WorkbenchBlueprintToolId, 'closed'>;
    const menu = button.closest<HTMLDetailsElement>('.project-explorer-actions');
    if (menu !== null) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
    const nextTool = workbenchViewState.activeBlueprintTool === tool ? 'closed' : tool;
    activateBlueprintTool(nextTool);
    if (nextTool !== 'closed' && matchMedia('(max-width: 860px)').matches) {
      requestAnimationFrame(() => blueprintToolHost.scrollIntoView({ block: 'start' }));
    }
  });
}
blueprintToolClose.addEventListener('click', () => activateBlueprintTool('closed'));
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
function activateDebugView(button: HTMLButtonElement): void {
  if (button.dataset.debugView === 'live') activateLiveInspection();
  else if (button.dataset.debugView === 'test') activateTestInspection();
  else if (button.dataset.debugView === 'output') activateOutput('tests');
}
bindTabList(inspectorTabs, '[data-debug-view]', activateDebugView);
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mobile-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.mobileAction;
    if (action === 'files') {
      mobileFilesOpen = !mobileFilesOpen;
      if (mobileFilesOpen) {
        mobileDebugOpen = false;
        workbenchViewState = activateWorkbenchMobilePanel(workbenchViewState, 'files');
      }
      renderWorkbenchView();
    } else if (action === 'editor') {
      mobileFilesOpen = false;
      mobileDebugOpen = false;
      activateDocument(
        workbenchViewState.activeDocument === 'schematic'
          ? lastEditableDocument
          : workbenchViewState.activeDocument,
      );
    } else if (action === 'schematic') {
      mobileFilesOpen = false;
      mobileDebugOpen = false;
      activateDocument('schematic');
    } else if (action === 'debug') {
      mobileFilesOpen = false;
      mobileDebugOpen = true;
      renderWorkbenchView();
    }
  });
}
mobileWorkbenchShade.addEventListener('click', () => {
  mobileFilesOpen = false;
  mobileDebugOpen = false;
  renderWorkbenchView();
});
mobileFileDrawerClose.addEventListener('click', () => {
  mobileFilesOpen = false;
  renderWorkbenchView();
});
mobileFileSearchToggle.addEventListener('click', () => {
  const opening = mobileFileSearchField.hidden;
  mobileFileSearchField.hidden = !opening;
  mobileFileSearchToggle.setAttribute('aria-expanded', String(opening));
  if (opening) {
    mobileFileSearch.focus();
  } else {
    mobileFileSearch.value = '';
    applyMobileFileSearch();
  }
});
mobileFileSearch.addEventListener('input', applyMobileFileSearch);
testShowSchematic.addEventListener('click', () => {
  if (workbenchViewState.inspectionContext.kind !== 'test' || !testRunSnapshotIsCurrent()) return;
  mobileFilesOpen = false;
  mobileDebugOpen = false;
  activateDocument('schematic');
});
mobileContextLive.addEventListener('click', () => {
  workbenchViewState = activateWorkspaceInspection(workbenchViewState);
  mobileFilesOpen = false;
  mobileDebugOpen = false;
  renderWorkbenchView();
});
renderWorkbenchView();
openWorkbenchProjectFile(initialActiveFile);

schematicNetworkParticipantPrevious.addEventListener('click', () => {
  selectedNetworkParticipantPage = Math.max(0, selectedNetworkParticipantPage - 1);
  renderSchematicNetworkParticipants(selectedSchematicNode);
});
schematicNetworkParticipantNext.addEventListener('click', () => {
  selectedNetworkParticipantPage += 1;
  renderSchematicNetworkParticipants(selectedSchematicNode);
});
addTest.addEventListener('click', () => {
  const testPath = ensureWorkbenchTestEntry();
  if (testPath === undefined) return;
  openWorkbenchProjectFile(testPath);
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
  for (const button of copyBlueprintButtons) {
    button.textContent = 'Copy blueprint';
    delete button.dataset.state;
  }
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
    cell.scope = 'col';
    if (typeof header === 'string') cell.textContent = header;
    else cell.append(header);
    row.append(cell);
  }
  const head = document.createElement('thead');
  head.append(row);
  table.append(head, document.createElement('tbody'));
  return table;
}

function liveNetworkColumn(network: SimulationNetworkDescriptor): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.color = network.color;
  const displayName = displayNetworkName(network.displayName ?? network.name);
  button.textContent = displayName;
  button.title = `Show signals for ${displayName}`;
  button.addEventListener('click', () => {
    if (waveformNetwork.value === network.id) return;
    waveformNetworkTargets.selectTarget({ id: network.id, label: displayName });
    onLiveNetworkChanged();
  });
  return button;
}

function pauseSimulation(afterPaused?: () => void): void {
  if (afterPaused !== undefined) pendingAfterSimulationPause = afterPaused;
  if (simulationRunState !== 'running' && simulationRunState !== 'pausing') {
    const pending = pendingAfterSimulationPause;
    pendingAfterSimulationPause = undefined;
    if (pending !== undefined) runSimulationStateCallback(pending, reportStateEdit);
    return;
  }
  if (simulationRunState === 'pausing') return;
  if (simulationRunId === undefined) {
    simulationRunState = 'ready';
    const pending = pendingAfterSimulationPause;
    pendingAfterSimulationPause = undefined;
    if (pending !== undefined) runSimulationStateCallback(pending, reportStateEdit);
    refreshSimulationSummary();
    return;
  }
  simulationRunState = 'pausing';
  simulationWorkerClient.pause(simulationRunId);
  refreshSimulationSummary();
}

function requestSimulationConfirmation(
  title: string,
  detail: string,
  actionLabel: string,
): Promise<boolean> {
  if (resolveSimulationConfirmation !== undefined) completeSimulationConfirmation(false);
  simulationConfirmationTitle.textContent = title;
  simulationConfirmationDetail.textContent = detail;
  simulationConfirmationAccept.textContent = actionLabel;
  return new Promise((resolve) => {
    resolveSimulationConfirmation = resolve;
    simulationConfirmationDialog.showModal();
    simulationConfirmationCancel.focus();
  });
}

function completeSimulationConfirmation(accepted: boolean): void {
  const resolve = resolveSimulationConfirmation;
  resolveSimulationConfirmation = undefined;
  if (simulationConfirmationDialog.open) simulationConfirmationDialog.close();
  resolve?.(accepted);
}

function confirmSimulationBranch(request: SimulationBranchConfirmation): Promise<boolean> {
  const tickRange = `T${request.startTick + 1}–T${request.latestTick}`;
  if (request.action === 'run')
    return requestSimulationConfirmation(
      `Resume from T${request.startTick}?`,
      `This discards the captured future from ${tickRange} and starts a new branch.`,
      `Resume from T${request.startTick}`,
    );
  return requestSimulationConfirmation(
    `Edit T${request.startTick}?`,
    `This discards the captured future from ${tickRange} before changing the selected snapshot.`,
    `Edit at T${request.startTick}`,
  );
}

function confirmSimulationReset(request: SimulationResetConfirmation): Promise<boolean> {
  const detail = `You are viewing T${request.selectedTick}. Reset to T0 stops playback and discards all captured history in this simulation.`;
  return requestSimulationConfirmation('Reset simulation?', detail, 'Reset to T0');
}

function setSimulationEnabled(enabled: boolean): void {
  for (const control of [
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
  simulationStop.disabled = !enabled;
}

function boundedInputValue(input: HTMLInputElement, fallback: number, maximum: number): number {
  const value = Number(input.value);
  return Number.isSafeInteger(value) && value >= 1 && value <= maximum ? value : fallback;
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
  const hasArtifact = currentDemo !== undefined;
  simulationReset.disabled = !hasArtifact;
  simulationLatest.hidden = !hasArtifact || selectedSimulationTick >= currentSimulationTick;
  simulationLatest.disabled =
    !simulationReady || simulationRunState === 'running' || simulationRunState === 'pausing';
  if (!simulationLatest.hidden)
    simulationLatest.setAttribute('aria-label', `Return to latest tick T${currentSimulationTick}`);
  const controlsReady =
    simulationReady && simulationRunState !== 'error' && simulationRunState !== 'terminated';
  setSimulationEnabled(controlsReady);
  simulationStop.disabled =
    !hasArtifact ||
    (simulationRunState !== 'starting' &&
      simulationRunState !== 'running' &&
      simulationRunState !== 'pausing');
  simulationStop.hidden = simulationStop.disabled;
  simulationStep.disabled =
    !controlsReady || simulationRunState === 'running' || simulationRunState === 'pausing';
  simulationRun.disabled =
    !controlsReady || simulationRunState === 'running' || simulationRunState === 'pausing';
  simulationPlay.disabled = !controlsReady || simulationRunState === 'pausing';
  simulationPlayLabel.textContent =
    simulationRunState === 'running' || simulationRunState === 'pausing' ? 'Pause' : 'Play';
  simulationPlay.setAttribute(
    'aria-label',
    simulationRunState === 'running' || simulationRunState === 'pausing'
      ? 'Pause simulation'
      : 'Play simulation',
  );
  simulationRun.setAttribute(
    'aria-label',
    `Run ${boundedInputValue(simulationStepCount, 10, 10_000)} ticks`,
  );
  if (!hasArtifact) {
    simulationTick.min = String(oldestSimulationTick);
    simulationTick.max = String(currentSimulationTick);
    simulationTick.value = String(selectedSimulationTick);
    simulationTick.title = `Available ticks: ${availableTickRangeLabel(oldestSimulationTick, currentSimulationTick)}`;
    simulationStatus.textContent = '';
    proofTitle.textContent = 'Live circuit simulation';
    refreshMobileDebugSummary();
    return;
  }
  simulationTick.min = String(oldestSimulationTick);
  simulationTick.max = String(currentSimulationTick);
  simulationTick.value = String(selectedSimulationTick);
  simulationTick.title = `Available ticks: ${availableTickRangeLabel(oldestSimulationTick, currentSimulationTick)}`;
  simulationStatus.textContent =
    simulationRunState === 'starting'
      ? 'Starting…'
      : simulationRunState === 'running'
        ? `T${selectedSimulationTick} running`
        : simulationRunState === 'pausing'
          ? `T${selectedSimulationTick} pausing`
          : simulationRunState === 'terminated'
            ? 'Stopped'
            : simulationRunState === 'error'
              ? 'Worker error'
              : `T${selectedSimulationTick} paused`;
  proofTitle.textContent = `T${selectedSimulationTick} selected`;
  refreshMobileDebugSummary();
}

function invalidateSimulationViews(): void {
  simulationNetworkPage = undefined;
  overviewView = undefined;
  detailView = undefined;
  currentLiveValuesPage = undefined;
  selectedNetworkValuesResult = undefined;
  pendingSchematicValuesRequest = undefined;
  requestedTimelineViewKey = '';
  requestedLiveValuesKey = '';
  liveValuesPaging.reset();
  historyRequestId = undefined;
  historyRevealTick = undefined;
  simulationStateEdits.invalidate();
  pendingAfterSimulationPause = undefined;
  pendingAfterTickSelection = undefined;
  pendingTickSelectionRequestId = undefined;
  pendingSelectedSimulationTick = undefined;
  latestSimulationEditRequestId = undefined;
  simulationRunId = undefined;
}

function invalidateSimulationProjectionCache(): void {
  overviewView = undefined;
  detailView = undefined;
  currentLiveValuesPage = undefined;
  selectedNetworkValuesResult = undefined;
  pendingSchematicValuesRequest = undefined;
  requestedTimelineViewKey = '';
  requestedLiveValuesKey = '';
  historyRequestId = undefined;
  historyRevealTick = undefined;
}

function invalidateSimulationWorker(): void {
  simulationWorkerClient.invalidate();
  waveformNetworkTargets.clear();
  stateNetworkTargets.clear();
  simulationReady = false;
  simulationRunState = 'unavailable';
  currentSimulationTick = 0;
  oldestSimulationTick = 0;
  selectedSimulationTick = 0;
  simulationInputs = undefined;
  invalidateSimulationViews();
}

function startSimulationWorker(
  plan: DirectElaborationPlan,
  resolvedCircuit: ResolvedCircuit,
): void {
  simulationInputs = { plan, resolvedCircuit };
  simulationReady = false;
  simulationRunState = 'starting';
  currentSimulationTick = 0;
  oldestSimulationTick = 0;
  selectedSimulationTick = 0;
  networkOptionsOffset = 0;
  overviewNetworkOffset = 0;
  detailSignalOffset = 0;
  invalidateSimulationViews();
  simulationWorkerClient.start(plan, resolvedCircuit);
  refreshSimulationSummary();
  renderTimeline();
  renderSelectedNetworkValues();
}

function requestNetworkOptionsPage(offset = networkOptionsOffset): void {
  if (!simulationReady) return;
  networkOptionsOffset = Math.max(0, offset);
  simulationWorkerClient.query({ kind: 'networks', offset: networkOptionsOffset, limit: 50 });
}

function updateTimelineTargets(page: SimulationNetworkPage): void {
  const options = page.networks.map((network) => ({
    id: network.id,
    label: displayNetworkName(network.displayName ?? network.name),
  }));
  waveformNetworkTargets.updatePage(options);
  stateNetworkTargets.updatePage(options);
  const start = page.total === 0 ? 0 : page.offset + 1;
  const end = Math.min(page.total, page.offset + page.networks.length);
  networkOptionsPageStatus.textContent =
    page.total === 0 ? '0 of 0' : `${start}–${end} of ${page.total}`;
  networkOptionsPaging.hidden = page.total <= page.networks.length;
  networkOptionsPrevious.disabled = page.offset <= 0;
  networkOptionsNext.disabled = end >= page.total;
  requestedTimelineViewKey = '';
  renderTimeline();
  renderLiveValuesSnapshot();
}

function requestTimelineViewIfChanged(): void {
  if (!simulationReady) return;
  const selectedNetworkId = waveformNetwork.value;
  const tickLimit = boundedInputValue(timelineWindow, 32, 512);
  const key =
    selectedNetworkId === ''
      ? `overview:${selectedSimulationTick}:${tickLimit}:${overviewNetworkOffset}`
      : `detail:${selectedNetworkId}:${selectedSimulationTick}:${tickLimit}:${detailSignalOffset}`;
  if (key === requestedTimelineViewKey) return;
  requestedTimelineViewKey = key;
  if (selectedNetworkId === '') {
    overviewView = undefined;
    simulationWorkerClient.invalidateViewRequest('detail');
    historyRequestId = simulationWorkerClient.query({
      kind: 'overview',
      selectedTick: selectedSimulationTick,
      tickLimit,
      networkOffset: overviewNetworkOffset,
      networkLimit: 16,
    });
  } else {
    detailView = undefined;
    simulationWorkerClient.invalidateViewRequest('overview');
    historyRequestId = simulationWorkerClient.query({
      kind: 'detail',
      networkId: selectedNetworkId as NetworkId,
      selectedTick: selectedSimulationTick,
      tickLimit,
      signalOffset: detailSignalOffset,
      signalLimit: 32,
    });
  }
}

function renderSimulation(): void {
  requestTimelineViewIfChanged();
  refreshSimulationSummary();
  renderTimeline();
  renderSelectedNetworkValues();
  renderLiveValuesSnapshot();
}

function selectSimulationTick(tick: number, afterSelected?: () => void): void {
  historyRevealTick = undefined;
  if (pendingTickSelectionRequestId !== undefined && pendingSelectedSimulationTick === tick) {
    pendingAfterTickSelection = afterSelected;
    return;
  }
  if (
    tick === selectedSimulationTick &&
    pendingTickSelectionRequestId === undefined &&
    simulationReady &&
    simulationRunState !== 'running' &&
    simulationRunState !== 'pausing'
  ) {
    afterSelected?.();
    return;
  }
  simulationStateEdits.invalidate();
  pauseSimulation(() => {
    pendingAfterTickSelection = afterSelected;
    requestSelectedSimulationTick(tick);
  });
}

function selectHistoryTick(tick: number): void {
  selectSimulationTick(tick, () => {
    historyRevealTick = tick;
    renderTimeline();
  });
}

function startSimulationRun(count: number | 'continuous', tick = selectedSimulationTick): void {
  if (!simulationReady || simulationRunState !== 'ready') return;
  const tickError = simulationTickRequestError(tick, oldestSimulationTick, currentSimulationTick);
  if (tickError !== undefined) {
    stateStatus.textContent = tickError;
    if (selectedSimulationTick < oldestSimulationTick) {
      selectedSimulationTick = currentSimulationTick;
      renderSimulation();
    }
    return;
  }
  const runId = simulationWorkerClient.run(tick, count);
  if (runId === undefined) return;
  historyRevealTick = undefined;
  simulationRunId = runId;
  simulationRunState = 'running';
  refreshSimulationSummary();
}

function stopSimulationWorker(): void {
  if (!simulationWorkerClient.available) return;
  simulationWorkerClient.hardStop();
  simulationReady = false;
  simulationRunState = 'terminated';
  invalidateSimulationViews();
  stateStatus.textContent = `Simulation Worker terminated. Tick T${currentSimulationTick} is the last acknowledged tick; progress inside the interrupted operation is unknown. Reset to start a new session.`;
  renderSimulation();
}

function resetSimulationWorkerNow(): void {
  if (simulationInputs === undefined) return;
  selectedSimulationTick = 0;
  currentSimulationTick = 0;
  oldestSimulationTick = 0;
  stateStatus.textContent = 'Resetting to all-zero T0…';
  invalidateSimulationViews();
  if (simulationReady && simulationWorkerClient.reset()) {
    simulationReady = false;
    simulationRunState = 'starting';
    renderSimulation();
    return;
  }
  startSimulationWorker(simulationInputs.plan, simulationInputs.resolvedCircuit);
}

function renderSimulationError(message: string): void {
  simulationWorkerClient.hardStop();
  simulationReady = false;
  simulationRunState = 'error';
  invalidateSimulationViews();
  stateStatus.textContent = message;
  renderSimulation();
}

function handleSimulationWorkerFailure(generation: number, message: string): void {
  if (generation !== simulationWorkerClient.generation) return;
  renderSimulationError(message);
}

function handleSimulationWorkerResponse(response: SimulationWorkerResponse): void {
  switch (response.kind) {
    case 'ready':
    case 'reset':
      simulationReady = true;
      simulationRunState = 'ready';
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      selectedSimulationTick = response.oldestTick;
      simulationRunId = undefined;
      stateStatus.textContent = response.kind === 'reset' ? 'Reset to all-zero T0.' : '';
      requestNetworkOptionsPage(0);
      renderSimulation();
      return;
    case 'run-started':
      simulationRunId = response.runId;
      simulationRunState = 'running';
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      refreshSimulationSummary();
      return;
    case 'run-progress':
      if (response.runId !== simulationRunId) return;
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      selectedSimulationTick = response.currentTick;
      renderSimulation();
      return;
    case 'run-complete':
    case 'paused': {
      if (simulationRunId !== undefined && response.runId !== simulationRunId) return;
      simulationRunId = undefined;
      simulationRunState = 'ready';
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      if (pendingAfterSimulationPause !== undefined) {
        const pending = pendingAfterSimulationPause;
        pendingAfterSimulationPause = undefined;
        runSimulationStateCallback(pending, reportStateEdit);
      } else {
        selectedSimulationTick = response.currentTick;
        renderSimulation();
      }
      return;
    }
    case 'selected':
      if (pendingTickSelectionRequestId !== response.requestId) return;
      pendingTickSelectionRequestId = undefined;
      pendingSelectedSimulationTick = undefined;
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      if (!response.accepted) {
        pendingAfterTickSelection = undefined;
        if (selectedSimulationTick < oldestSimulationTick)
          selectedSimulationTick = currentSimulationTick;
        stateStatus.textContent = response.reason ?? `Tick T${response.tick} is unavailable.`;
        renderSimulation();
        return;
      }
      selectedSimulationTick = response.tick;
      stateStatus.textContent = '';
      {
        const pending = pendingAfterTickSelection;
        pendingAfterTickSelection = undefined;
        if (pending !== undefined) runSimulationStateCallback(pending, reportStateEdit);
      }
      renderSimulation();
      return;
    case 'edited':
      if (response.requestId !== latestSimulationEditRequestId) return;
      latestSimulationEditRequestId = undefined;
      currentSimulationTick = response.currentTick;
      oldestSimulationTick = response.oldestTick;
      selectedSimulationTick = response.tick;
      stateStatus.textContent = '';
      invalidateSimulationProjectionCache();
      renderSimulation();
      return;
    case 'view':
      if (response.view.kind === 'networks') {
        simulationNetworkPage = response.view.page;
        networkOptionsOffset = response.view.page.offset;
        updateTimelineTargets(response.view.page);
      } else if (response.view.kind === 'overview') {
        if (response.requestId !== historyRequestId) return;
        overviewView = response.view.view;
        overviewNetworkOffset = overviewView.networkOffset;
        renderTimeline();
      } else if (response.view.kind === 'detail') {
        if (response.requestId !== historyRequestId) return;
        detailView = response.view.view;
        detailSignalOffset = detailView.signalOffset;
        renderTimeline();
      } else if (response.view.kind === 'values') {
        if (requestedLiveValuesKey !== liveValuesKey()) return;
        currentLiveValuesPage = response.view.view;
        if (currentLiveValuesPage.state === 'observed') {
          const { networkOffset, signalOffset } = currentLiveValuesPage;
          liveValuesPaging.offsets = { networkOffset, signalOffset };
          requestedLiveValuesKey = liveValuesKey();
        }
        renderLiveValuesSnapshot();
      } else {
        const request = pendingSchematicValuesRequest;
        if (request !== undefined)
          selectedNetworkValuesResult = { ...request, view: response.view.view };
        renderSelectedNetworkValues();
      }
      return;
    case 'error':
      if (response.currentTick !== undefined) currentSimulationTick = response.currentTick;
      if (response.oldestTick !== undefined) oldestSimulationTick = response.oldestTick;
      if (
        response.currentTick !== undefined &&
        response.oldestTick !== undefined &&
        (response.operation === 'select-tick' ||
          response.operation === 'set-signal' ||
          response.operation === 'clear-network' ||
          (response.operation === 'run' &&
            response.runId === undefined &&
            response.tick !== undefined &&
            (response.tick < oldestSimulationTick || response.tick > currentSimulationTick)))
      ) {
        simulationReady = true;
        simulationRunState = 'ready';
        if (response.operation === 'run') {
          simulationRunId = undefined;
          selectedSimulationTick = currentSimulationTick;
        }
        if (response.operation === 'select-tick') {
          pendingTickSelectionRequestId = undefined;
          pendingSelectedSimulationTick = undefined;
          pendingAfterTickSelection = undefined;
        }
        if (selectedSimulationTick < oldestSimulationTick)
          selectedSimulationTick = currentSimulationTick;
        if (
          (response.operation === 'set-signal' || response.operation === 'clear-network') &&
          latestSimulationEditRequestId === response.requestId
        )
          latestSimulationEditRequestId = undefined;
        if (
          response.operation === 'run' &&
          response.tick !== undefined &&
          response.tick < oldestSimulationTick
        )
          stateStatus.textContent = evictedTickMessage(
            response.tick,
            oldestSimulationTick,
            currentSimulationTick,
          );
        else stateStatus.textContent = response.message;
        renderSimulation();
        return;
      }
      renderSimulationError(response.message);
      return;
  }
}

function requestSelectedSimulationTick(tick: number): void {
  if (!simulationReady) {
    pendingAfterTickSelection = undefined;
    return;
  }
  const requestId = simulationWorkerClient.selectTick(tick);
  if (requestId === undefined) {
    pendingAfterTickSelection = undefined;
    return;
  }
  pendingTickSelectionRequestId = requestId;
  pendingSelectedSimulationTick = tick;
  stateStatus.textContent = `Selecting T${tick}…`;
}

function editSelectedSignal(value: number): void {
  if (!simulationReady) return;
  const selection = {
    networkId: stateNetwork.value,
    signalType: stateSignalType.value,
    signalName: stateSignalName.value,
    signalQuality: stateSignalQuality.value,
  };
  void simulationTransport.editAtSelectedTick((tick) =>
    simulationStateEdits.setSignal({ tick, ...selection }, value),
  );
}

function reportStateEdit(error: unknown): void {
  stateStatus.textContent = error instanceof Error ? error.message : String(error);
}

function openStateEditor(
  tick: number,
  network: SimulationNetworkDescriptor,
  entry?: { readonly signal: SignalId; readonly value: number },
): void {
  selectSimulationTick(tick, () => {
    stateEditorDetails.open = true;
    stateNetworkTargets.selectTarget({
      id: network.id,
      label: displayNetworkName(network.displayName ?? network.name),
    });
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
  });
}

function makeTimelineRowSelectable(element: HTMLTableRowElement, tick: number): void {
  const select = (): void => selectSimulationTick(tick);
  element.dataset.selected = String(tick === selectedSimulationTick);
  element.title = `Select T${tick}`;
  element.tabIndex = 0;
  element.setAttribute('aria-label', `Inspect tick T${tick}`);
  element.addEventListener('click', select);
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    select();
  });
}

function replaceHistoryContent(content: HTMLElement): void {
  if (waveform.firstElementChild instanceof HTMLTableElement && waveform.clientHeight > 0) {
    historyScroll = { top: waveform.scrollTop, left: waveform.scrollLeft };
  }
  waveform.replaceChildren(content);
  if (!(content instanceof HTMLTableElement) || waveform.clientHeight === 0) return;
  waveform.scrollTop = historyScroll.top;
  waveform.scrollLeft = historyScroll.left;
  if (historyRevealTick !== selectedSimulationTick) return;
  const row = content.querySelector<HTMLTableRowElement>('tbody tr[data-selected="true"]');
  if (row === null) return;
  historyRevealTick = undefined;
  const viewportTop = waveform.getBoundingClientRect().top + waveform.clientTop;
  revealHistoryRow(waveform, row.getBoundingClientRect(), {
    top: viewportTop + (content.tHead?.offsetHeight ?? 0),
    bottom: viewportTop + waveform.clientHeight,
  });
}

function renderTimeline(): void {
  requestTimelineViewIfChanged();
  if (liveHistoryView.hidden) return;
  const demo = currentDemo;
  overviewNetworkPaging.hidden = true;
  detailSignalPaging.hidden = true;
  if (demo === undefined) {
    waveform.replaceChildren();
    return;
  }
  const selected = waveformNetwork.value;
  if (selected === '') {
    waveformViewLabel.textContent = 'Networks overview';
    overviewNetworkPaging.hidden = true;
    const model = overviewView;
    if (model === undefined) {
      const loading = document.createElement('p');
      loading.className = 'proof-empty';
      loading.textContent = simulationReady
        ? 'Loading the bounded Network timeline…'
        : simulationRunState === 'terminated'
          ? 'Worker stopped. Reset to start a new session.'
          : simulationRunState === 'error'
            ? 'Worker failed. Reset to retry the simulation.'
            : 'Starting simulation Worker…';
      replaceHistoryContent(loading);
      return;
    }
    if (model.state === 'unavailable') {
      const empty = document.createElement('p');
      empty.className = 'proof-empty';
      empty.textContent = 'No captured Network sample is available.';
      replaceHistoryContent(empty);
      return;
    }
    const overviewStart = model.networkTotal === 0 ? 0 : model.networkOffset + 1;
    const overviewEnd = model.networkOffset + model.networks.length;
    overviewNetworkPageStatus.textContent =
      model.networkTotal === 0
        ? '0 of 0 Networks'
        : `${overviewStart}–${overviewEnd} of ${model.networkTotal} Networks`;
    overviewNetworkPaging.hidden = model.networkTotal <= model.networks.length;
    overviewNetworkPrevious.disabled = model.networkOffset <= 0;
    overviewNetworkNext.disabled = overviewEnd >= model.networkTotal;
    const table = timelineTable(['Tick', ...model.networks.map(liveNetworkColumn)]);
    table.classList.add('timeline-overview');
    const body = table.tBodies[0]!;
    for (const row of model.ticks) {
      const element = document.createElement('tr');
      makeTimelineRowSelectable(element, row.tick);
      const tick = document.createElement('th');
      tick.scope = 'row';
      tick.textContent = `T${row.tick}`;
      element.append(tick);
      row.cells.forEach((cell, networkIndex) => {
        const value = document.createElement('td');
        const network = model.networks[networkIndex]!;
        const sourceEntry = cell.preview[0];
        value.title = 'Double-click to edit this Network snapshot';
        value.addEventListener('dblclick', (event) => {
          event.stopPropagation();
          openStateEditor(
            row.tick,
            network,
            cell.totalSignals === 1 && sourceEntry !== undefined ? sourceEntry : undefined,
          );
        });
        if (cell.state === 'unavailable') {
          value.className = 'timeline-empty';
          value.textContent = '—';
          value.title = `Network ${displayNetworkName(network.displayName ?? network.name)} is unavailable at T${row.tick}.`;
        } else if (cell.preview.length === 0) {
          value.className = 'timeline-empty';
          value.textContent = '0';
        } else {
          for (const entry of cell.preview) {
            const item = document.createElement('span');
            item.textContent = `${signalLabel(entry.signal)}: ${entry.value}`;
            value.append(item);
          }
          if (cell.totalSignals > cell.preview.length) {
            const more = document.createElement('em');
            more.textContent = `… +${cell.totalSignals - cell.preview.length}`;
            value.append(more);
          }
        }
        element.append(value);
      });
      body.append(element);
    }
    replaceHistoryContent(table);
    return;
  }

  detailSignalPaging.hidden = false;
  const detail = detailView;
  if (detail === undefined) {
    const loading = document.createElement('p');
    loading.className = 'proof-empty';
    loading.textContent = simulationReady
      ? 'Loading the bounded Signal history…'
      : simulationRunState === 'terminated'
        ? 'Worker stopped. Reset to start a new session.'
        : simulationRunState === 'error'
          ? 'Worker failed. Reset to retry the simulation.'
          : 'Starting simulation Worker…';
    replaceHistoryContent(loading);
    return;
  }
  const signalStart = detail.signalTotal === 0 ? 0 : detail.signalOffset + 1;
  const signalEnd = detail.signalOffset + detail.signals.length;
  detailSignalPageStatus.textContent =
    detail.signalTotal === 0
      ? '0 of 0 Signals'
      : `${signalStart}–${signalEnd} of ${detail.signalTotal} Signals`;
  detailSignalPrevious.disabled = detail.signalOffset <= 0;
  detailSignalNext.disabled = signalEnd >= detail.signalTotal;
  if (detail.state === 'unavailable' || detail.network === undefined) {
    waveformViewLabel.textContent = displayNetworkName(selected);
    const empty = document.createElement('p');
    empty.className = 'proof-empty';
    empty.textContent =
      detail.unavailableReason === 'tick'
        ? `No captured sample exists at T${selectedSimulationTick}.`
        : 'This Network is unavailable in the selected tick window.';
    replaceHistoryContent(empty);
    return;
  }
  waveformViewLabel.textContent = displayNetworkName(
    detail.network.displayName ?? detail.network.name,
  );
  const table = timelineTable(['Tick', ...detail.signals.map(signalLabel)]);
  table.classList.add('timeline-detail');
  const body = table.tBodies[0]!;
  for (const row of detail.ticks) {
    const element = document.createElement('tr');
    makeTimelineRowSelectable(element, row.tick);
    const tick = document.createElement('th');
    tick.scope = 'row';
    tick.textContent = `T${row.tick}`;
    element.append(tick);
    detail.signals.forEach((signalId, signalIndex) => {
      const value = row.values[signalIndex] ?? 0;
      const cell = document.createElement('td');
      cell.textContent = row.state === 'unavailable' ? '—' : String(value);
      if (row.state === 'unavailable') cell.className = 'timeline-empty';
      else if (value === 0) cell.className = 'timeline-zero';
      cell.title = `Double-click to edit ${signalLabel(signalId)}`;
      cell.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        if (row.state === 'observed')
          openStateEditor(row.tick, detail.network!, { signal: signalId, value });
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
    body.append(row);
  }
  replaceHistoryContent(table);
}

function selectLiveInspectorView(view: 'values' | 'history'): void {
  const showValues = view === 'values';
  mobileLiveViewTitle.textContent = showValues ? 'Signal values' : 'Signal history';
  liveValuesView.hidden = !showValues;
  liveHistoryView.hidden = showValues;
  liveValuesTab.setAttribute('aria-selected', String(showValues));
  liveHistoryTab.setAttribute('aria-selected', String(!showValues));
  liveValuesTab.tabIndex = showValues ? 0 : -1;
  liveHistoryTab.tabIndex = showValues ? -1 : 0;
  if (showValues) {
    renderSelectedNetworkValues();
  } else {
    renderTimeline();
  }
}

liveValuesTab.addEventListener('click', () => selectLiveInspectorView('values'));
schematicValuesDetails.addEventListener('toggle', renderSelectedNetworkValues);
liveHistoryTab.addEventListener('click', () => selectLiveInspectorView('history'));
for (const tab of [liveValuesTab, liveHistoryTab])
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab === liveValuesTab ? liveHistoryTab : liveValuesTab;
    selectLiveInspectorView(next === liveValuesTab ? 'values' : 'history');
    next.focus();
  });

function onLiveNetworkChanged(): void {
  overviewNetworkOffset = 0;
  detailSignalOffset = 0;
  liveValuesPaging.selectScope(simulationWorkerClient.generation, waveformNetwork.value);
  requestedTimelineViewKey = '';
  requestedLiveValuesKey = '';
  renderSimulation();
}
waveformNetwork.addEventListener('change', onLiveNetworkChanged);
timelineWindow.addEventListener('input', () => {
  overviewNetworkOffset = 0;
  detailSignalOffset = 0;
  requestedTimelineViewKey = '';
  renderSimulation();
});
networkOptionsPrevious.addEventListener('click', () => {
  requestNetworkOptionsPage(Math.max(0, networkOptionsOffset - 50));
});
networkOptionsNext.addEventListener('click', () => {
  requestNetworkOptionsPage(networkOptionsOffset + (simulationNetworkPage?.networks.length ?? 50));
});
overviewNetworkPrevious.addEventListener('click', () => {
  overviewNetworkOffset = Math.max(0, overviewNetworkOffset - (overviewView?.networks.length ?? 1));
  requestedTimelineViewKey = '';
  renderTimeline();
});
overviewNetworkNext.addEventListener('click', () => {
  overviewNetworkOffset += Math.max(1, overviewView?.networks.length ?? 1);
  requestedTimelineViewKey = '';
  renderTimeline();
});
detailSignalPrevious.addEventListener('click', () => {
  detailSignalOffset = Math.max(0, detailSignalOffset - (detailView?.signals.length ?? 1));
  requestedTimelineViewKey = '';
  renderTimeline();
});
detailSignalNext.addEventListener('click', () => {
  detailSignalOffset += Math.max(1, detailView?.signals.length ?? 1);
  requestedTimelineViewKey = '';
  renderTimeline();
});
liveValuesPrevious.addEventListener('click', () => {
  if (currentLiveValuesPage === undefined) return;
  liveValuesPaging.offsets = {
    ...liveValuesPaging.offsets,
    networkOffset: Math.max(0, currentLiveValuesPage.networkOffset - SIMULATION_VIEW_MAX_NETWORKS),
  };
  renderLiveValuesSnapshot();
});
liveValuesNext.addEventListener('click', () => {
  if (currentLiveValuesPage === undefined) return;
  liveValuesPaging.offsets = {
    ...liveValuesPaging.offsets,
    networkOffset: currentLiveValuesPage.networkOffset + SIMULATION_VIEW_MAX_NETWORKS,
  };
  renderLiveValuesSnapshot();
});
liveValuesSignalPrevious.addEventListener('click', () => {
  if (currentLiveValuesPage === undefined) return;
  liveValuesPaging.offsets = {
    ...liveValuesPaging.offsets,
    signalOffset: Math.max(0, currentLiveValuesPage.signalOffset - SIMULATION_VIEW_MAX_SIGNALS),
  };
  renderLiveValuesSnapshot();
});
liveValuesSignalNext.addEventListener('click', () => {
  if (currentLiveValuesPage === undefined) return;
  liveValuesPaging.offsets = {
    ...liveValuesPaging.offsets,
    signalOffset: currentLiveValuesPage.signalOffset + SIMULATION_VIEW_MAX_SIGNALS,
  };
  renderLiveValuesSnapshot();
});
simulationReset.addEventListener('click', () => void simulationTransport.reset());
simulationStop.addEventListener('click', stopSimulationWorker);
simulationPlay.addEventListener('click', () => {
  if (simulationRunState === 'running' || simulationRunState === 'pausing') {
    pauseSimulation();
    return;
  }
  void simulationTransport.run('continuous');
});
simulationStep.addEventListener('click', () => {
  void simulationTransport.run(1);
});
simulationSelectTick.addEventListener('click', () => {
  const tick = Number(simulationTick.value);
  const tickError = simulationTickRequestError(tick, oldestSimulationTick, currentSimulationTick);
  if (tickError !== undefined) {
    stateStatus.textContent = tickError;
    if (selectedSimulationTick < oldestSimulationTick) {
      selectedSimulationTick = currentSimulationTick;
      renderSimulation();
    }
    return;
  }
  selectHistoryTick(tick);
});
simulationRun.addEventListener('click', () => {
  void simulationTransport.run(boundedInputValue(simulationStepCount, 10, 10_000));
});
simulationLatest.addEventListener('click', () => simulationTransport.latest());
simulationStepCount.addEventListener('input', () => {
  simulationRun.setAttribute(
    'aria-label',
    `Run ${boundedInputValue(simulationStepCount, 10, 10_000)} ticks`,
  );
});
simulationConfirmationAccept.addEventListener('click', () => completeSimulationConfirmation(true));
simulationConfirmationCancel.addEventListener('click', () => completeSimulationConfirmation(false));
simulationConfirmationDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  completeSimulationConfirmation(false);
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
  if (!simulationReady) return;
  const networkId = stateNetwork.value;
  void simulationTransport.editAtSelectedTick((tick) =>
    simulationStateEdits.clearNetwork({ tick, networkId }),
  );
});

function renderBlueprintPanel(view: BlueprintPanelView): void {
  blueprintStatus.textContent = view.status;
  blueprintStatus.dataset.state = view.state;
  const advisories = view.advisories ?? [];
  blueprintAdvisories.textContent = advisories.join('\n');
  blueprintAdvisories.hidden = advisories.length === 0;
  blueprintResult.textContent = view.text;
  currentBlueprintJson = view.copyPayload;
  resetCopyButton();
  if (view.copyPayload === undefined) {
    currentBlueprintExchangePayload = undefined;
    currentBlueprintExchange = undefined;
    blueprintExchangeEncodingRevision += 1;
    for (const button of copyBlueprintButtons) button.disabled = true;
    return;
  }
  if (currentBlueprintExchangePayload === view.copyPayload) {
    for (const button of copyBlueprintButtons)
      button.disabled = currentBlueprintExchange === undefined;
    return;
  }
  currentBlueprintExchangePayload = view.copyPayload;
  currentBlueprintExchange = undefined;
  const encodingRevision = ++blueprintExchangeEncodingRevision;
  for (const button of copyBlueprintButtons) button.disabled = true;
  void encodeBlueprintPanelExchangeString(view.copyPayload)
    .then((exchange) => {
      if (
        encodingRevision !== blueprintExchangeEncodingRevision ||
        currentBlueprintJson !== view.copyPayload ||
        currentBlueprintExchangePayload !== view.copyPayload
      ) {
        return;
      }
      currentBlueprintExchange = exchange;
      for (const button of copyBlueprintButtons) button.disabled = false;
    })
    .catch((error: unknown) => {
      if (
        encodingRevision !== blueprintExchangeEncodingRevision ||
        currentBlueprintJson !== view.copyPayload ||
        currentBlueprintExchangePayload !== view.copyPayload
      ) {
        return;
      }
      currentBlueprintExchangePayload = undefined;
      currentBlueprintExchange = undefined;
      blueprintStatus.textContent = `Factorio exchange string unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`;
      blueprintStatus.dataset.state = 'invalid';
    });
}

function clearCurrentBlueprintExports(): void {
  currentParsedBlueprintExport = undefined;
  currentParsedBlueprintExportRevision = undefined;
  currentConcreteBlueprintExport = undefined;
  activeBlueprintExportRequest = undefined;
}

function requestSourceCommentBlueprintExport(parameters: boolean): void {
  if (currentParsedBlueprintExportRevision !== currentRevision) {
    renderBlueprintPanel(
      selectBlueprintPanel({
        parameters,
        includeSourceComments: true,
        pending: true,
      }),
    );
    return;
  }
  const revision = ++blueprintExportRequestCounter;
  activeBlueprintExportRequest = {
    revision,
    sourceRevision: currentRevision,
    profileRevision: profileSelectionRevision,
    parameters,
  };
  renderBlueprintPanel(
    selectBlueprintPanel({
      parameters,
      includeSourceComments: true,
      pending: true,
    }),
  );
  const request = {
    kind: 'export-blueprint' as const,
    revision,
    sourceRevision: currentRevision,
    blueprintExport: {
      ...(parameters ? { parameters: true } : {}),
      includeSourceComments: true,
      includeCircuitWireReachAdvisories: true,
    },
  };
  if (!compilerWorkerScheduler.enqueueBlueprintExport(request)) {
    activeBlueprintExportRequest = undefined;
    renderBlueprintPanel(
      selectBlueprintPanel({
        parameters,
        includeSourceComments: true,
        exported: blueprintExportFailure(
          new Error('The current source compilation is not ready for blueprint export.'),
        ),
      }),
    );
    return;
  }
  pumpCompilerWorker();
}

function refreshBlueprintExportPanel(): void {
  activeBlueprintExportRequest = undefined;
  if (concretePreviewPending || currentParsedBlueprintExportRevision !== currentRevision) {
    renderBlueprintPanel(
      selectBlueprintPanel({
        parameters: includeNumericParameters.checked,
        includeSourceComments: includeSourceComments.checked,
        pending: true,
      }),
    );
    return;
  }

  if (includeSourceComments.checked) {
    const concrete = currentConcreteBlueprintExport;
    if (!includeNumericParameters.checked && concrete?.bound === true) {
      const exported = exportConcreteBlueprintWithSourceComments(
        concrete.document,
        concrete.presentation,
        concrete.producers,
        concrete.source,
        concrete.fileId,
      );
      renderBlueprintPanel(
        selectBlueprintPanel(
          {
            parameters: false,
            includeSourceComments: true,
            exported,
            ...(concrete.blueprintAdvisories === undefined
              ? {}
              : { blueprintAdvisories: concrete.blueprintAdvisories }),
          },
          formatProjectDiagnostic,
        ),
      );
      return;
    }
    requestSourceCommentBlueprintExport(includeNumericParameters.checked);
    return;
  }

  activeBlueprintExportRequest = undefined;
  if (includeNumericParameters.checked) {
    renderBlueprintPanel(
      selectBlueprintPanel(
        {
          parameters: true,
          exported: currentParsedBlueprintExport,
        },
        formatProjectDiagnostic,
      ),
    );
    return;
  }

  renderBlueprintPanel(
    selectBlueprintPanel({
      parameters: false,
      ...(currentConcreteBlueprintExport === undefined
        ? {}
        : {
            concrete: currentConcreteBlueprintExport.document,
            ...(currentConcreteBlueprintExport.blueprintAdvisories === undefined
              ? {}
              : { blueprintAdvisories: currentConcreteBlueprintExport.blueprintAdvisories }),
          }),
    }),
  );
}

function renderProofPending(clearBlueprintExports = true): void {
  concretePreviewPending = true;
  if (clearBlueprintExports) clearCurrentBlueprintExports();
  else {
    currentConcreteBlueprintExport = undefined;
    activeBlueprintExportRequest = undefined;
  }
  clearCircuitSchematic('Compilation is pending; the previous workspace schematic was cleared.');
  setSimulationEnabled(false);
  refreshSimulationSummary();
  currentPlan = undefined;
  currentResolvedCircuit = undefined;
  testRevision += 1;
  terminateTestWorker();
  proof.dataset.state = 'pending';
  proof.setAttribute('aria-busy', 'true');
  renderBlueprintPanel(
    selectBlueprintPanel({
      parameters: includeNumericParameters.checked,
      includeSourceComments: includeSourceComments.checked,
      pending: true,
    }),
  );
}

function renderProofError(
  message: string,
  compiledPlan?: DirectElaborationPlan,
  compiledResolvedCircuit?: ResolvedCircuit,
): void {
  concretePreviewPending = false;
  clearCurrentBlueprintExports();
  clearCircuitSchematic('No current concrete workspace artifact is available.');
  currentPlan = compiledPlan;
  currentResolvedCircuit = compiledResolvedCircuit;
  currentDemo = undefined;
  selectedSimulationTick = 0;
  setSimulationEnabled(false);
  simulationStatus.textContent = '';
  stateStatus.textContent = '';
  proof.dataset.state = 'invalid';
  proof.setAttribute('aria-busy', 'false');
  proofTitle.textContent =
    compiledPlan === undefined
      ? 'Current source is not simulatable yet'
      : 'Circuit compiled; preview failed';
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
  renderBlueprintPanel(
    selectBlueprintPanel({
      parameters: includeNumericParameters.checked,
      includeSourceComments: includeSourceComments.checked,
      error: message,
    }),
  );
}

function renderSymbolicProofWaiting(): void {
  concretePreviewPending = false;
  clearCircuitSchematic('A concrete parameter binding is required for a workspace schematic.');
  currentPlan = undefined;
  currentResolvedCircuit = undefined;
  currentDemo = undefined;
  selectedSimulationTick = 0;
  setSimulationEnabled(false);
  simulationStatus.textContent = '';
  stateStatus.textContent = 'Tests bind each case independently.';
  proof.dataset.state = 'valid';
  proof.setAttribute('aria-busy', 'false');
  proofTitle.textContent = 'Concrete preview is waiting for parameter values';
  const empty = document.createElement('p');
  empty.className = 'proof-empty';
  empty.textContent = 'Add { parameters: [...] } to test cases that need explicit values.';
  waveform.replaceChildren(empty);
  waveformNetwork.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: 'All Networks' }),
  );
  waveformViewLabel.textContent = 'Networks overview';
}

function renderSourceProof(
  plan: DirectElaborationPlan,
  resolvedCircuit?: ResolvedCircuit,
  bound = false,
  blueprintAdvisories?: readonly BlueprintExportAdvisory[],
  projectedBlueprint?: BlueprintJsonProjection,
): FactorioBlueprintJson {
  const artifact =
    resolvedCircuit === undefined
      ? createSourceCircuitArtifact(plan, undefined, projectedBlueprint)
      : createSourceCircuitArtifact(plan, resolvedCircuit, projectedBlueprint);
  concretePreviewPending = false;
  const sourceFile = {
    path: workbenchProject.snapshot.circuitEntry,
    text: projectFileText(workbenchProject.snapshot.circuitEntry),
  };
  const sourceText = sourceFile.text;
  sourceCommentPreviews = new Map(
    workbenchProject.snapshot.files.flatMap((file) => [
      ...sourceCommentPreviewByOwner(
        file.text,
        sourceFileId(file.path),
        artifact.execution.circuit.ir.producers,
        file.path,
      ),
    ]),
  );
  schematicBuildIdentity += 1;
  acceptedSourceArtifact = artifact;
  circuitSchematic.setArtifact(artifact, {
    sourceRevision: currentRevision,
    sourceText,
    profileSelectionRevision,
    buildIdentity: schematicBuildIdentity,
  });
  clearSourceOriginQuery();
  const demo = sourceCircuitSummary(artifact);
  currentDemo = demo;
  startSimulationWorker(artifact.plan, artifact.resolvedCircuit);
  proof.dataset.state = 'valid';
  proof.setAttribute('aria-busy', 'false');
  stateStatus.textContent = '';
  refreshSimulationSummary();
  const blueprint = blueprintJsonForArtifact(artifact);
  currentConcreteBlueprintExport = {
    document: blueprint,
    presentation: artifact.blueprintProjection.presentation,
    producers: artifact.execution.circuit.ir.producers,
    source: sourceFile,
    fileId: sourceFileId(sourceFile.path),
    bound,
    ...(blueprintAdvisories === undefined ? {} : { blueprintAdvisories }),
  };
  return blueprint;
}

function copyCurrentBlueprint(): void {
  if (currentBlueprintJson === undefined || currentBlueprintExchange === undefined) return;
  const capturedOperation = operationCounter;
  const captured = {
    revision: currentRevision,
    parameters: includeNumericParameters.checked,
    includeSourceComments: includeSourceComments.checked,
    json: currentBlueprintJson,
    exchange: currentBlueprintExchange,
  };
  const isCurrentCopy = () =>
    capturedOperation === operationCounter &&
    blueprintCopyIsCurrent(captured, {
      revision: currentRevision,
      parameters: includeNumericParameters.checked,
      includeSourceComments: includeSourceComments.checked,
      json: currentBlueprintJson,
      exchange: currentBlueprintExchange,
    });
  resetCopyButton();
  void copyText(captured.exchange)
    .then(() => {
      if (!isCurrentCopy()) return;
      for (const button of copyBlueprintButtons) {
        button.textContent = 'Copied';
        button.dataset.state = 'copied';
      }
    })
    .catch(() => {
      if (!isCurrentCopy()) return;
      for (const button of copyBlueprintButtons) {
        button.textContent = 'Copy failed';
        button.dataset.state = 'failed';
      }
    })
    .finally(() => {
      if (!isCurrentCopy()) return;
      copyResetTimer = setTimeout(() => {
        if (isCurrentCopy()) resetCopyButton();
      }, 1800);
    });
}

for (const button of copyBlueprintButtons) button.addEventListener('click', copyCurrentBlueprint);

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
  const testPath = runSnapshot.project.testEntry ?? DEFAULT_TEST_PATH;
  const fileId = sourceFileId(testPath);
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
    if (testResult.sourceLocation !== undefined) {
      const { sourceLocation } = testResult;
      const mappedFile = runSnapshot.project.files.find(({ path }) => path === sourceLocation.path);
      const selection =
        mappedFile === undefined
          ? undefined
          : sourceNavigationRange(
              mappedFile.text,
              sourceFileId(mappedFile.path),
              sourceLocation.span,
            );
      if (mappedFile !== undefined && selection !== undefined) {
        const position = offsetToPosition(mappedFile.text, selection.start);
        const target = `${mappedFile.path}:${position.line + 1}:${position.column + 1}`;
        const location = document.createElement('button');
        location.type = 'button';
        location.textContent =
          sourceLocation.kind === 'registration' ? `registered at ${target}` : target;
        location.title =
          sourceLocation.kind === 'registration'
            ? `Test registration in ${mappedFile.path}`
            : `Failure location in ${mappedFile.path}`;
        location.addEventListener('click', () => {
          if (!testRunSnapshotIsCurrent(runSnapshot)) return;
          revealWorkbenchSourceSpan(sourceLocation.span);
        });
        heading.append(location);
        if (sourceLocation.kind === 'exact') {
          diagnostics.push({
            code: 'WT1001',
            severity: 'error',
            message: testResult.message ?? 'Test failed.',
            span: sourceLocation.span,
          });
        }
      }
    } else if (testResult.line !== undefined) {
      const location = document.createElement('button');
      location.type = 'button';
      location.textContent = `line ${testResult.line}${testResult.column === undefined ? '' : `:${testResult.column}`}`;
      location.title = `Failure location in ${testPath}`;
      const selection = testFailureRange(source, testResult.line, testResult.column);
      location.disabled = selection === undefined;
      location.addEventListener('click', () => {
        if (selection === undefined || !testRunSnapshotIsCurrent(runSnapshot)) return;
        openWorkbenchProjectFile(testPath);
        projectEditorForPath(testPath)?.revealRange(selection.start, selection.end);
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
  currentTestFailureDiagnostics = diagnostics;
  applyCurrentProjectDiagnostics();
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
  if (workbenchProject.snapshot.testEntry === undefined) {
    renderTestsBlocked('Assign a project file as the test entry to run tests.');
    return;
  }
  const capture = compilerWorkerScheduler.bindingCapture;
  const hasCurrentCapture =
    parameterSourceRevision === currentRevision &&
    capture !== undefined &&
    capture.sourceRevision === currentRevision &&
    capture.workerId === parserWorkerId;
  const needsPerCaseBinding =
    currentPlan === undefined ||
    currentSourceParameterCount > 0 ||
    currentResolvedCircuit === undefined;
  if (needsPerCaseBinding && !hasCurrentCapture) {
    clearTestExplorer('Waiting for the current source parameter capture…');
    setTestsWaiting('Waiting for the current source parameter capture…');
    return;
  }
  testRevision += 1;
  const revision = testRevision;
  clearTestExplorer('Test cases appear after this run finishes.');
  currentTestRunSnapshot = currentTestSnapshot(revision);
  terminateTestWorker();
  const worker = new Worker(new URL('./test.worker.ts', import.meta.url), { type: 'module' });
  testWorker = worker;
  const request: TestWorkerProjectSourceRequest = {
    kind: 'test-project-source',
    revision,
    sourceRevision: currentRevision,
    project: currentTestRunSnapshot.project,
    ...(needsPerCaseBinding
      ? {}
      : { plan: currentPlan!, resolvedCircuit: currentResolvedCircuit! }),
  };
  if (needsPerCaseBinding) {
    const profileIdentity = activePrototypeProfile?.identity ?? workerPrototypeIdentity;
    const bindingSnapshot: TestBindingRunSnapshot = {
      revision,
      sourceRevision: currentRevision,
      workerId: capture!.workerId,
      profileSelectionRevision,
      ...(profileIdentity === undefined ? {} : { profileIdentity }),
      token: capture!.token,
    };
    testBindingController.begin(bindingSnapshot);
  }
  setTestsWaiting('Running project tests…');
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
  circuitSchematic.setPlacementDragTarget(undefined);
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
  const diagnosticPolicy = workbenchDiagnosticPolicy();
  const request: CompilerWorkerProjectRequest = {
    kind: 'project',
    revision: currentRevision,
    project: workbenchProject.snapshot,
    parameterBinding: true,
    ...(diagnosticPolicy === undefined ? {} : { diagnosticPolicy }),
    ...(prototypeProfile === undefined ? {} : { prototypeProfile }),
  };
  status.textContent = 'Parsing…';
  status.dataset.state = 'pending';
  renderProofPending();
  startCompilerWorker(request);
}

function scheduleRender(saveDraft = true): void {
  circuitSchematic.setPlacementDragTarget(undefined);
  placementEditController?.invalidateProposal(
    'Preview cleared because the source or profile changed.',
  );
  appliedParameterOverrides = [];
  pendingParameterOverrides = undefined;
  if (saveDraft) persistWorkbenchProject();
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
  currentProjectDiagnostics = [];
  sourceEditor.setDiagnostics([]);
  testEditor.setDiagnostics([]);
  secondaryEditor?.setDiagnostics([]);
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

includeSourceComments.addEventListener('change', () => {
  refreshBlueprintExportPanel();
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

function placementCandidatePrototypeProfile(): BrowserPrototypeProfile | undefined {
  const profile = activePrototypeProfile;
  if (profile === undefined) return undefined;
  const identity = profile.identity ?? workerPrototypeIdentity;
  return {
    source: profile.source,
    kind: activePrototypeProfileIsBuiltin ? 'builtin' : 'custom',
    ...(profile.factorioDumpMetadata === undefined
      ? {}
      : { factorioDumpMetadata: profile.factorioDumpMetadata }),
    ...(profile.assetManifest === undefined ? {} : { assetManifest: profile.assetManifest }),
    ...(identity === undefined ? {} : { expectedIdentity: identity }),
  };
}

function compilePlacementCandidate(
  proposal: PlacementEditProposal,
  signal: AbortSignal,
): Promise<PlacementCandidate> {
  const baseline = acceptedSourceArtifact;
  if (baseline === undefined)
    return Promise.reject(new Error('The accepted source has no current physical artifact.'));
  if (!profileReady || profileRestoreError !== undefined || pendingProfileSelection)
    return Promise.reject(new Error('Wait for the current prototype profile to finish loading.'));
  if (
    !isCircuitSchematicCurrent(proposal.context.currentIdentity, currentSchematicIdentity()) ||
    proposal.context.selectedNodeId !== selectedSchematicNode?.id
  )
    return Promise.reject(
      new Error('The source or selected object changed before candidate compilation.'),
    );

  const prototypeProfile = placementCandidatePrototypeProfile();
  const project = placementCandidateProjectSnapshot(proposal);
  if (project === undefined)
    return Promise.reject(new Error('The placement candidate has no captured linked project.'));
  const candidateCircuitText = project.files.find(
    ({ path }) => path === project.circuitEntry,
  )?.text;
  if (candidateCircuitText === undefined)
    return Promise.reject(new Error('The candidate project is missing its circuit entry file.'));
  return compilePlacementCandidateInWorker(
    {
      createWorker: () =>
        new Worker(new URL('./parser.worker.ts', import.meta.url), { type: 'module' }),
      baseline,
      proposal,
      project,
      identity: {
        ...proposal.context.currentIdentity,
        sourceText: candidateCircuitText,
        buildIdentity: proposal.context.currentIdentity.buildIdentity + 1,
      },
      revision: ++placementCandidateWorkerRevision,
      sourceParameterCount: currentSourceParameterCount,
      parameterOverrides: [...appliedParameterOverrides],
      projectRequest: {
        parameterBinding: true,
        validateTestGraph: false,
        ...(prototypeProfile === undefined ? {} : { prototypeProfile }),
      },
    },
    signal,
  );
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
    sourcePath: workbenchProject.snapshot.circuitEntry,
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
      `Replace ${workbenchProject.snapshot.circuitEntry} with this verified generated source? Other project files and imports remain unchanged.`,
    )
  ) {
    return;
  }
  const generated = blueprintImportSession.consume(currentBlueprintImportSnapshot());
  if (generated === undefined) {
    refreshBlueprintImportPanel();
    return;
  }
  const circuitPath = workbenchProject.snapshot.circuitEntry;
  const transition = replaceWorkbenchEditorApplicationFile(
    currentWorkbenchEditorApplicationState(),
    circuitPath,
    generated.source.text,
  );
  if (!transition.ok) {
    workbenchProjectStorageMessage = transition.message;
    renderProjectFiles();
    return;
  }
  workbenchProject = transition.state.project;
  workbenchEditorGroups = transition.state.groups;
  persistWorkbenchProject();
  if (transition.owner !== undefined) syncWorkbenchEditorMountDraft(circuitPath, transition.owner);
  openWorkbenchProjectFile(circuitPath);
  blueprintImportProfileWarnings = [];
  refreshBlueprintImportPanel();
  sourceEditIdentity += 1;
  placementEditController?.sourceChanged();
  scheduleRender(false);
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
  placementEditController?.invalidateProposal(
    'Placement preview cleared because parameter values are changing.',
  );
  pendingParameterOverrides = [...overrides];
  renderSchematicSelection();
  if (testRenderTimer !== undefined) clearTimeout(testRenderTimer);
  testRenderTimer = undefined;
  clearTestExplorer('Test results are stale after parameter binding changed.');
  renderProofPending(false);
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
  event: MessageEvent<
    CompilerWorkerMessageResponse | ProjectDefinitionResponse | ProjectOperatorExplanationResponse
  >,
  worker: Worker,
  workerId: number,
): void {
  if (parserWorker !== worker || !compilerWorkerScheduler.isCurrent(workerId)) return;
  if (event.data.kind === 'project-definition') {
    const pending = activeProjectDefinitionQuery;
    const editor = projectEditorForPath(event.data.filePath);
    const visibility =
      pending !== undefined && editor === pending.editor
        ? workbenchEditorVisibilityIdentity(event.data.filePath, pending.editor)
        : undefined;
    const offset =
      visibility !== undefined && pending !== undefined ? pending.editor.getSelection().head : -1;
    const current = {
      sourceRevision: currentRevision,
      filePath: event.data.filePath,
      offset,
    };
    const matches =
      pending !== undefined &&
      visibility !== undefined &&
      sameWorkbenchEditorVisibilityIdentity(pending.visibility, visibility) &&
      projectDefinitionResponseMatches(event.data, pending.identity, current);
    if (pending?.identity.requestId === event.data.requestId)
      activeProjectDefinitionQuery = undefined;
    if (!matches || event.data.target === undefined) return;
    revealWorkbenchSourceSpan(event.data.target.declaration);
    return;
  }
  if (event.data.kind === 'project-operator-explanation') {
    const pending = pendingProjectOperatorQueries.get(event.data.requestId);
    if (pending === undefined) return;
    let matches = false;
    const editor = projectEditorForPath(pending.identity.filePath);
    const visibility =
      editor === pending.editor
        ? workbenchEditorVisibilityIdentity(pending.identity.filePath, pending.editor)
        : undefined;
    for (const intent of pending.intents) {
      const active = intent === 'hover' ? activeHoverOperatorQuery : activeCaretOperatorQuery;
      if (
        active?.requestId !== pending.identity.requestId ||
        visibility === undefined ||
        !sameWorkbenchEditorVisibilityIdentity(pending.visibility, visibility)
      ) {
        continue;
      }
      const offset =
        intent === 'hover' ? pending.identity.offset : pending.editor.getSelection().head;
      const current = {
        sourceRevision: currentRevision,
        filePath: pending.identity.filePath,
        offset,
        role: pending.identity.role,
        bias: pending.identity.bias,
      };
      if (projectOperatorExplanationResponseMatches(event.data, pending.identity, current)) {
        matches = true;
        break;
      }
    }
    pendingProjectOperatorQueries.delete(event.data.requestId);
    projectOperatorQueriesByKey.delete(
      projectOperatorQueryKey(
        pending.identity.sourceRevision,
        pending.identity.filePath,
        pending.identity.role,
        pending.identity.offset,
        pending.identity.bias,
      ),
    );
    const key = projectOperatorQueryKey(
      pending.identity.sourceRevision,
      pending.identity.filePath,
      pending.identity.role,
      pending.identity.offset,
      pending.identity.bias,
    );
    if (matches) {
      completedProjectOperatorQueries.delete(key);
      completedProjectOperatorQueries.set(key, {
        identity: pending.identity,
        explanation: event.data.explanation,
      });
      if (completedProjectOperatorQueries.size > 128) {
        const oldest = completedProjectOperatorQueries.keys().next().value as string | undefined;
        if (oldest !== undefined) completedProjectOperatorQueries.delete(oldest);
      }
    }
    pending.resolve(matches ? event.data.explanation : undefined);
    return;
  }
  if (event.data.kind === 'ready') {
    if (!compilerWorkerScheduler.markReady(workerId)) return;
    if (workerBootstrapNoticeTimer !== undefined) clearTimeout(workerBootstrapNoticeTimer);
    workerBootstrapNoticeTimer = undefined;
    pumpCompilerWorker();
    return;
  }
  if (event.data.kind === 'progress') {
    const activeRequest = compilerWorkerScheduler.activeRequest;
    if (
      (activeRequest?.kind !== 'parse' &&
        activeRequest?.kind !== 'project' &&
        activeRequest?.kind !== 'import-blueprint') ||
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
  if (event.data.kind === 'blueprint-exported') {
    const requested = activeBlueprintExportRequest;
    if (requested?.revision === event.data.revision) {
      activeBlueprintExportRequest = undefined;
      if (
        requested.sourceRevision === currentRevision &&
        requested.sourceRevision === event.data.sourceRevision &&
        requested.profileRevision === profileSelectionRevision &&
        requested.parameters === includeNumericParameters.checked &&
        includeSourceComments.checked
      ) {
        const response: CompilerWorkerBlueprintExportResponse = event.data;
        renderBlueprintPanel(
          selectBlueprintPanel(
            {
              parameters: requested.parameters,
              includeSourceComments: true,
              exported: response.result,
            },
            formatProjectDiagnostic,
          ),
        );
      }
    }
    pumpCompilerWorker();
    return;
  }
  if (event.data.kind === 'bound') {
    if (event.data.sourceRevision !== currentRevision) {
      pumpCompilerWorker();
      return;
    }
    if (!event.data.result.ok) {
      pendingParameterOverrides = undefined;
      const diagnostic = event.data.result.diagnostics[0];
      const message =
        diagnostic === undefined
          ? 'Parameter binding failed.'
          : formatProjectDiagnostic(diagnostic);
      status.textContent = 'Parameter binding failed';
      status.dataset.state = 'invalid';
      renderProofError(message);
      renderTestsBlocked('Parameter binding failed, so tests were not run.');
      setCurrentProjectDiagnostics([
        ...sourcePipelineDiagnostics,
        ...event.data.result.diagnostics,
      ]);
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
      appliedParameterOverrides = pendingParameterOverrides ?? [];
      pendingParameterOverrides = undefined;
      try {
        const concrete = renderSourceProof(
          bound.plan,
          bound.resolvedCircuit,
          true,
          bound.blueprintAdvisories,
          bound.blueprintProjection,
        );
        currentPlan = bound.plan;
        currentResolvedCircuit = bound.resolvedCircuit;
        setCurrentProjectDiagnostics(sourcePipelineDiagnostics);
        refreshBlueprintExportPanel();
        scheduleTestRender();
        status.textContent = 'Parameters applied';
        status.dataset.state = 'valid';
        parameterPanel.setStatus('Applied concrete values; simulation restarted at T0.', 'valid');
      } catch (error) {
        const diagnostic = sourcePreviewDiagnostic(error);
        const message = formatProjectDiagnostic(diagnostic);
        setCurrentProjectDiagnostics([...sourcePipelineDiagnostics, diagnostic]);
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
  currentParsedBlueprintExport = parsed.blueprintExport;
  currentParsedBlueprintExportRevision = event.data.revision;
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
        : offsetToPosition(projectTextForFileId(diagnostic.span.fileId), diagnostic.span.start);
    return {
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
      line: position === undefined ? undefined : position.line + 1,
      column: position === undefined ? undefined : position.column + 1,
    };
  });

  const diagnostics = visibleWorkbenchDiagnostics(
    parsed.pipelineDiagnostics,
    showEachConcreteCopyHint,
  ).map((diagnostic) => {
    const position =
      diagnostic.span === undefined
        ? undefined
        : offsetToPosition(projectTextForFileId(diagnostic.span.fileId), diagnostic.span.start);
    return {
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message,
      line: position === undefined ? undefined : position.line + 1,
      column: position === undefined ? undefined : position.column + 1,
    };
  });
  sourcePipelineDiagnostics = parsed.pipelineDiagnostics;
  setCurrentProjectDiagnostics([...parsed.diagnostics, ...parsed.pipelineDiagnostics], true);
  const foldedOperations = parsed.semantics.filter(
    (summary) => summary.operatorDomain === 'compile-time',
  ).length;
  const sourceFunctions = parsed.semantics.filter((summary) => summary.kind === 'function').length;
  const syntaxErrors = syntaxDiagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  const compilerErrors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  const warnings = diagnostics.filter((diagnostic) => diagnostic.severity === 'warning');
  const notes = diagnostics.filter((diagnostic) => diagnostic.severity === 'note');
  const advisories = warnings.length + notes.length;
  const advisorySummary = [
    warnings.length === 0 ? '' : `${warnings.length} warning(s)`,
    notes.length === 0 ? '' : `${notes.length} note(s)`,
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
        : formatProjectDiagnostic(diagnostic),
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
        : formatProjectDiagnostic(firstError),
    );
    renderTestsBlocked('Fix the circuit source before running its tests.');
  } else if (parsed.plan === undefined) {
    if (!symbolicCaptureReady) {
      const diagnostic = binding?.ok === false ? binding.diagnostics[0] : undefined;
      const message =
        diagnostic === undefined
          ? 'The source produced no executable direct plan or current parameter capture.'
          : formatProjectDiagnostic(diagnostic);
      renderProofError(message);
      renderTestsBlocked('A current source parameter capture is required to bind test cases.');
    } else {
      renderSymbolicProofWaiting();
      scheduleTestRender();
      refreshBlueprintExportPanel();
    }
  } else {
    const previewPlan = parsed.plan;
    const previewResolvedCircuit = parsed.resolvedCircuit;
    let concrete: FactorioBlueprintJson | undefined;
    try {
      currentPlan = previewPlan;
      currentResolvedCircuit = previewResolvedCircuit;
      concrete = renderSourceProof(
        previewPlan,
        previewResolvedCircuit,
        false,
        parsed.blueprintAdvisories,
        event.data.blueprintProjection,
      );
      scheduleTestRender();
    } catch (error) {
      const diagnostic = sourcePreviewDiagnostic(error);
      status.textContent = diagnostic.code === 'WEB1001' ? 'preview error' : 'runtime diagnostic';
      status.dataset.state = 'invalid';
      setCurrentProjectDiagnostics([...parsed.pipelineDiagnostics, diagnostic]);
      renderProofError(formatProjectDiagnostic(diagnostic), previewPlan, previewResolvedCircuit);
      // Preview failures do not turn a successfully compiled circuit into invalid source.
      scheduleTestRender();
    }
    if (concrete !== undefined) refreshBlueprintExportPanel();
  }
  pumpCompilerWorker();
}

function handleWorkerBootstrapNotice(worker: Worker, workerId: number): void {
  if (parserWorker !== worker || !compilerWorkerScheduler.isBooting(workerId)) return;
  workerBootstrapNoticeTimer = undefined;
  status.textContent = 'Compiler Worker is still loading; waiting for it to become ready.';
  status.dataset.state = 'pending';
}

function handleWorkerError(event: ErrorEvent, worker: Worker, workerId: number): void {
  if (parserWorker !== worker || !compilerWorkerScheduler.isCurrent(workerId)) return;
  clearPendingProjectOperatorQueries();
  const failedRequest = compilerWorkerScheduler.activeRequest;
  const queuedRequest = compilerWorkerScheduler.queuedRequest;
  const pendingBlueprintExport = activeBlueprintExportRequest;
  const failedBlueprintExport = blueprintExportWorkerFailureIsCurrent(
    pendingBlueprintExport,
    failedRequest,
    queuedRequest,
    {
      sourceRevision: currentRevision,
      profileRevision: profileSelectionRevision,
      parameters: includeNumericParameters.checked,
      includeSourceComments: includeSourceComments.checked,
    },
  );
  const failedTestBinding =
    failedRequest?.kind === 'bind-parameters' &&
    testBindingController.ownsCompilerRevision(failedRequest.revision);
  if (failedRequest?.kind === 'bind-parameters' && !failedTestBinding) {
    pendingParameterOverrides = undefined;
    renderSchematicSelection();
  }
  if (testBindingController.snapshot !== undefined || testWorker !== undefined) {
    cancelTestsForOperation('Compiler Worker was lost while test cases were waiting for bindings.');
  }
  const wasBooting = compilerWorkerScheduler.phase === 'booting';
  if (workerBootstrapNoticeTimer !== undefined) clearTimeout(workerBootstrapNoticeTimer);
  workerBootstrapNoticeTimer = undefined;
  compilerWorkerProgress.clear();
  worker.terminate();
  parserWorker = undefined;
  parserWorkerId = undefined;
  workerPrototypeIdentity = undefined;
  compilerWorkerScheduler.fail(workerId);
  testBindingController.clearCompilerRevisions();
  const failureMessage = event.message || 'the compiler Worker crashed.';
  if (failedBlueprintExport && pendingBlueprintExport !== undefined) {
    activeBlueprintExportRequest = undefined;
    renderBlueprintPanel(
      selectBlueprintPanel(
        {
          parameters: pendingBlueprintExport.parameters,
          includeSourceComments: true,
          exported: blueprintExportFailure(
            new Error(
              `Compiler Worker was lost before the comment export completed: ${failureMessage}`,
            ),
          ),
        },
        formatProjectDiagnostic,
      ),
    );
  }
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
  } else if (
    (failedRequest?.kind === 'parse' || failedRequest?.kind === 'project') &&
    failedRequest.revision === currentRevision
  ) {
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

function startCompilerWorker(request: CompilerWorkerRequest | CompilerWorkerProjectRequest): void {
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
  worker.addEventListener(
    'message',
    (
      event: MessageEvent<
        | CompilerWorkerMessageResponse
        | ProjectDefinitionResponse
        | ProjectOperatorExplanationResponse
      >,
    ) => handleWorkerMessage(event, worker, workerId),
  );
  worker.addEventListener('error', (event) => handleWorkerError(event, worker, workerId));
  workerBootstrapNoticeTimer = setTimeout(() => {
    handleWorkerBootstrapNotice(worker, workerId);
  }, COMPILER_WORKER_BOOTSTRAP_NOTICE_DELAY_MS);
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
    (request.kind === 'parse' ||
      request.kind === 'project' ||
      request.kind === 'import-blueprint') &&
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
  if (
    request.kind === 'parse' ||
    request.kind === 'project' ||
    request.kind === 'import-blueprint'
  ) {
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
  if (workerBootstrapNoticeTimer !== undefined) clearTimeout(workerBootstrapNoticeTimer);
  workerBootstrapNoticeTimer = undefined;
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

prototypeProfileLoadMore.addEventListener('click', () => prototypeProfileFile.click());

prototypeProfileFile.addEventListener('change', () => {
  const files = [...(prototypeProfileFile.files ?? [])];
  if (files.length === 0) return;
  const selectionRevision = ++profileSelectionRevision;
  circuitSchematic.setPlacementDragTarget(undefined);
  placementEditController?.invalidateProposal(
    'Placement preview cleared because the prototype profile changed.',
  );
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
  circuitSchematic.setPlacementDragTarget(undefined);
  placementEditController?.invalidateProposal(
    'Placement preview cleared because the prototype profile changed.',
  );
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
