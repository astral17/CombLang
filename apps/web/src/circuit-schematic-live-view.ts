import type { CircuitGraphMetrics } from '@comblang/compiler/circuit-graph-metrics';

import type { CircuitTimelineSample, NetworkTimelineSample } from './source-demo.js';
import { selectedNetworkSampleAt } from './circuit-schematic-live-values.js';
import type { SchematicNode } from './circuit-schematic-data.js';
import { signalLabel } from './timeline-view.js';

export const SELECTED_NETWORK_SIGNAL_PAGE_SIZE = 50;

export interface CircuitSchematicLiveViewElements {
  readonly panel: HTMLElement;
  readonly title: HTMLElement;
  readonly context: HTMLElement;
  readonly filter: HTMLInputElement;
  readonly status: HTMLOutputElement;
  readonly metrics: HTMLOutputElement;
  readonly signals: HTMLUListElement;
  readonly previous: HTMLButtonElement;
  readonly next: HTMLButtonElement;
  readonly pageStatus: HTMLOutputElement;
  readonly returnToSchematic: HTMLButtonElement;
}

export interface CircuitSchematicLiveViewInput {
  readonly context: 'workspace' | 'test';
  readonly selectedNode: SchematicNode | undefined;
  readonly timeline: readonly CircuitTimelineSample[] | undefined;
  readonly tick: number;
  readonly current: boolean;
  readonly graphMetrics:
    Pick<CircuitGraphMetrics, 'depth' | 'feedback' | 'unknownLatency'> | undefined;
}

interface SignalRow {
  readonly label: string;
  readonly value: number;
}

export interface CircuitSchematicLiveView {
  render(input: CircuitSchematicLiveViewInput): void;
}

/** Live network inspector. It renders supplied snapshots and never drives simulation or scene builds. */
export function createCircuitSchematicLiveView(
  elements: CircuitSchematicLiveViewElements,
  onReturnToSchematic: () => void,
): CircuitSchematicLiveView {
  let lastInput: CircuitSchematicLiveViewInput | undefined;
  let selectedNodeId: string | undefined;
  let selectedSample: NetworkTimelineSample | undefined;
  let signalRows: readonly SignalRow[] = [];
  let page = 0;

  const hide = (): void => {
    elements.panel.hidden = true;
    elements.signals.replaceChildren();
    elements.status.textContent = '';
    elements.metrics.textContent = '';
    elements.context.textContent = '';
    elements.pageStatus.textContent = '0 of 0';
    elements.previous.disabled = true;
    elements.next.disabled = true;
    selectedNodeId = undefined;
    selectedSample = undefined;
    signalRows = [];
    page = 0;
  };

  const render = (input: CircuitSchematicLiveViewInput): void => {
    lastInput = input;
    const node = input.selectedNode;
    if (
      input.context !== 'workspace' ||
      node?.kind !== 'network' ||
      !input.current ||
      input.timeline === undefined
    ) {
      hide();
      return;
    }

    elements.panel.hidden = false;
    if (selectedNodeId !== node.id) {
      selectedNodeId = node.id;
      selectedSample = undefined;
      signalRows = [];
      page = 0;
      elements.filter.value = '';
    }
    const selected = selectedNetworkSampleAt(
      input.timeline,
      input.tick,
      node.id.slice('network:'.length),
    );
    elements.title.textContent = node.label;
    elements.context.textContent = `Live workspace · T${input.tick}${node.networkColor === undefined ? '' : ` · ${node.networkColor} network`}`;
    const metrics = input.graphMetrics;
    elements.metrics.textContent =
      metrics === undefined
        ? ''
        : [
            `Graph depth: ${metrics.depth ?? 'Unknown'}`,
            `feedback ${metrics.feedback ? 'detected' : 'not detected'}`,
            metrics.unknownLatency ? 'producer latency: Unknown' : 'producer latency: known',
          ].join(' · ');

    if (selected.state === 'unavailable') {
      selectedSample = undefined;
      signalRows = [];
      elements.status.textContent =
        selected.reason === 'tick'
          ? `Unavailable: no captured sample exists at T${input.tick}.`
          : `Unavailable: Network ${node.id} is absent from the T${input.tick} sample.`;
      elements.signals.replaceChildren();
      elements.pageStatus.textContent = '0 of 0';
      elements.previous.disabled = true;
      elements.next.disabled = true;
      return;
    }

    if (selectedSample !== selected.network) {
      selectedSample = selected.network;
      signalRows = selected.network.signals
        .map(({ signal, value }) => ({ label: signalLabel(signal), value }))
        .sort((left, right) => left.label.localeCompare(right.label));
    }
    const filter = elements.filter.value.trim().toLocaleLowerCase();
    const matching =
      filter.length === 0
        ? signalRows
        : signalRows.filter((row) => row.label.toLocaleLowerCase().includes(filter));
    const pageCount = Math.ceil(matching.length / SELECTED_NETWORK_SIGNAL_PAGE_SIZE);
    page = Math.min(page, Math.max(0, pageCount - 1));
    const start = page * SELECTED_NETWORK_SIGNAL_PAGE_SIZE;
    const visible = matching.slice(start, start + SELECTED_NETWORK_SIGNAL_PAGE_SIZE);
    elements.status.textContent =
      selected.network.signals.length === 0
        ? `Observed empty bus at T${input.tick}; all signals are known zero in this sample.`
        : `${matching.length} matching of ${signalRows.length} observed signals at T${input.tick}.`;
    elements.signals.replaceChildren(
      ...visible.map(({ label, value }) => {
        const row = document.createElement('li');
        row.textContent = `${label}: ${value}`;
        if (value === 0) row.classList.add('timeline-zero');
        return row;
      }),
    );
    if (visible.length === 0 && selected.network.signals.length > 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No observed signals match this filter.';
      elements.signals.append(empty);
    }
    elements.pageStatus.textContent = pageCount === 0 ? '0 of 0' : `${page + 1} of ${pageCount}`;
    elements.previous.disabled = page <= 0;
    elements.next.disabled = page + 1 >= pageCount;
  };

  elements.filter.addEventListener('input', () => {
    page = 0;
    if (lastInput !== undefined) render(lastInput);
  });
  elements.previous.addEventListener('click', () => {
    page = Math.max(0, page - 1);
    if (lastInput !== undefined) render(lastInput);
  });
  elements.next.addEventListener('click', () => {
    page += 1;
    if (lastInput !== undefined) render(lastInput);
  });
  elements.returnToSchematic.addEventListener('click', onReturnToSchematic);

  return { render };
}
