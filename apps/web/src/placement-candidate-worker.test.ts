import { describe, expect, test, vi } from 'vitest';
import { sourceFileId } from '@comblang/shared';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';

import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import { createPlacementEditProposal, type PlacementEditContext } from './placement-edit.js';
import { compilePlacementCandidateInWorker } from './placement-candidate-worker.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import type { CompilerWorkerMessageResponse } from './worker-protocol.js';

class FakeWorker {
  readonly posted: unknown[] = [];
  readonly listeners = new Map<string, ((event: any) => void)[]>();
  terminated = false;

  addEventListener(type: string, listener: (event: any) => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(data: CompilerWorkerMessageResponse): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data });
  }
}

describe('isolated placement candidate Worker', () => {
  test('binds in a disposable candidate session and leaves the accepted Worker untouched', async () => {
    const sourceText =
      "const A = Signal('virtual', 'signal-A');\nconst input = new Network();\nconst output = (input[A] + 1).at(1, 2);";
    const source = { path: 'main.factorio.ts', text: sourceText };
    const compilation = compileSourceProgram(source);
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the baseline arithmetic circuit to compile.');
    const baseline = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    const node = buildCircuitSchematicScene(baseline).nodes.find(
      (candidate) => candidate.placement?.x === 1 && candidate.placementOrigin?.kind === 'direct',
    );
    if (
      node?.placement === undefined ||
      node.placementOrigin === undefined ||
      node.source === undefined
    )
      throw new Error('Expected a directly placed source-backed schematic object.');
    const identity = {
      sourceRevision: 4,
      sourceText,
      profileSelectionRevision: 2,
      buildIdentity: 7,
    };
    const project = {
      circuitEntry: source.path,
      files: [source],
    };
    const context: PlacementEditContext = {
      workspace: true,
      sourceFileId: sourceFileId(source.path),
      currentIdentity: identity,
      artifactIdentity: identity,
      sourceEditIdentity: 3,
      projectSnapshot: project,
      selectedNodeId: node.id,
      placement: node.placement,
      placementOrigin: node.placementOrigin,
      ...(node.placementOriginInstanceCount === undefined
        ? {}
        : { instanceCount: node.placementOriginInstanceCount }),
      sourceOrigin: node.source,
      sourceInstancePath: node.instancePath,
      ...(node.sourceOriginInstanceCount === undefined
        ? {}
        : { sourceInstanceCount: node.sourceOriginInstanceCount }),
    };
    const proposalResult = createPlacementEditProposal(context, { x: 8, y: 9 });
    if (proposalResult.kind !== 'ready') throw new Error('Expected an editable placement.');
    const proposal = proposalResult.proposal;
    const candidateCompilation = compileSourceProgram({ ...source, text: proposal.resultText });
    if (
      candidateCompilation.plan === undefined ||
      candidateCompilation.resolvedCircuit === undefined
    )
      throw new Error('Expected the candidate arithmetic circuit to compile.');

    const acceptedWorker = new FakeWorker();
    const acceptedSession = { token: 'accepted-session-token', overrides: [{ value: 5 }] };
    const candidateWorker = new FakeWorker();
    const createWorker = vi.fn(() => candidateWorker as unknown as Worker);
    const abort = new AbortController();
    const candidatePromise = compilePlacementCandidateInWorker(
      {
        createWorker,
        baseline,
        proposal,
        project: {
          ...project,
          files: project.files.map((file) =>
            file.path === source.path ? { ...file, text: proposal.resultText } : file,
          ),
        },
        identity: {
          ...identity,
          sourceText: proposal.resultText,
          buildIdentity: identity.buildIdentity + 1,
        },
        revision: 30,
        sourceParameterCount: 1,
        parameterOverrides: [{ id: 1, value: 5 }],
        projectRequest: { parameterBinding: true, validateTestGraph: false },
      },
      abort.signal,
    );

    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(candidateWorker).not.toBe(acceptedWorker);
    candidateWorker.emit({ kind: 'ready' });
    expect(candidateWorker.posted[0]).toMatchObject({
      kind: 'project',
      revision: 30,
      project: {
        circuitEntry: source.path,
        files: [{ path: source.path, text: proposal.resultText }],
      },
      parameterBinding: true,
      validateTestGraph: false,
    });
    candidateWorker.emit({
      kind: 'parsed',
      revision: 30,
      result: {
        pipelineDiagnostics: [],
        plan: candidateCompilation.plan,
        resolvedCircuit: candidateCompilation.resolvedCircuit,
      } as never,
      parameterBinding: { ok: true, parameters: [], token: 'candidate-session-token' },
    });
    expect(candidateWorker.posted[1]).toMatchObject({
      kind: 'bind-parameters',
      revision: 31,
      sourceRevision: 30,
      token: 'candidate-session-token',
      overrides: [{ id: 1, value: 5 }],
    });
    expect(acceptedWorker.posted).toEqual([]);
    expect(acceptedWorker.terminated).toBe(false);
    expect(acceptedSession).toEqual({ token: 'accepted-session-token', overrides: [{ value: 5 }] });

    candidateWorker.emit({
      kind: 'bound',
      revision: 31,
      sourceRevision: 30,
      result: {
        ok: true,
        plan: candidateCompilation.plan,
        resolvedCircuit: candidateCompilation.resolvedCircuit,
      } as never,
    });
    const candidate = await candidatePromise;
    expect(candidate.artifact.execution.circuit.ir).toEqual(
      createSourceCircuitArtifact(candidateCompilation.plan, candidateCompilation.resolvedCircuit)
        .execution.circuit.ir,
    );
    expect(candidateWorker.terminated).toBe(true);
    expect(acceptedWorker.posted).toEqual([]);
    expect(acceptedWorker.terminated).toBe(false);
  });
});
