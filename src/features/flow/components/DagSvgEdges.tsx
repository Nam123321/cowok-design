// @story 04.1
// @implements AC-04
import React, { useMemo, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import {
  WorkbenchNode,
  WorkbenchTransition,
  WorkbenchCluster,
} from "../store/flow-workbench-store";
import { calculateCubicBezier, Point2D, PortType } from "../utils/dag-algorithms";
import {
  computeEdgeRoutingContext,
  deoverlapLabelPositions,
  routeTransitionEdge,
  type RoutedEdgeResult,
} from "../utils/dag-edge-router";
import { DagSvgDefs, DagTransitionEdge } from "./DagEdgeRenderers";

export interface DagSvgEdgesProps {
  nodes: WorkbenchNode[];
  transitions: WorkbenchTransition[];
  clusters: WorkbenchCluster[];
  selectedNodeId?: string | null;
  selectedTransitionId: string | null;
  onSelectTransition: (transitionId: string) => void;
  wiringSource: { nodeId: string; portType: PortType; startX: number; startY: number } | null;
  wiringCurrentPos: Point2D | null;
  nodeWidth: number;
  nodeHeight: number;
  nodeSizes?: Record<string, { width: number; height: number }>;
  edgeTiers?: Map<string, string>;
}

const CLUSTER_PADDING_X = 24;
const CLUSTER_PADDING_Y = 24;
const CLUSTER_HEADER_HEIGHT = 44;
const CLUSTER_CORNER_RADIUS = 12;
const SVG_CANVAS_EXTENT = "1px";
const DENSE_GRAPH_EDGE_THRESHOLD = 8;

function resolveClusterDisplayTitle(
  cluster: WorkbenchCluster,
  t: (key: string, fallback: string) => string
): string {
  if (
    cluster.id === "cluster-main" ||
    cluster.title === "__cluster_main__" ||
    cluster.title === "Luồng Chính (Main Flow)"
  ) {
    return t("flow.clusterMainTitle", "Luồng chính");
  }
  if (
    cluster.id === "cluster-fallback" ||
    cluster.title === "__cluster_fallback__" ||
    cluster.title === "Luồng Dự Phòng (IF NOT / Fallback)"
  ) {
    return t("flow.clusterFallbackTitle", "Nhánh ngoại lệ");
  }
  return cluster.title;
}

const DagClusterFrame: React.FC<{
  cluster: WorkbenchCluster;
  nodes: WorkbenchNode[];
  nodeWidth: number;
  nodeHeight: number;
  nodeSizes?: Record<string, { width: number; height: number }>;
}> = ({ cluster, nodes, nodeWidth, nodeHeight, nodeSizes }) => {
  const { t } = useTranslation();
  const clusterNodes = nodes.filter((n) => cluster.nodeIds.includes(n.id));
  if (clusterNodes.length === 0) return null;
  const displayTitle = resolveClusterDisplayTitle(cluster, t);
  const cMinX = Math.min(...clusterNodes.map((n) => n.posX)) - CLUSTER_PADDING_X;
  const cMaxX = Math.max(...clusterNodes.map((n) => n.posX + (nodeSizes?.[n.id]?.width ?? nodeWidth))) + CLUSTER_PADDING_X;
  const cMinY = Math.min(...clusterNodes.map((n) => n.posY)) - CLUSTER_HEADER_HEIGHT;
  const cMaxY = Math.max(...clusterNodes.map((n) => n.posY + (nodeSizes?.[n.id]?.height ?? nodeHeight))) + CLUSTER_PADDING_Y;
  return (
    <g className="dag-cluster-frame" data-cluster-id={cluster.id}>
      <rect
        x={cMinX}
        y={cMinY}
        width={cMaxX - cMinX}
        height={cMaxY - cMinY}
        rx={CLUSTER_CORNER_RADIUS}
        fill={cluster.color}
        fillOpacity="0.045"
        stroke={cluster.color}
        strokeWidth="1.5"
        strokeDasharray="6,4"
        strokeOpacity="0.45"
      />
      <text x={cMinX + 14} y={cMinY + 23} fill={cluster.color} fontSize="12" fontWeight="700" fontFamily="var(--font-sans)" opacity="0.9">
        {displayTitle}
      </text>
    </g>
  );
};

interface PreparedEdgeEntry {
  tr: WorkbenchTransition;
  source: WorkbenchNode;
  target: WorkbenchNode;
  routed: RoutedEdgeResult;
  isFocused: boolean;
  isDimmed: boolean;
  showLabel: boolean;
}

function buildSinglePreparedEdge(opts: {
  tr: WorkbenchTransition;
  nodeById: ReadonlyMap<string, WorkbenchNode>;
  routingCtx: ReturnType<typeof computeEdgeRoutingContext>;
  selectedNodeId?: string | null;
  selectedTransitionId: string | null;
  hoveredTransitionId: string | null;
  hasFocus: boolean;
  denseGraph: boolean;
}): PreparedEdgeEntry | null {
  const source = opts.nodeById.get(opts.tr.sourceNodeId);
  const target = opts.nodeById.get(opts.tr.targetNodeId);
  if (!source || !target) return null;
  const routed = routeTransitionEdge({ transition: opts.tr, source, target, ctx: opts.routingCtx });
  const isEndpointSelected = Boolean(opts.selectedNodeId && (source.id === opts.selectedNodeId || target.id === opts.selectedNodeId));
  const isFocused = opts.tr.id === opts.selectedTransitionId || opts.tr.id === opts.hoveredTransitionId || isEndpointSelected;
  const isDimmed = !isFocused && (opts.hasFocus || (routed.isCrossCluster && opts.denseGraph));
  const showLabel = isFocused || !routed.isCrossCluster || !opts.denseGraph;
  return { tr: opts.tr, source, target, routed, isFocused, isDimmed, showLabel };
}

function buildPreparedEdges(opts: {
  nodes: WorkbenchNode[];
  transitions: WorkbenchTransition[];
  nodeWidth: number;
  nodeHeight: number;
  nodeSizes?: Record<string, { width: number; height: number }>;
  selectedNodeId?: string | null;
  selectedTransitionId: string | null;
  hoveredTransitionId: string | null;
}): { ordered: PreparedEdgeEntry[]; labelPositions: Map<string, Point2D> } {
  const nodeById = new Map(opts.nodes.map((n) => [n.id, n]));
  const routingCtx = computeEdgeRoutingContext({
    nodes: opts.nodes,
    transitions: opts.transitions,
    defaultW: opts.nodeWidth,
    defaultH: opts.nodeHeight,
    nodeSizes: opts.nodeSizes,
  });
  const hasFocus = Boolean(opts.selectedNodeId || opts.selectedTransitionId || opts.hoveredTransitionId);
  const denseGraph = opts.transitions.length > DENSE_GRAPH_EDGE_THRESHOLD;
  const entries = opts.transitions
    .map((tr) => buildSinglePreparedEdge({ tr, nodeById, routingCtx, selectedNodeId: opts.selectedNodeId, selectedTransitionId: opts.selectedTransitionId, hoveredTransitionId: opts.hoveredTransitionId, hasFocus, denseGraph }))
    .filter((entry): entry is PreparedEdgeEntry => entry !== null);
  const ordered = [...entries.filter((e) => !e.isFocused), ...entries.filter((e) => e.isFocused)];
  const labelPositions = deoverlapLabelPositions(ordered.map((e) => ({ id: e.tr.id, pos: e.routed.midpoint, showLabel: e.showLabel && Boolean(e.tr.conditionLabel) })));
  return { ordered, labelPositions };
}

export const DagSvgEdges = React.memo(function DagSvgEdges(p: DagSvgEdgesProps) {
  const { t } = useTranslation();
  const [hoveredTransitionId, setHoveredTransitionId] = useState<string | null>(null);
  const wirePath =
    p.wiringSource && p.wiringCurrentPos
      ? calculateCubicBezier({ x: p.wiringSource.startX, y: p.wiringSource.startY }, p.wiringCurrentPos, p.wiringSource.portType, "in").d
      : null;
  const prepared = useMemo(
    () => buildPreparedEdges({ nodes: p.nodes, transitions: p.transitions, nodeWidth: p.nodeWidth, nodeHeight: p.nodeHeight, nodeSizes: p.nodeSizes, selectedNodeId: p.selectedNodeId, selectedTransitionId: p.selectedTransitionId, hoveredTransitionId }),
    [p.nodes, p.transitions, p.nodeWidth, p.nodeHeight, p.nodeSizes, p.selectedNodeId, p.selectedTransitionId, hoveredTransitionId]
  );

  return (
    <svg className="dag-svg-edges" aria-label={t("flow.dagEdges", "DAG Edges")} style={{ position: "absolute", left: 0, top: 0, width: SVG_CANVAS_EXTENT, height: SVG_CANVAS_EXTENT, overflow: "visible", pointerEvents: "none" }}>
      <DagSvgDefs />
      {p.clusters.map((c) => <DagClusterFrame key={c.id} cluster={c} nodes={p.nodes} nodeWidth={p.nodeWidth} nodeHeight={p.nodeHeight} nodeSizes={p.nodeSizes} />)}
      {prepared.ordered.map((item) => (
        <DagTransitionEdge
          key={item.tr.id}
          transition={item.tr}
          source={item.source}
          target={item.target}
          isSelected={p.selectedTransitionId === item.tr.id}
          onSelectTransition={p.onSelectTransition}
          nodeWidth={p.nodeWidth}
          nodeHeight={p.nodeHeight}
          sourceSize={p.nodeSizes?.[item.source.id]}
          targetSize={p.nodeSizes?.[item.target.id]}
          flowTier={p.edgeTiers?.get(item.tr.id)}
          routedCurve={item.routed}
          labelPos={prepared.labelPositions.get(item.tr.id)}
          isFocused={item.isFocused}
          isDimmed={item.isDimmed}
          showLabel={item.showLabel}
          onHoverChange={(hovered) => setHoveredTransitionId(hovered ? item.tr.id : null)}
        />
      ))}
      {wirePath && <path d={wirePath} fill="none" stroke="var(--action-primary)" strokeWidth="2" strokeDasharray="4,4" markerEnd="url(#arrow-main)" />}
    </svg>
  );
});
