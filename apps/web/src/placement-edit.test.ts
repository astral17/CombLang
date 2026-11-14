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
import { compileSourceProgram } from '@comblang/runtime/source-compilation';

import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import {
  bindPlacementEditControls,
  createPlacementEditController,
  createPlacementEditProposal,
  type PlacementEditContext,
  type PlacementEditControllerState,
  type PlacementEditEditor,
  type PlacementEditOrigin,
  type PlacementEditRange,
} from './placement-edit.js';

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

function span(text: string, value: string, from = 0) {
  const start = text.indexOf(value, from);
  if (start < 0) throw new Error(`Missing fixture span: ${value}`);
  return { fileId, start, end: start + value.length };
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

function applyRanges(source: string, ranges: readonly PlacementEditRange[]): string {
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

describe('placement edit controls and undo', () => {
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
