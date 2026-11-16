import { signal } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';
import { describe, expect, test } from 'vitest';

import type { CircuitTimelineSample } from './source-demo.js';
import {
  SIMULATION_VIEW_CELL_BUDGET,
  simulationDetailView,
  simulationNetworkPage,
  simulationOverviewView,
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
