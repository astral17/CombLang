import { afterEach, describe, expect, test, vi } from 'vitest';
import type { EntityPhysicalRecord, EntityId } from '@comblang/compiler/entity';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { NativeCircuitIr } from '@comblang/compiler/ir';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import type { NativeCircuitWireConnectorId } from '@comblang/factorio';
import { sourceFileId } from '@comblang/shared';

import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import { renderSchematicPortWindow } from './circuit-schematic-inspector.js';
import { createCircuitSchematicView, type CircuitSchematicView } from './circuit-schematic-view.js';
import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import type { SchematicNode } from './circuit-schematic-data.js';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, ((event: any) => void)[]>();
  parent: FakeElement | undefined;
  textValue: string | undefined;
  className = '';
  type = '';
  disabled = false;
  hidden = false;
  value = '';
  clientWidth = 800;
  clientHeight = 600;

  constructor(
    readonly tagName: string,
    private readonly owner: FakeDocument,
  ) {}

  get classList(): {
    add: (...tokens: string[]) => void;
    contains: (token: string) => boolean;
    toggle: (token: string, force?: boolean) => boolean;
  } {
    const tokens = (): Set<string> => new Set(this.className.split(/\s+/).filter(Boolean));
    return {
      add: (...values) => {
        const current = tokens();
        for (const value of values) current.add(value);
        this.className = [...current].join(' ');
      },
      contains: (value) => tokens().has(value),
      toggle: (value, force) => {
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
    if (this.owner.activeElement !== null && this.contains(this.owner.activeElement))
      this.owner.activeElement = null;
    for (const child of this.children) child.parent = undefined;
    this.children.length = 0;
    this.textValue = undefined;
    this.append(...elements);
  }

  addEventListener(type: string, listener: (event: any) => void): void {
    const values = this.listeners.get(type) ?? [];
    values.push(listener);
    this.listeners.set(type, values);
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  click(): void {
    if (!this.disabled && !this.hidden) this.dispatch('click');
  }

  focus(): void {
    this.owner.activeElement = this;
  }

  scrollTo(): void {}

  contains(target: FakeElement): boolean {
    return this === target || this.children.some((child) => child.contains(target));
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }

  createElementNS(_namespace: string, tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

afterEach(() => vi.unstubAllGlobals());

function findElement(
  root: FakeElement,
  predicate: (element: FakeElement) => boolean,
): FakeElement | undefined {
  return [root, ...root.descendants()].find(predicate);
}

function findAction(root: FakeElement, action: string): FakeElement {
  const element = findElement(root, (candidate) => candidate.dataset.schematicAction === action);
  if (element === undefined) throw new Error(`Missing schematic action: ${action}`);
  return element;
}

function fanoutArtifact(deviceCount: number, firstDevicePortCount: number): SourceCircuitArtifact {
  const networkId = 'network:shared';
  const entities = Array.from({ length: deviceCount }, (_, deviceIndex) => {
    const count = deviceIndex === 0 ? firstDevicePortCount : 1;
    const connectorBindings = Array.from({ length: count }, (_, portIndex) => ({
      endpoint: {
        connector: `connector-${portIndex}` as never,
        lane: 'red' as never,
        color: 'red' as const,
      },
      network: networkId as never,
      generation: 1,
      direction: 'input' as const,
      nativeWireConnectorId: `native-${portIndex}` as unknown as NativeCircuitWireConnectorId,
      provenance: {
        source: { fileId: sourceFileId('fixture.ts'), start: 0, end: 1 },
        instancePath: [],
        operationOrdinal: portIndex,
      },
    })) as EntityPhysicalRecord['connectorBindings'];
    return {
      id: `entity:device-${deviceIndex}` as EntityId,
      profile: {
        prototypeKey: 'entity:fixture',
        database: { schemaVersion: 1, identity: 'fixture' },
        profileId: 'profile:fixture' as EntityPhysicalRecord['profile']['profileId'],
      },
      provenance: {
        source: { fileId: sourceFileId('fixture.ts'), start: 0, end: 1 },
        instancePath: [],
        expansionStack: [],
        creationRevision: 1,
      },
      ordinal: deviceIndex,
      prototypeName: `fixture-${deviceIndex}`,
      connectorBindings,
    } satisfies EntityPhysicalRecord;
  });
  const ir = {
    format: 'comblang-ncir',
    networks: [
      {
        id: networkId,
        name: 'shared',
        color: 'red',
        provenance: {
          source: { fileId: sourceFileId('fixture.ts'), start: 0, end: 1 },
          instancePath: [],
        },
      },
    ],
    producers: [],
    entities,
    mandatoryCircuitWires: [],
    copperWires: [],
  } as unknown as NativeCircuitIr;
  return {
    plan: {
      format: 'comblang-direct-plan',
      networks: [],
      producers: [],
      entities: [],
    } as unknown as DirectElaborationPlan,
    resolvedCircuit: {} as ResolvedCircuit,
    execution: {
      circuit: { ir },
      network: () => ({ id: networkId }),
    },
    blueprint: {},
  } as unknown as SourceCircuitArtifact;
}

function networkCatalogArtifact(networkCount: number): SourceCircuitArtifact {
  const base = fanoutArtifact(1, 1);
  const ir = base.execution.circuit.ir;
  const networks = Array.from({ length: networkCount }, (_, index) => ({
    id: `network:catalog-${index}` as never,
    name: `network-${index}`,
    color: index % 2 === 0 ? ('red' as const) : ('green' as const),
    provenance: {
      source: { fileId: sourceFileId('fixture.ts'), start: index, end: index + 1 },
      instancePath: [],
      expansionStack: [],
    },
  }));
  return {
    ...base,
    execution: {
      ...base.execution,
      circuit: { ...base.execution.circuit, ir: { ...ir, networks } },
    },
  } as unknown as SourceCircuitArtifact;
}

const identity: CircuitSchematicIdentity = {
  sourceRevision: 1,
  sourceText: 'fixture',
  profileSelectionRevision: 1,
  buildIdentity: 1,
};

describe('circuit schematic view and inspector', () => {
  test('search keeps focus and reveals an exact object beyond the first device page', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const host = fakeDocument.createElement('main');
    const selections: (SchematicNode | undefined)[] = [];
    const view = createCircuitSchematicView(host as unknown as HTMLElement, (node) =>
      selections.push(node),
    );
    view.setArtifact(fanoutArtifact(17, 1), identity);

    const search = findElement(
      host,
      (element) => element.getAttribute('aria-label') === 'Search devices and networks',
    );
    if (search === undefined) throw new Error('Expected the persistent catalog search input.');
    search.focus();
    search.value = 'fixture-16';
    search.dispatch('input');
    expect(fakeDocument.activeElement).toBe(search);

    const result = findElement(
      host,
      (element) => element.dataset.catalogNodeId === 'entity:entity:device-16',
    );
    if (result === undefined) throw new Error('Expected the exact off-page catalog result.');
    result.click();
    expect(view.currentPage().devices).toBe(1);
    expect(view.selectedNode()?.id).toBe('entity:entity:device-16');
    expect(selections.at(-1)?.id).toBe('entity:entity:device-16');
  });

  test('search reveals an exact Network beyond the first network page', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const host = fakeDocument.createElement('main');
    const view = createCircuitSchematicView(host as unknown as HTMLElement, () => {});
    view.setArtifact(networkCatalogArtifact(30), identity);
    findAction(host, 'catalog-network').click();
    const search = findElement(
      host,
      (element) => element.getAttribute('aria-label') === 'Search devices and networks',
    );
    if (search === undefined) throw new Error('Expected the catalog search input.');
    search.value = 'network-29';
    search.dispatch('input');
    const result = findElement(
      host,
      (element) => element.dataset.catalogNodeId === 'network:network:catalog-29',
    );
    if (result === undefined) throw new Error('Expected the exact off-page Network result.');
    result.click();
    expect(view.currentPage().networks).toBe(1);
    expect(view.selectedNode()?.id).toBe('network:network:catalog-29');
  });

  test('inspector links reveal exact device and Network identities', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const scene = buildCircuitSchematicScene(fanoutArtifact(17, 1));
    const device = scene.nodes.find((node) => node.kind === 'entity');
    const network = scene.nodes.find((node) => node.kind === 'network');
    if (device === undefined || network === undefined)
      throw new Error('Expected visible device and Network nodes.');
    const revealed: string[] = [];
    const networkInspector = fakeDocument.createElement('section');
    renderSchematicPortWindow(
      networkInspector as unknown as HTMLElement,
      network,
      { devices: 0, networks: 0, incidences: 0, wires: 0 },
      (nodeId) => revealed.push(nodeId),
    );
    const showDevice = findElement(
      networkInspector,
      (element) => element.dataset.revealNodeId === 'entity:entity:device-0',
    );
    if (showDevice === undefined) throw new Error('Expected a participant device link.');
    showDevice.click();

    const deviceInspector = fakeDocument.createElement('section');
    renderSchematicPortWindow(
      deviceInspector as unknown as HTMLElement,
      device,
      { devices: 0, networks: 0, incidences: 0, wires: 0 },
      (nodeId) => revealed.push(nodeId),
    );
    const showNetwork = findElement(
      deviceInspector,
      (element) => element.dataset.revealNodeId === 'network:network:shared',
    );
    if (showNetwork === undefined) throw new Error('Expected a device Network link.');
    showNetwork.click();
    expect(revealed).toEqual(['entity:entity:device-0', 'network:network:shared']);
  });

  test('keeps selection in sync through paging and resets dependent pages when scope changes', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const host = fakeDocument.createElement('main');
    const inspector = fakeDocument.createElement('section');
    const selections: (SchematicNode | undefined)[] = [];
    let view: CircuitSchematicView;
    view = createCircuitSchematicView(host as unknown as HTMLElement, (node) => {
      selections.push(node);
      if (node === undefined) inspector.replaceChildren();
      else renderSchematicPortWindow(inspector as unknown as HTMLElement, node, view.currentPage());
    });
    view.setArtifact(fanoutArtifact(17, 300), identity);

    const firstNode = findElement(
      host,
      (element) => element.dataset.nodeId === 'entity:entity:device-0',
    );
    if (firstNode === undefined) throw new Error('Expected the first device node in the scene.');
    firstNode.focus();
    firstNode.dispatch('keydown', { key: 'Enter', preventDefault() {} });
    expect(fakeDocument.activeElement).toBe(firstNode);
    expect(firstNode.getAttribute('tabindex')).toBe('0');
    expect(
      findElement(host, (element) => element.dataset.nodeId === 'entity:entity:device-0'),
    ).toBe(firstNode);
    expect(firstNode.getAttribute('aria-pressed')).toBe('true');
    firstNode.dispatch('keydown', { key: ' ', preventDefault() {} });
    expect(fakeDocument.activeElement).toBe(firstNode);

    findAction(host, 'incidences-next').click();
    findAction(host, 'incidences-next').click();
    expect(view.currentPage().incidences).toBe(2);
    findAction(host, 'focus-selected').click();
    expect(view.currentPage()).toMatchObject({
      focusDeviceId: 'entity:entity:device-0',
      incidences: 0,
    });
    expect(view.selectedNode()?.ports[0]?.nativeConnectorId).toBe('native-0');

    findAction(host, 'incidences-next').click();
    expect(view.currentPage().incidences).toBe(1);
    expect(view.selectedNode()?.ports[0]?.nativeConnectorId).toBe('native-120');
    expect(selections.at(-1)).toBe(view.selectedNode());
    expect(inspector.textContent).toContain('native-120');

    findAction(host, 'focus-exit').click();
    expect(view.currentPage().focusDeviceId).toBeUndefined();
    expect(view.currentPage().incidences).toBe(0);
    expect(view.selectedNode()?.ports[0]?.nativeConnectorId).toBe('native-0');

    findAction(host, 'incidences-next').click();
    findAction(host, 'incidences-next').click();
    expect(view.currentPage().incidences).toBe(2);
    findAction(host, 'devices-next').click();
    expect(view.currentPage()).toMatchObject({ devices: 1, incidences: 0 });
    expect(view.selectedNode()).toBeUndefined();
    expect(selections.at(-1)).toBeUndefined();
    expect(inspector.children).toHaveLength(0);
  });

  test('clears stale wire details, focus mode, selection, and controls when invalidated', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const host = fakeDocument.createElement('main');
    const selections: (SchematicNode | undefined)[] = [];
    const view = createCircuitSchematicView(host as unknown as HTMLElement, (node) =>
      selections.push(node),
    );
    view.setArtifact(fanoutArtifact(1, 300), identity);
    const node = findElement(
      host,
      (element) => element.dataset.nodeId === 'entity:entity:device-0',
    );
    if (node === undefined) throw new Error('Expected the device node.');
    node.click();
    findAction(host, 'focus-selected').click();
    expect(
      findElement(host, (element) => element.classList.contains('schematic-connection-list'))
        ?.children.length,
    ).toBeGreaterThan(0);
    expect(findAction(host, 'focus-exit').hidden).toBe(false);

    view.clear('Source changed.');
    const svg = findElement(host, (element) => element.tagName === 'svg');
    const connectionList = findElement(host, (element) =>
      element.classList.contains('schematic-connection-list'),
    );
    const connectionSummary = findElement(
      host,
      (element) => element.tagName === 'summary' && element.textContent.startsWith('Connections'),
    );
    expect(svg?.children).toHaveLength(0);
    expect(connectionList?.children).toHaveLength(0);
    expect(connectionSummary?.textContent).toBe('Connections on this page (0)');
    expect(findAction(host, 'focus-selected').disabled).toBe(true);
    expect(findAction(host, 'focus-exit').hidden).toBe(true);
    expect(findAction(host, 'incidences-next').disabled).toBe(true);
    expect(view.currentPage()).toEqual({ devices: 0, networks: 0, incidences: 0, wires: 0 });
    expect(view.selectedNode()).toBeUndefined();
    expect(view.revealNode('entity:entity:device-0')).toBe(false);
    expect(selections.at(-1)).toBeUndefined();
  });

  test('renders every port in the active 120-entry page and preserves full connector text', () => {
    const fakeDocument = new FakeDocument();
    vi.stubGlobal('document', fakeDocument);
    const artifact = fanoutArtifact(1, 300);
    const page = {
      devices: 0,
      networks: 0,
      incidences: 1,
      wires: 0,
      focusDeviceId: 'entity:entity:device-0',
    };
    const scene = buildCircuitSchematicScene(artifact, page);
    const node = scene.nodes.find((candidate) => candidate.kind === 'entity');
    if (node === undefined) throw new Error('Expected a focused Entity node.');
    const host = fakeDocument.createElement('div');
    const window = renderSchematicPortWindow(host as unknown as HTMLElement, node, page);
    const list = findElement(host, (element) => element.classList.contains('schematic-port-list'));
    expect(window.ports).toHaveLength(120);
    expect(window.omittedRoleAnnotations).toBe(0);
    expect(list?.children).toHaveLength(120);
    expect(list?.children[119]?.textContent).toContain('native-239');
    expect(host.textContent).toContain('120 in current window');
    expect(host.textContent).toContain('300 total known device port entries');

    const overviewPage = { devices: 0, networks: 0, incidences: 2, wires: 0 };
    const overviewScene = buildCircuitSchematicScene(fanoutArtifact(17, 300), overviewPage);
    const overviewNode = overviewScene.nodes.find(
      (candidate) => candidate.id === 'entity:entity:device-0',
    );
    if (overviewNode === undefined) throw new Error('Expected the overview Entity node.');
    const overviewHost = fakeDocument.createElement('div');
    const overviewWindow = renderSchematicPortWindow(
      overviewHost as unknown as HTMLElement,
      overviewNode,
      overviewPage,
    );
    expect(overviewWindow.ports).toHaveLength(10);
    expect(overviewWindow.totalPortCount).toBe(300);
    expect(overviewWindow.omittedPortEntries).toBe(50);
    expect(overviewHost.textContent).toContain('10 in current window (entries 241–250)');
    const overviewNetwork = overviewScene.nodes.find((candidate) => candidate.kind === 'network');
    if (overviewNetwork === undefined) throw new Error('Expected the visible Network node.');
    const networkHost = fakeDocument.createElement('div');
    renderSchematicPortWindow(networkHost as unknown as HTMLElement, overviewNetwork, overviewPage);
    expect(networkHost.textContent).toContain('participants from visible devices');

    const finalPage = {
      devices: 0,
      networks: 0,
      incidences: 41,
      wires: 0,
      focusDeviceId: 'entity:entity:device-0',
    };
    const finalScene = buildCircuitSchematicScene(fanoutArtifact(1, 5000), finalPage);
    const finalNode = finalScene.nodes.find((candidate) => candidate.kind === 'entity');
    if (finalNode === undefined) throw new Error('Expected the final-page Entity node.');
    const finalHost = fakeDocument.createElement('div');
    const finalWindow = renderSchematicPortWindow(
      finalHost as unknown as HTMLElement,
      finalNode,
      finalPage,
    );
    const finalList = findElement(finalHost, (element) =>
      element.classList.contains('schematic-port-list'),
    );
    expect(finalWindow.ports).toHaveLength(80);
    expect(finalList?.children).toHaveLength(80);
    expect(finalList?.children[79]?.textContent).toContain('native-4999');
    expect(finalHost.textContent).toContain('5000 total known device port entries');

    const longNativeId = `native-${'x'.repeat(6100)}`;
    const longNetworkName = `network-${'n'.repeat(6100)}`;
    const longArtifact = fanoutArtifact(1, 1);
    const longIr = longArtifact.execution.circuit.ir;
    const entity = longIr.entities[0];
    if (entity === undefined) throw new Error('Expected the long-ID fixture Entity.');
    const longEntity = {
      ...entity,
      connectorBindings: entity.connectorBindings.map((binding) => ({
        ...binding,
        nativeWireConnectorId: longNativeId as unknown as NativeCircuitWireConnectorId,
      })),
    };
    const longSource = {
      ...longArtifact,
      execution: {
        ...longArtifact.execution,
        circuit: {
          ...longArtifact.execution.circuit,
          ir: {
            ...longIr,
            networks: longIr.networks.map((network) => ({ ...network, name: longNetworkName })),
            entities: [longEntity],
          },
        },
      },
    } as SourceCircuitArtifact;
    const longScene = buildCircuitSchematicScene(longSource, {
      ...page,
      incidences: 0,
    });
    const longNode = longScene.nodes.find((candidate) => candidate.kind === 'entity');
    if (longNode === undefined) throw new Error('Expected the long-ID schematic Entity.');
    const longHost = fakeDocument.createElement('div');
    renderSchematicPortWindow(longHost as unknown as HTMLElement, longNode, {
      ...page,
      incidences: 0,
    });
    expect(longHost.textContent).toContain(longNativeId);
    expect(longHost.textContent).toContain(longNetworkName);
  });
});
