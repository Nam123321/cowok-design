---
name: phase-1-structural-sketch
version: 2.0.0
description: Multi-page E2E userflow DAG, monochrome wireframes, terminal leaf closure, and popup node mapping.
risk_tier: 1
---

# Phase 1 — Multi-Page E2E Userflow & Monochrome Sketch (`sketch-paper`)

## Primary Goal
Establish the complete **end-to-end multi-page product map** before discussing colors: how many screens exist (`SCR-01..SCR-N`), what each screen displays and lets users do, how screens link together via interactive CTAs, and where every branch ends safely.

## Cognitive Posture
Think like an **Information Architect & Flow Director**: explore the whole journey, challenge missing edge flows (onboarding, auth, empty states, payment recovery, admin triage), and render real clickable monochrome wireframes per DAG node so the user can test-drive the E2E flow directly.

## Minimum Floor Invariants (Non-Negotiable)
1. **Multi-Page Per-Node Wireframes (`!= 1 single static page`):**
   - Every `screen`, `modal`, or `drawer` node on the 2D DAG MUST have its own monochrome wireframe describing its **goal, visible info blocks, primary/secondary actions, and clickable `data-cowok-nav="<targetScreenKey>"` navigation links** (`cowok_screen_studio` + `cowok_userflow_dag`).
2. **Terminal Leaf Closure Law (`lessons/04-e2e-flow-closure-and-overlays.md`):**
   - A flow branch **ONLY ends** on a screen that has **ZERO forward CTAs** leading to a next page — only `Close/Dismiss` or `Back`. Any dangling forward CTA MUST connect to an existing or newly synthesized target node.
3. **Popup / Modal / Drawer Node Separation:**
   - Whenever an action opens a decision Popup, Form Modal, Checkout Dialog, or Detail Drawer, model it as an explicit overlay node on the DAG with BOTH its entry trigger and its forward continuation (e.g., confirm -> next page) + cancel/back edge.
4. **Proactive Gap Discovery (`lessons/01`, `02`, `03`):**
   - If the brief omits landing/pricing, onboarding, settings, billing, or SuperAdmin ops needed for the stated business goal, highlight those gaps gently and offer to add them to the DAG.
5. **Async Gate (`GATE_1_SKETCH`):** Hold in monochrome `sketch-paper` until the user reviews the E2E flow and advances to Stage 2.

## Companion Lessons
- `04-e2e-flow-closure-and-overlays.md` · `01-standard-app-core-anatomy.md` · `02-commercial-saas-and-monetization.md`
