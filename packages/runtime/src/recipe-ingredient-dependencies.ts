import { constantConfigurationLimits, signal, type SignalId } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';
import type { PrototypeProvider } from '@comblang/prototypes';

import {
  assertBlueprintParameterFromSession,
  BlueprintParameterError,
  canonicalBlueprintParameterHandle,
  type BlueprintParameterHandle,
  type BlueprintParameterRegistration,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';
import {
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from '../../compiler/src/blueprint-parameter-validation.js';
import {
  selectRecipeIngredientFromRecipe,
  type RecipeIngredientSelection,
} from '../../prototypes/src/recipe-ingredient-selection.js';
import type { RecipePrototypeKey } from '../../prototypes/src/schema.js';
import {
  inspectSelectorConfigurationTemplate,
  type SelectorConfigurationTemplate,
} from '../../compiler/src/selector-configuration-template.js';
import {
  inspectArithmeticConfigurationTemplate,
  type ArithmeticConfigurationTemplate,
} from '../../compiler/src/arithmetic-configuration-template.js';
import {
  inspectDeciderConfigurationTemplate,
  type DeciderConfigurationTemplate,
} from '../../compiler/src/decider-configuration-template.js';
import {
  inspectConstantConfigurationTemplate,
  type ConstantConfigurationTemplate,
  type ConstantRecipeIngredientResolution,
} from '../../compiler/src/constant-configuration-template.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type RegisteredBlueprintRecipeIngredientReference,
} from '../../compiler/src/blueprint-recipe-ingredient-reference.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';

declare const dependencyBrand: unique symbol;

/** Opaque token that is nominally owned by one dependency context. */
export interface RecipeIngredientDependency {
  readonly [dependencyBrand]: true;
}

export type SuccessfulRecipeIngredientSelection = Extract<
  RecipeIngredientSelection,
  { readonly ok: true }
>;

export interface PresentRecipeIngredientDependency {
  readonly status: 'present';
  readonly dependency: RecipeIngredientDependency;
  readonly source: SourceSpan;
  readonly selection: SuccessfulRecipeIngredientSelection;
}

export interface AbsentRecipeIngredientDependency {
  readonly status: 'absent';
  readonly dependency: RecipeIngredientDependency;
  readonly source: SourceSpan;
  readonly recipe: RecipePrototypeKey;
  readonly index: number;
  readonly amount?: number;
}

export interface UnresolvedRecipeIngredientDependency {
  readonly status: 'unresolved';
  readonly dependency: RecipeIngredientDependency;
  readonly source: SourceSpan;
  readonly amount?: number;
}

export type ResolvedRecipeIngredientDependency =
  | PresentRecipeIngredientDependency
  | AbsentRecipeIngredientDependency
  | UnresolvedRecipeIngredientDependency;

export type RecipeIngredientDependencyFailureReason =
  | 'recipes-unavailable'
  | 'fluids-unavailable'
  | 'virtual-signals-unavailable'
  | 'unknown-recipe'
  | 'invalid-index';

export class RecipeIngredientDependencyError extends Error {
  readonly reason: RecipeIngredientDependencyFailureReason;
  readonly path: string;
  readonly source: SourceSpan;

  constructor(reason: RecipeIngredientDependencyFailureReason, path: string, source: SourceSpan) {
    const detail =
      reason === 'recipes-unavailable'
        ? 'prototype provider does not provide recipe data.'
        : reason === 'fluids-unavailable'
          ? 'prototype provider does not provide fluid data.'
          : reason === 'virtual-signals-unavailable'
            ? 'prototype provider does not provide virtual Signal data.'
            : reason === 'unknown-recipe'
              ? 'no recipe has the exact selected Signal name.'
              : 'the selected local ingredient index is invalid.';
    super(`${path}: ${detail}`);
    this.name = 'RecipeIngredientDependencyError';
    this.reason = reason;
    this.path = path;
    this.source = source;
  }
}

export interface RecipeIngredientDependencyContext {
  readonly dependencies: readonly RecipeIngredientDependency[];
  readonly resolved: readonly ResolvedRecipeIngredientDependency[];
  dependency(
    handle: BlueprintSignalParameterHandle,
    index: number,
    source: SourceSpan,
    unresolvedAmount?: number,
    resolveAmount?: boolean,
  ): RecipeIngredientDependency;
  resolve(overrides?: unknown): readonly ResolvedRecipeIngredientDependency[];
  reset(): readonly ResolvedRecipeIngredientDependency[];
  resultFor(dependency: RecipeIngredientDependency): ResolvedRecipeIngredientDependency | undefined;
}

interface DependencyRegistration {
  readonly token: RecipeIngredientDependency;
  readonly handle: BlueprintSignalParameterHandle;
  readonly registration: BlueprintParameterRegistration;
  readonly index: number;
  readonly source: SourceSpan;
  readonly unresolvedAmount?: number;
  readonly resolveAmount: boolean;
}

function fail(
  code: 'CP1000' | 'CP1001' | 'CP1002',
  path: string,
  message: string,
  source?: SourceSpan,
): never {
  throw new BlueprintParameterError(code, path, message, source);
}

function isObject(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function canonicalSource(value: unknown, path: string): SourceSpan {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('CP1000', path, 'expected a plain source span record.');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    fail('CP1000', path, 'expected a plain source span record.');
  }
  const fields = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') fail('CP1000', path, 'source spans cannot have symbol fields.');
    if (key !== 'fileId' && key !== 'start' && key !== 'end') {
      fail('CP1000', `${path}.${key}`, 'unknown source span field.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!('value' in descriptor)) {
      fail('CP1000', `${path}.${key}`, 'source span accessors are not supported.');
    }
    if (!descriptor.enumerable) {
      fail('CP1000', `${path}.${key}`, 'source span fields must be enumerable.');
    }
    fields[key] = descriptor.value;
  }
  if (typeof fields.fileId !== 'string' || fields.fileId.length === 0) {
    fail('CP1000', `${path}.fileId`, 'expected a non-empty source file identity.');
  }
  if (!Number.isSafeInteger(fields.start) || (fields.start as number) < 0) {
    fail('CP1000', `${path}.start`, 'expected a non-negative safe integer.');
  }
  if (!Number.isSafeInteger(fields.end) || (fields.end as number) < (fields.start as number)) {
    fail('CP1000', `${path}.end`, 'expected a safe integer not before start.');
  }
  if (new TextEncoder().encode(fields.fileId).byteLength > constantConfigurationLimits.maxBytes) {
    fail(
      'CP1000',
      `${path}.fileId`,
      `source file identity exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
    );
  }
  return Object.freeze({
    fileId: fields.fileId as SourceSpan['fileId'],
    start: fields.start as number,
    end: fields.end as number,
  });
}

function bindingValue(
  value: unknown,
  registration: BlueprintParameterRegistration,
  path: string,
): number | SignalId {
  if (value === undefined) {
    fail('CP1000', path, 'override value cannot be undefined.', registration.source);
  }
  return registration.kind === 'number'
    ? assertBlueprintParameterNumberValue(value, path, 'finite', registration.source)
    : canonicalizeBlueprintParameterSignal(value, path, registration.source);
}

function authenticateParameter(
  session: BlueprintParameterSession,
  handle: unknown,
  path: string,
  source: SourceSpan,
): BlueprintParameterRegistration {
  try {
    return assertBlueprintParameterFromSession(session, handle, path);
  } catch (error) {
    if (!(error instanceof BlueprintParameterError)) throw error;
    const prefix = `${error.path}: `;
    const detail = error.message.startsWith(prefix)
      ? error.message.slice(prefix.length)
      : error.message;
    throw new BlueprintParameterError(error.code, error.path, detail, source);
  }
}

class RecipeIngredientDependencyContextImpl implements RecipeIngredientDependencyContext {
  readonly #session: BlueprintParameterSession;
  readonly #provider: PrototypeProvider;
  readonly #entries: DependencyRegistration[] = [];
  readonly #entriesByToken = new WeakMap<object, DependencyRegistration>();
  #nodes = 0;
  #bytes = 0;
  #resolved: readonly ResolvedRecipeIngredientDependency[] = Object.freeze([]);

  constructor(session: BlueprintParameterSession, provider: PrototypeProvider) {
    if (!Object.isFrozen(provider) || !Object.isFrozen(provider.capabilities)) {
      throw new TypeError('Recipe ingredient dependencies require a fixed immutable provider.');
    }
    this.#session = session;
    this.#provider = provider;
  }

  get dependencies(): readonly RecipeIngredientDependency[] {
    return Object.freeze(this.#entries.map(({ token }) => token));
  }

  get resolved(): readonly ResolvedRecipeIngredientDependency[] {
    return this.#resolved;
  }

  dependency(
    handleValue: BlueprintSignalParameterHandle,
    indexValue: number,
    sourceValue: SourceSpan,
    unresolvedAmountValue?: number,
    resolveAmountValue = unresolvedAmountValue !== undefined,
  ): RecipeIngredientDependency {
    const source = canonicalSource(sourceValue, '$.dependency.source');
    if (!Number.isSafeInteger(indexValue) || indexValue < 0) {
      fail(
        'CP1000',
        '$.dependency.index',
        'expected a non-negative safe integer local ingredient index.',
        source,
      );
    }
    const registration = authenticateParameter(
      this.#session,
      handleValue,
      '$.dependency.parameter',
      source,
    );
    const handle = canonicalBlueprintParameterHandle(handleValue);
    if (handle === undefined) {
      fail(
        'CP1001',
        '$.dependency.parameter',
        'value is not a registered parameter handle.',
        source,
      );
    }
    if (registration.kind !== 'signal') {
      fail(
        'CP1001',
        '$.dependency.parameter',
        `expected a signal parameter, received ${registration.kind}.`,
        source,
      );
    }
    if (
      unresolvedAmountValue !== undefined &&
      (!Number.isSafeInteger(unresolvedAmountValue) ||
        unresolvedAmountValue < -2147483648 ||
        unresolvedAmountValue > 2147483647)
    ) {
      fail(
        'CP1000',
        '$.dependency.unresolvedAmount',
        'fallback amount must be a signed int32 integer.',
        source,
      );
    }
    const nodes = 2;
    const bytes = new TextEncoder().encode(
      JSON.stringify({ index: indexValue, label: registration.label, source }),
    ).byteLength;
    if (nodes > constantConfigurationLimits.maxNodes - this.#nodes) {
      fail(
        'CP1000',
        '$.dependencies',
        `dependency registrations exceed the node limit of ${constantConfigurationLimits.maxNodes}.`,
        source,
      );
    }
    if (bytes > constantConfigurationLimits.maxBytes - this.#bytes) {
      fail(
        'CP1000',
        '$.dependencies',
        `dependency registrations exceed the byte limit of ${constantConfigurationLimits.maxBytes}.`,
        source,
      );
    }

    const token = Object.freeze(Object.create(null)) as RecipeIngredientDependency;
    const entry: DependencyRegistration = Object.freeze({
      token,
      handle: handle as BlueprintSignalParameterHandle,
      registration,
      index: indexValue,
      source,
      ...(unresolvedAmountValue === undefined ? {} : { unresolvedAmount: unresolvedAmountValue }),
      resolveAmount: resolveAmountValue,
    });
    this.#entriesByToken.set(token, entry);
    this.#entries.push(entry);
    this.#nodes += nodes;
    this.#bytes += bytes;
    return token;
  }

  resolve(overridesValue?: unknown): readonly ResolvedRecipeIngredientDependency[] {
    const parsed = readBlueprintParameterBindings(
      this.#session,
      overridesValue === undefined ? [] : overridesValue,
    );
    const overrides = new Map<BlueprintParameterHandle, number | SignalId>();
    for (const [index, binding] of parsed.entries()) {
      overrides.set(
        binding.parameter,
        bindingValue(binding.value, binding.registration, `$.bindings[${index}].value`),
      );
    }

    const next: ResolvedRecipeIngredientDependency[] = [];
    for (const [index, entry] of this.#entries.entries()) {
      const path = `$.dependencies[${index}]`;
      if (!this.#provider.capabilities.recipes) {
        throw new RecipeIngredientDependencyError('recipes-unavailable', path, entry.source);
      }
      const effectiveValue = overrides.get(entry.handle) ?? entry.registration.defaultValue;
      if (effectiveValue === undefined) {
        fail(
          'CP1002',
          `${path}.parameter`,
          `Signal parameter "${entry.registration.label}" has no default or override.`,
          entry.source,
        );
      }
      const signalValue = canonicalizeBlueprintParameterSignal(
        effectiveValue,
        `${path}.parameter`,
        entry.source,
      );
      const recipe = this.#provider.getRecipe(signalValue.name);
      if (recipe === undefined || recipe.name !== signalValue.name) {
        if (entry.resolveAmount) {
          if (signalValue.type === 'item') {
            if (this.#provider.getItem(signalValue.name) !== undefined) {
              next.push(
                Object.freeze({
                  status: 'unresolved',
                  dependency: entry.token,
                  source: entry.source,
                  ...(entry.unresolvedAmount === undefined
                    ? {}
                    : { amount: entry.unresolvedAmount }),
                }),
              );
              continue;
            }
          } else if (signalValue.type === 'fluid') {
            if (!this.#provider.capabilities.fluids) {
              throw new RecipeIngredientDependencyError(
                'fluids-unavailable',
                `${path}.prototype`,
                entry.source,
              );
            }
            if (this.#provider.getFluid(signalValue.name) !== undefined) {
              next.push(
                Object.freeze({
                  status: 'unresolved',
                  dependency: entry.token,
                  source: entry.source,
                  ...(entry.unresolvedAmount === undefined
                    ? {}
                    : { amount: entry.unresolvedAmount }),
                }),
              );
              continue;
            }
          } else if (signalValue.type === 'virtual') {
            if (!this.#provider.capabilities.virtualSignals) {
              throw new RecipeIngredientDependencyError(
                'virtual-signals-unavailable',
                `${path}.prototype`,
                entry.source,
              );
            }
            if (this.#provider.getVirtualSignal(signalValue.name) !== undefined) {
              next.push(
                Object.freeze({
                  status: 'unresolved',
                  dependency: entry.token,
                  source: entry.source,
                  ...(entry.unresolvedAmount === undefined
                    ? {}
                    : { amount: entry.unresolvedAmount }),
                }),
              );
              continue;
            }
          }
        }
        throw new RecipeIngredientDependencyError('unknown-recipe', `${path}.recipe`, entry.source);
      }
      const selection = selectRecipeIngredientFromRecipe(recipe, entry.index);
      if (!selection.ok) {
        if (selection.reason === 'ingredient-out-of-range') {
          next.push(
            Object.freeze({
              status: 'absent',
              dependency: entry.token,
              source: entry.source,
              recipe: recipe.key,
              index: entry.index,
              ...(entry.unresolvedAmount === undefined ? {} : { amount: entry.unresolvedAmount }),
            }),
          );
          continue;
        }
        throw new RecipeIngredientDependencyError(
          selection.reason,
          `${path}.selection`,
          entry.source,
        );
      }
      next.push(
        Object.freeze({
          status: 'present',
          dependency: entry.token,
          source: entry.source,
          selection,
        }),
      );
    }

    const committed = Object.freeze(next);
    this.#resolved = committed;
    return committed;
  }

  reset(): readonly ResolvedRecipeIngredientDependency[] {
    return this.resolve();
  }

  resultFor(
    dependency: RecipeIngredientDependency,
  ): ResolvedRecipeIngredientDependency | undefined {
    const entry = isObject(dependency) ? this.#entriesByToken.get(dependency) : undefined;
    if (entry === undefined) {
      fail('CP1001', '$.dependency', 'dependency token is not owned by this context.');
    }
    return this.#resolved.find(({ dependency: token }) => token === entry.token);
  }
}

/** Creates a host-only dependency registry over existing Signal declarations. */
export function createRecipeIngredientDependencyContext(
  session: BlueprintParameterSession,
  provider: PrototypeProvider,
): RecipeIngredientDependencyContext {
  return new RecipeIngredientDependencyContextImpl(session, provider);
}

/** Resolves template references through the owning provider without exposing it to compiler code. */
export function resolveConstantRecipeIngredientReferences(
  templates: readonly ConstantConfigurationTemplate[],
  provider: PrototypeProvider | undefined,
  bindings: readonly BlueprintParameterBinding[] = [],
  skipParameters: ReadonlySet<BlueprintParameterHandle> = new Set(),
  amountOriginalFor?: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => number | undefined,
): readonly ConstantRecipeIngredientResolution[] {
  return resolveRecipeIngredientReferencesSelectionFirst(
    templates,
    [],
    [],
    [],
    provider,
    bindings,
    skipParameters,
    amountOriginalFor,
  );
}

/** Resolves the shared authenticated ingredient roots used by captured templates. */
export function resolveSourceRecipeIngredientReferences(
  constantTemplates: readonly ConstantConfigurationTemplate[],
  selectorTemplates: readonly SelectorConfigurationTemplate[],
  provider: PrototypeProvider | undefined,
  bindings: readonly BlueprintParameterBinding[] = [],
  skipParameters: ReadonlySet<BlueprintParameterHandle> = new Set(),
  amountOriginalFor?: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => number | undefined,
  arithmeticTemplates: readonly ArithmeticConfigurationTemplate[] = [],
  deciderTemplates: readonly DeciderConfigurationTemplate[] = [],
): readonly ConstantRecipeIngredientResolution[] {
  return resolveRecipeIngredientReferencesSelectionFirst(
    constantTemplates,
    selectorTemplates,
    arithmeticTemplates,
    deciderTemplates,
    provider,
    bindings,
    skipParameters,
    amountOriginalFor,
  );
}

function resolveRecipeIngredientReferencesSelectionFirst(
  constantTemplates: readonly ConstantConfigurationTemplate[],
  selectorTemplates: readonly SelectorConfigurationTemplate[],
  arithmeticTemplates: readonly ArithmeticConfigurationTemplate[],
  deciderTemplates: readonly DeciderConfigurationTemplate[],
  provider: PrototypeProvider | undefined,
  bindings: readonly BlueprintParameterBinding[],
  skipParameters: ReadonlySet<BlueprintParameterHandle>,
  amountOriginalFor?: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => number | undefined,
): readonly ConstantRecipeIngredientResolution[] {
  const constantReferences = constantTemplates.flatMap((template) =>
    inspectConstantConfigurationTemplate(
      template,
      '$.constantTemplate',
    ).recipeIngredientReferences.map((reference) => ({
      registration: reference,
      errorSource: reference.callSource,
    })),
  );
  const selectorReferences = selectorTemplates.flatMap((template) =>
    inspectSelectorConfigurationTemplate(
      template,
      '$.selectorTemplate',
    ).recipeIngredientReferences.map((reference) => ({
      registration: reference,
      errorSource: reference.source,
    })),
  );
  const arithmeticReferences = arithmeticTemplates.flatMap((template) =>
    inspectArithmeticConfigurationTemplate(
      template,
      '$.arithmeticTemplate',
    ).recipeIngredientReferences.map((reference) => ({
      registration: reference,
      errorSource: reference.source,
    })),
  );
  const deciderReferences = deciderTemplates.flatMap((template) =>
    inspectDeciderConfigurationTemplate(
      template,
      '$.deciderTemplate',
    ).recipeIngredientReferences.map((reference) => ({
      registration: reference,
      errorSource: reference.source,
    })),
  );
  const references = [
    ...constantReferences,
    ...selectorReferences,
    ...arithmeticReferences,
    ...deciderReferences,
  ].filter(({ registration }) => !skipParameters.has(registration.parameter));
  const signalReferences = references.filter(({ registration }) => registration.slot === 'signal');
  const signalResolutions = resolveRecipeIngredientReferenceRegistrations(
    signalReferences,
    provider,
    bindings,
    skipParameters,
    amountOriginalFor,
  );
  const signalResolutionByParameter = new Map<
    BlueprintSignalParameterHandle,
    Map<number, ConstantRecipeIngredientResolution>
  >();
  for (const resolution of signalResolutions) {
    let byIndex = signalResolutionByParameter.get(resolution.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      signalResolutionByParameter.set(resolution.parameter, byIndex);
    }
    byIndex.set(resolution.index, resolution);
  }

  const requiredAmounts = new Map<BlueprintSignalParameterHandle, Set<number>>();
  const requireAmount = (reference: RegisteredBlueprintRecipeIngredientReference) => {
    let indices = requiredAmounts.get(reference.parameter);
    if (indices === undefined) {
      indices = new Set();
      requiredAmounts.set(reference.parameter, indices);
    }
    indices.add(reference.index);
  };
  const hasRequiredAmount = (reference: RegisteredBlueprintRecipeIngredientReference) =>
    requiredAmounts.get(reference.parameter)?.has(reference.index) === true;
  for (const { registration } of arithmeticReferences) {
    if (registration.slot === 'amount') requireAmount(registration);
  }
  for (const { registration } of deciderReferences) {
    if (registration.slot === 'amount') requireAmount(registration);
  }
  const pairedAmountReferences = new Set<object>();
  for (const template of constantTemplates) {
    const { sections } = template;
    for (const section of sections) {
      for (const filter of section.filters) {
        const directAmount = inspectBlueprintRecipeIngredientReference(filter.value);
        const amountReferences =
          directAmount?.slot === 'amount'
            ? [directAmount]
            : isRegisteredBlueprintNumericExpression(filter.value)
              ? inspectRegisteredBlueprintNumericExpression(
                  inspectConstantConfigurationTemplate(template, '$.constantTemplate').session,
                  filter.value,
                  '$.constantTemplate.filter.value',
                ).ingredientDependencies
              : [];
        if (amountReferences.length === 0) continue;
        const selection = inspectBlueprintRecipeIngredientReference(filter.signal);
        const selectionResolution =
          selection?.slot === 'signal'
            ? signalResolutionByParameter.get(selection.parameter)?.get(selection.index)
            : undefined;
        for (const amount of amountReferences) {
          pairedAmountReferences.add(amount.reference);
          if (
            selectionResolution?.status !== 'absent' &&
            selectionResolution?.status !== 'unresolved'
          ) {
            requireAmount(amount);
          }
        }
      }
    }
  }
  for (const { registration } of references) {
    if (
      registration.slot === 'amount' &&
      (selectorReferences.some(
        ({ registration: candidate }) => candidate.reference === registration.reference,
      ) ||
        !pairedAmountReferences.has(registration.reference))
    ) {
      requireAmount(registration);
    }
  }
  return resolveRecipeIngredientReferenceRegistrations(
    references.filter(
      ({ registration }) => registration.slot !== 'amount' || hasRequiredAmount(registration),
    ),
    provider,
    bindings,
    skipParameters,
    amountOriginalFor,
  );
}

/** Resolves exact Selector select-index ingredient references through their owning provider. */
export function resolveSelectorRecipeIngredientReferences(
  templates: readonly SelectorConfigurationTemplate[],
  provider: PrototypeProvider | undefined,
  bindings: readonly BlueprintParameterBinding[] = [],
  skipParameters: ReadonlySet<BlueprintParameterHandle> = new Set(),
  amountOriginalFor?: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => number | undefined,
): readonly ConstantRecipeIngredientResolution[] {
  const references = templates.flatMap((template) =>
    inspectSelectorConfigurationTemplate(
      template,
      '$.selectorTemplate',
    ).recipeIngredientReferences.map((reference) => ({
      registration: reference,
      errorSource: reference.source,
    })),
  );
  return resolveRecipeIngredientReferenceRegistrations(
    references,
    provider,
    bindings,
    skipParameters,
    amountOriginalFor,
  );
}

function resolveRecipeIngredientReferenceRegistrations(
  registrations: readonly {
    readonly registration: RegisteredBlueprintRecipeIngredientReference;
    readonly errorSource: SourceSpan;
  }[],
  provider: PrototypeProvider | undefined,
  bindings: readonly BlueprintParameterBinding[],
  skipParameters: ReadonlySet<BlueprintParameterHandle>,
  amountOriginalFor?: (
    parameter: BlueprintSignalParameterHandle,
    index: number,
  ) => number | undefined,
): readonly ConstantRecipeIngredientResolution[] {
  const references = registrations.filter(
    ({ registration }) => !skipParameters.has(registration.parameter),
  );
  if (references.length === 0) return Object.freeze([]);
  if (provider === undefined) {
    const { errorSource } = references[0]!;
    fail(
      'CP1002',
      '$.recipeIngredientReferences',
      'a PrototypeProvider with recipe data is required to resolve this recipe ingredient reference.',
      errorSource,
    );
  }

  const sessions = new Set(references.map(({ registration }) => registration.session));
  if (sessions.size !== 1) {
    const { errorSource } = references[0]!;
    fail(
      'CP1001',
      '$.recipeIngredientReferences',
      'all recipe ingredient references must belong to one parameter session.',
      errorSource,
    );
  }
  const session = references[0]!.registration.session;
  const context = createRecipeIngredientDependencyContext(session, provider);
  const referencesByParameter = new Map<
    BlueprintSignalParameterHandle,
    Map<number, typeof references>
  >();
  for (const reference of references) {
    let byIndex = referencesByParameter.get(reference.registration.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      referencesByParameter.set(reference.registration.parameter, byIndex);
    }
    const related = byIndex.get(reference.registration.index) ?? [];
    related.push(reference);
    byIndex.set(reference.registration.index, related);
  }
  const dependencies = new Map<
    BlueprintSignalParameterHandle,
    Map<number, { readonly token: RecipeIngredientDependency; readonly amountOriginal?: number }>
  >();
  for (const [parameter, referencesByIndex] of referencesByParameter) {
    let byIndex = dependencies.get(parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      dependencies.set(parameter, byIndex);
    }
    for (const [ingredientIndex, related] of referencesByIndex) {
      const firstReference = related[0]!;
      const errorSource = firstReference.errorSource;
      const hasAmountReference = related.some(
        ({ registration: candidate }) => candidate.slot === 'amount',
      );
      const amountOriginal = hasAmountReference
        ? amountOriginalFor?.(parameter, ingredientIndex)
        : undefined;
      byIndex.set(ingredientIndex, {
        token: context.dependency(
          parameter,
          ingredientIndex,
          errorSource,
          amountOriginal,
          hasAmountReference,
        ),
        ...(amountOriginal === undefined ? {} : { amountOriginal }),
      });
    }
  }

  let resolved: readonly ResolvedRecipeIngredientDependency[];
  try {
    resolved = context.resolve(bindings);
  } catch (error) {
    if (error instanceof RecipeIngredientDependencyError) {
      throw new BlueprintParameterError(
        'CP1002',
        error.path,
        error.message.slice(error.path.length + 2),
        error.source,
      );
    }
    throw error;
  }
  const resultByToken = new Map(resolved.map((entry) => [entry.dependency, entry] as const));
  const output: ConstantRecipeIngredientResolution[] = [];
  for (const [parameter, byIndex] of dependencies) {
    for (const [index, dependency] of byIndex) {
      const entry = resultByToken.get(dependency.token);
      if (entry === undefined) {
        fail('CP1002', '$.recipeIngredientReferences', 'recipe dependency did not resolve.');
      }
      if (entry.status === 'absent') {
        output.push(
          Object.freeze({
            parameter,
            index,
            status: 'absent',
            ...(dependency.amountOriginal === undefined
              ? {}
              : { amount: dependency.amountOriginal }),
          }),
        );
        continue;
      }
      if (entry.status === 'unresolved') {
        output.push(
          Object.freeze({
            parameter,
            index,
            status: 'unresolved',
            ...(entry.amount === undefined ? {} : { amount: entry.amount }),
          }),
        );
        continue;
      }
      const prototype = entry.selection.ingredient.prototype;
      const separator = prototype.indexOf(':');
      const type = prototype.slice(0, separator);
      if ((type !== 'item' && type !== 'fluid') || separator < 0) {
        fail(
          'CP1002',
          '$.recipeIngredientReferences',
          'recipe ingredient prototype cannot be represented as a Signal.',
          entry.source,
        );
      }
      output.push(
        Object.freeze({
          parameter,
          index,
          status: 'present',
          signal: signal(type, prototype.slice(separator + 1)),
          amount:
            dependency.amountOriginal === undefined || type === 'item'
              ? entry.selection.ingredient.amount
              : dependency.amountOriginal,
        }),
      );
    }
  }
  return Object.freeze(output);
}
