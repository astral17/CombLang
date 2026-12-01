/// <reference lib="webworker" />

import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import {
  inspectProjectFileReferences,
  type ProjectFileReferenceRequest,
} from './project-file-reference.js';
import {
  inspectProjectDefinition,
  inspectProjectOperatorExplanation,
  type ProjectDefinitionRequest,
  type ProjectOperatorExplanationRequest,
} from './project-definition.js';
import {
  blueprintImportResponseRevision,
  rejectedBlueprintImportResponse,
} from './blueprint-import.js';
import type {
  CompilerWorkerMessageRequest,
  CompilerWorkerReadyResponse,
  CompilerWorkerProgressStage,
} from './worker-protocol.js';

const worker = self as DedicatedWorkerGlobalScope;
const compiler = new CompilerWorkerRuntime();

worker.addEventListener(
  'message',
  (
    event: MessageEvent<
      | CompilerWorkerMessageRequest
      | ProjectFileReferenceRequest
      | ProjectDefinitionRequest
      | ProjectOperatorExplanationRequest
    >,
  ) => {
    if (event.data.kind === 'inspect-project-file-references') {
      worker.postMessage(inspectProjectFileReferences(event.data));
      return;
    }
    if (event.data.kind === 'resolve-project-definition') {
      worker.postMessage(inspectProjectDefinition(event.data));
      return;
    }
    if (event.data.kind === 'explain-project-operator') {
      worker.postMessage(inspectProjectOperatorExplanation(event.data));
      return;
    }
    if (event.data.kind === 'bind-parameters') {
      worker.postMessage(compiler.handleBinding(event.data));
      return;
    }
    if (event.data.kind === 'export-blueprint') {
      worker.postMessage(compiler.handleBlueprintExport(event.data));
      return;
    }
    if (event.data.kind === 'import-blueprint') {
      const revision = blueprintImportResponseRevision(event.data);
      const report = (stage: CompilerWorkerProgressStage): void => {
        worker.postMessage({ kind: 'progress', revision, stage });
      };
      void compiler.handleImport(event.data, report).then(
        (response) => {
          report('transport');
          worker.postMessage(response);
        },
        (error: unknown) => {
          report('transport');
          worker.postMessage(rejectedBlueprintImportResponse(revision, error));
        },
      );
      return;
    }
    if (event.data.kind !== 'parse' && event.data.kind !== 'project') {
      return;
    }

    const request = event.data;
    const report = (stage: CompilerWorkerProgressStage): void => {
      worker.postMessage({ kind: 'progress', revision: request.revision, stage });
    };
    const response =
      request.kind === 'project'
        ? compiler.handleProject(request, report)
        : compiler.handle(request, report);
    void response.then((parsed) => {
      report('transport');
      worker.postMessage(parsed);
    });
  },
);

const ready: CompilerWorkerReadyResponse = { kind: 'ready' };
worker.postMessage(ready);
