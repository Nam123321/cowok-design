// @story 17.2
// @implements AC-01, AC-05 (Pre-Save Quick Harmony Audit <5ms & Local vs Project-Wide Sync Routing Popover)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { HarmonyAuditResult } from "../../../lib/validations/material-vault";

const HARMONY_ICON_STROKE = 1.85;
const HARMONY_HEADER_ICON_PX = 14;
const HARMONY_ACTION_ICON_PX = 12;
const HARMONY_CLOSE_ICON_PX = 12;
const HARMONY_POPOVER_Z = 60;
const WEIGHT_MEDIUM = 500;
const WEIGHT_SEMIBOLD = 600;

export interface PreSaveHarmonyPopoverProps {
  isOpen: boolean;
  audit: HarmonyAuditResult;
  isReadOnly?: boolean;
  onSaveLocalOnly: () => void;
  onAutoHarmonize?: () => void;
  onSaveLocalWaiver: (note: string) => void;
  onOpenProjectSyncReview: () => void;
  onClose: () => void;
}

const POPOVER_BTN_STYLE: React.CSSProperties = {
  height: "28px",
  padding: "0 10px",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)",
  color: "var(--text-primary)",
  fontSize: "11px",
  fontWeight: WEIGHT_SEMIBOLD,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "5px",
};

const POPOVER_CONTAINER_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "40px",
  right: "12px",
  zIndex: HARMONY_POPOVER_Z,
  width: "340px",
  maxWidth: "calc(100vw - 24px)",
  padding: "12px",
  borderRadius: "var(--radius-md)",
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-default)",
  boxShadow: "var(--shadow-lg)",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const HarmonyPopoverActions: React.FC<{
  hasPromotable: boolean;
  hasConflict: boolean;
  isReadOnly: boolean;
  onSaveLocalOnly: () => void;
  onAutoHarmonize?: () => void;
  onSaveLocalWaiver: (note: string) => void;
  onOpenProjectSyncReview: () => void;
}> = (p) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {p.hasPromotable && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-open-project-sync-btn" onClick={p.onOpenProjectSyncReview} style={{ ...POPOVER_BTN_STYLE, backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", borderColor: "var(--action-primary)" }}>
          <BrandIcon name="upload" size={HARMONY_ACTION_ICON_PX} strokeWidth={HARMONY_ICON_STROKE} color="currentColor" />
          <span>{t("editPlane.harmony.previewSyncAll", "Xem trước & Đồng bộ toàn dự án...")}</span>
        </button>
      )}
      <button type="button" disabled={p.isReadOnly} data-testid="pre-save-local-only-btn" onClick={p.onSaveLocalOnly} style={POPOVER_BTN_STYLE}>
        <span>{t("editPlane.harmony.saveLocalOnly", "Chỉ lưu cho khối này")}</span>
      </button>
      {p.hasConflict && p.onAutoHarmonize && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-auto-harmonize-btn" onClick={p.onAutoHarmonize} style={{ ...POPOVER_BTN_STYLE, color: "var(--action-primary)" }}>
          <span>{t("editPlane.harmony.autoHarmonize", "Tự chỉnh cho hài hòa")}</span>
        </button>
      )}
      {p.hasConflict && (
        <button type="button" disabled={p.isReadOnly} data-testid="pre-save-save-waiver-btn" onClick={() => p.onSaveLocalWaiver("user_approved_local_design_exception")} style={{ ...POPOVER_BTN_STYLE, color: "var(--text-secondary)", fontWeight: WEIGHT_MEDIUM }}>
          <span>{t("editPlane.harmony.keepWithWaiver", "Vẫn giữ thiết kế này — Lưu ngoại lệ vào Spec & Lịch sử")}</span>
        </button>
      )}
    </div>
  );
};

export const PreSaveHarmonyPopover: React.FC<PreSaveHarmonyPopoverProps> = (p) => {
  const { t } = useTranslation();
  if (!p.isOpen) return null;
  const hasConflict = p.audit.warnings.some((w) => w.code === "FX_BUDGET" || w.code === "LOW_CONTRAST");

  return (
    <div role="dialog" aria-label={t("editPlane.harmony.popoverTitle", "Kiểm tra hài hòa & Phạm vi lưu")} data-testid="pre-save-harmony-popover" style={POPOVER_CONTAINER_STYLE}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: WEIGHT_SEMIBOLD, color: "var(--text-primary)" }}>
          <BrandIcon name={hasConflict ? "shield-alert" : "sliders"} size={HARMONY_HEADER_ICON_PX} strokeWidth={HARMONY_ICON_STROKE} color={hasConflict ? "var(--state-warning)" : "var(--action-primary)"} />
          <span>{t("editPlane.harmony.popoverTitle", "Kiểm tra hài hòa & Phạm vi lưu")}</span>
        </span>
        <button type="button" aria-label={t("common.close", "Đóng")} onClick={p.onClose} style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: "2px", display: "inline-flex", alignItems: "center" }}>
          <BrandIcon name="close" size={HARMONY_CLOSE_ICON_PX} strokeWidth={HARMONY_ICON_STROKE} color="currentColor" />
        </button>
      </div>
      {p.audit.warnings.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "16px", fontSize: "11px", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: "4px" }}>
          {p.audit.warnings.map((w) => <li key={w.code}>{t(w.messageKey, w.fallback)}</li>)}
        </ul>
      )}
      <HarmonyPopoverActions
        hasPromotable={p.audit.hasPromotableChanges}
        hasConflict={hasConflict}
        isReadOnly={Boolean(p.isReadOnly)}
        onSaveLocalOnly={p.onSaveLocalOnly}
        onAutoHarmonize={p.onAutoHarmonize}
        onSaveLocalWaiver={p.onSaveLocalWaiver}
        onOpenProjectSyncReview={p.onOpenProjectSyncReview}
      />
    </div>
  );
};
