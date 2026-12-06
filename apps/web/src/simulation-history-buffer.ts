export interface SimulationHistoryRetentionBudget {
  readonly maxTicks: number;
  readonly maxRecords: number;
}

// The dense 100k-tick host benchmark retained about two million Network and signal records.
// Cap both records and snapshots, with an exception for the latest complete state.
export const DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET: SimulationHistoryRetentionBudget =
  Object.freeze({ maxTicks: 10_000, maxRecords: 100_000 });

interface SnapshotRecordSample {
  readonly tick: number;
  readonly networks: readonly { readonly signals: readonly unknown[] }[];
}

function normalizedBudget(
  requested: Partial<SimulationHistoryRetentionBudget>,
): SimulationHistoryRetentionBudget {
  const budget = { ...DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET, ...requested };
  if (!Number.isSafeInteger(budget.maxTicks) || budget.maxTicks < 1)
    throw new RangeError('Live history maxTicks must be a positive safe integer.');
  if (!Number.isSafeInteger(budget.maxRecords) || budget.maxRecords < 1)
    throw new RangeError('Live history maxRecords must be a positive safe integer.');
  return budget;
}

function snapshotRecordCount(sample: SnapshotRecordSample): number {
  return sample.networks.reduce((count, network) => count + 1 + network.signals.length, 0);
}

function arrayIndex(property: PropertyKey): number | undefined {
  if (typeof property !== 'string') return undefined;
  const index = Number(property);
  return Number.isSafeInteger(index) && index >= 0 && String(index) === property
    ? index
    : undefined;
}

/** Fixed-capacity ring storage with a zero-copy, read-only logical array view. */
export class RetainedTimeline<T extends SnapshotRecordSample> {
  readonly #budget: SimulationHistoryRetentionBudget;
  #slots: (T | undefined)[];
  #head = 0;
  #length = 0;
  #retainedRecordCount = 0;
  readonly #samples: readonly T[];

  constructor(budget: Partial<SimulationHistoryRetentionBudget> = {}) {
    this.#budget = normalizedBudget(budget);
    this.#slots = new Array<T | undefined>(this.#budget.maxTicks);
    const history = this;
    this.#samples = new Proxy([] as T[], {
      get(target, property, receiver) {
        if (property === 'length') return history.#length;
        const index = arrayIndex(property);
        if (index !== undefined) return history.at(index);
        return Reflect.get(target, property, receiver);
      },
      has(target, property) {
        if (property === 'length') return true;
        const index = arrayIndex(property);
        if (index !== undefined) return index < history.#length;
        return Reflect.has(target, property);
      },
      set() {
        return false;
      },
    });
  }

  get samples(): readonly T[] {
    return this.#samples;
  }

  toArray(): T[] {
    return Array.from({ length: this.#length }, (_, index) => this.at(index)!);
  }

  get retainedTicks(): number {
    return this.#length;
  }

  get retainedRecordCount(): number {
    return this.#retainedRecordCount;
  }

  get oldestTick(): number {
    return this.at(0)?.tick ?? 0;
  }

  get currentTick(): number {
    return this.at(this.#length - 1)?.tick ?? 0;
  }

  at(index: number): T | undefined {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#length) return undefined;
    return this.#slots[this.#physicalIndex(index)];
  }

  append(sample: T): void {
    if (this.#length === this.#budget.maxTicks) this.#evictOldest();
    const physicalIndex = this.#physicalIndex(this.#length);
    this.#slots[physicalIndex] = sample;
    this.#length += 1;
    this.#retainedRecordCount += snapshotRecordCount(sample);
    this.#enforceRecordBudget();
  }

  truncateAfter(index: number): void {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#length)
      throw new RangeError(`Cannot truncate live history after missing index ${index}.`);
    while (this.#length > index + 1) this.#removeNewest();
  }

  replaceAt(index: number, sample: T): void {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#length)
      throw new RangeError(`Cannot replace missing live history index ${index}.`);
    const physicalIndex = this.#physicalIndex(index);
    const previous = this.#slots[physicalIndex];
    if (previous === undefined)
      throw new Error('Live history ring contains an empty retained slot.');
    this.#slots[physicalIndex] = sample;
    this.#retainedRecordCount += snapshotRecordCount(sample) - snapshotRecordCount(previous);
    this.#enforceRecordBudget();
  }

  reset(initial: T): void {
    this.#slots = new Array<T | undefined>(this.#budget.maxTicks);
    this.#head = 0;
    this.#length = 0;
    this.#retainedRecordCount = 0;
    this.append(initial);
  }

  #physicalIndex(index: number): number {
    return (this.#head + index) % this.#budget.maxTicks;
  }

  #evictOldest(): void {
    const oldest = this.#slots[this.#head];
    if (oldest === undefined) throw new Error('Live history ring lost its oldest retained slot.');
    this.#slots[this.#head] = undefined;
    this.#retainedRecordCount -= snapshotRecordCount(oldest);
    this.#head = (this.#head + 1) % this.#budget.maxTicks;
    this.#length -= 1;
    if (this.#length === 0) this.#head = 0;
  }

  #removeNewest(): void {
    const physicalIndex = this.#physicalIndex(this.#length - 1);
    const newest = this.#slots[physicalIndex];
    if (newest === undefined) throw new Error('Live history ring lost its newest retained slot.');
    this.#slots[physicalIndex] = undefined;
    this.#retainedRecordCount -= snapshotRecordCount(newest);
    this.#length -= 1;
    if (this.#length === 0) this.#head = 0;
  }

  #enforceRecordBudget(): void {
    while (this.#length > 1 && this.#retainedRecordCount > this.#budget.maxRecords)
      this.#evictOldest();
  }
}
