// @story 04.4, 05.5
import type {
  FlowSeverityBand,
  FlowTier,
  StoredFlowSubstate,
  SynthesizedFlowPlan,
  SynthesizedFlowSummary,
} from "@/lib/validations/flow-synthesize";
import {
  canonicalToEdgeType,
  type NodeSubState,
  type WorkbenchNode,
  type WorkbenchTransition,
} from "../store/flow-workbench-types";

export interface TierMetadata {
  nodeTiers: Map<string, FlowTier>;
  nodeSeverities: Map<string, FlowSeverityBand>;
  edgeTiers: Map<string, FlowTier>;
  substateFixtures: Map<string, Partial<Record<NodeSubState, string>>>;
}

export interface AuxFlowMetadata extends TierMetadata {
  lastSummary: SynthesizedFlowSummary | null;
}

export function emptyAuxMetadata(): AuxFlowMetadata {
  return {
    nodeTiers: new Map(),
    nodeSeverities: new Map(),
    edgeTiers: new Map(),
    substateFixtures: new Map(),
    lastSummary: null,
  };
}

function inferNodeTier(node: WorkbenchNode, explicit?: FlowTier): FlowTier {
  if (explicit) return explicit;
  if (
    node.nodeType === "condition" ||
    node.screenKey.startsWith("fmea-") ||
    node.screenKey.startsWith("edge-") ||
    node.note?.includes("tier:EDGE_CASE")
  ) {
    return "EDGE_CASE";
  }
  return "PRIMARY";
}

function inferNodeSeverity(node: WorkbenchNode, explicit?: FlowSeverityBand): FlowSeverityBand | undefined {
  if (explicit) return explicit;
  const note = node.note || "";
  if (note.includes("severity:CRITICAL")) return "CRITICAL";
  if (note.includes("severity:HIGH")) return "HIGH";
  if (note.includes("severity:MEDIUM")) return "MEDIUM";
  if (note.includes("severity:LOW")) return "LOW";
  return undefined;
}

export function mapSynthesizedPlanToWorkbenchGraph(plan: SynthesizedFlowPlan): {
  nodes: WorkbenchNode[];
  transitions: WorkbenchTransition[];
} {
  const nodes: WorkbenchNode[] = plan.nodes.map((n) => ({
    id: n.id,
    screenKey: n.screenKey,
    title: n.title,
    nodeType: n.nodeType === "condition" ? "condition" : "screen",
    activeSubState: "DEFAULT",
    fixtureRef: "DEFAULT",
    routePath: n.routePath,
    posX: n.posX,
    posY: n.posY,
    version: 1,
    clusterId: n.clusterId,
    note: `tier:${n.flowTier} severity:${n.severityBand}`,
    status: "synced",
  }));

  const transitions: WorkbenchTransition[] = plan.edges.map((e) => ({
    id: e.id,
    sourceNodeId: e.sourceNodeId,
    targetNodeId: e.targetNodeId,
    triggerEvent: e.triggerEvent,
    edgeType: canonicalToEdgeType(e.flowType),
    conditionLabel: e.guardCondition || undefined,
    guardCondition: e.guardCondition,
    version: 1,
    status: "synced",
  }));

  return { nodes, transitions };
}

export function buildAuxMetadataFromPlan(plan: SynthesizedFlowPlan): AuxFlowMetadata {
  const nodeTiers = new Map<string, FlowTier>();
  const nodeSeverities = new Map<string, FlowSeverityBand>();
  const edgeTiers = new Map<string, FlowTier>();
  const substateFixtures = new Map<string, Partial<Record<NodeSubState, string>>>();

  for (const n of plan.nodes) {
    nodeTiers.set(n.id, n.flowTier);
    nodeSeverities.set(n.id, n.severityBand);
  }
  for (const e of plan.edges) {
    edgeTiers.set(e.id, e.flowTier);
  }
  for (const b of plan.substates) {
    const existing = substateFixtures.get(b.nodeId) || {};
    existing[b.substate] = b.fixtureId;
    substateFixtures.set(b.nodeId, existing);
  }

  return { nodeTiers, nodeSeverities, edgeTiers, substateFixtures, lastSummary: plan.summary };
}

export function buildAuxMetadataFromStoredSubstates(items: StoredFlowSubstate[]): AuxFlowMetadata {
  const nodeTiers = new Map<string, FlowTier>();
  const nodeSeverities = new Map<string, FlowSeverityBand>();
  const substateFixtures = new Map<string, Partial<Record<NodeSubState, string>>>();

  for (const item of items) {
    nodeTiers.set(item.nodeId, item.flowTier);
    nodeSeverities.set(item.nodeId, item.severityBand);
    const existing = substateFixtures.get(item.nodeId) || {};
    existing[item.substate] = item.fixtureId;
    substateFixtures.set(item.nodeId, existing);
  }

  return { nodeTiers, nodeSeverities, edgeTiers: new Map(), substateFixtures, lastSummary: null };
}

export function resolveLiveTierMetadata(
  nodes: WorkbenchNode[],
  transitions: WorkbenchTransition[],
  aux: AuxFlowMetadata
): TierMetadata {
  const nodeTiers = new Map<string, FlowTier>();
  const nodeSeverities = new Map<string, FlowSeverityBand>();
  const edgeTiers = new Map<string, FlowTier>();

  for (const n of nodes) {
    nodeTiers.set(n.id, inferNodeTier(n, aux.nodeTiers.get(n.id)));
    const sev = inferNodeSeverity(n, aux.nodeSeverities.get(n.id));
    if (sev) nodeSeverities.set(n.id, sev);
  }
  for (const tr of transitions) {
    const explicit = aux.edgeTiers.get(tr.id);
    if (explicit) {
      edgeTiers.set(tr.id, explicit);
      continue;
    }
    const isEdgeCase =
      tr.edgeType === "fallback" ||
      tr.edgeType === "loopback" ||
      nodeTiers.get(tr.sourceNodeId) === "EDGE_CASE" ||
      nodeTiers.get(tr.targetNodeId) === "EDGE_CASE";
    edgeTiers.set(tr.id, isEdgeCase ? "EDGE_CASE" : "PRIMARY");
  }
  return { nodeTiers, nodeSeverities, edgeTiers, substateFixtures: aux.substateFixtures };
}
