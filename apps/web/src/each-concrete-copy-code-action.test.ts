import { sourceFileId, type Diagnostic } from '@comblang/shared';
import { describe, expect, test, vi } from 'vitest';

import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import { workbenchDiagnosticPolicy } from './diagnostic-preferences.js';
import {
  createEachConcreteCopyCodeAction,
  planEachConcreteCopyEdit,
} from './each-concrete-copy-code-action.js';

const circuitPath = 'main.factorio.ts';

function hintFor(text: string, access = 'input[A]', path = circuitPath): Diagnostic {
  const start = text.lastIndexOf(access);
  if (start < 0) throw new Error(`Could not find ${access} in test source.`);
  return {
    code: 'CL2003',
    severity: 'hint',
    message: 'Prefer explicit Each-copy output.',
    ruleId: 'decider.each-concrete-copy',
    span: { fileId: sourceFileId(path), start, end: start + access.length },
  };
}

async function compile(text: string, revision: number) {
  return new CompilerWorkerRuntime().handleProject({
    kind: 'project',
    revision,
    project: { circuitEntry: circuitPath, files: [{ path: circuitPath, text }] },
    diagnosticPolicy: workbenchDiagnosticPolicy(),
  });
}

function deciderRows(result: Awaited<ReturnType<typeof compile>>['result']) {
  return result.plan?.producers
    .filter((producer) => producer.kind === 'decider')
    .map(({ condition, output, outputs, elseOutputs }) => ({
      condition,
      output,
      outputs,
      elseOutputs,
    }));
}

describe('Each-to-concrete copy code action', () => {
  test.each([
    [
      'a string-valued index identifier',
      `const A = 'iron-plate';
const input = CC(5 * Signal(A));
const out: Network = when(input[EACH] > 0).then(input[A]);`,
    ],
    [
      'a shadowing function argument',
      `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
function Copy(A) {
  return when(input[EACH] > 0).then(input[A]);
}
const out = Copy('iron-plate');`,
    ],
  ])('does not offer an unsafe rewrite for %s', async (_label, source) => {
    const compiled = await compile(source, 20);
    const hint = compiled.result.compilerDiagnostics.find(
      ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
    );

    expect(hint).toBeDefined();
    expect(compiled.result.plan).toBeDefined();
    expect(
      compiled.result.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
    ).toEqual([]);
    expect(source.slice(hint!.span!.start, hint!.span!.end)).toContain('input[A]');
    expect(planEachConcreteCopyEdit(circuitPath, source, hint!)).toBeUndefined();
  });

  test('does not rewrite an Each hint whose function body is also called with scalar mode', async () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
function Copy(condition) {
  return when(condition).then(input[A]);
}
const each: Network = Copy(input[EACH] > 0);
const scalar: Network = Copy(input[A] > 0);`;
    const compiled = await compile(source, 21);
    const hint = compiled.result.compilerDiagnostics.find(
      ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
    );

    expect(compiled.result.plan).toBeDefined();
    expect(
      compiled.result.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
    ).toEqual([]);
    expect(hint).toBeDefined();
    expect(source.slice(hint!.span!.start, hint!.span!.end)).toBe('input[A]');
    expect(planEachConcreteCopyEdit(circuitPath, source, hint!)).toBeUndefined();
  });

  test.each([
    [
      'an indirect condition',
      `const condition = input[EACH] > 0;
const output = when(condition).then(input[A]);`,
      'input[A]',
    ],
    [
      'an indirect output value',
      `const copy = input[A];
const output = when(input[EACH] > 0).then(copy);`,
      'input[A]',
    ],
    [
      'a loop body',
      `const output = new Network();
for (let index = 0; index < 2; index++) {
  output += when(input[EACH] > 0).then(input[A]);
}`,
      'input[A]',
    ],
    ['a callback body', `const build = () => when(input[EACH] > 0).then(input[A]);`, 'input[A]'],
  ])('skips %s even when its local syntax contains Each', (_label, body, access) => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
${body}`;
    expect(planEachConcreteCopyEdit(circuitPath, source, hintFor(source, access))).toBeUndefined();
  });

  test('rewrites only the exact hinted element access and preserves generated Decider rows', async () => {
    const implicitSource = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = new Network();
output += when(input[EACH] > 0).then(input[A]);`;
    const implicit = await compile(implicitSource, 1);
    const hint = implicit.result.compilerDiagnostics.find(
      ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
    );
    expect(hint).toBeDefined();
    expect(implicitSource.slice(hint!.span!.start, hint!.span!.end)).toBe('input[A]');

    const edit = planEachConcreteCopyEdit(circuitPath, implicitSource, hint!);
    expect(edit).toMatchObject({ insert: '.into(A)' });
    const explicitSource =
      implicitSource.slice(0, edit!.from) + edit!.insert + implicitSource.slice(edit!.to);
    expect(explicitSource).toContain('.then(input.into(A))');

    const explicit = await compile(explicitSource, 2);
    expect(
      explicit.result.compilerDiagnostics.filter(
        ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
      ),
    ).toEqual([]);
    expect(deciderRows(explicit.result)).toEqual(deciderRows(implicit.result));
  });

  test('preserves the direct Network constructor case through Worker recompilation', async () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = when(input[EACH] > 0).then(input[A]);`;
    const implicit = await compile(source, 4);
    const hint = implicit.result.compilerDiagnostics.find(
      ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
    );
    expect(hint).toBeDefined();
    expect(planEachConcreteCopyEdit(circuitPath, source, hint!)).toBeDefined();

    const edit = planEachConcreteCopyEdit(circuitPath, source, hint!)!;
    const explicitSource = source.slice(0, edit.from) + edit.insert + source.slice(edit.to);
    const explicit = await compile(explicitSource, 5);
    expect(
      explicit.result.compilerDiagnostics.filter(
        ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
      ),
    ).toEqual([]);
    expect(deciderRows(explicit.result)).toEqual(deciderRows(implicit.result));
  });

  test('supports a direct pair receiver and leaves its source text intact', async () => {
    const source = `const A = Signal('virtual', 'signal-A');
const red = CC(2 * A);
const green = CC(3 * A);
const input = pair(red, green);
const result = when(input[EACH] > 0).then(pair(red, green)[A]);`;
    const compiled = await compile(source, 2);
    const hint = compiled.result.compilerDiagnostics.find(
      ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
    );
    expect(hint).toBeDefined();
    expect(
      compiled.result.pipelineDiagnostics.filter(({ severity }) => severity === 'error'),
    ).toEqual([]);

    const diagnostic = hintFor(source, 'pair(red, green)[A]');
    const edit = planEachConcreteCopyEdit(circuitPath, source, diagnostic);
    expect(edit).toMatchObject({
      from: source.lastIndexOf('pair(red, green)') + 'pair(red, green)'.length,
      insert: '.into(A)',
    });
    expect(planEachConcreteCopyEdit(circuitPath, source, hint!)).toEqual(edit);
    const explicitSource = source.slice(0, edit!.from) + edit!.insert + source.slice(edit!.to);
    expect(explicitSource).toContain('pair(red, green).into(A)');

    const explicit = await compile(explicitSource, 3);
    expect(
      explicit.result.compilerDiagnostics.filter(
        ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
      ),
    ).toEqual([]);
    expect(deciderRows(explicit.result)).toEqual(deciderRows(compiled.result));
  });

  test('offers no edit for non-Each output, aliases, string shorthand, or unsupported spans', async () => {
    const nonEachSource = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = new Network();
output += when(input[A] > 0).then(input[A]);`;
    const nonEach = await compile(nonEachSource, 3);
    expect(
      nonEach.result.compilerDiagnostics.some(
        ({ ruleId }) => ruleId === 'decider.each-concrete-copy',
      ),
    ).toBe(false);

    const aliasSource = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const outputCopy = input[A];
const output = when(input[EACH] > 0).then(outputCopy);`;
    const aliasReference = hintFor(aliasSource, 'outputCopy');
    const stringSource = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = when(input[EACH] > 0).then(input["signal-A"]);`;
    const stringHint = hintFor(stringSource, 'input["signal-A"]');
    const ordinarySource = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = when(input[EACH] > 0).then(input[A]);`;
    const ordinaryHint = hintFor(ordinarySource);
    const partialSpan: Diagnostic = {
      ...ordinaryHint,
      span: {
        ...ordinaryHint.span!,
        start: ordinaryHint.span!.start + 'input'.length,
      },
    };

    expect(planEachConcreteCopyEdit(circuitPath, aliasSource, aliasReference)).toBeUndefined();
    expect(planEachConcreteCopyEdit(circuitPath, stringSource, stringHint)).toBeUndefined();
    expect(planEachConcreteCopyEdit(circuitPath, ordinarySource, partialSpan)).toBeUndefined();
    expect(
      planEachConcreteCopyEdit('shared/build.ts', ordinarySource, ordinaryHint),
    ).toBeUndefined();
  });

  test('skips comments that the replacement would remove', () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = when(input[EACH] > 0).then(input /* keep this note */ [A]);`;
    expect(
      planEachConcreteCopyEdit(
        circuitPath,
        source,
        hintFor(source, 'input /* keep this note */ [A]'),
      ),
    ).toBeUndefined();
  });

  test('rejects stale revisions and routes a helper edit only to its current owner', () => {
    const path = 'shared/build.ts';
    const source = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
export const output = when(input[EACH] > 0).then(input[A]);`;
    const diagnostic = hintFor(source, 'input[A]', path);
    const revision = 12;
    const editIdentity = 8;
    const entryDraft = 'const output = build(input);';
    let helperDraft = source;
    const current = {
      filePath: path,
      sourceText: source,
      sourceRevision: revision,
      sourceEditIdentity: editIdentity,
      diagnosticIsCurrent: true,
      editorIsCurrent: true,
    };
    const action = createEachConcreteCopyCodeAction(
      path,
      source,
      diagnostic,
      revision,
      editIdentity,
      () => current,
      (edit) => {
        helperDraft = helperDraft.slice(0, edit.from) + edit.insert + helperDraft.slice(edit.to);
      },
    );
    expect(action?.name).toBe('Use .into(…)');

    action?.apply(diagnostic.span!.start, diagnostic.span!.end);
    expect(helperDraft).toContain('input.into(A)');
    expect(entryDraft).toBe('const output = build(input);');

    const beforeStaleApply = helperDraft;
    current.sourceRevision += 1;
    action?.apply(diagnostic.span!.start, diagnostic.span!.end);
    expect(helperDraft).toBe(beforeStaleApply);
  });

  test('revalidates owner, diagnostic identity, source slice and current range at activation', () => {
    const source = `const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = when(input[EACH] > 0).then(input[A]);`;
    const diagnostic = hintFor(source);
    const start = 5;
    const editIdentity = 2;
    const current = {
      filePath: circuitPath,
      sourceText: source,
      sourceRevision: start,
      sourceEditIdentity: editIdentity,
      diagnosticIsCurrent: true,
      editorIsCurrent: true,
    };
    const applyEdit = vi.fn();
    const action = createEachConcreteCopyCodeAction(
      circuitPath,
      source,
      diagnostic,
      start,
      editIdentity,
      () => current,
      applyEdit,
    );
    const span = diagnostic.span!;

    for (const change of [
      { filePath: 'other.ts' },
      { sourceText: source.replace('input[A]', 'input[B]') },
      { sourceRevision: start + 1 },
      { sourceEditIdentity: editIdentity + 1 },
      { diagnosticIsCurrent: false },
      { editorIsCurrent: false },
    ]) {
      Object.assign(current, change);
      action?.apply(span.start, span.end);
      expect(applyEdit).not.toHaveBeenCalled();
      Object.assign(current, {
        filePath: circuitPath,
        sourceText: source,
        sourceRevision: start,
        sourceEditIdentity: editIdentity,
        diagnosticIsCurrent: true,
        editorIsCurrent: true,
      });
    }

    action?.apply(span.start + 1, span.end);
    expect(applyEdit).not.toHaveBeenCalled();
  });
});
