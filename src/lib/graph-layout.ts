import { graphlib, layout } from "@dagrejs/dagre";
import type { Edge } from "@/domain/graph";

const NODE_SIZE = { width: 200, height: 76 };

/** A rectangle. `x` and `y` are its top left corner. */
export type Box = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

/**
 * Places the nodes, with each prerequisite above its dependents. Each edge gets
 * an SVG path that goes around the other nodes.
 */
export function layoutGraph<N extends { id: string }, E extends Edge>(
  nodes: N[],
  edges: E[],
): { nodes: (N & Box)[]; edges: (E & { path: string })[] } {
  const graph = new graphlib.Graph()
    .setGraph({ rankdir: "TB", nodesep: 28, ranksep: 72 })
    .setDefaultEdgeLabel(() => ({}));
  for (const { id } of nodes) {
    graph.setNode(id, { ...NODE_SIZE });
  }
  for (const { prerequisiteId, conceptId } of edges) {
    graph.setEdge(prerequisiteId, conceptId);
  }
  layout(graph);

  return {
    nodes: nodes.map((node) => {
      const center = graph.node(node.id);
      return {
        ...node,
        ...NODE_SIZE,
        x: center.x - NODE_SIZE.width / 2,
        y: center.y - NODE_SIZE.height / 2,
      };
    }),
    edges: edges.map((edge) => ({
      ...edge,
      path: toPath(graph.edge(edge.prerequisiteId, edge.conceptId).points),
    })),
  };
}

/** A line from the first to the last point, with the points between as bends. */
function toPath(points: Point[]): string {
  const [start, ...rest] = points;
  const end = rest.pop()!;
  const bends = rest.map((point, i) => {
    const next = rest[i + 1];
    const stop = next
      ? { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }
      : end;
    return `Q ${point.x} ${point.y} ${stop.x} ${stop.y}`;
  });
  return [`M ${start.x} ${start.y}`, ...bends, `L ${end.x} ${end.y}`].join(" ");
}
