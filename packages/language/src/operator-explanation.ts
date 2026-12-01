import ts from 'typescript';

import type { SourceSpan } from '@comblang/shared';
import { sourceSpan } from '@comblang/shared';

import { classifyDslSemantics, type OperatorDomain } from './semantic.js';
import { linkSourceProject, type LinkedSourceModuleGraph } from './source-project.js';

export type SourceProjectOperatorRole = 'circuit' | 'test';
export type SourceProjectOperatorDomain = OperatorDomain | 'test-runtime';

export interface SourceProjectOperatorExplanation {
  readonly operator: string;
  readonly domain: SourceProjectOperatorDomain;
  readonly span: SourceSpan;
}

interface IndexedOperator extends SourceProjectOperatorExplanation {
  readonly start: number;
  readonly end: number;
}

type OperatorResolver = (
  filePath: string,
  offset: number,
  role: SourceProjectOperatorRole,
  bias?: 'exact' | 'left',
) => SourceProjectOperatorExplanation | undefined;

function normalizedPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function moduleOperators(
  graph: LinkedSourceModuleGraph,
): ReadonlyMap<string, readonly IndexedOperator[]> {
  const result = new Map<string, readonly IndexedOperator[]>();
  for (const module of graph.modules) {
    const summaries = classifyDslSemantics(module.file, {
      importedFunctions: module.importedFunctions,
      projectModule: true,
    });
    const byExpressionSpan = new Map(
      summaries
        .filter((summary) => summary.kind === 'operator')
        .map((summary) => [`${summary.span.start}:${summary.span.end}`, summary]),
    );
    const operators: IndexedOperator[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isBinaryExpression(node)) {
        const summary = byExpressionSpan.get(`${node.getStart(module.file.ast)}:${node.getEnd()}`);
        if (summary?.kind === 'operator' && summary.operatorDomain !== 'unsupported') {
          const start = node.operatorToken.getStart(module.file.ast);
          const end = node.operatorToken.getEnd();
          operators.push({
            operator: summary.operator ?? node.operatorToken.getText(module.file.ast),
            domain: summary.operatorDomain ?? 'runtime-dependent',
            span: sourceSpan(module.file.id, start, end),
            start,
            end,
          });
        }
      }
      node.forEachChild(visit);
    };
    module.file.ast.forEachChild(visit);
    operators.sort((left, right) => left.start - right.start || left.end - right.end);
    result.set(module.file.path, operators);
  }
  return result;
}

function operatorAt(
  operators: readonly IndexedOperator[] | undefined,
  offset: number,
): IndexedOperator | undefined {
  if (operators === undefined) return undefined;
  let low = 0;
  let high = operators.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (operators[middle]!.start < offset) low = middle + 1;
    else high = middle;
  }
  const candidates = [operators[low], operators[low - 1]];
  return candidates.find(
    (candidate) => candidate !== undefined && candidate.start <= offset && offset < candidate.end,
  );
}

function publicExplanation(
  operator: IndexedOperator,
  domain: SourceProjectOperatorDomain = operator.domain,
): SourceProjectOperatorExplanation {
  return { operator: operator.operator, domain, span: operator.span };
}

/** Indexes the linked project once, then answers operator queries by original UTF-16 offsets. */
export function createSourceProjectOperatorResolver(input: unknown): OperatorResolver | undefined {
  const project = linkSourceProject(input);
  if (project === undefined) return undefined;
  const circuitOperators = moduleOperators(project.circuit);
  const testOperators = project.test === undefined ? undefined : moduleOperators(project.test);
  const circuitPaths = new Set(circuitOperators.keys());
  const testPaths = new Set(testOperators?.keys() ?? []);

  return (filePath, offset, role, bias = 'exact') => {
    if (!Number.isSafeInteger(offset) || offset < 0 || normalizedPath(filePath) !== filePath) {
      return undefined;
    }
    const lookupOffset = bias === 'left' ? offset - 1 : offset;
    if (lookupOffset < 0) return undefined;
    const path = filePath;
    const inCircuit = circuitPaths.has(path);
    const inTest = testPaths.has(path);
    if ((role === 'circuit' && !inCircuit) || (role === 'test' && !inTest)) return undefined;

    const operator = operatorAt(
      role === 'test' ? testOperators?.get(path) : circuitOperators.get(path),
      lookupOffset,
    );
    if (operator === undefined) return undefined;
    if (role === 'test') return publicExplanation(operator, 'test-runtime');
    if (inTest) return publicExplanation(operator, 'runtime-dependent');
    return publicExplanation(operator);
  };
}

export function sourceProjectOperatorAt(
  input: unknown,
  filePath: string,
  offset: number,
  role: SourceProjectOperatorRole,
  bias: 'exact' | 'left' = 'exact',
): SourceProjectOperatorExplanation | undefined {
  return createSourceProjectOperatorResolver(input)?.(filePath, offset, role, bias);
}
