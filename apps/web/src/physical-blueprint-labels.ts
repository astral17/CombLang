export type NativeDeciderSection = 'conditions' | 'outputs' | 'else_outputs';

export interface NativeDeciderInspectorState {
  readonly section: NativeDeciderSection;
  readonly page: number;
}

export interface NativeDeciderPage {
  readonly section: NativeDeciderSection;
  readonly rows: readonly unknown[];
  readonly total: number;
  readonly page: number;
  readonly pageCount: number;
  readonly elsePresent: boolean;
}

const DEFAULT_DECIDER_PAGE_SIZE = 20;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function rows(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

function networkMaskLabel(value: unknown, defaultAll = true): string {
  const mask = record(value);
  const red = mask === undefined || typeof mask.red !== 'boolean' ? defaultAll : mask.red;
  const green = mask === undefined || typeof mask.green !== 'boolean' ? defaultAll : mask.green;
  if (red && green) return 'red + green';
  if (red) return 'red';
  if (green) return 'green';
  return 'no network';
}

/** Full native signal identity used in Properties and qualified compact body labels. */
export function nativeSignalIdentity(value: unknown): string {
  const signal = record(value);
  if (signal === undefined || typeof signal.name !== 'string' || signal.name.length === 0)
    return 'unknown signal';
  const type = typeof signal.type === 'string' ? signal.type : 'item';
  const wildcard =
    type === 'virtual'
      ? {
          'signal-each': 'EACH',
          'signal-anything': 'ANYTHING',
          'signal-everything': 'EVERYTHING',
        }[signal.name]
      : undefined;
  const name = wildcard ?? `${type}/${signal.name}`;
  return typeof signal.quality === 'string' ? `${name} [${signal.quality}]` : name;
}

function operand(
  source: Record<string, unknown>,
  signalKey: string,
  constantKey: string,
  networkKey: string,
): string | undefined {
  const signal = record(source[signalKey]);
  if (signal !== undefined && typeof signal.name === 'string') {
    return `${nativeSignalIdentity(signal)} [${networkMaskLabel(source[networkKey])}]`;
  }
  const constant = source[constantKey];
  return typeof constant === 'number' && Number.isFinite(constant) ? String(constant) : undefined;
}

function conditionLabel(value: unknown, index: number): string {
  const condition = record(value);
  if (condition === undefined) return `${index === 0 ? 'IF' : 'AND'} unknown condition`;
  const left = operand(condition, 'first_signal', 'first_constant', 'first_signal_networks');
  const right =
    Object.hasOwn(condition, 'second_signal') || Object.hasOwn(condition, 'constant')
      ? operand(condition, 'second_signal', 'constant', 'second_signal_networks')
      : '0';
  const comparator = !Object.hasOwn(condition, 'comparator')
    ? '<'
    : typeof condition.comparator === 'string'
      ? condition.comparator
      : '≟';
  const connector = index === 0 ? 'IF' : condition.compare_type === 'and' ? 'AND' : 'OR';
  return `${connector} ${left ?? 'unknown input'} ${comparator} ${right ?? 'unknown input'}`;
}

function outputLabel(value: unknown): string {
  const output = record(value);
  if (output === undefined) return 'unknown output';
  const signal = nativeSignalIdentity(output.signal);
  const mode = output.copy_count_from_input !== false;
  const network = networkMaskLabel(output.networks, mode);
  if (mode) return `${signal} ← input count (${network})`;
  const constant = typeof output.constant === 'number' ? output.constant : 1;
  return `${signal} = ${constant}${record(output.networks) === undefined ? '' : ` (${network})`}`;
}

function deciderDetails(value: unknown):
  | {
      readonly decider: Record<string, unknown>;
      readonly conditions: readonly unknown[];
      readonly outputs: readonly unknown[];
      readonly elseOutputs: readonly unknown[];
      readonly elsePresent: boolean;
    }
  | undefined {
  const behavior = record(value);
  const decider = record(behavior?.decider_conditions);
  if (decider === undefined) return undefined;
  return {
    decider,
    conditions: rows(decider.conditions),
    outputs: rows(decider.outputs),
    elseOutputs: rows(decider.else_outputs),
    elsePresent: Object.hasOwn(decider, 'else_outputs'),
  };
}

function deciderCountSummary(details: NonNullable<ReturnType<typeof deciderDetails>>): string {
  const summary = `${details.conditions.length} cond · ${details.outputs.length} IF`;
  return details.elsePresent ? `${summary} · ELSE ${details.elseOutputs.length}` : summary;
}

/**
 * Build a concise summary from native control behavior. `maxCharacters` is a
 * conservative body-fit budget; if the expression does not fit, structural
 * counts are used instead of clipping away signal identity or lane selection.
 */
export function physicalControlBehaviorSummary(
  entityName: string,
  value: unknown,
  maxCharacters = Number.POSITIVE_INFINITY,
): string | undefined {
  const behavior = record(value);
  if (behavior === undefined) return undefined;
  const arithmetic = record(behavior.arithmetic_conditions);
  if (arithmetic !== undefined) {
    const first = operand(arithmetic, 'first_signal', 'first_constant', 'first_signal_networks');
    const second = operand(
      arithmetic,
      'second_signal',
      'second_constant',
      'second_signal_networks',
    );
    const operation = typeof arithmetic.operation === 'string' ? arithmetic.operation : undefined;
    const output = record(arithmetic.output_signal);
    const expression =
      first === undefined || second === undefined || operation === undefined
        ? undefined
        : `${first} ${operation} ${second}${output === undefined ? '' : ` → ${nativeSignalIdentity(output)}`}`;
    if (expression !== undefined && expression.length <= maxCharacters) return expression;
    return 'Arithmetic'.length <= maxCharacters ? 'Arithmetic' : undefined;
  }
  const decider = deciderDetails(behavior);
  if (decider !== undefined) {
    const counts = deciderCountSummary(decider);
    if (
      decider.conditions.length !== 1 ||
      decider.outputs.length !== 1 ||
      decider.elseOutputs.length > 1
    )
      return counts.length <= maxCharacters ? counts : undefined;
    const condition = conditionLabel(decider.conditions[0], 0).slice(3);
    const output = outputLabel(decider.outputs[0]);
    let expression = `${condition} → ${output}`;
    if (decider.elsePresent)
      expression += ` · ELSE ${decider.elseOutputs.length === 1 ? outputLabel(decider.elseOutputs[0]) : decider.elseOutputs.length}`;
    if (expression.length <= maxCharacters) return expression;
    return counts.length <= maxCharacters ? counts : undefined;
  }
  const sections = record(behavior.sections);
  if (sections !== undefined) {
    const count = rows(sections.sections).reduce<number>((total, row) => {
      const section = record(row);
      return total + rows(section?.filters).length;
    }, 0);
    const summary = plural(count, 'signal');
    return summary.length <= maxCharacters ? summary : undefined;
  }
  const selector = record(behavior.selector_conditions);
  if (selector !== undefined || entityName === 'selector-combinator') {
    const summary =
      typeof selector?.operation === 'string' ? `Select ${selector.operation}` : 'Selector';
    return summary.length <= maxCharacters ? summary : undefined;
  }
  return Object.keys(behavior).length === 0 ? undefined : 'Configured';
}

/** Return only the requested page; array lengths remain O(1), and rows are never copied wholesale. */
export function nativeDeciderPage(
  value: unknown,
  section: NativeDeciderSection,
  requestedPage: number,
  pageSize = DEFAULT_DECIDER_PAGE_SIZE,
): NativeDeciderPage {
  const details = deciderDetails(value);
  const source =
    section === 'conditions'
      ? details?.conditions
      : section === 'outputs'
        ? details?.outputs
        : details?.elseOutputs;
  const allRows = source ?? [];
  const safeSize =
    Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : DEFAULT_DECIDER_PAGE_SIZE;
  const pageCount = Math.ceil(allRows.length / safeSize);
  const page = Math.min(
    Math.max(0, Number.isSafeInteger(requestedPage) ? requestedPage : 0),
    Math.max(0, pageCount - 1),
  );
  const start = page * safeSize;
  return {
    section,
    rows: allRows.slice(start, start + safeSize),
    total: allRows.length,
    page,
    pageCount,
    elsePresent: details?.elsePresent ?? false,
  };
}

function createText(tag: string, className: string, text: string): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** Render the selected Decider's bounded native rows inside the existing Properties list. */
export function renderNativeDeciderInspector(
  fields: HTMLElement,
  value: unknown,
  state: NativeDeciderInspectorState,
  onStateChange: (state: NativeDeciderInspectorState) => void,
): NativeDeciderInspectorState {
  const details = deciderDetails(value);
  if (details === undefined) return { section: 'conditions', page: 0 };
  const page = nativeDeciderPage(value, state.section, state.page);
  const normalized = { section: page.section, page: page.page };
  const term = document.createElement('dt');
  term.className = 'schematic-field-wide';
  term.textContent = 'Decider behavior';
  const description = document.createElement('dd');
  description.className = 'schematic-field-wide schematic-decider-inspector';
  const summary = createText(
    'p',
    'schematic-decider-summary',
    `${plural(details.conditions.length, 'condition')} · ${plural(details.outputs.length, 'IF output')} · ELSE ${details.elsePresent ? `present (${plural(details.elseOutputs.length, 'output')})` : 'absent'}`,
  );
  const sections = document.createElement('nav');
  sections.className = 'schematic-decider-sections';
  const sectionOptions: readonly [NativeDeciderSection, string, number, boolean][] = [
    ['conditions', 'Conditions', details.conditions.length, true],
    ['outputs', 'IF outputs', details.outputs.length, true],
    ['else_outputs', 'ELSE outputs', details.elseOutputs.length, details.elsePresent],
  ];
  for (const [section, label, count, enabled] of sectionOptions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${label} (${count})`;
    button.disabled = !enabled;
    button.setAttribute('aria-pressed', String(section === page.section));
    button.addEventListener('click', () => onStateChange({ section, page: 0 }));
    sections.append(button);
  }
  const paging = document.createElement('div');
  paging.className = 'schematic-decider-paging';
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.textContent = 'Previous';
  previous.disabled = page.page <= 0;
  previous.addEventListener('click', () =>
    onStateChange({ section: page.section, page: page.page - 1 }),
  );
  const pageStatus = createText(
    'output',
    'schematic-decider-page-status',
    page.pageCount === 0 ? '0 of 0' : `${page.page + 1} of ${page.pageCount}`,
  );
  const next = document.createElement('button');
  next.type = 'button';
  next.textContent = 'Next';
  next.disabled = page.page + 1 >= page.pageCount;
  next.addEventListener('click', () =>
    onStateChange({ section: page.section, page: page.page + 1 }),
  );
  paging.append(previous, pageStatus, next);
  const list = document.createElement('ol');
  list.className = 'schematic-decider-rows';
  const start = page.page * DEFAULT_DECIDER_PAGE_SIZE;
  page.rows.forEach((row, index) => {
    const line = document.createElement('li');
    line.textContent =
      page.section === 'conditions' ? conditionLabel(row, start + index) : outputLabel(row);
    list.append(line);
  });
  if (page.rows.length === 0) {
    const empty = document.createElement('li');
    empty.textContent =
      page.section === 'else_outputs' && !page.elsePresent
        ? 'No ELSE branch.'
        : page.section === 'else_outputs'
          ? 'ELSE branch is present with no outputs.'
          : 'No rows.';
    list.append(empty);
  }
  description.append(summary, sections, paging, list);
  fields.append(term, description);
  return normalized;
}
