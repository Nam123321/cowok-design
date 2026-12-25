---
id: "HUB-ROADMAP"
type: "core-hub"
status: "ACTIVE"
total_stories: 7
completed_baseline_epics: 18
archived_baseline_stories: 76
summary: "Value Streams VS-01..VS-07, Completed Baseline (EPIC-01..EPIC-20, 7 canonical stories in specs/epics/) & Provide/Consume Epic DAG"
applies_when: "Planning epics/stories, checking cross-epic dependencies, or executing EPIC-20"
tags: ["roadmap", "epics", "stories", "dag", "delivery", "epic-20"]
links_to:
  - "[@spoke:epic-dependency-dag]"
  - "[@spoke:legacy-spec-disposition]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# ROADMAP.md — Value Streams & Provide/Consume Epic DAG (`cowok-design`)

> **Index Shard:** `specs/_index/roadmap.yaml` | **Updated:** `2026-12-25` | **Status:** `ACTIVE`
> **Reconciliation Note (`REC-20`):** Legacy `_iwish-output/3. Development/development-roadmap.md` listed stale counts (15 epics). Canonical truth reconciled from `sprint-status.yaml` + codebase: **20 Epics total** (`EPIC-01..EPIC-20` all `completed`, including `7` canonical stories in `specs/epics/`).

## 1. Value Streams & Delivery Phases Overview
- **Completed Maturity Baseline (`18` Epics, `76` archived legacy stories):** `VS-01` (`EPIC-01..03`), `VS-02` (`EPIC-04..05`), `VS-03` (`EPIC-06..07`), `VS-04` (`EPIC-08..09`, `15..17`), `VS-05` (`EPIC-10..12`, `18`), `VS-06` (`EPIC-13`), `VS-07` (`EPIC-14`). Note: Stories `12.2` and `12.3` were `refactored`; Stories `02.2`, `02.3`, `03.1`, `09.3`, and `11.3` were deprecated/cancelled.
- **Completed Canonical Epics (`2` Epics, `7` canonical stories in `specs/epics/`):**
  - **`EPIC-19`** (`VS-05` — *Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox*, `STORY-19.1`..`STORY-19.5`, `status: completed`; `STORY-19.4` kept unified per user override).
  - **`EPIC-20`** (`VS-05` — *MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding*, `STORY-20.1`..`STORY-20.2`, `status: completed`).

## 2. Provide/Consume Cross-Epic Dependency Matrix (`[@epic:*]`)
<!-- BEGIN AUTO-UPSERT:EPIC-DAG -->
| Epic ID | Value Stream | Status | Wave / Track | Provides | Consumes / Depends On |
| :--- | :---: | :---: | :---: | :--- | :--- |
| `[@epic:EPIC-01]` Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry | `VS-01` | `completed` | `Baseline` | `domain-contracts`, `sqlite-wal-registry`, `harness-daemon-core` | — |
| `[@epic:EPIC-02]` JIT Prompt Assembler, KV-Cache Compiler, Hidden SSOT & Craft Skills | `VS-01` | `completed` | `Baseline` | `context-compiler`, `hidden-ssot-appshell-lock`, `cache-preserving-skill-router` | `[@epic:EPIC-01]` |
| `[@epic:EPIC-03]` Project-Scoped Configurable Constraint Engine & <1ms data-ff-id Patcher | `VS-01` | `completed` | `Baseline` | `constraint-engine`, `ff-id-ast-patcher` | `[@epic:EPIC-01]` |
| `[@epic:EPIC-04]` Flow-First 2D SVG Bezier DAG Studio, Security Kernel, Onboarding Doctor & Chat CAS | `VS-02` | `completed` | `Baseline` | `dag-canvas-2d`, `dual-ingress-auth`, `chat-cas-vault` | `[@epic:EPIC-01]`, `[@epic:EPIC-03]` |
| `[@epic:EPIC-05]` Option 5 Storyboard, Live HTML, ChangeProposals, Sketch-to-Polish & Brand Studio | `VS-02` | `completed` | `Baseline` | `sdi-engine`, `change-proposals`, `sketch-polish`, `brand-studio` | `[@epic:EPIC-04]` |
| `[@epic:EPIC-06]` Dual-Pane 16:9 HTML Presentation & Non-Tech CMS Workbench | `VS-03` | `completed` | `Baseline` | `presentation-cms`, `csp-b-2d-charts`, `presenter-mode` | `[@epic:EPIC-01]`, `[@epic:EPIC-03]` |
| `[@epic:EPIC-07]` Pooled 1-Chromium CDP Visual QC & Split Share vs Developer Handoff Exporter | `VS-03` | `completed` | `Baseline` | `pooled-cdp-qc`, `split-export-engine`, `native-ooxml-pptx` | `[@epic:EPIC-06]` |
| `[@epic:EPIC-08]` agentskills.io Repackager, Split DE+DR Runtime, design-craft & Zero-Hardcode Spine | `VS-04` | `completed` | `Baseline` | `plugin-host`, `unified-skill-catalog`, `de-dr-runtime`, `design-craft-package` | `[@epic:EPIC-01]`, `[@epic:EPIC-02]` |
| `[@epic:EPIC-09]` Two-Store /rea DNA Forge & 5-Stage Rust DecisionCascadeClient | `VS-04` | `completed` | `Baseline` | `cowok:rea-firewall-ssrf`, `decision-cascade-client` | `[@epic:EPIC-08]` |
| `[@epic:EPIC-10]` cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament | `VS-05` | `completed` | `Baseline` | `cowok-orchestrator`, `advisor-meta-agent`, `cmp-07-tournament` | `[@epic:EPIC-08]`, `[@epic:EPIC-09]` |
| `[@epic:EPIC-11]` POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway | `VS-05` | `completed` | `Baseline` | `cowok:byok-dns-pinned-ssrf`, `universal-open-mcp-gateway`, `posix-byos-sandbox` | `[@epic:EPIC-10]` |
| `[@epic:EPIC-12]` 4-Channel Packaging, Standalone /api/* Parity & OCI Distribution | `VS-05` | `completed` | `Baseline` | `4-channel-packaging` | `[@epic:EPIC-07]`, `[@epic:EPIC-11]` |
| `[@epic:EPIC-13]` Sealed Anti-Goodhart Benchmark Runner & 25-Case /simulate-user Suite | `VS-06` | `completed` | `Baseline` | `sealed-eval-runner`, `simulate-user-25-suite` | `[@epic:EPIC-07]`, `[@epic:EPIC-10]` |
| `[@epic:EPIC-14]` Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal | `VS-07` | `completed` | `Baseline` | `superadmin-portal`, `telemetry-outbox`, `ed25519-canary-ops` | `[@epic:EPIC-11]`, `[@epic:EPIC-12]` |
| `[@epic:EPIC-15]` Creative Medium JIT Packs, GenUI Tournament Proof & Multi-Tool Export | `VS-04` | `completed` | `Baseline` | `genui-proof-blocks`, `figma-canva-export`, `creative-medium-jit-packs` | `[@epic:EPIC-07]`, `[@epic:EPIC-08]` |
| `[@epic:EPIC-16]` Model-Agnostic Creative Plugins, Unified BYOS/Decision Setup & Active /learn | `VS-04` | `completed` | `Baseline` | `unified-provider-settings`, `active-learn-loop`, `3-tier-tool-registry` | `[@epic:EPIC-08]`, `[@epic:EPIC-09]`, `[@epic:EPIC-11]` |
| `[@epic:EPIC-17]` Verb-First JIT Plugin Governance, Unified Edit Plane (Multi-FX) & Dynamic QC | `VS-04` | `completed` | `Baseline` | `cowok:4-gate-capability-enforcer`, `two-tier-living-spec`, `unified-2tab-edit-plane`, `dynamic-qc-r31-r54` | `[@epic:EPIC-08]`, `[@epic:EPIC-16]` |
| `[@epic:EPIC-18]` Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability | `VS-05` | `completed` | `Baseline` | `cowok:real-cancel-and-rewind`, `cowok:vision-attachment-path-1`, `cowok:truthful-harness-telemetry-v2`, `session-turns-dag`, `fts5-rag-idpi` | `[@epic:EPIC-04]`, `[@epic:EPIC-11]`, `[@epic:EPIC-17]` |
| `[@epic:EPIC-19]` Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox | `VS-05` | `completed` | `Baseline` | `cowok:web-research-ssrf-safe`, `cowok:parallel-react-loop`, `cowok:jit-permission-card`, `cowok:project-jailed-workspace-files`, `cowok:agy-provider-actual-telemetry`, `cowok:outbound-mcp-client`, `cowok:visual-verify-loop`, `cowok:os-container-sandbox-r2-r3` | `[@epic:EPIC-08]`, `[@epic:EPIC-09]`, `[@epic:EPIC-11]`, `[@epic:EPIC-18]` |
| `[@epic:EPIC-20]` MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding | `VS-05` | `completed` | `Baseline` | `cowok:mcp-safe-binary-resolver`, `cowok:mcp-2026-dual-stack-stateless`, `cowok:mcp-sep-1865-apps`, `cowok:mcp-sep-2127-server-card`, `cowok:mcp-disk-verified-host-health` | `[@epic:EPIC-11]`, `[@epic:EPIC-19]` |
<!-- END AUTO-UPSERT:EPIC-DAG -->

## 2.5. Portfolio Wave x Track Schedule (`RoadmapSchedulerEngine`)
<!-- BEGIN AUTO-UPSERT:ROADMAP-SCHEDULE -->
### 2.2. Immediate Action Queue (`READY NOW` vs. `BLOCKED BY`)
| Epic | Readiness | Blocking Dependencies | Horizon | Completed Baseline |
| :--- | :---: | :--- | :---: | :--- |
| `[@epic:EPIC-01]` Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-02]` JIT Prompt Assembler, KV-Cache Compiler, Hidden SSOT & Craft Skills | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-03]` Project-Scoped Configurable Constraint Engine & <1ms data-ff-id Patcher | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-04]` Flow-First 2D SVG Bezier DAG Studio, Security Kernel, Onboarding Doctor & Chat CAS | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-05]` Option 5 Storyboard, Live HTML, ChangeProposals, Sketch-to-Polish & Brand Studio | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-06]` Dual-Pane 16:9 HTML Presentation & Non-Tech CMS Workbench | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-07]` Pooled 1-Chromium CDP Visual QC & Split Share vs Developer Handoff Exporter | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-08]` agentskills.io Repackager, Split DE+DR Runtime, design-craft & Zero-Hardcode Spine | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-09]` Two-Store /rea DNA Forge & 5-Stage Rust DecisionCascadeClient | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-10]` cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-11]` POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-12]` 4-Channel Packaging, Standalone /api/* Parity & OCI Distribution | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-13]` Sealed Anti-Goodhart Benchmark Runner & 25-Case /simulate-user Suite | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-14]` Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-15]` Creative Medium JIT Packs, GenUI Tournament Proof & Multi-Tool Export | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-16]` Model-Agnostic Creative Plugins, Unified BYOS/Decision Setup & Active /learn | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-17]` Verb-First JIT Plugin Governance, Unified Edit Plane (Multi-FX) & Dynamic QC | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-18]` Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability | `completed` | — | `baseline_completed` | Baseline Sealed |
| `[@epic:EPIC-19]` Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox | `completed` | — | `P0_MVP` | Baseline Sealed |
| `[@epic:EPIC-20]` MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding | `completed` | — | `Now` | Baseline Sealed |

### 2.4. Cross-Epic Topological Dependency Graph
```mermaid
flowchart LR
    EPIC_01["EPIC-01: Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry (completed)"]
    EPIC_02["EPIC-02: JIT Prompt Assembler, KV-Cache Compiler, Hidden SSOT & Craft Skills (completed)"]
    EPIC_03["EPIC-03: Project-Scoped Configurable Constraint Engine & <1ms data-ff-id Patcher (completed)"]
    EPIC_04["EPIC-04: Flow-First 2D SVG Bezier DAG Studio, Security Kernel, Onboarding Doctor & Chat CAS (completed)"]
    EPIC_05["EPIC-05: Option 5 Storyboard, Live HTML, ChangeProposals, Sketch-to-Polish & Brand Studio (completed)"]
    EPIC_06["EPIC-06: Dual-Pane 16:9 HTML Presentation & Non-Tech CMS Workbench (completed)"]
    EPIC_07["EPIC-07: Pooled 1-Chromium CDP Visual QC & Split Share vs Developer Handoff Exporter (completed)"]
    EPIC_08["EPIC-08: agentskills.io Repackager, Split DE+DR Runtime, design-craft & Zero-Hardcode Spine (completed)"]
    EPIC_09["EPIC-09: Two-Store /rea DNA Forge & 5-Stage Rust DecisionCascadeClient (completed)"]
    EPIC_10["EPIC-10: cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament (completed)"]
    EPIC_11["EPIC-11: POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway (completed)"]
    EPIC_12["EPIC-12: 4-Channel Packaging, Standalone /api/* Parity & OCI Distribution (completed)"]
    EPIC_13["EPIC-13: Sealed Anti-Goodhart Benchmark Runner & 25-Case /simulate-user Suite (completed)"]
    EPIC_14["EPIC-14: Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal (completed)"]
    EPIC_15["EPIC-15: Creative Medium JIT Packs, GenUI Tournament Proof & Multi-Tool Export (completed)"]
    EPIC_16["EPIC-16: Model-Agnostic Creative Plugins, Unified BYOS/Decision Setup & Active /learn (completed)"]
    EPIC_17["EPIC-17: Verb-First JIT Plugin Governance, Unified Edit Plane (Multi-FX) & Dynamic QC (completed)"]
    EPIC_18["EPIC-18: Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability (completed)"]
    EPIC_19["EPIC-19: Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox (completed)"]
    EPIC_20["EPIC-20: MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 Apps & Zero-Fail Local Onboarding (completed)"]
```
<!-- END AUTO-UPSERT:ROADMAP-SCHEDULE -->

## 3. Completed Epic — `EPIC-20` Execution Waves
- **Wave 1 (`P0`):** [STORY-20.1](epics/VS-05-opc-fleet-mcp-distribution/EPIC-20/STORY-20.1/story.md) (Safe `cowok-design` binary resolver, JSON-RPC 2.0 notification silence/`202 Accepted`, dynamic workspace resolution)
- **Wave 2 (`P1`):** [STORY-20.2](epics/VS-05-opc-fleet-mcp-distribution/EPIC-20/STORY-20.2/story.md) (MCP `2026-07-28` Dual-Stack `server/discover`, `Mcp-Method`/`Mcp-Name`, loopback `Origin` guard, SEP-2127 Server Card, SEP-1865 Apps `ui://`, Claude Desktop/Windsurf, disk-verified health & live verify UI)

## 3.5. Completed Epic — `EPIC-19` Execution Waves
- **Wave 1 (`P0`/`P1`):** [STORY-19.1](epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/STORY-19.1/story.md) (`cowok_web_research`) + [STORY-19.2](epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/STORY-19.2/story.md) (Parallel ReAct & JIT `ask_user`)
- **Wave 2 (`P1`):** [STORY-19.3](epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/STORY-19.3/story.md) (`cowok_workspace_files` & Real `agy` `provider_actual`)
- **Wave 3 (`P2`):** [STORY-19.4](epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/STORY-19.4/story.md) (Outbound MCP & `cowok_visual_verify`) + [STORY-19.5](epics/VS-05-opc-fleet-mcp-distribution/EPIC-19/STORY-19.5/story.md) (OS/Container Sandbox `R2`/`R3`)

## 4. Colocated Roadmap Spokes
- [Epic Dependency DAG](roadmap/epic-dependency-dag.yaml) (`[@spoke:epic-dependency-dag]`)
- [Legacy Spec Disposition Ledger](roadmap/legacy-spec-disposition.yaml) (`[@spoke:legacy-spec-disposition]`)
- [Epics & Vertical Story Slices](epics/)
