import { TraceReader } from '@comblang/simulator';
import type { NetworkId } from '@comblang/shared';
import type { SourceSpan } from '@comblang/shared';

import { SELECTED_NETWORK_SIGNAL_PAGE_SIZE } from './circuit-schematic-live-view.js';
import { TestDebugPanel } from './test-debug-panel.js';
import { buildTestTraceTable, traceTargetLabel } from './test-trace-view.js';
import {
  findRecordedNetworkTarget,
  inspectSelectedTestTraceValue,
  type SelectedTestTraceValue,
} from './test-network-inspection.js';
import { signalLabel } from './timeline-view.js';
import type { WebTestRun } from './web-test-runner.js';

const TEST_TRACE_UNKNOWN_ORIGIN_LIMIT = 50;

export interface TestTraceInspectionState {
  readonly runRevision: number;
  readonly caseIndex: number;
  readonly tick: number;
  readonly targetId: string;
  readonly networkId?: NetworkId;
}

export type RecordedNetworkSelectionResult =
  | { readonly kind: 'selected' }
  | {
      readonly kind: 'unavailable';
      readonly reason:
        'run-mismatch' | 'case-mismatch' | 'trace-unavailable' | 'network-not-recorded';
    };

export class TestTracePanel {
  readonly #host: HTMLElement;
  readonly #case: HTMLSelectElement;
  readonly #target: HTMLSelectElement;
  readonly #start: HTMLInputElement;
  readonly #window: HTMLInputElement;
  readonly #previous: HTMLButtonElement;
  readonly #next: HTMLButtonElement;
  readonly #status: HTMLOutputElement;
  readonly #table: HTMLElement;
  readonly #networkInspector: HTMLElement;
  readonly #networkContext: HTMLElement;
  readonly #networkFilter: HTMLInputElement;
  readonly #networkStatus: HTMLOutputElement;
  readonly #networkSignals: HTMLUListElement;
  readonly #networkPrevious: HTMLButtonElement;
  readonly #networkNext: HTMLButtonElement;
  readonly #networkPageStatus: HTMLOutputElement;
  readonly #debug: TestDebugPanel;
  readonly #onCaseSelected: (index: number) => void;
  readonly #onInspectionChanged: () => void;
  #run: WebTestRun | undefined;
  #runRevision: number | undefined;
  #reader: TraceReader | undefined;
  #selectedTick: number | undefined;
  #selection: SelectedTestTraceValue | undefined;
  #networkPage = 0;

  constructor(
    host: HTMLElement,
    revealSource: (span: SourceSpan) => void,
    onCaseSelected: (index: number) => void = () => undefined,
    onInspectionChanged: () => void = () => undefined,
  ) {
    this.#host = host;
    this.#onCaseSelected = onCaseSelected;
    this.#onInspectionChanged = onInspectionChanged;
    const element = <T extends HTMLElement>(selector: string): T => {
      const value = host.querySelector<T>(selector);
      if (value === null) throw new Error(`Missing trace control: ${selector}`);
      return value;
    };
    this.#case = element('#trace-case');
    this.#target = element('#trace-target');
    this.#start = element('#trace-start');
    this.#window = element('#trace-window');
    this.#previous = element('#trace-previous');
    this.#next = element('#trace-next');
    this.#status = element('#trace-status');
    this.#table = element('#test-trace-table');
    this.#networkInspector = element('#test-network-inspector');
    this.#networkContext = element('#test-network-context');
    this.#networkFilter = element('#test-network-filter');
    this.#networkStatus = element('#test-network-status');
    this.#networkSignals = element('#test-network-signals');
    this.#networkPrevious = element('#test-network-prev');
    this.#networkNext = element('#test-network-next');
    this.#networkPageStatus = element('#test-network-page');
    this.#debug = new TestDebugPanel(element('#test-debug'), revealSource);
    this.#case.addEventListener('change', () => this.#selectCase());
    this.#target.addEventListener('change', () => this.#selectTarget());
    this.#start.addEventListener('input', () => this.#render());
    this.#window.addEventListener('input', () => this.#render());
    this.#previous.addEventListener('click', () => this.#page(-1));
    this.#next.addEventListener('click', () => this.#page(1));
    this.#networkFilter.addEventListener('input', () => {
      this.#networkPage = 0;
      this.#renderNetworkInspection();
    });
    this.#networkPrevious.addEventListener('click', () => {
      this.#networkPage = Math.max(0, this.#networkPage - 1);
      this.#renderNetworkInspection();
    });
    this.#networkNext.addEventListener('click', () => {
      this.#networkPage += 1;
      this.#renderNetworkInspection();
    });
    this.clear('Waiting for tests…');
  }

  clear(message: string): void {
    this.#run = undefined;
    this.#runRevision = undefined;
    this.#reader = undefined;
    this.#selectedTick = undefined;
    this.#selection = undefined;
    this.#debug.setResult(undefined);
    this.#case.replaceChildren();
    this.#target.replaceChildren();
    this.#case.disabled = true;
    this.#enableRange(false);
    this.#clearNetworkInspection();
    this.#message(message);
    this.#status.textContent = 'No current trace';
  }

  setRun(run: WebTestRun, runRevision: number): void {
    this.#run = run;
    this.#runRevision = runRevision;
    this.#case.replaceChildren(
      ...run.results.map(
        (result, index) =>
          new Option(`${index + 1}. ${result.name} · ${result.status}`, String(index)),
      ),
    );
    this.#case.disabled = run.results.length === 0;
    this.#selectCase(false);
  }

  show(index: number, notifySelection = true): void {
    if (this.#run?.results[index] === undefined) return;
    const changedCase = this.#case.value !== String(index);
    this.#case.value = String(index);
    if (changedCase) this.#selectCase(notifySelection);
    else {
      if (notifySelection) this.#onCaseSelected(index);
      this.#render();
    }
    this.#host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  recordedPosition(): { readonly caseIndex: number; readonly tick: number } | undefined {
    if (this.#reader === undefined || this.#selectedTick === undefined) return undefined;
    return { caseIndex: Number(this.#case.value), tick: this.#selectedTick };
  }

  inspectionState(): TestTraceInspectionState | undefined {
    const selection = this.#selection;
    if (selection === undefined) return undefined;
    return {
      runRevision: selection.runRevision,
      caseIndex: selection.caseIndex,
      tick: selection.tick,
      targetId: selection.target.id,
      ...(selection.target.kind === 'network' ? { networkId: selection.target.networkId } : {}),
    };
  }

  selectRecordedNetwork(
    networkId: NetworkId,
    expectedRunRevision: number,
    expectedCaseIndex: number,
  ): RecordedNetworkSelectionResult {
    if (this.#runRevision !== expectedRunRevision)
      return { kind: 'unavailable', reason: 'run-mismatch' };
    if (Number(this.#case.value) !== expectedCaseIndex)
      return { kind: 'unavailable', reason: 'case-mismatch' };
    const reader = this.#reader;
    if (reader === undefined) return { kind: 'unavailable', reason: 'trace-unavailable' };
    const target = findRecordedNetworkTarget(reader, networkId);
    if (target === undefined) return { kind: 'unavailable', reason: 'network-not-recorded' };
    this.#target.value = target.id;
    this.#selectTarget(true);
    return { kind: 'selected' };
  }

  #enableRange(enabled: boolean): void {
    for (const element of [this.#target, this.#start, this.#window, this.#previous, this.#next])
      element.disabled = !enabled;
  }

  #message(message: string): void {
    const paragraph = document.createElement('p');
    paragraph.className = 'test-empty';
    paragraph.textContent = message;
    this.#table.replaceChildren(paragraph);
  }

  #selectCase(notifySelection = true): void {
    this.#reader = undefined;
    this.#selectedTick = undefined;
    this.#selection = undefined;
    this.#networkPage = 0;
    this.#networkFilter.value = '';
    this.#clearNetworkInspection();
    this.#enableRange(false);
    this.#target.replaceChildren();
    const index = Number(this.#case.value);
    const result = this.#run?.results[index];
    if (notifySelection && result !== undefined) this.#onCaseSelected(index);
    this.#debug.setResult(result);
    if (result === undefined) {
      this.#status.textContent = 'No selected test case';
      this.#message('No test case is available to inspect.');
      this.#onInspectionChanged();
      return;
    }
    if (result?.trace === undefined) {
      this.#status.textContent = 'No recorded history';
      this.#message('This test has no trace document.');
      this.#onInspectionChanged();
      return;
    }
    try {
      const reader = new TraceReader(result.trace);
      this.#reader = reader;
      this.#selectedTick = reader.endTick;
      this.#target.replaceChildren(
        new Option('All recorded targets', ''),
        ...reader.targets.map(
          (target) => new Option(traceTargetLabel(target, result.traceNetworkNames), target.id),
        ),
      );
      this.#start.max = String(reader.endTick);
      if (reader.targets.length === 0) {
        this.#status.textContent = 'No recorded targets';
        this.#message(
          'No targets recorded. Add session.trace(network("output")) at tick zero inside this test.',
        );
        this.#onInspectionChanged();
        return;
      }
      const count = this.#window.valueAsNumber;
      if (!Number.isSafeInteger(count) || count < 1 || count > 256) this.#window.value = '32';
      this.#start.value = String(Math.max(0, reader.endTick - this.#window.valueAsNumber + 1));
      this.#enableRange(true);
      this.#render();
    } catch (error) {
      this.#status.textContent = 'Trace unavailable';
      this.#message(error instanceof Error ? error.message : 'Could not read the trace.');
      this.#onInspectionChanged();
    }
  }

  #page(direction: number): void {
    if (this.#reader === undefined) return;
    this.#start.value = String(
      Math.max(
        0,
        Math.min(
          this.#reader.endTick,
          this.#start.valueAsNumber + direction * this.#window.valueAsNumber,
        ),
      ),
    );
    this.#render();
  }

  #selectTarget(restoreTickFocus = false): void {
    const target = this.#reader?.targets.find(({ id }) => id === this.#target.value);
    this.#debug.selectTarget(target);
    this.#networkPage = 0;
    this.#networkFilter.value = '';
    this.#selection =
      target === undefined || this.#runRevision === undefined || this.#selectedTick === undefined
        ? undefined
        : {
            runRevision: this.#runRevision,
            caseIndex: Number(this.#case.value),
            target,
            tick: this.#selectedTick,
          };
    this.#render();
    if (restoreTickFocus && this.#selectedTick !== undefined) {
      const selectedTickButton = [
        ...this.#table.querySelectorAll<HTMLButtonElement>('[data-trace-tick]'),
      ].find(({ dataset }) => Number(dataset.traceTick) === this.#selectedTick);
      selectedTickButton?.focus({ preventScroll: true });
    }
  }

  #selectTick(tick: number): void {
    const target = this.#reader?.targets.find(({ id }) => id === this.#target.value);
    this.#selectedTick = tick;
    this.#selection =
      target === undefined || this.#runRevision === undefined
        ? undefined
        : {
            runRevision: this.#runRevision,
            caseIndex: Number(this.#case.value),
            target,
            tick,
          };
    for (const button of this.#table.querySelectorAll<HTMLButtonElement>('[data-trace-tick]'))
      button.setAttribute('aria-pressed', String(Number(button.dataset.traceTick) === tick));
    this.#renderNetworkInspection();
    this.#onInspectionChanged();
  }

  #clearNetworkInspection(): void {
    this.#networkInspector.hidden = true;
    this.#networkContext.textContent = '';
    this.#networkStatus.textContent = '';
    this.#networkSignals.replaceChildren();
    this.#networkPageStatus.textContent = '0 of 0';
    this.#networkFilter.disabled = true;
    this.#networkPrevious.disabled = true;
    this.#networkNext.disabled = true;
  }

  #renderNetworkInspection(): void {
    const reader = this.#reader;
    const selection = this.#selection;
    if (reader === undefined || selection === undefined) {
      this.#clearNetworkInspection();
      return;
    }
    const resultIndex = Number(this.#case.value);
    const result = this.#run?.results[resultIndex];
    if (result === undefined) {
      this.#clearNetworkInspection();
      return;
    }
    const inspection = inspectSelectedTestTraceValue(
      reader,
      selection,
      this.#runRevision ?? -1,
      resultIndex,
    );
    this.#networkInspector.hidden = false;
    this.#networkContext.textContent = `Test case ${resultIndex + 1} · ${result.name} · ${traceTargetLabel(selection.target, result.traceNetworkNames)} · T${selection.tick}`;
    this.#networkSignals.replaceChildren();
    this.#networkPrevious.disabled = true;
    this.#networkNext.disabled = true;
    this.#networkFilter.disabled = true;
    this.#networkPageStatus.textContent = '0 of 0';

    if (inspection.kind === 'unavailable') {
      this.#networkStatus.textContent = `Recorded values unavailable (${inspection.reason}).`;
      return;
    }
    if (inspection.kind === 'not-network') {
      this.#networkStatus.textContent = `This recorded target is ${inspection.targetKind}; selected-network values are available only for Network targets.`;
      return;
    }
    if (inspection.value.kind === 'unknown') {
      const origins = inspection.value.origins;
      const shown = origins.slice(0, TEST_TRACE_UNKNOWN_ORIGIN_LIMIT);
      this.#networkStatus.textContent =
        origins.length > shown.length
          ? `No known value is recorded at T${inspection.tick}; showing ${shown.length} of ${origins.length} recorded origins.`
          : `No known value is recorded at T${inspection.tick}; recorded origins follow.`;
      this.#networkSignals.replaceChildren(
        ...shown.map((origin) => {
          const item = document.createElement('li');
          item.className = 'trace-unknown';
          item.textContent = `${origin.description} (${origin.id})${origin.path.length === 0 ? '' : ` · ${origin.path.join(' → ')}`}`;
          return item;
        }),
      );
      if (origins.length > shown.length) {
        const item = document.createElement('li');
        item.textContent = `… ${origins.length - shown.length} additional origins`;
        this.#networkSignals.append(item);
      }
      return;
    }

    this.#networkFilter.disabled = false;
    const allRows = inspection.value.bus
      .entries()
      .map(([signal, value]) => ({ label: signalLabel(signal), value }))
      .sort((left, right) => left.label.localeCompare(right.label));
    const filter = this.#networkFilter.value.trim().toLocaleLowerCase();
    const matching =
      filter.length === 0
        ? allRows
        : allRows.filter(({ label }) => label.toLocaleLowerCase().includes(filter));
    const pageCount = Math.ceil(matching.length / SELECTED_NETWORK_SIGNAL_PAGE_SIZE);
    this.#networkPage = Math.min(this.#networkPage, Math.max(0, pageCount - 1));
    const start = this.#networkPage * SELECTED_NETWORK_SIGNAL_PAGE_SIZE;
    const visible = matching.slice(start, start + SELECTED_NETWORK_SIGNAL_PAGE_SIZE);
    this.#networkStatus.textContent =
      allRows.length === 0
        ? `Observed empty Network at T${inspection.tick}; every signal is known zero in this recorded sample.`
        : `${matching.length} matching of ${allRows.length} observed signals at T${inspection.tick}.`;
    this.#networkSignals.replaceChildren(
      ...visible.map(({ label, value }) => {
        const item = document.createElement('li');
        item.textContent = `${label}: ${value}`;
        if (value === 0) item.className = 'timeline-zero';
        return item;
      }),
    );
    if (visible.length === 0 && allRows.length > 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No observed signals match this filter.';
      this.#networkSignals.append(empty);
    }
    this.#networkPageStatus.textContent =
      pageCount === 0 ? '0 of 0' : `${this.#networkPage + 1} of ${pageCount}`;
    this.#networkPrevious.disabled = this.#networkPage <= 0;
    this.#networkNext.disabled = this.#networkPage + 1 >= pageCount;
  }

  #render(): void {
    const reader = this.#reader;
    if (reader === undefined) return;
    const result = this.#run!.results[Number(this.#case.value)]!;
    try {
      const from = this.#start.valueAsNumber;
      const count = this.#window.valueAsNumber;
      const model = buildTestTraceTable(
        reader,
        from,
        count,
        this.#target.value || undefined,
        result.traceNetworkNames,
      );
      const lastTick = model.rows.at(-1)?.tick ?? from;
      this.#status.textContent = `Read-only · T${from}–T${lastTick} of T${reader.endTick}${reader.hasExplicitEndTick ? '' : ' · legacy end inferred'} · ${result.status}`;
      this.#previous.disabled = from === 0;
      this.#next.disabled = lastTick === reader.endTick;
      const table = document.createElement('table');
      table.className = 'timeline-table';
      table.setAttribute('aria-label', `Recorded trace for ${result.name}`);
      const head = table.createTHead().insertRow();
      for (const column of [{ label: 'Tick', targetId: undefined }, ...model.columns]) {
        const th = document.createElement('th');
        th.scope = 'col';
        if (column.targetId === undefined) th.textContent = column.label;
        else {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = column.label;
          button.title = 'Select this recorded target and show its trace columns';
          button.addEventListener('click', () => {
            this.#target.value = column.targetId!;
            this.#selectTarget(true);
          });
          th.append(button);
        }
        head.append(th);
      }
      const body = table.createTBody();
      for (const row of model.rows) {
        const tr = body.insertRow();
        const tick = document.createElement('th');
        tick.scope = 'row';
        const selectTick = document.createElement('button');
        selectTick.type = 'button';
        selectTick.textContent = `T${row.tick}`;
        selectTick.dataset.traceTick = String(row.tick);
        selectTick.setAttribute('aria-label', `Select recorded tick T${row.tick}`);
        selectTick.setAttribute('aria-pressed', String(row.tick === this.#selectedTick));
        selectTick.addEventListener('click', () => this.#selectTick(row.tick));
        tick.append(selectTick);
        tr.append(tick);
        for (const cell of row.cells) {
          const td = tr.insertCell();
          if (cell.origins !== undefined) {
            td.className = 'trace-unknown';
            const details = document.createElement('details');
            const summary = document.createElement('summary');
            summary.textContent = 'Unknown';
            const origins = document.createElement('pre');
            origins.textContent = cell.origins
              .map((origin) => `${origin.description} (${origin.id})\n${origin.path.join(' → ')}`)
              .join('\n\n');
            details.append(summary, origins);
            td.append(details);
          } else {
            td.textContent = [
              ...cell.lines,
              ...(cell.hidden === 0 ? [] : [`… +${cell.hidden}`]),
            ].join('\n');
          }
        }
      }
      this.#table.replaceChildren(table);
      this.#renderNetworkInspection();
    } catch (error) {
      this.#previous.disabled = true;
      this.#next.disabled = true;
      this.#status.textContent = 'Invalid trace range';
      this.#message(error instanceof Error ? error.message : 'Could not display this range.');
    }
    this.#onInspectionChanged();
  }
}
