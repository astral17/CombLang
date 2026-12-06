import { sourceFileId, type Diagnostic } from '@comblang/shared';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompletionContext } from '@codemirror/autocomplete';
import { history, isolateHistory, undo } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState, type Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import {
  chooseSourceEditorKind,
  codeMirrorInputPolicy,
  createSourceEditor,
  dslCompletionSource,
  sourceSelectionFromCodeMirror,
  sourceSelectionFromNative,
  toEditorDiagnostics,
} from './code-editor.js';
import { EditorInputDiagnosticRecorder } from './editor-input-diagnostics.js';

const codeEditorSource = readFileSync(new URL('./code-editor.ts', import.meta.url), 'utf8');

function completionContextFor(text: string): CompletionContext {
  const state = EditorState.create({
    doc: text,
    selection: { anchor: text.length },
    extensions: [javascript({ typescript: true })],
  });
  ensureSyntaxTree(state, text.length, 1000);
  return new CompletionContext(state, text.length, true);
}

class FakeTextarea extends EventTarget {
  value = '';
  selectionStart = 0;
  selectionEnd = 0;
  selectionDirection: 'forward' | 'backward' | 'none' = 'none';
  className = '';
  name = '';
  autocapitalize = '';
  autocomplete = '';
  spellcheck = true;
  wrap = '';
  removed = false;
  readonly rangeCalls: { replacement: string; start: number; end: number; mode: string }[] = [];

  setAttribute(): void {}
  setSelectionRange(
    start: number,
    end: number,
    direction: 'forward' | 'backward' | 'none' = 'none',
  ): void {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }
  setRangeText(replacement: string, start: number, end: number, mode = 'preserve'): void {
    this.rangeCalls.push({ replacement, start, end, mode });
    this.value = `${this.value.slice(0, start)}${replacement}${this.value.slice(end)}`;
  }
  remove(): void {
    this.removed = true;
  }
}

class FakeEditorHost {
  readonly children: FakeTextarea[] = [];

  append(child: FakeTextarea): void {
    this.children.push(child);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('CodeMirror diagnostic adapter', () => {
  test('DSL completions are prefix-filtered identifiers without templates or assumed arguments', () => {
    for (const [text, prefix] of [
      ['new Net', 'Net'],
      ['Sig', 'Sig'],
      ['CC', 'CC'],
      ['IF', 'IF'],
      ['when', 'when'],
      ['to', 'to'],
    ] as const) {
      const context = completionContextFor(text);
      const result = dslCompletionSource(context);
      expect(result).not.toBeNull();
      expect(result!.options.every(({ label }) => label.startsWith(prefix))).toBe(true);
      expect(result!.options.length).toBeLessThanOrEqual(24);
      for (const option of result!.options) {
        expect(option.label).toMatch(/^[A-Za-z_$][\w$]*$/);
        expect(typeof option.apply).toBe('function');
      }
    }
  });

  test('Network and Signal suggestions replace only their matched identifier', () => {
    for (const [text, label, expected] of [
      ['new Net', 'Network', 'new Network'],
      ['Sig', 'Signal', 'Signal'],
    ] as const) {
      const context = completionContextFor(text);
      const result = dslCompletionSource(context);
      const completion = result?.options.find((option) => option.label === label);
      expect(completion).toBeDefined();
      expect(typeof completion?.apply).toBe('function');
      const inserted = `${text.slice(0, result!.from)}${completion!.label}${text.slice(text.length)}`;
      expect(inserted).toBe(expected);
      expect(completion?.label).not.toMatch(/<|>|\(|\)/);
    }
  });

  test('Android input compatibility uses a local view constructor and explicit completion', () => {
    const android = codeMirrorInputPolicy('Mozilla/5.0 (Linux; Android 15) Chrome/131.0');
    expect(android.activateOnTyping).toBe(false);
    expect(android.compatibilityPolicy).toBe('android-edit-context-disabled');
    expect(android.view.prototype).toBeInstanceOf(EditorView);
    expect((android.view as typeof EditorView & { EDIT_CONTEXT?: boolean }).EDIT_CONTEXT).toBe(
      false,
    );
    const desktop = codeMirrorInputPolicy('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0');
    expect(desktop.view).toBe(EditorView);
    expect(desktop.activateOnTyping).toBe(true);
    expect(desktop.compatibilityPolicy).toBe('default-codemirror');
    expect(Object.hasOwn(EditorView, 'EDIT_CONTEXT')).toBe(false);
  });

  test('reads CodeMirror main-selection offsets without losing backward orientation', () => {
    expect(sourceSelectionFromCodeMirror(7, 7)).toEqual({ anchor: 7, head: 7, start: 7, end: 7 });
    expect(sourceSelectionFromCodeMirror(2, 8)).toEqual({ anchor: 2, head: 8, start: 2, end: 8 });
    expect(sourceSelectionFromCodeMirror(8, 2)).toEqual({ anchor: 8, head: 2, start: 2, end: 8 });
  });

  test('maps native textarea UTF-16 offsets and selectionDirection to the same range contract', () => {
    expect(sourceSelectionFromNative(4, 4, 'none')).toEqual({
      anchor: 4,
      head: 4,
      start: 4,
      end: 4,
    });
    expect(sourceSelectionFromNative(2, 8, 'forward')).toEqual({
      anchor: 2,
      head: 8,
      start: 2,
      end: 8,
    });
    expect(sourceSelectionFromNative(2, 8, 'backward')).toEqual({
      anchor: 8,
      head: 2,
      start: 2,
      end: 8,
    });
  });

  test('native source and test adapters capture separately and clean up without changing input callbacks', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('document', { createElement: () => new FakeTextarea() });
    const recorder = new EditorInputDiagnosticRecorder(() => 10);
    const sourceHost = new FakeEditorHost();
    const testHost = new FakeEditorHost();
    const sourceChanged = vi.fn();
    const testsChanged = vi.fn();
    const automaticCompletion = vi.fn();
    const source = createSourceEditor(
      sourceHost as unknown as HTMLElement,
      'private source text',
      sourceChanged,
      'native',
      'Source editor',
      { recorder, role: 'source' },
      undefined,
      undefined,
      automaticCompletion,
    );
    const tests = createSourceEditor(
      testHost as unknown as HTMLElement,
      'private test text',
      testsChanged,
      'native',
      'Test editor',
      { recorder, role: 'tests' },
    );
    const sourceTextarea = sourceHost.children[0]!;
    const testTextarea = testHost.children[0]!;
    expect(sourceTextarea.name).toBe('Source editor');
    expect(testTextarea.name).toBe('Test editor');
    expect(sourceTextarea.autocomplete).toBe('off');
    expect(testTextarea.autocomplete).toBe('off');
    expect(sourceTextarea.name).not.toBe(testTextarea.name);
    sourceTextarea.selectionStart = 1;
    sourceTextarea.selectionEnd = 4;
    sourceTextarea.selectionDirection = 'backward';
    expect(source.getSelection()).toEqual({ anchor: 4, head: 1, start: 1, end: 4 });

    recorder.start();
    sourceTextarea.dispatchEvent(new Event('compositionstart'));
    sourceTextarea.dispatchEvent(new Event('beforeinput'));
    sourceTextarea.dispatchEvent(new Event('input'));
    testTextarea.dispatchEvent(new Event('input'));
    recorder.stop();
    sourceTextarea.dispatchEvent(new Event('input'));

    expect(sourceChanged).toHaveBeenCalledTimes(2);
    expect(automaticCompletion).not.toHaveBeenCalled();
    expect(testsChanged).toHaveBeenCalledTimes(1);
    expect(
      recorder.read().records.map(({ role, mode, eventType }) => [role, mode, eventType]),
    ).toEqual([
      ['source', 'native', 'compositionstart'],
      ['source', 'native', 'beforeinput'],
      ['source', 'native', 'input'],
      ['tests', 'native', 'input'],
    ]);
    const beforeDestroy = recorder.read().records.length;
    source.destroy();
    tests.destroy();
    sourceTextarea.dispatchEvent(new Event('pointerup'));
    testTextarea.dispatchEvent(new Event('selectionchange'));
    expect(recorder.read().records).toHaveLength(beforeDestroy);
    expect(sourceTextarea.removed).toBe(true);
    expect(testTextarea.removed).toBe(true);
    expect(source.getValue()).toBe('private source text');
    expect(tests.getValue()).toBe('private test text');
    expect(JSON.stringify(recorder.read())).not.toContain('private');
  });

  test('native editor F12 uses the explicit definition action at its UTF-16 caret', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('document', { createElement: () => new FakeTextarea() });
    const host = new FakeEditorHost();
    const navigate = vi.fn();
    const editor = createSourceEditor(
      host as unknown as HTMLElement,
      '/* 🛰️ */ count();',
      vi.fn(),
      'native',
      'Source editor',
      undefined,
      navigate,
    );
    const textarea = host.children[0]!;
    textarea.selectionStart = '/* 🛰️'.length;
    textarea.selectionEnd = '/* 🛰️ */ '.length;
    textarea.selectionDirection = 'forward';
    const key = new Event('keydown', { cancelable: true });
    Object.defineProperty(key, 'key', { value: 'F12' });

    textarea.dispatchEvent(key);

    expect(navigate).toHaveBeenCalledWith('/* 🛰️ */ '.length);
    expect(key.defaultPrevented).toBe(true);
    editor.destroy();
  });

  test('native editor restores a clamped selection without losing backward orientation', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('document', { createElement: () => new FakeTextarea() });
    const host = new FakeEditorHost();
    const editor = createSourceEditor(host as unknown as HTMLElement, 'abcdef', vi.fn(), 'native');

    editor.setSelection(5, 2);
    expect(editor.getSelection()).toEqual({ anchor: 5, head: 2, start: 2, end: 5 });
    editor.setSelection(20, -4);
    expect(editor.getSelection()).toEqual({ anchor: 6, head: 0, start: 0, end: 6 });

    editor.destroy();
  });

  test('native range replacement applies one batch and reports one source change', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('document', { createElement: () => new FakeTextarea() });
    const host = new FakeEditorHost();
    const changed = vi.fn();
    const editor = createSourceEditor(
      host as unknown as HTMLElement,
      'input.at(1, 2, Direction.North)',
      changed,
      'native',
    );

    editor.replaceRanges([
      { from: 9, to: 10, insert: '7.5' },
      { from: 12, to: 13, insert: '-3' },
    ]);

    expect(editor.getValue()).toBe('input.at(7.5, -3, Direction.North)');
    expect(host.children[0]?.rangeCalls.map(({ start, end, mode }) => [start, end, mode])).toEqual([
      [12, 13, 'preserve'],
      [9, 10, 'preserve'],
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  test('CodeMirror isolates a placement range batch as one ordinary history step', () => {
    let state = EditorState.create({
      doc: 'const output = input.at(1, 2, Direction.North);',
      extensions: [history()],
    });
    const original = state.doc.toString();
    state = state.update({ changes: { from: 0, to: 5, insert: 'let' } }).state;
    const beforePlacement = state.doc.toString();
    state = state.update({
      changes: [
        {
          from: beforePlacement.indexOf('(1') + 1,
          to: beforePlacement.indexOf('(1') + 2,
          insert: '7.5',
        },
        {
          from: beforePlacement.indexOf(', 2') + 2,
          to: beforePlacement.indexOf(', 2') + 3,
          insert: '-3',
        },
      ],
      annotations: isolateHistory.of('full'),
    }).state;

    const target = {
      get state() {
        return state;
      },
      dispatch(transaction: Transaction) {
        state = state.update(transaction).state;
      },
    };
    expect(undo(target)).toBe(true);
    expect(state.doc.toString()).toBe(beforePlacement);
    expect(undo(target)).toBe(true);
    expect(state.doc.toString()).toBe(original);
  });

  test('uses CodeMirror automatically on both touch phones and desktop', () => {
    expect(chooseSourceEditorKind('auto', true)).toBe('codemirror');
    expect(chooseSourceEditorKind('auto', false)).toBe('codemirror');
    expect(chooseSourceEditorKind('codemirror', true)).toBe('codemirror');
    expect(chooseSourceEditorKind('native', false)).toBe('native');
  });

  test('keeps CodeMirror lines unwrapped by default', () => {
    expect(codeEditorSource).not.toContain('EditorView.lineWrapping');
  });

  test('preserves source ranges and diagnostic identity', () => {
    const diagnostics: readonly Diagnostic[] = [
      {
        code: 'EX1001',
        severity: 'error',
        message: 'Executed source failed.',
        span: { fileId: sourceFileId('main.factorio.ts'), start: 4, end: 12 },
      },
    ];

    expect(toEditorDiagnostics(20, diagnostics)).toEqual([
      {
        from: 4,
        to: 12,
        severity: 'error',
        message: 'EX1001: Executed source failed.',
      },
    ]);
  });

  test('exposes a diagnostic action through the current CodeMirror lint range', () => {
    const apply = vi.fn();
    const diagnostic: Diagnostic = {
      code: 'CL2003',
      severity: 'hint',
      message: 'Prefer explicit Each-copy output.',
      ruleId: 'decider.each-concrete-copy',
      span: { fileId: sourceFileId('main.factorio.ts'), start: 4, end: 12 },
    };
    const [editorDiagnostic] = toEditorDiagnostics(20, [diagnostic], () => ({
      name: 'Use .into(…)',
      apply,
    }));

    expect(editorDiagnostic?.actions?.map(({ name }) => name)).toEqual(['Use .into(…)']);
    editorDiagnostic?.actions?.[0]?.apply({} as EditorView, 5, 13);
    expect(apply).toHaveBeenCalledWith(5, 13);
  });

  test('anchors spanless diagnostics and clamps stale ranges', () => {
    const diagnostics: readonly Diagnostic[] = [
      { code: 'CL2001', severity: 'warning', message: 'Unused producer.' },
      {
        code: 'RT1001',
        severity: 'error',
        message: 'Stale range.',
        span: { fileId: sourceFileId('main.factorio.ts'), start: 40, end: 60 },
      },
    ];

    expect(toEditorDiagnostics(10, diagnostics)).toMatchObject([
      { from: 0, to: 0 },
      { from: 10, to: 10 },
    ]);
  });

  test('maps note and hint to editor info while retaining their semantic level in text', () => {
    expect(
      toEditorDiagnostics(30, [
        {
          code: 'CL2003',
          severity: 'note',
          message: 'Generated copy.',
          ruleId: 'future.generated-copy',
          category: 'native-semantics',
          occurrences: 2,
        },
        { code: 'CL2004', severity: 'hint', message: 'Prefer explicit intent.' },
      ]),
    ).toEqual([
      {
        from: 0,
        to: 0,
        severity: 'info',
        message:
          'CL2003 [note] future.generated-copy/native-semantics (2 occurrences): Generated copy.',
      },
      {
        from: 0,
        to: 0,
        severity: 'info',
        message: 'CL2004 [hint]: Prefer explicit intent.',
      },
    ]);
  });
});
