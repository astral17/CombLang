import { int32 } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';

import {
  assertBlueprintParameterNumberValue,
  type BlueprintParameterBinding,
} from '../../compiler/src/blueprint-parameter-validation.js';
import {
  assertBlueprintParameterFromSession,
  canonicalBlueprintParameterHandle,
  BlueprintParameterError,
  findBlueprintParameterHandle,
  type BlueprintParameterHandle,
  type BlueprintParameterRegistration,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';
import {
  evaluateRegisteredBlueprintNumericExpressionResult,
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';
import type { BlueprintNumericExpression } from '../../compiler/src/blueprint-numeric-expression.js';
import type { BlueprintNumericSignalPropertyResolver } from '../../compiler/src/blueprint-numeric-expression.js';
import { inspectBlueprintRecipeIngredientReference } from '../../compiler/src/blueprint-recipe-ingredient-reference.js';
import type { CapturedBlueprintParameter } from './blueprint-parameter-capture.js';
import type { CombinatorDescriptor } from './elaboration-values.js';
import { collectPreinstallationNumericSlots } from './source-preinstallation-number-slots.js';
import {
  createSourceResolvedNumberDefaultContext,
  inspectSourceResolvedNumberDefaultDeclarations,
  type SourceRecipeIngredientAmountOriginal,
  type SourceNumericExpressionOriginal,
  type SourceResolvedNumberDefaultContext,
} from './source-resolved-number-defaults.js';
import { selectAutomaticNumberDefaults } from './source-automatic-number-defaults.js';
import type { PreinstallationNumericSlot } from './source-preinstallation-number-slots.js';

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

function fail(
  code: 'CP1000' | 'CP1001' | 'CP1002',
  path: string,
  message: string,
  source?: SourceSpan,
): never {
  throw new BlueprintParameterError(code, path, message, source);
}

function locateSlotFailure(slot: PreinstallationNumericSlot, error: unknown): never {
  if (error instanceof BlueprintParameterError) {
    const prefix = `${error.path}: `;
    const message = error.message.startsWith(prefix)
      ? error.message.slice(prefix.length)
      : error.message;
    throw new BlueprintParameterError(error.code, slot.fieldPath, message, slot.source);
  }
  fail(
    'CP1002',
    slot.fieldPath,
    error instanceof Error ? error.message : 'numeric slot could not be resolved.',
    slot.source,
  );
}

function locateProducerFailure(producers: readonly CombinatorDescriptor[], error: unknown): never {
  if (error instanceof BlueprintParameterError) {
    const index = /^\$\.producers\[(\d+)\]/.exec(error.path)?.[1];
    const producer = index === undefined ? undefined : producers[Number(index)];
    const prefix = `${error.path}: `;
    const message = error.message.startsWith(prefix)
      ? error.message.slice(prefix.length)
      : error.message;
    throw new BlueprintParameterError(
      error.code,
      error.path,
      message,
      producer?.source ?? error.span,
    );
  }
  throw error;
}

function isInt32(value: number): boolean {
  return Number.isSafeInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
}

function declarationForRoot(
  root: unknown,
  slot: PreinstallationNumericSlot,
  declarationsByHandle: ReadonlyMap<BlueprintParameterHandle, CapturedBlueprintParameter>,
  registration: BlueprintParameterRegistration,
): CapturedBlueprintParameter {
  const handle = canonicalBlueprintParameterHandle(root);
  const declaration = handle === undefined ? undefined : declarationsByHandle.get(handle);
  if (declaration === undefined || declaration.registration !== registration) {
    fail(
      'CP1001',
      slot.fieldPath,
      'numeric slot dependency is outside the authentic captured declaration list.',
      slot.source,
    );
  }
  return declaration;
}

function finalSlotValue(slot: PreinstallationNumericSlot, value: number): number {
  const path = slot.fieldPath;
  const integer = slot.numericDomain === 'int32';
  const validated = assertBlueprintParameterNumberValue(
    value,
    path,
    integer ? 'safe-integer' : 'finite',
    slot.source,
    integer
      ? 'numeric producer values must be safe integers.'
      : 'numeric producer values must be finite.',
  );
  return integer ? int32(validated) : validated;
}

interface InspectedProducerExpression {
  readonly automaticDependencies: readonly BlueprintParameterHandle[];
  readonly hasIngredientDependencies: boolean;
  readonly hasSignalPropertyDependencies: boolean;
}

export interface SourceRecipeIngredientAmountOriginalRequest {
  readonly parameter: BlueprintSignalParameterHandle;
  readonly index: number;
  readonly source: SourceSpan;
}

function uniqueAmountOriginalRequests(
  session: BlueprintParameterSession,
  declarationsByHandle: ReadonlyMap<BlueprintParameterHandle, CapturedBlueprintParameter>,
  requestsValue: readonly SourceRecipeIngredientAmountOriginalRequest[],
): readonly SourceRecipeIngredientAmountOriginalRequest[] {
  if (!Array.isArray(requestsValue)) {
    fail(
      'CP1001',
      '$.recipeIngredientAmountOriginals',
      'derived amount original requests must be an ordered array.',
    );
  }
  const byParameter = new Map<BlueprintSignalParameterHandle, Set<number>>();
  const unique: SourceRecipeIngredientAmountOriginalRequest[] = [];
  requestsValue.forEach((request, index) => {
    const path = `$.recipeIngredientAmountOriginals[${index}]`;
    const parameter = canonicalBlueprintParameterHandle(request?.parameter);
    if (parameter === undefined || parameter.kind !== 'signal') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'derived amount original requires an authentic Signal handle.',
        request?.source,
      );
    }
    const registration = assertBlueprintParameterFromSession(
      session,
      parameter,
      `${path}.parameter`,
    );
    if (
      registration.kind !== 'signal' ||
      declarationsByHandle.get(parameter)?.registration !== registration
    ) {
      fail(
        'CP1001',
        `${path}.parameter`,
        'derived amount original is outside the owning declaration list.',
        request.source,
      );
    }
    if (!Number.isSafeInteger(request.index) || request.index < 0) {
      fail(
        'CP1000',
        `${path}.index`,
        'derived amount original requires a non-negative safe ingredient index.',
        request.source,
      );
    }
    if (
      request.source === null ||
      typeof request.source !== 'object' ||
      typeof request.source.fileId !== 'string' ||
      !Number.isSafeInteger(request.source.start) ||
      !Number.isSafeInteger(request.source.end) ||
      request.source.start < 0 ||
      request.source.end < request.source.start
    ) {
      fail('CP1000', `${path}.source`, 'derived amount original requires a valid source span.');
    }
    let indices = byParameter.get(parameter);
    if (indices === undefined) {
      indices = new Set();
      byParameter.set(parameter, indices);
    }
    if (indices.has(request.index)) return;
    indices.add(request.index);
    unique.push(
      Object.freeze({
        parameter,
        index: request.index,
        source: Object.freeze({ ...request.source }),
      }),
    );
  });
  return Object.freeze(unique);
}

function inspectExpressionDependencies(
  slot: PreinstallationNumericSlot,
  expression: BlueprintNumericExpression,
  session: BlueprintParameterSession,
  declarationsByHandle: ReadonlyMap<BlueprintParameterHandle, CapturedBlueprintParameter>,
): InspectedProducerExpression {
  let inspection: ReturnType<typeof inspectRegisteredBlueprintNumericExpression>;
  try {
    inspection = inspectRegisteredBlueprintNumericExpression(session, expression, slot.fieldPath);
  } catch (error) {
    locateSlotFailure(slot, error);
  }

  const automaticDependencies: BlueprintParameterHandle[] = [];
  for (const dependency of inspection.dependencies) {
    let registration: BlueprintParameterRegistration | undefined;
    try {
      registration = findBlueprintParameterHandle(dependency);
    } catch (error) {
      locateSlotFailure(slot, error);
    }
    if (registration === undefined) {
      fail(
        'CP1001',
        slot.fieldPath,
        'numeric expression contains a dependency without an authentic registration.',
        slot.source,
      );
    }
    const declaration = declarationForRoot(dependency, slot, declarationsByHandle, registration);
    if (declaration.registration.kind !== 'number') {
      fail(
        'CP1001',
        slot.fieldPath,
        'numeric expression dependency is not a NUMBER declaration.',
        slot.source,
      );
    }
    if (declaration.registration.defaultValue === undefined) {
      automaticDependencies.push(declaration.handle);
    }
  }
  for (const dependency of inspection.signalPropertyDependencies) {
    let registration: BlueprintParameterRegistration | undefined;
    try {
      registration = findBlueprintParameterHandle(dependency);
    } catch (error) {
      locateSlotFailure(slot, error);
    }
    if (registration?.kind !== 'signal') {
      fail(
        'CP1001',
        slot.fieldPath,
        'numeric Signal property dependency is not an authentic Signal declaration.',
        slot.source,
      );
    }
    declarationForRoot(dependency, slot, declarationsByHandle, registration);
  }

  return {
    automaticDependencies: Object.freeze(automaticDependencies),
    hasIngredientDependencies: inspection.ingredientDependencies.length > 0,
    hasSignalPropertyDependencies: inspection.signalPropertyDependencies.length > 0,
  };
}

function resolveExpression(
  slot: PreinstallationNumericSlot,
  expression: BlueprintNumericExpression,
  automaticDependencies: readonly BlueprintParameterHandle[],
  session: BlueprintParameterSession,
  choicesByHandle: ReadonlyMap<BlueprintParameterHandle, number>,
  evaluatedExpressions: Map<BlueprintNumericExpression, number>,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): number | undefined {
  const bindings: BlueprintParameterBinding[] = automaticDependencies.map((parameter) => {
    const value = choicesByHandle.get(parameter);
    if (value === undefined) {
      fail(
        'CP1002',
        slot.fieldPath,
        'automatic numeric expression dependency has no selected original.',
        slot.source,
      );
    }
    return { parameter, value };
  });

  let evaluated = evaluatedExpressions.get(expression);
  if (evaluated === undefined) {
    try {
      const result = evaluateRegisteredBlueprintNumericExpressionResult(
        session,
        expression,
        bindings,
        undefined,
        signalPropertyFor,
      );
      if (result.status === 'unresolved') return undefined;
      evaluated = result.value;
    } catch (error) {
      locateSlotFailure(slot, error);
    }
    evaluatedExpressions.set(expression, evaluated);
  }
  try {
    return finalSlotValue(slot, evaluated);
  } catch (error) {
    locateSlotFailure(slot, error);
  }
}

type SlotResolution =
  | { readonly kind: 'automatic' }
  | { readonly kind: 'resolved'; readonly value: number }
  | {
      readonly kind: 'final-original';
      readonly expression: BlueprintNumericExpression;
      readonly resolvedValue?: number;
    }
  | {
      readonly kind: 'deferred';
      readonly expression: BlueprintNumericExpression;
      readonly automaticDependencies: readonly BlueprintParameterHandle[];
      readonly requiresFinalOriginal: boolean;
    };

function resolveSlotValue(
  slot: PreinstallationNumericSlot,
  session: BlueprintParameterSession,
  declarationsByHandle: ReadonlyMap<BlueprintParameterHandle, CapturedBlueprintParameter>,
  evaluatedExpressions: Map<BlueprintNumericExpression, number>,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): SlotResolution {
  if (typeof slot.root === 'number') {
    return { kind: 'resolved', value: finalSlotValue(slot, slot.root) };
  }

  const registration = findBlueprintParameterHandle(slot.root);
  if (registration !== undefined) {
    const declaration = declarationForRoot(slot.root, slot, declarationsByHandle, registration);
    if (declaration.registration.kind !== 'number') {
      fail('CP1001', slot.fieldPath, 'numeric slot root is not a NUMBER declaration.', slot.source);
    }
    const defaultValue = declaration.registration.defaultValue;
    if (defaultValue === undefined) return { kind: 'automatic' };
    if (typeof defaultValue !== 'number') {
      fail('CP1001', slot.fieldPath, 'NUMBER declaration has a non-numeric default.', slot.source);
    }
    try {
      return { kind: 'resolved', value: finalSlotValue(slot, defaultValue) };
    } catch (error) {
      locateSlotFailure(slot, error);
    }
  }

  if (isRegisteredBlueprintNumericExpression(slot.root)) {
    const { automaticDependencies, hasIngredientDependencies, hasSignalPropertyDependencies } =
      inspectExpressionDependencies(slot, slot.root, session, declarationsByHandle);
    if (hasIngredientDependencies) {
      return { kind: 'final-original', expression: slot.root };
    }
    if (automaticDependencies.length > 0) {
      return {
        kind: 'deferred',
        expression: slot.root,
        automaticDependencies,
        requiresFinalOriginal: hasSignalPropertyDependencies,
      };
    }
    const value = resolveExpression(
      slot,
      slot.root,
      automaticDependencies,
      session,
      new Map(),
      evaluatedExpressions,
      signalPropertyFor,
    );
    if (hasSignalPropertyDependencies) {
      return {
        kind: 'final-original',
        expression: slot.root,
        ...(value === undefined ? {} : { resolvedValue: value }),
      };
    }
    if (value === undefined) {
      fail('CP1002', slot.fieldPath, 'numeric expression could not be resolved.', slot.source);
    }
    return {
      kind: 'resolved',
      value,
    };
  }
  if (inspectBlueprintRecipeIngredientReference(slot.root) !== undefined) {
    return { kind: 'automatic' };
  }
  fail(
    'CP1002',
    slot.fieldPath,
    'numeric slot root is not an authentic literal, NUMBER handle, or registered expression.',
    slot.source,
  );
}

function reserveExplicitDefaults(
  declarations: readonly CapturedBlueprintParameter[],
  reservations: Set<number>,
): void {
  for (const { registration } of declarations) {
    const defaultValue = registration.defaultValue;
    if (
      registration.kind === 'number' &&
      typeof defaultValue === 'number' &&
      isInt32(defaultValue)
    ) {
      reservations.add(defaultValue);
    }
  }
}

/**
 * Composes producer numeric roots with the existing deterministic allocator and
 * resolved-default binding context. This producer-only slice does not establish
 * coverage of every physical Entity or authorize whole-source collision safety.
 */
export function createProducerNumberDefaultContext(
  session: BlueprintParameterSession,
  declarationsValue: readonly CapturedBlueprintParameter[],
  producers: readonly CombinatorDescriptor[],
  amountOriginalRequestsValue: readonly SourceRecipeIngredientAmountOriginalRequest[] = [],
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): SourceResolvedNumberDefaultContext {
  const declarations = inspectSourceResolvedNumberDefaultDeclarations(session, declarationsValue);
  const declarationsByHandle = new Map(
    declarations.map((declaration) => [declaration.handle, declaration] as const),
  );
  const amountOriginalRequests = uniqueAmountOriginalRequests(
    session,
    declarationsByHandle,
    amountOriginalRequestsValue,
  );
  const reservations = new Set<number>();
  reserveExplicitDefaults(declarations, reservations);

  let slots: readonly PreinstallationNumericSlot[];
  try {
    slots = collectPreinstallationNumericSlots(session, producers);
  } catch (error) {
    locateProducerFailure(producers, error);
  }
  const evaluatedExpressions = new Map<BlueprintNumericExpression, number>();
  const deferredExpressions: Array<{
    readonly slot: PreinstallationNumericSlot;
    readonly expression: BlueprintNumericExpression;
    readonly automaticDependencies: readonly BlueprintParameterHandle[];
    readonly requiresFinalOriginal: boolean;
  }> = [];
  const expressionOriginalRequests: Array<{
    readonly expression: BlueprintNumericExpression;
    readonly source: SourceSpan;
  }> = [];
  const expressionOriginalRoots = new Set<BlueprintNumericExpression>();
  for (const slot of slots) {
    const resolution = resolveSlotValue(
      slot,
      session,
      declarationsByHandle,
      evaluatedExpressions,
      signalPropertyFor,
    );
    if (resolution.kind === 'resolved' && isInt32(resolution.value)) {
      reservations.add(resolution.value);
    } else if (resolution.kind === 'deferred') {
      deferredExpressions.push({ slot, ...resolution });
    } else if (resolution.kind === 'final-original') {
      if (resolution.resolvedValue !== undefined && isInt32(resolution.resolvedValue)) {
        reservations.add(resolution.resolvedValue);
      }
      if (!expressionOriginalRoots.has(resolution.expression)) {
        expressionOriginalRoots.add(resolution.expression);
        expressionOriginalRequests.push(
          Object.freeze({
            expression: resolution.expression,
            source: Object.freeze({ ...slot.source }),
          }),
        );
      }
    }
  }

  const missingNumbers = declarations.filter(
    ({ registration }) => registration.kind === 'number' && registration.defaultValue === undefined,
  );
  const chosen = selectAutomaticNumberDefaults([...reservations], missingNumbers.length);
  for (const value of chosen) reservations.add(value);
  const choices: BlueprintParameterBinding[] = missingNumbers.map(({ handle }, index) =>
    Object.freeze({ parameter: handle, value: chosen[index]! }),
  );
  const choicesByHandle = new Map<BlueprintParameterHandle, number>(
    missingNumbers.map(({ handle }, index) => [handle, chosen[index]!] as const),
  );
  for (const {
    slot,
    expression,
    automaticDependencies,
    requiresFinalOriginal,
  } of deferredExpressions) {
    const value = resolveExpression(
      slot,
      expression,
      automaticDependencies,
      session,
      choicesByHandle,
      evaluatedExpressions,
      signalPropertyFor,
    );
    if (value !== undefined && isInt32(value)) {
      reservations.add(value);
    }
    if (
      (value === undefined || requiresFinalOriginal) &&
      !expressionOriginalRoots.has(expression)
    ) {
      expressionOriginalRoots.add(expression);
      expressionOriginalRequests.push(
        Object.freeze({ expression, source: Object.freeze({ ...slot.source }) }),
      );
    }
  }
  const derivedOriginalValues = selectAutomaticNumberDefaults(
    [...reservations],
    amountOriginalRequests.length + expressionOriginalRequests.length,
  );
  const amountOriginals: SourceRecipeIngredientAmountOriginal[] = amountOriginalRequests.map(
    (request, index) => Object.freeze({ ...request, original: derivedOriginalValues[index]! }),
  );
  const expressionOriginals: SourceNumericExpressionOriginal[] = expressionOriginalRequests.map(
    (request, index) =>
      Object.freeze({
        ...request,
        original: derivedOriginalValues[amountOriginalRequests.length + index]!,
      }),
  );
  return createSourceResolvedNumberDefaultContext(
    session,
    declarations,
    choices,
    amountOriginals,
    expressionOriginals,
    signalPropertyFor,
  );
}
