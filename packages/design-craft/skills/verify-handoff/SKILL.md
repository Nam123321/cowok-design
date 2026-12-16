---
name: verify-handoff
version: 3.0.0
category: core
description: Independent 2-Layer R01..R36 QC, waiver reconciliation, nonlinear user simulation, V1 approval, and continuous Living Spec handoff export.
primary_goal: Execute independent R01..R38 visual/interactive QC, waiver checks, and Living Spec handoff.
deliverable_kinds: [all]
tags: [verify, handoff, qc, audit, contrast, overflow, waiver, checklist, kiểm thử, bàn giao]
positive_triggers: [verify, handoff, qc audit, acceptance, kiem thu, ban giao]
anti_triggers: [moodboard, ideation]
risk_tier: 1
---

# Verify Handoff — Independent 2-Layer Audit, Waiver Reconciliation & Living Spec Export

## Primary Goal
Validate the finished multi-page flow or deliverable capsule end to end (visually, structurally, interactively, across all `1..N` declared display modes and `390px`/`1440px` viewports, and via nonlinear human behavior), reconcile active design exception waivers against the **2-Tier (`4 + 5`) Living Specs** (`PROJECT_CONTEXT`, `BRAND_IDENTITY`, `DESIGN_TOKENS`, `PATTERN_LIBRARY` at Tier 1; `BLUEPRINT`, `SURFACE_SPECS`, conditional `DATA_CONTRACT`, `CRAFT_AND_INTERACTION`, `QA_AND_BINDING` per capsule at Tier 2 — retaining `01..09_*.md` aliases), secure human **Approve V1**, and package the deliverable or project handoff bundle.

## Operating Protocol
1. **2-Layer Visual, Structural & Interactive Execution Audit (`R01..R38` via `cowok_visual_qc` / `POST /api/v1/qc/run`):**
   - **Layer 1 Universal Baseline (`R01..R30` + Cognitive Advisory `R37..R38`):** Verify WCAG AA contrast (`>= 4.5:1`), `0` internal jargon/placeholder leaks, `0px` horizontal overflow across `1440px` and `390px`, clickable E2E flow closure (`0` dangling forward CTAs), `4+` interactive states (`app` deliverables), `PATTERN_LIBRARY.md` `[PROMOTED]` coherence matching `applies_to`, plus Layer-1 advisory checks (`R37` Fitts `>= 44x44px` mobile touch target & `R38` Hick/Miller `<= 7` ungrouped peer actions per `cowok://design-craft/lessons/17-cognitive-ux-laws-and-component-heuristics`).
   - **Layer 2 Spec-Compiled Dynamic Project Rules (`R31..R36`, Kind-Aware):** Compile Tier-1 (`R31..R33`) + Tier-2 capsule (`R34..R36` scoped by `kind`: `deck` without charts does not require `DATA_CONTRACT.md` or App 4-substate rules; `COLLECTED / REFERENCE` entries in `PATTERN_LIBRARY.md` never block new deliverables).
   - **Interactive Execution Proof Rubric:**
     - Pass `InteractiveContractLinter` (`0` unknown `data-cowok-motion` attributes, paired `data-cowok-modal-open` / `tabs` / `pricing-toggle` targets, full `role="slider"` + keyboard A11y on `hyperframes-scrubber`).
     - Pass `BoundedDomExecutionProbe` (`<= 12` probed controls, `<= 1500ms` budget, zero `DEAD_INTERACTIVE_CONTROL` P0 defects under normal and `prefers-reduced-motion: reduce` modes, and visible `@media print` / `beforeprint` reveal state).
2. **Waiver Reconciliation, Nonlinear User Simulation & Edge-Case Audit (`simulate-user` + `guard-edge-cases`):**
   - Reconcile active human-approved waivers (`PASS_WITH_USER_WAIVER` recorded in `QA_AND_BINDING.md` / `09_QA_ACCEPTANCE.md`), while **never** exempting hard technical/security invariants (JS crashes, XSS, horizontal layout breakage).
   - Re-verify all 8 `REAL-USER` dimensions (including `JUMP/ABANDON/COPY-PASTE`, Screen-Share Privacy, and Repeat/Batch workflows) plus `E1..E6` UX/Data FMEA classes before certifying readiness.
3. **Walkthrough & Human Gate (`GATE_3_APPROVE_V1`):**
   - Let the user walk through the full clickable flow before sealing Version 1.
4. **Living Spec Parity, `1:1:1` Binding & Handoff Export (`cowok_specs_and_handoff`, `cowok://design-craft/lessons/12-responsive-a11y-and-complete-handoff`, `23-two-tier-deliverable-specs-and-docx-intake`):**
   - Reconcile Tier-1 specs (`PROJECT_CONTEXT.md`, `BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md`) and Tier-2 capsule specs (`BLUEPRINT.md`, `SURFACE_SPECS.md`, conditional `DATA_CONTRACT.md`, `CRAFT_AND_INTERACTION.md`, `QA_AND_BINDING.md`, `artifact.json`), verify `1:1:1` `BLUEPRINT.md <-> <slug>.html` binding, and export either Single Deliverable (`Tier 1 + 1 Capsule`) or Full Project bundle.
## Pre-Export Visual QC Gate (`R39–R54`)
1. Run 2-Layer Visual QC BEFORE exporting any HTML bundle (`POST /api/v1/export/html-bundle` enforces `409 QC_GATE_UNSCANNED_BLOCKED` on unscanned artifacts).
2. Confirm ZERO blockers across `R39` (nav/toolbar/grid `overflow: hidden` clip traps), `R40` (unstyled `#0000EE` links on dark/footer surfaces), `R41` (`--text-muted` WCAG AA `>= 4.5:1` contrast floor), `R42` (wrapped compact control / KPI unit / header clip — `white-space: nowrap`), `R43` (presentation slide font floor `< 16px` body / `< 36px` H1), `R44` (SVG `<text>` elements escaping enclosing `<rect>`), `R45` (long landing ergonomics: sticky nav & back-to-top anchor), `R46` (live runtime page errors, uncaught exceptions & local 404s), `R47` (invisible stage `<canvas>` stuck at `opacity <= 0.05`), `R48` (no `filter: blur(0px)` Backdrop-Root killing `backdrop-filter`), `R49` (Canvas/WebGL `<= 2` active contexts + `img` element / Canvas2D fallback + `<StrictMode>` cleanup, disjoint from `R12` CORS), `R50` (`.cowok-sr`/`aria-hidden` text-split A11y parity), `R51` (GPU-only composited motion properties), `R52` (zero unauthorized external CDN script loaders), `R53` (emulated `prefers-reduced-motion: reduce` live runtime active guard, complementing static `R29`), and `R54` (short-wide `1280×720` laptop viewport fit).
3. **Motion Liveness & Interactive Proof (`M-LIVE-01..04`):** Do NOT stop at static negative safety (`overflow`, `R46..R54`). Before handoff, assert live runtime motion:
   - `M-LIVE-01` **Live Canvas/Shader Frame Delta:** Capture `<canvas>`/`WebGL` frame buffer or state checksum across `t = 0ms -> 700ms` (or pointer/scroll input) and verify real non-zero visual frame change (instant `opacity: 1` static end state under `prefers-reduced-motion: reduce`).
   - `M-LIVE-02` **Active Runtime Consumption:** Verify embedded `window.__cowokMotionRuntime` stages (`M0..M5`), `linear()` curves, or LCG permutations are actively bound to live DOM/Canvas targets (zero dead pasted stubs).
   - `M-LIVE-03` **Real Scroll / FLIP / Slide Transition Interpolation:** Verify continuous `--cowok-scroll-progress` + visual transform on scroll, `document.getAnimations().length > 0` on App FLIP & Deck slide changes (zero `display: none` hard snaps), and `window.__cowokSeekTime` step fidelity.
   - `M-LIVE-04` **Clipped-Child & Scale Guard inside `overflow-x: clip`:** Inspect child bounding rects (nav buttons, badges, sidebar footers) so elements aren't clipped off-screen under `overflow-x: clip`, and confirm `H1 >= H2` heading hierarchy across **desktop `1440×900`**, **short-wide `1280×720`**, **foldable `712×884` & `344×882`**, **desktop footer**, and **mobile `390×844`** (plus `document.fonts.check/load` parity `R33`, or Slides 1/2/3/6 + PPTX XML `>= 10pt` check for decks) before declaring handoff ready.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md`):** Read-only verification against confirmed brand DNA & design system conformance (`de-design-system-audit`).
- **Tier 2 (`BLUEPRINT.md`, `SURFACE_SPECS.md`, `QA_AND_BINDING.md`, `artifact.json`):** `1:1:1` blueprint binding and `R39..R54` / `M-LIVE-01..04` QC receipts.
