---
name: stageshow-slide
version: 2.0.0
category: craft
description: Composes adaptive executive slides (16:9, 16:10, Auto) with action titles, miniature UI frames, and zero overflow.
primary_goal: Compose adaptive 16:9 and 16:10 executive presentation decks with action titles and zero clipping.
deliverable_kinds: [deck]
tags: [slide, deck, presentation, pitch, keynote, "16:9", storyboard, executive, thuyết trình, trình chiếu]
positive_triggers: [pitch deck, slide deck, presentation, keynote, "16:9 slide", thuyet trinh, trinh chieu]
anti_triggers: [website, landing, web app, spa, observatory, dashboard]
risk_tier: 1
---

# StageShow Adaptive Presentation Craft

## Purpose
Composes crisp, executive-ready HTML5/SVG presentation decks and live miniature UI walkthroughs across adaptive viewport ratios (`16:9`, `16:10`, or `Auto` responsive framing) with clear visual hierarchy, causal storytelling, and zero clipping. Canonical owner absorbing legacy HTML presentation storytelling patterns.

## Minimum Floor, Never Maximum Ceiling
Enforce the baseline slide clarity floor below (adaptive framing, `>= 24px` outer safe margins, `>= 30%` breathing whitespace, action-oriented headline, keyboard navigation). Freely enrich complex narratives with multi-beat walkthrough animations, embedded live charts (`data-viz-storyteller`), device frames (`<Stage>`, `<Window>`, `<Phone>`), or speaker notes when the story benefits.

## Operating Protocol
1. **Adaptive Aspect Ratio (`16:9 | 16:10 | Auto`):** Never hardcode a single rigid pixel canvas; honor the deck's requested aspect ratio via CSS `aspect-ratio` and viewport-capped container scaling with `>= 24px` outer safe margins.
2. **One Core Claim per Slide, Rich Opening Visual & Zero Hard Cuts (`display: none -> flex` FORBIDDEN):** Lead EVERY slide — **including Slide 01** — with a crisp Action Title plus concrete visual proof (`60/40` split, living procedural Canvas/WebGL centerpiece, diagram, or miniature UI frame; never leave half the Stage blank). **Strictly forbid** instantaneous `display: none -> display: flex` hard cuts between slides: transition stacked/layered slides via WAAPI `.animate()` or composited CSS (`opacity`, directional `clip-path`, subtle `scale`/`translate`, staggered child beats, `filter: none` post-settle) synchronized with `window.__cowokSeekTime(ms)` and **zero** web scroll-trigger leakage.
3. **Live Miniature Product Frames (`Autoplay Demo -> First-Touch Handoff`):** When showcasing software flows, embed clean semantic UI frames (`Window`, `Phone`, `Stage`) driven by a deterministic `render(t)` demo loop that hands full manual control to the presenter/viewer upon first click or touch.
4. **Overflow & Accessibility Guard:** Verify zero horizontal or vertical clipping (`qc-layout-overflow`), semantic CSS variables across requested `themeModes`, tabular numerals on metrics, and `ArrowLeft` / `ArrowRight` keyboard navigation.
5. **Deep Reference:** Load [references/adaptive-slide-patterns.md](references/adaptive-slide-patterns.md) for framing ratios, device frames, and causal deck choreography.
## Visual QC Craft Guardrails (R39, R44 & Non-Slide Isolation)
- **R44 SVG Text-Within-Rect Containment:** Ensure every `<svg>` `<text>` and `<tspan>` fits cleanly inside its enclosing `<rect>` / node box (`x + width <= rect.right - padding`, zero sibling box collisions). Expand box width or wrap `<tspan>` lines conservatively.
- **Presentation Floor (`>= 10pt`):** Never emit sub-`10pt` (`< 13.3px`) text inside slide SVG diagrams, KPI footnotes, or exported PPTX runs.
- **Surface Isolation, `.docx` Intake & `1:1:1` Blueprint Binding:** Keep Stageshow `16:9` presenter wrappers strictly scoped to `PRESENTATION` / `STAGESHOW_16_9` capsules (`.cowok-design/deliverables/deck/<slug>/`); NEVER inject slide wrappers into `app` or `website` capsules, and never overwrite an existing Deck capsule when a new `.docx`/PDF/CSV arrives. Bind every deck `1:1:1` across `BLUEPRINT.md` <-> `<slug>.html` <-> `artifact.json` (omitting `DATA_CONTRACT.md` when no chart/table datasets exist) and honor Tier-1 `PATTERN_LIBRARY.md` `[PROMOTED]` entries matching `applies_to: deck | all`.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md`):** Inherit confirmed Tier-1 brand DNA & `[PROMOTED]` deck components (`Zero Auto-Promote`).
- **Tier 2 (`BLUEPRINT.md`, `SURFACE_SPECS.md`, `QA_AND_BINDING.md`, `artifact.json`):** `1:1:1` slide storyboard binding (`SLD-01..N`) and `16:9` layout parity.
