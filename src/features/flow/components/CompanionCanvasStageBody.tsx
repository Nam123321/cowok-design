// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { useSnapshotWorkspaceController } from "../../snapshots/components/VersionHistoryDrawer";
import { guardReadOnlyAction } from "../../snapshots/utils/snapshot-engine";
import { NonHtmlTabView } from "./CompanionNonHtmlTabView";
import { DualPaneHtmlStage } from "./CompanionDualPaneStage";
import { ReadOnlyCanvasContext } from "../hooks/useCompanionCanvasState";
import type { CompanionCanvasTabProps } from "./companionCanvasTypes";
import { useStableStagePresentationBindings, type useCompanionWorkspaceShell } from "./useCompanionWorkspaceShell";
import { useMatchedCapsuleAndBlueprint } from "./useMatchedCapsuleAndBlueprint";

const NON_HTML_MENU_Z_INDEX = 10;
const EMPTY_BADGE_ICON_PX = 18;
const EMPTY_TITLE_WEIGHT = 600;
const EMPTY_BTN_ICON_PX = 12;
const EMPTY_ICON_STROKE = 1.85;

const EmptyTabsLaunchpad: React.FC<{ onCreateTab: (kind: "app-flow" | "slide-deck" | "md") => void }> = ({ onCreateTab }) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="canvas-empty-tabs-state"
      style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "12px", padding: "24px", backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)", textAlign: "center" }}
    >
      <div style={{ width: "36px", height: "36px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <BrandIcon name="layers" size={EMPTY_BADGE_ICON_PX} strokeWidth={EMPTY_ICON_STROKE} color="var(--text-muted)" />
      </div>
      <div style={{ fontSize: "13px", fontWeight: EMPTY_TITLE_WEIGHT }}>{t("canvas.emptyTabsTitle", "Chưa có tab thiết kế nào đang mở")}</div>
      <div style={{ fontSize: "12px", color: "var(--text-muted)", maxWidth: "360px" }}>
        {t("canvas.emptyTabsBody", "Tạo không gian làm việc mới bên dưới hoặc dùng nút (+) ở thanh trên.")}
      </div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center" }}>
        <button type="button" data-testid="empty-tabs-create-app-btn" className="cowok-btn cowok-btn-primary" style={{ height: "28px", fontSize: "11.5px", padding: "0 10px" }} onClick={() => onCreateTab("app-flow")}>
          <BrandIcon name="workflow" size={EMPTY_BTN_ICON_PX} strokeWidth={EMPTY_ICON_STROKE} color="currentColor" />
          <span>{t("canvas.emptyTabsNewApp", "+ App / Web")}</span>
        </button>
        <button type="button" data-testid="empty-tabs-create-slide-btn" className="cowok-btn cowok-btn-ghost" style={{ height: "28px", fontSize: "11.5px", padding: "0 10px", border: "1px solid var(--border-default)" }} onClick={() => onCreateTab("slide-deck")}>
          <BrandIcon name="layers" size={EMPTY_BTN_ICON_PX} strokeWidth={EMPTY_ICON_STROKE} color="currentColor" />
          <span>{t("canvas.emptyTabsNewSlide", "+ Slide 16:9")}</span>
        </button>
        <button type="button" data-testid="empty-tabs-create-md-btn" className="cowok-btn cowok-btn-ghost" style={{ height: "28px", fontSize: "11.5px", padding: "0 10px", border: "1px solid var(--border-default)" }} onClick={() => onCreateTab("md")}>
          <BrandIcon name="wiki" size={EMPTY_BTN_ICON_PX} strokeWidth={EMPTY_ICON_STROKE} color="currentColor" />
          <span>{t("canvas.emptyTabsNewMd", "+ Markdown")}</span>
        </button>
      </div>
    </div>
  );
};

const NonHtmlStageWrapper: React.FC<{
  props: CompanionCanvasTabProps;
  s: ReturnType<typeof useCompanionWorkspaceShell>;
  versionMenuNode: React.ReactNode;
}> = ({ props, s, versionMenuNode }) => (
  <div style={{ position: "relative", flex: 1, display: "flex", overflow: "hidden" }}>
    <NonHtmlTabView
      activeTab={s.nav.activeTab}
      inlineCodeText={s.vp.inlineCodeText}
      projectId={props.projectId}
      sessionId={props.sessionId}
      onUpdateMarkdown={(nextMd, nextRev) => s.nav.updateTabMarkdown(s.nav.activeTab.id, nextMd, nextRev)}
      onQuoteText={props.onQuoteText}
      onAttachRegionToChat={props.onAttachRegionToChat}
    />
    <div style={{ position: "absolute", top: "10px", right: "14px", zIndex: NON_HTML_MENU_Z_INDEX }}>{versionMenuNode}</div>
  </div>
);

export function CompanionCanvasStageBody(p: {
  props: CompanionCanvasTabProps;
  s: ReturnType<typeof useCompanionWorkspaceShell>;
  versionMenuNode: React.ReactNode;
  onOpenExportSection: (sec: Parameters<ReturnType<typeof useSnapshotWorkspaceController>["exp"]["handleOpenExport"]>[0]) => void;
}) {
  const { props, s, versionMenuNode, onOpenExportSection } = p;
  const stageBindings = useStableStagePresentationBindings(s);
  const bp = useMatchedCapsuleAndBlueprint(props, s);
  const isStageReadOnly = s.isHistoricalReadOnly || props.activePortalKey === "all";
  if (s.nav.tabs.length === 0) return <EmptyTabsLaunchpad onCreateTab={s.nav.handleCreateTab} />;
  if (!s.isHtmlDesignTab) return <NonHtmlStageWrapper props={props} s={s} versionMenuNode={versionMenuNode} />;
  return (
    <ReadOnlyCanvasContext.Provider value={isStageReadOnly}>
      <DualPaneHtmlStage
        {...props} {...s.stageMutators} activeTab={s.nav.activeTab} vp={s.vp} splitContainerRef={s.splitContainerRef}
        isLaunchpadOpen={s.isLaunchpadOpen} onOpenLaunchpad={guardReadOnlyAction(isStageReadOnly, () => s.setIsLaunchpadOpen(true))} onCloseLaunchpad={() => s.setIsLaunchpadOpen(false)}
        isSampleDataOpen={s.isSampleDataOpen} onOpenSampleData={guardReadOnlyAction(isStageReadOnly, () => s.setIsSampleDataOpen(true))} onCloseSampleData={() => s.setIsSampleDataOpen(false)}
        isWalkthroughActive={s.walkthrough.isActive} onToggleWalkthrough={s.walkthrough.toggleWalkthrough}
        walkthroughViewMode={s.walkthrough.viewMode} onSetWalkthroughViewMode={s.walkthrough.setViewMode}
        walkthroughStepLabel={s.walkthrough.stepLabel} walkthroughAutoPlay={s.walkthrough.autoPlay}
        onToggleWalkthroughAutoPlay={s.walkthrough.toggleAutoPlay} onWalkthroughPrev={s.walkthrough.prevStep}
        onWalkthroughNext={s.walkthrough.nextStep} onExitWalkthrough={s.walkthrough.exitWalkthrough}
        snapshotsCount={s.snapshotCtrl.snapshots.length} activeCapsuleId={bp.activeCapsuleId} activeDeliverableKind={bp.activeDeliverableKind}
        activeBlueprintRevision={bp.activeBlueprintRevision}
        onBlueprintRevisionUpdated={(nextRev) => { if (bp.activeCapsuleId) bp.setBlueprintRevByCapsule((prev) => ({ ...prev, [bp.activeCapsuleId!]: nextRev })); }}
        hasActiveCapsule={bp.hasActiveCapsule} onOpenBlueprint={bp.hasActiveCapsule ? bp.handleOpenBlueprint : undefined}
        onOpenVersionHistory={() => s.snapshotCtrl.setIsDrawerOpen((prev) => !prev)} onOpenExportSection={onOpenExportSection}
        isDesignerTalkOpen={s.proposalCtrl.isDesignerTalkOpen} onCloseDesignerTalk={() => s.proposalCtrl.setIsDesignerTalkOpen(false)} isProposalDrawerOpen={s.proposalCtrl.isDrawerOpen}
        isModalOpen={s.isLaunchpadOpen || s.isSampleDataOpen || s.vp.showDirtyGuardPrompt} activeProposal={s.proposalCtrl.activeProposal}
        onDecideTradeoff={(tid, input) => (isStageReadOnly ? Promise.resolve() : s.proposalCtrl.decideTradeoff(tid, input))}
        onGuardedSubStateSelect={s.guards.handleGuardedSubStateSelect} onGuardedModeSelect={s.guards.handleGuardedModeSelect}
        historicalPreviewTurn={s.historicalPreviewTurn} versionMenuNode={versionMenuNode} {...stageBindings}
        onCmsDirtyChange={(dirty) => { s.isCmsDirtyRef.current = dirty; }}
        onRegisterCmsGuardActions={(actions) => { s.cmsGuardRef.current = actions; }}
      />
    </ReadOnlyCanvasContext.Provider>
  );
}
