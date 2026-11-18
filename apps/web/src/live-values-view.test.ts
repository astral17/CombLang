import type { NetworkId } from '@comblang/shared';
import { describe, expect, it } from 'vitest';

import type { CircuitTimelineSample } from './source-demo.js';
import { liveValuesSnapshot } from './live-values-view.js';

const timeline: CircuitTimelineSample[] = [
  {
    tick: 0,
    networks: [
      {
        id: 'network:input' as NetworkId,
        name: '$combinator:1:primary',
        displayName: 'Input',
        color: 'red',
        signals: [],
      },
      {
        id: 'network:output' as NetworkId,
        name: '$combinator:3:primary',
        displayName: 'Output',
        color: 'green',
        signals: [
          { signal: { type: 'virtual', name: 'signal-A' }, value: 7 },
          { signal: { type: 'item', name: 'iron-plate', quality: 'legendary' }, value: 2 },
        ],
      },
    ],
  },
  {
    tick: 1,
    networks: [
      {
        id: 'network:input' as NetworkId,
        name: '$combinator:1:primary',
        displayName: 'Input',
        color: 'red',
        signals: [],
      },
      {
        id: 'network:output' as NetworkId,
        name: '$combinator:3:primary',
        displayName: 'Output',
        color: 'green',
        signals: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 9 }],
      },
    ],
  },
];

describe('current Network values', () => {
  it('shows every Network immediately when All Networks is selected', () => {
    expect(liveValuesSnapshot(timeline, 0, '')).toMatchObject({
      tick: 0,
      selectedNetwork: false,
      rows: [
        { networkName: 'Output', signal: 'item/iron-plate@legendary', value: 2 },
        { networkName: 'Output', signal: 'virtual/signal-A', value: 7 },
      ],
    });
  });

  it('uses the Network dropdown to filter the current selected tick', () => {
    expect(liveValuesSnapshot(timeline, 1, 'network:output')).toMatchObject({
      tick: 1,
      selectedNetwork: true,
      rows: [{ networkId: 'network:output', signal: 'virtual/signal-A', value: 9 }],
    });
  });

  it('explains an empty snapshot and the meaning of absent signals', () => {
    expect(liveValuesSnapshot(timeline, 0, 'network:input')).toMatchObject({
      tick: 0,
      rows: [],
      emptyMessage: 'No non-zero signals at T0. Any absent signal reads as 0.',
    });
  });

  it('provides a useful state before a circuit is compiled', () => {
    expect(liveValuesSnapshot([], 0, '')).toMatchObject({
      rows: [],
      selectedNetwork: false,
    });
    expect(liveValuesSnapshot([], 0, '')).not.toHaveProperty('emptyMessage');
  });
});
