interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Opens an https:// URL in the user's default OS browser across macOS, Windows, and Linux
 * when running inside Tauri Desktop WebView, or via window.open in standard browsers.
 */
export async function openExternalUrl(rawUrl: string): Promise<void> {
  const url = rawUrl.trim();
  if (!url) return;

  if (typeof window !== "undefined") {
    const win = window as Window & { __TAURI_INTERNALS__?: TauriInternalsLike };
    if (win.__TAURI_INTERNALS__?.invoke) {
      try {
        await win.__TAURI_INTERNALS__.invoke("open_external_url", { url });
        return;
      } catch {
        // Fall through to browser open if invoke rejects in test or restricted contexts
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
