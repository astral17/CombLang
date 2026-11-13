import type { SchematicEdge, SchematicNode } from './circuit-schematic-data.js';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface PositionedNode {
  readonly node: SchematicNode;
  readonly point: Point;
  readonly width: number;
  readonly height: number;
}

export interface PositionedEdge {
  readonly edge: SchematicEdge;
  readonly from: Point;
  readonly to: Point;
  readonly selfLoop: boolean;
  readonly path: {
    readonly start: Point;
    readonly control1: Point;
    readonly control2: Point;
    readonly end: Point;
  };
}

export interface CircuitSchematicLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly PositionedNode[];
  readonly edges: readonly PositionedEdge[];
}

const DEVICE_X = 690;
const NETWORK_X = 175;
const ROW_GAP = 78;
const SVG_MARGIN = 24;
const EDGE_MARKER_RADIUS = 8;

/** Places only the already bounded scene; it never forms device-to-device cliques. */
export function layoutCircuitSchematic(
  nodes: readonly SchematicNode[],
  edges: readonly SchematicEdge[],
): CircuitSchematicLayout {
  const positions = new Map<string, PositionedNode>();
  let deviceIndex = 0;
  let networkIndex = 0;
  for (const node of nodes) {
    const network = node.kind === 'network';
    const index = network ? networkIndex++ : deviceIndex++;
    const positioned: PositionedNode = {
      node,
      point: { x: network ? NETWORK_X : DEVICE_X, y: 58 + index * ROW_GAP },
      width: network ? 250 : 270,
      height: network ? 48 : 56,
    };
    positions.set(node.id, positioned);
  }

  const includeGeometry: Point[] = [];
  for (const positioned of positions.values()) {
    includeGeometry.push(
      {
        x: positioned.point.x - positioned.width / 2,
        y: positioned.point.y - positioned.height / 2,
      },
      {
        x: positioned.point.x + positioned.width / 2,
        y: positioned.point.y + positioned.height / 2,
      },
    );
  }
  const positionedEdges = edges.map((edge, index) => {
    const fromNode = positions.get(edge.from.nodeId ?? '');
    const toNode = positions.get(edge.to.nodeId ?? '');
    const from =
      edge.kind === 'network-incidence'
        ? (fromNode?.point ?? { x: 540, y: 64 + index * 16 })
        : (fromNode?.point ?? { x: 470, y: 56 + index * 18 });
    const to =
      edge.kind === 'network-incidence'
        ? (toNode?.point ?? { x: 535, y: from.y })
        : (toNode?.point ?? { x: 950, y: from.y });
    let path: PositionedEdge['path'];
    if (edge.kind === 'mandatory-circuit-wire' || edge.kind === 'copper-wire') {
      if (edge.from.nodeId !== undefined && edge.from.nodeId === edge.to.nodeId) {
        path = {
          start: { x: from.x + 30, y: from.y - 18 },
          control1: { x: from.x + 150, y: from.y - 100 },
          control2: { x: from.x + 150, y: from.y + 100 },
          end: { x: from.x + 30, y: from.y + 18 },
        };
      } else {
        const startX = edge.from.nodeId === undefined ? from.x : from.x + 135;
        const endX = edge.to.nodeId === undefined ? to.x : to.x + 135;
        const middle = (startX + endX) / 2;
        path = {
          start: { x: startX, y: from.y },
          control1: { x: middle, y: from.y },
          control2: { x: middle, y: to.y },
          end: { x: endX, y: to.y },
        };
      }
    } else {
      const startX = edge.from.nodeId === undefined ? from.x : from.x - 135;
      const endX = edge.to.nodeId === undefined ? to.x : to.x + 125;
      const middle = (startX + endX) / 2;
      path = {
        start: { x: startX, y: from.y },
        control1: { x: middle, y: from.y },
        control2: { x: middle, y: to.y },
        end: { x: endX, y: to.y },
      };
    }
    includeGeometry.push(
      path.start,
      path.control1,
      path.control2,
      path.end,
      { x: path.start.x + EDGE_MARKER_RADIUS, y: path.start.y + EDGE_MARKER_RADIUS },
      { x: path.end.x + EDGE_MARKER_RADIUS, y: path.end.y + EDGE_MARKER_RADIUS },
    );
    return {
      edge,
      from,
      to,
      selfLoop: edge.from.nodeId !== undefined && edge.from.nodeId === edge.to.nodeId,
      path,
    };
  });
  const maxX = includeGeometry.reduce((value, point) => Math.max(value, point.x), 0);
  const maxY = includeGeometry.reduce((value, point) => Math.max(value, point.y), 0);
  return {
    width: Math.max(1020, maxX + SVG_MARGIN),
    height: Math.max(260, maxY + SVG_MARGIN),
    nodes: [...positions.values()],
    edges: positionedEdges,
  };
}
