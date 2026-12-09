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
import { useSandboxedIframeBridge, type SpatialTargetSelection } from "../hooks/useSandboxedIframeBridge";
import type { usePreviewPaneActions } from "../hooks/usePreviewPaneActions";
import { useRawPreviewHtml, useSampleFixtureSyncEffect } from "../hooks/usePreviewFixtureHtml";
import { registerScreenBaseHtmlProvider } from "../../../lib/sketch-polish-occ-store";
import { normalizeFixtureRef, type FixtureVariant } from "../../../lib/validations/screen-fixture";
import { useLocalizedSubStateLabels, type CompanionLiveHtmlRightPaneProps } from "./companionLiveHtmlTypes";
import { useDeckProtocolCallback, usePaneCommentsAndBridgeSync, usePaneSpatialAndApply } from "./useLiveHtmlBridgeAndDeckSync";

const DENSITY_WIDE: DensityScalePreset = 1.25;
const DENSITY_DEFAULT: DensityScalePreset = 1.0;
const DENSITY_COMPACT: DensityScalePreset = 0.8;
const DEFAULT_WEBGL_UNIFORMS: WebGlShaderUniformValues = { k: 0.85, p1: 1, p2: 0.5, speedMs: 480 };

export interface AppliedWebglStageFxState {
  fxId: string;
  uniforms: WebGlShaderUniformValues;
  glslFragment?: string;
  threeTslSnippet?: string;
}

function resolveCommittedSlideCacheKey(opts: {
  structureLens: "userflow" | "slide-cms"; activeSlideId: string; customRawHtml?: string;
  activeTabId: string; selectedNodeId?: string | null; activeSubState: FixtureVariant; locale: string;
}): string | undefined {
  if (opts.structureLens === "slide-cms") return opts.activeSlideId;
  if (opts.customRawHtml) return undefined;
  return `app-live::${opts.activeTabId}::${opts.selectedNodeId || "default"}::${opts.activeSubState}::${opts.locale}`;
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
    return () => {
      window.removeEventListener("cowok:density-scale-change", onDensity);
      window.removeEventListener("cowok:reduced-motion-change", onReducedMotion);
      window.removeEventListener("cowok:apply-webgl-stage-fx", onApplyWebgl);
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

export function useLiveHtmlPaneController(props: CompanionLiveHtmlRightPaneProps) {
  const { t, locale } = useTranslation();
  const [localCustomRawHtml, setLocalCustomRawHtml] = useState<string | undefined>(undefined);
  const [localSubState, setLocalSubState] = useState<FixtureVariant>("DEFAULT");
  const [htmlEditorError, setHtmlEditorError] = useState<string | null>(null);
  const [isCommentsDrawerOpen, setIsCommentsDrawerOpen] = useState(false);
  const [densityScale, setDensityScale] = useState<DensityScalePreset>(DENSITY_DEFAULT);
  const [isLiveCompareSplit, setIsLiveCompareSplit] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [isReducedMotionEmulated, setIsReducedMotionEmulated] = useState(false);
  const [appliedWebglStageFx, setAppliedWebglStageFx] = useState<AppliedWebglStageFxState | null>(null);

  const activeSubState = normalizeFixtureRef(props.activeSubState ?? localSubState);
  const effectiveCustomHtml = props.customRawHtml ?? localCustomRawHtml;
  const rawHtml = useRawPreviewHtml(props, activeSubState, effectiveCustomHtml);
  useRegisterScreenBaseHtml(props.projectId, props.selectedNodeId, rawHtml);
  const subStateLabels = useLocalizedSubStateLabels(t);
  const actionsRef = useRef<ReturnType<typeof usePreviewPaneActions> | null>(null);
  const spatialSelectRef = useRef<((target: SpatialTargetSelection) => void) | null>(null);
  const { deckWarning, deckSlideCountRef, handleDeckProtocolEvent } = useDeckProtocolCallback(props.onChangeSlideIndex);
  const combinedDeckProtocolEvent = useCallback((msg: IframeToHostDeckMessage) => { handleDeckProtocolEvent(msg); props.onDeckTelemetryEvent?.(msg); }, [handleDeckProtocolEvent, props.onDeckTelemetryEvent]);
  const committedSlideCacheKey = resolveCommittedSlideCacheKey({ structureLens: props.structureLens, activeSlideId: props.activeSlide.id, customRawHtml: props.customRawHtml, activeTabId: props.activeTab.id, selectedNodeId: props.selectedNodeId, activeSubState, locale });
  const bridge = useSandboxedIframeBridge({
    projectId: props.projectId, activeTabId: props.activeTab.id, selectedNodeId: props.selectedNodeId, selectedNodeKey: props.selectedNodeKey,
    structureLens: props.structureLens, activeSlideId: props.activeSlide.id, activeSubState, effectiveCustomHtml, rawHtml, subStateLabels,
    onQuoteText: props.onQuoteText, committedSlideCacheKey, pinnedSlideIds: props.pinnedSlideIds, onDeckProtocolEvent: combinedDeckProtocolEvent,
    onRegionClick: (selector, label, ffId) => { if (ffId) { actionsRef.current?.setPrefillFfId(ffId); if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:active-element-selected", { detail: { ffId } })); } props.onRegionClick(selector, label); },
    onSpatialTargetSelect: (target) => spatialSelectRef.current?.(target), onNavigateScreen: props.onNavigateScreen,
  });
  const handleSelectSubState = useCallback((v: FixtureVariant) => { setLocalSubState(v); bridge.postFixtureHydrate(v); props.onSelectSubState?.(v); }, [bridge, props]);
  const { actions, nodeBadgeKey, routeBadge, visiblePins } = usePaneCommentsAndBridgeSync(props, bridge, handleSelectSubState, deckSlideCountRef);
  actionsRef.current = actions;
  const { spatial, handleApplyInlineHtml, wrappedSrcDoc } = usePaneSpatialAndApply({ props, bridge, actions, setHtmlEditorError, setLocalCustomRawHtml, rawHtml, subStateLabels, t });
  spatialSelectRef.current = spatial.handleSpatialTargetSelect;
  const handleSelectDensityScale = useCallback((scale: DensityScalePreset) => { setDensityScale(scale); bridge.postDensityScale(scale); }, [bridge]);
  const handleToggleReducedMotion = useCallback(() => { setIsReducedMotionEmulated((prev) => { const next = !prev; bridge.postReducedMotion(next); return next; }); }, [bridge]);
  const baselineRawHtml = useRawPreviewHtml(props, activeSubState, undefined);
  const baselineSrcDoc = useMemo(() => wrapUserHtmlSrcDoc(baselineRawHtml, { epoch: bridge.epoch, bootSecret: bridge.bootSecret, artifactSha256: bridge.artifactSha256, subStateLabels }), [baselineRawHtml, bridge.artifactSha256, bridge.bootSecret, bridge.epoch, subStateLabels]);
  useSampleFixtureSyncEffect({ projectId: props.projectId, selectedNodeId: props.selectedNodeId, postFixtureHydrate: bridge.postFixtureHydrate, setLocalSubState, onSelectSubState: props.onSelectSubState });
  const live3d = useLive3dPreviewController({ projectId: props.projectId, selectedNodeId: props.selectedNodeId, activeSlideId: props.activeSlide.id, rawHtml, onQuoteText: props.onQuoteText, onSyncToMainChat: props.onSyncToMainChat, setPrefillFfId: actions.setPrefillFfId });
  useWindowStageEventListeners({ selectedNodeKey: props.selectedNodeKey, bridge, live3d, handleSelectDensityScale, setIsReducedMotionEmulated, setAppliedWebglStageFx });
  const live3dUi = useLive3dControlsModel(live3d, appliedWebglStageFx);
  return {
    t, locale, activeSubState, htmlEditorError, setHtmlEditorError, isCommentsDrawerOpen, setIsCommentsDrawerOpen,
    densityScale, handleSelectDensityScale, isLiveCompareSplit, isComparingOriginal, setIsComparingOriginal,
    handleToggleLiveCompare: useCallback(() => setIsLiveCompareSplit((v) => !v), []), isReducedMotionEmulated, handleToggleReducedMotion,
    baselineSrcDoc, bridge: { ...bridge, protocolError: bridge.protocolError || deckWarning }, actions, spatial,
    handleApplyInlineHtml, wrappedSrcDoc, nodeBadgeKey, routeBadge, visiblePins, live3d, rawHtml,
    appliedWebglStageFx, dismissWebglStageFx: () => setAppliedWebglStageFx(null), ...live3dUi,
  };
}
