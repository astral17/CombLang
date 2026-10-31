import { describe, expect, test } from 'vitest';

import {
  isNativeCircuitWireConnectorId,
  nativeCircuitWireConnectorIdFromSelector,
  nativeCircuitWireConnectorIdsByName,
  nativeCircuitWireConnectorSourceDefines,
} from './native-circuit-connector.js';

describe('native circuit wire connector selectors', () => {
  test('uses fixed native IDs for every supported alias', () => {
    expect(nativeCircuitWireConnectorIdsByName).toEqual({
      circuit_red: 1,
      circuit_green: 2,
      combinator_input_red: 1,
      combinator_input_green: 2,
      combinator_output_red: 3,
      combinator_output_green: 4,
    });
    expect(isNativeCircuitWireConnectorId(1)).toBe(true);
    expect(isNativeCircuitWireConnectorId(4)).toBe(true);
    expect(isNativeCircuitWireConnectorId(0)).toBe(false);
    expect(isNativeCircuitWireConnectorId(5)).toBe(false);
  });

  test.each([
    ['circuit_red', 1],
    ['circuit_green', 2],
    ['combinator_input_red', 1],
    ['combinator_input_green', 2],
    ['combinator_output_red', 3],
    ['combinator_output_green', 4],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
  ] as const)('normalizes %s to native endpoint ID %i', (selector, expected) => {
    expect(nativeCircuitWireConnectorIdFromSelector(selector)).toBe(expected);
  });

  test.each([undefined, null, true, {}, new Number(1), 0, 5, 1.5, 'Circuit_red', 'pole_copper'])(
    'rejects unsupported selector %s without coercion',
    (selector) => {
      expect(nativeCircuitWireConnectorIdFromSelector(selector)).toBeUndefined();
    },
  );

  test('exposes the exact source defines namespace as a deeply frozen value', () => {
    expect(nativeCircuitWireConnectorSourceDefines).toEqual({
      wire_connector_id: nativeCircuitWireConnectorIdsByName,
    });
    expect(Object.isFrozen(nativeCircuitWireConnectorSourceDefines)).toBe(true);
    expect(Object.isFrozen(nativeCircuitWireConnectorSourceDefines.wire_connector_id)).toBe(true);
  });
});
