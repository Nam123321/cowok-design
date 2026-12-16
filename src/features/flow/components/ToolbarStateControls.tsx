// @story 04.1, 04.5, 05.1, 05.3
// @implements AC-01, AC-03 (Toolbar Sub-State & Live-State Chip Controls)
import React from "react";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  FIXTURE_VARIANTS,
  normalizeFixtureRef,
  type FixtureVariant,
} from "../../../lib/validations/screen-fixture";
import type { LiveStageStateChip } from "../utils/sandbox-bridge-protocol";
import {
  DISABLED_CONTROL_OPACITY,
  GROUP_WRAP_STYLE,
  WEIGHT_MEDIUM,
} from "./toolbarPortalStyles";
import { CompactOptionDropdown } from "./toolbarPortalPrimitives";

const SUBSTATE_BOLD_WEIGHT = 700;

function subStateBtnStyle(isActive: boolean, isReadOnly: boolean): React.CSSProperties {
  return {
    height: "20px",
    padding: "0 6px",
    border: "none",
    borderRadius: "var(--radius-xs)",
    fontSize: "9.5px",
    fontFamily: "var(--font-mono)",
    fontWeight: isActive ? SUBSTATE_BOLD_WEIGHT : WEIGHT_MEDIUM,
    backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
    color: isActive ? "var(--action-primary)" : "var(--text-muted)",
    opacity: isReadOnly ? DISABLED_CONTROL_OPACITY : 1,
    cursor: isReadOnly ? "not-allowed" : "pointer",
    whiteSpace: "nowrap",
  };
}

export const SubStateSwitcher: React.FC<{
  activeSubState?: FixtureVariant;
  availableVariants?: FixtureVariant[];
  isReadOnly?: boolean;
  isCompact?: boolean;
  onSelectSubState?: (variant: FixtureVariant) => void;
}> = ({ activeSubState, availableVariants, isReadOnly = false, isCompact = false, onSelectSubState }) => {
  const { t } = useTranslation();
  const current = normalizeFixtureRef(activeSubState);
  const variantsToShow = (availableVariants && availableVariants.length > 0
    ? availableVariants
    : FIXTURE_VARIANTS.map((v) => v.variant));
  if (isCompact) {
    return (
      <div data-testid="fixture-substate-switcher" style={{ display: "inline-flex", flexShrink: 0 }}>
        <CompactOptionDropdown
          testId="fixture-substate-dropdown"
          ariaLabel={t("canvas.subStateAria", "Trạng thái dữ liệu màn hình")}
          activeLabel={current}
          disabled={isReadOnly}
          isMono
          value={current}
          options={variantsToShow.map((variant) => ({ value: variant, label: variant, testId: `fixture-variant-${variant}` }))}
          onChange={(variant) => onSelectSubState?.(variant)}
        />
      </div>
    );
  }
  return (
    <div data-testid="fixture-substate-switcher" style={GROUP_WRAP_STYLE}>
      {variantsToShow.map((variant) => (
        <button
          key={variant}
          type="button"
          disabled={isReadOnly}
          data-testid={`fixture-variant-${variant}`}
          aria-pressed={current === variant}
          onClick={() => onSelectSubState?.(variant)}
          style={subStateBtnStyle(current === variant, isReadOnly)}
        >
          {variant}
        </button>
      ))}
    </div>
  );
};

export const LiveStateChipsStrip: React.FC<{
  chips?: LiveStageStateChip[];
  isReadOnly?: boolean;
  onActivateChip?: (chip: LiveStageStateChip) => void;
}> = ({ chips = [], isReadOnly = false, onActivateChip }) => {
  const { t } = useTranslation();
  if (chips.length === 0) return null;
  return (
    <div data-testid="toolbar-live-state-chips" style={{ ...GROUP_WRAP_STYLE, overflowX: "auto", maxWidth: "240px" }}>
      {chips.map((chip) => (
        <button
          key={`${chip.kind}:${chip.id}`}
          type="button"
          disabled={isReadOnly}
          data-testid={`toolbar-live-chip-${chip.kind}-${chip.id}`}
          aria-pressed={chip.active}
          title={t("editPlane.toolbar.jumpLiveStateTip", "Nhảy nhanh vào trạng thái {{label}} để sửa nội dung bên trong", { label: chip.label })}
          onClick={() => onActivateChip?.(chip)}
          style={subStateBtnStyle(chip.active, isReadOnly)}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
};
