import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import type { SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import type {
  SimulationDetailView,
  SimulationNetworkPage,
  SimulationOverviewView,
  SimulationValuesView,
  SimulationValuesMatrix,
} from './simulation-worker-views.js';

interface SimulationWorkerRequestBase {
  readonly generation: number;
  readonly requestId: number;
}

export interface SimulationWorkerInitRequest extends SimulationWorkerRequestBase {
  readonly kind: 'init';
  readonly plan: DirectElaborationPlan;
  readonly resolvedCircuit: ResolvedCircuit;
}

export interface SimulationWorkerResetRequest extends SimulationWorkerRequestBase {
  readonly kind: 'reset';
}

export type SimulationWorkerRunRequest =
  | (SimulationWorkerRequestBase & {
      readonly kind: 'run';
      readonly mode: 'finite';
      readonly tick: number;
      readonly count: number;
    })
  | (SimulationWorkerRequestBase & {
      readonly kind: 'run';
      readonly mode: 'continuous';
      readonly tick: number;
    });

export interface SimulationWorkerPauseRequest extends SimulationWorkerRequestBase {
  readonly kind: 'pause';
  readonly runId: number;
}

export interface SimulationWorkerSelectTickRequest extends SimulationWorkerRequestBase {
  readonly kind: 'select-tick';
  readonly tick: number;
}

export interface SimulationWorkerSetSignalRequest extends SimulationWorkerRequestBase {
  readonly kind: 'set-signal';
  readonly tick: number;
  readonly networkId: NetworkId;
  readonly signal: SignalId;
  readonly value: number;
}

export interface SimulationWorkerClearNetworkRequest extends SimulationWorkerRequestBase {
  readonly kind: 'clear-network';
  readonly tick: number;
  readonly networkId: NetworkId;
}

export type SimulationWorkerViewQuery =
  | {
      readonly kind: 'networks';
      readonly offset: number;
      readonly limit: number;
      readonly filter?: string;
    }
  | {
      readonly kind: 'overview';
      readonly selectedTick: number;
      readonly tickLimit: number;
      readonly networkOffset: number;
      readonly networkLimit: number;
    }
  | {
      readonly kind: 'detail';
      readonly networkId: NetworkId;
      readonly selectedTick: number;
      readonly tickLimit: number;
      readonly signalOffset: number;
      readonly signalLimit: number;
    }
  | {
      readonly kind: 'values';
      readonly tick: number;
      readonly networkId?: NetworkId;
      readonly networkOffset: number;
      readonly signalOffset: number;
    }
  | {
      readonly kind: 'schematic-values';
      readonly tick: number;
      readonly networkId?: NetworkId;
      readonly filter: string;
      readonly offset: number;
      readonly limit: number;
    };

export interface SimulationWorkerQueryRequest extends SimulationWorkerRequestBase {
  readonly kind: 'query';
  readonly query: SimulationWorkerViewQuery;
}

export type SimulationWorkerRequest =
  | SimulationWorkerInitRequest
  | SimulationWorkerResetRequest
  | SimulationWorkerRunRequest
  | SimulationWorkerPauseRequest
  | SimulationWorkerSelectTickRequest
  | SimulationWorkerSetSignalRequest
  | SimulationWorkerClearNetworkRequest
  | SimulationWorkerQueryRequest;

export type SimulationWorkerView =
  | { readonly kind: 'networks'; readonly page: SimulationNetworkPage }
  | { readonly kind: 'overview'; readonly view: SimulationOverviewView }
  | { readonly kind: 'detail'; readonly view: SimulationDetailView }
  | { readonly kind: 'values'; readonly view: SimulationValuesMatrix }
  | { readonly kind: 'schematic-values'; readonly view: SimulationValuesView };

interface SimulationWorkerResponseBase {
  readonly generation: number;
  readonly requestId: number;
}

export type SimulationWorkerResponse =
  | (SimulationWorkerResponseBase & {
      readonly kind: 'ready' | 'reset';
      readonly currentTick: number;
      readonly oldestTick: number;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'run-started';
      readonly runId: number;
      readonly currentTick: number;
      readonly oldestTick: number;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'run-progress';
      readonly runId: number;
      readonly currentTick: number;
      readonly oldestTick: number;
      readonly completed: number;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'run-complete' | 'paused';
      readonly runId: number;
      readonly currentTick: number;
      readonly oldestTick: number;
      readonly completed: number;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'selected';
      readonly accepted: boolean;
      readonly tick: number;
      readonly currentTick: number;
      readonly oldestTick: number;
      readonly reason?: string;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'edited';
      readonly currentTick: number;
      readonly oldestTick: number;
      readonly tick: number;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'view';
      readonly view: SimulationWorkerView;
    })
  | (SimulationWorkerResponseBase & {
      readonly kind: 'error';
      readonly operation: SimulationWorkerRequest['kind'];
      readonly message: string;
      readonly runId?: number;
      readonly currentTick?: number;
      readonly oldestTick?: number;
      readonly tick?: number;
    });
