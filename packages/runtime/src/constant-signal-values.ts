import { circuitConstant, parseSignalRef, type SignalId } from '@comblang/factorio';

import type { SignalValue } from './elaboration-values.js';
import type {
  BlueprintNumberParameterHandle,
  BlueprintSignalParameterHandle,
} from '../../compiler/src/blueprint-parameters.js';
import type { BlueprintNumericExpression } from '../../compiler/src/blueprint-numeric-expression.js';
import {
  inspectBlueprintRecipeIngredientReference,
  type BlueprintRecipeIngredientReference,
} from '../../compiler/src/blueprint-recipe-ingredient-reference.js';
import type { ParameterSignalValue } from './elaboration-values.js';
import type { RecipeIngredientSignalCountValue } from './elaboration-values.js';

const MAX_SOURCE_DEPTH = 32;

export interface SignalCountEntry {
  readonly signal: SignalId;
  readonly value: number;
  readonly sourcePath: string;
  readonly ordinal: number;
}

export interface ParameterSignalCountEntry {
  readonly signal: SignalId | BlueprintSignalParameterHandle | BlueprintRecipeIngredientReference;
  readonly value:
    | number
    | BlueprintNumberParameterHandle
    | BlueprintNumericExpression
    | BlueprintRecipeIngredientReference;
  readonly sourcePath: string;
  readonly ordinal: number;
  readonly symbolic: true;
  readonly recipeIngredient?: true;
  readonly source?: import('@comblang/shared').SourceSpan;
}

export interface SignalValueSourceContext {
  isSignal(value: unknown): value is SignalId;
  isSignalValue(value: unknown): value is SignalValue;
}

export interface ParameterizedSignalValueSourceContext extends SignalValueSourceContext {
  isParameterSignalValue(value: unknown): value is ParameterSignalValue;
  normalizeParameterSignalValue(
    value: ParameterSignalValue,
    path: string,
  ): Omit<ParameterSignalCountEntry, 'sourcePath' | 'ordinal' | 'symbolic'>;
  isRecipeIngredientSignalCountValue(value: unknown): value is RecipeIngredientSignalCountValue;
  normalizeRecipeIngredientSignalCountValue(
    value: RecipeIngredientSignalCountValue,
    path: string,
  ): Omit<ParameterSignalCountEntry, 'sourcePath' | 'ordinal' | 'symbolic'>;
}

export class SignalValueSourceError extends TypeError {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(`${path}: ${message}`);
    this.name = 'SignalValueSourceError';
  }
}

function fail(path: string, message: string): never {
  throw new SignalValueSourceError(path, message);
}

function count(value: unknown, path: string): number {
  if (typeof value !== 'number') fail(path, 'expected a finite safe-integer signal count.');
  try {
    return circuitConstant(value);
  } catch (error) {
    fail(path, error instanceof Error ? error.message : String(error));
  }
}

function signalKey(value: unknown, path: string, context: SignalValueSourceContext): SignalId {
  if (context.isSignal(value)) return value;
  if (typeof value !== 'string') fail(path, 'expected a Signal or string signal key.');
  try {
    return parseSignalRef(value);
  } catch (error) {
    fail(path, error instanceof Error ? error.message : String(error));
  }
}

/** Normalizes one trusted signal key for source configuration slots. */
export function normalizeSignalValueKey(
  value: unknown,
  context: SignalValueSourceContext,
  path: string,
): SignalId {
  return signalKey(value, path, context);
}

/** Applies the shared circuit-constant conversion to one literal source count. */
export function normalizeSignalCountValue(value: unknown, path: string): number {
  return count(value, path);
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertDataArray(value: unknown, path: string): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail(path, 'expected a plain array.');
  }
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
    fail(`${path}.length`, 'array length must be a non-negative safe integer.');
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string')
      fail(`${path}[${String(key)}]`, 'enumerable symbol keys are not supported.');
    if (key === 'length') continue;
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length) {
      fail(`${path}.${key}`, 'unknown array field.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      fail(`${path}[${key}]`, 'accessors are not supported.');
    }
  }
  for (let index = 0; index < length; index += 1) {
    if (Object.getOwnPropertyDescriptor(value, String(index)) === undefined) {
      fail(`${path}[${index}]`, 'array holes are not supported.');
    }
  }
}

function dataObjectKeys(value: object, path: string): readonly string[] {
  const keys: string[] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string')
      fail(`${path}[${String(key)}]`, 'enumerable symbol keys are not supported.');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      fail(`${path}.${key}`, 'accessors are not supported.');
    }
    if (descriptor.enumerable) keys.push(key);
  }
  return keys;
}

/** Normalizes CC source values without sorting, merging, or dropping zero rows. */
export function normalizeSignalValueSources(
  sources: readonly unknown[],
  context: ParameterizedSignalValueSourceContext,
  sourcePath?: string,
): readonly (SignalCountEntry | ParameterSignalCountEntry)[];
export function normalizeSignalValueSources(
  sources: readonly unknown[],
  context: SignalValueSourceContext,
  sourcePath?: string,
): readonly SignalCountEntry[];
export function normalizeSignalValueSources(
  sources: readonly unknown[],
  context: SignalValueSourceContext | ParameterizedSignalValueSourceContext,
  sourcePath = 'args',
): readonly (SignalCountEntry | ParameterSignalCountEntry)[] {
  const entries: (SignalCountEntry | ParameterSignalCountEntry)[] = [];
  const active = new Set<object>();

  const append = (signal: SignalId, value: unknown, sourcePath: string) => {
    entries.push(
      Object.freeze({
        signal,
        value: count(value, `${sourcePath}.value`),
        sourcePath,
        ordinal: entries.length,
      }),
    );
  };

  const appendNormalized = (signal: SignalId, value: number, sourcePath: string) => {
    entries.push(
      Object.freeze({
        signal,
        value,
        sourcePath,
        ordinal: entries.length,
      }),
    );
  };

  const containsWeightedRow = (
    value: unknown,
    path: string,
    depth: number,
    seen: Set<object>,
  ): boolean => {
    if (depth > MAX_SOURCE_DEPTH) return true;
    if (
      context.isSignalValue(value) ||
      ('isParameterSignalValue' in context && context.isParameterSignalValue(value)) ||
      ('isRecipeIngredientSignalCountValue' in context &&
        context.isRecipeIngredientSignalCountValue(value))
    ) {
      return true;
    }
    if (inspectBlueprintRecipeIngredientReference(value) !== undefined) return false;
    if (Array.isArray(value)) {
      assertDataArray(value, path);
      if (seen.has(value)) return false;
      seen.add(value);
      const found = value.some((item, index) =>
        containsWeightedRow(item, `${path}[${index}]`, depth + 1, seen),
      );
      seen.delete(value);
      return found;
    }
    if (typeof value !== 'object' || value === null || !isPlainObject(value)) return false;
    const keys = dataObjectKeys(value, path);
    if (seen.has(value)) return false;
    seen.add(value);
    const found = keys.some((key) =>
      containsWeightedRow(
        (value as Record<string, unknown>)[key],
        `${path}.object[${JSON.stringify(key)}]`,
        depth + 1,
        seen,
      ),
    );
    seen.delete(value);
    return found;
  };

  const visit = (value: unknown, path: string, depth: number): void => {
    if (depth > MAX_SOURCE_DEPTH) fail(path, `source nesting exceeds ${MAX_SOURCE_DEPTH} levels.`);
    if (context.isSignalValue(value)) {
      // SignalValue is created only by the numericCount * Signal operator, which
      // already performs the shared constant-boundary conversion at its narrower
      // source span. Do not normalize it a second time here.
      appendNormalized(value.signal, value.value, path);
      return;
    }
    if ('isParameterSignalValue' in context && context.isParameterSignalValue(value)) {
      try {
        const normalized = context.normalizeParameterSignalValue(value, path);
        entries.push(
          Object.freeze({
            ...normalized,
            sourcePath: path,
            ordinal: entries.length,
            symbolic: true,
          }),
        );
      } catch (error) {
        if (error instanceof SignalValueSourceError) throw error;
        fail(path, error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (
      'isRecipeIngredientSignalCountValue' in context &&
      context.isRecipeIngredientSignalCountValue(value)
    ) {
      try {
        const normalized = context.normalizeRecipeIngredientSignalCountValue(value, path);
        entries.push(
          Object.freeze({
            ...normalized,
            sourcePath: path,
            ordinal: entries.length,
            symbolic: true,
            recipeIngredient: true,
          }),
        );
      } catch (error) {
        if (error instanceof SignalValueSourceError) throw error;
        fail(path, error instanceof Error ? error.message : 'Invalid ingredient Signal count.');
      }
      return;
    }
    if (Array.isArray(value)) {
      assertDataArray(value, path);
      const tupleCandidate =
        value.length === 2 && (context.isSignal(value[0]) || typeof value[0] === 'string');
      if (tupleCandidate) {
        append(signalKey(value[0], `${path}[0]`, context), value[1], path);
        return;
      }
      if (active.has(value)) fail(path, 'cyclic signal-value source.');
      active.add(value);
      try {
        value.forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
      } finally {
        active.delete(value);
      }
      return;
    }
    if (value instanceof Map) {
      let index = 0;
      for (const [key, item] of value) {
        const entryPath = `${path}.map[${index}]`;
        append(signalKey(key, `${entryPath}.key`, context), item, entryPath);
        index += 1;
      }
      return;
    }
    if (typeof value === 'object' && value !== null && isPlainObject(value)) {
      const keys = dataObjectKeys(value, path);
      const hasNestedRows = keys.some((key) =>
        containsWeightedRow(
          (value as Record<string, unknown>)[key],
          `${path}.object[${JSON.stringify(key)}]`,
          depth + 1,
          new Set([value]),
        ),
      );
      if (hasNestedRows) {
        if (active.has(value)) fail(path, 'cyclic signal-value source.');
        active.add(value);
        try {
          for (const key of keys) {
            visit(
              (value as Record<string, unknown>)[key],
              `${path}.object[${JSON.stringify(key)}]`,
              depth + 1,
            );
          }
        } finally {
          active.delete(value);
        }
      } else {
        for (const key of keys) {
          const entryPath = `${path}.object[${JSON.stringify(key)}]`;
          append(
            signalKey(key, `${entryPath}.key`, context),
            (value as Record<string, unknown>)[key],
            entryPath,
          );
        }
      }
      return;
    }
    fail(path, 'expected a typed signal count, tuple, array, Map, or plain object.');
  };

  sources.forEach((source, index) => visit(source, `${sourcePath}[${index}]`, 0));
  return Object.freeze(entries);
}
