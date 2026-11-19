import type { CircuitProducerNode } from '@comblang/compiler/ir';
import { sourceCommentDescriptions, type SourceCommentSite } from '@comblang/language';
import type { SourceFileId } from '@comblang/shared';

const SOURCE_PATH = 'main.factorio.ts';

export function sourceCommentOwnerId(producer: CircuitProducerNode): string {
  return producer.entityId === undefined
    ? `producer:${String(producer.id)}`
    : `entity:${String(producer.entityId)}`;
}

/** Prepares one immutable preview map from the current source artifact's producer provenance. */
export function sourceCommentPreviewByOwner(
  sourceText: string,
  fileId: SourceFileId,
  producers: readonly CircuitProducerNode[],
  path = SOURCE_PATH,
): ReadonlyMap<string, string> {
  const sites: SourceCommentSite[] = [];
  for (const producer of producers) {
    const source = producer.provenance.source;
    if (source === undefined) continue;
    sites.push({
      ownerId: sourceCommentOwnerId(producer),
      source,
      allowDeciderThenChain: producer.kind === 'decider',
    });
  }
  return sourceCommentDescriptions({ path, text: sourceText }, fileId, sites);
}

export function sourceCommentPreviewForSelection(
  previews: ReadonlyMap<string, string>,
  nodeId: string,
  current: boolean,
): string | undefined {
  return current ? previews.get(nodeId) : undefined;
}
