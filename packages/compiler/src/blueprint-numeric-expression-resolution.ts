import type { BlueprintNumericExpressionEvaluation } from './blueprint-numeric-expression.js';
import { evaluateRegisteredBlueprintNumericExpressionResult } from './blueprint-numeric-expression-bridge.js';
import {
  assertBlueprintParameterFromSession,
  BlueprintParameterError,
  type BlueprintParameterHandle,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
} from './blueprint-parameters.js';
import {
  canonicalizeBlueprintParameterSignal,
  type BlueprintParameterBinding,
} from './blueprint-parameter-validation.js';
import type { ConstantRecipeIngredientResolution } from './constant-configuration-template.js';
import type { BlueprintNumericExpression } from './blueprint-numeric-expression.js';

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
  owner: 'Constant' | 'Arithmetic' | 'Decider',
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
  );
}
