import {
  CIRCUIT_SCHEMATIC_LIMITS,
  type CircuitSchematicPage,
  type SchematicNode,
  type SchematicPort,
} from './circuit-schematic-data.js';

const cardinalDirectionLabels = new Map([
  [0, 'North'],
  [4, 'East'],
  [8, 'South'],
  [12, 'West'],
]);

export function schematicDirectionLabel(direction: number | undefined): string {
  if (direction === undefined) return 'Not specified';
  return cardinalDirectionLabels.get(direction) ?? `Direction ${direction}`;
}

export interface SchematicPortWindow {
  readonly ports: readonly SchematicPort[];
  readonly totalPortCount: number;
  readonly omittedPortEntries: number;
  readonly omittedRoleAnnotations: number;
  readonly firstVisibleIndex?: number;
  readonly lastVisibleIndex?: number;
}

export function schematicPortWindow(
  node: SchematicNode,
  page: CircuitSchematicPage,
): SchematicPortWindow {
  const totalPortCount =
    node.portCount ??
    (node.kind === 'network' ? (node.participantCount ?? node.ports.length) : node.ports.length);
  if (node.kind === 'network') {
    return {
      ports: node.ports,
      totalPortCount,
      omittedPortEntries: node.omittedPorts,
      omittedRoleAnnotations: node.omittedRoleAnnotations,
      ...(node.ports.length === 0
        ? {}
        : { firstVisibleIndex: 1, lastVisibleIndex: node.ports.length }),
    };
  }
  const start = page.incidences * CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage;
  const end = start + CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage;
  const ports = node.ports.filter(
    (port) =>
      port.incidenceIndex !== undefined &&
      port.incidenceIndex >= start &&
      port.incidenceIndex < end,
  );
  const indexes = ports.flatMap((port) =>
    port.incidenceIndex === undefined ? [] : [port.incidenceIndex + 1],
  );
  return {
    ports,
    totalPortCount,
    omittedPortEntries: node.omittedPorts,
    omittedRoleAnnotations: node.omittedRoleAnnotations,
    ...(indexes.length === 0
      ? {}
      : { firstVisibleIndex: Math.min(...indexes), lastVisibleIndex: Math.max(...indexes) }),
  };
}

function appendField(parent: HTMLElement, name: string, value: string): void {
  const term = document.createElement('dt');
  term.textContent = name;
  const description = document.createElement('dd');
  description.textContent = value;
  parent.append(term, description);
}

/** Adds one accessible, individually expandable row per port in the active page. */
export function renderSchematicPortWindow(
  parent: HTMLElement,
  node: SchematicNode,
  page: CircuitSchematicPage,
  onReveal?: (nodeId: string) => void,
): SchematicPortWindow {
  parent.replaceChildren();
  parent.classList.add('schematic-port-window');
  const window = schematicPortWindow(node, page);
  const summary = document.createElement('p');
  const visibleRange =
    window.firstVisibleIndex === undefined || window.lastVisibleIndex === undefined
      ? 'no entries from this object on the current page'
      : `entries ${window.firstVisibleIndex}–${window.lastVisibleIndex}`;
  const totalLabel =
    node.kind === 'network'
      ? 'participants from visible devices'
      : 'total known device port entries';
  summary.textContent = `${window.ports.length} in current window (${visibleRange}); ${window.totalPortCount} ${totalLabel}.`;
  parent.append(summary);

  const list = document.createElement('ul');
  list.className = 'schematic-port-list';
  if (window.ports.length === 0) {
    const empty = document.createElement('li');
    empty.textContent =
      node.kind === 'network'
        ? 'No participants are recorded from the visible device page.'
        : 'No port entries from this object are on the current page.';
    list.append(empty);
  }
  for (const port of window.ports) {
    const item = document.createElement('li');
    const details = document.createElement('details');
    const entrySummary = document.createElement('summary');
    const network =
      port.networkLabel === undefined
        ? port.networkId === undefined
          ? 'network unavailable'
          : 'resolved network unavailable'
        : `${port.networkLabel}${port.color === undefined ? '' : ` (${port.color})`}`;
    entrySummary.textContent = `${port.label} · ${network} · ${port.direction}`;
    const fields = document.createElement('dl');
    appendField(fields, 'Network', port.networkName ?? network);
    appendField(fields, 'Direction', port.direction);
    appendField(fields, 'Binding', port.recorded ? 'Recorded' : 'Inferred logical participation');
    if (port.connector !== undefined) appendField(fields, 'Connector', port.connector);
    if (port.lane !== undefined) appendField(fields, 'Lane', port.lane);
    if (port.nativeConnectorId !== undefined)
      appendField(fields, 'Native connector ID', port.nativeConnectorId);
    if (port.roles.length > 0) appendField(fields, 'Roles', port.roles.join(' · '));
    details.append(entrySummary, fields);
    item.append(details);
    const targetId = node.kind === 'network' ? port.targetNodeId : port.networkId;
    if (
      targetId !== undefined &&
      onReveal !== undefined &&
      (node.kind === 'network' || port.networkLabel !== undefined)
    ) {
      const reveal = document.createElement('button');
      reveal.type = 'button';
      reveal.textContent = node.kind === 'network' ? 'Show device' : 'Show network';
      reveal.dataset.revealNodeId = node.kind === 'network' ? targetId : `network:${targetId}`;
      reveal.addEventListener('click', () => onReveal(reveal.dataset.revealNodeId!));
      item.append(reveal);
    }
    list.append(item);
  }
  parent.append(list);

  if (window.omittedPortEntries > 0) {
    const omitted = document.createElement('p');
    omitted.textContent =
      node.kind === 'network'
        ? `${window.omittedPortEntries} additional participant rows were omitted by the bounded sample.`
        : `${window.omittedPortEntries} additional port entries were omitted by the bounded scene budget.`;
    parent.append(omitted);
  }
  if (window.omittedRoleAnnotations > 0) {
    const omittedRoles = document.createElement('p');
    omittedRoles.textContent = `${window.omittedRoleAnnotations} role annotations were omitted by extraction limits.`;
    parent.append(omittedRoles);
  }
  return window;
}
