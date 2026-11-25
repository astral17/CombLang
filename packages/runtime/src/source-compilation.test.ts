import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import type { EntityProfile } from '@comblang/compiler/entity';
import {
  createTrustedEntityReplayContext,
  entityReplayContextTransport,
  type TrustedEntityReplayContext,
} from '@comblang/compiler/entity-replay-context';
import { syntheticZeroPortEntityProfile } from '@comblang/compiler/entity-fixtures';
import { loadPrototypeDatabase, syntheticPrototypeDatabase } from '@comblang/prototypes';
import { validateCanonicalDirectPlan } from './direct-plan.js';
import {
  compileParsedSourceProgram,
  compileSourceProgram,
  sourceCompilationArtifact,
  sourceCompilationPlacementFootprints,
  sourceCompilationCircuitWireReachProfiles,
  type SourceCompilationStage,
} from './source-compilation.js';
import { parseFile } from '@comblang/language';
import { parseDiagnosticPolicy } from '@comblang/shared';
import type { EntityPrototypeResolver } from './entity-registry.js';
import type { EntityPrototype } from '@comblang/prototypes';
import { EntityProvisioningService } from './entity-provisioning.js';

function canonicalHost(): {
  trustedEntityReplayContext: TrustedEntityReplayContext;
  entityPrototypeResolver: EntityPrototypeResolver;
} {
  const families = [
    ['constant-combinator', 'constant-combinator'],
    ['arithmetic-combinator', 'arithmetic-combinator'],
    ['decider-combinator', 'decider-combinator'],
    ['selector-combinator', 'selector-combinator'],
    ['structural', 'container'],
  ] as const;
  const profiles = families.map(([name, prototypeType], index) => ({
    ...syntheticZeroPortEntityProfile,
    prototypeType,
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: `entity:${name}` as EntityProfile['ref']['prototypeKey'],
      profileId: `profile:source-${index}` as EntityProfile['ref']['profileId'],
    },
  }));
  const prototypes = families.map(([name, type]) => ({
    key: `entity:${name}`,
    name,
    type,
  })) as EntityPrototype[];
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profiles[0]!.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'source-compilation-evidence',
    policyIdentity: 'source-compilation-policy',
    profiles,
  });
  const entityPrototypeResolver: EntityPrototypeResolver = {
    database: profiles[0]!.ref.database,
    getEntity(nameOrKey) {
      return prototypes.find(({ key, name }) => nameOrKey === key || nameOrKey === name);
    },
  };
  return { trustedEntityReplayContext, entityPrototypeResolver };
}

const entitySource = {
  path: 'canonical-source.factorio.ts',
  text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
const structural = Entity('entity:structural');
const constant: ConstantCombinator = Constant({ sections: [{ filters: [[A, 1]] }] });
const arithmetic: ArithmeticCombinator = Arithmetic({ left: input[A], operation: 'add', right: 1, output: A });
output += constant;
output += arithmetic;
void structural;`,
};

describe('canonical source compilation', () => {
  test('captures reach facts only from exact selected standard profiles and preserves missing legacy facts', async () => {
    const database = syntheticPrototypeDatabase() as {
      environment: { factorioVersion: string };
      entities: Array<Record<string, unknown>>;
    };
    database.environment.factorioVersion = '2.1.24';
    const names = [
      'constant-combinator',
      'arithmetic-combinator',
      'decider-combinator',
      'selector-combinator',
    ] as const;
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
      ...names.map((name, index) => ({
        key: `entity:${name}`,
        name,
        type: name,
        blueprintEligible: true,
        tileWidth: 1,
        tileHeight: name === 'constant-combinator' ? 1 : 2,
        circuit: noCircuitCapabilities,
        ...(index === 0 ? { circuitWireMaxDistance: 0 } : { circuitWireMaxDistance: index + 4 }),
      })),
    );
    const { prototypes } = await loadPrototypeDatabase(database);
    const provisioned = new EntityProvisioningService().provision(prototypes, {
      evidenceIdentity: 'reach-facts-test-evidence',
      policyIdentity: 'reach-facts-test-policy',
    });
    const compilation = compileSourceProgram(
      { path: 'reach-facts.factorio.ts', text: 'const output = new Network(); output += CC(1);' },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );

    expect(
      sourceCompilationCircuitWireReachProfiles(compilation)?.map((fact) => [
        fact.profile.prototypeKey,
        fact.circuitWireMaxDistance,
      ]),
    ).toEqual([
      ['entity:constant-combinator', 0],
      ['entity:arithmetic-combinator', 5],
      ['entity:decider-combinator', 6],
      ['entity:selector-combinator', 7],
    ]);
    expect(
      sourceCompilationCircuitWireReachProfiles(compilation)?.some(
        (fact) => fact.reachFootprint !== undefined,
      ),
    ).toBe(false);

    const customProfiles = provisioned.trustedEntityReplayContext.profiles.map((profile) =>
      profile.ref.prototypeKey === 'entity:constant-combinator'
        ? { ...profile, prototypeType: 'custom-combinator' }
        : profile,
    );
    const customContext = createTrustedEntityReplayContext({
      database: provisioned.trustedEntityReplayContext.database,
      source: provisioned.trustedEntityReplayContext.source,
      evidenceIdentity: 'reach-facts-custom-evidence',
      policyIdentity: 'reach-facts-custom-policy',
      profiles: customProfiles,
    });
    const customCompilation = compileSourceProgram(
      {
        path: 'custom-reach-profile.factorio.ts',
        text: 'const output = new Network(); output += CC(1);',
      },
      {
        prototypes,
        trustedEntityReplayContext: customContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    expect(
      sourceCompilationCircuitWireReachProfiles(customCompilation)?.map(
        ({ profile }) => profile.prototypeKey,
      ),
    ).not.toContain('entity:constant-combinator');

    const legacyDatabase = syntheticPrototypeDatabase() as {
      entities: Array<Record<string, unknown>>;
    };
    legacyDatabase.entities.push({
      key: 'entity:constant-combinator',
      name: 'constant-combinator',
      type: 'constant-combinator',
      blueprintEligible: true,
      circuit: noCircuitCapabilities,
    });
    const legacy = await loadPrototypeDatabase(legacyDatabase);
    const legacyProfiles = new EntityProvisioningService().provision(legacy.prototypes, {
      evidenceIdentity: 'legacy-reach-test-evidence',
      policyIdentity: 'legacy-reach-test-policy',
    });
    const legacyCompilation = compileSourceProgram(
      { path: 'legacy-reach.factorio.ts', text: 'const output = new Network(); output += CC(1);' },
      {
        prototypes: legacy.prototypes,
        trustedEntityReplayContext: legacyProfiles.trustedEntityReplayContext,
        entityPrototypeResolver: legacyProfiles.entityPrototypeResolver,
      },
    );
    expect(sourceCompilationCircuitWireReachProfiles(legacyCompilation)).toEqual([
      expect.objectContaining({
        profile: expect.objectContaining({ prototypeKey: 'entity:constant-combinator' }),
      }),
    ]);
    expect(sourceCompilationCircuitWireReachProfiles(legacyCompilation)?.[0]).not.toHaveProperty(
      'circuitWireMaxDistance',
    );
  });

  test('authorizes oriented footprint reach only for canonical profiles from the bundled database', async () => {
    const database = JSON.parse(
      await readFile(
        new URL('../../prototypes/generated/space-age-2.1.24.json', import.meta.url),
        'utf8',
      ),
    );
    const { prototypes } = await loadPrototypeDatabase(database);
    const provisioned = new EntityProvisioningService().provision(prototypes, {
      evidenceIdentity: 'bundled-footprint-reach-test-evidence',
      policyIdentity: 'bundled-footprint-reach-test-policy',
    });
    const compilation = compileSourceProgram(
      { path: 'bundled-footprint-reach.factorio.ts', text: entitySource.text },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );
    const facts = sourceCompilationCircuitWireReachProfiles(compilation);

    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          profile: expect.objectContaining({ prototypeKey: 'entity:constant-combinator' }),
          reachFootprint: { width: 1, height: 1 },
        }),
        expect.objectContaining({
          profile: expect.objectContaining({ prototypeKey: 'entity:arithmetic-combinator' }),
          reachFootprint: { width: 1, height: 2 },
        }),
      ]),
    );
    for (const name of ['decider-combinator', 'selector-combinator']) {
      expect(
        facts?.find(({ profile }) => profile.prototypeKey === `entity:${name}`),
      ).not.toHaveProperty('reachFootprint');
    }
  });

  test('captures only complete tile dimensions from exact provider-backed Entity profiles', async () => {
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
      evidenceIdentity: 'placement-facts-test-evidence',
      policyIdentity: 'placement-facts-test-policy',
    });
    const compilation = compileSourceProgram(
      {
        path: 'placement-facts.factorio.ts',
        text: `const big = Entity('big-machine').at(0, 0);
const old = Entity('old-machine').at(4, 0);
`,
      },
      {
        prototypes,
        trustedEntityReplayContext: provisioned.trustedEntityReplayContext,
        entityPrototypeResolver: provisioned.entityPrototypeResolver,
      },
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(
      sourceCompilationPlacementFootprints(compilation, compilation.resolvedCircuit!.ir)?.map(
        ({ profile, width, height }) => [profile.prototypeKey, width, height],
      ),
    ).toEqual([['entity:big-machine', 3, 2]]);
    expect(
      sourceCompilationPlacementFootprints(
        compileSourceProgram({ path: 'no-profile.factorio.ts', text: 'const output = CC(1);' }),
        compilation.resolvedCircuit!.ir,
      ),
    ).toBeUndefined();
  });

  test('emits one version-free entity-free artifact and records pipeline stages', () => {
    const stages: SourceCompilationStage[] = [];
    const compilation = compileSourceProgram(
      {
        path: 'entity-free.factorio.ts',
        text: `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += CC(2 * A);`,
      },
      {},
      [],
      (stage) => stages.push(stage),
    );

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(stages).toEqual(['parse', 'semantic', 'transform', 'execute', 'lower']);
    expect(compilation.plan?.entities).toEqual([]);
    expect(Object.hasOwn(compilation.plan ?? {}, 'version')).toBe(false);
    expect(compilation.resolvedCircuit?.format).toBe('comblang-resolved-circuit');
    expect(Object.hasOwn(compilation.resolvedCircuit?.ir ?? {}, 'version')).toBe(false);
    expect(compilation.execution).toBeDefined();
  });

  test('compiles trusted Entity source into the same canonical public result', () => {
    const host = canonicalHost();
    const compilation = compileSourceProgram(entitySource, host);

    expect(compilation.pipelineDiagnostics).toEqual([]);
    expect(compilation.plan?.entities).toHaveLength(3);
    expect(
      compilation.plan?.producers.filter(({ entityId }) => entityId !== undefined),
    ).toHaveLength(2);
    expect(compilation.resolvedCircuit?.format).toBe('comblang-resolved-circuit');
    expect(compilation.resolvedCircuit?.ir.entities).toHaveLength(3);
    expect(
      validateCanonicalDirectPlan(compilation.plan, host.trustedEntityReplayContext).diagnostics,
    ).toEqual([]);
    expect(structuredClone(sourceCompilationArtifact(compilation))).toEqual(
      sourceCompilationArtifact(compilation),
    );
  });

  test('keeps parser and compiler diagnostics separate while returning no execution', () => {
    const compilation = compileSourceProgram({
      path: 'invalid.factorio.ts',
      text: 'const broken = ;',
    });

    expect(compilation.diagnostics.length).toBeGreaterThan(0);
    expect(compilation.pipelineDiagnostics.length).toBeGreaterThan(0);
    expect(compilation.execution).toBeUndefined();
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
  });

  test('does not emit physical data for an identity-only Entity request', () => {
    const trusted = createTrustedEntityReplayContext({
      database: syntheticZeroPortEntityProfile.ref.database,
      source: 'synthetic',
      evidenceIdentity: 'canonical-source-evidence',
      policyIdentity: 'canonical-source-policy',
      profiles: [syntheticZeroPortEntityProfile],
    });
    const compilation = compileSourceProgram(
      {
        path: 'identity-only.factorio.ts',
        text: "const entity = Entity('entity:synthetic-zero-port');",
      },
      { entityReplayContext: entityReplayContextTransport(trusted) },
    );

    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'RT2027', severity: 'error' }),
    ]);
  });

  test('accepts an already parsed source without repeating parser work', () => {
    const parsed = parseFile({
      path: 'parsed.factorio.ts',
      text: 'const input = new Network(); const output = input + 1;',
    });
    const compilation = compileParsedSourceProgram(parsed);
    expect(compilation.fileId).toBe(parsed.id);
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({ code: 'CL2001', severity: 'warning' }),
    ]);
    expect(compilation.plan?.format).toBe('comblang-direct-plan');
  });

  test('applies advisory policy at the final artifact boundary without skipping execution', () => {
    const source = {
      path: 'diagnostic-policy.factorio.ts',
      text: 'const input = new Network(); input + 1;',
    };
    const hidden = compileSourceProgram(source, {
      diagnosticPolicy: parseDiagnosticPolicy({
        rules: { 'producer.unused-output': { enabled: false } },
      }),
    });
    expect(hidden.pipelineDiagnostics).toEqual([]);
    expect(hidden.compilerDiagnostics).toEqual([]);
    expect(hidden.plan).toBeDefined();
    expect(hidden.execution).toBeDefined();

    const promoted = compileSourceProgram(source, {
      diagnosticPolicy: parseDiagnosticPolicy({
        rules: { 'producer.unused-output': { severity: 'error' } },
      }),
    });
    expect(promoted.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'CL2001',
        severity: 'error',
        ruleId: 'producer.unused-output',
      }),
    ]);
    expect(promoted.compilerDiagnostics).toEqual(promoted.pipelineDiagnostics);
  });

  test('validates direct-call diagnostic policy before executing source', () => {
    expect(() =>
      compileSourceProgram(
        {
          path: 'invalid-policy.factorio.ts',
          text: 'throw new Error("source must not execute");',
        },
        { diagnosticPolicy: { levels: { error: false } } as never },
      ),
    ).toThrow('levels.error: error diagnostics must remain visible.');
  });

  test('groups repeated executed advisories only when the rule opts in', () => {
    const compilation = compileSourceProgram(
      {
        path: 'diagnostic-grouping.factorio.ts',
        text: `const input = new Network();
for (let i = 0; i < 3; i++) { input + 1; }`,
      },
      {
        diagnosticPolicy: parseDiagnosticPolicy({
          rules: { 'producer.unused-output': { group: true } },
        }),
      },
    );
    expect(compilation.pipelineDiagnostics).toEqual([
      expect.objectContaining({
        code: 'CL2001',
        occurrences: 3,
        instancePaths: [['for i=0'], ['for i=1'], ['for i=2']],
      }),
    ]);
  });

  test('keeps the host-local execution out of the cloneable canonical artifact', () => {
    const compilation = compileSourceProgram({
      path: 'transport.factorio.ts',
      text: 'const output = new Network();',
    });
    const artifact = sourceCompilationArtifact(compilation);

    expect(compilation.execution).toBeDefined();
    expect(artifact).not.toHaveProperty('execution');
    expect(artifact.resolvedCircuit?.format).toBe('comblang-resolved-circuit');
    expect(structuredClone(artifact)).toEqual(artifact);
  });

  test('retains transformed JavaScript while a preflight error skips execution', () => {
    const stages: SourceCompilationStage[] = [];
    const compilation = compileSourceProgram(
      { path: 'blocked.factorio.ts', text: 'throw new Error("must not run");' },
      {},
      [{ code: 'ENV_ERROR', severity: 'error', message: 'Invalid environment.' }],
      (stage) => stages.push(stage),
    );

    expect(compilation.elaborationJavaScript).toContain('must not run');
    expect(compilation.plan).toBeUndefined();
    expect(compilation.resolvedCircuit).toBeUndefined();
    expect(compilation.pipelineDiagnostics).toEqual([
      { code: 'ENV_ERROR', severity: 'error', message: 'Invalid environment.' },
    ]);
    expect(stages).toEqual(['parse', 'semantic', 'transform']);
  });

  test('preserves ordered Constant outputs through the canonical source service', () => {
    const compilation = compileSourceProgram({
      path: 'ordered-constant.factorio.ts',
      text: `const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B', 'legendary');
const output = new Network();
output += CC(1 * A, [A, 2], [[B, 3]], new Map([[A, 4]]), { [B]: 5 });`,
    });

    expect(compilation.pipelineDiagnostics.filter(({ severity }) => severity === 'error')).toEqual(
      [],
    );
    const producer = compilation.execution?.circuit.graph.producers[0];
    expect(producer).toMatchObject({ kind: 'constant' });
    if (producer?.kind !== 'constant') throw new Error('Expected one Constant producer.');
    if (producer.config.configuration !== undefined)
      throw new Error('Expected legacy CC output rows, not exact configuration.');
    expect(producer.config.outputs.map(({ signal, value }) => [signal.name, value])).toEqual([
      ['signal-A', 1],
      ['signal-A', 2],
      ['signal-B', 3],
      ['signal-A', 4],
      ['signal-B', 5],
    ]);
  });
});
