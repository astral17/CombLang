import type { CircuitGraphMetrics } from '@comblang/compiler/circuit-graph-metrics';
import type { NetworkId } from '@comblang/shared';

import type { SimulationValuesView } from './simulation-worker-views.js';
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

export interface CircuitSchematicLiveValuesResult {
  readonly networkId: NetworkId;
  readonly tick: number;
  readonly filter: string;
  readonly offset: number;
  readonly view: SimulationValuesView;
}

export interface CircuitSchematicLiveViewInput {
  readonly context: 'workspace' | 'test';
  readonly selectedNode: SchematicNode | undefined;
  readonly tick: number;
  readonly sessionGeneration: number;
  readonly current: boolean;
  readonly graphMetrics:
    Pick<CircuitGraphMetrics, 'depth' | 'feedback' | 'unknownLatency'> | undefined;
  readonly values: CircuitSchematicLiveValuesResult | undefined;
}

export interface CircuitSchematicLiveValuesRequest {
  readonly networkId: NetworkId;
  readonly tick: number;
  readonly filter: string;
  readonly offset: number;
  readonly limit: number;
}

export interface CircuitSchematicLiveView {
  render(input: CircuitSchematicLiveViewInput): void;
  invalidateRequest(): void;
}

/** Renders bounded Worker pages; filtering and sorting remain inside the Worker. */
export function createCircuitSchematicLiveView(
  elements: CircuitSchematicLiveViewElements,
  onReturnToSchematic: () => void,
  requestValues: (request: CircuitSchematicLiveValuesRequest) => void,
): CircuitSchematicLiveView {
  let lastInput: CircuitSchematicLiveViewInput | undefined;
  let selectedNodeId: string | undefined;
  let selectedTick: number | undefined;
  let lastRequestKey: string | undefined;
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
    selectedTick = undefined;
    lastRequestKey = undefined;
    page = 0;
  };

  const render = (input: CircuitSchematicLiveViewInput): void => {
    lastInput = input;
    const node = input.selectedNode;
    if (input.context !== 'workspace' || node?.kind !== 'network' || !input.current) {
      hide();
      return;
    }

    elements.panel.hidden = false;
    if (selectedNodeId !== node.id) {
      selectedNodeId = node.id;
      page = 0;
      elements.filter.value = '';
      lastRequestKey = undefined;
    }
    if (selectedTick !== input.tick) {
      selectedTick = input.tick;
      page = 0;
      lastRequestKey = undefined;
    }
    const networkId = node.id.slice('network:'.length) as NetworkId;
    const filter = elements.filter.value.trim();
    const offset = page * SELECTED_NETWORK_SIGNAL_PAGE_SIZE;
    const requestKey = `${input.sessionGeneration}\u0000${networkId}\u0000${input.tick}\u0000${filter}\u0000${offset}`;
    if (requestKey !== lastRequestKey) {
      lastRequestKey = requestKey;
      requestValues({
        networkId,
        tick: input.tick,
        filter,
        offset,
        limit: SELECTED_NETWORK_SIGNAL_PAGE_SIZE,
      });
    }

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

    const result = input.values;
    const matches =
      result !== undefined &&
      result.networkId === networkId &&
      result.tick === input.tick &&
      result.filter === filter &&
      result.offset === offset;
    if (!matches || result === undefined) {
      elements.status.textContent = 'Loading selected Network values…';
      elements.signals.replaceChildren();
      elements.pageStatus.textContent = '…';
      elements.previous.disabled = true;
      elements.next.disabled = true;
      return;
    }

    const values = result.view;
    if (values.state === 'unavailable') {
      elements.status.textContent =
        values.unavailableReason === 'tick'
          ? `Unavailable: no captured sample exists at T${input.tick}.`
          : `Unavailable: Network ${node.id} is absent from the T${input.tick} sample.`;
      elements.signals.replaceChildren();
      elements.pageStatus.textContent = '0 of 0';
      elements.previous.disabled = true;
      elements.next.disabled = true;
      return;
    }
    if (values.state === 'empty' && values.observedSignalTotal === 0) {
      elements.status.textContent = `Observed empty bus at T${input.tick}; all signals are known zero in this sample.`;
    } else {
      elements.status.textContent = `${values.total} matching of ${values.observedSignalTotal} observed signals at T${input.tick}.`;
    }
    elements.signals.replaceChildren(
      ...values.rows.map(({ signal, value }) => {
        const row = document.createElement('li');
        row.textContent = `${signalLabel(signal)}: ${value}`;
        if (value === 0) row.classList.add('timeline-zero');
        return row;
      }),
    );
    if (values.rows.length === 0 && values.observedSignalTotal > 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No observed signals match this filter.';
      elements.signals.append(empty);
    }
    const pageCount = Math.ceil(values.total / SELECTED_NETWORK_SIGNAL_PAGE_SIZE);
    elements.pageStatus.textContent = pageCount === 0 ? '0 of 0' : `${page + 1} of ${pageCount}`;
    elements.previous.disabled = page <= 0;
    elements.next.disabled = page + 1 >= pageCount;
  };

  elements.filter.addEventListener('input', () => {
    page = 0;
    lastRequestKey = undefined;
    if (lastInput !== undefined) render(lastInput);
  });
  elements.previous.addEventListener('click', () => {
    page = Math.max(0, page - 1);
    lastRequestKey = undefined;
    if (lastInput !== undefined) render(lastInput);
  });
  elements.next.addEventListener('click', () => {
    page += 1;
    lastRequestKey = undefined;
    if (lastInput !== undefined) render(lastInput);
  });
  elements.returnToSchematic.addEventListener('click', onReturnToSchematic);

  return {
    render,
    invalidateRequest: () => {
      lastRequestKey = undefined;
    },
  };
}
