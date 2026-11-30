import type {
  CompilerWorkerBindRequest,
  CompilerWorkerBoundResponse,
  CompilerWorkerBlueprintExportRequest,
  CompilerWorkerBlueprintExportResponse,
  CompilerWorkerImportedResponse,
  CompilerWorkerMessageRequest,
  CompilerWorkerParsedResponse,
  CompilerWorkerProjectRequest,
  CompilerWorkerRequest,
} from './worker-protocol.js';

export const COMPILER_WORKER_BOOTSTRAP_NOTICE_DELAY_MS = 30000;

export type CompilerWorkerSchedulerPhase = 'absent' | 'booting' | 'ready' | 'busy';

export type CompilerWorkerCompletionOutcome = 'ignored' | 'stale' | 'accepted';

export interface CompilerWorkerBindingCapture {
  readonly workerId: number;
  readonly sourceRevision: number;
  readonly token: string;
}

export interface CompilerWorkerDispatch {
  readonly request: CompilerWorkerMessageRequest;
  readonly isCold: boolean;
}

/** Coordinates one Worker generation and keeps only the newest queued operation. */
export class CompilerWorkerScheduler {
  #nextWorkerId = 0;
  #currentWorkerId: number | undefined;
  #phase: CompilerWorkerSchedulerPhase = 'absent';
  #queuedRequest: CompilerWorkerMessageRequest | undefined;
  #activeRequest: CompilerWorkerMessageRequest | undefined;
  #bindingCapture: CompilerWorkerBindingCapture | undefined;
  #completedParse = false;

  get phase(): CompilerWorkerSchedulerPhase {
    return this.#phase;
  }

  get activeRevision(): number | undefined {
    return this.#activeRequest?.revision;
  }

  get activeRequest(): CompilerWorkerMessageRequest | undefined {
    return this.#activeRequest;
  }

  get queuedRequest(): CompilerWorkerMessageRequest | undefined {
    return this.#queuedRequest;
  }

  get bindingCapture(): CompilerWorkerBindingCapture | undefined {
    return this.#bindingCapture;
  }

  get hasQueuedRequest(): boolean {
    return this.#queuedRequest !== undefined;
  }

  createWorker(): number {
    if (this.#phase !== 'absent') throw new Error('Cannot create a Worker while one is active.');
    const workerId = ++this.#nextWorkerId;
    this.#currentWorkerId = workerId;
    this.#phase = 'booting';
    this.#bindingCapture = undefined;
    if (
      this.#queuedRequest?.kind === 'bind-parameters' ||
      this.#queuedRequest?.kind === 'import-blueprint' ||
      this.#queuedRequest?.kind === 'export-blueprint'
    ) {
      this.#queuedRequest = undefined;
    }
    this.#completedParse = false;
    return workerId;
  }

  isCurrent(workerId: number): boolean {
    return this.#currentWorkerId === workerId;
  }

  isBooting(workerId: number): boolean {
    return this.isCurrent(workerId) && this.#phase === 'booting';
  }

  enqueue(request: CompilerWorkerRequest | CompilerWorkerProjectRequest): void {
    this.#queuedRequest = request;
    this.#bindingCapture = undefined;
  }

  enqueueImport(
    request: Extract<CompilerWorkerMessageRequest, { kind: 'import-blueprint' }>,
  ): boolean {
    const canQueue =
      this.#phase === 'ready' ||
      (this.#phase === 'busy' && this.#activeRequest?.kind === 'import-blueprint');
    if (
      !canQueue ||
      this.#currentWorkerId === undefined ||
      this.#queuedRequest?.kind === 'parse' ||
      this.#queuedRequest?.kind === 'project' ||
      this.#queuedRequest?.kind === 'bind-parameters' ||
      this.#queuedRequest?.kind === 'export-blueprint'
    ) {
      return false;
    }
    this.#queuedRequest = request;
    return true;
  }

  enqueueBinding(request: CompilerWorkerBindRequest): boolean {
    const capture = this.#bindingCapture;
    const canQueue =
      this.#phase === 'ready' ||
      (this.#phase === 'busy' &&
        (this.#activeRequest?.kind === 'bind-parameters' ||
          this.#activeRequest?.kind === 'export-blueprint'));
    if (
      !canQueue ||
      this.#currentWorkerId === undefined ||
      capture === undefined ||
      capture.workerId !== this.#currentWorkerId ||
      capture.sourceRevision !== request.sourceRevision ||
      capture.token !== request.token ||
      this.#queuedRequest?.kind === 'parse' ||
      this.#queuedRequest?.kind === 'project' ||
      this.#queuedRequest?.kind === 'import-blueprint'
    ) {
      return false;
    }
    this.#queuedRequest = request;
    return true;
  }

  enqueueBlueprintExport(request: CompilerWorkerBlueprintExportRequest): boolean {
    const canQueue =
      this.#phase === 'ready' ||
      (this.#phase === 'busy' &&
        (this.#activeRequest?.kind === 'bind-parameters' ||
          this.#activeRequest?.kind === 'export-blueprint'));
    if (
      !canQueue ||
      this.#currentWorkerId === undefined ||
      (this.#queuedRequest !== undefined && this.#queuedRequest.kind !== 'export-blueprint')
    ) {
      return false;
    }
    this.#queuedRequest = request;
    return true;
  }

  markReady(workerId: number): boolean {
    if (!this.isCurrent(workerId) || this.#phase !== 'booting') return false;
    this.#phase = 'ready';
    return true;
  }

  takeForDispatch(): CompilerWorkerDispatch | undefined {
    if (this.#phase !== 'ready' || this.#activeRequest !== undefined) return undefined;
    const request = this.#queuedRequest;
    if (request === undefined) return undefined;
    this.#queuedRequest = undefined;
    this.#activeRequest = request;
    this.#phase = 'busy';
    return {
      request,
      isCold: (request.kind === 'parse' || request.kind === 'project') && !this.#completedParse,
    };
  }

  complete(
    workerId: number,
    response:
      | CompilerWorkerParsedResponse
      | CompilerWorkerBoundResponse
      | CompilerWorkerBlueprintExportResponse
      | CompilerWorkerImportedResponse,
  ): CompilerWorkerCompletionOutcome {
    const active = this.#activeRequest;
    if (
      !this.isCurrent(workerId) ||
      this.#phase !== 'busy' ||
      active === undefined ||
      active.revision !== response.revision ||
      ((active.kind === 'parse' || active.kind === 'project') && response.kind !== 'parsed') ||
      (active.kind === 'import-blueprint' && response.kind !== 'blueprint-imported') ||
      (active.kind === 'export-blueprint' &&
        (response.kind !== 'blueprint-exported' ||
          response.sourceRevision !== active.sourceRevision)) ||
      (active.kind === 'bind-parameters' &&
        (response.kind !== 'bound' || response.sourceRevision !== active.sourceRevision))
    ) {
      return 'ignored';
    }
    this.#activeRequest = undefined;
    if (response.kind === 'parsed') this.#completedParse = true;
    this.#phase = 'ready';

    if (response.kind === 'bound' && hasDiagnosticCode(response, 'WP1007')) {
      this.#bindingCapture = undefined;
      if (
        this.#queuedRequest?.kind === 'bind-parameters' &&
        active.kind === 'bind-parameters' &&
        this.#queuedRequest.sourceRevision === response.sourceRevision &&
        this.#queuedRequest.token === active.token
      ) {
        this.#queuedRequest = undefined;
      }
    }

    if (
      this.#queuedRequest !== undefined &&
      !(response.kind === 'bound' && this.#queuedRequest.kind === 'export-blueprint')
    ) {
      return 'stale';
    }

    if (response.kind === 'parsed') {
      const binding = response.parameterBinding;
      if (binding?.ok === true && binding.token !== undefined) {
        this.#bindingCapture = Object.freeze({
          workerId,
          sourceRevision: response.revision,
          token: binding.token,
        });
      }
    }

    return 'accepted';
  }

  fail(workerId: number): boolean {
    if (!this.isCurrent(workerId)) return false;
    this.#currentWorkerId = undefined;
    this.#phase = 'absent';
    this.#activeRequest = undefined;
    this.#bindingCapture = undefined;
    if (
      this.#queuedRequest?.kind === 'bind-parameters' ||
      this.#queuedRequest?.kind === 'import-blueprint' ||
      this.#queuedRequest?.kind === 'export-blueprint'
    ) {
      this.#queuedRequest = undefined;
    }
    this.#completedParse = false;
    return true;
  }

  cancel(workerId: number): boolean {
    if (!this.fail(workerId)) return false;
    this.#queuedRequest = undefined;
    return true;
  }
}

function hasDiagnosticCode(response: CompilerWorkerBoundResponse, code: string): boolean {
  return (
    !response.result.ok &&
    response.result.diagnostics.some((diagnostic) => diagnostic.code === code)
  );
}
