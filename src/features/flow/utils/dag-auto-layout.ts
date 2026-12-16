/**
 * 2-Level Compound Sugiyama + Satellite Modals Topological Auto-Layout (Story 04.1 AC-08, Story 05.5)
 */

import {
  type AutoLayoutNodeLike,
  type AutoLayoutOptions,
  type AutoLayoutTransitionLike,
  LAYOUT_LIMITS,
  featureGroupPriority,
  layoutSectionGroup,
} from "./dag-layout-stages";

export type { AutoLayoutNodeLike, AutoLayoutOptions, AutoLayoutTransitionLike };

export function isEdgeCaseLayoutNode(node: Pick<AutoLayoutNodeLike, "nodeType" | "screenKey" | "note">): boolean {
  return (
    node.nodeType === "condition" ||
    node.nodeType === "decision" ||
    Boolean(node.screenKey?.startsWith("fmea-")) ||
    Boolean(node.note?.includes("tier:EDGE_CASE"))
  );
}

function hasExcessivePairOverlap(primary: ReadonlyArray<AutoLayoutNodeLike>, minVerticalGap: number): boolean {
  let overlapPairs = 0;
  for (let i = 0; i < primary.length; i += 1) {
    const a = primary[i]!;
    for (let j = i + 1; j < primary.length; j += 1) {
      const b = primary[j]!;
      const closeInX = Math.abs(a.posX - b.posX) < LAYOUT_LIMITS.OVERLAP_X_THRESHOLD_PX;
      const closeInY = Math.abs(a.posY - b.posY) < minVerticalGap;
      if (!closeInX || !closeInY) continue;
      overlapPairs += 1;
      if (overlapPairs >= LAYOUT_LIMITS.MIN_OVERLAP_PAIRS) return true;
    }
  }
  return false;
}

export function isCollapsedOrOverlappingLayout(
  nodes: ReadonlyArray<AutoLayoutNodeLike>,
  minVerticalGap = LAYOUT_LIMITS.OVERLAP_Y_THRESHOLD_PX
): boolean {
  if (hasExcessivePairOverlap(nodes, minVerticalGap)) return true;
  const primary = nodes.filter((n) => !isEdgeCaseLayoutNode(n));
  if (primary.length < LAYOUT_LIMITS.MIN_PRIMARY_FOR_COLLAPSE) return false;
  const xCounts = new Map<number, number>();
  const yBuckets = new Set<number>();
  const clusterSet = new Set<string>();
  for (const n of primary) {
    const bucket = Math.round(n.posX / LAYOUT_LIMITS.BUCKET_WIDTH_PX) * LAYOUT_LIMITS.BUCKET_WIDTH_PX;
    xCounts.set(bucket, (xCounts.get(bucket) ?? 0) + 1);
    yBuckets.add(Math.round(n.posY / LAYOUT_LIMITS.ROW_BUCKET_HEIGHT_PX));
    if (n.clusterId?.trim()) clusterSet.add(n.clusterId.trim());
  }
  const maxSameCol = Math.max(...xCounts.values());
  if (maxSameCol / primary.length >= LAYOUT_LIMITS.COLLAPSED_SAME_COL_RATIO) return true;
  const isFlatRibbon =
    primary.length >= LAYOUT_LIMITS.MIN_PRIMARY_FOR_FLAT_CLUSTER &&
    yBuckets.size <= 1 &&
    (clusterSet.size >= LAYOUT_LIMITS.MIN_CLUSTERS_FOR_FLAT_CHECK || primary.length >= LAYOUT_LIMITS.MIN_PRIMARY_FOR_FLAT_MULTI);
  if (isFlatRibbon) return true;
  return hasExcessivePairOverlap(primary, minVerticalGap);
}

function groupBySectionOrdered<T extends AutoLayoutNodeLike>(layerSource: ReadonlyArray<T>) {
  const groupMap = new Map<string, T[]>();
  const groupOrder: Array<{ key: string; prio: number; firstIdx: number }> = [];
  layerSource.forEach((n, idx) => {
    const key = n.clusterId?.trim() || "__default__";
    if (!groupMap.has(key)) groupOrder.push({ key, prio: featureGroupPriority(key), firstIdx: idx });
    const bucket = groupMap.get(key) ?? [];
    bucket.push(n);
    groupMap.set(key, bucket);
  });
  groupOrder.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.firstIdx - b.firstIdx));
  return { groupMap, groupOrder };
}

function placeEdgeCaseLane<T extends AutoLayoutNodeLike>(opts: {
  edgeCaseNodes: ReadonlyArray<T>;
  transitions: ReadonlyArray<AutoLayoutTransitionLike>;
  posLookup: Map<string, { posX: number; posY: number }>;
  edgeCaseY: number;
  startX: number;
  colSpacing: number;
}): void {
  const occupiedXs = new Set<number>();
  opts.edgeCaseNodes.forEach((node, idx) => {
    const parentTransition = opts.transitions.find(
      (tr) => tr.targetNodeId === node.id && opts.posLookup.has(tr.sourceNodeId)
    );
    let candidateX = parentTransition
      ? opts.posLookup.get(parentTransition.sourceNodeId)!.posX
      : opts.startX + idx * opts.colSpacing;
    while (occupiedXs.has(candidateX)) candidateX += opts.colSpacing;
    occupiedXs.add(candidateX);
    opts.posLookup.set(node.id, { posX: candidateX, posY: opts.edgeCaseY });
  });
}

export function computeTopologicalAutoLayout<T extends AutoLayoutNodeLike>(
  nodes: T[],
  transitions: AutoLayoutTransitionLike[],
  options: AutoLayoutOptions = {}
): T[] {
  if (nodes.length === 0) return [];
  const startX = options.startX ?? LAYOUT_LIMITS.DEFAULT_START_X;
  const startY = options.startY ?? LAYOUT_LIMITS.DEFAULT_START_Y;
  const colSpacing = options.colSpacing ?? LAYOUT_LIMITS.DEFAULT_COL_SPACING;
  const rowSpacing = options.rowSpacing ?? LAYOUT_LIMITS.DEFAULT_ROW_SPACING;

  const primaryNodes = nodes.filter((n) => !isEdgeCaseLayoutNode(n));
  const edgeCaseNodes = nodes.filter((n) => isEdgeCaseLayoutNode(n));
  const { groupMap, groupOrder } = groupBySectionOrdered(primaryNodes.length > 0 ? primaryNodes : nodes);

  const posLookup = new Map<string, { posX: number; posY: number }>();
  let cursorY = startY;
  let maxPrimaryY = startY;

  for (const g of groupOrder) {
    const res = layoutSectionGroup({ groupNodes: groupMap.get(g.key)!, transitions, sectionTopY: cursorY, startX, colSpacing, rowSpacing, globalCoords: posLookup });
    for (const [nid, pt] of res.coords) posLookup.set(nid, pt);
    if (res.maxY > maxPrimaryY) maxPrimaryY = res.maxY;
    cursorY = res.maxY + rowSpacing + LAYOUT_LIMITS.SECTION_GAP_Y;
  }

  if (edgeCaseNodes.length > 0 && primaryNodes.length > 0) {
    placeEdgeCaseLane({ edgeCaseNodes, transitions, posLookup, edgeCaseY: maxPrimaryY + LAYOUT_LIMITS.EDGE_CASE_LANE_GAP_Y, startX, colSpacing });
  }

  return nodes.map((n) => {
    const coords = posLookup.get(n.id);
    return coords ? { ...n, posX: coords.posX, posY: coords.posY } : n;
  });
}
