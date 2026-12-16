// @story 17.2, 17.4
// @implements AC-03, AC-06 (Shared FX Stage Styles & Specimen Tokens — 100% Semantic CSS Vars)
import type React from "react";

export const FX_STROKE_MONO = 1.85;

export const FX_MINI_CARD_SHELL: React.CSSProperties = {
  width: "102px",
  padding: "7px 8px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--border-default)",
  backgroundColor: "var(--bg-surface)",
  boxShadow: "var(--shadow-sm)",
  display: "flex",
  flexDirection: "column",
  gap: "5px",
};

export const FX_STAGE_CSS = `
@keyframes cowokFxStageRight { 0% { transform: translateX(-16px); opacity: 0.14; } 55%,100% { transform: translateX(0); opacity: 1; } }
@keyframes cowokFxStageLeft { 0% { transform: translateX(16px); opacity: 0.14; } 55%,100% { transform: translateX(0); opacity: 1; } }
@keyframes cowokFxStageUp { 0% { transform: translateY(14px); opacity: 0.12; } 55%,100% { transform: translateY(0); opacity: 1; } }
@keyframes cowokFxStageScale { 0% { transform: scale(0.76); opacity: 0.2; } 55%,100% { transform: scale(1); opacity: 1; } }
@keyframes cowokFxStageFade { 0% { opacity: 0.12; } 55%,100% { opacity: 1; } }
@keyframes cowokFxStageCharBlur { 0% { opacity: 0.18; filter: blur(5px); transform: translateY(5px); } 55%,100% { opacity: 1; filter: blur(0px); transform: translateY(0); } }
@keyframes cowokFxStageMaskClip { 0% { clip-path: inset(0 88% 0 0); opacity: 0.35; } 55%,100% { clip-path: inset(0 0 0 0); opacity: 1; } }
@keyframes cowokFxStageRingDraw { 0% { stroke-dashoffset: 100.53; } 60%,100% { stroke-dashoffset: 16; } }
@keyframes cowokFxStageLift { 0%,100% { transform: translateY(0); box-shadow: var(--shadow-sm); } 50% { transform: translateY(-5px); box-shadow: var(--shadow-md); } }
@keyframes cowokFxStageTilt { 0%,100% { transform: perspective(140px) rotateY(-9deg) rotateX(6deg); } 50% { transform: perspective(140px) rotateY(9deg) rotateX(-5deg); } }
@keyframes cowokFxStageGlow { 0%,100% { box-shadow: 0 0 0 1px var(--action-primary); } 50% { box-shadow: 0 0 12px 1px var(--action-primary); } }
@keyframes cowokFxStageSweep { 0% { transform: translateX(-120%); } 100% { transform: translateX(180%); } }
@keyframes cowokFxStageFloat { 0%,100% { transform: translateY(3px) scale(0.94); opacity: 0.6; } 50% { transform: translateY(-4px) scale(1.06); opacity: 1; } }
@keyframes cowokFxStageRipple { 0% { transform: scale(0.45); opacity: 0.85; } 100% { transform: scale(2.0); opacity: 0; } }
@keyframes cowokFxStagePulse { 0%,100% { transform: scale(0.95); opacity: 0.82; } 50% { transform: scale(1.05); opacity: 1; } }
@keyframes cowokFxStageSpin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
@keyframes cowokFxStageShake { 0%,100% { transform: translateX(0); } 20%,60% { transform: translateX(-5px); } 40%,80% { transform: translateX(5px); } }
@keyframes cowokFxStageScrub { 0%,100% { transform: translateX(-26px); } 50% { transform: translateX(26px); } }
@keyframes cowokFxStageSwitch { 0%,40% { transform: translateX(0); } 60%,100% { transform: translateX(16px); } }
@keyframes cowokFxStageWave { 0%,100% { transform: translateY(2px); opacity: 0.45; } 50% { transform: translateY(-5px); opacity: 1; } }
@keyframes cowokFxStageBell { 0%,100% { transform: rotate(0deg); } 20% { transform: rotate(15deg); } 40% { transform: rotate(-14deg); } 60% { transform: rotate(9deg); } 80% { transform: rotate(-6deg); } }
@keyframes cowokFxStageHeart { 0%,100% { transform: scale(1); } 22% { transform: scale(1.26); } 42% { transform: scale(0.96); } 62% { transform: scale(1.18); } }
@keyframes cowokFxStageSwipe { 0%,30% { transform: translateX(0); opacity: 1; } 80% { transform: translateX(26px); opacity: 0.25; } 100% { transform: translateX(0); opacity: 1; } }
.cowok-fx-stage-box {
  position: relative; height: 74px; width: 100%; border-radius: var(--radius-xs);
  border: 1px solid var(--border-subtle);
  background-color: var(--bg-workspace);
  background-image: radial-gradient(color-mix(in srgb, var(--border-default) 65%, transparent) 1px, transparent 1px);
  background-size: 10px 10px;
  display: flex; align-items: center; justify-content: center; overflow: hidden;
}
.cowok-fx-stage-dark {
  background: radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--action-primary) 16%, var(--bg-elevated)), var(--bg-elevated));
  border-color: var(--border-strong);
}
.cowok-fx-card-actions {
  opacity: 0; transition: opacity 150ms ease;
}
.cowok-fx-card:hover .cowok-fx-card-actions,
.cowok-fx-card:focus-within .cowok-fx-card-actions,
.cowok-fx-card[data-active="true"] .cowok-fx-card-actions {
  opacity: 1;
}
.cowok-fx-stage-box .cowok-fx-anim-right { animation: cowokFxStageRight 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-left { animation: cowokFxStageLeft 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-up { animation: cowokFxStageUp 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-scale { animation: cowokFxStageScale 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-fade { animation: cowokFxStageFade 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-charblur { animation: cowokFxStageCharBlur 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-maskclip { animation: cowokFxStageMaskClip 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-ringdraw { animation: cowokFxStageRingDraw 2.6s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-lift { animation: cowokFxStageLift 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-tilt { animation: cowokFxStageTilt 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-glow { animation: cowokFxStageGlow 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-sweep { animation: cowokFxStageSweep 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-float { animation: cowokFxStageFloat 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-ripple { animation: cowokFxStageRipple 2.4s ease-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-pulse { animation: cowokFxStagePulse 2.6s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-spin { animation: cowokFxStageSpin 2.6s linear infinite; }
.cowok-fx-stage-box .cowok-fx-anim-shake { animation: cowokFxStageShake 2.2s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-scrub { animation: cowokFxStageScrub 2.4s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-switch { animation: cowokFxStageSwitch 2.2s cubic-bezier(.34,1.56,.64,1) infinite; }
.cowok-fx-stage-box .cowok-fx-anim-wave { animation: cowokFxStageWave 1.2s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-bell { transform-origin: top center; animation: cowokFxStageBell 2s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-heart { animation: cowokFxStageHeart 1.8s ease-in-out infinite; }
.cowok-fx-stage-box .cowok-fx-anim-swipe { animation: cowokFxStageSwipe 2.4s cubic-bezier(.16,1,.3,1) infinite; }
.cowok-fx-card:hover .cowok-fx-anim-right, .cowok-fx-card:focus-within .cowok-fx-anim-right, .cowok-fx-card[data-active="true"] .cowok-fx-anim-right,
.cowok-fx-card:hover .cowok-fx-anim-left, .cowok-fx-card:focus-within .cowok-fx-anim-left, .cowok-fx-card[data-active="true"] .cowok-fx-anim-left,
.cowok-fx-card:hover .cowok-fx-anim-up, .cowok-fx-card:focus-within .cowok-fx-anim-up, .cowok-fx-card[data-active="true"] .cowok-fx-anim-up,
.cowok-fx-card:hover .cowok-fx-anim-scale, .cowok-fx-card:focus-within .cowok-fx-anim-scale, .cowok-fx-card[data-active="true"] .cowok-fx-anim-scale,
.cowok-fx-card:hover .cowok-fx-anim-fade, .cowok-fx-card:focus-within .cowok-fx-anim-fade, .cowok-fx-card[data-active="true"] .cowok-fx-anim-fade,
.cowok-fx-card:hover .cowok-fx-anim-charblur, .cowok-fx-card:focus-within .cowok-fx-anim-charblur, .cowok-fx-card[data-active="true"] .cowok-fx-anim-charblur,
.cowok-fx-card:hover .cowok-fx-anim-maskclip, .cowok-fx-card:focus-within .cowok-fx-anim-maskclip, .cowok-fx-card[data-active="true"] .cowok-fx-anim-maskclip,
.cowok-fx-card:hover .cowok-fx-anim-ringdraw, .cowok-fx-card:focus-within .cowok-fx-anim-ringdraw, .cowok-fx-card[data-active="true"] .cowok-fx-anim-ringdraw,
.cowok-fx-card:hover .cowok-fx-anim-lift, .cowok-fx-card:focus-within .cowok-fx-anim-lift, .cowok-fx-card[data-active="true"] .cowok-fx-anim-lift,
.cowok-fx-card:hover .cowok-fx-anim-tilt, .cowok-fx-card:focus-within .cowok-fx-anim-tilt, .cowok-fx-card[data-active="true"] .cowok-fx-anim-tilt,
.cowok-fx-card:hover .cowok-fx-anim-glow, .cowok-fx-card:focus-within .cowok-fx-anim-glow, .cowok-fx-card[data-active="true"] .cowok-fx-anim-glow,
.cowok-fx-card:hover .cowok-fx-anim-sweep, .cowok-fx-card:focus-within .cowok-fx-anim-sweep, .cowok-fx-card[data-active="true"] .cowok-fx-anim-sweep,
.cowok-fx-card:hover .cowok-fx-anim-float, .cowok-fx-card:focus-within .cowok-fx-anim-float, .cowok-fx-card[data-active="true"] .cowok-fx-anim-float,
.cowok-fx-card:hover .cowok-fx-anim-ripple, .cowok-fx-card:focus-within .cowok-fx-anim-ripple, .cowok-fx-card[data-active="true"] .cowok-fx-anim-ripple,
.cowok-fx-card:hover .cowok-fx-anim-pulse, .cowok-fx-card:focus-within .cowok-fx-anim-pulse, .cowok-fx-card[data-active="true"] .cowok-fx-anim-pulse {
  animation-duration: 1.4s;
}
[data-reduced-motion="true"] .cowok-fx-stage-box * {
  animation: none !important; transition: none !important;
}
@media (prefers-reduced-motion: reduce) {
  .cowok-fx-stage-box * { animation: none !important; transition: none !important; }
}
`;
