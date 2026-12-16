// @vitest-environment jsdom
// @story 12.2
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiHarnessDaemon } from "../harness-daemon";

describe("apiHarnessDaemon.pickNativeFolder Tauri IPC vs HTTP fallback", () => {
  afterEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it("uses non-blocking Tauri pick_project_folder_native DTO directly without calling /api/fs/pick-native", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invokeMock = vi.fn().mockResolvedValue({
      cancelled: false,
      path: "/Users/test/cowok-brand-product-system",
      is_git_repo: true,
    });
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invokeMock } }).__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    };

    const res = await apiHarnessDaemon.pickNativeFolder({ initial_path: "/Users/test", prompt: "Pick folder" });
    expect(invokeMock).toHaveBeenCalledWith("pick_project_folder_native", {
      initialPath: "/Users/test",
      prompt: "Pick folder",
    });
    expect(res).toEqual({
      cancelled: false,
      path: "/Users/test/cowok-brand-product-system",
      is_git_repo: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("handles cancelled null or object responses cleanly in Tauri desktop", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invokeMock = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ cancelled: true, path: null, is_git_repo: false });
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invokeMock } }).__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    };

    expect(await apiHarnessDaemon.pickNativeFolder()).toEqual({
      cancelled: true,
      path: null,
      is_git_repo: false,
    });
    expect(await apiHarnessDaemon.pickNativeFolder()).toEqual({
      cancelled: true,
      path: null,
      is_git_repo: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does NOT silently fall through to osascript /api/fs/pick-native when Tauri IPC throws", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invokeMock = vi.fn().mockRejectedValue(new Error("TAURI_DIALOG_ABORTED"));
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invokeMock } }).__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    };

    await expect(apiHarnessDaemon.pickNativeFolder()).rejects.toThrow("TAURI_DIALOG_ABORTED");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
