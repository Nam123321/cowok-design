---
name: sketch-monochrome
version: 2.0.0
category: craft
description: Draws monochrome structural wireframes focused on hierarchy, spatial rhythm, landmarks, and interaction states.
primary_goal: Draw monochrome structural wireframes focused on layout hierarchy, landmarks, and states.
deliverable_kinds: [app, website]
tags: [sketch, wireframe, monochrome, layout, structure, low-fidelity, landmarks, grid, phác thảo, khung sườn]
positive_triggers: [sketch, wireframe, monochrome, low fidelity, phac thao]
anti_triggers: [pitch deck, glsl shader, glassmorphism, wcag, accessibility, contrast]
risk_tier: 1
---

# Sketch Monochrome Craft

## Purpose
Validates information architecture, reading hierarchy, user journeys, and state completeness in calm grayscale before any brand color or visual polish is introduced.

## Minimum Floor, Never Maximum Ceiling
Enforce the structural wireframe floor below (semantic HTML landmarks, hairline `1px` borders, explicit primary action focus, `>= 4` core UI states). Expand freely with domain-specific sub-states (permissions, partial failure, inline validation, multi-step drawers) whenever user flows require it.

## Operating Protocol
1. **Colorless Restraint:** Render layouts strictly with neutral semantic tokens (`var(--bg-workspace)`, `var(--bg-surface)`, `var(--border-subtle)`, `var(--text-primary)`, `var(--text-muted)`). Reserve a single high-contrast ink strictly for primary CTA or active focus.
2. **Real Domain Copy Over Placeholders:** Use realistic domain labels, concrete numbers, and authentic action verbs—never `Lorem ipsum` or empty grey boxes without semantic labels.
3. **Semantic Landmarks & Anchors:** Structure every screen using `<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>` and stable semantic `data-ff-id` / `data-ff-role` hooks for Phase 3 DOM patching.
4. **Portal Shared App Shell & Interactive Navigation:** Every non-modal `screen` (unless explicitly chromeless auth/onboarding) MUST render the portal's consistent App Shell (`<aside>` sidebar + `<nav>` items + `<header>` bar) rather than isolated standalone boxes. Every sidebar item, tab, cross-screen CTA, and completion screen return button (for example back-to-hub / create-next on export-done screens) MUST carry `data-cowok-nav="<target-screen-key>"` matching the DAG node `screenKey` so users can click directly between screens.
5. **State Coverage Floor:** Wire explicit `default`, `loading`, `empty`, and `error` (plus domain states like `permission-denied` or `offline`) before locking the sketch.
6. **Deep Reference:** Load [references/monochrome-wireframe-spec.md](references/monochrome-wireframe-spec.md) for wireframe anatomy, density rhythm, and review sign-off gates.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Ground user goals and personas from `PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md`).
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync node topology, closed-loop screen routes, and wireframe states (`default`, `loading`, `empty`, `error`) to `BLUEPRINT.md` (`03_UX_FLOW.md`) and `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`). Keep Sketch Paper neutral and isolated from Cowok Design host Chrome themes.
