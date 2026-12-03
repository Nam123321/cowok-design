// @story 17.1
// @implements AC-04 (Plane 1 Client-Safe Distribution Manifest & Edge SDK — Zero Plane 2 Admin Routes)
import { z } from "zod";
import {
  type ClientEdgeSyncRequest,
  ClientEdgeSyncRequestSchema,
  type ClientEdgeSyncResponse,
  ClientEdgeSyncResponseSchema,
  type CowokOrgFederationRequest,
  CowokOrgFederationRequestSchema,
  type CowokOrgFederationResponse,
  CowokOrgFederationResponseSchema,
  type SignedAdvisoriesManifest,
  SignedAdvisoriesManifestSchema,
  type SignedCatalogManifest,
  SignedCatalogManifestSchema,
  type SignedExperimentsManifest,
  SignedExperimentsManifestSchema,
  type SignedLatestReleaseManifest,
  SignedLatestReleaseManifestSchema,
} from "../lib/validations/distribution-ops";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
  readBootCapHeaders,
} from "./harness-daemon-transport";

const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_BAD_GATEWAY = 502;
const CORRELATION_RADIX = 16;
const CORRELATION_SLICE_START = 2;
const CORRELATION_SLICE_END = 10;
const LOOPBACK_RETRYABLE_CODES = new Set(["UNAUTHENTICATED", "INVALID_LOCAL_SESSION"]);

export class DistributionOpsApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;

  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.name = "DistributionOpsApiError";
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

async function parseDistOpsError(res: Response): Promise<DistributionOpsApiError> {
  try {
    const body = (await res.json()) as {
      code?: string;
      message?: string;
      error?: { code?: string; message?: string; field?: string } | string;
    };
    if (body?.error && typeof body.error === "object") {
      return new DistributionOpsApiError(
        res.status,
        body.error.code ?? "DISTRIBUTION_OPS_ERROR",
        body.error.message ?? `Distribution request failed (${res.status})`,
        body.error.field
      );
    }
    const flatCode =
      body?.code ?? (typeof body?.error === "string" ? body.error : "DISTRIBUTION_OPS_ERROR");
    return new DistributionOpsApiError(
      res.status,
      flatCode,
      body?.message ?? `Distribution request failed (${res.status})`
    );
  } catch {
    return new DistributionOpsApiError(
      res.status,
      "DISTRIBUTION_OPS_ERROR",
      `Distribution request failed (${res.status})`
    );
  }
}

async function shouldRetryLoopbackAuth(res: Response): Promise<boolean> {
  try {
    const cloned = res.clone();
    const body = (await cloned.json()) as {
      code?: string;
      error?: { code?: string } | string;
    };
    const code =
      body?.error && typeof body.error === "object"
        ? body.error.code
        : body?.code ?? (typeof body?.error === "string" ? body.error : undefined);
    return typeof code === "string" && LOOPBACK_RETRYABLE_CODES.has(code);
  } catch {
    return false;
  }
}

export class DistributionClient extends HarnessDaemonTransport {
  private readonly distConfig: HarnessDaemonClientConfig;
  private distLocalSessionToken: string | null = null;
  private inflightDistBootstrap: Promise<string> | null = null;

  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
    this.distConfig = config;
  }

  override resetSessionCache(): void {
    this.distLocalSessionToken = null;
    this.inflightDistBootstrap = null;
    super.resetSessionCache();
  }

  private async bootstrapDistLocalSession(): Promise<string> {
    const doFetch = this.distConfig.fetchImpl || globalThis.fetch.bind(globalThis);
    const baseUrl = this.distConfig.baseUrl || "";
    const res = await doFetch(`${baseUrl}/api/auth/local-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...readBootCapHeaders() },
      body: JSON.stringify({
        tenantId: this.distConfig.tenantId,
        userId: this.distConfig.userId,
        role: this.distConfig.role || "editor",
      }),
    });
    if (!res.ok) {
      throw new DistributionOpsApiError(
        res.status,
        "SESSION_BOOTSTRAP_FAILED",
        `Session bootstrap failed (${res.status})`
      );
    }
    const json = (await res.json()) as { sessionToken?: string };
    const tok = typeof json.sessionToken === "string" ? json.sessionToken : "";
    if (!tok) {
      throw new DistributionOpsApiError(
        HTTP_STATUS_BAD_GATEWAY,
        "SESSION_BOOTSTRAP_EMPTY",
        "Session bootstrap missing sessionToken"
      );
    }
    this.distLocalSessionToken = tok;
    return tok;
  }

  private async ensureDistLocalSessionToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.distConfig.getSessionToken) {
      const injected = this.distConfig.getSessionToken();
      if (injected) return injected;
    }
    if (!forceRefresh && this.distLocalSessionToken) return this.distLocalSessionToken;
    if (this.inflightDistBootstrap) return this.inflightDistBootstrap;
    if (forceRefresh) this.distLocalSessionToken = null;
    const pending = this.bootstrapDistLocalSession().finally(() => {
      if (this.inflightDistBootstrap === pending) this.inflightDistBootstrap = null;
    });
    this.inflightDistBootstrap = pending;
    return pending;
  }

  private async fetchDistResponse(path: string, init: RequestInit, retried = false): Promise<Response> {
    const token = await this.ensureDistLocalSessionToken(retried);
    const headers = new Headers(init.headers || {});
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    headers.set("X-Cowok-Session-Token", token);
    if (!headers.has("X-Correlation-Id")) {
      const fallbackSuffix = Math.random()
        .toString(CORRELATION_RADIX)
        .slice(CORRELATION_SLICE_START, CORRELATION_SLICE_END);
      const corrId =
        typeof globalThis.crypto?.randomUUID === "function"
          ? globalThis.crypto.randomUUID()
          : `dist-${Date.now()}-${fallbackSuffix}`;
      headers.set("X-Correlation-Id", corrId);
    }
    const doFetch = this.distConfig.fetchImpl || globalThis.fetch.bind(globalThis);
    const res = await doFetch(`${this.distConfig.baseUrl || ""}${path}`, { ...init, headers });
    if (res.status === HTTP_STATUS_UNAUTHORIZED && !retried && (await shouldRetryLoopbackAuth(res))) {
      this.distLocalSessionToken = null;
      return this.fetchDistResponse(path, init, true);
    }
    return res;
  }

  protected async requestDistParsed<T>(
    path: string,
    opts: { method: "GET" | "POST"; sessionToken?: string | null; body?: unknown },
    schema: z.ZodType<T, z.ZodTypeDef, unknown>
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const trimmed = opts.sessionToken?.trim();
    if (trimmed) {
      headers["X-Admin-Session"] = trimmed;
      headers.Authorization = `Bearer ${trimmed}`;
    }
    const init: RequestInit = {
      method: opts.method,
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    };
    const res = await this.fetchDistResponse(path, init);
    if (!res.ok) throw await parseDistOpsError(res);
    return schema.parse(await res.json());
  }

  getLatestReleaseManifest(channel = "desktop", installId?: string): Promise<SignedLatestReleaseManifest> {
    const params = new URLSearchParams({ channel });
    if (installId) params.set("installId", installId);
    return this.requestDistParsed(
      `/api/v1/distribution-ops/releases/latest?${params.toString()}`,
      { method: "GET" },
      SignedLatestReleaseManifestSchema
    );
  }

  getSignedCatalogManifest(): Promise<SignedCatalogManifest> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/catalog-manifest",
      { method: "GET" },
      SignedCatalogManifestSchema
    );
  }

  getSignedExperimentsManifest(): Promise<SignedExperimentsManifest> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/experiments-manifest",
      { method: "GET" },
      SignedExperimentsManifestSchema
    );
  }

  getSignedAdvisoriesManifest(): Promise<SignedAdvisoriesManifest> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/advisories-manifest",
      { method: "GET" },
      SignedAdvisoriesManifestSchema
    );
  }

  syncClientEdge(payload: ClientEdgeSyncRequest): Promise<ClientEdgeSyncResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/edge/sync",
      { method: "POST", body: ClientEdgeSyncRequestSchema.parse(payload) },
      ClientEdgeSyncResponseSchema
    );
  }

  verifyCowokOrgFederation(
    payload: CowokOrgFederationRequest
  ): Promise<CowokOrgFederationResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/federation/cowok-org",
      { method: "POST", body: CowokOrgFederationRequestSchema.parse(payload) },
      CowokOrgFederationResponseSchema
    );
  }
}

export const apiDistributionClient = new DistributionClient();
