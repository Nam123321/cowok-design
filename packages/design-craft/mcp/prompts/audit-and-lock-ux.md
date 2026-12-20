---
name: audit-and-lock-ux
description: Reviews accessibility, visual hierarchy, UX pattern lock readiness, and multi-page handoff completeness.
arguments:
  - name: project
    description: Optional project UUID or slug (defaults to active project).
    required: false
---
Run a thorough UX, motion safety, and multi-page handoff check{{project}}:

1. Inspect project specs, screens, and DAG connectivity via `cowok_project_context` and `cowok_userflow_graph`.
2. Verify UX pattern selections (`cowok_brand_and_patterns`) and ensure navigation hierarchy, empty/error states, and modal back-navigation are locked before visual finalization.
3. Audit HTML previews via `cowok_qc_audit` (`visual_qc`, `sanitize_check`, `contract_check`) ensuring zero raw event handlers, zero horizontal overflow on 390px mobile and 1440px desktop, and clean `data-cowok-motion` / `data-cowok-nav` attributes.
4. Synthesize non-stub specs and `DATA_CONTRACT.md` (`FE Data Contract`) via `cowok_export_and_specs` once screens and patterns are approved (updated 2026-12-17).
