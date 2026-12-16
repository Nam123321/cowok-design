---
name: guard-edge-cases
version: 3.0.0
category: craft
description: Enforces DAG leaf closure, overlay separation, >=4 SubStates, and 6 UX/Data FMEA classes (E1..E6) across flows and screens.
primary_goal: Enforce DAG leaf closure, overlay separation, 4 UI states, and 6 UX/data edge-case classes.
deliverable_kinds: [all]
tags: [edge-case, fmea, empty, loading, error, overlay, closure, states, trạng thái, ngoại lệ]
positive_triggers: [edge case, empty state, loading state, error state, fmea, trang thai]
anti_triggers: [brand moodboard, pitch deck]
risk_tier: 2
---

# Guard Edge Cases — Flow Closure, SubStates & 6 UX/Data FMEA Classes

## Purpose
Guarantee every multi-page product flow and rendered screen survives extreme data, hostile inputs, network instability, concurrency conflicts, and constrained devices — active across `map-userflow`, `craft-screen`, and `verify-handoff`. Supersedes `flow-state-completer` and stays strictly non-overlapping with `simulate-user` (human persona behavior) and `surface-unknowns` (spec provenance probing).

## 1. Structural Flow & Overlay Closure Floor
- **Terminal Leaf Closure (`cowok://design-craft/lessons/04-e2e-flow-closure-and-overlays`):** A flow branch terminates ONLY on a leaf node with **zero unlinked forward CTAs** (containing only `Close/Dismiss` or `Back`).
- **Popup / Modal / Drawer Separation:** Every decision Popup, Form Modal, Checkout Dialog, or Detail Drawer MUST exist as its own DAG node with explicit entry trigger, forward continuation, and cancel/dismiss edges.
- **Baseline SubStates (`>= 4` per Screen):** Cover `default`, `loading`, `empty`, and `error` on every view, expanding naturally with domain states (`permission-denied`, `payment-failed`, `session-expired`, `offline-queued`).

## 2. Six UX & Data FMEA Edge-Case Classes (`E1..E6`)
Audit and defend every interactive screen against all 6 boundary classes:
- **`E1` — Cardinality Extremes (`0 / 1 / 10,000+` items):** Design meaningful zero-state onboarding (`0`), non-awkward singular grammar/layout (`1`), and virtualized/paginated/searchable density (`10,000+`) without layout collapse.
- **`E2` — String, Locale & Arithmetic Extremes:** Defend `120+`-character unbroken titles/emails, Vietnamese stacked diacritics, CJK/RTL expansion (`>= +35%`), zero/negative currency values, and percentage breakdowns summing cleanly to `100%`.
- **`E3` — Access Boundary & Air-Gapped States (`401 / 403 / local_only`):** Handle unauthenticated deep links (`401` with post-login return), insufficient role permissions (`403` calm request-access state), and offline/air-gapped `local_only` mode without broken UI or leaked data.
- **`E4` — Slow 3G, Latency & Double-Submit Safety:** Provide non-shifting skeletons, `aria-busy` disabled submit buttons, idempotent action guards preventing duplicate charges/submissions, and timeout retry affordances.
- **`E5` — Concurrency Conflict (`409` OCC), `LockedRuleChangeReceipt` & Read-Only History:** Surface clear merge/reload choices on `409` optimistic concurrency conflicts, honor locked brand/pattern receipts without silent overwrites, and render historical snapshots strictly read-only.
- **`E6` — Constrained Viewport (`344px`), Motion & Hardware Fallbacks:** Hold `0px` horizontal overflow down to `344px–390px` narrow mobile viewports, honor `@media (prefers-reduced-motion: reduce)` and `@media print`, and provide crisp 2D SVG/CSS fallbacks when WebGL contexts are unavailable.

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 2 Capsule (`.cowok-design/deliverables/<kind>/<slug>/`):** Record `E1..E6` edge-case defenses, error/empty/offline surface behaviors, and latency/conflict handling in `SURFACE_SPECS.md` (`05_SCREEN_SPECS.md`), `CRAFT_AND_INTERACTION.md` (`08_INTERACTION_STATES.md`), and `DATA_CONTRACT.md` (`06_DATA_CONTRACT.md`).
