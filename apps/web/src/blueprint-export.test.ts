import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  decodeBlueprintExchange,
  encodeBlueprintExchange,
  DEFAULT_BLUEPRINT_CODEC_LIMITS,
} from '@comblang/blueprint';
import { parseLosslessJson, stringifyLosslessJson } from '@comblang/blueprint/document';
import {
  createTrustedEntityReplayContext,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler';
import type { EntityProfile } from '@comblang/compiler/entity';
import { entityReplayContextTransport } from '@comblang/compiler/entity-replay-context';
import {
  generateBlueprintJson,
  generateBlueprintJsonProjection,
  type BlueprintPresentationSidecar,
  type FactorioBlueprintJson,
} from '@comblang/compiler/blueprint-json';
import type { CircuitProducerNode } from '@comblang/compiler/ir';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import { executeResolvedDirectPlan } from '@comblang/runtime';
import { EntityProvisioningService } from '@comblang/runtime/entity-provisioning';
import { entityPrototypeResolverFromProvider } from '@comblang/runtime/entity-registry';
import * as sourceApi from '@comblang/runtime/source-compilation';
import { sourceFileId, sourceSpan, type Diagnostic } from '@comblang/shared';
import { signal } from '@comblang/factorio';
import { emitNativeBlueprintJson } from '../../../packages/compiler/src/native-blueprint-emitter.js';
import { compileSource } from './compile-source.js';
import { CompilerWorkerRuntime } from './compiler-worker-request.js';
import {
  annotateBlueprintSourceComments,
  exportConcreteBlueprintWithSourceComments,
  readBlueprintExportOptions,
} from './blueprint-export.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { blueprintJsonForArtifact } from './blueprint-demo.js';
import { selectBlueprintPanel } from './blueprint-panel.js';
import { run } from '../../cli/src/main.js';
import {
  extractEngineQualityMarkers,
  extractNativeParameterMatrixRows,
  nativeParameterMatrixConsumerSource,
  nativeParameterMatrixTopology,
  pinnedNativeParameterMatrixHost,
  readNativeParameterMatrixExpectations,
} from './native-parameter-matrix-consumer.test-support.js';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

// Synthetic profiles pin local contracts only, not native game behavior.
async function parameterHost() {
  const families = [
    'constant-combinator',
    'arithmetic-combinator',
    'decider-combinator',
    'selector-combinator',
  ] as const;
  const database = syntheticPrototypeDatabase() as {
    entities: Array<Record<string, unknown>>;
    virtualSignals: Array<Record<string, unknown>>;
  };
  database.virtualSignals.push(
    ...['signal-B', 'signal-C', 'signal-D'].map((name) => ({ key: `virtual:${name}`, name })),
  );
  database.entities.push(
    ...families.map((family) => ({
      key: `entity:${family}`,
      name: family,
      type: family,
      tileWidth: 1,
      tileHeight: 1,
      blueprintEligible: true,
      circuit: {
        read: false,
        enableDisable: false,
        readContents: false,
        setFilters: false,
        setRequests: false,
        setRecipe: false,
        readRecipe: false,
        readFinishedCraft: false,
        outputSignals: false,
      },
    })),
  );
  const { prototypes } = await loadPrototypeDatabase(database);
  const identity = { schemaVersion: prototypes.schemaVersion, identity: prototypes.identity };
  const profiles = families.map((family, index): EntityProfile => ({
    ...structuredClone(syntheticZeroPortEntityProfile),
    prototypeType: family,
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      database: identity,
      prototypeKey: `entity:${family}`,
      profileId: `profile:worker-export-${index}` as EntityProfile['ref']['profileId'],
    },
  }));
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: identity,
    source: 'synthetic',
    evidenceIdentity: 'worker-export-test-evidence',
    policyIdentity: 'worker-export-test-policy',
    profiles,
  });
  return { database, environment: { prototypes, trustedEntityReplayContext } };
}

async function reachHost() {
  const { database, environment } = await parameterHost();
  for (const prototype of database.entities) {
    if (
      prototype.name === 'constant-combinator' ||
      prototype.name === 'arithmetic-combinator' ||
      prototype.name === 'decider-combinator' ||
      prototype.name === 'selector-combinator'
    ) {
      prototype.circuitWireMaxDistance = 9;
    }
  }
  const { prototypes } = await loadPrototypeDatabase(database);
  const provisioned = new EntityProvisioningService().provision(prototypes, {
    evidenceIdentity: 'reach-worker-test-evidence',
    policyIdentity: 'reach-worker-test-policy',
  });
  return {
    environment: {
      ...environment,
      prototypes,
      trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
      entityPrototypeResolver: entityPrototypeResolverFromProvider(prototypes),
    },
  };
}

const mixedSource = `const A = Signal('virtual', 'signal-A');
const first = Param.number('First', 5, { variable: '', formula: ' unknown(x)\\n', dependent: false });
const second = Param.number('Second', 111, { formula: 'x * 2', dependent: true });
const input = new Network(); const output = new Network();
input += CC(1 * A);
output += Selector({ input, operation: 'select', index: second });
output += Constant({ sections: [{ filters: [{ signal: A, value: first }] }] }).at(2, 3, 4);
output += Arithmetic({ left: first, operation: 'add', right: first, output: A });
output += Decider({ condition: (input[A] > first || input[A] == 0) && (input[A] < 19 || input[A] == 5), outputs: [input[A]] });`;

describe('Worker-local owning blueprint projection', () => {
  test('uses exactly one owning compilation before stripping; retains defaults, topology and opaque metadata', async () => {
    const { environment } = await parameterHost();
    const key = '__comblang_worker_native_export_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[key];
    globals[key] = 0;
    try {
      const file = { path: 'mixed.factorio.ts', text: `globalThis.${key} += 1;\n${mixedSource}` };
      const compile = vi.spyOn(sourceApi, 'compileSourceProgram');
      const exportNative = vi.spyOn(sourceApi, 'exportSourceCompilationNativeBlueprintProjection');
      const strip = vi.spyOn(sourceApi, 'sourceCompilationArtifact');
      const result = compileSource(file, environment, [], undefined, { parameters: true });
      expect(compile).toHaveBeenCalledTimes(1);
      expect(globals[key]).toBe(1);
      expect(exportNative.mock.calls[0]?.[0]).toBe(compile.mock.results[0]?.value);
      expect(exportNative.mock.invocationCallOrder[0]!).toBeLessThan(
        strip.mock.invocationCallOrder[0]!,
      );
      expect(exportNative.mock.calls[0]?.[1]).toEqual({
        circuitWireReachProfiles: [],
        label: 'CombLang generated circuit',
        maxDeciderConditionRows: 1024,
      });
      expect(result.pipelineDiagnostics).toEqual([]);
      const exported = result.blueprintExport;
      if (!exported?.ok) throw new Error(JSON.stringify(exported));
      expect(exported.document.blueprint.parameters).toEqual([
        {
          type: 'number',
          number: '5',
          name: 'First',
          variable: '',
          formula: ' unknown(x)\n',
          dependent: false,
        },
        { type: 'number', number: '111', name: 'Second', formula: 'x * 2', dependent: true },
      ]);
      const concrete = generateBlueprintJson(result.resolvedCircuit!.ir);
      expect(exported.document.blueprint.entities).toEqual(concrete.blueprint.entities);
      expect(exported.document.blueprint.wires).toEqual(concrete.blueprint.wires);
      expect(exported.document.blueprint.entities.map((entity) => entity.name)).toEqual([
        'constant-combinator',
        'selector-combinator',
        'constant-combinator',
        'arithmetic-combinator',
        'decider-combinator',
      ]);
      expect(exported.document.blueprint.entities[2]).toMatchObject({
        position: { x: 2, y: 3 },
        direction: 4,
      });
      expect(exported.document).toEqual(
        emitNativeBlueprintJson(exportNative.mock.results[0]?.value.fcir),
      );
      expect(result.plan).toBe(compile.mock.results[0]?.value.plan);
      expect(result.resolvedCircuit).toBe(compile.mock.results[0]?.value.resolvedCircuit);
      const artifact = createSourceCircuitArtifact(result.plan!, result.resolvedCircuit!);
      expect(artifact.blueprint).toEqual(concrete);
      expect(structuredClone(result)).toEqual(result);
      const { blueprintExport: _export, ...transport } = result;
      expect(transport).toEqual(strip.mock.results[0]?.value);
      expect(transport).not.toHaveProperty('parameters');
      expect(transport).not.toHaveProperty('execution');
      expect(transport).not.toHaveProperty('arithmeticTemplates');
      expect(transport.elaborationJavaScript).toBeUndefined();
      expect(
        Object.isFrozen(
          readBlueprintExportOptions({ blueprintExport: { label: 'frozen', parameters: false } }),
        ),
      ).toBe(true);
    } finally {
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  });

  test('Worker source-comment export follows mixed device owners and repeated loop instances', async () => {
    const { environment } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const file = {
      path: 'comments.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(1 * A);
for (const index of [0, 1]) {
  // repeated constant note
  output += Constant({ sections: [{ filters: [{ signal: A, value: index + 1 }] }] }).at(index * 2, 0);
}
// arithmetic note
output += Arithmetic({ left: input[A], operation: 'add', right: 2, output: A });`,
    };
    const request = {
      kind: 'parse' as const,
      revision: 1,
      file,
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };
    const included = await runtime.handle({
      ...request,
      blueprintExport: { includeSourceComments: true },
    });
    expect(included.result.pipelineDiagnostics).toEqual([]);
    const exported = included.result.blueprintExport;
    if (exported?.ok !== true) throw new Error(JSON.stringify(exported));
    const descriptions = exported.document.blueprint.entities
      .filter((entity) => Object.prototype.hasOwnProperty.call(entity, 'player_description'))
      .map((entity) => entity.player_description);
    expect(descriptions).toEqual([
      'repeated constant note',
      'repeated constant note',
      'arithmetic note',
    ]);

    const disabled = await runtime.handle({
      ...request,
      revision: 2,
      blueprintExport: { includeSourceComments: false },
    });
    expect(disabled.result.blueprintExport?.ok).toBe(true);
    if (disabled.result.blueprintExport?.ok !== true) throw new Error('Expected plain export.');
    expect(disabled.result.blueprintExport.document.blueprint.entities).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ player_description: expect.any(String) })]),
    );

    const lossless = parseLosslessJson(JSON.stringify(exported.document));
    const exchange = await encodeBlueprintExchange(lossless);
    const decoded = await decodeBlueprintExchange(exchange);
    expect(JSON.parse(stringifyLosslessJson(decoded!))).toEqual(exported.document);
  });

  test('Worker export returns model reach notes separately from unchanged native JSON', async () => {
    const { environment } = await reachHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const response = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file: {
        path: 'reach-note.factorio.ts',
        text: `const output = new Network();
output += Constant({ sections: [] }).at(0, 0);
output += Constant({ sections: [] }).at(12, 0);`,
      },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
      blueprintExport: { includeSourceComments: true },
    });

    expect(response.result.pipelineDiagnostics).toEqual([]);
    const exported = response.result.blueprintExport;
    if (exported?.ok !== true) throw new Error(JSON.stringify(exported));
    expect(exported.advisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPREACH002',
          severity: 'warning',
          model: 'center-distance-min-endpoint-v1',
          message: expect.stringContaining('above limit 9'),
        }),
        expect.objectContaining({
          code: 'BPREACH004',
          severity: 'warning',
          model: 'center-distance-min-endpoint-v1',
          message: expect.stringContaining('selected automatic contact'),
        }),
      ]),
    );
    expect(exported.document.blueprint.wires).toHaveLength(1);
    expect(JSON.stringify(exported.document)).not.toContain('BPREACH003');
  });

  test('routes reach notes through default, template and bound Worker documents unchanged', async () => {
    const { environment } = await reachHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const file = {
      path: 'reach-paths.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] }).at(0, 0);
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] }).at(0, 0);
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] }).at(12, 0);`,
    };
    const context = entityReplayContextTransport(environment.trustedEntityReplayContext);
    const ordinary = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file,
      parameterBinding: true,
      entityReplayContext: context,
      blueprintExport: { includeCircuitWireReachAdvisories: true },
    });
    expect(ordinary.result.blueprintExport).toBeUndefined();
    expect(ordinary.result.blueprintAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'BPREACH002', networkId: expect.any(String) }),
        expect.objectContaining({ code: 'BPREACH004', networkId: expect.any(String) }),
        expect.objectContaining({
          code: 'BPPLACE001',
          entityNumbers: [expect.any(Number), expect.any(Number)],
        }),
      ]),
    );
    if (ordinary.result.plan === undefined || ordinary.result.resolvedCircuit === undefined) {
      throw new Error('Expected a concrete default circuit.');
    }
    const ordinaryDocument = blueprintJsonForArtifact(
      createSourceCircuitArtifact(ordinary.result.plan, ordinary.result.resolvedCircuit),
    );
    const plainOrdinary = runtime.handleBlueprintExport({
      kind: 'export-blueprint',
      revision: 2,
      sourceRevision: 1,
      blueprintExport: {},
    });
    if (plainOrdinary.result.ok !== true) throw new Error('Expected the plain concrete document.');
    expect(JSON.stringify(ordinaryDocument)).toBe(JSON.stringify(plainOrdinary.result.document));
    const ordinaryPanel = selectBlueprintPanel({
      parameters: false,
      concrete: ordinaryDocument,
      ...(ordinary.result.blueprintAdvisories === undefined
        ? {}
        : { blueprintAdvisories: ordinary.result.blueprintAdvisories }),
    });
    expect(ordinaryPanel.copyPayload).toBe(JSON.stringify(ordinaryDocument, null, 2));
    expect(ordinaryPanel.advisories).toHaveLength(3);

    const template = await runtime.handle({
      kind: 'parse',
      revision: 3,
      file,
      parameterBinding: true,
      entityReplayContext: context,
      blueprintExport: { parameters: true, includeCircuitWireReachAdvisories: true },
    });
    if (template.result.blueprintExport?.ok !== true) {
      throw new Error('Expected a parameterized native document.');
    }
    const plainTemplate = runtime.handleBlueprintExport({
      kind: 'export-blueprint',
      revision: 4,
      sourceRevision: 3,
      blueprintExport: { parameters: true },
    });
    if (plainTemplate.result.ok !== true) throw new Error('Expected the plain template document.');
    expect(JSON.stringify(template.result.blueprintExport.document)).toBe(
      JSON.stringify(plainTemplate.result.document),
    );
    expect(template.result.blueprintExport.advisories).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'BPPLACE001' })]),
    );
    expect(
      selectBlueprintPanel({ parameters: true, exported: template.result.blueprintExport })
        .copyPayload,
    ).toBe(JSON.stringify(template.result.blueprintExport.document, null, 2));

    const token = template.parameterBinding?.ok ? template.parameterBinding.token : undefined;
    if (token === undefined) throw new Error('Expected a bound parameter capture.');
    const bound = runtime.handleBinding({
      kind: 'bind-parameters',
      revision: 5,
      sourceRevision: 3,
      token,
      overrides: [{ id: 0, value: 7 }],
    });
    if (!bound.result.ok) throw new Error('Expected applied parameter values.');
    expect(bound.result.blueprintAdvisories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'BPREACH002' }),
        expect.objectContaining({ code: 'BPREACH004' }),
        expect.objectContaining({ code: 'BPPLACE001' }),
      ]),
    );
    const boundDocument = blueprintJsonForArtifact(
      createSourceCircuitArtifact(bound.result.plan, bound.result.resolvedCircuit),
    );
    const boundPanel = selectBlueprintPanel({
      parameters: false,
      concrete: boundDocument,
      ...(bound.result.blueprintAdvisories === undefined
        ? {}
        : { blueprintAdvisories: bound.result.blueprintAdvisories }),
    });
    expect(boundPanel.copyPayload).toBe(JSON.stringify(boundDocument, null, 2));
    expect(boundPanel.advisories).toHaveLength(3);

    const legacy = await parameterHost();
    const legacyRuntime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...legacy.environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(legacy.environment.prototypes),
      }),
    });
    const legacyResponse = await legacyRuntime.handle({
      kind: 'parse',
      revision: 1,
      file: {
        path: 'legacy-reach.factorio.ts',
        text: `const output = new Network();
output += Constant({ sections: [] }).at(0, 0);
output += Constant({ sections: [] }).at(4, 0);
output += Constant({ sections: [] }).at(8, 0);`,
      },
      entityReplayContext: entityReplayContextTransport(
        legacy.environment.trustedEntityReplayContext,
      ),
      blueprintExport: { includeCircuitWireReachAdvisories: true },
    });
    expect(legacyResponse.result.blueprintAdvisories).toEqual([
      expect.objectContaining({
        code: 'BPREACH003',
        severity: 'note',
        message: expect.stringContaining('has no usable reach data'),
      }),
    ]);
  });

  test('uses selected provider footprints consistently in CLI and web projections', async () => {
    const database = syntheticPrototypeDatabase() as {
      entities: Array<Record<string, unknown>>;
    };
    const noCircuitCapabilities = {
      read: false,
      enableDisable: false,
      readContents: false,
      setFilters: false,
      setRequests: false,
      setRecipe: false,
      readRecipe: false,
      readFinishedCraft: false,
      outputSignals: false,
    };
    database.entities.push(
      {
        key: 'entity:constant-combinator',
        name: 'constant-combinator',
        type: 'constant-combinator',
        blueprintEligible: true,
        tileWidth: 1,
        tileHeight: 1,
        circuit: noCircuitCapabilities,
      },
      {
        key: 'entity:big-machine',
        name: 'big-machine',
        type: 'assembling-machine',
        blueprintEligible: true,
        tileWidth: 3,
        tileHeight: 2,
        circuit: noCircuitCapabilities,
      },
      {
        key: 'entity:old-machine',
        name: 'old-machine',
        type: 'assembling-machine',
        blueprintEligible: true,
        circuit: noCircuitCapabilities,
      },
    );
    const { prototypes } = await loadPrototypeDatabase(database);
    const provisioned = new EntityProvisioningService().provision(prototypes, {
      evidenceIdentity: 'web-cli-footprint-evidence',
      policyIdentity: 'web-cli-footprint-policy',
    });
    const environment = {
      prototypes,
      trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
      entityPrototypeResolver: provisioned.entityPrototypeResolver,
    };
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => environment,
    });
    const file = {
      path: 'profiled-footprint.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const machine = Entity('big-machine').at(0.5, 0.5);
const legacy = Entity('old-machine').at(4, 0.5);
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });`,
    };
    const directory = await mkdtemp(join(tmpdir(), 'comblang-footprint-parity-'));
    directories.push(directory);
    const cliSource = join(directory, file.path);
    const overridesPath = join(directory, 'overrides.json');
    await writeFile(cliSource, file.text);
    await writeFile(overridesPath, JSON.stringify([{ id: 0, value: 7 }]));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const cliDocument = async (args: readonly string[]) => {
      log.mockClear();
      expect(await run([...args, cliSource], environment)).toBe(0);
      return JSON.parse(String(log.mock.calls.at(-1)?.[0])).document as FactorioBlueprintJson;
    };
    const positions = (document: FactorioBlueprintJson) =>
      document.blueprint.entities.map(({ name, position }) => ({ name, position }));
    const parsed = await runtime.handle({
      kind: 'parse',
      revision: 1,
      file,
      parameterBinding: true,
      entityReplayContext: entityReplayContextTransport(provisioned.trustedEntityReplayContext),
      blueprintExport: { parameters: true },
    });
    if (
      parsed.result.plan === undefined ||
      parsed.result.resolvedCircuit === undefined ||
      parsed.blueprintProjection === undefined ||
      parsed.result.blueprintExport?.ok !== true
    ) {
      throw new Error('Expected the Worker to return concrete and template projections.');
    }
    const webPreview = createSourceCircuitArtifact(
      parsed.result.plan,
      parsed.result.resolvedCircuit,
      parsed.blueprintProjection,
    ).blueprint;
    expect(positions(webPreview)).toEqual(
      positions(await cliDocument(['blueprint', 'export', '--json'])),
    );
    expect(
      positions(webPreview).find(({ name }) => name === 'constant-combinator')?.position,
    ).toEqual({ x: 0.5, y: 2.5 });
    expect(positions(webPreview).find(({ name }) => name === 'big-machine')?.position).toEqual({
      x: 0.5,
      y: 0.5,
    });

    const template = parsed.result.blueprintExport.document;
    expect(positions(template)).toEqual(
      positions(await cliDocument(['blueprint', 'export', '--json', '--parameters'])),
    );
    const binding = parsed.parameterBinding;
    if (binding?.ok !== true || binding.token === undefined) {
      throw new Error('Expected a retained Worker binding token.');
    }
    const bound = runtime.handleBinding({
      kind: 'bind-parameters',
      revision: 2,
      sourceRevision: parsed.revision,
      token: binding.token,
      overrides: [{ id: 0, value: 7 }],
    });
    if (!bound.result.ok || bound.result.blueprintProjection === undefined) {
      throw new Error('Expected a concrete bound Worker projection.');
    }
    const boundPreview = createSourceCircuitArtifact(
      bound.result.plan,
      bound.result.resolvedCircuit,
      bound.result.blueprintProjection,
    ).blueprint;
    expect(positions(boundPreview)).toEqual(
      positions(await cliDocument(['blueprint', 'export', '--json', '--overrides', overridesPath])),
    );
  });

  test('parameterized Worker comments retain native parameter rows, configuration and wiring', async () => {
    const { environment } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const file = {
      path: 'parameter-comments.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
input += CC(1 * A);
// constant note
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });
// arithmetic note
output += Arithmetic({ left: input[A], operation: 'add', right: amount, output: A });`,
    };
    const request = {
      kind: 'parse' as const,
      revision: 10,
      file,
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };
    const [annotated, plain] = await Promise.all([
      runtime.handle({
        ...request,
        blueprintExport: { parameters: true, includeSourceComments: true },
      }),
      runtime.handle({
        ...request,
        revision: 11,
        blueprintExport: { parameters: true, includeSourceComments: false },
      }),
    ]);
    expect(annotated.result.pipelineDiagnostics).toEqual([]);
    expect(annotated.result.blueprintExport?.ok).toBe(true);
    expect(plain.result.blueprintExport?.ok).toBe(true);
    if (
      annotated.result.blueprintExport?.ok !== true ||
      plain.result.blueprintExport?.ok !== true
    ) {
      throw new Error('Parameterized Worker export failed.');
    }
    const annotatedBlueprint = annotated.result.blueprintExport.document.blueprint;
    const plainBlueprint = plain.result.blueprintExport.document.blueprint;
    expect(annotatedBlueprint.parameters).toEqual(plainBlueprint.parameters);
    expect(annotatedBlueprint.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount' },
    ]);
    expect(annotatedBlueprint.wires).toEqual(plainBlueprint.wires);
    expect(
      annotatedBlueprint.entities.map(({ player_description: _description, ...entity }) => entity),
    ).toEqual(plainBlueprint.entities);
    expect(
      annotatedBlueprint.entities
        .filter((entity) => 'player_description' in entity)
        .map((entity) => entity.player_description),
    ).toEqual(['constant note', 'arithmetic note']);
  });

  test('export-only comment requests reuse the owning compilation and keep parameter binding alive', async () => {
    const { environment } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const parsed = await runtime.handle({
      kind: 'parse',
      revision: 41,
      file: {
        path: 'export-only-comments.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const output = new Network();
// retained export note
output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });`,
      },
      parameterBinding: true,
      blueprintExport: { parameters: true },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    });
    expect(parsed.result.blueprintExport?.ok).toBe(true);
    expect(
      parsed.result.blueprintExport?.ok &&
        parsed.result.blueprintExport.document.blueprint.entities,
    ).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ player_description: expect.any(String) })]),
    );
    const binding = parsed.parameterBinding;
    if (binding?.ok !== true || binding.token === undefined) {
      throw new Error('Expected the parameter binding capture to remain available.');
    }

    const exported = runtime.handleBlueprintExport({
      kind: 'export-blueprint',
      revision: 42,
      sourceRevision: parsed.revision,
      blueprintExport: { parameters: true, includeSourceComments: true },
    });
    expect(structuredClone(exported)).toEqual(exported);
    expect(exported).toMatchObject({
      kind: 'blueprint-exported',
      revision: 42,
      sourceRevision: 41,
      result: {
        ok: true,
        document: {
          blueprint: {
            parameters: [{ type: 'number', number: '5', name: 'Amount' }],
            entities: [expect.objectContaining({ player_description: 'retained export note' })],
          },
        },
      },
    });
    if (exported.result.ok !== true) throw new Error('Expected the export-only payload.');
    const exchange = await encodeBlueprintExchange(
      parseLosslessJson(JSON.stringify(exported.result.document)),
    );
    const decoded = await decodeBlueprintExchange(exchange);
    expect(JSON.parse(stringifyLosslessJson(decoded!))).toEqual(exported.result.document);

    const bound = runtime.handleBinding({
      kind: 'bind-parameters',
      revision: 43,
      sourceRevision: parsed.revision,
      token: binding.token,
      overrides: [{ id: 0, value: 9 }],
    });
    expect(bound.result.ok).toBe(true);
  });

  test('stale export-only requests fail without replacing the retained compilation', async () => {
    const runtime = new CompilerWorkerRuntime();
    await runtime.handle({
      kind: 'parse',
      revision: 51,
      file: { path: 'stale-export.factorio.ts', text: 'const output = new Network();' },
      blueprintExport: {},
    });
    const stale = runtime.handleBlueprintExport({
      kind: 'export-blueprint',
      revision: 52,
      sourceRevision: 50,
      blueprintExport: { includeSourceComments: true },
    });
    expect(stale).toMatchObject({
      kind: 'blueprint-exported',
      sourceRevision: 50,
      result: { ok: false, diagnostics: [{ code: 'WP1009' }] },
    });
    const current = runtime.handleBlueprintExport({
      kind: 'export-blueprint',
      revision: 53,
      sourceRevision: 51,
      blueprintExport: {},
    });
    expect(current.result.ok).toBe(true);
  });

  test('oversized bound comments fail only as an isolated concrete export', () => {
    const path = 'oversized-bound-comment.factorio.ts';
    const statement = 'output += Constant()';
    const text = `// ${'x'.repeat(DEFAULT_BLUEPRINT_CODEC_LIMITS.maxStringBytes + 1)}\n${statement};`;
    const fileId = sourceFileId(path);
    const producer = {
      id: 'producer-1',
      kind: 'constant',
      provenance: {
        source: sourceSpan(
          fileId,
          text.indexOf(statement),
          text.indexOf(statement) + statement.length,
        ),
        instancePath: [],
        expansionStack: [],
      },
    } as unknown as CircuitProducerNode;
    const presentation = {
      entities: [{ entityNumber: 1, owners: [{ kind: 'producer', producerId: 'producer-1' }] }],
      contacts: [],
      wires: [],
    } as unknown as BlueprintPresentationSidecar;
    const document: FactorioBlueprintJson = {
      blueprint: {
        item: 'blueprint',
        label: 'bound',
        version: 0,
        icons: [],
        entities: [{ entity_number: 1 }],
        wires: [],
      },
    };
    const before = structuredClone(document);

    const result = exportConcreteBlueprintWithSourceComments(
      document,
      presentation,
      [producer],
      { path, text },
      fileId,
    );

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          message: expect.stringContaining('player_description'),
        },
      ],
    });
    expect(document).toEqual(before);
  });

  test('preflights escaped comments repeated across loop instances before annotated JSON stringify', () => {
    const path = 'repeated-large-loop-comment.factorio.ts';
    const statement = 'Constant()';
    const text = `// ${'\u0000'.repeat(850_000)}\nconst output = ${statement};\n`;
    const fileId = sourceFileId(path);
    const start = text.indexOf(statement);
    const source = sourceSpan(fileId, start, start + statement.length);
    const producers = Array.from({ length: 5 }, (_, index) => ({
      id: `producer-${index}`,
      kind: 'constant',
      provenance: { source, instancePath: [String(index)], expansionStack: [] },
    })) as unknown as CircuitProducerNode[];
    const presentation = {
      entities: producers.map((producer, index) => ({
        entityNumber: index + 1,
        owners: [{ kind: 'producer', producerId: String(producer.id) }],
      })),
      contacts: [],
      wires: [],
    } as unknown as BlueprintPresentationSidecar;
    const document: FactorioBlueprintJson = {
      blueprint: {
        item: 'blueprint',
        label: 'repeated comments',
        version: 0,
        icons: [],
        entities: producers.map((_, index) => ({ entity_number: index + 1 })),
        wires: [],
      },
    };
    const stringify = vi.spyOn(JSON, 'stringify');

    const result = exportConcreteBlueprintWithSourceComments(
      document,
      presentation,
      producers,
      { path, text },
      fileId,
    );

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ severity: 'error', message: expect.stringContaining('JSON document limit') }],
    });
    expect(
      stringify.mock.calls.some(([value]) => {
        if (typeof value !== 'object' || value === null) return false;
        const candidate = value as FactorioBlueprintJson;
        return candidate.blueprint?.entities?.some((entity) =>
          Object.prototype.hasOwnProperty.call(entity, 'player_description'),
        );
      }),
    ).toBe(false);
    expect(document.blueprint.entities).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ player_description: expect.any(String) })]),
    );
  });

  test('allows repeated escaped and Unicode comments within the aggregate codec budget', () => {
    const path = 'repeated-small-loop-comment.factorio.ts';
    const statement = 'Constant()';
    const text = `// sends \"ready\" \\\\ café\nconst output = ${statement};\n`;
    const fileId = sourceFileId(path);
    const start = text.indexOf(statement);
    const source = sourceSpan(fileId, start, start + statement.length);
    const producers = Array.from({ length: 2 }, (_, index) => ({
      id: `producer-${index}`,
      kind: 'constant',
      provenance: { source, instancePath: [String(index)], expansionStack: [] },
    })) as unknown as CircuitProducerNode[];
    const presentation = {
      entities: producers.map((producer, index) => ({
        entityNumber: index + 1,
        owners: [{ kind: 'producer', producerId: String(producer.id) }],
      })),
      contacts: [],
      wires: [],
    } as unknown as BlueprintPresentationSidecar;
    const document: FactorioBlueprintJson = {
      blueprint: {
        item: 'blueprint',
        label: 'repeated comments',
        version: 0,
        icons: [],
        entities: producers.map((_, index) => ({ entity_number: index + 1 })),
        wires: [],
      },
    };

    const result = exportConcreteBlueprintWithSourceComments(
      document,
      presentation,
      producers,
      { path, text },
      fileId,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.document.blueprint.entities.map((entity) => entity.player_description)).toEqual([
      'sends "ready" \\\\ café',
      'sends "ready" \\\\ café',
    ]);
    expect(() =>
      stringifyLosslessJson(parseLosslessJson(JSON.stringify(result.document))),
    ).not.toThrow();
  });

  test('an explicit native description wins over an inferred source comment', async () => {
    const { environment } = await parameterHost();
    const file = {
      path: 'explicit-description.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const output = new Network();
// inferred note
output += Constant({ sections: [{ filters: [{ signal: A, value: 5 }] }] });`,
    };
    const compilation = compileSource(file, environment);
    expect(compilation.resolvedCircuit).toBeDefined();
    const projection = generateBlueprintJsonProjection(compilation.resolvedCircuit!.ir);
    const document = {
      blueprint: {
        ...projection.blueprint.blueprint,
        entities: projection.blueprint.blueprint.entities.map((entity) => ({
          ...entity,
          player_description: 'manual description',
        })),
      },
    };
    const annotated = annotateBlueprintSourceComments(
      document,
      projection.presentation,
      compilation.resolvedCircuit!.ir.producers,
      file,
      compilation.fileId,
    );
    expect(annotated.blueprint.entities[0]?.player_description).toBe('manual description');
  });

  test('Worker opt-in exports Constant Signal placeholders while ordinary requests keep concrete defaults', async () => {
    const { environment } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const file = {
      path: 'constant-signal-worker.factorio.ts',
      text: `const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: channel, value: 5 },
  { signal: Signal('virtual', 'signal-C'), value: 13 },
  { signal: Signal('item', 'iron-plate'), value: 7 },
] }] });`,
    };
    const request = {
      kind: 'parse' as const,
      revision: 60,
      file,
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };
    const exported = await runtime.handle({ ...request, blueprintExport: { parameters: true } });
    expect(exported.result.pipelineDiagnostics).toEqual([]);
    expect(exported.result.blueprintExport?.ok).toBe(true);
    if (!exported.result.blueprintExport?.ok) throw new Error('Worker Signal export failed.');
    expect(exported.result.blueprintExport.document.blueprint.parameters).toEqual([
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(exported.result.blueprintExport.document.blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: {
          sections: [
            {
              filters: [
                { name: 'parameter-0', count: 5 },
                { type: 'virtual', name: 'signal-C', count: 13 },
                { name: 'iron-plate', count: 7 },
              ],
            },
          ],
        },
      },
    });
    const concrete = await runtime.handle({
      ...request,
      revision: 61,
      blueprintExport: { parameters: false },
    });
    expect(concrete.result.blueprintExport?.ok).toBe(true);
    if (!concrete.result.blueprintExport?.ok) throw new Error('Concrete Worker export failed.');
    expect(concrete.result.blueprintExport.document.blueprint).not.toHaveProperty('parameters');
    expect(concrete.result.blueprintExport.document.blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: {
          sections: [
            {
              filters: [
                { type: 'virtual', name: 'signal-A', count: 5 },
                { type: 'virtual', name: 'signal-C', count: 13 },
                { name: 'iron-plate', count: 7 },
              ],
            },
          ],
        },
      },
    });
    expect(concrete.result).not.toHaveProperty('parameters');
  });

  test('Worker native projection composes automatic numbers with required Constant Signals', async () => {
    const { environment } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const request = {
      kind: 'parse' as const,
      revision: 62,
      file: {
        path: 'automatic-number-signal-worker.factorio.ts',
        text: `const amount = Param.number('Amount');
const channel = Param.signal('Channel');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: amount }] }] });`,
      },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };

    const native = await runtime.handle({ ...request, blueprintExport: { parameters: true } });
    expect(native.result.pipelineDiagnostics).toEqual([]);
    expect(native.result.requiredParameterIds).toEqual([1]);
    expect(native.result.plan).toBeUndefined();
    expect(native.result.resolvedCircuit).toBeUndefined();
    expect(native.result).not.toHaveProperty('execution');
    expect(native.result.blueprintExport?.ok).toBe(true);
    if (!native.result.blueprintExport?.ok) throw new Error('Composed Worker export failed.');
    expect(native.result.blueprintExport.document.blueprint.parameters).toEqual([
      { type: 'number', number: '2', name: 'Amount' },
      {
        type: 'id',
        id: 'parameter-0',
        name: 'Channel',
        'quality-condition': { quality: 'normal', comparator: '=' },
      },
    ]);
    expect(native.result.blueprintExport.document.blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: {
          sections: [{ filters: [{ name: 'parameter-0', count: 2 }] }],
        },
      },
    });

    const concrete = await runtime.handle({
      ...request,
      revision: 63,
      blueprintExport: { parameters: false },
    });
    expect(concrete.result.pipelineDiagnostics).toEqual([]);
    expect(concrete.result.blueprintExport).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: 'BP1001',
          message: expect.stringContaining('Compilation did not produce a resolved circuit'),
        },
      ],
    });
  });

  test.each([
    [
      "const amount = Param.number('Unused', 5);",
      'Constant({ sections: [{ filters: [{ signal: A, value: 3 }] }] })',
      '$.parameters[0]',
    ],
    [
      "const amount = Param.number('Large', 2147483648);",
      'Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] })',
      '$.parameters[0].defaultValue',
    ],
    [
      "const amount = Param.number('First', 5); const other = Param.number('Second', 5);",
      "Arithmetic({ left: amount, operation: 'add', right: other, output: A })",
      '$.parameters[1].defaultValue',
    ],
  ])(
    'native rejection keeps compilation and strict replay usable: %s',
    async (declaration, device, path) => {
      const { environment } = await parameterHost();
      const file = {
        path: 'native-rejection.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');\n${declaration}\nconst output = new Network(); output += ${device};`,
      };
      const result = compileSource(file, environment, [], undefined, { parameters: true });
      expect(result.pipelineDiagnostics).toEqual([]);
      expect(result.blueprintExport).toMatchObject({
        ok: false,
        diagnostics: [
          {
            code: 'CP1002',
            severity: 'error',
            message: expect.stringContaining(path),
            span: { fileId: result.fileId },
          },
        ],
      });
      expect(result.blueprintExport).not.toHaveProperty('document');
      if (result.blueprintExport?.ok === false) {
        const span = result.blueprintExport.diagnostics[0]!.span!;
        expect(file.text.slice(span.start, span.end)).toContain('Param.');
        expect(result.blueprintExport.diagnostics[0]).not.toHaveProperty('path');
      }
      const replay = executeResolvedDirectPlan(result.plan!, result.resolvedCircuit!);
      expect(() => replay.circuit.createSimulation().step()).not.toThrow();
      expect(structuredClone(result)).toEqual(result);
      const defaults = compileSource(file, environment, [], undefined, {});
      expect(defaults.blueprintExport?.ok).toBe(true);
      if (defaults.blueprintExport?.ok)
        expect(defaults.blueprintExport.document.blueprint).not.toHaveProperty('parameters');
      expect(defaults.plan).toEqual(result.plan);
      expect(defaults.resolvedCircuit).toEqual(result.resolvedCircuit);
    },
  );

  test('row expansion failures remain separate; successful concrete simulation still reads defaults', async () => {
    const { environment } = await parameterHost();
    const condition = Array.from(
      { length: 11 },
      (_, index) => `(input[A] > ${index} || input[A] < ${index + 20})`,
    ).join(' && ');
    const result = compileSource(
      {
        path: 'expanded.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const input = new Network(); const output = new Network();
input += CC(1 * A); output += Decider({ condition: ${condition}, outputs: [input[A]] });`,
      },
      environment,
      [],
      undefined,
      {},
    );
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.blueprintExport).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'BP1001', span: expect.any(Object) }],
    });
    expect(() =>
      executeResolvedDirectPlan(result.plan!, result.resolvedCircuit!)
        .circuit.createSimulation()
        .step(),
    ).not.toThrow();
    const defaults = compileSource(
      {
        path: 'defaults.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { formula: '999', dependent: true });
const output = new Network(); output += Constant({ sections: [{ filters: [{ signal: A, value: amount }] }] });`,
      },
      environment,
      [],
      undefined,
      { parameters: true },
    );
    const replay = executeResolvedDirectPlan(defaults.plan!, defaults.resolvedCircuit!);
    expect(
      replay.circuit
        .createSimulation()
        .step()
        .read(replay.network('output').id)
        .get(signal('virtual', 'signal-A')),
    ).toBe(5);
  });

  test('compile and preflight failures reuse errors without projecting or erasing warnings/related spans', () => {
    const id = sourceFileId('error.factorio.ts');
    const warning: Diagnostic = {
      code: 'ENV_WARNING',
      severity: 'warning',
      message: 'Warning retained.',
    };
    const error: Diagnostic = {
      code: 'ENV_ERROR',
      severity: 'error',
      message: 'Error retained.',
      span: sourceSpan(id, 0, 1),
      related: [{ message: 'Origin.', span: sourceSpan(id, 2, 3) }],
    };
    const native = vi.spyOn(sourceApi, 'exportSourceCompilationNativeBlueprintProjection');
    const file = { path: 'error.factorio.ts', text: "throw new Error('must not execute');" };
    const preflight = compileSource(file, {}, [warning, error], undefined, {});
    expect(preflight.pipelineDiagnostics).toEqual([warning, error]);
    expect(preflight.blueprintExport).toEqual({ ok: false, diagnostics: [error] });
    const compileFailure = compileSource({ ...file, text: 'const ANY = 5;' }, {}, [], undefined, {
      parameters: true,
    });
    expect(compileFailure.blueprintExport).toEqual({
      ok: false,
      diagnostics: compileFailure.pipelineDiagnostics,
    });
    expect(native).not.toHaveBeenCalled();
    const success = compileSource(
      { path: 'warning.ts', text: 'const output = CC();' },
      {},
      [warning],
      undefined,
      {},
    );
    expect(success.blueprintExport?.ok).toBe(true);
    expect(success.pipelineDiagnostics).toContainEqual(warning);
    expect(success.pipelineDiagnostics).toContainEqual(
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    );
  });

  test('forwards host authority and cache data while keeping independent source captures and progress', async () => {
    const { environment, database } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const file = { path: 'independent.factorio.ts', text: mixedSource };
    const stages: string[] = [];
    const request = {
      kind: 'parse' as const,
      revision: 21,
      file,
      blueprintExport: { parameters: true, label: 'Worker label' },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };
    const first = await runtime.handle(structuredClone(request), (stage) => stages.push(stage));
    expect(first.result.blueprintExport?.ok).toBe(true);
    expect(stages).toEqual(['receive', 'parse', 'semantic', 'transform', 'execute', 'lower']);
    expect(first.result.blueprintExport).toMatchObject({
      document: { blueprint: { label: 'Worker label' } },
    });
    const second = await runtime.handle({ ...request, revision: 22 });
    expect(second.result.blueprintExport).toEqual(first.result.blueprintExport);
    expect(second.result).not.toBe(first.result);
    expect(second.result.plan).not.toBe(first.result.plan);
    const loaded = await runtime.handle({
      ...request,
      revision: 23,
      prototypeProfile: { source: JSON.stringify(database) },
    });
    expect(loaded.result.blueprintExport).toEqual(first.result.blueprintExport);
    const cached = await runtime.handle({
      ...request,
      revision: 24,
      prototypeProfile: { identity: loaded.prototypeEnvironment!.identity },
    });
    expect(cached.result.blueprintExport).toEqual(first.result.blueprintExport);
    expect(cached.revision).toBe(24);
    expect(structuredClone(cached)).toEqual(cached);
    const checkData = (value: unknown): void => {
      if (value === null || typeof value !== 'object') {
        expect(typeof value).not.toBe('function');
        return;
      }
      expect(Reflect.ownKeys(value).every((key) => typeof key === 'string')).toBe(true);
      for (const key of [
        'execution',
        'trustedEntityReplayContext',
        'entityPrototypeResolver',
        'arithmeticTemplates',
        'session',
        'registration',
      ])
        expect(value).not.toHaveProperty(key);
      for (const child of Object.values(value)) checkData(child);
    };
    checkData(cached);
  });

  test.each([
    [{ prototypeProfile: { source: '{' } }, 'PT1006'],
    [{ prototypeProfile: { identity: 'missing' } }, 'WP1002'],
    [{ diagnosticPolicy: { levels: { error: false } } }, 'WP1004'],
    [{ entityReplayContext: { protocolVersion: 0 } }, 'ER1000'],
  ])(
    'requested export on preflight failure preserves $1 and never projects',
    async (input, code) => {
      const native = vi.spyOn(sourceApi, 'exportSourceCompilationNativeBlueprintProjection');
      const result = (
        await new CompilerWorkerRuntime().handle({
          kind: 'parse',
          revision: 44,
          file: { path: 'preflight.factorio.ts', text: "throw new Error('must not execute');" },
          blueprintExport: { parameters: true },
          ...input,
        } as never)
      ).result;
      expect(result.pipelineDiagnostics).toEqual([expect.objectContaining({ code })]);
      expect(result.blueprintExport).toEqual({
        ok: false,
        diagnostics: result.pipelineDiagnostics,
      });
      expect(result.plan).toBeUndefined();
      expect(native).not.toHaveBeenCalled();
    },
  );

  test('builtin asset and warm cached provider export numeric metadata without external fetch', async () => {
    const source = await readFile(
      new URL('../../../packages/prototypes/generated/space-age-2.1.24.json', import.meta.url),
      'utf8',
    );
    const assetManifest = await readFile(
      new URL(
        '../../../packages/prototypes/generated/space-age-2.1.24.json.manifest.json',
        import.meta.url,
      ),
      'utf8',
    );
    const runtime = new CompilerWorkerRuntime();
    const request = {
      kind: 'parse' as const,
      revision: 30,
      file: { path: 'builtin-export.factorio.ts', text: mixedSource },
      blueprintExport: { parameters: true },
    };
    const first = await runtime.handle({
      ...request,
      prototypeProfile: { kind: 'builtin', source, assetManifest },
    });
    expect(first.result.pipelineDiagnostics).toEqual([]);
    expect(first.result.blueprintExport?.ok).toBe(true);
    const warm = await runtime.handle({
      ...request,
      revision: 31,
      prototypeProfile: { kind: 'builtin', identity: first.prototypeEnvironment!.identity },
    });
    expect(warm.result.blueprintExport).toEqual(first.result.blueprintExport);
    expect(structuredClone(warm)).toEqual(warm);
    const missing = await new CompilerWorkerRuntime().handle({
      ...request,
      prototypeProfile: { identity: first.prototypeEnvironment!.identity },
    });
    expect(missing.result.blueprintExport).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'WP1002' }],
    });
  });

  test('Worker profile and profile-free native failures are not mislabeled as profile failures', async () => {
    const { environment, database } = await parameterHost();
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const request = {
      kind: 'parse' as const,
      revision: 45,
      blueprintExport: { parameters: true },
      file: {
        path: 'worker-rejected.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel', A);
const extra = Entity('constant-combinator');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
void extra;`,
      },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
    };
    for (const extra of [
      {},
      { prototypeProfile: { source: JSON.stringify(database) } },
      { prototypeProfile: { identity: environment.prototypes.identity } },
    ]) {
      const response = await runtime.handle({ ...request, ...extra });
      expect(response.result.pipelineDiagnostics).toEqual([]);
      expect(response.result.blueprintExport).toMatchObject({
        ok: false,
        diagnostics: [
          {
            code: 'CP1002',
            message: expect.stringContaining('$.parameters[0]'),
            span: expect.any(Object),
          },
        ],
      });
      expect(response.result.blueprintExport).not.toHaveProperty('document');
      expect(() =>
        executeResolvedDirectPlan(response.result.plan!, response.result.resolvedCircuit!),
      ).not.toThrow();
      expect(structuredClone(response)).toEqual(response);
    }
  });

  test('export diagnostics retain related information and semantic path without touching compilation errors', async () => {
    const { environment } = await parameterHost();
    const span = sourceSpan(sourceFileId('related.factorio.ts'), 0, 4);
    const related = [{ message: 'Original declaration.', span }];
    vi.spyOn(sourceApi, 'exportSourceCompilationNativeBlueprintProjection').mockImplementation(
      () => {
        throw Object.assign(new Error('Rejected native field.'), {
          code: 'CP1002',
          path: '$.parameters[0]',
          span,
          related,
        });
      },
    );
    const result = compileSource(
      { path: 'related.factorio.ts', text: mixedSource },
      environment,
      [],
      undefined,
      { parameters: true },
    );
    expect(result.pipelineDiagnostics).toEqual([]);
    expect(result.blueprintExport).toEqual({
      ok: false,
      diagnostics: [
        {
          code: 'CP1002',
          severity: 'error',
          message: '$.parameters[0]: Rejected native field.',
          span,
          related,
        },
      ],
    });
    expect(structuredClone(result)).toEqual(result);
  });

  test('numeric Worker document equals the existing CLI owning-source document', async () => {
    const { environment } = await parameterHost();
    const directory = await mkdtemp(join(tmpdir(), 'comblang-worker-cli-parity-'));
    directories.push(directory);
    const path = join(directory, 'same.factorio.ts');
    await writeFile(path, mixedSource);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await run(['blueprint', 'export', '--json', '--parameters', path], environment)).toBe(0);
    const cli = JSON.parse(String(log.mock.calls[0]?.[0])).document;
    const browser = compileSource({ path, text: mixedSource }, environment, [], undefined, {
      parameters: true,
    });
    expect(browser.blueprintExport).toEqual({ ok: true, document: cli });
    expect(error).not.toHaveBeenCalled();
  });

  test('concrete CLI overrides match retained Worker preview rows and survive exchange decoding', async () => {
    const host = await pinnedNativeParameterMatrixHost();
    const directory = await mkdtemp(join(tmpdir(), 'comblang-native-matrix-consumers-'));
    directories.push(directory);
    const runKey = '__native_parameter_matrix_cross_consumer_runs';
    const globals = globalThis as Record<string, unknown>;
    const previous = globals[runKey];
    globals[runKey] = 0;
    const path = join(directory, 'native-matrix.factorio.ts');
    const overridePath = join(directory, 'native-matrix-overrides.json');
    const source = nativeParameterMatrixConsumerSource(runKey);
    await writeFile(path, source);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const runtime = new CompilerWorkerRuntime({
        resolveEntityReplayContext: () => ({
          trustedEntityReplayContext: host.trustedEntityReplayContext,
          entityPrototypeResolver: entityPrototypeResolverFromProvider(host.prototypes),
        }),
      });
      const parsed = await runtime.handle({
        kind: 'parse',
        revision: 340,
        file: { path, text: source },
        prototypeProfile: { source: host.providerSource },
        entityReplayContext: entityReplayContextTransport(host.trustedEntityReplayContext),
        parameterBinding: true,
        blueprintExport: { parameters: true },
      });
      expect(parsed.result.pipelineDiagnostics).toEqual([]);
      expect(globals[runKey]).toBe(1);
      const binding = parsed.parameterBinding;
      if (
        binding?.ok !== true ||
        binding.token === undefined ||
        parsed.result.plan === undefined ||
        parsed.result.resolvedCircuit === undefined
      ) {
        throw new Error('Expected a retained Worker matrix binding session.');
      }
      const display = (plan: any, resolvedCircuit: any) => {
        const artifact = createSourceCircuitArtifact(plan, resolvedCircuit);
        const concrete = blueprintJsonForArtifact(artifact);
        const panel = selectBlueprintPanel({ parameters: false, concrete });
        expect(panel.state).toBe('valid');
        return JSON.parse(panel.text);
      };
      const defaultPreview = display(parsed.result.plan, parsed.result.resolvedCircuit);
      const workerBind = (scaleValue: number) =>
        runtime.handleBinding({
          kind: 'bind-parameters',
          revision: 341 + scaleValue,
          sourceRevision: parsed.revision,
          token: binding.token!,
          overrides: [
            { id: 0, value: signal('item', 'engine-unit', 'rare') },
            { id: 1, value: signal('item', 'concrete') },
            { id: 2, value: signal('item', 'iron-gear-wheel') },
            { id: 3, value: scaleValue },
          ],
        });
      const workerPreviewFor = (scaleValue: number) => {
        const response = workerBind(scaleValue);
        if (!response.result.ok) {
          throw new Error(response.result.diagnostics[0]?.message ?? 'Worker matrix bind failed.');
        }
        return display(response.result.plan, response.result.resolvedCircuit);
      };
      const workerX4 = workerPreviewFor(4);
      const workerX5 = workerPreviewFor(5);
      expect(globals[runKey]).toBe(1);

      const report = () => JSON.parse(String(log.mock.calls.at(-1)?.[0]));
      expect(await run(['blueprint', 'export', '--json', path], host.environment)).toBe(0);
      const cliDefault = report().document;
      expect(extractNativeParameterMatrixRows(cliDefault)).toEqual(
        extractNativeParameterMatrixRows(defaultPreview),
      );

      const matrixOverrides = (scaleValue: number) => [
        { id: 0, value: { type: 'item', name: 'engine-unit', quality: 'rare' } },
        { id: 1, value: { type: 'item', name: 'concrete' } },
        { id: 2, value: { type: 'item', name: 'iron-gear-wheel' } },
        { id: 3, value: scaleValue },
      ];
      await writeFile(overridePath, JSON.stringify(matrixOverrides(4)));
      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridePath, path],
          host.environment,
        ),
      ).toBe(0);
      const cliX4 = report().document;
      expect(extractNativeParameterMatrixRows(cliX4)).toEqual(
        extractNativeParameterMatrixRows(workerX4),
      );
      expect(extractEngineQualityMarkers(cliX4)).toEqual(extractEngineQualityMarkers(workerX4));
      expect(cliX4.blueprint).not.toHaveProperty('parameters');
      expect(JSON.stringify(cliX4)).not.toMatch(/parameter-[0-9]|Engine recipe|Scale/);
      const losslessCliX4 = parseLosslessJson(JSON.stringify(cliX4));
      const decodedExchange = await decodeBlueprintExchange(
        await encodeBlueprintExchange(losslessCliX4),
      );
      expect(stringifyLosslessJson(decodedExchange)).toBe(stringifyLosslessJson(losslessCliX4));

      await writeFile(overridePath, JSON.stringify(matrixOverrides(5)));
      log.mockClear();
      expect(
        await run(
          ['blueprint', 'export', '--json', '--overrides', overridePath, path],
          host.environment,
        ),
      ).toBe(0);
      const cliX5 = report().document;
      expect(extractNativeParameterMatrixRows(cliX5)).toEqual(
        extractNativeParameterMatrixRows(workerX5),
      );
      expect(nativeParameterMatrixTopology(cliX5).entities).toHaveLength(
        nativeParameterMatrixTopology(workerX5).entities.length,
      );
      expect(cliX5.blueprint).not.toHaveProperty('parameters');
      expect(JSON.stringify(cliX5)).not.toMatch(/parameter-[0-9]|Engine recipe|Scale/);

      const nativeExpectations = await readNativeParameterMatrixExpectations();
      expect(extractNativeParameterMatrixRows(cliX4)[0]).toMatchObject({
        constant: nativeExpectations.itemDirect,
        arithmetic: nativeExpectations.itemDirect,
        deciderThreshold: nativeExpectations.itemDirect,
        deciderThen: nativeExpectations.itemDirect,
        deciderElse: nativeExpectations.itemDirect,
        selector: nativeExpectations.itemDirect,
      });
      expect(extractNativeParameterMatrixRows(cliX4)[1]).toMatchObject({
        constant: nativeExpectations.itemComposed,
        arithmetic: nativeExpectations.itemComposed,
        deciderThreshold: nativeExpectations.itemComposed,
        deciderThen: nativeExpectations.itemComposed,
        deciderElse: nativeExpectations.itemComposed,
        selector: nativeExpectations.itemComposed,
      });
      expect(globals[runKey]).toBe(4); // One retained Worker compile and three independent CLI invocations.
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete globals[runKey];
      else globals[runKey] = previous;
    }
  });

  test('stackSize originals and item-to-fluid bindings match through CLI and retained Worker', async () => {
    const host = await pinnedNativeParameterMatrixHost();
    const stackQualityProvenance = JSON.parse(
      await readFile(
        new URL(
          '../../../packages/compiler/src/fixtures/native-stack-quality-placed.provenance.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      readonly numericObservations: readonly {
        readonly role: string;
        readonly observed: number;
      }[];
    };
    const capturedDirect = stackQualityProvenance.numericObservations.find(
      ({ role }) => role === 'constant-direct-stack-size',
    )?.observed;
    const capturedComposed = stackQualityProvenance.numericObservations.find(
      ({ role }) => role === 'constant-composed-stack-size',
    )?.observed;
    expect([capturedDirect, capturedComposed]).toEqual([50, 203]);
    const directory = await mkdtemp(join(tmpdir(), 'comblang-stack-size-consumers-'));
    directories.push(directory);
    const runKey = '__comblang_stack_size_consumer_runs';
    const globals = globalThis as Record<string, unknown>;
    const existed = Object.hasOwn(globals, runKey);
    const previous = globals[runKey];
    globals[runKey] = 0;
    const path = join(directory, 'stack-size.factorio.ts');
    const overridePath = join(directory, 'stack-size-overrides.json');
    const source = `globalThis.${runKey} = Number(globalThis.${runKey} ?? 0) + 1;
const material = Param.signal('Material', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 4, { variable: 'x' });
const recipe = Param.signal('Recipe', Signal('item', 'advanced-circuit'));
const direct = material.stackSize;
const composed = direct * scale + 3;
const mixed = direct + recipe.ingredient(2).amount;
const input = new Network();
const selected = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: Signal('virtual', 'signal-A'), value: direct },
  { signal: Signal('virtual', 'signal-B'), value: direct },
  { signal: Signal('virtual', 'signal-C'), value: 50 }
] }] });
output += Arithmetic({ left: direct, operation: 'add', right: 1, output: Signal('virtual', 'signal-A') });
output += input[Signal('virtual', 'signal-A')] + composed;
output += Decider({ condition: input[Signal('virtual', 'signal-A')] > direct,
  outputs: [composed * Signal('virtual', 'signal-D')],
  elseOutputs: [direct * Signal('virtual', 'signal-E')] });
selected += Selector({ input, operation: 'select', index: direct });
selected += Selector({ input, operation: 'select', index: composed });
selected += Selector({ input, operation: 'select', index: mixed });`;
    await writeFile(path, source);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const runtime = new CompilerWorkerRuntime({
        resolveEntityReplayContext: () => ({
          trustedEntityReplayContext: host.trustedEntityReplayContext,
          entityPrototypeResolver: entityPrototypeResolverFromProvider(host.prototypes),
        }),
      });
      const parsed = await runtime.handle({
        kind: 'parse',
        revision: 420,
        file: { path, text: source },
        prototypeProfile: { source: host.providerSource },
        entityReplayContext: entityReplayContextTransport(host.trustedEntityReplayContext),
        parameterBinding: true,
        blueprintExport: { parameters: true },
      });
      expect(parsed.result.pipelineDiagnostics).toEqual([]);
      expect(globals[runKey]).toBe(1);
      const token = parsed.parameterBinding?.ok ? parsed.parameterBinding.token : undefined;
      if (
        token === undefined ||
        parsed.result.plan === undefined ||
        parsed.result.resolvedCircuit === undefined ||
        parsed.result.blueprintExport?.ok !== true
      ) {
        throw new Error('Worker did not retain the stackSize compilation and template export.');
      }
      const workerTemplate = parsed.result.blueprintExport.document;
      const workerParameters = workerTemplate.blueprint.parameters ?? [];
      const workerDirect = workerParameters.find(
        (parameter) => parameter.type === 'number' && parameter.formula === 'p0_s',
      );
      const workerComposed = workerParameters.find(
        (parameter) =>
          parameter.type === 'number' &&
          parameter.formula?.includes('p0_s') === true &&
          parameter.formula.includes('x'),
      );
      const workerMixed = workerParameters.find(
        (parameter) =>
          parameter.type === 'number' &&
          parameter.formula?.includes('p0_s') === true &&
          parameter.formula.includes('_i3'),
      );
      if (
        workerDirect?.type !== 'number' ||
        workerComposed?.type !== 'number' ||
        workerMixed?.type !== 'number'
      ) {
        throw new Error('Worker template omitted a direct, composed or mixed stackSize original.');
      }
      const originals = [
        Number(workerDirect.number),
        Number(workerComposed.number),
        Number(workerMixed.number),
      ];
      expect(originals[0]).not.toBe(capturedDirect);
      expect(originals[1]).not.toBe(capturedComposed);

      const display = (plan: any, resolvedCircuit: any) => {
        const artifact = createSourceCircuitArtifact(plan, resolvedCircuit);
        const concrete = blueprintJsonForArtifact(artifact);
        const panel = selectBlueprintPanel({ parameters: false, concrete });
        expect(panel.state).toBe('valid');
        return JSON.parse(panel.text);
      };
      const counts = (document: any) =>
        document.blueprint.entities.flatMap(
          (entity: any) =>
            entity.control_behavior?.sections?.sections?.flatMap(
              (section: any) => section.filters?.map((filter: any) => filter.count) ?? [],
            ) ?? [],
        );
      const numericRoles = (document: any) => {
        const entities = document.blueprint.entities as Array<Record<string, any>>;
        const arithmetic = entities.filter((entity) => entity.name === 'arithmetic-combinator');
        const decider = entities.find((entity) => entity.name === 'decider-combinator')
          ?.control_behavior?.decider_conditions;
        const selectors = entities.filter((entity) => entity.name === 'selector-combinator');
        return {
          arithmetic: [
            arithmetic[0]?.control_behavior?.arithmetic_conditions?.first_constant,
            arithmetic[1]?.control_behavior?.arithmetic_conditions?.second_constant,
          ],
          deciderThreshold: decider?.conditions?.[0]?.constant,
          deciderThen: decider?.outputs?.[0]?.constant,
          deciderElse: decider?.else_outputs?.[0]?.constant,
          selector: selectors.map((entity) => entity.control_behavior?.index_constant),
        };
      };
      const workerBind = (revision: number, material?: ReturnType<typeof signal>, scale = 4) => {
        const response = runtime.handleBinding({
          kind: 'bind-parameters',
          revision,
          sourceRevision: parsed.revision,
          token,
          overrides:
            material === undefined
              ? []
              : [
                  { id: 0, value: material },
                  { id: 1, value: scale },
                ],
        });
        if (response.kind !== 'bound') {
          throw new Error('Worker returned a stale stackSize binding response.');
        }
        if (!response.result.ok) {
          throw new Error(
            response.result.diagnostics[0]?.message ?? 'Worker stackSize bind failed.',
          );
        }
        return display(response.result.plan, response.result.resolvedCircuit);
      };
      const workerFluid = workerBind(421, signal('fluid', 'water'), 4);
      const workerItem = workerBind(422, signal('item', 'iron-plate'), 4);
      const workerNative = workerBind(423, signal('item', 'engine-unit'), 4);
      const workerX2 = workerBind(424, signal('item', 'engine-unit'), 2);
      const workerReset = workerBind(425);
      const workerItemRoles = numericRoles(workerItem);
      const workerNativeRoles = numericRoles(workerNative);
      const workerResetRoles = numericRoles(workerReset);
      expect(counts(workerFluid)).toEqual([originals[0], originals[0], 50]);
      expect(counts(workerItem)).toEqual([100, 100, 50]);
      expect(counts(workerNative)).toEqual([50, 50, 50]);
      expect(counts(workerReset)).toEqual([50, 50, 50]);
      expect(numericRoles(workerFluid)).toEqual({
        arithmetic: [originals[0], originals[1]],
        deciderThreshold: originals[0],
        deciderThen: originals[1],
        deciderElse: originals[0],
        selector: [originals[0], originals[1], originals[2]],
      });
      expect(workerItemRoles).toEqual({
        arithmetic: [100, 403],
        deciderThreshold: 100,
        deciderThen: 403,
        deciderElse: 100,
        selector: [100, 403, workerResetRoles.selector[2] + 50],
      });
      expect(workerNativeRoles).toEqual({
        arithmetic: [capturedDirect, capturedComposed],
        deciderThreshold: capturedDirect,
        deciderThen: capturedComposed,
        deciderElse: capturedDirect,
        selector: [capturedDirect, capturedComposed, expect.any(Number)],
      });
      expect(numericRoles(workerX2)).toEqual({
        arithmetic: [50, 103],
        deciderThreshold: 50,
        deciderThen: 103,
        deciderElse: 50,
        selector: [50, 103, expect.any(Number)],
      });
      expect(workerResetRoles).toEqual(workerNativeRoles);
      expect(globals[runKey]).toBe(1);

      const report = () => JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
      expect(
        await run(['blueprint', 'export', '--json', '--parameters', path], host.environment),
      ).toBe(0);
      const cliTemplate = report();
      expect(cliTemplate.blueprint.parameters).toEqual(workerTemplate.blueprint.parameters);
      expect(cliTemplate.blueprint.entities).toEqual(workerTemplate.blueprint.entities);

      const cliFor = async (material: { type: string; name: string }, scale: number) => {
        await writeFile(
          overridePath,
          JSON.stringify([
            { id: 0, value: material },
            { id: 1, value: scale },
          ]),
        );
        log.mockClear();
        expect(
          await run(
            ['blueprint', 'export', '--json', '--overrides', overridePath, path],
            host.environment,
          ),
        ).toBe(0);
        return report();
      };
      const cliFluid = await cliFor({ type: 'fluid', name: 'water' }, 4);
      const cliItem = await cliFor({ type: 'item', name: 'iron-plate' }, 4);
      expect(cliFluid.blueprint.entities).toEqual(workerFluid.blueprint.entities);
      expect(cliItem.blueprint.entities).toEqual(workerItem.blueprint.entities);
      expect(cliFluid.blueprint).not.toHaveProperty('parameters');
      expect(cliItem.blueprint).not.toHaveProperty('parameters');
      expect(JSON.stringify(cliFluid)).not.toMatch(/parameter-[0-9]|Material|Scale/);
      expect(JSON.stringify(cliItem)).not.toMatch(/parameter-[0-9]|Material|Scale/);
      expect(JSON.stringify(workerTemplate)).toBe(JSON.stringify(cliTemplate));
      expect(globals[runKey]).toBe(4); // One retained Worker parse and three independent CLI compilations.
      expect(error).not.toHaveBeenCalled();
    } finally {
      if (existed) globals[runKey] = previous;
      else delete globals[runKey];
    }
  });

  test('typed Constant, Arithmetic and final fluent Decider formulas match CLI; concrete Worker output stays metadata-free', async () => {
    const { environment } = await parameterHost();
    const directory = await mkdtemp(join(tmpdir(), 'comblang-worker-formula-parity-'));
    directories.push(directory);
    const path = join(directory, 'formula.factorio.ts');
    const formulaSource = `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({ sections: [{ filters: [
  { signal: A, value: amount },
  { signal: B, value: amount * 2 },
] }] });
output += Arithmetic({ left: amount, operation: 'add', right: (amount * 2 + 3) * 5, output: Signal('virtual', 'signal-C') });
const input = new Network();
const gate = when(input[A] > amount && input[A] < amount * 3).at(4, 5, 2).then(input[A]);
output += gate;
gate.else(2 * B);
gate.then(3 * B);
gate.else(4 * B);
gate.then((amount + 1) * B);
gate.else((amount * 2) * ANYTHING);
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const numerator = new Network();
const divisors = new Network();
const quotient = new Network();
numerator += CC(12 * A);
divisors += CC(3 * C, 4 * D);
quotient += numerator[A] / Each(divisors);
const rom = new Network();
const digits = new Network();
const pixels = new Network();
rom += CC(1 * A, 2 * C);
digits += CC(1 * B);
pixels += (Each(rom) << digits[B]).as(EACH);`;
    await writeFile(path, formulaSource);
    const overridePath = join(directory, 'formula-overrides.json');
    await writeFile(overridePath, JSON.stringify([{ id: 0, value: 9 }]));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cliExit = await run(['blueprint', 'export', '--json', '--parameters', path], environment);
    if (cliExit !== 0) {
      throw new Error(
        `CLI export failed with exit ${cliExit}: ${[
          ...error.mock.calls.map((call) => call.map(String).join(' ')),
          ...log.mock.calls.map((call) => call.map(String).join(' ')),
        ].join('\n')}`,
      );
    }
    const cliNative = JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const request = {
      kind: 'parse' as const,
      revision: 80,
      file: { path, text: formulaSource },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
      parameterBinding: true,
    };
    const workerNative = await runtime.handle({
      ...request,
      blueprintExport: { parameters: true },
    });
    expect(workerNative.result.pipelineDiagnostics).toEqual([]);
    expect(workerNative.result.blueprintExport).toEqual({ ok: true, document: cliNative });
    if (!workerNative.result.blueprintExport?.ok) throw new Error('Worker formula export failed.');
    expect(workerNative.result.blueprintExport.document.blueprint.parameters).toEqual([
      { type: 'number', number: '5', name: 'Amount', variable: 'x' },
      { type: 'number', number: '6', formula: '(x + 1)', dependent: true },
      { type: 'number', number: '10', formula: '(x * 2)', dependent: true },
      { type: 'number', number: '15', formula: '(x * 3)', dependent: true },
      { type: 'number', number: '65', formula: '(((x * 2) + 3) * 5)', dependent: true },
    ]);
    expect(
      workerNative.result.blueprintExport.document.blueprint.entities[1]!.control_behavior,
    ).toMatchObject({
      arithmetic_conditions: { first_constant: 5, second_constant: 65 },
    });
    expect(workerNative.result.blueprintExport.document.blueprint.entities[2]).toMatchObject({
      position: { x: 4, y: 5 },
      direction: 2,
      control_behavior: {
        decider_conditions: {
          conditions: [{ constant: 5 }, { constant: 15 }],
          outputs: [
            { copy_count_from_input: true, signal: { name: 'signal-A' } },
            { constant: 3, signal: { name: 'signal-B' } },
            { constant: 6, signal: { name: 'signal-B' } },
          ],
          else_outputs: [
            { constant: 2, signal: { name: 'signal-B' } },
            { constant: 4, signal: { name: 'signal-B' } },
            { constant: 10, signal: { name: 'signal-anything' } },
          ],
        },
      },
    });
    expect(
      workerNative.result.blueprintExport.document.blueprint.entities
        .filter(({ name }) => name === 'arithmetic-combinator')
        .slice(-2),
    ).toMatchObject([
      {
        control_behavior: {
          arithmetic_conditions: {
            first_signal: { name: 'signal-A' },
            second_signal: { name: 'signal-each' },
            output_signal: { name: 'signal-each' },
          },
        },
      },
      {
        control_behavior: {
          arithmetic_conditions: {
            first_signal: { name: 'signal-each' },
            second_signal: { name: 'signal-B' },
            output_signal: { name: 'signal-each' },
          },
        },
      },
    ]);

    const parameterToken = workerNative.parameterBinding?.ok
      ? workerNative.parameterBinding.token
      : undefined;
    if (parameterToken === undefined) throw new Error('Worker did not retain parameter binding.');
    const workerBound = runtime.handleBinding({
      kind: 'bind-parameters',
      revision: 82,
      sourceRevision: 80,
      token: parameterToken,
      overrides: [{ id: 0, value: 9 }],
    });
    if (workerBound.kind !== 'bound' || !workerBound.result.ok) {
      throw new Error('Worker failed to bind Decider output formulas.');
    }
    expect(workerBound.result.plan.producers[2]).toMatchObject({
      kind: 'decider',
      outputs: [
        { kind: 'signal' },
        { kind: 'signal-constant', value: 3 },
        { kind: 'signal-constant', value: 10 },
      ],
      elseOutputs: [
        { kind: 'signal-constant', value: 2 },
        { kind: 'signal-constant', value: 4 },
        { kind: 'wildcard-constant', wildcard: 'anything', value: 18 },
      ],
    });
    expect(
      workerBound.result.plan.producers
        .filter((producer) => producer.kind === 'arithmetic')
        .slice(-2),
    ).toMatchObject([
      { kind: 'arithmetic', output: { kind: 'each' } },
      { kind: 'arithmetic', output: { kind: 'each' } },
    ]);
    log.mockClear();
    expect(
      await run(['blueprint', 'export', '--json', '--overrides', overridePath, path], environment),
    ).toBe(0);
    const cliBound = JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
    const workerBoundDocument = generateBlueprintJson(workerBound.result.resolvedCircuit.ir);
    expect(workerBoundDocument.blueprint.entities).toEqual(cliBound.blueprint.entities);

    log.mockClear();
    expect(await run(['blueprint', 'export', '--json', path], environment)).toBe(0);
    const cliConcrete = JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
    const workerConcrete = await runtime.handle({
      ...request,
      revision: 81,
      blueprintExport: { parameters: false },
    });
    expect(workerConcrete.result.blueprintExport).toEqual({ ok: true, document: cliConcrete });
    if (!workerConcrete.result.blueprintExport?.ok)
      throw new Error('Concrete Worker export failed.');
    expect(workerConcrete.result.blueprintExport.document.blueprint).not.toHaveProperty(
      'parameters',
    );
    expect(workerConcrete.result.blueprintExport.document.blueprint.entities[0]).toMatchObject({
      control_behavior: {
        sections: {
          sections: [{ filters: [{ count: 5 }, { count: 10 }] }],
        },
      },
    });
    expect(
      workerConcrete.result.blueprintExport.document.blueprint.entities[1]!.control_behavior,
    ).toMatchObject({
      arithmetic_conditions: { first_constant: 5, second_constant: 65 },
    });
    expect(
      workerConcrete.result.blueprintExport.document.blueprint.entities[2]!.control_behavior,
    ).toMatchObject({
      decider_conditions: {
        conditions: [{ constant: 5 }, { constant: 15 }],
        outputs: [
          { copy_count_from_input: true, signal: { name: 'signal-A' } },
          { constant: 3, signal: { name: 'signal-B' } },
          { constant: 6, signal: { name: 'signal-B' } },
        ],
        else_outputs: [
          { constant: 2, signal: { name: 'signal-B' } },
          { constant: 4, signal: { name: 'signal-B' } },
          { constant: 10, signal: { name: 'signal-anything' } },
        ],
      },
    });
    expect(error).not.toHaveBeenCalled();
  });

  test('CLI and Worker retain direct and derived Arithmetic ingredient formulas', async () => {
    const { database, environment } = await parameterHost();
    const directory = await mkdtemp(join(tmpdir(), 'comblang-worker-arithmetic-amount-'));
    directories.push(directory);
    const path = join(directory, 'arithmetic-amount.factorio.ts');
    const source = `const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
const direct = recipe.ingredient(0).amount;
const derived = direct * scale + 3;
output += input[A] + direct;
output += derived + input[B];`;
    await writeFile(path, source);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cliExit = await run(['blueprint', 'export', '--json', '--parameters', path], environment);
    if (cliExit !== 0) {
      throw new Error(
        `CLI ingredient Arithmetic export failed with exit ${cliExit}: ${[
          ...error.mock.calls.map((call) => call.map(String).join(' ')),
          ...log.mock.calls.map((call) => call.map(String).join(' ')),
        ].join('\n')}`,
      );
    }
    const cliDocument = JSON.parse(String(log.mock.calls.at(-1)?.[0])).document;
    const runtime = new CompilerWorkerRuntime({
      resolveEntityReplayContext: () => ({
        ...environment,
        entityPrototypeResolver: entityPrototypeResolverFromProvider(environment.prototypes),
      }),
    });
    const response = await runtime.handle({
      kind: 'parse',
      revision: 82,
      file: { path, text: source },
      prototypeProfile: {
        kind: 'custom',
        source: JSON.stringify(database),
        expectedIdentity: environment.prototypes.identity,
      },
      entityReplayContext: entityReplayContextTransport(environment.trustedEntityReplayContext),
      parameterBinding: true,
      blueprintExport: { parameters: true },
    });
    expect(response.result.pipelineDiagnostics).toEqual([]);
    expect(response.result.blueprintExport).toEqual({ ok: true, document: cliDocument });
    if (!response.result.blueprintExport?.ok) {
      throw new Error('Worker ingredient Arithmetic export failed.');
    }
    const blueprint = response.result.blueprintExport.document.blueprint;
    expect(blueprint.entities).toHaveLength(2);
    const parameters = blueprint.parameters ?? [];
    expect(parameters.filter(({ type }) => type === 'id')).toHaveLength(1);
    const direct = parameters.find(
      (parameter) => parameter.type === 'number' && parameter.formula === 'p0_i1',
    );
    const derived = parameters.find(
      (parameter) =>
        parameter.type === 'number' &&
        parameter.dependent === true &&
        parameter.formula?.includes('p0_i1') === true &&
        parameter.formula.includes('scale'),
    );
    if (direct?.type !== 'number' || derived?.type !== 'number') {
      throw new Error('Worker omitted an Arithmetic ingredient formula original.');
    }
    expect(blueprint.entities[0]!.control_behavior).toMatchObject({
      arithmetic_conditions: { second_constant: Number(direct.number) },
    });
    expect(blueprint.entities[1]!.control_behavior).toMatchObject({
      arithmetic_conditions: { first_constant: Number(derived.number) },
    });
    expect(error).not.toHaveBeenCalled();
  });
});
