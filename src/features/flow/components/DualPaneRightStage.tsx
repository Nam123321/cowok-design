// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
// @implements AC-01, AC-03, AC-04, AC-05, AC-06 (Dual-Pane Right Stage with Unified Edit Plane Overlays)
import React, { useCallback, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { DesignerTalkOverlay } from "../../proposals/components/DesignerTalkOverlay";
import { PROPOSAL_DRAWER_WIDTH_PX } from "../../proposals/components/CanvasProposalControls";
import type { ScreenPreviewData } from "./companion-canvas-data";
import { CompanionLiveHtmlRightPane } from "./CompanionLiveHtmlRightPane";
import { FloatingSlideCopilot, SlideCopilotToastBanner } from "./FloatingSlideCopilot";
import { StageEditPlaneOverlays, useStageSyncAndVariationState } from "./PreSaveHarmonyPopover";
import { useCmsSlideEditorController, type PostPatchByFfIdFn } from "../hooks/useCmsSlideEditorController";
import { useAppScreenCmsState } from "../hooks/useAppScreenCmsState";
import type { ElementRectBox } from "../hooks/useSandboxedIframeBridge";
import { useSlideCopilotController } from "../hooks/useSlideCopilotController";
import { resolveElementContrastRatio } from "../utils/wcag-contrast";
import type { IframeToHostDeckMessage } from "../../../lib/validations/presentation";
import type { ChartSpecV12 } from "../../../lib/validations/presentation-chart-specs";
import type { StageProps } from "./CompanionDualPaneStage";
import {
  buildRightStageCmsBindings,
  matchAndApplyDeckInlineEdit,
  recordEditStudioHistorySnapshot,
  syncDeliverableBlueprintOnSave,
} from "./dualPaneRightStageHelpers";

const ERROR_BANNER_Z_INDEX = 60;
const ERROR_DISMISS_WEIGHT = 700;

function useRightStageSaveWithHistory(opts: {
  p: StageProps;
  isDeckTab: boolean;
  cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>;
  selectedTitle?: string;
  onBaseSave: () => Promise<void> | void;
  setBlueprintSyncError: (msg: string | null) => void;
}) {
  const { t } = useTranslation();
  const { p, isDeckTab, cmsController, appCms, selectedTitle, onBaseSave, setBlueprintSyncError } = opts;
  return useCallback(async (saveOpts?: { skipEditSnapshot?: boolean }) => {
    const screenKey = isDeckTab ? cmsController.slideUid : appCms.activeScreenKey;
    const screenTitle = selectedTitle || screenKey;
    const changeSummary = appCms.pendingSyncChanges.map((c) => `${c.selectorRole}:${c.category}=${c.afterValue}`).join(", ");
    setBlueprintSyncError(null);
    try {
      await onBaseSave();
    } catch (err) {
      setBlueprintSyncError(err instanceof Error ? err.message : t("editPlane.saveFailed", "Không thể lưu thay đổi Edit Plane."));
      return;
    }
    void syncDeliverableBlueprintOnSave({
      p,
      isDeckTab,
      onError: setBlueprintSyncError,
      fallbackError: t("deliverables.blueprintSyncFailed", "Không thể đồng bộ BLUEPRINT.md — vui lòng tải lại phiên bản mới nhất."),
    });
    if (!saveOpts?.skipEditSnapshot) {
      void recordEditStudioHistorySnapshot({
        projectId: p.projectId,
        screenKey,
        label: t("editPlane.history.snapshotLabel", "Lưu chỉnh sửa trực quan ({{screen}})", { screen: screenTitle }),
        description: changeSummary || t("editPlane.history.snapshotDesc", "Cập nhật cục bộ từ Edit Studio"),
        payloadJson: { screenKey, changes: appCms.pendingSyncChanges, revision: appCms.revision, savedAt: new Date().toISOString() },
      });
    }
  }, [appCms.activeScreenKey, appCms.pendingSyncChanges, appCms.revision, cmsController.slideUid, isDeckTab, onBaseSave, p, selectedTitle, setBlueprintSyncError, t]);
}

function buildRightStageDeckNodes(opts: {
  isDeckTab: boolean;
  copilotReadOnly: boolean;
  p: StageProps;
  slideCode: string;
  cmsController: ReturnType<typeof useCmsSlideEditorController>;
  copilot: ReturnType<typeof useSlideCopilotController>;
  onReloadDeck?: () => void;
  onError: (msg: string) => void;
}) {
  const { isDeckTab, copilotReadOnly, p, slideCode, cmsController, copilot, onReloadDeck, onError } = opts;
  if (!isDeckTab) return { copilotToastNode: null, floatingCopilotNode: null };
  return {
    overflowAlertPx: cmsController.overflowAlert?.overflowPx,
    onCmsComposingChange: cmsController.setComposing,
    copilotToastNode: <SlideCopilotToastBanner toast={copilot.receiptToast} onDismiss={copilot.dismissReceiptToast} />,
    floatingCopilotNode: <FloatingSlideCopilot isOpen={copilot.isOpen} isCollapsed={copilot.isCollapsed} isReadOnly={copilotReadOnly} projectId={p.projectId} deckId={cmsController.deckId !== "local-deck" ? cmsController.deckId : undefined} slideRevision={cmsController.revision} slideCode={slideCode} slideUid={cmsController.slideUid} targetFfId={copilot.targetFfId} draftPrompt={copilot.draftPrompt} attachedComment={copilot.attachedComment} activeLease={copilot.activeLease} messages={copilot.messages} activeGlobalSlots={copilot.activeGlobalSlots} maxGlobalSlots={copilot.maxGlobalSlots} onDraftPromptChange={copilot.setDraftPrompt} onSendPrompt={(kind) => { copilot.submitPrompt(copilot.draftPrompt, kind).catch((err: unknown) => onError(err instanceof Error ? err.message : "Failed to submit copilot prompt")); }} onRewriteCommitted={(result) => { copilot.setDraftPrompt(""); cmsController.reloadServerRevision(); if (result.continuationSlides.length > 0) onReloadDeck?.(); }} onCancelLease={() => { copilot.cancelCopilot().catch((err: unknown) => onError(err instanceof Error ? err.message : "Failed to cancel copilot lease")); }} onCollapse={() => copilot.setIsCollapsed(true)} onExpand={() => copilot.setIsCollapsed(false)} onClose={() => copilot.setIsOpen(false)} onClearAttachedComment={copilot.clearAttachedComment} />,
  };
}

function BlueprintSyncErrorBanner(props: { error: string | null; onDismiss: () => void }) {
  if (!props.error) return null;
  return (
    <div role="alert" data-testid="blueprint-sync-error-banner" style={{ position: "absolute", bottom: "12px", right: "12px", zIndex: ERROR_BANNER_Z_INDEX, maxWidth: "420px", maxHeight: "96px", overflowY: "auto", wordBreak: "break-word", padding: "8px 12px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--state-danger-soft)", border: "1px solid var(--state-danger)", color: "var(--state-danger)", fontSize: "11px", display: "flex", alignItems: "flex-start", gap: "8px" }}>
      <span>{props.error}</span>
      <button type="button" onClick={props.onDismiss} style={{ border: "none", background: "transparent", color: "currentColor", cursor: "pointer", fontWeight: ERROR_DISMISS_WEIGHT }}>×</button>
    </div>
  );
}

function useRightStageBindings(props: {
  p: StageProps; isDeckTab: boolean; selectedNode: NonNullable<StageProps["nodes"]>[number] | null;
  selectedElementFfId?: string; cmsController: ReturnType<typeof useCmsSlideEditorController>;
  appCms: ReturnType<typeof useAppScreenCmsState>; copilot: ReturnType<typeof useSlideCopilotController>;
  paneProps: React.ComponentProps<typeof CompanionLiveHtmlRightPane>; isHistoricalReadOnly: boolean; isDeckResolving: boolean; slideCode: string;
}) {
  const { p, isDeckTab, cmsController, appCms, copilot } = props;
  const copilotReadOnly = props.isHistoricalReadOnly || p.activePortalKey === "all" || (isDeckTab && props.isDeckResolving);
  const [blueprintSyncError, setBlueprintSyncError] = useState<string | null>(null);
  const { cmsActions: baseCmsActions, cmsRecovery } = buildRightStageCmsBindings({ p, isDeckTab, cmsController, appCms, isReadOnly: copilotReadOnly, onError: setBlueprintSyncError });
  const saveWithHistory = useRightStageSaveWithHistory({ p, isDeckTab, cmsController, appCms, selectedTitle: props.selectedNode?.title, onBaseSave: baseCmsActions.onSave, setBlueprintSyncError });
  const activeHtmlSource = props.paneProps.customRawHtml || props.paneProps.inlineCodeText || props.slideCode;
  const editOverlays = useStageSyncAndVariationState(p.projectId, appCms, saveWithHistory, {
    selectedElementFfId: props.selectedElementFfId,
    activeHtml: activeHtmlSource,
    activeDeliverableKind: p.activeDeliverableKind ?? (isDeckTab ? "deck" : "app"),
    activeCapsuleId: p.activeTab.capsuleId ?? p.activeCapsuleId,
  });
  const activeContrastRatio = resolveElementContrastRatio({
    ffId: props.selectedElementFfId,
    patch: props.selectedElementFfId ? appCms.elementPatchByFfId[props.selectedElementFfId] : undefined,
    pendingChanges: appCms.pendingSyncChanges,
    activeHtml: activeHtmlSource,
  });
  const cmsActions = {
    ...baseCmsActions,
    onSave: () => {
      const h = appCms.evaluateHarmony(props.selectedElementFfId, activeContrastRatio);
      if (!h.passed || h.hasPromotableChanges) { editOverlays.setHarmonyOpen(true); return; }
      void saveWithHistory();
    },
  };
  const handleInlineEdit = useCallback((ffId: string, nextVal: string, prevVal: string) => { if (isDeckTab) matchAndApplyDeckInlineEdit({ cmsController, appCms, ffId, nextValue: nextVal, previousValue: prevVal }); else appCms.applyScreenFieldEdit(ffId, nextVal, prevVal); }, [appCms, cmsController, isDeckTab]);
  const handleTelemetry = useCallback((msg: IframeToHostDeckMessage) => { cmsController.handleDeckTelemetryEvent(msg); if (msg.type === "STAGE_MAT_CLICK" && copilot.isOpen && !copilot.isCollapsed) copilot.setIsCollapsed(true); }, [cmsController, copilot]);
  const handleLinkToDag = useCallback(() => { p.vp.setIsLeftStructureHidden(false); p.vp.setStructureLens("userflow"); if (p.selectedNodeId) p.onSelectNode?.(p.selectedNodeId); }, [p]);
  return { copilotReadOnly, blueprintSyncError, setBlueprintSyncError, activeHtmlSource, cmsRecovery, saveWithHistory, editOverlays, cmsActions, handleInlineEdit, handleTelemetry, handleLinkToDag };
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
  const { p, isDeckTab, cmsController, appCms, copilot } = props;
  const { vp } = p;
  const [liveElementRects, setLiveElementRects] = useState<Record<string, ElementRectBox>>({});
  const state = useRightStageBindings({ ...props, isDeckResolving: props.isDeckResolving });
  const deckNodes = buildRightStageDeckNodes({ isDeckTab, copilotReadOnly: state.copilotReadOnly, p, slideCode: props.slideCode, cmsController, copilot, onReloadDeck: props.onReloadDeck, onError: state.setBlueprintSyncError });
  const activeSyncState = isDeckTab ? cmsController.syncState : (appCms.hasPendingSave ? "DIRTY_FAST_PATCHED" : "SYNCED");
  const visibleStageError = state.blueprintSyncError ?? appCms.persistError;
  return (
    <div style={{ position: "relative", flex: 1, display: "flex", minWidth: 0, height: "100%", overflow: "hidden" }}>
      <CompanionLiveHtmlRightPane
        {...props.paneProps} {...deckNodes} onApplyHtml={props.onApplyHtmlWithCms} onRegisterPatchByFfId={props.onRegisterPatchByFfId}
        onRegisterRender2DChart={props.onRegisterRender2DChart} onDeckTelemetryEvent={state.handleTelemetry} pinnedSlideIds={props.pinnedSlideIds}
        cmsActions={state.cmsActions} cmsRecovery={state.cmsRecovery} cmsSlots={isDeckTab ? cmsController.slots : appCms.slots}
        cmsSyncState={activeSyncState} onCmsInlineFieldEdit={state.handleInlineEdit} onOpenRegionCmsEdit={props.onOpenRegionCmsEdit}
        onLinkToDag={state.handleLinkToDag} isLeftDagFocused={!isDeckTab && vp.structureLens === "userflow"} blackoutMode={props.blackoutMode}
        isPresenterActive={props.isPresenterActive} onOpenPresenter={props.onOpenPresenter} onRegisterDeckBlackout={props.onRegisterDeckBlackout}
        presenterToastNode={props.presenterToastNode} stageSkin={p.stageSkin} sketchPolishBarNode={p.sketchPolishBarNode}
        onRegisterStageSkinSwap={p.onRegisterStageSkinSwap} onRegisterStageApplyHtml={p.onRegisterStageApplyHtml}
        onElementRectsChange={setLiveElementRects} onNavigateScreen={p.onNavigateScreen}
      />
      <DesignerTalkOverlay isOpen={p.isDesignerTalkOpen} tradeoffs={p.activeProposal?.tradeoffs ?? []} elementRects={liveElementRects} drawerWidth={p.isProposalDrawerOpen ? PROPOSAL_DRAWER_WIDTH_PX : 0} isModalOpen={p.isModalOpen} isInlineEditorOpen={vp.isInlineCodeOpen} onClose={p.onCloseDesignerTalk} onDecide={p.onDecideTradeoff} />
      <StageEditPlaneOverlays projectId={p.projectId} selectedElementFfId={props.selectedElementFfId} activeHtml={state.activeHtmlSource} appCms={appCms} copilotReadOnly={state.copilotReadOnly} onBaseSave={state.saveWithHistory} onError={state.setBlueprintSyncError} ctrl={state.editOverlays} />
      <BlueprintSyncErrorBanner error={visibleStageError} onDismiss={() => { state.setBlueprintSyncError(null); appCms.clearPersistError(); }} />
    </div>
  );
}
