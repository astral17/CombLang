import type { SourceFileId } from '@comblang/shared';
import type { SourceEditorSelection } from './code-editor.js';
import type { CircuitSchematicPage, SchematicNode } from './circuit-schematic-data.js';
import type { CircuitCatalogParticipantPage } from './circuit-schematic-catalog.js';
import type { CircuitSchematicIdentity } from './circuit-schematic-freshness.js';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import type { SourceSchematicOriginLookup } from './source-schematic-navigation.js';

export interface CircuitSchematicView {
  setArtifact(artifact: SourceCircuitArtifact, identity: CircuitSchematicIdentity): void;
  clear(message: string): void;
  revealNode(nodeId: string): boolean;
  networkParticipants(networkNodeId: string, page: number): CircuitCatalogParticipantPage;
  sourceOrigins(
    text: string,
    fileId: SourceFileId,
    selection: SourceEditorSelection,
  ): SourceSchematicOriginLookup;
  currentIdentity(): CircuitSchematicIdentity | undefined;
  currentPage(): CircuitSchematicPage;
  selectedNode(): SchematicNode | undefined;
}

export type CircuitSchematicSelectionReason = 'explicit' | 'refresh' | 'clear';
