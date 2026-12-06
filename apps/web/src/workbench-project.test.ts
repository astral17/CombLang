import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  linkSourceProject,
  sourceProjectLimits,
  sourceProjectModuleReferences,
} from '@comblang/language';
import { offsetToPosition } from '@comblang/shared';
import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import { sampleSource } from './sample-source.js';
import { sampleTests } from './sample-tests.js';
import { runWebProjectTestsWithExecutionResolver } from './web-test-runner.js';

import { SOURCE_DRAFT_KEY } from './source-draft.js';
import { TEST_DRAFT_KEY } from './test-draft.js';
import {
  addWorkbenchProjectFile,
  addWorkbenchProjectFolder,
  commitWorkbenchProjectImport,
  createWorkbenchProject,
  editWorkbenchProjectFile,
  loadWorkbenchProject,
  parseWorkbenchProjectDocument,
  readWorkbenchProjectImportFile,
  removeWorkbenchProjectFile,
  renameWorkbenchProjectFile,
  saveWorkbenchProject,
  serializeWorkbenchProjectDocument,
  setWorkbenchActiveFile,
  setWorkbenchCircuitEntry,
  setWorkbenchTestEntry,
  WORKBENCH_PROJECT_DOCUMENT_FORMAT,
  WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES,
  WORKBENCH_PROJECT_KEY,
  WorkbenchProjectImportRequestGate,
  type WorkbenchProjectState,
} from './workbench-project.js';

function storage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

const examples = { source: 'const output = new Network();', tests: 'test("sample", () => {});' };
const mainSource = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
const projectSource = readFileSync(new URL('./workbench-project.ts', import.meta.url), 'utf8');
const workbenchHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function projectReferences(project: WorkbenchProjectState) {
  return sourceProjectModuleReferences(project.snapshot) ?? [];
}

function encodedBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function serializedProjectText(project: WorkbenchProjectState): string {
  const serialized = serializeWorkbenchProjectDocument(project);
  if (!serialized.ok) throw new Error(serialized.message);
  return serialized.text;
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('multi-file workbench project state', () => {
  it('uses one project tab strip outside both document panels and a common editor shell', () => {
    const tabs = workbenchHtml.indexOf('id="project-editor-tabs"');
    const source = workbenchHtml.indexOf('id="source-document"');
    const tests = workbenchHtml.indexOf('id="tests-document"');
    const schematic = workbenchHtml.indexOf('id="schematic-document"');
    expect(tabs).toBeGreaterThan(-1);
    expect(tabs).toBeLessThan(source);
    expect(workbenchHtml.match(/class="project-editor-tabs"/g)).toHaveLength(1);
    expect(workbenchHtml.slice(source, tests)).toContain('class="project-editor-pane"');
    expect(workbenchHtml.slice(tests, schematic)).toContain('class="project-editor-pane"');
  });

  it('keeps new empty folders across edits, reloads and project export', () => {
    const local = storage();
    const { project } = loadWorkbenchProject(local, undefined, examples.source, examples.tests);
    const added = addWorkbenchProjectFolder(project, 'lib/empty');
    if (!added.ok) throw new Error(added.message);
    expect(added.project.snapshot).toBe(project.snapshot);
    expect(addWorkbenchProjectFolder(added.project, 'lib')).toMatchObject({ ok: false });
    expect(addWorkbenchProjectFolder(added.project, 'main.factorio.ts/sub')).toMatchObject({
      ok: false,
    });
    expect(addWorkbenchProjectFolder(added.project, '../outside')).toMatchObject({ ok: false });
    const file = addWorkbenchProjectFile(added.project, 'lib/empty/math.ts');
    if (!file.ok) throw new Error(file.message);
    const edited = editWorkbenchProjectFile(
      file.project,
      'lib/empty/math.ts',
      'export const n = 1;',
    );
    if (!edited.ok) throw new Error(edited.message);
    expect(saveWorkbenchProject(local, edited.project)).toBe(true);
    const reloaded = loadWorkbenchProject(
      local,
      undefined,
      examples.source,
      examples.tests,
    ).project;
    expect(reloaded.folders).toEqual(['lib/empty']);
    expect(parseWorkbenchProjectDocument(serializedProjectText(reloaded))).toMatchObject({
      ok: true,
      project: { folders: ['lib/empty'] },
    });
  });

  it('migrates legacy drafts exactly, including an empty draft, without removing legacy keys', () => {
    const local = storage();
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: '',
      [TEST_DRAFT_KEY]: '  test("kept", () => {});\n',
    });

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(true);
    expect(loaded.project.snapshot.files).toEqual([
      { path: 'main.factorio.ts', text: '' },
      { path: 'circuit.test.ts', text: '  test("kept", () => {});\n' },
    ]);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('  test("kept", () => {});\n');
    expect(local.values.has(WORKBENCH_PROJECT_KEY)).toBe(true);
  });

  it('uses examples only when both legacy drafts are absent', () => {
    const loaded = loadWorkbenchProject(storage(), storage(), examples.source, examples.tests);
    expect(loaded.migrated).toBe(false);
    expect(loaded.project.snapshot.files.map(({ text }) => text)).toEqual([
      examples.source,
      examples.tests,
    ]);
  });

  it('never replaces an existing valid project when legacy drafts differ', () => {
    const original = JSON.stringify({
      snapshot: {
        files: [{ path: 'src/circuit.ts', text: 'const original = 1;' }],
        circuitEntry: 'src/circuit.ts',
      },
      activeFile: 'src/circuit.ts',
    });
    const local = storage({ [WORKBENCH_PROJECT_KEY]: original });
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'legacy changed',
      [TEST_DRAFT_KEY]: 'legacy test',
    });

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.project.snapshot.files).toEqual([
      { path: 'src/circuit.ts', text: 'const original = 1;' },
    ]);
    expect(loaded.migrated).toBe(false);
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe(original);
  });

  it('reloads every file, active selection, and entry role from the saved project', () => {
    const local = storage();
    const created = createWorkbenchProject(
      {
        files: [
          { path: 'src/circuit.ts', text: 'const output = new Network();' },
          { path: 'src/helper.ts', text: '' },
          { path: 'qa/suite.ts', text: 'test("reload", () => {});' },
        ],
        circuitEntry: 'src/circuit.ts',
        testEntry: 'qa/suite.ts',
      },
      'src/helper.ts',
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(saveWorkbenchProject(local, created.project)).toBe(true);
    const restored = loadWorkbenchProject(local, storage(), examples.source, examples.tests);

    expect(restored.project).toEqual(created.project);
    expect(restored.project.activeFile).toBe('src/helper.ts');
    expect(restored.project.snapshot.circuitEntry).toBe('src/circuit.ts');
    expect(restored.project.snapshot.testEntry).toBe('qa/suite.ts');
  });

  it('does not discard in-memory text when storage writes fail', () => {
    const project = createWorkbenchProject({
      files: [{ path: 'circuit.ts', text: 'before' }],
      circuitEntry: 'circuit.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    const edited = editWorkbenchProjectFile(project.project, 'circuit.ts', 'after');
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    expect(
      saveWorkbenchProject(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota');
          },
        },
        edited.project,
      ),
    ).toBe(false);
    expect(edited.project.snapshot.files[0]?.text).toBe('after');
  });

  it('keeps both legacy drafts available when saving the initial migration hits quota', () => {
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'legacy circuit',
      [TEST_DRAFT_KEY]: 'legacy tests',
    });
    const local = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(true);
    expect(loaded.saveMessage?.toLowerCase()).toContain('legacy drafts remain unchanged');
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('legacy circuit');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('legacy tests');
  });

  it('recovers from an oversized legacy source without replacing either legacy draft', () => {
    const oversizedSource = 'x'.repeat(sourceProjectLimits.sourceBytes + 1);
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: oversizedSource,
      [TEST_DRAFT_KEY]: 'legacy tests',
    });
    const local = storage();

    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);

    expect(loaded.migrated).toBe(false);
    expect(loaded.writable).toBe(false);
    expect(loaded.project.snapshot.files.map(({ text }) => text)).toEqual([
      examples.source,
      examples.tests,
    ]);
    expect(loaded.saveMessage).toContain('exceeds the');
    expect(loaded.saveMessage).toContain(SOURCE_DRAFT_KEY);
    expect(loaded.saveMessage?.toLowerCase()).toContain('copy');
    expect(local.values.has(WORKBENCH_PROJECT_KEY)).toBe(false);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe(oversizedSource);
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('legacy tests');
  });

  it('preserves each file draft when opening other files, including empty text', () => {
    const initial = createWorkbenchProject({
      files: [
        { path: 'src/circuit.ts', text: 'circuit' },
        { path: 'src/helper.ts', text: '' },
        { path: 'tests/run.ts', text: 'test' },
      ],
      circuitEntry: 'src/circuit.ts',
      testEntry: 'tests/run.ts',
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    const opened = setWorkbenchActiveFile(initial.project, 'src/helper.ts');
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.project.snapshot.files[1]?.text).toBe('');
    const edited = editWorkbenchProjectFile(opened.project, 'src/helper.ts', 'export const x = 1;');
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.project.snapshot.files.map(({ text }) => text)).toEqual([
      'circuit',
      'export const x = 1;',
      'test',
    ]);
  });

  it('validates paths and keeps circuit, test, and active-file roles distinct', () => {
    const initial = createWorkbenchProject({
      files: [
        { path: 'circuit.ts', text: '' },
        { path: 'test.ts', text: '' },
      ],
      circuitEntry: 'circuit.ts',
      testEntry: 'test.ts',
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    const invalid = addWorkbenchProjectFile(initial.project, '../outside.ts');
    expect(invalid.ok).toBe(false);
    const added = addWorkbenchProjectFile(initial.project, 'lib/shared.ts');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const circuit = setWorkbenchCircuitEntry(added.project, 'lib/shared.ts');
    expect(circuit.ok).toBe(true);
    if (!circuit.ok) return;
    const rejectedTestRole = setWorkbenchTestEntry(circuit.project, 'lib/shared.ts');
    expect(rejectedTestRole.ok).toBe(false);
    const noTests = setWorkbenchTestEntry(circuit.project, undefined);
    expect(noTests.ok).toBe(true);
    if (noTests.ok) expect(noTests.project.snapshot.testEntry).toBeUndefined();
  });

  it('leaves malformed existing saved data untouched', () => {
    const malformed = '{not json';
    const local = storage({ [WORKBENCH_PROJECT_KEY]: malformed });
    const legacy = storage({
      [SOURCE_DRAFT_KEY]: 'recoverable source',
      [TEST_DRAFT_KEY]: 'recoverable tests',
    });
    const loaded = loadWorkbenchProject(local, legacy, examples.source, examples.tests);
    expect(loaded.writable).toBe(false);
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe(malformed);
    expect(loaded.saveMessage).toContain('left untouched');
    expect(loaded.saveMessage).toContain(SOURCE_DRAFT_KEY);
    expect(loaded.saveMessage).toContain(TEST_DRAFT_KEY);
    expect(legacy.values.get(SOURCE_DRAFT_KEY)).toBe('recoverable source');
    expect(legacy.values.get(TEST_DRAFT_KEY)).toBe('recoverable tests');
  });

  it('keeps legacy drafts read-only after project storage takes ownership', () => {
    expect(mainSource).not.toContain('saveSourceDraft(');
    expect(mainSource).not.toContain('saveTestDraft(');
  });

  it('wires bounded import, explicit Apply/Cancel, one replacement build, and stale Worker rejection', () => {
    const intake = mainSource.slice(
      mainSource.indexOf('async function prepareWorkbenchProjectImport('),
      mainSource.indexOf('function cancelWorkbenchProjectImport('),
    );
    const apply = mainSource.slice(
      mainSource.indexOf('function applyWorkbenchProjectImport('),
      mainSource.indexOf('function openWorkbenchProjectFile('),
    );
    const cancel = mainSource.slice(
      mainSource.indexOf('function cancelWorkbenchProjectImport('),
      mainSource.indexOf('function applyWorkbenchProjectImport('),
    );
    const render = mainSource.slice(
      mainSource.indexOf('function scheduleRender('),
      mainSource.indexOf('includeNumericParameters.addEventListener'),
    );
    const changeHandler = mainSource.slice(
      mainSource.indexOf("projectImportInput.addEventListener('change'"),
      mainSource.indexOf("projectImportCancel.addEventListener('click'"),
    );

    expect(workbenchHtml).toContain('id="project-export"');
    expect(workbenchHtml).toContain('id="project-import"');
    expect(workbenchHtml).toContain('id="project-import-cancel"');
    expect(workbenchHtml).toContain('id="project-import-apply"');
    expect(mainSource).toContain("new URL('./parser.worker.ts', import.meta.url)");
    expect(mainSource).not.toContain('sourceProjectModuleReferences(');
    expect(intake).toContain('readWorkbenchProjectImportFile(');
    expect(intake).not.toContain('projectImportInput.value');
    expect(changeHandler).toContain("projectImportInput.value = ''");
    expect(projectSource.indexOf('file.size > WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES')).toBeLessThan(
      projectSource.indexOf('await file.arrayBuffer()'),
    );
    expect(changeHandler.indexOf('.begin(workbenchProject)')).toBeLessThan(
      changeHandler.indexOf('prepareWorkbenchProjectImport(file, request)'),
    );
    expect(apply).toContain('commitWorkbenchProjectImport(');
    expect(apply).toContain('workbenchProjectImportRequests.invalidate()');
    expect(apply).toContain('mountWorkbenchProjectState();');
    expect(apply.match(/scheduleRender\(false\)/g)).toHaveLength(1);
    expect(cancel).not.toContain('workbenchProject =');
    expect(cancel).not.toContain('saveWorkbenchProject(');
    expect(cancel).toContain('workbenchProjectImportRequests.invalidate()');
    expect(render).toContain('currentRevision = ++operationCounter;');
    expect(mainSource).toContain('event.data.revision !== currentRevision');
  });

  it('restores desktop editor groups at startup and persists them only at navigation boundaries', () => {
    const renderTabs = mainSource.slice(
      mainSource.indexOf('function renderProjectFileTabs('),
      mainSource.indexOf('function renderProjectFiles('),
    );
    const openFile = mainSource.slice(
      mainSource.indexOf('function openWorkbenchProjectFile('),
      mainSource.indexOf('function applyWorkbenchProjectUpdate('),
    );
    const sourceChange = mainSource.slice(
      mainSource.indexOf('function onSourceChanged('),
      mainSource.indexOf('function onTestChanged('),
    );
    const apply = mainSource.slice(
      mainSource.indexOf('function applyWorkbenchProjectImport('),
      mainSource.indexOf('function openWorkbenchProjectFile('),
    );
    const saveProject = mainSource.slice(
      mainSource.indexOf('function persistWorkbenchProject('),
      mainSource.indexOf('function persistWorkbenchOpenFiles('),
    );
    const persistTabs = mainSource.slice(
      mainSource.indexOf('function persistWorkbenchOpenFiles('),
      mainSource.indexOf('function projectFileRole('),
    );
    const closeTab = mainSource.slice(
      mainSource.indexOf('function closeDesktopFileTab('),
      mainSource.indexOf('function renderProjectFileTabs('),
    );
    const mountProject = mainSource.slice(
      mainSource.indexOf('function mountWorkbenchProjectState('),
      mainSource.indexOf('function applyWorkbenchProjectFileMutation('),
    );
    const documentSelection = mainSource.slice(
      mainSource.indexOf("bindTabList(requiredElement<HTMLElement>('.document-tabs')"),
      mainSource.indexOf(
        "for (const button of document.querySelectorAll<HTMLButtonElement>(\n  '.explorer-panel",
      ),
    );

    expect(mainSource).toContain(
      'loadWorkbenchOpenFileState(\n  workbenchProjectSaved ? workbenchStorage : undefined,\n  workbenchProject,\n)',
    );
    expect(mainSource).toContain('initialOpenFileState.editorGroups');
    expect(mainSource).toContain("desktopSidecarKind = 'editor';");
    expect(mainSource).toContain(
      "if (desktopSidecarKind === 'editor') refreshSecondaryEditorForCurrentPath(true);",
    );
    expect(mainSource).toContain('transitionWorkbenchProjectActiveFile(');
    expect(mainSource).toContain(
      "let lastEditableDocument: 'source' | 'tests' = initialWorkbenchDocument",
    );
    expect(renderTabs).not.toContain('persistWorkbenchOpenFiles');
    expect(sourceChange).not.toContain('persistWorkbenchOpenFiles');
    expect(openFile).toContain('persistWorkbenchOpenFiles();');
    expect(documentSelection).toContain(
      'openWorkbenchProjectFile(workbenchProject.snapshot.circuitEntry)',
    );
    expect(documentSelection).toContain(
      'openWorkbenchProjectFile(workbenchProject.snapshot.testEntry)',
    );
    expect(apply).toContain('resetWorkbenchOpenFiles(workbenchStorage, workbenchProject)');
    expect(apply.indexOf('resetWorkbenchOpenFiles')).toBeLessThan(
      apply.indexOf('mountWorkbenchProjectState();'),
    );
    expect(apply).toContain('workbenchProjectSaved = result.saved;');
    expect(mountProject.indexOf('transitionWorkbenchProjectActiveFile(')).toBeLessThan(
      mountProject.indexOf('renderProjectFiles();'),
    );
    expect(saveProject).toContain('workbenchProjectSaved = saveWorkbenchProject(');
    expect(saveProject).toContain(
      'if (!wasSaved && workbenchProjectSaved) persistWorkbenchOpenFiles();',
    );
    expect(persistTabs).toContain('persistWorkbenchOpenFileStateForSavedProject(');
    expect(persistTabs).toContain('workbenchProjectSaved,');
    expect(closeTab).toContain("workbenchViewState.activeDocument === 'schematic'");
    expect(closeTab).toContain('transitionWorkbenchProjectActiveFile(');
    expect(closeTab).toContain('mountWorkbenchProjectFile(next.primaryFile, false);');
  });

  it('ignores an older delayed import after the newer selection resolves first', async () => {
    const current = createWorkbenchProject({
      files: [{ path: 'current.ts', text: 'current' }],
      circuitEntry: 'current.ts',
    });
    const firstCandidate = createWorkbenchProject({
      files: [{ path: 'first.ts', text: 'first' }],
      circuitEntry: 'first.ts',
    });
    const latestCandidate = createWorkbenchProject({
      files: [{ path: 'latest.ts', text: 'latest' }],
      circuitEntry: 'latest.ts',
    });
    expect(current.ok && firstCandidate.ok && latestCandidate.ok).toBe(true);
    if (!current.ok || !firstCandidate.ok || !latestCandidate.ok) return;

    const gate = new WorkbenchProjectImportRequestGate();
    const firstFile = deferred<ArrayBuffer>();
    const firstRequest = gate.begin(current.project);
    const firstRead = readWorkbenchProjectImportFile(
      { name: 'first.json', size: 1, arrayBuffer: () => firstFile.promise },
      gate,
      firstRequest,
      () => current.project,
    );
    const latestFile = deferred<ArrayBuffer>();
    const latestRequest = gate.begin(current.project);
    const latestRead = readWorkbenchProjectImportFile(
      { name: 'latest.json', size: 1, arrayBuffer: () => latestFile.promise },
      gate,
      latestRequest,
      () => current.project,
    );

    latestFile.resolve(encodedBuffer(serializedProjectText(latestCandidate.project)));
    expect(await latestRead).toEqual({ status: 'ready', project: latestCandidate.project });
    firstFile.resolve(encodedBuffer(serializedProjectText(firstCandidate.project)));
    expect(await firstRead).toEqual({ status: 'obsolete' });
    expect(gate.isCurrent(latestRequest, current.project)).toBe(true);
  });

  it('ignores import read failures after a newer request replaces them', async () => {
    const current = createWorkbenchProject({
      files: [{ path: 'current.ts', text: 'current' }],
      circuitEntry: 'current.ts',
    });
    expect(current.ok).toBe(true);
    if (!current.ok) return;

    const gate = new WorkbenchProjectImportRequestGate();
    const delayedRead = deferred<ArrayBuffer>();
    const obsoleteRequest = gate.begin(current.project);
    const obsoleteRead = readWorkbenchProjectImportFile(
      { name: 'obsolete.json', size: 1, arrayBuffer: () => delayedRead.promise },
      gate,
      obsoleteRequest,
      () => current.project,
    );
    gate.begin(current.project);
    delayedRead.reject(new Error('read failed'));

    expect(await obsoleteRead).toEqual({ status: 'obsolete' });
  });

  it('ignores a delayed import when the project changes or the dialog is canceled', async () => {
    const current = createWorkbenchProject({
      files: [{ path: 'current.ts', text: 'current' }],
      circuitEntry: 'current.ts',
    });
    expect(current.ok).toBe(true);
    if (!current.ok) return;

    const gate = new WorkbenchProjectImportRequestGate();
    const changedProjectRead = deferred<ArrayBuffer>();
    const changedProjectRequest = gate.begin(current.project);
    let activeProject = current.project;
    const changedProjectResult = readWorkbenchProjectImportFile(
      { name: 'changed.json', size: 1, arrayBuffer: () => changedProjectRead.promise },
      gate,
      changedProjectRequest,
      () => activeProject,
    );
    const changedProject = editWorkbenchProjectFile(current.project, 'current.ts', 'edited');
    expect(changedProject.ok).toBe(true);
    if (!changedProject.ok) return;
    activeProject = changedProject.project;
    changedProjectRead.resolve(encodedBuffer('{}'));
    expect(await changedProjectResult).toEqual({ status: 'obsolete' });

    activeProject = current.project;
    const canceledRead = deferred<ArrayBuffer>();
    const canceledRequest = gate.begin(current.project);
    const canceledResult = readWorkbenchProjectImportFile(
      { name: 'canceled.json', size: 1, arrayBuffer: () => canceledRead.promise },
      gate,
      canceledRequest,
      () => activeProject,
    );
    gate.invalidate();
    canceledRead.resolve(encodedBuffer('{}'));
    expect(await canceledResult).toEqual({ status: 'obsolete' });
  });

  it('rejects oversized imports before reading their bytes', async () => {
    const current = createWorkbenchProject({
      files: [{ path: 'current.ts', text: 'current' }],
      circuitEntry: 'current.ts',
    });
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    const gate = new WorkbenchProjectImportRequestGate();
    const request = gate.begin(current.project);
    let reads = 0;
    const result = await readWorkbenchProjectImportFile(
      {
        name: 'oversized.json',
        size: WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES + 1,
        arrayBuffer: async () => {
          reads += 1;
          return encodedBuffer('{}');
        },
      },
      gate,
      request,
      () => current.project,
    );
    expect(result).toMatchObject({
      status: 'invalid',
      message: expect.stringContaining('size limit'),
    });
    expect(reads).toBe(0);
  });

  it('round-trips an arbitrary multi-file snapshot, roles, active file, Unicode and empty text', () => {
    const project = createWorkbenchProject(
      {
        files: [
          { path: 'src/схема.ts', text: 'const символ = "сигнал";\r\n' },
          { path: 'src/lib/empty.ts', text: '' },
          { path: 'qa/run.test.ts', text: `import { assertValue } from '../src/lib/assert.ts';` },
          { path: 'src/lib/assert.ts', text: 'export const assertValue = 1;' },
        ],
        circuitEntry: 'src/схема.ts',
        testEntry: 'qa/run.test.ts',
      },
      'src/lib/empty.ts',
    );
    expect(project.ok).toBe(true);
    if (!project.ok) return;

    const exported = serializeWorkbenchProjectDocument(project.project);
    expect(exported.ok).toBe(true);
    if (!exported.ok || exported.text === undefined) return;
    expect(JSON.parse(exported.text)).toMatchObject({ format: WORKBENCH_PROJECT_DOCUMENT_FORMAT });
    const restored = parseWorkbenchProjectDocument(exported.text);

    expect(restored).toEqual(project);
    expect(restored.ok && restored.project.snapshot.files).toContainEqual({
      path: 'src/lib/empty.ts',
      text: '',
    });
  });

  it('compiles and runs the same shared-helper project after portable export and import', async () => {
    const project = createWorkbenchProject({
      files: [
        {
          path: 'src/circuit.ts',
          text: "import { value } from '../lib/value.ts';\nconst A = Signal('virtual', 'signal-A');\nconst output = new Network();\noutput += CC(value() * A);",
        },
        { path: 'lib/value.ts', text: 'export function value(): number { return 5; }' },
        {
          path: 'tests/circuit.test.ts',
          text: "import { value } from '../lib/value.ts';\ntest('portable project', ({ network, tick, expectSignal }) => {\n  tick(1);\n  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(value());\n});",
        },
      ],
      circuitEntry: 'src/circuit.ts',
      testEntry: 'tests/circuit.test.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    const serialized = serializeWorkbenchProjectDocument(project.project);
    expect(serialized.ok).toBe(true);
    if (!serialized.ok) return;
    const imported = parseWorkbenchProjectDocument(serialized.text);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    const compiled = await new CompilerWorkerRuntime().handleProject({
      kind: 'project',
      revision: 1,
      project: imported.project.snapshot,
    });
    expect(compiled.result.compilerDiagnostics).toEqual([]);
    expect(compiled.result.pipelineDiagnostics).toEqual([]);
    if (compiled.result.plan === undefined || compiled.result.resolvedCircuit === undefined)
      throw new Error('Expected the imported project to produce a concrete circuit pair.');
    const run = await runWebProjectTestsWithExecutionResolver(
      async () => ({
        plan: compiled.result.plan!,
        resolvedCircuit: compiled.result.resolvedCircuit!,
      }),
      imported.project.snapshot,
    );

    expect(run).toMatchObject({ passed: 1, failed: 0 });
  });

  it('maps linked test failures to helper frames and labelled registration fallbacks', async () => {
    const project = createWorkbenchProject({
      files: [
        { path: 'src/circuit.ts', text: 'const output = new Network();' },
        {
          path: 'lib/fail.ts',
          text: `export function fail(): never {
  throw new Error('helper failed');
}`,
        },
        {
          path: 'tests/circuit.test.ts',
          text: `import { fail } from '../lib/fail.ts';
test('helper failure', () => fail());
test('opaque failure', () => {
  throw 'opaque';
});`,
        },
      ],
      circuitEntry: 'src/circuit.ts',
      testEntry: 'tests/circuit.test.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;

    const compiled = await new CompilerWorkerRuntime().handleProject({
      kind: 'project',
      revision: 1,
      project: project.project.snapshot,
    });
    expect(compiled.result.compilerDiagnostics).toEqual([]);
    expect(compiled.result.pipelineDiagnostics).toEqual([]);
    if (compiled.result.plan === undefined || compiled.result.resolvedCircuit === undefined)
      throw new Error('Expected the project to produce a concrete circuit pair.');

    const run = await runWebProjectTestsWithExecutionResolver(
      async () => ({
        plan: compiled.result.plan!,
        resolvedCircuit: compiled.result.resolvedCircuit!,
      }),
      project.project.snapshot,
    );

    expect(run).toMatchObject({ passed: 0, failed: 2 });
    expect(run.results[0]?.sourceLocation).toMatchObject({
      path: 'lib/fail.ts',
      kind: 'exact',
    });
    expect(run.results[1]?.sourceLocation).toMatchObject({
      path: 'tests/circuit.test.ts',
      kind: 'registration',
    });
  });

  it('maps the built-in Gate failure to the original TypeScript assertion on line 14', async () => {
    const failingTests = sampleTests.replace('.toBe(0);', '.toBe(12345);');
    expect(failingTests).not.toBe(sampleTests);
    const project = createWorkbenchProject({
      files: [
        { path: 'src/circuit.ts', text: sampleSource },
        { path: 'tests/circuit.test.ts', text: failingTests },
      ],
      circuitEntry: 'src/circuit.ts',
      testEntry: 'tests/circuit.test.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;

    const compiled = await new CompilerWorkerRuntime().handleProject({
      kind: 'project',
      revision: 1,
      project: project.project.snapshot,
    });
    expect(compiled.result.compilerDiagnostics).toEqual([]);
    expect(compiled.result.pipelineDiagnostics).toEqual([]);
    if (compiled.result.plan === undefined || compiled.result.resolvedCircuit === undefined)
      throw new Error('Expected the built-in Gate project to produce a concrete circuit pair.');

    const run = await runWebProjectTestsWithExecutionResolver(
      async () => ({
        plan: compiled.result.plan!,
        resolvedCircuit: compiled.result.resolvedCircuit!,
      }),
      project.project.snapshot,
    );

    expect(run).toMatchObject({ passed: 1, failed: 1 });
    const failure = run.results[1]!;
    expect(failure).toMatchObject({
      name: 'gate stays closed below the threshold',
      status: 'failed',
      sourceLocation: { path: 'tests/circuit.test.ts', kind: 'exact' },
    });
    const span = failure.sourceLocation!.span;
    expect(offsetToPosition(failingTests, span.start).line + 1).toBe(14);
    expect(failingTests.slice(span.start, span.end)).toContain('.toBe(12345)');
  });

  it('rejects invalid formats, invalid active paths, malformed JSON and oversized documents', () => {
    const base = {
      snapshot: { files: [{ path: 'main.ts', text: '' }], circuitEntry: 'main.ts' },
    };
    expect(parseWorkbenchProjectDocument('{not json')).toMatchObject({ ok: false });
    expect(
      parseWorkbenchProjectDocument(
        JSON.stringify({ format: WORKBENCH_PROJECT_DOCUMENT_FORMAT, ...base }),
      ),
    ).toMatchObject({ ok: true, project: { activeFile: 'main.ts' } });
    expect(
      parseWorkbenchProjectDocument(JSON.stringify({ format: 'factorio-blueprint/v1', ...base })),
    ).toMatchObject({ ok: false, message: expect.stringContaining('Unsupported project format') });
    expect(
      parseWorkbenchProjectDocument(
        JSON.stringify({
          format: WORKBENCH_PROJECT_DOCUMENT_FORMAT,
          ...base,
          activeFile: 'missing.ts',
        }),
      ),
    ).toMatchObject({ ok: false, message: expect.stringContaining('Active file') });
    expect(
      parseWorkbenchProjectDocument(' '.repeat(WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES + 1)),
    ).toMatchObject({ ok: false, message: expect.stringContaining('size limit') });
  });

  it('keeps project state and saved data untouched until an import is explicitly committed', () => {
    const local = storage({ [WORKBENCH_PROJECT_KEY]: 'saved-before-import' });
    const current = createWorkbenchProject({
      files: [{ path: 'main.ts', text: 'current' }],
      circuitEntry: 'main.ts',
    });
    const incoming = createWorkbenchProject({
      files: [{ path: 'incoming.ts', text: 'incoming' }],
      circuitEntry: 'incoming.ts',
    });
    expect(current.ok && incoming.ok).toBe(true);
    if (!current.ok || !incoming.ok) return;
    const parsed = parseWorkbenchProjectDocument(
      JSON.stringify({
        format: WORKBENCH_PROJECT_DOCUMENT_FORMAT,
        snapshot: incoming.project.snapshot,
        activeFile: incoming.project.activeFile,
      }),
    );
    expect(parsed.ok).toBe(true);
    expect(current.project.snapshot.files[0]?.text).toBe('current');
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe('saved-before-import');
  });

  it('rejects a stale import without writing and keeps the previous saved project on quota failure', () => {
    const expected = createWorkbenchProject({
      files: [{ path: 'main.ts', text: 'before' }],
      circuitEntry: 'main.ts',
    });
    const candidate = createWorkbenchProject({
      files: [{ path: 'new.ts', text: 'incoming' }],
      circuitEntry: 'new.ts',
    });
    expect(expected.ok && candidate.ok).toBe(true);
    if (!expected.ok || !candidate.ok) return;
    const changed = editWorkbenchProjectFile(expected.project, 'main.ts', 'changed');
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    let writes = 0;
    const stale = commitWorkbenchProjectImport(
      {
        getItem: () => 'saved-before-import',
        setItem: () => {
          writes += 1;
        },
      },
      changed.project,
      expected.project,
      candidate.project,
      true,
    );
    expect(stale).toEqual({ status: 'stale' });
    expect(writes).toBe(0);

    const local = storage({ [WORKBENCH_PROJECT_KEY]: 'saved-before-import' });
    const failed = commitWorkbenchProjectImport(
      {
        getItem: (key) => local.getItem(key),
        setItem: () => {
          throw new Error('quota');
        },
      },
      expected.project,
      expected.project,
      candidate.project,
      true,
    );
    expect(failed).toMatchObject({ status: 'applied', saved: false });
    expect(local.values.get(WORKBENCH_PROJECT_KEY)).toBe('saved-before-import');
    expect(failed.status === 'applied' && failed.project.snapshot.files[0]?.text).toBe('incoming');

    const unavailable = commitWorkbenchProjectImport(
      undefined,
      expected.project,
      expected.project,
      candidate.project,
      false,
    );
    expect(unavailable).toMatchObject({ status: 'applied', saved: false });
  });

  it('renames files and rewrites supported imports from other files and the moved file', () => {
    const project = createWorkbenchProject(
      {
        files: [
          {
            path: 'src/level/main.ts',
            text: `import { count } from '../../lib/count.ts';\nexport const output = count(); // keep`,
          },
          { path: 'lib/count.ts', text: 'export function count() { return 1; }' },
          { path: 'qa/test.ts', text: `import { count } from '../lib/count.ts';` },
        ],
        circuitEntry: 'src/level/main.ts',
        testEntry: 'qa/test.ts',
      },
      'src/level/main.ts',
    );
    expect(project.ok).toBe(true);
    if (!project.ok) return;

    const targetMoved = renameWorkbenchProjectFile(
      project.project,
      'lib/count.ts',
      'lib/math/count.ts',
      projectReferences(project.project),
    );
    expect(targetMoved.ok).toBe(true);
    if (!targetMoved.ok) return;
    expect(
      targetMoved.project.snapshot.files.find(({ path }) => path === 'src/level/main.ts')?.text,
    ).toContain(`from '../../lib/math/count.ts'`);
    expect(
      targetMoved.project.snapshot.files.find(({ path }) => path === 'qa/test.ts')?.text,
    ).toContain(`from '../lib/math/count.ts'`);

    const importerMoved = renameWorkbenchProjectFile(
      targetMoved.project,
      'src/level/main.ts',
      'src/main.ts',
      projectReferences(targetMoved.project),
    );
    expect(importerMoved.ok).toBe(true);
    if (!importerMoved.ok) return;
    expect(importerMoved.project.snapshot.circuitEntry).toBe('src/main.ts');
    expect(importerMoved.project.activeFile).toBe('src/main.ts');
    expect(
      importerMoved.project.snapshot.files.find(({ path }) => path === 'src/main.ts')?.text,
    ).toContain(`from '../lib/math/count.ts'`);
    expect(
      importerMoved.project.snapshot.files.find(({ path }) => path === 'src/main.ts')?.text,
    ).toContain('export const output = count(); // keep');
    expect(linkSourceProject(importerMoved.project.snapshot)?.diagnostics).toEqual([]);
  });

  it.each(['lib/count#2.ts', 'lib/count?2.ts'])(
    'rejects a referenced rename to %s when the existing resolver cannot express its target',
    (requestedPath) => {
      const project = createWorkbenchProject({
        files: [
          {
            path: 'main.ts',
            text: `import { count } from './lib/count.ts';\nexport const output = count();`,
          },
          { path: 'lib/count.ts', text: 'export function count() { return 1; }' },
        ],
        circuitEntry: 'main.ts',
      });
      expect(project.ok).toBe(true);
      if (!project.ok) return;

      const renamed = renameWorkbenchProjectFile(
        project.project,
        'lib/count.ts',
        requestedPath,
        projectReferences(project.project),
      );

      expect(renamed).toMatchObject({
        ok: false,
        message: expect.stringContaining('supported import'),
      });
      expect(project.project.snapshot.files).toEqual([
        {
          path: 'main.ts',
          text: `import { count } from './lib/count.ts';\nexport const output = count();`,
        },
        { path: 'lib/count.ts', text: 'export function count() { return 1; }' },
      ]);
    },
  );

  it('keeps rewritten imports linkable when the renamed target contains quotes and Unicode', () => {
    const project = createWorkbenchProject({
      files: [
        {
          path: 'src/main.ts',
          text: "import { count } from '../lib/count.ts';\nexport const output = count();",
        },
        { path: 'lib/count.ts', text: 'export function count() { return 7; }' },
      ],
      circuitEntry: 'src/main.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;

    const renamed = renameWorkbenchProjectFile(
      project.project,
      'lib/count.ts',
      "lib/счётчик'one.ts",
      projectReferences(project.project),
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const source = renamed.project.snapshot.files.find(({ path }) => path === 'src/main.ts')?.text;
    expect(source).toContain(String.raw`from '../lib/счётчик\'one.ts'`);
    expect(linkSourceProject(renamed.project.snapshot)?.diagnostics).toEqual([]);
  });

  it('reports unsupported relative imports before rename and leaves their syntax unchanged', () => {
    const project = createWorkbenchProject({
      files: [
        {
          path: 'main.ts',
          text: `import value from './helper.ts';\nconst pending = import('./helper.ts');`,
        },
        { path: 'helper.ts', text: 'export default 1;' },
      ],
      circuitEntry: 'main.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    const renamed = renameWorkbenchProjectFile(
      project.project,
      'helper.ts',
      'lib/helper.ts',
      projectReferences(project.project),
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.warnings).toHaveLength(2);
    expect(renamed.project.snapshot.files[0]?.text).toContain(`from './helper.ts'`);
    expect(renamed.project.snapshot.files[0]?.text).toContain(`import('./helper.ts')`);
  });

  it('rejects a canonical rename conflict before changing the project', () => {
    const project = createWorkbenchProject({
      files: [
        { path: 'main.ts', text: 'circuit' },
        { path: 'lib/helper.ts', text: 'helper' },
      ],
      circuitEntry: 'main.ts',
    });
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    const renamed = renameWorkbenchProjectFile(project.project, 'lib/helper.ts', './main.ts');
    expect(renamed).toMatchObject({
      ok: false,
      message: expect.stringContaining('Duplicate project path'),
    });
    expect(project.project.snapshot.files.map(({ path }) => path)).toEqual([
      'main.ts',
      'lib/helper.ts',
    ]);
  });

  it('clears a removed test role, reassigns active selection, and protects the circuit entry', () => {
    const project = createWorkbenchProject(
      {
        files: [
          { path: 'main.ts', text: '' },
          { path: 'tests.ts', text: '' },
          { path: 'helper.ts', text: '' },
        ],
        circuitEntry: 'main.ts',
        testEntry: 'tests.ts',
      },
      'tests.ts',
    );
    expect(project.ok).toBe(true);
    if (!project.ok) return;
    expect(removeWorkbenchProjectFile(project.project, 'main.ts')).toMatchObject({
      ok: false,
      message: expect.stringContaining('Choose another circuit entry'),
    });
    const removed = removeWorkbenchProjectFile(project.project, 'tests.ts');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.project.snapshot.testEntry).toBeUndefined();
    expect(removed.project.activeFile).toBe('main.ts');
    expect(removed.project.snapshot.files.map(({ path }) => path)).toEqual([
      'main.ts',
      'helper.ts',
    ]);
  });
});
