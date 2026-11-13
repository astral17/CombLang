export interface CircuitSchematicIdentity {
  readonly sourceRevision: number;
  readonly sourceText: string;
  readonly profileSelectionRevision: number;
  readonly buildIdentity: number;
}

/** Schematic navigation is valid only for the exact workspace artifact that produced it. */
export function isCircuitSchematicCurrent(
  captured: CircuitSchematicIdentity,
  current: CircuitSchematicIdentity,
): boolean {
  return (
    captured.sourceRevision === current.sourceRevision &&
    captured.sourceText === current.sourceText &&
    captured.profileSelectionRevision === current.profileSelectionRevision &&
    captured.buildIdentity === current.buildIdentity
  );
}
