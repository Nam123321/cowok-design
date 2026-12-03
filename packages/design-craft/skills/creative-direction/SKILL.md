---
name: creative-direction
version: 2.0.0
category: craft
description: Sets unmistakable anti-template visual direction, 3-size body discipline, prior-art discovery, and 60fps CSS/Canvas motion.
risk_tier: 1
---

# Creative Direction & Anti-Template Craft

## Purpose
Establish an unmistakable visual point of view before writing markup. Reject generic SaaS templates, 50/50 split hero defaults, decorative pill clutter, and passive text walls in favor of editorial scale, surface-driven palettes, multi-angle prior-art discovery, and purpose-built 60fps CSS/Canvas motion. Active across both `direct-brand-style` and `craft-screen` (including 3-style Quick Variations).

## Craft Precedence Hierarchy (Non-Negotiable)
1. **`Confirmed Project Spec SSOT` (`ProvenanceStatus::Confirmed`)** — Customer Brand Guidelines and confirmed spec tokens always take precedence.
2. **`User Locked Receipt` (`LOCKED_RULE_RECEIPT`)** — Locked user aesthetic and UX pattern choices are never overwritten silently.
3. **`creative-direction` Anti-Template Baseline** — Governs open creative decisions and protects against generic boilerplate whenever no confirmed brand rule overrides it.

## 1. Multi-Angle Prior-Art Discovery (Before First Layout)
When the domain or aesthetic is open, decompose visual research into 3 to 5 non-overlapping angles before committing to structure:
1. **Material & Surface Ground:** Derive palette, contrast, and texture from the subject's physical materials, instruments, and environment rather than generic dark-neon or beige-terracotta defaults.
2. **Spatial Opening Archetype:** Match the opening viewport to the format. Newsrooms, dashboards, docs, tools, and directories open directly into live content or workspace controls without a marketing banner. Brand, product, and showcase pages earn a full-bleed stage.
3. **Typography & Scale Tension:** Pair at most 2 font families (`tabular-nums` for numbers instead of adding a 3rd monospace font unless building a code/terminal tool).
4. **Kinetic Signature & Proof:** Identify one signature interactive or kinetic beat the viewer can operate directly (storyboard scrubber, live diagram, split comparison, interactive state control).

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
## Visual QC Craft Guardrails (R40, R43 & R45 Craft Integrity)
- **R43/R45 Sustained Quality Through Footer:** Extend bespoke layout, explicit link styling (`R40`), and domain-authentic visual craft all the way to the footer; zero generic unstyled link dumps or placeholder lorem/AI-slop headings.
- **No Structural Regressions Under Polish:** Preserve clean DOM rhythm, unclipped navigation (`R39`), and crisp `tabular-nums` (`R41`) while pursuing distinctive visual direction.
