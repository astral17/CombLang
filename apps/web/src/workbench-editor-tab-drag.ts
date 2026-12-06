import {
  workbenchEditorGroupForPath,
  moveWorkbenchEditorFileToGroup,
  type WorkbenchEditorGroupId,
  type WorkbenchEditorGroupsState,
} from './workbench-editor-groups.js';

export const WORKBENCH_EDITOR_TAB_DRAG_TYPE = 'application/x-comblang-editor-tab';

export interface WorkbenchEditorTabDrag {
  readonly token: string;
  readonly path: string;
  readonly sourceGroup: WorkbenchEditorGroupId;
  readonly projectGeneration: number;
}

function isGroup(value: unknown): value is WorkbenchEditorGroupId {
  return value === 'primary' || value === 'secondary';
}

export function encodeWorkbenchEditorTabDrag(drag: WorkbenchEditorTabDrag): string {
  return JSON.stringify(drag);
}

export function decodeWorkbenchEditorTabDrag(value: string): WorkbenchEditorTabDrag | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const candidate = parsed as Record<string, unknown>;
  if (
    typeof candidate.token !== 'string' ||
    candidate.token.length === 0 ||
    typeof candidate.path !== 'string' ||
    candidate.path.length === 0 ||
    !isGroup(candidate.sourceGroup) ||
    typeof candidate.projectGeneration !== 'number' ||
    !Number.isSafeInteger(candidate.projectGeneration) ||
    candidate.projectGeneration < 0
  )
    return undefined;
  return {
    token: candidate.token,
    path: candidate.path,
    sourceGroup: candidate.sourceGroup,
    projectGeneration: candidate.projectGeneration,
  };
}

export function canDropWorkbenchEditorTab(
  activeDrag: WorkbenchEditorTabDrag | undefined,
  payload: WorkbenchEditorTabDrag | undefined,
  groups: WorkbenchEditorGroupsState,
  projectFiles: readonly string[],
  currentProjectGeneration: number,
  targetGroup: WorkbenchEditorGroupId,
  desktop: boolean,
): boolean {
  if (!desktop || activeDrag === undefined || payload === undefined) return false;
  if (
    payload.token !== activeDrag.token ||
    payload.path !== activeDrag.path ||
    payload.sourceGroup !== activeDrag.sourceGroup ||
    payload.projectGeneration !== activeDrag.projectGeneration ||
    activeDrag.projectGeneration !== currentProjectGeneration
  )
    return false;
  if (targetGroup === activeDrag.sourceGroup) return false;
  const sourceIsCurrent =
    projectFiles.includes(activeDrag.path) &&
    workbenchEditorGroupForPath(groups, activeDrag.path) === activeDrag.sourceGroup;
  return (
    sourceIsCurrent &&
    moveWorkbenchEditorFileToGroup(groups, activeDrag.path, targetGroup) !== groups
  );
}

export function canShowWorkbenchEditorSecondaryDropTarget(
  activeDrag: WorkbenchEditorTabDrag | undefined,
  groups: WorkbenchEditorGroupsState,
  projectFiles: readonly string[],
  currentProjectGeneration: number,
  desktop: boolean,
  sidecarOpen: boolean,
): boolean {
  return (
    !sidecarOpen &&
    groups.secondaryTabs.length === 0 &&
    activeDrag?.sourceGroup === 'primary' &&
    canDropWorkbenchEditorTab(
      activeDrag,
      activeDrag,
      groups,
      projectFiles,
      currentProjectGeneration,
      'secondary',
      desktop,
    )
  );
}
