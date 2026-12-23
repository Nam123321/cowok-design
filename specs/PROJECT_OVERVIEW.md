---
id: "spoke:project-overview"
title: "cowok-design — Executive Project Overview & Living Architecture Narrative"
type: "spoke"
hub: "ARCHITECTURE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:project-overview]"
summary: "Executive cross-hub overview covering positioning, 5 Constitutional Laws, 12-crate Rust + React 19 topology, data/AI/security contracts, and EPIC-01..EPIC-19 roadmap"
applies_when: "Onboarding to cowok-design, compiling viz-spec workbenches, or reviewing end-to-end SSOT alignment"
tags: ["overview", "positioning", "architecture", "security", "roadmap"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@hub:ARCHITECTURE]"
  - "[@hub:DESIGN]"
  - "[@hub:DATA]"
  - "[@hub:AI]"
  - "[@hub:SECURITY]"
  - "[@hub:QUALITY]"
  - "[@hub:ROADMAP]"
---
# `cowok-design` (`uxui-os`) — Executive Project Overview

## 1. Mission & Positioning
**`cowok-design`** is a design-first, agent-native **Mechanized Design & Presentation Harness OS** combining:
- Flow-first executable UI design (`2D SVG Bezier DAG` <-> state-hydrated `iframe` preview),
- HTML-native `16:9` presentation & dual-pane CMS studio (`<16ms` sync),
- `cowok` (Master Orchestrator) + `advisor` (Meta-Agent) autonomous execution fleet (`$UIUX_LIVE_SPEC` `<50ms` hot-apply, `CMP-07` Design Tournament, `Builder != Scorer`),
- `agentskills.io` plugin ecosystem + `Design-Only REA Forge` + 5-stage `DecisionCascadeClient`,
- Dual open interfaces (Human Workbench + Universal Open MCP Server) and 4-channel distribution (`cli`, `desktop` Tauri v2, multi-harness plugin pack, `docker`/OCI).

## 2. Preserved Operating Constitution
Full verbatim text preserved at [project-agents-constitution.md](../.iwish/references/project-agents-constitution.md):
- **5 Constitutional Living Spec SSOT Laws** (2-Tier `4 + 5`: `.cowok-design/specs/` & `.cowok-design/deliverables/<kind>/<slug>/`, preserving `01..09_*.md` aliases).
- **14-Skill Quarantine Fence** (`packages/design-craft/skills/` with 24 runtime skills is sole runtime catalog; 14 dev-time `.agent/skills/*` quarantined).
- **4 Engineering Invariants:** Single-Authority Rust SQLite WAL (`V1..V57`, 124 Prisma mirror models), 4-Gate `CapabilityEnforcer`, SuperAdmin Zero-Leak Boundary (`VITE_ENABLE_CLOUD_ADMIN=false`, Cargo `cloud-control-plane` default off), 9-Locale Formatting Guardian (`en, es, fr, it, ja, ko, pt, vi, zh`).

## 3. System Topology & Reconciled Reality
- **12 Rust Crates (`Cargo.toml`):** `bot-fleet`, `constraint-engine`, `context-compiler`, `domain`, `flow-graph`, `harness-daemon` (74 route modules + `mod.rs`), `html-forge`, `mcp-gateway`, `plugin-host`, `presentation-cms`, `rea-bridge`, `spec-registry`.
- **5 Packages (`packages/*`):** `design-craft`, `host-skills`, `builtin-skills`, `shared-types`, `ui-shell`.
- **Frontend SPA (Vite 8 + React 19, Zero-Tailwind Vanilla CSS):**
  - **`app` Portal (`src/App.jsx`, `WorkbenchShell`):** `/`, `/plugins`, `/settings`, `/presenter/:deckId`.
  - **`superadmin` Portal (`src/portals/superadmin/SuperAdminPortalApp.tsx`, `SuperAdminShell`):** Plane 2 only, stripped in public releases.
- **Database:** Rust `rusqlite` SQLite WAL (`57` migrations, latest `V57__epic18_wave3_byos_threads_and_fts5_rag.sql`), mirrored read-only by `124` Prisma models in `prisma/schema.prisma`.

## 4. Roadmap Summary (`19` Epics, `56` Atomic FRs, `0` Orphans)
- **Completed Baseline (`EPIC-01`..`EPIC-18`):** 18 epics across `VS-01`..`VS-07` (`76` legacy stories archived read-only under `_iwish-output/`).
- **Active Next Epic (`EPIC-19`, `status: draft`):** `STORY-19.1`..`STORY-19.5` under `specs/epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/`:
  1. `STORY-19.1`: `cowok_web_research` (SSRF DNS-pinned + IDPI + opt-in Settings toggle)
  2. `STORY-19.2`: Parallel multi-tool ReAct loop + dynamic round budget + JIT `ask_user` cards
  3. `STORY-19.3`: Project-jailed `cowok_workspace_files` + real `agy` 1.6.1 `provider_actual` telemetry
  4. `STORY-19.4`: Outbound external MCP client + headless `cowok_visual_verify`
  5. `STORY-19.5`: Fail-closed OS/container sandbox runtime (`R2`/`R3`)
