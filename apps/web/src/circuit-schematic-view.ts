import {
  buildCircuitSchematicScene,
  CIRCUIT_SCHEMATIC_LIMITS,
  type CircuitSchematicPage,
  type CircuitSchematicScene,
  type SchematicEdge,
  type SchematicNode,
} from './circuit-schematic-data.js';
import { layoutCircuitSchematic, type PositionedEdge } from './circuit-schematic-layout.js';
import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import type { SourceFileId } from '@comblang/shared';
import type { SourceEditorSelection } from './code-editor.js';
import {
  querySourceSchematicOrigins,
  type SourceSchematicOriginLookup,
} from './source-schematic-navigation.js';
import {
  buildCircuitSchematicCatalog,
  CIRCUIT_CATALOG_PAGE_SIZE,
  queryCircuitNetworkParticipants,
  queryCircuitSchematicCatalog,
  type CircuitCatalogCategory,
  type CircuitCatalogDeviceKind,
  type CircuitCatalogEntry,
  type CircuitCatalogParticipantPage,
} from './circuit-schematic-catalog.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const INITIAL_PAGE: CircuitSchematicPage = { devices: 0, networks: 0, incidences: 0, wires: 0 };

function htmlElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== undefined) element.className = className;
  return element;
}

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
}

function actionButton(label: string, action: string): HTMLButtonElement {
  const button = htmlElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.schematicAction = action;
  return button;
}

function pageMaximum(total: number, pageSize: number): number {
  return Math.max(0, Math.ceil(total / pageSize) - 1);
}

function boundedLabel(value: string, limit: number = CIRCUIT_SCHEMATIC_LIMITS.labelLength): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function withoutFocusedDevice(
  page: CircuitSchematicPage,
  changes: Partial<CircuitSchematicPage> = {},
): CircuitSchematicPage {
  const { focusDeviceId: _focusDeviceId, ...base } = page;
  return { ...base, ...changes };
}

function edgePath(positioned: PositionedEdge): string {
  const { start, control1, control2, end } = positioned.path;
  return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
}

function edgeClass(edge: SchematicEdge): string {
  switch (edge.kind) {
    case 'network-incidence':
      return `schematic-edge schematic-incidence${edge.color === undefined ? '' : ` schematic-${edge.color}`}`;
    case 'mandatory-circuit-wire':
      return 'schematic-edge schematic-mandatory-wire';
    case 'copper-wire':
      return 'schematic-edge schematic-copper-wire';
  }
}

export interface CircuitSchematicView {
  setArtifact(artifact: SourceCircuitArtifact, identity: CircuitSchematicIdentity): void;
  clear(message: string): void;
  revealNode(nodeId: string): boolean;
  networkParticipants(networkNodeId: string, page: number): CircuitCatalogParticipantPage;
  sourceOrigins(
    text: string,
    fileId: SourceFileId,
    selection: SourceEditorSelection,
  ): SourceSchematicOriginLookup;
  currentIdentity(): CircuitSchematicIdentity | undefined;
  currentPage(): CircuitSchematicPage;
  selectedNode(): SchematicNode | undefined;
}

export type CircuitSchematicSelectionReason = 'explicit' | 'refresh' | 'clear';

/** Accessible SVG presentation for a bounded detached scene. */
export function createCircuitSchematicView(
  host: HTMLElement,
  onSelection: (node: SchematicNode | undefined, reason: CircuitSchematicSelectionReason) => void,
): CircuitSchematicView {
  const header = htmlElement('div', 'schematic-header');
  const headerCopy = htmlElement('div');
  const kicker = htmlElement('p', 'section-kicker');
  kicker.textContent = 'Live workspace · read only';
  const title = htmlElement('h2');
  title.textContent = 'Circuit schematic';
  const description = htmlElement('p', 'schematic-description');
  description.textContent =
    'Logical networks are junctions. Explicit circuit and copper wires are physical edges; geometry does not prove Factorio reach.';
  headerCopy.append(kicker, title, description);
  const fitButton = actionButton('Fit', 'fit');
  const zoomOutButton = actionButton('−', 'zoom-out');
  zoomOutButton.setAttribute('aria-label', 'Zoom out');
  const zoomInButton = actionButton('+', 'zoom-in');
  zoomInButton.setAttribute('aria-label', 'Zoom in');
  const zoomControls = htmlElement('div', 'schematic-zoom-controls');
  const focusButton = actionButton('Focus selected device', 'focus-selected');
  focusButton.disabled = true;
  const exitFocusButton = actionButton('Show device page', 'focus-exit');
  exitFocusButton.hidden = true;
  zoomControls.append(focusButton, exitFocusButton, fitButton, zoomOutButton, zoomInButton);
  header.append(headerCopy, zoomControls);

  const status = htmlElement('output', 'schematic-status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = 'Waiting for a concrete workspace compilation.';

  const controls = htmlElement('div', 'schematic-pages');
  const pageGroups: Record<
    'devices' | 'networks' | 'incidences' | 'wires',
    {
      readonly label: string;
      readonly previous: HTMLButtonElement;
      readonly next: HTMLButtonElement;
      readonly output: HTMLOutputElement;
    }
  > = {
    devices: {
      label: 'Devices',
      previous: actionButton('Previous', 'devices-prev'),
      next: actionButton('Next', 'devices-next'),
      output: htmlElement('output'),
    },
    networks: {
      label: 'Networks',
      previous: actionButton('Previous', 'networks-prev'),
      next: actionButton('Next', 'networks-next'),
      output: htmlElement('output'),
    },
    incidences: {
      label: 'Ports',
      previous: actionButton('Previous', 'incidences-prev'),
      next: actionButton('Next', 'incidences-next'),
      output: htmlElement('output'),
    },
    wires: {
      label: 'Physical wires',
      previous: actionButton('Previous', 'wires-prev'),
      next: actionButton('Next', 'wires-next'),
      output: htmlElement('output'),
    },
  };
  for (const group of Object.values(pageGroups)) {
    const item = htmlElement('div', 'schematic-page-group');
    const label = htmlElement('span');
    label.textContent = group.label;
    group.output.setAttribute('aria-live', 'polite');
    item.append(label, group.previous, group.output, group.next);
    controls.append(item);
  }

  const catalog = htmlElement('section', 'schematic-catalog');
  catalog.setAttribute('aria-label', 'Search devices and networks');
  const catalogHeading = htmlElement('h3');
  catalogHeading.textContent = 'Find topology';
  const catalogControls = htmlElement('div', 'schematic-catalog-controls');
  const categoryButtons = new Map<CircuitCatalogCategory, HTMLButtonElement>();
  for (const [category, label] of [
    ['device', 'Devices'],
    ['network', 'Networks'],
  ] as const) {
    const button = actionButton(label, `catalog-${category}`);
    button.setAttribute('aria-pressed', String(category === 'device'));
    categoryButtons.set(category, button);
    catalogControls.append(button);
  }
  const searchLabel = htmlElement('label');
  searchLabel.textContent = 'Search';
  const searchInput = htmlElement('input');
  searchInput.type = 'search';
  searchInput.setAttribute('aria-label', 'Search devices and networks');
  searchLabel.append(searchInput);
  const kindLabel = htmlElement('label');
  kindLabel.textContent = 'Kind';
  const kindSelect = htmlElement('select');
  kindSelect.setAttribute('aria-label', 'Filter by device kind');
  for (const [value, label] of [
    ['all', 'Any kind'],
    ['entity', 'Entity'],
    ['arithmetic', 'Arithmetic'],
    ['constant', 'Constant'],
    ['decider', 'Decider'],
    ['selector', 'Selector'],
  ] as const) {
    const option = htmlElement('option');
    option.value = value;
    option.textContent = label;
    kindSelect.append(option);
  }
  kindSelect.value = 'all';
  kindLabel.append(kindSelect);
  const colorLabel = htmlElement('label');
  colorLabel.textContent = 'Color';
  const colorSelect = htmlElement('select');
  colorSelect.setAttribute('aria-label', 'Filter by network color');
  for (const [value, label] of [
    ['all', 'Any color'],
    ['red', 'Red'],
    ['green', 'Green'],
  ] as const) {
    const option = htmlElement('option');
    option.value = value;
    option.textContent = label;
    colorSelect.append(option);
  }
  colorSelect.value = 'all';
  colorLabel.append(colorSelect);
  catalogControls.append(searchLabel, kindLabel, colorLabel);
  const catalogStatus = htmlElement('output', 'schematic-catalog-status');
  catalogStatus.setAttribute('aria-live', 'polite');
  const catalogRows = htmlElement('ul', 'schematic-catalog-rows');
  const catalogPaging = htmlElement('div', 'schematic-catalog-paging');
  const catalogPrevious = actionButton('Previous results', 'catalog-prev');
  const catalogPageStatus = htmlElement('output');
  const catalogNext = actionButton('Next results', 'catalog-next');
  catalogPaging.append(catalogPrevious, catalogPageStatus, catalogNext);
  catalog.append(catalogHeading, catalogControls, catalogStatus, catalogRows, catalogPaging);

  const legend = htmlElement('div', 'schematic-legend');
  legend.setAttribute('aria-label', 'Schematic legend');
  for (const [className, labelText] of [
    ['schematic-legend-red', 'Red network incidence'],
    ['schematic-legend-green', 'Green network incidence'],
    ['schematic-legend-mandatory', 'Mandatory circuit wire'],
    ['schematic-legend-copper', 'Copper wire'],
    ['schematic-legend-clipped', 'Endpoint outside this page or unavailable'],
  ] as const) {
    const item = htmlElement('span', 'schematic-legend-item');
    const mark = htmlElement('i', className);
    mark.setAttribute('aria-hidden', 'true');
    const label = htmlElement('span');
    label.textContent = labelText;
    item.append(mark, label);
    legend.append(item);
  }

  const viewport = htmlElement('div', 'schematic-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Scrollable circuit schematic');
  const svg = svgElement('svg');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', 'Live workspace circuit topology');
  svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
  viewport.append(svg);
  const edgeDetails = htmlElement('details', 'schematic-connection-details');
  const edgeSummary = htmlElement('summary');
  edgeSummary.textContent = 'Connections on this page';
  const edgeList = htmlElement('ul', 'schematic-connection-list');
  edgeDetails.append(edgeSummary, edgeList);
  host.replaceChildren(header, status, controls, catalog, legend, viewport, edgeDetails);

  let artifact: SourceCircuitArtifact | undefined;
  let identity: CircuitSchematicIdentity | undefined;
  let scene: CircuitSchematicScene | undefined;
  let page: CircuitSchematicPage = { ...INITIAL_PAGE };
  let selectedId: string | undefined;
  let zoom = 1;
  let selected: SchematicNode | undefined;
  let nodeElements = new Map<string, SVGGElement>();
  let catalogEntries: readonly CircuitCatalogEntry[] = [];
  let catalogCategory: CircuitCatalogCategory = 'device';
  let catalogPage = 0;

  const renderCatalog = (): void => {
    const model = queryCircuitSchematicCatalog(catalogEntries, {
      category: catalogCategory,
      text: searchInput.value,
      kind: kindSelect.value as CircuitCatalogDeviceKind | 'all',
      color: colorSelect.value as 'red' | 'green' | 'all',
      page: catalogPage,
    });
    catalogPage = model.page;
    catalogRows.replaceChildren();
    catalogStatus.textContent =
      artifact === undefined
        ? 'Catalog is unavailable until the current workspace compiles.'
        : `${model.matching} matching of ${model.total} ${catalogCategory === 'device' ? 'devices' : 'networks'}.`;
    catalogPageStatus.textContent =
      model.pageCount === 0 ? '0 of 0' : `${model.page + 1} of ${model.pageCount}`;
    catalogPrevious.disabled = model.page <= 0;
    catalogNext.disabled = model.page + 1 >= model.pageCount;
    for (const entry of model.entries) {
      const item = htmlElement('li');
      const row = htmlElement('div', 'schematic-catalog-row');
      const choose = htmlElement('button');
      choose.type = 'button';
      choose.dataset.catalogNodeId = entry.nodeId;
      choose.setAttribute('aria-label', `Reveal ${entry.kind}: ${entry.label}`);
      choose.textContent = boundedLabel(entry.label);
      choose.title = entry.label;
      choose.addEventListener('click', () => revealNode(entry.nodeId));
      row.append(choose);
      const details = htmlElement('details');
      const summary = htmlElement('summary');
      summary.textContent = 'Details';
      const fields = htmlElement('dl', 'schematic-catalog-details');
      const appendCatalogField = (label: string, value: string): void => {
        const term = htmlElement('dt');
        term.textContent = label;
        const description = htmlElement('dd');
        description.textContent = value;
        fields.append(term, description);
      };
      appendCatalogField('Full label', entry.label);
      appendCatalogField('Identity', entry.id);
      appendCatalogField('Kind', entry.kind);
      if (entry.colors.length > 0) appendCatalogField('Network colors', entry.colors.join(', '));
      if (entry.facetKinds.length > 0)
        appendCatalogField('Producer facets', entry.facetKinds.join(', '));
      if (entry.aliases.length > 0)
        appendCatalogField('Resolved aliases', entry.aliases.join(', '));
      const origins = entry.originRecords.flatMap(({ context, source, instancePath }) => [
        `${context}${source === undefined ? '' : ` · ${source.fileId}:${source.start}-${source.end}`}`,
        ...(instancePath.length === 0 ? [] : [`Instance path · ${instancePath.join(' → ')}`]),
      ]);
      if (origins.length > 0) appendCatalogField('Recorded origin', origins.join(' · '));
      details.append(summary, fields);
      row.append(details);
      item.append(row);
      catalogRows.append(item);
    }
    if (model.entries.length === 0) {
      const empty = htmlElement('li');
      empty.textContent =
        artifact === undefined ? 'No compiled topology is available.' : 'No matching objects.';
      catalogRows.append(empty);
    }
  };

  const resetCatalogPage = (): void => {
    catalogPage = 0;
    renderCatalog();
  };

  for (const [category, button] of categoryButtons) {
    button.addEventListener('click', () => {
      catalogCategory = category;
      for (const [candidate, tab] of categoryButtons)
        tab.setAttribute('aria-pressed', String(candidate === category));
      kindSelect.value = 'all';
      kindSelect.disabled = category === 'network';
      resetCatalogPage();
    });
  }
  searchInput.addEventListener('input', resetCatalogPage);
  kindSelect.addEventListener('change', resetCatalogPage);
  colorSelect.addEventListener('change', resetCatalogPage);
  catalogPrevious.addEventListener('click', () => {
    catalogPage = Math.max(0, catalogPage - 1);
    renderCatalog();
  });
  catalogNext.addEventListener('click', () => {
    catalogPage += 1;
    renderCatalog();
  });

  const paint = (
    notifySelection = false,
    selectionReason: CircuitSchematicSelectionReason = 'refresh',
  ): void => {
    if (artifact === undefined) return;
    scene = buildCircuitSchematicScene(artifact, page);
    exitFocusButton.hidden = scene.focusedDeviceId === undefined;
    const layout = layoutCircuitSchematic(scene.nodes, scene.edges);
    const positions = new Map(layout.nodes.map((item) => [item.node.id, item]));
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    svg.setAttribute('width', `${layout.width * zoom}px`);
    svg.setAttribute('height', `${layout.height * zoom}px`);
    svg.replaceChildren();
    nodeElements = new Map();

    const defs = svgElement('defs');
    for (const color of ['neutral', 'red', 'green'] as const) {
      const marker = svgElement('marker');
      marker.setAttribute('id', `schematic-arrow-${color}`);
      marker.setAttribute('viewBox', '0 0 8 8');
      marker.setAttribute('refX', '7');
      marker.setAttribute('refY', '4');
      marker.setAttribute('markerWidth', '7');
      marker.setAttribute('markerHeight', '7');
      marker.setAttribute('orient', 'auto-start-reverse');
      const arrow = svgElement('path');
      arrow.setAttribute('d', 'M 0 0 L 8 4 L 0 8 z');
      arrow.setAttribute(
        'fill',
        color === 'red' ? '#d76c58' : color === 'green' ? '#63ad76' : '#a5b5a8',
      );
      marker.append(arrow);
      defs.append(marker);
    }
    svg.append(defs);

    const edgeLayer = svgElement('g');
    edgeLayer.setAttribute('aria-hidden', 'true');
    for (const positioned of layout.edges) {
      const path = svgElement('path');
      path.setAttribute('d', edgePath(positioned));
      path.setAttribute('class', edgeClass(positioned.edge));
      path.dataset.edgeId = positioned.edge.id;
      if (positioned.edge.kind === 'network-incidence') {
        const direction = positioned.edge.direction ?? '';
        const marker = `url(#schematic-arrow-${positioned.edge.color ?? 'neutral'})`;
        if (direction.includes('input')) path.setAttribute('marker-start', marker);
        if (direction.includes('output')) path.setAttribute('marker-end', marker);
      }
      const titleElement = svgElement('title');
      const from = positioned.edge.from;
      const to = positioned.edge.to;
      titleElement.textContent = boundedLabel(
        `${from.label} · ${positioned.edge.detail ?? from.nativeConnectorId ?? ''} to ${to.label} · ${to.nativeConnectorId ?? ''}`,
      );
      path.append(titleElement);
      edgeLayer.append(path);
      for (const endpoint of [from, to]) {
        if (endpoint.nodeId !== undefined) continue;
        const marker = svgElement('circle');
        const point = endpoint === from ? positioned.from : positioned.to;
        marker.setAttribute('cx', String(point.x));
        marker.setAttribute('cy', String(point.y));
        marker.setAttribute('r', '5');
        marker.setAttribute('class', 'schematic-clipped-endpoint');
        edgeLayer.append(marker);
      }
    }
    svg.append(edgeLayer);

    const nodeLayer = svgElement('g');
    for (const positioned of layout.nodes) {
      const node = positioned.node;
      const group = svgElement('g');
      group.setAttribute(
        'class',
        `schematic-node schematic-node-${node.kind}${selectedId === node.id ? ' is-selected' : ''}`,
      );
      group.setAttribute('role', 'button');
      group.setAttribute('tabindex', '0');
      group.setAttribute('aria-pressed', String(selectedId === node.id));
      group.setAttribute(
        'aria-label',
        `${node.kind}: ${node.label}${node.networkColor === undefined ? '' : `, ${node.networkColor} network`}`,
      );
      group.dataset.nodeId = node.id;
      group.addEventListener('click', () => select(node));
      group.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        select(node);
      });
      const x = positioned.point.x - positioned.width / 2;
      const y = positioned.point.y - positioned.height / 2;
      if (node.kind === 'network') {
        const circle = svgElement('circle');
        circle.setAttribute('cx', String(positioned.point.x));
        circle.setAttribute('cy', String(positioned.point.y));
        circle.setAttribute('r', '21');
        circle.setAttribute(
          'class',
          `schematic-network-junction schematic-${node.networkColor ?? 'unknown'}`,
        );
        group.append(circle);
        const colorText = svgElement('text');
        colorText.setAttribute('x', String(positioned.point.x));
        colorText.setAttribute('y', String(positioned.point.y + 5));
        colorText.setAttribute('text-anchor', 'middle');
        colorText.textContent = node.networkColor?.toUpperCase() ?? '?';
        group.append(colorText);
        const label = svgElement('text');
        label.setAttribute('x', String(positioned.point.x + 31));
        label.setAttribute('y', String(positioned.point.y + 5));
        label.textContent = node.label;
        group.append(label);
      } else {
        const rect = svgElement('rect');
        rect.setAttribute('x', String(x));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', String(positioned.width));
        rect.setAttribute('height', String(positioned.height));
        rect.setAttribute('rx', '8');
        rect.setAttribute('class', 'schematic-device-box');
        group.append(rect);
        const label = svgElement('text');
        label.setAttribute('x', String(x + 12));
        label.setAttribute('y', String(y + 22));
        label.textContent = node.label;
        group.append(label);
        const subtitle = svgElement('text');
        subtitle.setAttribute('x', String(x + 12));
        subtitle.setAttribute('y', String(y + 42));
        subtitle.setAttribute('class', 'schematic-node-subtitle');
        subtitle.textContent = node.subtitle;
        group.append(subtitle);
      }
      const titleElement = svgElement('title');
      titleElement.textContent = `${node.kind}: ${node.label}; ${node.subtitle}`;
      group.append(titleElement);
      nodeLayer.append(group);
      nodeElements.set(node.id, group);
    }
    svg.append(nodeLayer);

    edgeList.replaceChildren();
    if (scene.edges.length === 0) {
      const empty = htmlElement('li');
      empty.textContent = 'No connection entries on this page.';
      edgeList.append(empty);
    } else {
      for (const edge of scene.edges) {
        const item = htmlElement('li');
        const kind =
          edge.kind === 'network-incidence'
            ? 'Network incidence'
            : edge.kind === 'mandatory-circuit-wire'
              ? 'Mandatory circuit wire'
              : 'Copper wire';
        item.textContent = boundedLabel(
          `${kind}: ${edge.from.label}${edge.from.nativeConnectorId === undefined ? '' : ` · ${edge.from.nativeConnectorId}`} → ${edge.to.label}${edge.to.nativeConnectorId === undefined ? '' : ` · ${edge.to.nativeConnectorId}`}${edge.detail === undefined ? '' : ` · ${edge.detail}`}`,
          240,
        );
        edgeList.append(item);
      }
    }
    edgeSummary.textContent = `Connections on this page (${scene.edges.length})`;

    const maxDevices = pageMaximum(scene.deviceCount, CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage);
    const maxNetworks = pageMaximum(scene.networkCount, CIRCUIT_SCHEMATIC_LIMITS.networksPerPage);
    const maxIncidences = pageMaximum(
      scene.incidenceCount,
      CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage,
    );
    const maxWires = pageMaximum(scene.wireCount, CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage);
    const range = (index: number, size: number, total: number): string =>
      total === 0
        ? '0 of 0'
        : `${index * size + 1}–${Math.min(total, (index + 1) * size)} of ${total}`;
    pageGroups.devices.output.textContent =
      scene.focusedDeviceId === undefined
        ? range(page.devices, CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage, scene.deviceCount)
        : `Focus · ${scene.nodes.find((node) => node.kind !== 'network')?.label ?? 'device'}`;
    pageGroups.networks.output.textContent = range(
      page.networks,
      CIRCUIT_SCHEMATIC_LIMITS.networksPerPage,
      scene.networkCount,
    );
    pageGroups.incidences.output.textContent = range(
      page.incidences,
      CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage,
      scene.incidenceCount,
    );
    pageGroups.wires.output.textContent = range(
      page.wires,
      CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage,
      scene.wireCount,
    );
    pageGroups.devices.previous.disabled = page.devices <= 0;
    pageGroups.devices.next.disabled = page.devices >= maxDevices;
    pageGroups.networks.previous.disabled = page.networks <= 0;
    pageGroups.networks.next.disabled = page.networks >= maxNetworks;
    pageGroups.incidences.previous.disabled = page.incidences <= 0;
    pageGroups.incidences.next.disabled = page.incidences >= maxIncidences;
    pageGroups.wires.previous.disabled = page.wires <= 0;
    pageGroups.wires.next.disabled = page.wires >= maxWires;
    const omitted = scene.omittedIncidences;
    status.textContent = `${scene.focusedDeviceId === undefined ? `${scene.deviceCount} devices` : 'Focused device neighborhood'} · ${scene.networkCount} networks · ${scene.incidenceCount} port entries (up to ${CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage} per page)${omitted > 0 ? ` · ${omitted} additional entries omitted by view sampling limits` : ''} · ${scene.wireCount} physical wires${scene.omittedWireCount > 0 ? ' across pages' : ''}.`;
    const hadSelection = selectedId !== undefined;
    const selectedPosition = selectedId === undefined ? undefined : positions.get(selectedId);
    if (selectedPosition === undefined) {
      selectedId = undefined;
      selected = undefined;
    } else {
      selected = selectedPosition.node;
    }
    focusButton.disabled = selected === undefined || selected.kind === 'network';
    if ((notifySelection && selected !== undefined) || (hadSelection && selected === undefined))
      onSelection(selected, selectionReason);
  };

  const select = (node: SchematicNode): void => {
    selectedId = node.id;
    selected = node;
    focusButton.disabled = node.kind === 'network';
    for (const [id, element] of nodeElements) {
      const isSelected = id === node.id;
      element.classList.toggle('is-selected', isSelected);
      element.setAttribute('aria-pressed', String(isSelected));
    }
    onSelection(node, 'explicit');
  };

  const revealNode = (nodeId: string): boolean => {
    const entry = catalogEntries.find((candidate) => candidate.nodeId === nodeId);
    if (entry === undefined || artifact === undefined) return false;
    page = {
      ...withoutFocusedDevice(page),
      ...(entry.category === 'device'
        ? {
            devices: Math.floor(entry.ordinal / CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage),
            incidences: 0,
          }
        : { networks: Math.floor(entry.ordinal / CIRCUIT_SCHEMATIC_LIMITS.networksPerPage) }),
    };
    selectedId = entry.nodeId;
    viewport.scrollTo({ top: 0, left: 0 });
    paint(true, 'explicit');
    return selected?.id === nodeId;
  };

  for (const group of Object.values(pageGroups)) {
    group.previous.addEventListener('click', () => {
      const action = group.previous.dataset.schematicAction;
      if (action?.startsWith('devices'))
        page = withoutFocusedDevice(page, {
          devices: Math.max(0, page.devices - 1),
          incidences: 0,
        });
      else if (action?.startsWith('networks'))
        page = { ...page, networks: Math.max(0, page.networks - 1) };
      else if (action?.startsWith('incidences'))
        page = { ...page, incidences: Math.max(0, page.incidences - 1) };
      else page = { ...page, wires: Math.max(0, page.wires - 1) };
      paint(true);
    });
    group.next.addEventListener('click', () => {
      const action = group.next.dataset.schematicAction;
      if (scene === undefined) return;
      if (action?.startsWith('devices'))
        page = withoutFocusedDevice(page, {
          devices: Math.min(
            pageMaximum(scene.deviceCount, CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage),
            page.devices + 1,
          ),
          incidences: 0,
        });
      else if (action?.startsWith('networks'))
        page = {
          ...page,
          networks: Math.min(
            pageMaximum(scene.networkCount, CIRCUIT_SCHEMATIC_LIMITS.networksPerPage),
            page.networks + 1,
          ),
        };
      else if (action?.startsWith('incidences'))
        page = {
          ...page,
          incidences: Math.min(
            pageMaximum(scene.incidenceCount, CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage),
            page.incidences + 1,
          ),
        };
      else
        page = {
          ...page,
          wires: Math.min(
            pageMaximum(scene.wireCount, CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage),
            page.wires + 1,
          ),
        };
      paint(true);
    });
  }
  focusButton.addEventListener('click', () => {
    if (artifact === undefined || selected === undefined || selected.kind === 'network') return;
    page = { ...page, focusDeviceId: selected.id, incidences: 0 };
    paint(true);
  });
  exitFocusButton.addEventListener('click', () => {
    page = withoutFocusedDevice(page, { incidences: 0 });
    paint(true);
  });
  fitButton.addEventListener('click', () => {
    if (scene !== undefined) {
      const layout = layoutCircuitSchematic(scene.nodes, scene.edges);
      const availableWidth = viewport.clientWidth || layout.width;
      const availableHeight = viewport.clientHeight || 640;
      zoom = Math.max(
        0.25,
        Math.min(1.75, availableWidth / layout.width, availableHeight / layout.height),
      );
    } else {
      zoom = 1;
    }
    viewport.scrollTo({ top: 0, left: 0 });
    paint();
  });
  zoomOutButton.addEventListener('click', () => {
    zoom = Math.max(0.25, Number((zoom - 0.15).toFixed(2)));
    paint();
  });
  zoomInButton.addEventListener('click', () => {
    zoom = Math.min(2, Number((zoom + 0.15).toFixed(2)));
    paint();
  });

  return {
    setArtifact(nextArtifact, nextIdentity) {
      artifact = nextArtifact;
      catalogEntries = buildCircuitSchematicCatalog(nextArtifact);
      catalogPage = 0;
      renderCatalog();
      identity = { ...nextIdentity };
      page = { ...INITIAL_PAGE };
      selectedId = undefined;
      selected = undefined;
      onSelection(undefined, 'clear');
      focusButton.disabled = true;
      zoom = 1;
      status.textContent = 'Building a bounded Live workspace scene…';
      paint();
    },
    clear(message) {
      artifact = undefined;
      catalogEntries = [];
      catalogPage = 0;
      renderCatalog();
      identity = undefined;
      scene = undefined;
      page = { ...INITIAL_PAGE };
      selectedId = undefined;
      selected = undefined;
      onSelection(undefined, 'clear');
      focusButton.disabled = true;
      exitFocusButton.hidden = true;
      zoom = 1;
      svg.replaceChildren();
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '320');
      edgeList.replaceChildren();
      edgeSummary.textContent = 'Connections on this page (0)';
      status.textContent = message;
      for (const group of Object.values(pageGroups)) {
        group.previous.disabled = true;
        group.next.disabled = true;
        group.output.textContent = '0 of 0';
      }
      viewport.scrollTo({ top: 0, left: 0 });
      nodeElements.clear();
    },
    revealNode,
    networkParticipants: (networkNodeId, participantPage) =>
      queryCircuitNetworkParticipants(catalogEntries, networkNodeId, participantPage),
    sourceOrigins: (text, fileId, selection) =>
      querySourceSchematicOrigins(catalogEntries, text, fileId, selection),
    currentIdentity: () => identity,
    currentPage: () => ({ ...page }),
    selectedNode: () => selected,
  };
}
