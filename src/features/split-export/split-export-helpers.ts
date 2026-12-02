// @story 07.2, 07.3, 15.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
import { SplitExportApiClient, SplitExportApiError } from "../../api/split-export";
import type {
  CanvaImportJobStatus,
  CanvaReadyExportData,
  FigmaMissingFontRemediation,
  FigmaSceneData,
} from "../../lib/validations/multi-tool-export";
import type {
  DeveloperHandoffData,
  ExportLayoutMode,
  HtmlBundleExportData,
  PptxExportData,
  PptxExportMode,
  QcGateSummary,
  VectorPdfExportData,
} from "../../lib/validations/split-export";

export type ExportArtifactFormat =
  | "fe-app"
  | "dag"
  | "landing"
  | "slide-cms"
  | "presentation"
  | "md"
  | "assets"
  | "code";

export type SplitExportActiveFormat =
  | null
  | "html"
  | "pdf"
  | "pptx"
  | "figma-scene"
  | "canva-ready"
  | "canva-connect"
  | "developer-handoff";

export interface SplitExportErrorNotice {
  kind: "qc_blocked" | "size_exceeded" | "figma_preflight" | "generic";
  p0Count?: number;
  limitBytes?: number;
  message: string;
}

export interface FigmaPreflightErrorState {
  message: string;
  missingFonts: FigmaMissingFontRemediation[];
  unresolvedCssErrors: string[];
}

export interface CanvaOAuthSessionState {
  authorizeUrl: string;
  redirectUri: string;
  state: string;
  codeChallengeMethod: string;
  manualCodePasteSupported: boolean;
}

const HTTP_CONFLICT = 409;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const JSON_INDENT_SPACES = 2;
const SHORT_SHA_PREFIX_LEN = 16;
const NONCE_SHA_PREFIX_LEN = 12;
const FIGMA_VIEWPORT_WIDTH = 1440;
const FIGMA_VIEWPORT_HEIGHT = 900;
const CANVA_DEFAULT_MAX_RASTER_DPI = 150;
const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export const DEFAULT_HISTORY_LIMIT = 20;
export const MIN_CANVA_POLL_DELAY_MS = 1000;
export const MAX_CANVA_POLL_DELAY_MS = 15000;
export const MAX_CANVA_POLL_ATTEMPTS = 12;
export const MAX_CANVA_POLL_ERRORS = 3;
export const POLL_BACKOFF_BASE = 2;

export const DEFAULT_QC_SUMMARY: QcGateSummary = {
  status: "UNSCANNED",
  p0Count: 0,
  p1Count: 0,
  latestRunId: null,
};

export interface ExportRunContext {
  projectId?: string;
  resolvedTitle: string;
  previewHtml: string;
  artifactFormat?: ExportArtifactFormat;
  enablePresenter?: boolean;
  overrideQcWarning: boolean;
  getLatestQcGate?: () => Promise<QcGateSummary>;
  locale: string;
  pptxExportMode: PptxExportMode;
  canvaReadyResult: CanvaReadyExportData | null;
  canvaImportJob: CanvaImportJobStatus | null;
  canvaRetryNonce: number;
  canvaOAuthSession: CanvaOAuthSessionState | null;
  autoDownload: boolean;
  client: SplitExportApiClient;
  t: (key: string, defaultVal?: string) => string;
  setActiveFormat: (f: SplitExportActiveFormat) => void;
  setErrorNotice: (n: SplitExportErrorNotice | null) => void;
  setHtmlResult: (d: HtmlBundleExportData | null) => void;
  setPdfResult: (d: VectorPdfExportData | null) => void;
  setPptxResult: (d: PptxExportData | null) => void;
  setPptxPluginInstalled: (v: boolean) => void;
  setPptxExportMode: (m: PptxExportMode) => void;
  setFigmaSceneResult: (d: FigmaSceneData | null) => void;
  setFigmaPreflightError: (e: FigmaPreflightErrorState | null) => void;
  setCanvaReadyResult: (d: CanvaReadyExportData | null) => void;
  setCanvaImportJob: (j: CanvaImportJobStatus | null) => void;
  setCanvaRetryNonce: (n: number) => void;
  setCanvaOAuthRequired: (v: boolean) => void;
  setCanvaOAuthSession: (s: CanvaOAuthSessionState | null) => void;
  setCanvaConnected: (v: boolean) => void;
  setDevHandoffResult: (d: DeveloperHandoffData | null) => void;
  mapError: (err: unknown) => SplitExportErrorNotice;
  refreshHistory: () => Promise<void>;
}

export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  if (typeof URL.createObjectURL !== "function") return;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(objectUrl);
  }
}

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function downloadBase64Blob(base64: string, mimeType: string, fileName: string): void {
  const bytes = decodeBase64ToUint8Array(base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
  triggerBrowserBlobDownload(blob, fileName);
}

export function resolveHtmlExportPresentationConfig(params: {
  artifactFormat?: ExportArtifactFormat;
  enablePresenter?: boolean;
  previewHtml?: string;
}): { layoutMode: ExportLayoutMode; enablePresenter: boolean; enableMotionRuntime: boolean } {
  const fmt = params.artifactFormat;
  if (fmt === "slide-cms" || fmt === "presentation") {
    return { layoutMode: "STAGESHOW_16_9", enablePresenter: true, enableMotionRuntime: false };
  }
  if (
    fmt === "fe-app" ||
    fmt === "dag" ||
    fmt === "landing" ||
    fmt === "md" ||
    fmt === "assets" ||
    fmt === "code"
  ) {
    return { layoutMode: "LIVE_WEB", enablePresenter: false, enableMotionRuntime: true };
  }
  if (params.enablePresenter === false) {
    return { layoutMode: "LIVE_WEB", enablePresenter: false, enableMotionRuntime: true };
  }
  if (params.enablePresenter === true) {
    return { layoutMode: "STAGESHOW_16_9", enablePresenter: true, enableMotionRuntime: false };
  }
  const html = params.previewHtml ?? "";
  const looksLikeDeck =
    /data-cowok-deck-protocol\s*=\s*["']1["']/i.test(html) ||
    /<(?:section|div|article)\b[^>]*\b(?:class=["'][^"']*\bslide\b|data-slide(?:-id)?(?:=|\s|>))/i.test(html);
  if (looksLikeDeck) {
    return { layoutMode: "STAGESHOW_16_9", enablePresenter: true, enableMotionRuntime: false };
  }
  return { layoutMode: "LIVE_WEB", enablePresenter: false, enableMotionRuntime: true };
}

function buildFallbackDeckHtml(
  previewHtml: string,
  title: string,
  fallbackBody: string,
  isDeckMode = true
): string {
  const trimmed = previewHtml.trim();
  if (trimmed) return trimmed;
  if (!isDeckMode) {
    return `<main><h1>${escapeHtmlText(title)}</h1><p>${escapeHtmlText(fallbackBody)}</p></main>`;
  }
  return `<section data-slide="1"><h1>${escapeHtmlText(title)}</h1><p>${escapeHtmlText(fallbackBody)}</p></section>`;
}

export function toSplitExportErrorNotice(
  err: unknown,
  currentP0Count: number,
  genericFallback: string,
  onQcBlocked: (p0Count: number) => void
): SplitExportErrorNotice {
  if (err instanceof SplitExportApiError) {
    if (err.status === HTTP_CONFLICT || err.code === "QC_GATE_P0_BLOCKED") {
      const count = Math.max(err.p0Count ?? currentP0Count, 1);
      onQcBlocked(count);
      return { kind: "qc_blocked", p0Count: count, message: err.message };
    }
    if (err.status === HTTP_PAYLOAD_TOO_LARGE || err.code === "ASSET_SIZE_LIMIT_EXCEEDED") {
      return { kind: "size_exceeded", limitBytes: err.limitBytes, message: err.message };
    }
    if (err.code === "FIGMA_PREFLIGHT_FAILED") {
      return { kind: "figma_preflight", message: err.message };
    }
    return { kind: "generic", message: err.message };
  }
  const message = err instanceof Error && err.message ? err.message : genericFallback;
  return { kind: "generic", message };
}

async function runGuardedExport<T>(
  ctx: ExportRunContext,
  format: Exclude<SplitExportActiveFormat, null>,
  work: (projectId: string) => Promise<T>,
  opts?: { skipQcGate?: boolean }
): Promise<T | null> {
  if (!ctx.projectId) return null;
  ctx.setErrorNotice(null);
  if (!opts?.skipQcGate && ctx.getLatestQcGate) {
    const qcGate = await ctx.getLatestQcGate();
    if (qcGate.status === "UNSCANNED" && !ctx.overrideQcWarning) {
      ctx.setErrorNotice({
        kind: "qc_blocked",
        p0Count: qcGate.p0Count,
        message: ctx.t(
          "splitExport.qcUnscannedBlocked",
          "Chưa chạy Kiểm định QC cho phiên bản này. Hãy chạy Kiểm định QC trước hoặc tích xác nhận để tiếp tục xuất bản."
        ),
      });
      return null;
    }
  }
  ctx.setActiveFormat(format);
  try {
    const result = await work(ctx.projectId);
    void ctx.refreshHistory();
    return result;
  } catch (err) {
    if (err instanceof SplitExportApiError && err.code === "FIGMA_PREFLIGHT_FAILED") {
      ctx.setFigmaPreflightError({
        message: err.message,
        missingFonts: err.missingFonts ?? [],
        unresolvedCssErrors: err.unresolvedCssErrors ?? [],
      });
    }
    if (err instanceof SplitExportApiError && err.code === "CANVA_OAUTH_REQUIRED") {
      ctx.setCanvaOAuthRequired(true);
    }
    ctx.setErrorNotice(ctx.mapError(err));
    return null;
  } finally {
    ctx.setActiveFormat(null);
  }
}

export function executeOfflineHtml(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "html", async (projectId) => {
    const fallback = ctx.t("splitExport.offlineHtmlFallbackBody", "Bản trình chiếu ngoại tuyến độc lập.");
    const presentationCfg = resolveHtmlExportPresentationConfig({
      artifactFormat: ctx.artifactFormat,
      enablePresenter: ctx.enablePresenter,
      previewHtml: ctx.previewHtml,
    });
    const res = await ctx.client.exportOfflineHtml({
      projectId,
      title: ctx.resolvedTitle,
      html: buildFallbackDeckHtml(
        ctx.previewHtml,
        ctx.resolvedTitle,
        fallback,
        presentationCfg.enablePresenter
      ),
      enablePresenter: presentationCfg.enablePresenter,
      layoutMode: presentationCfg.layoutMode,
      enableMotionRuntime: presentationCfg.enableMotionRuntime,
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setHtmlResult(res.data);
    if (ctx.autoDownload) {
      triggerBrowserBlobDownload(
        new Blob([res.data.htmlContent], { type: "text/html;charset=utf-8" }),
        res.data.fileName
      );
    }
    return res.data;
  });
}

export function executeVectorPdf(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "pdf", async (projectId) => {
    const res = await ctx.client.exportVectorPdf({
      projectId,
      title: ctx.resolvedTitle,
      html: ctx.previewHtml || undefined,
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setPdfResult(res.data);
    if (ctx.autoDownload) {
      downloadBase64Blob(res.data.pdfBase64, "application/pdf", res.data.fileName);
    }
    return res.data;
  });
}

export function executePptx(ctx: ExportRunContext, modeOverride?: PptxExportMode) {
  return runGuardedExport(ctx, "pptx", async (projectId) => {
    const effectiveMode = modeOverride ?? ctx.pptxExportMode;
    if (modeOverride) ctx.setPptxExportMode(modeOverride);
    const fallback = ctx.t("splitExport.offlineHtmlFallbackBody", "Bản trình chiếu ngoại tuyến độc lập.");
    const res = await ctx.client.exportPptx({
      projectId,
      title: ctx.resolvedTitle,
      html: buildFallbackDeckHtml(ctx.previewHtml, ctx.resolvedTitle, fallback),
      exportMode: effectiveMode,
      locale: ctx.locale,
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setPptxPluginInstalled(res.pluginInstalled);
    ctx.setPptxResult(res.data);
    if (ctx.autoDownload && res.data.pptxBase64 && res.data.fileName) {
      downloadBase64Blob(res.data.pptxBase64, PPTX_MIME, res.data.fileName);
    }
    return res.data;
  });
}

export function executeFigmaScene(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "figma-scene", async (projectId) => {
    ctx.setFigmaPreflightError(null);
    const fallback = ctx.t("splitExport.offlineHtmlFallbackBody", "Bản trình chiếu ngoại tuyến độc lập.");
    const res = await ctx.client.exportFigmaScene({
      projectId,
      title: ctx.resolvedTitle,
      mode: "editable",
      viewportWidth: FIGMA_VIEWPORT_WIDTH,
      viewportHeight: FIGMA_VIEWPORT_HEIGHT,
      html: buildFallbackDeckHtml(ctx.previewHtml, ctx.resolvedTitle, fallback),
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setFigmaSceneResult(res.data);
    if (ctx.autoDownload) {
      const payload = JSON.stringify(res.data.scene, null, JSON_INDENT_SPACES);
      triggerBrowserBlobDownload(
        new Blob([payload], { type: "application/json;charset=utf-8" }),
        res.data.scene.fileName
      );
    }
    return res.data;
  });
}

export function executeCanvaReady(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "canva-ready", async (projectId) => {
    const fallback = ctx.t("splitExport.offlineHtmlFallbackBody", "Bản trình chiếu ngoại tuyến độc lập.");
    const res = await ctx.client.exportCanvaReady({
      projectId,
      title: ctx.resolvedTitle,
      html: buildFallbackDeckHtml(ctx.previewHtml, ctx.resolvedTitle, fallback),
      maxRasterDpi: CANVA_DEFAULT_MAX_RASTER_DPI,
      includeVectorPdfKit: true,
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setCanvaReadyResult(res.data);
    if (ctx.autoDownload && res.data.downloadUrl) {
      const blob = await ctx.client.downloadArtifactBlob(res.data.downloadUrl);
      triggerBrowserBlobDownload(blob, res.data.bundle.pptxFileName);
    }
    return res.data;
  });
}

export function executeCanvaConnectImport(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "canva-connect", async (projectId) => {
    let staged = ctx.canvaReadyResult;
    if (!staged) {
      const fallback = ctx.t("splitExport.offlineHtmlFallbackBody", "Bản trình chiếu ngoại tuyến độc lập.");
      const readyRes = await ctx.client.exportCanvaReady({
        projectId,
        title: ctx.resolvedTitle,
        html: buildFallbackDeckHtml(ctx.previewHtml, ctx.resolvedTitle, fallback),
        maxRasterDpi: CANVA_DEFAULT_MAX_RASTER_DPI,
        includeVectorPdfKit: true,
        overrideQcWarning: ctx.overrideQcWarning,
      });
      staged = readyRes.data;
      ctx.setCanvaReadyResult(staged);
    }
    const nextNonce = ctx.canvaImportJob?.status === "failed_terminal" ? ctx.canvaRetryNonce + 1 : ctx.canvaRetryNonce;
    if (nextNonce !== ctx.canvaRetryNonce) ctx.setCanvaRetryNonce(nextNonce);
    const idempotencyKey =
      nextNonce > 0
        ? `canva-${projectId}-${staged.bundle.pptxSha256.slice(0, NONCE_SHA_PREFIX_LEN)}-${nextNonce}`
        : `canva-${projectId}-${staged.bundle.pptxSha256.slice(0, SHORT_SHA_PREFIX_LEN)}`;
    const res = await ctx.client.importToCanva({
      projectId,
      title: ctx.resolvedTitle,
      idempotencyKey,
      artifactSha256: staged.bundle.pptxSha256,
      exportProfile: "canva-ready",
    });
    ctx.setCanvaOAuthRequired(false);
    ctx.setCanvaImportJob(res.data);
    return res.data;
  });
}

export function executeCanvaOAuthStart(ctx: ExportRunContext, headlessManualFallback = true) {
  return runGuardedExport(
    ctx,
    "canva-connect",
    async (projectId) => {
      const res = await ctx.client.startCanvaOAuth({ projectId, headlessManualFallback });
      ctx.setCanvaOAuthSession(res.data);
      ctx.setCanvaOAuthRequired(true);
      return res.data;
    },
    { skipQcGate: true }
  );
}

export function executeCanvaOAuthExchange(ctx: ExportRunContext, code: string, stateOverride?: string) {
  return runGuardedExport(
    ctx,
    "canva-connect",
    async (projectId) => {
      const oauthState = (stateOverride ?? ctx.canvaOAuthSession?.state ?? "").trim();
      const trimmedCode = code.trim();
      if (!oauthState || !trimmedCode) {
        throw new Error(ctx.t("splitExport.canvaOAuthCodeMissing", "Vui lòng nhập mã xác thực Canva OAuth hợp lệ."));
      }
      const res = await ctx.client.exchangeCanvaOAuthCode({
        projectId,
        state: oauthState,
        code: trimmedCode,
      });
      if (res.data.connected) {
        ctx.setCanvaConnected(true);
        ctx.setCanvaOAuthRequired(false);
        ctx.setCanvaOAuthSession(null);
      }
      return res.data;
    },
    { skipQcGate: true }
  );
}

export function executeDeveloperHandoff(ctx: ExportRunContext) {
  return runGuardedExport(ctx, "developer-handoff", async (projectId) => {
    const res = await ctx.client.exportDeveloperHandoff({
      projectId,
      projectName: ctx.resolvedTitle,
      htmlSource: ctx.previewHtml || undefined,
      overrideQcWarning: ctx.overrideQcWarning,
    });
    ctx.setDevHandoffResult(res.data);
    if (ctx.autoDownload) {
      const payload = JSON.stringify(
        { fileName: res.data.fileName, sha256: res.data.sha256, files: res.data.files },
        null,
        JSON_INDENT_SPACES
      );
      triggerBrowserBlobDownload(
        new Blob([payload], { type: "application/json;charset=utf-8" }),
        res.data.fileName
      );
    }
    return res.data;
  });
}
