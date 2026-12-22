// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installTauriSidecarFetchBridge,
  rewriteApiRequestUrl,
  validateLoopbackSidecarUrl,
} from "../../src/lib/tauri-sidecar-fetch";

describe("tauri-sidecar-fetch bridge (Story 12.2 Desktop WebView)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    delete (window as unknown as { __COWOK_SIDECAR_BRIDGE_INSTALLED__?: boolean })
      .__COWOK_SIDECAR_BRIDGE_INSTALLED__;
    delete (window as unknown as { __COWOK_SIDECAR_URL__?: string | null }).__COWOK_SIDECAR_URL__;
    delete (window as unknown as { __COWOK_SIDECAR_DAEMON_NONCE__?: string | null })
      .__COWOK_SIDECAR_DAEMON_NONCE__;
    delete (window as unknown as { __COWOK_SIDECAR_HUMAN_SESSION__?: string | null })
      .__COWOK_SIDECAR_HUMAN_SESSION__;
  });

  it("validates strict loopback URLs and rejects external origins", () => {
    expect(validateLoopbackSidecarUrl("http://127.0.0.1:49152/")).toBe("http://127.0.0.1:49152");
    expect(validateLoopbackSidecarUrl("https://evil.example:4170")).toBeNull();
    expect(validateLoopbackSidecarUrl("http://127.0.0.1:0")).toBeNull();
    expect(rewriteApiRequestUrl("/api/v1/health", "http://127.0.0.1:49152")).toBe(
      "http://127.0.0.1:49152/api/v1/health",
    );
    expect(rewriteApiRequestUrl("https://example.com/ok", "http://127.0.0.1:49152")).toBe(
      "https://example.com/ok",
    );
  });

  it("rewrites relative /api/* fetches to resolved loopback sidecarUrl and keeps nonce scoped to local-session", async () => {
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const invokeSpy = vi.fn().mockResolvedValue({
      sidecarUrl: "http://127.0.0.1:51234",
      sidecarDaemonNonce: "nonce-desktop-xyz",
      sidecarHumanSessionToken: "cwk_human_desktop_abc",
    });

    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };

    const cleanup = installTauriSidecarFetchBridge(window);
    await window.fetch("/api/doctor/cli-matrix");

    expect(invokeSpy).toHaveBeenCalledWith("get_desktop_boot_status");
    const doctorCall = fetchSpy.mock.calls[0];
    expect(doctorCall?.[0]).toBe("http://127.0.0.1:51234/api/doctor/cli-matrix");
    const doctorHeaders = new Headers(doctorCall?.[1]?.headers);
    expect(doctorHeaders.get("X-Cowok-Human-Session")).toBe("cwk_human_desktop_abc");
    expect(doctorHeaders.get("X-Cowok-Daemon-Nonce")).toBeNull();

    await window.fetch("/api/auth/local-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "editor" }),
    });
    const sessionCall = fetchSpy.mock.calls[1];
    expect(sessionCall?.[0]).toBe("http://127.0.0.1:51234/api/auth/local-session");
    const sentHeaders = new Headers(sessionCall?.[1]?.headers);
    expect(sentHeaders.get("X-Cowok-Daemon-Nonce")).toBe("nonce-desktop-xyz");
    expect(sentHeaders.get("X-Cowok-Human-Session")).toBe("cwk_human_desktop_abc");
    expect(sentHeaders.get("Content-Type")).toBe("application/json");

    await window.fetch("https://example.com/public");
    const extCall = fetchSpy.mock.calls[2];
    expect(extCall?.[0]).toBe("https://example.com/public");
    expect(extCall?.[1]).toBeUndefined();

    cleanup();
  });

  it("waits for cowok://sidecar-ready event when initial get_desktop_boot_status has sidecarUrl null", async () => {
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    let readyCallback: ((ev: unknown) => void) | undefined;
    const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
      if (cmd === "get_desktop_boot_status") {
        return Promise.resolve({ sidecarUrl: null, sidecarDaemonNonce: null });
      }
      return Promise.resolve(undefined);
    });

    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
      transformCallback: (cb: (ev: unknown) => void) => {
        readyCallback = cb;
        return 42;
      },
    };

    const cleanup = installTauriSidecarFetchBridge(window, {
      waitTimeoutMs: 2_000,
      pollIntervalMs: 50,
    });

    const pendingFetch = window.fetch("/api/auth/local-session", {
      method: "POST",
      body: JSON.stringify({ role: "editor" }),
    });

    setTimeout(() => {
      readyCallback?.({
        payload: {
          sidecarUrl: "http://127.0.0.1:54999",
          sidecarDaemonNonce: "nonce-ready-99",
        },
      });
    }, 20);

    await pendingFetch;
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("http://127.0.0.1:54999/api/auth/local-session");
    const sentHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(sentHeaders.get("X-Cowok-Daemon-Nonce")).toBe("nonce-ready-99");

    cleanup();
  });

  it("returns structured 503 JSON instead of calling relative originalFetch when sidecar never becomes ready", async () => {
    const fetchSpy = vi.spyOn(window, "fetch");
    const invokeSpy = vi.fn().mockResolvedValue({ sidecarUrl: null, sidecarDaemonNonce: null });
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };

    const cleanup = installTauriSidecarFetchBridge(window, {
      waitTimeoutMs: 60,
      pollIntervalMs: 20,
    });

    const resp = await window.fetch("/api/plugins/registry");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(resp.status).toBe(503);
    const body = (await resp.json()) as { code?: string };
    expect(body.code).toBe("SIDECAR_UNAVAILABLE");

    cleanup();
  });
});
