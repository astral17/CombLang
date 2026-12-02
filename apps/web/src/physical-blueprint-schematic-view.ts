import type { SourceFileId } from '@comblang/shared';
import type { SourceEditorSelection } from './code-editor.js';
import type { CircuitSchematicPage, SchematicNode } from './circuit-schematic-data.js';
import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import {
  buildCircuitSchematicCatalog,
  queryCircuitNetworkParticipants,
  queryCircuitSchematicCatalog,
  type CircuitCatalogCategory,
  type CircuitCatalogEntry,
} from './circuit-schematic-catalog.js';
import { isCircuitSchematicCurrent } from './circuit-schematic-freshness.js';
import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import {
  querySourceSchematicOrigins,
  type SourceSchematicOriginLookup,
} from './source-schematic-navigation.js';
import {
  buildPhysicalBlueprintScene,
  PHYSICAL_SCENE_LIMITS,
  PHYSICAL_DISPLAY_GEOMETRY,
  createPhysicalBlueprintRouteJob,
  type PhysicalBlueprintEdge,
  type PhysicalBlueprintNode,
  type PhysicalBlueprintPort,
  type PhysicalBlueprintRouteJob,
  type PhysicalBlueprintScene,
  type PhysicalBlueprintSceneLayout,
  type PhysicalPoint,
  type PhysicalRect,
} from './blueprint-physical-scene.js';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import type {
  CircuitSchematicSelectionReason,
  CircuitSchematicView,
} from './circuit-schematic-view-contract.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TILE_PIXELS = 64;
const MAX_VISIBLE_NODES = 1800;
const MAX_VISIBLE_EDGES = 4000;
const MAX_EDGE_INDEX_CHECKS = MAX_VISIBLE_EDGES * 4;
const OVERVIEW_GRID_SIDE = 36;
const MAX_WIRE_STROKE_WIDTH_PX = 2.5;
const WIRE_SPACING_RATIO = 0.6;
const TARGET_JUNCTION_RADIUS_PX = 4;
const MAX_JUNCTION_STROKE_WIDTH_PX = 1.2;
const MIN_JUNCTION_STROKE_WIDTH_PX = 0.25;
const INITIAL_PAGE: CircuitSchematicPage = { devices: 0, networks: 0, incidences: 0, wires: 0 };
let nextPhysicalWireCrossingMaskId = 0;

function wireStrokeWidth(pixelsPerDisplayUnit: number): number {
  return Math.min(
    MAX_WIRE_STROKE_WIDTH_PX,
    Math.max(
      1.5,
      PHYSICAL_DISPLAY_GEOMETRY.trackSpacing * pixelsPerDisplayUnit * WIRE_SPACING_RATIO,
    ),
  );
}

function junctionMarkerGeometry(pixelsPerDisplayUnit: number): {
  readonly radius: number;
  readonly strokeWidth: number;
} {
  const wireWidth = wireStrokeWidth(pixelsPerDisplayUnit);
  const radius = Math.min(
    PHYSICAL_DISPLAY_GEOMETRY.trackSpacing * 0.4,
    TARGET_JUNCTION_RADIUS_PX / pixelsPerDisplayUnit,
  );
  return {
    radius,
    strokeWidth: Math.min(
      radius * pixelsPerDisplayUnit * 0.75,
      MAX_JUNCTION_STROKE_WIDTH_PX,
      Math.max(MIN_JUNCTION_STROKE_WIDTH_PX, wireWidth * 0.35),
    ),
  };
}

export interface PhysicalBlueprintRenderCounters {
  readonly visibleNodes: number;
  readonly materializedNodes: number;
  readonly visibleEdges: number;
  readonly materializedEdges: number;
  readonly routesBuilt: number;
  readonly routeWork: number;
  readonly lastRouteSliceWork: number;
  readonly maxRouteSliceWork: number;
  readonly nodeCandidatesChecked: number;
  readonly edgeCandidatesChecked: number;
  readonly unresolvedRoutes: number;
}

export interface PhysicalBlueprintSchematicView extends CircuitSchematicView {
  setPlacementDragTarget(target: PhysicalPlacementDragTarget | undefined): void;
  preserveCameraOnNextArtifact(): void;
  previewArtifact(
    artifact: SourceCircuitArtifact,
    identity: CircuitSchematicIdentity,
    selectedNodeId: string,
  ): boolean;
  clearPreview(): void;
  dispose(): void;
  renderCounters(): PhysicalBlueprintRenderCounters;
}

export interface PhysicalPlacementDragTarget {
  readonly nodeId: string;
  readonly contextKey: string;
  readonly onDrop: (position: PhysicalPoint) => void;
}

export type PhysicalBlueprintRouteJobFactory = (
  scene: PhysicalBlueprintScene,
) => PhysicalBlueprintRouteJob;

interface Camera {
  x: number;
  y: number;
  pixelsPerDisplayUnit: number;
}

interface NativeCameraAnchor {
  readonly center: PhysicalPoint;
  readonly pixelsPerDisplayUnit: number;
}

type PointerGesture =
  | {
      readonly kind: 'camera';
      readonly pointerId: number;
      readonly startX: number;
      readonly startY: number;
      readonly cameraX: number;
      readonly cameraY: number;
    }
  | {
      readonly kind: 'placement';
      readonly pointerId: number;
      readonly nodeId: string;
      readonly contextKey: string;
      readonly startX: number;
      readonly startY: number;
      readonly grabOffset: PhysicalPoint;
      readonly acceptedPosition: PhysicalPoint;
      moved: boolean;
      requestedPosition: PhysicalPoint;
    };

const PLACEMENT_DRAG_THRESHOLD_PX = 4;

function html<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== undefined) element.className = className;
  return element;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
}

function intersects(a: PhysicalRect, b: PhysicalRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function edgeBounds(
  edge: PhysicalBlueprintEdge,
  nodes: ReadonlyMap<number, PhysicalBlueprintNode>,
): PhysicalRect | undefined {
  const from = nodes.get(edge.from.entityNumber);
  const to = nodes.get(edge.to.entityNumber);
  if (from === undefined || to === undefined) return undefined;
  const margin = PHYSICAL_SCENE_LIMITS.routeClearanceTiles + 3;
  return {
    left: Math.min(from.displayRect.left, to.displayRect.left) - margin,
    top: Math.min(from.displayRect.top, to.displayRect.top) - margin,
    right: Math.max(from.displayRect.right, to.displayRect.right) + margin,
    bottom: Math.max(from.displayRect.bottom, to.displayRect.bottom) + margin,
  };
}

function evenSample<T>(items: readonly T[], limit: number): readonly T[] {
  if (items.length <= limit) return items;
  if (limit <= 1) return items.slice(0, limit);
  return Array.from(
    { length: limit },
    (_, index) => items[Math.floor((index * (items.length - 1)) / (limit - 1))]!,
  );
}

function emptyPhysicalLayout(
  scene: PhysicalBlueprintScene,
  failed: boolean,
): PhysicalBlueprintSceneLayout {
  const routes = failed
    ? scene.edges.map((edge) => ({
        edgeId: edge.id,
        approximateAnchors: true as const,
        unresolvedReason: 'presentation-failed' as const,
        work: 0,
      }))
    : [];
  return {
    routes,
    junctions: [],
    crossings: [],
    bounds: scene.bounds,
    metrics: {
      contactEndpointsScanned: scene.metrics.contactEndpointsScanned,
      routeWork: 0,
      routedEdges: 0,
      unresolvedEdges: failed ? scene.edges.length : 0,
      foreignOverlaps: 0,
      obstacleIndexChecks: 0,
      candidateObstacleChecks: 0,
      obstacleChecks: 0,
      reservationChecks: 0,
      routeCandidates: 0,
      searchExpansions: 0,
      packingWork: 0,
      junctionWork: 0,
      packingVariables: 0,
      packingConstraints: 0,
      repairRounds: 0,
      crossingWork: 0,
    },
  };
}

class ViewportNodeIndex {
  readonly #buckets = new Map<string, PhysicalBlueprintNode[]>();
  readonly #overview: readonly PhysicalBlueprintNode[];
  readonly #size = PHYSICAL_SCENE_LIMITS.gridCellTiles;

  constructor(nodes: readonly PhysicalBlueprintNode[]) {
    const bounds = nodes.reduce<PhysicalRect>(
      (current, node) => ({
        left: Math.min(current.left, node.displayRect.left),
        top: Math.min(current.top, node.displayRect.top),
        right: Math.max(current.right, node.displayRect.right),
        bottom: Math.max(current.bottom, node.displayRect.bottom),
      }),
      nodes[0]?.displayRect ?? { left: 0, top: 0, right: 1, bottom: 1 },
    );
    const width = Math.max(1, bounds.right - bounds.left);
    const height = Math.max(1, bounds.bottom - bounds.top);
    const cells = new Map<string, PhysicalBlueprintNode>();
    for (const node of nodes) {
      const x = Math.min(
        OVERVIEW_GRID_SIDE - 1,
        Math.floor(((node.displayPosition.x - bounds.left) / width) * OVERVIEW_GRID_SIDE),
      );
      const y = Math.min(
        OVERVIEW_GRID_SIDE - 1,
        Math.floor(((node.displayPosition.y - bounds.top) / height) * OVERVIEW_GRID_SIDE),
      );
      const key = `${x}:${y}`;
      if (!cells.has(key)) cells.set(key, node);
    }
    const extremes = [
      nodes[0],
      nodes.at(-1),
      nodes.reduce<PhysicalBlueprintNode | undefined>(
        (best, node) =>
          best === undefined || node.displayRect.left < best.displayRect.left ? node : best,
        undefined,
      ),
      nodes.reduce<PhysicalBlueprintNode | undefined>(
        (best, node) =>
          best === undefined || node.displayRect.right > best.displayRect.right ? node : best,
        undefined,
      ),
      nodes.reduce<PhysicalBlueprintNode | undefined>(
        (best, node) =>
          best === undefined || node.displayRect.top < best.displayRect.top ? node : best,
        undefined,
      ),
      nodes.reduce<PhysicalBlueprintNode | undefined>(
        (best, node) =>
          best === undefined || node.displayRect.bottom > best.displayRect.bottom ? node : best,
        undefined,
      ),
    ];
    for (const node of extremes) if (node !== undefined) cells.set(`extreme:${node.id}`, node);
    this.#overview = [...cells.values()].slice(0, MAX_VISIBLE_NODES);
    for (const node of nodes) {
      const minX = Math.floor(node.displayRect.left / this.#size);
      const maxX = Math.floor(node.displayRect.right / this.#size);
      const minY = Math.floor(node.displayRect.top / this.#size);
      const maxY = Math.floor(node.displayRect.bottom / this.#size);
      for (let x = minX; x <= maxX; x += 1) {
        for (let y = minY; y <= maxY; y += 1) {
          const key = `${x}:${y}`;
          const bucket = this.#buckets.get(key) ?? [];
          bucket.push(node);
          this.#buckets.set(key, bucket);
        }
      }
    }
  }

  query(bounds: PhysicalRect): {
    readonly nodes: readonly PhysicalBlueprintNode[];
    readonly truncated: boolean;
    readonly examined: number;
  } {
    const minX = Math.floor(bounds.left / this.#size);
    const maxX = Math.floor(bounds.right / this.#size);
    const minY = Math.floor(bounds.top / this.#size);
    const maxY = Math.floor(bounds.bottom / this.#size);
    const cells = (maxX - minX + 1) * (maxY - minY + 1);
    if (cells > PHYSICAL_SCENE_LIMITS.localCells) return this.queryOverview(bounds);
    const found = new Map<number, PhysicalBlueprintNode>();
    let examined = 0;
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        for (const node of this.#buckets.get(`${x}:${y}`) ?? []) {
          examined += 1;
          if (!intersects(node.displayRect, bounds)) continue;
          found.set(node.entityNumber, node);
          if (found.size > MAX_VISIBLE_NODES) return this.queryOverview(bounds);
        }
      }
    }
    return { nodes: [...found.values()], truncated: false, examined };
  }

  private queryOverview(bounds: PhysicalRect) {
    return {
      nodes: this.#overview.filter((node) => intersects(node.displayRect, bounds)),
      truncated: true,
      examined: this.#overview.length,
    };
  }
}

class ViewportEdgeIndex {
  readonly #buckets = new Map<string, PhysicalBlueprintEdge[]>();
  readonly #longEdges: PhysicalBlueprintEdge[] = [];
  readonly #boundsById = new Map<string, PhysicalRect>();
  readonly #overview: readonly PhysicalBlueprintEdge[];
  readonly #size = PHYSICAL_SCENE_LIMITS.gridCellTiles;

  constructor(
    edges: readonly PhysicalBlueprintEdge[],
    nodes: ReadonlyMap<number, PhysicalBlueprintNode>,
    routes: readonly { readonly edgeId: string; readonly bounds?: PhysicalRect }[] = [],
  ) {
    const routeBounds = new Map(
      routes.flatMap((route) =>
        route.bounds === undefined ? [] : [[route.edgeId, route.bounds] as const],
      ),
    );
    const rows = edges.flatMap((edge) => {
      const endpoints = edgeBounds(edge, nodes);
      if (endpoints === undefined) return [];
      const routed = routeBounds.get(edge.id);
      const bounds =
        routed === undefined
          ? endpoints
          : {
              left: Math.min(endpoints.left, routed.left),
              top: Math.min(endpoints.top, routed.top),
              right: Math.max(endpoints.right, routed.right),
              bottom: Math.max(endpoints.bottom, routed.bottom),
            };
      this.#boundsById.set(edge.id, bounds);
      return [{ edge, bounds }];
    });
    const extremes = [
      rows.reduce<(typeof rows)[number] | undefined>(
        (best, row) => (best === undefined || row.bounds.left < best.bounds.left ? row : best),
        undefined,
      ),
      rows.reduce<(typeof rows)[number] | undefined>(
        (best, row) => (best === undefined || row.bounds.right > best.bounds.right ? row : best),
        undefined,
      ),
      rows.reduce<(typeof rows)[number] | undefined>(
        (best, row) => (best === undefined || row.bounds.top < best.bounds.top ? row : best),
        undefined,
      ),
      rows.reduce<(typeof rows)[number] | undefined>(
        (best, row) => (best === undefined || row.bounds.bottom > best.bounds.bottom ? row : best),
        undefined,
      ),
    ].filter((row): row is (typeof rows)[number] => row !== undefined);
    const overview = new Map(extremes.map((row) => [row.edge.id, row.edge]));
    const sampleLimit = Math.max(0, MAX_VISIBLE_EDGES - overview.size);
    for (const edge of evenSample(
      rows.map(({ edge }) => edge),
      sampleLimit,
    ))
      if (overview.size < MAX_VISIBLE_EDGES) overview.set(edge.id, edge);
    this.#overview = [...overview.values()];

    for (const { edge, bounds } of rows) {
      const minX = Math.floor(bounds.left / this.#size);
      const maxX = Math.floor(bounds.right / this.#size);
      const minY = Math.floor(bounds.top / this.#size);
      const maxY = Math.floor(bounds.bottom / this.#size);
      const cells = (maxX - minX + 1) * (maxY - minY + 1);
      if (cells > PHYSICAL_SCENE_LIMITS.localCells) {
        this.#longEdges.push(edge);
        continue;
      }
      for (let x = minX; x <= maxX; x += 1) {
        for (let y = minY; y <= maxY; y += 1) {
          const key = `${x}:${y}`;
          const bucket = this.#buckets.get(key) ?? [];
          bucket.push(edge);
          this.#buckets.set(key, bucket);
        }
      }
    }
  }

  query(bounds: PhysicalRect): {
    readonly edges: readonly PhysicalBlueprintEdge[];
    readonly checked: number;
    readonly truncated: boolean;
  } {
    const minX = Math.floor(bounds.left / this.#size);
    const maxX = Math.floor(bounds.right / this.#size);
    const minY = Math.floor(bounds.top / this.#size);
    const maxY = Math.floor(bounds.bottom / this.#size);
    const cells = (maxX - minX + 1) * (maxY - minY + 1);
    if (cells > PHYSICAL_SCENE_LIMITS.localCells) return this.queryOverview(bounds);
    const found = new Map<string, PhysicalBlueprintEdge>();
    let checked = 0;
    const consider = (edge: PhysicalBlueprintEdge): boolean => {
      checked += 1;
      if (checked > MAX_EDGE_INDEX_CHECKS) return false;
      const edgeBounds = this.#boundsById.get(edge.id);
      if (edgeBounds !== undefined && intersects(edgeBounds, bounds)) found.set(edge.id, edge);
      return found.size <= MAX_VISIBLE_EDGES;
    };
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        for (const edge of this.#buckets.get(`${x}:${y}`) ?? [])
          if (!consider(edge)) return this.queryOverview(bounds, checked);
      }
    }
    for (const edge of this.#longEdges)
      if (!consider(edge)) return this.queryOverview(bounds, checked);
    return { edges: [...found.values()], checked, truncated: false };
  }

  candidateBounds(edgeId: string): PhysicalRect | undefined {
    return this.#boundsById.get(edgeId);
  }

  private queryOverview(bounds: PhysicalRect, previousChecks = 0) {
    const edges = this.#overview.filter((edge) => {
      const candidateBounds = this.#boundsById.get(edge.id);
      return candidateBounds !== undefined && intersects(candidateBounds, bounds);
    });
    return {
      edges,
      checked: previousChecks + this.#overview.length,
      truncated: true,
    };
  }
}

function physicalPath(points: readonly PhysicalPoint[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

function pathBounds(points: readonly PhysicalPoint[]): PhysicalRect {
  const first = points[0] ?? { x: 0, y: 0 };
  return points.reduce<PhysicalRect>(
    (bounds, point) => ({
      left: Math.min(bounds.left, point.x),
      top: Math.min(bounds.top, point.y),
      right: Math.max(bounds.right, point.x),
      bottom: Math.max(bounds.bottom, point.y),
    }),
    { left: first.x, top: first.y, right: first.x, bottom: first.y },
  );
}

function visibleWorld(camera: Camera, width: number, height: number): PhysicalRect {
  const worldWidth = width / camera.pixelsPerDisplayUnit;
  const worldHeight = height / camera.pixelsPerDisplayUnit;
  return {
    left: camera.x - worldWidth / 2,
    top: camera.y - worldHeight / 2,
    right: camera.x + worldWidth / 2,
    bottom: camera.y + worldHeight / 2,
  };
}

function isCameraControlTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return (
    element?.closest?.(
      'button, input, textarea, select, summary, a, [contenteditable="true"], .physical-schematic-popover, .physical-schematic-toolbar',
    ) != null
  );
}

function resolveSemanticNode(
  artifact: SourceCircuitArtifact,
  entry: CircuitCatalogEntry,
): SchematicNode | undefined {
  if (entry.category === 'device') {
    const scene = buildCircuitSchematicScene(artifact, {
      ...INITIAL_PAGE,
      focusDeviceId: entry.nodeId,
    });
    return scene.nodes.find((node) => node.id === entry.nodeId);
  }
  const page: CircuitSchematicPage = {
    ...INITIAL_PAGE,
    networks: Math.floor(entry.ordinal / 24),
  };
  return buildCircuitSchematicScene(artifact, page).nodes.find((node) => node.id === entry.nodeId);
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function signalLabel(value: unknown): string | undefined {
  const signal = objectValue(value);
  return typeof signal?.name === 'string' ? signal.name : undefined;
}

function operandLabel(
  source: Record<string, unknown>,
  signalKey: string,
  constantKey: string,
): string | undefined {
  const signal = signalLabel(source[signalKey]);
  if (signal !== undefined) return signal;
  const constant = source[constantKey];
  return typeof constant === 'number' && Number.isFinite(constant) ? String(constant) : undefined;
}

function controlBehaviorSummary(entityName: string, value: unknown): string | undefined {
  const behavior = objectValue(value);
  if (behavior === undefined) return undefined;
  const arithmetic = objectValue(behavior.arithmetic_conditions);
  if (arithmetic !== undefined) {
    const first = operandLabel(arithmetic, 'first_signal', 'first_constant');
    const second = operandLabel(arithmetic, 'second_signal', 'second_constant');
    const operation = typeof arithmetic.operation === 'string' ? arithmetic.operation : undefined;
    const output = signalLabel(arithmetic.output_signal);
    if (first !== undefined && second !== undefined && operation !== undefined)
      return `${first} ${operation} ${second}${output === undefined ? '' : ` → ${output}`}`;
    return 'Arithmetic configured';
  }
  const decider = objectValue(behavior.decider_conditions);
  if (decider !== undefined) {
    const conditions = Array.isArray(decider.conditions) ? decider.conditions : [];
    const outputs = Array.isArray(decider.outputs) ? decider.outputs : [];
    const first = objectValue(conditions[0]);
    if (first !== undefined) {
      const left = operandLabel(first, 'first_signal', 'constant');
      const right = operandLabel(first, 'second_signal', 'constant');
      const comparator =
        typeof first.comparator === 'string'
          ? first.comparator
          : typeof first.compare_type === 'string'
            ? first.compare_type
            : undefined;
      const output = objectValue(outputs[0]);
      const outputName = signalLabel(output?.signal);
      if (left !== undefined && right !== undefined && comparator !== undefined)
        return `if ${left} ${comparator} ${right}${outputName === undefined ? '' : ` → ${outputName}`}`;
    }
    return `${conditions.length} condition${conditions.length === 1 ? '' : 's'} · ${outputs.length} output${outputs.length === 1 ? '' : 's'}`;
  }
  const sections = objectValue(behavior.sections);
  if (sections !== undefined) {
    const rows = Array.isArray(sections.sections) ? sections.sections : [];
    const count = rows.reduce((total, row) => {
      const section = objectValue(row);
      return total + (Array.isArray(section?.filters) ? section.filters.length : 0);
    }, 0);
    return `${count} signal${count === 1 ? '' : 's'}`;
  }
  const selector = objectValue(behavior.selector_conditions);
  if (selector !== undefined || entityName === 'selector-combinator') {
    const operation = selector?.operation;
    return typeof operation === 'string' ? `Select ${operation}` : 'Selector configured';
  }
  return Object.keys(behavior).length === 0 ? undefined : 'Configured behavior';
}

function deviceDisplayName(node: PhysicalBlueprintNode): string {
  const known: Readonly<Record<string, string>> = {
    'arithmetic-combinator': 'Arithmetic',
    'constant-combinator': 'Constant',
    'decider-combinator': 'Decider',
    'selector-combinator': 'Selector',
  };
  return known[node.name] ?? node.name.replaceAll('-', ' ');
}

function clippedLabel(value: string, width: number, averageGlyphWidth: number): string {
  const maxCharacters = Math.max(4, Math.floor((width - 0.16) / averageGlyphWidth));
  return value.length <= maxCharacters ? value : `${value.slice(0, maxCharacters - 1)}…`;
}

function setTextBounds(text: SVGTextElement, node: PhysicalBlueprintNode): void {
  text.setAttribute('clip-path', `url(#physical-device-clip-${node.entityNumber})`);
}

/** Physical native-blueprint view with continuous camera and detached owner selection. */
export function createPhysicalBlueprintSchematicView(
  host: HTMLElement,
  onSelection: (node: SchematicNode | undefined, reason: CircuitSchematicSelectionReason) => void,
  routeJobFactory: PhysicalBlueprintRouteJobFactory = createPhysicalBlueprintRouteJob,
): PhysicalBlueprintSchematicView {
  const root = html('section', 'physical-schematic');
  const header = html('header', 'physical-schematic-header');
  const toolbar = html('div', 'physical-schematic-toolbar');
  const fit = html('button');
  fit.type = 'button';
  fit.textContent = 'Fit';
  fit.title = 'Fit blueprint to viewport';
  fit.dataset.physicalAction = 'fit';
  const zoomOut = html('button');
  zoomOut.className = 'physical-schematic-icon-button';
  zoomOut.type = 'button';
  zoomOut.textContent = '−';
  zoomOut.setAttribute('aria-label', 'Zoom out');
  const zoomIn = html('button');
  zoomIn.className = 'physical-schematic-icon-button';
  zoomIn.type = 'button';
  zoomIn.textContent = '+';
  zoomIn.setAttribute('aria-label', 'Zoom in');
  const counter = html('output', 'physical-schematic-counter');
  toolbar.append(fit, zoomOut, zoomIn);

  const searchPanel = html('section', 'physical-schematic-search');
  searchPanel.setAttribute('aria-label', 'Find physical devices and networks');
  const categories = html('div', 'physical-schematic-categories');
  const categoryButtons = new Map<CircuitCatalogCategory, HTMLButtonElement>();
  for (const [category, labelText] of [
    ['device', 'Devices'],
    ['network', 'Networks'],
  ] as const) {
    const button = html('button');
    button.type = 'button';
    button.textContent = labelText;
    button.setAttribute('aria-pressed', String(category === 'device'));
    categoryButtons.set(category, button);
    categories.append(button);
  }
  const searchLabel = html('label');
  searchLabel.textContent = 'Find';
  const search = html('input');
  search.type = 'search';
  search.name = 'physical-schematic-search';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', 'Search devices and networks');
  searchLabel.append(search);
  const catalogStatus = html('output', 'schematic-catalog-status');
  const catalogRows = html('ul', 'physical-schematic-results');
  const catalogPager = html('div', 'schematic-catalog-paging');
  const previous = html('button');
  previous.type = 'button';
  previous.textContent = 'Previous';
  const pageStatus = html('output');
  const next = html('button');
  next.type = 'button';
  next.textContent = 'Next';
  catalogPager.append(previous, pageStatus, next);
  searchPanel.append(categories, searchLabel, catalogStatus, catalogRows, catalogPager);
  const searchDetails = html('details', 'physical-schematic-popover');
  const searchSummary = html('summary');
  searchSummary.textContent = 'Find';
  searchDetails.append(searchSummary, searchPanel);
  header.append(searchDetails);

  const status = html('output', 'schematic-status');
  status.setAttribute('aria-live', 'polite');
  const viewport = html('div', 'physical-schematic-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Physical blueprint viewport; use wheel or drag to navigate');
  const canvas = svg('svg');
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', 'Physical blueprint entities and exported wires');
  canvas.setAttribute('preserveAspectRatio', 'none');
  viewport.append(canvas);
  const edgeDetails = html('details', 'physical-wire-list');
  const edgeSummary = html('summary');
  edgeSummary.textContent = 'Exported connections';
  const edgeList = html('ul');
  edgeDetails.append(edgeSummary, edgeList);
  const diagnostics = html('details', 'physical-schematic-popover physical-schematic-diagnostics');
  const diagnosticsSummary = html('summary');
  diagnosticsSummary.textContent = 'Details';
  const diagnosticsBody = html('div', 'physical-schematic-diagnostics-body');
  diagnosticsBody.append(status, edgeDetails);
  diagnostics.append(diagnosticsSummary, diagnosticsBody);
  const previewBanner = html('output', 'physical-placement-preview-banner');
  previewBanner.hidden = true;
  header.append(diagnostics);
  viewport.append(header, toolbar, counter, previewBanner);
  root.append(viewport);
  host.replaceChildren(root);

  let artifact: SourceCircuitArtifact | undefined;
  let identity: CircuitSchematicIdentity | undefined;
  let physicalScene: PhysicalBlueprintScene | undefined;
  let sceneLayout: PhysicalBlueprintSceneLayout | undefined;
  let nodeIndex: ViewportNodeIndex | undefined;
  let catalog: readonly CircuitCatalogEntry[] = [];
  let category: CircuitCatalogCategory = 'device';
  let catalogPage = 0;
  let selected: SchematicNode | undefined;
  let selectedId: string | undefined;
  let selectedPhysicalIds = new Set<string>();
  let placementDragTarget: PhysicalPlacementDragTarget | undefined;
  let pointerGesture: PointerGesture | undefined;
  let suppressNodeClickId: string | undefined;
  let previewSnapshot:
    | {
        readonly artifact: SourceCircuitArtifact;
        readonly identity: CircuitSchematicIdentity;
        readonly selectedId?: string;
        readonly selectedNode?: SchematicNode;
        readonly category: CircuitCatalogCategory;
        readonly catalogPage: number;
        readonly searchText: string;
      }
    | undefined;
  let installingPreview = false;
  let restoringPreview = false;
  let selectingPreviewTarget = false;
  let camera: Camera = { x: 0, y: 0, pixelsPerDisplayUnit: TILE_PIXELS };
  let cameraAnchorForNextArtifact: NativeCameraAnchor | undefined;
  let routingGeneration = 0;
  let activeRouteJob: PhysicalBlueprintRouteJob | undefined;
  let activeRouteTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let routePresentationState: 'ready' | 'pending' | 'failed' = 'ready';
  let routeProgress = { preparedEdges: 0, completedEdges: 0, totalEdges: 0 };
  let routeWorkSoFar = 0;
  let lastRouteSliceWork = 0;
  let maxRouteSliceWork = 0;
  let fitWhenVisible = false;
  let routesById = new Map<string, PhysicalBlueprintSceneLayout['routes'][number]>();
  let counters: PhysicalBlueprintRenderCounters = {
    visibleNodes: 0,
    materializedNodes: 0,
    visibleEdges: 0,
    materializedEdges: 0,
    routesBuilt: 0,
    routeWork: 0,
    lastRouteSliceWork: 0,
    maxRouteSliceWork: 0,
    nodeCandidatesChecked: 0,
    edgeCandidatesChecked: 0,
    unresolvedRoutes: 0,
  };
  let physicalNodesByNumber = new Map<number, PhysicalBlueprintNode>();
  let physicalNodesById = new Map<string, PhysicalBlueprintNode>();
  let placementGhostLayer: SVGGElement | undefined;
  const paintPlacementGhost = (): void => {
    const layer = placementGhostLayer;
    if (layer === undefined) return;
    layer.replaceChildren();
    if (pointerGesture?.kind !== 'placement' || !pointerGesture.moved) return;
    const node = physicalNodesById.get(pointerGesture.nodeId);
    if (node === undefined) return;
    const tilePitch = PHYSICAL_DISPLAY_GEOMETRY.pitch;
    const deltaX = (pointerGesture.requestedPosition.x - node.position.x) * tilePitch;
    const deltaY = (pointerGesture.requestedPosition.y - node.position.y) * tilePitch;
    const ghost = svg('rect');
    ghost.setAttribute('x', String(node.displayRect.left + deltaX));
    ghost.setAttribute('y', String(node.displayRect.top + deltaY));
    ghost.setAttribute('width', String(node.displayFootprint.width));
    ghost.setAttribute('height', String(node.displayFootprint.height));
    ghost.setAttribute('class', 'physical-device-placement-ghost');
    ghost.dataset.placementGhostNodeId = node.id;
    ghost.dataset.nativeX = String(pointerGesture.requestedPosition.x);
    ghost.dataset.nativeY = String(pointerGesture.requestedPosition.y);
    const ghostTitle = svg('title');
    ghostTitle.textContent = `Preview placement at ${pointerGesture.requestedPosition.x}, ${pointerGesture.requestedPosition.y}`;
    ghost.append(ghostTitle);
    layer.append(ghost);
  };
  let physicalPortsByEntity = new Map<number, PhysicalBlueprintPort[]>();
  let placementAdvisoriesByEntity = new Map<
    number,
    NonNullable<PhysicalBlueprintScene['placementAdvisories']>[number][]
  >();
  let edgeIndex: ViewportEdgeIndex | undefined;
  let routeFailureMessage = '';
  let selectedUnresolvedEdgeId: string | undefined;

  const cancelRouteJob = (): void => {
    routingGeneration += 1;
    if (activeRouteTimer !== undefined) {
      clearTimeout(activeRouteTimer);
      activeRouteTimer = undefined;
    }
    activeRouteJob?.cancel();
    activeRouteJob = undefined;
  };

  const viewportSize = (): { readonly width: number; readonly height: number } | undefined => {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    return width > 0 && height > 0 ? { width, height } : undefined;
  };

  const nativeCameraCenter = (): PhysicalPoint => {
    if (physicalScene?.displayGeometrySupported !== true) return { x: camera.x, y: camera.y };
    const firstPosition = physicalScene.nodes[0]?.position ?? { x: 0, y: 0 };
    return {
      x: camera.x / PHYSICAL_DISPLAY_GEOMETRY.pitch + Math.floor(firstPosition.x),
      y: camera.y / PHYSICAL_DISPLAY_GEOMETRY.pitch + Math.floor(firstPosition.y),
    };
  };

  const applyNativeCameraAnchor = (
    anchor: NativeCameraAnchor,
    scene: PhysicalBlueprintScene,
  ): void => {
    const firstPosition = scene.nodes[0]?.position ?? { x: 0, y: 0 };
    const origin = scene.displayGeometrySupported
      ? { x: Math.floor(firstPosition.x), y: Math.floor(firstPosition.y) }
      : { x: 0, y: 0 };
    const scale = scene.displayGeometrySupported ? PHYSICAL_DISPLAY_GEOMETRY.pitch : 1;
    camera.x = (anchor.center.x - origin.x) * scale;
    camera.y = (anchor.center.y - origin.y) * scale;
    camera.pixelsPerDisplayUnit = anchor.pixelsPerDisplayUnit;
    fitWhenVisible = false;
  };

  const categoryEntries = (): readonly CircuitCatalogEntry[] =>
    catalog.filter((entry) => entry.category === category);

  const selectionFor = (
    entry: CircuitCatalogEntry,
    reason: CircuitSchematicSelectionReason,
    reveal = false,
  ): void => {
    if (previewSnapshot !== undefined && !selectingPreviewTarget) return;
    if (artifact === undefined) return;
    selectedUnresolvedEdgeId = undefined;
    const semantic = resolveSemanticNode(artifact, entry);
    if (semantic === undefined) return;
    const physical = physicalScene?.nodes.find((node) => node.id === semantic.id);
    selected =
      physical === undefined
        ? semantic
        : {
            ...semantic,
            placement: {
              x: physical.position.x,
              y: physical.position.y,
              direction: physical.direction,
            },
          };
    selectedId = selected.id;
    if (entry.category === 'network') {
      const network = catalog.find((candidate) => candidate.nodeId === entry.nodeId);
      selectedPhysicalIds = new Set(
        network?.participants?.map((participant) => participant.nodeId) ?? [],
      );
    } else {
      selectedPhysicalIds = new Set([entry.nodeId]);
    }
    const matches = physicalScene?.nodes.filter((node) => selectedPhysicalIds.has(node.id)) ?? [];
    if (reveal && matches.length > 0) {
      const bounds = matches.reduce<PhysicalRect>(
        (current, node) => ({
          left: Math.min(current.left, node.displayRect.left),
          top: Math.min(current.top, node.displayRect.top),
          right: Math.max(current.right, node.displayRect.right),
          bottom: Math.max(current.bottom, node.displayRect.bottom),
        }),
        { ...matches[0]!.displayRect },
      );
      camera.x = (bounds.left + bounds.right) / 2;
      camera.y = (bounds.top + bounds.bottom) / 2;
      const size = viewportSize();
      if (size === undefined) {
        paint();
        if (previewSnapshot === undefined) onSelection(selected, reason);
        return;
      }
      const { width, height } = size;
      const fittingZoom = Math.min(
        width / (Math.max(1, bounds.right - bounds.left) * 1.2),
        height / (Math.max(1, bounds.bottom - bounds.top) * 1.2),
      );
      camera.pixelsPerDisplayUnit = Math.max(
        0.0001,
        Math.min(camera.pixelsPerDisplayUnit, fittingZoom),
      );
    }
    paint();
    if (previewSnapshot === undefined) onSelection(selected, reason);
  };

  const renderCatalog = (): void => {
    const model = queryCircuitSchematicCatalog(catalog, {
      category,
      text: search.value,
      kind: 'all',
      color: 'all',
      page: catalogPage,
    });
    catalogPage = model.page;
    catalogStatus.textContent =
      artifact === undefined
        ? 'Search is available after a successful compilation.'
        : `${model.matching} matching of ${model.total} ${category === 'device' ? 'devices' : 'networks'}.`;
    pageStatus.textContent =
      model.pageCount === 0 ? '0 of 0' : `${model.page + 1} of ${model.pageCount}`;
    previous.disabled = model.page <= 0;
    next.disabled = model.page + 1 >= model.pageCount;
    catalogRows.replaceChildren();
    for (const entry of model.entries) {
      const item = html('li');
      const button = html('button');
      button.type = 'button';
      button.textContent = entry.label;
      button.title = `${entry.kind}: ${entry.id}`;
      button.setAttribute('aria-label', `Reveal ${entry.kind}: ${entry.label}`);
      button.dataset.catalogNodeId = entry.nodeId;
      button.addEventListener('click', () => selectionFor(entry, 'explicit', true));
      item.append(button);
      catalogRows.append(item);
    }
    if (model.entries.length === 0) {
      const empty = html('li');
      empty.textContent = artifact === undefined ? 'No compiled topology.' : 'No matches.';
      catalogRows.append(empty);
    }
  };

  const fitScene = (): void => {
    if (physicalScene === undefined) return;
    if (!physicalScene.displayGeometrySupported) {
      camera = { x: 0, y: 0, pixelsPerDisplayUnit: TILE_PIXELS };
      fitWhenVisible = false;
      return;
    }
    const sceneBounds = sceneLayout?.bounds ?? physicalScene.bounds;
    const size = viewportSize();
    if (size === undefined) {
      fitWhenVisible = true;
      return;
    }
    fitWhenVisible = false;
    camera.x = (sceneBounds.left + sceneBounds.right) / 2;
    camera.y = (sceneBounds.top + sceneBounds.bottom) / 2;
    const { width, height } = size;
    const sceneWidth = Math.max(1, sceneBounds.right - sceneBounds.left);
    const sceneHeight = Math.max(1, sceneBounds.bottom - sceneBounds.top);
    camera.pixelsPerDisplayUnit = Math.max(
      0.0001,
      Math.min(256, width / (sceneWidth * 1.08), height / (sceneHeight * 1.08)),
    );
  };

  const inspectUnresolvedConnection = (edge: PhysicalBlueprintEdge): void => {
    selectedUnresolvedEdgeId = edge.id;
    const fromNode = physicalNodesByNumber.get(edge.from.entityNumber);
    const toNode = physicalNodesByNumber.get(edge.to.entityNumber);
    const fromPort = physicalPortsByEntity
      .get(edge.from.entityNumber)
      ?.find((port) => port.connector === edge.from.connector);
    const toPort = physicalPortsByEntity
      .get(edge.to.entityNumber)
      ?.find((port) => port.connector === edge.to.connector);
    if (
      fromNode !== undefined &&
      toNode !== undefined &&
      fromPort !== undefined &&
      toPort !== undefined
    ) {
      const left = Math.min(fromPort.anchor.x, toPort.anchor.x);
      const top = Math.min(fromPort.anchor.y, toPort.anchor.y);
      const right = Math.max(fromPort.anchor.x, toPort.anchor.x);
      const bottom = Math.max(fromPort.anchor.y, toPort.anchor.y);
      camera.x = (left + right) / 2;
      camera.y = (top + bottom) / 2;
      const size = viewportSize();
      if (size !== undefined) {
        const width = Math.max(0.5, right - left);
        const height = Math.max(0.5, bottom - top);
        camera.pixelsPerDisplayUnit = Math.max(
          0.0001,
          Math.min(128, size.width / (width * 1.25), size.height / (height * 1.25)),
        );
      }
    }
    selectedPhysicalIds = new Set(
      [fromNode?.id, toNode?.id].filter((nodeId): nodeId is string => nodeId !== undefined),
    );
    paint();
  };

  const paint = (): void => {
    if (physicalScene === undefined || sceneLayout === undefined) {
      canvas.replaceChildren();
      placementGhostLayer = undefined;
      counters = {
        visibleNodes: 0,
        materializedNodes: 0,
        visibleEdges: 0,
        materializedEdges: 0,
        routesBuilt: 0,
        routeWork: 0,
        lastRouteSliceWork: 0,
        maxRouteSliceWork: 0,
        nodeCandidatesChecked: 0,
        edgeCandidatesChecked: 0,
        unresolvedRoutes: 0,
      };
      return;
    }
    if (!physicalScene.displayGeometrySupported) {
      canvas.replaceChildren();
      placementGhostLayer = undefined;
      status.textContent =
        'The native blueprint is valid, but its coordinate range cannot be represented in the schematic display.';
      counter.textContent = '—';
      counters = {
        visibleNodes: 0,
        materializedNodes: 0,
        visibleEdges: 0,
        materializedEdges: 0,
        routesBuilt: sceneLayout.routes.length,
        routeWork: routeWorkSoFar,
        lastRouteSliceWork,
        maxRouteSliceWork,
        nodeCandidatesChecked: 0,
        edgeCandidatesChecked: 0,
        unresolvedRoutes: sceneLayout.metrics.unresolvedEdges,
      };
      return;
    }
    const size = viewportSize();
    if (size === undefined) return;
    const { width, height } = size;
    const world = visibleWorld(camera, width, height);
    canvas.setAttribute(
      'viewBox',
      `${world.left} ${world.top} ${world.right - world.left} ${world.bottom - world.top}`,
    );
    const defs = svg('defs');
    const queried = nodeIndex!.query(world);
    const visibleNodes = queried.nodes;
    const pixelsPerTile = camera.pixelsPerDisplayUnit * PHYSICAL_DISPLAY_GEOMETRY.pitch;
    const nodeLayer = svg('g');
    nodeLayer.setAttribute('class', 'physical-blueprint-entities');
    for (const node of visibleNodes) {
      const placementAdvisories = placementAdvisoriesByEntity.get(node.entityNumber) ?? [];
      const placementWarning = placementAdvisories[0];
      const placementDraggable =
        placementDragTarget?.nodeId === node.id && physicalScene.displayGeometrySupported;
      const group = svg('g');
      group.setAttribute(
        'class',
        `physical-blueprint-node${selectedPhysicalIds.has(node.id) ? ' is-selected' : ''}${placementWarning === undefined ? '' : ' has-placement-advisory'}${placementDraggable ? ' is-placement-draggable' : ''}`,
      );
      group.setAttribute('role', 'button');
      group.setAttribute('tabindex', '0');
      group.setAttribute('aria-pressed', String(selectedPhysicalIds.has(node.id)));
      const nodePorts = physicalPortsByEntity.get(node.entityNumber) ?? [];
      const portsText = nodePorts
        .map(
          (port) =>
            `${port.role} ${port.color ?? port.domain} connector ${port.connector}${port.observed ? ', connected' : ', known unused'}`,
        )
        .join(', ');
      group.setAttribute(
        'aria-label',
        `${node.name}, entity ${node.entityNumber}, at ${node.position.x}, ${node.position.y}${portsText.length === 0 ? '' : `; ports: ${portsText}`}${placementWarning === undefined ? '' : `; modeled placement warning: ${placementWarning.message}`}${placementDraggable ? '; drag this selected device to preview moving it' : ''}`,
      );
      group.dataset.nodeId = node.id;
      if (placementDraggable) group.dataset.placementDragEnabled = 'true';
      if (placementWarning !== undefined)
        group.dataset.placementAdvisoryCode = placementWarning.code;
      const clip = svg('clipPath');
      clip.setAttribute('id', `physical-device-clip-${node.entityNumber}`);
      clip.setAttribute('clipPathUnits', 'userSpaceOnUse');
      const clipRect = svg('rect');
      clipRect.setAttribute('x', String(node.displayRect.left));
      clipRect.setAttribute('y', String(node.displayRect.top));
      clipRect.setAttribute('width', String(node.displayFootprint.width));
      clipRect.setAttribute('height', String(node.displayFootprint.height));
      clip.append(clipRect);
      defs.append(clip);
      const body = svg('rect');
      body.setAttribute('x', String(node.displayRect.left));
      body.setAttribute('y', String(node.displayRect.top));
      body.setAttribute('width', String(node.displayFootprint.width));
      body.setAttribute('height', String(node.displayFootprint.height));
      body.setAttribute(
        'class',
        `physical-device-body${node.displayFootprint.approximate ? ' is-approximate' : ''}${placementWarning === undefined ? '' : ' has-placement-advisory'}`,
      );
      group.append(body);
      if (placementWarning !== undefined) {
        const badge = svg('circle');
        badge.setAttribute('cx', String(node.displayRect.left + 0.14));
        badge.setAttribute('cy', String(node.displayRect.top + 0.14));
        badge.setAttribute('r', '0.105');
        badge.setAttribute('class', 'physical-placement-warning');
        const badgeTitle = svg('title');
        badgeTitle.textContent = placementWarning.message;
        badge.append(badgeTitle);
        group.append(badge);
      }
      if (!queried.truncated && camera.pixelsPerDisplayUnit >= 24) {
        const label = svg('text');
        label.setAttribute('x', String(node.displayPosition.x));
        label.setAttribute('y', String(node.displayPosition.y + 0.04));
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('class', 'physical-device-label');
        setTextBounds(label, node);
        label.textContent = clippedLabel(
          deviceDisplayName(node),
          node.displayFootprint.width,
          0.105,
        );
        group.append(label);
      } else if (queried.truncated) {
        const glyph = svg('rect');
        const glyphSize = 4 / camera.pixelsPerDisplayUnit;
        glyph.setAttribute('x', String(node.displayPosition.x - glyphSize / 2));
        glyph.setAttribute('y', String(node.displayPosition.y - glyphSize / 2));
        glyph.setAttribute('width', String(glyphSize));
        glyph.setAttribute('height', String(glyphSize));
        glyph.setAttribute('class', 'physical-device-glyph');
        group.append(glyph);
      }
      const detail = node.native.control_behavior;
      const summary = controlBehaviorSummary(node.name, detail);
      if (camera.pixelsPerDisplayUnit >= 38 && summary !== undefined) {
        const subtitle = svg('text');
        subtitle.setAttribute('x', String(node.displayPosition.x));
        subtitle.setAttribute('y', String(node.displayPosition.y + 0.25));
        subtitle.setAttribute('text-anchor', 'middle');
        subtitle.setAttribute('class', 'physical-device-detail');
        setTextBounds(subtitle, node);
        subtitle.textContent = clippedLabel(summary, node.displayFootprint.width, 0.09);
        group.append(subtitle);
      }
      if (camera.pixelsPerDisplayUnit >= 18) {
        const normalizedDirection = ((node.direction % 16) + 16) % 16;
        const angle = (normalizedDirection * Math.PI) / 8 - Math.PI / 2;
        const center = {
          x: node.displayRect.right - 0.2,
          y: node.displayRect.top + 0.2,
        };
        const ux = Math.cos(angle);
        const uy = Math.sin(angle);
        const tipPoint = { x: center.x + ux * 0.1, y: center.y + uy * 0.1 };
        const basePoint = { x: center.x - ux * 0.08, y: center.y - uy * 0.08 };
        const wingA = {
          x: tipPoint.x - ux * 0.055 - uy * 0.045,
          y: tipPoint.y - uy * 0.055 + ux * 0.045,
        };
        const wingB = {
          x: tipPoint.x - ux * 0.055 + uy * 0.045,
          y: tipPoint.y - uy * 0.055 - ux * 0.045,
        };
        const marker = svg('path');
        marker.setAttribute(
          'd',
          `M ${basePoint.x} ${basePoint.y} L ${tipPoint.x} ${tipPoint.y} M ${wingA.x} ${wingA.y} L ${tipPoint.x} ${tipPoint.y} L ${wingB.x} ${wingB.y}`,
        );
        marker.setAttribute('class', 'physical-device-direction');
        group.append(marker);
      }
      if (pixelsPerTile >= 18) {
        for (const port of nodePorts) {
          const markerHalfSize = Math.min(
            PHYSICAL_DISPLAY_GEOMETRY.contactRadius,
            4 / camera.pixelsPerDisplayUnit,
          );
          const unused = !port.observed && port.role !== 'unknown';
          const pin = svg('rect');
          pin.setAttribute('x', String(port.anchor.x - markerHalfSize));
          pin.setAttribute('y', String(port.anchor.y - markerHalfSize));
          pin.setAttribute('width', String(markerHalfSize * 2));
          pin.setAttribute('height', String(markerHalfSize * 2));
          pin.setAttribute('vector-effect', 'non-scaling-stroke');
          pin.setAttribute(
            'class',
            `physical-port${port.color === undefined ? '' : ` physical-port-${port.color}`}${port.domain === 'copper' ? ' physical-port-copper' : ''}${unused ? ' is-unused' : ''}`,
          );
          pin.dataset.portKey = port.key;
          const pinTitle = svg('title');
          pinTitle.textContent = `${port.role} ${port.color ?? port.domain} connector ${port.connector}${port.observed ? ' · connected' : ' · known unused port'}${port.approximate ? ' · approximate position' : ''}`;
          pin.append(pinTitle);
          group.append(pin);

          if (port.role === 'input' && port.domain === 'circuit') {
            const inward = { x: -port.normal.x, y: -port.normal.y };
            const tangent = { x: -inward.y, y: inward.x };
            const chevronSize = markerHalfSize * 0.8;
            const tip = {
              x: port.anchor.x + inward.x * chevronSize * 0.55,
              y: port.anchor.y + inward.y * chevronSize * 0.55,
            };
            const base = {
              x: port.anchor.x - inward.x * chevronSize * 0.45,
              y: port.anchor.y - inward.y * chevronSize * 0.45,
            };
            const wingA = {
              x: base.x + tangent.x * chevronSize * 0.42,
              y: base.y + tangent.y * chevronSize * 0.42,
            };
            const wingB = {
              x: base.x - tangent.x * chevronSize * 0.42,
              y: base.y - tangent.y * chevronSize * 0.42,
            };
            const chevron = svg('path');
            chevron.setAttribute(
              'd',
              `M ${wingA.x} ${wingA.y} L ${tip.x} ${tip.y} L ${wingB.x} ${wingB.y}`,
            );
            chevron.setAttribute(
              'class',
              `physical-port-chevron${port.color === undefined ? '' : ` physical-port-${port.color}`}${unused ? ' is-unused' : ''}`,
            );
            chevron.setAttribute('aria-hidden', 'true');
            chevron.dataset.portKey = port.key;
            group.append(chevron);
          }
        }
      }
      const tip = svg('title');
      tip.textContent = `${node.name} · entity ${node.entityNumber} · ${node.position.x}, ${node.position.y} native tiles${node.footprint.approximate ? ' · approximate footprint' : ''}${portsText.length === 0 ? '' : ` · ${portsText}`}${summary === undefined ? '' : ` · ${summary}`}${placementAdvisories.length === 0 ? '' : ` · ${placementAdvisories.map(({ message }) => message).join(' ')}`}`;
      group.append(tip);
      group.addEventListener('click', () => {
        if (suppressNodeClickId === node.id) {
          suppressNodeClickId = undefined;
          return;
        }
        const entry = catalog.find((candidate) => candidate.nodeId === node.id);
        if (entry !== undefined) selectionFor(entry, 'explicit');
      });
      group.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        const entry = catalog.find((candidate) => candidate.nodeId === node.id);
        if (entry !== undefined) selectionFor(entry, 'explicit');
      });
      nodeLayer.append(group);
    }

    const nodeByNumber = physicalNodesByNumber;
    const viewBounds = world;
    const edgeQuery = edgeIndex?.query(viewBounds) ?? {
      edges: [],
      checked: 0,
      truncated: false,
    };
    const candidateEdges = new Map(edgeQuery.edges.map((edge) => [edge.id, edge]));
    const visibleEdges = [...candidateEdges.values()].slice(0, MAX_VISIBLE_EDGES);
    const edgeLayer = svg('g');
    edgeLayer.setAttribute('class', 'physical-blueprint-wires');
    const contactLayer = svg('g');
    contactLayer.setAttribute('class', 'physical-unresolved-contacts');
    const ghostLayer = svg('g');
    ghostLayer.setAttribute('class', 'physical-placement-ghost-layer');
    const unresolvedRoutes = sceneLayout.metrics.unresolvedEdges;
    let visibleEdgeCount = 0;
    let materializedEdgeCount = 0;
    const visibleRoutedEdgeIds = new Set<string>();
    const routedPathsById = new Map<string, SVGPathElement>();
    const crossingGapsByUnderEdge = new Map<
      string,
      { readonly d: string; readonly strokeWidth: number }[]
    >();
    const edgeRows: {
      readonly edge: PhysicalBlueprintEdge;
      readonly label: string;
      readonly unresolvedRoute?: NonNullable<ReturnType<typeof routesById.get>>;
    }[] = [];
    const unresolvedContacts: {
      readonly edge: PhysicalBlueprintEdge;
      readonly route: NonNullable<ReturnType<typeof routesById.get>>;
      readonly endpoint: 'from' | 'to';
      readonly port: PhysicalBlueprintPort;
    }[] = [];
    const edgeById = new Map(physicalScene.edges.map((edge) => [edge.id, edge]));
    for (const edge of visibleEdges) {
      const route =
        routesById.get(edge.id) ??
        (routePresentationState === 'pending'
          ? {
              edgeId: edge.id,
              approximateAnchors: true as const,
              unresolvedReason: 'pending-work' as const,
              work: 0,
            }
          : {
              edgeId: edge.id,
              approximateAnchors: true as const,
              unresolvedReason: 'presentation-failed' as const,
              work: 0,
            });
      const fromPort = physicalPortsByEntity
        .get(edge.from.entityNumber)
        ?.find((port) => port.connector === edge.from.connector);
      const toPort = physicalPortsByEntity
        .get(edge.to.entityNumber)
        ?.find((port) => port.connector === edge.to.connector);
      const endpointName = (
        entityNumber: number,
        connector: number,
        port: PhysicalBlueprintPort | undefined,
      ) => {
        const node = nodeByNumber.get(entityNumber);
        return `${node?.name ?? 'entity'} #${entityNumber} · ${port?.role ?? 'connector'} ${port?.color ?? port?.domain ?? ''} connector ${connector}`;
      };
      const fromName = endpointName(edge.from.entityNumber, edge.from.connector, fromPort);
      const toName = endpointName(edge.to.entityNumber, edge.to.connector, toPort);
      if (route.points === undefined) {
        const candidateBounds = edgeIndex?.candidateBounds(edge.id);
        if (candidateBounds === undefined || !intersects(candidateBounds, viewBounds)) continue;
        visibleEdgeCount += 1;
        materializedEdgeCount += 1;
        const reason = route.unresolvedReason ?? 'blocked';
        const stateLabel =
          reason === 'pending-work'
            ? 'Pending display route'
            : reason === 'presentation-failed'
              ? 'Display route failed'
              : `Unresolved display route (${reason})`;
        const label = `${stateLabel}: ${fromName} → ${toName}`;
        edgeRows.push({ edge, label, unresolvedRoute: route });
        for (const [endpoint, port] of [
          ['from', fromPort],
          ['to', toPort],
        ] as const)
          if (
            port !== undefined &&
            port.anchor.x >= viewBounds.left &&
            port.anchor.x <= viewBounds.right &&
            port.anchor.y >= viewBounds.top &&
            port.anchor.y <= viewBounds.bottom
          )
            unresolvedContacts.push({ edge, route, endpoint, port });
      } else {
        const routedBounds = route.bounds ?? pathBounds(route.points);
        if (!intersects(routedBounds, viewBounds)) continue;
        visibleEdgeCount += 1;
        materializedEdgeCount += 1;
        const path = svg('path');
        path.setAttribute('d', physicalPath(route.points));
        path.setAttribute('stroke-width', String(wireStrokeWidth(camera.pixelsPerDisplayUnit)));
        path.setAttribute('vector-effect', 'non-scaling-stroke');
        path.setAttribute(
          'class',
          `physical-wire physical-wire-${edge.kind}${edge.color === undefined ? '' : ` physical-wire-${edge.color}`}`,
        );
        path.dataset.edgeId = edge.id;
        path.dataset.fromPortKey = `${edge.from.entityNumber}:${edge.from.connector}`;
        path.dataset.toPortKey = `${edge.to.entityNumber}:${edge.to.connector}`;
        visibleRoutedEdgeIds.add(edge.id);
        routedPathsById.set(edge.id, path);
        const tip = svg('title');
        tip.textContent = `${edge.kind} · ${edge.id} · ${fromPort?.role ?? 'unknown'} ${fromPort?.color ?? fromPort?.domain ?? ''} entity ${edge.from.entityNumber} connector ${edge.from.connector} → ${toPort?.role ?? 'unknown'} ${toPort?.color ?? toPort?.domain ?? ''} entity ${edge.to.entityNumber} connector ${edge.to.connector}${edge.networkIds.length === 0 ? '' : ` · ${edge.networkIds.join(', ')}`} · approximate display anchors`;
        path.append(tip);
        edgeLayer.append(path);
        edgeRows.push({
          edge,
          label: `${edge.kind}: ${edge.from.entityNumber}/${edge.from.connector} → ${edge.to.entityNumber}/${edge.to.connector}${edge.networkIds.length === 0 ? '' : ` · ${edge.networkIds.join(', ')}`}`,
        });
      }
    }
    for (const crossing of sceneLayout.crossings ?? []) {
      if (
        crossing.point.x < viewBounds.left ||
        crossing.point.x > viewBounds.right ||
        crossing.point.y < viewBounds.top ||
        crossing.point.y > viewBounds.bottom ||
        !visibleRoutedEdgeIds.has(crossing.underEdgeId) ||
        !visibleRoutedEdgeIds.has(crossing.overEdgeId)
      )
        continue;
      const underPath = routedPathsById.get(crossing.underEdgeId);
      if (underPath === undefined || routedPathsById.get(crossing.overEdgeId) === undefined)
        continue;
      const wireWidth = wireStrokeWidth(camera.pixelsPerDisplayUnit);
      const availableHalfWidth =
        Math.min(crossing.underClearance, crossing.overClearance) * camera.pixelsPerDisplayUnit;
      const gapRadiusPx = Math.min(5, availableHalfWidth * 0.2);
      if (gapRadiusPx < 0.25) continue;
      const gapRadius = gapRadiusPx / camera.pixelsPerDisplayUnit;
      const { x, y } = crossing.point;
      const gaps = crossingGapsByUnderEdge.get(crossing.underEdgeId) ?? [];
      gaps.push({
        d:
          crossing.underOrientation === 'horizontal'
            ? `M ${x - gapRadius} ${y} L ${x + gapRadius} ${y}`
            : `M ${x} ${y - gapRadius} L ${x} ${y + gapRadius}`,
        strokeWidth: wireWidth + Math.min(2, gapRadiusPx),
      });
      crossingGapsByUnderEdge.set(crossing.underEdgeId, gaps);
    }
    for (const [underEdgeId, gaps] of crossingGapsByUnderEdge) {
      const underPath = routedPathsById.get(underEdgeId);
      if (underPath === undefined || gaps.length === 0) continue;
      const mask = svg('mask');
      const maskId = `physical-wire-crossing-mask-${nextPhysicalWireCrossingMaskId++}`;
      mask.setAttribute('id', maskId);
      mask.setAttribute('class', 'physical-wire-crossing-mask');
      mask.setAttribute('maskUnits', 'userSpaceOnUse');
      mask.setAttribute('maskContentUnits', 'userSpaceOnUse');
      mask.setAttribute('mask-type', 'luminance');
      mask.setAttribute('x', String(viewBounds.left));
      mask.setAttribute('y', String(viewBounds.top));
      mask.setAttribute('width', String(viewBounds.right - viewBounds.left));
      mask.setAttribute('height', String(viewBounds.bottom - viewBounds.top));
      mask.dataset.crossingUnderEdgeId = underEdgeId;
      const visibleMask = svg('rect');
      visibleMask.setAttribute('x', String(viewBounds.left));
      visibleMask.setAttribute('y', String(viewBounds.top));
      visibleMask.setAttribute('width', String(viewBounds.right - viewBounds.left));
      visibleMask.setAttribute('height', String(viewBounds.bottom - viewBounds.top));
      visibleMask.setAttribute('fill', '#fff');
      mask.append(visibleMask);
      for (const gap of gaps) {
        const cutout = svg('path');
        cutout.setAttribute('d', gap.d);
        cutout.setAttribute('stroke', '#000');
        cutout.setAttribute('stroke-width', String(gap.strokeWidth));
        cutout.setAttribute('stroke-linecap', 'round');
        cutout.setAttribute('vector-effect', 'non-scaling-stroke');
        cutout.setAttribute('class', 'physical-wire-crossing-mask-gap');
        mask.append(cutout);
      }
      defs.append(mask);
      underPath.setAttribute('mask', `url(#${maskId})`);
    }
    for (const contact of unresolvedContacts) {
      const marker = svg('circle');
      marker.setAttribute('cx', String(contact.port.anchor.x));
      marker.setAttribute('cy', String(contact.port.anchor.y));
      marker.setAttribute(
        'r',
        String(Math.min(0.2, Math.max(0.083, 5 / camera.pixelsPerDisplayUnit))),
      );
      marker.setAttribute('vector-effect', 'non-scaling-stroke');
      marker.setAttribute(
        'class',
        `physical-route-contact${contact.route.unresolvedReason === 'pending-work' ? ' is-pending' : ''}${contact.edge.id === selectedUnresolvedEdgeId ? ' is-inspected' : ''}`,
      );
      marker.dataset.edgeId = contact.edge.id;
      marker.dataset.endpoint = contact.endpoint;
      marker.dataset.portKey = contact.port.key;
      const title = svg('title');
      title.textContent = `${contact.route.unresolvedReason === 'pending-work' ? 'Pending display route' : `Unresolved display route (${contact.route.unresolvedReason ?? 'unknown'})`} · ${contact.endpoint === 'from' ? `${contact.edge.from.entityNumber}/${contact.edge.from.connector}` : `${contact.edge.to.entityNumber}/${contact.edge.to.connector}`} · native wire tuple is retained`;
      marker.append(title);
      contactLayer.append(marker);
    }
    for (const junction of sceneLayout.junctions) {
      if (
        junction.point.x < viewBounds.left ||
        junction.point.x > viewBounds.right ||
        junction.point.y < viewBounds.top ||
        junction.point.y > viewBounds.bottom
      )
        continue;
      const representative = junction.edgeIds
        .map((edgeId) => edgeById.get(edgeId))
        .find((edge) => edge !== undefined);
      if (representative === undefined) continue;
      const dot = svg('circle');
      dot.setAttribute('cx', String(junction.point.x));
      dot.setAttribute('cy', String(junction.point.y));
      const markerGeometry = junctionMarkerGeometry(camera.pixelsPerDisplayUnit);
      dot.setAttribute('r', String(markerGeometry.radius));
      dot.setAttribute('stroke-width', String(markerGeometry.strokeWidth));
      dot.setAttribute('vector-effect', 'non-scaling-stroke');
      dot.setAttribute(
        'class',
        `physical-wire-junction${representative.color === undefined ? '' : ` physical-wire-junction-${representative.color}`}${representative.kind === 'copper' ? ' physical-wire-junction-copper' : ''}`,
      );
      const tip = svg('title');
      tip.textContent =
        junction.rootPortKey === undefined
          ? `Display-only native component junction · ${junction.edgeIds.join(', ')}`
          : `Display-only fork · ${junction.edgeIds.join(', ')} · rooted at port ${junction.rootPortKey}`;
      dot.append(tip);
      edgeLayer.append(dot);
    }
    const pattern = svg('pattern');
    pattern.setAttribute('id', 'physical-tile-pattern');
    const tilePitch = PHYSICAL_DISPLAY_GEOMETRY.pitch;
    const gridSkipTiles = 2 ** Math.ceil(Math.log2(Math.max(1, 16 / pixelsPerTile)));
    const gridStep = tilePitch * gridSkipTiles;
    pattern.setAttribute('width', String(gridStep));
    pattern.setAttribute('height', String(gridStep));
    pattern.setAttribute('x', '0');
    pattern.setAttribute('y', '0');
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    pattern.setAttribute('patternContentUnits', 'userSpaceOnUse');
    pattern.setAttribute('overflow', 'visible');
    const crossArm = 3.25 / camera.pixelsPerDisplayUnit;
    const cross = svg('path');
    cross.setAttribute('d', `M ${-crossArm} 0 H ${crossArm} M 0 ${-crossArm} V ${crossArm}`);
    cross.setAttribute('class', 'physical-tile-cross');
    pattern.append(cross);
    defs.append(pattern);
    const grid = svg('rect');
    grid.setAttribute('x', String(world.left));
    grid.setAttribute('y', String(world.top));
    grid.setAttribute('width', String(world.right - world.left));
    grid.setAttribute('height', String(world.bottom - world.top));
    grid.setAttribute('class', 'physical-tile-grid');
    grid.setAttribute('fill', 'url(#physical-tile-pattern)');
    const minorGrid = svg('rect');
    minorGrid.setAttribute('x', String(world.left));
    minorGrid.setAttribute('y', String(world.top));
    minorGrid.setAttribute('width', String(world.right - world.left));
    minorGrid.setAttribute('height', String(world.bottom - world.top));
    minorGrid.setAttribute('class', 'physical-tile-subgrid');
    minorGrid.setAttribute('fill', 'none');
    if (pixelsPerTile >= 16) {
      const minorPattern = svg('pattern');
      minorPattern.setAttribute('id', 'physical-tile-subgrid-pattern');
      minorPattern.setAttribute('width', String(tilePitch));
      minorPattern.setAttribute('height', String(tilePitch));
      minorPattern.setAttribute('x', '0');
      minorPattern.setAttribute('y', '0');
      minorPattern.setAttribute('patternUnits', 'userSpaceOnUse');
      minorPattern.setAttribute('patternContentUnits', 'userSpaceOnUse');
      for (const xQuarter of [0, 1, 2, 3]) {
        for (const yQuarter of [0, 1, 2, 3]) {
          if (xQuarter === 0 && yQuarter === 0) continue;
          const dot = svg('circle');
          dot.setAttribute('cx', String((tilePitch * xQuarter) / 4));
          dot.setAttribute('cy', String((tilePitch * yQuarter) / 4));
          dot.setAttribute('r', String(1 / camera.pixelsPerDisplayUnit));
          dot.setAttribute('class', 'physical-tile-dot');
          minorPattern.append(dot);
        }
      }
      defs.append(minorPattern);
      minorGrid.setAttribute('fill', 'url(#physical-tile-subgrid-pattern)');
    }
    placementGhostLayer = ghostLayer;
    canvas.replaceChildren(defs, grid, minorGrid, edgeLayer, nodeLayer, contactLayer, ghostLayer);
    paintPlacementGhost();
    edgeList.replaceChildren();
    for (const row of edgeRows.slice(0, 200)) {
      const item = html('li');
      if (row.unresolvedRoute === undefined) item.textContent = row.label;
      else {
        const button = html('button');
        button.type = 'button';
        button.className = 'physical-unresolved-link';
        button.textContent = row.label;
        button.title = `${row.label}. Native endpoints and the exported wire tuple are unchanged.`;
        button.setAttribute('aria-label', `Inspect ${row.label}. Native wire tuple is retained.`);
        button.dataset.unresolvedEdgeId = row.edge.id;
        button.addEventListener('click', () => inspectUnresolvedConnection(row.edge));
        item.append(button);
      }
      edgeList.append(item);
    }
    if (edgeRows.length > 200) {
      const item = html('li');
      item.textContent = `${edgeRows.length - 200} more visible connections are available in the blueprint.`;
      edgeList.append(item);
    }
    edgeSummary.textContent =
      routePresentationState === 'pending'
        ? `Exported connections (${physicalScene.edges.length}) · display routes pending`
        : `Exported connections (${physicalScene.edges.length}) · ${unresolvedRoutes} unresolved display routes`;
    counters = {
      visibleNodes: queried.nodes.length,
      materializedNodes: visibleNodes.length,
      visibleEdges: visibleEdgeCount,
      materializedEdges: materializedEdgeCount,
      routesBuilt: sceneLayout.metrics.routedEdges + sceneLayout.metrics.unresolvedEdges,
      routeWork: routeWorkSoFar,
      lastRouteSliceWork,
      maxRouteSliceWork,
      nodeCandidatesChecked: queried.examined,
      edgeCandidatesChecked: edgeQuery.checked,
      unresolvedRoutes,
    };
    const approximate = physicalScene.approximateFootprints;
    const sceneStatus = `${physicalScene.nodes.length} exported entities · ${physicalScene.edges.length} exported wires · ${approximate} approximate footprints · ${queried.truncated || edgeQuery.truncated ? `coarse overview · detail limit` : `${visibleNodes.length} entities in view`}`;
    if (routePresentationState === 'pending')
      status.textContent = `${sceneStatus} · ${routeProgress.preparedEdges < routeProgress.totalEdges ? `Preparing wire routes ${routeProgress.preparedEdges}/${routeProgress.totalEdges}` : `Routing display paths ${routeProgress.completedEdges}/${routeProgress.totalEdges}`}.`;
    else if (routePresentationState === 'failed')
      status.textContent = `${sceneStatus} · Schematic routes unavailable${routeFailureMessage === '' ? '' : ` (${routeFailureMessage})`}. The accepted source remains usable.`;
    else status.textContent = `${sceneStatus} · ${unresolvedRoutes} unresolved display routes.`;
    counter.textContent = `${Math.round(camera.pixelsPerDisplayUnit * tilePitch)} px/tile`;
    canvas.setAttribute(
      'aria-label',
      `Physical blueprint, ${physicalScene.nodes.length} entities, ${physicalScene.edges.length} wires; ${visibleNodes.length} entities rendered in viewport`,
    );
  };

  const revealNode = (nodeId: string): boolean => {
    const entry = catalog.find((candidate) => candidate.nodeId === nodeId);
    if (entry === undefined || physicalScene === undefined) return false;
    selectionFor(entry, 'explicit', true);
    return selectedId === entry.nodeId;
  };

  const fitButtonClick = (): void => {
    fitScene();
    paint();
  };
  fit.addEventListener('click', fitButtonClick);
  zoomOut.addEventListener('click', () => {
    camera.pixelsPerDisplayUnit = Math.max(0.0001, camera.pixelsPerDisplayUnit / 1.2);
    paint();
  });
  zoomIn.addEventListener('click', () => {
    camera.pixelsPerDisplayUnit = Math.min(512, camera.pixelsPerDisplayUnit * 1.2);
    paint();
  });
  for (const [candidate, button] of categoryButtons) {
    button.addEventListener('click', () => {
      category = candidate;
      catalogPage = 0;
      for (const [key, tab] of categoryButtons)
        tab.setAttribute('aria-pressed', String(key === category));
      renderCatalog();
    });
  }
  search.addEventListener('input', () => {
    catalogPage = 0;
    renderCatalog();
  });
  previous.addEventListener('click', () => {
    catalogPage = Math.max(0, catalogPage - 1);
    renderCatalog();
  });
  next.addEventListener('click', () => {
    catalogPage += 1;
    renderCatalog();
  });
  const clientToDisplay = (clientX: number, clientY: number): PhysicalPoint | undefined => {
    const size = viewportSize();
    if (size === undefined) return undefined;
    const bounds = viewport.getBoundingClientRect();
    const world = visibleWorld(camera, size.width, size.height);
    const left = bounds.left + (Number.isFinite(viewport.clientLeft) ? viewport.clientLeft : 0);
    const top = bounds.top + (Number.isFinite(viewport.clientTop) ? viewport.clientTop : 0);
    return {
      x: world.left + (clientX - left) / camera.pixelsPerDisplayUnit,
      y: world.top + (clientY - top) / camera.pixelsPerDisplayUnit,
    };
  };
  const updatePlacementGesture = (clientX: number, clientY: number): boolean => {
    const gesture = pointerGesture;
    if (gesture?.kind !== 'placement') return false;
    const target = placementDragTarget;
    const node = physicalNodesById.get(gesture.nodeId);
    if (
      target?.nodeId !== gesture.nodeId ||
      target.contextKey !== gesture.contextKey ||
      node === undefined ||
      !physicalScene?.displayGeometrySupported
    )
      return false;
    const dx = clientX - gesture.startX;
    const dy = clientY - gesture.startY;
    if (!gesture.moved && Math.hypot(dx, dy) < PLACEMENT_DRAG_THRESHOLD_PX) return true;
    gesture.moved = true;
    const pointer = clientToDisplay(clientX, clientY);
    if (pointer === undefined) return false;
    const center = {
      x: pointer.x + gesture.grabOffset.x,
      y: pointer.y + gesture.grabOffset.y,
    };
    const nativeTilePitch = PHYSICAL_DISPLAY_GEOMETRY.pitch;
    gesture.requestedPosition = {
      x:
        gesture.acceptedPosition.x +
        Math.round((center.x - node.displayPosition.x) / nativeTilePitch),
      y:
        gesture.acceptedPosition.y +
        Math.round((center.y - node.displayPosition.y) / nativeTilePitch),
    };
    return true;
  };
  const cancelPointerGesture = (releaseCapture = true): void => {
    const gesture = pointerGesture;
    if (gesture === undefined) return;
    pointerGesture = undefined;
    suppressNodeClickId = undefined;
    delete viewport.dataset.placementDragging;
    if (releaseCapture) {
      try {
        viewport.releasePointerCapture(gesture.pointerId);
      } catch {
        // Pointer capture may already have been released by the browser.
      }
    }
    if (gesture.kind === 'placement') paintPlacementGhost();
  };
  const finishPointerGesture = (event: PointerEvent): void => {
    const gesture = pointerGesture;
    if (
      gesture === undefined ||
      (event.pointerId !== undefined && event.pointerId !== gesture.pointerId)
    )
      return;
    if (gesture.kind === 'placement') {
      if (
        Number.isFinite(event.clientX) &&
        Number.isFinite(event.clientY) &&
        !updatePlacementGesture(event.clientX, event.clientY)
      ) {
        cancelPointerGesture(false);
        return;
      }
      const target = placementDragTarget;
      const shouldPreview =
        gesture.moved &&
        target?.nodeId === gesture.nodeId &&
        target.contextKey === gesture.contextKey &&
        (!Object.is(gesture.requestedPosition.x, gesture.acceptedPosition.x) ||
          !Object.is(gesture.requestedPosition.y, gesture.acceptedPosition.y));
      const requested = gesture.requestedPosition;
      pointerGesture = undefined;
      delete viewport.dataset.placementDragging;
      if (gesture.moved) suppressNodeClickId = gesture.nodeId;
      paintPlacementGhost();
      if (shouldPreview) target.onDrop(requested);
      return;
    }
    pointerGesture = undefined;
  };
  viewport.addEventListener(
    'wheel',
    (event) => {
      if (isCameraControlTarget(event.target)) return;
      event.preventDefault();
      const bounds = viewport.getBoundingClientRect();
      const size = viewportSize();
      if (size === undefined) return;
      const { width, height } = size;
      const oldWorld = visibleWorld(camera, width, height);
      const anchorX = oldWorld.left + (event.clientX - bounds.left) / camera.pixelsPerDisplayUnit;
      const anchorY = oldWorld.top + (event.clientY - bounds.top) / camera.pixelsPerDisplayUnit;
      camera.pixelsPerDisplayUnit = Math.max(
        0.0001,
        Math.min(512, camera.pixelsPerDisplayUnit * Math.exp(-event.deltaY * 0.001)),
      );
      const newWidth = width / camera.pixelsPerDisplayUnit;
      const newHeight = height / camera.pixelsPerDisplayUnit;
      camera.x =
        anchorX - (event.clientX - bounds.left) / camera.pixelsPerDisplayUnit + newWidth / 2;
      camera.y =
        anchorY - (event.clientY - bounds.top) / camera.pixelsPerDisplayUnit + newHeight / 2;
      paint();
    },
    { passive: false },
  );
  viewport.addEventListener('pointerdown', (event) => {
    const target = event.target as Element | null;
    const buttonTarget = target?.closest?.('[role="button"]') as HTMLElement | null | undefined;
    if (
      pointerGesture !== undefined ||
      event.button !== 0 ||
      event.isPrimary === false ||
      isCameraControlTarget(target)
    )
      return;
    suppressNodeClickId = undefined;
    if (buttonTarget != null) {
      const nodeId = buttonTarget.dataset.nodeId;
      const dragTarget = placementDragTarget;
      const node = nodeId === undefined ? undefined : physicalNodesById.get(nodeId);
      if (
        nodeId === undefined ||
        dragTarget?.nodeId !== nodeId ||
        node === undefined ||
        !physicalScene?.displayGeometrySupported
      )
        return;
      const pointer = clientToDisplay(event.clientX, event.clientY);
      if (pointer === undefined) return;
      pointerGesture = {
        kind: 'placement',
        pointerId: event.pointerId,
        nodeId,
        contextKey: dragTarget.contextKey,
        startX: event.clientX,
        startY: event.clientY,
        grabOffset: {
          x: node.displayPosition.x - pointer.x,
          y: node.displayPosition.y - pointer.y,
        },
        acceptedPosition: { ...node.position },
        moved: false,
        requestedPosition: { ...node.position },
      };
      viewport.dataset.placementDragging = nodeId;
      viewport.setPointerCapture(event.pointerId);
      viewport.focus({ preventScroll: true });
      return;
    }
    pointerGesture = {
      kind: 'camera',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      cameraX: camera.x,
      cameraY: camera.y,
    };
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove', (event) => {
    const gesture = pointerGesture;
    if (
      gesture === undefined ||
      (event.pointerId !== undefined && event.pointerId !== gesture.pointerId)
    )
      return;
    if (gesture.kind === 'placement') {
      if (!updatePlacementGesture(event.clientX, event.clientY)) {
        cancelPointerGesture();
        return;
      }
      if (gesture.moved) paintPlacementGhost();
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    camera.x = gesture.cameraX - dx / camera.pixelsPerDisplayUnit;
    camera.y = gesture.cameraY - dy / camera.pixelsPerDisplayUnit;
    paint();
  });
  viewport.addEventListener('pointerup', finishPointerGesture);
  const cancelCapturedPointer = (event: PointerEvent): void => {
    if (pointerGesture?.pointerId === event.pointerId) cancelPointerGesture(false);
  };
  viewport.addEventListener('pointercancel', cancelCapturedPointer);
  viewport.addEventListener('lostpointercapture', cancelCapturedPointer);
  viewport.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pointerGesture !== undefined) {
      event.preventDefault();
      cancelPointerGesture();
      return;
    }
    if (isCameraControlTarget(event.target)) return;
    const step = 40 / camera.pixelsPerDisplayUnit;
    if (event.key === 'ArrowLeft') camera.x -= step;
    else if (event.key === 'ArrowRight') camera.x += step;
    else if (event.key === 'ArrowUp') camera.y -= step;
    else if (event.key === 'ArrowDown') camera.y += step;
    else if (event.key === '+' || event.key === '=')
      camera.pixelsPerDisplayUnit = Math.min(512, camera.pixelsPerDisplayUnit * 1.2);
    else if (event.key === '-')
      camera.pixelsPerDisplayUnit = Math.max(0.0001, camera.pixelsPerDisplayUnit / 1.2);
    else return;
    event.preventDefault();
    paint();
  });

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      if (viewportSize() === undefined) return;
      if (fitWhenVisible) fitScene();
      paint();
    });
    observer.observe(viewport);
    if (typeof window !== 'undefined')
      window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }

  const dispose = (): void => {
    if (disposed) return;
    cancelPointerGesture();
    placementDragTarget = undefined;
    delete viewport.dataset.placementDragMode;
    disposed = true;
    cancelRouteJob();
  };
  if (typeof window !== 'undefined') window.addEventListener('pagehide', dispose, { once: true });

  return {
    setPlacementDragTarget(nextTarget) {
      if (disposed) return;
      const changed =
        placementDragTarget?.nodeId !== nextTarget?.nodeId ||
        placementDragTarget?.contextKey !== nextTarget?.contextKey;
      if (
        pointerGesture?.kind === 'placement' &&
        (nextTarget?.nodeId !== pointerGesture.nodeId ||
          nextTarget.contextKey !== pointerGesture.contextKey)
      )
        cancelPointerGesture();
      placementDragTarget = nextTarget;
      if (nextTarget === undefined) delete viewport.dataset.placementDragMode;
      else viewport.dataset.placementDragMode = 'ready';
      if (changed) paint();
    },
    preserveCameraOnNextArtifact() {
      if (disposed || physicalScene === undefined) return;
      cameraAnchorForNextArtifact = {
        center: nativeCameraCenter(),
        pixelsPerDisplayUnit: camera.pixelsPerDisplayUnit,
      };
    },
    setArtifact(nextArtifact, nextIdentity) {
      if (disposed) return;
      const cameraAnchor = cameraAnchorForNextArtifact;
      cameraAnchorForNextArtifact = undefined;
      const allowRouteFit = cameraAnchor === undefined && !installingPreview && !restoringPreview;
      if (pointerGesture !== undefined) cancelPointerGesture();
      placementDragTarget = undefined;
      delete viewport.dataset.placementDragMode;
      if (previewSnapshot !== undefined && !installingPreview) {
        previewSnapshot = undefined;
        previewBanner.hidden = true;
        previewBanner.textContent = '';
        delete viewport.dataset.placementPreview;
      }
      cancelRouteJob();
      artifact = nextArtifact;
      identity = { ...nextIdentity };
      routePresentationState = 'pending';
      routeFailureMessage = '';
      routeProgress = { preparedEdges: 0, completedEdges: 0, totalEdges: 0 };
      routeWorkSoFar = 0;
      lastRouteSliceWork = 0;
      maxRouteSliceWork = 0;
      try {
        physicalScene = buildPhysicalBlueprintScene(nextArtifact);
        const scene = physicalScene;
        sceneLayout = emptyPhysicalLayout(scene, false);
        nodeIndex = new ViewportNodeIndex(scene.nodes);
        physicalNodesByNumber = new Map(scene.nodes.map((node) => [node.entityNumber, node]));
        physicalNodesById = new Map(scene.nodes.map((node) => [node.id, node]));
        physicalPortsByEntity = new Map();
        for (const port of scene.ports) {
          const ports = physicalPortsByEntity.get(port.entityNumber) ?? [];
          ports.push(port);
          physicalPortsByEntity.set(port.entityNumber, ports);
        }
        placementAdvisoriesByEntity = new Map();
        for (const advisory of scene.placementAdvisories ?? [])
          for (const entityNumber of advisory.entityNumbers ?? []) {
            const advisories = placementAdvisoriesByEntity.get(entityNumber) ?? [];
            advisories.push(advisory);
            placementAdvisoriesByEntity.set(entityNumber, advisories);
          }
        routesById = new Map();
        selectedUnresolvedEdgeId = undefined;
        edgeIndex = new ViewportEdgeIndex(scene.edges, physicalNodesByNumber, []);
        catalog = buildCircuitSchematicCatalog(nextArtifact);
        catalogPage = 0;
        selected = undefined;
        selectedId = undefined;
        selectedPhysicalIds = new Set();
        if (previewSnapshot === undefined && !restoringPreview) onSelection(undefined, 'clear');
        renderCatalog();
        if (cameraAnchor === undefined) fitScene();
        else applyNativeCameraAnchor(cameraAnchor, scene);
        paint();

        const capturedIdentity = { ...nextIdentity };
        const scheduledCamera = { ...camera };
        const generation = routingGeneration;
        let job: PhysicalBlueprintRouteJob;
        try {
          job = routeJobFactory(scene);
        } catch (error) {
          routePresentationState = 'failed';
          routeFailureMessage = error instanceof Error ? error.message : String(error);
          sceneLayout = emptyPhysicalLayout(scene, true);
          routesById = new Map(sceneLayout.routes.map((route) => [route.edgeId, route]));
          edgeIndex = new ViewportEdgeIndex(scene.edges, physicalNodesByNumber, sceneLayout.routes);
          paint();
          return;
        }
        activeRouteJob = job;
        const failPresentation = (error: unknown): void => {
          job.cancel();
          activeRouteJob = undefined;
          activeRouteTimer = undefined;
          routePresentationState = 'failed';
          routeFailureMessage = error instanceof Error ? error.message : String(error);
          sceneLayout = emptyPhysicalLayout(scene, true);
          routesById = new Map(sceneLayout.routes.map((route) => [route.edgeId, route]));
          edgeIndex = new ViewportEdgeIndex(scene.edges, physicalNodesByNumber, sceneLayout.routes);
          paint();
        };
        const continueRouting = (): void => {
          if (
            disposed ||
            generation !== routingGeneration ||
            activeRouteJob !== job ||
            artifact !== nextArtifact ||
            physicalScene !== scene ||
            identity === undefined ||
            !isCircuitSchematicCurrent(capturedIdentity, identity)
          )
            return;
          activeRouteTimer = undefined;
          try {
            const result = job.step();
            if (result.cancelled) return;
            lastRouteSliceWork = result.work;
            routeWorkSoFar += result.work;
            maxRouteSliceWork = Math.max(maxRouteSliceWork, result.work);
            routeProgress = {
              preparedEdges: result.preparedEdges ?? result.completedEdges,
              completedEdges: result.completedEdges,
              totalEdges: result.totalEdges,
            };
            if (result.done && result.layout !== undefined) {
              sceneLayout = result.layout;
              routesById = new Map(sceneLayout.routes.map((route) => [route.edgeId, route]));
              edgeIndex = new ViewportEdgeIndex(
                scene.edges,
                physicalNodesByNumber,
                sceneLayout.routes,
              );
              activeRouteJob = undefined;
              routePresentationState = 'ready';
              if (
                allowRouteFit &&
                pointerGesture === undefined &&
                camera.x === scheduledCamera.x &&
                camera.y === scheduledCamera.y &&
                camera.pixelsPerDisplayUnit === scheduledCamera.pixelsPerDisplayUnit
              )
                fitScene();
              paint();
              return;
            }
            paint();
            activeRouteTimer = setTimeout(continueRouting, 0);
          } catch (error) {
            failPresentation(error);
          }
        };
        activeRouteTimer = setTimeout(continueRouting, 0);
      } catch (error) {
        physicalScene = undefined;
        sceneLayout = undefined;
        nodeIndex = undefined;
        physicalNodesByNumber.clear();
        physicalNodesById.clear();
        edgeIndex = undefined;
        catalog = [];
        routesById.clear();
        placementGhostLayer = undefined;
        routePresentationState = 'failed';
        routeFailureMessage = error instanceof Error ? error.message : String(error);
        status.textContent = `Schematic unavailable${routeFailureMessage === '' ? '' : ` (${routeFailureMessage})`}. The accepted source remains usable.`;
        canvas.replaceChildren();
      }
    },
    clear(message) {
      if (pointerGesture !== undefined) cancelPointerGesture();
      previewSnapshot = undefined;
      previewBanner.hidden = true;
      previewBanner.textContent = '';
      delete viewport.dataset.placementPreview;
      cancelRouteJob();
      artifact = undefined;
      identity = undefined;
      physicalScene = undefined;
      sceneLayout = undefined;
      routePresentationState = 'ready';
      routeProgress = { preparedEdges: 0, completedEdges: 0, totalEdges: 0 };
      routeWorkSoFar = 0;
      lastRouteSliceWork = 0;
      maxRouteSliceWork = 0;
      routeFailureMessage = '';
      nodeIndex = undefined;
      edgeIndex = undefined;
      catalog = [];
      catalogPage = 0;
      selected = undefined;
      selectedId = undefined;
      selectedPhysicalIds = new Set();
      placementDragTarget = undefined;
      pointerGesture = undefined;
      suppressNodeClickId = undefined;
      delete viewport.dataset.placementDragMode;
      delete viewport.dataset.placementDragging;
      physicalNodesByNumber.clear();
      physicalNodesById.clear();
      placementGhostLayer = undefined;
      physicalPortsByEntity.clear();
      placementAdvisoriesByEntity.clear();
      routesById.clear();
      selectedUnresolvedEdgeId = undefined;
      renderCatalog();
      status.textContent = message;
      counter.textContent = '—';
      edgeList.replaceChildren();
      edgeSummary.textContent = 'Exported connections (0)';
      canvas.replaceChildren();
      onSelection(undefined, 'clear');
    },
    dispose,
    revealNode,
    networkParticipants: (networkNodeId, page) =>
      queryCircuitNetworkParticipants(catalog, networkNodeId, page),
    sourceOrigins: (text, fileId, selection): SourceSchematicOriginLookup =>
      querySourceSchematicOrigins(catalog, text, fileId, selection),
    previewArtifact(nextArtifact, nextIdentity, targetNodeId) {
      if (disposed || artifact === undefined || identity === undefined) return false;
      if (previewSnapshot === undefined) {
        previewSnapshot = {
          artifact,
          identity: { ...identity },
          ...(selectedId === undefined ? {} : { selectedId }),
          ...(selected === undefined ? {} : { selectedNode: selected }),
          category,
          catalogPage,
          searchText: search.value,
        };
      }
      cameraAnchorForNextArtifact = {
        center: nativeCameraCenter(),
        pixelsPerDisplayUnit: camera.pixelsPerDisplayUnit,
      };
      installingPreview = true;
      try {
        this.setArtifact(nextArtifact, nextIdentity);
      } finally {
        installingPreview = false;
      }
      previewBanner.textContent = 'Candidate placement · source unchanged until Apply';
      previewBanner.hidden = false;
      viewport.dataset.placementPreview = 'active';
      const target = catalog.find((entry) => entry.nodeId === targetNodeId);
      if (target === undefined) {
        this.clearPreview();
        return false;
      }
      selectingPreviewTarget = true;
      try {
        selectionFor(target, 'refresh');
      } finally {
        selectingPreviewTarget = false;
      }
      return selectedId === targetNodeId;
    },
    clearPreview() {
      const snapshot = previewSnapshot;
      if (snapshot === undefined) return;
      const cameraAnchor: NativeCameraAnchor = {
        center: nativeCameraCenter(),
        pixelsPerDisplayUnit: camera.pixelsPerDisplayUnit,
      };
      previewSnapshot = undefined;
      previewBanner.hidden = true;
      previewBanner.textContent = '';
      delete viewport.dataset.placementPreview;
      cameraAnchorForNextArtifact = cameraAnchor;
      restoringPreview = true;
      try {
        this.setArtifact(snapshot.artifact, snapshot.identity);
      } finally {
        restoringPreview = false;
      }
      search.value = snapshot.searchText;
      category = snapshot.category;
      catalogPage = snapshot.catalogPage;
      renderCatalog();
      const entry =
        snapshot.selectedId === undefined
          ? undefined
          : catalog.find((candidate) => candidate.nodeId === snapshot.selectedId);
      if (entry !== undefined) selectionFor(entry, 'refresh');
      else onSelection(undefined, 'clear');
      paint();
    },
    currentIdentity: () =>
      previewSnapshot === undefined ? identity : { ...previewSnapshot.identity },
    currentPage: () => ({ ...INITIAL_PAGE }),
    selectedNode: () => (previewSnapshot === undefined ? selected : previewSnapshot.selectedNode),
    renderCounters: () => ({ ...counters }),
  };
}
