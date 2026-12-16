// @story 17.5
// Detects desktop macOS Tauri runtime where Overlay titlebar merges native traffic lights with app top chrome.
export function isMacTauriOverlay(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as Record<string, unknown>;
  const hasTauri = "__TAURI_INTERNALS__" in win || "__TAURI__" in win;
  if (!hasTauri) return false;
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const plat = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  return /Mac/i.test(plat);
}
