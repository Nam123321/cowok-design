// @story 17.8
// @implements AC-05, AC-06 (Live 3D Preview Controller Hook & Session Lifecycle)
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from "react";
import { apiLivePreview } from "../../../api/live-preview";
import { detect3dSignalsFromHtml, type ReactFiberSelectionEvent, type StartLivePreviewResponse } from "../../../lib/validations/live-preview";
import { claimLivePreviewSlot, getActiveLivePreviewSlotId, releaseLivePreviewSlot } from "./livePreviewSlotRegistry";

const LIVE_3D_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function formatFiberSelectionSummary(selection: ReactFiberSelectionEvent): string {
  const sourcePart = selection.debugSource?.fileName
    ? `${selection.debugSource.fileName}${typeof selection.debugSource.lineNumber === "number" ? `:${selection.debugSource.lineNumber}` : ""}`
    : selection.selector;
  const loc = sourcePart ? ` @ ${sourcePart}` : "";
  const propsPart = selection.propsSummary ? ` props: ${selection.propsSummary}` : "";
  const textPart = selection.textPreview ? ` — "${selection.textPreview}"` : "";
  return `[<${selection.componentName} />${loc}]${propsPart}${textPart}`;
}

export async function stopLivePreviewSession(opts: { projectId: string; screenId: string; lastErrorRef?: MutableRefObject<string | null> }): Promise<boolean> {
  try {
    const res = await apiLivePreview.stopLivePreview(opts.projectId, opts.screenId);
    if (opts.lastErrorRef) opts.lastErrorRef.current = res.stopped ? null : null;
    return true;
  } catch (err) {
    if (opts.lastErrorRef) opts.lastErrorRef.current = err instanceof Error ? err.message : "stop_live_preview_failed";
    return false;
  }
}

function useDetect3dConfirmation(opts: { enabled: boolean; resolvedProjectId: string; resolvedScreenId: string; rawHtml: string }) {
  const { enabled, resolvedProjectId, resolvedScreenId, rawHtml } = opts;
  const [backendHas3dFx, setBackendHas3dFx] = useState<boolean | null>(null);
  useEffect(() => {
    setBackendHas3dFx(null);
    if (!enabled || typeof fetch !== "function") return;
    let cancelled = false;
    const confirm = async () => {
      try {
        const res = await apiLivePreview.detect3d(resolvedProjectId, resolvedScreenId, { html: rawHtml });
        if (!cancelled) setBackendHas3dFx(res.has3dFx);
      } catch {
        if (!cancelled) setBackendHas3dFx(null);
      }
    };
    void confirm();
    return () => { cancelled = true; };
  }, [enabled, rawHtml, resolvedProjectId, resolvedScreenId]);
  return backendHas3dFx;
}

function useLive3dSessionLifecycle(slotId: string, ownerToken: symbol, resolvedProjectId: string, resolvedScreenId: string) {
  const [session, setSession] = useState<StartLivePreviewResponse | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<StartLivePreviewResponse | null>(null);
  const lastStopErrorRef = useRef<string | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    setSession(null);
    setError(null);
    releaseLivePreviewSlot(slotId, ownerToken);
    return () => {
      releaseLivePreviewSlot(slotId, ownerToken);
      if (sessionRef.current) {
        sessionRef.current = null;
        void stopLivePreviewSession({ projectId: resolvedProjectId, screenId: resolvedScreenId, lastErrorRef: lastStopErrorRef });
      }
    };
  }, [ownerToken, resolvedProjectId, resolvedScreenId, slotId]);

  const stopLive3d = useCallback(() => {
    releaseLivePreviewSlot(slotId, ownerToken);
    if (sessionRef.current) {
      sessionRef.current = null;
      void stopLivePreviewSession({ projectId: resolvedProjectId, screenId: resolvedScreenId, lastErrorRef: lastStopErrorRef });
    }
    setSession(null);
    setError(null);
  }, [ownerToken, resolvedProjectId, resolvedScreenId, slotId]);

  return { session, sessionRef, setSession, isStarting, setIsStarting, error, setError, stopLive3d, lastStopErrorRef };
}

async function executeStartLivePreview(opts: {
  slotId: string; ownerToken: symbol; targetProject: string; targetScreen: string; payload: { html?: string; externalTargetUrl?: string };
  seq: number; startSeqRef: MutableRefObject<number>; mountedRef: MutableRefObject<boolean>;
  activeTargetRef: MutableRefObject<string>; lifecycle: ReturnType<typeof useLive3dSessionLifecycle>;
}): Promise<void> {
  const { slotId, ownerToken, targetProject, targetScreen, payload, seq, startSeqRef, mountedRef, activeTargetRef, lifecycle } = opts;
  const targetKey = `${targetProject}::${targetScreen}`;
  lifecycle.setIsStarting(true);
  lifecycle.setError(null);
  claimLivePreviewSlot(slotId, () => {
    lifecycle.stopLive3d();
  }, ownerToken);
  try {
    const started = await apiLivePreview.startLivePreview(targetProject, targetScreen, payload);
    const superseded = !mountedRef.current || startSeqRef.current !== seq || getActiveLivePreviewSlotId() !== slotId || activeTargetRef.current !== targetKey;
    if (superseded) {
      await stopLivePreviewSession({ projectId: targetProject, screenId: targetScreen, lastErrorRef: lifecycle.lastStopErrorRef });
      return;
    }
    lifecycle.sessionRef.current = started;
    lifecycle.setSession(started);
  } catch (err) {
    if (mountedRef.current && startSeqRef.current === seq) {
      releaseLivePreviewSlot(slotId, ownerToken);
      lifecycle.sessionRef.current = null;
      lifecycle.setSession(null);
      lifecycle.setError(err instanceof Error ? err.message : "Failed to start live 3D preview");
    }
  } finally {
    if (mountedRef.current && startSeqRef.current === seq) lifecycle.setIsStarting(false);
  }
}

function useLive3dActionCallbacks(opts: {
  slotId: string; ownerToken: symbol; resolvedProjectId: string; resolvedScreenId: string; rawHtml: string;
  lifecycle: ReturnType<typeof useLive3dSessionLifecycle>;
  onQuoteText?: (text: string) => void; onSyncToMainChat?: (summaryText: string) => void; setPrefillFfId: (ffId: string) => void;
}) {
  const { slotId, ownerToken, resolvedProjectId, resolvedScreenId, rawHtml, lifecycle, onQuoteText, onSyncToMainChat, setPrefillFfId } = opts;
  const mountedRef = useRef(true);
  const startSeqRef = useRef(0);
  const activeTargetRef = useRef(`${resolvedProjectId}::${resolvedScreenId}`);
  activeTargetRef.current = `${resolvedProjectId}::${resolvedScreenId}`;
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const startWithPayload = useCallback((payload: { html?: string; externalTargetUrl?: string }) => {
    const seq = ++startSeqRef.current;
    return executeStartLivePreview({ slotId, ownerToken, targetProject: resolvedProjectId, targetScreen: resolvedScreenId, payload, seq, startSeqRef, mountedRef, activeTargetRef, lifecycle });
  }, [lifecycle, ownerToken, resolvedProjectId, resolvedScreenId, slotId]);
  const toggleLive3d = useCallback(() => {
    if (lifecycle.session) {
      lifecycle.stopLive3d();
      return;
    }
    void startWithPayload({ html: rawHtml });
  }, [lifecycle, rawHtml, startWithPayload]);
  const connectExternalUrl = useCallback((url: string) => startWithPayload({ externalTargetUrl: url }), [startWithPayload]);
  const forwardFiberSelection = useCallback((sel: ReactFiberSelectionEvent) => {
    const summary = formatFiberSelectionSummary(sel);
    onQuoteText?.(summary);
    onSyncToMainChat?.(summary);
    setPrefillFfId(sel.selector || sel.componentName);
  }, [onQuoteText, onSyncToMainChat, setPrefillFfId]);
  return { toggleLive3d, connectExternalUrl, forwardFiberSelection };
}

export function useLive3dPreviewController(opts: {
  projectId?: string; selectedNodeId?: string | null; activeSlideId: string; rawHtml: string;
  onQuoteText?: (text: string) => void; onSyncToMainChat?: (summaryText: string) => void; setPrefillFfId: (ffId: string) => void;
}) {
  const slotId = useId();
  const ownerTokenRef = useRef<symbol>(Symbol("live-3d-controller"));
  const resolvedProjectId = opts.projectId?.trim() || "local";
  const resolvedScreenId = opts.selectedNodeId?.trim() || opts.activeSlideId || "default";
  const clientDetection = useMemo(() => detect3dSignalsFromHtml(opts.rawHtml), [opts.rawHtml]);
  const backendEnabled = Boolean(clientDetection.has3dFx && opts.projectId && LIVE_3D_UUID_RE.test(opts.projectId));
  const backendHas3dFx = useDetect3dConfirmation({ enabled: backendEnabled, resolvedProjectId, resolvedScreenId, rawHtml: opts.rawHtml });
  const lifecycle = useLive3dSessionLifecycle(slotId, ownerTokenRef.current, resolvedProjectId, resolvedScreenId);
  const actions = useLive3dActionCallbacks({
    slotId, ownerToken: ownerTokenRef.current, resolvedProjectId, resolvedScreenId, rawHtml: opts.rawHtml, lifecycle,
    onQuoteText: opts.onQuoteText, onSyncToMainChat: opts.onSyncToMainChat, setPrefillFfId: opts.setPrefillFfId,
  });
  return {
    slotId, slotOwnerToken: ownerTokenRef.current, resolvedProjectId, resolvedScreenId,
    has3dFx: backendHas3dFx ?? clientDetection.has3dFx,
    session: lifecycle.session, isStarting: lifecycle.isStarting, error: lifecycle.error,
    stopLive3d: lifecycle.stopLive3d, ...actions,
  };
}
