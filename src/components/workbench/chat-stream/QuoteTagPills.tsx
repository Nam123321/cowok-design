// @story 18.1, 18.2
// @implements Inline @[Quote: "..."] pill tag renderer and smooth scroll jump helper
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { TRACE_ICON_SIZE, WEIGHT_SEMIBOLD } from "./chatStreamTypes";

const QUOTE_TOKEN_RE = /@\[Quote:\s*"([^"\]]+)"\]/g;
const QUOTE_PILL_MAX_LABEL_CHARS = 28;
const QUOTE_HIGHLIGHT_DURATION_MS = 1800;
const QUOTE_FALLBACK_MIN_PREFIX_CHARS = 10;

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*`~]+/g, "")
    .replace(/^[#>\s-]+/gm, "")
    .replace(/(^|\s)_+|_+(\s|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function formatCompactQuoteLabel(rawExcerpt: string): string {
  const normalized = stripInlineMarkdown(rawExcerpt);
  if (normalized.length <= QUOTE_PILL_MAX_LABEL_CHARS) return normalized;
  return `${normalized.slice(0, QUOTE_PILL_MAX_LABEL_CHARS - 1).trimEnd()}…`;
}

function matchesQuotedText(elText: string, needle: string): boolean {
  if (elText.includes(needle)) return true;
  const lastSpaceIdx = needle.lastIndexOf(" ");
  if (lastSpaceIdx >= QUOTE_FALLBACK_MIN_PREFIX_CHARS) {
    return elText.includes(needle.slice(0, lastSpaceIdx).trimEnd());
  }
  return false;
}

function jumpToQuotedSourceMessage(rawExcerpt: string, currentMsgId: string, rootNode: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const normalizedNeedle = stripInlineMarkdown(rawExcerpt.replace(/\.\.\.$/, "").replace(/…$/, "")).toLowerCase();
  if (!normalizedNeedle) return;
  const streamEl = (rootNode?.closest(".chat-message-stream") as HTMLElement | null) ?? document;
  const candidates = Array.from(streamEl.querySelectorAll<HTMLElement>("[data-chat-msg-id]"));
  const targetEl = candidates
    .reverse()
    .find((el) => {
      const cid = el.getAttribute("data-chat-msg-id");
      if (!cid || cid === currentMsgId) return false;
      return matchesQuotedText(stripInlineMarkdown(el.textContent || "").toLowerCase(), normalizedNeedle);
    });
  if (!targetEl) return;
  if (typeof targetEl.scrollIntoView === "function") targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
  targetEl.setAttribute("data-quote-highlighted", "true");
  const prev = { outline: targetEl.style.outline, offset: targetEl.style.outlineOffset, bg: targetEl.style.backgroundColor };
  targetEl.style.outline = "1.5px solid var(--border-focus)";
  targetEl.style.outlineOffset = "2px";
  targetEl.style.backgroundColor = "var(--bg-selected)";
  window.setTimeout(() => {
    targetEl.removeAttribute("data-quote-highlighted");
    targetEl.style.outline = prev.outline;
    targetEl.style.outlineOffset = prev.offset;
    targetEl.style.backgroundColor = prev.bg;
  }, QUOTE_HIGHLIGHT_DURATION_MS);
}

const QuotePillButton: React.FC<{
  rawExcerpt: string;
  pillIndex: number;
  currentMsgId: string;
  rootRef: React.RefObject<HTMLDivElement | null>;
  jumpTitle: string;
}> = ({ rawExcerpt, pillIndex, currentMsgId, rootRef, jumpTitle }) => (
  <button
    type="button"
    data-testid={`chat-quote-pill-${pillIndex}`}
    title={`${jumpTitle}: "${rawExcerpt}"`}
    aria-label={`${jumpTitle}: ${rawExcerpt}`}
    onClick={(e) => {
      e.stopPropagation();
      jumpToQuotedSourceMessage(rawExcerpt, currentMsgId, rootRef.current);
    }}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
      maxWidth: "220px",
      padding: "1px 7px",
      margin: "0 2px",
      borderRadius: "var(--radius-pill)",
      border: "1px solid var(--border-focus)",
      backgroundColor: "var(--bg-selected)",
      color: "var(--action-primary)",
      fontSize: "11.5px",
      fontWeight: WEIGHT_SEMIBOLD,
      lineHeight: "1.4",
      cursor: "pointer",
      verticalAlign: "baseline",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    }}
  >
    <BrandIcon name="reply" size={TRACE_ICON_SIZE} color="currentColor" />
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {formatCompactQuoteLabel(rawExcerpt)}
    </span>
  </button>
);

export function renderHumanBodyWithQuotePills(
  cleanBody: string,
  currentMsgId: string,
  rootRef: React.RefObject<HTMLDivElement | null>,
  t: (k: string, f: string) => string
): React.ReactNode {
  if (!cleanBody.includes("@[Quote:")) return cleanBody;
  const parts: React.ReactNode[] = [];
  QUOTE_TOKEN_RE.lastIndex = 0;
  let lastIdx = 0;
  let idx = 0;
  let match: RegExpExecArray | null = QUOTE_TOKEN_RE.exec(cleanBody);
  while (match !== null) {
    if (match.index > lastIdx) parts.push(cleanBody.slice(lastIdx, match.index));
    const rawExcerpt = match[1] || "";
    const pillIndex = idx;
    idx += 1;
    parts.push(
      <QuotePillButton
        key={`qp-${pillIndex}`}
        pillIndex={pillIndex}
        rawExcerpt={rawExcerpt}
        currentMsgId={currentMsgId}
        rootRef={rootRef}
        jumpTitle={t("chat.quoteJumpTitle", "Đi tới tin nhắn được trích dẫn")}
      />
    );
    lastIdx = match.index + match[0].length;
    match = QUOTE_TOKEN_RE.exec(cleanBody);
  }
  if (lastIdx < cleanBody.length) parts.push(cleanBody.slice(lastIdx));
  return parts.length > 0 ? parts : cleanBody;
}
