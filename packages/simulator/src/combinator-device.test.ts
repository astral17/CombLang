import {
  canonicalizeConstantConfiguration,
  constantConfigurationFromOutputs,
  signal,
  SparseBus,
  UnsupportedConstantConfigurationError,
} from '@comblang/factorio';
import type { DeviceId, NetworkId } from '@comblang/shared';
import { describe, expect, it } from 'vitest';

import {
  ArithmeticCombinatorDevice,
  ArithmeticValueCombinatorDevice,
  ConstantCombinatorDevice,
  ConstantValueCombinatorDevice,
  DeciderCombinatorDevice,
  DeciderValueCombinatorDevice,
  SelectorCombinatorDevice,
} from './combinator-device.js';
import { knownBus, unknownBus } from './bus-value.js';
import {
  evaluateDecider,
  preparedDeciderIndexFor,
  registerPreparedDeciderIndex,
  type DeciderCombinatorConfig,
  type DeciderCondition,
} from './decider.js';
import { SimulationKernel } from './kernel.js';
import { ValueSimulationKernel } from './value-kernel.js';

const input = 'network:input' as NetworkId;
const secondInput = 'network:second-input' as NetworkId;
const output = 'network:output' as NetworkId;
const fanout = 'network:fanout' as NetworkId;
const a = signal('virtual', 'signal-A');
const b = signal('virtual', 'signal-B');

describe('combinator simulation devices', () => {
  it('evaluates Each feedback from T0 and exposes the increment at T+1', () => {
    const kernel = new SimulationKernel();
    kernel.setInitialNetwork(
      input,
      new SparseBus([
        [a, 1],
        [b, 2],
      ]),
    );
    kernel.addDevice(
      new ArithmeticCombinatorDevice({
        id: 'device:each-feedback' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [input],
        combinator: {
          left: { kind: 'each' },
          operation: 'add',
          right: { kind: 'constant', value: 1 },
          output: { kind: 'each' },
        },
      }),
    );

    expect(kernel.snapshot.tick).toBe(0);
    expect(kernel.snapshot.read(input).toJSON()).toEqual([
      { signal: a, value: 1 },
      { signal: b, value: 2 },
    ]);
    const first = kernel.step();
    expect(first.tick).toBe(1);
    expect(first.read(input).toJSON()).toEqual([
      { signal: a, value: 2 },
      { signal: b, value: 3 },
    ]);
    const second = kernel.step();
    expect(second.tick).toBe(2);
    expect(second.read(input).toJSON()).toEqual([
      { signal: a, value: 3 },
      { signal: b, value: 4 },
    ]);
  });

  it('re-evaluates Each feedback through the known-value kernel on each tick', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(input, knownBus(new SparseBus([[a, 3]])));
    kernel.addDevice(
      new ArithmeticValueCombinatorDevice({
        id: 'device:known-each-feedback' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [input],
        combinator: {
          left: { kind: 'each' },
          operation: 'add',
          right: { kind: 'constant', value: 1 },
          output: { kind: 'each' },
        },
      }),
    );

    const initial = kernel.snapshot.read(input);
    expect(initial.kind).toBe('known');
    if (initial.kind === 'known') expect(initial.bus.get(a)).toBe(3);

    const first = kernel.step();
    const firstValue = first.read(input);
    expect(first.tick).toBe(1);
    expect(firstValue.kind).toBe('known');
    if (firstValue.kind === 'known') expect(firstValue.bus.get(a)).toBe(4);

    const second = kernel.step();
    const secondValue = second.read(input);
    expect(second.tick).toBe(2);
    expect(secondValue.kind).toBe('known');
    if (secondValue.kind === 'known') expect(secondValue.bus.get(a)).toBe(5);
  });

  it('runs a known-value Each Decider through the same feedback circuit path', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(input, knownBus(new SparseBus([[a, 3]])));
    kernel.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:known-each-decider-feedback' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [input],
        combinator: {
          condition: {
            kind: 'compare',
            left: { kind: 'wildcard', value: 'each' },
            comparator: '>',
            right: { kind: 'constant', value: 0 },
          },
          outputs: [
            {
              mode: 'constant',
              signal: { kind: 'wildcard', value: 'each' },
              value: 5,
            },
          ],
        },
      }),
    );

    const first = kernel.step().read(input);
    expect(first.kind).toBe('known');
    if (first.kind === 'known') expect(first.bus.get(a)).toBe(5);
    const second = kernel.step().read(input);
    expect(second.kind).toBe('known');
    if (second.kind === 'known') expect(second.bus.get(a)).toBe(5);
  });

  it('aggregates selected input networks and broadcasts at T+1', () => {
    const kernel = new SimulationKernel();
    kernel.setInitialNetwork(input, new SparseBus([[a, 20]]));
    kernel.setInitialNetwork(secondInput, new SparseBus([[a, 22]]));
    kernel.addDevice(
      new ArithmeticCombinatorDevice({
        id: 'device:add-zero' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output, fanout],
        combinator: {
          left: { kind: 'signal', signal: a },
          operation: 'add',
          right: { kind: 'constant', value: 0 },
          output: { kind: 'signal', signal: a },
        },
      }),
    );

    expect(kernel.snapshot.read(output).get(a)).toBe(0);
    expect(kernel.step().read(output).get(a)).toBe(42);
    expect(kernel.snapshot.read(fanout).get(a)).toBe(42);
  });

  it('evaluates a decider from T and exposes its output at T+1', () => {
    const kernel = new SimulationKernel();
    kernel.setInitialNetwork(input, new SparseBus([[a, 5]]));
    kernel.addDevice(
      new DeciderCombinatorDevice({
        id: 'device:positive' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator: {
          condition: {
            kind: 'compare',
            left: { kind: 'signal', signal: a },
            comparator: '>',
            right: { kind: 'constant', value: 0 },
          },
          outputs: [
            {
              mode: 'constant',
              signal: { kind: 'signal', signal: a },
              value: 1,
            },
          ],
        },
      }),
    );

    expect(kernel.snapshot.read(output).get(a)).toBe(0);
    expect(kernel.step().read(output).get(a)).toBe(1);
  });

  it('broadcasts constant combinator values every tick', () => {
    const kernel = new SimulationKernel();
    kernel.addDevice(
      new ConstantCombinatorDevice({
        id: 'device:constant' as DeviceId,
        outputNetworks: [output, fanout],
        configuration: constantConfigurationFromOutputs([{ signal: a, value: 5 }]),
      }),
    );

    expect(kernel.snapshot.read(output).get(a)).toBe(0);
    expect(kernel.step().read(output).get(a)).toBe(5);
    expect(kernel.step().read(fanout).get(a)).toBe(5);
  });

  it('rejects unsupported Constant sections in the sparse-bus kernel', () => {
    const kernel = new SimulationKernel();
    kernel.addDevice(
      new ConstantCombinatorDevice({
        id: 'device:unsupported-constant' as DeviceId,
        outputNetworks: [output],
        configuration: canonicalizeConstantConfiguration({
          sections: [{ group: 'backup', multiplier: 1.5, filters: [{ signal: a, value: 5 }] }],
        }),
      }),
    );

    expect(() => kernel.step()).toThrowError(UnsupportedConstantConfigurationError);
    try {
      kernel.step();
      expect.fail('Expected sparse-bus Constant evaluation to reject the configuration.');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'FC1003',
        reasons: ['non-unit-multiplier', 'group'],
      });
    }
  });

  it('evaluates a Selector from T and exposes its selected row at T+1', () => {
    const kernel = new SimulationKernel();
    kernel.setInitialNetwork(
      input,
      new SparseBus([
        [a, 4],
        [b, 2],
      ]),
    );
    kernel.addDevice(
      new SelectorCombinatorDevice({
        id: 'device:selector' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator: { operation: 'select', index: 1 },
      }),
    );

    expect(kernel.snapshot.read(output).get(a)).toBe(0);
    expect(kernel.snapshot.read(output).get(b)).toBe(0);
    const next = kernel.step();
    expect(next.tick).toBe(1);
    expect(next.read(output).get(a)).toBe(0);
    expect(next.read(output).get(b)).toBe(2);
  });

  it('broadcasts the same Constant configuration through the value kernel', () => {
    const kernel = new ValueSimulationKernel();
    kernel.addDevice(
      new ConstantValueCombinatorDevice({
        id: 'device:value-constant' as DeviceId,
        outputNetworks: [output],
        configuration: constantConfigurationFromOutputs([
          { signal: a, value: 5 },
          { signal: a, value: -2 },
        ]),
      }),
    );

    const value = kernel.step().read(output);
    expect(value.kind).toBe('known');
    if (value.kind === 'known') expect(value.bus.get(a)).toBe(3);
  });

  it('returns stable Unknown provenance for unsupported Constant sections', () => {
    const kernel = new ValueSimulationKernel();
    kernel.addDevice(
      new ConstantValueCombinatorDevice({
        id: 'device:value-unsupported-constant' as DeviceId,
        outputNetworks: [output],
        configuration: canonicalizeConstantConfiguration({
          sections: [{ group: 'backup', multiplier: 1.5, filters: [{ signal: a, value: 5 }] }],
        }),
      }),
    );

    expect(kernel.step().read(output)).toEqual({
      kind: 'unknown',
      origins: [
        {
          id: 'unmodeled:device:value-unsupported-constant:constant-configuration',
          description:
            'Unmodeled Constant configuration for device:value-unsupported-constant: non-unit-multiplier, group.',
          path: [],
        },
      ],
    });
  });

  it('propagates Unknown through an arithmetic combinator', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:1', description: 'unmodeled object' }]),
    );
    kernel.addDevice(
      new ArithmeticValueCombinatorDevice({
        id: 'device:add-zero' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator: {
          left: { kind: 'signal', signal: a },
          operation: 'add',
          right: { kind: 'constant', value: 0 },
          output: { kind: 'signal', signal: a },
        },
      }),
    );

    expect(kernel.step().read(output)).toEqual({
      kind: 'unknown',
      origins: [
        {
          id: 'object:1',
          description: 'unmodeled object',
          path: ['device:add-zero'],
        },
      ],
    });
  });

  it('does not propagate an Unknown wire that the arithmetic config does not read', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:1', description: 'unmodeled object' }]),
    );
    kernel.setInitialNetwork(secondInput, knownBus(new SparseBus([[a, 7]])));
    kernel.addDevice(
      new ArithmeticValueCombinatorDevice({
        id: 'device:green-only' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output],
        combinator: {
          left: { kind: 'signal', signal: a, networks: { red: false, green: true } },
          operation: 'add',
          right: { kind: 'constant', value: 1 },
          output: { kind: 'signal', signal: a },
        },
      }),
    );

    const value = kernel.step().read(output);
    expect(value.kind).toBe('known');
    if (value.kind === 'known') expect(value.bus.get(a)).toBe(8);
  });

  it('propagates Unknown from a right Each comparison mask', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(input, knownBus(new SparseBus([[a, 5]])));
    kernel.setInitialNetwork(
      secondInput,
      unknownBus([{ id: 'object:right-each', description: 'unknown right Each input' }]),
    );
    kernel.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:right-each-unknown' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output],
        combinator: {
          condition: {
            kind: 'compare',
            left: { kind: 'signal', signal: a, networks: { red: true, green: false } },
            comparator: '>',
            right: {
              kind: 'wildcard',
              value: 'each',
              networks: { red: false, green: true },
            },
          },
          outputs: [{ mode: 'constant', signal: { kind: 'signal', signal: b }, value: 1 }],
        },
      }),
    );

    expect(kernel.step().read(output)).toEqual({
      kind: 'unknown',
      origins: [
        {
          id: 'object:right-each',
          description: 'unknown right Each input',
          path: ['device:right-each-unknown'],
        },
      ],
    });
  });

  it('propagates Unknown through a decider condition', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:1', description: 'unmodeled object' }]),
    );
    kernel.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:positive' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator: {
          condition: {
            kind: 'compare',
            left: { kind: 'signal', signal: a },
            comparator: '>',
            right: { kind: 'constant', value: 0 },
          },
          outputs: [
            {
              mode: 'constant',
              signal: { kind: 'signal', signal: a },
              value: 1,
            },
          ],
        },
      }),
    );

    expect(kernel.step().read(output)).toMatchObject({
      kind: 'unknown',
      origins: [{ id: 'object:1', path: ['device:positive'] }],
    });
  });

  it('does not propagate Unknown from the inactive decider branch', () => {
    const kernel = new ValueSimulationKernel();
    kernel.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:1', description: 'unmodeled object' }]),
    );
    kernel.setInitialNetwork(secondInput, knownBus(new SparseBus([[a, 0]])));
    kernel.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:branch-aware' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output],
        combinator: {
          condition: {
            kind: 'compare',
            left: { kind: 'signal', signal: a, networks: { red: false, green: true } },
            comparator: '>',
            right: { kind: 'constant', value: 0 },
          },
          outputs: [
            {
              mode: 'copy',
              signal: { kind: 'signal', signal: b },
              networks: { red: true, green: false },
            },
          ],
          elseOutputs: [{ mode: 'constant', signal: { kind: 'signal', signal: a }, value: 123 }],
        },
      }),
    );

    const value = kernel.step().read(output);
    expect(value.kind).toBe('known');
    if (value.kind === 'known') expect(value.bus.get(a)).toBe(123);
  });

  it('short-circuits three-valued AND and OR conditions', () => {
    for (const [kind, knownValue, expected] of [
      ['and', 0, 11],
      ['or', 1, 22],
    ] as const) {
      const kernel = new ValueSimulationKernel();
      kernel.setInitialNetwork(
        input,
        unknownBus([{ id: 'object:1', description: 'unmodeled object' }]),
      );
      kernel.setInitialNetwork(secondInput, knownBus(new SparseBus([[a, knownValue]])));
      kernel.addDevice(
        new DeciderValueCombinatorDevice({
          id: `device:${kind}` as DeviceId,
          inputNetworks: { red: input, green: secondInput },
          outputNetworks: [output],
          combinator: {
            condition: {
              kind,
              conditions: [
                {
                  kind: 'compare',
                  left: { kind: 'signal', signal: a, networks: { red: false, green: true } },
                  comparator: '>',
                  right: { kind: 'constant', value: 0 },
                },
                {
                  kind: 'compare',
                  left: { kind: 'signal', signal: a, networks: { red: true, green: false } },
                  comparator: '>',
                  right: { kind: 'constant', value: 0 },
                },
              ],
            },
            outputs: [{ mode: 'constant', signal: { kind: 'signal', signal: a }, value: 22 }],
            elseOutputs: [{ mode: 'constant', signal: { kind: 'signal', signal: a }, value: 11 }],
          },
        }),
      );

      const value = kernel.step().read(output);
      expect(value.kind).toBe('known');
      if (value.kind === 'known') expect(value.bus.get(a)).toBe(expected);
    }
  });

  it('uses one registered index in both known-input Decider device paths', () => {
    const combinator = {
      condition: {
        kind: 'or' as const,
        conditions: [
          {
            kind: 'compare' as const,
            left: { kind: 'wildcard' as const, value: 'each' as const },
            comparator: '=' as const,
            right: { kind: 'constant' as const, value: 1 },
          },
          {
            kind: 'compare' as const,
            left: { kind: 'wildcard' as const, value: 'each' as const },
            comparator: '=' as const,
            right: { kind: 'constant' as const, value: 2 },
          },
        ],
      },
      outputs: [
        { mode: 'copy' as const, signal: { kind: 'wildcard' as const, value: 'each' as const } },
      ],
    };
    registerPreparedDeciderIndex(combinator);
    expect(preparedDeciderIndexFor(combinator)).toBeDefined();

    const concrete = new SimulationKernel();
    concrete.setInitialNetwork(
      input,
      new SparseBus([
        [a, 1],
        [b, 2],
      ]),
    );
    concrete.addDevice(
      new DeciderCombinatorDevice({
        id: 'device:indexed-concrete' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator,
      }),
    );
    expect(concrete.step().read(output).toJSON()).toEqual([
      { signal: a, value: 1 },
      { signal: b, value: 2 },
    ]);

    const knownValue = new ValueSimulationKernel();
    knownValue.setInitialNetwork(
      input,
      knownBus(
        new SparseBus([
          [a, 1],
          [b, 2],
        ]),
      ),
    );
    knownValue.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:indexed-value' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator,
      }),
    );
    const knownResult = knownValue.step().read(output);
    expect(knownResult.kind).toBe('known');
    if (knownResult.kind === 'known') {
      expect(knownResult.bus.toJSON()).toEqual([
        { signal: a, value: 1 },
        { signal: b, value: 2 },
      ]);
    }

    const unknownValue = new ValueSimulationKernel();
    unknownValue.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:indexed-input', description: 'unknown Each input' }]),
    );
    unknownValue.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:indexed-unknown' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator,
      }),
    );
    expect(unknownValue.step().read(output)).toEqual({
      kind: 'unknown',
      origins: [
        {
          id: 'object:indexed-input',
          description: 'unknown Each input',
          path: ['device:indexed-unknown'],
        },
      ],
    });
  });

  it('keeps directly supplied mutable Decider configs live in both device types', () => {
    const makeMutableConfig = (id: string) => {
      const right = { kind: 'constant' as const, value: 0 };
      const combinator = {
        condition: {
          kind: 'compare' as const,
          left: { kind: 'wildcard' as const, value: 'each' as const },
          comparator: '>' as const,
          right,
        },
        outputs: [
          { mode: 'copy' as const, signal: { kind: 'wildcard' as const, value: 'each' as const } },
        ],
      };
      return {
        right,
        config: {
          id: id as DeviceId,
          inputNetworks: { red: input },
          outputNetworks: [input],
          combinator,
        },
      };
    };

    const concreteConfig = makeMutableConfig('device:mutable-concrete');
    const concrete = new SimulationKernel();
    concrete.setInitialNetwork(input, new SparseBus([[a, 1]]));
    concrete.addDevice(new DeciderCombinatorDevice(concreteConfig.config));
    expect(concrete.step().read(input).get(a)).toBe(1);
    concreteConfig.right.value = 1;
    expect(concrete.step().read(input).get(a)).toBe(0);

    const valueConfig = makeMutableConfig('device:mutable-value');
    const value = new ValueSimulationKernel();
    value.setInitialNetwork(input, knownBus(new SparseBus([[a, 1]])));
    value.addDevice(new DeciderValueCombinatorDevice(valueConfig.config));
    const first = value.step().read(input);
    expect(first.kind).toBe('known');
    if (first.kind === 'known') expect(first.bus.get(a)).toBe(1);
    valueConfig.right.value = 1;
    const second = value.step().read(input);
    expect(second.kind).toBe('known');
    if (second.kind === 'known') expect(second.bus.get(a)).toBe(0);
  });

  it('uses the prepared dependency mask for Unknown on used and unused lanes', () => {
    const combinator = {
      condition: {
        kind: 'compare' as const,
        left: {
          kind: 'wildcard' as const,
          value: 'each' as const,
          networks: { red: true, green: false },
        },
        comparator: '=' as const,
        right: { kind: 'constant' as const, value: 1 },
      },
      outputs: [
        { mode: 'constant' as const, signal: { kind: 'signal' as const, signal: a }, value: 9 },
      ],
    };
    registerPreparedDeciderIndex(combinator);
    expect(preparedDeciderIndexFor(combinator)).toBeDefined();

    const usedLane = new ValueSimulationKernel();
    usedLane.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:used-red', description: 'red input' }]),
    );
    usedLane.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:prepared-used-lane' as DeviceId,
        inputNetworks: { red: input },
        outputNetworks: [output],
        combinator,
      }),
    );
    expect(usedLane.step().read(output)).toMatchObject({ kind: 'unknown' });

    const unusedLane = new ValueSimulationKernel();
    unusedLane.setInitialNetwork(input, knownBus(new SparseBus([[a, 1]])));
    unusedLane.setInitialNetwork(
      secondInput,
      unknownBus([{ id: 'object:unused-green', description: 'green input' }]),
    );
    unusedLane.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:prepared-unused-lane' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output],
        combinator,
      }),
    );
    expect(unusedLane.step().read(output)).toEqual({
      kind: 'known',
      bus: new SparseBus([[a, 9]]),
    });

    const emptyMaskConfig = {
      condition: {
        kind: 'compare' as const,
        left: {
          kind: 'wildcard' as const,
          value: 'each' as const,
          networks: { red: false, green: false },
        },
        comparator: '=' as const,
        right: { kind: 'constant' as const, value: 1 },
      },
      outputs: [
        { mode: 'constant' as const, signal: { kind: 'signal' as const, signal: a }, value: 5 },
      ],
    };
    registerPreparedDeciderIndex(emptyMaskConfig);
    expect(preparedDeciderIndexFor(emptyMaskConfig)?.valueDependencyMask).toEqual({
      red: false,
      green: false,
    });
    const emptyMask = new ValueSimulationKernel();
    emptyMask.setInitialNetwork(
      input,
      unknownBus([{ id: 'object:empty-red', description: 'red' }]),
    );
    emptyMask.setInitialNetwork(
      secondInput,
      unknownBus([{ id: 'object:empty-green', description: 'green' }]),
    );
    emptyMask.addDevice(
      new DeciderValueCombinatorDevice({
        id: 'device:prepared-empty-mask' as DeviceId,
        inputNetworks: { red: input, green: secondInput },
        outputNetworks: [output],
        combinator: emptyMaskConfig,
      }),
    );
    expect(emptyMask.step().read(output)).toEqual({ kind: 'known', bus: new SparseBus() });
  });

  it('keeps directly supplied mutable condition groups live in both device types', () => {
    const compareEach = (value: number): DeciderCondition => ({
      kind: 'compare',
      left: { kind: 'wildcard', value: 'each', networks: { red: true, green: false } },
      comparator: '=',
      right: { kind: 'constant', value },
    });
    const conditions: DeciderCondition[] = [compareEach(1)];
    const combinator: DeciderCombinatorConfig = {
      condition: { kind: 'or', conditions },
      outputs: [
        {
          mode: 'copy',
          signal: { kind: 'wildcard', value: 'each' },
          networks: { red: true, green: false },
        },
      ],
    };
    const inputBus = new SparseBus([
      [a, 1],
      [b, 2],
    ]);
    const concrete = new DeciderCombinatorDevice({
      id: 'device:mutable-groups-concrete' as DeviceId,
      inputNetworks: { red: input },
      outputNetworks: [output],
      combinator,
    });
    const concreteSnapshot = { tick: 0, read: () => inputBus.clone() };
    const value = new DeciderValueCombinatorDevice({
      id: 'device:mutable-groups-value' as DeviceId,
      inputNetworks: { red: input },
      outputNetworks: [output],
      combinator,
    });
    const valueSnapshot = { tick: 0, read: () => knownBus(inputBus) };

    const expectedA = [{ signal: a, value: 1 }];
    expect(concrete.evaluate(concreteSnapshot)[0]?.values.toJSON()).toEqual(expectedA);
    expect(value.evaluate(valueSnapshot)[0]?.value).toEqual({
      kind: 'known',
      bus: new SparseBus([[a, 1]]),
    });

    conditions[0] = compareEach(2);
    const expectedB = [{ signal: b, value: 2 }];
    expect(concrete.evaluate(concreteSnapshot)[0]?.values.toJSON()).toEqual(expectedB);
    expect(value.evaluate(valueSnapshot)[0]?.value).toEqual({
      kind: 'known',
      bus: new SparseBus([[b, 2]]),
    });
  });

  it('matches full buses between prepared and regular device paths', () => {
    const inputConfig: DeciderCombinatorConfig = {
      condition: {
        kind: 'and',
        conditions: [
          {
            kind: 'compare',
            left: { kind: 'wildcard', value: 'each', networks: { red: false, green: true } },
            comparator: '>=',
            right: { kind: 'constant', value: 1 },
          },
          {
            kind: 'compare',
            left: { kind: 'wildcard', value: 'each', networks: { red: false, green: true } },
            comparator: '<=',
            right: { kind: 'constant', value: 2 },
          },
          {
            kind: 'compare',
            left: { kind: 'signal', signal: a, networks: { red: true, green: false } },
            comparator: '>',
            right: { kind: 'constant', value: 0 },
          },
        ],
      },
      outputs: [
        {
          mode: 'copy',
          signal: { kind: 'wildcard', value: 'each' },
          networks: { red: false, green: true },
        },
      ],
      elseOutputs: [{ mode: 'constant', signal: { kind: 'signal', signal: b }, value: -3 }],
    };
    const fallbackConfig: DeciderCombinatorConfig = {
      condition: {
        kind: 'compare',
        left: { kind: 'wildcard', value: 'each', networks: { red: false, green: true } },
        comparator: '>',
        right: { kind: 'wildcard', value: 'each', networks: { red: true, green: false } },
      },
      outputs: [
        {
          mode: 'copy',
          signal: { kind: 'wildcard', value: 'each' },
          networks: { red: false, green: true },
        },
      ],
    };
    const buses = {
      red: new SparseBus([
        [a, 1],
        [b, 1],
      ]),
      green: new SparseBus([
        [a, 3],
        [b, 2],
      ]),
    };
    const runAndCompare = (id: string, combinator: DeciderCombinatorConfig, prepared: boolean) => {
      if (prepared) registerPreparedDeciderIndex(combinator);
      expect(preparedDeciderIndexFor(combinator) !== undefined).toBe(prepared);
      const expected = evaluateDecider(combinator, buses).toJSON();

      const concrete = new SimulationKernel();
      concrete.setInitialNetwork(input, buses.red);
      concrete.setInitialNetwork(secondInput, buses.green);
      concrete.addDevice(
        new DeciderCombinatorDevice({
          id: `device:${id}-concrete` as DeviceId,
          inputNetworks: { red: input, green: secondInput },
          outputNetworks: [output],
          combinator,
        }),
      );
      expect(concrete.step().read(output).toJSON()).toEqual(expected);

      const value = new ValueSimulationKernel();
      value.setInitialNetwork(input, knownBus(buses.red));
      value.setInitialNetwork(secondInput, knownBus(buses.green));
      value.addDevice(
        new DeciderValueCombinatorDevice({
          id: `device:${id}-value` as DeviceId,
          inputNetworks: { red: input, green: secondInput },
          outputNetworks: [output],
          combinator,
        }),
      );
      const result = value.step().read(output);
      expect(result.kind).toBe('known');
      if (result.kind === 'known') expect(result.bus.toJSON()).toEqual(expected);
    };

    runAndCompare('prepared-parity', inputConfig, true);
    runAndCompare('fallback-parity', fallbackConfig, false);
  });
});
