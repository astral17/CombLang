import {
  canonicalizeConstantConfiguration,
  ConstantConfigurationError,
  constantConfigurationLimits,
  maxConstantConfigurationFiltersPerSection,
  Signal,
} from '@comblang/factorio';
import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  parseLosslessJson,
  stringifyLosslessJson,
  type LosslessJsonValue,
} from '@comblang/blueprint/document';
import { describe, expect, test } from 'vitest';

import { constantEntityControlBehavior } from './native-blueprint-fields.js';
import { decodeBlueprintConstantControlBehavior } from './blueprint-import-constant.js';

function decode(
  source: string,
  options?: Parameters<typeof decodeBlueprintConstantControlBehavior>[1],
) {
  return decodeBlueprintConstantControlBehavior(parseLosslessJson(source), options);
}

function section(
  index: number,
  filters: readonly unknown[] = [],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    index,
    active: true,
    multiplier: 1,
    filters,
    ...overrides,
  };
}

function filter(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    index: 1,
    name: 'iron-plate',
    quality: 'normal',
    comparator: '=',
    count: 1,
    ...overrides,
  };
}

function behavior(sections: readonly unknown[] = [section(1)]): Record<string, unknown> {
  return { is_on: true, sections: { sections } };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function expectBlocked(source: string, path: string): void {
  const result = decode(source);
  expect(result.state).toBe('blocked');
  expect(result.configuration).toBeUndefined();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      category: 'unsupported-constant-configuration',
      path,
    }),
  ]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.diagnostics)).toBe(true);
  expect(Object.isFrozen(result.diagnostics[0])).toBe(true);
}

function expectResourceError(action: () => unknown): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConstantConfigurationError);
  expect(caught).toMatchObject({ code: 'FC1002' });
}

function numberNode(value: number): LosslessJsonNumber {
  return new LosslessJsonNumber(String(value));
}

function filterNode(index: number): LosslessJsonObject {
  return new LosslessJsonObject([
    ['index', numberNode(index)],
    ['name', 'x'],
    ['quality', 'normal'],
    ['comparator', '='],
    ['count', numberNode(0)],
  ]);
}

function sectionNode(index: number, filters: LosslessJsonArray): LosslessJsonObject {
  return new LosslessJsonObject([
    ['index', numberNode(index)],
    ['active', true],
    ['multiplier', numberNode(1)],
    ['filters', filters],
  ]);
}

function behaviorNode(sections: LosslessJsonArray): LosslessJsonObject {
  return new LosslessJsonObject([
    ['is_on', true],
    ['sections', new LosslessJsonObject([['sections', sections]])],
  ]);
}

describe('inverse Constant control_behavior conversion', () => {
  test('round-trips the explicit exporter shape without merging or changing order', () => {
    const configuration = canonicalizeConstantConfiguration({
      isOn: false,
      sections: [
        {
          active: false,
          group: '',
          multiplier: 0.1,
          filters: [
            { signal: Signal('item', 'iron-plate', 'normal'), value: -2_147_483_648 },
            { signal: Signal('fluid', 'water', 'uncommon'), value: 0 },
            { signal: Signal('virtual', 'signal-A', 'legendary'), value: 0 },
            { signal: Signal('item', 'iron-plate', 'normal'), value: 2_147_483_647 },
          ],
        },
        { active: true, multiplier: 1.5, filters: [] },
      ],
    });
    const emitted = constantEntityControlBehavior(configuration);
    const input = parseLosslessJson(JSON.stringify(emitted));
    const sourceBefore = stringifyLosslessJson(input);
    const result = decodeBlueprintConstantControlBehavior(input);

    expect(result.state).toBe('complete');
    expect(result.configuration).toEqual(configuration);
    expect(
      stringifyLosslessJson(
        parseLosslessJson(JSON.stringify(constantEntityControlBehavior(result.configuration!))),
      ),
    ).toBe(sourceBefore);
    expect(stringifyLosslessJson(input)).toBe(sourceBefore);
    expect(result.configuration?.sections[0]?.filters).toHaveLength(4);
  });

  test('decodes a literal native fixture with an independent expected configuration', () => {
    const source =
      '{"is_on":false,"sections":{"sections":[{"index":1,"active":false,' +
      '"multiplier":-0,"group":"","filters":[{"index":1,"name":"iron-plate",' +
      '"quality":"normal","comparator":"=","count":-2147483648}]}]}}';
    const result = decode(source);

    expect(result.state).toBe('complete');
    expect(result.configuration).toEqual({
      isOn: false,
      sections: [
        {
          active: false,
          group: '',
          multiplier: -0,
          filters: [
            {
              signal: { type: 'item', name: 'iron-plate', quality: 'normal' },
              value: -2_147_483_648,
            },
          ],
        },
      ],
    });
    expect(Object.is(result.configuration?.sections[0]?.multiplier, -0)).toBe(true);
    expect(Object.isFrozen(result.configuration)).toBe(true);
    expect(Object.isFrozen(result.configuration?.sections[0]?.filters[0]?.signal)).toBe(true);
  });

  test('retains native import_from metadata and preserves its exact absence on export', () => {
    const source =
      '{"is_on":true,"sections":{"sections":[{"index":1,"filters":[' +
      '{"index":1,"name":"iron-chest","quality":"normal","comparator":"=",' +
      '"count":1,"import_from":"nauvis"},' +
      '{"index":2,"name":"sulfuric-acid","type":"fluid","quality":"normal",' +
      '"comparator":"=","count":4}] }]}}';
    const result = decode(source);

    expect(result.state).toBe('complete');
    if (result.state !== 'complete') throw new Error(result.diagnostics[0]?.message);
    expect(result.configuration.sections[0]?.filters).toEqual([
      {
        signal: { type: 'item', name: 'iron-chest', quality: 'normal' },
        value: 1,
        importFrom: 'nauvis',
      },
      { signal: { type: 'fluid', name: 'sulfuric-acid', quality: 'normal' }, value: 4 },
    ]);
    expect(Object.hasOwn(result.configuration.sections[0]!.filters[1]!, 'importFrom')).toBe(false);
    expect(constantEntityControlBehavior(result.configuration).sections).toMatchObject({
      sections: [
        {
          filters: [{ import_from: 'nauvis' }, { name: 'sulfuric-acid' }],
        },
      ],
    });
    const emittedSections = constantEntityControlBehavior(result.configuration).sections as {
      sections: { filters: Record<string, unknown>[] }[];
    };
    expect(emittedSections.sections[0]?.filters[1]).not.toHaveProperty('import_from');
  });

  test.each([
    [1, '$.sections.sections[0].filters[0].import_from'],
    ['', '$.sections.sections[0].filters[0].import_from'],
    ['bad\u0000location', '$.sections.sections[0].filters[0].import_from'],
  ])('rejects malformed import_from %j at its native field path', (value, path) => {
    expectBlocked(JSON.stringify(behavior([section(1, [filter({ import_from: value })])])), path);
  });

  test('preserves empty structures, section state, group strings, and finite double values', () => {
    const source =
      '{"is_on":false,"sections":{"sections":[' +
      '{"index":1,"active":false,"multiplier":0,"filters":[]},' +
      '{"index":2,"active":true,"multiplier":-1.25,"group":"named","filters":[]},' +
      '{"index":3,"active":false,"multiplier":0.1,"group":"","filters":[]}]}}';
    const result = decode(source);

    expect(result.state).toBe('complete');
    expect(result.configuration?.isOn).toBe(false);
    expect(
      result.configuration?.sections.map(({ active, group, multiplier }) => [
        active,
        group,
        multiplier,
      ]),
    ).toEqual([
      [false, undefined, 0],
      [true, 'named', -1.25],
      [false, '', 0.1],
    ]);
    expect(result.configuration?.sections.map(({ filters }) => filters)).toEqual([[], [], []]);
  });

  test('defaults each absent Constant field independently and in combination', () => {
    const cases: readonly [string, unknown][] = [
      [
        '{"sections":{"sections":[{"index":1,"active":false,"multiplier":0,"filters":[]}]}}',
        { isOn: true, sections: [{ active: false, multiplier: 0, filters: [] }] },
      ],
      [
        '{"is_on":false,"sections":{"sections":[{"index":1,"multiplier":0.25,"filters":[]}]}}',
        { isOn: false, sections: [{ active: true, multiplier: 0.25, filters: [] }] },
      ],
      [
        '{"is_on":false,"sections":{"sections":[{"index":1,"active":false,"filters":[]}]}}',
        { isOn: false, sections: [{ active: false, multiplier: 1, filters: [] }] },
      ],
      [
        '{"sections":{"sections":[{"index":1,"filters":[]}]}}',
        { isOn: true, sections: [{ active: true, multiplier: 1, filters: [] }] },
      ],
      [
        '{"sections":{"sections":[{"index":1}]}}',
        { isOn: true, sections: [{ active: true, multiplier: 1, filters: [] }] },
      ],
    ];
    for (const [source, configuration] of cases) {
      const result = decode(source);
      expect(result.state).toBe('complete');
      expect(result.configuration).toEqual(configuration);
    }
  });

  test('defaults omitted empty Constant envelope layers without mutating the lossless input', () => {
    const cases: readonly [string, unknown][] = [
      ['{"sections":{}}', { isOn: true, sections: [] }],
      ['{"sections":{"sections":[]}}', { isOn: true, sections: [] }],
      [
        '{"sections":{"sections":[{"index":1}]}}',
        { isOn: true, sections: [{ active: true, multiplier: 1, filters: [] }] },
      ],
    ];

    const absentBehavior = decodeBlueprintConstantControlBehavior(undefined);
    expect(absentBehavior.state).toBe('complete');
    expect(absentBehavior.configuration).toEqual({ isOn: true, sections: [] });

    for (const [source, expected] of cases) {
      const input = parseLosslessJson(source);
      const before = stringifyLosslessJson(input);
      const result = decodeBlueprintConstantControlBehavior(input);
      expect(result.state, source).toBe('complete');
      expect(result.configuration, source).toEqual(expected);
      expect(stringifyLosslessJson(input), source).toBe(before);
    }
  });

  test('keeps malformed present Constant envelopes and unsupported fields blocked', () => {
    const cases: readonly [string, string][] = [
      ['null', '$'],
      ['[]', '$'],
      ['{}', '$.sections'],
      ['{"is_on":false}', '$.sections'],
      ['{"sections":null}', '$.sections'],
      ['{"sections":[]}', '$.sections'],
      ['{"sections":{"sections":null}}', '$.sections.sections'],
      ['{"sections":{"sections":{}}}', '$.sections.sections'],
      ['{"sections":{"trash_not_requested":false}}', '$.sections.trash_not_requested'],
      ['{"future_native_field":true}', '$.future_native_field'],
    ];
    for (const [source, path] of cases) expectBlocked(source, path);
  });

  test('rejects present null or wrongly typed defaultable fields at their paths', () => {
    const cases: readonly [string, string][] = [
      ['{"sections":{"sections":[{"index":1,"filters":null}]}}', '$.sections.sections[0].filters'],
      ['{"sections":{"sections":[{"index":1,"filters":{}}]}}', '$.sections.sections[0].filters'],
      ['{"is_on":null,"sections":{"sections":[]}}', '$.is_on'],
      [
        '{"sections":{"sections":[{"index":1,"active":null,"filters":[]}]}}',
        '$.sections.sections[0].active',
      ],
      [
        '{"sections":{"sections":[{"index":1,"active":true,"multiplier":null,"filters":[]}]}}',
        '$.sections.sections[0].multiplier',
      ],
      [
        '{"sections":{"sections":[{"index":1,"active":"true","filters":[]}]}}',
        '$.sections.sections[0].active',
      ],
      [
        '{"sections":{"sections":[{"index":1,"active":true,"multiplier":"1","filters":[]}]}}',
        '$.sections.sections[0].multiplier',
      ],
    ];
    for (const [source, path] of cases) expectBlocked(source, path);
  });

  test('requires explicit quality and accepts omitted item type plus valid explicit types', () => {
    expectBlocked(
      JSON.stringify(behavior([section(1, [filter({ quality: undefined })])])),
      '$.sections.sections[0].filters[0].quality',
    );

    const result = decode(
      JSON.stringify(
        behavior([
          section(1, [filter({ type: undefined })]),
          section(2, [filter({ index: 1, type: 'fluid', name: 'water', quality: 'uncommon' })]),
          section(3, [filter({ index: 1, type: 'virtual', name: 'signal-A', quality: 'normal' })]),
        ]),
      ),
    );
    expect(result.state).toBe('complete');
    expect(result.configuration?.sections.map(({ filters }) => filters[0]?.signal)).toEqual([
      { type: 'item', name: 'iron-plate', quality: 'normal' },
      { type: 'fluid', name: 'water', quality: 'uncommon' },
      { type: 'virtual', name: 'signal-A', quality: 'normal' },
    ]);
  });

  test('blocks non-equals comparators, unknown fields, and legacy filter representations', () => {
    expectBlocked(
      JSON.stringify(behavior([section(1, [filter({ comparator: '≠' })])])),
      '$.sections.sections[0].filters[0].comparator',
    );
    expectBlocked(JSON.stringify({ ...behavior(), future_flag: true }), '$.future_flag');
    expectBlocked(
      JSON.stringify(behavior([section(1, [filter({ max_count: 3 })])])),
      '$.sections.sections[0].filters[0].max_count',
    );
    expectBlocked(JSON.stringify({ is_on: true, sections: { filters: [] } }), '$.sections.filters');
    expectBlocked(
      JSON.stringify(behavior([section(1, [filter({ type: 'unsupported' })])])),
      '$.sections.sections[0].filters[0].type',
    );
  });

  test('quotes unknown field keys so diagnostics identify one native member', () => {
    const rootPath = '$.blueprint.entities[2].control_behavior';
    const cases: readonly [unknown, string][] = [
      [{ ...behavior(), 'future.flag': true }, '["future.flag"]'],
      [{ is_on: true, sections: { sections: [], 'future key': 0 } }, '.sections["future key"]'],
      [behavior([section(1, [], { 'future\n': false })]), '.sections.sections[0]["future\\n"]'],
      [
        behavior([section(1, [filter({ 'future"key': 1 })])]),
        '.sections.sections[0].filters[0]["future\\"key"]',
      ],
    ];
    for (const [value, suffix] of cases) {
      const result = decode(JSON.stringify(value), { path: rootPath });
      expect(result.state).toBe('blocked');
      expect(result.configuration).toBeUndefined();
      expect(result.diagnostics[0]?.path).toBe(rootPath + suffix);
    }
  });

  test('blocks missing required fields and duplicate indices at native paths', () => {
    const missingSectionIndex = clone(behavior([section(1, [], { index: undefined })]));
    const missingFilterIndex = clone(behavior([section(1, [filter({ index: undefined })])]));
    const missingFilterName = clone(behavior([section(1, [filter({ name: undefined })])]));
    const missingComparator = clone(behavior([section(1, [filter({ comparator: undefined })])]));
    const missingCount = clone(behavior([section(1, [filter({ count: undefined })])]));
    const cases: readonly [unknown, string][] = [
      [{ is_on: true, sections: { sections: null } }, '$.sections.sections'],
      [missingSectionIndex, '$.sections.sections[0].index'],
      [missingFilterIndex, '$.sections.sections[0].filters[0].index'],
      [missingFilterName, '$.sections.sections[0].filters[0].name'],
      [missingComparator, '$.sections.sections[0].filters[0].comparator'],
      [missingCount, '$.sections.sections[0].filters[0].count'],
      [behavior([section(2)]), '$.sections.sections[0].index'],
      [behavior([section(1), section(1)]), '$.sections.sections[1].index'],
      [
        behavior([section(1, [filter(), filter({ index: 1 })])]),
        '$.sections.sections[0].filters[1].index',
      ],
    ];

    for (const [value, path] of cases) expectBlocked(JSON.stringify(value), path);
  });

  test('validates every sparse row before returning a structural-only outcome', () => {
    const sparse = decode(
      JSON.stringify(
        behavior([
          section(1, [filter({ index: 1, name: 'iron-plate' }), filter({ index: 4 })]),
          section(2, [filter({ index: 3, name: 'copper-plate' })]),
        ]),
      ),
    );
    expect(sparse).toMatchObject({
      state: 'sparse',
      configuration: undefined,
      diagnostics: [],
    });

    const malformedAfterGap = decode(
      JSON.stringify(
        behavior([section(1, [filter({ index: 1 }), filter({ index: 4, quality: undefined })])]),
      ),
      { path: '$.blueprint.entities[0].control_behavior' },
    );
    expect(malformedAfterGap).toMatchObject({
      state: 'blocked',
      diagnostics: [
        {
          path: '$.blueprint.entities[0].control_behavior.sections.sections[0].filters[1].quality',
        },
      ],
    });

    const reorderedDense = decode(
      JSON.stringify(behavior([section(1, [filter({ index: 2 }), filter({ index: 1 })])])),
    );
    expect(reorderedDense).toMatchObject({
      state: 'blocked',
      diagnostics: [{ path: '$.sections.sections[0].filters[0].index' }],
    });
  });

  test('rejects fractional, unsafe, and out-of-int32 filter counts without wrapping', () => {
    for (const value of ['1.5', '9007199254740992', '2147483648', '-2147483649']) {
      const source =
        '{"is_on":true,"sections":{"sections":[{"index":1,"active":true,' +
        '"multiplier":1,"filters":[{"index":1,"name":"iron-plate",' +
        `"quality":"normal","comparator":"=","count":${value}}]}]}}`;
      expectBlocked(source, '$.sections.sections[0].filters[0].count');
    }
  });

  test('accepts ordinary fractional doubles but blocks values that overflow to infinity', () => {
    const fractional = decode(
      '{"is_on":true,"sections":{"sections":[{"index":1,"active":true,' +
        '"multiplier":0.1,"filters":[]}]}}',
    );
    expect(fractional.state).toBe('complete');
    expect(fractional.configuration?.sections[0]?.multiplier).toBe(0.1);
    expectBlocked(
      '{"is_on":true,"sections":{"sections":[{"index":1,"active":true,' +
        '"multiplier":1e400,"filters":[]}]}}',
      '$.sections.sections[0].multiplier',
    );
  });

  test('preserves unsupported source lexemes and returns frozen located coverage only', () => {
    const source =
      '{"is_on":true,"sections":{"sections":[{"index":1,"active":true,' +
      '"multiplier":1e400,"filters":[]}]},"future_native_extension":{"large":9007199254740993}}';
    const input = parseLosslessJson(source);
    const before = stringifyLosslessJson(input);
    const result = decodeBlueprintConstantControlBehavior(input, {
      path: '$.blueprint.entities[4].control_behavior',
    });

    expect(result.state).toBe('blocked');
    expect(result.configuration).toBeUndefined();
    expect(result.diagnostics[0]).toMatchObject({
      category: 'unsupported-constant-configuration',
      path: '$.blueprint.entities[4].control_behavior.future_native_extension',
    });
    expect(stringifyLosslessJson(input)).toBe(before);
    expect(result).not.toHaveProperty('profile');
    expect(result).not.toHaveProperty('context');
  });

  test('bounds header sections separately and enforces the row limit per section', () => {
    const maximumSections = constantConfigurationLimits.maxNodes - 2;
    const atSectionBoundary = new LosslessJsonArray(
      Array.from({ length: maximumSections }, (_, index) =>
        sectionNode(index + 1, new LosslessJsonArray([])),
      ),
    );
    const accepted = decodeBlueprintConstantControlBehavior(behaviorNode(atSectionBoundary));
    expect(accepted.state).toBe('complete');
    expect(accepted.configuration?.sections).toHaveLength(maximumSections);

    const overSectionBoundary = new LosslessJsonArray([
      ...Array.from({ length: maximumSections + 1 }, (_, index) =>
        sectionNode(index + 1, new LosslessJsonArray([])),
      ),
    ]);
    expectResourceError(() =>
      decodeBlueprintConstantControlBehavior(behaviorNode(overSectionBoundary)),
    );

    const maximumFilters = maxConstantConfigurationFiltersPerSection;
    const atFilterBoundary = new LosslessJsonArray(
      Array.from({ length: maximumFilters }, (_, index) => filterNode(index + 1)),
    );
    const acceptedFilters = decodeBlueprintConstantControlBehavior(
      behaviorNode(new LosslessJsonArray([sectionNode(1, atFilterBoundary)])),
    );
    expect(acceptedFilters.state).toBe('complete');
    expect(acceptedFilters.configuration?.sections[0]?.filters).toHaveLength(maximumFilters);

    const overFilterBoundary = new LosslessJsonArray([
      ...Array.from({ length: maximumFilters + 1 }, (_, index) => filterNode(index + 1)),
    ]);
    expectResourceError(() =>
      decodeBlueprintConstantControlBehavior(
        behaviorNode(new LosslessJsonArray([sectionNode(1, overFilterBoundary)])),
      ),
    );

    const manySections = new LosslessJsonArray(
      Array.from({ length: 8 }, (_, sectionIndex) =>
        sectionNode(
          sectionIndex + 1,
          new LosslessJsonArray(
            Array.from({ length: maximumFilters }, (_, filterIndex) => filterNode(filterIndex + 1)),
          ),
        ),
      ),
    );
    const acceptedManySections = decodeBlueprintConstantControlBehavior(behaviorNode(manySections));
    expect(acceptedManySections.state).toBe('complete');
    expect(
      acceptedManySections.configuration?.sections.map(({ filters }) => filters.length),
    ).toEqual(Array(8).fill(maximumFilters));
  });

  test('validates options and checks cancellation before work and inside filter iteration', () => {
    const valid = parseLosslessJson(JSON.stringify(behavior()));
    expect(() => decodeBlueprintConstantControlBehavior(valid, { path: 3 } as never)).toThrow(
      TypeError,
    );
    expect(() => decodeBlueprintConstantControlBehavior(valid, { extra: true } as never)).toThrow(
      TypeError,
    );
    const accessor = Object.defineProperty({}, 'path', { get: () => '$.bad' });
    expect(() => decodeBlueprintConstantControlBehavior(valid, accessor as never)).toThrow(
      TypeError,
    );

    const aborted = new AbortController();
    aborted.abort();
    expect(() =>
      decodeBlueprintConstantControlBehavior(valid, { signal: aborted.signal }),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));

    let reads = 0;
    const observedSignal = {
      get aborted() {
        reads += 1;
        return reads >= 17;
      },
    } as AbortSignal;
    const manyFilters = parseLosslessJson(
      JSON.stringify(behavior([section(1, [filter(), filter({ index: 2 })])])),
    );
    expect(() =>
      decodeBlueprintConstantControlBehavior(manyFilters, { signal: observedSignal }),
    ).toThrowError(expect.objectContaining({ name: 'AbortError' }));
    expect(reads).toBe(17);

    const absent = decodeBlueprintConstantControlBehavior(undefined, {
      path: '$.native.control_behavior',
    });
    expect(absent.state).toBe('complete');
    expect(absent.configuration).toEqual({ isOn: true, sections: [] });
  });

  test('keeps the converter private to its direct compiler module', async () => {
    const { readFile } = await import('node:fs/promises');
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { exports: Record<string, string> };
    const barrel = await readFile(new URL('./index.ts', import.meta.url), 'utf8');

    expect(Object.values(manifest.exports)).not.toContain('./src/blueprint-import-constant.ts');
    expect(barrel).not.toContain('blueprint-import-constant');
  });
});
