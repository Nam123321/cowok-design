// @story 04.1, 04.4, 05.5
// @implements AC-04, AC-07, AC-08, Story 05.5 3-Tier Flow DAG Lens & 4-SubState Node Pills
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import type { ProvenanceStatus } from "@/lib/validations/brand-assets";
import type { ApplyEdgeCasesResult, SynthesizedFlowPlan } from "@/lib/validations/flow-synthesize";
import { ReadOnlyCanvasContext } from "../hooks/useCompanionCanvasState";
import {
  WorkbenchNode,
  WorkbenchTransition,
  WorkbenchViewport,
  FlowWorkbenchState,
  NodeSubState,
} from "../store/flow-workbench-store";
import {
  type TierMetadata,
  mapSynthesizedPlanToWorkbenchGraph,
} from "../utils/dag-synthesize-mapper";
import { NodeExecutionJob, NodeQueueSummary, NodeJobStatus } from "../store/keyed-parallel-coordinator";
import { DagSvgEdges } from "./DagSvgEdges";
import { DagNodeCard, PortMouseDownArgs } from "./DagNodeCard";
import type { EdgeHighlightRole } from "./DagNodeHeaderAndPorts";
import { DagNodeSearchPopover, type SearchableDagNode } from "./DagNodeSearchPopover";
import { DagRightVerticalDock } from "./DagRightVerticalDock";
import { DagRadarMinimap } from "./DagRadarMinimap";
import { EdgeConditionInspector } from "./EdgeConditionInspector";
import { DagExecutionSummaryBadge } from "./DagExecutionSummaryBadge";
import {
  DagEdgeCaseLensBar,
  type DagPersonaChip,
  type EdgeCaseCategoryCode,
} from "./DagEdgeCaseLensBar";
import { DagPortalSwitcherBar } from "./DagPortalSwitcherBar";
import {
  NODE_WIDTH,
  NODE_HEIGHT,
  useDagCanvasInteractions,
} from "./useDagCanvasInteractions";
import { useDagCanvasSetup } from "./useDagCanvasSetup";

export interface DagCanvas2DProps {
  state: FlowWorkbenchState;
  projectId?: string;
  sessionId?: string;
  onUpdatePosition?: (nodeId: string, posX: number, posY: number) => void;
  onUpdateNodePosition?: (nodeId: string, posX: number, posY: number) => void;
  onSelectNode: (nodeId: string | null, isMulti?: boolean) => void;
  onSelectTransition: (transitionId: string | null) => void;
  onSetViewport?: (viewport: Partial<WorkbenchViewport>) => void;
  onUpdateViewport?: (viewport: Partial<WorkbenchViewport>) => void;
  onAddNode?: (title?: string, posX?: number, posY?: number) => void;
  onAutoLayout?: () => void;
  onSelectSubState?: (nodeId: string, subState: NodeSubState) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onRenameNode?: (nodeId: string, title: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  onAddTransition: (sourceNodeId: string, targetNodeId: string, edgeType?: WorkbenchTransition["edgeType"]) => void;
  onUpdateTransition?: (id: string, updates: Partial<WorkbenchTransition>) => void;
  onReverseTransition?: (id: string) => void;
  onDeleteTransition?: (id: string) => void;
  onUpdateNodeNote: (nodeId: string, note: string) => void;
  onToggleMinimap?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onCommentOnNode?: (screenKey: string) => void;
  onSynthesizedFlow?: (plan: SynthesizedFlowPlan) => void;
  onAppliedEdgeCases?: (res: ApplyEdgeCasesResult) => void;
  isDraftDirty?: boolean;
  orphanCount?: number;
  onDeployDraft?: () => void;
  onDiscardDraft?: () => void;
  onSelectPortal?: (portalKey: string) => void;
  onCreatePortal?: (portalKey: string, title: string) => Promise<void> | void;
  targetPersonas?: ReadonlyArray<DagPersonaChip | string>;
  provenanceCounts?: Partial<Record<ProvenanceStatus, number>>;
  edgeCaseCategoryCounts?: Partial<Record<EdgeCaseCategoryCode, number>>;
}

const CANVAS_GRID_SIZE = 24;
const OVERLAY_BAR_Z_INDEX = 20;
const NOOP = () => {};

export { mapSynthesizedPlanToWorkbenchGraph };

interface DagNodesListProps {
  nodes: WorkbenchNode[];
  orphanNodeIds: Set<string>;
  selectedNodeId: string | null;
  edgeHighlightRoles?: ReadonlyMap<string, EdgeHighlightRole>;
  readOnly?: boolean;
  onNodeMouseDown: (e: React.MouseEvent, node: WorkbenchNode) => void;
  onPortMouseDown: (args: PortMouseDownArgs) => void;
  onUpdateNodeNote: (nodeId: string, note: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onRenameNode?: (nodeId: string, title: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  onCommentOnNode?: (screenKey: string) => void;
  tierMeta: TierMetadata;
  getNodeStatus: (nodeId: string) => { status: NodeJobStatus; queuePosition: number } | null;
  onMeasureNodeSize?: (nodeId: string, width: number, height: number) => void;
}

const DagNodesList = React.memo(function DagNodesList({
  nodes,
  orphanNodeIds,
  selectedNodeId,
  edgeHighlightRoles,
  readOnly = false,
  onNodeMouseDown,
  onPortMouseDown,
  onUpdateNodeNote,
  onDuplicateNode,
  onRenameNode,
  onDeleteNode,
  onCommentOnNode,
  tierMeta,
  getNodeStatus,
  onMeasureNodeSize,
}: DagNodesListProps) {
  const stepByNodeId = useMemo(() => {
    const primarySorted = nodes
      .filter((n) => (tierMeta.nodeTiers.get(n.id) || "PRIMARY") === "PRIMARY")
      .slice()
      .sort((a, b) => (a.posX !== b.posX ? a.posX - b.posX : a.posY - b.posY));
    return new Map(primarySorted.map((n, idx) => [n.id, idx + 1]));
  }, [nodes, tierMeta.nodeTiers]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", pointerEvents: "none" }}>
      {nodes.map((node) => {
        const isSelected = selectedNodeId === node.id;
        return (
          <DagNodeCard
            key={node.id}
            node={node}
            isSelected={isSelected}
            isOrphan={orphanNodeIds.has(node.id)}
            compactMode={!isSelected}
            readOnly={readOnly}
            stepIndex={stepByNodeId.get(node.id)}
            onNodeMouseDown={onNodeMouseDown}
            onPortMouseDown={onPortMouseDown}
            onUpdateNote={readOnly ? NOOP : onUpdateNodeNote}
            onDuplicateNode={readOnly ? undefined : onDuplicateNode}
            onRenameNode={readOnly ? undefined : onRenameNode}
            onDeleteNode={readOnly ? undefined : onDeleteNode}
            onCommentOnNode={onCommentOnNode}
            nodeWidth={NODE_WIDTH}
            nodeHeight={NODE_HEIGHT}
            onMeasureNodeSize={onMeasureNodeSize}
            flowTier={tierMeta.nodeTiers.get(node.id) || "PRIMARY"}
            severityBand={tierMeta.nodeSeverities.get(node.id)}
            edgeHighlightRole={edgeHighlightRoles?.get(node.id) ?? null}
            executionStatus={getNodeStatus(node.id) || undefined}
          />
        );
      })}
    </div>
  );
});

function resolveEdgeInspectorActions(isReadOnly: boolean, props: DagCanvas2DProps) {
  if (isReadOnly) return { onUpdate: NOOP, onReverse: NOOP, onDelete: NOOP };
  return {
    onUpdate: (id: string, updates: Parameters<NonNullable<DagCanvas2DProps["onUpdateTransition"]>>[1]) => props.onUpdateTransition?.(id, updates),
    onReverse: (id: string) => props.onReverseTransition?.(id),
    onDelete: (id: string) => props.onDeleteTransition?.(id),
  };
}

function resolveDockControlProps(opts: {
  isReadOnly: boolean;
  state: FlowWorkbenchState;
  props: DagCanvas2DProps;
  ix: ReturnType<typeof useDagCanvasInteractions>;
  addTitle: string;
  edgeStyle: import("../utils/dag-edge-path").DagEdgeStyle;
  onChangeEdgeStyle: (style: import("../utils/dag-edge-path").DagEdgeStyle) => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
}) {
  const { isReadOnly, state, props, ix, addTitle, edgeStyle, onChangeEdgeStyle, isSearchOpen, onToggleSearch } = opts;
  const { onAddNode, onAutoLayout, onUndo, onRedo, onToggleMinimap, onDeployDraft, onDiscardDraft, orphanCount } = props;
  const handleAdd = () => (onAddNode ? onAddNode(addTitle) : undefined);
  return {
    zoom: state.viewport?.zoom || 1,
    canUndo: !isReadOnly && (state.undoStack?.length || 0) > 0,
    canRedo: !isReadOnly && (state.redoStack?.length || 0) > 0,
    isDraftDirty: !isReadOnly && Boolean(props.isDraftDirty ?? state.isDraftDirty),
    orphanCount: orphanCount ?? 0,
    isMinimapOpen: Boolean(state.isMinimapOpen),
    isReadOnly,
    edgeStyle,
    onChangeEdgeStyle,
    isSearchOpen,
    onToggleSearch,
    onAddNode: isReadOnly ? NOOP : handleAdd,
    onAutoLayout: isReadOnly ? undefined : onAutoLayout,
    onUndo: isReadOnly ? NOOP : onUndo || NOOP,
    onRedo: isReadOnly ? NOOP : onRedo || NOOP,
    onDeployDraft: isReadOnly ? undefined : onDeployDraft,
    onDiscardDraft: isReadOnly ? undefined : onDiscardDraft,
    onZoomIn: ix.handleZoomIn,
    onZoomOut: ix.handleZoomOut,
    onResetZoom: ix.handleResetZoom,
    onFitView: ix.handleFitView,
    onToggleMinimap: onToggleMinimap || NOOP,
  };
}

const DagCanvasHudLayer: React.FC<{
  props: DagCanvas2DProps;
  visibleNodes: WorkbenchNode[];
  nodeTiers: Map<string, "PRIMARY" | "EDGE_CASE">;
  ix: ReturnType<typeof useDagCanvasInteractions>;
  handleUpdateVp: (vp: Partial<WorkbenchViewport>) => void;
  summary: NodeQueueSummary;
  activeJobs: NodeExecutionJob[];
  onCancelJob: (jobId: string) => void;
  edgeStyle: import("../utils/dag-edge-path").DagEdgeStyle;
  onChangeEdgeStyle: (style: import("../utils/dag-edge-path").DagEdgeStyle) => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
}> = ({ props, visibleNodes, nodeTiers, ix, handleUpdateVp, summary, activeJobs, onCancelJob, edgeStyle, onChangeEdgeStyle, isSearchOpen, onToggleSearch }) => {
  const { t } = useTranslation();
  const isContextReadOnly = useContext(ReadOnlyCanvasContext);
  const isReadOnly = isContextReadOnly || props.state.activePortalKey === "all";
  const selectedTransition = props.state.transitions.find((tr) => tr.id === props.state.selectedTransitionId) || null;
  const edgeActions = resolveEdgeInspectorActions(isReadOnly, props);
  const dockProps = resolveDockControlProps({ isReadOnly, state: props.state, props, ix, addTitle: t("flow.defaultNewNodeTitle", "Màn hình mới"), edgeStyle, onChangeEdgeStyle, isSearchOpen, onToggleSearch });
  return (
    <>
      <DagExecutionSummaryBadge summary={summary} activeJobs={activeJobs} onCancelJob={onCancelJob} />
      <EdgeConditionInspector transition={selectedTransition} readOnly={isReadOnly} {...edgeActions} onClose={() => props.onSelectTransition(null)} />
      <DagRightVerticalDock {...dockProps} />
      {props.state.isMinimapOpen && (
        <DagRadarMinimap nodes={visibleNodes} selectedNodeId={props.state.selectedNodeId} nodeTiers={nodeTiers} viewport={props.state.viewport} onNavigate={(panX, panY) => handleUpdateVp({ panX, panY })} />
      )}
    </>
  );
};

export const DagCanvas2D: React.FC<DagCanvas2DProps> = (props) => {
  const { state } = props;
  const { t } = useTranslation();
  const vm = useDagCanvasSetup(props, t);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const pendingFocusNodeIdRef = useRef<string | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const pendingId = pendingFocusNodeIdRef.current;
    if (!pendingId) return;
    if (!state.nodes.some((n) => n.id === pendingId)) return;
    pendingFocusNodeIdRef.current = null;
    propsRef.current.onSelectNode(pendingId, false);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:focus-dag-node", { detail: { nodeId: pendingId, targetZoom: 1 } }));
    }
  }, [state.nodes]);

  const edgeHighlightRoles = useMemo(() => {
    const map = new Map<string, EdgeHighlightRole>();
    if (!state.selectedTransitionId) return map;
    const tr = state.transitions.find((item) => item.id === state.selectedTransitionId);
    if (!tr) return map;
    map.set(tr.sourceNodeId, "source");
    const targetTier = vm.view.meta.nodeTiers.get(tr.targetNodeId);
    const edgeTier = vm.view.meta.edgeTiers.get(tr.id);
    const isEdgeCaseTarget =
      tr.edgeType === "fallback" ||
      tr.edgeType === "loopback" ||
      edgeTier === "EDGE_CASE" ||
      targetTier === "EDGE_CASE";
    map.set(tr.targetNodeId, isEdgeCaseTarget ? "target-edge-case" : "target-main");
    return map;
  }, [state.selectedTransitionId, state.transitions, vm.view.meta.edgeTiers, vm.view.meta.nodeTiers]);

  const handleSearchSelectNode = useCallback((picked: SearchableDagNode) => {
    setIsSearchOpen(false);
    const curPortal = propsRef.current.state.activePortalKey || "default";
    const needsPortalSwitch = Boolean(picked.portalKey && picked.portalKey !== curPortal && propsRef.current.onSelectPortal);
    if (needsPortalSwitch) {
      pendingFocusNodeIdRef.current = picked.id;
      propsRef.current.onSelectPortal?.(picked.portalKey);
      return;
    }
    propsRef.current.onSelectNode(picked.id, false);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:focus-dag-node", { detail: { nodeId: picked.id, targetZoom: 1 } }));
    }
  }, []);

  const stableSelectTransition = useCallback((id: string | null) => propsRef.current.onSelectTransition(id), []);
  const stableUpdateNodeNote = useCallback((nodeId: string, note: string) => propsRef.current.onUpdateNodeNote(nodeId, note), []);
  const stableDuplicateNode = useCallback((nodeId: string) => propsRef.current.onDuplicateNode?.(nodeId), []);
  const stableRenameNode = useCallback((nodeId: string, title: string) => propsRef.current.onRenameNode?.(nodeId, title), []);
  const stableDeleteNode = useCallback((nodeId: string) => propsRef.current.onDeleteNode?.(nodeId), []);
  const stableCommentOnNode = useCallback((screenKey: string) => propsRef.current.onCommentOnNode?.(screenKey), []);

  const hasDuplicate = Boolean(props.onDuplicateNode);
  const hasRename = Boolean(props.onRenameNode);
  const hasDelete = Boolean(props.onDeleteNode);
  const hasComment = Boolean(props.onCommentOnNode);

  const gridPx = `${CANVAS_GRID_SIZE * state.viewport.zoom}px`;
  const stageTransform = `matrix(${state.viewport.zoom}, 0, 0, ${state.viewport.zoom}, ${state.viewport.panX}, ${state.viewport.panY})`;
  const portalKey = state.activePortalKey || "default";
  const portals = state.availablePortals || [];

  return (
    <div ref={vm.containerRef} className="dag-canvas-2d-container" data-testid="dag-canvas-2d" aria-label={t("flow.dagCanvas", "DAG 2D Canvas")} onMouseDown={vm.ix.handleCanvasMouseDown} onDoubleClick={vm.ix.handleCanvasDoubleClick} style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", backgroundColor: "var(--bg-canvas)", cursor: vm.cursor, userSelect: "none", touchAction: "none" }}>
      <div className="dag-canvas-bg" style={{ position: "absolute", inset: 0, backgroundImage: "radial-gradient(circle, var(--border-subtle) 1px, transparent 1px)", backgroundSize: `${gridPx} ${gridPx}`, backgroundPosition: `${state.viewport.panX}px ${state.viewport.panY}px`, pointerEvents: "none" }} />
      <div className="dag-zoom-stage" style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", transformOrigin: "0 0", transform: stageTransform, pointerEvents: "none" }}>
        <DagSvgEdges nodes={vm.view.visibleNodes} transitions={vm.view.visibleTransitions} clusters={state.clusters} selectedNodeId={state.selectedNodeId} selectedTransitionId={state.selectedTransitionId} onSelectTransition={stableSelectTransition} wiringSource={vm.ix.wiringSource} wiringCurrentPos={vm.ix.wiringCurrentPos} nodeWidth={NODE_WIDTH} nodeHeight={NODE_HEIGHT} nodeSizes={vm.nodeSizes} edgeTiers={vm.view.meta.edgeTiers} edgeStyle={vm.edgeStyle} />
        <DagNodesList
          nodes={vm.view.visibleNodes}
          orphanNodeIds={vm.orphanNodeIds}
          selectedNodeId={state.selectedNodeId}
          edgeHighlightRoles={edgeHighlightRoles}
          readOnly={vm.isReadOnly}
          onNodeMouseDown={vm.ix.handleNodeMouseDown}
          onPortMouseDown={vm.ix.handlePortMouseDown}
          onUpdateNodeNote={stableUpdateNodeNote}
          onDuplicateNode={hasDuplicate ? stableDuplicateNode : undefined}
          onRenameNode={hasRename ? stableRenameNode : undefined}
          onDeleteNode={hasDelete ? stableDeleteNode : undefined}
          onCommentOnNode={hasComment ? stableCommentOnNode : undefined}
          tierMeta={vm.view.meta}
          getNodeStatus={vm.scopedStatus}
          onMeasureNodeSize={vm.handleMeasureNodeSize}
        />
      </div>
      <div style={{ position: "absolute", top: "12px", left: "12px", right: "64px", zIndex: OVERLAY_BAR_Z_INDEX, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "8px", pointerEvents: "none" }}>
        <DagEdgeCaseLensBar stackedInOverlay projectId={vm.activeProjectId} sessionId={props.sessionId} activePortalKey={portalKey} nodes={vm.view.baseNodes} showEdgeCaseFlows={vm.showEdgeCaseFlows} onToggleEdgeCaseFlows={vm.setShowEdgeCaseFlows} edgeCaseBranchCount={vm.view.edgeCaseCount} lastSummary={vm.auxMeta.lastSummary} onAppliedEdgeCases={vm.handleAppliedEdgeCases} isReadOnly={vm.isReadOnly} isDraftDirty={Boolean(props.isDraftDirty ?? state.isDraftDirty)} targetPersonas={vm.lensMeta.targetPersonas} provenanceCounts={vm.lensMeta.provenanceCounts} edgeCaseCategoryCounts={vm.lensMeta.edgeCaseCategoryCounts} />
        <DagPortalSwitcherBar activePortalKey={portalKey} availablePortals={portals} onSelectPortal={props.onSelectPortal} onCreatePortal={props.onCreatePortal} isReadOnly={vm.isReadOnly} />
      </div>
      <DagCanvasHudLayer props={props} visibleNodes={vm.view.visibleNodes} nodeTiers={vm.view.meta.nodeTiers} ix={vm.ix} handleUpdateVp={vm.handleUpdateVp} summary={vm.coordinator.summary} activeJobs={vm.activeJobs} onCancelJob={vm.handleCancelJob} edgeStyle={vm.edgeStyle} onChangeEdgeStyle={vm.handleChangeEdgeStyle} isSearchOpen={isSearchOpen} onToggleSearch={() => setIsSearchOpen((v) => !v)} />
      {isSearchOpen && (
        <DagNodeSearchPopover
          projectId={vm.activeProjectId}
          sessionId={props.sessionId}
          activePortalKey={portalKey}
          availablePortals={portals}
          currentNodes={state.nodes}
          onSelectResult={handleSearchSelectNode}
          onClose={() => setIsSearchOpen(false)}
        />
      )}
    </div>
  );
};
