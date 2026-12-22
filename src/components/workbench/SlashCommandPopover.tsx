// @story 04.4, 16.3
// @implements Slash command detection, live skills catalog loader, and autocomplete popover
import React, { useEffect, useMemo, useRef, useState } from "react";
import { getSkillsCatalog } from "@/api/ai-harness";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";

export interface SlashCommandItem {
  command: string;
  label: string;
  description: string;
  kind: "action" | "skill";
  badge?: string;
  tags?: string[];
}

export interface SlashQueryMatch {
  start: number;
  end: number;
  query: string;
}

const MAX_VISIBLE_COMMANDS = 20;
const POPOVER_Z_INDEX = 80;
const POPOVER_ICON_SIZE = 12;
const SLASH_MATCH_RE = /(^|\s)\/([^\s/]*)$/;

const catalogCache = new Map<string, SlashCommandItem[]>();

export function detectActiveSlashQuery(value: string, caretPos: number): SlashQueryMatch | null {
  const safeCaret = Math.max(0, Math.min(caretPos, value.length));
  const beforeCaret = value.slice(0, safeCaret);
  const match = SLASH_MATCH_RE.exec(beforeCaret);
  if (!match) return null;
  const leading = match[1] ?? "";
  const query = match[2] ?? "";
  const start = match.index + leading.length;
  // Ignore URL paths like https://host/path or Windows drive paths C:/path
  if (start > 0 && /[:\\/]/.test(value[start - 1] ?? "")) return null;
  return { start, end: safeCaret, query };
}

export function applySlashCommandSelection(
  value: string,
  span: SlashQueryMatch,
  command: string
): { nextValue: string; nextCaret: number } {
  const normalized = command.startsWith("/") ? command : `/${command}`;
  const before = value.slice(0, span.start);
  const after = value.slice(span.end);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const insertion = `${normalized}${needsTrailingSpace ? " " : ""}`;
  return {
    nextValue: `${before}${insertion}${after}`,
    nextCaret: before.length + insertion.length,
  };
}

export function buildBuiltinSlashCommands(
  t: (key: string, fallback: string) => string
): SlashCommandItem[] {
  return [
    {
      command: "/learn",
      label: "/learn",
      description: t(
        "chat.slashLearnDesc",
        "Đề xuất một bài học hoặc quy tắc mới vào hàng đợi duyệt của dự án"
      ),
      kind: "action",
      badge: t("chat.slashActionBadge", "Lệnh"),
      tags: ["lesson", "rule", "memory", "bai hoc"],
    },
    {
      command: "/crystallize",
      label: "/crystallize",
      description: t(
        "chat.slashCrystallizeDesc",
        "Chốt phương án thắng trong Design Tournament thành chuẩn thiết kế"
      ),
      kind: "action",
      badge: t("chat.slashActionBadge", "Lệnh"),
      tags: ["tournament", "variant", "promote", "chuan hoa"],
    },
  ];
}

export function filterSlashCommands(
  items: readonly SlashCommandItem[],
  query: string
): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, MAX_VISIBLE_COMMANDS);
  const prefixMatches: SlashCommandItem[] = [];
  const otherMatches: SlashCommandItem[] = [];
  for (const item of items) {
    const cmd = item.command.slice(1).toLowerCase();
    if (cmd.startsWith(q)) {
      prefixMatches.push(item);
      continue;
    }
    const hay = `${cmd} ${item.description} ${(item.tags ?? []).join(" ")}`.toLowerCase();
    if (hay.includes(q)) otherMatches.push(item);
  }
  return [...prefixMatches, ...otherMatches].slice(0, MAX_VISIBLE_COMMANDS);
}

export function useSlashCommandCatalog(
  projectId: string | undefined,
  enabled: boolean
): { commands: SlashCommandItem[]; loading: boolean } {
  const { t } = useTranslation();
  const cacheKey = projectId?.trim() || "__global__";
  const [skillItems, setSkillItems] = useState<SlashCommandItem[]>(
    () => catalogCache.get(cacheKey) ?? []
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setSkillItems(catalogCache.get(cacheKey) ?? []);
  }, [cacheKey]);

  useEffect(() => {
    if (!enabled || catalogCache.has(cacheKey)) return undefined;
    let active = true;
    setLoading(true);
    void getSkillsCatalog({ projectId: projectId?.trim() || undefined })
      .then((res) => {
        if (!active) return;
        const seen = new Set<string>(["/learn", "/crystallize"]);
        const mapped: SlashCommandItem[] = [];
        for (const sk of res.skills) {
          const slug = sk.name.trim().replace(/^\/+/, "");
          if (!slug) continue;
          const cmd = `/${slug}`;
          const lower = cmd.toLowerCase();
          if (seen.has(lower)) continue;
          seen.add(lower);
          mapped.push({
            command: cmd,
            label: cmd,
            description: sk.description,
            kind: "skill",
            badge: t("chat.slashSkillBadge", "Skill"),
            tags: sk.tags,
          });
        }
        mapped.sort((a, b) => a.command.localeCompare(b.command));
        catalogCache.set(cacheKey, mapped);
        setSkillItems(mapped);
      })
      .catch(() => {
        // Offline / test fallback: keep built-in action commands usable
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cacheKey, enabled, projectId, t]);

  const commands = useMemo(
    () => [...buildBuiltinSlashCommands(t), ...skillItems],
    [skillItems, t]
  );

  return { commands, loading };
}

export const SlashCommandPopover: React.FC<{
  prefix: string;
  items: readonly SlashCommandItem[];
  activeIndex: number;
  loading: boolean;
  onSelect: (item: SlashCommandItem) => void;
  onHoverIndex: (idx: number) => void;
}> = ({ prefix, items, activeIndex, loading, onSelect, onHoverIndex }) => {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-slash-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div
      role="listbox"
      aria-label={t("chat.slashCommandsLabel", "Lệnh nhanh (Slash Commands)")}
      data-testid={`${prefix}-slash-popover`}
      style={{
        position: "absolute",
        bottom: "calc(100% + 6px)",
        left: 0,
        right: 0,
        maxHeight: "min(240px, 42vh)",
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
          gap: "8px",
          padding: "5px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-workspace)",
          fontSize: "10.5px",
          color: "var(--text-muted)",
        }}
      >
        <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
          {t("chat.slashCommandsLabel", "Lệnh nhanh (Slash Commands)")}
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
              key={item.command}
              type="button"
              role="option"
              aria-selected={isActive}
              data-slash-idx={idx}
              data-testid={`${prefix}-slash-item-${item.command.slice(1)}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              onMouseEnter={() => onHoverIndex(idx)}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "8px",
                width: "100%",
                padding: "6px 8px",
                borderRadius: "var(--radius-xs)",
                border: "none",
                backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
                color: "var(--text-primary)",
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <span
                style={{
                  marginTop: "2px",
                  flexShrink: 0,
                  color: item.kind === "action" ? "var(--action-primary)" : "var(--text-secondary)",
                }}
              >
                <BrandIcon
                  name={item.kind === "action" ? "sparkles" : "layers"}
                  size={POPOVER_ICON_SIZE}
                  color="currentColor"
                />
              </span>
              <span style={{ display: "flex", flexDirection: "column", gap: "1px", minWidth: 0, flex: 1 }}>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "11.5px",
                      fontWeight: 600,
                      color: isActive ? "var(--action-primary)" : "var(--text-primary)",
                    }}
                  >
                    {item.label}
                  </span>
                  {item.badge && (
                    <span
                      style={{
                        fontSize: "9.5px",
                        padding: "0 5px",
                        borderRadius: "var(--radius-pill)",
                        backgroundColor: "var(--bg-subtle)",
                        border: "1px solid var(--border-subtle)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {item.badge}
                    </span>
                  )}
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    lineHeight: "1.35",
                    color: "var(--text-secondary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                  }}
                >
                  {item.description}
                </span>
              </span>
            </button>
          );
        })}
        {loading && (
          <div style={{ padding: "5px 8px", fontSize: "10.5px", color: "var(--text-muted)" }}>
            {t("chat.slashLoading", "Đang tải danh sách skill...")}
          </div>
        )}
        {!loading && items.length === 0 && (
          <div
            data-testid={`${prefix}-slash-empty`}
            style={{ padding: "8px", fontSize: "11px", color: "var(--text-muted)" }}
          >
            {t("chat.slashNoMatches", "Không tìm thấy lệnh phù hợp")}
          </div>
        )}
      </div>
    </div>
  );
};
