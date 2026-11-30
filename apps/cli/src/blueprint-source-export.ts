import { resolve } from 'node:path';
import { DEFAULT_BLUEPRINT_CODEC_LIMITS } from '@comblang/blueprint';
import { LosslessJsonArray, LosslessJsonObject } from '@comblang/blueprint/document';
import {
  generateBlueprintJsonProjection,
  type BlueprintExportAdvisory,
  type BlueprintPresentationSidecar,
} from '@comblang/compiler/blueprint-json';
import {
  compileSourceProgram,
  type LocalSourceCompilation,
  exportSourceCompilationNativeBlueprintProjection,
  listSourceCompilationParameters,
  sourceCompilationModeledCircuitRelayUnavailableReason,
  sourceCompilationBlueprintProjection,
  sourceCompilationBlueprintProjectionOptions,
  sourceCompilationNativeDeciderAssets,
} from '@comblang/runtime/source-compilation';
import { createSourceParameterBindingSession } from '@comblang/runtime/source-parameter-binding';
import type { Diagnostic, ProducerId, SourceSpan } from '@comblang/shared';
import { emitNativeBlueprintJson } from '../../../packages/compiler/src/native-blueprint-emitter.js';
import { encodeValidatedBlueprintExchangeText } from '../../../packages/blueprint/src/exchange-codec.js';
import {
  emitBoundedNativeBlueprintJson,
  type NativeBlueprintHostJsonLimits,
} from '../../../packages/compiler/src/native-blueprint-host.js';
import { BlueprintCliError, readBoundedUtf8File, writeExclusiveText } from './blueprint-command.js';
import { loadReferencedProjectDeciderAssets } from './project-decider-assets.js';
import type { ProjectDataAssetEntry } from './project-profile.js';
import type { CliCompilationEnvironment } from './main.js';
import {
  CliInputError,
  parseCompilationOptions,
  type CompilationOptions,
} from './prototype-options.js';

export const sourceExportUsage = `Usage:
  factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] [--prototypes <database.json>] [--prototype-identity <id>] <source.factorio.ts>
  factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] --project <comblang.json> [--prototype-identity <id>] [source.factorio.ts]
  factorio-dsl blueprint export [--json] --exchange [--modeled-wire-reach] [--label <text>] --output <exchange.txt> --project <comblang.json> [--prototype-identity <id>] [source.factorio.ts]`;

export interface SourceExportOptions extends CompilationOptions {
  readonly parameters: boolean;
  readonly modeledWireReach: boolean;
  readonly modeledCircuitRelays: boolean;
  readonly exchange: boolean;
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
      argument === '--exchange' ||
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
        argument !== '--exchange' &&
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
  const exchange = seen.has('--exchange');
  if (exchange && options.projectPath === undefined) {
    throw new BlueprintCliError('CLIBP1001', '--exchange requires --project.');
  }
  if (exchange && output === undefined) {
    throw new BlueprintCliError('CLIBP1001', '--exchange requires --output <exchange.txt>.');
  }
  return {
    ...options,
    parameters: seen.has('--parameters'),
    modeledWireReach: seen.has('--modeled-wire-reach'),
    modeledCircuitRelays: seen.has('--modeled-circuit-relays'),
    exchange,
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

const nativeAssetExportConditionRowLimit = 200_000;
const nativeAssetExportJsonLimits: NativeBlueprintHostJsonLimits = Object.freeze({
  maxJsonDepth: 128,
  maxJsonNodes: 5_000_000,
  maxAggregateStringBytes: 64 * 1024 * 1024,
  maxEmittedBytes: 64 * 1024 * 1024,
});

class SourceBlueprintAssetExportError extends BlueprintCliError {
  readonly span: SourceSpan;

  constructor(message: string, span: SourceSpan) {
    super('CLIBP1006', message);
    this.span = span;
  }
}

interface NativeAssetExportRows {
  readonly rowLimits: ReadonlyMap<ProducerId, number>;
  readonly playerDescriptionsBySourceIdentity: ReadonlyMap<string, string>;
  readonly largeAssetSource?: SourceSpan;
}

function sourceCallIdentity(source: SourceSpan, instancePath: readonly string[]): string {
  return `${source.fileId}:${source.start}:${source.end}:${JSON.stringify(instancePath)}`;
}

function assetConditionRowCount(document: unknown): number | undefined {
  if (!(document instanceof LosslessJsonObject)) return undefined;
  const behavior = document.get('decider_conditions');
  if (!(behavior instanceof LosslessJsonObject)) return undefined;
  const conditions = behavior.get('conditions');
  return conditions instanceof LosslessJsonArray ? conditions.items.length : undefined;
}

/** Maps authenticated source references to exactly one resolved producer before raising its row cap. */
function nativeAssetExportRows(
  compilation: ReturnType<typeof compileSourceProgram>,
  projectDataAssets: readonly ProjectDataAssetEntry[] | undefined,
): NativeAssetExportRows {
  const references =
    compilation.plan?.producers.filter(
      (producer) => producer.kind === 'decider' && producer.nativeAssetReference !== undefined,
    ) ?? [];
  if (references.length === 0)
    return { rowLimits: new Map(), playerDescriptionsBySourceIdentity: new Map() };

  const assets = sourceCompilationNativeDeciderAssets(compilation);
  const circuit = compilation.resolvedCircuit?.ir;
  const rowLimits = new Map<ProducerId, number>();
  const playerDescriptionsBySourceIdentity = new Map<string, string>();
  const projectAssetsById = new Map((projectDataAssets ?? []).map((asset) => [asset.id, asset]));
  let largeAssetSource: SourceSpan | undefined;
  const seenIdentities = new Set<string>();
  for (const reference of references) {
    if (reference.kind !== 'decider' || reference.nativeAssetReference === undefined) continue;
    const identity = sourceCallIdentity(reference.source, reference.instancePath);
    const span = reference.source;
    if (
      identity !== reference.nativeAssetReference.producerIdentity ||
      seenIdentities.has(identity)
    ) {
      throw new SourceBlueprintAssetExportError(
        'Project Decider asset source identity is missing, duplicated, or mismatched; refusing to export an unauthenticated condition set.',
        span,
      );
    }
    seenIdentities.add(identity);
    const projectAsset = projectAssetsById.get(reference.nativeAssetReference.assetId);
    if (projectAsset?.playerDescription !== undefined) {
      if (
        projectAsset.sha256.toLowerCase() !== reference.nativeAssetReference.sha256.toLowerCase()
      ) {
        throw new SourceBlueprintAssetExportError(
          'Project Decider description does not match the source-linked asset identity.',
          span,
        );
      }
      playerDescriptionsBySourceIdentity.set(identity, projectAsset.playerDescription);
    }
    const asset = assets?.get(reference.nativeAssetReference.assetId);
    if (
      asset === undefined ||
      asset.sha256.toLowerCase() !== reference.nativeAssetReference.sha256.toLowerCase()
    ) {
      throw new SourceBlueprintAssetExportError(
        'The selected project Decider asset is not present in this compilation’s verified host context.',
        span,
      );
    }
    const rowCount = assetConditionRowCount(asset.document);
    if (rowCount === undefined || rowCount > nativeAssetExportConditionRowLimit) {
      throw new SourceBlueprintAssetExportError(
        `The verified project Decider asset has an invalid condition list or exceeds the ${nativeAssetExportConditionRowLimit}-row export limit.`,
        span,
      );
    }
    if (rowCount <= 1024) continue;
    largeAssetSource ??= span;
    if (circuit === undefined) continue;

    const producers = circuit.producers.filter(
      (producer) =>
        producer.kind === 'decider' &&
        producer.provenance.source !== undefined &&
        sourceCallIdentity(producer.provenance.source, producer.provenance.instancePath) ===
          identity,
    );
    if (producers.length !== 1 || producers[0]?.kind !== 'decider') {
      throw new SourceBlueprintAssetExportError(
        'The verified project Decider asset does not map to exactly one resolved producer.',
        span,
      );
    }
    const resolvedRowCount = producers[0].config.orderedConditions?.length;
    if (resolvedRowCount !== rowCount) {
      throw new SourceBlueprintAssetExportError(
        'The resolved Decider condition rows do not match the verified project asset.',
        span,
      );
    }
    rowLimits.set(producers[0].id, rowCount);
  }
  return {
    rowLimits,
    playerDescriptionsBySourceIdentity,
    ...(largeAssetSource === undefined ? {} : { largeAssetSource }),
  };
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
  prepared?: {
    readonly compilation: LocalSourceCompilation;
    readonly formatDiagnostic: (diagnostic: Diagnostic) => string;
  },
): Promise<number> {
  let diagnostics: readonly Diagnostic[] = [];
  let format: FormatDiagnostic | undefined;
  try {
    const path = resolve(options.files[0]!);
    let compilation: LocalSourceCompilation;
    if (prepared !== undefined) {
      compilation = prepared.compilation;
      format = prepared.formatDiagnostic;
    } else {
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
      compilation = compileSourceProgram({ path, text }, { ...environment, ...assetEnvironment });
      format = (diagnostic) =>
        formatSourceDiagnostic(diagnostic, { path, text, fileId: compilation.fileId });
    }
    diagnostics = compilation.pipelineDiagnostics;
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
    const assetRows = nativeAssetExportRows(compilation, options.projectDataAssets);
    const projectHeader = options.projectBlueprintHeader;
    const projection = {
      label: options.label ?? projectHeader?.label ?? 'CombLang generated circuit',
      maxDeciderConditionRows: 1024,
      ...(projectHeader === undefined
        ? {}
        : {
            nativeHeader: {
              ...(projectHeader.version === undefined ? {} : { version: projectHeader.version }),
              ...(projectHeader.icons === undefined ? {} : { icons: projectHeader.icons }),
            },
          }),
      ...(assetRows.playerDescriptionsBySourceIdentity.size === 0
        ? {}
        : { playerDescriptionsBySourceIdentity: assetRows.playerDescriptionsBySourceIdentity }),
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
    if (assetRows.largeAssetSource !== undefined) {
      const source = assetRows.largeAssetSource;
      if (
        options.parameters ||
        options.overridesFile !== undefined ||
        options.modeledCircuitRelays
      ) {
        throw new SourceBlueprintAssetExportError(
          'Project Decider assets above 1,024 condition rows require a concrete export; --parameters, --overrides and --modeled-circuit-relays are unsupported for this path.',
          source,
        );
      }
      if (options.output === undefined) {
        throw new SourceBlueprintAssetExportError(
          'Project Decider assets above 1,024 condition rows require --output <document.json>.',
          source,
        );
      }
      if (compilation.resolvedCircuit === undefined) {
        throw new SourceBlueprintAssetExportError(
          'Project Decider asset export requires a concrete resolved circuit.',
          source,
        );
      }
      const circuit = compilation.resolvedCircuit.ir;
      const projectionOptions = sourceCompilationBlueprintProjectionOptions(compilation, circuit, {
        label: projection.label,
        maxDeciderConditionRows: 1024,
        ...(projection.nativeHeader === undefined ? {} : { nativeHeader: projection.nativeHeader }),
        ...(projection.playerDescriptionsBySourceIdentity === undefined
          ? {}
          : { playerDescriptionsBySourceIdentity: projection.playerDescriptionsBySourceIdentity }),
        ...(options.modeledWireReach ? { modeledWireReach: true } : {}),
      });
      const emission = emitBoundedNativeBlueprintJson(
        circuit,
        projectionOptions,
        nativeAssetExportJsonLimits,
        assetRows.rowLimits,
      );
      const artifact = options.exchange
        ? await encodeValidatedBlueprintExchangeText(emission.json, {
            limits: { maxDecompressedBytes: nativeAssetExportJsonLimits.maxEmittedBytes },
          })
        : emission.json;
      const destination = await writeExclusiveText(options.output, artifact);
      if (!options.json) for (const diagnostic of diagnostics) console.error(format(diagnostic));
      for (const advisory of [
        ...(emission.circuitWireReachAdvisories ?? []),
        ...(emission.placementAdvisories ?? []),
      ])
        console.error(format(advisory));
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              output: destination,
              emittedBytes: options.exchange
                ? Buffer.byteLength(artifact, 'utf8')
                : emission.emittedBytes,
              ...(options.exchange
                ? { format: 'exchange', documentBytes: emission.emittedBytes }
                : {}),
              entityCount: emission.entityCount,
              wireCount: emission.wireCount,
              ...(diagnostics.length === 0 ? {} : { diagnostics }),
            },
            null,
            2,
          ),
        );
      } else console.log(`Wrote ${destination}`);
      return 0;
    }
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
    const artifact = options.exchange ? await encodeValidatedBlueprintExchangeText(output) : output;
    const destination =
      options.output === undefined ? undefined : await writeExclusiveText(options.output, artifact);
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
            ...(options.exchange
              ? {
                  format: 'exchange',
                  emittedBytes: Buffer.byteLength(artifact, 'utf8'),
                  documentBytes: Buffer.byteLength(output, 'utf8'),
                }
              : {}),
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
