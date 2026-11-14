import type { CircuitTimelineSample } from './source-demo.js';
import { signalLabel } from './timeline-view.js';

export interface LiveValueRow {
  readonly networkId: string;
  readonly networkName: string;
  readonly signal: string;
  readonly value: number;
}

export interface LiveValuesSnapshot {
  readonly tick?: number;
  readonly selectedNetwork: boolean;
  readonly rows: readonly LiveValueRow[];
  readonly emptyMessage?: string;
}

/** Builds the displayed values from an already captured simulation snapshot. */
export function liveValuesSnapshot(
  timeline: readonly CircuitTimelineSample[],
  tick: number,
  networkId: string,
): LiveValuesSnapshot {
  if (timeline.length === 0) {
    return {
      selectedNetwork: networkId !== '',
      rows: [],
      emptyMessage: 'Compile a circuit to inspect its current values.',
    };
  }

  const sample = timeline.find((entry) => entry.tick === tick) ?? timeline.at(-1)!;
  const networks =
    networkId === ''
      ? sample.networks
      : sample.networks.filter((network) => network.id === networkId);
  const rows = networks
    .flatMap((network) =>
      network.signals.map(({ signal, value }) => ({
        networkId: network.id,
        networkName: network.displayName ?? network.name,
        signal: signalLabel(signal),
        value,
      })),
    )
    .sort(
      (left, right) =>
        left.networkName.localeCompare(right.networkName) ||
        left.signal.localeCompare(right.signal),
    );

  return {
    tick: sample.tick,
    selectedNetwork: networkId !== '',
    rows,
    ...(rows.length > 0
      ? {}
      : {
          emptyMessage:
            networkId !== '' && networks.length === 0
              ? 'This Network is not present in the selected snapshot.'
              : `No non-zero signals at T${sample.tick}. Any absent signal reads as 0.`,
        }),
  };
}
