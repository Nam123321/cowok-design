---
name: responsive-and-a11y-craft
version: 2.0.0
category: domain
description: Enforces WCAG 2.1 AA+ accessibility, fluid responsive baseline viewports, and adaptive slide framing.
primary_goal: Enforce WCAG AA contrast, keyboard focus, and zero-overflow responsive layouts from 344px to 1440px.
deliverable_kinds: [all]
tags: [responsive, a11y, wcag, accessibility, mobile, 390px, overflow, keyboard, truy cập, di động]
positive_triggers: [responsive, a11y, wcag, accessibility, 390px, mobile, overflow, truy cap]
anti_triggers: [backend api, sql]
risk_tier: 1
---

# Responsive & Accessibility Craft

## Purpose
Guarantees layouts remain crisp, usable, and accessible across fluid web viewports and adaptive presentation frames while satisfying WCAG 2.1 AA (and AAA where feasible) across every user-requested `themeMode`.

## Minimum Floor, Never Maximum Ceiling
Test at minimum across the **5-Device / 6-Viewport Floor** plus adaptive slide frames (`16:9` / `16:10` / `Auto`):
1. **Desktop `1440×900` (`desktop-1440`) & Short-Wide Laptop `1280×720` (`laptop-1280x720`):** Protect vertical hero/CTA fit using viewport-capped fluid units (`--u: min(100vw / 1440, 100svh / 800)` and container units `--cu: calc(100cqw / 448)`, `cowok://design-craft/lessons/20-short-wide-viewport-and-backdrop-hygiene`).
2. **Tablet `768×1024` (`tablet-768`) & Foldable Dual/Inner `712×884` (`fold-inner-712`):** Keep primary headings, action buttons, and 3D/shader focal objects off the central `50%` hinge seam or split symmetrically across `>= 24px` center gutter.
3. **Mobile `390×844` (`mobile-390`) & Foldable Outer Cover `344×882` (`fold-outer-344`):** Clamp display headings (`clamp()`), wrap pill strips cleanly (`flex-wrap: wrap`), keep KPI unit badges `white-space: nowrap`, and verify `scrollWidth <= 344` with `>= 44x44px` touch targets and `HOLD_MS=160` touch-vs-scroll disambiguation.

## Requirements
- **Zero Unintended Overflow:** Prevent horizontal clipping/scrolling across web viewports and vertical overflow across adaptive slide frames (`qc-layout-overflow`).
- **Semantic Landmarks, Keyboard & Motion Safety:** Use native `<button>`, `<nav>`, `<main>`, logical heading order (`h1` -> `h2` -> `h3`), clear `:focus-visible` outlines, full keyboard reachability, `>= 44x44px` touch targets on mobile, and `@media (prefers-reduced-motion: reduce)` fallbacks.
- **Theme-Mode Agnostic Contrast:** Verify every user-requested `themeMode` passes `>= 4.5:1` for normal text and `>= 3.0:1` for large text and interactive UI controls (`qc-a11y-contrast`) using dynamic `tokens.css` CSS variables—never Tailwind `dark:` classes.
## Visual QC Craft Guardrails (R39, R40 & Dual-Viewport Fidelity)
- **R39 Zero `overflow: hidden` Clipping:** Never apply `overflow: hidden` or `overflow-x: hidden` on topbars, navigation bars, horizontal pill rails, or bento containers; prefer `flex-wrap: wrap` or `overflow-x: auto` so items stay reachable at `1440px` and `390px`.
- **R40 Explicit Anchor Styling Across Modes:** Always define explicit base `a` (`color: inherit` or semantic `var(--text-secondary)` / `var(--action-primary)`, `text-decoration`) for BOTH light and dark surfaces (including `.footer-col a`, bottom legal links, and card anchors) so browser default blue `#0000EE` / purple `#551A8B` never leaks onto dark footers.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync responsive breakpoint rules (`R39`/`R40`), keyboard focus order, touch target constraints, and `prefers-reduced-motion` guarantees to `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`), `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`), and `QA_AND_BINDING.md` (`09_QA_ACCEPTANCE.md`).
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Assert contrast across every declared `themeMode` in `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`).
