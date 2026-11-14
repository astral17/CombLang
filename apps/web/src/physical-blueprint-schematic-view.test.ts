import { afterEach, describe, expect, test, vi } from 'vitest';
import * as blueprintJson from '@comblang/compiler/blueprint-json';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';
import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
} from './source-circuit-artifact.js';
import { createPhysicalBlueprintSchematicView } from './physical-blueprint-schematic-view.js';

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
  value = '';
  clientWidth = 800;
  clientHeight = 500;
  pointerCaptureCount = 0;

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
  FakeResizeObserver.instances = [];
  vi.unstubAllGlobals();
});

function find(
  root: FakeElement,
  predicate: (element: FakeElement) => boolean,
): FakeElement | undefined {
  return [root, ...root.descendants()].find(predicate);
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

function crossingWireArtifact(): SourceCircuitArtifact {
  const entities = [
    { entity_number: 1, name: 'constant-combinator', position: { x: -60, y: 0 }, direction: 0 },
    { entity_number: 2, name: 'constant-combinator', position: { x: 60, y: 0 }, direction: 0 },
  ];
  const blueprint = { blueprint: { entities, wires: [[1, 1, 2, 1] as const] } };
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
          { entityNumber: 1, connector: 1, networkIds: [], copper: false },
          { entityNumber: 2, connector: 1, networkIds: [], copper: false },
        ],
        wires: [{ index: 0, kind: 'circuit' as const, networkIds: [] }],
      },
    },
    execution: {
      circuit: { ir: { entities: [], producers: [], networks: [] } },
      network: () => {
        throw new Error('No networks in the viewport-crossing fixture.');
      },
    },
  } as unknown as SourceCircuitArtifact;
}

describe('physical blueprint schematic view', () => {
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
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, (node) => {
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
    expect(canvas.descendants().some((element) => element.tagName === 'circle')).toBe(false);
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
    expect(selectedCanvas?.descendants().some((element) => element.tagName === 'circle')).toBe(
      false,
    );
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

  test('fits complete physical bounds before zooming to a crossing wire without its endpoints', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, () => {});
    view.setArtifact(crossingWireArtifact(), {
      sourceRevision: 1,
      sourceText: 'crossing wire fixture',
      profileSelectionRevision: 1,
      buildIdentity: 3,
    });
    expect(view.renderCounters()).toMatchObject({
      visibleNodes: 2,
      materializedNodes: 2,
      visibleEdges: 1,
      materializedEdges: 1,
      routesBuilt: 1,
      unresolvedRoutes: 0,
    });
    expect(find(host, (element) => element.dataset.edgeId === 'wire:0:1:1:2:1')).toBeDefined();
    const canvas = find(host, (element) => element.getAttribute('role') === 'group');
    const viewBox = canvas?.getAttribute('viewBox')?.split(' ').map(Number);
    expect(viewBox).toHaveLength(4);
    expect(viewBox?.[0]).toBeLessThan(-60);
    expect(viewBox?.[0]! + viewBox?.[2]!).toBeGreaterThan(60);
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

  test('culls a large scene and bounds viewport DOM materialization', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, () => {});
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
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, () => {});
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
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, () => {});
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
    expect(firstBounds?.[0]).toBeLessThan(-60);
    expect(firstBounds?.[0]! + firstBounds?.[2]!).toBeGreaterThan(60);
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
    const view = createPhysicalBlueprintSchematicView(host as unknown as HTMLElement, () => {});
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
});
