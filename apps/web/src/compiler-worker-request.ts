import {
  cloneEntityReplayContextTransport,
  EntityReplayContextError,
  entityReplayContextIdentity,
  entityReplayContextTransport,
  type EntityReplayContextTransport,
  type TrustedEntityReplayContext,
} from '@comblang/compiler/entity-replay-context';
import {
  FactorioDumpError,
  loadPrototypeInputJson,
  loadPrototypeAsset,
  PrototypeAssetError,
  PrototypeInputError,
  PrototypeValidationError,
  type LoadedPrototypeInput,
  type PrototypeProvider,
} from '@comblang/prototypes';
import { BlueprintDocumentError, BlueprintExchangeError } from '@comblang/blueprint/errors';
import { decodeBlueprintExchange } from '@comblang/blueprint/exchange-codec';
import { BlueprintImportAnalysisError } from '@comblang/blueprint/import-analysis';
import { parseDiagnosticPolicy, type Diagnostic, type DiagnosticPolicy } from '@comblang/shared';
import {
  linkSourceProject,
  normalizeSourceProjectSnapshot,
  type SourceProjectSnapshot,
} from '@comblang/language';
import type { EntityPrototypeResolver } from '@comblang/runtime/entity-registry';
import type { SourceCompilationEnvironment } from '@comblang/runtime/source-compilation';
import {
  compileLinkedSourceProjectProgram,
  type LocalSourceCompilation,
  listSourceCompilationParameters,
  type BoundSourceCompilationCircuit,
  sourceCompilationArtifact,
  sourceCompilationBlueprintProjection,
  sourceCompilationCircuitWireReachProfiles,
} from '@comblang/runtime/source-compilation';
import {
  createSourceParameterBindingSession,
  type SourceParameterBindingSession,
} from '@comblang/runtime/source-parameter-binding';
import {
  conservativeEntityProvisioningPolicy,
  EntityProvisioningService,
} from '@comblang/runtime/entity-provisioning';
import {
  importCanonicalBlueprintSource,
  importCanonicalBlueprintSourceFromDocument,
} from '@comblang/runtime/blueprint-source-import';
import { BlueprintParameterError } from '../../../packages/compiler/src/blueprint-parameters.js';

import { compileOwnedSource } from './compile-source.js';
import {
  blockedBlueprintImportResponse,
  blueprintImportResponseRevision,
  CompilerWorkerBlueprintImportRequestError,
  projectBlueprintImportResult,
  readCompilerWorkerImportRequest,
} from './blueprint-import.js';
import {
  BrowserBlueprintExportRequestError,
  exportCompiledSourceBlueprint,
  readBlueprintExportOptions,
  type BlueprintExportOptions,
} from './blueprint-export.js';
import type {
  BrowserPrototypeEnvironmentReport,
  CompilerWorkerProgressStage,
  CompilerWorkerRequest,
  CompilerWorkerProjectRequest,
  CompilerWorkerParsedResponse,
  CompilerWorkerParameterBindingResult,
  CompilerWorkerBindRequest,
  CompilerWorkerBoundResponse,
  BrowserPrototypeProfile,
  CompilerWorkerImportRequest,
  CompilerWorkerImportedResponse,
  CompilerWorkerBlueprintExportRequest,
  CompilerWorkerBlueprintExportResponse,
} from './worker-protocol.js';

class BrowserPrototypeSelectionError extends Error {
  readonly code = 'WP1001';
}

class BrowserPrototypeCacheMissError extends Error {
  readonly code = 'WP1002';
}

class BrowserDiagnosticPolicyError extends Error {
  readonly code = 'WP1004';
}

class BrowserParameterBindingRequestError extends Error {
  readonly code = 'WP1006';
}

export class CompilerWorkerParameterBindingError extends Error {
  readonly code = 'WP1007';
}

/** Host-local authority supplied after the cloneable replay envelope is checked. */
export interface CompilerWorkerEntityHostContext {
  readonly trustedEntityReplayContext: TrustedEntityReplayContext;
  readonly prototypes?: PrototypeProvider;
  readonly entityPrototypeResolver?: EntityPrototypeResolver;
}

export interface CompilerWorkerRuntimeOptions {
  /** Resolves host-owned profiles and provider handles for one transport identity. */
  readonly resolveEntityReplayContext?: (
    transport: EntityReplayContextTransport,
  ) => CompilerWorkerEntityHostContext | undefined;
}

function profileFailure(error: unknown): Diagnostic {
  return {
    code:
      error instanceof PrototypeValidationError
        ? error.code
        : error instanceof PrototypeAssetError
          ? error.code
          : error instanceof PrototypeInputError || error instanceof FactorioDumpError
            ? error.code
            : error instanceof BrowserPrototypeSelectionError ||
                error instanceof BrowserPrototypeCacheMissError
              ? error.code
              : error instanceof BrowserDiagnosticPolicyError
                ? error.code
                : error instanceof BrowserBlueprintExportRequestError
                  ? error.code
                  : error instanceof BrowserParameterBindingRequestError
                    ? error.code
                    : error instanceof EntityReplayContextError
                      ? error.code
                      : 'WP1003',
    severity: 'error',
    message: error instanceof Error ? error.message : 'Unable to load the prototype profile.',
  };
}

function readParameterBindingFlag(request: { readonly parameterBinding?: unknown }): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(request, 'parameterBinding');
  if (descriptor === undefined) return false;
  if (!('value' in descriptor) || !descriptor.enumerable) {
    throw new BrowserParameterBindingRequestError(
      '$.parameterBinding: expected an enumerable data property.',
    );
  }
  if (descriptor.value === undefined) return false;
  if (typeof descriptor.value !== 'boolean') {
    throw new BrowserParameterBindingRequestError('$.parameterBinding: expected a boolean.');
  }
  return descriptor.value;
}

interface WorkerCompileOptions {
  readonly epoch: number;
  readonly revision: number;
  readonly file: { readonly path: string; readonly text: string };
  readonly parameterBinding: boolean;
  readonly environment?: SourceCompilationEnvironment;
  readonly preflightDiagnostics?: readonly Diagnostic[];
  readonly observe: ((stage: CompilerWorkerProgressStage) => void) | undefined;
  readonly blueprintExport: BlueprintExportOptions | undefined;
  readonly prototypeEnvironment?: BrowserPrototypeEnvironmentReport;
}

interface WorkerResolvedEnvironment {
  readonly environment: SourceCompilationEnvironment;
  readonly prototypeEnvironment?: BrowserPrototypeEnvironmentReport;
}

export class CompilerWorkerRuntime {
  readonly #profiles = new Map<string, LoadedPrototypeInput>();
  readonly #entityProvisioning = new EntityProvisioningService();
  #parameterSession:
    | {
        readonly token: string;
        readonly revision: number;
        readonly session: SourceParameterBindingSession;
      }
    | undefined;
  #sourceExport:
    | {
        readonly revision: number;
        readonly file: { readonly path: string; readonly text: string };
        readonly compilation: LocalSourceCompilation;
        readonly linkedProject: boolean;
        readonly blueprintProjection?: ReturnType<typeof sourceCompilationBlueprintProjection>;
      }
    | undefined;
  #parseEpoch = 0;
  #tokenNonce: string | undefined;
  #tokenSequence = 0;
  readonly #resolveEntityReplayContext:
    | ((transport: EntityReplayContextTransport) => CompilerWorkerEntityHostContext | undefined)
    | undefined;

  constructor(options: CompilerWorkerRuntimeOptions = {}) {
    this.#resolveEntityReplayContext = options.resolveEntityReplayContext;
  }

  async handle(
    request: CompilerWorkerRequest,
    observe?: (stage: CompilerWorkerProgressStage) => void,
  ): Promise<CompilerWorkerParsedResponse> {
    const epoch = ++this.#parseEpoch;
    this.#parameterSession = undefined;
    this.#sourceExport = undefined;
    const revision = request.revision;
    const file = Object.freeze({ path: request.file.path, text: request.file.text });
    observe?.('receive');
    let parameterBinding: boolean;
    try {
      parameterBinding = readParameterBindingFlag(request);
    } catch (error) {
      return this.#compileResponse({
        epoch,
        revision,
        file,
        parameterBinding: false,
        preflightDiagnostics: [profileFailure(error)],
        observe,
        blueprintExport: {},
      });
    }
    let blueprintExport: BlueprintExportOptions | undefined;
    try {
      blueprintExport = readBlueprintExportOptions(request);
    } catch (error) {
      return this.#compileResponse({
        epoch,
        revision,
        file,
        parameterBinding,
        preflightDiagnostics: [profileFailure(error)],
        observe,
        blueprintExport: {},
      });
    }
    let diagnosticPolicy: DiagnosticPolicy | undefined;
    try {
      diagnosticPolicy =
        request.diagnosticPolicy === undefined
          ? undefined
          : parseDiagnosticPolicy(request.diagnosticPolicy);
    } catch (error) {
      return this.#compileResponse({
        epoch,
        revision,
        file,
        parameterBinding,
        preflightDiagnostics: [
          profileFailure(
            new BrowserDiagnosticPolicyError(
              error instanceof Error ? error.message : 'Invalid diagnostic policy.',
            ),
          ),
        ],
        observe,
        blueprintExport,
      });
    }
    let resolved: WorkerResolvedEnvironment;
    try {
      resolved = await this.#resolveEnvironment(
        request.prototypeProfile,
        request.entityReplayContext,
        diagnosticPolicy,
        observe,
      );
    } catch (error) {
      return this.#compileResponse({
        epoch,
        revision,
        file,
        parameterBinding,
        preflightDiagnostics: [profileFailure(error)],
        observe,
        blueprintExport,
      });
    }
    return this.#compileResponse({
      epoch,
      revision,
      file,
      parameterBinding,
      environment: resolved.environment,
      observe,
      blueprintExport,
      ...(resolved.prototypeEnvironment === undefined
        ? {}
        : { prototypeEnvironment: resolved.prototypeEnvironment }),
    });
  }

  async handleProject(
    request: CompilerWorkerProjectRequest,
    observe?: (stage: CompilerWorkerProgressStage) => void,
  ): Promise<CompilerWorkerParsedResponse> {
    const epoch = ++this.#parseEpoch;
    this.#parameterSession = undefined;
    this.#sourceExport = undefined;
    observe?.('receive');

    const preflight: Diagnostic[] = [];
    let parameterBinding = false;
    try {
      parameterBinding = readParameterBindingFlag(request);
    } catch (error) {
      preflight.push(profileFailure(error));
    }
    let diagnosticPolicy: DiagnosticPolicy | undefined;
    try {
      diagnosticPolicy =
        request.diagnosticPolicy === undefined
          ? undefined
          : parseDiagnosticPolicy(request.diagnosticPolicy);
    } catch (error) {
      preflight.push(
        profileFailure(
          new BrowserDiagnosticPolicyError(
            error instanceof Error ? error.message : 'Invalid diagnostic policy.',
          ),
        ),
      );
    }

    const normalized = normalizeSourceProjectSnapshot(request.project);
    preflight.push(...normalized.diagnostics);
    const project = normalized.snapshot;
    const entry = project?.files.find(({ path }) => path === project.circuitEntry) ??
      project?.files[0] ?? { path: 'project.ts', text: '' };
    let resolved: WorkerResolvedEnvironment | undefined;
    try {
      resolved = await this.#resolveEnvironment(
        request.prototypeProfile,
        request.entityReplayContext,
        diagnosticPolicy,
        observe,
      );
    } catch (error) {
      preflight.push(profileFailure(error));
    }

    let compilation: LocalSourceCompilation;
    let blueprintProjection: ReturnType<typeof sourceCompilationBlueprintProjection> | undefined;
    if (project !== undefined && resolved !== undefined && preflight.length === 0) {
      const linked = linkSourceProject(project);
      if (linked === undefined) {
        preflight.push({
          code: 'CL2000',
          severity: 'error',
          message: 'Unable to link the normalized project snapshot.',
        });
        compilation = compileOwnedSource(
          entry,
          resolved.environment,
          preflight,
          observe,
        ).compilation;
      } else {
        const result = compileLinkedSourceProjectProgram(
          linked,
          resolved.environment,
          { validateTestGraph: true },
          observe,
        );
        if (result.compilation === undefined) {
          preflight.push(...result.diagnostics);
          compilation = compileOwnedSource(
            entry,
            resolved.environment,
            preflight,
            observe,
          ).compilation;
        } else {
          compilation = result.compilation;
          if (
            compilation.resolvedCircuit !== undefined &&
            !compilation.pipelineDiagnostics.some(({ severity }) => severity === 'error')
          ) {
            try {
              blueprintProjection = sourceCompilationBlueprintProjection(
                compilation,
                compilation.resolvedCircuit.ir,
              );
            } catch {
              // Advisory projection failure does not invalidate the linked compilation.
            }
          }
        }
      }
    } else {
      compilation = compileOwnedSource(
        entry,
        resolved?.environment,
        preflight,
        observe,
      ).compilation;
    }

    if (epoch === this.#parseEpoch) {
      this.#sourceExport = {
        revision: request.revision,
        file: entry,
        compilation,
        linkedProject: true,
        ...(blueprintProjection === undefined ? {} : { blueprintProjection }),
      };
    }
    const response: CompilerWorkerParsedResponse = {
      kind: 'parsed',
      revision: request.revision,
      result: sourceCompilationArtifact(compilation),
      ...(blueprintProjection === undefined ? {} : { blueprintProjection }),
      ...(resolved?.prototypeEnvironment === undefined
        ? {}
        : { prototypeEnvironment: resolved.prototypeEnvironment }),
    };
    if (!parameterBinding || epoch !== this.#parseEpoch) return response;
    const errors = compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error');
    if (errors.length > 0) {
      return { ...response, parameterBinding: { ok: false, diagnostics: errors } };
    }
    try {
      if (listSourceCompilationParameters(compilation).length === 0) {
        return { ...response, parameterBinding: { ok: true, parameters: [] } };
      }
      const session = createSourceParameterBindingSession(compilation);
      const token = this.#issueToken();
      this.#parameterSession = { token, revision: request.revision, session };
      return {
        ...response,
        parameterBinding: { ok: true, parameters: session.parameters, token },
      };
    } catch (error) {
      const diagnostic: Diagnostic = {
        code: 'WP1007',
        severity: 'error',
        message: error instanceof Error ? error.message : 'Unable to retain parameter bindings.',
      };
      return { ...response, parameterBinding: { ok: false, diagnostics: [diagnostic] } };
    }
  }

  async handleImport(
    input: unknown,
    observe?: (stage: CompilerWorkerProgressStage) => void,
  ): Promise<CompilerWorkerImportedResponse> {
    const revision = blueprintImportResponseRevision(input);
    observe?.('receive');
    let request: CompilerWorkerImportRequest;
    try {
      request = readCompilerWorkerImportRequest(input);
    } catch (error) {
      const requestError =
        error instanceof CompilerWorkerBlueprintImportRequestError
          ? error
          : new CompilerWorkerBlueprintImportRequestError('$', 'invalid import request.');
      return blockedBlueprintImportResponse(
        revision,
        requestError.code,
        requestError.message,
        requestError.path,
      );
    }

    let resolved: WorkerResolvedEnvironment;
    try {
      resolved = await this.#resolveEnvironment(
        request.prototypeProfile,
        request.entityReplayContext,
        undefined,
        observe,
      );
    } catch (error) {
      const diagnostic = profileFailure(error);
      const path =
        error !== null &&
        typeof error === 'object' &&
        'path' in error &&
        typeof error.path === 'string'
          ? error.path
          : undefined;
      return blockedBlueprintImportResponse(
        request.revision,
        diagnostic.code,
        diagnostic.message,
        path,
      );
    }

    try {
      const source = { path: request.sourcePath };
      const result =
        request.document.format === 'exchange'
          ? importCanonicalBlueprintSourceFromDocument(
              await decodeBlueprintExchange(request.document.text),
              source,
              resolved.environment,
            )
          : importCanonicalBlueprintSource(request.document.text, source, resolved.environment);
      const response: CompilerWorkerImportedResponse = {
        kind: 'blueprint-imported',
        revision: request.revision,
        result: projectBlueprintImportResult(result),
        ...(resolved.prototypeEnvironment === undefined
          ? {}
          : { prototypeEnvironment: resolved.prototypeEnvironment }),
      };
      return response;
    } catch (error) {
      const typedImportError =
        error instanceof BlueprintDocumentError ||
        error instanceof BlueprintExchangeError ||
        error instanceof BlueprintImportAnalysisError;
      const code = typedImportError ? error.code : 'WP1010';
      const message =
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'Unexpected Worker blueprint import failure.';
      const path = typedImportError ? error.path : undefined;
      return blockedBlueprintImportResponse(request.revision, code, message, path);
    }
  }

  async #resolveEnvironment(
    profile: BrowserPrototypeProfile | undefined,
    transportedEntityReplayContext: EntityReplayContextTransport | undefined,
    diagnosticPolicy: DiagnosticPolicy | undefined,
    observe: ((stage: CompilerWorkerProgressStage) => void) | undefined,
  ): Promise<WorkerResolvedEnvironment> {
    let entityReplayContext =
      transportedEntityReplayContext === undefined
        ? undefined
        : cloneEntityReplayContextTransport(transportedEntityReplayContext);
    let entityHostContext: CompilerWorkerEntityHostContext | undefined;
    if (entityReplayContext !== undefined && this.#resolveEntityReplayContext !== undefined) {
      entityHostContext = this.#resolveEntityReplayContext(entityReplayContext);
      if (entityHostContext !== undefined) {
        const trustedTransport = entityReplayContextTransport(
          entityHostContext.trustedEntityReplayContext,
        );
        if (
          entityReplayContextIdentity(trustedTransport) !==
          entityReplayContextIdentity(entityReplayContext)
        ) {
          throw new EntityReplayContextError(
            'ER1001',
            '$.entityReplayContext',
            'host-bound trusted context does not match the request transport.',
          );
        }
      }
    }

    if (profile === undefined) {
      if (
        entityHostContext?.prototypes !== undefined &&
        (entityHostContext.prototypes.identity !==
          entityHostContext.trustedEntityReplayContext.database.identity ||
          entityHostContext.prototypes.schemaVersion !==
            entityHostContext.trustedEntityReplayContext.database.schemaVersion)
      ) {
        throw new EntityReplayContextError(
          'ER1001',
          '$.entityReplayContext.database',
          'host-bound provider does not match the trusted Entity context.',
        );
      }
      return {
        environment: {
          ...(entityHostContext?.prototypes === undefined
            ? {}
            : { prototypes: entityHostContext.prototypes }),
          ...(diagnosticPolicy === undefined ? {} : { diagnosticPolicy }),
          ...(entityReplayContext === undefined ? {} : { entityReplayContext }),
          ...(entityHostContext === undefined
            ? {}
            : {
                trustedEntityReplayContext: entityHostContext.trustedEntityReplayContext,
                ...(entityHostContext.entityPrototypeResolver === undefined
                  ? {}
                  : { entityPrototypeResolver: entityHostContext.entityPrototypeResolver }),
              }),
        },
      };
    }

    observe?.('profile');
    if (
      'source' in profile &&
      profile.assetManifest !== undefined &&
      profile.factorioDumpMetadata !== undefined
    ) {
      throw new BrowserPrototypeSelectionError(
        'A prototype profile cannot combine raw-dump metadata with a generated-asset manifest.',
      );
    }
    const referenceIdentity = 'identity' in profile ? profile.identity : undefined;
    const loaded =
      'source' in profile
        ? profile.assetManifest === undefined
          ? await loadPrototypeInputJson(profile.source, {
              ...(profile.factorioDumpMetadata === undefined
                ? {}
                : { factorioDumpMetadata: profile.factorioDumpMetadata }),
            })
          : {
              ...(await loadPrototypeAsset(profile.source, profile.assetManifest)),
              format: 'normalized' as const,
              warnings: Object.freeze([]),
            }
        : this.#profiles.get(profile.identity);
    if (loaded === undefined) {
      throw new BrowserPrototypeCacheMissError(
        `Prototype environment ${referenceIdentity} is not loaded in this Worker; send its database JSON again.`,
      );
    }
    if ('source' in profile) {
      if (
        profile.expectedIdentity !== undefined &&
        profile.expectedIdentity !== loaded.prototypes.identity
      ) {
        throw new BrowserPrototypeSelectionError(
          `Prototype identity mismatch: expected ${profile.expectedIdentity}, loaded ${loaded.prototypes.identity}.`,
        );
      }
      this.#profiles.set(loaded.prototypes.identity, loaded);
    }
    const prototypeEnvironment: BrowserPrototypeEnvironmentReport = Object.freeze({
      identity: loaded.prototypes.identity,
      format: loaded.format,
      factorioVersion: loaded.prototypes.environment.factorioVersion,
      expansions: loaded.prototypes.environment.expansions,
      mods: loaded.prototypes.environment.mods,
      capabilities: loaded.prototypes.capabilities,
      warnings: loaded.warnings,
    });
    const provisioned = this.#entityProvisioning.provision(
      loaded.prototypes,
      conservativeEntityProvisioningPolicy,
    );
    if (entityHostContext !== undefined) {
      const trustedDatabase = entityHostContext.trustedEntityReplayContext.database;
      if (
        trustedDatabase.schemaVersion !== loaded.prototypes.schemaVersion ||
        trustedDatabase.identity !== loaded.prototypes.identity
      ) {
        throw new EntityReplayContextError(
          'ER1001',
          '$.entityReplayContext.database',
          'host-bound Entity context does not match the selected provider.',
        );
      }
      entityHostContext = {
        trustedEntityReplayContext: entityHostContext.trustedEntityReplayContext,
        prototypes: loaded.prototypes,
        entityPrototypeResolver:
          entityHostContext.entityPrototypeResolver ?? provisioned.entityPrototypeResolver,
      };
    } else {
      if (
        entityReplayContext !== undefined &&
        entityReplayContextIdentity(entityReplayContext) !==
          entityReplayContextIdentity(provisioned.entityReplayContext)
      ) {
        throw new EntityReplayContextError(
          'ER1001',
          '$.entityReplayContext',
          'selected Entity replay identity does not match the loaded provider.',
        );
      }
      entityReplayContext = provisioned.entityReplayContext;
      entityHostContext = {
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        prototypes: loaded.prototypes,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      };
    }
    return {
      environment: {
        prototypes: loaded.prototypes,
        ...(diagnosticPolicy === undefined ? {} : { diagnosticPolicy }),
        ...(entityReplayContext === undefined ? {} : { entityReplayContext }),
        ...(entityHostContext === undefined
          ? {}
          : {
              ...(entityHostContext.prototypes === undefined
                ? {}
                : { prototypes: entityHostContext.prototypes }),
              trustedEntityReplayContext: entityHostContext.trustedEntityReplayContext,
              ...(entityHostContext.entityPrototypeResolver === undefined
                ? {}
                : { entityPrototypeResolver: entityHostContext.entityPrototypeResolver }),
            }),
      },
      prototypeEnvironment,
    };
  }

  bindParameters(token: string, sourceRevision: number, overrides?: unknown) {
    const retained = this.#parameterSession;
    if (
      retained === undefined ||
      retained.token !== token ||
      retained.revision !== sourceRevision
    ) {
      throw new CompilerWorkerParameterBindingError(
        'WP1007: parameter binding token is missing, expired, or belongs to another source revision.',
      );
    }
    return retained.session.bind(overrides);
  }

  handleBinding(request: CompilerWorkerBindRequest): CompilerWorkerBoundResponse {
    try {
      const bound: BoundSourceCompilationCircuit = this.bindParameters(
        request.token,
        request.sourceRevision,
        request.overrides,
      );
      const retained = this.#sourceExport;
      let blueprintProjection: ReturnType<typeof sourceCompilationBlueprintProjection> | undefined;
      if (retained?.revision === request.sourceRevision) {
        try {
          blueprintProjection = sourceCompilationBlueprintProjection(
            retained.compilation,
            bound.resolvedCircuit.ir,
            {
              ...(sourceCompilationCircuitWireReachProfiles(retained.compilation) === undefined
                ? {}
                : { reportUnknownReachStatus: true }),
            },
          );
        } catch {
          // Blueprint diagnostics are advisory and cannot invalidate an applied binding.
        }
      }
      return {
        kind: 'bound',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: {
          ok: true,
          ...bound,
          ...(blueprintProjection === undefined
            ? {}
            : {
                blueprintProjection,
                blueprintAdvisories: [
                  ...(blueprintProjection.circuitWireReachAdvisories ?? []),
                  ...(blueprintProjection.placementAdvisories ?? []),
                ],
              }),
        },
      };
    } catch (error) {
      const diagnostic: Diagnostic =
        error instanceof BlueprintParameterError
          ? {
              code: error.code,
              severity: 'error',
              message: error.message,
              ...(error.span === undefined ? {} : { span: error.span }),
            }
          : error instanceof CompilerWorkerParameterBindingError
            ? { code: 'WP1007', severity: 'error', message: error.message }
            : {
                code: 'WP1008',
                severity: 'error',
                message:
                  error instanceof Error && error.message.length > 0
                    ? error.message
                    : 'Unexpected parameter binding failure.',
              };
      return {
        kind: 'bound',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: { ok: false, diagnostics: [diagnostic] },
      };
    }
  }

  handleBlueprintExport(
    request: CompilerWorkerBlueprintExportRequest,
  ): CompilerWorkerBlueprintExportResponse {
    const retained = this.#sourceExport;
    if (retained === undefined || retained.revision !== request.sourceRevision) {
      return {
        kind: 'blueprint-exported',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: {
          ok: false,
          diagnostics: [
            {
              code: 'WP1009',
              severity: 'error',
              message: 'The owning source compilation is no longer available for export.',
            },
          ],
        },
      };
    }
    if (retained.linkedProject) {
      return {
        kind: 'blueprint-exported',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: {
          ok: false,
          diagnostics: [
            {
              code: 'WP1009',
              severity: 'error',
              message: 'Blueprint export is unavailable for linked source projects.',
            },
          ],
        },
      };
    }
    try {
      const options = readBlueprintExportOptions(request) ?? {};
      return {
        kind: 'blueprint-exported',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: exportCompiledSourceBlueprint(
          retained.compilation,
          options,
          retained.file,
          options.includeCircuitWireReachAdvisories === true
            ? undefined
            : retained.blueprintProjection,
        ),
      };
    } catch (error) {
      return {
        kind: 'blueprint-exported',
        revision: request.revision,
        sourceRevision: request.sourceRevision,
        result: { ok: false, diagnostics: [profileFailure(error)] },
      };
    }
  }

  #issueToken(): string {
    if (this.#tokenNonce === undefined) {
      const cryptoApi = globalThis.crypto;
      if (cryptoApi === undefined || typeof cryptoApi.getRandomValues !== 'function') {
        throw new CompilerWorkerParameterBindingError(
          'WP1007: this runtime cannot allocate a parameter binding token.',
        );
      }
      const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
      this.#tokenNonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    this.#tokenSequence += 1;
    return `${this.#tokenNonce}.${this.#tokenSequence.toString(36)}`;
  }

  #compileResponse(options: WorkerCompileOptions): CompilerWorkerParsedResponse {
    const owned = compileOwnedSource(
      options.file,
      options.environment,
      options.preflightDiagnostics,
      options.observe,
      options.blueprintExport,
    );
    if (options.epoch === this.#parseEpoch) {
      this.#sourceExport = {
        revision: options.revision,
        file: options.file,
        compilation: owned.compilation,
        linkedProject: false,
        ...(owned.blueprintProjection === undefined
          ? {}
          : { blueprintProjection: owned.blueprintProjection }),
      };
    }
    const response: CompilerWorkerParsedResponse = {
      kind: 'parsed',
      revision: options.revision,
      result: owned.result,
      ...(owned.blueprintProjection === undefined
        ? {}
        : { blueprintProjection: owned.blueprintProjection }),
      ...(options.prototypeEnvironment === undefined
        ? {}
        : { prototypeEnvironment: options.prototypeEnvironment }),
    };
    if (!options.parameterBinding || options.epoch !== this.#parseEpoch) return response;

    const errors = owned.compilation.pipelineDiagnostics.filter(
      ({ severity }) => severity === 'error',
    );
    if (errors.length > 0) {
      return { ...response, parameterBinding: { ok: false, diagnostics: errors } };
    }

    try {
      if (listSourceCompilationParameters(owned.compilation).length === 0) {
        return { ...response, parameterBinding: { ok: true, parameters: [] } };
      }
      const session = createSourceParameterBindingSession(owned.compilation);
      const token = this.#issueToken();
      this.#parameterSession = { token, revision: options.revision, session };
      return {
        ...response,
        parameterBinding: { ok: true, parameters: session.parameters, token },
      };
    } catch (error) {
      const diagnostic: Diagnostic = {
        code: 'WP1007',
        severity: 'error',
        message: error instanceof Error ? error.message : 'Unable to retain parameter bindings.',
      };
      return { ...response, parameterBinding: { ok: false, diagnostics: [diagnostic] } };
    }
  }
}

const defaultRuntime = new CompilerWorkerRuntime();

export function handleCompilerWorkerRequest(
  request: CompilerWorkerRequest,
  observe?: (stage: CompilerWorkerProgressStage) => void,
) {
  return defaultRuntime.handle(request, observe);
}
