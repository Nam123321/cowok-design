// @story-04.1, 04.5
// @implements AC-01, AC-03
import React, { createContext, useState, useEffect, useCallback, useRef } from "react";
import { INITIAL_SLIDES, SlidePhaseItem } from "../components/companion-canvas-data";
import type { CanvasTabItem } from "../components/companionCanvasTypes";
import type { FixtureVariant, ViewportPreset } from "../../../lib/validations/screen-fixture";
import type { StageWorkstreamMode } from "../utils/stage-capability";
import { DEFAULT_LEFT_PANE_PCT } from "./useCompanionSplitResizer";

export const ReadOnlyCanvasContext = createContext<boolean>(false);

export const DEFAULT_INLINE_CODE = `export const ScreenConfig = {\n  screenId: "SCR-01",\n  title: "Workspace Screen",\n  routePath: "/",\n  status: "draft"\n};`;

export function useInspectHotkeyShortcut(
  setPointerMode: React.Dispatch<React.SetStateAction<"interact" | "click-dom" | "drag-box">>
) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (e.key === "c" || e.key === "C") {
        setPointerMode((prev) => (prev === "interact" ? "click-dom" : "interact"));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setPointerMode]);
}

function useEditorBufferState() {
  const [isInlineCodeOpen, setIsInlineCodeOpen] = useState(false);
  const [inlineCodeText, setInlineCodeText] = useState<string>(DEFAULT_INLINE_CODE);
  const [htmlCodeText, setHtmlCodeText] = useState<string>("");
  const [baselineHtmlText, setBaselineHtmlText] = useState<string>("");
  const [showDirtyGuardPrompt, setShowDirtyGuardPrompt] = useState<boolean>(false);
  const [customHtmlByTarget, setCustomHtmlByTarget] = useState<Record<string, string>>({});
  const dirtyBuffer = isInlineCodeOpen && htmlCodeText !== baselineHtmlText;
  const setCustomHtmlForTarget = useCallback((k: string, h: string) => setCustomHtmlByTarget((prev) => ({ ...prev, [k]: h })), []);
  const resetEditorBuffers = useCallback(() => {
    setIsInlineCodeOpen(false);
    setInlineCodeText(DEFAULT_INLINE_CODE);
    setHtmlCodeText("");
    setBaselineHtmlText("");
    setShowDirtyGuardPrompt(false);
    setCustomHtmlByTarget({});
  }, []);
  return {
    isInlineCodeOpen, setIsInlineCodeOpen, inlineCodeText, setInlineCodeText,
    htmlCodeText, setHtmlCodeText, baselineHtmlText, setBaselineHtmlText,
    dirtyBuffer, showDirtyGuardPrompt, setShowDirtyGuardPrompt, customHtmlByTarget, setCustomHtmlForTarget,
    resetEditorBuffers,
  };
}

function resolveTabLens(activeTab: CanvasTabItem): "userflow" | "slide-cms" | null {
  if (activeTab.format === "slide-cms" || activeTab.defaultLens === "slide-cms") return "slide-cms";
  if (activeTab.format === "dag" || activeTab.defaultLens === "userflow") return "userflow";
  return null;
}

function resolveEntryKindLens(entryKind?: StageWorkstreamMode): "userflow" | "slide-cms" | null {
  if (entryKind === "presentation") return "slide-cms";
  if (entryKind === "fe-dag") return "userflow";
  return null;
}

function useSlideStudioLifecycle(opts: {
  structureLens: "userflow" | "slide-cms";
  isSlideStudioActive: boolean;
  setAspectRatio: React.Dispatch<React.SetStateAction<"auto" | "16-9" | "16-10">>;
  setIsPresenting: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { structureLens, isSlideStudioActive, setAspectRatio, setIsPresenting } = opts;
  const prevLensRef = useRef<"userflow" | "slide-cms">(structureLens);
  const wasSlideStudioActiveRef = useRef(isSlideStudioActive);

  useEffect(() => {
    if (prevLensRef.current === structureLens) return;
    prevLensRef.current = structureLens;
    setIsPresenting(false);
  }, [setIsPresenting, structureLens]);

  useEffect(() => {
    const wasActive = wasSlideStudioActiveRef.current;
    wasSlideStudioActiveRef.current = isSlideStudioActive;
    if (isSlideStudioActive && !wasActive) {
      setAspectRatio("16-9");
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:slide-studio-entered"));
    } else if (!isSlideStudioActive && wasActive) {
      setAspectRatio("auto");
    }
  }, [isSlideStudioActive, setAspectRatio]);
}

function useSyncViewportOnContextChange(opts: {
  activeTab: CanvasTabItem;
  sessionKey?: string;
  sessionEntryKind?: StageWorkstreamMode;
  setStructureLens: React.Dispatch<React.SetStateAction<"userflow" | "slide-cms">>;
  setAspectRatio: React.Dispatch<React.SetStateAction<"auto" | "16-9" | "16-10">>;
  setIsPresenting: React.Dispatch<React.SetStateAction<boolean>>;
  onSessionSwitch?: () => void;
}) {
  const { activeTab, sessionKey, sessionEntryKind, setStructureLens, setAspectRatio, setIsPresenting, onSessionSwitch } = opts;
  const lastSyncContextRef = useRef({ tabId: activeTab.id, sessionKey: sessionKey || "", entryKind: sessionEntryKind });

  useEffect(() => {
    const prev = lastSyncContextRef.current;
    const nextKey = sessionKey || "";
    const tabChanged = prev.tabId !== activeTab.id;
    const entryKindChanged = prev.entryKind !== sessionEntryKind;
    const switchedSession = prev.sessionKey !== nextKey;
    lastSyncContextRef.current = { tabId: activeTab.id, sessionKey: nextKey, entryKind: sessionEntryKind };
    if (switchedSession) onSessionSwitch?.();
    if (!tabChanged && !entryKindChanged && !switchedSession) return;

    const targetLens = (tabChanged ? resolveTabLens(activeTab) : null)
      ?? (entryKindChanged ? resolveEntryKindLens(sessionEntryKind) : null)
      ?? resolveTabLens(activeTab);
    if (!targetLens) return;
    setStructureLens(targetLens);
    setAspectRatio(targetLens === "slide-cms" ? "16-9" : "auto");
    if (tabChanged || entryKindChanged || switchedSession) setIsPresenting(false);
  }, [activeTab, onSessionSwitch, sessionEntryKind, sessionKey, setAspectRatio, setIsPresenting, setStructureLens]);
}

function useSlideDeckSelection() {
  const [slides, setSlides] = useState<SlidePhaseItem[]>(INITIAL_SLIDES);
  const [activeSlideUid, setActiveSlideUid] = useState<string>(INITIAL_SLIDES[0]?.id ?? "");
  const activeSlideIndex = Math.max(0, slides.findIndex((s) => s.id === activeSlideUid));
  const setActiveSlideIndex = useCallback((next: number | ((prev: number) => number)) => {
    setActiveSlideUid((currUid) => {
      const currIdx = Math.max(0, slides.findIndex((s) => s.id === currUid));
      const targetIdx = typeof next === "function" ? next(currIdx) : next;
      const clamped = Math.max(0, Math.min(slides.length - 1, targetIdx));
      return slides[clamped]?.id ?? currUid;
    });
  }, [slides]);
  return { slides, setSlides, activeSlideUid, setActiveSlideUid, activeSlideIndex, setActiveSlideIndex };
}

const PREVIEW_ZOOM_MIN = 0.25;
const PREVIEW_ZOOM_MAX = 2.0;
const PREVIEW_ZOOM_STEP = 0.15;
const PREVIEW_ZOOM_PRECISION = 10000;

export function clampPreviewZoom(value: number): number {
  const clamped = Math.max(PREVIEW_ZOOM_MIN, Math.min(PREVIEW_ZOOM_MAX, value));
  return Math.round(clamped * PREVIEW_ZOOM_PRECISION) / PREVIEW_ZOOM_PRECISION;
}

export function useDualPaneViewportState(
  activeTab: CanvasTabItem,
  sessionKey?: string,
  sessionEntryKind?: StageWorkstreamMode
) {
  const initialLens = sessionEntryKind === "presentation" || activeTab.format === "slide-cms" ? "slide-cms" : "userflow";
  const [structureLens, setStructureLens] = useState<"userflow" | "slide-cms">(initialLens);
  const [leftPanePercent, setLeftPanePercent] = useState<number>(DEFAULT_LEFT_PANE_PCT);
  const [isDraggingInternalSplit, setIsDraggingInternalSplit] = useState(false);
  const [isLeftStructureHidden, setIsLeftStructureHidden] = useState(false);
  const [isRightPreviewHidden, setIsRightPreviewHidden] = useState(false);
  const [pointerMode, setPointerMode] = useState<"interact" | "click-dom" | "drag-box">("interact");
  const [viewportPreset, setViewportPreset] = useState<ViewportPreset>("desktop-1440");
  const [aspectRatio, setAspectRatio] = useState<"auto" | "16-9" | "16-10">(structureLens === "slide-cms" ? "16-9" : "auto");
  const [zoomMode, setZoomMode] = useState<"fit" | "pan-100">("fit");
  const [previewZoom, setPreviewZoomState] = useState<number | "fit">("fit");
  const fitScaleRef = useRef<number>(1);
  const [isPresenting, setIsPresenting] = useState(false);
  const [highlightedRegionId, setHighlightedRegionId] = useState<string>("");
  const [isCmsDrawerOpen, setIsCmsDrawerOpen] = useState<boolean>(false);
  const [activeSubState, setActiveSubState] = useState<FixtureVariant>("DEFAULT");
  const slideDeck = useSlideDeckSelection();
  const editor = useEditorBufferState();

  const setPreviewZoom = useCallback((next: number | "fit") => {
    setPreviewZoomState(next === "fit" ? "fit" : clampPreviewZoom(next));
  }, []);
  const zoomInPreview = useCallback(() => {
    setPreviewZoomState((prev) => clampPreviewZoom((prev === "fit" ? fitScaleRef.current : prev) + PREVIEW_ZOOM_STEP));
  }, []);
  const zoomOutPreview = useCallback(() => {
    setPreviewZoomState((prev) => clampPreviewZoom((prev === "fit" ? fitScaleRef.current : prev) - PREVIEW_ZOOM_STEP));
  }, []);
  const resetPreviewZoom = useCallback(() => {
    setPreviewZoomState("fit");
  }, []);

  const { resetEditorBuffers } = editor;
  const { setSlides, setActiveSlideUid } = slideDeck;
  const handleSessionSwitch = useCallback(() => {
    resetEditorBuffers();
    setActiveSubState("DEFAULT");
    setHighlightedRegionId("");
    setIsCmsDrawerOpen(false);
    setSlides(INITIAL_SLIDES);
    setActiveSlideUid(INITIAL_SLIDES[0]?.id ?? "");
  }, [resetEditorBuffers, setActiveSlideUid, setSlides]);

  useSlideStudioLifecycle({ structureLens, isSlideStudioActive: structureLens === "slide-cms" && activeTab.format === "slide-cms", setAspectRatio, setIsPresenting });
  useInspectHotkeyShortcut(setPointerMode);
  useSyncViewportOnContextChange({ activeTab, sessionKey, sessionEntryKind, setStructureLens, setAspectRatio, setIsPresenting, onSessionSwitch: handleSessionSwitch });

  return {
    structureLens, setStructureLens, leftPanePercent, setLeftPanePercent,
    isDraggingInternalSplit, setIsDraggingInternalSplit, isLeftStructureHidden, setIsLeftStructureHidden,
    isRightPreviewHidden, setIsRightPreviewHidden, pointerMode, setPointerMode,
    viewportPreset, setViewportPreset, aspectRatio, setAspectRatio, zoomMode, setZoomMode,
    previewZoom, setPreviewZoom, zoomInPreview, zoomOutPreview, resetPreviewZoom, fitScaleRef,
    isPresenting, setIsPresenting,
    highlightedRegionId, setHighlightedRegionId, isCmsDrawerOpen, setIsCmsDrawerOpen,
    activeSubState, setActiveSubState, ...slideDeck, ...editor,
  };
}
