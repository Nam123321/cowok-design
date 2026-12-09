/**
 * Transparent loopback fetch bridge for Tauri v2 Desktop WebView (`Channel 2`).
 *
 * Inside the Tauri v2 bundle (`tauri://localhost`), relative `/api/*` requests cannot resolve
 * unless routed to the ephemeral loopback port spawned by the `cowok-design` sidecar in Rust main.
 * No-ops safely in web browser / Vitest environments when `__TAURI_INTERNALS__` is absent.
 */

const LOOPBACK_URL_RE = /^http:\/\/127\.0\.0\.1:(\d+)$/;

interface TauriBootStatusLike {
  sidecarUrl?: string | null;
}

interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  transformCallback?: (callback: (event: unknown) => void, once?: boolean) => number;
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

export function rewriteApiRequestUrl(input: string, sidecarBaseUrl: string): string {
  if (!input.startsWith("/api/") && input !== "/api") {
    return input;
  }
  return `${sidecarBaseUrl}${input}`;
}

export function installTauriSidecarFetchBridge(targetWindow?: Window): () => void {
  const win = (targetWindow ?? (typeof window !== "undefined" ? window : undefined)) as
    | (Window & {
        __TAURI_INTERNALS__?: TauriInternalsLike;
        __COWOK_SIDECAR_BRIDGE_INSTALLED__?: boolean;
        __COWOK_SIDECAR_URL__?: string | null;
      })
    | undefined;

  if (!win || !win.__TAURI_INTERNALS__?.invoke || win.__COWOK_SIDECAR_BRIDGE_INSTALLED__) {
    return () => undefined;
  }
  win.__COWOK_SIDECAR_BRIDGE_INSTALLED__ = true;

  let cachedBaseUrl: string | null = validateLoopbackSidecarUrl(win.__COWOK_SIDECAR_URL__);
  let inFlightResolution: Promise<string | null> | null = null;
  const originalFetch = win.fetch.bind(win);

  const resolveSidecarUrl = async (): Promise<string | null> => {
    if (cachedBaseUrl) return cachedBaseUrl;
    if (!inFlightResolution) {
      inFlightResolution = (async () => {
        try {
          const status = (await win.__TAURI_INTERNALS__?.invoke?.(
            "get_desktop_boot_status",
          )) as TauriBootStatusLike | null;
          const valid = validateLoopbackSidecarUrl(status?.sidecarUrl);
          if (valid) {
            cachedBaseUrl = valid;
            win.__COWOK_SIDECAR_URL__ = valid;
          }
          return cachedBaseUrl;
        } catch {
          return null;
        } finally {
          inFlightResolution = null;
        }
      })();
    }
    return inFlightResolution;
  };

  // Eagerly query initial sidecar status and subscribe to `cowok://sidecar-ready`
  void resolveSidecarUrl();
  if (typeof win.__TAURI_INTERNALS__.transformCallback === "function") {
    try {
      const handlerId = win.__TAURI_INTERNALS__.transformCallback((ev: unknown) => {
        const payload = (ev as { payload?: { sidecarUrl?: unknown } })?.payload;
        const valid = validateLoopbackSidecarUrl(payload?.sidecarUrl);
        if (valid) {
          cachedBaseUrl = valid;
          win.__COWOK_SIDECAR_URL__ = valid;
        }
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
      if (base) {
        const rewritten = rewriteApiRequestUrl(rawUrl, base);
        if (typeof input === "string" || input instanceof URL) {
          return originalFetch(rewritten, init);
        }
        return originalFetch(new Request(rewritten, input), init);
      }
    }
    return originalFetch(input, init);
  };

  return () => {
    win.fetch = originalFetch;
    win.__COWOK_SIDECAR_BRIDGE_INSTALLED__ = false;
  };
}
