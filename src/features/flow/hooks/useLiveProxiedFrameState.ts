// @story 17.8
// @implements AC-05, AC-06 (Live Proxied 3D Frame State & Fiber Bridge Hook)
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { apiLivePreview, parseReactFiberMessage } from "../../../api/live-preview";
import type { ReactFiberSelectionEvent, VerifyLiveResponse } from "../../../lib/validations/live-preview";
import type { Live3dExternalActions, LiveProxiedPreviewFrameProps } from "../components/Live3dSubcomponents";
import { isSafePreviewUrl } from "../components/livePreviewUrlHelpers";
import { claimLivePreviewSlot, releaseLivePreviewSlot } from "./livePreviewSlotRegistry";
import { stopLivePreviewSession } from "./useLive3dPreviewController";

const LOOPBACK_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;

function isTrustedLoopbackOrigin(origin: string): boolean {
  if (!origin) return false;
  if (typeof window !== "undefined" && origin === window.location.origin) return true;
  return LOOPBACK_ORIGIN_RE.test(origin);
}

function buildVerifyErrorResult(previewUrl: string, err: unknown): VerifyLiveResponse {
  const msg = err instanceof Error ? err.message : "Verify request failed";
  return { status: "FAIL", previewUrl, has3dFx: true, shannonEntropy: 0, idlePixelDelta: 0, overflowX: 0, consoleErrorCount: 1, consoleErrors: [msg], buttonChecksTotal: 0, buttonChecksPassed: 0, message: msg };
}

function useFiberMessageListener(sessionId: string, bridgeSecret: string, iframeRef: RefObject<HTMLIFrameElement | null>) {
  const [selectedFiber, setSelectedFiber] = useState<ReactFiberSelectionEvent | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (ev: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || ev.source !== targetWindow) return;
      if (ev.origin !== "null" && !isTrustedLoopbackOrigin(ev.origin)) return;
      const parsed = parseReactFiberMessage(ev.data, sessionId, bridgeSecret);
      if (parsed) setSelectedFiber(parsed);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [bridgeSecret, iframeRef, sessionId]);
  return { selectedFiber, setSelectedFiber };
}

function useLiveFrameActionSync(opts: {
  inspectMode: boolean; verifying: boolean; showUrlBar: boolean;
  onInspectModeChange?: (v: boolean) => void; onVerifyingChange?: (v: boolean) => void;
  onShowUrlBarChange?: (v: boolean) => void; onRegisterActions?: (actions: Live3dExternalActions | null) => void;
  toggleInspect: () => void; toggleUrlBar: () => void; verifyChrome: () => void; backTo2d: () => void;
}) {
  const { inspectMode, verifying, showUrlBar, onInspectModeChange, onVerifyingChange, onShowUrlBarChange, onRegisterActions, toggleInspect, toggleUrlBar, verifyChrome, backTo2d } = opts;
  useEffect(() => { onInspectModeChange?.(inspectMode); }, [inspectMode, onInspectModeChange]);
  useEffect(() => { onVerifyingChange?.(verifying); }, [verifying, onVerifyingChange]);
  useEffect(() => { onShowUrlBarChange?.(showUrlBar); }, [showUrlBar, onShowUrlBarChange]);
  useEffect(() => {
    if (!onRegisterActions) return;
    onRegisterActions({ toggleInspect, toggleUrlBar, verifyChrome, backTo2d });
    return () => onRegisterActions(null);
  }, [backTo2d, onRegisterActions, toggleInspect, toggleUrlBar, verifyChrome]);
}

function useInspectBridgeControls(opts: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  previewUrl: string;
  sessionId: string;
  bridgeSecret: string;
}) {
  const { iframeRef, previewUrl, sessionId, bridgeSecret } = opts;
  const [inspectMode, setInspectMode] = useState(false);
  const inspectModeRef = useRef(inspectMode);
  inspectModeRef.current = inspectMode;
  const postInspectMode = useCallback((enabled: boolean) => {
    if (!isSafePreviewUrl(previewUrl)) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "COWOK_SET_INSPECT_MODE", sessionId, bridgeSecret, enabled },
      "*"
    );
  }, [bridgeSecret, iframeRef, previewUrl, sessionId]);
  const toggleInspect = useCallback(() => {
    const next = !inspectMode;
    inspectModeRef.current = next;
    setInspectMode(next);
    postInspectMode(next);
  }, [inspectMode, postInspectMode]);
  const handleIframeLoad = useCallback(() => {
    if (inspectModeRef.current) postInspectMode(true);
  }, [postInspectMode]);
  return { inspectMode, toggleInspect, handleIframeLoad };
}

function useOwnedLiveSlot(opts: {
  slotId?: string;
  slotOwnerToken?: symbol;
  onBackTo2d: () => void;
}) {
  const autoSlotId = useId();
  const resolvedSlotId = opts.slotId || `live-3d-slot-${autoSlotId}`;
  const localOwnerRef = useRef<symbol>(Symbol("live-3d-frame"));
  const ownerToken = opts.slotOwnerToken ?? localOwnerRef.current;
  const demoteRef = useRef(opts.onBackTo2d);
  demoteRef.current = opts.onBackTo2d;

  useEffect(() => {
    if (opts.slotOwnerToken) return;
    claimLivePreviewSlot(resolvedSlotId, () => demoteRef.current(), ownerToken);
    return () => releaseLivePreviewSlot(resolvedSlotId, ownerToken);
  }, [opts.slotOwnerToken, ownerToken, resolvedSlotId]);

  return { resolvedSlotId, ownerToken };
}

export function useLiveProxiedFrameState(props: LiveProxiedPreviewFrameProps) {
  const { resolvedSlotId, ownerToken } = useOwnedLiveSlot({
    slotId: props.slotId, slotOwnerToken: props.slotOwnerToken, onBackTo2d: props.onBackTo2d,
  });
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { selectedFiber, setSelectedFiber } = useFiberMessageListener(props.sessionId, props.bridgeSecret, iframeRef);
  const inspectBridge = useInspectBridgeControls({ iframeRef, previewUrl: props.previewUrl, sessionId: props.sessionId, bridgeSecret: props.bridgeSecret });
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyLiveResponse | null>(null);
  const lastStopErrorRef = useRef<string | null>(null);

  const handleVerifyChrome = useCallback(async () => {
    setVerifying(true);
    try {
      const payload = props.externalTargetUrl ? { previewUrl: props.previewUrl } : { previewUrl: props.previewUrl, html: props.rawHtml };
      setVerifyResult(await apiLivePreview.verifyLive(props.projectId, props.screenId, payload));
    } catch (err) { setVerifyResult(buildVerifyErrorResult(props.previewUrl, err)); } finally { setVerifying(false); }
  }, [props.externalTargetUrl, props.previewUrl, props.projectId, props.rawHtml, props.screenId]);

  const handleBackTo2d = useCallback(() => {
    if (!props.slotOwnerToken) {
      releaseLivePreviewSlot(resolvedSlotId, ownerToken);
      void stopLivePreviewSession({ projectId: props.projectId, screenId: props.screenId, lastErrorRef: lastStopErrorRef });
    }
    props.onBackTo2d();
  }, [ownerToken, props, resolvedSlotId]);

  const toggleUrlBar = useCallback(() => setShowUrlBar((v) => !v), []);
  const triggerVerifyChrome = useCallback(() => { void handleVerifyChrome(); }, [handleVerifyChrome]);
  useLiveFrameActionSync({
    inspectMode: inspectBridge.inspectMode, verifying, showUrlBar,
    onInspectModeChange: props.onInspectModeChange, onVerifyingChange: props.onVerifyingChange,
    onShowUrlBarChange: props.onShowUrlBarChange, onRegisterActions: props.onRegisterActions,
    toggleInspect: inspectBridge.toggleInspect, toggleUrlBar, verifyChrome: triggerVerifyChrome, backTo2d: handleBackTo2d,
  });

  return {
    resolvedSlotId, iframeRef, inspectMode: inspectBridge.inspectMode,
    selectedFiber, setSelectedFiber, showUrlBar, setShowUrlBar, verifying, verifyResult, setVerifyResult,
    toggleInspect: inspectBridge.toggleInspect, handleIframeLoad: inspectBridge.handleIframeLoad, handleVerifyChrome, handleBackTo2d,
  };
}
