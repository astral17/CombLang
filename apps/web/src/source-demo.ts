import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import {
  analyzeCircuitGraph,
  type CircuitGraphMetrics,
} from '@comblang/compiler/circuit-graph-metrics';
import { sameSignal, SparseBus, type SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import type { SimulationSnapshot } from '@comblang/simulator';

import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
  type SourceCircuitSimulationSource,
} from './source-circuit-artifact.js';
import {
  sourceFacingNetworkAliases,
  sourceFacingNetworkNames,
} from './source-facing-network-names.js';
import { timelineIndexOfTick } from './simulation-timeline-index.js';
import {
  RetainedTimeline,
  type SimulationHistoryRetentionBudget,
} from './simulation-history-buffer.js';

export interface NetworkTimelineSample {
  readonly id: NetworkId;
  readonly name: string;
  readonly displayName?: string;
  readonly color: 'red' | 'green';
  readonly signals: readonly { readonly signal: SignalId; readonly value: number }[];
}

export interface CircuitTimelineSample {
  readonly tick: number;
  readonly networks: readonly NetworkTimelineSample[];
}

export interface SourceCircuitSummary {
  readonly combinators: number;
  readonly attachments: number;
  readonly stages: number;
  readonly graphMetrics: CircuitGraphMetrics;
  readonly colors: readonly { readonly name: string; readonly color: 'red' | 'green' }[];
}

export function captureTimeline(
  snapshot: SimulationSnapshot,
  networks: readonly {
    readonly id: NetworkId;
    readonly name?: string;
    readonly color: 'red' | 'green';
  }[],
  tick = snapshot.tick,
  displayNames?: ReadonlyMap<NetworkId, string>,
): CircuitTimelineSample {
  return {
    tick,
    networks: networks.map((network) => ({
      id: network.id,
      name: network.name ?? network.id,
      ...(displayNames?.get(network.id) === undefined
        ? {}
        : { displayName: displayNames.get(network.id)! }),
      color: network.color,
      signals: snapshot
        .read(network.id)
        .entries()
        .map(([signal, value]) => ({ signal, value })),
    })),
  };
}

type DirectExecution = SourceCircuitArtifact['execution'];
type ConcreteSimulation = ReturnType<DirectExecution['circuit']['createSimulation']>;

export interface SourceSimulationControllerOptions {
  readonly historyRetentionBudget?: Partial<SimulationHistoryRetentionBudget>;
}

function sourceFacingColors(
  plan: DirectElaborationPlan,
  executed: DirectExecution,
): SourceCircuitSummary['colors'] {
  const aliases = sourceFacingNetworkAliases(plan, executed);
  return executed.circuit.ir.networks.map((network) => ({
    name: aliases.get(network.id) ?? network.name ?? network.id,
    color: network.color,
  }));
}

/** Pure structural summary, independent of any chosen simulation scenario. */
export function sourceCircuitSummary(artifact: SourceCircuitArtifact): SourceCircuitSummary {
  const { plan, execution } = artifact;
  const graphMetrics = analyzeCircuitGraph(execution.circuit.ir);
  return {
    combinators: execution.circuit.graph.producers.length,
    attachments: execution.circuit.graph.attachments.length,
    stages: graphMetrics.depth ?? 0,
    graphMetrics,
    colors: sourceFacingColors(plan, execution),
  };
}

/** Mutable browser-only controller over immutable captured circuit snapshots. */
export class SourceSimulationController {
  readonly #execution: DirectExecution;
  readonly #displayNames: ReadonlyMap<NetworkId, string>;
  readonly #history: RetainedTimeline<CircuitTimelineSample>;
  #simulation!: ConcreteSimulation;
  #tickOffset = 0;

  constructor(
    source: DirectElaborationPlan | SourceCircuitArtifact | SourceCircuitSimulationSource,
    options: SourceSimulationControllerOptions = {},
  ) {
    const executionSource = isSourceCircuitSimulationSource(source)
      ? source
      : createSourceCircuitArtifact(source);
    const plan = executionSource.plan;
    this.#execution = executionSource.execution;
    this.#displayNames = sourceFacingNetworkNames(plan, this.#execution);
    this.#history = new RetainedTimeline(options.historyRetentionBudget);
    this.reset();
  }

  get timeline(): readonly CircuitTimelineSample[] {
    return this.#history.toArray();
  }

  /** Zero-copy ordered view for Worker-local history queries. */
  get timelineView(): readonly CircuitTimelineSample[] {
    return this.#history.samples;
  }

  get currentTick(): number {
    return this.#history.currentTick;
  }

  get oldestTick(): number {
    return this.#history.oldestTick;
  }

  get retainedTickCount(): number {
    return this.#history.retainedTicks;
  }

  get retainedRecordCount(): number {
    return this.#history.retainedRecordCount;
  }

  reset(): void {
    this.#simulation = this.#execution.circuit.createSimulation();
    this.#tickOffset = 0;
    this.#history.reset(
      captureTimeline(
        this.#simulation.snapshot,
        this.#execution.circuit.ir.networks,
        0,
        this.#displayNames,
      ),
    );
  }

  stepFrom(tick: number, count = 1): void {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError('Simulation step count must be a positive safe integer.');
    }
    if (tick !== this.currentTick) this.#rebase(tick);
    for (let index = 0; index < count; index += 1) {
      const snapshot = this.#simulation.step();
      this.#history.append(
        captureTimeline(
          snapshot,
          this.#execution.circuit.ir.networks,
          this.#tickOffset + snapshot.tick,
          this.#displayNames,
        ),
      );
    }
  }

  setSignalAt(tick: number, networkId: NetworkId, signalId: SignalId, value: number): void {
    this.#rebase(
      tick,
      (buses, networkName) => {
        const bus = buses.get(networkName) ?? new SparseBus();
        bus.set(signalId, value);
        buses.set(networkName, bus);
      },
      networkId,
    );
  }

  clearNetworkAt(tick: number, networkId: NetworkId): void {
    this.#rebase(tick, (buses, networkName) => buses.set(networkName, new SparseBus()), networkId);
  }

  signalValueAt(tick: number, networkName: string, signalId: SignalId): number {
    const sample = this.#sample(tick);
    const network = sample.networks.find(({ name }) => name === networkName);
    return network?.signals.find(({ signal }) => sameSignal(signal, signalId))?.value ?? 0;
  }

  #sample(tick: number): CircuitTimelineSample {
    const index = timelineIndexOfTick(this.timelineView, tick);
    const sample = this.#history.at(index);
    if (sample === undefined) throw new RangeError(`Tick ${tick} is not present in the timeline.`);
    return sample;
  }

  #rebase(
    tick: number,
    edit?: (buses: Map<string, SparseBus>, networkName: string) => void,
    editedNetworkId?: NetworkId,
  ): void {
    const sampleIndex = timelineIndexOfTick(this.timelineView, tick);
    const sample = this.#history.at(sampleIndex);
    if (sample === undefined) throw new RangeError(`Tick ${tick} is not present in the timeline.`);
    const buses = new Map(
      sample.networks.map(
        (network) =>
          [
            network.name,
            new SparseBus(network.signals.map(({ signal, value }) => [signal, value] as const)),
          ] as const,
      ),
    );
    if (edit !== undefined) {
      const network = sample.networks.find(({ id }) => id === editedNetworkId);
      if (network === undefined)
        throw new RangeError(`Unknown timeline Network: ${editedNetworkId}`);
      edit(buses, network.name);
    }

    const initial = this.#execution.circuit.ir.networks.flatMap((network) => {
      if (network.name === undefined) return [];
      const values = buses.get(network.name);
      return values === undefined
        ? []
        : [{ network: this.#execution.network(network.name), values }];
    });
    this.#simulation = this.#execution.circuit.createSimulation(initial);
    this.#tickOffset = tick;
    this.#history.truncateAfter(sampleIndex);
    this.#history.replaceAt(
      sampleIndex,
      captureTimeline(
        this.#simulation.snapshot,
        this.#execution.circuit.ir.networks,
        tick,
        this.#displayNames,
      ),
    );
  }
}

function isSourceCircuitSimulationSource(
  source: DirectElaborationPlan | SourceCircuitArtifact | SourceCircuitSimulationSource,
): source is SourceCircuitArtifact | SourceCircuitSimulationSource {
  return 'execution' in source;
}
