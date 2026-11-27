import { ColorConstraintError, solveCircuitColors } from '@comblang/compiler/color-solver';
import { producerInputNetworkIds } from '@comblang/compiler/producer-network-references';
import type {
  ArithmeticOperation,
  CircuitColor,
  CircuitProducerNode,
  DeciderProducerConfig,
  ElaborationGraph,
  LogicalArithmeticOutput,
  LogicalConditionLeft,
  LogicalConditionRight,
  LogicalDeciderCondition,
  LogicalDeciderOutputSignal,
  LogicalNetworkRef,
  NativeCircuitIr,
  Provenance,
  SelectorProducerConfig,
  EntityPlacement,
  PlacementOrigin,
} from '@comblang/compiler/ir';
import { constantConfigurationFromOutputs, SparseBus, type SignalId } from '@comblang/factorio';
import { registerPreparedDeciderIndex } from '../../simulator/src/decider.js';
import {
  ArithmeticCombinatorDevice,
  ArithmeticValueCombinatorDevice,
  ConstantCombinatorDevice,
  ConstantValueCombinatorDevice,
  DeciderCombinatorDevice,
  DeciderValueCombinatorDevice,
  SelectorCombinatorDevice,
  SelectorValueCombinatorDevice,
  SimulationKernel,
  TestSession,
  ValueSimulationKernel,
  type ArithmeticCombinatorConfig,
  type ArithmeticOperand,
  type DeciderCombinatorConfig,
  type DeciderCondition,
  type DeciderOutput,
  type ScalarOperand,
  type SelectorCombinatorConfig,
  type SynchronousDevice,
  type ValueSynchronousDevice,
} from '@comblang/simulator';
import {
  StableIdAllocator,
  type DeviceId,
  type Diagnostic,
  type NetworkId,
  type ProducerId,
  type SourceSpan,
} from '@comblang/shared';

export class RuntimeDiagnosticError extends Error {
  readonly diagnostic: Diagnostic;

  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message);
    this.name = 'RuntimeDiagnosticError';
    this.diagnostic = diagnostic;
  }
}

function runtimeFailure(
  code: string,
  message: string,
  span?: SourceSpan,
  related?: Diagnostic['related'],
): never {
  throw new RuntimeDiagnosticError({
    code,
    severity: 'error',
    message,
    ...(span === undefined ? {} : { span }),
    ...(related === undefined || related.length === 0 ? {} : { related }),
  });
}

function conditionUsesEach(condition: LogicalDeciderCondition): boolean {
  if (condition.kind === 'and' || condition.kind === 'or') {
    return condition.conditions.some(conditionUsesEach);
  }
  return condition.left.kind === 'wildcard' && condition.left.value === 'each';
}

function validateDeciderOutputModes(config: DeciderProducerConfig, span?: SourceSpan): void {
  const usesEach =
    config.orderedConditions?.some(({ comparison }) => conditionUsesEach(comparison)) ??
    conditionUsesEach(config.condition);
  const outputs = [...config.outputs, ...(config.elseOutputs ?? [])];
  for (const output of outputs) {
    if (output.signal.kind !== 'wildcard') continue;
    if (output.signal.value === 'each' && !usesEach) {
      runtimeFailure(
        'RT2027',
        'A Decider Each output requires a final condition set that uses Each.',
        span,
      );
    }
    if (output.signal.value === 'everything' && usesEach) {
      runtimeFailure(
        'RT2027',
        'A Decider Everything output is invalid when the final condition set uses Each.',
        span,
      );
    }
  }
}

export interface RuntimeNetworkOptions {
  readonly name?: string;
  readonly color?: CircuitColor;
  readonly source?: SourceSpan;
  readonly instancePath?: readonly string[];
  readonly expansionStack?: readonly string[];
}

export interface RuntimePairOptions {
  readonly source?: SourceSpan;
  readonly instancePath?: readonly string[];
  readonly expansionStack?: readonly string[];
}

export interface RuntimeProducerOptions {
  readonly source?: SourceSpan;
  readonly instancePath?: readonly string[];
  readonly expansionStack?: readonly string[];
  readonly placement?: EntityPlacement;
  readonly placementOrigin?: PlacementOrigin;
}

export interface RuntimeAttachmentTarget {
  readonly network: NetworkHandle;
  readonly source?: SourceSpan;
  readonly instancePath?: readonly string[];
  readonly expansionStack?: readonly string[];
}

export interface NetworkHandle {
  readonly kind: 'network';
  readonly id: NetworkId;
}

export type RuntimeNetworkRef =
  | { readonly refKind: 'single'; readonly network: NetworkHandle }
  | { readonly refKind: 'pair'; readonly networks: readonly [NetworkHandle, NetworkHandle] };

export interface ProducerHandle {
  readonly kind: 'producer';
  readonly id: ProducerId;
}

export type RuntimeArithmeticOperand =
  | { readonly kind: 'constant'; readonly value: number }
  | ({ readonly kind: 'signal'; readonly signal: SignalId } & RuntimeNetworkRef)
  | ({ readonly kind: 'each' } & RuntimeNetworkRef);

export interface RuntimeArithmeticConfig {
  readonly left: RuntimeArithmeticOperand;
  readonly operation: ArithmeticOperation;
  readonly right: RuntimeArithmeticOperand;
  readonly output: LogicalArithmeticOutput;
}

export type RuntimeScalarOperand =
  | { readonly kind: 'constant'; readonly value: number }
  | ({ readonly kind: 'signal'; readonly signal: SignalId } & RuntimeNetworkRef)
  | ({ readonly kind: 'wildcard'; readonly value: 'each' } & RuntimeNetworkRef);

export type RuntimeConditionLeft =
  | Extract<RuntimeScalarOperand, { kind: 'signal' }>
  | ({
      readonly kind: 'wildcard';
      readonly value: 'each' | 'anything' | 'everything';
    } & RuntimeNetworkRef);

export type RuntimeDeciderCondition =
  | {
      readonly kind: 'compare';
      readonly left: RuntimeConditionLeft;
      readonly comparator: '>' | '<' | '=' | '>=' | '<=' | '!=';
      readonly right: RuntimeScalarOperand;
    }
  | { readonly kind: 'and'; readonly conditions: readonly RuntimeDeciderCondition[] }
  | { readonly kind: 'or'; readonly conditions: readonly RuntimeDeciderCondition[] };

export type RuntimeDeciderOutput =
  | {
      readonly mode: 'copy';
      readonly signal: LogicalDeciderOutputSignal;
      readonly input?: RuntimeNetworkRef;
    }
  | {
      readonly mode: 'constant';
      readonly signal: LogicalDeciderOutputSignal;
      readonly value: number;
      readonly input?: RuntimeNetworkRef;
    };

export interface RuntimeDeciderConfig {
  readonly condition: RuntimeDeciderCondition;
  readonly orderedConditions?: readonly {
    readonly startsGroup: boolean;
    readonly comparison: Extract<RuntimeDeciderCondition, { readonly kind: 'compare' }>;
  }[];
  readonly outputs: readonly RuntimeDeciderOutput[];
  readonly elseOutputs?: readonly RuntimeDeciderOutput[];
}

export type RuntimeSelectorConfig =
  | {
      readonly operation: 'select';
      readonly input: RuntimeNetworkRef;
      readonly selectMax?: boolean;
      readonly index?: number | SignalId;
    }
  | {
      readonly operation: 'count';
      readonly input: RuntimeNetworkRef;
      readonly output: SignalId;
    };

export type RuntimeConstantConfig =
  | {
      readonly outputs: readonly { readonly signal: SignalId; readonly value: number }[];
      readonly configuration?: never;
    }
  | {
      readonly configuration: import('@comblang/factorio').ConstantConfiguration;
      readonly outputs?: never;
    };

export interface SimulationInitialValue {
  readonly network: NetworkHandle;
  readonly values: SparseBus;
}

export interface NativeCircuitSimulationInitialValue {
  readonly network: NetworkId;
  readonly values: SparseBus;
}

export interface ElaboratedCircuit {
  readonly graph: ElaborationGraph;
  readonly ir: NativeCircuitIr;
  createSimulation(initial?: readonly SimulationInitialValue[]): SimulationKernel;
  createTestSession<Target = NetworkHandle>(
    mapTarget?: (target: Target) => NetworkHandle,
  ): TestSession<Target>;
}

interface RuntimeProvenanceOptions {
  readonly source?: SourceSpan;
  readonly instancePath?: readonly string[];
  readonly expansionStack?: readonly string[];
}

function makeProvenance(options: RuntimeProvenanceOptions = {}): Provenance {
  return Object.freeze({
    ...(options.source === undefined ? {} : { source: options.source }),
    instancePath: Object.freeze([...(options.instancePath ?? [])]),
    expansionStack: Object.freeze([...(options.expansionStack ?? [])]),
  });
}

function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

type SimulatableNativeCircuitIr = Pick<NativeCircuitIr, 'networks' | 'producers'>;

/** Build private device configs as snapshots of the caller-owned IR. */
function simulationDevicesForIr(ir: SimulatableNativeCircuitIr): {
  readonly concrete: readonly SynchronousDevice[];
  readonly value: readonly ValueSynchronousDevice[];
} {
  const colors = new Map(ir.networks.map((network) => [network.id, network.color]));
  const selection = (value: LogicalNetworkRef) => {
    const result = { red: false, green: false };
    for (const network of value.refKind === 'single' ? [value.network] : value.networks)
      result[colors.get(network)!] = true;
    return result;
  };
  const inputNetworks = (producer: CircuitProducerNode) => {
    const result: { red?: NetworkId; green?: NetworkId } = {};
    for (const network of producerInputNetworkIds(producer)) result[colors.get(network)!] = network;
    return result;
  };
  const concrete: SynchronousDevice[] = [];
  const value: ValueSynchronousDevice[] = [];
  for (const producer of ir.producers) {
    if (producer.kind === 'arithmetic') {
      const operand = (value: typeof producer.config.left): ArithmeticOperand =>
        value.kind === 'constant' ? value : { ...value, networks: selection(value) };
      const combinator: ArithmeticCombinatorConfig = {
        left: operand(producer.config.left),
        operation: producer.config.operation,
        right: operand(producer.config.right),
        output: producer.config.output,
      };
      const config = {
        id: producer.id as unknown as DeviceId,
        inputNetworks: inputNetworks(producer),
        outputNetworks: producer.destinations,
        combinator,
      };
      concrete.push(new ArithmeticCombinatorDevice(config));
      value.push(new ArithmeticValueCombinatorDevice(config));
    } else if (producer.kind === 'constant') {
      const config = {
        id: producer.id as unknown as DeviceId,
        outputNetworks: producer.destinations,
        configuration:
          producer.config.configuration ??
          constantConfigurationFromOutputs(producer.config.outputs),
      };
      concrete.push(new ConstantCombinatorDevice(config));
      value.push(new ConstantValueCombinatorDevice(config));
    } else if (producer.kind === 'decider') {
      const stableSignal = (value: SignalId): SignalId => Object.freeze({ ...value });
      const scalar = (value: LogicalConditionRight): ScalarOperand => {
        if (value.kind === 'constant') return { kind: 'constant', value: value.value };
        if (value.kind === 'signal') {
          return {
            kind: 'signal',
            signal: stableSignal(value.signal),
            networks: selection(value),
          };
        }
        return { kind: 'wildcard', value: value.value, networks: selection(value) };
      };
      const condition = (value: LogicalDeciderCondition): DeciderCondition =>
        value.kind === 'and' || value.kind === 'or'
          ? { kind: value.kind, conditions: value.conditions.map(condition) }
          : {
              kind: 'compare',
              left:
                value.left.kind === 'signal'
                  ? {
                      kind: 'signal',
                      signal: stableSignal(value.left.signal),
                      networks: selection(value.left),
                    }
                  : { ...value.left, networks: selection(value.left) },
              comparator: value.comparator,
              right: scalar(value.right),
            };
      const orderedConditions = producer.config.orderedConditions?.map(
        ({ startsGroup, comparison }) => ({
          startsGroup,
          comparison: condition(comparison) as Extract<
            DeciderCondition,
            { readonly kind: 'compare' }
          >,
        }),
      );
      const outputSignal = (value: LogicalDeciderOutputSignal): DeciderOutput['signal'] =>
        value.kind === 'signal'
          ? { kind: 'signal', signal: stableSignal(value.signal) }
          : { ...value };
      const output = (value: DeciderProducerConfig['outputs'][number]): DeciderOutput =>
        value.mode === 'constant'
          ? {
              mode: 'constant',
              signal: outputSignal(value.signal),
              value: value.value,
              ...(value.input === undefined ? {} : { networks: selection(value.input) }),
            }
          : {
              mode: 'copy',
              signal: outputSignal(value.signal),
              ...(value.input === undefined ? {} : { networks: selection(value.input) }),
            };
      const combinator: DeciderCombinatorConfig = {
        condition:
          orderedConditions === undefined
            ? condition(producer.config.condition)
            : { kind: 'ordered', rows: orderedConditions },
        outputs: producer.config.outputs.map(output),
        ...(producer.config.elseOutputs === undefined
          ? {}
          : { elseOutputs: producer.config.elseOutputs.map(output) }),
      };
      registerPreparedDeciderIndex(combinator);
      const config = {
        id: producer.id as unknown as DeviceId,
        inputNetworks: inputNetworks(producer),
        outputNetworks: [...producer.destinations],
        combinator,
      };
      concrete.push(new DeciderCombinatorDevice(config));
      value.push(new DeciderValueCombinatorDevice(config));
    } else {
      const combinator: SelectorCombinatorConfig =
        producer.config.operation === 'select'
          ? {
              operation: 'select',
              selectMax: producer.config.selectMax,
              index: producer.config.index,
            }
          : { operation: 'count', output: producer.config.output };
      const config = {
        id: producer.id as unknown as DeviceId,
        inputNetworks: inputNetworks(producer),
        outputNetworks: producer.destinations,
        combinator,
      };
      concrete.push(new SelectorCombinatorDevice(config));
      value.push(new SelectorValueCombinatorDevice(config));
    }
  }
  return { concrete, value };
}

export function createSimulationFromNativeCircuitIr(
  ir: SimulatableNativeCircuitIr,
  initial: readonly NativeCircuitSimulationInitialValue[] = [],
): SimulationKernel {
  const networkIds = new Set(ir.networks.map((network) => network.id));
  for (const value of initial) {
    if (!networkIds.has(value.network)) {
      runtimeFailure('RT1005', `Unknown Network: ${value.network}.`);
    }
  }
  const kernel = new SimulationKernel();
  for (const device of simulationDevicesForIr(ir).concrete) kernel.addDevice(device);
  for (const value of initial) kernel.setInitialNetwork(value.network, value.values);
  return kernel;
}

/** Creates a fresh test session that evaluates the supplied canonical IR. */
export function createTestSessionFromNativeCircuitIr<Target>(
  ir: NativeCircuitIr,
  resolveNetwork: (target: Target) => NetworkId,
): TestSession<Target> {
  const networkIds = new Set(ir.networks.map(({ id }) => id));
  const kernel = new ValueSimulationKernel();
  for (const device of simulationDevicesForIr(ir).value) kernel.addDevice(device);
  return new TestSession(kernel, {
    resolveNetwork(target) {
      const id = resolveNetwork(target);
      if (!networkIds.has(id)) runtimeFailure('RT1005', `Unknown Network: ${id}.`);
      return id;
    },
  });
}

export class DslRuntime {
  readonly #networkIds = new StableIdAllocator('network');
  readonly #producerIds = new StableIdAllocator('producer');
  readonly #networks = new Map<NetworkId, ElaborationGraph['networks'][number]>();
  readonly #producers = new Map<ProducerId, CircuitProducerNode>();
  readonly #attachments = new Map<
    ProducerId,
    readonly { readonly network: NetworkId; readonly provenance: Provenance }[]
  >();
  readonly #pairConstraints: {
    readonly left: NetworkId;
    readonly right: NetworkId;
    readonly source?: SourceSpan;
  }[] = [];
  readonly #connectorConstraints: {
    readonly networks: readonly NetworkId[];
    readonly label: string;
    readonly source?: SourceSpan;
  }[] = [];
  readonly #networkHandles = new WeakSet<object>();
  readonly #producerHandles = new WeakSet<object>();

  network(options: RuntimeNetworkOptions = {}): NetworkHandle {
    const id = this.#networkIds.allocate() as unknown as NetworkId;
    const provenance = makeProvenance(options);
    this.#networks.set(
      id,
      Object.freeze({
        id,
        ...(options.name === undefined ? {} : { name: options.name }),
        ...(options.color === undefined ? {} : { fixedColor: options.color }),
        provenance,
      }),
    );
    const handle = Object.freeze({ kind: 'network' as const, id });
    this.#networkHandles.add(handle);
    return handle;
  }

  pair(first: NetworkHandle, second: NetworkHandle, options: RuntimePairOptions = {}): void {
    const left = this.#networkId(first);
    const right = this.#networkId(second);
    if (left === right) {
      runtimeFailure(
        'RT2020',
        'pair(a, b) requires two distinct logical Networks.',
        options.source,
      );
    }
    const leftNetwork = this.#networks.get(left)!;
    const rightNetwork = this.#networks.get(right)!;
    if (
      leftNetwork.fixedColor !== undefined &&
      leftNetwork.fixedColor === rightNetwork.fixedColor
    ) {
      runtimeFailure(
        'RT2010',
        `pair(a, b) requires opposite wire colors, but both Networks are fixed ${leftNetwork.fixedColor}.`,
        options.source,
        [leftNetwork, rightNetwork].flatMap((network) =>
          network.provenance.source === undefined
            ? []
            : [
                {
                  message: `Network ${network.name ?? network.id} is declared here.`,
                  span: network.provenance.source,
                },
              ],
        ),
      );
    }
    this.#pairConstraints.push({
      left,
      right,
      ...(options.source === undefined ? {} : { source: options.source }),
    });
  }

  /** Registers a physical connector's logical Networks with the existing color solver. */
  constrainConnectorNetworks(
    networks: readonly NetworkHandle[],
    label: string,
    source?: SourceSpan,
  ): void {
    if (typeof label !== 'string' || label.length === 0) {
      runtimeFailure('RT1001', 'Connector constraint label must be a non-empty string.', source);
    }
    this.#connectorConstraints.push({
      networks: Object.freeze(unique(networks.map((network) => this.#networkId(network)))),
      label,
      ...(source === undefined ? {} : { source }),
    });
  }

  arithmetic(
    config: RuntimeArithmeticConfig,
    options: RuntimeProducerOptions = {},
  ): ProducerHandle {
    const id = this.#producerIds.allocate() as unknown as ProducerId;
    const node: CircuitProducerNode = Object.freeze({
      id,
      kind: 'arithmetic',
      config: Object.freeze({
        left: this.#lowerArithmeticOperand(config.left),
        operation: config.operation,
        right: this.#lowerArithmeticOperand(config.right),
        output: config.output,
      }),
      destinations: Object.freeze([]),
      provenance: makeProvenance(options),
      ...(options.placement === undefined ? {} : { placement: options.placement }),
      ...(options.placementOrigin === undefined
        ? {}
        : { placementOrigin: options.placementOrigin }),
    });
    this.#producers.set(id, node);
    return this.#makeProducerHandle(id);
  }

  constant(config: RuntimeConstantConfig, options: RuntimeProducerOptions = {}): ProducerHandle {
    const id = this.#producerIds.allocate() as unknown as ProducerId;
    const constantConfig =
      config.configuration === undefined
        ? {
            outputs: Object.freeze(config.outputs.map((output) => Object.freeze({ ...output }))),
          }
        : { configuration: config.configuration };
    const node: CircuitProducerNode = Object.freeze({
      id,
      kind: 'constant',
      config: Object.freeze(constantConfig),
      destinations: Object.freeze([]),
      provenance: makeProvenance(options),
      ...(options.placement === undefined ? {} : { placement: options.placement }),
      ...(options.placementOrigin === undefined
        ? {}
        : { placementOrigin: options.placementOrigin }),
    });
    this.#producers.set(id, node);
    return this.#makeProducerHandle(id);
  }

  decider(config: RuntimeDeciderConfig, options: RuntimeProducerOptions = {}): ProducerHandle {
    const lowered: DeciderProducerConfig = Object.freeze({
      condition: this.#lowerCondition(config.condition, options.source),
      ...(config.orderedConditions === undefined
        ? {}
        : {
            orderedConditions: Object.freeze(
              config.orderedConditions.map(({ startsGroup, comparison }) =>
                Object.freeze({
                  startsGroup,
                  comparison: this.#lowerCondition(comparison, options.source) as Extract<
                    LogicalDeciderCondition,
                    { readonly kind: 'compare' }
                  >,
                }),
              ),
            ),
          }),
      outputs: Object.freeze(config.outputs.map((output) => this.#lowerOutput(output))),
      ...(config.elseOutputs === undefined
        ? {}
        : {
            elseOutputs: Object.freeze(
              config.elseOutputs.map((output) => this.#lowerOutput(output)),
            ),
          }),
    });
    validateDeciderOutputModes(lowered, options.source);
    const id = this.#producerIds.allocate() as unknown as ProducerId;
    const node: CircuitProducerNode = Object.freeze({
      id,
      kind: 'decider',
      config: lowered,
      destinations: Object.freeze([]),
      provenance: makeProvenance(options),
      ...(options.placement === undefined ? {} : { placement: options.placement }),
      ...(options.placementOrigin === undefined
        ? {}
        : { placementOrigin: options.placementOrigin }),
    });
    this.#producers.set(id, node);
    return this.#makeProducerHandle(id);
  }

  selector(config: RuntimeSelectorConfig, options: RuntimeProducerOptions = {}): ProducerHandle {
    const lowered: SelectorProducerConfig =
      config.operation === 'select'
        ? {
            operation: 'select',
            input: this.#lowerNetworkRef(config.input),
            selectMax: config.selectMax ?? true,
            index: config.index ?? 0,
          }
        : {
            operation: 'count',
            input: this.#lowerNetworkRef(config.input),
            output: config.output,
          };
    const id = this.#producerIds.allocate() as unknown as ProducerId;
    const node: CircuitProducerNode = Object.freeze({
      id,
      kind: 'selector',
      config: Object.freeze(lowered),
      destinations: Object.freeze([]),
      provenance: makeProvenance(options),
      ...(options.placement === undefined ? {} : { placement: options.placement }),
      ...(options.placementOrigin === undefined
        ? {}
        : { placementOrigin: options.placementOrigin }),
    });
    this.#producers.set(id, node);
    return this.#makeProducerHandle(id);
  }

  attach(
    producer: ProducerHandle,
    ...destinations: readonly (NetworkHandle | RuntimeAttachmentTarget)[]
  ): void {
    this.#assertProducer(producer);
    const previous = this.#producers.get(producer.id);
    if (previous === undefined) {
      runtimeFailure('RT2002', `Unknown producer: ${producer.id}.`);
    }
    if (destinations.length === 0) {
      runtimeFailure(
        'RT2003',
        'attach requires at least one destination.',
        previous.provenance.source,
      );
    }
    const targets = destinations.map((destination) =>
      this.#networkHandles.has(destination)
        ? { network: this.#networkId(destination as NetworkHandle) }
        : {
            network: this.#networkId((destination as RuntimeAttachmentTarget).network),
            ...((destination as RuntimeAttachmentTarget).source === undefined
              ? {}
              : { source: (destination as RuntimeAttachmentTarget).source }),
            ...((destination as RuntimeAttachmentTarget).instancePath === undefined
              ? {}
              : { instancePath: (destination as RuntimeAttachmentTarget).instancePath }),
            ...((destination as RuntimeAttachmentTarget).expansionStack === undefined
              ? {}
              : { expansionStack: (destination as RuntimeAttachmentTarget).expansionStack }),
          },
    );
    const ids = targets.map(({ network }) => network);
    const attachmentSource =
      targets.find((target) => target.source !== undefined)?.source ?? previous.provenance.source;
    if (unique(ids).length !== ids.length) {
      runtimeFailure('RT2004', 'Duplicate attachment destination.', attachmentSource);
    }
    if (ids.length > 2) {
      runtimeFailure(
        'RT2005',
        'One Factorio output connector can attach to at most two logical networks.',
        attachmentSource,
      );
    }
    if (previous.destinations.length !== 0) {
      runtimeFailure(
        'RT2006',
        `Producer ${producer.id} is already attached.`,
        previous.provenance.source,
      );
    }
    this.#producers.set(
      producer.id,
      Object.freeze({ ...previous, destinations: Object.freeze(ids) }),
    );
    this.#attachments.set(
      producer.id,
      Object.freeze(
        targets.map((target) =>
          Object.freeze({
            network: target.network,
            provenance:
              target.source === undefined &&
              target.instancePath === undefined &&
              target.expansionStack === undefined
                ? previous.provenance
                : makeProvenance(target),
          }),
        ),
      ),
    );
  }

  elaborate(): ElaboratedCircuit {
    const producers = [...this.#producers.values()];
    for (const producer of producers) {
      if (producer.destinations.length === 0) {
        runtimeFailure(
          'RT2007',
          `Producer ${producer.id} has no output attachment.`,
          producer.provenance.source,
        );
      }
    }
    const colors = this.#solveColors(producers);
    const networks = [...this.#networks.values()];
    const graph: ElaborationGraph = Object.freeze({
      format: 'comblang-eg',
      networks: Object.freeze(networks),
      producers: Object.freeze(producers),
      entities: [],
      attachments: Object.freeze(
        producers.flatMap((producer) =>
          (this.#attachments.get(producer.id) ?? []).map((attachment) =>
            Object.freeze({ producer: producer.id, ...attachment }),
          ),
        ),
      ),
    });
    const ir: NativeCircuitIr = Object.freeze({
      format: 'comblang-ncir',
      networks: Object.freeze(
        networks.map((network) => Object.freeze({ ...network, color: colors.get(network.id)! })),
      ),
      producers: graph.producers,
      entities: [],
    });
    return Object.freeze({
      graph,
      ir,
      createSimulation: (initial: readonly SimulationInitialValue[] = []) =>
        this.#createSimulation(ir, initial),
      createTestSession: <Target = NetworkHandle>(mapTarget?: (target: Target) => NetworkHandle) =>
        new TestSession<Target>(this.#createValueSimulation(ir), {
          resolveNetwork: (target) =>
            this.#networkId(
              mapTarget === undefined ? (target as unknown as NetworkHandle) : mapTarget(target),
            ),
        }),
    });
  }

  #makeProducerHandle(id: ProducerId): ProducerHandle {
    const handle = Object.freeze({ kind: 'producer' as const, id });
    this.#producerHandles.add(handle);
    return handle;
  }

  #assertProducer(handle: ProducerHandle): void {
    if (!this.#producerHandles.has(handle)) {
      runtimeFailure('RT2002', 'Foreign or invalid producer handle.');
    }
  }

  #networkId(handle: NetworkHandle): NetworkId {
    if (!this.#networkHandles.has(handle)) {
      runtimeFailure('RT2001', 'Foreign or invalid network handle.');
    }
    return handle.id;
  }

  #lowerNetworkRef(reference: RuntimeNetworkRef) {
    return reference.refKind === 'single'
      ? ({ refKind: 'single' as const, network: this.#networkId(reference.network) } as const)
      : ({
          refKind: 'pair' as const,
          networks: reference.networks.map((network) => this.#networkId(network)) as [
            NetworkId,
            NetworkId,
          ],
        } as const);
  }

  #lowerArithmeticOperand(operand: RuntimeArithmeticOperand) {
    if (operand.kind === 'constant') return operand;
    const reference = this.#lowerNetworkRef(operand);
    return operand.kind === 'signal'
      ? Object.freeze({ kind: 'signal' as const, signal: operand.signal, ...reference })
      : Object.freeze({ kind: 'each' as const, ...reference });
  }

  #lowerScalar(operand: RuntimeScalarOperand) {
    if (operand.kind === 'constant') return operand;
    if (operand.kind === 'wildcard') {
      return Object.freeze({
        kind: 'wildcard' as const,
        value: 'each' as const,
        ...this.#lowerNetworkRef(operand),
      });
    }
    return Object.freeze({
      kind: 'signal' as const,
      signal: operand.signal,
      ...this.#lowerNetworkRef(operand),
    });
  }

  #lowerCondition(
    condition: RuntimeDeciderCondition,
    source?: SourceSpan,
  ): LogicalDeciderCondition {
    if (condition.kind === 'and' || condition.kind === 'or') {
      if (condition.conditions.length === 0) {
        runtimeFailure('RT2008', `A ${condition.kind} group cannot be empty.`, source);
      }
      return Object.freeze({
        kind: condition.kind,
        conditions: Object.freeze(
          condition.conditions.map((child) => this.#lowerCondition(child, source)),
        ),
      });
    }
    const left: LogicalConditionLeft =
      condition.left.kind === 'signal'
        ? Object.freeze({
            kind: 'signal' as const,
            signal: condition.left.signal,
            ...this.#lowerNetworkRef(condition.left),
          })
        : Object.freeze({
            kind: 'wildcard' as const,
            value: condition.left.value,
            ...this.#lowerNetworkRef(condition.left),
          });
    return Object.freeze({
      kind: 'compare',
      left,
      comparator: condition.comparator,
      right: this.#lowerScalar(condition.right),
    });
  }

  #lowerOutput(output: RuntimeDeciderOutput): DeciderProducerConfig['outputs'][number] {
    return output.mode === 'constant'
      ? Object.freeze({
          mode: 'constant' as const,
          signal: output.signal,
          value: output.value,
          ...(output.input === undefined ? {} : { input: this.#lowerNetworkRef(output.input) }),
        })
      : Object.freeze({
          mode: 'copy' as const,
          signal: output.signal,
          ...(output.input === undefined ? {} : { input: this.#lowerNetworkRef(output.input) }),
        });
  }

  #solveColors(producers: readonly CircuitProducerNode[]): Map<NetworkId, CircuitColor> {
    const constraints: {
      left: NetworkId;
      right: NetworkId;
      relation: 'different';
      reason: string;
      source?: SourceSpan;
    }[] = [];
    for (const pair of this.#pairConstraints) {
      constraints.push({
        left: pair.left,
        right: pair.right,
        relation: 'different',
        reason: 'pair(a, b) uses both wire colors',
        ...(pair.source === undefined ? {} : { source: pair.source }),
      });
    }
    const constrainConnector = (ids: readonly NetworkId[], label: string, source?: SourceSpan) => {
      if (ids.length > 2) {
        runtimeFailure(
          'RT2009',
          `${label} needs ${ids.length} logical networks on two wires.`,
          source,
        );
      }
      if (ids.length === 2) {
        constraints.push({
          left: ids[0]!,
          right: ids[1]!,
          relation: 'different',
          reason: `${label} uses both wire colors`,
          ...(source === undefined ? {} : { source }),
        });
      }
    };
    for (const producer of producers) {
      constrainConnector(
        producerInputNetworkIds(producer),
        `Input of ${producer.id}`,
        producer.provenance.source,
      );
      constrainConnector(
        producer.destinations,
        `Output of ${producer.id}`,
        producer.provenance.source,
      );
    }
    for (const constraint of this.#connectorConstraints) {
      constrainConnector(constraint.networks, constraint.label, constraint.source);
    }

    try {
      return solveCircuitColors(
        [...this.#networks.keys()],
        constraints,
        [...this.#networks.values()].flatMap((network) =>
          network.fixedColor === undefined
            ? []
            : [
                {
                  id: network.id,
                  color: network.fixedColor,
                  reason: `Network ${network.name ?? network.id} has a fixed color`,
                },
              ],
        ),
      );
    } catch (error) {
      if (!(error instanceof ColorConstraintError)) throw error;
      const constraint = error.constraint as
        | { readonly id: NetworkId }
        | {
            readonly left: NetworkId;
            readonly right: NetworkId;
            readonly source?: SourceSpan;
          };
      const ids = 'id' in constraint ? [constraint.id] : [constraint.left, constraint.right];
      const origins = unique(ids).flatMap((id) => {
        const network = this.#networks.get(id);
        const span = network?.provenance.source;
        return network === undefined || span === undefined ? [] : [{ network, span }];
      });
      const constraintSource = 'source' in constraint ? constraint.source : undefined;
      const primary = constraintSource ?? origins[0]?.span;
      const related = origins
        .slice(constraintSource === undefined ? 1 : 0)
        .map(({ network, span }) => ({
          message: `Conflicting Network ${network.name ?? network.id} is declared here.`,
          span,
        }));
      runtimeFailure('RT2010', error.message, primary, related);
    }
  }

  #createSimulation(
    ir: NativeCircuitIr,
    initial: readonly SimulationInitialValue[],
  ): SimulationKernel {
    return createSimulationFromNativeCircuitIr(
      ir,
      initial.map((value) => ({ network: this.#networkId(value.network), values: value.values })),
    );
  }

  #createValueSimulation(ir: NativeCircuitIr): ValueSimulationKernel {
    const kernel = new ValueSimulationKernel();
    for (const device of simulationDevicesForIr(ir).value) kernel.addDevice(device);
    return kernel;
  }
}
