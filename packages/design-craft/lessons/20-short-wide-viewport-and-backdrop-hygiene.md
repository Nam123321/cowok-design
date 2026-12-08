---
name: short-wide-viewport-and-backdrop-hygiene
version: 1.0.0
description: Cinematic pacing split, fluid --u/--cu scaling across 6 viewports incl. 1280x720 and foldables, Static-Visible-First order, and hygiene.
stage_affinity: direct-brand-style
token_cost_estimate: 510
user_guide_visible: true
---

# Lesson 20 — Cinematic Pacing, 6-Viewport Fluid Scaling & Build-Order Hygiene

## 1. Cinematic Pacing: Recurring Project Spine vs. Bespoke Climax Beats
Design every Website, App/SaaS flow, or 16:9 Presentation like a well-paced film rather than turning every card into a noisy spectacle:
- **Recurring Spine (`04_DESIGN_TOKENS.md`, `07_COMPONENT_REGISTRY.md`):** Standardize navigation chrome, typography cadence, OKLCH skin surface, form controls, tables, and subtle `120–240ms` tactile feedback across all routes (explicitly gating any spec-sync confirmation modal).
- **Opening Hook & Focal Climaxes (`05_SCREEN_SPECS.md`, `08_INTERACTION_STATES.md`):** Spend expressive computational craft (`M0..M5` wipes, 3D layers, interactive demos, optical glass) purposefully on the cold-open hero, signature product proof, and primary conversion moment — shield those focal `[data-ff-id]` beats from global style overwrites (`Locked Element Shield`).

## 2. Fluid Unit Scaling (`--u`, `--cu`) & 5-Device / 6-Viewport Optimization
Testing only `1440×900` and `390×844` misses short-wide laptops (`1280×720`) and foldable hardware:
- **Short-Wide Protection (`1280×720`):** Define the desktop scale unit against an 800px safe height floor (`--u: min(100vw / 1440, 100svh / 800)`) and mobile unit (`--u: min(100vw / 415, 100svh / 760)` at `< 1024px`). Card internals scale via `@container` (`--cu: calc(100cqw / 448)`). Measure a hidden `width: calc(100 * var(--u))` probe `div` in JS instead of parsing CSS `calc()` strings.
- **Inner / Dual Foldable (`712×884`):** Keep primary headings, action buttons, and 3D/shader focal objects off the central `50%` hinge axis, or use a clean symmetric 2-column split with a generous center gutter (`>= 24px`).
- **Outer Foldable Cover (`344×882`):** Clamp display headlines aggressively (`clamp(1.5rem, 6vw, 2.25rem)`), wrap pill toolbars (`flex-wrap: wrap`), keep KPI values + currency symbols unwrapped inside flexible cards (`white-space: nowrap`), and enforce `scrollWidth <= 344`.

## 3. Mandatory `Static-Visible-First` Build Order & Precision Hygiene
1. **Static-Visible-First Build Discipline:** Build complete readable desktop markup first (`opacity: 1`), verify tablet/foldable/mobile layouts next, wire motion stages one by one, and **only add initial hidden `[data-reveal] { opacity: 0 }` states at the very end** with `prefers-reduced-motion` bypasses. Never ship a broken reveal script that leaves visitors staring at a blank canvas.
2. **Integer Tile Rounding (`Math.round`):** For mosaic reveals or pixelated dissolve grids, compute tile origin and extent as `round((col + 1) * size) - round(col * size)` so fractional DPR scaling never exposes hairline seam gaps.
3. **Zero Silent Font Regression (`R33`):** Pin explicit tokens in `04_DESIGN_TOKENS.md` (`tokens.css`); never silently fall back to `Inter` or `system-ui` when another font family is declared.
