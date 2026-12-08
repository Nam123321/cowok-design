// @story 04.1, 05.1
// @implements AC-03, AC-04, AC-06, AC-09
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ConflictState } from "../store/flow-workbench-types";

const AMBIGUITY_LOCK_THRESHOLD = 0.45;
const LOCK_BANNER_ICON_SIZE = 13;
const LOCK_BANNER_Z_INDEX = 20;
const MODAL_ICON_SIZE = 18;
const DIRTY_MODAL_Z_INDEX = 60;
const ICON_STROKE_WEIGHT = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;

export const CompanionLockBanners: React.FC<{ ambiguityScore?: number; conflictState?: ConflictState | null }> = ({ ambiguityScore, conflictState }) => {
  const { t, locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  const isAmbiguityLocked = ambiguityScore !== undefined && ambiguityScore >= AMBIGUITY_LOCK_THRESHOLD;
  if (!isAmbiguityLocked && !conflictState) return null;

  return (
    <>
      {isAmbiguityLocked && (
        <div data-testid="ambiguity-execution-lock" style={{ padding: "5px 14px", backgroundColor: "var(--state-warning-soft)", color: "var(--state-warning)", borderBottom: "1px solid var(--state-warning)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, display: "flex", alignItems: "center", justifyContent: "space-between", zIndex: LOCK_BANNER_Z_INDEX }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <BrandIcon name="lock" size={LOCK_BANNER_ICON_SIZE} strokeWidth={ICON_STROKE_WEIGHT} color="currentColor" />
            <span>{t("sdi.ambiguityLockFull", "Khóa Thực Thi: Điểm mơ hồ {{score}} ≥ 0.45. Cần làm rõ ý định trước khi sinh mã.").replace("{{score}}", formatNumber(ambiguityScore, 2))}</span>
          </div>
        </div>
      )}
      {Boolean(conflictState) && (
        <div data-testid="dag-conflict-lock" style={{ padding: "5px 14px", backgroundColor: "var(--state-danger-soft)", color: "var(--state-danger)", borderBottom: "1px solid var(--state-danger)", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, display: "flex", alignItems: "center", gap: "6px", zIndex: LOCK_BANNER_Z_INDEX }}>
          <BrandIcon name="warning" size={LOCK_BANNER_ICON_SIZE} strokeWidth={ICON_STROKE_WEIGHT} color="currentColor" />
          <span>{t("flow.dagConflictLockMessage", "Cảnh báo Xung Đột DAG Chưa Giải Quyết: Các thao tác triển khai bị khóa tạm thời.")}</span>
        </div>
      )}
    </>
  );
};

export const CompanionDirtyGuardModal: React.FC<{ isOpen: boolean; onCancel: () => void; onDiscard: () => void; onSave: () => void }> = ({ isOpen, onCancel, onDiscard, onSave }) => {
  const { t } = useTranslation();
  if (!isOpen) return null;
  return (
    <div role="dialog" aria-modal="true" data-testid="dirty-buffer-guard-modal" style={{ position: "absolute", inset: 0, zIndex: DIRTY_MODAL_Z_INDEX, backgroundColor: "var(--bg-overlay)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }}>
      <div style={{ width: "100%", maxWidth: "420px", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", borderRadius: "var(--radius-lg)", padding: "18px 20px", boxShadow: "var(--shadow-lg)", display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <BrandIcon name="warning" size={MODAL_ICON_SIZE} strokeWidth={ICON_STROKE_WEIGHT} color="var(--state-warning)" />
          <h3 style={{ margin: 0, fontSize: "14px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>{t("canvas.dirtyGuardTitle", "Thay Đổi Chưa Lưu Trong Trình Sửa Mã")}</h3>
        </div>
        <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: "1.5" }}>{t("canvas.dirtyGuardBody", "Bạn có thay đổi chưa lưu trong Inline </> Editor. Bạn muốn Lưu bản vá (Save Patch) hay Hủy bỏ thay đổi (Discard Changes) trước khi chuyển đổi?")}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
          <button type="button" data-testid="dirty-guard-cancel-btn" onClick={onCancel} style={{ padding: "6px 12px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}>{t("common.cancel", "Hủy Bỏ")}</button>
          <button type="button" data-testid="dirty-guard-discard-btn" onClick={onDiscard} style={{ padding: "6px 12px", fontSize: "11px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-subtle)", color: "var(--state-danger)", cursor: "pointer" }}>{t("canvas.discardChangesBtn", "Hủy Thay Đổi (Discard)")}</button>
          <button type="button" data-testid="dirty-guard-save-btn" onClick={onSave} style={{ padding: "6px 14px", fontSize: "11px", fontWeight: FONT_WEIGHT_SEMIBOLD, borderRadius: "var(--radius-xs)", border: "none", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", cursor: "pointer" }}>{t("canvas.savePatchBtn", "Lưu Bản Vá (Save Patch)")}</button>
        </div>
      </div>
    </div>
  );
};
