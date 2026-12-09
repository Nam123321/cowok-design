// @story 04.1, 04.5, 05.1, 05.3, 06.1
// @implements AC-01, AC-02, AC-03, AC-06 (Live 3D Split Pill Control & Portal Actions Menu)
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  COMPACT_CHEVRON_PX,
  COMPACT_ICON_PX,
  MENU_ITEM_STYLE,
  MENU_PANEL_STYLE,
  measureAnchorCoords,
  TOOLBAR_BTN_BASE,
  TOOLBAR_ICON_BTN_BASE,
  usePortalMenuDismiss,
  type DropdownCoords,
} from "./HtmlPreviewToolbarControls";

const ICON_SIZE_SM = 12;
const ICON_STROKE = 1.85;
const WEIGHT_SEMIBOLD = 600;

export interface Live3dControlsConfig {
  has3dFx: boolean;
  isActive: boolean;
  isStarting?: boolean;
  inspectMode?: boolean;
  showUrlBar?: boolean;
  verifying?: boolean;
  hasExternalUrlHandler?: boolean;
  previewUrl?: string;
  onToggleLive3d: () => void;
  onToggleInspect?: () => void;
  onToggleUrlBar?: () => void;
  onVerifyChrome?: () => void;
  onOpenBrowser?: () => void;
  onBackTo2d?: () => void;
}

const Live3dMenuActionItem: React.FC<{
  testId: string;
  icon: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}> = ({ testId, icon, label, disabled, onSelect }) => (
  <button type="button" role="menuitem" disabled={disabled} data-testid={testId} onClick={onSelect} style={MENU_ITEM_STYLE}>
    <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
      <BrandIcon name={icon} size={COMPACT_ICON_PX} strokeWidth={ICON_STROKE} color="currentColor" />
      <span>{label}</span>
    </span>
  </button>
);

const Live3dActionsMenuPortal: React.FC<{
  menuRef: React.RefObject<HTMLDivElement | null>;
  coords: DropdownCoords;
  controls: Live3dControlsConfig;
  onClose: () => void;
}> = ({ menuRef, coords, controls, onClose }) => {
  const { t } = useTranslation();
  const runAndClose = (fn?: () => void) => () => { onClose(); fn?.(); };
  return createPortal(
    <div ref={menuRef} role="menu" data-testid="live-3d-actions-menu" style={{ ...MENU_PANEL_STYLE, top: `${coords.top}px`, left: `${coords.left}px` }}>
      {controls.hasExternalUrlHandler && controls.onToggleUrlBar && (
        <Live3dMenuActionItem testId="live-3d-link-localhost-btn" icon="link" label={t("canvas.live3d.linkLocalhostBtn", "Gắn Localhost")} onSelect={runAndClose(controls.onToggleUrlBar)} />
      )}
      {controls.onVerifyChrome && (
        <Live3dMenuActionItem testId="live-3d-verify-chrome-btn" icon="shield-check" disabled={controls.verifying} label={controls.verifying ? t("canvas.live3d.verifying", "Đang kiểm tra...") : t("canvas.live3d.verifyBtn", "Kiểm tra Chrome")} onSelect={runAndClose(controls.onVerifyChrome)} />
      )}
      {controls.onOpenBrowser && (
        <Live3dMenuActionItem testId="live-3d-open-browser-btn" icon="external-link" disabled={!controls.previewUrl} label={t("canvas.live3d.openBrowserBtn", "Mở trình duyệt")} onSelect={runAndClose(controls.onOpenBrowser)} />
      )}
      {controls.isActive && controls.onBackTo2d && (
        <>
          <div style={{ height: "1px", backgroundColor: "var(--border-subtle)", margin: "2px 4px" }} />
          <Live3dMenuActionItem testId="live-3d-back-to-2d-btn" icon="arrow-left" label={t("canvas.live3d.backTo2dBtn", "Về khung 2D")} onSelect={runAndClose(controls.onBackTo2d)} />
        </>
      )}
    </div>,
    document.body
  );
};

export const Live3dSplitPillControl: React.FC<{
  controls: Live3dControlsConfig;
  isCompactLabels?: boolean;
}> = ({ controls, isCompactLabels }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords>({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  usePortalMenuDismiss(open, anchorRef, menuRef, () => setOpen(false));
  if (!controls.has3dFx && !controls.isActive) return null;

  const badgeLabel = controls.isActive ? t("canvas.live3d.liveBadge", "3D Live") : t("canvas.live3d.previewBtn", "Xem 3D Live");
  const displayLabel = isCompactLabels ? "3D" : badgeLabel;

  return (
    <div style={{ display: "inline-flex", alignItems: "center", borderRadius: "var(--radius-xs)", border: `1px solid ${controls.isActive ? "var(--action-primary)" : "var(--border-default)"}`, backgroundColor: controls.isActive ? "var(--bg-selected)" : "var(--bg-workspace)", overflow: "hidden", flexShrink: 0 }}>
      <button
        type="button" data-testid="toggle-live-3d-preview-btn" aria-pressed={controls.isActive} disabled={controls.isStarting}
        onClick={controls.onToggleLive3d} aria-label={badgeLabel} title={badgeLabel}
        style={{ ...TOOLBAR_BTN_BASE, height: "24px", padding: isCompactLabels ? "0 5px" : TOOLBAR_BTN_BASE.padding, borderRadius: 0, backgroundColor: "transparent", color: controls.isActive ? "var(--action-primary)" : "var(--text-primary)", fontWeight: WEIGHT_SEMIBOLD }}
      >
        <BrandIcon name="box" size={ICON_SIZE_SM} strokeWidth={ICON_STROKE} color="currentColor" />
        <span>{displayLabel}</span>
      </button>
      {controls.isActive && (
        <button
          ref={anchorRef} type="button" data-testid="live-3d-menu-btn" aria-haspopup="menu" aria-expanded={open}
          aria-label={t("canvas.live3d.actionsMenuAria", "Tùy chọn 3D Live")}
          onClick={() => { setCoords(measureAnchorCoords(anchorRef.current)); setOpen((v) => !v); }}
          style={{ ...TOOLBAR_ICON_BTN_BASE, width: "18px", height: "24px", borderRadius: 0, borderLeft: "1px solid var(--border-subtle)", backgroundColor: "transparent", color: "var(--action-primary)" }}
        >
          <BrandIcon name="chevron-down" size={COMPACT_CHEVRON_PX} strokeWidth={ICON_STROKE} color="currentColor" />
        </button>
      )}
      {controls.isActive && open && typeof document !== "undefined" && (
        <Live3dActionsMenuPortal menuRef={menuRef} coords={coords} controls={controls} onClose={() => setOpen(false)} />
      )}
    </div>
  );
};
