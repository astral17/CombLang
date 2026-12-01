import {
  sourceProjectModuleReferences,
  type SourceProjectModuleReference,
  type SourceProjectSnapshot,
} from '@comblang/language';

export interface ProjectFileReferenceRequest {
  readonly kind: 'inspect-project-file-references';
  readonly requestId: number;
  readonly snapshot: SourceProjectSnapshot;
}

export type ProjectFileReferenceResponse =
  | {
      readonly kind: 'project-file-references';
      readonly requestId: number;
      readonly ok: true;
      readonly references: readonly SourceProjectModuleReference[];
    }
  | { readonly kind: 'project-file-references'; readonly requestId: number; readonly ok: false };

export function inspectProjectFileReferences(
  request: ProjectFileReferenceRequest,
): ProjectFileReferenceResponse {
  const references = sourceProjectModuleReferences(request.snapshot);
  return references === undefined
    ? { kind: 'project-file-references', requestId: request.requestId, ok: false }
    : { kind: 'project-file-references', requestId: request.requestId, ok: true, references };
}
