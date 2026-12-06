import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import { createSourceCircuitSimulationSource } from './source-circuit-artifact.js';
import { SourceSimulationController } from './source-demo.js';
import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
  SimulationWorkerRunRequest,
  SimulationWorkerView,
} from './simulation-worker-protocol.js';
import {
  simulationDetailView,
  simulationNetworkPage,
  simulationOverviewView,
  simulationValuesView,
  simulationValuesMatrix,
} from './simulation-worker-views.js';
import { timelineIndexOfTick } from './simulation-timeline-index.js';
import type { SimulationHistoryRetentionBudget } from './simulation-history-buffer.js';
import { availableTickRangeLabel, evictedTickMessage } from './simulation-tick-range.js';

type SimulationControllerFactory = (
  plan: DirectElaborationPlan,
  resolvedCircuit: ResolvedCircuit,
) => SourceSimulationController;

interface ActiveSimulationRun {
  readonly generation: number;
  readonly requestId: number;
  readonly request: SimulationWorkerRunRequest;
  pauseRequested: boolean;
  completed: number;
  lastProgressAt: number;
}

export interface SimulationWorkerHostOptions {
  readonly createController?: SimulationControllerFactory;
  readonly historyRetentionBudget?: Partial<SimulationHistoryRetentionBudget>;
  readonly yieldToMessages?: () => Promise<void>;
  readonly now?: () => number;
}

const SIMULATION_RUN_CHUNK_SIZE = 8;
const SIMULATION_PROGRESS_INTERVAL_MS = 50;

/** Owns the live simulator and returns only protocol-safe, bounded views. */
export class SimulationWorkerHost {
  #generation = -1;
  #controller: SourceSimulationController | undefined;
  #activeRun: ActiveSimulationRun | undefined;
  readonly #post: (response: SimulationWorkerResponse) => void;
  readonly #createController: SimulationControllerFactory;
  readonly #yieldToMessages: () => Promise<void>;
  readonly #now: () => number;

  constructor(
    post: (response: SimulationWorkerResponse) => void,
    options: SimulationWorkerHostOptions = {},
  ) {
    this.#post = post;
    this.#createController =
      options.createController ??
      ((plan, resolvedCircuit) =>
        new SourceSimulationController(
          createSourceCircuitSimulationSource(plan, resolvedCircuit),
          options.historyRetentionBudget === undefined
            ? {}
            : { historyRetentionBudget: options.historyRetentionBudget },
        ));
    this.#yieldToMessages =
      options.yieldToMessages ?? (() => new Promise((resolve) => setTimeout(resolve, 0)));
    this.#now = options.now ?? Date.now;
  }

  receive(request: SimulationWorkerRequest): void {
    if (request.kind === 'init') {
      this.#initialize(request);
      return;
    }
    if (request.kind === 'reset') {
      try {
        this.#reset(request);
      } catch (error) {
        this.#postError(request, error);
      }
      return;
    }
    if (request.generation !== this.#generation) return;

    try {
      switch (request.kind) {
        case 'run':
          this.#startRun(request);
          return;
        case 'pause':
          this.#pause(request);
          return;
        case 'select-tick':
          this.#selectTick(request);
          return;
        case 'set-signal':
          this.#requireController().setSignalAt(
            request.tick,
            request.networkId,
            request.signal,
            request.value,
          );
          this.#post({
            kind: 'edited',
            generation: request.generation,
            requestId: request.requestId,
            currentTick: this.#requireController().currentTick,
            oldestTick: this.#requireController().oldestTick,
            tick: request.tick,
          });
          return;
        case 'clear-network':
          this.#requireController().clearNetworkAt(request.tick, request.networkId);
          this.#post({
            kind: 'edited',
            generation: request.generation,
            requestId: request.requestId,
            currentTick: this.#requireController().currentTick,
            oldestTick: this.#requireController().oldestTick,
            tick: request.tick,
          });
          return;
        case 'query':
          this.#query(request);
          return;
      }
    } catch (error) {
      this.#postError(request, error);
    }
  }

  #initialize(request: Extract<SimulationWorkerRequest, { kind: 'init' }>): void {
    if (request.generation < this.#generation) return;
    this.#generation = request.generation;
    this.#activeRun = undefined;
    this.#controller = undefined;
    try {
      this.#controller = this.#createController(request.plan, request.resolvedCircuit);
      this.#post({
        kind: 'ready',
        generation: request.generation,
        requestId: request.requestId,
        currentTick: this.#controller.currentTick,
        oldestTick: this.#controller.oldestTick,
      });
    } catch (error) {
      this.#postError(request, error);
    }
  }

  #reset(request: Extract<SimulationWorkerRequest, { kind: 'reset' }>): void {
    if (request.generation <= this.#generation) return;
    const controller = this.#requireController();
    this.#generation = request.generation;
    this.#activeRun = undefined;
    controller.reset();
    this.#post({
      kind: 'reset',
      generation: request.generation,
      requestId: request.requestId,
      currentTick: controller.currentTick,
      oldestTick: controller.oldestTick,
    });
  }

  #startRun(request: SimulationWorkerRunRequest): void {
    const controller = this.#requireController();
    if (this.#activeRun !== undefined) {
      this.#postError(request, new Error('A live simulation run is already active.'));
      return;
    }
    if (request.mode === 'finite' && (!Number.isSafeInteger(request.count) || request.count < 1)) {
      throw new RangeError('Simulation step count must be a positive safe integer.');
    }
    if (timelineIndexOfTick(controller.timelineView, request.tick) < 0) {
      this.#postError(
        request,
        new RangeError(
          `Tick T${request.tick} is not captured. Available ticks: ${availableTickRangeLabel(controller.oldestTick, controller.currentTick)}.`,
        ),
      );
      return;
    }
    const active: ActiveSimulationRun = {
      generation: request.generation,
      requestId: request.requestId,
      request,
      pauseRequested: false,
      completed: 0,
      lastProgressAt: Number.NEGATIVE_INFINITY,
    };
    this.#activeRun = active;
    this.#post({
      kind: 'run-started',
      generation: request.generation,
      requestId: request.requestId,
      runId: request.requestId,
      currentTick: controller.currentTick,
      oldestTick: controller.oldestTick,
    });
    void this.#run(active, controller);
  }

  async #run(active: ActiveSimulationRun, controller: SourceSimulationController): Promise<void> {
    let baseTick = active.request.tick;
    while (this.#activeRun === active && active.generation === this.#generation) {
      if (active.pauseRequested) {
        this.#finishRun(active, controller, 'paused');
        return;
      }
      const remaining =
        active.request.mode === 'finite'
          ? active.request.count - active.completed
          : SIMULATION_RUN_CHUNK_SIZE;
      if (remaining <= 0) {
        this.#finishRun(active, controller, 'run-complete');
        return;
      }
      const count = Math.min(SIMULATION_RUN_CHUNK_SIZE, remaining);
      try {
        controller.stepFrom(baseTick, count);
      } catch (error) {
        if (this.#activeRun === active) this.#activeRun = undefined;
        this.#post({
          kind: 'error',
          generation: active.generation,
          requestId: active.requestId,
          operation: 'run',
          message: error instanceof Error ? error.message : String(error),
          runId: active.requestId,
          currentTick: controller.currentTick,
          oldestTick: controller.oldestTick,
        });
        return;
      }
      active.completed += count;
      baseTick = controller.currentTick;
      const progressAt = this.#now();
      if (
        (active.request.mode === 'finite' && active.completed >= active.request.count) ||
        progressAt - active.lastProgressAt >= SIMULATION_PROGRESS_INTERVAL_MS
      ) {
        this.#post({
          kind: 'run-progress',
          generation: active.generation,
          requestId: active.requestId,
          runId: active.requestId,
          currentTick: controller.currentTick,
          oldestTick: controller.oldestTick,
          completed: active.completed,
        });
        active.lastProgressAt = progressAt;
      }
      if (active.request.mode === 'finite' && active.completed >= active.request.count) {
        this.#finishRun(active, controller, 'run-complete');
        return;
      }
      await this.#yieldToMessages();
    }
  }

  #finishRun(
    active: ActiveSimulationRun,
    controller: SourceSimulationController,
    kind: 'run-complete' | 'paused',
  ): void {
    if (this.#activeRun !== active) return;
    this.#activeRun = undefined;
    this.#post({
      kind,
      generation: active.generation,
      requestId: active.requestId,
      runId: active.requestId,
      currentTick: controller.currentTick,
      oldestTick: controller.oldestTick,
      completed: active.completed,
    });
  }

  #pause(request: Extract<SimulationWorkerRequest, { kind: 'pause' }>): void {
    const controller = this.#requireController();
    const active = this.#activeRun;
    if (active === undefined || active.requestId !== request.runId) {
      this.#post({
        kind: 'paused',
        generation: request.generation,
        requestId: request.requestId,
        runId: request.runId,
        currentTick: controller.currentTick,
        oldestTick: controller.oldestTick,
        completed: 0,
      });
      return;
    }
    active.pauseRequested = true;
  }

  #selectTick(request: Extract<SimulationWorkerRequest, { kind: 'select-tick' }>): void {
    const controller = this.#requireController();
    const accepted = timelineIndexOfTick(controller.timelineView, request.tick) >= 0;
    this.#post({
      kind: 'selected',
      generation: request.generation,
      requestId: request.requestId,
      accepted,
      tick: request.tick,
      currentTick: controller.currentTick,
      oldestTick: controller.oldestTick,
      ...(accepted
        ? {}
        : {
            reason:
              request.tick < controller.oldestTick
                ? evictedTickMessage(request.tick, controller.oldestTick, controller.currentTick)
                : `Tick T${request.tick} is not present. Available ticks: ${availableTickRangeLabel(controller.oldestTick, controller.currentTick)}.`,
          }),
    });
  }

  #query(request: Extract<SimulationWorkerRequest, { kind: 'query' }>): void {
    const controller = this.#requireController();
    const timeline = controller.timelineView;
    let view: SimulationWorkerView;
    switch (request.query.kind) {
      case 'networks':
        view = {
          kind: 'networks',
          page: simulationNetworkPage(
            timeline,
            request.query.offset,
            request.query.limit,
            request.query.filter,
          ),
        };
        break;
      case 'overview':
        view = {
          kind: 'overview',
          view: simulationOverviewView(
            timeline,
            request.query.selectedTick,
            request.query.tickLimit,
            request.query.networkOffset,
            request.query.networkLimit,
          ),
        };
        break;
      case 'detail':
        view = {
          kind: 'detail',
          view: simulationDetailView(
            timeline,
            request.query.networkId,
            request.query.selectedTick,
            request.query.tickLimit,
            request.query.signalOffset,
            request.query.signalLimit,
          ),
        };
        break;
      case 'values':
        view = {
          kind: 'values',
          view: simulationValuesMatrix(
            timeline,
            request.query.tick,
            request.query.networkId,
            request.query.networkOffset,
            request.query.signalOffset,
          ),
        };
        break;
      case 'schematic-values':
        view = {
          kind: request.query.kind,
          view: simulationValuesView(
            timeline,
            request.query.tick,
            request.query.networkId,
            request.query.filter,
            request.query.offset,
            request.query.limit,
          ),
        };
        break;
    }
    this.#post({
      kind: 'view',
      generation: request.generation,
      requestId: request.requestId,
      view,
    });
  }

  #requireController(): SourceSimulationController {
    const controller = this.#controller;
    if (controller === undefined)
      throw new Error(
        'The simulation Worker has no ready circuit. Reset or rebuild the workspace.',
      );
    return controller;
  }

  #postError(request: SimulationWorkerRequest, error: unknown): void {
    const controller = this.#controller;
    const oldTick =
      request.kind === 'run' || request.kind === 'set-signal' || request.kind === 'clear-network'
        ? request.tick
        : undefined;
    this.#post({
      kind: 'error',
      generation: request.generation,
      requestId: request.requestId,
      operation: request.kind,
      message:
        controller !== undefined && oldTick !== undefined && oldTick < controller.oldestTick
          ? evictedTickMessage(oldTick, controller.oldestTick, controller.currentTick)
          : error instanceof Error
            ? error.message
            : String(error),
      ...(controller === undefined
        ? {}
        : { currentTick: controller.currentTick, oldestTick: controller.oldestTick }),
      ...(oldTick === undefined ? {} : { tick: oldTick }),
    });
  }
}
