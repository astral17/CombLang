/** Concrete Factorio circuit wire connector IDs, not API enum order values. */
export type NativeCircuitWireConnectorId = 1 | 2 | 3 | 4;

/** Native circuit endpoint names supported by Entity source selectors. */
export const nativeCircuitWireConnectorIdsByName = Object.freeze({
  circuit_red: 1,
  circuit_green: 2,
  combinator_input_red: 1,
  combinator_input_green: 2,
  combinator_output_red: 3,
  combinator_output_green: 4,
} as const);

export type NativeCircuitWireConnectorName = keyof typeof nativeCircuitWireConnectorIdsByName;

/** Frozen source global; this deliberately exposes only circuit wire selectors. */
export const nativeCircuitWireConnectorSourceDefines = Object.freeze({
  wire_connector_id: nativeCircuitWireConnectorIdsByName,
});

export type CircuitWireColor = 'red' | 'green';

/** The circuit connector IDs representable by this signal-circuit transport. */
export function isNativeCircuitWireConnectorId(
  value: unknown,
): value is NativeCircuitWireConnectorId {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

/** Normalizes an exact native name or supported numeric ID without coercion. */
export function nativeCircuitWireConnectorIdFromSelector(
  value: unknown,
): NativeCircuitWireConnectorId | undefined {
  if (isNativeCircuitWireConnectorId(value)) return value;
  if (typeof value !== 'string' || !Object.hasOwn(nativeCircuitWireConnectorIdsByName, value)) {
    return undefined;
  }
  return nativeCircuitWireConnectorIdsByName[value as NativeCircuitWireConnectorName];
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
