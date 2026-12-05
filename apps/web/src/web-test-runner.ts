import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import {
  createSourceProjectTestSuite,
  executeResolvedDirectPlan,
  runDirectPlanTests,
  runResolvedDirectPlanTests,
  runTestsWithSuiteExecutionResolver,
  runTestsWithExecutionResolver,
  type DirectPlanTestSuiteExecutor,
  type DirectPlanTestCaseResult,
  type DirectPlanTestRun,
} from '@comblang/runtime';
import {
  linkSourceProject,
  normalizeSourceProjectSnapshot,
  type SourceProjectSnapshot,
} from '@comblang/language';
import type { TestWorkerBindingFailure } from './test-worker-protocol.js';

export type WebTestResult = DirectPlanTestCaseResult;
export type WebTestRun = DirectPlanTestRun;

export interface WebTestCircuitPair {
  readonly plan: DirectElaborationPlan;
  readonly resolvedCircuit: ResolvedCircuit;
}

export function runWebTests(
  plan: DirectElaborationPlan,
  source: string,
  resolvedCircuit?: ResolvedCircuit,
): WebTestRun {
  if (plan.entities.length > 0 && resolvedCircuit === undefined) {
    return {
      results: [
        {
          name: 'Circuit setup',
          status: 'failed',
          failureKind: 'runtime',
          message: 'Entity-bearing canonical plans require a matching resolved circuit.',
        },
      ],
      passed: 0,
      failed: 1,
    };
  }
  if (resolvedCircuit !== undefined) {
    return runResolvedDirectPlanTests(plan, resolvedCircuit, source, {
      sourceName: 'circuit.test.js',
      stackLineOffset: 3,
    });
  }
  return runDirectPlanTests(plan, source, {
    sourceName: 'circuit.test.js',
    stackLineOffset: 3,
  });
}

export function runWebTestsWithExecutionResolver(
  resolveCircuit: (parameters?: unknown) => Promise<WebTestCircuitPair>,
  source: string,
): Promise<WebTestRun> {
  return runTestsWithExecutionResolver(
    async (parameters) => {
      let pair: WebTestCircuitPair;
      try {
        pair = await resolveCircuit(parameters);
      } catch (error) {
        if (isTestWorkerBindingFailure(error)) throw reconstructBindingError(error);
        throw error;
      }
      return executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
    },
    source,
    {
      sourceName: 'circuit.test.js',
      stackLineOffset: 3,
    },
  );
}

/** Runs a linked TypeScript test graph while resolving a fresh bound circuit per case. */
export function runWebProjectTestsWithExecutionResolver(
  resolveCircuit: (parameters?: unknown) => Promise<WebTestCircuitPair>,
  project: SourceProjectSnapshot,
): Promise<WebTestRun> {
  const normalized = normalizeSourceProjectSnapshot(project);
  if (normalized.snapshot === undefined) {
    return Promise.resolve(projectFailure(normalized.diagnostics.map(({ message }) => message)));
  }
  const linked = linkSourceProject(normalized.snapshot);
  if (linked === undefined) {
    return Promise.resolve(projectFailure(['Unable to link the test project snapshot.']));
  }
  if (linked.test === undefined) {
    return Promise.resolve(projectFailure(['The project has no test entrypoint.']));
  }
  const errors = linked.test.diagnostics.filter(({ severity }) => severity === 'error');
  if (errors.length > 0) {
    return Promise.resolve(projectFailure(errors.map(({ message }) => message)));
  }
  const suite = createSourceProjectTestSuite(linked.test);
  const executeSuite: DirectPlanTestSuiteExecutor = suite.execute;
  return runTestsWithSuiteExecutionResolver(
    async (parameters) => {
      let pair: WebTestCircuitPair;
      try {
        pair = await resolveCircuit(parameters);
      } catch (error) {
        if (isTestWorkerBindingFailure(error)) throw reconstructBindingError(error);
        throw error;
      }
      return executeResolvedDirectPlan(pair.plan, pair.resolvedCircuit);
    },
    executeSuite,
    {
      sourceName: linked.test.entryPath,
      stackLineOffset: 0,
      sourceLocationResolver: suite.resolveSourceLocation,
    },
  );
}

function projectFailure(messages: readonly string[]): DirectPlanTestRun {
  const result: DirectPlanTestCaseResult = {
    name: 'Test project',
    status: 'failed',
    failureKind: 'runtime',
    message: messages.join('\n'),
  };
  return { results: [result], passed: 0, failed: 1 };
}

function isTestWorkerBindingFailure(error: unknown): error is TestWorkerBindingFailure {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { readonly message?: unknown }).message === 'string' &&
    (error as { readonly code?: unknown }).code !== undefined
  );
}

function reconstructBindingError(failure: TestWorkerBindingFailure): Error {
  const error = new Error(failure.message);
  if (failure.code !== undefined) {
    error.name =
      failure.code === 'CP1000' || failure.code === 'CP1001' || failure.code === 'CP1002'
        ? 'BlueprintParameterError'
        : 'TestBindingError';
    Object.assign(error, {
      code: failure.code,
      ...(failure.path === undefined ? {} : { path: failure.path }),
      ...(failure.span === undefined ? {} : { span: failure.span }),
    });
  }
  return error;
}
