import { parseFile } from './parser.js';
import {
  resolveSourceProjectImportTarget,
  sourceProjectExportCompletions,
} from './source-project.js';
import type { SourceProjectSnapshot } from './parser.js';
import type { SourceProjectExportCompletion } from './source-project.js';

export type SourceProjectCompletionRole = 'circuit' | 'test' | 'module';

export interface SourceProjectModuleCompletion {
  readonly label: string;
  readonly type: 'module';
  readonly detail: string;
}

interface CachedModuleExports {
  readonly text: string;
  readonly exports: readonly SourceProjectExportCompletion[];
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
  const value = parts.join('/');
  return value.startsWith('../') ? value : `./${value}`;
}

/**
 * An incremental, data-only view of project module paths and supported exports.
 * The active editor file is not reparsed here on every keystroke; other files
 * are parsed only when their text changes in the validated workbench snapshot.
 */
export class SourceProjectCompletionIndex {
  private readonly modules = new Map<string, CachedModuleExports>();
  private paths: readonly string[] = [];
  private circuitEntry: string | undefined;
  private testEntry: string | undefined;
  private generationValue = 0;

  get generation(): number {
    return this.generationValue;
  }

  update(snapshot: SourceProjectSnapshot, activePath?: string): void {
    const nextPaths = snapshot.files.map(({ path }) => path).sort();
    const rolesChanged =
      this.circuitEntry !== snapshot.circuitEntry || this.testEntry !== snapshot.testEntry;
    const pathsChanged =
      nextPaths.length !== this.paths.length ||
      nextPaths.some((path, index) => path !== this.paths[index]);
    if (rolesChanged || pathsChanged) this.generationValue += 1;
    this.circuitEntry = snapshot.circuitEntry;
    this.testEntry = snapshot.testEntry;
    this.paths = nextPaths;

    const nextPathSet = new Set(nextPaths);
    for (const path of this.modules.keys()) {
      if (!nextPathSet.has(path)) {
        this.modules.delete(path);
        this.generationValue += 1;
      }
    }
    for (const { path, text } of snapshot.files) {
      if (path === activePath) continue;
      if (this.modules.get(path)?.text === text) continue;
      const file = parseFile({ path, text });
      this.modules.set(path, { text, exports: sourceProjectExportCompletions(file) });
      this.generationValue += 1;
    }
  }

  modulePaths(
    importerPath: string,
    prefix: string,
    role: SourceProjectCompletionRole,
  ): readonly SourceProjectModuleCompletion[] {
    const options: SourceProjectModuleCompletion[] = [];
    for (const path of this.paths) {
      if (!path.endsWith('.ts') || path === importerPath || this.isForbiddenEntryTarget(path, role))
        continue;
      const specifier = relativeSpecifier(importerPath, path);
      if (
        specifier.startsWith(prefix) &&
        resolveSourceProjectImportTarget(importerPath, specifier) === path
      ) {
        const exportCount = this.modules.get(path)?.exports.length;
        if (exportCount === undefined || exportCount === 0) continue;
        options.push({
          label: specifier,
          type: 'module',
          detail: `${exportCount} named exports`,
        });
      }
    }
    return options.slice(0, 24);
  }

  namedExports(
    importerPath: string,
    specifier: string,
    role: SourceProjectCompletionRole,
  ): readonly SourceProjectExportCompletion[] {
    const targetPath = resolveSourceProjectImportTarget(importerPath, specifier);
    if (
      targetPath === undefined ||
      !targetPath.endsWith('.ts') ||
      targetPath === importerPath ||
      !this.paths.includes(targetPath) ||
      this.isForbiddenEntryTarget(targetPath, role)
    ) {
      return [];
    }
    return this.modules.get(targetPath)?.exports ?? [];
  }

  private isForbiddenEntryTarget(targetPath: string, role: SourceProjectCompletionRole): boolean {
    if (role === 'circuit') return targetPath === this.testEntry;
    if (role === 'test') return targetPath === this.circuitEntry;
    return targetPath === this.circuitEntry || targetPath === this.testEntry;
  }
}
