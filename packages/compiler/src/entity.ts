import type {
  ConstantConfiguration,
  NativeCopperWireConnectorId,
  NativeCircuitWireConnectorId,
  SignalId,
} from '@comblang/factorio';
import type { Brand, NetworkId, ProducerId, SourceSpan } from '@comblang/shared';

import type { EntityPlacement, PlacementOrigin } from './ir.js';
import type {
  DirectPlanDecider,
  DirectPlanSelector,
  PlanArithmeticOperand,
  PlanDeciderCondition,
} from './direct-plan-schema.js';
import type {
  ArithmeticOperation,
  LogicalArithmeticOperand,
  LogicalArithmeticOutput,
  LogicalDeciderCondition,
  LogicalOrderedDeciderCondition,
  LogicalDeciderOutput,
  LogicalNetworkRef,
} from './ir.js';

/** Semantic Entity transport has its own replay protocol and never enters circuit-only data. */
export const entitySemanticVersion = 3 as const;

export type EntityId = Brand<string, 'EntityId'>;
export type EntityProfileId = Brand<string, 'EntityProfileId'>;
export type EntityProfileSetId = Brand<string, 'EntityProfileSetId'>;
export type EntityConnectorKey = Brand<string, 'EntityConnectorKey'>;
export type EntityLaneKey = Brand<string, 'EntityLaneKey'>;
export type EntityFeatureKey = Brand<string, 'EntityFeatureKey'>;
export type EntityBehaviorKey = Brand<string, 'EntityBehaviorKey'>;

export type EntityEvidenceAuthority = 'synthetic' | 'unverified' | 'verified';
export type EntityReplayContextSource = 'synthetic' | 'provider';

export interface EntityDatabaseRef {
  readonly schemaVersion: number;
  readonly identity: string;
}

/** The profile identity is separate from the prototype/database identity. */
export interface EntityProfileRef {
  readonly prototypeKey: string;
  readonly database: EntityDatabaseRef;
  readonly profileId: EntityProfileId;
}

/** Identities required by host-side replay; a plan cannot use these as capabilities. */
export interface EntityReplayContextRef {
  readonly database: EntityDatabaseRef;
  readonly profileSetIdentity: EntityProfileSetId;
  readonly evidenceIdentity: string;
  readonly policyIdentity: string;
}

export type EntityConnectorDirection = 'input' | 'output' | 'bidirectional';

/** A schema connector is a physical object; it is not a feature or a Network. */
export interface EntityConnectorRef {
  readonly key: EntityConnectorKey;
}

/** A lane is one concrete color endpoint on a physical connector. */
export interface EntityLaneEndpoint {
  readonly connector: EntityConnectorKey;
  readonly lane: EntityLaneKey;
  readonly color: 'red' | 'green';
}

export interface EntityNativeEndpoint {
  readonly endpoint: EntityLaneEndpoint;
  readonly nativeWireConnectorId: NativeCircuitWireConnectorId;
}

export interface EntityLaneProfile {
  readonly key: EntityLaneKey;
  readonly color: 'red' | 'green';
  readonly nativeEndpoint?: EntityNativeEndpoint;
}

export interface EntityConnectorProfile {
  readonly key: EntityConnectorKey;
  readonly direction: EntityConnectorDirection;
  readonly lanes: readonly EntityLaneProfile[];
}

/** Whether the profile makes a complete claim about the Entity connector structure. */
export type EntityConnectorStructure = 'unknown' | 'complete';

/** Features refer to declared connector/lane views; they do not create ports. */
export interface EntityFeatureProfile {
  readonly key: EntityFeatureKey;
  readonly connector: EntityConnectorKey;
  readonly defaultLane?: EntityLaneKey;
  readonly allowedLanes: readonly EntityLaneKey[];
}

/** A profile-level default is explicit; null means that implicit projection is unavailable. */
export interface EntityDefaultReadProjection {
  readonly feature: EntityFeatureKey;
  readonly connector: EntityConnectorKey;
  readonly lane: EntityLaneKey;
}

/** Explicit callable wiring; omission means that the Entity is not callable. */
export interface EntityCallProjection {
  readonly input: EntityLaneEndpoint;
  readonly output: EntityLaneEndpoint;
}

export type EntityEvidenceState =
  | { readonly status: 'unknown' }
  | { readonly status: 'unverified'; readonly value: boolean }
  | {
      readonly status: 'verified';
      readonly value: boolean;
      readonly sourceIds: readonly string[];
    };

export type EntityConfigurationMode = 'raw' | 'typed';

export type EntityNativeField = 'control_behavior.circuit_condition';

/** Capability-specific configuration evidence; structure and evidence stay separate. */
export interface EntityConfigurationRule {
  readonly key: EntityBehaviorKey;
  readonly kind: 'native-single-condition';
  readonly feature: EntityFeatureKey;
  readonly nativeField: EntityNativeField;
  readonly modes: readonly EntityConfigurationMode[];
  readonly evidence: EntityEvidenceState;
}

export interface EntityProfile {
  readonly ref: EntityProfileRef;
  /** Provider-derived prototype family; omission is legacy and means unknown. */
  readonly prototypeType?: string;
  /** Provider-authorized copper endpoints, independent of circuit lanes. */
  readonly copperWireConnectorIds?: readonly NativeCopperWireConnectorId[];
  readonly connectors: readonly EntityConnectorProfile[];
  /** Omission keeps compatibility with older profiles and means complete. */
  readonly connectorStructure?: EntityConnectorStructure;
  readonly features: readonly EntityFeatureProfile[];
  readonly configurationRules: readonly EntityConfigurationRule[];
  readonly defaultReadProjection: EntityDefaultReadProjection | null;
  readonly callProjection?: EntityCallProjection;
  /** Authorizes automatic input/output attachments on one shared bidirectional connector. */
  readonly sharedCallConnector?: EntityConnectorKey;
  readonly synthetic: boolean;
}

/** Candidate raw input shape; canonicalization supplies bounds and validation. */
export type EntityRawJson =
  | null
  | boolean
  | number
  | string
  | readonly EntityRawJson[]
  | { readonly [key: string]: EntityRawJson };

export type EntityRawJsonObject = { readonly [key: string]: EntityRawJson };

export interface EntityRawJsonLimits {
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly maxBytes: number;
}

/** Conservative transport defaults for raw Entity data. */
export const entityRawJsonLimits: EntityRawJsonLimits = Object.freeze({
  maxDepth: 32,
  maxNodes: 4096,
  maxBytes: 262144,
});

/** Raw native data is separate from compiler-owned identity, topology, and placement. */
export interface EntityRawPayload {
  readonly prototype: string;
  readonly native: EntityRawJsonObject;
  readonly entityNumber?: number;
  readonly placement?: EntityPlacement;
}

export interface EntityRawConfiguration {
  readonly mode: 'raw';
  readonly payload: EntityRawJsonObject;
}

export interface EntityConnectorBindingProvenance {
  readonly source: SourceSpan;
  readonly instancePath: readonly string[];
  readonly operationOrdinal: number;
}

/** Physical copper endpoint identity carried independently of circuit Networks. */
export interface EntityCopperWireEndpoint {
  readonly entityId: EntityId;
  readonly nativeWireConnectorId: NativeCopperWireConnectorId;
}

/** Undirected physical copper edge with the source operation that declared it. */
export interface EntityCopperWire {
  readonly from: EntityCopperWireEndpoint;
  readonly to: EntityCopperWireEndpoint;
  readonly provenance: EntityConnectorBindingProvenance;
}

export type MandatoryCircuitWireTarget =
  | { readonly kind: 'entity'; readonly entityId: EntityId }
  | { readonly kind: 'producer'; readonly producerId: ProducerId };

export interface MandatoryCircuitWireEndpoint {
  readonly target: MandatoryCircuitWireTarget;
  readonly nativeWireConnectorId: NativeCircuitWireConnectorId;
}

/** A fixed circuit edge that must remain in the native export. */
export interface MandatoryCircuitWire {
  readonly from: MandatoryCircuitWireEndpoint;
  readonly to: MandatoryCircuitWireEndpoint;
  readonly provenance: EntityConnectorBindingProvenance;
}

/** A Direct Plan Network reference is its declaration name, not a physical ID. */
export type EntityPlanNetworkName = string;

export interface EntityConnectorBindingBase {
  readonly endpoint: EntityLaneEndpoint;
  /** Ownership generation captured by this endpoint facet. */
  readonly generation: number;
  readonly direction: 'input' | 'output';
  readonly provenance: EntityConnectorBindingProvenance;
}

/** Transport binding whose optional Network reference names a Direct Plan declaration. */
export interface EntityPlanConnectorBinding extends EntityConnectorBindingBase {
  readonly network?: EntityPlanNetworkName;
}

/** Logical attachment that is assigned a lane only after Network colors are solved. */
export interface EntityPlanSharedConnectorAttachment {
  readonly connector: EntityConnectorKey;
  readonly network: EntityPlanNetworkName;
  readonly generation: number;
  readonly direction: 'input' | 'output';
  readonly provenance: EntityConnectorBindingProvenance;
}

/** Lowered graph binding whose optional Network reference is an allocated physical ID. */
export type EntityPhysicalConnectorBinding = EntityConnectorBindingBase &
  (
    | {
        readonly network: NetworkId;
        readonly nativeWireConnectorId: NativeCircuitWireConnectorId;
      }
    | { readonly network?: never; readonly nativeWireConnectorId?: never }
  );

export interface EntityProvenance {
  readonly source: SourceSpan;
  readonly instancePath: readonly string[];
  readonly expansionStack: readonly string[];
  readonly creationRevision: number;
}

interface EntityRecordBase {
  readonly id: EntityId;
  readonly profile: EntityProfileRef;
  readonly placement?: EntityPlacement;
  readonly placementOrigin?: PlacementOrigin;
  readonly provenance: EntityProvenance;
  readonly ordinal: number;
}

export interface EntityTypedConfiguration {
  readonly mode: 'typed';
  readonly rule: EntityBehaviorKey;
  readonly lanes: readonly EntityLaneKey[];
  readonly condition: EntityNativeSingleCondition;
}

export type EntityConfiguration = EntityRawConfiguration | EntityTypedConfiguration;

export interface EntityConstantConfiguration {
  readonly mode: 'constant';
  readonly value: ConstantConfiguration;
}

export interface EntityArithmeticConfiguration {
  readonly mode: 'arithmetic';
  readonly left: PlanArithmeticOperand;
  readonly operation: ArithmeticOperation;
  readonly right: PlanArithmeticOperand;
  readonly output: LogicalArithmeticOutput;
}

export interface EntityDeciderConfiguration {
  readonly mode: 'decider';
  readonly condition: PlanDeciderCondition;
  readonly outputs: readonly DirectPlanDecider['output'][];
  readonly elseOutputs?: readonly DirectPlanDecider['output'][];
}

export type EntitySelectorConfiguration =
  | {
      readonly mode: 'selector';
      readonly operation: 'select';
      readonly input: DirectPlanSelector['input'];
      readonly selectMax: boolean;
      readonly index: number | SignalId;
    }
  | {
      readonly mode: 'selector';
      readonly operation: 'count';
      readonly input: DirectPlanSelector['input'];
      readonly output: SignalId;
    };

export type EntityPlanConfiguration =
  | EntityConfiguration
  | EntityConstantConfiguration
  | EntityArithmeticConfiguration
  | EntityDeciderConfiguration
  | EntitySelectorConfiguration;

export interface EntityPlanRecord extends EntityRecordBase {
  readonly configuration?: EntityPlanConfiguration;
  readonly connectorBindings: readonly EntityPlanConnectorBinding[];
  readonly sharedConnectorAttachments?: readonly EntityPlanSharedConnectorAttachment[];
}

export interface EntityPhysicalTypedConfiguration {
  readonly mode: 'typed';
  readonly rule: EntityBehaviorKey;
  readonly feature: EntityFeatureKey;
  readonly nativeField: EntityNativeField;
  readonly connector: EntityConnectorKey;
  readonly lanes: readonly EntityLaneKey[];
  readonly laneMask: Readonly<{ readonly red: boolean; readonly green: boolean }>;
  readonly condition: EntityNativeSingleCondition;
}

export interface EntityArithmeticPhysicalConfiguration {
  readonly mode: 'arithmetic';
  readonly left: LogicalArithmeticOperand;
  readonly operation: ArithmeticOperation;
  readonly right: LogicalArithmeticOperand;
  readonly output: LogicalArithmeticOutput;
}

export interface EntityDeciderPhysicalConfiguration {
  readonly mode: 'decider';
  readonly condition: LogicalDeciderCondition;
  readonly orderedConditions?: LogicalOrderedDeciderCondition['rows'];
  readonly outputs: readonly LogicalDeciderOutput[];
  readonly elseOutputs?: readonly LogicalDeciderOutput[];
}

export type EntitySelectorPhysicalConfiguration =
  | {
      readonly mode: 'selector';
      readonly operation: 'select';
      readonly input: LogicalNetworkRef;
      readonly selectMax: boolean;
      readonly index: number | SignalId;
    }
  | {
      readonly mode: 'selector';
      readonly operation: 'count';
      readonly input: LogicalNetworkRef;
      readonly output: SignalId;
    };

export type EntityPhysicalConfiguration =
  | EntityRawConfiguration
  | EntityPhysicalTypedConfiguration
  | EntityConstantConfiguration
  | EntityArithmeticPhysicalConfiguration
  | EntityDeciderPhysicalConfiguration
  | EntitySelectorPhysicalConfiguration;

export interface EntityPhysicalRecord extends EntityRecordBase {
  readonly prototypeName: string;
  /** Detached provider availability retained for structural wire validation. */
  readonly copperWireConnectorIds?: readonly NativeCopperWireConnectorId[];
  readonly configuration?: EntityPhysicalConfiguration;
  readonly connectorBindings: readonly EntityPhysicalConnectorBinding[];
}

/** Cloneable Entity debug value; Entity references stay in the semantic plan layer. */
export type EntityPlanDebugValue =
  | { readonly kind: 'network'; readonly network: string }
  | { readonly kind: 'producer'; readonly captureId: string }
  | { readonly kind: 'literal'; readonly value: string | number | boolean | null }
  | { readonly kind: 'undefined' }
  | { readonly kind: 'entity'; readonly entityId: EntityId }
  | { readonly kind: 'array'; readonly values: readonly EntityPlanDebugValue[] }
  | {
      readonly kind: 'object';
      readonly entries: readonly {
        readonly key: string;
        readonly value: EntityPlanDebugValue;
      }[];
    };

export interface EntityPlanDebugInstance {
  readonly name: string;
  readonly path: readonly string[];
  readonly source: SourceSpan;
  readonly value: EntityPlanDebugValue;
}

export type EntityNativeComparator = '>' | '<' | '=' | '>=' | '<=' | '!=';

/** The initial native-enable vocabulary: one concrete Signal/int32 comparison. */
export interface EntityNativeSingleCondition {
  readonly kind: 'compare-signal-constant';
  readonly signal: SignalId;
  readonly comparator: EntityNativeComparator;
  readonly constant: number;
}
