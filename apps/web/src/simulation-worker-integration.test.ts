import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
const client = readFileSync(new URL('./simulation-worker-client.ts', import.meta.url), 'utf8');
const host = readFileSync(new URL('./simulation-worker-host.ts', import.meta.url), 'utf8');
const worker = readFileSync(new URL('./simulation.worker.ts', import.meta.url), 'utf8');

describe('live simulation Worker boundary', () => {
  test('keeps the live controller and history scans out of main-thread UI code', () => {
    expect(main).not.toContain('SourceSimulationController');
    expect(main).not.toContain('sourceSimulation');
    expect(main).not.toContain('.timeline');
    expect(main).toContain('simulationWorkerClient.run(');
    expect(main).toContain('simulationWorkerClient.selectTick(');
    expect(main).toContain('simulationWorkerClient.query(');
  });

  test('creates one dedicated module Worker and initializes it from replayable inputs', () => {
    expect(client).toMatch(
      /new Worker\(new URL\('\.\/simulation\.worker\.ts', import\.meta\.url\), \{ type: 'module' \}\)/,
    );
    expect(client).toContain('plan: DirectElaborationPlan');
    expect(client).toContain('resolvedCircuit: ResolvedCircuit');
    expect(host).toContain('createSourceCircuitSimulationSource(plan, resolvedCircuit)');
    expect(host).not.toContain('createSourceCircuitArtifact(');
    expect(worker).toContain('new SimulationWorkerHost');
  });

  test('keeps run work in bounded chunks and yields for Worker messages', () => {
    expect(host).toMatch(/SIMULATION_RUN_CHUNK_SIZE\s*=\s*8/);
    expect(host).toContain('await this.#yieldToMessages();');
    expect(host).toContain("case 'pause':");
    expect(main).toContain('simulationWorkerClient.hardStop();');
  });

  test('refreshes cached views after a snapshot edit is acknowledged', () => {
    const editedCase = main.match(/case 'edited':([\s\S]*?)case 'view':/)?.[1];
    expect(editedCase).toContain('invalidateSimulationProjectionCache();');
    expect(editedCase).toContain('stateStatus.textContent =');
  });
});
