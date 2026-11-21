import {
  compileSourceProgram,
  sourceCompilationBlueprintProjection,
  sourceCompilationArtifact,
  type LocalSourceCompilation,
  type SourceCompilationArtifact,
  type SourceCompilationEnvironment,
  type SourceCompilationObserver,
} from '@comblang/runtime/source-compilation';
import type { SourceFileSnapshot } from '@comblang/language';
import type { Diagnostic } from '@comblang/shared';
import type {
  BlueprintExportAdvisory,
  BlueprintJsonProjection,
} from '@comblang/compiler/blueprint-json';
import {
  exportCompiledSourceBlueprint,
  type BlueprintExportOptions,
  type BlueprintExportResult,
} from './blueprint-export.js';

export type CompiledSourceResult = SourceCompilationArtifact & {
  readonly blueprintExport?: BlueprintExportResult;
  readonly blueprintAdvisories?: readonly BlueprintExportAdvisory[];
};
export interface OwnedCompiledSource {
  readonly compilation: LocalSourceCompilation;
  readonly result: CompiledSourceResult;
  readonly blueprintProjection?: BlueprintJsonProjection;
}
export type { SourceCompilationEnvironment };
export type { SourceCompilationObserver };

export function compileSource(
  file: SourceFileSnapshot,
  environment: SourceCompilationEnvironment = {},
  preflightDiagnostics: readonly Diagnostic[] = [],
  observe?: SourceCompilationObserver,
  blueprintExport?: BlueprintExportOptions,
): CompiledSourceResult {
  return compileOwnedSource(file, environment, preflightDiagnostics, observe, blueprintExport)
    .result;
}

export function compileOwnedSource(
  file: SourceFileSnapshot,
  environment: SourceCompilationEnvironment = {},
  preflightDiagnostics: readonly Diagnostic[] = [],
  observe?: SourceCompilationObserver,
  blueprintExport?: BlueprintExportOptions,
): OwnedCompiledSource {
  const compilation = compileSourceProgram(file, environment, preflightDiagnostics, observe);
  const advisoriesOnly =
    blueprintExport?.includeCircuitWireReachAdvisories === true &&
    blueprintExport.parameters !== true &&
    blueprintExport.includeSourceComments !== true;
  let blueprintProjection: BlueprintJsonProjection | undefined;
  if (
    compilation.resolvedCircuit !== undefined &&
    !compilation.pipelineDiagnostics.some(({ severity }) => severity === 'error')
  ) {
    try {
      blueprintProjection = sourceCompilationBlueprintProjection(
        compilation,
        compilation.resolvedCircuit.ir,
        {
          ...(blueprintExport?.label === undefined ? {} : { label: blueprintExport.label }),
          ...(blueprintExport?.includeCircuitWireReachAdvisories === true
            ? { reportUnknownReachStatus: true }
            : {}),
        },
      );
    } catch {
      // Projection failures do not invalidate a successfully compiled source file.
    }
  }
  const exported =
    blueprintExport === undefined || advisoriesOnly
      ? undefined
      : exportCompiledSourceBlueprint(compilation, blueprintExport, file, blueprintProjection);
  const blueprintAdvisories =
    advisoriesOnly && compilation.resolvedCircuit !== undefined
      ? [
          ...(blueprintProjection?.circuitWireReachAdvisories ?? []),
          ...(blueprintProjection?.placementAdvisories ?? []),
        ]
      : undefined;
  const artifact = sourceCompilationArtifact(compilation);
  const result = {
    ...artifact,
    ...(exported === undefined ? {} : { blueprintExport: exported }),
    ...(blueprintAdvisories === undefined ? {} : { blueprintAdvisories }),
  };
  return {
    compilation,
    result,
    ...(blueprintProjection === undefined ? {} : { blueprintProjection }),
  };
}
