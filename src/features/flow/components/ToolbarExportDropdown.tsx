// @story 04.1, 04.5, 05.1, 05.3
// @implements AC-01, AC-03 (Toolbar Export Action Portal Dropdown)
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import {
  COMPACT_CHEVRON_PX,
  COMPACT_ICON_PX,
  MENU_ITEM_STYLE,
  MENU_PANEL_STYLE,
  TOOLBAR_BTN_BASE,
  TOOLBAR_ICON_STROKE,
  WEIGHT_MEDIUM,
  measureAnchorCoords,
  type DropdownCoords,
} from "./toolbarPortalStyles";
import { usePortalMenuDismiss } from "./toolbarPortalPrimitives";

const ExportMenuItemsList: React.FC<{
  testIdPrefix: string;
  onSelect: (sec: ExportInitialSection) => void;
}> = ({ testIdPrefix, onSelect }) => {
  const { t } = useTranslation();
  return (
    <>
      <button type="button" role="menuitem" data-testid={`${testIdPrefix}-zip`} title={t("snapshots.downloadZipTooltip", "Đóng gói toàn bộ dự án sạch không chứa secret thành tệp ZIP")} style={MENU_ITEM_STYLE} onClick={() => onSelect("zip")}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="zip" size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
          <span>{t("snapshots.downloadZipBtn", "Tải ZIP Full Repo")}</span>
        </span>
      </button>
      <button type="button" role="menuitem" data-testid={`${testIdPrefix}-github`} title={t("snapshots.pushGithubPrTooltip", "Tạo nhánh và đẩy Pull Request lên GitHub repository")} style={MENU_ITEM_STYLE} onClick={() => onSelect("github-pr")}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="handoff" size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
          <span>{t("snapshots.pushGithubPrMenu", "Đẩy GitHub PR")}</span>
        </span>
      </button>
      <button type="button" role="menuitem" data-testid={`${testIdPrefix}-ide`} title={t("snapshots.openIdeTooltip", "Tạo manifest bàn giao 1-Click và mở trong Cursor / VS Code / Antigravity")} style={MENU_ITEM_STYLE} onClick={() => onSelect("ide-handoff")}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="terminal" size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
          <span>{t("snapshots.ideHandoffTitle", "Mở trong IDE")}</span>
        </span>
      </button>
    </>
  );
};

export const ExportActionDropdown: React.FC<{
  onOpenExportSection?: (section: ExportInitialSection) => void;
}> = ({ onOpenExportSection }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords>({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  usePortalMenuDismiss(open, anchorRef, menuRef, () => setOpen(false));
  if (!onOpenExportSection) return null;
  const pick = (sec: ExportInitialSection) => { setOpen(false); onOpenExportSection(sec); };
  return (
    <>
      <button
        ref={anchorRef} type="button" data-testid="toolbar-export-btn" aria-haspopup="menu" aria-expanded={open}
        onClick={() => { setCoords(measureAnchorCoords(anchorRef.current)); setOpen((v) => !v); }}
        title={t("snapshots.exportMenuTooltip", "Xuất bản: Tải ZIP, Tạo GitHub PR hoặc Mở IDE")}
        style={{ ...TOOLBAR_BTN_BASE, backgroundColor: open ? "var(--bg-selected)" : "var(--bg-workspace)", border: "1px solid var(--border-default)", color: "var(--text-primary)", fontWeight: WEIGHT_MEDIUM }}
      >
        <BrandIcon name="upload" size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
        <span>{t("snapshots.exportShortLabel", "Export")}</span>
        <BrandIcon name="chevron-down" size={COMPACT_CHEVRON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div ref={menuRef} role="menu" data-testid="toolbar-export-menu" style={{ ...MENU_PANEL_STYLE, top: `${coords.top}px`, left: `${coords.left}px` }}>
          <ExportMenuItemsList testIdPrefix="toolbar-export" onSelect={pick} />
        </div>,
        document.body
      )}
    </>
  );
};
