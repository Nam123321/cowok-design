// @story 17.2, 17.4
// @implements AC-03, AC-06 (Ambient, Particles & Shader CSS-Fallback Mini-Specimens — Unique Per Preset)
import React from "react";
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import {
  DotGridMatrixSpecimen,
  HyperframesPlaySpecimen,
  HyperframesScrubberSpecimen,
  InteractiveTabsSpecimen,
  ModalOpenSpecimen,
  OrbitalRingSpecimen,
  PricingToggleSpecimen,
  RadarSweepSpecimen,
  ShaderSurfaceSpecimen,
} from "./FxAmbientSpecimens";

const SVG_RING_CIRCUMFERENCE = 100.53;
const RING_PERCENT_SAMPLE = 84;
const COUNTER_SAMPLE = 1248;
const ASCII_STEP_MS = 80;
const BOLD_WEIGHT = 700;
const AMBIENT_PARTICLE_SPOTS = [
  { x: 14, y: 12, r: 5, c: "var(--accent-cyan)" },
  { x: 38, y: 28, r: 7, c: "var(--action-primary)" },
  { x: 64, y: 14, r: 4, c: "var(--accent-cyan)" },
  { x: 84, y: 30, r: 6, c: "var(--state-info)" },
] as const;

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

  if (id === "svg-ring-arc-draw") return <SvgRingSpecimen formattedPct={`${formatNumber(RING_PERCENT_SAMPLE)}%`} />;
  if (id === "orbital-ring") return <OrbitalRingSpecimen />;
  if (id === "radar-sweep") return <RadarSweepSpecimen />;
  if (id === "hyperframes-play") return <HyperframesPlaySpecimen />;
  if (id === "hyperframes-scrubber") return <HyperframesScrubberSpecimen />;
  if (id === "tabs") return <InteractiveTabsSpecimen />;
  if (id === "pricing-toggle") return <PricingToggleSpecimen />;
  if (id === "modal-open") return <ModalOpenSpecimen />;
  if (id === "dot-grid-pulse") return <DotGridMatrixSpecimen />;
  if (id === "constellation") return <ConstellationSpecimen />;
  if (id === "beam") {
    return <div data-specimen="beam" className="cowok-fx-anim-sweep" style={{ position: "absolute", top: "-10px", bottom: "-10px", width: "36px", transform: "rotate(22deg)", background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent-cyan) 75%, transparent), transparent)" }} />;
  }
  if (id === "aurora") {
    return <div data-specimen="aurora" className="cowok-fx-anim-float" style={{ position: "absolute", inset: "6px", borderRadius: "var(--radius-sm)", background: "radial-gradient(circle at 22% 35%, color-mix(in srgb, var(--accent-cyan) 65%, transparent), transparent 55%), radial-gradient(circle at 78% 65%, color-mix(in srgb, var(--action-primary) 60%, transparent), transparent 55%)" }} />;
  }
  if (id === "mesh-gradient-drift") {
    return <div data-specimen="mesh-gradient-drift" className="cowok-fx-anim-pulse" style={{ width: "96px", height: "44px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", background: "linear-gradient(125deg, color-mix(in srgb, var(--action-primary) 55%, transparent), color-mix(in srgb, var(--accent-cyan) 42%, transparent), color-mix(in srgb, var(--state-info) 45%, transparent))" }} />;
  }
  if (id === "counter") {
    return (
      <div data-specimen="counter" className="cowok-fx-anim-scale" style={{ padding: "4px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", fontFamily: "var(--font-mono)", fontSize: "13px", fontWeight: BOLD_WEIGHT, fontVariantNumeric: "tabular-nums", color: "var(--accent-cyan)" }}>
        {formatNumber(COUNTER_SAMPLE)}
      </div>
    );
  }
  if (id.includes("ascii")) return <AsciiMatrixSpecimen />;
  if (/silk|nebula|thermal|metaball|torus|shader|glsl|three/.test(id)) return <ShaderSurfaceSpecimen id={id} />;

  return (
    <div data-specimen="particles" style={{ position: "relative", width: "100px", height: "42px" }}>
      {AMBIENT_PARTICLE_SPOTS.map((p, idx) => (
        <span key={idx} className="cowok-fx-anim-float" style={{ position: "absolute", left: `${p.x}px`, top: `${p.y}px`, width: `${p.r}px`, height: `${p.r}px`, borderRadius: "50%", backgroundColor: p.c, animationDelay: `${idx * 220}ms` }} />
      ))}
    </div>
  );
};
