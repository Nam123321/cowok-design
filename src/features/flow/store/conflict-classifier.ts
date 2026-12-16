// @story 04.1
import type { StructuralSnapshot } from "./flow-workbench-types";
import type { DraftDeltaSummary } from "./draft-delta";

export function classifyThreeWayConflict(
  baseSnapshot: StructuralSnapshot,
  remoteSnapshot: StructuralSnapshot,
  localDelta: DraftDeltaSummary
): { kind: "NON_OVERLAPPING" | "SEMANTIC_COLLISION"; collidingNodeIds: string[]; collidingEdgeIds: string[] } {
  const remoteNodes = new Map(remoteSnapshot.nodes.map((n) => [n.id, n]));
  const remoteEdges = new Map(remoteSnapshot.transitions.map((e) => [e.id, e]));
  const collidingNodeIds: string[] = [];
  const collidingEdgeIds: string[] = [];

  for (const bNode of baseSnapshot.nodes) {
    const rNode = remoteNodes.get(bNode.id);
    if ((!rNode || rNode.version !== bNode.version) && localDelta.touchedNodeIds.has(bNode.id)) {
      collidingNodeIds.push(bNode.id);
    }
  }
  const createdIds = new Set((localDelta.payload.createdNodes || []).map((n) => n.id));
  for (const edge of localDelta.payload.createdTransitions || []) {
    const srcMissing = !remoteNodes.has(edge.sourceNodeId) && !createdIds.has(edge.sourceNodeId);
    const dstMissing = !remoteNodes.has(edge.targetNodeId) && !createdIds.has(edge.targetNodeId);
    if (srcMissing || dstMissing) collidingEdgeIds.push(edge.id || `${edge.sourceNodeId}->${edge.targetNodeId}`);
  }
  for (const bEdge of baseSnapshot.transitions) {
    const rEdge = remoteEdges.get(bEdge.id);
    if ((!rEdge || rEdge.version !== bEdge.version) && localDelta.touchedEdgeIds.has(bEdge.id)) {
      collidingEdgeIds.push(bEdge.id);
    }
  }

  return {
    kind: collidingNodeIds.length > 0 || collidingEdgeIds.length > 0 ? "SEMANTIC_COLLISION" : "NON_OVERLAPPING",
    collidingNodeIds,
    collidingEdgeIds,
  };
}
