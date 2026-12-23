---
id: "HUB-PRODUCT"
type: "core-hub"
status: "ACTIVE"
summary: "Executive Product Vision, Personas, 2-Tier Living Spec Constitution, Multi-Portal Hierarchy & Functional Requirements Index (FR-01..FR-56)"
applies_when: "Checking FRs ([@fr:*]), Personas ([@persona:*]), Constitutional Laws, or Feature Hierarchy"
tags: ["product", "prd", "fr", "personas", "strategy", "cowok-design"]
links_to:
  - "[@spoke:strategy-and-discovery]"
  - "[@spoke:personas]"
  - "[@spoke:prd-and-functional-reqs]"
  - "[@spoke:user-journeys]"
  - "[@spoke:feature-hierarchy-dag]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# PRODUCT.md — Executive Product & Living Spec Hub (`cowok-design`)

> **Index Shard:** `specs/_index/product.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`
> **Preserved Legacy Constitution:** [.iwish/references/project-agents-constitution.md](../.iwish/references/project-agents-constitution.md)

## 1. Product Vision & Positioning
**`cowok-design` (`uxui-os` — FlowForge Harness OS)** is a design-first, agent-native **Mechanized Design & Presentation Harness OS** that takes intent (**Intention-to-HTML/UI**) to executable, verified HTML/UI applications, websites, and `16:9` interactive presentations for both **humans** (non-tech founders, PMs, designers, marketers, vibe coders) and **AI agents** (`Cowok.ai`, `Claude Code`, `Codex`, `Antigravity`, `Cursor`, `Grok`, `Muse`, `Duet`, `Dot`).

Core product value rests on **7 pillars**:
1. Flow-first executable design workspace (`ScreenState` + `Transition` 2D SVG Bezier DAG, state-hydrated preview, `SDI`, anchored comments, `ChangeProposal` diff gate, version revert, ZIP/GitHub PR export).
2. 2-Tier (`4 + 5`) Living Specification & project-scoped configurable constraint engine (`PROJECT_CONSTRAINTS`, flagship preset `cowok-brand-product-system-v4.3`).
3. HTML-native `16:9` presentation & dual-pane CMS workbench (`<16ms` non-reloading sync, presenter mode, offline CSP-B interactive charts, PDF/HTML/PPTX/Figma/Canva exports).
4. `agentskills.io` plugin ecosystem, 6-state lifecycle, GitHub Cron sync, and `LEARN` valve (`HUMAN_ONLY`).
5. `Design-Only REA & Awesome-RE Forge` + `DecisionCascadeClient` (`TypeSafe JEV` / `Google gemini-decision-1` / `Local-Only Offline`).
6. Autonomous **`cowok`** Master Orchestrator & **`advisor`** Meta-Agent with Execution Agent Fleet (`$UIUX_LIVE_SPEC` `<50ms` hot-apply, `CMP-07` Design Tournament, `Builder != Scorer` `E1..E4`).
7. Dual open interfaces (Human Workbench + Universal Open MCP Server) & 4-channel distribution (`cli`, `desktop` Tauri v2, multi-harness plugin pack, `docker`/OCI).

## 2. The 5 Constitutional Living Spec SSOT Laws (2-Tier `4 + 5`)
All `cowok-design` workspaces maintain the **2-Tier (`4 + 5`) Living Specification** (`.cowok-design/specs/` + `.cowok-design/deliverables/<kind>/<slug>/`, preserving `01..09_*.md` legacy aliases) governed by the **5 Constitutional Laws** verbatim from `.iwish/references/project-agents-constitution.md`:
1. **Law 1 — Single Source of Truth (SSOT Priority Hierarchy):** `Confirmed Project Spec SSOT (L3)` > `User Locked Receipt` > `creative-direction (Anti-Template Baseline)`. Auto-Collect writes `COLLECTED / REFERENCE` only; only human promotion writes `PROMOTED / MANDATORY`.
2. **Law 2 — Provenance Discipline (`Probe-Before-Ask`):** Tag extracted requirements with `ProvenanceStatus::{Confirmed, Inferred, Missing}` via `surface-unknowns`. Never invent missing 1-Way Door decisions or overwrite active deliverables silently.
3. **Law 3 — Logical URI Navigation:** Use portable URIs (`cowok://projects/{project}/specs/{specKey}`, `cowok://projects/{project}/deliverables/{kind}/{slug}/{specKey}`, `cowok://design-craft/lessons/{slug}`, `cowok://skills/{slug}`) and workspace-relative paths — zero hardcoded host paths.
4. **Law 4 — Closed-Loop Flow & 6-Class Edge-Case Completeness:** Close orphan leaf nodes, separate overlays/drawers, include `>= 4` data sub-states (`DEFAULT`, `LOADING`, `EMPTY`, `ERROR`) for `app` deliverables, and run `guard-edge-cases` + `simulate-user`.
5. **Law 5 — Deterministic Verification Before Handoff:** Run visual, contrast, anti-slop, overflow, `1:1:1` Blueprint binding, and kind-aware spec-parity checks (`verify-handoff`) before handoff.

## 3. Active Portals
- **`app`** (`cowok-design Workbench` — `src/App.jsx`, `WorkbenchShell`): Primary human + AI workspace (`/`, `/plugins`, `/settings`, `/presenter/:deckId`).
- **`superadmin`** (`Cloud Control Plane & SuperAdmin Portal` — `src/portals/superadmin/SuperAdminPortalApp.tsx`, `SuperAdminShell`): Plane 2 internal operations portal, compile-time stripped from public builds (`VITE_ENABLE_CLOUD_ADMIN=false`).

## 4. Current Delivery Baseline vs. Active Delta
- **Completed Baseline (`EPIC-01`..`EPIC-18`):** All 18 foundational epics (`FR-01`..`FR-51`, including `ADR-009` and `ADR-010`) are delivered and verified in the brownfield repository.
- **Active Next Epic (`EPIC-19`, `status: draft`):** Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox (`FR-52`..`FR-56`, `STORY-19.1`..`STORY-19.5`).

## 5. Colocated Product Spokes
- [Strategy & Discovery](product/strategy-and-discovery.md) (`[@spoke:strategy-and-discovery]`)
- [Personas](product/personas.yaml) (`[@spoke:personas]`)
- [PRD & Atomic Functional Requirements (`FR-01..FR-56`)](product/prd-and-functional-reqs.md) (`[@spoke:prd-and-functional-reqs]`)
- [User Journeys](product/user-journeys.md) (`[@spoke:user-journeys]`)
- [Feature Hierarchy DAG](product/feature-hierarchy-dag.md) (`[@spoke:feature-hierarchy-dag]`)
