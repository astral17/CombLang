export type WorkbenchEditorGroupId = 'primary' | 'secondary';

export interface WorkbenchEditorGroupsState {
  readonly primaryFile: string;
  readonly secondaryFile: string | undefined;
  readonly focusedGroup: WorkbenchEditorGroupId;
}

export interface WorkbenchEditorBinding {
  readonly filePath: string | undefined;
  readonly generation: number;
}

export function workbenchEditorGroupForPath(
  state: WorkbenchEditorGroupsState,
  path: string,
): WorkbenchEditorGroupId | undefined {
  if (state.primaryFile === path) return 'primary';
  if (state.secondaryFile === path) return 'secondary';
  return undefined;
}

export function workbenchEditorBindingMatches(
  binding: WorkbenchEditorBinding,
  current: WorkbenchEditorBinding,
): boolean {
  return binding.filePath === current.filePath && binding.generation === current.generation;
}

export function workbenchEditorBindingOwnsFile(
  binding: WorkbenchEditorBinding,
  current: WorkbenchEditorBinding,
  filePath: string | undefined,
): boolean {
  return (
    filePath !== undefined &&
    binding.filePath === filePath &&
    workbenchEditorBindingMatches(binding, current)
  );
}

export function createWorkbenchEditorGroups(primaryFile: string): WorkbenchEditorGroupsState {
  return { primaryFile, secondaryFile: undefined, focusedGroup: 'primary' };
}

export function requestWorkbenchEditorFile(
  state: WorkbenchEditorGroupsState,
  path: string,
  requestedGroup: WorkbenchEditorGroupId,
): WorkbenchEditorGroupsState {
  if (path === state.primaryFile)
    return state.focusedGroup === 'primary' ? state : { ...state, focusedGroup: 'primary' };
  if (path === state.secondaryFile)
    return state.focusedGroup === 'secondary' ? state : { ...state, focusedGroup: 'secondary' };
  return requestedGroup === 'secondary'
    ? { ...state, secondaryFile: path, focusedGroup: 'secondary' }
    : { ...state, primaryFile: path, focusedGroup: 'primary' };
}

export function focusWorkbenchEditorGroup(
  state: WorkbenchEditorGroupsState,
  group: WorkbenchEditorGroupId,
): WorkbenchEditorGroupsState {
  const focusedGroup =
    group === 'secondary' && state.secondaryFile === undefined ? 'primary' : group;
  return focusedGroup === state.focusedGroup ? state : { ...state, focusedGroup };
}

export function closeWorkbenchSecondaryEditor(
  state: WorkbenchEditorGroupsState,
): WorkbenchEditorGroupsState {
  return state.secondaryFile === undefined && state.focusedGroup === 'primary'
    ? state
    : { ...state, secondaryFile: undefined, focusedGroup: 'primary' };
}

export function renameWorkbenchEditorGroupFile(
  state: WorkbenchEditorGroupsState,
  oldPath: string,
  newPath: string,
): WorkbenchEditorGroupsState {
  const primaryFile = state.primaryFile === oldPath ? newPath : state.primaryFile;
  const secondaryFile = state.secondaryFile === oldPath ? newPath : state.secondaryFile;
  return primaryFile === state.primaryFile && secondaryFile === state.secondaryFile
    ? state
    : { ...state, primaryFile, secondaryFile };
}

export function reconcileWorkbenchEditorGroups(
  state: WorkbenchEditorGroupsState,
  projectFiles: readonly string[],
  projectActiveFile: string,
): WorkbenchEditorGroupsState {
  const known = new Set(projectFiles);
  const primaryFile = known.has(state.primaryFile) ? state.primaryFile : projectActiveFile;
  const secondaryFile =
    state.secondaryFile !== undefined &&
    state.secondaryFile !== primaryFile &&
    known.has(state.secondaryFile)
      ? state.secondaryFile
      : undefined;
  const focusedGroup = secondaryFile === undefined ? 'primary' : state.focusedGroup;
  return primaryFile === state.primaryFile &&
    secondaryFile === state.secondaryFile &&
    focusedGroup === state.focusedGroup
    ? state
    : { primaryFile, secondaryFile, focusedGroup };
}

export function collapseWorkbenchEditorGroupsToFile(state: WorkbenchEditorGroupsState): {
  readonly state: WorkbenchEditorGroupsState;
  readonly activeFile: string;
} {
  const activeFile =
    state.focusedGroup === 'secondary' && state.secondaryFile !== undefined
      ? state.secondaryFile
      : state.primaryFile;
  return { state: createWorkbenchEditorGroups(activeFile), activeFile };
}
