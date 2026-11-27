import type {
  DirectElaborationPlan,
  DirectPlanCapabilityUse,
  DirectPlanMandatoryCircuitWire,
  DirectPlanCircuitWireEndpoint,
  DirectPlanDebugValue,
  DirectPlanDecider,
  DirectPlanProducer,
  PlanArithmeticOperand,
  PlanDeciderCondition,
  PlanNetworkRef,
} from '@comblang/compiler/direct-plan-schema';
import type { Diagnostic, NetworkId, ProducerId, SourceSpan } from '@comblang/shared';
import type { TestObjectHandle, TestSession } from '@comblang/simulator';
import type {
  EntityId,
  EntityPlanRecord,
  EntityPlanDebugInstance,
  EntityPlanDebugValue,
  EntityPhysicalConfiguration,
  EntityDeciderPhysicalConfiguration,
  EntitySelectorConfiguration,
  EntityPhysicalRecord,
  MandatoryCircuitWire,
  MandatoryCircuitWireEndpoint,
} from '@comblang/compiler/entity';
import type {
  ElaborationGraph,
  NativeCircuitIr,
  CircuitProducerNode,
  LogicalArithmeticOperand,
  LogicalDeciderCondition,
  LogicalDeciderOutput,
  LogicalDeciderOutputSignal,
  LogicalNetworkRef,
} from '@comblang/compiler/ir';
import type { TrustedEntityReplayContext } from '@comblang/compiler/entity-replay-context';
import type { ResolvedCircuit } from '@comblang/compiler/resolved-circuit';
import { resolvedCircuitPlanFingerprint } from '@comblang/compiler/resolved-circuit';
import { constantConfigurationFromOutputs } from '@comblang/factorio';
import {
  mandatoryCircuitWireEndpointKey,
  mandatoryCircuitWireEndpointNetworks,
} from '@comblang/compiler';
import { validateCanonicalEntityPlanData } from './entity-plan-validation.js';
import {
  lowerPreparedEntityRecords,
  prepareEntityRecords,
  resolvedSharedConnectorAttachmentGroups,
} from './entity-lowering.js';
import { entityObjectAdapter } from './entity-object-adapter.js';
import {
  canonicalCircuitGraph,
  canonicalNativeCircuitIr,
  canonicalResolvedCircuit,
} from './canonical-circuit.js';

import {
  DebugIndex,
  DebugQueryError,
  type DebugEntityEntry,
  type DebugNetworkEntry,
  type DebugScope,
} from './debug-index.js';
import { validateDirectPlanEnvelope } from './direct-plan-validation.js';
import { DebugStructureExpectation } from './debug-structure.js';
import { registerExecutedDirectPlanPairing } from './executed-direct-plan-pairing.js';
import {
  DslRuntime,
  RuntimeDiagnosticError,
  createTestSessionFromNativeCircuitIr,
  type ElaboratedCircuit,
  type NetworkHandle,
  type ProducerHandle,
  type RuntimeArithmeticOperand,
  type RuntimeConstantConfig,
  type RuntimeDeciderConfig,
  type RuntimeNetworkRef,
  type RuntimeSelectorConfig,
  type SimulationInitialValue,
} from './elaboration.js';
import { hydrateResolvedCircuit } from './resolved-circuit.js';
import {
  decodeNativeDeciderAssetOrderedConfiguration,
  nativeDeciderAssetOrderedBudgets,
  type NativeDeciderAssetReference,
} from './native-decider-asset-decoder.js';

export interface ExecutedDirectPlan {
  readonly circuit: ElaboratedCircuit;
  readonly capabilityUses: readonly DirectPlanCapabilityUse[];
  readonly debug: DebugIndex;
  readonly instances: readonly ExecutedDebugInstance[];
  createTestSession(): TestSession<DirectPlanTestTarget>;
  instance(name: string): ExecutedDebugInstance;
  instance(index: number): ExecutedDebugInstance;
  network(name: string): NetworkHandle;
  structure(scope?: DebugScope): DebugStructureExpectation;
}

interface NativeDeciderAssetReplayContext {
  readonly assets: ReadonlyMap<string, NativeDeciderAssetReference>;
  readonly decoded: Map<string, ReturnType<typeof decodeNativeDeciderAssetOrderedConfiguration>>;
  workUnits: number;
  retainedBytes: number;
}

function nativeDeciderAssetReplayContext(
  assets: ReadonlyMap<string, NativeDeciderAssetReference> | undefined,
): NativeDeciderAssetReplayContext | undefined {
  return assets === undefined
    ? undefined
    : { assets, decoded: new Map(), workUnits: 0, retainedBytes: 0 };
}

export type DirectPlanTestTarget = NetworkHandle | DebugNetworkEntry;
export type ExecutedDebugValue =
  | NetworkHandle
  | ProducerHandle
  | DebugEntityEntry
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly ExecutedDebugValue[]
  | { readonly [key: string]: ExecutedDebugValue };

export interface ExecutedDebugInstance {
  readonly name: string;
  readonly value: ExecutedDebugValue;
  readonly $: DebugScope;
  readonly source: SourceSpan;
}

export interface DirectPlanExecutionResult {
  readonly execution?: ExecutedDirectPlan;
  readonly diagnostics: readonly Diagnostic[];
}

function runtimeFailure(code: string, message: string, span?: SourceSpan): RuntimeDiagnosticError {
  return new RuntimeDiagnosticError({
    code,
    severity: 'error',
    message,
    ...(span === undefined ? {} : { span }),
  });
}

function executeDebugValue(
  value: DirectPlanDebugValue,
  networks: ReadonlyMap<string, NetworkHandle>,
  producers: ReadonlyMap<string, ProducerHandle>,
  source: SourceSpan,
): ExecutedDebugValue {
  if (value.kind === 'network') return requiredNetwork(value.network, networks, source);
  if (value.kind === 'producer') {
    const producer = producers.get(value.captureId);
    if (producer === undefined) {
      throw runtimeFailure('RT1001', 'Unknown captured Producer in direct plan.', source);
    }
    return producer;
  }
  if (value.kind === 'entity') {
    return undefined;
  }
  if (value.kind === 'literal') return value.value;
  if (value.kind === 'undefined') return undefined;
  if (value.kind === 'array') {
    return Object.freeze(
      value.values.map((item) => executeDebugValue(item, networks, producers, source)),
    );
  }
  return Object.freeze(
    Object.fromEntries(
      value.entries.map((entry) => [
        entry.key,
        executeDebugValue(entry.value, networks, producers, source),
      ]),
    ),
  );
}

function materializeEntityDebugValue(
  value: EntityPlanDebugValue,
  producerValue: ExecutedDebugValue,
  entities: ReadonlyMap<EntityId, DebugEntityEntry>,
): ExecutedDebugValue {
  if (value.kind === 'entity') {
    const entry = entities.get(value.entityId);
    if (entry === undefined) {
      throw runtimeFailure('RT3010', `Unknown physical Entity: ${value.entityId}.`);
    }
    return entry;
  }
  if (value.kind === 'array') {
    const fallback = Array.isArray(producerValue) ? producerValue : [];
    return Object.freeze(
      value.values.map((item, index) =>
        materializeEntityDebugValue(item, fallback[index] ?? undefined, entities),
      ),
    );
  }
  if (value.kind === 'object') {
    const fallback =
      producerValue !== null &&
      typeof producerValue === 'object' &&
      !Array.isArray(producerValue) &&
      !('kind' in producerValue)
        ? (producerValue as { readonly [key: string]: ExecutedDebugValue })
        : ({} as { readonly [key: string]: ExecutedDebugValue });
    return Object.freeze(
      Object.fromEntries(
        value.entries.map((entry) => [
          entry.key,
          materializeEntityDebugValue(entry.value, fallback[entry.key] ?? undefined, entities),
        ]),
      ),
    );
  }
  return producerValue;
}

export function materializeEntityDebugInstances(
  planned: readonly EntityPlanDebugInstance[] | undefined,
  producerInstances: readonly ExecutedDebugInstance[],
  entities: ReadonlyMap<EntityId, DebugEntityEntry>,
): readonly ExecutedDebugInstance[] {
  if (planned === undefined) return producerInstances;
  return Object.freeze(
    planned.map((instance, index) => {
      const producerInstance = producerInstances[index];
      if (producerInstance === undefined) {
        throw runtimeFailure('RT1099', 'Missing executed Entity debug instance mapping.');
      }
      return Object.freeze({
        ...producerInstance,
        value: materializeEntityDebugValue(instance.value, producerInstance.value, entities),
      });
    }),
  );
}

function lowerOperand(
  operand: PlanArithmeticOperand,
  networks: ReadonlyMap<string, NetworkHandle>,
  source: SourceSpan,
): RuntimeArithmeticOperand {
  if (operand.kind === 'constant') return operand;
  const reference = lowerNetworkRef(operand, networks, source);
  return operand.kind === 'each'
    ? { kind: 'each', ...reference }
    : { kind: 'signal', signal: operand.signal, ...reference };
}

function requiredNetwork(
  name: string,
  networks: ReadonlyMap<string, NetworkHandle>,
  source: SourceSpan,
  code: 'RT1003' | 'RT1004' = 'RT1003',
): NetworkHandle {
  const network = networks.get(name);
  if (network === undefined) {
    throw runtimeFailure(
      code,
      code === 'RT1004'
        ? `Unknown attachment Network: ${name}.`
        : `Direct plan references unknown Network: ${name}.`,
      source,
    );
  }
  return network;
}

function lowerNetworkRef(
  value: PlanNetworkRef,
  networks: ReadonlyMap<string, NetworkHandle>,
  source: SourceSpan,
): RuntimeNetworkRef {
  if (value.refKind === 'single') {
    return { refKind: 'single', network: requiredNetwork(value.network, networks, source) };
  }
  if (value.networks.length !== 2 || value.networks[0] === value.networks[1]) {
    throw runtimeFailure(
      'RT2020',
      'A pair input descriptor requires two distinct Networks.',
      source,
    );
  }
  const pair = value.networks.map((name) => requiredNetwork(name, networks, source)) as [
    NetworkHandle,
    NetworkHandle,
  ];
  if (pair[0] === pair[1]) {
    throw runtimeFailure(
      'RT2020',
      'A pair input descriptor resolves to one logical Network after transfer.',
      source,
    );
  }
  return { refKind: 'pair', networks: pair };
}

function lowerOutputInputs(
  value: PlanNetworkRef,
  networks: ReadonlyMap<string, NetworkHandle>,
  source: SourceSpan,
): { readonly input: RuntimeNetworkRef } {
  return { input: lowerNetworkRef(value, networks, source) };
}

function lowerCondition(
  condition: PlanDeciderCondition,
  networks: ReadonlyMap<string, NetworkHandle>,
  source: SourceSpan,
): RuntimeDeciderConfig['condition'] {
  if (condition.kind === 'and' || condition.kind === 'or') {
    return {
      kind: condition.kind,
      conditions: condition.conditions.map((child) => lowerCondition(child, networks, source)),
    };
  }
  if (condition.kind === 'compare-inputs') {
    return {
      kind: 'compare',
      left:
        condition.left.kind === 'signal'
          ? {
              kind: 'signal',
              signal: condition.left.signal,
              ...lowerNetworkRef(condition.left, networks, source),
            }
          : {
              kind: 'wildcard',
              value: condition.left.wildcard,
              ...lowerNetworkRef(condition.left, networks, source),
            },
      comparator: condition.comparator,
      right:
        condition.right.kind === 'signal'
          ? {
              kind: 'signal',
              signal: condition.right.signal,
              ...lowerNetworkRef(condition.right, networks, source),
            }
          : {
              kind: 'wildcard',
              value: 'each',
              ...lowerNetworkRef(condition.right, networks, source),
            },
    };
  }
  if (condition.kind === 'compare-wildcard') {
    return {
      kind: 'compare',
      left: {
        kind: 'wildcard',
        value: condition.wildcard,
        ...lowerNetworkRef(condition, networks, source),
      },
      comparator: condition.comparator,
      right: { kind: 'constant', value: condition.constant },
    };
  }
  return condition.kind === 'compare-signal'
    ? {
        kind: 'compare',
        left: {
          kind: 'signal',
          signal: condition.signal,
          ...lowerNetworkRef(condition, networks, source),
        },
        comparator: condition.comparator,
        right: { kind: 'constant', value: condition.constant },
      }
    : {
        kind: 'compare',
        left: {
          kind: 'wildcard',
          value: 'each',
          ...lowerNetworkRef(condition, networks, source),
        },
        comparator: condition.comparator,
        right: { kind: 'constant', value: condition.constant },
      };
}

function resolveNativeDeciderAsset(
  reference: NonNullable<DirectPlanDecider['nativeAssetReference']>,
  source: SourceSpan,
  red: NetworkId,
  green: NetworkId,
  context: NativeDeciderAssetReplayContext | undefined,
) {
  const fail = (message: string): never => {
    throw new RuntimeDiagnosticError({ code: 'RT2027', severity: 'error', message, span: source });
  };
  const asset = context?.assets.get(reference.assetId);
  if (asset === undefined) {
    return fail(
      `Decider asset ${JSON.stringify(reference.assetId)} is unavailable in the originating host context; recompile with the owning project.`,
    );
  }
  if (asset.id !== reference.assetId || asset.sha256.toLowerCase() !== reference.sha256) {
    return fail(
      `Decider asset ${JSON.stringify(reference.assetId)} does not match the source-linked SHA-256 identity.`,
    );
  }
  if (red === green) return fail('Decider asset red and green input roles resolve to one Network.');
  const cacheKey = JSON.stringify([reference.assetId, reference.sha256, red, green]);
  let ordered = context!.decoded.get(cacheKey);
  if (ordered === undefined) {
    const remaining = {
      ...nativeDeciderAssetOrderedBudgets,
      maxWorkUnits: nativeDeciderAssetOrderedBudgets.maxWorkUnits - context!.workUnits,
      maxRetainedBytes: nativeDeciderAssetOrderedBudgets.maxRetainedBytes - context!.retainedBytes,
    };
    if (remaining.maxWorkUnits < 1 || remaining.maxRetainedBytes < 1) {
      return fail('Compilation-wide native Decider asset materialization budget was exhausted.');
    }
    try {
      ordered = decodeNativeDeciderAssetOrderedConfiguration(asset, { red, green }, remaining);
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Invalid native Decider asset.');
    }
    context!.decoded.set(cacheKey, ordered);
  }
  if (
    ordered.workUnits > nativeDeciderAssetOrderedBudgets.maxWorkUnits - context!.workUnits ||
    ordered.retainedBytes >
      nativeDeciderAssetOrderedBudgets.maxRetainedBytes - context!.retainedBytes
  ) {
    return fail('Compilation-wide native Decider asset materialization budget was exhausted.');
  }
  context!.workUnits += ordered.workUnits;
  context!.retainedBytes += ordered.retainedBytes;
  const usesEach = ordered.conditions.some(
    ({ comparison }) =>
      (comparison.left.kind === 'wildcard' && comparison.left.value === 'each') ||
      (comparison.right.kind === 'wildcard' && comparison.right.value === 'each'),
  );
  if (usesEach !== reference.usesEach) {
    return fail('Decider asset Each-use metadata differs from the source-linked reference.');
  }
  return ordered;
}

function nativeAssetRuntimeConfiguration(
  descriptor: DirectPlanDecider,
  networks: ReadonlyMap<string, NetworkHandle>,
  context: NativeDeciderAssetReplayContext | undefined,
): RuntimeDeciderConfig | undefined {
  const reference = descriptor.nativeAssetReference;
  if (reference === undefined) return undefined;
  const fail = (message: string): never => {
    throw new RuntimeDiagnosticError({
      code: 'RT2027',
      severity: 'error',
      message,
      span: descriptor.source,
    });
  };
  const red = requiredNetwork(reference.redNetwork, networks, descriptor.source);
  const green = requiredNetwork(reference.greenNetwork, networks, descriptor.source);
  const ordered = resolveNativeDeciderAsset(
    reference,
    descriptor.source,
    red.id,
    green.id,
    context,
  );
  const handleById = new Map([...networks.values()].map((network) => [network.id, network]));
  const networkRef = (value: LogicalNetworkRef): RuntimeNetworkRef => {
    const handle = (id: NetworkId): NetworkHandle => {
      const result = handleById.get(id);
      if (result === undefined) return fail(`Decider asset references an unbound Network ${id}.`);
      return result;
    };
    return value.refKind === 'single'
      ? { refKind: 'single', network: handle(value.network) }
      : { refKind: 'pair', networks: [handle(value.networks[0]), handle(value.networks[1])] };
  };
  const comparison = (
    value: Extract<LogicalDeciderCondition, { readonly kind: 'compare' }>,
  ): NonNullable<RuntimeDeciderConfig['orderedConditions']>[number]['comparison'] => ({
    kind: 'compare',
    left:
      value.left.kind === 'signal'
        ? { kind: 'signal', signal: value.left.signal, ...networkRef(value.left) }
        : { kind: 'wildcard', value: value.left.value, ...networkRef(value.left) },
    comparator: value.comparator,
    right:
      value.right.kind === 'constant'
        ? value.right
        : value.right.kind === 'signal'
          ? { kind: 'signal', signal: value.right.signal, ...networkRef(value.right) }
          : { kind: 'wildcard', value: 'each', ...networkRef(value.right) },
  });
  const outputSignal = (value: LogicalDeciderOutputSignal) =>
    value.kind === 'signal'
      ? { kind: 'signal' as const, signal: value.signal }
      : { kind: 'wildcard' as const, value: value.value };
  const output = (value: LogicalDeciderOutput): RuntimeDeciderConfig['outputs'][number] =>
    value.mode === 'constant'
      ? {
          mode: 'constant',
          signal: outputSignal(value.signal),
          value: value.value,
          ...(value.input === undefined ? {} : { input: networkRef(value.input) }),
        }
      : {
          mode: 'copy',
          signal: outputSignal(value.signal),
          ...(value.input === undefined ? {} : { input: networkRef(value.input) }),
        };
  return {
    condition: lowerCondition(descriptor.condition, networks, descriptor.source),
    orderedConditions: ordered.conditions.map(({ startsGroup, comparison: row }) => ({
      startsGroup,
      comparison: comparison(row),
    })),
    outputs: ordered.outputs.map(output),
    ...(ordered.elseOutputsPresent ? { elseOutputs: ordered.elseOutputs.map(output) } : {}),
  };
}

/** Executes compiler-owned descriptors only; it never evaluates source text. */
function executeDirectPlan(
  inputPlan: DirectElaborationPlan,
  resolvedNetworks?: (
    networks: ReadonlyMap<string, NetworkHandle>,
    circuit: ElaboratedCircuit,
  ) => readonly EntityPhysicalRecord[] | void,
  beforeElaborate?: (networks: ReadonlyMap<string, NetworkHandle>, runtime: DslRuntime) => void,
  nativeDeciderAssets?: NativeDeciderAssetReplayContext,
): ExecutedDirectPlan {
  const validation = validateDirectPlanEnvelope(inputPlan);
  if (validation.value === undefined) {
    throw new RuntimeDiagnosticError(validation.diagnostics[0]!);
  }
  const { plan, declarations, aliases, capabilityUses } = validation.value;
  const runtime = new DslRuntime();

  const parent = new Map(plan.networks.map(({ name }) => [name, name]));
  const consumed = new Map<string, SourceSpan>();
  const fixedDeclarations = new Map(
    plan.networks.map((declaration) => [
      declaration.name,
      declaration.fixedColor === undefined ? [] : [declaration],
    ]),
  );
  const find = (name: string): string => {
    const next = parent.get(name);
    if (next === undefined) throw runtimeFailure('RT2011', `Unknown Network in transfer: ${name}.`);
    if (next === name) return name;
    const root = find(next);
    parent.set(name, root);
    return root;
  };
  for (const transfer of plan.networkTransfers ?? []) {
    const destinationDeclaration = declarations.get(transfer.destination);
    const sourceDeclaration = declarations.get(transfer.source);
    if (destinationDeclaration === undefined || sourceDeclaration === undefined) {
      const missing = destinationDeclaration === undefined ? transfer.destination : transfer.source;
      throw runtimeFailure(
        'RT2011',
        `Unknown Network in transfer: ${missing}.`,
        transfer.provenance,
      );
    }
    const movedDestination = consumed.get(transfer.destination);
    const movedSource = consumed.get(transfer.source);
    const movedAt = movedDestination ?? movedSource;
    if (movedAt !== undefined) {
      throw new RuntimeDiagnosticError({
        code: 'RT2012',
        severity: 'error',
        message: `Cannot transfer moved Network: ${movedDestination === undefined ? transfer.source : transfer.destination}.`,
        span: transfer.provenance,
        related: [{ message: 'Network was moved here.', span: movedAt }],
      });
    }
    const destinationRoot = find(transfer.destination);
    const sourceRoot = find(transfer.source);
    if (destinationRoot === sourceRoot) {
      throw runtimeFailure(
        'RT2013',
        'A Network cannot take itself or an existing alias.',
        transfer.provenance,
      );
    }
    const coloredMembers = [
      ...(fixedDeclarations.get(destinationRoot) ?? []),
      ...(fixedDeclarations.get(sourceRoot) ?? []),
    ];
    const colors = new Set(coloredMembers.map(({ fixedColor }) => fixedColor));
    if (colors.size > 1) {
      const red = coloredMembers.find(({ fixedColor }) => fixedColor === 'red')!;
      const green = coloredMembers.find(({ fixedColor }) => fixedColor === 'green')!;
      throw new RuntimeDiagnosticError({
        code: 'RT2014',
        severity: 'error',
        message: 'Network transfer unifies contradictory fixed red and green requirements.',
        span: transfer.provenance,
        related: [
          { message: 'Red Network declared here.', span: red.source },
          { message: 'Green Network declared here.', span: green.source },
        ],
      });
    }
    parent.set(sourceRoot, destinationRoot);
    fixedDeclarations.set(destinationRoot, coloredMembers);
    fixedDeclarations.delete(sourceRoot);
    consumed.set(transfer.source, transfer.provenance);
  }

  const networks = new Map<string, NetworkHandle>();
  const handlesByRoot = new Map<string, NetworkHandle>();
  for (const declaration of plan.networks) {
    const root = find(declaration.name);
    if (handlesByRoot.has(root)) continue;
    const members = plan.networks.filter((candidate) => find(candidate.name) === root);
    const colors = new Set(members.flatMap(({ fixedColor }) => fixedColor ?? []));
    const survivor = declarations.get(root)!;
    handlesByRoot.set(
      root,
      runtime.network({
        name: survivor.name,
        ...(colors.size === 0 ? {} : { color: [...colors][0]! }),
        source: survivor.source,
        instancePath: survivor.instancePath,
      }),
    );
  }
  for (const declaration of plan.networks)
    networks.set(declaration.name, handlesByRoot.get(find(declaration.name))!);
  const rootAliases = new Set(
    aliases.filter((alias) => alias.instancePath.length === 0).map((alias) => alias.name),
  );
  for (const descriptor of plan.networkPairs ?? []) {
    if (!Array.isArray(descriptor.networks) || descriptor.networks.length !== 2) {
      throw runtimeFailure(
        'RT2020',
        'A pair descriptor requires exactly two Networks.',
        descriptor.provenance,
      );
    }
    runtime.pair(
      requiredNetwork(descriptor.networks[0], networks, descriptor.provenance),
      requiredNetwork(descriptor.networks[1], networks, descriptor.provenance),
      { source: descriptor.provenance, instancePath: descriptor.instancePath },
    );
  }
  const capturedProducers = new Map<string, ProducerHandle>();
  const producerIds: ProducerId[] = [];
  const lowerDeciderOutput = (
    output: Extract<DirectElaborationPlan['producers'][number], { kind: 'decider' }>['output'],
    networks: ReadonlyMap<string, NetworkHandle>,
    source: SourceSpan,
  ): RuntimeDeciderConfig['outputs'][number] =>
    output.kind === 'signal'
      ? {
          mode: 'copy',
          signal: { kind: 'signal', signal: output.signal },
          ...lowerOutputInputs(output, networks, source),
        }
      : output.kind === 'each-constant'
        ? {
            mode: 'constant',
            signal: { kind: 'wildcard', value: 'each' },
            value: output.value,
            ...(output.input === undefined
              ? {}
              : lowerOutputInputs(output.input, networks, source)),
          }
        : output.kind === 'wildcard-constant'
          ? {
              mode: 'constant',
              signal: { kind: 'wildcard', value: output.wildcard },
              value: output.value,
              ...(output.input === undefined
                ? {}
                : lowerOutputInputs(output.input, networks, source)),
            }
          : output.kind === 'signal-constant'
            ? {
                mode: 'constant',
                signal: { kind: 'signal', signal: output.signal },
                value: output.value,
                ...(output.input === undefined
                  ? {}
                  : lowerOutputInputs(output.input, networks, source)),
              }
            : output.kind === 'wildcard'
              ? {
                  mode: 'copy',
                  signal: { kind: 'wildcard', value: output.wildcard },
                  ...lowerOutputInputs(output, networks, source),
                }
              : {
                  mode: 'copy',
                  signal: { kind: 'wildcard', value: 'each' },
                  ...lowerOutputInputs(output, networks, source),
                };
  for (const descriptor of plan.producers) {
    if (
      descriptor.bindingName !== undefined &&
      (typeof descriptor.bindingName !== 'string' || descriptor.bindingName.length === 0)
    ) {
      throw runtimeFailure(
        'RT1001',
        'Invalid Producer binding name in direct plan.',
        descriptor.source,
      );
    }
    if (
      descriptor.debugCaptureIds !== undefined &&
      (!Array.isArray(descriptor.debugCaptureIds) ||
        descriptor.debugCaptureIds.some(
          (captureId) => typeof captureId !== 'string' || captureId.length === 0,
        ))
    ) {
      throw runtimeFailure(
        'RT1001',
        'Invalid Producer debug capture in direct plan.',
        descriptor.source,
      );
    }
    const provenance = {
      source: descriptor.source,
      instancePath: descriptor.instancePath,
      ...(descriptor.placement === undefined ? {} : { placement: descriptor.placement }),
      ...(descriptor.placementOrigin === undefined
        ? {}
        : { placementOrigin: descriptor.placementOrigin }),
    };
    const producer =
      descriptor.kind === 'arithmetic'
        ? runtime.arithmetic(
            {
              left: lowerOperand(descriptor.left, networks, descriptor.source),
              operation: descriptor.operation,
              right: lowerOperand(descriptor.right, networks, descriptor.source),
              output: descriptor.output,
            },
            provenance,
          )
        : descriptor.kind === 'constant'
          ? runtime.constant(
              descriptor.configuration === undefined
                ? { outputs: descriptor.outputs }
                : { configuration: descriptor.configuration },
              provenance,
            )
          : descriptor.kind === 'decider'
            ? runtime.decider(
                nativeAssetRuntimeConfiguration(descriptor, networks, nativeDeciderAssets) ??
                  ({
                    condition: lowerCondition(descriptor.condition, networks, descriptor.source),
                    outputs: (descriptor.outputs ?? [descriptor.output]).map((output) =>
                      lowerDeciderOutput(output, networks, descriptor.source),
                    ),
                    ...(descriptor.elseOutputs === undefined
                      ? {}
                      : {
                          elseOutputs: descriptor.elseOutputs.map((output) =>
                            lowerDeciderOutput(output, networks, descriptor.source),
                          ),
                        }),
                  } satisfies RuntimeDeciderConfig),
                provenance,
              )
            : runtime.selector(
                descriptor.operation === 'select'
                  ? {
                      operation: 'select',
                      input: lowerNetworkRef(descriptor.input, networks, descriptor.source),
                      selectMax: descriptor.selectMax,
                      index: descriptor.index,
                    }
                  : ({
                      operation: 'count',
                      input: lowerNetworkRef(descriptor.input, networks, descriptor.source),
                      output: descriptor.output,
                    } satisfies RuntimeSelectorConfig),
                provenance,
              );
    for (const captureId of descriptor.debugCaptureIds ?? []) {
      if (capturedProducers.has(captureId)) {
        throw runtimeFailure(
          'RT1001',
          'Duplicate Producer debug capture in direct plan.',
          descriptor.source,
        );
      }
      capturedProducers.set(captureId, producer);
    }
    producerIds.push(producer.id);
    runtime.attach(
      producer,
      ...descriptor.destinations.map((destination) => {
        const network = requiredNetwork(
          destination.network,
          networks,
          destination.source,
          'RT1004',
        );
        return {
          network,
          source: destination.source,
          instancePath: destination.instancePath,
        };
      }),
    );
  }
  beforeElaborate?.(networks, runtime);
  const elaboratedCircuit = runtime.elaborate();
  const resolvedColors = new Map(
    elaboratedCircuit.ir.networks.map(({ id, color }) => [id, color] as const),
  );
  for (const descriptor of plan.producers) {
    const reference = descriptor.kind === 'decider' ? descriptor.nativeAssetReference : undefined;
    if (reference === undefined) continue;
    const red = networks.get(reference.redNetwork);
    const green = networks.get(reference.greenNetwork);
    if (red === undefined || green === undefined) {
      throw new RuntimeDiagnosticError({
        code: 'RT2027',
        severity: 'error',
        message: 'Decider asset input roles do not resolve in the compiled circuit.',
        span: descriptor.source,
      });
    }
    if (resolvedColors.get(red.id) !== 'red' || resolvedColors.get(green.id) !== 'green') {
      throw new RuntimeDiagnosticError({
        code: 'RT2027',
        severity: 'error',
        message: 'Decider asset red and green roles must resolve to red and green Networks.',
        span: descriptor.source,
      });
    }
  }
  const debugEntities = resolvedNetworks?.(networks, elaboratedCircuit);
  const mandatoryCircuitWires = lowerMandatoryCircuitWires(
    plan,
    producerIds,
    elaboratedCircuit,
    debugEntities ?? [],
  );
  const circuit =
    mandatoryCircuitWires === undefined
      ? elaboratedCircuit
      : Object.freeze({
          ...elaboratedCircuit,
          graph: Object.freeze({
            ...elaboratedCircuit.graph,
            ...(debugEntities === undefined ? {} : { entities: debugEntities }),
            mandatoryCircuitWires,
          }),
          ir: Object.freeze({
            ...elaboratedCircuit.ir,
            ...(debugEntities === undefined ? {} : { entities: debugEntities }),
            mandatoryCircuitWires,
          }),
        });
  const debug = DebugIndex.fromDirectPlan(
    plan,
    circuit,
    (name) => networks.get(name)!.id,
    (index) => {
      const id = producerIds[index];
      if (id === undefined) throw runtimeFailure('RT1001', 'Missing executed Producer mapping.');
      return id;
    },
    debugEntities ?? [],
  );
  const instances = Object.freeze(
    (plan.debugInstances ?? []).map((instance) =>
      Object.freeze({
        name: instance.name,
        value: executeDebugValue(instance.value, networks, capturedProducers, instance.source),
        $: debug.scope(instance.path),
        source: instance.source,
      }),
    ),
  );
  const debugNetworks = new WeakSet<object>(
    debug.scopes.flatMap((scope) => scope.networks).map((entry) => entry as object),
  );
  return Object.freeze({
    circuit,
    capabilityUses,
    debug,
    instances,
    createTestSession() {
      return circuit.createTestSession<DirectPlanTestTarget>((target) => {
        if (typeof target !== 'object' || target === null || !('planName' in target)) return target;
        if (!debugNetworks.has(target)) {
          throw runtimeFailure('RT2001', 'Foreign or invalid debug Network target.');
        }
        if (target.moved) {
          throw runtimeFailure(
            'RT2012',
            `Cannot use moved debug Network: ${target.planName}.`,
            target.source,
          );
        }
        return networks.get(target.planName)!;
      });
    },
    instance(nameOrIndex: string | number) {
      if (typeof nameOrIndex === 'number') {
        if (!Number.isSafeInteger(nameOrIndex) || nameOrIndex < 1) {
          throw new RangeError('Debug instance index must be a positive safe integer.');
        }
        const instance = instances[nameOrIndex - 1];
        if (instance !== undefined) return instance;
        throw new DebugQueryError(
          'DBG1001',
          `No debug instance exists at index ${nameOrIndex}.`,
          instances.map(({ name }, index) => `${index + 1}: ${name}`),
        );
      }
      const matches = instances.filter(({ name }) => name === nameOrIndex);
      if (matches.length === 1) return matches[0]!;
      if (matches.length === 0) {
        throw new DebugQueryError(
          'DBG1001',
          `No debug instance is named ${JSON.stringify(nameOrIndex)}.`,
          instances.map(({ name }, index) => `${index + 1}: ${name}`),
        );
      }
      throw new DebugQueryError(
        'DBG1002',
        `Debug instance ${JSON.stringify(nameOrIndex)} is ambiguous.`,
        matches.map(({ $ }, index) => `${index + 1}: ${$.path.join(' / ')}`),
      );
    },
    structure(scope = debug.root) {
      return new DebugStructureExpectation(scope, circuit.graph);
    },
    network(name: string) {
      const alias = rootAliases.has(name) ? debug.root.network(name) : undefined;
      if (alias?.moved) {
        throw new RuntimeDiagnosticError({
          code: 'RT2012',
          severity: 'error',
          message: `Cannot use moved Network alias: ${name}.`,
          span: alias.source,
        });
      }
      const movedAt = alias === undefined ? consumed.get(name) : undefined;
      if (movedAt !== undefined) {
        throw new RuntimeDiagnosticError({
          code: 'RT2012',
          severity: 'error',
          message: `Cannot use moved Network: ${name}.`,
          span: movedAt,
          related: [{ message: 'Network declared here.', span: declarations.get(name)!.source }],
        });
      }
      const network = alias === undefined ? networks.get(name) : networks.get(alias.planName);
      if (network === undefined) throw runtimeFailure('RT1005', `Unknown Network: ${name}.`);
      return network;
    },
  });
}

function tryExecuteProducerPlan(
  plan: DirectElaborationPlan,
  nativeDeciderAssets?: NativeDeciderAssetReplayContext,
): DirectPlanExecutionResult {
  try {
    const execution = executeDirectPlan(plan, undefined, undefined, nativeDeciderAssets);
    return {
      execution: Object.freeze({
        ...execution,
        circuit: Object.freeze({
          ...execution.circuit,
          graph: canonicalCircuitGraph(execution.circuit.graph) as ElaboratedCircuit['graph'],
          ir: canonicalNativeCircuitIr(execution.circuit.ir) as ElaboratedCircuit['ir'],
        }),
      }),
      diagnostics: [],
    };
  } catch (error) {
    const diagnostic: Diagnostic =
      error instanceof RuntimeDiagnosticError
        ? error.diagnostic
        : {
            code: 'RT1099',
            severity: 'error',
            message: error instanceof Error ? error.message : 'Direct plan elaboration failed.',
          };
    return { diagnostics: [diagnostic] };
  }
}

function physicalNetworkRef(
  value:
    | { readonly refKind: 'single'; readonly network: string }
    | { readonly refKind: 'pair'; readonly networks: readonly [string, string] },
  ids: ReadonlyMap<string, NetworkId>,
): LogicalNetworkRef {
  const id = (name: string): NetworkId => {
    const value = ids.get(name);
    if (value === undefined) throw new Error(`Unknown physical Network: ${name}.`);
    return value;
  };
  return value.refKind === 'single'
    ? { refKind: 'single', network: id(value.network) }
    : {
        refKind: 'pair',
        networks: [id(value.networks[0]), id(value.networks[1])],
      };
}

function physicalArithmeticOperand(
  operand: PlanArithmeticOperand,
  ids: ReadonlyMap<string, NetworkId>,
): LogicalArithmeticOperand {
  if (operand.kind === 'constant') return operand;
  const reference = physicalNetworkRef(operand, ids);
  if (operand.refKind === 'single' && reference.refKind === 'single')
    return { ...operand, network: reference.network };
  if (operand.refKind === 'pair' && reference.refKind === 'pair')
    return { ...operand, networks: reference.networks };
  throw new Error('Mismatched logical Network reference.');
}

function physicalDeciderConfiguration(
  producer: Extract<DirectPlanProducer, { readonly kind: 'decider' }>,
  ids: ReadonlyMap<string, NetworkId>,
  nativeDeciderAssets?: NativeDeciderAssetReplayContext,
): EntityDeciderPhysicalConfiguration {
  const condition = (value: PlanDeciderCondition): LogicalDeciderCondition => {
    if (value.kind === 'and' || value.kind === 'or')
      return { kind: value.kind, conditions: value.conditions.map(condition) };
    if (value.kind === 'compare-inputs')
      return {
        kind: 'compare',
        left:
          value.left.kind === 'signal'
            ? {
                kind: 'signal',
                signal: value.left.signal,
                ...physicalNetworkRef(value.left, ids),
              }
            : {
                kind: 'wildcard',
                value: value.left.wildcard,
                ...physicalNetworkRef(value.left, ids),
              },
        comparator: value.comparator,
        right:
          value.right.kind === 'signal'
            ? {
                kind: 'signal',
                signal: value.right.signal,
                ...physicalNetworkRef(value.right, ids),
              }
            : {
                kind: 'wildcard',
                value: 'each',
                ...physicalNetworkRef(value.right, ids),
              },
      };
    return {
      kind: 'compare',
      left:
        value.kind === 'compare-each'
          ? { kind: 'wildcard', value: 'each', ...physicalNetworkRef(value, ids) }
          : value.kind === 'compare-signal'
            ? { kind: 'signal', signal: value.signal, ...physicalNetworkRef(value, ids) }
            : {
                kind: 'wildcard',
                value: value.wildcard,
                ...physicalNetworkRef(value, ids),
              },
      comparator: value.comparator,
      right: { kind: 'constant', value: value.constant },
    };
  };
  const output = (value: DirectPlanDecider['output']): LogicalDeciderOutput => {
    if (value.kind === 'each-constant')
      return {
        mode: 'constant',
        signal: { kind: 'wildcard', value: 'each' },
        value: value.value,
        ...(value.input === undefined ? {} : { input: physicalNetworkRef(value.input, ids) }),
      };
    if (value.kind === 'wildcard-constant')
      return {
        mode: 'constant',
        signal: { kind: 'wildcard', value: value.wildcard },
        value: value.value,
        ...(value.input === undefined ? {} : { input: physicalNetworkRef(value.input, ids) }),
      };
    if (value.kind === 'signal-constant')
      return {
        mode: 'constant',
        signal: { kind: 'signal', signal: value.signal },
        value: value.value,
        ...(value.input === undefined ? {} : { input: physicalNetworkRef(value.input, ids) }),
      };
    if (value.kind === 'each')
      return {
        mode: 'copy',
        signal: { kind: 'wildcard', value: 'each' },
        input: physicalNetworkRef(value, ids),
      };
    if (value.kind === 'signal')
      return {
        mode: 'copy',
        signal: { kind: 'signal', signal: value.signal },
        input: physicalNetworkRef(value, ids),
      };
    return {
      mode: 'copy',
      signal: { kind: 'wildcard', value: value.wildcard },
      input: physicalNetworkRef(value, ids),
    };
  };
  const reference = producer.nativeAssetReference;
  if (reference !== undefined) {
    const red = ids.get(reference.redNetwork);
    const green = ids.get(reference.greenNetwork);
    if (red === undefined || green === undefined) {
      throw new RuntimeDiagnosticError({
        code: 'RT2027',
        severity: 'error',
        message: 'Decider asset input roles do not resolve in the paired host circuit.',
        span: producer.source,
      });
    }
    const ordered = resolveNativeDeciderAsset(
      reference,
      producer.source,
      red,
      green,
      nativeDeciderAssets,
    );
    return {
      mode: 'decider',
      condition: condition(producer.condition),
      orderedConditions: ordered.conditions.map(({ startsGroup, comparison }) => ({
        startsGroup,
        comparison,
      })),
      outputs: ordered.outputs,
      ...(ordered.elseOutputsPresent ? { elseOutputs: ordered.elseOutputs } : {}),
    };
  }
  return {
    mode: 'decider',
    condition: condition(producer.condition),
    outputs: (producer.outputs ?? [producer.output]).map(output),
    ...(producer.elseOutputs === undefined
      ? {}
      : { elseOutputs: producer.elseOutputs.map(output) }),
  };
}

/** Lowers an already equality-validated linked Producer into physical Network IDs. */
function physicalConfigurationForLinkedProducer(
  producer: DirectPlanProducer,
  ids: ReadonlyMap<string, NetworkId>,
  nativeDeciderAssets?: NativeDeciderAssetReplayContext,
): EntityPhysicalConfiguration {
  if (producer.kind === 'constant') {
    return {
      mode: 'constant',
      value: producer.configuration ?? constantConfigurationFromOutputs(producer.outputs),
    };
  }
  if (producer.kind === 'arithmetic') {
    return {
      mode: 'arithmetic',
      left: physicalArithmeticOperand(producer.left, ids),
      operation: producer.operation,
      right: physicalArithmeticOperand(producer.right, ids),
      output: producer.output,
    };
  }
  if (producer.kind === 'decider')
    return physicalDeciderConfiguration(producer, ids, nativeDeciderAssets);
  return producer.operation === 'select'
    ? {
        mode: 'selector',
        operation: 'select',
        input: physicalNetworkRef(producer.input, ids),
        selectMax: producer.selectMax,
        index: producer.index,
      }
    : {
        mode: 'selector',
        operation: 'count',
        input: physicalNetworkRef(producer.input, ids),
        output: producer.output,
      };
}

function lowerMandatoryCircuitWires(
  plan: DirectElaborationPlan,
  producerIds: readonly ProducerId[],
  circuit: ElaboratedCircuit,
  entities: readonly EntityPhysicalRecord[],
): readonly MandatoryCircuitWire[] | undefined {
  if (plan.mandatoryCircuitWires === undefined) return undefined;
  const producerByCapture = new Map<string, ProducerId>();
  for (const [index, producer] of plan.producers.entries()) {
    const producerId = producerIds[index];
    if (producerId === undefined) continue;
    for (const captureId of producer.debugCaptureIds ?? [])
      producerByCapture.set(captureId, producerId);
  }
  const endpoint = (
    value: DirectPlanCircuitWireEndpoint,
    source: SourceSpan,
  ): MandatoryCircuitWireEndpoint => {
    if (value.target.kind === 'entity') {
      return {
        target: { kind: 'entity', entityId: value.target.entityId as EntityId },
        nativeWireConnectorId: value.nativeWireConnectorId,
      };
    }
    const producerId = producerByCapture.get(value.target.captureId);
    if (producerId === undefined) {
      throw new RuntimeDiagnosticError({
        code: 'RT2031',
        severity: 'error',
        message: 'Mandatory circuit endpoint references a stale Producer capture.',
        span: source,
      });
    }
    return {
      target: { kind: 'producer', producerId },
      nativeWireConnectorId: value.nativeWireConnectorId,
    };
  };
  const ir = { ...circuit.ir, entities };
  const lowered = new Map<string, MandatoryCircuitWire>();
  for (const wire of plan.mandatoryCircuitWires) {
    const from = endpoint(wire.from, wire.provenance.source);
    const to = endpoint(wire.to, wire.provenance.source);
    const fromKey = mandatoryCircuitWireEndpointKey(from);
    const toKey = mandatoryCircuitWireEndpointKey(to);
    if (fromKey === toKey) {
      throw new RuntimeDiagnosticError({
        code: 'RT2031',
        severity: 'error',
        message: 'A circuit endpoint cannot be wired to itself.',
        span: wire.provenance.source,
      });
    }
    const [canonicalFrom, canonicalTo] = fromKey < toKey ? [from, to] : [to, from];
    const fromNetworks = mandatoryCircuitWireEndpointNetworks(ir, canonicalFrom);
    const toNetworks = mandatoryCircuitWireEndpointNetworks(ir, canonicalTo);
    if (fromNetworks.length !== 1 || toNetworks.length !== 1) {
      throw new RuntimeDiagnosticError({
        code: 'RT2031',
        severity: 'error',
        message:
          'Mandatory circuit edge requires both physical contacts to have exactly one resolved Network attachment.',
        span: wire.provenance.source,
      });
    }
    if (
      fromNetworks[0]!.network !== toNetworks[0]!.network ||
      fromNetworks[0]!.color !== toNetworks[0]!.color
    ) {
      throw new RuntimeDiagnosticError({
        code: 'RT2031',
        severity: 'error',
        message:
          'Mandatory circuit edge endpoints must belong to the same resolved Network and color.',
        span: wire.provenance.source,
      });
    }
    const key = JSON.stringify(fromKey < toKey ? [fromKey, toKey] : [toKey, fromKey]);
    if (!lowered.has(key)) {
      lowered.set(
        key,
        Object.freeze({ from: canonicalFrom, to: canonicalTo, provenance: wire.provenance }),
      );
    }
  }
  return Object.freeze(
    [...lowered.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([, wire]) => wire),
  );
}

export interface ElaboratedEntityCircuit extends Omit<ElaboratedCircuit, 'graph' | 'ir'> {
  readonly graph: ElaborationGraph;
  readonly ir: NativeCircuitIr;
}

export interface ExecutedEntityDirectPlan extends Omit<ExecutedDirectPlan, 'circuit'> {
  readonly circuit: ElaboratedEntityCircuit;
  entity(idOrOrdinal: EntityId | number): EntityPhysicalRecord;
  entityObject(
    session: TestSession<DirectPlanTestTarget>,
    idOrOrdinal: EntityId | number,
  ): TestObjectHandle;
}

export interface EntityDirectPlanExecutionResult {
  readonly execution?: ExecutedEntityDirectPlan;
  readonly diagnostics: readonly Diagnostic[];
}

function registerEntitySharedConnectorConstraints(
  records: readonly EntityPlanRecord[],
  networks: ReadonlyMap<string, NetworkHandle>,
  runtime: DslRuntime,
): void {
  for (const record of records) {
    const groups = new Map<string, { readonly names: Set<string>; readonly source: SourceSpan }>();
    for (const attachment of record.sharedConnectorAttachments ?? []) {
      const group = groups.get(attachment.connector) ?? {
        names: new Set<string>(),
        source: attachment.provenance.source,
      };
      group.names.add(attachment.network);
      groups.set(attachment.connector, group);
    }
    if (groups.size === 0) continue;
    for (const binding of record.connectorBindings) {
      if (binding.network === undefined) continue;
      const group = groups.get(binding.endpoint.connector);
      if (group !== undefined) group.names.add(binding.network);
    }
    for (const [connector, group] of groups) {
      const handles = [...group.names].map((name) => {
        const handle = networks.get(name);
        if (handle === undefined) {
          throw new RuntimeDiagnosticError({
            code: 'RT1099',
            severity: 'error',
            message: `Internal Entity shared connector Network mapping is missing: ${name}.`,
            span: group.source,
          });
        }
        return handle;
      });
      runtime.constrainConnectorNetworks(
        handles,
        `Entity ${record.id} connector ${connector}`,
        group.source,
      );
    }
  }
}

/** Executes a validated canonical Entity plan before returning physical data. */
function executeEntityPlan(
  plan: DirectElaborationPlan,
  context: TrustedEntityReplayContext,
  nativeDeciderAssets?: NativeDeciderAssetReplayContext,
): EntityDirectPlanExecutionResult {
  try {
    const {
      entities: planEntities,
      copperWires: planCopperWires,
      debugInstances: planDebugInstances,
      networks,
      ...common
    } = plan;
    const preparationEntities = planEntities.map((entity) => {
      const mode = entity.configuration?.mode;
      if (
        mode === 'constant' ||
        mode === 'arithmetic' ||
        mode === 'decider' ||
        mode === 'selector'
      ) {
        const { configuration: _configuration, ...withoutPlanConfiguration } = entity;
        return withoutPlanConfiguration;
      }
      return entity;
    });
    const preparedEntities = prepareEntityRecords(preparationEntities, context, planCopperWires);
    if (plan.context === undefined) {
      throw runtimeFailure('RT1001', 'Entity execution requires canonical replay context.');
    }
    const contextReference = plan.context;
    let physicalEntities: readonly EntityPhysicalRecord[] = [];
    const execution = executeDirectPlan(
      {
        ...common,
        entities: planEntities,
        ...(planDebugInstances === undefined ? {} : { debugInstances: planDebugInstances }),
        networks,
      },
      (resolved, solvedCircuit) => {
        const ids = new Map<string, NetworkId>();
        for (const [name, network] of resolved) {
          ids.set(name, network.id);
          ids.set(network.id, network.id);
        }
        const producers = new Map(
          plan.producers
            .filter((producer) => producer.entityId !== undefined)
            .map((producer) => [producer.entityId!, producer] as const),
        );
        const resolvedProducersByEntityId = new Map(
          plan.producers.flatMap((producer, index) => {
            const resolved = solvedCircuit.ir.producers[index];
            return producer.entityId === undefined || resolved === undefined
              ? []
              : [[producer.entityId, resolved] as const];
          }),
        );
        const colors = new Map(
          solvedCircuit.ir.networks.map(({ id, color }) => [id, color] as const),
        );
        physicalEntities = lowerPreparedEntityRecords(preparedEntities, resolved, colors).map(
          (entity) => {
            const planned = planEntities.find((candidate) => candidate.id === entity.id);
            const producer = producers.get(entity.id);
            if (
              planned?.configuration !== undefined &&
              planned.configuration.mode !== 'raw' &&
              planned.configuration.mode !== 'typed' &&
              producer !== undefined
            ) {
              const resolvedProducer = resolvedProducersByEntityId.get(entity.id);
              if (
                producer.kind === 'decider' &&
                producer.nativeAssetReference !== undefined &&
                resolvedProducer?.kind === 'decider'
              ) {
                return Object.freeze({
                  ...entity,
                  configuration: { mode: 'decider' as const, ...resolvedProducer.config },
                });
              }
              return Object.freeze({
                ...entity,
                configuration: physicalConfigurationForLinkedProducer(
                  producer,
                  ids,
                  nativeDeciderAssets,
                ),
              });
            }
            return entity;
          },
        );
        return physicalEntities;
      },
      (resolved, runtime) =>
        registerEntitySharedConnectorConstraints(planEntities, resolved, runtime),
      nativeDeciderAssets,
    );
    const circuit: ElaboratedEntityCircuit = Object.freeze({
      ...execution.circuit,
      graph: Object.freeze({
        ...execution.circuit.graph,
        context: contextReference,
        producers: preserveEntityProducerMetadata(plan, execution.circuit.graph.producers),
        entities: physicalEntities,
        ...(preparedEntities.copperWires === undefined
          ? {}
          : { copperWires: preparedEntities.copperWires }),
      }),
      ir: Object.freeze({
        ...execution.circuit.ir,
        context: contextReference,
        producers: preserveEntityProducerMetadata(plan, execution.circuit.ir.producers),
        entities: physicalEntities,
        ...(preparedEntities.copperWires === undefined
          ? {}
          : { copperWires: preparedEntities.copperWires }),
      }),
    });
    const entityDebugEntries = new Map<EntityId, DebugEntityEntry>(
      execution.debug.scopes
        .flatMap(({ entities }) => entities)
        .map((entry) => [entry.entityId, entry]),
    );
    const debugInstances = materializeEntityDebugInstances(
      planDebugInstances,
      execution.instances,
      entityDebugEntries,
    );
    const sessionObjects = new WeakMap<
      TestSession<DirectPlanTestTarget>,
      ReadonlyMap<EntityId | number, TestObjectHandle>
    >();
    const createTestSession = (): TestSession<DirectPlanTestTarget> => {
      const session = execution.createTestSession();
      const handles = new Map<EntityId | number, TestObjectHandle>();
      for (const record of physicalEntities) {
        const handle = session.adaptObject(entityObjectAdapter, record);
        handles.set(record.id, handle);
        handles.set(record.ordinal, handle);
      }
      sessionObjects.set(session, handles);
      return session;
    };
    return {
      diagnostics: [],
      execution: Object.freeze({
        ...execution,
        circuit,
        instances: debugInstances,
        createTestSession,
        instance(nameOrIndex: string | number) {
          if (typeof nameOrIndex === 'number') {
            if (!Number.isSafeInteger(nameOrIndex) || nameOrIndex < 1) {
              throw new RangeError('Debug instance index must be a positive safe integer.');
            }
            const instance = debugInstances[nameOrIndex - 1];
            if (instance !== undefined) return instance;
            throw new DebugQueryError(
              'DBG1001',
              `No debug instance exists at index ${nameOrIndex}.`,
              debugInstances.map(({ name }, index) => `${index + 1}: ${name}`),
            );
          }

          const matches = debugInstances.filter(({ name }) => name === nameOrIndex);
          if (matches.length === 1) return matches[0]!;
          if (matches.length === 0) {
            throw new DebugQueryError(
              'DBG1001',
              `No debug instance is named ${JSON.stringify(nameOrIndex)}.`,
              debugInstances.map(({ name }, index) => `${index + 1}: ${name}`),
            );
          }
          throw new DebugQueryError(
            'DBG1002',
            `Debug instance ${JSON.stringify(nameOrIndex)} is ambiguous.`,
            matches.map(({ $ }) => $.path.join(' / ')),
          );
        },
        entity(idOrOrdinal: EntityId | number) {
          const record = physicalEntities.find((entity) =>
            typeof idOrOrdinal === 'number'
              ? entity.ordinal === idOrOrdinal
              : entity.id === idOrOrdinal,
          );
          if (!record) throw runtimeFailure('RT3010', `Unknown physical Entity: ${idOrOrdinal}.`);
          return record;
        },
        entityObject(session: TestSession<DirectPlanTestTarget>, idOrOrdinal: EntityId | number) {
          const handles = sessionObjects.get(session);
          if (handles === undefined) {
            throw runtimeFailure(
              'RT3010',
              'Entity object lookup requires a TestSession created by this execution.',
            );
          }
          const handle = handles.get(idOrOrdinal);
          if (handle === undefined) {
            throw runtimeFailure('RT3010', `Unknown physical Entity: ${idOrOrdinal}.`);
          }
          return handle;
        },
      }),
    };
  } catch (error) {
    return {
      diagnostics: [
        error instanceof RuntimeDiagnosticError
          ? error.diagnostic
          : {
              code: 'RT1099',
              severity: 'error',
              message: error instanceof Error ? error.message : 'Entity elaboration failed.',
            },
      ],
    };
  }
}

function preserveEntityProducerMetadata(
  plan: DirectElaborationPlan,
  producers: readonly CircuitProducerNode[],
): readonly CircuitProducerNode[] {
  return producers.map((producer, index) => {
    const planned = plan.producers[index];
    if (planned === undefined) return producer;
    assertResolvedMapping(
      stableData(planned.placementOrigin) === stableData(producer.placementOrigin),
      `Producer ${producer.id} placement origin differs.`,
    );
    return {
      ...producer,
      ...(planned.entityId === undefined ? {} : { entityId: planned.entityId }),
      ...(planned.placementOrigin === undefined
        ? {}
        : { placementOrigin: planned.placementOrigin }),
      ...(planned.kind === 'decider'
        ? {
            outputOrigins: planned.outputOrigins,
            ...(planned.elseOutputOrigins === undefined
              ? {}
              : { elseOutputOrigins: planned.elseOutputOrigins }),
          }
        : {}),
      ...(planned.kind === 'constant' &&
      planned.configuration !== undefined &&
      producer.kind === 'constant'
        ? { config: { ...producer.config, configuration: planned.configuration } }
        : {}),
    } as CircuitProducerNode;
  });
}

function stableData(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableData).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableData(record[key])}`)
    .join(',')}}`;
}

function assertResolvedMapping(condition: boolean, detail: string): asserts condition {
  if (!condition) {
    throw runtimeFailure('RT1001', `Resolved circuit does not match the Direct Plan: ${detail}`);
  }
}

function validateSharedAttachmentSources(plan: DirectElaborationPlan): void {
  const declarations = new Map(plan.networks.map((declaration) => [declaration.name, declaration]));
  const transferredSources = new Set((plan.networkTransfers ?? []).map(({ source }) => source));
  for (const entity of plan.entities ?? []) {
    for (const attachment of entity.sharedConnectorAttachments ?? []) {
      const declaration = declarations.get(attachment.network);
      assertResolvedMapping(
        declaration !== undefined,
        `Entity ${entity.id} shared attachment references an unknown Network.`,
      );
      assertResolvedMapping(
        attachment.generation === (declaration.generation ?? 0),
        `Entity ${entity.id} shared attachment source generation differs from its Network declaration.`,
      );
      if (declaration.consumedAt !== undefined) {
        assertResolvedMapping(
          transferredSources.has(attachment.network),
          `Entity ${entity.id} shared attachment references a consumed source without a transfer.`,
        );
      }
    }
  }
}

function assertSamePhysicalRows<T extends { readonly id: string }>(
  expected: readonly T[],
  actual: readonly T[],
  label: string,
): void {
  const expectedById = new Map(expected.map((row) => [row.id, row]));
  const actualById = new Map(actual.map((row) => [row.id, row]));
  assertResolvedMapping(
    expectedById.size === expected.length && actualById.size === actual.length,
    `${label} IDs are not unique.`,
  );
  assertResolvedMapping(expectedById.size === actualById.size, `${label} ID set differs.`);
  for (const [id, row] of expectedById) {
    const candidate = actualById.get(id);
    assertResolvedMapping(candidate !== undefined, `${label} ${id} is missing.`);
    assertResolvedMapping(stableData(row) === stableData(candidate), `${label} ${id} differs.`);
  }
}

function validateResolvedEntityMapping(
  plan: DirectElaborationPlan,
  physicalEntities: readonly EntityPhysicalRecord[],
  networks: ReadonlyMap<string, NetworkHandle>,
  networkColors: ReadonlyMap<NetworkId, 'red' | 'green'>,
): void {
  const planEntities = plan.entities;
  assertResolvedMapping(Array.isArray(planEntities), 'plan Entity list is missing.');
  const plannedById = new Map(planEntities.map((entity) => [entity.id, entity]));
  const physicalById = new Map(physicalEntities.map((entity) => [entity.id, entity]));
  assertResolvedMapping(
    plannedById.size === planEntities.length && physicalById.size === physicalEntities.length,
    'Entity IDs are not unique.',
  );
  assertResolvedMapping(plannedById.size === physicalById.size, 'Entity ID set differs.');
  for (const [id, planned] of plannedById) {
    const physical = physicalById.get(id);
    assertResolvedMapping(physical !== undefined, `Entity ${id} is missing.`);
    assertResolvedMapping(
      planned.ordinal === physical.ordinal &&
        stableData(planned.profile) === stableData(physical.profile) &&
        stableData(planned.provenance) === stableData(physical.provenance) &&
        stableData(planned.placement) === stableData(physical.placement) &&
        stableData(planned.placementOrigin) === stableData(physical.placementOrigin),
      `Entity ${id} identity or provenance differs.`,
    );
    assertResolvedMapping(
      planned.connectorBindings.length +
        resolvedSharedConnectorAttachmentGroups(planned, networks).length ===
        physical.connectorBindings.length,
      `Entity ${id} connector count differs.`,
    );
    const physicalBindings = new Map(
      physical.connectorBindings.map((binding) => [
        stableData({
          endpoint: binding.endpoint,
          generation: binding.generation,
          direction: binding.direction,
          provenance: binding.provenance,
        }),
        binding,
      ]),
    );
    assertResolvedMapping(
      physicalBindings.size === physical.connectorBindings.length,
      `Entity ${id} has ambiguous physical connector bindings.`,
    );
    for (const binding of planned.connectorBindings) {
      const key = stableData({
        endpoint: binding.endpoint,
        generation: binding.generation,
        direction: binding.direction,
        provenance: binding.provenance,
      });
      const physicalBinding = physicalBindings.get(key);
      assertResolvedMapping(physicalBinding !== undefined, `Entity ${id} connector is missing.`);
      assertResolvedMapping(
        (binding.network === undefined) === (physicalBinding.network === undefined),
        `Entity ${id} connector Network presence differs.`,
      );
      if (binding.network !== undefined) {
        const handle = networks.get(binding.network);
        assertResolvedMapping(handle !== undefined, `Entity ${id} references an unknown Network.`);
        assertResolvedMapping(
          physicalBinding.network === handle.id,
          `Entity ${id} connector Network ID differs.`,
        );
      }
    }
    for (const { attachment, network: handle } of resolvedSharedConnectorAttachmentGroups(
      planned,
      networks,
    )) {
      const color = networkColors.get(handle.id);
      assertResolvedMapping(color !== undefined, `Entity ${id} Network color is missing.`);
      const matches = physical.connectorBindings.filter(
        (candidate) =>
          candidate.endpoint.connector === attachment.connector &&
          candidate.endpoint.color === color &&
          candidate.network === handle.id &&
          candidate.generation === attachment.generation &&
          candidate.direction === attachment.direction &&
          stableData(candidate.provenance) === stableData(attachment.provenance),
      );
      assertResolvedMapping(
        matches.length === 1,
        `Entity ${id} shared connector attachment is missing or ambiguous.`,
      );
    }
  }
}

/** Hydrates and validates a compiler-paired Direct Plan and physical circuit. */
export function executeResolvedDirectPlan(
  inputPlan: DirectElaborationPlan,
  inputResolvedCircuit: unknown,
  nativeDeciderAssets?: ReadonlyMap<string, NativeDeciderAssetReference>,
): ExecutedEntityDirectPlan {
  const nativeAssetContext = nativeDeciderAssetReplayContext(nativeDeciderAssets);
  const hydrated = hydrateResolvedCircuit(inputResolvedCircuit);
  assertResolvedMapping(
    hydrated.artifact.planFingerprint === resolvedCircuitPlanFingerprint(inputPlan),
    'plan fingerprint differs or the circuit is stale.',
  );
  validateSharedAttachmentSources(inputPlan);
  const planEntities = inputPlan.entities ?? [];
  assertResolvedMapping(
    planEntities.length > 0 === hydrated.ir.entities.length > 0,
    'Entity presence differs.',
  );
  assertResolvedMapping(
    stableData(inputPlan.context) === stableData(hydrated.ir.context),
    'replay context reference differs.',
  );
  assertResolvedMapping(
    stableData(inputPlan.copperWires ?? []) === stableData(hydrated.ir.copperWires ?? []),
    'copper wire collection differs between paired plan and resolved circuit.',
  );
  const resolvedCopperEntities = new Map(hydrated.ir.entities.map((entity) => [entity.id, entity]));
  for (const wire of hydrated.ir.copperWires ?? []) {
    for (const endpoint of [wire.from, wire.to]) {
      const entity = resolvedCopperEntities.get(endpoint.entityId);
      assertResolvedMapping(
        entity !== undefined,
        'copper wire references a missing physical Entity.',
      );
      assertResolvedMapping(
        entity.copperWireConnectorIds?.includes(endpoint.nativeWireConnectorId) === true,
        'physical Entity does not retain the copper endpoint capability.',
      );
    }
  }

  let declaredNetworks: ReadonlyMap<string, NetworkHandle> | undefined;
  const { copperWires: _pairedCopperWires, ...planWithoutCopperWires } = inputPlan;
  const replayPlan: DirectElaborationPlan = {
    ...planWithoutCopperWires,
    entities: planEntities,
    debugInstances: inputPlan.debugInstances ?? [],
  };
  const replay = executeDirectPlan(
    replayPlan,
    (networks) => {
      declaredNetworks = networks;
      return hydrated.ir.entities;
    },
    (networks, runtime) => {
      registerEntitySharedConnectorConstraints(planEntities, networks, runtime);
    },
    nativeAssetContext,
  );
  if (declaredNetworks === undefined) throw new Error('Resolved Network mapping was not created.');

  const producers = preserveEntityProducerMetadata(inputPlan, replay.circuit.ir.producers);
  assertSamePhysicalRows(replay.circuit.ir.networks, hydrated.ir.networks, 'Network');
  assertSamePhysicalRows(producers, hydrated.ir.producers, 'Producer');
  assertResolvedMapping(
    stableData(replay.circuit.ir.mandatoryCircuitWires ?? []) ===
      stableData(hydrated.ir.mandatoryCircuitWires ?? []),
    'mandatory circuit wire collection differs between paired plan and resolved circuit.',
  );
  validateResolvedEntityMapping(
    inputPlan,
    hydrated.ir.entities,
    declaredNetworks,
    new Map(hydrated.ir.networks.map(({ id, color }) => [id, color] as const)),
  );

  const graph: ElaborationGraph = Object.freeze({
    ...replay.circuit.graph,
    ...(hydrated.ir.context === undefined ? {} : { context: hydrated.ir.context }),
    networks: hydrated.ir.networks,
    producers: hydrated.ir.producers,
    entities: hydrated.ir.entities,
    ...(hydrated.ir.copperWires === undefined ? {} : { copperWires: hydrated.ir.copperWires }),
    ...(hydrated.ir.mandatoryCircuitWires === undefined
      ? {}
      : { mandatoryCircuitWires: hydrated.ir.mandatoryCircuitWires }),
  });
  const circuit: ElaboratedEntityCircuit = Object.freeze({
    ...replay.circuit,
    graph,
    ir: hydrated.ir,
    createSimulation(initial: readonly SimulationInitialValue[] = []) {
      return hydrated.createSimulation(
        initial.map(({ network, values }) => {
          if (!ownedNetworkHandles.has(network)) {
            throw runtimeFailure('RT2001', 'Foreign or invalid resolved Network handle.');
          }
          return { network: hydrated.network(network.id), values };
        }),
      );
    },
    createTestSession<Target = NetworkHandle>(mapTarget?: (target: Target) => NetworkHandle) {
      return createTestSessionFromNativeCircuitIr<Target>(hydrated.ir, (target) => {
        const network =
          mapTarget === undefined ? (target as unknown as NetworkHandle) : mapTarget(target);
        if (!ownedNetworkHandles.has(network)) {
          throw runtimeFailure('RT2001', 'Foreign or invalid resolved Network handle.');
        }
        return network.id;
      });
    },
  });

  const ownedNetworkHandles = new WeakSet<object>(
    [...declaredNetworks.values()].map((handle) => handle as object),
  );
  const ownedDebugNetworks = new WeakSet<object>(
    replay.debug.scopes.flatMap((scope) => scope.networks).map((entry) => entry as object),
  );
  const entityDebugEntries = new Map<EntityId, DebugEntityEntry>(
    replay.debug.scopes.flatMap(({ entities }) => entities).map((entry) => [entry.entityId, entry]),
  );
  const debugInstances = materializeEntityDebugInstances(
    inputPlan.debugInstances as readonly EntityPlanDebugInstance[] | undefined,
    replay.instances,
    entityDebugEntries,
  );
  const sessionObjects = new WeakMap<
    TestSession<DirectPlanTestTarget>,
    ReadonlyMap<EntityId | number, TestObjectHandle>
  >();
  const createTestSession = (): TestSession<DirectPlanTestTarget> => {
    const session = createTestSessionFromNativeCircuitIr<DirectPlanTestTarget>(
      hydrated.ir,
      (target) => {
        if (typeof target === 'object' && target !== null && 'planName' in target) {
          if (!ownedDebugNetworks.has(target)) {
            throw runtimeFailure('RT2001', 'Foreign or invalid debug Network target.');
          }
          const debugNetwork = target as DebugNetworkEntry;
          if (debugNetwork.moved) {
            throw runtimeFailure(
              'RT2012',
              `Cannot use moved debug Network: ${debugNetwork.planName}.`,
              debugNetwork.source,
            );
          }
          const handle = declaredNetworks!.get(debugNetwork.planName);
          if (handle === undefined || handle.id !== debugNetwork.id) {
            throw runtimeFailure('RT2001', 'Resolved debug Network mapping is invalid.');
          }
          return handle.id;
        }
        const network = target as unknown as NetworkHandle;
        if (!ownedNetworkHandles.has(network)) {
          throw runtimeFailure('RT2001', 'Foreign or invalid Network handle.');
        }
        return network.id;
      },
    );
    const handles = new Map<EntityId | number, TestObjectHandle>();
    for (const record of hydrated.ir.entities) {
      const handle = session.adaptObject(entityObjectAdapter, record);
      handles.set(record.id, handle);
      handles.set(record.ordinal, handle);
    }
    sessionObjects.set(session, handles);
    return session;
  };

  const instances = debugInstances;
  const execution: ExecutedEntityDirectPlan = Object.freeze({
    circuit,
    capabilityUses: replay.capabilityUses,
    debug: replay.debug,
    instances,
    createTestSession,
    instance(nameOrIndex: string | number) {
      if (typeof nameOrIndex === 'number') {
        if (!Number.isSafeInteger(nameOrIndex) || nameOrIndex < 1) {
          throw new RangeError('Debug instance index must be a positive safe integer.');
        }
        const instance = instances[nameOrIndex - 1];
        if (instance !== undefined) return instance;
        throw new DebugQueryError(
          'DBG1001',
          `No debug instance exists at index ${nameOrIndex}.`,
          instances.map(({ name }, index) => `${index + 1}: ${name}`),
        );
      }
      const matches = instances.filter(({ name }) => name === nameOrIndex);
      if (matches.length === 1) return matches[0]!;
      if (matches.length === 0) {
        throw new DebugQueryError(
          'DBG1001',
          `No debug instance is named ${JSON.stringify(nameOrIndex)}.`,
          instances.map(({ name }, index) => `${index + 1}: ${name}`),
        );
      }
      throw new DebugQueryError(
        'DBG1002',
        `Debug instance ${JSON.stringify(nameOrIndex)} is ambiguous.`,
        matches.map(({ $ }) => $.path.join(' / ')),
      );
    },
    network: replay.network,
    structure(scope = replay.debug.root) {
      return new DebugStructureExpectation(scope, circuit.graph);
    },
    entity(idOrOrdinal: EntityId | number) {
      const record = hydrated.ir.entities.find((entity) =>
        typeof idOrOrdinal === 'number'
          ? entity.ordinal === idOrOrdinal
          : entity.id === idOrOrdinal,
      );
      if (record === undefined) {
        throw runtimeFailure('RT3010', `Unknown physical Entity: ${idOrOrdinal}.`);
      }
      return record;
    },
    entityObject(session: TestSession<DirectPlanTestTarget>, idOrOrdinal: EntityId | number) {
      const handles = sessionObjects.get(session);
      if (handles === undefined) {
        throw runtimeFailure(
          'RT3010',
          'Entity object lookup requires a TestSession created by this execution.',
        );
      }
      const handle = handles.get(idOrOrdinal);
      if (handle === undefined) {
        throw runtimeFailure('RT3010', `Unknown physical Entity: ${idOrOrdinal}.`);
      }
      return handle;
    },
  });
  return execution;
}

export interface CanonicalDirectPlanExecutionResult extends DirectPlanExecutionResult {
  readonly resolvedCircuit?: ResolvedCircuit;
}

export interface CanonicalDirectPlanValidationResult {
  readonly value?: DirectElaborationPlan;
  readonly diagnostics: readonly Diagnostic[];
}

/** Validates the complete canonical plan, including Entity/profile associations when present. */
export function validateCanonicalDirectPlan(
  input: unknown,
  context?: TrustedEntityReplayContext,
): CanonicalDirectPlanValidationResult {
  const entityInput =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as { readonly entities?: unknown[] }).entities
      : undefined;
  const hasEntities = Array.isArray(entityInput) && entityInput.length > 0;
  const producerValidation = validateDirectPlanEnvelope(
    hasEntities ? { ...(input as object), debugInstances: [] } : input,
  );
  if (producerValidation.value === undefined) {
    return { diagnostics: producerValidation.diagnostics };
  }
  const producerPlan = producerValidation.value.plan;
  if (producerPlan.entities.length === 0) return { value: producerPlan, diagnostics: [] };
  if (context === undefined) {
    return {
      diagnostics: [
        {
          code: 'RT1001',
          severity: 'error',
          message: 'Entity-bearing canonical plans require a trusted replay context.',
        },
      ],
    };
  }
  const entityValidation = validateCanonicalEntityPlanData(input, context);
  return {
    ...(entityValidation.value === undefined ? {} : { value: entityValidation.value.plan }),
    diagnostics: entityValidation.diagnostics,
  };
}

function canonicalizeDirectExecution(
  plan: DirectElaborationPlan,
  execution: ExecutedDirectPlan,
  pairingPlan: DirectElaborationPlan = plan,
): CanonicalDirectPlanExecutionResult {
  const circuit = execution.circuit;
  const canonicalGraph = canonicalCircuitGraph(
    circuit.graph,
  ) as ExecutedDirectPlan['circuit']['graph'];
  const resolvedCircuit = canonicalResolvedCircuit(undefined, plan, circuit.ir) as ResolvedCircuit;
  const graph =
    circuit.graph.entities === circuit.ir.entities
      ? Object.freeze({ ...canonicalGraph, entities: resolvedCircuit.ir.entities })
      : canonicalGraph;
  const ir = resolvedCircuit.ir as ExecutedDirectPlan['circuit']['ir'];
  const canonicalExecution = Object.freeze({
    ...execution,
    circuit: Object.freeze({ ...circuit, graph, ir }),
  });
  registerExecutedDirectPlanPairing(canonicalExecution, pairingPlan);
  return {
    diagnostics: [],
    execution: canonicalExecution,
    resolvedCircuit,
  };
}

/** Validates and executes the canonical direct-plan contract. */
export function tryElaborateDirectPlan(
  input: unknown,
  context?: TrustedEntityReplayContext,
  nativeDeciderAssets?: ReadonlyMap<string, NativeDeciderAssetReference>,
): CanonicalDirectPlanExecutionResult {
  const nativeAssetContext = nativeDeciderAssetReplayContext(nativeDeciderAssets);
  const validation = validateCanonicalDirectPlan(input, context);
  if (validation.value === undefined) return { diagnostics: validation.diagnostics };
  const plan = validation.value;
  if (plan.entities.length === 0) {
    const result = tryExecuteProducerPlan(plan, nativeAssetContext);
    return result.execution === undefined
      ? { diagnostics: result.diagnostics }
      : canonicalizeDirectExecution(plan, result.execution, input as DirectElaborationPlan);
  }
  if (context === undefined) throw new Error('unreachable: Entity context was validated above.');
  const result = executeEntityPlan(plan, context, nativeAssetContext);
  return result.execution === undefined
    ? { diagnostics: result.diagnostics }
    : canonicalizeDirectExecution(plan, result.execution, input as DirectElaborationPlan);
}

export function elaborateDirectPlan(
  input: unknown,
  context: TrustedEntityReplayContext,
): ExecutedEntityDirectPlan;
export function elaborateDirectPlan(input: unknown, context?: undefined): ExecutedDirectPlan;
export function elaborateDirectPlan(
  input: unknown,
  context?: TrustedEntityReplayContext,
): ExecutedDirectPlan | ExecutedEntityDirectPlan {
  const result = tryElaborateDirectPlan(input, context);
  if (result.execution !== undefined) return result.execution;
  throw new RuntimeDiagnosticError(result.diagnostics[0]!);
}
