import { signal } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { compileSource } from './compile-source.js';
import { SimulationWorkerClient } from './simulation-worker-client.js';
import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from './simulation-worker-protocol.js';

class FakeWorker extends EventTarget {
  readonly posted: SimulationWorkerRequest[] = [];
  terminated = false;

  postMessage(message: SimulationWorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(response: SimulationWorkerResponse): void {
    this.dispatchEvent(new MessageEvent('message', { data: response }));
  }
}

function replayInput() {
  const compiled = compileSource({
    path: 'simulation-worker-client.factorio.ts',
    text: 'const input = new Network(); const output = new Network(); output += input + 1;',
  });
  if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
    throw new Error('Expected a serializable plan and resolved circuit.');
  return { plan: compiled.plan, resolvedCircuit: compiled.resolvedCircuit };
}

describe('simulation Worker client transport', () => {
  test('waits for ready and ignores replies from a replaced Worker session', () => {
    const workers = [new FakeWorker(), new FakeWorker()];
    const responses: SimulationWorkerResponse[] = [];
    const failures: string[] = [];
    let nextWorker = 0;
    const client = new SimulationWorkerClient(
      {
        onResponse: (response) => responses.push(response),
        onFailure: (_generation, message) => failures.push(message),
      },
      () => workers[nextWorker++] as unknown as Worker,
    );
    const input = replayInput();

    const firstGeneration = client.start(input.plan, input.resolvedCircuit);
    expect(client.available).toBe(true);
    expect(responses).toEqual([]);
    const firstInit = workers[0]!.posted[0]!;
    if (firstInit.kind !== 'init') throw new Error('Expected an init request.');

    const secondGeneration = client.start(input.plan, input.resolvedCircuit);
    expect(workers[0]!.terminated).toBe(true);
    const secondInit = workers[1]!.posted[0]!;
    if (secondInit.kind !== 'init') throw new Error('Expected a replacement init request.');

    workers[0]!.respond({
      kind: 'ready',
      generation: firstGeneration,
      requestId: firstInit.requestId,
      currentTick: 0,
      oldestTick: 0,
    });
    workers[1]!.respond({
      kind: 'ready',
      generation: secondGeneration,
      requestId: secondInit.requestId,
      currentTick: 0,
      oldestTick: 0,
    });

    expect(responses.map(({ kind }) => kind)).toEqual(['ready']);
    expect(failures).toEqual([]);
  });

  test('filters superseded view/edit responses and advances generation on reset', () => {
    const worker = new FakeWorker();
    const responses: SimulationWorkerResponse[] = [];
    const client = new SimulationWorkerClient(
      { onResponse: (response) => responses.push(response), onFailure: () => {} },
      () => worker as unknown as Worker,
    );
    const input = replayInput();
    const generation = client.start(input.plan, input.resolvedCircuit);
    const init = worker.posted[0]!;
    if (init.kind !== 'init') throw new Error('Expected an init request.');
    worker.respond({
      kind: 'ready',
      generation,
      requestId: init.requestId,
      currentTick: 0,
      oldestTick: 0,
    });

    const oldViewId = client.query({
      kind: 'values',
      tick: 0,
      networkOffset: 0,
      signalOffset: 0,
    })!;
    const latestViewId = client.query({
      kind: 'values',
      tick: 0,
      networkOffset: 0,
      signalOffset: 32,
    })!;
    const oldView: SimulationWorkerResponse = {
      kind: 'view',
      generation,
      requestId: oldViewId,
      view: { kind: 'values', view: {} as never },
    };
    worker.respond(oldView);
    worker.respond({ ...oldView, requestId: latestViewId });

    const networkId = 'input' as NetworkId;
    const oldEditId = client.setSignal(0, networkId, signal('virtual', 'signal-A'), 1)!;
    const latestEditId = client.setSignal(0, networkId, signal('virtual', 'signal-A'), 2)!;
    worker.respond({
      kind: 'edited',
      generation,
      requestId: oldEditId,
      currentTick: 0,
      oldestTick: 0,
      tick: 0,
    });
    worker.respond({
      kind: 'edited',
      generation,
      requestId: latestEditId,
      currentTick: 0,
      oldestTick: 0,
      tick: 0,
    });

    expect(responses.map(({ kind }) => kind)).toEqual(['ready', 'view', 'edited']);
    expect(client.reset()).toBe(true);
    const reset = worker.posted.at(-1)!;
    if (reset.kind !== 'reset') throw new Error('Expected a reset request.');
    expect(reset.generation).toBeGreaterThan(generation);
    worker.respond({
      kind: 'reset',
      generation,
      requestId: reset.requestId,
      currentTick: 9,
      oldestTick: 0,
    });
    expect(responses.at(-1)?.kind).toBe('edited');
    worker.respond({
      kind: 'reset',
      generation: reset.generation,
      requestId: reset.requestId,
      currentTick: 0,
      oldestTick: 0,
    });
    expect(responses.at(-1)).toMatchObject({
      kind: 'reset',
      generation: reset.generation,
      currentTick: 0,
    });

    client.hardStop();
    expect(client.available).toBe(false);
    expect(worker.terminated).toBe(true);
  });
});
