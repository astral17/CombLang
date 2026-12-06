import { describe, expect, test } from 'vitest';
import type { PlacementOrigin } from '@comblang/compiler/ir';
import { sourceFileId } from '@comblang/shared';

import { schematicDirectionLabel } from './circuit-schematic-inspector.js';
import { inspectPlacementOrigin } from './circuit-schematic-placement.js';

test('labels physical placement directions using Factorio cardinal values', () => {
  expect([0, 4, 8, 12, 2, undefined].map(schematicDirectionLabel)).toEqual([
    'North',
    'East',
    'South',
    'West',
    'Direction 2',
    'Not specified',
  ]);
});

const fileId = sourceFileId('main.factorio.ts');

function directOrigin(text: string, call: string, arguments_: readonly string[]): PlacementOrigin {
  const callStart = text.indexOf(call);
  let argumentStart = callStart;
  const spans = arguments_.map((argument) => {
    const start = text.indexOf(argument, argumentStart);
    argumentStart = start + argument.length;
    return { fileId, start, end: start + argument.length };
  });
  return {
    kind: 'direct',
    source: { fileId, start: callStart, end: callStart + call.length },
    receiver: {
      fileId,
      start: callStart,
      end: callStart + text.slice(callStart, text.indexOf('.at', callStart)).length,
    },
    arguments: spans,
    instancePath: [],
  };
}

describe('read-only schematic placement inspection', () => {
  test('recognizes signed and separated numeric coordinates and leaves direction expressions intact', () => {
    const text = 'const placed = input.at(-0x10, 1_000, Direction.North);';
    const origin = directOrigin(text, 'input.at(-0x10, 1_000, Direction.North)', [
      '-0x10',
      '1_000',
      'Direction.North',
    ]);
    const inspection = inspectPlacementOrigin(origin, 1, text, fileId, true);

    expect(inspection.sourceRange).toBeDefined();
    expect(inspection.reason).toContain('readable literal x/y arguments');
    expect(inspection.reason).toContain('direction expression remains unchanged');
  });

  test('does not infer editability from variables or arithmetic expressions', () => {
    const text = 'input.at(x + 1, y * 2)';
    const origin = directOrigin(text, text, ['x + 1', 'y * 2']);

    expect(inspectPlacementOrigin(origin, 1, text, fileId, true).reason).toContain(
      'variables or expressions',
    );
  });

  test('reports shared source sites and unavailable extracted calls', () => {
    const sharedText = 'return producer.at(1, 2);';
    const shared = directOrigin(sharedText, 'producer.at(1, 2)', ['1', '2']);
    expect(inspectPlacementOrigin(shared, 3, sharedText, fileId, true).reason).toContain(
      'affects 3 physical instances',
    );

    const text = 'const place = producer.at; place(1, 2);';
    const call = 'place(1, 2)';
    const callStart = text.indexOf(call);
    const extracted: PlacementOrigin = {
      kind: 'unavailable',
      source: { fileId, start: callStart, end: callStart + call.length },
      instancePath: [],
      reason: 'method-extraction',
    };
    const inspection = inspectPlacementOrigin(extracted, 1, text, fileId, true);
    expect(inspection.reason).toContain('method-extraction');
    expect(text.slice(inspection.sourceRange!.start, inspection.sourceRange!.end)).toBe(call);
  });

  test('disables inherited, stale and foreign placement navigation', () => {
    const text = 'input.at(1, 2)';
    const direct = directOrigin(text, text, ['1', '2']);
    const inherited: PlacementOrigin = { kind: 'inherited', instancePath: [], reason: 'inherited' };

    expect(inspectPlacementOrigin(inherited, 1, text, fileId, true).sourceRange).toBeUndefined();
    expect(inspectPlacementOrigin(direct, 1, text, fileId, false).reason).toContain('stale');
    expect(
      inspectPlacementOrigin(
        { ...direct, source: { ...direct.source!, fileId: sourceFileId('other.ts') } },
        1,
        text,
        fileId,
        true,
      ).sourceRange,
    ).toBeUndefined();
  });
});
