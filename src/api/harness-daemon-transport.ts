// @story 01.3, 04.2
// @implements AC-01, AC-02, AC-03, AC-05, AC-06
import { z } from "zod";

const CORRELATION_RADIX = 16;
const CORRELATION_SLICE_START = 2;
const CORRELATION_SLICE_END = 10;
const HTTP_STATUS_NO_CONTENT = 204;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_BAD_GATEWAY = 502;

const UPSTREAM_CONNECTOR_AUTH_CODES = new Set([
  "CANVA_OAUTH_REQUIRED",
  "CANVA_OAUTH_EXPIRED",
  "CANVA_TOKEN_EXPIRED",
  "CANVA_TOKEN_INVALID",
  "CONNECTOR_OAUTH_REQUIRED",
]);

async function isUpstreamConnectorAuthError(res: Response): Promise<boolean> {
  if (typeof res.clone !== "function") return false;
  try {
    const errBody = (await res.clone().json()) as {
      code?: string;
      error?: string | { code?: string };
    };
    const code =
      (typeof errBody.error === "object" ? errBody.error?.code : errBody.error) ||
      errBody.code ||
      "";
    return Boolean(code && (UPSTREAM_CONNECTOR_AUTH_CODES.has(code) || code.startsWith("CANVA_OAUTH_")));
  } catch {
    return false;
  }
}

/** Reads the server-injected browser boot capability token when executing in a DOM context. */
export function readBootCapHeaders(): Record<string, string> {
  if (typeof document === "undefined") return {};
  const token = document.querySelector('meta[name="cowok-boot-cap"]')?.getAttribute("content")?.trim();
  return token ? { "X-Cowok-Boot-Cap": token } : {};
}

export interface HarnessDaemonClientConfig {
  baseUrl?: string;
  getSessionToken?: () => string | null;
  role?: "viewer" | "editor";
  tenantId?: string;
  userId?: string;
  fetchImpl?: typeof fetch;
}

export class HarnessDaemonApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HarnessDaemonApiError";
    this.status = status;
    this.code = code;
  }
}

function nextCorrelationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const suffix = Math.random()
    .toString(CORRELATION_RADIX)
    .slice(CORRELATION_SLICE_START, CORRELATION_SLICE_END);
  return `corr-${Date.now()}-${suffix}`;
}

async function parseErrorResponse(res: Response): Promise<HarnessDaemonApiError> {
  let code = "HTTP_ERROR";
  let message = `Request failed with HTTP ${res.status}`;
  try {
    const errBody = (await res.json()) as {
      code?: string;
      message?: string;
      error?: string | { code?: string; message?: string };
    };
    if (errBody.error && typeof errBody.error === "object") {
      code = errBody.error.code || errBody.code || code;
      message = errBody.error.message || errBody.message || message;
    } else {
      code = errBody.code || (typeof errBody.error === "string" ? errBody.error : undefined) || code;
      message = errBody.message || message;
    }
  } catch {
    // Preserve status-based fallback when response is not valid JSON
  }
  return new HarnessDaemonApiError(res.status, code, message);
}

interface SharedBootstrapEntry {
  token: string | null;
  inflight: Promise<string> | null;
}

const sharedBootstrapCache = new Map<string, SharedBootstrapEntry>();

export class HarnessDaemonTransport {
  private readonly baseUrl: string;
  private readonly getSessionToken?: () => string | null;
  private readonly role: "viewer" | "editor";
  private readonly tenantId?: string;
  private readonly userId?: string;
  private readonly fetchImpl?: typeof fetch;
  private cachedToken: string | null = null;
  private inflightBootstrap: Promise<string> | null = null;

  constructor(config: HarnessDaemonClientConfig = {}) {
    this.baseUrl = config.baseUrl || "";
    this.getSessionToken = config.getSessionToken;
    this.role = config.role || "editor";
    this.tenantId = config.tenantId;
    this.userId = config.userId;
    this.fetchImpl = config.fetchImpl;
  }

  private resolveFetch(): typeof fetch {
    return this.fetchImpl || globalThis.fetch.bind(globalThis);
  }

  private usesSharedBootstrapCache(): boolean {
    return !this.fetchImpl && !this.getSessionToken;
  }

  private sharedCacheKey(): string {
    return `${this.baseUrl}|${this.tenantId ?? ""}|${this.userId ?? ""}|${this.role}`;
  }

  private getSharedEntry(): SharedBootstrapEntry {
    const key = this.sharedCacheKey();
    let entry = sharedBootstrapCache.get(key);
    if (!entry) {
      entry = { token: null, inflight: null };
      sharedBootstrapCache.set(key, entry);
    }
    return entry;
  }

  private clearCachedToken(): void {
    this.cachedToken = null;
    if (this.usesSharedBootstrapCache()) {
      const entry = sharedBootstrapCache.get(this.sharedCacheKey());
      if (entry) entry.token = null;
    }
  }

  resetSessionCache(): void {
    this.cachedToken = null;
    this.inflightBootstrap = null;
    if (this.usesSharedBootstrapCache()) {
      const entry = sharedBootstrapCache.get(this.sharedCacheKey());
      if (entry) {
        entry.token = null;
        entry.inflight = null;
      }
    }
  }

  private async bootstrapToken(): Promise<string> {
    const doFetch = this.resolveFetch();
    const res = await doFetch(`${this.baseUrl}/api/auth/local-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...readBootCapHeaders() },
      body: JSON.stringify({ tenantId: this.tenantId, userId: this.userId, role: this.role }),
    });
    if (!res.ok) {
      throw new HarnessDaemonApiError(
        res.status,
        "SESSION_BOOTSTRAP_FAILED",
        `Session bootstrap failed with HTTP ${res.status}`
      );
    }
    const rawText = await res.text();
    let json: { sessionToken?: string };
    try {
      json = JSON.parse(rawText) as { sessionToken?: string };
    } catch {
      throw new HarnessDaemonApiError(
        HTTP_STATUS_BAD_GATEWAY,
        "SESSION_BOOTSTRAP_INVALID_JSON",
        "Session bootstrap returned an invalid response"
      );
    }
    const tok = typeof json.sessionToken === "string" ? json.sessionToken : "";
    if (!tok) {
      throw new HarnessDaemonApiError(
        HTTP_STATUS_BAD_GATEWAY,
        "SESSION_BOOTSTRAP_EMPTY",
        "Session bootstrap response missing sessionToken"
      );
    }
    this.cachedToken = tok;
    if (this.usesSharedBootstrapCache()) {
      this.getSharedEntry().token = tok;
    }
    return tok;
  }

  private async ensureSessionToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.getSessionToken) {
      const injected = this.getSessionToken();
      if (injected) return injected;
    }
    if (this.usesSharedBootstrapCache()) {
      const shared = this.getSharedEntry();
      if (!forceRefresh && shared.token) {
        this.cachedToken = shared.token;
        return shared.token;
      }
      if (forceRefresh) {
        this.cachedToken = null;
        shared.token = null;
      }
      if (shared.inflight) return shared.inflight;
      const pending = this.bootstrapToken().finally(() => {
        if (shared.inflight === pending) {
          shared.inflight = null;
        }
      });
      shared.inflight = pending;
      return pending;
    }
    if (!forceRefresh && this.cachedToken) return this.cachedToken;
    if (this.inflightBootstrap) return this.inflightBootstrap;

    if (forceRefresh) {
      this.cachedToken = null;
    }
    const pending = this.bootstrapToken().finally(() => {
      if (this.inflightBootstrap === pending) {
        this.inflightBootstrap = null;
      }
    });
    this.inflightBootstrap = pending;
    return pending;
  }

  async request<T>(
    path: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown> | null,
    options: RequestInit = {},
    retried = false
  ): Promise<T> {
    const token = await this.ensureSessionToken(retried);
    const headers = new Headers(options.headers || {});
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    if (options.body !== undefined && !isFormData && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    headers.set("X-Cowok-Session-Token", token);
    if (!headers.has("X-Correlation-Id")) {
      headers.set("X-Correlation-Id", nextCorrelationId());
    }

    const doFetch = this.resolveFetch();
    const res = await doFetch(`${this.baseUrl}${path}`, { ...options, headers });

    if (res.status === HTTP_STATUS_UNAUTHORIZED && !retried) {
      this.clearCachedToken();
      return this.request(path, schema, options, true);
    }
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    if (schema === null || res.status === HTTP_STATUS_NO_CONTENT) {
      return undefined as T;
    }
    const rawText = await res.text();
    if (!rawText.trim()) {
      return undefined as T;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new HarnessDaemonApiError(
        HTTP_STATUS_BAD_GATEWAY,
        "INVALID_JSON_RESPONSE",
        `Expected JSON response from ${path} (HTTP ${res.status})`
      );
    }
    return schema.parse(parsed);
  }

  /** Performs an authenticated fetch returning the raw Response so custom error envelopes can be parsed intact. */
  protected async fetchAuthedResponse(
    path: string,
    options: RequestInit = {},
    retried = false
  ): Promise<Response> {
    const token = await this.ensureSessionToken(retried);
    const headers = new Headers(options.headers || {});
    if (options.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    headers.set("X-Cowok-Session-Token", token);
    if (!headers.has("X-Correlation-Id")) {
      headers.set("X-Correlation-Id", nextCorrelationId());
    }
    const doFetch = this.resolveFetch();
    const res = await doFetch(`${this.baseUrl}${path}`, { ...options, headers });
    if (res.status === HTTP_STATUS_UNAUTHORIZED && !retried) {
      if (await isUpstreamConnectorAuthError(res)) {
        return res;
      }
      this.clearCachedToken();
      return this.fetchAuthedResponse(path, options, true);
    }
    return res;
  }

  /** Opens an authenticated SSE Response using the loopback BFF session token header. */
  async openEventStream(path: string, signal?: AbortSignal, retried = false): Promise<Response> {
    const token = await this.ensureSessionToken(retried);
    const headers = new Headers({
      Accept: "text/event-stream",
      "X-Cowok-Session-Token": token,
      "X-Correlation-Id": nextCorrelationId(),
    });
    const doFetch = this.resolveFetch();
    const res = await doFetch(`${this.baseUrl}${path}`, { method: "GET", headers, signal });
    if (res.status === HTTP_STATUS_UNAUTHORIZED && !retried) {
      this.clearCachedToken();
      return this.openEventStream(path, signal, true);
    }
    if (!res.ok || !res.body) {
      throw await parseErrorResponse(res);
    }
    return res;
  }
}
