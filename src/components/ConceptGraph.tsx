"use client";

import "@xyflow/react/dist/style.css";
import {
  Background,
  BaseEdge,
  Controls,
  type Edge,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import Link from "next/link";
import { stateColor, stateLabel } from "@/components/StateBadge";
import type { GraphMap } from "@/db/queries/graph";
import type { Box } from "@/lib/graph-layout";

type MapNode = GraphMap["nodes"][number] & Box;
type MapEdge = GraphMap["edges"][number] & { path: string };
type ConceptNode = Node<MapNode, "concept">;
type PrerequisiteEdge = Edge<{ path: string }, "prerequisite">;

const nodeTypes = { concept: ConceptNodeView };
const edgeTypes = { prerequisite: PrerequisiteEdgeView };

export function ConceptGraph({
  nodes,
  edges,
}: {
  nodes: MapNode[];
  edges: MapEdge[];
}) {
  return (
    <div className="absolute inset-0">
      <ReactFlow
        // Next.js keeps this page alive while it is hidden. A new key fits the
        // view again when concepts were added in the meantime.
        key={nodes.length}
        nodes={nodes.map((node) => ({
          id: node.id,
          type: "concept",
          position: { x: node.x, y: node.y },
          width: node.width,
          height: node.height,
          data: node,
        }))}
        edges={edges.map(({ prerequisiteId, conceptId, path }) => ({
          id: `${prerequisiteId}-${conceptId}`,
          source: prerequisiteId,
          target: conceptId,
          type: "prerequisite",
          data: { path },
          markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 },
        }))}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        className="[--xy-edge-stroke:var(--color-zinc-400)] dark:[--xy-edge-stroke:var(--color-zinc-500)]"
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        minZoom={0.1}
        nodesDraggable={false}
        nodesConnectable={false}
        // Each node holds a link, which takes the focus.
        nodesFocusable={false}
        edgesFocusable={false}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

function ConceptNodeView({ data }: NodeProps<ConceptNode>) {
  return (
    <>
      <Handle type="target" position={Position.Top} className="invisible" />
      <Link
        href={`/concepts/${data.id}`}
        className={`flex h-full flex-col items-center justify-center gap-0.5 rounded-xl border px-3 text-center shadow-sm hover:shadow-md ${stateColor(data.state)} ${data.isGoal ? "outline-2 outline-offset-2 outline-foreground" : ""}`}
      >
        <span className="line-clamp-2 text-sm font-semibold leading-tight">
          {data.title}
        </span>
        <span className="text-xs opacity-80">
          {data.isGoal ? "Goal · " : ""}
          {stateLabel(data.state)}
        </span>
      </Link>
      <Handle type="source" position={Position.Bottom} className="invisible" />
    </>
  );
}

function PrerequisiteEdgeView({
  data,
  markerEnd,
}: EdgeProps<PrerequisiteEdge>) {
  return data ? <BaseEdge path={data.path} markerEnd={markerEnd} /> : null;
}
