// @story 04.1, 04.5, 05.1
// @implements AC-01, AC-02, AC-03, AC-04
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import { useFormatter } from "../../../hooks/useFormatter";
import type { IframeToHostDeckMessage } from "../../../lib/validations/presentation";
import { validateUserHtmlPayload, wrapUserHtmlSrcDoc } from "../utils/html-sandbox-wrapper";
import type { useSandboxedIframeBridge } from "../hooks/useSandboxedIframeBridge";
import { useStageSpatialController } from "../hooks/useStageSpatialController";
import { usePreviewPaneActions } from "../hooks/usePreviewPaneActions";
import type { FixtureVariant } from "../../../lib/validations/screen-fixture";
import {
  INVALID_HTML_MSG_MAP,
  type CompanionLiveHtmlRightPaneProps,
  type useLocalizedSubStateLabels,
} from "./companionLiveHtmlTypes";

function usePaneInlineApplyHandler(deps: {
  props: CompanionLiveHtmlRightPaneProps;
  postApplyHtml: (html: string) => void;
  setHtmlEditorError: (err: string | null) => void;
  setLocalCustomRawHtml: (h: string) => void;
  t: (k: string, f: string) => string;
}) {
  const { props, postApplyHtml, setHtmlEditorError, setLocalCustomRawHtml, t } = deps;
  return useCallback(() => {
    const check = validateUserHtmlPayload(props.inlineCodeText);
    if (!check.valid) {
      const e = INVALID_HTML_MSG_MAP[check.reason ?? "invalid_html"];
      setHtmlEditorError(t(e.key, e.fallback));
      return;
    }
    setHtmlEditorError(null);
    if (!props.onApplyHtml) {
      postApplyHtml(props.inlineCodeText);
      setLocalCustomRawHtml(props.inlineCodeText);
      props.onToggleInlineCode();
      return;
    }
    Promise.resolve(props.onApplyHtml(props.inlineCodeText)).then((applied) => {
      if (applied === null) {
        setHtmlEditorError(t("presentation.error.mxssBlocked", "HTML blocked by server mXSS / CSS security sanitizer."));
        return;
      }
      postApplyHtml(typeof applied === "string" ? applied : props.inlineCodeText);
    }).catch((err) => {
      setHtmlEditorError(err instanceof Error && err.message ? err.message : t("presentation.error.mxssBlocked", "HTML blocked by server mXSS / CSS security sanitizer."));
    });
  }, [postApplyHtml, props, setHtmlEditorError, setLocalCustomRawHtml, t]);
}

export function useDeckProtocolCallback(onChangeSlideIndex?: (index: number) => void) {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [deckWarning, setDeckWarning] = useState<string | null>(null);
  const deckSlideCountRef = useRef<number>(0);
  const lastReportedSlideIdxRef = useRef<number | null>(null);
  const handleDeckProtocolEvent = useCallback((msg: IframeToHostDeckMessage) => {
    if (msg.type === "DECK_PROTOCOL_INIT") {
      deckSlideCountRef.current = msg.slideCount;
      lastReportedSlideIdxRef.current = null;
      setDeckWarning(null);
      return;
    }
    if (msg.type === "SLIDE_CHANGE") {
      setDeckWarning(null);
      if (deckSlideCountRef.current > 1 && lastReportedSlideIdxRef.current !== msg.slideIndex) {
        lastReportedSlideIdxRef.current = msg.slideIndex;
        onChangeSlideIndex?.(msg.slideIndex);
      }
      return;
    }
    if (msg.type === "SLIDE_OVERFLOW_WARN") {
      const overflowPx = typeof msg.overflowPx === "number" ? msg.overflowPx : Math.max(0, Math.round(msg.scrollHeight - msg.clientHeight));
      if (overflowPx <= 0 || msg.scrollHeight <= msg.clientHeight) { setDeckWarning(null); return; }
      setDeckWarning(`${t("presentation.slideOverflowWarning", "Slide tràn khung hiển thị")}: #${formatNumber(msg.slideIndex + 1)} (${formatNumber(msg.scrollHeight)}px > ${formatNumber(msg.clientHeight)}px)`);
    }
  }, [formatNumber, onChangeSlideIndex, t]);
  return { deckWarning, deckSlideCountRef, handleDeckProtocolEvent };
}

export interface PaneCommentsAndBridgeSyncOpts {
  props: CompanionLiveHtmlRightPaneProps;
  bridge: ReturnType<typeof useSandboxedIframeBridge>;
  onSelectSubState: (v: FixtureVariant) => void;
  onHydrateSubState?: (v: FixtureVariant, payloadJson?: string) => void;
  deckSlideCountRef: React.MutableRefObject<number>;
  fixturesState?: [
    Record<string, string>,
    React.Dispatch<React.SetStateAction<Record<string, string>>>,
  ];
}

export function usePaneCommentsAndBridgeSync(opts: PaneCommentsAndBridgeSyncOpts) {
  const { props, bridge, onSelectSubState, onHydrateSubState, deckSlideCountRef, fixturesState } = opts;
  const {
    onRegisterDeckKeyNav, onRegisterPatchByFfId, onRegisterRender2DChart,
    onRegisterDeckBlackout, onRegisterStageSkinSwap, onRegisterStageApplyHtml, onElementRectsChange,
  } = props;
  useEffect(() => {
    const guarded = (dir: "prev" | "next" | "goto", targetIndex?: number) => {
      if (deckSlideCountRef.current > 1) bridge.postDeckKeyNav(dir, targetIndex);
    };
    onRegisterDeckKeyNav?.(guarded);
    onRegisterPatchByFfId?.(bridge.postPatchByFfId);
    onRegisterRender2DChart?.(bridge.postRender2DChart);
    onRegisterDeckBlackout?.(bridge.postDeckBlackout);
    onRegisterStageSkinSwap?.(bridge.postStageSkinSwap);
    onRegisterStageApplyHtml?.(bridge.postApplyHtml);
    return () => {
      onRegisterDeckKeyNav?.(null); onRegisterPatchByFfId?.(null); onRegisterRender2DChart?.(null);
      onRegisterDeckBlackout?.(null); onRegisterStageSkinSwap?.(null); onRegisterStageApplyHtml?.(null);
    };
  }, [bridge.postApplyHtml, bridge.postDeckBlackout, bridge.postDeckKeyNav, bridge.postPatchByFfId, bridge.postRender2DChart, bridge.postStageSkinSwap, deckSlideCountRef, onRegisterDeckBlackout, onRegisterDeckKeyNav, onRegisterPatchByFfId, onRegisterRender2DChart, onRegisterStageApplyHtml, onRegisterStageSkinSwap]);

  useEffect(() => { onElementRectsChange?.(bridge.elementRects); }, [bridge.elementRects, onElementRectsChange]);

  const actions = usePreviewPaneActions({
    projectId: props.projectId, selectedNodeId: props.selectedNodeId, artifactSha256: bridge.artifactSha256,
    elementRects: bridge.elementRects, postFixtureHydrate: bridge.postFixtureHydrate,
    onSetViewportPreset: props.onSetViewportPreset, onSelectSubState, onHydrateSubState, isReadOnly: props.isReadOnly,
    fixturesState,
  });
  const nodeBadgeKey = props.selectedNodeKey || props.selectedNodeId || props.activeSlide.code.split(" ")[0];
  const routeBadge = `${props.activeTab.title}#${props.structureLens === "userflow" ? nodeBadgeKey : props.activeSlide.code.split(" ")[0]}`;
  const visiblePins = actions.comments.filter((c) => Boolean(bridge.elementRects[c.elementFfId]?.width && bridge.elementRects[c.elementFfId]?.height));
  return { actions, nodeBadgeKey, routeBadge, visiblePins };
}

export function usePaneSpatialAndApply(opts: {
  props: CompanionLiveHtmlRightPaneProps;
  bridge: ReturnType<typeof useSandboxedIframeBridge>;
  actions: ReturnType<typeof usePreviewPaneActions>;
  setHtmlEditorError: (err: string | null) => void;
  setLocalCustomRawHtml: (h: string) => void;
  rawHtml: string;
  subStateLabels: ReturnType<typeof useLocalizedSubStateLabels>;
  t: (k: string, f: string) => string;
}) {
  const { props, bridge, actions, t } = opts;
  const spatial = useStageSpatialController({
    projectId: props.projectId, selectedNodeId: props.selectedNodeId, activeSlideId: props.activeSlide.id,
    structureLens: props.structureLens, pointerMode: props.pointerMode, isLeftStructureHidden: props.isLeftStructureHidden,
    isLeftDagFocused: props.isLeftDagFocused, isReadOnly: props.isReadOnly, artifactSha256: bridge.artifactSha256,
    actions, postPatchByFfId: bridge.postPatchByFfId, onCmsInlineFieldEdit: props.onCmsInlineFieldEdit,
    onOpenRegionCmsEdit: props.onOpenRegionCmsEdit,
    onOpenQuickVariations: (ffId) => {
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:open-quick-variations", { detail: { ffId, mode: "layout" } }));
    },
    onLinkToDag: props.onLinkToDag,
    onHighlightRegion: (selector) => props.onRegionClick(selector, selector),
  });
  const handleApplyInlineHtml = usePaneInlineApplyHandler({ props, postApplyHtml: bridge.postApplyHtml, setHtmlEditorError: opts.setHtmlEditorError, setLocalCustomRawHtml: opts.setLocalCustomRawHtml, t });
  const isolatedThemeMode = (props.stageSkin ?? "sketch-paper") === "sketch-paper" ? "sketch-paper" : "neutral-light";
  const wrappedSrcDoc = useMemo(() => {
    if (bridge.poolSlots.length > 0 || !bridge.bootSecret) return "";
    return wrapUserHtmlSrcDoc(opts.rawHtml, { epoch: bridge.epoch, bootSecret: bridge.bootSecret, artifactSha256: bridge.artifactSha256, subStateLabels: opts.subStateLabels, isolatedThemeMode, enableZoomGestures: props.structureLens !== "slide-cms" });
  }, [bridge.artifactSha256, bridge.bootSecret, bridge.epoch, bridge.poolSlots.length, isolatedThemeMode, opts.rawHtml, opts.subStateLabels, props.structureLens]);
  return { spatial, handleApplyInlineHtml, wrappedSrcDoc };
}
