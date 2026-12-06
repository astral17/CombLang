import ts from 'typescript';

import { parseFile } from '@comblang/language';
import { sourceFileId, type Diagnostic } from '@comblang/shared';

export interface EachConcreteCopyEdit {
  readonly diagnosticStart: number;
  readonly diagnosticEnd: number;
  readonly original: string;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface EachConcreteCopyActionState {
  readonly filePath: string;
  readonly sourceText: string;
  readonly sourceRevision: number;
  readonly sourceEditIdentity: number;
  readonly diagnosticIsCurrent: boolean;
  readonly editorIsCurrent: boolean;
}

export interface EachConcreteCopyCodeAction {
  readonly name: string;
  readonly apply: (from: number, to: number) => void;
}

export type EachConcreteCopyEditPlanner = (
  diagnostic: Diagnostic,
) => EachConcreteCopyEdit | undefined;

const nonConcreteTargets = new Set(['ALL', 'ANY', 'ANYTHING', 'EACH', 'EVERYTHING']);

interface BindingProofContext {
  readonly declarationsByName: ReadonlyMap<string, readonly ts.Node[]>;
  readonly topLevelConstByName: ReadonlyMap<string, readonly ts.VariableDeclaration[]>;
}

function identifiersInBindingName(name: ts.BindingName): readonly ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : identifiersInBindingName(element.name),
  );
}

function declarationIdentifiers(node: ts.Node): readonly ts.Identifier[] {
  if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
    return identifiersInBindingName(node.name);
  }
  if (ts.isImportClause(node)) return node.name === undefined ? [] : [node.name];
  if (
    ts.isImportSpecifier(node) ||
    ts.isNamespaceImport(node) ||
    ts.isImportEqualsDeclaration(node)
  ) {
    return [node.name];
  }
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isModuleDeclaration(node) ||
    ts.isTypeParameterDeclaration(node)
  ) {
    return node.name !== undefined && ts.isIdentifier(node.name) ? [node.name] : [];
  }
  return [];
}

function analyzeBindings(sourceFile: ts.SourceFile): BindingProofContext {
  const declarationsByName = new Map<string, ts.Node[]>();
  const topLevelConstByName = new Map<string, ts.VariableDeclaration[]>();
  const visit = (node: ts.Node): void => {
    for (const identifier of declarationIdentifiers(node)) {
      const declarations = declarationsByName.get(identifier.text) ?? [];
      declarations.push(node);
      declarationsByName.set(identifier.text, declarations);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);

  for (const statement of sourceFile.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const declarations = topLevelConstByName.get(declaration.name.text) ?? [];
      declarations.push(declaration);
      topLevelConstByName.set(declaration.name.text, declarations);
    }
  }

  return { declarationsByName, topLevelConstByName };
}

function uniqueTopLevelConst(
  name: string,
  context: BindingProofContext,
): ts.VariableDeclaration | undefined {
  const declarations = context.declarationsByName.get(name);
  const topLevel = context.topLevelConstByName.get(name);
  if (declarations?.length !== 1 || topLevel?.length !== 1 || declarations[0] !== topLevel[0]) {
    return undefined;
  }
  return topLevel[0];
}

function isUnshadowedBuiltin(name: string, context: BindingProofContext): boolean {
  return context.declarationsByName.get(name) === undefined;
}

function isConcreteSignalBinding(name: string, context: BindingProofContext): boolean {
  const declaration = uniqueTopLevelConst(name, context);
  const initializer = declaration?.initializer;
  return (
    initializer !== undefined &&
    ts.isCallExpression(initializer) &&
    initializer.questionDotToken === undefined &&
    initializer.typeArguments === undefined &&
    ts.isIdentifier(initializer.expression) &&
    initializer.expression.text === 'Signal' &&
    isUnshadowedBuiltin('Signal', context) &&
    initializer.arguments.length > 0 &&
    initializer.arguments.length <= 3 &&
    initializer.arguments.every((argument) => !ts.isSpreadElement(argument))
  );
}

function isConcreteNetworkExpression(
  expression: ts.Expression,
  context: BindingProofContext,
  visiting = new Set<string>(),
): boolean {
  if (ts.isNewExpression(expression)) {
    return (
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === 'Network' &&
      isUnshadowedBuiltin('Network', context)
    );
  }
  if (!ts.isCallExpression(expression) || expression.questionDotToken !== undefined) return false;
  if (!ts.isIdentifier(expression.expression)) return false;

  if (
    (expression.expression.text === 'CC' || expression.expression.text === 'IF') &&
    expression.typeArguments === undefined
  ) {
    return isUnshadowedBuiltin(expression.expression.text, context);
  }

  if (
    expression.expression.text !== 'pair' ||
    expression.typeArguments !== undefined ||
    expression.arguments.length !== 2 ||
    !isUnshadowedBuiltin('pair', context)
  ) {
    return false;
  }
  const [first, second] = expression.arguments;
  return (
    first !== undefined &&
    second !== undefined &&
    ts.isIdentifier(first) &&
    ts.isIdentifier(second) &&
    isConcreteNetworkBinding(first.text, context, visiting) &&
    isConcreteNetworkBinding(second.text, context, visiting)
  );
}

function isConcreteNetworkBinding(
  name: string,
  context: BindingProofContext,
  visiting = new Set<string>(),
): boolean {
  if (visiting.has(name)) return false;
  const declaration = uniqueTopLevelConst(name, context);
  if (declaration?.initializer === undefined) return false;
  const nextVisiting = new Set(visiting);
  nextVisiting.add(name);
  return isConcreteNetworkExpression(declaration.initializer, context, nextVisiting);
}

function isSupportedReceiver(node: ts.Expression, context: BindingProofContext): boolean {
  if (ts.isIdentifier(node)) return isConcreteNetworkBinding(node.text, context);
  return isConcreteNetworkExpression(node, context);
}

const directComparisonOperators = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
]);

function isDirectEachSelection(
  expression: ts.Expression,
  context: BindingProofContext,
): expression is ts.ElementAccessExpression {
  return (
    ts.isElementAccessExpression(expression) &&
    expression.questionDotToken === undefined &&
    expression.argumentExpression !== undefined &&
    ts.isIdentifier(expression.argumentExpression) &&
    expression.argumentExpression.text === 'EACH' &&
    isUnshadowedBuiltin('EACH', context) &&
    isSupportedReceiver(expression.expression, context)
  );
}

function hasDirectEachComparison(expression: ts.Expression, context: BindingProofContext): boolean {
  if (
    !ts.isBinaryExpression(expression) ||
    !directComparisonOperators.has(expression.operatorToken.kind)
  ) {
    return false;
  }
  return (
    isDirectEachSelection(expression.left, context) ||
    isDirectEachSelection(expression.right, context)
  );
}

function isDirectTopLevelOutputChain(
  thenCall: ts.CallExpression,
  sourceFile: ts.SourceFile,
): boolean {
  const parent = thenCall.parent;
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === thenCall &&
    ts.isVariableDeclarationList(parent.parent) &&
    ts.isVariableStatement(parent.parent.parent) &&
    parent.parent.parent.parent === sourceFile
  ) {
    return true;
  }
  if (ts.isExpressionStatement(parent) && parent.parent === sourceFile) return true;
  return (
    ts.isBinaryExpression(parent) &&
    parent.right === thenCall &&
    parent.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
    ts.isExpressionStatement(parent.parent) &&
    parent.parent.parent === sourceFile
  );
}

function isDirectEachOutput(
  access: ts.ElementAccessExpression,
  context: BindingProofContext,
  sourceFile: ts.SourceFile,
): boolean {
  const thenCall = access.parent;
  if (
    !ts.isCallExpression(thenCall) ||
    thenCall.questionDotToken !== undefined ||
    !thenCall.arguments.includes(access)
  ) {
    return false;
  }
  const thenAccess = thenCall.expression;
  if (
    !ts.isPropertyAccessExpression(thenAccess) ||
    thenAccess.name.text !== 'then' ||
    thenAccess.questionDotToken !== undefined ||
    !ts.isCallExpression(thenAccess.expression)
  ) {
    return false;
  }
  const whenCall = thenAccess.expression;
  return (
    whenCall.questionDotToken === undefined &&
    whenCall.typeArguments === undefined &&
    ts.isIdentifier(whenCall.expression) &&
    whenCall.expression.text === 'when' &&
    isUnshadowedBuiltin('when', context) &&
    whenCall.arguments.length === 1 &&
    hasDirectEachComparison(whenCall.arguments[0]!, context) &&
    isDirectTopLevelOutputChain(thenCall, sourceFile)
  );
}

function containsComment(text: string): boolean {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
    const token = scanner.getToken();
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      return true;
    }
  }
  return false;
}

function isSupportedHint(
  filePath: string,
  sourceText: string,
  diagnostic: Diagnostic,
): diagnostic is Diagnostic & { readonly span: NonNullable<Diagnostic['span']> } {
  const span = diagnostic.span;
  return !(
    diagnostic.code !== 'CL2003' ||
    diagnostic.ruleId !== 'decider.each-concrete-copy' ||
    diagnostic.severity !== 'hint' ||
    span === undefined ||
    span.fileId !== sourceFileId(filePath) ||
    !Number.isSafeInteger(span.start) ||
    !Number.isSafeInteger(span.end) ||
    span.start < 0 ||
    span.end <= span.start ||
    span.end > sourceText.length
  );
}

function planEachConcreteCopyEditInParsedFile(
  filePath: string,
  sourceText: string,
  diagnostic: Diagnostic & { readonly span: NonNullable<Diagnostic['span']> },
  parsed: ReturnType<typeof parseFile>,
  bindingContext: BindingProofContext,
): EachConcreteCopyEdit | undefined {
  const span = diagnostic.span;
  if (parsed.diagnostics.length > 0) return undefined;

  let access: ts.ElementAccessExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (
      ts.isElementAccessExpression(node) &&
      node.getStart(parsed.ast) === span.start &&
      node.getEnd() === span.end
    ) {
      access = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed.ast);

  const target = access?.argumentExpression;
  if (
    access === undefined ||
    access.questionDotToken !== undefined ||
    target === undefined ||
    !ts.isIdentifier(target) ||
    nonConcreteTargets.has(target.text) ||
    !isConcreteSignalBinding(target.text, bindingContext) ||
    !isSupportedReceiver(access.expression, bindingContext) ||
    !isDirectEachOutput(access, bindingContext, parsed.ast)
  ) {
    return undefined;
  }

  const receiverEnd = access.expression.getEnd();
  if (containsComment(sourceText.slice(receiverEnd, access.getEnd()))) return undefined;

  return {
    diagnosticStart: span.start,
    diagnosticEnd: span.end,
    original: sourceText.slice(span.start, span.end),
    from: receiverEnd,
    to: access.getEnd(),
    insert: `.into(${sourceText.slice(target.getStart(parsed.ast), target.getEnd())})`,
  };
}

/** Prepare one syntax tree for all exact hint spans in the same editor document. */
export function createEachConcreteCopyEditPlanner(
  filePath: string,
  sourceText: string,
): EachConcreteCopyEditPlanner {
  let parsed: ReturnType<typeof parseFile> | undefined;
  let bindingContext: BindingProofContext | undefined;
  return (diagnostic) => {
    if (!isSupportedHint(filePath, sourceText, diagnostic)) return undefined;
    parsed ??= parseFile({ path: filePath, text: sourceText });
    if (parsed.diagnostics.length > 0) return undefined;
    bindingContext ??= analyzeBindings(parsed.ast);
    return planEachConcreteCopyEditInParsedFile(
      filePath,
      sourceText,
      diagnostic,
      parsed,
      bindingContext,
    );
  };
}

/** Plan the narrowly supported `network[Signal]` to `network.into(Signal)` rewrite. */
export function planEachConcreteCopyEdit(
  filePath: string,
  sourceText: string,
  diagnostic: Diagnostic,
): EachConcreteCopyEdit | undefined {
  return createEachConcreteCopyEditPlanner(filePath, sourceText)(diagnostic);
}

/** Bind a planned edit to its exact workbench revision and current editor owner. */
export function createEachConcreteCopyCodeAction(
  filePath: string,
  sourceText: string,
  diagnostic: Diagnostic,
  sourceRevision: number,
  sourceEditIdentity: number,
  currentState: () => EachConcreteCopyActionState,
  applyEdit: (edit: EachConcreteCopyEdit) => void,
  planEdit: EachConcreteCopyEditPlanner = (currentDiagnostic) =>
    planEachConcreteCopyEdit(filePath, sourceText, currentDiagnostic),
): EachConcreteCopyCodeAction | undefined {
  const plan = planEdit(diagnostic);
  if (plan === undefined) return undefined;

  return {
    name: 'Use .into(…)',
    apply: (from, to) => {
      const current = currentState();
      if (
        from !== plan.diagnosticStart ||
        to !== plan.diagnosticEnd ||
        current.filePath !== filePath ||
        current.sourceText !== sourceText ||
        current.sourceRevision !== sourceRevision ||
        current.sourceEditIdentity !== sourceEditIdentity ||
        !current.diagnosticIsCurrent ||
        !current.editorIsCurrent ||
        current.sourceText.slice(plan.diagnosticStart, plan.diagnosticEnd) !== plan.original
      ) {
        return;
      }
      applyEdit(plan);
    },
  };
}
