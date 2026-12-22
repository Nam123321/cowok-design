// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { InlineCodeEditorPanel } from "./InlineCodeEditorPanel";
import {
  PreviewDeviceFrame, SLIDE_STAGE_BASE_WIDTH_PX, SLIDE_STAGE_DEFAULT_WIDTH_PX,
  SLIDE_STAGE_GUTTER_PX, SLIDE_STAGE_MIN_FIT_WIDTH_PX, SLIDE_STAGE_MIN_SCALE,
} from "./CompanionPreviewDeviceFrame";
import { LiveProxiedPreviewFrame, type Live3dExternalActions, type useLive3dPreviewController } from "./LiveProxiedPreviewFrame";
import { WebGlShaderPreviewCanvas } from "./WebGlShaderPreviewCanvas";
import type { AppliedWebglStageFxState } from "./useLiveHtmlPaneController";
import type { ElementCommentResponse } from "../../../lib/validations/element-comment";
import type { useSandboxedIframeBridge } from "../hooks/useSandboxedIframeBridge";
import type { useStageSpatialController } from "../hooks/useStageSpatialController";
import { StageSpatialOverlaysLayer } from "./StageSpatialOverlaysLayer";
import type { usePreviewPaneActions } from "../hooks/usePreviewPaneActions";
import type { FixtureVariant } from "../../../lib/validations/screen-fixture";
import type { CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";
import { CommentsDrawerAside } from "./CompanionCommentsDrawerAside";
import { DesignSystemCanvasShowcase } from "./DesignSystemCanvasShowcase";
import { useProjectLifecycleContext } from "./ProjectLifecycleContext";

const DEFAULT_STAGE_HEIGHT_PX = 640;
const COMMENTS_DRAWER_OFFSET_PX = 292;
const MIN_OBSERVED_WIDTH_PX = 240;
const MIN_OVERLAY_WIDTH_PX = 220;
const OVERLAY_BREAKPOINT_PX = 660;
const COMPARE_BANNER_Z = 12;
const COMPARE_BANNER_WEIGHT = 600;

function useObservedContainerSize(ref: React.RefObject<HTMLDivElement | null>, fallbackWidth: number, fallbackHeight = DEFAULT_STAGE_HEIGHT_PX) {
  const [size, setSize] = useState({ width: fallbackWidth, height: fallbackHeight });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const nextW = el.clientWidth > 0 ? el.clientWidth : fallbackWidth;
      const nextH = el.clientHeight > 0 ? el.clientHeight : fallbackHeight;
      setSize((prev) => (prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallbackHeight, fallbackWidth, ref]);
  return size;
}

function computeSlideStageScale(structureLens: "userflow" | "slide-cms", zoomMode: "fit" | "pan-100", stageWidth: number): number {
  if (structureLens !== "slide-cms" || zoomMode === "pan-100") return 1;
  const usable = Math.max(stageWidth - SLIDE_STAGE_GUTTER_PX, SLIDE_STAGE_MIN_FIT_WIDTH_PX);
  return Math.max(SLIDE_STAGE_MIN_SCALE, Math.min(1, usable / SLIDE_STAGE_BASE_WIDTH_PX));
}

function buildCanvasWrapperStyle(isSlideLens: boolean, zoomMode: "fit" | "pan-100"): React.CSSProperties {
  if (!isSlideLens) return { flex: 1, minWidth: 0, display: "flex", justifyContent: "center", gap: "10px" };
  return {
    margin: "auto", display: "flex", justifyContent: zoomMode === "pan-100" ? "flex-start" : "center",
    alignItems: "center", minWidth: 0, width: zoomMode === "pan-100" ? `${SLIDE_STAGE_BASE_WIDTH_PX}px` : "100%", flex: 1, gap: "10px",
  };
}

function buildViewportSpatialOverlay(opts: {
  props: CompanionLiveHtmlRightPaneProps; spatial: ReturnType<typeof useStageSpatialController>;
  overlayStageWidth: number; overlayStageHeight: number;
}) {
  const { props, spatial, overlayStageWidth, overlayStageHeight } = opts;
  const openDrawer = spatial.activeTarget ? () => { props.onOpenRegionCmsEdit?.([spatial.activeTarget!.elementFfId]); spatial.closeSpatialOverlay(); } : undefined;
  const jumpInline = !props.isReadOnly ? () => { spatial.closeSpatialOverlay(); props.onToggleInlineCode(); } : undefined;
  return (
    <StageSpatialOverlaysLayer
      activeTarget={spatial.activeTarget} activeTool={spatial.activeTool} structureLens={props.structureLens}
      isLeftStructureHidden={props.isLeftStructureHidden} isLeftDagFocusedOnNode={spatial.isLeftDagFocusedOnNode}
      isReadOnly={props.isReadOnly} stageWidth={overlayStageWidth} stageHeight={overlayStageHeight}
      cmsSlots={props.cmsSlots} cmsSyncState={props.cmsSyncState} activeSlideHeadline={props.activeSlide.headline}
      activeSlideSubtitle={props.activeSlide.subtitle} isSubmittingComment={spatial.isSubmittingComment}
      onSelectAction={spatial.handleSelectAction} onSubmitComment={spatial.handleSubmitComment}
      onInlineLiveChange={spatial.handleInlineLiveChange} onInlineComposingChange={props.onCmsComposingChange}
      onOpenFullCmsDrawer={openDrawer} onJumpToInlineHtml={jumpInline} onClose={spatial.closeSpatialOverlay}
    />
  );
}

const LiveCompareOriginalPane: React.FC<{ baselineSrcDoc: string; label: string }> = ({ baselineSrcDoc, label }) => (
  <div data-testid="live-compare-split-pane" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", backgroundColor: "var(--bg-surface)", overflow: "hidden" }}>
    <div style={{ height: "28px", padding: "0 10px", display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "var(--bg-workspace)", borderBottom: "1px solid var(--border-subtle)", fontSize: "10px", color: "var(--text-secondary)" }}>
      <span>{label}</span>
    </div>
    <iframe title={label} sandbox="allow-scripts allow-forms" srcDoc={baselineSrcDoc} style={{ flex: 1, width: "100%", border: "none", minHeight: "360px", backgroundColor: "var(--bg-surface)" }} />
  </div>
);

export interface PaneStageViewportBodyProps {
  props: CompanionLiveHtmlRightPaneProps; activeSubState: FixtureVariant; hasStageContent?: boolean; htmlEditorError: string | null;
  setHtmlEditorError: (v: string | null) => void; handleApplyInlineHtml: () => void; routeBadge: string;
  bridge: ReturnType<typeof useSandboxedIframeBridge>; wrappedSrcDoc: string; baselineSrcDoc: string;
  isLiveCompareSplit: boolean; isComparingOriginal: boolean; isReducedMotionEmulated?: boolean; visiblePins: ElementCommentResponse[];
  isCommentsDrawerOpen: boolean; setIsCommentsDrawerOpen: (v: boolean) => void;
  highlightedCommentId?: string | null; highlightedShortId?: string | null;
  actions: ReturnType<typeof usePreviewPaneActions>; spatial: ReturnType<typeof useStageSpatialController>;
  live3d: ReturnType<typeof useLive3dPreviewController>; rawHtml: string;
  appliedWebglStageFx?: AppliedWebglStageFxState | null; onDismissWebglStageFx?: () => void;
  onPreviewZoomGesture?: (gesture: { kind: "wheel" | "gesturestart" | "gesturechange" | "gestureend"; deltaY?: number; scale?: number }) => void;
  onRegisterLive3dActions: (actions: Live3dExternalActions | null) => void;
  onLive3dInspectChange: (val: boolean) => void; onLive3dVerifyingChange: (val: boolean) => void; onLive3dShowUrlBarChange: (val: boolean) => void;
}

const EMPTY_STAGE_WEIGHT = 600;

const EmptyStagePlaceholder: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="canvas-empty-stage-card"
      style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "8px", padding: "28px 20px", borderRadius: "var(--radius-md)", border: "1px dashed var(--border-subtle)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", textAlign: "center", minHeight: "320px" }}
    >
      <span style={{ fontSize: "13px", fontWeight: EMPTY_STAGE_WEIGHT }}>
        {t("canvas.emptyStageTitle", "Chưa có màn hình nào trên Canvas")}
      </span>
      <span style={{ fontSize: "12px", color: "var(--text-muted)", maxWidth: "340px" }}>
        {t("canvas.emptyStageBody", "Mô tả giao diện bạn muốn thiết kế ở khung chat bên trái hoặc chọn một màn hình trong Luồng người dùng.")}
      </span>
    </div>
  );
};

const Live3dStageWrapper: React.FC<{ p: PaneStageViewportBodyProps }> = ({ p }) => {
  const { live3d } = p;
  if (!live3d.session) return null;
  return (
    <LiveProxiedPreviewFrame
      hideHeaderToolbar slotId={live3d.slotId} slotOwnerToken={live3d.slotOwnerToken} projectId={live3d.resolvedProjectId} screenId={live3d.resolvedScreenId}
      previewUrl={live3d.session.previewUrl} bridgeSecret={live3d.session.bridgeSecret} sessionId={live3d.session.sessionId}
      externalTargetUrl={live3d.session.externalTargetUrl} rawHtml={p.rawHtml} isStarting={live3d.isStarting}
      onBackTo2d={live3d.stopLive3d} onConnectExternalUrl={live3d.connectExternalUrl} onForwardSelectionToChat={live3d.forwardFiberSelection}
      onRegisterActions={p.onRegisterLive3dActions} onInspectModeChange={p.onLive3dInspectChange} onVerifyingChange={p.onLive3dVerifyingChange} onShowUrlBarChange={p.onLive3dShowUrlBarChange}
    />
  );
};

const PreviewStageDeviceColumn: React.FC<{
  p: PaneStageViewportBodyProps; zoomMode: "fit" | "pan-100"; overlayStageWidth: number; overlayStageHeight: number;
}> = ({ p, zoomMode, overlayStageWidth, overlayStageHeight }) => {
  const { t } = useTranslation();
  const { props, bridge, live3d } = p;
  const isEmptyUserflowStage = props.structureLens !== "slide-cms" && p.hasStageContent === false && !p.isComparingOriginal && !live3d.session;
  const displayedSrcDoc = p.isComparingOriginal ? p.baselineSrcDoc : (bridge.wrappedSrcDoc || p.wrappedSrcDoc);
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", position: "relative" }}>
      {p.isComparingOriginal && <div data-testid="live-compare-original-banner" style={{ position: "absolute", top: "34px", left: "10px", zIndex: COMPARE_BANNER_Z, padding: "2px 8px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-elevated)", border: "1px solid var(--action-primary)", fontSize: "10px", fontWeight: COMPARE_BANNER_WEIGHT, color: "var(--action-primary)" }}>{t("canvas.liveCompareOriginalHold", "Bản gốc")}</div>}
      {isEmptyUserflowStage ? (
        <EmptyStagePlaceholder />
      ) : (
        <PreviewDeviceFrame
          routeBadge={p.routeBadge} viewportPreset={props.viewportPreset} structureLens={props.structureLens} zoomMode={zoomMode}
          previewZoom={props.previewZoom} fitScaleRef={props.fitScaleRef} onSetPreviewZoom={props.onSetPreviewZoom}
          onPreviewZoomGesture={p.onPreviewZoomGesture}
          onZoomInPreview={props.onZoomInPreview} onZoomOutPreview={props.onZoomOutPreview} onResetPreviewZoom={props.onResetPreviewZoom}
          slideScale={computeSlideStageScale(props.structureLens, zoomMode, overlayStageWidth)} activeSubState={p.activeSubState}
          aspectRatio={props.aspectRatio} isPortVerified={bridge.isPortVerified} protocolError={live3d.error || bridge.protocolError}
          wrappedSrcDoc={displayedSrcDoc} iframeRef={bridge.iframeRef} onLoad={bridge.handleIframeLoad}
          poolSlots={bridge.poolSlots} activeSlotId={bridge.activeSlotId} onSlotLoad={bridge.handleSlotIframeLoad}
          compareOriginalSrcDoc={p.isComparingOriginal ? p.baselineSrcDoc : undefined}
          pointerMode={props.pointerMode} visiblePins={p.visiblePins} elementRects={bridge.elementRects}
          onOpenComments={() => p.setIsCommentsDrawerOpen(true)} onRegionClick={props.onRegionClick} onSpatialTargetSelect={p.spatial.handleSpatialTargetSelect}
          spatialOverlayNode={buildViewportSpatialOverlay({ props, spatial: p.spatial, overlayStageWidth, overlayStageHeight })}
          has3dFx={live3d.has3dFx} isLive3dActive={Boolean(live3d.session)} isLive3dStarting={live3d.isStarting} onToggleLive3dPreview={live3d.toggleLive3d}
          live3dFrameNode={live3d.session ? <Live3dStageWrapper p={p} /> : undefined}
        />
      )}
      {!live3d.session && p.appliedWebglStageFx && (
        <div data-testid="right-stage-webgl-shader-dock" style={{ marginTop: "8px", position: "relative" }}>
          <WebGlShaderPreviewCanvas
            fxId={p.appliedWebglStageFx.fxId}
            uniforms={p.appliedWebglStageFx.uniforms}
            glslFragment={p.appliedWebglStageFx.glslFragment}
            threeTslSnippet={p.appliedWebglStageFx.threeTslSnippet}
            reducedMotionOverride={p.isReducedMotionEmulated}
          />
          {p.onDismissWebglStageFx && (
            <button type="button" aria-label={t("common.close", "Đóng")} onClick={p.onDismissWebglStageFx} style={{ position: "absolute", bottom: "6px", right: "6px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", color: "var(--text-muted)", cursor: "pointer", fontSize: "11px", lineHeight: 1, padding: "2px 6px" }}>×</button>
          )}
        </div>
      )}
    </div>
  );
};

const ViewportPrimarySurface: React.FC<{
  p: PaneStageViewportBodyProps;
  lifecycle: ReturnType<typeof useProjectLifecycleContext>;
  showShowcase: boolean;
  isSlideLens: boolean;
  zoomMode: "fit" | "pan-100";
  previewCanvasRef: React.RefObject<HTMLDivElement | null>;
  overlayStageWidth: number;
  overlayStageHeight: number;
}> = ({ p, lifecycle, showShowcase, isSlideLens, zoomMode, previewCanvasRef, overlayStageWidth, overlayStageHeight }) => {
  const { t } = useTranslation();
  const { props } = p;
  if (showShowcase && lifecycle) {
    return (
      <DesignSystemCanvasShowcase
        projectId={lifecycle.projectId}
        entry={lifecycle.activeShowcaseEntry ?? null}
        compareEntries={lifecycle.compareShowcaseEntries ?? []}
        hasStageContent={p.hasStageContent}
        projectWrappedSrcDoc={p.bridge.wrappedSrcDoc || p.wrappedSrcDoc}
        baselineSrcDoc={p.baselineSrcDoc}
        onSelectEntry={(entry) => lifecycle.onSelectShowcaseEntry?.(entry)}
        onClearCompare={() => lifecycle.onClearCompareEntries?.()}
        onClose={() => lifecycle.onSelectShowcaseEntry?.(null)}
        onPreviewTokens={lifecycle.onPreviewDesignSystemTokens}
        onQuoteToChat={lifecycle.onQuoteToChat}
        onPinComponent={lifecycle.onPinShowcaseComponent}
      />
    );
  }
  if (props.isInlineCodeOpen) {
    return (
      <InlineCodeEditorPanel
        activeTab={props.activeTab}
        inlineCodeText={props.inlineCodeText}
        dirtyBuffer={Boolean(props.dirtyBuffer)}
        showDirtyGuardPrompt={Boolean(props.showDirtyGuardPrompt)}
        errorMsg={p.htmlEditorError}
        onChangeInlineCode={(val) => {
          if (p.htmlEditorError) p.setHtmlEditorError(null);
          props.onChangeInlineCode(val);
        }}
        onApplyHtml={p.handleApplyInlineHtml}
        onConfirmDiscardDirty={props.onConfirmDiscardDirty}
        onCancelCloseEditor={props.onCancelCloseEditor}
      />
    );
  }
  return (
    <div ref={previewCanvasRef} className={isSlideLens ? "deck-zoom-canvas" : undefined} style={buildCanvasWrapperStyle(isSlideLens, zoomMode)}>
      {p.isLiveCompareSplit && !p.isComparingOriginal && <LiveCompareOriginalPane baselineSrcDoc={p.baselineSrcDoc} label={t("canvas.liveCompareOriginalHold", "Bản gốc")} />}
      <PreviewStageDeviceColumn p={p} zoomMode={zoomMode} overlayStageWidth={overlayStageWidth} overlayStageHeight={overlayStageHeight} />
    </div>
  );
};

export const PaneStageViewportBody: React.FC<PaneStageViewportBodyProps> = (p) => {
  const { props } = p;
  const lifecycle = useProjectLifecycleContext();
  const viewportRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLDivElement>(null);
  const { width: stageWidth, height: stageHeight } = useObservedContainerSize(viewportRef, SLIDE_STAGE_DEFAULT_WIDTH_PX);
  const fallbackPreviewW = p.isCommentsDrawerOpen ? Math.max(MIN_OBSERVED_WIDTH_PX, stageWidth - COMMENTS_DRAWER_OFFSET_PX) : stageWidth;
  const { width: observedPreviewW, height: observedPreviewH } = useObservedContainerSize(previewCanvasRef, fallbackPreviewW, stageHeight);
  const rawOverlayW = observedPreviewW || stageWidth;
  const overlayStageWidth = p.isCommentsDrawerOpen ? Math.min(rawOverlayW, Math.max(MIN_OVERLAY_WIDTH_PX, stageWidth - COMMENTS_DRAWER_OFFSET_PX)) : rawOverlayW;
  const zoomMode = props.zoomMode ?? "fit";
  const isSlideLens = props.structureLens === "slide-cms";
  const compareLen = lifecycle?.compareShowcaseEntries?.length ?? 0;
  const hasShowcaseTarget = Boolean(lifecycle?.activeShowcaseEntry) || compareLen >= 2;
  const showShowcase = !props.isInlineCodeOpen && hasShowcaseTarget;
  const justifyStart = isSlideLens && !showShowcase;
  return (
    <div ref={viewportRef} className={isSlideLens ? "deck-zoom-viewport" : undefined} style={{ position: "relative", flex: 1, overflow: "auto", padding: "14px", backgroundColor: "var(--bg-subtle)", display: "flex", gap: "12px", justifyContent: justifyStart ? "flex-start" : "center", alignItems: justifyStart ? "flex-start" : "stretch" }}>
      <ViewportPrimarySurface
        p={p}
        lifecycle={lifecycle}
        showShowcase={showShowcase}
        isSlideLens={isSlideLens}
        zoomMode={zoomMode}
        previewCanvasRef={previewCanvasRef}
        overlayStageWidth={overlayStageWidth}
        overlayStageHeight={observedPreviewH || stageHeight}
      />
      {p.isCommentsDrawerOpen && !props.isInlineCodeOpen && !showShowcase && (
        <CommentsDrawerAside
          nodeId={props.selectedNodeId || props.activeSlide.id}
          actions={p.actions}
          overlayMode={stageWidth > 0 && stageWidth < OVERLAY_BREAKPOINT_PX}
          highlightedCommentId={p.highlightedCommentId}
          highlightedShortId={p.highlightedShortId}
          onClose={() => p.setIsCommentsDrawerOpen(false)}
        />
      )}
    </div>
  );
};
