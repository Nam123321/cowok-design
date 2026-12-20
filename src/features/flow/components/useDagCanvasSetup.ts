// @story 04.1, 04.4, 05.5
// @implements AC-04, AC-07, AC-08 (DAG Canvas ViewModel & Substate Hydration Hooks)
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiFlowSynthesize } from "@/api/flow-synthesize";
import { useTranslation } from "@/hooks/useTranslation";
import type { ApplyEdgeCasesResult } from "@/lib/validations/flow-synthesize";
import { ReadOnlyCanvasContext } from "../hooks/useCompanionCanvasState";
import type { WorkbenchNode, WorkbenchViewport } from "../store/flow-workbench-store";
import {
  type AuxFlowMetadata,
  buildAuxMetadataFromStoredSubstates,
  emptyAuxMetadata,
  resolveLiveTierMetadata,
} from "../utils/dag-synthesize-mapper";
import { useKeyedParallelCoordinator } from "../hooks/useKeyedParallelCoordinator";
import { dispatchTransitionToDaemon } from "../hooks/dispatchNodeExecution";
import { deriveDagLensSignals } from "./DagEdgeCaseLensBar";
import { findOrphanNodes } from "../utils/graph-analysis";
import type { DagEdgeStyle } from "../utils/dag-edge-path";
import { resolveCanvasCursor, useDagCanvasInteractions } from "./useDagCanvasInteractions";
import type { DagCanvas2DProps } from "./DagCanvas2D";

const EDGE_STYLE_STORAGE_KEY = "cowok-dag-edge-style";

function readInitialEdgeStyle(): DagEdgeStyle {
  if (typeof window === "undefined") return "branching";
  try {
    const raw = window.localStorage.getItem(EDGE_STYLE_STORAGE_KEY);
    if (raw === "branching" || raw === "chamfer45" || raw === "smooth") return raw;
  } catch {
    /* ignore storage errors */
  }
  return "branching";
}

const NOOP = () => {};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function useHydrateProjectSubstates(opts: {
  activeProjectId: string;
  sessionId?: string;
  portalKey: string;
  refreshTick: number;
  setAuxMeta: React.Dispatch<React.SetStateAction<AuxFlowMetadata>>;
  setShowEdgeCaseFlows: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { activeProjectId, sessionId, portalKey, refreshTick, setAuxMeta, setShowEdgeCaseFlows } = opts;
  const reqSeqRef = useRef(0);
  const scopeKeyRef = useRef("");
  useEffect(() => {
    const seq = ++reqSeqRef.current;
    const scopeKey = `${activeProjectId}::${sessionId ?? ""}::${portalKey}`;
    const isPortalSwitch = scopeKeyRef.current !== scopeKey;
    scopeKeyRef.current = scopeKey;
    if (isPortalSwitch) {
      setAuxMeta(emptyAuxMetadata());
      setShowEdgeCaseFlows(false);
    }
    if (!UUID_RE.test(activeProjectId)) return undefined;

    const controller = new AbortController();
    void apiFlowSynthesize
      .listSubstates(
        { projectId: activeProjectId, portalKey: portalKey !== "all" ? portalKey : undefined, sessionId },
        controller.signal
      )
      .then((resp) => {
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        setAuxMeta((prev) => {
          const hydrated = buildAuxMetadataFromStoredSubstates(resp.data.items);
          return {
            ...hydrated,
            edgeTiers: isPortalSwitch ? new Map() : prev.edgeTiers,
            lastSummary: isPortalSwitch ? null : prev.lastSummary,
          };
        });
      })
      .catch(() => undefined);

    return () => { controller.abort(); };
  }, [activeProjectId, portalKey, refreshTick, sessionId, setAuxMeta, setShowEdgeCaseFlows]);
}

function useThreeTierCanvasView(
  state: DagCanvas2DProps["state"],
  showEdgeCaseFlows: boolean,
  auxMeta: AuxFlowMetadata
) {
  return useMemo(() => {
    const meta = resolveLiveTierMetadata(state.nodes, state.transitions, auxMeta);
    const visibleNodes = showEdgeCaseFlows
      ? state.nodes
      : state.nodes.filter((n) => meta.nodeTiers.get(n.id) !== "EDGE_CASE");
    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
    const visibleTransitions = showEdgeCaseFlows
      ? state.transitions
      : state.transitions.filter(
          (tr) =>
            meta.edgeTiers.get(tr.id) !== "EDGE_CASE" &&
            tr.edgeType !== "fallback" &&
            tr.edgeType !== "loopback" &&
            visibleNodeIds.has(tr.sourceNodeId) &&
            visibleNodeIds.has(tr.targetNodeId)
        );
    const primaryCount = state.nodes.filter((n) => meta.nodeTiers.get(n.id) !== "EDGE_CASE").length;
    const edgeCaseCount = state.nodes.length - primaryCount;
    return { baseNodes: state.nodes, visibleNodes, visibleTransitions, meta, primaryCount, edgeCaseCount };
  }, [state.nodes, state.transitions, showEdgeCaseFlows, auxMeta]);
}

function buildCanvasInteractionConfig(opts: {
  props: DagCanvas2DProps;
  visibleNodes: WorkbenchNode[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  isReadOnly: boolean;
  defaultNewNodeTitle: string;
  handleUpdateNodePos: (nodeId: string, posX: number, posY: number) => void;
  handleUpdateVp: (vp: Partial<WorkbenchViewport>) => void;
}) {
  const { props, visibleNodes, containerRef, isReadOnly, defaultNewNodeTitle, handleUpdateNodePos, handleUpdateVp } = opts;
  return {
    state: props.state,
    visibleNodes,
    containerRef,
    isReadOnly,
    defaultNewNodeTitle,
    handleUpdateNodePos: isReadOnly ? NOOP : handleUpdateNodePos,
    handleUpdateVp,
    onSelectNode: props.onSelectNode,
    onSelectTransition: props.onSelectTransition,
    onAddNode: isReadOnly ? undefined : props.onAddNode,
    onAddTransition: isReadOnly ? NOOP : props.onAddTransition,
    onUndo: isReadOnly ? undefined : props.onUndo,
    onRedo: isReadOnly ? undefined : props.onRedo,
    onDuplicateNode: isReadOnly ? undefined : props.onDuplicateNode,
    onDeleteNode: isReadOnly ? undefined : props.onDeleteNode,
    onDeleteTransition: isReadOnly ? undefined : props.onDeleteTransition,
    onToggleMinimap: props.onToggleMinimap,
  };
}

function useAutoFitOnPortalSwitch(fitKey: string, visibleNodeCount: number, handleFitView: () => void) {
  const lastAutoFitKeyRef = useRef("");
  const fitViewRef = useRef(handleFitView);
  fitViewRef.current = handleFitView;
  useEffect(() => {
    if (visibleNodeCount === 0 || lastAutoFitKeyRef.current === fitKey) return undefined;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      const rafId = window.requestAnimationFrame(() => {
        lastAutoFitKeyRef.current = fitKey;
        fitViewRef.current();
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    lastAutoFitKeyRef.current = fitKey;
    fitViewRef.current();
    return undefined;
  }, [fitKey, visibleNodeCount]);
}

function useNodeSizeRegistry() {
  const [nodeSizes, setNodeSizes] = useState<Record<string, { width: number; height: number }>>({});
  const handleMeasureNodeSize = React.useCallback((nodeId: string, width: number, height: number) => {
    setNodeSizes((prev) => {
      const cur = prev[nodeId];
      if (cur && Math.abs(cur.width - width) < 1 && Math.abs(cur.height - height) < 1) return prev;
      return { ...prev, [nodeId]: { width, height } };
    });
  }, []);
  return { nodeSizes, handleMeasureNodeSize };
}

export function useDagCanvasSetup(props: DagCanvas2DProps, t: ReturnType<typeof useTranslation>["t"]) {
  const { state } = props;
  const isReadOnly = useContext(ReadOnlyCanvasContext) || state.activePortalKey === "all";
  const coordinator = useKeyedParallelCoordinator();
  const containerRef = useRef<HTMLDivElement>(null);
  const activeProjectId = (props.projectId || state.projectId || "").trim();
  const portalKey = state.activePortalKey || "default";
  const [showEdgeCaseFlows, setShowEdgeCaseFlows] = useState(false);
  const [auxMeta, setAuxMeta] = useState<AuxFlowMetadata>(emptyAuxMetadata);
  const [substateRefreshTick, setSubstateRefreshTick] = useState(0);
  const [edgeStyle, setEdgeStyle] = useState<DagEdgeStyle>(readInitialEdgeStyle);
  const handleChangeEdgeStyle = useCallback((next: DagEdgeStyle) => {
    setEdgeStyle(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(EDGE_STYLE_STORAGE_KEY, next);
      } catch {
        /* ignore storage errors */
      }
    }
  }, []);
  const { nodeSizes, handleMeasureNodeSize } = useNodeSizeRegistry();
  useHydrateProjectSubstates({ activeProjectId, sessionId: props.sessionId, portalKey, refreshTick: substateRefreshTick, setAuxMeta, setShowEdgeCaseFlows });

  const handleUpdateNodePos = props.onUpdateNodePosition || props.onUpdatePosition || NOOP;
  const handleUpdateVp = props.onUpdateViewport || props.onSetViewport || NOOP;
  const view = useThreeTierCanvasView(state, showEdgeCaseFlows, auxMeta);
  const ix = useDagCanvasInteractions(buildCanvasInteractionConfig({ props, visibleNodes: view.visibleNodes, containerRef, isReadOnly, defaultNewNodeTitle: t("flow.defaultNewNodeTitle", "Màn hình mới"), handleUpdateNodePos, handleUpdateVp }));
  const cursor = resolveCanvasCursor(ix.isPanning, ix.isSpacePressed, Boolean(ix.draggedNode));
  const orphanNodeIds = useMemo(
    () =>
      new Set(
        findOrphanNodes(
          view.visibleNodes.map((n) => ({ id: n.id })),
          view.visibleTransitions.map((tr) => ({ source: tr.sourceNodeId, target: tr.targetNodeId }))
        )
      ),
    [view.visibleNodes, view.visibleTransitions]
  );
  const activeJobs = coordinator.getActiveJobs();
  const handleCancelJob = useCallback((jobId: string) => {
    const job = activeJobs.find((j) => j.id === jobId);
    dispatchTransitionToDaemon({ projectId: job?.projectId || activeProjectId, kind: "cancel", jobId, fence: job?.fencingToken ?? 1, coordinator });
  }, [activeJobs, activeProjectId, coordinator]);
  const scopedStatus = useCallback(
    (nodeId: string) => coordinator.getNodeStatus(nodeId, { projectId: props.projectId, sessionId: props.sessionId }),
    [coordinator, props.projectId, props.sessionId]
  );
  const onAppliedRef = useRef(props.onAppliedEdgeCases);
  onAppliedRef.current = props.onAppliedEdgeCases;
  const handleAppliedEdgeCases = useCallback((res: ApplyEdgeCasesResult) => {
    setSubstateRefreshTick((n) => n + 1);
    onAppliedRef.current?.(res);
  }, []);
  const lensMeta = useMemo(
    () =>
      deriveDagLensSignals(view.baseNodes, auxMeta.lastSummary, {
        targetPersonas: props.targetPersonas,
        provenanceCounts: props.provenanceCounts,
        edgeCaseCategoryCounts: props.edgeCaseCategoryCounts,
      }),
    [view.baseNodes, auxMeta.lastSummary, props.targetPersonas, props.provenanceCounts, props.edgeCaseCategoryCounts]
  );
  useAutoFitOnPortalSwitch(`${activeProjectId}::${props.sessionId ?? ""}::${portalKey}`, view.visibleNodes.length, ix.handleFitView);
  const nodesRef = useRef(state.nodes);
  nodesRef.current = state.nodes;
  const nodeSizesRef = useRef(nodeSizes);
  nodeSizesRef.current = nodeSizes;
  const zoomRef = useRef(state.viewport.zoom || 1);
  zoomRef.current = state.viewport.zoom || 1;
  const handleUpdateVpRef = useRef(handleUpdateVp);
  handleUpdateVpRef.current = handleUpdateVp;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onFocusDagNode = (ev: Event) => {
      const detail = (ev as CustomEvent<{ nodeId?: string; targetZoom?: number }>).detail;
      const nodeId = detail?.nodeId;
      if (!nodeId) return;
      const target = nodesRef.current.find((n) => n.id === nodeId);
      if (!target) return;
      const el = containerRef.current;
      const viewW = el?.clientWidth || 720;
      const viewH = el?.clientHeight || 520;
      const hasExplicitZoom = typeof detail?.targetZoom === "number" && Number.isFinite(detail.targetZoom);
      const z = hasExplicitZoom ? (detail.targetZoom as number) : zoomRef.current;
      const sz = nodeSizesRef.current[target.id];
      const centerX = target.posX + (sz?.width ?? 220) / 2;
      const centerY = target.posY + (sz?.height ?? 96) / 2;
      handleUpdateVpRef.current({
        panX: Math.round(viewW / 2 - centerX * z),
        panY: Math.round(viewH / 2 - centerY * z),
        ...(hasExplicitZoom ? { zoom: z } : {}),
      });
    };
    window.addEventListener("cowok:focus-dag-node", onFocusDagNode);
    return () => window.removeEventListener("cowok:focus-dag-node", onFocusDagNode);
  }, []);
  return {
    isReadOnly, coordinator, containerRef, activeProjectId, showEdgeCaseFlows, setShowEdgeCaseFlows,
    auxMeta, nodeSizes, handleMeasureNodeSize, handleUpdateVp, view, ix, cursor, orphanNodeIds,
    activeJobs, handleCancelJob, scopedStatus, handleAppliedEdgeCases, lensMeta,
    edgeStyle, handleChangeEdgeStyle,
  };
}
