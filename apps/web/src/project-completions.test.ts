import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { javascript } from '@codemirror/lang-javascript';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState, type Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SourceProjectCompletionRole, SourceProjectSnapshot } from '@comblang/language';
import { describe, expect, test } from 'vitest';

import {
  createSourceProjectCompletionSource,
  dslCompletionSource,
  type ActiveSourceCompletionContext,
} from './project-completions.js';
import { SourceProjectCompletionIndex } from '@comblang/language';

const snapshot = {
  circuitEntry: 'src/main.ts',
  testEntry: 'tests/circuit.test.ts',
  files: [
    { path: 'src/main.ts', text: '' },
    { path: 'tests/circuit.test.ts', text: '' },
    {
      path: 'src/lib/count.ts',
      text: 'export function count() { return 1; }\nexport const total = 2;',
    },
    { path: 'src/lib/empty.ts', text: 'const localOnly = 0;' },
    { path: 'tests/helpers.ts', text: 'export function testSignal() { return 1; }' },
  ],
} as unknown as SourceProjectSnapshot;

function stateFor(text: string): EditorState {
  const state = EditorState.create({
    doc: text,
    selection: { anchor: text.length },
    extensions: [javascript({ typescript: true })],
  });
  ensureSyntaxTree(state, text.length, 1000);
  return state;
}

function completionContext(text: string, position = text.length): CompletionContext {
  const state = stateFor(text).update({ selection: { anchor: position } }).state;
  return new CompletionContext(state, position, true);
}

function sourceHarness(
  initial: {
    readonly filePath?: string;
    readonly role?: SourceProjectCompletionRole;
    readonly project?: SourceProjectSnapshot;
  } = {},
) {
  let filePath = initial.filePath ?? 'src/main.ts';
  let role = initial.role ?? 'circuit';
  const index = new SourceProjectCompletionIndex();
  const current = (): ActiveSourceCompletionContext => ({
    snapshot: initial.project ?? snapshot,
    filePath,
    role,
    isCurrent: () => true,
  });
  return {
    source: createSourceProjectCompletionSource(index, current),
    setCurrent(next: { readonly filePath?: string; readonly role?: SourceProjectCompletionRole }) {
      filePath = next.filePath ?? filePath;
      role = next.role ?? role;
    },
  };
}

function options(result: CompletionResult | null): readonly string[] {
  return result?.options.map(({ label }) => label) ?? [];
}

function applyCompletion(state: EditorState, result: CompletionResult, label: string): EditorState {
  let current = state;
  const view = {
    get state() {
      return current;
    },
    dispatch(transaction: Transaction) {
      current = current.update(transaction).state;
    },
  } as unknown as EditorView;
  const completion = result.options.find((item) => item.label === label);
  if (typeof completion?.apply !== 'function') throw new Error(`Missing completion ${label}`);
  completion.apply(view, completion, result.from, result.to ?? current.selection.main.head);
  return current;
}

describe('project-aware source completions', () => {
  test('escapes the surrounding quote when inserting a module path', () => {
    const path = "src/lib/quo'ted.ts";
    const harness = sourceHarness({
      project: {
        ...snapshot,
        files: [...snapshot.files, { path, text: 'export const count = 1;' }],
      },
    });
    const text = "import { count } from './lib/quo';";
    const context = completionContext(text, text.lastIndexOf("'"));
    const result = harness.source(context);
    if (result === null) throw new Error('Expected module completion.');
    expect(applyCompletion(context.state, result, "./lib/quo'ted.ts").doc.toString()).toBe(
      "import { count } from './lib/quo\\'ted.ts';",
    );
    const completedPath = "import { cou } from './lib/quo\\'ted.ts';";
    expect(
      options(harness.source(completionContext(completedPath, completedPath.indexOf('cou') + 3))),
    ).toEqual(['count']);
  });

  test('offers the test API in the test entry without suggesting circuit constructors', () => {
    const harness = sourceHarness({ filePath: 'tests/circuit.test.ts', role: 'test' });
    expect(options(harness.source(completionContext('tes')))).toContain('test');
    expect(options(harness.source(completionContext('Sig')))).toContain('Signal');
    expect(options(harness.source(completionContext('Net')))).not.toContain('Network');
  });

  test('ranks visible imports and DSL names by the typed prefix', () => {
    const aliasText = "import { count as total } from './lib/count.ts';\ntot";
    const alias = sourceHarness().source(completionContext(aliasText));
    expect(options(alias)).toContain('total');
    expect(options(alias).every((label) => label.startsWith('tot'))).toBe(true);
    expect(alias?.options.find((item) => item.label === 'total')?.section).toMatchObject({
      name: 'Project',
    });

    const harness = sourceHarness();
    const text = 'const Signal = 1;\nSig';
    const result = harness.source(completionContext(text));
    expect(options(result)).toContain('Signal');
    expect(options(result).every((label) => label.startsWith('Sig'))).toBe(true);
    expect(options(result).filter((label) => label === 'Signal')).toHaveLength(1);
    expect(result?.options.find((item) => item.label === 'Signal')?.section).toMatchObject({
      name: 'Project',
    });
    expect(options(result)).not.toContain('Network');
  });

  test('suggests only exact-case supported relative module paths and named exports', () => {
    const harness = sourceHarness();
    const pathText = "import { count } from './lib/co";
    const path = harness.source(completionContext(pathText));
    expect(options(path)).toEqual(['./lib/count.ts']);
    expect(path?.from).toBe(pathText.indexOf('./lib/co'));

    const importText = "import { cou } from './lib/count.ts';";
    const imported = harness.source(completionContext(importText, importText.indexOf('cou') + 3));
    expect(options(imported)).toEqual(['count']);

    const shadowedText = "import { count, cou } from './lib/count.ts';";
    const shadowed = harness.source(
      completionContext(shadowedText, shadowedText.indexOf('cou') + 3),
    );
    expect(options(shadowed)).toEqual([]);
    const aliasedShadow = "import { count as amount, cou } from './lib/count.ts';";
    expect(
      options(harness.source(completionContext(aliasedShadow, aliasedShadow.indexOf('cou') + 3))),
    ).toEqual([]);

    const unsupported = "import { count } from './Lib/co";
    expect(options(harness.source(completionContext(unsupported)))).toEqual([]);
    const typeOnly = "import type { count } from './lib/co";
    expect(options(harness.source(completionContext(typeOnly)))).toEqual([]);
    const inlineType = "import { type cou } from './lib/count.ts';";
    expect(
      options(harness.source(completionContext(inlineType, inlineType.indexOf('cou') + 3))),
    ).toEqual([]);
    const inlineTypeDslName = "import { type Net } from './lib/count.ts';";
    expect(
      harness.source(completionContext(inlineTypeDslName, inlineTypeDslName.indexOf('Net') + 3)),
    ).toBeNull();
    const defaultImport = "import Net from './lib/count.ts';";
    expect(
      harness.source(completionContext(defaultImport, defaultImport.indexOf('Net') + 3)),
    ).toBeNull();
  });

  test('keeps test helper modules available only in the test role', () => {
    const harness = sourceHarness({ filePath: 'tests/circuit.test.ts', role: 'test' });
    const text = "import { testSignal } from './he";
    expect(options(harness.source(completionContext(text)))).toEqual(['./helpers.ts']);
    const namedText = "import { testSi } from './helpers.ts';";
    expect(
      options(harness.source(completionContext(namedText, namedText.indexOf('testSi') + 6))),
    ).toEqual(['testSignal']);

    const circuitHarness = sourceHarness();
    const blockedEntry = "import { anything } from '../tests/ci";
    expect(options(circuitHarness.source(completionContext(blockedEntry)))).toEqual([]);
  });

  test('does not complete comments, unrelated strings, or member positions', () => {
    const harness = sourceHarness();
    for (const [text, position] of [
      ['// Sig', 6],
      ["const message = 'Sig';", 20],
      ['object.Sig', 10],
    ] as const) {
      expect(harness.source(completionContext(text, position))).toBeNull();
    }
  });

  test('applies only the literal identifier and preserves Unicode UTF-16 offsets', () => {
    const harness = sourceHarness();
    const text = '// 🛰️\nSig';
    const state = stateFor(text);
    const result = harness.source(new CompletionContext(state, text.length, true));
    expect(result?.from).toBe(text.lastIndexOf('Sig'));
    const applied = applyCompletion(state, result!, 'Signal');
    expect(applied.doc.toString()).toBe('// 🛰️\nSignal');
  });

  test('drops stale applies after selection, file, or role changes', () => {
    for (const stale of ['selection', 'file', 'role'] as const) {
      const harness = sourceHarness();
      const text = 'Sig';
      const state = stateFor(text);
      const result = harness.source(new CompletionContext(state, text.length, true))!;
      let staleState = state;
      if (stale === 'selection') {
        staleState = state.update({ selection: { anchor: 0, head: 1 } }).state;
      } else if (stale === 'file') {
        harness.setCurrent({ filePath: 'src/other.ts' });
      } else {
        harness.setCurrent({ role: 'module' });
      }
      const applied = applyCompletion(staleState, result, 'Signal');
      expect(applied.doc.toString()).toBe(text);
    }
  });

  test('provides standalone DSL completions when no project context is attached', () => {
    const text = 'Net';
    const result = dslCompletionSource(completionContext(text));
    const network = result?.options.find((item) => item.label === 'Network');
    expect(network?.type).toBe('class');
    expect(options(result).every((label) => label.startsWith('Net'))).toBe(true);
    const typeResult = dslCompletionSource(completionContext('Comb'));
    expect(typeResult?.options.find((item) => item.label === 'Combinator')?.type).toBe('type');
    expect(dslCompletionSource(completionContext(''))).toBeNull();
  });
});
