---
name: map-userflow
version: 3.0.0
category: core
description: Multi-page E2E userflow DAG, monochrome wireframes, early nonlinear user simulation, and edge-case leaf closure.
primary_goal: Map closed-loop multi-page E2E userflow DAGs with separate modals and nonlinear simulation.
deliverable_kinds: [app, website]
tags: [userflow, dag, navigation, routes, sitemap, journey, screens, modal, luồng, điều hướng]
positive_triggers: [userflow, user flow, navigation, sitemap, journey, luong, dieu huong]
anti_triggers: [pitch deck, keynote, glsl]
risk_tier: 1
---

# Map Userflow — Multi-Page E2E Architecture & Monochrome Sketch

## Primary Goal
Establish the complete **end-to-end multi-page product map** before discussing colors: how many screens exist (`SCR-01..SCR-N`), what each screen displays and lets users do, how screens link together via interactive CTAs, and where every branch closes safely under real human behavior.

## Cognitive Posture
Think like an **Information Architect & Flow Director**: explore the full journey, invoke `simulate-user` early (nonlinear `JUMP/ABANDON/COPY-PASTE`, screen-share privacy, repeat/batch behavior), invoke `guard-edge-cases` for leaf closure + 6 UX/Data FMEA classes (`E1..E6`), invoke `surface-unknowns` for unresolved flow branches, and render clickable monochrome wireframes per DAG node.

## Minimum Floor Invariants (Non-Negotiable)
1. **Multi-Page Per-Node Wireframes (`!= 1 single static page`):**
   - Every `screen`, `modal`, or `drawer` node on the 2D DAG MUST have its own monochrome wireframe describing its **goal, visible info blocks, primary/secondary actions, and clickable `data-cowok-nav="<targetScreenKey>"` navigation links** (`cowok_screen_studio` + `cowok_userflow_graph`).
   - **Strict 1:1 `screenKey` & `outgoing_edges` Parity:** Every `cowok_screen_studio` `nodeId` MUST match an existing DAG `screenKey` verbatim, every `data-cowok-nav="<targetScreenKey>"` CTA MUST match the node's outgoing DAG edges 1:1 (never invent aliases like `scene-inspect` for `scene-inspector` or wire undocumented jumps to `settings` from workspace pages), and every screen MUST provide all 4 state panels (`default`, `loading`, `empty`, `error`) using `[data-cowok-tab-panel]` attributes (`hidden` on non-default panels). Do NOT render duplicate visible inline `[Default][Loading][Empty][Error]` button strips inside pages — the `cowok-design` Canvas toolbar coordinates state switching automatically.
2. **Terminal Leaf Closure Law (`cowok://design-craft/lessons/04-e2e-flow-closure-and-overlays`):**
   - A flow branch **ONLY ends** on a screen that has **ZERO forward CTAs** leading to a next page — only `Close/Dismiss` or `Back`. Any dangling forward CTA MUST connect to an existing or newly synthesized target node.
3. **Popup / Modal / Drawer Node Separation:**
   - Whenever an action opens a decision Popup, Form Modal, Checkout Dialog, or Detail Drawer, model it as an explicit overlay node on the DAG with BOTH its entry trigger and its forward continuation + cancel/back edge.
4. **App Architecture & Multi-Portal Separation (`portalKey` vs `featureGroup`):**
   - For applications serving **multiple distinct user portals/apps** (e.g., `customer-app`, `merchant-portal`, `admin-portal`), call `cowok_userflow_graph` separately per `portalKey` (and `portalTitle`) so each Portal maintains its own clean closed-loop DAG and FE shell.
   - Within each Portal, always decompose into explicit **Feature Groups (`featureGroup`)** — separating **Global App Shell / System Settings** (`settings` — e.g. API Keys Vault, Local CLI Bridge, Account, Workspace Billing), **Shared Global Libraries** (`brand-assets` — e.g. Brand Kit, Character Vault, Templates), and **Core Per-Project Feature Flows** (e.g. `projects-hub`, `studio-workspace`, `animatic-preview`, `render-export`).
   - NEVER wire Global Settings or Account screens into per-project workflows as sequential steps or project nodes; Settings belong to the Global App Shell (`featureGroup: "settings"`) accessible via top-level Shell navigation (`projects-hub -> settings`).
   - Assign `sharedAppShellId` consistently (`sidebar-topbar`, `topbar`, `mobile-tabs`, or `chromeless` for auth/landing routes) so every non-chromeless `screen` renders inside a shared interactive Portal chrome in Sketch preview, and `modal` nodes project over their source parent screen with a clickable close (`data-cowok-nav="<parentScreenKey>"`) link. NEVER replace shared Portal navigation with isolated `"Back to Projects Hub"` buttons.
   - When reorganizing an existing tangled or flat DAG, pass `replaceExisting: true` to `cowok_userflow_graph(action="upsert")` so stale legacy edges in that portal are cleared atomically.
5. **Early Nonlinear Simulation & Edge-Case Defense:**
   - Run `simulate-user` (`REAL-USER` 8 dimensions) and `guard-edge-cases` (`E1..E6`) during wireframe architecture so dead-ends, privacy leaks, and destructive mistakes are prevented before brand polish.
6. **Async Gate (`GATE_1_CONTENT_AND_FLOW` / `GATE_1_SKETCH`) & Tier-2 Capsule Scoping:** Hold in monochrome `sketch-paper` until the user reviews the deliverable's Tier-2 `BLUEPRINT.md` (`cowok://projects/{project}/deliverables/{kind}/{slug}/BLUEPRINT.md`, legacy alias `03_UX_FLOW.md`) — App IA/Userflow DAG, Website Section Narrative Script, or 16:9 Presentation Storyboard (`.docx`/PDF/CSV intake) — before rendering. Conditional `DATA_CONTRACT.md` is mandatory for `app` and optional for `deck`/`website` unless charts, tables, pricing, or form schemas exist.
7. **Domain-Authentic Monochrome Sketch Persistence (`!= Empty Metadata Cards`):** Never leave primary screen nodes without rendered wireframe HTML after building a userflow. Persist domain-authentic wireframe HTML for the primary screens via `cowok_screen_studio(action="batch_upsert_screens")` reflecting the real product workspace structure (e.g., 35/65 Split-Screen ChatOps + Vertical Scene Cards for an AI Video Studio).

## Companion Lessons (Load JIT via `cowok://design-craft/lessons/{slug}`)
- `04-e2e-flow-closure-and-overlays` · `01-standard-app-core-anatomy` · `02-commercial-saas-and-monetization` · `17-cognitive-ux-laws-and-component-heuristics` · `23-two-tier-deliverable-specs-and-docx-intake`

## Living Spec Sync Targets (2-Tier 4+5)
- **Tier 1 (`PROJECT_CONTEXT.md`):** Deliverable Index link + shared Company Facts.
- **Tier 2 (`BLUEPRINT.md`, `DATA_CONTRACT.md`):** App DAG / Website narrative / Deck storyboard (`de-deliverable-capsule`).
