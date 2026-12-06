import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { BLUEPRINT_EXCHANGE_MARKER, decodeBlueprintExchange } from '@comblang/blueprint';
import { stringifyLosslessJson } from '@comblang/blueprint/document';
import { sourceFileId, sourceSpan, type NetworkId } from '@comblang/shared';
import { formatSourceDiagnostic } from './source-diagnostics.js';
import { signal } from '@comblang/factorio';
import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import { CompilerWorkerScheduler } from './compiler-worker-scheduler.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { SourceSimulationController } from './source-demo.js';
import { runWebTests } from './web-test-runner.js';
import type { CompilerWorkerParsedResponse, CompilerWorkerRequest } from './worker-protocol.js';
import {
  blueprintExportRequest,
  blueprintExportWorkerFailureIsCurrent,
  selectBlueprintPanel,
  blueprintCopyIsCurrent,
  encodeBlueprintPanelExchangeString,
} from './blueprint-panel.js';

const document = {
  blueprint: {
    item: 'blueprint' as const,
    label: 'Concrete',
    version: 1,
    icons: [{ signal: { type: 'item' as const, name: 'blueprint' as const }, index: 1 as const }],
    entities: [],
    wires: [],
  },
};
const parameterDocument = {
  blueprint: {
    ...document.blueprint,
    label: 'Exact Worker',
    parameters: [
      { type: 'number' as const, number: '5', name: 'Amount', formula: 'x * 2', dependent: false },
    ],
  },
};

describe('blueprint panel selection', () => {
  test('default OFF omits export request and preserves exact ordinary JSON bytes', () => {
    expect(blueprintExportRequest(false)).toEqual({});
    expect(blueprintExportRequest(true)).toEqual({ blueprintExport: { parameters: true } });
    expect(blueprintExportRequest(false, true)).toEqual({
      blueprintExport: { includeSourceComments: true },
    });
    expect(blueprintExportRequest(false, false, true)).toEqual({
      blueprintExport: { includeCircuitWireReachAdvisories: true },
    });
    const panel = selectBlueprintPanel({
      parameters: false,
      concrete: document,
      exported: { ok: true, document: parameterDocument },
    });
    expect(panel.state).toBe('valid');
    expect(panel.copyPayload).toBe(JSON.stringify(document, null, 2));
    expect(panel.text).toBe(panel.copyPayload);
  });

  test('encodes the displayed native JSON as a Factorio exchange string for copying', async () => {
    const panel = selectBlueprintPanel({ parameters: false, concrete: document });
    if (panel.copyPayload === undefined) throw new Error('Expected a copyable document.');

    const exchange = await encodeBlueprintPanelExchangeString(panel.copyPayload);
    expect(exchange.startsWith(BLUEPRINT_EXCHANGE_MARKER)).toBe(true);
    const decoded = await decodeBlueprintExchange(exchange);
    expect(decoded).toBeDefined();
    expect(JSON.parse(stringifyLosslessJson(decoded!))).toEqual(document);
  });

  test('reports JSON parsing failure through the asynchronous copy error path', async () => {
    await expect(encodeBlueprintPanelExchangeString('{')).rejects.toMatchObject({
      code: 'BPD1001',
    });
  });

  test('ON selects exact Worker document and never replaces failed or missing export with concrete JSON', () => {
    const success = selectBlueprintPanel({
      parameters: true,
      concrete: document,
      exported: { ok: true, document: parameterDocument },
    });
    expect(success.text).toBe(JSON.stringify(parameterDocument, null, 2));
    expect(success.copyPayload).toBe(success.text);
    for (const exported of [
      undefined,
      {
        ok: false as const,
        diagnostics: [
          {
            code: 'CP1002',
            severity: 'error' as const,
            message: '$.parameters[0]: unsupported Signal',
          },
        ],
      },
    ]) {
      const failure = selectBlueprintPanel({
        parameters: true,
        concrete: document,
        ...(exported === undefined ? {} : { exported }),
      });
      expect(failure.state).toBe('invalid');
      expect(failure.copyPayload).toBeUndefined();
      expect(failure.text).not.toContain('Concrete');
      expect(failure.text).toContain(exported === undefined ? 'unavailable' : 'CP1002');
    }
    // A no-declaration Worker result may legitimately be the ordinary document.
    expect(
      selectBlueprintPanel({ parameters: true, exported: { ok: true, document } }).copyPayload,
    ).toBe(JSON.stringify(document, null, 2));
  });

  test('shows model reach advisories separately from the copyable native JSON', () => {
    const panel = selectBlueprintPanel({
      parameters: true,
      exported: {
        ok: true,
        document,
        advisories: [
          {
            code: 'BPREACH003',
            severity: 'note',
            message: 'Modeled reach is unknown for Network "signal-path".',
            model: 'center-distance-min-endpoint-v1',
            networkId: 'network:1' as NetworkId,
          },
        ],
      },
    });

    expect(panel.status).toContain('1 export note');
    expect(panel.advisories).toEqual([
      'BPREACH003 note: Modeled reach is unknown for Network "signal-path".',
    ]);
    expect(panel.copyPayload).toBe(JSON.stringify(document, null, 2));
    expect(panel.copyPayload).not.toContain('BPREACH003');
  });

  test('shows detached advisories beside the exact concrete or bound document', () => {
    const advisory = {
      code: 'BPREACH002',
      severity: 'warning' as const,
      message: 'Modeled reach finds no connected tree for Network "output".',
      model: 'center-distance-min-endpoint-v1' as const,
      networkId: 'network:2' as NetworkId,
    };
    const boundDocument = {
      blueprint: { ...document.blueprint, label: 'Applied values' },
    };
    const defaultPanel = selectBlueprintPanel({
      parameters: false,
      concrete: document,
      blueprintAdvisories: [advisory],
    });
    const boundCommentsPanel = selectBlueprintPanel({
      parameters: false,
      includeSourceComments: true,
      exported: { ok: true, document: boundDocument },
      blueprintAdvisories: [advisory],
    });
    const templatePanel = selectBlueprintPanel({
      parameters: true,
      exported: { ok: true, document: parameterDocument, advisories: [advisory] },
    });

    expect(defaultPanel.copyPayload).toBe(JSON.stringify(document, null, 2));
    expect(boundCommentsPanel.copyPayload).toBe(JSON.stringify(boundDocument, null, 2));
    expect(templatePanel.copyPayload).toBe(JSON.stringify(parameterDocument, null, 2));
    expect(defaultPanel.advisories).toEqual([
      'BPREACH002 warning: Modeled reach finds no connected tree for Network "output".',
    ]);
    expect(boundCommentsPanel.advisories).toEqual(defaultPanel.advisories);
    expect(templatePanel.advisories).toEqual(defaultPanel.advisories);
  });

  test('source-comment export uses the Worker payload and fails closed while it is unavailable', () => {
    const annotated = {
      blueprint: {
        ...document.blueprint,
        entities: [{ entity_number: 1, player_description: 'plain source note' }],
      },
    };
    const success = selectBlueprintPanel({
      parameters: false,
      includeSourceComments: true,
      concrete: document,
      exported: { ok: true, document: annotated },
    });
    expect(success.copyPayload).toBe(JSON.stringify(annotated, null, 2));
    expect(
      selectBlueprintPanel({
        parameters: false,
        includeSourceComments: true,
        concrete: document,
      }).copyPayload,
    ).toBeUndefined();
    const failure = selectBlueprintPanel({
      parameters: false,
      includeSourceComments: true,
      concrete: document,
      exported: {
        ok: false,
        diagnostics: [{ code: 'WP1001', severity: 'error', message: 'Worker failed.' }],
      },
    });
    expect(failure.state).toBe('invalid');
    expect(failure.copyPayload).toBeUndefined();
    expect(failure.text).toContain('Worker failed.');
  });

  test('Worker loss matches current active or queued opt-in exports', () => {
    const pending = { revision: 82, sourceRevision: 80, profileRevision: 4, parameters: false };
    const active = {
      kind: 'bind-parameters' as const,
      revision: 81,
      sourceRevision: 80,
      token: 'capture-80',
    };
    const queued = {
      kind: 'export-blueprint' as const,
      revision: 82,
      sourceRevision: 80,
      blueprintExport: { includeSourceComments: true },
    };
    const current = {
      sourceRevision: 80,
      profileRevision: 4,
      parameters: false,
      includeSourceComments: true,
    };

    expect(blueprintExportWorkerFailureIsCurrent(pending, active, queued, current)).toBe(true);
    expect(blueprintExportWorkerFailureIsCurrent(pending, queued, undefined, current)).toBe(true);
    expect(
      blueprintExportWorkerFailureIsCurrent(pending, active, { ...queued, revision: 83 }, current),
    ).toBe(false);
    expect(
      blueprintExportWorkerFailureIsCurrent(pending, active, queued, {
        ...current,
        sourceRevision: 81,
      }),
    ).toBe(false);
    expect(
      blueprintExportWorkerFailureIsCurrent(pending, active, queued, {
        ...current,
        profileRevision: 5,
      }),
    ).toBe(false);
    expect(
      blueprintExportWorkerFailureIsCurrent(pending, active, queued, {
        ...current,
        includeSourceComments: false,
      }),
    ).toBe(false);
  });

  test('pending or compile/profile error clears display and copy even with previously successful data', () => {
    const pending = selectBlueprintPanel({
      parameters: true,
      pending: true,
      exported: { ok: true, document: parameterDocument },
    });
    expect(pending).toMatchObject({ state: 'pending', text: '{}' });
    expect(pending.copyPayload).toBeUndefined();
    const failure = selectBlueprintPanel({
      parameters: true,
      error: 'Invalid source',
      exported: { ok: true, document: parameterDocument },
    });
    expect(failure.copyPayload).toBeUndefined();
    expect(failure.text).toBe(JSON.stringify({ error: 'Invalid source' }, null, 2));
  });

  test('located export diagnostics include source/related information without changing compile diagnostics', () => {
    const fileId = sourceFileId('main.factorio.ts');
    const source = 'first\nsecond\n';
    const diagnostic = {
      code: 'CP1002',
      severity: 'error' as const,
      message: '$.parameters[1]: conflict',
      span: sourceSpan(fileId, 6, 12),
      related: [{ message: 'Original', span: sourceSpan(fileId, 0, 5) }],
    };
    const panel = selectBlueprintPanel(
      { parameters: true, exported: { ok: false, diagnostics: [diagnostic] } },
      (item) => formatSourceDiagnostic(item, source),
    );
    expect(panel.text).toContain('CP1002 error at 2:1');
    expect(panel.text).toContain('at 1:1');
    expect(panel.text).toContain('Original');
    expect(diagnostic.related).toHaveLength(1);
  });

  test('copy completion is valid only for matching revision, mode and live payload', () => {
    const captured = { revision: 3, parameters: true, json: 'document' };
    expect(blueprintCopyIsCurrent(captured, captured)).toBe(true);
    expect(blueprintCopyIsCurrent(captured, { ...captured, revision: 4 })).toBe(false);
    expect(blueprintCopyIsCurrent(captured, { ...captured, parameters: false })).toBe(false);
    expect(blueprintCopyIsCurrent(captured, { ...captured, json: undefined })).toBe(false);
    expect(blueprintCopyIsCurrent(captured, { ...captured, json: 'new document' })).toBe(false);
    expect(
      blueprintCopyIsCurrent({ ...captured, exchange: '0old' }, { ...captured, exchange: '0new' }),
    ).toBe(false);
    expect(blueprintCopyIsCurrent(captured, { ...captured, includeSourceComments: true })).toBe(
      false,
    );
  });
});

describe('blueprint panel revision and Worker integration', () => {
  const profile = {
    kind: 'builtin' as const,
    source: readFileSync(
      new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
      'utf8',
    ),
    assetManifest: readFileSync(
      new URL(
        '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
        import.meta.url,
      ),
      'utf8',
    ),
  };
  const A = signal('virtual', 'signal-A');
  const source = `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { formula: 'unknown(x) * 2', dependent: false });
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });`;

  test('actual Worker numeric/formula document is copied verbatim while OFF and simulation retain defaults', async () => {
    const runtime = new CompilerWorkerRuntime();
    const off = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file: { path: 'main.factorio.ts', text: source },
      prototypeProfile: profile,
      ...blueprintExportRequest(false),
    });
    expect(off.result).not.toHaveProperty('blueprintExport');
    const on = await runtime.handle({
      kind: 'parse',
      revision: 2,
      file: { path: 'main.factorio.ts', text: source },
      prototypeProfile: { kind: 'builtin', identity: off.prototypeEnvironment!.identity },
      ...blueprintExportRequest(true),
    });
    expect(on.result.pipelineDiagnostics).toEqual([]);
    expect(on.result.plan).toEqual(off.result.plan);
    expect(on.result.resolvedCircuit).toEqual(off.result.resolvedCircuit);
    if (!on.result.blueprintExport?.ok) throw new Error('Expected numeric export');
    expect(on.result.blueprintExport.document.blueprint.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', formula: 'unknown(x) * 2', dependent: false },
    ]);
    const artifact = createSourceCircuitArtifact(on.result.plan!, on.result.resolvedCircuit!);
    const controller = new SourceSimulationController(artifact);
    controller.stepFrom(0);
    expect(controller.signalValueAt(1, 'output', A)).toBe(5);
    const onPanel = selectBlueprintPanel({
      parameters: true,
      concrete: artifact.blueprint,
      exported: on.result.blueprintExport,
    });
    expect(onPanel.copyPayload).toBe(JSON.stringify(on.result.blueprintExport.document, null, 2));
    const offArtifact = createSourceCircuitArtifact(off.result.plan!, off.result.resolvedCircuit!);
    expect(
      selectBlueprintPanel({ parameters: false, concrete: offArtifact.blueprint }).copyPayload,
    ).toBe(JSON.stringify(offArtifact.blueprint, null, 2));
    expect(JSON.parse(onPanel.copyPayload!)).not.toHaveProperty('diagnostics');
  });

  test('Constant multiplier compiles and simulates defaults while native export fails independently without copy fallback', async () => {
    const text = `const A = Signal('virtual', 'signal-A');
const scale = Param.number('Scale', 1);
const output = new Network();
output += Constant({ sections: [{ multiplier: scale, filters: [{ signal: A, value: 5 }] }] });`;
    const runtime = new CompilerWorkerRuntime();
    const on = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file: { path: 'main.factorio.ts', text },
      prototypeProfile: profile,
      ...blueprintExportRequest(true),
    });
    expect(on.result.pipelineDiagnostics).toEqual([]);
    expect(on.result.blueprintExport).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: 'CP1002',
          message: expect.stringContaining('$.constantTemplates[0].sections[0].multiplier'),
          span: { start: text.indexOf('Constant('), end: text.lastIndexOf(';') },
        },
      ],
    });
    const artifact = createSourceCircuitArtifact(on.result.plan!, on.result.resolvedCircuit!);
    expect(artifact.blueprint.blueprint.entities[0]).toMatchObject({
      control_behavior: { sections: { sections: [{ multiplier: 1, filters: [{ count: 5 }] }] } },
    });
    const controller = new SourceSimulationController(artifact);
    controller.stepFrom(0);
    expect(controller.signalValueAt(1, 'output', A)).toBe(5);
    const panel = selectBlueprintPanel({
      parameters: true,
      concrete: artifact.blueprint,
      exported: on.result.blueprintExport,
    });
    expect(panel.state).toBe('invalid');
    expect(panel.copyPayload).toBeUndefined();
    const off = await runtime.handle({
      kind: 'parse',
      revision: 2,
      file: { path: 'main.factorio.ts', text },
      prototypeProfile: { kind: 'builtin', identity: on.prototypeEnvironment!.identity },
      ...blueprintExportRequest(false),
    });
    expect(off.result).not.toHaveProperty('blueprintExport');
    expect(off.result.plan).toEqual(on.result.plan);
    expect(off.result.resolvedCircuit).toEqual(on.result.resolvedCircuit);
    expect(
      selectBlueprintPanel({ parameters: false, concrete: artifact.blueprint }).copyPayload,
    ).toBe(JSON.stringify(artifact.blueprint, null, 2));
    expect(structuredClone(on)).toEqual(on);
  });

  test.each([
    [
      'Arithmetic output',
      '',
      "Arithmetic({ left: 2, operation: 'add', right: 5, output: channel })",
      7,
    ],
    [
      'mixed Arithmetic output',
      "const amount = Param.number('Amount', 5);",
      "Arithmetic({ left: 2, operation: 'add', right: amount, output: channel })",
      7,
    ],
  ] as const)(
    'supports Signal export at %s while preserving concrete simulation/tests',
    async (_name, declaration, device, count) => {
      const text = `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
${declaration}
const output = new Network();
output += ${device};`;
      const runtime = new CompilerWorkerRuntime();
      const response = await runtime.handle({
        kind: 'parse',
        revision: 1,
        file: { path: 'main.factorio.ts', text },
        prototypeProfile: profile,
        ...blueprintExportRequest(true),
      });
      expect(response.result.pipelineDiagnostics).toEqual([]);
      const artifact = createSourceCircuitArtifact(
        response.result.plan!,
        response.result.resolvedCircuit!,
      );
      const panel = selectBlueprintPanel(
        {
          parameters: true,
          concrete: artifact.blueprint,
          exported: response.result.blueprintExport,
        },
        (diagnostic) => formatSourceDiagnostic(diagnostic, text),
      );
      expect(response.result.blueprintExport).toMatchObject({ ok: true });
      if (response.result.blueprintExport?.ok !== true) {
        throw new Error('Expected a native Arithmetic output Signal template.');
      }
      expect(panel.copyPayload).toBe(
        JSON.stringify(response.result.blueprintExport.document, null, 2),
      );
      const projectedBehavior = response.result.blueprintExport.document.blueprint.entities[0]!
        .control_behavior as {
        arithmetic_conditions: { output_signal: unknown };
      };
      expect(projectedBehavior.arithmetic_conditions.output_signal).toEqual({
        name: 'parameter-0',
      });
      expect(panel.text).not.toContain('CP1002 error');
      const controller = new SourceSimulationController(artifact);
      controller.stepFrom(0);
      expect(controller.signalValueAt(1, 'output', A)).toBe(count);
      const off = await runtime.handle({
        kind: 'parse',
        revision: 2,
        file: { path: 'main.factorio.ts', text },
        prototypeProfile: { kind: 'builtin', identity: response.prototypeEnvironment!.identity },
        ...blueprintExportRequest(false),
      });
      expect(off.result).not.toHaveProperty('blueprintExport');
      expect(off.result.plan).toEqual(response.result.plan);
      expect(off.result.resolvedCircuit).toEqual(response.result.resolvedCircuit);
      expect(
        selectBlueprintPanel({ parameters: false, concrete: artifact.blueprint }).copyPayload,
      ).toBe(JSON.stringify(artifact.blueprint, null, 2));
      expect(
        runWebTests(
          response.result.plan!,
          `test('default', ({ network, tick, expectSignal }) => {
      tick(1); expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(${count});
    });`,
          response.result.resolvedCircuit!,
        ),
      ).toMatchObject({ passed: 1, failed: 0 });
    },
  );

  test('allows Selector Signal templates with concrete Decider replacement in the copied document', async () => {
    const text = `const index = Param.signal('Index', Signal('virtual', 'signal-index'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-count'));
const A = Signal('virtual', 'signal-index');
const input = new Network();
const selected = new Network();
const counted = new Network();
const decided = new Network();
selected += Selector({ input, operation: 'select', index });
counted += Selector({ input, operation: 'count', output: countOutput });
decided += Decider({ condition: input[A] > 0, outputs: [input[A]], elseOutputs: [2 * A] });`;
    const runtime = new CompilerWorkerRuntime();
    const response = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file: { path: 'selector-signal-template.factorio.ts', text },
      prototypeProfile: profile,
      ...blueprintExportRequest(true),
    });
    expect(response.result.pipelineDiagnostics).toEqual([]);
    expect(response.result.blueprintExport).toMatchObject({ ok: true });
    if (response.result.blueprintExport?.ok !== true) {
      throw new Error('Expected a native Selector Signal template.');
    }
    const panel = selectBlueprintPanel(
      {
        parameters: true,
        exported: response.result.blueprintExport,
      },
      (diagnostic) => formatSourceDiagnostic(diagnostic, text),
    );
    expect(panel.copyPayload).toBe(
      JSON.stringify(response.result.blueprintExport.document, null, 2),
    );
    expect(response.result.blueprintExport.document.blueprint.entities).toMatchObject([
      { control_behavior: { operation: 'select', index_signal: { name: 'parameter-0' } } },
      { control_behavior: { operation: 'count', count_signal: { name: 'parameter-1' } } },
      {
        control_behavior: {
          decider_conditions: {
            conditions: [{ first_signal: { name: 'parameter-0' }, constant: 0 }],
            outputs: [{ signal: { name: 'parameter-0' }, copy_count_from_input: true }],
            else_outputs: [{ signal: { name: 'parameter-0' }, constant: 2 }],
          },
        },
      },
    ]);
    expect(panel.text).not.toContain('CP1002 error');
  });

  test('no declarations and warning-only source allow copy; bad source/profile clears it', async () => {
    const runtime = new CompilerWorkerRuntime();
    const response = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file: { path: 'main.factorio.ts', text: 'const output = CC();' },
      ...blueprintExportRequest(true),
    });
    expect(response.result.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ severity: 'warning' }),
    );
    expect(response.result.pipelineDiagnostics.some(({ severity }) => severity === 'error')).toBe(
      false,
    );
    if (!response.result.blueprintExport?.ok) throw new Error('Expected ordinary export');
    expect(response.result.blueprintExport.document.blueprint).not.toHaveProperty('parameters');
    expect(
      selectBlueprintPanel({ parameters: true, exported: response.result.blueprintExport })
        .copyPayload,
    ).toBe(JSON.stringify(response.result.blueprintExport.document, null, 2));
    for (const extra of [
      { file: { path: 'main.factorio.ts', text: 'const broken = ;' } },
      { prototypeProfile: { identity: 'missing' } },
    ]) {
      const invalid = await runtime.handle({
        kind: 'parse',
        revision: 2,
        file: { path: 'main.factorio.ts', text: 'const output = CC();' },
        ...blueprintExportRequest(true),
        ...extra,
      });
      const error = invalid.result.pipelineDiagnostics.find(({ severity }) => severity === 'error');
      expect(error).toBeDefined();
      expect(
        selectBlueprintPanel({
          parameters: true,
          error: error!.message,
          exported: invalid.result.blueprintExport,
        }).copyPayload,
      ).toBeUndefined();
    }
  });

  test('existing scheduler collapses rapid toggles/edits; accepted revision guard rejects old mode replies', () => {
    const scheduler = new CompilerWorkerScheduler();
    const worker = scheduler.createWorker();
    scheduler.markReady(worker);
    const request = (
      revision: number,
      parameters: boolean,
      text: string,
    ): CompilerWorkerRequest => ({
      kind: 'parse',
      revision,
      file: { path: 'main.factorio.ts', text },
      ...blueprintExportRequest(parameters),
    });
    scheduler.enqueue(request(1, false, 'old source'));
    scheduler.takeForDispatch();
    scheduler.enqueue(request(2, true, 'old source'));
    scheduler.enqueue(request(3, false, 'edited source'));
    scheduler.enqueue(request(4, true, 'edited source'));
    const currentRevision = 4;
    let panel = selectBlueprintPanel({ parameters: true, pending: true });
    const accept = (revision: number) => {
      const outcome = scheduler.complete(worker, {
        kind: 'parsed',
        revision,
        result: {} as CompilerWorkerParsedResponse['result'],
      });
      if (outcome !== 'accepted' || revision !== currentRevision) return;
      panel = selectBlueprintPanel({
        parameters: true,
        exported: { ok: true, document: parameterDocument },
      });
    };
    accept(1);
    expect(panel.copyPayload).toBeUndefined();
    expect(panel.text).toBe('{}');
    expect(scheduler.takeForDispatch()?.request).toEqual(request(4, true, 'edited source'));
    accept(2);
    accept(3);
    expect(panel.copyPayload).toBeUndefined();
    accept(4);
    expect(panel.copyPayload).toBe(JSON.stringify(parameterDocument, null, 2));
  });

  test('turning source comments off invalidates an in-flight annotated Worker response', () => {
    const scheduler = new CompilerWorkerScheduler();
    const worker = scheduler.createWorker();
    scheduler.markReady(worker);
    const withComments: CompilerWorkerRequest = {
      kind: 'parse',
      revision: 1,
      file: { path: 'main.factorio.ts', text: 'source' },
      ...blueprintExportRequest(false, true),
    };
    const withoutComments: CompilerWorkerRequest = {
      kind: 'parse',
      revision: 2,
      file: { path: 'main.factorio.ts', text: 'source' },
      ...blueprintExportRequest(false, false),
    };
    scheduler.enqueue(withComments);
    scheduler.takeForDispatch();
    scheduler.enqueue(withoutComments);
    let panel = selectBlueprintPanel({
      parameters: false,
      includeSourceComments: false,
      pending: true,
    });
    const oldResponse = scheduler.complete(worker, {
      kind: 'parsed',
      revision: 1,
      result: {} as CompilerWorkerParsedResponse['result'],
    });
    if (oldResponse === 'accepted') {
      panel = selectBlueprintPanel({
        parameters: false,
        includeSourceComments: false,
        exported: {
          ok: true,
          document: {
            blueprint: {
              ...document.blueprint,
              entities: [{ entity_number: 1, player_description: 'stale comment' }],
            },
          },
        },
      });
    }
    expect(panel.state).toBe('pending');
    expect(panel.copyPayload).toBeUndefined();
    expect(scheduler.takeForDispatch()?.request).toEqual(withoutComments);
  });

  test.each(['success', 'failure'] as const)(
    'late clipboard %s cannot mark a new mode/revision copied or failed',
    async (outcome) => {
      let finish!: () => void;
      let fail!: (error: Error) => void;
      const clipboard = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      const captured = { revision: 1, parameters: false, json: 'old JSON' };
      let current: { revision: number; parameters: boolean; json: string | undefined } = captured;
      let label = 'Copy blueprint';
      let resetScheduled = false;
      const completion = clipboard
        .then(() => {
          if (blueprintCopyIsCurrent(captured, current)) label = 'Copied';
        })
        .catch(() => {
          if (blueprintCopyIsCurrent(captured, current)) label = 'Copy failed';
        })
        .finally(() => {
          if (blueprintCopyIsCurrent(captured, current)) resetScheduled = true;
        });
      current = { revision: 2, parameters: true, json: undefined };
      expect(blueprintCopyIsCurrent(captured, current)).toBe(false);
      // Returning to identical bytes and mode still cannot revive the older revision.
      current = { revision: 4, parameters: false, json: 'old JSON' };
      if (outcome === 'success') finish();
      else fail(new Error('clipboard denied'));
      await completion;
      expect(label).toBe('Copy blueprint');
      expect(resetScheduled).toBe(false);
    },
  );
});

describe('blueprint panel browser wiring contract', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

  test('adds a native labelled checkbox default OFF with responsive action wrapping', () => {
    const checkbox = html.match(/<input\b[^>]*id="blueprint-parameters"[^>]*>/)?.[0];
    expect(checkbox).toContain('type="checkbox"');
    expect(checkbox).not.toContain('checked');
    expect(html).toContain('for="blueprint-parameters"');
    expect(html).toContain('Include parameters');
    const commentsCheckbox = html.match(/<input\b[^>]*id="blueprint-source-comments"[^>]*>/)?.[0];
    expect(commentsCheckbox).toContain('type="checkbox"');
    expect(commentsCheckbox).not.toContain('checked');
    expect(html).toContain('for="blueprint-source-comments"');
    expect(html).toContain('Include source comments');
    expect(css.match(/\.blueprint-actions\s*\{([^}]+)\}/)?.[1]).toContain('flex-wrap: wrap');
    expect(css).toContain('.blueprint-parameter-option');
  });

  test('parameter mode recompiles while comment mode refreshes only the current export', () => {
    const handler = main.match(
      /includeNumericParameters\.addEventListener\('change', \(\) => \{([\s\S]*?)\n\}\);/,
    )?.[1];
    expect(handler).toContain('scheduleRender(false)');
    expect(handler).not.toMatch(/setValue|save.*Draft|localStorage|sessionStorage|reload/);
    const commentsHandler = main.match(
      /includeSourceComments\.addEventListener\('change', \(\) => \{([\s\S]*?)\n\}\);/,
    )?.[1];
    expect(commentsHandler).toContain('refreshBlueprintExportPanel()');
    expect(commentsHandler).not.toContain('scheduleRender');
    expect(commentsHandler).not.toMatch(/setValue|save.*Draft|localStorage|sessionStorage|reload/);
    const placementCandidate = main.slice(
      main.indexOf('function compilePlacementCandidate('),
      main.indexOf('function blueprintImportAvailability('),
    );
    expect(placementCandidate).toContain('placementCandidateProjectSnapshot(proposal)');
    expect(placementCandidate).toContain('projectRequest: {');
    expect(placementCandidate).toContain('parameterBinding: true');
    expect(placementCandidate).toContain('parameterOverrides: [...appliedParameterOverrides]');
    expect(placementCandidate).toContain('validateTestGraph: false');
    expect(main).toContain("kind: 'export-blueprint'");
    expect(main).toContain('requested.profileRevision === profileSelectionRevision');
    expect(main).toContain('requested.parameters === includeNumericParameters.checked');
    expect(main).toContain('event.data.revision !== currentRevision');
    const preview = main.slice(
      main.indexOf('function renderSourceProof('),
      main.indexOf('function copyCurrentBlueprint('),
    );
    expect(preview).not.toContain('annotateBlueprintSourceComments');
    const schedule = main.slice(
      main.indexOf('function scheduleRender('),
      main.indexOf('function handleWorkerMessage('),
    );
    expect(schedule.indexOf('renderProofPending()')).toBeLessThan(schedule.indexOf('setTimeout('));
    expect(main).not.toContain('compileSource(');
  });

  test('export errors stay outside editor/compile state and clipboard callbacks guard the captured payload', () => {
    expect(main).toContain('currentParsedBlueprintExport = parsed.blueprintExport');
    expect(main).toContain(
      'setCurrentProjectDiagnostics([...parsed.diagnostics, ...parsed.pipelineDiagnostics], true)',
    );
    expect(main).toContain('function applyCurrentProjectDiagnostics(');
    expect(main).toContain('diagnostic.span.fileId === sourceFileId(sourceEditorPath)');
    expect(main).toContain('diagnostic.span.fileId === sourceFileId(testEditorPath!)');
    expect(main).not.toContain('setDiagnostics(parsed.blueprintExport');
    const renderPanel = main.slice(
      main.indexOf('function renderBlueprintPanel('),
      main.indexOf('function clearCurrentBlueprintExports('),
    );
    expect(renderPanel).toContain('if (view.copyPayload === undefined)');
    expect(renderPanel).toContain('currentBlueprintExchange = undefined');
    expect(renderPanel).toContain('blueprintExchangeEncodingRevision += 1');
    expect(renderPanel).toContain('currentBlueprintJson !== view.copyPayload');
    const copy = main.slice(
      main.indexOf('function copyCurrentBlueprint('),
      main.indexOf('function setTestsWaiting('),
    );
    expect(copy).toContain('blueprintCopyIsCurrent');
    expect(copy.match(/if \(!isCurrentCopy\(\)\) return;/g)).toHaveLength(3);
    expect(copy).toContain('copyText(captured.exchange)');
    expect(main).toContain('encodeBlueprintPanelExchangeString(view.copyPayload)');
    expect(main).toContain("requiredElement<HTMLButtonElement>('#desktop-copy-blueprint')");
    expect(copy).toContain("button.addEventListener('click', copyCurrentBlueprint)");
  });
});

describe('parameter controls browser wiring contract', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('./parameter-panel.ts', import.meta.url), 'utf8');

  test('uses labelled fields, safe descriptor text, unrestricted numbers and wrapping actions', () => {
    expect(html).toContain('aria-labelledby="parameter-panel-title"');
    expect(html).toContain('id="parameter-apply"');
    expect(html).toContain('id="parameter-reset"');
    expect(html).toContain('Recompile source');
    expect(html).toMatch(/id="parameter-panel-status"[^>]*aria-live="polite"/);
    expect(panel).toContain('legend.textContent = parameter.label');
    expect(panel).not.toContain('innerHTML');
    expect(panel).toContain("input.type = 'number'");
    expect(panel).toContain("input.step = 'any'");
    expect(panel).toContain('for (const signalType of signalTypes)');
    expect(panel).toContain('label.append(caption, input)');
    expect(panel).toContain('nameLabel.append(nameCaption, name)');
    expect(panel).toContain('qualityLabel.append(qualityCaption, quality)');
    expect(panel).toContain('source-parameter-${parameter.id}');
    expect(css.match(/\.parameter-panel-actions\s*\{([^}]+)\}/)?.[1]).toContain('flex-wrap: wrap');
    expect(css).toContain('minmax(min(100%, 230px), 1fr)');
  });

  test('binds full snapshots without source execution and invalidates fields before debounce', () => {
    expect(main).toContain('parameterBinding: true');
    expect(main.match(/currentRevision = \+\+operationCounter/g)).toHaveLength(2);
    const submit = main.slice(
      main.indexOf('function submitParameterBinding('),
      main.indexOf('function handleWorkerMessage('),
    );
    expect(submit).toContain('revision: ++operationCounter');
    expect(submit).toContain('sourceRevision !== currentRevision');
    expect(submit).toContain('includeNumericParameters.checked');
    expect(submit).toContain('enqueueBinding(request)');
    expect(submit).toContain('renderProofPending(false)');
    expect(submit).toContain('submitParameterBinding([])');
    expect(submit).not.toMatch(
      /\brender\(|\bscheduleRender\(|startCompilerWorker\(|ensureCompilerWorker\(/,
    );
    const schedule = main.slice(
      main.indexOf('function scheduleRender('),
      main.indexOf("includeNumericParameters.addEventListener('change'"),
    );
    expect(schedule.indexOf('parameterPanel.setParameters(undefined)')).toBeGreaterThan(-1);
    expect(schedule.indexOf('parameterPanel.setParameters(undefined)')).toBeLessThan(
      schedule.indexOf('setTimeout('),
    );
    const pending = panel.slice(panel.indexOf('setPending('), panel.indexOf('setStatus('));
    expect(pending).not.toContain('#available = false');
  });

  test('publishes matching bound pairs after preview and preserves original generated JavaScript', () => {
    const branch = main.slice(
      main.indexOf("if (event.data.kind === 'bound')"),
      main.indexOf('if (event.data.revision !== currentRevision)'),
    );
    expect(branch).toContain('event.data.sourceRevision !== currentRevision');
    expect(branch.replace(/\s+/g, ' ')).toContain('bound.plan, bound.resolvedCircuit');
    expect(branch.indexOf('renderSourceProof(')).toBeLessThan(
      branch.indexOf('currentPlan = bound.plan'),
    );
    expect(branch).toContain('renderSourceProof(');
    expect(branch).toContain('refreshBlueprintExportPanel()');
    expect(branch).toContain('true,');
    expect(branch).toContain('scheduleTestRender()');
    expect(branch).toContain('renderProofError(message)');
    expect(branch).toContain('sourcePipelineDiagnostics');
    expect(branch).not.toContain('result.textContent');
    expect(branch).not.toContain('scheduleRender(');
  });

  test.each(['success', 'failure'] as const)(
    'late clipboard %s cannot revive after Reset restores identical JSON in the same source revision',
    async (outcome) => {
      let finish!: () => void;
      let fail!: () => void;
      const clipboard = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = () => reject(new Error('clipboard denied'));
      });
      const captured = { revision: 100, parameters: false, json: 'original JSON' };
      const capturedOperation = 100;
      let operationCounter = 100;
      let current: { revision: number; parameters: boolean; json: string | undefined } = captured;
      const isCurrentCopy = () =>
        capturedOperation === operationCounter && blueprintCopyIsCurrent(captured, current);
      let label = 'Copy blueprint';
      let resetScheduled = false;
      const completion = clipboard
        .then(() => {
          if (isCurrentCopy()) label = 'Copied';
        })
        .catch(() => {
          if (isCurrentCopy()) label = 'Copy failed';
        })
        .finally(() => {
          if (isCurrentCopy()) resetScheduled = true;
        });
      operationCounter += 1;
      current = { ...captured, json: undefined };
      expect(isCurrentCopy()).toBe(false);
      operationCounter += 1;
      current = { ...captured };
      expect(blueprintCopyIsCurrent(captured, current)).toBe(true);
      expect(isCurrentCopy()).toBe(false);
      if (outcome === 'success') finish();
      else fail();
      await completion;
      expect(label).toBe('Copy blueprint');
      expect(resetScheduled).toBe(false);
      expect(main).toContain('capturedOperation === operationCounter');
    },
  );
});
