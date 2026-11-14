import type { PlacementOrigin } from '@comblang/compiler/ir';
import type { SourceFileId } from '@comblang/shared';

import { sourceNavigationRange, type SourceRange } from './source-navigation.js';

export interface PlacementOriginInspection {
  readonly sourceRange?: SourceRange;
  readonly reason: string;
}

const numericLiteral =
  /^[+-]?(?:(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?|0[xX][\da-fA-F](?:_?[\da-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*)$/;

/** Read-only source facts for placement navigation and future edit eligibility. */
export function inspectPlacementOrigin(
  origin: PlacementOrigin,
  instanceCount: number | undefined,
  text: string,
  fileId: SourceFileId,
  current: boolean,
): PlacementOriginInspection {
  const sourceRange =
    current && origin.kind !== 'inherited' && origin.source !== undefined
      ? sourceNavigationRange(text, fileId, origin.source)
      : undefined;
  if (sourceRange === undefined) {
    return {
      reason: !current
        ? 'This schematic is stale; placement navigation is disabled until the current workspace finishes compiling.'
        : origin.kind === 'inherited'
          ? 'Placement is inherited; this object has no unique direct .at call to navigate.'
          : origin.kind === 'unavailable'
            ? `Placement was executed through a call whose receiver or arguments are unavailable (${origin.reason ?? 'unknown reason'}).`
            : 'The recorded placement span is foreign or stale for the current source snapshot.',
    };
  }

  if (instanceCount !== undefined && instanceCount > 1) {
    return {
      sourceRange,
      reason: `This source site affects ${instanceCount} physical instances; a future source edit would be shared and ambiguous.`,
    };
  }
  if (origin.kind === 'unavailable') {
    return {
      sourceRange,
      reason: `The executed call is at the recorded source span, but its .at receiver or arguments are unavailable (${origin.reason ?? 'unknown reason'}).`,
    };
  }
  if (origin.arguments === undefined || origin.arguments.length < 2) {
    return {
      sourceRange,
      reason:
        'Argument spans were not retained; future source editing is not eligible from numeric runtime values alone.',
    };
  }

  const argumentRanges = origin.arguments.map((argument) =>
    sourceNavigationRange(text, fileId, argument),
  );
  if (argumentRanges.some((range) => range === undefined)) {
    return {
      sourceRange,
      reason:
        'One or more argument spans are foreign or stale; source edit eligibility cannot be assessed.',
    };
  }

  const coordinateText = origin.arguments
    .slice(0, 2)
    .map(({ start, end }) => text.slice(start, end).trim());
  const coordinatesAreLiteral = coordinateText.every((value) => numericLiteral.test(value));
  if (instanceCount === undefined) {
    return {
      sourceRange,
      reason:
        'The number of physical instances for this source site is unavailable; uniqueness is not established.',
    };
  }
  return {
    sourceRange,
    reason: coordinatesAreLiteral
      ? 'One direct site has readable literal x/y arguments. Any direction expression remains unchanged; this is advisory only.'
      : 'Coordinates are variables or expressions; numeric runtime values do not prove editable source literals.',
  };
}
