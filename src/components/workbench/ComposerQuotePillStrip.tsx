// @story 04.4, 18.2
// @implements Interactive Quote & File pill strip rendered above composer textarea (distinct colors/icons, Canvas/quote jump, remove)
import React, { useRef } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import { resolveOpenCanvasTabContent, shortenFileTagName } from "./FileMentionPopover";
import { jumpToQuotedSourceMessage } from "./chat-stream/QuoteTagPills";

const INLINE_TOKEN_GLOBAL_RE = /@\[Quote:\s*"([^"\]]+)"\]|@\[File:\s*([^\]]+)\]/g;
const MAX_PILL_CHARS = 26;
const ICON_SIZE = 10;

export interface ComposerInlineQuoteItem {
  kind: "quote" | "file";
  rawToken: string;
  excerpt: string;
  start: number;
  end: number;
}

export function extractComposerInlineQuotes(value: string): ComposerInlineQuoteItem[] {
  if (!value.includes("@[Quote:") && !value.includes("@[File:")) return [];
  const items: ComposerInlineQuoteItem[] = [];
  INLINE_TOKEN_GLOBAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null = INLINE_TOKEN_GLOBAL_RE.exec(value);
  while (m !== null) {
    if (m[1] !== undefined) {
      items.push({
        kind: "quote",
        rawToken: m[0],
        excerpt: m[1] || "",
        start: m.index,
        end: m.index + m[0].length,
      });
    } else if (m[2] !== undefined) {
      items.push({
        kind: "file",
        rawToken: m[0],
        excerpt: (m[2] || "").trim(),
        start: m.index,
        end: m.index + m[0].length,
      });
    }
    m = INLINE_TOKEN_GLOBAL_RE.exec(value);
  }
  return items;
}

export function removeInlineQuoteFromValue(
  value: string,
  item: ComposerInlineQuoteItem
): string {
  const before = value.slice(0, item.start).replace(/[ \t]+$/, "");
  const after = value.slice(item.end).replace(/^[ \t]+/, "");
  if (before && after) return `${before} ${after}`;
  return `${before}${after}`;
}

function compactLabel(item: ComposerInlineQuoteItem): string {
  if (item.kind === "file") return shortenFileTagName(item.excerpt);
  const trimmed = item.excerpt.replace(/\s+/g, " ").trim();
  if (trimmed.length <= MAX_PILL_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_PILL_CHARS - 1).trimEnd()}…`;
}

export const ComposerQuotePillStrip: React.FC<{
  prefix: string;
  projectId?: string;
  inputValue: string;
  onRemoveQuote: (item: ComposerInlineQuoteItem) => void;
}> = ({ prefix, projectId, inputValue, onRemoveQuote }) => {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const tokens = extractComposerInlineQuotes(inputValue);
  if (tokens.length === 0) return null;
  const quoteJumpTitle = t("chat.quoteJumpTitle", "Đi tới dòng được trích dẫn");
  const fileOpenTitle = t("overview.openFileInCanvas", "Mở tệp trên Canvas");

  let qIdx = 0;
  let fIdx = 0;
  return (
    <div
      ref={rootRef}
      data-testid={`${prefix}-inline-quote-pills`}
      style={{ display: "flex", flexWrap: "wrap", gap: "5px", alignItems: "center" }}
    >
      {tokens.map((tok) => {
        const isFile = tok.kind === "file";
        const idx = isFile ? fIdx++ : qIdx++;
        const matchedTab = isFile ? resolveOpenCanvasTabContent(tok.excerpt) : null;
        const fullLabel = isFile ? (matchedTab?.fileName || tok.excerpt) : tok.excerpt;
        const testId = isFile ? `${prefix}-file-pill-${idx}` : `${prefix}-quote-pill-${idx}`;
        const removeTestId = isFile ? `${prefix}-file-pill-remove-${idx}` : `${prefix}-quote-pill-remove-${idx}`;
        const jumpTestId = isFile ? `${prefix}-file-pill-open-${idx}` : `${prefix}-quote-pill-jump-${idx}`;
        const handleClick = () => {
          if (isFile) {
            const params = resolveCanvasTabParamsForFile(fullLabel, matchedTab?.content);
            dispatchOpenCanvasFileTab({ ...params, ...(projectId ? { projectId } : {}) });
            return;
          }
          jumpToQuotedSourceMessage(tok.excerpt, "", rootRef.current);
        };
        return (
          <span
            key={`${tok.start}-${tok.rawToken}`}
            data-testid={testId}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              maxWidth: "220px",
              padding: "2px 6px 2px 7px",
              borderRadius: "var(--radius-pill)",
              border: `1px solid ${isFile ? "var(--state-info)" : "var(--border-focus)"}`,
              backgroundColor: isFile ? "var(--state-info-soft)" : "var(--human-soft)",
              color: isFile ? "var(--text-primary)" : "var(--action-primary)",
              fontSize: "11px",
              fontWeight: 600,
              fontFamily: isFile ? "var(--font-mono)" : "var(--font-sans)",
              lineHeight: 1.35,
            }}
          >
            <button
              type="button"
              data-testid={jumpTestId}
              title={isFile ? `${fileOpenTitle}: ${fullLabel}` : `${quoteJumpTitle}: "${fullLabel}"`}
              onClick={handleClick}
              style={{
                border: "none",
                background: "transparent",
                color: "inherit",
                padding: 0,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                minWidth: 0,
                overflow: "hidden",
                font: "inherit",
              }}
            >
              <BrandIcon
                name={isFile ? "file" : "reply"}
                size={ICON_SIZE}
                color={isFile ? "var(--state-info)" : "currentColor"}
                style={{ flexShrink: 0 }}
              />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {compactLabel(tok)}
              </span>
            </button>
            <button
              type="button"
              data-testid={removeTestId}
              aria-label={t("workbench.deleteItem", "Xóa")}
              onClick={() => onRemoveQuote(tok)}
              style={{
                border: "none",
                background: "transparent",
                color: "var(--text-muted)",
                cursor: "pointer",
                padding: "0 1px",
                fontSize: "12px",
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
};
