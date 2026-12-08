// @story 17.5
// @implements AC-03 (73px Multi-Skin Switcher consuming surface-skins-oklch.json)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import {
  CANONICAL_SURFACE_SKINS,
  SURFACE_SKIN_SWITCHER_WIDTH_PX,
  type SurfaceSkinCatalogEntry,
} from "../../lib/surface-skins-oklch";

export { CANONICAL_SURFACE_SKINS, SURFACE_SKIN_SWITCHER_WIDTH_PX, type SurfaceSkinCatalogEntry };
const ICON_SM = 13;
const STROKE_MONO = 1.85;
const FONT_SEMIBOLD = 600;

const SurfaceSkinChipButton: React.FC<{
  skin: SurfaceSkinCatalogEntry;
  isActive: boolean;
  onSelect: () => void;
}> = ({ skin, isActive, onSelect }) => {
  const { t } = useTranslation();
  const label = t(skin.labelKey, skin.defaultLabel);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isActive}
      aria-label={label}
      title={label}
      data-testid={`surface-skin-chip-${skin.id}`}
      onClick={onSelect}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "4px",
        minWidth: `${SURFACE_SKIN_SWITCHER_WIDTH_PX}px`,
        height: "24px",
        padding: "0 6px",
        borderRadius: "var(--radius-xs)",
        border: isActive ? "1px solid var(--action-primary)" : "1px solid transparent",
        backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
        color: isActive ? "var(--action-primary)" : "var(--text-secondary)",
        fontSize: "10.5px",
        fontWeight: FONT_SEMIBOLD,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: "10px",
          height: "10px",
          borderRadius: "var(--radius-pill)",
          backgroundColor: skin.swatchOklch,
          border: "1px solid var(--border-default)",
          flexShrink: 0,
        }}
      />
      <span>{label}</span>
    </button>
  );
};

const PrepLabTriggerButton: React.FC<{ onOpenPrepLab: () => void; triggerTestId?: string }> = ({
  onOpenPrepLab,
  triggerTestId = "open-prep-lab-btn",
}) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid={triggerTestId}
      onClick={onOpenPrepLab}
      title={t("prepLab.openButtonTooltip", "Mở Asset & FX Prep Lab v2 (7 chế độ xử lý)")}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        height: "28px",
        padding: "0 8px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--border-default)",
        backgroundColor: "var(--bg-surface)",
        color: "var(--text-primary)",
        fontSize: "11px",
        fontWeight: FONT_SEMIBOLD,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      <BrandIcon name="layers" size={ICON_SM} strokeWidth={STROKE_MONO} />
      <span>{t("prepLab.openButton", "Prep Lab")}</span>
    </button>
  );
};

export interface OklchSurfaceSkinSwitcherProps {
  activeSkinId: string;
  onSelectSkin: (skin: SurfaceSkinCatalogEntry) => void;
  onOpenPrepLab?: () => void;
  prepLabButtonTestId?: string;
}

/** Orthogonally switches between original and 7 OKLCH material surface skins. */
export const OklchSurfaceSkinSwitcher: React.FC<OklchSurfaceSkinSwitcherProps> = ({
  activeSkinId,
  onSelectSkin,
  onOpenPrepLab,
  prepLabButtonTestId,
}) => {
  const { t } = useTranslation();
  return (
    <div data-testid="oklch-surface-skin-switcher" data-ff-id="stage-oklch-skin-switcher" style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
      <div role="radiogroup" aria-label={t("stageSkin.switcherLabel", "Chọn chất liệu bề mặt OKLCH")} style={{ display: "inline-flex", alignItems: "center", gap: "3px", padding: "2px 4px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-workspace)", minHeight: "28px" }}>
        {CANONICAL_SURFACE_SKINS.map((skin) => (
          <SurfaceSkinChipButton key={skin.id} skin={skin} isActive={activeSkinId === skin.id} onSelect={() => onSelectSkin(skin)} />
        ))}
      </div>
      {onOpenPrepLab && <PrepLabTriggerButton onOpenPrepLab={onOpenPrepLab} triggerTestId={prepLabButtonTestId} />}
    </div>
  );
};
