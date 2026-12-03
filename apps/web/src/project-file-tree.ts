export interface ProjectFileFolder {
  readonly folders: Map<string, ProjectFileFolder>;
  readonly files: { readonly name: string; readonly path: string }[];
}

export function projectFileDropPath(
  sourcePath: string,
  target: { readonly kind: 'root' } | { readonly kind: 'file' | 'folder'; readonly path: string },
): string | undefined {
  const name = sourcePath.slice(sourcePath.lastIndexOf('/') + 1);
  const parent =
    target.kind === 'root'
      ? ''
      : target.kind === 'folder'
        ? target.path
        : target.path.slice(0, target.path.lastIndexOf('/') + 1);
  const destination = parent + name;
  return destination === sourcePath ? undefined : destination;
}

/** Project paths are already normalized and use forward slashes. */
export function buildProjectFileTree(
  paths: readonly string[],
  folders: readonly string[] = [],
): ProjectFileFolder {
  const root: ProjectFileFolder = { folders: new Map(), files: [] };
  function folderAt(segments: readonly string[]): ProjectFileFolder {
    let parent = root;
    for (const segment of segments) {
      let folder = parent.folders.get(segment);
      if (folder === undefined) {
        folder = { folders: new Map(), files: [] };
        parent.folders.set(segment, folder);
      }
      parent = folder;
    }
    return parent;
  }
  for (const folder of folders) folderAt(folder.split('/'));
  for (const path of [...paths].sort((a, b) => a.localeCompare(b))) {
    const segments = path.split('/');
    const name = segments.pop()!;
    folderAt(segments).files.push({ name, path });
  }
  return root;
}
