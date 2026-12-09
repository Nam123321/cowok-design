---
name: craft-screen
version: 3.1.0
category: core
description: Multi-page high-craft UI synthesis, anti-template creative direction, tactile micro-interactions, and 16:9 adaptive decks.
primary_goal: Synthesize multi-page web apps and editorial websites with locked tokens and 0px overflow.
deliverable_kinds: [app, website]
tags: [screen, synthesis, ui, html, multi-page, components, web, app, giao diện, màn hình]
positive_triggers: [craft screen, build ui, multi-page, web app, website, man hinh, giao dien]
anti_triggers: [pitch deck, keynote, slide deck]
risk_tier: 1
---

# Craft Screen — Multi-Page Synthesis, Tactile Motion & Polish

## Primary Goal
Roll out the locked Brand Tokens and UX Patterns across **every screen in the E2E Userflow (`SCR-01..SCR-N`)** (`app-fe-ui`) or 16:9 Presentation Deck (`presentation-16-9`) with editorial hierarchy, expressive typography, `0px` mobile overflow, edge-case coverage, and tactile micro-interactions.

## Design Engineering & Craft Standards (Minimum Floor, High Creative Ceiling)
1. **Discover Skills & Run 4-Phase Ideation First (`creative-direction`, `parametric-motion-choreography`, `surface-shader-fx`, `lessons/18..20`, `catalogs/*`):**
   - Before generating multi-page Website, App/SaaS, or 16:9 screens, inspect the runtime motion/shader skills and catalogs, state your design read (`Confirmed > Locked > Anti-Template`), author physical motion equations (`M0..M5`), and run Python offline math/asset synthesis where needed.
   - Honor `Confirmed Project Spec SSOT > User Locked Receipt > creative-direction Anti-Template Baseline` and reject generic "AI slop" boilerplate.
2. **High-Craft Landing, `Static-Visible-First` + Live FLIP & Surface FX (`parametric-motion-choreography`, `surface-shader-fx`, `cowok://design-craft/lessons/18-parametric-motion-and-kinetic-type`, `19-webgl-canvas-shaders-and-media-prep`, `20-short-wide-viewport-and-backdrop-hygiene`):**
   - **Mandatory Two-Step `Static-Visible-First` Discipline:** First render readable markup (`opacity: 1`) across all responsive/foldable viewports (`1440`, `1280×720`, `768`, `712`, `390`, `344`); second, **wire live interactive motion** — continuous `1-rAF` scroll transforms/shaders, smooth inter-page/modal `clip-path` transitions, and **WAAPI `.animate()` FLIP transitions** (`First -> Last -> Invert -> Play`) whenever App filters, tabs, or Kanban/card lists mutate (never hard-snap via bare `innerHTML`).
   - Support inline WebGL/GLSL shaders + Canvas 2D fallbacks (`0` external CDN script loaders per `R52`), `document.fonts.load`, `clearProps: "filter"`, `120ms–480ms` tactile easing, `1.85px` `BrandIcon` cues, `@media print`, and edit-mode pause safety.
3. **Full Multi-Page Coherence, Edge Cases (`guard-edge-cases`) & `tokens.css` Discipline:**
   - Bind surfaces/text/borders to active `tokens.css` variables (`var(--bg-surface)`, `var(--text-primary)`, `var(--action-primary)`), apply `cowok_brand_and_ux_patterns` choices consistently across all screens, preserve clickable `data-cowok-nav` links, and ensure all `>= 4` states (`default`, `loading`, `empty`, `error`) + `E1..E6` edge-case defenses exist.
4. **Surgical Steering & Instant Swap (`de-patch-dom` / `cowok_screen_studio`):**
   - Support `< 16ms` sketch/brand lens toggle and targeted `data-ff-id` refinements without wiping untouched layout structure.
