// @story 17.8
// @implements AC-05, AC-06 (Loopback & Proxy Live Preview URL Validation Helpers)
import { validateLoopbackExternalTargetUrl } from "../../../lib/validations/live-preview";

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function isSafePreviewUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || trimmed.startsWith("//")) return false;
  if (trimmed.startsWith("/")) {
    const lower = trimmed.toLowerCase();
    if (lower.includes("..") || lower.includes("%2e%2e") || lower.includes("\\")) return false;
    try {
      const parsed = new URL(trimmed, "http://127.0.0.1");
      return parsed.origin === "http://127.0.0.1" && parsed.pathname.startsWith("/api/v1/live-preview/");
    } catch {
      return false;
    }
  }
  return validateLoopbackExternalTargetUrl(trimmed).ok;
}

export function resolvePreviewTargetOrigin(previewUrl: string): string | null {
  if (!isSafePreviewUrl(previewUrl)) return null;
  const base = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1";
  try {
    return new URL(previewUrl, base).origin;
  } catch {
    return null;
  }
}
