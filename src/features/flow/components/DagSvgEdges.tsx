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
  applyOrthogonalLineJumps,
  buildChamferedOrthogonalPath,
  buildRoundedOrthogonalPath,
  computeEdgeRoutingContext,
  deoverlapLabelPositions,
  routeTransitionEdge,
  type DagEdgeStyle,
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
  edgeStyle?: DagEdgeStyle;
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

function collectConnectedEdgeIds(opts: {
  transitions: ReadonlyArray<WorkbenchTransition>;
  selectedNodeId?: string | null;
  selectedTransitionId: string | null;
  hoveredTransitionId: string | null;
}): Set<string> {
  const focusEdgeId = opts.selectedTransitionId ?? opts.hoveredTransitionId;
  const seedNodeIds = new Set<string>();
  if (opts.selectedNodeId) seedNodeIds.add(opts.selectedNodeId);
  if (focusEdgeId) {
    const edge = opts.transitions.find((tr) => tr.id === focusEdgeId);
    if (edge) {
      seedNodeIds.add(edge.sourceNodeId);
      seedNodeIds.add(edge.targetNodeId);
    }
  }
  if (seedNodeIds.size === 0) return new Set();

  const outMap = new Map<string, WorkbenchTransition[]>();
  const inMap = new Map<string, WorkbenchTransition[]>();
  for (const tr of opts.transitions) {
    const outList = outMap.get(tr.sourceNodeId) ?? [];
    outList.push(tr);
    outMap.set(tr.sourceNodeId, outList);
    const inList = inMap.get(tr.targetNodeId) ?? [];
    inList.push(tr);
    inMap.set(tr.targetNodeId, inList);
  }

  const focusedEdges = new Set<string>();
  if (focusEdgeId) focusedEdges.add(focusEdgeId);
  const walk = (adj: Map<string, WorkbenchTransition[]>, nextNode: (tr: WorkbenchTransition) => string) => {
    const visitedNodes = new Set<string>(seedNodeIds);
    const queue = Array.from(seedNodeIds);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const tr of adj.get(curr) ?? []) {
        focusedEdges.add(tr.id);
        const nxt = nextNode(tr);
        if (!visitedNodes.has(nxt)) {
          visitedNodes.add(nxt);
          queue.push(nxt);
        }
      }
    }
  };
  walk(outMap, (tr) => tr.targetNodeId);
  walk(inMap, (tr) => tr.sourceNodeId);
  return focusedEdges;
}

function buildSinglePreparedEdge(opts: {
  tr: WorkbenchTransition;
  nodeById: ReadonlyMap<string, WorkbenchNode>;
  routed: RoutedEdgeResult;
  focusedEdgeIds: ReadonlySet<string>;
  hasFocus: boolean;
  denseGraph: boolean;
}): PreparedEdgeEntry | null {
  const source = opts.nodeById.get(opts.tr.sourceNodeId);
  const target = opts.nodeById.get(opts.tr.targetNodeId);
  if (!source || !target) return null;
  const isFocused = opts.focusedEdgeIds.has(opts.tr.id);
  const isDimmed = !isFocused && (opts.hasFocus || (opts.routed.isCrossCluster && opts.denseGraph));
  const showLabel = isFocused || (!opts.hasFocus && (!opts.routed.isCrossCluster || !opts.denseGraph));
  return { tr: opts.tr, source, target, routed: opts.routed, isFocused, isDimmed, showLabel };
}

interface TrunkJunctionDot {
  key: string;
  x: number;
  y: number;
  isFocused: boolean;
  isDimmed: boolean;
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
  edgeStyle: DagEdgeStyle;
}): { ordered: PreparedEdgeEntry[]; labelPositions: Map<string, Point2D>; junctions: TrunkJunctionDot[] } {
  const nodeById = new Map(opts.nodes.map((n) => [n.id, n]));
  const routingCtx = computeEdgeRoutingContext({
    nodes: opts.nodes,
    transitions: opts.transitions,
    defaultW: opts.nodeWidth,
    defaultH: opts.nodeHeight,
    nodeSizes: opts.nodeSizes,
    edgeStyle: opts.edgeStyle,
  });
  const focusedEdgeIds = collectConnectedEdgeIds({
    transitions: opts.transitions,
    selectedNodeId: opts.selectedNodeId,
    selectedTransitionId: opts.selectedTransitionId,
    hoveredTransitionId: opts.hoveredTransitionId,
  });
  const hasFocus = focusedEdgeIds.size > 0 || Boolean(opts.selectedNodeId || opts.selectedTransitionId || opts.hoveredTransitionId);
  const denseGraph = opts.transitions.length > DENSE_GRAPH_EDGE_THRESHOLD;

  const baseRouted = opts.transitions
    .map((tr) => {
      const source = nodeById.get(tr.sourceNodeId);
      const target = nodeById.get(tr.targetNodeId);
      if (!source || !target) return null;
      return { tr, routed: routeTransitionEdge({ transition: tr, source, target, ctx: routingCtx }) };
    })
    .filter((item): item is { tr: WorkbenchTransition; routed: RoutedEdgeResult } => item !== null);

  const crossingInputs = baseRouted.map((item) => ({
    id: item.tr.id,
    sourceNodeId: item.tr.sourceNodeId,
    targetNodeId: item.tr.targetNodeId,
    waypoints: item.routed.waypoints,
  }));

  const entries = baseRouted
    .map((item, idx) => {
      const jumpedD = applyOrthogonalLineJumps(crossingInputs[idx]!, crossingInputs, opts.edgeStyle);
      const finalRouted = jumpedD ? { ...item.routed, d: jumpedD } : item.routed;
      return buildSinglePreparedEdge({
        tr: item.tr,
        nodeById,
        routed: finalRouted,
        focusedEdgeIds,
        hasFocus,
        denseGraph,
      });
    })
    .filter((entry): entry is PreparedEdgeEntry => entry !== null);

  const ordered = [...entries.filter((e) => !e.isFocused), ...entries.filter((e) => e.isFocused)];
  const labelPositions = deoverlapLabelPositions(ordered.map((e) => ({ id: e.tr.id, pos: e.routed.midpoint, showLabel: e.showLabel && Boolean(e.tr.conditionLabel) })));
  const junctionMap = new Map<string, TrunkJunctionDot>();
  for (const e of ordered) {
    const jp = e.routed.junctionPoint;
    if (!jp) continue;
    const key = `${Math.round(jp.x)}:${Math.round(jp.y)}`;
    const prev = junctionMap.get(key);
    junctionMap.set(key, {
      key,
      x: jp.x,
      y: jp.y,
      isFocused: Boolean(prev?.isFocused || e.isFocused),
      isDimmed: prev ? prev.isDimmed && e.isDimmed : e.isDimmed,
    });
  }
  return { ordered, labelPositions, junctions: Array.from(junctionMap.values()) };
}

function buildLiveWirePreviewPath(
  source: { portType: PortType; startX: number; startY: number },
  targetPos: Point2D,
  edgeStyle: DagEdgeStyle
): string {
  const p0 = { x: source.startX, y: source.startY };
  if (edgeStyle === "smooth") {
    return calculateCubicBezier(p0, targetPos, source.portType, "in").d;
  }
  const midX = (p0.x + targetPos.x) / 2;
  const midY = (p0.y + targetPos.y) / 2;
  const pts =
    source.portType === "out-branch" || source.portType === "out-top"
      ? [p0, { x: p0.x, y: midY }, { x: targetPos.x, y: midY }, targetPos]
      : [p0, { x: midX, y: p0.y }, { x: midX, y: targetPos.y }, targetPos];
  return edgeStyle === "chamfer45" ? buildChamferedOrthogonalPath(pts) : buildRoundedOrthogonalPath(pts);
}

export const DagSvgEdges = React.memo(function DagSvgEdges(p: DagSvgEdgesProps) {
  const { t } = useTranslation();
  const [hoveredTransitionId, setHoveredTransitionId] = useState<string | null>(null);
  const edgeStyle: DagEdgeStyle = p.edgeStyle ?? "branching";
  const wirePath =
    p.wiringSource && p.wiringCurrentPos
      ? buildLiveWirePreviewPath(p.wiringSource, p.wiringCurrentPos, edgeStyle)
      : null;
  const prepared = useMemo(
    () => buildPreparedEdges({ nodes: p.nodes, transitions: p.transitions, nodeWidth: p.nodeWidth, nodeHeight: p.nodeHeight, nodeSizes: p.nodeSizes, selectedNodeId: p.selectedNodeId, selectedTransitionId: p.selectedTransitionId, hoveredTransitionId, edgeStyle }),
    [p.nodes, p.transitions, p.nodeWidth, p.nodeHeight, p.nodeSizes, p.selectedNodeId, p.selectedTransitionId, hoveredTransitionId, edgeStyle]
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
      {prepared.junctions.map((j) => (
        <circle
          key={j.key}
          className="dag-trunk-junction-dot"
          cx={j.x}
          cy={j.y}
          r="3.2"
          fill="var(--action-primary)"
          opacity={j.isFocused ? 1 : j.isDimmed ? 0.18 : 0.85}
        />
      ))}
      {wirePath && <path d={wirePath} fill="none" stroke="var(--action-primary)" strokeWidth="2" strokeDasharray="4,4" markerEnd="url(#arrow-main)" />}
    </svg>
  );
});
