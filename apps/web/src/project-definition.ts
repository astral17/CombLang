import {
  createSourceProjectDefinitionResolver,
  createSourceProjectOperatorResolver,
  type SourceProjectOperatorExplanation,
  type SourceProjectOperatorRole,
  type SourceProjectDefinition,
  type SourceProjectSnapshot,
} from '@comblang/language';

interface CachedProjectLanguageResolvers {
  readonly sourceRevision: number;
  definition?: (filePath: string, offset: number) => SourceProjectDefinition | undefined;
  operator?: NonNullable<ReturnType<typeof createSourceProjectOperatorResolver>>;
}

let cachedResolvers: CachedProjectLanguageResolvers | undefined;

function projectLanguageResolvers(sourceRevision: number): CachedProjectLanguageResolvers {
  if (cachedResolvers?.sourceRevision !== sourceRevision) cachedResolvers = { sourceRevision };
  return cachedResolvers;
}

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

export interface ProjectOperatorExplanationRequest {
  readonly kind: 'explain-project-operator';
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
  readonly role: SourceProjectOperatorRole;
  readonly bias: 'exact' | 'left';
  readonly snapshot: SourceProjectSnapshot;
}

export interface ProjectOperatorExplanationResponse {
  readonly kind: 'project-operator-explanation';
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
  readonly role: SourceProjectOperatorRole;
  readonly bias: 'exact' | 'left';
  readonly explanation?: SourceProjectOperatorExplanation;
}

export interface ProjectOperatorQueryIdentity {
  readonly requestId: number;
  readonly sourceRevision: number;
  readonly filePath: string;
  readonly offset: number;
  readonly role: SourceProjectOperatorRole;
  readonly bias: 'exact' | 'left';
}

export function inspectProjectDefinition(
  request: ProjectDefinitionRequest,
): ProjectDefinitionResponse {
  const cached = projectLanguageResolvers(request.sourceRevision);
  if (cached.definition === undefined) {
    const resolve = createSourceProjectDefinitionResolver(request.snapshot);
    if (resolve !== undefined) cached.definition = resolve;
  }
  const target = cached.definition?.(request.filePath, request.offset);
  return {
    kind: 'project-definition',
    requestId: request.requestId,
    sourceRevision: request.sourceRevision,
    filePath: request.filePath,
    offset: request.offset,
    ...(target === undefined ? {} : { target }),
  };
}

export function inspectProjectOperatorExplanation(
  request: ProjectOperatorExplanationRequest,
): ProjectOperatorExplanationResponse {
  const cached = projectLanguageResolvers(request.sourceRevision);
  if (cached.operator === undefined) {
    const resolve = createSourceProjectOperatorResolver(request.snapshot);
    if (resolve !== undefined) cached.operator = resolve;
  }
  const explanation = cached.operator?.(
    request.filePath,
    request.offset,
    request.role,
    request.bias,
  );
  return {
    kind: 'project-operator-explanation',
    requestId: request.requestId,
    sourceRevision: request.sourceRevision,
    filePath: request.filePath,
    offset: request.offset,
    role: request.role,
    bias: request.bias,
    ...(explanation === undefined ? {} : { explanation }),
  };
}

export function projectOperatorExplanationResponseMatches(
  response: ProjectOperatorExplanationResponse,
  pending: ProjectOperatorQueryIdentity | undefined,
  current: Omit<ProjectOperatorQueryIdentity, 'requestId'>,
): boolean {
  return (
    pending !== undefined &&
    response.requestId === pending.requestId &&
    response.sourceRevision === pending.sourceRevision &&
    response.filePath === pending.filePath &&
    response.offset === pending.offset &&
    response.role === pending.role &&
    response.bias === pending.bias &&
    current.sourceRevision === pending.sourceRevision &&
    current.filePath === pending.filePath &&
    current.offset === pending.offset &&
    current.role === pending.role &&
    current.bias === pending.bias
  );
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
