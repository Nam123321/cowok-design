// @story 04.1
import { readBootCapHeaders } from "./harness-daemon-transport";

const FALLBACK_CORR_BYTE_LEN = 8;
const HEX_PAD_WIDTH = 2;
const HEX_RADIX = 16;

export interface ApiClientConfig {
  baseUrl?: string;
  getSessionToken?: () => string | null;
  role?: "viewer" | "editor" | "admin";
  tenantId?: string;
  userId?: string;
}

export class FlowApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "FlowApiError";
    this.status = status;
    this.code = code;
  }
}

export function nextCorrelationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(FALLBACK_CORR_BYTE_LEN);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  }
  return `corr-${Date.now()}-${Array.from(bytes, (b) => b.toString(HEX_RADIX).padStart(HEX_PAD_WIDTH, "0")).join("")}`;
}

export class FlowWorkbenchTransport {
  protected readonly baseUrl: string;
  private readonly getSessionToken?: () => string | null;
  private readonly role?: "viewer" | "editor" | "admin";
  private readonly tenantId?: string;
  private readonly userId?: string;
  private cachedToken: string | null = null;
  private inflightBootstrap: Promise<string> | null = null;

  constructor(config: ApiClientConfig = {}) {
    this.baseUrl = config.baseUrl || "";
    this.getSessionToken = config.getSessionToken;
    this.role = config.role;
    this.tenantId = config.tenantId;
    this.userId = config.userId;
  }

  private async ensureSessionToken(forceRefresh = false): Promise<string> {
    if (this.getSessionToken) {
      const injected = this.getSessionToken();
      if (injected) return injected;
    }
    if (!forceRefresh && this.cachedToken) return this.cachedToken;
    if (!forceRefresh && this.inflightBootstrap) return this.inflightBootstrap;

    this.inflightBootstrap = (async () => {
      try {
        const res = await fetch(`${this.baseUrl}/api/auth/local-session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...readBootCapHeaders() },
          body: JSON.stringify({
            tenantId: this.tenantId,
            userId: this.userId,
            role: this.role || "editor",
          }),
        });
        if (!res.ok) {
          throw new FlowApiError(res.status, "SESSION_BOOTSTRAP_FAILED", `Bootstrap failed: ${res.status}`);
        }
        const json = (await res.json()) as { sessionToken?: string };
        const tok = json.sessionToken || "";
        this.cachedToken = tok;
        return tok;
      } finally {
        this.inflightBootstrap = null;
      }
    })();

    return this.inflightBootstrap;
  }

  protected async request<T>(path: string, options: RequestInit = {}, retried = false): Promise<T> {
    const token = await this.ensureSessionToken(false);
    const headers = new Headers(options.headers || {});
    headers.set("Content-Type", "application/json");
    headers.set("X-Cowok-Session-Token", token);
    headers.set("X-Correlation-Id", nextCorrelationId());

    const response = await fetch(`${this.baseUrl}${path}`, { ...options, headers });
    if (response.status === 401 && !retried && !this.getSessionToken) {
      await this.ensureSessionToken(true);
      return this.request<T>(path, options, true);
    }

    if (!response.ok) {
      const errBody = (await response.json().catch(() => ({}))) as { code?: string; error?: string; message?: string };
      throw new FlowApiError(
        response.status,
        errBody.code || errBody.error || "API_ERROR",
        errBody.message || errBody.error || `HTTP ${response.status}`
      );
    }
    return response.json() as Promise<T>;
  }
}
