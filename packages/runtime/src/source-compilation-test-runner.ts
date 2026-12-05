import { executeResolvedDirectPlan, type ExecutedDirectPlan } from './direct-plan.js';
import { transformProjectTestModule } from '@comblang/compiler/project-module-transform';
import type { LinkedSourceModuleGraph } from '@comblang/language';
import {
  listSourceCompilationParameters,
  sourceCompilationNativeDeciderAssets,
  type LocalSourceCompilation,
} from './source-compilation.js';
import { createSourceParameterBindingSession } from './source-parameter-binding.js';
import {
  assertEmptyTestParameterOverrides,
  runTestsWithExecution,
  runTestsWithExecutionRegistrar,
  snapshotTestParameterOverrides,
  type DirectPlanTestApi,
  type DirectPlanTestRun,
  type DirectPlanTestSourceLocation,
  type DirectPlanTestSuiteExecutor,
  type DirectPlanTestRunnerOptions,
  type DirectPlanTestSourceLocationResolver,
} from './test-runner.js';

export interface SourceCompilationTestRunnerOptions extends DirectPlanTestRunnerOptions {
  /** Full run-wide parameter snapshot used when a registered case omits parameters. */
  readonly parameters?: unknown;
}

/** Runs registered cases against isolated bindings from this host-owned compilation. */
export function runSourceCompilationTests(
  compilation: LocalSourceCompilation,
  source: string,
  options: SourceCompilationTestRunnerOptions = {},
): DirectPlanTestRun {
  return runSourceCompilationTestsInternal(compilation, options, (getExecution, runnerOptions) =>
    runTestsWithExecution(getExecution, source, runnerOptions),
  );
}

/** Runs test TypeScript modules using the linker graph and one registration scope per run. */
export function runSourceCompilationProjectTests(
  compilation: LocalSourceCompilation,
  graph: LinkedSourceModuleGraph,
  options: SourceCompilationTestRunnerOptions = {},
): DirectPlanTestRun {
  const suite = createSourceProjectTestSuite(graph);
  return runSourceCompilationTestsInternal(compilation, options, (getExecution, runnerOptions) =>
    runTestsWithExecutionRegistrar(getExecution, suite.execute, {
      ...runnerOptions,
      sourceLocationResolver: suite.resolveSourceLocation,
    }),
  );
}

export interface SourceProjectTestSuite {
  readonly execute: DirectPlanTestSuiteExecutor;
  readonly resolveSourceLocation: DirectPlanTestSourceLocationResolver;
}

const projectModuleExecutionWrapperLines = 3;
const projectTestFrame = /(?:^|[\s(@])comblang-test:\/\/\/module\/(\d+):(\d+):(\d+)\)?\s*$/;

/** Creates the shared module initializer and generated-position lookup for host and Worker. */
export function createSourceProjectTestSuite(
  graph: LinkedSourceModuleGraph,
): SourceProjectTestSuite {
  const programs = graph.modules.map((module) => transformProjectTestModule(module.file, module));
  const registrationLocations = new WeakMap<Function, DirectPlanTestSourceLocation>();
  const resolveExactSourceLocation = (error: unknown): DirectPlanTestSourceLocation | undefined => {
    if (!(error instanceof Error) || error.stack === undefined) return undefined;
    for (const frame of error.stack.split('\n')) {
      const match = projectTestFrame.exec(frame);
      if (match === null) continue;
      const program = programs[Number(match[1])];
      if (program === undefined) continue;
      const span = program.mapGeneratedPosition(
        Number(match[2]) - projectModuleExecutionWrapperLines,
        Number(match[3]),
      );
      if (span !== undefined) return { path: program.path, span, kind: 'exact' };
    }
    return undefined;
  };
  const resolveSourceLocation: DirectPlanTestSourceLocationResolver = (error, testBody) =>
    resolveExactSourceLocation(error) ??
    (testBody === undefined ? undefined : registrationLocations.get(testBody));
  const execute: DirectPlanTestSuiteExecutor = (register, signal) => {
    const exportsByPath = new Map<string, object>();
    for (const [index, program] of programs.entries()) {
      const imports = Object.create(null) as Record<string, object>;
      for (const dependency of program.dependencies) {
        const dependencyExports = exportsByPath.get(dependency);
        if (dependencyExports === undefined) {
          throw new Error(`Test module ${program.path} ran before dependency ${dependency}.`);
        }
        imports[dependency] = dependencyExports;
      }
      const moduleExports = Object.create(null) as object;
      const registerModule: typeof register = function (name, body, options) {
        const registration = resolveExactSourceLocation(new Error());
        let registeredBody = body;
        if (registration !== undefined && typeof body === 'function') {
          registeredBody = function (this: unknown, api: DirectPlanTestApi) {
            return Reflect.apply(body, this, [api]);
          };
          registrationLocations.set(registeredBody, { ...registration, kind: 'registration' });
        }
        if (arguments.length >= 3) register(name, registeredBody, options);
        else register(name, registeredBody);
      };
      Function(
        'test',
        'Signal',
        program.importsParameter,
        program.exportsParameter,
        `"use strict";\n${program.code}\n//# sourceURL=comblang-test:///module/${index}`,
      )(registerModule, signal, imports, moduleExports);
      exportsByPath.set(program.path, moduleExports);
    }
  };
  return { execute, resolveSourceLocation };
}

/** Creates only the shared module initializer for callers without result mapping. */
export function createSourceProjectTestSuiteExecutor(
  graph: LinkedSourceModuleGraph,
): DirectPlanTestSuiteExecutor {
  return createSourceProjectTestSuite(graph).execute;
}

function runSourceCompilationTestsInternal(
  compilation: LocalSourceCompilation,
  options: SourceCompilationTestRunnerOptions,
  run: (
    getExecution: (caseParameters?: unknown) => ExecutedDirectPlan,
    runnerOptions: Omit<SourceCompilationTestRunnerOptions, 'parameters'>,
  ) => DirectPlanTestRun,
): DirectPlanTestRun {
  const hasRunParameters = options.parameters !== undefined;
  let runParameters: unknown;
  let runParametersError: unknown;
  let hasRunParametersError = false;
  if (hasRunParameters) {
    try {
      runParameters = snapshotTestParameterOverrides(options.parameters);
    } catch (error) {
      runParametersError = error;
      hasRunParametersError = true;
    }
  }

  let hasDeclarations = false;
  let bindingSession: ReturnType<typeof createSourceParameterBindingSession> | undefined;
  let bindingSetupError: unknown;
  let hasBindingSetupError = false;
  try {
    if (compilation.pipelineDiagnostics.some(({ severity }) => severity === 'error')) {
      throw new TypeError('Source tests require a compilation without error diagnostics.');
    }
    // Session creation authenticates IDs against this exact host-local result.
    hasDeclarations = listSourceCompilationParameters(compilation).length > 0;
    if (hasDeclarations) bindingSession = createSourceParameterBindingSession(compilation);
  } catch (error) {
    bindingSetupError = error;
    hasBindingSetupError = true;
  }

  const executionForCase = (caseParameters?: unknown) => {
    const hasCaseParameters = caseParameters !== undefined;
    const effectiveParameters = hasCaseParameters ? caseParameters : runParameters;
    const hasEffectiveParameters = hasCaseParameters || hasRunParameters;

    if (!hasEffectiveParameters && !hasBindingSetupError) {
      if (compilation.execution !== undefined) return compilation.execution;
      if (bindingSession !== undefined) {
        const bound = bindingSession.bind();
        return executeResolvedDirectPlan(
          bound.plan,
          bound.resolvedCircuit,
          sourceCompilationNativeDeciderAssets(compilation),
        );
      }
      throw new TypeError('Source compilation has no executable direct plan.');
    }
    if (hasBindingSetupError) throw bindingSetupError;
    if (hasEffectiveParameters && !hasCaseParameters && hasRunParametersError) {
      throw runParametersError;
    }

    if (!hasDeclarations) {
      assertEmptyTestParameterOverrides(effectiveParameters);
      if (compilation.execution !== undefined) return compilation.execution;
      throw new TypeError('Source compilation has no executable direct plan.');
    }
    if (bindingSession === undefined) {
      throw new TypeError('Source parameter binding session was not created.');
    }
    const bound = bindingSession.bind(effectiveParameters);
    return executeResolvedDirectPlan(
      bound.plan,
      bound.resolvedCircuit,
      sourceCompilationNativeDeciderAssets(compilation),
    );
  };

  const { parameters: _parameters, ...runnerOptions } = options;
  return run(executionForCase, runnerOptions);
}
