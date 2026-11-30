import {
  linkSourceProject,
  normalizeSourceProjectSnapshot,
  type LinkedSourceProject,
  type SourceProjectSnapshot,
} from '@comblang/language';
import {
  compileLinkedSourceProjectProgram,
  type LocalSourceCompilation,
} from '@comblang/runtime/source-compilation';
import type { Diagnostic } from '@comblang/shared';

import type { CliCompilationEnvironment } from './main.js';
import { loadReferencedProjectDeciderAssets } from './project-decider-assets.js';
import { loadLinkedProjectSources } from './project-profile.js';
import type { CompilationOptions } from './prototype-options.js';

export interface PreparedLinkedProject {
  readonly linked: LinkedSourceProject;
  readonly compilation?: LocalSourceCompilation;
  readonly diagnostics: readonly Diagnostic[];
  readonly sourceById: ReadonlyMap<string, { readonly path: string; readonly text: string }>;
  readonly environment: CliCompilationEnvironment;
}

export type LinkedProjectPreparation =
  | { readonly ok: true; readonly project: PreparedLinkedProject }
  | {
      readonly ok: false;
      readonly diagnostics: readonly Diagnostic[];
      readonly sourceById: ReadonlyMap<string, { readonly path: string; readonly text: string }>;
    };

/** Load, link, provision reachable circuit assets and elaborate a linked manifest once. */
export async function prepareLinkedProject(
  options: CompilationOptions,
  command: 'check' | 'test' | 'export' | 'parameters',
  environment: CliCompilationEnvironment,
): Promise<LinkedProjectPreparation> {
  const projectFiles = options.linkedProjectFiles ?? [];
  const snapshot: SourceProjectSnapshot = {
    files: await loadLinkedProjectSources(projectFiles),
    circuitEntry: options.linkedProjectCircuitEntry!,
    ...(options.linkedProjectTestEntry === undefined
      ? {}
      : { testEntry: options.linkedProjectTestEntry }),
  };
  const sourceById = new Map(
    snapshot.files.map(
      (file) => [`file:${file.path}`, { path: file.path, text: file.text }] as const,
    ),
  );
  const normalized = normalizeSourceProjectSnapshot(snapshot);
  if (normalized.snapshot === undefined) {
    return { ok: false, diagnostics: normalized.diagnostics, sourceById };
  }
  const linked = linkSourceProject(normalized.snapshot);
  if (linked === undefined) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'CL2000',
          severity: 'error',
          message: 'Unable to link the linked project snapshot.',
        },
      ],
      sourceById,
    };
  }
  const graphDiagnostics = command === 'test' ? linked.diagnostics : linked.circuit.diagnostics;
  const hasGraphErrors = graphDiagnostics.some(({ severity }) => severity === 'error');
  const assetEnvironment = hasGraphErrors
    ? {}
    : await loadReferencedProjectDeciderAssets(
        options.projectPath,
        linked.circuit.modules.map(({ file }) => ({ path: file.path, text: file.text })),
        {
          ...(options.projectDataAssets === undefined
            ? {}
            : { dataAssets: options.projectDataAssets }),
        },
      );
  const selectedEnvironment = { ...environment, ...assetEnvironment };
  const result = compileLinkedSourceProjectProgram(linked, selectedEnvironment, {
    validateTestGraph: command === 'test',
  });
  return {
    ok: true,
    project: {
      linked,
      ...(result.compilation === undefined ? {} : { compilation: result.compilation }),
      diagnostics: result.diagnostics,
      sourceById,
      environment: selectedEnvironment,
    },
  };
}
