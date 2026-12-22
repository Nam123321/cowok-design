/**
 * Transparent loopback fetch bridge for Tauri v2 Desktop WebView (`Channel 2`).
 *
 * Inside the Tauri v2 bundle (`tauri://localhost`), relative `/api/*` requests cannot resolve
 * unless routed to the ephemeral loopback port spawned by the `cowok-design` sidecar in Rust main.
 * No-ops safely in web browser / Vitest environments when `__TAURI_INTERNALS__` is absent.
 */

const LOOPBACK_URL_RE = /^http:\/\/127\.0\.0\.1:(\d+)$/;
const SIDECAR_WAIT_TIMEOUT_MS = 10_000;
const SIDECAR_POLL_INTERVAL_MS = 100;

interface TauriBootStatusLike {
  sidecarUrl?: string | null;
  sidecarDaemonNonce?: string | null;
  sidecarHumanSessionToken?: string | null;
}

interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  transformCallback?: (callback: (event: unknown) => void, once?: boolean) => number;
}

export interface InstallTauriSidecarFetchBridgeOptions {
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
}

export function validateLoopbackSidecarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  const m = trimmed.match(LOOPBACK_URL_RE);
  if (!m) return null;
  const port = Number(m[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return trimmed;
}

function normalizeDaemonNonce(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isLocalSessionBootstrapPath(rawUrl: string): boolean {
  const pathOnly = rawUrl.split("?")[0]?.split("#")[0] ?? rawUrl;
  return pathOnly === "/api/auth/local-session" || pathOnly === "/api/v1/auth/local-session";
}

function buildSidecarRequestInit(
  rawUrl: string,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  daemonNonce: string | null,
  humanSessionToken: string | null,
): RequestInit | undefined {
  const attachNonce = Boolean(daemonNonce && isLocalSessionBootstrapPath(rawUrl));
  const attachHuman = Boolean(humanSessionToken && (rawUrl.startsWith("/api/") || rawUrl === "/api"));
  if (!attachNonce && !attachHuman) {
    return init;
  }
  const sourceHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const headers = new Headers(sourceHeaders);
  if (attachNonce && daemonNonce && !headers.has("x-cowok-daemon-nonce")) {
    headers.set("X-Cowok-Daemon-Nonce", daemonNonce);
  }
  if (attachHuman && humanSessionToken && !headers.has("x-cowok-human-session")) {
    headers.set("X-Cowok-Human-Session", humanSessionToken);
  }
  return { ...(init ?? {}), headers };
}

export function rewriteApiRequestUrl(input: string, sidecarBaseUrl: string): string {
  if (!input.startsWith("/api/") && input !== "/api") {
    return input;
  }
  return `${sidecarBaseUrl}${input}`;
}

export function installTauriSidecarFetchBridge(
  targetWindow?: Window,
  options: InstallTauriSidecarFetchBridgeOptions = {},
): () => void {
  const win = (targetWindow ?? (typeof window !== "undefined" ? window : undefined)) as
    | (Window & {
        __TAURI_INTERNALS__?: TauriInternalsLike;
        __COWOK_SIDECAR_BRIDGE_INSTALLED__?: boolean;
        __COWOK_SIDECAR_URL__?: string | null;
        __COWOK_SIDECAR_DAEMON_NONCE__?: string | null;
        __COWOK_SIDECAR_HUMAN_SESSION__?: string | null;
      })
    | undefined;

  if (!win || !win.__TAURI_INTERNALS__?.invoke || win.__COWOK_SIDECAR_BRIDGE_INSTALLED__) {
    return () => undefined;
  }
  win.__COWOK_SIDECAR_BRIDGE_INSTALLED__ = true;

  const waitTimeoutMs = options.waitTimeoutMs ?? SIDECAR_WAIT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? SIDECAR_POLL_INTERVAL_MS;
  let cachedBaseUrl: string | null = validateLoopbackSidecarUrl(win.__COWOK_SIDECAR_URL__);
  let cachedDaemonNonce: string | null = normalizeDaemonNonce(win.__COWOK_SIDECAR_DAEMON_NONCE__);
  let cachedHumanSessionToken: string | null = normalizeDaemonNonce(
    win.__COWOK_SIDECAR_HUMAN_SESSION__,
  );
  let inFlightResolution: Promise<string | null> | null = null;
  let disposed = false;
  const readyWaiters = new Set<() => void>();
  const originalFetch = win.fetch.bind(win);

  const applyResolvedSidecar = (
    rawUrl: unknown,
    rawNonce: unknown,
    rawHumanToken: unknown,
  ): string | null => {
    const valid = validateLoopbackSidecarUrl(rawUrl);
    const nonce = normalizeDaemonNonce(rawNonce);
    const humanTok = normalizeDaemonNonce(rawHumanToken);
    if (nonce) {
      cachedDaemonNonce = nonce;
      win.__COWOK_SIDECAR_DAEMON_NONCE__ = nonce;
    }
    if (humanTok) {
      cachedHumanSessionToken = humanTok;
      win.__COWOK_SIDECAR_HUMAN_SESSION__ = humanTok;
    }
    if (valid) {
      cachedBaseUrl = valid;
      win.__COWOK_SIDECAR_URL__ = valid;
      for (const wake of readyWaiters) wake();
      readyWaiters.clear();
    }
    return cachedBaseUrl;
  };

  const queryDesktopBootStatus = async (): Promise<string | null> => {
    try {
      const status = (await win.__TAURI_INTERNALS__?.invoke?.(
        "get_desktop_boot_status",
      )) as TauriBootStatusLike | null;
      return applyResolvedSidecar(
        status?.sidecarUrl,
        status?.sidecarDaemonNonce,
        status?.sidecarHumanSessionToken,
      );
    } catch {
      return null;
    }
  };

  const waitForNextTickOrReady = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = globalThis.setTimeout(() => {
        readyWaiters.delete(onWake);
        resolve();
      }, ms);
      const onWake = () => {
        globalThis.clearTimeout(timer);
        readyWaiters.delete(onWake);
        resolve();
      };
      readyWaiters.add(onWake);
    });

  const resolveSidecarUrl = async (): Promise<string | null> => {
    if (cachedBaseUrl) return cachedBaseUrl;
    if (!inFlightResolution) {
      inFlightResolution = (async () => {
        const deadline = Date.now() + waitTimeoutMs;
        while (!disposed) {
          const resolved = await queryDesktopBootStatus();
          if (resolved || disposed || Date.now() >= deadline) {
            return resolved;
          }
          const remaining = Math.max(1, Math.min(pollIntervalMs, deadline - Date.now()));
          await waitForNextTickOrReady(remaining);
          if (cachedBaseUrl) return cachedBaseUrl;
        }
        return cachedBaseUrl;
      })().finally(() => {
        inFlightResolution = null;
      });
    }
    return inFlightResolution;
  };

  // Eagerly query initial sidecar status and subscribe to `cowok://sidecar-ready`
  void queryDesktopBootStatus();
  if (typeof win.__TAURI_INTERNALS__.transformCallback === "function") {
    try {
      const handlerId = win.__TAURI_INTERNALS__.transformCallback((ev: unknown) => {
        const payload = (ev as {
          payload?: {
            sidecarUrl?: unknown;
            sidecarDaemonNonce?: unknown;
            sidecarHumanSessionToken?: unknown;
          };
        })?.payload;
        applyResolvedSidecar(
          payload?.sidecarUrl,
          payload?.sidecarDaemonNonce,
          payload?.sidecarHumanSessionToken,
        );
      });
      void win.__TAURI_INTERNALS__
        .invoke("plugin:event|listen", {
          event: "cowok://sidecar-ready",
          target: { kind: "Any" },
          handler: handlerId,
        })
        .catch(() => undefined);
    } catch {
      // Ignore event plugin registration errors in mocked runtimes
    }
  }

  win.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (rawUrl.startsWith("/api/") || rawUrl === "/api") {
      const base = cachedBaseUrl ?? (await resolveSidecarUrl());
      if (!base) {
        return new Response(
          JSON.stringify({
            ok: false,
            code: "SIDECAR_UNAVAILABLE",
            error: {
              code: "SIDECAR_UNAVAILABLE",
              message:
                "Desktop sidecar daemon is not ready yet. Please wait a moment or restart Cowok Design.",
            },
          }),
          {
            status: 503,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      const rewritten = rewriteApiRequestUrl(rawUrl, base);
      const forwardInit = buildSidecarRequestInit(
        rawUrl,
        input,
        init,
        cachedDaemonNonce,
        cachedHumanSessionToken,
      );
      if (typeof input === "string" || input instanceof URL) {
        return originalFetch(rewritten, forwardInit);
      }
      return originalFetch(new Request(rewritten, input), forwardInit);
    }
    return originalFetch(input, init);
  };

  return () => {
    disposed = true;
    for (const wake of readyWaiters) wake();
    readyWaiters.clear();
    win.fetch = originalFetch;
    win.__COWOK_SIDECAR_BRIDGE_INSTALLED__ = false;
  };
}
