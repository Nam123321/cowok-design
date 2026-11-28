---
name: phase-3-synthesis-polish
version: 3.0.0
description: Multi-page high-craft UI, interactive landing pages with declarative motion, and 16:9 adaptive decks.
risk_tier: 1
---

# Phase 3 — Multi-Page Synthesis, Motion Craft & Polish

## Primary Goal
Roll out the locked Brand Tokens and UX Patterns across **every screen in the E2E Userflow (`SCR-01..SCR-N`)** or 16:9 Presentation Deck with editorial hierarchy, expressive typography, `0px` mobile overflow, and tactile motion.

## Design Engineering & Craft Standards (Minimum Floor, High Creative Ceiling)
1. **State Your Design Read First (`lessons/07`):** Before building a complex landing page or screen, align on page kind, audience, aesthetic voice, and focal proof. Never emit generic "AI slop" (predictable purple gradients, centered 3-icon boxes, filler copy).
2. **High-Craft Landing & Interactive Motion (`lessons/08`, `09`, `references/landing-motion-recipes/*`):**
   - Use **`data-cowok-motion`** declarative attributes (`reveal-up`, `stagger`, `spotlight`, `tilt-3d`, `counter`, `pricing-toggle`, `tabs`, `marquee`, `beam`), `<canvas data-cowok-motion="constellation">`, SVG filters (`<feTurbulence>` grain), `animation-timeline: view()`, `perspective`, and `prefers-reduced-motion` safety inside the Zero-Trust sandbox (never emit inline script tags in preview HTML).
   - For React Handoff (`Screen.tsx`), translate smoothly to **Motion (MIT)** + **Lenis (MIT)**.
3. **Full Multi-Page Coherence & `tokens.css` Discipline:**
   - Bind surfaces/text/borders to active `tokens.css` variables (`var(--bg-surface)`, `var(--text-primary)`, `var(--action-primary)`), apply `cowok_brand_and_ux_patterns` choices consistently across all screens, preserve clickable `data-cowok-nav` links, and ensure all `>= 4` states (`default`, `loading`, `empty`, `error`) exist.
4. **Surgical Steering & Instant Swap (`de-patch-dom` / `cowok_screen_studio`):**
   - Support `< 16ms` sketch/brand lens toggle and targeted `data-ff-id` refinements without wiping untouched layout structure.
