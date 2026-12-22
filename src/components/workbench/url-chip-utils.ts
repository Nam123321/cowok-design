// @story 04.4, 18.2
// @implements Safe URL detection, standard shortening, and semantic Link chip styling helpers

export const SAFE_URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
const MAX_URL_CHIP_CHARS = 30;
const TRAILING_PUNCT_RE = /[.,;:!?]+$/;

export function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  const m = TRAILING_PUNCT_RE.exec(raw);
  if (!m) return { url: raw, trailing: "" };
  const url = raw.slice(0, m.index);
  return { url, trailing: m[0] };
}

export function shortenUrlLabel(rawUrl: string, maxChars = MAX_URL_CHIP_CHARS): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.replace(/^www\./i, "");
    const rawPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
    const full = `${host}${rawPath}`;
    if (full.length <= maxChars) return full;

    const segments = rawPath.split("/").filter(Boolean);
    if (segments.length >= 2) {
      const last = segments[segments.length - 1]!;
      const compact = `${host}/…/${last}`;
      if (compact.length <= maxChars) return compact;
      const tailBudget = Math.max(6, maxChars - host.length - 3);
      return `${host}/…${last.slice(0, tailBudget)}…`;
    }
    const singleBudget = Math.max(6, maxChars - host.length - 2);
    return `${host}${rawPath.slice(0, singleBudget)}…`;
  } catch {
    const clean = rawUrl.trim();
    return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars - 1)}…`;
  }
}

export function openExternalUrlSafely(rawUrl: string): void {
  if (!isSafeExternalUrl(rawUrl) || typeof window === "undefined") return;
  window.open(rawUrl.trim(), "_blank", "noopener,noreferrer");
}
