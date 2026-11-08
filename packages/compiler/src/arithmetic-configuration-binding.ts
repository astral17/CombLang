import { int32, type SignalId } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';

import {
  freezeConfigurationDataSkippingFrozen,
  prefixExpressionError,
} from './blueprint-configuration-utils.js';
import {
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  lookupBlueprintParameterSlot,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from './blueprint-parameter-validation.js';
import {
  BlueprintParameterError,
  inspectBlueprintParameterHandle,
  resolveBlueprintSignalParameterQuality,
} from './blueprint-parameters.js';
import {
  inspectArithmeticConfigurationTemplate,
  type ArithmeticConfigurationTemplate,
  type ArithmeticTemplateOperand,
  type ArithmeticTemplateOutput,
} from './arithmetic-configuration-template.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from './blueprint-numeric-expression-bridge.js';
import {
  evaluateBlueprintNumericExpressionWithIngredients,
  indexRecipeIngredientResolutions,
} from './blueprint-numeric-expression-resolution.js';
import type { ConstantRecipeIngredientResolution } from './constant-configuration-template.js';
import type { BlueprintNumericExpression } from './blueprint-numeric-expression.js';
import { inspectBlueprintRecipeIngredientReference } from './blueprint-recipe-ingredient-reference.js';
import type { ArithmeticProducerConfig, LogicalNetworkRef } from './ir.js';

function fail(
  path: string,
  message: string,
  span?: SourceSpan,
  code: 'CP1000' | 'CP1001' | 'CP1002' = 'CP1000',
): never {
  throw new BlueprintParameterError(code, path, message, span);
}

function cloneNetworkReference(reference: LogicalNetworkRef): LogicalNetworkRef {
  return reference.refKind === 'single'
    ? { refKind: 'single', network: reference.network }
    : { refKind: 'pair', networks: [reference.networks[0], reference.networks[1]] };
}

/** Resolves one Arithmetic template completely before returning concrete config for NCIR. */
export function bindArithmeticConfigurationTemplate(
  templateValue: unknown,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
): ArithmeticProducerConfig {
  const { session } = inspectArithmeticConfigurationTemplate(templateValue, '$.template');
  const template = templateValue as ArithmeticConfigurationTemplate;
  const bindings = readBlueprintParameterBindings(session, bindingsValue);
  const explicit = new Map<object, unknown>();
  for (const binding of bindings) explicit.set(binding.parameter, binding.value);
  const ingredientResolutions = indexRecipeIngredientResolutions(
    session,
    recipeIngredientResolutions,
    '$.recipeIngredientResolutions',
  );

  const used = new Set<object>();
  const resolvedNumbers = new Map<object, number>();
  const resolvedSignals = new Map<object, SignalId>();

  const resolveNumber = (value: unknown, path: string): number => {
    const ingredient = inspectBlueprintRecipeIngredientReference(value);
    if (ingredient !== undefined) {
      if (ingredient.session !== session || ingredient.slot !== 'amount') {
        fail(
          path,
          'Arithmetic numeric operands accept only authenticated ingredient amounts from their owning session.',
          ingredient.source,
          'CP1001',
        );
      }
      used.add(ingredient.parameter);
      const resolution = ingredientResolutions.get(ingredient.parameter)?.get(ingredient.index);
      if (resolution === undefined) {
        fail(
          path,
          'recipe ingredient amount was not resolved for this Arithmetic operand.',
          ingredient.source,
          'CP1002',
        );
      }
      if (
        resolution.status === 'present' &&
        resolution.amountResolved !== false &&
        resolution.signal !== undefined
      ) {
        const resolvedSignal = canonicalizeBlueprintParameterSignal(
          resolution.signal,
          `${path}.ingredient`,
          ingredient.source,
        );
        if (resolvedSignal.type === 'item') {
          if (resolution.amount === undefined) {
            fail(
              path,
              'present item ingredient resolution has no amount.',
              ingredient.source,
              'CP1002',
            );
          }
          return int32(
            assertBlueprintParameterNumberValue(
              resolution.amount,
              `${path}.ingredient.amount`,
              'safe-integer',
              ingredient.source,
              'recipe ingredient amounts used in Arithmetic operands must be safe integers.',
            ),
          );
        }
      }
      const original = resolution.amount;
      if (
        original === undefined ||
        !Number.isSafeInteger(original) ||
        original < -2147483648 ||
        original > 2147483647
      ) {
        fail(
          path,
          'unresolved Arithmetic ingredient amount has no allocated signed-int32 original.',
          ingredient.source,
          'CP1002',
        );
      }
      return original;
    }
    const slot = lookupBlueprintParameterSlot(value, 'number', session, path);
    if (slot === undefined) {
      if (isRegisteredBlueprintNumericExpression(value)) {
        const inspection = inspectRegisteredBlueprintNumericExpression(session, value, path);
        const dependencies = new Set<object>(inspection.dependencies);
        for (const dependency of inspection.dependencies) used.add(dependency);
        for (const dependency of inspection.ingredientDependencies) {
          used.add(dependency.parameter);
        }
        const expressionBindings = bindings
          .filter((binding) => dependencies.has(binding.parameter))
          .map(({ parameter, value: bindingValue }) => ({ parameter, value: bindingValue }));
        let evaluated: number;
        try {
          const result = evaluateBlueprintNumericExpressionWithIngredients(
            session,
            value,
            expressionBindings,
            (parameter, index) => ingredientResolutions.get(parameter)?.get(index),
            path,
            'Arithmetic',
          );
          if (result.status === 'resolved') {
            evaluated = result.value;
          } else {
            const original = numericExpressionOriginalFor?.(value);
            if (
              original === undefined ||
              !Number.isSafeInteger(original) ||
              original < -2147483648 ||
              original > 2147483647
            ) {
              fail(
                path,
                'unresolved Arithmetic expression has no allocated signed-int32 final original.',
                inspection.source,
                'CP1002',
              );
            }
            evaluated = original;
          }
        } catch (error) {
          prefixExpressionError(error, path);
        }
        const number = assertBlueprintParameterNumberValue(
          evaluated,
          path,
          'safe-integer',
          inspection.source,
          'Arithmetic literal values must be safe integers.',
        );
        return int32(number);
      }
      return int32(assertBlueprintParameterNumberValue(value, path, 'safe-integer'));
    }
    used.add(slot.handle);
    if (resolvedNumbers.has(slot.handle)) return resolvedNumbers.get(slot.handle)!;
    const supplied = explicit.has(slot.handle);
    const resolved = supplied ? explicit.get(slot.handle) : slot.registration.defaultValue;
    if (resolved === undefined) {
      if (supplied) fail(path, 'a binding value cannot be undefined.', slot.registration.source);
      fail(
        path,
        `parameter "${slot.registration.label}" has no binding or default.`,
        slot.registration.source,
        'CP1002',
      );
    }
    const number = assertBlueprintParameterNumberValue(
      resolved,
      path,
      'safe-integer',
      slot.registration.source,
      'Arithmetic literal values must be safe integers.',
    );
    const normalized = int32(number);
    resolvedNumbers.set(slot.handle, normalized);
    return normalized;
  };

  const resolveSignal = (value: unknown, path: string): SignalId => {
    const slot = lookupBlueprintParameterSlot(value, 'signal', session, path);
    if (slot === undefined) return canonicalizeBlueprintParameterSignal(value, path);
    used.add(slot.handle);
    let normalized = resolvedSignals.get(slot.handle);
    if (normalized === undefined) {
      const supplied = explicit.has(slot.handle);
      const resolved = supplied ? explicit.get(slot.handle) : slot.registration.defaultValue;
      if (resolved === undefined) {
        if (supplied) fail(path, 'a binding value cannot be undefined.', slot.registration.source);
        fail(
          path,
          `parameter "${slot.registration.label}" has no binding or default.`,
          slot.registration.source,
          'CP1002',
        );
      }
      normalized = canonicalizeBlueprintParameterSignal(resolved, path, slot.registration.source);
      resolvedSignals.set(slot.handle, normalized);
    }
    return resolveBlueprintSignalParameterQuality(value, normalized);
  };

  const resolveOperand = (operand: ArithmeticTemplateOperand, path: string) => {
    if (operand.kind === 'constant') {
      return {
        kind: 'constant' as const,
        value: resolveNumber(operand.value, `${path}.value`),
      };
    }
    if (operand.kind === 'each') {
      return { kind: 'each' as const, ...cloneNetworkReference(operand) };
    }
    return {
      kind: 'signal' as const,
      signal: resolveSignal(operand.signal, `${path}.signal`),
      ...cloneNetworkReference(operand),
    };
  };

  const resolveOutput = (output: ArithmeticTemplateOutput) =>
    output.kind === 'each'
      ? { kind: 'each' as const }
      : { kind: 'signal' as const, signal: resolveSignal(output.signal, '$.output.signal') };

  const concrete: ArithmeticProducerConfig = {
    left: resolveOperand(template.left, '$.left'),
    operation: template.operation,
    right: resolveOperand(template.right, '$.right'),
    output: resolveOutput(template.output),
  };

  for (const [parameter] of explicit) {
    if (!used.has(parameter)) {
      const registration = inspectBlueprintParameterHandle(parameter, '$.bindings');
      fail(
        '$.bindings',
        `parameter "${registration.label}" is not used by this template.`,
        registration.source,
        'CP1001',
      );
    }
  }

  return freezeConfigurationDataSkippingFrozen(concrete);
}
