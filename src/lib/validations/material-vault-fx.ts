// @story 17.2, 17.4
// @implements AC-01, AC-02, AC-04, AC-05
import { ParametricFxOverrideSchema } from "./fx-parametric";
import {
  FxStackEntrySchema,
  parseRustMotionAttr,
  resolveDefaultParamSpecsForFx,
  validateFxOverrideAgainstSpecs,
  type CatalogMaterialItem,
  type EditPlaneSurface,
  type FxChannel,
  type FxStackEntry,
  type FxUiGroup,
} from "./material-vault-schemas";

export type FxChannelSelectionMode = "exclusive" | "multi";

export const MAX_MULTI_CHANNEL_FX = 3;

export const FX_CHANNEL_SELECTION_MODE: Readonly<Record<FxChannel, FxChannelSelectionMode>> = {
  entrance: "exclusive",
  hover: "exclusive",
  border_glow: "exclusive",
  ambient_particles_3d: "exclusive",
  data_interactive: "multi",
  combo: "exclusive",
};

export type FxCardActionKind = "active" | "replace" | "combine" | "select" | "limit";

export interface FxCardActionState {
  kind: FxCardActionKind;
  replacedEntry?: FxStackEntry;
}

function toFxStackEntry(item: CatalogMaterialItem): FxStackEntry {
  return {
    channel: item.fxChannel,
    fxId: item.id,
    cssVars: item.cssVars ?? {},
    motionAttr: item.motionAttr,
    microAttr: item.microAttr,
    iconAnimAttr: item.iconAnimAttr,
  };
}

/**
 * Resolves whether toggling an FX card activates, replaces an exclusive sibling in the same channel,
 * stacks orthogonally / multi-combines (`data_interactive`), or hits the per-channel cap.
 */
export function resolveFxCardActionState(
  item: Pick<CatalogMaterialItem, "id" | "fxChannel">,
  activeStack: readonly FxStackEntry[],
): FxCardActionState {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return { kind: "active" };
  }
  const mode = FX_CHANNEL_SELECTION_MODE[item.fxChannel];
  const sameChannelEntries = activeStack.filter((entry) => entry.channel === item.fxChannel);
  if (mode === "exclusive") {
    if (sameChannelEntries.length > 0) {
      return { kind: "replace", replacedEntry: sameChannelEntries[0] };
    }
    return { kind: activeStack.length > 0 ? "combine" : "select" };
  }
  if (sameChannelEntries.length >= MAX_MULTI_CHANNEL_FX) {
    return { kind: "limit" };
  }
  return { kind: "combine" };
}

/**
 * Applies deterministic mutual-exclusion (`exclusive` channels) vs bounded multi-combine (`data_interactive`)
 * rules when toggling an effect card on a component.
 */
export function applyFxToggleWithRules(
  activeStack: readonly FxStackEntry[],
  item: CatalogMaterialItem,
): FxStackEntry[] {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return activeStack.filter((entry) => entry.fxId !== item.id);
  }
  const mode = FX_CHANNEL_SELECTION_MODE[item.fxChannel];
  if (mode === "exclusive") {
    return [...activeStack.filter((entry) => entry.channel !== item.fxChannel), toFxStackEntry(item)];
  }
  const sameChannelCount = activeStack.filter((entry) => entry.channel === item.fxChannel).length;
  if (sameChannelCount >= MAX_MULTI_CHANNEL_FX) {
    return [...activeStack];
  }
  return [...activeStack, toFxStackEntry(item)];
}

/**
 * Produces a non-mutating hover preview FX stack obeying the same channel exclusion/multi-combine rules.
 */
export function applyFxPreviewWithRules(
  activeStack: readonly FxStackEntry[],
  item: CatalogMaterialItem,
): FxStackEntry[] {
  if (activeStack.some((entry) => entry.fxId === item.id)) {
    return [...activeStack];
  }
  return applyFxToggleWithRules(activeStack, item);
}

type FxSeedTuple = readonly [string, string, string, FxChannel, FxUiGroup, string, string | undefined, "MIT" | "INTERNAL", readonly EditPlaneSurface[], readonly string[], string | undefined, Record<string, string>];
const APP_ONLY: readonly EditPlaneSurface[] = ["fe-app"];
const BOTH_SURFACES: readonly EditPlaneSurface[] = ["fe-app", "slide-deck"];

const FX_CATALOG_SEEDS: readonly FxSeedTuple[] = [
  ["reveal", "reveal", "smooth fade reveal", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "kpi", "chart", "table", "slide"], 'data-cowok-motion="reveal"', { "--cowok-fx-dur": "480ms", "--cowok-fx-ease": "cubic-bezier(.16,1,.3,1)" }],
  ["reveal-up", "revealUp", "rise upward reveal", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "kpi", "chart", "table", "slide"], 'data-cowok-motion="reveal-up"', { "--cowok-fx-ty": "14px", "--cowok-fx-dur": "480ms" }],
  ["reveal-left", "revealLeft", "slide in from left", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "slide"], 'data-cowok-motion="reveal-left"', { "--cowok-fx-tx": "-16px", "--cowok-fx-dur": "480ms" }],
  ["reveal-right", "revealRight", "slide in from right", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "section", "slide"], 'data-cowok-motion="reveal-right"', { "--cowok-fx-tx": "16px", "--cowok-fx-dur": "480ms" }],
  ["scale-in", "scaleIn", "subtle zoom scale in", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["card", "kpi", "chart", "modal", "badge", "slide"], 'data-cowok-motion="scale-in"', { "--cowok-fx-scale": "0.95", "--cowok-fx-dur": "420ms" }],
  ["stagger", "stagger", "staggered cascade entrance", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "grid", "list", "kpi", "card", "slide"], 'data-cowok-motion="stagger"', { "--cowok-fx-stagger": "60ms", "--cowok-fx-dur": "480ms" }],
  ["blur-fade-in", "blurFadeIn", "editorial soft blur fade", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "card", "section", "slide"], 'data-cowok-motion="reveal"', { "--cowok-fx-blur": "6px", "--cowok-fx-dur": "520ms" }],
  ["clip-wipe-x", "clipWipeX", "horizontal editorial clip wipe", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "chart", "media", "slide"], 'data-cowok-motion="reveal-left"', { "--cowok-fx-dur": "560ms" }],
  ["parallax", "parallax", "scroll depth parallax layer", "entrance", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["hero", "section", "media", "card"], 'data-cowok-motion="parallax"', { "--cowok-parallax-depth": "16px" }],
  ["scroll-progress", "scrollProgress", "top reading scroll progress bar", "entrance", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["nav", "header", "section"], 'data-cowok-motion="scroll-progress"', { "--cowok-scroll-height": "3px" }],
  ["carousel-x", "carouselX", "horizontal rolling carousel track", "data_interactive", "entrance_scroll", "rolling_x", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "card", "media", "testimonial", "slide"], 'data-cowok-flow="carousel-x"', { "--cowok-carousel-gap": "16px", "--cowok-carousel-snap": "start" }],
  ["marquee-x", "marqueeX", "continuous horizontal marquee ribbon", "ambient_particles_3d", "entrance_scroll", "rolling_x", undefined, "INTERNAL", BOTH_SURFACES, ["collection", "badge", "logo-strip", "card", "slide"], 'data-cowok-flow="marquee-x"', { "--cowok-marquee-dur": "24s", "--cowok-marquee-gap": "16px" }],
  ["sticky-stack-y", "stickyStackY", "vertical sticky overlapping card stack", "entrance", "entrance_scroll", "rolling_y", undefined, "INTERNAL", APP_ONLY, ["collection", "card", "section"], 'data-cowok-flow="sticky-stack-y"', { "--cowok-stack-top": "64px", "--cowok-stack-step": "18px" }],
  ["scroll-step-y", "scrollStepY", "stepped vertical scrollytelling cadence", "entrance", "entrance_scroll", "rolling_y", undefined, "INTERNAL", APP_ONLY, ["collection", "section", "card"], 'data-cowok-flow="scroll-step-y"', { "--cowok-step-gap": "32px" }],
  ["tilt", "tilt", "gentle pointer tilt", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "kpi", "media", "pricing"], 'data-cowok-motion="tilt"', { "--cowok-tilt-max": "7deg" }],
  ["tilt-3d", "tilt3d", "3d perspective tilt with specular glare", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "hero", "media", "pricing"], 'data-cowok-motion="tilt-3d"', { "--cowok-tilt-max": "11deg", "--cowok-glare-opacity": "0.22" }],
  ["magnetic", "magnetic", "magnetic cursor attraction", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["button", "badge", "icon", "nav"], 'data-cowok-motion="magnetic"', { "--cowok-magnetic-pull": "10px" }],
  ["spotlight", "spotlight", "cursor-following radial spotlight", "hover", "hover_pointer", "pointer", undefined, "INTERNAL", APP_ONLY, ["card", "hero", "kpi", "pricing", "section"], 'data-cowok-motion="spotlight"', { "--cowok-spot-radius": "280px" }],
  ["glow-border", "glowBorder", "soft accent halo border glow", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "kpi", "button", "pricing", "modal", "slide"], 'data-cowok-motion="glow-border"', { "--cowok-glow-spread": "36px" }],
  ["hover-lift", "hoverLift", "tactile hover elevation lift", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["card", "kpi", "button", "pricing"], undefined, { "--cowok-hover-ty": "-4px", "--cowok-fx-dur": "180ms" }],
  ["border-beam", "borderBeam", "travelling accent border beam", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "pricing", "button", "slide"], 'data-cowok-motion="glow-border"', { "--cowok-beam-dur": "4s" }],
  ["shimmer-sweep", "shimmerSweep", "diagonal light shimmer sweep", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["button", "badge", "card", "slide"], undefined, { "--cowok-shimmer-dur": "2.6s" }],
  ["focus-ring-pulse", "focusRingPulse", "accessible focus ring glow", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", APP_ONLY, ["button", "input", "nav", "card"], undefined, { "--cowok-focus-offset": "2px" }],
  ["card-dock-zoom", "cardDockZoom", "smooth hover scale zoom", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["card", "icon", "media", "nav"], undefined, { "--cowok-hover-scale": "1.03" }],
  ["underline-slide", "underlineSlide", "sliding editorial link underline", "hover", "hover_pointer", "hover", undefined, "INTERNAL", APP_ONLY, ["nav", "button", "text", "link"], undefined, { "--cowok-fx-dur": "200ms" }],
  ["glass-refract", "glassRefract", "frosted glass backdrop sheen", "border_glow", "hover_pointer", "border", undefined, "INTERNAL", BOTH_SURFACES, ["card", "modal", "nav", "badge", "slide"], undefined, { "--cowok-glass-blur": "12px" }],
  ["beam", "beam", "flowing SVG connector beam", "ambient_particles_3d", "ambient_particles_3d", "svg_flow", undefined, "INTERNAL", BOTH_SURFACES, ["section", "hero", "diagram", "card", "slide"], 'data-cowok-motion="beam"', { "--cowok-beam-dur": "3.2s" }],
  ["constellation", "constellation", "interactive constellation node mesh", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], 'data-cowok-motion="constellation"', { "--cowok-particle-count": "32" }],
  ["particles", "particles", "ambient floating particles", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], 'data-cowok-motion="particles"', { "--cowok-particle-count": "32" }],
  ["aurora", "aurora", "soft animated aurora glow field", "ambient_particles_3d", "ambient_particles_3d", "canvas", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "card", "slide"], 'data-cowok-motion="aurora"', { "--cowok-aurora-alpha": "0.22" }],
  ["dot-grid-pulse", "dotGridPulse", "architectural dot matrix background", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "card", "slide"], undefined, { "--cowok-grid-gap": "20px" }],
  ["mesh-gradient-drift", "meshGradientDrift", "slow ambient gradient drift", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "slide"], undefined, { "--cowok-drift-dur": "12s" }],
  ["orbital-ring", "orbitalRing", "subtle orbital accent ring", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "icon", "badge", "slide"], undefined, { "--cowok-orbit-dur": "14s" }],
  ["radar-sweep", "radarSweep", "telemetry radar sweep accent", "ambient_particles_3d", "ambient_particles_3d", "ambient", undefined, "INTERNAL", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], undefined, { "--cowok-radar-dur": "4.5s" }],
  ["hyperframes-play", "hyperframesPlay", "storyboard replay controller", "data_interactive", "ambient_particles_3d", "storyboard", undefined, "INTERNAL", BOTH_SURFACES, ["section", "media", "button", "slide"], 'data-cowok-motion="hyperframes-play"', { "--cowok-hf-dur": "1200ms" }],
  ["hyperframes-scrubber", "hyperframesScrubber", "interactive storyboard timeline scrubber", "data_interactive", "ambient_particles_3d", "storyboard", undefined, "INTERNAL", BOTH_SURFACES, ["section", "media", "input", "slide"], 'data-cowok-motion="hyperframes-scrubber"', { "--cowok-hf-progress": "0" }],
  ["tabs", "tabs", "interactive segmented tab panels", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["nav", "section", "card", "table"], 'data-cowok-motion="tabs"', { "--cowok-fx-dur": "220ms" }],
  ["pricing-toggle", "pricingToggle", "monthly and annual pricing switch", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["pricing", "button", "section"], 'data-cowok-motion="pricing-toggle"', { "--cowok-fx-dur": "240ms" }],
  ["modal-open", "modalOpen", "modal dialog open transition", "data_interactive", "ambient_particles_3d", "interactive", undefined, "INTERNAL", APP_ONLY, ["button", "modal", "card"], 'data-cowok-motion="modal-open"', { "--cowok-fx-dur": "200ms" }],
  ["counter", "counter", "animated KPI numeric count-up", "data_interactive", "ambient_particles_3d", "kpi", undefined, "INTERNAL", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], 'data-cowok-motion="counter"', { "--cowok-counter-dur": "760ms" }],
  ["micro-tactile-press", "microTactilePress", "springy tactile button press scale", "hover", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "badge", "card", "nav"], 'data-cowok-micro="tactile-press"', { "--cowok-press-scale": "0.97", "--cowok-fx-dur": "140ms" }],
  ["micro-copy-confirm-morph", "microCopyConfirm", "copy button checkmark confirm morph", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "icon", "badge"], 'data-cowok-micro="copy-confirm"', { "--cowok-fx-dur": "220ms" }],
  ["micro-hold-to-confirm", "microHoldConfirm", "press and hold progress fill confirmation", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button"], 'data-cowok-micro="hold-confirm"', { "--cowok-hold-dur": "900ms" }],
  ["micro-pill-tab-glide", "microPillGlide", "gliding active pill tab indicator", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["nav", "button", "tabs"], 'data-cowok-micro="pill-glide"', { "--cowok-fx-dur": "240ms" }],
  ["micro-ripple-confirm", "microRippleConfirm", "crisp radial click confirmation ring", "hover", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "card", "icon"], 'data-cowok-micro="ripple-confirm"', { "--cowok-fx-dur": "360ms" }],
  ["micro-validation-shake", "microValidationShake", "horizontal micro-shake on validation error", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["input", "form", "button"], 'data-cowok-micro="validation-shake"', { "--cowok-fx-dur": "320ms" }],
  ["micro-floating-label", "microFloatingLabel", "smooth floating input label focus lift", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["input", "form"], 'data-cowok-micro="floating-label"', { "--cowok-fx-dur": "180ms" }],
  ["micro-text-shimmer", "microTextShimmer", "subtle live status text shimmer", "ambient_particles_3d", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", BOTH_SURFACES, ["badge", "text", "kpi", "slide"], 'data-cowok-micro="text-shimmer"', { "--cowok-shimmer-dur": "2.2s" }],
  ["micro-disclosure-spring", "microDisclosureSpring", "smooth accordion disclosure expand", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["card", "section", "list", "table"], 'data-cowok-micro="disclosure-spring"', { "--cowok-fx-dur": "240ms" }],
  ["micro-tooltip-pop", "microTooltipPop", "crisp spring tooltip popover entrance", "hover", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["button", "icon", "badge", "kpi"], 'data-cowok-micro="tooltip-pop"', { "--cowok-fx-dur": "160ms" }],
  ["micro-odometer-number-roll", "microOdometerRoll", "tabular-nums vertical digit odometer roll", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "chart", "pricing", "table", "slide"], 'data-cowok-micro="odometer-roll"', { "--cowok-fx-dur": "420ms" }],
  ["micro-delta-flash-up", "microDeltaFlashUp", "positive KPI delta pulse highlight", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "badge", "table", "slide"], 'data-cowok-micro="delta-flash-up"', { "--cowok-fx-dur": "520ms" }],
  ["micro-delta-flash-down", "microDeltaFlashDown", "negative KPI delta alert pulse", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "badge", "table", "slide"], 'data-cowok-micro="delta-flash-down"', { "--cowok-fx-dur": "520ms" }],
  ["micro-progress-bar-spring", "microProgressSpring", "smooth spring progress fill animation", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], 'data-cowok-micro="progress-spring"', { "--cowok-fx-dur": "480ms" }],
  ["icon-anim-bell-ring", "iconBellRing", "hover notification bell swing", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "nav", "badge"], 'data-cowok-icon-anim="bell-ring"', { "--cowok-icon-dur": "420ms" }],
  ["icon-anim-check-draw", "iconCheckDraw", "stroke-dashoffset checkmark draw", "entrance", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "badge", "slide"], 'data-cowok-icon-anim="check-draw"', { "--cowok-icon-dur": "360ms" }],
  ["icon-anim-arrow-nudge", "iconArrowNudge", "directional arrow hover nudge", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button", "nav", "card"], 'data-cowok-icon-anim="arrow-nudge"', { "--cowok-icon-dur": "200ms" }],
  ["icon-anim-sparkle-pop", "iconSparklePop", "AI sparkle gentle rotate and scale pop", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", BOTH_SURFACES, ["icon", "button", "badge", "slide"], 'data-cowok-icon-anim="sparkle-pop"', { "--cowok-icon-dur": "320ms" }],
  ["icon-anim-refresh-spin", "iconRefreshSpin", "single crisp refresh icon turn", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button"], 'data-cowok-icon-anim="refresh-spin"', { "--cowok-icon-dur": "460ms" }],
  ["icon-anim-heart-pulse", "iconHeartPulse", "favorite heart double-beat pulse", "hover", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["icon", "button", "badge"], 'data-cowok-icon-anim="heart-pulse"', { "--cowok-icon-dur": "380ms" }],
  ["micro-toast-stack-glide", "microToastStack", "stacked toast glide entrance physics", "entrance", "micro_interactions", "toast_drawer_physics", "emilkowalski/sonner", "MIT", APP_ONLY, ["modal", "badge", "card"], 'data-cowok-micro="toast-stack"', { "--cowok-fx-dur": "260ms" }],
  ["micro-drawer-sheet-spring", "microDrawerSpring", "smooth bottom or side drawer sheet spring", "entrance", "micro_interactions", "toast_drawer_physics", "emilkowalski/vaul", "MIT", APP_ONLY, ["modal", "drawer", "card"], 'data-cowok-micro="drawer-spring"', { "--cowok-fx-dur": "300ms" }],
  ["micro-badge-status-ping", "microStatusPing", "live status indicator subtle ping", "ambient_particles_3d", "micro_interactions", "toast_drawer_physics", "emilkowalski/sonner", "MIT", BOTH_SURFACES, ["badge", "kpi", "nav", "slide"], 'data-cowok-micro="status-ping"', { "--cowok-fx-dur": "1.8s" }],
  ["micro-swipe-dismiss-snap", "microSwipeSnap", "snappy swipe-to-dismiss card physics", "data_interactive", "micro_interactions", "toast_drawer_physics", "emilkowalski/vaul", "MIT", APP_ONLY, ["modal", "card", "drawer"], 'data-cowok-micro="swipe-snap"', { "--cowok-fx-dur": "240ms" }],
  ["micro-spring-switch", "microSpringSwitch", "springy toggle switch overshoot detent", "data_interactive", "micro_interactions", "button_press", "juandinella/microinteractions.dev", "MIT", APP_ONLY, ["button", "form", "input", "card"], 'data-cowok-micro="spring-switch"', { "--cowok-fx-dur": "220ms" }],
  ["micro-magnetic-cta", "microMagneticCta", "subtle magnetic CTA pointer snap detent", "data_interactive", "micro_interactions", "button_press", "ibelick/motion-primitives", "MIT", APP_ONLY, ["button", "hero", "card"], 'data-cowok-micro="magnetic-cta"', { "--cowok-fx-dur": "200ms" }],
  ["micro-confetti-burst", "microConfettiBurst", "celebratory radial micro-confetti spark burst", "data_interactive", "micro_interactions", "button_press", "emilkowalski/sonner", "MIT", BOTH_SURFACES, ["button", "badge", "kpi", "slide"], 'data-cowok-micro="confetti-burst"', { "--cowok-fx-dur": "480ms" }],
  ["micro-like-burst", "microLikeBurst", "favorite heart ring burst micro-feedback", "data_interactive", "micro_interactions", "icon_morph", "pqoqubbw/icons", "MIT", APP_ONLY, ["button", "icon", "card"], 'data-cowok-micro="like-burst"', { "--cowok-fx-dur": "380ms" }],
  ["micro-segmented-pill", "microSegmentedPill", "spring-gliding active segmented switcher indicator", "data_interactive", "micro_interactions", "button_press", "ibelick/motion-primitives", "MIT", APP_ONLY, ["nav", "tabs", "button", "pricing"], 'data-cowok-micro="segmented-pill"', { "--cowok-fx-dur": "260ms" }],
  ["micro-focus-glow-input", "microFocusGlowInput", "adaptive soft halo focus ring on text fields", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", APP_ONLY, ["input", "form", "card"], 'data-cowok-micro="focus-glow-input"', { "--cowok-fx-dur": "200ms" }],
  ["micro-copy-tooltip-snap", "microCopyTooltipSnap", "instant copy morph with floating confirmation snap", "data_interactive", "micro_interactions", "input_feedback", "emilkowalski/sonner", "MIT", APP_ONLY, ["button", "icon", "card"], 'data-cowok-micro="copy-tooltip-snap"', { "--cowok-fx-dur": "240ms" }],
  ["micro-loading-dots-wave", "microLoadingDotsWave", "staggered 3-dot rhythmic pulse indicator", "data_interactive", "micro_interactions", "number_kpi", "barvian/number-flow", "MIT", BOTH_SURFACES, ["badge", "button", "card", "slide"], 'data-cowok-micro="loading-dots-wave"', { "--cowok-fx-dur": "900ms" }],
  ["micro-skeleton-shimmer", "microSkeletonShimmer", "animated card and table skeleton loading shimmer", "data_interactive", "micro_interactions", "input_feedback", "ibelick/motion-primitives", "MIT", BOTH_SURFACES, ["card", "table", "list", "kpi", "slide"], 'data-cowok-micro="skeleton-shimmer"', { "--cowok-shimmer-dur": "1.6s" }],
  ["micro-drag-reorder-lift", "microDragReorderLift", "elevated drag and drop reorder lift with drop-zone highlight", "data_interactive", "micro_interactions", "toast_drawer_physics", "emilkowalski/vaul", "MIT", APP_ONLY, ["list", "card", "table", "section"], 'data-cowok-micro="drag-reorder-lift"', { "--cowok-fx-dur": "220ms" }],
  ["micro-dropdown-scale", "microDropdownScale", "origin-aware scale-fade dropdown and popover menu", "entrance", "micro_interactions", "toast_drawer_physics", "ibelick/motion-primitives", "MIT", APP_ONLY, ["modal", "nav", "button", "card"], 'data-cowok-micro="dropdown-scale"', { "--cowok-fx-dur": "180ms" }],
  ["micro-view-crossfade", "microViewCrossfade", "smooth view and tab panel crossfade transition", "entrance", "micro_interactions", "toast_drawer_physics", "ibelick/motion-primitives", "MIT", BOTH_SURFACES, ["section", "tabs", "card", "modal", "slide"], 'data-cowok-micro="view-crossfade"', { "--cowok-fx-dur": "260ms" }],
  ["text-char-blur-reveal", "textCharBlurReveal", "grapheme blur-in reveal with filter-none backdrop clear", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "text", "heading", "slide"], 'data-cowok-motion="char-blur-reveal"', { "--cowok-fx-dur": "650ms", "--cowok-fx-blur": "14px" }],
  ["mask-gradient-sweep", "maskGradientSweep", "directional alpha gradient mask wipe", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "text", "card", "section", "slide"], 'data-cowok-motion="mask-gradient-sweep"', { "--cowok-fx-dur": "700ms", "--cowok-fx-angle": "90deg" }],
  ["seeded-tile-dissolve", "seededTileDissolve", "Park-Miller LCG seeded integer-rounded mosaic dissolve", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "image", "slide"], 'data-cowok-motion="seeded-tile-dissolve"', { "--cowok-fx-dur": "900ms", "--cowok-fx-tiles": "24" }],
  ["svg-ring-arc-draw", "svgRingArcDraw", "SVG stroke-dashoffset clarity arc gauge reveal", "data_interactive", "ambient_particles_3d", "data", undefined, "INTERNAL", BOTH_SURFACES, ["kpi", "chart", "card", "slide"], 'data-cowok-motion="svg-ring-arc-draw"', { "--cowok-fx-dur": "850ms", "--cowok-fx-progress": "84%" }],
  ["canvas-destination-out-wipe", "canvasDestinationOutWipe", "half-res Canvas 2D destination-out spiral fog reveal", "entrance", "entrance_scroll", "entrance", undefined, "INTERNAL", APP_ONLY, ["hero", "section", "image"], 'data-cowok-motion="canvas-destination-out-wipe"', { "--cowok-fx-dur": "1200ms", "--cowok-fx-brush": "48px" }],
  ["scroll-nav-theme-crossfade", "scrollNavThemeCrossfade", "1-rAF scroll-coupled polarity crossfade for sticky chrome", "ambient_particles_3d", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["nav", "section"], 'data-cowok-motion="scroll-nav-theme-crossfade"', { "--cowok-fx-dur": "240ms" }],
  ["sticky-scroll-progress-chapter", "stickyScrollProgressChapter", "scroll-linked narrative chapter pinning", "entrance", "entrance_scroll", "scroll", undefined, "INTERNAL", APP_ONLY, ["section", "container", "card"], 'data-cowok-motion="sticky-scroll-progress-chapter"', { "--cowok-fx-dur": "600ms" }],
  ["lens-refraction-card", "lensRefractionCard", "optical frosted glass refraction card with specular rim", "hover", "hover_pointer", "surface", undefined, "INTERNAL", BOTH_SURFACES, ["card", "hero", "brand_asset", "slide"], 'data-cowok-motion="lens-refraction-card"', { "--cowok-fx-blur": "18px", "--cowok-fx-specular": "0.35" }],
  ["ascii-glyph-matrix", "asciiGlyphMatrix", "clean-room typographic glyph dither matrix stage", "ambient_particles_3d", "ambient_particles_3d", "surface", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="ascii-glyph-matrix"', { "--cowok-fx-density": "110", "--cowok-fx-edge": "0.25" }],
  ["kinetic-skew-velocity", "kineticSkewVelocity", "velocity-coupled skew motion on scroll/pointer", "hover", "hover_pointer", "motion", undefined, "INTERNAL", APP_ONLY, ["text", "hero", "card", "section"], 'data-cowok-motion="kinetic-skew-velocity"', { "--cowok-fx-dur": "360ms" }],
  ["depth-relight-cursor", "depthRelightCursor", "cursor-tracked depth normal relighting surface", "hover", "hover_pointer", "surface", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "image", "brand_asset", "card"], 'data-cowok-motion="depth-relight-cursor"', { "--cowok-fx-radius": "0.65", "--cowok-fx-relief": "0.9" }],
  ["viewport-capped-fluid-scale", "viewportCappedFluidScale", "short-wide safe --u/--cu viewport-capped responsive scaling", "entrance", "entrance_scroll", "layout", undefined, "INTERNAL", BOTH_SURFACES, ["hero", "section", "container", "slide"], 'data-cowok-motion="viewport-capped-fluid-scale"', { "--cowok-fx-dur": "240ms" }],
  ["aurora-silk-mesh", "auroraSilkMesh", "fluid WebGL2 atmospheric ribbon mesh gradient", "ambient_particles_3d", "ambient_particles_3d", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="aurora-silk-mesh"', { "--cowok-fx-speed": "0.65", "--cowok-fx-scale": "4.5" }],
  ["nebula-domain-warp", "nebulaDomainWarp", "WebGL2 domain-warped FBM nebula backdrop shader", "ambient_particles_3d", "ambient_particles_3d", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="nebula-domain-warp"', { "--cowok-fx-warp": "1.4", "--cowok-fx-turb": "3.5" }],
  ["thermal-iridescent-field", "thermalIridescentField", "WebGL2 spectral iridescent contour field shader", "ambient_particles_3d", "ambient_particles_3d", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="thermal-iridescent-field"', { "--cowok-fx-shift": "1.2", "--cowok-fx-density": "5.5" }],
  ["chromatic-caustics-glass", "chromaticCausticsGlass", "pointer-reactive WebGL2 optical dispersion caustics glass", "hover", "hover_pointer", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "card", "image", "brand_asset"], 'data-cowok-motion="chromatic-caustics-glass"', { "--cowok-fx-dispersion": "0.45", "--cowok-fx-ior": "1.45" }],
  ["anisotropic-brushed-foil", "anisotropicBrushedFoil", "pointer-driven WebGL2 brushed metallic sheen foil", "hover", "hover_pointer", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "card", "image", "brand_asset"], 'data-cowok-motion="anisotropic-brushed-foil"', { "--cowok-fx-grain": "160", "--cowok-fx-sheen": "4.0" }],
  ["sdf-metaball-telemetry", "sdfMetaballTelemetry", "WebGL2 smooth-minimum SDF metaball energy stage", "ambient_particles_3d", "ambient_particles_3d", "surface", undefined, "MIT", BOTH_SURFACES, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="sdf-metaball-telemetry"', { "--cowok-fx-smooth": "0.14", "--cowok-fx-scale": "0.14" }],
  ["kinetic-torus-wireframe", "kineticTorusWireframe", "Three.js WebGL2 procedural torus wireframe primitive", "ambient_particles_3d", "ambient_particles_3d", "3d", undefined, "MIT", APP_ONLY, ["hero", "section", "image", "brand_asset"], 'data-cowok-motion="kinetic-torus-wireframe"', { "--cowok-fx-tube": "0.18", "--cowok-fx-density": "24" }],
  ["faceted-prism-orbit", "facetedPrismOrbit", "Three.js WebGL2 pointer-steered faceted crystal prism", "hover", "hover_pointer", "3d", undefined, "MIT", APP_ONLY, ["hero", "card", "image", "brand_asset"], 'data-cowok-motion="faceted-prism-orbit"', { "--cowok-fx-facets": "6", "--cowok-fx-speed": "0.7" }],
];

export const DEFAULT_MASTER_FX_CATALOG: readonly CatalogMaterialItem[] = FX_CATALOG_SEEDS.map((seed) => {
  const [id, i18nKey, promptTerm, fxChannel, uiGroup, subGroup, upstreamRepo, license, surfaces, contexts, rawAttr, cssVars] = seed;
  const attrs = parseRustMotionAttr(rawAttr);
  return {
    id, slug: id, titleKey: `editPlane.fx.items.${i18nKey}.title`, plainDescriptionKey: `editPlane.fx.items.${i18nKey}.desc`,
    title: id.replace(/-/g, " "), plainDescription: promptTerm, promptTerm, materialKind: "fx_single", fxChannel, uiGroup,
    subGroup, upstreamRepo, license, allowedSurfaces: [...surfaces], allowedContexts: [...contexts], cssVars,
    motionAttr: attrs.motionAttr, microAttr: attrs.microAttr, iconAnimAttr: attrs.iconAnimAttr,
    paramSpecs: resolveDefaultParamSpecsForFx(id, fxChannel),
  };
});

type ParametricValidationResult = { ok: true } | { ok: false; errorCode: string; message: string };

function validateCatalogOverride(presetId: string, over: Record<string, number>): ParametricValidationResult {
  const catalogItem = DEFAULT_MASTER_FX_CATALOG.find((item) => item.id === presetId);
  if (!catalogItem) {
    return { ok: false, errorCode: "UNKNOWN_FX_PRESET", message: `Unknown FX preset '${presetId}'` };
  }
  const specs = catalogItem.paramSpecs ?? resolveDefaultParamSpecsForFx(catalogItem.id, catalogItem.fxChannel);
  return validateFxOverrideAgainstSpecs({ presetId, over }, specs);
}

function validateSingleParametricOverride(rawOverride: unknown): ParametricValidationResult {
  const parsed = ParametricFxOverrideSchema.safeParse(rawOverride);
  if (!parsed.success) {
    return { ok: false, errorCode: "INVALID_PARAMETRIC_OVERRIDE", message: parsed.error.issues[0]?.message || "Invalid parametricOverride payload" };
  }
  return validateCatalogOverride(parsed.data.presetId, parsed.data.over);
}

function validateFxStackOverrides(rawStack: unknown[]): ParametricValidationResult {
  for (const entry of rawStack) {
    const parsedEntry = FxStackEntrySchema.safeParse(entry);
    if (!parsedEntry.success) {
      return { ok: false, errorCode: "INVALID_FX_STACK_ENTRY", message: parsedEntry.error.issues[0]?.message || "Invalid fxStack entry" };
    }
    const res = validateCatalogOverride(parsedEntry.data.fxId, parsedEntry.data.over ?? {});
    if (!res.ok) return res;
  }
  return { ok: true };
}

export function validatePreV42ParametricPayload(payload: Record<string, unknown> | undefined): ParametricValidationResult {
  if (!payload || typeof payload !== "object") return { ok: true };
  const rawOverride = (payload as { parametricOverride?: unknown }).parametricOverride;
  if (rawOverride) {
    const res = validateSingleParametricOverride(rawOverride);
    if (!res.ok) return res;
  }
  const rawStack = (payload as { fxStack?: unknown }).fxStack;
  if (Array.isArray(rawStack)) {
    return validateFxStackOverrides(rawStack);
  }
  return { ok: true };
}
