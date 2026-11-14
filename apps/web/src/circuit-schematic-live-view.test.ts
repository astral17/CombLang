import { afterEach, describe, expect, test, vi } from 'vitest';
import { signal } from '@comblang/factorio';
import type { SchematicNode } from './circuit-schematic-data.js';
import { createCircuitSchematicLiveView } from './circuit-schematic-live-view.js';
import type { CircuitTimelineSample } from './source-demo.js';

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
  test('renders supplied ticks, pages signals, and distinguishes empty or unavailable samples', () => {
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
    let returns = 0;
    const view = createCircuitSchematicLiveView(elements as never, () => returns++);
    const selectedNode = {
      id: 'network:shared',
      kind: 'network',
      label: 'shared',
      networkColor: 'red',
    } as SchematicNode;
    const values = Array.from({ length: 51 }, (_, index) => ({
      signal: signal('virtual', `signal-${index}`),
      value: index,
    }));
    const sample = (tick: number, signals: typeof values): CircuitTimelineSample => ({
      tick,
      networks: [{ id: 'shared' as never, name: 'shared', color: 'red', signals }],
    });

    view.render({
      context: 'workspace',
      selectedNode,
      timeline: [sample(0, values)],
      tick: 0,
      current: true,
      graphMetrics: undefined,
    });
    expect(elements.signals.children).toHaveLength(50);
    expect(elements.pageStatus.textContent).toBe('1 of 2');
    elements.next.click();
    expect(elements.signals.textContent).toContain('virtual/signal-9: 9');
    expect(elements.pageStatus.textContent).toBe('2 of 2');

    view.render({
      context: 'workspace',
      selectedNode,
      timeline: [sample(1, [])],
      tick: 1,
      current: true,
      graphMetrics: undefined,
    });
    expect(elements.status.textContent).toContain('Observed empty bus at T1');
    view.render({
      context: 'workspace',
      selectedNode,
      timeline: [sample(0, values)],
      tick: 2,
      current: true,
      graphMetrics: undefined,
    });
    expect(elements.status.textContent).toContain('no captured sample exists at T2');
    view.render({
      context: 'test',
      selectedNode,
      timeline: [sample(0, values)],
      tick: 0,
      current: true,
      graphMetrics: undefined,
    });
    expect(elements.panel.hidden).toBe(true);
    expect(elements.signals.children).toHaveLength(0);
    elements.returnToSchematic.click();
    expect(returns).toBe(1);
  });
});
