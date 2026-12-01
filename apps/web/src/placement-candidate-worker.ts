import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { BlueprintJsonProjection } from '@comblang/compiler/blueprint-json';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import type { SourceParameterOverride } from '@comblang/runtime/source-parameter-binding';

import {
  createSourceCircuitArtifact,
  type SourceCircuitArtifact,
} from './source-circuit-artifact.js';
import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import type { PlacementEditProposal } from './placement-edit.js';
import { verifyPlacementCandidate, type PlacementCandidate } from './placement-candidate.js';
import type {
  CompilerWorkerMessageResponse,
  CompilerWorkerProjectRequest,
} from './worker-protocol.js';
import type { SourceProjectSnapshot } from '@comblang/language';

export interface PlacementCandidateWorkerOptions {
  readonly createWorker: () => Worker;
  readonly baseline: SourceCircuitArtifact;
  readonly proposal: PlacementEditProposal;
  readonly project: SourceProjectSnapshot;
  readonly identity: CircuitSchematicIdentity;
  readonly revision: number;
  readonly sourceParameterCount: number;
  readonly parameterOverrides: readonly SourceParameterOverride[];
  readonly projectRequest: Omit<CompilerWorkerProjectRequest, 'kind' | 'revision' | 'project'>;
}

/** Compile and verify in a disposable Worker, preserving the accepted Worker's binding session. */
export function compilePlacementCandidateInWorker(
  options: PlacementCandidateWorkerOptions,
  signal: AbortSignal,
): Promise<PlacementCandidate> {
  if (signal.aborted) return Promise.reject(new Error('Candidate compilation was canceled.'));
  let worker: Worker;
  try {
    worker = options.createWorker();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
  const { proposal, revision } = options;
  const bindRevision = revision + 1;

  return new Promise<PlacementCandidate>((resolve, reject) => {
    let settled = false;
    let requestSent = false;
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const finish = (
      plan: DirectElaborationPlan,
      resolvedCircuit: ResolvedCircuit | undefined,
      blueprintProjection: BlueprintJsonProjection | undefined,
    ): void => {
      if (signal.aborted) {
        fail(new Error('Candidate compilation was canceled.'));
        return;
      }
      try {
        const candidateArtifact = createSourceCircuitArtifact(
          plan,
          resolvedCircuit,
          blueprintProjection,
        );
        const verified = verifyPlacementCandidate(
          options.baseline,
          candidateArtifact,
          proposal,
          options.identity,
        );
        if (!verified.ok) throw new Error(verified.reason);
        settled = true;
        cleanup();
        resolve(verified.candidate);
      } catch (error) {
        fail(error);
      }
    };
    const onAbort = (): void => fail(new Error('Candidate compilation was canceled.'));

    signal.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('message', (event: MessageEvent<CompilerWorkerMessageResponse>) => {
      if (settled) return;
      const response = event.data;
      if (response.kind === 'ready') {
        if (requestSent) return;
        requestSent = true;
        worker.postMessage({
          kind: 'project',
          revision,
          project: options.project,
          ...options.projectRequest,
        } satisfies CompilerWorkerProjectRequest);
        return;
      }
      if (response.kind === 'parsed' && response.revision === revision) {
        const compilationError = response.result.pipelineDiagnostics.find(
          ({ severity }) => severity === 'error',
        );
        if (compilationError !== undefined) {
          fail(new Error(`${compilationError.code}: ${compilationError.message}`));
          return;
        }
        const binding = response.parameterBinding;
        if (binding?.ok === false) {
          const diagnostic = binding.diagnostics[0];
          fail(
            new Error(
              diagnostic === undefined
                ? 'Candidate parameter capture failed.'
                : `${diagnostic.code}: ${diagnostic.message}`,
            ),
          );
          return;
        }
        const mustBind =
          response.result.plan === undefined ||
          options.sourceParameterCount > 0 ||
          options.parameterOverrides.length > 0;
        if (mustBind) {
          const token = binding?.ok === true ? binding.token : undefined;
          if (token === undefined) {
            fail(new Error('Candidate parameter session is unavailable for the current values.'));
            return;
          }
          worker.postMessage({
            kind: 'bind-parameters',
            revision: bindRevision,
            sourceRevision: revision,
            token,
            overrides: [...options.parameterOverrides],
          });
          return;
        }
        const plan = response.result.plan;
        if (plan === undefined) {
          fail(new Error('Candidate compilation produced no executable plan.'));
          return;
        }
        finish(plan, response.result.resolvedCircuit, response.blueprintProjection);
        return;
      }
      if (response.kind === 'bound' && response.revision === bindRevision) {
        if (!response.result.ok) {
          const diagnostic = response.result.diagnostics[0];
          fail(
            new Error(
              diagnostic === undefined
                ? 'Candidate binding failed.'
                : `${diagnostic.code}: ${diagnostic.message}`,
            ),
          );
          return;
        }
        finish(
          response.result.plan,
          response.result.resolvedCircuit,
          response.result.blueprintProjection,
        );
      }
    });
    worker.addEventListener('error', (event) =>
      fail(new Error(event.message || 'Candidate compiler Worker failed.')),
    );
    if (signal.aborted) onAbort();
  });
}
