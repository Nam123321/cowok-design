// @story 04.1, 04.5, 05.1, 05.3, 06.1
// @implements AC-01, AC-02, AC-03, AC-06 (Toolbar Left, Center & Right Cluster Sub-Components)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { normalizeViewportPreset } from "../../../lib/validations/screen-fixture";
import { resolveStageMode, STAGE_CAPABILITY_BY_MODE } from "../utils/stage-capability";
import { SlideAspectAndZoomControls, SlideDeckCsvMenuItem, ViewportSwitcherControl } from "./HtmlPreviewSlideControls";
import { HtmlPreviewCmsActions, type CmsToolbarDensity } from "./HtmlPreviewCmsActions";
import { LiveStateChipsStrip, OverflowActionsDropdown, SubStateSwitcher, TOOLBAR_BTN_BASE, TOOLBAR_ICON_BTN_BASE } from "./HtmlPreviewToolbarControls";
import { StageMicroActionsCluster } from "./HtmlPreviewMicroActions";
import { Live3dSplitPillControl } from "./HtmlPreviewLive3dControl";
import type { HtmlPreviewToolbarProps } from "./HtmlPreviewToolbar";

const ICON_SIZE_SM = 12;
const ICON_SIZE_MD = 13;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_BOLD = 700;
const BADGE_OFFSET_PX = "-4px";
const BADGE_FONT_PX = "8.5px";

const BADGE_DOT_BASE: React.CSSProperties = {
  position: "absolute", top: BADGE_OFFSET_PX, right: BADGE_OFFSET_PX, minWidth: "13px", height: "13px",
  padding: "0 3px", borderRadius: "var(--radius-pill)", fontSize: BADGE_FONT_PX, fontWeight: WEIGHT_BOLD,
  display: "inline-flex", alignItems: "center", justifyContent: "center",
};

function getUnifiedPlaybackConfig(p: HtmlPreviewToolbarProps, t: (k: string, d?: string) => string) {
  const isSlideLens = p.structureLens === "slide-cms";
  const isPlaybackActive = isSlideLens ? p.isPresenting : Boolean(p.isWalkthroughActive);
  const label = isSlideLens && p.isPresenting ? t("presentation.exitPresent", "Thoát") : t("canvas.walkthroughLabel", "Walkthrough");
  let title: string;
  if (isSlideLens) {
    title = t("presentation.presentDeckTooltip", "Trình chiếu toàn màn hình (Nhấn Esc để thoát)");
  } else if (p.isWalkthroughActive) {
    title = t("canvas.stopWalkthrough", "Thoát Walkthrough");
  } else {
    title = t("canvas.startWalkthroughTooltip", "Walkthrough: Chạy kịch bản kết nối DAG & thiết kế (Dual Screen / Toàn bộ thiết kế)");
  }
  return { isSlideLens, isPlaybackActive, label, title, onClick: isSlideLens ? p.onTogglePresenting : p.onToggleWalkthrough };
}

const OpenPresenterButton: React.FC<{
  isSlideLens: boolean;
  isPresenterActive?: boolean;
  isCompactLabels?: boolean;
  onOpenPresenter?: () => void;
}> = ({ isSlideLens, isPresenterActive, isCompactLabels, onOpenPresenter }) => {
  const { t } = useTranslation();
  if (!isSlideLens || !onOpenPresenter) return null;
  const btnPadding = isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding;
  return (
    <button
      type="button" data-testid="btn-open-presenter" aria-pressed={Boolean(isPresenterActive)}
      aria-label={t("presentation.presenter.openButton", "Presenter")} onClick={onOpenPresenter}
      title={t("presentation.presenter.openButtonTooltip", "Mở chế độ Trình chiếu 2 màn hình — chỉ dùng cho Presentation Deck (BroadcastChannel / Chia đôi nội tuyến)")}
      style={{
        ...TOOLBAR_BTN_BASE, padding: btnPadding, fontWeight: WEIGHT_SEMIBOLD,
        backgroundColor: isPresenterActive ? "var(--bg-selected)" : "var(--bg-workspace)",
        border: isPresenterActive ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        color: isPresenterActive ? "var(--action-primary)" : "var(--text-primary)",
      }}
    >
      <BrandIcon name="monitor" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{t("presentation.presenter.openButton", "Presenter")}</span>}
    </button>
  );
};

const WalkthroughPlaybackButton: React.FC<{ p: HtmlPreviewToolbarProps; isCompactLabels?: boolean }> = ({ p, isCompactLabels }) => {
  const { t } = useTranslation();
  const playback = getUnifiedPlaybackConfig(p, t);
  if (!p.onToggleWalkthrough && !playback.isSlideLens) return null;
  const playbackBg = playback.isPlaybackActive ? (playback.isSlideLens ? "var(--agent-accent)" : "var(--action-primary)") : "var(--bg-workspace)";
  return (
    <button
      type="button" data-testid="walkthrough-playback-btn" data-deck-present-trigger={playback.isSlideLens ? "true" : undefined}
      aria-pressed={playback.isPlaybackActive} aria-label={playback.label} onClick={playback.onClick} title={playback.title}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding,
        backgroundColor: playbackBg, border: "1px solid var(--border-default)",
        color: playback.isPlaybackActive ? "var(--action-primary-fg)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD,
      }}
    >
      <BrandIcon name={playback.isPlaybackActive ? (playback.isSlideLens ? "minimize" : "pause") : "play"} size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{playback.label}</span>}
    </button>
  );
};

const Live3dInspectToggleBtn: React.FC<{ inspectActive: boolean; isCompactLabels: boolean; onToggle: () => void }> = ({
  inspectActive, isCompactLabels, onToggle,
}) => {
  const { t } = useTranslation();
  return (
    <button
      type="button" data-testid="live-3d-inspect-toggle-btn" aria-pressed={inspectActive}
      title={t("canvas.live3d.inspectTooltip", "Click any rendered element to inspect its React component and source file")}
      onClick={onToggle}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding, fontWeight: WEIGHT_SEMIBOLD,
        backgroundColor: inspectActive ? "var(--action-primary)" : "var(--bg-workspace)",
        border: inspectActive ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        color: inspectActive ? "var(--action-primary-fg)" : "var(--text-primary)",
      }}
    >
      <BrandIcon name="crosshair" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{t("canvas.live3d.inspectBtn", "Soi Component")}</span>}
    </button>
  );
};

export const StageLeftModeButton: React.FC<{ p: HtmlPreviewToolbarProps; isCompactLabels: boolean }> = ({ p, isCompactLabels }) => {
  const { t } = useTranslation();
  const live3d = p.live3dControls;
  if (live3d?.isActive && live3d.onToggleInspect) {
    return <Live3dInspectToggleBtn inspectActive={Boolean(live3d.inspectMode)} isCompactLabels={isCompactLabels} onToggle={live3d.onToggleInspect} />;
  }
  const isSelecting = p.pointerMode !== "interact";
  const label = isSelecting ? t("canvas.modeSelectRegion", "Chọn vùng") : t("canvas.modeInteractShort", "Tương tác");
  return (
    <button
      type="button" data-testid="pointer-mode-toggle" aria-pressed={isSelecting} aria-label={label}
      onClick={() => p.onSetPointerMode(isSelecting ? "interact" : "click-dom")}
      title={t("canvas.modeToggleTooltip", "Tương tác ↔ Chọn vùng: nhấn để click phần tử hoặc kéo vùng (>=16x16px) vào bình luận/chat (Phím tắt C)")}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding,
        backgroundColor: isSelecting ? "var(--action-primary)" : "var(--bg-workspace)", border: "1px solid var(--border-default)",
        color: isSelecting ? "var(--action-primary-fg)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD,
      }}
    >
      <BrandIcon name={isSelecting ? "crosshair" : "cursor-click"} size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{label}</span>}
    </button>
  );
};

const AppShellModeToggleBtn: React.FC<{ enabled: boolean; isCompactLabels: boolean; onToggle: () => void }> = ({ enabled, isCompactLabels, onToggle }) => {
  const { t } = useTranslation();
  const label = enabled ? t("canvas.appShellFrameLabel", "Khung App") : t("canvas.appShellPageOnlyLabel", "Chỉ trang");
  const title = enabled
    ? t("canvas.appShellFrameTooltip", "Đang xem trong khung App Shell dùng chung (Click để chuyển sang Chỉ trang này)")
    : t("canvas.appShellPageOnlyTooltip", "Đang xem tách riêng trang (Click để bọc lại trong khung App Shell)");
  return (
    <button
      type="button" data-testid="toggle-app-shell-btn" aria-pressed={enabled} aria-label={label} title={title} onClick={onToggle}
      style={{
        ...TOOLBAR_BTN_BASE, padding: isCompactLabels ? "0 5px" : "0 7px", fontWeight: WEIGHT_SEMIBOLD,
        border: enabled ? "1px solid var(--human-accent)" : "1px solid var(--border-default)",
        backgroundColor: enabled ? "var(--bg-selected)" : "var(--bg-workspace)",
        color: enabled ? "var(--human-accent)" : "var(--text-secondary)",
      }}
    >
      <BrandIcon name="layout" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {!isCompactLabels && <span>{label}</span>}
    </button>
  );
};

const MIN_HTML_ZOOM = 0.25;
const MAX_HTML_ZOOM = 2.0;
const ZOOM_PCT_SCALE = 100;

export const HtmlPreviewZoomControls: React.FC<{
  previewZoom?: number | "fit";
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
}> = ({ previewZoom = "fit", onZoomIn, onZoomOut, onResetZoom }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (!onZoomIn && !onZoomOut) return null;
  const isFit = previewZoom === "fit";
  const pctLabel = isFit
    ? t("canvas.zoomFitShort", "Vừa")
    : `${formatNumber(Math.round(previewZoom * ZOOM_PCT_SCALE))}%`;
  const atMin = typeof previewZoom === "number" && previewZoom <= MIN_HTML_ZOOM + 0.001;
  const atMax = typeof previewZoom === "number" && previewZoom >= MAX_HTML_ZOOM - 0.001;
  return (
    <div
      data-testid="html-preview-zoom-controls"
      style={{
        display: "inline-flex", alignItems: "center", height: "24px", borderRadius: "var(--radius-xs)",
        border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", overflow: "hidden", flexShrink: 0,
      }}
    >
      <button
        type="button" data-testid="html-preview-zoom-out" disabled={atMin} onClick={onZoomOut}
        title={t("canvas.zoomOutTooltip", "Thu nhỏ khung xem trước (25%–200%)")}
        aria-label={t("canvas.zoomOutTooltip", "Thu nhỏ khung xem trước (25%–200%)")}
        style={{ width: "22px", height: "100%", border: "none", background: "transparent", color: atMin ? "var(--text-muted)" : "var(--text-primary)", cursor: atMin ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0 }}
      >
        <BrandIcon name="zoom-out" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      </button>
      <button
        type="button" data-testid="html-preview-zoom-reset" onClick={onResetZoom}
        title={t("canvas.zoomResetTooltip", "Chuyển giữa Vừa khung và 100%")}
        aria-label={t("canvas.zoomResetTooltip", "Chuyển giữa Vừa khung và 100%")}
        style={{ height: "100%", padding: "0 6px", border: "none", borderLeft: "1px solid var(--border-subtle)", borderRight: "1px solid var(--border-subtle)", background: "transparent", color: isFit ? "var(--text-secondary)" : "var(--action-primary)", fontSize: "10.5px", fontWeight: WEIGHT_SEMIBOLD, fontFamily: "var(--font-mono)", cursor: "pointer", whiteSpace: "nowrap" }}
      >
        {pctLabel}
      </button>
      <button
        type="button" data-testid="html-preview-zoom-in" disabled={atMax} onClick={onZoomIn}
        title={t("canvas.zoomInTooltip", "Phóng to khung xem trước (25%–200%)")}
        aria-label={t("canvas.zoomInTooltip", "Phóng to khung xem trước (25%–200%)")}
        style={{ width: "22px", height: "100%", border: "none", background: "transparent", color: atMax ? "var(--text-muted)" : "var(--text-primary)", cursor: atMax ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0 }}
      >
        <BrandIcon name="zoom-in" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      </button>
    </div>
  );
};

export const StageCenterZoneControls: React.FC<{
  p: HtmlPreviewToolbarProps;
  isCompactLabels: boolean;
  isIconOnlyViewport?: boolean;
}> = ({ p, isCompactLabels, isIconOnlyViewport = false }) => {
  const stageMode = resolveStageMode(p.structureLens);
  const capability = STAGE_CAPABILITY_BY_MODE[stageMode];
  const activePreset = normalizeViewportPreset(p.viewportPreset);

  if (stageMode === "presentation" && capability.showSlideAspectAndZoom) {
    return (
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, maxWidth: "100%", flexShrink: 0 }}>
        <SlideAspectAndZoomControls aspectRatio={p.aspectRatio} zoomMode={p.zoomMode} isCompact={isCompactLabels} projectId={p.projectId} onSetAspectRatio={p.onSetAspectRatio} onSetZoomMode={p.onSetZoomMode} />
        {p.live3dControls && <Live3dSplitPillControl controls={p.live3dControls} isCompactLabels={isCompactLabels} />}
      </div>
    );
  }
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, flexShrink: 0 }}>
      {capability.showViewportPresets && <ViewportSwitcherControl activePreset={activePreset} isReadOnly={p.isReadOnly} isCompact isIconOnly={isIconOnlyViewport} onSetViewportPreset={p.onSetViewportPreset} />}
      <HtmlPreviewZoomControls previewZoom={p.previewZoom} onZoomIn={p.onZoomInPreview} onZoomOut={p.onZoomOutPreview} onResetZoom={p.onResetPreviewZoom} />
      <SubStateSwitcher activeSubState={p.activeSubState} availableVariants={p.availableSubStates} isReadOnly={p.isReadOnly} isCompact onSelectSubState={p.onSelectSubState} />
      {p.onToggleAppShell && <AppShellModeToggleBtn enabled={Boolean(p.isAppShellEnabled)} isCompactLabels={isCompactLabels} onToggle={p.onToggleAppShell} />}
      <LiveStateChipsStrip chips={p.liveStateChips} isReadOnly={p.isReadOnly} onActivateChip={p.onActivateLiveState} />
      {p.live3dControls && <Live3dSplitPillControl controls={p.live3dControls} isCompactLabels={isCompactLabels} />}
    </div>
  );
};

const CommentsDrawerButton: React.FC<{ isOpen: boolean; commentCount: number; onToggle: () => void }> = ({ isOpen, commentCount, onToggle }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const title = `${t("comments.drawerTitle", "Bình luận ghim trên phần tử")} (${formatNumber(commentCount)})`;
  return (
    <button
      type="button" data-testid="toggle-comments-drawer-btn" aria-pressed={isOpen} onClick={onToggle} title={title} aria-label={title}
      style={{
        ...TOOLBAR_ICON_BTN_BASE,
        border: isOpen ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        backgroundColor: isOpen ? "var(--bg-selected)" : "var(--bg-workspace)",
        color: isOpen ? "var(--action-primary)" : "var(--text-secondary)",
      }}
    >
      <BrandIcon name="message-square" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      {commentCount > 0 && <span style={{ ...BADGE_DOT_BASE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)" }}>{formatNumber(commentCount)}</span>}
    </button>
  );
};

const LiveCompareStatusButton: React.FC<{
  isReadOnly?: boolean;
  isHoldingOriginal: boolean;
  onToggle: () => void;
}> = ({ isReadOnly, isHoldingOriginal, onToggle }) => {
  const { t } = useTranslation();
  const label = isHoldingOriginal ? t("canvas.liveCompareOriginalHold", "Original") : t("canvas.liveCompareSplitActive", "Split");
  return (
    <button
      type="button" data-testid="toolbar-live-compare-btn" aria-pressed disabled={isReadOnly} onClick={onToggle}
      title={t("canvas.liveCompareBtn", "So sánh")}
      style={{
        ...TOOLBAR_BTN_BASE, padding: "0 6px", border: "1px solid var(--action-primary)",
        backgroundColor: isHoldingOriginal ? "var(--bg-elevated)" : "var(--bg-selected)",
        color: "var(--action-primary)", fontWeight: WEIGHT_SEMIBOLD,
      }}
    >
      <BrandIcon name="layers" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
      <span>{label}</span>
    </button>
  );
};

const ExpandHtmlPaneButton: React.FC<{ isHidden: boolean; onToggle: () => void }> = ({ isHidden, onToggle }) => {
  const { t } = useTranslation();
  const title = isHidden ? t("canvas.restoreSplitView", "Thu gọn về chế độ Chia đôi") : t("canvas.expandHtmlPane", "Mở rộng khung thiết kế");
  return (
    <button
      type="button" data-testid="toggle-expand-html-btn" onClick={onToggle} title={title} aria-label={title}
      style={{
        ...TOOLBAR_ICON_BTN_BASE, width: "26px", border: "1px solid var(--border-default)",
        backgroundColor: isHidden ? "var(--bg-selected)" : "var(--bg-workspace)",
        color: isHidden ? "var(--text-primary)" : "var(--text-secondary)",
      }}
    >
      <BrandIcon name={isHidden ? "minimize" : "maximize"} size={ICON_SIZE_MD} strokeWidth={ICON_STROKE} color="currentColor" />
    </button>
  );
};

export const StageBarRightCluster: React.FC<{
  p: HtmlPreviewToolbarProps;
  isUltraNarrow: boolean;
  cmsDensity: CmsToolbarDensity;
  effectiveLiveCompareSplit: boolean;
  effectiveComparingOriginal: boolean;
  onToggleLiveCompare: () => void;
  onOpenSlideDeckGenerator: () => void;
}> = ({ p, isUltraNarrow, cmsDensity, effectiveLiveCompareSplit, effectiveComparingOriginal, onToggleLiveCompare, onOpenSlideDeckGenerator }) => {
  const isSlideLens = p.structureLens === "slide-cms";
  const hasProject = Boolean(p.projectId?.trim());
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "nowrap", flexShrink: 0 }}>
      <StageMicroActionsCluster projectId={p.projectId} isCompactLabels={isUltraNarrow} />
      <WalkthroughPlaybackButton p={p} isCompactLabels={isUltraNarrow} />
      <OpenPresenterButton isSlideLens={isSlideLens} isPresenterActive={p.isPresenterActive} isCompactLabels={isUltraNarrow} onOpenPresenter={p.onOpenPresenter} />
      {(effectiveLiveCompareSplit || effectiveComparingOriginal) && (
        <LiveCompareStatusButton isReadOnly={p.isReadOnly} isHoldingOriginal={effectiveComparingOriginal} onToggle={onToggleLiveCompare} />
      )}
      {p.onToggleCommentsDrawer && (
        <CommentsDrawerButton isOpen={Boolean(p.isCommentsDrawerOpen)} commentCount={p.commentCount ?? 0} onToggle={p.onToggleCommentsDrawer} />
      )}
      {p.cmsActions && <HtmlPreviewCmsActions actions={p.cmsActions} density={cmsDensity} />}
      <OverflowActionsDropdown
        isInlineCodeOpen={p.isInlineCodeOpen} dirtyBuffer={p.dirtyBuffer} isSampleDataOpen={p.isSampleDataOpen}
        isLiveCompareSplit={effectiveLiveCompareSplit} isComparingOriginal={effectiveComparingOriginal}
        isReducedMotionEmulated={p.isReducedMotionEmulated}
        snapshotsCount={p.snapshotsCount} isReadOnly={p.isReadOnly}
        onToggleInlineCode={p.onToggleInlineCode} onToggleSampleData={p.onToggleSampleData} onToggleLiveCompare={onToggleLiveCompare}
        onToggleReducedMotion={p.onToggleReducedMotion}
        onOpenVersionHistory={p.onOpenVersionHistory} onOpenExportSection={p.onOpenExportSection}
        onOpenBlueprint={p.onOpenBlueprint} hasActiveCapsule={p.hasActiveCapsule}
        slideCsvMenuNode={isSlideLens ? <SlideDeckCsvMenuItem hasProject={hasProject} onOpen={onOpenSlideDeckGenerator} onCloseMenu={() => undefined} /> : undefined}
      />
      <ExpandHtmlPaneButton isHidden={p.isLeftStructureHidden} onToggle={p.onToggleLeftStructureHidden} />
    </div>
  );
};
