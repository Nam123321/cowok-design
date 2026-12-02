---
name: verify-handoff
version: 3.0.0
category: core
description: Independent 2-Layer R01..R36 QC, waiver reconciliation, nonlinear user simulation, V1 approval, and continuous Living Spec handoff export.
risk_tier: 1
---

# Verify Handoff — Independent 2-Layer Audit, Waiver Reconciliation & Living Spec Export

## Primary Goal
Validate the finished multi-page flow end to end (visually, structurally, interactively, across all `1..N` declared display modes and `390px`/`1440px` viewports, and via nonlinear human behavior), reconcile active design exception waivers against the **continuously maintained** 9 canonical Living Specs (`01_PRODUCT_BRIEF.md .. 09_QA_ACCEPTANCE.md`), secure human **Approve V1**, and package **FE Data Contract (`fe-data-contract.ts`)** plus the multi-page Developer Handoff bundle.

## Operating Protocol
1. **2-Layer Visual, Structural & Interactive Execution Audit (`R01..R38` via `cowok_visual_qc` / `POST /api/v1/qc/run`):**
   - **Layer 1 Universal Baseline (`R01..R30` + Cognitive Advisory `R37..R38`):** Verify WCAG AA contrast (`>= 4.5:1`), `0` internal jargon/placeholder leaks, `0px` horizontal overflow across `1440px` and `390px`, clickable E2E flow closure (`0` dangling forward CTAs), `4+` interactive states, locked UX Pattern coherence, plus Layer-1 advisory checks (`R37` Fitts `>= 44x44px` mobile touch target & `R38` Hick/Miller `<= 7` ungrouped peer actions per `cowok://design-craft/lessons/17-cognitive-ux-laws-and-component-heuristics`).
   - **Layer 2 Spec-Compiled Dynamic Project Rules (`R31..R36`):** Compile and verify dynamic rules continuously across all `1..N` declared display modes (`CONFIRMED -> BLOCKER`, `INFERRED -> WARN`, `MISSING -> INFO`) — never assume binary Light/Dark only and never defer Living Spec compilation to this final step.
   - **Interactive Execution Proof Rubric:**
     - Pass `InteractiveContractLinter` (`0` unknown `data-cowok-motion` attributes, paired `data-cowok-modal-open` / `tabs` / `pricing-toggle` targets, full `role="slider"` + keyboard A11y on `hyperframes-scrubber`).
     - Pass `BoundedDomExecutionProbe` (`<= 12` probed controls, `<= 1500ms` budget, zero `DEAD_INTERACTIVE_CONTROL` P0 defects under normal and `prefers-reduced-motion: reduce` modes, and visible `@media print` / `beforeprint` reveal state).
2. **Waiver Reconciliation, Nonlinear User Simulation & Edge-Case Audit (`simulate-user` + `guard-edge-cases`):**
   - Reconcile active human-approved waivers (`PASS_WITH_USER_WAIVER` recorded in `09_QA_ACCEPTANCE.md`), while **never** exempting hard technical/security invariants (JS crashes, XSS, horizontal layout breakage).
   - Re-verify all 8 `REAL-USER` dimensions (including `JUMP/ABANDON/COPY-PASTE`, Screen-Share Privacy, and Repeat/Batch workflows) plus `E1..E6` UX/Data FMEA classes before certifying readiness.
3. **Walkthrough & Human Gate (`GATE_3_APPROVE_V1`):**
   - Let the user walk through the full clickable flow before sealing Version 1.
4. **Living Spec Parity Check, FE Data Contract & Handoff Export (`cowok_specs_and_handoff`, `cowok://design-craft/lessons/12-responsive-a11y-and-complete-handoff`):**
   - Reconcile all 9 continuously updated canonical Living Specs under `.cowok-design/specs/` (`01_PRODUCT_BRIEF.md`, `02_BRAND_IDENTITY.md`, `03_UX_FLOW.md`, `04_DESIGN_TOKENS.md`, `05_SCREEN_SPECS.md`, `06_DATA_CONTRACT.md`, `07_COMPONENT_REGISTRY.md`, `08_INTERACTION_STATES.md`, `09_QA_ACCEPTANCE.md` via `cowok://projects/{project}/specs/{specKey}`) for zero drift, finalize `fe-data-contract.ts` (typed ViewModels + Actions across every screen), and package multi-page `screens/SCR-*.{html,tsx}`, `DESIGN_TOKENS.{css,json}`, `icon-manifest.json`, and `flow.e2e.spec.ts`.
## Pre-Export Visual QC Gate (`R39–R45`)
1. Run 2-Layer Visual QC BEFORE exporting any HTML bundle (`POST /api/v1/export/html-bundle` enforces `409 QC_GATE_UNSCANNED_BLOCKED` on unscanned artifacts).
2. Confirm ZERO blockers across `R39` (nav/toolbar/grid `overflow: hidden` clip traps), `R40` (unstyled `#0000EE` links on dark/footer surfaces), `R41` (KPI unit/currency orphan wraps), `R42` (table badge/footer spacing), `R43` (placeholder/generic boilerplate), `R44` (SVG `<text>`/`<tspan>` escaping enclosing `<rect>`), and `R45` (contrast/readability floors).
3. Inspect captured screenshots at `1440px` desktop, `1440px` footer, and `390px` mobile (or Slides 1/2/3/6 + PPTX XML `>= 10pt` check for decks) before declaring handoff ready.
