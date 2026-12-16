---
name: parametric-motion-choreography
version: 1.0.0
category: craft
description: Directs filmic Website, App, and 16:9 motion choreography with typographic precision, physics curves, and strict accessibility floors.
primary_goal: Direct 60fps spring, scroll, and WAAPI motion choreography with reduced-motion accessibility.
deliverable_kinds: [all]
tags: [motion, animation, choreography, transition, spring, scroll, timeline, waapi, chuyển động, cuộn trang]
positive_triggers: [motion, animation, choreography, spring, scroll, waapi, chuyen dong, cuon trang]
anti_triggers: [static wireframe, crud table]
risk_tier: 1
---

# Parametric Motion Choreography

## Purpose & Creative Freedom (Minimum Floor, Never Maximum Ceiling)
Choreograph purposeful motion across **Website**, **App/SaaS**, and **Presentation 16:9** surfaces. Treat every screen or deck like a film scene where motion explains the product metaphor rather than decorating static widgets. All metrics and timing curves below are **minimum technical safety floors**; freely invent expressive pacing, stagger rhythms, and storytelling transitions above them.

## 1. Director's Beat Sheet (Tier-1 Promoted Spine vs. Tier-2 Capsule Climaxes)
Separate choreography into two tiers anchored in the 2-Tier Living Specs (`DESIGN_TOKENS.md` & `PATTERN_LIBRARY.md` at Tier 1; `SURFACE_SPECS.md` & `CRAFT_AND_INTERACTION.md` per capsule at Tier 2 — retaining `04/05/07/08` aliases):
- **Tier-1 Promoted Motion Spine (`PATTERN_LIBRARY.md` `[PROMOTED / MANDATORY]`):** Restrained UI cadence (`120ms–240ms` button detents, hover lifts, drawer snaps, `tabular-nums` metric rolls) shared only where `applies_to` matches (`all | app | website | deck`). Auto-Collected motion recipes land strictly as `[COLLECTED / REFERENCE]` (`de-promote-pattern`, Zero Auto-Promote).
- **Tier-2 Capsule Opening Hooks & Focal Climaxes (`M0..M5`):** Author audience-specific reveals, cold opens, scroll polarity transitions, and hero demos in `CRAFT_AND_INTERACTION.md`, protected by `Locked Element Shield` (`data-ff-id`).

## 2. Three Choreographic Architectures (`Static-Visible-First` ≠ Static-Only!)
`Static-Visible-First` means Phase 1 renders readable DOM (`opacity: 1`) so content never stalls invisible — it NEVER excuses shipping a static-only page. Phase 2 MUST wire real GPU choreography:
1. **Scroll-Driven Polarity & Continuous `0..1` Arc:** Choreograph narrative chapters with **1-rAF `getBoundingClientRect()`** driving live `--cowok-scroll-progress`, shader uniforms, camera/depth transforms, clip-path wipes, and nav/text polarity flips (never forcing ScrollTrigger or smooth-scroll hijacking; Lenis is strictly opt-in).
2. **Deterministic `render(t)` + `Autoplay -> First-Touch Handoff` + Live FLIP:** Drive product walkthroughs and 16:9 sequences from `window.__cowokSeekTime(ms)` / `window.__cowokSeekProgress(0.0|0.5|1.0)`. On App/SaaS filter, reorder, Kanban move, or inter-page/overlay state changes, animate via WAAPI `.animate()` **FLIP (`First -> Last -> Invert -> Play`)** and smooth `clip-path`/View Transitions rather than hard `innerHTML` or `display: none` swaps.
3. **Kinetic Typography:** Scale travel/blur distances in `em`, use `stagger` distributions (`start | end | center | edges | random` via `hashRand`), and isolate `master` (initial delay) from `cycle` (loops).
4. **Zero Dead-Code Runtime Rule:** Never paste `window.__cowokMotionRuntime`, `linear()` springs, or `tiles` LCG arrays as decorative dead constants — every emitted stage (`M0..M5`), spring curve, and LCG order MUST visibly drive live DOM, Canvas 2D, or WebGL targets.

## 3. Non-Negotiable Browser & Offline Physics Floor
- **Explicit Font Gate:** Await per-face `document.fonts.load(...)` + `document.fonts.check(...)` before splitting lines or measuring character bounds — never rely on `document.fonts.ready` alone.
- **Accessible Grapheme Splitting:** Apply case transforms in JS before `Intl.Segmenter(..., { granularity: "grapheme" })`; emit `.cowok-sr` full copy plus `aria-hidden="true"` split wrappers; re-measure `offsetTop` lines on `ResizeObserver` / `document.fonts.loadingdone` preserving timeline time.
- **Backdrop-Root Safety:** Always clear residual blur (`clearProps: "filter"` / `filter: none`) after reveal completes so ancestor elements do not trap descendant `backdrop-filter` surfaces.
- **Python Offline Synthesis & Physics:** Use lightweight Python (`math`/`numpy`) or `de-compile-motion` at build time to precompute damped harmonic spring ODEs (`linear(...)`), Bezier LUTs, spiral wipe paths, and Park-Miller LCG / `hashRand` permutations — never ask the LLM to guess 20+ floating-point coordinates by hand.
- **GPU Compositing & Safe Degradation:** Animate only `transform`, `opacity`, `clip-path`, `filter`, and SVG `stroke-dashoffset`. Normalize pointer smoothing by frame delta (`k = 1 - Math.pow(0.8, dt / 16.7)`), enforce `@media (prefers-reduced-motion: reduce)` (`opacity >= 0.99` instant legible end state), `@media print`, editable-field (`contenteditable`) pause, and React `<StrictMode>` cleanup (`gsap.context().revert()` with no cleanup function returned from the callback).

## Deep References
- `cowok://design-craft/lessons/18-parametric-motion-and-kinetic-type`
- `cowok://design-craft/lessons/20-short-wide-viewport-and-backdrop-hygiene`
- Catalog baseline: `catalogs/motion-archetypes.json`

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md`):** Reduced-motion baseline and human-promoted motion tokens (`Zero Auto-Promote`).
- **Tier 2 (`CRAFT_AND_INTERACTION.md`, alias `08_INTERACTION_STATES.md`):** Parametric spring/bezier curves, LCG stagger, and WAAPI lifecycle for the active deliverable (`de-compile-motion`).
