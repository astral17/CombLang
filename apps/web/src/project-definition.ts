import {
  createSourceProjectDefinitionResolver,
  type SourceProjectDefinition,
  type SourceProjectSnapshot,
} from '@comblang/language';

let cachedDefinitionResolver:
  | {
      readonly sourceRevision: number;
      readonly resolve: (filePath: string, offset: number) => SourceProjectDefinition | undefined;
    }
  | undefined;

export interface ProjectDefinitionRequest {
  readonly kind: 'resolve-project-definition';
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
  readonly snapshot: SourceProjectSnapshot;
}

export interface ProjectDefinitionResponse {
  readonly kind: 'project-definition';
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
  readonly target?: SourceProjectDefinition;
}

export interface ProjectDefinitionQueryIdentity {
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
}

export function inspectProjectDefinition(
  request: ProjectDefinitionRequest,
): ProjectDefinitionResponse {
  if (cachedDefinitionResolver?.sourceRevision !== request.sourceRevision) {
    const resolve = createSourceProjectDefinitionResolver(request.snapshot);
    cachedDefinitionResolver =
      resolve === undefined ? undefined : { sourceRevision: request.sourceRevision, resolve };
  }
  const target = cachedDefinitionResolver?.resolve(request.filePath, request.offset);
  return {
    kind: 'project-definition',
    requestId: request.requestId,
    sourceRevision: request.sourceRevision,
    filePath: request.filePath,
    offset: request.offset,
    ...(target === undefined ? {} : { target }),
  };
}

export function projectDefinitionResponseMatches(
  response: ProjectDefinitionResponse,
  pending: ProjectDefinitionQueryIdentity | undefined,
  current: Omit<ProjectDefinitionQueryIdentity, 'requestId'>,
): boolean {
  return (
    pending !== undefined &&
    response.requestId === pending.requestId &&
    response.sourceRevision === pending.sourceRevision &&
    response.filePath === pending.filePath &&
    response.offset === pending.offset &&
    current.sourceRevision === pending.sourceRevision &&
    current.filePath === pending.filePath &&
    current.offset === pending.offset
  );
}
