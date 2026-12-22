// @story 04.1, 05.5
// @implements Cross-portal DAG node search popover (jumps portal, focuses node on DAG, opens HTML preview)
import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiFlowWorkbench } from "@/api/flow-workbench";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import type { FlowPortalSummary } from "@/lib/validations/flow-workbench";
import type { WorkbenchNode } from "../store/flow-workbench-store";

export interface SearchableDagNode {
  id: string;
  screenKey: string;
  title: string;
  routePath?: string | null;
  portalKey: string;
  nodeType?: string;
}

export interface DagNodeSearchPopoverProps {
  projectId?: string;
  sessionId?: string;
  activePortalKey: string;
  availablePortals: ReadonlyArray<FlowPortalSummary>;
  currentNodes: ReadonlyArray<WorkbenchNode>;
  onSelectResult: (node: SearchableDagNode) => void;
  onClose: () => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESULTS = 24;
const POPOVER_Z_INDEX = 35;

export function filterSearchableDagNodes(
  items: readonly SearchableDagNode[],
  query: string
): SearchableDagNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, MAX_RESULTS);
  const scored: Array<{ item: SearchableDagNode; score: number }> = [];
  for (const item of items) {
    const title = item.title.toLowerCase();
    const key = item.screenKey.toLowerCase();
    const route = (item.routePath || "").toLowerCase();
    const portal = item.portalKey.toLowerCase();
    let score = 0;
    if (key === q || title === q) score = 100;
    else if (key.startsWith(q)) score = 80;
    else if (title.startsWith(q)) score = 70;
    else if (key.includes(q)) score = 50;
    else if (title.includes(q)) score = 40;
    else if (route.includes(q) || portal.includes(q)) score = 20;
    if (score > 0) scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, MAX_RESULTS)
    .map((s) => s.item);
}

function useCrossPortalCatalog(
  projectId: string | undefined,
  sessionId: string | undefined,
  activePortalKey: string,
  availablePortals: ReadonlyArray<FlowPortalSummary>,
  currentNodes: ReadonlyArray<WorkbenchNode>
): { items: SearchableDagNode[]; loading: boolean } {
  const [remoteItems, setRemoteItems] = useState<SearchableDagNode[]>([]);
  const [loading, setLoading] = useState(false);

  const portalKeys = useMemo(() => {
    const keys = availablePortals.map((p) => p.portalKey).filter((k) => k && k !== "all");
    if (keys.length === 0 && activePortalKey && activePortalKey !== "all") {
      return [activePortalKey];
    }
    return Array.from(new Set(keys));
  }, [activePortalKey, availablePortals]);
  const portalKeysSig = portalKeys.join("|");

  useEffect(() => {
    const pid = projectId?.trim() || "";
    if (!UUID_RE.test(pid) || portalKeys.length === 0) return undefined;
    let active = true;
    setLoading(true);
    void Promise.allSettled(
      portalKeys.map((pk) =>
        apiFlowWorkbench.getNodes(pid, pk, sessionId).then((list) =>
          list.map<SearchableDagNode>((n) => ({
            id: n.id,
            screenKey: n.screenKey,
            title: n.title,
            routePath: n.routePath,
            portalKey: pk,
            nodeType: n.nodeType,
          }))
        )
      )
    )
      .then((results) => {
        if (!active) return;
        const collected: SearchableDagNode[] = [];
        for (const r of results) {
          if (r.status === "fulfilled") collected.push(...r.value);
        }
        setRemoteItems(collected);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, portalKeysSig, sessionId]);

  const items = useMemo(() => {
    const map = new Map<string, SearchableDagNode>();
    for (const n of currentNodes) {
      map.set(n.id, {
        id: n.id,
        screenKey: n.screenKey,
        title: n.title,
        routePath: n.routePath,
        portalKey: activePortalKey || "default",
        nodeType: n.nodeType,
      });
    }
    for (const rn of remoteItems) {
      if (!map.has(rn.id)) map.set(rn.id, rn);
    }
    return Array.from(map.values());
  }, [activePortalKey, currentNodes, remoteItems]);

  return { items, loading };
}

export const DagNodeSearchPopover: React.FC<DagNodeSearchPopoverProps> = ({
  projectId,
  sessionId,
  activePortalKey,
  availablePortals,
  currentNodes,
  onSelectResult,
  onClose,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { items, loading } = useCrossPortalCatalog(projectId, sessionId, activePortalKey, availablePortals, currentNodes);

  const portalTitles = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of availablePortals) m.set(p.portalKey, p.title);
    return m;
  }, [availablePortals]);

  const filtered = useMemo(() => filterSearchableDagNodes(items, query), [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
    const onDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIdx((p) => (p + 1) % filtered.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIdx((p) => (p - 1 + filtered.length) % filtered.length);
      return;
    }
    if (e.key === "Enter" && filtered.length > 0) {
      e.preventDefault();
      const picked = filtered[Math.min(activeIdx, filtered.length - 1)];
      if (picked) onSelectResult(picked);
    }
  };

  return (
    <div
      ref={wrapRef}
      role="dialog"
      aria-label={t("flow.searchNodeTitle", "Tìm màn hình / node (liên portal)")}
      data-testid="dag-node-search-popover"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        top: "12px",
        right: "58px",
        width: "min(300px, calc(100% - 80px))",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-lg)",
        padding: "8px",
        zIndex: POPOVER_Z_INDEX,
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        boxSizing: "border-box",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px", padding: "0 8px", height: "30px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-focus)", backgroundColor: "var(--bg-workspace)" }}>
        <BrandIcon name="search" size={12} color="var(--text-muted)" style={{ flexShrink: 0 }} />
        <input
          ref={inputRef}
          type="text"
          data-testid="dag-node-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("flow.searchNodePlaceholder", "Tìm tên, screenKey, route...")}
          style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontSize: "12px", color: "var(--text-primary)", fontFamily: "var(--font-sans)" }}
        />
        <button type="button" onClick={onClose} aria-label={t("common.close", "Đóng")} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: 0, fontSize: "14px", lineHeight: 1 }}>×</button>
      </div>
      <div
        role="listbox"
        data-testid="dag-node-search-results"
        style={{ maxHeight: "260px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "2px" }}
      >
        {filtered.map((node, idx) => {
          const isActive = idx === activeIdx;
          const portalLabel = portalTitles.get(node.portalKey) || node.portalKey;
          return (
            <button
              key={`${node.portalKey}:${node.id}`}
              type="button"
              role="option"
              aria-selected={isActive}
              data-testid={`dag-node-search-item-${node.screenKey}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelectResult(node)}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "6px 8px",
                borderRadius: "var(--radius-xs)",
                border: "none",
                backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
                color: "var(--text-primary)",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", minWidth: 0 }}>
                <span style={{ fontSize: "11.5px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {node.title}
                </span>
                <span style={{ fontSize: "9.5px", fontFamily: "var(--font-mono)", padding: "1px 5px", borderRadius: "var(--radius-pill)", backgroundColor: node.portalKey === activePortalKey ? "var(--bg-subtle)" : "var(--state-info-soft)", color: node.portalKey === activePortalKey ? "var(--text-secondary)" : "var(--state-info)", border: "1px solid var(--border-subtle)", flexShrink: 0 }}>
                  {portalLabel}
                </span>
              </div>
              <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {node.screenKey}{node.routePath ? ` · ${node.routePath}` : ""}
              </span>
            </button>
          );
        })}
        {loading && filtered.length === 0 && (
          <div style={{ padding: "8px", fontSize: "11px", color: "var(--text-muted)" }}>...</div>
        )}
        {!loading && filtered.length === 0 && (
          <div style={{ padding: "8px", fontSize: "11px", color: "var(--text-muted)" }}>
            {t("flow.searchNodeEmpty", "Không tìm thấy node phù hợp")}
          </div>
        )}
      </div>
    </div>
  );
};
