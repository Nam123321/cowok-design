// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06 (Dual-Pane Stage Left/Right Subpanes with Unified Edit Plane Overlays)
import React, { useCallback, useState } from "react";
import { apiVersionSnapshot } from "../../../api/version-snapshot";
import { useTranslation } from "../../../hooks/useTranslation";
import { useFormatter } from "../../../hooks/useFormatter";
import { normalizeFixtureRef } from "../../../lib/validations/screen-fixture";
import { guardReadOnlyAction, isHistoricalPreviewReadOnly, resolveHistoricalReadOnlyStageBindings } from "../../snapshots/utils/snapshot-engine";
import { DesignerTalkOverlay } from "../../proposals/components/DesignerTalkOverlay";
import { PROPOSAL_DRAWER_WIDTH_PX } from "../../proposals/components/CanvasProposalControls";
import { resolveScreenPreviewData, type ScreenPreviewData } from "./companion-canvas-data";
import { CompanionStructureLeftPane, type CmsStudioControllerAdapter, type EditPlanePassThroughProps } from "./CompanionStructureLeftPane";
import { CompanionLiveHtmlRightPane } from "./CompanionLiveHtmlRightPane";
import { FloatingSlideCopilot, SlideCopilotToastBanner } from "./FloatingSlideCopilot";
import { StageEditPlaneOverlays, inferSelectedArchetype, useStageMaterialVault, useStageSyncAndVariationState } from "./PreSaveHarmonyPopover";
import { useCmsSlideEditorController, type PostPatchByFfIdFn } from "../hooks/useCmsSlideEditorController";
import { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import type { ElementRectBox } from "../hooks/useSandboxedIframeBridge";
import { useSlideCopilotController } from "../hooks/useSlideCopilotController";
import type { IframeToHostDeckMessage, WordingSlotDto } from "../../../lib/validations/presentation";
import type { ChartSpecV12 } from "../../../lib/validations/presentation-chart-specs";
import type { StageProps } from "./CompanionDualPaneStage";

function buildAppScreenCmsAdapter(appCms: ReturnType<typeof useAppScreenCmsState>): CmsStudioControllerAdapter {
  return {
    slideUid: appCms.activeScreenKey, slots: appCms.slots, speakerNotes: appCms.speakerNotes,
    syncState: appCms.hasPendingSave ? "DIRTY_FAST_PATCHED" : "SYNCED", overflowAlert: null,
    customHtmlOverride: false, isHydrating: false, setComposing: () => {},
    applySlideFieldEdit: (edit) => appCms.applyScreenFieldEdit(edit.ffId, edit.nextValue, edit.previousValue, edit.recordUndo ?? true),
    applySpeakerNotesEdit: (notes) => appCms.setSpeakerNotes(notes),
  };
}

function buildEditPlaneBindings(opts: {
  p: StageProps;
  isDeckTab: boolean;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  slots: WordingSlotDto[];
  cmsFilterFfIds: string[];
  vault: ReturnType<typeof useStageMaterialVault>;
}): EditPlanePassThroughProps {
  const { p, isDeckTab, appCms, slots, cmsFilterFfIds, vault } = opts;
  const activeFfId = cmsFilterFfIds[0] || slots[0]?.ffId || "ff-selected";
  const selectedArchetype = inferSelectedArchetype(activeFfId, slots);
  const dirtyRec = appCms.dirtyByFfId[activeFfId];
  return {
    surface: isDeckTab ? "slide-deck" : "fe-app",
    selectedElementFfId: activeFfId,
    selectedArchetype,
    initialElementPatch: appCms.elementPatchByFfId[activeFfId],
    hasElementChanges: Boolean(dirtyRec?.hasElementChanges),
    hasPromotableChanges: Boolean(dirtyRec?.hasPromotableChanges),
    promotableChangesCount: dirtyRec?.pendingChanges.length ?? 0,
    isElementLocked: Boolean(appCms.lockedByFfId[activeFfId]),
    hasCopiedStyle: Boolean(appCms.copiedStyle),
    navTargets: (p.nodes ?? []).map((n) => ({ id: n.id, label: `${n.screenKey} · ${n.title}` })),
    projectMaterials: vault.projectMaterials,
    userGlobalMaterials: vault.userGlobalMaterials,
    onApplyElementPatch: appCms.applyElementPatch,
    onPreviewElementPatch: appCms.previewElementPatch,
    onToggleElementLock: appCms.toggleElementLock,
    onCopyStyle: (style) => appCms.setCopiedStyle(style),
    onApplyCopiedStyle: (ffId) => { if (appCms.copiedStyle) appCms.applyElementPatch(ffId, { stylePatch: appCms.copiedStyle }); },
    onSaveProjectMaterial: vault.onSaveProjectMaterial,
    onSaveUserGlobalMaterial: vault.onSaveUserGlobalMaterial,
    onSubmitTabularIntake: vault.onSubmitTabularIntake,
    onOpenProjectSync: () => window.dispatchEvent(new CustomEvent("cowok:open-project-sync", { detail: { sourceFfId: activeFfId } })),
    onOpenQuickVariations: (ffId, mode) => window.dispatchEvent(new CustomEvent("cowok:open-quick-variations", { detail: { ffId, mode, archetype: selectedArchetype } })),
  };
}

export function StageLeftStructureSection(props: {
  p: StageProps; isDeckTab: boolean; cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>; copilot: ReturnType<typeof useSlideCopilotController>;
  isDeckResolving: boolean; cmsFilterFfIds: string[]; onClearCmsFilter: () => void;
  onRenderChartStage: (ffId: string, spec: ChartSpecV12, ariaLabel: string) => void;
}) {
  const { p, isDeckTab, cmsController, appCms, copilot } = props;
  const { vp } = p;
  const activeSlots = isDeckTab ? cmsController.slots : appCms.slots;
  const vault = useStageMaterialVault(p.projectId, isDeckTab ? "slide-deck" : "fe-app", inferSelectedArchetype(props.cmsFilterFfIds[0] || activeSlots[0]?.ffId || "ff-selected", activeSlots));
  if (vp.isLeftStructureHidden || vp.isPresenting) return null;
  const isHistoricalReadOnly = isHistoricalPreviewReadOnly(p.historicalPreviewTurn?.id);
  const isCmsReadOnly = isHistoricalReadOnly || (isDeckTab && props.isDeckResolving);
  const safeBindings = resolveHistoricalReadOnlyStageBindings(p, isHistoricalReadOnly);
  const deckBindings = isDeckTab ? { copilotLeasesBySlide: copilot.leasesBySlide, chartErrorByFfId: copilot.chartErrorByFfId, onRetryChartWithCopilot: copilot.retryChartWithCopilot, onCancelCopilot: () => { copilot.cancelCopilot().catch(() => undefined); }, onOpenCopilot: (ffId?: string) => copilot.openCopilot({ targetFfId: ffId }) } : {};
  const handleSelectSlide = (idx: number) => { props.onClearCmsFilter(); if (isDeckTab) vp.setActiveSlideIndex(idx); else if (appCms.screenCards[idx]) p.onSelectNode?.(appCms.screenCards[idx].id); vp.setIsCmsDrawerOpen(true); };
  return (
    <CompanionStructureLeftPane
      widthPercent={vp.leftPanePercent} isRightPreviewHidden={vp.isRightPreviewHidden} structureLens={vp.structureLens}
      isDeckTab={isDeckTab} editPlaneProps={buildEditPlaneBindings({ p, isDeckTab, appCms, slots: activeSlots, cmsFilterFfIds: props.cmsFilterFfIds, vault })}
      onSetLens={vp.setStructureLens} onToggleRightPreviewHidden={() => vp.setIsRightPreviewHidden((prev) => !prev)}
      isDraftDirty={Boolean(safeBindings.isDraftDirty)} orphanCount={p.orphanCount} conflictState={safeBindings.conflictState ?? null}
      onDeployDraft={safeBindings.onDeployDraft} onDiscardDraft={safeBindings.onDiscardDraft} onResolveConflict={safeBindings.onResolveConflict}
      slides={isDeckTab ? vp.slides : appCms.screenCards} activeSlideIndex={isDeckTab ? vp.activeSlideIndex : appCms.activeCardIndex}
      isCmsDrawerOpen={vp.isCmsDrawerOpen} isPresenting={vp.isPresenting} isReadOnly={isCmsReadOnly}
      cmsController={isDeckTab ? cmsController : buildAppScreenCmsAdapter(appCms)} cmsFilterFfIds={props.cmsFilterFfIds}
      onClearCmsFilter={props.onClearCmsFilter} onSelectSlide={handleSelectSlide}
      onCloseCmsDrawer={() => { props.onClearCmsFilter(); vp.setIsCmsDrawerOpen(false); }}
      onUpdateActiveSlide={guardReadOnlyAction(isCmsReadOnly, (patch) => { if (isDeckTab) vp.setSlides((prev) => prev.map((it, i) => (i === vp.activeSlideIndex ? { ...it, ...patch } : it))); })}
      isWalkthroughActive={p.isWalkthroughActive} walkthroughStepLabel={p.walkthroughStepLabel}
      onValidateChartSpec={copilot.validateChartSpec} onRenderChartStage={props.onRenderChartStage} {...deckBindings}
    >{p.children}</CompanionStructureLeftPane>
  );
}

function buildRightStageCmsBindings(opts: { p: StageProps; isDeckTab: boolean; cmsController: ReturnType<typeof useCmsSlideEditorController>; appCms: ReturnType<typeof useAppScreenCmsState>; isReadOnly: boolean }) {
  const { p, isDeckTab, cmsController, appCms, isReadOnly } = opts;
  if (isDeckTab) {
    return {
      cmsActions: { revision: cmsController.revision, syncState: cmsController.syncState, hasPendingSave: cmsController.hasAnyDirtySlides || cmsController.syncState !== "SYNCED" || appCms.hasPendingSave, canUndo: cmsController.canUndo, canRedo: cmsController.canRedo, isReadOnly, onUndo: cmsController.undo, onRedo: cmsController.redo, onSave: () => { appCms.markSaved(); cmsController.flushAllPendingNow().catch(() => undefined); } },
      cmsRecovery: { recoveredDraft: cmsController.recoveredDraft, syncState: cmsController.syncState, lastFlushError: cmsController.lastFlushError, customHtmlOverride: cmsController.customHtmlOverride, onRestoreDraft: () => { cmsController.restoreRecoveredDraft(); p.vp.setIsCmsDrawerOpen(true); }, onDismissDraft: cmsController.dismissRecoveredDraft, onRetryFlush: () => { cmsController.flushPendingBatchNow().catch(() => undefined); }, onReloadServerRevision: cmsController.reloadServerRevision, onResyncCustomHtml: cmsController.resyncCustomHtmlOverride },
    };
  }
  const hasAppDirty = appCms.hasPendingSave || Boolean(p.isDraftDirty);
  return {
    cmsActions: { revision: appCms.revision, syncState: hasAppDirty ? ("DIRTY_FAST_PATCHED" as const) : ("SYNCED" as const), hasPendingSave: hasAppDirty, canUndo: appCms.canUndo || Boolean(p.canUndo), canRedo: appCms.canRedo || Boolean(p.canRedo), isReadOnly, onUndo: () => (appCms.canUndo ? appCms.undo() : p.onUndo?.()), onRedo: () => (appCms.canRedo ? appCms.redo() : p.onRedo?.()), onSave: () => { appCms.markSaved(); p.onDeployDraft?.(); } },
    cmsRecovery: undefined,
  };
}

function matchAndApplyDeckInlineEdit(cmsController: ReturnType<typeof useCmsSlideEditorController>, ffId: string, nextValue: string, previousValue: string) {
  const exact = cmsController.slots.find((s: WordingSlotDto) => s.ffId === ffId);
  const isHeadline = ffId === "ff-slide-headline" || ffId.endsWith("-headline");
  const isSubtitle = ffId === "ff-slide-subtitle" || ffId.endsWith("-body");
  const matched = exact ?? cmsController.slots.find((s: WordingSlotDto) => (isHeadline && s.slotKind === "heading") || (isSubtitle && s.slotKind === "text"));
  if (cmsController.slots.length > 0 && !matched) return;
  const slotKind = matched?.slotKind ?? (isHeadline ? "heading" : "text");
  cmsController.applySlideFieldEdit({ ffId: matched?.ffId ?? ffId, fieldKey: isHeadline ? "headline" : isSubtitle ? "subtitle" : "slot", slotKind, nextValue, previousValue, bulletItems: slotKind === "bullet" ? nextValue.split("\n").filter(Boolean) : undefined, chartsJson: slotKind === "chart_json" ? nextValue : undefined });
}

const EDIT_STUDIO_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function recordEditStudioHistorySnapshot(opts: {
  projectId?: string;
  screenKey: string;
  label: string;
  description: string;
  payloadJson: Record<string, unknown>;
}) {
  const { projectId, screenKey, label, description, payloadJson } = opts;
  if (!projectId || !EDIT_STUDIO_UUID_RE.test(projectId) || typeof fetch !== "function") return;
  const safeKey = (screenKey || "screen").replace(/[^a-zA-Z0-9._-]/g, "-");
  void apiVersionSnapshot.createSnapshot(projectId, {
    label,
    description,
    trigger: "edit_studio",
    refactoredScreenIds: [screenKey || "default"],
    files: [{ path: `.cowok-design/edits/${safeKey}.edit-studio.json`, content: JSON.stringify(payloadJson, null, 2) }],
  }).then(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("cowok:project-state-invalidated", { detail: { projectId, reason: "edit_studio_save" } }));
    }
  }).catch(() => undefined);
}

export function DualPaneRightStage(props: {
  p: StageProps; isDeckTab: boolean; selectedNode: NonNullable<StageProps["nodes"]>[number] | null; baseScreenData: ScreenPreviewData;
  selectedElementFfId?: string;
  cmsController: ReturnType<typeof useCmsSlideEditorController>; appCms: ReturnType<typeof useAppScreenCmsState>;
  copilot: ReturnType<typeof useSlideCopilotController>; onRegisterPatchByFfId: (fn: PostPatchByFfIdFn | null) => void;
  onRegisterRender2DChart: (fn: ((opts: { slideUid: string; ffId: string; spec: ChartSpecV12; ariaLabel: string }) => void) | null) => void;
  pinnedSlideIds: string[]; isDeckResolving: boolean; onOpenRegionCmsEdit: (coveredFfIds: string[]) => void;
  paneProps: React.ComponentProps<typeof CompanionLiveHtmlRightPane>; isHistoricalReadOnly: boolean; slideCode: string;
  onApplyHtmlWithCms: (nextHtml: string) => Promise<string | null | void>; onReloadDeck?: () => void;
  blackoutMode?: "none" | "black" | "white"; isPresenterActive?: boolean; onOpenPresenter?: () => void;
  onRegisterDeckBlackout?: (fn: ((mode: "none" | "black" | "white") => void) | null) => void; presenterToastNode?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { p, isDeckTab, cmsController, appCms, copilot } = props;
  const { vp } = p;
  const [liveElementRects, setLiveElementRects] = useState<Record<string, ElementRectBox>>({});
  const copilotReadOnly = props.isHistoricalReadOnly || (isDeckTab && props.isDeckResolving);
  const { cmsActions: baseCmsActions, cmsRecovery } = buildRightStageCmsBindings({ p, isDeckTab, cmsController, appCms, isReadOnly: copilotReadOnly });
  const saveWithHistory = useCallback((saveOpts?: { skipEditSnapshot?: boolean }) => {
    const screenKey = isDeckTab ? cmsController.slideUid : appCms.activeScreenKey;
    const screenTitle = props.selectedNode?.title || screenKey;
    const changeSummary = appCms.pendingSyncChanges.map((c) => `${c.selectorRole}:${c.category}=${c.afterValue}`).join(", ");
    baseCmsActions.onSave();
    if (!saveOpts?.skipEditSnapshot) {
      recordEditStudioHistorySnapshot({
        projectId: p.projectId,
        screenKey,
        label: t("editPlane.history.snapshotLabel", "Lưu chỉnh sửa trực quan ({{screen}})", { screen: screenTitle }),
        description: changeSummary || t("editPlane.history.snapshotDesc", "Cập nhật cục bộ từ Edit Studio"),
        payloadJson: { screenKey, changes: appCms.pendingSyncChanges, revision: appCms.revision, savedAt: new Date().toISOString() },
      });
    }
  }, [appCms.activeScreenKey, appCms.pendingSyncChanges, appCms.revision, baseCmsActions, cmsController.slideUid, isDeckTab, p.projectId, props.selectedNode?.title, t]);
  const activeHtmlSource = props.paneProps.customRawHtml || props.paneProps.inlineCodeText || props.slideCode;
  const editOverlays = useStageSyncAndVariationState(p.projectId, appCms, saveWithHistory, { selectedElementFfId: props.selectedElementFfId, activeHtml: activeHtmlSource });
  const cmsActions = { ...baseCmsActions, onSave: () => { const h = appCms.evaluateHarmony(props.selectedElementFfId); if (!h.passed || h.hasPromotableChanges) { editOverlays.setHarmonyOpen(true); return; } saveWithHistory(); } };
  const handleInlineEdit = useCallback((ffId: string, nextVal: string, prevVal: string) => { if (isDeckTab) matchAndApplyDeckInlineEdit(cmsController, ffId, nextVal, prevVal); else appCms.applyScreenFieldEdit(ffId, nextVal, prevVal); }, [appCms, cmsController, isDeckTab]);
  const handleTelemetry = useCallback((msg: IframeToHostDeckMessage) => { cmsController.handleDeckTelemetryEvent(msg); if (msg.type === "STAGE_MAT_CLICK" && copilot.isOpen && !copilot.isCollapsed) copilot.setIsCollapsed(true); }, [cmsController, copilot]);
  const handleLinkToDag = useCallback(() => { vp.setIsLeftStructureHidden(false); vp.setStructureLens("userflow"); if (p.selectedNodeId) p.onSelectNode?.(p.selectedNodeId); }, [p, vp]);
  const deckNodes = isDeckTab ? {
    overflowAlertPx: cmsController.overflowAlert?.overflowPx,
    onCmsComposingChange: cmsController.setComposing,
    copilotToastNode: <SlideCopilotToastBanner toast={copilot.receiptToast} onDismiss={copilot.dismissReceiptToast} />,
    floatingCopilotNode: <FloatingSlideCopilot isOpen={copilot.isOpen} isCollapsed={copilot.isCollapsed} isReadOnly={copilotReadOnly} projectId={p.projectId} deckId={cmsController.deckId !== "local-deck" ? cmsController.deckId : undefined} slideRevision={cmsController.revision} slideCode={props.slideCode} slideUid={cmsController.slideUid} targetFfId={copilot.targetFfId} draftPrompt={copilot.draftPrompt} attachedComment={copilot.attachedComment} activeLease={copilot.activeLease} messages={copilot.messages} activeGlobalSlots={copilot.activeGlobalSlots} maxGlobalSlots={copilot.maxGlobalSlots} onDraftPromptChange={copilot.setDraftPrompt} onSendPrompt={(kind) => { copilot.submitPrompt(copilot.draftPrompt, kind).catch(() => undefined); }} onRewriteCommitted={(result) => { copilot.setDraftPrompt(""); cmsController.reloadServerRevision(); if (result.continuationSlides.length > 0) props.onReloadDeck?.(); }} onCancelLease={() => { copilot.cancelCopilot().catch(() => undefined); }} onCollapse={() => copilot.setIsCollapsed(true)} onExpand={() => copilot.setIsCollapsed(false)} onClose={() => copilot.setIsOpen(false)} onClearAttachedComment={copilot.clearAttachedComment} />,
  } : { copilotToastNode: null, floatingCopilotNode: null };

  return (
    <div style={{ position: "relative", flex: 1, display: "flex", minWidth: 0, height: "100%", overflow: "hidden" }}>
      <CompanionLiveHtmlRightPane
        {...props.paneProps} {...deckNodes} onApplyHtml={props.onApplyHtmlWithCms} onRegisterPatchByFfId={props.onRegisterPatchByFfId}
        onRegisterRender2DChart={props.onRegisterRender2DChart} onDeckTelemetryEvent={handleTelemetry} pinnedSlideIds={props.pinnedSlideIds}
        cmsActions={cmsActions} cmsRecovery={cmsRecovery} cmsSlots={isDeckTab ? cmsController.slots : appCms.slots}
        cmsSyncState={isDeckTab ? cmsController.syncState : (appCms.hasPendingSave ? "DIRTY_FAST_PATCHED" : "SYNCED")}
        onCmsInlineFieldEdit={handleInlineEdit} onOpenRegionCmsEdit={props.onOpenRegionCmsEdit} onLinkToDag={handleLinkToDag}
        isLeftDagFocused={!isDeckTab && vp.structureLens === "userflow"} blackoutMode={props.blackoutMode}
        isPresenterActive={props.isPresenterActive} onOpenPresenter={props.onOpenPresenter} onRegisterDeckBlackout={props.onRegisterDeckBlackout}
        presenterToastNode={props.presenterToastNode} stageSkin={p.stageSkin} sketchPolishBarNode={p.sketchPolishBarNode}
        onRegisterStageSkinSwap={p.onRegisterStageSkinSwap} onRegisterStageApplyHtml={p.onRegisterStageApplyHtml}
        onElementRectsChange={setLiveElementRects} onNavigateScreen={p.onNavigateScreen}
      />
      <DesignerTalkOverlay isOpen={p.isDesignerTalkOpen} tradeoffs={p.activeProposal?.tradeoffs ?? []} elementRects={liveElementRects} drawerWidth={p.isProposalDrawerOpen ? PROPOSAL_DRAWER_WIDTH_PX : 0} isModalOpen={p.isModalOpen} isInlineEditorOpen={vp.isInlineCodeOpen} onClose={p.onCloseDesignerTalk} onDecide={p.onDecideTradeoff} />
      <StageEditPlaneOverlays projectId={p.projectId} selectedElementFfId={props.selectedElementFfId} appCms={appCms} copilotReadOnly={copilotReadOnly} onBaseSave={saveWithHistory} ctrl={editOverlays} />
    </div>
  );
}

export function resolveBaseScreenDataForStage(p: StageProps): { selectedNode: NonNullable<StageProps["nodes"]>[number] | null; baseScreenData: ScreenPreviewData } {
  const { t } = useTranslation();
  const selectedNode = p.nodes?.find((n) => n.id === p.selectedNodeId) || null;
  const baseScreenData = resolveScreenPreviewData(selectedNode, p.selectedNodeId, {
    kpiRoute: t("canvas.previewSynthKpiRoute", "Route"), kpiState: t("canvas.previewSynthKpiState", "Node Status"),
    kpiType: t("canvas.previewSynthKpiType", "Node Type"), actionHint: t("canvas.previewSynthActionHint", "Synthesized live preview from WorkbenchNode metadata."), ctaOpen: t("canvas.previewSynthCtaOpen", "Open"),
  });
  return { selectedNode, baseScreenData };
}

export function resolveSlideFormattedAmount(
  rawKpi: string | number,
  _locale: string,
  formatCurrency: (n: number, c?: string) => string,
  currency?: string
): string {
  return typeof rawKpi === "number" ? formatCurrency(Number(rawKpi), currency) : String(rawKpi);
}

export function useFormattedLocaleHelpers() {
  const { t, locale } = useTranslation();
  const { formatCurrency } = useFormatter({ locale });
  return { t, locale, formatCurrency, normalizeFixtureRef };
}
