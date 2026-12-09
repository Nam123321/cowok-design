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

  it("rewrites relative /api/* fetches to resolved loopback sidecarUrl when __TAURI_INTERNALS__ is present", async () => {
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const invokeSpy = vi.fn().mockResolvedValue({ sidecarUrl: "http://127.0.0.1:51234" });

    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };

    const cleanup = installTauriSidecarFetchBridge(window);
    await window.fetch("/api/v1/health");

    expect(invokeSpy).toHaveBeenCalledWith("get_desktop_boot_status");
    expect(fetchSpy).toHaveBeenCalledWith("http://127.0.0.1:51234/api/v1/health", undefined);

    cleanup();
  });
});
