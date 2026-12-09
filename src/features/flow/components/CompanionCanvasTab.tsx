// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09, [EC-STORYBOARD-001] Dirty Inline Editor Guard, 4-Path Launchpad & Sample Data Studio
import React, { useCallback } from "react";
import { CanvasSnapshotDrawerAndModalHost, HistoricalPreviewBanner, VersionPublishMenuButton } from "../../snapshots/components/VersionHistoryDrawer";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import { CompanionTabBar } from "./CompanionTabBar";
import type { CompanionCanvasTabProps } from "./companionCanvasTypes";
import { CompanionDirtyGuardModal, CompanionLockBanners } from "./CompanionCanvasBanners";
import { useCompanionWorkspaceShell } from "./useCompanionWorkspaceShell";
import { useLiveCanvasExportBindings } from "./useLiveCanvasExportBindings";
import { CompanionCanvasStageBody } from "./CompanionCanvasStageBody";
import { CompanionOverlaysHost } from "./CompanionOverlaysHost";

export type { CanvasTabItem, CompanionCanvasTabProps } from "./companionCanvasTypes";

const WALKTHROUGH_FULLSCREEN_Z_INDEX = 45;

function buildCanvasContainerStyle(isWalkthroughFullscreen: boolean): React.CSSProperties {
  const base: React.CSSProperties = { display: "flex", flexDirection: "column", overflow: "hidden", backgroundColor: "var(--bg-canvas)" };
  if (isWalkthroughFullscreen) return { ...base, position: "fixed", inset: 0, width: "100%", height: "100%", zIndex: WALKTHROUGH_FULLSCREEN_Z_INDEX };
  return { ...base, width: "100%", height: "100%", position: "relative" };
}

export function CompanionCanvasTab(props: CompanionCanvasTabProps) {
  const s = useCompanionWorkspaceShell(props);
  const exportBindings = useLiveCanvasExportBindings(props, s);
  const handleOpenExportSection = useCallback((sec: ExportInitialSection) => { s.snapshotCtrl.exp.handleOpenExport(sec).catch(() => undefined); }, [s.snapshotCtrl.exp]);
  const versionMenuNode = (
    <VersionPublishMenuButton snapshotsCount={s.snapshotCtrl.snapshots.length} onOpenHistory={() => s.snapshotCtrl.setIsDrawerOpen((p) => !p)} onOpenExportSection={handleOpenExportSection} />
  );
  const isWalkthroughFullscreen = s.walkthrough.isActive;
  const isDeckPresenting = s.deckPresent.isDeckPresenting;
  const isStageFullscreen = isWalkthroughFullscreen || isDeckPresenting;
  const stageClass = `companion-canvas-tab-container${isWalkthroughFullscreen ? " walkthrough-fullscreen-active" : ""}${isDeckPresenting ? " deck-presentation-fullscreen-active" : ""}`;
  return (
    <div ref={s.presentationHostRef} className={stageClass} data-walkthrough-fullscreen={isWalkthroughFullscreen ? "true" : "false"} data-deck-presenting={isDeckPresenting ? "true" : "false"} style={buildCanvasContainerStyle(isStageFullscreen)}>
      <CompanionLockBanners ambiguityScore={props.ambiguityScore} conflictState={s.stageMutators.conflictState} />
      <CompanionDirtyGuardModal isOpen={s.vp.showDirtyGuardPrompt} onCancel={s.guards.handleCancelDirtyGuard} onDiscard={s.guards.handleConfirmDiscardChanges} onSave={s.guards.handleConfirmSavePatch} />
      {!isStageFullscreen && (
        <CompanionTabBar
          tabs={s.nav.tabs} activeTabId={s.nav.activeTab.id} isNewTabMenuOpen={s.nav.isNewTabMenuOpen}
          stagePhaseNode={s.isHtmlDesignTab && s.effectiveInspectorFormat !== "slide-cms" ? props.sketchPolishBarNode : undefined}
          onToggleNewTabMenu={() => s.nav.setIsNewTabMenuOpen((prev) => !prev)} onTabSelect={s.guards.handleGuardedTabSelect} onCloseTab={s.nav.handleClose} onCreateTab={s.nav.handleCreateTab}
        />
      )}
      <HistoricalPreviewBanner activePreviewTurn={s.snapshotCtrl.turn.activePreviewTurn} onExit={s.snapshotCtrl.turn.handlePreviewTurn} />
      <CompanionCanvasStageBody props={props} s={s} versionMenuNode={versionMenuNode} onOpenExportSection={handleOpenExportSection} />
      <CanvasSnapshotDrawerAndModalHost
        projectId={props.projectId} projectTitle={exportBindings.resolvedProjectTitle} previewHtml={exportBindings.exportBundleHtml}
        artifactFormat={s.effectiveInspectorFormat} controller={s.snapshotCtrl} onNavigatePluginInstall={exportBindings.handleNavigatePluginInstall}
      />
      <CompanionOverlaysHost
        props={props} proposalCtrl={s.proposalCtrl} nodeLabelsById={s.nodeLabelsById} vp={s.vp}
        isLaunchpadOpen={s.isLaunchpadOpen} setIsLaunchpadOpen={s.setIsLaunchpadOpen}
        launchpadMaterialContext={s.launchpadMaterialContext} setLaunchpadMaterialContext={s.setLaunchpadMaterialContext}
        isSampleDataOpen={s.isSampleDataOpen} setIsSampleDataOpen={s.setIsSampleDataOpen} isHistoricalReadOnly={s.isHistoricalReadOnly}
      />
    </div>
  );
}
