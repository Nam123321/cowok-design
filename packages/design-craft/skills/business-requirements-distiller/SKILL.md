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
