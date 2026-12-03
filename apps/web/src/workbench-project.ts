import {
  normalizeSourceProjectSnapshot,
  resolveSourceProjectImportTarget,
  sourceProjectLimits,
  type SourceProjectModuleReference,
  type SourceProjectSnapshot,
} from '@comblang/language';

import { loadSourceDraft, type SourceDraftStorage } from './source-draft.js';
import { loadTestDraft } from './test-draft.js';

export const WORKBENCH_PROJECT_KEY = 'comblang.workbench-project.v1';
export const DEFAULT_CIRCUIT_PATH = 'main.factorio.ts';
export const DEFAULT_TEST_PATH = 'circuit.test.ts';
export const WORKBENCH_PROJECT_DOCUMENT_FORMAT = 'comblang.workbench-project/v1';
export const WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES = 64 * 1024 * 1024;

export interface WorkbenchProjectState {
  readonly snapshot: SourceProjectSnapshot;
  readonly activeFile: string;
  readonly folders?: readonly string[];
}

function validFolder(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 512 &&
    !/[\\:\u0000-\u001f\u2028\u2029]/.test(path) &&
    path.split('/').every((part) => part.trim() === part && !['', '.', '..'].includes(part))
  );
}

function folderMetadata(
  snapshot: SourceProjectSnapshot,
  folders: unknown,
): Pick<WorkbenchProjectState, 'folders'> | undefined {
  if (folders === undefined) return {};
  if (
    !Array.isArray(folders) ||
    folders.length > sourceProjectLimits.files ||
    !folders.every(validFolder)
  )
    return undefined;
  const paths = [...new Set(folders)];
  const files = new Set(snapshot.files.map(({ path }) => path));
  for (const path of paths) {
    const segments = path.split('/');
    if (segments.some((_, index) => files.has(segments.slice(0, index + 1).join('/'))))
      return undefined;
  }
  return paths.length === 0 ? {} : { folders: Object.freeze(paths) };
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
  | {
      readonly ok: true;
      readonly project: WorkbenchProjectState;
      readonly warnings?: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

export type WorkbenchProjectDocumentResult =
  | { readonly ok: true; readonly project: WorkbenchProjectState }
  | { readonly ok: false; readonly message: string };

export type SerializedWorkbenchProjectDocumentResult =
  | { readonly ok: true; readonly project: WorkbenchProjectState; readonly text: string }
  | { readonly ok: false; readonly message: string };

export type WorkbenchProjectImportCommit =
  | { readonly status: 'stale' }
  | { readonly status: 'invalid'; readonly message: string }
  | {
      readonly status: 'applied';
      readonly project: WorkbenchProjectState;
      readonly saved: boolean;
    };

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function serializeWorkbenchProjectDocument(
  project: WorkbenchProjectState,
): SerializedWorkbenchProjectDocumentResult {
  const validated = createWorkbenchProject(project.snapshot, project.activeFile, project.folders);
  if (!validated.ok) return validated;
  const text = JSON.stringify({
    format: WORKBENCH_PROJECT_DOCUMENT_FORMAT,
    snapshot: validated.project.snapshot,
    activeFile: validated.project.activeFile,
    folders: validated.project.folders,
  });
  if (utf8ByteLength(text) > WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES)
    return { ok: false, message: 'Project document exceeds the import/export size limit.' };
  return { ok: true, project: validated.project, text };
}

export function parseWorkbenchProjectDocument(text: string): WorkbenchProjectDocumentResult {
  if (utf8ByteLength(text) > WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES)
    return { ok: false, message: 'Project document exceeds the import size limit.' };
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, message: 'Project document is not valid JSON.' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, message: 'Project document must be an object.' };
  const document = value as Record<string, unknown>;
  if (document.format !== WORKBENCH_PROJECT_DOCUMENT_FORMAT)
    return {
      ok: false,
      message: `Unsupported project format; expected ${WORKBENCH_PROJECT_DOCUMENT_FORMAT}.`,
    };
  const normalized = normalizeSourceProjectSnapshot(document.snapshot);
  if (normalized.snapshot === undefined)
    return {
      ok: false,
      message: normalized.diagnostics.map(({ message }) => message).join(' '),
    };
  if (document.activeFile !== undefined && typeof document.activeFile !== 'string')
    return { ok: false, message: 'activeFile must be a project-relative TypeScript path.' };
  return createWorkbenchProject(
    normalized.snapshot,
    (document.activeFile as string | undefined) ?? normalized.snapshot.circuitEntry,
    document.folders,
  );
}

/** Commits only the candidate prepared against the still-current project snapshot. */
export function commitWorkbenchProjectImport(
  storage: WorkbenchProjectStorage | undefined,
  current: WorkbenchProjectState,
  expectedCurrent: WorkbenchProjectState,
  candidate: WorkbenchProjectState,
  writable: boolean,
): WorkbenchProjectImportCommit {
  if (current !== expectedCurrent) return { status: 'stale' };
  const validated = createWorkbenchProject(
    candidate.snapshot,
    candidate.activeFile,
    candidate.folders,
  );
  if (!validated.ok) return { status: 'invalid', message: validated.message };
  const saved = writable && saveWorkbenchProject(storage, validated.project);
  return { status: 'applied', project: validated.project, saved };
}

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
  const folders = folderMetadata(normalized.snapshot, record.folders);
  return folders === undefined
    ? undefined
    : Object.freeze({ snapshot: normalized.snapshot, activeFile, ...folders });
}

export function createWorkbenchProject(
  snapshot: SourceProjectSnapshot,
  activeFile = snapshot.circuitEntry,
  folders?: unknown,
): WorkbenchProjectUpdate {
  const normalized = normalizeSourceProjectSnapshot(snapshot);
  if (normalized.snapshot === undefined)
    return { ok: false, message: normalized.diagnostics.map(({ message }) => message).join(' ') };
  if (!normalized.snapshot.files.some(({ path }) => path === activeFile))
    return {
      ok: false,
      message: `Active file ${JSON.stringify(activeFile)} is not in the project.`,
    };
  const metadata = folderMetadata(normalized.snapshot, folders);
  return metadata === undefined
    ? { ok: false, message: 'Folder paths are invalid or conflict with a project file.' }
    : {
        ok: true,
        project: Object.freeze({ snapshot: normalized.snapshot, activeFile, ...metadata }),
      };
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
  const metadata = folderMetadata(normalized.snapshot, project.folders);
  return metadata === undefined
    ? { ok: false, message: 'A project file conflicts with a folder.' }
    : {
        ok: true,
        project: Object.freeze({
          snapshot: normalized.snapshot,
          activeFile: nextActive,
          ...metadata,
        }),
      };
}

export interface WorkbenchProjectImportRequest {
  readonly id: number;
  readonly expectedProject: WorkbenchProjectState;
}

export interface WorkbenchProjectImportFile {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type WorkbenchProjectImportRead =
  | { readonly status: 'obsolete' }
  | { readonly status: 'invalid'; readonly message: string }
  | { readonly status: 'ready'; readonly project: WorkbenchProjectState };

/** Tracks which asynchronous file selection is still allowed to prepare a preview. */
export class WorkbenchProjectImportRequestGate {
  private nextId = 0;
  private activeRequest: WorkbenchProjectImportRequest | undefined;

  begin(expectedProject: WorkbenchProjectState): WorkbenchProjectImportRequest {
    const request = Object.freeze({ id: ++this.nextId, expectedProject });
    this.activeRequest = request;
    return request;
  }

  isCurrent(
    request: WorkbenchProjectImportRequest,
    currentProject: WorkbenchProjectState,
  ): boolean {
    return this.activeRequest === request && request.expectedProject === currentProject;
  }

  invalidate(): void {
    this.activeRequest = undefined;
    this.nextId += 1;
  }
}

/** Reads and validates an import only while its selection and project revision remain current. */
export async function readWorkbenchProjectImportFile(
  file: WorkbenchProjectImportFile,
  gate: WorkbenchProjectImportRequestGate,
  request: WorkbenchProjectImportRequest,
  currentProject: () => WorkbenchProjectState,
): Promise<WorkbenchProjectImportRead> {
  const isCurrent = (): boolean => gate.isCurrent(request, currentProject());
  if (!isCurrent()) return { status: 'obsolete' };
  if (file.size > WORKBENCH_PROJECT_DOCUMENT_MAX_BYTES)
    return { status: 'invalid', message: 'Project file exceeds the import size limit.' };

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return isCurrent()
      ? { status: 'invalid', message: 'Project file could not be read.' }
      : { status: 'obsolete' };
  }
  if (!isCurrent()) return { status: 'obsolete' };

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return isCurrent()
      ? { status: 'invalid', message: 'Project file is not valid UTF-8.' }
      : { status: 'obsolete' };
  }
  if (!isCurrent()) return { status: 'obsolete' };

  const parsed = parseWorkbenchProjectDocument(text);
  if (!isCurrent()) return { status: 'obsolete' };
  return parsed.ok
    ? { status: 'ready', project: parsed.project }
    : { status: 'invalid', message: parsed.message };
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
      ...project,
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

export function addWorkbenchProjectFolder(
  project: WorkbenchProjectState,
  path: string,
): WorkbenchProjectUpdate {
  if (!validFolder(path))
    return { ok: false, message: 'Enter a valid project-relative folder path.' };
  if (
    project.folders?.some((folder) => folder === path || folder.startsWith(`${path}/`)) ||
    project.snapshot.files.some((file) => file.path.startsWith(`${path}/`))
  )
    return { ok: false, message: `Folder ${JSON.stringify(path)} already exists.` };
  const metadata = folderMetadata(project.snapshot, [...(project.folders ?? []), path]);
  return metadata === undefined
    ? { ok: false, message: 'Folder limit reached or the path conflicts with a project file.' }
    : { ok: true, project: Object.freeze({ ...project, ...metadata }) };
}

function relativeSpecifier(importerPath: string, targetPath: string): string {
  const importer = importerPath.split('/').slice(0, -1);
  const target = targetPath.split('/');
  let common = 0;
  while (common < importer.length && importer[common] === target[common]) common += 1;
  const parts = [
    ...Array.from({ length: importer.length - common }, () => '..'),
    ...target.slice(common),
  ];
  const path = parts.join('/');
  return path.startsWith('../') ? path : `./${path}`;
}

function escapeModuleSpecifier(specifier: string, quote: string): string {
  return specifier.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
}

export function renameWorkbenchProjectFile(
  project: WorkbenchProjectState,
  oldPath: string,
  requestedPath: string,
  references: readonly SourceProjectModuleReference[] = [],
): WorkbenchProjectUpdate {
  const fileIndex = project.snapshot.files.findIndex((file) => file.path === oldPath);
  if (fileIndex < 0)
    return { ok: false, message: `Project file ${JSON.stringify(oldPath)} does not exist.` };
  const original = project.snapshot.files[fileIndex];
  if (original === undefined) return { ok: false, message: 'Project file could not be found.' };
  const proposedSnapshot = normalizeSourceProjectSnapshot({
    ...project.snapshot,
    files: project.snapshot.files.map((file) =>
      file.path === oldPath ? { ...file, path: requestedPath } : file,
    ),
    circuitEntry:
      project.snapshot.circuitEntry === oldPath ? requestedPath : project.snapshot.circuitEntry,
    ...(project.snapshot.testEntry === oldPath ? { testEntry: requestedPath } : {}),
  });
  if (proposedSnapshot.snapshot === undefined)
    return {
      ok: false,
      message: proposedSnapshot.diagnostics.map(({ message }) => message).join(' '),
    };
  const newPath = proposedSnapshot.snapshot.files[fileIndex]?.path;
  if (newPath === undefined)
    return { ok: false, message: 'Renamed project path could not be resolved.' };
  if (newPath === oldPath) return { ok: true, project };
  const proposed = createWorkbenchProject(
    proposedSnapshot.snapshot,
    project.activeFile === oldPath ? newPath : project.activeFile,
    project.folders,
  );
  if (!proposed.ok) return proposed;
  const originalFiles = new Map(project.snapshot.files.map((file) => [file.path, file]));
  const replacements = new Map<string, { start: number; end: number; text: string }[]>();
  const warnings = new Set<string>();
  for (const reference of references) {
    const importerMoves = reference.importerPath === oldPath;
    const targetMoves = reference.targetPath === oldPath;
    const relative =
      reference.specifier?.startsWith('./') || reference.specifier?.startsWith('../');
    const affected =
      targetMoves || (importerMoves && (relative || reference.specifier === undefined));
    if (!affected) continue;
    if (
      !reference.safelyRewritable ||
      reference.specifierStart === undefined ||
      reference.specifierEnd === undefined ||
      reference.targetPath === undefined
    ) {
      warnings.add(
        `${reference.importerPath}: ${reference.kind}${reference.specifier === undefined ? '' : ` ${JSON.stringify(reference.specifier)}`} cannot be safely rewritten.`,
      );
      continue;
    }
    const importerPath = importerMoves ? newPath : reference.importerPath;
    const targetPath = targetMoves ? newPath : reference.targetPath;
    const nextSpecifier = relativeSpecifier(importerPath, targetPath);
    if (resolveSourceProjectImportTarget(importerPath, nextSpecifier) !== targetPath)
      return {
        ok: false,
        message: `Cannot rename referenced file to ${JSON.stringify(newPath)}: generated import ${JSON.stringify(nextSpecifier)} from ${JSON.stringify(importerPath)} cannot resolve to the intended target with supported import rules.`,
      };
    const quote =
      originalFiles.get(reference.importerPath)?.text[reference.specifierStart - 1] ?? "'";
    const replacement = {
      start: reference.specifierStart,
      end: reference.specifierEnd,
      text: escapeModuleSpecifier(nextSpecifier, quote),
    };
    const list = replacements.get(reference.importerPath) ?? [];
    list.push(replacement);
    replacements.set(reference.importerPath, list);
  }
  const files = proposed.project.snapshot.files.map((file) => {
    const sourcePath = file.path === newPath ? oldPath : file.path;
    const changes = replacements.get(sourcePath);
    if (changes === undefined) return file;
    let text = file.text;
    for (const change of changes.sort((a, b) => b.start - a.start))
      text = `${text.slice(0, change.start)}${change.text}${text.slice(change.end)}`;
    return { ...file, text };
  });
  const updated = createWorkbenchProject(
    { ...proposed.project.snapshot, files },
    proposed.project.activeFile,
    project.folders,
  );
  return updated.ok
    ? { ...updated, ...(warnings.size > 0 ? { warnings: [...warnings] } : {}) }
    : updated;
}

export function removeWorkbenchProjectFile(
  project: WorkbenchProjectState,
  path: string,
): WorkbenchProjectUpdate {
  if (!project.snapshot.files.some((file) => file.path === path))
    return { ok: false, message: `Project file ${JSON.stringify(path)} does not exist.` };
  if (project.snapshot.circuitEntry === path)
    return { ok: false, message: 'Choose another circuit entry before removing this file.' };
  const { testEntry: _testEntry, ...snapshot } = project.snapshot;
  const nextSnapshot = {
    ...snapshot,
    files: project.snapshot.files.filter((file) => file.path !== path),
    ...(project.snapshot.testEntry === path
      ? {}
      : project.snapshot.testEntry === undefined
        ? {}
        : { testEntry: project.snapshot.testEntry }),
  };
  return updateSnapshot(
    project,
    nextSnapshot,
    project.activeFile === path ? project.snapshot.circuitEntry : project.activeFile,
  );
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
      JSON.stringify({
        snapshot: normalized.snapshot,
        activeFile: project.activeFile,
        folders: project.folders,
      }),
    );
    return true;
  } catch {
    return false;
  }
}
