// @story 17.2, 17.4
// @implements AC-03, AC-06 (Micro-Interaction Mini-Specimens — 36 Distinct Animated Previews)
import React from "react";
import {
  ButtonMicroSpecimens,
  FlowStateMicroSpecimens,
  IconAndInputMicroSpecimens,
  MetricMicroSpecimens,
  OverlayToastMicroSpecimens,
} from "./FxMicroSpecimens";

const BUTTON_MICRO_IDS = new Set([
  "micro-tactile-press", "micro-copy-confirm-morph", "micro-copy-tooltip-snap",
  "micro-hold-to-confirm", "micro-pill-tab-glide", "micro-segmented-pill",
  "micro-spring-switch", "micro-magnetic-cta", "micro-confetti-burst", "micro-ripple-confirm",
]);
const ICON_INPUT_MICRO_IDS = new Set([
  "micro-validation-shake", "micro-floating-label", "micro-focus-glow-input",
  "micro-disclosure-spring", "micro-tooltip-pop", "icon-anim-bell-ring",
  "icon-anim-check-draw", "icon-anim-arrow-nudge", "icon-anim-sparkle-pop",
  "icon-anim-refresh-spin", "icon-anim-heart-pulse", "micro-like-burst",
]);
const FLOW_STATE_MICRO_IDS = new Set([
  "micro-skeleton-shimmer", "micro-drag-reorder-lift",
  "micro-dropdown-scale", "micro-view-crossfade",
]);
const METRIC_MICRO_IDS = new Set([
  "micro-odometer-number-roll", "micro-delta-flash-up", "micro-delta-flash-down",
  "micro-progress-bar-spring", "micro-loading-dots-wave", "micro-text-shimmer",
]);

export const MicroInteractionStage: React.FC<{ id: string }> = ({ id }) => {
  if (BUTTON_MICRO_IDS.has(id)) return <ButtonMicroSpecimens id={id} />;
  if (ICON_INPUT_MICRO_IDS.has(id)) return <IconAndInputMicroSpecimens id={id} />;
  if (FLOW_STATE_MICRO_IDS.has(id)) return <FlowStateMicroSpecimens id={id} />;
  if (METRIC_MICRO_IDS.has(id)) return <MetricMicroSpecimens id={id} />;
  return <OverlayToastMicroSpecimens id={id} />;
};
