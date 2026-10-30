import type { Diagnostic, SourceFileId } from '@comblang/shared';

import type { SyntaxNodeSummary } from './parser.js';
import type { SemanticSummary } from './semantic.js';

export interface ParseWorkerResult {
  readonly fileId: SourceFileId;
  readonly diagnostics: readonly Diagnostic[];
  readonly topLevel: readonly SyntaxNodeSummary[];
  readonly semantics: readonly SemanticSummary[];
}
