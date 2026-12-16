/**
 * 2-Level Compound Sugiyama Layout Helpers (Story 04.1 AC-08, Story 05.5)
 */

import { collectModalTransitiveEdges } from "./dag-layout-transitive";

export interface AutoLayoutOptions {
  startX?: number;
  startY?: number;
  colSpacing?: number;
  rowSpacing?: number;
}

export interface AutoLayoutNodeLike {
  id: string;
  posX: number;
  posY: number;
  nodeType?: string;
  screenKey?: string;
  clusterId?: string;
  note?: string;
}

export interface AutoLayoutTransitionLike {
  sourceNodeId: string;
  targetNodeId: string;
  edgeType?: string;
}

export interface SectionLayoutArgs<T extends AutoLayoutNodeLike> {
  groupNodes: T[];
  transitions: ReadonlyArray<AutoLayoutTransitionLike>;
  sectionTopY: number;
  startX: number;
  colSpacing: number;
  rowSpacing: number;
  globalCoords?: ReadonlyMap<string, { posX: number; posY: number }>;
}

const DEFAULT_START_X_PX = 80;
const DEFAULT_START_Y_PX = 100;
const DEFAULT_COL_SPACING_PX = 380;
const DEFAULT_ROW_SPACING_PX = 280;
const EDGE_CASE_LANE_GAP_PX = 260;
const SECTION_GAP_PX = 170;
const SATELLITE_DY_PX = 260;
const SATELLITE_DX_PX = 340;
const OVERLAP_X_THRESH_PX = 220;
const OVERLAP_Y_THRESH_PX = 150;
const AABB_COLLISION_W = 280;
const AABB_COLLISION_H = 240;
const BUCKET_WIDTH = 20;
const ROW_BUCKET_HEIGHT = 24;
const COLLAPSED_COL_RATIO = 0.6;
const MIN_PRIMARY_COLLAPSE = 3;
const MIN_PRIMARY_FLAT_CLUSTER = 4;
const MIN_PRIMARY_FLAT_MULTI = 6;
const MIN_CLUSTERS_FLAT_CHECK = 2;
const MIN_OVERLAP_PAIR_COUNT = 2;
const PRIO_ENTRY = 0;
const PRIO_MAIN = 1;
const PRIO_BRAND = 2;
const PRIO_SETTINGS = 3;
const DEG_MULT = 2;
const ENTRY_BONUS = 1;
const SATELLITE_BASE_ROWS = 8;
const SATELLITE_EXTRA_ROWS = 64;
const SATELLITE_MAX_COLS = 8;

export const LAYOUT_LIMITS = {
  DEFAULT_START_X: DEFAULT_START_X_PX,
  DEFAULT_START_Y: DEFAULT_START_Y_PX,
  DEFAULT_COL_SPACING: DEFAULT_COL_SPACING_PX,
  DEFAULT_ROW_SPACING: DEFAULT_ROW_SPACING_PX,
  EDGE_CASE_LANE_GAP_Y: EDGE_CASE_LANE_GAP_PX,
  SECTION_GAP_Y: SECTION_GAP_PX,
  SATELLITE_DY: SATELLITE_DY_PX,
  SATELLITE_DX: SATELLITE_DX_PX,
  OVERLAP_X_THRESHOLD_PX: OVERLAP_X_THRESH_PX,
  OVERLAP_Y_THRESHOLD_PX: OVERLAP_Y_THRESH_PX,
  AABB_COLLISION_W_PX: AABB_COLLISION_W,
  AABB_COLLISION_H_PX: AABB_COLLISION_H,
  BUCKET_WIDTH_PX: BUCKET_WIDTH,
  ROW_BUCKET_HEIGHT_PX: ROW_BUCKET_HEIGHT,
  COLLAPSED_SAME_COL_RATIO: COLLAPSED_COL_RATIO,
  MIN_PRIMARY_FOR_COLLAPSE: MIN_PRIMARY_COLLAPSE,
  MIN_PRIMARY_FOR_FLAT_CLUSTER: MIN_PRIMARY_FLAT_CLUSTER,
  MIN_PRIMARY_FOR_FLAT_MULTI: MIN_PRIMARY_FLAT_MULTI,
  MIN_CLUSTERS_FOR_FLAT_CHECK: MIN_CLUSTERS_FLAT_CHECK,
  MIN_OVERLAP_PAIRS: MIN_OVERLAP_PAIR_COUNT,
  PRIORITY_ENTRY: PRIO_ENTRY,
  PRIORITY_MAIN: PRIO_MAIN,
  PRIORITY_BRAND: PRIO_BRAND,
  PRIORITY_SETTINGS: PRIO_SETTINGS,
  SCORE_DEG_MULTIPLIER: DEG_MULT,
  SCORE_ENTRY_BONUS: ENTRY_BONUS,
  MAX_SATELLITE_ROWS: SATELLITE_BASE_ROWS,
  EXTRA_SATELLITE_ROWS: SATELLITE_EXTRA_ROWS,
  MAX_SATELLITE_COLS: SATELLITE_MAX_COLS,
} as const;

const ENTRY_SCREEN_RE = /onboard|home|landing|entry|start/i;
const SETTINGS_GROUP_RE = /^(setting|config|admin|system|billing)|settings/;
const BRAND_GROUP_RE = /^(brand|vault|asset|library|template)|brand-|vault/;
const HOME_GROUP_RE = /^(project|home|onboard|landing|auth|1-)/;

export function featureGroupPriority(clusterId: string): number {
  const low = clusterId.trim().toLowerCase();
  if (SETTINGS_GROUP_RE.test(low)) return LAYOUT_LIMITS.PRIORITY_SETTINGS;
  if (BRAND_GROUP_RE.test(low)) return LAYOUT_LIMITS.PRIORITY_BRAND;
  if (HOME_GROUP_RE.test(low)) return LAYOUT_LIMITS.PRIORITY_ENTRY;
  return LAYOUT_LIMITS.PRIORITY_MAIN;
}

function pickCycleBreakCandidate(
  primaryNodes: ReadonlyArray<AutoLayoutNodeLike>,
  inDegree: Map<string, number>,
  visited: Set<string>,
  queuedSet: Set<string>
): string | null {
  let bestId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const n of primaryNodes) {
    if (visited.has(n.id) || queuedSet.has(n.id)) continue;
    const deg = Math.max(0, inDegree.get(n.id) ?? 0);
    const penalty = ENTRY_SCREEN_RE.test(n.screenKey || "") ? 0 : LAYOUT_LIMITS.SCORE_ENTRY_BONUS;
    const score = deg * LAYOUT_LIMITS.SCORE_DEG_MULTIPLIER + penalty;
    if (score < bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }
  return bestId;
}

function buildDagAdjacency(
  primaryNodes: ReadonlyArray<AutoLayoutNodeLike>,
  transitions: ReadonlyArray<AutoLayoutTransitionLike>,
  modalIds?: ReadonlySet<string>
) {
  const primarySet = new Set(primaryNodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const layerMap = new Map<string, number>();
  const addedEdges = new Set<string>();
  for (const n of primaryNodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
    layerMap.set(n.id, 0);
  }
  const addEdge = (src: string, dst: string) => {
    const k = `${src}\u0000${dst}`;
    if (addedEdges.has(k)) return;
    addedEdges.add(k);
    adj.get(src)!.push(dst);
    inDegree.set(dst, (inDegree.get(dst) || 0) + 1);
  };
  for (const t of transitions) {
    if (t.edgeType === "loopback" || t.edgeType === "fallback" || t.sourceNodeId === t.targetNodeId) continue;
    if (primarySet.has(t.sourceNodeId) && primarySet.has(t.targetNodeId)) addEdge(t.sourceNodeId, t.targetNodeId);
  }
  for (const [src, dst] of collectModalTransitiveEdges(primarySet, modalIds, transitions)) addEdge(src, dst);
  return { inDegree, adj, layerMap };
}

function advanceQueueNeighbors(opts: {
  u: string;
  adj: Map<string, string[]>;
  visited: Set<string>;
  layerMap: Map<string, number>;
  inDegree: Map<string, number>;
  queue: string[];
  queuedSet: Set<string>;
}): void {
  const currentLayer = opts.layerMap.get(opts.u) || 0;
  for (const v of opts.adj.get(opts.u) || []) {
    if (opts.visited.has(v)) continue;
    opts.layerMap.set(v, Math.max(opts.layerMap.get(v) || 0, currentLayer + 1));
    const nextDeg = (opts.inDegree.get(v) || 1) - 1;
    opts.inDegree.set(v, nextDeg);
    if (nextDeg <= 0 && !opts.queuedSet.has(v)) {
      opts.queue.push(v);
      opts.queuedSet.add(v);
    }
  }
}

export function computeTopologicalLayers(
  primaryNodes: ReadonlyArray<AutoLayoutNodeLike>,
  transitions: ReadonlyArray<AutoLayoutTransitionLike>,
  modalIds?: ReadonlySet<string>
): Map<string, number> {
  const { inDegree, adj, layerMap } = buildDagAdjacency(primaryNodes, transitions, modalIds);
  const queue: string[] = [];
  const queuedSet = new Set<string>();
  const visited = new Set<string>();

  for (const n of primaryNodes) {
    if ((inDegree.get(n.id) || 0) === 0) {
      queue.push(n.id);
      queuedSet.add(n.id);
    }
  }

  while (visited.size < primaryNodes.length) {
    if (queue.length === 0) {
      const seedId = pickCycleBreakCandidate(primaryNodes, inDegree, visited, queuedSet);
      if (!seedId) break;
      queue.push(seedId);
      queuedSet.add(seedId);
    }
    const u = queue.shift()!;
    queuedSet.delete(u);
    if (visited.has(u)) continue;
    visited.add(u);
    advanceQueueNeighbors({ u, adj, visited, layerMap, inDegree, queue, queuedSet });
  }
  return layerMap;
}

function buildPredecessorMap<T extends AutoLayoutNodeLike>(
  layerSource: ReadonlyArray<T>,
  transitions: ReadonlyArray<AutoLayoutTransitionLike>,
  modalIds?: ReadonlySet<string>
): Map<string, string[]> {
  const layerIds = new Set(layerSource.map((n) => n.id));
  const preds = new Map<string, string[]>();
  const pushPred = (src: string, dst: string) => {
    const arr = preds.get(dst) ?? [];
    if (!arr.includes(src)) arr.push(src);
    preds.set(dst, arr);
  };
  for (const tr of transitions) {
    if (tr.edgeType === "loopback" || tr.edgeType === "fallback") continue;
    if (layerIds.has(tr.sourceNodeId) && layerIds.has(tr.targetNodeId)) pushPred(tr.sourceNodeId, tr.targetNodeId);
  }
  for (const [src, dst] of collectModalTransitiveEdges(layerIds, modalIds, transitions)) pushPred(src, dst);
  return preds;
}

function overlapsAabbPoint(points: ReadonlyArray<{ posX: number; posY: number }>, cx: number, cy: number): boolean {
  return points.some(
    (p) => Math.abs(p.posX - cx) < LAYOUT_LIMITS.AABB_COLLISION_W_PX && Math.abs(p.posY - cy) < LAYOUT_LIMITS.AABB_COLLISION_H_PX
  );
}

function findSatelliteSlot(
  occupiedPts: ReadonlyArray<{ posX: number; posY: number }>,
  parentPos: { posX: number; posY: number },
  overflowState: { count: number }
): { posX: number; posY: number } {
  const maxRows = LAYOUT_LIMITS.MAX_SATELLITE_ROWS + LAYOUT_LIMITS.EXTRA_SATELLITE_ROWS;
  for (let row = 0; row < maxRows; row += 1) {
    for (let col = 0; col < LAYOUT_LIMITS.MAX_SATELLITE_COLS; col += 1) {
      const posX = parentPos.posX + col * LAYOUT_LIMITS.SATELLITE_DX;
      const posY = parentPos.posY + (row + 1) * LAYOUT_LIMITS.SATELLITE_DY;
      if (!overlapsAabbPoint(occupiedPts, posX, posY)) return { posX, posY };
    }
  }
  const idx = overflowState.count;
  overflowState.count += 1;
  const ovCol = idx % LAYOUT_LIMITS.MAX_SATELLITE_COLS;
  const ovRow = maxRows + 1 + Math.floor(idx / LAYOUT_LIMITS.MAX_SATELLITE_COLS);
  return { posX: parentPos.posX + ovCol * LAYOUT_LIMITS.SATELLITE_DX, posY: parentPos.posY + ovRow * LAYOUT_LIMITS.SATELLITE_DY };
}

function placeSatelliteModals<T extends AutoLayoutNodeLike>(opts: {
  modals: ReadonlyArray<T>;
  transitions: ReadonlyArray<AutoLayoutTransitionLike>;
  coords: Map<string, { posX: number; posY: number }>;
  globalCoords?: ReadonlyMap<string, { posX: number; posY: number }>;
  fallbackOrigin: { posX: number; posY: number };
  initialMaxY: number;
}): number {
  let maxY = opts.initialMaxY;
  const overflowState = { count: 0 };
  const occupiedPts: Array<{ posX: number; posY: number }> = [
    ...Array.from(opts.coords.values()),
    ...(opts.globalCoords ? Array.from(opts.globalCoords.values()) : []),
  ];
  for (const m of opts.modals) {
    const parentEdge = opts.transitions.find(
      (tr) => tr.targetNodeId === m.id && (opts.coords.has(tr.sourceNodeId) || opts.globalCoords?.has(tr.sourceNodeId))
    );
    const parentPos = parentEdge
      ? (opts.coords.get(parentEdge.sourceNodeId) ?? opts.globalCoords?.get(parentEdge.sourceNodeId))!
      : opts.fallbackOrigin;
    const chosen = findSatelliteSlot(occupiedPts, parentPos, overflowState);
    occupiedPts.push(chosen);
    opts.coords.set(m.id, chosen);
    if (chosen.posY > maxY) maxY = chosen.posY;
  }
  return maxY;
}

export function layoutSectionGroup<T extends AutoLayoutNodeLike>(
  args: SectionLayoutArgs<T>
): { coords: Map<string, { posX: number; posY: number }>; maxY: number } {
  const { groupNodes, transitions, sectionTopY, startX, colSpacing, rowSpacing, globalCoords } = args;
  const coords = new Map<string, { posX: number; posY: number }>();
  const nonModals = groupNodes.filter((n) => n.nodeType !== "modal");
  const modals = groupNodes.filter((n) => n.nodeType === "modal");
  const layerSource = nonModals.length > 0 ? nonModals : groupNodes;
  const modalIds = nonModals.length > 0 ? new Set(modals.map((m) => m.id)) : undefined;
  const layerMap = computeTopologicalLayers(layerSource, transitions, modalIds);
  const preds = buildPredecessorMap(layerSource, transitions, modalIds);
  const origIdx = new Map(layerSource.map((n, idx) => [n.id, idx]));

  const layers = new Map<number, T[]>();
  for (const n of layerSource) {
    const col = layerMap.get(n.id) || 0;
    const arr = layers.get(col) ?? [];
    arr.push(n);
    layers.set(col, arr);
  }

  const rowOf = new Map<string, number>();
  let maxY = sectionTopY;
  for (const colIdx of Array.from(layers.keys()).sort((a, b) => a - b)) {
    const colNodes = layers.get(colIdx)!;
    if (colIdx > 0) {
      colNodes.sort((a, b) => {
        const bary = (node: T): number => {
          const ps = (preds.get(node.id) ?? []).map((p) => rowOf.get(p)).filter((v): v is number => v !== undefined);
          return ps.length > 0 ? ps.reduce((s, v) => s + v, 0) / ps.length : (origIdx.get(node.id) ?? 0);
        };
        return bary(a) - bary(b);
      });
    }
    colNodes.forEach((node, rowIdx) => {
      const posX = startX + colIdx * colSpacing;
      const posY = sectionTopY + rowIdx * rowSpacing;
      rowOf.set(node.id, rowIdx);
      coords.set(node.id, { posX, posY });
      if (posY > maxY) maxY = posY;
    });
  }

  if (nonModals.length > 0 && modals.length > 0) {
    maxY = placeSatelliteModals({ modals, transitions, coords, globalCoords, fallbackOrigin: { posX: startX, posY: sectionTopY }, initialMaxY: maxY });
  }
  return { coords, maxY };
}
