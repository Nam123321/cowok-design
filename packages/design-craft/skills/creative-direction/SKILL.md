---
name: creative-direction
version: 2.0.0
category: craft
description: Sets unmistakable anti-template visual direction, 3-size body discipline, prior-art discovery, and 60fps CSS/Canvas motion.
primary_goal: Establish an unmistakable, anti-template visual direction and compositional hierarchy before coding.
deliverable_kinds: [all]
tags: [creative, direction, editorial, aesthetic, showcase, observatory, website, landing, brand, sáng tạo]
positive_triggers: [creative, editorial, showcase, observatory, landing, website, art direction, sang tao]
anti_triggers: [crud admin, database schema]
risk_tier: 1
---

# Creative Direction & Anti-Template Craft

## Purpose
Establish an unmistakable visual point of view before writing markup. Reject generic SaaS templates, 50/50 split hero defaults, decorative pill clutter, and passive text walls in favor of editorial scale, surface-driven palettes, multi-angle prior-art discovery, and purpose-built 60fps CSS/Canvas motion. Active across both `direct-brand-style` and `craft-screen` (including 3-style Quick Variations).

## Craft Precedence Hierarchy (Non-Negotiable)
1. **`Confirmed Project Spec SSOT` (`ProvenanceStatus::Confirmed`)** — Customer Brand Guidelines and confirmed spec tokens always take precedence.
2. **`User Locked Receipt` (`LOCKED_RULE_RECEIPT`)** — Locked user aesthetic and UX pattern choices are never overwritten silently.
3. **`creative-direction` Anti-Template Baseline** — Governs open creative decisions and protects against generic boilerplate whenever no confirmed brand rule overrides it.

## 1. Multi-Angle Prior-Art Discovery & 4-Phase Creative Physics Pipeline (Before First Layout)
Never jump straight from a brief to static HTML. Execute this **Mandatory 4-Phase Creative Physics Pipeline** in order and record the blueprint inside the active capsule's `SURFACE_SPECS.md` / `CRAFT_AND_INTERACTION.md` (aliases `05_SCREEN_SPECS.md` / `08_INTERACTION_STATES.md`) before coding:

### 1.5. Art Direction Research, Divergent Brainstorm & Compact Craft Brief (`<= 40 lines`)
Break statistical-average LLM defaults before writing code through a bounded 4-step loop:
1. **Keyword & Aesthetic Axis Expansion (Project-Adaptive):** Expand 3–4 orthogonal research axes directly from the brief (zero hardcoded domain templates):
   - *Material & Optical Reference* (natural lighting, texture, surface behavior)
   - *Art Movement / Cinematography / Editorial Lineage*
   - *Typography & Chromatic Voice*
   - *Kinetic Layer Rhythm* (environment speed vs focal stillness vs interactive tactile snap)
2. **Online-First / Offline-Fallback Prior-Art Discovery:** When online, run 1–2 focused queries against curated directories in `catalogs/reference-archetypes.json` (`inspirationSources`: Codrops, The Book of Shaders, Godly, Awwwards SOTD, Typewolf, Are.na, Mobbin, Shadertoy) to gather concrete shader/motion/editorial idioms (never copying brands or assets). When offline, query `de-catalog-lookup` (`reference-archetypes` + `craft-recipes`).
3. **Divergent Brainstorm (2–3 Opposite Theses -> Lock 1):** Sketch 2–3 genuinely distinct aesthetic directions rooted in the subject before committing to one.
4. **Compact Art Direction Contract (`<= 40 lines` in `CRAFT_AND_INTERACTION.md`):** Compress decisions cleanly so coding turns stay sharp and uncluttered:
   - **Visual Thesis & Sensory Metaphor:** 1 concise sentence anchoring palette, typography, and motion.
   - **3-Layer Kinetic & Depth Scene Map:** Explicitly specify all three layers so ambient backgrounds never freeze accidentally:
     - *Layer 1 — Environment / Backdrop:* autonomous subtle motion (e.g., foreshortened surface ripples, aerial fog drift, paper grain shimmer).
     - *Layer 2 — Focal Subject:* establishing-shot scale cue and kinetic restraint so typography remains the effortless hero.
     - *Layer 3 — Interactive Surface / Chrome:* direct pointer/touch manipulation settling with spring damping.
   - **Per-Effect Craft Recipes:** Reference composable MIT idioms from `catalogs/craft-recipes.json` tailored to each planned effect.
   - **Rejected Clichés (`>= 3`):** Name the specific lazy defaults banned for this build (e.g., chalky flat FBM frost, `< 2px` 1D sine backdrop shimmer, boxy SaaS topbar over a full-bleed stage).

### 1.6. 4-Phase Creative Physics Execution
1. **Metaphor & Filmic Arc (`Ideation -> Cinematic Pacing`):** Translate the product's core promise into ONE coherent sensory metaphor structured like a film across Website, App/SaaS, or 16:9 Decks:
   - **Tier-1 Recurring Project Spine (`DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md` `[PROMOTED / MANDATORY]`):** Consistent navigation, 3-size typographic cadence, surface tokens, cards/tables, and restrained `120ms–240ms` tactile interaction loops synced via `de-promote-pattern` (`applies_to` matching target `kind`). Auto-Collected motifs land strictly in `COLLECTED / REFERENCE` (`Zero Auto-Promote`).
   - **Tier-2 Bespoke Opening Hooks & Climax Beats (`SURFACE_SPECS.md`, `CRAFT_AND_INTERACTION.md`):** Freely adapt expressive choreography (`M0..M5`, Canvas 2D wipes, GLSL/depth shaders, Three.js procedural 3D, or `Autoplay -> First-Touch Handoff`) to each deliverable's audience without constraining future deliverables, shielded with `Locked Element Shield`.
2. **Physicalization (`Physical Law -> Equation`):** Derive real light falloff, optical refraction, spring damping (`stiffness/damping/mass`), or scroll-coupled camera/depth physics from the subject's physical materials rather than generic dark-neon or beige-terracotta defaults.
3. **4-Tier Medium & Python Build-Time Forge (`parametric-motion-choreography`, `surface-shader-fx`):** Pick the lightest tier capable of carrying the interactive beat (`CSS/SVG -> Canvas 2D -> Pure GLSL -> Three.js Procedural 3D`), and execute Python build-time scripts (`math`/`numpy`/`Pillow`) whenever procedural geometry, Sobel depth maps, LUTs, or Poisson/Bezier clouds elevate fidelity.
4. **Progressive Choreographed Build:** Pair at most 2 font families (`tabular-nums` for numbers, `H1 >= H2` typographic tension) and match the opening viewport to the format — newsrooms/dashboards open straight into live content while brand/product showcases earn a living animated stage (`Static-Visible-First` DOM first, then live interactive shader/WAAPI/scroll motion layered on top).

## 2. Anti-Template Layout & Copy Laws
- **Abandon the 50/50 Hero Split:** Never trap `<h1>` in a half-width left column beside a boxed right-hand graphic with a 3-column bottom stat bar. Command the viewport with one of:
  - *Centered monumental headline + wide interactive stage* (`70%–92%` width display `<h1>` over an immediate interactive canvas).
  - *Full-bleed photographic or living-canvas takeover* (`100dvh` bleeding to `y = 0` behind a borderless single-line nav).
  - *Layered foreground occlusion* (oversized display type behind a central cutout or interactive focal object).
  - *Wall-to-wall poster choreography* (tightly stacked monumental type with chromatic color-blocking).
- **Strict 3-Size Body Discipline:** Lock at most 3 distinct font sizes across body content (`--text-heading`, `--text-body`, `--text-sm`). Hero `<h1>` and navbar brand wordmarks are exempt so they can lead with architectural scale. Never render `< 13px` (`0.8125rem`) text above the fold.
- **Zero Eyebrow, Badge & Pill Clutter:** Start sections directly with `<h1>` or `<h2>`. Do not perch `.eyebrow`/`.kicker` labels, `ALL CAPS` micro-tags, decorative non-interactive chips/badges, synthetic `"LIVE"`/`"SCROLL"` cues, or `01`/`02` heading prefixes above titles.
- **One Primary Action & Non-Button Selectors:** Give content sections at most one primary CTA button. Use connected segmented toggles, tabs, switches, or `<select>` controls for mode/filter/billing choices rather than button walls.
- **Direct Benefit-First Copy:** Lead headings with user outcomes rather than raw spec metrics, avoid em-dashes or padded filler, and carry equal craft all the way to the footer.

## 3. Pure CSS/Canvas 60fps Choreography (Zero Vendor Lock-In)
- Animate strictly GPU-composited properties (`transform`, `opacity`, `clip-path`, `filter`, SVG `stroke-dashoffset`) using `data-cowok-motion` attributes and pure CSS/Canvas 2D.
- Never bundle GSAP, paid motion primitives, or external CDN scripts.
- Every reveal, scrubber, modal, and tab must remain legible under `@media (prefers-reduced-motion: reduce)` and `@media print` (`opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`) plus `beforeprint` reveal hooks.

## 4. Visual Inspection Checklist (Desktop + 390px Mobile)
Before handoff, inspect both opening and scrolled below-the-fold viewports on Desktop (`1440px`) and Mobile (`390x844`):
- [ ] Single-line desktop navigation with clear scrolled surface separation and stronger brand wordmark presence.
- [ ] Zero 50/50 split hero boilerplate, zero eyebrow kickers, zero decorative non-interactive pills, zero nested card cages.
- [ ] Strict 3-size body scale preserved down to the footer; zero `< 13px` above-the-fold copy; zero horizontal overflow (`scrollWidth <= clientWidth`).
- [ ] Every interactive control (`tabs`, `pricing-toggle`, `modal-open`/`modal-close`, `hyperframes-play`, `hyperframes-scrubber`) transitions DOM/ARIA state cleanly when clicked or scrubbed with keyboard arrows.

## Universal Art Direction Principles (Domain-Agnostic)
- **Art-Directed Styling vs. Literal Simulation:** Favor intentional depth/blur layering, hierarchical scale and density, and generous breathing room over literal physical mimicry or cluttered particle noise.
- **Focal Hierarchy & Kinetic Restraint:** Anchor each viewport to a single primary focal subject; all secondary ambient motion yields in scale, contrast, and velocity so the primary message reads within 3 seconds.
- **Viewport Immersion vs. App Chrome:** Preserve edge-to-edge immersion on full-bleed stages and editorial openings; avoid opaque app topbars or boxy SaaS navigation bars that sever the visual field.
- **Data-UI Visual Cohesion:** Charts, tables, and diagrams embedded inside editorial or product surfaces must share concentric border radii, active semantic surface tokens, and Pre-Attentive Spotlight discipline.
## Visual QC Craft Guardrails (`R39`, `R40`, `R42`, `R45`, `R47` Craft Integrity)
- **Sustained Quality Through Footer (`R40`, `R45`, `qc-anti-slop-linter`):** Extend bespoke layout, explicit link styling (`R40`), sticky navigation/back-to-top ergonomics (`R45`), and domain-authentic visual craft all the way to the footer; zero generic unstyled link dumps or placeholder lorem/AI-slop headings.
- **No Structural Regressions Under Polish (`R39`, `R42`, `R47`):** Preserve clean DOM rhythm, unclipped navigation (`R39`), unwrapped compact controls (`R42`), visible rendered stage canvases (`R47`), and crisp `tabular-nums` alignment while pursuing distinctive visual direction.
- **L1/L2.4/L4 Pipeline Continuity:** Anchor visual direction to the locked `L1` Narrative Blueprint (`BLUEPRINT.md`, `SURFACE_SPECS.md`, `DATA_CONTRACT.md`; legacy aliases `03_UX_FLOW.md`, `05_SCREEN_SPECS.md`, `06_DATA_CONTRACT.md`), respect `L2.4` `media-manifest.json` provenance & photorealism bounds (`cowok://design-craft/lessons/21-python-raster-and-hybrid-media-pipeline`), and iterate up to `3` rounds through `de-design-loop` + `de-detect-3d` / `de-serve-preview` (`cowok://design-craft/lessons/22-bounded-visual-design-loop-and-live-verify`).

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Consume `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`) and `[PROMOTED]` standards in `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md`) (`Confirm > Locked > Creative-Direction Baseline`).
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Ground visual craft in `BLUEPRINT.md` (`03_UX_FLOW.md`), `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`), `DATA_CONTRACT.md` (`06_DATA_CONTRACT.md`), and persist motion/interaction decisions to `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`).
