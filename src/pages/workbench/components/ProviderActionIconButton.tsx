// @story 16.2
import React from "react";
import { BrandIcon } from "@/components/ui/BrandIcon";

export type ProviderActionVariant = "neutral" | "primary" | "danger" | "confirmDanger" | "confirmPrimary";

export interface ProviderActionIconButtonProps {
  icon: string;
  tooltip: string;
  variant?: ProviderActionVariant;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  testId?: string;
  onClick?: () => void;
}

const BUTTON_SIZE_DEFAULT = 24;
const ICON_SIZE_DEFAULT = 13;
const CHECKBOX_SIZE = 15;
const SWITCH_WIDTH = 34;
const SWITCH_HEIGHT = 20;
const KNOB_SIZE = 14;

function resolveVariantStyles(variant: ProviderActionVariant): React.CSSProperties {
  switch (variant) {
    case "primary":
      return { backgroundColor: "var(--bg-surface)", border: "1px solid var(--action-primary)", color: "var(--action-primary)" };
    case "danger":
      return { backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-subtle)", color: "var(--state-danger)" };
    case "confirmDanger":
      return { backgroundColor: "var(--state-danger)", border: "1px solid var(--state-danger)", color: "var(--text-on-strong)" };
    case "confirmPrimary":
      return { backgroundColor: "var(--action-primary)", border: "1px solid var(--action-primary)", color: "var(--action-primary-fg)" };
    default:
      return { backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", color: "var(--text-secondary)" };
  }
}

export const ProviderActionIconButton: React.FC<ProviderActionIconButtonProps> = ({
  icon,
  tooltip,
  variant = "neutral",
  size = BUTTON_SIZE_DEFAULT,
  iconSize = ICON_SIZE_DEFAULT,
  disabled = false,
  testId,
  onClick,
}) => (
  <button
    type="button"
    data-testid={testId}
    title={tooltip}
    aria-label={tooltip}
    disabled={disabled}
    onClick={onClick}
    style={{
      width: `${size}px`,
      height: `${size}px`,
      padding: 0,
      borderRadius: "var(--radius-xs)",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      cursor: disabled ? "wait" : "pointer",
      opacity: disabled ? 0.65 : 1,
      flexShrink: 0,
      transition: "background-color 140ms ease, border-color 140ms ease, color 140ms ease",
      ...resolveVariantStyles(variant),
    }}
  >
    <BrandIcon name={icon} size={iconSize} color="currentColor" />
  </button>
);

export const SemanticToggleSwitch: React.FC<{
  checked: boolean;
  tooltip: string;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
  onClick?: () => void;
}> = ({ checked, tooltip, ariaLabel, disabled = false, testId, onClick }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel || tooltip}
    title={tooltip}
    data-testid={testId}
    disabled={disabled}
    onClick={onClick}
    style={{
      width: `${SWITCH_WIDTH}px`,
      height: `${SWITCH_HEIGHT}px`,
      padding: "2px",
      borderRadius: "var(--radius-pill)",
      border: checked ? "1px solid var(--state-success)" : "1px solid var(--border-default)",
      backgroundColor: checked ? "var(--state-success)" : "var(--bg-subtle)",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: checked ? "flex-end" : "flex-start",
      cursor: disabled ? "wait" : "pointer",
      flexShrink: 0,
      transition: "background-color 140ms ease, border-color 140ms ease",
    }}
  >
    <span
      aria-hidden="true"
      style={{
        width: `${KNOB_SIZE}px`,
        height: `${KNOB_SIZE}px`,
        borderRadius: "50%",
        backgroundColor: checked ? "var(--text-on-strong)" : "var(--text-muted)",
      }}
    />
  </button>
);

export const SemanticCheckbox: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  testId?: string;
  labelStyle?: React.CSSProperties;
  onChange: (checked: boolean) => void;
}> = ({ checked, disabled = false, label, testId, labelStyle, onChange }) => (
  <label
    style={{
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      gap: "7px",
      cursor: disabled ? "default" : "pointer",
      color: "var(--text-secondary)",
      ...labelStyle,
    }}
  >
    <input
      type="checkbox"
      data-testid={testId}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      style={{ position: "absolute", opacity: 0, width: "1px", height: "1px", pointerEvents: "none" }}
    />
    <span
      aria-hidden="true"
      style={{
        width: `${CHECKBOX_SIZE}px`,
        height: `${CHECKBOX_SIZE}px`,
        borderRadius: "var(--radius-xs)",
        border: checked ? "1px solid var(--action-primary)" : "1px solid var(--border-default)",
        backgroundColor: checked ? "var(--action-primary)" : "var(--bg-surface)",
        color: "var(--action-primary-fg)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        opacity: disabled ? 0.6 : 1,
        transition: "background-color 120ms ease, border-color 120ms ease",
      }}
    >
      {checked && <BrandIcon name="check" size={11} color="currentColor" strokeWidth={2.2} />}
    </span>
    <span>{label}</span>
  </label>
);
