import { signalKey, type SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import type { CircuitTimelineSample, NetworkTimelineSample } from './source-demo.js';
import { timelineIndexOfTick, timelineSampleAtTick } from './simulation-timeline-index.js';

export const SIMULATION_VIEW_CELL_BUDGET = 4096;
export const SIMULATION_VIEW_MAX_TICKS = 512;
export const SIMULATION_VIEW_MAX_NETWORKS = 16;
export const SIMULATION_VIEW_MAX_SIGNALS = 32;
export const SIMULATION_VIEW_MAX_VALUE_ROWS = 50;
export const SIMULATION_VIEW_MAX_NETWORK_PAGE = 50;

export interface SimulationNetworkDescriptor {
  readonly id: NetworkId;
  readonly name: string;
  readonly displayName?: string;
  readonly color: 'red' | 'green';
}

export interface SimulationNetworkPage {
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
  readonly networks: readonly SimulationNetworkDescriptor[];
}

export interface SimulationOverviewCell {
  readonly networkId: NetworkId;
  readonly state: 'observed' | 'unavailable';
  readonly preview: readonly { readonly signal: SignalId; readonly value: number }[];
  readonly totalSignals: number;
}

export interface SimulationOverviewView {
  readonly state: 'observed' | 'unavailable';
  readonly unavailableReason?: 'tick';
  readonly networks: readonly SimulationNetworkDescriptor[];
  readonly networkOffset: number;
  readonly networkTotal: number;
  readonly ticks: readonly {
    readonly tick: number;
    readonly cells: readonly SimulationOverviewCell[];
  }[];
  readonly tickOffset: number;
  readonly tickTotal: number;
}

export interface SimulationDetailView {
  readonly state: 'observed' | 'unavailable';
  readonly unavailableReason?: 'tick' | 'network';
  readonly network?: SimulationNetworkDescriptor;
  readonly signals: readonly SignalId[];
  readonly signalOffset: number;
  readonly signalTotal: number;
  readonly ticks: readonly {
    readonly tick: number;
    readonly state: 'observed' | 'unavailable';
    readonly values: readonly number[];
  }[];
  readonly tickOffset: number;
  readonly tickTotal: number;
}

export interface SimulationValueRow {
  readonly networkId: NetworkId;
  readonly networkName: string;
  readonly signal: SignalId;
  readonly value: number;
}

export interface SimulationValuesView {
  readonly state: 'observed' | 'empty' | 'unavailable';
  readonly unavailableReason?: 'tick' | 'network';
  readonly tick?: number;
  readonly networkId?: NetworkId;
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
  readonly observedSignalTotal: number;
  readonly rows: readonly SimulationValueRow[];
}

export interface SimulationValuesMatrix {
  readonly state: 'observed' | 'unavailable';
  readonly unavailableReason?: 'tick' | 'network';
  readonly tick: number;
  readonly networks: readonly SimulationNetworkDescriptor[];
  readonly signals: readonly SignalId[];
  readonly values: readonly (readonly number[])[];
  readonly networkOffset: number;
  readonly networkTotal: number;
  readonly signalOffset: number;
  readonly signalTotal: number;
}

export interface SimulationTickWindow {
  readonly rows: readonly CircuitTimelineSample[];
  readonly offset: number;
  readonly total: number;
}

function boundedInteger(value: number, fallback: number, maximum: number): number {
  return Number.isSafeInteger(value) && value >= 1 ? Math.min(value, maximum) : fallback;
}

function signalText(signal: SignalId): string {
  return `${signal.type}/${signal.name}${signal.quality === undefined ? '' : `@${signal.quality}`}`;
}

function networkDescriptors(
  networks: readonly NetworkTimelineSample[] | undefined,
): readonly SimulationNetworkDescriptor[] {
  return (
    networks?.map(({ id, name, displayName, color }) => ({
      id,
      name,
      ...(displayName === undefined ? {} : { displayName }),
      color,
    })) ?? []
  );
}

/** Returns a bounded window centered on the selected captured tick, as in the prior UI. */
export function simulationTickWindow(
  timeline: readonly CircuitTimelineSample[],
  selectedTick: number,
  requestedSize: number,
): SimulationTickWindow {
  const size = boundedInteger(requestedSize, 32, SIMULATION_VIEW_MAX_TICKS);
  const count = Math.min(size, timeline.length);
  if (count === 0) return { rows: [], offset: 0, total: timeline.length };
  const selectedIndex = Math.max(0, timelineIndexOfTick(timeline, selectedTick));
  const start = Math.min(
    Math.max(0, selectedIndex - Math.floor((count - 1) / 2)),
    timeline.length - count,
  );
  return { rows: timeline.slice(start, start + count), offset: start, total: timeline.length };
}

/** Filters Network metadata before paging; no unbounded descriptor list crosses the Worker boundary. */
export function simulationNetworkPage(
  timeline: readonly CircuitTimelineSample[],
  offset: number,
  requestedLimit: number,
  filter = '',
): SimulationNetworkPage {
  const descriptors = networkDescriptors(timeline[0]?.networks);
  const normalizedFilter = filter.trim().toLocaleLowerCase();
  const matching =
    normalizedFilter.length === 0
      ? descriptors
      : descriptors.filter(({ name, displayName }) =>
          (displayName ?? name).toLocaleLowerCase().includes(normalizedFilter),
        );
  const limit = boundedInteger(requestedLimit, SIMULATION_VIEW_MAX_NETWORK_PAGE, 50);
  const safeOffset = Math.max(0, Number.isSafeInteger(offset) ? offset : 0);
  const pageOffset = Math.min(safeOffset, Math.max(0, matching.length - 1));
  return {
    offset: pageOffset,
    limit,
    total: matching.length,
    networks: matching.slice(pageOffset, pageOffset + limit),
  };
}

/** Creates a Network-column page with bounded tick×Network cells and bounded signal previews. */
export function simulationOverviewView(
  timeline: readonly CircuitTimelineSample[],
  selectedTick: number,
  requestedTickSize: number,
  requestedNetworkOffset: number,
  requestedNetworkLimit: number,
): SimulationOverviewView {
  if (timeline.length === 0) {
    return {
      state: 'unavailable',
      unavailableReason: 'tick',
      networks: [],
      networkOffset: 0,
      networkTotal: 0,
      ticks: [],
      tickOffset: 0,
      tickTotal: 0,
    };
  }
  const tickWindow = simulationTickWindow(timeline, selectedTick, requestedTickSize);
  const maxNetworkColumns = Math.max(
    1,
    Math.min(
      SIMULATION_VIEW_MAX_NETWORKS,
      Math.floor(SIMULATION_VIEW_CELL_BUDGET / tickWindow.rows.length),
    ),
  );
  const page = simulationNetworkPage(
    timeline,
    requestedNetworkOffset,
    boundedInteger(requestedNetworkLimit, maxNetworkColumns, maxNetworkColumns),
  );
  const networks = page.networks;
  return {
    state: 'observed',
    networks,
    networkOffset: page.offset,
    networkTotal: page.total,
    ticks: tickWindow.rows.map((sample) => ({
      tick: sample.tick,
      cells: networks.map((descriptor) => {
        const network = sample.networks.find(({ id }) => id === descriptor.id);
        return network === undefined
          ? {
              networkId: descriptor.id,
              state: 'unavailable' as const,
              preview: [],
              totalSignals: 0,
            }
          : {
              networkId: descriptor.id,
              state: 'observed' as const,
              preview: network.signals.slice(0, 3),
              totalSignals: network.signals.length,
            };
      }),
    })),
    tickOffset: tickWindow.offset,
    tickTotal: tickWindow.total,
  };
}

/** Builds a bounded signal-column page across a bounded tick window. */
export function simulationDetailView(
  timeline: readonly CircuitTimelineSample[],
  networkId: NetworkId | string,
  selectedTick: number,
  requestedTickSize: number,
  requestedSignalOffset: number,
  requestedSignalLimit: number,
): SimulationDetailView {
  const tickLimit = boundedInteger(requestedTickSize, 32, SIMULATION_VIEW_MAX_TICKS);
  const requestedSignalLimitBounded = boundedInteger(
    requestedSignalLimit,
    SIMULATION_VIEW_MAX_SIGNALS,
    SIMULATION_VIEW_MAX_SIGNALS,
  );
  const tickWindow = simulationTickWindow(timeline, selectedTick, tickLimit);
  const first = tickWindow.rows
    .map((sample) => sample.networks.find(({ id }) => id === networkId))
    .find((network) => network !== undefined);
  if (timeline.length === 0 || tickWindow.rows.length === 0)
    return {
      state: 'unavailable',
      unavailableReason: 'tick',
      signals: [],
      signalOffset: 0,
      signalTotal: 0,
      ticks: [],
      tickOffset: tickWindow.offset,
      tickTotal: tickWindow.total,
    };
  if (first === undefined)
    return {
      state: 'unavailable',
      unavailableReason: 'network',
      signals: [],
      signalOffset: 0,
      signalTotal: 0,
      ticks: [],
      tickOffset: tickWindow.offset,
      tickTotal: tickWindow.total,
    };

  const rows = tickWindow.rows;
  const signalLimit = Math.min(
    requestedSignalLimitBounded,
    Math.max(1, Math.floor(SIMULATION_VIEW_CELL_BUDGET / rows.length)),
  );
  const signalMap = new Map<string, SignalId>();
  for (const sample of rows) {
    for (const entry of sample.networks.find(({ id }) => id === networkId)?.signals ?? [])
      signalMap.set(signalKey(entry.signal), entry.signal);
  }
  const allSignals = [...signalMap].sort(([left], [right]) => left.localeCompare(right));
  const safeOffset = Math.max(
    0,
    Number.isSafeInteger(requestedSignalOffset) ? requestedSignalOffset : 0,
  );
  const signalOffset = Math.min(safeOffset, Math.max(0, allSignals.length - 1));
  const signalsPage = allSignals.slice(signalOffset, signalOffset + signalLimit);
  const signals = signalsPage.map(([, signal]) => signal);
  return {
    state: 'observed',
    network: networkDescriptors([first])[0]!,
    signals,
    signalOffset,
    signalTotal: allSignals.length,
    ticks: rows.map((sample) => {
      const network = sample.networks.find(({ id }) => id === networkId);
      const values = new Map(
        (network?.signals ?? []).map((entry) => [signalKey(entry.signal), entry.value]),
      );
      return {
        tick: sample.tick,
        state: network === undefined ? ('unavailable' as const) : ('observed' as const),
        values: signalsPage.map(([key]) => values.get(key) ?? 0),
      };
    }),
    tickOffset: tickWindow.offset,
    tickTotal: tickWindow.total,
  };
}

/** Filters and sorts the selected tick inside the Worker, then returns at most50 rows. */
/** Page both axes of a single captured tick before materializing any cells. */
export function simulationValuesMatrix(
  timeline: readonly CircuitTimelineSample[],
  tick: number,
  networkId: NetworkId | undefined,
  networkOffset: number,
  signalOffset: number,
): SimulationValuesMatrix {
  const sample = timelineSampleAtTick(timeline, tick);
  const networks =
    sample?.networks.filter((entry) => networkId === undefined || entry.id === networkId) ?? [];
  const unavailableReason =
    sample === undefined
      ? 'tick'
      : networkId !== undefined && networks.length === 0
        ? 'network'
        : undefined;
  const allSignals = new Map<string, SignalId>();
  for (const network of networks)
    for (const { signal } of network.signals) allSignals.set(signalKey(signal), signal);
  const signalKeys = [...allSignals.keys()].sort((a, b) => a.localeCompare(b));
  const pageOffset = (offset: number, size: number, total: number) =>
    Number.isSafeInteger(offset)
      ? Math.min(Math.max(0, offset), Math.max(0, Math.ceil(total / size) - 1) * size)
      : 0;
  const networkStart = pageOffset(networkOffset, SIMULATION_VIEW_MAX_NETWORKS, networks.length);
  const signalStart = pageOffset(signalOffset, SIMULATION_VIEW_MAX_SIGNALS, signalKeys.length);
  const pageNetworks = networks.slice(networkStart, networkStart + SIMULATION_VIEW_MAX_NETWORKS);
  const pageSignals = signalKeys.slice(signalStart, signalStart + SIMULATION_VIEW_MAX_SIGNALS);
  return {
    state: unavailableReason === undefined ? 'observed' : 'unavailable',
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
    tick,
    networks: networkDescriptors(pageNetworks),
    signals: pageSignals.map((key) => allSignals.get(key)!),
    values: pageNetworks.map((network) => {
      const observed = new Map(
        network.signals.map(({ signal, value }) => [signalKey(signal), value]),
      );
      return pageSignals.map((key) => observed.get(key) ?? 0);
    }),
    networkOffset: networkStart,
    networkTotal: networks.length,
    signalOffset: signalStart,
    signalTotal: signalKeys.length,
  };
}

export function simulationValuesView(
  timeline: readonly CircuitTimelineSample[],
  tick: number,
  networkId: NetworkId | string | undefined,
  filter: string,
  offset: number,
  requestedLimit: number,
): SimulationValuesView {
  const safeOffset = Math.max(0, Number.isSafeInteger(offset) ? offset : 0);
  const limit = boundedInteger(requestedLimit, SIMULATION_VIEW_MAX_VALUE_ROWS, 50);
  const sample = timelineSampleAtTick(timeline, tick);
  if (sample === undefined)
    return {
      state: 'unavailable',
      unavailableReason: 'tick',
      offset: safeOffset,
      limit,
      total: 0,
      observedSignalTotal: 0,
      rows: [],
    };
  const networks =
    networkId === undefined
      ? sample.networks
      : sample.networks.filter((network) => network.id === networkId);
  if (networkId !== undefined && networks.length === 0)
    return {
      state: 'unavailable',
      unavailableReason: 'network',
      tick: sample.tick,
      networkId: networkId as NetworkId,
      offset: safeOffset,
      limit,
      total: 0,
      observedSignalTotal: 0,
      rows: [],
    };

  const normalizedFilter = filter.trim().toLocaleLowerCase();
  const allRows = networks.flatMap((network) =>
    network.signals.map(({ signal, value }) => ({
      networkId: network.id,
      networkName: network.displayName ?? network.name,
      signal,
      value,
    })),
  );
  const matching = allRows
    .filter(({ signal }) => signalText(signal).toLocaleLowerCase().includes(normalizedFilter))
    .sort(
      (left, right) =>
        left.networkName.localeCompare(right.networkName) ||
        signalText(left.signal).localeCompare(signalText(right.signal)),
    );
  const rows = matching.slice(safeOffset, safeOffset + limit);
  return {
    state: matching.length === 0 ? 'empty' : 'observed',
    tick: sample.tick,
    ...(networkId === undefined ? {} : { networkId: networkId as NetworkId }),
    offset: safeOffset,
    limit,
    total: matching.length,
    observedSignalTotal: allRows.length,
    rows,
  };
}
