import {
  insertCompletionText,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { completionPath, localCompletionSource } from '@codemirror/lang-javascript';
import { syntaxTree } from '@codemirror/language';
import type { SourceProjectCompletionRole, SourceProjectSnapshot } from '@comblang/language';
import {
  entityFamilyDslNames,
  freeDslFunctionNames,
  SourceProjectCompletionIndex,
  wildcardDslNames,
} from '@comblang/language';

export interface ActiveSourceCompletionContext {
  readonly snapshot: SourceProjectSnapshot;
  readonly filePath: string;
  readonly role: SourceProjectCompletionRole;
  /** Rechecked at query reuse and immediately before applying an item. */
  readonly isCurrent: () => boolean;
}

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

interface ImportSite {
  readonly declaration: SyntaxNode;
  readonly group: SyntaxNode;
  readonly specifier: SyntaxNode;
}

interface CompletionRange {
  readonly from: number;
  readonly to: number;
  readonly validFor: RegExp;
  readonly prefix: string;
  readonly quote?: string;
}

const completionSections = {
  local: { name: 'Project', rank: 0 },
  dsl: { name: 'CombLang', rank: 1 },
  modules: { name: 'Modules', rank: 2 },
  exports: { name: 'Exports', rank: 2 },
} as const;

const identifierPrefix = /^[$\p{ID_Continue}]*$/u;
const modulePathPrefix = /^(?:\.\/|\.\.\/)[^\\?#]*$/u;

function dslCompletionItems(): readonly Completion[] {
  const values = new Map<string, Completion>();
  for (const name of freeDslFunctionNames) {
    values.set(name, {
      label: name,
      type: name === 'Network' ? 'class' : 'function',
      detail: 'CombLang DSL',
      section: completionSections.dsl,
    });
  }
  for (const name of Object.keys(entityFamilyDslNames)) {
    values.set(name, {
      label: name,
      type: 'function',
      detail: 'CombLang entity constructor',
      section: completionSections.dsl,
    });
  }
  for (const [name, meaning] of Object.entries(wildcardDslNames)) {
    values.set(name, {
      label: name,
      type: 'constant',
      detail: `${meaning} wildcard`,
      section: completionSections.dsl,
    });
  }
  for (const [label, detail] of [
    ['Combinator', 'physical combinator handle'],
    ['Producer', 'deprecated Combinator alias'],
    ['DeciderCombinator', 'stored decider producer'],
    ['ArithmeticCombinator', 'stored arithmetic producer'],
    ['ConstantCombinator', 'stored constant producer'],
  ] as const) {
    values.set(label, {
      label,
      type: 'type',
      detail,
      section: completionSections.dsl,
    });
  }
  return [...values.values()];
}

const dslItems = dslCompletionItems();

function children(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) result.push(child);
  return result;
}

function descendants(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  const visit = (current: SyntaxNode): void => {
    result.push(current);
    for (let child = current.firstChild; child !== null; child = child.nextSibling) visit(child);
  };
  visit(node);
  return result;
}

function ancestor(node: SyntaxNode, name: string): SyntaxNode | undefined {
  for (let current: SyntaxNode | null = node; current !== null; current = current.parent) {
    if (current.name === name) return current;
  }
  return undefined;
}

function stringLiteralContent(
  context: CompletionContext,
  node: SyntaxNode,
):
  | { readonly from: number; readonly to: number; readonly text: string; readonly quote: string }
  | undefined {
  const doc = context.state.doc;
  const quote = doc.sliceString(node.from, node.from + 1);
  if (quote !== "'" && quote !== '"') return undefined;
  const last = doc.sliceString(node.to - 1, node.to);
  const to = last === quote ? node.to - 1 : node.to;
  const from = node.from + 1;
  return { from, to, text: doc.sliceString(from, to), quote };
}

function importSite(node: SyntaxNode): ImportSite | undefined {
  const declaration = ancestor(node, 'ImportDeclaration');
  if (declaration === undefined) return undefined;
  const direct = children(declaration);
  const group = direct.find((child) => child.name === 'ImportGroup');
  const specifier = direct.find((child) => child.name === 'String');
  if (group === undefined || specifier === undefined) return undefined;
  const groupIndex = direct.indexOf(group);
  if (
    direct.slice(0, groupIndex).some((child) => ['VariableDefinition', 'type'].includes(child.name))
  ) {
    return undefined;
  }
  return { declaration, group, specifier };
}

function isSupportedNamedImport(site: ImportSite, context: CompletionContext): boolean {
  const afterSpecifier = context.state.doc.sliceString(
    site.specifier.to,
    context.state.doc.lineAt(site.specifier.to).to,
  );
  return (
    !descendants(site.declaration).some((child) => child.name === 'type') &&
    !/^\s*(?:with|assert)\b/u.test(afterSpecifier)
  );
}

function importPathRange(
  context: CompletionContext,
): { readonly site: ImportSite; readonly range: CompletionRange } | undefined {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
  const stringNode = ancestor(inner, 'String');
  if (stringNode === undefined || stringNode.parent?.name !== 'ImportDeclaration') return undefined;
  const site = importSite(stringNode);
  if (site === undefined || !isSupportedNamedImport(site, context)) return undefined;
  const content = stringLiteralContent(context, stringNode);
  if (content === undefined || context.pos !== content.to) return undefined;
  const prefix = content.text;
  if (!modulePathPrefix.test(prefix)) return undefined;
  return {
    site,
    range: {
      from: content.from,
      to: content.to,
      validFor: modulePathPrefix,
      prefix,
      quote: content.quote,
    },
  };
}

function importNameRange(context: CompletionContext):
  | {
      readonly site: ImportSite;
      readonly range: CompletionRange;
      readonly usedNames: ReadonlySet<string>;
    }
  | undefined {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
  const group = ancestor(inner, 'ImportGroup');
  if (group === undefined) return undefined;
  const site = importSite(group);
  if (site === undefined || !isSupportedNamedImport(site, context)) return undefined;

  const doc = context.state.doc;
  const beforeCaret = doc.sliceString(group.from + 1, context.pos);
  const currentSpecifierStart = Math.max(
    group.from + 1,
    beforeCaret.lastIndexOf(',') + group.from + 2,
  );
  const currentSpecifierPrefix = doc.sliceString(currentSpecifierStart, context.pos);
  if (
    /^\s*type\b/u.test(currentSpecifierPrefix) ||
    /\bas\s*[$\p{ID_Continue}]*$/u.test(currentSpecifierPrefix)
  )
    return undefined;

  if (
    inner.name !== 'ImportGroup' &&
    !['VariableDefinition', 'VariableName', ',', '{'].includes(inner.name)
  ) {
    return undefined;
  }
  if (context.pos < group.from || context.pos > group.to) return undefined;
  if (inner.name !== 'ImportGroup' && context.pos !== inner.to && inner.name !== ',')
    return undefined;

  const tokenNode = ['VariableDefinition', 'VariableName'].includes(inner.name) ? inner : undefined;
  const from = tokenNode?.from ?? context.pos;
  const to = tokenNode?.to ?? context.pos;
  const prefix = doc.sliceString(from, context.pos);
  if (!identifierPrefix.test(prefix)) return undefined;

  const usedNames = new Set<string>();
  let aliasPending = false;
  for (const child of children(group)) {
    if (child.name === 'VariableName') {
      usedNames.add(doc.sliceString(child.from, child.to));
      aliasPending = true;
    } else if (child.name === 'as') {
      aliasPending = true;
    } else if (child.name === 'VariableDefinition') {
      if (!aliasPending) usedNames.add(doc.sliceString(child.from, child.to));
      aliasPending = false;
    } else if (child.name === ',') {
      aliasPending = false;
    }
  }

  if (tokenNode !== undefined) {
    usedNames.delete(doc.sliceString(tokenNode.from, tokenNode.to));
  }
  return {
    site,
    range: { from, to, validFor: identifierPrefix, prefix },
    usedNames,
  };
}

function activeContextFreshness(
  index: SourceProjectCompletionIndex,
  getCurrent: () => ActiveSourceCompletionContext | undefined,
  active: ActiveSourceCompletionContext,
): (() => boolean) | undefined {
  if (!active.isCurrent()) return undefined;
  index.update(active.snapshot, active.filePath);
  const generation = index.generation;
  return () => {
    const current = getCurrent();
    if (
      current === undefined ||
      current.filePath !== active.filePath ||
      current.role !== active.role
    )
      return false;
    index.update(current.snapshot, current.filePath);
    return index.generation === generation && current.isCurrent();
  };
}

function contextGuard(
  context: CompletionContext,
  range: CompletionRange,
  canApply: () => boolean,
): (state: CompletionContext['state'], from: number, to: number) => boolean {
  const before = context.state.doc.sliceString(0, range.from);
  const after = context.state.doc.sliceString(range.to);
  return (state, from, to) =>
    canApply() &&
    from >= 0 &&
    to >= from &&
    to <= state.doc.length &&
    state.selection.main.empty &&
    state.selection.main.head === to &&
    state.doc.sliceString(0, from) === before &&
    state.doc.sliceString(to) === after;
}

function guardedCompletion(
  item: Completion,
  insertText: string,
  isFresh: (state: CompletionContext['state'], from: number, to: number) => boolean,
): Completion {
  return {
    ...item,
    apply: (view, _completion, from, to) => {
      if (!isFresh(view.state, from, to)) return;
      view.dispatch(view.state.update(insertCompletionText(view.state, insertText, from, to)));
    },
  };
}

function completionResult(
  context: CompletionContext,
  range: CompletionRange,
  options: readonly Completion[],
  canApply: () => boolean,
): CompletionResult | null {
  if (options.length === 0) return null;
  const isFresh = contextGuard(context, range, canApply);
  return {
    from: range.from,
    to: range.to,
    options: options.map((option) =>
      guardedCompletion(
        option,
        range.quote === undefined
          ? option.label
          : option.label.replaceAll(range.quote, `\\${range.quote}`),
        isFresh,
      ),
    ),
    validFor: (text, from, to, state) => range.validFor.test(text) && isFresh(state, from, to),
  };
}

function modulePathOptions(
  index: SourceProjectCompletionIndex,
  filePath: string,
  role: SourceProjectCompletionRole,
  prefix: string,
): Completion[] {
  return index.modulePaths(filePath, prefix, role).map(({ label, detail }) => ({
    label,
    type: 'module',
    detail,
    section: completionSections.modules,
  }));
}

function namedExportOptions(
  index: SourceProjectCompletionIndex,
  filePath: string,
  role: SourceProjectCompletionRole,
  specifier: string,
  prefix: string,
  usedNames: ReadonlySet<string>,
): Completion[] {
  return index
    .namedExports(filePath, specifier, role)
    .filter(({ label }) => label.startsWith(prefix) && !usedNames.has(label))
    .slice(0, 24)
    .map(({ label, declarationKind }) => ({
      label,
      type: declarationKind === 'function' ? 'function' : 'constant',
      detail: `Named export from ${specifier}`,
      section: completionSections.exports,
    }));
}

function normalOptions(
  context: CompletionContext,
  prefix: string,
  role?: SourceProjectCompletionRole,
): Completion[] {
  const result: Completion[] = [];
  const seen = new Set<string>();
  const add = (items: readonly Completion[], limit: number): void => {
    for (const item of items) {
      if (!item.label.startsWith(prefix) || seen.has(item.label)) continue;
      seen.add(item.label);
      result.push({ ...item, section: item.section ?? completionSections.local });
      if (result.length >= limit) return;
    }
  };
  add(localCompletionSource(context)?.options ?? [], 24);
  if (result.length < 24) {
    add(
      role === 'test'
        ? [
            { label: 'test', type: 'function' },
            { label: 'Signal', type: 'function' },
          ]
        : dslItems,
      24,
    );
  }
  return result;
}

/** Local, role-aware completion source. It never sends a project snapshot to a Worker. */
export function createSourceProjectCompletionSource(
  index: SourceProjectCompletionIndex,
  getCurrent: () => ActiveSourceCompletionContext | undefined,
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    if (!context.state.selection.main.empty || context.state.selection.main.head !== context.pos)
      return null;
    const active = getCurrent();

    const path = importPathRange(context);
    if (path !== undefined) {
      if (active === undefined) return null;
      const canApply = activeContextFreshness(index, getCurrent, active);
      if (canApply === undefined) return null;
      return completionResult(
        context,
        path.range,
        modulePathOptions(index, active.filePath, active.role, path.range.prefix),
        canApply,
      );
    }

    const imports = importNameRange(context);
    if (imports !== undefined) {
      if (active === undefined) return null;
      const canApply = activeContextFreshness(index, getCurrent, active);
      if (canApply === undefined) return null;
      const specifier = stringLiteralContent(context, imports.site.specifier);
      if (specifier === undefined) return null;
      const options = namedExportOptions(
        index,
        active.filePath,
        active.role,
        specifier.text.replaceAll(`\\${specifier.quote}`, specifier.quote),
        imports.range.prefix,
        imports.usedNames,
      );
      return completionResult(context, imports.range, options, canApply);
    }

    const importContext = ancestor(
      syntaxTree(context.state).resolveInner(context.pos, -1),
      'ImportDeclaration',
    );
    if (importContext !== undefined) return null;

    const pathContext = completionPath(context);
    if (pathContext === null || pathContext.path.length > 0) return null;
    if (pathContext.name.length === 0) return null;
    const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
    if (pathContext.name.length > 0 && context.pos !== inner.to) return null;
    const from = context.pos - pathContext.name.length;
    const range: CompletionRange = {
      from,
      to: context.pos,
      validFor: identifierPrefix,
      prefix: pathContext.name,
    };
    if (active === undefined) {
      return completionResult(context, range, normalOptions(context, pathContext.name), () => true);
    }
    const canApply = activeContextFreshness(index, getCurrent, active);
    if (canApply === undefined) return null;
    return completionResult(
      context,
      range,
      normalOptions(context, pathContext.name, active.role),
      canApply,
    );
  };
}

/** Standalone source used by editor adapters that do not have a project context. */
export const dslCompletionSource = createSourceProjectCompletionSource(
  new SourceProjectCompletionIndex(),
  () => undefined,
);
