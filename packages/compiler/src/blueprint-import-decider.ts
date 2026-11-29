import {
  constantConfigurationLimits,
  Signal,
  signalTypes,
  type SignalType,
} from '@comblang/factorio';
import {
  LosslessJsonArray,
  LosslessJsonNumber,
  LosslessJsonObject,
  type LosslessJsonValue,
} from '@comblang/blueprint/document';
import type { NetworkId } from '@comblang/shared';

import type {
  Comparator,
  DeciderProducerConfig,
  LogicalConditionLeft,
  LogicalConditionRight,
  LogicalDeciderCondition,
  LogicalDeciderOutput,
  LogicalDeciderOutputSignal,
  LogicalNetworkRef,
  Quantifier,
} from './ir.js';

export interface DecodeBlueprintDeciderControlBehaviorOptions {
  readonly path?: string;
  readonly signal?: AbortSignal;
}

export interface BlueprintDeciderImportDiagnostic {
  readonly category: 'unsupported-decider-configuration';
  readonly message: string;
  readonly path: string;
}

export type BlueprintDeciderImportResult =
  | {
      readonly state: 'complete';
      readonly configuration: DeciderProducerConfig;
      readonly diagnostics: readonly [];
    }
  | {
      readonly state: 'blocked';
      readonly configuration: undefined;
      readonly diagnostics: readonly [BlueprintDeciderImportDiagnostic];
    };

export interface BlueprintDeciderInputNetworks {
  readonly red?: NetworkId;
  readonly green?: NetworkId;
}

/** @internal Explicit per-call limits for host-side ordered-row validation. */
export interface BlueprintDeciderOrderedBudgets {
  readonly maxConditionRows: number;
  readonly maxOutputRows: number;
  readonly maxWorkUnits: number;
  readonly maxRetainedBytes: number;
}

/** Explicit bounded budget shared by large blueprint imports and project assets. */
export const blueprintDeciderAssetOrderedBudgets: BlueprintDeciderOrderedBudgets = Object.freeze({
  maxConditionRows: 200_000,
  maxOutputRows: 2_000,
  maxWorkUnits: 100_000_000,
  maxRetainedBytes: 256 * 1024 * 1024,
});

/** @internal Options for validating a native Decider without building its logical tree. */
export interface DecodeBlueprintDeciderOrderedOptions {
  readonly path?: string;
  readonly signal?: AbortSignal;
  readonly budgets: BlueprintDeciderOrderedBudgets;
}

/** @internal One normalized comparison row with its native OR-group boundary. */
export interface BlueprintDeciderOrderedCondition {
  readonly startsGroup: boolean;
  readonly comparison: Extract<LogicalDeciderCondition, { kind: 'compare' }>;
}

/** @internal Lossless source slices are shared by reference for exact verification. */
export interface BlueprintDeciderOrderedSource {
  readonly conditions: LosslessJsonArray;
  readonly outputs: LosslessJsonArray;
  readonly elseOutputs?: LosslessJsonArray;
}

/** @internal Bounded host representation; not yet a simulator or DSL configuration. */
export interface BlueprintDeciderOrderedConfiguration {
  readonly conditions: readonly BlueprintDeciderOrderedCondition[];
  readonly outputs: readonly LogicalDeciderOutput[];
  readonly elseOutputs: readonly LogicalDeciderOutput[];
  readonly elseOutputsPresent: boolean;
  readonly source: BlueprintDeciderOrderedSource;
  /** Deterministic accounting estimate for newly retained normalized data. */
  readonly retainedBytes: number;
  readonly workUnits: number;
}

/** Checks one physical input Network against the flat, validated native rows. */
export function blueprintDeciderOrderedUsesNetwork(
  ordered: BlueprintDeciderOrderedConfiguration,
  network: NetworkId,
): boolean {
  const uses = (reference: LogicalNetworkRef): boolean =>
    reference.refKind === 'single'
      ? reference.network === network
      : reference.networks[0] === network || reference.networks[1] === network;
  for (const { comparison } of ordered.conditions) {
    if (uses(comparison.left)) return true;
    if (comparison.right.kind !== 'constant' && uses(comparison.right)) return true;
  }
  for (const output of [...ordered.outputs, ...ordered.elseOutputs]) {
    if (output.input !== undefined && uses(output.input)) return true;
  }
  return false;
}

/** @internal Result for bounded host validation of native condition rows. */
export type BlueprintDeciderOrderedImportResult =
  | {
      readonly state: 'complete';
      readonly ordered: BlueprintDeciderOrderedConfiguration;
      readonly diagnostics: readonly [];
    }
  | {
      readonly state: 'blocked';
      readonly ordered: undefined;
      readonly diagnostics: readonly [BlueprintDeciderImportDiagnostic];
    };

interface ResolvedOptions {
  readonly path: string;
  readonly signal: AbortSignal | undefined;
}

interface ResolvedOrderedOptions extends ResolvedOptions {
  readonly budgets: BlueprintDeciderOrderedBudgets;
}

interface ResolvedNetworks {
  readonly red?: NetworkId;
  readonly green?: NetworkId;
}

interface StringByteBudget {
  bytes: number;
  maxBytes: number;
  ordered: OrderedBudgetState | undefined;
}

interface OrderedBudgetState {
  readonly maxWorkUnits: number;
  readonly maxRetainedBytes: number;
  workUnits: number;
  retainedBytes: number;
  path: string;
}

class OrderedBudgetExceeded extends Error {
  readonly path: string;

  constructor(message: string, path: string) {
    super(message);
    this.name = 'OrderedBudgetExceeded';
    this.path = path;
  }
}

type DecodedSignal =
  | { readonly kind: 'signal'; readonly signal: ReturnType<typeof Signal> }
  | { readonly kind: 'wildcard'; readonly value: Quantifier };

const maxConditionRows = 1024;
const maxOutputRows = 1024;

const comparatorFromNative: Readonly<Record<string, Comparator>> = Object.freeze({
  '>': '>',
  '<': '<',
  '=': '=',
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
});

const quantifierFromWildcard: Readonly<Record<string, Quantifier>> = Object.freeze({
  'signal-each': 'each',
  'signal-anything': 'anything',
  'signal-everything': 'everything',
});

function resolveOptions(
  options: DecodeBlueprintDeciderControlBehaviorOptions | undefined,
): ResolvedOptions {
  if (options === undefined) return { path: '$', signal: undefined };
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
  ) {
    throw new TypeError('Blueprint Decider decoder options must be a plain object.');
  }
  let path = '$';
  let signal: AbortSignal | undefined;
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || (key !== 'path' && key !== 'signal')) {
      throw new TypeError(`Unknown blueprint Decider decoder option: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Blueprint Decider decoder option ${key} must be a data property.`);
    }
    if (key === 'path') {
      if (descriptor.value !== undefined && typeof descriptor.value !== 'string') {
        throw new TypeError('Blueprint Decider decoder path must be a string.');
      }
      if (typeof descriptor.value === 'string') path = descriptor.value;
    } else if (descriptor.value !== undefined) {
      const candidate: unknown = descriptor.value;
      if (
        typeof candidate !== 'object' ||
        candidate === null ||
        typeof (candidate as AbortSignal).aborted !== 'boolean'
      ) {
        throw new TypeError('Blueprint Decider decoder signal must be an AbortSignal.');
      }
      signal = candidate as AbortSignal;
    }
  }
  return { path, signal };
}

function resolveOrderedBudgets(value: unknown): BlueprintDeciderOrderedBudgets {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError('Blueprint Decider ordered budgets must be a plain object.');
  }
  const values: Partial<Record<keyof BlueprintDeciderOrderedBudgets, number>> = {};
  const allowed = new Set<keyof BlueprintDeciderOrderedBudgets>([
    'maxConditionRows',
    'maxOutputRows',
    'maxWorkUnits',
    'maxRetainedBytes',
  ]);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key as keyof BlueprintDeciderOrderedBudgets)) {
      throw new TypeError(`Unknown Blueprint Decider ordered budget: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Blueprint Decider ordered budget ${key} must be a data property.`);
    }
    if (
      typeof descriptor.value !== 'number' ||
      !Number.isSafeInteger(descriptor.value) ||
      descriptor.value <= 0
    ) {
      throw new RangeError(
        `Blueprint Decider ordered budget ${key} must be a positive safe integer.`,
      );
    }
    values[key as keyof BlueprintDeciderOrderedBudgets] = descriptor.value;
  }
  for (const key of allowed) {
    if (values[key] === undefined) {
      throw new TypeError(`Blueprint Decider ordered budget ${key} is required.`);
    }
  }
  return Object.freeze(values) as BlueprintDeciderOrderedBudgets;
}

function resolveOrderedOptions(
  options: DecodeBlueprintDeciderOrderedOptions,
): ResolvedOrderedOptions {
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
  ) {
    throw new TypeError('Blueprint Decider ordered decoder options must be a plain object.');
  }
  let path = '$';
  let signal: AbortSignal | undefined;
  let budgets: BlueprintDeciderOrderedBudgets | undefined;
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || (key !== 'path' && key !== 'signal' && key !== 'budgets')) {
      throw new TypeError(`Unknown Blueprint Decider ordered decoder option: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(
        `Blueprint Decider ordered decoder option ${key} must be a data property.`,
      );
    }
    if (key === 'path') {
      if (descriptor.value !== undefined && typeof descriptor.value !== 'string') {
        throw new TypeError('Blueprint Decider ordered decoder path must be a string.');
      }
      if (typeof descriptor.value === 'string') path = descriptor.value;
    } else if (key === 'signal') {
      if (descriptor.value !== undefined) {
        const candidate: unknown = descriptor.value;
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          typeof (candidate as AbortSignal).aborted !== 'boolean'
        ) {
          throw new TypeError('Blueprint Decider ordered decoder signal must be an AbortSignal.');
        }
        signal = candidate as AbortSignal;
      }
    } else {
      budgets = resolveOrderedBudgets(descriptor.value);
    }
  }
  if (budgets === undefined) {
    throw new TypeError('Blueprint Decider ordered decoder requires explicit budgets.');
  }
  return { path, signal, budgets };
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const error = new Error('Blueprint Decider decoding was cancelled.');
  error.name = 'AbortError';
  throw error;
}

function resolveNetworks(
  inputNetworks: BlueprintDeciderInputNetworks,
  signal: AbortSignal | undefined,
): ResolvedNetworks {
  if (
    typeof inputNetworks !== 'object' ||
    inputNetworks === null ||
    Array.isArray(inputNetworks) ||
    (Object.getPrototypeOf(inputNetworks) !== Object.prototype &&
      Object.getPrototypeOf(inputNetworks) !== null)
  ) {
    throw new TypeError('Blueprint Decider input networks must be a plain object.');
  }
  const networks: { red?: NetworkId; green?: NetworkId } = {};
  for (const key of Reflect.ownKeys(inputNetworks)) {
    checkAborted(signal);
    if (typeof key !== 'string' || (key !== 'red' && key !== 'green')) {
      throw new TypeError(`Unknown blueprint Decider input network: ${String(key)}.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(inputNetworks, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`Blueprint Decider input network ${key} must be a data property.`);
    }
    if (typeof descriptor.value !== 'string' || descriptor.value.length === 0) {
      throw new TypeError(`Blueprint Decider input network ${key} must be a non-empty ID.`);
    }
    networks[key] = descriptor.value as NetworkId;
  }
  if (
    networks.red !== undefined &&
    networks.green !== undefined &&
    networks.red === networks.green
  ) {
    throw new TypeError('Blueprint Decider red and green input Network IDs must be distinct.');
  }
  return networks;
}

function diagnostic(message: string, path: string): BlueprintDeciderImportDiagnostic {
  return Object.freeze({ category: 'unsupported-decider-configuration', message, path });
}

function blocked(message: string, path: string): BlueprintDeciderImportResult {
  const diagnostics: readonly [BlueprintDeciderImportDiagnostic] = Object.freeze([
    diagnostic(message, path),
  ]);
  return Object.freeze({ state: 'blocked', configuration: undefined, diagnostics });
}

function complete(configuration: DeciderProducerConfig): BlueprintDeciderImportResult {
  const diagnostics: readonly [] = Object.freeze([]);
  return Object.freeze({ state: 'complete', configuration, diagnostics });
}

function orderedBlocked(message: string, path: string): BlueprintDeciderOrderedImportResult {
  const diagnostics: readonly [BlueprintDeciderImportDiagnostic] = Object.freeze([
    diagnostic(message, path),
  ]);
  return Object.freeze({ state: 'blocked', ordered: undefined, diagnostics });
}

function orderedBlockedFrom(
  result: BlueprintDeciderImportResult,
): BlueprintDeciderOrderedImportResult {
  const entry = result.diagnostics[0];
  if (entry === undefined) throw new TypeError('A complete Decider result cannot be blocked.');
  const diagnostics: readonly [BlueprintDeciderImportDiagnostic] = Object.freeze([entry]);
  return Object.freeze({
    state: 'blocked',
    ordered: undefined,
    diagnostics,
  });
}

function chargeWork(budget: StringByteBudget, units: number, path: string): void {
  const ordered = budget.ordered;
  if (ordered === undefined) return;
  ordered.path = path;
  ordered.workUnits += units;
  if (ordered.workUnits > ordered.maxWorkUnits) {
    throw new OrderedBudgetExceeded(
      `Ordered Decider validation exceeds the work limit of ${ordered.maxWorkUnits} units.`,
      path,
    );
  }
}

function chargeRetainedBytes(budget: StringByteBudget, bytes: number, path: string): void {
  const ordered = budget.ordered;
  if (ordered === undefined) return;
  ordered.path = path;
  ordered.retainedBytes += bytes;
  if (ordered.retainedBytes > ordered.maxRetainedBytes) {
    throw new OrderedBudgetExceeded(
      `Ordered Decider representation exceeds the retained-size limit of ${ordered.maxRetainedBytes} bytes.`,
      path,
    );
  }
}

function chargeStructure(budget: StringByteBudget, bytes: number, path: string): void {
  chargeWork(budget, 1, path);
  chargeRetainedBytes(budget, bytes, path);
}

function isObjectNode(value: LosslessJsonValue | undefined): value is LosslessJsonObject {
  return (
    value instanceof LosslessJsonObject &&
    Object.getPrototypeOf(value) === LosslessJsonObject.prototype
  );
}

function isArrayNode(value: LosslessJsonValue | undefined): value is LosslessJsonArray {
  return (
    value instanceof LosslessJsonArray &&
    Object.getPrototypeOf(value) === LosslessJsonArray.prototype
  );
}

const identifierKeyPattern = /^[A-Za-z_$][\w$]*(?![\s\S])/;

function pathForKey(path: string, key: string): string {
  return identifierKeyPattern.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function unknownField(
  value: LosslessJsonObject,
  allowed: readonly string[],
  path: string,
  signal: AbortSignal | undefined,
  budget?: StringByteBudget,
): BlueprintDeciderImportDiagnostic | undefined {
  for (const [key] of value.entries) {
    checkAborted(signal);
    if (budget !== undefined) chargeWork(budget, 1 + key.length, path);
    if (!allowed.includes(key))
      return diagnostic(`Unsupported field ${key}.`, pathForKey(path, key));
  }
  return undefined;
}

function has(value: LosslessJsonObject, key: string): boolean {
  return value.get(key) !== undefined;
}

function exactInt32(
  value: LosslessJsonValue | undefined,
  budget: StringByteBudget,
  path: string,
): number | undefined {
  if (!(value instanceof LosslessJsonNumber)) return undefined;
  chargeWork(budget, value.lexeme.length, path);
  const number = value.toNumberIfExact();
  return number !== undefined &&
    Number.isInteger(number) &&
    number >= -2_147_483_648 &&
    number <= 2_147_483_647
    ? number
    : undefined;
}

function jsonStringByteLength(
  value: string,
  stopAfter: number,
  signal: AbortSignal | undefined,
  budget: StringByteBudget,
  path: string,
): number {
  chargeWork(budget, value.length, path);
  let bytes = 2;
  if (bytes > stopAfter) return bytes;
  for (let index = 0; index < value.length; index += 1) {
    if (index % 1024 === 0) checkAborted(signal);
    const unit = value.charCodeAt(index);
    if (unit === 0x22 || unit === 0x5c) bytes += 2;
    else if (unit < 0x20) {
      bytes +=
        unit === 0x08 || unit === 0x09 || unit === 0x0a || unit === 0x0c || unit === 0x0d ? 2 : 6;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 6;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) bytes += 6;
    else if (unit <= 0x7f) bytes += 1;
    else if (unit <= 0x7ff) bytes += 2;
    else bytes += 3;
    if (bytes > stopAfter) return bytes;
  }
  return bytes;
}

function addBudgetString(
  value: string,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): void {
  const path = budget.ordered?.path ?? '$';
  const remaining = budget.maxBytes - budget.bytes;
  const bytes = jsonStringByteLength(value, remaining, signal, budget, path);
  if (bytes > remaining) {
    if (budget.ordered !== undefined) {
      throw new OrderedBudgetExceeded(
        `Ordered Decider representation exceeds the retained-size limit of ${budget.ordered.maxRetainedBytes} bytes.`,
        path,
      );
    }
    throw new RangeError(
      `Decider configuration exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
    );
  }
  chargeRetainedBytes(budget, bytes, path);
  budget.bytes += bytes;
}

function decodedSignal(
  value: LosslessJsonValue | undefined,
  path: string,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
  allowWildcard: boolean,
): DecodedSignal | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  if (!isObjectNode(value)) return blocked('Expected a signal object.', path);
  const unknown = unknownField(value, ['name', 'type', 'quality'], path, signal, budget);
  if (unknown !== undefined) return blocked(unknown.message, unknown.path);

  const namePath = `${path}.name`;
  const nameValue = value.get('name');
  if (nameValue === undefined) return blocked('Required signal name is missing.', namePath);
  if (typeof nameValue !== 'string' || nameValue.length === 0) {
    return blocked('Expected a non-empty signal name.', namePath);
  }
  if (nameValue.includes('\u0000')) return blocked('Signal name contains NUL.', namePath);

  const typePath = `${path}.type`;
  const typeValue = value.get('type');
  let type: SignalType = 'item';
  if (typeValue !== undefined) {
    if (typeof typeValue !== 'string' || !signalTypes.includes(typeValue as SignalType)) {
      return blocked('Expected a supported Signal type.', typePath);
    }
    type = typeValue as SignalType;
  }

  const qualityPath = `${path}.quality`;
  const qualityValue = value.get('quality');
  if (
    qualityValue !== undefined &&
    (typeof qualityValue !== 'string' || qualityValue.length === 0)
  ) {
    return blocked('Expected a non-empty signal quality.', qualityPath);
  }
  if (typeof qualityValue === 'string' && qualityValue.includes('\u0000')) {
    return blocked('Signal quality contains NUL.', qualityPath);
  }

  if (type === 'virtual' && Object.hasOwn(quantifierFromWildcard, nameValue)) {
    if (qualityValue !== undefined) {
      return blocked('A wildcard signal cannot have a quality.', qualityPath);
    }
    if (!allowWildcard) {
      return blocked('A comparison right operand must be a concrete signal.', namePath);
    }
    const quantifier = quantifierFromWildcard[nameValue]!;
    addBudgetString('wildcard', budget, signal);
    addBudgetString(quantifier, budget, signal);
    chargeStructure(budget, 40, path);
    return Object.freeze({ kind: 'wildcard', value: quantifier });
  }

  addBudgetString('signal', budget, signal);
  addBudgetString(type, budget, signal);
  addBudgetString(nameValue, budget, signal);
  if (qualityValue !== undefined) addBudgetString(qualityValue, budget, signal);
  chargeStructure(budget, 80, path);
  checkAborted(signal);
  try {
    return Object.freeze({
      kind: 'signal',
      signal: Signal(type, nameValue, qualityValue),
    });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return blocked(error.message, namePath);
  }
}

function selectedNetworks(
  value: LosslessJsonValue | undefined,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): LogicalNetworkRef | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  if (value !== undefined && !isObjectNode(value)) {
    return blocked('Expected an input network mask object.', path);
  }
  const mask = value;
  if (mask !== undefined) {
    const unknown = unknownField(mask, ['red', 'green'], path, signal, budget);
    if (unknown !== undefined) return blocked(unknown.message, unknown.path);
  }

  const redPath = `${path}.red`;
  const greenPath = `${path}.green`;
  const redValue = mask === undefined || !has(mask, 'red') ? true : mask.get('red');
  const greenValue = mask === undefined || !has(mask, 'green') ? true : mask.get('green');
  if (typeof redValue !== 'boolean') return blocked('Expected a boolean.', redPath);
  if (typeof greenValue !== 'boolean') return blocked('Expected a boolean.', greenPath);
  if (!redValue && !greenValue) return blocked('At least one input color must be selected.', path);
  if (redValue && hostNetworks.red === undefined) {
    return blocked('Selected red input Network is unavailable.', redPath);
  }
  if (greenValue && hostNetworks.green === undefined) {
    return blocked('Selected green input Network is unavailable.', greenPath);
  }

  if (redValue && greenValue) {
    const redNetwork = hostNetworks.red!;
    const greenNetwork = hostNetworks.green!;
    addBudgetString(redNetwork, budget, signal);
    addBudgetString(greenNetwork, budget, signal);
    chargeStructure(budget, 48, path);
    return Object.freeze({
      refKind: 'pair',
      networks: Object.freeze([redNetwork, greenNetwork] as const),
    });
  }
  addBudgetString('single', budget, signal);
  const network = redValue ? hostNetworks.red! : hostNetworks.green!;
  addBudgetString(network, budget, signal);
  chargeStructure(budget, 32, path);
  return Object.freeze({ refKind: 'single', network });
}

function leftOperand(
  row: LosslessJsonObject,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): LogicalConditionLeft | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  const signalPath = `${path}.first_signal`;
  const networksPath = `${path}.first_signal_networks`;
  const decoded = decodedSignal(row.get('first_signal'), signalPath, budget, signal, true);
  if ('state' in decoded) return decoded;
  const reference = selectedNetworks(
    row.get('first_signal_networks'),
    networksPath,
    hostNetworks,
    budget,
    signal,
  );
  if ('state' in reference) return reference;
  chargeStructure(budget, 32, path);
  return Object.freeze({ ...decoded, ...reference }) as LogicalConditionLeft;
}

function rightOperand(
  row: LosslessJsonObject,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): LogicalConditionRight | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  const constantPresent = has(row, 'constant');
  const signalPresent = has(row, 'second_signal');
  const networksPresent = has(row, 'second_signal_networks');
  const constantPath = `${path}.constant`;
  const signalPath = `${path}.second_signal`;
  const networksPath = `${path}.second_signal_networks`;

  if (constantPresent && signalPresent) {
    return blocked(
      'A comparison right operand cannot specify both constant and signal forms.',
      signalPath,
    );
  }
  if (!constantPresent && !signalPresent) {
    if (networksPresent) {
      return blocked('A constant right operand cannot have an input network mask.', networksPath);
    }
    chargeStructure(budget, 32, path);
    return Object.freeze({ kind: 'constant', value: 0 });
  }
  if (constantPresent) {
    if (networksPresent) {
      return blocked('A constant right operand cannot have an input network mask.', networksPath);
    }
    const value = exactInt32(row.get('constant'), budget, constantPath);
    if (value === undefined)
      return blocked('Expected an exact signed int32 constant.', constantPath);
    chargeStructure(budget, 32, path);
    return Object.freeze({ kind: 'constant', value });
  }
  const decoded = decodedSignal(row.get('second_signal'), signalPath, budget, signal, true);
  if ('state' in decoded) return decoded;
  if (decoded.kind === 'wildcard' && decoded.value !== 'each') {
    return blocked('A comparison right wildcard must be Each.', signalPath);
  }
  const reference = selectedNetworks(
    row.get('second_signal_networks'),
    networksPath,
    hostNetworks,
    budget,
    signal,
  );
  if ('state' in reference) return reference;
  chargeStructure(budget, 32, path);
  return Object.freeze({ ...decoded, ...reference }) as LogicalConditionRight;
}

function comparison(
  row: LosslessJsonObject,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): Extract<LogicalDeciderCondition, { kind: 'compare' }> | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  const comparatorPath = `${path}.comparator`;
  const comparatorValue =
    row.get('comparator') ?? (has(row, 'comparator') ? row.get('comparator') : '<');
  if (
    typeof comparatorValue !== 'string' ||
    !Object.hasOwn(comparatorFromNative, comparatorValue)
  ) {
    return blocked('Expected an exact supported Decider comparator.', comparatorPath);
  }
  if (budget.ordered !== undefined) addBudgetString(comparatorValue, budget, signal);
  const left = leftOperand(row, path, hostNetworks, budget, signal);
  if ('state' in left) return left;
  checkAborted(signal);
  const right = rightOperand(row, path, hostNetworks, budget, signal);
  if ('state' in right) return right;
  chargeStructure(budget, 48, path);
  return Object.freeze({
    kind: 'compare',
    left,
    comparator: comparatorFromNative[comparatorValue]!,
    right,
  });
}

function outputSignal(
  value: LosslessJsonValue | undefined,
  path: string,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): LogicalDeciderOutputSignal | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  const decoded = decodedSignal(value, path, budget, signal, true);
  if ('state' in decoded) return decoded;
  chargeStructure(budget, 24, path);
  return decoded.kind === 'wildcard'
    ? Object.freeze({ kind: 'wildcard', value: decoded.value })
    : Object.freeze({ kind: 'signal', signal: decoded.signal });
}

function outputEntry(
  value: LosslessJsonValue | undefined,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): LogicalDeciderOutput | BlueprintDeciderImportResult {
  if (budget.ordered !== undefined) budget.ordered.path = path;
  if (!isObjectNode(value)) return blocked('Expected an output object.', path);
  const unknown = unknownField(
    value,
    ['signal', 'copy_count_from_input', 'networks', 'constant'],
    path,
    signal,
    budget,
  );
  if (unknown !== undefined) return blocked(unknown.message, unknown.path);

  const signalPath = `${path}.signal`;
  const decodedSignalValue = outputSignal(value.get('signal'), signalPath, budget, signal);
  if ('state' in decodedSignalValue) return decodedSignalValue;

  const copyPath = `${path}.copy_count_from_input`;
  const copyValue =
    value.get('copy_count_from_input') ??
    (has(value, 'copy_count_from_input') ? value.get('copy_count_from_input') : true);
  if (typeof copyValue !== 'boolean') return blocked('Expected a boolean.', copyPath);

  let input: LogicalNetworkRef | undefined;
  if (copyValue || has(value, 'networks')) {
    const reference = selectedNetworks(
      value.get('networks'),
      `${path}.networks`,
      hostNetworks,
      budget,
      signal,
    );
    if ('state' in reference) return reference;
    input = reference;
  }

  const constantPath = `${path}.constant`;
  const constantPresent = has(value, 'constant');
  if (copyValue) {
    if (constantPresent) {
      return blocked('A copied-count output cannot specify a constant.', constantPath);
    }
    chargeStructure(budget, 48, path);
    return Object.freeze({
      mode: 'copy',
      signal: decodedSignalValue,
      ...(input === undefined ? {} : { input }),
    });
  }
  const constant = constantPresent ? exactInt32(value.get('constant'), budget, constantPath) : 1;
  if (constant === undefined)
    return blocked('Expected an exact signed int32 constant.', constantPath);
  chargeStructure(budget, 48, path);
  return Object.freeze({
    mode: 'constant',
    signal: decodedSignalValue,
    value: constant,
    ...(input === undefined ? {} : { input }),
  });
}

interface DeciderEnvelope {
  readonly conditions: LosslessJsonArray;
  readonly outputs: LosslessJsonArray;
  readonly elseOutputs: LosslessJsonArray | undefined;
  readonly elseOutputsPresent: boolean;
  readonly conditionsPath: string;
  readonly outputsPath: string;
  readonly elseOutputsPath: string;
}

function deciderEnvelope(
  value: LosslessJsonValue | undefined,
  path: string,
  signal: AbortSignal | undefined,
  maxConditionRows: number,
  rowLimitMessage: string,
  budget?: StringByteBudget,
): DeciderEnvelope | BlueprintDeciderImportResult {
  if (budget?.ordered !== undefined) budget.ordered.path = path;
  if (!isObjectNode(value)) return blocked('Expected a control_behavior object.', path);
  const rootUnknown = unknownField(value, ['decider_conditions'], path, signal, budget);
  if (rootUnknown !== undefined) return blocked(rootUnknown.message, rootUnknown.path);

  const deciderPath = `${path}.decider_conditions`;
  const decider = value.get('decider_conditions');
  if (!isObjectNode(decider)) {
    return blocked('Required decider_conditions object is missing.', deciderPath);
  }
  const deciderUnknown = unknownField(
    decider,
    ['conditions', 'outputs', 'else_outputs'],
    deciderPath,
    signal,
    budget,
  );
  if (deciderUnknown !== undefined) return blocked(deciderUnknown.message, deciderUnknown.path);

  const conditionsPath = `${deciderPath}.conditions`;
  const conditions = decider.get('conditions');
  if (!isArrayNode(conditions)) {
    return blocked('Required conditions array is missing.', conditionsPath);
  }
  if (conditions.items.length === 0) {
    return blocked('At least one Decider condition row is required.', conditionsPath);
  }
  if (conditions.items.length > maxConditionRows) {
    return blocked(rowLimitMessage, conditionsPath);
  }

  const outputsPath = `${deciderPath}.outputs`;
  const outputs = decider.get('outputs');
  if (!isArrayNode(outputs)) return blocked('Required outputs array is missing.', outputsPath);

  const elseOutputsPresent = has(decider, 'else_outputs');
  const elseOutputsPath = `${deciderPath}.else_outputs`;
  const elseOutputsValue = elseOutputsPresent ? decider.get('else_outputs') : undefined;
  if (elseOutputsPresent && !isArrayNode(elseOutputsValue)) {
    return blocked('Expected an else_outputs array.', elseOutputsPath);
  }
  if (budget?.ordered !== undefined) chargeStructure(budget, 96, deciderPath);
  return {
    conditions,
    outputs,
    elseOutputs: isArrayNode(elseOutputsValue) ? elseOutputsValue : undefined,
    elseOutputsPresent,
    conditionsPath,
    outputsPath,
    elseOutputsPath,
  };
}

interface DecodedConditionRow {
  readonly startsGroup: boolean;
  readonly comparison: Extract<LogicalDeciderCondition, { kind: 'compare' }>;
}

function decodeConditionRow(
  rowValue: LosslessJsonValue,
  index: number,
  conditionsPath: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): DecodedConditionRow | BlueprintDeciderImportResult {
  const rowPath = `${conditionsPath}[${index}]`;
  chargeWork(budget, 1, rowPath);
  if (budget.ordered !== undefined) budget.ordered.path = rowPath;
  if (!isObjectNode(rowValue)) return blocked('Expected a Decider condition object.', rowPath);
  const rowUnknown = unknownField(
    rowValue,
    [
      'first_signal',
      'first_signal_networks',
      'comparator',
      'second_signal',
      'second_signal_networks',
      'constant',
      'compare_type',
    ],
    rowPath,
    signal,
    budget,
  );
  if (rowUnknown !== undefined) return blocked(rowUnknown.message, rowUnknown.path);

  const compareTypePath = `${rowPath}.compare_type`;
  const compareType =
    rowValue.get('compare_type') ??
    (has(rowValue, 'compare_type') ? rowValue.get('compare_type') : 'or');
  if (compareType !== 'and' && compareType !== 'or') {
    return blocked('Expected an explicit and/or comparison connector.', compareTypePath);
  }
  checkAborted(signal);
  const decoded = comparison(rowValue, rowPath, hostNetworks, budget, signal);
  if ('state' in decoded) return decoded;
  chargeStructure(budget, 32, rowPath);
  return Object.freeze({ startsGroup: index === 0 || compareType === 'or', comparison: decoded });
}

function decodeOutputRows(
  rows: LosslessJsonArray | undefined,
  path: string,
  hostNetworks: ResolvedNetworks,
  budget: StringByteBudget,
  signal: AbortSignal | undefined,
): readonly LogicalDeciderOutput[] | BlueprintDeciderImportResult {
  const outputs: LogicalDeciderOutput[] = [];
  if (rows === undefined) return Object.freeze(outputs);
  for (let index = 0; index < rows.items.length; index += 1) {
    checkAborted(signal);
    const rowPath = `${path}[${index}]`;
    chargeWork(budget, 1, rowPath);
    const output = outputEntry(rows.items[index], rowPath, hostNetworks, budget, signal);
    if ('state' in output) return output;
    chargeStructure(budget, 8, rowPath);
    outputs.push(output);
  }
  return Object.freeze(outputs);
}

function groupNode(
  group: readonly Extract<LogicalDeciderCondition, { kind: 'compare' }>[],
): LogicalDeciderCondition {
  if (group.length === 1) return group[0]!;
  return Object.freeze({ kind: 'and', conditions: Object.freeze([...group]) });
}

function serializedByteLength(configuration: DeciderProducerConfig): number {
  return new TextEncoder().encode(JSON.stringify(configuration)).byteLength;
}

/**
 * Decodes the supported Decider control_behavior shape and normalizes documented native
 * defaults only when their fields are absent. This is structural configuration recovery,
 * not topology validation, semantic Decider evaluation, or native Factorio validation.
 */
export function decodeBlueprintDeciderControlBehavior(
  value: LosslessJsonValue | undefined,
  inputNetworks: BlueprintDeciderInputNetworks,
  options?: DecodeBlueprintDeciderControlBehaviorOptions,
): BlueprintDeciderImportResult {
  const resolved = resolveOptions(options);
  checkAborted(resolved.signal);
  const hostNetworks = resolveNetworks(inputNetworks, resolved.signal);
  checkAborted(resolved.signal);
  const budget: StringByteBudget = {
    bytes: 0,
    maxBytes: constantConfigurationLimits.maxBytes,
    ordered: undefined,
  };
  const envelope = deciderEnvelope(
    value,
    resolved.path,
    resolved.signal,
    maxConditionRows,
    `Decider conditions exceed the ${maxConditionRows}-row host limit.`,
    budget,
  );
  if ('state' in envelope) return envelope;
  const elseOutputCount = envelope.elseOutputs?.items.length ?? 0;
  if (envelope.outputs.items.length + elseOutputCount > maxOutputRows) {
    return blocked(
      `Combined Decider outputs exceed the ${maxOutputRows}-row host limit.`,
      envelope.outputs.items.length > maxOutputRows
        ? envelope.outputsPath
        : envelope.elseOutputsPath,
    );
  }

  const groups: Array<Array<Extract<LogicalDeciderCondition, { kind: 'compare' }>>> = [[]];
  for (let index = 0; index < envelope.conditions.items.length; index += 1) {
    checkAborted(resolved.signal);
    const decoded = decodeConditionRow(
      envelope.conditions.items[index]!,
      index,
      envelope.conditionsPath,
      hostNetworks,
      budget,
      resolved.signal,
    );
    if ('state' in decoded) return decoded;
    if (decoded.startsGroup && index > 0) groups.push([]);
    groups[groups.length - 1]!.push(decoded.comparison);
  }

  const conditionGroups = groups.map(groupNode);
  const condition: LogicalDeciderCondition =
    conditionGroups.length === 1
      ? conditionGroups[0]!
      : Object.freeze({ kind: 'or', conditions: Object.freeze(conditionGroups) });

  const outputs = decodeOutputRows(
    envelope.outputs,
    envelope.outputsPath,
    hostNetworks,
    budget,
    resolved.signal,
  );
  if ('state' in outputs) return outputs;
  const elseOutputs = decodeOutputRows(
    envelope.elseOutputs,
    envelope.elseOutputsPath,
    hostNetworks,
    budget,
    resolved.signal,
  );
  if ('state' in elseOutputs) return elseOutputs;

  checkAborted(resolved.signal);
  const configuration: DeciderProducerConfig = Object.freeze({
    condition,
    outputs,
    ...(elseOutputs.length > 0 ? { elseOutputs: Object.freeze(elseOutputs) } : {}),
  });
  if (serializedByteLength(configuration) > constantConfigurationLimits.maxBytes) {
    throw new RangeError(
      `Decider configuration exceeds the byte limit of ${constantConfigurationLimits.maxBytes}.`,
    );
  }
  checkAborted(resolved.signal);
  return complete(configuration);
}

/**
 * @internal Validates native ordered condition rows without expanding them into a logical
 * OR/AND tree or applying the ordinary Decider configuration byte/node limits.
 * Every call must provide explicit bounded row, work, and retained-size budgets.
 */
export function decodeBlueprintDeciderOrderedControlBehavior(
  value: LosslessJsonValue | undefined,
  inputNetworks: BlueprintDeciderInputNetworks,
  options: DecodeBlueprintDeciderOrderedOptions,
): BlueprintDeciderOrderedImportResult {
  const resolved = resolveOrderedOptions(options);
  checkAborted(resolved.signal);
  const hostNetworks = resolveNetworks(inputNetworks, resolved.signal);
  checkAborted(resolved.signal);

  const budgetState: OrderedBudgetState = {
    maxWorkUnits: resolved.budgets.maxWorkUnits,
    maxRetainedBytes: resolved.budgets.maxRetainedBytes,
    workUnits: 0,
    retainedBytes: 0,
    path: resolved.path,
  };
  const budget: StringByteBudget = {
    bytes: 0,
    maxBytes: resolved.budgets.maxRetainedBytes,
    ordered: budgetState,
  };

  try {
    chargeStructure(budget, 128, resolved.path);
    const envelope = deciderEnvelope(
      value,
      resolved.path,
      resolved.signal,
      resolved.budgets.maxConditionRows,
      `Ordered Decider conditions exceed the row limit of ${resolved.budgets.maxConditionRows}.`,
      budget,
    );
    if ('state' in envelope) return orderedBlockedFrom(envelope);
    const elseOutputCount = envelope.elseOutputs?.items.length ?? 0;
    if (envelope.outputs.items.length + elseOutputCount > resolved.budgets.maxOutputRows) {
      return orderedBlocked(
        `Combined Decider outputs exceed the output row limit of ${resolved.budgets.maxOutputRows}.`,
        envelope.outputs.items.length > resolved.budgets.maxOutputRows
          ? envelope.outputsPath
          : envelope.elseOutputsPath,
      );
    }

    const conditions: BlueprintDeciderOrderedCondition[] = [];
    for (let index = 0; index < envelope.conditions.items.length; index += 1) {
      checkAborted(resolved.signal);
      const row = decodeConditionRow(
        envelope.conditions.items[index]!,
        index,
        envelope.conditionsPath,
        hostNetworks,
        budget,
        resolved.signal,
      );
      if ('state' in row) return orderedBlockedFrom(row);
      const rowPath = `${envelope.conditionsPath}[${index}]`;
      chargeStructure(budget, 8, rowPath);
      conditions.push(
        Object.freeze({
          startsGroup: row.startsGroup,
          comparison: row.comparison,
        }),
      );
    }

    const outputs = decodeOutputRows(
      envelope.outputs,
      envelope.outputsPath,
      hostNetworks,
      budget,
      resolved.signal,
    );
    if ('state' in outputs) return orderedBlockedFrom(outputs);
    const elseOutputs = decodeOutputRows(
      envelope.elseOutputs,
      envelope.elseOutputsPath,
      hostNetworks,
      budget,
      resolved.signal,
    );
    if ('state' in elseOutputs) return orderedBlockedFrom(elseOutputs);
    checkAborted(resolved.signal);

    const ordered: BlueprintDeciderOrderedConfiguration = Object.freeze({
      conditions: Object.freeze(conditions),
      outputs,
      elseOutputs,
      elseOutputsPresent: envelope.elseOutputsPresent,
      source: Object.freeze({
        conditions: envelope.conditions,
        outputs: envelope.outputs,
        ...(envelope.elseOutputs === undefined ? {} : { elseOutputs: envelope.elseOutputs }),
      }),
      retainedBytes: budgetState.retainedBytes,
      workUnits: budgetState.workUnits,
    });
    const diagnostics: readonly [] = Object.freeze([]);
    return Object.freeze({ state: 'complete', ordered, diagnostics });
  } catch (error) {
    if (error instanceof OrderedBudgetExceeded) return orderedBlocked(error.message, error.path);
    throw error;
  }
}

/**
 * Materializes bounded ordered native rows into the existing Decider IR. Comparisons and
 * output rows are shared by reference; only the OR/AND group wrappers are created here.
 */
export function materializeBlueprintDeciderOrderedImport(
  result: BlueprintDeciderOrderedImportResult,
): BlueprintDeciderImportResult {
  if (result.state === 'blocked') {
    const entry = result.diagnostics[0];
    return entry === undefined
      ? blocked('Ordered Decider validation was blocked without a diagnostic.', '$')
      : blocked(entry.message, entry.path);
  }

  const ordered = result.ordered;
  if (
    !Array.isArray(ordered.conditions) ||
    ordered.conditions.length === 0 ||
    !Array.isArray(ordered.outputs) ||
    !Array.isArray(ordered.elseOutputs) ||
    !(ordered.source.conditions instanceof LosslessJsonArray) ||
    !(ordered.source.outputs instanceof LosslessJsonArray) ||
    ordered.conditions.length !== ordered.source.conditions.items.length ||
    ordered.outputs.length !== ordered.source.outputs.items.length ||
    typeof ordered.elseOutputsPresent !== 'boolean' ||
    ordered.elseOutputsPresent !== (ordered.source.elseOutputs !== undefined) ||
    ordered.elseOutputs.length !== (ordered.source.elseOutputs?.items.length ?? 0) ||
    (ordered.source.elseOutputs !== undefined &&
      !(ordered.source.elseOutputs instanceof LosslessJsonArray))
  ) {
    return blocked('Ordered Decider rows do not match their validated source arrays.', '$');
  }

  const groups: Array<Array<Extract<LogicalDeciderCondition, { kind: 'compare' }>>> = [];
  for (let index = 0; index < ordered.conditions.length; index += 1) {
    const row = ordered.conditions[index];
    if (
      row === undefined ||
      typeof row.startsGroup !== 'boolean' ||
      row.comparison?.kind !== 'compare' ||
      (index === 0 && !row.startsGroup)
    ) {
      return blocked('Ordered Decider condition row is malformed.', `$.conditions[${index}]`);
    }
    if (row.startsGroup) groups.push([]);
    groups[groups.length - 1]!.push(row.comparison);
  }

  const conditionGroups = groups.map(groupNode);
  const condition: LogicalDeciderCondition =
    conditionGroups.length === 1
      ? conditionGroups[0]!
      : Object.freeze({ kind: 'or', conditions: Object.freeze(conditionGroups) });
  return complete(
    Object.freeze({
      condition,
      outputs: ordered.outputs,
      ...(ordered.elseOutputsPresent ? { elseOutputs: ordered.elseOutputs } : {}),
    }),
  );
}
