---
name: 14-creative-direction-and-anti-template-craft
version: 1.0.0
description: Format-matched opening compositions and unmistakable visual direction breaking generic 50/50 templates.
stage_affinity: phase-2
token_cost_estimate: 460
user_guide_visible: true
---

# Lesson 14 — Creative Direction & Anti-Template Craft

## 1. Break the Generic 50/50 SaaS Template
When generating product showcases, storefronts, or landing pages, avoid the default "left H1 + paragraph + two buttons + right mockup box + 3-column stat footer" layout. Instead:
- **Match the opening screen to the format:** Dashboards, newsrooms, docs, and tools open directly into live content or interactive controls without a `100vh` marketing banner.
- **Give hero-led pages full-viewport command:** Use centered monumental headlines over wide interactive stages, full-bleed living canvases (`y = 0` behind a borderless single-line nav), or layered depth behind a focal subject.
- **Keep hero copy razor sharp:** Pair a bold `<h1>` with at most 1–2 short lines (`<= 25` words) and a single primary action.

## 2. Typographic Discipline & Visual Calm
- **3-Size Body Discipline:** Lock at most 3 distinct font sizes across body sections (`heading`, `body`, `caption`). Hero `<h1>` and the navbar brand wordmark sit outside this cap so they can command scale. Never place `< 13px` text above the fold.
- **At Most 2 Font Families:** Use `font-variant-numeric: tabular-nums` for KPIs, prices, and timers instead of introducing a 3rd monospace font (except in code/terminal tools).
- **Zero Decorative Clutter:** Start sections directly with `<h1>` or `<h2>` — omit `.eyebrow`/`.kicker` tags, non-interactive rounded/bordered chips above headings, synthetic `"LIVE"` dots, `"SCROLL"` cues, and `01`/`02` heading prefixes.
- **Non-Button Selection Controls:** Reserve buttons for primary actions; use segmented switches, tabs, or `<select>` controls for mode/filter toggles.

## 3. Surface-Driven Color & Sustained Ambition
- Derive palette, contrast, and texture from the subject's real materials and audience rather than defaulting to warm beige/terracotta or dark slate with neon purple glow.
- Carry the same visual conviction and bespoke interactivity all the way to the footer instead of collapsing into generic 3-column card rows after screen one.

## 4. Sustained Craft Through the Footer (`R39`, `R40`, `R45`, `qc-anti-slop-linter`)
- Never let quality collapse below the fold: the `<footer>` must preserve the same typographic hierarchy, surface contrast, and explicit link styling (`a { color: ... }`, **R40**) as the opening hero, avoid clipped labels under `overflow: hidden` (**R39**), keep sticky navigation/back-to-top ergonomics intact on long landings (**R45**), and emit zero generic placeholder copy (`qc-anti-slop-linter`).

## 5. Art Direction Research, 3-Layer Kinetic Map & Composable Craft Recipes
- **Break LLM Statistical Mode Collapse Before Coding:** Expand 3–4 project-adaptive aesthetic keywords, run 1–2 focused prior-art searches referencing `catalogs/reference-archetypes.json` (`inspirationSources`) when online or `de-catalog-lookup` (`reference-archetypes` + `craft-recipes`) offline, brainstorm 2–3 contrasting visual theses, and lock one `<= 40-line` Art Direction Contract inside `CRAFT_AND_INTERACTION.md`.
- **3-Layer Kinetic Scene Map:** Explicitly plan autonomous **Environment / Backdrop** motion (subtle fluid perspective waves, aerial haze drift, tactile grain), **Focal Subject** scale/restraint, and **Interactive Surface** physics separately so ambient scenes never accidentally render frozen.
- **Composable Craft Recipes & Rejected Clichés:** Compose MIT idioms from `catalogs/craft-recipes.json` (anisotropic backlit crystal ridges instead of flat milky FBM haze; perspective-foreshortened multi-wave displacement + specular glint instead of 1px frozen sine strips) and ban `>= 3` project-specific clichés explicitly before writing code.
