// @story 04.4, 04.6
// @implements @ file mention autocomplete popover, open Canvas tabs registry & smart 2-mode file attach
import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiHarnessDaemon } from "@/api/harness-daemon";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";

export interface FileMentionItem {
  fileName: string;
  relPath: string;
  source: "vault" | "tab";
  content?: string;
}

export interface FileMentionMatch {
  start: number;
  end: number;
  query: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MENTION_MATCH_RE = /(^|\s)@([^\s@[\]]*)$/;
const MAX_VISIBLE_FILES = 16;
const POPOVER_Z_INDEX = 80;
const ICON_SIZE = 12;

const vaultFilesCache = new Map<string, FileMentionItem[]>();
const openCanvasTabsMap = new Map<string, FileMentionItem>();

export function registerOpenCanvasTabFiles(
  tabs: ReadonlyArray<{ title: string; filePath?: string; markdownContent?: string }>
): void {
  openCanvasTabsMap.clear();
  for (const tab of tabs) {
    const fileName = (tab.filePath || tab.title || "").trim();
    if (!fileName) continue;
    openCanvasTabsMap.set(fileName.toLowerCase(), {
      fileName,
      relPath: fileName,
      source: "tab",
      content: tab.markdownContent,
    });
  }
}

export function clearVaultFilesCache(projectId?: string): void {
  if (projectId) vaultFilesCache.delete(projectId);
  else vaultFilesCache.clear();
}

export function detectActiveFileMention(value: string, caretPos: number): FileMentionMatch | null {
  const safeCaret = Math.max(0, Math.min(caretPos, value.length));
  const before = value.slice(0, safeCaret);
  const match = MENTION_MATCH_RE.exec(before);
  if (!match) return null;
  const leading = match[1] ?? "";
  const query = match[2] ?? "";
  const start = match.index + leading.length;
  // Ignore email addresses like user@domain.com
  if (start > 0 && /[A-Za-z0-9._-]/.test(value[start - 1] ?? "")) return null;
  return { start, end: safeCaret, query };
}

export function shortenFileTagName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() || fileName;
  if (base.length <= 26) return base;
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx > 0 && base.length - dotIdx <= 6) {
    const ext = base.slice(dotIdx);
    const stem = base.slice(0, dotIdx);
    const budget = Math.max(10, 26 - ext.length - 1);
    const headLen = Math.ceil(budget * 0.52);
    const tailLen = Math.max(3, budget - headLen);
    const head = stem.slice(0, headLen).replace(/[-_.\s]+$/, "").trimEnd();
    const tail = stem.slice(stem.length - tailLen).replace(/^[-_.\s]+/, "").trimStart();
    return `${head}…${tail}${ext}`;
  }
  const head = base.slice(0, 14).replace(/[-_.\s]+$/, "").trimEnd();
  const tail = base.slice(base.length - 9).replace(/^[-_.\s]+/, "").trimStart();
  return `${head}…${tail}`;
}

export function resolveOpenCanvasTabContent(fileNameOrShort: string): { fileName: string; content?: string } | null {
  const target = fileNameOrShort.trim().toLowerCase();
  if (!target) return null;
  const exact = openCanvasTabsMap.get(target);
  if (exact) return { fileName: exact.fileName, content: exact.content };
  if (target.includes("…")) {
    const withoutExt = target.replace(/\.[a-z0-9]{1,5}$/i, "");
    const [rawHead = "", rawTail = ""] = withoutExt.split("…");
    const head = rawHead.replace(/[^a-z0-9]/g, "");
    const tail = rawTail.replace(/[^a-z0-9]/g, "");
    if (head.length >= 4) {
      for (const entry of openCanvasTabsMap.values()) {
        const candidate = entry.fileName.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[^a-z0-9]/g, "").toLowerCase();
        if (candidate.startsWith(head) && (!tail || candidate.endsWith(tail))) {
          return { fileName: entry.fileName, content: entry.content };
        }
      }
    }
  }
  const stripped = target.replace(/…/g, "").replace(/\.html?$/i, "").replace(/[^a-z0-9]/g, "");
  if (stripped.length >= 6) {
    for (const entry of openCanvasTabsMap.values()) {
      const candidate = entry.fileName.replace(/\.html?$/i, "").replace(/[^a-z0-9]/g, "").toLowerCase();
      if (candidate.startsWith(stripped) || stripped.startsWith(candidate)) {
        return { fileName: entry.fileName, content: entry.content };
      }
    }
  }
  return null;
}

export function formatInlineFileTag(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() || fileName.trim();
  return `@[File: ${base}]`;
}

export function applyFileMentionSelection(
  value: string,
  span: FileMentionMatch,
  fileName: string
): { nextValue: string; nextCaret: number } {
  const token = formatInlineFileTag(fileName);
  const before = value.slice(0, span.start);
  const after = value.slice(span.end);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const insertion = `${token}${needsTrailingSpace ? " " : ""}`;
  return {
    nextValue: `${before}${insertion}${after}`,
    nextCaret: before.length + insertion.length,
  };
}

export function filterFileMentions(
  items: readonly FileMentionItem[],
  query: string
): FileMentionItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, MAX_VISIBLE_FILES);
  const prefixMatches: FileMentionItem[] = [];
  const otherMatches: FileMentionItem[] = [];
  for (const item of items) {
    const fn = item.fileName.toLowerCase();
    if (fn.startsWith(q)) prefixMatches.push(item);
    else if (fn.includes(q) || item.relPath.toLowerCase().includes(q)) otherMatches.push(item);
  }
  return [...prefixMatches, ...otherMatches].slice(0, MAX_VISIBLE_FILES);
}

export function useProjectFileMentionCatalog(
  projectId: string | undefined,
  enabled: boolean
): { files: FileMentionItem[]; loading: boolean } {
  const pid = projectId?.trim() || "";
  const canQueryVault = UUID_RE.test(pid);
  const [vaultFiles, setVaultFiles] = useState<FileMentionItem[]>(
    () => (canQueryVault ? vaultFilesCache.get(pid) ?? [] : [])
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setVaultFiles(canQueryVault ? vaultFilesCache.get(pid) ?? [] : []);
  }, [canQueryVault, pid]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onVaultUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail;
      if (!detail?.projectId || detail.projectId === pid) {
        vaultFilesCache.delete(pid);
      }
    };
    window.addEventListener("cowok:project-inputs-updated", onVaultUpdated);
    return () => window.removeEventListener("cowok:project-inputs-updated", onVaultUpdated);
  }, [pid]);

  useEffect(() => {
    if (!enabled || !canQueryVault || vaultFilesCache.has(pid)) return undefined;
    let active = true;
    setLoading(true);
    void apiHarnessDaemon
      .listProjectInputFiles(pid)
      .then((list) => {
        if (!active) return;
        const mapped: FileMentionItem[] = list.map((f) => ({
          fileName: f.fileName,
          relPath: f.relPath,
          source: "vault",
        }));
        vaultFilesCache.set(pid, mapped);
        setVaultFiles(mapped);
      })
      .catch(() => {
        // Offline / test fallback: still show open Canvas tabs
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canQueryVault, enabled, pid]);

  const files = useMemo(() => {
    const merged = new Map<string, FileMentionItem>();
    for (const tab of openCanvasTabsMap.values()) {
      merged.set(tab.fileName.toLowerCase(), tab);
    }
    for (const vf of vaultFiles) {
      if (!merged.has(vf.fileName.toLowerCase())) {
        merged.set(vf.fileName.toLowerCase(), vf);
      }
    }
    return Array.from(merged.values());
  }, [vaultFiles]);

  return { files, loading };
}

export const FileMentionPopover: React.FC<{
  prefix: string;
  items: readonly FileMentionItem[];
  activeIndex: number;
  loading: boolean;
  onSelect: (item: FileMentionItem) => void;
  onHoverIndex: (idx: number) => void;
}> = ({ prefix, items, activeIndex, loading, onSelect, onHoverIndex }) => {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-mention-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div
      role="listbox"
      aria-label={t("chat.fileMentionLabel", "Đính kèm tệp dự án (@)")}
      data-testid={`${prefix}-mention-popover`}
      style={{
        position: "absolute",
        bottom: "calc(100% + 6px)",
        left: 0,
        right: 0,
        maxHeight: "min(220px, 38vh)",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-sm)",
        boxShadow: "var(--shadow-lg)",
        zIndex: POPOVER_Z_INDEX,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-workspace)",
          fontSize: "10.5px",
          color: "var(--text-muted)",
        }}
      >
        <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
          {t("chat.fileMentionLabel", "Đính kèm tệp dự án (@)")}
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px" }}>
          {t("chat.slashHint", "↑↓ · Enter/Tab · Esc")}
        </span>
      </div>
      <div
        ref={listRef}
        style={{ overflowY: "auto", padding: "4px", display: "flex", flexDirection: "column", gap: "2px" }}
      >
        {items.map((item, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={`${item.source}:${item.fileName}`}
              type="button"
              role="option"
              aria-selected={isActive}
              data-mention-idx={idx}
              data-testid={`${prefix}-mention-item-${idx}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              onMouseEnter={() => onHoverIndex(idx)}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                width: "100%",
                padding: "5px 8px",
                borderRadius: "var(--radius-xs)",
                border: "none",
                backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
                color: "var(--text-primary)",
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                <BrandIcon
                  name={item.source === "tab" ? "layout" : "file"}
                  size={ICON_SIZE}
                  color={isActive ? "var(--action-primary)" : "var(--text-secondary)"}
                  style={{ flexShrink: 0 }}
                />
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "11px",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.fileName}
                </span>
              </span>
              <span
                style={{
                  fontSize: "9.5px",
                  padding: "0 5px",
                  borderRadius: "var(--radius-pill)",
                  backgroundColor: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-muted)",
                  flexShrink: 0,
                }}
              >
                {item.source === "tab"
                  ? t("chat.mentionTabBadge", "Tab")
                  : t("chat.mentionVaultBadge", "File")}
              </span>
            </button>
          );
        })}
        {loading && (
          <div style={{ padding: "5px 8px", fontSize: "10.5px", color: "var(--text-muted)" }}>
            ...
          </div>
        )}
        {!loading && items.length === 0 && (
          <div style={{ padding: "8px", fontSize: "11px", color: "var(--text-muted)" }}>
            {t("chat.fileMentionEmpty", "Chưa có tệp nào trong dự án")}
          </div>
        )}
      </div>
    </div>
  );
};
