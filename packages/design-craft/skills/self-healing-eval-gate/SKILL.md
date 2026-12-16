---
name: self-healing-eval-gate
version: 2.0.0
category: craft
description: Runs 3-layer design evaluation (Hallmark Floor, Impeccable Audit, State Coverage) with bounded self-healing.
primary_goal: Run bounded 3-layer design evaluation across hallmark floor, craft audit, and state coverage.
deliverable_kinds: [all]
tags: [eval, gate, audit, self-healing, qc, score, hallmark, verification, kiểm định, đánh giá]
positive_triggers: [eval gate, self-healing, design audit, qc gate, kiem dinh]
anti_triggers: [moodboard, ideation]
risk_tier: 2
---

# Self-Healing Evaluation Gate

## Purpose
Orchestrates an independent, deterministic 3-layer design quality gate prior to handoff, pairing read-only defect detection (`design-auditor`) with targeted, reversible remediation passes.

## Minimum Floor, Never Maximum Ceiling
Enforce all three baseline verification layers below as a non-negotiable floor; expand checks freely with domain-specific compliance audits (financial precision, clinical legibility, data honesty, RTL mirroring) whenever the project domain requires deeper verification.

## Operating Protocol
1. **Layer 1 — Hallmark Floor Gate:** Verify WCAG contrast (`>= 4.5:1` body / `>= 3.0:1` UI), zero viewport overflow across target frames, valid semantic HTML/SVG, and zero raw hex or hardcoded demo leaks.
2. **Layer 2 — Impeccable Anti-Slop Audit:** Flag visual clutter, placeholder strings, engine jargon, inconsistent spacing rhythm, and weak hierarchy.
3. **Layer 3 — State & Spec Parity Coverage:** Confirm every required screen, requested `themeMode`, and `>= 4` core + domain interaction states are present and navigable.
4. **Bounded Single-Pass Remediation & Receipt:** Route fixable defects back to the builder for surgical DOM/token patches (`de-patch-dom`) and emit a clean structured QC receipt before final human acceptance.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync audit scorecards, QC findings, and active waivers to `QA_AND_BINDING.md` (`09_QA_ACCEPTANCE.md`) and remediate screen/state gaps in `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`) / `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`).
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Validate token & brand fidelity against `DESIGN_TOKENS.md` (`04_DESIGN_TOKENS.md`) and `BRAND_IDENTITY.md` (`02_BRAND_IDENTITY.md`).
