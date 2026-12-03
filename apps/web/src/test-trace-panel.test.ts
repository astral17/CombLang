import { signal } from '@comblang/factorio';
import type { DeviceId, NetworkId } from '@comblang/shared';
import {
  networkTraceTarget,
  objectTraceTarget,
  signalTraceTarget,
  TraceReader,
  type TraceDocument,
} from '@comblang/simulator';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { TestTracePanel } from './test-trace-panel.js';
import type { WebTestRun } from './web-test-runner.js';
import { compileSource } from './compile-source.js';
import { sampleSource } from './sample-source.js';
import { runWebTests } from './web-test-runner.js';
import {
  activateWorkbenchDocument,
  activateWorkbenchMobilePanel,
  activateWorkbenchTestInspection,
  activateWorkspaceInspection,
  applyWorkbenchSchematicSelection,
  initialWorkbenchViewState,
  selectedWorkbenchDockView,
  selectWorkbenchTest,
} from './workbench-view-state.js';

type Listener = () => void;

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly selectors = new Map<string, FakeElement>();
  readonly dataset: Record<string, string> = {};
  readonly classList = {
    add: (...names: string[]) => {
      this.className = [...new Set([...this.className.split(' '), ...names])].join(' ');
    },
  };
  className = '';
  disabled = false;
  hidden = false;
  scope = '';
  type = '';
  value = '';
  focusCount = 0;
  private text = '';

  constructor(readonly tagName = 'div') {}

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
    this.children.splice(0);
  }

  get valueAsNumber(): number {
    return this.value === '' ? Number.NaN : Number(this.value);
  }

  get childElementCount(): number {
    return this.children.length;
  }

  querySelector<T extends FakeElement>(selector: string): T | null {
    return (this.selectors.get(selector) as T | undefined) ?? null;
  }

  querySelectorAll<T extends FakeElement>(selector: string): T[] {
    return descendants(this).filter((element) => {
      if (selector === 'button') return element.tagName === 'button';
      if (selector === '[data-trace-tick]') return element.dataset.traceTick !== undefined;
      return false;
    }) as T[];
  }

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  click(): void {
    this.dispatch('click');
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...children: FakeElement[]): void {
    this.children.push(...children);
  }

  add(child: FakeElement): void {
    this.children.push(child);
    if (this.tagName === 'select' && this.value === '') this.value = child.value;
  }

  replaceChildren(...children: FakeElement[]): void {
    this.text = '';
    this.children.splice(0, this.children.length, ...children);
    if (this.tagName === 'select') this.value = children[0]?.value ?? '';
  }

  createTHead(): FakeElement {
    const head = new FakeElement('thead');
    this.append(head);
    return head;
  }

  createTBody(): FakeElement {
    const body = new FakeElement('tbody');
    this.append(body);
    return body;
  }

  insertRow(): FakeElement {
    const row = new FakeElement('tr');
    this.append(row);
    return row;
  }

  insertCell(): FakeElement {
    const cell = new FakeElement('td');
    this.append(cell);
    return cell;
  }

  scrollIntoView(): void {}

  focus(): void {
    this.focusCount += 1;
  }
}

class FakeOption extends FakeElement {
  constructor(label: string, value: string) {
    super('option');
    this.textContent = label;
    this.value = value;
  }
}

function installDom(): FakeElement {
  vi.stubGlobal('document', {
    createElement: (tagName: string) => new FakeElement(tagName),
  });
  vi.stubGlobal('Option', FakeOption);
  const host = new FakeElement('section');
  for (const [selector, tag] of [
    ['#trace-case', 'select'],
    ['#trace-target', 'select'],
    ['#trace-start', 'input'],
    ['#trace-window', 'input'],
    ['#trace-previous', 'button'],
    ['#trace-next', 'button'],
    ['#trace-status', 'output'],
    ['#test-trace-table', 'div'],
    ['#test-debug', 'div'],
    ['#test-network-inspector', 'section'],
    ['#test-network-context', 'p'],
    ['#test-network-filter', 'input'],
    ['#test-network-status', 'output'],
    ['#test-network-signals', 'ul'],
    ['#test-network-prev', 'button'],
    ['#test-network-next', 'button'],
    ['#test-network-page', 'output'],
  ] as const) {
    host.selectors.set(selector, new FakeElement(tag));
  }
  host.selectors.get('#trace-window')!.value = '32';
  host.selectors.get('#trace-start')!.value = '0';
  return host;
}

function descendants(root: FakeElement): FakeElement[] {
  return root.children.flatMap((child) => [child, ...descendants(child)]);
}

function testCase(
  name: string,
  changes: readonly { readonly name: string; readonly value: number; readonly quality?: string }[],
  options: { readonly unknownAtTick?: number } = {},
) {
  const sharedNetworkId = 'network:shared' as NetworkId;
  const network = networkTraceTarget(sharedNetworkId);
  const signals = changes.map(({ name, quality }) => signal('virtual', name, quality));
  const events: TraceDocument['events'][number][] = [
    {
      kind: 'known',
      tick: 0,
      target: network.id,
      reset: true,
      changes: changes.map(({ value }, index) => ({ signal: signals[index]!, value })),
    },
  ];
  if (options.unknownAtTick === 1) {
    events.push({
      kind: 'unknown',
      tick: 1,
      target: network.id,
      origins: [{ id: 'test-origin', description: 'Unmodeled test value', path: [] }],
    });
  } else {
    events.push({
      kind: 'known',
      tick: 1,
      target: network.id,
      reset: false,
      changes: changes.map(({ value }, index) => ({
        signal: signals[index]!,
        value: value + 1,
      })),
    });
  }
  return {
    name,
    status: 'passed',
    trace: {
      format: 'comblang-trace',
      version: 1,
      endTick: 1,
      targets: [network],
      events,
    } satisfies TraceDocument,
    traceNetworkNames: { [sharedNetworkId]: 'shared output' },
  };
}

function run(...results: ReturnType<typeof testCase>[]): WebTestRun {
  return { results, passed: results.length, failed: 0 } as WebTestRun;
}

function gateTestRun(): WebTestRun {
  const compiled = compileSource({ path: 'main.factorio.ts', text: sampleSource });
  if (compiled.plan === undefined) throw new Error('The Gate sample did not compile.');
  return runWebTests(
    compiled.plan,
    `const SIGNAL_A = Signal("virtual", "signal-A");
test("gate opens above the threshold", ({ network, drive, tick, expectSignal, session }) => {
  session.trace(network("input"), network("output"));
  drive(network("input"), [[SIGNAL_A, 7]]);
  tick(5);
  expectSignal(network("output"), SIGNAL_A).toBe(41);
});`,
    compiled.resolvedCircuit,
  );
}

function traceNetworkId(result: WebTestRun['results'][number], name: string): NetworkId {
  const match = Object.entries(result.traceNetworkNames ?? {}).find(([, label]) => label === name);
  if (match === undefined) throw new Error(`The Gate trace did not record Network ${name}.`);
  return match[0] as NetworkId;
}

function panel(
  host: FakeElement,
  onCaseSelected: (index: number) => void = () => undefined,
): TestTracePanel {
  return new TestTracePanel(host as unknown as HTMLElement, () => undefined, onCaseSelected);
}

afterEach(() => vi.unstubAllGlobals());

describe('TestTracePanel recorded Network selection', () => {
  test('selects a recorded Network and tick without running tests or changing Live state', () => {
    const host = installDom();
    const caseSelections: number[] = [];
    const view = panel(host, (index) => caseSelections.push(index));
    const testRun = run(testCase('network snapshot', [{ name: 'signal-A', value: 3 }]));
    view.setRun(testRun, 7);
    const targetButton = descendants(host.selectors.get('#test-trace-table')!).find(
      (element) =>
        element.tagName === 'button' && element.textContent === 'Network · shared output',
    );
    expect(targetButton).toBeDefined();
    targetButton!.click();

    const inspector = host.selectors.get('#test-network-inspector')!;
    const context = host.selectors.get('#test-network-context')!;
    const values = host.selectors.get('#test-network-signals')!;
    expect(inspector.hidden).toBe(false);
    expect(context.textContent).toBe(
      'Test case 1 · network snapshot · Network · shared output · T1',
    );
    expect(values.children.map(({ textContent }) => textContent)).toEqual(['virtual/signal-A: 4']);

    const selectTickZero = descendants(host.selectors.get('#test-trace-table')!).find(
      (element) => element.getAttribute('aria-label') === 'Select recorded tick T0',
    );
    expect(selectTickZero).toBeDefined();
    expect(
      descendants(host.selectors.get('#test-trace-table')!).find(
        (element) => element.getAttribute('aria-label') === 'Select recorded tick T1',
      )!.focusCount,
    ).toBe(1);
    selectTickZero!.click();
    expect(descendants(host.selectors.get('#test-trace-table')!)).toContain(selectTickZero);
    expect(selectTickZero!.getAttribute('aria-pressed')).toBe('true');
    expect(context.textContent).toContain('· T0');
    expect(values.children.map(({ textContent }) => textContent)).toEqual(['virtual/signal-A: 3']);
    expect(host.selectors.get('#trace-next')!.disabled).toBe(true);
    expect(caseSelections).toEqual([]);
  });

  test('does not carry the same Network ID and tick into another test case', () => {
    const host = installDom();
    const selections: number[] = [];
    const view = panel(host, (index) => selections.push(index));
    view.setRun(
      run(
        testCase('first case', [{ name: 'signal-A', value: 2 }]),
        testCase('second case', [{ name: 'signal-A', value: 8 }]),
      ),
      12,
    );
    const target = host.selectors.get('#trace-target')!;
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(': 3');

    view.show(1, false);
    expect(host.selectors.get('#test-network-inspector')!.hidden).toBe(true);
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    expect(host.selectors.get('#test-network-context')!.textContent).toBe(
      'Test case 2 · second case · Network · shared output · T1',
    );
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(': 9');
    expect(selections).toEqual([]);
  });

  test('bounds rendered signal rows, filters before pagination, and preserves Unknown origins', () => {
    const host = installDom();
    const view = panel(host);
    const many = Array.from({ length: 51 }, (_, index) => ({
      name: `signal-${String(index).padStart(3, '0')}`,
      value: index + 1,
    }));
    view.setRun(run(testCase('large network', many)), 4);
    const target = host.selectors.get('#trace-target')!;
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    const values = host.selectors.get('#test-network-signals')!;
    expect(values.children).toHaveLength(50);
    expect(host.selectors.get('#test-network-page')!.textContent).toBe('1 of 2');
    host.selectors.get('#test-network-next')!.click();
    expect(values.children).toHaveLength(1);
    expect(host.selectors.get('#test-network-page')!.textContent).toBe('2 of 2');

    const filter = host.selectors.get('#test-network-filter')!;
    filter.value = 'signal-050';
    filter.dispatch('input');
    expect(host.selectors.get('#test-network-filter')).toBe(filter);
    expect(values.children.map(({ textContent }) => textContent)).toEqual([
      'virtual/signal-050: 52',
    ]);
    expect(host.selectors.get('#test-network-page')!.textContent).toBe('1 of 1');

    const unknownHost = installDom();
    const unknownPanel = panel(unknownHost);
    unknownPanel.setRun(
      run(testCase('unknown network', [{ name: 'signal-A', value: 1 }], { unknownAtTick: 1 })),
      5,
    );
    const unknownTarget = unknownHost.selectors.get('#trace-target')!;
    unknownTarget.value = networkTraceTarget('network:shared' as NetworkId).id;
    unknownTarget.dispatch('change');
    expect(unknownHost.selectors.get('#test-network-status')!.textContent).toContain(
      'No known value is recorded at T1',
    );
    expect(unknownHost.selectors.get('#test-network-signals')!.textContent).toContain(
      'Unmodeled test value (test-origin)',
    );
  });

  test('retains a selected trace across Live/Test re-entry and clears it on run invalidation', () => {
    const host = installDom();
    const view = panel(host);
    const firstRun = run(testCase('same case', [{ name: 'signal-A', value: 6 }]));
    view.setRun(firstRun, 14);
    const target = host.selectors.get('#trace-target')!;
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    const tickZero = descendants(host.selectors.get('#test-trace-table')!).find(
      (element) => element.getAttribute('aria-label') === 'Select recorded tick T0',
    )!;
    tickZero.click();
    view.show(0, false);
    expect(host.selectors.get('#test-network-context')!.textContent).toContain('· T0');
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(': 6');

    view.setRun(run(testCase('same case', [{ name: 'signal-A', value: 20 }])), 15);
    expect(host.selectors.get('#test-network-inspector')!.hidden).toBe(true);
    expect(host.selectors.get('#test-network-signals')!.textContent).toBe('');
    expect(host.selectors.get('#trace-target')!.disabled).toBe(false);
    view.clear('Test source changed');
    expect(host.selectors.get('#trace-target')!.disabled).toBe(true);
    expect(host.selectors.get('#test-network-inspector')!.hidden).toBe(true);
  });

  test('preserves the Gate recorded Network, tick, and value across workbench navigation', () => {
    const host = installDom();
    const view = panel(host);
    const runRevision = 42;
    const gateRun = gateTestRun();
    const gateCase = gateRun.results[0];
    if (gateCase === undefined || gateCase.trace === undefined)
      throw new Error('The Gate test did not produce its recorded trace.');
    const outputNetworkId = traceNetworkId(gateCase, 'output');
    const inputNetworkId = traceNetworkId(gateCase, 'input');
    const outputTarget = gateCase.trace.targets.find(
      (target) => target.kind === 'network' && target.networkId === outputNetworkId,
    );
    expect(gateCase).toMatchObject({ name: 'gate opens above the threshold', status: 'passed' });
    expect(gateCase.trace.endTick).toBe(5);
    expect(outputTarget).toBeDefined();
    let state = selectWorkbenchTest(initialWorkbenchViewState, runRevision, 0);
    view.setRun(gateRun, runRevision);

    expect(view.selectRecordedNetwork(outputNetworkId, runRevision, 0)).toEqual({
      kind: 'selected',
    });
    const tickFive = descendants(host.selectors.get('#test-trace-table')!).find(
      (element) => element.getAttribute('aria-label') === 'Select recorded tick T5',
    );
    expect(tickFive).toBeDefined();
    tickFive!.click();
    expect(view.inspectionState()).toEqual({
      runRevision,
      caseIndex: 0,
      tick: 5,
      targetId: outputTarget!.id,
      networkId: outputNetworkId,
    });
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(
      'virtual/signal-A: 41',
    );

    state = activateWorkbenchDocument(state, 'schematic');
    state = applyWorkbenchSchematicSelection(state, 'explicit', true);
    state = activateWorkbenchDocument(state, 'source');
    state = activateWorkbenchDocument(state, 'tests');
    expect(selectedWorkbenchDockView(state)).toBe('test');
    view.show(state.selectedTest!.resultIndex, false);
    expect(view.inspectionState()).toEqual({
      runRevision,
      caseIndex: 0,
      tick: 5,
      targetId: outputTarget!.id,
      networkId: outputNetworkId,
    });
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(
      'virtual/signal-A: 41',
    );

    expect(view.selectRecordedNetwork(inputNetworkId, runRevision, 0)).toEqual({
      kind: 'selected',
    });
    expect(view.inspectionState()).toMatchObject({ tick: 5, networkId: inputNetworkId });
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(
      'virtual/signal-A: 7',
    );

    const inputSelection = view.inspectionState();
    expect(view.selectRecordedNetwork('missing' as NetworkId, runRevision, 0)).toMatchObject({
      kind: 'unavailable',
      reason: 'network-not-recorded',
    });
    expect(view.selectRecordedNetwork('output' as NetworkId, runRevision + 1, 0)).toMatchObject({
      kind: 'unavailable',
      reason: 'run-mismatch',
    });
    expect(view.selectRecordedNetwork('output' as NetworkId, runRevision, 1)).toMatchObject({
      kind: 'unavailable',
      reason: 'case-mismatch',
    });
    expect(view.inspectionState()).toEqual(inputSelection);

    state = activateWorkbenchMobilePanel(state, 'editor');
    expect(selectedWorkbenchDockView(state)).toBe('test');
    state = activateWorkbenchMobilePanel(state, 'values');
    expect(selectedWorkbenchDockView(state)).toBe('test');
    state = activateWorkspaceInspection(state);
    expect(selectedWorkbenchDockView(state)).toBe('live');
    expect(view.inspectionState()).toEqual(inputSelection);
    state = activateWorkbenchTestInspection(state, runRevision, gateRun.results.length);
    expect(selectedWorkbenchDockView(state)).toBe('test');
    view.show(state.selectedTest!.resultIndex, false);
    expect(view.inspectionState()).toEqual(inputSelection);
  });

  test('shows a known empty bus and quality-distinct signal values', () => {
    const host = installDom();
    const view = panel(host);
    view.setRun(
      run(
        testCase('empty', []),
        testCase('quality', [
          { name: 'signal-A', value: 2 },
          { name: 'signal-A', quality: 'rare', value: 5 },
        ]),
      ),
      18,
    );
    const target = host.selectors.get('#trace-target')!;
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    expect(host.selectors.get('#test-network-status')!.textContent).toContain(
      'Observed empty Network',
    );

    view.show(1, false);
    target.value = networkTraceTarget('network:shared' as NetworkId).id;
    target.dispatch('change');
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(
      'virtual/signal-A: 3',
    );
    expect(host.selectors.get('#test-network-signals')!.textContent).toContain(
      'virtual/signal-A@rare: 6',
    );
  });

  test('keeps Signal and object trace targets distinct from selected Network values', () => {
    const host = installDom();
    const view = panel(host);
    const sharedNetworkId = 'network:shared' as NetworkId;
    const network = networkTraceTarget(sharedNetworkId);
    const signalTarget = signalTraceTarget(sharedNetworkId, signal('virtual', 'signal-A'));
    const objectInput = objectTraceTarget(
      'object-input',
      { id: 'device:trace' as DeviceId, adapterId: 'chest', instanceId: 'one' },
      'circuit',
    );
    const objectOutput = objectTraceTarget(
      'object-output',
      { id: 'device:trace' as DeviceId, adapterId: 'chest', instanceId: 'one' },
      'circuit',
    );
    const targets = [network, signalTarget, objectInput, objectOutput] as const;
    const traceDocument: TraceDocument = {
      format: 'comblang-trace',
      version: 1,
      endTick: 0,
      targets,
      events: targets.map((target): TraceDocument['events'][number] => ({
        kind: 'known',
        tick: 0,
        target: target.id,
        reset: true,
        changes: [],
      })),
    };
    const result = {
      name: 'mixed recorded targets',
      status: 'passed',
      trace: traceDocument,
      traceNetworkNames: { [sharedNetworkId]: 'shared output' },
    };
    view.setRun({ results: [result], passed: 1, failed: 0 } as WebTestRun, 22);
    const target = host.selectors.get('#trace-target')!;
    const inspector = host.selectors.get('#test-network-inspector')!;
    const status = host.selectors.get('#test-network-status')!;

    for (const [traceTarget, kind] of [
      [signalTarget, 'signal'],
      [objectInput, 'object-input'],
      [objectOutput, 'object-output'],
    ] as const) {
      target.value = traceTarget.id;
      target.dispatch('change');
      expect(inspector.hidden).toBe(false);
      expect(status.textContent).toContain(`is ${kind}`);
      expect(host.selectors.get('#test-network-filter')!.disabled).toBe(true);
    }
    expect(new TraceReader(traceDocument).targets).toHaveLength(4);
  });

  test('shows explicit empty states and disables trace navigation without recorded targets', () => {
    const host = installDom();
    const view = panel(host);
    view.setRun(
      {
        results: [
          {
            name: 'no targets',
            status: 'passed',
            trace: {
              format: 'comblang-trace',
              version: 1,
              endTick: 2,
              targets: [],
              events: [],
            },
          },
        ],
        passed: 1,
        failed: 0,
      } as WebTestRun,
      25,
    );
    expect(host.selectors.get('#trace-status')!.textContent).toBe('No recorded targets');
    expect(host.selectors.get('#trace-target')!.disabled).toBe(true);
    expect(host.selectors.get('#trace-next')!.disabled).toBe(true);
    expect(host.selectors.get('#test-network-inspector')!.hidden).toBe(true);
    expect(host.selectors.get('#test-trace-table')!.textContent).toContain('No targets recorded');

    view.setRun(
      { results: [{ name: 'no trace', status: 'passed' }], passed: 1, failed: 0 } as WebTestRun,
      26,
    );
    expect(host.selectors.get('#trace-status')!.textContent).toBe('No recorded history');
    expect(host.selectors.get('#test-trace-table')!.textContent).toBe(
      'This test has no trace document.',
    );
    expect(host.selectors.get('#trace-next')!.disabled).toBe(true);
  });
});
