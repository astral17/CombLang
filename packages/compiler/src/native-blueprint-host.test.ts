import { Signal } from '@comblang/factorio';
import type { NetworkId, ProducerId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { generateBlueprintJson } from './blueprint-json.js';
import {
  emitBoundedNativeBlueprintJson,
  type NativeBlueprintHostJsonLimits,
} from './native-blueprint-host.js';
import type { NativeCircuitIr } from './ir.js';

const network = 'network:host-json-test' as NetworkId;
const producer = 'producer:host-json-test' as ProducerId;
const provenance = { instancePath: [], expansionStack: [] };
const projectionOptions = { label: 'bounded-decider', maxDeciderConditionRows: 8 };
const limits: NativeBlueprintHostJsonLimits = {
  maxJsonDepth: 128,
  maxJsonNodes: 1_000,
  maxAggregateStringBytes: 65_536,
  maxEmittedBytes: 65_536,
};

const ir: NativeCircuitIr = {
  format: 'comblang-ncir',
  networks: [{ id: network, name: 'input-output', color: 'red', fixedColor: 'red', provenance }],
  entities: [],
  producers: [
    {
      id: producer,
      kind: 'decider',
      config: {
        condition: {
          kind: 'compare',
          left: { kind: 'wildcard', value: 'each', refKind: 'single', network },
          comparator: '=',
          right: { kind: 'constant', value: 1 },
        },
        outputs: [
          {
            mode: 'constant',
            signal: { kind: 'signal', signal: Signal('virtual', 'signal-A') },
            value: 1,
          },
        ],
        elseOutputs: [],
      },
      destinations: [network],
      provenance,
      placement: { x: 0, y: 0 },
    },
  ],
};

describe('bounded host native blueprint JSON emission', () => {
  test('shares explicit projection/emitter limits and returns byte-accounted JSON', () => {
    const emission = emitBoundedNativeBlueprintJson(ir, projectionOptions, limits);
    const parsed = JSON.parse(emission.json);
    expect(parsed).toEqual(generateBlueprintJson(ir, { label: projectionOptions.label }));
    expect(emission.emittedBytes).toBe(new TextEncoder().encode(emission.json).byteLength);
    expect(emission.entityCount).toBe(1);
    expect(emission.wireCount).toBe(1);
    expect(parsed.blueprint.entities[0].control_behavior.decider_conditions.else_outputs).toEqual(
      [],
    );
  });

  test('rejects explicit depth, node, aggregate-string and emitted-byte budgets', () => {
    expect(() =>
      emitBoundedNativeBlueprintJson(ir, projectionOptions, {
        ...limits,
        maxJsonDepth: 1,
      }),
    ).toThrowError(expect.objectContaining({ message: expect.stringContaining('depth limit') }));
    expect(() =>
      emitBoundedNativeBlueprintJson(ir, projectionOptions, {
        ...limits,
        maxJsonNodes: 1,
      }),
    ).toThrowError(expect.objectContaining({ message: expect.stringContaining('node limit') }));
    expect(() =>
      emitBoundedNativeBlueprintJson(ir, projectionOptions, {
        ...limits,
        maxAggregateStringBytes: 8,
      }),
    ).toThrowError(
      expect.objectContaining({ message: expect.stringContaining('string byte limit') }),
    );
    expect(() =>
      emitBoundedNativeBlueprintJson(ir, projectionOptions, {
        ...limits,
        maxEmittedBytes: 1,
      }),
    ).toThrowError(
      expect.objectContaining({ message: expect.stringContaining('emitted byte limit') }),
    );
  });

  test('keeps the ordinary public blueprint projection on its default validation policy', () => {
    expect(generateBlueprintJson(ir, { label: projectionOptions.label })).toEqual(
      JSON.parse(emitBoundedNativeBlueprintJson(ir, projectionOptions, limits).json),
    );
  });
});
