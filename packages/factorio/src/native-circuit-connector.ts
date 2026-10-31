/** Concrete Factorio circuit wire connector IDs, not API enum order values. */
export type NativeCircuitWireConnectorId = 1 | 2 | 3 | 4;

export type CircuitWireColor = 'red' | 'green';

/** The circuit connector IDs representable by this signal-circuit transport. */
export function isNativeCircuitWireConnectorId(
  value: unknown,
): value is NativeCircuitWireConnectorId {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

/** Returns the signal color encoded by a concrete circuit wire connector ID. */
export function nativeCircuitWireConnectorColor(
  id: NativeCircuitWireConnectorId,
): CircuitWireColor {
  return id === 1 || id === 3 ? 'red' : 'green';
}

/** Checks an untrusted ID against the signal color of its declared endpoint. */
export function nativeCircuitWireConnectorIdMatchesColor(
  value: unknown,
  color: CircuitWireColor,
): value is NativeCircuitWireConnectorId {
  return isNativeCircuitWireConnectorId(value) && nativeCircuitWireConnectorColor(value) === color;
}
