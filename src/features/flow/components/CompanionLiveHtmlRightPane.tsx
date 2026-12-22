// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04 (IframeKeepAlivePool LRU-5 Live Preview Pane + 3-Way Comments)
import React from "react";
import { HtmlPreviewToolbar } from "./HtmlPreviewToolbar";
import { CmsStageRecoveryPopup } from "./CmsStageRecoveryPopup";
import type { CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";
import { StageOverflowAndWalkthroughOverlay } from "./CompanionCommentsDrawerAside";
import { PaneStageViewportBody } from "./PaneStageViewportBody";
import { useLiveHtmlPaneController } from "./useLiveHtmlPaneController";

export type { CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";

function resolveLiveCompareMode(isComparingOriginal: boolean, isLiveCompareSplit: boolean): "original" | "split" | "off" {
  if (isComparingOriginal) return "original";
  if (isLiveCompareSplit) return "split";
  return "off";
}

function buildToolbarProps(props: CompanionLiveHtmlRightPaneProps, c: ReturnType<typeof useLiveHtmlPaneController>) {
  return {
    projectId: props.projectId, onDeckGenerated: props.onDeckGenerated, onSyncToMainChat: props.onSyncToMainChat, onEmbedIntoActiveSlide: props.onEmbedIntoActiveSlide,
    structureLens: props.structureLens, pointerMode: props.pointerMode, onSetPointerMode: props.onSetPointerMode, activeSubState: c.activeSubState, availableSubStates: c.availableSubStates,
    isAppShellEnabled: c.isAppShellEnabled, onToggleAppShell: c.onToggleAppShell,
    onSelectSubState: (v: Parameters<typeof c.actions.handleSelectFixtureVariant>[0]) => { c.actions.handleSelectFixtureVariant(v).catch(() => undefined); },
    isInlineCodeOpen: props.isInlineCodeOpen, dirtyBuffer: props.dirtyBuffer, onToggleInlineCode: props.onToggleInlineCode,
    viewportPreset: props.viewportPreset, onSetViewportPreset: (vp: Parameters<typeof c.actions.handlePersistViewport>[0]) => { c.actions.handlePersistViewport(vp).catch(() => undefined); },
    aspectRatio: props.aspectRatio, onSetAspectRatio: props.onSetAspectRatio, zoomMode: props.zoomMode, onSetZoomMode: props.onSetZoomMode,
    previewZoom: props.previewZoom, onSetPreviewZoom: props.onSetPreviewZoom, onZoomInPreview: props.onZoomInPreview, onZoomOutPreview: props.onZoomOutPreview, onResetPreviewZoom: props.onResetPreviewZoom,
    isPresenting: props.isPresenting, onTogglePresenting: props.onTogglePresenting, isLeftStructureHidden: props.isLeftStructureHidden,
    onToggleLeftStructureHidden: props.onToggleLeftStructureHidden, isCommentsDrawerOpen: c.isCommentsDrawerOpen, commentCount: c.actions.comments.length,
    onToggleCommentsDrawer: () => c.setIsCommentsDrawerOpen((v) => !v), isSampleDataOpen: props.isSampleDataOpen, onToggleSampleData: props.onToggleSampleData,
    isWalkthroughActive: props.isWalkthroughActive, onToggleWalkthrough: props.onToggleWalkthrough, snapshotsCount: props.snapshotsCount,
    onOpenVersionHistory: props.onOpenVersionHistory, onOpenBlueprint: props.onOpenBlueprint, hasActiveCapsule: props.hasActiveCapsule,
    onOpenExportSection: props.onOpenExportSection, isReadOnly: props.isReadOnly, cmsActions: props.cmsActions, isPresenterActive: props.isPresenterActive,
    onOpenPresenter: props.onOpenPresenter, liveStateChips: c.bridge.liveStateChips,
    onActivateLiveState: (chip: { kind: Parameters<typeof c.bridge.postActivateLiveState>[0]; id: string }) => c.bridge.postActivateLiveState(chip.kind, chip.id),
    densityScale: c.densityScale, onSelectDensityScale: c.handleSelectDensityScale, isLiveCompareSplit: c.isLiveCompareSplit, isComparingOriginal: c.isComparingOriginal,
    onToggleLiveCompare: c.handleToggleLiveCompare, onSetComparingOriginal: c.setIsComparingOriginal,
    isReducedMotionEmulated: c.isReducedMotionEmulated, onToggleReducedMotion: c.handleToggleReducedMotion, live3dControls: c.live3dControls,
  };
}

export const CompanionLiveHtmlRightPane: React.FC<CompanionLiveHtmlRightPaneProps> = (props) => {
  const c = useLiveHtmlPaneController(props);
  return (
    <div
      id="htmlSubPane" className="canvas-live-html-right-pane" data-stage-skin={props.stageSkin ?? "sketch-paper"}
      data-live-compare={resolveLiveCompareMode(c.isComparingOriginal, c.isLiveCompareSplit)}
      data-reduced-motion={c.isReducedMotionEmulated ? "true" : "false"} aria-label={c.t("canvas.liveHtmlPane", "Live HTML Preview Sandbox")}
      style={{ flex: 1, minWidth: 0, height: "100%", display: "flex", flexDirection: "column", backgroundColor: "var(--bg-surface)", overflow: "hidden", position: "relative" }}
    >
      <HtmlPreviewToolbar {...buildToolbarProps(props, c)} />
      <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        <PaneStageViewportBody
          props={props} activeSubState={c.activeSubState} hasStageContent={c.hasStageContent} htmlEditorError={c.htmlEditorError} setHtmlEditorError={c.setHtmlEditorError}
          handleApplyInlineHtml={c.handleApplyInlineHtml} routeBadge={c.routeBadge} bridge={c.bridge} wrappedSrcDoc={c.wrappedSrcDoc}
          baselineSrcDoc={c.baselineSrcDoc} isLiveCompareSplit={c.isLiveCompareSplit} isComparingOriginal={c.isComparingOriginal} isReducedMotionEmulated={c.isReducedMotionEmulated}
          visiblePins={c.visiblePins} isCommentsDrawerOpen={c.isCommentsDrawerOpen} setIsCommentsDrawerOpen={c.setIsCommentsDrawerOpen}
          highlightedCommentId={c.highlightedComment?.commentId ?? null} highlightedShortId={c.highlightedComment?.shortId ?? null}
          actions={c.actions} spatial={c.spatial} live3d={c.live3d} rawHtml={c.rawHtml}
          appliedWebglStageFx={c.appliedWebglStageFx} onDismissWebglStageFx={c.dismissWebglStageFx}
          onPreviewZoomGesture={c.onPreviewZoomGesture}
          onRegisterLive3dActions={c.registerLive3dActions} onLive3dInspectChange={c.setLive3dInspectMode}
          onLive3dVerifyingChange={c.setLive3dVerifying} onLive3dShowUrlBarChange={c.setLive3dShowUrlBar}
        />
        {props.blackoutMode && props.blackoutMode !== "none" && <div role="status" aria-live="assertive" data-testid="audience-blackout-overlay" data-mode={props.blackoutMode} className={`ff-audience-blackout ff-audience-blackout--${props.blackoutMode}`} />}
        {props.cmsRecovery && <CmsStageRecoveryPopup {...props.cmsRecovery} />}
        <StageOverflowAndWalkthroughOverlay props={props} nodeBadgeKey={c.nodeBadgeKey} locale={c.locale} t={c.t} />
        {props.copilotToastNode}
        {props.presenterToastNode}
        {props.floatingCopilotNode}
      </div>
    </div>
  );
};
