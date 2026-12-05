export interface WorkbenchEditorVisibilityMount {
  readonly path: string | undefined;
  readonly editor: object | undefined;
  readonly generation: number;
}

export interface WorkbenchEditorVisibilityState {
  readonly desktop: boolean;
  readonly activeDocument: 'source' | 'tests' | 'schematic';
  readonly sidecarKind: 'editor' | 'schematic' | undefined;
  readonly primaryFile: string;
  readonly secondaryFile: string | undefined;
  readonly revision: number;
  readonly source: WorkbenchEditorVisibilityMount;
  readonly tests: WorkbenchEditorVisibilityMount;
  readonly secondary: WorkbenchEditorVisibilityMount;
}

export interface WorkbenchEditorVisibilityIdentity {
  readonly path: string;
  readonly group: 'primary' | 'secondary';
  readonly pane: 'source' | 'tests' | 'secondary';
  readonly editor: object;
  readonly generation: number;
  readonly revision: number;
}

export function visibleWorkbenchEditorIdentity(
  path: string,
  editor: object,
  state: WorkbenchEditorVisibilityState,
): WorkbenchEditorVisibilityIdentity | undefined {
  if (state.desktop && state.sidecarKind === 'editor' && state.secondaryFile === path) {
    const sidecarMount = [
      ['source', state.source],
      ['tests', state.tests],
      ['secondary', state.secondary],
    ] as const;
    for (const [pane, mount] of sidecarMount) {
      if (mount.path === path && mount.editor === editor) {
        return {
          path,
          group: 'secondary',
          pane,
          editor,
          generation: mount.generation,
          revision: state.revision,
        };
      }
    }
    return undefined;
  }

  if (state.primaryFile !== path) return undefined;
  const primaryMount =
    state.activeDocument === 'source'
      ? (['source', state.source] as const)
      : state.activeDocument === 'tests'
        ? (['tests', state.tests] as const)
        : undefined;
  if (primaryMount === undefined) return undefined;
  const [pane, mount] = primaryMount;
  if (mount.path !== path || mount.editor !== editor) return undefined;
  return {
    path,
    group: 'primary',
    pane,
    editor,
    generation: mount.generation,
    revision: state.revision,
  };
}

export function sameWorkbenchEditorVisibilityIdentity(
  left: WorkbenchEditorVisibilityIdentity,
  right: WorkbenchEditorVisibilityIdentity,
): boolean {
  return (
    left.path === right.path &&
    left.group === right.group &&
    left.pane === right.pane &&
    left.editor === right.editor &&
    left.generation === right.generation &&
    left.revision === right.revision
  );
}

export function workbenchEditorVisibilityKey(state: WorkbenchEditorVisibilityState): string {
  return JSON.stringify({
    desktop: state.desktop,
    activeDocument: state.activeDocument,
    sidecarKind: state.sidecarKind,
    primaryFile: state.primaryFile,
    secondaryFile: state.secondaryFile,
    revision: state.revision,
    source: [state.source.path, state.source.generation],
    tests: [state.tests.path, state.tests.generation],
    secondary: [state.secondary.path, state.secondary.generation],
  });
}
