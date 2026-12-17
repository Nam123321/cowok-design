// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04
import type React from "react";
import { useMemo } from "react";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import type { CanvasTabItem } from "./companionCanvasTypes";
import type { ScreenPreviewData, SlidePhaseItem } from "./companion-canvas-data";
import type { HtmlToolbarCmsActions } from "./HtmlPreviewCmsActions";
import type { CmsStageRecoveryProps } from "./CmsStageRecoveryPopup";
import type { GenerateDeckResponse } from "../../../lib/validations/deck-generation";
import type { IframeToHostDeckMessage, WordingSlotDto } from "../../../lib/validations/presentation";
import type { ElementRectBox, useSandboxedIframeBridge } from "../hooks/useSandboxedIframeBridge";
import type { PostPatchByFfIdFn } from "../hooks/useCmsSlideEditorController";
import type { FixtureVariant, ViewportPreset } from "../../../lib/validations/screen-fixture";

export const INVALID_HTML_MSG_MAP: Record<"empty" | "too_large" | "invalid_html", { key: string; fallback: string }> = {
  empty: { key: "canvas.invalidHtmlEmpty", fallback: "HTML cannot be empty." },
  too_large: { key: "canvas.invalidHtmlTooLarge", fallback: "HTML payload exceeds 1 MB limit." },
  invalid_html: { key: "canvas.invalidHtmlFormat", fallback: "Please enter valid HTML markup before applying." },
};

export interface CompanionLiveHtmlRightPaneProps {
  projectId?: string;
  sessionId?: string;
  projectTitle?: string;
  activePortalKey?: string;
  nodes?: import("../store/flow-workbench-types").WorkbenchNode[];
  transitions?: import("../store/flow-workbench-types").WorkbenchTransition[];
  onDeckGenerated?: (response: GenerateDeckResponse) => void;
  onSyncToMainChat?: (summaryText: string) => void;
  onEmbedIntoActiveSlide?: (htmlSnippet: string, title: string) => void;
  activeTab: CanvasTabItem;
  structureLens: "userflow" | "slide-cms";
  selectedNodeId?: string | null;
  selectedNodeKey?: string | null;
  selectedNodeType?: string;
  activeSlide: SlidePhaseItem;
  activeScreenData: ScreenPreviewData;
  activeSubState?: FixtureVariant;
  onSelectSubState?: (variant: FixtureVariant) => void;
  pointerMode: "interact" | "click-dom" | "drag-box";
  onSetPointerMode: (mode: "interact" | "click-dom" | "drag-box") => void;
  isInlineCodeOpen: boolean;
  dirtyBuffer?: boolean;
  showDirtyGuardPrompt?: boolean;
  onToggleInlineCode: () => void;
  onConfirmDiscardDirty?: () => void;
  onCancelCloseEditor?: () => void;
  inlineCodeText: string;
  onChangeInlineCode: (val: string) => void;
  viewportPreset: ViewportPreset | "desktop" | "tablet" | "mobile";
  onSetViewportPreset: (vp: ViewportPreset) => void;
  aspectRatio: "auto" | "16-9" | "16-10";
  onSetAspectRatio: (ar: "auto" | "16-9" | "16-10") => void;
  zoomMode?: "fit" | "pan-100";
  onSetZoomMode?: (mode: "fit" | "pan-100") => void;
  previewZoom?: number | "fit";
  onSetPreviewZoom?: (next: number | "fit") => void;
  onZoomInPreview?: () => void;
  onZoomOutPreview?: () => void;
  onResetPreviewZoom?: () => void;
  fitScaleRef?: React.MutableRefObject<number>;
  isPresenting: boolean;
  onTogglePresenting: () => void;
  isLeftStructureHidden: boolean;
  onToggleLeftStructureHidden: () => void;
  highlightedRegionId: string;
  onRegionClick: (regionId: string, label: string) => void;
  onQuoteText?: (text: string) => void;
  customRawHtml?: string;
  onApplyHtml?: (html: string) => void | string | null | Promise<void | string | null>;
  onHoverCta?: (ffId: string, hovered: boolean) => void;
  isSampleDataOpen?: boolean;
  onToggleSampleData?: () => void;
  isWalkthroughActive?: boolean;
  onToggleWalkthrough?: () => void;
  walkthroughViewMode?: "dual" | "full";
  onSetWalkthroughViewMode?: (mode: "dual" | "full") => void;
  walkthroughStepLabel?: string;
  walkthroughAutoPlay?: boolean;
  onToggleWalkthroughAutoPlay?: () => void;
  onWalkthroughPrev?: () => void;
  onWalkthroughNext?: () => void;
  onExitWalkthrough?: () => void;
  deckAutoPlay?: boolean;
  onToggleDeckAutoPlay?: () => void;
  onDeckPrev?: () => void;
  onDeckNext?: () => void;
  onExitPresent?: () => void;
  slidesCount?: number;
  activeSlideIndex?: number;
  snapshotsCount?: number;
  onOpenVersionHistory?: () => void;
  onOpenBlueprint?: () => void;
  hasActiveCapsule?: boolean;
  onOpenExportSection?: (section: ExportInitialSection) => void;
  versionMenuNode?: React.ReactNode;
  isReadOnly?: boolean;
  onRegisterDeckKeyNav?: (fn: ((dir: "prev" | "next" | "goto", targetIndex?: number) => void) | null) => void;
  onChangeSlideIndex?: (index: number) => void;
  onRegisterPatchByFfId?: (fn: PostPatchByFfIdFn | null) => void;
  onDeckTelemetryEvent?: (msg: IframeToHostDeckMessage) => void;
  pinnedSlideIds?: string[];
  overflowAlertPx?: number;
  cmsActions?: HtmlToolbarCmsActions;
  cmsRecovery?: CmsStageRecoveryProps;
  cmsSlots?: WordingSlotDto[];
  cmsSyncState?: string;
  onCmsInlineFieldEdit?: (ffId: string, nextValue: string, previousValue: string) => void;
  onCmsComposingChange?: (composing: boolean) => void;
  onOpenRegionCmsEdit?: (coveredFfIds: string[]) => void;
  onLinkToDag?: () => void;
  isLeftDagFocused?: boolean;
  onRegisterRender2DChart?: (fn: ReturnType<typeof useSandboxedIframeBridge>["postRender2DChart"] | null) => void;
  floatingCopilotNode?: React.ReactNode;
  copilotToastNode?: React.ReactNode;
  isPresenterActive?: boolean;
  onOpenPresenter?: () => void;
  blackoutMode?: "none" | "black" | "white";
  onRegisterDeckBlackout?: (fn: ((mode: "none" | "black" | "white") => void) | null) => void;
  presenterToastNode?: React.ReactNode;
  stageSkin?: "sketch-paper" | "brand-color";
  sketchPolishBarNode?: React.ReactNode;
  onRegisterStageSkinSwap?: (fn: ((skin: "sketch-paper" | "brand-color", cssVars?: Record<string, string>) => void) | null) => void;
  onRegisterStageApplyHtml?: (fn: ((html: string) => void) | null) => void;
  onElementRectsChange?: (rects: Record<string, ElementRectBox>) => void;
  onNavigateScreen?: (screenId: string) => void;
}

export function useLocalizedSubStateLabels(t: (key: string, fallback: string) => string) {
  return useMemo(
    () => ({
      loadingTitle: t("canvas.substateLoadingTitle", "Synchronizing screen state..."),
      loadingBody: t("canvas.substateLoadingBody", "Loading live fixture data from Rust SQLite WAL."),
      emptyTitle: t("canvas.substateEmptyTitle", "No data available (0 Records)"),
      emptyBody: t("canvas.substateEmptyBody", "Create a record or inject sample fixtures to preview this screen."),
      errorTitle: t("canvas.substateErrorTitle", "Validation error (422 Unprocessable)"),
      errorBody: t("canvas.substateErrorBody", "ERR_INSUFFICIENT_QUORUM: Additional signature or constraint check required."),
    }),
    [t]
  );
}
