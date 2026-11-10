import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

interface NativeFilter {
  readonly type?: string;
  readonly name: string;
  readonly quality?: string;
  readonly count?: number;
}

interface NativeEntity {
  readonly entity_number: number;
  readonly name: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly direction?: number;
  readonly tags?: unknown;
  readonly control_behavior?: {
    readonly sections?: {
      readonly sections?: readonly {
        readonly active?: boolean;
        readonly multiplier?: number;
        readonly filters?: readonly NativeFilter[];
      }[];
    };
    readonly arithmetic_conditions?: { readonly second_constant?: number };
    readonly decider_conditions?: {
      readonly conditions?: readonly { readonly constant?: number }[];
      readonly outputs?: readonly { readonly constant?: number }[];
      readonly else_outputs?: readonly { readonly constant?: number }[];
    };
    readonly index_constant?: number;
  };
}

interface QuantityObservation {
  readonly recipe: string;
  readonly variant: string;
  readonly formula: string;
  readonly original: number;
  readonly observed: number;
  readonly numericReferenceSignals: readonly string[];
  readonly inputConstants: Readonly<Record<'arithmetic' | 'decider' | 'selector', number>>;
  readonly consumerEntities: Readonly<Record<'arithmetic' | 'decider' | 'selector', number>>;
}

interface RawSectionObservation {
  readonly section: number;
  readonly filterSignal: string;
  readonly formula: string;
  readonly original: number;
  readonly observed: number;
}

interface Provenance {
  readonly hashes: {
    readonly rawReportSourceSha256: string;
    readonly rawReportCopySha256: string;
    readonly placedFixtureSha256: string;
  };
  readonly layout: {
    readonly devices: number;
    readonly wires: number;
    readonly deviceCounts: Readonly<Record<string, number>>;
    readonly longCombinatorDirection: number;
    readonly longCombinatorXCenters: readonly number[];
    readonly constantXCenters: readonly number[];
  };
  readonly roots: readonly {
    readonly recipe: string;
    readonly ingredients?: readonly {
      readonly index: number;
      readonly type: 'item' | 'fluid';
      readonly name: string;
      readonly amount: number;
    }[];
    readonly thirdIngredient?: 'absent';
    readonly qualityOccurrences?: readonly {
      readonly quality: string;
      readonly markerCount: number;
    }[];
  }[];
  readonly rootMarkerEntity: number;
  readonly numericMarkerEntity: number;
  readonly rawSectionProbeEntity: number;
  readonly independentControls: readonly {
    readonly signal: string;
    readonly formula: string;
    readonly original: number;
    readonly observed: number;
  }[];
  readonly quantityObservations: readonly QuantityObservation[];
  readonly rawSectionMultiplierObservations: readonly RawSectionObservation[];
  readonly interpretation: {
    readonly changedNumericFields: number;
    readonly retainedOriginalFields: number;
  };
}

const fixtureText = readFileSync(
  new URL('./fixtures/native-parameter-matrix-placed.blueprint.json', import.meta.url),
  'utf8',
);
const fixture = JSON.parse(fixtureText) as {
  readonly blueprint: {
    readonly item: string;
    readonly entities: readonly NativeEntity[];
    readonly wires: readonly (readonly number[])[];
    readonly [key: string]: unknown;
  };
};
const provenance = JSON.parse(
  readFileSync(
    new URL('./fixtures/native-parameter-matrix-placed.provenance.json', import.meta.url),
    'utf8',
  ),
) as Provenance;

function entity(number: number): NativeEntity {
  const found = fixture.blueprint.entities.find((row) => row.entity_number === number);
  if (!found) throw new Error(`Missing captured native entity ${number}.`);
  return found;
}

function filtersOf(row: NativeEntity): readonly NativeFilter[] {
  return (
    row.control_behavior?.sections?.sections?.flatMap((section) => section.filters ?? []) ?? []
  );
}

function marker(row: NativeEntity, name: string): NativeFilter {
  const matches = filtersOf(row).filter((filter) => filter.name === name);
  if (matches.length !== 1)
    throw new Error(`Expected one ${name} marker on entity ${row.entity_number}.`);
  return matches[0]!;
}

describe('captured native parameter matrix fixture', () => {
  test('pins the exact sanitized placed export and its source/copy provenance', () => {
    const fixtureHash = createHash('sha256').update(fixtureText).digest('hex');
    expect(fixtureHash).toBe(provenance.hashes.placedFixtureSha256);
    expect(provenance.hashes.rawReportCopySha256).toBe(provenance.hashes.rawReportSourceSha256);
    expect(fixture.blueprint.item).toBe('blueprint');
    expect(Object.keys(fixture.blueprint).sort()).toEqual([
      'entities',
      'icons',
      'item',
      'version',
      'wires',
    ]);
    expect(fixture.blueprint.entities).toHaveLength(provenance.layout.devices);
    expect(fixture.blueprint.wires).toHaveLength(provenance.layout.wires);
    expect(fixture.blueprint.entities.some((row) => row.tags !== undefined)).toBe(false);

    const deviceCounts = fixture.blueprint.entities.reduce<Record<string, number>>(
      (counts, row) => {
        counts[row.name] = (counts[row.name] ?? 0) + 1;
        return counts;
      },
      {},
    );
    expect(deviceCounts).toEqual(provenance.layout.deviceCounts);
  });

  test('retains captured roots, independent controls, fixed qualities, and native snapped centers', () => {
    const rootBoard = entity(provenance.rootMarkerEntity);
    const rootFilters = filtersOf(rootBoard);
    const engineOccurrences = provenance.roots.find(
      ({ recipe }) => recipe === 'engine-unit',
    )!.qualityOccurrences!;
    for (const occurrence of engineOccurrences) {
      expect(rootFilters).toContainEqual(
        expect.objectContaining({
          name: 'engine-unit',
          quality: occurrence.quality,
          count: occurrence.markerCount,
        }),
      );
    }
    expect(rootFilters).toContainEqual(
      expect.objectContaining({ name: 'concrete', quality: 'normal', count: 42001 }),
    );
    expect(rootFilters).toContainEqual(
      expect.objectContaining({ name: 'iron-gear-wheel', quality: 'normal', count: 43001 }),
    );
    expect(
      provenance.roots.find(({ recipe }) => recipe === 'concrete')?.ingredients,
    ).toContainEqual({
      index: 2,
      type: 'fluid',
      name: 'water',
      amount: 100,
    });
    expect(
      provenance.roots.find(({ recipe }) => recipe === 'iron-gear-wheel')?.thirdIngredient,
    ).toBe('absent');
    for (const control of provenance.independentControls) {
      expect(marker(rootBoard, control.signal)).toMatchObject({
        type: 'virtual',
        quality: 'normal',
        count: control.observed,
      });
    }

    const longCombinators = fixture.blueprint.entities.filter((row) =>
      ['arithmetic-combinator', 'decider-combinator', 'selector-combinator'].includes(row.name),
    );
    const constants = fixture.blueprint.entities.filter(
      (row) => row.name === 'constant-combinator',
    );
    expect(longCombinators).toHaveLength(18);
    expect(
      longCombinators.every((row) => row.direction === provenance.layout.longCombinatorDirection),
    ).toBe(true);
    expect(
      [...new Set(longCombinators.map((row) => row.position.x))].sort((a, b) => a - b),
    ).toEqual(provenance.layout.longCombinatorXCenters);
    expect([...new Set(constants.map((row) => row.position.x))].sort((a, b) => a - b)).toEqual(
      provenance.layout.constantXCenters,
    );
  });

  test('pins all 36 observed fields and their native wire roles without replacing captured originals', () => {
    const referenceBoard = entity(provenance.numericMarkerEntity);
    const observedStates: { readonly original: number; readonly actual: number }[] = [];
    for (const observation of provenance.quantityObservations) {
      expect(observation.numericReferenceSignals).toHaveLength(6);
      const referenceValues = observation.numericReferenceSignals.map(
        (signalName) => marker(referenceBoard, signalName).count,
      );
      expect(referenceValues).toEqual(Array(6).fill(observation.observed));
      const arithmetic = entity(observation.consumerEntities.arithmetic);
      const decider = entity(observation.consumerEntities.decider).control_behavior
        ?.decider_conditions;
      const selector = entity(observation.consumerEntities.selector).control_behavior;
      const values = [
        referenceValues[0],
        arithmetic.control_behavior?.arithmetic_conditions?.second_constant,
        decider?.conditions?.[0]?.constant,
        decider?.outputs?.[0]?.constant,
        decider?.else_outputs?.[0]?.constant,
        selector?.index_constant,
      ];
      expect(values).toEqual(Array.from({ length: 6 }, () => observation.observed));
      observedStates.push(
        ...values.map((actual) => ({ original: observation.original, actual: actual! })),
      );

      for (const family of ['arithmetic', 'decider', 'selector'] as const) {
        expect(fixture.blueprint.wires).toContainEqual([
          observation.inputConstants[family],
          1,
          observation.consumerEntities[family],
          1,
        ]);
      }
    }
    expect(provenance.quantityObservations).toHaveLength(6);
    expect(observedStates).toHaveLength(36);
    expect(observedStates.filter(({ original, actual }) => original !== actual)).toHaveLength(
      provenance.interpretation.changedNumericFields,
    );
    expect(observedStates.filter(({ original, actual }) => original === actual)).toHaveLength(
      provenance.interpretation.retainedOriginalFields,
    );
    expect(fixture.blueprint.wires).toHaveLength(18);
  });

  test('records raw Section multiplier retention as observation, not source API support', () => {
    const sections = entity(provenance.rawSectionProbeEntity).control_behavior?.sections?.sections;
    expect(sections).toHaveLength(3);
    for (const observation of provenance.rawSectionMultiplierObservations) {
      const section = sections?.[observation.section - 1];
      expect(section?.multiplier).toBe(observation.observed);
      expect(observation.observed).toBe(observation.original);
      expect(section?.active).toBeUndefined();
      expect(section?.filters).toHaveLength(1);
      expect(section?.filters?.[0]?.name).toBe(observation.filterSignal);
    }
  });
});
