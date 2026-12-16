// @story 04.1, 05.5
import type { Point2D } from "./dag-algorithms";
import {
  buildRoundedOrthogonalPath,
  deoverlapLabelPositions,
  isHorizontalStripBlocked,
  isVerticalStripBlocked,
  resolveEffectiveSourcePortType,
  type NodeRect,
  type RoutedEdgeResult,
} from "./dag-edge-path";

export {
  buildRoundedOrthogonalPath,
  deoverlapLabelPositions,
  resolveEffectiveSourcePortType,
  type NodeRect,
  type RoutedEdgeResult,
};

export interface EdgeLikeInput {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  edgeType?: string;
  conditionLabel?: string;
}

export interface EdgeRoutingContext {
  rectById: ReadonlyMap<string, NodeRect>;
  allRects: ReadonlyArray<NodeRect>;
  globalMinX: number;
  globalMaxX: number;
  srcFanout: ReadonlyMap<string, number>;
  dstFanout: ReadonlyMap<string, number>;
  laneByEdgeId: ReadonlyMap<string, number>;
}

interface RouteEdgeGeometry {
  src: NodeRect;
  dst: NodeRect;
  srcOff: number;
  dstOff: number;
  laneIdx: number;
  isCrossCluster: boolean;
}

const PORT_ARROW_GAP_PX = 6;
const GUTTER_MARGIN_PX = 40;
const GUTTER_LANE_STEP_PX = 14;
const PORT_FANOUT_STEP_PX = 12;
const MAX_PORT_OFFSET_PX = 28;
const VERTICAL_GAP_MIN_PX = 36;
const SAME_COL_TOLERANCE_PX = 140;
const HORIZONTAL_GAP_MIN_PX = 24;
const SAME_BAND_TOLERANCE_PX = 170;
const CORRIDOR_STEP_PX = 28;
const ESCAPE_CHANNEL_DY_PX = 18;
const LOCAL_HOP_MARGIN_PX = 22;
const LOOPBACK_DROP_BASE_PX = 76;
const LOOPBACK_DROP_STEP_PX = 22;
const LOOPBACK_HALF_OFFSET = 0.5;
const CUBIC_END_WEIGHT = 0.125;
const CUBIC_CTRL_WEIGHT = 0.375;
const HORIZONTAL_LANE_SHIFT_PX = 14;
const HALF_DIVISOR = 2;
const FALLBACK_NODE_W_PX = 256;
const FALLBACK_NODE_H_PX = 175;
const MAX_CORRIDOR_LANES = 6;
const MAX_LOOPBACK_LANES = 4;
const MAX_ESCAPE_LANES = 3;
const ESCAPE_LANE_STEP_PX = 8;
const HORIZ_STAGGER_MOD = 3;
const VERT_ALIGN_EPS_PX = 2;

function clampOffset(raw: number): number {
  return Math.max(-MAX_PORT_OFFSET_PX, Math.min(MAX_PORT_OFFSET_PX, raw));
}

function assignCenteredFanout(buckets: Map<string, string[]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const ids of buckets.values()) {
    const mid = (ids.length - 1) / HALF_DIVISOR;
    ids.forEach((edgeId, idx) => out.set(edgeId, clampOffset((idx - mid) * PORT_FANOUT_STEP_PX)));
  }
  return out;
}

export interface ComputeEdgeRoutingContextInput {
  nodes: ReadonlyArray<{ id: string; posX: number; posY: number; clusterId?: string; nodeType?: string }>;
  transitions: ReadonlyArray<EdgeLikeInput>;
  defaultW: number;
  defaultH: number;
  nodeSizes?: Record<string, { width: number; height: number }>;
}

export function computeEdgeRoutingContext(input: ComputeEdgeRoutingContextInput): EdgeRoutingContext {
  const { nodes, transitions, defaultW, defaultH, nodeSizes } = input;
  const rectById = new Map<string, NodeRect>();
  const allRects: NodeRect[] = [];
  for (const n of nodes) {
    const sz = nodeSizes?.[n.id];
    const rect: NodeRect = { id: n.id, x: n.posX, y: n.posY, w: sz?.width ?? defaultW, h: sz?.height ?? defaultH, clusterId: n.clusterId || "", nodeType: n.nodeType };
    rectById.set(n.id, rect);
    allRects.push(rect);
  }
  const srcBuckets = new Map<string, string[]>();
  const dstBuckets = new Map<string, string[]>();
  const corridorCounts = new Map<string, number>();
  const laneByEdgeId = new Map<string, number>();
  for (const tr of transitions) {
    const pushBucket = (map: Map<string, string[]>, key: string) => { const a = map.get(key) ?? []; a.push(tr.id); map.set(key, a); };
    pushBucket(srcBuckets, tr.sourceNodeId);
    pushBucket(dstBuckets, tr.targetNodeId);
    const s = rectById.get(tr.sourceNodeId);
    const t = rectById.get(tr.targetNodeId);
    const key = s && t && s.clusterId !== t.clusterId ? "cross" : "local";
    const laneIdx = corridorCounts.get(key) ?? 0;
    corridorCounts.set(key, laneIdx + 1);
    laneByEdgeId.set(tr.id, laneIdx);
  }
  return {
    rectById,
    allRects,
    globalMinX: allRects.length > 0 ? Math.min(...allRects.map((r) => r.x)) : 0,
    globalMaxX: allRects.length > 0 ? Math.max(...allRects.map((r) => r.x + r.w)) : defaultW,
    srcFanout: assignCenteredFanout(srcBuckets),
    dstFanout: assignCenteredFanout(dstBuckets),
    laneByEdgeId,
  };
}

function routeLoopbackEdge(src: NodeRect, dst: NodeRect, laneIdx: number): RoutedEdgeResult {
  const p0 = { x: src.x + src.w / HALF_DIVISOR, y: src.y + src.h };
  const p3 = { x: dst.x + dst.w / HALF_DIVISOR, y: dst.y + dst.h };
  const dropY = Math.max(p0.y, p3.y) + LOOPBACK_DROP_BASE_PX + (laneIdx % MAX_LOOPBACK_LANES) * LOOPBACK_DROP_STEP_PX;
  const spanX = Math.max(Math.abs(p0.x - p3.x) * LOOPBACK_HALF_OFFSET, LOOPBACK_DROP_BASE_PX);
  const c1 = { x: p0.x + spanX, y: dropY };
  const c2 = { x: p3.x - spanX, y: dropY };
  return {
    d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
    midpoint: { x: CUBIC_END_WEIGHT * (p0.x + p3.x) + CUBIC_CTRL_WEIGHT * (c1.x + c2.x), y: CUBIC_END_WEIGHT * (p0.y + p3.y) + CUBIC_CTRL_WEIGHT * (c1.y + c2.y) },
    routeKind: "loopback",
    laneIndex: laneIdx,
    isCrossCluster: Boolean(src.clusterId && dst.clusterId && src.clusterId !== dst.clusterId),
  };
}

function routeVerticalChildEdge(g: RouteEdgeGeometry): RoutedEdgeResult {
  const p0 = { x: g.src.x + g.src.w / HALF_DIVISOR + g.srcOff, y: g.src.y + g.src.h };
  const p3 = { x: g.dst.x + g.dst.w / HALF_DIVISOR + g.dstOff, y: g.dst.y - PORT_ARROW_GAP_PX };
  const midY = p0.y + (p3.y - p0.y) / HALF_DIVISOR;
  const waypoints = Math.abs(p0.x - p3.x) <= VERT_ALIGN_EPS_PX ? [p0, p3] : [p0, { x: p0.x, y: midY }, { x: p3.x, y: midY }, p3];
  return { d: buildRoundedOrthogonalPath(waypoints), midpoint: { x: (p0.x + p3.x) / HALF_DIVISOR, y: midY }, routeKind: "vertical-child", laneIndex: g.laneIdx, isCrossCluster: g.isCrossCluster };
}

function routeHorizontalForwardEdge(g: RouteEdgeGeometry): RoutedEdgeResult {
  const p0 = { x: g.src.x + g.src.w, y: g.src.y + g.src.h / HALF_DIVISOR + g.srcOff };
  const p3 = { x: g.dst.x - PORT_ARROW_GAP_PX, y: g.dst.y + g.dst.h / HALF_DIVISOR + g.dstOff };
  const laneDelta = ((g.laneIdx % HORIZ_STAGGER_MOD) - 1) * HORIZONTAL_LANE_SHIFT_PX;
  const midX = Math.max(p0.x + CORRIDOR_STEP_PX / HALF_DIVISOR, Math.min(p3.x - CORRIDOR_STEP_PX / HALF_DIVISOR, p0.x + (p3.x - p0.x) / HALF_DIVISOR + laneDelta));
  return {
    d: buildRoundedOrthogonalPath([p0, { x: midX, y: p0.y }, { x: midX, y: p3.y }, p3]),
    midpoint: { x: midX, y: (p0.y + p3.y) / HALF_DIVISOR },
    routeKind: "horizontal-forward",
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
  };
}

function chooseCorridorSide(src: NodeRect, dst: NodeRect, ctx: EdgeRoutingContext): "left" | "right" {
  const midCanvasX = (ctx.globalMinX + ctx.globalMaxX) / HALF_DIVISOR;
  const avgCenterX = (src.x + src.w / HALF_DIVISOR + dst.x + dst.w / HALF_DIVISOR) / HALF_DIVISOR;
  return avgCenterX <= midCanvasX || dst.x < src.x ? "left" : "right";
}

function buildExitFromSource(opts: { src: NodeRect; side: "left" | "right"; corridorX: number; yPort: number; laneIdx: number; allRects: ReadonlyArray<NodeRect> }) {
  const xPort = opts.side === "left" ? opts.src.x : opts.src.x + opts.src.w;
  if (!isHorizontalStripBlocked({ allRects: opts.allRects, srcId: opts.src.id, dstId: opts.src.id, spanStart: xPort, spanEnd: opts.corridorX, bandCoord: opts.yPort })) {
    return { startPt: { x: xPort, y: opts.yPort }, escapePts: [{ x: opts.corridorX, y: opts.yPort }] };
  }
  const topEscapeY = opts.src.y - ESCAPE_CHANNEL_DY_PX - (opts.laneIdx % MAX_ESCAPE_LANES) * ESCAPE_LANE_STEP_PX;
  const topStart = { x: opts.src.x + opts.src.w / HALF_DIVISOR, y: opts.src.y };
  return { startPt: topStart, escapePts: [{ x: topStart.x, y: topEscapeY }, { x: opts.corridorX, y: topEscapeY }] };
}

function buildEntryToTarget(opts: { dst: NodeRect; side: "left" | "right"; corridorX: number; yPort: number; laneIdx: number; allRects: ReadonlyArray<NodeRect> }): Point2D[] {
  const xEnd = opts.side === "left" ? opts.dst.x - PORT_ARROW_GAP_PX : opts.dst.x + opts.dst.w + PORT_ARROW_GAP_PX;
  if (!isHorizontalStripBlocked({ allRects: opts.allRects, srcId: opts.dst.id, dstId: opts.dst.id, spanStart: opts.corridorX, spanEnd: xEnd, bandCoord: opts.yPort })) {
    return [{ x: opts.corridorX, y: opts.yPort }, { x: xEnd, y: opts.yPort }];
  }
  const topApproachY = opts.dst.y - LOCAL_HOP_MARGIN_PX - (opts.laneIdx % MAX_ESCAPE_LANES) * ESCAPE_LANE_STEP_PX;
  const topTarget = { x: opts.dst.x + opts.dst.w / HALF_DIVISOR, y: opts.dst.y - PORT_ARROW_GAP_PX };
  return [{ x: opts.corridorX, y: topApproachY }, { x: topTarget.x, y: topApproachY }, topTarget];
}

function routeCorridorEdge(g: RouteEdgeGeometry, ctx: EdgeRoutingContext): RoutedEdgeResult {
  const side = chooseCorridorSide(g.src, g.dst, ctx);
  const offsetDist = GUTTER_MARGIN_PX + (g.laneIdx % MAX_CORRIDOR_LANES) * GUTTER_LANE_STEP_PX;
  const corridorX = side === "left" ? ctx.globalMinX - offsetDist : ctx.globalMaxX + offsetDist;
  const srcY = g.src.y + g.src.h / HALF_DIVISOR + g.srcOff;
  const dstY = g.dst.y + g.dst.h / HALF_DIVISOR + g.dstOff;
  const exit = buildExitFromSource({ src: g.src, side, corridorX, yPort: srcY, laneIdx: g.laneIdx, allRects: ctx.allRects });
  const entry = buildEntryToTarget({ dst: g.dst, side, corridorX, yPort: dstY, laneIdx: g.laneIdx, allRects: ctx.allRects });
  return {
    d: buildRoundedOrthogonalPath([exit.startPt, ...exit.escapePts, ...entry]),
    midpoint: { x: corridorX, y: (exit.escapePts[exit.escapePts.length - 1]!.y + entry[0]!.y) / HALF_DIVISOR },
    routeKind: side === "left" ? "corridor-left" : "corridor-right",
    corridorSide: side,
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
  };
}

function canRouteDirectVertical(g: RouteEdgeGeometry, allRects: ReadonlyArray<NodeRect>): boolean {
  const srcCx = g.src.x + g.src.w / HALF_DIVISOR;
  const dstCx = g.dst.x + g.dst.w / HALF_DIVISOR;
  if (g.dst.y < g.src.y + g.src.h + VERTICAL_GAP_MIN_PX) return false;
  if (!g.isCrossCluster && g.dst.nodeType === "modal") return true;
  if (Math.abs(srcCx - dstCx) > SAME_COL_TOLERANCE_PX) return false;
  return !isVerticalStripBlocked({ allRects, srcId: g.src.id, dstId: g.dst.id, spanStart: g.src.y + g.src.h, spanEnd: g.dst.y, bandCoord: (srcCx + dstCx) / HALF_DIVISOR });
}

function canRouteDirectHorizontal(g: RouteEdgeGeometry, allRects: ReadonlyArray<NodeRect>): boolean {
  const srcCy = g.src.y + g.src.h / HALF_DIVISOR;
  const dstCy = g.dst.y + g.dst.h / HALF_DIVISOR;
  if (g.dst.x < g.src.x + g.src.w + HORIZONTAL_GAP_MIN_PX) return false;
  if (Math.abs(srcCy - dstCy) > SAME_BAND_TOLERANCE_PX) return false;
  return !isHorizontalStripBlocked({ allRects, srcId: g.src.id, dstId: g.dst.id, spanStart: g.src.x + g.src.w, spanEnd: g.dst.x, bandCoord: (srcCy + dstCy) / HALF_DIVISOR });
}

export function routeTransitionEdge(opts: {
  transition: EdgeLikeInput;
  source: { id: string; posX: number; posY: number; nodeType?: string };
  target: { id: string; posX: number; posY: number; nodeType?: string };
  ctx: EdgeRoutingContext;
}): RoutedEdgeResult {
  const { transition, ctx } = opts;
  const src = ctx.rectById.get(opts.source.id) ?? { id: opts.source.id, x: opts.source.posX, y: opts.source.posY, w: FALLBACK_NODE_W_PX, h: FALLBACK_NODE_H_PX, clusterId: "", nodeType: opts.source.nodeType };
  const dst = ctx.rectById.get(opts.target.id) ?? { id: opts.target.id, x: opts.target.posX, y: opts.target.posY, w: FALLBACK_NODE_W_PX, h: FALLBACK_NODE_H_PX, clusterId: "", nodeType: opts.target.nodeType };
  const g: RouteEdgeGeometry = {
    src,
    dst,
    srcOff: ctx.srcFanout.get(transition.id) ?? 0,
    dstOff: ctx.dstFanout.get(transition.id) ?? 0,
    laneIdx: ctx.laneByEdgeId.get(transition.id) ?? 0,
    isCrossCluster: Boolean(src.clusterId && dst.clusterId && src.clusterId !== dst.clusterId),
  };
  if (transition.edgeType === "loopback") return routeLoopbackEdge(src, dst, g.laneIdx);
  if (canRouteDirectVertical(g, ctx.allRects)) return routeVerticalChildEdge(g);
  if (canRouteDirectHorizontal(g, ctx.allRects)) return routeHorizontalForwardEdge(g);
  return routeCorridorEdge(g, ctx);
}
