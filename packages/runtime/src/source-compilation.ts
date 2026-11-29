import {
  transformElaborationModule,
  transformLinkedElaborationModule,
  type ProjectElaborationJavaScript,
} from '@comblang/compiler/elaboration-transform';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type {
  CircuitProducerNode,
  LogicalDeciderCondition,
  NativeCircuitIr,
} from '@comblang/compiler/ir';
import {
  generateBlueprintJsonProjection,
  type BlueprintJsonOptions,
  type BlueprintJsonProjection,
} from '@comblang/compiler/blueprint-json';
import type { EntityProfileRef } from '@comblang/compiler/entity';
import { int32, signal, signalKey, type SignalId } from '@comblang/factorio';
import {
  cloneEntityReplayContextTransport,
  entityReplayContextIdentity,
  entityReplayContextTransport,
  EntityReplayContextError,
  resolveEntityReplayProfile,
  type EntityReplayContextTransport,
  type TrustedEntityReplayContext,
} from '@comblang/compiler/entity-replay-context';
import {
  classifyDslSemantics,
  parseFile,
  summarizeTopLevel,
  validateDslSemantics,
  type ParsedSourceFile,
  type ParseWorkerResult,
  type SourceFileSnapshot,
  type LinkedSourceModuleGraph,
  type LinkedSourceProject,
  type SourceProjectSnapshot,
  linkSourceProject,
  normalizeSourceProjectSnapshot,
} from '@comblang/language';
import type { PrototypeProvider } from '@comblang/prototypes';
import { createCanonicalCombinatorProfile } from '@comblang/compiler/entity-provisioning';
import {
  parseDiagnosticPolicy,
  resolveDiagnostics,
  type Diagnostic,
  type DiagnosticPolicy,
} from '@comblang/shared';

import type { ExecutedDirectPlan } from './direct-plan.js';
import { tryElaborateDirectPlan as tryCanonicalDirectPlan } from './direct-plan.js';
import {
  executeElaborationProgram,
  executeElaborationProjectModules,
} from './elaboration-program.js';
import type { EntityPrototypeResolver } from './entity-registry.js';
import { executionFailureDiagnostic } from './execution-diagnostic.js';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import {
  canonicalDirectPlan,
  canonicalResolvedCircuit,
  canonicalizeCompilationArtifacts,
} from './canonical-circuit.js';
import {
  bindCapturedSourceConfigurationTemplates,
  bindCapturedSourceConfigurationTemplatesWithRelations,
} from './executed-blueprint-configuration-binding.js';
import { materializeCapturedPlan } from './source-configuration-materialization.js';
import { executeResolvedDirectPlan } from './direct-plan.js';
import {
  canonicalizeBlueprintParameterSignal,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from '../../compiler/src/blueprint-parameter-validation.js';
import {
  executeElaborationProgramWithParameters,
  executeElaborationProjectModulesWithParameters,
  type ExecutedElaborationWithBlueprintParameters,
} from './elaboration-program.js';
import {
  BlueprintParameterError,
  canonicalBlueprintParameterHandle,
  inspectBlueprintSignalParameterSourceView,
  type BlueprintParameterHandle,
  type BlueprintParameterKind,
  type BlueprintSignalParameterHandle,
  type BlueprintNumberParameterMetadata,
} from '../../compiler/src/blueprint-parameters.js';
import {
  inspectConstantConfigurationTemplate,
  type ConstantRecipeIngredientResolution,
} from '../../compiler/src/constant-configuration-template.js';
import { inspectBlueprintRecipeIngredientReference } from '../../compiler/src/blueprint-recipe-ingredient-reference.js';
import { inspectArithmeticConfigurationTemplate } from '../../compiler/src/arithmetic-configuration-template.js';
import {
  inspectDeciderConfigurationTemplate,
  type DeciderTemplateCondition,
} from '../../compiler/src/decider-configuration-template.js';
import { nativeDeciderConditionGroups } from '../../compiler/src/native-decider-conditions.js';
import { inspectSelectorConfigurationTemplate } from '../../compiler/src/selector-configuration-template.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';
import {
  buildNativeBlueprintProjection,
  type BlueprintExportAdvisory,
  type BlueprintPresentationSidecar,
  type BlueprintPlacementAdvisory,
  type CircuitWireReachProfileFact,
  type CircuitWireReachAdvisory,
  type NativeBlueprintProjectionOptions,
} from '../../compiler/src/native-blueprint-projector.js';
import { emitNativeBlueprintJson } from '../../compiler/src/native-blueprint-emitter.js';
import type { NativeBlueprintEntityFootprintFact } from '../../compiler/src/native-blueprint-geometry.js';
import {
  validateNativeBlueprintFcir,
  type NativeBlueprintFcir,
  type NativeBlueprintJsonObject,
  type NativeBlueprintParameter,
} from '../../compiler/src/native-blueprint-ir.js';
import {
  createNativeNumericFormulaRenderer,
  type MeasuredNativeNumericFormula,
} from './source-native-numeric-formulas.js';
import { analyzeNativeFormulaReferences } from './source-native-formula-references.js';
import type { SourceSpan } from '@comblang/shared';
import { resolveSourceRecipeIngredientReferences } from './recipe-ingredient-dependencies.js';
import {
  createNativeIngredientSignalExport,
  type NativeIngredientSignalUse,
} from './source-native-ingredient-export.js';
import { collectResolvedNativeNumericSlots } from './source-preinstallation-number-slots.js';
import type { NativeDeciderAssetReference } from './native-decider-asset-decoder.js';

export type { NativeDeciderAssetReference } from './native-decider-asset-decoder.js';

const spaceAge2124FootprintReachDatabaseIdentity =
  'comblang-prototypes-v1-sha256:e88f39bb2f7558b20cd92796e1b04211c8cf47d53ab0531ad518954b4806e138';

export interface SourceCompilationEnvironment {
  /** Normalized project policy applied only to the final returned diagnostics. */
  readonly diagnosticPolicy?: DiagnosticPolicy;
  readonly prototypes?: PrototypeProvider;
  /** Identity-only, cloneable replay context; host providers and Entity handles stay local. */
  readonly entityReplayContext?: EntityReplayContextTransport;
  /** Host-only profile set used to validate a provider context before transport. */
  readonly trustedEntityReplayContext?: TrustedEntityReplayContext;
  /** Host-only resolver used by synthetic or otherwise injected Entity environments. */
  readonly entityPrototypeResolver?: EntityPrototypeResolver;
  /** Host-only manifest-selected native Decider assets; excluded from worker artifacts. */
  readonly nativeDeciderAssets?: ReadonlyMap<string, NativeDeciderAssetReference>;
  /** Host-only asset loading failures reported at each source call site. */
  readonly nativeDeciderAssetErrors?: ReadonlyMap<string, string>;
}

/** Serializable result safe to send through a browser Worker boundary. */
export interface SourceCompilationArtifact extends ParseWorkerResult {
  /** Every compilation-stage diagnostic in stable execution order. */
  readonly pipelineDiagnostics: readonly Diagnostic[];
  /** Non-parser diagnostics retained for compatibility with parser clients. */
  readonly compilerDiagnostics: readonly Diagnostic[];
  readonly executionMode: 'executed-javascript';
  readonly prototypeIdentity?: string;
  readonly entityReplayContext?: EntityReplayContextTransport;
  /** Future result-cache identity; no compilation-result cache consumes it yet. */
  readonly entityReplayIdentity?: string;
  /** IDs of used Signal declarations that require an explicit test binding. */
  readonly requiredParameterIds?: readonly number[];
  readonly elaborationJavaScript?: string;
  readonly plan?: DirectElaborationPlan;
  /** Detached physical IR; present only after host-authorized lowering succeeds. */
  readonly resolvedCircuit?: ResolvedCircuit;
}

/** Host-local compilation state. Runtime handles never enter the transport artifact. */
export interface LocalSourceCompilation extends SourceCompilationArtifact {
  readonly execution?: ExecutedDirectPlan;
}

export interface SourceProjectCompilationResult {
  readonly linked?: LinkedSourceProject;
  readonly compilation?: LocalSourceCompilation;
  readonly diagnostics: readonly Diagnostic[];
}

/** A source declaration exposed only to the host that owns this compilation result. */
export interface SourceCompilationParameter {
  readonly parameter: BlueprintParameterHandle;
  readonly kind: BlueprintParameterKind;
  readonly label: string;
  readonly defaultValue?: number | SignalId;
  readonly source: SourceSpan;
  readonly metadata?: BlueprintNumberParameterMetadata;
}

/** Internal export identity captured with the same projection as its native document. */
export interface SourceCompilationNativeBlueprintProjection {
  readonly fcir: NativeBlueprintFcir;
  readonly presentation: BlueprintPresentationSidecar;
  readonly placementAdvisories: readonly BlueprintPlacementAdvisory[];
  readonly circuitWireReachAdvisories: readonly CircuitWireReachAdvisory[];
  readonly producers: readonly CircuitProducerNode[];
}

export interface SourceCompilationBlueprintProjectionOptions extends BlueprintJsonOptions {
  /** CLI-only opt-in; profile authority and geometry are resolved from this compilation. */
  readonly modeledCircuitRelays?: boolean;
}

export type SourceCompilationNativeBlueprintProjectionOptions = Omit<
  NativeBlueprintProjectionOptions,
  'internalRelayPreview'
> & {
  /** CLI-only opt-in; profile authority and geometry are resolved from this compilation. */
  readonly modeledCircuitRelays?: boolean;
};

type NativeFormulaDependencyDeclaration = Pick<
  SourceCompilationParameter,
  'parameter' | 'kind' | 'source' | 'metadata'
>;

const capturedParametersByCompilation = new WeakMap<
  object,
  {
    readonly source: ExecutedElaborationWithBlueprintParameters;
    readonly prototypes?: PrototypeProvider;
    readonly execution?: ExecutedDirectPlan;
    readonly plan?: DirectElaborationPlan;
    readonly resolvedCircuit?: ResolvedCircuit;
    readonly nativeDeciderAssets?: ReadonlyMap<string, NativeDeciderAssetReference>;
  }
>();
const nativeDeciderAssetContextByCompilation = new WeakMap<
  object,
  ReadonlyMap<string, NativeDeciderAssetReference>
>();
const nativeBlueprintProfileContextByCompilation = new WeakMap<
  object,
  {
    readonly prototypes?: PrototypeProvider;
    readonly trustedEntityReplayContext?: TrustedEntityReplayContext;
  }
>();
const parameterSourceArtifacts = new WeakSet<object>();
const nativeSignalWildcards = new Set(['signal-each', 'signal-anything', 'signal-everything']);

export type SourceCompilationStage = 'parse' | 'semantic' | 'transform' | 'execute' | 'lower';

export type SourceCompilationObserver = (stage: SourceCompilationStage) => void;

function replayTransport(
  environment: SourceCompilationEnvironment,
): EntityReplayContextTransport | undefined {
  const transport =
    environment.entityReplayContext === undefined
      ? environment.trustedEntityReplayContext === undefined
        ? undefined
        : entityReplayContextTransport(environment.trustedEntityReplayContext)
      : cloneEntityReplayContextTransport(environment.entityReplayContext);
  if (transport === undefined) return undefined;

  if (environment.trustedEntityReplayContext !== undefined) {
    const expected = entityReplayContextTransport(environment.trustedEntityReplayContext);
    if (entityReplayContextIdentity(transport) !== entityReplayContextIdentity(expected)) {
      throw new EntityReplayContextError(
        'ER1001',
        '$.entityReplayContext',
        'transport does not match the trusted profile-set context.',
      );
    }
  }
  if (transport.source === 'provider' && environment.trustedEntityReplayContext === undefined) {
    throw new EntityReplayContextError(
      'ER1001',
      '$.entityReplayContext.profileSetIdentity',
      'provider replay contexts require a host-bound trusted profile set.',
    );
  }
  if (environment.prototypes !== undefined) {
    if (
      environment.prototypes.schemaVersion !== transport.database.schemaVersion ||
      environment.prototypes.identity !== transport.database.identity
    ) {
      throw new EntityReplayContextError(
        'ER1001',
        '$.entityReplayContext.database',
        'transport database does not match the selected prototype provider.',
      );
    }
  }
  return transport;
}

function compileParsedSource(
  parsed: ParsedSourceFile,
  environment: SourceCompilationEnvironment,
  preflightDiagnostics: readonly Diagnostic[],
  observe?: SourceCompilationObserver,
  linkedGraph?: LinkedSourceModuleGraph,
): LocalSourceCompilation {
  // Public JavaScript callers are not made trustworthy by the TypeScript type.
  // Validate before semantic analysis or source execution, just like CLI/Worker ingress.
  const diagnosticPolicy = parseDiagnosticPolicy(environment.diagnosticPolicy);
  const entityReplayContext = replayTransport(environment);
  let plan: DirectElaborationPlan | undefined;
  let execution: ExecutedDirectPlan | undefined;
  let resolvedCircuit: ResolvedCircuit | undefined;
  let elaborationJavaScript: string | undefined;
  let hasSourceParameterDeclarations = false;
  let capturedParameters: ExecutedElaborationWithBlueprintParameters | undefined;
  let privateResolvedCircuit: ResolvedCircuit | undefined;
  let privateExecution: ExecutedDirectPlan | undefined;
  observe?.('semantic');
  const sourceModules = linkedGraph?.modules ?? [];
  const sourceFiles = sourceModules.length === 0 ? [parsed] : sourceModules.map(({ file }) => file);
  const parseDiagnostics = sourceFiles.flatMap(({ diagnostics }) => diagnostics);
  const semanticDiagnostics =
    sourceModules.length === 0
      ? validateDslSemantics(parsed)
      : sourceModules.flatMap((module) =>
          validateDslSemantics(module.file, {
            importedFunctions: module.importedFunctions,
            projectModule: true,
          }),
        );
  const compilerDiagnostics: Diagnostic[] = [...preflightDiagnostics, ...semanticDiagnostics];
  const pipelineDiagnostics: Diagnostic[] = [
    ...preflightDiagnostics,
    ...parseDiagnostics,
    ...semanticDiagnostics,
  ];
  let elaborationPrograms: readonly (
    ProjectElaborationJavaScript | ReturnType<typeof transformElaborationModule>
  )[] = [];
  const appendCompilerDiagnostics = (diagnostics: readonly Diagnostic[]): void => {
    compilerDiagnostics.push(...diagnostics);
    pipelineDiagnostics.push(...diagnostics);
  };

  if (parseDiagnostics.length === 0) {
    try {
      observe?.('transform');
      elaborationPrograms =
        sourceModules.length === 0
          ? [transformElaborationModule(parsed)]
          : sourceModules.map((module) => transformLinkedElaborationModule(module.file, module));
      const program = elaborationPrograms.at(-1)!;
      if (sourceModules.length === 0) elaborationJavaScript = program.code;
      hasSourceParameterDeclarations = elaborationPrograms.some(
        (item) => item.containsBlueprintParameterDeclarations === true,
      );
      if (!compilerDiagnostics.some(({ severity }) => severity === 'error')) {
        observe?.('execute');
        const parameterExecution = hasSourceParameterDeclarations
          ? sourceModules.length === 0
            ? executeElaborationProgramWithParameters(program, environment)
            : executeElaborationProjectModulesWithParameters(
                elaborationPrograms as readonly ProjectElaborationJavaScript[],
                environment,
              )
          : undefined;
        const executedPlan =
          parameterExecution?.plan ??
          (sourceModules.length === 0
            ? executeElaborationProgram(program, environment)
            : executeElaborationProjectModules(
                elaborationPrograms as readonly ProjectElaborationJavaScript[],
                environment,
              ));
        const canonicalPlan = canonicalDirectPlan(executedPlan);
        if (parameterExecution !== undefined) {
          capturedParameters = Object.freeze({ ...parameterExecution, plan: canonicalPlan });
        }
        plan = canonicalPlan;
        observe?.('lower');
        const lowered = tryCanonicalDirectPlan(
          canonicalPlan,
          environment.trustedEntityReplayContext,
          environment.nativeDeciderAssets,
        );
        execution = lowered.execution;
        resolvedCircuit = lowered.resolvedCircuit;
        privateExecution = lowered.execution;
        privateResolvedCircuit = lowered.resolvedCircuit;
        appendCompilerDiagnostics(executedPlan.diagnostics ?? []);
        appendCompilerDiagnostics(lowered.diagnostics);
      }
    } catch (error) {
      plan = undefined;
      execution = undefined;
      appendCompilerDiagnostics([executionFailureDiagnostic(error)]);
    }
  }

  const hasDefaultFreeSignal =
    capturedParameters?.parameters.some(
      ({ registration }) =>
        registration.kind === 'signal' && registration.defaultValue === undefined,
    ) ?? false;
  const requiredParameterIds =
    capturedParameters?.resolvedSignalTemplates === undefined
      ? []
      : capturedParameters.resolvedSignalTemplates.requiredParameters.flatMap((handle) => {
          const id = capturedParameters!.parameters.findIndex((entry) => entry.handle === handle);
          return id < 0 ? [] : [id];
        });

  const compilation = canonicalizeCompilationArtifacts({
    fileId: parsed.id,
    diagnostics: parseDiagnostics,
    topLevel: sourceFiles.flatMap(summarizeTopLevel),
    semantics:
      sourceModules.length === 0
        ? classifyDslSemantics(parsed)
        : sourceModules.flatMap((module) =>
            classifyDslSemantics(module.file, {
              importedFunctions: module.importedFunctions,
              projectModule: true,
            }),
          ),
    pipelineDiagnostics: resolveDiagnostics(pipelineDiagnostics, diagnosticPolicy),
    compilerDiagnostics: resolveDiagnostics(compilerDiagnostics, diagnosticPolicy),
    executionMode: 'executed-javascript',
    ...(environment.prototypes === undefined
      ? {}
      : { prototypeIdentity: environment.prototypes.identity }),
    ...(entityReplayContext === undefined
      ? {}
      : {
          entityReplayContext,
          entityReplayIdentity: entityReplayContextIdentity(entityReplayContext),
        }),
    ...(elaborationJavaScript === undefined ? {} : { elaborationJavaScript }),
    ...(hasDefaultFreeSignal || plan === undefined ? {} : { plan }),
    ...(hasDefaultFreeSignal || resolvedCircuit === undefined ? {} : { resolvedCircuit }),
    ...(requiredParameterIds.length > 0 || hasDefaultFreeSignal
      ? { requiredParameterIds: Object.freeze(requiredParameterIds) }
      : {}),
    ...(hasDefaultFreeSignal || execution === undefined ? {} : { execution }),
  } as unknown as Record<string, any>) as unknown as LocalSourceCompilation;
  nativeBlueprintProfileContextByCompilation.set(compilation, {
    ...(environment.prototypes === undefined ? {} : { prototypes: environment.prototypes }),
    ...(environment.trustedEntityReplayContext === undefined
      ? {}
      : { trustedEntityReplayContext: environment.trustedEntityReplayContext }),
  });
  if (capturedParameters !== undefined) {
    capturedParametersByCompilation.set(compilation, {
      source: capturedParameters,
      ...(environment.prototypes === undefined ? {} : { prototypes: environment.prototypes }),
      ...(privateExecution === undefined ? {} : { execution: privateExecution }),
      ...(plan === undefined ? {} : { plan }),
      ...(privateResolvedCircuit === undefined ? {} : { resolvedCircuit: privateResolvedCircuit }),
      ...(environment.nativeDeciderAssets === undefined
        ? {}
        : { nativeDeciderAssets: environment.nativeDeciderAssets }),
    });
  }
  if (environment.nativeDeciderAssets !== undefined) {
    nativeDeciderAssetContextByCompilation.set(compilation, environment.nativeDeciderAssets);
  }
  if (hasSourceParameterDeclarations) parameterSourceArtifacts.add(compilation);
  return compilation;
}

/** Returns reach facts captured by the same trusted provider/profile context as this compilation. */
export function sourceCompilationCircuitWireReachProfiles(
  compilation: LocalSourceCompilation,
): readonly CircuitWireReachProfileFact[] | undefined {
  const context = nativeBlueprintProfileContextByCompilation.get(compilation);
  const provider = context?.prototypes;
  const trusted = context?.trustedEntityReplayContext;
  if (
    provider === undefined ||
    trusted === undefined ||
    provider.capabilities.entities !== true ||
    provider.identity !== trusted.database.identity ||
    provider.schemaVersion !== trusted.database.schemaVersion
  ) {
    return undefined;
  }
  const footprintReachDatabaseTrusted =
    trusted.source === 'provider' &&
    provider.environment.factorioVersion === '2.1.24' &&
    provider.identity === spaceAge2124FootprintReachDatabaseIdentity &&
    trusted.database.identity === spaceAge2124FootprintReachDatabaseIdentity;
  const standardNames = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const profiles: CircuitWireReachProfileFact[] = [];
  for (const name of standardNames) {
    const prototype = provider.getEntity(name);
    if (prototype === undefined) continue;
    const canonical = createCanonicalCombinatorProfile(prototype, trusted.database);
    if (canonical === undefined) continue;
    const profile = trusted.profiles.find(
      (candidate) =>
        candidate.synthetic === false &&
        candidate.ref.prototypeKey === canonical.ref.prototypeKey &&
        candidate.ref.profileId === canonical.ref.profileId &&
        candidate.ref.database.schemaVersion === canonical.ref.database.schemaVersion &&
        candidate.ref.database.identity === canonical.ref.database.identity &&
        JSON.stringify(candidate) === JSON.stringify(canonical),
    );
    if (profile === undefined) continue;
    const hasUsableReach =
      typeof prototype.circuitWireMaxDistance === 'number' &&
      Number.isFinite(prototype.circuitWireMaxDistance) &&
      prototype.circuitWireMaxDistance >= 0;
    const supportsOrientedFootprintReach =
      footprintReachDatabaseTrusted &&
      (name === 'constant-combinator' || name === 'arithmetic-combinator') &&
      hasUsableReach &&
      Number.isSafeInteger(prototype.tileWidth) &&
      prototype.tileWidth! > 0 &&
      Number.isSafeInteger(prototype.tileHeight) &&
      prototype.tileHeight! > 0;
    profiles.push({
      profile: profile.ref,
      ...(prototype.circuitWireMaxDistance === undefined
        ? {}
        : { circuitWireMaxDistance: prototype.circuitWireMaxDistance }),
      ...(supportsOrientedFootprintReach
        ? { reachFootprint: { width: prototype.tileWidth!, height: prototype.tileHeight! } }
        : {}),
    });
  }
  return Object.freeze(profiles);
}

/** Returns provider-backed tile reservation estimates for the exact physical Entity profiles. */
export function sourceCompilationPlacementFootprints(
  compilation: LocalSourceCompilation,
  circuit: NativeCircuitIr,
): readonly NativeBlueprintEntityFootprintFact[] | undefined {
  const context = nativeBlueprintProfileContextByCompilation.get(compilation);
  const provider = context?.prototypes;
  const trusted = context?.trustedEntityReplayContext;
  if (
    provider === undefined ||
    trusted === undefined ||
    trusted.source !== 'provider' ||
    provider.capabilities.entities !== true ||
    provider.identity !== trusted.database.identity ||
    provider.schemaVersion !== trusted.database.schemaVersion
  ) {
    return undefined;
  }

  const facts = new Map<string, NativeBlueprintEntityFootprintFact>();
  for (const entity of circuit.entities ?? []) {
    let profile: ReturnType<typeof resolveEntityReplayProfile>;
    try {
      profile = resolveEntityReplayProfile(entity.profile, trusted);
    } catch {
      continue;
    }
    if (profile.synthetic) continue;
    const prototype = provider.getEntity(profile.ref.prototypeKey);
    if (
      prototype === undefined ||
      prototype.key !== profile.ref.prototypeKey ||
      prototype.name !== entity.prototypeName ||
      !Number.isSafeInteger(prototype.tileWidth) ||
      !Number.isSafeInteger(prototype.tileHeight) ||
      prototype.tileWidth! < 1 ||
      prototype.tileHeight! < 1
    ) {
      continue;
    }
    const key = JSON.stringify([
      profile.ref.database.identity,
      profile.ref.database.schemaVersion,
      profile.ref.prototypeKey,
      profile.ref.profileId,
    ]);
    facts.set(
      key,
      Object.freeze({
        profile: profile.ref,
        width: prototype.tileWidth!,
        height: prototype.tileHeight!,
      }),
    );
  }
  return Object.freeze(
    [...facts.values()].sort(
      (left, right) =>
        (left.profile.prototypeKey < right.profile.prototypeKey
          ? -1
          : left.profile.prototypeKey > right.profile.prototypeKey
            ? 1
            : 0) ||
        (left.profile.profileId < right.profile.profileId
          ? -1
          : left.profile.profileId > right.profile.profileId
            ? 1
            : 0),
    ),
  );
}

interface TrustedConstantRelayPreviewFacts {
  readonly profile: EntityProfileRef;
  readonly reachFact: CircuitWireReachProfileFact;
  readonly footprintFact: NativeBlueprintEntityFootprintFact;
}

type ConstantRelayPreviewSelection =
  | { readonly available: true; readonly facts: TrustedConstantRelayPreviewFacts }
  | { readonly available: false; readonly reason: string };

function trustedConstantRelayPreviewSelection(
  compilation: LocalSourceCompilation,
): ConstantRelayPreviewSelection {
  const context = nativeBlueprintProfileContextByCompilation.get(compilation);
  const provider = context?.prototypes;
  const trusted = context?.trustedEntityReplayContext;
  if (
    provider === undefined ||
    trusted === undefined ||
    trusted.source !== 'provider' ||
    provider.capabilities.entities !== true ||
    provider.identity !== trusted.database.identity ||
    provider.schemaVersion !== trusted.database.schemaVersion
  ) {
    return {
      available: false,
      reason: 'this compilation has no matching trusted Entity prototype provider',
    };
  }

  const prototype = provider.getEntity('constant-combinator');
  if (prototype === undefined || prototype.key !== 'entity:constant-combinator') {
    return {
      available: false,
      reason: 'the selected provider has no Constant-combinator prototype',
    };
  }
  const canonical = createCanonicalCombinatorProfile(prototype, trusted.database);
  const profile =
    canonical === undefined
      ? undefined
      : trusted.profiles.find(
          (candidate) =>
            candidate.synthetic === false &&
            JSON.stringify(candidate) === JSON.stringify(canonical),
        );
  if (profile === undefined) {
    return {
      available: false,
      reason: 'the selected provider has no matching trusted canonical Constant-combinator profile',
    };
  }
  if (
    typeof prototype.circuitWireMaxDistance !== 'number' ||
    !Number.isFinite(prototype.circuitWireMaxDistance) ||
    prototype.circuitWireMaxDistance <= 0
  ) {
    return {
      available: false,
      reason: 'the trusted Constant-combinator profile lacks finite positive circuit wire reach',
    };
  }
  if (
    !Number.isSafeInteger(prototype.tileWidth) ||
    prototype.tileWidth! <= 0 ||
    !Number.isSafeInteger(prototype.tileHeight) ||
    prototype.tileHeight! <= 0
  ) {
    return {
      available: false,
      reason: 'the trusted Constant-combinator profile lacks positive integer tile dimensions',
    };
  }

  const reachProfile = sourceCompilationCircuitWireReachProfiles(compilation)?.find(
    (candidate) =>
      candidate.profile.prototypeKey === profile.ref.prototypeKey &&
      candidate.profile.profileId === profile.ref.profileId &&
      candidate.profile.database.schemaVersion === profile.ref.database.schemaVersion &&
      candidate.profile.database.identity === profile.ref.database.identity,
  );

  return {
    available: true,
    facts: {
      profile: profile.ref,
      reachFact: {
        profile: profile.ref,
        circuitWireMaxDistance: prototype.circuitWireMaxDistance,
        ...(reachProfile?.reachFootprint === undefined
          ? {}
          : { reachFootprint: reachProfile.reachFootprint }),
      },
      footprintFact: {
        profile: profile.ref,
        width: prototype.tileWidth!,
        height: prototype.tileHeight!,
      },
    },
  };
}

/** Reports why an opt-in relay preview cannot use this compilation's provider facts. */
export function sourceCompilationModeledCircuitRelayUnavailableReason(
  compilation: LocalSourceCompilation,
): string | undefined {
  const selection = trustedConstantRelayPreviewSelection(compilation);
  return selection.available ? undefined : selection.reason;
}

function entityProfileRefKey(profile: EntityProfileRef): string {
  return JSON.stringify([
    profile.database.identity,
    profile.database.schemaVersion,
    profile.prototypeKey,
    profile.profileId,
  ]);
}

function projectionOptionsWithTrustedConstantRelay(
  options: NativeBlueprintProjectionOptions,
  facts: TrustedConstantRelayPreviewFacts,
): NativeBlueprintProjectionOptions {
  const key = entityProfileRefKey(facts.profile);
  return {
    ...options,
    modeledWireReach: true,
    circuitWireReachProfiles: [
      ...(options.circuitWireReachProfiles ?? []).filter(
        ({ profile }) => entityProfileRefKey(profile) !== key,
      ),
      facts.reachFact,
    ],
    placementFootprints: [
      ...(options.placementFootprints ?? []).filter(
        ({ profile }) => entityProfileRefKey(profile) !== key,
      ),
      facts.footprintFact,
    ],
    internalRelayPreview: { profile: facts.profile },
  };
}

function jsonProjectionFromNativeProjection(
  projection: ReturnType<typeof buildNativeBlueprintProjection>,
): BlueprintJsonProjection {
  return Object.freeze({
    blueprint: emitNativeBlueprintJson(projection.fcir),
    presentation: projection.presentation,
    ...(projection.placementAdvisories === undefined
      ? {}
      : { placementAdvisories: projection.placementAdvisories }),
    ...(projection.circuitWireReachAdvisories === undefined
      ? {}
      : { circuitWireReachAdvisories: projection.circuitWireReachAdvisories }),
  });
}

function publicJsonOptionsFromProjectionOptions(
  options: NativeBlueprintProjectionOptions,
): BlueprintJsonOptions {
  return {
    label: options.label,
    maxDeciderConditionRows: options.maxDeciderConditionRows,
    ...(options.nativeHeader === undefined ? {} : { nativeHeader: options.nativeHeader }),
    ...(options.playerDescriptionsBySourceIdentity === undefined
      ? {}
      : { playerDescriptionsBySourceIdentity: options.playerDescriptionsBySourceIdentity }),
    ...(options.circuitWireReachProfiles === undefined
      ? {}
      : { circuitWireReachProfiles: options.circuitWireReachProfiles }),
    ...(options.placementFootprints === undefined
      ? {}
      : { placementFootprints: options.placementFootprints }),
    ...(options.reportUnknownReachStatus === undefined
      ? {}
      : { reportUnknownReachStatus: options.reportUnknownReachStatus }),
    ...(options.modeledWireReach === undefined
      ? {}
      : { modeledWireReach: options.modeledWireReach }),
  };
}

/** Merges provider-owned reach and placement estimates into one export projection. */
export function sourceCompilationBlueprintProjectionOptions(
  compilation: LocalSourceCompilation,
  circuit: NativeCircuitIr,
  options: NativeBlueprintProjectionOptions,
): NativeBlueprintProjectionOptions {
  const reachProfiles = sourceCompilationCircuitWireReachProfiles(compilation);
  const placementFootprints = sourceCompilationPlacementFootprints(compilation, circuit);
  return {
    ...options,
    ...(reachProfiles === undefined ? {} : { circuitWireReachProfiles: reachProfiles }),
    ...(placementFootprints === undefined ? {} : { placementFootprints }),
  };
}

/** Builds one concrete JSON and sidecar projection using only this compilation's selected profile. */
export function sourceCompilationBlueprintProjection(
  compilation: LocalSourceCompilation,
  circuit: NativeCircuitIr,
  options: SourceCompilationBlueprintProjectionOptions = {},
): BlueprintJsonProjection {
  const projectionOptions = sourceCompilationBlueprintProjectionOptions(compilation, circuit, {
    label: options.label ?? 'CombLang generated circuit',
    maxDeciderConditionRows: options.maxDeciderConditionRows ?? 1024,
    ...(options.nativeHeader === undefined ? {} : { nativeHeader: options.nativeHeader }),
    ...(options.playerDescriptionsBySourceIdentity === undefined
      ? {}
      : { playerDescriptionsBySourceIdentity: options.playerDescriptionsBySourceIdentity }),
    ...(options.reportUnknownReachStatus === undefined
      ? {}
      : { reportUnknownReachStatus: options.reportUnknownReachStatus }),
    ...(options.modeledWireReach === undefined
      ? {}
      : { modeledWireReach: options.modeledWireReach }),
    ...(options.circuitWireReachProfiles === undefined
      ? {}
      : { circuitWireReachProfiles: options.circuitWireReachProfiles }),
    ...(options.placementFootprints === undefined
      ? {}
      : { placementFootprints: options.placementFootprints }),
  });
  if (options.modeledCircuitRelays === true) {
    const selection = trustedConstantRelayPreviewSelection(compilation);
    if (selection.available) {
      return jsonProjectionFromNativeProjection(
        buildNativeBlueprintProjection(
          circuit,
          projectionOptionsWithTrustedConstantRelay(projectionOptions, selection.facts),
        ),
      );
    }
  }
  return generateBlueprintJsonProjection(
    circuit,
    publicJsonOptionsFromProjectionOptions(projectionOptions),
  );
}

/** Returns reach advisories for one exact concrete circuit without emitting a native document. */
export function sourceCompilationCircuitWireReachAdvisories(
  compilation: LocalSourceCompilation,
  circuit: NativeCircuitIr,
): readonly CircuitWireReachAdvisory[] | undefined {
  const reachProfiles = sourceCompilationCircuitWireReachProfiles(compilation);
  if (reachProfiles === undefined) return undefined;
  return sourceCompilationBlueprintAdvisories(compilation, circuit).filter(
    (advisory): advisory is CircuitWireReachAdvisory => 'networkId' in advisory,
  );
}

/** Returns detached placement and reach findings for one exact circuit without emitting JSON. */
export function sourceCompilationBlueprintAdvisories(
  compilation: LocalSourceCompilation,
  circuit: NativeCircuitIr,
): readonly BlueprintExportAdvisory[] {
  const projection = sourceCompilationBlueprintProjection(compilation, circuit, {
    ...(sourceCompilationCircuitWireReachProfiles(compilation) === undefined
      ? {}
      : { reportUnknownReachStatus: true }),
  });
  return Object.freeze([
    ...(projection.circuitWireReachAdvisories ?? []),
    ...(projection.placementAdvisories ?? []),
  ]);
}

/** Lists nominal declarations for the owning host without adding them to the transport artifact. */
export function listSourceCompilationParameters(
  compilation: LocalSourceCompilation,
): readonly SourceCompilationParameter[] {
  const state = capturedParametersByCompilation.get(compilation);
  if (state === undefined) return Object.freeze([]);
  return Object.freeze(
    state.source.parameters.map(({ handle, registration }) => {
      const resolvedDefault = state.source.resolvedNumberDefaults?.declarations.find(
        (declaration) => declaration.handle === handle,
      )?.defaultValue;
      const defaultValue = registration.defaultValue ?? resolvedDefault;
      const source = registration.source;
      if (source === undefined) {
        throw new Error('Captured source parameters must have a source span.');
      }
      return Object.freeze({
        parameter: handle,
        kind: registration.kind,
        label: registration.label,
        ...(defaultValue === undefined ? {} : { defaultValue }),
        source,
        ...(registration.metadata === undefined ? {} : { metadata: registration.metadata }),
      });
    }),
  );
}

/** Internal host-only provenance for validating one concrete source parameter binding. */
export function sourceCompilationParameterBindingSource(
  compilation: LocalSourceCompilation,
  parameter: BlueprintParameterHandle,
): SourceSpan | undefined {
  return capturedParametersByCompilation
    .get(compilation)
    ?.source.signalParameterUseSources.get(parameter);
}

function readSourceParameterBindings(
  source: ExecutedElaborationWithBlueprintParameters,
  bindings: readonly BlueprintParameterBinding[],
): ReturnType<typeof readBlueprintParameterBindings> {
  try {
    return readBlueprintParameterBindings(source.session, bindings);
  } catch (error) {
    if (error instanceof BlueprintParameterError && error.span !== undefined) {
      const declaration = source.parameters.find(
        ({ handle, registration }) =>
          registration.kind === 'signal' &&
          registration.source?.fileId === error.span!.fileId &&
          registration.source.start === error.span!.start &&
          registration.source.end === error.span!.end &&
          source.signalParameterUseSources.get(handle) !== undefined,
      );
      const useSource =
        declaration === undefined
          ? undefined
          : source.signalParameterUseSources.get(declaration.handle);
      if (useSource !== undefined) {
        const detail = error.message.startsWith(`${error.path}: `)
          ? error.message.slice(error.path.length + 2)
          : error.message;
        throw new BlueprintParameterError(error.code, error.path, detail, useSource);
      }
    }
    throw error;
  }
}

function sourceTemplateUsedParameters(
  source: ExecutedElaborationWithBlueprintParameters,
): ReadonlySet<BlueprintParameterHandle> {
  const used = new Set<BlueprintParameterHandle>();
  const add = (parameters: readonly BlueprintParameterHandle[]): void => {
    for (const parameter of parameters) used.add(parameter);
  };
  source.constantTemplates.forEach((capture, index) => {
    add(
      inspectConstantConfigurationTemplate(capture.template, `$.constantTemplates[${index}]`)
        .usedParameters,
    );
  });
  source.arithmeticTemplates.forEach((capture, index) => {
    add(
      inspectArithmeticConfigurationTemplate(capture.template, `$.arithmeticTemplates[${index}]`)
        .usedParameters,
    );
  });
  source.deciderTemplates.forEach((capture, index) => {
    add(
      inspectDeciderConfigurationTemplate(capture.template, `$.deciderTemplates[${index}]`)
        .usedParameters,
    );
  });
  source.selectorTemplates.forEach((capture, index) => {
    add(
      inspectSelectorConfigurationTemplate(capture.template, `$.selectorTemplates[${index}]`)
        .usedParameters,
    );
  });
  return used;
}

function nativeFormulaDependencyParameters(
  declarations: readonly NativeFormulaDependencyDeclaration[],
  roots: ReadonlySet<BlueprintParameterHandle>,
): ReadonlySet<BlueprintParameterHandle> {
  const numericVariableOwners = new Map<string, NativeFormulaDependencyDeclaration[]>();
  for (const declaration of declarations) {
    if (declaration.kind !== 'number' || declaration.metadata === undefined) continue;
    const variableDescriptor = Object.getOwnPropertyDescriptor(declaration.metadata, 'variable');
    const variable =
      variableDescriptor !== undefined && 'value' in variableDescriptor
        ? variableDescriptor.value
        : undefined;
    if (typeof variable !== 'string') continue;
    const owners = numericVariableOwners.get(variable) ?? [];
    owners.push(declaration);
    numericVariableOwners.set(variable, owners);
  }

  const declarationIndexByParameter = new Map(
    declarations.map((declaration, index) => [declaration.parameter, index]),
  );
  const queue = declarations.filter(
    (declaration) => declaration.kind === 'number' && roots.has(declaration.parameter),
  );
  const queued = new Set(queue.map(({ parameter }) => parameter));
  const scanned = new Set<BlueprintParameterHandle>();
  const dependencies = new Set<BlueprintParameterHandle>();
  for (let index = 0; index < queue.length; index += 1) {
    const declaration = queue[index]!;
    if (scanned.has(declaration.parameter)) continue;
    scanned.add(declaration.parameter);
    const formulaDescriptor = Object.getOwnPropertyDescriptor(
      declaration.metadata ?? {},
      'formula',
    );
    const formula =
      formulaDescriptor !== undefined && 'value' in formulaDescriptor
        ? formulaDescriptor.value
        : undefined;
    if (typeof formula !== 'string') continue;

    const analysis = analyzeNativeFormulaReferences(formula);
    if (analysis.kind !== 'understood') continue;
    for (const identifier of analysis.identifiers) {
      const owners = numericVariableOwners.get(identifier);
      if (owners === undefined || owners.length === 0) continue;
      const formulaIndex = declarationIndexByParameter.get(declaration.parameter)!;
      if (owners.length > 1) {
        throw new BlueprintParameterError(
          'CP1002',
          `$.parameters[${formulaIndex}].metadata.formula`,
          `native formula dependency ${JSON.stringify(identifier)} has multiple numeric variable owners; dependency analysis is ambiguous.`,
          declaration.source,
        );
      }
      const dependency = owners[0]!;
      dependencies.add(dependency.parameter);
      if (!queued.has(dependency.parameter)) {
        queued.add(dependency.parameter);
        queue.push(dependency);
      }
    }
  }
  return dependencies;
}

function capturedNativeFormulaDependencyDeclarations(
  source: ExecutedElaborationWithBlueprintParameters,
): readonly NativeFormulaDependencyDeclaration[] {
  return source.parameters.map(({ handle, registration }) => {
    const sourceSpan = registration.source;
    if (sourceSpan === undefined) {
      throw new Error('Captured source parameters must have a source span.');
    }
    return {
      parameter: handle,
      kind: registration.kind,
      source: sourceSpan,
      ...(registration.metadata === undefined ? {} : { metadata: registration.metadata }),
    };
  });
}

function sourceConfigurationBindings(
  source: ExecutedElaborationWithBlueprintParameters,
  bindings: readonly BlueprintParameterBinding[],
): readonly BlueprintParameterBinding[] {
  const usedParameters = sourceTemplateUsedParameters(source);
  const formulaDependencies = nativeFormulaDependencyParameters(
    capturedNativeFormulaDependencyDeclarations(source),
    usedParameters,
  );
  return bindings.filter(
    ({ parameter }) => !formulaDependencies.has(parameter) || usedParameters.has(parameter),
  );
}

function effectiveSourceParameterBindings(
  source: ExecutedElaborationWithBlueprintParameters,
  bindings: readonly BlueprintParameterBinding[],
): readonly BlueprintParameterBinding[] {
  const overrides = readSourceParameterBindings(source, bindings);
  const resolvedDefaults = source.resolvedNumberDefaults;
  if (resolvedDefaults === undefined) {
    return overrides.map(({ parameter, value }) => ({ parameter, value }));
  }
  const overridden = new Set(overrides.map(({ parameter }) => parameter));
  const automaticDefaults = source.parameters.flatMap(({ handle, registration }) => {
    if (registration.kind !== 'number' || registration.defaultValue !== undefined) return [];
    const declaration = resolvedDefaults.declarations.find((item) => item.handle === handle);
    if (declaration === undefined) {
      throw new Error('Automatic NUMBER declaration lost its resolved host-local default.');
    }
    return overridden.has(handle) ? [] : [{ parameter: handle, value: declaration.defaultValue }];
  });
  return [...automaticDefaults, ...overrides.map(({ parameter, value }) => ({ parameter, value }))];
}

function concreteSourceParameterBindings(
  source: ExecutedElaborationWithBlueprintParameters,
  bindings: readonly BlueprintParameterBinding[],
): readonly BlueprintParameterBinding[] {
  const effective = effectiveSourceParameterBindings(source, bindings);
  const validated = effective;
  const bound = new Set(validated.map(({ parameter }) => parameter));
  for (const parameter of source.resolvedSignalTemplates?.requiredParameters ?? []) {
    if (bound.has(parameter)) continue;
    const index = source.parameters.findIndex((entry) => entry.handle === parameter);
    const registration = source.parameters[index]?.registration;
    throw new BlueprintParameterError(
      'CP1002',
      `$.parameters[${index}].value`,
      `Signal parameter "${registration?.label ?? parameter.label}" requires an explicit binding.`,
      source.signalParameterUseSources.get(parameter) ?? registration?.source,
    );
  }
  return Object.freeze(
    validated.map(({ parameter, value }) => {
      if (parameter.kind !== 'signal') return Object.freeze({ parameter, value });
      const declarationIndex = source.parameters.findIndex(({ handle }) => handle === parameter);
      const bindingSource = source.signalParameterUseSources.get(parameter);
      if (bindingSource === undefined) return Object.freeze({ parameter, value });
      const canonical = canonicalizeBlueprintParameterSignal(
        value,
        `$.parameters[${declarationIndex}].value`,
        bindingSource,
      );
      try {
        signalKey(canonical);
      } catch {
        throw new BlueprintParameterError(
          'CP1000',
          `$.parameters[${declarationIndex}].value`,
          'Signal parameter bindings require a concrete Signal identity.',
          bindingSource,
        );
      }
      return Object.freeze({ parameter, value: canonical });
    }),
  );
}

/** Binds this exact compilation's declarations into a fresh concrete NCIR. */
export function bindSourceCompilationParameters(
  compilation: LocalSourceCompilation,
  bindings: readonly BlueprintParameterBinding[] = [],
): NativeCircuitIr {
  const state = capturedParametersByCompilation.get(compilation);
  if (state === undefined) {
    throw new TypeError('Compilation has no host-local source parameter declarations.');
  }
  if (state.execution === undefined) {
    throw new TypeError('Compilation has no canonical execution available for parameter binding.');
  }
  const effectiveBindings = concreteSourceParameterBindings(state.source, bindings);
  const recipeIngredientResolutions = resolveSourceRecipeIngredientReferences(
    state.source.constantTemplates.map(({ template }) => template),
    state.source.selectorTemplates.map(({ template }) => template),
    state.prototypes,
    effectiveBindings,
    new Set(),
    state.source.resolvedNumberDefaults?.recipeIngredientAmountOriginalFor,
    state.source.arithmeticTemplates.map(({ template }) => template),
    state.source.deciderTemplates.map(({ template }) => template),
  );
  return bindCapturedSourceConfigurationTemplates(
    state.source,
    state.execution,
    sourceConfigurationBindings(state.source, effectiveBindings),
    recipeIngredientResolutions,
    state.source.resolvedNumberDefaults?.numericExpressionOriginalFor,
    state.source.resolvedNumberDefaults?.signalPropertyFor,
  );
}

/** Projects this exact compilation's native document, presentation owners and producers together. */
export function exportSourceCompilationNativeBlueprintProjection(
  compilation: LocalSourceCompilation,
  options: SourceCompilationNativeBlueprintProjectionOptions,
): SourceCompilationNativeBlueprintProjection {
  const { modeledCircuitRelays = false, ...nativeProjectionOptions } = options;
  const state = capturedParametersByCompilation.get(compilation);
  if (state === undefined) {
    throw new TypeError('Compilation has no host-local source parameter declarations.');
  }
  if (state.execution === undefined) {
    throw new TypeError('Compilation has no canonical execution available for parameter binding.');
  }
  if (state.resolvedCircuit === undefined || state.plan === undefined) {
    throw new TypeError(
      'Compilation has no private canonical template base for parameter binding.',
    );
  }
  function reject(path: string, message: string, source?: SourceSpan): never {
    throw new BlueprintParameterError('CP1002', path, message, source);
  }
  const declarations = listSourceCompilationParameters(compilation);
  const signalDeclarations = declarations.filter(({ kind }) => kind === 'signal');
  const signalInfoByParameter = new Map<
    BlueprintParameterHandle,
    {
      readonly declaration: SourceCompilationParameter;
      readonly original?: SignalId;
      readonly key?: string;
      readonly placeholder?: string;
    }
  >();
  const signalInfoByOriginalKey = new Map<
    string,
    {
      readonly declaration: SourceCompilationParameter;
      readonly original: SignalId;
      readonly key: string;
    }
  >();
  const signalInfoByOriginalName = new Map<
    string,
    {
      readonly declaration: SourceCompilationParameter;
      readonly original: SignalId;
      readonly key: string;
    }[]
  >();
  const fixedQualityUseKeysByParameter = new Map<BlueprintParameterHandle, Set<string>>();
  const templatePlaceholderNames = new Set(
    signalDeclarations.flatMap((declaration) => {
      const name = state.source.resolvedSignalTemplates?.placeholderFor(declaration.parameter);
      return name === undefined ? [] : [name];
    }),
  );
  for (const [index, declaration] of declarations.entries()) {
    if (declaration.kind === 'signal') {
      if (declaration.defaultValue === undefined) {
        const placeholder = state.source.resolvedSignalTemplates?.placeholderFor(
          declaration.parameter,
        );
        if (placeholder === undefined) {
          reject(
            `$.parameters[${index}]`,
            'default-free Signal declaration has no authenticated Constant, Arithmetic, Selector, or Decider condition input template allocation.',
            declaration.source,
          );
        }
        signalInfoByParameter.set(declaration.parameter, { declaration, placeholder });
        continue;
      }
      const original = declaration.defaultValue as SignalId;
      let key: string;
      try {
        key = signalKey(original);
      } catch {
        reject(
          `$.parameters[${index}].defaultValue`,
          'native Signal defaults must be concrete item, fluid, or virtual signals.',
          declaration.source,
        );
      }
      if (original.type !== 'item' && original.type !== 'fluid' && original.type !== 'virtual') {
        reject(
          `$.parameters[${index}].defaultValue`,
          'native Signal defaults must be concrete item, fluid, or virtual signals.',
          declaration.source,
        );
      }
      if (/^parameter-[0-9]+$/.test(original.name)) {
        reject(
          `$.parameters[${index}].defaultValue`,
          'native Signal defaults cannot use reserved parameter placeholder names.',
          declaration.source,
        );
      }
      const duplicate = signalInfoByOriginalKey.get(key!);
      if (duplicate !== undefined) {
        reject(
          `$.parameters[${index}].defaultValue`,
          `original signal ${JSON.stringify(original.name)} is already used by declaration ${JSON.stringify(duplicate.declaration.label)} at ${duplicate.declaration.source.fileId}:${duplicate.declaration.source.start}-${duplicate.declaration.source.end}.`,
          declaration.source,
        );
      }
      const sameName = signalInfoByOriginalName.get(original.name) ?? [];
      for (const sameNameInfo of sameName) {
        if (sameNameInfo.key !== key) {
          reject(
            `$.parameters[${index}].defaultValue`,
            `Signal declarations with the same name ${JSON.stringify(original.name)} have a different namespace or quality from declaration ${JSON.stringify(sameNameInfo.declaration.label)} at ${sameNameInfo.declaration.source.fileId}:${sameNameInfo.declaration.source.start}-${sameNameInfo.declaration.source.end}.`,
            declaration.source,
          );
        }
      }
      const info = Object.freeze({ declaration, original, key: key! });
      signalInfoByParameter.set(declaration.parameter, info);
      signalInfoByOriginalKey.set(key!, info);
      sameName.push(info);
      signalInfoByOriginalName.set(original.name, sameName);
      continue;
    }
    if (declaration.kind !== 'number') {
      reject(
        `$.parameters[${index}]`,
        'native source export supports only number declarations.',
        declaration.source,
      );
    }
    const original = declaration.defaultValue;
    if (
      typeof original !== 'number' ||
      !Number.isInteger(original) ||
      original < -2147483648 ||
      original > 2147483647
    ) {
      reject(
        `$.parameters[${index}].defaultValue`,
        'native original must be a signed int32 integer.',
        declaration.source,
      );
    }
  }
  const rememberFixedQualityUse = (
    value: unknown,
    session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'],
    path: string,
  ): void => {
    const signalUse = inspectBlueprintSignalParameterSourceView(value, session, path);
    if (signalUse?.fixedQuality === undefined) return;
    const info = signalInfoByParameter.get(signalUse.parameter);
    if (info?.original === undefined) return;
    const useKey = signalKey(
      signal(info.original.type, info.original.name, signalUse.fixedQuality),
    );
    const keys = fixedQualityUseKeysByParameter.get(signalUse.parameter) ?? new Set<string>();
    keys.add(useKey);
    fixedQualityUseKeysByParameter.set(signalUse.parameter, keys);
  };
  for (const [captureIndex, capture] of state.source.constantTemplates.entries()) {
    const session = inspectConstantConfigurationTemplate(
      capture.template,
      `$.constantTemplates[${captureIndex}]`,
    ).session;
    for (const [sectionIndex, section] of capture.template.sections.entries()) {
      for (const [filterIndex, filter] of section.filters.entries()) {
        rememberFixedQualityUse(
          filter.signal,
          session,
          `$.constantTemplates[${captureIndex}].sections[${sectionIndex}].filters[${filterIndex}].signal`,
        );
      }
    }
  }
  for (const [captureIndex, capture] of state.source.arithmeticTemplates.entries()) {
    const session = inspectArithmeticConfigurationTemplate(
      capture.template,
      `$.arithmeticTemplates[${captureIndex}]`,
    ).session;
    if (capture.template.output.kind === 'signal') {
      rememberFixedQualityUse(
        capture.template.output.signal,
        session,
        `$.arithmeticTemplates[${captureIndex}].output.signal`,
      );
    }
    for (const side of ['left', 'right'] as const) {
      const operand = capture.template[side];
      if (operand.kind === 'signal') {
        rememberFixedQualityUse(
          operand.signal,
          session,
          `$.arithmeticTemplates[${captureIndex}].${side}.signal`,
        );
      }
    }
  }
  for (const [captureIndex, capture] of state.source.selectorTemplates.entries()) {
    const session = inspectSelectorConfigurationTemplate(
      capture.template,
      `$.selectorTemplates[${captureIndex}]`,
    ).session;
    rememberFixedQualityUse(
      capture.template.operation === 'select' ? capture.template.index : capture.template.output,
      session,
      `$.selectorTemplates[${captureIndex}].${capture.template.operation === 'select' ? 'index' : 'output'}`,
    );
  }
  for (const [captureIndex, capture] of state.source.deciderTemplates.entries()) {
    const session = inspectDeciderConfigurationTemplate(
      capture.template,
      `$.deciderTemplates[${captureIndex}]`,
    ).session;
    const rememberCondition = (condition: DeciderTemplateCondition, path: string): void => {
      if (condition.kind !== 'compare') {
        condition.conditions.forEach((child, index) =>
          rememberCondition(child, `${path}.conditions[${index}]`),
        );
        return;
      }
      for (const side of ['left', 'right'] as const) {
        const input = condition[side];
        if (input.kind === 'signal') {
          rememberFixedQualityUse(input.signal, session, `${path}.${side}.signal`);
        }
      }
    };
    rememberCondition(capture.template.condition, `$.deciderTemplates[${captureIndex}].condition`);
    for (const key of ['outputs', 'elseOutputs'] as const) {
      capture.template[key]?.forEach((output, outputIndex) => {
        if (output.signal.kind === 'signal') {
          rememberFixedQualityUse(
            output.signal.signal,
            session,
            `$.deciderTemplates[${captureIndex}].${key}[${outputIndex}].signal`,
          );
        }
      });
    }
  }
  if (signalDeclarations.length > 0) {
    const firstSignal = signalDeclarations[0]!;
    const firstSignalIndex = declarations.indexOf(firstSignal);
    const signalPath = `$.parameters[${firstSignalIndex}]`;
    const producers = state.resolvedCircuit.ir.producers;
    const unsupportedProducer = producers.find(
      (producer) =>
        producer.kind !== 'constant' &&
        producer.kind !== 'arithmetic' &&
        producer.kind !== 'selector' &&
        producer.kind !== 'decider',
    );
    if (unsupportedProducer !== undefined) {
      reject(
        signalPath,
        'native Signal export requires every producer to be Constant, Arithmetic, Selector or Decider.',
        firstSignal.source,
      );
    }
    const linkedEntities = new Set(
      producers.flatMap((producer) => (producer.entityId === undefined ? [] : [producer.entityId])),
    );
    const unlinkedEntity = (state.resolvedCircuit.ir.entities ?? []).find(
      (entity) => !linkedEntities.has(entity.id),
    );
    if (unlinkedEntity !== undefined) {
      reject(
        signalPath,
        'native Signal export does not support unlinked physical Entities alongside Signal parameters.',
        firstSignal.source,
      );
    }
  }
  const used = new Set<BlueprintParameterHandle>();
  const reservedSignalPlaceholderNames = new Set<string>();
  type PendingNativeNumericFormula =
    | {
        readonly kind: 'decider-threshold-expression';
        readonly captureId: string;
        readonly conditionPath: readonly number[];
        readonly expression: unknown;
        readonly dependencies: readonly BlueprintParameterHandle[];
        readonly path: string;
        readonly source: SourceSpan;
        readonly session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'];
      }
    | {
        readonly kind: 'decider-output-count-expression';
        readonly captureId: string;
        readonly branch: 'outputs' | 'elseOutputs';
        readonly outputIndex: number;
        readonly expression: unknown;
        readonly dependencies: readonly BlueprintParameterHandle[];
        readonly path: string;
        readonly source: SourceSpan;
        readonly session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'];
      }
    | {
        readonly kind: 'arithmetic-operand-expression';
        readonly captureId: string;
        readonly side: 'first' | 'second';
        readonly expression: unknown;
        readonly dependencies: readonly BlueprintParameterHandle[];
        readonly path: string;
        readonly source: SourceSpan;
        readonly session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'];
      }
    | {
        readonly kind: 'constant-count-expression';
        readonly captureId: string;
        readonly sectionIndex: number;
        readonly filterIndex: number;
        readonly expression: unknown;
        readonly dependencies: readonly BlueprintParameterHandle[];
        readonly path: string;
        readonly source: SourceSpan;
        readonly session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'];
      }
    | {
        readonly kind: 'selector-index-expression';
        readonly captureId: string;
        readonly expression: unknown;
        readonly dependencies: readonly BlueprintParameterHandle[];
        readonly path: string;
        readonly source: SourceSpan;
        readonly session: ReturnType<typeof inspectConstantConfigurationTemplate>['session'];
      };
  const pendingNativeNumericFormulas: PendingNativeNumericFormula[] = [];
  const measuredNativeNumericFormulas: MeasuredNativeNumericFormula[] = [];
  const nativeNumericLiterals = new Map<number, string>();
  const allocatedSignalNames = new Map<BlueprintParameterHandle, string>();
  const allocatedSignalIndices = new Map<BlueprintParameterHandle, number>();
  const nativeExpressionAmountReferences = new Map<BlueprintSignalParameterHandle, Set<number>>();
  const reserveNativeNumericLiteral = (
    value: unknown,
    path: string,
    numericDomain: 'finite-number' | 'int32',
  ) => {
    if (typeof value === 'number') {
      const finalValue =
        numericDomain === 'int32' && Number.isSafeInteger(value) ? int32(value) : value;
      if (!nativeNumericLiterals.has(finalValue)) nativeNumericLiterals.set(finalValue, path);
    }
  };
  let formulaSession:
    ReturnType<typeof inspectConstantConfigurationTemplate>['session'] | undefined;
  let formulaRenderer: ReturnType<typeof createNativeNumericFormulaRenderer> | undefined;
  if (signalDeclarations.length > 0) {
    const concreteDeciderConditionSignals = (condition: LogicalDeciderCondition): SignalId[] => {
      if (condition.kind !== 'compare') {
        return condition.conditions.flatMap(concreteDeciderConditionSignals);
      }
      return [
        ...(condition.left.kind === 'signal' ? [condition.left.signal] : []),
        ...(condition.right.kind === 'signal' ? [condition.right.signal] : []),
      ];
    };
    for (const producer of state.resolvedCircuit.ir.producers) {
      if (
        producer.kind !== 'constant' &&
        producer.kind !== 'arithmetic' &&
        producer.kind !== 'selector' &&
        producer.kind !== 'decider'
      ) {
        continue;
      }
      const configuration =
        'configuration' in producer.config ? producer.config.configuration : undefined;
      const concreteSignals =
        producer.kind === 'constant'
          ? configuration === undefined
            ? (producer.config.outputs?.map(({ signal }) => signal) ?? [])
            : configuration.sections.flatMap((section) =>
                section.filters.map(({ signal }) => signal),
              )
          : producer.kind === 'arithmetic'
            ? [
                ...(producer.config.left.kind === 'signal' &&
                !canonicalBlueprintParameterHandle(producer.config.left.signal)
                  ? [producer.config.left.signal as SignalId]
                  : []),
                ...(producer.config.right.kind === 'signal' &&
                !canonicalBlueprintParameterHandle(producer.config.right.signal)
                  ? [producer.config.right.signal as SignalId]
                  : []),
                ...(producer.config.output.kind === 'signal' &&
                !canonicalBlueprintParameterHandle(producer.config.output.signal)
                  ? [producer.config.output.signal as SignalId]
                  : []),
              ]
            : producer.kind === 'selector'
              ? producer.config.operation === 'select'
                ? typeof producer.config.index !== 'number' &&
                  !canonicalBlueprintParameterHandle(producer.config.index)
                  ? [producer.config.index as SignalId]
                  : []
                : !canonicalBlueprintParameterHandle(producer.config.output)
                  ? [producer.config.output as SignalId]
                  : []
              : producer.kind === 'decider'
                ? [
                    ...concreteDeciderConditionSignals(producer.config.condition),
                    ...producer.config.outputs.flatMap((output) =>
                      output.signal.kind === 'signal' &&
                      !canonicalBlueprintParameterHandle(output.signal.signal)
                        ? [output.signal.signal]
                        : [],
                    ),
                    ...(producer.config.elseOutputs ?? []).flatMap((output) =>
                      output.signal.kind === 'signal' &&
                      !canonicalBlueprintParameterHandle(output.signal.signal)
                        ? [output.signal.signal]
                        : [],
                    ),
                  ]
                : [];
      for (const concreteSignal of concreteSignals) {
        const key = signalKey(concreteSignal);
        if (templatePlaceholderNames.has(concreteSignal.name)) continue;
        reservedSignalPlaceholderNames.add(concreteSignal.name);
        for (const sameName of signalInfoByOriginalName.get(concreteSignal.name) ?? []) {
          const parameter = sameName.declaration.parameter;
          if (sameName.key !== key && !fixedQualityUseKeysByParameter.get(parameter)?.has(key)) {
            reject(
              `$.parameters[${declarations.indexOf(sameName.declaration)}].defaultValue`,
              `${producer.kind === 'constant' ? 'Constant filter' : producer.kind === 'arithmetic' ? 'Arithmetic Signal field' : producer.kind === 'selector' ? 'Selector Signal field' : 'Decider Signal field'} ${JSON.stringify(concreteSignal.name)} has a different namespace or quality from the declared Signal default.`,
              sameName.declaration.source,
            );
          }
        }
      }
    }
  }
  const occurrences: ({
    captureId: string;
    path: string;
    source: SourceSpan;
  } & (
    | {
        kind: 'constant-count';
        sectionIndex: number;
        filterIndex: number;
        parameter: BlueprintParameterHandle;
      }
    | {
        kind: 'constant-count-expression';
        sectionIndex: number;
        filterIndex: number;
        measured: MeasuredNativeNumericFormula;
      }
    | {
        kind: 'constant-signal';
        sectionIndex: number;
        filterIndex: number;
        parameter: BlueprintParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'constant-ingredient-signal';
        sectionIndex: number;
        filterIndex: number;
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'constant-ingredient-amount';
        sectionIndex: number;
        filterIndex: number;
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'arithmetic-signal-output';
        parameter: BlueprintParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'arithmetic-signal-input';
        side: 'first' | 'second';
        parameter: BlueprintParameterHandle;
        fixedQuality?: string;
      }
    | { kind: 'arithmetic-operand'; side: 'first' | 'second'; parameter: BlueprintParameterHandle }
    | {
        kind: 'arithmetic-operand-expression';
        side: 'first' | 'second';
        measured: MeasuredNativeNumericFormula;
      }
    | {
        kind: 'arithmetic-operand-ingredient-amount';
        side: 'first' | 'second';
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'selector-index-expression';
        measured: MeasuredNativeNumericFormula;
      }
    | { kind: 'selector-index'; parameter: BlueprintParameterHandle }
    | {
        kind: 'selector-index-ingredient-signal';
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'selector-index-ingredient-amount';
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'decider-threshold';
        conditionPath: readonly number[];
        parameter: BlueprintParameterHandle;
      }
    | {
        kind: 'decider-threshold-ingredient-amount';
        conditionPath: readonly number[];
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'decider-condition-signal';
        conditionPath: readonly number[];
        side: 'left' | 'right';
        parameter: BlueprintSignalParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'decider-threshold-expression';
        conditionPath: readonly number[];
        measured: MeasuredNativeNumericFormula;
      }
    | {
        kind: 'decider-output-count';
        branch: 'outputs' | 'elseOutputs';
        outputIndex: number;
        parameter: BlueprintParameterHandle;
      }
    | {
        kind: 'decider-output-ingredient-amount';
        branch: 'outputs' | 'elseOutputs';
        outputIndex: number;
        parameter: BlueprintSignalParameterHandle;
        ingredientIndex: number;
      }
    | {
        kind: 'decider-output-count-expression';
        branch: 'outputs' | 'elseOutputs';
        outputIndex: number;
        measured: MeasuredNativeNumericFormula;
      }
    | {
        kind: 'decider-copy-output-signal';
        branch: 'outputs' | 'elseOutputs';
        outputIndex: number;
        parameter: BlueprintSignalParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'decider-constant-output-signal';
        branch: 'outputs' | 'elseOutputs';
        outputIndex: number;
        parameter: BlueprintSignalParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'selector-index-signal';
        parameter: BlueprintParameterHandle;
        fixedQuality?: string;
      }
    | {
        kind: 'selector-count-output';
        parameter: BlueprintParameterHandle;
        fixedQuality?: string;
      }
  ))[] = [];
  state.source.selectorTemplates.forEach((capture, captureIndex) => {
    const path = `$.selectorTemplates[${captureIndex}]`;
    const registration = inspectSelectorConfigurationTemplate(capture.template, path);
    const accepted = new Set<BlueprintParameterHandle>();
    if (capture.template.operation === 'select') {
      const index = capture.template.index;
      const indexPath = `${path}.index`;
      reserveNativeNumericLiteral(index, indexPath, 'int32');
      const ingredientReference = inspectBlueprintRecipeIngredientReference(index);
      if (ingredientReference !== undefined) {
        if (
          ingredientReference.session !== registration.session ||
          !signalInfoByParameter.has(ingredientReference.parameter)
        ) {
          reject(
            indexPath,
            'native source export supports only authenticated declared Signal ingredient references in the exact Selector select-index slot.',
            ingredientReference.source,
          );
        }
        accepted.add(ingredientReference.parameter);
        used.add(ingredientReference.parameter);
        if (ingredientReference.slot === 'signal') {
          occurrences.push({
            kind: 'selector-index-ingredient-signal',
            captureId: capture.captureId,
            parameter: ingredientReference.parameter,
            ingredientIndex: ingredientReference.index,
            path: indexPath,
            source: ingredientReference.source,
          });
        } else {
          occurrences.push({
            kind: 'selector-index-ingredient-amount',
            captureId: capture.captureId,
            parameter: ingredientReference.parameter,
            ingredientIndex: ingredientReference.index,
            path: indexPath,
            source: ingredientReference.source,
          });
        }
      } else if (isRegisteredBlueprintNumericExpression(index)) {
        let inspection;
        try {
          inspection = inspectRegisteredBlueprintNumericExpression(
            registration.session,
            index,
            indexPath,
          );
        } catch (error) {
          if (error instanceof BlueprintParameterError) {
            reject(
              indexPath,
              'native numeric formula export requires an authenticated expression owned by this compilation.',
              capture.source,
            );
          }
          throw error;
        }
        if (
          inspection.dependencies.length === 0 &&
          inspection.ingredientDependencies.length === 0 &&
          inspection.signalPropertyDependencies.length === 0
        ) {
          reject(
            indexPath,
            'native numeric formulas require at least one Number or ingredient amount dependency.',
            inspection.source ?? capture.source,
          );
        }
        if (formulaSession !== undefined && formulaSession !== registration.session) {
          reject(
            indexPath,
            'native numeric formulas must belong to one compilation parameter session.',
            capture.source,
          );
        }
        formulaSession = registration.session;
        for (const dependency of inspection.dependencies) {
          accepted.add(dependency);
          used.add(dependency);
        }
        for (const dependency of inspection.ingredientDependencies) {
          if (!signalInfoByParameter.has(dependency.parameter)) {
            reject(
              indexPath,
              'native amount formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          accepted.add(dependency.parameter);
          used.add(dependency.parameter);
          let byIndex = nativeExpressionAmountReferences.get(dependency.parameter);
          if (byIndex === undefined) {
            byIndex = new Set();
            nativeExpressionAmountReferences.set(dependency.parameter, byIndex);
          }
          byIndex.add(dependency.index);
        }
        for (const dependency of inspection.signalPropertyDependencies) {
          if (!signalInfoByParameter.has(dependency)) {
            reject(
              indexPath,
              'native stack-size formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          accepted.add(dependency);
          used.add(dependency);
        }
        pendingNativeNumericFormulas.push({
          kind: 'selector-index-expression',
          captureId: capture.captureId,
          expression: index,
          dependencies: inspection.dependencies,
          path: indexPath,
          source: inspection.source ?? capture.source,
          session: registration.session,
        });
      } else {
        const parameter = canonicalBlueprintParameterHandle(index);
        if (parameter !== undefined) {
          if (parameter.kind === 'number') {
            accepted.add(parameter);
            used.add(parameter);
            occurrences.push({
              kind: 'selector-index',
              captureId: capture.captureId,
              parameter,
              path: indexPath,
              source: capture.source,
            });
          } else {
            if (!signalInfoByParameter.has(parameter)) {
              reject(
                indexPath,
                'native source export supports only declared Signal parameters in the exact Selector select-index slot.',
                capture.source,
              );
            }
            accepted.add(parameter);
            used.add(parameter);
            const signalUse = inspectBlueprintSignalParameterSourceView(
              index,
              registration.session,
              indexPath,
            );
            occurrences.push({
              kind: 'selector-index-signal',
              captureId: capture.captureId,
              parameter,
              ...(signalUse?.fixedQuality === undefined
                ? {}
                : { fixedQuality: signalUse.fixedQuality }),
              path: indexPath,
              source: signalUse?.source ?? capture.source,
            });
          }
        }
      }
    } else {
      const outputPath = `${path}.output`;
      const parameter = canonicalBlueprintParameterHandle(capture.template.output);
      if (parameter !== undefined) {
        if (parameter.kind !== 'signal' || !signalInfoByParameter.has(parameter)) {
          reject(
            outputPath,
            'native source export supports only declared Signal parameters in the exact Selector count-output slot.',
            capture.source,
          );
        }
        accepted.add(parameter);
        used.add(parameter);
        const signalUse = inspectBlueprintSignalParameterSourceView(
          capture.template.output,
          registration.session,
          outputPath,
        );
        occurrences.push({
          kind: 'selector-count-output',
          captureId: capture.captureId,
          parameter,
          ...(signalUse?.fixedQuality === undefined
            ? {}
            : { fixedQuality: signalUse.fixedQuality }),
          path: outputPath,
          source: signalUse?.source ?? capture.source,
        });
      }
    }
    if (registration.usedParameters.some((parameter) => !accepted.has(parameter))) {
      reject(
        `${path}.${capture.template.operation === 'select' ? 'index' : 'output'}`,
        'native source export supports direct numeric or formula Selector indices and declared Signal parameters in exact select-index or count-output slots.',
        capture.source,
      );
    }
  });
  state.source.deciderTemplates.forEach((capture, captureIndex) => {
    const path = `$.deciderTemplates[${captureIndex}]`;
    const registration = inspectDeciderConfigurationTemplate(capture.template, path);
    const collectedIngredientAmountReferences = new Set<object>();
    const accepted = new Set<BlueprintParameterHandle>();
    for (const key of ['outputs', 'elseOutputs'] as const) {
      capture.template[key]?.forEach((output, index) => {
        const outputPath = `${path}.${key}[${index}]`;
        if (output.signal.kind === 'signal') {
          const parameter = canonicalBlueprintParameterHandle(output.signal.signal);
          if (parameter !== undefined) {
            if (
              (output.mode !== 'copy' && output.mode !== 'constant') ||
              parameter.kind !== 'signal' ||
              !signalInfoByParameter.has(parameter)
            ) {
              reject(
                `${outputPath}.signal`,
                'native source export supports declared Signal parameters in Decider constant and copied output Signal slots.',
                capture.source,
              );
            }
            accepted.add(parameter);
            used.add(parameter);
            const signalUse = inspectBlueprintSignalParameterSourceView(
              output.signal.signal,
              registration.session,
              `${outputPath}.signal`,
            );
            occurrences.push({
              kind:
                output.mode === 'copy'
                  ? 'decider-copy-output-signal'
                  : 'decider-constant-output-signal',
              captureId: capture.captureId,
              branch: key,
              outputIndex: index,
              parameter: parameter as BlueprintSignalParameterHandle,
              ...(signalUse?.fixedQuality === undefined
                ? {}
                : { fixedQuality: signalUse.fixedQuality }),
              path: `${outputPath}.signal`,
              source: signalUse?.source ?? capture.source,
            });
          }
        }
        if (output.mode !== 'constant') return;
        const valuePath = `${outputPath}.value`;
        if (typeof output.value === 'number') {
          reserveNativeNumericLiteral(output.value, valuePath, 'int32');
          return;
        }
        const amountReference = inspectBlueprintRecipeIngredientReference(output.value);
        if (amountReference !== undefined) {
          if (
            amountReference.slot !== 'amount' ||
            amountReference.session !== registration.session ||
            !signalInfoByParameter.has(amountReference.parameter)
          ) {
            reject(
              valuePath,
              'native source export supports only authenticated declared Signal ingredient amounts in exact Decider constant output count slots.',
              amountReference.source,
            );
          }
          collectedIngredientAmountReferences.add(amountReference.reference);
          accepted.add(amountReference.parameter);
          used.add(amountReference.parameter);
          occurrences.push({
            kind: 'decider-output-ingredient-amount',
            captureId: capture.captureId,
            branch: key,
            outputIndex: index,
            parameter: amountReference.parameter,
            ingredientIndex: amountReference.index,
            path: valuePath,
            source: amountReference.source,
          });
          return;
        }
        if (isRegisteredBlueprintNumericExpression(output.value)) {
          let inspection;
          try {
            inspection = inspectRegisteredBlueprintNumericExpression(
              registration.session,
              output.value,
              valuePath,
            );
          } catch (error) {
            if (error instanceof BlueprintParameterError) {
              reject(
                valuePath,
                'native numeric formula export requires an authenticated expression owned by this compilation.',
                capture.source,
              );
            }
            throw error;
          }
          if (
            inspection.dependencies.length === 0 &&
            inspection.ingredientDependencies.length === 0 &&
            inspection.signalPropertyDependencies.length === 0
          ) {
            reject(
              valuePath,
              'native numeric formulas require at least one numeric parameter, ingredient amount, or Signal property dependency.',
              inspection.source ?? capture.source,
            );
          }
          if (formulaSession !== undefined && formulaSession !== registration.session) {
            reject(
              valuePath,
              'native numeric formulas must belong to one compilation parameter session.',
              capture.source,
            );
          }
          formulaSession = registration.session;
          for (const dependency of inspection.dependencies) {
            accepted.add(dependency);
            used.add(dependency);
          }
          for (const dependency of inspection.ingredientDependencies) {
            if (!signalInfoByParameter.has(dependency.parameter)) {
              reject(
                valuePath,
                'native amount formulas require a declared owning Signal parameter.',
                dependency.source,
              );
            }
            accepted.add(dependency.parameter);
            used.add(dependency.parameter);
            collectedIngredientAmountReferences.add(dependency.reference);
            let byIndex = nativeExpressionAmountReferences.get(dependency.parameter);
            if (byIndex === undefined) {
              byIndex = new Set();
              nativeExpressionAmountReferences.set(dependency.parameter, byIndex);
            }
            byIndex.add(dependency.index);
          }
          for (const dependency of inspection.signalPropertyDependencies) {
            if (!signalInfoByParameter.has(dependency)) {
              reject(
                valuePath,
                'native stack-size formulas require a declared owning Signal parameter.',
                dependency.source,
              );
            }
            accepted.add(dependency);
            used.add(dependency);
          }
          pendingNativeNumericFormulas.push({
            kind: 'decider-output-count-expression',
            captureId: capture.captureId,
            branch: key,
            outputIndex: index,
            expression: output.value,
            dependencies: inspection.dependencies,
            path: valuePath,
            source: inspection.source ?? capture.source,
            session: registration.session,
          });
          return;
        }
        const parameter = canonicalBlueprintParameterHandle(output.value);
        if (parameter === undefined || parameter.kind !== 'number') {
          reject(
            valuePath,
            'native source export supports only direct number parameters in Decider constant output values.',
            capture.source,
          );
        }
        accepted.add(parameter);
        used.add(parameter);
        occurrences.push({
          kind: 'decider-output-count',
          captureId: capture.captureId,
          branch: key,
          outputIndex: index,
          parameter,
          path: `${outputPath}.value`,
          source: capture.source,
        });
      });
    }
    const collectThresholds = (
      condition: DeciderTemplateCondition,
      conditionPath: readonly number[],
      conditionSourcePath: string,
    ): void => {
      if (condition.kind !== 'compare') {
        condition.conditions.forEach((child, index) =>
          collectThresholds(
            child,
            [...conditionPath, index],
            `${conditionSourcePath}.conditions[${index}]`,
          ),
        );
        return;
      }
      for (const side of ['left', 'right'] as const) {
        const input = condition[side];
        if (input.kind !== 'signal') continue;
        const parameter = canonicalBlueprintParameterHandle(input.signal);
        if (parameter === undefined) continue;
        const operandPath = `${conditionSourcePath}.${side}.signal`;
        if (parameter.kind !== 'signal' || !signalInfoByParameter.has(parameter)) {
          reject(
            operandPath,
            'native source export supports only declared Signal parameters in exact Decider condition input slots.',
            capture.source,
          );
        }
        accepted.add(parameter);
        used.add(parameter);
        const signalUse = inspectBlueprintSignalParameterSourceView(
          input.signal,
          registration.session,
          operandPath,
        );
        occurrences.push({
          kind: 'decider-condition-signal',
          conditionPath,
          side,
          captureId: capture.captureId,
          parameter: parameter as BlueprintSignalParameterHandle,
          ...(signalUse?.fixedQuality === undefined
            ? {}
            : { fixedQuality: signalUse.fixedQuality }),
          path: operandPath,
          source: signalUse?.source ?? capture.source,
        });
      }
      if (condition.right.kind !== 'constant') return;
      const operandPath = `${conditionSourcePath}.right.value`;
      reserveNativeNumericLiteral(condition.right.value, operandPath, 'int32');
      const amountReference = inspectBlueprintRecipeIngredientReference(condition.right.value);
      if (amountReference !== undefined) {
        if (
          amountReference.slot !== 'amount' ||
          amountReference.session !== registration.session ||
          !signalInfoByParameter.has(amountReference.parameter)
        ) {
          reject(
            operandPath,
            'native source export supports only authenticated declared Signal ingredient amounts in exact Decider threshold slots.',
            amountReference.source,
          );
        }
        collectedIngredientAmountReferences.add(amountReference.reference);
        accepted.add(amountReference.parameter);
        used.add(amountReference.parameter);
        occurrences.push({
          kind: 'decider-threshold-ingredient-amount',
          captureId: capture.captureId,
          conditionPath,
          parameter: amountReference.parameter,
          ingredientIndex: amountReference.index,
          path: operandPath,
          source: amountReference.source,
        });
        return;
      }
      if (isRegisteredBlueprintNumericExpression(condition.right.value)) {
        let inspection;
        try {
          inspection = inspectRegisteredBlueprintNumericExpression(
            registration.session,
            condition.right.value,
            operandPath,
          );
        } catch (error) {
          if (error instanceof BlueprintParameterError) {
            reject(
              operandPath,
              'native numeric formula export requires an authenticated expression owned by this compilation.',
              capture.source,
            );
          }
          throw error;
        }
        if (
          inspection.dependencies.length === 0 &&
          inspection.ingredientDependencies.length === 0 &&
          inspection.signalPropertyDependencies.length === 0
        ) {
          reject(
            operandPath,
            'native numeric formulas require at least one numeric parameter, ingredient amount, or Signal property dependency.',
            inspection.source ?? capture.source,
          );
        }
        if (formulaSession !== undefined && formulaSession !== registration.session) {
          reject(
            operandPath,
            'native numeric formulas must belong to one compilation parameter session.',
            capture.source,
          );
        }
        formulaSession = registration.session;
        for (const dependency of inspection.dependencies) {
          accepted.add(dependency);
          used.add(dependency);
        }
        for (const dependency of inspection.ingredientDependencies) {
          if (!signalInfoByParameter.has(dependency.parameter)) {
            reject(
              operandPath,
              'native amount formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          accepted.add(dependency.parameter);
          used.add(dependency.parameter);
          collectedIngredientAmountReferences.add(dependency.reference);
          let byIndex = nativeExpressionAmountReferences.get(dependency.parameter);
          if (byIndex === undefined) {
            byIndex = new Set();
            nativeExpressionAmountReferences.set(dependency.parameter, byIndex);
          }
          byIndex.add(dependency.index);
        }
        for (const dependency of inspection.signalPropertyDependencies) {
          if (!signalInfoByParameter.has(dependency)) {
            reject(
              operandPath,
              'native stack-size formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          accepted.add(dependency);
          used.add(dependency);
        }
        pendingNativeNumericFormulas.push({
          kind: 'decider-threshold-expression',
          captureId: capture.captureId,
          conditionPath,
          expression: condition.right.value,
          dependencies: inspection.dependencies,
          path: operandPath,
          source: inspection.source ?? capture.source,
          session: registration.session,
        });
        return;
      }
      const parameter = canonicalBlueprintParameterHandle(condition.right.value);
      if (parameter !== undefined && parameter.kind === 'number') {
        accepted.add(parameter);
        used.add(parameter);
        occurrences.push({
          kind: 'decider-threshold',
          conditionPath,
          captureId: capture.captureId,
          parameter,
          path: operandPath,
          source: capture.source,
        });
      }
    };
    collectThresholds(capture.template.condition, [], `${path}.condition`);
    const unprojectedAmountReference = registration.recipeIngredientReferences.find(
      (reference) =>
        reference.slot === 'amount' &&
        !collectedIngredientAmountReferences.has(reference.reference),
    );
    if (unprojectedAmountReference !== undefined) {
      reject(
        path,
        'native source export supports ingredient amount references only in exact Decider threshold and constant output count slots.',
        unprojectedAmountReference.source,
      );
    }
    if (registration.usedParameters.some((parameter) => !accepted.has(parameter))) {
      reject(
        `${path}.condition`,
        'native source export supports only direct numeric Decider right thresholds and declared Signal parameters in condition input slots.',
        capture.source,
      );
    }
  });
  state.source.arithmeticTemplates.forEach((capture, captureIndex) => {
    const path = `$.arithmeticTemplates[${captureIndex}]`;
    const registration = inspectArithmeticConfigurationTemplate(capture.template, path);
    const acceptedSignals = new Set<BlueprintParameterHandle>();
    if (capture.template.output.kind === 'signal') {
      const outputPath = `${path}.output.signal`;
      const outputParameter = canonicalBlueprintParameterHandle(capture.template.output.signal);
      if (outputParameter !== undefined) {
        if (outputParameter.kind !== 'signal' || !signalInfoByParameter.has(outputParameter)) {
          reject(
            outputPath,
            'native source export supports only declared Signal parameters in exact Arithmetic output slots.',
            capture.source,
          );
        }
        acceptedSignals.add(outputParameter);
        used.add(outputParameter);
        const signalUse = inspectBlueprintSignalParameterSourceView(
          capture.template.output.signal,
          registration.session,
          outputPath,
        );
        occurrences.push({
          kind: 'arithmetic-signal-output',
          captureId: capture.captureId,
          parameter: outputParameter,
          ...(signalUse?.fixedQuality === undefined
            ? {}
            : { fixedQuality: signalUse.fixedQuality }),
          path: outputPath,
          source: signalUse?.source ?? capture.source,
        });
      }
    }
    for (const [key, side] of [
      ['left', 'first'],
      ['right', 'second'],
    ] as const) {
      const operand = capture.template[key];
      if (operand.kind === 'signal') {
        const operandParameter = canonicalBlueprintParameterHandle(operand.signal);
        if (operandParameter !== undefined) {
          if (operandParameter.kind !== 'signal' || !signalInfoByParameter.has(operandParameter)) {
            reject(
              `${path}.${key}.signal`,
              'native source export supports only declared Signal parameters in exact Arithmetic input slots.',
              capture.source,
            );
          }
          acceptedSignals.add(operandParameter);
          used.add(operandParameter);
          const signalUse = inspectBlueprintSignalParameterSourceView(
            operand.signal,
            registration.session,
            `${path}.${key}.signal`,
          );
          occurrences.push({
            kind: 'arithmetic-signal-input',
            side,
            captureId: capture.captureId,
            parameter: operandParameter,
            ...(signalUse?.fixedQuality === undefined
              ? {}
              : { fixedQuality: signalUse.fixedQuality }),
            path: `${path}.${key}.signal`,
            source: signalUse?.source ?? capture.source,
          });
        }
      }
      if (operand.kind !== 'constant') continue;
      const operandPath = `${path}.${key}.value`;
      const ingredientAmount = inspectBlueprintRecipeIngredientReference(operand.value);
      if (ingredientAmount !== undefined) {
        if (
          ingredientAmount.slot !== 'amount' ||
          ingredientAmount.session !== registration.session ||
          !signalInfoByParameter.has(ingredientAmount.parameter)
        ) {
          reject(
            operandPath,
            'native source export supports only authenticated declared Signal ingredient amounts in Arithmetic numeric operand slots.',
            ingredientAmount.source,
          );
        }
        acceptedSignals.add(ingredientAmount.parameter);
        used.add(ingredientAmount.parameter);
        occurrences.push({
          kind: 'arithmetic-operand-ingredient-amount',
          captureId: capture.captureId,
          side,
          parameter: ingredientAmount.parameter,
          ingredientIndex: ingredientAmount.index,
          path: operandPath,
          source: ingredientAmount.source,
        });
        continue;
      }
      reserveNativeNumericLiteral(operand.value, operandPath, 'int32');
      if (isRegisteredBlueprintNumericExpression(operand.value)) {
        let inspection;
        try {
          inspection = inspectRegisteredBlueprintNumericExpression(
            registration.session,
            operand.value,
            operandPath,
          );
        } catch (error) {
          if (error instanceof BlueprintParameterError) {
            reject(
              operandPath,
              'native numeric formula export requires an authenticated expression owned by this compilation.',
              capture.source,
            );
          }
          throw error;
        }
        if (
          inspection.dependencies.length === 0 &&
          inspection.ingredientDependencies.length === 0 &&
          inspection.signalPropertyDependencies.length === 0
        ) {
          reject(
            operandPath,
            'native numeric formulas require at least one numeric parameter, ingredient amount, or Signal property dependency.',
            inspection.source ?? capture.source,
          );
        }
        if (formulaSession !== undefined && formulaSession !== registration.session) {
          reject(
            operandPath,
            'native numeric formulas must belong to one compilation parameter session.',
            capture.source,
          );
        }
        formulaSession = registration.session;
        for (const dependency of inspection.dependencies) used.add(dependency);
        for (const dependency of inspection.ingredientDependencies) {
          if (!signalInfoByParameter.has(dependency.parameter)) {
            reject(
              operandPath,
              'native amount formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          acceptedSignals.add(dependency.parameter);
          used.add(dependency.parameter);
          let byIndex = nativeExpressionAmountReferences.get(dependency.parameter);
          if (byIndex === undefined) {
            byIndex = new Set();
            nativeExpressionAmountReferences.set(dependency.parameter, byIndex);
          }
          byIndex.add(dependency.index);
        }
        for (const dependency of inspection.signalPropertyDependencies) {
          if (!signalInfoByParameter.has(dependency)) {
            reject(
              operandPath,
              'native stack-size formulas require a declared owning Signal parameter.',
              dependency.source,
            );
          }
          acceptedSignals.add(dependency);
          used.add(dependency);
        }
        pendingNativeNumericFormulas.push({
          kind: 'arithmetic-operand-expression',
          captureId: capture.captureId,
          side,
          expression: operand.value,
          dependencies: inspection.dependencies,
          path: operandPath,
          source: inspection.source ?? capture.source,
          session: registration.session,
        });
        continue;
      }
      const parameter = canonicalBlueprintParameterHandle(operand.value);
      if (parameter === undefined) continue;
      used.add(parameter);
      occurrences.push({
        kind: 'arithmetic-operand',
        captureId: capture.captureId,
        side,
        parameter,
        path: operandPath,
        source: capture.source,
      });
    }
    if (
      registration.usedParameters.some(
        (parameter) => parameter.kind === 'signal' && !acceptedSignals.has(parameter),
      )
    ) {
      reject(
        path,
        'native source export supports Signal parameters only in exact Arithmetic input/output slots.',
        capture.source,
      );
    }
  });
  state.source.constantTemplates.forEach((capture, captureIndex) => {
    const path = `$.constantTemplates[${captureIndex}]`;
    const registration = inspectConstantConfigurationTemplate(capture.template, path);
    const collectedIngredientReferences = new Set<object>();
    const collectedIngredientAmountReferences = new Set<object>();
    const accepted = new Set<BlueprintParameterHandle>();
    capture.template.sections.forEach((section, sectionIndex) => {
      const sectionPath = `${path}.sections[${sectionIndex}]`;
      if (typeof section.multiplier !== 'number') {
        reject(
          `${sectionPath}.multiplier`,
          'native source export does not support symbolic multipliers.',
          capture.source,
        );
      }
      reserveNativeNumericLiteral(section.multiplier, `${sectionPath}.multiplier`, 'finite-number');
      section.filters.forEach((filter, filterIndex) => {
        const filterPath = `${sectionPath}.filters[${filterIndex}]`;
        reserveNativeNumericLiteral(filter.value, `${filterPath}.value`, 'int32');
        const amountReference = inspectBlueprintRecipeIngredientReference(filter.value);
        if (amountReference !== undefined) {
          if (
            amountReference.slot !== 'amount' ||
            amountReference.session !== registration.session ||
            !signalInfoByParameter.has(amountReference.parameter)
          ) {
            reject(
              `${filterPath}.value`,
              'native source export supports only authenticated declared Signal ingredient amounts in exact Constant filter count slots.',
              amountReference.source,
            );
          }
          collectedIngredientAmountReferences.add(amountReference.reference);
          accepted.add(amountReference.parameter);
          used.add(amountReference.parameter);
          occurrences.push({
            kind: 'constant-ingredient-amount',
            captureId: capture.captureId,
            sectionIndex,
            filterIndex,
            parameter: amountReference.parameter,
            ingredientIndex: amountReference.index,
            path: `${filterPath}.value`,
            source: amountReference.source,
          });
        }
        const ingredientReference = inspectBlueprintRecipeIngredientReference(filter.signal);
        if (ingredientReference !== undefined) {
          if (
            ingredientReference.slot !== 'signal' ||
            ingredientReference.session !== registration.session ||
            !signalInfoByParameter.has(ingredientReference.parameter)
          ) {
            reject(
              `${filterPath}.signal`,
              'native source export supports only authenticated declared Signal ingredient references in exact Constant filter slots.',
              ingredientReference.source,
            );
          }
          collectedIngredientReferences.add(ingredientReference.reference);
          accepted.add(ingredientReference.parameter);
          used.add(ingredientReference.parameter);
          occurrences.push({
            kind: 'constant-ingredient-signal',
            captureId: capture.captureId,
            sectionIndex,
            filterIndex,
            parameter: ingredientReference.parameter,
            ingredientIndex: ingredientReference.index,
            path: `${filterPath}.signal`,
            source: ingredientReference.source,
          });
        } else {
          const signalParameter = canonicalBlueprintParameterHandle(filter.signal);
          if (signalParameter !== undefined) {
            if (signalParameter.kind !== 'signal' || !signalInfoByParameter.has(signalParameter)) {
              reject(
                `${filterPath}.signal`,
                'native source export supports only declared Signal parameters in Constant filter slots.',
                capture.source,
              );
            }
            accepted.add(signalParameter);
            used.add(signalParameter);
            const signalUse = inspectBlueprintSignalParameterSourceView(
              filter.signal,
              registration.session,
              `${filterPath}.signal`,
            );
            occurrences.push({
              kind: 'constant-signal',
              captureId: capture.captureId,
              sectionIndex,
              filterIndex,
              parameter: signalParameter,
              ...(signalUse?.fixedQuality === undefined
                ? {}
                : { fixedQuality: signalUse.fixedQuality }),
              path: `${filterPath}.signal`,
              source: signalUse?.source ?? capture.source,
            });
          } else {
            const concreteSignal = filter.signal as SignalId;
            const key = signalKey(concreteSignal);
            reservedSignalPlaceholderNames.add(concreteSignal.name);
            for (const sameName of signalInfoByOriginalName.get(concreteSignal.name) ?? []) {
              if (sameName.key !== key) {
                reject(
                  `$.parameters[${declarations.indexOf(sameName.declaration)}].defaultValue`,
                  `Constant filter signal ${JSON.stringify(concreteSignal.name)} has a different namespace or quality from the declared Signal default.`,
                  sameName.declaration.source,
                );
              }
            }
          }
        }
        if (isRegisteredBlueprintNumericExpression(filter.value)) {
          let inspection;
          try {
            inspection = inspectRegisteredBlueprintNumericExpression(
              registration.session,
              filter.value,
              `${filterPath}.value`,
            );
          } catch (error) {
            if (error instanceof BlueprintParameterError) {
              reject(
                `${filterPath}.value`,
                'native formula export requires an authenticated expression owned by this compilation.',
                capture.source,
              );
            }
            throw error;
          }
          if (
            inspection.dependencies.length === 0 &&
            inspection.ingredientDependencies.length === 0 &&
            inspection.signalPropertyDependencies.length === 0
          ) {
            reject(
              `${filterPath}.value`,
              'native numeric formulas require at least one numeric parameter, ingredient amount, or Signal property dependency.',
              inspection.source ?? capture.source,
            );
          }
          if (formulaSession !== undefined && formulaSession !== registration.session) {
            reject(
              `${filterPath}.value`,
              'native numeric formulas must belong to one compilation parameter session.',
              capture.source,
            );
          }
          formulaSession = registration.session;
          for (const dependency of inspection.dependencies) {
            accepted.add(dependency);
            used.add(dependency);
          }
          for (const dependency of inspection.ingredientDependencies) {
            if (!signalInfoByParameter.has(dependency.parameter)) {
              reject(
                `${filterPath}.value`,
                'native amount formulas require a declared owning Signal parameter.',
                dependency.source,
              );
            }
            accepted.add(dependency.parameter);
            used.add(dependency.parameter);
            collectedIngredientAmountReferences.add(dependency.reference);
            let byIndex = nativeExpressionAmountReferences.get(dependency.parameter);
            if (byIndex === undefined) {
              byIndex = new Set();
              nativeExpressionAmountReferences.set(dependency.parameter, byIndex);
            }
            byIndex.add(dependency.index);
          }
          for (const dependency of inspection.signalPropertyDependencies) {
            if (!signalInfoByParameter.has(dependency)) {
              reject(
                `${filterPath}.value`,
                'native stack-size formulas require a declared owning Signal parameter.',
                dependency.source,
              );
            }
            accepted.add(dependency);
            used.add(dependency);
          }
          pendingNativeNumericFormulas.push({
            kind: 'constant-count-expression',
            captureId: capture.captureId,
            sectionIndex,
            filterIndex,
            expression: filter.value,
            dependencies: inspection.dependencies,
            path: `${filterPath}.value`,
            source: inspection.source ?? capture.source,
            session: registration.session,
          });
          return;
        }
        const parameter = canonicalBlueprintParameterHandle(filter.value);
        if (parameter === undefined) return;
        if (parameter.kind !== 'number') {
          reject(
            `${filterPath}.value`,
            'native source export supports only numeric Constant filter counts.',
            capture.source,
          );
        }
        accepted.add(parameter);
        used.add(parameter);
        occurrences.push({
          kind: 'constant-count',
          captureId: capture.captureId,
          sectionIndex,
          filterIndex,
          parameter,
          path: `${filterPath}.value`,
          source: capture.source,
        });
      });
    });
    const unprojectedIngredientReference = registration.recipeIngredientReferences.find(
      (reference) =>
        reference.slot === 'signal' && !collectedIngredientReferences.has(reference.reference),
    );
    if (unprojectedIngredientReference !== undefined) {
      reject(
        path,
        'native source export supports ingredient Signal references only in exact Constant filter Signal slots.',
        unprojectedIngredientReference.source,
      );
    }
    const unprojectedAmountReference = registration.recipeIngredientReferences.find(
      (reference) =>
        reference.slot === 'amount' &&
        !collectedIngredientAmountReferences.has(reference.reference),
    );
    if (unprojectedAmountReference !== undefined) {
      reject(
        path,
        'native source export supports ingredient amount references only in exact Constant filter count slots.',
        unprojectedAmountReference.source,
      );
    }
    if (registration.usedParameters.some((parameter) => !accepted.has(parameter))) {
      reject(
        path,
        'native source export does not support this symbolic Constant slot.',
        capture.source,
      );
    }
  });
  if (pendingNativeNumericFormulas.length > 0) {
    const firstFormula = pendingNativeNumericFormulas[0]!;
    const declarationsByParameter = new Map(
      declarations.map((declaration) => [declaration.parameter, declaration]),
    );
    const variableByParameter = new Map<BlueprintParameterHandle, string>();
    const variableOwners = new Map<string, SourceCompilationParameter>();
    const reservedVariables = new Set(['abs', 'log2', 'sign', 'max', 'min']);
    for (const [index, declaration] of declarations.entries()) {
      if (declaration.kind !== 'number') continue;
      const variable = declaration.metadata?.variable;
      if (variable === undefined) continue;
      if (
        typeof variable !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_]*$/.test(variable) ||
        reservedVariables.has(variable) ||
        /^p[0-9]+_/.test(variable)
      ) {
        reject(
          `$.parameters[${index}].metadata.variable`,
          'native numeric formula variables must be valid non-reserved identifiers.',
          declaration.source,
        );
      }
      const previous = variableOwners.get(variable);
      if (previous !== undefined) {
        reject(
          `$.parameters[${index}].metadata.variable`,
          `native numeric formula variable ${JSON.stringify(variable)} is already used by declaration ${JSON.stringify(previous.label)}.`,
          declaration.source,
        );
      }
      variableOwners.set(variable, declaration);
      variableByParameter.set(declaration.parameter, variable);
    }
    for (const formula of pendingNativeNumericFormulas) {
      for (const dependency of formula.dependencies) {
        const declaration = declarationsByParameter.get(dependency);
        if (declaration === undefined || declaration.kind !== 'number') {
          reject(
            formula.path,
            'native numeric formula dependency is not a number declaration owned by this compilation.',
            formula.source,
          );
        }
        const declarationIndex = declarations.indexOf(declaration);
        const metadata = declaration.metadata;
        if (metadata?.variable === undefined) {
          reject(
            `$.parameters[${declarationIndex}].metadata.variable`,
            'native numeric formula dependencies require an explicit variable name.',
            declaration.source,
          );
        }
        if (Object.hasOwn(metadata, 'formula') || metadata.dependent === true) {
          reject(
            `$.parameters[${declarationIndex}].metadata`,
            'native numeric formula dependencies must be direct leaf parameters without formula metadata.',
            declaration.source,
          );
        }
      }
    }
    const producers = state.resolvedCircuit.ir.producers;
    if (
      producers.some(
        (producer) =>
          producer.kind !== 'constant' &&
          producer.kind !== 'arithmetic' &&
          producer.kind !== 'decider' &&
          producer.kind !== 'selector',
      )
    ) {
      reject(
        firstFormula.path,
        'native numeric formula export requires every producer to be Constant, Arithmetic, Decider or Selector.',
        firstFormula.source,
      );
    }
    const linkedEntities = new Set(
      producers.flatMap((producer) => (producer.entityId === undefined ? [] : [producer.entityId])),
    );
    const unlinkedEntity = (state.resolvedCircuit.ir.entities ?? []).find(
      (entity) => !linkedEntities.has(entity.id),
    );
    if (unlinkedEntity !== undefined) {
      reject(
        firstFormula.path,
        'native numeric formula export does not support unlinked physical Entities.',
        firstFormula.source,
      );
    }
    const ownerSession = formulaSession;
    if (ownerSession === undefined) {
      reject(
        firstFormula.path,
        'native numeric formula session is unavailable.',
        firstFormula.source,
      );
    }
    const resolvedNumberBindings = (
      state.source.resolvedNumberDefaults?.declarations ?? []
    ).flatMap((declaration) =>
      declaration.kind === 'number'
        ? [{ parameter: declaration.handle, value: declaration.defaultValue }]
        : [],
    );
    formulaRenderer = createNativeNumericFormulaRenderer(
      ownerSession,
      (parameter) => variableByParameter.get(parameter),
      resolvedNumberBindings,
      (reference) => {
        const nativeIndex = allocatedSignalIndices.get(reference.parameter);
        return nativeIndex === undefined ? undefined : `p${nativeIndex}_i${reference.index + 1}`;
      },
      state.source.resolvedNumberDefaults?.numericExpressionOriginalFor,
      (parameter) => {
        const nativeIndex = allocatedSignalIndices.get(parameter);
        return nativeIndex === undefined ? undefined : `p${nativeIndex}_s`;
      },
      state.source.resolvedNumberDefaults?.signalPropertyFor,
    );
    for (const formula of pendingNativeNumericFormulas) {
      const measured = formulaRenderer.measure(formula.expression, formula.path);
      measuredNativeNumericFormulas.push(measured);
      if (formula.kind === 'decider-threshold-expression') {
        occurrences.push({
          kind: formula.kind,
          captureId: formula.captureId,
          conditionPath: formula.conditionPath,
          measured,
          path: formula.path,
          source: formula.source,
        });
      } else if (formula.kind === 'decider-output-count-expression') {
        occurrences.push({
          kind: formula.kind,
          captureId: formula.captureId,
          branch: formula.branch,
          outputIndex: formula.outputIndex,
          measured,
          path: formula.path,
          source: formula.source,
        });
      } else if (formula.kind === 'selector-index-expression') {
        occurrences.push({
          kind: formula.kind,
          captureId: formula.captureId,
          measured,
          path: formula.path,
          source: formula.source,
        });
      } else {
        occurrences.push(
          formula.kind === 'constant-count-expression'
            ? {
                kind: formula.kind,
                captureId: formula.captureId,
                sectionIndex: formula.sectionIndex,
                filterIndex: formula.filterIndex,
                measured,
                path: formula.path,
                source: formula.source,
              }
            : {
                kind: formula.kind,
                captureId: formula.captureId,
                side: formula.side,
                measured,
                path: formula.path,
                source: formula.source,
              },
        );
      }
    }
  }

  for (const dependency of nativeFormulaDependencyParameters(declarations, used)) {
    used.add(dependency);
  }

  const numberOriginals = new Map<number, SourceCompilationParameter>();
  const parameters: NativeBlueprintParameter[] = declarations.map((declaration, index) => {
    if (!used.has(declaration.parameter)) {
      reject(
        `$.parameters[${index}]`,
        'native source export does not support unused declarations.',
        declaration.source,
      );
    }
    if (declaration.kind === 'number') {
      const original = declaration.defaultValue as number;
      const first = numberOriginals.get(original);
      if (first !== undefined) {
        reject(
          `$.parameters[${index}].defaultValue`,
          `original ${String(original)} is already used by declaration ${JSON.stringify(first.label)} at ${first.source.fileId}:${first.source.start}-${first.source.end}.`,
          declaration.source,
        );
      }
      numberOriginals.set(original, declaration);
      return Object.freeze({
        type: 'number',
        number: String(original),
        name: declaration.label,
        ...declaration.metadata,
      });
    }
    const templatePlaceholder = state.source.resolvedSignalTemplates?.placeholderFor(
      declaration.parameter,
    );
    if (templatePlaceholder !== undefined) {
      allocatedSignalNames.set(declaration.parameter, templatePlaceholder);
      const templateIndex = state.source.resolvedSignalTemplates?.parameterIndexFor(
        declaration.parameter,
      );
      if (templateIndex === undefined) {
        reject(
          `$.parameters[${index}]`,
          'default-free Signal placeholder has no authenticated native index allocation.',
          declaration.source,
        );
      }
      allocatedSignalIndices.set(declaration.parameter, templateIndex);
      reservedSignalPlaceholderNames.add(templatePlaceholder);
      return Object.freeze({
        type: 'id',
        id: templatePlaceholder,
        name: declaration.label,
        'quality-condition': Object.freeze({ quality: 'normal', comparator: '=' }),
      });
    }
    const info = signalInfoByParameter.get(declaration.parameter);
    if (info === undefined) {
      reject(
        `$.parameters[${index}]`,
        'native Signal declaration has no authenticated Constant, Arithmetic, Selector, or Decider condition input slot use.',
        declaration.source,
      );
    }
    let placeholder: string | undefined;
    for (let candidate = 0; candidate < 10; candidate += 1) {
      const name = `parameter-${candidate}`;
      if (!reservedSignalPlaceholderNames.has(name)) {
        placeholder = name;
        allocatedSignalIndices.set(declaration.parameter, candidate);
        reservedSignalPlaceholderNames.add(name);
        break;
      }
    }
    if (placeholder === undefined) {
      reject(
        `$.parameters[${index}]`,
        'native Signal placeholder pool parameter-0 through parameter-9 is exhausted.',
        declaration.source,
      );
    }
    allocatedSignalNames.set(declaration.parameter, placeholder);
    return Object.freeze({
      type: 'id',
      id: placeholder,
      name: declaration.label,
      'quality-condition': Object.freeze({ quality: 'normal', comparator: '=' }),
    });
  });

  const nativeIngredientSignalUses: NativeIngredientSignalUse[] = occurrences.flatMap(
    (occurrence) =>
      occurrence.kind === 'constant-ingredient-signal' ||
      occurrence.kind === 'selector-index-ingredient-signal'
        ? [
            {
              parameter: occurrence.parameter,
              index: occurrence.ingredientIndex,
              path: occurrence.path,
              source: occurrence.source,
            },
          ]
        : [],
  );
  const nativeIngredientExport = createNativeIngredientSignalExport(
    nativeIngredientSignalUses,
    declarations.flatMap((declaration) =>
      declaration.kind === 'signal'
        ? [
            {
              parameter: declaration.parameter as BlueprintSignalParameterHandle,
              placeholder: allocatedSignalNames.get(declaration.parameter) ?? '',
            },
          ]
        : [],
    ),
    reservedSignalPlaceholderNames,
  );
  const ingredientBackedSignalParameters = new Set<BlueprintParameterHandle>(
    nativeIngredientSignalUses.map(({ parameter }) => parameter),
  );
  parameters.push(...nativeIngredientExport.parameters);

  const amountOriginalsByParameter = new Map<
    BlueprintSignalParameterHandle,
    Map<number, { readonly original: number; readonly formula: string }>
  >();
  const amountOriginalOwners = new Map<
    number,
    {
      readonly parameter: BlueprintSignalParameterHandle;
      readonly ingredientIndex: number;
      readonly path: string;
      readonly source: SourceSpan;
    }
  >();
  const amountFormulaRows: NativeBlueprintParameter[] = [];
  for (const occurrence of occurrences) {
    if (
      occurrence.kind !== 'constant-ingredient-amount' &&
      occurrence.kind !== 'arithmetic-operand-ingredient-amount' &&
      occurrence.kind !== 'decider-threshold-ingredient-amount' &&
      occurrence.kind !== 'decider-output-ingredient-amount' &&
      occurrence.kind !== 'selector-index-ingredient-amount'
    ) {
      continue;
    }
    const nativeIndex = allocatedSignalIndices.get(occurrence.parameter);
    if (nativeIndex === undefined) {
      reject(
        occurrence.path,
        'native ingredient amount has no allocated parent Signal parameter index.',
        occurrence.source,
      );
    }
    const original = state.source.resolvedNumberDefaults?.recipeIngredientAmountOriginalFor(
      occurrence.parameter,
      occurrence.ingredientIndex,
    );
    if (
      original === undefined ||
      !Number.isSafeInteger(original) ||
      original < -2147483648 ||
      original > 2147483647
    ) {
      reject(
        occurrence.path,
        'native ingredient amount has no allocated signed-int32 original.',
        occurrence.source,
      );
    }
    if (numberOriginals.has(original)) {
      reject(
        occurrence.path,
        `derived amount original ${String(original)} collides with a declared number original.`,
        occurrence.source,
      );
    }
    const literalPath = nativeNumericLiterals.get(original);
    if (literalPath !== undefined) {
      reject(
        occurrence.path,
        `derived amount original ${String(original)} collides with a concrete numeric literal at ${literalPath}.`,
        occurrence.source,
      );
    }
    const formulaCollision = measuredNativeNumericFormulas.find(
      (measured) => measured.defaultValue === original,
    );
    if (formulaCollision !== undefined) {
      reject(
        occurrence.path,
        `derived amount original ${String(original)} collides with another derived formula at ${formulaCollision.path}.`,
        occurrence.source,
      );
    }
    const formulaIngredientIndex = (BigInt(occurrence.ingredientIndex) + 1n).toString();
    const formula = `p${nativeIndex}_i${formulaIngredientIndex}`;
    const previousOwner = amountOriginalOwners.get(original);
    if (previousOwner !== undefined) {
      if (
        previousOwner.parameter !== occurrence.parameter ||
        previousOwner.ingredientIndex !== occurrence.ingredientIndex
      ) {
        reject(
          occurrence.path,
          `derived amount original ${String(original)} is shared by a different parent/index formula at ${previousOwner.path}.`,
          occurrence.source,
        );
      }
    } else {
      amountOriginalOwners.set(original, {
        parameter: occurrence.parameter,
        ingredientIndex: occurrence.ingredientIndex,
        path: occurrence.path,
        source: occurrence.source,
      });
    }
    let byIndex = amountOriginalsByParameter.get(occurrence.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      amountOriginalsByParameter.set(occurrence.parameter, byIndex);
    }
    const previous = byIndex.get(occurrence.ingredientIndex);
    if (previous !== undefined) {
      if (previous.original !== original || previous.formula !== formula) {
        reject(
          occurrence.path,
          'shared ingredient amount did not retain its immutable original/formula.',
          occurrence.source,
        );
      }
      continue;
    }
    byIndex.set(occurrence.ingredientIndex, Object.freeze({ original, formula }));
    amountFormulaRows.push(
      Object.freeze({
        type: 'number',
        number: String(original),
        formula,
        dependent: true,
      }),
    );
  }
  parameters.push(...amountFormulaRows);

  const nativeRecipeIngredientResolutions = new Map<
    BlueprintSignalParameterHandle,
    Map<number, ConstantRecipeIngredientResolution>
  >();
  for (const resolution of nativeIngredientExport.resolutions) {
    let byIndex = nativeRecipeIngredientResolutions.get(resolution.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      nativeRecipeIngredientResolutions.set(resolution.parameter, byIndex);
    }
    byIndex.set(resolution.index, resolution);
  }
  for (const [parameter, byIndex] of amountOriginalsByParameter) {
    let nativeByIndex = nativeRecipeIngredientResolutions.get(parameter);
    if (nativeByIndex === undefined) {
      nativeByIndex = new Map();
      nativeRecipeIngredientResolutions.set(parameter, nativeByIndex);
    }
    for (const [index, { original }] of byIndex) {
      const signalResolution = nativeByIndex.get(index);
      nativeByIndex.set(
        index,
        Object.freeze({
          parameter,
          index,
          status: signalResolution === undefined ? 'unresolved' : 'present',
          ...(signalResolution?.signal === undefined ? {} : { signal: signalResolution.signal }),
          amount: original,
          amountResolved: false,
        }),
      );
    }
  }
  for (const [parameter, indices] of nativeExpressionAmountReferences) {
    let nativeByIndex = nativeRecipeIngredientResolutions.get(parameter);
    if (nativeByIndex === undefined) {
      nativeByIndex = new Map();
      nativeRecipeIngredientResolutions.set(parameter, nativeByIndex);
    }
    for (const index of indices) {
      const previous = nativeByIndex.get(index);
      nativeByIndex.set(
        index,
        Object.freeze({
          parameter,
          index,
          status: previous?.status ?? 'unresolved',
          ...(previous?.signal === undefined ? {} : { signal: previous.signal }),
          ...(previous?.amount === undefined ? {} : { amount: previous.amount }),
          amountResolved: false,
        }),
      );
    }
  }
  const nativeIngredientResolutions = Object.freeze(
    [...nativeRecipeIngredientResolutions.values()].flatMap((byIndex) => [...byIndex.values()]),
  );

  if (measuredNativeNumericFormulas.length > 0) {
    const firstFormula = pendingNativeNumericFormulas[0]!;
    const templateCaptures = [
      ...state.source.constantTemplates,
      ...state.source.arithmeticTemplates,
      ...state.source.deciderTemplates,
      ...state.source.selectorTemplates,
    ];
    const capturedProducerIndices = new Set<number>();
    // Plan lowering and the canonical physical IR preserve producer order. Captured templates
    // already identify their concrete literal roots, so skip only their resolved projections.
    for (const capture of templateCaptures) {
      const producerIndex = state.plan.producers.findIndex((producer) =>
        producer.debugCaptureIds?.includes(capture.captureId),
      );
      const sourceProducer = state.plan.producers[producerIndex];
      const nativeProducer = state.resolvedCircuit.ir.producers[producerIndex];
      const nativeSource = nativeProducer?.provenance.source;
      const sameInstancePath =
        sourceProducer !== undefined &&
        nativeProducer !== undefined &&
        sourceProducer.instancePath.length === nativeProducer.provenance.instancePath.length &&
        sourceProducer.instancePath.every(
          (segment, index) => segment === nativeProducer.provenance.instancePath[index],
        );
      if (
        producerIndex < 0 ||
        sourceProducer === undefined ||
        nativeProducer === undefined ||
        sourceProducer.kind !== nativeProducer.kind ||
        nativeSource?.fileId !== sourceProducer.source.fileId ||
        nativeSource.start !== sourceProducer.source.start ||
        nativeSource.end !== sourceProducer.source.end ||
        !sameInstancePath
      ) {
        reject(
          firstFormula.path,
          'native numeric formula export could not associate a captured configuration with its canonical physical producer.',
          capture.source,
        );
      }
      capturedProducerIndices.add(producerIndex);
    }
    for (const slot of collectResolvedNativeNumericSlots(state.resolvedCircuit.ir.producers)) {
      if (capturedProducerIndices.has(slot.producerIndex)) continue;
      reserveNativeNumericLiteral(slot.value, slot.fieldPath, slot.numericDomain);
    }
    const formulaByOriginal = new Map<number, MeasuredNativeNumericFormula>();
    const uniqueFormulas: MeasuredNativeNumericFormula[] = [];
    for (const measured of measuredNativeNumericFormulas) {
      if (numberOriginals.has(measured.defaultValue)) {
        reject(
          measured.path,
          `derived original ${String(measured.defaultValue)} collides with a declared number original.`,
          measured.source,
        );
      }
      const literalPath = nativeNumericLiterals.get(measured.defaultValue);
      if (literalPath !== undefined) {
        reject(
          measured.path,
          `derived original ${String(measured.defaultValue)} collides with a concrete numeric literal at ${literalPath}.`,
          measured.source,
        );
      }
      const previous = formulaByOriginal.get(measured.defaultValue);
      if (previous !== undefined) {
        if (previous.key !== measured.key) {
          reject(
            measured.path,
            `derived original ${String(measured.defaultValue)} is already used by a different formula at ${previous.path}.`,
            measured.source,
          );
        }
        continue;
      }
      formulaByOriginal.set(measured.defaultValue, measured);
      uniqueFormulas.push(measured);
    }
    if (formulaRenderer === undefined) {
      reject(
        firstFormula.path,
        'native numeric formula renderer is unavailable.',
        firstFormula.source,
      );
    }
    const rendered = formulaRenderer.renderUnique(uniqueFormulas);
    for (const measured of uniqueFormulas) {
      const formula = rendered.get(measured.key);
      if (formula === undefined) {
        reject(measured.path, 'native numeric formula rendering is incomplete.', measured.source);
      }
      parameters.push(
        Object.freeze({
          type: 'number',
          number: String(measured.defaultValue),
          formula,
          dependent: true,
        }),
      );
    }
  }

  // The binder authenticates templates, their session and their exact physical producer relation.
  const nativeBindings = [
    ...effectiveSourceParameterBindings(state.source, []),
    ...(state.source.resolvedSignalTemplates?.requiredParameters.flatMap((parameter) => {
      const placeholder = state.source.resolvedSignalTemplates?.placeholderFor(parameter);
      return placeholder === undefined ? [] : [{ parameter, value: signal('item', placeholder) }];
    }) ?? []),
  ];
  const replacement = bindCapturedSourceConfigurationTemplatesWithRelations(
    state.source,
    state.execution,
    sourceConfigurationBindings(state.source, nativeBindings),
    nativeIngredientResolutions,
    state.source.resolvedNumberDefaults?.numericExpressionOriginalFor,
    // Native Constant rows carry the allocated formula original. Local source
    // binding resolves item stack sizes separately in its retained context.
    () => undefined,
  );
  const baseProjectionOptions = sourceCompilationBlueprintProjectionOptions(
    compilation,
    replacement.circuit,
    nativeProjectionOptions,
  );
  const relaySelection = modeledCircuitRelays
    ? trustedConstantRelayPreviewSelection(compilation)
    : undefined;
  const projectionOptions =
    relaySelection?.available === true
      ? projectionOptionsWithTrustedConstantRelay(baseProjectionOptions, relaySelection.facts)
      : baseProjectionOptions;
  const projected = buildNativeBlueprintProjection(replacement.circuit, projectionOptions);
  const projectedFcir = projected.fcir;
  const relations = new Map(
    replacement.captureRelations.map((relation) => [relation.captureId, relation]),
  );
  const directSignalParameterByNativeSlot = new Map<
    string,
    {
      readonly parameter: BlueprintSignalParameterHandle;
      readonly fixedQuality?: string;
      readonly path: string;
      readonly source: SourceSpan;
    }
  >();
  const directSignalParameterProducerIndexes = new Set<number>();
  const registerDirectSignalParameter = (
    producerIndex: number,
    slot: string,
    parameter: BlueprintParameterHandle,
    fixedQuality: string | undefined,
    path: string,
    source: SourceSpan,
  ): void => {
    if (parameter.kind !== 'signal') {
      reject(path, 'native exact Signal slot resolved to a non-Signal parameter.', source);
    }
    const key = `${producerIndex}:${slot}`;
    const previous = directSignalParameterByNativeSlot.get(key);
    if (previous !== undefined && previous.parameter !== parameter) {
      reject(
        path,
        'multiple declared Signal parameters resolve to the same authenticated native slot.',
        source,
      );
    }
    directSignalParameterByNativeSlot.set(key, {
      parameter,
      ...(fixedQuality === undefined ? {} : { fixedQuality }),
      path,
      source,
    });
    directSignalParameterProducerIndexes.add(producerIndex);
  };
  for (const occurrence of occurrences) {
    let slot: string | undefined;
    let expectedRelation: 'constant' | 'arithmetic' | 'selector' | 'decider' | undefined;
    let parameter: BlueprintParameterHandle | undefined;
    let fixedQuality: string | undefined;
    if (occurrence.kind === 'constant-signal') {
      slot = `constant:${occurrence.sectionIndex}:${occurrence.filterIndex}`;
      expectedRelation = 'constant';
      parameter = occurrence.parameter;
      fixedQuality = occurrence.fixedQuality;
    } else if (occurrence.kind === 'arithmetic-signal-output') {
      slot = 'arithmetic:output_signal';
      expectedRelation = 'arithmetic';
      parameter = occurrence.parameter;
    } else if (occurrence.kind === 'arithmetic-signal-input') {
      slot = occurrence.side === 'first' ? 'arithmetic:first_signal' : 'arithmetic:second_signal';
      expectedRelation = 'arithmetic';
      parameter = occurrence.parameter;
    } else if (occurrence.kind === 'selector-index-signal') {
      slot = 'selector:index_signal';
      expectedRelation = 'selector';
      parameter = occurrence.parameter;
    } else if (occurrence.kind === 'selector-count-output') {
      slot = 'selector:count_signal';
      expectedRelation = 'selector';
      parameter = occurrence.parameter;
    } else if (
      occurrence.kind === 'decider-copy-output-signal' ||
      occurrence.kind === 'decider-constant-output-signal'
    ) {
      slot = `decider:${occurrence.branch}:${occurrence.outputIndex}:signal`;
      expectedRelation = 'decider';
      parameter = occurrence.parameter;
    }
    if ('fixedQuality' in occurrence) fixedQuality = occurrence.fixedQuality;
    if (slot === undefined || expectedRelation === undefined || parameter === undefined) continue;
    const relation = relations.get(occurrence.captureId);
    if (relation?.kind !== expectedRelation) {
      reject(
        occurrence.path,
        'direct Signal slot has no matching authenticated producer relation.',
        occurrence.source,
      );
    }
    registerDirectSignalParameter(
      relation.producerIndex,
      slot,
      parameter,
      fixedQuality,
      occurrence.path,
      occurrence.source,
    );
  }
  const boundArithmeticOutputProducerIndexes = new Set<number>();
  for (const captureId of state.source.boundArithmeticOutputCaptureIds) {
    const relation = relations.get(captureId);
    if (relation === undefined || relation.kind !== 'arithmetic') {
      reject(
        '$.arithmeticTemplates',
        'bound Arithmetic output capture has no authenticated producer relation.',
      );
    }
    boundArithmeticOutputProducerIndexes.add(relation.producerIndex);
  }
  const entities = new Map(projectedFcir.entities.map((entity) => [entity.entityNumber, entity]));
  const defaults = new Map(
    declarations.map((declaration) => [declaration.parameter, declaration.defaultValue]),
  );
  const readRecord = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const nativeSignalKey = (value: unknown): string | undefined => {
    const field = readRecord(value);
    const name = field?.name;
    const type = field?.type ?? 'item';
    const quality = field?.quality;
    if (typeof name !== 'string' || typeof type !== 'string') return undefined;
    try {
      return signalKey({
        type: type as SignalId['type'],
        name,
        ...(typeof quality === 'string' ? { quality } : {}),
      });
    } catch {
      return undefined;
    }
  };
  const expectedSourceSignalKey = (
    parameter: BlueprintParameterHandle,
    fixedQuality?: string,
  ): string | undefined => {
    const info = signalInfoByParameter.get(parameter);
    if (info === undefined) return undefined;
    if (fixedQuality !== undefined) {
      if (info.original !== undefined) {
        return signalKey(signal(info.original.type, info.original.name, fixedQuality));
      }
      return info.placeholder === undefined
        ? undefined
        : signalKey(signal('item', info.placeholder, fixedQuality));
    }
    return (
      info.key ??
      (info.placeholder === undefined ? undefined : signalKey(signal('item', info.placeholder)))
    );
  };
  const exactSignalReplacement = (
    parameter: BlueprintSignalParameterHandle,
    value: unknown,
    fixedQuality: string | undefined,
    slotDescription: string,
    path: string,
    source: SourceSpan,
  ): Record<string, unknown> | undefined => {
    const info = signalInfoByParameter.get(parameter);
    const placeholder = allocatedSignalNames.get(parameter);
    if (info === undefined || placeholder === undefined) {
      reject(path, `marked ${slotDescription} Signal has no allocated native parameter.`, source);
    }
    const actualKey = nativeSignalKey(value);
    const expectedKey = expectedSourceSignalKey(parameter, fixedQuality);
    if (actualKey !== expectedKey) {
      reject(
        path,
        `marked ${slotDescription} Signal did not survive authenticated native projection in its exact slot.`,
        source,
      );
    }
    if (actualKey === signalKey(signal('item', placeholder)) && fixedQuality === undefined) {
      return undefined;
    }
    const signalField = readRecord(value);
    if (signalField === undefined) {
      reject(path, `marked ${slotDescription} Signal is missing from native projection.`, source);
    }
    const preservedFields = { ...signalField };
    delete preservedFields.type;
    return Object.freeze({
      ...preservedFields,
      name: placeholder,
      ...(fixedQuality === undefined ? {} : { quality: fixedQuality }),
    });
  };
  type Comparison = Extract<LogicalDeciderCondition, { kind: 'compare' }>;
  const deciderRowIndices = new Map<number, Map<Comparison, number[]>>();
  for (const occurrence of occurrences) {
    const relation = relations.get(occurrence.captureId);
    const family =
      occurrence.kind === 'constant-count' ||
      occurrence.kind === 'constant-count-expression' ||
      occurrence.kind === 'constant-signal' ||
      occurrence.kind === 'constant-ingredient-signal' ||
      occurrence.kind === 'constant-ingredient-amount'
        ? 'constant'
        : occurrence.kind === 'arithmetic-operand' ||
            occurrence.kind === 'arithmetic-operand-expression' ||
            occurrence.kind === 'arithmetic-operand-ingredient-amount' ||
            occurrence.kind === 'arithmetic-signal-output' ||
            occurrence.kind === 'arithmetic-signal-input'
          ? 'arithmetic'
          : occurrence.kind === 'selector-index' ||
              occurrence.kind === 'selector-index-expression' ||
              occurrence.kind === 'selector-index-signal' ||
              occurrence.kind === 'selector-index-ingredient-signal' ||
              occurrence.kind === 'selector-index-ingredient-amount' ||
              occurrence.kind === 'selector-count-output'
            ? 'selector'
            : 'decider';
    if (
      relation === undefined ||
      relation.kind !== family ||
      replacement.circuit.producers[relation.producerIndex]?.id !== relation.producerId
    ) {
      reject(
        occurrence.path,
        'missing authenticated source configuration producer relation.',
        occurrence.source,
      );
    }
    // The canonical projector assigns producer entity numbers in NCIR producer order.
    const entity = entities.get(relation.producerIndex + 1);
    if (occurrence.kind === 'arithmetic-signal-output') {
      const info = signalInfoByParameter.get(occurrence.parameter);
      const producer = replacement.circuit.producers[relation.producerIndex];
      const behavior = entity?.native.control_behavior as
        | {
            readonly arithmetic_conditions?: {
              readonly output_signal?: {
                readonly type?: string;
                readonly name?: string;
                readonly quality?: string;
              };
            };
          }
        | undefined;
      const projectedSignal = behavior?.arithmetic_conditions?.output_signal;
      const projectedType = projectedSignal?.type ?? 'item';
      const projectedName = projectedSignal?.name;
      const projectedQuality = projectedSignal?.quality;
      let projectedKey: string | undefined;
      if (typeof projectedType === 'string' && typeof projectedName === 'string') {
        try {
          projectedKey = signalKey({
            type: projectedType as SignalId['type'],
            name: projectedName,
            ...(typeof projectedQuality === 'string' ? { quality: projectedQuality } : {}),
          });
        } catch {
          projectedKey = undefined;
        }
      }
      const sourceOutput = producer?.kind === 'arithmetic' ? producer.config.output : undefined;
      let sourceKey: string | undefined;
      if (sourceOutput?.kind === 'signal') {
        try {
          sourceKey = signalKey(sourceOutput.signal as SignalId);
        } catch {
          sourceKey = undefined;
        }
      }
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      if (
        info === undefined ||
        expectedKey === undefined ||
        sourceOutput?.kind !== 'signal' ||
        sourceKey !== expectedKey ||
        projectedKey !== expectedKey
      ) {
        reject(
          occurrence.path,
          'marked Arithmetic output Signal default did not survive authenticated native projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'arithmetic-signal-input') {
      const info = signalInfoByParameter.get(occurrence.parameter);
      const producer = replacement.circuit.producers[relation.producerIndex];
      const field = occurrence.side === 'first' ? 'first_signal' : 'second_signal';
      const behavior = entity?.native.control_behavior as
        | {
            readonly arithmetic_conditions?: Readonly<Record<string, unknown>>;
          }
        | undefined;
      const projectedSignal = readRecord(behavior?.arithmetic_conditions)?.[field];
      const projectedType = readRecord(projectedSignal)?.type ?? 'item';
      const projectedName = readRecord(projectedSignal)?.name;
      const projectedQuality = readRecord(projectedSignal)?.quality;
      let projectedKey: string | undefined;
      if (typeof projectedType === 'string' && typeof projectedName === 'string') {
        try {
          projectedKey = signalKey({
            type: projectedType as SignalId['type'],
            name: projectedName,
            ...(typeof projectedQuality === 'string' ? { quality: projectedQuality } : {}),
          });
        } catch {
          projectedKey = undefined;
        }
      }
      const sourceOperand =
        producer?.kind === 'arithmetic'
          ? occurrence.side === 'first'
            ? producer.config.left
            : producer.config.right
          : undefined;
      let sourceKey: string | undefined;
      if (sourceOperand?.kind === 'signal') {
        try {
          sourceKey = signalKey(sourceOperand.signal as SignalId);
        } catch {
          sourceKey = undefined;
        }
      }
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      if (
        info === undefined ||
        expectedKey === undefined ||
        sourceOperand?.kind !== 'signal' ||
        sourceKey !== expectedKey ||
        projectedKey !== expectedKey
      ) {
        reject(
          occurrence.path,
          `marked Arithmetic ${field} Signal did not survive authenticated native projection unchanged.`,
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'selector-index') {
      const behavior = entity?.native.control_behavior as
        { readonly operation?: string; readonly index_constant?: number } | undefined;
      if (
        behavior?.operation !== 'select' ||
        behavior.index_constant !== defaults.get(occurrence.parameter)
      ) {
        reject(
          occurrence.path,
          'marked Selector index did not survive native projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'selector-index-expression') {
      const behavior = entity?.native.control_behavior as
        { readonly operation?: string; readonly index_constant?: number } | undefined;
      if (
        behavior?.operation !== 'select' ||
        behavior.index_constant !== occurrence.measured.defaultValue
      ) {
        reject(
          occurrence.path,
          'marked Selector index expression did not survive native projection at its evaluated default.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'selector-index-ingredient-amount') {
      const behavior = readRecord(entity?.native.control_behavior);
      const amount = amountOriginalsByParameter
        .get(occurrence.parameter)
        ?.get(occurrence.ingredientIndex);
      const amountFormula =
        amount === undefined
          ? undefined
          : parameters.find(
              (parameter) =>
                parameter.type === 'number' &&
                parameter.number === String(amount.original) &&
                parameter.formula === amount.formula &&
                parameter.dependent === true,
            );
      if (
        behavior?.operation !== 'select' ||
        typeof amount?.original !== 'number' ||
        behavior.index_constant !== amount.original ||
        amountFormula === undefined
      ) {
        reject(
          occurrence.path,
          'marked Selector ingredient amount did not retain its allocated original and dependent native formula row.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'selector-index-ingredient-signal') {
      const childPlaceholder = nativeIngredientExport.placeholderFor(
        occurrence.parameter,
        occurrence.ingredientIndex,
      );
      const producer = replacement.circuit.producers[relation.producerIndex];
      const sourceSignal =
        producer?.kind === 'selector' &&
        producer.config.operation === 'select' &&
        typeof producer.config.index !== 'number'
          ? producer.config.index
          : undefined;
      const behavior = readRecord(entity?.native.control_behavior);
      if (
        childPlaceholder === undefined ||
        sourceSignal === undefined ||
        signalKey(sourceSignal) !== signalKey(signal('item', childPlaceholder)) ||
        behavior?.operation !== 'select' ||
        nativeSignalKey(behavior.index_signal) !== signalKey(signal('item', childPlaceholder))
      ) {
        reject(
          occurrence.path,
          'marked Selector ingredient Signal did not survive authenticated native projection in its exact index slot.',
          occurrence.source,
        );
      }
      continue;
    }
    if (
      occurrence.kind === 'selector-index-signal' ||
      occurrence.kind === 'selector-count-output'
    ) {
      const info = signalInfoByParameter.get(occurrence.parameter);
      const producer = replacement.circuit.producers[relation.producerIndex];
      const expectedOperation = occurrence.kind === 'selector-index-signal' ? 'select' : 'count';
      const sourceSignal =
        producer?.kind === 'selector' && producer.config.operation === expectedOperation
          ? producer.config.operation === 'select'
            ? typeof producer.config.index === 'number'
              ? undefined
              : producer.config.index
            : producer.config.output
          : undefined;
      const behavior = readRecord(entity?.native.control_behavior);
      const projectedSignal =
        expectedOperation === 'select' ? behavior?.index_signal : behavior?.count_signal;
      let sourceKey: string | undefined;
      if (sourceSignal !== undefined) {
        try {
          sourceKey = signalKey(sourceSignal as SignalId);
        } catch {
          sourceKey = undefined;
        }
      }
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      if (
        info === undefined ||
        expectedKey === undefined ||
        sourceKey !== expectedKey ||
        behavior?.operation !== expectedOperation ||
        nativeSignalKey(projectedSignal) !== expectedKey
      ) {
        reject(
          occurrence.path,
          `marked Selector ${expectedOperation === 'select' ? 'index' : 'count output'} Signal identity did not survive authenticated native projection unchanged.`,
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'decider-copy-output-signal') {
      const producer = replacement.circuit.producers[relation.producerIndex];
      if (producer?.kind !== 'decider' || entity === undefined) {
        reject(occurrence.path, 'marked Decider producer is unavailable.', occurrence.source);
      }
      const sourceRows =
        occurrence.branch === 'outputs' ? producer.config.outputs : producer.config.elseOutputs;
      const sourceOutput = sourceRows?.[occurrence.outputIndex];
      const behavior = readRecord(entity.native.control_behavior);
      const decider = readRecord(behavior?.decider_conditions);
      const nativeRows = decider?.[occurrence.branch === 'outputs' ? 'outputs' : 'else_outputs'];
      const nativeOutput = Array.isArray(nativeRows)
        ? readRecord(nativeRows[occurrence.outputIndex])
        : undefined;
      const info = signalInfoByParameter.get(occurrence.parameter);
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      const inputNetwork = sourceOutput?.input;
      if (
        sourceRows === undefined ||
        sourceOutput?.mode !== 'copy' ||
        sourceOutput.signal.kind !== 'signal' ||
        sourceOutput.input === undefined ||
        inputNetwork === undefined ||
        expectedKey === undefined ||
        !Array.isArray(nativeRows) ||
        nativeRows.length !== sourceRows.length ||
        nativeOutput?.copy_count_from_input !== true ||
        nativeSignalKey(nativeOutput.signal) !== expectedKey
      ) {
        reject(
          occurrence.path,
          'marked Decider copied output Signal did not survive authenticated branch/row projection with copy semantics.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'decider-constant-output-signal') {
      const producer = replacement.circuit.producers[relation.producerIndex];
      if (producer?.kind !== 'decider' || entity === undefined) {
        reject(occurrence.path, 'marked Decider producer is unavailable.', occurrence.source);
      }
      const sourceRows =
        occurrence.branch === 'outputs' ? producer.config.outputs : producer.config.elseOutputs;
      const sourceOutput = sourceRows?.[occurrence.outputIndex];
      const nativeBehavior = readRecord(entity.native.control_behavior);
      const decider = readRecord(nativeBehavior?.decider_conditions);
      const nativeRows = decider?.[occurrence.branch === 'outputs' ? 'outputs' : 'else_outputs'];
      const nativeOutput = Array.isArray(nativeRows)
        ? readRecord(nativeRows[occurrence.outputIndex])
        : undefined;
      const info = signalInfoByParameter.get(occurrence.parameter);
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      let sourceKey: string | undefined;
      if (sourceOutput?.signal.kind === 'signal') {
        try {
          sourceKey = signalKey(sourceOutput.signal.signal as SignalId);
        } catch {
          sourceKey = undefined;
        }
      }
      if (
        sourceRows === undefined ||
        sourceOutput?.mode !== 'constant' ||
        sourceOutput.signal.kind !== 'signal' ||
        sourceKey !== expectedKey ||
        typeof sourceOutput.value !== 'number' ||
        !Array.isArray(nativeRows) ||
        nativeRows.length !== sourceRows.length ||
        nativeOutput?.constant !== sourceOutput.value ||
        nativeOutput?.copy_count_from_input !== false ||
        nativeSignalKey(nativeOutput.signal) !== expectedKey
      ) {
        reject(
          occurrence.path,
          'marked Decider constant output Signal did not survive authenticated branch/row projection with its constant count.',
          occurrence.source,
        );
      }
      continue;
    }
    if (
      occurrence.kind === 'decider-threshold' ||
      occurrence.kind === 'decider-threshold-ingredient-amount' ||
      occurrence.kind === 'decider-threshold-expression' ||
      occurrence.kind === 'decider-condition-signal'
    ) {
      const behavior = entity?.native.control_behavior as
        | {
            readonly decider_conditions?: {
              readonly conditions?: readonly Readonly<Record<string, unknown>>[];
            };
          }
        | undefined;
      const conditions = behavior?.decider_conditions?.conditions;
      const producer = replacement.circuit.producers[relation.producerIndex];
      if (producer?.kind !== 'decider') {
        reject(occurrence.path, 'marked Decider producer is unavailable.', occurrence.source);
      }
      let indices = deciderRowIndices.get(relation.producerIndex);
      if (indices === undefined) {
        const rowsByLeaf = new Map<Comparison, number[]>();
        const leaves = nativeDeciderConditionGroups(
          producer.config.condition,
          options.maxDeciderConditionRows,
        ).flat();
        if (conditions?.length !== leaves.length) {
          reject(
            occurrence.path,
            'marked Decider condition rows changed during native projection.',
            occurrence.source,
          );
        }
        leaves.forEach((leaf, index) => {
          const rows = rowsByLeaf.get(leaf) ?? [];
          rows.push(index);
          rowsByLeaf.set(leaf, rows);
        });
        indices = rowsByLeaf;
        deciderRowIndices.set(relation.producerIndex, indices);
      }
      let leaf: LogicalDeciderCondition | undefined = producer.config.condition;
      for (const index of occurrence.conditionPath) {
        leaf = leaf?.kind === 'compare' ? undefined : leaf?.conditions[index];
      }
      const rows = leaf?.kind === 'compare' ? indices.get(leaf) : undefined;
      if (occurrence.kind === 'decider-condition-signal') {
        const info = signalInfoByParameter.get(occurrence.parameter);
        const input = leaf?.kind === 'compare' ? leaf[occurrence.side] : undefined;
        const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
        let sourceKey: string | undefined;
        if (input?.kind === 'signal') {
          try {
            sourceKey = signalKey(input.signal as SignalId);
          } catch {
            sourceKey = undefined;
          }
        }
        const nativeSide =
          leaf?.kind === 'compare' &&
          occurrence.side === 'left' &&
          leaf.left.kind === 'signal' &&
          leaf.right.kind === 'wildcard' &&
          leaf.right.value === 'each'
            ? 'second'
            : occurrence.side === 'left'
              ? 'first'
              : 'second';
        const field = `${nativeSide}_signal`;
        if (
          rows === undefined ||
          rows.length === 0 ||
          input?.kind !== 'signal' ||
          expectedKey === undefined ||
          sourceKey !== expectedKey ||
          rows.some((index) => nativeSignalKey(conditions?.[index]?.[field]) !== expectedKey)
        ) {
          reject(
            occurrence.path,
            `marked Decider ${nativeSide} condition Signal did not survive authenticated native projection in its normalized slot.`,
            occurrence.source,
          );
        }
        const nativeSlot = `${nativeSide}_signal`;
        for (const rowIndex of rows) {
          registerDirectSignalParameter(
            relation.producerIndex,
            `decider:condition:${rowIndex}:${nativeSlot}`,
            occurrence.parameter,
            occurrence.fixedQuality,
            occurrence.path,
            occurrence.source,
          );
        }
        continue;
      }
      const amount =
        occurrence.kind === 'decider-threshold-ingredient-amount'
          ? amountOriginalsByParameter.get(occurrence.parameter)?.get(occurrence.ingredientIndex)
          : undefined;
      const expected =
        occurrence.kind === 'decider-threshold-expression'
          ? occurrence.measured.defaultValue
          : occurrence.kind === 'decider-threshold-ingredient-amount'
            ? amount?.original
            : defaults.get(occurrence.parameter);
      const amountFormula =
        amount === undefined
          ? undefined
          : parameters.find(
              (parameter) =>
                parameter.type === 'number' &&
                parameter.number === String(amount.original) &&
                parameter.formula === amount.formula &&
                parameter.dependent === true,
            );
      if (
        rows === undefined ||
        rows.length === 0 ||
        typeof expected !== 'number' ||
        (occurrence.kind === 'decider-threshold-ingredient-amount' &&
          amountFormula === undefined) ||
        rows.some((index) => conditions?.[index]?.constant !== expected)
      ) {
        reject(
          occurrence.path,
          occurrence.kind === 'decider-threshold-expression'
            ? 'marked Decider expression did not survive native row projection at its evaluated default.'
            : occurrence.kind === 'decider-threshold-ingredient-amount'
              ? 'marked Decider ingredient amount did not retain its allocated original and dependent native formula row.'
              : 'marked Decider threshold did not survive native row projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    if (
      occurrence.kind === 'decider-output-count' ||
      occurrence.kind === 'decider-output-ingredient-amount' ||
      occurrence.kind === 'decider-output-count-expression'
    ) {
      const producer = replacement.circuit.producers[relation.producerIndex];
      if (producer?.kind !== 'decider' || entity === undefined) {
        reject(occurrence.path, 'marked Decider producer is unavailable.', occurrence.source);
      }
      const sourceRows =
        occurrence.branch === 'outputs' ? producer.config.outputs : producer.config.elseOutputs;
      const sourceOutput = sourceRows?.[occurrence.outputIndex];
      const amount =
        occurrence.kind === 'decider-output-ingredient-amount'
          ? amountOriginalsByParameter.get(occurrence.parameter)?.get(occurrence.ingredientIndex)
          : undefined;
      const expected =
        occurrence.kind === 'decider-output-count-expression'
          ? occurrence.measured.defaultValue
          : occurrence.kind === 'decider-output-ingredient-amount'
            ? amount?.original
            : defaults.get(occurrence.parameter);
      const amountFormula =
        amount === undefined
          ? undefined
          : parameters.find(
              (parameter) =>
                parameter.type === 'number' &&
                parameter.number === String(amount.original) &&
                parameter.formula === amount.formula &&
                parameter.dependent === true,
            );
      const expectedSignalKey =
        sourceOutput?.signal.kind === 'signal'
          ? signalKey(sourceOutput.signal.signal as SignalId)
          : undefined;
      const expectedWildcard =
        sourceOutput?.signal.kind === 'wildcard' ? sourceOutput.signal.value : undefined;
      const nativeBehavior = readRecord(entity.native.control_behavior);
      const nativeDecider = readRecord(nativeBehavior?.decider_conditions);
      const nativeRows =
        nativeDecider?.[occurrence.branch === 'outputs' ? 'outputs' : 'else_outputs'];
      const nativeOutput = Array.isArray(nativeRows)
        ? readRecord(nativeRows[occurrence.outputIndex])
        : undefined;
      const projectedSignal = readRecord(nativeOutput?.signal);
      const signalProjectionMatches =
        expectedSignalKey !== undefined
          ? nativeSignalKey(nativeOutput?.signal) === expectedSignalKey
          : expectedWildcard !== undefined &&
            projectedSignal?.type === 'virtual' &&
            projectedSignal.name === `signal-${expectedWildcard}`;
      if (
        sourceRows === undefined ||
        sourceOutput?.mode !== 'constant' ||
        sourceOutput.value !== expected ||
        typeof expected !== 'number' ||
        (occurrence.kind === 'decider-output-ingredient-amount' && amountFormula === undefined) ||
        !Array.isArray(nativeRows) ||
        nativeRows.length !== sourceRows.length ||
        nativeOutput?.constant !== expected ||
        nativeOutput?.copy_count_from_input !== false ||
        (expectedSignalKey === undefined && expectedWildcard === undefined) ||
        !signalProjectionMatches
      ) {
        reject(
          occurrence.path,
          occurrence.kind === 'decider-output-count-expression'
            ? 'marked Decider output-count expression did not survive authenticated branch/row projection at its evaluated default.'
            : occurrence.kind === 'decider-output-ingredient-amount'
              ? 'marked Decider ingredient amount did not retain its allocated original and dependent native formula row in the exact output branch.'
              : 'marked Decider output count did not survive authenticated branch/row projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    if (
      occurrence.kind === 'arithmetic-operand' ||
      occurrence.kind === 'arithmetic-operand-expression' ||
      occurrence.kind === 'arithmetic-operand-ingredient-amount'
    ) {
      const behavior = entity?.native.control_behavior as
        | {
            readonly arithmetic_conditions?: {
              readonly first_constant?: number;
              readonly second_constant?: number;
            };
          }
        | undefined;
      const field = occurrence.side === 'first' ? 'first_constant' : 'second_constant';
      const expected =
        occurrence.kind === 'arithmetic-operand-expression'
          ? occurrence.measured.defaultValue
          : occurrence.kind === 'arithmetic-operand-ingredient-amount'
            ? amountOriginalsByParameter.get(occurrence.parameter)?.get(occurrence.ingredientIndex)
                ?.original
            : defaults.get(occurrence.parameter);
      if (typeof expected !== 'number' || behavior?.arithmetic_conditions?.[field] !== expected) {
        reject(
          occurrence.path,
          occurrence.kind === 'arithmetic-operand-expression'
            ? 'marked Arithmetic expression did not survive native projection at its evaluated default.'
            : occurrence.kind === 'arithmetic-operand-ingredient-amount'
              ? 'marked Arithmetic ingredient amount did not retain its allocated original in the exact numeric operand field.'
              : 'marked Arithmetic operand did not survive native projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    const behavior = entity?.native.control_behavior as
      | {
          readonly sections?: {
            readonly sections?: readonly {
              readonly index?: number;
              readonly filters?: readonly {
                readonly index?: number;
                readonly count?: number;
                readonly type?: string;
                readonly name?: string;
                readonly quality?: string;
              }[];
            }[];
          };
        }
      | undefined;
    const section = behavior?.sections?.sections?.[occurrence.sectionIndex];
    const filter = section?.filters?.[occurrence.filterIndex];
    if (
      section?.index !== occurrence.sectionIndex + 1 ||
      filter?.index !== occurrence.filterIndex + 1
    ) {
      reject(
        occurrence.path,
        'marked Constant filter did not survive native projection unchanged.',
        occurrence.source,
      );
    }
    if (occurrence.kind === 'constant-signal') {
      const info = signalInfoByParameter.get(occurrence.parameter);
      const name = filter?.name;
      const type = filter?.type ?? 'item';
      const quality = filter?.quality;
      let projectedKey: string | undefined;
      if (typeof name === 'string' && typeof type === 'string') {
        try {
          projectedKey = signalKey({
            type: type as SignalId['type'],
            name,
            ...(typeof quality === 'string' ? { quality } : {}),
          });
        } catch {
          projectedKey = undefined;
        }
      }
      const expectedKey = expectedSourceSignalKey(occurrence.parameter, occurrence.fixedQuality);
      if (info === undefined || projectedKey !== expectedKey) {
        reject(
          occurrence.path,
          'marked Constant Signal default did not survive authenticated projection unchanged.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'constant-ingredient-signal') {
      const childPlaceholder = nativeIngredientExport.placeholderFor(
        occurrence.parameter,
        occurrence.ingredientIndex,
      );
      if (
        childPlaceholder === undefined ||
        nativeSignalKey(filter) !== signalKey(signal('item', childPlaceholder))
      ) {
        reject(
          occurrence.path,
          'marked Constant ingredient Signal did not survive authenticated native projection in its exact filter slot.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'constant-ingredient-amount') {
      const amount = amountOriginalsByParameter
        .get(occurrence.parameter)
        ?.get(occurrence.ingredientIndex);
      const nativeFormula =
        amount === undefined
          ? undefined
          : parameters.find(
              (parameter) =>
                parameter.type === 'number' &&
                parameter.number === String(amount.original) &&
                parameter.formula === amount.formula &&
                parameter.dependent === true,
            );
      if (amount === undefined || nativeFormula === undefined || filter.count !== amount.original) {
        reject(
          occurrence.path,
          'marked Constant ingredient amount did not retain its allocated original and dependent native formula row.',
          occurrence.source,
        );
      }
      continue;
    }
    if (occurrence.kind === 'constant-count-expression') {
      if (filter.count !== occurrence.measured.defaultValue) {
        reject(
          occurrence.path,
          'marked Constant expression count did not survive native projection at its native original or default.',
          occurrence.source,
        );
      }
      continue;
    }
    if (filter.count !== defaults.get(occurrence.parameter)) {
      reject(
        occurrence.path,
        'marked Constant count did not survive native projection unchanged.',
        occurrence.source,
      );
    }
  }
  const replacementsByOriginal = new Map<string, string>();
  for (const [parameter, info] of signalInfoByParameter) {
    if (ingredientBackedSignalParameters.has(parameter)) continue;
    if (info.key === undefined) continue;
    const placeholder = allocatedSignalNames.get(parameter);
    if (placeholder === undefined) {
      reject(
        `$.parameters[${declarations.indexOf(info.declaration)}]`,
        'native Signal placeholder allocation is incomplete.',
        info.declaration.source,
      );
    }
    replacementsByOriginal.set(info.key, placeholder);
  }
  const patchedByNumber = new Map<number, (typeof projectedFcir.entities)[number]['native']>();
  for (const [producerIndex, producer] of replacement.circuit.producers.entries()) {
    if (
      replacementsByOriginal.size === 0 &&
      !directSignalParameterProducerIndexes.has(producerIndex)
    ) {
      continue;
    }
    const entityNumber = producerIndex + 1;
    const entity = entities.get(entityNumber);
    if (producer.kind === 'arithmetic') {
      if (entity === undefined) {
        const declaration = signalDeclarations[0]!;
        reject(
          `$.parameters[${declarations.indexOf(declaration)}]`,
          'projected Arithmetic producer is missing its native entity.',
          declaration.source,
        );
      }
      const behavior = readRecord(entity.native.control_behavior);
      const arithmetic = readRecord(behavior?.arithmetic_conditions);
      if (behavior === undefined || arithmetic === undefined) continue;
      let arithmeticChanged = false;
      const nextArithmetic: Record<string, unknown> = { ...arithmetic };
      for (const field of ['first_signal', 'second_signal', 'output_signal'] as const) {
        if (field === 'output_signal' && boundArithmeticOutputProducerIndexes.has(producerIndex)) {
          continue;
        }
        const signalField = readRecord(arithmetic[field]);
        const name = signalField?.name;
        const type = signalField?.type ?? 'item';
        const quality = signalField?.quality;
        if (typeof name !== 'string' || typeof type !== 'string') continue;
        let key: string;
        try {
          key = signalKey({
            type: type as SignalId['type'],
            name,
            ...(typeof quality === 'string' ? { quality } : {}),
          });
        } catch {
          continue;
        }
        const exactParameter = directSignalParameterByNativeSlot.get(
          `${producerIndex}:arithmetic:${field}`,
        );
        let replacement: Record<string, unknown> | undefined;
        if (exactParameter !== undefined) {
          replacement = exactSignalReplacement(
            exactParameter.parameter,
            signalField,
            exactParameter.fixedQuality,
            `Arithmetic ${field}`,
            exactParameter.path,
            exactParameter.source,
          );
        } else {
          const placeholder = replacementsByOriginal.get(key);
          if (placeholder === undefined || signalField === undefined) continue;
          const preservedFields = { ...signalField };
          delete preservedFields.type;
          replacement = Object.freeze({ ...preservedFields, name: placeholder });
        }
        if (replacement === undefined) continue;
        nextArithmetic[field] = replacement;
        arithmeticChanged = true;
      }
      if (arithmeticChanged) {
        const nextBehavior = Object.freeze({
          ...behavior,
          arithmetic_conditions: Object.freeze(nextArithmetic),
        }) as unknown as NativeBlueprintJsonObject;
        patchedByNumber.set(
          entityNumber,
          Object.freeze({ ...entity.native, control_behavior: nextBehavior }),
        );
      }
      continue;
    }
    if (producer.kind === 'decider') {
      if (entity === undefined) {
        const declaration = signalDeclarations[0]!;
        reject(
          `$.parameters[${declarations.indexOf(declaration)}]`,
          'projected Decider producer is missing its native entity.',
          declaration.source,
        );
      }
      const behavior = readRecord(entity.native.control_behavior);
      const decider = readRecord(behavior?.decider_conditions);
      const projectionPath = `$.parameters[${declarations.indexOf(signalDeclarations[0]!)}]`;
      if (behavior === undefined || decider === undefined) {
        reject(
          projectionPath,
          'projected Decider configuration is missing during authenticated native export.',
          signalDeclarations[0]!.source,
        );
      }
      const replaceProjectedSignal = (
        value: unknown,
        expected: SignalId,
        slotPath: string,
      ): Record<string, unknown> | undefined => {
        const expectedKey = signalKey(expected);
        const signalField = readRecord(value);
        if (signalField === undefined || nativeSignalKey(signalField) !== expectedKey) {
          reject(
            projectionPath,
            `concrete Decider Signal at ${slotPath} did not survive authenticated native projection unchanged.`,
            signalDeclarations[0]!.source,
          );
        }
        const placeholder = replacementsByOriginal.get(expectedKey);
        if (placeholder === undefined) return undefined;
        const preservedFields = { ...signalField };
        delete preservedFields.type;
        return Object.freeze({ ...preservedFields, name: placeholder });
      };
      let deciderChanged = false;
      const sourceRows = nativeDeciderConditionGroups(
        producer.config.condition,
        options.maxDeciderConditionRows,
      ).flat();
      const conditions = decider.conditions;
      let nextConditions: readonly unknown[] | undefined;
      if (!Array.isArray(conditions) || conditions.length !== sourceRows.length) {
        reject(
          projectionPath,
          'Decider condition rows changed during authenticated native projection.',
          signalDeclarations[0]!.source,
        );
      }
      let conditionsChanged = false;
      const projectedRows = conditions.map((conditionValue, index) => {
        const condition = readRecord(conditionValue);
        const sourceRow = sourceRows[index]!;
        if (condition === undefined) {
          reject(
            projectionPath,
            `Decider condition row ${index} changed during authenticated native projection.`,
            signalDeclarations[0]!.source,
          );
        }
        let conditionChanged = false;
        const nextCondition: Record<string, unknown> = { ...condition };
        if (sourceRow.left.kind === 'signal') {
          const field =
            sourceRow.right.kind === 'wildcard' && sourceRow.right.value === 'each'
              ? 'second_signal'
              : 'first_signal';
          const exactParameter = directSignalParameterByNativeSlot.get(
            `${producerIndex}:decider:condition:${index}:${field}`,
          );
          const replacement =
            exactParameter === undefined
              ? replaceProjectedSignal(
                  condition[field],
                  sourceRow.left.signal,
                  `conditions[${index}].${field}`,
                )
              : exactSignalReplacement(
                  exactParameter.parameter,
                  condition[field],
                  exactParameter.fixedQuality,
                  'Decider condition',
                  exactParameter.path,
                  exactParameter.source,
                );
          if (replacement !== undefined) {
            nextCondition[field] = replacement;
            conditionChanged = true;
          }
        }
        if (sourceRow.right.kind === 'signal') {
          const field = 'second_signal';
          const exactParameter = directSignalParameterByNativeSlot.get(
            `${producerIndex}:decider:condition:${index}:${field}`,
          );
          const replacement =
            exactParameter === undefined
              ? replaceProjectedSignal(
                  condition[field],
                  sourceRow.right.signal,
                  `conditions[${index}].${field}`,
                )
              : exactSignalReplacement(
                  exactParameter.parameter,
                  condition[field],
                  exactParameter.fixedQuality,
                  'Decider condition',
                  exactParameter.path,
                  exactParameter.source,
                );
          if (replacement !== undefined) {
            nextCondition[field] = replacement;
            conditionChanged = true;
          }
        }
        if (!conditionChanged) return conditionValue;
        conditionsChanged = true;
        return Object.freeze(nextCondition);
      });
      if (conditionsChanged) {
        deciderChanged = true;
        nextConditions = Object.freeze(projectedRows);
      }
      const replaceOutputSignals = (
        nativeValue: unknown,
        sourceOutputs: typeof producer.config.outputs,
        branch: 'outputs' | 'else_outputs',
        branchKey: 'outputs' | 'elseOutputs',
      ): readonly unknown[] | undefined => {
        if (!Array.isArray(nativeValue) || nativeValue.length !== sourceOutputs.length) {
          reject(
            projectionPath,
            `Decider ${branch} changed during authenticated native projection.`,
            signalDeclarations[0]!.source,
          );
        }
        let outputsChanged = false;
        const nextOutputs = nativeValue.map((outputValue, index) => {
          const output = readRecord(outputValue);
          const sourceOutput = sourceOutputs[index]!;
          if (output === undefined) {
            reject(
              projectionPath,
              `Decider ${branch}[${index}] changed during authenticated native projection.`,
              signalDeclarations[0]!.source,
            );
          }
          if (sourceOutput.signal.kind !== 'signal') return outputValue;
          const exactParameter = directSignalParameterByNativeSlot.get(
            `${producerIndex}:decider:${branchKey}:${index}:signal`,
          );
          const replacement =
            exactParameter === undefined
              ? replaceProjectedSignal(
                  output.signal,
                  sourceOutput.signal.signal,
                  `${branch}[${index}].signal`,
                )
              : exactSignalReplacement(
                  exactParameter.parameter,
                  output.signal,
                  exactParameter.fixedQuality,
                  'Decider copied output',
                  exactParameter.path,
                  exactParameter.source,
                );
          if (replacement === undefined) return outputValue;
          outputsChanged = true;
          return Object.freeze({ ...output, signal: replacement });
        });
        if (!outputsChanged) return undefined;
        deciderChanged = true;
        return Object.freeze(nextOutputs);
      };
      const nextOutputs = replaceOutputSignals(
        decider.outputs,
        producer.config.outputs,
        'outputs',
        'outputs',
      );
      const nextElseOutputs =
        producer.config.elseOutputs === undefined
          ? undefined
          : replaceOutputSignals(
              decider.else_outputs,
              producer.config.elseOutputs,
              'else_outputs',
              'elseOutputs',
            );
      if (deciderChanged) {
        const nextDecider = Object.freeze({
          ...decider,
          ...(nextConditions === undefined ? {} : { conditions: nextConditions }),
          ...(nextOutputs === undefined ? {} : { outputs: nextOutputs }),
          ...(nextElseOutputs === undefined ? {} : { else_outputs: nextElseOutputs }),
        });
        const nextBehavior = Object.freeze({ ...behavior, decider_conditions: nextDecider });
        patchedByNumber.set(
          entityNumber,
          Object.freeze({
            ...entity.native,
            control_behavior: nextBehavior,
          }) as (typeof projectedFcir.entities)[number]['native'],
        );
      }
      continue;
    }
    if (producer.kind === 'selector') {
      if (entity === undefined) {
        const declaration = signalDeclarations[0]!;
        reject(
          `$.parameters[${declarations.indexOf(declaration)}]`,
          'projected Selector producer is missing its native entity.',
          declaration.source,
        );
      }
      const behavior = readRecord(entity.native.control_behavior);
      if (behavior === undefined) continue;
      const field = producer.config.operation === 'select' ? 'index_signal' : 'count_signal';
      const signalField = readRecord(behavior[field]);
      const key = nativeSignalKey(signalField);
      const exactParameter = directSignalParameterByNativeSlot.get(
        `${producerIndex}:selector:${field}`,
      );
      let replacement: Record<string, unknown> | undefined;
      if (exactParameter !== undefined) {
        replacement = exactSignalReplacement(
          exactParameter.parameter,
          signalField,
          exactParameter.fixedQuality,
          `Selector ${field}`,
          exactParameter.path,
          exactParameter.source,
        );
      } else {
        const placeholder = key === undefined ? undefined : replacementsByOriginal.get(key);
        if (signalField === undefined || placeholder === undefined) continue;
        const preservedFields = { ...signalField };
        delete preservedFields.type;
        replacement = Object.freeze({ ...preservedFields, name: placeholder });
      }
      if (replacement === undefined) continue;
      const nextBehavior = Object.freeze({
        ...behavior,
        [field]: replacement,
      }) as unknown as NativeBlueprintJsonObject;
      patchedByNumber.set(
        entityNumber,
        Object.freeze({ ...entity.native, control_behavior: nextBehavior }),
      );
      continue;
    }
    if (producer.kind !== 'constant') continue;
    if (entity === undefined) {
      const declaration = signalDeclarations[0]!;
      reject(
        `$.parameters[${declarations.indexOf(declaration)}]`,
        'projected Constant producer is missing its native entity.',
        declaration.source,
      );
    }
    const behavior = readRecord(entity.native.control_behavior);
    const sectionsRecord = readRecord(behavior?.sections);
    const nativeSections = sectionsRecord?.sections;
    if (!Array.isArray(nativeSections)) continue;
    let entityChanged = false;
    const nextSections = nativeSections.map((sectionValue, sectionIndex) => {
      const section = readRecord(sectionValue);
      const filtersValue = section?.filters;
      if (!Array.isArray(filtersValue)) return sectionValue;
      let sectionChanged = false;
      const nextFilters = filtersValue.map((filterValue, filterIndex) => {
        const filter = readRecord(filterValue);
        const name = filter?.name;
        const type = filter?.type ?? 'item';
        const quality = filter?.quality;
        if (typeof name !== 'string' || typeof type !== 'string') return filterValue;
        const exactParameter = directSignalParameterByNativeSlot.get(
          `${producerIndex}:constant:${sectionIndex}:${filterIndex}`,
        );
        let key: string;
        try {
          key = signalKey({
            type: type as SignalId['type'],
            name,
            ...(typeof quality === 'string' ? { quality } : {}),
          });
        } catch {
          return filterValue;
        }
        if (filter === undefined) return filterValue;
        if (exactParameter !== undefined) {
          const replacement = exactSignalReplacement(
            exactParameter.parameter,
            filter,
            exactParameter.fixedQuality,
            'Constant filter',
            exactParameter.path,
            exactParameter.source,
          );
          if (replacement === undefined) return filterValue;
          sectionChanged = true;
          return replacement;
        }
        let placeholder: string | undefined;
        placeholder = replacementsByOriginal.get(key);
        if (placeholder === undefined) return filterValue;
        const preservedFields = { ...filter };
        delete preservedFields.type;
        sectionChanged = true;
        return Object.freeze({ ...preservedFields, name: placeholder });
      });
      if (!sectionChanged || section === undefined) return sectionValue;
      entityChanged = true;
      return Object.freeze({ ...section, filters: Object.freeze(nextFilters) });
    });
    if (!entityChanged || behavior === undefined || sectionsRecord === undefined) continue;
    const nextBehavior = Object.freeze({
      ...behavior,
      sections: Object.freeze({ ...sectionsRecord, sections: Object.freeze(nextSections) }),
    });
    patchedByNumber.set(
      entityNumber,
      Object.freeze({ ...entity.native, control_behavior: nextBehavior }),
    );
  }
  const projectedEntities =
    patchedByNumber.size === 0
      ? projectedFcir.entities
      : Object.freeze(
          projectedFcir.entities.map((entity) => {
            const nativeFields = patchedByNumber.get(entity.entityNumber);
            return nativeFields === undefined
              ? entity
              : Object.freeze({ ...entity, native: nativeFields });
          }),
        );
  const constantSourceByProducerIndex = new Map<number, SourceSpan>();
  for (const capture of state.source.constantTemplates) {
    const relation = relations.get(capture.captureId);
    if (relation?.kind === 'constant') {
      constantSourceByProducerIndex.set(relation.producerIndex, capture.source);
    }
  }
  const parameterSourceByPlaceholder = new Map<string, SourceSpan>();
  for (const [parameter, info] of signalInfoByParameter) {
    const placeholder = allocatedSignalNames.get(parameter);
    if (placeholder !== undefined)
      parameterSourceByPlaceholder.set(placeholder, info.declaration.source);
  }
  const projectedByNumber = new Map(
    projectedEntities.map((entity) => [entity.entityNumber, entity]),
  );
  const serializedFieldIdentity = (
    record: Record<string, unknown>,
    key: string,
  ): readonly unknown[] => (record[key] === undefined ? ['absent'] : ['present', record[key]]);
  for (const [producerIndex, producer] of replacement.circuit.producers.entries()) {
    if (producer.kind !== 'constant') continue;
    const entityNumber = producerIndex + 1;
    const entity = projectedByNumber.get(entityNumber);
    const behavior = readRecord(entity?.native.control_behavior);
    const sections = readRecord(behavior?.sections)?.sections;
    if (!Array.isArray(sections)) continue;
    for (const [sectionIndex, sectionValue] of sections.entries()) {
      const section = readRecord(sectionValue);
      const filters = section?.filters;
      if (!Array.isArray(filters)) continue;
      const seen = new Map<string, number>();
      for (const [filterIndex, filterValue] of filters.entries()) {
        const filter = readRecord(filterValue);
        const name = filter?.name;
        const type = filter?.type;
        if (
          filter === undefined ||
          typeof name !== 'string' ||
          (type !== undefined && typeof type !== 'string')
        ) {
          continue;
        }
        const identity = JSON.stringify([
          type ?? 'item',
          name,
          serializedFieldIdentity(filter, 'quality'),
          serializedFieldIdentity(filter, 'comparator'),
        ]);
        const previousIndex = seen.get(identity);
        if (previousIndex !== undefined) {
          const path = `$.blueprint.entities[${entityNumber - 1}].control_behavior.sections.sections[${sectionIndex}].filters[${filterIndex}]`;
          reject(
            path,
            `duplicate native Constant filter identity at entity ${entityNumber}, section ${sectionIndex + 1} (filters ${previousIndex + 1} and ${filterIndex + 1}) would be collapsed by Factorio; use distinct Signals or put intended contributions in separate sections or devices.`,
            constantSourceByProducerIndex.get(producerIndex) ??
              producer.provenance.source ??
              parameterSourceByPlaceholder.get(name),
          );
        }
        seen.set(identity, filterIndex);
      }
    }
  }
  const native = Object.freeze({
    ...projectedFcir,
    entities: projectedEntities,
    parameters: Object.freeze(parameters),
  });
  validateNativeBlueprintFcir(native);
  const provider = state.prototypes;
  if (provider !== undefined) {
    const allocatedNativeSignalNames = new Set(
      parameters.flatMap((parameter) => (parameter.type === 'id' ? [parameter.id] : [])),
    );
    const projectedByNumber = new Map(
      native.entities.map((entity) => [entity.entityNumber, entity]),
    );
    const profile = `selected prototype profile Factorio ${provider.environment.factorioVersion} (${provider.identity})`;
    const validateSignal = (value: unknown, path: string, source: SourceSpan | undefined): void => {
      const field = readRecord(value);
      const name = field?.name;
      const type = field?.type ?? 'item';
      if (typeof name !== 'string' || typeof type !== 'string') return;
      if (
        type !== 'item' &&
        type !== 'fluid' &&
        type !== 'virtual' &&
        type !== 'space-location' &&
        type !== 'asteroid-chunk'
      )
        return;

      const quality = field?.quality;
      if (
        typeof quality === 'string' &&
        provider.capabilities.qualities &&
        provider.getQuality(quality) === undefined
      ) {
        reject(
          `${path}.quality`,
          `Signal quality ${JSON.stringify(quality)} was not found in ${profile}.`,
          source,
        );
      }

      if (type === 'item' && allocatedNativeSignalNames.has(name)) return;
      if (type === 'virtual' && nativeSignalWildcards.has(name)) return;

      const exists =
        type === 'item'
          ? provider.getItem(name) !== undefined
          : type === 'fluid'
            ? provider.capabilities.fluids
              ? provider.getFluid(name) !== undefined
              : undefined
            : type === 'virtual'
              ? provider.capabilities.virtualSignals
                ? provider.getVirtualSignal(name) !== undefined
                : undefined
              : type === 'space-location'
                ? provider.capabilities.spaceLocations
                  ? provider.getSpaceLocation(name) !== undefined
                  : undefined
                : type === 'asteroid-chunk'
                  ? provider.capabilities.asteroidChunks
                    ? provider.getAsteroidChunk(name) !== undefined
                    : undefined
                  : undefined;
      if (exists === false) {
        reject(path, `Signal ${type}:${name} was not found in ${profile}.`, source);
      }
    };

    for (const [producerIndex, producer] of replacement.circuit.producers.entries()) {
      const entity = projectedByNumber.get(producerIndex + 1);
      if (entity === undefined) continue;
      const source = entity.source ?? producer.provenance.source;
      const controlPath = `$.blueprint.entities[${entity.entityNumber - 1}].control_behavior`;
      const behavior = readRecord(entity.native.control_behavior);
      if (behavior === undefined) continue;

      if (producer.kind === 'constant') {
        const sections = readRecord(behavior.sections)?.sections;
        if (!Array.isArray(sections)) continue;
        for (const [sectionIndex, sectionValue] of sections.entries()) {
          const filters = readRecord(sectionValue)?.filters;
          if (!Array.isArray(filters)) continue;
          for (const [filterIndex, filter] of filters.entries()) {
            validateSignal(
              filter,
              `${controlPath}.sections.sections[${sectionIndex}].filters[${filterIndex}]`,
              source,
            );
          }
        }
        continue;
      }

      if (producer.kind === 'arithmetic') {
        const arithmetic = readRecord(behavior.arithmetic_conditions);
        for (const field of ['first_signal', 'second_signal', 'output_signal'] as const) {
          validateSignal(
            arithmetic?.[field],
            `${controlPath}.arithmetic_conditions.${field}`,
            source,
          );
        }
        continue;
      }

      if (producer.kind === 'selector') {
        for (const field of ['index_signal', 'count_signal'] as const) {
          validateSignal(behavior[field], `${controlPath}.${field}`, source);
        }
        continue;
      }

      const decider = readRecord(behavior.decider_conditions);
      const conditions = decider?.conditions;
      if (Array.isArray(conditions)) {
        for (const [conditionIndex, conditionValue] of conditions.entries()) {
          const condition = readRecord(conditionValue);
          for (const field of ['first_signal', 'second_signal'] as const) {
            validateSignal(
              condition?.[field],
              `${controlPath}.decider_conditions.conditions[${conditionIndex}].${field}`,
              source,
            );
          }
        }
      }
      for (const field of ['outputs', 'else_outputs'] as const) {
        const outputs = decider?.[field];
        if (!Array.isArray(outputs)) continue;
        for (const [outputIndex, outputValue] of outputs.entries()) {
          validateSignal(
            readRecord(outputValue)?.signal,
            `${controlPath}.decider_conditions.${field}[${outputIndex}].signal`,
            source,
          );
        }
      }
    }
  }
  return Object.freeze({
    fcir: native,
    presentation: projected.presentation,
    placementAdvisories: projected.placementAdvisories ?? Object.freeze([]),
    circuitWireReachAdvisories: projected.circuitWireReachAdvisories ?? Object.freeze([]),
    producers: replacement.circuit.producers,
  });
}

/** Preserves the original FCIR-only API for CLI and runtime callers. */
export function exportSourceCompilationNativeBlueprint(
  compilation: LocalSourceCompilation,
  options: SourceCompilationNativeBlueprintProjectionOptions,
): NativeBlueprintFcir {
  return exportSourceCompilationNativeBlueprintProjection(compilation, options).fcir;
}

/** Immutable host-local pair of one compilation's concrete Plan and physical circuit. */
export interface BoundSourceCompilationCircuit {
  readonly plan: DirectElaborationPlan;
  readonly resolvedCircuit: ResolvedCircuit;
}

/** Binds this exact compilation into a matching, strictly replayable concrete pair. */
export function bindSourceCompilationCircuit(
  compilation: LocalSourceCompilation,
  bindings: readonly BlueprintParameterBinding[] = [],
): BoundSourceCompilationCircuit {
  const state = capturedParametersByCompilation.get(compilation);
  if (state === undefined) {
    throw new TypeError('Compilation has no host-local source parameter declarations.');
  }
  if (state.execution === undefined || state.plan === undefined) {
    throw new TypeError('Compilation has no canonical execution available for parameter binding.');
  }
  if (state.resolvedCircuit === undefined) {
    throw new TypeError('Compilation has no resolved circuit available for parameter binding.');
  }

  const effectiveBindings = concreteSourceParameterBindings(state.source, bindings);
  const recipeIngredientResolutions = resolveSourceRecipeIngredientReferences(
    state.source.constantTemplates.map(({ template }) => template),
    state.source.selectorTemplates.map(({ template }) => template),
    state.prototypes,
    effectiveBindings,
    new Set(),
    state.source.resolvedNumberDefaults?.recipeIngredientAmountOriginalFor,
    state.source.arithmeticTemplates.map(({ template }) => template),
    state.source.deciderTemplates.map(({ template }) => template),
  );
  const replacement = bindCapturedSourceConfigurationTemplatesWithRelations(
    state.source,
    state.execution,
    sourceConfigurationBindings(state.source, effectiveBindings),
    recipeIngredientResolutions,
    state.source.resolvedNumberDefaults?.numericExpressionOriginalFor,
    state.source.resolvedNumberDefaults?.signalPropertyFor,
  );
  const plan = materializeCapturedPlan(
    state.plan,
    replacement.captureRelations,
    replacement.circuit,
  );
  const resolvedCircuit = canonicalResolvedCircuit(
    state.resolvedCircuit,
    plan,
    replacement.circuit,
  ) as ResolvedCircuit;
  executeResolvedDirectPlan(plan, resolvedCircuit, state.nativeDeciderAssets);
  return Object.freeze({ plan, resolvedCircuit });
}

/** Returns the host-only assets owned by this compilation for parameter-session replay. */
export function sourceCompilationNativeDeciderAssets(
  compilation: LocalSourceCompilation,
): ReadonlyMap<string, NativeDeciderAssetReference> | undefined {
  return nativeDeciderAssetContextByCompilation.get(compilation);
}

/** Runs the complete browser/Node-neutral compilation pipeline once. */
export function compileSourceProgram(
  file: SourceFileSnapshot,
  environment: SourceCompilationEnvironment = {},
  preflightDiagnostics: readonly Diagnostic[] = [],
  observe?: SourceCompilationObserver,
): LocalSourceCompilation {
  observe?.('parse');
  return compileParsedSource(parseFile(file), environment, preflightDiagnostics, observe);
}

/** Compiles an already project-parsed file without repeating parser work. */
export function compileParsedSourceProgram(
  file: ParsedSourceFile,
  environment: SourceCompilationEnvironment = {},
  preflightDiagnostics: readonly Diagnostic[] = [],
  observe?: SourceCompilationObserver,
): LocalSourceCompilation {
  return compileParsedSource(file, environment, preflightDiagnostics, observe);
}

/** Links the selected local entry graphs before executing the circuit graph once. */
export function compileSourceProjectProgram(
  input: unknown,
  environment: SourceCompilationEnvironment = {},
  options: { readonly validateTestGraph?: boolean } = {},
  observe?: SourceCompilationObserver,
): SourceProjectCompilationResult {
  observe?.('parse');
  const normalized = normalizeSourceProjectSnapshot(input);
  if (normalized.snapshot === undefined) {
    return { diagnostics: normalized.diagnostics };
  }
  const linked = linkSourceProject(normalized.snapshot);
  if (linked === undefined) {
    return {
      diagnostics: [
        {
          code: 'CL2000',
          severity: 'error',
          message: 'Unable to link the normalized project snapshot.',
        },
      ],
    };
  }
  return compileLinkedSourceProjectProgram(linked, environment, options, observe);
}

/** Compiles a linker result without reparsing, for hosts that also need its reachable-file list. */
export function compileLinkedSourceProjectProgram(
  linked: LinkedSourceProject,
  environment: SourceCompilationEnvironment = {},
  options: { readonly validateTestGraph?: boolean } = {},
  observe?: SourceCompilationObserver,
): SourceProjectCompilationResult {
  const entry = linked.files.get(linked.snapshot.circuitEntry);
  if (entry === undefined) {
    return {
      linked,
      diagnostics: [
        { code: 'CL2000', severity: 'error', message: 'The circuit entrypoint is unavailable.' },
      ],
    };
  }
  const circuitParserKeys = new Set(
    linked.circuit.modules.flatMap((module) => module.file.diagnostics.map(diagnosticKey)),
  );
  const preflight: Diagnostic[] = linked.circuit.diagnostics.filter(
    (diagnostic) =>
      !linked.circuit.modules.some((module) =>
        module.file.diagnostics.some(
          (parserDiagnostic) => diagnosticKey(parserDiagnostic) === diagnosticKey(diagnostic),
        ),
      ),
  );
  if (options.validateTestGraph && linked.test !== undefined) {
    preflight.push(
      ...linked.test.diagnostics.filter(
        (diagnostic) => !circuitParserKeys.has(diagnosticKey(diagnostic)),
      ),
    );
    const circuitPaths = new Set(linked.circuit.modules.map(({ file }) => file.path));
    preflight.push(
      ...linked.test.modules.flatMap((module) =>
        circuitPaths.has(module.file.path) || module.file.diagnostics.length > 0
          ? []
          : validateDslSemantics(module.file, {
              importedFunctions: module.importedFunctions,
              projectModule: true,
            }),
      ),
    );
  }
  const uniquePreflight = [
    ...new Map(preflight.map((diagnostic) => [diagnosticKey(diagnostic), diagnostic])).values(),
  ];
  const compilation = compileParsedSource(
    entry,
    environment,
    uniquePreflight,
    observe,
    linked.circuit,
  );
  return { linked, compilation, diagnostics: compilation.pipelineDiagnostics };
}

function diagnosticKey(diagnostic: Diagnostic): string {
  return `${diagnostic.code}:${diagnostic.message}:${diagnostic.span?.fileId ?? ''}:${diagnostic.span?.start ?? ''}:${diagnostic.span?.end ?? ''}`;
}

/** Removes every host-local value before a result crosses a process/Worker boundary. */
export function sourceCompilationArtifact(
  compilation: LocalSourceCompilation,
): SourceCompilationArtifact {
  if (parameterSourceArtifacts.has(compilation)) {
    const {
      execution: _execution,
      elaborationJavaScript: _internalLowering,
      ...artifact
    } = compilation;
    return artifact;
  }
  const { execution: _execution, ...artifact } = compilation;
  return artifact;
}
