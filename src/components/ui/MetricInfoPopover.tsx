// @story 18.4
// @implements Non-Tech Plain-Language Metric Info Popover (Law of Simplicity)
import React, { useEffect, useRef, useState } from "react";
import { BrandIcon } from "./BrandIcon";
import { useTranslation } from "../../hooks/useTranslation";

const ICON_SIZE = 12;
const ICON_STROKE_WIDTH = 1.85;
const FONT_WEIGHT_SEMIBOLD = 600;
const LINE_HEIGHT_RELAXED = 1.45;
const POPOVER_Z_INDEX = 40;

export interface MetricInfoGuide {
  what: string;
  good: string;
  tip: string;
}

export interface MetricInfoPopoverProps {
  metricId: string;
  label: string;
  guide: MetricInfoGuide;
}

const TRIGGER_BTN_STYLE: React.CSSProperties = {
  width: "18px",
  height: "18px",
  padding: 0,
  borderRadius: "50%",
  border: "1px solid var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  color: "var(--text-muted)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  flexShrink: 0,
};

const POPOVER_CARD_STYLE: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  right: 0,
  width: "256px",
  maxWidth: "min(256px, calc(100vw - 48px))",
  padding: "10px 12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-elevated)",
  color: "var(--text-primary)",
  boxShadow: "var(--shadow-lg)",
  zIndex: POPOVER_Z_INDEX,
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  fontSize: "11px",
  lineHeight: LINE_HEIGHT_RELAXED,
  textAlign: "left",
};

function useDismissOnOutsideAndEscape(
  containerRef: React.RefObject<HTMLSpanElement | null>,
  open: boolean,
  onClose: () => void
) {
  useEffect(() => {
    if (!open) return undefined;
    const onMouseDown = (ev: MouseEvent) => {
      if (!containerRef.current?.contains(ev.target as Node)) onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [containerRef, open, onClose]);
}

const GuideRow: React.FC<{ heading: string; body: string }> = ({ heading, body }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
    <span style={{ fontSize: "10px", fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-muted)" }}>
      {heading}
    </span>
    <span style={{ color: "var(--text-secondary)" }}>{body}</span>
  </div>
);

export const MetricInfoPopover: React.FC<MetricInfoPopoverProps> = ({ metricId, label, guide }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useDismissOnOutsideAndEscape(rootRef, open, () => setOpen(false));
  const ariaLabel = `${t("harnessTelemetry.metricInfoExplainPrefix", "Giải thích chỉ số")}: ${label}`;
  const togglePopover = (ev: React.MouseEvent<HTMLButtonElement>) => {
    ev.stopPropagation();
    setOpen((prev) => !prev);
  };

  return (
    <span ref={rootRef} style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <button
        type="button"
        data-testid={`metric-info-btn-${metricId}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        title={ariaLabel}
        onClick={togglePopover}
        style={{
          ...TRIGGER_BTN_STYLE,
          borderColor: open ? "var(--action-primary)" : "var(--border-subtle)",
          color: open ? "var(--action-primary)" : "var(--text-muted)",
        }}
      >
        <BrandIcon name="help" size={ICON_SIZE} strokeWidth={ICON_STROKE_WIDTH} color="currentColor" />
      </button>
      {open && (
        <div
          role="region"
          aria-label={label}
          data-testid={`metric-info-popover-${metricId}`}
          style={POPOVER_CARD_STYLE}
        >
          <div style={{ fontWeight: FONT_WEIGHT_SEMIBOLD, color: "var(--text-primary)", fontSize: "11.5px" }}>
            {label}
          </div>
          <GuideRow heading={t("harnessTelemetry.metricInfoWhat", "Chỉ số này là gì?")} body={guide.what} />
          <GuideRow heading={t("harnessTelemetry.metricInfoGood", "Mức nào là tốt?")} body={guide.good} />
          <GuideRow heading={t("harnessTelemetry.metricInfoTip", "Mẹo cải thiện")} body={guide.tip} />
        </div>
      )}
    </span>
  );
};
