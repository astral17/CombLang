import { resolve } from 'node:path';
import { DEFAULT_BLUEPRINT_CODEC_LIMITS } from '@comblang/blueprint';
import {
  generateBlueprintJsonProjection,
  type BlueprintExportAdvisory,
  type BlueprintPresentationSidecar,
} from '@comblang/compiler/blueprint-json';
import {
  compileSourceProgram,
  exportSourceCompilationNativeBlueprintProjection,
  listSourceCompilationParameters,
  sourceCompilationModeledCircuitRelayUnavailableReason,
  sourceCompilationBlueprintProjection,
} from '@comblang/runtime/source-compilation';
import { createSourceParameterBindingSession } from '@comblang/runtime/source-parameter-binding';
import type { Diagnostic, SourceSpan } from '@comblang/shared';
import { emitNativeBlueprintJson } from '../../../packages/compiler/src/native-blueprint-emitter.js';
import { BlueprintCliError, readBoundedUtf8File, writeExclusiveText } from './blueprint-command.js';
import { loadReferencedProjectDeciderAssets } from './project-decider-assets.js';
import type { CliCompilationEnvironment } from './main.js';
import {
  CliInputError,
  parseCompilationOptions,
  type CompilationOptions,
} from './prototype-options.js';

export const sourceExportUsage = `Usage:
  factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] [--prototypes <database.json>] [--prototype-identity <id>] <source.factorio.ts>
  factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] --project <comblang.json> [--prototype-identity <id>] [source.factorio.ts]`;

export interface SourceExportOptions extends CompilationOptions {
  readonly parameters: boolean;
  readonly modeledWireReach: boolean;
  readonly modeledCircuitRelays: boolean;
  readonly label?: string;
  readonly output?: string;
  readonly overridesFile?: string;
  readonly overrideValues?: unknown;
}

export function sourceExportJsonHint(args: readonly string[]): boolean {
  return args.slice(0, args.includes('--') ? args.indexOf('--') : args.length).includes('--json');
}

/** Validate all export arguments before provider loading or source execution. */
export function parseSourceExportOptions(args: readonly string[]): SourceExportOptions {
  const common: string[] = [];
  const seen = new Set<string>();
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--') {
      common.push(...args.slice(index));
      break;
    }
    if (
      argument === '--json' ||
      argument === '--parameters' ||
      argument === '--modeled-wire-reach' ||
      argument === '--modeled-circuit-relays' ||
      argument === '--label' ||
      argument === '--output' ||
      argument === '--overrides' ||
      argument === '--prototypes' ||
      argument === '--prototype-identity' ||
      argument === '--project'
    ) {
      if (seen.has(argument))
        throw new BlueprintCliError('CLIBP1001', `Duplicate option: ${argument}.`);
      seen.add(argument);
      if (argument === '--json') common.push(argument);
      else if (
        argument !== '--parameters' &&
        argument !== '--modeled-wire-reach' &&
        argument !== '--modeled-circuit-relays'
      ) {
        const value = args[++index];
        if (
          value === undefined ||
          value.startsWith('-') ||
          (argument !== '--label' && value.trim().length === 0)
        ) {
          throw new BlueprintCliError('CLIBP1001', `${argument} requires a value.`);
        }
        if (
          argument === '--prototypes' ||
          argument === '--prototype-identity' ||
          argument === '--project'
        )
          common.push(argument, value);
        else values.set(argument, value);
      }
    } else {
      if (argument.startsWith('-'))
        throw new BlueprintCliError('CLIBP1001', `Unknown blueprint export option: ${argument}.`);
      common.push(argument);
    }
  }
  const options = parseCompilationOptions(common);
  if (options.projectPath !== undefined && options.prototypePath !== undefined) {
    throw new CliInputError('CLI1001', 'Choose either --project or --prototypes, not both.');
  }
  if (
    options.files.length > 1 ||
    (options.files.length === 1 && options.files[0]!.trim().length === 0) ||
    (options.files.length === 0 && options.projectPath === undefined)
  ) {
    throw new BlueprintCliError(
      'CLIBP1001',
      options.projectPath === undefined
        ? 'export requires exactly one source file.'
        : 'export accepts at most one source file with --project.',
    );
  }
  if (seen.has('--parameters') && seen.has('--overrides')) {
    throw new BlueprintCliError('CLIBP1001', '--overrides cannot be combined with --parameters.');
  }
  const label = values.get('--label');
  const output = values.get('--output');
  const overridesFile = values.get('--overrides');
  return {
    ...options,
    parameters: seen.has('--parameters'),
    modeledWireReach: seen.has('--modeled-wire-reach'),
    modeledCircuitRelays: seen.has('--modeled-circuit-relays'),
    ...(label === undefined ? {} : { label }),
    ...(output === undefined ? {} : { output }),
    ...(overridesFile === undefined ? {} : { overridesFile }),
  };
}

interface ExportErrorReport {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
  readonly span?: SourceSpan;
  readonly related?: Diagnostic['related'];
}

type FormatDiagnostic = (diagnostic: Diagnostic) => string;

function publishFailure(
  error: ExportErrorReport,
  json: boolean,
  diagnostics: readonly Diagnostic[],
  format?: FormatDiagnostic,
): number {
  if (json)
    console.log(
      JSON.stringify({ ok: false, error, ...(diagnostics.length === 0 ? {} : { diagnostics }) }),
    );
  else if (diagnostics.some(({ severity }) => severity === 'error')) {
    for (const diagnostic of diagnostics) console.error(format!(diagnostic));
  } else {
    for (const diagnostic of diagnostics) console.error(format!(diagnostic));
    const message =
      error.path === undefined || error.message.startsWith(`${error.path}:`)
        ? error.message
        : `${error.path}: ${error.message}`;
    const diagnostic: Diagnostic = {
      code: error.code,
      message,
      severity: 'error',
      ...(error.span === undefined ? {} : { span: error.span }),
    };
    console.error(
      format === undefined
        ? `${error.code}${error.path === undefined ? '' : ` ${error.path}`}: ${error.message}`
        : format(diagnostic),
    );
  }
  return 2;
}

function previewRelayEntityCount(presentation: BlueprintPresentationSidecar): number {
  return presentation.entities.filter(({ owners }) =>
    owners.some((owner) => owner.kind === 'preview-relay'),
  ).length;
}

/** Retain codes and source context from compiler/export/provider errors. */
export function reportSourceExportFailure(
  error: unknown,
  json: boolean,
  diagnostics: readonly Diagnostic[] = [],
  format?: FormatDiagnostic,
): number {
  const typed = error instanceof Error ? (error as Error & Partial<ExportErrorReport>) : undefined;
  return publishFailure(
    {
      code: typeof typed?.code === 'string' ? typed.code : 'CLIBP1000',
      message: typed?.message ?? String(error),
      ...(typed?.path === undefined ? {} : { path: typed.path }),
      ...(typed?.span === undefined ? {} : { span: typed.span }),
      ...(typed?.related === undefined ? {} : { related: typed.related }),
    },
    json,
    diagnostics,
    format,
  );
}

/** Called only after main has selected and provisioned the existing CLI environment. */
export async function runSourceBlueprintExport(
  options: SourceExportOptions,
  environment: CliCompilationEnvironment,
  formatSourceDiagnostic: (
    diagnostic: Diagnostic,
    source: {
      readonly path: string;
      readonly text: string;
      readonly fileId: string;
    },
  ) => string,
): Promise<number> {
  let diagnostics: readonly Diagnostic[] = [];
  let format: FormatDiagnostic | undefined;
  try {
    const path = resolve(options.files[0]!);
    const text = await readBoundedUtf8File(
      path,
      DEFAULT_BLUEPRINT_CODEC_LIMITS.maxDecompressedBytes,
    );
    const assetEnvironment = await loadReferencedProjectDeciderAssets(
      options.projectPath,
      [{ path, text }],
      {
        ...(options.projectDataAssets === undefined
          ? {}
          : { dataAssets: options.projectDataAssets }),
      },
    );
    const compilation = compileSourceProgram(
      { path, text },
      { ...environment, ...assetEnvironment },
    );
    diagnostics = compilation.pipelineDiagnostics;
    format = (diagnostic) =>
      formatSourceDiagnostic(diagnostic, { path, text, fileId: compilation.fileId });
    const firstError = diagnostics.find(({ severity }) => severity === 'error');
    if (firstError !== undefined) {
      return publishFailure(
        {
          code: firstError.code,
          message: firstError.message,
          ...(firstError.span === undefined ? {} : { span: firstError.span }),
          ...(firstError.related === undefined ? {} : { related: firstError.related }),
        },
        options.json,
        diagnostics,
        format,
      );
    }
    const projection = {
      label: options.label ?? 'CombLang generated circuit',
      maxDeciderConditionRows: 1024,
      ...(options.modeledWireReach ? { modeledWireReach: true } : {}),
      ...(options.modeledCircuitRelays ? { modeledCircuitRelays: true } : {}),
    };
    const relayUnavailableReason = options.modeledCircuitRelays
      ? sourceCompilationModeledCircuitRelayUnavailableReason(compilation)
      : undefined;
    let relayEntityCount = 0;
    let blueprintAdvisories: readonly BlueprintExportAdvisory[] = [];
    const declarationCount =
      options.overridesFile === undefined && !options.parameters
        ? 0
        : listSourceCompilationParameters(compilation).length;
    let document: ReturnType<typeof generateBlueprintJsonProjection>['blueprint'];
    if (options.overridesFile !== undefined) {
      if (declarationCount === 0) {
        if (!Array.isArray(options.overrideValues) || options.overrideValues.length !== 0) {
          throw new CliInputError(
            'CLI1001',
            `--overrides was provided for ${path}, but the source has no parameter declarations; only an empty [] override array is valid.`,
          );
        }
        if (compilation.resolvedCircuit === undefined) {
          throw new BlueprintCliError(
            'CLIBP1000',
            'Compilation has no concrete circuit; default-free Signal parameters require explicit --overrides values.',
          );
        }
        const projected = sourceCompilationBlueprintProjection(
          compilation,
          compilation.resolvedCircuit.ir,
          projection,
        );
        document = projected.blueprint;
        if (options.modeledCircuitRelays)
          relayEntityCount = previewRelayEntityCount(projected.presentation);
        blueprintAdvisories = [
          ...(projected.circuitWireReachAdvisories ?? []),
          ...(projected.placementAdvisories ?? []),
        ];
      } else {
        const bound = createSourceParameterBindingSession(compilation).bind(options.overrideValues);
        const projected = sourceCompilationBlueprintProjection(
          compilation,
          bound.resolvedCircuit.ir,
          projection,
        );
        document = projected.blueprint;
        if (options.modeledCircuitRelays)
          relayEntityCount = previewRelayEntityCount(projected.presentation);
        blueprintAdvisories = [
          ...(projected.circuitWireReachAdvisories ?? []),
          ...(projected.placementAdvisories ?? []),
        ];
      }
    } else if (options.parameters && declarationCount > 0) {
      const projected = exportSourceCompilationNativeBlueprintProjection(compilation, projection);
      document = emitNativeBlueprintJson(projected.fcir);
      if (options.modeledCircuitRelays)
        relayEntityCount = previewRelayEntityCount(projected.presentation);
      blueprintAdvisories = [
        ...(projected.circuitWireReachAdvisories ?? []),
        ...(projected.placementAdvisories ?? []),
      ];
    } else {
      if (compilation.resolvedCircuit === undefined) {
        throw new BlueprintCliError(
          'CLIBP1000',
          'Compilation has no concrete circuit; use --parameters for native parameter metadata or provide explicit --overrides values.',
        );
      }
      const projected = sourceCompilationBlueprintProjection(
        compilation,
        compilation.resolvedCircuit.ir,
        projection,
      );
      document = projected.blueprint;
      if (options.modeledCircuitRelays)
        relayEntityCount = previewRelayEntityCount(projected.presentation);
      blueprintAdvisories = [
        ...(projected.circuitWireReachAdvisories ?? []),
        ...(projected.placementAdvisories ?? []),
      ];
    }
    const output = JSON.stringify(document, null, 2);
    if (Buffer.byteLength(output, 'utf8') > DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes) {
      throw new BlueprintCliError(
        'CLIBP1002',
        `Output exceeds the ${DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes}-byte limit.`,
        options.output,
      );
    }
    const destination =
      options.output === undefined ? undefined : await writeExclusiveText(options.output, output);
    if (!options.json) for (const diagnostic of diagnostics) console.error(format(diagnostic));
    for (const advisory of blueprintAdvisories) console.error(format(advisory));
    if (options.modeledCircuitRelays) {
      if (relayUnavailableReason !== undefined) {
        console.error(
          `BPRELAY001: Modeled circuit relays were requested, but ${relayUnavailableReason}; the existing export output was preserved.`,
        );
      } else {
        console.error(
          `BPRELAY001: Inserted ${relayEntityCount} Constant-combinator relay(s); native contact reach remains unverified.`,
        );
      }
    }
    if (options.json)
      console.log(
        JSON.stringify(
          {
            ok: true,
            ...(destination === undefined ? { document } : { output: destination }),
            ...(diagnostics.length === 0 ? {} : { diagnostics }),
          },
          null,
          2,
        ),
      );
    else console.log(destination === undefined ? output : `Wrote ${destination}`);
    return 0;
  } catch (error) {
    return reportSourceExportFailure(error, options.json, diagnostics, format);
  }
}
