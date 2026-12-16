// @story-04.1
// @implements AC-5
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { useTranslation } from "@/hooks/useTranslation";
import { useFormatter } from "@/hooks/useFormatter";
import { WorkbenchNode, WorkbenchViewport } from "../store/flow-workbench-store";
import { MENU_PANEL_STYLE } from "./toolbarPortalStyles";

export interface DagRadarMinimapProps {
  nodes: WorkbenchNode[];
  viewport: WorkbenchViewport;
  selectedNodeId?: string | null;
  nodeTiers?: Map<string, "PRIMARY" | "EDGE_CASE">;
  onNavigate?: (panX: number, panY: number) => void;
  width?: number;
  height?: number;
}

const DEFAULT_MINIMAP_WIDTH = 160;
const DEFAULT_MINIMAP_HEIGHT = 110;
const NODE_CARD_WIDTH = 220;
const NODE_CARD_HEIGHT = 96;
const MIN_GRAPH_EXTENT = 100;
const MINIMAP_PADDING_BOX = 16;
const MINIMAP_OFFSET_PX = 8;
const VIEWPORT_DEFAULT_W = 800;
const VIEWPORT_DEFAULT_H = 600;
const MIN_NODE_DOT_WIDTH = 6;
const MIN_NODE_DOT_HEIGHT = 4;
const Z_INDEX_RADAR = 15;
const BORDER_RADIUS_CONTAINER = 8;
const BORDER_RADIUS_DOT = 2;
const FONT_WEIGHT_SEMIBOLD = 600;
const DOT_OPACITY = 0.85;
const SELECTED_DOT_Z_INDEX = 2;
const HEADER_OFFSET_Y = 26;
const LEGEND_ICON_PX = 11;
const LEGEND_ICON_STROKE = 1.85;
const LEGEND_POPOVER_WIDTH = 204;
const LEGEND_POPOVER_EST_H = 148;
const LEGEND_VIEWPORT_PAD = 8;
const LEGEND_GAP_PX = 6;
const LEGEND_HOVER_CLOSE_MS = 140;
const LEGEND_SWATCH_PX = 10;
const LEGEND_FALLBACK_OFFSET_PX = 48;

type MinimapNodeRole = "primary" | "modal-logic" | "edge-case";

function resolveMinimapNodeRole(node: WorkbenchNode, nodeTiers?: Map<string, "PRIMARY" | "EDGE_CASE">): MinimapNodeRole {
  const tier = nodeTiers?.get(node.id);
  if (tier === "EDGE_CASE" || node.screenKey.startsWith("edge-") || node.screenKey.startsWith("fmea-")) return "edge-case";
  if (node.nodeType === "modal" || node.nodeType === "condition" || node.nodeType === "action") return "modal-logic";
  return "primary";
}

function resolveMinimapNodeColor(role: MinimapNodeRole): string {
  if (role === "edge-case") return "var(--state-warning)";
  if (role === "modal-logic") return "var(--text-secondary)";
  return "var(--human-accent)";
}

function computeLegendCoords(anchorEl: HTMLElement | null): { top: number; left: number } {
  if (typeof window === "undefined" || !anchorEl) return { top: LEGEND_FALLBACK_OFFSET_PX, left: LEGEND_FALLBACK_OFFSET_PX };
  const r = anchorEl.getBoundingClientRect();
  const left = Math.max(LEGEND_VIEWPORT_PAD, Math.min(r.right - LEGEND_POPOVER_WIDTH, window.innerWidth - LEGEND_POPOVER_WIDTH - LEGEND_VIEWPORT_PAD));
  const top = Math.max(LEGEND_VIEWPORT_PAD, r.top - LEGEND_POPOVER_EST_H - LEGEND_GAP_PX);
  return { top, left };
}

const calculateGraphScale = (nodes: WorkbenchNode[], width: number, height: number) => {
  const minX = Math.min(...nodes.map((n) => n.posX), 0);
  const maxX = Math.max(...nodes.map((n) => n.posX + NODE_CARD_WIDTH), VIEWPORT_DEFAULT_W);
  const minY = Math.min(...nodes.map((n) => n.posY), 0);
  const maxY = Math.max(...nodes.map((n) => n.posY + NODE_CARD_HEIGHT), VIEWPORT_DEFAULT_H);

  const graphWidth = Math.max(maxX - minX, MIN_GRAPH_EXTENT);
  const graphHeight = Math.max(maxY - minY, MIN_GRAPH_EXTENT);
  const scale = Math.min((width - MINIMAP_PADDING_BOX) / graphWidth, (height - MINIMAP_PADDING_BOX) / graphHeight);

  return { minX, minY, scale };
};

const MinimapLegendPortal: React.FC<{
  coords: { top: number; left: number };
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}> = ({ coords, onMouseEnter, onMouseLeave }) => {
  const { t } = useTranslation();
  if (typeof document === "undefined") return null;
  const rows: Array<{ key: string; label: string; style: React.CSSProperties }> = [
    { key: "primary", label: t("flow.minimapLegendPrimary", "Màn hình chính"), style: { backgroundColor: "var(--human-accent)" } },
    { key: "modal-logic", label: t("flow.minimapLegendModalLogic", "Hộp thoại / Điều kiện"), style: { backgroundColor: "var(--text-secondary)" } },
    { key: "edge-case", label: t("flow.minimapLegendEdgeCase", "Nhánh ngoại lệ"), style: { backgroundColor: "var(--state-warning)" } },
    { key: "draft", label: t("flow.minimapLegendDraft", "Chưa lưu (Nháp)"), style: { backgroundColor: "transparent", border: "1px dashed var(--agent-accent)" } },
    { key: "selected", label: t("flow.minimapLegendSelected", "Đang chọn"), style: { backgroundColor: "var(--bg-surface)", border: "1.5px solid var(--action-primary)" } },
  ];
  return createPortal(
    <div
      data-testid="minimap-legend-popover"
      role="tooltip"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ ...MENU_PANEL_STYLE, minWidth: `${LEGEND_POPOVER_WIDTH}px`, width: `${LEGEND_POPOVER_WIDTH}px`, top: `${coords.top}px`, left: `${coords.left}px`, padding: "6px 8px", gap: "5px" }}
    >
      <div style={{ fontSize: "10.5px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", paddingBottom: "3px", borderBottom: "1px solid var(--border-subtle)" }}>
        {t("flow.minimapLegendTitle", "Chú giải màu sơ đồ")}
      </div>
      {rows.map((row) => (
        <div key={row.key} data-testid={`minimap-legend-item-${row.key}`} style={{ display: "flex", alignItems: "center", gap: "7px", fontSize: "11px", color: "var(--text-secondary)" }}>
          <span aria-hidden="true" style={{ width: `${LEGEND_SWATCH_PX}px`, height: `${LEGEND_SWATCH_PX}px`, borderRadius: `${BORDER_RADIUS_DOT}px`, flexShrink: 0, ...row.style }} />
          <span>{row.label}</span>
        </div>
      ))}
    </div>,
    document.body
  );
};

const MinimapHeader: React.FC<{ count: number; title: string }> = ({ count, title }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const [legendPinned, setLegendPinned] = useState(false);
  const [legendHovered, setLegendHovered] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const isLegendOpen = legendPinned || legendHovered;
  useEffect(() => () => { if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current); }, []);
  useEffect(() => {
    if (!legendPinned) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setLegendPinned(false); };
    const onDocDown = (ev: MouseEvent) => { if (triggerRef.current && !triggerRef.current.contains(ev.target as Node)) setLegendPinned(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDocDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onDocDown); };
  }, [legendPinned]);
  const openHover = () => { if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current); setLegendHovered(true); };
  const closeHover = () => { if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current); closeTimerRef.current = window.setTimeout(() => setLegendHovered(false), LEGEND_HOVER_CLOSE_MS); };
  const legendTitle = t("flow.minimapLegendTitle", "Chú giải màu sơ đồ");
  return (
    <div style={{ padding: "4px 8px", fontSize: "10px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--cw-text-muted)", borderBottom: "1px solid var(--cw-border-subtle)", backgroundColor: "var(--bg-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", pointerEvents: "auto" }}>
      <span>{title}</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <span>{`${formatNumber(count)} ${t("flow.nodesCountLabel", "màn hình")}`}</span>
        <button
          ref={triggerRef} type="button" data-testid="minimap-legend-trigger" aria-expanded={isLegendOpen} aria-label={legendTitle} title={legendTitle}
          onClick={(e) => { e.stopPropagation(); setLegendPinned((p) => !p); }} onMouseEnter={openHover} onMouseLeave={closeHover}
          style={{ border: "none", background: isLegendOpen ? "var(--bg-selected)" : "transparent", color: isLegendOpen ? "var(--action-primary)" : "var(--text-muted)", borderRadius: "var(--radius-xs)", padding: "1px", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
        >
          <BrandIcon name="info" size={LEGEND_ICON_PX} strokeWidth={LEGEND_ICON_STROKE} color="currentColor" />
        </button>
      </span>
      {isLegendOpen && <MinimapLegendPortal coords={computeLegendCoords(triggerRef.current)} onMouseEnter={openHover} onMouseLeave={closeHover} />}
    </div>
  );
};

const MinimapNodeDot: React.FC<{
  node: WorkbenchNode;
  minX: number;
  minY: number;
  scale: number;
  isSelected: boolean;
  nodeTiers?: Map<string, "PRIMARY" | "EDGE_CASE">;
}> = ({ node, minX, minY, scale, isSelected, nodeTiers }) => {
  const nx = (node.posX - minX) * scale + MINIMAP_OFFSET_PX;
  const ny = (node.posY - minY) * scale + MINIMAP_OFFSET_PX;
  const nw = Math.max(NODE_CARD_WIDTH * scale, MIN_NODE_DOT_WIDTH);
  const nh = Math.max(NODE_CARD_HEIGHT * scale, MIN_NODE_DOT_HEIGHT);
  const role = resolveMinimapNodeRole(node, nodeTiers);
  const isDraft = node.status === "draft";

  return (
    <div
      data-testid={`minimap-dot-${node.id}`}
      data-node-color-role={role}
      data-draft={isDraft ? "true" : "false"}
      data-selected={isSelected ? "true" : "false"}
      style={{
        position: "absolute",
        left: `${nx}px`,
        top: `${ny}px`,
        width: `${nw}px`,
        height: `${nh}px`,
        backgroundColor: resolveMinimapNodeColor(role),
        border: isSelected ? "1.5px solid var(--action-primary)" : undefined,
        outline: isDraft ? "1px dashed var(--agent-accent)" : undefined,
        outlineOffset: isDraft ? "1px" : undefined,
        boxShadow: isSelected ? "0 0 0 1px var(--bg-surface)" : undefined,
        borderRadius: `${BORDER_RADIUS_DOT}px`,
        opacity: isSelected ? 1 : DOT_OPACITY,
        zIndex: isSelected ? SELECTED_DOT_Z_INDEX : 1,
      }}
    />
  );
};

const MinimapLens: React.FC<{
  viewX: number;
  viewY: number;
  viewW: number;
  viewH: number;
  width: number;
  height: number;
}> = ({ viewX, viewY, viewW, viewH, width, height }) => (
  <div
    style={{
      position: "absolute",
      left: `${Math.max(0, viewX)}px`,
      top: `${Math.max(0, viewY)}px`,
      width: `${Math.min(width - 2, viewW)}px`,
      height: `${Math.min(height - HEADER_OFFSET_Y, viewH)}px`,
      border: "1px solid var(--action-primary)",
      backgroundColor: "var(--minimap-lens-bg)",
      borderRadius: `${BORDER_RADIUS_DOT}px`,
    }}
  />
);

export const DagRadarMinimap: React.FC<DagRadarMinimapProps> = ({
  nodes,
  viewport,
  selectedNodeId,
  nodeTiers,
  width = DEFAULT_MINIMAP_WIDTH,
  height = DEFAULT_MINIMAP_HEIGHT,
}) => {
  const { t } = useTranslation();
  const { minX, minY, scale } = calculateGraphScale(nodes, width, height);

  const viewX = (-viewport.panX / viewport.zoom - minX) * scale + MINIMAP_OFFSET_PX;
  const viewY = (-viewport.panY / viewport.zoom - minY) * scale + MINIMAP_OFFSET_PX;
  const viewW = (VIEWPORT_DEFAULT_W / viewport.zoom) * scale;
  const viewH = (VIEWPORT_DEFAULT_H / viewport.zoom) * scale;

  return (
    <div
      className="dag-radar-minimap"
      role="region"
      aria-label={t("flow.radarMinimap", "Bản đồ tổng quan")}
      style={{
        position: "absolute",
        bottom: "16px",
        right: "60px",
        width: `${width}px`,
        height: `${height}px`,
        backgroundColor: "var(--cw-bg-surface)",
        border: "1px solid var(--cw-border-subtle)",
        borderRadius: `${BORDER_RADIUS_CONTAINER}px`,
        boxShadow: "var(--shadow-radar)",
        overflow: "hidden",
        zIndex: Z_INDEX_RADAR,
        pointerEvents: "none",
      }}
    >
      <MinimapHeader count={nodes.length} title={t("flow.radarTitle", "Bản đồ")} />
      <div style={{ position: "relative", width: "100%", height: "calc(100% - 24px)" }}>
        {nodes.map((node) => (
          <MinimapNodeDot key={node.id} node={node} minX={minX} minY={minY} scale={scale} isSelected={node.id === selectedNodeId} nodeTiers={nodeTiers} />
        ))}
        <MinimapLens viewX={viewX} viewY={viewY} viewW={viewW} viewH={viewH} width={width} height={height} />
      </div>
    </div>
  );
};
