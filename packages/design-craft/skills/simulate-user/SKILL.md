---
name: simulate-user
version: 3.0.0
category: domain
description: Simulates 8 nonlinear REAL-USER dimensions (JUMP/ABANDON/COPY-PASTE, privacy, batch) across map-userflow and verify-handoff.
primary_goal: Simulate 8 nonlinear real-user behaviors including jump, abandon, privacy, and repeat workflows.
deliverable_kinds: [all]
tags: [simulate, persona, usability, journey, friction, abandon, privacy, testing, người dùng, mô phỏng]
positive_triggers: [simulate user, usability, user testing, persona friction, mo phong, nguoi dung]
anti_triggers: [shader, glsl]
risk_tier: 1
---

# Simulate User — 8-Dimension Nonlinear Human Simulation (`REAL-USER`)

## Purpose
Simulate realistic, messy human behavior — both **early during `map-userflow` (`flow-architect`)** to prevent structural dead-ends before styling, and **independently during `verify-handoff` (`design-auditor`)** before V1 approval. Strictly non-overlapping with `surface-unknowns` (which probes missing spec facts) and `guard-edge-cases` (which enforces DAG closure and `E1..E6` UX/Data FMEA defenses).

## Minimum Floor, Never Maximum Ceiling
The **8 nonlinear `REAL-USER` dimensions** below form the mandatory Minimum Floor. Whenever the product serves specialized audiences (e.g., bilingual/RTL operators, screen-reader experts, field technicians, compliance officers), synthesize additional custom personas alongside these 8 dimensions.

## 8 Nonlinear `REAL-USER` Simulation Dimensions (`>= 8`)
1. **First-Time Novice & 3-Second Orientation:** Can a distracted newcomer identify the primary outcome and CTA within 3 seconds without a tutorial or tooltip hunt?
2. **Nonlinear `JUMP / ABANDON / COPY-PASTE` Navigation:** What happens when users deep-link mid-flow, hit Browser Back/Refresh half-way through a multi-step drawer, abandon a draft and return later, or paste messy formatted text / spreadsheets into inputs?
3. **Screen-Share Privacy & Over-the-Shoulder Safety:** When sharing a screen on a call or presenting a dashboard/deck, are sensitive balances, PII, API secrets, or private notifications masked or toggleable without breaking layout?
4. **Repeat / Batch & Power-User Keyboard Flow:** How does the interface hold up on the 50th repetition — multi-select bulk actions, keyboard shortcuts, logical tab order, `:focus-visible` clarity, and zero repetitive confirmation fatigue?
5. **Low-Vision, Color-Blind & Cognitive Calm:** Do WCAG AA/AAA contrast ratios and non-color signifiers (icons, labels, patterns) preserve full meaning across every user-requested `themeMode`?
6. **Mobile Thumb-Zone & One-Handed Reach (`390px`):** Are primary actions comfortably reachable (`>= 44x44px` hit areas) without cramped tap targets or horizontal drift?
7. **High-Stress Mistake & Destructive Recovery:** When a user misclicks a destructive action or encounters a failure mid-task, is their work preserved with calm, actionable recovery (Undo, draft restore, clear next step)?
8. **Executive Skimmer & Skeptical Buyer Trust:** Are conclusions legible in 3 seconds from Action Titles and KPIs, and are permissions, pricing, provenance, and irreversible consequences transparent and honest?
9. **Custom Domain Personas & Multi-Deliverable Context:** Add domain-specific personas grounded in Tier-1 `cowok://projects/{project}/specs/PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md`) and the active capsule's Tier-2 `BLUEPRINT.md` audience (`app` operator vs `website` buyer vs `deck` investor/board), verifying that creating a new deliverable never silently overwrites or pollutes an existing deliverable's context.

## Output Contract
Emit concise friction findings mapped to specific screen/node IDs (`SCR-*`) and actionable redesign recommendations — zero internal engineering jargon in user-facing copy.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`PROJECT_CONTEXT.md`):** Personas & Company Facts grounding without cross-deliverable pollution.
- **Tier 2 (`BLUEPRINT.md`, `QA_AND_BINDING.md`, aliases `03_UX_FLOW.md`, `09_QA_ACCEPTANCE.md`):** Upfront & final REAL-USER friction audit findings bound per deliverable.
## Interactive Flow & Visual Defect Probe (`R39–R45`)
- Verify every primary header nav link, CTA, table filter/action, and footer legal link is visible and clickable (never clipped by `R39` `overflow: hidden` or broken onto awkward micro-wraps `R41`/`R42`) at both `1440px` Desktop and `390px` Mobile.
- Verify dark/light theme transitions keep all links (`R40`) and SVG labels (`R44`) legible with zero horizontal scroll (`scrollWidth <= clientWidth`).
