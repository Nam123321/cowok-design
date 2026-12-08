---
name: two-tier-deliverable-specs-and-docx-intake
version: 1.0.0
description: 2-tier 4+5 Living Specs, Deliverable Capsules, .docx intake, NEW_DELIVERABLE routing, and PATTERN_LIBRARY Zero Auto-Promote.
stage_affinity: frame-intent
token_cost_estimate: 500
user_guide_visible: true
---

# Lesson 23 — Two-Tier Living Specs (`4 + 5`), Deliverable Capsules & `.docx` Intake

## 1. Two-Tier (`4 + 5`) Living Spec Separation (w/ `01..09` Legacy Aliases)
Never store per-deliverable flows, slide storyboards, or audience-specific creative rules in flat project-wide singletons:
- **Tier 1 — Project Universal DNA (`.cowok-design/specs/` — 4 files):**
  1. `PROJECT_CONTEXT.md` *(alias `01_PRODUCT_BRIEF.md`)*: Positioning, general personas, shared Company Facts, Deliverable Index.
  2. `BRAND_IDENTITY.md` *(alias `02_BRAND_IDENTITY.md`)*: Brand logos (Light/Dark), voice, guardrails, and `CONFIRMED` status.
  3. `DESIGN_TOKENS.md` *(alias `04_DESIGN_TOKENS.md`)*: Perceptual OKLCH tokens, `themeModes`, typography, spacing/radii, WCAG AA.
  4. `PATTERN_LIBRARY.md` *(alias `07_COMPONENT_REGISTRY.md`)*: Split into `## Promoted Standards (Mandatory)` (with `applies_to`) and `## Collected Reference Library (Advisory)`.
- **Tier 2 — Per-Deliverable Capsule (`.cowok-design/deliverables/<kind>/<slug>/` — up to 5 files + `artifact.json`):**
  1. `BLUEPRINT.md` *(alias `03_UX_FLOW.md`)*: App IA/DAG, Website section script, or Deck storyboard (`SLD-01..N`) + `.docx`/PDF/CSV provenance.
  2. `SURFACE_SPECS.md` *(alias `05_SCREEN_SPECS.md`)*: Screens/sections/slides, `L2.4` media slots, speaker notes.
  3. `DATA_CONTRACT.md` *(alias `06_DATA_CONTRACT.md`)*: Mandatory for `app`; conditional for `deck` (charts/tables) and `website` (pricing/forms).
  4. `CRAFT_AND_INTERACTION.md` *(alias `08_INTERACTION_STATES.md`)*: Audience-specific 2D/WebGL/Three.js motion & sub-states.
  5. `QA_AND_BINDING.md` *(alias `09_QA_ACCEPTANCE.md`)* + `artifact.json`: `R34..R36` QC, waivers, and `1:1:1` `BLUEPRINT.md <-> <slug>.html` binding.

## 2. 3-Layer Trigger Router, `NEW_DELIVERABLE` & Same-Kind Ambiguity Gate
- **Layer 1 (Explicit):** Intent chip, `newDeliverable`, `--new-deliverable`, or explicit new-deliverable prompt routes to `NEW_DELIVERABLE`, skipping `L2` brand selection when Tier-1 `BRAND_IDENTITY.md` is `CONFIRMED` (`L0 -> L1 BLUEPRINT -> L2.4 Media -> L3 HTML -> L4 QC`).
- **Layer 2 (Context-Aware):** Different kind w/ Confirmed Brand -> `NEW_DELIVERABLE` (skip `L2`); Quote/edit on active capsule -> `UPDATE_ACTIVE_DELIVERABLE`; Explicit pattern lock -> `PROMOTE_TO_PROJECT_T1`.
- **Layer 3 (Same-Kind Ambiguity Gate):** When a `.docx`/`.pdf`/`.csv`/`.md` arrives while a same-kind deliverable is active and intent is ambiguous, emit `clarify_needed` with 3 choices (`Create new deliverable` [Recommended] | `Update active deliverable` | `Save as reference only`) instead of overwriting.

## 3. `PATTERN_LIBRARY.md` Zero Auto-Promote & `.docx` Intake Hygiene
- **Zero Auto-Promote:** Auto-Collect (`de-promote-pattern` `action: "collect"`) writes strictly to `## Collected Reference Library (Advisory)` (`COLLECTED / REFERENCE`) and never blocks subsequent deliverables. Only explicit human promotion (`action: "promote"`) moves an entry into `## Promoted Standards (Mandatory)` with `applies_to: all | app | website | deck | capsule`.
- **`.docx` Intake Safety:** Enforce `<= 10MB` uncompressed zip-bomb guard, `O_NOFOLLOW`, XML hardening against XXE/DTD entity expansion, path-traversal entry rejection, and HTML script stripping before populating `BLUEPRINT.md` and `artifact.json`.
