import type { LosslessJsonValue } from '@comblang/blueprint/document';
import type { NetworkId } from '@comblang/shared';

import {
  decodeBlueprintDeciderOrderedControlBehavior,
  materializeBlueprintDeciderOrderedImport,
  type BlueprintDeciderOrderedBudgets,
} from '../../compiler/src/blueprint-import-decider.js';
import type { DeciderProducerConfig } from '../../compiler/src/ir.js';

const orderedBudgets: BlueprintDeciderOrderedBudgets = Object.freeze({
  maxConditionRows: 200_000,
  maxOutputRows: 2_000,
  maxWorkUnits: 100_000_000,
  maxRetainedBytes: 256 * 1024 * 1024,
});

export interface NativeDeciderAssetReference {
  readonly id: string;
  readonly document: LosslessJsonValue;
}

export interface NativeDeciderAssetInputNetworks {
  readonly red: NetworkId;
  readonly green: NetworkId;
}

/** Decode an already host-verified asset through the canonical ordered import path. */
export function decodeNativeDeciderAssetConfiguration(
  asset: NativeDeciderAssetReference,
  networks: NativeDeciderAssetInputNetworks,
): DeciderProducerConfig {
  if (
    typeof asset.id !== 'string' ||
    asset.id.length === 0 ||
    networks.red.length === 0 ||
    networks.green.length === 0 ||
    networks.red === networks.green
  ) {
    throw new TypeError('A Decider asset and distinct host red/green Network IDs are required.');
  }

  const decoded = decodeBlueprintDeciderOrderedControlBehavior(
    asset.document,
    { red: networks.red, green: networks.green },
    {
      path: `project.dataAssets[${JSON.stringify(asset.id)}]`,
      budgets: orderedBudgets,
    },
  );
  if (decoded.state !== 'complete') {
    const diagnostic = decoded.diagnostics[0];
    throw new TypeError(
      `${diagnostic?.path ?? 'project Decider asset'}: ${diagnostic?.message ?? 'invalid native Decider configuration.'}`,
    );
  }

  const materialized = materializeBlueprintDeciderOrderedImport(decoded);
  if (materialized.state !== 'complete') {
    const diagnostic = materialized.diagnostics[0];
    throw new TypeError(
      `${diagnostic?.path ?? 'project Decider asset'}: ${diagnostic?.message ?? 'unable to materialize native Decider configuration.'}`,
    );
  }
  return materialized.configuration;
}
