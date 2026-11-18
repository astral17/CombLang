import { describe, expect, test } from 'vitest';

import { sourceFileId, sourceSpan } from '@comblang/shared';
import type { CircuitProducerNode } from '@comblang/compiler/ir';
import { compileSourceProgram } from '@comblang/runtime/source-compilation';

import { buildCircuitSchematicScene } from './circuit-schematic-data.js';
import { createSourceCircuitArtifact } from './source-circuit-artifact.js';
import { blueprintJsonForArtifact } from './blueprint-demo.js';
import {
  sourceCommentPreviewByOwner,
  sourceCommentPreviewForSelection,
} from './source-comment-preview.js';

const path = 'main.factorio.ts';
const fileId = sourceFileId(path);

describe('source comment preview', () => {
  test('maps a current compiled producer to its selected schematic owner without changing export', () => {
    const sourceText = `const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
// Keeps the arithmetic result readable.
output += input[A] + 1; // arithmetic facet
// Keeps the configured signal visible.
output += CC(2 * A); // constant facet
// Documents the gate behavior.
output += when(input[A] > 0).then(input[A]); // decider facet
// Documents the selected input signal.
output += Selector({ input, operation: 'select', index: 1 }); // selector facet
`;
    const compiled = compileSourceProgram({ path, text: sourceText });
    expect(compiled.pipelineDiagnostics).toEqual([]);
    if (compiled.plan === undefined || compiled.resolvedCircuit === undefined)
      throw new Error('Expected the constant producer fixture to compile.');

    const artifact = createSourceCircuitArtifact(compiled.plan, compiled.resolvedCircuit);
    const producers = artifact.execution.circuit.ir.producers;
    const expectedDescriptions: Readonly<Record<string, string>> = {
      arithmetic: 'Keeps the arithmetic result readable.\narithmetic facet',
      constant: 'Keeps the configured signal visible.\nconstant facet',
      decider: 'Documents the gate behavior.\ndecider facet',
      selector: 'Documents the selected input signal.\nselector facet',
    };
    const scene = buildCircuitSchematicScene(artifact);
    const blueprintBefore = structuredClone(blueprintJsonForArtifact(artifact));
    const previews = sourceCommentPreviewByOwner(sourceText, fileId, producers);
    for (const [kind, expected] of Object.entries(expectedDescriptions)) {
      const producer = producers.find((candidate) => candidate.kind === kind);
      if (producer === undefined) throw new Error(`Expected a ${kind} producer.`);
      const ownerId =
        producer.entityId === undefined
          ? `producer:${String(producer.id)}`
          : `entity:${String(producer.entityId)}`;
      expect(scene.nodes.some((node) => node.id === ownerId)).toBe(true);
      expect(sourceCommentPreviewForSelection(previews, ownerId, true)).toBe(expected);
      expect(sourceCommentPreviewForSelection(previews, ownerId, false)).toBeUndefined();
    }

    expect(blueprintJsonForArtifact(artifact)).toEqual(blueprintBefore);
  });

  test('uses the linked Entity as the display owner for a producer facet', () => {
    const sourceText = '// Facet description\nconst output = CC(1);\n';
    const start = sourceText.indexOf('CC(1)');
    const producer = {
      id: 'producer:facet',
      kind: 'constant',
      entityId: 'entity:physical',
      provenance: {
        source: sourceSpan(fileId, start, start + 'CC(1)'.length),
        instancePath: [],
        expansionStack: [],
      },
    } as unknown as CircuitProducerNode;

    const previews = sourceCommentPreviewByOwner(sourceText, fileId, [producer]);

    expect(previews.get('entity:entity:physical')).toBe('Facet description');
    expect(previews.has('producer:producer:facet')).toBe(false);
  });
});
