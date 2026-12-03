import { afterEach, describe, expect, test, vi } from 'vitest';
import * as blueprintJson from '@comblang/compiler/blueprint-json';
import { sourceFileId } from '@comblang/shared';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import { sampleSource } from './sample-source.js';
import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
} from './source-circuit-artifact.js';
import {
  bindPlacementEditControls,
  createPlacementEditController,
  inspectPlacementEditCapability,
  type PlacementEditContext,
  type PlacementEditControllerState,
  type PlacementEditEditor,
  type PlacementEditProposal,
} from './placement-edit.js';
import { verifyPlacementCandidate, type PlacementCandidate } from './placement-candidate.js';
import {
  createPhysicalBlueprintSchematicView,
  type PhysicalBlueprintRouteJobFactory,
  type PhysicalBlueprintSchematicView,
} from './physical-blueprint-schematic-view.js';
import {
  createPhysicalBlueprintRouteJob,
  PHYSICAL_DISPLAY_GEOMETRY,
  buildPhysicalBlueprintScene,
} from './blueprint-physical-scene.js';

const createdViews: PhysicalBlueprintSchematicView[] = [];

test('pinches around the midpoint and cancels touch placement without dropping', () => {
  vi.stubGlobal('document', new FakeDocument());
  const sourceText = pinnedArithmeticSource(4);
  const artifact = compilePhysicalArtifact('placement-pinch.factorio.ts', sourceText);
  const selected = buildCircuitSchematicScene(artifact).nodes.find(
    (node) => node.placement?.x === 4 && node.placementOrigin?.kind === 'direct',
  );
  if (selected === undefined) throw Error('Expected placed node');
  const host = new FakeElement('div');
  const view = createView(host);
  view.setArtifact(artifact, {
    sourceRevision: 1,
    sourceText,
    profileSelectionRevision: 1,
    buildIdentity: 5,
  });
  expect(view.revealNode(selected.id)).toBe(true);
  const viewport = find(host, (el) => el.className === 'physical-schematic-viewport')!;
  const canvas = find(host, (el) => el.getAttribute('role') === 'group')!;
  const readBox = () => canvas.getAttribute('viewBox')!.split(' ').map(Number);
  const drops = vi.fn();
  view.setPlacementDragTarget({ nodeId: selected.id, contextKey: 'pinch', onDrop: drops });
  const { node, center } = physicalNodeCenter(host, selected.id);
  const { x, y } = schematicPointerPoint(viewport, canvas, center);
  const before = readBox();
  const down = (pointerId: number, clientX: number, target: FakeElement) =>
    viewport.dispatch('pointerdown', {
      target,
      button: 0,
      pointerType: 'touch',
      isPrimary: pointerId === 1,
      pointerId,
      clientX,
      clientY: y,
      preventDefault() {},
    });
  const move = (pointerId: number, clientX: number) =>
    viewport.dispatch('pointermove', { pointerType: 'touch', pointerId, clientX, clientY: y });
  down(1, x, node);
  move(1, x - 12);
  expect(find(host, (el) => el.dataset.placementGhostNodeId === selected.id)).toBeDefined();
  down(2, x + 88, viewport);
  viewport.dispatch('lostpointercapture', { pointerId: 1, target: node });
  expect(find(host, (el) => el.dataset.placementGhostNodeId === selected.id)).toBeUndefined();
  move(1, x - 62);
  move(2, x + 138);
  const after = readBox();
  expect(after[2]).toBeCloseTo(before[2]! / 2, 6);
  const midpoint = x + 38;
  expect(after[0]! + (midpoint * after[2]!) / viewport.clientWidth).toBeCloseTo(
    before[0]! + (midpoint * before[2]!) / viewport.clientWidth,
    6,
  );
  move(1, x - 12);
  move(2, x + 88);
  expect(readBox()[2]).toBeCloseTo(before[2]!, 6);
  viewport.dispatch('pointerup', { pointerId: 2 });
  const onceLifted = readBox();
  move(1, x + 100);
  expect(readBox()).toEqual(onceLifted);
  viewport.dispatch('pointerup', { pointerId: 1 });
  expect(drops).not.toHaveBeenCalled();
});

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, ((event: any) => void)[]>();
  parent: FakeElement | undefined;
  textValue: string | undefined;
  className = '';
  type = '';
  name = '';
  autocomplete = '';
  disabled = false;
  hidden = false;
  value = '';
  clientWidth = 800;
  clientHeight = 500;
  pointerCaptureCount = 0;
  pointerReleaseCount = 0;

  constructor(readonly tagName: string) {}

  get classList() {
    const tokens = (): Set<string> => new Set(this.className.split(/\s+/).filter(Boolean));
    return {
      add: (...values: string[]) => {
        const current = tokens();
        for (const value of values) current.add(value);
        this.className = [...current].join(' ');
      },
      contains: (value: string) => tokens().has(value),
      toggle: (value: string, force?: boolean) => {
        const current = tokens();
        const shouldAdd = force ?? !current.has(value);
        if (shouldAdd) current.add(value);
        else current.delete(value);
        this.className = [...current].join(' ');
        return shouldAdd;
      },
    };
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.textValue = value;
  }

  get textContent(): string {
    return this.textValue ?? this.children.map((child) => child.textContent).join('');
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'class') this.className = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...elements: FakeElement[]): void {
    this.textValue = undefined;
    for (const element of elements) {
      element.parent = this;
      this.children.push(element);
    }
  }

  replaceChildren(...elements: FakeElement[]): void {
    for (const child of this.children) child.parent = undefined;
    this.children.length = 0;
    this.textValue = undefined;
    this.append(...elements);
  }

  addEventListener(type: string, listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }

  closest(selector: string): FakeElement | null {
    const selectors = selector.split(',').map((candidate) => candidate.trim());
    const matches = selectors.some((candidate) => {
      if (candidate === '[role="button"]') return this.attributes.get('role') === 'button';
      if (candidate.startsWith('.')) return this.classList.contains(candidate.slice(1));
      if (candidate.startsWith('['))
        return this.attributes.get(candidate.slice(1, candidate.indexOf('='))) !== undefined;
      return candidate === this.tagName;
    });
    if (matches) return this;
    return this.parent?.closest(selector) ?? null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  setPointerCapture(): void {
    this.pointerCaptureCount += 1;
  }

  releasePointerCapture(): void {
    this.pointerReleaseCount += 1;
  }

  focus(): void {}

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  disconnected = false;

  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  observe(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName);
  }

  createElementNS(_namespace: string, tagName: string): FakeElement {
    return new FakeElement(tagName);
  }
}

afterEach(() => {
  for (const view of createdViews.splice(0)) view.dispose();
  vi.useRealTimers();
  FakeResizeObserver.instances = [];
  vi.unstubAllGlobals();
});

function createView(
  host: FakeElement,
  onSelection: (node: any) => void = () => {},
  routeJobFactory?: PhysicalBlueprintRouteJobFactory,
): PhysicalBlueprintSchematicView {
  const view = createPhysicalBlueprintSchematicView(
    host as unknown as HTMLElement,
    onSelection,
    routeJobFactory,
  );
  createdViews.push(view);
  return view;
}

function find(
  root: FakeElement,
  predicate: (element: FakeElement) => boolean,
): FakeElement | undefined {
  return [root, ...root.descendants()].find(predicate);
}

function schematicPointerPoint(
  viewport: FakeElement,
  canvas: FakeElement,
  display: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
  if (viewBox === undefined || viewBox.length !== 4)
    throw new Error('Expected a physical schematic viewBox.');
  const bounds = viewport.getBoundingClientRect();
  return {
    x: bounds.left + (display.x - viewBox[0]!) * (viewport.clientWidth / viewBox[2]!),
    y: bounds.top + (display.y - viewBox[1]!) * (viewport.clientHeight / viewBox[3]!),
  };
}

function physicalNodeCenter(
  host: FakeElement,
  nodeId: string,
): { readonly node: FakeElement; readonly center: { readonly x: number; readonly y: number } } {
  const node = find(host, (element) => element.dataset.nodeId === nodeId);
  const body = node?.children.find((element) => element.className.includes('physical-device-body'));
  if (node === undefined || body === undefined)
    throw new Error(`Expected rendered physical node ${nodeId}.`);
  return {
    node,
    center: {
      x: Number(body.getAttribute('x')) + Number(body.getAttribute('width')) / 2,
      y: Number(body.getAttribute('y')) + Number(body.getAttribute('height')) / 2,
    },
  };
}

function dispatchPlacementDrag(
  host: FakeElement,
  nodeId: string,
  deltaTiles: { readonly x: number; readonly y: number },
  options: {
    readonly pointerId?: number;
    readonly pointerType?: string;
    readonly onMove?: () => void;
  } = {},
): { readonly x: number; readonly y: number; readonly startViewBox: string | null } {
  const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
  const canvas = find(host, (element) => element.getAttribute('role') === 'group');
  if (viewport === undefined || canvas === undefined)
    throw new Error('Expected physical schematic viewport and canvas.');
  const { node, center } = physicalNodeCenter(host, nodeId);
  const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
  if (viewBox === undefined || viewBox.length !== 4)
    throw new Error('Expected a physical schematic viewBox.');
  const scaleX = viewport.clientWidth / viewBox[2]!;
  const scaleY = viewport.clientHeight / viewBox[3]!;
  const grab = { x: center.x + 0.12, y: center.y - 0.09 };
  const start = schematicPointerPoint(viewport, canvas, grab);
  const movement = {
    x: deltaTiles.x * PHYSICAL_DISPLAY_GEOMETRY.pitch * scaleX * 1.12,
    y: deltaTiles.y * PHYSICAL_DISPLAY_GEOMETRY.pitch * scaleY * 1.12,
  };
  const pointerId = options.pointerId ?? 71;
  viewport.dispatch('pointerdown', {
    target: node,
    button: 0,
    isPrimary: true,
    pointerId,
    pointerType: options.pointerType ?? 'mouse',
    clientX: start.x,
    clientY: start.y,
  });
  viewport.dispatch('pointermove', {
    pointerId,
    clientX: start.x + movement.x,
    clientY: start.y + movement.y,
  });
  options.onMove?.();
  const ghost = find(host, (element) => element.dataset.placementGhostNodeId === nodeId);
  if (ghost === undefined) throw new Error('Expected a placement ghost after the drag threshold.');
  const requested = {
    x: Number(ghost.dataset.nativeX),
    y: Number(ghost.dataset.nativeY),
  };
  const startViewBox = canvas.getAttribute('viewBox');
  viewport.dispatch('pointerup', {
    pointerId,
    clientX: start.x + movement.x,
    clientY: start.y + movement.y,
  });
  return { ...requested, startViewBox };
}

function compilePhysicalArtifact(path: string, text: string): SourceCircuitArtifact {
  const compilation = compileSourceProgram({ path, text });
  if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
    throw new Error(`Expected ${path} to compile into a physical circuit artifact.`);
  return createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
}

function automaticArithmeticSource(count: number): string {
  return `const A = Signal('virtual', 'signal-A');
const input = new Network(), bus = new Network();
for (let k = 1; k <= ${count}; k++) bus += input[A] + k;`;
}

function pinnedArithmeticSource(secondX: number): string {
  return `const A = Signal('virtual', 'signal-A');
const a = CC(5 * A).at(0.5, 0.5);
const b = new Network(), c = new Network();
b += (a + 1).at(2, 0.5, 4);
c += (b + 0).at(${secondX}, 0.5, 12);`;
}

function largeArtifact(count: number, spacing = 1): SourceCircuitArtifact {
  const entities = Array.from({ length: count }, (_, index) => ({
    entity_number: index + 1,
    name: 'constant-combinator',
    position: { x: (index % 100) * spacing, y: Math.floor(index / 100) * spacing },
    direction: 0,
  }));
  return {
    plan: { networkAliases: [] },
    blueprint: { blueprint: { entities, wires: [] } },
    blueprintProjection: {
      blueprint: { blueprint: { entities, wires: [] } },
      presentation: {
        entities: entities.map((entity) => ({
          entityNumber: entity.entity_number,
          owners: [
            { kind: 'entity' as const, entityId: `entity:${entity.entity_number}` as never },
          ],
        })),
        contacts: [],
        wires: [],
      },
    },
    execution: {
      circuit: { ir: { entities: [], producers: [], networks: [] } },
      network: () => {
        throw new Error('No networks in this bounded rendering fixture.');
      },
    },
  } as unknown as SourceCircuitArtifact;
}

function crossingWireArtifact(
  offset = 0,
  wireKind: 'circuit' | 'mandatory-circuit' = 'circuit',
  connector = 1,
): SourceCircuitArtifact {
  const entities = [
    {
      entity_number: 1,
      name: 'constant-combinator',
      position: { x: -60 + offset, y: 0 },
      direction: 0,
    },
    {
      entity_number: 2,
      name: 'constant-combinator',
      position: { x: 60 + offset, y: 0 },
      direction: 0,
    },
  ];
  const networkId = connector === 2 ? 'network:green' : 'network:red';
  const blueprint = { blueprint: { entities, wires: [[1, connector, 2, connector] as const] } };
  return {
    plan: { networkAliases: [] },
    blueprint,
    blueprintProjection: {
      blueprint,
      presentation: {
        entities: entities.map((entity) => ({
          entityNumber: entity.entity_number,
          owners: [
            { kind: 'entity' as const, entityId: `entity:${entity.entity_number}` as never },
          ],
        })),
        contacts: [
          { entityNumber: 1, connector, networkIds: [networkId] as never, copper: false },
          { entityNumber: 2, connector, networkIds: [networkId] as never, copper: false },
        ],
        wires: [{ index: 0, kind: wireKind, networkIds: [networkId] as never }],
      },
    },
    execution: {
      circuit: {
        ir: {
          entities: [],
          producers: [],
          networks: [
            { id: 'network:red', color: 'red', provenance: { instancePath: [] } },
            { id: 'network:green', color: 'green', provenance: { instancePath: [] } },
          ],
        },
      },
      network: () => {
        throw new Error('No networks in the viewport-crossing fixture.');
      },
    },
  } as unknown as SourceCircuitArtifact;
}

function multipleCrossingWireArtifact(): SourceCircuitArtifact {
  const positions = [
    { x: -60, y: 0 },
    { x: 60, y: 0 },
    { x: -60, y: 0.25 },
    { x: 60, y: 0.25 },
    { x: -15, y: -60 },
    { x: -15, y: 60 },
    { x: 15, y: -60 },
    { x: 15, y: 60 },
    { x: -30, y: 30 },
    { x: 30, y: 30 },
    { x: 30, y: 40 },
  ];
  const entities = positions.map((position, index) => ({
    entity_number: index + 1,
    name: 'constant-combinator',
    position,
    direction: 0,
  }));
  const endpoints = [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
    [9, 10],
    [9, 11],
  ] as const;
  const networkIds = [
    'network:red-under',
    'network:red-neighbor',
    'network:red-over-a',
    'network:red-over-b',
    'network:red-junction',
    'network:red-junction',
  ];
  const blueprint = {
    blueprint: {
      entities,
      wires: endpoints.map(([from, to]) => [from, 1, to, 1] as const),
    },
  };
  const networkIdForWire = (index: number) => networkIds[index]!;
  return {
    plan: { networkAliases: [] },
    blueprint,
    blueprintProjection: {
      blueprint,
      presentation: {
        entities: entities.map((entity) => ({
          entityNumber: entity.entity_number,
          owners: [
            { kind: 'entity' as const, entityId: `entity:${entity.entity_number}` as never },
          ],
        })),
        contacts: endpoints.flatMap(([from, to], index) => [
          {
            entityNumber: from,
            connector: 1,
            networkIds: [networkIdForWire(index)] as never,
            copper: false,
          },
          {
            entityNumber: to,
            connector: 1,
            networkIds: [networkIdForWire(index)] as never,
            copper: false,
          },
        ]),
        wires: endpoints.map((_, index) => ({
          index,
          kind: 'circuit' as const,
          networkIds: [networkIdForWire(index)] as never,
        })),
      },
    },
    execution: {
      circuit: {
        ir: {
          entities: [],
          producers: [],
          networks: [...new Set(networkIds)].map((id) => ({
            id,
            color: 'red' as const,
            provenance: { instancePath: [] },
          })),
        },
      },
      network: () => {
        throw new Error('No networks in the masked-crossing fixture.');
      },
    },
  } as unknown as SourceCircuitArtifact;
}

describe('physical blueprint schematic view', () => {
  test('canvas activation selects without moving the camera while catalog reveal recenters', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const sourceText = `const A = Signal('virtual', 'signal-A');
const near = CC(1 * A).at(0, 0);
const far = CC(2 * A).at(40, 0);`;
    const artifact = compilePhysicalArtifact('physical-selection-camera.factorio.ts', sourceText);
    const selected = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.placement?.x === 40,
    );
    if (selected === undefined) throw new Error('Expected an off-center physical body.');
    const host = new FakeElement('div');
    const selections: (string | undefined)[] = [];
    const view = createView(host, (node) => selections.push(node?.id));
    view.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 1,
    });
    await vi.runAllTimersAsync();
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    let physicalNode = find(host, (element) => element.dataset.nodeId === selected.id);
    if (canvas === undefined || physicalNode === undefined)
      throw new Error('Expected the off-center body and canvas.');
    const initialViewBox = canvas.getAttribute('viewBox');

    physicalNode.click();
    expect(view.selectedNode()?.id).toBe(selected.id);
    expect(selections.at(-1)).toBe(selected.id);
    expect(canvas.getAttribute('viewBox')).toBe(initialViewBox);

    physicalNode = find(host, (element) => element.dataset.nodeId === selected.id)!;
    physicalNode.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    expect(view.selectedNode()?.id).toBe(selected.id);
    expect(canvas.getAttribute('viewBox')).toBe(initialViewBox);

    const reveal = find(host, (element) => element.dataset.catalogNodeId === selected.id);
    if (reveal === undefined) throw new Error('Expected an explicit catalog reveal action.');
    reveal.click();
    expect(canvas.getAttribute('viewBox')).not.toBe(initialViewBox);
  });

  test('selects and reveals the exact physical owner without exporting or replaying again', () => {
    vi.stubGlobal('document', new FakeDocument());
    const projection = vi.spyOn(blueprintJson, 'generateBlueprintJsonProjection');
    const compilation = compileSourceProgram({
      path: 'physical-view.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const output = new Network();
output += CC(3 * A).at(-2.5, 4.25);`,
    });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected a canonical physical view fixture.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    expect(projection).toHaveBeenCalledTimes(1);
    projection.mockClear();
    const selections: (string | undefined)[] = [];
    const host = new FakeElement('div');
    const view = createView(host, (node) => {
      selections.push(node?.id);
    });
    view.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText: 'fixture',
      profileSelectionRevision: 1,
      buildIdentity: 1,
    });
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    if (canvas === undefined) throw new Error('Expected a rendered physical SVG canvas.');
    const pins = canvas
      .descendants()
      .filter((element) => element.tagName === 'rect' && element.dataset.portKey !== undefined);
    expect(pins.length).toBeGreaterThan(0);
    expect(
      pins.every(
        (pin) =>
          pin.getAttribute('width') === pin.getAttribute('height') &&
          Number(pin.getAttribute('width')) <= PHYSICAL_DISPLAY_GEOMETRY.contactRadius * 2,
      ),
    ).toBe(true);
    expect(projection).not.toHaveBeenCalled();
    const initialCatalogButton = find(
      host,
      (element) => element.dataset.catalogNodeId !== undefined,
    );
    if (initialCatalogButton === undefined)
      throw new Error('Expected one searchable native owner.');
    const nodeId = initialCatalogButton.dataset.catalogNodeId!;
    const search = find(
      host,
      (element) => element.getAttribute('aria-label') === 'Search devices and networks',
    );
    if (search === undefined) throw new Error('Expected exact-identity search.');
    expect(search.name).toBe('physical-schematic-search');
    expect(search.autocomplete).toBe('off');
    search.value = nodeId;
    search.dispatch('input');
    const catalogButton = find(host, (element) => element.dataset.catalogNodeId === nodeId);
    if (catalogButton === undefined) throw new Error('Expected the exact search result.');
    catalogButton.click();
    expect(view.selectedNode()?.id).toBe(nodeId);
    expect(selections.at(-1)).toBe(nodeId);
    expect(view.revealNode(nodeId)).toBe(true);
    const physicalNode = find(host, (element) => element.dataset.nodeId === nodeId);
    if (physicalNode === undefined) throw new Error('Expected the selected physical body.');
    physicalNode.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    expect(selections.at(-1)).toBe(nodeId);
    const selectedCanvas = find(host, (element) => element.getAttribute('role') === 'group');
    const selectedPins =
      selectedCanvas
        ?.descendants()
        .filter((element) => element.tagName === 'rect' && element.dataset.portKey !== undefined) ??
      [];
    expect(selectedPins.length).toBeGreaterThan(0);
    expect(
      selectedPins.every(
        (pin) =>
          pin.getAttribute('width') === pin.getAttribute('height') &&
          Number(pin.getAttribute('width')) <= PHYSICAL_DISPLAY_GEOMETRY.contactRadius * 2,
      ),
    ).toBe(true);
    const viewport = find(
      host,
      (element) =>
        element.getAttribute('aria-label')?.startsWith('Physical blueprint viewport') === true,
    );
    if (viewport === undefined) throw new Error('Expected the physical viewport.');
    const before = find(host, (element) => element.getAttribute('role') === 'group')?.getAttribute(
      'viewBox',
    );
    viewport.dispatch('wheel', {
      preventDefault() {},
      clientX: 400,
      clientY: 250,
      deltaY: -120,
    });
    const after = find(host, (element) => element.getAttribute('role') === 'group')?.getAttribute(
      'viewBox',
    );
    expect(after).not.toBe(before);
    expect(view.currentPage()).toEqual({ devices: 0, networks: 0, incidences: 0, wires: 0 });
    expect(projection).not.toHaveBeenCalled();
  });

  test('exposes the selected native device while retaining its source and placement preview', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const artifact = compilePhysicalArtifact('physical-native-inspector.factorio.ts', sampleSource);
    const scene = buildPhysicalBlueprintScene(artifact);
    const device = scene.nodes.find((node) => node.name === 'decider-combinator');
    if (device === undefined) throw new Error('Expected the compiled Gate Decider.');
    const semantic = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.id === device.id,
    );
    if (semantic === undefined || semantic.source === undefined)
      throw new Error('Expected the compiled Decider to keep its source origin.');

    const host = new FakeElement('div');
    let dropped: { readonly x: number; readonly y: number } | undefined;
    const view = createView(host);
    view.setArtifact(artifact, {
      sourceRevision: 7,
      sourceText: sampleSource,
      profileSelectionRevision: 3,
      buildIdentity: 9,
    });
    await vi.runAllTimersAsync();
    const physical = find(host, (element) => element.dataset.nodeId === device.id);
    if (physical === undefined) throw new Error('Expected the compiled Decider body.');
    physical.click();
    expect(view.selectedNode()?.source).toEqual(semantic.source);
    expect(view.physicalNode(device.id)?.native).toBe(device.native);

    const zoomIn = find(host, (element) => element.getAttribute('aria-label') === 'Zoom in');
    if (zoomIn === undefined) throw new Error('Expected schematic zoom controls.');
    view.revealNode(device.id);
    for (let index = 0; index < 12; index += 1) zoomIn.click();
    const currentBody = find(host, (element) => element.dataset.nodeId === device.id);
    const detail = currentBody?.children.find((element) =>
      element.className.includes('physical-device-detail'),
    );
    if (detail === undefined) throw new Error('Expected a fitted Decider detail label.');
    expect(detail.textContent).toBe('1 cond · 1 IF');
    expect(detail.textContent).not.toContain('…');

    view.setPlacementDragTarget({
      nodeId: device.id,
      contextKey: 'native-inspector-preview',
      onDrop: (position) => {
        dropped = position;
      },
    });
    dispatchPlacementDrag(host, device.id, { x: 1, y: 0 });
    expect(dropped).toBeDefined();
    expect(view.physicalNode(device.id)?.native).toBe(device.native);
  });

  test('renders Gate ports as directional squares and anchors the tile grid during camera changes', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const artifact = compilePhysicalArtifact('physical-gate-grid.factorio.ts', sampleSource);
    const scene = buildPhysicalBlueprintScene(artifact);
    const connectedInput = scene.ports.find((port) => port.role === 'input' && port.observed);
    const unusedInput = scene.ports.find((port) => port.role === 'input' && !port.observed);
    if (connectedInput === undefined || unusedInput === undefined)
      throw new Error('Expected the Gate fixture to contain connected and unused inputs.');

    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText: sampleSource,
      profileSelectionRevision: 1,
      buildIdentity: 1,
    });
    await vi.runAllTimersAsync();

    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    if (canvas === undefined || viewport === undefined)
      throw new Error('Expected the compiled Gate schematic and its viewport.');
    const pads = canvas
      .descendants()
      .filter((element) => element.tagName === 'rect' && element.dataset.portKey !== undefined);
    const chevrons = canvas
      .descendants()
      .filter((element) => element.className.includes('physical-port-chevron'));
    expect(scene.nodes.some((node) => node.name === 'decider-combinator')).toBe(true);
    expect(pads.length).toBeGreaterThan(0);
    expect(pads.every((pad) => pad.getAttribute('width') === pad.getAttribute('height'))).toBe(
      true,
    );
    const expectVisiblePortsAtWorldScale = () => {
      const visiblePads = canvas
        .descendants()
        .filter((element) => element.tagName === 'rect' && element.dataset.portKey !== undefined);
      const visibleChevrons = canvas
        .descendants()
        .filter((element) => element.className.includes('physical-port-chevron'));
      expect(visiblePads.length).toBeGreaterThan(0);
      for (const pad of visiblePads)
        expect(Number(pad.getAttribute('width'))).toBeCloseTo(
          PHYSICAL_DISPLAY_GEOMETRY.contactRadius * 2,
          8,
        );
      for (const port of scene.ports) {
        if (port.role !== 'input') continue;
        const chevron = visibleChevrons.find((element) => element.dataset.portKey === port.key);
        if (chevron === undefined) continue;
        const coordinates = chevron
          .getAttribute('d')
          ?.match(/-?\d+(?:\.\d+)?/g)
          ?.map(Number);
        if (coordinates?.length !== 6)
          throw new Error(`Expected an inward chevron for input ${port.key}.`);
        const inward = { x: -port.normal.x, y: -port.normal.y };
        expect(
          (coordinates[2]! - port.anchor.x) * inward.x +
            (coordinates[3]! - port.anchor.y) * inward.y,
        ).toBeCloseTo(PHYSICAL_DISPLAY_GEOMETRY.contactRadius * 0.8 * 0.55, 8);
      }
    };
    expectVisiblePortsAtWorldScale();

    for (const port of scene.ports) {
      const chevron = chevrons.find((element) => element.dataset.portKey === port.key);
      if (port.role === 'input') {
        expect(chevron).toBeDefined();
        expect(chevron?.getAttribute('d')).not.toMatch(/Z/i);
        const coordinates = chevron
          ?.getAttribute('d')
          ?.match(/-?\d+(?:\.\d+)?/g)
          ?.map(Number);
        if (coordinates?.length !== 6)
          throw new Error(`Expected an inward chevron for input ${port.key}.`);
        const inward = { x: -port.normal.x, y: -port.normal.y };
        expect(
          (coordinates[2]! - port.anchor.x) * inward.x +
            (coordinates[3]! - port.anchor.y) * inward.y,
        ).toBeGreaterThan(0);
      } else expect(chevron).toBeUndefined();
    }
    const connectedInputPad = pads.find((pad) => pad.dataset.portKey === connectedInput.key);
    const unusedInputPad = pads.find((pad) => pad.dataset.portKey === unusedInput.key);
    const unusedInputChevron = chevrons.find(
      (element) => element.dataset.portKey === unusedInput.key,
    );
    if (
      connectedInputPad === undefined ||
      unusedInputPad === undefined ||
      unusedInputChevron === undefined
    )
      throw new Error('Expected both connected and unused input markers.');
    expect(connectedInputPad.classList.contains('is-unused')).toBe(false);
    expect(unusedInputPad.classList.contains('is-unused')).toBe(true);
    expect(unusedInputChevron.classList.contains('is-unused')).toBe(true);
    const unusedInputNodeId = scene.nodes.find(
      (node) => node.entityNumber === unusedInput.entityNumber,
    )?.id;
    const accessibleNode = canvas
      .descendants()
      .find((element) => element.dataset.nodeId === unusedInputNodeId);
    expect(accessibleNode?.getAttribute('aria-label')).toContain('known unused');

    const patternInfo = () => {
      const major = find(
        canvas,
        (element) => element.getAttribute('id') === 'physical-tile-pattern',
      );
      const minor = find(
        canvas,
        (element) => element.getAttribute('id') === 'physical-tile-subgrid-pattern',
      );
      const cross = major?.children.find((element) => element.className === 'physical-tile-cross');
      const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
      if (major === undefined || cross === undefined || viewBox?.length !== 4)
        throw new Error('Expected a user-space tile cross pattern.');
      const pixelsPerDisplayUnit = viewport.clientWidth / viewBox[2]!;
      const crossNumbers = cross
        .getAttribute('d')
        ?.match(/-?\d+(?:\.\d+)?/g)
        ?.map(Number);
      if (crossNumbers?.length !== 6) throw new Error('Expected a compensated tile cross.');
      const steps = Number(major.getAttribute('width')) / PHYSICAL_DISPLAY_GEOMETRY.pitch;
      const crossArm = 3.25 / pixelsPerDisplayUnit;
      const crossCenter = crossNumbers[1]!;
      expect(major.getAttribute('patternUnits')).toBe('userSpaceOnUse');
      expect(Number(major.getAttribute('x')) + crossCenter).toBeCloseTo(0, 8);
      expect(Number(major.getAttribute('y')) + crossCenter).toBeCloseTo(0, 8);
      expect(Math.log2(steps)).toBeCloseTo(Math.round(Math.log2(steps)), 8);
      expect(crossNumbers[0]).toBeCloseTo(crossCenter - crossArm, 8);
      expect(crossNumbers[2]).toBeCloseTo(crossCenter + crossArm, 8);
      expect(crossNumbers[3]).toBeCloseTo(crossCenter, 8);
      expect(crossNumbers[4]).toBeCloseTo(crossCenter - crossArm, 8);
      expect(crossNumbers[5]).toBeCloseTo(crossCenter + crossArm, 8);
      expect((crossCenter - crossArm) * pixelsPerDisplayUnit).toBeGreaterThan(0.5);
      expect(
        (steps * PHYSICAL_DISPLAY_GEOMETRY.pitch - crossCenter - crossArm) * pixelsPerDisplayUnit,
      ).toBeGreaterThan(0.5);
      if (minor !== undefined) {
        const dots = minor.children;
        const dotRadius = 1 / pixelsPerDisplayUnit;
        expect(dots).toHaveLength(15);
        expect(Number(minor.getAttribute('x'))).toBeCloseTo(-dotRadius, 8);
        expect(Number(minor.getAttribute('y'))).toBeCloseTo(-dotRadius, 8);
        expect(
          dots.every((dot) => {
            const cx = Number(dot.getAttribute('cx'));
            const cy = Number(dot.getAttribute('cy'));
            const xQuarter = (cx - dotRadius) / PHYSICAL_DISPLAY_GEOMETRY.pitch;
            const yQuarter = (cy - dotRadius) / PHYSICAL_DISPLAY_GEOMETRY.pitch;
            return (
              Math.abs(xQuarter * 4 - Math.round(xQuarter * 4)) < 1e-8 &&
              Math.abs(yQuarter * 4 - Math.round(yQuarter * 4)) < 1e-8 &&
              !(Math.abs(xQuarter) < 1e-8 && Math.abs(yQuarter) < 1e-8) &&
              cx - dotRadius >= -1e-8 &&
              cy - dotRadius >= -1e-8 &&
              cx + dotRadius <= PHYSICAL_DISPLAY_GEOMETRY.pitch + 1e-8 &&
              cy + dotRadius <= PHYSICAL_DISPLAY_GEOMETRY.pitch + 1e-8
            );
          }),
        ).toBe(true);
        expect(Number(dots[0]?.getAttribute('r'))).toBeCloseTo(dotRadius, 8);
        expect(Number(dots[0]?.getAttribute('r')) * pixelsPerDisplayUnit).toBeCloseTo(1, 6);
      }
    };

    const initialViewBox = canvas.getAttribute('viewBox');
    patternInfo();
    const initialMinorPattern = find(
      canvas,
      (element) => element.getAttribute('id') === 'physical-tile-subgrid-pattern',
    );
    if (initialMinorPattern === undefined)
      throw new Error('Expected quarter-tile dots at the fitted Gate zoom.');
    expect(initialMinorPattern.children).toHaveLength(15);
    viewport.dispatch('pointerdown', {
      target: viewport,
      button: 0,
      isPrimary: true,
      pointerId: 31,
      clientX: 350,
      clientY: 220,
    });
    viewport.dispatch('pointermove', { pointerId: 31, clientX: 485, clientY: 245 });
    viewport.dispatch('pointerup', { pointerId: 31 });
    expect(canvas.getAttribute('viewBox')).not.toBe(initialViewBox);
    expect(Number(canvas.getAttribute('viewBox')?.split(' ')[0])).toBeLessThan(0);
    patternInfo();
    viewport.dispatch('wheel', {
      target: viewport,
      preventDefault() {},
      clientX: 400,
      clientY: 250,
      deltaY: -120,
    });
    patternInfo();
    expectVisiblePortsAtWorldScale();
    const zoomIn = find(host, (element) => element.getAttribute('aria-label') === 'Zoom in');
    if (zoomIn === undefined) throw new Error('Expected the schematic zoom-in control.');
    for (let index = 0; index < 12; index += 1) zoomIn.click();
    expectVisiblePortsAtWorldScale();
    patternInfo();
    const fit = find(host, (element) => element.dataset.physicalAction === 'fit');
    if (fit === undefined) throw new Error('Expected Fit to restore the Gate scene camera.');
    fit.click();
    expect(canvas.getAttribute('viewBox')).toBe(initialViewBox);
    patternInfo();
  });

  test('shows endpoint links while automatic routes are pending and exact contacts when complete', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const artifact = compilePhysicalArtifact(
      'automatic-wires-view.factorio.ts',
      automaticArithmeticSource(3),
    );
    const scene = buildPhysicalBlueprintScene(artifact);
    const pendingHost = new FakeElement('div');
    const pendingView = createView(
      pendingHost,
      () => {},
      (routeScene) => ({
        step: () => ({
          done: false,
          completedEdges: 0,
          totalEdges: routeScene.edges.length,
          work: 1,
        }),
        cancel: () => {},
      }),
    );
    pendingView.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText: automaticArithmeticSource(3),
      profileSelectionRevision: 1,
      buildIdentity: 301,
    });

    const pendingLinks = pendingHost
      .descendants()
      .filter((element) => element.dataset.unresolvedEdgeId !== undefined);
    const pendingMarkers = pendingHost
      .descendants()
      .filter((element) => element.className.includes('physical-route-contact'));
    expect(pendingLinks).toHaveLength(4);
    expect(pendingMarkers).toHaveLength(8);
    const pendingCanvas = find(pendingHost, (element) => element.getAttribute('role') === 'group');
    const pendingViewport = find(
      pendingHost,
      (element) => element.className === 'physical-schematic-viewport',
    );
    if (pendingCanvas === undefined || pendingViewport === undefined)
      throw new Error('Expected the pending route viewport.');
    const expectReadableEndpointMarkers = () => {
      const viewBox = pendingCanvas.getAttribute('viewBox')?.split(' ').map(Number);
      if (viewBox?.length !== 4) throw new Error('Expected the pending view camera.');
      const pixelsPerDisplayUnit = pendingViewport.clientWidth / viewBox[2]!;
      const markers = pendingHost
        .descendants()
        .filter((element) => element.className.includes('physical-route-contact'));
      expect(markers.length).toBeGreaterThan(0);
      for (const marker of markers) {
        expect(Number(marker.getAttribute('r'))).toBeCloseTo(
          Math.min(0.2, Math.max(0.083, 5 / pixelsPerDisplayUnit)),
          8,
        );
        expect(marker.getAttribute('vector-effect')).toBe('non-scaling-stroke');
      }
    };
    expectReadableEndpointMarkers();
    pendingViewport.dispatch('wheel', {
      target: pendingViewport,
      preventDefault() {},
      clientX: pendingViewport.clientWidth / 2,
      clientY: pendingViewport.clientHeight / 2,
      deltaY: -120,
    });
    expectReadableEndpointMarkers();
    expect(pendingLinks.every((link) => link.textContent.includes('Pending display route'))).toBe(
      true,
    );
    expect(
      pendingLinks.every((link) => link.getAttribute('aria-label')?.includes('connector')),
    ).toBe(true);
    expect(
      find(pendingHost, (element) => element.className === 'physical-wire-list')?.textContent,
    ).toContain('display routes pending');
    expect(
      pendingHost
        .descendants()
        .some((element) => element.tagName === 'path' && element.dataset.edgeId),
    ).toBe(false);
    pendingView.dispose();

    const finalHost = new FakeElement('div');
    const finalView = createView(finalHost);
    finalView.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText: automaticArithmeticSource(3),
      profileSelectionRevision: 1,
      buildIdentity: 302,
    });
    await vi.runAllTimersAsync();

    expect(finalView.renderCounters()).toMatchObject({ routesBuilt: 4, unresolvedRoutes: 0 });
    for (const edge of scene.edges) {
      const path = find(
        finalHost,
        (element) => element.tagName === 'path' && element.dataset.edgeId === edge.id,
      );
      const fromPort = scene.ports.find(
        (port) => port.key === `${edge.from.entityNumber}:${edge.from.connector}`,
      )!;
      const toPort = scene.ports.find(
        (port) => port.key === `${edge.to.entityNumber}:${edge.to.connector}`,
      )!;
      expect(path?.dataset.fromPortKey).toBe(fromPort.key);
      expect(path?.dataset.toPortKey).toBe(toPort.key);
      expect(
        path?.getAttribute('d')?.startsWith(`M ${fromPort.anchor.x} ${fromPort.anchor.y}`),
      ).toBe(true);
      expect(path?.getAttribute('d')?.endsWith(`L ${toPort.anchor.x} ${toPort.anchor.y}`)).toBe(
        true,
      );
    }
    expect(
      finalHost.descendants().filter((element) => element.dataset.unresolvedEdgeId !== undefined),
    ).toHaveLength(0);
  });

  test('inspects both contacts for pinned failures and shows overlap on both objects', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    for (const [secondX, routed, unresolved] of [
      [2, 0, 2],
      [3, 1, 1],
      [3.5, 1, 1],
      [4, 2, 0],
    ] as const) {
      const host = new FakeElement('div');
      const view = createView(host);
      view.setArtifact(
        compilePhysicalArtifact(
          `pinned-overlap-view-${secondX}.factorio.ts`,
          pinnedArithmeticSource(secondX),
        ),
        {
          sourceRevision: secondX,
          sourceText: pinnedArithmeticSource(secondX),
          profileSelectionRevision: 1,
          buildIdentity: 310 + secondX,
        },
      );
      await vi.runAllTimersAsync();

      expect(view.renderCounters()).toMatchObject({ routesBuilt: 2, unresolvedRoutes: unresolved });
      const warnedNodes = host
        .descendants()
        .filter((element) => element.dataset.placementAdvisoryCode === 'BPPLACE001');
      const unresolvedLinks = host
        .descendants()
        .filter((element) => element.dataset.unresolvedEdgeId !== undefined);
      const contacts = host
        .descendants()
        .filter((element) => element.className.includes('physical-route-contact'));
      if (secondX < 4) {
        expect(warnedNodes).toHaveLength(2);
        expect(warnedNodes.map((node) => node.getAttribute('aria-label'))).toEqual(
          expect.arrayContaining([
            expect.stringContaining('entity 2'),
            expect.stringContaining('entity 3'),
          ]),
        );
        expect(unresolvedLinks).toHaveLength(unresolved);
        expect(contacts).toHaveLength(unresolved * 2);
        expect(unresolvedLinks.every((link) => link.textContent.includes('blocked-escape'))).toBe(
          true,
        );
        if (secondX === 3) {
          const failingLink = unresolvedLinks.find(
            (link) => link.dataset.unresolvedEdgeId === 'wire:1:2:3:3:1',
          );
          expect(failingLink?.textContent).toContain(
            'arithmetic-combinator #2 · output red connector 3',
          );
          expect(failingLink?.textContent).toContain(
            'arithmetic-combinator #3 · input red connector 1',
          );
          failingLink?.click();
          const inspectedContacts = host
            .descendants()
            .filter(
              (element) =>
                element.dataset.edgeId === 'wire:1:2:3:3:1' &&
                element.className.includes('physical-route-contact'),
            );
          expect(inspectedContacts).toHaveLength(2);
          expect(
            inspectedContacts.every((contact) => contact.className.includes('is-inspected')),
          ).toBe(true);
          expect(inspectedContacts.map((contact) => contact.dataset.endpoint).sort()).toEqual([
            'from',
            'to',
          ]);
        }
      } else {
        expect(warnedNodes).toHaveLength(0);
        expect(unresolvedLinks).toHaveLength(0);
        expect(contacts).toHaveLength(0);
      }
      view.dispose();
    }
  });

  test('renders overlap advisories on a candidate placement view before source changes', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const unchangedSource = pinnedArithmeticSource(4);
    const candidateSource = pinnedArithmeticSource(3.5);
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(compilePhysicalArtifact('candidate-placement.factorio.ts', candidateSource), {
      sourceRevision: 1,
      sourceText: candidateSource,
      profileSelectionRevision: 1,
      buildIdentity: 320,
    });
    await vi.runAllTimersAsync();

    expect(unchangedSource).toContain('.at(4, 0.5, 12)');
    expect(candidateSource).toContain('.at(3.5, 0.5, 12)');
    const warnedNodes = host
      .descendants()
      .filter((element) => element.dataset.placementAdvisoryCode === 'BPPLACE001');
    expect(warnedNodes).toHaveLength(2);
    expect(
      warnedNodes.every((node) =>
        node.getAttribute('aria-label')?.includes('native collision is unverified'),
      ),
    ).toBe(true);
    expect(view.renderCounters().unresolvedRoutes).toBe(1);
  });

  test('refines a candidate drag in place while preserving the native camera center through Apply and Undo', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const sourceText = `const A = Signal('virtual', 'signal-A');
const a = CC(5 * A).at(0.5, 0.5);
const b = new Network();
b += (a + 1).at(4, 0.5, 4);`;
    const path = 'repeated-placement-preview.factorio.ts';
    const artifact = compilePhysicalArtifact(path, sourceText);
    const selected = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.placement?.x === 0.5 && node.placementOrigin?.kind === 'direct',
    );
    if (
      selected?.placement === undefined ||
      selected.placementOrigin === undefined ||
      selected.source === undefined
    )
      throw new Error('Expected a directly placed, source-backed first native entity.');
    expect(buildPhysicalBlueprintScene(artifact).nodes.map((node) => node.id)).toContain(
      selected.id,
    );
    const identity = {
      sourceRevision: 1,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 50,
    };
    let currentText = sourceText;
    let currentIdentity = identity;
    let sourceEditIdentity = 1;
    let context: PlacementEditContext = {
      workspace: true,
      sourceFileId: sourceFileId(path),
      currentIdentity,
      artifactIdentity: identity,
      sourceEditIdentity,
      selectedNodeId: selected.id,
      placement: selected.placement,
      placementOrigin: selected.placementOrigin,
      ...(selected.placementOriginInstanceCount === undefined
        ? {}
        : { instanceCount: selected.placementOriginInstanceCount }),
      sourceOrigin: selected.source,
      sourceInstancePath: selected.instancePath,
      ...(selected.sourceOriginInstanceCount === undefined
        ? {}
        : { sourceInstanceCount: selected.sourceOriginInstanceCount }),
    };
    const host = new FakeElement('div');
    let controller: ReturnType<typeof createPlacementEditController> | undefined;
    let displayedCandidate: PlacementCandidate | undefined;
    let displayedArtifact = artifact;
    let candidateDragGeneration = 0;
    const view = createView(host);
    view.setArtifact(artifact, identity);
    await vi.runAllTimersAsync();
    expect(view.revealNode(selected.id)).toBe(true);
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    if (viewport === undefined) throw new Error('Expected the physical schematic viewport.');

    const cameraSnapshot = () => {
      const canvas = find(host, (element) => element.getAttribute('role') === 'group');
      const viewBox = canvas?.getAttribute('viewBox')?.split(' ').map(Number);
      if (viewBox === undefined || viewBox.length !== 4)
        throw new Error('Expected a physical camera viewBox.');
      const scene = buildPhysicalBlueprintScene(displayedArtifact);
      const first = scene.nodes[0]?.position ?? { x: 0, y: 0 };
      const origin = scene.displayGeometrySupported
        ? { x: Math.floor(first.x), y: Math.floor(first.y) }
        : { x: 0, y: 0 };
      const scale = scene.displayGeometrySupported ? PHYSICAL_DISPLAY_GEOMETRY.pitch : 1;
      return {
        center: {
          x: (viewBox[0]! + viewBox[2]! / 2) / scale + origin.x,
          y: (viewBox[1]! + viewBox[3]! / 2) / scale + origin.y,
        },
        zoom: viewport.clientWidth / viewBox[2]!,
        origin,
      };
    };
    viewport.dispatch('wheel', {
      target: viewport,
      preventDefault() {},
      clientX: 400,
      clientY: 250,
      deltaY: 120,
    });
    const anchoredCamera = cameraSnapshot();

    const editor: PlacementEditEditor = {
      getValue: () => currentText,
      replaceRanges: vi.fn((ranges: Parameters<PlacementEditEditor['replaceRanges']>[0]) => {
        currentText = ranges.reduce(
          (text: string, range) =>
            `${text.slice(0, range.from)}${range.insert}${text.slice(range.to)}`,
          currentText,
        );
        currentIdentity = {
          ...currentIdentity,
          sourceRevision: currentIdentity.sourceRevision + 1,
          sourceText: currentText,
          buildIdentity: currentIdentity.buildIdentity + 1,
        };
        sourceEditIdentity += 1;
        context = { ...context, currentIdentity, sourceEditIdentity };
      }),
    };
    const pendingCompiles: {
      readonly proposal: PlacementEditProposal;
      readonly resolve: (candidate: PlacementCandidate) => void;
    }[] = [];
    const syncView = (state: PlacementEditControllerState): void => {
      if (state.candidate !== displayedCandidate) {
        if (state.candidate === undefined) {
          view.clearPreview();
          displayedCandidate = undefined;
          displayedArtifact = artifact;
        } else if (
          view.previewArtifact(
            state.candidate.artifact,
            state.candidate.identity,
            state.candidate.selectedNodeId,
          )
        ) {
          displayedCandidate = state.candidate;
          displayedArtifact = state.candidate.artifact;
          candidateDragGeneration += 1;
          view.setPlacementDragTarget({
            nodeId: state.candidate.selectedNodeId,
            contextKey: `candidate:${candidateDragGeneration}`,
            onDrop: ({ x, y }) => controller?.preview(x, y),
          });
        }
      }
      if (
        state.status ===
          'Placement applied. Undo is available while the source remains unchanged.' ||
        state.status === 'Placement edit undone.'
      ) {
        context = { ...context, artifactIdentity: currentIdentity };
        view.preserveCameraOnNextArtifact();
        displayedArtifact = compilePhysicalArtifact(path, currentText);
        view.setArtifact(displayedArtifact, currentIdentity);
      }
    };
    controller = createPlacementEditController(
      () => context,
      editor,
      syncView,
      (proposal) => new Promise((resolve) => pendingCompiles.push({ proposal, resolve })),
    );
    const resolveCandidate = (index: number): PlacementCandidate => {
      const pending = pendingCompiles[index];
      if (pending === undefined) throw new Error(`Expected candidate compile ${index + 1}.`);
      const candidateArtifact = compilePhysicalArtifact(path, pending.proposal.resultText);
      const verified = verifyPlacementCandidate(artifact, candidateArtifact, pending.proposal, {
        ...pending.proposal.context.currentIdentity,
        sourceText: pending.proposal.resultText,
        buildIdentity: pending.proposal.context.currentIdentity.buildIdentity + index + 1,
      });
      if (!verified.ok) throw new Error(verified.reason);
      pending.resolve(verified.candidate);
      return verified.candidate;
    };
    const candidatePosition = (candidate: PlacementCandidate) =>
      buildPhysicalBlueprintScene(candidate.artifact).nodes.find(
        (node) => node.id === candidate.selectedNodeId,
      )?.position;
    const settle = async (): Promise<void> => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.runAllTimersAsync();
      await Promise.resolve();
    };
    view.setPlacementDragTarget({
      nodeId: selected.id,
      contextKey: 'accepted-source-placement',
      onDrop: ({ x, y }) => controller?.preview(x, y),
    });

    const firstDrop = dispatchPlacementDrag(host, selected.id, { x: -1, y: 0 });
    expect(firstDrop).toMatchObject({ x: -0.5, y: 0.5 });
    await Promise.resolve();
    await Promise.resolve();
    const firstCandidate = resolveCandidate(0);
    await settle();
    expect(controller.state().candidate).toBe(firstCandidate);
    expect(currentText).toBe(sourceText);
    expect(candidatePosition(firstCandidate)).toEqual({ x: -0.5, y: 0.5 });
    expect(view.selectedNode()?.placement).toMatchObject({ x: 0.5, y: 0.5 });
    expect(cameraSnapshot().origin).toEqual({ x: -1, y: 0 });
    expect(cameraSnapshot().center.x).toBeCloseTo(anchoredCamera.center.x, 8);
    expect(cameraSnapshot().center.y).toBeCloseTo(anchoredCamera.center.y, 8);
    expect(cameraSnapshot().zoom).toBeCloseTo(anchoredCamera.zoom, 8);

    const secondDrop = dispatchPlacementDrag(host, firstCandidate.selectedNodeId, {
      x: -1,
      y: 0,
    });
    expect(secondDrop).toMatchObject({ x: -1.5, y: 0.5 });
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state()).toMatchObject({
      candidate: firstCandidate,
      compilingCandidate: true,
    });
    expect(controller.state().proposal).toBeUndefined();
    expect(candidatePosition(firstCandidate)).toEqual({ x: -0.5, y: 0.5 });
    expect(view.selectedNode()?.placement).toMatchObject({ x: 0.5, y: 0.5 });
    expect(currentText).toBe(sourceText);
    const latestCandidate = resolveCandidate(1);
    await settle();
    expect(controller.state().candidate).toBe(latestCandidate);
    expect(controller.state().proposal?.values.requested).toEqual({ x: -1.5, y: 0.5 });
    expect(candidatePosition(latestCandidate)).toEqual({ x: -1.5, y: 0.5 });
    expect(cameraSnapshot().origin).toEqual({ x: -2, y: 0 });
    expect(cameraSnapshot().center.x).toBeCloseTo(anchoredCamera.center.x, 8);
    expect(cameraSnapshot().center.y).toBeCloseTo(anchoredCamera.center.y, 8);
    expect(cameraSnapshot().zoom).toBeCloseTo(anchoredCamera.zoom, 8);
    expect(currentText).toBe(sourceText);

    if (latestCandidate.requiresWarningAcceptance) controller.acceptWarnings(true);
    controller.apply();
    expect(currentText).toContain('CC(5 * A).at(-1.5, 0.5)');
    expect(currentText).not.toContain('CC(5 * A).at(-0.5, 0.5)');
    expect(editor.replaceRanges).toHaveBeenCalledTimes(1);
    await settle();
    expect(cameraSnapshot().center.x).toBeCloseTo(anchoredCamera.center.x, 8);
    expect(cameraSnapshot().center.y).toBeCloseTo(anchoredCamera.center.y, 8);
    expect(cameraSnapshot().zoom).toBeCloseTo(anchoredCamera.zoom, 8);

    controller.undo();
    expect(currentText).toBe(sourceText);
    expect(editor.replaceRanges).toHaveBeenCalledTimes(2);
    await settle();
    expect(cameraSnapshot().center.x).toBeCloseTo(anchoredCamera.center.x, 8);
    expect(cameraSnapshot().center.y).toBeCloseTo(anchoredCamera.center.y, 8);
    expect(cameraSnapshot().zoom).toBeCloseTo(anchoredCamera.zoom, 8);

    view.setPlacementDragTarget({
      nodeId: selected.id,
      contextKey: 'accepted-source-after-undo',
      onDrop: ({ x, y }) => controller?.preview(x, y),
    });
    dispatchPlacementDrag(host, selected.id, { x: 1, y: 0 });
    await Promise.resolve();
    await Promise.resolve();
    resolveCandidate(2);
    await settle();
    const cancelCamera = cameraSnapshot();
    expect(cancelCamera.origin.x).toBe(1);
    controller.cancel();
    expect(currentText).toBe(sourceText);
    expect(controller.state().candidate).toBeUndefined();
    expect(view.currentIdentity()?.sourceText).toBe(sourceText);
    expect(cameraSnapshot().center.x).toBeCloseTo(cancelCamera.center.x, 8);
    expect(cameraSnapshot().center.y).toBeCloseTo(cancelCamera.center.y, 8);
    expect(cameraSnapshot().zoom).toBeCloseTo(cancelCamera.zoom, 8);
  });

  test('the Preview action shows the pinned overlap and requires warning acceptance before Apply', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const sourceText = pinnedArithmeticSource(4);
    const artifact = compilePhysicalArtifact('pinned-preview-action.factorio.ts', sourceText);
    const selected = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.placement?.x === 4 && node.placementOrigin?.kind === 'direct',
    );
    if (
      selected?.placement === undefined ||
      selected.placementOrigin === undefined ||
      selected.source === undefined
    )
      throw new Error('Expected a directly placed source-backed object at x=4.');
    const identity = {
      sourceRevision: 1,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 320,
    };
    let currentText = sourceText;
    let currentIdentity = identity;
    let sourceEditIdentity = 1;
    let context: PlacementEditContext = {
      workspace: true,
      sourceFileId: sourceFileId('pinned-preview-action.factorio.ts'),
      currentIdentity,
      artifactIdentity: identity,
      sourceEditIdentity,
      selectedNodeId: selected.id,
      placement: selected.placement,
      placementOrigin: selected.placementOrigin,
      ...(selected.placementOriginInstanceCount === undefined
        ? {}
        : { instanceCount: selected.placementOriginInstanceCount }),
      sourceOrigin: selected.source,
      sourceInstancePath: selected.instancePath,
      ...(selected.sourceOriginInstanceCount === undefined
        ? {}
        : { sourceInstanceCount: selected.sourceOriginInstanceCount }),
    };
    const host = new FakeElement('div');
    const selections: (string | undefined)[] = [];
    const view = createView(host, (node) => selections.push(node?.id));
    view.setArtifact(artifact, identity);
    expect(view.revealNode(selected.id)).toBe(true);
    const acceptedSelectionCount = selections.length;

    const x = new FakeElement('input');
    const y = new FakeElement('input');
    const preview = new FakeElement('button');
    const cancel = new FakeElement('button');
    const apply = new FakeElement('button');
    const undo = new FakeElement('button');
    x.value = '3';
    y.value = '0.5';
    let controller: ReturnType<typeof createPlacementEditController>;
    const editor: PlacementEditEditor = {
      getValue: () => currentText,
      replaceRanges: (ranges) => {
        currentText = ranges.reduce(
          (text, range) => `${text.slice(0, range.from)}${range.insert}${text.slice(range.to)}`,
          currentText,
        );
        currentIdentity = {
          ...currentIdentity,
          sourceRevision: currentIdentity.sourceRevision + 1,
          sourceText: currentText,
        };
        sourceEditIdentity += 1;
        context = { ...context, currentIdentity, sourceEditIdentity };
        controller.sourceChanged();
      },
    };
    let candidateCompileCount = 0;
    controller = createPlacementEditController(
      () => context,
      editor,
      (state) => {
        if (state.candidate === undefined) view.clearPreview();
        else
          view.previewArtifact(
            state.candidate.artifact,
            state.candidate.identity,
            state.candidate.selectedNodeId,
          );
      },
      async (proposal) => {
        candidateCompileCount += 1;
        const candidateArtifact = compilePhysicalArtifact(
          'pinned-preview-action.factorio.ts',
          proposal.resultText,
        );
        const result = verifyPlacementCandidate(artifact, candidateArtifact, proposal, {
          ...proposal.context.currentIdentity,
          sourceText: proposal.resultText,
          buildIdentity: proposal.context.currentIdentity.buildIdentity + 1,
        });
        if (!result.ok) throw new Error(result.reason);
        return result.candidate;
      },
    );
    bindPlacementEditControls({ x, y, preview, cancel, apply, undo }, controller);

    view.setPlacementDragTarget({
      nodeId: selected.id,
      contextKey: 'pinned-source-placement',
      onDrop: ({ x: nextX, y: nextY }) => controller.preview(nextX, nextY),
    });
    const dragResult = dispatchPlacementDrag(
      host,
      selected.id,
      { x: -1, y: 0 },
      {
        onMove: () => {
          expect(candidateCompileCount).toBe(0);
          expect(currentText).toBe(sourceText);
          expect(
            find(host, (element) => element.dataset.placementGhostNodeId === selected.id),
          ).toBeDefined();
        },
      },
    );
    expect(dragResult).toMatchObject({ x: 3, y: 0.5 });
    expect(candidateCompileCount).toBe(0);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    await Promise.resolve();

    expect(candidateCompileCount).toBe(1);
    expect(controller.state().candidate?.requiresWarningAcceptance).toBe(true);
    expect(currentText).toBe(sourceText);
    expect(selections).toHaveLength(acceptedSelectionCount);
    expect(view.selectedNode()?.placement?.x).toBe(4);
    const banner = find(
      host,
      (element) => element.className === 'physical-placement-preview-banner',
    );
    expect(banner?.hidden).toBe(false);
    const warnings = host
      .descendants()
      .filter((element) => element.dataset.placementAdvisoryCode === 'BPPLACE001');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.some((node) => node.getAttribute('aria-label')?.includes('entity 3'))).toBe(
      true,
    );

    controller.apply();
    expect(currentText).toBe(sourceText);
    controller.acceptWarnings(true);
    controller.apply();
    expect(currentText).toContain('.at(3, 0.5, 12)');
    expect(banner?.hidden).toBe(true);
  });

  test.each([
    {
      kind: 'Arithmetic',
      sourceText:
        "const A = Signal('virtual', 'signal-A');\nconst input = new Network(), output = new Network();\noutput += (input[A] + 1);\nfor (let k = 1; k <= 3; k++) output += input[A] + k;",
    },
    {
      kind: 'Decider',
      sourceText:
        "const A = Signal('virtual', 'signal-A');\nconst input = new Network(), output = new Network();\noutput += when(input[A] > 0).then(input[A]);\nfor (let k = 1; k <= 3; k++) output += input[A] + k;",
    },
  ])(
    'drags an eligible automatic $kind producer as a single placement request',
    async ({ kind, sourceText }) => {
      vi.stubGlobal('document', new FakeDocument());
      vi.useFakeTimers();
      const path = `automatic-${kind.toLowerCase()}-drag.factorio.ts`;
      const artifact = compilePhysicalArtifact(path, sourceText);
      const uniqueAutomaticExpressionEnd = sourceText.indexOf('for (');
      const producer = buildCircuitSchematicScene(artifact).nodes.find(
        (node) =>
          node.kind === 'producer' &&
          node.source !== undefined &&
          node.source.start < uniqueAutomaticExpressionEnd,
      );
      if (producer?.source === undefined)
        throw new Error(`Expected an automatically placed source-backed ${kind} producer.`);
      const identity = {
        sourceRevision: 1,
        sourceText,
        profileSelectionRevision: 2,
        buildIdentity: 12,
      };
      const context: PlacementEditContext = {
        workspace: true,
        sourceFileId: sourceFileId(path),
        currentIdentity: identity,
        artifactIdentity: identity,
        sourceEditIdentity: 4,
        selectedNodeId: producer.id,
        sourceOrigin: producer.source,
        sourceInstancePath: producer.instancePath,
        ...(producer.sourceOriginInstanceCount === undefined
          ? {}
          : { sourceInstanceCount: producer.sourceOriginInstanceCount }),
      };

      const host = new FakeElement('div');
      const view = createView(host);
      view.setArtifact(artifact, identity);
      await vi.runAllTimersAsync();
      expect(view.revealNode(producer.id)).toBe(true);
      const selected = view.selectedNode();
      if (selected?.placement === undefined)
        throw new Error('Expected a physical placement for the selected automatic producer.');
      const currentContext: PlacementEditContext = { ...context, placement: selected.placement };
      expect(inspectPlacementEditCapability(currentContext).kind).toBe('insert-at');
      const drops: { x: number; y: number }[] = [];
      view.setPlacementDragTarget({
        nodeId: producer.id,
        contextKey: `automatic-${kind.toLowerCase()}-live`,
        onDrop: (position) => drops.push(position),
      });
      const wireBefore = find(host, (element) => element.dataset.edgeId !== undefined);
      if (wireBefore === undefined) throw new Error('Expected routed wire DOM for the fixture.');
      const viewBoxBeforeDrag = find(
        host,
        (element) => element.getAttribute('role') === 'group',
      )?.getAttribute('viewBox');

      const result = dispatchPlacementDrag(
        host,
        producer.id,
        { x: 2, y: -1 },
        { pointerType: 'mouse' },
      );
      expect(result.startViewBox).toBe(viewBoxBeforeDrag);
      expect(result).toMatchObject({
        x: selected.placement.x + 2,
        y: selected.placement.y - 1,
      });
      expect(drops).toEqual([{ x: selected.placement.x + 2, y: selected.placement.y - 1 }]);
      expect(find(host, (element) => element.dataset.edgeId !== undefined)).toBe(wireBefore);
    },
  );

  test('snaps a fractional negative placement through zoom and viewport resize for touch input', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const sourceText = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A).at(-0.5, 1.25);
const output = (input + 1).at(-2.5, -1.25, 4);`;
    const artifact = compilePhysicalArtifact('fractional-placement-drag.factorio.ts', sourceText);
    const selected = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.placement?.x === -2.5 && node.placementOrigin?.kind === 'direct',
    );
    if (selected?.placement === undefined)
      throw new Error('Expected the negative fractional direct placement.');
    const host = new FakeElement('div');
    const view = createView(host);
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    if (viewport === undefined) throw new Error('Expected the physical viewport.');
    viewport.clientWidth = 560;
    viewport.clientHeight = 360;
    view.setArtifact(artifact, {
      sourceRevision: 3,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 8,
    });
    await vi.runAllTimersAsync();
    expect(view.revealNode(selected.id)).toBe(true);
    viewport.dispatch('wheel', {
      target: viewport,
      preventDefault() {},
      clientX: 280,
      clientY: 180,
      deltaY: -120,
    });
    viewport.clientWidth = 500;
    viewport.clientHeight = 320;
    FakeResizeObserver.instances[0]?.trigger();

    let drops = 0;
    let droppedPosition: { x: number; y: number } | undefined;
    view.setPlacementDragTarget({
      nodeId: selected.id,
      contextKey: 'fractional-after-resize',
      onDrop: (position) => {
        drops += 1;
        droppedPosition = position;
      },
    });
    const result = dispatchPlacementDrag(
      host,
      selected.id,
      { x: 2, y: 1 },
      { pointerType: 'touch', pointerId: 93 },
    );
    expect(result).toMatchObject({ x: -0.5, y: -0.25 });
    expect(drops).toBe(1);
    expect(droppedPosition).toEqual({ x: -0.5, y: -0.25 });
  });

  test('cancels placement ghosts and retains ordinary background camera pan', () => {
    vi.stubGlobal('document', new FakeDocument());
    const sourceText = pinnedArithmeticSource(4);
    const artifact = compilePhysicalArtifact('placement-drag-cancel.factorio.ts', sourceText);
    const selected = buildCircuitSchematicScene(artifact).nodes.find(
      (node) => node.placement?.x === 4 && node.placementOrigin?.kind === 'direct',
    );
    if (selected?.placement === undefined)
      throw new Error('Expected a directly placed source-backed object.');
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(artifact, {
      sourceRevision: 1,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 5,
    });
    expect(view.revealNode(selected.id)).toBe(true);
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    if (viewport === undefined || canvas === undefined)
      throw new Error('Expected the physical viewport and canvas.');
    const drops: { x: number; y: number }[] = [];
    const setTarget = (contextKey: string): void =>
      view.setPlacementDragTarget({
        nodeId: selected.id,
        contextKey,
        onDrop: (position) => drops.push(position),
      });
    const { node: thresholdNode, center: thresholdCenter } = physicalNodeCenter(host, selected.id);
    const thresholdStart = schematicPointerPoint(viewport, canvas, thresholdCenter);
    viewport.dispatch('pointerdown', {
      target: thresholdNode,
      button: 0,
      isPrimary: true,
      pointerId: 100,
      clientX: thresholdStart.x,
      clientY: thresholdStart.y,
    });
    viewport.dispatch('pointermove', {
      pointerId: 100,
      clientX: thresholdStart.x + 3,
      clientY: thresholdStart.y,
    });
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );
    viewport.dispatch('pointerup', { pointerId: 100 });
    expect(drops).toHaveLength(0);
    const begin = (pointerId: number): { readonly x: number; readonly y: number } => {
      const { node, center } = physicalNodeCenter(host, selected.id);
      const start = schematicPointerPoint(viewport, canvas, center);
      const viewBox = canvas.getAttribute('viewBox')!.split(' ').map(Number);
      const movement = PHYSICAL_DISPLAY_GEOMETRY.pitch * 1.2;
      const end = {
        x: start.x + movement * (viewport.clientWidth / viewBox[2]!),
        y: start.y,
      };
      viewport.dispatch('pointerdown', {
        target: node,
        button: 0,
        isPrimary: true,
        pointerId,
        clientX: start.x,
        clientY: start.y,
      });
      viewport.dispatch('pointermove', { pointerId, clientX: end.x, clientY: end.y });
      expect(
        find(host, (element) => element.dataset.placementGhostNodeId === selected.id),
      ).toBeDefined();
      return end;
    };
    setTarget('cancel-test');
    const initialViewBox = canvas.getAttribute('viewBox');
    begin(101);
    viewport.dispatch('pointercancel', { pointerId: 202 });
    viewport.dispatch('lostpointercapture', { pointerId: 202 });
    expect(
      find(host, (element) => element.dataset.placementGhostNodeId === selected.id),
    ).toBeDefined();
    viewport.dispatch('pointercancel', { pointerId: 101 });
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );
    expect(canvas.getAttribute('viewBox')).toBe(initialViewBox);

    begin(102);
    viewport.dispatch('lostpointercapture', { pointerId: 102 });
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );
    begin(103);
    viewport.dispatch('keydown', { target: viewport, key: 'Escape', preventDefault() {} });
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );

    begin(104);
    setTarget('selection-or-context-changed');
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );
    expect(drops).toHaveLength(0);

    begin(105);
    view.setArtifact(artifact, {
      sourceRevision: 2,
      sourceText,
      profileSelectionRevision: 1,
      buildIdentity: 6,
    });
    expect(find(host, (element) => element.dataset.placementGhostNodeId !== undefined)).toBe(
      undefined,
    );

    const beforePan = canvas.getAttribute('viewBox');
    viewport.dispatch('pointerdown', {
      target: viewport,
      button: 0,
      isPrimary: true,
      pointerId: 105,
      clientX: 350,
      clientY: 250,
    });
    viewport.dispatch('pointermove', {
      pointerId: 105,
      clientX: 390,
      clientY: 270,
    });
    viewport.dispatch('pointerup', { pointerId: 105 });
    expect(canvas.getAttribute('viewBox')).not.toBe(beforePan);
  });

  test('fits complete physical bounds before zooming to a crossing wire without its endpoints', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'crossing wire fixture',
      profileSelectionRevision: 1,
      buildIdentity: 3,
    });
    await vi.runAllTimersAsync();
    expect(view.renderCounters()).toMatchObject({
      visibleNodes: 2,
      materializedNodes: 2,
      visibleEdges: 1,
      materializedEdges: 1,
      routesBuilt: 1,
      unresolvedRoutes: 0,
    });
    expect(view.renderCounters().routeWork).toBeGreaterThan(0);
    expect(view.renderCounters().maxRouteSliceWork).toBeGreaterThan(0);
    expect(find(host, (element) => element.dataset.edgeId === 'wire:0:1:1:2:1')).toBeDefined();
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    const viewBox = canvas?.getAttribute('viewBox')?.split(' ').map(Number);
    expect(viewBox).toHaveLength(4);
    expect(viewBox?.[0]).toBeLessThan(0);
    expect(viewBox?.[0]! + viewBox?.[2]!).toBeGreaterThan(150);
    const initialViewBox = canvas?.getAttribute('viewBox');
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    if (viewport === undefined) throw new Error('Expected the camera viewport.');
    for (let index = 0; index < 12; index += 1)
      viewport.dispatch('wheel', {
        target: viewport,
        preventDefault() {},
        clientX: 400,
        clientY: 250,
        deltaY: -120,
      });
    expect(view.renderCounters()).toMatchObject({ visibleNodes: 0, visibleEdges: 1 });
    expect(find(host, (element) => element.dataset.edgeId === 'wire:0:1:1:2:1')).toBeDefined();
    viewport.dispatch('pointerdown', {
      button: 0,
      clientX: 400,
      clientY: 250,
      pointerId: 1,
      target: viewport,
    });
    viewport.dispatch('pointermove', { clientX: 440, clientY: 250 });
    viewport.dispatch('pointerup');
    expect(canvas?.getAttribute('viewBox')).not.toBe(initialViewBox);
    const fit = find(host, (element) => element.dataset.physicalAction === 'fit');
    if (fit === undefined) throw new Error('Expected Fit to restore scene bounds.');
    fit.click();
    expect(canvas?.getAttribute('viewBox')).toBe(initialViewBox);
    viewport.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
    expect(canvas?.getAttribute('viewBox')).not.toBe(initialViewBox);
    fit.click();
    expect(canvas?.getAttribute('viewBox')).toBe(initialViewBox);
  });

  test('keeps a mandatory green circuit wire identified by kind and color', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(crossingWireArtifact(0, 'mandatory-circuit', 2), {
      sourceRevision: 4,
      sourceText: 'mandatory green wire',
      profileSelectionRevision: 1,
      buildIdentity: 12,
    });
    await vi.runAllTimersAsync();
    const edge = find(host, (element) => element.dataset.edgeId === 'wire:0:1:2:2:2');
    expect(edge?.className.split(/\s+/)).toEqual(
      expect.arrayContaining([
        'physical-wire',
        'physical-wire-mandatory-circuit',
        'physical-wire-green',
      ]),
    );
  });

  test('masks only the selected same-color underpass across multiple crossings', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const host = new FakeElement('div');
    const artifact = multipleCrossingWireArtifact();
    const fixtureScene = buildPhysicalBlueprintScene(artifact);
    const [underEdge, neighborEdge, firstOverEdge, secondOverEdge, junctionEdgeA, junctionEdgeB] =
      fixtureScene.edges;
    if (
      underEdge === undefined ||
      neighborEdge === undefined ||
      firstOverEdge === undefined ||
      secondOverEdge === undefined ||
      junctionEdgeA === undefined ||
      junctionEdgeB === undefined
    )
      throw new Error('Expected the multi-wire crossing fixture.');
    expect(
      [underEdge, neighborEdge, firstOverEdge, secondOverEdge].map((edge) => edge.color),
    ).toEqual(['red', 'red', 'red', 'red']);
    expect(
      new Set(
        [underEdge, neighborEdge, firstOverEdge, secondOverEdge].map(
          (edge) => edge.electricalGroupId,
        ),
      ).size,
    ).toBe(4);
    expect(junctionEdgeA.electricalGroupId).toBe(junctionEdgeB.electricalGroupId);
    let firstCrossing: { readonly x: number; readonly y: number } | undefined;
    const expectedPaths = new Map<string, string>();
    const routeJobFactory: PhysicalBlueprintRouteJobFactory = (scene) => {
      const job = createPhysicalBlueprintRouteJob(scene);
      return {
        step: () => {
          const result = job.step();
          if (result.layout === undefined) return result;
          const portFor = (edgeIndex: number, endpoint: 'from' | 'to') => {
            const edge = scene.edges[edgeIndex]!;
            const reference = edge[endpoint];
            const port = scene.ports.find(
              (candidate) => candidate.key === `${reference.entityNumber}:${reference.connector}`,
            );
            if (port === undefined) throw new Error(`Missing ${endpoint} port for ${edge.id}.`);
            return port;
          };
          const underFrom = portFor(0, 'from');
          const underTo = portFor(0, 'to');
          const startX = Math.min(underFrom.escape.x, underTo.escape.x);
          const endX = Math.max(underFrom.escape.x, underTo.escape.x);
          const underY = (underFrom.escape.y + underTo.escape.y) / 2;
          const x1 = startX + (endX - startX) * 0.4;
          const x2 = startX + (endX - startX) * 0.6;
          firstCrossing = { x: x1, y: underY };
          const routePoints = new Map<
            string,
            readonly { readonly x: number; readonly y: number }[]
          >([
            [
              underEdge.id,
              [
                underFrom.anchor,
                underFrom.escape,
                { x: startX, y: underY },
                { x: endX, y: underY },
                underTo.escape,
                underTo.anchor,
              ],
            ],
          ]);
          const neighborFrom = portFor(1, 'from');
          const neighborTo = portFor(1, 'to');
          const neighborY = underY + 0.09375;
          routePoints.set(neighborEdge.id, [
            neighborFrom.anchor,
            neighborFrom.escape,
            { x: startX, y: neighborY },
            { x: endX, y: neighborY },
            neighborTo.escape,
            neighborTo.anchor,
          ]);
          const verticalClearance = (edgeIndex: number) => {
            const from = portFor(edgeIndex, 'from');
            const to = portFor(edgeIndex, 'to');
            const top = Math.min(from.escape.y, to.escape.y);
            const bottom = Math.max(from.escape.y, to.escape.y);
            routePoints.set(scene.edges[edgeIndex]!.id, [
              from.anchor,
              from.escape,
              { x: edgeIndex === 2 ? x1 : x2, y: top },
              { x: edgeIndex === 2 ? x1 : x2, y: bottom },
              to.escape,
              to.anchor,
            ]);
            return Math.min(underY - top, bottom - underY);
          };
          const firstOverClearance = verticalClearance(2);
          const secondOverClearance = verticalClearance(3);
          const junctionSource = portFor(4, 'from');
          const junctionTargetA = portFor(4, 'to');
          const junctionTargetB = portFor(5, 'to');
          const junctionPoint = {
            x: junctionSource.escape.x + 1,
            y: junctionSource.escape.y + 1,
          };
          const branchPoints = (target: typeof junctionTargetA, branchX: number) => [
            junctionSource.anchor,
            junctionSource.escape,
            { x: junctionPoint.x, y: junctionSource.escape.y },
            junctionPoint,
            { x: branchX, y: junctionPoint.y },
            { x: target.escape.x, y: junctionPoint.y },
            target.escape,
            target.anchor,
          ];
          routePoints.set(junctionEdgeA.id, branchPoints(junctionTargetA, junctionPoint.x + 1));
          routePoints.set(junctionEdgeB.id, branchPoints(junctionTargetB, junctionPoint.x + 3));
          const boundsFor = (points: readonly { readonly x: number; readonly y: number }[]) =>
            points.reduce(
              (bounds, point) => ({
                left: Math.min(bounds.left, point.x),
                top: Math.min(bounds.top, point.y),
                right: Math.max(bounds.right, point.x),
                bottom: Math.max(bounds.bottom, point.y),
              }),
              {
                left: Number.POSITIVE_INFINITY,
                top: Number.POSITIVE_INFINITY,
                right: Number.NEGATIVE_INFINITY,
                bottom: Number.NEGATIVE_INFINITY,
              },
            );
          const routes = result.layout.routes.map((route) => {
            const points = routePoints.get(route.edgeId);
            if (points === undefined) return route;
            expectedPaths.set(
              route.edgeId,
              points
                .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
                .join(' '),
            );
            return { ...route, points, bounds: boundsFor(points) };
          });
          return {
            ...result,
            layout: {
              ...result.layout,
              routes,
              crossings: [
                {
                  point: { x: x1, y: underY },
                  underEdgeId: underEdge.id,
                  overEdgeId: firstOverEdge.id,
                  underOrientation: 'horizontal' as const,
                  underClearance: Math.min(x1 - startX, endX - x1),
                  overClearance: firstOverClearance,
                },
                {
                  point: { x: x2, y: underY },
                  underEdgeId: underEdge.id,
                  overEdgeId: secondOverEdge.id,
                  underOrientation: 'horizontal' as const,
                  underClearance: Math.min(x2 - startX, endX - x2),
                  overClearance: secondOverClearance,
                },
              ],
              junctions: [
                {
                  point: junctionPoint,
                  rootPortKey: junctionSource.key,
                  edgeIds: [junctionEdgeA.id, junctionEdgeB.id],
                },
              ],
            },
          };
        },
        cancel: () => job.cancel(),
      };
    };
    const view = createView(host, () => {}, routeJobFactory);
    view.setArtifact(artifact, {
      sourceRevision: 11,
      sourceText: 'edge-scoped crossing mask fixture',
      profileSelectionRevision: 1,
      buildIdentity: 22,
    });
    await vi.runAllTimersAsync();

    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    let underPath = find(host, (element) => element.dataset.edgeId === underEdge.id);
    let neighborPath = find(host, (element) => element.dataset.edgeId === neighborEdge.id);
    let firstMask = find(
      host,
      (element) =>
        element.className === 'physical-wire-crossing-mask' &&
        element.dataset.crossingUnderEdgeId === underEdge.id,
    );
    if (
      viewport === undefined ||
      canvas === undefined ||
      underPath === undefined ||
      neighborPath === undefined ||
      firstMask === undefined ||
      firstCrossing === undefined
    )
      throw new Error('Expected edge-scoped masks and continuous route geometry.');
    expect(firstMask.getAttribute('mask-type')).toBe('luminance');
    expect(
      firstMask.children.filter((child) => child.className === 'physical-wire-crossing-mask-gap'),
    ).toHaveLength(2);
    expect(underPath.getAttribute('mask')).toBe(`url(#${firstMask.getAttribute('id')})`);
    expect(neighborPath.getAttribute('mask')).toBeNull();
    expect(
      find(host, (element) => element.dataset.edgeId === firstOverEdge.id)?.getAttribute('mask'),
    ).toBeNull();
    expect(
      find(host, (element) => element.dataset.edgeId === secondOverEdge.id)?.getAttribute('mask'),
    ).toBeNull();
    expect(expectedPaths.get(underEdge.id)).toBe(underPath.getAttribute('d'));
    expect(expectedPaths.get(neighborEdge.id)).toBe(neighborPath.getAttribute('d'));
    expect(
      find(host, (element) => element.dataset.edgeId === firstOverEdge.id)?.getAttribute('d'),
    ).toBe(expectedPaths.get(firstOverEdge.id));
    expect(
      find(host, (element) => element.dataset.edgeId === secondOverEdge.id)?.getAttribute('d'),
    ).toBe(expectedPaths.get(secondOverEdge.id));
    expect(
      host
        .descendants()
        .some((element) => element.className.includes('physical-wire-crossing-overpass')),
    ).toBe(false);
    expect(
      find(host, (element) => element.className.includes('physical-wire-junction-red')),
    ).toBeDefined();
    expect(host.descendants().some((element) => element.className === 'physical-tile-cross')).toBe(
      true,
    );
    expect(
      find(host, (element) => element.className === 'physical-wire-crossing-gap'),
    ).toBeUndefined();

    const pixelX = () => {
      const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
      if (viewBox === undefined || viewBox.length !== 4)
        throw new Error('Expected the schematic camera viewBox.');
      return ((firstCrossing!.x - viewBox[0]!) / viewBox[2]!) * viewport.clientWidth;
    };
    const initialPixelX = pixelX();
    viewport.dispatch('pointerdown', {
      button: 0,
      clientX: 400,
      clientY: 250,
      pointerId: 51,
      target: viewport,
    });
    viewport.dispatch('pointermove', {
      clientX: 402 - initialPixelX,
      clientY: 250,
      pointerId: 51,
    });
    viewport.dispatch('pointerup', { pointerId: 51 });
    underPath = find(host, (element) => element.dataset.edgeId === underEdge.id);
    neighborPath = find(host, (element) => element.dataset.edgeId === neighborEdge.id);
    firstMask = find(
      host,
      (element) =>
        element.className === 'physical-wire-crossing-mask' &&
        element.dataset.crossingUnderEdgeId === underEdge.id,
    );
    expect(firstMask).toBeDefined();
    expect(
      firstMask?.children.filter((child) => child.className === 'physical-wire-crossing-mask-gap'),
    ).toHaveLength(2);
    expect(underPath?.getAttribute('mask')).toBe(`url(#${firstMask?.getAttribute('id')})`);
    expect(neighborPath?.getAttribute('mask')).toBeNull();
    expect(pixelX()).toBeGreaterThan(0);
    expect(pixelX()).toBeLessThan(5);
    expect(expectedPaths.get(underEdge.id)).toBe(underPath?.getAttribute('d'));
    expect(expectedPaths.get(neighborEdge.id)).toBe(neighborPath?.getAttribute('d'));

    const pixelY = () => {
      const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
      if (viewBox === undefined || viewBox.length !== 4)
        throw new Error('Expected the schematic camera viewBox.');
      return ((firstCrossing!.y - viewBox[1]!) / viewBox[3]!) * viewport.clientHeight;
    };
    for (let index = 0; index < 8; index += 1)
      viewport.dispatch('wheel', {
        target: viewport,
        preventDefault() {},
        clientX: pixelX(),
        clientY: pixelY(),
        deltaY: -120,
      });
    underPath = find(host, (element) => element.dataset.edgeId === underEdge.id);
    firstMask = find(
      host,
      (element) =>
        element.className === 'physical-wire-crossing-mask' &&
        element.dataset.crossingUnderEdgeId === underEdge.id,
    );
    expect(underPath?.getAttribute('mask')).toBe(`url(#${firstMask?.getAttribute('id')})`);
    expect(
      firstMask?.children.filter((child) => child.className === 'physical-wire-crossing-mask-gap'),
    ).toHaveLength(2);
    expect(expectedPaths.get(underEdge.id)).toBe(underPath?.getAttribute('d'));
  });

  test('scales junction dots for screen readability within the neighboring track gap', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    const host = new FakeElement('div');
    const routeJobFactory: PhysicalBlueprintRouteJobFactory = (scene) => {
      const job = createPhysicalBlueprintRouteJob(scene);
      return {
        step: () => {
          const result = job.step();
          if (result.layout === undefined) return result;
          const edgeId = result.layout.routes[0]?.edgeId;
          if (edgeId === undefined) return result;
          return {
            ...result,
            layout: {
              ...result.layout,
              junctions: [
                {
                  point: {
                    x: (scene.bounds.left + scene.bounds.right) / 2,
                    y: (scene.bounds.top + scene.bounds.bottom) / 2,
                  },
                  edgeIds: [edgeId],
                },
              ],
            },
          };
        },
        cancel: () => job.cancel(),
      };
    };
    const view = createView(host, () => {}, routeJobFactory);
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'junction marker scale fixture',
      profileSelectionRevision: 1,
      buildIdentity: 13,
    });
    await vi.runAllTimersAsync();
    const dot = find(host, (element) => element.className.includes('physical-wire-junction'));
    const wire = find(host, (element) => element.dataset.edgeId !== undefined);
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    const zoomIn = find(host, (element) => element.getAttribute('aria-label') === 'Zoom in');
    if (
      dot === undefined ||
      wire === undefined ||
      viewport === undefined ||
      canvas === undefined ||
      zoomIn === undefined
    )
      throw new Error('Expected a rendered junction dot and schematic zoom controls.');

    const initialViewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
    if (initialViewBox === undefined || initialViewBox.length !== 4)
      throw new Error('Expected the initial schematic camera viewBox.');
    const initialZoom = viewport.clientWidth / initialViewBox[2]!;
    const spacingLimit = PHYSICAL_DISPLAY_GEOMETRY.trackSpacing * 0.4;
    const overviewRadius = Number(dot.getAttribute('r'));
    const overviewWireWidth = Number(wire.getAttribute('stroke-width'));
    const overviewJunctionStroke = Number(dot.getAttribute('stroke-width'));
    expect(wire.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expect(dot.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expect(overviewWireWidth).toBeGreaterThan(0);
    expect(overviewWireWidth).toBeCloseTo(
      Math.min(2.5, Math.max(1.5, PHYSICAL_DISPLAY_GEOMETRY.trackSpacing * initialZoom * 0.6)),
      8,
    );
    expect(overviewRadius).toBeCloseTo(spacingLimit, 8);
    expect(overviewRadius * initialZoom).toBeGreaterThan(overviewJunctionStroke / 2);
    expect(overviewRadius).toBeLessThanOrEqual(spacingLimit);

    for (let index = 0; index < 16; index += 1) zoomIn.click();

    const zoomedDot = find(host, (element) => element.className.includes('physical-wire-junction'));
    const zoomedWire = find(host, (element) => element.dataset.edgeId !== undefined);
    const viewBox = canvas.getAttribute('viewBox')?.split(' ').map(Number);
    if (
      zoomedDot === undefined ||
      zoomedWire === undefined ||
      viewBox === undefined ||
      viewBox.length !== 4
    )
      throw new Error('Expected the zoomed schematic camera viewBox.');
    const zoom = viewport.clientWidth / viewBox[2]!;
    const radius = Number(zoomedDot.getAttribute('r'));
    const wireWidth = Number(zoomedWire.getAttribute('stroke-width'));
    const junctionStroke = Number(zoomedDot.getAttribute('stroke-width'));
    expect(wireWidth).toBe(2.5);
    expect(radius).toBeCloseTo(spacingLimit, 8);
    expect(radius).toBeLessThanOrEqual(spacingLimit);
    expect(radius * zoom - junctionStroke / 2).toBeGreaterThanOrEqual(2);
  });

  test('culls a large scene and bounds viewport DOM materialization', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(largeArtifact(10_000), {
      sourceRevision: 1,
      sourceText: 'large fixture',
      profileSelectionRevision: 1,
      buildIdentity: 2,
    });
    expect(view.renderCounters().materializedNodes).toBeLessThan(10_000);
    expect(view.renderCounters().materializedNodes).toBeLessThanOrEqual(1800);
    expect(
      find(host, (element) => element.getAttribute('role') === 'group')?.getAttribute('aria-label'),
    ).toContain('10000 entities');
  });

  test('shows bounded overview glyphs across scenes spanning more than the local cell budget', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(largeArtifact(10_000, 30), {
      sourceRevision: 1,
      sourceText: 'wide fixture',
      profileSelectionRevision: 1,
      buildIdentity: 4,
    });
    expect(view.renderCounters().materializedNodes).toBeGreaterThan(0);
    expect(view.renderCounters().materializedNodes).toBeLessThanOrEqual(1800);
    expect(view.renderCounters().nodeCandidatesChecked).toBeLessThanOrEqual(1800);
    expect(find(host, (element) => element.dataset.nodeId === 'entity:entity:1')).toBeDefined();
    expect(find(host, (element) => element.dataset.nodeId === 'entity:entity:10000')).toBeDefined();
    expect(
      find(host, (element) => element.className === 'schematic-status')?.textContent,
    ).toContain('coarse overview');
  });

  test('fits only after a hidden viewport becomes visible and repaints on resize', () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const host = new FakeElement('div');
    const view = createView(host);
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    if (viewport === undefined || canvas === undefined)
      throw new Error('Expected a physical viewport and canvas.');
    viewport.clientWidth = 0;
    viewport.clientHeight = 0;
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'hidden fixture',
      profileSelectionRevision: 1,
      buildIdentity: 5,
    });
    expect(canvas.getAttribute('viewBox')).toBeNull();
    viewport.clientWidth = 320;
    viewport.clientHeight = 200;
    FakeResizeObserver.instances[0]?.trigger();
    const firstViewBox = canvas.getAttribute('viewBox');
    const firstBounds = firstViewBox?.split(' ').map(Number);
    expect(firstBounds?.[0]).toBeLessThan(0);
    expect(firstBounds?.[0]! + firstBounds?.[2]!).toBeGreaterThan(150);
    viewport.clientWidth = 640;
    viewport.clientHeight = 400;
    FakeResizeObserver.instances[0]?.trigger();
    const resizedBounds = canvas.getAttribute('viewBox')?.split(' ').map(Number);
    expect(resizedBounds?.[2]).toBeCloseTo((firstBounds?.[2] ?? 0) * 2);
    expect(resizedBounds?.[0]! + resizedBounds?.[2]! / 2).toBeCloseTo(
      firstBounds![0]! + firstBounds![2]! / 2,
    );
  });

  test('keeps popup wheel, pointer and arrow interactions local while canvas controls still work', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const view = createView(host);
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'interaction fixture',
      profileSelectionRevision: 1,
      buildIdentity: 6,
    });
    const viewport = find(host, (element) => element.className === 'physical-schematic-viewport');
    const search = find(
      host,
      (element) => element.getAttribute('aria-label') === 'Search devices and networks',
    );
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    if (viewport === undefined || search === undefined || canvas === undefined)
      throw new Error('Expected viewport, search control, and SVG canvas.');
    const before = canvas.getAttribute('viewBox');
    let prevented = false;
    viewport.dispatch('wheel', {
      target: search,
      preventDefault() {
        prevented = true;
      },
      clientX: 400,
      clientY: 250,
      deltaY: 120,
    });
    viewport.dispatch('pointerdown', {
      target: search,
      button: 0,
      clientX: 400,
      clientY: 250,
      pointerId: 2,
    });
    viewport.dispatch('pointermove', { clientX: 450, clientY: 250 });
    viewport.dispatch('pointerup');
    let keyPrevented = false;
    viewport.dispatch('keydown', {
      target: search,
      key: 'ArrowRight',
      preventDefault() {
        keyPrevented = true;
      },
    });
    expect(prevented).toBe(false);
    expect(keyPrevented).toBe(false);
    expect(viewport.pointerCaptureCount).toBe(0);
    expect(canvas.getAttribute('viewBox')).toBe(before);

    viewport.dispatch('wheel', {
      target: viewport,
      preventDefault() {
        prevented = true;
      },
      clientX: 400,
      clientY: 250,
      deltaY: -120,
    });
    expect(prevented).toBe(true);
    expect(canvas.getAttribute('viewBox')).not.toBe(before);
  });

  test('cancels a stale route job when entity numbers are reused by the next artifact', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    let factoryCalls = 0;
    let firstSteps = 0;
    let secondSteps = 0;
    let firstCancelled = false;
    const routeJobFactory: PhysicalBlueprintRouteJobFactory = (scene) => {
      const delegate = createPhysicalBlueprintRouteJob(scene);
      const jobNumber = ++factoryCalls;
      return {
        step() {
          if (jobNumber === 1) firstSteps += 1;
          else secondSteps += 1;
          return delegate.step();
        },
        cancel() {
          if (jobNumber === 1) firstCancelled = true;
          delegate.cancel();
        },
      };
    };
    const host = new FakeElement('div');
    const view = createView(host, () => {}, routeJobFactory);
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'old source',
      profileSelectionRevision: 1,
      buildIdentity: 7,
    });
    view.setArtifact(crossingWireArtifact(12), {
      sourceRevision: 2,
      sourceText: 'new source',
      profileSelectionRevision: 1,
      buildIdentity: 8,
    });
    expect(firstCancelled).toBe(true);
    await vi.runAllTimersAsync();
    expect(firstSteps).toBe(0);
    expect(secondSteps).toBeGreaterThan(0);
    expect(view.currentIdentity()).toMatchObject({ sourceRevision: 2, buildIdentity: 8 });
    expect(view.renderCounters()).toMatchObject({ routesBuilt: 1, unresolvedRoutes: 0 });
  });

  test('cancels active route work on clear and dispose', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    let steps = 0;
    let cancellations = 0;
    const factory: PhysicalBlueprintRouteJobFactory = () => ({
      step: () => {
        steps += 1;
        return { done: false, completedEdges: 0, totalEdges: 1, work: 3 };
      },
      cancel: () => {
        cancellations += 1;
      },
    });
    const first = createView(new FakeElement('div'), () => {}, factory);
    first.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'clear case',
      profileSelectionRevision: 1,
      buildIdentity: 9,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toBe(1);
    first.clear('cleared');
    await vi.runAllTimersAsync();
    expect(steps).toBe(1);
    expect(cancellations).toBe(1);

    const second = createView(new FakeElement('div'), () => {}, factory);
    second.setArtifact(crossingWireArtifact(), {
      sourceRevision: 2,
      sourceText: 'dispose case',
      profileSelectionRevision: 1,
      buildIdentity: 10,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toBe(2);
    second.dispose();
    await vi.runAllTimersAsync();
    expect(steps).toBe(2);
    expect(cancellations).toBe(2);
  });

  test('keeps the accepted artifact usable when a deferred route step throws', async () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.useFakeTimers();
    let cancelled = false;
    const failingFactory: PhysicalBlueprintRouteJobFactory = () => ({
      step: () => {
        throw new Error('injected route failure');
      },
      cancel: () => {
        cancelled = true;
      },
    });
    const host = new FakeElement('div');
    const view = createView(host, () => {}, failingFactory);
    const compilation = compileSourceProgram({
      path: 'route-failure.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const output = new Network();
output += CC(3 * A).at(-2.5, 4.25);`,
    });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected an accepted source artifact for the route failure case.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    expect(() =>
      view.setArtifact(artifact, {
        sourceRevision: 3,
        sourceText: 'accepted source',
        profileSelectionRevision: 1,
        buildIdentity: 11,
      }),
    ).not.toThrow();
    expect(view.currentIdentity()).toMatchObject({ buildIdentity: 11 });
    await vi.runAllTimersAsync();
    expect(cancelled).toBe(true);
    expect(view.currentIdentity()).toMatchObject({ sourceRevision: 3, buildIdentity: 11 });
    const firstCatalogNode = find(host, (element) => element.dataset.catalogNodeId !== undefined);
    expect(firstCatalogNode).toBeDefined();
    expect(view.revealNode(firstCatalogNode!.dataset.catalogNodeId!)).toBe(true);
    expect(
      find(host, (element) => element.className === 'schematic-status')?.textContent,
    ).toContain('Schematic routes unavailable (injected route failure)');
  });
});
