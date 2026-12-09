// @story 04.1, 04.5, 05.1, 05.3
// @implements AC-01, AC-03 (Shared Toolbar Portal Styles & Anchor Measurement)
import type React from "react";

export const NARROW_TOOLBAR_BREAKPOINT_PX = 460;
export const NARROW_UTILITY_FLOW_BREAKPOINT_PX = 480;
export const NARROW_UTILITY_SLIDE_BREAKPOINT_PX = 540;
export const PORTAL_Z_INDEX = 9999;
export const DISABLED_CONTROL_OPACITY = 0.45;
export const COMPACT_ICON_PX = 12;
export const COMPACT_CHECK_PX = 11;
export const WEIGHT_MEDIUM = 500;
export const WEIGHT_SEMIBOLD = 600;
export const COMPACT_CHEVRON_PX = 10;
export const TOOLBAR_ICON_STROKE = 1.85;

const DROPDOWN_OFFSET_PX = 4;
const FALLBACK_TOP_PX = 48;
const FALLBACK_LEFT_PX = 200;
const FALLBACK_COORDS: DropdownCoords = { top: FALLBACK_TOP_PX, left: FALLBACK_LEFT_PX };
const VIEWPORT_EDGE_PAD_PX = 8;
const MENU_MAX_RIGHT_OFFSET_PX = 220;

export const GROUP_WRAP_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  backgroundColor: "var(--bg-workspace)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-xs)",
  padding: "2px",
  gap: "2px",
  flexWrap: "nowrap",
};

export const TOOLBAR_BTN_BASE: React.CSSProperties = {
  height: "24px",
  padding: "0 6px",
  border: "none",
  borderRadius: "4px",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  fontSize: "10.5px",
  whiteSpace: "nowrap",
  flexShrink: 0,
  transition: "all var(--duration-fast) var(--ease-standard)",
};

export const TOOLBAR_ICON_BTN_BASE: React.CSSProperties = {
  width: "24px",
  height: "24px",
  padding: 0,
  border: "none",
  borderRadius: "4px",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  position: "relative",
  flexShrink: 0,
  transition: "all var(--duration-fast) var(--ease-standard)",
};

export const MENU_PANEL_STYLE: React.CSSProperties = {
  position: "fixed",
  minWidth: "200px",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-sm)",
  boxShadow: "var(--shadow-lg)",
  padding: "4px",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  zIndex: PORTAL_Z_INDEX,
};

export const MENU_ITEM_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "6px 9px",
  border: "none",
  borderRadius: "4px",
  backgroundColor: "transparent",
  color: "var(--text-primary)",
  fontSize: "11.5px",
  fontWeight: WEIGHT_MEDIUM,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  cursor: "pointer",
  textAlign: "left",
};

export interface DropdownCoords {
  top: number;
  left: number;
}

export function measureAnchorCoords(el: HTMLElement | null): DropdownCoords {
  if (!el) return FALLBACK_COORDS;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.bottom + DROPDOWN_OFFSET_PX,
    left: Math.max(VIEWPORT_EDGE_PAD_PX, Math.min(rect.left, window.innerWidth - MENU_MAX_RIGHT_OFFSET_PX)),
  };
}
