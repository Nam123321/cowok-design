// cowok-design — Canonical Right Vertical Dock (DESIGN.md v4.3-OS & Section 12.4 v5.4 True 2D DAG)
// @story-04.1
// @implements AC-5 @implements AC-8
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DagEdgeStyle } from "../utils/dag-edge-path";

export interface DagRightVerticalDockProps {
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  isDraftDirty?: boolean;
  orphanCount?: number;
  isMinimapOpen: boolean;
  isReadOnly?: boolean;
  edgeStyle?: DagEdgeStyle;
  onChangeEdgeStyle?: (style: DagEdgeStyle) => void;
  onAddNode: () => void;
  onAutoLayout?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeployDraft?: () => void;
  onDiscardDraft?: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitView: () => void;
  onToggleMinimap: () => void;
  isSearchOpen?: boolean;
  onToggleSearch?: () => void;
}

const DOCK_Z_INDEX = 20;
const FONT_WEIGHT_SEMIBOLD = 600;
const BUTTON_OPACITY_DISABLED = 0.4;
const BUTTON_OPACITY_ENABLED = 1;

const DOCK_CONTAINER_STYLE: React.CSSProperties = {
  position: "absolute",
  right: "12px",
  top: "12px",
  display: "flex",
  flexDirection: "column",
  gap: "3px",
  padding: "5px 4px",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-md)",
  zIndex: DOCK_Z_INDEX,
};

export const DockDivider: React.FC = () => (
  <div style={{ height: "1px", backgroundColor: "var(--border-default)", margin: "2px 0" }} />
);

interface DockButtonProps {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  ariaLabel: string;
  testId?: string;
  children: React.ReactNode;
  fontSize?: string;
  fontWeight?: number;
  active?: boolean;
  primary?: boolean;
}

function resolveDockButtonColors(primary: boolean, active: boolean): { background: string; color: string } {
  if (primary) return { background: "var(--action-primary)", color: "var(--action-primary-fg)" };
  if (active) return { background: "var(--bg-selected)", color: "var(--human-accent)" };
  return { background: "transparent", color: "var(--text-primary)" };
}

export const DockButton: React.FC<DockButtonProps> = ({
  onClick,
  disabled = false,
  title,
  ariaLabel,
  testId,
  children,
  fontSize = "14px",
  fontWeight,
  active = false,
  primary = false,
}) => {
  const { background, color } = resolveDockButtonColors(primary, active);
  return (
    <button
      type="button"
      className="dag-dock-btn"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      style={{
        position: "relative",
        width: "28px",
        height: "28px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: "none",
        background,
        cursor: disabled ? "not-allowed" : "pointer",
        borderRadius: "var(--radius-xs)",
        opacity: disabled ? BUTTON_OPACITY_DISABLED : BUTTON_OPACITY_ENABLED,
        color,
        fontWeight: fontWeight ?? "normal",
        fontSize,
        transition: "all var(--duration-fast) var(--ease-standard)",
      }}
    >
      {children}
    </button>
  );
};

export const DockZoomLabel: React.FC<{ zoomPercentage: number; onResetZoom: () => void }> = ({
  zoomPercentage,
  onResetZoom,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatter();
  const resetTitle = t("canvas.resetZoomTitle", "Reset 100% (⌘0)");
  const resetAria = t("canvas.resetZoomAria", "Reset 100%");
  return (
    <button
      type="button"
      className="dag-dock-btn dag-dock-zoom-label tabular-nums"
      onClick={onResetZoom}
      title={resetTitle}
      aria-label={resetAria}
      style={{
        width: "28px",
        height: "22px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: "1px solid var(--border-default)",
        background: "var(--bg-subtle)",
        cursor: "pointer",
        borderRadius: "3px",
        color: "var(--text-secondary)",
        fontSize: "9px",
        fontWeight: FONT_WEIGHT_SEMIBOLD,
        fontFamily: "var(--font-mono)",
        padding: "0 2px",
      }}
    >
      {formatNumber(zoomPercentage)}%
    </button>
  );
};

const DOCK_ICON_SIZE = 13;
const DOCK_ICON_SIZE_LG = 14;
const NOOP_DOCK = () => {};

const DIRTY_DOT_SIZE_PX = 6;
const DIRTY_DOT_OFFSET_PX = 3;

export const DockHistoryControls: React.FC<{
  canUndo: boolean;
  canRedo: boolean;
  isDraftDirty?: boolean;
  orphanCount?: number;
  isReadOnly?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDeployDraft?: () => void;
  onDiscardDraft?: () => void;
}> = ({ canUndo, canRedo, isDraftDirty = false, orphanCount = 0, isReadOnly = false, onUndo, onRedo, onDeployDraft, onDiscardDraft }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const saveDisabled = !isDraftDirty || isReadOnly || !onDeployDraft;
  const saveTitle = isDraftDirty && orphanCount > 0
    ? `${t("flow.saveDagDraft", "Lưu thay đổi DAG")} (${formatNumber(orphanCount)} ${t("flow.isolatedScreenCountHint", "màn hình chưa nối luồng")})`
    : t("flow.saveDagDraft", "Lưu thay đổi DAG");
  return (
    <>
      <DockButton onClick={onUndo} disabled={!canUndo} title={t("canvas.undoTitle", "Hoàn tác (⌘Z)")} ariaLabel={t("canvas.undo", "Hoàn tác")}>
        <BrandIcon name="undo" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      <DockButton onClick={onRedo} disabled={!canRedo} title={t("canvas.redoTitle", "Làm lại (⇧⌘Z)")} ariaLabel={t("canvas.redo", "Làm lại")}>
        <BrandIcon name="redo" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      {onDeployDraft && (
        <DockButton testId="dag-dock-save-btn" onClick={onDeployDraft} disabled={saveDisabled} primary={isDraftDirty && !isReadOnly} title={saveTitle} ariaLabel={t("flow.saveDagDraft", "Lưu thay đổi DAG")}>
          <BrandIcon name="save" size={DOCK_ICON_SIZE} color="currentColor" />
          {isDraftDirty && !isReadOnly && (
            <span aria-hidden="true" style={{ position: "absolute", top: `${DIRTY_DOT_OFFSET_PX}px`, right: `${DIRTY_DOT_OFFSET_PX}px`, width: `${DIRTY_DOT_SIZE_PX}px`, height: `${DIRTY_DOT_SIZE_PX}px`, borderRadius: "var(--radius-pill)", backgroundColor: "var(--agent-accent)" }} />
          )}
        </DockButton>
      )}
      {isDraftDirty && !isReadOnly && onDiscardDraft && (
        <DockButton testId="dag-dock-discard-btn" onClick={onDiscardDraft} title={t("flow.discardDagDraft", "Hủy thay đổi nháp DAG")} ariaLabel={t("flow.discardDagDraft", "Hủy thay đổi nháp DAG")}>
          <BrandIcon name="close" size={DOCK_ICON_SIZE} color="currentColor" />
        </DockButton>
      )}
    </>
  );
};

export const DockZoomControls: React.FC<{
  zoomPercentage: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitView: () => void;
}> = ({ zoomPercentage, onZoomIn, onZoomOut, onResetZoom, onFitView }) => {
  const { t } = useTranslation();
  return (
    <>
      <DockButton onClick={onZoomIn} title={t("canvas.zoomInTitle", "Phóng to (⌘+)")} ariaLabel={t("canvas.zoomIn", "Phóng to")}>
        <BrandIcon name="zoom-in" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      <DockZoomLabel zoomPercentage={zoomPercentage} onResetZoom={onResetZoom} />
      <DockButton onClick={onZoomOut} title={t("canvas.zoomOutTitle", "Thu nhỏ (⌘-)")} ariaLabel={t("canvas.zoomOut", "Thu nhỏ")}>
        <BrandIcon name="zoom-out" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      <DockButton onClick={onFitView} title={t("canvas.fitViewTitle", "Căn vừa toàn đồ thị (Phím F)")} ariaLabel={t("canvas.fitView", "Căn vừa toàn đồ thị")}>
        <BrandIcon name="fit-view" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
    </>
  );
};

const EDGE_STYLE_OPTIONS: ReadonlyArray<{ id: DagEdgeStyle; key: string; fallback: string }> = [
  { id: "branching", key: "flow.edgeStyleBranching", fallback: "Đường thẳng phân nhánh" },
  { id: "chamfer45", key: "flow.edgeStyleChamfer45", fallback: "Vát góc 45°" },
  { id: "smooth", key: "flow.edgeStyleSmooth", fallback: "Đường cong mượt" },
];

const DockEdgeStyleControl: React.FC<{
  edgeStyle: DagEdgeStyle;
  onChangeEdgeStyle: (style: DagEdgeStyle) => void;
}> = ({ edgeStyle, onChangeEdgeStyle }) => {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const title = t("flow.edgeStyleTitle", "Kiểu đường nối dây");
  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <DockButton
        testId="dag-edge-style-btn"
        onClick={() => setMenuOpen((prev) => !prev)}
        title={title}
        ariaLabel={title}
        active={menuOpen}
      >
        <BrandIcon name="git-branch" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      {menuOpen && (
        <div
          role="menu"
          data-testid="dag-edge-style-menu"
          aria-label={title}
          style={{
            position: "absolute",
            right: "38px",
            bottom: 0,
            minWidth: "184px",
            padding: "4px",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-md)",
            boxShadow: "var(--shadow-md)",
            display: "flex",
            flexDirection: "column",
            gap: "2px",
            zIndex: DOCK_Z_INDEX + 2,
          }}
        >
          {EDGE_STYLE_OPTIONS.map((opt) => {
            const active = edgeStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                data-testid={`dag-edge-style-option-${opt.id}`}
                onClick={() => {
                  onChangeEdgeStyle(opt.id);
                  setMenuOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  padding: "6px 8px",
                  border: "none",
                  borderRadius: "var(--radius-xs)",
                  backgroundColor: active ? "var(--bg-selected)" : "transparent",
                  color: active ? "var(--action-primary)" : "var(--text-primary)",
                  fontSize: "11.5px",
                  fontWeight: active ? FONT_WEIGHT_SEMIBOLD : 500,
                  cursor: "pointer",
                  textAlign: "left",
                  fontFamily: "var(--font-sans)",
                }}
              >
                <span>{t(opt.key, opt.fallback)}</span>
                {active && <BrandIcon name="check" size={12} color="var(--action-primary)" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const DagRightVerticalDock: React.FC<DagRightVerticalDockProps> = (p) => {
  const { t } = useTranslation();
  const { zoom, canUndo, canRedo, isDraftDirty = false, orphanCount = 0, isMinimapOpen, isReadOnly = false } = p;
  const zoomPercentage = Math.round(zoom * 100);
  const addLabel = t("flow.addNodeButton", "Thêm Node mới");
  return (
    <aside className="dag-right-vertical-dock" aria-label={t("flow.dagDockAria", "Thanh công cụ đồ thị 2D")} style={DOCK_CONTAINER_STYLE}>
      <DockButton testId="dag-dock-add-node-btn" onClick={p.onAddNode} disabled={isReadOnly} title={addLabel} ariaLabel={addLabel} fontWeight={FONT_WEIGHT_SEMIBOLD}>
        <BrandIcon name="plus" size={DOCK_ICON_SIZE_LG} color="currentColor" />
      </DockButton>
      {p.onToggleSearch && (
        <DockButton
          testId="dag-dock-search-btn"
          onClick={p.onToggleSearch}
          active={Boolean(p.isSearchOpen)}
          title={t("flow.searchNodeTitle", "Tìm màn hình / node (liên portal)")}
          ariaLabel={t("flow.searchNodeTitle", "Tìm màn hình / node (liên portal)")}
        >
          <BrandIcon name="search" size={DOCK_ICON_SIZE} color="currentColor" />
        </DockButton>
      )}
      {p.onAutoLayout && (
        <DockButton onClick={p.onAutoLayout} title={t("flow.autoLayoutTitle", "Tự động sắp xếp bố cục (Auto-Layout)")} ariaLabel={t("flow.autoLayout", "Tự động sắp xếp bố cục")}>
          <BrandIcon name="layout" size={DOCK_ICON_SIZE} color="currentColor" />
        </DockButton>
      )}
      <DockDivider />
      <DockHistoryControls
        canUndo={canUndo && !isReadOnly}
        canRedo={canRedo && !isReadOnly}
        isDraftDirty={isDraftDirty}
        orphanCount={orphanCount}
        isReadOnly={isReadOnly}
        onUndo={isReadOnly ? NOOP_DOCK : p.onUndo}
        onRedo={isReadOnly ? NOOP_DOCK : p.onRedo}
        onDeployDraft={isReadOnly ? undefined : p.onDeployDraft}
        onDiscardDraft={isReadOnly ? undefined : p.onDiscardDraft}
      />
      <DockDivider />
      <DockZoomControls zoomPercentage={zoomPercentage} onZoomIn={p.onZoomIn} onZoomOut={p.onZoomOut} onResetZoom={p.onResetZoom} onFitView={p.onFitView} />
      <DockDivider />
      <DockButton onClick={p.onToggleMinimap} title={t("flow.toggleMinimapTitle", "Bật/Tắt 2D Radar Minimap (Phím M)")} ariaLabel={t("flow.toggleMinimap", "Bật/Tắt Minimap")} active={isMinimapOpen}>
        <BrandIcon name="map" size={DOCK_ICON_SIZE} color="currentColor" />
      </DockButton>
      {p.onChangeEdgeStyle && (
        <DockEdgeStyleControl edgeStyle={p.edgeStyle ?? "branching"} onChangeEdgeStyle={p.onChangeEdgeStyle} />
      )}
    </aside>
  );
};
