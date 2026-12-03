// @story 17.2
// @implements AC-01, AC-03, AC-04 (Stage-Top Quick Variations Bar: Gốc | A | B | C)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import type { ComponentVariationItem } from "../../../lib/validations/material-vault";

export type VariationSelectionKey = "original" | "A" | "B" | "C";

export interface InlineQuickVariationsBarProps {
  isOpen: boolean;
  elementFfId: string;
  variants: ComponentVariationItem[];
  selectedKey: VariationSelectionKey;
  fallbackMode?: "deterministic_offline_presets";
  isLoading?: boolean;
  isReadOnly?: boolean;
  onSelectKey: (key: VariationSelectionKey) => void;
  onApplySelected: (variant: ComponentVariationItem) => void;
  onSaveToProject: (variant: ComponentVariationItem) => void;
  onSaveToUserGlobal: (variant: ComponentVariationItem) => void;
  onClose: () => void;
}

const PILL_BTN: React.CSSProperties = {
  height: "24px", padding: "0 8px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-workspace)", color: "var(--text-primary)", fontSize: "11px", fontWeight: 500,
  cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px",
};

const activePillStyle = (selected: boolean): React.CSSProperties => ({
  ...PILL_BTN,
  backgroundColor: selected ? "var(--bg-selected)" : "var(--bg-workspace)",
  borderColor: selected ? "var(--action-primary)" : "var(--border-default)",
  color: selected ? "var(--action-primary)" : "var(--text-primary)",
});

const QuickVariationOptionsGroup: React.FC<{
  elementFfId: string;
  variants: ComponentVariationItem[];
  selectedKey: VariationSelectionKey;
  fallbackMode?: "deterministic_offline_presets";
  onSelectKey: (key: VariationSelectionKey) => void;
}> = ({ elementFfId, variants, selectedKey, fallbackMode, onSelectKey }) => {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", fontWeight: 600, color: "var(--text-primary)" }}>
        <BrandIcon name="sparkles" size={12} color="var(--action-primary)" />
        <span>{t("editPlane.qv.title", "Biến tấu 3 kiểu")}</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-muted)" }}>{`#${elementFfId}`}</span>
      </span>
      {fallbackMode === "deterministic_offline_presets" && (
        <span data-testid="qv-offline-badge" style={{ fontSize: "10px", padding: "1px 6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)", color: "var(--text-secondary)" }}>
          {t("editPlane.qv.offlineFallbackBadge", "Mẫu cục bộ offline")}
        </span>
      )}
      <div role="radiogroup" aria-label={t("editPlane.qv.optionsAria", "Chọn phương án thử nhanh")} style={{ display: "inline-flex", gap: "4px" }}>
        <button type="button" role="radio" aria-checked={selectedKey === "original"} data-testid="qv-option-original" onClick={() => onSelectKey("original")} style={activePillStyle(selectedKey === "original")}>
          {t("editPlane.qv.originalLabel", "Gốc")}
        </button>
        {variants.map((v) => (
          <button key={v.key} type="button" role="radio" aria-checked={selectedKey === v.key} data-testid={`qv-option-${v.key}`} title={v.rationale} onClick={() => onSelectKey(v.key)} style={activePillStyle(selectedKey === v.key)}>
            {`${v.key} · ${v.label}`}
          </button>
        ))}
      </div>
    </div>
  );
};

const QuickVariationActionsGroup: React.FC<{
  selectedVariant: ComponentVariationItem | null;
  disabled: boolean;
  onApplySelected: (v: ComponentVariationItem) => void;
  onSaveToProject: (v: ComponentVariationItem) => void;
  onSaveToUserGlobal: (v: ComponentVariationItem) => void;
  onClose: () => void;
}> = ({ selectedVariant, disabled, onApplySelected, onSaveToProject, onSaveToUserGlobal, onClose }) => {
  const { t } = useTranslation();
  const disabledTip = t("editPlane.qv.selectVariantFirst", "Hãy chọn một phương án A, B hoặc C khác bản Gốc để áp dụng hoặc lưu.");
  const disabledStyle: React.CSSProperties = { opacity: disabled ? 0.5 : 1, cursor: disabled ? "not-allowed" : "pointer" };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
      <button type="button" disabled={disabled} data-testid="qv-apply-selected-btn" title={disabled ? disabledTip : t("editPlane.qv.applyTip", "Áp dụng kiểu đang xem vào khối này")} onClick={() => { if (selectedVariant) onApplySelected(selectedVariant); }} style={{ ...PILL_BTN, ...disabledStyle, backgroundColor: disabled ? "var(--bg-workspace)" : "var(--action-primary)", color: disabled ? "var(--text-muted)" : "var(--action-primary-fg)", borderColor: disabled ? "var(--border-default)" : "var(--action-primary)" }}>
        {t("editPlane.qv.applyBtn", "Áp dụng kiểu này")}
      </button>
      <button type="button" disabled={disabled} data-testid="qv-save-project-btn" title={disabled ? disabledTip : t("editPlane.qv.saveProjectTip", "Lưu kiểu này vào Kho Vật Liệu Dự án")} onClick={() => { if (selectedVariant) onSaveToProject(selectedVariant); }} style={{ ...PILL_BTN, ...disabledStyle }}>
        {t("editPlane.material.saveProject", "Lưu vào Dự án")}
      </button>
      <button type="button" disabled={disabled} data-testid="qv-save-user-global-btn" title={disabled ? disabledTip : t("editPlane.qv.savePersonalTip", "Lưu kiểu này vào Kho Cá nhân xuyên dự án")} onClick={() => { if (selectedVariant) onSaveToUserGlobal(selectedVariant); }} style={{ ...PILL_BTN, ...disabledStyle }}>
        {t("editPlane.material.savePersonal", "Lưu Cá nhân")}
      </button>
      <button type="button" aria-label={t("common.close", "Đóng")} onClick={onClose} style={{ ...PILL_BTN, padding: "0 5px", border: "none", background: "transparent", color: "var(--text-muted)" }}>
        <BrandIcon name="close" size={12} color="currentColor" />
      </button>
    </div>
  );
};

export const InlineQuickVariationsBar: React.FC<InlineQuickVariationsBarProps> = (p) => {
  const { t } = useTranslation();
  if (!p.isOpen) return null;
  const selectedVariant = p.selectedKey === "original" ? null : (p.variants.find((v) => v.key === p.selectedKey) ?? null);
  const actionsDisabled = Boolean(p.isReadOnly || p.isLoading || !selectedVariant);

  return (
    <div role="region" aria-label={t("editPlane.qv.barLabel", "Thử nhanh 3 kiểu biến tấu cho khối đang chọn")} data-testid="inline-quick-variations-bar" style={{ padding: "6px 10px", backgroundColor: "var(--bg-surface)", borderBottom: "1px solid var(--border-default)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
      <QuickVariationOptionsGroup elementFfId={p.elementFfId} variants={p.variants} selectedKey={p.selectedKey} fallbackMode={p.fallbackMode} onSelectKey={p.onSelectKey} />
      <QuickVariationActionsGroup selectedVariant={selectedVariant} disabled={actionsDisabled} onApplySelected={p.onApplySelected} onSaveToProject={p.onSaveToProject} onSaveToUserGlobal={p.onSaveToUserGlobal} onClose={p.onClose} />
    </div>
  );
};
