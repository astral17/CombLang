import {
  BlueprintParameterError,
  inspectBlueprintSignalParameterSourceView,
  findBlueprintParameterHandle,
  type BlueprintParameterSession,
} from './blueprint-parameters.js';
import { isRegisteredBlueprintNumericExpression } from './blueprint-numeric-expression-bridge.js';
import { inspectBlueprintRecipeIngredientReference } from './blueprint-recipe-ingredient-reference.js';
import { constantConfigurationLimits } from '@comblang/factorio';

// Freeze only already validated, newly constructed internal configuration data.
// These helpers preserve nominal references; they do not clone or validate caller input.

/** Replaces opaque source values before a template is serialized for its byte budget. */
export function serializeBlueprintConfigurationBudgetData(
  value: unknown,
  session: BlueprintParameterSession,
): unknown {
  const parameter = findBlueprintParameterHandle(value);
  if (parameter !== undefined) {
    if (parameter.kind === 'number') return { kind: 'number-parameter' };
    const signalUse = inspectBlueprintSignalParameterSourceView(value, session, '$.template');
    return signalUse?.fixedQuality === undefined
      ? { kind: 'signal-parameter' }
      : { kind: 'signal-parameter', quality: signalUse.fixedQuality };
  }
  if (isRegisteredBlueprintNumericExpression(value)) return { kind: 'numeric-expression' };
  const ingredient = inspectBlueprintRecipeIngredientReference(value);
  if (ingredient !== undefined) {
    return { kind: 'recipe-ingredient-reference', index: ingredient.index, slot: ingredient.slot };
  }
  if (Array.isArray(value)) {
    return value.map((child) => serializeBlueprintConfigurationBudgetData(child, session));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        serializeBlueprintConfigurationBudgetData(child, session),
      ]),
    );
  }
  return value;
}

/** Counts fixed-quality source-view metadata against the owning template's existing budget. */
export function addBlueprintSignalQualityUseBudget(
  budget: { parameterBytes: number },
  value: unknown,
  session: BlueprintParameterSession,
  path: string,
): void {
  const signalUse = inspectBlueprintSignalParameterSourceView(value, session, path);
  if (signalUse?.fixedQuality === undefined) return;
  budget.parameterBytes += new TextEncoder().encode(
    JSON.stringify({ kind: 'signal-quality-use', quality: signalUse.fixedQuality }),
  ).byteLength;
  if (budget.parameterBytes > constantConfigurationLimits.maxBytes) {
    throw new BlueprintParameterError(
      'CP1000',
      path,
      `template exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
      signalUse.source,
    );
  }
}

/** Preserves the policy that already-frozen objects and their children are left alone. */
export function freezeConfigurationDataSkippingFrozen<T>(value: T): T {
  if (findBlueprintParameterHandle(value) !== undefined) return value;
  if (inspectBlueprintRecipeIngredientReference(value) !== undefined) return value;
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>))
      freezeConfigurationDataSkippingFrozen(child);
    Object.freeze(value);
  }
  return value;
}

/** Preserves the policy that children are traversed even beneath already-frozen objects. */
export function freezeConfigurationData<T>(value: T): T {
  if (findBlueprintParameterHandle(value) !== undefined) return value;
  if (inspectBlueprintRecipeIngredientReference(value) !== undefined) return value;
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>))
      freezeConfigurationData(child);
    if (!Object.isFrozen(value)) Object.freeze(value);
  }
  return value;
}

/** Relocates an expression error to its configuration slot without losing its diagnostic. */
export function prefixExpressionError(error: unknown, path: string): never {
  if (!(error instanceof BlueprintParameterError)) throw error;
  const suffix =
    error.path === '$' || error.path === '$.value'
      ? ''
      : error.path.startsWith('$')
        ? error.path.slice(1)
        : `.${error.path}`;
  const messagePrefix = `${error.path}: `;
  const message = error.message.startsWith(messagePrefix)
    ? error.message.slice(messagePrefix.length)
    : error.message;
  throw new BlueprintParameterError(error.code, `${path}${suffix}`, message, error.span);
}
