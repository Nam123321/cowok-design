// @story 04.1, 05.1, 05.3, 06.3
// @implements AC-03, AC-04, AC-06 Dual Pane HTML Stage
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { submitInlineHtmlProposal } from "../../proposals/utils/proposal-events";
import { useCmsSlideEditorController, type PostPatchByFfIdFn } from "../hooks/useCmsSlideEditorController";
import { usePersistedPresentationDeck } from "../hooks/usePersistedPresentationDeck";
import { useTranslation } from "../../../hooks/useTranslation";
import { useFormatter } from "../../../hooks/useFormatter";
import type { ChangeProposalResponse, DecideTradeoffInput } from "../../../lib/validations/change-proposal";
import { normalizeFixtureRef, type FixtureVariant } from "../../../lib/validations/screen-fixture";
import type { ChatArtifactSnapshotResponse } from "../../../lib/validations/version-snapshot";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import { guardReadOnlyAction, isHistoricalPreviewReadOnly, parseTurnManifestFiles } from "../../snapshots/utils/snapshot-engine";
import type { ScreenPreviewData } from "./companion-canvas-data";
import { buildPreviewDocumentHtml } from "../utils/html-sandbox-wrapper";
import type { CanvasTabItem, CompanionCanvasTabProps } from "./CompanionCanvasTab";
import { hydrateScreenOccHistory } from "../../../lib/sketch-polish-occ-store";
import { useDualPaneViewportState } from "../hooks/useCompanionCanvasState";
import { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import { useSlideCopilotController } from "../hooks/useSlideCopilotController";
import { DualPaneRightStage, StageLeftStructureSection, resolveBaseScreenDataForStage } from "./DualPaneStageSubpanes";
import { CompanionLiveHtmlRightPane } from "./CompanionLiveHtmlRightPane";
import { PresenterInlineSplitFallback } from "./PresenterInlineSplitFallback";
import { CowokToast } from "../../../components/ui/CowokToast";
import { usePresenterSessionController } from "../hooks/usePresenterSessionController";
import { usePresenterInlineCollapse } from "../hooks/usePresenterInlineCollapse";
import type { ChartSpecV12 } from "../../../lib/validations/presentation-chart-specs";
import type { GenerateDeckResponse } from "../../../lib/validations/deck-generation";
import type { PresenterBlackoutMode } from "../../../lib/validations/presentation-presenter";
import {
  applyHtmlWithCmsUpdate,
  buildCustomHtmlSlideMap,
  buildLiveRightPaneProps,
  buildSpeakerNotesMap,
  resolveSnapshotTagFromTurn,
  syncDashboardSummaryToMainChat,
} from "./companionStageUtils";

const SPLITTER_Z_INDEX = 15;
const DRAG_SHIELD_Z_INDEX = 9999;

export interface StageProps extends CompanionCanvasTabProps {
  activeTab: CanvasTabItem;
  vp: ReturnType<typeof useDualPaneViewportState>;
  splitContainerRef: React.RefObject<HTMLDivElement | null>;
  isLaunchpadOpen: boolean;
  onOpenLaunchpad: () => void;
  onCloseLaunchpad: () => void;
  isSampleDataOpen: boolean;
  onOpenSampleData: () => void;
  onCloseSampleData: () => void;
  isWalkthroughActive: boolean;
  onToggleWalkthrough: () => void;
  walkthroughViewMode?: "dual" | "full";
  onSetWalkthroughViewMode?: (mode: "dual" | "full") => void;
  walkthroughStepLabel?: string;
  walkthroughAutoPlay?: boolean;
  onToggleWalkthroughAutoPlay?: () => void;
  onWalkthroughPrev?: () => void;
  onWalkthroughNext?: () => void;
  onExitWalkthrough?: () => void;
  snapshotsCount?: number;
  activeCapsuleId?: string;
  activeDeliverableKind?: "app" | "website" | "deck";
  activeBlueprintRevision?: number;
  onBlueprintRevisionUpdated?: (nextRevision: number) => void;
  hasActiveCapsule?: boolean;
  onOpenBlueprint?: () => void;
  onOpenVersionHistory?: () => void;
  onOpenExportSection?: (section: ExportInitialSection) => void;
  isDesignerTalkOpen: boolean;
  onCloseDesignerTalk: () => void;
  isProposalDrawerOpen: boolean;
  isModalOpen: boolean;
  activeProposal: ChangeProposalResponse | null;
  onDecideTradeoff: (tradeoffId: string, input: DecideTradeoffInput) => Promise<void>;
  onGuardedSubStateSelect: (subState: FixtureVariant) => void;
  onGuardedModeSelect: (mode: "interact" | "click-dom" | "drag-box") => void;
  historicalPreviewTurn: ChatArtifactSnapshotResponse | null;
  versionMenuNode?: React.ReactNode;
  onCmsDirtyChange?: (isDirty: boolean) => void;
  onRegisterCmsGuardActions?: (actions: { flushAll: () => Promise<boolean>; discardAll: () => void; applyCustomHtml: (rawHtml: string) => Promise<{ ok: boolean; appliedHtml?: string }> } | null) => void;
  onTogglePresentDeck?: () => void;
  deckAutoPlay?: boolean;
  onToggleDeckAutoPlay?: () => void;
  onDeckPrev?: () => void;
  onDeckNext?: () => void;
  onExitPresent?: () => void;
  onEnterPresentDeck?: () => void;
  onPostDeckKeyNav?: (dir: "prev" | "next" | "goto", targetIndex?: number) => void;
  onRegisterDeckKeyNav?: (fn: ((dir: "prev" | "next" | "goto", targetIndex?: number) => void) | null) => void;
  onRegisterPresenterBindings?: (bindings: { isPresenterActive: boolean; toggleBlackoutKey: (mode: "black" | "white") => void } | null) => void;
}

function StageSplitter({ isDragging, onDragStart }: { isDragging: boolean; onDragStart: () => void }) {
  return (
    <div
      role="separator" aria-orientation="vertical" onMouseDown={(e) => { e.preventDefault(); onDragStart(); }}
      style={{ width: "4px", minWidth: "4px", height: "100%", cursor: "col-resize", backgroundColor: isDragging ? "var(--action-primary)" : "var(--border-default)", zIndex: SPLITTER_Z_INDEX }}
    />
  );
}

function useDualPanePreviewModel(p: StageProps, isSlideLensActive: boolean, selectedNode: NonNullable<StageProps["nodes"]>[number] | null, activeScreenData: ScreenPreviewData) {
  const { t, locale } = useTranslation();
  const { formatCurrency } = useFormatter({ locale });
  const { activeTab, vp } = p;
  const isSlide = isSlideLensActive;
  const effectiveStageLens: "userflow" | "slide-cms" = isSlide ? "slide-cms" : "userflow";
  const activeSlide = vp.slides[vp.activeSlideIndex] || vp.slides[0];
  const scopePrefix = `${p.sessionId || "default"}::${p.activePortalKey || "default"}::${activeTab.id}`;
  const targetKey = isSlide ? `${scopePrefix}::slide-cms::${activeSlide.id}` : `${scopePrefix}::userflow::${p.selectedNodeId || "default"}::screen`;
  const isHistoricalReadOnly = isHistoricalPreviewReadOnly(p.historicalPreviewTurn?.id) || p.activePortalKey === "all";
  const historicalHtmlFile = p.historicalPreviewTurn ? parseTurnManifestFiles(p.historicalPreviewTurn.manifestJson).find((f) => f.path.endsWith(".html")) : undefined;
  const customRawHtml = isHistoricalReadOnly ? historicalHtmlFile?.content : vp.customHtmlByTarget[targetKey];
  const rawKpi = isSlide ? activeSlide.kpi1 : activeScreenData.amount;
  const nextSeedHtml = buildPreviewDocumentHtml({
    structureLens: effectiveStageLens, activeSlide, activeScreenData,
    formattedAmount: typeof rawKpi === "number" ? formatCurrency(Number(rawKpi)) : String(rawKpi),
    labels: { lang: locale, kpi1Label: t("canvas.previewKpiLimitLabel", "Transaction Limit"), kpi2Label: t("canvas.previewKpiSecurityLabel", "Security Status"), kpi3Label: t("canvas.previewKpiLatencyLabel", "Response Time"), actionHint: t("canvas.previewFallbackHint", "Auto-synced live HTML preview from current graph state.") },
  });
  return { selectedNode, activeScreenData, activeSlide, targetKey, isHistoricalReadOnly, customRawHtml, nextSeedHtml, effectiveStageLens };
}

function useInlineHtmlEditorActions(p: StageProps, model: ReturnType<typeof useDualPanePreviewModel>) {
  const { activeTab, vp } = p;
  const { selectedNode, targetKey, isHistoricalReadOnly, nextSeedHtml, customRawHtml } = model;
  const handleToggleInlineCode = guardReadOnlyAction(isHistoricalReadOnly, () => {
    if (vp.isInlineCodeOpen && vp.dirtyBuffer) { vp.setShowDirtyGuardPrompt(true); return; }
    const seed = customRawHtml || nextSeedHtml;
    vp.setHtmlCodeText(seed); vp.setBaselineHtmlText(seed); vp.setShowDirtyGuardPrompt(false); vp.setIsInlineCodeOpen((prev) => !prev);
  });
  const handleApplyHtml = guardReadOnlyAction(isHistoricalReadOnly, (html: string) => {
    const prevHtml = vp.baselineHtmlText;
    vp.setBaselineHtmlText(html); vp.setShowDirtyGuardPrompt(false); vp.setCustomHtmlForTarget(targetKey, html); vp.setIsInlineCodeOpen(false);
    submitInlineHtmlProposal({ projectId: p.projectId, tabTitle: activeTab.title, nodeId: p.selectedNodeId, screenKey: selectedNode?.screenKey, updatedHtml: html, previousHtml: prevHtml });
  });
  return { handleToggleInlineCode, handleApplyHtml, handleRegionClick: (id: string) => vp.setHighlightedRegionId(id) };
}

function useStageCmsBindings(p: StageProps, isDeckTab: boolean) {
  const { locale } = useTranslation();
  const { formatTime } = useFormatter({ locale });
  const { vp } = p;
  const isHistoricalReadOnly = isHistoricalPreviewReadOnly(p.historicalPreviewTurn?.id) || p.activePortalKey === "all";
  const [deckReloadToken, setDeckReloadToken] = useState(0);
  const { deckId: persistedDeckId, isDeckResolving, snapshotsBySlide } = usePersistedPresentationDeck({ projectId: p.projectId, enabled: isDeckTab && vp.structureLens === "slide-cms", slides: vp.slides, setSlides: vp.setSlides, reloadToken: deckReloadToken, preferredDeckId: p.activeTab.deckId });
  const isCmsReadOnly = isHistoricalReadOnly || (isDeckTab && isDeckResolving);
  const activeSlide = vp.slides[vp.activeSlideIndex] || vp.slides[0];
  const postPatchByFfIdRef = useRef<PostPatchByFfIdFn | null>(null);
  const onRegisterPatchByFfId = useCallback((fn: PostPatchByFfIdFn | null) => { postPatchByFfIdRef.current = fn; }, []);
  const onUpdateActiveSlide = useCallback((patch: Partial<typeof activeSlide>) => guardReadOnlyAction(isHistoricalReadOnly, () => vp.setSlides((prev) => prev.map((it, i) => (i === vp.activeSlideIndex ? { ...it, ...patch } : it))))(), [isHistoricalReadOnly, vp]);
  const onUpdateSlideById = useCallback((slideId: string, patch: Partial<typeof activeSlide>) => guardReadOnlyAction(isHistoricalReadOnly, () => vp.setSlides((prev) => prev.map((it) => (it.id === slideId ? { ...it, ...patch } : it))))(), [isHistoricalReadOnly, vp]);
  const onHydrateCommittedHtml = useCallback((slideId: string, sanitizedHtml: string) => { if (sanitizedHtml) vp.setCustomHtmlForTarget(`${p.sessionId || "default"}::${p.activePortalKey || "default"}::${p.activeTab.id}::slide-cms::${slideId}`, sanitizedHtml); }, [p.activePortalKey, p.activeTab.id, p.sessionId, vp]);
  const onDiscardReloadDeck = useCallback(() => setDeckReloadToken((n) => n + 1), []);
  const onDeckGenerated = useCallback((_res: GenerateDeckResponse) => {
    vp.setActiveSlideIndex(0);
    setDeckReloadToken((n) => n + 1);
  }, [vp]);
  const cmsController = useCmsSlideEditorController({ projectId: p.projectId, deckId: persistedDeckId, activeSlide, isDrawerOpen: vp.isCmsDrawerOpen, isReadOnly: isCmsReadOnly, isDeckLoading: isDeckResolving, initialSnapshotsBySlide: snapshotsBySlide, onUpdateActiveSlide, onUpdateSlideById, onHydrateCommittedHtml, onDiscardReloadDeck, postPatchByFfIdRef });
  useEffect(() => { p.onCmsDirtyChange?.(isDeckTab && cmsController.hasAnyDirtySlides); }, [cmsController.hasAnyDirtySlides, isDeckTab, p.onCmsDirtyChange]);
  useEffect(() => { p.onRegisterCmsGuardActions?.({ flushAll: cmsController.flushAllPendingNow, discardAll: cmsController.discardAllPendingNow, applyCustomHtml: (rawHtml) => cmsController.applyInlineCustomHtml(rawHtml, true) }); return () => p.onRegisterCmsGuardActions?.(null); }, [cmsController.applyInlineCustomHtml, cmsController.discardAllPendingNow, cmsController.flushAllPendingNow, p.onRegisterCmsGuardActions]);
  const onSyncToMainChat = useCallback((summaryText: string) => {
    syncDashboardSummaryToMainChat({ projectId: p.projectId, sessionId: p.sessionId, summaryText, formatTime });
  }, [formatTime, p.projectId, p.sessionId]);
  const onEmbedIntoActiveSlide = useCallback((htmlSnippet: string) => {
    void cmsController.applyInlineCustomHtml(htmlSnippet, true);
  }, [cmsController]);
  const pinnedSlideIds = useMemo(() => [activeSlide?.id, vp.slides[vp.activeSlideIndex + 1]?.id].filter((id): id is string => Boolean(id)), [activeSlide?.id, vp.activeSlideIndex, vp.slides]);
  return { cmsController, postPatchByFfIdRef, onRegisterPatchByFfId, pinnedSlideIds, isDeckResolving, isHistoricalReadOnly, onDeckGenerated, onDiscardReloadDeck, onSyncToMainChat, onEmbedIntoActiveSlide };
}

function renderPresenterToastNode(
  presenter: ReturnType<typeof usePresenterSessionController>,
  t: ReturnType<typeof useTranslation>["t"]
): React.ReactNode {
  if (presenter.apiError) {
    return (
      <CowokToast
        tone="danger" testId="presenter-api-error-toast"
        message={presenter.apiError.message || t("presentation.presenter.handshakeError", "Presenter handshake failed.")}
        onDismiss={presenter.clearApiError} durationMs={0}
      />
    );
  }
  if (!presenter.isPopupBlockedToastVisible) return null;
  return (
    <CowokToast
      tone="warning" className="ff-toast-warning" testId="presenter-popup-blocked-toast"
      message={t("presentation.presenter.popupBlockedToast", "Trình duyệt đang chặn popup. Đã kích hoạt Inline Split Presenter.")}
      actionLabel={t("presentation.presenter.reopenWindow", "Mở lại Presenter Window")}
      actionTestId="btn-reopen-presenter-toast" onAction={presenter.reopenPresenterWindow}
      onDismiss={presenter.dismissPopupBlockedToast} durationMs={0}
    />
  );
}

function useStagePresenterSession(opts: {
  p: StageProps; isDeckTab: boolean; deckId: string; activeSlideId: string; cmsSpeakerNotes: string; isHistoricalReadOnly: boolean;
}) {
  const { t } = useTranslation();
  const { p, isDeckTab, deckId, activeSlideId, cmsSpeakerNotes, isHistoricalReadOnly } = opts;
  const { vp } = p;
  const deckBlackoutRef = useRef<((mode: PresenterBlackoutMode) => void) | null>(null);
  const onRegisterDeckBlackout = useCallback((fn: ((mode: PresenterBlackoutMode) => void) | null) => { deckBlackoutRef.current = fn; }, []);
  const speakerNotesBySlideId = useMemo(() => buildSpeakerNotesMap(vp.slides, isDeckTab, activeSlideId, cmsSpeakerNotes), [activeSlideId, cmsSpeakerNotes, isDeckTab, vp.slides]);
  const customHtmlBySlideId = useMemo(() => buildCustomHtmlSlideMap(`${p.sessionId || "default"}::${p.activePortalKey || "default"}::${p.activeTab.id}`, vp.customHtmlByTarget), [p.activePortalKey, p.activeTab.id, p.sessionId, vp.customHtmlByTarget]);

  const onToggleFullscreen = (req: "toggle" | "exit" | "enter") => {
    const handlers: Record<"toggle" | "exit" | "enter", (() => void) | undefined> = { enter: p.onEnterPresentDeck, exit: p.onExitPresent, toggle: p.onTogglePresentDeck };
    handlers[req]?.();
  };
  const presenter = usePresenterSessionController({
    projectId: p.projectId, deckId, deckTitle: p.activeTab.title, aspectRatio: vp.aspectRatio,
    slides: vp.slides, activeSlideIndex: vp.activeSlideIndex, speakerNotesBySlideId, customHtmlBySlideId,
    isAudienceFullscreen: vp.isPresenting, isHistoricalReadOnly,
    snapshotTag: resolveSnapshotTagFromTurn(p.historicalPreviewTurn),
    onChangeSlide: vp.setActiveSlideIndex, onPostDeckKeyNav: p.onPostDeckKeyNav,
    onPostDeckBlackout: (mode) => deckBlackoutRef.current?.(mode),
    onToggleAudienceFullscreen: onToggleFullscreen,
  });

  useEffect(() => {
    const guardedBlackout = presenter.guardPresenterMutation(presenter.toggleBlackoutKey);
    p.onRegisterPresenterBindings?.({ isPresenterActive: presenter.isPresenterActive, toggleBlackoutKey: guardedBlackout });
    return () => p.onRegisterPresenterBindings?.(null);
  }, [p.onRegisterPresenterBindings, presenter.guardPresenterMutation, presenter.isPresenterActive, presenter.toggleBlackoutKey]);

  const presenterToastNode = renderPresenterToastNode(presenter, t);
  return { presenter, onRegisterDeckBlackout, presenterToastNode };
}

function StageInlinePresenterDock(opts: { p: StageProps; presenter: ReturnType<typeof usePresenterSessionController> }) {
  const { p, presenter } = opts;
  if (!presenter.isInlineFallbackOpen) return null;
  const guard = presenter.guardPresenterMutation;
  return (
    <PresenterInlineSplitFallback
      deckTitle={p.activeTab.title} slides={presenter.presenterSlides} activeSlideIndex={p.vp.activeSlideIndex}
      currentSlideHtml={presenter.currentSlideHtml} nextSlideHtml={presenter.nextSlideHtml}
      blackoutMode={presenter.blackoutMode} isAudienceFullscreen={p.vp.isPresenting}
      transportMode={presenter.transportMode} syncLatencyMs={presenter.syncLatencyMs}
      isHistoricalReadOnly={presenter.isHistoricalReadOnly} snapshotTag={presenter.snapshotTag}
      elapsedMs={presenter.elapsedMs} isTimerRunning={presenter.timerState.isRunning}
      onPrevSlide={guard(() => presenter.navigateSlide(p.vp.activeSlideIndex - 1))}
      onNextSlide={guard(() => presenter.navigateSlide(p.vp.activeSlideIndex + 1))}
      onToggleBlackout={guard((m: "black" | "white") => presenter.toggleBlackoutKey(m))}
      onClearBlackout={guard(() => presenter.setBlackoutMode("none"))}
      onToggleFullscreen={guard(() => p.onTogglePresentDeck?.())} onTimerCommand={guard(presenter.dispatchTimer)}
      onReopenWindow={presenter.reopenPresenterWindow} onClose={presenter.closePresenterSession}
    />
  );
}

function useLivePreviewEventListeners(opts: {
  projectId?: string;
  activeSessionId?: string;
  activePortalKey?: string;
  activeScreenKey?: string;
  isHistoricalReadOnly: boolean;
  targetKey: string;
  vp: StageProps["vp"];
}) {
  const { projectId, activeSessionId, activePortalKey, activeScreenKey, isHistoricalReadOnly, targetKey, vp } = opts;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onEvent = (ev: Event) => {
      const d = (ev as CustomEvent<{ projectId?: string; sessionId?: string; mergedHtml?: string; html?: string }>).detail;
      const html = d?.mergedHtml ?? d?.html;
      const wrongProj = Boolean(d?.projectId && projectId && d.projectId !== projectId);
      const wrongSession = ev.type === "cowok:chat-preview-html" && activeSessionId
        ? d?.sessionId !== activeSessionId
        : Boolean(d?.sessionId && activeSessionId && d.sessionId !== activeSessionId);
      if (!html?.trim() || isHistoricalReadOnly || wrongProj || wrongSession) return;
      vp.setCustomHtmlForTarget(targetKey, html);
      vp.setBaselineHtmlText(html);
      if (ev.type === "cowok:tournament-committed" && projectId) {
        void hydrateScreenOccHistory(projectId, activeScreenKey || "default", activePortalKey).catch(() => {});
      }
    };
    window.addEventListener("cowok:tournament-committed", onEvent);
    window.addEventListener("cowok:chat-preview-html", onEvent);
    return () => {
      window.removeEventListener("cowok:tournament-committed", onEvent);
      window.removeEventListener("cowok:chat-preview-html", onEvent);
    };
  }, [activePortalKey, activeScreenKey, activeSessionId, isHistoricalReadOnly, projectId, targetKey, vp]);
}

function useStageSelectedFfId(opts: {
  selectedNodeId?: string | null;
  activeSlideIndex: number;
  structureLens: string;
  setIsCmsDrawerOpen: (open: boolean) => void;
}) {
  const [selectedStageFfId, setSelectedStageFfId] = useState<string | null>(null);
  useEffect(() => { setSelectedStageFfId(null); }, [opts.selectedNodeId, opts.activeSlideIndex]);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onSelectFfId = (ev: Event) => {
      const ffId = (ev as CustomEvent<{ ffId?: string }>).detail?.ffId?.trim();
      if (!ffId) return;
      setSelectedStageFfId(ffId);
      if (opts.structureLens === "slide-cms") opts.setIsCmsDrawerOpen(true);
    };
    window.addEventListener("cowok:active-element-selected", onSelectFfId);
    return () => window.removeEventListener("cowok:active-element-selected", onSelectFfId);
  }, [opts.structureLens, opts.setIsCmsDrawerOpen]);
  return selectedStageFfId;
}

export function DualPaneHtmlStage(p: StageProps) {
  const { vp, splitContainerRef } = p;
  const isDeckTab = p.activeTab.format === "slide-cms";
  const showSplitter = !vp.isLeftStructureHidden && !vp.isRightPreviewHidden && !vp.isPresenting;
  const { cmsController, postPatchByFfIdRef, onRegisterPatchByFfId, pinnedSlideIds, isDeckResolving, isHistoricalReadOnly, onDeckGenerated, onDiscardReloadDeck, onSyncToMainChat, onEmbedIntoActiveSlide } = useStageCmsBindings(p, isDeckTab);
  const { selectedNode, baseScreenData } = resolveBaseScreenDataForStage(p);
  const appCms = useAppScreenCmsState({ projectId: p.projectId, sessionId: p.sessionId, portalKey: p.activePortalKey, nodes: p.nodes, selectedNodeId: p.selectedNodeId, baseScreenData, isReadOnly: isHistoricalReadOnly, postPatchByFfIdRef, onLockedRuleReceipt: p.onLockedRuleReceipt });
  const [cmsFilterFfIds, setCmsFilterFfIds] = useState<string[]>([]);
  const selectedStageFfId = useStageSelectedFfId({ selectedNodeId: p.selectedNodeId, activeSlideIndex: vp.activeSlideIndex, structureLens: vp.structureLens, setIsCmsDrawerOpen: vp.setIsCmsDrawerOpen });
  const render2DChartRef = useRef<((opts: { slideUid: string; ffId: string; spec: ChartSpecV12; ariaLabel: string }) => void) | null>(null);
  const onRegisterRender2DChart = useCallback((fn: ((opts: { slideUid: string; ffId: string; spec: ChartSpecV12; ariaLabel: string }) => void) | null) => { render2DChartRef.current = fn; }, []);
  const copilot = useSlideCopilotController({ enabled: isDeckTab && vp.structureLens === "slide-cms", projectId: p.projectId, deckId: cmsController.deckId, slideUid: cmsController.slideUid, isReadOnly: isHistoricalReadOnly || isDeckResolving, isShortcutDisabled: isHistoricalReadOnly, slots: cmsController.slots, flushSlideBeforeDispatch: cmsController.flushPendingBatchNow, getSlideCommitSnapshot: cmsController.getSlideCommitSnapshot, reloadServerRevision: cmsController.reloadServerRevision, applyCopilotBatchCommit: cmsController.applyCopilotBatchCommit });
  const model = useDualPanePreviewModel(p, isDeckTab, selectedNode, isDeckTab ? baseScreenData : appCms.mergedScreenData);
  const editor = useInlineHtmlEditorActions(p, model);
  useLivePreviewEventListeners({ projectId: p.projectId, activeSessionId: p.sessionId, activePortalKey: p.activePortalKey, activeScreenKey: appCms.activeScreenKey, isHistoricalReadOnly: model.isHistoricalReadOnly, targetKey: model.targetKey, vp });
  const paneProps = buildLiveRightPaneProps({ p, model, editor, isDeckResolving: isDeckTab && isDeckResolving, onDeckGenerated, onSyncToMainChat, onEmbedIntoActiveSlide });
  const { presenter, onRegisterDeckBlackout, presenterToastNode } = useStagePresenterSession({ p, isDeckTab, deckId: cmsController.deckId, activeSlideId: model.activeSlide.id, cmsSpeakerNotes: cmsController.speakerNotes, isHistoricalReadOnly: model.isHistoricalReadOnly });
  usePresenterInlineCollapse(presenter.isInlineFallbackOpen, vp.isLeftStructureHidden, vp.setIsLeftStructureHidden);
  const handleApplyHtmlWithCms = (nextHtml: string) => applyHtmlWithCmsUpdate({ nextHtml, isDeckTab, isDeckResolving, isHistoricalReadOnly: model.isHistoricalReadOnly, structureLens: vp.structureLens, cmsController, editor });
  const selectedFfId = selectedStageFfId || cmsFilterFfIds[0] || (isDeckTab ? cmsController.slots : appCms.slots)[0]?.ffId;
  return (
    <div ref={splitContainerRef} className="canvas-dual-pane-stage" style={{ flex: 1, display: "flex", width: "100%", height: "100%", overflow: "hidden", position: "relative" }}>
      <StageLeftStructureSection p={p} isDeckTab={isDeckTab} cmsController={cmsController} appCms={appCms} copilot={copilot} isDeckResolving={isDeckResolving} selectedStageFfId={selectedStageFfId} cmsFilterFfIds={cmsFilterFfIds} onClearCmsFilter={() => setCmsFilterFfIds([])} onRenderChartStage={(ffId, spec, ariaLabel) => render2DChartRef.current?.({ slideUid: cmsController.slideUid, ffId, spec, ariaLabel })} />
      {showSplitter && <StageSplitter isDragging={vp.isDraggingInternalSplit} onDragStart={() => vp.setIsDraggingInternalSplit(true)} />}
      {!vp.isRightPreviewHidden && (
        <DualPaneRightStage p={p} isDeckTab={isDeckTab} selectedNode={selectedNode} baseScreenData={baseScreenData} selectedElementFfId={selectedFfId} cmsController={cmsController} appCms={appCms} copilot={copilot} onRegisterPatchByFfId={onRegisterPatchByFfId} onRegisterRender2DChart={onRegisterRender2DChart} pinnedSlideIds={pinnedSlideIds} isDeckResolving={isDeckResolving} onOpenRegionCmsEdit={(ids) => { vp.setIsLeftStructureHidden(false); vp.setStructureLens("slide-cms"); vp.setIsCmsDrawerOpen(true); setCmsFilterFfIds(ids); }} paneProps={paneProps} isHistoricalReadOnly={model.isHistoricalReadOnly} slideCode={model.activeSlide.code} onApplyHtmlWithCms={handleApplyHtmlWithCms} onReloadDeck={onDiscardReloadDeck} blackoutMode={presenter.blackoutMode} isPresenterActive={presenter.isPresenterActive} onOpenPresenter={presenter.openPresenterView} onRegisterDeckBlackout={onRegisterDeckBlackout} presenterToastNode={presenterToastNode} />
      )}
      <StageInlinePresenterDock p={p} presenter={presenter} />
      {vp.isDraggingInternalSplit && (
        <div data-testid="stage-splitter-drag-shield" style={{ position: "fixed", inset: 0, zIndex: DRAG_SHIELD_Z_INDEX, cursor: "col-resize", userSelect: "none" }} />
      )}
    </div>
  );
}
