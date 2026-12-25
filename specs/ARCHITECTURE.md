---
id: "HUB-ARCHITECTURE"
type: "core-hub"
status: "ACTIVE"
summary: "5-Layer Day-1 Rust Hybrid Harness Architecture (12 crates + 5 packages + Vite 8/React 19 SPA), Capacity Phasing, Colocation & ADR/TDR Registry"
applies_when: "Designing system architecture, checking phasing thresholds, ADRs ([@adr:*]), crate boundaries, or colocation paths"
tags: ["architecture", "topology", "phasing", "adr", "colocation", "rust-core"]
links_to:
  - "[@spoke:tech-stack-phasing]"
  - "[@spoke:colocation-profile]"
  - "[@spoke:adr-registry]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# ARCHITECTURE.md — System Architecture & Phasing Hub (`cowok-design`)

> **Interactive Simulator:** [architecture-phasing-simulator.html](architecture/visuals/architecture-phasing-simulator.html)
> **Index Shard:** `specs/_index/architecture.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. 5-Layer Day-1 Rust Hybrid Harness Topology
```mermaid
flowchart TD
  subgraph L1["1. Human Workbench Layer (Vite v8 + React 19 SPA — Root src/)"]
    AppPortal["app Portal (src/App.jsx · WorkbenchShell · /, /plugins, /settings, /presenter/:deckId)"]
    SuperAdmin["superadmin Portal (src/portals/superadmin/ · VITE_ENABLE_CLOUD_ADMIN gated)"]
    Bff["In-Process Guarded BFF (src/app/api/ + src/lib/vite-bff-routes.ts)"]
  end

  subgraph L2["2. Orchestration, Skills & REA Layer"]
    BotFleet["crates/bot-fleet (cowok, advisor, BYOS/BYOK, DecisionCascade)"]
    PluginHost["crates/plugin-host (agentskills.io, 4-Gate CapabilityEnforcer, Cron)"]
    ContextComp["crates/context-compiler (2-Breakpoint KV-Cache Compiler, 3-Zone Router)"]
    ReaBridge["crates/rea-bridge (Design-Only REA & License/ToS/SSRF Firewall)"]
  end

  subgraph L3["3. Rust Core Harness Workspace (Cargo.toml — 12 Crates)"]
    Daemon["crates/harness-daemon (Axum + Tokio · 74 Route Modules + mod.rs · Dual-Ingress Auth)"]
    Domain["crates/domain (ts-rs + serde Shared Contracts)"]
    SpecReg["crates/spec-registry (rusqlite SQLite WAL · V1..V57 · 124 Prisma Mirror Models)"]
    Constraint["crates/constraint-engine (oxc AST Linter · <1ms data-ff-id Patcher)"]
    FlowGraph["crates/flow-graph (2D SVG Bezier DAG · Cycle Guard · Atomic Drafts)"]
    HtmlForge["crates/html-forge (Live HTML Forge · Fixtures · Export Bundler)"]
    PresCms["crates/presentation-cms (Dual-Pane 16:9 CMS · lol_html + html5ever)"]
    McpGw["crates/mcp-gateway (Universal Open MCP 2026-07-28 Dual-Stack stdio & Streamable HTTP)"]
  end

  subgraph L4["4. Independent Verification & Visual QC"]
    Eval["Sealed Anti-Goodhart Eval (tests/eval/sealed/, chmod 444)"]
    Cdp["Pooled 1-Chromium CDP Visual QC (R01..R54) + cowok_visual_verify (EPIC-19)"]
  end

  subgraph L5["5. External Ecosystem & Runtime Isolation"]
    Hosts["External Hosts (Cowok.ai, Claude Code/Desktop, Codex, Antigravity, Cursor, Windsurf)"]
    Sandbox["OS/Container Sandbox R2/R3 (Seatbelt / bwrap / OCI — EPIC-19)"]
  end

  AppPortal --> Bff --> Daemon
  SuperAdmin -.->|"Plane 2 build only"| Daemon
  Daemon --> BotFleet & PluginHost & ContextComp & ReaBridge
  Daemon --> SpecReg & Constraint & FlowGraph & HtmlForge & PresCms & McpGw
  BotFleet --> Domain
  McpGw <--> Hosts
  HtmlForge --> Cdp
  ReaBridge --> Sandbox
  Daemon --> Eval
```

## 2. Reconciled Monorepo Reality (`12` Rust Crates + `5` Workspace Packages)
- **Rust Workspace (`Cargo.toml` — 12 Crates):** `bot-fleet`, `constraint-engine`, `context-compiler` *(reconciled from legacy "11 crates" doc)*, `domain`, `flow-graph`, `harness-daemon`, `html-forge`, `mcp-gateway`, `plugin-host`, `presentation-cms`, `rea-bridge`, `spec-registry`.
- **Workspace Packages (`packages/*` — 5 Packages):**
  - `packages/design-craft` — Sole canonical runtime skill catalog (**24** skills, **24** lessons, templates, rubrics, MCP instructions).
  - `packages/host-skills` — Host-only spine skills (`cowok-host-spine`, `project-spec-synthesizer`, `research-decision-room`).
  - `packages/builtin-skills` — Built-in skill assets, design systems (`376` MIT entries), templates, and upstream skill pins.
  - `packages/shared-types` — `ts-rs` generated TypeScript types + matching Zod schemas.
  - `packages/ui-shell` — Shared shell layout primitives and design tokens.
- **Packaging Targets (`packaging/`):** `packaging/tauri` (Tauri v2 desktop `.dmg`/`.msi`/`.AppImage`), `packaging/npm` (CLI distribution).

## 3. Architectural Enforcement of Constitutional Laws & Invariants
- **5 Constitutional Living Spec SSOT Laws (`2-Tier 4 + 5`):** Enforced across `crates/spec-registry` and `packages/design-craft` (`.cowok-design/specs/` + `.cowok-design/deliverables/` with `01..09_*.md` aliases).
- **14-Skill Quarantine Fence:** `crates/plugin-host`, `crates/mcp-gateway`, `crates/spec-registry`, and `packages/design-craft` strictly index `packages/design-craft/skills/` and never load `.agent/skills/*` dev-time skills.
- **SuperAdmin Zero-Leak Boundary:** Cargo feature `cloud-control-plane` (`default = []`) and `VITE_ENABLE_CLOUD_ADMIN=false` strip Plane 2 routes/UI in public builds, verified by `node scripts/verify-release-no-superadmin.mjs`.
- **4-Gate Plugin Governance:** `CapabilityEnforcer` (`NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease`) gates MCP, skills, slash commands, and external CLI peers.

## 4. Colocated Architecture Spokes
- [Tech Stack Phasing & Capacity Thresholds](architecture/tech-stack-phasing.md) (`[@spoke:tech-stack-phasing]`)
- [Colocation Profile](architecture/colocation-profile.md) (`[@spoke:colocation-profile]`)
- [ADR & TDR Registry (`ADR-001..ADR-010`, `TDR-001..TDR-008`)](architecture/adr-registry.md) (`[@spoke:adr-registry]`)
