import { signal, type SignalId, type SignalType } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

export interface StateEditInput {
  tick: number;
  networkId: string;
  signalType: string;
  signalName: string;
  signalQuality: string;
}

export type SimulationStateEditRequest =
  | {
      readonly kind: 'set-signal';
      readonly requestId: number;
      readonly tick: number;
      readonly networkId: NetworkId;
      readonly signal: SignalId;
      readonly value: number;
    }
  | {
      readonly kind: 'clear-network';
      readonly requestId: number;
      readonly tick: number;
      readonly networkId: NetworkId;
    };

export interface SimulationStateEditDependencies {
  readonly pause: (afterPaused: () => void) => void;
  readonly setSignal: (
    tick: number,
    networkId: NetworkId,
    signal: SignalId,
    value: number,
  ) => number | undefined;
  readonly clearNetwork: (tick: number, networkId: NetworkId) => number | undefined;
  readonly onRequest: (request: SimulationStateEditRequest) => void;
  readonly onError: (error: unknown) => void;
}

export function runSimulationStateCallback(
  callback: () => void,
  onError: (error: unknown) => void,
): void {
  try {
    callback();
  } catch (error) {
    onError(error);
  }
}

function captureTickAndNetwork(input: { readonly tick: number; readonly networkId: string }): {
  readonly tick: number;
  readonly networkId: NetworkId;
} {
  if (!Number.isSafeInteger(input.tick) || input.tick < 0) {
    throw new RangeError('Tick must be a non-negative safe integer.');
  }
  if (input.networkId.trim().length === 0) {
    throw new TypeError('Select a Network before editing.');
  }
  return { tick: input.tick, networkId: input.networkId as NetworkId };
}

export class SimulationStateEditController {
  readonly #dependencies: SimulationStateEditDependencies;
  #generation = 0;

  constructor(dependencies: SimulationStateEditDependencies) {
    this.#dependencies = dependencies;
  }

  invalidate(): void {
    this.#generation += 1;
  }

  setSignal(input: StateEditInput, value: number): void {
    let captured: {
      readonly tick: number;
      readonly networkId: NetworkId;
      readonly signal: SignalId;
      readonly value: number;
    };
    try {
      if (!Number.isSafeInteger(value)) {
        throw new RangeError('Signal value must be a safe integer.');
      }
      const target = captureTickAndNetwork(input);
      const name = input.signalName.trim();
      if (name.length === 0) throw new TypeError('Signal name cannot be empty.');
      const quality = input.signalQuality.trim();
      captured = {
        ...target,
        signal: signal(
          input.signalType as SignalType,
          name,
          quality.length === 0 ? undefined : quality,
        ),
        value,
      };
    } catch (error) {
      this.#dependencies.onError(error);
      return;
    }

    const generation = this.#generation;
    this.#afterPause(generation, () => {
      const requestId = this.#dependencies.setSignal(
        captured.tick,
        captured.networkId,
        captured.signal,
        captured.value,
      );
      if (requestId !== undefined) {
        this.#dependencies.onRequest({ kind: 'set-signal', requestId, ...captured });
      }
    });
  }

  clearNetwork(input: Pick<StateEditInput, 'tick' | 'networkId'>): void {
    let target: { readonly tick: number; readonly networkId: NetworkId };
    try {
      target = captureTickAndNetwork(input);
    } catch (error) {
      this.#dependencies.onError(error);
      return;
    }

    const generation = this.#generation;
    this.#afterPause(generation, () => {
      const requestId = this.#dependencies.clearNetwork(target.tick, target.networkId);
      if (requestId !== undefined) {
        this.#dependencies.onRequest({ kind: 'clear-network', requestId, ...target });
      }
    });
  }

  #afterPause(generation: number, operation: () => void): void {
    const afterPaused = (): void => {
      if (generation !== this.#generation) return;
      runSimulationStateCallback(operation, this.#dependencies.onError);
    };
    runSimulationStateCallback(
      () => this.#dependencies.pause(afterPaused),
      this.#dependencies.onError,
    );
  }
}
