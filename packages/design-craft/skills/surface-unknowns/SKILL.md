---
name: surface-unknowns
version: 1.0.0
category: domain
description: Runs Probe-Before-Ask unknown discovery mapping FACT/INFERENCE/HYPOTHESIS/RESIDUAL_UNKNOWN to 9 Living UIUX Specs.
primary_goal: Run Probe-Before-Ask discovery classifying confirmed, inferred, and missing product decisions.
deliverable_kinds: [all]
tags: [unknowns, clarify, provenance, questions, assumptions, intake, discovery, specs, làm rõ, giả định]
positive_triggers: [unknowns, clarify, ambiguous, missing requirements, lam ro]
anti_triggers: [glsl, pixel polish]
risk_tier: 1
---

# Surface Unknowns — Probe-Before-Ask & Epistemic Provenance

## Purpose
Prevent hallucinated product requirements, invented brand tokens, or ungrounded userflow assumptions during `frame-intent`, `map-userflow`, and `direct-brand-style`. Strictly non-overlapping with `simulate-user` (behavioral walkthroughs) and `guard-edge-cases` (structural leaf closure & `E1..E6` boundary states).

## Core Law: `Probe-Before-Ask`
Before asking the user a single clarifying question, inspect every available local source first:
- Uploaded product briefs, `.docx`/PDF/CSV attachments, Brand Guidelines, reference screenshots, design tokens, Tier-1 specs (`cowok://projects/{project}/specs/{PROJECT_CONTEXT,BRAND_IDENTITY,DESIGN_TOKENS,PATTERN_LIBRARY}.md`), and Tier-2 capsule specs (`cowok://projects/{project}/deliverables/{kind}/{slug}/{BLUEPRINT,SURFACE_SPECS,DATA_CONTRACT,CRAFT_AND_INTERACTION,QA_AND_BINDING}.md`, retaining `01..09_*.md` aliases).
- Only escalate genuine **`1-Way Door` residual unknowns** (irreversible scope, monetization, legal/privacy, brand identity, primary target platform, or Same-Kind Deliverable Ambiguity when a new `.docx`/PDF/CSV arrives on an active deliverable) via `ClarificationCardWidget [CMP-06]` with `2–4` concrete options plus open manual input.

## Epistemic Classification -> Living Spec Provenance Mapping
Tag every discovered or missing product/UX fact and synchronize it into the 2-Tier (`4 + 5`) Living Specs:

| Epistemic Class | Living Spec `ProvenanceStatus` | Required Agent Behavior |
| :--- | :--- | :--- |
| **`FACT`** | `ProvenanceStatus::Confirmed` | Verified verbatim from user prompt, `.docx`/PDF brief, Brand Guideline, or locked user decision. Never override with templates. |
| **`INFERENCE`** | `ProvenanceStatus::Inferred` | Logically derived from domain norms or partial evidence (`2-Way Door`). Proceed with a clean reversible default and label transparently. |
| **`HYPOTHESIS`** | `ProvenanceStatus::Inferred` | Plausible UX/business assumption requiring visual validation during Sketch or Design Tournament; mark for user confirmation at the next HITL gate. |
| **`RESIDUAL_UNKNOWN`** | `ProvenanceStatus::Missing` | Material `1-Way Door` gap that cannot be safely invented (e.g., missing requested `themeModes`, payment model, target roles, brand lock, or same-kind `.docx` destination). Open `ClarificationCardWidget [CMP-06]` before locking the spec. |

## 2-Tier Living Spec Coverage Matrix (`4 + 5`, `01..09` Aliases)
Audit unknowns systematically across:
- **Tier 1 (`.cowok-design/specs/`):** `PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md` — personas, Company Facts, Deliverable Index), `BRAND_IDENTITY.md` & `DESIGN_TOKENS.md` (`02_BRAND_IDENTITY.md`, `04_DESIGN_TOKENS.md` — `themeModes`, brand hues, assets), `PATTERN_LIBRARY.md` (`07_COMPONENT_REGISTRY.md` — `PROMOTED` w/ `applies_to` vs `COLLECTED` references).
- **Tier 2 (`.cowok-design/deliverables/<kind>/<slug>/`):** `BLUEPRINT.md` (`03_UX_FLOW.md` — App DAG / Website Script / Deck Storyboard + `.docx` intake), `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`), `DATA_CONTRACT.md` (`06_DATA_CONTRACT.md` — mandatory for `app`, conditional for `deck`/`website`), `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`), `QA_AND_BINDING.md` (`09_QA_ACCEPTANCE.md`).

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`PROJECT_CONTEXT.md`, `BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`):** Provenance-tagged (`CONFIRMED | INFERRED | MISSING`) global DNA & brand locks.
- **Tier 2 (`BLUEPRINT.md`, `SURFACE_SPECS.md`, `DATA_CONTRACT.md`):** Per-deliverable residual unknowns & Same-Kind `.docx` Ambiguity Gate choices.
