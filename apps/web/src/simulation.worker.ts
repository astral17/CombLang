/// <reference lib="webworker" />

import { SimulationWorkerHost } from './simulation-worker-host.js';
import type { SimulationWorkerRequest } from './simulation-worker-protocol.js';

const worker = self as DedicatedWorkerGlobalScope;
const host = new SimulationWorkerHost((response) => worker.postMessage(response));

worker.addEventListener('message', (event: MessageEvent<SimulationWorkerRequest>) => {
  host.receive(event.data);
});
