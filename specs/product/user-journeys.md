---
id: "spoke:user-journeys"
title: "Core User Journeys & 5-Phase Cognitive Progressive UX"
type: "spoke"
hub: "PRODUCT.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:user-journeys]"
summary: "End-to-end journeys for app workbench (5 adaptive entry modes, Dual-Pane CMS, OPC Fleet, Epic-19 runtime flows) and superadmin portal"
applies_when: "Designing flows, running simulate-user, or planning UI stories"
tags: ["journeys", "ux", "flows", "cognitive-progression"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@spoke:personas]"
  - "[@hub:DESIGN]"
---
# User Journeys (`[@spoke:user-journeys]`)

## J1 — 5-Phase Cognitive Progressive Design (`app`, `[@persona:founder-nontech]`, `[@persona:pm-designer-marketer]`)
- **Adaptive Entry Modes:** `GREENFIELD` (`0 -> 4`), `ADD_FEATURE` (`0 -> 1 -> 3 -> 4`), `REVAMP` (`2 -> 3 -> 4`), `MICRO_POLISH` (Phase 3 `<1ms`), `DECK_FROM_APP` (inherit App Brand to `16:9` Deck).
- **Flow:** Day-0 Goal & Locale -> Clarification (`2` Live Direction Pills) -> Phase 1 `sketch-paper` wireframe (App Shell wrapped, 4 data sub-states) -> Phase 2 Brand & Component Studio (user-defined `themeModes[]`) -> Phase 3 Unified 2-Tab Edit Plane (Multi-FX, Quick Variations, Element-Anchored Comments) -> Phase 4 `verify-handoff` QC (`R01..R54`) -> Split Export (`Share & Present` vs `Developer Handoff`).

## J2 — Dual-Pane `16:9` Presentation & CMS Studio (`app`, `[@persona:founder-nontech]`, `[@persona:pm-designer-marketer]`)
- Upload `.docx` / PDF / CSV -> `ChartSpecV12` normalization -> Edit copy/KPIs in left CMS pane (`<16ms` `MessageChannel` sync, zero reload) -> Run Presenter Mode (out-of-band `BroadcastChannel` + pace timer) -> Export Offline HTML, Vector PDF, Canva-Ready, or Figma Scene Graph JSON v2.

## J3 — Autonomous Agent Fleet, Research & Verification (`app`, `[@persona:vibe-coder-engineer]`, `[@persona:external-ai-agent]`)
- Configure BYOS CLI (`agy`, `claude`, `codex` — `ManualOnly`), BYOK API, or Decision Engine (`TypeSafe JEV` / `Google` / `Local-Only Offline`) -> Dispatch `cowok` orchestrator -> *(EPIC-19 delta)* Fetch public docs/GitHub READMEs via `cowok_web_research`, read project files via `cowok_workspace_files`, run up to `4` parallel read-only tools/round with JIT `ask_user` permission cards, inspect real `agy` `provider_actual` telemetry, invoke opt-in external MCP servers + `cowok_visual_verify`, and execute `/rea` Tier `R2`/`R3` inside fail-closed OS/container sandboxes -> Review `ChangeProposal` diff -> Apply / Revert / GitHub PR.

## J4 — Support, Telemetry & Canary Distribution Ops (`superadmin`, `[@persona:superadmin-ops]`)
- Non-tech user submits diagnostic ticket via in-app Support Drawer (zero PII, no GitHub required) -> Operator authenticates via OIDC+MFA+RBAC in Plane 2 `SuperAdminPortalApp` -> Triages ticket, clusters feature requests, inspects `k >= 5` activation funnels -> Publishes Ed25519-signed canary update or global skill quarantine advisory.
