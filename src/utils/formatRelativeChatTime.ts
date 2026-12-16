// @story 04.4
type TranslateFn = (key: string, fallback: string) => string;

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

function isSameLocalCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Formats a chat message timestamp for scannability:
 * - Same calendar day: "Vừa xong" / "N phút trước" (< 60m) / "N giờ trước" (>= 1h)
 * - Previous days: localized short date + time (e.g. "13/12, 14:35")
 */
export function formatRelativeChatTime(
  createdAtMs: number | undefined,
  fallbackTimestamp: string,
  locale: string,
  t: TranslateFn,
  nowMs: number = Date.now()
): string {
  if (!createdAtMs || !Number.isFinite(createdAtMs)) {
    return fallbackTimestamp;
  }
  const msgDate = new Date(createdAtMs);
  const nowDate = new Date(nowMs);
  if (Number.isNaN(msgDate.getTime())) {
    return fallbackTimestamp;
  }
  if (isSameLocalCalendarDay(msgDate, nowDate)) {
    const diffMin = Math.max(0, Math.floor((nowMs - createdAtMs) / MS_PER_MINUTE));
    if (diffMin < 1) {
      return t("chat.timeJustNow", "Vừa xong");
    }
    if (diffMin < MINUTES_PER_HOUR) {
      return t("chat.timeMinutesAgo", "{{n}} phút trước").replace("{{n}}", String(diffMin));
    }
    const diffHr = Math.floor(diffMin / MINUTES_PER_HOUR);
    return t("chat.timeHoursAgo", "{{n}} giờ trước").replace("{{n}}", String(diffHr));
  }
  try {
    return new Intl.DateTimeFormat(locale || "vi", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(msgDate);
  } catch {
    return fallbackTimestamp;
  }
}
