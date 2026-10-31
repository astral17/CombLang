/** Concrete Factorio circuit wire connector IDs, not API enum order values. */
export type NativeCircuitWireConnectorId = 1 | 2 | 3 | 4;
/** Concrete Factorio copper wire connector IDs, not API enum order values. */
export type NativeCopperWireConnectorId = 5 | 6;
/** Concrete wire endpoint IDs accepted by the source selector table. */
export type NativeWireConnectorId = NativeCircuitWireConnectorId | NativeCopperWireConnectorId;

/** Native wire endpoint names supported by Entity source selectors. */
export const nativeWireConnectorIdsByName = Object.freeze({
  circuit_red: 1,
  circuit_green: 2,
  combinator_input_red: 1,
  combinator_input_green: 2,
  combinator_output_red: 3,
  combinator_output_green: 4,
  pole_copper: 5,
  power_switch_left_copper: 5,
  power_switch_right_copper: 6,
} as const);

export type NativeWireConnectorName = keyof typeof nativeWireConnectorIdsByName;

/** Frozen source global containing the supported concrete circuit and copper selectors. */
export const nativeWireConnectorSourceDefines = Object.freeze({
  wire_connector_id: nativeWireConnectorIdsByName,
});

export type CircuitWireColor = 'red' | 'green';

/** The circuit connector IDs representable by this signal-circuit transport. */
export function isNativeCircuitWireConnectorId(
  value: unknown,
): value is NativeCircuitWireConnectorId {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

/** Checks a concrete copper connector ID without widening circuit helpers. */
export function isNativeCopperWireConnectorId(
  value: unknown,
): value is NativeCopperWireConnectorId {
  return value === 5 || value === 6;
}

/** Checks every concrete connector ID supported by the shared selector table. */
export function isNativeWireConnectorId(value: unknown): value is NativeWireConnectorId {
  return isNativeCircuitWireConnectorId(value) || isNativeCopperWireConnectorId(value);
}

/** Normalizes an exact native name or supported numeric ID without coercion. */
export function nativeWireConnectorIdFromSelector(
  value: unknown,
): NativeWireConnectorId | undefined {
  if (isNativeWireConnectorId(value)) return value;
  if (typeof value !== 'string' || !Object.hasOwn(nativeWireConnectorIdsByName, value)) {
    return undefined;
  }
  return nativeWireConnectorIdsByName[value as NativeWireConnectorName];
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
