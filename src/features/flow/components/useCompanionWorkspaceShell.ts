// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatArtifactSnapshotResponse } from "../../../lib/validations/version-snapshot";
import { useSnapshotWorkspaceController } from "../../snapshots/components/VersionHistoryDrawer";
import { isHistoricalPreviewReadOnly, resolveHistoricalReadOnlyStageBindings } from "../../snapshots/utils/snapshot-engine";
import { useNodeProposalController } from "../../proposals/hooks/useNodeProposalController";
import { useWalkthroughController } from "../hooks/useWalkthroughController";
import { useDeckPresentationController } from "../hooks/useDeckPresentationController";
import type { LaunchpadMaterialContext } from "./ProjectLaunchpadModal";
import type { DualPaneHtmlStage } from "./CompanionDualPaneStage";
import {
  useInternalSplitResizer,
  useTabNavigationState,
  useDualPaneViewportState,
} from "../hooks/useCompanionCanvasState";
import type { CmsGuardActionsRef, CompanionCanvasTabProps } from "./companionCanvasTypes";
import { useCanvasGuardedActions } from "./useCanvasGuardedActions";

function useLaunchpadOpenListener() {
  const [isLaunchpadOpen, setIsLaunchpadOpen] = useState(false);
  const [launchpadMaterialContext, setLaunchpadMaterialContext] = useState<LaunchpadMaterialContext | null>(null);
  useEffect(() => {
    const onOpenLaunchpad = (ev: Event) => {
      const detail = (ev as CustomEvent<{ mode?: string; projectId?: string; projectName?: string; entryKind?: "fe-dag" | "presentation" }>).detail;
      const hasContext = detail?.mode === "post-create-material" && Boolean(detail.projectId && detail.projectName);
      setLaunchpadMaterialContext(
        hasContext ? { projectId: detail!.projectId!, projectName: detail!.projectName!, entryKind: detail?.entryKind ?? "fe-dag" } : null
      );
      setIsLaunchpadOpen(true);
    };
    window.addEventListener("cowok:open-launchpad", onOpenLaunchpad);
    return () => window.removeEventListener("cowok:open-launchpad", onOpenLaunchpad);
  }, []);
  return { isLaunchpadOpen, setIsLaunchpadOpen, launchpadMaterialContext, setLaunchpadMaterialContext };
}

function useStagePresentationSetup(opts: {
  props: CompanionCanvasTabProps;
  vp: ReturnType<typeof useDualPaneViewportState>;
}) {
  const { props, vp } = opts;
  const presentationHostRef = useRef<HTMLDivElement>(null);
  const deckKeyNavRef = useRef<((dir: "prev" | "next" | "goto", targetIndex?: number) => void) | null>(null);
  const presenterBindingsRef = useRef<{ isPresenterActive: boolean; toggleBlackoutKey: (mode: "black" | "white") => void } | null>(null);
  const [isPresenterActiveState, setIsPresenterActiveState] = useState(false);
  const walkthrough = useWalkthroughController(props.nodes, props.onSelectNode, vp.setIsPresenting);
  const deckPresent = useDeckPresentationController({
    slidesCount: vp.slides.length,
    activeSlideIndex: vp.activeSlideIndex,
    onChangeSlide: vp.setActiveSlideIndex,
    onPostDeckKeyNav: (dir, targetIdx) => deckKeyNavRef.current?.(dir, targetIdx),
    onExitWalkthrough: () => { if (walkthrough.isActive) walkthrough.exitWalkthrough(); },
    isPresenting: vp.isPresenting && !walkthrough.isActive,
    setIsPresenting: vp.setIsPresenting,
    containerRef: presentationHostRef,
    isPresenterActive: isPresenterActiveState,
    onToggleBlackoutKey: (mode) => presenterBindingsRef.current?.toggleBlackoutKey(mode),
  });
  return { presentationHostRef, deckKeyNavRef, presenterBindingsRef, setIsPresenterActiveState, walkthrough, deckPresent };
}

export function useCompanionWorkspaceShell(props: CompanionCanvasTabProps) {
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const nav = useTabNavigationState(props.activeTabId, props.onTabChange, props.projectId, props.sessionId, props.sessionEntryKind);
  const viewportScopeKey = `${props.projectId || "standalone"}::${props.sessionId || "default"}::${props.activePortalKey || "default"}`;
  const vp = useDualPaneViewportState(nav.activeTab, viewportScopeKey, props.sessionEntryKind);
  useInternalSplitResizer(vp.isDraggingInternalSplit, vp.setIsDraggingInternalSplit, splitContainerRef, vp.setLeftPanePercent);
  const launchpad = useLaunchpadOpenListener();
  const [isSampleDataOpen, setIsSampleDataOpen] = useState(false);
  const [historicalPreviewTurn, setHistoricalPreviewTurn] = useState<ChatArtifactSnapshotResponse | null>(null);
  const isHistoricalReadOnly = isHistoricalPreviewReadOnly(historicalPreviewTurn?.id);
  const isHtmlDesignTab = nav.activeTab.format === "dag" || nav.activeTab.format === "slide-cms";
  const selectedNodeObj = props.nodes?.find((n) => n.id === props.selectedNodeId);
  const nodeLabelsById = Object.fromEntries((props.nodes ?? []).map((n) => [n.id, n.screenKey || n.id]));
  const internalProposalCtrl = useNodeProposalController({
    projectId: props.projectId, activeSessionId: props.sessionId, sessionNodeIds: props.nodes?.map((n) => n.id), selectedNodeId: props.selectedNodeId, selectedNodeKey: selectedNodeObj?.screenKey || null,
    isModalOpen: launchpad.isLaunchpadOpen || isSampleDataOpen || vp.showDirtyGuardPrompt, isInlineCodeOpen: vp.isInlineCodeOpen, disabled: Boolean(props.proposalController),
  });
  const proposalCtrl = props.proposalController ?? internalProposalCtrl;
  const snapshotCtrl = useSnapshotWorkspaceController(props.projectId, setHistoricalPreviewTurn);
  const effectiveInspectorFormat = isHtmlDesignTab && vp.structureLens === "slide-cms" ? "slide-cms" : nav.activeTab.format;
  const presentation = useStagePresentationSetup({ props, vp });
  const isCmsDirtyRef = useRef<boolean>(false);
  const cmsGuardRef = useRef<CmsGuardActionsRef | null>(null);
  const guards = useCanvasGuardedActions({ vp, nav, props, isCmsDirtyRef, cmsGuardRef });
  const stageMutators = resolveHistoricalReadOnlyStageBindings(props, isHistoricalReadOnly);
  return {
    splitContainerRef, ...presentation, isCmsDirtyRef, cmsGuardRef, nav, vp, ...launchpad,
    isSampleDataOpen, setIsSampleDataOpen, historicalPreviewTurn, isHistoricalReadOnly,
    isHtmlDesignTab, nodeLabelsById, proposalCtrl, snapshotCtrl, effectiveInspectorFormat, guards, stageMutators,
  };
}

export function useStableStagePresentationBindings(s: ReturnType<typeof useCompanionWorkspaceShell>) {
  const onPostDeckKeyNav = useCallback(
    (dir: "prev" | "next" | "goto", targetIdx?: number) => s.deckKeyNavRef.current?.(dir, targetIdx),
    [s.deckKeyNavRef]
  );
  const onRegisterDeckKeyNav = useCallback(
    (fn: ((dir: "prev" | "next" | "goto", targetIdx?: number) => void) | null) => { s.deckKeyNavRef.current = fn; },
    [s.deckKeyNavRef]
  );
  const onRegisterPresenterBindings = useCallback(
    (bindings: Parameters<NonNullable<Parameters<typeof DualPaneHtmlStage>[0]["onRegisterPresenterBindings"]>>[0]) => {
      s.presenterBindingsRef.current = bindings;
      s.setIsPresenterActiveState(Boolean(bindings?.isPresenterActive));
    },
    [s.presenterBindingsRef, s.setIsPresenterActiveState]
  );
  return useMemo(
    () => ({
      onTogglePresentDeck: s.deckPresent.togglePresent, deckAutoPlay: s.deckPresent.autoPlay,
      onToggleDeckAutoPlay: s.deckPresent.toggleAutoPlay, onDeckPrev: s.deckPresent.prevSlide,
      onDeckNext: s.deckPresent.nextSlide, onExitPresent: s.deckPresent.exitPresent,
      onEnterPresentDeck: s.deckPresent.enterPresent, onPostDeckKeyNav, onRegisterDeckKeyNav, onRegisterPresenterBindings,
    }),
    [onPostDeckKeyNav, onRegisterDeckKeyNav, onRegisterPresenterBindings, s.deckPresent]
  );
}
