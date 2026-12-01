import { sourceFileId } from '@comblang/shared';
import { describe, expect, test, vi } from 'vitest';
import {
  syntheticSharedTwoColorEntityProfile,
  syntheticZeroPortEntityProfile,
} from '@comblang/compiler/entity-fixtures';
import type { EntityProfile } from '@comblang/compiler/entity';
import { createTrustedEntityReplayContext } from '@comblang/compiler/entity-replay-context';
import { generateBlueprintJson } from '@comblang/compiler/blueprint-json';
import type { EntityPrototype } from '@comblang/prototypes';
import type { SourceProjectSnapshot } from '@comblang/language';
import {
  compileSourceProgram,
  compileSourceProjectProgram,
  sourceCompilationBlueprintProjection,
} from '@comblang/runtime/source-compilation';

import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import { buildPhysicalBlueprintScene } from './blueprint-physical-scene.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import {
  bindPlacementEditControls,
  createPlacementEditController,
  createPlacementEditProposal,
  placementCandidateProjectSnapshot,
  type PlacementEditContext,
  type PlacementEditControllerState,
  type PlacementEditEditor,
  type PlacementEditOrigin,
  type PlacementEditProposal,
  type PlacementEditRange,
} from './placement-edit.js';
import { verifyPlacementCandidate, type PlacementCandidate } from './placement-candidate.js';

const fileId = sourceFileId('main.factorio.ts');

function syntheticArithmeticEnvironment() {
  const profile: EntityProfile = {
    ...structuredClone(syntheticSharedTwoColorEntityProfile),
    ref: {
      ...syntheticZeroPortEntityProfile.ref,
      prototypeKey: 'entity:arithmetic-combinator',
      profileId: 'profile:placement-edit-arithmetic' as EntityProfile['ref']['profileId'],
    },
    prototypeType: 'arithmetic-combinator',
  };
  const trustedEntityReplayContext = createTrustedEntityReplayContext({
    database: profile.ref.database,
    source: 'synthetic',
    evidenceIdentity: 'placement-edit-arithmetic-evidence',
    policyIdentity: 'placement-edit-arithmetic-policy',
    profiles: [profile],
  });
  const prototype: EntityPrototype = {
    key: 'entity:arithmetic-combinator' as EntityPrototype['key'],
    name: 'arithmetic-combinator',
    type: 'arithmetic-combinator',
    tileWidth: 1,
    tileHeight: 1,
  };
  const entityPrototypeResolver = {
    database: trustedEntityReplayContext.database,
    getEntity(nameOrKey: string): EntityPrototype | undefined {
      return nameOrKey === prototype.key || nameOrKey === prototype.name ? prototype : undefined;
    },
  };
  return { trustedEntityReplayContext, entityPrototypeResolver };
}

function compileArtifact(sourceText: string, environment = {}) {
  const compilation = compileSourceProgram(
    { path: 'main.factorio.ts', text: sourceText },
    environment,
  );
  if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
    throw new Error('Expected a resolved source circuit for the placement fixture.');
  return createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
}

function compileProjectArtifact(project: SourceProjectSnapshot, environment = {}) {
  const result = compileSourceProjectProgram(project, environment, { validateTestGraph: false });
  const compilation = result.compilation;
  if (compilation?.plan === undefined || compilation.resolvedCircuit === undefined)
    throw new Error(
      `Expected a linked source project to compile: ${result.diagnostics.map(({ message }) => message).join('; ')}`,
    );
  const projection = sourceCompilationBlueprintProjection(
    compilation,
    compilation.resolvedCircuit.ir,
  );
  return createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit, projection);
}

function contextFromArtifact(
  sourceText: string,
  artifact: ReturnType<typeof compileArtifact>,
  nodeId: string,
): PlacementEditContext {
  const node = buildCircuitSchematicScene(artifact).nodes.find(
    (candidate) => candidate.id === nodeId,
  );
  if (node?.placement === undefined || node.placementOrigin === undefined)
    throw new Error('Expected a placed schematic node with a direct source origin.');
  const instanceCount = node.placementOriginInstanceCount;
  if (instanceCount === undefined)
    throw new Error('Expected a known physical instance count for the placement origin.');
  const identity = {
    sourceRevision: 1,
    sourceText,
    profileSelectionRevision: 1,
    buildIdentity: 1,
  };
  return {
    workspace: true,
    sourceFileId: fileId,
    currentIdentity: identity,
    artifactIdentity: identity,
    sourceEditIdentity: 1,
    selectedNodeId: node.id,
    placement: node.placement,
    placementOrigin: node.placementOrigin,
    instanceCount,
  };
}

function automaticPlacementContext(
  sourceText: string,
  environment = {},
): {
  readonly context: PlacementEditContext;
  readonly nodeId: string;
  readonly artifact: ReturnType<typeof createSourceCircuitArtifact>;
} {
  const compilation = compileSourceProgram(
    { path: 'main.factorio.ts', text: sourceText },
    environment,
  );
  if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
    throw new Error('Expected an automatic placement fixture to compile.');
  const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
  const schematicNode = buildCircuitSchematicScene(artifact).nodes.find(
    (candidate) => candidate.kind === 'producer' && candidate.source !== undefined,
  );
  if (schematicNode?.source === undefined)
    throw new Error('Expected the automatic producer to retain source provenance.');
  const physicalNode = buildPhysicalBlueprintScene(artifact).nodes.find(
    (candidate) => candidate.id === schematicNode.id,
  );
  if (physicalNode === undefined) throw new Error('Expected the physical producer projection.');
  const identity = {
    sourceRevision: 7,
    sourceText,
    profileSelectionRevision: 3,
    buildIdentity: 11,
  };
  return {
    nodeId: schematicNode.id,
    artifact,
    context: {
      workspace: true,
      sourceFileId: fileId,
      currentIdentity: identity,
      artifactIdentity: identity,
      sourceEditIdentity: 19,
      selectedNodeId: schematicNode.id,
      placement: {
        x: physicalNode.position.x,
        y: physicalNode.position.y,
        direction: physicalNode.direction,
      },
      sourceOrigin: schematicNode.source,
      sourceInstancePath: schematicNode.instancePath,
      sourceInstanceCount: 1,
    },
  };
}

function span(text: string, value: string, from = 0) {
  const start = text.indexOf(value, from);
  if (start < 0) throw new Error(`Missing fixture span: ${value}`);
  return { fileId, start, end: start + value.length };
}

function withoutLaterProducerPlacementOrigin(
  artifact: ReturnType<typeof compileArtifact>,
  sourceText: string,
  marker: string,
): ReturnType<typeof compileArtifact> {
  const markerStart = sourceText.indexOf(marker);
  if (markerStart < 0) throw new Error(`Missing producer marker: ${marker}`);
  const ir = artifact.execution.circuit.ir;
  const producers = ir.producers.map((producer) => {
    if (
      producer.provenance.source === undefined ||
      producer.provenance.source.start < markerStart ||
      producer.placement === undefined
    )
      return producer;
    const { placementOrigin: _placementOrigin, ...withoutOrigin } = producer;
    return withoutOrigin;
  });
  const execution = {
    ...artifact.execution,
    circuit: { ...artifact.execution.circuit, ir: { ...ir, producers } },
  };
  return { ...artifact, execution } as ReturnType<typeof compileArtifact>;
}

function withRawEntityConfiguration(
  artifact: ReturnType<typeof compileArtifact>,
  provenanceValue: string,
): ReturnType<typeof compileArtifact> {
  const ir = artifact.execution.circuit.ir;
  const firstEntity = ir.entities[0];
  if (firstEntity === undefined) throw new Error('Expected a linked Entity in the fixture.');
  const entities = ir.entities.map((entity) =>
    entity.id !== firstEntity.id
      ? entity
      : {
          ...entity,
          configuration: {
            mode: 'raw' as const,
            payload: {
              native: {
                tags: {
                  placement: 'fixed',
                  placementOrigin: 'explicit',
                  provenance: provenanceValue,
                },
              },
            },
          },
        },
  );
  const execution = {
    ...artifact.execution,
    circuit: { ...artifact.execution.circuit, ir: { ...ir, entities } },
  };
  return { ...artifact, execution } as ReturnType<typeof compileArtifact>;
}

function contextFor(
  sourceText: string,
  callText: string,
  receiverText: string,
  argumentsText: readonly string[],
  overrides: Partial<PlacementEditContext> = {},
): PlacementEditContext {
  const call = span(sourceText, callText);
  const receiver = span(sourceText, receiverText, call.start);
  let nextArgument = call.start + callText.indexOf('(') + 1;
  const args = argumentsText.map((argument) => {
    const argumentSpan = span(sourceText, argument, nextArgument);
    nextArgument = argumentSpan.end;
    return argumentSpan;
  });
  const identity = {
    sourceRevision: 7,
    sourceText,
    profileSelectionRevision: 3,
    buildIdentity: 11,
  };
  const placementOrigin: PlacementEditOrigin = {
    kind: 'direct',
    source: call,
    receiver,
    arguments: args,
    instancePath: [],
  };
  return {
    workspace: true,
    sourceFileId: fileId,
    currentIdentity: identity,
    artifactIdentity: identity,
    sourceEditIdentity: 19,
    selectedNodeId: 'producer:fixture',
    placement: { x: -16, y: 20, direction: 4 },
    placementOrigin,
    instanceCount: 1,
    ...overrides,
  };
}

class FakeControl {
  value = '';
  disabled = false;
  hidden = false;
  textContent = '';
  readonly #listeners = new Map<string, (() => void | Promise<void>)[]>();

  addEventListener(type: string, listener: () => void | Promise<void>): void {
    const listeners = this.#listeners.get(type) ?? [];
    listeners.push(listener);
    this.#listeners.set(type, listeners);
  }

  async fire(type: string): Promise<void> {
    for (const listener of this.#listeners.get(type) ?? []) await listener();
  }
}

function applyRanges(
  source: string,
  ranges: readonly { readonly from: number; readonly to: number; readonly insert: string }[],
): string {
  let updated = source;
  for (const range of [...ranges].sort((left, right) => right.from - left.from)) {
    updated = `${updated.slice(0, range.from)}${range.insert}${updated.slice(range.to)}`;
  }
  return updated;
}

function fakeControls() {
  return {
    x: new FakeControl(),
    y: new FakeControl(),
    preview: new FakeControl(),
    cancel: new FakeControl(),
    apply: new FakeControl(),
    undo: new FakeControl(),
  };
}

describe('source-backed literal placement editing', () => {
  test('proposes only the signed numeric AST arguments and preserves direction and comments', async () => {
    const callText = 'input.at( /* x */ -0x10 , /* y */ 2_0, Direction.North)';
    const sourceText = `const output = ${callText};`;
    const context = contextFor(sourceText, callText, 'input', ['-0x10', '2_0', 'Direction.North']);

    const result = await createPlacementEditProposal(context, { x: 1.25, y: -0.5 });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') throw new Error('Expected a placement proposal.');
    expect(result.proposal.edits).toEqual([
      {
        from: sourceText.indexOf('-0x10'),
        to: sourceText.indexOf('-0x10') + 5,
        expected: '-0x10',
        insert: '1.25',
      },
      {
        from: sourceText.indexOf('2_0'),
        to: sourceText.indexOf('2_0') + 3,
        expected: '2_0',
        insert: '-0.5',
      },
    ]);
    expect(result.proposal.before).toContain('/* x */ -0x10 , /* y */ 2_0, Direction.North');
    expect(result.proposal.after).toContain('/* x */ 1.25 , /* y */ -0.5, Direction.North');
    expect(result.proposal.values).toEqual({
      current: { x: -16, y: 20 },
      requested: { x: 1.25, y: -0.5 },
    });
  });

  test.each([
    ['variable', 'input.at(x, 2)', ['x', '2']],
    ['arithmetic', 'input.at(1 + 0, 2)', ['1 + 0', '2']],
    ['parentheses', 'input.at((1), 2)', ['(1)', '2']],
    ['type assertion', 'input.at(1 as number, 2)', ['1 as number', '2']],
    ['spread', 'input.at(...coordinates)', ['...coordinates']],
    ['computed member', "input['at'](1, 2)", ['1', '2']],
    ['optional member', 'input?.at(1, 2)', ['1', '2']],
    ['optional call', 'input.at?.(1, 2)', ['1', '2']],
    ['extracted method', 'place(1, 2)', ['1', '2']],
  ])('declines %s without proposing a source change', async (_name, callText, args) => {
    const sourceText = `const output = ${callText};`;
    const receiverText = callText.startsWith('input') ? 'input' : 'place';
    const context = contextFor(sourceText, callText, receiverText, args);
    const result = await createPlacementEditProposal(context, { x: 9, y: -4 });

    expect(result.kind).toBe('blocked');
  });

  test('declines a signed literal with an internal comment rather than deleting the comment', async () => {
    const callText = 'input.at(- /* keep this */ 2, 3)';
    const sourceText = `const output = ${callText};`;
    const context = contextFor(sourceText, callText, 'input', ['- /* keep this */ 2', '3']);

    const result = await createPlacementEditProposal(context, { x: 1, y: 3 });

    expect(result.kind).toBe('blocked');
    if (result.kind === 'blocked') expect(result.reason).toContain('comment');
  });

  test('fails closed for stale identity, test snapshots, shared sites, and non-finite requests', async () => {
    const callText = 'input.at(-16, 20)';
    const sourceText = `const output = ${callText};`;
    const context = contextFor(sourceText, callText, 'input', ['-16', '20']);

    expect(
      (
        await createPlacementEditProposal(
          {
            ...context,
            currentIdentity: {
              ...context.currentIdentity,
              sourceText: 'x'.repeat(sourceText.length),
            },
          },
          { x: 1, y: 2 },
        )
      ).kind,
    ).toBe('blocked');
    expect(
      (await createPlacementEditProposal({ ...context, workspace: false }, { x: 1, y: 2 })).kind,
    ).toBe('blocked');
    expect(
      (await createPlacementEditProposal({ ...context, instanceCount: 2 }, { x: 1, y: 2 })).kind,
    ).toBe('blocked');
    for (const changedIdentity of [
      { ...context.currentIdentity, sourceRevision: context.currentIdentity.sourceRevision + 1 },
      {
        ...context.currentIdentity,
        profileSelectionRevision: context.currentIdentity.profileSelectionRevision + 1,
      },
      { ...context.currentIdentity, buildIdentity: context.currentIdentity.buildIdentity + 1 },
    ]) {
      expect(
        (
          await createPlacementEditProposal(
            { ...context, currentIdentity: changedIdentity },
            { x: 1, y: 2 },
          )
        ).kind,
      ).toBe('blocked');
    }
    expect((await createPlacementEditProposal(context, { x: Number.NaN, y: 2 })).kind).toBe(
      'blocked',
    );
  });

  test('declines parameter-backed coordinates and foreign source spans', async () => {
    const sourceText = "const x = Param.number('X', 1);\nconst output = input.at(x, 2);";
    const callText = 'input.at(x, 2)';
    const context = contextFor(sourceText, callText, 'input', ['x', '2'], {
      placement: { x: 1, y: 2 },
    });

    expect((await createPlacementEditProposal(context, { x: 5, y: 3 })).kind).toBe('blocked');
    expect(
      (
        await createPlacementEditProposal(
          {
            ...context,
            placementOrigin: {
              ...context.placementOrigin!,
              source: { ...context.placementOrigin!.source!, fileId: sourceFileId('other.ts') },
            },
          },
          { x: 5, y: 3 },
        )
      ).kind,
    ).toBe('blocked');
  });

  test('returns a no-op result without creating edits or losing negative-zero intent', async () => {
    const callText = 'input.at(-0, 20)';
    const sourceText = `const output = ${callText};`;
    const context = contextFor(sourceText, callText, 'input', ['-0', '20'], {
      placement: { x: -0, y: 20 },
    });

    const noOp = await createPlacementEditProposal(context, { x: -0, y: 20 });
    const signedZeroChange = await createPlacementEditProposal(context, { x: 0, y: 20 });

    expect(noOp.kind).toBe('no-op');
    expect(signedZeroChange.kind).toBe('ready');
    if (signedZeroChange.kind === 'ready')
      expect(signedZeroChange.proposal.edits[0]?.insert).toBe('0');
  });

  test.each(['standalone Producer', 'linked Entity'])(
    'recompiles a real %s placement patch without changing topology or exporting metadata',
    async (kind) => {
      const sourceText =
        kind === 'standalone Producer'
          ? `enum Direction { North = 4 }\nconst A = Signal('virtual', 'signal-A');\nconst producer = CC(1 * A);\nproducer.at(1, 2);\nconst alias = producer;\nalias.at(-0x2, 3_0, Direction.North);`
          : `enum Direction { North = 4 }\nconst A = Signal('virtual', 'signal-A');\nconst input = CC(1 * A);\nconst output = new Network();\nconst device = Entity('arithmetic-combinator').at(-0x2, 3_0, Direction.North);\ndevice(input);\noutput += device;`;
      const environment = kind === 'linked Entity' ? syntheticArithmeticEnvironment() : {};
      const artifact = compileArtifact(sourceText, environment);
      const node = buildCircuitSchematicScene(artifact).nodes.find(
        (candidate) => candidate.placement?.x === -2,
      );
      if (node?.id === undefined) throw new Error(`Expected the ${kind} schematic node.`);
      const context = contextFromArtifact(sourceText, artifact, node.id);
      const result = await createPlacementEditProposal(context, { x: 12.5, y: -6 });

      expect(result.kind).toBe('ready');
      if (result.kind !== 'ready') throw new Error('Expected the compiled direct placement edit.');
      const updatedSource = applyRanges(sourceText, result.proposal.edits);
      const updatedArtifact = compileArtifact(updatedSource, environment);
      const updatedJson = generateBlueprintJson(updatedArtifact.execution.circuit.ir);

      expect(updatedArtifact.execution.circuit.ir.entities).toHaveLength(
        artifact.execution.circuit.ir.entities.length,
      );
      expect(updatedArtifact.execution.circuit.ir.producers).toHaveLength(
        artifact.execution.circuit.ir.producers.length,
      );
      expect(updatedJson.blueprint.entities).toContainEqual(
        expect.objectContaining({ position: { x: 12.5, y: -6 } }),
      );
      expect(JSON.stringify(updatedJson)).not.toContain('placementOrigin');
    },
  );

  test('declines a compiled placement call shared by multiple helper invocations', async () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');\nfunction place() { return CC(1 * A).at(5, 6); }\nconst first = place();\nconst second = place();`;
    const artifact = compileArtifact(sourceText);
    const node = buildCircuitSchematicScene(artifact).nodes.find(
      (candidate) => candidate.placement?.x === 5,
    );
    if (node?.id === undefined) throw new Error('Expected a compiled helper placement.');
    const context = contextFromArtifact(sourceText, artifact, node.id);

    expect(context.instanceCount).toBe(2);
    expect(await createPlacementEditProposal(context, { x: 9, y: 6 })).toMatchObject({
      kind: 'blocked',
      reason: expect.stringContaining('2 physical instances'),
    });
  });

  test('keeps an omitted direction omitted after editing a compiled source call', async () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');\nconst producer = CC(1 * A).at(0x10, 2);`;
    const artifact = compileArtifact(sourceText);
    const node = buildCircuitSchematicScene(artifact).nodes.find(
      (candidate) => candidate.placement?.x === 16,
    );
    if (node?.id === undefined) throw new Error('Expected the standalone placed Producer.');
    const context = contextFromArtifact(sourceText, artifact, node.id);
    const result = await createPlacementEditProposal(context, { x: 12.5, y: -4 });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') throw new Error('Expected an editable direct placement.');
    const updatedSource = applyRanges(sourceText, result.proposal.edits);
    expect(updatedSource).toContain('.at(12.5, -4)');
    const updatedArtifact = compileArtifact(updatedSource);
    const updatedNode = buildCircuitSchematicScene(updatedArtifact).nodes.find(
      (candidate) => candidate.placement?.x === 12.5,
    );

    expect(updatedNode?.placement).toEqual({ x: 12.5, y: -4 });
    expect(updatedNode?.placementOrigin?.arguments).toHaveLength(2);
  });
});

describe('automatic source-backed placement insertion', () => {
  test.each([
    ['Constant producer', "const A = Signal('virtual', 'signal-A');\nconst output = CC(5 * A);"],
    [
      'operator Arithmetic producer',
      "const A = Signal('virtual', 'signal-A');\nconst input = new Network();\nconst output = new Network();\noutput += (input[A] + 1);",
    ],
    [
      'IF producer',
      "const A = Signal('virtual', 'signal-A');\nconst input = new Network();\nconst output = IF(input[A] > 0, input[A]);",
    ],
    [
      'when/then producer',
      "const A = Signal('virtual', 'signal-A');\nconst input = new Network();\nconst output = when(input[A] > 0).then(input[A] /* keep comment */);",
    ],
  ])(
    'inserts .at for a unique automatic %s and recompiles at requested coordinates',
    async (_name, sourceText) => {
      const { context } = automaticPlacementContext(sourceText);
      const result = createPlacementEditProposal(context, { x: 12.5, y: -6 });

      expect(result.kind).toBe('ready');
      if (result.kind !== 'ready')
        throw new Error('Expected a safe automatic placement insertion.');
      const updatedSource = applyRanges(sourceText, result.proposal.edits);
      expect(updatedSource).toContain('.at(12.5, -6)');
      if (sourceText.includes('/* keep comment */'))
        expect(updatedSource).toContain('/* keep comment */');

      const updatedCompilation = compileSourceProgram({
        path: 'main.factorio.ts',
        text: updatedSource,
      });
      if (updatedCompilation.plan === undefined || updatedCompilation.resolvedCircuit === undefined)
        throw new Error('Expected the inserted placement to compile.');
      const updatedArtifact = createSourceCircuitArtifact(
        updatedCompilation.plan,
        updatedCompilation.resolvedCircuit,
      );
      const updatedNode = buildCircuitSchematicScene(updatedArtifact).nodes.find(
        (candidate) => candidate.kind === 'producer' && candidate.placement?.x === 12.5,
      );
      expect(updatedNode?.placement).toMatchObject({ x: 12.5, y: -6 });
    },
  );

  test('rejects a candidate that moves an unrelated explicit placement with unavailable origin', () => {
    const sourceText = [
      "const A = Signal('virtual', 'signal-A');",
      'const target = CC(5 * A);',
      'const fixed = CC(7 * A);',
      'const place = fixed.at;',
      'place(Math.random() < 0.5 ? 20 : 25, 20);',
    ].join('\n');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const { artifact, context } = automaticPlacementContext(sourceText);
      const fixedStart = sourceText.indexOf('const fixed');
      const fixedNode = buildCircuitSchematicScene(artifact).nodes.find(
        (node) => node.kind === 'producer' && (node.source?.start ?? -1) >= fixedStart,
      );
      expect(fixedNode?.placement).toMatchObject({ x: 20, y: 20 });
      expect(fixedNode?.placementOrigin?.kind).toBe('unavailable');

      const proposalResult = createPlacementEditProposal(context, { x: 12.5, y: -6 });
      if (proposalResult.kind !== 'ready')
        throw new Error('Expected the automatic target to accept an explicit placement.');
      const candidateSource = applyRanges(sourceText, proposalResult.proposal.edits);
      const candidateIdentity = {
        ...context.currentIdentity,
        sourceText: candidateSource,
        buildIdentity: context.currentIdentity.buildIdentity + 1,
      };

      random.mockReturnValue(1);
      const movedCandidate = compileArtifact(candidateSource);
      const movedFixedNode = buildCircuitSchematicScene(movedCandidate).nodes.find(
        (node) => node.kind === 'producer' && (node.source?.start ?? -1) >= fixedStart,
      );
      expect(movedFixedNode?.placement).toMatchObject({ x: 25, y: 20 });
      expect(
        verifyPlacementCandidate(
          artifact,
          movedCandidate,
          proposalResult.proposal,
          candidateIdentity,
        ),
      ).toMatchObject({ ok: false, reason: expect.stringContaining('another authored placement') });

      random.mockReturnValue(0);
      const stableCandidate = compileArtifact(candidateSource);
      const verified = verifyPlacementCandidate(
        artifact,
        stableCandidate,
        proposalResult.proposal,
        candidateIdentity,
      );
      expect(verified.ok).toBe(true);

      const originlessCurrent = withoutLaterProducerPlacementOrigin(
        artifact,
        sourceText,
        'const fixed',
      );
      const originlessMovedCandidate = withoutLaterProducerPlacementOrigin(
        movedCandidate,
        candidateSource,
        'const fixed',
      );
      expect(
        verifyPlacementCandidate(
          originlessCurrent,
          originlessMovedCandidate,
          proposalResult.proposal,
          candidateIdentity,
        ),
      ).toMatchObject({
        ok: false,
        reason: expect.stringContaining('another authored placement'),
      });
    } finally {
      random.mockRestore();
    }
  });

  test('ignores source offsets on connector bindings and preserves nested raw configuration', () => {
    const sourceText = [
      "const A = Signal('virtual', 'signal-A');",
      'const target = CC(5 * A);',
      'const input = CC(1 * A);',
      'const output = new Network();',
      "const device = Entity('arithmetic-combinator').at(1, 2);",
      'device(input);',
      'output += device;',
    ].join('\n');
    const environment = syntheticArithmeticEnvironment();
    const { artifact, context } = automaticPlacementContext(sourceText, environment);
    const proposalResult = createPlacementEditProposal(context, { x: 12.5, y: -6 });
    if (proposalResult.kind !== 'ready')
      throw new Error('Expected the automatic target to accept an explicit placement.');
    const candidateSource = applyRanges(sourceText, proposalResult.proposal.edits);
    const candidate = compileArtifact(candidateSource, environment);
    const candidateIdentity = {
      ...context.currentIdentity,
      sourceText: candidateSource,
      buildIdentity: context.currentIdentity.buildIdentity + 1,
    };

    const baselineWithConfig = withRawEntityConfiguration(artifact, 'unchanged');
    expect(
      verifyPlacementCandidate(
        baselineWithConfig,
        withRawEntityConfiguration(candidate, 'unchanged'),
        proposalResult.proposal,
        candidateIdentity,
      ),
    ).toMatchObject({ ok: true });
    expect(
      verifyPlacementCandidate(
        baselineWithConfig,
        withRawEntityConfiguration(candidate, 'changed'),
        proposalResult.proposal,
        candidateIdentity,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('topology') });
  });

  test('accepts a candidate only when provenance, requested position, direction and topology match', () => {
    const sourceText =
      "const A = Signal('virtual', 'signal-A');\nconst input = new Network();\nconst output = input[A] + 1;";
    const { artifact, context } = automaticPlacementContext(sourceText);
    const result = createPlacementEditProposal(context, { x: 12.5, y: -6 });
    if (result.kind !== 'ready') throw new Error('Expected a placement proposal.');
    const candidateSource = applyRanges(sourceText, result.proposal.edits);
    const compilation = compileSourceProgram({ path: 'main.factorio.ts', text: candidateSource });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the candidate to compile.');
    const candidate = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);

    const candidateIdentity = {
      ...context.currentIdentity,
      sourceText: candidateSource,
      buildIdentity: context.currentIdentity.buildIdentity + 1,
    };
    const verified = verifyPlacementCandidate(
      artifact,
      candidate,
      result.proposal,
      candidateIdentity,
    );
    if (!verified.ok) throw new Error(verified.reason);
    expect(verified.candidate).toMatchObject({
      selectedNodeId: expect.any(String),
      requiresWarningAcceptance: false,
    });

    const wrongDirectionSource = candidateSource.replace('.at(12.5, -6)', '.at(12.5, -6, 4)');
    const wrongDirectionCompilation = compileSourceProgram({
      path: 'main.factorio.ts',
      text: wrongDirectionSource,
    });
    if (
      wrongDirectionCompilation.plan === undefined ||
      wrongDirectionCompilation.resolvedCircuit === undefined
    )
      throw new Error('Expected the wrong-direction candidate to compile.');
    expect(
      verifyPlacementCandidate(
        artifact,
        createSourceCircuitArtifact(
          wrongDirectionCompilation.plan,
          wrongDirectionCompilation.resolvedCircuit,
        ),
        result.proposal,
        { ...candidateIdentity, sourceText: wrongDirectionSource },
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('direction') });

    const changedTopologyCompilation = compileSourceProgram({
      path: 'main.factorio.ts',
      text: `${candidateSource}\nconst extra = input[A] + 2;`,
    });
    if (
      changedTopologyCompilation.plan === undefined ||
      changedTopologyCompilation.resolvedCircuit === undefined
    )
      throw new Error('Expected the changed-topology candidate to compile.');
    expect(
      verifyPlacementCandidate(
        artifact,
        createSourceCircuitArtifact(
          changedTopologyCompilation.plan,
          changedTopologyCompilation.resolvedCircuit,
        ),
        result.proposal,
        { ...candidateIdentity, sourceText: `${candidateSource}\nconst extra = input[A] + 2;` },
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('topology') });
  });

  test('keeps helper-created producers navigable but blocks a shared source-site edit', () => {
    const sourceText =
      "const A = Signal('virtual', 'signal-A');\nfunction place() { return CC(1 * A).at(5, 6); }\nconst first = place();\nconst second = place();";
    const compilation = compileSourceProgram({ path: 'main.factorio.ts', text: sourceText });
    if (compilation.plan === undefined || compilation.resolvedCircuit === undefined)
      throw new Error('Expected the shared helper fixture to compile.');
    const artifact = createSourceCircuitArtifact(compilation.plan, compilation.resolvedCircuit);
    const node = buildCircuitSchematicScene(artifact).nodes.find(
      (candidate) => candidate.kind === 'producer' && candidate.placement?.x === 5,
    );
    if (
      node?.id === undefined ||
      node.placement === undefined ||
      node.placementOrigin === undefined ||
      node.source === undefined
    )
      throw new Error('Expected a placed helper producer.');
    const identity = {
      sourceRevision: 7,
      sourceText,
      profileSelectionRevision: 3,
      buildIdentity: 11,
    };
    const context: PlacementEditContext = {
      workspace: true,
      sourceFileId: fileId,
      currentIdentity: identity,
      artifactIdentity: identity,
      sourceEditIdentity: 19,
      selectedNodeId: node.id,
      placement: node.placement,
      placementOrigin: node.placementOrigin,
      ...(node.placementOriginInstanceCount === undefined
        ? {}
        : { instanceCount: node.placementOriginInstanceCount }),
      sourceOrigin: node.source,
      sourceInstancePath: node.instancePath,
      sourceInstanceCount: 2,
    };

    expect(createPlacementEditProposal(context, { x: 9, y: 6 })).toMatchObject({
      kind: 'blocked',
      reason: expect.stringContaining('2 physical instances'),
    });
  });
});

describe('linked-project placement editing', () => {
  test('moves an automatic helper placement twice, applies only its owner file, and undoes cleanly', async () => {
    const project: SourceProjectSnapshot = {
      circuitEntry: 'src/main.ts',
      testEntry: 'tests/circuit.test.ts',
      files: [
        {
          path: 'src/main.ts',
          text: [
            "import { generated } from '../lib/generated.ts';",
            "import { authored } from '../lib/authored.ts';",
            'const output = new Network();',
            'output += generated;',
            'output += authored;',
          ].join('\n'),
        },
        {
          path: 'lib/generated.ts',
          text: [
            "const A = Signal('virtual', 'signal-A');",
            'const input = new Network();',
            'input += CC(2 * A);',
            'export const generated = input[A] + 1;',
          ].join('\n'),
        },
        {
          path: 'lib/authored.ts',
          text: [
            "const B = Signal('virtual', 'signal-B');",
            'export const authored = CC(3 * B).at(70, 80);',
          ].join('\n'),
        },
        { path: 'tests/circuit.test.ts', text: "test('linked project', () => {});" },
      ],
    };
    const originalGeneratedText = project.files.find(
      ({ path }) => path === 'lib/generated.ts',
    )!.text;
    const environment = syntheticArithmeticEnvironment();
    const baseline = compileProjectArtifact(project, environment);
    const node = buildCircuitSchematicScene(baseline).nodes.find(
      (candidate) =>
        candidate.kind === 'entity' &&
        candidate.source?.fileId === sourceFileId('lib/generated.ts'),
    );
    const physicalNode = buildPhysicalBlueprintScene(baseline).nodes.find(
      (candidate) => candidate.id === node?.id,
    );
    if (node?.id === undefined || node.source === undefined || physicalNode === undefined)
      throw new Error('Expected the generated helper Arithmetic placement.');

    const acceptedIdentity = {
      sourceRevision: 4,
      sourceText: project.files.find(({ path }) => path === project.circuitEntry)!.text,
      profileSelectionRevision: 2,
      buildIdentity: 7,
    };
    let projectSnapshot = project;
    let sourceEditIdentity = 12;
    const ownerFileId = sourceFileId('lib/generated.ts');
    const context: PlacementEditContext = {
      workspace: true,
      sourceFileId: ownerFileId,
      currentIdentity: acceptedIdentity,
      artifactIdentity: acceptedIdentity,
      sourceEditIdentity,
      projectSnapshot,
      selectedNodeId: node.id,
      placement: {
        x: physicalNode.position.x,
        y: physicalNode.position.y,
        direction: physicalNode.direction,
      },
      ...(node.placementOrigin === undefined ? {} : { placementOrigin: node.placementOrigin }),
      ...((node.placementOriginInstanceCount ?? node.sourceOriginInstanceCount) === undefined
        ? {}
        : { instanceCount: node.placementOriginInstanceCount ?? node.sourceOriginInstanceCount }),
      sourceOrigin: node.source,
      sourceInstancePath: node.instancePath,
      ...(node.sourceOriginInstanceCount === undefined
        ? {}
        : { sourceInstanceCount: node.sourceOriginInstanceCount }),
    };
    const currentContext = (): PlacementEditContext => ({
      ...context,
      sourceEditIdentity,
      projectSnapshot,
    });
    const ownerText = (): string =>
      projectSnapshot.files.find(({ path }) => path === 'lib/generated.ts')?.text ?? '';
    const editor: PlacementEditEditor = {
      getValue: ownerText,
      replaceRanges(ranges) {
        const updatedText = applyRanges(ownerText(), ranges);
        projectSnapshot = {
          ...projectSnapshot,
          files: projectSnapshot.files.map((file) =>
            file.path === 'lib/generated.ts' ? { ...file, text: updatedText } : file,
          ),
        };
        sourceEditIdentity += 1;
      },
    };
    const compileCandidate = async (
      proposal: PlacementEditProposal,
    ): Promise<PlacementCandidate> => {
      const candidateProject = placementCandidateProjectSnapshot(proposal);
      if (candidateProject === undefined) throw new Error('Expected a complete candidate project.');
      const candidateArtifact = compileProjectArtifact(candidateProject, environment);
      const candidateCircuitText = candidateProject.files.find(
        ({ path }) => path === candidateProject.circuitEntry,
      )?.text;
      if (candidateCircuitText === undefined)
        throw new Error('Candidate circuit entry is missing.');
      const verified = verifyPlacementCandidate(baseline, candidateArtifact, proposal, {
        ...acceptedIdentity,
        sourceText: candidateCircuitText,
        buildIdentity: acceptedIdentity.buildIdentity + 1,
      });
      if (!verified.ok) throw new Error(verified.reason);
      return verified.candidate;
    };
    const controller = createPlacementEditController(
      currentContext,
      editor,
      () => undefined,
      compileCandidate,
    );
    const settleCandidate = async (x: number, y: number): Promise<void> => {
      for (
        let attempt = 0;
        attempt < 12 &&
        (controller.state().proposal?.values.requested.x !== x ||
          controller.state().proposal?.values.requested.y !== y);
        attempt += 1
      )
        await Promise.resolve();
      if (
        controller.state().proposal?.values.requested.x !== x ||
        controller.state().proposal?.values.requested.y !== y
      )
        throw new Error(`Candidate did not settle: ${controller.state().status}`);
    };

    controller.preview(20, 30);
    await settleCandidate(20, 30);
    expect(controller.state().proposal?.values.requested).toEqual({ x: 20, y: 30 });
    controller.preview(40, 50);
    await settleCandidate(40, 50);
    expect(controller.state().proposal?.values.requested).toEqual({ x: 40, y: 50 });
    controller.apply();

    const appliedGeneratedText = ownerText();
    expect(appliedGeneratedText).toContain('.at(40, 50)');
    expect(projectSnapshot.files.find(({ path }) => path === 'src/main.ts')?.text).toBe(
      project.files.find(({ path }) => path === 'src/main.ts')?.text,
    );
    expect(projectSnapshot.files.find(({ path }) => path === 'lib/authored.ts')?.text).toBe(
      project.files.find(({ path }) => path === 'lib/authored.ts')?.text,
    );
    expect(projectSnapshot.files.find(({ path }) => path === 'tests/circuit.test.ts')?.text).toBe(
      project.files.find(({ path }) => path === 'tests/circuit.test.ts')?.text,
    );
    const appliedArtifact = compileProjectArtifact(projectSnapshot, environment);
    expect(
      buildPhysicalBlueprintScene(appliedArtifact).nodes.find(({ id }) => id === node.id)?.position,
    ).toEqual({ x: 40, y: 50 });

    controller.undo();
    expect(ownerText()).toBe(originalGeneratedText);
    expect(projectSnapshot.files).toEqual(project.files);
    expect(controller.state().undoAvailable).toBe(false);
  });

  test('unrelated source edits and owner renames invalidate previews', async () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    let projectSnapshot: NonNullable<PlacementEditContext['projectSnapshot']> = {
      circuitEntry: 'main.factorio.ts',
      files: [
        { path: 'main.factorio.ts', text: originalText },
        { path: 'lib/helper.ts', text: 'export const helper = 1;' },
      ],
    };
    let context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
      projectSnapshot,
    });
    let previewSignal: AbortSignal | undefined;
    const editor: PlacementEditEditor = {
      getValue: () =>
        projectSnapshot.files.find(({ path }) => path === 'main.factorio.ts')?.text ?? '',
      replaceRanges: vi.fn(),
    };
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
      (_proposal, signal) => {
        previewSignal = signal;
        return new Promise(() => undefined);
      },
    );

    controller.preview(8, 9);
    await Promise.resolve();
    projectSnapshot = {
      ...projectSnapshot,
      files: projectSnapshot.files.map((file) =>
        file.path === 'lib/helper.ts' ? { ...file, text: 'export const helper = 2;' } : file,
      ),
    };
    context = { ...context, projectSnapshot };
    controller.refresh();
    expect(previewSignal?.aborted).toBe(true);
    expect(controller.state().proposal).toBeUndefined();

    controller.preview(8, 9);
    await Promise.resolve();
    const helperEditSignal = previewSignal;
    projectSnapshot = { ...projectSnapshot, testEntry: 'lib/helper.ts' };
    context = { ...context, projectSnapshot };
    controller.refresh();
    expect(helperEditSignal?.aborted).toBe(true);
    expect(controller.state().proposal).toBeUndefined();

    controller.preview(8, 9);
    await Promise.resolve();
    const ownerRenameSignal = previewSignal;
    projectSnapshot = {
      ...projectSnapshot,
      circuitEntry: 'src/renamed.ts',
      files: projectSnapshot.files.map((file) =>
        file.path === 'main.factorio.ts' ? { ...file, path: 'src/renamed.ts' } : file,
      ),
    };
    context = { ...context, projectSnapshot };
    controller.refresh();
    expect(ownerRenameSignal?.aborted).toBe(true);
    expect(controller.state().proposal).toBeUndefined();
  });
});

describe('placement edit controls and undo', () => {
  test('opening another project file does not invalidate a placement preview', async () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    let context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    let resolveCandidate: ((candidate: PlacementCandidate) => void) | undefined;
    let previewSignal: AbortSignal | undefined;
    const editor: PlacementEditEditor = {
      getValue: () => originalText,
      replaceRanges: vi.fn(),
    };
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
      (_proposal, signal) => {
        previewSignal = signal;
        return new Promise((resolve) => {
          resolveCandidate = resolve;
        });
      },
    );

    controller.preview(8, 9);
    await Promise.resolve();
    await Promise.resolve();
    expect(previewSignal?.aborted).toBe(false);

    controller.refresh();

    expect(previewSignal?.aborted).toBe(false);
    expect(controller.state().compilingCandidate).toBe(true);
    controller.cancel();
    expect(previewSignal?.aborted).toBe(true);
    resolveCandidate?.({} as PlacementCandidate);
    await Promise.resolve();
    expect(editor.replaceRanges).not.toHaveBeenCalled();
  });

  test('Apply and Undo edit exactly the placement owner file in a linked project', () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    const circuitText = "import { output } from './lib/helper.ts';";
    const ownerPath = 'lib/helper.ts';
    const ownerId = sourceFileId(ownerPath);
    let projectSnapshot: NonNullable<PlacementEditContext['projectSnapshot']> = {
      circuitEntry: 'main.factorio.ts',
      files: [
        { path: 'main.factorio.ts', text: circuitText },
        { path: ownerPath, text: originalText },
        { path: 'lib/other.ts', text: originalText },
      ],
    };
    const entryIdentity = {
      sourceRevision: 7,
      sourceText: circuitText,
      profileSelectionRevision: 3,
      buildIdentity: 11,
    };
    const originalContext = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    const moveSpan = <T extends { readonly fileId: unknown }>(value: T) => ({
      ...value,
      fileId: ownerId,
    });
    let context: PlacementEditContext = {
      ...originalContext,
      sourceFileId: ownerId,
      currentIdentity: entryIdentity,
      artifactIdentity: entryIdentity,
      projectSnapshot,
      placementOrigin: {
        ...originalContext.placementOrigin!,
        source: moveSpan(originalContext.placementOrigin!.source!),
        receiver: moveSpan(originalContext.placementOrigin!.receiver!),
        arguments: originalContext.placementOrigin!.arguments!.map(moveSpan),
      },
    };
    const ownerText = (): string =>
      projectSnapshot.files.find(({ path }) => path === ownerPath)?.text ?? '';
    const editor: PlacementEditEditor = {
      getValue: ownerText,
      replaceRanges: vi.fn((ranges) => {
        const updatedText = applyRanges(ownerText(), ranges);
        projectSnapshot = {
          ...projectSnapshot,
          files: projectSnapshot.files.map((file) =>
            file.path === ownerPath ? { ...file, text: updatedText } : file,
          ),
        };
        context = {
          ...context,
          projectSnapshot,
          sourceEditIdentity: context.sourceEditIdentity + 1,
        };
      }),
    };
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
    );

    controller.preview(8, 9);
    controller.apply();
    expect(ownerText()).toContain('input.at(8, 9)');
    expect(projectSnapshot.files.find(({ path }) => path === 'main.factorio.ts')?.text).toBe(
      circuitText,
    );
    expect(projectSnapshot.files.find(({ path }) => path === 'lib/other.ts')?.text).toBe(
      originalText,
    );
    expect(controller.state().undoAvailable).toBe(true);
    controller.undo();

    expect(ownerText()).toBe(originalText);
    expect(projectSnapshot.files.find(({ path }) => path === 'main.factorio.ts')?.text).toBe(
      circuitText,
    );
    expect(projectSnapshot.files.find(({ path }) => path === 'lib/other.ts')?.text).toBe(
      originalText,
    );
    expect(editor.replaceRanges).toHaveBeenCalledTimes(2);
    expect(controller.state().undoAvailable).toBe(false);
  });

  test('keeps the last verified candidate through replacement failure and applies only the latest drop', async () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    let context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    let text = originalText;
    const pending: {
      readonly proposal: PlacementEditProposal;
      readonly signal: AbortSignal;
      readonly resolve: (candidate: PlacementCandidate) => void;
      readonly reject: (error: Error) => void;
    }[] = [];
    const editor: PlacementEditEditor = {
      getValue: () => text,
      replaceRanges: vi.fn((ranges) => {
        text = applyRanges(text, ranges);
        context = {
          ...context,
          currentIdentity: {
            ...context.currentIdentity,
            sourceRevision: context.currentIdentity.sourceRevision + 1,
            sourceText: text,
          },
          sourceEditIdentity: context.sourceEditIdentity + 1,
        };
      }),
    };
    const controls = fakeControls();
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
      (proposal, signal) =>
        new Promise((resolve, reject) => {
          pending.push({ proposal, signal, resolve, reject });
        }),
    );
    bindPlacementEditControls(controls, controller);
    const candidateFor = (
      request: (typeof pending)[number],
      options: { readonly requiresWarningAcceptance: boolean; readonly buildIdentity: number },
    ): PlacementCandidate => ({
      artifact: {} as PlacementCandidate['artifact'],
      identity: {
        ...request.proposal.context.currentIdentity,
        sourceText: request.proposal.resultText,
        buildIdentity: options.buildIdentity,
      },
      selectedNodeId: request.proposal.context.selectedNodeId!,
      warnings: [],
      requiresWarningAcceptance: options.requiresWarningAcceptance,
      warningSummary: options.requiresWarningAcceptance ? 'modeled overlap' : '',
    });
    const settle = async (): Promise<void> => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    controls.x.value = '8';
    controls.y.value = '9';
    await controls.preview.fire('click');
    await settle();
    const first = pending[0];
    if (first === undefined) throw new Error('Expected the first candidate compile.');
    const verified = candidateFor(first, { requiresWarningAcceptance: true, buildIdentity: 2 });
    first.resolve(verified);
    await settle();
    expect(controller.state()).toMatchObject({
      proposal: { values: { requested: { x: 8, y: 9 } } },
      candidate: verified,
      warningAccepted: false,
    });
    controller.acceptWarnings(true);

    controls.x.value = '10';
    controls.y.value = '11';
    await controls.preview.fire('click');
    await settle();
    const failedReplacement = pending[1];
    if (failedReplacement === undefined) throw new Error('Expected the replacement compile.');
    expect(controller.state()).toMatchObject({
      compilingCandidate: true,
      candidate: verified,
      warningAccepted: false,
    });
    expect(controller.state().proposal).toBeUndefined();
    await controls.apply.fire('click');
    controller.acceptWarnings(true);
    expect(editor.replaceRanges).not.toHaveBeenCalled();
    expect(controller.state().warningAccepted).toBe(false);
    failedReplacement.reject(new Error('verification rejected'));
    await settle();
    expect(controller.state()).toMatchObject({
      candidate: verified,
      compilingCandidate: false,
      warningAccepted: false,
    });
    expect(controller.state().proposal).toBeUndefined();
    expect(controller.state().status).toContain('verification rejected');
    context = { ...context, workspace: false };
    controller.refresh();
    expect(controller.state().candidate).toBeUndefined();
    expect(text).toBe(originalText);
    context = { ...context, workspace: true };

    controls.x.value = '12';
    controls.y.value = '13';
    await controls.preview.fire('click');
    await settle();
    const obsolete = pending[2];
    controls.x.value = '14';
    controls.y.value = '15';
    await controls.preview.fire('click');
    await settle();
    const latest = pending[3];
    if (obsolete === undefined || latest === undefined)
      throw new Error('Expected both superseded and latest candidate compiles.');
    expect(obsolete.signal.aborted).toBe(true);
    obsolete.resolve(candidateFor(obsolete, { requiresWarningAcceptance: true, buildIdentity: 3 }));
    await settle();
    expect(controller.state().compilingCandidate).toBe(true);
    const latestCandidate = candidateFor(latest, {
      requiresWarningAcceptance: false,
      buildIdentity: 4,
    });
    latest.resolve(latestCandidate);
    await settle();
    expect(controller.state()).toMatchObject({
      proposal: { values: { requested: { x: 14, y: 15 } } },
      candidate: latestCandidate,
      warningAccepted: true,
      compilingCandidate: false,
    });
    expect(text).toBe(originalText);
    await controls.apply.fire('click');
    expect(text).toContain('input.at(14, 15)');
    expect(editor.replaceRanges).toHaveBeenCalledTimes(1);
    controller.undo();
    expect(text).toBe(originalText);
    expect(editor.replaceRanges).toHaveBeenCalledTimes(2);
  });

  test('discards a verified candidate when the selected profile revision changes', async () => {
    const callText = 'input.at(1, 2)';
    const sourceText = `const output = ${callText};`;
    let context = contextFor(sourceText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    const editor: PlacementEditEditor = {
      getValue: () => sourceText,
      replaceRanges: vi.fn(),
    };
    let resolveCompile: ((candidate: PlacementCandidate) => void) | undefined;
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
      () =>
        new Promise((resolve) => {
          resolveCompile = resolve;
        }),
    );
    const settle = async (): Promise<void> => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    controller.preview(8, 9);
    await settle();
    const candidate: PlacementCandidate = {
      artifact: {} as PlacementCandidate['artifact'],
      identity: context.currentIdentity,
      selectedNodeId: context.selectedNodeId!,
      warnings: [],
      requiresWarningAcceptance: false,
      warningSummary: '',
    };
    if (resolveCompile === undefined) throw new Error('Expected candidate compilation to start.');
    resolveCompile(candidate);
    await settle();
    expect(controller.state().candidate).toBe(candidate);

    context = {
      ...context,
      currentIdentity: {
        ...context.currentIdentity,
        profileSelectionRevision: context.currentIdentity.profileSelectionRevision + 1,
      },
    };
    controller.refresh();
    expect(controller.state().candidate).toBeUndefined();
    expect(controller.state().proposal).toBeUndefined();
    expect(controller.state().status).toContain('stale');
    expect(editor.replaceRanges).not.toHaveBeenCalled();
  });

  test('cancels stale candidate replies and requires explicit warning acceptance', async () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    let context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    let text = originalText;
    const completions: ((candidate: PlacementCandidate) => void)[] = [];
    const signals: AbortSignal[] = [];
    const candidate: PlacementCandidate = {
      artifact: {} as PlacementCandidate['artifact'],
      identity: context.currentIdentity,
      selectedNodeId: context.selectedNodeId!,
      warnings: [],
      requiresWarningAcceptance: true,
      warningSummary: 'BPPLACE001: pinned overlap',
    };
    const editor: PlacementEditEditor = {
      getValue: () => text,
      replaceRanges: vi.fn((ranges) => {
        text = applyRanges(text, ranges);
        context = {
          ...context,
          currentIdentity: {
            ...context.currentIdentity,
            sourceRevision: context.currentIdentity.sourceRevision + 1,
            sourceText: text,
          },
          sourceEditIdentity: context.sourceEditIdentity + 1,
        };
      }),
    };
    const controls = fakeControls();
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
      (_proposal, signal) =>
        new Promise((resolve) => {
          signals.push(signal);
          completions.push(resolve);
        }),
    );
    bindPlacementEditControls(controls, controller);
    controls.x.value = '8';
    controls.y.value = '9';

    await controls.preview.fire('click');
    expect(controller.state().compilingCandidate).toBe(true);
    await controls.cancel.fire('click');
    expect(signals[0]?.aborted).toBe(true);
    completions[0]?.(candidate);
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state().candidate).toBeUndefined();

    await controls.preview.fire('click');
    context = {
      ...context,
      currentIdentity: {
        ...context.currentIdentity,
        sourceText: originalText.replace('output', 'result'),
      },
    };
    controller.refresh();
    expect(signals[1]?.aborted).toBe(true);
    completions[1]?.(candidate);
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state().candidate).toBeUndefined();

    context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    await controls.preview.fire('click');
    completions[2]?.(candidate);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(controller.state()).toMatchObject({
      candidate: { requiresWarningAcceptance: true },
      warningAccepted: false,
    });
    await controls.apply.fire('click');
    expect(editor.replaceRanges).not.toHaveBeenCalled();
    controller.acceptWarnings(true);
    await controls.apply.fire('click');
    expect(text).toContain('input.at(8, 9)');
    expect(editor.replaceRanges).toHaveBeenCalledTimes(1);
  });

  test('Preview, Apply, Cancel and Undo callbacks edit once and retain a guarded inverse', async () => {
    const callText = 'input.at(-16, 20, Direction.North)';
    const originalText = `const output = ${callText};`;
    let context = contextFor(originalText, callText, 'input', ['-16', '20', 'Direction.North']);
    let text = originalText;
    let changes = 0;
    let controller: ReturnType<typeof createPlacementEditController>;
    const editor: PlacementEditEditor = {
      getValue: () => text,
      replaceRanges: vi.fn((ranges) => {
        text = applyRanges(text, ranges);
        context = {
          ...context,
          currentIdentity: {
            ...context.currentIdentity,
            sourceRevision: context.currentIdentity.sourceRevision + 1,
            sourceText: text,
          },
          sourceEditIdentity: context.sourceEditIdentity + 1,
        };
        changes += 1;
        controller.sourceChanged();
      }),
    };
    const controls = fakeControls();
    const states: PlacementEditControllerState[] = [];
    controller = createPlacementEditController(
      () => context,
      editor,
      (state) => states.push(state),
    );
    bindPlacementEditControls(controls, controller);
    controls.x.value = '7.5';
    controls.y.value = '-3';

    await controls.preview.fire('click');
    expect(text).toBe(originalText);
    expect(controller.state().proposal?.values.requested).toEqual({ x: 7.5, y: -3 });
    await controls.cancel.fire('click');
    expect(controller.state().proposal).toBeUndefined();
    await controls.preview.fire('click');
    await controls.apply.fire('click');
    expect(text).toContain('input.at(7.5, -3, Direction.North)');
    expect(changes).toBe(1);
    expect(controller.state().undoAvailable).toBe(true);

    // Replacing the editor instance without changing the source keeps the inverse usable.
    controller.invalidateProposal('Preview cleared because the editor mode changed.');
    expect(controller.state().undoAvailable).toBe(true);
    await controls.undo.fire('click');
    expect(text).toBe(originalText);
    expect(changes).toBe(2);
    expect(controller.state().undoAvailable).toBe(false);
    expect(states.some(({ proposal }) => proposal !== undefined)).toBe(true);
    expect(changes).toBe(2);
  });

  test('rejects same-length stale Apply and invalidates Undo after any later source change', async () => {
    const callText = 'input.at(1, 2)';
    const originalText = `const output = ${callText};`;
    let context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    let text = originalText;
    const editor: PlacementEditEditor = {
      getValue: () => text,
      replaceRanges: vi.fn((ranges) => {
        text = applyRanges(text, ranges);
        context = {
          ...context,
          currentIdentity: {
            ...context.currentIdentity,
            sourceRevision: context.currentIdentity.sourceRevision + 1,
            sourceText: text,
          },
          sourceEditIdentity: context.sourceEditIdentity + 1,
        };
        controller.sourceChanged();
      }),
    };
    const controls = fakeControls();
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
    );
    bindPlacementEditControls(controls, controller);
    controls.x.value = '8';
    controls.y.value = '9';

    await controls.preview.fire('click');
    context = {
      ...context,
      currentIdentity: {
        ...context.currentIdentity,
        sourceText: originalText.replace('output', 'result'),
      },
    };
    await controls.apply.fire('click');
    expect(editor.replaceRanges).not.toHaveBeenCalled();
    expect(controller.state().proposal).toBeUndefined();
    expect(controller.state().status).toContain('stale');

    context = contextFor(originalText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    await controller.preview(8, 9);
    controller.apply();
    expect(controller.state().undoAvailable).toBe(true);
    controller.sourceChanged();
    expect(controller.state().undoAvailable).toBe(false);
    controller.undo();
    expect(editor.replaceRanges).toHaveBeenCalledTimes(1);
  });

  test('a no-op preview never applies or schedules source change', async () => {
    const callText = 'input.at(-16, 20)';
    const sourceText = `const output = ${callText};`;
    let context = contextFor(sourceText, callText, 'input', ['-16', '20']);
    const editor: PlacementEditEditor = {
      getValue: () => sourceText,
      replaceRanges: vi.fn(),
    };
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
    );

    await controller.preview(-16, 20);
    controller.apply();

    expect(controller.state().proposal).toBeUndefined();
    expect(controller.state().undoAvailable).toBe(false);
    expect(editor.replaceRanges).not.toHaveBeenCalled();
  });

  test('clears a completed preview when the selection is invalidated', () => {
    const callText = 'input.at(1, 2)';
    const sourceText = `const output = ${callText};`;
    const context = contextFor(sourceText, callText, 'input', ['1', '2'], {
      placement: { x: 1, y: 2 },
    });
    const editor: PlacementEditEditor = {
      getValue: () => sourceText,
      replaceRanges: vi.fn(),
    };
    const controller = createPlacementEditController(
      () => context,
      editor,
      () => undefined,
    );

    controller.preview(8, 9);
    controller.invalidateProposal('Preview cleared because the selection changed.');

    expect(controller.state().proposal).toBeUndefined();
    expect(controller.state().status).toContain('selection changed');
  });
});
