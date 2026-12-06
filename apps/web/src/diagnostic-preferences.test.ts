import { describe, expect, test } from 'vitest';
import { diagnosticRuleRegistry, type Diagnostic } from '@comblang/shared';
import {
  EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY,
  bindEachConcreteCopyHintPreference,
  loadEachConcreteCopyHintPreference,
  saveEachConcreteCopyHintPreference,
  visibleWorkbenchDiagnostics,
  workbenchDiagnosticPolicy,
} from './diagnostic-preferences.js';

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    values,
  };
}

function checkbox(initial = false): EventTarget & { checked: boolean } {
  const control = new EventTarget() as EventTarget & { checked: boolean };
  control.checked = initial;
  return control;
}

const eachCopyHint: Diagnostic = {
  code: 'CL2003',
  severity: 'hint',
  message: 'Prefer an explicit Each-to-concrete copy.',
  ruleId: 'decider.each-concrete-copy',
};

const warning: Diagnostic = {
  code: 'CL2001',
  severity: 'warning',
  message: 'Existing warning.',
  ruleId: 'producer.unused-output',
};

describe('workbench diagnostic preferences', () => {
  test('defaults off and restores only the saved local preference', () => {
    expect(loadEachConcreteCopyHintPreference(undefined)).toBe(false);
    expect(loadEachConcreteCopyHintPreference(storage())).toBe(false);
    expect(
      loadEachConcreteCopyHintPreference(
        storage({ [EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY]: 'true' }),
      ),
    ).toBe(true);
    expect(
      loadEachConcreteCopyHintPreference(
        storage({ [EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY]: 'unexpected' }),
      ),
    ).toBe(false);
  });

  test('enables and disables the preference without writing project data', () => {
    const saved = storage();
    saveEachConcreteCopyHintPreference(saved, true);
    expect(loadEachConcreteCopyHintPreference(saved)).toBe(true);
    saveEachConcreteCopyHintPreference(saved, false);
    expect(loadEachConcreteCopyHintPreference(saved)).toBe(false);
    expect([...saved.values.keys()]).toEqual([EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY]);
  });

  test('requests the Each hint while keeping other registered hint rules disabled', () => {
    const policy = workbenchDiagnosticPolicy();
    expect(policy).toMatchObject({
      levels: { error: true, warning: true, note: true, hint: true },
      rules: { 'decider.each-concrete-copy': { enabled: true } },
    });
    const otherHintRules = Object.values(diagnosticRuleRegistry)
      .filter(
        ({ ruleId, defaultSeverity }) =>
          defaultSeverity === 'hint' && ruleId !== 'decider.each-concrete-copy',
      )
      .map(({ ruleId }) => ruleId);
    for (const ruleId of otherHintRules) expect(policy.rules[ruleId]).toEqual({ enabled: false });
  });

  test('binds the checkbox to current diagnostics without touching workbench runtime state', () => {
    const saved = storage();
    const control = checkbox();
    const workbenchState = {
      sourceRevision: 9,
      tick: 12,
      selectedTick: 10,
      history: ['T0', 'T12'],
      parameterBindings: { threshold: 41 },
      testResults: ['passed case'],
      draft: 'unsaved draft',
      editor: {
        diagnostics: [] as readonly Diagnostic[],
        setDiagnostics(diagnostics: readonly Diagnostic[]) {
          this.diagnostics = diagnostics;
        },
      },
    };
    const runtimeSnapshot = {
      sourceRevision: workbenchState.sourceRevision,
      tick: workbenchState.tick,
      selectedTick: workbenchState.selectedTick,
      history: workbenchState.history,
      parameterBindings: workbenchState.parameterBindings,
      testResults: workbenchState.testResults,
      draft: workbenchState.draft,
      editor: workbenchState.editor,
    };
    const editorInstance = workbenchState.editor;
    let currentDiagnostics: readonly Diagnostic[] = [];
    let preference = false;
    bindEachConcreteCopyHintPreference(
      control,
      saved,
      false,
      () => currentDiagnostics,
      (visible, enabled) => {
        preference = enabled;
        workbenchState.editor.setDiagnostics(visible);
      },
    );

    expect(control.checked).toBe(false);
    // A preference change while the Worker is busy updates only the current editor markers.
    control.checked = true;
    control.dispatchEvent(new Event('change'));
    expect(preference).toBe(true);
    expect(workbenchState.editor.diagnostics).toEqual([]);

    // The accepted Worker reply applies the current preference to its unfiltered diagnostics.
    currentDiagnostics = [eachCopyHint, warning];
    workbenchState.editor.setDiagnostics(
      visibleWorkbenchDiagnostics(currentDiagnostics, preference),
    );
    expect(workbenchState.editor.diagnostics).toEqual([eachCopyHint, warning]);

    // Toggling after the reply uses that retained diagnostic set, without replacing the editor.
    control.checked = false;
    control.dispatchEvent(new Event('change'));
    expect(workbenchState.editor.diagnostics).toEqual([warning]);
    expect(loadEachConcreteCopyHintPreference(saved)).toBe(false);
    expect({ ...workbenchState, editor: editorInstance }).toEqual(runtimeSnapshot);
    expect(workbenchState.editor).toBe(editorInstance);
  });

  test('hides only the targeted advisory and always retains its authoritative errors', () => {
    const authoritative: Diagnostic = { ...eachCopyHint, severity: 'error' };
    expect(visibleWorkbenchDiagnostics([eachCopyHint, warning], false)).toEqual([warning]);
    expect(visibleWorkbenchDiagnostics([authoritative, warning], false)).toEqual([
      authoritative,
      warning,
    ]);
  });

  test('treats inaccessible local storage as an unavailable preference store', () => {
    const blocked = {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('storage blocked');
      },
    };
    expect(loadEachConcreteCopyHintPreference(blocked)).toBe(false);
    expect(() => saveEachConcreteCopyHintPreference(blocked, true)).not.toThrow();
  });
});
