export type SimulationTransportRunCount = number | 'continuous';

export interface SimulationTransportSnapshot {
  readonly generation: number;
  readonly selectedTick: number;
  readonly latestTick: number;
  readonly ready: boolean;
  readonly canRun: boolean;
  readonly running: boolean;
  readonly hasSimulation: boolean;
}

export interface SimulationBranchConfirmation {
  readonly action: 'run' | 'edit';
  readonly startTick: number;
  readonly latestTick: number;
  readonly futureTicks: number;
}

export interface SimulationResetConfirmation {
  readonly selectedTick: number;
}

export interface SimulationTransportDependencies {
  readonly snapshot: () => SimulationTransportSnapshot;
  readonly confirmBranch: (request: SimulationBranchConfirmation) => Promise<boolean>;
  readonly confirmReset: (request: SimulationResetConfirmation) => Promise<boolean>;
  readonly pause: (afterPaused: () => void) => void;
  readonly run: (tick: number, count: SimulationTransportRunCount) => void;
  readonly reset: () => void;
  readonly selectTick: (tick: number) => void;
  readonly onStaleConfirmation: () => void;
}

function sameSnapshot(
  left: SimulationTransportSnapshot,
  right: SimulationTransportSnapshot,
): boolean {
  return (
    left.generation === right.generation &&
    left.selectedTick === right.selectedTick &&
    left.latestTick === right.latestTick &&
    left.ready === right.ready &&
    left.hasSimulation === right.hasSimulation
  );
}

export class SimulationTransportController {
  readonly #dependencies: SimulationTransportDependencies;

  constructor(dependencies: SimulationTransportDependencies) {
    this.#dependencies = dependencies;
  }

  async run(count: SimulationTransportRunCount): Promise<void> {
    const snapshot = this.#dependencies.snapshot();
    if (!snapshot.ready || !snapshot.canRun || snapshot.selectedTick > snapshot.latestTick) return;
    if (typeof count === 'number' && (!Number.isSafeInteger(count) || count < 1)) return;

    if (snapshot.selectedTick < snapshot.latestTick) {
      const confirmed = await this.#dependencies.confirmBranch({
        action: 'run',
        startTick: snapshot.selectedTick,
        latestTick: snapshot.latestTick,
        futureTicks: snapshot.latestTick - snapshot.selectedTick,
      });
      if (!confirmed) return;
      if (!sameSnapshot(snapshot, this.#dependencies.snapshot())) {
        this.#dependencies.onStaleConfirmation();
        return;
      }
    }

    this.#dependencies.pause(() => {
      const current = this.#dependencies.snapshot();
      if (
        !sameSnapshot(snapshot, current) ||
        !current.ready ||
        !current.canRun ||
        current.selectedTick > current.latestTick
      ) {
        this.#dependencies.onStaleConfirmation();
        return;
      }
      this.#dependencies.run(snapshot.selectedTick, count);
    });
  }

  async editAtSelectedTick(edit: (tick: number) => void): Promise<void> {
    const snapshot = this.#dependencies.snapshot();
    if (!snapshot.ready || snapshot.selectedTick > snapshot.latestTick) return;

    if (snapshot.selectedTick < snapshot.latestTick) {
      const confirmed = await this.#dependencies.confirmBranch({
        action: 'edit',
        startTick: snapshot.selectedTick,
        latestTick: snapshot.latestTick,
        futureTicks: snapshot.latestTick - snapshot.selectedTick,
      });
      if (!confirmed) return;
      if (!sameSnapshot(snapshot, this.#dependencies.snapshot())) {
        this.#dependencies.onStaleConfirmation();
        return;
      }
    }

    this.#dependencies.pause(() => {
      const current = this.#dependencies.snapshot();
      if (!sameSnapshot(snapshot, current) || !current.ready) {
        this.#dependencies.onStaleConfirmation();
        return;
      }
      edit(snapshot.selectedTick);
    });
  }

  async reset(): Promise<void> {
    const snapshot = this.#dependencies.snapshot();
    if (!snapshot.hasSimulation) return;
    if (snapshot.latestTick > 0 || snapshot.running) {
      const confirmed = await this.#dependencies.confirmReset({
        selectedTick: snapshot.selectedTick,
      });
      if (!confirmed) return;
      const current = this.#dependencies.snapshot();
      if (current.generation !== snapshot.generation || !current.hasSimulation) {
        this.#dependencies.onStaleConfirmation();
        return;
      }
    }
    this.#dependencies.reset();
  }

  latest(): void {
    const snapshot = this.#dependencies.snapshot();
    if (snapshot.hasSimulation && snapshot.selectedTick !== snapshot.latestTick)
      this.#dependencies.selectTick(snapshot.latestTick);
  }
}
