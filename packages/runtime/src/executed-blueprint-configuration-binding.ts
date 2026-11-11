import type { NetworkId, ProducerId, SourceSpan } from '@comblang/shared';
import type { CircuitProducerNode } from '@comblang/compiler/ir';
import type { DirectElaborationPlan } from '@comblang/compiler/direct-plan-schema';

import {
  inspectBlueprintConfigurationSet,
  createBlueprintConfigurationSet,
  type BoundBlueprintConfiguration,
  type BlueprintConfigurationSetEntry,
} from '../../compiler/src/blueprint-configuration-set.js';
import {
  createArithmeticConfigurationTemplate,
  inspectArithmeticConfigurationTemplate,
  type ArithmeticConfigurationTemplate,
  type ArithmeticTemplateOperand,
} from '../../compiler/src/arithmetic-configuration-template.js';
import {
  createConstantConfigurationTemplate,
  inspectConstantConfigurationTemplate,
  type ConstantRecipeIngredientResolution,
  type ConstantConfigurationTemplate,
} from '../../compiler/src/constant-configuration-template.js';
import type { BlueprintNumericExpression } from '../../compiler/src/blueprint-numeric-expression.js';
import type { BlueprintNumericSignalPropertyResolver } from '../../compiler/src/blueprint-numeric-expression.js';
import {
  createDeciderConfigurationTemplate,
  inspectDeciderConfigurationTemplate,
  type DeciderConfigurationTemplate,
  type DeciderTemplateCondition,
  type DeciderTemplateOutput,
} from '../../compiler/src/decider-configuration-template.js';
import {
  createSelectorConfigurationTemplate,
  inspectSelectorConfigurationTemplate,
  type SelectorConfigurationTemplate,
} from '../../compiler/src/selector-configuration-template.js';
import type { LogicalNetworkRef } from '../../compiler/src/ir.js';
import { bindAndReplaceBlueprintConfigurationSetInNativeCircuitIr } from '../../compiler/src/blueprint-configuration-binding.js';
import { BlueprintParameterError } from '../../compiler/src/blueprint-parameters.js';
import {
  assertBlueprintParameterExactKeys,
  createBlueprintParameterDataBudget,
  openBlueprintParameterArray,
  openBlueprintParameterRecord,
  type BlueprintParameterBinding,
} from '../../compiler/src/blueprint-parameter-validation.js';

import type { ExecutedDirectPlan } from './direct-plan.js';
import type { DebugProducerEntry } from './debug-index.js';
import type { ExecutedElaborationWithBlueprintParameters } from './elaboration-program.js';
import { executedDirectPlanMatchesPlan } from './executed-direct-plan-pairing.js';

declare const executedProducerCaptureBrand: unique symbol;

/** Opaque host-local reference issued for one exact ExecutedDirectPlan object. */
export interface ExecutedProducerCaptureReference {
  readonly [executedProducerCaptureBrand]: true;
}

interface CaptureReferenceRegistration {
  readonly execution: ExecutedDirectPlan;
  readonly captureId: string;
  readonly entry: DebugProducerEntry;
}

interface ResolvedCaptureAssignment {
  readonly key: string;
  readonly producerId: ProducerId;
}

interface PlanCaptureEntry {
  readonly index: number;
  readonly descriptor: DirectElaborationPlan['producers'][number];
}

interface IndexedPhysicalProducer {
  readonly index: number;
  readonly producer: CircuitProducerNode;
}

export interface CapturedPlanConfigurationRelation {
  readonly captureId: string;
  readonly planIndex: number;
  readonly producerId: ProducerId;
  readonly producerIndex: number;
  readonly kind: BoundBlueprintConfiguration['kind'];
  readonly configuration: BoundBlueprintConfiguration;
}

interface CaptureRelationIndex {
  readonly execution: ExecutedDirectPlan;
  readonly planByCaptureId: Map<string, PlanCaptureEntry[]>;
  readonly debugByCaptureId: Map<string, DebugProducerEntry[]>;
  readonly physicalByProducerId: Map<string, IndexedPhysicalProducer[]>;
}

const captureReferences = new WeakMap<object, CaptureReferenceRegistration>();

function fail(
  code: 'CP1000' | 'CP1001' | 'CP1002',
  path: string,
  message: string,
  span?: SourceSpan,
): never {
  throw new BlueprintParameterError(code, path, message, span);
}

function captureProvenance(entry: DebugProducerEntry): string {
  const source = `${entry.source.fileId}:${entry.source.start}-${entry.source.end}`;
  const instance = entry.instancePath.length === 0 ? '<root>' : entry.instancePath.join(' / ');
  return ` Producer provenance: ${source}, instance ${JSON.stringify(instance)}.`;
}

function addIndexEntry<K, V>(index: Map<K, V[]>, key: K, value: V): void {
  const entries = index.get(key);
  if (entries === undefined) index.set(key, [value]);
  else entries.push(value);
}

/** Builds one bind-call index, retaining collisions so callers can reject them at their source path. */
function buildCaptureRelationIndex(
  execution: ExecutedDirectPlan,
  plan?: DirectElaborationPlan,
): CaptureRelationIndex {
  const planByCaptureId = new Map<string, PlanCaptureEntry[]>();
  plan?.producers.forEach((descriptor, index) => {
    for (const captureId of descriptor.debugCaptureIds ?? []) {
      addIndexEntry(planByCaptureId, captureId, { index, descriptor });
    }
  });

  const debugByCaptureId = new Map<string, DebugProducerEntry[]>();
  for (const scope of execution.debug.scopes) {
    for (const entry of scope.producers) {
      for (const captureId of entry.descriptor.debugCaptureIds ?? []) {
        addIndexEntry(debugByCaptureId, captureId, entry);
      }
    }
  }

  const physicalByProducerId = new Map<string, IndexedPhysicalProducer[]>();
  execution.circuit.ir.producers.forEach((producer, index) => {
    addIndexEntry(physicalByProducerId, producer.id, { index, producer });
  });

  return {
    execution,
    planByCaptureId,
    debugByCaptureId,
    physicalByProducerId,
  };
}

function planCaptureFor(
  index: CaptureRelationIndex,
  captureId: string,
): PlanCaptureEntry | undefined {
  const matches = index.planByCaptureId.get(captureId);
  return matches?.length === 1 ? matches[0] : undefined;
}

function physicalProducerForEntry(
  entry: DebugProducerEntry,
  path: string,
  index: CaptureRelationIndex,
): IndexedPhysicalProducer {
  const matches = index.physicalByProducerId.get(entry.id) ?? [];
  if (matches.length !== 1) {
    fail(
      'CP1001',
      path,
      `capture does not resolve to exactly one Producer in this execution's NCIR.${captureProvenance(entry)}`,
      entry.source,
    );
  }
  const indexedProducer = matches[0]!;
  const producer = indexedProducer.producer;
  if (producer.kind !== entry.producerKind) {
    fail(
      'CP1001',
      path,
      `debug capture kind ${entry.producerKind} does not match NCIR Producer kind ${producer.kind}.${captureProvenance(entry)}`,
      entry.source,
    );
  }
  return indexedProducer;
}

function createExecutedProducerCaptureReferenceFromIndex(
  execution: ExecutedDirectPlan,
  captureId: string,
  index: CaptureRelationIndex,
  path: string,
): { readonly reference: ExecutedProducerCaptureReference; readonly producerIndex: number } {
  const entries = index.debugByCaptureId.get(captureId) ?? [];
  if (entries.length !== 1) {
    const entry = entries[0];
    fail(
      'CP1001',
      path,
      `expected exactly one Producer debug capture in this execution; found ${entries.length}.${entry === undefined ? '' : captureProvenance(entry)}`,
      entry?.source,
    );
  }
  const entry = entries[0]!;
  const physical = physicalProducerForEntry(entry, path, index);
  const reference = Object.freeze(Object.create(null)) as ExecutedProducerCaptureReference;
  captureReferences.set(reference, { execution, captureId, entry });
  return { reference, producerIndex: physical.index };
}

/** Creates an unforgeable, execution-scoped reference using only the executed debug mapping. */
export function createExecutedProducerCaptureReference(
  execution: ExecutedDirectPlan,
  captureId: string,
): ExecutedProducerCaptureReference {
  const path = '$.captures.captureId';
  if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > 128) {
    fail('CP1000', path, 'expected a non-empty bounded debug capture ID.');
  }
  const index = buildCaptureRelationIndex(execution);
  return createExecutedProducerCaptureReferenceFromIndex(execution, captureId, index, path)
    .reference;
}

function resolveCaptureAssignments(
  execution: ExecutedDirectPlan,
  entries: readonly BlueprintConfigurationSetEntry[],
  value: unknown,
  index: CaptureRelationIndex,
): readonly ResolvedCaptureAssignment[] {
  const path = '$.captures';
  const budget = createBlueprintParameterDataBudget();
  const opened = openBlueprintParameterArray(value, path, 0, budget);
  try {
    const entryByKey = new Map(entries.map((entry) => [entry.key, entry]));
    const seenKeys = new Set<string>();
    const seenCaptureIds = new Set<string>();
    const seenProducerIds = new Set<ProducerId>();
    const resolved = opened.value.map((valueAtIndex, itemIndex) => {
      const itemPath = `${path}[${itemIndex}]`;
      const openedRecord = openBlueprintParameterRecord(valueAtIndex, itemPath, 1, budget);
      try {
        assertBlueprintParameterExactKeys(
          openedRecord.value,
          ['key', 'captureId'],
          itemPath,
          'unknown capture assignment field.',
        );
        for (const key of ['key', 'captureId'] as const) {
          if (!Object.hasOwn(openedRecord.value, key)) {
            fail('CP1000', `${itemPath}.${key}`, 'field is required.');
          }
        }

        const key = openedRecord.value.key;
        if (typeof key !== 'string' || key.trim().length === 0 || key.length > 128) {
          fail(
            'CP1000',
            `${itemPath}.key`,
            'expected a non-empty configuration key of at most 128 characters.',
          );
        }
        const configuration = entryByKey.get(key);
        if (configuration === undefined) {
          fail(
            'CP1001',
            `${itemPath}.key`,
            `unknown configuration-set key ${JSON.stringify(key)}.`,
          );
        }
        if (seenKeys.has(key)) {
          fail('CP1001', `${itemPath}.key`, 'configuration-set keys must be unique.');
        }
        seenKeys.add(key);

        const referenceValue = openedRecord.value.captureId;
        if (referenceValue === null || typeof referenceValue !== 'object') {
          fail(
            'CP1000',
            `${itemPath}.captureId`,
            'expected an execution-scoped Producer capture reference.',
          );
        }
        const reference = captureReferences.get(referenceValue);
        if (reference === undefined) {
          fail(
            'CP1000',
            `${itemPath}.captureId`,
            'expected an execution-scoped Producer capture reference.',
          );
        }
        if (reference.execution !== execution) {
          fail(
            'CP1001',
            `${itemPath}.captureId`,
            `capture reference belongs to a different ExecutedDirectPlan.${captureProvenance(reference.entry)}`,
            reference.entry.source,
          );
        }
        if (seenCaptureIds.has(reference.captureId)) {
          fail(
            'CP1001',
            `${itemPath}.captureId`,
            `Producer capture ${JSON.stringify(reference.captureId)} is assigned more than once.${captureProvenance(reference.entry)}`,
            reference.entry.source,
          );
        }
        seenCaptureIds.add(reference.captureId);

        const matches = index.debugByCaptureId.get(reference.captureId) ?? [];
        if (matches.length !== 1 || matches[0] !== reference.entry) {
          fail(
            'CP1001',
            `${itemPath}.captureId`,
            `capture no longer resolves uniquely through this execution's debug index.${captureProvenance(reference.entry)}`,
            reference.entry.source,
          );
        }
        const indexedProducer = physicalProducerForEntry(
          reference.entry,
          `${itemPath}.captureId`,
          index,
        );
        const producer = indexedProducer.producer;
        if (producer.kind !== configuration.kind) {
          fail(
            'CP1001',
            `${itemPath}.captureId`,
            `configuration kind ${configuration.kind} does not match captured Producer kind ${producer.kind}.${captureProvenance(reference.entry)}`,
            reference.entry.source,
          );
        }
        if (seenProducerIds.has(reference.entry.id)) {
          fail(
            'CP1001',
            `${itemPath}.captureId`,
            `multiple captures assign the same physical Producer.${captureProvenance(reference.entry)}`,
            reference.entry.source,
          );
        }
        seenProducerIds.add(reference.entry.id);
        return Object.freeze({ key, producerId: reference.entry.id });
      } finally {
        openedRecord.release();
      }
    });

    const assignedKeys = new Set(resolved.map(({ key }) => key));
    for (const entry of entries) {
      if (!assignedKeys.has(entry.key)) {
        fail(
          'CP1001',
          path,
          `missing Producer capture assignment for configuration key ${JSON.stringify(entry.key)}.`,
        );
      }
    }
    return Object.freeze(resolved);
  } finally {
    opened.release();
  }
}

/** Binds a registered configuration set to Producers captured by one exact executed plan. */
function bindExecutedPlanConfigurationSetWithConfigurations(
  execution: ExecutedDirectPlan,
  setValue: unknown,
  capturesValue: unknown,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  captureIndex?: CaptureRelationIndex,
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
) {
  const registration = inspectBlueprintConfigurationSet(setValue, '$.set');
  const index = captureIndex ?? buildCaptureRelationIndex(execution);
  if (index.execution !== execution) {
    fail('CP1001', '$.execution', 'capture index belongs to a different ExecutedDirectPlan.');
  }
  const assignments = resolveCaptureAssignments(
    execution,
    registration.entries,
    capturesValue,
    index,
  );
  return bindAndReplaceBlueprintConfigurationSetInNativeCircuitIr(
    setValue,
    execution.circuit.ir,
    assignments,
    bindingsValue,
    recipeIngredientResolutions,
    numericExpressionOriginalFor,
    signalPropertyFor,
  );
}

/** Binds a configuration set to captures from one exact execution, returning only NCIR. */
export function bindExecutedPlanConfigurationSet(
  execution: ExecutedDirectPlan,
  setValue: unknown,
  capturesValue: unknown,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
) {
  return bindExecutedPlanConfigurationSetWithConfigurations(
    execution,
    setValue,
    capturesValue,
    bindingsValue,
  ).circuit;
}

function isDataRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable;
  });
}

function hasExactDataKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Reflect.ownKeys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function sameSourceSpan(left: unknown, right: unknown): boolean {
  if (!isDataRecord(left) || !isDataRecord(right)) return false;
  return left.fileId === right.fileId && left.start === right.start && left.end === right.end;
}

function stableData(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableData).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableData(record[key])}`)
    .join(',')}}`;
}

function resolveCapturedNetwork(
  sourcePlan: ExecutedElaborationWithBlueprintParameters['plan'],
  execution: ExecutedDirectPlan,
  name: string,
  path: string,
  source: SourceSpan,
): NetworkId {
  const declarations = sourcePlan.networks.filter((network) => network.name === name);
  const debugEntries = execution.debug.scopes.flatMap((scope) =>
    scope.networks.filter((entry) => entry.planName === name),
  );
  const debugIds = new Set(debugEntries.map(({ id }) => id));
  if (declarations.length !== 1 || debugEntries.length === 0 || debugIds.size !== 1) {
    fail(
      'CP1001',
      path,
      `Network ${JSON.stringify(name)} must resolve to one declaration and one physical debug Network ID; found ${declarations.length} declarations and ${debugIds.size} IDs.`,
      source,
    );
  }
  // Ownership may move after the producer is created; its recorded input still
  // refers to the same physical Network. A moved source alias is not a missing ID.
  const debugId = debugEntries[0]!.id;
  const physicalNetworks = execution.circuit.ir.networks.filter(({ id }) => id === debugId);
  if (physicalNetworks.length !== 1) {
    fail(
      'CP1001',
      path,
      `Network ${JSON.stringify(name)} does not identify exactly one NCIR Network.`,
      source,
    );
  }
  return debugId;
}

function resolveCapturedOperand(
  operand: ArithmeticTemplateOperand,
  sourcePlan: ExecutedElaborationWithBlueprintParameters['plan'],
  execution: ExecutedDirectPlan,
  path: string,
  source: SourceSpan,
): ArithmeticTemplateOperand {
  if (operand.kind === 'constant') return operand;
  if (operand.refKind === 'single') {
    return {
      ...operand,
      network: resolveCapturedNetwork(
        sourcePlan,
        execution,
        operand.network,
        `${path}.network`,
        source,
      ),
    };
  }
  if (operand.refKind === 'pair') {
    return {
      ...operand,
      networks: Object.freeze([
        resolveCapturedNetwork(
          sourcePlan,
          execution,
          operand.networks[0],
          `${path}.networks[0]`,
          source,
        ),
        resolveCapturedNetwork(
          sourcePlan,
          execution,
          operand.networks[1],
          `${path}.networks[1]`,
          source,
        ),
      ]) as readonly [NetworkId, NetworkId],
    };
  }
  return fail('CP1000', `${path}.refKind`, 'expected a single or pair Network reference.', source);
}

function resolveCapturedNetworkReference(
  reference: LogicalNetworkRef,
  sourcePlan: ExecutedElaborationWithBlueprintParameters['plan'],
  execution: ExecutedDirectPlan,
  path: string,
  source: SourceSpan,
): LogicalNetworkRef {
  if (reference.refKind === 'single') {
    return {
      refKind: 'single',
      network: resolveCapturedNetwork(
        sourcePlan,
        execution,
        reference.network,
        `${path}.network`,
        source,
      ),
    };
  }
  return {
    refKind: 'pair',
    networks: Object.freeze([
      resolveCapturedNetwork(
        sourcePlan,
        execution,
        reference.networks[0],
        `${path}.networks[0]`,
        source,
      ),
      resolveCapturedNetwork(
        sourcePlan,
        execution,
        reference.networks[1],
        `${path}.networks[1]`,
        source,
      ),
    ]) as readonly [NetworkId, NetworkId],
  };
}

function resolveCapturedDeciderCondition(
  condition: DeciderTemplateCondition,
  sourcePlan: ExecutedElaborationWithBlueprintParameters['plan'],
  execution: ExecutedDirectPlan,
  path: string,
  source: SourceSpan,
): DeciderTemplateCondition {
  if (condition.kind === 'and' || condition.kind === 'or') {
    return {
      kind: condition.kind,
      conditions: condition.conditions.map((child, index) =>
        resolveCapturedDeciderCondition(
          child,
          sourcePlan,
          execution,
          `${path}.conditions[${index}]`,
          source,
        ),
      ),
    };
  }
  const leftReference = resolveCapturedNetworkReference(
    condition.left,
    sourcePlan,
    execution,
    `${path}.left`,
    source,
  );
  const left =
    condition.left.kind === 'signal'
      ? { kind: 'signal' as const, signal: condition.left.signal, ...leftReference }
      : { kind: 'wildcard' as const, value: condition.left.value, ...leftReference };
  const right =
    condition.right.kind === 'constant'
      ? condition.right
      : condition.right.kind === 'signal'
        ? {
            kind: 'signal' as const,
            signal: condition.right.signal,
            ...resolveCapturedNetworkReference(
              condition.right,
              sourcePlan,
              execution,
              `${path}.right`,
              source,
            ),
          }
        : {
            kind: 'wildcard' as const,
            value: 'each' as const,
            ...resolveCapturedNetworkReference(
              condition.right,
              sourcePlan,
              execution,
              `${path}.right`,
              source,
            ),
          };
  return { kind: 'compare', left, comparator: condition.comparator, right };
}

function resolveCapturedDeciderOutput(
  output: DeciderTemplateOutput,
  sourcePlan: ExecutedElaborationWithBlueprintParameters['plan'],
  execution: ExecutedDirectPlan,
  path: string,
  source: SourceSpan,
): DeciderTemplateOutput {
  if (output.input === undefined) return output;
  return {
    ...output,
    input: resolveCapturedNetworkReference(
      output.input,
      sourcePlan,
      execution,
      `${path}.input`,
      source,
    ),
  };
}

/** Converts source-captured templates to one atomic, execution-paired NCIR replacement. */
function bindCapturedSourceConfigurationTemplatesInternal(
  source: ExecutedElaborationWithBlueprintParameters,
  execution: ExecutedDirectPlan,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
) {
  if (
    !isDataRecord(source) ||
    !Array.isArray(source.arithmeticTemplates) ||
    !Array.isArray(source.constantTemplates) ||
    !Array.isArray(source.deciderTemplates) ||
    !Array.isArray(source.selectorTemplates)
  ) {
    fail(
      'CP1000',
      '$.source',
      'expected a source execution with captured configuration templates.',
    );
  }
  if (!executedDirectPlanMatchesPlan(execution, source.plan)) {
    fail(
      'CP1001',
      '$.execution',
      'canonical execution was not created from this exact source Direct Plan.',
    );
  }
  if (execution.circuit.ir.format !== 'comblang-ncir') {
    fail('CP1001', '$.execution.circuit.ir', 'expected a canonical NCIR execution.');
  }

  const captureIndex = buildCaptureRelationIndex(execution, source.plan);

  const seenCaptures = new Set<string>();
  const captures: {
    readonly index: number;
    readonly entry: BlueprintConfigurationSetEntry;
    readonly capture: {
      readonly key: string;
      readonly captureId: ExecutedProducerCaptureReference;
    };
    readonly producerId: ProducerId;
    readonly producerIndex: number;
  }[] = source.arithmeticTemplates.map((candidate, index) => {
    const path = `$.arithmeticTemplates[${index}]`;
    if (
      !isDataRecord(candidate) ||
      !hasExactDataKeys(candidate, ['captureId', 'template', 'source'])
    ) {
      fail('CP1000', path, 'malformed captured Arithmetic template.');
    }
    const captureId = candidate.captureId;
    if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > 128) {
      fail('CP1000', `${path}.captureId`, 'expected a non-empty bounded Producer capture ID.');
    }
    if (seenCaptures.has(captureId)) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'Arithmetic capture IDs must be unique.',
        candidate.source as SourceSpan,
      );
    }
    seenCaptures.add(captureId);

    const planProducer = planCaptureFor(captureIndex, captureId);
    if (planProducer === undefined || planProducer.descriptor.kind !== 'arithmetic') {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture must identify exactly one source Arithmetic Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntries = captureIndex.debugByCaptureId.get(captureId) ?? [];
    if (
      debugEntries.length !== 1 ||
      debugEntries[0]!.producerKind !== 'arithmetic' ||
      stableData(debugEntries[0]!.descriptor) !== stableData(planProducer.descriptor)
    ) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture does not identify exactly one matching physical Arithmetic Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntry = debugEntries[0]!;
    if (!sameSourceSpan(candidate.source, planProducer.descriptor.source)) {
      fail(
        'CP1001',
        `${path}.source`,
        'captured provenance does not match its source Arithmetic Producer.',
        planProducer.descriptor.source,
      );
    }
    const registration = inspectArithmeticConfigurationTemplate(
      candidate.template,
      `${path}.template`,
    );
    if (registration.session !== source.session) {
      fail(
        'CP1001',
        `${path}.template`,
        'captured template belongs to a different parameter session.',
        candidate.source as SourceSpan,
      );
    }
    const { reference: captureReference, producerIndex } =
      createExecutedProducerCaptureReferenceFromIndex(
        execution,
        captureId,
        captureIndex,
        '$.captures.captureId',
      );
    const template = candidate.template as ArithmeticConfigurationTemplate;
    const resolvedTemplate = createArithmeticConfigurationTemplate(source.session, {
      left: resolveCapturedOperand(
        template.left,
        source.plan,
        execution,
        `${path}.template.left`,
        candidate.source as SourceSpan,
      ),
      operation: template.operation,
      right: resolveCapturedOperand(
        template.right,
        source.plan,
        execution,
        `${path}.template.right`,
        candidate.source as SourceSpan,
      ),
      output: template.output,
    });
    return {
      index: planProducer.index,
      entry: {
        key: captureId,
        kind: 'arithmetic' as const,
        template: resolvedTemplate,
      },
      capture: { key: captureId, captureId: captureReference },
      producerId: debugEntry.id,
      producerIndex,
    };
  });

  source.constantTemplates.forEach((candidate, index) => {
    const path = `$.constantTemplates[${index}]`;
    if (
      !isDataRecord(candidate) ||
      !hasExactDataKeys(candidate, ['captureId', 'template', 'source'])
    ) {
      fail('CP1000', path, 'malformed captured Constant template.');
    }
    const captureId = candidate.captureId;
    if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > 128) {
      fail('CP1000', `${path}.captureId`, 'expected a non-empty bounded Producer capture ID.');
    }
    if (seenCaptures.has(captureId)) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'configuration capture IDs must be unique.',
        candidate.source as SourceSpan,
      );
    }
    seenCaptures.add(captureId);

    const planProducer = planCaptureFor(captureIndex, captureId);
    if (planProducer === undefined || planProducer.descriptor.kind !== 'constant') {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture must identify exactly one source Constant Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntries = captureIndex.debugByCaptureId.get(captureId) ?? [];
    if (
      debugEntries.length !== 1 ||
      debugEntries[0]!.producerKind !== 'constant' ||
      stableData(debugEntries[0]!.descriptor) !== stableData(planProducer.descriptor)
    ) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture does not identify exactly one matching physical Constant Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntry = debugEntries[0]!;
    if (!sameSourceSpan(candidate.source, planProducer.descriptor.source)) {
      fail(
        'CP1001',
        `${path}.source`,
        'captured provenance does not match its source Constant Producer.',
        planProducer.descriptor.source,
      );
    }
    const registration = inspectConstantConfigurationTemplate(
      candidate.template,
      `${path}.template`,
    );
    if (registration.session !== source.session) {
      fail(
        'CP1001',
        `${path}.template`,
        'captured template belongs to a different parameter session.',
        candidate.source as SourceSpan,
      );
    }
    const template = candidate.template as ConstantConfigurationTemplate;
    const resolvedTemplate = createConstantConfigurationTemplate(source.session, {
      isOn: template.isOn,
      sections: template.sections,
    });
    const { reference: captureReference, producerIndex } =
      createExecutedProducerCaptureReferenceFromIndex(
        execution,
        captureId,
        captureIndex,
        '$.captures.captureId',
      );
    captures.push({
      index: planProducer.index,
      entry: { key: captureId, kind: 'constant', template: resolvedTemplate },
      capture: { key: captureId, captureId: captureReference },
      producerId: debugEntry.id,
      producerIndex,
    });
  });

  source.deciderTemplates.forEach((candidate, index) => {
    const path = `$.deciderTemplates[${index}]`;
    if (
      !isDataRecord(candidate) ||
      !hasExactDataKeys(candidate, ['captureId', 'template', 'source'])
    ) {
      fail('CP1000', path, 'malformed captured Decider template.');
    }
    const captureId = candidate.captureId;
    if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > 128) {
      fail('CP1000', `${path}.captureId`, 'expected a non-empty bounded Producer capture ID.');
    }
    if (seenCaptures.has(captureId)) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'configuration capture IDs must be unique.',
        candidate.source as SourceSpan,
      );
    }
    seenCaptures.add(captureId);

    const planProducer = planCaptureFor(captureIndex, captureId);
    if (planProducer === undefined || planProducer.descriptor.kind !== 'decider') {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture must identify exactly one source Decider Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntries = captureIndex.debugByCaptureId.get(captureId) ?? [];
    if (
      debugEntries.length !== 1 ||
      debugEntries[0]!.producerKind !== 'decider' ||
      stableData(debugEntries[0]!.descriptor) !== stableData(planProducer.descriptor)
    ) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture does not identify exactly one matching physical Decider Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntry = debugEntries[0]!;
    if (!sameSourceSpan(candidate.source, planProducer.descriptor.source)) {
      fail(
        'CP1001',
        `${path}.source`,
        'captured provenance does not match its source Decider Producer.',
        planProducer.descriptor.source,
      );
    }
    const registration = inspectDeciderConfigurationTemplate(
      candidate.template,
      `${path}.template`,
    );
    if (registration.session !== source.session) {
      fail(
        'CP1001',
        `${path}.template`,
        'captured template belongs to a different parameter session.',
        candidate.source as SourceSpan,
      );
    }
    const template = candidate.template as DeciderConfigurationTemplate;
    const resolvedTemplate = createDeciderConfigurationTemplate(source.session, {
      condition: resolveCapturedDeciderCondition(
        template.condition,
        source.plan,
        execution,
        `${path}.template.condition`,
        candidate.source as SourceSpan,
      ),
      outputs: template.outputs.map((output, outputIndex) =>
        resolveCapturedDeciderOutput(
          output,
          source.plan,
          execution,
          `${path}.template.outputs[${outputIndex}]`,
          candidate.source as SourceSpan,
        ),
      ),
      ...(template.elseOutputs === undefined
        ? {}
        : {
            elseOutputs: template.elseOutputs.map((output, outputIndex) =>
              resolveCapturedDeciderOutput(
                output,
                source.plan,
                execution,
                `${path}.template.elseOutputs[${outputIndex}]`,
                candidate.source as SourceSpan,
              ),
            ),
          }),
    });
    const { reference: captureReference, producerIndex } =
      createExecutedProducerCaptureReferenceFromIndex(
        execution,
        captureId,
        captureIndex,
        '$.captures.captureId',
      );
    captures.push({
      index: planProducer.index,
      entry: { key: captureId, kind: 'decider', template: resolvedTemplate },
      capture: { key: captureId, captureId: captureReference },
      producerId: debugEntry.id,
      producerIndex,
    });
  });

  source.selectorTemplates.forEach((candidate, index) => {
    const path = `$.selectorTemplates[${index}]`;
    if (
      !isDataRecord(candidate) ||
      !hasExactDataKeys(candidate, ['captureId', 'template', 'source'])
    ) {
      fail('CP1000', path, 'malformed captured Selector template.');
    }
    const captureId = candidate.captureId;
    if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > 128) {
      fail('CP1000', `${path}.captureId`, 'expected a non-empty bounded Producer capture ID.');
    }
    if (seenCaptures.has(captureId)) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'Selector capture IDs must be unique.',
        candidate.source as SourceSpan,
      );
    }
    seenCaptures.add(captureId);

    const planProducer = planCaptureFor(captureIndex, captureId);
    if (planProducer === undefined || planProducer.descriptor.kind !== 'selector') {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture must identify exactly one source Selector Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntries = captureIndex.debugByCaptureId.get(captureId) ?? [];
    if (
      debugEntries.length !== 1 ||
      debugEntries[0]!.producerKind !== 'selector' ||
      stableData(debugEntries[0]!.descriptor) !== stableData(planProducer.descriptor)
    ) {
      fail(
        'CP1001',
        `${path}.captureId`,
        'capture does not identify exactly one matching physical Selector Producer.',
        candidate.source as SourceSpan,
      );
    }
    const debugEntry = debugEntries[0]!;
    if (!sameSourceSpan(candidate.source, planProducer.descriptor.source)) {
      fail(
        'CP1001',
        `${path}.source`,
        'captured provenance does not match its source Selector Producer.',
        planProducer.descriptor.source,
      );
    }
    const registration = inspectSelectorConfigurationTemplate(
      candidate.template,
      `${path}.template`,
    );
    if (registration.session !== source.session) {
      fail(
        'CP1001',
        `${path}.template`,
        'captured template belongs to a different parameter session.',
        candidate.source as SourceSpan,
      );
    }
    const template = candidate.template as SelectorConfigurationTemplate;
    const input = resolveCapturedNetworkReference(
      template.input,
      source.plan,
      execution,
      `${path}.template.input`,
      candidate.source as SourceSpan,
    );
    const resolvedTemplate =
      template.operation === 'select'
        ? createSelectorConfigurationTemplate(source.session, {
            operation: 'select',
            input,
            selectMax: template.selectMax,
            index: template.index,
          })
        : createSelectorConfigurationTemplate(source.session, {
            operation: 'count',
            input,
            output: template.output,
          });
    const { reference: captureReference, producerIndex } =
      createExecutedProducerCaptureReferenceFromIndex(
        execution,
        captureId,
        captureIndex,
        '$.captures.captureId',
      );
    captures.push({
      index: planProducer.index,
      entry: { key: captureId, kind: 'selector', template: resolvedTemplate },
      capture: { key: captureId, captureId: captureReference },
      producerId: debugEntry.id,
      producerIndex,
    });
  });

  captures.sort((left, right) => left.index - right.index);
  const seenProducerIds = new Set<ProducerId>();
  for (const capture of captures) {
    if (seenProducerIds.has(capture.producerId)) {
      fail(
        'CP1001',
        '$.configurationTemplates',
        'multiple templates identify the same physical Producer.',
      );
    }
    seenProducerIds.add(capture.producerId);
  }
  const configurationSet = createBlueprintConfigurationSet(
    source.session,
    captures.map(({ entry }) => entry),
  );
  const bound = bindExecutedPlanConfigurationSetWithConfigurations(
    execution,
    configurationSet,
    captures.map(({ capture }) => capture),
    bindingsValue,
    captureIndex,
    recipeIngredientResolutions,
    numericExpressionOriginalFor,
    signalPropertyFor,
  );
  const capturesById = new Map(captures.map((capture) => [capture.capture.key, capture] as const));
  const captureRelations = bound.configurations.map((configuration) => {
    const capture = capturesById.get(configuration.key);
    if (capture === undefined || capture.entry.kind !== configuration.kind) {
      fail(
        'CP1001',
        '$.configurationTemplates',
        'bound configuration no longer matches its validated capture relation.',
      );
    }
    return Object.freeze({
      captureId: configuration.key,
      planIndex: capture.index,
      producerId: capture.producerId,
      producerIndex: capture.producerIndex,
      kind: configuration.kind,
      configuration,
    });
  });
  return Object.freeze({ bound, captureRelations: Object.freeze(captureRelations) });
}

/** Internal source-compilation seam that carries validated relations to Plan materialization. */
export function bindCapturedSourceConfigurationTemplatesWithRelations(
  source: ExecutedElaborationWithBlueprintParameters,
  execution: ExecutedDirectPlan,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
) {
  const { bound, captureRelations } = bindCapturedSourceConfigurationTemplatesInternal(
    source,
    execution,
    bindingsValue,
    recipeIngredientResolutions,
    numericExpressionOriginalFor,
    signalPropertyFor,
  );
  return Object.freeze({ ...bound, captureRelations });
}

/** Binds source-captured templates and returns their concrete NCIR plus configurations. */
export function bindCapturedSourceConfigurationTemplatesWithConfigurations(
  source: ExecutedElaborationWithBlueprintParameters,
  execution: ExecutedDirectPlan,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
) {
  return bindCapturedSourceConfigurationTemplatesInternal(
    source,
    execution,
    bindingsValue,
    recipeIngredientResolutions,
    numericExpressionOriginalFor,
    signalPropertyFor,
  ).bound;
}

/** Binds source-captured templates and returns only their concrete NCIR replacement. */
export function bindCapturedSourceConfigurationTemplates(
  source: ExecutedElaborationWithBlueprintParameters,
  execution: ExecutedDirectPlan,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
) {
  return bindCapturedSourceConfigurationTemplatesWithConfigurations(
    source,
    execution,
    bindingsValue,
    recipeIngredientResolutions,
    numericExpressionOriginalFor,
    signalPropertyFor,
  ).circuit;
}
