import type { SimulationWorkerResponse } from './simulation-worker-protocol.js';

/** Monotonic session and per-view identities used to reject stale Worker replies. */
export class SimulationWorkerReplyGate {
  #generation = 0;
  #requestId = 0;
  readonly #latestViewRequest = new Map<string, number>();
  readonly #latestCommandRequest = new Map<string, number>();

  get generation(): number {
    return this.#generation;
  }

  beginSession(): number {
    this.#generation += 1;
    this.#latestViewRequest.clear();
    this.#latestCommandRequest.clear();
    return this.#generation;
  }

  nextRequestId(): number {
    this.#requestId += 1;
    return this.#requestId;
  }

  trackViewRequest(kind: string, requestId: number): void {
    this.#latestViewRequest.set(kind, requestId);
  }

  invalidateViewRequest(kind: string): void {
    this.#latestViewRequest.delete(kind);
  }

  trackCommandRequest(kind: string, requestId: number): void {
    this.#latestCommandRequest.set(kind, requestId);
  }

  accepts(response: SimulationWorkerResponse): boolean {
    if (response.generation !== this.#generation) return false;
    switch (response.kind) {
      case 'view':
        return this.#latestViewRequest.get(response.view.kind) === response.requestId;
      case 'selected':
        return this.#latestCommandRequest.get('select-tick') === response.requestId;
      case 'edited':
        return this.#latestCommandRequest.get('edit') === response.requestId;
      case 'run-started':
      case 'run-progress':
      case 'run-complete':
      case 'paused':
        return this.#latestCommandRequest.get('run') === response.runId;
      case 'error':
        if (response.operation === 'query')
          return [...this.#latestViewRequest.values()].includes(response.requestId);
        if (response.operation === 'set-signal' || response.operation === 'clear-network')
          return this.#latestCommandRequest.get('edit') === response.requestId;
        if (response.operation === 'run')
          return this.#latestCommandRequest.get('run') === response.requestId;
        return this.#latestCommandRequest.get(response.operation) === response.requestId;
      case 'ready':
        return this.#latestCommandRequest.get('init') === response.requestId;
      case 'reset':
        return this.#latestCommandRequest.get('reset') === response.requestId;
    }
  }
}
