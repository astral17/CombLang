import { int32, type SignalId } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';

import { freezeConfigurationData, prefixExpressionError } from './blueprint-configuration-utils.js';
import {
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  lookupBlueprintParameterSlot,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from './blueprint-parameter-validation.js';
import {
  BlueprintParameterError,
  findBlueprintParameterHandle,
  inspectBlueprintParameterHandle,
  resolveBlueprintSignalParameterQuality,
} from './blueprint-parameters.js';
import { inspectBlueprintRecipeIngredientReference } from './blueprint-recipe-ingredient-reference.js';
import type {
  BlueprintNumericExpression,
  BlueprintNumericSignalPropertyResolver,
} from './blueprint-numeric-expression.js';
import {
  evaluateBlueprintNumericExpressionWithIngredients,
  indexRecipeIngredientResolutions,
  resolveBlueprintNumericIngredientAmount,
} from './blueprint-numeric-expression-resolution.js';
import type { ConstantRecipeIngredientResolution } from './constant-configuration-template.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from './blueprint-numeric-expression-bridge.js';
import {
  inspectSelectorConfigurationTemplate,
  type SelectorConfigurationTemplate,
} from './selector-configuration-template.js';
import type { LogicalNetworkRef, SelectorProducerConfig } from './ir.js';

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

/** Resolves a Selector template completely to a fresh concrete config for NCIR. */
export function bindSelectorConfigurationTemplate(
  templateValue: unknown,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  recipeIngredientResolutions: readonly ConstantRecipeIngredientResolution[] = [],
  numericExpressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): SelectorProducerConfig {
  const { session } = inspectSelectorConfigurationTemplate(templateValue, '$.template');
  const template = templateValue as SelectorConfigurationTemplate;
  const bindings = readBlueprintParameterBindings(session, bindingsValue);
  const ingredientResolutions = indexRecipeIngredientResolutions(
    session,
    recipeIngredientResolutions,
    '$.recipeIngredientResolutions',
  );
  const explicit = new Map<object, unknown>();
  for (const binding of bindings) explicit.set(binding.parameter, binding.value);

  const used = new Set<object>();
  const resolvedNumbers = new Map<object, number>();
  const resolvedSignals = new Map<object, SignalId>();

  const resolveNumber = (value: unknown, path: string): number => {
    const slot = lookupBlueprintParameterSlot(value, 'number', session, path);
    if (slot === undefined) {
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
      'Selector indices must be safe integers.',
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

  const resolveIndex = (value: unknown, path: string): number | SignalId => {
    const ingredient = inspectBlueprintRecipeIngredientReference(value);
    if (ingredient !== undefined) {
      if (ingredient.session !== session) {
        fail(
          path,
          'recipe ingredient reference belongs to a different parameter session.',
          ingredient.source,
          'CP1001',
        );
      }
      if (ingredient.slot !== 'signal' && ingredient.slot !== 'amount') {
        fail(
          path,
          'Selector indices accept only ingredient Signals or amounts.',
          ingredient.source,
          'CP1001',
        );
      }
      used.add(ingredient.parameter);
      const resolution = ingredientResolutions.get(ingredient.parameter)?.get(ingredient.index);
      if (ingredient.slot === 'amount') {
        return resolveBlueprintNumericIngredientAmount(ingredient, resolution, path, 'Selector');
      }
      if (resolution === undefined) {
        fail(
          path,
          'recipe ingredient reference was not resolved for this binding.',
          ingredient.source,
          'CP1002',
        );
      }
      if (resolution.status === 'absent') return 0;
      if (resolution.status === 'unresolved') {
        fail(
          path,
          'recipe ingredient Signal is unresolved for this Selector index.',
          ingredient.source,
          'CP1002',
        );
      }
      if (resolution.signal === undefined) {
        fail(
          path,
          'present recipe ingredient resolution has no Signal.',
          ingredient.source,
          'CP1002',
        );
      }
      return canonicalizeBlueprintParameterSignal(resolution.signal, path, ingredient.source);
    }
    const registration = findBlueprintParameterHandle(value);
    if (registration?.kind === 'number') return resolveNumber(value, path);
    if (registration?.kind === 'signal') return resolveSignal(value, path);
    if (isRegisteredBlueprintNumericExpression(value)) {
      const inspection = inspectRegisteredBlueprintNumericExpression(session, value, path);
      const dependencies = new Set<object>(inspection.dependencies);
      for (const dependency of inspection.dependencies) used.add(dependency);
      for (const dependency of inspection.signalPropertyDependencies) {
        dependencies.add(dependency);
        used.add(dependency);
      }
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
          'Selector',
          signalPropertyFor,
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
              'unresolved Selector expression has no allocated signed-int32 final original.',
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
        'Selector indices must be safe integers.',
      );
      return int32(number);
    }
    if (typeof value === 'number') {
      return int32(assertBlueprintParameterNumberValue(value, path, 'safe-integer'));
    }
    return canonicalizeBlueprintParameterSignal(value, path);
  };

  const concrete: SelectorProducerConfig =
    template.operation === 'select'
      ? {
          operation: 'select',
          input: cloneNetworkReference(template.input),
          selectMax: template.selectMax,
          index: resolveIndex(template.index, '$.index'),
        }
      : {
          operation: 'count',
          input: cloneNetworkReference(template.input),
          output: resolveSignal(template.output, '$.output'),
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

  return freezeConfigurationData(concrete);
}
