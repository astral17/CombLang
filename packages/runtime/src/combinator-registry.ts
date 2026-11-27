import { sameSignal, type ConstantConfiguration, type SignalId } from '@comblang/factorio';
import type {
  DirectPlanProducer,
  PlanDeciderCondition,
  PlanArithmeticOperand,
  PlanAttachment,
  PlanNetworkRef,
  DirectPlanDeciderAssetReference,
} from '@comblang/compiler/direct-plan-schema';
import type { LogicalArithmeticOutput, SelectorProducerConfig } from '../../compiler/src/ir.js';
import {
  canonicalBlueprintParameterHandle,
  sameBlueprintSignalParameterUse,
} from '../../compiler/src/blueprint-parameters.js';
import type {
  ArithmeticTemplateOperand,
  ArithmeticTemplateOutput,
} from '../../compiler/src/arithmetic-configuration-template.js';
import type { BlueprintSignalParameterValue } from '../../compiler/src/blueprint-parameters.js';
import type { DeciderTemplateCondition } from '../../compiler/src/decider-configuration-template.js';
import type { SourceSpan } from '@comblang/shared';

import { ElaborationExecutionError } from './elaboration-errors.js';
import { bindCombinatorOutputSelection } from './combinator-output-policy.js';
import type {
  CombinatorDescriptor,
  CombinatorValue,
  NetworkValue,
  PendingArithmeticOperand,
  PendingDeciderCondition,
} from './elaboration-values.js';

type ArithmeticInstallationConfiguration = Pick<
  Extract<DirectPlanProducer, { readonly kind: 'arithmetic' }>,
  'left' | 'operation' | 'right' | 'output'
>;

export interface OutputLaneState {
  network: NetworkValue;
  readonly attachment: PlanAttachment;
}

export interface OutputPortState {
  readonly primary: OutputLaneState;
  secondary?: OutputLaneState;
}

export interface CombinatorOutputBinding {
  readonly output: CombinatorOutputSelection;
  readonly source: SourceSpan;
}

export type CombinatorOutputSelection =
  | LogicalArithmeticOutput
  | { readonly kind: 'signal-parameter'; readonly parameter: BlueprintSignalParameterValue };

function sameArithmeticOutput(
  left: LogicalArithmeticOutput,
  right: LogicalArithmeticOutput,
): boolean {
  if (left.kind === 'each') return right.kind === 'each';
  return right.kind === 'signal' && sameSignal(left.signal, right.signal);
}

function sameOutputSelection(
  left: CombinatorOutputSelection,
  right: CombinatorOutputSelection,
): boolean {
  if (left.kind === 'signal-parameter' || right.kind === 'signal-parameter') {
    return (
      left.kind === 'signal-parameter' &&
      right.kind === 'signal-parameter' &&
      sameBlueprintSignalParameterUse(left.parameter, right.parameter)
    );
  }
  return sameArithmeticOutput(left, right);
}

function reapplyOutputBinding(
  descriptor: CombinatorDescriptor,
  binding: CombinatorOutputBinding,
  source: SourceSpan,
): CombinatorDescriptor {
  if (binding.output.kind === 'signal-parameter') {
    if (descriptor.kind !== 'arithmetic') {
      throw new Error('A Signal parameter output binding requires Arithmetic.');
    }
    return descriptor;
  }
  return bindCombinatorOutputSelection(descriptor, binding.output, source);
}

/** Mutable execution state for one physical combinator. */
export interface CombinatorRuntimeState {
  readonly identity: object;
  descriptor: CombinatorDescriptor;
  readonly outputPort: OutputPortState;
  readonly debugCaptureIds: string[];
  outputBinding?: CombinatorOutputBinding;
  outputUsed: boolean;
  nativeAssetReference?: DirectPlanDeciderAssetReference;
}

export interface CombinatorCapture {
  readonly captureId: string;
}

export interface CombinatorRegistrySnapshot {
  readonly captureOrdinal: number;
  readonly states: ReadonlyMap<
    object,
    {
      readonly descriptor: CombinatorDescriptor;
      readonly primary: OutputLaneState;
      readonly secondary?: OutputLaneState;
      readonly outputBinding?: CombinatorOutputBinding;
      readonly debugCaptureIds: readonly string[];
      readonly outputUsed: boolean;
      readonly nativeAssetReference?: DirectPlanDeciderAssetReference;
    }
  >;
}

/** Owns physical combinator identity independently from either output Network lane. */
export class CombinatorRegistry {
  readonly #states = new Map<object, CombinatorRuntimeState>();
  #captureOrdinal = 0;

  register(
    value: CombinatorValue,
    descriptor: CombinatorDescriptor,
    primary: NetworkValue,
    attachment: PlanAttachment,
  ): CombinatorRuntimeState {
    if (this.#states.has(value.identity)) {
      throw new Error('Physical combinator identity was registered twice.');
    }
    const state: CombinatorRuntimeState = {
      identity: value.identity,
      descriptor,
      outputPort: { primary: { network: primary, attachment } },
      debugCaptureIds: [],
      outputUsed: false,
    };
    this.#states.set(value.identity, state);
    return state;
  }

  stateFor(value: CombinatorValue): CombinatorRuntimeState {
    const state = this.#states.get(value.identity);
    if (state === undefined) throw new Error('Unknown physical combinator handle.');
    return state;
  }

  states(): readonly CombinatorRuntimeState[] {
    return [...this.#states.values()];
  }

  snapshot(): CombinatorRegistrySnapshot {
    return {
      captureOrdinal: this.#captureOrdinal,
      states: new Map(
        [...this.#states.entries()].map(([identity, state]) => [
          identity,
          {
            descriptor: state.descriptor,
            primary: { ...state.outputPort.primary },
            ...(state.outputPort.secondary === undefined
              ? {}
              : { secondary: { ...state.outputPort.secondary } }),
            ...(state.outputBinding === undefined ? {} : { outputBinding: state.outputBinding }),
            debugCaptureIds: [...state.debugCaptureIds],
            outputUsed: state.outputUsed,
            ...(state.nativeAssetReference === undefined
              ? {}
              : { nativeAssetReference: state.nativeAssetReference }),
          },
        ]),
      ),
    };
  }

  restore(snapshot: CombinatorRegistrySnapshot): void {
    this.#captureOrdinal = snapshot.captureOrdinal;
    this.#states.clear();
    for (const [identity, saved] of snapshot.states) {
      this.#states.set(identity, {
        identity,
        descriptor: saved.descriptor,
        outputPort: {
          primary: { ...saved.primary },
          ...(saved.secondary === undefined ? {} : { secondary: { ...saved.secondary } }),
        },
        debugCaptureIds: [...saved.debugCaptureIds],
        ...(saved.outputBinding === undefined ? {} : { outputBinding: saved.outputBinding }),
        outputUsed: saved.outputUsed,
        ...(saved.nativeAssetReference === undefined
          ? {}
          : { nativeAssetReference: saved.nativeAssetReference }),
      });
    }
  }

  primary(value: CombinatorValue): NetworkValue {
    return this.stateFor(value).outputPort.primary.network;
  }

  secondary(value: CombinatorValue): NetworkValue | undefined {
    return this.stateFor(value).outputPort.secondary?.network;
  }

  setPrimary(value: CombinatorValue, network: NetworkValue): void {
    this.stateFor(value).outputPort.primary.network = network;
  }

  setSecondary(value: CombinatorValue, network: NetworkValue): void {
    const lane = this.stateFor(value).outputPort.secondary;
    if (lane === undefined) throw new Error('Cannot update a missing secondary output lane.');
    lane.network = network;
  }

  addSecondary(
    value: CombinatorValue,
    network: NetworkValue,
    attachment: PlanAttachment,
  ): NetworkValue {
    const state = this.stateFor(value);
    state.outputPort.secondary ??= { network, attachment };
    return state.outputPort.secondary.network;
  }

  update(
    value: CombinatorValue,
    descriptor: CombinatorDescriptor,
    source = descriptor.source,
  ): void {
    const state = this.stateFor(value);
    if (descriptor.kind !== state.descriptor.kind) {
      throw new Error('A physical combinator cannot change its native kind.');
    }
    const currentPending = isPendingCombinatorDescriptor(state.descriptor)
      ? state.descriptor
      : undefined;
    const nextPending = isPendingCombinatorDescriptor(descriptor) ? descriptor : undefined;
    if ((currentPending === undefined) !== (nextPending === undefined)) {
      throw new Error('A pending combinator can only become concrete through installation.');
    }
    if (currentPending !== undefined && nextPending !== undefined) {
      if (
        currentPending.kind !== nextPending.kind ||
        nextPending.pendingConfiguration !== currentPending.pendingConfiguration
      ) {
        throw new Error('A pending combinator cannot replace its prepared configuration template.');
      }
      if (
        currentPending.kind === 'selector' &&
        (hasConcreteSelectorConfiguration(currentPending) ||
          hasConcreteSelectorConfiguration(nextPending))
      ) {
        throw new Error(
          'A pending Selector cannot contain a concrete index or output before installation.',
        );
      }
      if (currentPending.kind === 'arithmetic') {
        if (
          hasConcreteArithmeticOutput(currentPending) ||
          hasConcreteArithmeticOutput(nextPending)
        ) {
          throw new Error(
            'A pending Arithmetic cannot contain a concrete output before installation.',
          );
        }
        if (
          nextPending.kind !== 'arithmetic' ||
          hasConcreteArithmeticOperands(currentPending) ||
          hasConcreteArithmeticOperands(nextPending)
        ) {
          throw new Error('A pending Arithmetic cannot contain concrete Arithmetic operands.');
        }
        if (
          currentPending.operation !== nextPending.operation ||
          !sameArithmeticOperandTopology(currentPending.left, nextPending.left) ||
          !sameArithmeticOperandTopology(currentPending.right, nextPending.right)
        ) {
          throw new Error('A pending Arithmetic cannot change its operation or operand topology.');
        }
      }
      if (
        currentPending.kind === 'decider' &&
        (nextPending.kind !== 'decider' ||
          !samePendingDeciderTopology(currentPending.condition, nextPending.condition))
      ) {
        throw new Error('A pending Decider cannot change its condition topology.');
      }
      if (
        currentPending.kind === 'selector' &&
        (nextPending.kind !== 'selector' ||
          nextPending.operation !== currentPending.operation ||
          !sameNetworkRef(nextPending.input, currentPending.input) ||
          (currentPending.operation === 'select' &&
            (nextPending.operation !== 'select' ||
              nextPending.selectMax !== currentPending.selectMax)))
      ) {
        throw new Error(
          'A pending Selector cannot change its operation or registered input topology.',
        );
      }
    }
    const rebound =
      state.outputBinding === undefined
        ? descriptor
        : reapplyOutputBinding(descriptor, state.outputBinding, source);
    state.descriptor = rebound;
  }

  deferPendingDecider(
    value: CombinatorValue,
    descriptor: Extract<CombinatorDescriptor, { readonly kind: 'decider' }>,
  ): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'decider' || descriptor.kind !== 'decider') {
      throw new Error('Only a Decider can be deferred for parameter resolution.');
    }
    if (isPendingCombinatorDescriptor(state.descriptor)) {
      throw new Error('A pending Decider cannot be deferred a second time.');
    }
    if (!isPendingCombinatorDescriptor(descriptor)) {
      throw new Error('Deferred Decider state must retain its configuration template.');
    }
    state.descriptor =
      state.outputBinding === undefined
        ? descriptor
        : reapplyOutputBinding(descriptor, state.outputBinding, state.outputBinding.source);
  }

  installPendingConstant(value: CombinatorValue, configuration: ConstantConfiguration): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'constant') {
      throw new Error('Only a pending Constant can receive a Constant configuration.');
    }
    if (!isPendingCombinatorDescriptor(state.descriptor)) {
      throw new Error('The Constant configuration was already installed.');
    }
    const {
      pendingConfiguration: _pendingConfiguration,
      configuration: _configuration,
      ...descriptor
    } = state.descriptor;
    state.descriptor = { ...descriptor, configuration };
  }

  installPendingSelector(value: CombinatorValue, configuration: SelectorProducerConfig): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'selector') {
      throw new Error('Only a pending Selector can receive a Selector configuration.');
    }
    if (!isPendingCombinatorDescriptor(state.descriptor)) {
      throw new Error('The Selector configuration was already installed.');
    }
    const pending = state.descriptor;
    if (hasConcreteSelectorConfiguration(pending)) {
      throw new Error(
        'A pending Selector cannot contain a concrete index or output before installation.',
      );
    }
    const template = pending.pendingConfiguration;
    if (
      pending.operation !== configuration.operation ||
      template.operation !== pending.operation ||
      !sameNetworkRef(pending.input, configuration.input) ||
      !sameNetworkRef(template.input, pending.input)
    ) {
      throw new Error(
        'The Selector configuration does not match its pending operation or input topology.',
      );
    }

    if (pending.operation === 'select') {
      if (
        configuration.operation !== 'select' ||
        template.operation !== 'select' ||
        configuration.selectMax !== pending.selectMax ||
        template.selectMax !== pending.selectMax
      ) {
        throw new Error('The Selector configuration does not match its pending select mode.');
      }
      const { pendingConfiguration: _pendingConfiguration, index: _index, ...descriptor } = pending;
      state.descriptor = { ...descriptor, index: configuration.index };
      return;
    }

    if (configuration.operation !== 'count' || template.operation !== 'count') {
      throw new Error('The Selector configuration does not match its pending count operation.');
    }
    const { pendingConfiguration: _pendingConfiguration, output: _output, ...descriptor } = pending;
    state.descriptor = { ...descriptor, output: configuration.output };
  }

  installPendingArithmetic(
    value: CombinatorValue,
    configuration: ArithmeticInstallationConfiguration,
  ): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'arithmetic') {
      throw new Error('Only a pending Arithmetic can receive an Arithmetic configuration.');
    }
    if (!isPendingCombinatorDescriptor(state.descriptor)) {
      throw new Error('The Arithmetic configuration was already installed.');
    }
    const pending = state.descriptor;
    if (hasConcreteArithmeticOperands(pending)) {
      throw new Error('A pending Arithmetic cannot contain concrete Arithmetic operands.');
    }

    const template = pending.pendingConfiguration;
    if (
      pending.operation !== configuration.operation ||
      template.operation !== pending.operation ||
      !sameArithmeticOperandTopology(pending.left, configuration.left) ||
      !sameArithmeticOperandTopology(pending.right, configuration.right) ||
      !sameTemplateArithmeticOperand(template.left, configuration.left) ||
      !sameTemplateArithmeticOperand(template.right, configuration.right)
    ) {
      throw new Error(
        'The Arithmetic configuration does not match its pending operation or operand topology.',
      );
    }
    const matchesOutputBinding =
      state.outputBinding !== undefined &&
      (state.outputBinding.output.kind === 'signal-parameter'
        ? template.output.kind === 'signal' &&
          template.output.signal === state.outputBinding.output.parameter
        : sameArithmeticOutput(configuration.output, state.outputBinding.output));
    if (
      !sameTemplateArithmeticOutput(template.output, configuration.output) &&
      !matchesOutputBinding
    ) {
      throw new Error('The Arithmetic configuration does not match its pending output selection.');
    }

    const {
      pendingConfiguration: _pendingConfiguration,
      left: _left,
      right: _right,
      output: _output,
      ...descriptor
    } = pending;
    const output =
      state.outputBinding === undefined || state.outputBinding.output.kind === 'signal-parameter'
        ? configuration.output
        : state.outputBinding.output;
    state.descriptor = {
      ...descriptor,
      left: configuration.left,
      right: configuration.right,
      output,
    };
  }

  installPendingDecider(
    value: CombinatorValue,
    condition: PlanDeciderCondition,
    outputs?: readonly Extract<DirectPlanProducer, { readonly kind: 'decider' }>['output'][],
    elseOutputs?: readonly Extract<DirectPlanProducer, { readonly kind: 'decider' }>['output'][],
  ): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'decider') {
      throw new Error('Only a pending Decider can receive a Decider condition.');
    }
    if (!isPendingCombinatorDescriptor(state.descriptor)) {
      throw new Error('The Decider condition was already installed.');
    }
    if (state.descriptor.kind !== 'decider') {
      throw new Error('Only a pending Decider can receive a Decider condition.');
    }
    const pending = state.descriptor;
    if (
      !matchesPendingDeciderCondition(pending.condition, condition) ||
      !matchesPendingDeciderTemplate(pending.condition, pending.pendingConfiguration.condition)
    ) {
      throw new Error(
        'The Decider condition does not match its pending comparator, group, or input topology.',
      );
    }
    if (
      outputs !== undefined &&
      ((pending.outputs?.length ??
        (pending.output === undefined || pending.elseOutputs !== undefined ? 0 : 1)) !==
        outputs.length ||
        (pending.elseOutputs?.length ?? 0) !== (elseOutputs?.length ?? 0))
    ) {
      throw new Error('Resolved Decider outputs do not match their pending template rows.');
    }
    const {
      pendingConfiguration: _pendingConfiguration,
      condition: _condition,
      output: _output,
      outputs: _outputs,
      elseOutputs: _elseOutputs,
      ...descriptor
    } = pending;
    const resolvedOutputs =
      outputs ??
      pending.outputs ??
      (pending.output === undefined || pending.elseOutputs !== undefined ? [] : [pending.output]);
    const resolvedElseOutputs = elseOutputs ?? pending.elseOutputs;
    const output = resolvedOutputs[0] ?? resolvedElseOutputs?.[0] ?? pending.output;
    if (output === undefined) {
      throw new Error('A pending Decider must install at least one output row.');
    }
    state.descriptor = {
      ...descriptor,
      condition,
      output,
      outputs: resolvedOutputs,
      ...(resolvedElseOutputs === undefined ? {} : { elseOutputs: resolvedElseOutputs }),
    };
  }

  bindOutput(
    value: CombinatorValue,
    outputValue: LogicalArithmeticOutput | SignalId,
    source: SourceSpan,
  ): void {
    const output: LogicalArithmeticOutput = isSignalId(outputValue)
      ? { kind: 'signal', signal: outputValue }
      : outputValue;
    const state = this.stateFor(value);
    const binding = state.outputBinding;
    if (binding !== undefined && !sameOutputSelection(binding.output, output)) {
      const signalConflict = binding.output.kind === 'signal' && output.kind === 'signal';
      throw new ElaborationExecutionError(
        signalConflict
          ? 'Combinator output Signal conflicts with its first destination binding.'
          : 'Combinator output selection conflicts with its first binding.',
        source,
        'RT2023',
        [
          {
            message:
              binding.output.kind === 'signal-parameter'
                ? 'Combinator output Signal parameter was first bound here.'
                : binding.output.kind === 'signal'
                  ? 'Combinator output Signal was first bound here.'
                  : 'Combinator output selection was first bound here.',
            span: binding.source,
          },
          { message: 'Physical combinator was created here.', span: state.descriptor.source },
        ],
      );
    }
    const rebound = bindCombinatorOutputSelection(state.descriptor, output, source);
    state.descriptor = rebound;
    if (binding === undefined) state.outputBinding = { output, source };
  }

  bindOutputParameter(
    value: CombinatorValue,
    parameter: BlueprintSignalParameterValue,
    source: SourceSpan,
  ): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'arithmetic') {
      throw new Error('Only Arithmetic can bind a Signal parameter as its output.');
    }
    const output: CombinatorOutputSelection = { kind: 'signal-parameter', parameter };
    const binding = state.outputBinding;
    if (binding !== undefined && !sameOutputSelection(binding.output, output)) {
      throw new ElaborationExecutionError(
        'Combinator output Signal parameter conflicts with its first binding.',
        source,
        'RT2023',
        [
          {
            message:
              binding.output.kind === 'signal-parameter'
                ? 'Combinator output Signal parameter was first bound here.'
                : binding.output.kind === 'signal'
                  ? 'Combinator output Signal was first bound here.'
                  : 'Combinator output selection was first bound here.',
            span: binding.source,
          },
          { message: 'Physical combinator was created here.', span: state.descriptor.source },
        ],
      );
    }
    if (binding === undefined) state.outputBinding = { output, source };
  }

  validateOutput(
    value: CombinatorValue,
    outputValue: LogicalArithmeticOutput | SignalId,
    source: SourceSpan,
  ): void {
    const output: LogicalArithmeticOutput = isSignalId(outputValue)
      ? { kind: 'signal', signal: outputValue }
      : outputValue;
    const state = this.stateFor(value);
    const binding = state.outputBinding;
    if (binding !== undefined && !sameOutputSelection(binding.output, output)) {
      const signalConflict = binding.output.kind === 'signal' && output.kind === 'signal';
      throw new ElaborationExecutionError(
        signalConflict
          ? 'Combinator output Signal conflicts with its first destination binding.'
          : 'Combinator output selection conflicts with its first binding.',
        source,
        'RT2023',
        [
          {
            message:
              binding.output.kind === 'signal-parameter'
                ? 'Combinator output Signal parameter was first bound here.'
                : binding.output.kind === 'signal'
                  ? 'Combinator output Signal was first bound here.'
                  : 'Combinator output selection was first bound here.',
            span: binding.source,
          },
          { message: 'Physical combinator was created here.', span: state.descriptor.source },
        ],
      );
    }
    bindCombinatorOutputSelection(state.descriptor, output, source);
  }

  bindName(value: CombinatorValue, bindingName: string): void {
    this.update(value, { ...this.stateFor(value).descriptor, bindingName });
  }

  markOutputUsed(value: CombinatorValue): void {
    this.stateFor(value).outputUsed = true;
  }

  setNativeDeciderAssetReference(
    value: CombinatorValue,
    reference: DirectPlanDeciderAssetReference,
  ): void {
    const state = this.stateFor(value);
    if (state.descriptor.kind !== 'decider') {
      throw new Error('A native Decider asset reference requires a Decider producer.');
    }
    state.nativeAssetReference = Object.freeze({ ...reference });
  }

  capture(value: CombinatorValue): CombinatorCapture {
    const state = this.stateFor(value);
    const captureId = `producer:${++this.#captureOrdinal}`;
    state.debugCaptureIds.push(captureId);
    return { captureId };
  }

  toPlan(state: CombinatorRuntimeState): DirectPlanProducer {
    if (isPendingCombinatorDescriptor(state.descriptor)) {
      throw new ElaborationExecutionError(
        'Pending combinator configuration must be installed before plan serialization.',
        state.descriptor.source,
        'RT2027',
      );
    }
    const descriptor =
      state.descriptor.kind === 'decider'
        ? (({ outputOrigins: _outputOrigins, elseOutputOrigins: _elseOutputOrigins, ...rest }) =>
            rest)(state.descriptor)
        : state.descriptor;
    const destinations = [state.outputPort.primary, state.outputPort.secondary]
      .filter((lane): lane is OutputLaneState => lane !== undefined)
      .map(({ attachment }) => attachment);
    return {
      ...descriptor,
      ...(state.nativeAssetReference === undefined
        ? {}
        : { nativeAssetReference: state.nativeAssetReference }),
      ...(state.debugCaptureIds.length === 0
        ? {}
        : { debugCaptureIds: Object.freeze([...state.debugCaptureIds]) }),
      destinations: Object.freeze(destinations),
    } as DirectPlanProducer;
  }
}

function isPendingCombinatorDescriptor(
  descriptor: CombinatorDescriptor,
): descriptor is Extract<CombinatorDescriptor, { readonly pendingConfiguration: unknown }> {
  return (
    (descriptor.kind === 'constant' ||
      descriptor.kind === 'selector' ||
      descriptor.kind === 'arithmetic' ||
      descriptor.kind === 'decider') &&
    'pendingConfiguration' in descriptor
  );
}

function hasConcreteSelectorConfiguration(descriptor: CombinatorDescriptor): boolean {
  return (
    descriptor.kind === 'selector' &&
    'pendingConfiguration' in descriptor &&
    (Object.hasOwn(descriptor, 'index') || Object.hasOwn(descriptor, 'output'))
  );
}

function hasConcreteArithmeticOperands(descriptor: CombinatorDescriptor): boolean {
  return (
    descriptor.kind === 'arithmetic' &&
    'pendingConfiguration' in descriptor &&
    ((descriptor.left.kind === 'constant' && Object.hasOwn(descriptor.left, 'value')) ||
      (descriptor.right.kind === 'constant' && Object.hasOwn(descriptor.right, 'value')))
  );
}

function sameArithmeticOperandTopology(
  left: PendingArithmeticOperand,
  right: PendingArithmeticOperand | PlanArithmeticOperand,
): boolean {
  if (left.kind === 'constant' && right.kind === 'constant') return true;
  if (left.kind === 'signal' && right.kind === 'signal') {
    return sameNetworkRef(left, right) && sameSignal(left.signal, right.signal);
  }
  if (left.kind === 'signal-parameter' && right.kind === 'signal-parameter') {
    return left.parameter === right.parameter && sameNetworkRef(left, right);
  }
  if (left.kind === 'signal-parameter' && right.kind === 'signal' && sameNetworkRef(left, right)) {
    return true;
  }
  if (left.kind !== right.kind) return false;
  return left.kind === 'each' && right.kind === 'each' && sameNetworkRef(left, right);
}

function sameTemplateArithmeticOperand(
  left: ArithmeticTemplateOperand,
  right: PlanArithmeticOperand,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'constant' && right.kind === 'constant') return true;
  return left.kind !== 'constant' && right.kind !== 'constant' && sameNetworkRef(left, right);
}

function sameNetworkRef(left: PlanNetworkRef, right: PlanNetworkRef): boolean {
  if (left.refKind !== right.refKind) return false;
  return left.refKind === 'single'
    ? right.refKind === 'single' && left.network === right.network
    : right.refKind === 'pair' &&
        left.networks[0] === right.networks[0] &&
        left.networks[1] === right.networks[1];
}

function hasPendingConstantMarker(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    (value as { readonly kind?: unknown }).kind === 'constant'
  );
}

function isSignalId(value: unknown): value is SignalId {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'name' in value &&
    typeof value.name === 'string'
  );
}

function sameTemplateSignal(value: unknown, expected: SignalId): boolean {
  return isSignalId(value) && sameSignal(value, expected);
}

function pendingSignalMatchesConcrete(pending: unknown, concrete: SignalId): boolean {
  const parameter = canonicalBlueprintParameterHandle(pending);
  if (parameter !== undefined) return parameter.kind === 'signal';
  return isSignalId(pending) && sameSignal(pending, concrete);
}

function pendingSignalMatchesTemplate(pending: unknown, template: unknown): boolean {
  const pendingParameter = canonicalBlueprintParameterHandle(pending);
  const templateParameter = canonicalBlueprintParameterHandle(template);
  if (pendingParameter !== undefined || templateParameter !== undefined) {
    return (
      pendingParameter !== undefined &&
      pendingParameter.kind === 'signal' &&
      pendingParameter === templateParameter
    );
  }
  return isSignalId(pending) && sameTemplateSignal(template, pending);
}

type PlanComparisonInput =
  | Extract<PlanDeciderCondition, { kind: 'compare-inputs' }>['left']
  | Extract<PlanDeciderCondition, { kind: 'compare-inputs' }>['right'];
type PendingComparisonInput =
  | Extract<PendingDeciderCondition, { kind: 'compare-inputs' }>['left']
  | Extract<PendingDeciderCondition, { kind: 'compare-inputs' }>['right'];
type TemplateComparisonInput =
  | Extract<DeciderTemplateCondition, { kind: 'compare' }>['left']
  | Extract<DeciderTemplateCondition, { kind: 'compare' }>['right'];

function sameComparisonInput(
  left: PlanComparisonInput | PendingComparisonInput,
  right: PlanComparisonInput | PendingComparisonInput,
): boolean {
  if (left.kind !== right.kind || !sameNetworkRef(left, right)) return false;
  if (left.kind === 'wildcard') {
    return right.kind === 'wildcard' && left.wildcard === right.wildcard;
  }
  if (right.kind !== 'signal') return false;
  const leftParameter = canonicalBlueprintParameterHandle(left.signal);
  const rightParameter = canonicalBlueprintParameterHandle(right.signal);
  if (leftParameter !== undefined || rightParameter !== undefined) {
    return leftParameter !== undefined && leftParameter === rightParameter;
  }
  return sameSignal(left.signal as SignalId, right.signal as SignalId);
}

function matchesPendingComparisonInput(
  pending: PendingComparisonInput,
  concrete: PlanComparisonInput,
): boolean {
  if (pending.kind !== concrete.kind || !sameNetworkRef(pending, concrete)) return false;
  if (pending.kind === 'wildcard') {
    return concrete.kind === 'wildcard' && pending.wildcard === concrete.wildcard;
  }
  if (concrete.kind !== 'signal') return false;
  const parameter = canonicalBlueprintParameterHandle(pending.signal);
  return parameter !== undefined
    ? parameter.kind === 'signal'
    : sameSignal(pending.signal as SignalId, concrete.signal);
}

function matchesTemplateComparisonInput(
  input: PendingComparisonInput,
  template: TemplateComparisonInput,
): boolean {
  if (input.kind !== template.kind || !sameNetworkRef(input, template)) return false;
  if (input.kind === 'wildcard') {
    return template.kind === 'wildcard' && template.value === input.wildcard;
  }
  if (template.kind !== 'signal') return false;
  const inputParameter = canonicalBlueprintParameterHandle(input.signal);
  const templateParameter = canonicalBlueprintParameterHandle(template.signal);
  if (inputParameter !== undefined || templateParameter !== undefined) {
    return (
      inputParameter !== undefined &&
      inputParameter.kind === 'signal' &&
      inputParameter === templateParameter
    );
  }
  return sameTemplateSignal(template.signal, input.signal as SignalId);
}

function sameTemplateArithmeticOutput(
  template: ArithmeticTemplateOutput,
  output: LogicalArithmeticOutput,
): boolean {
  if (template.kind !== output.kind) return false;
  if (template.kind === 'each') return true;
  if (output.kind !== 'signal') return false;
  const parameter = canonicalBlueprintParameterHandle(template.signal);
  return parameter === undefined
    ? sameTemplateSignal(template.signal, output.signal)
    : parameter.kind === 'signal';
}

function hasConcreteArithmeticOutput(value: CombinatorDescriptor): boolean {
  return value.kind === 'arithmetic' && Object.hasOwn(value, 'output');
}

function samePendingDeciderTopology(
  left: PendingDeciderCondition,
  right: PendingDeciderCondition,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'and' || left.kind === 'or') {
    return (
      right.kind === left.kind &&
      left.conditions.length === right.conditions.length &&
      left.conditions.every((condition, index) =>
        samePendingDeciderTopology(condition, right.conditions[index]!),
      )
    );
  }
  if (right.kind === 'and' || right.kind === 'or') return false;
  if (
    left.kind === 'compare-each' ||
    left.kind === 'compare-signal' ||
    left.kind === 'compare-wildcard'
  ) {
    return (
      right.kind === left.kind &&
      left.comparator === right.comparator &&
      sameNetworkRef(left, right) &&
      hasPendingConstantMarker(left.constant) &&
      hasPendingConstantMarker(right.constant) &&
      (left.kind !== 'compare-signal' ||
        (right.kind === 'compare-signal' &&
          pendingSignalMatchesTemplate(left.signal, right.signal))) &&
      (left.kind !== 'compare-wildcard' ||
        (right.kind === 'compare-wildcard' && left.wildcard === right.wildcard))
    );
  }
  return (
    left.kind === 'compare-inputs' &&
    right.kind === 'compare-inputs' &&
    left.comparator === right.comparator &&
    sameComparisonInput(left.left, right.left) &&
    sameComparisonInput(left.right, right.right)
  );
}

function matchesPendingDeciderCondition(
  pending: PendingDeciderCondition,
  concrete: PlanDeciderCondition,
): boolean {
  if (pending.kind !== concrete.kind) return false;
  if (pending.kind === 'and' || pending.kind === 'or') {
    return (
      (concrete.kind === 'and' || concrete.kind === 'or') &&
      pending.conditions.length === concrete.conditions.length &&
      pending.conditions.every((condition, index) =>
        matchesPendingDeciderCondition(condition, concrete.conditions[index]!),
      )
    );
  }
  if (concrete.kind === 'and' || concrete.kind === 'or') return false;
  if (
    pending.kind === 'compare-each' ||
    pending.kind === 'compare-signal' ||
    pending.kind === 'compare-wildcard'
  ) {
    return (
      concrete.kind === pending.kind &&
      pending.comparator === concrete.comparator &&
      sameNetworkRef(pending, concrete) &&
      hasPendingConstantMarker(pending.constant) &&
      typeof concrete.constant === 'number' &&
      (pending.kind !== 'compare-signal' ||
        (concrete.kind === 'compare-signal' &&
          pendingSignalMatchesConcrete(pending.signal, concrete.signal))) &&
      (pending.kind !== 'compare-wildcard' ||
        (concrete.kind === 'compare-wildcard' && pending.wildcard === concrete.wildcard))
    );
  }
  return (
    pending.kind === 'compare-inputs' &&
    concrete.kind === 'compare-inputs' &&
    pending.comparator === concrete.comparator &&
    matchesPendingComparisonInput(pending.left, concrete.left) &&
    matchesPendingComparisonInput(pending.right, concrete.right)
  );
}

function matchesPendingDeciderTemplate(
  pending: PendingDeciderCondition,
  template: DeciderTemplateCondition,
): boolean {
  if (
    pending.kind !== template.kind &&
    !(template.kind === 'compare' && pending.kind.startsWith('compare-'))
  ) {
    return false;
  }
  if (pending.kind === 'and' || pending.kind === 'or') {
    return (
      template.kind === pending.kind &&
      pending.conditions.length === template.conditions.length &&
      pending.conditions.every((condition, index) =>
        matchesPendingDeciderTemplate(condition, template.conditions[index]!),
      )
    );
  }
  if (template.kind !== 'compare') return false;
  if (
    pending.kind === 'compare-each' ||
    pending.kind === 'compare-signal' ||
    pending.kind === 'compare-wildcard'
  ) {
    const leftMatches =
      pending.kind === 'compare-each'
        ? template.left.kind === 'wildcard' && template.left.value === 'each'
        : pending.kind === 'compare-signal'
          ? template.left.kind === 'signal' &&
            pendingSignalMatchesTemplate(pending.signal, template.left.signal)
          : template.left.kind === 'wildcard' && template.left.value === pending.wildcard;
    return (
      leftMatches &&
      sameNetworkRef(pending, template.left) &&
      template.comparator === pending.comparator &&
      template.right.kind === 'constant'
    );
  }
  return (
    pending.kind === 'compare-inputs' &&
    matchesTemplateComparisonInput(pending.left, template.left) &&
    matchesTemplateComparisonInput(pending.right, template.right) &&
    template.comparator === pending.comparator
  );
}
