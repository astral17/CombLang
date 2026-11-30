import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import builtinPrototypeDatabaseSource from '../../../packages/prototypes/generated/space-age-2.1.24.json?raw';

import { compileSource } from './compile-source.js';
import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import type {
  TestWorkerBindRequest,
  TestWorkerBindResponse,
  TestWorkerInboundMessage,
  TestWorkerProjectSourceRequest,
  TestWorkerResponse,
  TestWorkerSourceRequest,
} from './test-worker-protocol.js';

type WorkerMessageListener = (event: MessageEvent<TestWorkerInboundMessage>) => void;

function compilePair(
  path: string,
  source: string,
): {
  readonly plan: DirectElaborationPlan;
  readonly resolvedCircuit: ResolvedCircuit;
} {
  const compiled = compileSource({ path, text: source });
  if (compiled.plan === undefined || compiled.resolvedCircuit === undefined) {
    throw new Error('Expected a compiler plan and its matching resolved circuit.');
  }
  return { plan: compiled.plan, resolvedCircuit: compiled.resolvedCircuit };
}

async function installWorker() {
  vi.resetModules();
  let messageListener: WorkerMessageListener | undefined;
  const postMessage = vi.fn();
  const addEventListener = vi.fn((type: string, listener: EventListener) => {
    if (type === 'message') messageListener = listener as unknown as WorkerMessageListener;
  });
  vi.stubGlobal('self', { addEventListener, postMessage } as unknown as DedicatedWorkerGlobalScope);
  await import('./test.worker.js');
  if (messageListener === undefined)
    throw new Error('Test Worker message listener was not installed.');
  return { messageListener, postMessage };
}

function messages(postMessage: ReturnType<typeof vi.fn>): TestWorkerResponse[] {
  return postMessage.mock.calls.map(([message]) => message as TestWorkerResponse);
}

function respond(
  messageListener: WorkerMessageListener,
  request: TestWorkerBindRequest,
  result: TestWorkerBindResponse['result'],
): void {
  messageListener({
    data: {
      kind: 'test-bind-response',
      revision: request.revision,
      sourceRevision: request.sourceRevision,
      requestId: request.requestId,
      result,
    },
  } as MessageEvent<TestWorkerInboundMessage>);
}

function bindingRequests(postMessage: ReturnType<typeof vi.fn>): TestWorkerBindRequest[] {
  return messages(postMessage).filter(
    (message): message is TestWorkerBindRequest => message.kind === 'test-bind-request',
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('test Worker entry routing', () => {
  it('runs an ordinary concrete pair and posts one terminal result', async () => {
    const worker = await installWorker();
    const pair = compilePair('test-worker-concrete.factorio.ts', 'const output = new Network();');

    worker.messageListener({
      data: {
        kind: 'test',
        revision: 1,
        ...pair,
        source: "test('ordinary concrete test', () => {});",
      },
    } as MessageEvent<TestWorkerInboundMessage>);

    expect(messages(worker.postMessage)).toMatchObject([
      { kind: 'test-phase', revision: 1, phase: 'executing' },
      {
        kind: 'tested',
        revision: 1,
        run: {
          passed: 1,
          failed: 0,
          results: [{ name: 'ordinary concrete test', status: 'passed' }],
        },
      },
    ]);
  });

  it('runs linked test modules against a fresh T0 binding for each case', async () => {
    const worker = await installWorker();
    const project: TestWorkerProjectSourceRequest['project'] = {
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
test('first linked case', ({ network, tick, expectSignal }) => {
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(count(5));
});
test('second linked case starts at T0', ({ network, tick, expectSignal }) => {
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(0);
  tick();
  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(count(5));
});`,
        },
      ],
    };
    const compiled = await new CompilerWorkerRuntime().handleProject({
      kind: 'project',
      revision: 72,
      project,
      prototypeProfile: { source: builtinPrototypeDatabaseSource },
    });
    if (compiled.result.plan === undefined || compiled.result.resolvedCircuit === undefined) {
      throw new Error('Expected the linked project Worker compilation to return a concrete pair.');
    }
    expect(compiled.result.pipelineDiagnostics).toEqual([]);
    expect(compiled.result.resolvedCircuit.ir.entities).toHaveLength(1);

    const request: TestWorkerProjectSourceRequest = {
      kind: 'test-project-source',
      revision: 8,
      sourceRevision: 72,
      project,
    };
    worker.messageListener({ data: request } as MessageEvent<TestWorkerInboundMessage>);
    const first = bindingRequests(worker.postMessage)[0]!;
    expect(first).toMatchObject({ revision: 8, sourceRevision: 72, requestId: 1 });

    respond(
      worker.messageListener,
      { ...first, sourceRevision: 71 },
      {
        ok: true,
        plan: compiled.result.plan,
        resolvedCircuit: compiled.result.resolvedCircuit,
      },
    );
    expect(bindingRequests(worker.postMessage)).toHaveLength(1);
    respond(worker.messageListener, first, {
      ok: true,
      plan: compiled.result.plan,
      resolvedCircuit: compiled.result.resolvedCircuit,
    });
    await vi.waitFor(() => expect(bindingRequests(worker.postMessage)).toHaveLength(2));
    const second = bindingRequests(worker.postMessage)[1]!;
    expect(second).toMatchObject({ revision: 8, sourceRevision: 72, requestId: 2 });
    respond(worker.messageListener, second, {
      ok: true,
      plan: compiled.result.plan,
      resolvedCircuit: compiled.result.resolvedCircuit,
    });

    await vi.waitFor(() =>
      expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(true),
    );
    expect(messages(worker.postMessage).filter(({ kind }) => kind === 'tested')).toMatchObject([
      {
        kind: 'tested',
        revision: 8,
        run: {
          passed: 2,
          failed: 0,
          results: [
            { name: 'first linked case', status: 'passed' },
            { name: 'second linked case starts at T0', status: 'passed' },
          ],
        },
      },
    ]);
  });

  it('runs a linked project test graph against the current concrete circuit pair', async () => {
    const worker = await installWorker();
    const circuitPath = 'src/circuit.ts';
    const project: TestWorkerProjectSourceRequest['project'] = {
      circuitEntry: circuitPath,
      testEntry: 'qa/suite.ts',
      files: [
        {
          path: circuitPath,
          text: "import { value } from '../shared/value.ts';\nconst output = new Network();\noutput += CC(value() * Signal('virtual', 'signal-A'));",
        },
        { path: 'shared/value.ts', text: 'export function value(): number { return 9; }' },
        {
          path: 'qa/suite.ts',
          text: "import { value } from '../shared/value.ts';\ntest('current helper revision', ({ network, tick, expectSignal }) => {\n  tick();\n  expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(value());\n});",
        },
      ],
    };
    const compiled = await new CompilerWorkerRuntime().handleProject({
      kind: 'project',
      revision: 81,
      project,
      prototypeProfile: { source: builtinPrototypeDatabaseSource },
    });
    if (compiled.result.plan === undefined || compiled.result.resolvedCircuit === undefined) {
      throw new Error('Expected the current linked helper revision to produce a concrete pair.');
    }
    const request: TestWorkerProjectSourceRequest = {
      kind: 'test-project-source',
      revision: 9,
      sourceRevision: 81,
      project,
      plan: compiled.result.plan,
      resolvedCircuit: compiled.result.resolvedCircuit,
    };

    worker.messageListener({ data: request } as MessageEvent<TestWorkerInboundMessage>);

    await vi.waitFor(() =>
      expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(true),
    );
    expect(messages(worker.postMessage).filter(({ kind }) => kind === 'tested')).toMatchObject([
      {
        kind: 'tested',
        revision: 9,
        run: {
          passed: 1,
          failed: 0,
          results: [{ name: 'current helper revision', status: 'passed' }],
        },
      },
    ]);
  });

  it('rejects project case parameters without skipping later concrete test cases', async () => {
    const worker = await installWorker();
    const circuitPath = 'src/circuit.ts';
    const project: TestWorkerProjectSourceRequest['project'] = {
      circuitEntry: circuitPath,
      testEntry: 'qa/suite.ts',
      files: [
        { path: circuitPath, text: 'const output = new Network();' },
        {
          path: 'qa/suite.ts',
          text: "test('nonempty override', () => {}, { parameters: [{ id: 0, value: 7 }] });\ntest('malformed override', () => {}, { parameters: {} });\ntest('empty override', () => {}, { parameters: [] });\ntest('ordinary after invalid overrides', () => {});",
        },
      ],
    };
    const request: TestWorkerProjectSourceRequest = {
      kind: 'test-project-source',
      revision: 10,
      sourceRevision: 82,
      project,
      ...compilePair(circuitPath, project.files[0]!.text),
    };

    worker.messageListener({ data: request } as MessageEvent<TestWorkerInboundMessage>);

    await vi.waitFor(() =>
      expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(true),
    );
    expect(messages(worker.postMessage).filter(({ kind }) => kind === 'tested')).toMatchObject([
      {
        kind: 'tested',
        revision: 10,
        run: {
          passed: 2,
          failed: 2,
          results: [
            { name: 'nonempty override', status: 'failed', code: 'CP1000' },
            { name: 'malformed override', status: 'failed', code: 'CP1000' },
            { name: 'empty override', status: 'passed' },
            { name: 'ordinary after invalid overrides', status: 'passed' },
          ],
        },
      },
    ]);
  });

  it('coordinates cloneable replies, skipping bad metadata and continuing after a binding failure', async () => {
    const worker = await installWorker();
    const pair = compilePair('test-worker-bound.factorio.ts', 'const output = new Network();');
    const registrationKey = '__test_worker_registration_count';
    const bodyKey = '__test_worker_body_count';
    const globals = globalThis as Record<string, unknown>;
    const oldRegistrationCount = globals[registrationKey];
    const oldBodyCount = globals[bodyKey];
    globals[registrationKey] = 0;
    globals[bodyKey] = 0;
    try {
      const request: TestWorkerSourceRequest = {
        kind: 'test-source',
        revision: 3,
        sourceRevision: 41,
        source: `globalThis.${registrationKey} = Number(globalThis.${registrationKey}) + 1;
test('invalid metadata never binds or runs', () => { globalThis.${bodyKey} = 100; }, { unexpected: true });
test('binding failure is a case result', () => { globalThis.${bodyKey} = 100; }, { parameters: [] });
test('first valid case', () => { globalThis.${bodyKey} = Number(globalThis.${bodyKey}) + 1; });
test('second valid case', () => { globalThis.${bodyKey} = Number(globalThis.${bodyKey}) + 1; });`,
      };
      worker.messageListener({ data: request } as MessageEvent<TestWorkerInboundMessage>);

      const initial = messages(worker.postMessage);
      expect(initial).toMatchObject([
        { kind: 'test-phase', revision: 3, phase: 'executing' },
        { kind: 'test-phase', revision: 3, phase: 'waiting-for-binding' },
        {
          kind: 'test-bind-request',
          revision: 3,
          sourceRevision: 41,
          requestId: 1,
          hasParameters: true,
          parameters: [],
        },
      ]);
      expect(initial[2]).not.toHaveProperty('token');
      expect(globals[registrationKey]).toBe(1);
      const first = bindingRequests(worker.postMessage)[0]!;

      respond(worker.messageListener, { ...first, revision: 2 }, { ok: true, ...pair });
      respond(worker.messageListener, { ...first, sourceRevision: 40 }, { ok: true, ...pair });
      respond(worker.messageListener, { ...first, requestId: 99 }, { ok: true, ...pair });
      expect(bindingRequests(worker.postMessage)).toHaveLength(1);
      expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(false);

      respond(worker.messageListener, first, {
        ok: false,
        error: {
          message: '$.parameters[0].value: Signal parameter is required.',
          code: 'CP1002',
          path: '$.parameters[0].value',
          span: { fileId: 'main.factorio.ts' as never, start: 8, end: 20 },
        },
      });
      await vi.waitFor(() => expect(bindingRequests(worker.postMessage)).toHaveLength(2));
      const second = bindingRequests(worker.postMessage)[1]!;
      expect(second).toMatchObject({ requestId: 2, hasParameters: false });
      expect(globals[bodyKey]).toBe(0);

      respond(worker.messageListener, first, { ok: true, ...pair });
      respond(worker.messageListener, { ...second, requestId: 1 }, { ok: true, ...pair });
      expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(false);
      expect(globals[bodyKey]).toBe(0);

      respond(worker.messageListener, second, { ok: true, ...structuredClone(pair) });
      await vi.waitFor(() => expect(bindingRequests(worker.postMessage)).toHaveLength(3));
      const third = bindingRequests(worker.postMessage)[2]!;
      expect(third).toMatchObject({ requestId: 3, hasParameters: false });
      expect(globals[bodyKey]).toBe(1);

      respond(worker.messageListener, third, { ok: true, ...pair });
      await vi.waitFor(() =>
        expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(true),
      );
      const terminal = messages(worker.postMessage).filter(({ kind }) => kind === 'tested');
      expect(terminal).toHaveLength(1);
      expect(terminal[0]).toMatchObject({
        kind: 'tested',
        revision: 3,
        run: {
          passed: 2,
          failed: 2,
          results: [
            { name: 'invalid metadata never binds or runs', status: 'failed', code: 'CP1000' },
            { name: 'binding failure is a case result', status: 'failed', code: 'CP1002' },
            { name: 'first valid case', status: 'passed' },
            { name: 'second valid case', status: 'passed' },
          ],
        },
      });
      expect(globals[registrationKey]).toBe(1);
      expect(globals[bodyKey]).toBe(2);
    } finally {
      if (oldRegistrationCount === undefined) delete globals[registrationKey];
      else globals[registrationKey] = oldRegistrationCount;
      if (oldBodyCount === undefined) delete globals[bodyKey];
      else globals[bodyKey] = oldBodyCount;
    }
  });

  it('rejects a mismatched plan/resolved-circuit pair before running the case body', async () => {
    const worker = await installWorker();
    const pair = compilePair('test-worker-matching.factorio.ts', 'const output = new Network();');
    const mismatched = compilePair(
      'test-worker-unrelated.factorio.ts',
      'const input = new Network(); const output = new Network(); output += input + 1;',
    );
    const bodyKey = '__test_worker_mismatched_pair_body';
    const globals = globalThis as Record<string, unknown>;
    const oldBodyCount = globals[bodyKey];
    globals[bodyKey] = 0;
    try {
      worker.messageListener({
        data: {
          kind: 'test-source',
          revision: 5,
          sourceRevision: 52,
          source: `test('mismatched pair', () => { globalThis.${bodyKey} += 1; });`,
        },
      } as MessageEvent<TestWorkerInboundMessage>);
      const request = bindingRequests(worker.postMessage)[0]!;
      respond(worker.messageListener, request, {
        ok: true,
        plan: pair.plan,
        resolvedCircuit: mismatched.resolvedCircuit,
      });

      await vi.waitFor(() =>
        expect(messages(worker.postMessage).some(({ kind }) => kind === 'tested')).toBe(true),
      );
      expect(messages(worker.postMessage).filter(({ kind }) => kind === 'tested')).toMatchObject([
        {
          kind: 'tested',
          run: {
            passed: 0,
            failed: 1,
            results: [
              {
                name: 'mismatched pair',
                status: 'failed',
                failureKind: 'runtime',
                message: expect.stringContaining('fingerprint'),
              },
            ],
          },
        },
      ]);
      expect(globals[bodyKey]).toBe(0);
    } finally {
      if (oldBodyCount === undefined) delete globals[bodyKey];
      else globals[bodyKey] = oldBodyCount;
    }
  });
});
