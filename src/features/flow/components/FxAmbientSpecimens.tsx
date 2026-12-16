// @story 17.2, 17.4
// @implements AC-03, AC-06 (Distinct SVG & CSS Specimens for Ambient, 3D & Interactive Presets)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { FX_MINI_CARD_SHELL, FX_STROKE_MONO } from "./fxStageShared";

const RADAR_SIZE = 44;
const MATRIX_DOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export const DotGridMatrixSpecimen: React.FC = () => (
  <div data-specimen="dot-grid-pulse" style={{ display: "grid", gridTemplateColumns: "repeat(4, 14px)", gap: "5px" }}>
    {MATRIX_DOTS.map((i) => (
      <span
        key={i}
        className="cowok-fx-anim-pulse"
        style={{
          width: "5px", height: "5px", borderRadius: "50%", margin: "0 auto",
          backgroundColor: i % 5 === 0 ? "var(--accent-cyan)" : "var(--action-primary)",
          animationDelay: `${(i % 4) * 180}ms`,
        }}
      />
    ))}
  </div>
);

export const OrbitalRingSpecimen: React.FC = () => (
  <div data-specimen="orbital-ring" style={{ position: "relative", width: "68px", height: "44px", display: "flex", alignItems: "center", justifyContent: "center" }}>
    <svg viewBox="0 0 68 44" width="68" height="44" aria-hidden="true">
      <ellipse cx="34" cy="22" rx="28" ry="12" fill="none" stroke="var(--action-primary)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" transform="rotate(-14 34 22)" />
      <circle cx="34" cy="22" r="6" fill="var(--action-primary)" opacity="0.9" />
    </svg>
    <span className="cowok-fx-anim-spin" style={{ position: "absolute", width: "42px", height: "42px", pointerEvents: "none" }}>
      <span style={{ position: "absolute", top: 0, left: "50%", width: "6px", height: "6px", borderRadius: "50%", backgroundColor: "var(--accent-cyan)", transform: "translateX(-50%)" }} />
    </span>
  </div>
);

export const RadarSweepSpecimen: React.FC = () => (
  <div data-specimen="radar-sweep" style={{ position: "relative", width: `${RADAR_SIZE}px`, height: `${RADAR_SIZE}px`, borderRadius: "50%", border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-surface)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
    <div style={{ position: "absolute", inset: "8px", borderRadius: "50%", border: "1px dashed var(--border-default)" }} />
    <div className="cowok-fx-anim-spin" style={{ position: "absolute", inset: 0, background: "conic-gradient(from 0deg, color-mix(in srgb, var(--accent-cyan) 65%, transparent), transparent 95deg)" }} />
    <span style={{ width: "5px", height: "5px", borderRadius: "50%", backgroundColor: "var(--accent-cyan)", position: "relative", zIndex: 1 }} />
  </div>
);

export const HyperframesPlaySpecimen: React.FC = () => (
  <div data-specimen="hyperframes-play" style={{ ...FX_MINI_CARD_SHELL, width: "106px", gap: "6px" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "9.5px", color: "var(--text-primary)", fontWeight: 600 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <BrandIcon name="play" size={10} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
        <span>Play</span>
      </span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: "8.5px", color: "var(--text-muted)" }}>60fps</span>
    </div>
    <div style={{ height: "4px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", overflow: "hidden" }}>
      <div className="cowok-fx-anim-maskclip" style={{ width: "100%", height: "100%", backgroundColor: "var(--action-primary)" }} />
    </div>
  </div>
);

export const HyperframesScrubberSpecimen: React.FC = () => (
  <div data-specimen="hyperframes-scrubber" style={{ ...FX_MINI_CARD_SHELL, width: "108px", gap: "5px" }}>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "8.5px", fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>
      <span>00:00</span>
      <span style={{ color: "var(--accent-cyan)" }}>00:14</span>
    </div>
    <div style={{ position: "relative", height: "4px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-subtle)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <span className="cowok-fx-anim-scrub" style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: "var(--accent-cyan)", border: "2px solid var(--bg-surface)" }} />
    </div>
  </div>
);

export const InteractiveTabsSpecimen: React.FC = () => (
  <div data-specimen="tabs" style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", position: "relative" }}>
    <span className="cowok-fx-anim-switch" style={{ position: "absolute", left: "3px", top: "3px", bottom: "3px", width: "26px", borderRadius: "var(--radius-xs)", backgroundColor: "var(--action-primary)", opacity: 0.9 }} />
    {["A", "B", "C"].map((tab) => (
      <span key={tab} style={{ position: "relative", zIndex: 1, width: "22px", textAlign: "center", fontSize: "9px", fontWeight: 600, color: "var(--text-primary)" }}>{tab}</span>
    ))}
  </div>
);

export const PricingToggleSpecimen: React.FC = () => (
  <div data-specimen="pricing-toggle" style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "9px", fontWeight: 600, color: "var(--text-secondary)" }}>
    <span>1M</span>
    <span style={{ width: "34px", height: "16px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--action-primary)", position: "relative", display: "inline-flex", alignItems: "center", padding: "0 2px" }}>
      <span className="cowok-fx-anim-switch" style={{ width: "11px", height: "11px", borderRadius: "50%", backgroundColor: "var(--action-primary)" }} />
    </span>
    <span style={{ color: "var(--accent-cyan)" }}>1Y</span>
  </div>
);

export const ModalOpenSpecimen: React.FC = () => (
  <div data-specimen="modal-open" style={{ position: "relative", width: "92px", height: "48px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-workspace)", display: "flex", alignItems: "center", justifyContent: "center" }}>
    <div className="cowok-fx-anim-scale" style={{ width: "62px", height: "32px", borderRadius: "var(--radius-xs)", border: "1px solid var(--action-primary)", backgroundColor: "var(--bg-surface)", padding: "5px", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
      <div style={{ height: "4px", width: "65%", borderRadius: "2px", backgroundColor: "var(--text-primary)" }} />
      <div style={{ height: "4px", width: "40%", borderRadius: "2px", backgroundColor: "var(--action-primary)", alignSelf: "flex-end" }} />
    </div>
  </div>
);

export const ShaderSurfaceSpecimen: React.FC<{ id: string }> = ({ id }) => {
  if (id.includes("torus")) {
    return (
      <svg viewBox="0 0 80 46" width="80" height="46" className="cowok-fx-anim-spin" style={{ animationDuration: "6s" }} aria-hidden="true">
        <ellipse cx="40" cy="23" rx="22" ry="11" fill="none" stroke="var(--accent-cyan)" strokeWidth="1.3" />
        <ellipse cx="40" cy="23" rx="16" ry="16" fill="none" stroke="var(--action-primary)" strokeWidth="1" opacity="0.7" />
        <ellipse cx="40" cy="23" rx="10" ry="20" fill="none" stroke="var(--border-strong)" strokeWidth="1" />
      </svg>
    );
  }
  if (id.includes("metaball")) {
    return (
      <div style={{ position: "relative", width: "74px", height: "42px", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span className="cowok-fx-anim-right" style={{ width: "22px", height: "22px", borderRadius: "50%", background: "var(--action-primary)", opacity: 0.85, marginRight: "-6px" }} />
        <span className="cowok-fx-anim-left" style={{ width: "20px", height: "20px", borderRadius: "50%", background: "var(--accent-cyan)", opacity: 0.85 }} />
      </div>
    );
  }
  if (id.includes("thermal")) {
    return (
      <div className="cowok-fx-anim-pulse" style={{ width: "76px", height: "42px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", background: "conic-gradient(from 45deg, var(--action-primary), var(--accent-cyan), var(--state-warning), var(--action-primary))", opacity: 0.85 }} />
    );
  }
  const bg = id.includes("nebula")
    ? "radial-gradient(circle at 30% 40%, color-mix(in srgb, var(--action-primary) 72%, transparent), transparent 58%), radial-gradient(circle at 75% 60%, color-mix(in srgb, var(--state-warning) 55%, transparent), var(--bg-surface))"
    : "radial-gradient(circle at 25% 30%, color-mix(in srgb, var(--accent-cyan) 48%, transparent), transparent 60%), radial-gradient(circle at 75% 70%, color-mix(in srgb, var(--action-primary) 48%, transparent), var(--bg-surface))";
  return (
    <div data-specimen={`shader-${id}`} className="cowok-fx-anim-float" style={{ width: "96px", height: "44px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", background: bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <BrandIcon name="sparkles" size={14} strokeWidth={FX_STROKE_MONO} color="var(--text-primary)" />
    </div>
  );
};
