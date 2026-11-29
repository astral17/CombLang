import type { Diagnostic, SourceFileId } from '@comblang/shared';

import type { SourceProjectSnapshot, SyntaxNodeSummary } from './parser.js';
import type { SemanticSummary } from './semantic.js';

export interface ParseWorkerResult {
  readonly fileId: SourceFileId;
  readonly diagnostics: readonly Diagnostic[];
  readonly topLevel: readonly SyntaxNodeSummary[];
  readonly semantics: readonly SemanticSummary[];
}

/** The first project protocol carries only source and explicit entry identities. */
export interface SourceProjectRequest {
  readonly project: SourceProjectSnapshot;
}
