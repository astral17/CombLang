import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import type { SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
  SimulationWorkerViewQuery,
} from './simulation-worker-protocol.js';
import { SimulationWorkerReplyGate } from './simulation-worker-reply-gate.js';

export type SimulationWorkerFactory = () => Worker;

export interface SimulationWorkerClientCallbacks {
  readonly onResponse: (response: SimulationWorkerResponse) => void;
  readonly onFailure: (generation: number, message: string) => void;
}

/** Owns the module Worker transport and freshness gates for sessions and views. */
export class SimulationWorkerClient {
  readonly #gate = new SimulationWorkerReplyGate();
  readonly #callbacks: SimulationWorkerClientCallbacks;
  readonly #factory: SimulationWorkerFactory;
  #worker: Worker | undefined;

  constructor(callbacks: SimulationWorkerClientCallbacks, factory?: SimulationWorkerFactory) {
    this.#callbacks = callbacks;
    this.#factory =
      factory ??
      (() => new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' }));
  }

  get generation(): number {
    return this.#gate.generation;
  }

  get available(): boolean {
    return this.#worker !== undefined;
  }

  start(plan: DirectElaborationPlan, resolvedCircuit: ResolvedCircuit): number {
    this.#terminateCurrent();
    const generation = this.#gate.beginSession();
    let worker: Worker;
    try {
      worker = this.#factory();
    } catch (error) {
      this.#callbacks.onFailure(generation, error instanceof Error ? error.message : String(error));
      return generation;
    }
    this.#worker = worker;
    worker.addEventListener('message', (event: MessageEvent<SimulationWorkerResponse>) => {
      if (this.#worker !== worker || !this.#gate.accepts(event.data)) return;
      this.#callbacks.onResponse(event.data);
    });
    worker.addEventListener('error', (event: ErrorEvent) => {
      if (this.#worker !== worker) return;
      worker.terminate();
      this.#worker = undefined;
      this.#callbacks.onFailure(generation, event.message || 'The simulation Worker crashed.');
    });
    worker.addEventListener('messageerror', () => {
      if (this.#worker !== worker) return;
      worker.terminate();
      this.#worker = undefined;
      this.#callbacks.onFailure(
        generation,
        'The simulation Worker returned an unreadable message.',
      );
    });
    const requestId = this.#gate.nextRequestId();
    this.#gate.trackCommandRequest('init', requestId);
    this.#send({
      kind: 'init',
      generation,
      requestId,
      plan,
      resolvedCircuit,
    });
    return generation;
  }

  invalidate(): void {
    this.#gate.beginSession();
    this.#terminateCurrent();
  }

  hardStop(): void {
    this.invalidate();
  }

  reset(): boolean {
    if (this.#worker === undefined) return false;
    const generation = this.#gate.beginSession();
    const requestId = this.#gate.nextRequestId();
    this.#gate.trackCommandRequest('reset', requestId);
    this.#send({ kind: 'reset', generation, requestId });
    return true;
  }

  run(tick: number, count: number | 'continuous'): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackCommandRequest('run', requestId);
    this.#send({
      kind: 'run',
      generation: this.#gate.generation,
      requestId,
      ...(count === 'continuous'
        ? { mode: 'continuous' as const, tick }
        : { mode: 'finite' as const, tick, count }),
    });
    return requestId;
  }

  pause(runId: number): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackCommandRequest('pause', requestId);
    this.#send({ kind: 'pause', generation: this.#gate.generation, requestId, runId });
    return requestId;
  }

  selectTick(tick: number): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackCommandRequest('select-tick', requestId);
    this.#send({ kind: 'select-tick', generation: this.#gate.generation, requestId, tick });
    return requestId;
  }

  setSignal(
    tick: number,
    networkId: NetworkId,
    signal: SignalId,
    value: number,
  ): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackCommandRequest('edit', requestId);
    this.#send({
      kind: 'set-signal',
      generation: this.#gate.generation,
      requestId,
      tick,
      networkId,
      signal,
      value,
    });
    return requestId;
  }

  clearNetwork(tick: number, networkId: NetworkId): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackCommandRequest('edit', requestId);
    this.#send({
      kind: 'clear-network',
      generation: this.#gate.generation,
      requestId,
      tick,
      networkId,
    });
    return requestId;
  }

  query(query: SimulationWorkerViewQuery): number | undefined {
    const requestId = this.#nextId();
    if (requestId === undefined) return undefined;
    this.#gate.trackViewRequest(query.kind, requestId);
    this.#send({ kind: 'query', generation: this.#gate.generation, requestId, query });
    return requestId;
  }

  invalidateViewRequest(kind: string): void {
    this.#gate.invalidateViewRequest(kind);
  }

  #nextId(): number | undefined {
    return this.#worker === undefined ? undefined : this.#gate.nextRequestId();
  }

  #send(request: SimulationWorkerRequest): void {
    const worker = this.#worker;
    if (worker === undefined) return;
    try {
      worker.postMessage(request);
    } catch (error) {
      worker.terminate();
      this.#worker = undefined;
      this.#callbacks.onFailure(
        request.generation,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  #terminateCurrent(): void {
    this.#worker?.terminate();
    this.#worker = undefined;
  }
}
