// @story 04.2, 16.6
// Centralized font-size & native Tauri WebView zoom helper (avoids CSS `zoom` WebKit flex/scroll bugs).

export const FONT_SIZE_TO_SCALE: Record<string, number> = {
  "12px": 0.923,
  "13px": 1,
  "14px": 1.077,
  "15px": 1.154,
};

let lastAppliedNativeScale: number | null = null;

export function resolveUiScaleForFontSize(fontSize: string): number {
  return FONT_SIZE_TO_SCALE[fontSize] ?? 1;
}

export function applyAppFontSize(rawFontSize?: string | null): void {
  if (typeof document === "undefined") return;
  const normalized = rawFontSize && FONT_SIZE_TO_SCALE[rawFontSize] ? rawFontSize : "13px";
  const scale = resolveUiScaleForFontSize(normalized);
  document.documentElement.dataset.fontSize = normalized;
  document.documentElement.style.setProperty("--app-font-size", normalized);
  document.documentElement.style.setProperty("--app-ui-scale", String(scale));

  const win = window as Window & {
    __TAURI_INTERNALS__?: {
      invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  };
  if (win.__TAURI_INTERNALS__?.invoke && lastAppliedNativeScale !== scale) {
    lastAppliedNativeScale = scale;
    void win.__TAURI_INTERNALS__.invoke("set_ui_zoom", { scale }).catch(() => {
      /* ignore when window handle unavailable in test/web */
    });
  }
}
