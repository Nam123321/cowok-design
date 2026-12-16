---
name: business-requirements-distiller
version: 1.0.0
category: domain
description: Distills raw product prompts into actors, jobs-to-be-done, KPIs, and scope boundaries.
primary_goal: Distill raw product prompts into actors, jobs-to-be-done, KPIs, and scope boundaries.
deliverable_kinds: [all]
tags: [requirements, prd, jtbd, actors, kpi, scope, domain, personas, yêu cầu, nghiệp vụ]
positive_triggers: [requirements, prd, jtbd, scope, business model, nghiep vu, yeu cau]
anti_triggers: [shader, glsl, typography scale]
risk_tier: 1
---

# Business Requirements Distiller

## Purpose
Translates unstructured user ideas or stakeholder notes into a crisp domain model before any wireframe is drawn.

## Checklist
- Identify primary & secondary personas, core jobs-to-be-done (JTBD), and critical failure costs.
- Define measurable business KPIs (conversion, task completion time, error reduction) and explicit non-goals.
- Map required domain entities, permissions, and key user journeys using `catalogs/domain-blueprints.json`.
- Surface hidden edge cases (multi-currency, offline states, approval thresholds, audit trails) early in Phase 0.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 Project SSOT (`.cowok-design/specs/`):** Ground shared personas, goals, and non-goals in `PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md`).
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Sync distilled journeys to `BLUEPRINT.md` (`03_UX_FLOW.md`) and ViewModel schemas (mandatory for `app`) to `DATA_CONTRACT.md` (`06_DATA_CONTRACT.md`).
