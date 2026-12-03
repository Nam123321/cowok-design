// @story 07.2, 07.3, 15.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
import { useCallback, useEffect, useRef, useState } from "react";
import { apiSplitExport, SplitExportApiClient } from "../../api/split-export";
import { useTranslation } from "../../hooks/useTranslation";
import type {
  CanvaImportJobStatus,
  CanvaReadyExportData,
  FigmaSceneData,
} from "../../lib/validations/multi-tool-export";
import type {
  DeveloperHandoffData,
  ExportHistoryItem,
  HtmlBundleExportData,
  PptxExportData,
  PptxExportMode,
  QcGateSummary,
  VectorPdfExportData,
} from "../../lib/validations/split-export";
import {
  type CanvaOAuthSessionState,
  DEFAULT_HISTORY_LIMIT,
  DEFAULT_QC_SUMMARY,
  executeCanvaConnectImport,
  executeCanvaOAuthExchange,
  executeCanvaOAuthStart,
  executeCanvaReady,
  executeDeveloperHandoff,
  executeFigmaScene,
  executeOfflineHtml,
  executePptx,
  executeVectorPdf,
  type ExportArtifactFormat,
  type ExportRunContext,
  type FigmaPreflightErrorState,
  MAX_CANVA_POLL_ATTEMPTS,
  MAX_CANVA_POLL_DELAY_MS,
  MAX_CANVA_POLL_ERRORS,
  MIN_CANVA_POLL_DELAY_MS,
  POLL_BACKOFF_BASE,
  type SplitExportActiveFormat,
  type SplitExportErrorNotice,
  toSplitExportErrorNotice,
} from "./split-export-helpers";

export type {
  CanvaOAuthSessionState,
  FigmaPreflightErrorState,
  SplitExportActiveFormat,
  SplitExportErrorNotice,
};

export interface UseSplitExportOptions {
  projectId?: string;
  projectTitle?: string;
  previewHtml?: string;
  artifactFormat?: ExportArtifactFormat;
  enablePresenter?: boolean;
  enabled?: boolean;
  client?: SplitExportApiClient;
  autoDownload?: boolean;
}

function useExportPolicyState(projectId?: string, enabled = true) {
  const [qcGate, setQcGate] = useState<QcGateSummary>(DEFAULT_QC_SUMMARY);
  const [pptxPluginInstalled, setPptxPluginInstalled] = useState<boolean>(true);
  const [pptxComingSoon, setPptxComingSoon] = useState<boolean>(false);
  const [airgappedMode, setAirgappedMode] = useState<boolean>(false);
  const [canvaConnectPluginEnabled, setCanvaConnectPluginEnabled] = useState<boolean>(false);
  const [pptxExportMode, setPptxExportMode] = useState<PptxExportMode>("editable");
  const [history, setHistory] = useState<ExportHistoryItem[]>([]);
  const [overrideQcWarning, setOverrideQcWarning] = useState<boolean>(false);
  const [activeFormat, setActiveFormat] = useState<SplitExportActiveFormat>(null);
  const [errorNotice, setErrorNotice] = useState<SplitExportErrorNotice | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    setOverrideQcWarning(false);
    setQcGate(DEFAULT_QC_SUMMARY);
    setPptxPluginInstalled(true);
    setPptxComingSoon(false);
    setAirgappedMode(false);
    setCanvaConnectPluginEnabled(false);
    setPptxExportMode("editable");
    setHistory([]);
    setErrorNotice(null);
    setHistoryError(null);
  }, [projectId, enabled]);

  return {
    qcGate, setQcGate, pptxPluginInstalled, setPptxPluginInstalled,
    pptxComingSoon, setPptxComingSoon, airgappedMode, setAirgappedMode,
    canvaConnectPluginEnabled, setCanvaConnectPluginEnabled,
    pptxExportMode, setPptxExportMode, history, setHistory,
    overrideQcWarning, setOverrideQcWarning, activeFormat, setActiveFormat,
    errorNotice, setErrorNotice, historyError, setHistoryError,
  };
}

function useExportArtifactState(projectId?: string, enabled = true) {
  const [htmlResult, setHtmlResult] = useState<HtmlBundleExportData | null>(null);
  const [pdfResult, setPdfResult] = useState<VectorPdfExportData | null>(null);
  const [pptxResult, setPptxResult] = useState<PptxExportData | null>(null);
  const [figmaSceneResult, setFigmaSceneResult] = useState<FigmaSceneData | null>(null);
  const [figmaPreflightError, setFigmaPreflightError] = useState<FigmaPreflightErrorState | null>(null);
  const [canvaReadyResult, setCanvaReadyResult] = useState<CanvaReadyExportData | null>(null);
  const [canvaImportJob, setCanvaImportJob] = useState<CanvaImportJobStatus | null>(null);
  const [canvaRetryNonce, setCanvaRetryNonce] = useState<number>(0);
  const [canvaOAuthRequired, setCanvaOAuthRequired] = useState<boolean>(false);
  const [canvaOAuthSession, setCanvaOAuthSession] = useState<CanvaOAuthSessionState | null>(null);
  const [canvaConnected, setCanvaConnected] = useState<boolean>(false);
  const [devHandoffResult, setDevHandoffResult] = useState<DeveloperHandoffData | null>(null);

  useEffect(() => {
    setHtmlResult(null);
    setPdfResult(null);
    setPptxResult(null);
    setFigmaSceneResult(null);
    setFigmaPreflightError(null);
    setCanvaReadyResult(null);
    setCanvaImportJob(null);
    setCanvaRetryNonce(0);
    setCanvaOAuthRequired(false);
    setCanvaOAuthSession(null);
    setCanvaConnected(false);
    setDevHandoffResult(null);
  }, [projectId, enabled]);

  return {
    htmlResult, setHtmlResult, pdfResult, setPdfResult, pptxResult, setPptxResult,
    figmaSceneResult, setFigmaSceneResult, figmaPreflightError, setFigmaPreflightError,
    canvaReadyResult, setCanvaReadyResult, canvaImportJob, setCanvaImportJob,
    canvaRetryNonce, setCanvaRetryNonce, canvaOAuthRequired, setCanvaOAuthRequired,
    canvaOAuthSession, setCanvaOAuthSession, canvaConnected, setCanvaConnected,
    devHandoffResult, setDevHandoffResult,
  };
}

function useSplitExportState(projectId?: string, enabled = true) {
  const policy = useExportPolicyState(projectId, enabled);
  const artifacts = useExportArtifactState(projectId, enabled);
  return { ...policy, ...artifacts };
}

function computeCanvaPollDelayMs(job: CanvaImportJobStatus, errorCount: number): number {
  if (errorCount > 0) {
    const backoff = MIN_CANVA_POLL_DELAY_MS * Math.pow(POLL_BACKOFF_BASE, errorCount);
    return Math.min(MAX_CANVA_POLL_DELAY_MS, Math.max(MIN_CANVA_POLL_DELAY_MS, backoff));
  }
  const rawDelay = job.nextPollAt ? job.nextPollAt - Date.now() : MIN_CANVA_POLL_DELAY_MS;
  return Math.min(MAX_CANVA_POLL_DELAY_MS, Math.max(MIN_CANVA_POLL_DELAY_MS, rawDelay));
}

function applyCanvaPollFailure(params: {
  err: unknown;
  errorCount: number;
  pollCount: number;
  job: CanvaImportJobStatus;
  fallbackPollErrMsg: string;
  setErrorCount: (n: number) => void;
  setPollCount: (n: number) => void;
  setCanvaImportJob: (j: CanvaImportJobStatus | null) => void;
  setErrorNotice: (n: SplitExportErrorNotice | null) => void;
}) {
  const nextErrors = params.errorCount + 1;
  const nextPolls = params.pollCount + 1;
  params.setErrorCount(nextErrors);
  params.setPollCount(nextPolls);
  if (nextErrors >= MAX_CANVA_POLL_ERRORS || nextPolls >= MAX_CANVA_POLL_ATTEMPTS) {
    const msg = params.err instanceof Error && params.err.message ? params.err.message : params.fallbackPollErrMsg;
    params.setCanvaImportJob({ ...params.job, status: "failed_retryable", errorCode: "CANVA_POLL_FAILED" });
    params.setErrorNotice({ kind: "generic", message: msg });
  }
}

function useCanvaJobPolling(params: {
  enabled: boolean;
  projectId?: string;
  canvaImportJob: CanvaImportJobStatus | null;
  client: SplitExportApiClient;
  setCanvaImportJob: (j: CanvaImportJobStatus | null) => void;
  setErrorNotice: (n: SplitExportErrorNotice | null) => void;
  fallbackPollErrMsg: string;
}) {
  const { enabled, projectId, canvaImportJob, client, setCanvaImportJob, setErrorNotice, fallbackPollErrMsg } = params;
  const [pollCount, setPollCount] = useState(0);
  const [errorCount, setErrorCount] = useState(0);

  useEffect(() => {
    setPollCount(0);
    setErrorCount(0);
  }, [canvaImportJob?.id, projectId]);

  useEffect(() => {
    if (!enabled || !projectId || !canvaImportJob || pollCount >= MAX_CANVA_POLL_ATTEMPTS) return;
    if (!["queued", "uploading", "polling"].includes(canvaImportJob.status)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void client
        .getCanvaImportJobStatus(canvaImportJob.id, projectId, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          setErrorCount(0);
          setCanvaImportJob(res.data);
          setPollCount((c) => c + 1);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          applyCanvaPollFailure({
            err, errorCount, pollCount, job: canvaImportJob, fallbackPollErrMsg,
            setErrorCount, setPollCount, setCanvaImportJob, setErrorNotice,
          });
        });
    }, computeCanvaPollDelayMs(canvaImportJob, errorCount));
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [canvaImportJob, client, enabled, errorCount, fallbackPollErrMsg, pollCount, projectId, setCanvaImportJob, setErrorNotice]);
}

function useStaleMultiToolInvalidation(params: {
  previewHtml: string;
  resolvedTitle: string;
  setCanvaReadyResult: (d: CanvaReadyExportData | null) => void;
  setFigmaSceneResult: (d: FigmaSceneData | null) => void;
  setFigmaPreflightError: (e: FigmaPreflightErrorState | null) => void;
}) {
  const { previewHtml, resolvedTitle, setCanvaReadyResult, setFigmaSceneResult, setFigmaPreflightError } = params;
  const contentRef = useRef({ previewHtml, resolvedTitle });

  useEffect(() => {
    if (contentRef.current.previewHtml === previewHtml && contentRef.current.resolvedTitle === resolvedTitle) {
      return;
    }
    contentRef.current = { previewHtml, resolvedTitle };
    setCanvaReadyResult(null);
    setFigmaSceneResult(null);
    setFigmaPreflightError(null);
  }, [previewHtml, resolvedTitle, setCanvaReadyResult, setFigmaPreflightError, setFigmaSceneResult]);
}

interface SplitExportHistoryParams {
  projectId?: string;
  enabled: boolean;
  client: SplitExportApiClient;
  st: ReturnType<typeof useSplitExportState>;
  historyErrFallback: string;
}

function useSplitExportHistory({ projectId, enabled, client, st, historyErrFallback }: SplitExportHistoryParams) {
  const {
    setQcGate, setPptxPluginInstalled, setPptxComingSoon, setAirgappedMode,
    setCanvaConnectPluginEnabled, setHistory, setHistoryError,
  } = st;
  const qcGateRef = useRef<QcGateSummary>(st.qcGate);
  qcGateRef.current = st.qcGate;
  const inFlightHistoryRef = useRef<Promise<QcGateSummary | null> | null>(null);

  const refreshHistory = useCallback(async (signal?: AbortSignal): Promise<QcGateSummary | null> => {
    if (!projectId || !enabled) return null;
    const req = (async (): Promise<QcGateSummary | null> => {
      try {
        const res = await client.getExportHistory(projectId, DEFAULT_HISTORY_LIMIT, signal);
        if (signal?.aborted) return null;
        setHistoryError(null);
        qcGateRef.current = res.data.qcGate;
        setQcGate(res.data.qcGate);
        setPptxPluginInstalled(res.data.pptxPluginInstalled);
        setPptxComingSoon(res.data.pptxComingSoon);
        setAirgappedMode(res.data.airgappedMode);
        setCanvaConnectPluginEnabled(res.data.canvaConnectPluginEnabled);
        setHistory(res.data.items);
        return res.data.qcGate;
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) return null;
        const msg = err instanceof Error && err.message ? err.message : historyErrFallback;
        setHistoryError(msg);
        return null;
      }
    })();
    inFlightHistoryRef.current = req;
    try {
      return await req;
    } finally {
      if (inFlightHistoryRef.current === req) {
        inFlightHistoryRef.current = null;
      }
    }
  }, [
    client, enabled, historyErrFallback, projectId, setAirgappedMode,
    setCanvaConnectPluginEnabled, setHistory, setHistoryError, setPptxComingSoon,
    setPptxPluginInstalled, setQcGate,
  ]);

  useEffect(() => {
    if (!projectId || !enabled) return;
    const controller = new AbortController();
    void refreshHistory(controller.signal);
    return () => controller.abort();
  }, [enabled, projectId, refreshHistory]);

  const getLatestQcGate = useCallback(async (): Promise<QcGateSummary> => {
    if (qcGateRef.current.status === "UNSCANNED" && inFlightHistoryRef.current) {
      const fetched = await inFlightHistoryRef.current;
      if (fetched) return fetched;
    }
    return qcGateRef.current;
  }, []);

  const refreshHistoryVoid = useCallback(async () => {
    await refreshHistory();
  }, [refreshHistory]);

  return { refreshHistory: refreshHistoryVoid, getLatestQcGate };
}

function buildExportRunContext(params: {
  projectId?: string;
  resolvedTitle: string;
  previewHtml: string;
  artifactFormat?: ExportArtifactFormat;
  enablePresenter?: boolean;
  getLatestQcGate: () => Promise<QcGateSummary>;
  locale: string;
  autoDownload: boolean;
  client: SplitExportApiClient;
  t: (key: string, defaultVal?: string) => string;
  st: ReturnType<typeof useSplitExportState>;
  mapError: (err: unknown) => SplitExportErrorNotice;
  refreshHistory: () => Promise<void>;
}): ExportRunContext {
  const { projectId, resolvedTitle, previewHtml, artifactFormat, enablePresenter, getLatestQcGate, locale, autoDownload, client, t, st, mapError, refreshHistory } = params;
  return {
    projectId, resolvedTitle, previewHtml, artifactFormat, enablePresenter, overrideQcWarning: st.overrideQcWarning, getLatestQcGate, locale,
    pptxExportMode: st.pptxExportMode, canvaReadyResult: st.canvaReadyResult,
    canvaImportJob: st.canvaImportJob, canvaRetryNonce: st.canvaRetryNonce,
    canvaOAuthSession: st.canvaOAuthSession, autoDownload, client, t,
    setActiveFormat: st.setActiveFormat, setErrorNotice: st.setErrorNotice,
    setHtmlResult: st.setHtmlResult, setPdfResult: st.setPdfResult,
    setPptxResult: st.setPptxResult, setPptxPluginInstalled: st.setPptxPluginInstalled,
    setPptxExportMode: st.setPptxExportMode, setFigmaSceneResult: st.setFigmaSceneResult,
    setFigmaPreflightError: st.setFigmaPreflightError, setCanvaReadyResult: st.setCanvaReadyResult,
    setCanvaImportJob: st.setCanvaImportJob, setCanvaRetryNonce: st.setCanvaRetryNonce,
    setCanvaOAuthRequired: st.setCanvaOAuthRequired, setCanvaOAuthSession: st.setCanvaOAuthSession,
    setCanvaConnected: st.setCanvaConnected, setDevHandoffResult: st.setDevHandoffResult,
    mapError, refreshHistory,
  };
}

export function useSplitExport(options: UseSplitExportOptions) {
  const { projectId, projectTitle, previewHtml = "", artifactFormat, enablePresenter, enabled = true, client = apiSplitExport, autoDownload = true } = options;
  const { t, locale } = useTranslation();
  const resolvedTitle = projectTitle || t("splitExport.defaultProjectTitle", "Bản trình chiếu");
  const st = useSplitExportState(projectId, enabled);
  const { refreshHistory, getLatestQcGate } = useSplitExportHistory({
    projectId, enabled, client, st,
    historyErrFallback: t("splitExport.historyLoadError", "Không thể tải trạng thái kiểm tra và lịch sử xuất bản."),
  });

  useCanvaJobPolling({
    enabled, projectId, canvaImportJob: st.canvaImportJob, client,
    setCanvaImportJob: st.setCanvaImportJob, setErrorNotice: st.setErrorNotice,
    fallbackPollErrMsg: t("splitExport.canvaPollError", "Không thể cập nhật trạng thái đồng bộ Canva. Hãy thử lại."),
  });
  useStaleMultiToolInvalidation({
    previewHtml, resolvedTitle, setCanvaReadyResult: st.setCanvaReadyResult,
    setFigmaSceneResult: st.setFigmaSceneResult, setFigmaPreflightError: st.setFigmaPreflightError,
  });

  const mapError = useCallback((err: unknown) => toSplitExportErrorNotice(
    err, st.qcGate.p0Count,
    t("splitExport.genericExportError", "Không thể đóng gói tệp lúc này. Vui lòng thử lại sau giây lát."),
    (count) => st.setQcGate((prev) => ({ ...prev, status: "FAIL", p0Count: Math.max(prev.p0Count, count) }))
  ), [st.qcGate.p0Count, st.setQcGate, t]);

  const runCtx = buildExportRunContext({
    projectId, resolvedTitle, previewHtml, artifactFormat, enablePresenter, getLatestQcGate, locale, autoDownload, client, t, st, mapError, refreshHistory,
  });

  return {
    ...st,
    clearErrorNotice: () => st.setErrorNotice(null),
    refreshHistory,
    runOfflineHtmlExport: () => executeOfflineHtml(runCtx),
    runVectorPdfExport: () => executeVectorPdf(runCtx),
    runPptxExport: (mode?: PptxExportMode) => executePptx(runCtx, mode),
    runFigmaSceneExport: () => executeFigmaScene(runCtx),
    runCanvaReadyExport: () => executeCanvaReady(runCtx),
    runCanvaConnectImport: () => executeCanvaConnectImport(runCtx),
    startCanvaOAuth: (headlessManualFallback?: boolean) => executeCanvaOAuthStart(runCtx, headlessManualFallback),
    exchangeCanvaOAuthCode: (code: string, stateOverride?: string) => executeCanvaOAuthExchange(runCtx, code, stateOverride),
    runDeveloperHandoffExport: () => executeDeveloperHandoff(runCtx),
  };
}
