---
name: impeccable-polish
version: 2.0.0
category: craft
description: Refines visual rhythm, elevation, interaction states, craft vocabulary transformations, and eliminates AI UI slop.
primary_goal: Refine visual rhythm, typography, elevation, micro-interactions, and eliminate generic AI slop.
deliverable_kinds: [all]
tags: [polish, craft, typography, elevation, anti-slop, aesthetic, micro-interaction, refinement, hoàn thiện, chăm chút]
positive_triggers: [polish, craft, elevation, anti-slop, refinement, aesthetic, hoan thien, cham chut]
anti_triggers: [monochrome wireframe, raw database]
risk_tier: 1
---

# Impeccable Polish Craft

## Purpose
Elevates functional layouts into crisp, high-craft interfaces by eliminating generic AI UI slop (card-in-card nesting, decorative purple gradients, placeholder text, harsh shadows) and applying targeted visual critique transformations. Absorbs and supersedes legacy design-vocabulary polish workflows into one canonical craft owner.

## Minimum Floor, Never Maximum Ceiling
Enforce the baseline craft floor below (consistent `4px/8px` spacing rhythm, WCAG AA+ contrast, visible `:focus-visible` states, crisp borders, and zero placeholders). Freely layer richer motion choreography, optical alignment tweaks, and bespoke craft refinements when the product tone warrants it.

## Operating Protocol
1. **Purge AI UI Slop:** Remove redundant outer wrappers, generic neon/indigo-to-violet hero gradients, emoji substitutes for real SVG iconography (`1.85px` monoline strokes), and ungrounded placeholder strings.
2. **Craft Vocabulary Transformations:** Translate human critique directly into deterministic token/CSS edits (`quieter` → soften border contrast & declutter chrome; `bolder` → sharpen typographic scale & focal contrast; `distill` → strip non-essential controls; `harden` → complete edge/error/focus states; `typeset` / `layout` / `animate` / `delight` as needed—open-ended, never capped to a fixed verb count).
3. **Spatial & Elevation Discipline:** Align all padding, gaps, and radii to a coherent modular scale (`4px / 8px / 12px / 16px / 24px`) with concentric border radii (`innerRadius = max(0, outerRadius - padding)`).
4. **Micro-Interaction & Focus Rigor:** Guarantee `150ms–220ms` ease-out transitions respecting `prefers-reduced-motion`, crisp `:focus-visible` rings (`var(--action-primary)`), and explicit `hover` / `active` / `disabled` / `aria-busy` states.
5. **Deep Reference:** Load [references/craft-refinement-checklist.md](references/craft-refinement-checklist.md) and `cowok://design-craft/lessons/17-cognitive-ux-laws-and-component-heuristics` for optical alignment, concentric radii, quantitative HCI ergonomics (Fitts/Hick/Gestalt), and 3-tier craft audit criteria.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync optical refinements, focus/hover/disabled/busy states, and motion choreography to `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`) and surface adjustments to `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`).
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Honor semantic variables in `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`) and `[PROMOTED]` components in `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md`).
