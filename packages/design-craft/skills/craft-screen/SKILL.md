---
name: craft-screen
version: 3.1.0
category: core
description: Multi-page high-craft UI synthesis, anti-template creative direction, tactile micro-interactions, and 16:9 adaptive decks.
risk_tier: 1
---

# Craft Screen — Multi-Page Synthesis, Tactile Motion & Polish

## Primary Goal
Roll out the locked Brand Tokens and UX Patterns across **every screen in the E2E Userflow (`SCR-01..SCR-N`)** (`app-fe-ui`) or 16:9 Presentation Deck (`presentation-16-9`) with editorial hierarchy, expressive typography, `0px` mobile overflow, edge-case coverage, and tactile micro-interactions.

## Design Engineering & Craft Standards (Minimum Floor, High Creative Ceiling)
1. **State Your Design Read & Respect Craft Precedence (`creative-direction`, `cowok://design-craft/lessons/07-high-converting-landing-storytelling`, `14-creative-direction-and-anti-template-craft`, `17-cognitive-ux-laws-and-component-heuristics`):**
   - Honor `Confirmed Project Spec SSOT > User Locked Receipt > creative-direction Anti-Template Baseline`.
   - Before building a complex landing page or screen, align on page kind, audience, aesthetic voice, and focal proof. Never emit generic "AI slop" (predictable purple gradients, 50/50 split boilerplate, filler copy).
2. **High-Craft Landing & Tactile Micro-Interactions (`cowok://design-craft/lessons/08-web-motion-choreography-and-scroll`, `16-tactile-microinteractions`, `references/landing-motion-recipes/*`):**
   - Use **`data-cowok-motion`** declarative attributes (`reveal-up`, `stagger`, `spotlight`, `tilt-3d`, `counter`, `pricing-toggle`, `tabs`, `marquee`, `beam`), `<canvas data-cowok-motion="constellation">`, SVG filters (`<feTurbulence>` grain), `120ms–480ms` tactile easing, `1.85px` `<BrandIcon>` cues, and `prefers-reduced-motion` / `@media print` / edit-mode pause safety inside the Zero-Trust sandbox (never emit inline script tags in preview HTML).
   - For React Handoff (`Screen.tsx`), translate cleanly to **Motion (MIT)** + **Lenis (MIT)**.
3. **Full Multi-Page Coherence, Edge Cases (`guard-edge-cases`) & `tokens.css` Discipline:**
   - Bind surfaces/text/borders to active `tokens.css` variables (`var(--bg-surface)`, `var(--text-primary)`, `var(--action-primary)`), apply `cowok_brand_and_ux_patterns` choices consistently across all screens, preserve clickable `data-cowok-nav` links, and ensure all `>= 4` states (`default`, `loading`, `empty`, `error`) + `E1..E6` edge-case defenses exist.
4. **Surgical Steering & Instant Swap (`de-patch-dom` / `cowok_screen_studio`):**
   - Support `< 16ms` sketch/brand lens toggle and targeted `data-ff-id` refinements without wiping untouched layout structure.
