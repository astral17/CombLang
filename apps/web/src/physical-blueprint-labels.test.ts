import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  nativeDeciderPage,
  nativeSignalIdentity,
  physicalControlBehaviorSummary,
  renderNativeDeciderInspector,
  type NativeDeciderInspectorState,
} from './physical-blueprint-labels.js';

class TestElement {
  readonly children: TestElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (() => void)[]>();
  className = '';
  type = '';
  textContent = '';
  disabled = false;
  parent: TestElement | undefined;

  constructor(readonly tagName: string) {}

  append(...children: TestElement[]): void {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  click(): void {
    if (!this.disabled) for (const listener of this.listeners.get('click') ?? []) listener();
  }

  descendants(): TestElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class TestDocument {
  createElement(tagName: string): TestElement {
    return new TestElement(tagName);
  }
}

function renderInspector(
  decider: Record<string, unknown>,
  state: NativeDeciderInspectorState = { section: 'conditions', page: 0 },
) {
  const fields = new TestElement('dl');
  let nextState = state;
  renderNativeDeciderInspector(
    fields as unknown as HTMLElement,
    { decider_conditions: decider },
    state,
    (value) => {
      nextState = value;
    },
  );
  return { fields, nextState: () => nextState };
}

describe('physical blueprint labels and Decider inspector', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('shows omitted native Decider fields with the same defaults as blueprint import', () => {
    vi.stubGlobal('document', new TestDocument());
    const { fields } = renderInspector({
      conditions: [{ first_signal: { type: 'virtual', name: 'signal-A' } }],
    });
    expect(fields.descendants().map((element) => element.textContent)).toContain(
      'IF virtual/signal-A [red + green] < 0',
    );
  });

  test('summarizes native arithmetic, lane-specific identities, EACH, quality and output mode', () => {
    expect(
      physicalControlBehaviorSummary('arithmetic-combinator', {
        arithmetic_conditions: {
          first_signal: { type: 'virtual', name: 'signal-A', quality: 'rare' },
          first_signal_networks: { red: true, green: false },
          operation: '*',
          second_constant: 7,
          output_signal: { type: 'item', name: 'iron-plate' },
        },
      }),
    ).toContain('virtual/signal-A [rare] [red] * 7 → item/iron-plate');
    expect(nativeSignalIdentity({ type: 'virtual', name: 'signal-each' })).toBe('EACH');
    expect(
      nativeSignalIdentity({ type: 'item', name: 'mod:custom-signal', quality: 'normal' }),
    ).toBe('item/mod:custom-signal [normal]');

    const decider = {
      conditions: [
        {
          first_signal: { type: 'virtual', name: 'signal-A' },
          first_signal_networks: { red: true, green: false },
          comparator: '>',
          constant: 0,
          compare_type: 'or',
        },
        {
          first_signal: { type: 'virtual', name: 'signal-A' },
          first_signal_networks: { red: false, green: true },
          comparator: '<',
          second_signal: { type: 'virtual', name: 'signal-each' },
          second_signal_networks: { red: true, green: true },
          compare_type: 'and',
        },
      ],
      outputs: [
        {
          signal: { type: 'item', name: 'iron-plate', quality: 'legendary' },
          copy_count_from_input: false,
          constant: 5,
        },
      ],
      else_outputs: [
        { signal: { type: 'virtual', name: 'signal-A' }, copy_count_from_input: true },
      ],
    };
    expect(
      physicalControlBehaviorSummary('decider-combinator', { decider_conditions: decider }),
    ).toBe('2 cond · 1 IF · ELSE 1');

    vi.stubGlobal('document', new TestDocument());
    const rendered = renderInspector(decider);
    const text = rendered.fields
      .descendants()
      .map((element) => element.textContent)
      .join('\n');
    expect(text).toContain('ELSE present (1 output)');
    expect(text).toContain('IF virtual/signal-A [red] > 0');
    expect(text).toContain('AND virtual/signal-A [green] < EACH [red + green]');
    const outputs = renderInspector(decider, { section: 'outputs', page: 0 });
    expect(
      outputs.fields
        .descendants()
        .map((element) => element.textContent)
        .join('\n'),
    ).toContain('item/iron-plate [legendary] = 5');
    const elseOutputs = renderInspector(decider, { section: 'else_outputs', page: 0 });
    expect(
      elseOutputs.fields
        .descendants()
        .map((element) => element.textContent)
        .join('\n'),
    ).toContain('input count (red + green)');
  });

  test('keeps absent ELSE distinct from an explicitly empty ELSE', () => {
    vi.stubGlobal('document', new TestDocument());
    const base = {
      conditions: [{ first_signal: { type: 'virtual', name: 'signal-each' }, constant: 0 }],
      outputs: [{ signal: { type: 'virtual', name: 'signal-A' }, copy_count_from_input: true }],
    };
    const noElse = renderInspector(base, { section: 'else_outputs', page: 0 });
    const explicitEmpty = renderInspector(
      { ...base, else_outputs: [] },
      {
        section: 'else_outputs',
        page: 0,
      },
    );
    expect(
      noElse.fields
        .descendants()
        .map((element) => element.textContent)
        .join(' '),
    ).toContain('ELSE absent');
    expect(
      noElse.fields
        .descendants()
        .map((element) => element.textContent)
        .join(' '),
    ).toContain('No ELSE branch.');
    expect(
      explicitEmpty.fields
        .descendants()
        .map((element) => element.textContent)
        .join(' '),
    ).toContain('ELSE present (0 outputs)');
    expect(
      explicitEmpty.fields
        .descendants()
        .map((element) => element.textContent)
        .join(' '),
    ).toContain('ELSE branch is present with no outputs.');
  });

  test('renders only the selected page of a 100,000-row native Decider', () => {
    vi.stubGlobal('document', new TestDocument());
    const conditions = Array.from({ length: 100_000 }, (_, index) => ({
      first_signal: { type: 'item', name: `signal-${index}` },
      comparator: '>',
      constant: index,
      compare_type: index % 2 === 0 ? 'or' : 'and',
    }));
    const decider = { conditions, outputs: [], else_outputs: [] };
    const page = nativeDeciderPage({ decider_conditions: decider }, 'conditions', 4_999);
    expect(page.total).toBe(100_000);
    expect(page.page).toBe(4_999);
    expect(page.rows).toHaveLength(20);
    expect(page.rows[0]).toBe(conditions[99_980]);

    const rendered = renderInspector(decider, { section: 'conditions', page: 4_999 });
    const list = rendered.fields
      .descendants()
      .find((element) => element.className.includes('schematic-decider-rows'));
    expect(list?.children).toHaveLength(20);
    expect(list?.children[0]?.textContent).toContain('signal-99980');
    expect(rendered.fields.descendants().map((element) => element.textContent)).toContain(
      '5000 of 5000',
    );
  });

  test('uses structural fallback rather than clipping an expression that does not fit', () => {
    const summary = physicalControlBehaviorSummary(
      'decider-combinator',
      {
        decider_conditions: {
          conditions: [
            {
              first_signal: { type: 'virtual', name: 'signal-A' },
              comparator: '>',
              constant: 0,
            },
          ],
          outputs: [{ signal: { type: 'item', name: 'iron-plate' }, copy_count_from_input: true }],
        },
      },
      18,
    );
    expect(summary).toBe('1 cond · 1 IF');
  });
});
