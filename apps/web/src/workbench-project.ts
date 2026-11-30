import {
  normalizeSourceProjectSnapshot,
  sourceProjectLimits,
  type SourceProjectSnapshot,
} from '@comblang/language';

import { loadSourceDraft, type SourceDraftStorage } from './source-draft.js';
import { loadTestDraft } from './test-draft.js';

export const WORKBENCH_PROJECT_KEY = 'comblang.workbench-project.v1';
export const DEFAULT_CIRCUIT_PATH = 'main.factorio.ts';
export const DEFAULT_TEST_PATH = 'circuit.test.ts';

export interface WorkbenchProjectState {
  readonly snapshot: SourceProjectSnapshot;
  readonly activeFile: string;
}

export interface WorkbenchProjectStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LoadedWorkbenchProject {
  readonly project: WorkbenchProjectState;
  readonly migrated: boolean;
  readonly writable: boolean;
  readonly saveMessage?: string;
}

export type WorkbenchProjectUpdate =
  | { readonly ok: true; readonly project: WorkbenchProjectState }
  | { readonly ok: false; readonly message: string };

function normalizeState(value: unknown): WorkbenchProjectState | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const normalized = normalizeSourceProjectSnapshot(record.snapshot);
  if (normalized.snapshot === undefined) return undefined;
  const activeFile =
    typeof record.activeFile === 'string' &&
    normalized.snapshot.files.some(({ path }) => path === record.activeFile)
      ? record.activeFile
      : normalized.snapshot.circuitEntry;
  return Object.freeze({ snapshot: normalized.snapshot, activeFile });
}

export function createWorkbenchProject(
  snapshot: SourceProjectSnapshot,
  activeFile = snapshot.circuitEntry,
): WorkbenchProjectUpdate {
  const normalized = normalizeSourceProjectSnapshot(snapshot);
  if (normalized.snapshot === undefined)
    return { ok: false, message: normalized.diagnostics.map(({ message }) => message).join(' ') };
  if (!normalized.snapshot.files.some(({ path }) => path === activeFile))
    return {
      ok: false,
      message: `Active file ${JSON.stringify(activeFile)} is not in the project.`,
    };
  return { ok: true, project: Object.freeze({ snapshot: normalized.snapshot, activeFile }) };
}

export function setWorkbenchActiveFile(
  project: WorkbenchProjectState,
  path: string,
): WorkbenchProjectUpdate {
  if (!project.snapshot.files.some((file) => file.path === path))
    return { ok: false, message: `Project file ${JSON.stringify(path)} does not exist.` };
  return { ok: true, project: Object.freeze({ ...project, activeFile: path }) };
}

function updateSnapshot(
  project: WorkbenchProjectState,
  snapshot: SourceProjectSnapshot,
  activeFile = project.activeFile,
): WorkbenchProjectUpdate {
  const normalized = normalizeSourceProjectSnapshot(snapshot);
  if (normalized.snapshot === undefined)
    return { ok: false, message: normalized.diagnostics.map(({ message }) => message).join(' ') };
  const nextActive = normalized.snapshot.files.some(({ path }) => path === activeFile)
    ? activeFile
    : normalized.snapshot.circuitEntry;
  return {
    ok: true,
    project: Object.freeze({ snapshot: normalized.snapshot, activeFile: nextActive }),
  };
}

function legacyDraftRecoveryMessage(storage: SourceDraftStorage | undefined): string {
  const keys = [
    loadSourceDraft(storage) === undefined ? undefined : 'comblang.source-draft.v1',
    loadTestDraft(storage) === undefined ? undefined : 'comblang.test-draft.v1',
  ].filter((key): key is string => key !== undefined);
  if (keys.length === 0) return 'No legacy draft backups were changed.';
  return `Legacy drafts remain unchanged under ${keys.join(' and ')}. Copy those values before replacing saved project data.`;
}

export function editWorkbenchProjectFile(
  project: WorkbenchProjectState,
  path: string,
  text: string,
): WorkbenchProjectUpdate {
  if (!project.snapshot.files.some((file) => file.path === path))
    return { ok: false, message: `Project file ${JSON.stringify(path)} does not exist.` };
  return {
    ok: true,
    project: Object.freeze({
      activeFile: project.activeFile,
      snapshot: Object.freeze({
        ...project.snapshot,
        files: Object.freeze(
          project.snapshot.files.map((file) => (file.path === path ? { ...file, text } : file)),
        ),
      }),
    }),
  };
}

export function addWorkbenchProjectFile(
  project: WorkbenchProjectState,
  path: string,
  text = '',
): WorkbenchProjectUpdate {
  const updated = updateSnapshot(
    project,
    { ...project.snapshot, files: [...project.snapshot.files, { path, text }] },
    path,
  );
  if (!updated.ok) return updated;
  const canonicalPath = updated.project.snapshot.files.at(-1)?.path;
  return canonicalPath === undefined
    ? { ok: false, message: 'The new project file path could not be normalized.' }
    : {
        ok: true,
        project: Object.freeze({ ...updated.project, activeFile: canonicalPath }),
      };
}

export function setWorkbenchCircuitEntry(
  project: WorkbenchProjectState,
  path: string,
): WorkbenchProjectUpdate {
  return updateSnapshot(project, { ...project.snapshot, circuitEntry: path });
}

export function setWorkbenchTestEntry(
  project: WorkbenchProjectState,
  path: string | undefined,
): WorkbenchProjectUpdate {
  const { testEntry: _testEntry, ...snapshot } = project.snapshot;
  return updateSnapshot(project, {
    ...snapshot,
    ...(path === undefined ? {} : { testEntry: path }),
  });
}

export function loadWorkbenchProject(
  storage: WorkbenchProjectStorage | undefined,
  legacyStorage: SourceDraftStorage | undefined,
  sourceExample: string,
  testExample: string,
): LoadedWorkbenchProject {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(WORKBENCH_PROJECT_KEY) ?? null;
  } catch {
    return {
      project: defaultWorkbenchProject(sourceExample, testExample),
      migrated: false,
      writable: false,
      saveMessage: `Project storage is unavailable; edits remain in this page. ${legacyDraftRecoveryMessage(legacyStorage)}`,
    };
  }
  if (stored !== null) {
    try {
      const project = normalizeState(JSON.parse(stored));
      if (project !== undefined) return { project, migrated: false, writable: true };
    } catch {
      // Keep the existing value untouched; the in-memory fallback remains editable.
    }
    return {
      project: defaultWorkbenchProject(sourceExample, testExample),
      migrated: false,
      writable: false,
      saveMessage: `Saved project data is invalid and was left untouched. ${legacyDraftRecoveryMessage(legacyStorage)} Edits remain in this page.`,
    };
  }

  const legacySource = loadSourceDraft(legacyStorage);
  const legacyTests = loadTestDraft(legacyStorage);
  const migrated = legacySource !== undefined || legacyTests !== undefined;
  const created = createWorkbenchProject({
    files: [
      { path: DEFAULT_CIRCUIT_PATH, text: legacySource ?? sourceExample },
      { path: DEFAULT_TEST_PATH, text: legacyTests ?? testExample },
    ],
    circuitEntry: DEFAULT_CIRCUIT_PATH,
    testEntry: DEFAULT_TEST_PATH,
  });
  if (!created.ok) {
    return {
      project: defaultWorkbenchProject(sourceExample, testExample),
      migrated: false,
      writable: false,
      saveMessage: `Could not migrate the legacy drafts: ${created.message} The project accepts at most ${sourceProjectLimits.sourceBytes} source bytes. ${legacyDraftRecoveryMessage(legacyStorage)} Edits remain in this page until the oversized draft is recovered.`,
    };
  }
  const project = created.project;
  const saved = saveWorkbenchProject(storage, project);
  return {
    project,
    migrated,
    writable: true,
    ...(!saved
      ? {
          saveMessage: `Project save failed; editor contents remain available in memory. ${legacyDraftRecoveryMessage(legacyStorage)}`,
        }
      : {}),
  };
}

function defaultWorkbenchProject(source: string, tests: string): WorkbenchProjectState {
  const result = createWorkbenchProject({
    files: [
      { path: DEFAULT_CIRCUIT_PATH, text: source },
      { path: DEFAULT_TEST_PATH, text: tests },
    ],
    circuitEntry: DEFAULT_CIRCUIT_PATH,
    testEntry: DEFAULT_TEST_PATH,
  });
  if (!result.ok) throw new Error(result.message);
  return result.project;
}

export function saveWorkbenchProject(
  storage: WorkbenchProjectStorage | undefined,
  project: WorkbenchProjectState,
): boolean {
  if (storage === undefined) return false;
  try {
    const normalized = normalizeSourceProjectSnapshot(project.snapshot);
    if (normalized.snapshot === undefined) return false;
    storage.setItem(
      WORKBENCH_PROJECT_KEY,
      JSON.stringify({ snapshot: normalized.snapshot, activeFile: project.activeFile }),
    );
    return true;
  } catch {
    return false;
  }
}
