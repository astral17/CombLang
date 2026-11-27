import type { NativeCircuitIr } from './ir.js';
import type {
  NativeBlueprintHeader,
  NativeBlueprintHeaderProjectionOptions,
  NativeBlueprintParameter,
} from './native-blueprint-ir.js';
import { emitNativeBlueprintJson } from './native-blueprint-emitter.js';
import {
  buildNativeBlueprintProjection,
  type BlueprintPlacementAdvisory,
  type CircuitWireReachAdvisory,
  type CircuitWireReachProfileFact,
  type BlueprintPresentationSidecar,
} from './native-blueprint-projector.js';
import type { NativeBlueprintEntityFootprintFact } from './native-blueprint-geometry.js';

export type {
  BlueprintExportAdvisory,
  BlueprintPlacementAdvisory,
  CircuitWireReachAdvisory,
  CircuitWireReachProfileFact,
  BlueprintPresentationContact,
  BlueprintPresentationEntity,
  BlueprintPresentationOwner,
  BlueprintPresentationSidecar,
  BlueprintPresentationWire,
  NativeBlueprintProjection,
} from './native-blueprint-projector.js';
export type { NativeBlueprintEntityFootprintFact } from './native-blueprint-geometry.js';

export { BlueprintJsonError } from './blueprint-native-config.js';
export { validateNativeBlueprintHeaderMetadata } from './native-blueprint-ir.js';
export type {
  NativeBlueprintHeaderMetadata,
  NativeBlueprintHeaderProjectionOptions,
} from './native-blueprint-ir.js';

export interface FactorioBlueprintJson {
  readonly blueprint: NativeBlueprintHeader & {
    readonly entities: readonly Record<string, unknown>[];
    readonly wires: readonly (readonly [number, number, number, number])[];
    readonly parameters?: readonly NativeBlueprintParameter[];
  };
}

export interface BlueprintJsonOptions {
  readonly label?: string;
  /** Imported native version and ordered icon slots; label uses the separate override below. */
  readonly nativeHeader?: NativeBlueprintHeaderProjectionOptions;
  /** @internal Authenticated project-owned native metadata for exact source Decider instances. */
  readonly playerDescriptionsBySourceIdentity?: ReadonlyMap<string, string>;
  /** Export-time expansion guard, not a language/DSL operation limit. Default: 1024. */
  readonly maxDeciderConditionRows?: number;
  /** Trusted, detached reach facts from the provider that owns this compilation. */
  readonly circuitWireReachProfiles?: readonly CircuitWireReachProfileFact[];
  /** Trusted, detached tile reservation dimensions from the provider that owns this compilation. */
  readonly placementFootprints?: readonly NativeBlueprintEntityFootprintFact[];
  /** Emits one Network-level unverified note when the selected profiles lack reach facts. */
  readonly reportUnknownReachStatus?: boolean;
  /** Uses the selected modeled-reach tree for automatic wires only when fully reachable. */
  readonly modeledWireReach?: boolean;
}

export interface BlueprintJsonProjection {
  readonly blueprint: FactorioBlueprintJson;
  readonly presentation: BlueprintPresentationSidecar;
  readonly circuitWireReachAdvisories?: readonly CircuitWireReachAdvisory[];
  readonly placementAdvisories?: readonly BlueprintPlacementAdvisory[];
}

/** Generates readable, uncompressed Factorio 2.x blueprint JSON from resolved circuit IR. */
export function generateBlueprintJson(
  ir: NativeCircuitIr,
  options: BlueprintJsonOptions = {},
): FactorioBlueprintJson {
  return generateBlueprintJsonProjection(ir, options).blueprint;
}

/** Generates the native document and its detached display identity in one projection. */
export function generateBlueprintJsonProjection(
  ir: NativeCircuitIr,
  options: BlueprintJsonOptions = {},
): BlueprintJsonProjection {
  const projection = buildNativeBlueprintProjection(ir, {
    label: options.label ?? 'CombLang generated circuit',
    maxDeciderConditionRows: options.maxDeciderConditionRows ?? 1024,
    ...(options.nativeHeader === undefined ? {} : { nativeHeader: options.nativeHeader }),
    ...(options.playerDescriptionsBySourceIdentity === undefined
      ? {}
      : { playerDescriptionsBySourceIdentity: options.playerDescriptionsBySourceIdentity }),
    ...(options.circuitWireReachProfiles === undefined
      ? {}
      : { circuitWireReachProfiles: options.circuitWireReachProfiles }),
    ...(options.placementFootprints === undefined
      ? {}
      : { placementFootprints: options.placementFootprints }),
    ...(options.reportUnknownReachStatus === undefined
      ? {}
      : { reportUnknownReachStatus: options.reportUnknownReachStatus }),
    ...(options.modeledWireReach === undefined
      ? {}
      : { modeledWireReach: options.modeledWireReach }),
  });
  return Object.freeze({
    blueprint: emitNativeBlueprintJson(projection.fcir),
    presentation: projection.presentation,
    ...(projection.placementAdvisories === undefined
      ? {}
      : { placementAdvisories: projection.placementAdvisories }),
    ...(projection.circuitWireReachAdvisories === undefined
      ? {}
      : { circuitWireReachAdvisories: projection.circuitWireReachAdvisories }),
  });
}
