// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04
import React from "react";
import { WalkthroughFloatingBar } from "./WalkthroughFloatingBar";
import { useTranslation } from "../../../hooks/useTranslation";
import { useFormatter } from "../../../hooks/useFormatter";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { ElementCommentThread } from "../../../components/comments/ElementCommentThread";
import type { usePreviewPaneActions } from "../hooks/usePreviewPaneActions";
import { buildSlideWalkthroughLabel, resolveStageMode, STAGE_CAPABILITY_BY_MODE } from "../utils/stage-capability";
import type { CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";

const ICON_CLOSE_SIZE = 11;
const ICON_STROKE_WIDTH = 1.85;
const DRAWER_Z_INDEX = 24;
const DRAWER_FONT_WEIGHT = 600;

const COMMENTS_DRAWER_BASE: React.CSSProperties = {
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  padding: "12px",
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const COMMENTS_DRAWER_OVERLAY_STYLE: React.CSSProperties = {
  ...COMMENTS_DRAWER_BASE,
  position: "absolute",
  top: "10px",
  right: "10px",
  bottom: "10px",
  width: "min(280px, calc(100% - 20px))",
  zIndex: DRAWER_Z_INDEX,
  boxShadow: "var(--shadow-lg)",
};

const COMMENTS_DRAWER_SIDE_STYLE: React.CSSProperties = { ...COMMENTS_DRAWER_BASE, width: "280px", flexShrink: 0 };

export const CommentsDrawerAside: React.FC<{
  nodeId: string;
  actions: ReturnType<typeof usePreviewPaneActions>;
  overlayMode?: boolean;
  highlightedCommentId?: string | null;
  highlightedShortId?: string | null;
  onClose?: () => void;
}> = ({ nodeId, actions, overlayMode = false, highlightedCommentId, highlightedShortId, onClose }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <aside data-testid="comments-right-drawer" style={overlayMode ? COMMENTS_DRAWER_OVERLAY_STYLE : COMMENTS_DRAWER_SIDE_STYLE}>
      {onClose && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
          <span style={{ fontSize: "11px", fontWeight: DRAWER_FONT_WEIGHT, color: "var(--text-primary)" }}>{t("spatial.commentsDrawerTitle", "Pinned Comments")} ({formatNumber(actions.comments.length)})</span>
          <button type="button" className="ff-spatial-pill-close" data-testid="comments-drawer-close-btn" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ width: "22px", height: "22px" }}><BrandIcon name="close" size={ICON_CLOSE_SIZE} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
        </div>
      )}
      <ElementCommentThread
        nodeId={nodeId} comments={actions.comments} prefillFfId={actions.prefillFfId}
        collapsedCommentIds={actions.collapsedCommentIds} staleToastMessage={actions.staleToastMessage}
        highlightedCommentId={highlightedCommentId} highlightedShortId={highlightedShortId}
        toastTone={actions.toastTone} onDismissStaleToast={() => actions.setStaleToastMessage(null)}
        onAddComment={(c, ffId) => actions.handleAddComment(c, ffId)}
        onResolveComment={(id) => { actions.handleResolveComment(id).catch(() => undefined); }}
        onReanchorComment={(id) => { actions.handleReanchorComment(id).catch(() => undefined); }}
      />
    </aside>
  );
};

function buildWalkthroughBarProps(
  props: CompanionLiveHtmlRightPaneProps,
  nodeBadgeKey: string,
  formatNumber: (v: number) => string
) {
  const stageMode = resolveStageMode(props.structureLens);
  const isPresentation = stageMode === "presentation" && Boolean(props.isPresenting);
  const showBar = Boolean(props.isWalkthroughActive || isPresentation);
  const slideBadgeId = props.activeSlide?.code?.split("•")[0]?.trim() || props.activeSlide?.id;
  const presentationLabel = buildSlideWalkthroughLabel({
    slideId: slideBadgeId,
    activeIndex: props.activeSlideIndex ?? 0,
    totalSlides: props.slidesCount ?? 1,
    formatNumber,
  });
  return {
    showBar,
    stepLabel: isPresentation ? presentationLabel : (props.walkthroughStepLabel || nodeBadgeKey),
    autoPlay: isPresentation ? props.deckAutoPlay : props.walkthroughAutoPlay,
    showViewModeToggle: STAGE_CAPABILITY_BY_MODE[stageMode].showDualScreenToggle,
    onPrev: isPresentation ? props.onDeckPrev : props.onWalkthroughPrev,
    onToggleAuto: isPresentation ? props.onToggleDeckAutoPlay : props.onToggleWalkthroughAutoPlay,
    onNext: isPresentation ? props.onDeckNext : props.onWalkthroughNext,
    onExit: isPresentation ? (props.onExitPresent ?? props.onTogglePresenting) : props.onExitWalkthrough,
  };
}

export const StageOverflowAndWalkthroughOverlay: React.FC<{
  props: CompanionLiveHtmlRightPaneProps;
  nodeBadgeKey: string;
  locale: string;
  t: (k: string, d: string) => string;
}> = ({ props, nodeBadgeKey, locale, t }) => {
  const { formatNumber } = useFormatter({ locale });
  const bar = buildWalkthroughBarProps(props, nodeBadgeKey, formatNumber);
  return (
    <>
      {typeof props.overflowAlertPx === "number" && props.overflowAlertPx > 0 && (
        <div data-testid="stage-e3-overflow-guide" className="ff-stage-e3-overflow-guide">
          {`${t("presentation.cms.e3Overflow", "Tràn khung 16:9 (E3)")}: +${formatNumber(props.overflowAlertPx)}px`}
        </div>
      )}
      {bar.showBar && (
        <WalkthroughFloatingBar
          stepLabel={bar.stepLabel} autoPlay={bar.autoPlay} viewMode={props.walkthroughViewMode}
          showViewModeToggle={bar.showViewModeToggle} onPrev={bar.onPrev} onToggleAuto={bar.onToggleAuto}
          onNext={bar.onNext} onSetViewMode={props.onSetWalkthroughViewMode} onExit={bar.onExit}
        />
      )}
    </>
  );
};
