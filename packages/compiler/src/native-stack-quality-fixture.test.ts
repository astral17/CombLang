import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

const fixtureText = readFileSync(
  new URL('./fixtures/native-stack-quality-placed.blueprint.json', import.meta.url),
  'utf8',
);
const fixture = JSON.parse(fixtureText) as {
  readonly blueprint: {
    readonly entities: readonly Record<string, any>[];
    readonly wires: readonly (readonly number[])[];
    readonly [key: string]: unknown;
  };
};
const provenance = JSON.parse(
  readFileSync(
    new URL('./fixtures/native-stack-quality-placed.provenance.json', import.meta.url),
    'utf8',
  ),
) as {
  readonly hashes: Record<string, string>;
  readonly anchorEntity: number;
  readonly deviceRoles: readonly {
    readonly role: string;
    readonly entityNumber: number;
    readonly prototype: string;
    readonly relativePosition: readonly [number, number];
    readonly direction?: number;
  }[];
  readonly wireRoles: readonly (readonly [string, string, number, number])[];
  readonly rootMarkers: readonly {
    readonly type: string;
    readonly name: string;
    readonly quality: string;
    readonly count: number;
  }[];
  readonly independentControls: readonly {
    readonly signal: string;
    readonly formula: string;
    readonly original: number;
    readonly observed: number;
  }[];
  readonly numericObservations: readonly {
    readonly role: string;
    readonly entityNumber: number;
    readonly fieldPath: string;
    readonly expression: string;
    readonly original: number;
    readonly observed: number;
  }[];
  readonly qualityObservations: readonly {
    readonly entityNumber: number;
    readonly fieldPath: string;
    readonly sourceQuality: string;
    readonly actualQuality: string;
  }[];
  readonly limits: readonly string[];
};

function entity(number: number): Record<string, any> {
  const found = fixture.blueprint.entities.find((row) => row.entity_number === number);
  if (found === undefined) throw new Error(`Missing placed entity ${number}.`);
  return found;
}

function pathValue(root: unknown, path: string): unknown {
  const tokens = path.match(/[^.[\]]+|\[[^\]]+\]/g) ?? [];
  let current = root as any;
  for (const token of tokens) {
    const key = token.startsWith('[') ? token.slice(1, -1) : token;
    if (Array.isArray(current) && !/^\d+$/.test(key)) {
      current = current.find((row: Record<string, unknown>) => row.name === key);
    } else {
      current = current[/^\d+$/.test(key) ? Number(key) : key];
    }
  }
  return current;
}

function qualityOf(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object' || !('name' in value)) return undefined;
  return 'quality' in value && typeof value.quality === 'string' ? value.quality : 'normal';
}

describe('captured native stack-size and quality fixture', () => {
  test('pins the exact placed export and bounded capture provenance', () => {
    expect(createHash('sha256').update(fixtureText).digest('hex')).toBe(
      'a32e70f51fd7a1aae46bfa57d88e2ec6b0c294f5bce788dfea29f13a0d8df770',
    );
    expect(provenance.hashes).toEqual({
      rawReportSha256: '603ef380aa315c63cf567e56ffcbabb6afc9614ef19f90a89c05616134d519b6',
      sourceSha256: 'fd92832d094372b7f3c6f66f29bc3a60fc39b379761ca182804914b4ae5232e5',
      inputBlueprintSha256: 'eb028a2e602d7b4a84d2ff7751ef4dc9e0b178c638c3650c18ba14a065caadcb',
      inputExchangeSha256: 'd929b527b10b4566d430ef7f610ef218973073de93deee42573e91efa237a8e9',
      placedBlueprintSha256: 'a32e70f51fd7a1aae46bfa57d88e2ec6b0c294f5bce788dfea29f13a0d8df770',
    });
    expect(Object.keys(fixture.blueprint).sort()).toEqual([
      'entities',
      'icons',
      'item',
      'version',
      'wires',
    ]);
    expect(provenance.limits).toHaveLength(3);
    expect(provenance.limits.join(' ')).toContain(
      'does not imply local full-configuration equality',
    );
  });

  test('pins every native role, anchor-relative position, direction, and wire attachment', () => {
    expect(fixture.blueprint.entities).toHaveLength(16);
    expect(provenance.deviceRoles).toHaveLength(16);
    const anchor = entity(provenance.anchorEntity).position;
    for (const role of provenance.deviceRoles) {
      const placed = entity(role.entityNumber);
      expect(placed.name).toBe(role.prototype);
      expect([placed.position.x - anchor.x, placed.position.y - anchor.y]).toEqual(
        role.relativePosition,
      );
      expect(placed.direction ?? 0).toBe(role.direction ?? 0);
    }
    expect(fixture.blueprint.wires).toHaveLength(7);
    expect(provenance.wireRoles.map(([, , from, to]) => [from, 1, to, 1])).toEqual(
      fixture.blueprint.wires,
    );
    expect(provenance.wireRoles.map(([fromRole, toRole]) => [fromRole, toRole])).toEqual([
      ['arithmetic-quality-input', 'arithmetic-quality'],
      ['selector-numeric-input', 'selector-numeric'],
      ['arithmetic-numeric-input', 'arithmetic-numeric'],
      ['selector-quality-input', 'selector-quality'],
      ['decider-quality-input', 'decider-quality'],
      ['selector-count-input', 'selector-count'],
      ['decider-numeric-input', 'decider-numeric'],
    ]);
  });

  test('pins direct/composed numeric fields, retained fluid original, roots, controls, and nine qualities', () => {
    const numericBoard = entity(2).control_behavior;
    const numeric = provenance.numericObservations;
    expect(numeric.map(({ role, original, observed }) => [role, original, observed])).toEqual([
      ['constant-direct-stack-size', 2, 50],
      ['constant-composed-stack-size', 3, 203],
      ['arithmetic-second-constant', 2, 50],
      ['decider-threshold', 2, 50],
      ['decider-then-weight', 2, 50],
      ['decider-else-weight', 3, 203],
      ['selector-index-constant', 3, 203],
      ['nostack-fluid-stack-size', 4, 4],
    ]);
    for (const observation of numeric) {
      const actual = pathValue(
        entity(observation.entityNumber).control_behavior,
        observation.fieldPath,
      );
      expect(actual, observation.role).toBe(observation.observed);
      expect(observation.expression).toMatch(/stackSize/);
    }
    expect(numericBoard.sections.sections[0].filters).toContainEqual(
      expect.objectContaining({ name: 'signal-F', count: 4 }),
    );

    const rootFilters = entity(1).control_behavior.sections.sections[0].filters;
    expect(
      provenance.rootMarkers.map(({ type, name, quality, count }) => [type, name, quality, count]),
    ).toEqual([
      ['item', 'engine-unit', 'rare', 41001],
      ['item', 'engine-unit', 'normal', 41002],
      ['item', 'engine-unit', 'legendary', 41003],
      ['fluid', 'sulfuric-acid', 'normal', 42001],
    ]);
    for (const marker of provenance.rootMarkers) {
      expect(
        rootFilters.some(
          (filter: Record<string, unknown>) =>
            (filter.type ?? 'item') === marker.type &&
            filter.name === marker.name &&
            (filter.quality ?? 'normal') === marker.quality &&
            filter.count === marker.count,
        ),
      ).toBe(true);
    }
    expect(
      provenance.independentControls.map(({ signal, formula, original, observed }) => [
        signal,
        formula,
        original,
        observed,
      ]),
    ).toEqual([
      ['signal-A', 'x', 17, 4],
      ['signal-B', '7', 700007, 7],
      ['signal-C', '2*x+3', 37, 11],
    ]);
    for (const control of provenance.independentControls) {
      expect(rootFilters).toContainEqual(
        expect.objectContaining({ type: 'virtual', name: control.signal, count: control.observed }),
      );
    }

    expect(provenance.qualityObservations).toHaveLength(9);
    for (const occurrence of provenance.qualityObservations) {
      const value = pathValue(
        entity(occurrence.entityNumber).control_behavior,
        occurrence.fieldPath,
      );
      expect(qualityOf(value), occurrence.fieldPath).toBe(occurrence.actualQuality);
      expect(occurrence.actualQuality).toBe(occurrence.sourceQuality);
    }
  });
});
