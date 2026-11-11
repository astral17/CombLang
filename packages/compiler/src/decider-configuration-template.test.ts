import { constantConfigurationLimits, signal } from '@comblang/factorio';
import type { SourceFileId, SourceSpan } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import { createBlueprintParameterSession } from './blueprint-parameters.js';
import { createBlueprintNumericExpression } from './blueprint-numeric-expression.js';
import { createDeciderConfigurationTemplate } from './decider-configuration-template.js';
import { inspectDeciderConfigurationTemplate } from './decider-configuration-template.js';

const source: SourceSpan = {
  fileId: 'decider-template.test.ts' as SourceFileId,
  start: 5,
  end: 19,
};

describe('symbolic Decider configuration templates', () => {
  test('accepts registered expressions in direct and nested constant thresholds', () => {
    const session = createBlueprintParameterSession();
    const other = createBlueprintParameterSession();
    const threshold = session.number('threshold', { defaultValue: 3, source });
    const expression = createBlueprintNumericExpression(session, {
      kind: 'binary',
      operator: 'add',
      left: { kind: 'parameter', parameter: threshold },
      right: { kind: 'literal', value: 2 },
    });
    const foreign = createBlueprintNumericExpression(other, {
      kind: 'literal',
      value: 5,
    });
    const left = {
      kind: 'wildcard',
      value: 'each',
      refKind: 'single',
      network: 'network:in',
    };
    const template = createDeciderConfigurationTemplate(session, {
      condition: {
        kind: 'and',
        conditions: [
          {
            kind: 'compare',
            left,
            comparator: '>',
            right: { kind: 'constant', value: expression },
          },
          {
            kind: 'or',
            conditions: [
              {
                kind: 'compare',
                left,
                comparator: '>=',
                right: { kind: 'constant', value: expression },
              },
            ],
          },
        ],
      },
      outputs: [],
    });

    expect(template.condition).toMatchObject({
      conditions: [
        { right: { value: expression } },
        { kind: 'or', conditions: [{ right: { value: expression } }] },
      ],
    });
    expect(inspectDeciderConfigurationTemplate(template, '$.template').usedParameters).toEqual([
      threshold,
    ]);
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: {
          kind: 'compare',
          left,
          comparator: '>',
          right: { kind: 'constant', value: foreign },
        },
        outputs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.right.value' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: {
          kind: 'compare',
          left,
          comparator: '>',
          right: { kind: 'constant', value: { kind: 'literal', value: 5 } },
        },
        outputs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.right.value' }));
  });

  test('rejects owning Signal property expressions in Decider thresholds', () => {
    const session = createBlueprintParameterSession();
    const material = session.signal('Material');
    const expression = createBlueprintNumericExpression(session, {
      kind: 'signal-property',
      parameter: material,
      property: 'stack-size',
    });

    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: {
          kind: 'compare',
          left: {
            kind: 'wildcard',
            value: 'each',
            refKind: 'single',
            network: 'network:in',
          },
          comparator: '>',
          right: { kind: 'constant', value: expression },
        },
        outputs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.right.value' }));
  });

  test('accepts right Each and rejects right Anything or Everything', () => {
    const session = createBlueprintParameterSession();
    const left = {
      kind: 'signal',
      signal: signal('virtual', 'signal-A'),
      refKind: 'single',
      network: 'network:red',
    } as const;
    const right = {
      kind: 'wildcard',
      value: 'each',
      refKind: 'single',
      network: 'network:green',
    } as const;
    const template = createDeciderConfigurationTemplate(session, {
      condition: { kind: 'compare', left, comparator: '<', right },
      outputs: [],
    });
    expect(template.condition).toEqual({ kind: 'compare', left, comparator: '<', right });

    for (const value of ['anything', 'everything'] as const) {
      expect(() =>
        createDeciderConfigurationTemplate(session, {
          condition: {
            kind: 'compare',
            left,
            comparator: '<',
            right: { ...right, value },
          },
          outputs: [],
        }),
      ).toThrowError(expect.objectContaining({ code: 'CP1000', path: '$.condition.right.value' }));
    }
  });

  test('preserves one registered expression across threshold and ordered output value slots', () => {
    const session = createBlueprintParameterSession();
    const amount = session.number('amount', { defaultValue: 3, source });
    const direct = session.number('direct', { defaultValue: 7, source });
    const expression = createBlueprintNumericExpression(session, {
      kind: 'binary',
      operator: 'add',
      left: { kind: 'parameter', parameter: amount },
      right: { kind: 'literal', value: 2 },
    });
    const condition = {
      kind: 'compare',
      left: { kind: 'wildcard', value: 'each', refKind: 'single', network: 'network:in' },
      comparator: '>',
      right: { kind: 'constant', value: expression },
    } as const;
    const input = {
      condition,
      outputs: [
        { mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: expression },
        { mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: expression },
        { mode: 'constant', signal: { kind: 'wildcard', value: 'anything' }, value: direct },
        { mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: 9 },
        { mode: 'copy', signal: { kind: 'wildcard', value: 'everything' } },
      ],
      elseOutputs: [
        { mode: 'constant', signal: { kind: 'wildcard', value: 'anything' }, value: expression },
        { mode: 'copy', signal: { kind: 'wildcard', value: 'each' } },
      ],
    };
    const template = createDeciderConfigurationTemplate(session, input);

    expect(template.condition).toMatchObject({ right: { value: expression } });
    expect(template.outputs[0]).toMatchObject({ value: expression });
    expect(template.outputs[1]).toMatchObject({ value: expression });
    expect(template.outputs[2]).toMatchObject({ value: direct });
    expect(template.outputs[3]).toEqual({
      mode: 'constant',
      signal: { kind: 'wildcard', value: 'each' },
      value: 9,
    });
    expect(template.outputs[4]).toEqual({
      mode: 'copy',
      signal: { kind: 'wildcard', value: 'everything' },
    });
    expect(template.elseOutputs?.[0]).toMatchObject({ value: expression });
    expect(template.elseOutputs?.[1]).toEqual({
      mode: 'copy',
      signal: { kind: 'wildcard', value: 'each' },
    });
    expect(inspectDeciderConfigurationTemplate(template, '$.template').usedParameters).toEqual([
      amount,
      direct,
    ]);
    expect(Object.isFrozen(input)).toBe(false);
    expect(Object.isFrozen(input.outputs)).toBe(false);
    expect(Object.isFrozen(input.outputs[0])).toBe(false);
    expect(input.outputs[0]?.value).toBe(expression);

    const other = createBlueprintParameterSession();
    const foreign = createBlueprintNumericExpression(other, { kind: 'literal', value: 1 });
    for (const invalid of [foreign, { kind: 'literal', value: 1 }]) {
      expect(() =>
        createDeciderConfigurationTemplate(session, {
          condition,
          outputs: [
            { mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: invalid },
          ],
        }),
      ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].value' }));
    }
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition,
        outputs: [
          {
            mode: 'copy',
            signal: { kind: 'wildcard', value: 'each' },
            value: expression,
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].value' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition,
        outputs: [
          {
            mode: 'constant',
            signal: { kind: 'wildcard', value: expression },
            value: 1,
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].signal.value' }));
  });

  test('budgets expression DAG nodes once and avoids expanding shared subgraphs', () => {
    const session = createBlueprintParameterSession();
    let shared: unknown = createBlueprintNumericExpression(session, {
      kind: 'literal',
      value: 1,
    });
    for (let depth = 0; depth < 18; depth += 1) {
      shared = createBlueprintNumericExpression(session, {
        kind: 'binary',
        operator: 'add',
        left: shared,
        right: shared,
      });
    }
    const left = {
      kind: 'wildcard',
      value: 'each',
      refKind: 'single',
      network: 'network:in',
    };
    const repeated = createDeciderConfigurationTemplate(session, {
      condition: {
        kind: 'and',
        conditions: [
          {
            kind: 'compare',
            left,
            comparator: '>',
            right: { kind: 'constant', value: shared },
          },
          {
            kind: 'compare',
            left,
            comparator: '<',
            right: { kind: 'constant', value: shared },
          },
        ],
      },
      outputs: [{ mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: shared }],
      elseOutputs: [
        { mode: 'constant', signal: { kind: 'wildcard', value: 'each' }, value: shared },
      ],
    });
    if (repeated.condition.kind !== 'and') throw new Error('expected an and condition');
    expect(repeated.condition.conditions).toHaveLength(2);
    expect(repeated.outputs[0]).toMatchObject({ value: shared });
    expect(repeated.elseOutputs?.[0]).toMatchObject({ value: shared });
    for (const condition of repeated.condition.conditions) {
      if (condition.kind !== 'compare' || condition.right.kind !== 'constant') {
        throw new Error('expected a constant comparison threshold');
      }
      expect(condition.right.value).toBe(shared);
    }

    const balanced = (depth: number): unknown =>
      depth === 0
        ? { kind: 'literal', value: 1 }
        : {
            kind: 'binary',
            operator: 'add',
            left: balanced(depth - 1),
            right: balanced(depth - 1),
          };
    const overBudget = createBlueprintNumericExpression(session, balanced(11));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: {
          kind: 'compare',
          left,
          comparator: '>',
          right: { kind: 'constant', value: overBudget },
        },
        outputs: [],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CP1000',
        path: '$.condition.right.value',
        message: expect.stringContaining(`node limit of ${constantConfigurationLimits.maxNodes}`),
      }),
    );
  });

  test('preserves nested conditions, typed operand slots, wildcard and ordered network pairs', () => {
    const session = createBlueprintParameterSession();
    const count = session.number('threshold', { source });
    const target = session.signal('target', { source });
    const input = {
      condition: {
        kind: 'and',
        conditions: [
          {
            kind: 'compare',
            left: {
              kind: 'signal',
              signal: target,
              refKind: 'pair',
              networks: ['network:red', 'network:green'],
            },
            comparator: '>=',
            right: { kind: 'constant', value: count },
          },
          {
            kind: 'or',
            conditions: [
              {
                kind: 'compare',
                left: {
                  kind: 'wildcard',
                  value: 'anything',
                  refKind: 'single',
                  network: 'network:green',
                },
                comparator: '!=',
                right: {
                  kind: 'signal',
                  signal: target,
                  refKind: 'pair',
                  networks: ['network:green', 'network:red'],
                },
              },
            ],
          },
        ],
      },
      outputs: [],
    };

    const template = createDeciderConfigurationTemplate(session, input);

    expect(template.condition).toEqual(input.condition);
    expect(template.condition).toMatchObject({
      conditions: [
        {
          left: {
            kind: 'signal',
            signal: target,
            refKind: 'pair',
            networks: ['network:red', 'network:green'],
          },
          right: { kind: 'constant', value: count },
        },
        {
          kind: 'or',
          conditions: [
            {
              left: { kind: 'wildcard', value: 'anything', network: 'network:green' },
              right: {
                kind: 'signal',
                signal: target,
                networks: ['network:green', 'network:red'],
              },
            },
          ],
        },
      ],
    });
    expect(Object.isFrozen(template)).toBe(true);
    expect(Object.isFrozen(template.condition)).toBe(true);
    if (template.condition.kind === 'and') {
      expect(Object.isFrozen(template.condition.conditions)).toBe(true);
      const left =
        template.condition.conditions[0]?.kind === 'compare'
          ? template.condition.conditions[0].left
          : undefined;
      expect(
        left?.kind === 'signal' && left.refKind === 'pair' ? Object.isFrozen(left.networks) : false,
      ).toBe(true);
    }
    expect(input.condition).toEqual(template.condition);
    expect(input.condition).not.toBe(template.condition);
  });

  test('rejects wrong-kind, foreign and forged handles in typed condition slots', () => {
    const session = createBlueprintParameterSession();
    const foreign = createBlueprintParameterSession();
    const count = session.number('count');
    const target = session.signal('target');
    const foreignSignal = foreign.signal('foreign', { source });
    const base = {
      condition: {
        kind: 'compare',
        left: { kind: 'signal', signal: target, refKind: 'single', network: 'network:input' },
        comparator: '>',
        right: { kind: 'constant', value: 1 },
      },
      outputs: [],
    };

    expect(() =>
      createDeciderConfigurationTemplate(session, {
        ...base,
        condition: { ...base.condition, left: { ...base.condition.left, signal: count } },
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.left.signal' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        ...base,
        condition: {
          ...base.condition,
          right: { kind: 'constant', value: target },
        },
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.right.value' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        ...base,
        condition: { ...base.condition, left: { ...base.condition.left, signal: foreignSignal } },
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'CP1001', path: '$.condition.left.signal', span: source }),
    );
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        ...base,
        condition: {
          ...base.condition,
          comparator: { kind: 'number', label: 'forged' },
        },
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition.comparator' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, { ...base, condition: count }),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.condition' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        ...base,
        condition: {
          kind: 'compare',
          left: {
            kind: 'signal',
            signal: target,
            refKind: 'pair',
            networks: [count, 'network:green'],
          },
          comparator: '>',
          right: { kind: 'constant', value: 1 },
        },
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'CP1001', path: '$.condition.left.networks[0]' }),
    );
  });

  test('rejects malformed, cyclic, sparse and accessor-backed recursive data safely', () => {
    const session = createBlueprintParameterSession();
    const cyclic: Record<string, unknown> = { kind: 'and', conditions: [] };
    (cyclic.conditions as unknown[]).push(cyclic);
    expect(() =>
      createDeciderConfigurationTemplate(session, { condition: cyclic, outputs: [] }),
    ).toThrowError(expect.objectContaining({ code: 'CP1000' }));

    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: { kind: 'and', conditions: new Array(1) },
        outputs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1000', path: '$.condition.conditions[0]' }));

    let calls = 0;
    const compare = {
      kind: 'compare',
      left: { kind: 'wildcard', value: 'each', refKind: 'single', network: 'network:input' },
      comparator: '>',
      right: { kind: 'constant', value: 1 },
    };
    Object.defineProperty(compare, 'comparator', {
      enumerable: true,
      get() {
        calls += 1;
        return '>';
      },
    });
    expect(() =>
      createDeciderConfigurationTemplate(session, { condition: compare, outputs: [] }),
    ).toThrowError(expect.objectContaining({ code: 'CP1000', path: '$.condition.comparator' }));
    expect(calls).toBe(0);

    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: { kind: 'unknown', conditions: [] },
        outputs: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'CP1000', path: '$.condition.kind' }));
  });

  test('enforces shared depth and byte budgets for nested conditions and parameter metadata', () => {
    const session = createBlueprintParameterSession();
    let tooDeep: unknown = {
      kind: 'compare',
      left: {
        kind: 'wildcard',
        value: 'each',
        refKind: 'single',
        network: 'network:input',
      },
      comparator: '>',
      right: { kind: 'constant', value: 0 },
    };
    for (let index = 0; index < 36; index += 1) {
      tooDeep = { kind: 'and', conditions: [tooDeep] };
    }
    expect(() =>
      createDeciderConfigurationTemplate(session, { condition: tooDeep, outputs: [] }),
    ).toThrowError(
      expect.objectContaining({ code: 'CP1000', message: expect.stringContaining('depth limit') }),
    );

    const huge = session.number('x'.repeat(270_000));
    expect(() =>
      createDeciderConfigurationTemplate(session, {
        condition: {
          kind: 'compare',
          left: {
            kind: 'wildcard',
            value: 'each',
            refKind: 'single',
            network: 'network:input',
          },
          comparator: '>',
          right: { kind: 'constant', value: huge },
        },
        outputs: [],
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'CP1000', message: expect.stringContaining('byte limit') }),
    );
  });

  test('preserves ordered then/else output modes, wildcard distinctions, and optional input refs', () => {
    const session = createBlueprintParameterSession();
    const amount = session.number('amount', { defaultValue: 0 });
    const target = session.signal('target', { defaultValue: signal('item', 'iron-plate') });
    const repeatedCopy = {
      mode: 'copy',
      signal: { kind: 'signal', signal: target },
      input: { refKind: 'single', network: 'network:red' },
    };
    const template = createDeciderConfigurationTemplate(session, {
      condition: {
        kind: 'compare',
        left: {
          kind: 'wildcard',
          value: 'each',
          refKind: 'single',
          network: 'network:input',
        },
        comparator: '>',
        right: { kind: 'constant', value: 0 },
      },
      outputs: [
        {
          mode: 'constant',
          signal: { kind: 'signal', signal: target },
          value: amount,
          input: { refKind: 'pair', networks: ['network:green', 'network:red'] },
        },
        { mode: 'copy', signal: { kind: 'wildcard', value: 'everything' } },
        {
          mode: 'copy',
          signal: { kind: 'signal', signal: target },
          input: { refKind: 'single', network: 'network:red' },
        },
        repeatedCopy,
      ],
      elseOutputs: [
        { mode: 'constant', signal: { kind: 'wildcard', value: 'anything' }, value: amount },
        { mode: 'copy', signal: { kind: 'signal', signal: target } },
      ],
    });

    expect(template.outputs).toEqual([
      {
        mode: 'constant',
        signal: { kind: 'signal', signal: target },
        value: amount,
        input: { refKind: 'pair', networks: ['network:green', 'network:red'] },
      },
      { mode: 'copy', signal: { kind: 'wildcard', value: 'everything' } },
      {
        mode: 'copy',
        signal: { kind: 'signal', signal: target },
        input: { refKind: 'single', network: 'network:red' },
      },
      {
        mode: 'copy',
        signal: { kind: 'signal', signal: target },
        input: { refKind: 'single', network: 'network:red' },
      },
    ]);
    expect(template.elseOutputs).toEqual([
      { mode: 'constant', signal: { kind: 'wildcard', value: 'anything' }, value: amount },
      { mode: 'copy', signal: { kind: 'signal', signal: target } },
    ]);
    expect(Object.isFrozen(template.outputs)).toBe(true);
    expect(Object.isFrozen(template.outputs[0]?.input)).toBe(true);
    if (template.outputs[0]?.input?.refKind === 'pair') {
      expect(Object.isFrozen(template.outputs[0].input.networks)).toBe(true);
    }
  });

  test('rejects parameter handles in output mode, wildcard, and network-reference slots', () => {
    const session = createBlueprintParameterSession();
    const count = session.number('count');
    const target = session.signal('target');
    const base = {
      condition: {
        kind: 'compare',
        left: { kind: 'wildcard', value: 'each', refKind: 'single', network: 'network:input' },
        comparator: '>',
        right: { kind: 'constant', value: 0 },
      },
      outputs: [{ mode: 'copy', signal: { kind: 'signal', signal: target } }],
    };
    const withOutput = (outputValue: unknown) => ({ ...base, outputs: [outputValue] });

    expect(() =>
      createDeciderConfigurationTemplate(session, withOutput({ ...base.outputs[0], mode: count })),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].mode' }));
    expect(() =>
      createDeciderConfigurationTemplate(
        session,
        withOutput({ mode: 'constant', signal: { kind: 'wildcard', value: count }, value: 1 }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].signal.value' }));
    expect(() =>
      createDeciderConfigurationTemplate(
        session,
        withOutput({
          mode: 'copy',
          signal: { kind: 'signal', signal: target },
          input: { refKind: 'single', network: count },
        }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].input.network' }));
    expect(() =>
      createDeciderConfigurationTemplate(
        session,
        withOutput({ mode: 'copy', signal: { kind: 'signal', signal: count } }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].signal.signal' }));
    expect(() =>
      createDeciderConfigurationTemplate(
        session,
        withOutput({ mode: 'constant', signal: { kind: 'signal', signal: target }, value: target }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'CP1001', path: '$.outputs[0].value' }));
    expect(() =>
      createDeciderConfigurationTemplate(session, { ...base, outputs: new Array(1) }),
    ).toThrowError(expect.objectContaining({ code: 'CP1000', path: '$.outputs[0]' }));
  });
});
