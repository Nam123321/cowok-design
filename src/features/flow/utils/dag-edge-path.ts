// @story 04.1, 05.5
import type { Point2D, PortType } from "./dag-algorithms";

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
  routeKind: "vertical-child" | "horizontal-forward" | "corridor-left" | "corridor-right" | "loopback";
  corridorSide?: "left" | "right";
  laneIndex: number;
  isCrossCluster: boolean;
}

export interface StripCheckInput {
  allRects: ReadonlyArray<NodeRect>;
  srcId: string;
  dstId: string;
  spanStart: number;
  spanEnd: number;
  bandCoord: number;
}

const CORNER_RADIUS_PX = 12;
const HALF_DIVISOR = 2;
const COLLINEAR_EPS_PX = 0.5;
const COORD_ROUND_FACTOR = 10;
const STRIP_CLEARANCE_PX = 12;
const LABEL_MIN_DX_PX = 98;
const LABEL_MIN_DY_PX = 26;
const LABEL_STAGGER_Y_PX = 26;
const MAX_LABEL_NUDGE_ATTEMPTS = 8;

function simplifyOrthogonalPoints(pts: Point2D[]): Point2D[] {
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

export function buildRoundedOrthogonalPath(rawWaypoints: Point2D[], cornerRadius = CORNER_RADIUS_PX): string {
  const pts = simplifyOrthogonalPoints(rawWaypoints);
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]!.x} ${pts[0]!.y}`;
  const cmds: string[] = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(cornerRadius, d1 / HALF_DIVISOR, d2 / HALF_DIVISOR);
    const inX = curr.x - ((curr.x - prev.x) / d1) * r;
    const inY = curr.y - ((curr.y - prev.y) / d1) * r;
    const outX = curr.x + ((next.x - curr.x) / d2) * r;
    const outY = curr.y + ((next.y - curr.y) / d2) * r;
    cmds.push(`L ${inX} ${inY} Q ${curr.x} ${curr.y}, ${outX} ${outY}`);
  }
  const last = pts[pts.length - 1]!;
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(" ");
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
  return routed.routeKind === "vertical-child" ? "out-branch" : fallback;
}
