import {
  canonicalizeConstantConfiguration,
  constantConfigurationLimits,
  Signal,
  signalTypes,
  type ConstantConfiguration,
  type SignalId,
  type SignalType,
} from '@comblang/factorio';
import { DEFAULT_BLUEPRINT_CODEC_LIMITS } from '@comblang/blueprint';
import { BlueprintImportAnalysisError } from '@comblang/blueprint/import-analysis';
import type { NetworkId } from '@comblang/shared';

import type {
  ArithmeticOperation,
  ArithmeticProducerConfig,
  Comparator,
  DeciderProducerConfig,
  LogicalArithmeticOperand,
  LogicalNetworkRef,
  Quantifier,
  SelectorIndex,
  SelectorProducerConfig,
} from './ir.js';

const arithmeticOperations: ReadonlySet<string> = new Set([
  'add',
  'subtract',
  'multiply',
  'divide',
  'modulo',
  'power',
  'left-shift',
  'right-shift',
  'bit-and',
  'bit-or',
  'bit-xor',
]);
const deciderComparators: Readonly<Record<Comparator, string>> = Object.freeze({
  '>': '>',
  '<': '<',
  '=': '==',
  '>=': '>=',
  '<=': '<=',
  '!=': '!=',
});
const deciderQuantifiers: ReadonlySet<string> = new Set(['each', 'anything', 'everything']);
const maxDeciderOutputRows = 1024;
const utf8Encoder = new TextEncoder();

export interface BlueprintImportSourcePrintOptions {
  readonly layout?: 'compact' | 'multiline';
  readonly shortNetworkNames?: boolean;
  readonly signal?: AbortSignal;
}

interface ResolvedPrintOptions {
  readonly multiline: boolean;
  readonly signal: AbortSignal | undefined;
}

function resolvePrintOptions(options?: BlueprintImportSourcePrintOptions): ResolvedPrintOptions {
  if (options === undefined) return { multiline: false, signal: undefined };
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new TypeError('Blueprint source print options must be an object.');
  }
  const layout = options.layout ?? 'compact';
  if (layout !== 'compact' && layout !== 'multiline') {
    throw new TypeError('Blueprint source layout must be compact or multiline.');
  }
  return { multiline: layout === 'multiline', signal: options.signal };
}

function checkSourcePrintAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new BlueprintImportAnalysisError('BPI1002', 'Blueprint source printing was cancelled.');
  }
}

class BoundedSourceBuilder {
  readonly #parts: string[] = [];
  readonly #maxBytes: number;
  readonly #multiline: boolean;
  readonly #signal: AbortSignal | undefined;
  #indentLevel = 0;
  #bytes = 0;

  constructor(
    maxBytes = constantConfigurationLimits.maxBytes,
    options: ResolvedPrintOptions = { multiline: false, signal: undefined },
  ) {
    this.#maxBytes = maxBytes;
    this.#multiline = options.multiline;
    this.#signal = options.signal;
  }

  append(value: string): void {
    checkSourcePrintAborted(this.#signal);
    const bytes = utf8Encoder.encode(value).byteLength;
    if (bytes > this.#maxBytes - this.#bytes) {
      throw new RangeError(
        `Generated source expression exceeds the byte limit of ${this.#maxBytes}.`,
      );
    }
    this.#parts.push(value);
    this.#bytes += bytes;
  }

  appendString(value: string): void {
    if (value.length > this.#maxBytes - this.#bytes) {
      throw new RangeError(
        `Generated source expression exceeds the byte limit of ${this.#maxBytes}.`,
      );
    }
    this.append(JSON.stringify(value));
  }

  containerStart(opening: string, itemCount: number): void {
    this.append(opening);
    if (this.#multiline && itemCount > 0) {
      this.append('\n');
      this.#indentLevel += 1;
    }
  }

  entryStart(index: number): void {
    if (index > 0) this.append(',');
    if (this.#multiline) {
      if (index > 0) this.append('\n');
      this.indent();
    }
  }

  containerEnd(closing: string, itemCount: number): void {
    if (this.#multiline && itemCount > 0) {
      this.append('\n');
      this.#indentLevel -= 1;
      this.indent();
    }
    this.append(closing);
  }

  propertySeparator(): void {
    this.append(this.#multiline ? ': ' : ':');
  }

  private indent(): void {
    if (this.#multiline) this.append('  '.repeat(this.#indentLevel));
  }

  finish(): string {
    return this.#parts.join('');
  }
}

function appendNumber(builder: BoundedSourceBuilder, value: number): void {
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite numeric literal.');
  builder.append(Object.is(value, -0) ? '-0' : String(value));
}

function appendSignal(builder: BoundedSourceBuilder, value: SignalId): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected a concrete Signal ID.');
  }
  if (typeof value.type !== 'string' || !signalTypes.includes(value.type as SignalType)) {
    throw new TypeError('Expected a supported Signal type.');
  }
  if (typeof value.name !== 'string') throw new TypeError('Expected a Signal name string.');
  if (value.quality !== undefined && typeof value.quality !== 'string') {
    throw new TypeError('Expected a Signal quality string.');
  }

  const checked =
    value.quality === undefined
      ? Signal(value.type as SignalType, value.name)
      : Signal(value.type as SignalType, value.name, value.quality);
  builder.append('Signal(');
  builder.appendString(checked.type);
  builder.append(',');
  builder.appendString(checked.name);
  if (checked.quality !== undefined) {
    builder.append(',');
    builder.appendString(checked.quality);
  }
  builder.append(')');
}

function dataProperty(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

function arrayDataProperty(value: readonly unknown[], index: number): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

function appendConstantConfiguration(
  builder: BoundedSourceBuilder,
  configuration: ConstantConfiguration,
): void {
  builder.append('Constant(');
  builder.containerStart('{', 2);
  builder.entryStart(0);
  builder.append('isOn');
  builder.propertySeparator();
  builder.append(configuration.isOn ? 'true' : 'false');
  builder.entryStart(1);
  builder.append('sections');
  builder.propertySeparator();
  builder.containerStart('[', configuration.sections.length);
  configuration.sections.forEach((section, sectionIndex) => {
    builder.entryStart(sectionIndex);
    const sectionFieldCount = 3 + (section.group === undefined ? 0 : 1);
    builder.containerStart('{', sectionFieldCount);
    builder.entryStart(0);
    builder.append('active');
    builder.propertySeparator();
    builder.append(section.active ? 'true' : 'false');
    if (section.group !== undefined) {
      builder.entryStart(1);
      builder.append('group');
      builder.propertySeparator();
      builder.appendString(section.group);
    }
    builder.entryStart(section.group === undefined ? 1 : 2);
    builder.append('multiplier');
    builder.propertySeparator();
    appendNumber(builder, section.multiplier);
    builder.entryStart(section.group === undefined ? 2 : 3);
    builder.append('filters');
    builder.propertySeparator();
    builder.containerStart('[', section.filters.length);
    section.filters.forEach((filter, filterIndex) => {
      builder.entryStart(filterIndex);
      const filterFieldCount = filter.importFrom === undefined ? 2 : 3;
      builder.containerStart('{', filterFieldCount);
      builder.entryStart(0);
      builder.append('signal');
      builder.propertySeparator();
      appendSignal(builder, filter.signal);
      builder.entryStart(1);
      builder.append('value');
      builder.propertySeparator();
      appendNumber(builder, filter.value);
      if (filter.importFrom !== undefined) {
        builder.entryStart(2);
        builder.append('importFrom');
        builder.propertySeparator();
        builder.appendString(filter.importFrom);
      }
      builder.containerEnd('}', filterFieldCount);
    });
    builder.containerEnd(']', section.filters.length);
    builder.containerEnd('}', sectionFieldCount);
  });
  builder.containerEnd(']', configuration.sections.length);
  builder.containerEnd('}', 2);
  builder.append(')');
}

/** Shorter source for the verified importer; the literal printer remains unchanged. */
function appendConciseConstantConfiguration(
  builder: BoundedSourceBuilder,
  configuration: ConstantConfiguration,
): void {
  builder.append('Constant(');
  const fields = Number(!configuration.isOn) + Number(configuration.sections.length > 0);
  builder.containerStart('{', fields);
  if (!configuration.isOn) {
    builder.entryStart(0);
    builder.append('isOn: false');
  }
  if (configuration.sections.length > 0) {
    builder.entryStart(Number(!configuration.isOn));
    builder.append('sections');
    builder.propertySeparator();
    builder.containerStart('[', configuration.sections.length);
    configuration.sections.forEach((section, index) => {
      builder.entryStart(index);
      const fields =
        Number(!section.active) +
        Number(section.group !== undefined) +
        Number(section.multiplier !== 1) +
        Number(section.filters.length > 0);
      builder.containerStart('{', fields);
      let field = 0;
      if (!section.active) {
        builder.entryStart(field++);
        builder.append('active: false');
      }
      if (section.group !== undefined) {
        builder.entryStart(field++);
        builder.append('group');
        builder.propertySeparator();
        builder.appendString(section.group);
      }
      if (section.multiplier !== 1) {
        builder.entryStart(field++);
        builder.append('multiplier');
        builder.propertySeparator();
        appendNumber(builder, section.multiplier);
      }
      if (section.filters.length > 0) {
        builder.entryStart(field);
        builder.append('filters');
        builder.propertySeparator();
        builder.containerStart('[', section.filters.length);
        section.filters.forEach((filter, filterIndex) => {
          builder.entryStart(filterIndex);
          builder.append('{ signal: ');
          appendSignal(builder, filter.signal);
          builder.append(', value: ');
          appendNumber(builder, filter.value);
          if (filter.importFrom !== undefined) {
            builder.append(', importFrom: ');
            builder.appendString(filter.importFrom);
          }
          builder.append(' }');
        });
        builder.containerEnd(']', section.filters.length);
      }
      builder.containerEnd('}', fields);
    });
    builder.containerEnd(']', configuration.sections.length);
  }
  builder.containerEnd('}', fields);
  builder.append(')');
}

/** Weighted Signal rows keep duplicates, zeros, and explicit Signal quality. */
function printDefaultConstantSection(
  configuration: ConstantConfiguration,
  resolved: ResolvedPrintOptions,
): string | undefined {
  const section = configuration.sections[0];
  if (
    !configuration.isOn ||
    configuration.sections.length !== 1 ||
    section === undefined ||
    !section.active ||
    section.group !== undefined ||
    section.multiplier !== 1 ||
    section.filters.length === 0
  ) {
    return undefined;
  }
  const builder = new BoundedSourceBuilder(DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes, {
    ...resolved,
    multiline: resolved.multiline && section.filters.length > 2,
  });
  builder.containerStart('CC(Section(', section.filters.length);
  for (const [index, filter] of section.filters.entries()) {
    checkSourcePrintAborted(resolved.signal);
    if (filter.importFrom !== undefined || Object.is(filter.value, -0)) return undefined;
    builder.entryStart(index);
    if (index > 0 && section.filters.length <= 2) builder.append(' ');
    appendNumber(builder, filter.value);
    builder.append(' * ');
    appendSignal(builder, filter.signal);
  }
  builder.containerEnd('))', section.filters.length);
  return builder.finish();
}

/** Prints one bounded, literal DSL Constant constructor expression. */
export function printBlueprintConstantExpression(
  configuration: ConstantConfiguration,
  options?: BlueprintImportSourcePrintOptions & { readonly conciseConstant?: boolean },
): string {
  const resolved = resolvePrintOptions(options);
  checkSourcePrintAborted(resolved.signal);
  const canonical = canonicalizeConstantConfiguration(configuration);
  checkSourcePrintAborted(resolved.signal);
  if (options?.conciseConstant === true) {
    const short = printDefaultConstantSection(canonical, resolved);
    if (short !== undefined) return short;
  }
  const builder = new BoundedSourceBuilder(
    DEFAULT_BLUEPRINT_CODEC_LIMITS.maxEmittedBytes,
    resolved,
  );
  if (options?.conciseConstant === true) appendConciseConstantConfiguration(builder, canonical);
  else appendConstantConfiguration(builder, canonical);
  return builder.finish();
}

function networkIdentifier(network: NetworkId, networks: ReadonlyMap<string, string>): string {
  if (typeof network !== 'string' || network.length === 0) {
    throw new TypeError('Network references must be non-empty IDs.');
  }
  const identifier = networks.get(network);
  if (identifier === undefined) {
    throw new TypeError('Network reference is missing from networkOrder.');
  }
  return identifier;
}

function validateNetworkOrder(
  networkOrder: readonly NetworkId[],
  shortNetworkNames = false,
): ReadonlyMap<string, string> {
  if (!Array.isArray(networkOrder) || Object.getPrototypeOf(networkOrder) !== Array.prototype) {
    throw new TypeError('networkOrder must be an array of Network IDs.');
  }
  if (networkOrder.length > constantConfigurationLimits.maxNodes) {
    throw new RangeError(
      `networkOrder exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  const identifiers = new Map<string, string>();
  for (let index = 0; index < networkOrder.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(networkOrder, String(index));
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError('networkOrder entries must be plain data values.');
    }
    const network: unknown = descriptor.value;
    if (typeof network !== 'string' || network.length === 0) {
      throw new TypeError('networkOrder entries must be non-empty string IDs.');
    }
    if (identifiers.has(network)) throw new TypeError('networkOrder IDs must be unique.');
    identifiers.set(network, `${shortNetworkNames ? 'net' : 'import_network_'}${index + 1}`);
  }
  return identifiers;
}

function appendNetworkReference(
  builder: BoundedSourceBuilder,
  reference: LogicalNetworkRef,
  networks: ReadonlyMap<string, string>,
): void {
  const refKind = dataProperty(reference, 'refKind');
  if (refKind === 'single') {
    builder.append(networkIdentifier(dataProperty(reference, 'network') as NetworkId, networks));
    return;
  }
  const pairValue = dataProperty(reference, 'networks');
  if (
    refKind !== 'pair' ||
    !Array.isArray(pairValue) ||
    Object.getPrototypeOf(pairValue) !== Array.prototype ||
    pairValue.length !== 2
  ) {
    throw new TypeError('Pair references must contain exactly two Network IDs.');
  }
  const pair = pairValue;
  builder.append('pair(');
  builder.append(networkIdentifier(arrayDataProperty(pair, 0) as NetworkId, networks));
  builder.append(',');
  builder.append(networkIdentifier(arrayDataProperty(pair, 1) as NetworkId, networks));
  builder.append(')');
}

function appendOperand(
  builder: BoundedSourceBuilder,
  operand: LogicalArithmeticOperand,
  networks: ReadonlyMap<string, string>,
): void {
  if (typeof operand !== 'object' || operand === null) {
    throw new TypeError('Arithmetic operands must be records.');
  }
  if (operand.kind === 'constant') {
    if (
      typeof operand.value !== 'number' ||
      !Number.isInteger(operand.value) ||
      operand.value < -2_147_483_648 ||
      operand.value > 2_147_483_647
    ) {
      throw new TypeError('Arithmetic constants must be signed int32 integers.');
    }
    appendNumber(builder, operand.value);
    return;
  }
  if (operand.kind !== 'signal' && operand.kind !== 'each') {
    throw new TypeError('Unsupported Arithmetic operand kind.');
  }
  if (operand.kind === 'each') builder.append('Each(');
  appendNetworkReference(builder, operand, networks);
  if (operand.kind === 'each') {
    builder.append(')');
    return;
  }
  builder.append('[');
  appendSignal(builder, operand.signal);
  builder.append(']');
}

function appendArithmeticOutput(
  builder: BoundedSourceBuilder,
  config: ArithmeticProducerConfig,
): void {
  if (typeof config.output !== 'object' || config.output === null) {
    throw new TypeError('Arithmetic output must be a record.');
  }
  if (config.output.kind === 'each') {
    builder.append('EACH');
    return;
  }
  if (config.output.kind !== 'signal') throw new TypeError('Unsupported Arithmetic output kind.');
  appendSignal(builder, config.output.signal);
}

function validateArithmeticConfiguration(configuration: ArithmeticProducerConfig): void {
  if (typeof configuration !== 'object' || configuration === null) {
    throw new TypeError('Arithmetic configuration must be a record.');
  }
  if (
    typeof configuration.operation !== 'string' ||
    !arithmeticOperations.has(configuration.operation)
  ) {
    throw new TypeError('Unsupported Arithmetic operation.');
  }
}

function printArithmeticExpression(
  configuration: ArithmeticProducerConfig,
  networks: ReadonlyMap<string, string>,
  options: ResolvedPrintOptions = { multiline: false, signal: undefined },
): string {
  validateArithmeticConfiguration(configuration);
  const builder = new BoundedSourceBuilder(constantConfigurationLimits.maxBytes, options);
  builder.append('Arithmetic(');
  builder.containerStart('{', 4);
  builder.entryStart(0);
  builder.append('left');
  builder.propertySeparator();
  appendOperand(builder, configuration.left, networks);
  builder.entryStart(1);
  builder.append('operation');
  builder.propertySeparator();
  builder.appendString(configuration.operation as ArithmeticOperation);
  builder.entryStart(2);
  builder.append('right');
  builder.propertySeparator();
  appendOperand(builder, configuration.right, networks);
  builder.entryStart(3);
  builder.append('output');
  builder.propertySeparator();
  appendArithmeticOutput(builder, configuration);
  builder.containerEnd('}', 4);
  builder.append(')');
  return builder.finish();
}

/** Prepares one private positional network map for repeated bounded Arithmetic printing. */
export function createBlueprintArithmeticExpressionPrinter(
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): (configuration: ArithmeticProducerConfig) => string {
  const networks = validateNetworkOrder(networkOrder, options?.shortNetworkNames);
  const resolved = resolvePrintOptions(options);
  return (configuration) => printArithmeticExpression(configuration, networks, resolved);
}

/** Prints one bounded, literal DSL Arithmetic constructor expression. */
export function printBlueprintArithmeticExpression(
  configuration: ArithmeticProducerConfig,
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): string {
  // Preserve validation order for the standalone API while using the same renderer.
  validateArithmeticConfiguration(configuration);
  return createBlueprintArithmeticExpressionPrinter(networkOrder, options)(configuration);
}

function readDataRecord(value: unknown, label: string): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError(`${label} must be a plain data record.`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') throw new TypeError(`${label} has an unsupported key.`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError(`${label} properties must be data properties.`);
    }
  }
  return value as Record<string, unknown>;
}

function assertRecordKeys(
  record: Record<string, unknown>,
  label: string,
  allowed: readonly string[],
  required: readonly string[],
): void {
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== 'string' || !allowed.includes(key)) {
      throw new TypeError(`${label} has an unsupported field ${String(key)}.`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new TypeError(`${label} is missing ${key}.`);
  }
}

function readDataArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be a plain array.`);
  }
  return value;
}

function readArrayEntry(values: readonly unknown[], index: number, label: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(values, String(index));
  if (descriptor === undefined || !('value' in descriptor)) {
    throw new TypeError(`${label} entries must be dense data values.`);
  }
  return descriptor.value;
}

function readNetworkReference(record: Record<string, unknown>, label: string): LogicalNetworkRef {
  const refKind = dataProperty(record, 'refKind');
  if (refKind === 'single') {
    if (!Object.hasOwn(record, 'network') || Object.hasOwn(record, 'networks')) {
      throw new TypeError(`${label} must contain exactly one Network ID.`);
    }
    const network = dataProperty(record, 'network');
    if (typeof network !== 'string' || network.length === 0) {
      throw new TypeError(`${label} Network ID must be a non-empty string.`);
    }
    return { refKind: 'single', network: network as NetworkId };
  }
  if (refKind === 'pair') {
    if (!Object.hasOwn(record, 'networks') || Object.hasOwn(record, 'network')) {
      throw new TypeError(`${label} must contain a Network pair.`);
    }
    const pair = readDataArray(dataProperty(record, 'networks'), `${label} pair`);
    if (pair.length !== 2) {
      throw new TypeError(`${label} pair must contain exactly two Network IDs.`);
    }
    const first = readArrayEntry(pair, 0, `${label} pair`);
    const second = readArrayEntry(pair, 1, `${label} pair`);
    if (
      typeof first !== 'string' ||
      first.length === 0 ||
      typeof second !== 'string' ||
      second.length === 0
    ) {
      throw new TypeError(`${label} pair entries must be non-empty Network IDs.`);
    }
    return {
      refKind: 'pair',
      networks: [first as NetworkId, second as NetworkId],
    };
  }
  throw new TypeError(`${label} has an unsupported Network reference kind.`);
}

function readSignalId(value: unknown, label: string): SignalId {
  const record = readDataRecord(value, label);
  assertRecordKeys(record, label, ['type', 'name', 'quality'], ['type', 'name']);
  if (
    typeof dataProperty(record, 'type') !== 'string' ||
    !signalTypes.includes(dataProperty(record, 'type') as SignalType) ||
    typeof dataProperty(record, 'name') !== 'string'
  ) {
    throw new TypeError(`${label} must contain a supported Signal type and name.`);
  }
  if (Object.hasOwn(record, 'quality') && typeof dataProperty(record, 'quality') !== 'string') {
    throw new TypeError(`${label} quality must be a string when present.`);
  }
  return record as unknown as SignalId;
}

function readSelectorSignal(value: unknown, label: string): SignalId {
  const record = readDataRecord(value, label);
  assertRecordKeys(record, label, ['type', 'name', 'quality'], ['type', 'name']);
  const type = dataProperty(record, 'type');
  const name = dataProperty(record, 'name');
  const hasQuality = Object.hasOwn(record, 'quality');
  const quality = dataProperty(record, 'quality');
  if (typeof type !== 'string' || !signalTypes.includes(type as SignalType)) {
    throw new TypeError(`${label} must contain a supported Signal type.`);
  }
  if (typeof name !== 'string') throw new TypeError(`${label} must contain a Signal name.`);
  if (hasQuality && typeof quality !== 'string') {
    throw new TypeError(`${label} quality must be a string when present.`);
  }
  return hasQuality
    ? Signal(type as SignalType, name, quality as string)
    : Signal(type as SignalType, name);
}

function readSelectorInput(value: unknown): LogicalNetworkRef {
  const record = readDataRecord(value, 'Selector input');
  const refKind = dataProperty(record, 'refKind');
  if (refKind === 'single') {
    assertRecordKeys(record, 'Selector input', ['refKind', 'network'], ['refKind', 'network']);
  } else if (refKind === 'pair') {
    assertRecordKeys(record, 'Selector input', ['refKind', 'networks'], ['refKind', 'networks']);
    const pair = readDataArray(dataProperty(record, 'networks'), 'Selector input pair');
    const keys = Reflect.ownKeys(pair);
    if (
      keys.length !== 3 ||
      !keys.includes('length') ||
      !keys.includes('0') ||
      !keys.includes('1')
    ) {
      throw new TypeError('Selector input pair must contain only two indexed Network IDs.');
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(pair, key);
      if (descriptor === undefined || !('value' in descriptor)) {
        throw new TypeError('Selector input pair entries must be data properties.');
      }
    }
  }

  const input = readNetworkReference(record, 'Selector input');
  if (input.refKind === 'pair' && input.networks[0] === input.networks[1]) {
    throw new TypeError('Selector input pair must use distinct Network IDs.');
  }
  return input;
}

function readSelectorConfiguration(value: unknown): SelectorProducerConfig {
  const record = readDataRecord(value, 'Selector configuration');
  const operation = dataProperty(record, 'operation');
  if (operation === 'select') {
    assertRecordKeys(
      record,
      'Selector configuration',
      ['operation', 'input', 'selectMax', 'index'],
      ['operation', 'input', 'selectMax', 'index'],
    );
    const input = readSelectorInput(dataProperty(record, 'input'));
    const selectMax = dataProperty(record, 'selectMax');
    if (typeof selectMax !== 'boolean') {
      throw new TypeError('Selector selectMax must be a boolean.');
    }
    const indexValue = dataProperty(record, 'index');
    let index: SelectorIndex;
    if (typeof indexValue === 'number') {
      if (
        !Number.isInteger(indexValue) ||
        indexValue < -2_147_483_648 ||
        indexValue > 2_147_483_647 ||
        Object.is(indexValue, -0)
      ) {
        throw new TypeError(
          'Selector numeric indices must be signed int32 integers other than negative zero.',
        );
      }
      index = indexValue;
    } else {
      index = readSelectorSignal(indexValue, 'Selector index Signal');
    }
    return { operation, input, selectMax, index };
  }
  if (operation === 'count') {
    assertRecordKeys(
      record,
      'Selector configuration',
      ['operation', 'input', 'output'],
      ['operation', 'input', 'output'],
    );
    return {
      operation,
      input: readSelectorInput(dataProperty(record, 'input')),
      output: readSelectorSignal(dataProperty(record, 'output'), 'Selector output Signal'),
    };
  }
  throw new TypeError('Selector operation must be select or count.');
}

function printSelectorExpression(
  configuration: SelectorProducerConfig,
  networks: ReadonlyMap<string, string>,
  options: ResolvedPrintOptions = { multiline: false, signal: undefined },
): string {
  const fieldCount = configuration.operation === 'select' ? 4 : 3;
  const builder = new BoundedSourceBuilder(constantConfigurationLimits.maxBytes, options);
  builder.append('Selector(');
  builder.containerStart('{', fieldCount);
  builder.entryStart(0);
  builder.append('input');
  builder.propertySeparator();
  appendNetworkReference(builder, configuration.input, networks);
  builder.entryStart(1);
  builder.append('operation');
  builder.propertySeparator();
  builder.appendString(configuration.operation);
  if (configuration.operation === 'select') {
    builder.entryStart(2);
    builder.append('selectMax');
    builder.propertySeparator();
    builder.append(configuration.selectMax ? 'true' : 'false');
    builder.entryStart(3);
    builder.append('index');
    builder.propertySeparator();
    if (typeof configuration.index === 'number') appendNumber(builder, configuration.index);
    else appendSignal(builder, configuration.index);
  } else {
    builder.entryStart(2);
    builder.append('output');
    builder.propertySeparator();
    appendSignal(builder, configuration.output);
  }
  builder.containerEnd('}', fieldCount);
  builder.append(')');
  return builder.finish();
}

/** Prepares one private positional network map for repeated bounded Selector printing. */
export function createBlueprintSelectorExpressionPrinter(
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): (configuration: SelectorProducerConfig) => string {
  const networks = validateNetworkOrder(networkOrder, options?.shortNetworkNames);
  const resolved = resolvePrintOptions(options);
  return (configuration) =>
    printSelectorExpression(readSelectorConfiguration(configuration), networks, resolved);
}

/** Prints one bounded, literal DSL Selector constructor expression. */
export function printBlueprintSelectorExpression(
  configuration: SelectorProducerConfig,
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): string {
  const canonical = readSelectorConfiguration(configuration);
  const resolved = resolvePrintOptions(options);
  return printSelectorExpression(
    canonical,
    validateNetworkOrder(networkOrder, options?.shortNetworkNames),
    resolved,
  );
}

function appendDeciderInt32(builder: BoundedSourceBuilder, value: unknown, label: string): void {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < -2_147_483_648 ||
    value > 2_147_483_647 ||
    Object.is(value, -0)
  ) {
    throw new TypeError(`${label} must be a signed int32 other than negative zero.`);
  }
  appendNumber(builder, value);
}

function appendDeciderConditionLeft(
  builder: BoundedSourceBuilder,
  value: unknown,
  networks: ReadonlyMap<string, string>,
): void {
  const record = readDataRecord(value, 'Decider condition left operand');
  const kind = dataProperty(record, 'kind');
  if (kind === 'signal') {
    assertRecordKeys(
      record,
      'Decider condition signal',
      ['kind', 'signal', 'refKind', 'network', 'networks'],
      ['kind', 'signal', 'refKind'],
    );
    const reference = readNetworkReference(record, 'Decider condition signal');
    appendNetworkReference(builder, reference, networks);
    builder.append('[');
    appendSignal(builder, readSignalId(dataProperty(record, 'signal'), 'Decider condition Signal'));
    builder.append(']');
    return;
  }
  if (kind === 'wildcard') {
    assertRecordKeys(
      record,
      'Decider condition wildcard',
      ['kind', 'value', 'refKind', 'network', 'networks'],
      ['kind', 'value', 'refKind'],
    );
    const quantifier = dataProperty(record, 'value');
    if (typeof quantifier !== 'string' || !deciderQuantifiers.has(quantifier)) {
      throw new TypeError('Decider condition wildcard has an unsupported quantifier.');
    }
    const reference = readNetworkReference(record, 'Decider condition wildcard');
    builder.append(
      quantifier === 'each' ? 'Each(' : quantifier === 'anything' ? 'Anything(' : 'Everything(',
    );
    appendNetworkReference(builder, reference, networks);
    builder.append(')');
    return;
  }
  throw new TypeError('Decider condition left operand must be a signal or wildcard.');
}

function appendDeciderConditionRight(
  builder: BoundedSourceBuilder,
  value: unknown,
  networks: ReadonlyMap<string, string>,
): void {
  const record = readDataRecord(value, 'Decider condition right operand');
  const kind = dataProperty(record, 'kind');
  if (kind === 'constant') {
    assertRecordKeys(record, 'Decider condition constant', ['kind', 'value'], ['kind', 'value']);
    appendDeciderInt32(builder, dataProperty(record, 'value'), 'Decider condition constant');
    return;
  }
  if (kind === 'signal') {
    assertRecordKeys(
      record,
      'Decider condition Signal',
      ['kind', 'signal', 'refKind', 'network', 'networks'],
      ['kind', 'signal', 'refKind'],
    );
    const reference = readNetworkReference(record, 'Decider condition Signal');
    appendNetworkReference(builder, reference, networks);
    builder.append('[');
    appendSignal(builder, readSignalId(dataProperty(record, 'signal'), 'Decider condition Signal'));
    builder.append(']');
    return;
  }
  if (kind === 'wildcard') {
    assertRecordKeys(
      record,
      'Decider condition right Each',
      ['kind', 'value', 'refKind', 'network', 'networks'],
      ['kind', 'value', 'refKind'],
    );
    if (dataProperty(record, 'value') !== 'each') {
      throw new TypeError('Decider condition right wildcard must be Each.');
    }
    const reference = readNetworkReference(record, 'Decider condition right Each');
    builder.append('Each(');
    appendNetworkReference(builder, reference, networks);
    builder.append(')');
    return;
  }
  throw new TypeError('Decider condition right operand must be a signal, Each, or signed int32.');
}

interface DeciderConditionTraversal {
  nodes: number;
  readonly ancestors: Set<object>;
}

function appendDeciderCondition(
  builder: BoundedSourceBuilder,
  value: unknown,
  networks: ReadonlyMap<string, string>,
  traversal: DeciderConditionTraversal,
  depth = 1,
): void {
  if (depth > constantConfigurationLimits.maxDepth) {
    throw new RangeError(
      `Decider condition exceeds the depth limit of ${constantConfigurationLimits.maxDepth}.`,
    );
  }
  const record = readDataRecord(value, 'Decider condition');
  if (traversal.ancestors.has(record)) throw new TypeError('Decider conditions cannot be cyclic.');
  traversal.nodes += 1;
  if (traversal.nodes > constantConfigurationLimits.maxNodes) {
    throw new RangeError(
      `Decider condition exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`,
    );
  }
  traversal.ancestors.add(record);
  try {
    const kind = dataProperty(record, 'kind');
    if (kind === 'compare') {
      assertRecordKeys(
        record,
        'Decider comparison',
        ['kind', 'left', 'comparator', 'right'],
        ['kind', 'left', 'comparator', 'right'],
      );
      const comparator = dataProperty(record, 'comparator');
      if (typeof comparator !== 'string' || !Object.hasOwn(deciderComparators, comparator)) {
        throw new TypeError('Decider comparison has an unsupported comparator.');
      }
      builder.append('(');
      appendDeciderConditionLeft(builder, dataProperty(record, 'left'), networks);
      builder.append(' ');
      builder.append(deciderComparators[comparator as Comparator]);
      builder.append(' ');
      appendDeciderConditionRight(builder, dataProperty(record, 'right'), networks);
      builder.append(')');
      return;
    }
    if (kind !== 'and' && kind !== 'or') {
      throw new TypeError('Unsupported Decider condition kind.');
    }
    assertRecordKeys(
      record,
      'Decider condition group',
      ['kind', 'conditions'],
      ['kind', 'conditions'],
    );
    const conditions = readDataArray(
      dataProperty(record, 'conditions'),
      'Decider condition group children',
    );
    if (conditions.length === 0) throw new TypeError('Decider condition groups cannot be empty.');
    if (conditions.length > constantConfigurationLimits.maxNodes - traversal.nodes) {
      throw new RangeError(
        `Decider condition exceeds the node limit of ${constantConfigurationLimits.maxNodes}.`,
      );
    }
    builder.append('(');
    for (let index = 0; index < conditions.length; index += 1) {
      if (index !== 0) builder.append(kind === 'and' ? ' && ' : ' || ');
      appendDeciderCondition(
        builder,
        readArrayEntry(conditions, index, 'Decider condition group'),
        networks,
        traversal,
        depth + 1,
      );
    }
    builder.append(')');
  } finally {
    traversal.ancestors.delete(record);
  }
}

type DeciderOutputLiteral =
  | { readonly kind: 'signal'; readonly signal: SignalId }
  | { readonly kind: 'wildcard'; readonly value: Quantifier };

function readDeciderOutputSignal(value: unknown): DeciderOutputLiteral {
  const record = readDataRecord(value, 'Decider output Signal');
  const kind = dataProperty(record, 'kind');
  if (kind === 'signal') {
    assertRecordKeys(record, 'Decider output Signal', ['kind', 'signal'], ['kind', 'signal']);
    return {
      kind: 'signal',
      signal: readSignalId(dataProperty(record, 'signal'), 'Decider output Signal'),
    };
  }
  if (kind === 'wildcard') {
    assertRecordKeys(record, 'Decider output wildcard', ['kind', 'value'], ['kind', 'value']);
    const quantifier = dataProperty(record, 'value');
    if (typeof quantifier !== 'string' || !deciderQuantifiers.has(quantifier)) {
      throw new TypeError('Decider output wildcard has an unsupported quantifier.');
    }
    return { kind: 'wildcard', value: quantifier as Quantifier };
  }
  throw new TypeError('Decider output Signal must be concrete or a wildcard.');
}

function appendDeciderSelection(
  builder: BoundedSourceBuilder,
  reference: LogicalNetworkRef,
  signal: DeciderOutputLiteral,
  networks: ReadonlyMap<string, string>,
): void {
  if (signal.kind === 'signal') {
    appendNetworkReference(builder, reference, networks);
    builder.append('[');
    appendSignal(builder, signal.signal);
    builder.append(']');
    return;
  }
  builder.append(
    signal.value === 'each' ? 'Each(' : signal.value === 'anything' ? 'Anything(' : 'Everything(',
  );
  appendNetworkReference(builder, reference, networks);
  builder.append(')');
}

function appendDeciderOutput(
  builder: BoundedSourceBuilder,
  value: unknown,
  networks: ReadonlyMap<string, string>,
): void {
  const record = readDataRecord(value, 'Decider output row');
  const mode = dataProperty(record, 'mode');
  if (mode === 'copy') {
    assertRecordKeys(
      record,
      'Decider copy output',
      ['mode', 'signal', 'input'],
      ['mode', 'signal', 'input'],
    );
    const signal = readDeciderOutputSignal(dataProperty(record, 'signal'));
    const input = readDataRecord(dataProperty(record, 'input'), 'Decider copy output input');
    assertRecordKeys(
      input,
      'Decider copy output input',
      ['refKind', 'network', 'networks'],
      ['refKind'],
    );
    const reference = readNetworkReference(input, 'Decider copy output input');
    appendDeciderSelection(builder, reference, signal, networks);
    return;
  }
  if (mode === 'constant') {
    assertRecordKeys(
      record,
      'Decider constant output',
      ['mode', 'signal', 'value', 'input'],
      ['mode', 'signal', 'value'],
    );
    const signal = readDeciderOutputSignal(dataProperty(record, 'signal'));
    if (Object.hasOwn(record, 'input')) {
      throw new TypeError('A masked constant-count Decider output cannot round-trip.');
    }
    builder.append('(');
    appendDeciderInt32(builder, dataProperty(record, 'value'), 'Decider output count');
    builder.append(' * ');
    if (signal.kind === 'signal') {
      appendSignal(builder, signal.signal);
    } else if (signal.value === 'each') {
      builder.append('EACH');
    } else if (signal.value === 'everything') {
      builder.append('EVERYTHING');
    } else {
      builder.append('ANYTHING');
    }
    builder.append(')');
    return;
  }
  throw new TypeError('Decider output mode must be copy or constant.');
}

function appendDeciderOutputRows(
  builder: BoundedSourceBuilder,
  values: readonly unknown[],
  networks: ReadonlyMap<string, string>,
): void {
  builder.containerStart('[', values.length);
  for (let index = 0; index < values.length; index += 1) {
    builder.entryStart(index);
    appendDeciderOutput(builder, readArrayEntry(values, index, 'Decider output rows'), networks);
  }
  builder.containerEnd(']', values.length);
}

function printDeciderExpression(
  configuration: DeciderProducerConfig,
  networks: ReadonlyMap<string, string>,
  options: ResolvedPrintOptions = { multiline: false, signal: undefined },
): string {
  const record = readDataRecord(configuration, 'Decider configuration');
  assertRecordKeys(
    record,
    'Decider configuration',
    ['condition', 'outputs', 'elseOutputs'],
    ['condition', 'outputs'],
  );
  const outputs = readDataArray(dataProperty(record, 'outputs'), 'Decider outputs');
  const hasElseOutputs = Object.hasOwn(record, 'elseOutputs');
  const elseOutputs = hasElseOutputs
    ? readDataArray(dataProperty(record, 'elseOutputs'), 'Decider elseOutputs')
    : undefined;
  const totalRows = outputs.length + (elseOutputs?.length ?? 0);
  if (totalRows > maxDeciderOutputRows) {
    throw new RangeError(`Decider outputs exceed the row limit of ${maxDeciderOutputRows}.`);
  }
  if (totalRows === 0)
    throw new TypeError('Decider configuration requires at least one output row.');
  if (hasElseOutputs && elseOutputs?.length === 0) {
    throw new TypeError(
      'An explicitly present empty Decider elseOutputs branch cannot round-trip.',
    );
  }

  const fieldCount = 2 + (elseOutputs === undefined ? 0 : 1);
  const builder = new BoundedSourceBuilder(constantConfigurationLimits.maxBytes, options);
  builder.append('Decider(');
  builder.containerStart('{', fieldCount);
  builder.entryStart(0);
  builder.append('condition');
  builder.propertySeparator();
  appendDeciderCondition(builder, dataProperty(record, 'condition'), networks, {
    nodes: 0,
    ancestors: new Set(),
  });
  builder.entryStart(1);
  builder.append('outputs');
  builder.propertySeparator();
  appendDeciderOutputRows(builder, outputs, networks);
  if (elseOutputs !== undefined) {
    builder.entryStart(2);
    builder.append('elseOutputs');
    builder.propertySeparator();
    appendDeciderOutputRows(builder, elseOutputs, networks);
  }
  builder.containerEnd('}', fieldCount);
  builder.append(')');
  return builder.finish();
}

/** Prepares one private positional network map for repeated bounded Decider printing. */
export function createBlueprintDeciderExpressionPrinter(
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): (configuration: DeciderProducerConfig) => string {
  const networks = validateNetworkOrder(networkOrder, options?.shortNetworkNames);
  const resolved = resolvePrintOptions(options);
  return (configuration) => printDeciderExpression(configuration, networks, resolved);
}

/** Prints one bounded, literal DSL Decider constructor expression. */
export function printBlueprintDeciderExpression(
  configuration: DeciderProducerConfig,
  networkOrder: readonly NetworkId[],
  options?: BlueprintImportSourcePrintOptions,
): string {
  return createBlueprintDeciderExpressionPrinter(networkOrder, options)(configuration);
}
