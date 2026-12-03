import { afterEach, describe, expect, test, vi } from 'vitest';
import { signal } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import type { SchematicNode } from './circuit-schematic-data.js';
import { createCircuitSchematicLiveView } from './circuit-schematic-live-view.js';
import type { SimulationValuesView } from './simulation-worker-views.js';

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  hidden = false;
  disabled = false;
  value = '';
  textValue = '';

  readonly classList = { add: (_name: string): void => {} };

  set textContent(value: string) {
    this.children.length = 0;
    this.textValue = value;
  }

  get textContent(): string {
    return this.textValue || this.children.map((child) => child.textContent).join('');
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const handlers = this.listeners.get(type) ?? [];
    handlers.push(listener);
    this.listeners.set(type, handlers);
  }

  append(...elements: FakeElement[]): void {
    this.children.push(...elements);
  }

  replaceChildren(...elements: FakeElement[]): void {
    this.children.length = 0;
    this.append(...elements);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({});
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }
}

class FakeDocument {
  createElement(_tagName: string): FakeElement {
    return new FakeElement();
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('selected Network live view', () => {
  test('requests bounded Worker pages and distinguishes empty or unavailable samples', () => {
    vi.stubGlobal('document', new FakeDocument());
    const elements = {
      panel: new FakeElement(),
      title: new FakeElement(),
      context: new FakeElement(),
      filter: new FakeElement(),
      status: new FakeElement(),
      metrics: new FakeElement(),
      signals: new FakeElement(),
      previous: new FakeElement(),
      next: new FakeElement(),
      pageStatus: new FakeElement(),
      returnToSchematic: new FakeElement(),
    };
    const requests: {
      networkId: NetworkId;
      tick: number;
      filter: string;
      offset: number;
      limit: number;
    }[] = [];
    let returns = 0;
    const view = createCircuitSchematicLiveView(
      elements as never,
      () => returns++,
      (request) => requests.push(request),
    );
    const selectedNode = {
      id: 'network:shared',
      kind: 'network',
      label: 'shared',
      networkColor: 'red',
    } as SchematicNode;
    const values = Array.from({ length: 50 }, (_, index) => ({
      networkId: 'shared' as NetworkId,
      networkName: 'shared',
      signal: signal('virtual', `signal-${index}`),
      value: index,
    }));
    const page = (
      tick: number,
      state: SimulationValuesView['state'],
      offset: number,
      rows: typeof values,
      total: number,
      observedSignalTotal: number,
    ): SimulationValuesView => ({
      state,
      tick,
      networkId: 'shared' as NetworkId,
      offset,
      limit: 50,
      total,
      observedSignalTotal,
      rows,
    });

    const base = {
      context: 'workspace' as const,
      selectedNode,
      sessionGeneration: 1,
      current: true,
      graphMetrics: undefined,
    };
    view.render({ ...base, tick: 0, values: undefined });
    expect(requests.at(-1)).toEqual({
      networkId: 'shared',
      tick: 0,
      filter: '',
      offset: 0,
      limit: 50,
    });
    expect(elements.status.textContent).toContain('Loading');

    const requestCount = requests.length;
    view.invalidateRequest();
    view.render({ ...base, tick: 0, values: undefined });
    expect(requests).toHaveLength(requestCount + 1);

    view.render({
      ...base,
      tick: 0,
      values: {
        networkId: 'shared' as NetworkId,
        tick: 0,
        filter: '',
        offset: 0,
        view: page(0, 'observed', 0, values, 51, 51),
      },
    });
    expect(elements.signals.children).toHaveLength(50);
    expect(elements.pageStatus.textContent).toBe('1 of 2');
    elements.next.click();
    expect(requests.at(-1)?.offset).toBe(50);

    view.render({
      ...base,
      tick: 0,
      values: {
        networkId: 'shared' as NetworkId,
        tick: 0,
        filter: '',
        offset: 50,
        view: page(0, 'observed', 50, [values[0]!], 51, 51),
      },
    });
    expect(elements.signals.textContent).toContain('virtual/signal-0: 0');
    expect(elements.pageStatus.textContent).toBe('2 of 2');

    elements.filter.value = 'missing';
    elements.filter.dispatch('input');
    expect(requests.at(-1)).toMatchObject({ filter: 'missing', offset: 0 });
    view.render({ ...base, tick: 1, values: undefined });
    expect(requests.at(-1)?.tick).toBe(1);
    view.render({
      ...base,
      tick: 1,
      values: {
        networkId: 'shared' as NetworkId,
        tick: 1,
        filter: 'missing',
        offset: 0,
        view: page(1, 'empty', 0, [], 0, 51),
      },
    });
    expect(elements.status.textContent).toContain('0 matching of 51 observed signals');
    view.render({
      ...base,
      tick: 2,
      values: {
        networkId: 'shared' as NetworkId,
        tick: 2,
        filter: 'missing',
        offset: 0,
        view: {
          state: 'unavailable',
          unavailableReason: 'tick',
          offset: 0,
          limit: 50,
          total: 0,
          observedSignalTotal: 0,
          rows: [],
        },
      },
    });
    expect(elements.status.textContent).toContain('no captured sample exists at T2');
    view.render({
      context: 'test',
      selectedNode,
      tick: 0,
      sessionGeneration: 1,
      current: true,
      graphMetrics: undefined,
      values: undefined,
    });
    expect(elements.panel.hidden).toBe(true);
    expect(elements.signals.children).toHaveLength(0);
    elements.returnToSchematic.click();
    expect(returns).toBe(1);
  });
});
