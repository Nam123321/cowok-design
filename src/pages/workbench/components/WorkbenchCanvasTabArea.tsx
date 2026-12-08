// @story 04.1, 04.4, 04.5
// @implements AC-01, AC-02, AC-06, AC-07, AC-08
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import { FlowWorkbenchState, createNewFlowWorkbenchStore } from "../../../features/flow/store/flow-workbench-store";
import { CompanionCanvasTab, CanvasTabItem } from "../../../features/flow/components/CompanionCanvasTab";
import { DagCanvas2D, mapSynthesizedPlanToWorkbenchGraph } from "../../../features/flow/components/DagCanvas2D";
import type { SynthesizedFlowPlan } from "../../../lib/validations/flow-synthesize";
import { ContextualNodeFloatingChat } from "../../../features/flow/components/ContextualNodeFloatingChat";
import type { useNodeProposalController } from "../../../features/proposals/hooks/useNodeProposalController";
import { ErrorBoundary } from "../../../components/ui/ErrorBoundary";
import { findOrphanNodes } from "../../../features/flow/utils/graph-analysis";
import { VisualClarificationModal } from "../../../features/sdi/components/VisualClarificationModal";
import {
  BrandVisualStudioModal,
  HiddenSpecDrawer,
  useBrandStudioController,
} from "../../../features/brand-studio";
import {
  LockedRuleChangeReceiptCard,
  StageSkinToggleBar,
  SteeringChipsBar,
  UxPatternLockPopover,
  useSketchPolishController,
  type CognitivePhase,
  type FlowClosureSummary,
} from "../../../features/sketch-polish";
import type { LiveDirectionOption } from "../../../lib/validations/sketch-polish";
import { useWorkbenchGraphHandlers } from "../hooks/useWorkbenchGraphHandlers";
import { DEFAULT_FLOW_PROJECT_ID } from "../constants";
import {
  WorkbenchPrepLabHost,
  WorkbenchPrepLabStripControls,
} from "../../../features/prep-lab/WorkbenchPrepLabHost";
import { CANONICAL_SURFACE_SKINS } from "../../../lib/surface-skins-oklch";
import { useStageActiveElementSelection } from "../hooks/useStageActiveElementSelection";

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
  <div id="splitterChatCanvas" role="separator" aria-orientation="vertical" onMouseDown={onMouseDown} style={{ width: "4px", cursor: "col-resize", backgroundColor: isDragging ? "var(--action-primary)" : "var(--border-default)", zIndex: 10, flexShrink: 0, transition: isDragging ? "none" : "background-color 0.15s ease" }} />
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
      projectId={projectId} sessionId={sessionId} selectedNodes={selectedNodes}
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
const STEERING_POPOVER_Z_INDEX = 40;
const ICON_SIZE_COMPACT = 12;
const ICON_SIZE_CHEVRON = 11;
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

const STEERING_POPOVER_PANEL_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  left: 0,
  minWidth: "240px",
  maxWidth: "300px",
  padding: "8px",
  borderRadius: "var(--radius-sm)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  zIndex: STEERING_POPOVER_Z_INDEX,
};

function useDismissPopover(
  isOpen: boolean,
  ref: React.RefObject<HTMLDivElement | null>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (evt: MouseEvent) => {
      if (ref.current && !ref.current.contains(evt.target as Node)) onClose();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, ref, onClose]);
}

const SteeringChipsPopover: React.FC<{
  polish: ReturnType<typeof useSketchPolishController>;
}> = ({ polish }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  useDismissPopover(isOpen, popoverRef, () => setIsOpen(false));
  const hasActive = Boolean(polish.activeChipId);

  return (
    <div ref={popoverRef} style={{ position: "relative", display: "inline-flex", alignItems: "center", flexShrink: 0 }}>
      <button
        type="button"
        className={`sp-chip-btn${hasActive || isOpen ? " sp-chip-btn--active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-testid="steering-chips-popover-btn"
        onClick={() => setIsOpen((prev) => !prev)}
        style={{ whiteSpace: "nowrap" }}
      >
        <BrandIcon name="sliders" size={ICON_SIZE_COMPACT} strokeWidth={ICON_STROKE_MONO} color="currentColor" />
        <span>{t("sketchPolish.steeringPopoverBtn", "Tinh chỉnh")}</span>
        <BrandIcon name="chevron-down" size={ICON_SIZE_CHEVRON} strokeWidth={ICON_STROKE_MONO} color="currentColor" />
      </button>
      {isOpen && (
        <div role="dialog" aria-label={t("sketchPolish.steeringChipsLabel", "Tinh chỉnh nhanh")} data-testid="steering-chips-popover-panel" style={STEERING_POPOVER_PANEL_STYLE}>
          <SteeringChipsBar
            activeChipId={polish.activeChipId}
            isApplying={polish.isApplying}
            canUndo={polish.canUndo}
            onSelectChip={polish.handleSelectChip}
            onUndo={polish.handleUndo}
          />
        </div>
      )}
    </div>
  );
};

const SketchPolishToolbarStrip: React.FC<{
  projectId: string;
  activeDeliverableKind: "app" | "website" | "deck";
  polish: ReturnType<typeof useSketchPolishController>;
  brandStudio: ReturnType<typeof useBrandStudioController>;
  flowClosureSummary: FlowClosureSummary;
  onConversationalTasteDiscovery: () => void;
  onAddQuoteChip?: (text: string) => void;
  activeSkinId: string;
  onSelectSurfaceSkin: (skinId: string) => void;
  onOpenPrepLab: () => void;
}> = ({ projectId, activeDeliverableKind, polish, brandStudio, flowClosureSummary, onConversationalTasteDiscovery, onAddQuoteChip, activeSkinId, onSelectSurfaceSkin, onOpenPrepLab }) => (
  <div className="sp-toolbar-strip" data-testid="sketch-polish-strip" style={COMPACT_TOOLBAR_STRIP_STYLE}>
    <StageSkinToggleBar
      skin={polish.stageSkin}
      cognitivePhase={polish.cognitivePhase}
      onChangeSkin={polish.handleChangeSkin}
      onSelectPhase={polish.handleSelectPhase}
      onAdvanceToStyle={polish.handleAdvanceToStyle}
      onApproveV1={polish.handleApproveV1}
      onToggleSketchLens={polish.handleToggleSketchLens}
      oklchWarning={polish.oklchWarning}
      lastSwapMs={polish.lastSwapMs}
      onOpenClarify={polish.handleAdvanceToStyle}
      onOpenBrandStudio={brandStudio.openStudio}
      onOpenHiddenSpecs={brandStudio.openHiddenSpec}
      flowClosureSummary={flowClosureSummary}
      uxPatternsNode={<UxPatternLockPopover projectId={projectId} activeDeliverableKind={activeDeliverableKind} onLockedSaved={onAddQuoteChip} />}
    />
    <WorkbenchPrepLabStripControls activeSkinId={activeSkinId} onSelectSkin={(s) => onSelectSurfaceSkin(s.id)} onOpenPrepLab={onOpenPrepLab} />
    <SteeringChipsPopover polish={polish} />
  </div>
);

function useStageBrandController(opts: {
  projectId: string;
  screenId: string;
  locale: string;
  polish: ReturnType<typeof useSketchPolishController>;
  onAddQuoteChip?: (text: string) => void;
}) {
  const [appliedBrandStage, setAppliedBrandStage] = useState<{
    proposalId: string;
    modeId: string;
    cssVars: Record<string, string>;
  } | null>(null);
  const brandStudio = useBrandStudioController({
    projectId: opts.projectId,
    screenId: opts.screenId,
    locale: opts.locale,
    initialThemeModes: opts.polish.themeModes,
    onApplyBrandTokens: (proposal, activeModeId) => {
      const mode = proposal.themeModes.find((m) => m.modeId === activeModeId) ?? proposal.themeModes[0];
      const cssVars: Record<string, string> = {
        ...(mode?.tokens ?? {}),
        "--font-heading": proposal.fontPairing.heading,
        "--font-body": proposal.fontPairing.body,
        "--font-mono": proposal.fontPairing.mono,
      };
      setAppliedBrandStage({ proposalId: proposal.id, modeId: activeModeId, cssVars });
      opts.polish.handleChangeSkin("brand-color", cssVars);
    },
    onSyncToMainChat: (summaryText) => {
      opts.onAddQuoteChip?.(summaryText);
    },
  });
  return { appliedBrandStage, brandStudio };
}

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
    <HiddenSpecDrawer controller={brandStudio} />
    <FloatingChatOverlay
      visible={Boolean(props.isLeftChatCollapsed)}
      activeTabId={props.activeTabId}
      projectId={props.chatProjectId ?? ""}
      sessionId={props.sessionId ?? "session-1"}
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

const INVALIDATION_EVENT_KINDS = new Set([
  "DAG_SYNC", "DAG_UPDATED", "FLOW_UPDATED", "NAV_GRAPH_UPDATED", "SCREEN_UPDATED", "UX_PATTERNS_UPDATED", "UX_PATTERNS_LOCKED",
]);
const TOURNAMENT_EVENT_KINDS = new Set(["TOURNAMENT_OPEN", "OPEN_TOURNAMENT", "TOURNAMENT_LAUNCHED", "LAUNCH_TOURNAMENT"]);

function handleSingleWorkbenchUiEvent(opts: {
  kind: string;
  projectId: string;
  brandStudio: ReturnType<typeof useBrandStudioController>;
  onOpenTournament?: () => void;
}): void {
  const { kind, projectId, brandStudio, onOpenTournament } = opts;
  if (INVALIDATION_EVENT_KINDS.has(kind)) { window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId, kind } })); return; }
  if (TOURNAMENT_EVENT_KINDS.has(kind)) { onOpenTournament?.(); return; }
  if (kind === "UX_PATTERNS_OPEN") { window.dispatchEvent(new CustomEvent("cowok:open-ux-pattern-lock")); return; }
  if (kind === "SPECS_OPEN") { brandStudio.openHiddenSpec(); return; }
  if (kind === "BRAND_STUDIO_OPEN") brandStudio.openStudio();
}

function useWorkbenchUiEventsBridge(projectId: string, brandStudio: ReturnType<typeof useBrandStudioController>, onOpenTournament?: () => void) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUiEvents = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; uiEvents?: Array<{ type?: string; action?: string; kind?: unknown }> }>).detail;
      if (detail?.projectId && detail.projectId !== projectId) return;
      for (const item of detail?.uiEvents ?? []) {
        const kind = String(item.type ?? item.kind ?? item.action ?? "").toUpperCase().replace(/-/g, "_");
        handleSingleWorkbenchUiEvent({ kind, projectId, brandStudio, onOpenTournament });
      }
    };
    window.addEventListener("cowok:ui-events", onUiEvents);
    return () => window.removeEventListener("cowok:ui-events", onUiEvents);
  }, [brandStudio, onOpenTournament, projectId]);
}

const STAGE_MAIN_STYLE: React.CSSProperties = {
  flex: 1, minWidth: 0, height: "100%", display: "flex", flexDirection: "column", overflow: "hidden", position: "relative", backgroundColor: "var(--bg-canvas)",
};

function resolveDeliverableKind(activeTabId: string): "app" | "website" | "deck" {
  if (activeTabId.includes("slide") || activeTabId.includes("deck")) return "deck";
  if (activeTabId.includes("site") || activeTabId.includes("web")) return "website";
  return "app";
}

function buildStageSkinStyles(activeSurfaceSkinId: string): {
  stageMainStyleWithSkin: React.CSSProperties;
  stageSurfaceStyle: React.CSSProperties;
} {
  const activeSurfaceSkin = CANONICAL_SURFACE_SKINS.find((s) => s.id === activeSurfaceSkinId) ?? CANONICAL_SURFACE_SKINS[0];
  const baseSkinVars = activeSurfaceSkin?.surfaceCssVars ?? {};
  const mappedStageSkinVars =
    activeSurfaceSkin && activeSurfaceSkin.id !== "original"
      ? {
          ...baseSkinVars,
          "--bg-canvas": "var(--cowok-skin-bg)",
          "--bg-workspace": "var(--cowok-skin-bg)",
          "--bg-surface": "var(--cowok-skin-surface)",
          "--bg-elevated": "color-mix(in srgb, var(--cowok-skin-surface) 88%, var(--cowok-skin-ink) 12%)",
          "--bg-subtle": "color-mix(in srgb, var(--cowok-skin-surface) 92%, var(--cowok-skin-bg) 8%)",
          "--bg-selected": "color-mix(in srgb, var(--cowok-skin-accent) 14%, var(--cowok-skin-surface) 86%)",
          "--border-default": "var(--cowok-skin-border)",
          "--text-primary": "var(--cowok-skin-ink)",
          "--text-secondary": "color-mix(in srgb, var(--cowok-skin-ink) 74%, var(--cowok-skin-bg) 26%)",
          "--text-muted": "color-mix(in srgb, var(--cowok-skin-ink) 54%, var(--cowok-skin-bg) 46%)",
          "--action-primary": "var(--cowok-skin-accent)",
          backgroundColor: "var(--cowok-skin-bg)",
          color: "var(--cowok-skin-ink)",
        }
      : baseSkinVars;
  return {
    stageMainStyleWithSkin: { ...STAGE_MAIN_STYLE, ...baseSkinVars } as React.CSSProperties,
    stageSurfaceStyle: { flex: 1, minHeight: 0, position: "relative", overflow: "hidden", ...mappedStageSkinVars } as React.CSSProperties,
  };
}

export const WorkbenchCanvasTabArea: React.FC<WorkbenchCanvasTabAreaProps> = (props) => {
  const { state, store, activeTabId, projectId = DEFAULT_FLOW_PROJECT_ID, sessionId = "session-1", sessionEntryKind, onTabChange, graphHandlers, onCommentOnNode, onAddQuoteChip, onOpenVisualQc, onOpenTournament, onOpenCertification, activeTournamentRunCount, proposalController } = props;
  const { t, locale } = useTranslation();
  const [isDeploying, setIsDeploying] = useState(false);
  const [activeSurfaceSkinId, setActiveSurfaceSkinId] = useState("original");
  const [isPrepLabOpen, setIsPrepLabOpen] = useState(false);
  const [activeCapsuleId, setActiveCapsuleId] = useState<string | undefined>(props.capsuleId);
  const { activeElementFfId, clearActiveElementFfId } = useStageActiveElementSelection(state.selectedNodeId);
  const handleDeployDraft = async () => { if (!isDeploying) { setIsDeploying(true); try { await store.syncDeployDraft(projectId); } finally { setIsDeploying(false); } } };
  const handleSynthesizedFlow = (plan: SynthesizedFlowPlan) => { const mapped = mapSynthesizedPlanToWorkbenchGraph(plan); store.hydrate(mapped.nodes, mapped.transitions); };
  const orphanCount = findOrphanNodes(state.nodes.map((n) => ({ id: n.id })), state.transitions.map((tr) => ({ source: tr.sourceNodeId, target: tr.targetNodeId }))).length;
  const resolvedLocale = locale;
  const resolvedScreenId = state.selectedNodeId || state.nodes[0]?.id || "default";
  const polish = useSketchPolishController({ projectId, screenId: resolvedScreenId, locale: resolvedLocale.startsWith("vi") ? "vi" : "en" });
  const { appliedBrandStage, brandStudio } = useStageBrandController({ projectId, screenId: resolvedScreenId, locale: resolvedLocale, polish, onAddQuoteChip });
  useWorkbenchUiEventsBridge(projectId, brandStudio, onOpenTournament);
  const outgoingIds = new Set(state.transitions.map((tr) => tr.sourceNodeId));
  const flowClosureSummary: FlowClosureSummary = { screenCount: state.nodes.length, popupCount: state.nodes.filter((n) => n.nodeType === "modal" || n.nodeType === "action").length, terminalLeafCount: state.nodes.filter((n) => !outgoingIds.has(n.id)).length };
  const handleConversationalTasteDiscovery = () => { polish.handleEnterConversationalStyle(); onAddQuoteChip?.(t("sketchPolish.clarifyModalDesc", "Bước 2 · Khám phá Gu thẩm mỹ & Tournament: Hãy hỏi tôi về phong cách/sản phẩm tham chiếu rồi mở Đấu trường so sánh 2 phương án để chọn gu phù hợp.")); onOpenTournament?.(); };
  const handleNavigateScreen = (screenTarget: string) => {
    const norm = screenTarget.trim().toLowerCase();
    const match = state.nodes.find((n) => n.id.toLowerCase() === norm || n.screenKey.toLowerCase() === norm || (n.routePath || "").toLowerCase() === norm);
    if (match) store.selectNode(match.id, false);
  };
  const activeDeliverableKind = resolveDeliverableKind(activeTabId);
  const isDeckFocus = activeDeliverableKind === "deck";
  const sketchPolishBarNode = isDeckFocus ? null : <SketchPolishToolbarStrip projectId={projectId} activeDeliverableKind={activeDeliverableKind} polish={polish} brandStudio={brandStudio} flowClosureSummary={flowClosureSummary} onConversationalTasteDiscovery={handleConversationalTasteDiscovery} onAddQuoteChip={onAddQuoteChip} activeSkinId={activeSurfaceSkinId} onSelectSurfaceSkin={setActiveSurfaceSkinId} onOpenPrepLab={() => setIsPrepLabOpen(true)} />;
  const { stageMainStyleWithSkin, stageSurfaceStyle } = buildStageSkinStyles(activeSurfaceSkinId);
  return (
    <main data-brand-proposal={appliedBrandStage?.proposalId} data-brand-mode={appliedBrandStage?.modeId} data-surface-skin={activeSurfaceSkinId} style={stageMainStyleWithSkin}>
      <div style={stageSurfaceStyle}>
      <CompanionCanvasTab projectId={projectId} sessionId={sessionId} sessionEntryKind={sessionEntryKind} activeTabId={activeTabId} onTabChange={onTabChange} selectedNodeId={state.selectedNodeId} onSelectNode={(id) => store.selectNode(id, false)} onNavigateScreen={handleNavigateScreen} nodes={state.nodes} isDraftDirty={state.isDraftDirty} orphanCount={orphanCount} conflictState={state.conflictState} canUndo={(state.undoStack?.length || 0) > 0} canRedo={(state.redoStack?.length || 0) > 0} onUndo={() => store.undo()} onRedo={() => store.redo()} onResolveConflict={(c) => { void store.resolveConflict(c); }} onDeployDraft={() => { void handleDeployDraft(); }} onDiscardDraft={() => store.discardDraft()} onAttachRegionToChat={onCommentOnNode} onQuoteText={onAddQuoteChip} onSelectNodeSubState={(nid, sub) => store.setNodeSubState(nid, sub)} proposalController={proposalController} stageSkin={polish.stageSkin} sketchPolishBarNode={sketchPolishBarNode} onRegisterStageSkinSwap={polish.onRegisterStageSkinSwap} onRegisterStageApplyHtml={polish.onRegisterStageApplyHtml} onLockedRuleReceipt={polish.handleLockedRuleNotice} onActiveCapsuleIdChange={setActiveCapsuleId}>
        <ErrorBoundary fallbackTitle={t("errors.dagCanvasRender", "Lỗi hiển thị Canvas 2D DAG")} onReset={() => store.discardDraft()}>
          <DagCanvas2D state={state} projectId={projectId} sessionId={sessionId} onUpdatePosition={graphHandlers.handleUpdatePosition} onSetViewport={graphHandlers.handleSetViewport} onSelectNode={(id, multi) => store.selectNode(id, multi)} onSelectTransition={(id) => store.selectTransition(id)} onAddNode={graphHandlers.handleAddNode} onAutoLayout={() => store.autoLayoutNodes()} onSelectSubState={(id, sub) => store.setNodeSubState(id, sub)} onDuplicateNode={(id) => store.duplicateNode(id)} onRenameNode={(id, title) => store.renameNode(id, title)} onDeleteNode={(id) => store.deleteNode(id)} onAddTransition={graphHandlers.handleAddTransition} onUpdateTransition={(id, u) => store.updateTransition(id, u)} onReverseTransition={graphHandlers.handleReverseTransition} onDeleteTransition={(id) => store.deleteTransition(id)} onUpdateNodeNote={(id, note) => store.updateNodeNote(id, note)} onToggleMinimap={() => store.toggleMinimap()} onUndo={() => store.undo()} onRedo={() => store.redo()} onCommentOnNode={onCommentOnNode} onSynthesizedFlow={handleSynthesizedFlow} />
        </ErrorBoundary>
      </CompanionCanvasTab>
      </div>
      <WorkbenchStageOverlays props={props} polish={polish} brandStudio={brandStudio} activeElementFfId={activeElementFfId} onClearElementFfId={clearActiveElementFfId} />
      <WorkbenchPrepLabHost isOpen={isPrepLabOpen} projectId={projectId} capsuleId={activeCapsuleId ?? props.capsuleId} activeSkinId={activeSurfaceSkinId} onClose={() => setIsPrepLabOpen(false)} onExportedSnippet={onAddQuoteChip} onSyncSubChatToMain={onAddQuoteChip} />
    </main>
  );
};
