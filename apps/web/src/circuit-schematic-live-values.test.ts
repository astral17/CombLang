import type { NetworkId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import type { CircuitTimelineSample } from './source-demo.js';
import { selectedNetworkSampleAt } from './circuit-schematic-live-values.js';

const networkId = 'network:live' as NetworkId;
const timeline: CircuitTimelineSample[] = [
  {
    tick: 0,
    networks: [{ id: networkId, name: 'live-name', color: 'red', signals: [] }],
  },
  {
    tick: 1,
    networks: [
      {
        id: networkId,
        name: 'different-friendly-name',
        color: 'red',
        signals: [
          { signal: { type: 'item', name: 'iron-plate' }, value: 2 },
          { signal: { type: 'item', name: 'iron-plate', quality: 'legendary' }, value: 7 },
        ],
      },
    ],
  },
];

describe('selected Live network sample', () => {
  test('matches exact tick and NetworkId, retaining the observed network and signal qualities', () => {
    const selected = selectedNetworkSampleAt(timeline, 1, networkId);
    expect(selected.state).toBe('observed');
    if (selected.state !== 'observed') throw new Error('Expected an observed sample.');
    expect(selected.network.name).toBe('different-friendly-name');
    expect(selected.network.signals).toEqual([
      { signal: { type: 'item', name: 'iron-plate' }, value: 2 },
      { signal: { type: 'item', name: 'iron-plate', quality: 'legendary' }, value: 7 },
    ]);
  });

  test('distinguishes an observed empty bus from a missing Network or tick', () => {
    expect(selectedNetworkSampleAt(timeline, 0, networkId)).toEqual({
      state: 'observed',
      network: timeline[0]?.networks[0],
    });
    expect(selectedNetworkSampleAt(timeline, 0, 'network:missing')).toEqual({
      state: 'unavailable',
      reason: 'network',
    });
    expect(selectedNetworkSampleAt(timeline, 9, networkId)).toEqual({
      state: 'unavailable',
      reason: 'tick',
    });
  });

  test('refreshes from a replacement tick snapshot without any simulation or scene operation', () => {
    const edited: CircuitTimelineSample[] = [
      timeline[0]!,
      {
        tick: 1,
        networks: [
          {
            id: networkId,
            name: 'live-name',
            color: 'red',
            signals: [{ signal: { type: 'virtual', name: 'signal-A' }, value: 0 }],
          },
        ],
      },
    ];
    expect(selectedNetworkSampleAt(timeline, 1, networkId)).not.toEqual(
      selectedNetworkSampleAt(edited, 1, networkId),
    );
    const refreshed = selectedNetworkSampleAt(edited, 1, networkId);
    expect(refreshed.state).toBe('observed');
    if (refreshed.state === 'observed') expect(refreshed.network.signals[0]?.value).toBe(0);
  });
});
