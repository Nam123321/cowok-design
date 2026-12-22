import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import {
  dispatchOpenCanvasFileTab,
  resolveCanvasTabParamsForFile,
} from "@/features/flow/utils/open-canvas-file";
import { isSafeExternalUrl, openExternalUrlSafely, shortenUrlLabel, trimTrailingUrlPunctuation } from "./url-chip-utils";

interface ProseSegment {
  kind: "prose" | "code" | "tech-section" | "tool-sync";
  title?: string;
  lang?: string;
  body: string;
  stepCount?: number;
}

const TECH_HEADING_RE =
  /^(?:#{1,4}\s*)(.*?(?:chi tiết kỹ thuật|technical|tokens|design tokens|schema|json|css|spec|telemetry|audit|contract|mắt xích).*)$/i;
const RAW_TOOL_DUMP_BULLET_RE =
  /^[-*•]\s+\*{0,2}(?:cowok|de)[_-][a-z0-9_-]+\*{0,2}\s*:\s*(?:\{|\[)/i;
const LEGACY_TOOL_DUMP_LEAD_RE =
  /^Tôi đã thực thi đồng bộ công cụ workspace cho dự án:\s*$/i;

function formatByteSize(raw: string): string {
  const bytes = new Blob([raw]).size;
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function normalizeInlineListBreaks(text: string): string {
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts
    .map((part, idx) =>
      idx % 2 === 1
        ? part
        : part
            .replace(/([.!?:)”"'])\s+(\d+\.\s+(?:\*\*|[A-ZÀ-Ỹ]))/g, "$1\n$2")
            .replace(/([.!?:)”"'])\s+([-•]\s+\*\*)/g, "$1\n$2")
    )
    .join("");
}

function splitTechnicalSections(
  rawProse: string,
  toolSyncLeadReplacement: string
): ProseSegment[] {
  const lines = rawProse.split("\n");
  const out: ProseSegment[] = [];
  let buf: string[] = [];
  let i = 0;

  const flushProse = () => {
    const joined = buf.join("\n").trim();
    buf = [];
    if (joined) out.push({ kind: "prose", body: joined });
  };

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (RAW_TOOL_DUMP_BULLET_RE.test(trimmed)) {
      if (buf.length > 0 && LEGACY_TOOL_DUMP_LEAD_RE.test(buf[buf.length - 1].trim())) {
        buf[buf.length - 1] = toolSyncLeadReplacement;
      }
      flushProse();
      const dumpLines: string[] = [];
      let stepCount = 0;
      let braceDepth = 0;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (RAW_TOOL_DUMP_BULLET_RE.test(cur)) {
          stepCount += 1;
          dumpLines.push(lines[i]);
          for (const ch of cur) {
            if (ch === "{" || ch === "[") braceDepth += 1;
            else if ((ch === "}" || ch === "]") && braceDepth > 0) braceDepth -= 1;
          }
          i += 1;
          continue;
        }
        if (braceDepth > 0 && cur !== "") {
          dumpLines.push(lines[i]);
          for (const ch of cur) {
            if (ch === "{" || ch === "[") braceDepth += 1;
            else if ((ch === "}" || ch === "]") && braceDepth > 0) braceDepth -= 1;
          }
          i += 1;
          continue;
        }
        if (cur === "" && i + 1 < lines.length && RAW_TOOL_DUMP_BULLET_RE.test(lines[i + 1].trim())) {
          i += 1;
          continue;
        }
        break;
      }
      out.push({
        kind: "tool-sync",
        stepCount: Math.max(1, stepCount),
        body: dumpLines.join("\n"),
      });
      continue;
    }

    const match = trimmed.match(TECH_HEADING_RE);
    if (match) {
      const headingText = match[1].trim();
      const secLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^#{1,4}\s+/.test(lines[j].trim())) {
        secLines.push(lines[j]);
        j += 1;
      }
      const secBody = secLines.join("\n").trim();
      if (secBody.length > 350) {
        flushProse();
        out.push({ kind: "tech-section", title: headingText, body: secBody });
        i = j;
        continue;
      }
    }
    buf.push(lines[i]);
    i += 1;
  }
  flushProse();
  return out;
}

function parseProseSegments(rawText: string, toolSyncLeadReplacement: string): ProseSegment[] {
  const fenceRe = /```([A-Za-z0-9_-]*)\n?([\s\S]*?)```/g;
  const segments: ProseSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(rawText)) !== null) {
    if (match.index > lastIndex) {
      const slice = rawText.slice(lastIndex, match.index).trim();
      if (slice) segments.push(...splitTechnicalSections(slice, toolSyncLeadReplacement));
    }
    const lang = (match[1] || "code").toLowerCase();
    const codeBody = (match[2] || "").trim();
    if (codeBody) {
      const isHtml = lang === "html" || codeBody.toLowerCase().includes("<!doctype html");
      const title = isHtml
        ? `Mã HTML5 Prototype (${formatByteSize(codeBody)})`
        : `Chi tiết kỹ thuật (${lang} · ${formatByteSize(codeBody)})`;
      segments.push({ kind: "code", lang, title, body: codeBody });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < rawText.length) {
    const tail = rawText.slice(lastIndex).trim();
    if (tail) {
      const unclosedMatch = tail.match(/(?:^|\n)```([A-Za-z0-9_-]*)\n([\s\S]+)$/);
      if (unclosedMatch && unclosedMatch.index !== undefined) {
        const beforeCode = tail.slice(0, unclosedMatch.index).trim();
        if (beforeCode) segments.push(...splitTechnicalSections(beforeCode, toolSyncLeadReplacement));
        const lang = (unclosedMatch[1] || "code").toLowerCase();
        const codeBody = (unclosedMatch[2] || "").trim();
        if (codeBody) {
          const isHtml = lang === "html" || codeBody.toLowerCase().includes("<!doctype html");
          const title = isHtml
            ? `Mã HTML5 Prototype (${formatByteSize(codeBody)})`
            : `Chi tiết kỹ thuật (${lang} · ${formatByteSize(codeBody)})`;
          segments.push({ kind: "code", lang, title, body: codeBody });
        }
      } else {
        segments.push(...splitTechnicalSections(tail, toolSyncLeadReplacement));
      }
    }
  }

  return segments.length > 0 ? segments : [{ kind: "prose", body: rawText }];
}

export interface ProseNodeLinkTarget {
  id: string;
  screenKey: string;
  title?: string;
}

interface InlineFormattingOpts {
  nodeLookup?: ReadonlyMap<string, ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
  focusNodeTitle?: string;
  insideBold?: boolean;
  insideItalic?: boolean;
}

function buildNodeLookup(
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>
): ReadonlyMap<string, ProseNodeLinkTarget> | undefined {
  if (!availableNodes || availableNodes.length === 0) return undefined;
  const map = new Map<string, ProseNodeLinkTarget>();
  for (const n of availableNodes) {
    if (n.screenKey) map.set(n.screenKey.trim().toLowerCase(), n);
    if (n.id) map.set(n.id.trim().toLowerCase(), n);
  }
  return map;
}

function renderInlineFormatting(text: string, opts?: InlineFormattingOpts): React.ReactNode[] {
  const tokenRe = /(\*\*(?:[^*`]|`[^`]*`)+\*\*|`[^`]+`|\*(?:[^*\n`]|`[^`]*`)+\*|https?:\/\/[^\s<>"'`)\]]+)/gi;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**") && tok.endsWith("**")) {
      const innerBold = tok.slice(2, -2);
      nodes.push(
        <strong key={`b-${idx++}`} style={{ fontWeight: 600 }}>
          {opts?.insideBold ? innerBold : renderInlineFormatting(innerBold, { ...opts, insideBold: true })}
        </strong>
      );
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      const inner = tok.slice(1, -1);
      const matchedNode = opts?.nodeLookup
        ? opts.nodeLookup.get(inner.trim().toLowerCase())
        : undefined;
      if (matchedNode) {
        const focusFn = opts?.onFocusNode;
        const tip = matchedNode.title
          ? `${matchedNode.title} — ${opts?.focusNodeTitle || "Mở màn hình trên DAG & HTML"}`
          : (opts?.focusNodeTitle || "Mở màn hình trên DAG & HTML");
        nodes.push(
          <button
            key={`nl-${idx++}`}
            type="button"
            data-testid={`chat-node-link-${matchedNode.screenKey}`}
            title={tip}
            onClick={(e) => {
              e.stopPropagation();
              if (focusFn) {
                focusFn(matchedNode.id);
              } else if (typeof window !== "undefined") {
                window.dispatchEvent(
                  new CustomEvent("cowok:focus-dag-node", { detail: { nodeId: matchedNode.id, targetZoom: 1 } })
                );
              }
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              fontFamily: "var(--font-mono)",
              fontSize: "11.5px",
              padding: "1px 6px",
              margin: "0 1px",
              borderRadius: "var(--radius-xs)",
              backgroundColor: "var(--bg-selected)",
              border: "1px solid var(--border-focus)",
              color: "var(--action-primary)",
              cursor: "pointer",
              verticalAlign: "baseline",
            }}
          >
            <BrandIcon name="layout" size={10} color="currentColor" />
            <span>{inner}</span>
          </button>
        );
      } else {
        nodes.push(
          <code
            key={`c-${idx++}`}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "11.5px",
              padding: "1px 5px",
              borderRadius: "var(--radius-xs)",
              backgroundColor: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {inner}
          </code>
        );
      }
    } else if (/^https?:\/\//i.test(tok)) {
      const { url, trailing } = trimTrailingUrlPunctuation(tok);
      if (isSafeExternalUrl(url)) {
        nodes.push(
          <button
            key={`lnk-${idx++}`}
            type="button"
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
              padding: "0 7px",
              margin: "0 2px",
              borderRadius: "var(--radius-pill)",
              border: "1px dashed var(--action-link)",
              backgroundColor: "var(--bg-surface)",
              color: "var(--action-link)",
              fontSize: "11.5px",
              fontWeight: 600,
              lineHeight: 1.45,
              cursor: "pointer",
              verticalAlign: "baseline",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <BrandIcon name="link" size={10} color="currentColor" style={{ flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {shortenUrlLabel(url)}
            </span>
          </button>
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(tok);
      }
    } else if (tok.startsWith("*") && tok.endsWith("*")) {
      const innerEm = tok.slice(1, -1);
      nodes.push(
        <em key={`i-${idx++}`}>
          {opts?.insideItalic ? innerEm : renderInlineFormatting(innerEm, { ...opts, insideItalic: true })}
        </em>
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type StructuredListItem =
  | { kind: "ul"; text: string; indent: number }
  | { kind: "ol"; num: number; marker?: string; text: string; indent: number };

function extractLeadingHeadingNum(headingBody: string): number | null {
  const m = headingBody.trim().match(/^(?:\*\*)?(\d+)\.\s+/);
  return m ? Number(m[1]) : null;
}

function renderStructuredProse(rawProse: string, keyPrefix: string, inlineOpts?: InlineFormattingOpts): React.ReactNode {
  const normalized = normalizeInlineListBreaks(rawProse);
  const lines = normalized.split("\n");
  const blocks: React.ReactNode[] = [];
  let listType: "ul" | "ol" | "hier" | null = null;
  let listItems: StructuredListItem[] = [];
  let activeSectionNum: number | null = null;
  let lastTopOrderedNum = 0;
  let lastSubOrderedNum = 0;
  let sawBlankAfterOrdered = false;
  let sawBulletsSinceOrdered = false;
  let canAcceptHeadingLeadParagraph = false;

  const flushList = (seq: number) => {
    if (!listType || listItems.length === 0) return;
    if (listType === "ul") {
      blocks.push(
        <ul
          key={`${keyPrefix}-list-${seq}`}
          style={{
            margin: "4px 0 8px",
            paddingLeft: "18px",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {listItems.map((item, j) => (
            <li key={j} style={{ lineHeight: "1.55" }}>
              {renderInlineFormatting(item.text, inlineOpts)}
            </li>
          ))}
        </ul>
      );
    } else if (listType === "ol") {
      const olItems = listItems as Array<Extract<StructuredListItem, { kind: "ol" }>>;
      const startNum = olItems[0]?.num ?? 1;
      blocks.push(
        <ol
          key={`${keyPrefix}-list-${seq}`}
          start={startNum}
          style={{
            margin: "4px 0 8px",
            paddingLeft: "20px",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {olItems.map((item, j) => (
            <li key={j} value={item.num} style={{ lineHeight: "1.55" }}>
              {renderInlineFormatting(item.text, inlineOpts)}
            </li>
          ))}
        </ol>
      );
    } else {
      const hierItems = listItems as Array<Extract<StructuredListItem, { kind: "ol" }>>;
      blocks.push(
        <div
          key={`${keyPrefix}-list-${seq}`}
          role="list"
          style={{
            margin: "4px 0 8px",
            paddingLeft: hierItems[0]?.indent >= 2 ? "16px" : "2px",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {hierItems.map((item, j) => (
            <div
              key={j}
              role="listitem"
              data-testid="chat-prose-hier-item"
              style={{ display: "flex", alignItems: "baseline", gap: "6px", lineHeight: "1.55" }}
            >
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 500, color: "var(--text-secondary)", flexShrink: 0 }}>
                {item.marker}
              </span>
              <span style={{ minWidth: 0 }}>{renderInlineFormatting(item.text, inlineOpts)}</span>
            </div>
          ))}
        </div>
      );
    }
    listType = null;
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const expandedLine = rawLine.replace(/^\t+/, (tabs) => "  ".repeat(tabs.length));
    const indent = expandedLine.match(/^(\s*)/)?.[1].length ?? 0;
    const line = expandedLine.trim();
    if (!line) {
      flushList(idx);
      if (lastTopOrderedNum > 0) sawBlankAfterOrdered = true;
      return;
    }
    if (/^[-*_]{3,}$/.test(line)) {
      flushList(idx);
      activeSectionNum = null;
      lastTopOrderedNum = 0;
      lastSubOrderedNum = 0;
      sawBlankAfterOrdered = false;
      sawBulletsSinceOrdered = false;
      canAcceptHeadingLeadParagraph = false;
      blocks.push(<hr key={`${keyPrefix}-hr-${idx}`} style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "8px 0" }} />);
      return;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList(idx);
      const level = headingMatch[1].length;
      const bodyText = headingMatch[2];
      activeSectionNum = extractLeadingHeadingNum(bodyText);
      lastTopOrderedNum = 0;
      lastSubOrderedNum = 0;
      sawBlankAfterOrdered = false;
      sawBulletsSinceOrdered = false;
      canAcceptHeadingLeadParagraph = activeSectionNum !== null;
      blocks.push(
        <div
          key={`${keyPrefix}-h-${idx}`}
          style={{
            fontWeight: 600,
            fontSize: level <= 2 ? "13.5px" : "13px",
            color: "var(--text-primary)",
            margin: "8px 0 4px",
          }}
        >
          {renderInlineFormatting(bodyText, inlineOpts)}
        </div>
      );
      return;
    }
    const boldSectionMatch = indent === 0 ? line.match(/^\*\*(\d+)\.\s+([^*`]+|`[^`]+`|\S[^*]*?)\*\*(:?)$/) : null;
    if (boldSectionMatch) {
      flushList(idx);
      activeSectionNum = Number(boldSectionMatch[1]);
      lastTopOrderedNum = 0;
      lastSubOrderedNum = 0;
      sawBlankAfterOrdered = false;
      sawBulletsSinceOrdered = false;
      canAcceptHeadingLeadParagraph = true;
      const headingContent = `${boldSectionMatch[1]}. ${boldSectionMatch[2]}${boldSectionMatch[3]}`;
      blocks.push(
        <div
          key={`${keyPrefix}-bh-${idx}`}
          style={{
            fontWeight: 600,
            fontSize: "13px",
            color: "var(--text-primary)",
            margin: "8px 0 4px",
          }}
        >
          {renderInlineFormatting(headingContent, inlineOpts)}
        </div>
      );
      return;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      if (listType && listType !== "ul") flushList(idx);
      listType = "ul";
      if (lastTopOrderedNum > 0) sawBulletsSinceOrdered = true;
      canAcceptHeadingLeadParagraph = false;
      listItems.push({ kind: "ul", text: bulletMatch[1], indent });
      return;
    }
    const explicitHierMatch = line.match(/^(\d+(?:\.\d+)+)\.?\s+(.+)$/);
    if (explicitHierMatch) {
      if (listType && listType !== "hier") flushList(idx);
      listType = "hier";
      canAcceptHeadingLeadParagraph = false;
      listItems.push({ kind: "ol", num: 0, marker: `${explicitHierMatch[1]}.`, text: explicitHierMatch[2], indent });
      return;
    }
    const orderedMatch = line.match(/^(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      const rawNum = Number(orderedMatch[1]);
      canAcceptHeadingLeadParagraph = false;
      if (indent >= 2 && (lastTopOrderedNum > 0 || activeSectionNum !== null)) {
        const parentPrefix = lastTopOrderedNum > 0
          ? (activeSectionNum !== null ? `${activeSectionNum}.${lastTopOrderedNum}` : String(lastTopOrderedNum))
          : String(activeSectionNum!);
        const nextSub = rawNum === 1 && lastSubOrderedNum >= 1
          ? lastSubOrderedNum + 1
          : (rawNum > lastSubOrderedNum ? rawNum : lastSubOrderedNum + 1);
        lastSubOrderedNum = nextSub;
        if (listType && listType !== "hier") flushList(idx);
        listType = "hier";
        listItems.push({ kind: "ol", num: nextSub, marker: `${parentPrefix}.${nextSub}`, text: orderedMatch[2], indent });
        return;
      }
      const isFreshUninterruptedRestart = rawNum === 1 && sawBlankAfterOrdered && !sawBulletsSinceOrdered;
      const nextNum = rawNum === 1 && lastTopOrderedNum >= 1 && !isFreshUninterruptedRestart
        ? lastTopOrderedNum + 1
        : rawNum;
      lastTopOrderedNum = nextNum;
      lastSubOrderedNum = 0;
      sawBlankAfterOrdered = false;
      sawBulletsSinceOrdered = false;
      if (activeSectionNum !== null) {
        if (listType && listType !== "hier") flushList(idx);
        listType = "hier";
        listItems.push({ kind: "ol", num: nextNum, marker: `${activeSectionNum}.${nextNum}`, text: orderedMatch[2], indent });
        return;
      }
      if (listType && listType !== "ol") flushList(idx);
      listType = "ol";
      listItems.push({ kind: "ol", num: nextNum, text: orderedMatch[2], indent });
      return;
    }
    flushList(idx);
    if (indent === 0) {
      const isLeadIntro = canAcceptHeadingLeadParagraph && line.endsWith(":");
      canAcceptHeadingLeadParagraph = false;
      if (!isLeadIntro) activeSectionNum = null;
      lastTopOrderedNum = 0;
      lastSubOrderedNum = 0;
      sawBlankAfterOrdered = false;
      sawBulletsSinceOrdered = false;
    }
    blocks.push(
      <p key={`${keyPrefix}-p-${idx}`} style={{ margin: "4px 0", lineHeight: "1.6" }}>
        {renderInlineFormatting(line, inlineOpts)}
      </p>
    );
  });
  flushList(lines.length);

  return <div className="chat-prose-blocks">{blocks}</div>;
}

const CollapsibleTechDrawer: React.FC<{
  segment: ProseSegment;
  idx: number;
  inlineOpts?: InlineFormattingOpts;
}> = ({ segment, idx, inlineOpts }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = React.useRef<number | null>(null);
  const isMountedRef = React.useRef(true);
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null && typeof window !== "undefined") window.clearTimeout(copyTimerRef.current);
    };
  }, []);
  const actionLabel = expanded
    ? t("chat.collapseTechDetails", "Thu gọn")
    : t("chat.expandTechDetails", "Xem chi tiết");
  const resolvedTitle =
    segment.kind === "tool-sync"
      ? t("chat.toolSyncDrawerTitle", "Chi tiết đồng bộ workspace ({{n}} bước)").replace(
          "{{n}}",
          String(segment.stepCount ?? 1)
        )
      : segment.title || t("chat.techDetailsTitle", "Chi tiết kỹ thuật");

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(segment.body).then(() => {
      if (!isMountedRef.current) return;
      setCopied(true);
      if (typeof window !== "undefined") {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          if (isMountedRef.current) setCopied(false);
          copyTimerRef.current = null;
        }, 1600);
      }
    }).catch(() => {});
  };

  const isHtmlSegment =
    segment.kind === "code" &&
    (segment.lang === "html" ||
      segment.lang === "htm" ||
      /^\s*(?:<!doctype\s+html|<html\b)/i.test(segment.body));

  const handleOpenHtmlInCanvas = (e: React.MouseEvent) => {
    e.stopPropagation();
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(segment.body);
    const rawTitle = (titleMatch?.[1] ?? `html-prototype-${idx + 1}`)
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();
    const slug = rawTitle
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/g, "");
    const fileName = `${slug || `html-prototype-${idx + 1}`}.html`;
    const params = resolveCanvasTabParamsForFile(fileName, segment.body);
    dispatchOpenCanvasFileTab(params);
  };

  return (
    <div
      data-testid="chat-tech-details-card"
      style={{
        margin: "8px 0",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          width: "100%",
          padding: "5px 8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
        }}
      >
        <button
          type="button"
          data-testid="chat-tech-details-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            flex: 1,
            minWidth: 0,
            padding: "2px 2px",
            border: "none",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            cursor: "pointer",
            color: "var(--text-secondary)",
            fontSize: "11.5px",
            fontWeight: 500,
            textAlign: "left",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
            <BrandIcon name="code" size={12} color="var(--action-primary)" />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-primary)" }}>
              {resolvedTitle}
            </span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0, fontSize: "11px", color: "var(--action-primary)" }}>
            <span>{actionLabel}</span>
            <BrandIcon
              name={expanded ? "chevron-down" : "chevron-right"}
              size={10}
              color="currentColor"
            />
          </span>
        </button>
        {isHtmlSegment && (
          <button
            type="button"
            data-testid={`chat-html-open-canvas-${idx}`}
            title={t("overview.openInCanvasTooltip", "Mở xem trên Canvas")}
            onClick={handleOpenHtmlInCanvas}
            style={{
              height: "22px",
              padding: "0 8px",
              borderRadius: "var(--radius-xs)",
              border: "1px solid var(--action-primary)",
              backgroundColor: "var(--bg-selected)",
              color: "var(--action-primary)",
              fontSize: "10.5px",
              fontWeight: 600,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              flexShrink: 0,
            }}
          >
            <BrandIcon name="external-link" size={10} color="currentColor" />
            <span>{t("overview.artifactPreviewTab", "Xem trước")}</span>
          </button>
        )}
      </div>
      {expanded && (
        <div
          data-testid={`chat-tech-details-body-${idx}`}
          style={{
            borderTop: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-surface)",
            padding: "8px 10px",
          }}
        >
          {segment.kind === "code" || segment.kind === "tool-sync" ? (
            <>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "6px" }}>
                <button
                  type="button"
                  onClick={handleCopy}
                  style={{
                    fontSize: "10.5px",
                    padding: "2px 8px",
                    borderRadius: "var(--radius-xs)",
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-subtle)",
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {copied ? t("common.copied", "Đã chép") : t("common.copy", "Sao chép")}
                </button>
              </div>
              <pre
                style={{
                  margin: 0,
                  maxHeight: "260px",
                  overflow: "auto",
                  fontFamily: "var(--font-mono)",
                  fontSize: "11px",
                  lineHeight: "1.45",
                  color: "var(--text-primary)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {segment.body}
              </pre>
            </>
          ) : (
            <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              {renderStructuredProse(segment.body, `tech-${idx}`, inlineOpts)}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ChatMessageProse: React.FC<{
  text: string;
  availableNodes?: ReadonlyArray<ProseNodeLinkTarget>;
  onFocusNode?: (nodeId: string) => void;
}> = ({ text, availableNodes, onFocusNode }) => {
  const { t } = useTranslation();
  const toolSyncLead = t(
    "chat.toolSyncFriendlyLead",
    "Tôi đã hoàn tất kiểm tra và đồng bộ dữ liệu không gian làm việc cho dự án."
  );
  const focusNodeTitle = t("chat.focusNodeInCanvas", "Mở màn hình trên DAG & HTML");
  const nodeLookup = React.useMemo(() => buildNodeLookup(availableNodes), [availableNodes]);
  const inlineOpts = React.useMemo<InlineFormattingOpts | undefined>(
    () => (nodeLookup ? { nodeLookup, onFocusNode, focusNodeTitle } : undefined),
    [nodeLookup, onFocusNode, focusNodeTitle]
  );
  const segments = React.useMemo(() => parseProseSegments(text, toolSyncLead), [text, toolSyncLead]);
  return (
    <div data-testid="chat-message-prose">
      {segments.map((seg, idx) =>
        seg.kind === "prose" ? (
          <React.Fragment key={idx}>{renderStructuredProse(seg.body, `prose-${idx}`, inlineOpts)}</React.Fragment>
        ) : (
          <CollapsibleTechDrawer key={idx} segment={seg} idx={idx} inlineOpts={inlineOpts} />
        )
      )}
    </div>
  );
};
