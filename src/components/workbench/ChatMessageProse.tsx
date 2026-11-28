import React, { useState } from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";

interface ProseSegment {
  kind: "prose" | "code" | "tech-section";
  title?: string;
  lang?: string;
  body: string;
}

const TECH_HEADING_RE =
  /^(?:#{1,4}\s*)(.*?(?:chi tiết kỹ thuật|technical|tokens|design tokens|schema|json|css|spec|telemetry|audit|contract|mắt xích).*)$/i;

function formatByteSize(raw: string): string {
  const bytes = new Blob([raw]).size;
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function normalizeInlineListBreaks(text: string): string {
  return text
    .replace(/([.!?:)”"'])\s+(\d+\.\s+(?:\*\*|[A-ZÀ-Ỹ]))/g, "$1\n$2")
    .replace(/([.!?:)”"'])\s+([-•]\s+\*\*)/g, "$1\n$2");
}

function splitTechnicalSections(rawProse: string): ProseSegment[] {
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
    const match = lines[i].trim().match(TECH_HEADING_RE);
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

function parseProseSegments(rawText: string): ProseSegment[] {
  const fenceRe = /```([A-Za-z0-9_-]*)\n?([\s\S]*?)```/g;
  const segments: ProseSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(rawText)) !== null) {
    if (match.index > lastIndex) {
      const slice = rawText.slice(lastIndex, match.index).trim();
      if (slice) segments.push(...splitTechnicalSections(slice));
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
        if (beforeCode) segments.push(...splitTechnicalSections(beforeCode));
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
        segments.push(...splitTechnicalSections(tail));
      }
    }
  }

  return segments.length > 0 ? segments : [{ kind: "prose", body: rawText }];
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={`b-${idx++}`} style={{ fontWeight: 600 }}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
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
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("*") && tok.endsWith("*")) {
      nodes.push(<em key={`i-${idx++}`}>{tok.slice(1, -1)}</em>);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderStructuredProse(rawProse: string, keyPrefix: string): React.ReactNode {
  const normalized = normalizeInlineListBreaks(rawProse);
  const lines = normalized.split("\n");
  const blocks: React.ReactNode[] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];

  const flushList = (seq: number) => {
    if (!listType || listItems.length === 0) return;
    const Tag = listType;
    blocks.push(
      <Tag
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
            {renderInlineFormatting(item)}
          </li>
        ))}
      </Tag>
    );
    listType = null;
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(idx);
      return;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList(idx);
      const level = headingMatch[1].length;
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
          {renderInlineFormatting(headingMatch[2])}
        </div>
      );
      return;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      if (listType && listType !== "ul") flushList(idx);
      listType = "ul";
      listItems.push(bulletMatch[1]);
      return;
    }
    const orderedMatch = line.match(/^\d+\.\s+(.+)$/);
    if (orderedMatch) {
      if (listType && listType !== "ol") flushList(idx);
      listType = "ol";
      listItems.push(orderedMatch[1]);
      return;
    }
    flushList(idx);
    blocks.push(
      <p key={`${keyPrefix}-p-${idx}`} style={{ margin: "4px 0", lineHeight: "1.6" }}>
        {renderInlineFormatting(line)}
      </p>
    );
  });
  flushList(lines.length);

  return <div className="chat-prose-blocks">{blocks}</div>;
}

const CollapsibleTechDrawer: React.FC<{
  segment: ProseSegment;
  idx: number;
}> = ({ segment, idx }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const actionLabel = expanded
    ? t("chat.collapseTechDetails", "Thu gọn")
    : t("chat.expandTechDetails", "Xem chi tiết");

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(segment.body).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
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
      <button
        type="button"
        data-testid="chat-tech-details-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{
          width: "100%",
          padding: "7px 10px",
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
            {segment.title || t("chat.techDetailsTitle", "Chi tiết kỹ thuật")}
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
      {expanded && (
        <div
          data-testid={`chat-tech-details-body-${idx}`}
          style={{
            borderTop: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-surface)",
            padding: "8px 10px",
          }}
        >
          {segment.kind === "code" ? (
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
              {renderStructuredProse(segment.body, `tech-${idx}`)}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ChatMessageProse: React.FC<{ text: string }> = ({ text }) => {
  const segments = React.useMemo(() => parseProseSegments(text), [text]);
  return (
    <div data-testid="chat-message-prose">
      {segments.map((seg, idx) =>
        seg.kind === "prose" ? (
          <React.Fragment key={idx}>{renderStructuredProse(seg.body, `prose-${idx}`)}</React.Fragment>
        ) : (
          <CollapsibleTechDrawer key={idx} segment={seg} idx={idx} />
        )
      )}
    </div>
  );
};
