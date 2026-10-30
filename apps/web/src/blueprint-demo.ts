import type { SourceCircuitArtifact } from './source-circuit-artifact.js';

export function blueprintJsonForArtifact(artifact: SourceCircuitArtifact) {
  return artifact.blueprint;
}
