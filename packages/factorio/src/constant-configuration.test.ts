import { describe, expect, it } from 'vitest';

import {
  canonicalizeConstantConfiguration,
  classifyConstantConfigurationSupport,
  constantConfigurationFromOutputs,
  constantConfigurationToSparseBus,
  ConstantConfigurationError,
  constantConfigurationLimits,
  UnsupportedConstantConfigurationError,
} from './constant-configuration.js';
import { signal } from './signal.js';

const A = signal('virtual', 'signal-A');
const B = signal('virtual', 'signal-B');

function largeConstantConfiguration(sectionSizes: readonly number[]) {
  let ordinal = 0;
  return {
    isOn: true,
    sections: sectionSizes.map((filterCount, sectionIndex) => ({
      active: sectionIndex !== 1,
      group: `group-${sectionIndex}`,
      multiplier: 1,
      filters: Array.from({ length: filterCount }, (_, filterIndex) => {
        const current = ordinal++;
        return {
          signal: signal(
            'virtual',
            `section-${sectionIndex}-signal-${filterIndex}`,
            current % 2 === 0 ? 'normal' : 'rare',
          ),
          value: current % 3 === 0 ? 0 : current % 2 === 0 ? current : -current,
        };
      }),
    })),
  };
}

describe('Constant configuration semantic core', () => {
  it('applies defaults, normalizes values, preserves order, and freezes the snapshot', () => {
    const configuration = canonicalizeConstantConfiguration({
      isOn: false,
      sections: [
        {
          active: false,
          group: 'first',
          multiplier: 0.5,
          filters: [
            { signal: { type: 'virtual', name: 'signal-A' }, value: 4_294_967_295 },
            { signal: { type: 'virtual', name: 'signal-A', quality: 'normal' }, value: -2 },
          ],
        },
        { filters: [{ signal: B, value: 0 }] },
      ],
    });

    expect(configuration).toEqual({
      isOn: false,
      sections: [
        {
          active: false,
          group: 'first',
          multiplier: 0.5,
          filters: [
            { signal: { type: 'virtual', name: 'signal-A' }, value: -1 },
            { signal: { type: 'virtual', name: 'signal-A', quality: 'normal' }, value: -2 },
          ],
        },
        {
          active: true,
          multiplier: 1,
          filters: [{ signal: B, value: 0 }],
        },
      ],
    });
    expect(Object.isFrozen(configuration)).toBe(true);
    expect(Object.isFrozen(configuration.sections)).toBe(true);
    expect(Object.isFrozen(configuration.sections[0])).toBe(true);
    expect(Object.isFrozen(configuration.sections[0]!.filters)).toBe(true);
    expect(Object.isFrozen(configuration.sections[0]!.filters[0]!.signal)).toBe(true);
  });

  it('defaults an omitted device and retains empty sections and group text', () => {
    expect(canonicalizeConstantConfiguration({})).toEqual({ isOn: true, sections: [] });
    expect(canonicalizeConstantConfiguration({ sections: [{}] })).toEqual({
      isOn: true,
      sections: [{ active: true, multiplier: 1, filters: [] }],
    });
    expect(canonicalizeConstantConfiguration({ sections: [{ group: '' }] })).toEqual({
      isOn: true,
      sections: [{ active: true, group: '', multiplier: 1, filters: [] }],
    });
  });

  it('retains optional importFrom metadata without changing circuit signal values', () => {
    const configuration = canonicalizeConstantConfiguration({
      sections: [
        {
          filters: [
            { signal: A, value: 4, importFrom: 'mod:surface-name' },
            { signal: B, value: 2 },
          ],
        },
      ],
    });

    expect(configuration.sections[0]?.filters).toEqual([
      { signal: A, value: 4, importFrom: 'mod:surface-name' },
      { signal: B, value: 2 },
    ]);
    expect(Object.hasOwn(configuration.sections[0]!.filters[1]!, 'importFrom')).toBe(false);
    expect(constantConfigurationToSparseBus(configuration).entries()).toEqual([
      [A, 4],
      [B, 2],
    ]);
  });

  it.each([
    [undefined, '$.sections[0].filters[0].importFrom', 'FC1001'],
    [7, '$.sections[0].filters[0].importFrom', 'FC1001'],
    ['', '$.sections[0].filters[0].importFrom', 'FC1001'],
    ['bad\u0000location', '$.sections[0].filters[0].importFrom', 'FC1001'],
  ])('rejects malformed importFrom %j at its own field path', (importFrom, path, code) => {
    expect(() =>
      canonicalizeConstantConfiguration({
        sections: [{ filters: [{ signal: A, value: 1, importFrom }] }],
      }),
    ).toThrowError(expect.objectContaining({ code, path }));
  });

  it('rejects accessors without executing them and reports structural paths', () => {
    const value: Record<string, unknown> = {};
    Object.defineProperty(value, 'isOn', {
      enumerable: true,
      get() {
        throw new Error('getter must not execute');
      },
    });

    expect(() => canonicalizeConstantConfiguration(value)).toThrowError(
      expect.objectContaining<Partial<ConstantConfigurationError>>({
        code: 'FC1001',
        path: '$.isOn',
        message: '$.isOn: accessors are not allowed.',
      }),
    );
  });

  it.each([
    ['unknown field', { nope: true }, '$.nope', 'FC1000'],
    [
      'non-integer filter',
      { sections: [{ filters: [{ signal: A, value: 1.5 }] }] },
      '$.sections[0].filters[0].value',
      'FC1001',
    ],
    [
      'invalid multiplier',
      { sections: [{ multiplier: Number.NaN }] },
      '$.sections[0].multiplier',
      'FC1001',
    ],
  ])('rejects %s at %s', (_name, value, path, code) => {
    expect(() => canonicalizeConstantConfiguration(value)).toThrowError(
      expect.objectContaining({ code, path }),
    );
  });

  it.each([
    [
      'Signal name NUL',
      {
        sections: [
          { filters: [{ signal: { type: 'virtual', name: 'signal-A\u0000rare' }, value: 1 }] },
        ],
      },
      '$.sections[0].filters[0].signal.name',
    ],
    [
      'Signal quality NUL',
      {
        sections: [
          {
            filters: [
              { signal: { type: 'virtual', name: 'signal-A', quality: 'rare\u0000' }, value: 1 },
            ],
          },
        ],
      },
      '$.sections[0].filters[0].signal.quality',
    ],
  ])('rejects %s at its precise data path', (_name, value, path) => {
    expect(() => canonicalizeConstantConfiguration(value)).toThrowError(
      expect.objectContaining<Partial<ConstantConfigurationError>>({ code: 'FC1001', path }),
    );
  });

  it.each(['signal-each', 'signal-anything', 'signal-everything'])(
    'rejects virtual wildcard filter %s at the Signal name path',
    (name) => {
      expect(() =>
        canonicalizeConstantConfiguration({
          sections: [{ filters: [{ signal: { type: 'virtual', name }, value: 1 }] }],
        }),
      ).toThrowError(
        expect.objectContaining<Partial<ConstantConfigurationError>>({
          code: 'FC1001',
          path: '$.sections[0].filters[0].signal.name',
          detail: expect.stringMatching(/wildcard.*not a concrete Signal/i),
        }),
      );
    },
  );

  it('enforces bounded input limits and rejects cycles', () => {
    const cyclic: { sections?: unknown } = {};
    cyclic.sections = [cyclic];
    expect(() => canonicalizeConstantConfiguration(cyclic)).toThrowError(
      expect.objectContaining({ code: 'FC1002', path: '$.sections[0]' }),
    );

    expect(() =>
      canonicalizeConstantConfiguration(
        { sections: [{ filters: [{ signal: A, value: 1 }] }] },
        { ...constantConfigurationLimits, maxNodes: 1 },
      ),
    ).toThrowError(expect.objectContaining({ code: 'FC1002' }));
  });

  it('accepts exact section/filter node and depth budgets but rejects the next node', () => {
    const configuration = {
      sections: [{ filters: [{ signal: A, value: 1 }] }],
    };

    expect(() =>
      canonicalizeConstantConfiguration(configuration, {
        ...constantConfigurationLimits,
        maxNodes: 6,
      }),
    ).not.toThrow();
    expect(() =>
      canonicalizeConstantConfiguration(configuration, {
        ...constantConfigurationLimits,
        maxNodes: 5,
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'FC1002', path: '$.sections[0].filters[0].signal' }),
    );

    expect(() =>
      canonicalizeConstantConfiguration(configuration, {
        ...constantConfigurationLimits,
        maxDepth: 5,
      }),
    ).not.toThrow();
    expect(() =>
      canonicalizeConstantConfiguration(configuration, {
        ...constantConfigurationLimits,
        maxDepth: 4,
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'FC1002', path: '$.sections[0].filters[0].signal' }),
    );
  });

  it('accepts the exact serialized byte budget but rejects one byte less', () => {
    const input = { sections: [{ filters: [{ signal: A, value: 1 }] }] };
    const canonical = canonicalizeConstantConfiguration(input);
    const bytes = new TextEncoder().encode(JSON.stringify(canonical)).byteLength;

    expect(() =>
      canonicalizeConstantConfiguration(input, { ...constantConfigurationLimits, maxBytes: bytes }),
    ).not.toThrow();
    expect(() =>
      canonicalizeConstantConfiguration(input, {
        ...constantConfigurationLimits,
        maxBytes: bytes - 1,
      }),
    ).toThrowError(expect.objectContaining({ code: 'FC1002', path: '$' }));
  });

  it('adapts legacy CC outputs without sorting, deduplicating, or retaining caller mutation', () => {
    const outputs: { signal: typeof A; value: number }[] = [
      { signal: A, value: 2_147_483_647 },
      { signal: { type: 'virtual', name: 'signal-A', quality: 'normal' }, value: -2_147_483_648 },
      { signal: B, value: 0 },
    ];
    const configuration = constantConfigurationFromOutputs(outputs);

    outputs[0]!.value = 0;
    outputs[1]!.signal = B;

    expect(configuration).toEqual({
      isOn: true,
      sections: [
        {
          active: true,
          multiplier: 1,
          filters: [
            { signal: A, value: 2_147_483_647 },
            {
              signal: { type: 'virtual', name: 'signal-A', quality: 'normal' },
              value: -2_147_483_648,
            },
            { signal: B, value: 0 },
          ],
        },
      ],
    });
  });

  it('evaluates only the supported subset and aggregates at the final bus boundary', () => {
    const configuration = canonicalizeConstantConfiguration({
      sections: [
        {
          filters: [
            { signal: A, value: 5 },
            { signal: A, value: -2 },
            { signal: B, value: 0 },
          ],
        },
        { active: false, filters: [{ signal: A, value: 100 }] },
      ],
    });

    expect(classifyConstantConfigurationSupport(configuration)).toEqual({ status: 'supported' });
    const values = constantConfigurationToSparseBus(configuration);
    expect(values.get(A)).toBe(3);
    expect(values.get(B)).toBe(0);
  });

  it('reports unsupported multiplier and group semantics instead of silently evaluating them', () => {
    const configuration = canonicalizeConstantConfiguration({
      sections: [{ group: 'g', multiplier: 2, filters: [{ signal: A, value: 5 }] }],
    });

    expect(classifyConstantConfigurationSupport(configuration)).toEqual({
      status: 'unsupported',
      reasons: ['non-unit-multiplier', 'group'],
    });
    expect(() => constantConfigurationToSparseBus(configuration)).toThrowError(
      expect.objectContaining<Partial<UnsupportedConstantConfigurationError>>({
        code: 'FC1003',
        reasons: ['non-unit-multiplier', 'group'],
      }),
    );
  });

  it.each([
    ['three sections of 700 rows', [700, 700, 700]],
    [
      'seven sections of 1000 rows plus one section of 71',
      [1000, 1000, 1000, 1000, 1000, 1000, 1000, 71],
    ],
  ])('preserves large section-scoped Constant tables: %s', (_label, sectionSizes) => {
    const input = largeConstantConfiguration(sectionSizes);
    const configuration = canonicalizeConstantConfiguration(input);

    expect(configuration.sections.map(({ filters }) => filters.length)).toEqual(sectionSizes);
    expect(configuration.sections.map(({ group }) => group)).toEqual(
      sectionSizes.map((_, index) => `group-${index}`),
    );
    expect(configuration.sections[0]?.active).toBe(true);
    expect(configuration.sections[1]?.active).toBe(false);
    expect(configuration.sections[0]?.filters[0]).toMatchObject({
      signal: { type: 'virtual', name: 'section-0-signal-0', quality: 'normal' },
      value: 0,
    });
    expect(configuration.sections[0]?.filters[1]).toMatchObject({
      signal: { type: 'virtual', name: 'section-0-signal-1', quality: 'rare' },
      value: -1,
    });

    const allNames = configuration.sections.flatMap(({ filters }) =>
      filters.map(({ signal: filterSignal }) => filterSignal.name),
    );
    expect(new Set(allNames)).toHaveProperty(
      'size',
      sectionSizes.reduce((sum, size) => sum + size, 0),
    );
    const lastSectionIndex = sectionSizes.length - 1;
    const lastFilterIndex = sectionSizes[lastSectionIndex]! - 1;
    expect(configuration.sections[lastSectionIndex]?.filters[lastFilterIndex]).toMatchObject({
      signal: {
        name: `section-${lastSectionIndex}-signal-${lastFilterIndex}`,
        quality: sectionSizes.reduce((sum, size) => sum + size, 0) % 2 === 1 ? 'normal' : 'rare',
      },
      value: expect.any(Number),
    });
  });

  it('accepts 1000 filter rows in one section and locates the 1001st-row rejection', () => {
    expect(() =>
      canonicalizeConstantConfiguration(largeConstantConfiguration([1000])),
    ).not.toThrow();
    expect(() =>
      canonicalizeConstantConfiguration(largeConstantConfiguration([1001])),
    ).toThrowError(
      expect.objectContaining({
        code: 'FC1002',
        path: '$.sections[0].filters',
        detail: `section exceeds the filter row limit of 1000.`,
      }),
    );
  });

  it('keeps per-section and header string budgets when a wider whole-input budget is explicit', () => {
    const wideLimits = { maxDepth: 32, maxNodes: 100_000, maxBytes: 1_000_000 };
    const sectionWithWideStrings = {
      sections: [
        {
          filters: Array.from({ length: 100 }, () => ({
            signal: signal('virtual', 'x'.repeat(3000)),
            value: 1,
          })),
        },
      ],
    };
    expect(() =>
      canonicalizeConstantConfiguration(sectionWithWideStrings, wideLimits),
    ).toThrowError(
      expect.objectContaining({
        code: 'FC1002',
        detail: expect.stringContaining('Constant section'),
      }),
    );

    const wideHeader = {
      sections: [{ group: 'a'.repeat(140_000) }, { group: 'b'.repeat(140_000) }],
    };
    expect(() => canonicalizeConstantConfiguration(wideHeader, wideLimits)).toThrowError(
      expect.objectContaining({
        code: 'FC1002',
        path: '$.sections[1].group',
        detail: expect.stringContaining('Constant header'),
      }),
    );
  });
});
