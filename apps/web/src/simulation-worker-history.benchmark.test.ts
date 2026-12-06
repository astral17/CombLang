import { performance } from 'node:perf_hooks';

import { describe, expect, test } from 'vitest';

import { compileSource } from './compile-source.js';
import { createSourceCircuitSimulationSource } from './source-circuit-artifact.js';
import { captureTimeline, SourceSimulationController } from './source-demo.js';
import { sourceFacingNetworkNames } from './source-facing-network-names.js';
import { SimulationWorkerHost } from './simulation-worker-host.js';
import { DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET } from './simulation-history-buffer.js';
import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from './simulation-worker-protocol.js';

interface BenchmarkFixture {
  readonly name: 'sparse' | 'dense' | 'wide-sparse';
  readonly networkCount: number;
  readonly signalRecordsPerTick: number;
  readonly plan: NonNullable<ReturnType<typeof compileSource>['plan']>;
  readonly resolvedCircuit: NonNullable<ReturnType<typeof compileSource>['resolvedCircuit']>;
}

interface QueryTimings {
  readonly tick: 'oldest' | 'middle' | 'latest';
  readonly selectedTick: number;
  readonly selectMs: number;
  readonly valuesMs: number;
  readonly historyMs: number;
}

const enabled = process.env.COMBLANG_HISTORY_BENCHMARK === '1';
const globalGc = (globalThis as typeof globalThis & { gc?: () => void }).gc;
const tickSizes = [1_000, 10_000, 100_000] as const;
const trialCount = 2;

function makeFixture(
  name: BenchmarkFixture['name'],
  networkCount: number,
  signalCount: number,
  sparse: boolean,
): BenchmarkFixture {
  const lines = Array.from(
    { length: signalCount },
    (_, index) => 'const S' + index + " = Signal('virtual', 'signal-" + index + "');",
  );
  let signalRecordsPerTick = 0;
  for (let network = 0; network < networkCount; network += 1) {
    const networkName = 'net' + network;
    lines.push('const ' + networkName + ' = new Network();');
    const outputCount = sparse ? (network === 0 ? 1 : 0) : signalCount;
    if (name === 'wide-sparse' && outputCount === 0) continue;
    const outputs = Array.from({ length: outputCount }, (_, index) => '1 * S' + index);
    lines.push(networkName + ' += CC(' + outputs.join(', ') + ');');
    signalRecordsPerTick += outputCount;
  }
  const compiled = compileSource({
    path: name + '-history-benchmark.factorio.ts',
    text: lines.join('\n'),
  });
  if (
    compiled.plan === undefined ||
    compiled.resolvedCircuit === undefined ||
    compiled.compilerDiagnostics.some(({ severity }) => severity === 'error')
  ) {
    throw new Error(
      'Could not compile the ' +
        name +
        ' benchmark fixture: ' +
        JSON.stringify(compiled.compilerDiagnostics),
    );
  }
  return {
    name,
    networkCount,
    signalRecordsPerTick,
    plan: compiled.plan,
    resolvedCircuit: compiled.resolvedCircuit,
  };
}

function median(values: readonly number[]): number {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0
    ? (ordered[middle - 1]! + ordered[middle]!) / 2
    : ordered[middle]!;
}

function measureKernel(fixture: BenchmarkFixture, ticks: number) {
  const { plan, resolvedCircuit } = structuredClone(fixture);
  const source = createSourceCircuitSimulationSource(plan, resolvedCircuit);
  const kernel = source.execution.circuit.createSimulation();
  globalGc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  const started = performance.now();
  for (let tick = 0; tick < ticks; tick += 1) kernel.step();
  const stepMs = performance.now() - started;
  globalGc?.();
  const endHeapBytes = process.memoryUsage().heapUsed;
  expect(kernel.snapshot.tick).toBe(ticks);

  const networks = source.execution.circuit.ir.networks;
  const names = sourceFacingNetworkNames(source.plan, source.execution);
  const sample = captureTimeline(kernel.snapshot, networks, ticks, names);
  expect(sample.networks.map(({ signals }) => signals)).toEqual(
    networks.map(({ id }) => kernel.snapshot.read(id).toJSON()),
  );
  // The fixtures have identical signal contents after T1. Isolate projection from stepping and
  // history retention by capturing the same stable state with a different tick on each iteration.
  globalGc?.();
  const projectionIterations = Math.min(ticks, 10_000);
  const projectionStarted = performance.now();
  let projectedNetworks = 0;
  for (let tick = 0; tick < projectionIterations; tick += 1)
    projectedNetworks += captureTimeline(kernel.snapshot, networks, tick, names).networks.length;
  const projectionMs = performance.now() - projectionStarted;
  expect(projectedNetworks).toBe(projectionIterations * fixture.networkCount);
  return { stepMs, startHeapBytes, endHeapBytes, sample, projectionMs, projectionIterations };
}

function makeHost(
  fixture: BenchmarkFixture,
  onResponse?: (response: SimulationWorkerResponse) => void,
): {
  readonly controller: SourceSimulationController;
  readonly host: SimulationWorkerHost;
  readonly responses: SimulationWorkerResponse[];
} {
  let controller: SourceSimulationController | undefined;
  const responses: SimulationWorkerResponse[] = [];
  const host = new SimulationWorkerHost(
    (response) => {
      const cloned = structuredClone(response);
      responses.push(cloned);
      onResponse?.(cloned);
    },
    {
      createController: (plan, resolvedCircuit) => {
        controller = new SourceSimulationController(
          createSourceCircuitSimulationSource(plan, resolvedCircuit),
        );
        return controller;
      },
      yieldToMessages: () => Promise.resolve(),
    },
  );
  host.receive(
    structuredClone({
      kind: 'init',
      generation: 1,
      requestId: 1,
      plan: fixture.plan,
      resolvedCircuit: fixture.resolvedCircuit,
    } satisfies SimulationWorkerRequest),
  );
  if (responses.at(-1)?.kind !== 'ready' || controller === undefined)
    throw new Error('The live simulation Worker did not initialize.');
  return { controller, host, responses };
}

async function benchmarkCase(fixture: BenchmarkFixture, ticks: number, trial: number) {
  globalGc?.();
  let resolveRun!: () => void;
  const completed = new Promise<void>((resolve) => {
    resolveRun = resolve;
  });
  const { controller, host, responses } = makeHost(fixture, (response) => {
    if (response.kind === 'run-complete') resolveRun();
  });
  const startHeapBytes = process.memoryUsage().heapUsed;
  const runStart = performance.now();
  host.receive({ kind: 'run', generation: 1, requestId: 2, mode: 'finite', tick: 0, count: ticks });
  await completed;
  const stepCaptureMs = performance.now() - runStart;
  globalGc?.();
  const endHeapBytes = process.memoryUsage().heapUsed;

  const timeline = controller.timelineView;
  const networkId = timeline[0]?.networks[0]?.id;
  if (networkId === undefined) throw new Error('The benchmark fixture has no captured Network.');
  const oldestTick = controller.oldestTick;
  const latestTick = controller.currentTick;
  const selectedTicks = [
    { tick: 'oldest' as const, selectedTick: oldestTick },
    { tick: 'middle' as const, selectedTick: Math.floor((oldestTick + latestTick) / 2) },
    { tick: 'latest' as const, selectedTick: latestTick },
  ];
  let nextRequestId = 10;
  const timings: QueryTimings[] = selectedTicks.map(({ tick, selectedTick }) => {
    const measure = (request: SimulationWorkerRequest): number => {
      const requestId = nextRequestId++;
      const timedRequest = { ...request, requestId } as SimulationWorkerRequest;
      const responseCount = responses.length;
      const started = performance.now();
      host.receive(structuredClone(timedRequest));
      const elapsed = performance.now() - started;
      if (responses.length !== responseCount + 1)
        throw new Error('A Worker query did not produce exactly one response.');
      return elapsed;
    };
    const selectSamples = Array.from({ length: 3 }, () =>
      measure({ kind: 'select-tick', generation: 1, requestId: 0, tick: selectedTick }),
    );
    const valuesSamples = Array.from({ length: 3 }, () =>
      measure({
        kind: 'query',
        generation: 1,
        requestId: 0,
        query: {
          kind: 'values',
          tick: selectedTick,
          networkId,
          networkOffset: 0,
          signalOffset: 0,
        },
      }),
    );
    const historySamples = Array.from({ length: 3 }, () =>
      measure({
        kind: 'query',
        generation: 1,
        requestId: 0,
        query: {
          kind: 'overview',
          selectedTick,
          tickLimit: 32,
          networkOffset: 0,
          networkLimit: 16,
        },
      }),
    );
    return {
      tick,
      selectedTick,
      selectMs: median(selectSamples),
      valuesMs: median(valuesSamples),
      historyMs: median(historySamples),
    };
  });

  let networkRecordCount = 0;
  let signalRecordCount = 0;
  for (const sample of timeline) {
    networkRecordCount += sample.networks.length;
    for (const network of sample.networks) signalRecordCount += network.signals.length;
  }
  const result = {
    fixture: fixture.name,
    trial,
    requestedTicks: ticks,
    stepCaptureMs,
    retainedTicks: timeline.length,
    oldestTick,
    latestTick,
    latestSample: timeline.at(-1),
    networkCountPerTick: timeline[0]?.networks.length ?? 0,
    networkRecordCount,
    signalRecordsPerTickAtLatest: timeline
      .at(-1)
      ?.networks.reduce((count, network) => count + network.signals.length, 0),
    signalRecordCount,
    retainedRecordCount: controller.retainedRecordCount,
    startHeapBytes,
    endHeapBytes,
    timings,
    transport: {
      nodeStructuredClone:
        'query requests and posted responses included; init request included; run request excluded',
      workerScheduling: 'real Worker scheduling excluded; resolved-Promise chunk yields included',
      browserStructuredClone: 'not included',
    },
  };
  expect(result.retainedTicks).toBeLessThanOrEqual(
    Math.min(ticks + 1, DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET.maxTicks),
  );
  expect(result.oldestTick).toBe(ticks - result.retainedTicks + 1);
  expect(result.latestTick).toBe(ticks);
  expect(result.networkCountPerTick).toBe(fixture.networkCount);
  expect(result.signalRecordsPerTickAtLatest).toBe(fixture.signalRecordsPerTick);
  expect(result.networkRecordCount).toBe(result.retainedTicks * fixture.networkCount);
  expect(result.signalRecordCount).toBe(
    (result.latestTick - Math.max(result.oldestTick, 1) + 1) * fixture.signalRecordsPerTick,
  );
  expect(result.retainedRecordCount).toBeLessThanOrEqual(
    DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET.maxRecords,
  );
  expect(result.retainedRecordCount).toBe(result.networkRecordCount + result.signalRecordCount);
  return result;
}

describe.skipIf(!enabled)('opt-in live history host benchmark', () => {
  test('compares bare stepping, Live capture, and isolated projection at 1k, 10k, and 100k ticks', async () => {
    const fixtures = [
      makeFixture('sparse', 8, 4, true),
      makeFixture('dense', 4, 4, false),
      makeFixture('wide-sparse', 64, 1, true),
    ];
    const summary = [];
    for (const fixture of fixtures) {
      for (const ticks of tickSizes) {
        const kernels: ReturnType<typeof measureKernel>[] = [];
        const trials: Awaited<ReturnType<typeof benchmarkCase>>[] = [];
        for (let trial = 1; trial <= trialCount; trial += 1) {
          // Reverse the order across trials to reduce systematic warm-up effects.
          const firstKernel = trial % 2 === 1 ? measureKernel(fixture, ticks) : undefined;
          const live = await benchmarkCase(fixture, ticks, trial);
          const bare = firstKernel ?? measureKernel(fixture, ticks);
          expect(live.latestSample).toEqual(bare.sample);
          kernels.push(bare);
          trials.push(live);
        }
        const first = trials[0]!;
        summary.push({
          fixture: fixture.name,
          requestedTicks: ticks,
          kernelStepMedianMs: median(kernels.map(({ stepMs }) => stepMs)),
          stepCaptureMedianMs: median(trials.map(({ stepCaptureMs }) => stepCaptureMs)),
          projectionIterations: kernels[0]!.projectionIterations,
          projectionMedianMs: median(kernels.map(({ projectionMs }) => projectionMs)),
          retainedTicks: first.retainedTicks,
          retainedRecordCount: first.retainedRecordCount,
          networkCountPerTick: first.networkCountPerTick,
          networkRecordCount: first.networkRecordCount,
          signalRecordsPerTickAtLatest: first.signalRecordsPerTickAtLatest,
          signalRecordCount: first.signalRecordCount,
          kernelHeapDeltaMedianBytes: median(
            kernels.map(({ startHeapBytes, endHeapBytes }) => endHeapBytes - startHeapBytes),
          ),
          liveHeapDeltaMedianBytes: median(
            trials.map(({ startHeapBytes, endHeapBytes }) => endHeapBytes - startHeapBytes),
          ),
          queries: first.timings.map(({ tick, selectedTick }) => ({
            tick,
            selectedTick,
            selectMedianMs: median(
              trials.map(({ timings }) => timings.find((sample) => sample.tick === tick)!.selectMs),
            ),
            valuesMedianMs: median(
              trials.map(({ timings }) => timings.find((sample) => sample.tick === tick)!.valuesMs),
            ),
            historyMedianMs: median(
              trials.map(
                ({ timings }) => timings.find((sample) => sample.tick === tick)!.historyMs,
              ),
            ),
          })),
        });
      }
    }
    console.log(
      'COMBLANG_HISTORY_BENCHMARK_RESULTS=' +
        JSON.stringify({
          node: process.version,
          trials: trialCount,
          heapMeasuredAfterForcedGc: globalGc !== undefined,
          retentionBudget: DEFAULT_SIMULATION_HISTORY_RETENTION_BUDGET,
          transport: {
            nodeStructuredClone:
              'query requests and posted responses timed; init cloned before timing; run request not cloned; bare step and projection exclude clone',
            workerScheduling:
              'real Worker scheduling excluded; resolved-Promise chunk yields included',
            browserStructuredClone: 'not included',
          },
          summary,
        }),
    );
  }, 900_000);
});
