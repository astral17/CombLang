import type { Diagnostic, SourceFileId, SourceSpan } from '@comblang/shared';

export class ElaborationOperationLimitError extends Error {
  constructor(limit: number) {
    super(
      `Compile-time generator exceeded the safety limit of ${limit} circuit-recording DSL calls.`,
    );
    this.name = 'ElaborationOperationLimitError';
  }
}

export class ElaborationExecutionError extends Error {
  constructor(
    message: string,
    readonly span: SourceSpan,
    readonly code = 'EX1001',
    readonly related: Diagnostic['related'] = undefined,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ElaborationExecutionError';
  }
}

/** A plain exception from linked source, attributed to its module without inventing a span. */
export class ProjectModuleExecutionError extends Error {
  constructor(
    error: unknown,
    readonly fileId: SourceFileId,
  ) {
    super(error instanceof Error ? error.message : String(error), { cause: error });
    this.name = 'ProjectModuleExecutionError';
  }
}

/** A topology operation was rejected before commit and may be caught by source code. */
export class RecoverableElaborationExecutionError extends ElaborationExecutionError {
  readonly recoverable = true;
}
