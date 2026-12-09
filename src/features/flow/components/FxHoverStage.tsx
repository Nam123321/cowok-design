// @story 17.2, 17.4
// @implements AC-03, AC-06 (Interactive Pointer-Reactive Hover Mini-Specimen)
import React, { useState } from "react";
import { FX_MINI_CARD_SHELL } from "./fxStageShared";

const CENTER_RATIO = 0.5;
const FALLBACK_WIDTH_PX = 100;
const FALLBACK_HEIGHT_PX = 64;
const SPOT_ACTIVE_PCT = 32;
const SPOT_IDLE_PCT = 18;
const PERCENT_SCALE = 100;
const BAR_OPACITY = 0.88;
const TILT_X_SCALE = 160;
const TILT_Y_SCALE = 180;
const MAGNETIC_X_SCALE = 120;
const MAGNETIC_Y_SCALE = 80;
const ROUND_TENTH = 10;

interface PointerState {
  rx: number;
  ry: number;
  active: boolean;
}

function resolveHoverIdleClass(id: string, isActive: boolean): string {
  if (isActive) return "";
  if (id.includes("tilt")) return "cowok-fx-anim-tilt";
  if (id.includes("lift")) return "cowok-fx-anim-lift";
  if (id.includes("glow")) return "cowok-fx-anim-glow";
  return "";
}

function resolveHoverTransform(id: string, ptr: PointerState): string | undefined {
  if (!ptr.active) return undefined;
  if (id.includes("tilt")) {
    const rxDeg = Math.round((CENTER_RATIO - ptr.ry) * TILT_X_SCALE) / ROUND_TENTH;
    const ryDeg = Math.round((ptr.rx - CENTER_RATIO) * TILT_Y_SCALE) / ROUND_TENTH;
    return `perspective(180px) rotateX(${rxDeg}deg) rotateY(${ryDeg}deg)`;
  }
  if (id.includes("magnetic")) {
    const tx = Math.round((ptr.rx - CENTER_RATIO) * MAGNETIC_X_SCALE) / ROUND_TENTH;
    const ty = Math.round((ptr.ry - CENTER_RATIO) * MAGNETIC_Y_SCALE) / ROUND_TENTH;
    return `translate3d(${tx}px, ${ty}px, 0)`;
  }
  if (id.includes("lift")) return "translateY(-3px)";
  return undefined;
}

function resolvePointerCoords(ev: React.PointerEvent<HTMLDivElement>): PointerState {
  const rect = ev.currentTarget.getBoundingClientRect();
  const w = rect.width || FALLBACK_WIDTH_PX;
  const h = rect.height || FALLBACK_HEIGHT_PX;
  return {
    rx: Math.max(0, Math.min(1, (ev.clientX - rect.left) / w)),
    ry: Math.max(0, Math.min(1, (ev.clientY - rect.top) / h)),
    active: true,
  };
}

const HoverSpecimenCard: React.FC<{ id: string; ptr: PointerState }> = ({ id, ptr }) => {
  const isSpotlight = id.includes("spotlight") || id.includes("relight");
  const isGlass = id.includes("glass") || id.includes("lens");
  const isSweep = id.includes("sweep") || id.includes("beam");
  const pctX = Math.round(ptr.rx * PERCENT_SCALE);
  const pctY = Math.round(ptr.ry * PERCENT_SCALE);
  const spotStyle: React.CSSProperties = isSpotlight
    ? { backgroundImage: `radial-gradient(56px circle at ${pctX}% ${pctY}%, color-mix(in srgb, var(--action-primary) ${ptr.active ? SPOT_ACTIVE_PCT : SPOT_IDLE_PCT}%, transparent), transparent 72%)` }
    : {};
  return (
    <div
      className={resolveHoverIdleClass(id, ptr.active)}
      style={{
        ...FX_MINI_CARD_SHELL, ...spotStyle, position: "relative", width: "104px", height: "44px",
        borderColor: ptr.active || id.includes("glow") ? "var(--action-primary)" : "var(--border-default)",
        backgroundColor: isGlass ? "color-mix(in srgb, var(--bg-surface) 74%, transparent)" : "var(--bg-surface)",
        backdropFilter: isGlass ? "blur(6px)" : undefined,
        transform: resolveHoverTransform(id, ptr),
        transition: ptr.active ? "transform 60ms linear" : "transform 220ms cubic-bezier(.16,1,.3,1)",
        overflow: "hidden", justifyContent: "space-between",
      }}
    >
      {(isSweep || (ptr.active && id.includes("tilt"))) && (
        <div className={!ptr.active && isSweep ? "cowok-fx-anim-sweep" : undefined} style={{ position: "absolute", inset: 0, background: `radial-gradient(48px circle at ${pctX}% ${pctY}%, color-mix(in srgb, var(--action-primary) 28%, transparent), transparent 72%)`, pointerEvents: "none" }} />
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ width: "38px", height: "6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", opacity: BAR_OPACITY }} />
        <span style={{ width: "12px", height: "12px", borderRadius: "var(--radius-pill)", border: "1.5px solid var(--action-primary)" }} />
      </div>
      <div style={{ height: "4px", width: "68%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
    </div>
  );
};

export const HoverStage: React.FC<{ id: string }> = ({ id }) => {
  const [ptr, setPtr] = useState<PointerState>({ rx: CENTER_RATIO, ry: CENTER_RATIO, active: false });
  return (
    <div
      data-pointer-reactive="true"
      data-pointer-active={ptr.active ? "true" : "false"}
      onPointerMove={(ev) => setPtr(resolvePointerCoords(ev))}
      onPointerLeave={() => setPtr({ rx: CENTER_RATIO, ry: CENTER_RATIO, active: false })}
      style={{ position: "relative", width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <HoverSpecimenCard id={id} ptr={ptr} />
    </div>
  );
};
