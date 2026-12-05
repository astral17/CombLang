import type { WorkbenchProjectState } from './workbench-project.js';

export const WORKBENCH_OPEN_FILES_KEY = 'comblang.workbench-open-files.v1';

const MAX_STORED_CHARS = 140_000;
const MAX_OPEN_FILES = 256;
const MAX_PROJECT_PATH_LENGTH = 512;

export interface WorkbenchOpenFilesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredWorkbenchOpenFiles {
  readonly version: 1;
  readonly scope: string;
  readonly openFiles: readonly string[];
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

function normalizedOpenFiles(
  project: WorkbenchProjectState,
  candidates: readonly unknown[],
): string[] {
  const knownPaths = new Set(project.snapshot.files.map(({ path }) => path));
  const openFiles: string[] = [];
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
    openFiles.push(candidate);
    if (openFiles.length === MAX_OPEN_FILES) break;
  }
  if (knownPaths.has(project.activeFile) && !seen.has(project.activeFile)) {
    openFiles.push(project.activeFile);
  }
  return openFiles.length === 0 ? [project.snapshot.circuitEntry] : openFiles;
}

export function loadWorkbenchOpenFiles(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
): readonly string[] {
  if (storage === undefined) return [project.activeFile];

  let serialized: string | null;
  try {
    serialized = storage.getItem(WORKBENCH_OPEN_FILES_KEY);
  } catch {
    return [project.activeFile];
  }
  if (serialized === null || serialized.length > MAX_STORED_CHARS) return [project.activeFile];

  try {
    const stored: unknown = JSON.parse(serialized);
    if (
      typeof stored !== 'object' ||
      stored === null ||
      Array.isArray(stored) ||
      (stored as Partial<StoredWorkbenchOpenFiles>).version !== 1 ||
      (stored as Partial<StoredWorkbenchOpenFiles>).scope !== workbenchOpenFilesScope(project) ||
      !Array.isArray((stored as Partial<StoredWorkbenchOpenFiles>).openFiles) ||
      (stored as Partial<StoredWorkbenchOpenFiles>).openFiles!.length > MAX_OPEN_FILES
    ) {
      return [project.activeFile];
    }
    return normalizedOpenFiles(project, (stored as StoredWorkbenchOpenFiles).openFiles);
  } catch {
    return [project.activeFile];
  }
}

export function saveWorkbenchOpenFiles(
  storage: WorkbenchOpenFilesStorage | undefined,
  project: WorkbenchProjectState,
  openFiles: readonly string[],
): boolean {
  if (storage === undefined || openFiles.length > MAX_OPEN_FILES) return false;
  const stored: StoredWorkbenchOpenFiles = {
    version: 1,
    scope: workbenchOpenFilesScope(project),
    openFiles: normalizedOpenFiles(project, openFiles),
  };
  const serialized = JSON.stringify(stored);
  if (serialized.length > MAX_STORED_CHARS) return false;
  try {
    if (storage.getItem(WORKBENCH_OPEN_FILES_KEY) === serialized) return true;
    storage.setItem(WORKBENCH_OPEN_FILES_KEY, serialized);
    return true;
  } catch {
    return false;
  }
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
