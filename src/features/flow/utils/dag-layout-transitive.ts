/**
 * Modal-transitive precedence helpers for 2-Level Compound Sugiyama layout (Story 04.1, 05.5).
 */

export interface TransitiveEdgeInput {
  sourceNodeId: string;
  targetNodeId: string;
  edgeType?: string;
}

export function collectModalTransitiveEdges(
  primarySet: ReadonlySet<string>,
  modalIds: ReadonlySet<string> | undefined,
  transitions: ReadonlyArray<TransitiveEdgeInput>
): Array<[string, string]> {
  if (!modalIds || modalIds.size === 0) return [];
  const intoModal = new Map<string, string[]>();
  const fromModal = new Map<string, string[]>();
  for (const t of transitions) {
    if (t.edgeType === "loopback" || t.edgeType === "fallback" || t.sourceNodeId === t.targetNodeId) continue;
    if (primarySet.has(t.sourceNodeId) && modalIds.has(t.targetNodeId)) {
      const list = intoModal.get(t.targetNodeId) ?? [];
      list.push(t.sourceNodeId);
      intoModal.set(t.targetNodeId, list);
    } else if (modalIds.has(t.sourceNodeId) && primarySet.has(t.targetNodeId)) {
      const list = fromModal.get(t.sourceNodeId) ?? [];
      list.push(t.targetNodeId);
      fromModal.set(t.sourceNodeId, list);
    }
  }
  const seen = new Set<string>();
  const pairs: Array<[string, string]> = [];
  for (const [mid, parents] of intoModal) {
    for (const c of fromModal.get(mid) ?? []) {
      for (const p of parents) {
        const key = `${p}\u0000${c}`;
        if (p !== c && !seen.has(key)) {
          seen.add(key);
          pairs.push([p, c]);
        }
      }
    }
  }
  return pairs;
}
