// @story 04.1
// @implements AC-03, AC-04, AC-06, AC-08
import { apiFlowWorkbench, FlowApiError } from "../../../api/flow-workbench";
import type { FlowGraphSnapshot } from "../../../lib/validations/flow-workbench";
import { normalizeFixtureRef, normalizeViewportPreset } from "../../../lib/validations/screen-fixture";
import { classifyThreeWayConflict, computeDraftDelta } from "./draft-delta";
import { cloneStructuralSnapshot, createDefaultClusters } from "./flow-workbench-mutations";
import { computeTopologicalAutoLayout, isCollapsedOrOverlappingLayout } from "../utils/dag-auto-layout";
import { clearSessionDraft, generateDraftUuid } from "./session-recovery";
import { sharedChatStore, toSessionChatKey } from "./shared-chat-sync";
import {
  canonicalToEdgeType,
  type FlowWorkbenchState,
  type StructuralSnapshot,
  type WorkbenchNode,
  type WorkbenchTransition,
} from "./flow-workbench-types";

export function snapshotDtoToStructural(dto: FlowGraphSnapshot): StructuralSnapshot {
  const nodes: WorkbenchNode[] = dto.nodes.map((n) => ({
    id: n.id,
    screenKey: n.screenKey,
    title: n.title,
    nodeType: n.nodeType,
    activeSubState: normalizeFixtureRef(n.fixtureRef),
    fixtureRef: normalizeFixtureRef(n.fixtureRef),
    fixtureJson: n.fixtureJson,
    routePath: n.routePath,
    componentEntryPath: n.componentEntryPath,
    viewportPreset: normalizeViewportPreset(n.viewportPreset),
    posX: n.posX,
    posY: n.posY,
    version: n.version,
    layoutVersion: n.layoutVersion,
    clusterId: n.portalGroup?.trim() || (n.portalId && n.portalId !== "default" ? n.portalId : undefined),
    sharedAppShellId: n.sharedAppShellId ?? null,
    note: n.note,
    status: "synced",
  }));

  const transitions: WorkbenchTransition[] = dto.transitions.map((t) => ({
    id: t.id,
    sourceNodeId: t.sourceNodeId,
    targetNodeId: t.targetNodeId,
    triggerEvent: t.triggerEvent,
    edgeType: canonicalToEdgeType(t.flowType),
    conditionLabel: t.guardCondition || undefined,
    guardCondition: t.guardCondition,
    sourceCtaFfId: t.sourceCtaFfId ?? null,
    maxLoopIterations: t.maxLoopIterations ?? undefined,
    version: t.version,
    status: "synced",
  }));

  return {
    graphId: dto.graphId,
    portalKey: dto.portalKey || "default",
    availablePortals: dto.availablePortals || [],
    graphVersion: dto.graphVersion,
    layoutVersion: dto.layoutVersion,
    nodes,
    transitions,
  };
}

export function applyServerSnapshotToState(
  state: FlowWorkbenchState,
  snap: StructuralSnapshot,
  options?: { preserveSessionDraft?: boolean }
): void {
  state.activePortalKey = snap.portalKey || state.activePortalKey || "default";
  if (snap.availablePortals) state.availablePortals = snap.availablePortals;
  state.graphVersion = snap.graphVersion;
  state.layoutVersion = snap.layoutVersion;
  const serverClonedNodes: WorkbenchNode[] = JSON.parse(JSON.stringify(snap.nodes));
  const serverClonedTransitions: WorkbenchTransition[] = JSON.parse(JSON.stringify(snap.transitions));
  const layoutInputNodes: WorkbenchNode[] =
    state.activePortalKey === "all"
      ? serverClonedNodes.map((n) => ({
          ...n,
          clusterId: `${n.clusterId || "default"}`,
        }))
      : JSON.parse(JSON.stringify(snap.nodes));
  const serverBaseSnap = cloneStructuralSnapshot({
    graphVersion: snap.graphVersion,
    layoutVersion: snap.layoutVersion,
    nodes: serverClonedNodes,
    transitions: serverClonedTransitions,
    activePortalKey: state.activePortalKey,
    availablePortals: state.availablePortals,
  });
  state.nodes =
    state.activePortalKey === "all" || isCollapsedOrOverlappingLayout(layoutInputNodes)
      ? computeTopologicalAutoLayout(layoutInputNodes, serverClonedTransitions)
      : serverClonedNodes;
  state.transitions = serverClonedTransitions;
  state.persistedNodeIds = state.nodes.map((n) => n.id);
  state.ephemeralDraftNodeIds = [];
  state.clusters = createDefaultClusters(state.nodes);
  state.lastSyncedSnapshot = serverBaseSnap;
  state.isDraftDirty = false;
  state.draftId = null;
  state.deployStatus = "idle";
  state.conflictState = null;
  state.undoStack = [];
  state.redoStack = [];
  state.selectedNodeId = null;
  state.selectedNodeIds = [];
  state.selectedTransitionId = null;
  state.lastCoalescedNoteNodeId = null;
  if (!options?.preserveSessionDraft) {
    clearSessionDraft(state.projectId, state.activePortalKey || "default", state.sessionId);
  }
}

export function buildFlowChangesDraftJson(
  projectId: string,
  draftId: string,
  delta: ReturnType<typeof computeDraftDelta>
): string {
  return JSON.stringify(
    {
      schema: "cowok-design.flow-diff.v1",
      fileName: "flow-changes-draft.json",
      projectId,
      draftId,
      structuralDeltas: delta.payload,
      touchedNodeIds: Array.from(delta.touchedNodeIds),
      touchedEdgeIds: Array.from(delta.touchedEdgeIds),
    },
    null,
    2
  );
}

export async function runSyncDeployDraft(
  getState: () => FlowWorkbenchState,
  projectId: string,
  notify: () => void
): Promise<{ ok: boolean; status: "synced" | "conflict" | "error"; message?: string; flowChangesDraftJson?: string }> {
  const initial = getState();
  const targetPortal = (initial.activePortalKey || "default").trim();
  if (targetPortal === "all") {
    return { ok: false, status: "error", message: "Overview mode ('all') is read-only" };
  }
  initial.projectId = projectId;
  const draftId = initial.draftId || generateDraftUuid();
  initial.draftId = draftId;
  initial.deployStatus = "deploying";
  notify();

  try {
    const preSend = getState();
    const delta = computeDraftDelta(preSend.lastSyncedSnapshot, preSend, draftId);
    const cleanSessionId = preSend.sessionId?.trim();
    const deployPayload = cleanSessionId ? { ...delta.payload, sessionId: cleanSessionId } : delta.payload;
    const flowChangesDraftJson = buildFlowChangesDraftJson(projectId, draftId, delta);
    const committed = await apiFlowWorkbench.deployDraft(projectId, deployPayload);
    if ((getState().activePortalKey || "default") !== targetPortal) {
      return { ok: true, status: "synced", flowChangesDraftJson };
    }
    applyServerSnapshotToState(getState(), snapshotDtoToStructural(committed));
    sharedChatStore.appendMessage(toSessionChatKey(projectId, "default-flow"), {
      id: `flow-draft-${draftId}`,
      sender: "agent",
      text: `[flow-changes-draft.json] Applied structuralDeltas (nodes: ${delta.touchedNodeIds.size}, edges: ${delta.touchedEdgeIds.size}).`,
      timestamp: `${String(new Date().getHours()).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}`,
      createdAtMs: Date.now(),
    });
    notify();
    return { ok: true, status: "synced", flowChangesDraftJson };
  } catch (err) {
    if (err instanceof FlowApiError && err.status === 409) {
      const curr = getState();
      if ((curr.activePortalKey || "default") !== targetPortal) {
        return { ok: false, status: "conflict", message: err.message };
      }
      const delta = computeDraftDelta(curr.lastSyncedSnapshot, curr, draftId);
      const remoteDto = await apiFlowWorkbench.getSnapshot(projectId, targetPortal);
      const latest = getState();
      if ((latest.activePortalKey || "default") !== targetPortal) {
        return { ok: false, status: "conflict", message: err.message };
      }
      const remoteSnap = snapshotDtoToStructural(remoteDto);
      const classification = classifyThreeWayConflict(curr.lastSyncedSnapshot, remoteSnap, delta);
      latest.deployStatus = "conflict";
      latest.conflictState = {
        kind: classification.kind,
        collidingNodeIds: classification.collidingNodeIds,
        collidingEdgeIds: classification.collidingEdgeIds,
        remoteSnapshot: remoteSnap,
        backupJson: JSON.stringify(delta.payload, null, 2),
      };
      notify();
      return { ok: false, status: "conflict", message: err.message };
    }
    if ((getState().activePortalKey || "default") === targetPortal) {
      getState().deployStatus = "error";
      notify();
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: "error", message: msg };
  }
}

export async function runResolveConflict(
  getState: () => FlowWorkbenchState,
  choice: "keep_mine" | "take_agent" | "inspect_collisions",
  notify: () => void
): Promise<{ backupJson?: string }> {
  const state = getState();
  const conflict = state.conflictState;
  if (!conflict) return {};

  if (choice === "inspect_collisions") {
    const firstNode = conflict.collidingNodeIds[0] || null;
    const firstEdge = firstNode ? null : conflict.collidingEdgeIds[0] || null;
    state.selectedNodeId = firstNode;
    state.selectedTransitionId = firstEdge;
    notify();
    return {};
  }

  if (choice === "take_agent") {
    const backupJson = conflict.backupJson;
    applyServerSnapshotToState(state, conflict.remoteSnapshot);
    notify();
    return { backupJson };
  }

  // "keep_mine": rebase baseSnapshot onto remoteSnapshot with bumped versions and retry once with fresh draftId
  const remoteNodesById = new Map(conflict.remoteSnapshot.nodes.map((n) => [n.id, n]));
  const remoteEdgesById = new Map(conflict.remoteSnapshot.transitions.map((e) => [e.id, e]));
  state.nodes = state.nodes.map((n) => {
    const r = remoteNodesById.get(n.id);
    return r ? { ...n, version: r.version, layoutVersion: r.layoutVersion } : n;
  });
  state.transitions = state.transitions.map((e) => {
    const r = remoteEdgesById.get(e.id);
    return r ? { ...e, version: r.version } : e;
  });
  state.lastSyncedSnapshot = conflict.remoteSnapshot;
  state.graphVersion = conflict.remoteSnapshot.graphVersion;
  state.layoutVersion = conflict.remoteSnapshot.layoutVersion;
  state.draftId = generateDraftUuid();
  state.conflictState = null;
  await runSyncDeployDraft(getState, state.projectId, notify);
  return {};
}
