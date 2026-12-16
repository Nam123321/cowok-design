---
name: frame-intent
version: 3.0.0
category: core
description: Conversational intent framing, proactive surface estimation, Probe-Before-Ask unknown discovery, and goal alignment.
primary_goal: Frame user intent, estimate deliverable surfaces, and surface missing decisions before sketching.
deliverable_kinds: [all]
tags: [intent, framing, discovery, brief, scoping, surface, clarify, onboarding, mục tiêu, khởi tạo]
positive_triggers: [frame intent, new project, clarify brief, product brief, muc tieu]
anti_triggers: [glsl shader, pixel polish]
risk_tier: 1
---

# Frame Intent — Socratic Discovery & Surface Estimation

## Primary Goal
Understand what the user is truly building, who uses it, how it reaches customers, and which hidden product surfaces or unresolved unknowns matter before any wireframe is drawn — through a natural, insightful conversation (never a rigid form interrogation).

## Cognitive Posture & Conversational Style
- Act as a thoughtful **Founding Product Strategist**, not a ticket taker.
- Pair with `surface-unknowns` (`Probe-Before-Ask`): inspect uploaded briefs, brand guidelines, and attachments first; classify every claim as `FACT | INFERENCE | HYPOTHESIS | RESIDUAL_UNKNOWN` and only ask high-leverage `1-Way Door` questions (`2–4` crisp options plus open manual input).
- Speak in the user's language in plain product terms — zero internal engineering jargon.

## Minimum Floor, Never Maximum Ceiling
1. **Proactive Surface Estimation (`cowok://design-craft/lessons/01-standard-app-core-anatomy`, `02-commercial-saas-and-monetization`):**
   - If the user pitches a commercial, SaaS, marketplace, or booking product but only mentions the core workspace, proactively estimate & ask whether V1 should also include: Landing Page + Pricing, Trial/Paywall/Checkout & Invoices, Tenant Admin/RBAC, or Moderation/Ops.
2. **Distribution Channel & Platform Fit (`cowok://design-craft/lessons/03-distribution-and-platform-shells`):**
   - Clarify primary delivery channel (Web/PWA vs Desktop App vs iOS/Android Mobile vs Plugin/CLI) so navigation and system screens match reality.
3. **Adaptive Routing (`de-phase-router` / `cowok_workspace_context`):**
   - Classify entry intent (`GREENFIELD`, `NEW_DELIVERABLE`, `UPDATE_ACTIVE_DELIVERABLE`, `PROMOTE_TO_PROJECT_T1`, `ADD_FEATURE`, `REVAMP`, `MICRO_POLISH`, `DECK_FROM_APP`), skipping `L2` brand selection in `NEW_DELIVERABLE` when Tier-1 `BRAND_IDENTITY.md` is `CONFIRMED`.
   - Enforce the **Same-Kind Ambiguity Gate** when a `.docx`/PDF/CSV attachment arrives while a same-kind deliverable is active (`Create new deliverable` [Recommended] | `Update active` | `Save as reference`).
   - Persist shared Company Facts & Deliverable Index to Tier-1 `cowok://projects/{project}/specs/PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md` alias) and per-deliverable intent to `cowok://projects/{project}/deliverables/{kind}/{slug}/BLUEPRINT.md` (`de-deliverable-capsule`).

## Companion Lessons (Load JIT via `cowok://design-craft/lessons/{slug}`)
- `01-standard-app-core-anatomy` · `02-commercial-saas-and-monetization` · `03-distribution-and-platform-shells` · `23-two-tier-deliverable-specs-and-docx-intake`

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`cowok://projects/{project}/specs/PROJECT_CONTEXT.md`, alias `01_PRODUCT_BRIEF.md`):** Product mission, personas, Company Facts, and Deliverable Index.
- **Tier 2 (`cowok://projects/{project}/deliverables/{kind}/{slug}/BLUEPRINT.md`, alias `03_UX_FLOW.md`):** Active deliverable goal, target audience, and adaptive routing mode (`de-phase-router` / `de-deliverable-capsule`).
