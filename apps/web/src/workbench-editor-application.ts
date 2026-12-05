import {
  setWorkbenchActiveFile,
  addWorkbenchProjectFile,
  editWorkbenchProjectFile,
  serializeWorkbenchProjectDocument,
  type WorkbenchProjectState,
} from './workbench-project.js';
import {
  moveWorkbenchEditorFileToGroup,
  requestWorkbenchEditorFile,
  type WorkbenchEditorGroupId,
  type WorkbenchEditorGroupsState,
} from './workbench-editor-groups.js';

export type WorkbenchEditorMountKind = 'source' | 'tests' | 'secondary';

export interface WorkbenchEditorMountDraft {
  readonly kind: WorkbenchEditorMountKind;
  readonly path: string;
  readonly text: string;
  readonly selection: { readonly anchor: number; readonly head: number };
}

export interface WorkbenchEditorApplicationState {
  readonly project: WorkbenchProjectState;
  readonly groups: WorkbenchEditorGroupsState;
  readonly mounts: readonly WorkbenchEditorMountDraft[];
}

export type WorkbenchEditorApplicationResult =
  | {
      readonly ok: true;
      readonly state: WorkbenchEditorApplicationState;
      readonly owner: WorkbenchEditorMountDraft | undefined;
    }
  | { readonly ok: false; readonly message: string };

function uniqueMountsByPath(
  mounts: readonly WorkbenchEditorMountDraft[],
): Map<string, WorkbenchEditorMountDraft> | undefined {
  const result = new Map<string, WorkbenchEditorMountDraft>();
  for (const mount of mounts) {
    if (result.has(mount.path)) return undefined;
    result.set(mount.path, mount);
  }
  return result;
}

export function replaceWorkbenchEditorApplicationFile(
  state: WorkbenchEditorApplicationState,
  path: string,
  text: string,
): WorkbenchEditorApplicationResult {
  const mounts = uniqueMountsByPath(state.mounts);
  if (mounts === undefined)
    return { ok: false, message: 'A project file has more than one mounted editor owner.' };
  const materialized = materializeWorkbenchEditorApplication(state);
  if (!materialized.ok) return materialized;
  const update = editWorkbenchProjectFile(materialized.project, path, text);
  if (!update.ok) return update;
  const owner = mounts.get(path);
  const nextOwner = owner === undefined ? undefined : { ...owner, text };
  return {
    ok: true,
    state: {
      project: update.project,
      groups: state.groups,
      mounts: state.mounts.map((mount) => (mount.path === path ? nextOwner! : mount)),
    },
    owner: nextOwner,
  };
}

function sourceMountPath(project: WorkbenchProjectState): string {
  return project.activeFile === project.snapshot.testEntry
    ? project.snapshot.circuitEntry
    : project.activeFile;
}

function snapshotText(project: WorkbenchProjectState, path: string): string {
  return project.snapshot.files.find((file) => file.path === path)?.text ?? '';
}

function rebindMountsFromSnapshot(
  project: WorkbenchProjectState,
  groups: WorkbenchEditorGroupsState,
  previous: readonly WorkbenchEditorMountDraft[],
): readonly WorkbenchEditorMountDraft[] | undefined {
  const previousByPath = uniqueMountsByPath(previous);
  if (previousByPath === undefined) return undefined;
  const paths: readonly [WorkbenchEditorMountKind, string | undefined][] = [
    ['source', sourceMountPath(project)],
    ['tests', project.snapshot.testEntry],
    ['secondary', groups.secondaryFile],
  ];
  const seen = new Set<string>();
  const next: WorkbenchEditorMountDraft[] = [];
  for (const [kind, path] of paths) {
    if (path === undefined || seen.has(path)) continue;
    seen.add(path);
    const previousMount = previousByPath.get(path);
    next.push({
      kind,
      path,
      text: previousMount?.text ?? snapshotText(project, path),
      selection: previousMount?.selection ?? { anchor: 0, head: 0 },
    });
  }
  return next;
}

export function createWorkbenchEditorApplicationFile(
  state: WorkbenchEditorApplicationState,
  path: string,
): WorkbenchEditorApplicationResult {
  const materialized = materializeWorkbenchEditorApplication(state);
  if (!materialized.ok) return materialized;
  const update = addWorkbenchProjectFile(materialized.project, path);
  if (!update.ok) return update;
  const groups = requestWorkbenchEditorFile(state.groups, update.project.activeFile, 'primary');
  const mounts = rebindMountsFromSnapshot(update.project, groups, state.mounts);
  if (mounts === undefined)
    return { ok: false, message: 'A project file has more than one mounted editor owner.' };
  return {
    ok: true,
    state: { project: update.project, groups, mounts },
    owner: mounts.find((mount) => mount.path === update.project.activeFile),
  };
}

export function moveWorkbenchEditorApplicationFile(
  state: WorkbenchEditorApplicationState,
  path: string,
  targetGroup: WorkbenchEditorGroupId,
): WorkbenchEditorApplicationResult {
  const materialized = materializeWorkbenchEditorApplication(state);
  if (!materialized.ok) return materialized;

  const groups = moveWorkbenchEditorFileToGroup(state.groups, path, targetGroup);
  const activeUpdate =
    groups.primaryFile === materialized.project.activeFile
      ? undefined
      : setWorkbenchActiveFile(materialized.project, groups.primaryFile);
  if (activeUpdate !== undefined && !activeUpdate.ok) return activeUpdate;
  const project = activeUpdate?.ok ? activeUpdate.project : materialized.project;
  const mounts = rebindMountsFromSnapshot(project, groups, state.mounts);
  if (mounts === undefined)
    return { ok: false, message: 'A project file has more than one mounted editor owner.' };
  return {
    ok: true,
    state: { project, groups, mounts },
    owner: mounts.find((mount) => mount.path === path),
  };
}

export function selectWorkbenchEditorApplicationFile(
  state: WorkbenchEditorApplicationState,
  path: string,
  requestedGroup: WorkbenchEditorGroupId,
): WorkbenchEditorApplicationResult {
  const materialized = materializeWorkbenchEditorApplication(state);
  if (!materialized.ok) return materialized;

  const groups = requestWorkbenchEditorFile(state.groups, path, requestedGroup);
  const activeUpdate =
    groups.primaryFile === materialized.project.activeFile
      ? undefined
      : setWorkbenchActiveFile(materialized.project, groups.primaryFile);
  if (activeUpdate !== undefined && !activeUpdate.ok) return activeUpdate;
  const project = activeUpdate?.ok ? activeUpdate.project : materialized.project;
  const mounts = rebindMountsFromSnapshot(project, groups, state.mounts);
  if (mounts === undefined)
    return { ok: false, message: 'A project file has more than one mounted editor owner.' };
  return {
    ok: true,
    state: { project, groups, mounts },
    owner: mounts.find((mount) => mount.path === path),
  };
}

export function materializeWorkbenchEditorApplication(
  state: WorkbenchEditorApplicationState,
):
  | { readonly ok: true; readonly project: WorkbenchProjectState }
  | { readonly ok: false; readonly message: string } {
  const mounts = uniqueMountsByPath(state.mounts);
  if (mounts === undefined)
    return { ok: false, message: 'A project file has more than one mounted editor owner.' };
  let project = state.project;
  for (const mount of mounts.values()) {
    const update = editWorkbenchProjectFile(project, mount.path, mount.text);
    if (!update.ok) return update;
    project = update.project;
  }
  return { ok: true, project };
}

export function serializeWorkbenchEditorApplication(
  state: WorkbenchEditorApplicationState,
): ReturnType<typeof serializeWorkbenchProjectDocument> {
  const materialized = materializeWorkbenchEditorApplication(state);
  return materialized.ok ? serializeWorkbenchProjectDocument(materialized.project) : materialized;
}
