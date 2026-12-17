// @story 04.1, 04.4, 04.5
// @implements AC-01, AC-02, AC-06, AC-07, AC-08
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { FlowWorkbenchState, createNewFlowWorkbenchStore } from "../../../features/flow/store/flow-workbench-store";
import { CompanionCanvasTab, CanvasTabItem } from "../../../features/flow/components/CompanionCanvasTab";
import { DagCanvas2D } from "../../../features/flow/components/DagCanvas2D";
import { clearSessionDraft } from "../../../features/flow/store/session-recovery";
import { reloadSnapshotAfterSynthesize, usePortalSwitchHandlers } from "../hooks/usePortalSwitchHandlers";
import type {
  ApplyEdgeCasesResult,
  SynthesizedFlowPlan,
} from "../../../lib/validations/flow-synthesize";
import { ContextualNodeFloatingChat } from "../../../features/flow/components/ContextualNodeFloatingChat";
import type { useNodeProposalController } from "../../../features/proposals/hooks/useNodeProposalController";
import { ErrorBoundary } from "../../../components/ui/ErrorBoundary";
import { findOrphanNodes } from "../../../features/flow/utils/graph-analysis";
import { VisualClarificationModal } from "../../../features/sdi/components/VisualClarificationModal";
import {
  BrandVisualStudioModal,
  useBrandStudioController,
} from "../../../features/brand-studio";
import {
  LockedRuleChangeReceiptCard,
  useSketchPolishController,
  type FlowClosureSummary,
} from "../../../features/sketch-polish";
import type { LiveDirectionOption } from "../../../lib/validations/sketch-polish";
import { useWorkbenchGraphHandlers } from "../hooks/useWorkbenchGraphHandlers";
import { DEFAULT_FLOW_PROJECT_ID } from "../constants";
import { WorkbenchPrepLabHost } from "../../../features/prep-lab/WorkbenchPrepLabHost";
import { PatternRegistryDrawer } from "../../../features/ssot-registry/PatternRegistryDrawer";
import { useSsotRegistryState } from "../../../features/ssot-registry/useSsotRegistryState";
import { PageSteeringProvider } from "../../../features/flow/components/PageSteeringContext";
import { ProjectLifecycleProvider } from "../../../features/flow/components/ProjectLifecycleContext";
import { useDesignSystemShowcaseState } from "../../../features/flow/components/useDesignSystemShowcaseState";
import { useStageActiveElementSelection } from "../hooks/useStageActiveElementSelection";
import {
  resolveDeliverableKind,
  useStageBrandController,
  useWorkbenchUiEventsBridge,
} from "../hooks/useWorkbenchStageEvents";

const DEFAULT_LIVE_DIRECTIONS: readonly LiveDirectionOption[] = [
  {
    id: "dir-editorial-sketch",
    label: "Direction 1 · Monochrome Sketch",
    summary: "Warm sketch paper hierarchy first before locking brand colors.",
    accentHex: "var(--action-primary)",
    surfaceHex: "var(--bg-canvas)",
    skillSlug: "sketch-monochrome",
  },
  {
    id: "dir-polish-workbench",
    label: "Direction 2 · Polished Workbench",
    summary: "High-density Bento workspace with WCAG AA contrast guard.",
    accentHex: "var(--state-success)",
    surfaceHex: "var(--bg-surface)",
    skillSlug: "impeccable-polish",
  },
];

const FOCUS_OFFSET_X = 300;
const FOCUS_OFFSET_Y = 200;

export const WorkbenchSplitterDivider: React.FC<{ isDragging: boolean; onMouseDown: (e: React.MouseEvent) => void }> = ({ isDragging, onMouseDown }) => (
  <div
    id="splitterChatCanvas"
    role="separator"
    aria-orientation="vertical"
    data-dragging={isDragging ? "true" : undefined}
    onMouseDown={onMouseDown}
    style={{
      width: "4px",
      cursor: "col-resize",
      backgroundColor: isDragging ? "var(--action-primary)" : "var(--border-default)",
      zIndex: 10,
      flexShrink: 0,
      position: "relative",
      touchAction: "none",
      transition: isDragging ? "none" : "background-color 0.15s ease",
    }}
  />
);

const GraphErrorToast: React.FC<{ message: string; onClose: () => void }> = ({ message, onClose }) => {
  const { t } = useTranslation();
  return (
    <div role="alert" data-testid="graph-error-toast" style={{ position: "absolute", right: "16px", bottom: "16px", zIndex: 60, maxWidth: "380px", padding: "8px 12px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-elevated)", border: "1px solid var(--state-error)", boxShadow: "var(--shadow-lg)", color: "var(--state-error)", fontSize: "12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
      <span>{message}</span>
      <button type="button" onClick={onClose} aria-label={t("common.close", "Đóng")} className="cowok-btn cowok-btn-ghost" style={{ padding: "0 4px", fontSize: "12px", color: "var(--text-secondary)", cursor: "pointer" }}>×</button>
    </div>
  );
};

const FloatingChatOverlay: React.FC<{
  visible: boolean;
  activeTabId: string;
  projectId: string;
  sessionId: string;
  conversationTitle?: string;
  state: FlowWorkbenchState;
  store: ReturnType<typeof createNewFlowWorkbenchStore>;
  attachmentChips?: string[];
  attachmentSnippets?: Record<string, string>;
  onRemoveAttachmentChip?: (chip: string) => void;
  onAttachFiles?: (fileNames: string[], snippetsByName?: Record<string, string>) => void;
  onClearAttachments?: () => void;
  onOpenLeftChat?: () => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  activeElementFfId?: string | null;
  onClearElementFfId?: () => void;
}> = ({
  visible,
  activeTabId,
  projectId,
  sessionId,
  conversationTitle,
  state,
  store,
  attachmentChips = [],
  attachmentSnippets,
  onRemoveAttachmentChip,
  onAttachFiles,
  onClearAttachments,
  onOpenLeftChat,
  onOpenSettings,
  activeElementFfId,
  onClearElementFfId,
}) => {
  const isDeckFocus = activeTabId.includes("slide") || activeTabId.includes("deck");
  const selectedNodes = isDeckFocus ? [] : state.nodes.filter((n) => n.id === state.selectedNodeId || Boolean(state.selectedNodeIds?.includes(n.id)));
  if (!visible) return null;
  return (
    <ContextualNodeFloatingChat
      projectId={projectId} sessionId={sessionId} conversationTitle={conversationTitle} selectedNodes={selectedNodes}
      alwaysShowWhenCollapsed
      activeElementFfId={activeElementFfId}
      onClearElementFfId={onClearElementFfId}
      attachmentChips={attachmentChips} attachmentSnippets={attachmentSnippets}
      onRemoveAttachmentChip={onRemoveAttachmentChip} onAttachFiles={onAttachFiles}
      onClearAttachments={onClearAttachments}
      onDeselectNode={(id) => store.selectNode(id, true)}
      onClearSelection={() => {
        if (selectedNodes.length > 0) store.selectNode(null);
        else onClearAttachments?.();
      }}
      onOpenLeftChat={onOpenLeftChat} onOpenSettings={onOpenSettings}
      onFocusNode={(id) => {
        store.selectNode(id, false);
        const hasDagViewport =
          typeof document !== "undefined" && Boolean(document.querySelector('[data-testid="dag-canvas-2d"]'));
        if (hasDagViewport) {
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("cowok:focus-dag-node", { detail: { nodeId: id, targetZoom: 1 } }));
          }
          return;
        }
        const target = state.nodes.find((n) => n.id === id);
        if (target) store.setViewport({ panX: -target.posX + FOCUS_OFFSET_X, panY: -target.posY + FOCUS_OFFSET_Y, zoom: 1 });
      }}
    />
  );
};

export interface WorkbenchCanvasTabAreaProps {
  state: FlowWorkbenchState;
  store: ReturnType<typeof createNewFlowWorkbenchStore>;
  activeTabId: string;
  projectId?: string;
  chatProjectId?: string;
  sessionId?: string;
  sessionTitle?: string;
  sessionEntryKind?: "fe-dag" | "presentation";
  onTabChange: (id: string, format: CanvasTabItem["format"]) => void;
  graphHandlers: ReturnType<typeof useWorkbenchGraphHandlers>;
  onCommentOnNode: (nodeKey: string) => void;
  onAddQuoteChip?: (text: string) => void;
  onOpenLeftChat?: () => void;
  isLeftChatCollapsed?: boolean;
  attachmentChips?: string[];
  attachmentSnippets?: Record<string, string>;
  onRemoveAttachmentChip?: (chip: string) => void;
  onAttachFiles?: (fileNames: string[], snippetsByName?: Record<string, string>) => void;
  onClearAttachments?: () => void;
  onOpenSettings?: (tab?: "general" | "models" | "mcp" | "automations") => void;
  onOpenVisualQc?: () => void;
  onOpenTournament?: () => void;
  onOpenCertification?: () => void;
  activeTournamentRunCount?: number;
  proposalController?: ReturnType<typeof useNodeProposalController>;
  capsuleId?: string;
}

const SketchPolishOverlayModals: React.FC<{
  polish: ReturnType<typeof useSketchPolishController>;
}> = ({ polish }) => (
  <>
    <LockedRuleChangeReceiptCard
      receipt={polish.lockedRuleReceipt}
      onConfirmOverride={polish.handleConfirmRuleOverride}
      onDismiss={polish.dismissLockedRuleReceipt}
    />
    <VisualClarificationModal
      isOpen={polish.isClarifyOpen}
      variants={[]}
      liveDirections={polish.clarifySession?.directions ?? [...DEFAULT_LIVE_DIRECTIONS]}
      activeDirectionId={polish.clarifySession?.activeDirectionId ?? DEFAULT_LIVE_DIRECTIONS[0]!.id}
      generationEpoch={polish.clarifySession?.generationEpoch ?? 1}
      goalPrompt={polish.goalPrompt}
      clarifyLocale={polish.clarifyLocale}
      referenceApps={polish.referenceApps}
      themeModes={polish.themeModes}
      selectedPopularComponents={polish.selectedPopularComponents}
      onChangeGoalPrompt={polish.setGoalPrompt}
      onChangeClarifyLocale={polish.setClarifyLocale}
      onChangeReferenceApps={polish.setReferenceApps}
      onToggleThemeMode={polish.toggleThemeMode}
      onTogglePopularComponent={polish.togglePopularComponent}
      onSwitchLiveDirection={(dirId) => { void polish.handleSwitchLiveDirection(dirId); }}
      onConfirm={polish.handleConfirmStyleDirection}
      onClose={polish.handleCancelStyleModal}
    />
  </>
);

const TOOLBAR_STRIP_Z_INDEX = 35;
const ICON_SIZE_COMPACT = 12;
const ICON_STROKE_MONO = 1.85;

const COMPACT_TOOLBAR_STRIP_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "row",
  flexWrap: "nowrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "6px",
  height: "34px",
  minHeight: "34px",
  maxHeight: "36px",
  padding: "0 8px",
  boxSizing: "border-box",
  position: "relative",
  overflow: "visible",
  zIndex: TOOLBAR_STRIP_Z_INDEX,
  backgroundColor: "var(--bg-surface)",
  borderBottom: "1px solid var(--border-default)",
};

const SketchPolishToolbarStrip: React.FC<{
  onOpenPrepLab: () => void;
}> = ({ onOpenPrepLab }) => {
  const { t } = useTranslation();
  return (
    <div className="sp-toolbar-strip" data-testid="sketch-polish-strip" style={COMPACT_TOOLBAR_STRIP_STYLE}>
      <button
        type="button"
        className="sp-chip-btn"
        data-testid="open-prep-lab-btn"
        onClick={onOpenPrepLab}
        style={{ whiteSpace: "nowrap" }}
      >
        <BrandIcon name="layers" size={ICON_SIZE_COMPACT} strokeWidth={ICON_STROKE_MONO} color="currentColor" />
        <span>{t("prepLab.openButton", "Xử lý ảnh")}</span>
      </button>
    </div>
  );
};

const WorkbenchStageOverlays: React.FC<{
  props: WorkbenchCanvasTabAreaProps;
  polish: ReturnType<typeof useSketchPolishController>;
  brandStudio: ReturnType<typeof useBrandStudioController>;
  activeElementFfId: string | null;
  onClearElementFfId: () => void;
}> = ({ props, polish, brandStudio, activeElementFfId, onClearElementFfId }) => (
  <>
    <SketchPolishOverlayModals polish={polish} />
    <BrandVisualStudioModal controller={brandStudio} />
    <FloatingChatOverlay
      visible={Boolean(props.isLeftChatCollapsed)}
      activeTabId={props.activeTabId}
      projectId={props.chatProjectId ?? ""}
      sessionId={props.sessionId ?? "session-1"}
      conversationTitle={props.sessionTitle}
      state={props.state}
      store={props.store}
      attachmentChips={props.attachmentChips}
      attachmentSnippets={props.attachmentSnippets}
      onRemoveAttachmentChip={props.onRemoveAttachmentChip}
      onAttachFiles={props.onAttachFiles}
      onClearAttachments={props.onClearAttachments}
      onOpenLeftChat={props.onOpenLeftChat}
      onOpenSettings={props.onOpenSettings}
      activeElementFfId={activeElementFfId}
      onClearElementFfId={onClearElementFfId}
    />
    {props.graphHandlers.graphError && (
      <GraphErrorToast message={props.graphHandlers.graphError} onClose={props.graphHandlers.clearGraphError} />
    )}
  </>
);

const STAGE_MAIN_STYLE: React.CSSProperties = {
  flex: 1, minWidth: 0, minHeight: 0, height: "100%", display: "flex", flexDirection: "column", overflow: "hidden", position: "relative", backgroundColor: "var(--bg-canvas)",
};

function selectPreferredPrimaryNodeFallback(store: ReturnType<typeof createNewFlowWorkbenchStore>) {
  const after = store.getState();
  if (after.selectedNodeId || after.nodes.length === 0) return;
  const primary = after.nodes.filter((n) => !n.screenKey.startsWith("fmea-") && n.nodeType !== "condition" && !n.note?.includes("tier:EDGE_CASE"));
  const pool = primary.length > 0 ? primary : after.nodes;
  const preferred = pool.find((n) => /studio|home|dashboard|main/i.test(n.screenKey)) ?? pool[0];
  if (preferred) store.selectNode(preferred.id, false);
}

function useAutoSelectPrimaryNode(
  projectId: string,
  sessionId: string | undefined,
  state: FlowWorkbenchState,
  store: ReturnType<typeof createNewFlowWorkbenchStore>
) {
  const scopeKey = `${projectId}::${sessionId ?? ""}::${state.activePortalKey || "default"}`;
  const autoSelectedScopeRef = useRef<string | null>(null);
  useEffect(() => {
    if (autoSelectedScopeRef.current === scopeKey) return;
    if (state.selectedNodeId) { autoSelectedScopeRef.current = scopeKey; return; }
    if (state.nodes.length === 0) return;
    const primaryNodes = state.nodes.filter((n) => !n.screenKey.startsWith("fmea-") && n.nodeType !== "condition" && !n.note?.includes("tier:EDGE_CASE"));
    const pool = primaryNodes.length > 0 ? primaryNodes : state.nodes;
    const preferred = pool.find((n) => /studio|home|dashboard|main/i.test(n.screenKey)) ?? pool[0];
    if (preferred) { autoSelectedScopeRef.current = scopeKey; store.selectNode(preferred.id, false); }
  }, [scopeKey, state.nodes, state.selectedNodeId, store]);
}

function buildWorkbenchContexts(opts: {
  props: WorkbenchCanvasTabAreaProps; projectId: string; activeCapsuleId?: string;
  activeDeliverableKind: "app" | "website" | "deck"; polish: ReturnType<typeof useSketchPolishController>;
  flowClosureSummary: FlowClosureSummary; brandStudio: ReturnType<typeof useBrandStudioController>;
  applyPreviewTokens: (cssVars: Record<string, string>, label: string) => void;
  showcase: ReturnType<typeof useDesignSystemShowcaseState>;
  setIsComponentGalleryOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPrepLabOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pageSurfaceToken: string; setPageSurfaceToken: (t: string) => void;
  appliedBrandStage: { proposalId: string; modeId: string; cssVars: Record<string, string> } | null;
}) {
  const lifecycleValue = {
    projectId: opts.projectId, capsuleId: opts.activeCapsuleId ?? opts.props.capsuleId, kind: opts.activeDeliverableKind,
    stageSkin: opts.polish.stageSkin, cognitivePhase: opts.polish.cognitivePhase, flowClosureSummary: opts.flowClosureSummary,
    onChangeSkin: opts.polish.handleChangeSkin, onSelectPhase: opts.polish.handleSelectPhase,
    onEnterStyleStage: opts.polish.handleEnterConversationalStyle, onApproveV1: opts.polish.handleApproveV1,
    onOpenBrandStudio: opts.brandStudio.openStudio,
    onOpenHiddenSpecs: () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:open-hidden-specs")); },
    onOpenComponentGallery: () => opts.setIsComponentGalleryOpen(true),
    onOpenVisualQc: opts.props.onOpenVisualQc, onOpenTournament: opts.props.onOpenTournament,
    onOpenPrepLab: () => opts.setIsPrepLabOpen(true), onQuoteToChat: opts.props.onAddQuoteChip,
    onPreviewDesignSystemTokens: opts.applyPreviewTokens,
    ...opts.showcase,
  };
  const steeringValue = {
    activeChipId: opts.polish.activeChipId, isApplying: opts.polish.isApplying, canUndo: opts.polish.canUndo,
    onSelectChip: opts.polish.handleSelectChip, onUndo: opts.polish.handleUndo,
    pageSurfaceToken: opts.pageSurfaceToken, onSelectPageSurfaceToken: opts.setPageSurfaceToken,
    brandSwatches: {
      primary: opts.appliedBrandStage?.cssVars["--action-primary"] ?? "var(--action-primary)",
      surface: opts.appliedBrandStage?.cssVars["--bg-surface"] ?? "var(--bg-surface)",
      canvas: opts.appliedBrandStage?.cssVars["--bg-canvas"] ?? "var(--bg-canvas)",
      text: opts.appliedBrandStage?.cssVars["--text-primary"] ?? "var(--text-primary)",
    },
  };
  return { lifecycleValue, steeringValue };
}

function computeFlowClosureSummary(state: FlowWorkbenchState): FlowClosureSummary {
  const outgoingIds = new Set(state.transitions.map((tr) => tr.sourceNodeId));
  return {
    screenCount: state.nodes.length,
    popupCount: state.nodes.filter((n) => n.nodeType === "modal" || n.nodeType === "action").length,
    terminalLeafCount: state.nodes.filter((n) => !outgoingIds.has(n.id)).length,
  };
}

function resolveSelectedScreenId(state: FlowWorkbenchState): string {
  const selected = state.nodes.find((n) => n.id === state.selectedNodeId) ?? null;
  return selected?.screenKey || state.selectedNodeId || state.nodes[0]?.screenKey || state.nodes[0]?.id || "default";
}

function useDeployDraftHandler(state: FlowWorkbenchState, store: WorkbenchCanvasTabAreaProps["store"], projectId: string) {
  const [isDeploying, setIsDeploying] = useState(false);
  return async () => {
    if (state.activePortalKey === "all" || isDeploying) return;
    setIsDeploying(true);
    try { await store.syncDeployDraft(projectId); } finally { setIsDeploying(false); }
  };
}

function useWorkbenchStageViewModel(props: WorkbenchCanvasTabAreaProps) {
  const { state, store, activeTabId, projectId = "", sessionId, onAddQuoteChip, onOpenVisualQc, onOpenTournament } = props;
  const { t, locale } = useTranslation();
  const [portalError, setPortalError] = useState<string | null>(null);
  const [pageSurfaceToken, setPageSurfaceToken] = useState("var(--bg-canvas)");
  const [isPrepLabOpen, setIsPrepLabOpen] = useState(false);
  const [isComponentGalleryOpen, setIsComponentGalleryOpen] = useState(false);
  const [activeCapsuleId, setActiveCapsuleId] = useState<string | undefined>(props.capsuleId);
  useEffect(() => { setActiveCapsuleId(props.capsuleId); }, [projectId, props.capsuleId, sessionId]);
  const { activeElementFfId, clearActiveElementFfId } = useStageActiveElementSelection(state.selectedNodeId);
  const ssotGallery = useSsotRegistryState(projectId, "DeveloperPortal");
  useAutoSelectPrimaryNode(projectId, sessionId, state, store);
  const handleDeployDraft = useDeployDraftHandler(state, store, projectId);
  const latestScopeRef = useRef<{ projectId: string; sessionId?: string; portalKey: string }>({ projectId, sessionId, portalKey: state.activePortalKey || "default" });
  latestScopeRef.current = { projectId, sessionId, portalKey: state.activePortalKey || "default" };
  const reloadSeqRef = useRef(0);
  const handleSynthesizedFlow = (plan: SynthesizedFlowPlan) => {
    void reloadSnapshotAfterSynthesize({ projectId, sessionId, capturedPortal: state.activePortalKey || "default", plan, store, latestScopeRef, reloadSeqRef });
  };
  const handleAppliedEdgeCases = async (_res: ApplyEdgeCasesResult) => {
    const capPortal = state.activePortalKey || "default";
    clearSessionDraft(projectId, capPortal, sessionId);
    await reloadSnapshotAfterSynthesize({
      projectId,
      sessionId,
      capturedPortal: capPortal,
      store,
      latestScopeRef,
      reloadSeqRef,
      restoreSessionDraft: false,
      onError: setPortalError,
    });
    selectPreferredPrimaryNodeFallback(store);
  };
  const orphanCount = findOrphanNodes(state.nodes.map((n) => ({ id: n.id })), state.transitions.map((tr) => ({ source: tr.sourceNodeId, target: tr.targetNodeId }))).length;
  const resolvedScreenId = resolveSelectedScreenId(state);
  const polish = useSketchPolishController({ projectId, sessionId, screenId: resolvedScreenId, portalKey: state.activePortalKey, hasActiveScreen: state.nodes.length > 0, isReadOnly: state.activePortalKey === "all", locale: locale.startsWith("vi") ? "vi" : "en" });
  const { appliedBrandStage, brandStudio, applyPreviewTokens } = useStageBrandController({ projectId, sessionId, screenId: resolvedScreenId, portalKey: state.activePortalKey, locale, polish, onAddQuoteChip });
  useWorkbenchUiEventsBridge(projectId, brandStudio, onOpenTournament, () => setIsComponentGalleryOpen((prev) => !prev), sessionId);
  const flowClosureSummary = computeFlowClosureSummary(state);
  const handleNavigateScreen = (screenTarget: string) => {
    const trimmed = screenTarget.trim().replace(/^#/, "");
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    const trimmedPath = lower.length > 1 ? lower.replace(/\/+$/, "") : lower;
    const match =
      state.nodes.find((n) => [n.id, n.screenKey, n.routePath || ""].some((v) => v.toLowerCase() === lower)) ??
      state.nodes.find((n) => {
        const rp = (n.routePath || "").trim().toLowerCase();
        const normRp = rp.length > 1 ? rp.replace(/\/+$/, "") : rp;
        return normRp === trimmedPath || n.title.trim().toLowerCase() === lower;
      });
    if (match) store.selectNode(match.id, false);
  };
  const activeDeliverableKind = resolveDeliverableKind(activeTabId);
  const showcase = useDesignSystemShowcaseState({ projectId, activeDeliverableKind, activeCapsuleId: activeCapsuleId ?? props.capsuleId, onRefreshGallery: ssotGallery.refresh, onQuoteToChat: onAddQuoteChip, onSelectBrandRefSystem: brandStudio.setReferenceAppsText });
  const { lifecycleValue, steeringValue } = buildWorkbenchContexts({ props, projectId, activeCapsuleId, activeDeliverableKind, polish, flowClosureSummary, brandStudio, applyPreviewTokens, showcase, setIsComponentGalleryOpen, setIsPrepLabOpen, pageSurfaceToken, setPageSurfaceToken, appliedBrandStage });
  const confirmMsg = t("flow.confirmSwitchPortalDiscardDraft", "Bạn có thay đổi nháp chưa triển khai. Chuyển portal và bỏ thay đổi nháp?");
  const { handleSelectPortal, handleCreatePortal } = usePortalSwitchHandlers({ projectId, sessionId, state, store, confirmMsg, onPortalError: setPortalError });
  return { projectId, ssotGallery, activeElementFfId, clearActiveElementFfId, handleDeployDraft, handleSynthesizedFlow, handleAppliedEdgeCases, orphanCount, polish, brandStudio, appliedBrandStage, handleNavigateScreen, handleSelectPortal, handleCreatePortal, portalError, setPortalError, activeDeliverableKind, isPrepLabOpen, setIsPrepLabOpen, isComponentGalleryOpen, setIsComponentGalleryOpen, activeCapsuleId, setActiveCapsuleId, pageSurfaceToken, lifecycleValue, steeringValue, onOpenVisualQc };
}

export const WorkbenchCanvasTabArea: React.FC<WorkbenchCanvasTabAreaProps> = (props) => {
  const { state, store, activeTabId, sessionId, sessionEntryKind, onTabChange, graphHandlers, onCommentOnNode, onAddQuoteChip, proposalController } = props;
  const { t } = useTranslation();
  const vm = useWorkbenchStageViewModel(props);
  const { projectId, ssotGallery, activeElementFfId, clearActiveElementFfId, handleDeployDraft, handleSynthesizedFlow, handleAppliedEdgeCases, orphanCount, polish, brandStudio, appliedBrandStage, handleNavigateScreen, handleSelectPortal, handleCreatePortal, portalError, setPortalError, activeDeliverableKind, isPrepLabOpen, setIsPrepLabOpen, isComponentGalleryOpen, setIsComponentGalleryOpen, activeCapsuleId, setActiveCapsuleId, pageSurfaceToken, lifecycleValue, steeringValue } = vm;
  const sketchPolishBarNode = <SketchPolishToolbarStrip onOpenPrepLab={() => setIsPrepLabOpen(true)} />;
  const stageSurfaceStyle: React.CSSProperties = { flex: 1, minHeight: 0, position: "relative", overflow: "hidden", backgroundColor: pageSurfaceToken };
  const effectiveDraftDirty = state.activePortalKey === "all" ? false : state.isDraftDirty;
  return (
    <main data-brand-proposal={appliedBrandStage?.proposalId} data-brand-mode={appliedBrandStage?.modeId} style={STAGE_MAIN_STYLE}>
      {portalError && (
        <div role="alert" data-testid="portal-switch-error" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "6px 12px", fontSize: "12px", backgroundColor: "var(--state-warning-soft)", color: "var(--text-primary)", borderBottom: "1px solid var(--state-warning)" }}>
          <span>{portalError}</span>
          <button type="button" onClick={() => setPortalError(null)} aria-label={t("common.close", "Đóng")} style={{ border: "none", background: "transparent", cursor: "pointer", color: "inherit", fontWeight: 600 }}>×</button>
        </div>
      )}
      <div style={stageSurfaceStyle}>
      <ProjectLifecycleProvider value={lifecycleValue}>
      <PageSteeringProvider value={steeringValue}>
      <CompanionCanvasTab projectId={projectId} activePortalKey={state.activePortalKey} projectTitle={props.sessionTitle} sessionId={sessionId} sessionEntryKind={sessionEntryKind} activeTabId={activeTabId} onTabChange={onTabChange} selectedNodeId={state.selectedNodeId} onSelectNode={(id) => store.selectNode(id, false)} onNavigateScreen={handleNavigateScreen} nodes={state.nodes} transitions={state.transitions} isDraftDirty={effectiveDraftDirty} orphanCount={orphanCount} conflictState={state.conflictState} canUndo={state.activePortalKey === "all" ? false : (state.undoStack?.length || 0) > 0} canRedo={state.activePortalKey === "all" ? false : (state.redoStack?.length || 0) > 0} onUndo={() => store.undo()} onRedo={() => store.redo()} onResolveConflict={(c) => { void store.resolveConflict(c); }} onDeployDraft={() => { void handleDeployDraft(); }} onDiscardDraft={() => store.discardDraft()} onAttachRegionToChat={onCommentOnNode} onQuoteText={onAddQuoteChip} onSelectNodeSubState={(nid, sub) => store.setNodeSubState(nid, sub)} proposalController={proposalController} stageSkin={polish.stageSkin} sketchPolishBarNode={sketchPolishBarNode} onRegisterStageSkinSwap={polish.onRegisterStageSkinSwap} onRegisterStageApplyHtml={polish.onRegisterStageApplyHtml} onLockedRuleReceipt={polish.handleLockedRuleNotice} onActiveCapsuleIdChange={setActiveCapsuleId}>
        <ErrorBoundary fallbackTitle={t("errors.dagCanvasRender", "Lỗi hiển thị Canvas 2D DAG")} onReset={() => store.discardDraft()}>
          <DagCanvas2D state={state} projectId={projectId} sessionId={sessionId} isDraftDirty={effectiveDraftDirty} orphanCount={orphanCount} onDeployDraft={() => { void handleDeployDraft(); }} onDiscardDraft={() => store.discardDraft()} onUpdatePosition={graphHandlers.handleUpdatePosition} onSetViewport={graphHandlers.handleSetViewport} onSelectNode={(id, multi) => store.selectNode(id, multi)} onSelectTransition={(id) => store.selectTransition(id)} onAddNode={graphHandlers.handleAddNode} onAutoLayout={() => store.autoLayoutNodes()} onSelectSubState={(id, sub) => store.setNodeSubState(id, sub)} onDuplicateNode={(id) => store.duplicateNode(id)} onRenameNode={(id, title) => store.renameNode(id, title)} onDeleteNode={(id) => store.deleteNode(id)} onAddTransition={graphHandlers.handleAddTransition} onUpdateTransition={(id, u) => store.updateTransition(id, u)} onReverseTransition={graphHandlers.handleReverseTransition} onDeleteTransition={(id) => store.deleteTransition(id)} onUpdateNodeNote={(id, note) => store.updateNodeNote(id, note)} onToggleMinimap={() => store.toggleMinimap()} onUndo={() => store.undo()} onRedo={() => store.redo()} onCommentOnNode={onCommentOnNode} onSynthesizedFlow={handleSynthesizedFlow} onAppliedEdgeCases={(res) => { void handleAppliedEdgeCases(res); }} onSelectPortal={(portalKey) => { void handleSelectPortal(portalKey); }} onCreatePortal={handleCreatePortal} />
        </ErrorBoundary>
      </CompanionCanvasTab>
      </PageSteeringProvider>
      </ProjectLifecycleProvider>
      </div>
      <WorkbenchStageOverlays props={props} polish={polish} brandStudio={brandStudio} activeElementFfId={activeElementFfId} onClearElementFfId={clearActiveElementFfId} />
      <PatternRegistryDrawer
        isOpen={isComponentGalleryOpen}
        portalId={ssotGallery.portalId}
        patterns={ssotGallery.patterns}
        quarantinedCount={ssotGallery.quarantinedCount}
        isLoading={ssotGallery.isLoading}
        hasProject={Boolean(projectId)}
        projectId={projectId}
        activeDeliverableKind={activeDeliverableKind}
        activeCapsuleId={activeCapsuleId ?? props.capsuleId}
        onLockedSaved={onAddQuoteChip}
        onPortalChange={ssotGallery.setPortalId}
        onRefresh={() => { void ssotGallery.refresh(); }}
        onClose={() => setIsComponentGalleryOpen(false)}
      />
      <WorkbenchPrepLabHost isOpen={isPrepLabOpen} projectId={projectId} capsuleId={activeCapsuleId ?? props.capsuleId} activeSkinId="original" onClose={() => setIsPrepLabOpen(false)} onExportedSnippet={onAddQuoteChip} onSyncSubChatToMain={onAddQuoteChip} />
    </main>
  );
};
