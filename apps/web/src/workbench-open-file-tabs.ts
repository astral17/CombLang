import type { WorkbenchProjectState } from './workbench-project.js';
import type {
  WorkbenchEditorGroupLayout,
  WorkbenchEditorGroupsState,
} from './workbench-editor-groups.js';

export const WORKBENCH_OPEN_FILES_KEY = 'comblang.workbench-open-files.v1';

const MAX_OPEN_FILES = 256;
const MAX_PROJECT_PATH_LENGTH = 512;
// The record can contain two copies of every path and two selected paths.
const MAX_STORED_CHARS = (2 * MAX_OPEN_FILES + 2) * (6 * MAX_PROJECT_PATH_LENGTH + 3) + 1_024;

export interface WorkbenchOpenFilesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredWorkbenchOpenFilesV1 {
  readonly version: 1;
  readonly scope: string;
  readonly openFiles: readonly unknown[];
}

interface StoredWorkbenchOpenFilesV2 {
  readonly version: 2;
  readonly scope: string;
  readonly openFiles: readonly unknown[];
  readonly editorGroups: {
    readonly primaryTabs: readonly unknown[];
    readonly primaryFile: unknown;
    readonly secondaryTabs: readonly unknown[];
    readonly secondaryFile: unknown;
  };
}

export interface WorkbenchOpenFileState {
  readonly openFiles: readonly string[];
  readonly editorGroups: WorkbenchEditorGroupLayout | undefined;
}

export function workbenchOpenFilesScope(project: WorkbenchProjectState): string {
  const serialized = JSON.stringify([
    project.snapshot.circuitEntry,
    project.snapshot.testEntry ?? null,
  ]);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= BigInt(serialized.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function normalizedPaths(project: WorkbenchProjectState, candidates: readonly unknown[]): string[] {
  const knownPaths = new Set(project.snapshot.files.map(({ path }) => path));
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (
      typeof candidate !== 'string' ||
      candidate.length === 0 ||
      candidate.length > MAX_PROJECT_PATH_LENGTH ||
      !knownPaths.has(candidate) ||
      seen.has(candidate)
    ) {
      continue;
    }
    seen.add(candidate);
    paths.push(candidate);
    if (paths.length === MAX_OPEN_FILES) break;
  }
  return paths;
}

function normalizedOpenFiles(
  project: WorkbenchProjectState,
  candidates: readonly unknown[],
): string[] {
  const openFiles = normalizedPaths(project, candidates);
  if (!openFiles.includes(project.activeFile)) {
    if (openFiles.length === MAX_OPEN_FILES) openFiles.pop();
    openFiles.push(project.activeFile);
  }
  return openFiles;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizedEditorGroups(
  project: WorkbenchProjectState,
  value: unknown,
  fallbackOpenFiles: readonly string[],
): WorkbenchEditorGroupLayout | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const { primaryTabs, primaryFile, secondaryTabs, secondaryFile } = record;
  if (
    !Array.isArray(primaryTabs) ||
    !Array.isArray(secondaryTabs) ||
    primaryTabs.length + secondaryTabs.length > MAX_OPEN_FILES ||
    typeof primaryFile !== 'string' ||
    (secondaryFile !== undefined && typeof secondaryFile !== 'string')
  ) {
    return undefined;
  }

  let normalizedPrimaryTabs = normalizedPaths(project, primaryTabs);
  const normalizedSecondaryTabs = normalizedPaths(project, secondaryTabs).filter(
    (path) => !normalizedPrimaryTabs.includes(path),
  );
  for (const path of fallbackOpenFiles) {
    if (
      normalizedPrimaryTabs.length + normalizedSecondaryTabs.length < MAX_OPEN_FILES &&
      !normalizedPrimaryTabs.includes(path) &&
      !normalizedSecondaryTabs.includes(path)
    ) {
      normalizedPrimaryTabs.push(path);
    }
  }

  const activeFile = project.activeFile;
  if (!normalizedPrimaryTabs.includes(activeFile)) {
    const activeIndex = normalizedSecondaryTabs.indexOf(activeFile);
    if (activeIndex >= 0) normalizedSecondaryTabs.splice(activeIndex, 1);
    else if (normalizedPrimaryTabs.length + normalizedSecondaryTabs.length >= MAX_OPEN_FILES) {
      if (normalizedSecondaryTabs.length > 0) normalizedSecondaryTabs.pop();
      else normalizedPrimaryTabs.pop();
    }
    normalizedPrimaryTabs.push(activeFile);
  }
  if (normalizedPrimaryTabs.length === 0) normalizedPrimaryTabs = [activeFile];

  let selectedSecondary: string | undefined;
  if (normalizedSecondaryTabs.length > 0) {
    if (typeof secondaryFile !== 'string') {
      selectedSecondary = normalizedSecondaryTabs.at(-1);
    } else if (normalizedSecondaryTabs.includes(secondaryFile)) {
      selectedSecondary = secondaryFile;
    } else {
      const previousIndex = secondaryTabs.indexOf(secondaryFile);
      const survivors = new Set(normalizedSecondaryTabs);
      const survives = (path: unknown): path is string =>
        typeof path === 'string' && survivors.has(path);
      selectedSecondary =
        secondaryTabs.slice(previousIndex + 1).find(survives) ??
        secondaryTabs.slice(0, Math.max(0, previousIndex)).findLast(survives) ??
        normalizedSecondaryTabs[0];
    }
  }

  return {
    primaryTabs: normalizedPrimaryTabs,
    primaryFile: activeFile,
    secondaryTabs: normalizedSecondaryTabs,
    secondaryFile: selectedSecondary,
  };
}

function openFilesFromGroups(layout: WorkbenchEditorGroupLayout): string[] {
  return [...layout.primaryTabs, ...layout.secondaryTabs];
}

function writeRecord(storage: WorkbenchOpenFilesStorage, value: object): boolean {
  const serialized = JSON.stringify(value);
  if (serialized.length > MAX_STORED_CHARS) return false;
  try {
    if (storage.getItem(WORKBENCH_OPEN_FILES_KEY) === serialized) return true;
    storage.setItem(WORKBENCH_OPEN_FILES_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function loadWorkbenchOpenFileState(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
): WorkbenchOpenFileState {
  const fallback = (): WorkbenchOpenFileState => ({
    openFiles: [project.activeFile],
    editorGroups: undefined,
  });
  if (storage === undefined) return fallback();

  let serialized: string | null;
  try {
    serialized = storage.getItem(WORKBENCH_OPEN_FILES_KEY);
  } catch {
    return fallback();
  }
  if (serialized === null || serialized.length > MAX_STORED_CHARS) return fallback();

  try {
    const parsed: unknown = JSON.parse(serialized);
    const record = asRecord(parsed);
    if (
      record === undefined ||
      record.scope !== workbenchOpenFilesScope(project) ||
      !Array.isArray(record.openFiles) ||
      record.openFiles.length > MAX_OPEN_FILES
    ) {
      return fallback();
    }

    const openFiles = normalizedOpenFiles(project, record.openFiles);
    if (record.version === 1) return { openFiles, editorGroups: undefined };
    if (record.version !== 2) return fallback();

    const editorGroups = normalizedEditorGroups(project, record.editorGroups, openFiles);
    return editorGroups === undefined
      ? { openFiles, editorGroups: undefined }
      : { openFiles: openFilesFromGroups(editorGroups), editorGroups };
  } catch {
    return fallback();
  }
}

export function loadWorkbenchOpenFiles(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
): readonly string[] {
  return loadWorkbenchOpenFileState(storage, project).openFiles;
}

export function saveWorkbenchOpenFiles(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
  openFiles: readonly string[],
): boolean {
  if (storage === undefined || openFiles.length > MAX_OPEN_FILES) return false;
  const stored: StoredWorkbenchOpenFilesV1 = {
    version: 1,
    scope: workbenchOpenFilesScope(project),
    openFiles: normalizedOpenFiles(project, openFiles),
  };
  return writeRecord(storage, stored);
}

export function saveWorkbenchOpenFileState(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
  groups: WorkbenchEditorGroupsState,
): boolean {
  if (
    storage === undefined ||
    groups.primaryTabs.length + groups.secondaryTabs.length > MAX_OPEN_FILES
  ) {
    return false;
  }
  const layout = normalizedEditorGroups(
    project,
    {
      primaryTabs: groups.primaryTabs,
      primaryFile: project.activeFile,
      secondaryTabs: groups.secondaryTabs,
      secondaryFile: groups.secondaryFile,
    },
    [],
  );
  if (layout === undefined) return false;
  const stored: StoredWorkbenchOpenFilesV2 = {
    version: 2,
    scope: workbenchOpenFilesScope(project),
    openFiles: openFilesFromGroups(layout),
    editorGroups: {
      primaryTabs: layout.primaryTabs,
      primaryFile: project.activeFile,
      secondaryTabs: layout.secondaryTabs,
      secondaryFile: layout.secondaryFile,
    },
  };
  return writeRecord(storage, stored);
}

export function persistWorkbenchOpenFilesForSavedProject(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
  openFiles: readonly string[],
  projectSaved: boolean,
): boolean {
  if (!projectSaved) return false;
  return saveWorkbenchOpenFiles(storage, project, openFiles);
}

export function persistWorkbenchOpenFileStateForSavedProject(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
  groups: WorkbenchEditorGroupsState,
  projectSaved: boolean,
): boolean {
  if (!projectSaved) return false;
  return saveWorkbenchOpenFileState(storage, project, groups);
}

export function resetWorkbenchOpenFiles(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
): readonly string[] {
  const openFiles = [project.activeFile];
  saveWorkbenchOpenFiles(storage, project, openFiles);
  return openFiles;
}

export function renameWorkbenchOpenFileTab(
  openFiles: readonly string[],
  oldPath: string,
  newPath: string,
): readonly string[] {
  return openFiles.map((path) => (path === oldPath ? newPath : path));
}

export function closeWorkbenchOpenFileTab(
  openFiles: readonly string[],
  path: string,
  activeFile: string,
): { readonly openFiles: readonly string[]; readonly activeFile: string } {
  const index = openFiles.indexOf(path);
  if (index < 0 || openFiles.length < 2) return { openFiles, activeFile };

  const remaining = openFiles.filter((candidate) => candidate !== path);
  const nextActiveFile =
    activeFile === path ? (openFiles[index + 1] ?? openFiles[index - 1]!) : activeFile;
  return { openFiles: remaining, activeFile: nextActiveFile };
}
