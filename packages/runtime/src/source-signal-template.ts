import { signal, signalKey, type SignalId } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';

import {
  canonicalBlueprintParameterHandle,
  BlueprintParameterError,
  type BlueprintParameterHandle,
  type BlueprintParameterSession,
  type BlueprintSignalParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';
import {
  inspectArithmeticConfigurationTemplate,
  type ArithmeticConfigurationTemplate,
} from '../../compiler/src/arithmetic-configuration-template.js';
import {
  inspectConstantConfigurationTemplate,
  type ConstantRecipeIngredientResolution,
  type ConstantConfigurationTemplate,
} from '../../compiler/src/constant-configuration-template.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type RegisteredBlueprintRecipeIngredientReference,
} from '../../compiler/src/blueprint-recipe-ingredient-reference.js';
import {
  inspectDeciderConfigurationTemplate,
  type DeciderConfigurationTemplate,
  type DeciderTemplateCondition,
} from '../../compiler/src/decider-configuration-template.js';
import {
  inspectSelectorConfigurationTemplate,
  type SelectorConfigurationTemplate,
} from '../../compiler/src/selector-configuration-template.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';
import type { CapturedBlueprintParameter } from './blueprint-parameter-capture.js';
import type { CombinatorDescriptor } from './elaboration-values.js';

interface CapturedTemplate<T> {
  readonly template: T;
  readonly source: SourceSpan;
}

interface CapturedArithmeticTemplate extends CapturedTemplate<ArithmeticConfigurationTemplate> {
  readonly rawTemplate: ArithmeticConfigurationTemplate;
  readonly ownerDescriptor: Extract<CombinatorDescriptor, { readonly kind: 'arithmetic' }>;
}

export interface SourceSignalTemplateContext {
  readonly requiredParameters: readonly BlueprintParameterHandle[];
  parameterIndexFor(parameter: BlueprintParameterHandle): number | undefined;
  bindingsForConstantTemplate(
    template: ConstantConfigurationTemplate,
  ): readonly { readonly parameter: BlueprintParameterHandle; readonly value: SignalId }[];
  bindingsForRecipeIngredientReferences(
    references: readonly RegisteredBlueprintRecipeIngredientReference[],
  ): readonly ConstantRecipeIngredientResolution[];
  bindingsForSelectorRecipeIngredientReferences(
    template: SelectorConfigurationTemplate,
  ): readonly ConstantRecipeIngredientResolution[];
  bindingsForSelectorTemplate(
    template: SelectorConfigurationTemplate,
  ): readonly { readonly parameter: BlueprintParameterHandle; readonly value: SignalId }[];
  bindingsForArithmeticTemplate(
    template: ArithmeticConfigurationTemplate,
  ): readonly { readonly parameter: BlueprintParameterHandle; readonly value: SignalId }[];
  bindingsForDeciderTemplate(
    template: DeciderConfigurationTemplate,
  ): readonly { readonly parameter: BlueprintParameterHandle; readonly value: SignalId }[];
  placeholderFor(parameter: BlueprintParameterHandle): string | undefined;
}

function fail(path: string, message: string, source?: SourceSpan): never {
  throw new BlueprintParameterError('CP1002', path, message, source);
}

function dataSignal(value: unknown): SignalId | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const type = Object.getOwnPropertyDescriptor(value, 'type');
  const name = Object.getOwnPropertyDescriptor(value, 'name');
  const quality = Object.getOwnPropertyDescriptor(value, 'quality');
  if (
    type === undefined ||
    name === undefined ||
    !('value' in type) ||
    !('value' in name) ||
    (quality !== undefined && !('value' in quality)) ||
    typeof type.value !== 'string' ||
    typeof name.value !== 'string' ||
    (quality !== undefined && typeof quality.value !== 'string')
  ) {
    return undefined;
  }
  try {
    const candidate = {
      type: type.value as SignalId['type'],
      name: name.value,
      ...(quality === undefined ? {} : { quality: quality.value as string }),
    };
    signalKey(candidate);
    return candidate;
  } catch {
    return undefined;
  }
}

function collectLiteralSignalNames(
  value: unknown,
  names: Set<string>,
  seen: WeakSet<object>,
): void {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return;
  if (canonicalBlueprintParameterHandle(value) !== undefined) return;
  if (inspectBlueprintRecipeIngredientReference(value) !== undefined) return;
  if (seen.has(value)) return;
  seen.add(value);
  const candidate = dataSignal(value);
  if (candidate !== undefined) {
    names.add(candidate.name);
    return;
  }
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if ('value' in descriptor) collectLiteralSignalNames(descriptor.value, names, seen);
  }
}

function collectSignalParameters(
  value: unknown,
  used: Set<BlueprintParameterHandle>,
  seen: WeakSet<object>,
): void {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return;
  const parameter = canonicalBlueprintParameterHandle(value);
  if (parameter !== undefined) {
    if (parameter.kind === 'signal') used.add(parameter);
    return;
  }
  if (inspectBlueprintRecipeIngredientReference(value) !== undefined) return;
  if (seen.has(value)) return;
  seen.add(value);
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if ('value' in descriptor) collectSignalParameters(descriptor.value, used, seen);
  }
}

/**
 * Allocates the one native ID placeholder pool for this source owner. Missing-default
 * Signal declarations are accepted only in existing direct Signal slots or as
 * owning property dependencies in supported numeric slots; their placeholders
 * materialize the private template base and are never defaults.
 */
export function createSourceSignalTemplateContext(
  session: BlueprintParameterSession,
  declarations: readonly CapturedBlueprintParameter[],
  producers: readonly CombinatorDescriptor[],
  templates: {
    readonly constants: readonly CapturedTemplate<ConstantConfigurationTemplate>[];
    readonly arithmetics: readonly CapturedArithmeticTemplate[];
    readonly deciders: readonly CapturedTemplate<DeciderConfigurationTemplate>[];
    readonly selectors: readonly CapturedTemplate<SelectorConfigurationTemplate>[];
  },
  amountOriginalFor?: (parameter: BlueprintParameterHandle, index: number) => number | undefined,
): SourceSignalTemplateContext | undefined {
  const usedSignals = new Set<BlueprintParameterHandle>();
  const directConstantSignalSlots = new Set<BlueprintParameterHandle>();
  const directSelectorSignalSlots = new Set<BlueprintParameterHandle>();
  const directArithmeticSignalSlots = new Set<BlueprintParameterHandle>();
  const directDeciderConditionSignalSlots = new Set<BlueprintParameterHandle>();
  const directDeciderCopyOutputSignalSlots = new Set<BlueprintParameterHandle>();
  const directDeciderConstantOutputSignalSlots = new Set<BlueprintParameterHandle>();
  const directDeciderIngredientAmountSlots = new Set<BlueprintParameterHandle>();
  const directNumericSignalPropertySlots = new Set<BlueprintParameterHandle>();
  const unsupportedSignalUses = new Set<BlueprintParameterHandle>();
  const directAmountReferences = new Set<object>();
  const recordNumericSignalPropertyDependencies = (value: unknown, path: string): void => {
    if (!isRegisteredBlueprintNumericExpression(value)) return;
    const expression = inspectRegisteredBlueprintNumericExpression(session, value, path);
    for (const dependency of expression.signalPropertyDependencies) {
      directNumericSignalPropertySlots.add(dependency);
    }
  };

  for (const capture of templates.constants) {
    const inspected = inspectConstantConfigurationTemplate(capture.template, '$.constant');
    if (inspected.session !== session) {
      fail('$.constant', 'template belongs to a different parameter session.', capture.source);
    }
    for (const parameter of inspected.usedParameters) {
      if (parameter.kind === 'signal') usedSignals.add(parameter);
    }
    for (const reference of inspected.recipeIngredientReferences) {
      directConstantSignalSlots.add(reference.parameter);
    }
    for (const section of capture.template.sections) {
      for (const filter of section.filters) {
        const parameter = canonicalBlueprintParameterHandle(filter.signal);
        if (parameter?.kind === 'signal') directConstantSignalSlots.add(parameter);
        if (isRegisteredBlueprintNumericExpression(filter.value)) {
          const expression = inspectRegisteredBlueprintNumericExpression(
            session,
            filter.value,
            '$.constant.filter.value',
          );
          for (const dependency of expression.signalPropertyDependencies) {
            directConstantSignalSlots.add(dependency);
          }
        }
        const amountReference = inspectBlueprintRecipeIngredientReference(filter.value);
        if (amountReference?.slot === 'amount') {
          directAmountReferences.add(amountReference.reference);
        }
      }
    }
  }
  for (const capture of templates.arithmetics) {
    const inspected = inspectArithmeticConfigurationTemplate(capture.template, '$.arithmetic');
    if (inspected.session !== session) {
      fail('$.arithmetic', 'template belongs to a different parameter session.', capture.source);
    }
    const outputParameter =
      capture.template.output.kind === 'signal'
        ? canonicalBlueprintParameterHandle(capture.template.output.signal)
        : undefined;
    for (const operand of [capture.template.left, capture.template.right]) {
      if (operand.kind !== 'signal') continue;
      const parameter = canonicalBlueprintParameterHandle(operand.signal);
      if (parameter?.kind === 'signal') directArithmeticSignalSlots.add(parameter);
    }
    if (outputParameter?.kind === 'signal') directArithmeticSignalSlots.add(outputParameter);
    for (const reference of inspected.recipeIngredientReferences) {
      directArithmeticSignalSlots.add(reference.parameter);
    }
    for (const operand of [capture.template.left, capture.template.right]) {
      if (operand.kind !== 'constant') continue;
      const reference = inspectBlueprintRecipeIngredientReference(operand.value);
      if (reference?.slot === 'amount') directAmountReferences.add(reference.reference);
      recordNumericSignalPropertyDependencies(operand.value, '$.arithmetic.operand.value');
    }
    for (const parameter of inspected.usedParameters) {
      if (parameter.kind === 'signal') {
        usedSignals.add(parameter);
        if (
          !directArithmeticSignalSlots.has(parameter) &&
          !directNumericSignalPropertySlots.has(parameter)
        ) {
          unsupportedSignalUses.add(parameter);
        }
      }
    }
  }
  for (const capture of templates.deciders) {
    const inspected = inspectDeciderConfigurationTemplate(capture.template, '$.decider');
    if (inspected.session !== session) {
      fail('$.decider', 'template belongs to a different parameter session.', capture.source);
    }
    const conditionSignals = new Set<BlueprintParameterHandle>();
    const collectConditionSignals = (condition: DeciderTemplateCondition): void => {
      if (condition.kind === 'and' || condition.kind === 'or') {
        condition.conditions.forEach(collectConditionSignals);
        return;
      }
      for (const input of [condition.left, condition.right]) {
        if (input.kind !== 'signal') continue;
        const parameter = canonicalBlueprintParameterHandle(input.signal);
        if (parameter?.kind === 'signal') conditionSignals.add(parameter);
      }
    };
    collectConditionSignals(capture.template.condition);
    const collectConditionProperties = (condition: DeciderTemplateCondition): void => {
      if (condition.kind === 'and' || condition.kind === 'or') {
        condition.conditions.forEach(collectConditionProperties);
        return;
      }
      if (condition.right.kind === 'constant') {
        recordNumericSignalPropertyDependencies(
          condition.right.value,
          '$.decider.condition.right.value',
        );
      }
    };
    collectConditionProperties(capture.template.condition);
    const outputSignals = new Set<BlueprintParameterHandle>();
    for (const outputs of [capture.template.outputs, capture.template.elseOutputs ?? []]) {
      for (const output of outputs) {
        if (output.signal.kind !== 'signal') continue;
        const parameter = canonicalBlueprintParameterHandle(output.signal.signal);
        if (parameter?.kind === 'signal') outputSignals.add(parameter);
      }
    }
    const copiedOutputSignals = new Set<BlueprintParameterHandle>();
    const constantOutputSignals = new Set<BlueprintParameterHandle>();
    for (const outputs of [capture.template.outputs, capture.template.elseOutputs ?? []]) {
      for (const output of outputs) {
        if (output.mode === 'constant') {
          recordNumericSignalPropertyDependencies(output.value, '$.decider.output.value');
        }
        if (output.signal.kind !== 'signal') continue;
        const parameter = canonicalBlueprintParameterHandle(output.signal.signal);
        if (parameter?.kind !== 'signal') continue;
        if (output.mode === 'copy') copiedOutputSignals.add(parameter);
        else constantOutputSignals.add(parameter);
      }
    }
    for (const parameter of inspected.usedParameters) {
      if (parameter.kind !== 'signal') continue;
      usedSignals.add(parameter);
      for (const reference of inspected.recipeIngredientReferences) {
        if (reference.slot !== 'amount' || reference.parameter !== parameter) continue;
        directDeciderIngredientAmountSlots.add(parameter);
        directAmountReferences.add(reference.reference);
      }
      if (conditionSignals.has(parameter)) directDeciderConditionSignalSlots.add(parameter);
      if (copiedOutputSignals.has(parameter)) directDeciderCopyOutputSignalSlots.add(parameter);
      if (constantOutputSignals.has(parameter)) {
        directDeciderConstantOutputSignalSlots.add(parameter);
      }
      const hasDirectOutputSlot =
        copiedOutputSignals.has(parameter) || constantOutputSignals.has(parameter);
      if (
        (!conditionSignals.has(parameter) &&
          !hasDirectOutputSlot &&
          !directDeciderIngredientAmountSlots.has(parameter) &&
          !directNumericSignalPropertySlots.has(parameter)) ||
        (outputSignals.has(parameter) && !hasDirectOutputSlot)
      )
        unsupportedSignalUses.add(parameter);
    }
  }
  for (const capture of templates.selectors) {
    const inspected = inspectSelectorConfigurationTemplate(capture.template, '$.selector');
    if (inspected.session !== session) {
      fail('$.selector', 'template belongs to a different parameter session.', capture.source);
    }
    for (const parameter of inspected.usedParameters) {
      if (parameter.kind === 'signal') {
        usedSignals.add(parameter);
      }
    }
    for (const reference of inspected.recipeIngredientReferences) {
      directSelectorSignalSlots.add(reference.parameter);
      if (reference.slot === 'amount') directAmountReferences.add(reference.reference);
    }
    if (capture.template.operation === 'select') {
      recordNumericSignalPropertyDependencies(capture.template.index, '$.selector.index');
    }
    const directSlot =
      capture.template.operation === 'select'
        ? canonicalBlueprintParameterHandle(capture.template.index)
        : canonicalBlueprintParameterHandle(capture.template.output);
    if (directSlot?.kind === 'signal') directSelectorSignalSlots.add(directSlot);
  }
  for (const producer of producers) {
    if (producer.kind === 'constant') continue;
    const unsupported = new Set<BlueprintParameterHandle>();
    const matchingSelectorCapture =
      producer.kind === 'selector' && 'pendingConfiguration' in producer
        ? templates.selectors.find(({ template }) => template === producer.pendingConfiguration)
        : undefined;
    const matchingArithmeticCapture =
      producer.kind === 'arithmetic' && 'pendingConfiguration' in producer
        ? templates.arithmetics.find(
            ({ rawTemplate, ownerDescriptor }) =>
              rawTemplate === producer.pendingConfiguration && ownerDescriptor === producer,
          )
        : undefined;
    const matchingDeciderCapture =
      producer.kind === 'decider' && 'pendingConfiguration' in producer
        ? templates.deciders.find(({ template }) => template === producer.pendingConfiguration)
        : undefined;
    if (
      matchingSelectorCapture !== undefined &&
      producer.kind === 'selector' &&
      'pendingConfiguration' in producer
    ) {
      // Only the exact captured template may account for the supported parameter slots.
      // Continue scanning the rest of the descriptor so unrelated handle uses remain refused.
      const { pendingConfiguration: _pendingConfiguration, ...descriptor } = producer;
      collectSignalParameters(descriptor, unsupported, new WeakSet());
    } else if (
      matchingArithmeticCapture !== undefined &&
      producer.kind === 'arithmetic' &&
      'pendingConfiguration' in producer
    ) {
      const { pendingConfiguration: _pendingConfiguration, left, right, ...descriptor } = producer;
      collectSignalParameters(descriptor, unsupported, new WeakSet());
      if (left.kind !== 'signal-parameter') {
        collectSignalParameters(left, unsupported, new WeakSet());
      }
      if (right.kind !== 'signal-parameter') {
        collectSignalParameters(right, unsupported, new WeakSet());
      }
    } else if (
      matchingDeciderCapture !== undefined &&
      producer.kind === 'decider' &&
      'pendingConfiguration' in producer
    ) {
      const {
        pendingConfiguration: _pendingConfiguration,
        condition: _condition,
        output: _output,
        outputs: _outputs,
        elseOutputs: _elseOutputs,
        ...descriptor
      } = producer;
      collectSignalParameters(descriptor, unsupported, new WeakSet());
    } else {
      collectSignalParameters(producer, unsupported, new WeakSet());
    }
    for (const parameter of unsupported) {
      usedSignals.add(parameter);
      unsupportedSignalUses.add(parameter);
    }
  }

  if (usedSignals.size === 0) return undefined;

  const declarationsByHandle = new Map(declarations.map((entry) => [entry.handle, entry] as const));
  const missingUsed = declarations.filter(
    ({ handle, registration }) =>
      registration.kind === 'signal' &&
      registration.defaultValue === undefined &&
      usedSignals.has(handle),
  );
  for (const { handle, registration } of missingUsed) {
    const hasSupportedDirectSlot =
      directConstantSignalSlots.has(handle) ||
      directSelectorSignalSlots.has(handle) ||
      directArithmeticSignalSlots.has(handle) ||
      directDeciderConditionSignalSlots.has(handle) ||
      directDeciderCopyOutputSignalSlots.has(handle) ||
      directDeciderConstantOutputSignalSlots.has(handle) ||
      directDeciderIngredientAmountSlots.has(handle);
    if (
      (!hasSupportedDirectSlot && !directNumericSignalPropertySlots.has(handle)) ||
      unsupportedSignalUses.has(handle) ||
      registration.source === undefined
    ) {
      fail(
        '$.parameters',
        `Signal declaration "${registration.label}" without a default is supported only in an existing supported Signal slot or as an owning Signal property dependency in a Constant count, Arithmetic operand, Decider numeric value, or Selector Select index.`,
        registration.source,
      );
    }
  }
  if (missingUsed.length === 0) return undefined;

  const reservedNames = new Set<string>();
  const seen = new WeakSet<object>();
  for (const producer of producers) {
    const arithmeticCapture =
      producer.kind === 'arithmetic' && 'pendingConfiguration' in producer
        ? templates.arithmetics.find(
            ({ rawTemplate, ownerDescriptor }) =>
              rawTemplate === producer.pendingConfiguration && ownerDescriptor === producer,
          )
        : undefined;
    if (
      arithmeticCapture !== undefined &&
      producer.kind === 'arithmetic' &&
      'pendingConfiguration' in producer
    ) {
      const { pendingConfiguration: _pendingConfiguration, ...descriptor } = producer;
      collectLiteralSignalNames(descriptor, reservedNames, seen);
      collectLiteralSignalNames(arithmeticCapture.template, reservedNames, seen);
    } else {
      collectLiteralSignalNames(producer, reservedNames, seen);
    }
  }
  for (const { registration } of declarations) {
    if (registration.kind === 'signal' && registration.defaultValue !== undefined) {
      reservedNames.add((registration.defaultValue as SignalId).name);
    }
  }

  const placeholders = new Map<BlueprintParameterHandle, string>();
  const placeholderIndices = new Map<BlueprintParameterHandle, number>();
  for (const { handle } of declarations) {
    if (handle.kind !== 'signal' || !usedSignals.has(handle)) continue;
    let allocated: string | undefined;
    for (let candidate = 0; candidate < 10; candidate += 1) {
      const name = `parameter-${candidate}`;
      if (!reservedNames.has(name)) {
        reservedNames.add(name);
        allocated = name;
        placeholderIndices.set(handle, candidate);
        break;
      }
    }
    if (allocated === undefined) {
      const registration = declarationsByHandle.get(handle)!.registration;
      fail(
        '$.parameters',
        'native Signal placeholder pool parameter-0 through parameter-9 is exhausted.',
        registration.source,
      );
    }
    placeholders.set(handle, allocated);
  }

  const requiredParameters = Object.freeze(missingUsed.map(({ handle }) => handle));
  const bindings = new Map(
    requiredParameters.map((parameter) => [
      parameter,
      signal('item', placeholders.get(parameter)!),
    ]),
  );
  const ingredientResolutionsByParameter = new Map<
    BlueprintSignalParameterHandle,
    Map<number, ConstantRecipeIngredientResolution>
  >();
  let ingredientOrdinal = 0;
  const ingredientReferences = [
    ...templates.constants.flatMap(
      ({ template }) =>
        inspectConstantConfigurationTemplate(template, '$.constant').recipeIngredientReferences,
    ),
    ...templates.selectors.flatMap(
      ({ template }) =>
        inspectSelectorConfigurationTemplate(template, '$.selector').recipeIngredientReferences,
    ),
    ...templates.arithmetics.flatMap(
      ({ template }) =>
        inspectArithmeticConfigurationTemplate(template, '$.arithmetic').recipeIngredientReferences,
    ),
    ...templates.deciders.flatMap(
      ({ template }) =>
        inspectDeciderConfigurationTemplate(template, '$.decider').recipeIngredientReferences,
    ),
  ];
  const ingredientReferencesByParameter = new Map<
    BlueprintSignalParameterHandle,
    Map<number, typeof ingredientReferences>
  >();
  for (const reference of ingredientReferences) {
    if (!bindings.has(reference.parameter)) continue;
    let byIndex = ingredientReferencesByParameter.get(reference.parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      ingredientReferencesByParameter.set(reference.parameter, byIndex);
    }
    const referencesForIndex = byIndex.get(reference.index) ?? [];
    referencesForIndex.push(reference);
    byIndex.set(reference.index, referencesForIndex);
  }
  for (const [parameter, referencesByIndex] of ingredientReferencesByParameter) {
    for (const [index, referencesForIndex] of referencesByIndex) {
      const hasSignalUse = referencesForIndex.some((candidate) => candidate.slot === 'signal');
      const hasDirectAmountUse = referencesForIndex.some(
        (candidate) =>
          candidate.slot === 'amount' && directAmountReferences.has(candidate.reference),
      );
      const amountOriginal = hasDirectAmountUse ? amountOriginalFor?.(parameter, index) : undefined;
      if (hasDirectAmountUse && amountOriginal === undefined) {
        fail(
          '$.recipeIngredientReferences',
          'recipe ingredient amount has no allocated original.',
          referencesForIndex[0]!.source,
        );
      }
      const signalValue = hasSignalUse
        ? signal('item', `parameter-ingredient-${ingredientOrdinal++}`)
        : undefined;
      let resolutionsByIndex = ingredientResolutionsByParameter.get(parameter);
      if (resolutionsByIndex === undefined) {
        resolutionsByIndex = new Map();
        ingredientResolutionsByParameter.set(parameter, resolutionsByIndex);
      }
      resolutionsByIndex.set(
        index,
        Object.freeze({
          parameter,
          index,
          status: hasSignalUse ? 'present' : 'unresolved',
          amountResolved: false,
          ...(signalValue === undefined ? {} : { signal: signalValue }),
          ...(amountOriginal === undefined ? {} : { amount: amountOriginal }),
        }),
      );
    }
  }
  const placeholderIngredientResolutions = (
    references: readonly NonNullable<
      ReturnType<typeof inspectBlueprintRecipeIngredientReference>
    >[],
  ): readonly ConstantRecipeIngredientResolution[] => {
    const results = new Map<
      BlueprintSignalParameterHandle,
      Map<number, ConstantRecipeIngredientResolution>
    >();
    for (const reference of references) {
      if (!bindings.has(reference.parameter)) continue;
      const resolution = ingredientResolutionsByParameter
        .get(reference.parameter)
        ?.get(reference.index);
      if (resolution === undefined) continue;
      let byIndex = results.get(reference.parameter);
      if (byIndex === undefined) {
        byIndex = new Map();
        results.set(reference.parameter, byIndex);
      }
      byIndex.set(reference.index, resolution);
    }
    return Object.freeze([...results.values()].flatMap((byIndex) => [...byIndex.values()]));
  };
  return Object.freeze({
    requiredParameters,
    parameterIndexFor(parameter: BlueprintParameterHandle) {
      return placeholderIndices.get(parameter);
    },
    placeholderFor(parameter: BlueprintParameterHandle) {
      return placeholders.get(parameter);
    },
    bindingsForConstantTemplate(template: ConstantConfigurationTemplate) {
      const inspected = inspectConstantConfigurationTemplate(template, '$.constant');
      if (inspected.session !== session) {
        fail('$.constant', 'template belongs to a different parameter session.');
      }
      return Object.freeze(
        inspected.usedParameters.flatMap((parameter) => {
          const value = bindings.get(parameter);
          return value === undefined ? [] : [Object.freeze({ parameter, value })];
        }),
      );
    },
    bindingsForRecipeIngredientReferences(
      references: readonly RegisteredBlueprintRecipeIngredientReference[],
    ) {
      for (const reference of references) {
        if (reference.session !== session) {
          fail(
            '$.recipeIngredientReferences',
            'ingredient reference belongs to a different parameter session.',
            reference.source,
          );
        }
      }
      return placeholderIngredientResolutions(references);
    },
    bindingsForSelectorTemplate(template: SelectorConfigurationTemplate) {
      const inspected = inspectSelectorConfigurationTemplate(template, '$.selector');
      if (inspected.session !== session) {
        fail('$.selector', 'template belongs to a different parameter session.');
      }
      return Object.freeze(
        inspected.usedParameters.flatMap((parameter) => {
          const value = bindings.get(parameter);
          return value === undefined ? [] : [Object.freeze({ parameter, value })];
        }),
      );
    },
    bindingsForSelectorRecipeIngredientReferences(template: SelectorConfigurationTemplate) {
      const inspected = inspectSelectorConfigurationTemplate(template, '$.selector');
      if (inspected.session !== session) {
        fail('$.selector', 'template belongs to a different parameter session.');
      }
      return placeholderIngredientResolutions(inspected.recipeIngredientReferences);
    },
    bindingsForArithmeticTemplate(template: ArithmeticConfigurationTemplate) {
      const inspected = inspectArithmeticConfigurationTemplate(template, '$.arithmetic');
      if (inspected.session !== session) {
        fail('$.arithmetic', 'template belongs to a different parameter session.');
      }
      return Object.freeze(
        inspected.usedParameters.flatMap((parameter) => {
          const value = bindings.get(parameter);
          return value === undefined ? [] : [Object.freeze({ parameter, value })];
        }),
      );
    },
    bindingsForDeciderTemplate(template: DeciderConfigurationTemplate) {
      const inspected = inspectDeciderConfigurationTemplate(template, '$.decider');
      if (inspected.session !== session) {
        fail('$.decider', 'template belongs to a different parameter session.');
      }
      return Object.freeze(
        inspected.usedParameters.flatMap((parameter) => {
          const value = bindings.get(parameter);
          return value === undefined ? [] : [Object.freeze({ parameter, value })];
        }),
      );
    },
  });
}
