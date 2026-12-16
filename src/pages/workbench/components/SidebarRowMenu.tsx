// @story 04.1
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";

export interface SidebarRowMenuItem {
  id: string;
  label: string;
  icon: string;
  tone?: "default" | "danger";
  testId?: string;
  onSelect: () => void;
}

export interface SidebarRowMenuProps {
  anchorPoint: { x: number; y: number } | null;
  items: SidebarRowMenuItem[];
  onClose: () => void;
}

const MENU_WIDTH_PX = 188;
const VIEWPORT_MARGIN_PX = 8;
const MENU_Z_INDEX = 10060;

export const SidebarRowMenu: React.FC<SidebarRowMenuProps> = ({ anchorPoint, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!anchorPoint) return;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const estH = Math.max(80, items.length * 30 + 10);
    const measuredH = menuRef.current?.offsetHeight || estH;
    const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(anchorPoint.x, vw - MENU_WIDTH_PX - VIEWPORT_MARGIN_PX));
    const top = Math.max(VIEWPORT_MARGIN_PX, Math.min(anchorPoint.y, vh - measuredH - VIEWPORT_MARGIN_PX));
    setPos({ left, top });
  }, [anchorPoint, items.length]);

  useEffect(() => {
    if (!anchorPoint) return undefined;
    const onPointerDown = (ev: MouseEvent) => {
      if (menuRef.current?.contains(ev.target as Node)) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchorPoint, onClose]);

  if (!anchorPoint || items.length === 0) return null;

  const menuNode = (
    <div
      ref={menuRef}
      role="menu"
      data-testid="sidebar-row-context-menu"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        width: `${MENU_WIDTH_PX}px`,
        padding: "4px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-elevated)",
        boxShadow: "var(--shadow-lg)",
        display: "flex",
        flexDirection: "column",
        gap: "2px",
        zIndex: MENU_Z_INDEX,
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-testid={item.testId}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            width: "100%",
            padding: "6px 8px",
            borderRadius: "var(--radius-xs)",
            border: "none",
            backgroundColor: "transparent",
            color: item.tone === "danger" ? "var(--state-danger)" : "var(--text-primary)",
            fontSize: "11.5px",
            fontWeight: 500,
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <BrandIcon name={item.icon} size={12} color="currentColor" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
        </button>
      ))}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(menuNode, document.body) : menuNode;
};
