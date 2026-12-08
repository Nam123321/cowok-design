// @story 17.2, 17.4
// @implements AC-03, AC-06 (Micro-Interaction Mini-Specimens)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { FX_MINI_CARD_SHELL, FX_STROKE_MONO } from "./fxStageShared";

const SAMPLE_KPI_START = 42;
const SAMPLE_KPI_END = 98;
const ARROW_ICON_PX = 11;
const CHECK_ICON_PX = 10;
const BOLD_WEIGHT = 700;
const SEMIBOLD_WEIGHT = 600;
const TOAST_BAR_OPACITY = 0.8;

export const MicroInteractionStage: React.FC<{ id: string }> = ({ id }) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (id.includes("odometer") || id.includes("delta") || id.includes("kpi")) {
    return (
      <div className="cowok-fx-anim-scale" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 10px", borderRadius: "var(--radius-pill)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", fontSize: "12px", fontWeight: BOLD_WEIGHT, fontVariantNumeric: "tabular-nums", color: "var(--action-primary)" }}>
        <span>{formatNumber(SAMPLE_KPI_START)}</span>
        <BrandIcon name="forward" size={ARROW_ICON_PX} strokeWidth={FX_STROKE_MONO} color="currentColor" />
        <span>{`${formatNumber(SAMPLE_KPI_END)}%`}</span>
      </div>
    );
  }
  if (id.includes("skeleton") || id.includes("shimmer")) {
    return (
      <div style={{ ...FX_MINI_CARD_SHELL, width: "96px" }}>
        <div className="cowok-fx-anim-fade" style={{ height: "6px", width: "86%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
        <div className="cowok-fx-anim-fade" style={{ height: "6px", width: "60%", borderRadius: "var(--radius-xs)", backgroundColor: "color-mix(in srgb, var(--action-primary) 55%, transparent)" }} />
      </div>
    );
  }
  if (id.includes("toast") || id.includes("pop")) {
    return (
      <div className="cowok-fx-anim-up" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 9px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10px", fontWeight: SEMIBOLD_WEIGHT }}>
        <BrandIcon name="check" size={CHECK_ICON_PX} strokeWidth={FX_STROKE_MONO} color="currentColor" />
        <span style={{ width: "36px", height: "5px", borderRadius: "var(--radius-xs)", backgroundColor: "currentColor", opacity: TOAST_BAR_OPACITY }} />
      </div>
    );
  }
  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      <span className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "38px", height: "24px", borderRadius: "var(--radius-pill)", border: "1.5px solid var(--action-primary)" }} />
      <div className="cowok-fx-anim-pulse" style={{ padding: "4px 12px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "9.5px", fontWeight: SEMIBOLD_WEIGHT }}>CTA</div>
    </div>
  );
};
