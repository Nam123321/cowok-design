// @story 18.4
// @implements Horizontal Sub-Tab Bar inside Settings Shell Pages (Law of Simplicity)
import React from "react";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";
import type { SettingsSubTabId } from "../../lib/validations/settings-workspace";

const ICON_SIZE = 13;
const ICON_STROKE_WIDTH = 1.85;
const WEIGHT_SEMIBOLD = 600;
const WEIGHT_MEDIUM = 500;

export interface SettingsSubTabMeta {
  id: SettingsSubTabId;
  labelKey: string;
  fallbackLabel: string;
  icon: string;
}

export interface SettingsSubTabBarProps {
  items: readonly SettingsSubTabMeta[];
  activeSubTab: SettingsSubTabId | null;
  onSelect: (subTab: SettingsSubTabId) => void;
  ariaLabel: string;
}

const BAR_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  borderBottom: "1px solid var(--border-subtle)",
  overflowX: "auto",
  paddingBottom: "0",
  flexShrink: 0,
};

function buildSubTabButtonStyle(active: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "8px 12px",
    fontSize: "12px",
    fontWeight: active ? WEIGHT_SEMIBOLD : WEIGHT_MEDIUM,
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    backgroundColor: active ? "var(--bg-selected)" : "transparent",
    border: "none",
    borderBottom: active ? "2px solid var(--action-primary)" : "2px solid transparent",
    borderTopLeftRadius: "var(--radius-xs)",
    borderTopRightRadius: "var(--radius-xs)",
    cursor: "pointer",
    whiteSpace: "nowrap",
    flexShrink: 0,
    marginBottom: "-1px",
  };
}

export const SettingsSubTabBar: React.FC<SettingsSubTabBarProps> = ({
  items,
  activeSubTab,
  onSelect,
  ariaLabel,
}) => {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-testid="settings-subtab-bar"
      style={BAR_STYLE}
    >
      {items.map((item) => {
        const active = activeSubTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`settings-subtab-${item.id}`}
            onClick={() => onSelect(item.id)}
            style={buildSubTabButtonStyle(active)}
          >
            <BrandIcon
              name={item.icon}
              size={ICON_SIZE}
              strokeWidth={ICON_STROKE_WIDTH}
              color={active ? "var(--action-primary)" : "var(--text-muted)"}
            />
            <span>{t(item.labelKey, item.fallbackLabel)}</span>
          </button>
        );
      })}
    </div>
  );
};
