// @story 04.1, 04.5, 05.1, 05.3, 06.1
// @implements AC-01, AC-02, AC-03, AC-06 (2-Row Responsive Toolbar: Primary Actions + Capability-Gated Utility Strip)
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import type { FixtureVariant, ViewportPreset } from "../../../lib/validations/screen-fixture";
import type { GenerateDeckResponse } from "../../../lib/validations/deck-generation";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import { SlideDeckCsvModalHost } from "./HtmlPreviewSlideControls";
import { resolveCmsToolbarDensity, type HtmlToolbarCmsActions } from "./HtmlPreviewCmsActions";
import type { Live3dControlsConfig } from "./HtmlPreviewLive3dControl";
import { StageBarRightCluster, StageCenterZoneControls, StageLeftModeButton } from "./HtmlPreviewToolbarClusters";
import type { DensityScalePreset } from "../../../lib/validations/material-vault";
import type { LiveStageStateChip } from "../utils/sandbox-bridge-protocol";

type ToolbarViewportPreset = ViewportPreset | "desktop" | "tablet" | "mobile";

// Priority 1: expand 4-state SubStateSwitcher (DEFAULT | LOADING | EMPTY | ERROR) first before other button labels.
const SUBSTATE_INLINE_BREAKPOINT_PX = 620;
// Priority 2: expand secondary text labels (Interact, Desktop, App Frame, Brainstorm, Lock Shell, Components, Walkthrough)
// only after the 4 inline sub-state buttons already fit with comfortable breathing room.
const SECONDARY_LABELS_BREAKPOINT_PX = 1040;

const ROW_STYLE: React.CSSProperties = {
  minHeight: "34px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "6px",
  flexWrap: "nowrap",
  overflowX: "auto",
  scrollbarWidth: "none",
};

export interface HtmlPreviewToolbarProps {
  projectId?: string;
  onDeckGenerated?: (response: GenerateDeckResponse) => void;
  onSyncToMainChat?: (summaryText: string) => void;
  onEmbedIntoActiveSlide?: (htmlSnippet: string, title: string) => void;
  structureLens?: "userflow" | "slide-cms";
  pointerMode: "interact" | "click-dom" | "drag-box";
  onSetPointerMode: (mode: "interact" | "click-dom" | "drag-box") => void;
  activeSubState?: FixtureVariant;
  availableSubStates?: FixtureVariant[];
  onSelectSubState?: (variant: FixtureVariant) => void;
  isAppShellEnabled?: boolean;
  onToggleAppShell?: () => void;
  isInlineCodeOpen: boolean;
  dirtyBuffer?: boolean;
  onToggleInlineCode: () => void;
  viewportPreset: ToolbarViewportPreset;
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
  isPresenting: boolean;
  onTogglePresenting: () => void;
  isLeftStructureHidden: boolean;
  onToggleLeftStructureHidden: () => void;
  isCommentsDrawerOpen?: boolean;
  commentCount?: number;
  onToggleCommentsDrawer?: () => void;
  isSampleDataOpen?: boolean;
  onToggleSampleData?: () => void;
  isWalkthroughActive?: boolean;
  onToggleWalkthrough?: () => void;
  snapshotsCount?: number;
  onOpenVersionHistory?: () => void;
  onOpenBlueprint?: () => void;
  hasActiveCapsule?: boolean;
  onOpenExportSection?: (section: ExportInitialSection) => void;
  isReadOnly?: boolean;
  cmsActions?: HtmlToolbarCmsActions;
  isPresenterActive?: boolean;
  onOpenPresenter?: () => void;
  liveStateChips?: LiveStageStateChip[];
  onActivateLiveState?: (chip: LiveStageStateChip) => void;
  densityScale?: DensityScalePreset;
  onSelectDensityScale?: (scale: DensityScalePreset) => void;
  isLiveCompareSplit?: boolean;
  isComparingOriginal?: boolean;
  onToggleLiveCompare?: () => void;
  onSetComparingOriginal?: (holding: boolean) => void;
  isReducedMotionEmulated?: boolean;
  onToggleReducedMotion?: () => void;
  live3dControls?: Live3dControlsConfig;
}

const INTERACTIVE_TAG_NAMES = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A", "SUMMARY"]);
const INTERACTIVE_SPACE_ROLES = new Set(["button", "switch", "checkbox", "radio", "slider", "tab", "menuitem", "option"]);
const INTERACTIVE_CLOSEST_SELECTOR = "button, a[href], summary, [role='button'], [role='switch'], [role='checkbox'], [role='radio'], [role='slider'], [role='tab'], [role='menuitem'], [role='option']";

function isEditableOrInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== "string") return false;
  const el = target as HTMLElement;
  if (INTERACTIVE_TAG_NAMES.has(el.tagName.toUpperCase()) || el.isContentEditable) return true;
  const attr = el.getAttribute?.("contenteditable");
  if (attr !== null && attr !== "false") return true;
  const role = el.getAttribute?.("role")?.toLowerCase() ?? "";
  if (INTERACTIVE_SPACE_ROLES.has(role)) return true;
  return typeof el.closest === "function" && Boolean(el.closest(INTERACTIVE_CLOSEST_SELECTOR));
}

function useSpacebarCompareHold(isReadOnly: boolean | undefined, setComparingOriginal: (holding: boolean) => void): void {
  useEffect(() => {
    if (typeof window === "undefined" || isReadOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code !== "Space" && e.key !== " ") return;
      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      if (isEditableOrInteractiveTarget(e.target) || isEditableOrInteractiveTarget(activeEl)) return;
      e.preventDefault();
      setComparingOriginal(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === " ") setComparingOriginal(false);
    };
    const onBlur = () => setComparingOriginal(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [isReadOnly, setComparingOriginal]);
}

function useToolbarWidthObserver(toolbarRef: React.RefObject<HTMLDivElement | null>): number {
  const [toolbarWidth, setToolbarWidth] = useState(0);
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => setToolbarWidth(el.clientWidth);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [toolbarRef]);
  return toolbarWidth;
}

export const HtmlPreviewToolbar: React.FC<HtmlPreviewToolbarProps> = (props) => {
  const { t } = useTranslation();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const toolbarWidth = useToolbarWidthObserver(toolbarRef);
  const [localLiveCompareSplit, setLocalLiveCompareSplit] = useState(false);
  const [localComparingOriginal, setLocalComparingOriginal] = useState(false);
  const [isSlideGeneratorOpen, setIsSlideGeneratorOpen] = useState(false);

  const effectiveLiveCompareSplit = props.isLiveCompareSplit ?? localLiveCompareSplit;
  const effectiveComparingOriginal = props.isComparingOriginal ?? localComparingOriginal;
  const setComparingOriginal = props.onSetComparingOriginal ?? setLocalComparingOriginal;
  const handleToggleLiveCompare = props.onToggleLiveCompare ?? (() => setLocalLiveCompareSplit((v) => !v));

  useSpacebarCompareHold(props.isReadOnly, setComparingOriginal);

  const isCompactLabels = toolbarWidth > 0 && toolbarWidth < SECONDARY_LABELS_BREAKPOINT_PX;
  const isIconOnlyViewport = toolbarWidth > 0 && toolbarWidth < SECONDARY_LABELS_BREAKPOINT_PX;
  const isCompactSubState = toolbarWidth === 0 || toolbarWidth < SUBSTATE_INLINE_BREAKPOINT_PX;
  const cmsDensity = resolveCmsToolbarDensity(toolbarWidth);
  const isSlideLens = props.structureLens === "slide-cms";

  return (
    <div ref={toolbarRef} role="toolbar" aria-label={t("canvas.togglePreviewPane", "Preview toolbar")} data-testid="canvas-stage-bar" className="html-pane-toolbar" style={{ padding: "3px 8px", backgroundColor: "var(--bg-surface)", borderBottom: "1px solid var(--border-default)", display: "flex", alignItems: "center" }}>
      <div style={{ ...ROW_STYLE, width: "100%" }}>
        <div data-testid="canvas-mode-group" style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "nowrap", minWidth: 0, overflow: "visible", flexShrink: 0 }}>
          <StageLeftModeButton p={props} isCompactLabels={isCompactLabels} />
          <StageCenterZoneControls p={props} isCompactLabels={isCompactLabels} isIconOnlyViewport={isIconOnlyViewport} isCompactSubState={isCompactSubState} />
        </div>
        <StageBarRightCluster
          p={props} isUltraNarrow={isCompactLabels} cmsDensity={cmsDensity}
          effectiveLiveCompareSplit={effectiveLiveCompareSplit} effectiveComparingOriginal={effectiveComparingOriginal}
          onToggleLiveCompare={handleToggleLiveCompare} onOpenSlideDeckGenerator={() => setIsSlideGeneratorOpen(true)}
        />
      </div>
      {isSlideLens && (
        <SlideDeckCsvModalHost
          isOpen={isSlideGeneratorOpen} projectId={props.projectId} aspectRatio={props.aspectRatio}
          onClose={() => setIsSlideGeneratorOpen(false)} onDeckGenerated={props.onDeckGenerated}
          onSyncToMainChat={props.onSyncToMainChat} onEmbedIntoActiveSlide={props.onEmbedIntoActiveSlide}
        />
      )}
    </div>
  );
};
