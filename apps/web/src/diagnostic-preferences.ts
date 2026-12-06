import {
  diagnosticRuleRegistry,
  parseDiagnosticPolicy,
  type Diagnostic,
  type DiagnosticPolicy,
} from '@comblang/shared';

export const EACH_CONCRETE_COPY_HINT_RULE_ID = 'decider.each-concrete-copy';
export const EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY =
  'comblang.web.diagnostics.each-concrete-copy.v1';

export interface DiagnosticPreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface DiagnosticHintCheckbox {
  checked: boolean;
  addEventListener(type: 'change', listener: EventListenerOrEventListenerObject): void;
}

/** Local UI preference; unavailable or malformed browser storage defaults to off. */
export function loadEachConcreteCopyHintPreference(
  storage: DiagnosticPreferenceStorage | undefined,
): boolean {
  try {
    return storage?.getItem(EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Persist only the UI preference, independently from project contents and exports. */
export function saveEachConcreteCopyHintPreference(
  storage: DiagnosticPreferenceStorage | undefined,
  enabled: boolean,
): void {
  try {
    storage?.setItem(EACH_CONCRETE_COPY_HINT_PREFERENCE_KEY, String(enabled));
  } catch {
    // Keep the in-memory setting usable when browser storage is unavailable.
  }
}

/** Keep the hint in the Worker result while excluding every other registered hint rule. */
export function workbenchDiagnosticPolicy(): DiagnosticPolicy {
  const rules = Object.fromEntries([
    ...Object.values(diagnosticRuleRegistry)
      .filter(
        ({ ruleId, defaultSeverity }) =>
          defaultSeverity === 'hint' && ruleId !== EACH_CONCRETE_COPY_HINT_RULE_ID,
      )
      .map(({ ruleId }) => [ruleId, { enabled: false }] as const),
    [EACH_CONCRETE_COPY_HINT_RULE_ID, { enabled: true }] as const,
  ]);
  return parseDiagnosticPolicy({ levels: { hint: true }, rules });
}

/** Applies the local preference to the one advisory while retaining authoritative errors. */
export function visibleWorkbenchDiagnostics(
  diagnostics: readonly Diagnostic[],
  showEachConcreteCopyHint: boolean,
): readonly Diagnostic[] {
  return diagnostics.filter(
    ({ ruleId, severity }) =>
      showEachConcreteCopyHint || ruleId !== EACH_CONCRETE_COPY_HINT_RULE_ID || severity !== 'hint',
  );
}

/** Persist a checkbox change and render the current diagnostics without recompilation. */
export function bindEachConcreteCopyHintPreference(
  checkbox: DiagnosticHintCheckbox,
  storage: DiagnosticPreferenceStorage | undefined,
  initiallyEnabled: boolean,
  currentDiagnostics: () => readonly Diagnostic[],
  render: (visible: readonly Diagnostic[], enabled: boolean) => void,
): void {
  checkbox.checked = initiallyEnabled;
  checkbox.addEventListener('change', () => {
    const enabled = checkbox.checked;
    saveEachConcreteCopyHintPreference(storage, enabled);
    render(visibleWorkbenchDiagnostics(currentDiagnostics(), enabled), enabled);
  });
}
