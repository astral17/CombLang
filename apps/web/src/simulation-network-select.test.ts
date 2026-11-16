import { describe, expect, test } from 'vitest';
import type { SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import {
  SimulationNetworkSelectController,
  type SimulationNetworkOption,
  type SimulationNetworkSelectPort,
} from './simulation-network-select.js';
import { SimulationStateEditController } from './simulation-state-edit.js';

class SelectDouble implements SimulationNetworkSelectPort {
  #value = '';
  #options: SimulationNetworkOption[] = [];

  get value(): string {
    return this.#value;
  }

  set value(value: string) {
    this.#value = this.#options.some((option) => option.id === value) ? value : '';
  }

  options(): readonly SimulationNetworkOption[] {
    return this.#options;
  }

  replace(options: readonly SimulationNetworkOption[]): void {
    this.#options = [...options];
    if (!this.#options.some((option) => option.id === this.#value)) this.#value = '';
  }
}

function page(start: number, count: number): SimulationNetworkOption[] {
  return Array.from({ length: count }, (_, offset) => {
    const index = start + offset;
    return { id: `network:${index}`, label: `Network ${index}` };
  });
}

describe('paged simulation Network selects', () => {
  test('keeps an off-page editor target pinned through forward and backward paging', () => {
    const select = new SelectDouble();
    const controller = new SimulationNetworkSelectController(select, { defaultToFirst: true });
    controller.updatePage(page(0, 50));

    controller.selectTarget({ id: 'network:151', label: 'RAM output' });
    expect(select.value).toBe('network:151');
    expect(select.options()).toContainEqual({ id: 'network:151', label: 'RAM output' });

    controller.updatePage(page(50, 50));
    expect(select.value).toBe('network:151');
    expect(select.options()).toHaveLength(51);
    expect(select.options().filter(({ id }) => id === 'network:151')).toHaveLength(1);

    controller.updatePage(page(100, 50));
    expect(select.value).toBe('network:151');
    expect(select.options()).toHaveLength(51);
    controller.updatePage(page(150, 50));
    expect(select.value).toBe('network:151');
    expect(select.options()).toHaveLength(50);
    controller.updatePage(page(0, 50));
    expect(select.value).toBe('network:151');
    expect(select.options()).toHaveLength(51);
    expect(new Set(select.options().map(({ id }) => id)).size).toBe(select.options().length);
  });

  test('preserves the detail Network across options pages and replaces stale pins', () => {
    const select = new SelectDouble();
    const controller = new SimulationNetworkSelectController(select, {
      emptyOption: { id: '', label: 'All Networks' },
    });
    controller.updatePage(page(0, 50));
    expect(select.value).toBe('');

    controller.selectTarget({ id: 'network:81', label: 'Detail target' });
    controller.updatePage(page(50, 50));
    expect(select.value).toBe('network:81');
    expect(select.options()).toHaveLength(51);

    controller.selectTarget({ id: 'network:181', label: 'New detail target' });
    controller.updatePage(page(100, 50));
    expect(select.value).toBe('network:181');
    expect(select.options()).toHaveLength(52);
    expect(select.options().some(({ id }) => id === 'network:81')).toBe(false);
    expect(select.options().filter(({ id }) => id === 'network:181')).toHaveLength(1);

    select.value = '';
    controller.updatePage(page(0, 50));
    expect(select.value).toBe('');
    expect(select.options()).toHaveLength(51);
  });

  test('clears selections and pinned options when the simulation is invalidated', () => {
    const select = new SelectDouble();
    const controller = new SimulationNetworkSelectController(select, { defaultToFirst: true });
    controller.updatePage(page(0, 50));
    controller.selectTarget({ id: 'network:99', label: 'Old circuit' });

    controller.clear();

    expect(select.value).toBe('');
    expect(select.options()).toEqual([]);
    controller.updatePage(page(100, 2));
    expect(select.value).toBe('network:100');
    expect(select.options()).toHaveLength(2);
  });

  test('submits the off-page editor target after paging changes', () => {
    const select = new SelectDouble();
    const targets = new SimulationNetworkSelectController(select, { defaultToFirst: true });
    const networks = page(0, 160);
    targets.updatePage(networks.slice(0, 50));
    targets.selectTarget(networks[151]!);
    targets.updatePage(networks.slice(50, 100));
    expect(select.value).toBe('network:151');

    let afterPause: (() => void) | undefined;
    let submittedNetworkId: NetworkId | undefined;
    const edits = new SimulationStateEditController({
      pause(callback) {
        afterPause = callback;
      },
      setSignal(_tick, networkId, _signal: SignalId) {
        submittedNetworkId = networkId;
        return 160;
      },
      clearNetwork: () => 161,
      onRequest() {},
      onError(error) {
        throw error;
      },
    });
    edits.setSignal(
      {
        tick: 12,
        networkId: select.value,
        signalType: 'virtual',
        signalName: 'signal-A',
        signalQuality: '',
      },
      5,
    );

    targets.updatePage(networks.slice(100, 150));
    expect(select.value).toBe('network:151');
    expect(select.options()).toHaveLength(51);
    afterPause?.();

    expect(submittedNetworkId).toBe('network:151');
  });
});
