import { constantConfigurationLimits } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';
import type {
  BlueprintNumericExpression,
  BlueprintNumericParameterExpression,
  BlueprintNumericSignalPropertyResolver,
} from '../../compiler/src/blueprint-numeric-expression.js';
import {
  evaluateRegisteredBlueprintNumericExpressionResult,
  inspectRegisteredBlueprintNumericExpression,
} from '../../compiler/src/blueprint-numeric-expression-bridge.js';
import type { BlueprintParameterBinding } from '../../compiler/src/blueprint-parameter-validation.js';
import {
  BlueprintParameterError,
  inspectBlueprintParameterHandle,
  type BlueprintNumberParameterHandle,
  type BlueprintSignalParameterHandle,
  type BlueprintParameterSession,
} from '../../compiler/src/blueprint-parameters.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type RegisteredBlueprintRecipeIngredientReference,
} from '../../compiler/src/blueprint-recipe-ingredient-reference.js';

export interface MeasuredNativeNumericFormula {
  readonly expression: BlueprintNumericExpression;
  readonly dependencies: readonly BlueprintNumberParameterHandle[];
  readonly defaultValue: number;
  readonly key: string;
  readonly renderedBytes: number;
  readonly path: string;
  readonly source?: SourceSpan;
}

export interface NativeNumericFormulaRenderer {
  measure(expression: unknown, path: string): MeasuredNativeNumericFormula;
  renderUnique(formulas: readonly MeasuredNativeNumericFormula[]): ReadonlyMap<string, string>;
}

interface NodeMeasure {
  readonly key: number;
  readonly renderedBytes: number;
}

const int32Min = -2147483648;
const int32Max = 2147483647;
const textEncoder = new TextEncoder();

function fail(path: string, message: string, source?: SourceSpan): never {
  throw new BlueprintParameterError('CP1002', path, message, source);
}

function saturatingAdd(left: number, right: number): number {
  const limit = constantConfigurationLimits.maxBytes;
  return right > limit - left ? limit + 1 : left + right;
}

function int32(value: number): boolean {
  return Number.isInteger(value) && value >= int32Min && value <= int32Max;
}

function nativeNumericLiteralText(value: number, path: string, source?: SourceSpan): string {
  if (!Number.isFinite(value)) {
    fail(path, 'native numeric formula literals must be finite numbers.', source);
  }
  const normalized = Object.is(value, -0) ? 0 : value;
  const text = String(normalized).replace(/e\+/, 'e');
  const roundTrip = Number(text);
  if (!Number.isFinite(roundTrip) || roundTrip !== normalized) {
    fail(
      path,
      'native numeric formula literals must round-trip through finite decimal text.',
      source,
    );
  }
  return text;
}

export function createNativeNumericFormulaRenderer(
  session: BlueprintParameterSession,
  variableFor: (parameter: BlueprintNumberParameterHandle) => string | undefined,
  defaultBindings: readonly BlueprintParameterBinding[] = [],
  ingredientVariableFor?: (
    reference: RegisteredBlueprintRecipeIngredientReference,
  ) => string | undefined,
  expressionOriginalFor?: (expression: BlueprintNumericExpression) => number | undefined,
  signalPropertyVariableFor?: (parameter: BlueprintSignalParameterHandle) => string | undefined,
  signalPropertyFor?: BlueprintNumericSignalPropertyResolver,
): NativeNumericFormulaRenderer {
  const canonicalNodes = new Map<string, number>();
  const ingredientRootOrdinals = new Map<BlueprintSignalParameterHandle, number>();
  const signalPropertyRootOrdinals = new Map<BlueprintSignalParameterHandle, number>();
  const defaultBindingsByHandle = new Map(
    defaultBindings.map(({ parameter, value }) => [parameter, { parameter, value }] as const),
  );

  function intern(key: string): number {
    const existing = canonicalNodes.get(key);
    if (existing !== undefined) return existing;
    const next = canonicalNodes.size + 1;
    canonicalNodes.set(key, next);
    return next;
  }

  function resolveVariable(
    node: BlueprintNumericParameterExpression,
    path: string,
    source?: SourceSpan,
  ): string {
    const variable = variableFor(node.parameter);
    if (variable === undefined || !/^[A-Za-z][A-Za-z0-9_]*$/.test(variable)) {
      fail(path, 'native numeric formulas require an explicit valid variable name.', source);
    }
    return variable;
  }

  function render(
    expression: BlueprintNumericExpression,
    path: string,
    source?: SourceSpan,
  ): string {
    switch (expression.kind) {
      case 'literal':
        return nativeNumericLiteralText(expression.value, path, source);
      case 'parameter':
        return resolveVariable(expression, path, source);
      case 'ingredient-amount': {
        const registration = inspectBlueprintRecipeIngredientReference(expression.reference);
        if (
          registration === undefined ||
          registration.session !== session ||
          registration.slot !== 'amount'
        ) {
          fail(path, 'native formula ingredient amount is not an authentic owned leaf.', source);
        }
        const variable = ingredientVariableFor?.(registration);
        if (variable === undefined || !/^p[0-9]+_i[1-9][0-9]*$/.test(variable)) {
          fail(
            path,
            'native formula ingredient amount has no allocated pN_iK variable.',
            registration.source,
          );
        }
        return variable;
      }
      case 'signal-property': {
        const parameter = inspectBlueprintParameterHandle(
          expression.parameter,
          `${path}.parameter`,
        );
        if (parameter.kind !== 'signal') {
          fail(path, 'native formula stack-size leaf has no owning Signal parameter.', source);
        }
        const variable = signalPropertyVariableFor?.(expression.parameter);
        if (variable === undefined || !/^p[0-9]+_s$/.test(variable)) {
          fail(path, 'native formula stack-size leaf has no allocated pN_s variable.', source);
        }
        return variable;
      }
      case 'negate':
        return `(-${render(expression.operand, path, source)})`;
      case 'binary': {
        if (expression.operator === 'power') {
          return `((${render(expression.left, path, source)}) ^ (${render(expression.right, path, source)}))`;
        }
        const operator = {
          add: '+',
          subtract: '-',
          multiply: '*',
          divide: '/',
        }[expression.operator];
        return `(${render(expression.left, path, source)} ${operator} ${render(expression.right, path, source)})`;
      }
      case 'call':
        return `${expression.function}(${expression.arguments
          .map((argument) => render(argument, path, source))
          .join(', ')})`;
    }
  }

  return Object.freeze({
    measure(expressionValue: unknown, path: string): MeasuredNativeNumericFormula {
      let inspection;
      try {
        inspection = inspectRegisteredBlueprintNumericExpression(session, expressionValue, path);
      } catch (error) {
        if (error instanceof BlueprintParameterError) {
          fail(
            path,
            'native numeric formulas require a registered expression owned by this compilation.',
            error.span,
          );
        }
        throw error;
      }
      if (
        expressionValue === null ||
        typeof expressionValue !== 'object' ||
        !('kind' in expressionValue)
      ) {
        fail(
          path,
          'native numeric formula root is not a registered expression.',
          inspection.source,
        );
      }
      const expression = expressionValue as BlueprintNumericExpression;
      const measuredNodes = new WeakMap<object, NodeMeasure>();
      const measureNode = (node: BlueprintNumericExpression): NodeMeasure => {
        const cached = measuredNodes.get(node);
        if (cached !== undefined) return cached;
        let nodeMeasure: NodeMeasure;
        switch (node.kind) {
          case 'literal': {
            const text = nativeNumericLiteralText(node.value, path, inspection.source);
            nodeMeasure = {
              key: intern(JSON.stringify(['literal', text])),
              renderedBytes: text.length,
            };
            break;
          }
          case 'parameter': {
            const variable = resolveVariable(node, path, inspection.source);
            nodeMeasure = {
              key: intern(JSON.stringify(['parameter', variable])),
              renderedBytes: textEncoder.encode(variable).byteLength,
            };
            break;
          }
          case 'ingredient-amount': {
            const registration = inspectBlueprintRecipeIngredientReference(node.reference);
            if (
              registration === undefined ||
              registration.session !== session ||
              registration.slot !== 'amount'
            ) {
              fail(
                path,
                'native formula ingredient amount is not an authentic owned leaf.',
                inspection.source,
              );
            }
            let rootOrdinal = ingredientRootOrdinals.get(registration.parameter);
            if (rootOrdinal === undefined) {
              rootOrdinal = ingredientRootOrdinals.size + 1;
              ingredientRootOrdinals.set(registration.parameter, rootOrdinal);
            }
            const key = intern(
              JSON.stringify(['ingredient-amount', rootOrdinal, registration.index]),
            );
            nodeMeasure = {
              key,
              renderedBytes: 4 + String(registration.index + 1).length,
            };
            break;
          }
          case 'signal-property': {
            const parameter = inspectBlueprintParameterHandle(node.parameter, `${path}.parameter`);
            if (parameter.kind !== 'signal') {
              fail(
                path,
                'native formula stack-size leaf has no owning Signal parameter.',
                inspection.source,
              );
            }
            let rootOrdinal = signalPropertyRootOrdinals.get(node.parameter);
            if (rootOrdinal === undefined) {
              rootOrdinal = signalPropertyRootOrdinals.size + 1;
              signalPropertyRootOrdinals.set(node.parameter, rootOrdinal);
            }
            nodeMeasure = {
              key: intern(JSON.stringify(['signal-property', rootOrdinal, node.property])),
              renderedBytes: 4,
            };
            break;
          }
          case 'negate': {
            const operand = measureNode(node.operand);
            nodeMeasure = {
              key: intern(JSON.stringify(['negate', operand.key])),
              renderedBytes: saturatingAdd(operand.renderedBytes, 3),
            };
            break;
          }
          case 'binary': {
            const left = measureNode(node.left);
            const right = measureNode(node.right);
            const renderingOverhead = node.operator === 'power' ? 9 : 5;
            nodeMeasure = {
              key: intern(JSON.stringify(['binary', node.operator, left.key, right.key])),
              renderedBytes: saturatingAdd(
                saturatingAdd(left.renderedBytes, right.renderedBytes),
                renderingOverhead,
              ),
            };
            break;
          }
          case 'call': {
            const argumentsMeasure = node.arguments.map(measureNode);
            const key = intern(
              JSON.stringify([
                'call',
                node.function,
                argumentsMeasure.map(({ key: childKey }) => childKey),
              ]),
            );
            let renderedBytes = node.function.length + 2;
            for (const argumentMeasure of argumentsMeasure) {
              renderedBytes = saturatingAdd(renderedBytes, argumentMeasure.renderedBytes);
            }
            renderedBytes = saturatingAdd(renderedBytes, 2 * (node.arguments.length - 1));
            nodeMeasure = { key, renderedBytes };
            break;
          }
        }
        measuredNodes.set(node, nodeMeasure);
        return nodeMeasure;
      };
      const root = measureNode(expression);
      if (root.renderedBytes > constantConfigurationLimits.maxBytes) {
        fail(path, 'rendered native numeric formula exceeds the byte limit.', inspection.source);
      }
      let defaultValue: number;
      if (
        inspection.ingredientDependencies.length > 0 ||
        inspection.signalPropertyDependencies.length > 0
      ) {
        const original = expressionOriginalFor?.(expression);
        if (original === undefined) {
          fail(
            path,
            'native formula with ingredient amounts or Signal properties has no allocated final original.',
            inspection.source,
          );
        }
        defaultValue = original;
      } else {
        try {
          const expressionBindings = inspection.dependencies.flatMap((parameter) => {
            const binding = defaultBindingsByHandle.get(parameter);
            return binding === undefined ? [] : [binding];
          });
          const evaluated = evaluateRegisteredBlueprintNumericExpressionResult(
            session,
            expression,
            expressionBindings,
            undefined,
            signalPropertyFor,
          );
          if (evaluated.status === 'resolved') {
            defaultValue = evaluated.value;
          } else {
            const original = expressionOriginalFor?.(expression);
            if (original === undefined) {
              fail(
                path,
                'unresolved native numeric formula has no allocated final original.',
                inspection.source,
              );
            }
            defaultValue = original;
          }
        } catch (error) {
          if (error instanceof BlueprintParameterError) {
            fail(
              path,
              'native numeric formula default could not be evaluated from owned defaults.',
              error.span ?? inspection.source,
            );
          }
          throw error;
        }
      }
      if (!int32(defaultValue)) {
        fail(
          path,
          'native numeric formula defaults must evaluate to signed int32 integers.',
          inspection.source,
        );
      }
      const normalizedDefault = Object.is(defaultValue, -0) ? 0 : defaultValue;
      return Object.freeze({
        expression,
        dependencies: inspection.dependencies,
        defaultValue: normalizedDefault,
        key: `${normalizedDefault}:${root.key}`,
        renderedBytes: root.renderedBytes,
        path,
        ...(inspection.source ? { source: inspection.source } : {}),
      });
    },
    renderUnique(formulas: readonly MeasuredNativeNumericFormula[]): ReadonlyMap<string, string> {
      const unique = new Map<string, MeasuredNativeNumericFormula>();
      let totalBytes = 0;
      for (const formula of formulas) {
        if (unique.has(formula.key)) continue;
        if (formula.renderedBytes > constantConfigurationLimits.maxBytes - totalBytes) {
          fail(
            formula.path,
            'generated native numeric formula texts exceed the aggregate byte limit.',
            formula.source,
          );
        }
        totalBytes += formula.renderedBytes;
        unique.set(formula.key, formula);
      }
      const rendered = new Map<string, string>();
      for (const [key, formula] of unique) {
        const text = render(formula.expression, formula.path, formula.source);
        if (text.length !== formula.renderedBytes) {
          fail(
            formula.path,
            'native numeric formula rendering length changed after preflight.',
            formula.source,
          );
        }
        rendered.set(key, text);
      }
      return rendered;
    },
  });
}
