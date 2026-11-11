import { constantConfigurationLimits } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';
import type { SignalId } from '@comblang/factorio';

import { registerBlueprintNumericExpressionAdapter } from './blueprint-numeric-expression-bridge.js';
import {
  assertBlueprintParameterFromSession,
  assertBlueprintParameterSession,
  assertBlueprintParameterSessionOpen,
  BlueprintParameterError,
  canonicalBlueprintParameterHandle,
  inspectBlueprintParameterHandle,
  type BlueprintNumberParameterHandle,
  type BlueprintSignalParameterHandle,
  type BlueprintParameterRegistration,
  type BlueprintParameterSession,
} from './blueprint-parameters.js';
import {
  assertBlueprintParameterNumberValue,
  canonicalizeBlueprintParameterSignal,
  readBlueprintParameterBindings,
  type BlueprintParameterBinding,
} from './blueprint-parameter-validation.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type BlueprintRecipeIngredientReference,
  type RegisteredBlueprintRecipeIngredientReference,
} from './blueprint-recipe-ingredient-reference.js';

const numericExpressionBrand: unique symbol = Symbol('blueprint-numeric-expression');
const textEncoder = new TextEncoder();

interface NumericExpressionNodeBase {
  readonly [numericExpressionBrand]: true;
}

export interface BlueprintNumericLiteralExpression extends NumericExpressionNodeBase {
  readonly kind: 'literal';
  readonly value: number;
}

export interface BlueprintNumericParameterExpression extends NumericExpressionNodeBase {
  readonly kind: 'parameter';
  readonly parameter: BlueprintNumberParameterHandle;
}

export interface BlueprintNumericIngredientAmountExpression extends NumericExpressionNodeBase {
  readonly kind: 'ingredient-amount';
  readonly reference: BlueprintRecipeIngredientReference;
}

export interface BlueprintNumericSignalPropertyExpression extends NumericExpressionNodeBase {
  readonly kind: 'signal-property';
  readonly parameter: BlueprintSignalParameterHandle;
  readonly property: 'stack-size';
}

export interface BlueprintNumericNegateExpression extends NumericExpressionNodeBase {
  readonly kind: 'negate';
  readonly operand: BlueprintNumericExpression;
}

export type BlueprintNumericBinaryOperator = 'add' | 'subtract' | 'multiply' | 'divide' | 'power';

export interface BlueprintNumericBinaryExpression extends NumericExpressionNodeBase {
  readonly kind: 'binary';
  readonly operator: BlueprintNumericBinaryOperator;
  readonly left: BlueprintNumericExpression;
  readonly right: BlueprintNumericExpression;
}

type BlueprintNumericFunctionName = 'abs' | 'log2' | 'sign' | 'min' | 'max';

export function assertBlueprintNumericFunctionArity(
  functionName: BlueprintNumericFunctionName,
  arity: number,
  path: string,
): void {
  const minimumLength = functionName === 'min' || functionName === 'max' ? 2 : 1;
  const maximumLength = functionName === 'min' || functionName === 'max' ? 255 : 1;
  if (!Number.isInteger(arity) || arity < minimumLength || arity > maximumLength) {
    const range = minimumLength === 1 ? 'exactly one' : 'between two and 255';
    fail('CP1000', path, `${functionName} requires ${range} arguments.`);
  }
}

const originalNumericFunctions = Object.freeze({
  abs: Math.abs,
  log2: Math.log2,
  sign: Math.sign,
  min: Math.min,
  max: Math.max,
});

const numericFunctionNamesByIdentity = new Map<Function, BlueprintNumericFunctionName>(
  Object.entries(originalNumericFunctions).map(([name, implementation]) => [
    implementation,
    name as BlueprintNumericFunctionName,
  ]),
);

/** Resolves only the original Math builtin references captured by this module. */
export function resolveBlueprintNumericFunctionName(
  callable: unknown,
): BlueprintNumericFunctionName | undefined {
  return typeof callable === 'function' ? numericFunctionNamesByIdentity.get(callable) : undefined;
}

export interface BlueprintNumericCallExpression extends NumericExpressionNodeBase {
  readonly kind: 'call';
  readonly function: BlueprintNumericFunctionName;
  readonly arguments: readonly BlueprintNumericExpression[];
}

export type BlueprintNumericExpression =
  | BlueprintNumericLiteralExpression
  | BlueprintNumericParameterExpression
  | BlueprintNumericIngredientAmountExpression
  | BlueprintNumericSignalPropertyExpression
  | BlueprintNumericNegateExpression
  | BlueprintNumericBinaryExpression
  | BlueprintNumericCallExpression;

export interface BlueprintNumericExpressionInspection {
  readonly session: BlueprintParameterSession;
  readonly dependencies: readonly BlueprintNumberParameterHandle[];
  readonly ingredientDependencies: readonly RegisteredBlueprintRecipeIngredientReference[];
  readonly signalPropertyDependencies: readonly BlueprintSignalParameterHandle[];
  readonly nodeCount: number;
  readonly byteLength: number;
  readonly source?: SourceSpan;
}

/** Returns true only for nodes created by this module's nominal constructor. */
export function isRegisteredBlueprintNumericExpression(
  value: unknown,
): value is BlueprintNumericExpression {
  return isObject(value) && registeredExpressions.has(value);
}

type NumericExpressionNode =
  | { readonly kind: 'literal'; readonly value: number }
  | { readonly kind: 'parameter'; readonly parameter: BlueprintNumberParameterHandle }
  | {
      readonly kind: 'ingredient-amount';
      readonly reference: BlueprintRecipeIngredientReference;
    }
  | {
      readonly kind: 'signal-property';
      readonly parameter: BlueprintSignalParameterHandle;
      readonly property: 'stack-size';
    }
  | { readonly kind: 'negate'; readonly operand: BlueprintNumericExpression }
  | {
      readonly kind: 'binary';
      readonly operator: BlueprintNumericBinaryOperator;
      readonly left: BlueprintNumericExpression;
      readonly right: BlueprintNumericExpression;
    }
  | {
      readonly kind: 'call';
      readonly function: BlueprintNumericFunctionName;
      readonly arguments: readonly BlueprintNumericExpression[];
    };

interface RegisteredNumericExpression {
  readonly session: BlueprintParameterSession;
  readonly node: BlueprintNumericExpression;
  readonly height: number;
  readonly source?: SourceSpan;
}

interface BuildState {
  readonly session: BlueprintParameterSession;
  readonly active: WeakSet<object>;
  readonly normalized: WeakMap<object, BlueprintNumericExpression>;
  readonly heights: WeakMap<object, number>;
  readonly sources: WeakMap<object, SourceSpan>;
  readonly source?: SourceSpan;
  readonly staged: RegisteredNumericExpression[];
  nodes: number;
  bytes: number;
}

type EvaluationValue =
  | { readonly status: 'resolved'; readonly value: number; readonly source?: SourceSpan }
  | { readonly status: 'unresolved'; readonly source?: SourceSpan };

export type BlueprintNumericExpressionEvaluation =
  { readonly status: 'resolved'; readonly value: number } | { readonly status: 'unresolved' };

export type BlueprintNumericIngredientAmountResolver = (
  reference: RegisteredBlueprintRecipeIngredientReference,
) => number | undefined;

export type BlueprintNumericSignalPropertyResolver = (
  parameter: BlueprintSignalParameterHandle,
  signal: SignalId,
  property: 'stack-size',
) => number | undefined;

const registeredExpressions = new WeakMap<object, RegisteredNumericExpression>();

function fail(
  code: 'CP1000' | 'CP1001' | 'CP1002',
  path: string,
  message: string,
  span?: SourceSpan,
): never {
  throw new BlueprintParameterError(code, path, message, span);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function expressionNode<T extends object>(node: T): BlueprintNumericExpression {
  Object.defineProperty(node, numericExpressionBrand, { value: true });
  return Object.freeze(node) as unknown as BlueprintNumericExpression;
}

function nodeByteCost(
  node: NumericExpressionNode,
  registration?: BlueprintParameterRegistration,
  ingredient?: RegisteredBlueprintRecipeIngredientReference,
): number {
  let local: unknown;
  switch (node.kind) {
    case 'literal':
      local = { kind: node.kind, value: Object.is(node.value, -0) ? '-0' : node.value };
      break;
    case 'parameter':
      local = { kind: node.kind, parameter: registration ?? null };
      break;
    case 'ingredient-amount':
      local = {
        kind: node.kind,
        parameter: ingredient?.parameter.label ?? null,
        index: ingredient?.index ?? null,
        slot: ingredient?.slot ?? null,
        source: ingredient?.source ?? null,
      };
      break;
    case 'signal-property':
      local = {
        kind: node.kind,
        parameter: registration ?? null,
        property: node.property,
      };
      break;
    case 'negate':
      local = { kind: node.kind, operand: null };
      break;
    case 'binary':
      local = { kind: node.kind, operator: node.operator, left: null, right: null };
      break;
    case 'call':
      local = {
        kind: node.kind,
        function: node.function,
        arguments: node.arguments.map(() => null),
      };
      break;
  }
  return textEncoder.encode(JSON.stringify(local)).byteLength;
}

function chargeNode(
  state: BuildState,
  node: NumericExpressionNode,
  path: string,
  registration?: BlueprintParameterRegistration,
  ingredient?: RegisteredBlueprintRecipeIngredientReference,
): void {
  state.nodes += 1;
  if (state.nodes > constantConfigurationLimits.maxNodes) {
    fail(
      'CP1000',
      path,
      `expression exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  state.bytes += nodeByteCost(node, registration, ingredient);
  if (state.bytes > constantConfigurationLimits.maxBytes) {
    fail(
      'CP1000',
      path,
      `expression exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
      registration?.source ?? ingredient?.source,
    );
  }
}

/** Inspects one registered expression without exposing its mutable construction state. */
export function inspectBlueprintNumericExpression(
  session: BlueprintParameterSession,
  expression: unknown,
  path: string,
): BlueprintNumericExpressionInspection {
  assertBlueprintParameterSession(session, '$.session');
  const dependencies: BlueprintNumberParameterHandle[] = [];
  const dependencySet = new Set<object>();
  const ingredientDependencies: RegisteredBlueprintRecipeIngredientReference[] = [];
  const ingredientDependencySet = new Set<object>();
  const signalPropertyDependencies: BlueprintSignalParameterHandle[] = [];
  const signalPropertyDependencySet = new Set<object>();
  const active = new WeakSet<object>();
  const visited = new WeakSet<object>();
  let nodeCount = 0;
  let byteLength = 0;
  let source: SourceSpan | undefined;

  const visitRegistered = (value: unknown, nodePath: string, depth: number): void => {
    if (!isObject(value)) {
      fail('CP1001', nodePath, 'value is not a registered numeric expression.');
    }
    const registered = registeredExpressions.get(value);
    if (registered === undefined) {
      fail('CP1001', nodePath, 'value is not a registered numeric expression.');
    }
    if (registered.session !== session) {
      fail(
        'CP1001',
        nodePath,
        'numeric expression belongs to a different parameter session.',
        registered.source,
      );
    }
    if (depth === 0) source = registered.source;
    if (active.has(value)) {
      fail('CP1000', nodePath, 'cyclic numeric expression graph is not supported.');
    }
    if (depth + registered.height > constantConfigurationLimits.maxDepth) {
      fail(
        'CP1000',
        nodePath,
        `expression exceeds the depth limit of ${constantConfigurationLimits.maxDepth}.`,
        registered.source,
      );
    }
    if (visited.has(value)) return;

    active.add(value);
    nodeCount += 1;
    if (nodeCount > constantConfigurationLimits.maxNodes) {
      fail(
        'CP1000',
        nodePath,
        `expression exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`,
        registered.source,
      );
    }

    let parameterRegistration: BlueprintParameterRegistration | undefined;
    let ingredientRegistration: RegisteredBlueprintRecipeIngredientReference | undefined;
    let signalPropertyRegistration: BlueprintParameterRegistration | undefined;
    if (registered.node.kind === 'parameter') {
      parameterRegistration = assertBlueprintParameterFromSession(
        session,
        registered.node.parameter,
        `${nodePath}.parameter`,
      );
      if (parameterRegistration.kind !== 'number') {
        fail(
          'CP1001',
          `${nodePath}.parameter`,
          'numeric expressions can reference only number parameters.',
          parameterRegistration.source,
        );
      }
      const parameter = canonicalBlueprintParameterHandle(registered.node.parameter);
      if (parameter === undefined || parameter.kind !== 'number') {
        fail(
          'CP1001',
          `${nodePath}.parameter`,
          'value is not a registered number parameter handle.',
          parameterRegistration.source,
        );
      }
      if (!dependencySet.has(parameter)) {
        dependencySet.add(parameter);
        dependencies.push(parameter);
      }
    } else if (registered.node.kind === 'ingredient-amount') {
      ingredientRegistration = inspectBlueprintRecipeIngredientReference(registered.node.reference);
      if (
        ingredientRegistration === undefined ||
        ingredientRegistration.reference !== registered.node.reference ||
        ingredientRegistration.session !== session ||
        ingredientRegistration.slot !== 'amount'
      ) {
        fail(
          'CP1001',
          nodePath,
          'numeric ingredient amount is not an authentic amount leaf owned by this session.',
          registered.source,
        );
      }
      const ingredientParameter = assertBlueprintParameterFromSession(
        session,
        ingredientRegistration.parameter,
        `${nodePath}.parameter`,
      );
      if (ingredientParameter.kind !== 'signal') {
        fail(
          'CP1001',
          `${nodePath}.parameter`,
          'numeric ingredient amounts require an owning Signal parameter.',
          ingredientParameter.source,
        );
      }
      if (!ingredientDependencySet.has(ingredientRegistration.reference)) {
        ingredientDependencySet.add(ingredientRegistration.reference);
        ingredientDependencies.push(ingredientRegistration);
      }
    } else if (registered.node.kind === 'signal-property') {
      signalPropertyRegistration = assertBlueprintParameterFromSession(
        session,
        registered.node.parameter,
        `${nodePath}.parameter`,
      );
      if (signalPropertyRegistration.kind !== 'signal') {
        fail(
          'CP1001',
          `${nodePath}.parameter`,
          'numeric Signal properties require an owning Signal parameter.',
          signalPropertyRegistration.source,
        );
      }
      if (registered.node.property !== 'stack-size') {
        fail('CP1001', `${nodePath}.property`, 'unsupported numeric Signal property.');
      }
      const parameter = canonicalBlueprintParameterHandle(registered.node.parameter);
      if (parameter === undefined || parameter.kind !== 'signal') {
        fail(
          'CP1001',
          `${nodePath}.parameter`,
          'value is not an authentic Signal parameter handle.',
          signalPropertyRegistration.source,
        );
      }
      if (!signalPropertyDependencySet.has(parameter)) {
        signalPropertyDependencySet.add(parameter);
        signalPropertyDependencies.push(parameter);
      }
    }

    byteLength += nodeByteCost(
      registered.node,
      parameterRegistration ?? signalPropertyRegistration,
      ingredientRegistration,
    );
    if (byteLength > constantConfigurationLimits.maxBytes) {
      fail(
        'CP1000',
        nodePath,
        `expression exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
        parameterRegistration?.source ?? registered.source,
      );
    }

    if (registered.node.kind === 'negate') {
      visitRegistered(registered.node.operand, `${nodePath}.operand`, depth + 1);
    } else if (registered.node.kind === 'binary') {
      visitRegistered(registered.node.left, `${nodePath}.left`, depth + 1);
      visitRegistered(registered.node.right, `${nodePath}.right`, depth + 1);
    } else if (registered.node.kind === 'call') {
      for (const [index, argument] of registered.node.arguments.entries()) {
        visitRegistered(argument, `${nodePath}.arguments[${index}]`, depth + 1);
      }
    }
    active.delete(value);
    visited.add(value);
  };

  visitRegistered(expression, path, 0);
  return Object.freeze({
    session,
    dependencies: Object.freeze(dependencies),
    ingredientDependencies: Object.freeze(ingredientDependencies),
    signalPropertyDependencies: Object.freeze(signalPropertyDependencies),
    nodeCount,
    byteLength,
    ...(source ? { source } : {}),
  });
}

function readPlainRecord(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('CP1000', path, 'expected a plain numeric expression record.');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    fail('CP1000', path, 'expected a plain numeric expression record.');
  }
  const record = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string')
      fail('CP1000', path, 'expression nodes cannot have symbol fields.');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      fail('CP1000', `${path}.${key}`, 'expression fields must be data properties.');
    }
    if (!descriptor.enumerable) {
      fail('CP1000', `${path}.${key}`, 'expression fields must be enumerable.');
    }
    record[key] = descriptor.value;
  }
  return record;
}

function assertExactKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
  path: string,
): void {
  const allowed = new Set(keys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail('CP1000', `${path}.${key}`, 'unknown expression field.');
  }
  for (const key of keys) {
    if (!Object.hasOwn(record, key))
      fail('CP1000', `${path}.${key}`, 'required expression field is missing.');
  }
}

function readCallArguments(
  value: unknown,
  functionName: BlueprintNumericFunctionName,
  path: string,
): readonly unknown[] {
  let isArray: boolean;
  try {
    isArray = Array.isArray(value);
  } catch {
    fail('CP1000', path, 'expected a plain numeric expression argument array.');
  }
  if (
    !isArray ||
    value === null ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Array.prototype
  ) {
    fail('CP1000', path, 'expected a plain numeric expression argument array.');
  }
  const arrayValue = value as unknown[];

  const lengthDescriptor = Object.getOwnPropertyDescriptor(arrayValue, 'length');
  const length = lengthDescriptor?.value;
  if (typeof length !== 'number') {
    fail('CP1000', path, 'numeric expression arguments must have an integer length.');
  }
  assertBlueprintNumericFunctionArity(functionName, length, path);

  let keys: (string | symbol)[];
  try {
    keys = Reflect.ownKeys(arrayValue);
  } catch {
    fail('CP1000', path, 'could not inspect numeric expression argument array.');
  }
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string') {
      fail('CP1000', path, 'numeric expression argument arrays cannot have symbol properties.');
    }
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= length || String(index) !== key) {
      fail(
        'CP1000',
        `${path}.${key}`,
        'numeric expression argument arrays cannot have extra properties.',
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(arrayValue, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      fail('CP1000', `${path}[${index}]`, 'numeric expression arguments must be data properties.');
    }
    if (!descriptor.enumerable) {
      fail('CP1000', `${path}[${index}]`, 'numeric expression arguments must be enumerable.');
    }
  }

  const argumentsValue: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(arrayValue, String(index));
    if (descriptor === undefined) {
      fail('CP1000', `${path}[${index}]`, 'numeric expression argument arrays cannot be sparse.');
    }
    // Accessors were rejected during the own-key pass, so this snapshot never executes caller code.
    argumentsValue.push((descriptor as PropertyDescriptor & { value: unknown }).value);
  }
  return argumentsValue;
}

function brandAndStage(
  state: BuildState,
  node: NumericExpressionNode,
  source?: SourceSpan,
): BlueprintNumericExpression {
  const expression = expressionNode(node);
  const height =
    node.kind === 'negate'
      ? 1 + (state.heights.get(node.operand) ?? 0)
      : node.kind === 'binary'
        ? 1 + Math.max(state.heights.get(node.left) ?? 0, state.heights.get(node.right) ?? 0)
        : node.kind === 'call'
          ? 1 + Math.max(...node.arguments.map((argument) => state.heights.get(argument) ?? 0))
          : 0;
  state.staged.push({
    session: state.session,
    node: expression,
    height,
    ...(source ? { source } : {}),
  });
  state.heights.set(expression, height);
  if (source !== undefined) state.sources.set(expression, source);
  return expression;
}

function visitRegisteredExpression(
  value: object,
  registered: RegisteredNumericExpression,
  state: BuildState,
  path: string,
  depth: number,
): BlueprintNumericExpression {
  if (registered.session !== state.session) {
    fail(
      'CP1001',
      path,
      'numeric expression belongs to a different parameter session.',
      registered.source,
    );
  }
  if (state.active.has(value))
    fail('CP1000', path, 'cyclic numeric expression graph is not supported.');
  const normalized = state.normalized.get(value);
  const height = registered.height;
  if (depth + height > constantConfigurationLimits.maxDepth) {
    fail(
      'CP1000',
      path,
      `expression exceeds the depth limit of ${constantConfigurationLimits.maxDepth}.`,
      registered.source,
    );
  }
  if (normalized !== undefined) return normalized;

  state.active.add(value);
  const ingredientRegistration =
    registered.node.kind === 'ingredient-amount'
      ? inspectBlueprintRecipeIngredientReference(registered.node.reference)
      : undefined;
  chargeNode(
    state,
    registered.node,
    path,
    registered.node.kind === 'parameter'
      ? inspectBlueprintParameterHandle(registered.node.parameter, `${path}.parameter`)
      : registered.node.kind === 'signal-property'
        ? inspectBlueprintParameterHandle(registered.node.parameter, `${path}.parameter`)
        : undefined,
    ingredientRegistration,
  );
  if (registered.node.kind === 'negate') {
    visit(registered.node.operand, `${path}.operand`, depth + 1, state);
  } else if (registered.node.kind === 'binary') {
    visit(registered.node.left, `${path}.left`, depth + 1, state);
    visit(registered.node.right, `${path}.right`, depth + 1, state);
  } else if (registered.node.kind === 'call') {
    registered.node.arguments.forEach((argument, index) =>
      visit(argument, `${path}.arguments[${index}]`, depth + 1, state),
    );
  }
  state.active.delete(value);
  state.normalized.set(value, registered.node);
  state.heights.set(value, registered.height);
  if (registered.source !== undefined) state.sources.set(value, registered.source);
  return registered.node;
}

function visit(
  value: unknown,
  path: string,
  depth: number,
  state: BuildState,
): BlueprintNumericExpression {
  if (depth > constantConfigurationLimits.maxDepth) {
    fail(
      'CP1000',
      path,
      `expression exceeds the depth limit of ${constantConfigurationLimits.maxDepth}.`,
    );
  }
  if (!isObject(value) || Array.isArray(value)) {
    fail('CP1000', path, 'expected a plain numeric expression record.');
  }
  if (state.active.has(value))
    fail('CP1000', path, 'cyclic numeric expression graph is not supported.');
  const normalized = state.normalized.get(value);
  if (normalized !== undefined) {
    const height = state.heights.get(normalized) ?? 0;
    if (depth + height > constantConfigurationLimits.maxDepth) {
      fail(
        'CP1000',
        path,
        `expression exceeds the depth limit of ${constantConfigurationLimits.maxDepth}.`,
      );
    }
    return normalized;
  }
  const registered = registeredExpressions.get(value);
  if (registered !== undefined) {
    return visitRegisteredExpression(value, registered, state, path, depth);
  }

  const ingredient = inspectBlueprintRecipeIngredientReference(value);
  if (ingredient !== undefined) {
    if (ingredient.session !== state.session || ingredient.slot !== 'amount') {
      fail(
        'CP1001',
        path,
        'numeric expressions accept only an owning recipe ingredient amount leaf.',
        ingredient.source,
      );
    }
    const registration = assertBlueprintParameterFromSession(
      state.session,
      ingredient.parameter,
      `${path}.parameter`,
    );
    if (registration.kind !== 'signal') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'numeric ingredient amounts require an owning Signal parameter.',
        registration.source,
      );
    }
    const node = { kind: 'ingredient-amount' as const, reference: ingredient.reference };
    chargeNode(state, node, path, undefined, ingredient);
    const expression = brandAndStage(state, node, ingredient.source);
    state.normalized.set(value, expression);
    return expression;
  }

  const record = readPlainRecord(value, path);
  if (!Object.hasOwn(record, 'kind') || typeof record.kind !== 'string') {
    fail('CP1000', `${path}.kind`, 'expected a numeric expression node kind.');
  }
  state.active.add(value);
  let expression: BlueprintNumericExpression;
  if (record.kind === 'literal') {
    assertExactKeys(record, ['kind', 'value'], path);
    if (typeof record.value !== 'number' || !Number.isFinite(record.value)) {
      fail('CP1000', `${path}.value`, 'numeric literals must be finite numbers.');
    }
    const node = { kind: 'literal' as const, value: record.value };
    chargeNode(state, node, path);
    expression = brandAndStage(state, node);
  } else if (record.kind === 'parameter') {
    assertExactKeys(record, ['kind', 'parameter'], path);
    const registration = assertBlueprintParameterFromSession(
      state.session,
      record.parameter,
      `${path}.parameter`,
    );
    if (registration.kind !== 'number') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'numeric expressions can reference only number parameters.',
        registration.source,
      );
    }
    const parameter = canonicalBlueprintParameterHandle(record.parameter);
    if (parameter === undefined || parameter.kind !== 'number') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'value is not a registered number parameter handle.',
        registration.source,
      );
    }
    const node = { kind: 'parameter' as const, parameter };
    chargeNode(state, node, path, registration);
    expression = brandAndStage(state, node, registration.source);
  } else if (record.kind === 'signal-property') {
    assertExactKeys(record, ['kind', 'parameter', 'property'], path);
    if (record.property !== 'stack-size') {
      fail('CP1000', `${path}.property`, 'expected the stack-size Signal property.');
    }
    const registration = assertBlueprintParameterFromSession(
      state.session,
      record.parameter,
      `${path}.parameter`,
    );
    if (registration.kind !== 'signal') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'numeric Signal properties require an owning Signal parameter.',
        registration.source,
      );
    }
    const parameter = canonicalBlueprintParameterHandle(record.parameter);
    if (parameter === undefined || parameter.kind !== 'signal') {
      fail(
        'CP1001',
        `${path}.parameter`,
        'value is not an authentic Signal parameter handle.',
        registration.source,
      );
    }
    const node = {
      kind: 'signal-property' as const,
      parameter,
      property: 'stack-size' as const,
    };
    chargeNode(state, node, path, registration);
    expression = brandAndStage(state, node, state.source ?? registration.source);
  } else if (record.kind === 'negate') {
    assertExactKeys(record, ['kind', 'operand'], path);
    const operand = visit(record.operand, `${path}.operand`, depth + 1, state);
    const node = { kind: 'negate' as const, operand };
    chargeNode(state, node, path);
    expression = brandAndStage(state, node, state.sources.get(operand));
  } else if (record.kind === 'binary') {
    assertExactKeys(record, ['kind', 'operator', 'left', 'right'], path);
    if (
      record.operator !== 'add' &&
      record.operator !== 'subtract' &&
      record.operator !== 'multiply' &&
      record.operator !== 'divide' &&
      record.operator !== 'power'
    ) {
      fail('CP1000', `${path}.operator`, 'expected add, subtract, multiply, divide, or power.');
    }
    const left = visit(record.left, `${path}.left`, depth + 1, state);
    const right = visit(record.right, `${path}.right`, depth + 1, state);
    const operator = record.operator as BlueprintNumericBinaryOperator;
    const node = {
      kind: 'binary' as const,
      operator,
      left,
      right,
    };
    chargeNode(state, node, path);
    expression = brandAndStage(state, node, state.sources.get(left) ?? state.sources.get(right));
  } else if (record.kind === 'call') {
    assertExactKeys(record, ['kind', 'function', 'arguments'], path);
    if (
      record.function !== 'abs' &&
      record.function !== 'log2' &&
      record.function !== 'sign' &&
      record.function !== 'min' &&
      record.function !== 'max'
    ) {
      fail('CP1000', `${path}.function`, 'expected abs, log2, sign, min, or max.');
    }
    const functionName = record.function as BlueprintNumericFunctionName;
    const rawArguments = readCallArguments(record.arguments, functionName, `${path}.arguments`);
    const argumentsValue = rawArguments.map((argument, index) =>
      visit(argument, `${path}.arguments[${index}]`, depth + 1, state),
    );
    const node = {
      kind: 'call' as const,
      function: functionName,
      arguments: Object.freeze(argumentsValue),
    };
    chargeNode(state, node, path);
    const source = argumentsValue
      .map((argument) => state.sources.get(argument))
      .find((argumentSource) => argumentSource !== undefined);
    expression = brandAndStage(state, node, source);
  } else {
    fail('CP1000', `${path}.kind`, 'unsupported numeric expression node kind.');
  }
  state.active.delete(value);
  state.normalized.set(value, expression);
  return expression;
}

/** Validates and freezes one bounded numeric-expression DAG for its owning session. */
export function createBlueprintNumericExpression(
  session: BlueprintParameterSession,
  value: unknown,
  source?: SourceSpan,
): BlueprintNumericExpression {
  assertBlueprintParameterSessionOpen(session, '$.session');
  const state: BuildState = {
    session,
    active: new WeakSet(),
    normalized: new WeakMap(),
    heights: new WeakMap(),
    sources: new WeakMap(),
    ...(source === undefined ? {} : { source: Object.freeze({ ...source }) }),
    staged: [],
    nodes: 0,
    bytes: 0,
  };
  const expression = visit(value, '$', 0, state);
  for (const registration of state.staged) {
    registeredExpressions.set(registration.node, registration);
  }
  return expression;
}

/** Evaluates a registered expression against one session's defaults and bindings. */
export function evaluateBlueprintNumericExpressionResult(
  session: BlueprintParameterSession,
  expression: BlueprintNumericExpression,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  ingredientAmountFor?: BlueprintNumericIngredientAmountResolver,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): BlueprintNumericExpressionEvaluation {
  assertBlueprintParameterSession(session, '$.session');
  if (!isObject(expression)) {
    fail('CP1001', '$.expression', 'value is not a registered numeric expression.');
  }
  const rootRegistration = registeredExpressions.get(expression);
  if (rootRegistration === undefined) {
    fail('CP1001', '$.expression', 'value is not a registered numeric expression.');
  }
  if (rootRegistration.session !== session) {
    fail(
      'CP1001',
      '$.expression',
      'numeric expression belongs to a different parameter session.',
      rootRegistration.source,
    );
  }

  const parsedBindings = readBlueprintParameterBindings(session, bindingsValue);
  const inspection = inspectBlueprintNumericExpression(session, expression, '$.expression');
  const signalPropertyDependencySet = new Set<object>(inspection.signalPropertyDependencies);
  const bindingByHandle = new Map<object, (typeof parsedBindings)[number]>();
  for (const binding of parsedBindings) {
    if (
      binding.registration.kind !== 'number' &&
      !signalPropertyDependencySet.has(binding.parameter)
    ) {
      fail(
        'CP1001',
        '$.bindings',
        'numeric expressions accept bindings only for number parameters and owning Signal property dependencies.',
        binding.registration.source,
      );
    }
    bindingByHandle.set(binding.parameter, binding);
  }

  const usedBindings = new Set<object>();
  const memo = new Map<object, EvaluationValue>();
  const evaluate = (nodeValue: BlueprintNumericExpression, path: string): EvaluationValue => {
    const node = nodeValue as object;
    const cached = memo.get(node);
    if (cached !== undefined) return cached;
    const registered = registeredExpressions.get(node);
    if (registered === undefined) {
      fail('CP1001', path, 'expression contains an unregistered numeric node.');
    }
    if (registered.session !== session) {
      fail(
        'CP1001',
        path,
        'expression node belongs to a different parameter session.',
        registered.source,
      );
    }

    let result: EvaluationValue;
    switch (registered.node.kind) {
      case 'literal':
        result = { status: 'resolved', value: registered.node.value };
        break;
      case 'parameter': {
        const parameter = registered.node.parameter;
        const declaration = inspectBlueprintParameterHandle(parameter, `${path}.parameter`);
        if (declaration.kind !== 'number') {
          fail(
            'CP1001',
            `${path}.parameter`,
            'numeric expression references must be number parameters.',
            declaration.source,
          );
        }
        const binding = bindingByHandle.get(parameter);
        let value: number;
        if (binding !== undefined) {
          usedBindings.add(parameter);
          value = assertBlueprintParameterNumberValue(
            binding.value,
            `${path}.value`,
            'finite',
            declaration.source,
          );
        } else if (typeof declaration.defaultValue === 'number') {
          value = assertBlueprintParameterNumberValue(
            declaration.defaultValue,
            `${path}.defaultValue`,
            'finite',
            declaration.source,
          );
        } else {
          fail(
            'CP1002',
            `${path}.parameter`,
            `parameter "${declaration.label}" has no binding or default.`,
            declaration.source,
          );
        }
        result = {
          status: 'resolved',
          value,
          ...(declaration.source ? { source: declaration.source } : {}),
        };
        break;
      }
      case 'ingredient-amount': {
        const ingredient = inspectBlueprintRecipeIngredientReference(registered.node.reference);
        if (
          ingredient === undefined ||
          ingredient.reference !== registered.node.reference ||
          ingredient.session !== session ||
          ingredient.slot !== 'amount'
        ) {
          fail(
            'CP1001',
            path,
            'numeric ingredient amount is not an authentic amount leaf owned by this session.',
            registered.source,
          );
        }
        const value = ingredientAmountFor?.(ingredient);
        if (value === undefined) {
          result = { status: 'unresolved', source: ingredient.source };
          break;
        }
        const resolved = assertBlueprintParameterNumberValue(
          value,
          `${path}.value`,
          'finite',
          ingredient.source,
        );
        result = { status: 'resolved', value: resolved, source: ingredient.source };
        break;
      }
      case 'signal-property': {
        const parameter = registered.node.parameter;
        const declaration = assertBlueprintParameterFromSession(
          session,
          parameter,
          `${path}.parameter`,
        );
        if (declaration.kind !== 'signal') {
          fail(
            'CP1001',
            `${path}.parameter`,
            'numeric Signal properties require an owning Signal parameter.',
            declaration.source,
          );
        }
        const binding = bindingByHandle.get(parameter);
        const selected = binding?.value ?? declaration.defaultValue;
        if (binding !== undefined) usedBindings.add(parameter);
        if (selected === undefined) {
          result = {
            status: 'unresolved',
            ...(registered.source ? { source: registered.source } : {}),
          };
          break;
        }
        const signal = canonicalizeBlueprintParameterSignal(
          selected,
          `${path}.signal`,
          declaration.source,
        );
        if (signal.type !== 'item') {
          result = {
            status: 'unresolved',
            ...(registered.source ? { source: registered.source } : {}),
          };
          break;
        }
        if (signalPropertyFor === undefined) {
          fail(
            'CP1002',
            path,
            'resolving an item stack-size property requires item-stack prototype data.',
            registered.source ?? declaration.source,
          );
        }
        const propertyValue = signalPropertyFor(parameter, signal, 'stack-size');
        if (propertyValue === undefined) {
          result = {
            status: 'unresolved',
            ...(registered.source ? { source: registered.source } : {}),
          };
          break;
        }
        const resolved = assertBlueprintParameterNumberValue(
          propertyValue,
          `${path}.value`,
          'finite',
          registered.source ?? declaration.source,
        );
        result = {
          status: 'resolved',
          value: resolved,
          ...(registered.source ? { source: registered.source } : {}),
        };
        break;
      }
      case 'negate': {
        const operand = evaluate(registered.node.operand, `${path}.operand`);
        if (operand.status === 'unresolved') {
          result = operand;
          break;
        }
        const value = assertBlueprintParameterNumberValue(
          -operand.value,
          `${path}.value`,
          'finite',
          operand.source,
        );
        result = {
          status: 'resolved',
          value,
          ...(operand.source ? { source: operand.source } : {}),
        };
        break;
      }
      case 'binary': {
        const left = evaluate(registered.node.left, `${path}.left`);
        const right = evaluate(registered.node.right, `${path}.right`);
        const source = left.source ?? right.source;
        if (left.status === 'unresolved' || right.status === 'unresolved') {
          result = { status: 'unresolved', ...(source ? { source } : {}) };
          break;
        }
        const unvalidated =
          registered.node.operator === 'add'
            ? left.value + right.value
            : registered.node.operator === 'subtract'
              ? left.value - right.value
              : registered.node.operator === 'multiply'
                ? left.value * right.value
                : registered.node.operator === 'divide'
                  ? left.value / right.value
                  : left.value ** right.value;
        const value = assertBlueprintParameterNumberValue(
          unvalidated,
          `${path}.value`,
          'finite',
          source,
        );
        result = { status: 'resolved', value, ...(source ? { source } : {}) };
        break;
      }
      case 'call': {
        const argumentsValue = registered.node.arguments.map((argument, index) =>
          evaluate(argument, `${path}.arguments[${index}]`),
        );
        const source = argumentsValue.find(
          ({ source: argumentSource }) => argumentSource !== undefined,
        )?.source;
        if (argumentsValue.some(({ status }) => status === 'unresolved')) {
          result = { status: 'unresolved', ...(source ? { source } : {}) };
          break;
        }
        const values = argumentsValue.map((argument) => {
          if (argument.status !== 'resolved') {
            fail('CP1001', path, 'resolved numeric expression argument lost its value.');
          }
          return argument.value;
        });
        const unvalidated = Reflect.apply(
          originalNumericFunctions[registered.node.function],
          undefined,
          values,
        );
        const normalized =
          registered.node.function === 'sign' && Object.is(unvalidated, -0) ? 0 : unvalidated;
        const value = assertBlueprintParameterNumberValue(
          normalized,
          `${path}.value`,
          'finite',
          source,
        );
        result = { status: 'resolved', value, ...(source ? { source } : {}) };
        break;
      }
    }
    memo.set(node, result);
    return result;
  };

  const result = evaluate(rootRegistration.node, '$');
  for (const binding of parsedBindings) {
    if (!usedBindings.has(binding.parameter)) {
      fail(
        'CP1001',
        '$.bindings',
        `parameter "${binding.registration.label}" is not used by this expression.`,
        binding.registration.source,
      );
    }
  }
  return result.status === 'resolved'
    ? { status: 'resolved', value: result.value }
    : { status: 'unresolved' };
}

/** Evaluates a registered expression and refuses unresolved ingredient quantities. */
export function evaluateBlueprintNumericExpression(
  session: BlueprintParameterSession,
  expression: BlueprintNumericExpression,
  bindingsValue: readonly BlueprintParameterBinding[] = [],
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): number {
  const result = evaluateBlueprintNumericExpressionResult(
    session,
    expression,
    bindingsValue,
    undefined,
    signalPropertyFor,
  );
  if (result.status === 'unresolved') {
    fail(
      'CP1002',
      '$.expression',
      'numeric expression contains an unresolved recipe ingredient amount.',
    );
  }
  return result.value;
}

registerBlueprintNumericExpressionAdapter({
  isRegistered: isRegisteredBlueprintNumericExpression,
  inspect: inspectBlueprintNumericExpression,
  evaluate: (session, expression, bindings) =>
    evaluateBlueprintNumericExpression(session, expression, bindings),
  evaluateResult: (session, expression, bindings, ingredientAmountFor, signalPropertyFor) =>
    evaluateBlueprintNumericExpressionResult(
      session,
      expression,
      bindings,
      ingredientAmountFor,
      signalPropertyFor,
    ),
});
