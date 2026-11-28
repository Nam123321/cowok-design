---
name: phase-4-verify-handoff
version: 2.0.0
description: Walkthrough E2E verification, independent QC, V1 approval, and complete multi-page spec + FE contract export.
risk_tier: 1
---

# Phase 4 — Final Verification, Approval V1 & Complete Spec Handoff

## Primary Goal
Validate the finished multi-page flow end to end (visually, structurally, and across mobile/desktop viewports), secure human **Approve V1**, and **at this final step** compile the complete non-stub specification suite, **FE Data Contract (`fe-data-contract.ts`)**, and multi-page Developer Handoff bundle.

## Operating Protocol
1. **Live Visual & Structural Audit (`cowok_visual_qc`):**
   - Verify WCAG AA contrast (`>= 4.5:1`), `0` internal jargon/placeholder leaks, `0px` horizontal overflow across `1440px` and `390px`, clickable E2E flow closure (`0` dangling forward CTAs), `4+` interactive states, and locked UX Pattern coherence.
2. **Walkthrough & Human Gate (`GATE_3_APPROVE_V1`):**
   - Let the user walk through the full clickable flow before sealing Version 1.
3. **Final Step-6 Spec & FE Data Contract Synthesis (`cowok_specs_and_handoff`, `lessons/12`):**
   - Only AFTER V1 is ready/approved, generate `fe-data-contract.ts` (typed ViewModels + Actions across every screen) and compile ALL non-stub docs (`01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`, `USERFLOW_E2E.md`, `UX_PATTERNS.md`, `DECISION_LOG.md`, multi-page `screens/SCR-*.{html,tsx}`, `DESIGN_TOKENS.{css,json}`, `icon-manifest.json`, and multi-page `flow.e2e.spec.ts`).
