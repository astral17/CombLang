import type {
  ArithmeticOperation,
  CircuitProducerNode,
  LogicalConditionLeft,
  LogicalConditionRight,
  LogicalDeciderCondition,
  LogicalDeciderOutput,
  LogicalArithmeticOperand,
  LogicalArithmeticOutput,
  LogicalNetworkRef,
  PlacementOrigin,
} from '@comblang/compiler/ir';
import type { EntityPhysicalConfiguration, EntityPhysicalRecord } from '@comblang/compiler/entity';
import type { ConstantConfiguration } from '@comblang/factorio';
import type { SourceSpan } from '@comblang/shared';
import type { SourceCircuitArtifact } from './source-circuit-artifact.js';
import { sourceFacingNetworkNames } from './source-facing-network-names.js';

export const CIRCUIT_SCHEMATIC_LIMITS = Object.freeze({
  devicesPerPage: 16,
  networksPerPage: 24,
  incidencesPerScene: 4000,
  incidencesPerDevice: 250,
  incidencesPerPage: 120,
  wiresPerPage: 120,
  aliasesPerNetwork: 8,
  rolesPerPort: 16,
  facetsPerEntity: 16,
  labelLength: 96,
  configLength: 1200,
});

export interface CircuitSchematicPage {
  readonly devices: number;
  readonly networks: number;
  readonly incidences: number;
  readonly wires: number;
  readonly focusDeviceId?: string;
}

export interface SchematicPort {
  readonly key: string;
  readonly label: string;
  readonly targetNodeId?: string;
  readonly networkId?: string;
  readonly color?: 'red' | 'green';
  readonly direction: string;
  readonly recorded: boolean;
  readonly connector?: string;
  readonly lane?: string;
  readonly nativeConnectorId?: string;
  readonly networkLabel?: string;
  readonly networkName?: string;
  readonly roles: readonly string[];
  readonly incidenceIndex?: number;
}

export interface SchematicNode {
  readonly id: string;
  readonly kind: 'entity' | 'producer' | 'network';
  readonly label: string;
  readonly subtitle: string;
  readonly networkColor?: 'red' | 'green';
  readonly source?: SourceSpan;
  readonly sourceOriginInstanceCount?: number;
  readonly instancePath: readonly string[];
  readonly configuration?: string;
  readonly placement?: { readonly x: number; readonly y: number; readonly direction?: number };
  readonly placementOrigin?: PlacementOrigin;
  readonly placementOriginInstanceCount?: number;
  readonly ports: readonly SchematicPort[];
  readonly facets: readonly string[];
  readonly aliasCount?: number;
  readonly omittedPorts: number;
  readonly portCount?: number;
  readonly omittedRoleAnnotations: number;
  readonly participantCount?: number;
  readonly omittedFacets: number;
  readonly omittedAliases?: number;
}

export interface SchematicEdgeEndpoint {
  readonly nodeId?: string;
  readonly label: string;
  readonly nativeConnectorId?: string;
  readonly targetId?: string;
}

export interface SchematicEdge {
  readonly id: string;
  readonly kind: 'network-incidence' | 'mandatory-circuit-wire' | 'copper-wire';
  readonly from: SchematicEdgeEndpoint;
  readonly to: SchematicEdgeEndpoint;
  readonly color?: 'red' | 'green';
  readonly direction?: string;
  readonly source?: SourceSpan;
  readonly detail?: string;
}

export interface CircuitSchematicScene {
  readonly nodes: readonly SchematicNode[];
  readonly edges: readonly SchematicEdge[];
  readonly selectedDevicePage: number;
  readonly selectedNetworkPage: number;
  readonly selectedIncidencePage: number;
  readonly selectedWirePage: number;
  readonly deviceCount: number;
  readonly networkCount: number;
  readonly incidenceCount: number;
  readonly wireCount: number;
  readonly omittedIncidences: number;
  readonly omittedWireCount: number;
  readonly focusedDeviceId?: string;
}

interface MutablePort {
  key: string;
  label: string;
  targetNodeId?: string;
  networkId?: string;
  color?: 'red' | 'green';
  direction: string;
  recorded: boolean;
  connector?: string;
  lane?: string;
  nativeConnectorId?: string;
  networkLabel?: string;
  networkName?: string;
  roles: string[];
  incidenceIndex?: number;
}

interface MutableNode {
  id: string;
  kind: 'entity' | 'producer' | 'network';
  label: string;
  subtitle: string;
  networkColor?: 'red' | 'green';
  source?: SourceSpan;
  sourceOriginInstanceCount?: number;
  instancePath: readonly string[];
  configuration?: string;
  placement?: { readonly x: number; readonly y: number; readonly direction?: number };
  placementOrigin?: PlacementOrigin;
  placementOriginInstanceCount?: number;
  ports: MutablePort[];
  facets: string[];
  aliasCount?: number;
  omittedPorts: number;
  portCount?: number;
  omittedRoleAnnotations: number;
  participantCount?: number;
  omittedFacets: number;
  omittedAliases?: number;
}

const MAX_WIRE_SCAN_TARGETS = CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage * 2;
const MAX_DECIDER_NODES = 8192;
const MAX_PRODUCER_ROLES = 256;
const MAX_WINDOW_PORTS = CIRCUIT_SCHEMATIC_LIMITS.incidencesPerScene;
const PORTS_PER_DEVICE_WINDOW = Math.min(
  CIRCUIT_SCHEMATIC_LIMITS.incidencesPerDevice,
  Math.floor(MAX_WINDOW_PORTS / CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage),
);

interface PortBudget {
  remaining: number;
  readonly byNetwork: Map<string, MutablePort>;
  readonly physicalKeys: Set<string>;
  readonly physicalNetworks: Set<string>;
  readonly logicalNetworks: Set<string>;
}

function createPortBudget(limit: number): PortBudget {
  return {
    remaining: limit,
    byNetwork: new Map(),
    physicalKeys: new Set(),
    physicalNetworks: new Set(),
    logicalNetworks: new Set(),
  };
}

function shortText(value: string, limit: number = CIRCUIT_SCHEMATIC_LIMITS.labelLength): string {
  return value.length <= limit ? value : `${value.slice(0, Math.max(0, limit - 1))}…`;
}

function shortPath(path: readonly string[]): readonly string[] {
  return path.slice(0, 16).map((part) => shortText(part.replace(/^function\s+/, ''), 64));
}

function signalSummary(signal: { readonly name: string; readonly quality?: string }): string {
  return signal.quality === undefined ? signal.name : `${signal.name} (${signal.quality})`;
}

function arithmeticOperator(operation: ArithmeticOperation): string {
  switch (operation) {
    case 'add':
      return '+';
    case 'subtract':
      return '−';
    case 'multiply':
      return '×';
    case 'divide':
      return '÷';
    case 'modulo':
      return 'mod';
    case 'power':
      return '^';
    case 'left-shift':
      return '<<';
    case 'right-shift':
      return '>>';
    case 'bit-and':
      return '&';
    case 'bit-or':
      return '|';
    case 'bit-xor':
      return 'xor';
  }
}

function arithmeticOperandSummary(operand: LogicalArithmeticOperand): string {
  switch (operand.kind) {
    case 'constant':
      return String(operand.value);
    case 'each':
      return 'each';
    case 'signal':
      return signalSummary(operand.signal);
  }
}

function arithmeticOutputSummary(output: LogicalArithmeticOutput): string {
  return output.kind === 'each' ? 'each' : signalSummary(output.signal);
}

function arithmeticConfigurationSummary(config: {
  readonly left: LogicalArithmeticOperand;
  readonly operation: ArithmeticOperation;
  readonly right: LogicalArithmeticOperand;
  readonly output: LogicalArithmeticOutput;
}): string {
  return `${arithmeticOperandSummary(config.left)} ${arithmeticOperator(config.operation)} ${arithmeticOperandSummary(config.right)} → ${arithmeticOutputSummary(config.output)}`;
}

function deciderConditionSummary(condition: LogicalDeciderCondition, depth = 0): string {
  if (condition.kind === 'compare') {
    const operand = (value: LogicalConditionLeft | LogicalConditionRight): string => {
      if (value.kind === 'wildcard') return value.value;
      if (value.kind === 'constant') return String(value.value);
      return signalSummary(value.signal);
    };
    return `${operand(condition.left)} ${condition.comparator} ${operand(condition.right)}`;
  }
  if (depth >= 2) return 'combined condition';
  const parts = condition.conditions
    .slice(0, 2)
    .map((part) => deciderConditionSummary(part, depth + 1));
  if (condition.conditions.length > 2) parts.push('…');
  return parts.join(condition.kind === 'and' ? ' and ' : ' or ');
}

function deciderOutputsSummary(outputs: readonly LogicalDeciderOutput[]): string {
  if (outputs.length === 0) return 'no outputs';
  const visible = outputs.slice(0, 2).map((output) => {
    const signal =
      output.signal.kind === 'wildcard' ? output.signal.value : signalSummary(output.signal.signal);
    return output.mode === 'copy' ? `${signal} copied` : `${signal} = ${String(output.value)}`;
  });
  if (outputs.length > visible.length) visible.push('…');
  return visible.join(', ');
}

function constantConfigurationSummary(configuration: ConstantConfiguration): string {
  if (!configuration.isOn) return 'disabled';
  const activeSections = configuration.sections.filter((section) => section.active);
  const signals = activeSections.reduce((count, section) => count + section.filters.length, 0);
  return `${signals} constant signal${signals === 1 ? '' : 's'} across ${activeSections.length} section${activeSections.length === 1 ? '' : 's'}`;
}

function producerConfigurationSummary(producer: CircuitProducerNode): string {
  switch (producer.kind) {
    case 'arithmetic':
      return arithmeticConfigurationSummary(producer.config);
    case 'constant':
      if ('configuration' in producer.config)
        return constantConfigurationSummary(producer.config.configuration);
      if (producer.config.outputs.length === 0) return '0 constant signals';
      return producer.config.outputs
        .slice(0, 2)
        .map(({ signal, value }) => `${signalSummary(signal)} = ${String(value)}`)
        .join(', ');
    case 'decider':
      return `${deciderConditionSummary(producer.config.condition)} → ${deciderOutputsSummary(producer.config.outputs)}`;
    case 'selector':
      return producer.config.operation === 'count'
        ? `count signals → ${signalSummary(producer.config.output)}`
        : `select ${producer.config.selectMax ? 'maximum' : 'minimum'} at ${typeof producer.config.index === 'number' ? String(producer.config.index) : signalSummary(producer.config.index)}`;
  }
}

function entityConfigurationSummary(configuration: EntityPhysicalConfiguration): string {
  switch (configuration.mode) {
    case 'raw': {
      const fields = Object.keys(configuration.payload).slice(0, 5);
      return fields.length === 0 ? 'Raw configuration' : `Raw settings: ${fields.join(', ')}`;
    }
    case 'typed': {
      const { condition } = configuration;
      return `${configuration.rule} · ${configuration.lanes.join('/')} · ${signalSummary(condition.signal)} ${condition.comparator} ${String(condition.constant)}`;
    }
    case 'constant':
      return constantConfigurationSummary(configuration.value);
    case 'arithmetic':
      return arithmeticConfigurationSummary(configuration);
    case 'decider':
      return `${deciderConditionSummary(configuration.condition)} → ${deciderOutputsSummary(configuration.outputs)}`;
    case 'selector':
      return configuration.operation === 'count'
        ? `count signals → ${signalSummary(configuration.output)}`
        : `select ${configuration.selectMax ? 'maximum' : 'minimum'} at ${typeof configuration.index === 'number' ? String(configuration.index) : signalSummary(configuration.index)}`;
  }
}

/** Iterative bounded JSON summary for real configuration, including raw provider payloads. */
export function boundedConfigurationText(
  value: unknown,
  limit: number = CIRCUIT_SCHEMATIC_LIMITS.configLength,
): string {
  const output: string[] = [];
  const tasks: { readonly value?: unknown; readonly text?: string; readonly depth: number }[] = [
    { value, depth: 0 },
  ];
  const seen = new WeakSet<object>();
  let length = 0;
  let steps = 0;
  while (tasks.length > 0 && length < limit && steps < 512) {
    const task = tasks.pop();
    if (task === undefined) break;
    steps += 1;
    let piece: string;
    if (task.text !== undefined) {
      piece = task.text;
    } else {
      const item = task.value;
      if (typeof item === 'string') {
        piece = JSON.stringify(shortText(item, Math.min(limit, 256)));
      } else if (item === null || typeof item !== 'object') {
        piece = JSON.stringify(item) ?? 'undefined';
      } else if (seen.has(item)) {
        piece = '"[Circular]"';
      } else if (task.depth >= 5) {
        piece = Array.isArray(item) ? '[…]' : '{…}';
      } else {
        seen.add(item);
        const entries: { readonly key?: string; readonly value: unknown }[] = [];
        if (Array.isArray(item)) {
          const bound = Math.min(item.length, 24);
          for (let index = 0; index < bound; index += 1) entries.push({ value: item[index] });
          if (item.length > bound) entries.push({ value: `[+${item.length - bound} more]` });
        } else {
          let count = 0;
          for (const key in item) {
            if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
            if (count++ >= 24) break;
            entries.push({
              key: shortText(key, 48),
              value: (item as Record<string, unknown>)[key],
            });
          }
          if (count > 24) entries.push({ key: '…', value: 'additional fields' });
        }
        const open = Array.isArray(item) ? '[' : '{';
        const close = Array.isArray(item) ? ']' : '}';
        tasks.push({ text: close, depth: task.depth });
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const entry = entries[index];
          if (entry === undefined) continue;
          tasks.push({ value: entry.value, depth: task.depth + 1 });
          if (entry.key !== undefined)
            tasks.push({ text: `${JSON.stringify(entry.key)}: `, depth: task.depth });
          if (index > 0) tasks.push({ text: ', ', depth: task.depth });
        }
        piece = open;
      }
    }
    const remaining = limit - length;
    const bounded = piece.length <= remaining ? piece : piece.slice(0, remaining);
    output.push(bounded);
    length += bounded.length;
  }
  if (tasks.length > 0 && length < limit) output.push('…');
  return output.join('');
}

function directionText(directions: readonly string[]): string {
  const values = new Set(directions);
  if (values.has('input') && values.has('output')) return 'input/output';
  return [...values].join('/');
}

interface FocusPortCollector {
  readonly start: number;
  readonly end: number;
  readonly physicalKeys: Set<string>;
  readonly physicalNetworks: Set<string>;
  readonly logicalNetworks: Set<string>;
  readonly pagePortsByKey: Map<string, MutablePort>;
  readonly pagePortsByNetwork: Map<string, MutablePort>;
  physicalCount: number;
  logicalCount: number;
}

function createFocusPortCollector(start: number): FocusPortCollector {
  return {
    start,
    end: start + CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage,
    physicalKeys: new Set(),
    physicalNetworks: new Set(),
    logicalNetworks: new Set(),
    pagePortsByKey: new Map(),
    pagePortsByNetwork: new Map(),
    physicalCount: 0,
    logicalCount: 0,
  };
}

function recordedPort(
  binding: EntityPhysicalRecord['connectorBindings'][number],
  key: string,
): MutablePort {
  const endpoint = binding.endpoint;
  const networkId = binding.network === undefined ? undefined : String(binding.network);
  return {
    key,
    label: `${shortText(endpoint.connector, 48)} · ${shortText(endpoint.lane, 48)} · ${endpoint.color}`,
    ...(networkId === undefined ? {} : { networkId }),
    direction: binding.direction,
    recorded: true,
    connector: endpoint.connector,
    lane: endpoint.lane,
    ...(binding.nativeWireConnectorId === undefined
      ? {}
      : { nativeConnectorId: String(binding.nativeWireConnectorId) }),
    roles: [],
  };
}

function captureFocusedBinding(
  node: MutableNode,
  binding: EntityPhysicalRecord['connectorBindings'][number],
  collector: FocusPortCollector,
): void {
  const endpoint = binding.endpoint;
  const networkId = binding.network === undefined ? undefined : String(binding.network);
  const key = [
    endpoint.connector,
    endpoint.lane,
    networkId ?? 'unresolved',
    binding.nativeWireConnectorId ?? '',
  ].join('\u0000');
  if (networkId !== undefined) collector.physicalNetworks.add(networkId);
  if (collector.physicalKeys.has(key)) {
    const existing = collector.pagePortsByKey.get(key);
    if (existing !== undefined) {
      existing.direction = directionText([...existing.direction.split('/'), binding.direction]);
    }
    return;
  }
  collector.physicalKeys.add(key);
  const index = collector.physicalCount++;
  if (index < collector.start || index >= collector.end) return;
  const port = recordedPort(binding, key);
  port.incidenceIndex = index;
  node.ports.push(port);
  collector.pagePortsByKey.set(key, port);
  if (networkId !== undefined && !collector.pagePortsByNetwork.has(networkId)) {
    collector.pagePortsByNetwork.set(networkId, port);
  }
}

function captureFocusedRole(
  node: MutableNode,
  networkId: string,
  role: string,
  collector: FocusPortCollector,
): void {
  const existing = collector.pagePortsByNetwork.get(networkId);
  const direction = role.startsWith('Producer output') ? 'output' : 'input';
  if (existing !== undefined) {
    existing.direction = directionText([...existing.direction.split('/'), direction]);
    if (
      existing.roles.length < CIRCUIT_SCHEMATIC_LIMITS.rolesPerPort &&
      !existing.roles.includes(role)
    ) {
      existing.roles.push(shortText(role, 64));
    } else if (!existing.roles.includes(role)) {
      node.omittedRoleAnnotations += 1;
    }
    return;
  }
  if (collector.physicalNetworks.has(networkId)) return;
  const firstForNetwork = !collector.logicalNetworks.has(networkId);
  collector.logicalNetworks.add(networkId);
  if (!firstForNetwork) return;
  const index = collector.physicalCount + collector.logicalCount++;
  if (index < collector.start || index >= collector.end) return;
  const port: MutablePort = {
    key: `role:${networkId}`,
    label: 'Logical participation',
    networkId,
    direction,
    recorded: false,
    roles: [shortText(role, 64)],
    incidenceIndex: index,
  };
  node.ports.push(port);
  collector.pagePortsByNetwork.set(networkId, port);
}

function entityNode(
  entity: EntityPhysicalRecord,
  budget: PortBudget,
  focusPorts?: FocusPortCollector,
  placementOriginInstanceCount?: number,
  sourceOriginInstanceCount?: number,
): MutableNode {
  const node: MutableNode = {
    id: `entity:${entity.id}`,
    kind: 'entity',
    label: shortText(entity.prototypeName),
    subtitle: 'Entity',
    source: entity.provenance.source,
    ...(sourceOriginInstanceCount === undefined ? {} : { sourceOriginInstanceCount }),
    instancePath: shortPath(entity.provenance.instancePath),
    ...(entity.configuration === undefined
      ? {}
      : { configuration: entityConfigurationSummary(entity.configuration) }),
    ...(entity.placement === undefined ? {} : { placement: entity.placement }),
    ...(entity.placementOrigin === undefined ? {} : { placementOrigin: entity.placementOrigin }),
    ...(placementOriginInstanceCount === undefined ? {} : { placementOriginInstanceCount }),
    ports: [],
    facets: [],
    omittedPorts: 0,
    portCount: 0,
    omittedRoleAnnotations: 0,
    omittedFacets: 0,
  };
  if (focusPorts !== undefined) {
    for (const binding of entity.connectorBindings)
      captureFocusedBinding(node, binding, focusPorts);
    return node;
  }
  const index = new Map<string, MutablePort>();
  for (const binding of entity.connectorBindings) {
    const networkId = binding.network === undefined ? undefined : String(binding.network);
    const endpoint = binding.endpoint;
    const key = [
      endpoint.connector,
      endpoint.lane,
      networkId ?? 'unresolved',
      binding.nativeWireConnectorId ?? '',
    ].join('\u0000');
    const existing = index.get(key);
    if (existing !== undefined) {
      existing.direction = directionText([...existing.direction.split('/'), binding.direction]);
      continue;
    }
    if (budget.physicalKeys.has(key)) continue;
    budget.physicalKeys.add(key);
    node.portCount = (node.portCount ?? 0) + 1;
    if (networkId !== undefined) budget.physicalNetworks.add(networkId);
    if (budget.remaining <= 0) {
      node.omittedPorts += 1;
      continue;
    }
    const port = recordedPort(binding, key);
    index.set(key, port);
    node.ports.push(port);
    if (networkId !== undefined && !budget.byNetwork.has(networkId))
      budget.byNetwork.set(networkId, port);
    budget.remaining -= 1;
  }
  for (const port of node.ports) port.direction = directionText([port.direction]);
  return node;
}

function producerLabel(kind: CircuitProducerNode['kind']): string {
  switch (kind) {
    case 'arithmetic':
      return 'Arithmetic producer';
    case 'constant':
      return 'Constant producer';
    case 'decider':
      return 'Decider producer';
    case 'selector':
      return 'Selector producer';
  }
}

function producerNode(
  producer: CircuitProducerNode,
  ordinal?: number,
  placementOriginInstanceCount?: number,
  sourceOriginInstanceCount?: number,
): MutableNode {
  return {
    id: `producer:${producer.id}`,
    kind: 'producer',
    label: producerLabel(producer.kind),
    subtitle: ordinal === undefined ? 'Standalone producer' : `Standalone producer ${ordinal + 1}`,
    ...(producer.provenance.source === undefined ? {} : { source: producer.provenance.source }),
    ...(sourceOriginInstanceCount === undefined ? {} : { sourceOriginInstanceCount }),
    instancePath: shortPath(producer.provenance.instancePath),
    configuration: producerConfigurationSummary(producer),
    ...(producer.placement === undefined ? {} : { placement: producer.placement }),
    ...(producer.placementOrigin === undefined
      ? {}
      : { placementOrigin: producer.placementOrigin }),
    ...(placementOriginInstanceCount === undefined ? {} : { placementOriginInstanceCount }),
    ports: [],
    facets: [],
    omittedPorts: 0,
    portCount: 0,
    omittedRoleAnnotations: 0,
    omittedFacets: 0,
  };
}

function networkRefs(reference: LogicalNetworkRef): readonly string[] {
  return reference.refKind === 'single'
    ? [String(reference.network)]
    : [String(reference.networks[0]), String(reference.networks[1])];
}

function pushRole(target: MutableNode, networkId: string, role: string, budget: PortBudget): void {
  const existing = budget.byNetwork.get(networkId);
  const roleDirection = role.startsWith('Producer output') ? 'output' : 'input';
  if (existing !== undefined) {
    const directions = existing.direction === 'logical' ? [] : existing.direction.split('/');
    existing.direction = directionText([...directions, roleDirection]);
    if (
      existing.roles.length < CIRCUIT_SCHEMATIC_LIMITS.rolesPerPort &&
      !existing.roles.includes(role)
    ) {
      existing.roles.push(role);
    } else if (!existing.roles.includes(role)) {
      target.omittedRoleAnnotations += 1;
    }
    return;
  }
  if (budget.physicalNetworks.has(networkId)) {
    target.omittedRoleAnnotations += 1;
    return;
  }
  if (budget.logicalNetworks.has(networkId)) {
    target.omittedRoleAnnotations += 1;
    return;
  }
  budget.logicalNetworks.add(networkId);
  target.portCount = (target.portCount ?? 0) + 1;
  if (budget.remaining <= 0) {
    target.omittedPorts += 1;
    return;
  }
  target.ports.push({
    key: `role:${networkId}`,
    label: 'Logical participation',
    networkId,
    direction: roleDirection,
    recorded: false,
    roles: [shortText(role, 64)],
  });
  const added = target.ports[target.ports.length - 1];
  if (added !== undefined) budget.byNetwork.set(networkId, added);
  budget.remaining -= 1;
}

function addProducerRoles(
  target: MutableNode,
  producer: CircuitProducerNode,
  budget: PortBudget,
  focusPorts?: FocusPortCollector,
): void {
  let produced = 0;
  const addRef = (ref: LogicalNetworkRef, role: string): void => {
    for (const networkId of networkRefs(ref)) {
      if (produced++ >= MAX_PRODUCER_ROLES) {
        target.omittedRoleAnnotations += 1;
        continue;
      }
      if (focusPorts === undefined) pushRole(target, networkId, role, budget);
      else captureFocusedRole(target, networkId, role, focusPorts);
    }
  };
  const addOperand = (
    operand: { readonly kind: string } & Partial<LogicalNetworkRef>,
    role: string,
  ): void => {
    if (operand.kind === 'signal' || operand.kind === 'each')
      addRef(operand as LogicalNetworkRef, role);
  };

  if (producer.kind === 'arithmetic') {
    addOperand(producer.config.left, 'Arithmetic left input');
    addOperand(producer.config.right, 'Arithmetic right input');
  } else if (producer.kind === 'selector') {
    addRef(producer.config.input, 'Selector input');
  } else if (producer.kind === 'decider') {
    const pending: LogicalDeciderCondition[] = [producer.config.condition];
    let visited = 0;
    while (pending.length > 0 && visited < MAX_DECIDER_NODES) {
      const condition = pending.pop();
      if (condition === undefined) break;
      visited += 1;
      if (condition.kind === 'and' || condition.kind === 'or') {
        for (const child of condition.conditions) {
          if (pending.length + visited >= MAX_DECIDER_NODES) {
            target.omittedRoleAnnotations += 1;
            break;
          }
          pending.push(child);
        }
        continue;
      }
      const left = condition.left;
      if (left.kind === 'signal' || left.kind === 'wildcard')
        addRef(left, 'Decider condition input');
      const right = condition.right;
      if (right.kind === 'signal' || right.kind === 'wildcard')
        addRef(right, 'Decider condition input');
    }
    if (pending.length > 0) target.omittedRoleAnnotations += pending.length;
    const outputGroups = [
      producer.config.outputs ?? [],
      producer.config.elseOutputs ?? [],
    ] as const;
    let outputIndex = 0;
    for (const outputs of outputGroups) {
      for (const output of outputs) {
        outputIndex += 1;
        if (output.input !== undefined) addRef(output.input, `Decider output input ${outputIndex}`);
      }
    }
  }
  producer.destinations.forEach((networkId, index) => {
    if (produced++ < MAX_PRODUCER_ROLES) {
      const role = `Producer output ${index + 1}`;
      if (focusPorts === undefined) pushRole(target, String(networkId), role, budget);
      else captureFocusedRole(target, String(networkId), role, focusPorts);
    } else target.omittedRoleAnnotations += 1;
  });
}

function networkNode(
  id: string,
  name: string | undefined,
  color: 'red' | 'green',
  ordinal: number,
  provenance: { readonly source?: SourceSpan; readonly instancePath: readonly string[] },
): MutableNode {
  const label =
    name === undefined || name.length === 0 ? `Network ${ordinal + 1}` : shortText(name);
  return {
    id: `network:${id}`,
    kind: 'network',
    label,
    subtitle: `${color.toUpperCase()} network junction`,
    networkColor: color,
    ...(provenance.source === undefined ? {} : { source: provenance.source }),
    instancePath: shortPath(provenance.instancePath),
    ports: [],
    facets: [],
    aliasCount: 0,
    participantCount: 0,
    omittedPorts: 0,
    portCount: 0,
    omittedRoleAnnotations: 0,
    omittedFacets: 0,
    omittedAliases: 0,
  };
}

function networkOffset(id: number, pageSize: number): number {
  return Math.max(0, Math.floor(id)) * pageSize;
}

function mutableToReadonly(node: MutableNode): SchematicNode {
  return {
    ...node,
    ports: node.ports.map((port) => ({ ...port, roles: [...port.roles] })),
    facets: [...node.facets],
    instancePath: [...node.instancePath],
  };
}

function addAlias(node: MutableNode, alias: string): void {
  node.aliasCount = (node.aliasCount ?? 0) + 1;
  if (node.facets.length < CIRCUIT_SCHEMATIC_LIMITS.aliasesPerNetwork) {
    node.facets.push(`Alias: ${shortText(alias)}`);
  } else {
    node.omittedAliases = (node.omittedAliases ?? 0) + 1;
  }
}

function buildWireEdges(
  artifact: SourceCircuitArtifact,
  deviceByEntity: ReadonlyMap<string, MutableNode>,
  deviceByProducer: ReadonlyMap<string, MutableNode>,
  page: number,
): { readonly edges: readonly SchematicEdge[]; readonly total: number; readonly omitted: number } {
  const ir = artifact.execution.circuit.ir;
  const mandatory = ir.mandatoryCircuitWires ?? [];
  const copper = ir.copperWires ?? [];
  const total = mandatory.length + copper.length;
  const start = networkOffset(page, CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage);
  const end = Math.min(total, start + CIRCUIT_SCHEMATIC_LIMITS.wiresPerPage);
  const wantedProducers = new Set<string>();
  const selected: { readonly kind: 'mandatory' | 'copper'; readonly index: number }[] = [];
  for (let index = start; index < end; index += 1) {
    if (index < mandatory.length) {
      selected.push({ kind: 'mandatory', index });
      const wire = mandatory[index];
      if (wire !== undefined) {
        if (wire.from.target.kind === 'producer')
          wantedProducers.add(String(wire.from.target.producerId));
        if (wire.to.target.kind === 'producer')
          wantedProducers.add(String(wire.to.target.producerId));
      }
    } else {
      selected.push({ kind: 'copper', index: index - mandatory.length });
    }
  }
  const producerEntityById = new Map<string, string>();
  const existingProducerIds = new Set<string>();
  if (wantedProducers.size <= MAX_WIRE_SCAN_TARGETS) {
    for (const producer of ir.producers) {
      const id = String(producer.id);
      if (wantedProducers.has(id)) {
        existingProducerIds.add(id);
        if (producer.entityId !== undefined) producerEntityById.set(id, String(producer.entityId));
      }
    }
  }
  const existingEntities = new Set<string>();
  const wantedEntities = new Set<string>();
  for (const edge of selected) {
    if (edge.kind === 'mandatory') {
      const wire = mandatory[edge.index];
      if (wire === undefined) continue;
      for (const endpoint of [wire.from, wire.to]) {
        if (endpoint.target.kind === 'entity') wantedEntities.add(String(endpoint.target.entityId));
        else {
          const entityId = producerEntityById.get(String(endpoint.target.producerId));
          if (entityId !== undefined) wantedEntities.add(entityId);
        }
      }
    } else {
      const wire = copper[edge.index];
      if (wire !== undefined) {
        wantedEntities.add(String(wire.from.entityId));
        wantedEntities.add(String(wire.to.entityId));
      }
    }
  }
  if (wantedEntities.size <= MAX_WIRE_SCAN_TARGETS) {
    for (const entity of ir.entities) {
      const id = String(entity.id);
      if (wantedEntities.has(id)) existingEntities.add(id);
    }
  }

  const resolveTarget = (
    kind: 'entity' | 'producer',
    rawId: string,
    nativeConnectorId: string,
  ): SchematicEdgeEndpoint => {
    const entityId = kind === 'entity' ? rawId : producerEntityById.get(rawId);
    if (entityId !== undefined) {
      const node = deviceByEntity.get(entityId);
      const exists = existingEntities.has(entityId) || node !== undefined;
      return {
        ...(node === undefined ? {} : { nodeId: node.id }),
        label: exists
          ? node === undefined
            ? 'Entity outside current page'
            : node.label
          : 'Missing Entity endpoint',
        nativeConnectorId,
        targetId: `entity:${entityId}`,
      };
    }
    if (kind === 'producer') {
      const node = deviceByProducer.get(rawId);
      return {
        ...(node === undefined ? {} : { nodeId: node.id }),
        label:
          node !== undefined
            ? node.label
            : existingProducerIds.has(rawId)
              ? 'Producer outside current page'
              : 'Missing Producer endpoint',
        nativeConnectorId,
        targetId: `producer:${rawId}`,
      };
    }
    return { label: 'Missing Entity endpoint', nativeConnectorId, targetId: `entity:${rawId}` };
  };

  const edges: SchematicEdge[] = [];
  for (const entry of selected) {
    if (entry.kind === 'mandatory') {
      const wire = mandatory[entry.index];
      if (wire === undefined) continue;
      const endpoint = (value: typeof wire.from): SchematicEdgeEndpoint =>
        resolveTarget(
          value.target.kind,
          String(value.target.kind === 'entity' ? value.target.entityId : value.target.producerId),
          String(value.nativeWireConnectorId),
        );
      edges.push({
        id: `circuit-wire:${entry.index}`,
        kind: 'mandatory-circuit-wire',
        from: endpoint(wire.from),
        to: endpoint(wire.to),
        source: wire.provenance.source,
      });
    } else {
      const wire = copper[entry.index];
      if (wire === undefined) continue;
      const endpoint = (value: typeof wire.from): SchematicEdgeEndpoint => {
        const id = String(value.entityId);
        const node = deviceByEntity.get(id);
        return {
          ...(node === undefined ? {} : { nodeId: node.id }),
          label:
            existingEntities.has(id) || node !== undefined
              ? node === undefined
                ? 'Entity outside current page'
                : node.label
              : 'Missing Entity endpoint',
          nativeConnectorId: String(value.nativeWireConnectorId),
          targetId: `entity:${id}`,
        };
      };
      edges.push({
        id: `copper-wire:${entry.index}`,
        kind: 'copper-wire',
        from: endpoint(wire.from),
        to: endpoint(wire.to),
        source: wire.provenance.source,
      });
    }
  }
  const omitted = Math.max(0, total - edges.length);
  return { edges, total, omitted };
}

export function buildCircuitSchematicScene(
  artifact: SourceCircuitArtifact,
  page: CircuitSchematicPage = { devices: 0, networks: 0, incidences: 0, wires: 0 },
): CircuitSchematicScene {
  const ir = artifact.execution.circuit.ir;
  const placementOriginCounts = new Map<string, number>();
  const sourceOriginCounts = new Map<string, number>();
  const countSourceOrigin = (source: SourceSpan | undefined): number | undefined => {
    if (source === undefined) return undefined;
    const key = JSON.stringify([source.fileId, source.start, source.end]);
    const count = (sourceOriginCounts.get(key) ?? 0) + 1;
    sourceOriginCounts.set(key, count);
    return count;
  };
  for (const entity of ir.entities) countSourceOrigin(entity.provenance.source);
  for (const producer of ir.producers) {
    if (producer.entityId === undefined) countSourceOrigin(producer.provenance.source);
  }
  const sourceOriginInstanceCount = (source: SourceSpan | undefined): number | undefined =>
    source === undefined
      ? undefined
      : sourceOriginCounts.get(JSON.stringify([source.fileId, source.start, source.end]));
  const countPlacementOrigin = (origin: PlacementOrigin | undefined): number | undefined => {
    if (origin?.source === undefined) return undefined;
    const key = JSON.stringify([origin.source.fileId, origin.source.start, origin.source.end]);
    const count = (placementOriginCounts.get(key) ?? 0) + 1;
    placementOriginCounts.set(key, count);
    return count;
  };
  for (const entity of ir.entities) countPlacementOrigin(entity.placementOrigin);
  for (const producer of ir.producers) {
    if (producer.entityId === undefined) countPlacementOrigin(producer.placementOrigin);
  }
  const placementOriginInstanceCount = (origin: PlacementOrigin | undefined): number | undefined =>
    origin?.source === undefined
      ? undefined
      : placementOriginCounts.get(
          JSON.stringify([origin.source.fileId, origin.source.start, origin.source.end]),
        );
  const deviceStart = networkOffset(page.devices, CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage);
  const deviceEnd = deviceStart + CIRCUIT_SCHEMATIC_LIMITS.devicesPerPage;
  let standaloneCount = 0;
  for (const producer of ir.producers) if (producer.entityId === undefined) standaloneCount += 1;
  const deviceCount = ir.entities.length + standaloneCount;
  const portBudgets = new Map<MutableNode, PortBudget>();
  const nodes: MutableNode[] = [];
  const deviceByEntity = new Map<string, MutableNode>();
  const deviceByProducer = new Map<string, MutableNode>();
  const focused = page.focusDeviceId;
  const focusedPortBudget = focused === undefined ? PORTS_PER_DEVICE_WINDOW : 0;
  const focusPorts =
    focused === undefined
      ? undefined
      : createFocusPortCollector(
          networkOffset(page.incidences, CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage),
        );
  if (focused?.startsWith('entity:')) {
    const wantedEntityId = focused.slice('entity:'.length);
    const entity = ir.entities.find((candidate) => String(candidate.id) === wantedEntityId);
    if (entity !== undefined) {
      const budget = createPortBudget(focusedPortBudget);
      const node = entityNode(
        entity,
        budget,
        focusPorts,
        placementOriginInstanceCount(entity.placementOrigin),
        sourceOriginInstanceCount(entity.provenance.source),
      );
      nodes.push(node);
      deviceByEntity.set(String(entity.id), node);
      portBudgets.set(node, budget);
    }
  } else if (focused?.startsWith('producer:')) {
    const wantedProducerId = focused.slice('producer:'.length);
    const producer = ir.producers.find((candidate) => String(candidate.id) === wantedProducerId);
    if (producer !== undefined && producer.entityId === undefined) {
      const node = producerNode(
        producer,
        undefined,
        placementOriginInstanceCount(producer.placementOrigin),
        sourceOriginInstanceCount(producer.provenance.source),
      );
      nodes.push(node);
      deviceByProducer.set(String(producer.id), node);
      portBudgets.set(node, createPortBudget(focusedPortBudget));
    } else if (producer?.entityId !== undefined) {
      const entity = ir.entities.find((candidate) => candidate.id === producer.entityId);
      if (entity !== undefined) {
        const budget = createPortBudget(focusedPortBudget);
        const node = entityNode(
          entity,
          budget,
          focusPorts,
          placementOriginInstanceCount(entity.placementOrigin),
          sourceOriginInstanceCount(entity.provenance.source),
        );
        nodes.push(node);
        deviceByEntity.set(String(entity.id), node);
        portBudgets.set(node, budget);
      }
    }
  } else {
    if (deviceStart < ir.entities.length) {
      const entityEnd = Math.min(ir.entities.length, deviceEnd);
      for (let index = deviceStart; index < entityEnd; index += 1) {
        const entity = ir.entities[index];
        if (entity === undefined) continue;
        const budget = createPortBudget(PORTS_PER_DEVICE_WINDOW);
        const node = entityNode(
          entity,
          budget,
          undefined,
          placementOriginInstanceCount(entity.placementOrigin),
          sourceOriginInstanceCount(entity.provenance.source),
        );
        nodes.push(node);
        deviceByEntity.set(String(entity.id), node);
        portBudgets.set(node, budget);
      }
    }
    if (deviceEnd > ir.entities.length) {
      const producerStart = Math.max(0, deviceStart - ir.entities.length);
      const producerEnd = Math.max(0, deviceEnd - ir.entities.length);
      let ordinal = 0;
      for (const producer of ir.producers) {
        if (producer.entityId !== undefined) continue;
        if (ordinal >= producerStart && ordinal < producerEnd) {
          const node = producerNode(
            producer,
            ordinal,
            placementOriginInstanceCount(producer.placementOrigin),
            sourceOriginInstanceCount(producer.provenance.source),
          );
          nodes.push(node);
          deviceByProducer.set(String(producer.id), node);
          portBudgets.set(node, createPortBudget(PORTS_PER_DEVICE_WINDOW));
        }
        ordinal += 1;
      }
    }
  }

  const visibleProducerIds = new Set(deviceByProducer.keys());
  for (const producer of ir.producers) {
    if (producer.entityId !== undefined) {
      const target = deviceByEntity.get(String(producer.entityId));
      if (target === undefined) continue;
      if (target.facets.length < CIRCUIT_SCHEMATIC_LIMITS.facetsPerEntity) {
        target.facets.push(
          `${producerLabel(producer.kind)} · ${producerConfigurationSummary(producer)}`,
        );
      } else {
        target.omittedFacets += 1;
      }
      addProducerRoles(
        target,
        producer,
        portBudgets.get(target) ?? createPortBudget(0),
        focusPorts,
      );
      deviceByProducer.set(String(producer.id), target);
    } else if (visibleProducerIds.has(String(producer.id))) {
      const target = deviceByProducer.get(String(producer.id));
      if (target !== undefined)
        addProducerRoles(
          target,
          producer,
          portBudgets.get(target) ?? createPortBudget(0),
          focusPorts,
        );
    }
  }
  if (focusPorts !== undefined) {
    const focusedNode = nodes[0];
    if (focusedNode !== undefined) {
      focusedNode.portCount = focusPorts.physicalCount + focusPorts.logicalCount;
      focusedNode.omittedPorts = 0;
    }
  }

  const networkStart = networkOffset(page.networks, CIRCUIT_SCHEMATIC_LIMITS.networksPerPage);
  const networkEnd = Math.min(
    ir.networks.length,
    networkStart + CIRCUIT_SCHEMATIC_LIMITS.networksPerPage,
  );
  const sourceNetworkNames = sourceFacingNetworkNames(artifact.plan, artifact.execution);
  const networkNodes: MutableNode[] = [];
  const networkById = new Map<string, MutableNode>();
  for (let index = networkStart; index < networkEnd; index += 1) {
    const resolved = ir.networks[index];
    if (resolved === undefined) continue;
    const node = networkNode(
      String(resolved.id),
      sourceNetworkNames.get(resolved.id) ?? resolved.name,
      resolved.color,
      index,
      resolved.provenance,
    );
    networkNodes.push(node);
    networkById.set(String(resolved.id), node);
  }
  for (const alias of artifact.plan.networkAliases ?? []) {
    try {
      const resolved = artifact.execution.network(alias.name);
      const target = networkById.get(String(resolved.id));
      if (target !== undefined) addAlias(target, alias.name);
    } catch {
      // Aliases without a current resolved Network are intentionally omitted.
    }
  }

  const totalNetworkCount = ir.networks.length;
  const allPorts: { readonly node: MutableNode; readonly port: MutablePort }[] = [];
  for (const node of nodes) {
    for (const port of node.ports) {
      if (port.incidenceIndex === undefined) port.incidenceIndex = allPorts.length;
      allPorts.push({ node, port });
    }
  }
  const incidenceStart =
    focusPorts === undefined
      ? networkOffset(page.incidences, CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage)
      : 0;
  const incidenceEnd = Math.min(
    allPorts.length,
    incidenceStart + CIRCUIT_SCHEMATIC_LIMITS.incidencesPerPage,
  );
  const incidenceEdges: SchematicEdge[] = [];
  const neededNetworks = new Set<string>();
  for (const { port } of allPorts)
    if (port.networkId !== undefined) neededNetworks.add(port.networkId);
  const networkDetails = new Map<
    string,
    { readonly label: string; readonly color: 'red' | 'green'; readonly name?: string }
  >();
  for (const resolved of ir.networks) {
    const id = String(resolved.id);
    if (neededNetworks.has(id)) {
      const name = sourceNetworkNames.get(resolved.id);
      networkDetails.set(id, {
        label: name === undefined ? 'Resolved network' : shortText(name),
        color: resolved.color,
        ...(name === undefined ? {} : { name }),
      });
    }
  }
  let participantSamples = 0;
  const maxParticipantSamples = 768;
  for (const { node, port } of allPorts) {
    if (port.networkId === undefined) continue;
    const details = networkDetails.get(port.networkId);
    if (details !== undefined) {
      port.networkLabel = details.label;
      port.color = details.color;
      if (details.name !== undefined) port.networkName = details.name;
      const network = networkById.get(port.networkId);
      if (network !== undefined) {
        const participantKey = `participant:${node.id}`;
        const existingParticipant = network.ports.find(
          (candidate) => candidate.key === participantKey,
        );
        if (existingParticipant !== undefined) {
          existingParticipant.direction = directionText([
            ...existingParticipant.direction.split('/'),
            ...port.direction.split('/'),
          ]);
        } else {
          network.participantCount = (network.participantCount ?? 0) + 1;
        }
        if (
          existingParticipant === undefined &&
          participantSamples < maxParticipantSamples &&
          network.ports.length < 32
        ) {
          network.ports.push({
            key: participantKey,
            label: node.label,
            targetNodeId: node.id,
            networkId: port.networkId,
            networkLabel: network.label,
            ...(details.name === undefined ? {} : { networkName: details.name }),
            ...(network.networkColor === undefined ? {} : { color: network.networkColor }),
            direction: port.direction,
            recorded: port.recorded,
            ...(port.connector === undefined ? {} : { connector: port.connector }),
            ...(port.lane === undefined ? {} : { lane: port.lane }),
            ...(port.nativeConnectorId === undefined
              ? {}
              : { nativeConnectorId: port.nativeConnectorId }),
            roles: [...port.roles],
          });
          participantSamples += 1;
        } else if (existingParticipant === undefined) {
          network.omittedPorts += 1;
        }
      }
    }
  }
  for (const network of networkNodes) network.portCount = network.participantCount ?? 0;
  for (let index = incidenceStart; index < incidenceEnd; index += 1) {
    const entry = allPorts[index];
    if (entry === undefined || entry.port.networkId === undefined) continue;
    const network = networkById.get(entry.port.networkId);
    const resolvedNetwork = networkDetails.get(entry.port.networkId);
    incidenceEdges.push({
      id: `incidence:${entry.port.incidenceIndex ?? index}`,
      kind: 'network-incidence',
      from: { nodeId: entry.node.id, label: entry.node.label },
      to: {
        ...(network === undefined ? {} : { nodeId: network.id }),
        label:
          network?.label ??
          (resolvedNetwork === undefined
            ? 'Unresolved network endpoint'
            : 'Network outside current page'),
        targetId: `network:${entry.port.networkId}`,
      },
      ...(entry.port.color === undefined ? {} : { color: entry.port.color }),
      direction: entry.port.direction,
      ...(entry.node.source === undefined ? {} : { source: entry.node.source }),
      detail: `${entry.port.label} · ${entry.port.direction}${entry.port.roles.length === 0 ? '' : ` · ${entry.port.roles.join(', ')}`}${entry.port.nativeConnectorId === undefined ? '' : ` · native ${entry.port.nativeConnectorId}`}`,
    });
  }
  const wireScene = buildWireEdges(artifact, deviceByEntity, deviceByProducer, page.wires);
  const readonlyNodes = [...nodes, ...networkNodes].map(mutableToReadonly);
  return {
    nodes: readonlyNodes,
    edges: [...incidenceEdges, ...wireScene.edges],
    selectedDevicePage: page.devices,
    selectedNetworkPage: page.networks,
    selectedIncidencePage: page.incidences,
    selectedWirePage: page.wires,
    deviceCount,
    networkCount: totalNetworkCount,
    incidenceCount:
      focusPorts === undefined
        ? allPorts.length
        : focusPorts.physicalCount + focusPorts.logicalCount,
    wireCount: wireScene.total,
    omittedIncidences: nodes.reduce((count, node) => count + node.omittedPorts, 0),
    omittedWireCount: wireScene.omitted,
    ...(focused === undefined ? {} : { focusedDeviceId: focused }),
  };
}
