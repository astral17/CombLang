import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionSource,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
} from '@codemirror/commands';
import { javascript, typescriptLanguage } from '@codemirror/lang-javascript';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldedRanges,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
  unfoldEffect,
} from '@codemirror/language';
import {
  lintGutter,
  lintKeymap,
  setDiagnostics,
  type Diagnostic as EditorDiagnostic,
} from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import type { SourceProjectOperatorExplanation } from '@comblang/language';
import type { Diagnostic } from '@comblang/shared';
import { tags } from '@lezer/highlight';
import {
  EditorInputDiagnosticRecorder,
  observeEditorInputEvents,
  recordCodeMirrorTransaction,
  type EditorInputDiagnosticRole,
} from './editor-input-diagnostics.js';
import { operatorExplanationText } from './operator-explanation-text.js';
import { dslCompletionSource } from './project-completions.js';
export { dslCompletionSource } from './project-completions.js';

export type OperatorHoverProvider = (
  offset: number | undefined,
) => Promise<SourceProjectOperatorExplanation | undefined>;

function operatorOffsetAt(view: EditorView, position: number): number | undefined {
  const operators = '+-*/%&|^<>'.split('');
  const current = view.state.doc.sliceString(position, position + 1);
  if (operators.includes(current)) return position;
  const previous = position > 0 ? view.state.doc.sliceString(position - 1, position) : '';
  return operators.includes(previous) ? position - 1 : undefined;
}

function operatorHoverExtension(provider: OperatorHoverProvider) {
  return hoverTooltip(
    (view, position) => {
      const offset = operatorOffsetAt(view, position);
      if (offset === undefined) {
        void provider(undefined);
        return null;
      }
      return provider(offset).then((explanation) => {
        if (explanation === undefined) return null;
        return {
          pos: explanation.span.start,
          end: explanation.span.end,
          create: () => {
            const dom = document.createElement('div');
            dom.className = 'operator-explanation-tooltip';
            dom.textContent = operatorExplanationText(explanation);
            return { dom };
          },
        };
      });
    },
    { hoverTime: 300 },
  );
}

const combLangHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#c59770' },
  {
    tag: [tags.definition(tags.variableName), tags.definition(tags.propertyName)],
    color: '#d2c39a',
  },
  { tag: tags.function(tags.variableName), color: '#a7bea5' },
  { tag: [tags.typeName, tags.className], color: '#86aaa0' },
  { tag: [tags.variableName, tags.propertyName], color: '#c8d0ca' },
  { tag: [tags.string, tags.character], color: '#c58e7a' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#b9aa7d' },
  { tag: [tags.operator, tags.punctuation], color: '#aeb9b2' },
  { tag: [tags.comment, tags.docComment], color: '#687a70', fontStyle: 'italic' },
  { tag: tags.invalid, color: '#df857c', textDecoration: 'underline' },
]);

function diagnosticMessage(diagnostic: Diagnostic): string {
  const semanticLevel =
    diagnostic.severity === 'error' || diagnostic.severity === 'warning'
      ? ''
      : ` [${diagnostic.severity}]`;
  const rule =
    diagnostic.ruleId === undefined
      ? ''
      : ` ${diagnostic.ruleId}${diagnostic.category === undefined ? '' : `/${diagnostic.category}`}`;
  const occurrences =
    diagnostic.occurrences === undefined
      ? ''
      : ` (${diagnostic.occurrences} occurrence${diagnostic.occurrences === 1 ? '' : 's'})`;
  const paths =
    diagnostic.instancePaths ??
    (diagnostic.instancePath === undefined ? [] : [diagnostic.instancePath]);
  const provenance =
    paths.length === 0
      ? ''
      : ` [instances: ${paths.map((path) => JSON.stringify(path)).join(', ')}]`;
  return `${diagnostic.code}${semanticLevel}${rule}${occurrences}${provenance}: ${diagnostic.message}`;
}

export function toEditorDiagnostics(
  sourceLength: number,
  diagnostics: readonly Diagnostic[],
  actionForDiagnostic?: SourceEditorDiagnosticActionProvider,
): readonly EditorDiagnostic[] {
  return diagnostics.map((diagnostic) => {
    const start = diagnostic.span?.start ?? 0;
    const end = diagnostic.span?.end ?? start;
    const from = Math.min(sourceLength, Math.max(0, start));
    const to = Math.min(sourceLength, Math.max(from, end));
    const action = actionForDiagnostic?.(diagnostic);
    return {
      from,
      to,
      severity:
        diagnostic.severity === 'error'
          ? 'error'
          : diagnostic.severity === 'warning'
            ? 'warning'
            : 'info',
      message: diagnosticMessage(diagnostic),
      ...(action === undefined
        ? {}
        : {
            actions: [
              {
                name: action.name,
                apply: (_view, actionFrom, actionTo) => action.apply(actionFrom, actionTo),
              },
            ],
          }),
    };
  });
}

export interface SourceEditor {
  readonly kind: SourceEditorKind;
  getValue(): string;
  getSelection(): SourceEditorSelection;
  setSelection(anchor: number, head: number): void;
  requestMeasure(): void;
  insertText(text: string): void;
  replaceRanges(ranges: readonly SourceEditorRangeEdit[]): void;
  revealRange(start: number, end: number): void;
  setDiagnostics(
    diagnostics: readonly Diagnostic[],
    actionForDiagnostic?: SourceEditorDiagnosticActionProvider,
  ): void;
  destroy(): void;
}

export interface SourceEditorDiagnosticAction {
  readonly name: string;
  readonly apply: (from: number, to: number) => void;
}

export type SourceEditorDiagnosticActionProvider = (
  diagnostic: Diagnostic,
) => SourceEditorDiagnosticAction | undefined;

export interface SourceEditorRangeEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface SourceEditorDiagnostics {
  readonly recorder: EditorInputDiagnosticRecorder;
  readonly role: EditorInputDiagnosticRole;
}

/** UTF-16 editor offsets; anchor/head retain orientation while start/end are normalized. */
export interface SourceEditorSelection {
  readonly anchor: number;
  readonly head: number;
  readonly start: number;
  readonly end: number;
}

function normalizedSelection(anchor: number, head: number): SourceEditorSelection {
  return { anchor, head, start: Math.min(anchor, head), end: Math.max(anchor, head) };
}

function clampEditorOffset(offset: number, length: number): number {
  return Math.max(0, Math.min(length, Math.trunc(offset)));
}

function validatedRanges(
  text: string,
  ranges: readonly SourceEditorRangeEdit[],
): readonly SourceEditorRangeEdit[] {
  const ordered = [...ranges].sort((left, right) => left.from - right.from);
  let previousEnd = -1;
  for (const range of ordered) {
    if (
      !Number.isSafeInteger(range.from) ||
      !Number.isSafeInteger(range.to) ||
      range.from < 0 ||
      range.to < range.from ||
      range.to > text.length ||
      range.from < previousEnd
    )
      throw new RangeError('Source editor ranges must be ordered, non-overlapping UTF-16 offsets.');
    previousEnd = range.to;
  }
  return ordered;
}

export function sourceSelectionFromCodeMirror(anchor: number, head: number): SourceEditorSelection {
  return normalizedSelection(anchor, head);
}

export function sourceSelectionFromNative(
  selectionStart: number,
  selectionEnd: number,
  direction: 'forward' | 'backward' | 'none',
): SourceEditorSelection {
  return direction === 'backward'
    ? normalizedSelection(selectionEnd, selectionStart)
    : normalizedSelection(selectionStart, selectionEnd);
}

export type SourceEditorKind = 'codemirror' | 'native';
export type SourceEditorMode = SourceEditorKind | 'auto';

// The installed CodeMirror view reads this per-constructor switch before using
// Android EditContext. Keep the workaround local to these editors, not global.
class AndroidEditorView extends EditorView {
  static EDIT_CONTEXT = false;
}

export function codeMirrorInputPolicy(userAgent: string): {
  readonly view: typeof EditorView;
  readonly activateOnTyping: boolean;
  readonly compatibilityPolicy: 'android-edit-context-disabled' | 'default-codemirror';
} {
  const android = /\bAndroid\b/.test(userAgent);
  return {
    view: android ? AndroidEditorView : EditorView,
    activateOnTyping: !android,
    compatibilityPolicy: android ? 'android-edit-context-disabled' : 'default-codemirror',
  };
}

export function chooseSourceEditorKind(
  mode: SourceEditorMode,
  _narrowCoarsePointer: boolean,
): SourceEditorKind {
  return mode === 'auto' ? 'codemirror' : mode;
}

export function createSourceEditor(
  parent: HTMLElement,
  initialValue: string,
  onChange: () => void,
  mode: SourceEditorMode = 'auto',
  ariaLabel = 'CombLang source editor, main.factorio.ts',
  diagnostics?: SourceEditorDiagnostics,
  onGoToDefinition?: (offset: number) => void,
  onOperatorHover?: OperatorHoverProvider,
  onCompletions?: CompletionSource,
): SourceEditor {
  const kind = chooseSourceEditorKind(
    mode,
    window.matchMedia('(max-width: 850px) and (pointer: coarse)').matches,
  );
  if (kind === 'native') {
    const textarea = document.createElement('textarea');
    textarea.className = 'native-source-editor';
    textarea.name = ariaLabel;
    textarea.value = initialValue;
    textarea.setAttribute('aria-label', ariaLabel);
    textarea.autocapitalize = 'off';
    textarea.autocomplete = 'off';
    textarea.setAttribute('autocorrect', 'off');
    textarea.spellcheck = false;
    textarea.wrap = 'off';
    textarea.addEventListener('input', onChange);
    if (onGoToDefinition !== undefined)
      textarea.addEventListener('keydown', (event) => {
        if (event.key !== 'F12') return;
        event.preventDefault();
        onGoToDefinition(
          sourceSelectionFromNative(
            textarea.selectionStart,
            textarea.selectionEnd,
            textarea.selectionDirection,
          ).head,
        );
      });
    parent.append(textarea);
    const diagnosticObserver =
      diagnostics === undefined
        ? undefined
        : observeEditorInputEvents(textarea, diagnostics.recorder, {
            role: diagnostics.role,
            mode: 'native',
            sample: () => ({
              selection: sourceSelectionFromNative(
                textarea.selectionStart,
                textarea.selectionEnd,
                textarea.selectionDirection,
              ),
              documentLength: textarea.value.length,
            }),
          });
    return {
      kind,
      getValue: () => textarea.value,
      getSelection: () =>
        sourceSelectionFromNative(
          textarea.selectionStart,
          textarea.selectionEnd,
          textarea.selectionDirection,
        ),
      setSelection: (anchor, head) => {
        const from = clampEditorOffset(anchor, textarea.value.length);
        const to = clampEditorOffset(head, textarea.value.length);
        textarea.setSelectionRange(
          Math.min(from, to),
          Math.max(from, to),
          from > to ? 'backward' : 'forward',
        );
      },
      requestMeasure: () => undefined,
      revealRange: (start, end) => {
        textarea.focus();
        textarea.setSelectionRange(start, end);
        const before = textarea.value.slice(0, start).split('\n');
        const line = before.length - 1;
        const style = getComputedStyle(textarea);
        const lineHeight = Number.parseFloat(style.lineHeight) || 20;
        textarea.scrollTop = Math.max(0, line * lineHeight - textarea.clientHeight / 2);
        const measure = document.createElement('canvas').getContext('2d');
        if (measure !== null) {
          measure.font = `${style.fontSize} ${style.fontFamily}`;
          const tabSize = Number.parseInt(style.tabSize, 10) || 4;
          const prefix = before
            .at(-1)!
            .split('\t')
            .reduce(
              (text, part, index) =>
                text + (index === 0 ? '' : ' '.repeat(tabSize - (text.length % tabSize))) + part,
              '',
            );
          textarea.scrollLeft = Math.max(
            0,
            measure.measureText(prefix).width - textarea.clientWidth / 3,
          );
        }
        textarea.scrollIntoView({ block: 'center' });
      },
      insertText: (text) => {
        const separator = textarea.value.length === 0 || textarea.value.endsWith('\n') ? '' : '\n';
        const insertion = `${separator}${text}`;
        textarea.setRangeText(insertion, textarea.value.length, textarea.value.length, 'end');
        textarea.focus();
        onChange();
      },
      replaceRanges: (ranges) => {
        const ordered = validatedRanges(textarea.value, ranges);
        if (ordered.length === 0) return;
        for (const range of [...ordered].reverse())
          textarea.setRangeText(range.insert, range.from, range.to, 'preserve');
        onChange();
      },
      setDiagnostics: (diagnostics) => {
        const errors = diagnostics.filter(({ severity }) => severity === 'error').length;
        textarea.setAttribute('aria-invalid', String(errors > 0));
        textarea.title = diagnostics.map(diagnosticMessage).join('\n');
      },
      destroy: () => {
        diagnosticObserver?.destroy();
        textarea.remove();
      },
    };
  }

  const inputPolicy = codeMirrorInputPolicy(navigator.userAgent);
  let pointerOperatorOffset: number | undefined;
  let readCompositionState = (): boolean => false;
  const state = EditorState.create({
    doc: initialValue,
    extensions: [
      lineNumbers(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(combLangHighlightStyle),
      bracketMatching(),
      closeBrackets(),
      autocompletion({ activateOnTyping: inputPolicy.activateOnTyping }),
      ...(onOperatorHover === undefined
        ? []
        : [
            operatorHoverExtension((offset) => {
              pointerOperatorOffset = offset;
              return onOperatorHover(offset);
            }),
          ]),
      lintGutter(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      javascript({ typescript: true }),
      typescriptLanguage.data.of({ autocomplete: onCompletions ?? dslCompletionSource }),
      EditorView.contentAttributes.of({
        'aria-label': ariaLabel,
        autocapitalize: 'off',
        autocomplete: 'off',
        autocorrect: 'off',
        spellcheck: 'false',
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange();
        if (diagnostics !== undefined)
          for (const transaction of update.transactions)
            recordCodeMirrorTransaction(
              diagnostics.recorder,
              diagnostics.role,
              transaction,
              readCompositionState(),
            );
      }),
      keymap.of([
        ...(onGoToDefinition === undefined
          ? []
          : [
              {
                key: 'F12',
                run: (editor: EditorView) => {
                  onGoToDefinition(editor.state.selection.main.head);
                  return true;
                },
              },
            ]),
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
      ]),
    ],
  });
  const view = new inputPolicy.view({ state, parent });
  const invalidateOperatorHover = (): void => {
    if (pointerOperatorOffset === undefined) return;
    pointerOperatorOffset = undefined;
    void onOperatorHover?.(undefined);
  };
  const trackOperatorPointer = (event: PointerEvent): void => {
    if (onOperatorHover === undefined) return;
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const offset = position === null ? undefined : operatorOffsetAt(view, position);
    if (offset === pointerOperatorOffset) return;
    pointerOperatorOffset = offset;
    void onOperatorHover(undefined);
  };
  view.dom.addEventListener('pointermove', trackOperatorPointer);
  view.dom.addEventListener('pointerleave', invalidateOperatorHover);
  const diagnosticObserver =
    diagnostics === undefined
      ? undefined
      : observeEditorInputEvents(view.dom, diagnostics.recorder, {
          role: diagnostics.role,
          mode: 'codemirror',
          sample: () => {
            const main = view.state.selection.main;
            return {
              selection: {
                anchor: main.anchor,
                head: main.head,
                start: Math.min(main.anchor, main.head),
                end: Math.max(main.anchor, main.head),
              },
              documentLength: view.state.doc.length,
            };
          },
        });
  if (diagnosticObserver !== undefined) readCompositionState = diagnosticObserver.isComposing;
  return {
    kind,
    getValue: () => view.state.doc.toString(),
    getSelection: () =>
      sourceSelectionFromCodeMirror(
        view.state.selection.main.anchor,
        view.state.selection.main.head,
      ),
    setSelection: (anchor, head) =>
      view.dispatch({
        selection: {
          anchor: clampEditorOffset(anchor, view.state.doc.length),
          head: clampEditorOffset(head, view.state.doc.length),
        },
      }),
    requestMeasure: () => view.requestMeasure(),
    revealRange: (start, end) => {
      const effects: ReturnType<typeof unfoldEffect.of>[] = [];
      foldedRanges(view.state).between(start, end, (from, to) => {
        effects.push(unfoldEffect.of({ from, to }));
      });
      view.dispatch({ selection: { anchor: start, head: end }, effects, scrollIntoView: true });
      view.focus();
      view.dom.scrollIntoView({ block: 'center' });
    },
    insertText: (text) => {
      const separator =
        view.state.doc.length === 0 || view.state.doc.toString().endsWith('\n') ? '' : '\n';
      const insertion = `${separator}${text}`;
      const end = view.state.doc.length;
      view.dispatch({
        changes: { from: end, insert: insertion },
        selection: { anchor: end + insertion.length },
        scrollIntoView: true,
      });
      view.focus();
    },
    replaceRanges: (ranges) => {
      const ordered = validatedRanges(view.state.doc.toString(), ranges);
      if (ordered.length === 0) return;
      view.dispatch({
        changes: ordered.map(({ from, to, insert }) => ({ from, to, insert })),
        annotations: isolateHistory.of('full'),
      });
    },
    setDiagnostics: (diagnostics, actionForDiagnostic) => {
      view.dispatch(
        setDiagnostics(
          view.state,
          toEditorDiagnostics(view.state.doc.length, diagnostics, actionForDiagnostic),
        ),
      );
    },
    destroy: () => {
      diagnosticObserver?.destroy();
      view.dom.removeEventListener('pointermove', trackOperatorPointer);
      view.dom.removeEventListener('pointerleave', invalidateOperatorHover);
      view.destroy();
    },
  };
}
