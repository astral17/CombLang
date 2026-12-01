import { afterEach, describe, expect, test, vi } from 'vitest';
import builtinPrototypeDatabaseSource from '../../../packages/prototypes/generated/space-age-2.1.24.json?raw';

import type {
  CompilerWorkerBindRequest,
  CompilerWorkerBoundResponse,
  CompilerWorkerImportRequest,
  CompilerWorkerImportedResponse,
  CompilerWorkerMessageRequest,
  CompilerWorkerResponse,
  CompilerWorkerParsedResponse,
  CompilerWorkerProjectRequest,
  CompilerWorkerRequest,
} from './worker-protocol.js';
import type { ProjectFileReferenceRequest } from './project-file-reference.js';
import type {
  ProjectDefinitionRequest,
  ProjectOperatorExplanationRequest,
} from './project-definition.js';

type WorkerMessageListener = (
  event: MessageEvent<
    | CompilerWorkerMessageRequest
    | ProjectFileReferenceRequest
    | ProjectDefinitionRequest
    | ProjectOperatorExplanationRequest
  >,
) => void;

async function installWorker() {
  vi.resetModules();
  const runtimeModule = await import('./compiler-worker-request.js');
  let messageListener: WorkerMessageListener | undefined;
  const postMessage = vi.fn();
  const addEventListener = vi.fn((type: string, listener: EventListener) => {
    if (type === 'message') {
      messageListener = listener as unknown as WorkerMessageListener;
    }
  });
  vi.stubGlobal('self', { addEventListener, postMessage } as unknown as DedicatedWorkerGlobalScope);
  await import('./parser.worker.js');
  if (messageListener === undefined) throw new Error('Worker message listener was not installed.');
  return { runtimeModule, messageListener, postMessage, addEventListener };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('compiler parser Worker operation routing', () => {
  test('routes project reference inspection through the parser Worker with a correlated response', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: ProjectFileReferenceRequest = {
      kind: 'inspect-project-file-references',
      requestId: 31,
      snapshot: {
        circuitEntry: 'src/main.ts',
        files: [
          { path: 'src/main.ts', text: `import { value } from '../lib/value.ts';` },
          { path: 'lib/value.ts', text: 'export const value = 1;' },
        ],
      },
    };

    worker.messageListener({ data: request } as MessageEvent<ProjectFileReferenceRequest>);

    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'project-file-references',
        requestId: 31,
        ok: true,
        references: [
          expect.objectContaining({
            importerPath: 'src/main.ts',
            targetPath: 'lib/value.ts',
            safelyRewritable: true,
          }),
        ],
      }),
    );
  });

  test('routes a definition query through the parser Worker without entering compiler operations', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: ProjectDefinitionRequest = {
      kind: 'resolve-project-definition',
      requestId: 42,
      sourceRevision: 9,
      filePath: 'src/main.ts',
      offset: 11,
      snapshot: {
        circuitEntry: 'src/main.ts',
        files: [
          { path: 'src/main.ts', text: "import { value } from '../lib/value.ts';" },
          { path: 'lib/value.ts', text: 'export const value = 1;' },
        ],
      },
    };
    const handle = vi.spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handle');
    const handleProject = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleProject',
    );
    const handleBinding = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleBinding',
    );

    worker.messageListener({ data: request } as MessageEvent<ProjectDefinitionRequest>);

    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'project-definition',
      requestId: 42,
      sourceRevision: 9,
      filePath: 'src/main.ts',
      offset: 11,
      target: {
        declaration: { fileId: 'file:lib/value.ts', start: 13, end: 18 },
        label: 'value',
      },
    });
    expect(handle).not.toHaveBeenCalled();
    expect(handleProject).not.toHaveBeenCalled();
    expect(handleBinding).not.toHaveBeenCalled();
  });

  test('answers repeated operator queries without rebuilding or binding the executable circuit', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const text = `const folded = 7 * 5;
const input: Readonly<Network> = new Network();
const output = input * 2;`;
    const snapshot = {
      circuitEntry: 'src/main.ts',
      files: [{ path: 'src/main.ts', text }],
    };
    const requests: ProjectOperatorExplanationRequest[] = [
      {
        kind: 'explain-project-operator',
        requestId: 51,
        sourceRevision: 91,
        filePath: 'src/main.ts',
        offset: text.indexOf('*'),
        role: 'circuit',
        bias: 'exact',
        snapshot,
      },
      {
        kind: 'explain-project-operator',
        requestId: 52,
        sourceRevision: 91,
        filePath: 'src/main.ts',
        offset: text.lastIndexOf('*'),
        role: 'circuit',
        bias: 'exact',
        snapshot,
      },
    ];
    const handle = vi.spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handle');
    const handleProject = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleProject',
    );
    const handleBinding = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleBinding',
    );

    for (const request of requests) {
      worker.messageListener({ data: request } as MessageEvent<ProjectOperatorExplanationRequest>);
    }

    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'project-operator-explanation',
      requestId: 51,
      sourceRevision: 91,
      filePath: 'src/main.ts',
      offset: requests[0]!.offset,
      role: 'circuit',
      bias: 'exact',
      explanation: {
        operator: '*',
        domain: 'compile-time',
        span: {
          fileId: 'file:src/main.ts',
          start: requests[0]!.offset,
          end: requests[0]!.offset + 1,
        },
      },
    });
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'project-operator-explanation',
        requestId: 52,
        explanation: expect.objectContaining({ domain: 'circuit-arithmetic' }),
      }),
    );
    expect(handle).not.toHaveBeenCalled();
    expect(handleProject).not.toHaveBeenCalled();
    expect(handleBinding).not.toHaveBeenCalled();
  });

  test('keeps ready and parse progress/response routing unchanged', async () => {
    const worker = await installWorker();
    expect(worker.postMessage).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledWith({ kind: 'ready' });
    worker.postMessage.mockClear();

    const request: CompilerWorkerRequest = {
      kind: 'parse',
      revision: 10,
      file: { path: 'worker-route.factorio.ts', text: 'const output = new Network();' },
    };
    const response: CompilerWorkerParsedResponse = {
      kind: 'parsed',
      revision: 10,
      result: {} as CompilerWorkerParsedResponse['result'],
    };
    vi.spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handle').mockImplementation(
      (_request, observe) => {
        observe?.('receive');
        return Promise.resolve(response);
      },
    );
    const handleBinding = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleBinding',
    );

    worker.messageListener({ data: request } as MessageEvent<CompilerWorkerMessageRequest>);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(3));

    expect(worker.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { kind: 'progress', revision: 10, stage: 'receive' },
      { kind: 'progress', revision: 10, stage: 'transport' },
      response,
    ]);
    expect(handleBinding).not.toHaveBeenCalled();
  });

  test('links and compiles a project request through the Worker handler once', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: CompilerWorkerProjectRequest = {
      kind: 'project',
      revision: 14,
      project: {
        circuitEntry: 'src/main.ts',
        testEntry: 'tests/main.test.ts',
        files: [
          {
            path: 'src/main.ts',
            text: `import { count } from '../lib/count.ts';
const output = new Network();
output += Constant({ sections: [{ filters: [{
  signal: Signal('virtual', 'signal-A'), value: count(5),
}] }] });`,
          },
          {
            path: 'lib/count.ts',
            text: 'export function count(value: number): number { return value; }',
          },
          {
            path: 'tests/main.test.ts',
            text: `import { count } from '../lib/count.ts';
test('project helper is linked', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(count(5));
});`,
          },
        ],
      },
      prototypeProfile: { source: builtinPrototypeDatabaseSource },
    };

    worker.messageListener({ data: request } as MessageEvent<CompilerWorkerMessageRequest>);
    await vi.waitFor(() =>
      expect(
        worker.postMessage.mock.calls.some(
          ([message]) => (message as CompilerWorkerResponse).kind === 'parsed',
        ),
      ).toBe(true),
    );

    const responses = worker.postMessage.mock.calls.map(([message]) => message);
    const parsed = responses.find(
      (message): message is CompilerWorkerParsedResponse =>
        (message as CompilerWorkerResponse).kind === 'parsed',
    )!;
    expect(parsed.revision).toBe(14);
    expect(parsed.result.pipelineDiagnostics).toEqual([]);
    expect(parsed.result.resolvedCircuit?.ir.entities).toHaveLength(1);
    expect(
      responses.filter(
        (message) =>
          (message as { readonly kind?: string }).kind === 'progress' &&
          (message as { readonly stage?: string }).stage === 'execute',
      ),
    ).toHaveLength(1);
  });

  test('posts one bound response without parse progress or parser execution', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: CompilerWorkerBindRequest = {
      kind: 'bind-parameters',
      revision: 11,
      sourceRevision: 10,
      token: 'wrong-token',
    };
    const response: CompilerWorkerBoundResponse = {
      kind: 'bound',
      revision: 11,
      sourceRevision: 10,
      result: {
        ok: false,
        diagnostics: [
          {
            code: 'WP1007',
            severity: 'error',
            message:
              'WP1007: parameter binding token is missing, expired, or belongs to another source revision.',
          },
        ],
      },
    };
    const handle = vi.spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handle');
    const handleBinding = vi
      .spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handleBinding')
      .mockReturnValue(response);

    worker.messageListener({ data: request } as MessageEvent<CompilerWorkerMessageRequest>);

    expect(handleBinding).toHaveBeenCalledOnce();
    expect(handleBinding).toHaveBeenCalledWith(request);
    expect(handle).not.toHaveBeenCalled();
    expect(worker.postMessage).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledWith(response);
  });

  test('routes a real wrong-token operation to one WP1007 bound response', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    worker.messageListener({
      data: {
        kind: 'parse',
        revision: 20,
        file: {
          path: 'worker-entrypoint-parameter.ts',
          text: "const amount = Param.number('Amount', 5); const output = new Network();",
        },
        parameterBinding: true,
      },
    } as MessageEvent<CompilerWorkerMessageRequest>);
    await vi.waitFor(() =>
      expect(
        worker.postMessage.mock.calls.some(
          ([message]) => (message as CompilerWorkerResponse).kind === 'parsed',
        ),
      ).toBe(true),
    );
    const parsed = worker.postMessage.mock.calls
      .map(([message]) => message as CompilerWorkerResponse)
      .find((message): message is CompilerWorkerParsedResponse => message.kind === 'parsed');
    const token = parsed?.parameterBinding?.ok === true ? parsed.parameterBinding.token : undefined;
    expect(token).toEqual(expect.any(String));

    worker.postMessage.mockClear();
    worker.messageListener({
      data: {
        kind: 'bind-parameters',
        revision: 21,
        sourceRevision: 20,
        token: 'wrong-token',
      },
    } as MessageEvent<CompilerWorkerMessageRequest>);

    expect(worker.postMessage).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'bound',
        revision: 21,
        sourceRevision: 20,
        result: expect.objectContaining({
          ok: false,
          diagnostics: expect.arrayContaining([
            expect.objectContaining({ code: 'WP1007', severity: 'error' }),
          ]),
        }),
      }),
    );
  });

  test('routes import to one imported terminal response without parse or bind handlers', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: CompilerWorkerImportRequest = {
      kind: 'import-blueprint',
      revision: 31,
      document: { text: '{"blueprint":{"entities":[],"wires":[]}}' },
      sourcePath: 'virtual/imported.factorio.ts',
    };
    const response: CompilerWorkerImportedResponse = {
      kind: 'blueprint-imported',
      revision: 31,
      result: { state: 'blocked', diagnostics: [] },
    };
    const handle = vi.spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handle');
    const handleBinding = vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleBinding',
    );
    const handleImport = vi
      .spyOn(worker.runtimeModule.CompilerWorkerRuntime.prototype, 'handleImport')
      .mockImplementation(async (_request, observe) => {
        observe?.('receive');
        observe?.('profile');
        return response;
      });

    worker.messageListener({ data: request } as MessageEvent<CompilerWorkerMessageRequest>);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(4));

    expect(worker.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { kind: 'progress', revision: 31, stage: 'receive' },
      { kind: 'progress', revision: 31, stage: 'profile' },
      { kind: 'progress', revision: 31, stage: 'transport' },
      response,
    ]);
    expect(
      worker.postMessage.mock.calls.filter(
        ([message]) => (message as CompilerWorkerImportedResponse).kind === 'blueprint-imported',
      ),
    ).toHaveLength(1);
    expect(handleImport).toHaveBeenCalledOnce();
    expect(handle).not.toHaveBeenCalled();
    expect(handleBinding).not.toHaveBeenCalled();
  });

  test('turns a rejected import handler into one blocked response without an unhandled rejection', async () => {
    const worker = await installWorker();
    worker.postMessage.mockClear();
    const request: CompilerWorkerImportRequest = {
      kind: 'import-blueprint',
      revision: 32,
      document: { text: '{}' },
      sourcePath: 'virtual/imported.factorio.ts',
    };
    vi.spyOn(
      worker.runtimeModule.CompilerWorkerRuntime.prototype,
      'handleImport',
    ).mockRejectedValue(new Error('unexpected endpoint rejection'));

    worker.messageListener({ data: request } as MessageEvent<CompilerWorkerMessageRequest>);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
    expect(worker.postMessage.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'blueprint-imported',
      revision: 32,
      result: {
        state: 'blocked',
        error: { code: 'WP1010', message: 'unexpected endpoint rejection' },
      },
    });
  });
});
