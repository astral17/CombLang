import { constantConfigurationLimits, int32, signal, type SignalId } from '@comblang/factorio';
import type { NetworkId } from '@comblang/shared';

import {
  addBlueprintSignalQualityUseBudget,
  freezeConfigurationDataSkippingFrozen,
  serializeBlueprintConfigurationBudgetData,
} from './blueprint-configuration-utils.js';
import type { ArithmeticOperation, LogicalNetworkRef } from './ir.js';
import type { BlueprintNumericExpression } from './blueprint-numeric-expression.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from './blueprint-numeric-expression-bridge.js';
import {
  assertBlueprintParameterExactKeys,
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  createBlueprintParameterDataBudget,
  lookupBlueprintParameterSlot,
  openBlueprintParameterArray,
  openBlueprintParameterRecord,
  type BlueprintParameterDataBudget,
} from './blueprint-parameter-validation.js';
import {
  assertBlueprintParameterSession,
  BlueprintParameterError,
  findBlueprintParameterHandle,
  type BlueprintParameterHandle,
  type BlueprintNumberParameterHandle,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
  type BlueprintSignalParameterValue,
} from './blueprint-parameters.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type RegisteredBlueprintRecipeIngredientReference,
} from './blueprint-recipe-ingredient-reference.js';

const arithmeticTemplateBrand: unique symbol = Symbol('arithmetic-configuration-template');

export type ArithmeticTemplateOperand =
  | {
      readonly kind: 'constant';
      readonly value:
        | number
        | BlueprintNumberParameterHandle
        | BlueprintNumericExpression
        | RegisteredBlueprintRecipeIngredientReference['reference'];
    }
  | ({
      readonly kind: 'signal';
      readonly signal: SignalId | BlueprintSignalParameterValue;
    } & LogicalNetworkRef)
  | ({ readonly kind: 'each' } & LogicalNetworkRef);

export type ArithmeticTemplateOutput =
  | { readonly kind: 'signal'; readonly signal: SignalId | BlueprintSignalParameterValue }
  | { readonly kind: 'each' };

export interface ArithmeticConfigurationTemplate {
  readonly [arithmeticTemplateBrand]: true;
  readonly left: ArithmeticTemplateOperand;
  readonly operation: ArithmeticOperation;
  readonly right: ArithmeticTemplateOperand;
  readonly output: ArithmeticTemplateOutput;
}

interface ArithmeticConfigurationTemplateData {
  readonly left: ArithmeticTemplateOperand;
  readonly operation: ArithmeticOperation;
  readonly right: ArithmeticTemplateOperand;
  readonly output: ArithmeticTemplateOutput;
}

export interface ArithmeticConfigurationTemplateRegistration {
  readonly session: BlueprintParameterSession;
  readonly usedParameters: readonly BlueprintParameterHandle[];
  readonly recipeIngredientReferences: readonly RegisteredBlueprintRecipeIngredientReference[];
}

interface ArithmeticTemplateBudget extends BlueprintParameterDataBudget {
  parameterBytes: number;
  expressionBytes: number;
  readonly expressionRoots: WeakSet<object>;
  readonly recipeIngredientRoots: WeakSet<object>;
  readonly recipeIngredientReferences: RegisteredBlueprintRecipeIngredientReference[];
}

const arithmeticTemplateRegistrations = new WeakMap<
  object,
  ArithmeticConfigurationTemplateRegistration
>();

const operations: readonly ArithmeticOperation[] = [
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
];

function fail(path: string, message: string, code: 'CP1000' | 'CP1001' = 'CP1000'): never {
  throw new BlueprintParameterError(code, path, message);
}

function addParameterBudget(
  budget: ArithmeticTemplateBudget,
  registration: { readonly kind: string; readonly label: string; readonly defaultValue?: unknown },
  path: string,
): void {
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      kind: registration.kind,
      label: registration.label,
      ...(registration.defaultValue === undefined
        ? {}
        : { defaultValue: registration.defaultValue }),
    }),
  ).byteLength;
  budget.parameterBytes += bytes;
  if (budget.parameterBytes > constantConfigurationLimits.maxBytes) {
    fail(path, `template exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`);
  }
}

function networkId(value: unknown, path: string): NetworkId {
  if (typeof value !== 'string' || value.length === 0) {
    fail(path, 'expected a non-empty concrete Network ID.');
  }
  return value as NetworkId;
}

function readNetworkReference(
  record: Record<string, unknown>,
  kind: 'signal' | 'each',
  path: string,
  depth: number,
  budget: ArithmeticTemplateBudget,
): LogicalNetworkRef {
  if (record.refKind === 'single') {
    assertBlueprintParameterExactKeys(
      record,
      ['kind', ...(kind === 'signal' ? ['signal'] : []), 'refKind', 'network'],
      path,
      'unknown Arithmetic template field.',
    );
    return {
      refKind: 'single',
      network: networkId(record.network, `${path}.network`),
    };
  }
  if (record.refKind === 'pair') {
    assertBlueprintParameterExactKeys(
      record,
      ['kind', ...(kind === 'signal' ? ['signal'] : []), 'refKind', 'networks'],
      path,
      'unknown Arithmetic template field.',
    );
    const networksPath = `${path}.networks`;
    const pair = openBlueprintParameterArray(record.networks, networksPath, depth + 1, budget);
    try {
      if (pair.value.length !== 2) {
        fail(networksPath, 'a pair network reference must contain exactly two IDs.');
      }
      return {
        refKind: 'pair',
        networks: Object.freeze([
          networkId(pair.value[0], `${networksPath}[0]`),
          networkId(pair.value[1], `${networksPath}[1]`),
        ]) as readonly [NetworkId, NetworkId],
      };
    } finally {
      pair.release();
    }
  }
  fail(`${path}.refKind`, 'expected a concrete single or pair network reference.');
}

function numberSlot(
  value: unknown,
  path: string,
  session: BlueprintParameterSession,
  budget: ArithmeticTemplateBudget,
):
  | number
  | BlueprintNumberParameterHandle
  | BlueprintNumericExpression
  | RegisteredBlueprintRecipeIngredientReference['reference'] {
  const ingredient = inspectBlueprintRecipeIngredientReference(value);
  if (ingredient !== undefined) {
    accountRecipeIngredientReference(ingredient, path, session, budget);
    return ingredient.reference;
  }
  const slot = lookupBlueprintParameterSlot(value, 'number', session, path);
  if (slot !== undefined) {
    addParameterBudget(budget, slot.registration, path);
    budget.usedParameters.add(slot.handle);
    return slot.handle as BlueprintNumberParameterHandle;
  }
  if (isRegisteredBlueprintNumericExpression(value)) {
    const inspection = inspectRegisteredBlueprintNumericExpression(session, value, path);
    if (inspection.signalPropertyDependencies.length > 0) {
      throw new BlueprintParameterError(
        'CP1001',
        path,
        'Signal properties are supported only in Constant filter counts.',
        inspection.source,
      );
    }
    if (!budget.expressionRoots.has(value)) {
      budget.expressionRoots.add(value);
      budget.nodes += inspection.nodeCount;
      if (budget.nodes > constantConfigurationLimits.maxNodes) {
        fail(path, `template exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`);
      }
      budget.expressionBytes += inspection.byteLength;
      if (budget.expressionBytes > constantConfigurationLimits.maxBytes) {
        fail(path, `template exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`);
      }
      for (const parameter of inspection.dependencies) budget.usedParameters.add(parameter);
      for (const dependency of inspection.ingredientDependencies) {
        accountRecipeIngredientReference(dependency, path, session, budget);
      }
    }
    return value;
  }
  return int32(assertBlueprintParameterNumberValue(value, path, 'safe-integer'));
}

function accountRecipeIngredientReference(
  reference: RegisteredBlueprintRecipeIngredientReference,
  path: string,
  session: BlueprintParameterSession,
  budget: ArithmeticTemplateBudget,
): void {
  if (reference.session !== session || reference.slot !== 'amount') {
    throw new BlueprintParameterError(
      'CP1001',
      path,
      'Arithmetic numeric operands accept only authenticated recipe ingredient amounts from their owning session.',
      reference.source,
    );
  }
  const registration = lookupBlueprintParameterSlot(
    reference.parameter,
    'signal',
    session,
    `${path}.parameter`,
  );
  if (registration === undefined) {
    throw new BlueprintParameterError(
      'CP1001',
      `${path}.parameter`,
      'recipe ingredient amount has no owning Signal parameter.',
      reference.source,
    );
  }
  budget.usedParameters.add(registration.handle);
  if (budget.recipeIngredientRoots.has(reference.reference)) return;
  budget.recipeIngredientRoots.add(reference.reference);
  budget.recipeIngredientReferences.push(reference);
  budget.nodes += 1;
  if (budget.nodes > constantConfigurationLimits.maxNodes) {
    fail(path, `template exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`);
  }
  budget.parameterBytes += new TextEncoder().encode(
    JSON.stringify({ index: reference.index, slot: reference.slot, source: reference.source }),
  ).byteLength;
  if (budget.parameterBytes > constantConfigurationLimits.maxBytes) {
    fail(path, `template exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`);
  }
}

function signalSlot(
  value: unknown,
  path: string,
  session: BlueprintParameterSession,
  budget: ArithmeticTemplateBudget,
): SignalId | BlueprintSignalParameterValue {
  const slot = lookupBlueprintParameterSlot(value, 'signal', session, path);
  if (slot !== undefined) {
    addParameterBudget(budget, slot.registration, path);
    addBlueprintSignalQualityUseBudget(budget, value, session, path);
    budget.usedParameters.add(slot.handle);
    return slot.signalValue!;
  }
  return canonicalizeBlueprintParameterSignal(value, path);
}

function arithmeticOperand(
  value: unknown,
  path: string,
  depth: number,
  budget: ArithmeticTemplateBudget,
  session: BlueprintParameterSession,
): ArithmeticTemplateOperand {
  const opened = openBlueprintParameterRecord(value, path, depth, budget);
  try {
    const record = opened.value;
    if (record.kind === 'constant') {
      assertBlueprintParameterExactKeys(
        record,
        ['kind', 'value'],
        path,
        'unknown Arithmetic template field.',
      );
      if (!Object.hasOwn(record, 'value')) fail(`${path}.value`, 'field is required.');
      return {
        kind: 'constant',
        value: numberSlot(record.value, `${path}.value`, session, budget),
      };
    }
    if (record.kind === 'signal') {
      if (record.refKind !== 'single' && record.refKind !== 'pair') {
        fail(`${path}.refKind`, 'expected a concrete single or pair network reference.');
      }
      const reference = readNetworkReference(record, 'signal', path, depth, budget);
      return {
        kind: 'signal',
        signal: signalSlot(record.signal, `${path}.signal`, session, budget),
        ...reference,
      };
    }
    if (record.kind === 'each') {
      if (record.refKind !== 'single' && record.refKind !== 'pair') {
        fail(`${path}.refKind`, 'expected a concrete single or pair network reference.');
      }
      return {
        kind: 'each',
        ...readNetworkReference(record, 'each', path, depth, budget),
      };
    }
    fail(`${path}.kind`, 'expected a constant, signal, or each Arithmetic operand.');
  } finally {
    opened.release();
  }
}

function arithmeticOutput(
  value: unknown,
  path: string,
  depth: number,
  budget: ArithmeticTemplateBudget,
  session: BlueprintParameterSession,
): ArithmeticTemplateOutput {
  const opened = openBlueprintParameterRecord(value, path, depth, budget);
  try {
    if (opened.value.kind === 'each') {
      assertBlueprintParameterExactKeys(
        opened.value,
        ['kind'],
        path,
        'unknown Arithmetic template field.',
      );
      return { kind: 'each' };
    }
    if (opened.value.kind === 'signal') {
      assertBlueprintParameterExactKeys(
        opened.value,
        ['kind', 'signal'],
        path,
        'unknown Arithmetic template field.',
      );
      if (!Object.hasOwn(opened.value, 'signal')) fail(`${path}.signal`, 'field is required.');
      return {
        kind: 'signal',
        signal: signalSlot(opened.value.signal, `${path}.signal`, session, budget),
      };
    }
    fail(`${path}.kind`, 'expected a signal or each Arithmetic output.');
  } finally {
    opened.release();
  }
}

/** Creates a bounded immutable symbolic Arithmetic config without changing NCIR types. */
export function createArithmeticConfigurationTemplate(
  session: BlueprintParameterSession,
  value: unknown,
): ArithmeticConfigurationTemplate {
  assertBlueprintParameterSession(session, '$.session');
  const budget: ArithmeticTemplateBudget = {
    ...createBlueprintParameterDataBudget(),
    parameterBytes: 0,
    expressionBytes: 0,
    expressionRoots: new WeakSet(),
    recipeIngredientRoots: new WeakSet(),
    recipeIngredientReferences: [],
  };
  const root = openBlueprintParameterRecord(value, '$', 0, budget);
  let skeleton: ArithmeticConfigurationTemplateData;
  try {
    assertBlueprintParameterExactKeys(
      root.value,
      ['left', 'operation', 'right', 'output'],
      '$',
      'unknown Arithmetic template field.',
    );
    for (const key of ['left', 'operation', 'right', 'output']) {
      if (!Object.hasOwn(root.value, key)) fail(`$.${key}`, 'field is required.');
    }
    if (!operations.includes(root.value.operation as ArithmeticOperation)) {
      fail('$.operation', 'expected a supported Arithmetic operation.');
    }
    skeleton = {
      left: arithmeticOperand(root.value.left, '$.left', 1, budget, session),
      operation: root.value.operation as ArithmeticOperation,
      right: arithmeticOperand(root.value.right, '$.right', 1, budget, session),
      output: arithmeticOutput(root.value.output, '$.output', 1, budget, session),
    };
  } finally {
    root.release();
  }

  const serializeNumericSlot = (value: unknown): unknown => {
    if (isRegisteredBlueprintNumericExpression(value)) return { kind: 'numeric-expression' };
    const ingredient = inspectBlueprintRecipeIngredientReference(value);
    if (ingredient !== undefined) {
      return { kind: 'recipe-ingredient-amount', index: ingredient.index };
    }
    const parameter = findBlueprintParameterHandle(value);
    return parameter === undefined
      ? value
      : serializeBlueprintConfigurationBudgetData(value, session);
  };
  const serializeOperand = (operand: ArithmeticTemplateOperand): ArithmeticTemplateOperand =>
    operand.kind === 'constant'
      ? { ...operand, value: serializeNumericSlot(operand.value) as typeof operand.value }
      : operand.kind === 'signal'
        ? {
            ...operand,
            signal: serializeNumericSlot(operand.signal) as typeof operand.signal,
          }
        : operand;
  const serializedSkeleton: ArithmeticConfigurationTemplateData = {
    left: serializeOperand(skeleton.left),
    operation: skeleton.operation,
    right: serializeOperand(skeleton.right),
    output:
      skeleton.output.kind === 'signal'
        ? {
            kind: 'signal',
            signal: serializeNumericSlot(skeleton.output.signal) as typeof skeleton.output.signal,
          }
        : skeleton.output,
  };
  const templateBytes = new TextEncoder().encode(JSON.stringify(serializedSkeleton)).byteLength;
  if (
    templateBytes + budget.parameterBytes + budget.expressionBytes >
    constantConfigurationLimits.maxBytes
  ) {
    fail('$', `template exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`);
  }
  const template = freezeConfigurationDataSkippingFrozen({
    [arithmeticTemplateBrand]: true as const,
    ...skeleton,
  });
  arithmeticTemplateRegistrations.set(
    template,
    Object.freeze({
      session,
      usedParameters: Object.freeze([...budget.usedParameters]),
      recipeIngredientReferences: Object.freeze([...budget.recipeIngredientReferences]),
    }),
  );
  return template;
}

/** Verifies template provenance before the corresponding atomic binder traverses it. */
export function inspectArithmeticConfigurationTemplate(
  value: unknown,
  path: string,
): ArithmeticConfigurationTemplateRegistration {
  if (value === null || typeof value !== 'object') {
    throw new BlueprintParameterError(
      'CP1002',
      path,
      'value is not a registered Arithmetic template.',
    );
  }
  const registration = arithmeticTemplateRegistrations.get(value);
  if (registration === undefined) {
    throw new BlueprintParameterError(
      'CP1002',
      path,
      'value is not a registered Arithmetic template.',
    );
  }
  return registration;
}
