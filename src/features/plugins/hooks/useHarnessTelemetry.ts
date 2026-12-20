// @story 16.3
// @implements AC-04, AC-05 (Local Harness Telemetry & Sanitized Ticket Preview State Hook)
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchCacheMissInspector, fetchFinopsCounterfactual, fetchSessionMetrics } from "../../../api/harness-telemetry";
import { apiPluginCenter, type PluginEcosystemClient } from "../../../api/plugin-center";
import type {
  CacheMissInspectorData, CacheMissInspectorResponse, DiagnosticStage,
  FinopsCounterfactualData, FinopsCounterfactualResponse, HarnessMetricsData,
  HarnessMetricsScope, SanitizedTicketPreviewData, SessionMetricsData, SessionMetricsResponse,
} from "../../../lib/validations/harness-telemetry";

export type HarnessTelemetryPort = Pick<
  PluginEcosystemClient,
  "getHarnessMetrics" | "previewSanitizedDiagnosticTicket" | "submitSanitizedDiagnosticTicket"
>;

export interface UseHarnessTelemetryOptions {
  projectId: string;
  initialScope?: HarnessMetricsScope;
  initialMetrics?: HarnessMetricsData | null;
  initialPreview?: SanitizedTicketPreviewData | null;
  port?: HarnessTelemetryPort;
}

export interface SubmitTicketReceipt {
  ticketId: string;
  queued: boolean;
  blockedReason?: string;
}

function toErrMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

async function fetchPreviewPayload(
  port: HarnessTelemetryPort,
  projectId: string,
  noteText: string,
  stage: DiagnosticStage
): Promise<SanitizedTicketPreviewData> {
  const res = await port.previewSanitizedDiagnosticTicket({
    projectId: projectId.trim() || undefined,
    stage,
    note: noteText.trim() || undefined,
  });
  return res.data;
}

async function submitConfirmedTicket(
  port: HarnessTelemetryPort,
  projectId: string,
  preview: SanitizedTicketPreviewData
): Promise<SubmitTicketReceipt> {
  const res = await port.submitSanitizedDiagnosticTicket({
    projectId: projectId.trim() || undefined,
    signature: preview.signature,
    scrubbedNote: preview.scrubbedNote.trim() || "Diagnostic check",
    confirmed: true,
  });
  return res.data;
}

function useTicketPreviewLoader(
  projectId: string,
  port: HarnessTelemetryPort,
  initialPreview: SanitizedTicketPreviewData | null
) {
  const [preview, setPreview] = useState<SanitizedTicketPreviewData | null>(initialPreview);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const seqRef = useRef(0);

  const loadPreview = useCallback(
    async (noteOverride?: string, stage: DiagnosticStage = "QC_AUDIT") => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const data = await fetchPreviewPayload(port, projectId, noteOverride ?? noteDraft, stage);
        if (seqRef.current === seq) {
          setPreview(data);
          setConfirmed(false);
        }
      } catch (err) {
        if (seqRef.current === seq) setPreviewError(toErrMessage(err, "Failed to preview diagnostic ticket"));
      } finally {
        if (seqRef.current === seq) setPreviewLoading(false);
      }
    },
    [noteDraft, port, projectId]
  );

  return { preview, previewLoading, previewError, setPreviewError, noteDraft, setNoteDraft, confirmed, setConfirmed, loadPreview };
}

function useTicketDrawerState(
  projectId: string,
  port: HarnessTelemetryPort,
  initialPreview: SanitizedTicketPreviewData | null
) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<SubmitTicketReceipt | null>(null);
  const loader = useTicketPreviewLoader(projectId, port, initialPreview);

  const openPreviewDrawer = useCallback(async () => {
    setDrawerOpen(true);
    setSubmitResult(null);
    loader.setConfirmed(false);
    await loader.loadPreview();
  }, [loader]);

  const submitTicket = useCallback(async () => {
    if (!loader.preview || !loader.confirmed || submitting) return;
    setSubmitting(true);
    loader.setPreviewError(null);
    try {
      setSubmitResult(await submitConfirmedTicket(port, projectId, loader.preview));
    } catch (err) {
      loader.setPreviewError(toErrMessage(err, "Failed to submit sanitized ticket"));
    } finally {
      setSubmitting(false);
    }
  }, [loader, port, projectId, submitting]);

  return {
    drawerOpen,
    preview: loader.preview,
    previewLoading: loader.previewLoading,
    previewError: loader.previewError,
    noteDraft: loader.noteDraft,
    confirmed: loader.confirmed,
    submitting,
    submitResult,
    setNoteDraft: loader.setNoteDraft,
    setConfirmed: loader.setConfirmed,
    loadPreview: loader.loadPreview,
    openPreviewDrawer,
    closePreviewDrawer: () => setDrawerOpen(false),
    submitTicket,
  };
}

function resolveEffectiveScope(scope: HarnessMetricsScope, projectId?: string): HarnessMetricsScope {
  return scope === "project" && !projectId?.trim() ? "global" : scope;
}

export function useHarnessTelemetry(opts: UseHarnessTelemetryOptions) {
  const port = opts.port ?? apiPluginCenter;
  const [scope, setScopeState] = useState<HarnessMetricsScope>(
    resolveEffectiveScope(opts.initialScope ?? "project", opts.projectId)
  );
  const [metrics, setMetrics] = useState<HarnessMetricsData | null>(opts.initialMetrics ?? null);
  const [loading, setLoading] = useState(opts.initialMetrics === undefined);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);
  const skipInitialFetchRef = useRef(opts.initialMetrics !== undefined);

  const fetchMetrics = useCallback(async (targetScope: HarnessMetricsScope) => {
    const effectiveScope = resolveEffectiveScope(targetScope, opts.projectId);
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await port.getHarnessMetrics({
        scope: effectiveScope,
        projectId: effectiveScope === "project" ? opts.projectId : undefined,
      });
      if (reqSeqRef.current === seq) setMetrics(res.data);
    } catch (err) {
      if (reqSeqRef.current === seq) setError(toErrMessage(err, "Failed to load harness telemetry"));
    } finally {
      if (reqSeqRef.current === seq) setLoading(false);
    }
  }, [opts.projectId, port]);

  useEffect(() => {
    if (skipInitialFetchRef.current) { skipInitialFetchRef.current = false; return; }
    void fetchMetrics(scope);
  }, [fetchMetrics, scope]);

  const setScope = useCallback((next: HarnessMetricsScope) => {
    skipInitialFetchRef.current = false;
    setScopeState(next);
  }, []);
  const ticket = useTicketDrawerState(opts.projectId, port, opts.initialPreview ?? null);
  return { scope, metrics, loading, error, setScope, refresh: () => fetchMetrics(scope), ticket };
}

export const TENANT_HUD_STORAGE_KEY = "cowok.tenantAdvancedHudEnabled";
export const TENANT_HUD_CHANGE_EVENT = "cowok:tenant-advanced-hud-changed";
export type TenantHudTab = "hud" | "misses" | "finops";

export interface TenantAdvancedHudPort {
  fetchSessionMetrics: (sessionId: string) => Promise<SessionMetricsResponse>;
  fetchCacheMissInspector: (sessionId: string) => Promise<CacheMissInspectorResponse>;
  fetchFinopsCounterfactual: (sessionId?: string) => Promise<FinopsCounterfactualResponse>;
}

export interface UseTenantAdvancedHudOptions {
  activeSessionId: string;
  port?: TenantAdvancedHudPort;
  initialTab?: TenantHudTab;
}

interface TenantHudDataBundle {
  loadedSessionId: string | null;
  sessionMetrics: SessionMetricsData | null;
  cacheMisses: CacheMissInspectorData | null;
  finops: FinopsCounterfactualData | null;
  metricsError: string | null;
  missesError: string | null;
  finopsError: string | null;
}

const EMPTY_HUD_DATA: TenantHudDataBundle = {
  loadedSessionId: null,
  sessionMetrics: null,
  cacheMisses: null,
  finops: null,
  metricsError: null,
  missesError: null,
  finopsError: null,
};
const DEFAULT_TENANT_HUD_PORT: TenantAdvancedHudPort = { fetchSessionMetrics, fetchCacheMissInspector, fetchFinopsCounterfactual };

export function readTenantHudOptIn(): boolean {
  if (typeof window === "undefined") return false;
  try { return window.localStorage.getItem(TENANT_HUD_STORAGE_KEY) === "true"; } catch { return false; }
}

export function writeTenantHudOptIn(next: boolean): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(TENANT_HUD_STORAGE_KEY, next ? "true" : "false"); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent<boolean>(TENANT_HUD_CHANGE_EVENT, { detail: next })); } catch { /* ignore */ }
}

export function useTenantAdvancedHudEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(readTenantHudOptIn);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      setEnabledState(typeof detail === "boolean" ? detail : readTenantHudOptIn());
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === TENANT_HUD_STORAGE_KEY) setEnabledState(readTenantHudOptIn());
    };
    window.addEventListener(TENANT_HUD_CHANGE_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TENANT_HUD_CHANGE_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const setEnabled = useCallback((next: boolean) => {
    writeTenantHudOptIn(next);
    setEnabledState(next);
  }, []);
  return [enabled, setEnabled];
}

function unwrapSettled<T>(
  result: PromiseSettledResult<{ data: T }>,
  fallbackError: string
): { data: T | null; error: string | null } {
  if (result.status === "fulfilled") return { data: result.value.data, error: null };
  return { data: null, error: toErrMessage(result.reason, fallbackError) };
}

async function loadTenantHudData(port: TenantAdvancedHudPort, sid: string): Promise<TenantHudDataBundle> {
  if (!sid) {
    const [finopsRes] = await Promise.allSettled([port.fetchFinopsCounterfactual(undefined)]);
    const finops = unwrapSettled(finopsRes, "Failed to load counterfactual FinOps");
    return { ...EMPTY_HUD_DATA, loadedSessionId: "", finops: finops.data, finopsError: finops.error };
  }
  const [mRes, cRes, fRes] = await Promise.allSettled([
    port.fetchSessionMetrics(sid),
    port.fetchCacheMissInspector(sid),
    port.fetchFinopsCounterfactual(sid),
  ]);
  const m = unwrapSettled(mRes, "Failed to load session KV-cache metrics");
  const c = unwrapSettled(cRes, "Failed to load cache-miss inspector");
  const f = unwrapSettled(fRes, "Failed to load counterfactual FinOps");
  return {
    loadedSessionId: sid,
    sessionMetrics: m.data,
    cacheMisses: c.data,
    finops: f.data,
    metricsError: m.error,
    missesError: c.error,
    finopsError: f.error,
  };
}

function selectActiveTabError(
  activeTab: TenantHudTab,
  bundle: Pick<TenantHudDataBundle, "metricsError" | "missesError" | "finopsError">
): string | null {
  if (activeTab === "hud") return bundle.metricsError;
  if (activeTab === "misses") return bundle.missesError;
  return bundle.finopsError;
}

export function useTenantAdvancedHud(opts: UseTenantAdvancedHudOptions) {
  const portRef = useRef<TenantAdvancedHudPort>(opts.port ?? DEFAULT_TENANT_HUD_PORT);
  portRef.current = opts.port ?? DEFAULT_TENANT_HUD_PORT;
  const sid = opts.activeSessionId.trim();
  const [enabled, setEnabledGlobal] = useTenantAdvancedHudEnabled();
  const [activeTab, setActiveTab] = useState<TenantHudTab>(opts.initialTab ?? "hud");
  const [data, setData] = useState<TenantHudDataBundle>(EMPTY_HUD_DATA);
  const [loading, setLoading] = useState<boolean>(false);
  const reqSeqRef = useRef(0);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledGlobal(next);
    if (!next) { reqSeqRef.current += 1; setData(EMPTY_HUD_DATA); setLoading(false); }
  }, [setEnabledGlobal]);

  const refresh = useCallback(async () => {
    if (!enabled) { setData(EMPTY_HUD_DATA); setLoading(false); return; }
    const seq = ++reqSeqRef.current;
    setData(EMPTY_HUD_DATA);
    setLoading(true);
    const next = await loadTenantHudData(portRef.current, sid);
    if (reqSeqRef.current === seq) { setData(next); setLoading(false); }
  }, [enabled, sid]);

  useEffect(() => { if (enabled) void refresh(); }, [enabled, refresh]);
  useEffect(() => () => { reqSeqRef.current += 1; }, []);

  const scoped = data.loadedSessionId === sid ? data : EMPTY_HUD_DATA;
  const effectiveLoading = loading || (enabled && data.loadedSessionId !== sid);
  const error = selectActiveTabError(activeTab, scoped);
  return {
    enabled,
    setEnabled,
    activeTab,
    setActiveTab,
    hasActiveSession: sid.length > 0,
    ...scoped,
    loading: effectiveLoading,
    error,
    refresh,
  };
}
