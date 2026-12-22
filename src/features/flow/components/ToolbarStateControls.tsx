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
import { resolveSubstateToken } from "../utils/app-shell-preview-dom";
import {
  DISABLED_CONTROL_OPACITY,
  GROUP_WRAP_STYLE,
  WEIGHT_MEDIUM,
} from "./toolbarPortalStyles";
import { CompactOptionDropdown } from "./toolbarPortalPrimitives";

const SUBSTATE_BOLD_WEIGHT = 700;

const SUBSTATE_GROUP_TRAY_STYLE: React.CSSProperties = {
  ...GROUP_WRAP_STYLE,
  backgroundColor: "var(--bg-subtle)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-sm)",
  padding: "2px",
  gap: "2px",
  flexShrink: 0,
};

function subStateBtnStyle(isActive: boolean, isReadOnly: boolean): React.CSSProperties {
  return {
    height: "20px",
    padding: "0 7px",
    border: isActive ? "1px solid var(--border-default)" : "1px solid transparent",
    borderRadius: "var(--radius-xs)",
    fontSize: "9.5px",
    fontFamily: "var(--font-mono)",
    fontWeight: isActive ? SUBSTATE_BOLD_WEIGHT : WEIGHT_MEDIUM,
    backgroundColor: isActive ? "var(--bg-selected)" : "transparent",
    color: isActive ? "var(--action-primary)" : "var(--text-secondary)",
    opacity: isReadOnly ? DISABLED_CONTROL_OPACITY : 1,
    cursor: isReadOnly ? "not-allowed" : "pointer",
    whiteSpace: "nowrap",
    transition: "all var(--duration-fast) var(--ease-standard)",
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
    <div
      data-testid="fixture-substate-switcher"
      data-substate-layout="inline"
      role="group"
      aria-label={t("canvas.subStateAria", "Trạng thái dữ liệu màn hình")}
      style={SUBSTATE_GROUP_TRAY_STYLE}
    >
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

const MIN_SUBSTATE_GROUP_COUNT = 3;

function filterNonSubstateLiveChips(chips: LiveStageStateChip[]): LiveStageStateChip[] {
  const matchedTokens = new Set<string>();
  const chipToken = new Map<LiveStageStateChip, string>();
  for (const chip of chips) {
    if (chip.kind !== "tab") continue;
    const tok = resolveSubstateToken(chip.id) ?? resolveSubstateToken(chip.label);
    if (tok) {
      matchedTokens.add(tok);
      chipToken.set(chip, tok);
    }
  }
  if (matchedTokens.size < MIN_SUBSTATE_GROUP_COUNT) return chips;
  return chips.filter((chip) => !chipToken.has(chip));
}

export const LiveStateChipsStrip: React.FC<{
  chips?: LiveStageStateChip[];
  isReadOnly?: boolean;
  onActivateChip?: (chip: LiveStageStateChip) => void;
}> = ({ chips = [], isReadOnly = false, onActivateChip }) => {
  const { t } = useTranslation();
  const visibleChips = filterNonSubstateLiveChips(chips);
  if (visibleChips.length === 0) return null;
  return (
    <div data-testid="toolbar-live-state-chips" style={{ ...GROUP_WRAP_STYLE, overflowX: "auto", maxWidth: "240px" }}>
      {visibleChips.map((chip) => (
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
