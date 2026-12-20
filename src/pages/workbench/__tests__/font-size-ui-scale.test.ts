// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { applyAppFontSize, resolveUiScaleForFontSize } from "../../../lib/ui-scale";

describe("Font Size & Native Tauri Zoom Bridge", () => {
  it("resolves scale factors and invokes set_ui_zoom without CSS zoom hacks", () => {
    const invokeMock = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    };

    expect(resolveUiScaleForFontSize("12px")).toBe(0.923);
    expect(resolveUiScaleForFontSize("13px")).toBe(1);
    expect(resolveUiScaleForFontSize("14px")).toBe(1.077);
    expect(resolveUiScaleForFontSize("15px")).toBe(1.154);

    applyAppFontSize("15px");
    expect(document.documentElement.dataset.fontSize).toBe("15px");
    expect(document.documentElement.style.getPropertyValue("--app-font-size")).toBe("15px");
    expect(document.documentElement.style.getPropertyValue("--app-ui-scale")).toBe("1.154");
    expect(invokeMock).toHaveBeenCalledWith("set_ui_zoom", { scale: 1.154 });

    applyAppFontSize("12px");
    expect(document.documentElement.dataset.fontSize).toBe("12px");
    expect(invokeMock).toHaveBeenCalledWith("set_ui_zoom", { scale: 0.923 });

    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
});
