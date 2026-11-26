import type { LosslessJsonValue } from '@comblang/blueprint/document';
import type { NetworkId, ProducerId } from '@comblang/shared';

import {
  decodeBlueprintDeciderOrderedControlBehavior,
  materializeBlueprintDeciderOrderedImport,
  type BlueprintDeciderOrderedBudgets,
} from '../../compiler/src/blueprint-import-decider.js';
import {
  buildNativeBlueprintProjection,
  type NativeBlueprintProjectionOptions,
  type NativeBlueprintProjection,
} from '../../compiler/src/native-blueprint-projector.js';
import type { NativeCircuitIr } from '../../compiler/src/ir.js';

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

export interface NativeDeciderAssetNetworks {
  readonly red: NetworkId;
  readonly green: NetworkId;
  readonly output: NetworkId;
}

export type NativeDeciderAssetProjectionOptions = Omit<
  NativeBlueprintProjectionOptions,
  'label' | 'maxDeciderConditionRows' | 'internalJsonValidationLimits'
>;

export interface NativeDeciderAssetHostContext {
  readonly circuit: NativeCircuitIr;
  readonly networks: NativeDeciderAssetNetworks;
  /** Reuses the selected host profile and topology facts for the normal projection checks. */
  readonly projectionOptions: NativeDeciderAssetProjectionOptions;
}

export interface NativeDeciderAssetCircuit {
  readonly ir: NativeCircuitIr;
  readonly projection: NativeBlueprintProjection;
}

/** Bridges a host-owned, ID-selected native asset through the canonical validator and projection. */
export function createNativeDeciderAssetCircuit(
  asset: NativeDeciderAssetReference,
  host: NativeDeciderAssetHostContext,
): NativeDeciderAssetCircuit {
  const { circuit, networks } = host;
  if (
    typeof asset.id !== 'string' ||
    asset.id.length === 0 ||
    networks.red.length === 0 ||
    networks.green.length === 0 ||
    networks.output.length === 0 ||
    networks.red === networks.green
  ) {
    throw new TypeError('A Decider asset and distinct host red/green Network IDs are required.');
  }
  const hostNetworks = new Map(circuit.networks.map((network) => [network.id, network]));
  const redNetwork = hostNetworks.get(networks.red);
  const greenNetwork = hostNetworks.get(networks.green);
  if (redNetwork?.color !== 'red' || greenNetwork?.color !== 'green') {
    throw new TypeError('Host red/green Network IDs must resolve to matching colored Networks.');
  }
  if (!hostNetworks.has(networks.output)) {
    throw new TypeError('Host output Network ID does not resolve in the circuit.');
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

  const producerId = `producer:project-decider-asset:${asset.id}` as ProducerId;
  if (circuit.producers.some(({ id }) => id === producerId)) {
    throw new TypeError(`Host circuit already contains producer ${producerId}.`);
  }
  const provenance = Object.freeze({
    instancePath: Object.freeze([]),
    expansionStack: Object.freeze([]),
  });
  const ir: NativeCircuitIr = Object.freeze({
    ...circuit,
    producers: Object.freeze([
      ...circuit.producers,
      Object.freeze({
        id: producerId,
        kind: 'decider' as const,
        config: materialized.configuration,
        destinations: Object.freeze([networks.output]),
        provenance,
      }),
    ]),
  });
  const projection = buildNativeBlueprintProjection(ir, {
    ...host.projectionOptions,
    label: `project Decider asset ${asset.id}`,
    maxDeciderConditionRows: orderedBudgets.maxConditionRows,
    internalJsonValidationLimits: {
      maxJsonDepth: 128,
      maxJsonNodes: 5_000_000,
      maxAggregateStringBytes: 64 * 1024 * 1024,
    },
  });
  return Object.freeze({ ir, projection });
}
