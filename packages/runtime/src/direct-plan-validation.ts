import type {
  DirectElaborationPlan,
  DirectPlanCapabilityUse,
  DirectPlanDebugInstance,
  DirectPlanDebugValue,
  DirectPlanNetwork,
  DirectPlanNetworkAlias,
  DirectPlanProducer,
  DirectPlanSelector,
  PlanArithmeticOperand,
  PlanAttachment,
  PlanDeciderCondition,
  PlanNetworkRef,
} from '@comblang/compiler/direct-plan-schema';
import type { ArithmeticOperation, LogicalArithmeticOutput } from '@comblang/compiler';
import {
  Signal,
  canonicalizeConstantConfiguration,
  circuitConstant,
  type SignalId,
  type SignalType,
} from '@comblang/factorio';
import {
  diagnosticCategories,
  diagnosticSeverities,
  type Diagnostic,
  type SourceSpan,
} from '@comblang/shared';
import type { EntityId } from '@comblang/compiler/entity';
import type { PlacementOrigin } from '@comblang/compiler/ir';

export interface ValidatedDirectPlanEnvelope {
  readonly plan: DirectElaborationPlan;
  readonly declarations: ReadonlyMap<string, DirectPlanNetwork>;
  readonly aliases: readonly DirectPlanNetworkAlias[];
  readonly capabilityUses: readonly DirectPlanCapabilityUse[];
}

export interface DirectPlanEnvelopeValidationResult {
  readonly value?: ValidatedDirectPlanEnvelope;
  readonly diagnostics: readonly Diagnostic[];
}

function failure(
  code: string,
  message: string,
  span?: SourceSpan,
): DirectPlanEnvelopeValidationResult {
  return {
    diagnostics: [{ code, severity: 'error', message, ...(span === undefined ? {} : { span }) }],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function dataRecordError(value: unknown, path: string): string | undefined {
  if (!isRecord(value) || Array.isArray(value)) return `${path}: expected a data record.`;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    return `${path}: expected a plain data record.`;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return `${path}: symbol keys are not allowed.`;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor))
      return `${path}: accessors are not allowed.`;
  }
  return undefined;
}

function dataArrayError(value: unknown, path: string): string | undefined {
  if (!Array.isArray(value)) return `${path}: expected an array.`;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined) return `${path}: array holes are not allowed.`;
    if (!('value' in descriptor)) return `${path}: accessors are not allowed.`;
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return `${path}: symbol keys are not allowed.`;
  }
  return undefined;
}

function descriptorSpan(
  value: unknown,
  key: 'source' | 'provenance' | 'consumedAt',
): SourceSpan | undefined {
  if (!isRecord(value)) return undefined;
  const valueSpan = value[key];
  if (!isRecord(valueSpan)) return undefined;
  return typeof valueSpan.fileId === 'string' &&
    valueSpan.fileId.length > 0 &&
    Number.isSafeInteger(valueSpan.start) &&
    Number.isSafeInteger(valueSpan.end) &&
    Number(valueSpan.start) >= 0 &&
    Number(valueSpan.end) >= Number(valueSpan.start)
    ? (valueSpan as unknown as SourceSpan)
    : undefined;
}

function isInstancePath(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((segment) => typeof segment === 'string' && segment.length > 0)
  );
}

function payloadFailure(path: string, message: string, span?: SourceSpan) {
  return failure('RT1001', `${path}: ${message}`, span);
}

function exactDataFieldsError(
  record: Record<string, unknown>,
  path: string,
  fields: readonly string[],
): string | undefined {
  const keys = Reflect.ownKeys(record);
  return keys.length === fields.length && fields.every((field) => Object.hasOwn(record, field))
    ? undefined
    : `${path}: expected exactly the fields ${fields.join(', ')}.`;
}

function validateCopperWireShape(
  value: unknown,
  path: string,
): DirectPlanEnvelopeValidationResult | undefined {
  const wireError = dataRecordError(value, path);
  if (wireError !== undefined) return failure('RT1001', wireError);
  if (!isRecord(value)) return payloadFailure(path, 'expected a copper wire record.');
  const wireFieldsError = exactDataFieldsError(value, path, ['from', 'to', 'provenance']);
  if (wireFieldsError !== undefined) return failure('RT1001', wireFieldsError);

  for (const key of ['from', 'to'] as const) {
    const endpointPath = `${path}.${key}`;
    const candidate = value[key];
    const endpointError = dataRecordError(candidate, endpointPath);
    if (endpointError !== undefined) return failure('RT1001', endpointError);
    if (!isRecord(candidate))
      return payloadFailure(endpointPath, 'expected a copper endpoint record.');
    const fieldsError = exactDataFieldsError(candidate, endpointPath, [
      'entityId',
      'nativeWireConnectorId',
    ]);
    if (fieldsError !== undefined) return failure('RT1001', fieldsError);
    if (typeof candidate.entityId !== 'string' || candidate.entityId.length === 0)
      return payloadFailure(`${endpointPath}.entityId`, 'expected a non-empty Entity ID.');
    if (candidate.nativeWireConnectorId !== 5 && candidate.nativeWireConnectorId !== 6)
      return payloadFailure(`${endpointPath}.nativeWireConnectorId`, 'expected copper ID 5 or 6.');
  }

  const provenancePath = `${path}.provenance`;
  const provenance = value.provenance;
  const provenanceError = dataRecordError(provenance, provenancePath);
  if (provenanceError !== undefined) return failure('RT1001', provenanceError);
  if (!isRecord(provenance)) return payloadFailure(provenancePath, 'expected copper provenance.');
  const provenanceFieldsError = exactDataFieldsError(provenance, provenancePath, [
    'source',
    'instancePath',
    'operationOrdinal',
  ]);
  if (provenanceFieldsError !== undefined) return failure('RT1001', provenanceFieldsError);

  const sourcePath = `${provenancePath}.source`;
  const sourceError = dataRecordError(provenance.source, sourcePath);
  if (sourceError !== undefined) return failure('RT1001', sourceError);
  if (!isRecord(provenance.source)) return payloadFailure(sourcePath, 'expected a source span.');
  const sourceFieldsError = exactDataFieldsError(provenance.source, sourcePath, [
    'fileId',
    'start',
    'end',
  ]);
  if (sourceFieldsError !== undefined) return failure('RT1001', sourceFieldsError);
  if (descriptorSpan({ source: provenance.source }, 'source') === undefined)
    return payloadFailure(sourcePath, 'invalid source span.');

  const instancePathPath = `${provenancePath}.instancePath`;
  const instancePath = provenance.instancePath;
  const instancePathError = dataArrayError(instancePath, instancePathPath);
  if (instancePathError !== undefined) return failure('RT1001', instancePathError);
  if (
    !Array.isArray(instancePath) ||
    Object.getPrototypeOf(instancePath) !== Array.prototype ||
    Reflect.ownKeys(instancePath).some(
      (key) =>
        key !== 'length' &&
        (typeof key !== 'string' ||
          !/^(0|[1-9][0-9]*)$/.test(key) ||
          Number(key) >= instancePath.length),
    ) ||
    !isInstancePath(instancePath)
  )
    return payloadFailure(instancePathPath, 'expected a dense plain string path.');
  if (
    !Number.isSafeInteger(provenance.operationOrdinal) ||
    Number(provenance.operationOrdinal) <= 0
  )
    return payloadFailure(
      `${provenancePath}.operationOrdinal`,
      'expected a positive safe operation ordinal.',
    );
  return undefined;
}

function validateMandatoryCircuitWireShape(
  value: unknown,
  path: string,
): DirectPlanEnvelopeValidationResult | undefined {
  const wireError = dataRecordError(value, path);
  if (wireError !== undefined) return failure('RT1001', wireError);
  if (!isRecord(value)) return payloadFailure(path, 'expected a mandatory circuit wire record.');
  const wireFieldsError = exactDataFieldsError(value, path, ['from', 'to', 'provenance']);
  if (wireFieldsError !== undefined) return failure('RT1001', wireFieldsError);

  for (const key of ['from', 'to'] as const) {
    const endpointPath = `${path}.${key}`;
    const endpoint = value[key];
    const endpointError = dataRecordError(endpoint, endpointPath);
    if (endpointError !== undefined) return failure('RT1001', endpointError);
    if (!isRecord(endpoint)) return payloadFailure(endpointPath, 'expected a circuit endpoint.');
    const endpointFieldsError = exactDataFieldsError(endpoint, endpointPath, [
      'target',
      'nativeWireConnectorId',
    ]);
    if (endpointFieldsError !== undefined) return failure('RT1001', endpointFieldsError);
    const targetPath = `${endpointPath}.target`;
    const targetError = dataRecordError(endpoint.target, targetPath);
    if (targetError !== undefined) return failure('RT1001', targetError);
    if (!isRecord(endpoint.target)) return payloadFailure(targetPath, 'expected a target record.');
    const targetField = endpoint.target.kind === 'entity' ? 'entityId' : 'captureId';
    const kind = endpoint.target.kind;
    if (kind !== 'entity' && kind !== 'producer')
      return payloadFailure(`${targetPath}.kind`, 'expected entity or producer.');
    const targetFieldsError = exactDataFieldsError(endpoint.target, targetPath, [
      'kind',
      targetField,
    ]);
    if (targetFieldsError !== undefined) return failure('RT1001', targetFieldsError);
    if (
      typeof endpoint.target[targetField] !== 'string' ||
      endpoint.target[targetField].length === 0
    )
      return payloadFailure(`${targetPath}.${targetField}`, 'expected a non-empty identity.');
    if (![1, 2, 3, 4].includes(endpoint.nativeWireConnectorId as number))
      return payloadFailure(
        `${endpointPath}.nativeWireConnectorId`,
        'expected circuit ID 1 through 4.',
      );
  }

  const provenancePath = `${path}.provenance`;
  const provenanceError = dataRecordError(value.provenance, provenancePath);
  if (provenanceError !== undefined) return failure('RT1001', provenanceError);
  if (!isRecord(value.provenance))
    return payloadFailure(provenancePath, 'expected circuit wire provenance.');
  const provenanceFieldsError = exactDataFieldsError(value.provenance, provenancePath, [
    'source',
    'instancePath',
    'operationOrdinal',
  ]);
  if (provenanceFieldsError !== undefined) return failure('RT1001', provenanceFieldsError);
  const sourcePath = `${provenancePath}.source`;
  const sourceError = dataRecordError(value.provenance.source, sourcePath);
  if (sourceError !== undefined) return failure('RT1001', sourceError);
  if (!isRecord(value.provenance.source))
    return payloadFailure(sourcePath, 'expected a source span.');
  const sourceFieldsError = exactDataFieldsError(value.provenance.source, sourcePath, [
    'fileId',
    'start',
    'end',
  ]);
  if (sourceFieldsError !== undefined) return failure('RT1001', sourceFieldsError);
  if (descriptorSpan({ source: value.provenance.source }, 'source') === undefined)
    return payloadFailure(sourcePath, 'invalid source span.');
  const instancePathError = dataArrayError(
    value.provenance.instancePath,
    `${provenancePath}.instancePath`,
  );
  if (instancePathError !== undefined) return failure('RT1001', instancePathError);
  if (!isInstancePath(value.provenance.instancePath))
    return payloadFailure(`${provenancePath}.instancePath`, 'expected a dense plain string path.');
  if (
    !Number.isSafeInteger(value.provenance.operationOrdinal) ||
    Number(value.provenance.operationOrdinal) <= 0
  )
    return payloadFailure(
      `${provenancePath}.operationOrdinal`,
      'expected a positive safe operation ordinal.',
    );
  return undefined;
}

const maximumPlanCollectionLength = 100_000;

function exceedsLimit(value: readonly unknown[]): boolean {
  return value.length > maximumPlanCollectionLength;
}

const signalTypes = new Set([
  'item',
  'fluid',
  'virtual',
  'entity',
  'recipe',
  'space-location',
  'asteroid-chunk',
  'quality',
]);

const arithmeticOperations = new Set([
  'add',
  'subtract',
  'multiply',
  'divide',
  'modulo',
  'power',
  'left-shift',
  'right-shift',
  'bit-and',
  'bit-or',
  'bit-xor',
]);

const comparators = new Set(['>', '<', '=', '>=', '<=', '!=']);
const maximumNestedConditionDepth = 128;
const maximumNestedDebugDepth = 128;

function isCircuitValue(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) && Number(value) >= -2_147_483_648 && Number(value) <= 2_147_483_647
  );
}

function isSignalId(value: unknown): boolean {
  if (
    isRecord(value) &&
    typeof value.type === 'string' &&
    signalTypes.has(value.type) &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    (value.quality === undefined || (typeof value.quality === 'string' && value.quality.length > 0))
  ) {
    try {
      Signal(value.type as SignalType, value.name, value.quality as string | undefined);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function validateNetworkRef(
  value: Record<string, unknown>,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  if (value.refKind === 'single') {
    if (typeof value.network === 'string' && declarations.has(value.network)) return undefined;
    return failure('RT1003', `${path}: invalid or unknown input Network.`, span);
  }
  if (value.refKind === 'pair') {
    const networks = value.networks;
    if (
      Array.isArray(networks) &&
      networks.length === 2 &&
      networks[0] !== networks[1] &&
      networks.every((network) => typeof network === 'string' && declarations.has(network))
    )
      return undefined;
    return failure('RT1003', `${path}: invalid or unknown input Network pair.`, span);
  }
  return payloadFailure(`${path}.refKind`, 'unknown Network reference tag.', span);
}

function validateArithmeticOperand(
  value: unknown,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  if (!isRecord(value)) return payloadFailure(path, 'expected an arithmetic operand.', span);
  if (value.kind === 'constant')
    return isCircuitValue(value.value)
      ? undefined
      : payloadFailure(`${path}.value`, 'expected a signed int32 circuit value.', span);
  if (value.kind === 'signal' && !isSignalId(value.signal))
    return payloadFailure(`${path}.signal`, 'expected a valid SignalID.', span);
  if (value.kind !== 'signal' && value.kind !== 'each')
    return payloadFailure(`${path}.kind`, 'unknown arithmetic operand tag.', span);
  return validateNetworkRef(value, path, declarations, span);
}

function validateArithmeticProducer(
  producer: Record<string, unknown>,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  const left = validateArithmeticOperand(producer.left, `${path}.left`, declarations, span);
  if (left !== undefined) return left;
  if (typeof producer.operation !== 'string' || !arithmeticOperations.has(producer.operation))
    return payloadFailure(`${path}.operation`, 'unknown arithmetic operation.', span);
  const right = validateArithmeticOperand(producer.right, `${path}.right`, declarations, span);
  if (right !== undefined) return right;
  if (!isRecord(producer.output))
    return payloadFailure(`${path}.output`, 'expected an arithmetic output.', span);
  if (producer.output.kind === 'each') return undefined;
  if (producer.output.kind === 'signal' && isSignalId(producer.output.signal)) return undefined;
  return payloadFailure(`${path}.output`, 'invalid arithmetic output.', span);
}

function validateDeciderCondition(
  value: unknown,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
  depth = 0,
  budget = { remaining: 100_000 },
): DirectPlanEnvelopeValidationResult | undefined {
  if (depth > maximumNestedConditionDepth)
    return payloadFailure(
      path,
      `condition nesting exceeds the ${maximumNestedConditionDepth} level limit.`,
      span,
    );
  budget.remaining -= 1;
  if (budget.remaining < 0)
    return payloadFailure(path, 'condition tree exceeds the 100000 node limit.', span);
  if (!isRecord(value)) return payloadFailure(path, 'expected a Decider condition.', span);
  if (value.kind === 'and' || value.kind === 'or') {
    if (!Array.isArray(value.conditions))
      return payloadFailure(`${path}.conditions`, 'expected a condition array.', span);
    if (exceedsLimit(value.conditions))
      return payloadFailure(`${path}.conditions`, 'condition array exceeds the item limit.', span);
    for (const [index, child] of value.conditions.entries()) {
      const invalid = validateDeciderCondition(
        child,
        `${path}.conditions[${index}]`,
        declarations,
        span,
        depth + 1,
        budget,
      );
      if (invalid !== undefined) return invalid;
    }
    return undefined;
  }
  if (typeof value.comparator !== 'string' || !comparators.has(value.comparator))
    return payloadFailure(`${path}.comparator`, 'unknown Decider comparator.', span);
  if (value.kind === 'compare-inputs') {
    for (const side of ['left', 'right'] as const) {
      const operandPath = `${path}.${side}`;
      const operand = value[side];
      if (!isRecord(operand))
        return payloadFailure(operandPath, 'expected a Decider input operand.', span);
      if (operand.kind === 'signal') {
        if (!isSignalId(operand.signal))
          return payloadFailure(`${operandPath}.signal`, 'expected a valid SignalID.', span);
      } else if (operand.kind === 'wildcard') {
        if (
          operand.wildcard !== 'each' &&
          (side === 'right' ||
            (operand.wildcard !== 'anything' && operand.wildcard !== 'everything'))
        )
          return payloadFailure(
            `${operandPath}.wildcard`,
            'unknown or unsupported Decider wildcard.',
            span,
          );
      } else {
        return payloadFailure(`${operandPath}.kind`, 'unknown Decider input operand.', span);
      }
      const invalid = validateNetworkRef(operand, operandPath, declarations, span);
      if (invalid !== undefined) return invalid;
    }
    return undefined;
  }
  if (
    value.kind !== 'compare-each' &&
    value.kind !== 'compare-signal' &&
    value.kind !== 'compare-wildcard'
  )
    return payloadFailure(`${path}.kind`, 'unknown Decider condition tag.', span);
  if (!isCircuitValue(value.constant))
    return payloadFailure(`${path}.constant`, 'expected a signed int32 circuit value.', span);
  if (value.kind === 'compare-signal' && !isSignalId(value.signal))
    return payloadFailure(`${path}.signal`, 'expected a valid SignalID.', span);
  if (
    value.kind === 'compare-wildcard' &&
    value.wildcard !== 'anything' &&
    value.wildcard !== 'everything'
  )
    return payloadFailure(`${path}.wildcard`, 'unknown Decider wildcard.', span);
  return validateNetworkRef(value, path, declarations, span);
}

function validateDeciderOutput(
  value: unknown,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  if (!isRecord(value)) return payloadFailure(path, 'expected a Decider output.', span);
  if (value.kind === 'each-constant') {
    if (!isCircuitValue(value.value))
      return payloadFailure(`${path}.value`, 'expected a signed int32 circuit value.', span);
    if (!Object.hasOwn(value, 'input')) return undefined;
    if (!isRecord(value.input))
      return payloadFailure(`${path}.input`, 'expected a Network reference.', span);
    return validateNetworkRef(value.input, `${path}.input`, declarations, span);
  }
  if (value.kind === 'wildcard-constant') {
    if (value.wildcard !== 'anything' && value.wildcard !== 'everything')
      return payloadFailure(`${path}.wildcard`, 'unknown Decider wildcard.', span);
    if (!isCircuitValue(value.value))
      return payloadFailure(`${path}.value`, 'expected a signed int32 circuit value.', span);
    if (!Object.hasOwn(value, 'input')) return undefined;
    if (!isRecord(value.input))
      return payloadFailure(`${path}.input`, 'expected a Network reference.', span);
    return validateNetworkRef(value.input, `${path}.input`, declarations, span);
  }
  if (value.kind === 'signal-constant') {
    if (!isSignalId(value.signal))
      return payloadFailure(`${path}.signal`, 'expected a valid SignalID.', span);
    if (!isCircuitValue(value.value))
      return payloadFailure(`${path}.value`, 'expected a signed int32 circuit value.', span);
    if (!Object.hasOwn(value, 'input')) return undefined;
    if (!isRecord(value.input))
      return payloadFailure(`${path}.input`, 'expected a Network reference.', span);
    return validateNetworkRef(value.input, `${path}.input`, declarations, span);
  }
  if (value.kind === 'signal' && !isSignalId(value.signal))
    return payloadFailure(`${path}.signal`, 'expected a valid SignalID.', span);
  if (value.kind === 'wildcard' && value.wildcard !== 'anything' && value.wildcard !== 'everything')
    return payloadFailure(`${path}.wildcard`, 'unknown Decider wildcard.', span);
  if (value.kind !== 'each' && value.kind !== 'signal' && value.kind !== 'wildcard')
    return payloadFailure(`${path}.kind`, 'unknown Decider output tag.', span);
  return validateNetworkRef(value, path, declarations, span);
}

function validateDeciderProducer(
  producer: Record<string, unknown>,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  if (producer.nativeAssetReference !== undefined) {
    const reference = producer.nativeAssetReference;
    const referencePath = `${path}.nativeAssetReference`;
    if (!isRecord(reference))
      return payloadFailure(referencePath, 'expected a native Decider asset reference.', span);
    const expectedKeys = new Set([
      'assetId',
      'sha256',
      'redNetwork',
      'greenNetwork',
      'producerIdentity',
      'usesEach',
    ]);
    if (
      Reflect.ownKeys(reference).some((key) => typeof key !== 'string' || !expectedKeys.has(key)) ||
      [...expectedKeys].some((key) => !Object.hasOwn(reference, key))
    ) {
      return payloadFailure(
        referencePath,
        'native Decider asset reference has invalid fields.',
        span,
      );
    }
    if (typeof reference.assetId !== 'string' || reference.assetId.length === 0)
      return payloadFailure(`${referencePath}.assetId`, 'expected a non-empty asset ID.', span);
    if (typeof reference.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(reference.sha256))
      return payloadFailure(`${referencePath}.sha256`, 'expected a SHA-256 digest.', span);
    if (
      typeof reference.redNetwork !== 'string' ||
      typeof reference.greenNetwork !== 'string' ||
      reference.redNetwork === reference.greenNetwork ||
      !declarations.has(reference.redNetwork) ||
      !declarations.has(reference.greenNetwork)
    ) {
      return payloadFailure(
        `${referencePath}.redNetwork`,
        'red and green roles must bind distinct declared Networks.',
        span,
      );
    }
    if (typeof reference.producerIdentity !== 'string' || reference.producerIdentity.length === 0)
      return payloadFailure(
        `${referencePath}.producerIdentity`,
        'expected a source-linked producer identity.',
        span,
      );
    if (
      !reference.producerIdentity.startsWith(`${String(span.fileId)}:${span.start}:${span.end}:`)
    ) {
      return payloadFailure(
        `${referencePath}.producerIdentity`,
        'producer identity must be derived from this source call.',
        span,
      );
    }
    if (typeof reference.usesEach !== 'boolean')
      return payloadFailure(`${referencePath}.usesEach`, 'expected a boolean.', span);
  }
  const condition = validateDeciderCondition(
    producer.condition,
    `${path}.condition`,
    declarations,
    span,
  );
  if (condition !== undefined) return condition;
  const compatibilityOutput = validateDeciderOutput(
    producer.output,
    `${path}.output`,
    declarations,
    span,
  );
  if (compatibilityOutput !== undefined) return compatibilityOutput;
  for (const key of ['outputs', 'elseOutputs'] as const) {
    const outputs = producer[key];
    if (outputs === undefined) continue;
    if (!Array.isArray(outputs) || exceedsLimit(outputs))
      return payloadFailure(`${path}.${key}`, 'expected a bounded output array.', span);
    for (const [index, output] of outputs.entries()) {
      const invalid = validateDeciderOutput(output, `${path}.${key}[${index}]`, declarations, span);
      if (invalid !== undefined) return invalid;
    }
  }
  return undefined;
}

function canonicalNativeDeciderAssetReference(value: unknown) {
  const reference = value as Record<string, unknown>;
  return Object.freeze({
    assetId: reference.assetId as string,
    sha256: (reference.sha256 as string).toLowerCase(),
    redNetwork: reference.redNetwork as string,
    greenNetwork: reference.greenNetwork as string,
    producerIdentity: reference.producerIdentity as string,
    usesEach: reference.usesEach as boolean,
  });
}

function validateConstantProducer(
  producer: Record<string, unknown>,
  path: string,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  const hasOutputs = producer.outputs !== undefined;
  const hasConfiguration = producer.configuration !== undefined;
  if (!hasOutputs && !hasConfiguration) {
    return payloadFailure(
      `${path}.outputs`,
      'expected a bounded constant output array, an exact configuration, or a legacy exact record containing both.',
      span,
    );
  }
  if (hasOutputs) {
    if (!Array.isArray(producer.outputs) || exceedsLimit(producer.outputs))
      return payloadFailure(`${path}.outputs`, 'expected a bounded constant output array.', span);
    for (const [index, output] of producer.outputs.entries()) {
      const outputPath = `${path}.outputs[${index}]`;
      if (!isRecord(output)) return payloadFailure(outputPath, 'expected a constant output.', span);
      if (!isSignalId(output.signal))
        return payloadFailure(`${outputPath}.signal`, 'expected a valid SignalID.', span);
      if (!isCircuitValue(output.value))
        return payloadFailure(
          `${outputPath}.value`,
          'expected a signed int32 circuit value.',
          span,
        );
    }
  }
  if (hasConfiguration) {
    try {
      canonicalizeConstantConfiguration(producer.configuration, undefined, `${path}.configuration`);
    } catch (error) {
      return payloadFailure(
        `${path}.configuration`,
        error instanceof Error ? error.message : 'invalid Constant configuration.',
        span,
      );
    }
  }
  return undefined;
}

function validateSelectorProducer(
  producer: Record<string, unknown>,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  span: SourceSpan,
): DirectPlanEnvelopeValidationResult | undefined {
  if (producer.operation !== 'select' && producer.operation !== 'count')
    return payloadFailure(`${path}.operation`, 'unknown Selector operation.', span);
  const allowed = new Set([
    'kind',
    'input',
    'operation',
    'entityId',
    'bindingName',
    'debugCaptureIds',
    'destinations',
    'source',
    'instancePath',
    'placement',
    'placementOrigin',
    ...(producer.operation === 'select' ? ['selectMax', 'index'] : ['output']),
  ]);
  for (const key of Object.keys(producer)) {
    if (!allowed.has(key))
      return payloadFailure(`${path}.${key}`, 'unknown Selector configuration field.', span);
  }
  const input = producer.input;
  if (!isRecord(input))
    return payloadFailure(`${path}.input`, 'expected a Network reference.', span);
  const invalidInput = validateNetworkRef(input, `${path}.input`, declarations, span);
  if (invalidInput !== undefined) return invalidInput;
  if (producer.operation === 'count') {
    return isSignalId(producer.output)
      ? undefined
      : payloadFailure(`${path}.output`, 'expected a valid SignalID.', span);
  }
  if (typeof producer.selectMax !== 'boolean')
    return payloadFailure(`${path}.selectMax`, 'expected a boolean.', span);
  if (!(
    (typeof producer.index === 'number' && Number.isSafeInteger(producer.index)) ||
    isSignalId(producer.index)
  ))
    return payloadFailure(`${path}.index`, 'expected a safe integer or a valid SignalID.', span);
  return undefined;
}

function validateProducerMetadata(
  producer: Record<string, unknown>,
  path: string,
  span: SourceSpan,
  captureIds: Set<string>,
): DirectPlanEnvelopeValidationResult | undefined {
  if (
    producer.bindingName !== undefined &&
    (typeof producer.bindingName !== 'string' || producer.bindingName.length === 0)
  )
    return payloadFailure(`${path}.bindingName`, 'expected a non-empty string.', span);
  if (producer.debugCaptureIds !== undefined) {
    if (!Array.isArray(producer.debugCaptureIds) || exceedsLimit(producer.debugCaptureIds))
      return payloadFailure(`${path}.debugCaptureIds`, 'expected a bounded string array.', span);
    for (const [index, captureId] of producer.debugCaptureIds.entries()) {
      if (typeof captureId !== 'string' || captureId.length === 0)
        return payloadFailure(
          `${path}.debugCaptureIds[${index}]`,
          'expected a non-empty string.',
          span,
        );
      if (captureIds.has(captureId))
        return payloadFailure(
          `${path}.debugCaptureIds[${index}]`,
          'duplicate Producer debug capture.',
          span,
        );
      captureIds.add(captureId);
    }
  }
  if (producer.placement !== undefined) {
    const placement = producer.placement;
    if (
      !isRecord(placement) ||
      typeof placement.x !== 'number' ||
      !Number.isFinite(placement.x) ||
      typeof placement.y !== 'number' ||
      !Number.isFinite(placement.y) ||
      (placement.direction !== undefined &&
        (!Number.isInteger(placement.direction) ||
          Number(placement.direction) < 0 ||
          Number(placement.direction) > 15))
    )
      return payloadFailure(`${path}.placement`, 'invalid entity placement.', span);
  }
  const originError = validatePlacementOrigin(producer.placementOrigin, `${path}.placementOrigin`);
  if (originError !== undefined) return originError;
  return undefined;
}

function validatePlacementOrigin(
  value: unknown,
  path: string,
): DirectPlanEnvelopeValidationResult | undefined {
  if (value === undefined) return undefined;
  const recordError = dataRecordError(value, path);
  if (recordError !== undefined) return failure('RT1001', recordError);
  if (!isRecord(value)) return payloadFailure(path, 'expected a placement-origin record.');
  const allowed = new Set(['kind', 'source', 'receiver', 'arguments', 'instancePath', 'reason']);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key))
      return payloadFailure(path, 'placement origin contains an unknown field.');
  }
  if (value.kind !== 'direct' && value.kind !== 'inherited' && value.kind !== 'unavailable')
    return payloadFailure(`${path}.kind`, 'unknown placement-origin kind.');
  if (!isInstancePath(value.instancePath))
    return payloadFailure(`${path}.instancePath`, 'invalid placement-origin instance path.');
  for (const key of ['source', 'receiver'] as const) {
    if (value[key] === undefined) continue;
    const source = descriptorSpan({ source: value[key] }, 'source');
    if (source === undefined || source.start === source.end)
      return payloadFailure(`${path}.${key}`, 'expected a non-empty source span.');
  }
  if (value.kind === 'direct' && descriptorSpan({ source: value.source }, 'source') === undefined)
    return payloadFailure(`${path}.source`, 'a direct placement origin requires a call span.');
  if (value.kind === 'direct' && descriptorSpan({ source: value.receiver }, 'source') === undefined)
    return payloadFailure(
      `${path}.receiver`,
      'a direct placement origin requires a receiver span.',
    );
  if (value.arguments !== undefined) {
    if (!Array.isArray(value.arguments) || value.arguments.length < 2 || value.arguments.length > 3)
      return payloadFailure(`${path}.arguments`, 'expected two or three argument spans.');
    for (const [index, argument] of value.arguments.entries()) {
      const source = descriptorSpan({ source: argument }, 'source');
      if (source === undefined || source.start === source.end)
        return payloadFailure(`${path}.arguments[${index}]`, 'expected a non-empty source span.');
    }
  }
  if (
    value.reason !== undefined &&
    value.reason !== 'spread-arguments' &&
    value.reason !== 'method-extraction' &&
    value.reason !== 'dynamic-member' &&
    value.reason !== 'inherited'
  )
    return payloadFailure(`${path}.reason`, 'unknown placement-origin reason.');
  if (value.kind === 'unavailable' && value.reason === undefined)
    return payloadFailure(`${path}.reason`, 'an unavailable origin requires a reason.');
  if (value.reason === 'spread-arguments' && value.arguments !== undefined)
    return payloadFailure(
      `${path}.arguments`,
      'spread arguments cannot have individual source spans.',
    );
  if (
    (value.reason === 'method-extraction' || value.reason === 'dynamic-member') &&
    (value.kind !== 'unavailable' || value.receiver !== undefined || value.arguments !== undefined)
  )
    return payloadFailure(path, `${value.reason} origin cannot claim receiver or argument spans.`);
  return undefined;
}

function validateDebugValue(
  value: unknown,
  path: string,
  declarations: ReadonlyMap<string, DirectPlanNetwork>,
  captureIds: ReadonlySet<string>,
  span: SourceSpan,
  depth = 0,
  budget = { remaining: 100_000 },
): DirectPlanEnvelopeValidationResult | undefined {
  if (depth > maximumNestedDebugDepth)
    return payloadFailure(
      path,
      `debug value nesting exceeds the ${maximumNestedDebugDepth} level limit.`,
      span,
    );
  budget.remaining -= 1;
  if (budget.remaining < 0)
    return payloadFailure(path, 'debug value exceeds the 100000 node limit.', span);
  if (!isRecord(value)) return payloadFailure(path, 'expected a debug value.', span);
  if (value.kind === 'network')
    return typeof value.network === 'string' && declarations.has(value.network)
      ? undefined
      : failure('RT1003', `${path}.network: unknown debug Network.`, span);
  if (value.kind === 'producer')
    return typeof value.captureId === 'string' && captureIds.has(value.captureId)
      ? undefined
      : payloadFailure(`${path}.captureId`, 'unknown Producer debug capture.', span);
  if (value.kind === 'entity') return undefined;
  if (value.kind === 'undefined') return undefined;
  if (value.kind === 'literal') {
    const literal = value.value;
    return literal === null ||
      typeof literal === 'string' ||
      typeof literal === 'boolean' ||
      (typeof literal === 'number' && Number.isFinite(literal))
      ? undefined
      : payloadFailure(`${path}.value`, 'invalid debug literal.', span);
  }
  if (value.kind === 'array') {
    if (!Array.isArray(value.values) || exceedsLimit(value.values))
      return payloadFailure(`${path}.values`, 'expected a bounded debug value array.', span);
    for (const [index, item] of value.values.entries()) {
      const invalid = validateDebugValue(
        item,
        `${path}.values[${index}]`,
        declarations,
        captureIds,
        span,
        depth + 1,
        budget,
      );
      if (invalid !== undefined) return invalid;
    }
    return undefined;
  }
  if (value.kind === 'object') {
    if (!Array.isArray(value.entries) || exceedsLimit(value.entries))
      return payloadFailure(`${path}.entries`, 'expected a bounded debug entry array.', span);
    const keys = new Set<string>();
    for (const [index, entry] of value.entries.entries()) {
      const entryPath = `${path}.entries[${index}]`;
      if (!isRecord(entry) || typeof entry.key !== 'string')
        return payloadFailure(entryPath, 'expected a named debug entry.', span);
      if (keys.has(entry.key))
        return payloadFailure(`${entryPath}.key`, 'duplicate debug object key.', span);
      keys.add(entry.key);
      const invalid = validateDebugValue(
        entry.value,
        `${entryPath}.value`,
        declarations,
        captureIds,
        span,
        depth + 1,
        budget,
      );
      if (invalid !== undefined) return invalid;
    }
    return undefined;
  }
  return payloadFailure(`${path}.kind`, 'unknown debug value tag.', span);
}

function validateDiagnostic(
  value: unknown,
  path: string,
): DirectPlanEnvelopeValidationResult | undefined {
  if (
    !isRecord(value) ||
    typeof value.code !== 'string' ||
    value.code.length === 0 ||
    !diagnosticSeverities.includes(value.severity as (typeof diagnosticSeverities)[number]) ||
    typeof value.message !== 'string'
  )
    return payloadFailure(path, 'invalid diagnostic.');
  if (value.ruleId !== undefined && (typeof value.ruleId !== 'string' || value.ruleId.length === 0))
    return payloadFailure(`${path}.ruleId`, 'invalid diagnostic rule ID.');
  if (
    value.category !== undefined &&
    !diagnosticCategories.includes(value.category as (typeof diagnosticCategories)[number])
  )
    return payloadFailure(`${path}.category`, 'invalid diagnostic category.');
  if (value.instancePath !== undefined && !isInstancePath(value.instancePath))
    return payloadFailure(`${path}.instancePath`, 'invalid diagnostic instance path.');
  if (value.instancePaths !== undefined) {
    if (
      !Array.isArray(value.instancePaths) ||
      exceedsLimit(value.instancePaths) ||
      value.instancePaths.some((instancePath) => !isInstancePath(instancePath))
    )
      return payloadFailure(`${path}.instancePaths`, 'invalid diagnostic instance paths.');
  }
  if (
    value.occurrences !== undefined &&
    (!Number.isSafeInteger(value.occurrences) || Number(value.occurrences) < 1)
  )
    return payloadFailure(`${path}.occurrences`, 'invalid diagnostic occurrence count.');
  if (value.span !== undefined && descriptorSpan({ source: value.span }, 'source') === undefined)
    return payloadFailure(`${path}.span`, 'invalid source span.');
  if (value.related !== undefined) {
    if (!Array.isArray(value.related) || exceedsLimit(value.related))
      return payloadFailure(`${path}.related`, 'expected a bounded related-information array.');
    for (const [index, related] of value.related.entries()) {
      const relatedPath = `${path}.related[${index}]`;
      if (
        !isRecord(related) ||
        typeof related.message !== 'string' ||
        descriptorSpan({ source: related.span }, 'source') === undefined
      )
        return payloadFailure(relatedPath, 'invalid related diagnostic information.');
    }
  }
  return undefined;
}

function canonicalSpan(value: unknown): SourceSpan {
  const span = value as Record<string, unknown>;
  return Object.freeze({
    fileId: span.fileId as SourceSpan['fileId'],
    start: span.start as number,
    end: span.end as number,
  });
}

function canonicalPlacementOrigin(value: unknown): PlacementOrigin {
  const origin = value as Record<string, unknown>;
  return Object.freeze({
    kind: origin.kind as PlacementOrigin['kind'],
    ...(origin.source === undefined ? {} : { source: canonicalSpan(origin.source) }),
    ...(origin.receiver === undefined ? {} : { receiver: canonicalSpan(origin.receiver) }),
    ...(origin.arguments === undefined
      ? {}
      : { arguments: Object.freeze((origin.arguments as unknown[]).map(canonicalSpan)) }),
    instancePath: canonicalPath(origin.instancePath),
    ...(origin.reason === undefined
      ? {}
      : { reason: origin.reason as NonNullable<PlacementOrigin['reason']> }),
  });
}

function canonicalPath(value: unknown): readonly string[] {
  return Object.freeze([...(value as string[])]);
}

function canonicalSignal(value: unknown): SignalId {
  const signal = value as Record<string, unknown>;
  return Object.freeze({
    type: signal.type as SignalType,
    name: signal.name as string,
    ...(signal.quality === undefined ? {} : { quality: signal.quality as string }),
  });
}

function canonicalNetworkRef(value: Record<string, unknown>): PlanNetworkRef {
  return value.refKind === 'single'
    ? Object.freeze({ refKind: 'single', network: value.network as string })
    : Object.freeze({
        refKind: 'pair',
        networks: Object.freeze([...(value.networks as [string, string])]) as readonly [
          string,
          string,
        ],
      });
}

function canonicalArithmeticOperand(value: unknown): PlanArithmeticOperand {
  const operand = value as Record<string, unknown>;
  if (operand.kind === 'constant')
    return Object.freeze({ kind: 'constant', value: operand.value as number });
  return Object.freeze({
    kind: operand.kind as 'signal' | 'each',
    ...(operand.kind === 'signal' ? { signal: canonicalSignal(operand.signal) } : {}),
    ...canonicalNetworkRef(operand),
  }) as PlanArithmeticOperand;
}

function canonicalArithmeticOutput(value: unknown): LogicalArithmeticOutput {
  const output = value as Record<string, unknown>;
  return output.kind === 'each'
    ? Object.freeze({ kind: 'each' })
    : Object.freeze({ kind: 'signal', signal: canonicalSignal(output.signal) });
}

function canonicalCondition(value: unknown): PlanDeciderCondition {
  const condition = value as Record<string, unknown>;
  if (condition.kind === 'and' || condition.kind === 'or')
    return Object.freeze({
      kind: condition.kind,
      conditions: Object.freeze(
        (condition.conditions as unknown[]).map((child) => canonicalCondition(child)),
      ),
    });
  if (condition.kind === 'compare-inputs') {
    const side = (operand: unknown) => {
      const record = operand as Record<string, unknown>;
      return Object.freeze({
        kind: record.kind as 'signal' | 'wildcard',
        ...(record.kind === 'signal'
          ? { signal: canonicalSignal(record.signal) }
          : { wildcard: record.wildcard as 'each' | 'anything' | 'everything' }),
        ...canonicalNetworkRef(record),
      });
    };
    return Object.freeze({
      kind: 'compare-inputs',
      left: side(condition.left),
      comparator: condition.comparator as '>' | '<' | '=' | '>=' | '<=' | '!=',
      right: side(condition.right),
    }) as PlanDeciderCondition;
  }
  return Object.freeze({
    kind: condition.kind as 'compare-each' | 'compare-signal' | 'compare-wildcard',
    ...(condition.kind === 'compare-signal'
      ? { signal: canonicalSignal(condition.signal) }
      : condition.kind === 'compare-wildcard'
        ? { wildcard: condition.wildcard as 'anything' | 'everything' }
        : {}),
    comparator: condition.comparator as '>' | '<' | '=' | '>=' | '<=' | '!=',
    constant: condition.constant as number,
    ...canonicalNetworkRef(condition),
  }) as PlanDeciderCondition;
}

type PlanDeciderOutput = Extract<DirectPlanProducer, { kind: 'decider' }>['output'];

function canonicalDeciderOutput(value: unknown): PlanDeciderOutput {
  const output = value as Record<string, unknown>;
  if (output.kind === 'each-constant')
    return Object.freeze({
      kind: 'each-constant',
      value: output.value as number,
      ...(output.input === undefined
        ? {}
        : { input: canonicalNetworkRef(output.input as Record<string, unknown>) }),
    });
  if (output.kind === 'wildcard-constant')
    return Object.freeze({
      kind: 'wildcard-constant',
      wildcard: output.wildcard as 'anything' | 'everything',
      value: output.value as number,
      ...(output.input === undefined
        ? {}
        : { input: canonicalNetworkRef(output.input as Record<string, unknown>) }),
    });
  if (output.kind === 'signal-constant')
    return Object.freeze({
      kind: 'signal-constant',
      signal: canonicalSignal(output.signal),
      value: output.value as number,
      ...(output.input === undefined
        ? {}
        : { input: canonicalNetworkRef(output.input as Record<string, unknown>) }),
    });
  return Object.freeze({
    kind: output.kind as 'each' | 'signal' | 'wildcard',
    ...(output.kind === 'signal'
      ? { signal: canonicalSignal(output.signal) }
      : output.kind === 'wildcard'
        ? { wildcard: output.wildcard as 'anything' | 'everything' }
        : {}),
    ...canonicalNetworkRef(output),
  }) as PlanDeciderOutput;
}

function canonicalSelectorIndex(value: unknown): number | SignalId {
  return typeof value === 'number' ? circuitConstant(value) : canonicalSignal(value);
}

function canonicalAttachment(value: unknown): PlanAttachment {
  const attachment = value as Record<string, unknown>;
  return Object.freeze({
    network: attachment.network as string,
    source: canonicalSpan(attachment.source),
    instancePath: canonicalPath(attachment.instancePath),
  });
}

function canonicalProducer(value: unknown): DirectPlanProducer {
  const producer = value as Record<string, unknown>;
  const common = {
    ...(producer.entityId === undefined ? {} : { entityId: producer.entityId as EntityId }),
    ...(producer.bindingName === undefined ? {} : { bindingName: producer.bindingName as string }),
    ...(producer.debugCaptureIds === undefined
      ? {}
      : { debugCaptureIds: canonicalPath(producer.debugCaptureIds) }),
    destinations: Object.freeze(
      (producer.destinations as unknown[]).map((destination) => canonicalAttachment(destination)),
    ),
    source: canonicalSpan(producer.source),
    instancePath: canonicalPath(producer.instancePath),
    ...(producer.placement === undefined
      ? {}
      : {
          placement: Object.freeze({
            x: (producer.placement as Record<string, unknown>).x as number,
            y: (producer.placement as Record<string, unknown>).y as number,
            ...((producer.placement as Record<string, unknown>).direction === undefined
              ? {}
              : {
                  direction: (producer.placement as Record<string, unknown>).direction as number,
                }),
          }),
        }),
    ...(producer.placementOrigin === undefined
      ? {}
      : { placementOrigin: canonicalPlacementOrigin(producer.placementOrigin) }),
  };
  if (producer.kind === 'arithmetic')
    return Object.freeze({
      kind: 'arithmetic',
      ...common,
      left: canonicalArithmeticOperand(producer.left),
      operation: producer.operation as ArithmeticOperation,
      right: canonicalArithmeticOperand(producer.right),
      output: canonicalArithmeticOutput(producer.output),
    }) as DirectPlanProducer;
  if (producer.kind === 'constant')
    return Object.freeze({
      kind: 'constant',
      ...common,
      ...(producer.configuration === undefined
        ? {
            outputs: Object.freeze(
              (producer.outputs as unknown[]).map((output) => {
                const record = output as Record<string, unknown>;
                return Object.freeze({
                  signal: canonicalSignal(record.signal),
                  value: record.value as number,
                });
              }),
            ),
          }
        : {
            configuration: canonicalizeConstantConfiguration(
              producer.configuration,
              undefined,
              '$.producers[].configuration',
            ),
          }),
    }) as DirectPlanProducer;
  if (producer.kind === 'selector') {
    const input = canonicalNetworkRef(producer.input as Record<string, unknown>);
    return Object.freeze({
      kind: 'selector',
      ...common,
      input,
      operation: producer.operation as 'select' | 'count',
      ...(producer.operation === 'select'
        ? {
            selectMax: producer.selectMax as boolean,
            index: canonicalSelectorIndex(producer.index),
          }
        : { output: canonicalSignal(producer.output) }),
    }) as DirectPlanSelector;
  }
  const compatibilityOutput = canonicalDeciderOutput(producer.output);
  const outputs = Object.freeze(
    (producer.outputs === undefined ? [producer.output] : (producer.outputs as unknown[])).map(
      (output) => canonicalDeciderOutput(output),
    ),
  );
  return Object.freeze({
    kind: 'decider',
    ...common,
    condition: canonicalCondition(producer.condition),
    output: outputs[0] ?? compatibilityOutput,
    outputs,
    ...(producer.elseOutputs === undefined
      ? {}
      : {
          elseOutputs: Object.freeze(
            (producer.elseOutputs as unknown[]).map((output) => canonicalDeciderOutput(output)),
          ),
        }),
    ...(producer.outputOrigins === undefined ? {} : { outputOrigins: producer.outputOrigins }),
    ...(producer.elseOutputOrigins === undefined
      ? {}
      : { elseOutputOrigins: producer.elseOutputOrigins }),
    ...(producer.nativeAssetReference === undefined
      ? {}
      : {
          nativeAssetReference: canonicalNativeDeciderAssetReference(producer.nativeAssetReference),
        }),
  }) as DirectPlanProducer;
}

function canonicalDebugValue(value: unknown): DirectPlanDebugValue {
  const debug = value as Record<string, unknown>;
  if (debug.kind === 'network')
    return Object.freeze({ kind: 'network', network: debug.network as string });
  if (debug.kind === 'producer')
    return Object.freeze({ kind: 'producer', captureId: debug.captureId as string });
  if (debug.kind === 'entity')
    return Object.freeze({ kind: 'entity', entityId: debug.entityId as EntityId });
  if (debug.kind === 'undefined') return Object.freeze({ kind: 'undefined' });
  if (debug.kind === 'literal')
    return Object.freeze({
      kind: 'literal',
      value: debug.value as string | number | boolean | null,
    });
  if (debug.kind === 'array')
    return Object.freeze({
      kind: 'array',
      values: Object.freeze((debug.values as unknown[]).map((item) => canonicalDebugValue(item))),
    });
  return Object.freeze({
    kind: 'object',
    entries: Object.freeze(
      (debug.entries as unknown[]).map((entry) => {
        const record = entry as Record<string, unknown>;
        return Object.freeze({
          key: record.key as string,
          value: canonicalDebugValue(record.value),
        });
      }),
    ),
  });
}

function canonicalDiagnostic(value: unknown): Diagnostic {
  const diagnostic = value as Record<string, unknown>;
  return Object.freeze({
    code: diagnostic.code as string,
    severity: diagnostic.severity as Diagnostic['severity'],
    message: diagnostic.message as string,
    ...(diagnostic.ruleId === undefined ? {} : { ruleId: diagnostic.ruleId as string }),
    ...(diagnostic.category === undefined
      ? {}
      : { category: diagnostic.category as NonNullable<Diagnostic['category']> }),
    ...(diagnostic.instancePath === undefined
      ? {}
      : { instancePath: canonicalPath(diagnostic.instancePath) }),
    ...(diagnostic.instancePaths === undefined
      ? {}
      : {
          instancePaths: Object.freeze(
            (diagnostic.instancePaths as unknown[]).map((path) => canonicalPath(path)),
          ),
        }),
    ...(diagnostic.occurrences === undefined
      ? {}
      : { occurrences: diagnostic.occurrences as number }),
    ...(diagnostic.span === undefined ? {} : { span: canonicalSpan(diagnostic.span) }),
    ...(diagnostic.related === undefined
      ? {}
      : {
          related: Object.freeze(
            (diagnostic.related as unknown[]).map((item) => {
              const related = item as Record<string, unknown>;
              return Object.freeze({
                message: related.message as string,
                span: canonicalSpan(related.span),
              });
            }),
          ),
        }),
  });
}

function canonicalPlan(value: Record<string, unknown>): DirectElaborationPlan {
  const networks = Object.freeze(
    (value.networks as unknown[]).map((item) => {
      const network = item as Record<string, unknown>;
      return Object.freeze({
        name: network.name as string,
        ...(network.fixedColor === undefined
          ? {}
          : { fixedColor: network.fixedColor as 'red' | 'green' }),
        source: canonicalSpan(network.source),
        instancePath: canonicalPath(network.instancePath),
        ...(network.generation === undefined ? {} : { generation: network.generation as number }),
        ...(network.consumedAt === undefined
          ? {}
          : { consumedAt: canonicalSpan(network.consumedAt) }),
      });
    }),
  );
  return Object.freeze({
    format: 'comblang-direct-plan',
    networks,
    ...(value.context === undefined
      ? {}
      : { context: value.context as DirectElaborationPlan['context'] }),
    entities: Object.freeze(value.entities === undefined ? [] : [...(value.entities as unknown[])]),
    ...(value.copperWires === undefined
      ? {}
      : {
          copperWires: Object.freeze(
            (value.copperWires as unknown[]).map((item) => {
              const wire = item as Record<string, unknown>;
              const endpoint = (candidate: unknown) => {
                const record = candidate as Record<string, unknown>;
                return Object.freeze({
                  entityId: record.entityId as string,
                  nativeWireConnectorId: record.nativeWireConnectorId as 5 | 6,
                });
              };
              const provenance = wire.provenance as Record<string, unknown>;
              return Object.freeze({
                from: endpoint(wire.from),
                to: endpoint(wire.to),
                provenance: Object.freeze({
                  source: canonicalSpan(provenance.source),
                  instancePath: canonicalPath(provenance.instancePath),
                  operationOrdinal: provenance.operationOrdinal as number,
                }),
              });
            }),
          ),
        }),
    ...(value.mandatoryCircuitWires === undefined
      ? {}
      : {
          mandatoryCircuitWires: Object.freeze(
            (value.mandatoryCircuitWires as unknown[]).map((item) => {
              const wire = item as Record<string, unknown>;
              const endpoint = (candidate: unknown) => {
                const record = candidate as Record<string, unknown>;
                const target = record.target as Record<string, unknown>;
                return Object.freeze({
                  target: Object.freeze(
                    target.kind === 'entity'
                      ? { kind: 'entity' as const, entityId: target.entityId as string }
                      : { kind: 'producer' as const, captureId: target.captureId as string },
                  ),
                  nativeWireConnectorId: record.nativeWireConnectorId as 1 | 2 | 3 | 4,
                });
              };
              const provenance = wire.provenance as Record<string, unknown>;
              return Object.freeze({
                from: endpoint(wire.from),
                to: endpoint(wire.to),
                provenance: Object.freeze({
                  source: canonicalSpan(provenance.source),
                  instancePath: canonicalPath(provenance.instancePath),
                  operationOrdinal: provenance.operationOrdinal as number,
                }),
              });
            }),
          ),
        }),
    ...(value.networkAliases === undefined
      ? {}
      : {
          networkAliases: Object.freeze(
            (value.networkAliases as unknown[]).map((item) => {
              const alias = item as Record<string, unknown>;
              return Object.freeze({
                name: alias.name as string,
                network: alias.network as string,
                source: canonicalSpan(alias.source),
                instancePath: canonicalPath(alias.instancePath),
                moved: alias.moved as boolean,
              });
            }),
          ),
        }),
    ...(value.networkTransfers === undefined
      ? {}
      : {
          networkTransfers: Object.freeze(
            (value.networkTransfers as unknown[]).map((item) => {
              const transfer = item as Record<string, unknown>;
              return Object.freeze({
                destination: transfer.destination as string,
                source: transfer.source as string,
                provenance: canonicalSpan(transfer.provenance),
                instancePath: canonicalPath(transfer.instancePath),
              });
            }),
          ),
        }),
    ...(value.networkPairs === undefined
      ? {}
      : {
          networkPairs: Object.freeze(
            (value.networkPairs as unknown[]).map((item) => {
              const pair = item as Record<string, unknown>;
              return Object.freeze({
                networks: Object.freeze([...(pair.networks as [string, string])]) as readonly [
                  string,
                  string,
                ],
                provenance: canonicalSpan(pair.provenance),
                instancePath: canonicalPath(pair.instancePath),
              });
            }),
          ),
        }),
    ...(value.capabilityUses === undefined
      ? {}
      : {
          capabilityUses: Object.freeze(
            (value.capabilityUses as unknown[]).map((item) => {
              const use = item as Record<string, unknown>;
              return Object.freeze({
                network: use.network as string,
                capability: use.capability as 'readonly' | 'ref' | 'move',
                parameter: use.parameter as string,
                ...(use.fixedColor === undefined
                  ? {}
                  : { fixedColor: use.fixedColor as 'red' | 'green' }),
                provenance: canonicalSpan(use.provenance),
                instancePath: canonicalPath(use.instancePath),
              });
            }),
          ),
        }),
    ...(value.debugInstances === undefined
      ? {}
      : {
          debugInstances: Object.freeze(
            (value.debugInstances as unknown[]).map((item): DirectPlanDebugInstance => {
              const instance = item as Record<string, unknown>;
              return Object.freeze({
                name: instance.name as string,
                path: canonicalPath(instance.path),
                source: canonicalSpan(instance.source),
                value: canonicalDebugValue(instance.value),
              });
            }),
          ),
        }),
    producers: Object.freeze(
      (value.producers as unknown[]).map((producer) => canonicalProducer(producer)),
    ),
    ...(value.diagnostics === undefined
      ? {}
      : {
          diagnostics: Object.freeze(
            (value.diagnostics as unknown[]).map((diagnostic) => canonicalDiagnostic(diagnostic)),
          ),
        }),
  }) as DirectElaborationPlan;
}

/** Validates the canonical transport envelope before any runtime graph is allocated. */
export function validateDirectPlanEnvelope(plan: unknown): DirectPlanEnvelopeValidationResult {
  const rootError = dataRecordError(plan, '$');
  if (rootError !== undefined) return failure('RT1001', rootError);
  if (!isRecord(plan) || plan.format !== 'comblang-direct-plan')
    return failure('RT1001', 'Unsupported direct elaboration plan format.');
  const allowedRootKeys = new Set([
    'format',
    'context',
    'networks',
    'networkAliases',
    'networkTransfers',
    'networkPairs',
    'capabilityUses',
    'debugInstances',
    'producers',
    'entities',
    'copperWires',
    'mandatoryCircuitWires',
    'diagnostics',
  ]);
  if (Object.hasOwn(plan, 'version'))
    return failure('RT1001', 'Canonical direct elaboration plans must omit numeric version.');
  if (Reflect.ownKeys(plan).some((key) => typeof key !== 'string' || !allowedRootKeys.has(key)))
    return failure('RT1001', 'Canonical direct elaboration plan contains an unknown field.');
  if (!Array.isArray(plan.networks) || !Array.isArray(plan.producers))
    return failure('RT1001', 'Invalid direct elaboration plan envelope.');
  const requiredArrays = [
    ['networks', plan.networks],
    ['producers', plan.producers],
  ] as const;
  for (const [key, value] of requiredArrays) {
    const arrayError = dataArrayError(value, `$.${key}`);
    if (arrayError !== undefined) return failure('RT1001', arrayError);
    for (const [index, entry] of value.entries()) {
      const recordError = dataRecordError(entry, `$.${key}[${index}]`);
      if (recordError !== undefined) return failure('RT1001', recordError);
    }
  }
  if (plan.entities !== undefined && !Array.isArray(plan.entities))
    return failure('RT1001', 'Invalid Entity collection in direct plan.');
  if (plan.copperWires !== undefined) {
    if (!Array.isArray(plan.copperWires) || plan.copperWires.length === 0) {
      return failure('RT1001', 'copperWires must be omitted when no copper edges are present.');
    }
    if (!Array.isArray(plan.entities) || plan.entities.length === 0) {
      return failure('RT1001', 'Copper wires require physical Entity records.');
    }
    const arrayError = dataArrayError(plan.copperWires, '$.copperWires');
    if (arrayError !== undefined) return failure('RT1001', arrayError);
    for (const [index, entry] of plan.copperWires.entries()) {
      const shapeError = validateCopperWireShape(entry, `$.copperWires[${index}]`);
      if (shapeError !== undefined) return shapeError;
    }
    if (exceedsLimit(plan.copperWires))
      return payloadFailure('$.copperWires', 'top-level collection exceeds the 100000 item limit.');
  }
  if (plan.mandatoryCircuitWires !== undefined) {
    if (!Array.isArray(plan.mandatoryCircuitWires) || plan.mandatoryCircuitWires.length === 0) {
      return failure(
        'RT1001',
        'mandatoryCircuitWires must be omitted when no mandatory circuit edges are present.',
      );
    }
    const arrayError = dataArrayError(plan.mandatoryCircuitWires, '$.mandatoryCircuitWires');
    if (arrayError !== undefined) return failure('RT1001', arrayError);
    if (exceedsLimit(plan.mandatoryCircuitWires)) {
      return payloadFailure(
        '$.mandatoryCircuitWires',
        'top-level collection exceeds the 100000 item limit.',
      );
    }
    let previousWireKey: string | undefined;
    for (const [index, entry] of plan.mandatoryCircuitWires.entries()) {
      const path = `$.mandatoryCircuitWires[${index}]`;
      const shapeError = validateMandatoryCircuitWireShape(entry, path);
      if (shapeError !== undefined) return shapeError;
      const wire = entry as Record<string, unknown>;
      const from = wire.from as Record<string, unknown>;
      const to = wire.to as Record<string, unknown>;
      const endpointKey = (candidate: Record<string, unknown>): string => {
        const target = candidate.target as Record<string, unknown>;
        const targetKey =
          target.kind === 'entity'
            ? `entity:${String(target.entityId)}`
            : `producer:${String(target.captureId)}`;
        return JSON.stringify([targetKey, candidate.nativeWireConnectorId]);
      };
      const fromKey = endpointKey(from);
      const toKey = endpointKey(to);
      if (fromKey === toKey)
        return payloadFailure(path, 'a circuit endpoint cannot be wired to itself.');
      if (fromKey > toKey)
        return payloadFailure(path, 'circuit endpoints must use canonical undirected order.');
      const fromId = from.nativeWireConnectorId as number;
      const toId = to.nativeWireConnectorId as number;
      if ((fromId === 1 || fromId === 3) !== (toId === 1 || toId === 3))
        return payloadFailure(path, 'circuit endpoints must use the same wire color.');
      const wireKey = JSON.stringify([fromKey, toKey]);
      if (previousWireKey !== undefined && previousWireKey >= wireKey) {
        return payloadFailure(
          path,
          previousWireKey === wireKey
            ? 'duplicate mandatory circuit edge.'
            : 'mandatory circuit edges must be canonically sorted.',
        );
      }
      previousWireKey = wireKey;
    }
  }
  if (exceedsLimit(plan.networks) || exceedsLimit(plan.producers))
    return payloadFailure('$', 'top-level collection exceeds the 100000 item limit.');

  const declarations = new Map<string, DirectPlanNetwork>();
  for (const candidate of plan.networks) {
    if (
      !isRecord(candidate) ||
      typeof candidate.name !== 'string' ||
      candidate.name.length === 0 ||
      (candidate.fixedColor !== undefined &&
        candidate.fixedColor !== 'red' &&
        candidate.fixedColor !== 'green') ||
      (candidate.generation !== undefined &&
        (!Number.isSafeInteger(candidate.generation) || Number(candidate.generation) < 0)) ||
      (candidate.consumedAt !== undefined &&
        descriptorSpan(candidate, 'consumedAt') === undefined) ||
      descriptorSpan(candidate, 'source') === undefined ||
      !isInstancePath(candidate.instancePath)
    )
      return failure(
        'RT1001',
        'Invalid Network descriptor in direct plan.',
        descriptorSpan(candidate, 'source'),
      );
    if (declarations.has(candidate.name))
      return failure(
        'RT1002',
        `Duplicate Network in direct plan: ${candidate.name}.`,
        candidate.source as SourceSpan,
      );
    declarations.set(candidate.name, candidate as unknown as DirectPlanNetwork);
  }

  const optionalDescriptorArrays = [
    'networkAliases',
    'networkTransfers',
    'networkPairs',
    'capabilityUses',
    'debugInstances',
    'diagnostics',
  ] as const;
  for (const key of optionalDescriptorArrays) {
    if (plan[key] !== undefined && !Array.isArray(plan[key]))
      return failure('RT1001', `Invalid ${key} collection in direct plan.`);
    if (Array.isArray(plan[key]) && exceedsLimit(plan[key]))
      return failure('RT1001', `Oversized ${key} collection in direct plan.`);
  }

  for (const [index, transfer] of ((plan.networkTransfers ?? []) as unknown[]).entries()) {
    const path = `$.networkTransfers[${index}]`;
    if (!isRecord(transfer)) return payloadFailure(path, 'expected an object.');
    if (
      typeof transfer.destination !== 'string' ||
      !declarations.has(transfer.destination) ||
      typeof transfer.source !== 'string' ||
      !declarations.has(transfer.source) ||
      descriptorSpan(transfer, 'provenance') === undefined ||
      !isInstancePath(transfer.instancePath)
    )
      return payloadFailure(
        path,
        'invalid Network transfer.',
        descriptorSpan(transfer, 'provenance'),
      );
  }

  for (const [index, pair] of ((plan.networkPairs ?? []) as unknown[]).entries()) {
    const path = `$.networkPairs[${index}]`;
    if (!isRecord(pair)) return payloadFailure(path, 'expected an object.');
    const names = pair.networks;
    if (
      !Array.isArray(names) ||
      names.length !== 2 ||
      names[0] === names[1] ||
      names.some((name) => typeof name !== 'string' || !declarations.has(name)) ||
      descriptorSpan(pair, 'provenance') === undefined ||
      !isInstancePath(pair.instancePath)
    )
      return payloadFailure(path, 'invalid Network pair.', descriptorSpan(pair, 'provenance'));
  }

  const captureIds = new Set<string>();
  const producerKindByCapture = new Map<string, string>();
  const nativeAssetProducerIdentities = new Set<string>();
  for (const [index, producer] of plan.producers.entries()) {
    const path = `$.producers[${index}]`;
    if (!isRecord(producer)) return payloadFailure(path, 'expected a Producer object.');
    if (
      producer.kind !== 'arithmetic' &&
      producer.kind !== 'decider' &&
      producer.kind !== 'constant' &&
      producer.kind !== 'selector'
    )
      return payloadFailure(
        `${path}.kind`,
        'unknown Producer tag.',
        descriptorSpan(producer, 'source'),
      );
    if (
      producer.entityId !== undefined &&
      (typeof producer.entityId !== 'string' || producer.entityId.length === 0)
    )
      return payloadFailure(`${path}.entityId`, 'expected a non-empty Entity ID.');
    if (
      descriptorSpan(producer, 'source') === undefined ||
      !isInstancePath(producer.instancePath) ||
      !Array.isArray(producer.destinations)
    )
      return payloadFailure(
        path,
        'invalid Producer provenance or destinations.',
        descriptorSpan(producer, 'source'),
      );
    for (const [destinationIndex, destination] of producer.destinations.entries()) {
      const destinationPath = `${path}.destinations[${destinationIndex}]`;
      if (
        !isRecord(destination) ||
        typeof destination.network !== 'string' ||
        !declarations.has(destination.network) ||
        descriptorSpan(destination, 'source') === undefined ||
        !isInstancePath(destination.instancePath)
      )
        return failure(
          'RT1004',
          `${destinationPath}: invalid attachment destination.`,
          descriptorSpan(destination, 'source'),
        );
    }
    const destinationNames = new Set<string>();
    for (const destination of producer.destinations) {
      if (!isRecord(destination) || typeof destination.network !== 'string') continue;
      if (destinationNames.has(destination.network))
        return failure(
          'RT1004',
          `${path}.destinations: duplicate attachment destination.`,
          descriptorSpan(destination, 'source'),
        );
      destinationNames.add(destination.network);
    }
    const producerSpan = producer.source as SourceSpan;
    const metadata = validateProducerMetadata(producer, path, producerSpan, captureIds);
    if (metadata !== undefined) return metadata;
    for (const captureId of (producer.debugCaptureIds ?? []) as string[]) {
      producerKindByCapture.set(captureId, producer.kind);
    }
    const invalid =
      producer.kind === 'arithmetic'
        ? validateArithmeticProducer(producer, path, declarations, producerSpan)
        : producer.kind === 'decider'
          ? validateDeciderProducer(producer, path, declarations, producerSpan)
          : producer.kind === 'constant'
            ? validateConstantProducer(producer, path, producerSpan)
            : validateSelectorProducer(producer, path, declarations, producerSpan);
    if (invalid !== undefined) return invalid;
    if (
      producer.kind === 'decider' &&
      isRecord(producer.nativeAssetReference) &&
      typeof producer.nativeAssetReference.producerIdentity === 'string'
    ) {
      const identity = producer.nativeAssetReference.producerIdentity;
      if (nativeAssetProducerIdentities.has(identity)) {
        return payloadFailure(
          `${path}.nativeAssetReference.producerIdentity`,
          'native Decider producer identities must be unique per compilation instance.',
          producerSpan,
        );
      }
      nativeAssetProducerIdentities.add(identity);
    }
  }

  if (plan.mandatoryCircuitWires !== undefined) {
    const entityIds = new Set<string>();
    for (const entity of plan.entities ?? []) {
      if (isRecord(entity) && typeof entity.id === 'string') entityIds.add(entity.id);
    }
    for (const [index, wire] of plan.mandatoryCircuitWires.entries()) {
      if (!isRecord(wire)) continue;
      for (const endpointName of ['from', 'to'] as const) {
        const endpoint = wire[endpointName];
        if (!isRecord(endpoint) || !isRecord(endpoint.target)) continue;
        const endpointPath = `$.mandatoryCircuitWires[${index}].${endpointName}.target`;
        if (endpoint.target.kind === 'entity') {
          if (!entityIds.has(String(endpoint.target.entityId))) {
            return payloadFailure(`${endpointPath}.entityId`, 'references an unknown Entity.');
          }
        } else {
          const captureId = String(endpoint.target.captureId);
          if (!captureIds.has(captureId)) {
            return payloadFailure(
              `${endpointPath}.captureId`,
              'references an unknown Producer capture.',
            );
          }
          if (
            producerKindByCapture.get(captureId) === 'constant' &&
            Number((endpoint as Record<string, unknown>).nativeWireConnectorId) > 2
          ) {
            return payloadFailure(
              `$.mandatoryCircuitWires[${index}].${endpointName}.nativeWireConnectorId`,
              'Constant producers expose native circuit connector IDs 1 and 2 only.',
            );
          }
        }
      }
    }
  }

  const aliases = (plan.networkAliases ?? []) as unknown[];
  for (const alias of aliases) {
    if (
      !isRecord(alias) ||
      typeof alias.name !== 'string' ||
      alias.name.length === 0 ||
      typeof alias.network !== 'string' ||
      !declarations.has(alias.network) ||
      descriptorSpan(alias, 'source') === undefined ||
      !isInstancePath(alias.instancePath) ||
      typeof alias.moved !== 'boolean'
    )
      return failure(
        'RT1001',
        'Invalid Network alias descriptor in direct plan.',
        descriptorSpan(alias, 'source'),
      );
  }

  const capabilityUses = (plan.capabilityUses ?? []) as unknown[];
  for (const use of capabilityUses) {
    if (
      !isRecord(use) ||
      typeof use.network !== 'string' ||
      !declarations.has(use.network) ||
      !['readonly', 'ref', 'move'].includes(String(use.capability)) ||
      typeof use.parameter !== 'string' ||
      use.parameter.length === 0 ||
      (use.fixedColor !== undefined && use.fixedColor !== 'red' && use.fixedColor !== 'green') ||
      descriptorSpan(use, 'provenance') === undefined ||
      !isInstancePath(use.instancePath)
    )
      return failure(
        'RT1001',
        'Invalid capability descriptor in direct plan.',
        descriptorSpan(use, 'provenance'),
      );
  }

  for (const [index, instance] of ((plan.debugInstances ?? []) as unknown[]).entries()) {
    const path = `$.debugInstances[${index}]`;
    if (
      !isRecord(instance) ||
      typeof instance.name !== 'string' ||
      instance.name.length === 0 ||
      !isInstancePath(instance.path) ||
      descriptorSpan(instance, 'source') === undefined
    )
      return payloadFailure(path, 'invalid debug instance.', descriptorSpan(instance, 'source'));
    const invalid = validateDebugValue(
      instance.value,
      `${path}.value`,
      declarations,
      captureIds,
      instance.source as SourceSpan,
    );
    if (invalid !== undefined) return invalid;
  }

  for (const [index, diagnostic] of ((plan.diagnostics ?? []) as unknown[]).entries()) {
    const invalid = validateDiagnostic(diagnostic, `$.diagnostics[${index}]`);
    if (invalid !== undefined) return invalid;
  }

  const canonical = canonicalPlan(plan);
  const canonicalDeclarations = new Map(
    canonical.networks.map((network) => [network.name, network]),
  );
  const canonicalAliases = canonical.networkAliases ?? Object.freeze([]);
  const canonicalCapabilityUses = canonical.capabilityUses ?? Object.freeze([]);
  return {
    value: {
      plan: canonical,
      declarations: canonicalDeclarations,
      aliases: canonicalAliases,
      capabilityUses: canonicalCapabilityUses,
    },
    diagnostics: [],
  };
}
