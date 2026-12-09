// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import React from "react";
import type { useSnapshotWorkspaceController } from "../../snapshots/components/VersionHistoryDrawer";
import { guardReadOnlyAction } from "../../snapshots/utils/snapshot-engine";
import { NonHtmlTabView } from "./CompanionNonHtmlTabView";
import { DualPaneHtmlStage } from "./CompanionDualPaneStage";
import { ReadOnlyCanvasContext } from "../hooks/useCompanionCanvasState";
import type { CompanionCanvasTabProps } from "./companionCanvasTypes";
import { useStableStagePresentationBindings, type useCompanionWorkspaceShell } from "./useCompanionWorkspaceShell";
import { useMatchedCapsuleAndBlueprint } from "./useMatchedCapsuleAndBlueprint";

const NON_HTML_MENU_Z_INDEX = 10;

export function CompanionCanvasStageBody(p: {
  props: CompanionCanvasTabProps;
  s: ReturnType<typeof useCompanionWorkspaceShell>;
  versionMenuNode: React.ReactNode;
  onOpenExportSection: (sec: Parameters<ReturnType<typeof useSnapshotWorkspaceController>["exp"]["handleOpenExport"]>[0]) => void;
}) {
  const { props, s, versionMenuNode, onOpenExportSection } = p;
  const stageBindings = useStableStagePresentationBindings(s);
  const bp = useMatchedCapsuleAndBlueprint(props, s);
  if (!s.isHtmlDesignTab) {
    return (
      <div style={{ position: "relative", flex: 1, display: "flex", overflow: "hidden" }}>
        <NonHtmlTabView activeTab={s.nav.activeTab} inlineCodeText={s.vp.inlineCodeText} />
        <div style={{ position: "absolute", top: "10px", right: "14px", zIndex: NON_HTML_MENU_Z_INDEX }}>{versionMenuNode}</div>
      </div>
    );
  }
  return (
    <ReadOnlyCanvasContext.Provider value={s.isHistoricalReadOnly}>
      <DualPaneHtmlStage
        {...props} {...s.stageMutators} activeTab={s.nav.activeTab} vp={s.vp} splitContainerRef={s.splitContainerRef}
        isLaunchpadOpen={s.isLaunchpadOpen} onOpenLaunchpad={guardReadOnlyAction(s.isHistoricalReadOnly, () => s.setIsLaunchpadOpen(true))} onCloseLaunchpad={() => s.setIsLaunchpadOpen(false)}
        isSampleDataOpen={s.isSampleDataOpen} onOpenSampleData={guardReadOnlyAction(s.isHistoricalReadOnly, () => s.setIsSampleDataOpen(true))} onCloseSampleData={() => s.setIsSampleDataOpen(false)}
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
        onDecideTradeoff={(tid, input) => (s.isHistoricalReadOnly ? Promise.resolve() : s.proposalCtrl.decideTradeoff(tid, input))}
        onGuardedSubStateSelect={s.guards.handleGuardedSubStateSelect} onGuardedModeSelect={s.guards.handleGuardedModeSelect}
        historicalPreviewTurn={s.historicalPreviewTurn} versionMenuNode={versionMenuNode} {...stageBindings}
        onCmsDirtyChange={(dirty) => { s.isCmsDirtyRef.current = dirty; }}
        onRegisterCmsGuardActions={(actions) => { s.cmsGuardRef.current = actions; }}
      />
    </ReadOnlyCanvasContext.Provider>
  );
}
