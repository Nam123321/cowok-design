// @story 04.1
// @implements AC-06, AC-08
import type { DeployDraftInput } from "../../../lib/validations/flow-workbench";
import { normalizeFixtureRef, normalizeViewportPreset } from "../../../lib/validations/screen-fixture";
import {
  edgeTypeToCanonical,
  normalizeSemanticNodeType,
  type StructuralSnapshot,
  type WorkbenchNode,
  type WorkbenchTransition,
} from "./flow-workbench-types";

export interface DraftDeltaSummary {
  payload: DeployDraftInput;
  touchedNodeIds: Set<string>;
  touchedEdgeIds: Set<string>;
}

function hasSemanticNodeChange(base: WorkbenchNode, curr: WorkbenchNode): boolean {
  return (
    base.title !== curr.title ||
    normalizeSemanticNodeType(base.nodeType) !== normalizeSemanticNodeType(curr.nodeType) ||
    (base.routePath || "/") !== (curr.routePath || "/") ||
    normalizeFixtureRef(base.fixtureRef) !== normalizeFixtureRef(curr.fixtureRef) ||
    (base.fixtureJson || "{}") !== (curr.fixtureJson || "{}") ||
    (base.note || "") !== (curr.note || "")
  );
}

const DEFAULT_MAX_LOOP_ITERATIONS = 3;

function hasSemanticEdgeChange(base: WorkbenchTransition, curr: WorkbenchTransition): boolean {
  return (
    base.sourceNodeId !== curr.sourceNodeId ||
    base.targetNodeId !== curr.targetNodeId ||
    base.triggerEvent !== curr.triggerEvent ||
    base.edgeType !== curr.edgeType ||
    (base.guardCondition || null) !== (curr.guardCondition || null) ||
    (base.sourceCtaFfId || null) !== (curr.sourceCtaFfId || null) ||
    (base.maxLoopIterations ?? DEFAULT_MAX_LOOP_ITERATIONS) !== (curr.maxLoopIterations ?? DEFAULT_MAX_LOOP_ITERATIONS)
  );
}

function buildCreatedNodeDtos(nodes: WorkbenchNode[], baseNodes: Map<string, WorkbenchNode>, fallbackPortalId: string) {
  return nodes
    .filter((n) => !baseNodes.has(n.id))
    .map((n) => ({
      id: n.id,
      portalId: n.clusterId?.trim() || fallbackPortalId,
      screenKey: n.screenKey,
      title: n.title,
      nodeType: normalizeSemanticNodeType(n.nodeType),
      routePath: n.routePath || "/",
      componentEntryPath: n.componentEntryPath || "",
      fixtureRef: normalizeFixtureRef(n.fixtureRef),
      fixtureJson: n.fixtureJson || "{}",
      note: n.note || "",
      viewportPreset: normalizeViewportPreset(n.viewportPreset),
      posX: n.posX,
      posY: n.posY,
    }));
}

function buildUpdatedNodeDtos(nodes: WorkbenchNode[], baseNodes: Map<string, WorkbenchNode>) {
  return nodes
    .filter((n) => baseNodes.has(n.id) && hasSemanticNodeChange(baseNodes.get(n.id)!, n))
    .map((n) => ({
      nodeId: n.id,
      patch: {
        title: n.title,
        nodeType: normalizeSemanticNodeType(n.nodeType),
        routePath: n.routePath || "/",
        fixtureRef: normalizeFixtureRef(n.fixtureRef),
        fixtureJson: n.fixtureJson || "{}",
        note: n.note || "",
        expectedVersion: baseNodes.get(n.id)!.version,
      },
    }));
}

const VALID_TRIGGERS = new Set(["onClick", "onSubmit", "onNavigate", "onTimeout", "custom"]);

function normalizeTriggerEvent(raw?: string): "onClick" | "onSubmit" | "onNavigate" | "onTimeout" | "custom" {
  return VALID_TRIGGERS.has(raw || "")
    ? (raw as "onClick" | "onSubmit" | "onNavigate" | "onTimeout" | "custom")
    : "custom";
}

function buildUpdatedTransitionDtos(
  transitions: WorkbenchTransition[],
  baseEdges: Map<string, WorkbenchTransition>
) {
  return transitions
    .filter((e) => baseEdges.has(e.id) && hasSemanticEdgeChange(baseEdges.get(e.id)!, e))
    .map((e) => {
      const b = baseEdges.get(e.id)!;
      const reversed = b.sourceNodeId === e.targetNodeId && b.targetNodeId === e.sourceNodeId;
      return {
        transitionId: e.id,
        patch: {
          flowType: edgeTypeToCanonical(e.edgeType),
          triggerEvent: normalizeTriggerEvent(e.triggerEvent),
          guardCondition: e.guardCondition ?? e.conditionLabel ?? null,
          sourceCtaFfId: e.sourceCtaFfId ?? undefined,
          maxLoopIterations: e.maxLoopIterations ?? undefined,
          allowConfirmedLoopback: e.edgeType === "loopback" ? true : undefined,
          reversed: reversed || undefined,
          expectedVersion: b.version,
        },
      };
    });
}

function buildUpdatedPositionDtos(nodes: WorkbenchNode[], baseNodes: Map<string, WorkbenchNode>) {
  return nodes
    .filter((n) => {
      const b = baseNodes.get(n.id);
      return b !== undefined && (b.posX !== n.posX || b.posY !== n.posY);
    })
    .map((n) => ({
      nodeId: n.id,
      posX: n.posX,
      posY: n.posY,
      expectedLayoutVersion: n.layoutVersion || baseNodes.get(n.id)!.layoutVersion || 1,
    }));
}

function buildCreatedTransitionDtos(transitions: WorkbenchTransition[], baseEdges: Map<string, WorkbenchTransition>) {
  return transitions
    .filter((e) => !baseEdges.has(e.id))
    .map((e) => ({
      id: e.id,
      sourceNodeId: e.sourceNodeId,
      targetNodeId: e.targetNodeId,
      flowType: edgeTypeToCanonical(e.edgeType),
      triggerEvent: normalizeTriggerEvent(e.triggerEvent),
      guardCondition: e.guardCondition ?? e.conditionLabel ?? null,
      sourceCtaFfId: e.sourceCtaFfId ?? undefined,
      maxLoopIterations: e.maxLoopIterations ?? undefined,
      allowConfirmedLoopback: e.edgeType === "loopback" ? true : undefined,
    }));
}

export function computeDraftDelta(
  baseSnapshot: StructuralSnapshot,
  currentDraft: { nodes: WorkbenchNode[]; transitions: WorkbenchTransition[]; activePortalKey?: string },
  draftId: string
): DraftDeltaSummary {
  const baseNodes = new Map(baseSnapshot.nodes.map((n) => [n.id, n]));
  const currNodes = new Map(currentDraft.nodes.map((n) => [n.id, n]));
  const baseEdges = new Map(baseSnapshot.transitions.map((e) => [e.id, e]));
  const currEdges = new Map(currentDraft.transitions.map((e) => [e.id, e]));
  const resolvedPortal = (currentDraft.activePortalKey || baseSnapshot.portalKey || "default").trim();
  if (resolvedPortal === "all") {
    throw new Error("Cannot compute write draft delta in read-only overview mode ('all')");
  }
  const writePortalKey = resolvedPortal || "default";

  const createdNodes = buildCreatedNodeDtos(currentDraft.nodes, baseNodes, writePortalKey);
  const updatedNodes = buildUpdatedNodeDtos(currentDraft.nodes, baseNodes);
  const deletedNodes = baseSnapshot.nodes
    .filter((n) => !currNodes.has(n.id))
    .map((n) => ({ nodeId: n.id, expectedVersion: n.version }));
  const updatedNodePositions = buildUpdatedPositionDtos(currentDraft.nodes, baseNodes);
  const createdTransitions = buildCreatedTransitionDtos(currentDraft.transitions, baseEdges);
  const updatedTransitions = buildUpdatedTransitionDtos(currentDraft.transitions, baseEdges);
  const deletedTransitions = baseSnapshot.transitions
    .filter((e) => !currEdges.has(e.id))
    .map((e) => ({ transitionId: e.id, expectedVersion: e.version }));

  return {
    payload: {
      draftId,
      ...(writePortalKey ? { portalKey: writePortalKey } : {}),
      expectedGraphVersion: Math.max(1, baseSnapshot.graphVersion || 1),
      createdNodes,
      updatedNodes,
      deletedNodes,
      updatedNodePositions,
      createdTransitions,
      updatedTransitions,
      deletedTransitions,
    },
    touchedNodeIds: new Set([...updatedNodes.map((u) => u.nodeId), ...deletedNodes.map((d) => d.nodeId)]),
    touchedEdgeIds: new Set([...updatedTransitions.map((u) => u.transitionId), ...deletedTransitions.map((d) => d.transitionId)]),
  };
}

export { classifyThreeWayConflict } from "./conflict-classifier";
