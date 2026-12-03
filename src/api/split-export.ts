// @story 07.2, 07.3
// @implements AC-01, AC-02, AC-03, AC-04
import type { z } from "zod";
import {
  type CanvaConnectImportRequest,
  CanvaConnectImportRequestSchema,
  type CanvaConnectImportResponse,
  CanvaConnectImportResponseSchema,
  type CanvaOAuthExchangeRequest,
  CanvaOAuthExchangeRequestSchema,
  type CanvaOAuthExchangeResponse,
  CanvaOAuthExchangeResponseSchema,
  type CanvaOAuthStartRequest,
  CanvaOAuthStartRequestSchema,
  type CanvaOAuthStartResponse,
  CanvaOAuthStartResponseSchema,
  type CanvaReadyExportRequest,
  CanvaReadyExportRequestSchema,
  type CanvaReadyExportResponse,
  CanvaReadyExportResponseSchema,
  type ExtendedExportHistoryResponse,
  ExtendedExportHistoryResponseSchema,
  type FigmaMissingFontRemediation,
  FigmaPreflightErrorEnvelopeSchema,
  type FigmaSceneRequest,
  FigmaSceneRequestSchema,
  type FigmaSceneResponse,
  FigmaSceneResponseSchema,
} from "../lib/validations/multi-tool-export";
import {
  type DeveloperHandoffRequest,
  DeveloperHandoffRequestSchema,
  type DeveloperHandoffResponse,
  DeveloperHandoffResponseSchema,
  type HtmlBundleExportRequest,
  HtmlBundleExportRequestSchema,
  type HtmlBundleExportResponse,
  HtmlBundleExportResponseSchema,
  PptxExportDataSchema,
  type PptxExportRequest,
  PptxExportRequestSchema,
  type PptxExportResponse,
  PptxExportResponseSchema,
  SplitExportErrorEnvelopeSchema,
  type VectorPdfExportRequest,
  VectorPdfExportRequestSchema,
  type VectorPdfExportResponse,
  VectorPdfExportResponseSchema,
} from "../lib/validations/split-export";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";

const DEFAULT_EXPORT_HISTORY_LIMIT = 20;

export class SplitExportApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly p0Count?: number;
  readonly p1Count?: number;
  readonly limitBytes?: number;
  readonly actualBytes?: number;
  readonly missingFonts?: FigmaMissingFontRemediation[];
  readonly unresolvedCssErrors?: string[];

  constructor(params: {
    status: number;
    code: string;
    message: string;
    p0Count?: number;
    p1Count?: number;
    limitBytes?: number;
    actualBytes?: number;
    missingFonts?: FigmaMissingFontRemediation[];
    unresolvedCssErrors?: string[];
  }) {
    super(params.message);
    this.name = "SplitExportApiError";
    this.status = params.status;
    this.code = params.code;
    this.p0Count = params.p0Count;
    this.p1Count = params.p1Count;
    this.limitBytes = params.limitBytes;
    this.actualBytes = params.actualBytes;
    this.missingFonts = params.missingFonts;
    this.unresolvedCssErrors = params.unresolvedCssErrors;
  }
}

async function parseSplitExportError(res: Response): Promise<SplitExportApiError> {
  try {
    const raw = await res.json();
    const figmaPreflight = FigmaPreflightErrorEnvelopeSchema.safeParse(raw);
    if (figmaPreflight.success) {
      return new SplitExportApiError({
        status: res.status,
        code: figmaPreflight.data.error,
        message: figmaPreflight.data.message,
        missingFonts: figmaPreflight.data.missingFonts,
        unresolvedCssErrors: figmaPreflight.data.unresolvedCssErrors,
      });
    }
    const parsed = SplitExportErrorEnvelopeSchema.safeParse(raw);
    if (parsed.success) {
      return new SplitExportApiError({
        status: res.status,
        code: parsed.data.error,
        message: parsed.data.message,
        p0Count: parsed.data.p0Count,
        p1Count: parsed.data.p1Count,
        limitBytes: parsed.data.limitBytes,
        actualBytes: parsed.data.actualBytes,
      });
    }
    const fallback = raw as {
      error?: string | { code?: string; message?: string };
      message?: string;
    };
    const code =
      typeof fallback?.error === "string"
        ? fallback.error
        : fallback?.error?.code ?? "EXPORT_REQUEST_FAILED";
    const message =
      (typeof fallback?.error === "object" ? fallback.error?.message : undefined) ??
      fallback?.message ??
      `Export request failed (${res.status})`;
    return new SplitExportApiError({ status: res.status, code, message });
  } catch {
    return new SplitExportApiError({
      status: res.status,
      code: "EXPORT_REQUEST_FAILED",
      message: `Export request failed (${res.status})`,
    });
  }
}

export class SplitExportApiClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  private async requestValidated<T>(
    path: string,
    init: RequestInit,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>
  ): Promise<T> {
    const res = await this.fetchAuthedResponse(path, init);
    if (!res.ok) throw await parseSplitExportError(res);
    return schema.parse(await res.json());
  }

  exportOfflineHtml(
    payload: HtmlBundleExportRequest,
    signal?: AbortSignal
  ): Promise<HtmlBundleExportResponse> {
    const validated = HtmlBundleExportRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/export/html-bundle",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      HtmlBundleExportResponseSchema
    );
  }

  exportVectorPdf(
    payload: VectorPdfExportRequest,
    signal?: AbortSignal
  ): Promise<VectorPdfExportResponse> {
    const validated = VectorPdfExportRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/export/vector-pdf",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      VectorPdfExportResponseSchema
    );
  }

  async exportPptx(
    payload: PptxExportRequest,
    signal?: AbortSignal
  ): Promise<PptxExportResponse> {
    const validated = PptxExportRequestSchema.parse(payload);
    const parsed = await this.requestValidated(
      "/api/v1/export/pptx",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      PptxExportResponseSchema
    );
    PptxExportDataSchema.parse(parsed.data);
    return parsed;
  }

  exportDeveloperHandoff(
    payload: DeveloperHandoffRequest,
    signal?: AbortSignal
  ): Promise<DeveloperHandoffResponse> {
    const validated = DeveloperHandoffRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/export/developer-handoff",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      DeveloperHandoffResponseSchema
    );
  }

  exportFigmaScene(
    payload: FigmaSceneRequest,
    signal?: AbortSignal
  ): Promise<FigmaSceneResponse> {
    const validated = FigmaSceneRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/export/figma-scene",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      FigmaSceneResponseSchema
    );
  }

  exportCanvaReady(
    payload: CanvaReadyExportRequest,
    signal?: AbortSignal
  ): Promise<CanvaReadyExportResponse> {
    const validated = CanvaReadyExportRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/export/canva-ready",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      CanvaReadyExportResponseSchema
    );
  }

  importToCanva(
    payload: CanvaConnectImportRequest,
    signal?: AbortSignal
  ): Promise<CanvaConnectImportResponse> {
    const validated = CanvaConnectImportRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/connectors/canva/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      CanvaConnectImportResponseSchema
    );
  }

  getCanvaImportJobStatus(
    jobId: string,
    projectId: string,
    signal?: AbortSignal
  ): Promise<CanvaConnectImportResponse> {
    const qs = new URLSearchParams({ projectId });
    return this.requestValidated(
      `/api/v1/connectors/canva/jobs/${encodeURIComponent(jobId)}?${qs.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        signal,
      },
      CanvaConnectImportResponseSchema
    );
  }

  startCanvaOAuth(
    payload: CanvaOAuthStartRequest,
    signal?: AbortSignal
  ): Promise<CanvaOAuthStartResponse> {
    const validated = CanvaOAuthStartRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/connectors/canva/oauth/start",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      CanvaOAuthStartResponseSchema
    );
  }

  exchangeCanvaOAuthCode(
    payload: CanvaOAuthExchangeRequest,
    signal?: AbortSignal
  ): Promise<CanvaOAuthExchangeResponse> {
    const validated = CanvaOAuthExchangeRequestSchema.parse(payload);
    return this.requestValidated(
      "/api/v1/connectors/canva/oauth/exchange",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(validated),
        signal,
      },
      CanvaOAuthExchangeResponseSchema
    );
  }

  async downloadArtifactBlob(relativeUrl: string, signal?: AbortSignal): Promise<Blob> {
    if (!relativeUrl.startsWith("/api/v1/export/")) {
      throw new SplitExportApiError({
        status: 422,
        code: "INVALID_REQUEST",
        message: "Unsafe export download URL",
      });
    }
    const res = await this.fetchAuthedResponse(relativeUrl, { method: "GET", signal });
    if (!res.ok) throw await parseSplitExportError(res);
    return res.blob();
  }

  getExportHistory(
    projectId: string,
    limit = DEFAULT_EXPORT_HISTORY_LIMIT,
    signal?: AbortSignal
  ): Promise<ExtendedExportHistoryResponse> {
    const qs = new URLSearchParams({
      projectId,
      limit: String(limit),
    });
    return this.requestValidated(
      `/api/v1/export/history?${qs.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        signal,
      },
      ExtendedExportHistoryResponseSchema
    );
  }
}

export const apiSplitExport = new SplitExportApiClient();
export default apiSplitExport;
