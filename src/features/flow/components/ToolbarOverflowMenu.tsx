// @story 04.1, 04.5, 05.1, 05.3
// @implements AC-01, AC-03 (Toolbar Overflow Edit Actions Portal Dropdown)
import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ExportInitialSection } from "../../snapshots/components/ExportBundleModal";
import {
  COMPACT_CHECK_PX,
  COMPACT_ICON_PX,
  DISABLED_CONTROL_OPACITY,
  MENU_ITEM_STYLE,
  MENU_PANEL_STYLE,
  TOOLBAR_ICON_BTN_BASE,
  TOOLBAR_ICON_STROKE,
  measureAnchorCoords,
  type DropdownCoords,
} from "./toolbarPortalStyles";
import { usePortalMenuDismiss } from "./toolbarPortalPrimitives";

const MORE_ICON_PX = 13;

export interface OverflowActionsProps {
  isInlineCodeOpen?: boolean;
  dirtyBuffer?: boolean;
  isSampleDataOpen?: boolean;
  isLiveCompareSplit?: boolean;
  isComparingOriginal?: boolean;
  isReducedMotionEmulated?: boolean;
  snapshotsCount?: number;
  isReadOnly?: boolean;
  onToggleInlineCode?: () => void;
  onToggleSampleData?: () => void;
  onToggleLiveCompare?: () => void;
  onToggleReducedMotion?: () => void;
  onOpenVersionHistory?: () => void;
  onOpenExportSection?: (section: ExportInitialSection) => void;
  onOpenBlueprint?: () => void;
  hasActiveCapsule?: boolean;
  slideCsvMenuNode?: React.ReactNode;
}

const OverflowMenuRow: React.FC<{
  testId: string;
  icon: React.ComponentProps<typeof BrandIcon>["name"];
  label: string;
  disabled?: boolean;
  active?: boolean;
  accentText?: boolean;
  trailing?: React.ReactNode;
  onClick: () => void;
}> = ({ testId, icon, label, disabled, active, accentText, trailing, onClick }) => (
  <button
    type="button"
    role="menuitem"
    disabled={disabled}
    data-testid={testId}
    onClick={onClick}
    style={{
      ...MENU_ITEM_STYLE,
      opacity: disabled ? DISABLED_CONTROL_OPACITY : 1,
      backgroundColor: active ? "var(--bg-selected)" : "transparent",
      color: accentText ? "var(--action-primary)" : "var(--text-primary)",
    }}
  >
    <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
      <BrandIcon name={icon} size={COMPACT_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
      <span>{label}</span>
    </span>
    {trailing}
  </button>
);

const OverflowEditItems: React.FC<OverflowActionsProps & { onClose: () => void }> = (p) => {
  const { t } = useTranslation();
  const compareActive = Boolean(p.isLiveCompareSplit || p.isComparingOriginal);
  return (
    <>
      {p.onToggleInlineCode && (
        <OverflowMenuRow
          testId="overflow-edit-html-btn" icon="code" label={t("canvas.viewHtmlLabel", "Xem HTML")}
          disabled={p.isReadOnly} active={p.isInlineCodeOpen}
          trailing={p.dirtyBuffer ? <span style={{ width: "6px", height: "6px", borderRadius: "50%", backgroundColor: "var(--agent-accent)" }} /> : undefined}
          onClick={() => { p.onClose(); p.onToggleInlineCode?.(); }}
        />
      )}
      {p.onToggleLiveCompare && (
        <OverflowMenuRow
          testId="overflow-live-compare-btn" icon="layers" label={t("canvas.liveCompareOverflowLabel", "So sánh bản gốc (Space)")}
          disabled={p.isReadOnly} active={compareActive} accentText={compareActive}
          trailing={compareActive ? <BrandIcon name="check" size={COMPACT_CHECK_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" /> : undefined}
          onClick={() => { p.onClose(); p.onToggleLiveCompare?.(); }}
        />
      )}
      {p.onToggleReducedMotion && (
        <OverflowMenuRow
          testId="overflow-reduced-motion-btn" icon="eye" label={t("editPlane.fx.reducedMotionToggle", "Giả lập giảm chuyển động (A11y)")}
          disabled={p.isReadOnly} active={p.isReducedMotionEmulated} accentText={p.isReducedMotionEmulated}
          trailing={p.isReducedMotionEmulated ? <BrandIcon name="check" size={COMPACT_CHECK_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" /> : undefined}
          onClick={() => { p.onClose(); p.onToggleReducedMotion?.(); }}
        />
      )}
      {p.onToggleSampleData && (
        <OverflowMenuRow
          testId="overflow-sample-data-btn" icon="database" label={t("canvas.sampleDataLabel", "Dữ liệu mẫu")}
          disabled={p.isReadOnly} active={p.isSampleDataOpen}
          onClick={() => { p.onClose(); p.onToggleSampleData?.(); }}
        />
      )}
      {p.onOpenVersionHistory && (
        <OverflowMenuRow
          testId="overflow-version-history-btn" icon="history" label={t("snapshots.historyTitle", "Lịch sử Phiên bản")}
          trailing={typeof p.snapshotsCount === "number" && p.snapshotsCount > 0 ? <span style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{p.snapshotsCount}</span> : undefined}
          onClick={() => { p.onClose(); p.onOpenVersionHistory?.(); }}
        />
      )}
      {p.onOpenBlueprint && p.hasActiveCapsule !== false && (
        <OverflowMenuRow
          testId="overflow-open-blueprint-btn" icon="file-text" label={t("canvas.openBlueprintLabel", "Xem kịch bản (Blueprint)")}
          onClick={() => { p.onClose(); p.onOpenBlueprint?.(); }}
        />
      )}
      {p.slideCsvMenuNode && <div role="none" onClick={p.onClose}>{p.slideCsvMenuNode}</div>}
      {p.onOpenExportSection && (
        <>
          <div role="separator" style={{ height: "1px", backgroundColor: "var(--border-subtle)", margin: "2px 4px" }} />
          <OverflowMenuRow testId="overflow-export-zip" icon="zip" label={t("snapshots.downloadZipBtn", "Tải ZIP Full Repo")} onClick={() => { p.onClose(); p.onOpenExportSection?.("zip"); }} />
          <OverflowMenuRow testId="overflow-export-github" icon="handoff" label={t("snapshots.pushGithubPrMenu", "Đẩy GitHub PR")} onClick={() => { p.onClose(); p.onOpenExportSection?.("github-pr"); }} />
          <OverflowMenuRow testId="overflow-export-ide" icon="terminal" label={t("snapshots.ideHandoffTitle", "Mở trong IDE")} onClick={() => { p.onClose(); p.onOpenExportSection?.("ide-handoff"); }} />
        </>
      )}
    </>
  );
};

export const OverflowActionsDropdown: React.FC<OverflowActionsProps> = (p) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords>({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  usePortalMenuDismiss(open, anchorRef, menuRef, () => setOpen(false));
  const openMenu = () => { setCoords(measureAnchorCoords(anchorRef.current)); setOpen(true); };
  const label = t("canvas.moreActionsTooltip", "Thêm tác vụ (Xem HTML, So sánh, Dữ liệu mẫu, Lịch sử)");
  return (
    <>
      <button
        ref={anchorRef} type="button" data-testid="toolbar-more-actions-btn" aria-haspopup="menu" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())} title={label} aria-label={label}
        style={{ ...TOOLBAR_ICON_BTN_BASE, width: "26px", backgroundColor: open ? "var(--bg-selected)" : "var(--bg-workspace)", border: "1px solid var(--border-default)", color: "var(--text-primary)" }}
      >
        <BrandIcon name="more-horizontal" size={MORE_ICON_PX} strokeWidth={TOOLBAR_ICON_STROKE} color="currentColor" />
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div ref={menuRef} role="menu" data-testid="toolbar-more-actions-menu" style={{ ...MENU_PANEL_STYLE, top: `${coords.top}px`, left: `${coords.left}px` }}>
          <OverflowEditItems {...p} onClose={() => setOpen(false)} />
        </div>,
        document.body
      )}
    </>
  );
};
