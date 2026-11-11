import type { BlueprintNumericExpressionEvaluation } from './blueprint-numeric-expression.js';
import { int32 } from '@comblang/factorio';
import { evaluateRegisteredBlueprintNumericExpressionResult } from './blueprint-numeric-expression-bridge.js';
import {
  assertBlueprintParameterFromSession,
  BlueprintParameterError,
  type BlueprintParameterHandle,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
} from './blueprint-parameters.js';
import {
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  type BlueprintParameterBinding,
} from './blueprint-parameter-validation.js';
import type { ConstantRecipeIngredientResolution } from './constant-configuration-template.js';
import type { BlueprintNumericExpression } from './blueprint-numeric-expression.js';
import type { BlueprintNumericSignalPropertyResolver } from './blueprint-numeric-expression.js';
import type { RegisteredBlueprintRecipeIngredientReference } from './blueprint-recipe-ingredient-reference.js';

export type BlueprintNumericIngredientConsumer = 'Arithmetic' | 'Decider' | 'Selector';

/** Resolves one authenticated quantity leaf, retaining only its final int32 original on fallback. */
export function resolveBlueprintNumericIngredientAmount(
  reference: RegisteredBlueprintRecipeIngredientReference,
  resolution: ConstantRecipeIngredientResolution | undefined,
  path: string,
  consumer: BlueprintNumericIngredientConsumer,
): number {
  if (reference.slot !== 'amount') {
    throw new BlueprintParameterError(
      'CP1001',
      path,
      `${consumer} numeric slots accept only authenticated ingredient amounts.`,
      reference.source,
    );
  }
  if (resolution === undefined) {
    const detail =
      consumer === 'Arithmetic'
        ? 'recipe ingredient amount was not resolved for this Arithmetic operand.'
        : consumer === 'Decider'
          ? 'recipe ingredient amount was not resolved for this Decider numeric slot.'
          : 'recipe ingredient amount was not resolved for this Selector numeric index.';
    throw new BlueprintParameterError('CP1002', path, detail, reference.source);
  }

  if (
    resolution.status === 'present' &&
    resolution.amountResolved !== false &&
    resolution.signal !== undefined
  ) {
    const resolvedSignal = canonicalizeBlueprintParameterSignal(
      resolution.signal,
      `${path}.ingredient`,
      reference.source,
    );
    if (resolvedSignal.type === 'item') {
      if (resolution.amount === undefined) {
        throw new BlueprintParameterError(
          'CP1002',
          path,
          'present item ingredient resolution has no amount.',
          reference.source,
        );
      }
      const safeAmount = assertBlueprintParameterNumberValue(
        resolution.amount,
        `${path}.ingredient.amount`,
        'safe-integer',
        reference.source,
        consumer === 'Arithmetic'
          ? 'recipe ingredient amounts used in Arithmetic operands must be safe integers.'
          : consumer === 'Decider'
            ? 'recipe ingredient amounts used in Decider numeric slots must be safe integers.'
            : 'recipe ingredient amounts used in Selector numeric indices must be safe integers.',
      );
      return int32(safeAmount);
    }
  }

  const original = resolution.amount;
  if (
    original === undefined ||
    !Number.isSafeInteger(original) ||
    original < -2147483648 ||
    original > 2147483647
  ) {
    const detail =
      consumer === 'Arithmetic'
        ? 'unresolved Arithmetic ingredient amount has no allocated signed-int32 original.'
        : consumer === 'Decider'
          ? 'unresolved Decider ingredient amount has no allocated signed-int32 original.'
          : 'unresolved Selector ingredient amount has no allocated signed-int32 original.';
    throw new BlueprintParameterError('CP1002', path, detail, reference.source);
  }
  return original;
}

export function indexRecipeIngredientResolutions(
  session: BlueprintParameterSession,
  resolutions: readonly ConstantRecipeIngredientResolution[],
  path: string,
): Map<BlueprintParameterHandle, Map<number, ConstantRecipeIngredientResolution>> {
  const indexed = new Map<
    BlueprintParameterHandle,
    Map<number, ConstantRecipeIngredientResolution>
  >();
  for (const [index, resolution] of resolutions.entries()) {
    const owned = assertBlueprintParameterFromSession(
      session,
      resolution.parameter,
      `${path}[${index}].parameter`,
    );
    if (owned.kind !== 'signal') {
      throw new BlueprintParameterError(
        'CP1001',
        `${path}[${index}].parameter`,
        'recipe ingredient resolutions require a Signal parameter.',
        owned.source,
      );
    }
    let byIndex = indexed.get(resolution.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      indexed.set(resolution.parameter, byIndex);
    }
    if (byIndex.has(resolution.index)) {
      throw new BlueprintParameterError(
        'CP1001',
        `${path}[${index}]`,
        'duplicate recipe ingredient resolution.',
        owned.source,
      );
    }
    if (!Number.isSafeInteger(resolution.index) || resolution.index < 0) {
      throw new BlueprintParameterError(
        'CP1000',
        `${path}[${index}].index`,
        'expected a non-negative safe integer ingredient index.',
        owned.source,
      );
    }
    if (
      resolution.status !== 'absent' &&
      resolution.status !== 'present' &&
      resolution.status !== 'unresolved'
    ) {
      throw new BlueprintParameterError(
        'CP1000',
        `${path}[${index}].status`,
        'expected an absent, present, or unresolved recipe ingredient resolution.',
        owned.source,
      );
    }
    byIndex.set(resolution.index, resolution);
  }
  return indexed;
}

export function evaluateBlueprintNumericExpressionWithIngredients(
  session: BlueprintParameterSession,
  expression: BlueprintNumericExpression,
  bindings: readonly BlueprintParameterBinding[],
  resolutionFor: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => ConstantRecipeIngredientResolution | undefined,
  path: string,
  owner: 'Constant' | 'Arithmetic' | 'Decider' | 'Selector',
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): BlueprintNumericExpressionEvaluation {
  return evaluateRegisteredBlueprintNumericExpressionResult(
    session,
    expression,
    bindings,
    (reference) => {
      const resolution = resolutionFor(reference.parameter, reference.index);
      if (resolution === undefined) {
        throw new BlueprintParameterError(
          'CP1002',
          path,
          `recipe ingredient amount was not resolved for this ${owner} expression.`,
          reference.source,
        );
      }
      if (resolution.status !== 'present' || resolution.amountResolved === false) return undefined;
      if (resolution.signal === undefined) {
        throw new BlueprintParameterError(
          'CP1002',
          path,
          `present recipe ingredient resolution has no Signal for this ${owner} expression.`,
          reference.source,
        );
      }
      const resolvedSignal = canonicalizeBlueprintParameterSignal(
        resolution.signal,
        `${path}.ingredient`,
        reference.source,
      );
      if (resolvedSignal.type !== 'item') return undefined;
      if (resolution.amount === undefined) {
        throw new BlueprintParameterError(
          'CP1002',
          path,
          `present item ingredient resolution has no amount for this ${owner} expression.`,
          reference.source,
        );
      }
      if (!Number.isSafeInteger(resolution.amount)) {
        throw new BlueprintParameterError(
          'CP1000',
          `${path}.ingredient.amount`,
          `recipe ingredient amounts used in ${owner} expressions must be safe integers.`,
          reference.source,
        );
      }
      return resolution.amount;
    },
    signalPropertyFor,
  );
}
