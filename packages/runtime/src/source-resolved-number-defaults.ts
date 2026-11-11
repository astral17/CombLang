import { constantConfigurationLimits, type SignalId } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';

import {
  assertBlueprintParameterExactKeys,
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  createBlueprintParameterDataBudget,
  lookupBlueprintParameterSlot,
  openBlueprintParameterArray,
  openBlueprintParameterRecord,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from '../../compiler/src/blueprint-parameter-validation.js';
import {
  BlueprintParameterError,
  canonicalBlueprintParameterHandle,
  inspectBlueprintParameterHandle,
  type BlueprintSignalParameterHandle,
  type BlueprintNumberParameterMetadata,
  type BlueprintParameterHandle,
  type BlueprintParameterRegistration,
  type BlueprintParameterSession,
} from '../../compiler/src/blueprint-parameters.js';
import {
  inspectArithmeticConfigurationTemplate,
  type ArithmeticConfigurationTemplate,
} from '../../compiler/src/arithmetic-configuration-template.js';
import {
  inspectConstantConfigurationTemplate,
  type ConstantConfigurationTemplate,
} from '../../compiler/src/constant-configuration-template.js';
import {
  inspectDeciderConfigurationTemplate,
  type DeciderConfigurationTemplate,
} from '../../compiler/src/decider-configuration-template.js';
import {
  inspectSelectorConfigurationTemplate,
  type SelectorConfigurationTemplate,
} from '../../compiler/src/selector-configuration-template.js';
import type { CapturedBlueprintParameter } from './blueprint-parameter-capture.js';
import type { BlueprintNumericExpression } from '../../compiler/src/blueprint-numeric-expression.js';
import type { BlueprintNumericSignalPropertyResolver } from '../../compiler/src/blueprint-numeric-expression.js';
import {
  inspectRegisteredBlueprintNumericExpression,
  isRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

interface SourceResolvedParameterSnapshotBase {
  readonly handle: BlueprintParameterHandle;
  readonly label: string;
  readonly source?: SourceSpan;
  readonly metadata?: BlueprintNumberParameterMetadata;
}

export type SourceResolvedParameterSnapshot =
  | (SourceResolvedParameterSnapshotBase & {
      readonly kind: 'number';
      readonly defaultValue: number;
    })
  | (SourceResolvedParameterSnapshotBase & {
      readonly kind: 'signal';
      readonly defaultValue?: SignalId;
    });

export interface SourceRecipeIngredientAmountOriginal {
  readonly parameter: BlueprintSignalParameterHandle;
  readonly index: number;
  readonly original: number;
  readonly source: SourceSpan;
}

export interface SourceNumericExpressionOriginal {
  readonly expression: BlueprintNumericExpression;
  readonly original: number;
  readonly source: SourceSpan;
}

/** Host-local binding context; snapshots are not authentic registry registrations. */
export interface SourceResolvedNumberDefaultContext {
  readonly declarations: readonly SourceResolvedParameterSnapshot[];
  readonly signalPropertyFor?: BlueprintNumericSignalPropertyResolver;
  recipeIngredientAmountOriginalFor(
    parameter: BlueprintParameterHandle,
    index: number,
  ): number | undefined;
  numericExpressionOriginalFor(expression: BlueprintNumericExpression): number | undefined;
  bindingsForConstantTemplate(
    template: ConstantConfigurationTemplate,
    overrides?: unknown,
  ): readonly BlueprintParameterBinding[];
  bindingsForArithmeticTemplate(
    template: ArithmeticConfigurationTemplate,
    overrides?: unknown,
  ): readonly BlueprintParameterBinding[];
  bindingsForDeciderTemplate(
    template: DeciderConfigurationTemplate,
    overrides?: unknown,
  ): readonly BlueprintParameterBinding[];
  bindingsForSelectorTemplate(
    template: SelectorConfigurationTemplate,
    overrides?: unknown,
  ): readonly BlueprintParameterBinding[];
}

interface ValidatedDeclaration {
  readonly handle: BlueprintParameterHandle;
  readonly registration: BlueprintParameterRegistration;
}

function fail(
  code: 'CP1000' | 'CP1001' | 'CP1002',
  path: string,
  message: string,
  source?: SourceSpan,
): never {
  throw new BlueprintParameterError(code, path, message, source);
}

function copySource(source: SourceSpan | undefined): SourceSpan | undefined {
  return source === undefined
    ? undefined
    : Object.freeze({ fileId: source.fileId, start: source.start, end: source.end });
}

function copyMetadata(
  metadata: BlueprintNumberParameterMetadata | undefined,
): BlueprintNumberParameterMetadata | undefined {
  return metadata === undefined
    ? undefined
    : Object.freeze({
        ...(metadata.variable === undefined ? {} : { variable: metadata.variable }),
        ...(metadata.formula === undefined ? {} : { formula: metadata.formula }),
        ...(metadata.dependent === undefined ? {} : { dependent: metadata.dependent }),
      });
}

function validateDeclarations(
  session: BlueprintParameterSession,
  declarationsValue: readonly CapturedBlueprintParameter[],
): readonly ValidatedDeclaration[] {
  const budget = createBlueprintParameterDataBudget();
  const opened = openBlueprintParameterArray(declarationsValue, '$.declarations', 0, budget);
  const declarations: ValidatedDeclaration[] = [];
  const seen = new Set<BlueprintParameterHandle>();
  try {
    if (opened.value.length > constantConfigurationLimits.maxNodes) {
      fail(
        'CP1000',
        '$.declarations',
        `declarations exceed the node limit of ${constantConfigurationLimits.maxNodes}.`,
      );
    }
    for (let index = 0; index < opened.value.length; index += 1) {
      const path = `$.declarations[${index}]`;
      const entry = openBlueprintParameterRecord(opened.value[index], path, 1, budget);
      try {
        assertBlueprintParameterExactKeys(entry.value, ['handle', 'registration'], path);
        if (!Object.hasOwn(entry.value, 'handle'))
          fail('CP1000', `${path}.handle`, 'handle is required.');
        if (!Object.hasOwn(entry.value, 'registration')) {
          fail('CP1000', `${path}.registration`, 'registration is required.');
        }

        const handle = entry.value.handle as BlueprintParameterHandle;
        const suppliedRegistration = entry.value.registration;
        const registration = inspectBlueprintParameterHandle(handle, `${path}.handle`);
        if (registration !== suppliedRegistration) {
          fail(
            'CP1001',
            `${path}.registration`,
            'declaration must retain the exact authentic registration for its handle.',
            registration.source,
          );
        }
        const slot = lookupBlueprintParameterSlot(
          handle,
          registration.kind,
          session,
          `${path}.handle`,
        );
        if (slot === undefined || slot.handle !== handle || slot.registration !== registration) {
          fail(
            'CP1001',
            `${path}.handle`,
            'declaration is not an authentic owner handle.',
            registration.source,
          );
        }
        if (seen.has(slot.handle)) {
          fail('CP1001', `${path}.handle`, 'duplicate declaration handle.', registration.source);
        }
        seen.add(slot.handle);
        declarations.push(Object.freeze({ handle: slot.handle, registration }));
      } finally {
        entry.release();
      }
    }
  } finally {
    opened.release();
  }
  return Object.freeze(declarations);
}

/** Authenticates and canonicalizes a captured declaration list without resolving defaults. */
export function inspectSourceResolvedNumberDefaultDeclarations(
  session: BlueprintParameterSession,
  declarationsValue: readonly CapturedBlueprintParameter[],
): readonly CapturedBlueprintParameter[] {
  return validateDeclarations(session, declarationsValue);
}

function validateChoices(
  session: BlueprintParameterSession,
  declarations: readonly ValidatedDeclaration[],
  choicesValue: unknown,
): ReadonlyMap<BlueprintParameterHandle, number> {
  const byHandle = new Map(declarations.map((declaration) => [declaration.handle, declaration]));
  const missingNumbers = declarations.filter(
    ({ registration }) => registration.kind === 'number' && registration.defaultValue === undefined,
  );
  const explicitNumbers = new Set(
    declarations.flatMap(({ registration }) =>
      registration.kind === 'number' && registration.defaultValue !== undefined
        ? [registration.defaultValue as number]
        : [],
    ),
  );
  const parsed = readBlueprintParameterBindings(
    session,
    choicesValue === undefined ? [] : choicesValue,
  );
  const choices = new Map<BlueprintParameterHandle, number>();
  const selected = new Set<number>();

  parsed.forEach(({ parameter, value, registration }, index) => {
    const path = `$.choices[${index}]`;
    const declaration = byHandle.get(parameter);
    if (declaration === undefined || declaration.registration !== registration) {
      fail(
        'CP1001',
        `${path}.parameter`,
        'choice is not in the authentic declaration list.',
        registration.source,
      );
    }
    if (registration.kind !== 'number') {
      fail(
        'CP1000',
        `${path}.parameter`,
        'automatic defaults are supported only for NUMBER declarations.',
        registration.source,
      );
    }
    if (registration.defaultValue !== undefined) {
      fail(
        'CP1000',
        `${path}.parameter`,
        'explicitly defaulted declarations cannot receive an automatic default.',
        registration.source,
      );
    }
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < INT32_MIN ||
      value > INT32_MAX
    ) {
      fail(
        'CP1000',
        `${path}.value`,
        'automatic defaults must be signed int32 integers.',
        registration.source,
      );
    }
    if (value === 0) {
      fail('CP1000', `${path}.value`, 'automatic defaults must be nonzero.', registration.source);
    }
    if (selected.has(value)) {
      fail('CP1000', `${path}.value`, 'automatic defaults must be distinct.', registration.source);
    }
    if (explicitNumbers.has(value)) {
      fail(
        'CP1000',
        `${path}.value`,
        'automatic default collides with an explicit numeric default.',
        registration.source,
      );
    }
    selected.add(value);
    choices.set(parameter, value);
  });

  for (const { handle, registration } of missingNumbers) {
    if (!choices.has(handle)) {
      fail(
        'CP1000',
        '$.choices',
        'exactly one automatic default is required for every missing NUMBER default.',
        registration.source,
      );
    }
  }
  if (choices.size !== missingNumbers.length) {
    fail(
      'CP1000',
      '$.choices',
      'choices must contain exactly the declarations missing NUMBER defaults.',
    );
  }
  return choices;
}

function validateOverrides(
  session: BlueprintParameterSession,
  declarations: ReadonlyMap<BlueprintParameterHandle, ValidatedDeclaration>,
  overridesValue: unknown,
): readonly BlueprintParameterBinding[] {
  const parsed = readBlueprintParameterBindings(
    session,
    overridesValue === undefined ? [] : overridesValue,
  );
  return Object.freeze(
    parsed.map(({ parameter, value, registration }, index) => {
      const path = `$.overrides[${index}].value`;
      const declaration = declarations.get(parameter);
      if (declaration === undefined || declaration.registration !== registration) {
        fail(
          'CP1001',
          `$.overrides[${index}].parameter`,
          'override is not in the authentic declaration list.',
          registration.source,
        );
      }
      if (value === undefined) {
        fail('CP1000', path, 'override value cannot be undefined.', registration.source);
      }
      const canonicalValue =
        registration.kind === 'number'
          ? assertBlueprintParameterNumberValue(value, path, 'finite', registration.source)
          : canonicalizeBlueprintParameterSignal(value, path, registration.source);
      return Object.freeze({ parameter, value: canonicalValue });
    }),
  );
}

function snapshotDeclaration(
  handle: BlueprintParameterHandle,
  registration: BlueprintParameterRegistration,
  effectiveDefault: number | SignalId | undefined,
): SourceResolvedParameterSnapshot {
  const source = registration.source;
  const common = {
    handle,
    label: registration.label,
    ...(registration.source === undefined ? {} : { source: copySource(registration.source)! }),
    ...(registration.metadata === undefined
      ? {}
      : { metadata: copyMetadata(registration.metadata)! }),
  };
  if (registration.kind === 'number') {
    if (typeof effectiveDefault !== 'number') {
      fail(
        'CP1002',
        '$.declarations',
        `NUMBER declaration "${registration.label}" has no resolved default.`,
        registration.source,
      );
    }
    return Object.freeze({
      ...common,
      kind: 'number',
      defaultValue: effectiveDefault,
    });
  }
  if (effectiveDefault === undefined) {
    return Object.freeze({ ...common, kind: 'signal' });
  }
  return Object.freeze({
    ...common,
    kind: 'signal',
    defaultValue: canonicalizeBlueprintParameterSignal(
      effectiveDefault,
      `$.declarations.${registration.label}.defaultValue`,
      source,
    ),
  });
}

/**
 * Creates an execution-local context from an authentic ordered declaration list.
 * Allocation and occupancy are caller responsibilities; this function chooses
 * nothing and never edits registered handles, registrations, or templates.
 */
export function createSourceResolvedNumberDefaultContext(
  session: BlueprintParameterSession,
  declarationsValue: readonly CapturedBlueprintParameter[],
  choicesValue: unknown,
  amountOriginalsValue: readonly SourceRecipeIngredientAmountOriginal[] = [],
  expressionOriginalsValue: readonly SourceNumericExpressionOriginal[] = [],
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): SourceResolvedNumberDefaultContext {
  const declarations = inspectSourceResolvedNumberDefaultDeclarations(session, declarationsValue);
  const chosenDefaults = validateChoices(session, declarations, choicesValue);
  const declarationByHandle = new Map(
    declarations.map((declaration) => [declaration.handle, declaration] as const),
  );
  const declarationsSnapshot = Object.freeze(
    declarations.map(({ handle, registration }) => {
      const effectiveDefault =
        registration.kind === 'number' && registration.defaultValue === undefined
          ? chosenDefaults.get(handle)
          : registration.defaultValue;
      return snapshotDeclaration(handle, registration, effectiveDefault);
    }),
  );
  if (
    !Array.isArray(amountOriginalsValue) ||
    amountOriginalsValue.length > constantConfigurationLimits.maxNodes
  ) {
    fail(
      'CP1000',
      '$.recipeIngredientAmountOriginals',
      `derived amount originals exceed the node limit of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  const amountOriginalsByParameter = new Map<BlueprintSignalParameterHandle, Map<number, number>>();
  amountOriginalsValue.forEach((entry, index) => {
    const path = `$.recipeIngredientAmountOriginals[${index}]`;
    const parameter = canonicalBlueprintParameterHandle(entry?.parameter);
    const declaration = parameter === undefined ? undefined : declarationByHandle.get(parameter);
    if (
      parameter === undefined ||
      parameter.kind !== 'signal' ||
      declaration?.registration.kind !== 'signal'
    ) {
      fail(
        'CP1001',
        `${path}.parameter`,
        'derived amount original requires an authentic owned Signal parameter.',
        entry?.source,
      );
    }
    if (!Number.isSafeInteger(entry.index) || entry.index < 0) {
      fail(
        'CP1000',
        `${path}.index`,
        'derived amount original requires a non-negative safe ingredient index.',
        entry.source,
      );
    }
    if (
      !Number.isSafeInteger(entry.original) ||
      entry.original < -2147483648 ||
      entry.original > 2147483647
    ) {
      fail(
        'CP1000',
        `${path}.original`,
        'derived amount original must be a signed int32 integer.',
        entry.source,
      );
    }
    if (
      entry.source === null ||
      typeof entry.source !== 'object' ||
      typeof entry.source.fileId !== 'string'
    ) {
      fail(
        'CP1000',
        `${path}.source`,
        'derived amount original requires an authentic source location.',
      );
    }
    let byIndex = amountOriginalsByParameter.get(parameter);
    if (byIndex === undefined) {
      byIndex = new Map();
      amountOriginalsByParameter.set(parameter, byIndex);
    }
    if (byIndex.has(entry.index)) {
      fail(
        'CP1001',
        `${path}.index`,
        'duplicate derived amount original for one owning Signal and ingredient index.',
        entry.source,
      );
    }
    byIndex.set(entry.index, entry.original);
  });

  if (
    !Array.isArray(expressionOriginalsValue) ||
    expressionOriginalsValue.length > constantConfigurationLimits.maxNodes
  ) {
    fail(
      'CP1000',
      '$.constantNumericExpressionOriginals',
      `derived expression originals exceed the node limit of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  const expressionOriginals = new WeakMap<object, number>();
  expressionOriginalsValue.forEach((entry, index) => {
    const path = `$.constantNumericExpressionOriginals[${index}]`;
    if (!isRegisteredBlueprintNumericExpression(entry?.expression)) {
      fail('CP1001', `${path}.expression`, 'expected an authentic registered numeric expression.');
    }
    let inspection: ReturnType<typeof inspectRegisteredBlueprintNumericExpression>;
    try {
      inspection = inspectRegisteredBlueprintNumericExpression(
        session,
        entry.expression,
        `${path}.expression`,
      );
    } catch (error) {
      if (error instanceof BlueprintParameterError) {
        fail(error.code, `${path}.expression`, error.message, error.span);
      }
      throw error;
    }
    if (
      inspection.ingredientDependencies.length === 0 &&
      inspection.signalPropertyDependencies.length === 0
    ) {
      fail(
        'CP1001',
        `${path}.expression`,
        'final expression originals are reserved only for expressions with ingredient amount or Signal property dependencies.',
        entry.source,
      );
    }
    if (
      !Number.isSafeInteger(entry.original) ||
      entry.original < INT32_MIN ||
      entry.original > INT32_MAX
    ) {
      fail(
        'CP1000',
        `${path}.original`,
        'derived expression original must be a signed int32 integer.',
        entry.source,
      );
    }
    if (
      entry.source === null ||
      typeof entry.source !== 'object' ||
      typeof entry.source.fileId !== 'string' ||
      !Number.isSafeInteger(entry.source.start) ||
      !Number.isSafeInteger(entry.source.end) ||
      entry.source.start < 0 ||
      entry.source.end < entry.source.start
    ) {
      fail(
        'CP1000',
        `${path}.source`,
        'derived expression original requires a valid source location.',
      );
    }
    if (expressionOriginals.has(entry.expression)) {
      fail(
        'CP1001',
        `${path}.expression`,
        'duplicate final original for one registered numeric expression.',
        entry.source,
      );
    }
    expressionOriginals.set(entry.expression, entry.original);
  });

  const project = (
    templateSession: BlueprintParameterSession,
    usedParameters: readonly BlueprintParameterHandle[],
    overridesValue: unknown,
  ): readonly BlueprintParameterBinding[] => {
    if (templateSession !== session) {
      fail('CP1001', '$.template', 'template belongs to a different parameter session.');
    }
    if (!Array.isArray(usedParameters)) {
      fail(
        'CP1001',
        '$.template.usedParameters',
        'template inspection did not provide a parameter list.',
      );
    }
    const used: BlueprintParameterHandle[] = [];
    const seenUsed = new Set<BlueprintParameterHandle>();
    usedParameters.forEach((candidate, index) => {
      const discovered = canonicalBlueprintParameterHandle(candidate);
      if (discovered === undefined) {
        fail(
          'CP1001',
          `$.template.usedParameters[${index}]`,
          'template contains a non-authentic parameter handle.',
        );
      }
      const registration = inspectBlueprintParameterHandle(
        discovered,
        `$.template.usedParameters[${index}]`,
      );
      const slot = lookupBlueprintParameterSlot(
        candidate,
        registration.kind,
        session,
        `$.template.usedParameters[${index}]`,
      );
      if (
        slot === undefined ||
        slot.handle !== discovered ||
        declarationByHandle.get(discovered)?.registration !== slot.registration
      ) {
        fail(
          'CP1001',
          `$.template.usedParameters[${index}]`,
          'template parameter is outside the owning declaration list.',
          registration.source,
        );
      }
      if (seenUsed.has(discovered)) {
        fail(
          'CP1001',
          `$.template.usedParameters[${index}]`,
          'template parameter list contains a duplicate handle.',
          registration.source,
        );
      }
      seenUsed.add(discovered);
      used.push(discovered);
    });

    const validatedOverrides = validateOverrides(session, declarationByHandle, overridesValue);
    const overridesByHandle = new Map(
      validatedOverrides.map(({ parameter, value }) => [parameter, value] as const),
    );
    const projected: BlueprintParameterBinding[] = [];
    for (const parameter of used) {
      const declaration = declarationByHandle.get(parameter)!;
      if (overridesByHandle.has(parameter)) {
        projected.push(Object.freeze({ parameter, value: overridesByHandle.get(parameter)! }));
      } else if (
        declaration.registration.kind === 'number' &&
        declaration.registration.defaultValue === undefined
      ) {
        projected.push(Object.freeze({ parameter, value: chosenDefaults.get(parameter)! }));
      }
    }
    return Object.freeze(projected);
  };

  return Object.freeze({
    declarations: declarationsSnapshot,
    ...(signalPropertyFor === undefined ? {} : { signalPropertyFor }),
    recipeIngredientAmountOriginalFor(parameter: BlueprintParameterHandle, index: number) {
      return amountOriginalsByParameter
        .get(parameter as BlueprintSignalParameterHandle)
        ?.get(index);
    },
    numericExpressionOriginalFor(expression: BlueprintNumericExpression) {
      return expressionOriginals.get(expression);
    },
    bindingsForConstantTemplate(template: ConstantConfigurationTemplate, overrides?: unknown) {
      const inspected = inspectConstantConfigurationTemplate(template, '$.template');
      return project(inspected.session, inspected.usedParameters, overrides);
    },
    bindingsForArithmeticTemplate(template: ArithmeticConfigurationTemplate, overrides?: unknown) {
      const inspected = inspectArithmeticConfigurationTemplate(template, '$.template');
      return project(inspected.session, inspected.usedParameters, overrides);
    },
    bindingsForDeciderTemplate(template: DeciderConfigurationTemplate, overrides?: unknown) {
      const inspected = inspectDeciderConfigurationTemplate(template, '$.template');
      return project(inspected.session, inspected.usedParameters, overrides);
    },
    bindingsForSelectorTemplate(template: SelectorConfigurationTemplate, overrides?: unknown) {
      const inspected = inspectSelectorConfigurationTemplate(template, '$.template');
      return project(inspected.session, inspected.usedParameters, overrides);
    },
  });
}
