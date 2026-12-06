export type WorkbenchEditorGroupId = 'primary' | 'secondary';

export interface WorkbenchEditorGroupsState {
  readonly primaryTabs: readonly string[];
  readonly primaryFile: string;
  readonly secondaryTabs: readonly string[];
  readonly secondaryFile: string | undefined;
  readonly focusedGroup: WorkbenchEditorGroupId;
}

export interface WorkbenchEditorGroupLayout {
  readonly primaryTabs: readonly string[];
  readonly primaryFile: string;
  readonly secondaryTabs: readonly string[];
  readonly secondaryFile: string | undefined;
}

export interface WorkbenchEditorBinding {
  readonly filePath: string | undefined;
  readonly generation: number;
}

function unique(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

function selectionAfterRemoval(
  previousTabs: readonly string[],
  previousSelection: string | undefined,
  remainingTabs: readonly string[],
): string | undefined {
  if (remainingTabs.length === 0) return undefined;
  if (previousSelection !== undefined && remainingTabs.includes(previousSelection))
    return previousSelection;
  const index = previousTabs.indexOf(previousSelection ?? '');
  return remainingTabs[index] ?? remainingTabs[index - 1] ?? remainingTabs[0];
}

export function workbenchEditorGroupForPath(
  state: WorkbenchEditorGroupsState,
  path: string,
): WorkbenchEditorGroupId | undefined {
  if (state.primaryTabs.includes(path)) return 'primary';
  if (state.secondaryTabs.includes(path)) return 'secondary';
  return undefined;
}

export function workbenchEditorGroupFiles(state: WorkbenchEditorGroupsState): readonly string[] {
  return [...state.primaryTabs, ...state.secondaryTabs];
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

export function createWorkbenchEditorGroups(
  primaryFile: string,
  openFiles: readonly string[] = [primaryFile],
): WorkbenchEditorGroupsState {
  const primaryTabs = unique([...openFiles, primaryFile]);
  return {
    primaryTabs,
    primaryFile,
    secondaryTabs: [],
    secondaryFile: undefined,
    focusedGroup: 'primary',
  };
}

export function restoreWorkbenchEditorGroups(
  state: WorkbenchEditorGroupsState,
  openFiles: readonly string[],
  layout?: WorkbenchEditorGroupLayout,
): WorkbenchEditorGroupsState {
  if (layout === undefined) return createWorkbenchEditorGroups(state.primaryFile, openFiles);

  const available = new Set(openFiles);
  const primaryTabs = unique(layout.primaryTabs.filter((path) => available.has(path)));
  const secondaryTabs = unique(
    layout.secondaryTabs.filter((path) => available.has(path) && !primaryTabs.includes(path)),
  );
  for (const path of openFiles)
    if (!primaryTabs.includes(path) && !secondaryTabs.includes(path)) primaryTabs.push(path);

  const activeFile = state.primaryFile;
  if (!primaryTabs.includes(activeFile)) {
    const secondaryIndex = secondaryTabs.indexOf(activeFile);
    if (secondaryIndex >= 0) secondaryTabs.splice(secondaryIndex, 1);
    primaryTabs.push(activeFile);
  }

  const secondaryFile =
    layout.secondaryFile !== undefined && secondaryTabs.includes(layout.secondaryFile)
      ? layout.secondaryFile
      : (secondaryTabs.at(-1) ?? undefined);
  return {
    primaryTabs,
    primaryFile: activeFile,
    secondaryTabs,
    secondaryFile,
    focusedGroup: 'primary',
  };
}

export function requestWorkbenchEditorFile(
  state: WorkbenchEditorGroupsState,
  path: string,
  requestedGroup: WorkbenchEditorGroupId,
): WorkbenchEditorGroupsState {
  const owner = workbenchEditorGroupForPath(state, path);
  if (owner === 'primary')
    return {
      ...state,
      primaryFile: path,
      focusedGroup: 'primary',
    };
  if (owner === 'secondary')
    return {
      ...state,
      secondaryFile: path,
      focusedGroup: 'secondary',
    };
  return requestedGroup === 'secondary'
    ? {
        ...state,
        secondaryTabs: [...state.secondaryTabs, path],
        secondaryFile: path,
        focusedGroup: 'secondary',
      }
    : {
        ...state,
        primaryTabs: [...state.primaryTabs, path],
        primaryFile: path,
        focusedGroup: 'primary',
      };
}

export function focusWorkbenchEditorGroup(
  state: WorkbenchEditorGroupsState,
  group: WorkbenchEditorGroupId,
): WorkbenchEditorGroupsState {
  const focusedGroup =
    group === 'secondary' && state.secondaryTabs.length === 0 ? 'primary' : group;
  return focusedGroup === state.focusedGroup ? state : { ...state, focusedGroup };
}

export function closeWorkbenchSecondaryEditor(
  state: WorkbenchEditorGroupsState,
): WorkbenchEditorGroupsState {
  return state.secondaryTabs.length === 0 && state.focusedGroup === 'primary'
    ? state
    : { ...state, secondaryTabs: [], secondaryFile: undefined, focusedGroup: 'primary' };
}

export function foldWorkbenchEditorSecondaryTabsToPrimary(
  state: WorkbenchEditorGroupsState,
): WorkbenchEditorGroupsState {
  if (state.secondaryTabs.length === 0) return state;
  return {
    ...state,
    primaryTabs: unique([...state.primaryTabs, ...state.secondaryTabs]),
    secondaryTabs: [],
    secondaryFile: undefined,
    focusedGroup: 'primary',
  };
}

export function closeWorkbenchEditorFile(
  state: WorkbenchEditorGroupsState,
  path: string,
): WorkbenchEditorGroupsState {
  const owner = workbenchEditorGroupForPath(state, path);
  if (owner === undefined) return state;
  if (owner === 'secondary') {
    const secondaryTabs = state.secondaryTabs.filter((candidate) => candidate !== path);
    if (secondaryTabs.length === 0)
      return { ...state, secondaryTabs, secondaryFile: undefined, focusedGroup: 'primary' };
    return {
      ...state,
      secondaryTabs,
      secondaryFile: selectionAfterRemoval(state.secondaryTabs, state.secondaryFile, secondaryTabs),
      focusedGroup: 'secondary',
    };
  }

  const primaryTabs = state.primaryTabs.filter((candidate) => candidate !== path);
  if (primaryTabs.length > 0) {
    return {
      ...state,
      primaryTabs,
      primaryFile: selectionAfterRemoval(state.primaryTabs, state.primaryFile, primaryTabs)!,
      focusedGroup: 'primary',
    };
  }
  if (state.secondaryFile === undefined) return state;

  const promotedFile = state.secondaryFile;
  const secondaryTabs = state.secondaryTabs.filter((candidate) => candidate !== promotedFile);
  return {
    primaryTabs: [promotedFile],
    primaryFile: promotedFile,
    secondaryTabs,
    secondaryFile: selectionAfterRemoval(state.secondaryTabs, promotedFile, secondaryTabs),
    focusedGroup: 'primary',
  };
}

export function moveWorkbenchEditorFileToGroup(
  state: WorkbenchEditorGroupsState,
  path: string,
  targetGroup: WorkbenchEditorGroupId,
): WorkbenchEditorGroupsState {
  const owner = workbenchEditorGroupForPath(state, path);
  if (owner === undefined) return state;
  if (owner === targetGroup) return requestWorkbenchEditorFile(state, path, targetGroup);

  if (targetGroup === 'secondary') {
    if (state.primaryTabs.length === 1 && state.secondaryTabs.length === 0) return state;
    if (state.primaryTabs.length > 1) {
      const primaryTabs = state.primaryTabs.filter((candidate) => candidate !== path);
      return {
        ...state,
        primaryTabs,
        primaryFile: selectionAfterRemoval(state.primaryTabs, state.primaryFile, primaryTabs)!,
        secondaryTabs: [...state.secondaryTabs, path],
        secondaryFile: path,
        focusedGroup: 'secondary',
      };
    }

    const promotedFile = state.secondaryFile!;
    const secondaryTabs = [
      ...state.secondaryTabs.filter((candidate) => candidate !== promotedFile),
      path,
    ];
    return {
      primaryTabs: [promotedFile],
      primaryFile: promotedFile,
      secondaryTabs,
      secondaryFile: path,
      focusedGroup: 'secondary',
    };
  }

  const secondaryTabs = state.secondaryTabs.filter((candidate) => candidate !== path);
  return {
    ...state,
    primaryTabs: [...state.primaryTabs, path],
    primaryFile: path,
    secondaryTabs,
    secondaryFile: selectionAfterRemoval(state.secondaryTabs, state.secondaryFile, secondaryTabs),
    focusedGroup: 'primary',
  };
}

export function renameWorkbenchEditorGroupFile(
  state: WorkbenchEditorGroupsState,
  oldPath: string,
  newPath: string,
): WorkbenchEditorGroupsState {
  const primaryTabs = state.primaryTabs.map((path) => (path === oldPath ? newPath : path));
  const secondaryTabs = state.secondaryTabs.map((path) => (path === oldPath ? newPath : path));
  const primaryFile = state.primaryFile === oldPath ? newPath : state.primaryFile;
  const secondaryFile = state.secondaryFile === oldPath ? newPath : state.secondaryFile;
  return primaryFile === state.primaryFile &&
    secondaryFile === state.secondaryFile &&
    primaryTabs.every((path, index) => path === state.primaryTabs[index]) &&
    secondaryTabs.every((path, index) => path === state.secondaryTabs[index])
    ? state
    : { ...state, primaryTabs, primaryFile, secondaryTabs, secondaryFile };
}

export function reconcileWorkbenchEditorGroups(
  state: WorkbenchEditorGroupsState,
  projectFiles: readonly string[],
  projectActiveFile: string,
): WorkbenchEditorGroupsState {
  const known = new Set(projectFiles);
  const primaryTabs = unique(state.primaryTabs.filter((path) => known.has(path)));
  let secondaryTabs = unique(
    state.secondaryTabs.filter((path) => known.has(path) && !primaryTabs.includes(path)),
  );

  if (known.has(projectActiveFile) && !primaryTabs.includes(projectActiveFile)) {
    const secondaryIndex = secondaryTabs.indexOf(projectActiveFile);
    if (secondaryIndex >= 0) secondaryTabs.splice(secondaryIndex, 1);
    primaryTabs.push(projectActiveFile);
  }
  if (primaryTabs.length === 0) primaryTabs.push(projectActiveFile);

  const primaryFile = primaryTabs.includes(projectActiveFile)
    ? projectActiveFile
    : (selectionAfterRemoval(state.primaryTabs, state.primaryFile, primaryTabs) ?? primaryTabs[0]!);
  const secondaryFile = selectionAfterRemoval(
    state.secondaryTabs,
    state.secondaryFile,
    secondaryTabs,
  );
  const focusedGroup = secondaryFile === undefined ? 'primary' : state.focusedGroup;
  if (
    primaryFile === state.primaryFile &&
    secondaryFile === state.secondaryFile &&
    focusedGroup === state.focusedGroup &&
    primaryTabs.length === state.primaryTabs.length &&
    primaryTabs.every((path, index) => path === state.primaryTabs[index]) &&
    secondaryTabs.length === state.secondaryTabs.length &&
    secondaryTabs.every((path, index) => path === state.secondaryTabs[index])
  )
    return state;
  return { primaryTabs, primaryFile, secondaryTabs, secondaryFile, focusedGroup };
}

export function collapseWorkbenchEditorGroupsToFile(state: WorkbenchEditorGroupsState): {
  readonly state: WorkbenchEditorGroupsState;
  readonly activeFile: string;
} {
  const activeFile =
    state.focusedGroup === 'secondary' && state.secondaryFile !== undefined
      ? state.secondaryFile
      : state.primaryFile;
  const openFiles = unique([...state.primaryTabs, ...state.secondaryTabs]);
  return { state: createWorkbenchEditorGroups(activeFile, openFiles), activeFile };
}
