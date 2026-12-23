// @story 04.4, 18.2
// @implements Rich contentEditable composer with true inline atomic pills (File / Quote / Node / Comment)
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { loadPersistedSettings } from "@/utils/workbench-settings-storage";
import { requestCommentRouteByShortId } from "@/features/flow/utils/comment-navigation-registry";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import { resolveOpenCanvasTabContent, shortenFileTagName } from "./FileMentionPopover";
import { jumpToQuotedSourceMessage } from "./chat-stream/QuoteTagPills";
import { handleComposerListKeyDown, insertTokenAtSelection } from "./composer-list-helper";
import { isSafeExternalUrl, openExternalUrlSafely, shortenUrlLabel, trimTrailingUrlPunctuation } from "./url-chip-utils";

const COMPOSER_MIN_HEIGHT_PX = 22;
const COMPOSER_MAX_HEIGHT_PX = 168;
const IME_COMPOSITION_KEYCODE = 229;
const MAX_QUOTE_LABEL_CHARS = 24;
const INLINE_TOKEN_RE =
  /@\[Quote:\s*"([^"\]]+)"\]|@\[Comment\s+([^\s(]+)\s+\(([^)]+)\):\s*"([^"\]]*)"\]|@\[File:\s*([^\]]+)\]|(\[Node\s+[^\]]+\])|(https?:\/\/[^\s<>"'`)\]]+)/gi;
const SVG_NS = "http://www.w3.org/2000/svg";

export type InlineSegment =
  | { kind: "text"; value: string; start: number; end: number }
  | {
      kind: "file" | "quote" | "comment" | "node" | "link";
      rawToken: string;
      label: string;
      shortId?: string;
      scope?: string;
      start: number;
      end: number;
    };

export function parseInlineComposerSegments(value: string): InlineSegment[] {
  if (!value) return [];
  if (!value.includes("@[") && !value.includes("[Node ") && !value.includes("http://") && !value.includes("https://")) {
    return [{ kind: "text", value, start: 0, end: value.length }];
  }
  const out: InlineSegment[] = [];
  let cursor = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null = INLINE_TOKEN_RE.exec(value);
  while (m !== null) {
    if (m.index > cursor) {
      out.push({ kind: "text", value: value.slice(cursor, m.index), start: cursor, end: m.index });
    }
    const end = m.index + m[0].length;
    if (m[1] !== undefined) {
      out.push({ kind: "quote", rawToken: m[0], label: m[1] || "", start: m.index, end });
    } else if (m[2] !== undefined) {
      out.push({
        kind: "comment",
        rawToken: m[0],
        scope: m[2] || "",
        shortId: (m[3] || "").trim(),
        label: m[4] || "",
        start: m.index,
        end,
      });
    } else if (m[5] !== undefined) {
      out.push({ kind: "file", rawToken: m[0], label: (m[5] || "").trim(), start: m.index, end });
    } else if (m[6] !== undefined) {
      out.push({ kind: "node", rawToken: m[0], label: m[6], start: m.index, end });
    } else if (m[7] !== undefined) {
      const { url, trailing } = trimTrailingUrlPunctuation(m[7]);
      if (isSafeExternalUrl(url)) {
        const urlEnd = m.index + url.length;
        out.push({ kind: "link", rawToken: url, label: url, start: m.index, end: urlEnd });
        if (trailing) {
          out.push({ kind: "text", value: trailing, start: urlEnd, end });
        }
      } else {
        out.push({ kind: "text", value: m[0], start: m.index, end });
      }
    }
    cursor = end;
    m = INLINE_TOKEN_RE.exec(value);
  }
  if (cursor < value.length) {
    out.push({ kind: "text", value: value.slice(cursor), start: cursor, end: value.length });
  }
  return out;
}

export function removeInlineTokenRange(value: string, start: number, end: number): string {
  const before = value.slice(0, start).replace(/[ \t]+$/, "");
  const after = value.slice(end).replace(/^[ \t]+/, "");
  if (before && after) return `${before} ${after}`;
  return `${before}${after}`;
}

function serializeNode(node: Node, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push((node.textContent || "").replace(/\u200B/g, ""));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  if (el.dataset.inlineToken) {
    out.push(el.dataset.inlineToken);
    return;
  }
  if (el.tagName === "BR") {
    if (el.dataset.trailing !== "true") out.push("\n");
    return;
  }
  const isBlock = el.tagName === "DIV" || el.tagName === "P";
  if (isBlock && out.length > 0 && !out[out.length - 1]?.endsWith("\n")) {
    out.push("\n");
  }
  el.childNodes.forEach((child) => serializeNode(child, out));
}

export function serializeRichComposerDom(root: HTMLElement): string {
  const parts: string[] = [];
  root.childNodes.forEach((child) => serializeNode(child, parts));
  return parts.join("");
}

function nodeSerializedLength(node: Node): number {
  const parts: string[] = [];
  serializeNode(node, parts);
  return parts.join("").length;
}

function computeOffsetUpTo(root: Node, target: Node, targetOffset: number): number {
  if (target === root) {
    let total = 0;
    for (let i = 0; i < targetOffset && i < root.childNodes.length; i += 1) {
      total += nodeSerializedLength(root.childNodes[i]!);
    }
    return total;
  }
  let total = 0;
  let found = false;
  const walk = (node: Node) => {
    if (found) return;
    if (node === target) {
      if (node.nodeType === Node.TEXT_NODE) {
        total += (node.textContent || "").slice(0, targetOffset).replace(/\u200B/g, "").length;
      } else {
        for (let i = 0; i < targetOffset && i < node.childNodes.length; i += 1) {
          total += nodeSerializedLength(node.childNodes[i]!);
        }
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).dataset.inlineToken) {
      if (node.contains(target)) {
        total += ((node as HTMLElement).dataset.inlineToken || "").length;
        found = true;
        return;
      }
      total += ((node as HTMLElement).dataset.inlineToken || "").length;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      total += (node.textContent || "").replace(/\u200B/g, "").length;
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === "BR") {
      if ((node as HTMLElement).dataset.trailing !== "true") total += 1;
      return;
    }
    node.childNodes.forEach((child) => walk(child));
  };
  walk(root);
  return total;
}

export function getSerializedCaretRange(root: HTMLElement): { start: number; end: number } {
  const fullLen = serializeRichComposerDom(root).length;
  const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
    ? window.getSelection()
    : null;
  if (!sel || sel.rangeCount === 0) return { start: fullLen, end: fullLen };
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return { start: fullLen, end: fullLen };
  }
  const a = computeOffsetUpTo(root, range.startContainer, range.startOffset);
  const b = computeOffsetUpTo(root, range.endContainer, range.endOffset);
  return { start: Math.min(a, b, fullLen), end: Math.min(Math.max(a, b), fullLen) };
}

export function setSerializedCaretOffset(root: HTMLElement, rawOffset: number): void {
  const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
    ? window.getSelection()
    : null;
  if (!sel || typeof document.createRange !== "function") return;
  const target = Math.max(0, rawOffset);
  let acc = 0;
  const range = document.createRange();
  let placed = false;

  for (let i = 0; i < root.childNodes.length; i += 1) {
    const child = root.childNodes[i]!;
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.textContent || "").length;
      if (target <= acc + len) {
        range.setStart(child, Math.max(0, target - acc));
        placed = true;
        break;
      }
      acc += len;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      if (el.dataset.inlineToken) {
        const len = el.dataset.inlineToken.length;
        if (target <= acc) {
          range.setStart(root, i);
          placed = true;
          break;
        }
        if (target <= acc + len) {
          range.setStart(root, i + 1);
          placed = true;
          break;
        }
        acc += len;
      } else if (el.tagName === "BR" && el.dataset.trailing !== "true") {
        if (target <= acc) {
          range.setStart(root, i);
          placed = true;
          break;
        }
        acc += 1;
      }
    }
  }
  if (!placed) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else {
    range.collapse(true);
  }
  try {
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // Ignore detached selection edge cases in non-layout engines
  }
}

function createPillIconSvg(kind: "file" | "quote" | "comment" | "node" | "link", color: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "11");
  svg.setAttribute("height", "11");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.85");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.style.flexShrink = "0";
  const markup: Record<typeof kind, string> = {
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
    quote: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    comment: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    node: '<circle cx="12" cy="12" r="8"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  };
  svg.innerHTML = markup[kind];
  return svg;
}

function pillPalette(kind: "file" | "quote" | "comment" | "node" | "link") {
  if (kind === "file") {
    return { bg: "var(--state-info-soft)", border: "1px solid var(--state-info)", fg: "var(--text-primary)", icon: "var(--state-info)", mono: true };
  }
  if (kind === "link") {
    return { bg: "var(--bg-surface)", border: "1px dashed var(--action-link)", fg: "var(--action-link)", icon: "var(--action-link)", mono: false };
  }
  if (kind === "quote") {
    return { bg: "var(--human-soft)", border: "1px solid var(--border-focus)", fg: "var(--action-primary)", icon: "var(--action-primary)", mono: false };
  }
  if (kind === "node") {
    return { bg: "var(--agent-soft)", border: "1px solid var(--agent-border)", fg: "var(--text-primary)", icon: "var(--agent-accent)", mono: true };
  }
  return { bg: "var(--bg-subtle)", border: "1px solid var(--border-default)", fg: "var(--text-primary)", icon: "var(--action-primary)", mono: false };
}

function formatSegmentLabel(seg: Exclude<InlineSegment, { kind: "text" }>): { short: string; full: string } {
  if (seg.kind === "link") {
    return { short: shortenUrlLabel(seg.label), full: seg.label };
  }
  if (seg.kind === "file") {
    const matched = resolveOpenCanvasTabContent(seg.label);
    const full = matched?.fileName || seg.label;
    return { short: shortenFileTagName(full), full };
  }
  if (seg.kind === "quote") {
    const collapsed = seg.label.replace(/\s+/g, " ").trim();
    const short = collapsed.length > MAX_QUOTE_LABEL_CHARS ? `${collapsed.slice(0, MAX_QUOTE_LABEL_CHARS - 1).trimEnd()}…` : collapsed;
    return { short, full: seg.label };
  }
  if (seg.kind === "comment") {
    const body = seg.label.replace(/\s+/g, " ").trim();
    const short = body.length > 18 ? `${seg.shortId}: ${body.slice(0, 17).trimEnd()}…` : `${seg.shortId}: ${body || seg.scope}`;
    return { short, full: `${seg.shortId}: ${seg.label || seg.scope}` };
  }
  return { short: seg.label, full: seg.label };
}

function buildAtomicPillElement(
  seg: Exclude<InlineSegment, { kind: "text" }>,
  idx: number,
  prefix: string,
  titles: { fileOpen: string; quoteJump: string; commentJump: string; removeLabel: string }
): HTMLSpanElement {
  const pal = pillPalette(seg.kind);
  const { short, full } = formatSegmentLabel(seg);
  const wrap = document.createElement("span");
  wrap.className = "cowok-inline-pill";
  wrap.setAttribute("contenteditable", "false");
  wrap.dataset.inlineToken = seg.rawToken;
  wrap.dataset.inlineKind = seg.kind;
  wrap.dataset.inlineLabel = seg.label;
  wrap.dataset.tokenStart = String(seg.start);
  wrap.dataset.tokenEnd = String(seg.end);
  if (seg.shortId) wrap.dataset.shortId = seg.shortId;
  wrap.dataset.testid = `${prefix}-${seg.kind}-pill-${idx}`;
  Object.assign(wrap.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    maxWidth: "210px",
    padding: "1px 5px 1px 6px",
    margin: "0 2px",
    borderRadius: "var(--radius-pill)",
    border: pal.border,
    backgroundColor: pal.bg,
    color: pal.fg,
    fontSize: "11px",
    fontWeight: "600",
    fontFamily: pal.mono ? "var(--font-mono)" : "var(--font-sans)",
    lineHeight: "1.45",
    verticalAlign: "middle",
    userSelect: "none",
    whiteSpace: "nowrap",
  });

  const actionBtn = document.createElement("button");
  actionBtn.type = "button";
  actionBtn.dataset.inlineAction = "true";
  const actionKind = seg.kind === "file" ? "open" : "jump";
  actionBtn.dataset.testid = `${prefix}-${seg.kind}-pill-${actionKind}-${idx}`;
  actionBtn.title = seg.kind === "file"
    ? `${titles.fileOpen}: ${full}`
    : seg.kind === "quote"
      ? `${titles.quoteJump}: "${full}"`
      : seg.kind === "comment"
        ? `${titles.commentJump}: ${full}`
        : full;
  Object.assign(actionBtn.style, {
    border: "none",
    background: "transparent",
    color: "inherit",
    padding: "0",
    cursor: seg.kind === "node" ? "default" : "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    minWidth: "0",
    overflow: "hidden",
    font: "inherit",
  });
  actionBtn.appendChild(createPillIconSvg(seg.kind, pal.icon));
  const textSpan = document.createElement("span");
  textSpan.textContent = short;
  Object.assign(textSpan.style, { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
  actionBtn.appendChild(textSpan);

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.dataset.inlineRemove = "true";
  removeBtn.dataset.testid = `${prefix}-${seg.kind}-pill-remove-${idx}`;
  removeBtn.setAttribute("aria-label", titles.removeLabel);
  removeBtn.textContent = "×";
  Object.assign(removeBtn.style, {
    border: "none",
    background: "transparent",
    color: "var(--text-muted)",
    cursor: "pointer",
    padding: "0 1px",
    fontSize: "12px",
    lineHeight: "1",
    flexShrink: "0",
  });

  wrap.appendChild(actionBtn);
  wrap.appendChild(removeBtn);
  return wrap;
}

function renderValueIntoEditor(
  root: HTMLElement,
  value: string,
  prefix: string,
  titles: { fileOpen: string; quoteJump: string; commentJump: string; removeLabel: string }
): void {
  root.textContent = "";
  const segments = parseInlineComposerSegments(value);
  const counters: Record<"file" | "quote" | "comment" | "node" | "link", number> = { file: 0, quote: 0, comment: 0, node: 0, link: 0 };
  for (const seg of segments) {
    if (seg.kind === "text") {
      const lines = seg.value.split("\n");
      lines.forEach((line, lineIdx) => {
        if (lineIdx > 0) root.appendChild(document.createElement("br"));
        if (line) root.appendChild(document.createTextNode(line));
      });
    } else {
      const idx = counters[seg.kind];
      counters[seg.kind] += 1;
      root.appendChild(buildAtomicPillElement(seg, idx, prefix, titles));
    }
  }
  if (value.endsWith("\n")) {
    const br = document.createElement("br");
    br.dataset.trailing = "true";
    root.appendChild(br);
  }
}

function scrollCaretIntoView(el: HTMLElement): void {
  if (el.scrollHeight <= el.clientHeight) return;
  const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
    ? window.getSelection()
    : null;
  if (!sel || sel.rangeCount === 0) {
    el.scrollTop = el.scrollHeight;
    return;
  }
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return;
  const elRect = el.getBoundingClientRect();
  if (elRect.height <= 0) return;
  const caretRect = range.getBoundingClientRect();
  if (caretRect.height > 0 || caretRect.top > 0 || caretRect.bottom > 0) {
    if (caretRect.bottom > elRect.bottom - 4) {
      el.scrollTop += caretRect.bottom - elRect.bottom + 8;
    } else if (caretRect.top < elRect.top + 4) {
      el.scrollTop = Math.max(0, el.scrollTop - (elRect.top - caretRect.top + 8));
    }
    return;
  }
  // Collapsed caret right after <br> or empty line often yields a zero rect in WebKit/jsdom
  const pos = getSerializedCaretRange(el);
  const fullLen = serializeRichComposerDom(el).length;
  if (pos.end >= Math.max(0, fullLen - 1)) {
    el.scrollTop = el.scrollHeight;
  }
}

function syncComposerHeight(el: HTMLElement | null): void {
  if (!el) return;
  const measured = el.scrollHeight || COMPOSER_MIN_HEIGHT_PX;
  const clamped = Math.min(Math.max(measured, COMPOSER_MIN_HEIGHT_PX), COMPOSER_MAX_HEIGHT_PX);
  const nextHeight = `${clamped}px`;
  const nextOverflowY = measured > COMPOSER_MAX_HEIGHT_PX ? "auto" : "hidden";
  if (el.style.overflowY !== nextOverflowY) el.style.overflowY = nextOverflowY;
  if (el.style.height !== nextHeight) {
    const streamEl = el.closest(".workbench-chat-panel")?.querySelector<HTMLElement>(".chat-message-stream") ?? null;
    const wasAtBottom = streamEl ? streamEl.scrollHeight - streamEl.scrollTop - streamEl.clientHeight <= 28 : false;
    el.style.height = nextHeight;
    if (wasAtBottom && streamEl) {
      streamEl.dataset.programmaticScrollAt = String(Date.now());
      streamEl.scrollTop = streamEl.scrollHeight;
    }
  }
}

function findAdjacentPill(root: HTMLElement, dir: "backward" | "forward"): HTMLElement | null {
  const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
    ? window.getSelection()
    : null;
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return null;
  const { startContainer, startOffset } = sel.getRangeAt(0);
  if (!root.contains(startContainer)) return null;
  if (startContainer === root) {
    const candidate = dir === "backward" ? root.childNodes[startOffset - 1] : root.childNodes[startOffset];
    return candidate instanceof HTMLElement && candidate.dataset.inlineToken ? candidate : null;
  }
  if (startContainer.nodeType === Node.TEXT_NODE) {
    const len = (startContainer.textContent || "").length;
    if (dir === "backward" && startOffset === 0 && startContainer.previousSibling instanceof HTMLElement && startContainer.previousSibling.dataset.inlineToken) {
      return startContainer.previousSibling;
    }
    if (dir === "forward" && startOffset === len && startContainer.nextSibling instanceof HTMLElement && startContainer.nextSibling.dataset.inlineToken) {
      return startContainer.nextSibling;
    }
  }
  return null;
}

const EDITOR_STYLE: React.CSSProperties = {
  position: "relative",
  width: "100%",
  minHeight: `${COMPOSER_MIN_HEIGHT_PX}px`,
  maxHeight: `${COMPOSER_MAX_HEIGHT_PX}px`,
  border: "none",
  background: "transparent",
  outline: "none",
  overflowY: "hidden",
  fontSize: "12.5px",
  fontFamily: "var(--font-sans)",
  color: "var(--text-primary)",
  lineHeight: "22px",
  boxSizing: "border-box",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

export interface RichInlineComposerFieldProps {
  editorRef: React.RefObject<HTMLDivElement | null>;
  prefix: string;
  projectId?: string;
  textareaTestId?: string;
  inputValue: string;
  placeholder: string;
  isComposingRef: React.MutableRefObject<boolean>;
  existingChips?: readonly string[];
  requestedCaretRef?: React.MutableRefObject<number | null>;
  onInputChange: (val: string) => void;
  onCaretChange?: (caret: number) => void;
  onSlashKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => boolean;
  onPasteFiles?: (files: File[]) => void;
  extractPasteFiles?: (clipboardData: DataTransfer | null | undefined, existingChips?: readonly string[]) => File[];
  onSend: () => void;
}

export const RichInlineComposerField: React.FC<RichInlineComposerFieldProps> = (opts) => {
  const {
    editorRef, prefix, projectId, textareaTestId, inputValue, placeholder, isComposingRef,
    existingChips, requestedCaretRef, onInputChange, onCaretChange, onSlashKeyDown,
    onPasteFiles, extractPasteFiles, onSend,
  } = opts;
  const { t } = useTranslation();
  const [spellCheckEnabled, setSpellCheckEnabled] = useState<boolean>(
    () => Boolean(loadPersistedSettings().performancePrefs?.spellCheckEnabled)
  );
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncSpell = () => setSpellCheckEnabled(Boolean(loadPersistedSettings().performancePrefs?.spellCheckEnabled));
    window.addEventListener("cowok:settings-changed", syncSpell);
    window.addEventListener("storage", syncSpell);
    return () => {
      window.removeEventListener("cowok:settings-changed", syncSpell);
      window.removeEventListener("storage", syncSpell);
    };
  }, []);
  const inputFfId = prefix === "chat-composer" ? "chat-composer-input" : `${prefix}-input`;
  const lastRenderedValueRef = useRef<string | null>(null);
  const lastSelectionRef = useRef<{ start: number; end: number }>({ start: inputValue.length, end: inputValue.length });
  const internalCaretRef = useRef<number | null>(null);
  const inputValueRef = useRef(inputValue);
  inputValueRef.current = inputValue;
  const onInputChangeRef = useRef(onInputChange);
  onInputChangeRef.current = onInputChange;

  const titlesRef = useRef({ fileOpen: "", quoteJump: "", commentJump: "", removeLabel: "" });
  titlesRef.current = {
    fileOpen: t("overview.openFileInCanvas", "Mở tệp trên Canvas"),
    quoteJump: t("chat.quoteJumpTitle", "Đi tới dòng được trích dẫn"),
    commentJump: t("chat.commentJumpTitle", "Đi tới màn hình và bình luận"),
    removeLabel: t("workbench.deleteItem", "Xóa"),
  };

  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const prevScrollTop = el.scrollTop;
    if (lastRenderedValueRef.current !== inputValue) {
      renderValueIntoEditor(el, inputValue, prefix, titlesRef.current);
      lastRenderedValueRef.current = inputValue;
      el.scrollTop = prevScrollTop;
    }
    const requested = requestedCaretRef?.current ?? internalCaretRef.current;
    if (requested !== null) {
      if (requestedCaretRef) requestedCaretRef.current = null;
      internalCaretRef.current = null;
      el.focus();
      setSerializedCaretOffset(el, requested);
      lastSelectionRef.current = { start: requested, end: requested };
    }
    syncComposerHeight(el);
    if (requested !== null) {
      scrollCaretIntoView(el);
    }
  }, [editorRef, inputValue, prefix, requestedCaretRef]);

  useEffect(() => {
    const el = editorRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let lastWidth = Math.round(el.clientWidth);
    const ro = new ResizeObserver(() => {
      const nextWidth = Math.round(el.clientWidth);
      if (nextWidth !== lastWidth) {
        lastWidth = nextWidth;
        syncComposerHeight(el);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [editorRef]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onInsertToken = (ev: Event) => {
      const token = (ev as CustomEvent<{ token?: string }>).detail?.token?.trim();
      if (!token) return;
      const el = editorRef.current;
      const active = document.activeElement as HTMLElement | null;
      const focusedOther =
        active && active !== el && (active.tagName === "TEXTAREA" || active.isContentEditable);
      if (focusedOther || (prefix !== "chat-composer" && active !== el)) return;
      const current = inputValueRef.current;
      const sel = el ? getSerializedCaretRange(el) : lastSelectionRef.current;
      const { nextValue, nextCaret } = insertTokenAtSelection(current, token, sel.start, sel.end);
      lastSelectionRef.current = { start: nextCaret, end: nextCaret };
      internalCaretRef.current = nextCaret;
      onInputChangeRef.current(nextValue);
    };
    window.addEventListener("cowok:insert-composer-token", onInsertToken);
    return () => window.removeEventListener("cowok:insert-composer-token", onInsertToken);
  }, [editorRef, prefix]);

  const recordCaret = (el: HTMLElement) => {
    const sel = getSerializedCaretRange(el);
    lastSelectionRef.current = sel;
    onCaretChange?.(sel.start);
  };

  const applyExternalUpdate = (nextValue: string, nextCaret: number) => {
    internalCaretRef.current = nextCaret;
    lastSelectionRef.current = { start: nextCaret, end: nextCaret };
    onCaretChange?.(nextCaret);
    onInputChange(nextValue);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const removeBtn = target?.closest<HTMLElement>("[data-inline-remove='true']");
    if (removeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const pill = removeBtn.closest<HTMLElement>("[data-inline-token]");
      const start = Number(pill?.dataset.tokenStart ?? -1);
      const end = Number(pill?.dataset.tokenEnd ?? -1);
      if (start >= 0 && end > start) {
        const nextVal = removeInlineTokenRange(inputValueRef.current, start, end);
        applyExternalUpdate(nextVal, Math.min(start, nextVal.length));
      }
      return;
    }
    const actionBtn = target?.closest<HTMLElement>("[data-inline-action='true']");
    if (actionBtn) {
      e.preventDefault();
      e.stopPropagation();
      const pill = actionBtn.closest<HTMLElement>("[data-inline-token]");
      const kind = pill?.dataset.inlineKind;
      const label = pill?.dataset.inlineLabel || "";
      if (kind === "file") {
        const matched = resolveOpenCanvasTabContent(label);
        const params = resolveCanvasTabParamsForFile(matched?.fileName || label, matched?.content);
        dispatchOpenCanvasFileTab({ ...params, ...(projectId ? { projectId } : {}) });
      } else if (kind === "link") {
        openExternalUrlSafely(label);
      } else if (kind === "quote") {
        jumpToQuotedSourceMessage(label, "", editorRef.current);
      } else if (kind === "comment") {
        requestCommentRouteByShortId({ shortId: pill?.dataset.shortId || "", projectId, excerpt: label });
      }
      return;
    }
    recordCaret(e.currentTarget);
  };

  return (
    <div
      ref={editorRef}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={placeholder}
      spellCheck={spellCheckEnabled}
      autoCorrect={spellCheckEnabled ? "on" : "off"}
      autoCapitalize={spellCheckEnabled ? "sentences" : "none"}
      className="cowok-rich-composer"
      data-ff-id={inputFfId}
      data-testid={textareaTestId ?? `${prefix}-textarea`}
      data-empty={inputValue.length === 0 ? "true" : "false"}
      data-placeholder={placeholder}
      data-raw-value={inputValue}
      data-serialized-value={inputValue}
      style={EDITOR_STYLE}
      onCompositionStart={() => { isComposingRef.current = true; }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        const val = serializeRichComposerDom(e.currentTarget);
        lastRenderedValueRef.current = val;
        recordCaret(e.currentTarget);
        syncComposerHeight(e.currentTarget);
        onInputChange(val);
      }}
      onInput={(e) => {
        const val = serializeRichComposerDom(e.currentTarget);
        lastRenderedValueRef.current = val;
        recordCaret(e.currentTarget);
        syncComposerHeight(e.currentTarget);
        scrollCaretIntoView(e.currentTarget);
        if (!isComposingRef.current) onInputChange(val);
      }}
      onKeyUp={(e) => {
        recordCaret(e.currentTarget);
        scrollCaretIntoView(e.currentTarget);
      }}
      onClick={handleClick}
      onPaste={(e) => {
        const files = extractPasteFiles ? extractPasteFiles(e.clipboardData, existingChips) : [];
        if (files.length > 0) {
          e.preventDefault();
          onPasteFiles?.(files);
          return;
        }
        const plain = e.clipboardData?.getData("text/plain");
        if (plain) {
          e.preventDefault();
          const sel = getSerializedCaretRange(e.currentTarget);
          const cur = inputValueRef.current;
          const nextValue = `${cur.slice(0, sel.start)}${plain}${cur.slice(sel.end)}`;
          applyExternalUpdate(nextValue, sel.start + plain.length);
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === IME_COMPOSITION_KEYCODE || isComposingRef.current) return;
        if (onSlashKeyDown?.(e)) return;
        if (e.key === "Backspace" || e.key === "Delete") {
          const pill = findAdjacentPill(e.currentTarget, e.key === "Backspace" ? "backward" : "forward");
          if (pill) {
            e.preventDefault();
            const start = Number(pill.dataset.tokenStart ?? -1);
            const end = Number(pill.dataset.tokenEnd ?? -1);
            if (start >= 0 && end > start) {
              const nextVal = removeInlineTokenRange(inputValueRef.current, start, end);
              applyExternalUpdate(nextVal, Math.min(start, nextVal.length));
            }
            return;
          }
        }
        const liveValue = serializeRichComposerDom(e.currentTarget);
        const sel = getSerializedCaretRange(e.currentTarget);
        const listResult = handleComposerListKeyDown({
          value: liveValue,
          selectionStart: sel.start,
          selectionEnd: sel.end,
          key: e.key,
          shiftKey: e.shiftKey,
        });
        if (listResult) {
          e.preventDefault();
          applyExternalUpdate(listResult.nextValue, listResult.nextCaret);
          return;
        }
        if (e.key === " " && !e.shiftKey && /https?:\/\/[^\s<>"'`)\]]+$/i.test(liveValue.slice(0, sel.start))) {
          e.preventDefault();
          const nextValue = `${liveValue.slice(0, sel.start)} ${liveValue.slice(sel.end)}`;
          applyExternalUpdate(nextValue, sel.start + 1);
          return;
        }
        if (e.key === "Enter" && e.shiftKey) {
          window.requestAnimationFrame(() => {
            if (editorRef.current) scrollCaretIntoView(editorRef.current);
          });
          return;
        }
        if (e.key !== "Enter" || e.shiftKey || e.repeat) return;
        e.preventDefault();
        onSend();
      }}
    />
  );
};
