---
name: surface-unknowns
version: 1.0.0
category: domain
description: Runs Probe-Before-Ask unknown discovery mapping FACT/INFERENCE/HYPOTHESIS/RESIDUAL_UNKNOWN to 9 Living UIUX Specs.
risk_tier: 1
---

# Surface Unknowns — Probe-Before-Ask & Epistemic Provenance

## Purpose
Prevent hallucinated product requirements, invented brand tokens, or ungrounded userflow assumptions during `frame-intent`, `map-userflow`, and `direct-brand-style`. Strictly non-overlapping with `simulate-user` (behavioral walkthroughs) and `guard-edge-cases` (structural leaf closure & `E1..E6` boundary states).

## Core Law: `Probe-Before-Ask`
Before asking the user a single clarifying question, inspect every available local source first:
- Uploaded product briefs, PRDs, Brand Guidelines, reference screenshots, design tokens, and existing Living Specs (`cowok://projects/{project}/specs/01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`).
- Only escalate genuine **`1-Way Door` residual unknowns** (irreversible scope, monetization, legal/privacy, brand identity, or primary target platform decisions) via `ClarificationCardWidget [CMP-06]` with `2–4` concrete options plus open manual input.

## Epistemic Classification -> Living Spec Provenance Mapping
Tag every discovered or missing product/UX fact and synchronize it directly into the 9 FE/UIUX Living Specs (`01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`):

| Epistemic Class | Living Spec `ProvenanceStatus` | Required Agent Behavior |
| :--- | :--- | :--- |
| **`FACT`** | `ProvenanceStatus::Confirmed` | Verified verbatim from user prompt, uploaded Brand Guideline, or locked user decision. Never override with templates. |
| **`INFERENCE`** | `ProvenanceStatus::Inferred` | Logically derived from domain norms or partial evidence (`2-Way Door`). Proceed with a clean reversible default and label transparently. |
| **`HYPOTHESIS`** | `ProvenanceStatus::Inferred` | Plausible UX/business assumption requiring visual validation during Sketch or Design Tournament; mark for user confirmation at the next HITL gate. |
| **`RESIDUAL_UNKNOWN`** | `ProvenanceStatus::Missing` | Material `1-Way Door` gap that cannot be safely invented (e.g., missing requested `themeModes`, payment model, target roles, brand lock). Open `ClarificationCardWidget [CMP-06]` before locking the spec. |

## Living Spec Coverage Matrix (`01..09`)
Audit unknowns systematically across:
- `01_PRODUCT_BRIEF.md` (personas, JTBD, commercial surfaces, delivery channels, non-goals)
- `02_BRAND_IDENTITY.md` & `04_DESIGN_TOKENS.md` (exact `themeModes`, confirmed brand hues, assets, typography locks)
- `03_UX_FLOW.md` (entry points, branch conditions, navigation shell, overlay conventions, role-restricted flows)
- `05_SCREEN_SPECS.md` & `07_COMPONENT_REGISTRY.md` (screen inventory, locked UX patterns, component contracts)
- `06_DATA_CONTRACT.md` & `08_INTERACTION_STATES.md` (FE ViewModel entities, locales/RTL/CJK, 4+ sub-states, `E1..E6` motion/error states)
- `09_QA_ACCEPTANCE.md` (acceptance thresholds, approved user design exceptions, heritage rules)
