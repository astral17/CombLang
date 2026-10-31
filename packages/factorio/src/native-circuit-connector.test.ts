import { describe, expect, test } from 'vitest';

import {
  isNativeCircuitWireConnectorId,
  isNativeCopperWireConnectorId,
  isNativeWireConnectorId,
  nativeWireConnectorIdFromSelector,
  nativeWireConnectorIdsByName,
  nativeWireConnectorSourceDefines,
} from './native-circuit-connector.js';

describe('native wire connector selectors', () => {
  test('uses fixed native IDs for circuit and copper aliases', () => {
    expect(nativeWireConnectorIdsByName).toEqual({
      circuit_red: 1,
      circuit_green: 2,
      combinator_input_red: 1,
      combinator_input_green: 2,
      combinator_output_red: 3,
      combinator_output_green: 4,
      pole_copper: 5,
      power_switch_left_copper: 5,
      power_switch_right_copper: 6,
    });
    expect(isNativeWireConnectorId(1)).toBe(true);
    expect(isNativeWireConnectorId(6)).toBe(true);
    expect(isNativeWireConnectorId(7)).toBe(false);
    expect(isNativeCircuitWireConnectorId(1)).toBe(true);
    expect(isNativeCircuitWireConnectorId(4)).toBe(true);
    expect(isNativeCircuitWireConnectorId(0)).toBe(false);
    expect(isNativeCircuitWireConnectorId(5)).toBe(false);
    expect(isNativeCopperWireConnectorId(5)).toBe(true);
    expect(isNativeCopperWireConnectorId(6)).toBe(true);
    expect(isNativeCopperWireConnectorId(4)).toBe(false);
  });

  test.each([
    ['circuit_red', 1],
    ['circuit_green', 2],
    ['combinator_input_red', 1],
    ['combinator_input_green', 2],
    ['combinator_output_red', 3],
    ['combinator_output_green', 4],
    ['pole_copper', 5],
    ['power_switch_left_copper', 5],
    ['power_switch_right_copper', 6],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 5],
    [6, 6],
  ] as const)('normalizes %s to native endpoint ID %i', (selector, expected) => {
    expect(nativeWireConnectorIdFromSelector(selector)).toBe(expected);
  });

  test.each([undefined, null, true, {}, new Number(1), 0, 7, 1.5, 'Circuit_red', 'Pole_copper'])(
    'rejects unsupported selector %s without coercion',
    (selector) => {
      expect(nativeWireConnectorIdFromSelector(selector)).toBeUndefined();
    },
  );

  test('exposes the exact source defines namespace as a deeply frozen value', () => {
    expect(nativeWireConnectorSourceDefines).toEqual({
      wire_connector_id: nativeWireConnectorIdsByName,
    });
    expect(Object.isFrozen(nativeWireConnectorSourceDefines)).toBe(true);
    expect(Object.isFrozen(nativeWireConnectorSourceDefines.wire_connector_id)).toBe(true);
  });
});
