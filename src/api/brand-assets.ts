// @story 17.3
// @implements AC-02, AC-03, AC-04 (Typed Brand Binary Ingest, Spec-Compiled Constraints & Design Waiver Domain SDK with Zod .parse())
import { z } from "zod";
import {
  type BrandAssetIngestResponse,
  BrandAssetIngestResponseSchema,
  type CompileSpecConstraintsResponse,
  CompileSpecConstraintsResponseSchema,
  type CreateDesignWaiverRequest,
  CreateDesignWaiverRequestSchema,
  CreateDesignWaiverResponseSchema,
  type DeclaredDisplayMode,
  type DesignExceptionWaiver,
  DesignExceptionWaiverSchema,
  type ListDesignWaiversResponse,
  ListDesignWaiversResponseSchema,
} from "../lib/validations/brand-assets";
import {
  HarnessDaemonApiError,
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";

export { HarnessDaemonApiError, type HarnessDaemonClientConfig };

export interface BrandAssetIngestInput {
  file: File;
  assetSlot?: string;
  displayModeId?: string;
  declaredModes?: string[];
}

export interface CompileSpecConstraintsOptions {
  declaredModes?: ReadonlyArray<string | DeclaredDisplayMode>;
  forceRecompile?: boolean;
}

const DEFAULT_ASSET_SLOT = "brand_guideline";
const DEFAULT_DISPLAY_MODE = "default";

function toWireDeclaredModes(
  modes: ReadonlyArray<string | DeclaredDisplayMode> | undefined
): Array<{ modeId: string; label: string }> | undefined {
  if (!modes || modes.length === 0) return undefined;
  return modes.map((mode) =>
    typeof mode === "string"
      ? { modeId: mode, label: mode }
      : { modeId: mode.id, label: mode.label }
  );
}

function unwrapApiEnvelope(raw: unknown): unknown {
  if (
    raw &&
    typeof raw === "object" &&
    "ok" in raw &&
    "data" in raw &&
    (raw as { ok: unknown }).ok === true
  ) {
    return (raw as { data: unknown }).data;
  }
  return raw;
}

function buildBrandAssetFormData(fileOrPayload: File | BrandAssetIngestInput): FormData {
  const payload: BrandAssetIngestInput =
    fileOrPayload instanceof File ? { file: fileOrPayload } : fileOrPayload;
  const form = new FormData();
  form.append("file", payload.file, payload.file.name);
  form.append("assetSlot", payload.assetSlot?.trim() || DEFAULT_ASSET_SLOT);
  form.append("displayModeId", payload.displayModeId?.trim() || DEFAULT_DISPLAY_MODE);
  if (payload.declaredModes && payload.declaredModes.length > 0) {
    form.append("declaredModes", JSON.stringify(payload.declaredModes));
  }
  return form;
}

export class BrandAssetsApiClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  async ingestBrandAsset(
    projectId: string,
    fileOrPayload: File | BrandAssetIngestInput,
    signal?: AbortSignal
  ): Promise<BrandAssetIngestResponse> {
    const body = buildBrandAssetFormData(fileOrPayload);
    const raw = await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/assets/ingest`,
      z.unknown(),
      { method: "POST", body, signal }
    );
    return BrandAssetIngestResponseSchema.parse(unwrapApiEnvelope(raw));
  }

  async compileConstraintsFromSpec(
    projectId: string,
    options: CompileSpecConstraintsOptions = {},
    signal?: AbortSignal
  ): Promise<CompileSpecConstraintsResponse> {
    const wireModes = toWireDeclaredModes(options.declaredModes);
    const payload: Record<string, unknown> = { projectId };
    if (wireModes) payload.declaredModes = wireModes;
    if (typeof options.forceRecompile === "boolean") payload.forceRecompile = options.forceRecompile;
    const raw = await this.request(
      "/api/v1/constraints/compile-from-spec",
      z.unknown(),
      {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      }
    );
    return CompileSpecConstraintsResponseSchema.parse(unwrapApiEnvelope(raw));
  }

  async createDesignWaiver(
    projectId: string,
    payload: CreateDesignWaiverRequest,
    signal?: AbortSignal
  ): Promise<DesignExceptionWaiver> {
    const validated = CreateDesignWaiverRequestSchema.parse(payload);
    const raw = await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/waivers`,
      z.unknown(),
      {
        method: "POST",
        body: JSON.stringify(validated),
        signal,
      }
    );
    const unwrapped = unwrapApiEnvelope(raw);
    if (unwrapped && typeof unwrapped === "object" && "waiver" in unwrapped) {
      return CreateDesignWaiverResponseSchema.parse(unwrapped).waiver;
    }
    return DesignExceptionWaiverSchema.parse(unwrapped);
  }

  async listDesignWaivers(
    projectId: string,
    signal?: AbortSignal
  ): Promise<ListDesignWaiversResponse> {
    const raw = await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/waivers`,
      z.unknown(),
      { method: "GET", signal }
    );
    return ListDesignWaiversResponseSchema.parse(unwrapApiEnvelope(raw));
  }
}

export const apiBrandAssets = new BrandAssetsApiClient();
