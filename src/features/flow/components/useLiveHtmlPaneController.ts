// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { useLive3dPreviewController, type Live3dExternalActions } from "./LiveProxiedPreviewFrame";
import { isSafePreviewUrl } from "./livePreviewUrlHelpers";
import type { IframeToHostDeckMessage } from "../../../lib/validations/presentation";
import type { WebGlShaderUniformValues } from "../../../lib/validations/live-preview";
import type { DensityScalePreset, FxStackEntry } from "../../../lib/validations/material-vault";
import { wrapUserHtmlSrcDoc } from "../utils/html-sandbox-wrapper";
import { clampPreviewZoom } from "../hooks/useCompanionViewportHooks";
import { readActiveSketchThemeVars } from "../../sketch-polish/useSketchStageSkin";
import { useSandboxedIframeBridge, type SpatialTargetSelection } from "../hooks/useSandboxedIframeBridge";
import type { usePreviewPaneActions } from "../hooks/usePreviewPaneActions";
import {
  extractFixturePreviewHtml,
  resolveAvailableSubStates,
  useRawPreviewHtml,
  useSampleFixtureSyncEffect,
} from "../hooks/usePreviewFixtureHtml";
import { registerScreenBaseHtmlProvider } from "../../../lib/sketch-polish-occ-store";
import { normalizeFixtureRef, type FixtureVariant } from "../../../lib/validations/screen-fixture";
import { composeAppShellPreviewHtml } from "../utils/app-shell-preview-composer";
import { useLocalizedSubStateLabels, type CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";
import { useDeckProtocolCallback, usePaneCommentsAndBridgeSync, usePaneSpatialAndApply } from "./useLiveHtmlBridgeAndDeckSync";

const DENSITY_WIDE: DensityScalePreset = 1.25;
const DENSITY_DEFAULT: DensityScalePreset = 1.0;
const DENSITY_COMPACT: DensityScalePreset = 0.8;
const IFRAME_WHEEL_ZOOM_SENSITIVITY = 0.0025;
const DEFAULT_WEBGL_UNIFORMS: WebGlShaderUniformValues = { k: 0.85, p1: 1, p2: 0.5, speedMs: 480 };

export interface AppliedWebglStageFxState {
  fxId: string;
  uniforms: WebGlShaderUniformValues;
  glslFragment?: string;
  threeTslSnippet?: string;
}

function resolveCommittedSlideCacheKey(opts: {
  structureLens: "userflow" | "slide-cms"; activeSlideId: string; customRawHtml?: string;
}): string | undefined {
  if (opts.structureLens === "slide-cms") return opts.activeSlideId;
  return undefined;
}

function useRegisterScreenBaseHtml(projectId: string | undefined, selectedNodeId: string | null | undefined, rawHtml: string) {
  const rawHtmlRef = useRef(rawHtml);
  rawHtmlRef.current = rawHtml;
  useEffect(() => {
    const sid = selectedNodeId || "default";
    registerScreenBaseHtmlProvider(projectId, sid, () => rawHtmlRef.current);
    return () => registerScreenBaseHtmlProvider(projectId, sid, null);
  }, [projectId, selectedNodeId]);
}

function useWindowStageEventListeners(opts: {
  selectedNodeKey?: string | null; bridge: ReturnType<typeof useSandboxedIframeBridge>;
  live3d: ReturnType<typeof useLive3dPreviewController>; handleSelectDensityScale: (scale: DensityScalePreset) => void;
  setIsReducedMotionEmulated: (v: boolean) => void; setAppliedWebglStageFx: (v: AppliedWebglStageFxState | null) => void;
}) {
  const { selectedNodeKey, bridge, live3d, handleSelectDensityScale, setIsReducedMotionEmulated, setAppliedWebglStageFx } = opts;
  const lastFxStackRef = useRef<FxStackEntry[]>([]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onDensity = (ev: Event) => {
      const next = (ev as CustomEvent<{ scale?: DensityScalePreset }>).detail?.scale;
      if (next === DENSITY_WIDE || next === DENSITY_DEFAULT || next === DENSITY_COMPACT) handleSelectDensityScale(next);
    };
    const onReducedMotion = (ev: Event) => {
      const enabled = (ev as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof enabled === "boolean") { setIsReducedMotionEmulated(enabled); bridge.postReducedMotion(enabled); }
    };
    const onApplyWebgl = (ev: Event) => {
      const detail = (ev as CustomEvent<{ fxId?: string | null; ffId?: string; cssVars?: Record<string, string>; fxStack?: FxStackEntry[]; uniforms?: WebGlShaderUniformValues; glslFragment?: string; threeTslSnippet?: string; activate3d?: boolean }>).detail;
      if (!detail) return;
      const fxId = detail.fxId?.trim() || null;
      if (!fxId) { setAppliedWebglStageFx(null); return; }
      setAppliedWebglStageFx({ fxId, uniforms: detail.uniforms ?? DEFAULT_WEBGL_UNIFORMS, glslFragment: detail.glslFragment, threeTslSnippet: detail.threeTslSnippet });
      const baseStack = Array.isArray(detail.fxStack) ? detail.fxStack : lastFxStackRef.current;
      const mergedStack: FxStackEntry[] = [
        ...baseStack.filter((entry) => entry.channel !== "ambient_particles_3d"),
        { channel: "ambient_particles_3d", fxId, cssVars: detail.cssVars ?? {}, motionAttr: fxId },
      ];
      lastFxStackRef.current = mergedStack;
      bridge.postPatchByFfId(detail.ffId || selectedNodeKey || "hero", { fxStack: mergedStack });
      if (detail.activate3d && !live3d.session && !live3d.isStarting) live3d.toggleLive3d();
    };
    window.addEventListener("cowok:density-scale-change", onDensity);
    window.addEventListener("cowok:reduced-motion-change", onReducedMotion);
    window.addEventListener("cowok:apply-webgl-stage-fx", onApplyWebgl);
    const onSteeringChip = (ev: Event) => {
      const chipId = (ev as CustomEvent<{ chipId?: string | null }>).detail?.chipId ?? null;
      bridge.postSteeringChip(chipId);
    };
    window.addEventListener("cowok:steering-chip-apply", onSteeringChip);
    return () => {
      window.removeEventListener("cowok:density-scale-change", onDensity);
      window.removeEventListener("cowok:reduced-motion-change", onReducedMotion);
      window.removeEventListener("cowok:apply-webgl-stage-fx", onApplyWebgl);
      window.removeEventListener("cowok:steering-chip-apply", onSteeringChip);
    };
  }, [bridge, handleSelectDensityScale, live3d, selectedNodeKey, setAppliedWebglStageFx, setIsReducedMotionEmulated]);
}

function useLive3dControlsModel(live3d: ReturnType<typeof useLive3dPreviewController>, appliedWebglStageFx: AppliedWebglStageFxState | null) {
  const live3dActionsRef = useRef<Live3dExternalActions | null>(null);
  const [live3dInspectMode, setLive3dInspectMode] = useState(false);
  const [live3dVerifying, setLive3dVerifying] = useState(false);
  const [live3dShowUrlBar, setLive3dShowUrlBar] = useState(false);
  const registerLive3dActions = useCallback((ext: Live3dExternalActions | null) => {
    live3dActionsRef.current = ext;
    if (!ext) { setLive3dInspectMode(false); setLive3dVerifying(false); setLive3dShowUrlBar(false); }
  }, []);
  const live3dControls = {
    has3dFx: Boolean(live3d.has3dFx || appliedWebglStageFx),
    isActive: Boolean(live3d.session), isStarting: live3d.isStarting,
    inspectMode: live3dInspectMode, showUrlBar: live3dShowUrlBar, verifying: live3dVerifying,
    hasExternalUrlHandler: true, previewUrl: live3d.session?.previewUrl, onToggleLive3d: live3d.toggleLive3d,
    onToggleInspect: () => live3dActionsRef.current?.toggleInspect(),
    onToggleUrlBar: () => live3dActionsRef.current?.toggleUrlBar(),
    onVerifyChrome: () => live3dActionsRef.current?.verifyChrome(),
    onOpenBrowser: () => {
      const url = live3d.session?.previewUrl;
      if (url && isSafePreviewUrl(url) && typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
    },
    onBackTo2d: () => { if (live3dActionsRef.current) live3dActionsRef.current.backTo2d(); else live3d.stopLive3d(); },
  };
  return { registerLive3dActions, setLive3dInspectMode, setLive3dVerifying, setLive3dShowUrlBar, live3dControls };
}

function useNodeScopedState<T>(scopeKey: string, initial: T): [T, (value: T) => void] {
  const [scoped, setScoped] = useState<{ scopeKey: string; value: T }>({ scopeKey, value: initial });
  const value = scoped.scopeKey === scopeKey ? scoped.value : initial;
  const setValue = useCallback((next: T) => { setScoped({ scopeKey, value: next }); }, [scopeKey]);
  return [value, setValue];
}

function useNodeScopedFixturesMap(nodeId: string | null | undefined): [
  Record<string, string>,
  React.Dispatch<React.SetStateAction<Record<string, string>>>,
] {
  const [scoped, setScoped] = useState<{ nodeId: string | null | undefined; map: Record<string, string> }>({ nodeId, map: {} });
  const map = scoped.nodeId === nodeId ? scoped.map : {};
  const setMap = useCallback<React.Dispatch<React.SetStateAction<Record<string, string>>>>((updater) => {
    setScoped((prev) => ({ nodeId, map: typeof updater === "function" ? updater(prev.nodeId === nodeId ? prev.map : {}) : updater }));
  }, [nodeId]);
  return [map, setMap];
}

function useLiveHtmlPreviewState(props: CompanionLiveHtmlRightPaneProps) {
  const { t } = useTranslation();
  const scopeKey = `${props.projectId ?? ""}::${props.sessionId ?? ""}::${props.selectedNodeId ?? ""}`;
  const [localCustomRawHtml, setLocalCustomRawHtml] = useNodeScopedState<string | undefined>(scopeKey, undefined);
  const [localSubState, setLocalSubState] = useNodeScopedState<FixtureVariant | null>(scopeKey, null);
  const fixturesState = useNodeScopedFixturesMap(scopeKey);
  const [fixturesByVariant] = fixturesState;
  const [densityScale, setDensityScale] = useState<DensityScalePreset>(DENSITY_DEFAULT);
  const [isReducedMotionEmulated, setIsReducedMotionEmulated] = useState(false);

  const activeSubState = normalizeFixtureRef(localSubState ?? props.activeSubState ?? "DEFAULT");
  const fixtureHtml = useMemo(
    () => (props.structureLens === "slide-cms" ? undefined : extractFixturePreviewHtml(fixturesByVariant, activeSubState)),
    [activeSubState, fixturesByVariant, props.structureLens]
  );
  const effectiveCustomHtml = props.customRawHtml ?? localCustomRawHtml ?? fixtureHtml;
  const availableSubStates = useMemo(
    () => resolveAvailableSubStates({ nodeType: props.selectedNodeType, fixturesByVariant, activeSubState }),
    [activeSubState, fixturesByVariant, props.selectedNodeType]
  );
  const rawHtml = useRawPreviewHtml(props, activeSubState, effectiveCustomHtml);
  useRegisterScreenBaseHtml(props.projectId, props.selectedNodeId, rawHtml);
  const subStateLabels = useLocalizedSubStateLabels(t);
  const committedSlideCacheKey = resolveCommittedSlideCacheKey({
    structureLens: props.structureLens, activeSlideId: props.activeSlide.id, customRawHtml: props.customRawHtml,
  });
  return {
    t, setLocalCustomRawHtml, setLocalSubState, fixturesState,
    densityScale, setDensityScale, isReducedMotionEmulated, setIsReducedMotionEmulated,
    activeSubState, effectiveCustomHtml, availableSubStates, rawHtml, subStateLabels, committedSlideCacheKey,
  };
}

function resolveParentModalSourceId(
  selectedNode: NonNullable<CompanionLiveHtmlRightPaneProps["nodes"]>[number] | null,
  nodes: NonNullable<CompanionLiveHtmlRightPaneProps["nodes"]>,
  transitions: NonNullable<CompanionLiveHtmlRightPaneProps["transitions"]>
): string | undefined {
  if (!selectedNode || selectedNode.nodeType !== "modal") return undefined;
  const incoming = transitions.find((tr) => tr.targetNodeId === selectedNode.id && tr.sourceNodeId !== selectedNode.id);
  return incoming?.sourceNodeId ?? nodes.find((n) => n.nodeType === "screen")?.id;
}

function buildComposedUserflowHtml(opts: {
  enabled: boolean;
  selectedNode: NonNullable<CompanionLiveHtmlRightPaneProps["nodes"]>[number] | null;
  props: CompanionLiveHtmlRightPaneProps;
  rawHtml: string;
  parentScreenHtml?: string;
  locale: string;
  t: (k: string, f: string) => string;
}): string {
  const { enabled, selectedNode, props, rawHtml, parentScreenHtml, locale, t } = opts;
  if (props.structureLens !== "userflow") return rawHtml;
  return composeAppShellPreviewHtml({
    enabled, selectedNode, nodes: props.nodes ?? [], transitions: props.transitions ?? [], viewportPreset: props.viewportPreset,
    portalKey: props.activePortalKey, projectTitle: props.projectTitle, rawHtml, parentScreenHtml,
    labels: { lang: locale, portalLabel: t("canvas.appShellPortalLabel", "Ứng dụng"), nextCtaPrefix: t("canvas.appShellNextPrefix", "Đi tới"), closeModalLabel: t("common.close", "Đóng"), modalContextPrefix: t("canvas.appShellModalFrom", "Mở trên") },
  });
}

function useComposedPreviewHtml(opts: {
  props: CompanionLiveHtmlRightPaneProps;
  rawHtml: string;
  activeSubState: FixtureVariant;
  isAppShellEnabled: boolean;
  locale: string;
  t: (k: string, f: string) => string;
}): string {
  const { props, rawHtml, activeSubState, isAppShellEnabled, locale, t } = opts;
  const projectKey = `${props.projectId ?? ""}::${props.sessionId ?? ""}`;
  const cacheRef = useRef<{ projectId: string; htmlByNodeId: Record<string, string> }>({ projectId: projectKey, htmlByNodeId: {} });
  if (cacheRef.current.projectId !== projectKey) cacheRef.current = { projectId: projectKey, htmlByNodeId: {} };
  const nodes = props.nodes ?? [];
  const transitions = props.transitions ?? [];
  const selectedNode = useMemo(() => (props.selectedNodeId ? nodes.find((n) => n.id === props.selectedNodeId) ?? null : null), [nodes, props.selectedNodeId]);
  if (selectedNode && selectedNode.nodeType === "screen" && activeSubState === "DEFAULT" && rawHtml.trim()) {
    cacheRef.current.htmlByNodeId[selectedNode.id] = rawHtml;
  }
  const parentScreenId = useMemo(() => resolveParentModalSourceId(selectedNode, nodes, transitions), [nodes, selectedNode, transitions]);
  const parentScreenHtml = parentScreenId ? cacheRef.current.htmlByNodeId[parentScreenId] : undefined;
  return useMemo(() => buildComposedUserflowHtml({ enabled: isAppShellEnabled, selectedNode, props, rawHtml, parentScreenHtml, locale, t }), [isAppShellEnabled, locale, parentScreenHtml, props, rawHtml, selectedNode, t]);
}

function useStageMotionAnd3dBindings(opts: {
  props: CompanionLiveHtmlRightPaneProps;
  state: ReturnType<typeof useLiveHtmlPreviewState>;
  bridge: ReturnType<typeof useSandboxedIframeBridge>;
  actions: ReturnType<typeof usePreviewPaneActions>;
  appliedWebglStageFx: AppliedWebglStageFxState | null;
  setAppliedWebglStageFx: (v: AppliedWebglStageFxState | null) => void;
}) {
  const { props, state, bridge, actions, appliedWebglStageFx, setAppliedWebglStageFx } = opts;
  const handleSelectDensityScale = useCallback((scale: DensityScalePreset) => { state.setDensityScale(scale); bridge.postDensityScale(scale); }, [bridge, state]);
  const handleToggleReducedMotion = useCallback(() => { state.setIsReducedMotionEmulated((prev) => { const next = !prev; bridge.postReducedMotion(next); return next; }); }, [bridge, state]);
  const baselineRawHtml = useRawPreviewHtml(props, state.activeSubState, undefined);
  const isolatedThemeMode = (props.stageSkin ?? "sketch-paper") === "sketch-paper" ? "sketch-paper" as const : "neutral-light" as const;
  const baselineSrcDoc = useMemo(() => wrapUserHtmlSrcDoc(baselineRawHtml, { artifactSha256: bridge.artifactSha256, subStateLabels: state.subStateLabels, isolatedThemeMode, enableZoomGestures: false }), [baselineRawHtml, bridge.artifactSha256, isolatedThemeMode, state.subStateLabels]);
  useSampleFixtureSyncEffect({ projectId: props.projectId, selectedNodeId: props.selectedNodeId, postFixtureHydrate: bridge.postFixtureHydrate, setLocalSubState: state.setLocalSubState, onSelectSubState: props.onSelectSubState });
  const live3d = useLive3dPreviewController({ projectId: props.projectId, selectedNodeId: props.selectedNodeId, activeSlideId: props.activeSlide.id, rawHtml: state.rawHtml, onQuoteText: props.onQuoteText, onSyncToMainChat: props.onSyncToMainChat, setPrefillFfId: actions.setPrefillFfId });
  useWindowStageEventListeners({ selectedNodeKey: props.selectedNodeKey, bridge, live3d, handleSelectDensityScale, setIsReducedMotionEmulated: state.setIsReducedMotionEmulated, setAppliedWebglStageFx });
  const live3dUi = useLive3dControlsModel(live3d, appliedWebglStageFx);
  return { handleSelectDensityScale, handleToggleReducedMotion, baselineSrcDoc, live3d, live3dUi };
}

export function useLiveHtmlPaneController(props: CompanionLiveHtmlRightPaneProps) {
  const { locale } = useTranslation();
  const state = useLiveHtmlPreviewState(props);
  const [isAppShellEnabled, setIsAppShellEnabled] = useState(true);
  const [htmlEditorError, setHtmlEditorError] = useState<string | null>(null);
  const [isCommentsDrawerOpen, setIsCommentsDrawerOpen] = useState(false);
  const [isLiveCompareSplit, setIsLiveCompareSplit] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [appliedWebglStageFx, setAppliedWebglStageFx] = useState<AppliedWebglStageFxState | null>(null);
  const composedRawHtml = useComposedPreviewHtml({ props, rawHtml: state.rawHtml, activeSubState: state.activeSubState, isAppShellEnabled, locale, t: state.t });
  const actionsRef = useRef<ReturnType<typeof usePreviewPaneActions> | null>(null);
  const spatialSelectRef = useRef<((target: SpatialTargetSelection) => void) | null>(null);
  const { deckWarning, deckSlideCountRef, handleDeckProtocolEvent } = useDeckProtocolCallback(props.onChangeSlideIndex);
  const combinedDeckProtocolEvent = useCallback((msg: IframeToHostDeckMessage) => { handleDeckProtocolEvent(msg); props.onDeckTelemetryEvent?.(msg); }, [handleDeckProtocolEvent, props.onDeckTelemetryEvent]);
  const effectiveStageSkin = props.stageSkin ?? "sketch-paper";
  const isolatedThemeMode = effectiveStageSkin === "sketch-paper" ? "sketch-paper" as const : "neutral-light" as const;
  const zoomGestureStateRef = useRef({
    lastPropZoom: props.previewZoom,
    liveScale: typeof props.previewZoom === "number" ? props.previewZoom : (props.fitScaleRef?.current ?? 1),
    emittedScales: new Set<number>(),
    fitScaleRef: props.fitScaleRef,
    onSetPreviewZoom: props.onSetPreviewZoom,
    gestureBase: 1,
  });
  if (zoomGestureStateRef.current.lastPropZoom !== props.previewZoom) {
    zoomGestureStateRef.current.lastPropZoom = props.previewZoom;
    if (typeof props.previewZoom === "number" && zoomGestureStateRef.current.emittedScales.has(props.previewZoom)) {
      zoomGestureStateRef.current.emittedScales.delete(props.previewZoom);
    } else {
      zoomGestureStateRef.current.emittedScales.clear();
      zoomGestureStateRef.current.liveScale =
        typeof props.previewZoom === "number" ? props.previewZoom : (props.fitScaleRef?.current ?? 1);
    }
  } else if (props.previewZoom === "fit" && zoomGestureStateRef.current.emittedScales.size === 0) {
    zoomGestureStateRef.current.liveScale = props.fitScaleRef?.current ?? 1;
  }
  zoomGestureStateRef.current.fitScaleRef = props.fitScaleRef;
  zoomGestureStateRef.current.onSetPreviewZoom = props.onSetPreviewZoom;
  const handleIframeZoomGesture = useCallback(
    (gesture: { kind: "wheel" | "gesturestart" | "gesturechange" | "gestureend"; deltaY?: number; scale?: number }) => {
      if (props.structureLens === "slide-cms") return;
      const st = zoomGestureStateRef.current;
      if (!st.onSetPreviewZoom) return;
      const recordEmittedScale = (val: number) => {
        if (st.emittedScales.size >= 16) {
          const first = st.emittedScales.values().next().value;
          if (first !== undefined) st.emittedScales.delete(first);
        }
        st.emittedScales.add(val);
      };
      const currentScale = st.liveScale;
      if (gesture.kind === "wheel" && typeof gesture.deltaY === "number") {
        const next = clampPreviewZoom(currentScale - gesture.deltaY * IFRAME_WHEEL_ZOOM_SENSITIVITY);
        st.liveScale = next;
        recordEmittedScale(next);
        st.onSetPreviewZoom(next);
      } else if (gesture.kind === "gesturestart") {
        st.gestureBase = currentScale;
      } else if (gesture.kind === "gesturechange" && typeof gesture.scale === "number" && Number.isFinite(gesture.scale)) {
        const next = clampPreviewZoom(st.gestureBase * gesture.scale);
        st.liveScale = next;
        recordEmittedScale(next);
        st.onSetPreviewZoom(next);
      }
    },
    [props.structureLens]
  );
  const activeFixturesMap = state.fixturesState[0];
  const bridge = useSandboxedIframeBridge({
    projectId: props.projectId, sessionId: props.sessionId, activeTabId: props.activeTab.id, selectedNodeId: props.selectedNodeId, selectedNodeKey: props.selectedNodeKey,
    structureLens: props.structureLens, activeSlideId: props.activeSlide.id, activeSubState: state.activeSubState, activeFixtureJson: activeFixturesMap[state.activeSubState] ?? activeFixturesMap.DEFAULT,
    effectiveCustomHtml: state.effectiveCustomHtml, rawHtml: composedRawHtml, subStateLabels: state.subStateLabels, isolatedThemeMode,
    onQuoteText: props.onQuoteText, committedSlideCacheKey: state.committedSlideCacheKey, pinnedSlideIds: props.pinnedSlideIds, onDeckProtocolEvent: combinedDeckProtocolEvent,
    onRegionClick: (selector, label, ffId) => { if (ffId) { actionsRef.current?.setPrefillFfId(ffId); if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:active-element-selected", { detail: { ffId } })); } props.onRegionClick(selector, label); },
    onInlineTextCommitted: (ffId, nextText, prevText) => { props.onCmsInlineFieldEdit?.(ffId, nextText, prevText); },
    onSpatialTargetSelect: (target) => spatialSelectRef.current?.(target), onNavigateScreen: props.onNavigateScreen,
    onPreviewZoomGesture: handleIframeZoomGesture,
  });
  useEffect(() => {
    if (!bridge.isPortVerified) return;
    const effectiveStageSkin = props.stageSkin ?? "sketch-paper";
    bridge.postStageSkinSwap(
      effectiveStageSkin,
      effectiveStageSkin === "sketch-paper" ? readActiveSketchThemeVars() : undefined
    );
  }, [bridge.isPortVerified, bridge.postStageSkinSwap, bridge.targetCacheKey, props.stageSkin]);
  const handleSelectSubState = useCallback((v: FixtureVariant) => { state.setLocalSubState(v); props.onSelectSubState?.(v); }, [props, state]);
  const handleHydrateSubState = useCallback((v: FixtureVariant, payloadJson?: string) => { state.setLocalSubState(v); bridge.postFixtureHydrate(v, payloadJson); }, [bridge, state]);
  const { actions, nodeBadgeKey, routeBadge, visiblePins } = usePaneCommentsAndBridgeSync({ props, bridge, onSelectSubState: handleSelectSubState, onHydrateSubState: handleHydrateSubState, deckSlideCountRef, fixturesState: state.fixturesState });
  actionsRef.current = actions;
  const { spatial, handleApplyInlineHtml, wrappedSrcDoc } = usePaneSpatialAndApply({ props, bridge, actions, setHtmlEditorError, setLocalCustomRawHtml: state.setLocalCustomRawHtml, rawHtml: composedRawHtml, subStateLabels: state.subStateLabels, t: state.t });
  spatialSelectRef.current = spatial.handleSpatialTargetSelect;
  const ext = useStageMotionAnd3dBindings({ props, state, bridge, actions, appliedWebglStageFx, setAppliedWebglStageFx });
  return {
    t: state.t, locale, activeSubState: state.activeSubState, availableSubStates: state.availableSubStates, hasStageContent: Boolean(props.selectedNodeId || state.effectiveCustomHtml?.trim()), htmlEditorError, setHtmlEditorError, isCommentsDrawerOpen, setIsCommentsDrawerOpen,
    isAppShellEnabled, onToggleAppShell: useCallback(() => setIsAppShellEnabled((v) => !v), []), densityScale: state.densityScale, handleSelectDensityScale: ext.handleSelectDensityScale, isLiveCompareSplit, isComparingOriginal, setIsComparingOriginal,
    handleToggleLiveCompare: useCallback(() => setIsLiveCompareSplit((v) => !v), []), isReducedMotionEmulated: state.isReducedMotionEmulated, handleToggleReducedMotion: ext.handleToggleReducedMotion,
    baselineSrcDoc: ext.baselineSrcDoc, bridge: { ...bridge, protocolError: bridge.protocolError || deckWarning }, actions, spatial, handleApplyInlineHtml, wrappedSrcDoc, nodeBadgeKey, routeBadge, visiblePins, live3d: ext.live3d, rawHtml: composedRawHtml,
    appliedWebglStageFx, dismissWebglStageFx: () => setAppliedWebglStageFx(null), ...ext.live3dUi,
  };
}
