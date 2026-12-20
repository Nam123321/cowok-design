// @story 04.1, 05.5
import { calculateCubicBezier, type Point2D } from "./dag-algorithms";
import {
  applyOrthogonalLineJumps,
  buildChamferedOrthogonalPath,
  buildRoundedOrthogonalPath,
  deoverlapLabelPositions,
  isHorizontalStripBlocked,
  isVerticalStripBlocked,
  resolveEffectiveSourcePortType,
  simplifyOrthogonalPoints,
  type CrossingEdgeInput,
  type DagEdgeStyle,
  type NodeRect,
  type RoutedEdgeResult,
} from "./dag-edge-path";

export {
  applyOrthogonalLineJumps,
  buildChamferedOrthogonalPath,
  buildRoundedOrthogonalPath,
  deoverlapLabelPositions,
  resolveEffectiveSourcePortType,
  type CrossingEdgeInput,
  type DagEdgeStyle,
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
  horizTrunkXBySource: ReadonlyMap<string, number>;
  vertTrunkYBySource: ReadonlyMap<string, number>;
  edgeStyle: DagEdgeStyle;
}

interface RouteEdgeGeometry {
  src: NodeRect;
  dst: NodeRect;
  srcOff: number;
  dstOff: number;
  laneIdx: number;
  isCrossCluster: boolean;
  edgeStyle: DagEdgeStyle;
  sharedTrunkX?: number;
  sharedTrunkY?: number;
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
const LOOPBACK_ORTHO_DROP_BASE_PX = 52;
const LOOPBACK_DROP_STEP_PX = 20;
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
const HORIZ_TRUNK_RATIO = 0.4;
const HORIZ_TRUNK_MIN_DX = 16;
const HORIZ_TRUNK_MAX_DX = 42;
const VERT_TRUNK_RATIO = 0.45;
const VERT_TRUNK_MIN_DY = 14;
const VERT_TRUNK_MAX_DY = 36;
const SMOOTH_CORRIDOR_RADIUS_PX = 20;
const ORTHO_CORNER_RADIUS_PX = 6;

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

function formatByStyle(rawWaypoints: Point2D[], edgeStyle: DagEdgeStyle, radiusOverride?: number): { d: string; waypoints: Point2D[] } {
  const waypoints = simplifyOrthogonalPoints(rawWaypoints);
  if (edgeStyle === "chamfer45") {
    return { d: buildChamferedOrthogonalPath(waypoints), waypoints };
  }
  return { d: buildRoundedOrthogonalPath(waypoints, radiusOverride ?? ORTHO_CORNER_RADIUS_PX), waypoints };
}

function isDirectVerticalCandidate(src: NodeRect, dst: NodeRect, allRects: ReadonlyArray<NodeRect>): boolean {
  const isCrossCluster = Boolean(src.clusterId && dst.clusterId && src.clusterId !== dst.clusterId);
  const srcCx = src.x + src.w / HALF_DIVISOR;
  const dstCx = dst.x + dst.w / HALF_DIVISOR;
  if (dst.y < src.y + src.h + VERTICAL_GAP_MIN_PX) return false;
  if (!isCrossCluster && dst.nodeType === "modal") return true;
  if (Math.abs(srcCx - dstCx) > SAME_COL_TOLERANCE_PX) return false;
  return !isVerticalStripBlocked({ allRects, srcId: src.id, dstId: dst.id, spanStart: src.y + src.h, spanEnd: dst.y, bandCoord: (srcCx + dstCx) / HALF_DIVISOR });
}

function isDirectHorizontalCandidate(src: NodeRect, dst: NodeRect, allRects: ReadonlyArray<NodeRect>): boolean {
  const srcCy = src.y + src.h / HALF_DIVISOR;
  const dstCy = dst.y + dst.h / HALF_DIVISOR;
  if (dst.x < src.x + src.w + HORIZONTAL_GAP_MIN_PX) return false;
  if (Math.abs(srcCy - dstCy) > SAME_BAND_TOLERANCE_PX) return false;
  return !isHorizontalStripBlocked({ allRects, srcId: src.id, dstId: dst.id, spanStart: src.x + src.w, spanEnd: dst.x, bandCoord: (srcCy + dstCy) / HALF_DIVISOR });
}

function computeSharedTrunks(opts: {
  transitions: ReadonlyArray<EdgeLikeInput>;
  rectById: ReadonlyMap<string, NodeRect>;
  allRects: ReadonlyArray<NodeRect>;
}) {
  const horizTargets = new Map<string, NodeRect[]>();
  const vertTargets = new Map<string, NodeRect[]>();
  for (const tr of opts.transitions) {
    if (tr.edgeType === "loopback") continue;
    const src = opts.rectById.get(tr.sourceNodeId);
    const dst = opts.rectById.get(tr.targetNodeId);
    if (!src || !dst) continue;
    if (isDirectVerticalCandidate(src, dst, opts.allRects)) {
      const list = vertTargets.get(src.id) ?? [];
      list.push(dst);
      vertTargets.set(src.id, list);
    } else if (isDirectHorizontalCandidate(src, dst, opts.allRects)) {
      const list = horizTargets.get(src.id) ?? [];
      list.push(dst);
      horizTargets.set(src.id, list);
    }
  }
  const horizTrunkXBySource = new Map<string, number>();
  for (const [srcId, targets] of horizTargets.entries()) {
    if (targets.length < HALF_DIVISOR) continue;
    const src = opts.rectById.get(srcId);
    if (!src) continue;
    const srcRight = src.x + src.w;
    const minDstLeft = Math.min(...targets.map((d) => d.x - PORT_ARROW_GAP_PX));
    const span = Math.max(0, minDstLeft - srcRight);
    const dx = Math.min(span / HALF_DIVISOR, Math.max(HORIZ_TRUNK_MIN_DX, Math.min(HORIZ_TRUNK_MAX_DX, span * HORIZ_TRUNK_RATIO)));
    if (dx >= ORTHO_CORNER_RADIUS_PX) horizTrunkXBySource.set(srcId, srcRight + dx);
  }
  const vertTrunkYBySource = new Map<string, number>();
  for (const [srcId, targets] of vertTargets.entries()) {
    if (targets.length < HALF_DIVISOR) continue;
    const src = opts.rectById.get(srcId);
    if (!src) continue;
    const srcBottom = src.y + src.h;
    const minDstTop = Math.min(...targets.map((d) => d.y - PORT_ARROW_GAP_PX));
    const span = Math.max(0, minDstTop - srcBottom);
    const dy = Math.min(span / HALF_DIVISOR, Math.max(VERT_TRUNK_MIN_DY, Math.min(VERT_TRUNK_MAX_DY, span * VERT_TRUNK_RATIO)));
    if (dy >= ORTHO_CORNER_RADIUS_PX) vertTrunkYBySource.set(srcId, srcBottom + dy);
  }
  return { horizTrunkXBySource, vertTrunkYBySource };
}

export interface ComputeEdgeRoutingContextInput {
  nodes: ReadonlyArray<{ id: string; posX: number; posY: number; clusterId?: string; nodeType?: string }>;
  transitions: ReadonlyArray<EdgeLikeInput>;
  defaultW: number;
  defaultH: number;
  nodeSizes?: Record<string, { width: number; height: number }>;
  edgeStyle?: DagEdgeStyle;
}

export function computeEdgeRoutingContext(input: ComputeEdgeRoutingContextInput): EdgeRoutingContext {
  const { nodes, transitions, defaultW, defaultH, nodeSizes, edgeStyle = "branching" } = input;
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
  const trunks = computeSharedTrunks({ transitions, rectById, allRects });
  return {
    rectById,
    allRects,
    globalMinX: allRects.length > 0 ? Math.min(...allRects.map((r) => r.x)) : 0,
    globalMaxX: allRects.length > 0 ? Math.max(...allRects.map((r) => r.x + r.w)) : defaultW,
    srcFanout: assignCenteredFanout(srcBuckets),
    dstFanout: assignCenteredFanout(dstBuckets),
    laneByEdgeId,
    horizTrunkXBySource: trunks.horizTrunkXBySource,
    vertTrunkYBySource: trunks.vertTrunkYBySource,
    edgeStyle,
  };
}

function routeLoopbackEdge(src: NodeRect, dst: NodeRect, laneIdx: number, edgeStyle: DagEdgeStyle): RoutedEdgeResult {
  const isCrossCluster = Boolean(src.clusterId && dst.clusterId && src.clusterId !== dst.clusterId);
  if (edgeStyle === "smooth") {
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
      isCrossCluster,
    };
  }
  const p0 = { x: src.x + src.w / HALF_DIVISOR, y: src.y + src.h };
  const p3 = { x: dst.x + dst.w / HALF_DIVISOR, y: dst.y + dst.h + PORT_ARROW_GAP_PX };
  const dropY = Math.max(src.y + src.h, dst.y + dst.h) + LOOPBACK_ORTHO_DROP_BASE_PX + (laneIdx % MAX_LOOPBACK_LANES) * LOOPBACK_DROP_STEP_PX;
  const formatted = formatByStyle([p0, { x: p0.x, y: dropY }, { x: p3.x, y: dropY }, p3], edgeStyle);
  return {
    d: formatted.d,
    waypoints: formatted.waypoints,
    midpoint: { x: (p0.x + p3.x) / HALF_DIVISOR, y: dropY },
    routeKind: "loopback",
    laneIndex: laneIdx,
    isCrossCluster,
  };
}

function routeVerticalChildEdge(g: RouteEdgeGeometry): RoutedEdgeResult {
  const srcCenterX = g.src.x + g.src.w / HALF_DIVISOR;
  const p0 = { x: g.sharedTrunkY !== undefined ? srcCenterX : srcCenterX + g.srcOff, y: g.src.y + g.src.h };
  const p3 = { x: g.dst.x + g.dst.w / HALF_DIVISOR + g.dstOff, y: g.dst.y - PORT_ARROW_GAP_PX };
  if (g.edgeStyle === "smooth") {
    const bez = calculateCubicBezier(p0, p3, "out-branch", "in-top");
    return { d: bez.d, midpoint: bez.midpoint, routeKind: "vertical-child", laneIndex: g.laneIdx, isCrossCluster: g.isCrossCluster };
  }
  const midY = g.sharedTrunkY ?? (p0.y + (p3.y - p0.y) / HALF_DIVISOR);
  const rawPts = Math.abs(p0.x - p3.x) <= VERT_ALIGN_EPS_PX ? [p0, p3] : [p0, { x: p0.x, y: midY }, { x: p3.x, y: midY }, p3];
  const formatted = formatByStyle(rawPts, g.edgeStyle);
  const hasTrunk = g.sharedTrunkY !== undefined && Math.abs(p0.x - p3.x) > VERT_ALIGN_EPS_PX;
  return {
    d: formatted.d,
    waypoints: formatted.waypoints,
    midpoint: { x: (p0.x + p3.x) / HALF_DIVISOR, y: midY },
    routeKind: "vertical-child",
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
    ...(hasTrunk ? { junctionPoint: { x: p0.x, y: midY } } : {}),
  };
}

function routeHorizontalForwardEdge(g: RouteEdgeGeometry): RoutedEdgeResult {
  const srcCenterY = g.src.y + g.src.h / HALF_DIVISOR;
  const p0 = { x: g.src.x + g.src.w, y: g.sharedTrunkX !== undefined ? srcCenterY : srcCenterY + g.srcOff };
  const p3 = { x: g.dst.x - PORT_ARROW_GAP_PX, y: g.dst.y + g.dst.h / HALF_DIVISOR + g.dstOff };
  if (g.edgeStyle === "smooth") {
    const bez = calculateCubicBezier(p0, p3, "out-main", "in");
    return { d: bez.d, midpoint: bez.midpoint, routeKind: "horizontal-forward", laneIndex: g.laneIdx, isCrossCluster: g.isCrossCluster };
  }
  const laneDelta = ((g.laneIdx % HORIZ_STAGGER_MOD) - 1) * HORIZONTAL_LANE_SHIFT_PX;
  const midX =
    g.sharedTrunkX ??
    Math.max(p0.x + CORRIDOR_STEP_PX / HALF_DIVISOR, Math.min(p3.x - CORRIDOR_STEP_PX / HALF_DIVISOR, p0.x + (p3.x - p0.x) / HALF_DIVISOR + laneDelta));
  const rawPts = Math.abs(p0.y - p3.y) <= VERT_ALIGN_EPS_PX ? [p0, p3] : [p0, { x: midX, y: p0.y }, { x: midX, y: p3.y }, p3];
  const formatted = formatByStyle(rawPts, g.edgeStyle);
  const hasTrunk = g.sharedTrunkX !== undefined && Math.abs(p0.y - p3.y) > VERT_ALIGN_EPS_PX;
  return {
    d: formatted.d,
    waypoints: formatted.waypoints,
    midpoint: { x: midX, y: (p0.y + p3.y) / HALF_DIVISOR },
    routeKind: "horizontal-forward",
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
    ...(hasTrunk ? { junctionPoint: { x: midX, y: p0.y } } : {}),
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
  const formatted = formatByStyle(
    [exit.startPt, ...exit.escapePts, ...entry],
    g.edgeStyle,
    g.edgeStyle === "smooth" ? SMOOTH_CORRIDOR_RADIUS_PX : ORTHO_CORNER_RADIUS_PX
  );
  return {
    d: formatted.d,
    waypoints: formatted.waypoints,
    midpoint: { x: corridorX, y: (exit.escapePts[exit.escapePts.length - 1]!.y + entry[0]!.y) / HALF_DIVISOR },
    routeKind: side === "left" ? "corridor-left" : "corridor-right",
    corridorSide: side,
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
  };
}

function isSameBandHopCandidate(src: NodeRect, dst: NodeRect): boolean {
  if (src.id === dst.id) return false;
  const srcCy = src.y + src.h / HALF_DIVISOR;
  const dstCy = dst.y + dst.h / HALF_DIVISOR;
  return Math.abs(srcCy - dstCy) <= SAME_BAND_TOLERANCE_PX;
}

function routeSameBandHopEdge(g: RouteEdgeGeometry, allRects: ReadonlyArray<NodeRect>): RoutedEdgeResult {
  const minX = Math.min(g.src.x, g.dst.x);
  const maxX = Math.max(g.src.x + g.src.w, g.dst.x + g.dst.w);
  const maxY = Math.max(g.src.y + g.src.h, g.dst.y + g.dst.h);
  const baseMinY = Math.min(g.src.y, g.dst.y);
  let ceilingY = baseMinY;
  for (const r of allRects) {
    if (r.x + r.w >= minX && r.x <= maxX && r.y <= maxY && r.y + r.h >= baseMinY - VERTICAL_GAP_MIN_PX) {
      ceilingY = Math.min(ceilingY, r.y);
    }
  }
  const laneSlot = g.laneIdx % MAX_CORRIDOR_LANES;
  const hopClearance = LOCAL_HOP_MARGIN_PX + laneSlot * ESCAPE_LANE_STEP_PX;
  let guard = 0;
  while (guard < MAX_CORRIDOR_LANES * 2) {
    const tentativeHopY = ceilingY - hopClearance;
    let raised = false;
    for (const r of allRects) {
      if (r.id === g.src.id || r.id === g.dst.id) continue;
      if (r.x + r.w >= minX && r.x <= maxX && r.y < ceilingY && r.y + r.h > tentativeHopY - 8) {
        if (r.y < ceilingY) {
          ceilingY = r.y;
          raised = true;
        }
      }
    }
    if (!raised) break;
    guard += 1;
  }
  const hopY = ceilingY - hopClearance;
  const p0 = { x: g.src.x + g.src.w / HALF_DIVISOR + g.srcOff, y: g.src.y };
  const p3 = { x: g.dst.x + g.dst.w / HALF_DIVISOR + g.dstOff, y: g.dst.y - PORT_ARROW_GAP_PX };
  if (g.edgeStyle === "smooth") {
    const c1 = { x: p0.x, y: hopY };
    const c2 = { x: p3.x, y: hopY };
    return {
      d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
      midpoint: {
        x: CUBIC_END_WEIGHT * (p0.x + p3.x) + CUBIC_CTRL_WEIGHT * (c1.x + c2.x),
        y: CUBIC_END_WEIGHT * (p0.y + p3.y) + CUBIC_CTRL_WEIGHT * (c1.y + c2.y),
      },
      routeKind: "same-band-hop",
      laneIndex: g.laneIdx,
      isCrossCluster: g.isCrossCluster,
    };
  }
  const formatted = formatByStyle([p0, { x: p0.x, y: hopY }, { x: p3.x, y: hopY }, p3], g.edgeStyle);
  return {
    d: formatted.d,
    waypoints: formatted.waypoints,
    midpoint: { x: (p0.x + p3.x) / HALF_DIVISOR, y: hopY },
    routeKind: "same-band-hop",
    laneIndex: g.laneIdx,
    isCrossCluster: g.isCrossCluster,
  };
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
    edgeStyle: ctx.edgeStyle,
    sharedTrunkX: ctx.horizTrunkXBySource.get(src.id),
    sharedTrunkY: ctx.vertTrunkYBySource.get(src.id),
  };
  if (transition.edgeType === "loopback") return routeLoopbackEdge(src, dst, g.laneIdx, ctx.edgeStyle);
  if (isDirectVerticalCandidate(src, dst, ctx.allRects)) return routeVerticalChildEdge(g);
  if (isDirectHorizontalCandidate(src, dst, ctx.allRects)) return routeHorizontalForwardEdge(g);
  if (isSameBandHopCandidate(src, dst)) return routeSameBandHopEdge(g, ctx.allRects);
  return routeCorridorEdge(g, ctx);
}
