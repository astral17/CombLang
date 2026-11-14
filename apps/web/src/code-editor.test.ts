import { sourceFileId, type Diagnostic } from '@comblang/shared';
import { describe, expect, test } from 'vitest';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import {
  chooseSourceEditorKind,
  codeMirrorInputPolicy,
  dslCompletionSource,
  sourceSelectionFromCodeMirror,
  sourceSelectionFromNative,
  toEditorDiagnostics,
} from './code-editor.js';

describe('CodeMirror diagnostic adapter', () => {
  test('DSL completions insert identifiers without templates or assumed arguments', () => {
    for (const text of ['new Net', 'Sig', 'CC', 'IF', 'when', 'to']) {
      const context = new CompletionContext(EditorState.create({ doc: text }), text.length, true);
      const result = dslCompletionSource(context);
      expect(result).not.toBeNull();
      for (const option of result!.options) {
        expect(option.label).toMatch(/^[A-Za-z_$][\w$]*$/);
        expect(option.apply).toBeUndefined();
      }
      expect(result!.options.filter(({ label }) => label === 'Network')).toHaveLength(1);
      expect(result!.options.filter(({ label }) => label === 'Signal')).toHaveLength(1);
    }
  });

  test('Android input compatibility uses a local view constructor and explicit completion', () => {
    const android = codeMirrorInputPolicy('Mozilla/5.0 (Linux; Android 15) Chrome/131.0');
    expect(android.activateOnTyping).toBe(false);
    expect(android.view.prototype).toBeInstanceOf(EditorView);
    expect((android.view as typeof EditorView & { EDIT_CONTEXT?: boolean }).EDIT_CONTEXT).toBe(
      false,
    );
    const desktop = codeMirrorInputPolicy('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0');
    expect(desktop.view).toBe(EditorView);
    expect(desktop.activateOnTyping).toBe(true);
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

  test('uses the native editor automatically only for narrow coarse-pointer devices', () => {
    expect(chooseSourceEditorKind('auto', true)).toBe('native');
    expect(chooseSourceEditorKind('auto', false)).toBe('codemirror');
    expect(chooseSourceEditorKind('codemirror', true)).toBe('codemirror');
    expect(chooseSourceEditorKind('native', false)).toBe('native');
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
