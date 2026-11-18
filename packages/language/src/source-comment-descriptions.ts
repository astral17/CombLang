import ts from 'typescript';

import type { SourceSpan } from '@comblang/shared';

import { parseFile, type SourceFileSnapshot } from './parser.js';

export interface SourceCommentSite {
  readonly ownerId: string;
  readonly source: SourceSpan;
  readonly allowDeciderThenChain?: boolean;
}

interface CommentToken {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly text: string;
}

interface ParsedCommentSite {
  readonly source: SourceSpan;
  readonly statement: ts.Statement;
  readonly line: number;
  readonly owners: ReadonlySet<string>;
  readonly onFunctionHeaderLine: boolean;
  readonly trailingBoundary: number;
}

function spanKey(source: SourceSpan): string {
  return `${source.start}:${source.end}`;
}

function containingStatement(node: ts.Node): ts.Statement | undefined {
  let parent = node.parent;
  while (parent !== undefined && !ts.isStatement(parent)) parent = parent.parent;
  return parent;
}

function isFunctionHeaderLine(node: ts.Node, source: ts.SourceFile, line: number): boolean {
  let parent = node.parent;
  while (parent !== undefined) {
    const isFunction =
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isArrowFunction(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isConstructorDeclaration(parent);
    if (isFunction && source.getLineAndCharacterOfPosition(parent.getStart(source)).line === line)
      return true;
    parent = parent.parent;
  }
  return false;
}

function trailingBoundary(
  node: ts.Node,
  sourceEnd: number,
  allowDeciderThenChain: boolean,
): number {
  if (!allowDeciderThenChain || !ts.isCallExpression(node)) return sourceEnd;
  const access = node.parent;
  if (
    !ts.isPropertyAccessExpression(access) ||
    access.expression !== node ||
    access.name.text !== 'then'
  ) {
    return sourceEnd;
  }
  const call = access.parent;
  if (!ts.isCallExpression(call) || call.expression !== access) return sourceEnd;
  if (ts.isPropertyAccessExpression(call.parent) && call.parent.expression === call)
    return sourceEnd;
  return call.end;
}

function lineEnd(source: string, lineStart: number, nextLineStart: number | undefined): number {
  let end = nextLineStart === undefined ? source.length : nextLineStart;
  if (end > lineStart && source.charCodeAt(end - 1) === 10) end -= 1;
  if (end > lineStart && source.charCodeAt(end - 1) === 13) end -= 1;
  return end;
}

function commentTokens(file: ReturnType<typeof parseFile>): {
  readonly lines: ReadonlyMap<number, readonly CommentToken[]>;
  readonly blocks: readonly { readonly start: number; readonly end: number }[];
} {
  const lines = new Map<number, CommentToken[]>();
  const blocks: { start: number; end: number }[] = [];
  const ranges = new Map<string, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(file.text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(file.text, node.end) ?? []),
    ]) {
      ranges.set(`${range.pos}:${range.end}`, range);
    }

    // Child tokens retain the parser's lexical context for comments next to punctuation,
    // regex literals, and template substitutions.
    for (const child of node.getChildren(file.ast)) visit(child);
  };
  visit(file.ast);

  for (const range of ranges.values()) {
    if (range.kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      blocks.push({ start: range.pos, end: range.end });
      continue;
    }
    if (range.kind !== ts.SyntaxKind.SingleLineCommentTrivia) continue;

    const line = file.ast.getLineAndCharacterOfPosition(range.pos).line;
    const comments = lines.get(line) ?? [];
    comments.push({
      start: range.pos,
      end: range.end,
      line,
      text: file.text.slice(range.pos + 2, range.end).trim(),
    });
    lines.set(line, comments);
  }

  for (const comments of lines.values()) comments.sort((left, right) => left.start - right.start);
  blocks.sort((left, right) => left.start - right.start);

  return { lines, blocks };
}

/** Associates only the two documented line-comment positions with unique source sites. */
export function sourceCommentDescriptions(
  file: SourceFileSnapshot,
  sourceFileId: SourceSpan['fileId'],
  sites: readonly SourceCommentSite[],
): ReadonlyMap<string, string> {
  const parsed = parseFile(file);
  if (parsed.diagnostics.length > 0 || parsed.id !== sourceFileId) return new Map();

  const sourcesByKey = new Map<string, SourceSpan>();
  const keysByLine = new Map<number, Set<string>>();
  const ownersByKey = new Map<string, Set<string>>();
  const keysByOwner = new Map<string, Set<string>>();
  const deciderThenAllowedByKey = new Map<string, boolean>();
  const lineStarts = parsed.ast.getLineStarts();

  for (const site of sites) {
    if (
      site.ownerId.length === 0 ||
      site.source.fileId !== sourceFileId ||
      site.source.start < 0 ||
      site.source.end <= site.source.start ||
      site.source.end > file.text.length
    ) {
      continue;
    }
    const key = spanKey(site.source);
    sourcesByKey.set(key, site.source);
    const owners = ownersByKey.get(key) ?? new Set<string>();
    owners.add(site.ownerId);
    ownersByKey.set(key, owners);
    deciderThenAllowedByKey.set(
      key,
      (deciderThenAllowedByKey.get(key) ?? true) && site.allowDeciderThenChain === true,
    );
    const ownerKeys = keysByOwner.get(site.ownerId) ?? new Set<string>();
    ownerKeys.add(key);
    keysByOwner.set(site.ownerId, ownerKeys);
    const line = parsed.ast.getLineAndCharacterOfPosition(site.source.start).line;
    const lineKeys = keysByLine.get(line) ?? new Set<string>();
    lineKeys.add(key);
    keysByLine.set(line, lineKeys);
  }

  const expressions = new Map<
    string,
    (ts.CallExpression | ts.NewExpression | ts.BinaryExpression)[]
  >();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isBinaryExpression(node)) {
      const key = `${node.getStart(parsed.ast)}:${node.getEnd()}`;
      const matches = expressions.get(key) ?? [];
      matches.push(node);
      expressions.set(key, matches);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed.ast);

  const keysByStatement = new Map<ts.Statement, Set<string>>();
  const sitesByKey = new Map<string, ParsedCommentSite>();
  for (const [key, source] of sourcesByKey) {
    const matches = expressions.get(key);
    if (matches?.length !== 1) continue;
    const expression = matches[0]!;
    const statement = containingStatement(expression);
    if (statement === undefined) continue;
    const line = parsed.ast.getLineAndCharacterOfPosition(source.start).line;
    const statementKeys = keysByStatement.get(statement) ?? new Set<string>();
    statementKeys.add(key);
    keysByStatement.set(statement, statementKeys);
    sitesByKey.set(key, {
      source,
      statement,
      line,
      owners: ownersByKey.get(key) ?? new Set(),
      onFunctionHeaderLine: isFunctionHeaderLine(expression, parsed.ast, line),
      trailingBoundary: trailingBoundary(
        expression,
        source.end,
        deciderThenAllowedByKey.get(key) === true,
      ),
    });
  }

  const { lines, blocks } = commentTokens(parsed);
  const descriptions = new Map<string, string>();
  for (const site of sitesByKey.values()) {
    if (
      site.onFunctionHeaderLine ||
      keysByLine.get(site.line)?.size !== 1 ||
      keysByStatement.get(site.statement)?.size !== 1 ||
      [...site.owners].some((owner) => keysByOwner.get(owner)?.size !== 1)
    ) {
      continue;
    }

    const previousLine = site.line - 1;
    const previousLineStart = lineStarts[previousLine];
    const previousLineEnd =
      previousLineStart === undefined
        ? undefined
        : lineEnd(file.text, previousLineStart, lineStarts[previousLine + 1]);
    const previousComment =
      previousLineStart === undefined || previousLineEnd === undefined
        ? undefined
        : lines
            .get(previousLine)
            ?.find(
              (comment) =>
                file.text.slice(previousLineStart, comment.start).trim().length === 0 &&
                comment.end <= previousLineEnd,
            );
    const canUsePrevious =
      previousComment !== undefined &&
      !blocks.some((block) => block.start >= previousComment.end && block.end <= site.source.start);

    const trailingComment = lines
      .get(site.line)
      ?.find((comment) => comment.start > site.source.start);
    const codeAfterSite =
      trailingComment !== undefined && trailingComment.start >= site.trailingBoundary
        ? file.text.slice(site.trailingBoundary, trailingComment.start)
        : '';
    const canUseTrailing =
      trailingComment !== undefined &&
      (trailingComment.start < site.trailingBoundary || /^[\s;]*$/.test(codeAfterSite)) &&
      !blocks.some(
        (block) => block.start >= site.source.start && block.end <= trailingComment.start,
      );

    const parts = [
      ...(canUsePrevious && previousComment.text.length > 0 ? [previousComment.text] : []),
      ...(canUseTrailing && trailingComment.text.length > 0 ? [trailingComment.text] : []),
    ];
    if (parts.length === 0) continue;
    const description = parts.join('\n');
    for (const owner of site.owners) descriptions.set(owner, description);
  }

  return descriptions;
}
