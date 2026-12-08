// @story 17.5
// @implements AC-01, AC-03, AC-04 (Viewport-Clamped OKLCH Multi-Skin Switcher Portal & Prep Lab Drawer Host)
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import {
  CANONICAL_SURFACE_SKINS,
  SURFACE_SKIN_SWITCHER_WIDTH_PX,
  type SurfaceSkinCatalogEntry,
} from "../../lib/surface-skins-oklch";
import { PrepLabWorkspacePanel } from "./PrepLabWorkspacePanel";

const PORTAL_Z = 1200;
const ICON_SM = 12;
const STROKE_MONO = 1.85;
const FONT_SEMIBOLD = 600;
const POPOVER_MAX_WIDTH = 420;
const VIEWPORT_MARGIN_PX = 8;
const POPOVER_GAP_PX = 6;
const POPOVER_EST_HEIGHT = 170;

function computeClampedPopoverCoords(triggerEl: HTMLElement | null): { top: number; left: number; width: number } {
  if (typeof window === "undefined" || !triggerEl) return { top: 48, left: VIEWPORT_MARGIN_PX, width: POPOVER_MAX_WIDTH };
  const rect = triggerEl.getBoundingClientRect();
  const maxWidth = Math.min(POPOVER_MAX_WIDTH, window.innerWidth - VIEWPORT_MARGIN_PX * 2);
  const clampedLeft = Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.right - maxWidth, window.innerWidth - maxWidth - VIEWPORT_MARGIN_PX));
  const clampedTop = Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.bottom + POPOVER_GAP_PX, window.innerHeight - POPOVER_EST_HEIGHT));
  return { top: Math.round(clampedTop), left: Math.round(clampedLeft), width: Math.round(maxWidth) };
}

function usePortalPopoverDismiss(
  open: boolean,
  triggerRef: React.RefObject<HTMLDivElement | null>,
  portalRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    const onPointerDown = (ev: MouseEvent) => {
      if (!(ev.target instanceof Node)) return;
      const inTrigger = Boolean(triggerRef.current?.contains(ev.target));
      const inPortal = Boolean(portalRef.current?.contains(ev.target));
      if (!inTrigger && !inPortal) onClose();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onPointerDown); };
  }, [open, triggerRef, portalRef, onClose]);
}

const SurfaceSkinPopoverPortal: React.FC<{
  anchorRef: React.RefObject<HTMLDivElement | null>;
  portalRef: React.RefObject<HTMLDivElement | null>;
  activeSkinId: string;
  onSelectSkin: (skin: SurfaceSkinCatalogEntry) => void;
  onClosePopover: () => void;
  onOpenPrepLab: () => void;
}> = ({ anchorRef, portalRef, activeSkinId, onSelectSkin, onClosePopover, onOpenPrepLab }) => {
  const { t } = useTranslation();
  const coords = computeClampedPopoverCoords(anchorRef.current);
  const content = (
    <div
      ref={portalRef}
      role="dialog"
      aria-label={t("stageSkin.switcherLabel", "Chọn chất liệu bề mặt OKLCH")}
      data-testid="surface-skin-menu-popover"
      style={{ position: "fixed", top: `${coords.top}px`, left: `${coords.left}px`, width: `${coords.width}px`, zIndex: PORTAL_Z, padding: "8px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", color: "var(--text-primary)", boxShadow: "var(--shadow-lg)", boxSizing: "border-box" }}
    >
      <div role="radiogroup" aria-label={t("stageSkin.switcherLabel", "Chọn chất liệu bề mặt OKLCH")} style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(64px, 1fr))", gap: "4px" }}>
        {CANONICAL_SURFACE_SKINS.map((skin) => {
          const isActive = activeSkinId === skin.id;
          const label = t(skin.labelKey, skin.defaultLabel);
          return (
            <button
              key={skin.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              aria-label={label}
              title={label}
              data-testid={`surface-skin-chip-${skin.id}`}
              onClick={() => { onSelectSkin(skin); onClosePopover(); }}
              style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, height: "26px", padding: "0 6px", borderRadius: "var(--radius-xs)", border: isActive ? "1px solid var(--action-primary)" : "1px solid var(--border-subtle)", backgroundColor: isActive ? "var(--bg-selected)" : "var(--bg-workspace)", color: isActive ? "var(--action-primary)" : "var(--text-primary)", fontSize: "10.5px", fontWeight: FONT_SEMIBOLD, cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
            >
              <span aria-hidden="true" style={{ width: "9px", height: "9px", borderRadius: "var(--radius-pill)", backgroundColor: skin.swatchOklch, border: "1px solid var(--border-default)", flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "6px", borderTop: "1px solid var(--border-subtle)", paddingTop: "6px" }}>
        <button type="button" data-testid="popover-open-prep-lab-btn" onClick={() => { onClosePopover(); onOpenPrepLab(); }} style={{ display: "inline-flex", alignItems: "center", gap: "4px", height: "26px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "11px", fontWeight: FONT_SEMIBOLD, cursor: "pointer" }}>
          <BrandIcon name="layers" size={ICON_SM} strokeWidth={STROKE_MONO} color="currentColor" />
          <span>{t("prepLab.openButton", "Prep Lab")}</span>
        </button>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};

export interface WorkbenchPrepLabStripControlsProps {
  activeSkinId: string;
  onSelectSkin: (skin: SurfaceSkinCatalogEntry) => void;
  onOpenPrepLab: () => void;
}

/** Compact trigger pair on the workbench toolbar for 8-skin switching & Prep Lab drawer. */
export const WorkbenchPrepLabStripControls: React.FC<WorkbenchPrepLabStripControlsProps> = ({
  activeSkinId, onSelectSkin, onOpenPrepLab,
}) => {
  const { t } = useTranslation();
  const [skinMenuOpen, setSkinMenuOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);
  usePortalPopoverDismiss(skinMenuOpen, hostRef, portalRef, () => setSkinMenuOpen(false));
  const currentSkin = CANONICAL_SURFACE_SKINS.find((s) => s.id === activeSkinId) ?? CANONICAL_SURFACE_SKINS[0];

  return (
    <div ref={hostRef} data-testid="stage-multi-skin-switcher" style={{ display: "inline-flex", alignItems: "center", gap: "4px", position: "relative" }}>
      <button type="button" className="sp-chip-btn" data-testid="surface-skin-menu-trigger" aria-haspopup="dialog" aria-expanded={skinMenuOpen} onClick={() => setSkinMenuOpen((prev) => !prev)} style={{ whiteSpace: "nowrap" }}>
        <span aria-hidden="true" style={{ width: "8px", height: "8px", borderRadius: "var(--radius-pill)", backgroundColor: currentSkin.swatchOklch, border: "1px solid var(--border-default)" }} />
        <span>{t(currentSkin.labelKey, currentSkin.defaultLabel)}</span>
      </button>
      <button type="button" className="sp-chip-btn" data-testid="open-prep-lab-btn" onClick={onOpenPrepLab} style={{ whiteSpace: "nowrap" }}>
        <BrandIcon name="layers" size={ICON_SM} strokeWidth={STROKE_MONO} color="currentColor" />
        <span>{t("prepLab.openButton", "Prep Lab")}</span>
      </button>
      {skinMenuOpen && (
        <SurfaceSkinPopoverPortal anchorRef={hostRef} portalRef={portalRef} activeSkinId={activeSkinId} onSelectSkin={onSelectSkin} onClosePopover={() => setSkinMenuOpen(false)} onOpenPrepLab={onOpenPrepLab} />
      )}
    </div>
  );
};

export interface WorkbenchPrepLabHostProps {
  isOpen: boolean;
  projectId: string;
  capsuleId?: string;
  activeSkinId: string;
  onClose: () => void;
  onExportedSnippet?: (snippet: string) => void;
  onSyncSubChatToMain?: (summaryText: string) => void;
}

/** Hosts the Prep Lab workspace drawer synced with the active OKLCH surface skin. */
export const WorkbenchPrepLabHost: React.FC<WorkbenchPrepLabHostProps> = (props) => (
  <PrepLabWorkspacePanel {...props} />
);
