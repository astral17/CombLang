import { signal } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import type { CircuitTimelineSample } from './source-demo.js';
import { LiveValuesPaging } from './live-simulation-navigation.js';
import {
  SIMULATION_VIEW_CELL_BUDGET,
  simulationDetailView,
  simulationNetworkPage,
  simulationOverviewView,
  simulationTickWindow,
  simulationValuesMatrix,
  simulationValuesView,
} from './simulation-worker-views.js';

const networkId = (value: string) => value as NetworkId;

function denseTimeline(ticks: number, signalCount: number): CircuitTimelineSample[] {
  const network = networkId('memory');
  const signals = Array.from({ length: signalCount }, (_, index) => ({
    signal: signal('virtual', `signal-${index}`, index % 2 === 0 ? 'normal' : undefined),
    value: index + 1,
  }));
  return Array.from({ length: ticks }, (_, tick) => ({
    tick,
    networks: [
      {
        id: network,
        name: 'memory',
        displayName: 'Memory',
        color: tick % 2 === 0 ? ('green' as const) : ('red' as const),
        signals,
      },
    ],
  }));
}

describe('simulation Worker view projections', () => {
  test('pivots a tick by Network and qualified Signal with reliable zero values', () => {
    const normal = signal('item', 'iron-plate', 'normal');
    const rare = signal('item', 'iron-plate', 'rare');
    const timeline: CircuitTimelineSample[] = [
      {
        tick: 7,
        networks: [
          {
            id: networkId('red'),
            name: 'same',
            color: 'red',
            signals: [{ signal: normal, value: 8 }],
          },
          {
            id: networkId('green'),
            name: 'same',
            color: 'green',
            signals: [{ signal: rare, value: -2 }],
          },
          { id: networkId('empty'), name: 'empty', color: 'red', signals: [] },
        ],
      },
    ];
    const matrix = simulationValuesMatrix(timeline, 7, undefined, 0, 0);
    expect(matrix.signals).toEqual([normal, rare]);
    expect(matrix.networks.map(({ id }) => id)).toEqual(['red', 'green', 'empty']);
    expect(matrix.values).toEqual([
      [8, 0],
      [0, -2],
      [0, 0],
    ]);
    expect(simulationValuesMatrix(timeline, 7, networkId('green'), 0, 0)).toMatchObject({
      signals: [rare],
      values: [[-2]],
    });
    expect(simulationValuesMatrix(timeline, 6, undefined, 0, 0)).toMatchObject({
      state: 'unavailable',
      unavailableReason: 'tick',
      values: [],
    });
  });

  test('pages both matrix axes independently without changing signal columns between row pages', () => {
    const seed = denseTimeline(1, 80)[0]!;
    const source = seed.networks[0]!;
    const timeline = [
      {
        tick: seed.tick,
        networks: Array.from({ length: 42 }, (_, index) => ({
          ...source,
          id: networkId(`network-${index}`),
          signals: index === 0 ? [] : source.signals,
        })),
      },
    ];
    const first = simulationValuesMatrix(timeline, 0, undefined, 0, 32);
    const last = simulationValuesMatrix(timeline, 0, undefined, 32, 32);
    expect(first.values).toHaveLength(16);
    expect(first.values[0]).toEqual(Array(32).fill(0));
    expect(last).toMatchObject({
      networkOffset: 32,
      signalOffset: 32,
      networkTotal: 42,
      signalTotal: 80,
    });
    expect(last.values).toHaveLength(10);
    expect(last.signals).toEqual(first.signals);
  });

  test('preserves both page offsets across ticks and adopts independent clamps on shrink', () => {
    const seed = denseTimeline(1, 36)[0]!.networks[0]!;
    const sample = (tick: number, networks: number, signals: number): CircuitTimelineSample => ({
      tick,
      networks: Array.from({ length: networks }, (_, index) => ({
        ...seed,
        id: networkId(`network-${index}`),
        signals: seed.signals.slice(0, signals),
      })),
    });
    const timeline = [sample(0, 21, 36), sample(1, 21, 36), sample(2, 21, 31), sample(3, 15, 36)];
    const paging = new LiveValuesPaging();
    paging.selectScope(1, '');
    paging.offsets = { networkOffset: 16, signalOffset: 32 };
    const read = (tick: number) => {
      paging.selectScope(1, '');
      const { networkOffset, signalOffset } = paging.offsets;
      return simulationValuesMatrix(timeline, tick, undefined, networkOffset, signalOffset);
    };
    expect(read(0)).toMatchObject({ networkOffset: 16, signalOffset: 32 });
    expect(read(1)).toMatchObject({ networkOffset: 16, signalOffset: 32 });
    expect(read(3)).toMatchObject({ networkOffset: 0, signalOffset: 32 });
    const { networkOffset, signalOffset } = read(2);
    expect({ networkOffset, signalOffset }).toEqual({ networkOffset: 16, signalOffset: 0 });
    paging.offsets = { networkOffset, signalOffset };
    expect(read(1)).toMatchObject({ networkOffset: 16, signalOffset: 0 });
    paging.selectScope(1, 'network-1');
    expect(paging.offsets).toEqual({ networkOffset: 0, signalOffset: 0 });
    paging.offsets = { networkOffset: 16, signalOffset: 32 };
    paging.selectScope(2, 'network-1');
    expect(paging.offsets).toEqual({ networkOffset: 0, signalOffset: 0 });
  });

  test('bounds overview cells and previews for a dense history and many Networks', () => {
    const timeline = Array.from({ length: 512 }, (_, tick) => ({
      tick,
      networks: Array.from({ length: 100 }, (_, index) => ({
        id: networkId(`net-${index}`),
        name: `Network ${index}`,
        color: index % 2 === 0 ? ('green' as const) : ('red' as const),
        signals: Array.from({ length: 20 }, (_, signalIndex) => ({
          signal: signal('virtual', `signal-${signalIndex}`),
          value: tick + signalIndex,
        })),
      })),
    }));

    const view = simulationOverviewView(timeline, 250, 512, 0, 50);
    const cellCount = view.ticks.reduce((count, row) => count + row.cells.length, 0);

    expect(view.ticks).toHaveLength(512);
    expect(view.networkTotal).toBe(100);
    expect(view.networks.length).toBeLessThanOrEqual(16);
    expect(cellCount).toBeLessThanOrEqual(SIMULATION_VIEW_CELL_BUDGET);
    expect(view.ticks[0]?.cells[0]).toMatchObject({ state: 'observed', totalSignals: 20 });
    expect(view.ticks[0]?.cells[0]?.preview).toHaveLength(3);
  });

  test('pages detail Signals with quality identity and an explicit cell budget', () => {
    const timeline = denseTimeline(200, 80);
    const view = simulationDetailView(timeline, networkId('memory'), 100, 512, 64, 32);

    expect(view.state).toBe('observed');
    expect(view.signalTotal).toBe(80);
    expect(view.signalOffset).toBe(64);
    expect(view.signals).toHaveLength(16);
    expect(view.signals[0]).toMatchObject({ name: 'signal-67' });
    expect(view.signals).toContainEqual(signal('virtual', 'signal-68', 'normal'));
    expect(view.ticks.length * view.signals.length).toBeLessThanOrEqual(
      SIMULATION_VIEW_CELL_BUDGET,
    );
    expect(view.ticks).toHaveLength(200);
    expect(view.ticks[100]).toMatchObject({ tick: 100, state: 'observed' });
    expect(view.ticks[100]?.values[0]).toBe(68);
  });

  test('filters before paging value rows and caps the returned page', () => {
    const timeline = denseTimeline(1, 120);
    const view = simulationValuesView(timeline, 0, networkId('memory'), 'SIGNAL-1', 2, 500);

    expect(view.state).toBe('observed');
    expect(view.total).toBeGreaterThan(2);
    expect(view.rows).toHaveLength(Math.min(50, view.total - 2));
    expect(view.rows.every(({ signal: signalId }) => signalId.name.includes('signal-1'))).toBe(
      true,
    );
    expect(view.rows[0]?.signal.name).toBe('signal-100');
  });

  test('keeps an observed empty bus distinct from a missing tick or Network', () => {
    const timeline: CircuitTimelineSample[] = [
      {
        tick: 0,
        networks: [{ id: networkId('empty'), name: 'empty', color: 'green', signals: [] }],
      },
    ];

    expect(simulationValuesView(timeline, 0, networkId('empty'), '', 0, 50)).toMatchObject({
      state: 'empty',
      tick: 0,
      total: 0,
      observedSignalTotal: 0,
    });
    expect(simulationValuesView(timeline, 4, networkId('empty'), '', 0, 50)).toMatchObject({
      state: 'unavailable',
      unavailableReason: 'tick',
    });
    expect(simulationValuesView(timeline, 0, networkId('missing'), '', 0, 50)).toMatchObject({
      state: 'unavailable',
      unavailableReason: 'network',
    });
  });

  test('uses ordered tick lookup for sparse histories and preserves missing-tick centering', () => {
    const ticks = [2, 17, 99, 104];
    const timeline = denseTimeline(ticks.length, 1).map((sample, index) => ({
      ...sample,
      tick: ticks[index]!,
    }));

    expect(simulationTickWindow(timeline, 99, 3)).toMatchObject({
      offset: 1,
      total: 4,
      rows: [{ tick: 17 }, { tick: 99 }, { tick: 104 }],
    });
    expect(simulationTickWindow(timeline, 50, 2)).toMatchObject({
      offset: 0,
      rows: [{ tick: 2 }, { tick: 17 }],
    });
    expect(simulationValuesMatrix(timeline, 99, networkId('memory'), 0, 0)).toMatchObject({
      state: 'observed',
      tick: 99,
      values: [[1]],
    });
    expect(simulationValuesMatrix(timeline, 50, undefined, 0, 0)).toMatchObject({
      state: 'unavailable',
      unavailableReason: 'tick',
    });
    expect(simulationValuesView(timeline, 50, undefined, '', 0, 50)).toMatchObject({
      state: 'unavailable',
      unavailableReason: 'tick',
    });
  });

  test('filters Network metadata before returning a bounded page', () => {
    const timeline = [
      {
        tick: 0,
        networks: Array.from({ length: 100 }, (_, index) => ({
          id: networkId(`net-${index}`),
          name: `Network ${index}`,
          color: 'green' as const,
          signals: [],
        })),
      },
    ];

    const page = simulationNetworkPage(timeline, 0, 500, 'NETWORK 9');
    expect(page.total).toBe(11);
    expect(page.networks).toHaveLength(11);
    expect(page.networks.every(({ name }) => name.includes('9'))).toBe(true);
  });
});
