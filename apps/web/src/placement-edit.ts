import ts from 'typescript';

import type { EntityPlacement, PlacementOrigin } from '@comblang/compiler/ir';
import {
  sourceFileId as sourceFileIdFromPath,
  type SourceFileId,
  type SourceSpan,
} from '@comblang/shared';
import type { SourceProjectSnapshot } from '@comblang/language';

import {
  isCircuitSchematicCurrent,
  type CircuitSchematicIdentity,
} from './circuit-schematic-freshness.js';
import type { SourceEditorRangeEdit } from './code-editor.js';
import { sourceNavigationRange } from './source-navigation.js';
import type { PlacementCandidate } from './placement-candidate.js';

export type PlacementEditOrigin = PlacementOrigin;

export interface PlacementEditContext {
  readonly workspace: boolean;
  readonly sourceFileId: SourceFileId;
  readonly currentIdentity: CircuitSchematicIdentity;
  readonly artifactIdentity?: CircuitSchematicIdentity;
  readonly sourceEditIdentity: number;
  /** Immutable linked project captured with the accepted physical artifact. */
  readonly projectSnapshot?: SourceProjectSnapshot;
  readonly selectedNodeId?: string;
  readonly placement?: EntityPlacement;
  readonly placementOrigin?: PlacementEditOrigin;
  readonly instanceCount?: number;
  /** Producer/entity provenance used to insert `.at` when placement is automatic. */
  readonly sourceOrigin?: SourceSpan;
  readonly sourceInstancePath?: readonly string[];
  readonly sourceInstanceCount?: number;
}

export interface PlacementEditRange extends SourceEditorRangeEdit {
  readonly expected: string;
}

export interface PlacementEditProposal {
  readonly context: PlacementEditContext;
  readonly operation: 'replace-literals' | 'insert-at';
  readonly callRange: { readonly start: number; readonly end: number };
  readonly values: {
    readonly current: { readonly x: number; readonly y: number };
    readonly requested: { readonly x: number; readonly y: number };
  };
  readonly edits: readonly PlacementEditRange[];
  readonly before: string;
  readonly after: string;
  readonly resultText: string;
}

export type PlacementEditProposalResult =
  | { readonly kind: 'ready'; readonly proposal: PlacementEditProposal }
  | { readonly kind: 'no-op'; readonly reason: string }
  | { readonly kind: 'blocked'; readonly reason: string };

export type PlacementEditCapability =
  | { readonly kind: 'replace-literals' | 'insert-at'; readonly reason: string }
  | { readonly kind: 'blocked'; readonly reason: string };

export interface PlacementEditControllerState {
  readonly status: string;
  readonly proposal?: PlacementEditProposal;
  readonly candidate?: PlacementCandidate;
  readonly compilingCandidate: boolean;
  readonly warningAccepted: boolean;
  readonly undoAvailable: boolean;
}

export interface PlacementEditEditor {
  getValue(): string;
  replaceRanges(ranges: readonly SourceEditorRangeEdit[]): void;
}

export interface PlacementEditController {
  state(): PlacementEditControllerState;
  preview(x: number, y: number): void;
  cancel(): void;
  apply(): void;
  undo(): void;
  acceptWarnings(accepted: boolean): void;
  sourceChanged(): void;
  invalidateProposal(reason?: string): void;
  refresh(): void;
}

export interface PlacementEditInputControl {
  value: string;
  addEventListener(type: string, listener: () => void): void;
}

export interface PlacementEditButtonControl {
  addEventListener(type: string, listener: () => void): void;
}

export interface PlacementEditControls {
  readonly x: PlacementEditInputControl;
  readonly y: PlacementEditInputControl;
  readonly preview: PlacementEditButtonControl;
  readonly cancel: PlacementEditButtonControl;
  readonly apply: PlacementEditButtonControl;
  readonly undo: PlacementEditButtonControl;
}

function blocked(reason: string): PlacementEditProposalResult {
  return { kind: 'blocked', reason };
}

function sameIdentity(
  left: CircuitSchematicIdentity | undefined,
  right: CircuitSchematicIdentity | undefined,
): boolean {
  return left === undefined
    ? right === undefined
    : right !== undefined &&
        left.sourceRevision === right.sourceRevision &&
        left.sourceText === right.sourceText &&
        left.profileSelectionRevision === right.profileSelectionRevision &&
        left.buildIdentity === right.buildIdentity;
}

function sameSpan(left: SourceSpan | undefined, right: SourceSpan | undefined): boolean {
  return left === undefined
    ? right === undefined
    : right !== undefined &&
        left.fileId === right.fileId &&
        left.start === right.start &&
        left.end === right.end;
}

function sameOrigin(
  left: PlacementEditOrigin | undefined,
  right: PlacementEditOrigin | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.kind === right.kind &&
    left.reason === right.reason &&
    sameSpan(left.source, right.source) &&
    sameSpan(left.receiver, right.receiver) &&
    left.instancePath.length === right.instancePath.length &&
    left.instancePath.every((part, index) => part === right.instancePath[index]) &&
    (left.arguments?.length ?? -1) === (right.arguments?.length ?? -1) &&
    (left.arguments ?? []).every((argument, index) => sameSpan(argument, right.arguments?.[index]))
  );
}

function samePlacement(
  left: EntityPlacement | undefined,
  right: EntityPlacement | undefined,
): boolean {
  return left === undefined
    ? right === undefined
    : right !== undefined &&
        Object.is(left.x, right.x) &&
        Object.is(left.y, right.y) &&
        Object.is(left.direction, right.direction);
}

function snapshotContext(context: PlacementEditContext): PlacementEditContext {
  const origin = context.placementOrigin;
  const projectSnapshot = context.projectSnapshot;
  return {
    workspace: context.workspace,
    sourceFileId: context.sourceFileId,
    currentIdentity: { ...context.currentIdentity },
    ...(context.artifactIdentity === undefined
      ? {}
      : { artifactIdentity: { ...context.artifactIdentity } }),
    sourceEditIdentity: context.sourceEditIdentity,
    ...(projectSnapshot === undefined
      ? {}
      : {
          projectSnapshot: {
            circuitEntry: projectSnapshot.circuitEntry,
            ...(projectSnapshot.testEntry === undefined
              ? {}
              : { testEntry: projectSnapshot.testEntry }),
            files: projectSnapshot.files.map((file) => ({ ...file })),
          },
        }),
    ...(context.selectedNodeId === undefined ? {} : { selectedNodeId: context.selectedNodeId }),
    ...(context.placement === undefined ? {} : { placement: { ...context.placement } }),
    ...(origin === undefined
      ? {}
      : {
          placementOrigin: {
            ...origin,
            ...(origin.source === undefined ? {} : { source: { ...origin.source } }),
            ...(origin.receiver === undefined ? {} : { receiver: { ...origin.receiver } }),
            ...(origin.arguments === undefined
              ? {}
              : { arguments: origin.arguments.map((argument) => ({ ...argument })) }),
            instancePath: [...origin.instancePath],
          },
        }),
    ...(context.instanceCount === undefined ? {} : { instanceCount: context.instanceCount }),
    ...(context.sourceOrigin === undefined ? {} : { sourceOrigin: { ...context.sourceOrigin } }),
    ...(context.sourceInstancePath === undefined
      ? {}
      : { sourceInstancePath: [...context.sourceInstancePath] }),
    ...(context.sourceInstanceCount === undefined
      ? {}
      : { sourceInstanceCount: context.sourceInstanceCount }),
  };
}

function placementSourceFile(
  context: PlacementEditContext,
): SourceProjectSnapshot['files'][number] | undefined {
  if (context.projectSnapshot === undefined)
    return { path: 'main.factorio.ts', text: context.currentIdentity.sourceText };
  return context.projectSnapshot.files.find(
    ({ path }) => sourceFileIdFromPath(path) === context.sourceFileId,
  );
}

function sameProjectSnapshot(
  left: SourceProjectSnapshot | undefined,
  right: SourceProjectSnapshot | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.circuitEntry === right.circuitEntry &&
    left.testEntry === right.testEntry &&
    left.files.length === right.files.length &&
    left.files.every(
      (file, index) =>
        file.path === right.files[index]?.path && file.text === right.files[index]?.text,
    )
  );
}

/** Makes a candidate snapshot with the placement patch applied to exactly its owning file. */
export function placementCandidateProjectSnapshot(
  proposal: PlacementEditProposal,
): SourceProjectSnapshot | undefined {
  const project = proposal.context.projectSnapshot;
  const owner = placementSourceFile(proposal.context);
  if (project === undefined || owner === undefined) return undefined;
  let matches = 0;
  let validOwner = true;
  const files = project.files.map((file) => {
    if (sourceFileIdFromPath(file.path) !== proposal.context.sourceFileId) return file;
    matches += 1;
    if (file.path !== owner.path || file.text !== owner.text) {
      validOwner = false;
      return file;
    }
    return { ...file, text: proposal.resultText };
  });
  if (matches !== 1 || !validOwner) return undefined;
  return { ...project, files };
}

function spanMatchesNode(
  span: SourceSpan,
  fileId: SourceFileId,
  node: ts.Node,
  sourceFile: ts.SourceFile,
): boolean {
  return (
    span.fileId === fileId &&
    span.start === node.getStart(sourceFile) &&
    span.end === node.end &&
    sourceNavigationRange(sourceFile.text, fileId, span) !== undefined
  );
}

function findPlacementCall(
  sourceFile: ts.SourceFile,
  source: SourceSpan,
  fileId: SourceFileId,
): ts.CallExpression | undefined {
  let match: ts.CallExpression | undefined;
  let ambiguous = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.getStart(sourceFile) === source.start &&
      node.end === source.end
    ) {
      if (match !== undefined) ambiguous = true;
      else match = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return !ambiguous && spanMatchesNode(source, fileId, match ?? sourceFile, sourceFile)
    ? match
    : undefined;
}

function findExactExpression(
  sourceFile: ts.SourceFile,
  source: SourceSpan,
  fileId: SourceFileId,
): ts.Expression | undefined {
  let match: ts.Expression | undefined;
  let ambiguous = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isExpression(node) &&
      node.getStart(sourceFile) === source.start &&
      node.end === source.end
    ) {
      if (match !== undefined) ambiguous = true;
      else match = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return !ambiguous && match !== undefined && spanMatchesNode(source, fileId, match, sourceFile)
    ? match
    : undefined;
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function containsAtCall(expression: ts.Expression): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'at'
    )
      found = true;
    if (!found) ts.forEachChild(node, visit);
  };
  visit(expression);
  return found;
}

function readNumericLiteral(
  expression: ts.Expression,
  sourceFile: ts.SourceFile,
): { readonly value: number } | { readonly reason: string } | undefined {
  let sign = 1;
  let literal: ts.NumericLiteral;
  if (ts.isNumericLiteral(expression)) {
    literal = expression;
  } else if (
    ts.isPrefixUnaryExpression(expression) &&
    (expression.operator === ts.SyntaxKind.PlusToken ||
      expression.operator === ts.SyntaxKind.MinusToken) &&
    ts.isNumericLiteral(expression.operand)
  ) {
    const operatorWidth = 1;
    const betweenOperatorAndLiteral = sourceFile.text.slice(
      expression.getStart(sourceFile) + operatorWidth,
      expression.operand.getStart(sourceFile),
    );
    if (betweenOperatorAndLiteral.trim().length > 0)
      return { reason: 'A comment inside the signed coordinate would be removed by the edit.' };
    sign = expression.operator === ts.SyntaxKind.MinusToken ? -1 : 1;
    literal = expression.operand;
  } else {
    return undefined;
  }

  const value = sign * Number(literal.text.replaceAll('_', ''));
  return Number.isFinite(value) ? { value } : undefined;
}

function formatNumber(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

function applyEdits(text: string, edits: readonly PlacementEditRange[]): string {
  let result = text;
  for (const edit of [...edits].sort((left, right) => right.from - left.from)) {
    result = `${result.slice(0, edit.from)}${edit.insert}${result.slice(edit.to)}`;
  }
  return result;
}

function boundedCall(text: string, start: number, end: number): string {
  const call = text.slice(start, end);
  return call.length <= 360 ? call : `${call.slice(0, 150)}…${call.slice(-200)}`;
}

export function createPlacementEditProposal(
  context: PlacementEditContext,
  requested: { readonly x: number; readonly y: number },
): PlacementEditProposalResult {
  if (!context.workspace)
    return blocked('Placement edits are available only in the Live workspace.');
  if (
    context.artifactIdentity === undefined ||
    !isCircuitSchematicCurrent(context.artifactIdentity, context.currentIdentity)
  )
    return blocked(
      'The workspace source, profile or build is stale; wait for a current compilation.',
    );
  const owningSourceFile = placementSourceFile(context);
  if (owningSourceFile === undefined)
    return blocked('The selected placement source file is no longer in the project snapshot.');
  if (
    context.projectSnapshot !== undefined &&
    context.projectSnapshot.files.find(({ path }) => path === context.projectSnapshot?.circuitEntry)
      ?.text !== context.currentIdentity.sourceText
  )
    return blocked('The captured project does not match the accepted circuit revision.');
  const sourceText = owningSourceFile.text;
  if (context.selectedNodeId === undefined)
    return blocked('Select a physical Entity or standalone Producer first.');
  if (context.placement === undefined)
    return blocked('This object has no recorded physical placement to edit.');
  if (!Number.isFinite(requested.x) || !Number.isFinite(requested.y))
    return blocked('Enter finite numeric x and y coordinates.');
  const origin = context.placementOrigin;
  if (origin === undefined) {
    const sourceOrigin = context.sourceOrigin;
    if (sourceOrigin === undefined)
      return blocked('No source-backed creation expression was recorded for automatic placement.');
    if (sourceOrigin.fileId !== context.sourceFileId)
      return blocked('The creation expression belongs to a different source file.');
    if (!spanMatchesNodeShape(sourceOrigin, context.sourceFileId, sourceText))
      return blocked(
        'The recorded creation expression is foreign or stale for this source snapshot.',
      );
    if (context.sourceInstanceCount !== 1)
      return blocked(
        context.sourceInstanceCount === undefined
          ? 'The number of physical instances at this creation site is unknown.'
          : `This source site affects ${context.sourceInstanceCount} physical instances; shared edits are disabled.`,
      );
    if ((context.sourceInstancePath?.length ?? 0) > 0)
      return blocked(
        'This object was generated through a loop or helper; keep it source-navigable.',
      );

    const sourceFile = ts.createSourceFile(
      owningSourceFile.path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const expression = findExactExpression(sourceFile, sourceOrigin, context.sourceFileId);
    if (expression === undefined)
      return blocked('The recorded producer source does not identify one exact expression.');
    const unwrapped = unwrapExpression(expression);
    if (!ts.isCallExpression(unwrapped) && !ts.isBinaryExpression(unwrapped))
      return blocked('Only a direct producer call or operator expression can receive `.at`.');
    if (containsAtCall(expression))
      return blocked('This producer expression already contains a placement call.');
    if (context.sourceInstanceCount !== 1)
      return blocked('The creation site is not a unique physical instance.');

    if (Object.is(requested.x, context.placement.x) && Object.is(requested.y, context.placement.y))
      return {
        kind: 'no-op',
        reason: 'Requested coordinates already match the current placement.',
      };

    const from = expression.getStart(sourceFile);
    const to = expression.end;
    const expected = sourceFile.text.slice(from, to);
    const insert = `(${expected}).at(${formatNumber(requested.x)}, ${formatNumber(requested.y)})`;
    const edits: PlacementEditRange[] = [{ from, to, expected, insert }];
    const resultText = applyEdits(sourceFile.text, edits);
    return {
      kind: 'ready',
      proposal: {
        context: snapshotContext(context),
        operation: 'insert-at',
        callRange: { start: from, end: to },
        values: {
          current: { x: context.placement.x, y: context.placement.y },
          requested: { x: requested.x, y: requested.y },
        },
        edits,
        before: boundedCall(sourceFile.text, from, to),
        after: boundedCall(resultText, from, from + insert.length),
        resultText,
      },
    };
  }
  if (context.instanceCount !== 1)
    return blocked(
      context.instanceCount === undefined
        ? 'The number of physical instances at this placement site is unknown.'
        : `This source site affects ${context.instanceCount} physical instances; shared edits are disabled.`,
    );
  if (origin.kind !== 'direct')
    return blocked('Only a unique direct .at placement call can be edited.');
  if (origin.instancePath.length > 0)
    return blocked('This object was generated through a loop or helper; keep it source-navigable.');
  if (origin.reason !== undefined)
    return blocked('This .at call has unsupported or incomplete source arguments.');
  if (
    origin.source === undefined ||
    origin.receiver === undefined ||
    origin.arguments === undefined ||
    (origin.arguments.length !== 2 && origin.arguments.length !== 3)
  )
    return blocked('The direct .at call does not retain complete source ranges.');
  if (origin.source.fileId !== context.sourceFileId)
    return blocked('The placement call belongs to a different source file.');
  if (
    !spanMatchesNodeShape(origin.source, context.sourceFileId, sourceText) ||
    !spanMatchesNodeShape(origin.receiver, context.sourceFileId, sourceText) ||
    origin.arguments.some(
      (argument) => !spanMatchesNodeShape(argument, context.sourceFileId, sourceText),
    )
  )
    return blocked('One or more recorded placement ranges are foreign or stale.');

  if (Object.is(requested.x, context.placement.x) && Object.is(requested.y, context.placement.y))
    return { kind: 'no-op', reason: 'Requested coordinates already match the current placement.' };

  const sourceFile = ts.createSourceFile(
    owningSourceFile.path,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const call = findPlacementCall(sourceFile, origin.source, context.sourceFileId);
  if (call === undefined) return blocked('The exact placement CallExpression could not be found.');
  if (
    call.questionDotToken !== undefined ||
    !ts.isPropertyAccessExpression(call.expression) ||
    call.expression.questionDotToken !== undefined ||
    call.expression.name.text !== 'at'
  )
    return blocked('Only a direct, non-optional `.at(...)` property call is supported.');
  if (
    !spanMatchesNode(origin.receiver, context.sourceFileId, call.expression.expression, sourceFile)
  )
    return blocked('The recorded receiver does not match the `.at` CallExpression.');
  if (
    call.arguments.length !== origin.arguments.length ||
    call.arguments.some((argument, index) => {
      const recorded = origin.arguments?.[index];
      return (
        recorded === undefined ||
        ts.isSpreadElement(argument) ||
        !spanMatchesNode(recorded, context.sourceFileId, argument, sourceFile)
      );
    })
  )
    return blocked('The recorded argument ranges do not exactly match this direct `.at` call.');

  const xNode = call.arguments[0];
  const yNode = call.arguments[1];
  if (xNode === undefined || yNode === undefined)
    return blocked('The `.at` call has no coordinate arguments.');
  const xLiteral = readNumericLiteral(xNode, sourceFile);
  const yLiteral = readNumericLiteral(yNode, sourceFile);
  if (xLiteral === undefined || yLiteral === undefined)
    return blocked('Coordinates must be numeric literals or unary signed numeric literals.');
  if ('reason' in xLiteral) return blocked(xLiteral.reason);
  if ('reason' in yLiteral) return blocked(yLiteral.reason);
  if (
    !Object.is(xLiteral.value, context.placement.x) ||
    !Object.is(yLiteral.value, context.placement.y)
  )
    return blocked('The source literals do not match this physical instance’s current placement.');

  const edits: PlacementEditRange[] = [];
  if (!Object.is(requested.x, context.placement.x)) {
    const from = xNode.getStart(sourceFile);
    edits.push({
      from,
      to: xNode.end,
      expected: sourceFile.text.slice(from, xNode.end),
      insert: formatNumber(requested.x),
    });
  }
  if (!Object.is(requested.y, context.placement.y)) {
    const from = yNode.getStart(sourceFile);
    edits.push({
      from,
      to: yNode.end,
      expected: sourceFile.text.slice(from, yNode.end),
      insert: formatNumber(requested.y),
    });
  }
  if (edits.length === 0)
    return { kind: 'no-op', reason: 'Requested coordinates produce no source change.' };

  const resultText = applyEdits(sourceFile.text, edits);
  const callEndAfter =
    call.end + edits.reduce((delta, edit) => delta + edit.insert.length - (edit.to - edit.from), 0);
  return {
    kind: 'ready',
    proposal: {
      context: snapshotContext(context),
      operation: 'replace-literals',
      callRange: { start: call.getStart(sourceFile), end: call.end },
      values: {
        current: { x: context.placement.x, y: context.placement.y },
        requested: { x: requested.x, y: requested.y },
      },
      edits,
      before: boundedCall(sourceFile.text, call.getStart(sourceFile), call.end),
      after: boundedCall(resultText, call.getStart(sourceFile), callEndAfter),
      resultText,
    },
  };
}

export function inspectPlacementEditCapability(
  context: PlacementEditContext,
): PlacementEditCapability {
  if (context.placement === undefined)
    return { kind: 'blocked', reason: 'This object has no physical coordinates to move.' };
  const result = createPlacementEditProposal(context, {
    x: context.placement.x,
    y: context.placement.y,
  });
  if (result.kind === 'blocked') return result;
  return {
    kind: context.placementOrigin === undefined ? 'insert-at' : 'replace-literals',
    reason: 'Ready to preview a placement change for this physical object.',
  };
}

function spanMatchesNodeShape(span: SourceSpan, fileId: SourceFileId, text: string): boolean {
  return span.fileId === fileId && sourceNavigationRange(text, fileId, span) !== undefined;
}

function proposalMatchesContext(
  proposal: PlacementEditProposal,
  current: PlacementEditContext,
  editorText: string,
): boolean {
  const captured = proposal.context;
  const capturedSourceFile = placementSourceFile(captured);
  const currentSourceFile = placementSourceFile(current);
  return (
    capturedSourceFile !== undefined &&
    currentSourceFile !== undefined &&
    current.workspace &&
    captured.workspace &&
    sameProjectSnapshot(current.projectSnapshot, captured.projectSnapshot) &&
    current.sourceFileId === captured.sourceFileId &&
    current.sourceEditIdentity === captured.sourceEditIdentity &&
    current.selectedNodeId === captured.selectedNodeId &&
    current.instanceCount === captured.instanceCount &&
    current.sourceInstanceCount === captured.sourceInstanceCount &&
    (current.sourceInstancePath?.length ?? -1) === (captured.sourceInstancePath?.length ?? -1) &&
    (current.sourceInstancePath ?? []).every(
      (part, index) => part === captured.sourceInstancePath?.[index],
    ) &&
    sameSpan(current.sourceOrigin, captured.sourceOrigin) &&
    sameIdentity(current.currentIdentity, captured.currentIdentity) &&
    sameIdentity(current.artifactIdentity, captured.artifactIdentity) &&
    samePlacement(current.placement, captured.placement) &&
    sameOrigin(current.placementOrigin, captured.placementOrigin) &&
    editorText === capturedSourceFile.text &&
    currentSourceFile.text === capturedSourceFile.text &&
    current.currentIdentity.sourceText === captured.currentIdentity.sourceText &&
    current.artifactIdentity !== undefined &&
    isCircuitSchematicCurrent(current.artifactIdentity, current.currentIdentity) &&
    proposal.edits.every((edit) => editorText.slice(edit.from, edit.to) === edit.expected)
  );
}

function applyProposalEdits(text: string, edits: readonly PlacementEditRange[]): string {
  return applyEdits(text, edits);
}

function inverseEdits(proposal: PlacementEditProposal): readonly SourceEditorRangeEdit[] {
  let offset = 0;
  return proposal.edits.map((edit) => {
    const from = edit.from + offset;
    const inverse = {
      from,
      to: from + edit.insert.length,
      insert: edit.expected,
    };
    offset += edit.insert.length - (edit.to - edit.from);
    return inverse;
  });
}

export function createPlacementEditController(
  getContext: () => PlacementEditContext,
  editor: PlacementEditEditor,
  onState: (state: PlacementEditControllerState) => void,
  compileCandidate?: (
    proposal: PlacementEditProposal,
    signal: AbortSignal,
  ) => Promise<PlacementCandidate>,
): PlacementEditController {
  let proposal: PlacementEditProposal | undefined;
  let pendingProposal: PlacementEditProposal | undefined;
  let candidate: PlacementCandidate | undefined;
  let candidateProposal: PlacementEditProposal | undefined;
  let warningAccepted = false;
  let previewGeneration = 0;
  let previewAbort: AbortController | undefined;
  let undo:
    | {
        readonly expectedText: string;
        readonly sourceFileId: PlacementEditContext['sourceFileId'];
        readonly workspace: boolean;
        readonly sourceEditIdentity: number;
        readonly projectSnapshot?: SourceProjectSnapshot;
        readonly ranges: readonly SourceEditorRangeEdit[];
      }
    | undefined;
  let status = '';
  let mutationDepth = 0;

  const state = (): PlacementEditControllerState => ({
    status,
    ...(proposal === undefined ? {} : { proposal }),
    ...(candidate === undefined ? {} : { candidate }),
    compilingCandidate: pendingProposal !== undefined,
    warningAccepted,
    undoAvailable: undo !== undefined,
  });
  const publish = (): void => onState(state());
  const clearProposal = (nextStatus = ''): void => {
    previewGeneration += 1;
    previewAbort?.abort();
    previewAbort = undefined;
    proposal = undefined;
    pendingProposal = undefined;
    candidate = undefined;
    candidateProposal = undefined;
    warningAccepted = false;
    status = nextStatus;
  };

  const controller: PlacementEditController = {
    state,
    preview(x, y) {
      previewGeneration += 1;
      previewAbort?.abort();
      previewAbort = undefined;
      proposal = undefined;
      pendingProposal = undefined;
      warningAccepted = false;
      const result = createPlacementEditProposal(getContext(), { x, y });
      if (result.kind === 'ready') {
        if (!proposalMatchesContext(result.proposal, getContext(), editor.getValue())) {
          status = 'Preview is stale; preview again against the current source and selection.';
          publish();
          return;
        }
        if (compileCandidate === undefined) {
          proposal = result.proposal;
          status =
            result.proposal.operation === 'insert-at'
              ? 'Source patch is ready; preview and verification are unavailable.'
              : 'Source patch is ready; preview and verification are unavailable.';
          publish();
          return;
        }
        const generation = previewGeneration;
        const abort = new AbortController();
        previewAbort = abort;
        pendingProposal = result.proposal;
        status = 'Compiling and verifying the candidate placement…';
        publish();
        void Promise.resolve()
          .then(() => compileCandidate(result.proposal, abort.signal))
          .then(
            (compiledCandidate) => {
              if (generation !== previewGeneration || abort.signal.aborted) return;
              previewAbort = undefined;
              const pending = pendingProposal;
              pendingProposal = undefined;
              if (
                pending === undefined ||
                !proposalMatchesContext(pending, getContext(), editor.getValue())
              ) {
                clearProposal(
                  'Candidate preview is stale; preview again against the current source.',
                );
              } else {
                proposal = pending;
                candidate = compiledCandidate;
                candidateProposal = pending;
                warningAccepted = !compiledCandidate.requiresWarningAcceptance;
                status = compiledCandidate.requiresWarningAcceptance
                  ? `Candidate ready with modeled warnings. Review them in the schematic and accept before Apply.${compiledCandidate.warningSummary === '' ? '' : ` ${compiledCandidate.warningSummary}`}`
                  : 'Candidate verified. Review the schematic, then Apply or Cancel.';
              }
              publish();
            },
            (error: unknown) => {
              if (generation !== previewGeneration || abort.signal.aborted) return;
              previewAbort = undefined;
              pendingProposal = undefined;
              proposal = undefined;
              warningAccepted = false;
              status = `Candidate preview failed: ${error instanceof Error ? error.message : String(error)}`;
              publish();
            },
          );
        return;
      } else {
        status = result.reason;
      }
      publish();
    },
    cancel() {
      clearProposal();
      publish();
    },
    apply() {
      const currentProposal = proposal;
      if (currentProposal === undefined) return;
      if (compileCandidate !== undefined && candidate === undefined) return;
      if (candidate?.requiresWarningAcceptance === true && !warningAccepted) return;
      if (!proposalMatchesContext(currentProposal, getContext(), editor.getValue())) {
        clearProposal('Preview is stale; preview again against the current source and selection.');
        publish();
        return;
      }

      clearProposal();
      publish();
      undo = undefined;
      mutationDepth += 1;
      try {
        editor.replaceRanges(currentProposal.edits);
      } catch (error) {
        status = `Placement edit failed: ${error instanceof Error ? error.message : String(error)}`;
        mutationDepth -= 1;
        publish();
        return;
      }
      mutationDepth -= 1;

      const after = getContext();
      const owner = placementSourceFile(currentProposal.context);
      const candidateProject = placementCandidateProjectSnapshot(currentProposal);
      const expectedText = applyProposalEdits(owner?.text ?? '', currentProposal.edits);
      const afterOwner = placementSourceFile(after);
      if (
        editor.getValue() === expectedText &&
        afterOwner?.text === expectedText &&
        sameProjectSnapshot(after.projectSnapshot, candidateProject) &&
        after.sourceFileId === currentProposal.context.sourceFileId &&
        after.workspace === currentProposal.context.workspace &&
        after.sourceEditIdentity !== currentProposal.context.sourceEditIdentity
      ) {
        undo = {
          expectedText,
          sourceFileId: after.sourceFileId,
          workspace: after.workspace,
          sourceEditIdentity: after.sourceEditIdentity,
          ...(after.projectSnapshot === undefined
            ? {}
            : { projectSnapshot: after.projectSnapshot }),
          ranges: inverseEdits(currentProposal),
        };
        status = 'Placement applied. Undo is available while the source remains unchanged.';
      } else {
        status = 'Placement edit did not produce the expected source; no inverse was retained.';
      }
      publish();
    },
    undo() {
      if (undo === undefined) return;
      const current = getContext();
      const currentSourceFile = placementSourceFile(current);
      if (
        editor.getValue() !== undo.expectedText ||
        currentSourceFile?.text !== undo.expectedText ||
        !sameProjectSnapshot(current.projectSnapshot, undo.projectSnapshot) ||
        current.sourceFileId !== undo.sourceFileId ||
        current.workspace !== undo.workspace ||
        current.sourceEditIdentity !== undo.sourceEditIdentity
      ) {
        undo = undefined;
        status = 'Undo is unavailable because the source changed after Apply.';
        publish();
        return;
      }

      const inverse = undo.ranges;
      undo = undefined;
      mutationDepth += 1;
      try {
        editor.replaceRanges(inverse);
      } catch (error) {
        status = `Placement Undo failed: ${error instanceof Error ? error.message : String(error)}`;
        mutationDepth -= 1;
        publish();
        return;
      }
      mutationDepth -= 1;
      status = 'Placement edit undone.';
      publish();
    },
    acceptWarnings(accepted) {
      if (
        proposal === undefined ||
        pendingProposal !== undefined ||
        candidate?.requiresWarningAcceptance !== true
      )
        return;
      warningAccepted = accepted;
      status = accepted
        ? 'Modeled warnings accepted for this candidate. Apply is available.'
        : 'Accept the modeled warnings before Apply.';
      publish();
    },
    sourceChanged() {
      if (mutationDepth > 0) return;
      clearProposal('Placement preview and Undo were cleared because the source changed.');
      undo = undefined;
      publish();
    },
    invalidateProposal(reason = '') {
      if (proposal === undefined && pendingProposal === undefined && candidate === undefined)
        return;
      clearProposal(reason);
      publish();
    },
    refresh() {
      const preview = proposal ?? pendingProposal ?? candidateProposal;
      const current = getContext();
      const currentSourceFile = placementSourceFile(current);
      if (preview !== undefined && !proposalMatchesContext(preview, current, editor.getValue())) {
        clearProposal('Placement preview is stale; preview again against the current source.');
      }
      if (
        undo !== undefined &&
        (editor.getValue() !== undo.expectedText ||
          currentSourceFile?.text !== undo.expectedText ||
          !sameProjectSnapshot(current.projectSnapshot, undo.projectSnapshot) ||
          current.sourceFileId !== undo.sourceFileId ||
          current.workspace !== undo.workspace ||
          current.sourceEditIdentity !== undo.sourceEditIdentity)
      ) {
        undo = undefined;
        status = 'Undo is unavailable because the source changed after Apply.';
      }
      publish();
    },
  };
  return controller;
}

function inputNumber(value: string): number {
  return value.trim().length === 0 ? Number.NaN : Number(value);
}

export function bindPlacementEditControls(
  controls: PlacementEditControls,
  controller: PlacementEditController,
): void {
  controls.x.addEventListener('input', () => controller.cancel());
  controls.y.addEventListener('input', () => controller.cancel());
  controls.preview.addEventListener('click', () =>
    controller.preview(inputNumber(controls.x.value), inputNumber(controls.y.value)),
  );
  controls.cancel.addEventListener('click', () => controller.cancel());
  controls.apply.addEventListener('click', () => controller.apply());
  controls.undo.addEventListener('click', () => controller.undo());
}
