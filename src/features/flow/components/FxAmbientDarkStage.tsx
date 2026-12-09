// @story 17.2, 17.4
// @implements AC-03, AC-06 (Ambient, Particles & Shader CSS-Fallback Mini-Specimens)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { FX_STROKE_MONO } from "./fxStageShared";

const SVG_RING_CIRCUMFERENCE = 100.53;
const SHADER_SPECIMEN_RE = /shader|glsl|three/;
const SHADER_ICON_PX = 14;
const RING_PERCENT_SAMPLE = 84;
const ASCII_STEP_MS = 80;
const BOLD_WEIGHT = 700;
const DOT_BASE_PX = 6;
const DOT_ALT_DELTA_PX = 3;
const AMBIENT_DOTS = [0, 1, 2, 3] as const;

const SHADER_STAGE_STYLE: React.CSSProperties = {
  width: "96px",
  height: "44px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  background:
    "radial-gradient(circle at 25% 30%, color-mix(in srgb, var(--accent-cyan) 42%, transparent), transparent 60%), radial-gradient(circle at 75% 70%, color-mix(in srgb, var(--action-primary) 42%, transparent), var(--bg-surface))",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const SvgRingSpecimen: React.FC<{ formattedPct: string }> = ({ formattedPct }) => (
  <div data-specimen="svg-ring" style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
    <svg viewBox="0 0 40 40" width="42" height="42" aria-hidden="true">
      <circle cx="20" cy="20" r="16" fill="none" stroke="var(--border-default)" strokeWidth="3" opacity="0.4" />
      <circle cx="20" cy="20" r="16" fill="none" stroke="var(--accent-cyan)" strokeWidth="3" strokeLinecap="round" strokeDasharray={SVG_RING_CIRCUMFERENCE} strokeDashoffset="16" transform="rotate(-90 20 20)" className="cowok-fx-anim-ringdraw" />
    </svg>
    <span style={{ position: "absolute", fontSize: "9px", fontWeight: BOLD_WEIGHT, fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>{formattedPct}</span>
  </div>
);

const ConstellationSpecimen: React.FC = () => (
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

const AsciiMatrixSpecimen: React.FC = () => {
  const glyphs = ["·", ":", "+", "*", "#", "+", ":", "·"];
  return (
    <div data-specimen="ascii-matrix" style={{ display: "grid", gridTemplateColumns: "repeat(4, 14px)", gap: "2px", fontFamily: "var(--font-mono)", fontSize: "10px", fontWeight: BOLD_WEIGHT, textAlign: "center", color: "var(--accent-cyan)" }}>
      {glyphs.map((g, i) => (
        <span key={i} className="cowok-fx-anim-fade" style={{ animationDelay: `${i * ASCII_STEP_MS}ms` }}>{g}</span>
      ))}
    </div>
  );
};

export const AmbientDarkStage: React.FC<{ id: string }> = ({ id }) => {
  const { locale } = useTranslation();
  const { formatNumber } = useFormatter({ locale });
  if (id.includes("svg-ring") || id.includes("orbital")) {
    return <SvgRingSpecimen formattedPct={`${formatNumber(RING_PERCENT_SAMPLE)}%`} />;
  }
  if (SHADER_SPECIMEN_RE.test(id)) {
    return (
      <div data-specimen="shader-css-fallback" className="cowok-fx-anim-pulse" style={SHADER_STAGE_STYLE}>
        <BrandIcon name="sparkles" size={SHADER_ICON_PX} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
      </div>
    );
  }
  if (id.includes("ascii")) return <AsciiMatrixSpecimen />;
  if (id.includes("aurora")) {
    return <div className="cowok-fx-anim-float" style={{ position: "absolute", inset: "6px", borderRadius: "var(--radius-sm)", background: "radial-gradient(circle at 22% 35%, color-mix(in srgb, var(--accent-cyan) 65%, transparent), transparent 55%), radial-gradient(circle at 78% 65%, color-mix(in srgb, var(--action-primary) 60%, transparent), transparent 55%)" }} />;
  }
  if (id.includes("beam")) {
    return <div className="cowok-fx-anim-sweep" style={{ position: "absolute", top: "-10px", bottom: "-10px", width: "36px", transform: "rotate(22deg)", background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent-cyan) 75%, transparent), transparent)" }} />;
  }
  if (id.includes("constellation")) return <ConstellationSpecimen />;
  return (
    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
      {AMBIENT_DOTS.map((idx) => (
        <span key={idx} className="cowok-fx-anim-float" style={{ width: `${DOT_BASE_PX + (idx % 2) * DOT_ALT_DELTA_PX}px`, height: `${DOT_BASE_PX + (idx % 2) * DOT_ALT_DELTA_PX}px`, borderRadius: "var(--radius-pill)", backgroundColor: idx % 2 === 0 ? "var(--accent-cyan)" : "var(--action-primary)", boxShadow: "var(--shadow-sm)" }} />
      ))}
    </div>
  );
};
