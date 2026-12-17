// @story 04.1, 05.5
import type { Point2D, PortType } from "./dag-algorithms";

export type DagEdgeStyle = "branching" | "chamfer45" | "smooth";

export interface NodeRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  clusterId: string;
  nodeType?: string;
}

export interface RoutedEdgeResult {
  d: string;
  midpoint: Point2D;
  routeKind: "vertical-child" | "horizontal-forward" | "same-band-hop" | "corridor-left" | "corridor-right" | "loopback";
  corridorSide?: "left" | "right";
  laneIndex: number;
  isCrossCluster: boolean;
  waypoints?: Point2D[];
  junctionPoint?: Point2D;
}

export interface StripCheckInput {
  allRects: ReadonlyArray<NodeRect>;
  srcId: string;
  dstId: string;
  spanStart: number;
  spanEnd: number;
  bandCoord: number;
}

const CORNER_RADIUS_PX = 6;
const CHAMFER_SIZE_PX = 10;
const HALF_DIVISOR = 2;
const COLLINEAR_EPS_PX = 0.5;
const COORD_ROUND_FACTOR = 10;
const STRIP_CLEARANCE_PX = 12;
const LABEL_MIN_DX_PX = 98;
const LABEL_MIN_DY_PX = 26;
const LABEL_STAGGER_Y_PX = 26;
const MAX_LABEL_NUDGE_ATTEMPTS = 8;
const LINE_JUMP_RADIUS_PX = 5;
const LINE_JUMP_END_CLEARANCE_PX = 16;
const LINE_JUMP_VERT_CLEARANCE_PX = 6;
const MAX_JUMPS_PER_SEGMENT = 6;
const CHAMFER_MAX_RATIO = 0.4;

export function simplifyOrthogonalPoints(pts: Point2D[]): Point2D[] {
  const dedup: Point2D[] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    const rx = Math.round(p.x * COORD_ROUND_FACTOR) / COORD_ROUND_FACTOR;
    const ry = Math.round(p.y * COORD_ROUND_FACTOR) / COORD_ROUND_FACTOR;
    if (!prev || Math.hypot(rx - prev.x, ry - prev.y) > COLLINEAR_EPS_PX) dedup.push({ x: rx, y: ry });
  }
  if (dedup.length <= HALF_DIVISOR) return dedup;
  const clean: Point2D[] = [dedup[0]!];
  for (let i = 1; i < dedup.length - 1; i += 1) {
    const a = clean[clean.length - 1]!;
    const b = dedup[i]!;
    const c = dedup[i + 1]!;
    const sameX = Math.abs(a.x - b.x) < COLLINEAR_EPS_PX && Math.abs(b.x - c.x) < COLLINEAR_EPS_PX;
    const sameY = Math.abs(a.y - b.y) < COLLINEAR_EPS_PX && Math.abs(b.y - c.y) < COLLINEAR_EPS_PX;
    if (!sameX && !sameY) clean.push(b);
  }
  clean.push(dedup[dedup.length - 1]!);
  return clean;
}

function appendOrthogonalSegment(opts: {
  cmds: string[];
  a: Point2D;
  b: Point2D;
  jumpXs?: number[];
}): void {
  const { cmds, a, b, jumpXs } = opts;
  if (!jumpXs || jumpXs.length === 0 || Math.abs(a.y - b.y) > COLLINEAR_EPS_PX) {
    cmds.push(`L ${b.x} ${b.y}`);
    return;
  }
  const goingRight = b.x > a.x;
  const r = LINE_JUMP_RADIUS_PX;
  const sweepFlag = goingRight ? 1 : 0;
  for (const cx of jumpXs) {
    const startX = goingRight ? cx - r : cx + r;
    const endX = goingRight ? cx + r : cx - r;
    cmds.push(`L ${startX} ${a.y} A ${r} ${r} 0 0 ${sweepFlag} ${endX} ${a.y}`);
  }
  cmds.push(`L ${b.x} ${b.y}`);
}

export function buildRoundedOrthogonalPath(
  rawWaypoints: Point2D[],
  cornerRadius = CORNER_RADIUS_PX,
  jumpsBySegment?: ReadonlyMap<number, number[]>
): string {
  const pts = simplifyOrthogonalPoints(rawWaypoints);
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  const cmds: string[] = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  let prevEnd = pts[0]!;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (d1 <= COLLINEAR_EPS_PX || d2 <= COLLINEAR_EPS_PX) continue;
    const r = Math.min(cornerRadius, d1 / HALF_DIVISOR, d2 / HALF_DIVISOR);
    const inPt = { x: curr.x - ((curr.x - prev.x) / d1) * r, y: curr.y - ((curr.y - prev.y) / d1) * r };
    const outPt = { x: curr.x + ((next.x - curr.x) / d2) * r, y: curr.y + ((next.y - curr.y) / d2) * r };
    appendOrthogonalSegment({ cmds, a: prevEnd, b: inPt, jumpXs: jumpsBySegment?.get(i - 1) });
    cmds.push(`Q ${curr.x} ${curr.y}, ${outPt.x} ${outPt.y}`);
    prevEnd = outPt;
  }
  const last = pts[pts.length - 1]!;
  appendOrthogonalSegment({ cmds, a: prevEnd, b: last, jumpXs: jumpsBySegment?.get(pts.length - 2) });
  return cmds.join(" ");
}

export function buildChamferedOrthogonalPath(
  rawWaypoints: Point2D[],
  chamferSize = CHAMFER_SIZE_PX,
  jumpsBySegment?: ReadonlyMap<number, number[]>
): string {
  const pts = simplifyOrthogonalPoints(rawWaypoints);
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  const cmds: string[] = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  let prevEnd = pts[0]!;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (d1 <= COLLINEAR_EPS_PX || d2 <= COLLINEAR_EPS_PX) continue;
    const c = Math.min(chamferSize, d1 * CHAMFER_MAX_RATIO, d2 * CHAMFER_MAX_RATIO);
    const inPt = { x: curr.x - ((curr.x - prev.x) / d1) * c, y: curr.y - ((curr.y - prev.y) / d1) * c };
    const outPt = { x: curr.x + ((next.x - curr.x) / d2) * c, y: curr.y + ((next.y - curr.y) / d2) * c };
    appendOrthogonalSegment({ cmds, a: prevEnd, b: inPt, jumpXs: jumpsBySegment?.get(i - 1) });
    cmds.push(`L ${outPt.x} ${outPt.y}`);
    prevEnd = outPt;
  }
  const last = pts[pts.length - 1]!;
  appendOrthogonalSegment({ cmds, a: prevEnd, b: last, jumpXs: jumpsBySegment?.get(pts.length - 2) });
  return cmds.join(" ");
}

export interface CrossingEdgeInput {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  waypoints?: Point2D[];
}

interface VerticalSeg {
  edgeId: string;
  sourceNodeId: string;
  targetNodeId: string;
  x: number;
  minY: number;
  maxY: number;
}

function collectVerticalSegments(edges: ReadonlyArray<CrossingEdgeInput>): VerticalSeg[] {
  const out: VerticalSeg[] = [];
  for (const edge of edges) {
    if (!edge.waypoints || edge.waypoints.length < 2) continue;
    const pts = simplifyOrthogonalPoints(edge.waypoints);
    if (pts.length < 2) continue;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (Math.abs(a.x - b.x) < COLLINEAR_EPS_PX && Math.abs(a.y - b.y) > LINE_JUMP_VERT_CLEARANCE_PX * 2) {
        out.push({
          edgeId: edge.id,
          sourceNodeId: edge.sourceNodeId,
          targetNodeId: edge.targetNodeId,
          x: (a.x + b.x) / HALF_DIVISOR,
          minY: Math.min(a.y, b.y),
          maxY: Math.max(a.y, b.y),
        });
      }
    }
  }
  return out;
}

function collectSegmentJumps(
  edge: CrossingEdgeInput,
  a: Point2D,
  b: Point2D,
  verticalSegs: ReadonlyArray<VerticalSeg>
): number[] {
  if (Math.abs(a.y - b.y) > COLLINEAR_EPS_PX) return [];
  const loX = Math.min(a.x, b.x) + LINE_JUMP_END_CLEARANCE_PX;
  const hiX = Math.max(a.x, b.x) - LINE_JUMP_END_CLEARANCE_PX;
  if (hiX <= loX) return [];
  const rawXs: number[] = [];
  for (const vs of verticalSegs) {
    if (vs.edgeId === edge.id || vs.sourceNodeId === edge.sourceNodeId || vs.targetNodeId === edge.targetNodeId) continue;
    if (vs.x > loX && vs.x < hiX && a.y > vs.minY + LINE_JUMP_VERT_CLEARANCE_PX && a.y < vs.maxY - LINE_JUMP_VERT_CLEARANCE_PX) {
      rawXs.push(vs.x);
    }
  }
  if (rawXs.length === 0) return [];
  const goingRight = b.x > a.x;
  rawXs.sort((x1, x2) => (goingRight ? x1 - x2 : x2 - x1));
  const filtered: number[] = [];
  for (const cx of rawXs) {
    const last = filtered[filtered.length - 1];
    if (last === undefined || Math.abs(cx - last) >= LINE_JUMP_END_CLEARANCE_PX) {
      filtered.push(cx);
      if (filtered.length >= MAX_JUMPS_PER_SEGMENT) break;
    }
  }
  return filtered;
}

export function applyOrthogonalLineJumps(
  edge: CrossingEdgeInput,
  allEdges: ReadonlyArray<CrossingEdgeInput>,
  edgeStyle: DagEdgeStyle
): string | null {
  if (edgeStyle === "smooth" || !edge.waypoints || edge.waypoints.length < 2) return null;
  const simplified = simplifyOrthogonalPoints(edge.waypoints);
  if (simplified.length < 2) return null;
  const verticalSegs = collectVerticalSegments(allEdges);
  if (verticalSegs.length === 0) return null;
  const jumpsBySeg = new Map<number, number[]>();
  for (let i = 0; i < simplified.length - 1; i += 1) {
    const jumpXs = collectSegmentJumps(edge, simplified[i]!, simplified[i + 1]!, verticalSegs);
    if (jumpXs.length > 0) jumpsBySeg.set(i, jumpXs);
  }
  if (jumpsBySeg.size === 0) return null;
  return edgeStyle === "chamfer45"
    ? buildChamferedOrthogonalPath(simplified, CHAMFER_SIZE_PX, jumpsBySeg)
    : buildRoundedOrthogonalPath(simplified, CORNER_RADIUS_PX, jumpsBySeg);
}

function intervalsOverlap(a1: number, a2: number, b1: number, b2: number): boolean {
  return Math.max(a1, b1) < Math.min(a2, b2);
}

export function isHorizontalStripBlocked(input: StripCheckInput): boolean {
  const loX = Math.min(input.spanStart, input.spanEnd);
  const hiX = Math.max(input.spanStart, input.spanEnd);
  return input.allRects.some(
    (r) =>
      r.id !== input.srcId &&
      r.id !== input.dstId &&
      intervalsOverlap(r.x, r.x + r.w, loX, hiX) &&
      intervalsOverlap(r.y - STRIP_CLEARANCE_PX, r.y + r.h + STRIP_CLEARANCE_PX, input.bandCoord, input.bandCoord + 1)
  );
}

export function isVerticalStripBlocked(input: StripCheckInput): boolean {
  const loY = Math.min(input.spanStart, input.spanEnd);
  const hiY = Math.max(input.spanStart, input.spanEnd);
  return input.allRects.some(
    (r) =>
      r.id !== input.srcId &&
      r.id !== input.dstId &&
      intervalsOverlap(r.y, r.y + r.h, loY, hiY) &&
      intervalsOverlap(r.x - STRIP_CLEARANCE_PX, r.x + r.w + STRIP_CLEARANCE_PX, input.bandCoord, input.bandCoord + 1)
  );
}

export function deoverlapLabelPositions(items: ReadonlyArray<{ id: string; pos: Point2D; showLabel: boolean }>): Map<string, Point2D> {
  const placed: Point2D[] = [];
  const out = new Map<string, Point2D>();
  for (const item of items) {
    let pt = { x: item.pos.x, y: item.pos.y };
    if (item.showLabel) {
      let guard = 0;
      while (guard < MAX_LABEL_NUDGE_ATTEMPTS && placed.some((p) => Math.abs(p.x - pt.x) < LABEL_MIN_DX_PX && Math.abs(p.y - pt.y) < LABEL_MIN_DY_PX)) {
        pt = { x: pt.x, y: pt.y + LABEL_STAGGER_Y_PX };
        guard += 1;
      }
      placed.push(pt);
    }
    out.set(item.id, pt);
  }
  return out;
}

export function resolveEffectiveSourcePortType(routed: RoutedEdgeResult, fallback: PortType): PortType {
  if (routed.routeKind === "vertical-child") return "out-branch";
  if (routed.routeKind === "same-band-hop") return "out-top";
  return fallback;
}
