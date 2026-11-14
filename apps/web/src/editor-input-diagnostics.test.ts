import { EditorState, Transaction } from '@codemirror/state';
import { describe, expect, test, vi } from 'vitest';

import {
  EDITOR_INPUT_DIAGNOSTIC_CAPACITY,
  EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT,
  EditorInputDiagnosticRecorder,
  observeEditorInputEvents,
  recordCodeMirrorTransaction,
  serializeEditorInputDiagnosticTrace,
} from './editor-input-diagnostics.js';

function inputRecord(sequence = 0) {
  return {
    role: 'source' as const,
    mode: 'codemirror' as const,
    eventType: 'input' as const,
    inputType: 'insertText',
    isComposing: false,
    selection: { anchor: sequence, head: sequence, start: sequence, end: sequence },
    documentLength: sequence,
  };
}

describe('local editor input diagnostics', () => {
  test('is off by default, uses ordered monotonic deltas, and clears without resetting sequence', () => {
    let now = 100;
    const recorder = new EditorInputDiagnosticRecorder(() => now);
    expect(recorder.record(inputRecord())).toBe(false);
    recorder.start();
    expect(recorder.record(inputRecord(1))).toBe(true);
    now = 105;
    expect(recorder.record(inputRecord(2))).toBe(true);
    now = 103;
    expect(recorder.record(inputRecord(3))).toBe(true);
    expect(
      recorder
        .read()
        .records.map(({ sequence, elapsedMs, deltaMs }) => [sequence, elapsedMs, deltaMs]),
    ).toEqual([
      [1, 0, 0],
      [2, 5, 5],
      [3, 5, 0],
    ]);

    recorder.clear();
    expect(recorder.read()).toMatchObject({ recording: true, droppedRecordCount: 0, records: [] });
    now = 110;
    recorder.record(inputRecord(4));
    expect(recorder.read().records.map(({ sequence, elapsedMs }) => [sequence, elapsedMs])).toEqual(
      [[4, 10]],
    );
    recorder.stop();
    now = 150;
    recorder.start();
    recorder.record(inputRecord(5));
    expect(recorder.read().records.map(({ sequence, elapsedMs }) => [sequence, elapsedMs])).toEqual(
      [
        [4, 10],
        [5, 10],
      ],
    );
  });

  test('keeps only the bounded newest records and reports dropped records', () => {
    const recorder = new EditorInputDiagnosticRecorder(() => 50);
    recorder.start();
    for (let index = 0; index < EDITOR_INPUT_DIAGNOSTIC_CAPACITY + 7; index += 1)
      recorder.record(inputRecord(index));

    const snapshot = recorder.read();
    expect(snapshot.records).toHaveLength(EDITOR_INPUT_DIAGNOSTIC_CAPACITY);
    expect(snapshot.droppedRecordCount).toBe(7);
    expect(snapshot.records[0]?.sequence).toBe(8);
    expect(snapshot.records.at(-1)?.sequence).toBe(EDITOR_INPUT_DIAGNOSTIC_CAPACITY + 7);
  });

  test('stop prevents capture and bounds per-transaction change ranges', () => {
    const recorder = new EditorInputDiagnosticRecorder(() => 0);
    recorder.start();
    recorder.record({
      ...inputRecord(),
      changes: Array.from({ length: EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT + 3 }, (_, index) => ({
        fromA: index,
        toA: index,
        fromB: index,
        toB: index + 1,
        insertedLength: 1,
      })),
      changeRangeCount: EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT + 3,
    });
    recorder.stop();
    expect(recorder.record(inputRecord())).toBe(false);
    const record = recorder.read().records[0];
    expect(record).toMatchObject({
      changeRangeCount: EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT + 3,
      changeRangesTruncated: true,
    });
    expect(record?.changes).toHaveLength(EDITOR_INPUT_DIAGNOSTIC_CHANGE_LIMIT);
    expect(recorder.read().recording).toBe(false);
  });

  test('passively observes target-local composition, input and selection events for separate editors', () => {
    const recorder = new EditorInputDiagnosticRecorder(() => 1);
    const source = new EventTarget();
    const tests = new EventTarget();
    const sourceSample = vi.fn(() => ({
      selection: { anchor: 4, head: 2, start: 2, end: 4 },
      documentLength: 20,
    }));
    const sourceObserver = observeEditorInputEvents(source, recorder, {
      role: 'source',
      mode: 'codemirror',
      sample: sourceSample,
    });
    const testsObserver = observeEditorInputEvents(tests, recorder, {
      role: 'tests',
      mode: 'native',
      sample: () => ({
        selection: { anchor: 1, head: 1, start: 1, end: 1 },
        documentLength: 8,
      }),
    });

    source.dispatchEvent(new Event('beforeinput', { cancelable: true }));
    expect(sourceSample).not.toHaveBeenCalled();
    recorder.start();
    source.dispatchEvent(new Event('compositionstart'));
    const beforeInput = new Event('beforeinput', { cancelable: true });
    Object.assign(beforeInput, { inputType: 'insertCompositionText', isComposing: true });
    source.dispatchEvent(beforeInput);
    const input = new Event('input', { cancelable: true });
    Object.assign(input, { inputType: 'insertText', isComposing: true, data: 'PRIVATE SOURCE' });
    source.dispatchEvent(input);
    source.dispatchEvent(new Event('selectionchange'));
    tests.dispatchEvent(new Event('select'));
    source.dispatchEvent(new Event('compositionend'));

    expect(beforeInput.defaultPrevented).toBe(false);
    expect(input.defaultPrevented).toBe(false);
    expect(
      recorder
        .read()
        .records.map(({ role, eventType, isComposing }) => [role, eventType, isComposing]),
    ).toEqual([
      ['source', 'compositionstart', true],
      ['source', 'beforeinput', true],
      ['source', 'input', true],
      ['source', 'selectionchange', true],
      ['tests', 'select', false],
      ['source', 'compositionend', false],
    ]);
    expect(recorder.read().records[1]).toMatchObject({ inputType: 'insertCompositionText' });
    const traceText = JSON.stringify(recorder.read());
    expect(traceText).not.toContain('PRIVATE SOURCE');
    expect(traceText).not.toContain('data');

    sourceObserver.destroy();
    testsObserver.destroy();
    const count = recorder.read().records.length;
    source.dispatchEvent(new Event('input'));
    tests.dispatchEvent(new Event('input'));
    expect(recorder.read().records).toHaveLength(count);
  });

  test('records CodeMirror transaction ranges and completion annotations without inserted text', () => {
    const recorder = new EditorInputDiagnosticRecorder(() => 20);
    const state = EditorState.create({ doc: 'Signal' });
    const transaction = state.update({
      changes: { from: 0, to: 6, insert: 'Network' },
      selection: { anchor: 7 },
      annotations: Transaction.userEvent.of('input.complete'),
    });
    recordCodeMirrorTransaction(recorder, 'tests', transaction, false);
    expect(recorder.read().records).toHaveLength(0);
    recorder.start();
    recordCodeMirrorTransaction(recorder, 'tests', transaction, false);
    recorder.stop();
    recordCodeMirrorTransaction(recorder, 'tests', transaction, false);

    expect(recorder.read().records[0]).toMatchObject({
      role: 'tests',
      mode: 'codemirror',
      eventType: 'transaction',
      documentLengthBefore: 6,
      documentLength: 7,
      changes: [{ fromA: 0, toA: 6, fromB: 0, toB: 7, insertedLength: 7 }],
      userEvent: 'input.complete',
      completionPicked: true,
    });
    expect(state.doc.toString()).toBe('Signal');
    expect(transaction.newDoc.toString()).toBe('Network');
    expect(JSON.stringify(recorder.read())).not.toContain('Network');
  });

  test('trace serialization exposes editor policy and user agent without source text fields', () => {
    const recorder = new EditorInputDiagnosticRecorder(() => 0);
    recorder.start();
    recorder.record(inputRecord());
    const serialized = serializeEditorInputDiagnosticTrace(
      'Android Chrome test agent',
      [
        { role: 'source', mode: 'codemirror', compatibilityPolicy: 'android-edit-context-off' },
        { role: 'tests', mode: 'native', compatibilityPolicy: 'native-textarea' },
      ],
      recorder.read(),
    );
    const trace = JSON.parse(serialized);
    expect(trace).toMatchObject({
      format: 'comblang-editor-input-diagnostics',
      userAgent: 'Android Chrome test agent',
      editors: [
        { role: 'source', mode: 'codemirror', compatibilityPolicy: 'android-edit-context-off' },
        { role: 'tests', mode: 'native', compatibilityPolicy: 'native-textarea' },
      ],
    });
    expect(serialized).not.toMatch(/"(text|data|clipboard|sourceText|filePath)"\s*:/i);
  });
});
