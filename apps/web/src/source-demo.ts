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
} from './source-circuit-artifact.js';

export interface NetworkTimelineSample {
  readonly id: NetworkId;
  readonly name: string;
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

function isLegacyUnboundOutput(name: string | undefined): boolean {
  return name?.startsWith('$output:') === true;
}

export function captureTimeline(
  snapshot: SimulationSnapshot,
  networks: readonly {
    readonly id: NetworkId;
    readonly name?: string;
    readonly color: 'red' | 'green';
  }[],
  tick = snapshot.tick,
): CircuitTimelineSample {
  return {
    tick,
    networks: networks
      .filter((network) => !isLegacyUnboundOutput(network.name))
      .map((network) => ({
        id: network.id,
        name: network.name ?? network.id,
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

function sourceFacingColors(
  plan: DirectElaborationPlan,
  executed: DirectExecution,
): SourceCircuitSummary['colors'] {
  const aliasesById = new Map<NetworkId, string>();
  for (const alias of plan.networkAliases ?? []) {
    if (alias.instancePath.length !== 0 || alias.moved) continue;
    try {
      const network = executed.network(alias.name);
      if (!aliasesById.has(network.id)) aliasesById.set(network.id, alias.name);
    } catch {
      // Debug-only or expired aliases are deliberately absent from the source-facing preview.
    }
  }
  return executed.circuit.ir.networks
    .filter((network) => !isLegacyUnboundOutput(network.name))
    .map((network) => ({
      name: aliasesById.get(network.id) ?? network.name ?? network.id,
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
  #simulation!: ConcreteSimulation;
  #tickOffset = 0;
  #timeline: CircuitTimelineSample[] = [];

  constructor(source: DirectElaborationPlan | SourceCircuitArtifact) {
    this.#execution = isSourceCircuitArtifact(source)
      ? source.execution
      : createSourceCircuitArtifact(source).execution;
    this.reset();
  }

  get timeline(): readonly CircuitTimelineSample[] {
    return this.#timeline;
  }

  get currentTick(): number {
    return this.#timeline.at(-1)?.tick ?? 0;
  }

  reset(): void {
    this.#simulation = this.#execution.circuit.createSimulation();
    this.#tickOffset = 0;
    this.#timeline = [
      captureTimeline(this.#simulation.snapshot, this.#execution.circuit.ir.networks, 0),
    ];
  }

  stepFrom(tick: number, count = 1): void {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError('Simulation step count must be a positive safe integer.');
    }
    if (tick !== this.currentTick) this.#rebase(tick);
    for (let index = 0; index < count; index += 1) {
      const snapshot = this.#simulation.step();
      this.#timeline.push(
        captureTimeline(
          snapshot,
          this.#execution.circuit.ir.networks,
          this.#tickOffset + snapshot.tick,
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
    const sample = this.#timeline.find((candidate) => candidate.tick === tick);
    if (sample === undefined) throw new RangeError(`Tick ${tick} is not present in the timeline.`);
    return sample;
  }

  #rebase(
    tick: number,
    edit?: (buses: Map<string, SparseBus>, networkName: string) => void,
    editedNetworkId?: NetworkId,
  ): void {
    const sample = this.#sample(tick);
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
      if (network.name === undefined || isLegacyUnboundOutput(network.name)) return [];
      const values = buses.get(network.name);
      return values === undefined
        ? []
        : [{ network: this.#execution.network(network.name), values }];
    });
    this.#simulation = this.#execution.circuit.createSimulation(initial);
    this.#tickOffset = tick;
    const retained = this.#timeline.filter((candidate) => candidate.tick < tick);
    this.#timeline = [
      ...retained,
      captureTimeline(this.#simulation.snapshot, this.#execution.circuit.ir.networks, tick),
    ];
  }
}

function isSourceCircuitArtifact(
  source: DirectElaborationPlan | SourceCircuitArtifact,
): source is SourceCircuitArtifact {
  return 'execution' in source;
}
