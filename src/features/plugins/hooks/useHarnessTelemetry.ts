// @story 16.3
// @implements AC-04, AC-05 (Local Harness Telemetry & Sanitized Ticket Preview State Hook)
import { useCallback, useEffect, useRef, useState } from "react";
import { apiPluginCenter, type PluginEcosystemClient } from "../../../api/plugin-center";
import type {
  DiagnosticStage,
  HarnessMetricsData,
  HarnessMetricsScope,
  SanitizedTicketPreviewData,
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
