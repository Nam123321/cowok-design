// @story 06.2, 17.2
// @implements AC-01, AC-03, AC-04, AC-05
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { CmsOverflowAlert } from "../hooks/useCmsSlideEditorController";
import type { SlideCopilotLeaseState } from "../hooks/useSlideCopilotController";
import type { BlockMutationOp } from "../utils/sandbox-bridge-protocol";
import type { CollectionFlowMode, ComponentArchetype, EditPlaneSurface } from "../../../lib/validations/material-vault";
import { FLOW_MODES, ICON_SM, ICON_STROKE_WIDTH, ICON_XS, MINI_BTN } from "./editPlaneShared";

const DISABLED_HEADER_OPACITY = 0.42;
const DISABLED_STRIP_OPACITY = 0.45;

const gatedStyle = (disabled: boolean): React.CSSProperties => ({
  ...MINI_BTN,
  opacity: disabled ? DISABLED_STRIP_OPACITY : 1,
  cursor: disabled ? "not-allowed" : "pointer",
});

const headerIconStyle = (enabled: boolean, active = false): React.CSSProperties => ({
  width: "28px", height: "28px", padding: 0, borderRadius: "var(--radius-xs)",
  border: active ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
  backgroundColor: active ? "var(--bg-selected)" : "var(--bg-workspace)",
  color: active ? "var(--action-primary)" : "var(--text-primary)",
  display: "inline-flex", alignItems: "center", justifyContent: "center",
  opacity: enabled ? 1 : DISABLED_HEADER_OPACITY, cursor: enabled ? "pointer" : "not-allowed",
});

export const PinnedEditPlaneHeader: React.FC<{
  structureLens: "userflow" | "slide-cms"; backButtonRef?: React.RefObject<HTMLButtonElement | null>; ffId: string;
  archetype: ComponentArchetype; hasElementChanges: boolean; hasPromotableChanges: boolean; promotableCount: number;
  isLocked: boolean; isReadOnly: boolean; onCloseDrawer: () => void; onToggleLock: () => void; onPromoteSpec: () => void; onQuickVariations: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const backLabel = p.structureLens === "slide-cms" ? t("presentation.cms.backToSlides", "Danh sách") : t("presentation.cms.backToUserflow", "Luồng");
  const lockOn = (p.hasElementChanges || p.isLocked) && !p.isReadOnly;
  const promoteOn = p.hasPromotableChanges && !p.isReadOnly;
  const qvOn = p.hasElementChanges && !p.isReadOnly;
  const lockTip = lockOn ? t(p.isLocked ? "editPlane.header.lockActiveTip" : "editPlane.header.lockReadyTip", "Khóa giữ nguyên các thay đổi bạn vừa chỉnh") : t("editPlane.header.lockDisabledTip", "Chưa có chỉnh sửa mới trên khối này. Hãy chỉnh màu, kiểu hoặc bố cục trước để bật khóa giữ nguyên");
  const promoteTip = promoteOn ? t("editPlane.header.promoteReadyTip", "Xem trước danh sách {{count}} thay đổi vừa chỉnh để chọn mục đồng bộ cho toàn dự án & bộ Spec chuẩn", { count: formatNumber(Math.max(1, p.promotableCount)) }) : t("editPlane.header.promoteDisabledTip", "Chưa có thay đổi thiết kế mới để đồng bộ. Hãy chỉnh màu, chữ, khung hoặc hiệu ứng trước");
  const qvTip = qvOn ? t("editPlane.header.qvReadyTip", "Nhờ AI gợi ý nhanh 3 kiểu biến tấu (A · B · C) từ thay đổi bạn vừa chỉnh trên riêng khối này") : t("editPlane.header.qvDisabledTip", "Hãy thử chỉnh màu, kiểu hoặc hiệu ứng trước để AI gợi ý 3 phương án biến tấu bám theo ý bạn");
  return (
    <header className="ff-cms-drawer-header" style={{ height: "36px", minHeight: "36px", padding: "0 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px", borderBottom: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
        <button ref={p.backButtonRef} type="button" data-testid="btn-back-slide-list" onClick={p.onCloseDrawer} className="cowok-btn cowok-btn-secondary ff-cms-back-btn"><BrandIcon name="arrow-left" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /><span>{backLabel}</span></button>
        <span data-testid="uep-selected-ff-id" style={{ fontSize: "10.5px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{`#${p.ffId}`}</span>
        <span style={{ fontSize: "9.5px", padding: "1px 5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>{p.archetype}</span>
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
        <button type="button" data-testid="uep-header-lock-ai-btn" disabled={!lockOn} aria-pressed={p.isLocked} aria-label={t("editPlane.header.lockLabel", "Khóa giữ nguyên")} title={lockTip} data-tooltip={lockTip} onClick={p.onToggleLock} style={headerIconStyle(lockOn, p.isLocked)}><BrandIcon name="lock" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
        <button type="button" data-testid="uep-header-promote-spec-btn" disabled={!promoteOn} aria-label={t("editPlane.header.promoteLabel", "Đồng bộ chuẩn dự án")} title={promoteTip} data-tooltip={promoteTip} onClick={p.onPromoteSpec} style={headerIconStyle(promoteOn)}><BrandIcon name="upload" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
        <button type="button" data-testid="uep-header-quick-variations-btn" disabled={!qvOn} aria-label={t("editPlane.header.qvLabel", "Biến tấu 3 kiểu")} title={qvTip} data-tooltip={qvTip} onClick={p.onQuickVariations} style={headerIconStyle(qvOn)}><BrandIcon name="sliders" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
      </div>
    </header>
  );
};

export const BlockAndRollingStrip: React.FC<{
  surface: EditPlaneSurface; flowMode: CollectionFlowMode; gridCols: 2 | 3 | 4; disabled: boolean; hasElementChanges: boolean;
  hasCopiedStyle: boolean; siblingCount: number; onBlockOp: (op: BlockMutationOp) => void; onChangeFlowMode: (mode: CollectionFlowMode) => void;
  onCycleGridCols: () => void; onCopyStyle: () => void; onApplyStyle: () => void; onSyncGroup: () => void;
}> = (p) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const allowedFlows = FLOW_MODES.filter((m) => m.surfaces.includes(p.surface));
  const applyOff = p.disabled || !p.hasCopiedStyle;
  const syncOff = p.disabled || !p.hasElementChanges || p.siblingCount <= 1;
  return (
    <section style={{ padding: "8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-surface)", display: "flex", flexDirection: "column", gap: "6px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        <button type="button" disabled={p.disabled} data-testid="uep-block-add-btn" onClick={() => p.onBlockOp("addBlock")} style={MINI_BTN}><BrandIcon name="plus" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /><span>{t("editPlane.block.add", "Thêm khối")}</span></button>
        <button type="button" disabled={p.disabled} data-testid="uep-block-remove-btn" onClick={() => p.onBlockOp("removeBlock")} style={MINI_BTN}><span>{t("editPlane.block.remove", "Bỏ khối")}</span></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("duplicate")} aria-label={t("editPlane.block.duplicate", "Nhân bản")} style={MINI_BTN}><BrandIcon name="copy-text" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("moveUp")} aria-label={t("editPlane.block.moveUp", "Đưa lên")} style={MINI_BTN}><BrandIcon name="arrow-down" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" style={{ transform: "rotate(180deg)" }} /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("moveDown")} aria-label={t("editPlane.block.moveDown", "Đưa xuống")} style={MINI_BTN}><BrandIcon name="arrow-down" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
        <button type="button" disabled={p.disabled} onClick={() => p.onBlockOp("hide")} aria-label={t("editPlane.block.hide", "Ẩn tạm")} style={MINI_BTN}><BrandIcon name="eye-off" size={ICON_XS} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" /></button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
        <select aria-label={t("editPlane.flow.selectLabel", "Kiểu trình bày & cuộn dãy khối")} data-testid="uep-collection-flow-mode" disabled={p.disabled} value={p.flowMode} onChange={(e) => p.onChangeFlowMode(e.target.value as CollectionFlowMode)} style={MINI_BTN}>{allowedFlows.map((f) => <option key={f.mode} value={f.mode}>{t(f.key, f.fallback)}</option>)}</select>
        <button type="button" disabled={p.disabled} data-testid="uep-block-grid-cols-btn" onClick={p.onCycleGridCols} style={MINI_BTN}>{`${formatNumber(p.gridCols)} ${t("editPlane.block.colsSuffix", "cột")}`}</button>
        <button type="button" disabled={p.disabled} data-testid="uep-block-flip-split-btn" onClick={() => p.onBlockOp("flipSplit")} style={MINI_BTN}>{t("editPlane.block.flipSplit", "Đảo trái/phải")}</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        <button type="button" disabled={p.disabled} data-testid="uep-copy-style-btn" onClick={p.onCopyStyle} style={MINI_BTN}>{t("editPlane.style.copy", "Chép giao diện")}</button>
        <button type="button" disabled={applyOff} data-testid="uep-apply-style-btn" onClick={p.onApplyStyle} style={gatedStyle(applyOff)}>{t("editPlane.style.apply", "Áp giao diện")}</button>
        <button type="button" disabled={syncOff} data-testid="uep-sync-group-style-btn" onClick={p.onSyncGroup} style={gatedStyle(syncOff)}>{t("editPlane.style.syncGroup", "Đồng bộ cả nhóm")}</button>
      </div>
    </section>
  );
};

export const EditPlaneStatusBanners: React.FC<{
  elementLocked: boolean;
  copilotLease?: SlideCopilotLeaseState;
  overflowAlert: CmsOverflowAlert | null;
}> = ({ elementLocked, copilotLease, overflowAlert }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  return (
    <>
      {elementLocked && (
        <div data-testid="uep-element-locked-banner" role="status" style={{ padding: "6px 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--state-warning)", backgroundColor: "var(--bg-subtle)", color: "var(--state-warning)", fontSize: "10.5px", display: "flex", alignItems: "center", gap: "6px" }}>
          <BrandIcon name="lock" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
          <span>{t("editPlane.elementLockedBanner", "Khối này đang được Khóa giữ nguyên — bấm biểu tượng Khóa ở thanh trên để mở chỉnh sửa.")}</span>
        </div>
      )}
      {copilotLease && copilotLease.leaseState !== "unlocked" && (
        <div className="ff-cms-lease-banner" data-testid="slide-copilot-lease-badge" data-lease-state={copilotLease.leaseState}>
          <span className="ff-cms-lease-label"><BrandIcon name="clock" size={ICON_SM} strokeWidth={ICON_STROKE_WIDTH} color="var(--agent-accent)" />{formatNumber(copilotLease.remainingSeconds)}s</span>
        </div>
      )}
      {overflowAlert && overflowAlert.overflowPx > 0 && (
        <div data-testid="e3-overflow-badge" data-severity={overflowAlert.severity} role="alert" className="ff-cms-e3-badge">
          <span>{`${t("presentation.cms.e3Overflow", "Tràn khung 16:9 (E3)")}: +${formatNumber(overflowAlert.overflowPx)}px`}</span>
        </div>
      )}
    </>
  );
};
