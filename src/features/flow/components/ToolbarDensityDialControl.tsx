// @story 17.4, 17.9
// @implements AC-01, AC-03 (Toolbar Density Dial Preset Selector)
import React from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import type { DensityScalePreset } from "../../../lib/validations/material-vault";
import { CompactOptionDropdown, type CompactOptionItem } from "./toolbarPortalPrimitives";

type DensityKey = "1.25" | "1" | "0.8";
const DENSITY_AIRY = 1.25;
const DENSITY_STANDARD = 1.0;
const DENSITY_COMPACT = 0.8;

const DENSITY_KEY_TO_LABEL: Record<DensityKey, string> = {
  "1.25": "1.25×",
  "1": "1.0×",
  "0.8": "0.8×",
};

const DENSITY_KEY_TO_PRESET: Record<DensityKey, DensityScalePreset> = {
  "1.25": DENSITY_AIRY,
  "1": DENSITY_STANDARD,
  "0.8": DENSITY_COMPACT,
};

export const DensityDialControl: React.FC<{
  densityScale?: DensityScalePreset;
  isReadOnly?: boolean;
  onSelectDensityScale?: (scale: DensityScalePreset) => void;
}> = ({ densityScale = DENSITY_STANDARD, isReadOnly = false, onSelectDensityScale }) => {
  const { t } = useTranslation();
  const options: ReadonlyArray<CompactOptionItem<DensityKey>> = [
    { value: "1.25", label: t("editPlane.density.airy", "Thoáng 1.25×"), testId: "density-option-1.25" },
    { value: "1", label: t("editPlane.density.standard", "Chuẩn 1.0×"), testId: "density-option-1.0" },
    { value: "0.8", label: t("editPlane.density.compact", "Cô đọng 0.8×"), testId: "density-option-0.8" },
  ];
  let currentKey: DensityKey = "1";
  if (densityScale === DENSITY_AIRY) currentKey = "1.25";
  else if (densityScale === DENSITY_COMPACT) currentKey = "0.8";
  return (
    <div data-testid="toolbar-density-dial" style={{ display: "inline-flex" }}>
      <CompactOptionDropdown
        testId="toolbar-density-dial-btn"
        ariaLabel={t("editPlane.density.dialAria", "Mật độ & nhịp đọc toàn trang")}
        title={t("editPlane.density.dialTooltip", "Mật độ trang (Thoáng 1.25× | Chuẩn 1.0× | Cô đọng 0.8×)")}
        activeLabel={DENSITY_KEY_TO_LABEL[currentKey]}
        disabled={isReadOnly}
        isMono
        value={currentKey}
        options={options}
        onChange={(val) => onSelectDensityScale?.(DENSITY_KEY_TO_PRESET[val])}
      />
    </div>
  );
};
