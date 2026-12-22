// @story 18.1, 18.2
// @implements Inline @[Quote: "..."] pill tag renderer and smooth scroll jump helper
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { requestCommentRouteByShortId } from "@/features/flow/utils/comment-navigation-registry";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import { resolveOpenCanvasTabContent, shortenFileTagName } from "../FileMentionPopover";
import { isSafeExternalUrl, openExternalUrlSafely, shortenUrlLabel, trimTrailingUrlPunctuation } from "../url-chip-utils";
import { TRACE_ICON_SIZE, WEIGHT_SEMIBOLD } from "./chatStreamTypes";

const INLINE_TOKEN_RE = /@\[Quote:\s*"([^"\]]+)"\]|@\[Comment\s+([^\s(]+)\s+\(([^)]+)\):\s*"([^"\]]*)"\]|@\[File:\s*([^\]]+)\]|(https?:\/\/[^\s<>"'`)\]]+)/gi;
const QUOTE_PILL_MAX_LABEL_CHARS = 28;
const QUOTE_HIGHLIGHT_DURATION_MS = 2400;
const QUOTE_FALLBACK_MIN_PREFIX_CHARS = 10;
const BLOCK_MATCH_SELECTOR = 'li, p, h1, h2, h3, h4, pre, td, th, [role="listitem"], blockquote';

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

function findEffectiveNeedle(haystackLower: string, rawNeedle: string): string {
  if (haystackLower.includes(rawNeedle)) return rawNeedle;
  const lastSpaceIdx = rawNeedle.lastIndexOf(" ");
  if (lastSpaceIdx >= QUOTE_FALLBACK_MIN_PREFIX_CHARS) {
    const trimmed = rawNeedle.slice(0, lastSpaceIdx).trimEnd();
    if (haystackLower.includes(trimmed)) return trimmed;
  }
  return rawNeedle;
}

function findSmallestMatchingBlock(msgEl: HTMLElement, needle: string): HTMLElement | null {
  const blocks = Array.from(msgEl.querySelectorAll<HTMLElement>(BLOCK_MATCH_SELECTOR));
  let best: HTMLElement | null = null;
  for (const b of blocks) {
    const text = stripInlineMarkdown(b.textContent || "").toLowerCase();
    if (!matchesQuotedText(text, needle)) continue;
    if (!best || text.length < (best.textContent || "").length) {
      best = b;
    }
  }
  return best;
}

function tryHighlightExactTextNode(container: HTMLElement, needle: string): HTMLElement | null {
  if (typeof document.createTreeWalker !== "function") return null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    const val = node.nodeValue || "";
    const lower = val.toLowerCase();
    const idx = lower.indexOf(needle);
    if (idx >= 0 && needle.length > 0 && node.parentElement) {
      const mark = document.createElement("mark");
      mark.setAttribute("data-quote-match", "true");
      mark.style.backgroundColor = "var(--human-soft)";
      mark.style.color = "inherit";
      mark.style.borderRadius = "3px";
      mark.style.padding = "0 2px";
      mark.style.outline = "1.5px solid var(--border-focus)";
      const matchLen = Math.min(needle.length, val.length - idx);
      const afterNode = node.splitText(idx + matchLen);
      const matchNode = node.splitText(idx);
      mark.appendChild(matchNode);
      afterNode.parentNode?.insertBefore(mark, afterNode);
      return mark;
    }
    node = walker.nextNode() as Text | null;
  }
  return null;
}

function applyTemporaryHighlight(el: HTMLElement, isInlineMark: boolean): void {
  el.setAttribute("data-quote-highlighted", "true");
  const prev = {
    outline: el.style.outline,
    offset: el.style.outlineOffset,
    bg: el.style.backgroundColor,
    radius: el.style.borderRadius,
  };
  if (!isInlineMark) {
    el.style.outline = "1.5px solid var(--border-focus)";
    el.style.outlineOffset = "2px";
    el.style.backgroundColor = "var(--bg-selected)";
    el.style.borderRadius = "var(--radius-xs)";
  }
  window.setTimeout(() => {
    if (isInlineMark && el.parentNode) {
      const parent = el.parentNode;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
      parent.normalize();
      return;
    }
    el.removeAttribute("data-quote-highlighted");
    el.style.outline = prev.outline;
    el.style.outlineOffset = prev.offset;
    el.style.backgroundColor = prev.bg;
    el.style.borderRadius = prev.radius;
  }, QUOTE_HIGHLIGHT_DURATION_MS);
}

export function jumpToQuotedSourceMessage(rawExcerpt: string, currentMsgId: string, rootNode: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const normalizedNeedle = stripInlineMarkdown(rawExcerpt.replace(/\.\.\.$/, "").replace(/…$/, "")).toLowerCase();
  if (!normalizedNeedle) return;
  const streamEl =
    (rootNode?.closest(".chat-message-stream") as HTMLElement | null) ??
    (rootNode?.closest(".workbench-chat-panel")?.querySelector(".chat-message-stream") as HTMLElement | null) ??
    (rootNode?.closest(".contextual-node-floating-chat")?.querySelector(".chat-message-stream") as HTMLElement | null) ??
    document;
  const candidates = Array.from(streamEl.querySelectorAll<HTMLElement>("[data-chat-msg-id]"));
  const targetMsg = candidates
    .reverse()
    .find((el) => {
      const cid = el.getAttribute("data-chat-msg-id");
      if (!cid || (currentMsgId && cid === currentMsgId)) return false;
      return matchesQuotedText(stripInlineMarkdown(el.textContent || "").toLowerCase(), normalizedNeedle);
    });
  if (!targetMsg) return;
  const matchedBlock = findSmallestMatchingBlock(targetMsg, normalizedNeedle);
  const searchScope = matchedBlock ?? targetMsg;
  const effectiveNeedle = findEffectiveNeedle(
    (searchScope.textContent || "").toLowerCase(),
    normalizedNeedle
  );
  const exactMark = tryHighlightExactTextNode(searchScope, effectiveNeedle);
  const scrollTarget = exactMark ?? matchedBlock ?? targetMsg;
  if (typeof scrollTarget.scrollIntoView === "function") {
    scrollTarget.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  applyTemporaryHighlight(scrollTarget, Boolean(exactMark));
  if (scrollTarget !== targetMsg) {
    targetMsg.setAttribute("data-quote-highlighted", "true");
    window.setTimeout(() => targetMsg.removeAttribute("data-quote-highlighted"), QUOTE_HIGHLIGHT_DURATION_MS);
  }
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

const CommentPillButton: React.FC<{
  scope: string;
  shortId: string;
  excerpt: string;
  pillIndex: number;
  projectId?: string;
  jumpTitle: string;
}> = ({ scope, shortId, excerpt, pillIndex, projectId, jumpTitle }) => (
  <button
    type="button"
    data-testid={`chat-comment-pill-${pillIndex}`}
    title={`${jumpTitle} (${shortId}): "${excerpt}"`}
    aria-label={`${jumpTitle} ${shortId}: ${excerpt}`}
    onClick={(e) => {
      e.stopPropagation();
      requestCommentRouteByShortId({ shortId, projectId, excerpt });
    }}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
      maxWidth: "240px",
      padding: "1px 7px",
      margin: "0 2px",
      borderRadius: "var(--radius-pill)",
      border: "1px solid var(--border-default)",
      backgroundColor: "var(--bg-subtle)",
      color: "var(--text-primary)",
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
    <BrandIcon name="message-square" size={TRACE_ICON_SIZE} color="var(--action-primary)" />
    <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--action-primary)", flexShrink: 0 }}>
      {shortId}
    </span>
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {excerpt ? formatCompactQuoteLabel(excerpt) : scope}
    </span>
  </button>
);

const InlineFilePillButton: React.FC<{
  rawFileName: string;
  pillIndex: number;
  projectId?: string;
  openTitle: string;
}> = ({ rawFileName, pillIndex, projectId, openTitle }) => {
  const matched = resolveOpenCanvasTabContent(rawFileName);
  const fullLabel = matched?.fileName || rawFileName;
  return (
    <button
      type="button"
      data-testid={`chat-inline-file-pill-${pillIndex}`}
      title={`${openTitle}: ${fullLabel}`}
      aria-label={`${openTitle}: ${fullLabel}`}
      onClick={(e) => {
        e.stopPropagation();
        const params = resolveCanvasTabParamsForFile(fullLabel, matched?.content);
        dispatchOpenCanvasFileTab({ ...params, ...(projectId ? { projectId } : {}) });
      }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        maxWidth: "220px",
        padding: "1px 7px",
        margin: "0 2px",
        borderRadius: "var(--radius-pill)",
        border: "1px solid var(--state-info)",
        backgroundColor: "var(--state-info-soft)",
        color: "var(--text-primary)",
        fontSize: "11px",
        fontFamily: "var(--font-mono)",
        fontWeight: WEIGHT_SEMIBOLD,
        lineHeight: "1.4",
        cursor: "pointer",
        verticalAlign: "baseline",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      <BrandIcon name="file" size={TRACE_ICON_SIZE} color="var(--state-info)" style={{ flexShrink: 0 }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {shortenFileTagName(fullLabel)}
      </span>
    </button>
  );
};

const InlineLinkChipButton: React.FC<{
  url: string;
  pillIndex: number;
}> = ({ url, pillIndex }) => (
  <button
    type="button"
    data-testid={`chat-inline-link-pill-${pillIndex}`}
    title={url}
    aria-label={url}
    onClick={(e) => {
      e.stopPropagation();
      openExternalUrlSafely(url);
    }}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: "4px",
      maxWidth: "230px",
      padding: "1px 7px",
      margin: "0 2px",
      borderRadius: "var(--radius-pill)",
      border: "1px dashed var(--action-link)",
      backgroundColor: "var(--bg-surface)",
      color: "var(--action-link)",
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
    <BrandIcon name="link" size={TRACE_ICON_SIZE} color="currentColor" style={{ flexShrink: 0 }} />
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {shortenUrlLabel(url)}
    </span>
  </button>
);

export function renderHumanBodyWithQuotePills(
  cleanBody: string,
  currentMsgId: string,
  rootRef: React.RefObject<HTMLDivElement | null>,
  t: (k: string, f: string) => string,
  projectId?: string
): React.ReactNode {
  if (!cleanBody.includes("@[Quote:") && !cleanBody.includes("@[Comment ") && !cleanBody.includes("@[File:") && !cleanBody.includes("http://") && !cleanBody.includes("https://")) return cleanBody;
  const parts: React.ReactNode[] = [];
  INLINE_TOKEN_RE.lastIndex = 0;
  let lastIdx = 0;
  let quoteIdx = 0;
  let commentIdx = 0;
  let fileIdx = 0;
  let linkIdx = 0;
  let match: RegExpExecArray | null = INLINE_TOKEN_RE.exec(cleanBody);
  while (match !== null) {
    if (match.index > lastIdx) parts.push(cleanBody.slice(lastIdx, match.index));
    if (match[1] !== undefined) {
      const pillIndex = quoteIdx;
      quoteIdx += 1;
      parts.push(
        <QuotePillButton
          key={`qp-${pillIndex}`}
          pillIndex={pillIndex}
          rawExcerpt={match[1] || ""}
          currentMsgId={currentMsgId}
          rootRef={rootRef}
          jumpTitle={t("chat.quoteJumpTitle", "Đi tới dòng được trích dẫn")}
        />
      );
    } else if (match[5] !== undefined) {
      const pillIndex = fileIdx;
      fileIdx += 1;
      parts.push(
        <InlineFilePillButton
          key={`fp-${pillIndex}`}
          pillIndex={pillIndex}
          rawFileName={(match[5] || "").trim()}
          projectId={projectId}
          openTitle={t("overview.openFileInCanvas", "Mở tệp trên Canvas")}
        />
      );
    } else if (match[6] !== undefined) {
      const { url, trailing } = trimTrailingUrlPunctuation(match[6]);
      if (isSafeExternalUrl(url)) {
        const pillIndex = linkIdx;
        linkIdx += 1;
        parts.push(<InlineLinkChipButton key={`lp-${pillIndex}`} pillIndex={pillIndex} url={url} />);
        if (trailing) parts.push(trailing);
      } else {
        parts.push(match[0]);
      }
    } else {
      const pillIndex = commentIdx;
      commentIdx += 1;
      parts.push(
        <CommentPillButton
          key={`cp-${pillIndex}`}
          pillIndex={pillIndex}
          scope={match[2] || ""}
          shortId={(match[3] || "").trim()}
          excerpt={match[4] || ""}
          projectId={projectId}
          jumpTitle={t("chat.commentJumpTitle", "Đi tới màn hình và bình luận")}
        />
      );
    }
    lastIdx = match.index + match[0].length;
    match = INLINE_TOKEN_RE.exec(cleanBody);
  }
  if (lastIdx < cleanBody.length) parts.push(cleanBody.slice(lastIdx));
  return parts.length > 0 ? parts : cleanBody;
}
