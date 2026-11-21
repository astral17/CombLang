import {
  compileSourceProgram,
  sourceCompilationCircuitWireReachAdvisories,
  sourceCompilationArtifact,
  type LocalSourceCompilation,
  type SourceCompilationArtifact,
  type SourceCompilationEnvironment,
  type SourceCompilationObserver,
} from '@comblang/runtime/source-compilation';
import type { SourceFileSnapshot } from '@comblang/language';
import type { Diagnostic } from '@comblang/shared';
import type { CircuitWireReachAdvisory } from '@comblang/compiler/blueprint-json';
import {
  exportCompiledSourceBlueprint,
  type BlueprintExportOptions,
  type BlueprintExportResult,
} from './blueprint-export.js';

export type CompiledSourceResult = SourceCompilationArtifact & {
  readonly blueprintExport?: BlueprintExportResult;
  readonly circuitWireReachAdvisories?: readonly CircuitWireReachAdvisory[];
};
export interface OwnedCompiledSource {
  readonly compilation: LocalSourceCompilation;
  readonly result: CompiledSourceResult;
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
  const exported =
    blueprintExport === undefined || advisoriesOnly
      ? undefined
      : exportCompiledSourceBlueprint(compilation, blueprintExport, file);
  const circuitWireReachAdvisories =
    advisoriesOnly && compilation.resolvedCircuit !== undefined
      ? sourceCompilationCircuitWireReachAdvisories(compilation, compilation.resolvedCircuit.ir)
      : undefined;
  const artifact = sourceCompilationArtifact(compilation);
  const result = {
    ...artifact,
    ...(exported === undefined ? {} : { blueprintExport: exported }),
    ...(circuitWireReachAdvisories === undefined ? {} : { circuitWireReachAdvisories }),
  };
  return { compilation, result };
}
