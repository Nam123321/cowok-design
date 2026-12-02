// @story 17.2
// @implements AC-06, AC-10 (64px Category-Specific Visual Stage Thumbnails with 100% Semantic CSS Variables & BrandIcon 1.85px)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import type { CatalogMaterialItem } from "../../../lib/validations/material-vault";

const STROKE_MONO = 1.85;

export const FX_STAGE_CSS = `
@keyframes cowokFxStageRight { 0% { transform: translateX(-14px); opacity: 0.25; } 65%,100% { transform: translateX(0); opacity: 1; } }
@keyframes cowokFxStageLeft { 0% { transform: translateX(14px); opacity: 0.25; } 65%,100% { transform: translateX(0); opacity: 1; } }
@keyframes cowokFxStageUp { 0% { transform: translateY(10px); opacity: 0.25; } 65%,100% { transform: translateY(0); opacity: 1; } }
@keyframes cowokFxStageScale { 0% { transform: scale(0.76); opacity: 0.35; } 65%,100% { transform: scale(1); opacity: 1; } }
@keyframes cowokFxStageFade { 0% { opacity: 0.28; } 65%,100% { opacity: 1; } }
@keyframes cowokFxStageLift { 0%,100% { transform: translateY(0); box-shadow: var(--shadow-sm); } 50% { transform: translateY(-5px); box-shadow: var(--shadow-md); } }
@keyframes cowokFxStageTilt { 0%,100% { transform: perspective(120px) rotateY(-10deg) rotateX(6deg); } 50% { transform: perspective(120px) rotateY(10deg) rotateX(-5deg); } }
@keyframes cowokFxStageGlow { 0%,100% { box-shadow: 0 0 0 1px var(--action-primary); } 50% { box-shadow: 0 0 14px 2px var(--action-primary); } }
@keyframes cowokFxStageSweep { 0% { transform: translateX(-115%); } 100% { transform: translateX(165%); } }
@keyframes cowokFxStageFloat { 0%,100% { transform: translateY(2px) scale(0.95); opacity: 0.65; } 50% { transform: translateY(-4px) scale(1.06); opacity: 1; } }
@keyframes cowokFxStageRipple { 0% { transform: scale(0.4); opacity: 0.85; } 100% { transform: scale(2.1); opacity: 0; } }
@keyframes cowokFxStagePulse { 0%,100% { transform: scale(0.96); opacity: 0.8; } 50% { transform: scale(1.05); opacity: 1; } }
.cowok-fx-stage-box {
  position: relative; height: 64px; width: 100%; border-radius: var(--radius-xs);
  border: 1px solid var(--border-subtle); background-color: var(--bg-workspace);
  display: flex; align-items: center; justify-content: center; overflow: hidden;
}
.cowok-fx-stage-dark {
  background: linear-gradient(145deg, var(--bg-overlay-strong) 0%, var(--bg-elevated) 100%);
  border-color: var(--border-strong);
}
.cowok-fx-card:hover .cowok-fx-anim-right, .cowok-fx-card:focus-within .cowok-fx-anim-right, .cowok-fx-card[data-active="true"] .cowok-fx-anim-right { animation: cowokFxStageRight 1.5s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-left, .cowok-fx-card:focus-within .cowok-fx-anim-left, .cowok-fx-card[data-active="true"] .cowok-fx-anim-left { animation: cowokFxStageLeft 1.5s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-up, .cowok-fx-card:focus-within .cowok-fx-anim-up, .cowok-fx-card[data-active="true"] .cowok-fx-anim-up { animation: cowokFxStageUp 1.5s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-scale, .cowok-fx-card:focus-within .cowok-fx-anim-scale, .cowok-fx-card[data-active="true"] .cowok-fx-anim-scale { animation: cowokFxStageScale 1.6s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-fade, .cowok-fx-card:focus-within .cowok-fx-anim-fade, .cowok-fx-card[data-active="true"] .cowok-fx-anim-fade { animation: cowokFxStageFade 1.5s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-lift, .cowok-fx-card:focus-within .cowok-fx-anim-lift, .cowok-fx-card[data-active="true"] .cowok-fx-anim-lift { animation: cowokFxStageLift 1.6s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-tilt, .cowok-fx-card:focus-within .cowok-fx-anim-tilt, .cowok-fx-card[data-active="true"] .cowok-fx-anim-tilt { animation: cowokFxStageTilt 1.8s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-glow, .cowok-fx-card:focus-within .cowok-fx-anim-glow, .cowok-fx-card[data-active="true"] .cowok-fx-anim-glow { animation: cowokFxStageGlow 1.6s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-sweep, .cowok-fx-card:focus-within .cowok-fx-anim-sweep, .cowok-fx-card[data-active="true"] .cowok-fx-anim-sweep { animation: cowokFxStageSweep 1.5s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-float, .cowok-fx-card:focus-within .cowok-fx-anim-float, .cowok-fx-card[data-active="true"] .cowok-fx-anim-float { animation: cowokFxStageFloat 1.8s ease-in-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-ripple, .cowok-fx-card:focus-within .cowok-fx-anim-ripple, .cowok-fx-card[data-active="true"] .cowok-fx-anim-ripple { animation: cowokFxStageRipple 1.4s ease-out infinite; }
.cowok-fx-card:hover .cowok-fx-anim-pulse, .cowok-fx-card:focus-within .cowok-fx-anim-pulse, .cowok-fx-card[data-active="true"] .cowok-fx-anim-pulse { animation: cowokFxStagePulse 1.5s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .cowok-fx-stage-box * { animation: none !important; transition: none !important; }
}
`;

const EntranceDirectionGlyph: React.FC<{ id: string }> = ({ id }) => {
  if (id.includes("left")) {
    return <BrandIcon name="forward" size={12} strokeWidth={STROKE_MONO} color="var(--action-primary)" />;
  }
  if (id.includes("right")) {
    return <BrandIcon name="forward" size={12} strokeWidth={STROKE_MONO} color="var(--action-primary)" style={{ transform: "rotate(180deg)" }} />;
  }
  if (id.includes("up")) {
    return <BrandIcon name="arrow-down" size={12} strokeWidth={STROKE_MONO} color="var(--action-primary)" style={{ transform: "rotate(180deg)" }} />;
  }
  if (id.includes("scale")) {
    return <BrandIcon name="layers" size={12} strokeWidth={STROKE_MONO} color="var(--action-primary)" />;
  }
  return <BrandIcon name="eye" size={12} strokeWidth={STROKE_MONO} color="var(--action-primary)" />;
};

const EntranceStage: React.FC<{ id: string }> = ({ id }) => {
  if (id === "stagger") {
    return (
      <div style={{ display: "flex", gap: "4px", alignItems: "flex-end" }}>
        {[12, 18, 24].map((h, i) => (
          <div key={i} className="cowok-fx-anim-up" style={{ width: "16px", height: `${h}px`, borderRadius: "var(--radius-xs)", backgroundColor: "var(--action-primary)", opacity: 0.72 + i * 0.12 }} />
        ))}
      </div>
    );
  }
  const cls = id.includes("left") ? "cowok-fx-anim-right" : id.includes("right") ? "cowok-fx-anim-left" : id.includes("scale") ? "cowok-fx-anim-scale" : id.includes("up") ? "cowok-fx-anim-up" : "cowok-fx-anim-fade";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
      <div style={{ width: "26px", height: "24px", borderRadius: "var(--radius-xs)", border: "1.5px dashed var(--text-muted)", opacity: 0.5 }} />
      <EntranceDirectionGlyph id={id} />
      <div className={cls} style={{ width: "36px", height: "26px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--action-primary)", boxShadow: "var(--shadow-sm)" }} />
    </div>
  );
};

const HoverStage: React.FC<{ id: string }> = ({ id }) => {
  const isDarkBeam = id.includes("spotlight") || id.includes("sweep");
  const cls = id.includes("tilt") ? "cowok-fx-anim-tilt" : id.includes("lift") ? "cowok-fx-anim-lift" : id.includes("glow") ? "cowok-fx-anim-glow" : "";
  const boxBg = id.includes("glass")
    ? "linear-gradient(135deg, color-mix(in srgb, var(--bg-surface) 75%, transparent), color-mix(in srgb, var(--bg-subtle) 45%, transparent))"
    : "var(--bg-surface)";
  return (
    <div style={{ position: "relative", width: "92px", height: "38px", borderRadius: "var(--radius-sm)", border: "1.5px solid var(--action-primary)", background: boxBg, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 10px", overflow: "hidden" }} className={cls}>
      {isDarkBeam && <div className="cowok-fx-anim-sweep" style={{ position: "absolute", inset: "0 auto 0 0", width: "34px", background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--action-primary) 38%, transparent), transparent)", pointerEvents: "none" }} />}
      <div style={{ width: "34px", height: "8px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--action-primary)", opacity: 0.85 }} />
      <div style={{ width: "14px", height: "14px", borderRadius: "var(--radius-pill)", border: "1.5px solid var(--action-primary)", opacity: 0.8 }} />
    </div>
  );
};

const AmbientDarkStage: React.FC<{ id: string }> = ({ id }) => {
  if (id.includes("aurora")) {
    return (
      <div className="cowok-fx-anim-float" style={{ position: "absolute", inset: "6px", borderRadius: "var(--radius-sm)", background: "radial-gradient(circle at 22% 35%, color-mix(in srgb, var(--accent-cyan) 65%, transparent), transparent 55%), radial-gradient(circle at 78% 65%, color-mix(in srgb, var(--action-primary) 60%, transparent), transparent 55%)" }} />
    );
  }
  if (id.includes("beam")) {
    return (
      <div className="cowok-fx-anim-sweep" style={{ position: "absolute", top: "-10px", bottom: "-10px", width: "36px", transform: "rotate(22deg)", background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent-cyan) 75%, transparent), transparent)" }} />
    );
  }
  if (id.includes("constellation")) {
    return (
      <svg viewBox="0 0 110 48" width="110" height="48" className="cowok-fx-anim-pulse" aria-hidden="true">
        <line x1="18" y1="34" x2="48" y2="14" stroke="var(--action-primary)" strokeWidth="1.2" opacity="0.7" />
        <line x1="48" y1="14" x2="86" y2="28" stroke="var(--action-primary)" strokeWidth="1.2" opacity="0.7" />
        <line x1="48" y1="14" x2="62" y2="38" stroke="var(--accent-cyan)" strokeWidth="1" opacity="0.6" />
        <circle cx="18" cy="34" r="3" fill="var(--accent-cyan)" />
        <circle cx="48" cy="14" r="3.5" fill="var(--action-primary)" />
        <circle cx="86" cy="28" r="3" fill="var(--state-info)" />
        <circle cx="62" cy="38" r="2.5" fill="var(--text-inverse)" />
      </svg>
    );
  }
  if (id.includes("parallax")) {
    return (
      <div style={{ position: "relative", width: "92px", height: "42px" }}>
        <div style={{ position: "absolute", left: "4px", top: "4px", width: "62px", height: "28px", borderRadius: "var(--radius-sm)", backgroundColor: "color-mix(in srgb, var(--action-primary) 32%, transparent)", border: "1px solid var(--border-focus)" }} />
        <div className="cowok-fx-anim-up" style={{ position: "absolute", right: "4px", bottom: "2px", width: "62px", height: "28px", borderRadius: "var(--radius-sm)", backgroundColor: "color-mix(in srgb, var(--action-primary) 78%, transparent)", border: "1px solid var(--accent-cyan)" }} />
      </div>
    );
  }
  return (
    <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
      {[0, 1, 2, 3].map((idx) => (
        <span key={idx} className="cowok-fx-anim-float" style={{ width: `${6 + (idx % 2) * 3}px`, height: `${6 + (idx % 2) * 3}px`, borderRadius: "var(--radius-pill)", backgroundColor: idx % 2 === 0 ? "var(--accent-cyan)" : "var(--action-primary)", boxShadow: "var(--shadow-sm)" }} />
      ))}
    </div>
  );
};

const MicroInteractionStage: React.FC<{ id: string }> = ({ id }) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (id.includes("odometer") || id.includes("delta") || id.includes("kpi")) {
    return (
      <div className="cowok-fx-anim-scale" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 10px", borderRadius: "var(--radius-pill)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", fontSize: "12px", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--action-primary)" }}>
        <span>{formatNumber(42)}</span>
        <BrandIcon name="forward" size={11} strokeWidth={STROKE_MONO} color="currentColor" />
        <span>{`${formatNumber(98)}%`}</span>
      </div>
    );
  }
  if (id.includes("skeleton")) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "5px", width: "92px" }}>
        <div className="cowok-fx-anim-fade" style={{ height: "7px", width: "86%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
        <div className="cowok-fx-anim-fade" style={{ height: "7px", width: "64%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--action-primary)", opacity: 0.45 }} />
      </div>
    );
  }
  if (id.includes("toast") || id.includes("pop")) {
    return (
      <div className="cowok-fx-anim-up" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "4px 9px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", color: "var(--action-primary-fg)", fontSize: "10px", fontWeight: 600 }}>
        <BrandIcon name="check" size={10} strokeWidth={STROKE_MONO} color="currentColor" />
        <span style={{ width: "36px", height: "5px", borderRadius: "var(--radius-xs)", backgroundColor: "currentColor", opacity: 0.8 }} />
      </div>
    );
  }
  return (
    <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      <span className="cowok-fx-anim-ripple" style={{ position: "absolute", width: "34px", height: "24px", borderRadius: "var(--radius-pill)", border: "1.5px solid var(--action-primary)" }} />
      <div className="cowok-fx-anim-pulse" style={{ width: "54px", height: "22px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", opacity: 0.9 }} />
    </div>
  );
};

export const FxVisualStage: React.FC<{ item: CatalogMaterialItem; isActive: boolean }> = ({ item, isActive }) => {
  const isAmbientDark = item.uiGroup === "ambient_particles_3d";
  const stageClass = `cowok-fx-stage-box${isAmbientDark ? " cowok-fx-stage-dark" : ""}`;
  return (
    <div data-testid={`uep-fx-stage-${item.id}`} data-active={isActive ? "true" : "false"} className={stageClass}>
      {item.uiGroup === "entrance_scroll" && <EntranceStage id={item.id} />}
      {item.uiGroup === "hover_pointer" && <HoverStage id={item.id} />}
      {item.uiGroup === "ambient_particles_3d" && <AmbientDarkStage id={item.id} />}
      {item.uiGroup === "micro_interactions" && <MicroInteractionStage id={item.id} />}
    </div>
  );
};
