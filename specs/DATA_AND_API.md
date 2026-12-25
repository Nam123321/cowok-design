---
id: "HUB-DATA"
type: "core-hub"
status: "ACTIVE"
summary: "Single-Authority Rust SQLite WAL (V1..V57, 124 Prisma mirror models), 2-Tier Living Spec Projection, 74 Axum Route Modules (+ mod.rs) & Universal Open MCP Contracts"
applies_when: "Touching database models ([@entity:*]), migrations, DDR claims, REST APIs ([@api:*]), MCP tools, or event queues"
tags: ["data", "database", "sqlite-wal", "prisma-mirror", "api", "mcp", "events"]
links_to:
  - "[@spoke:domain-ontology]"
  - "[@spoke:entities-and-ddr]"
  - "[@spoke:api-contracts]"
  - "[@spoke:events-and-queues]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# DATA_AND_API.md — Data Architecture, DDR & API Hub (`cowok-design`)

> **Index Shard:** `specs/_index/data.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. Single-Authority Storage Architecture (`As-Is` Reconciled)
- **Authoritative Database:** Embedded **Rust `rusqlite` SQLite WAL** (`.cowok-design/cowok-design.sqlite3`, `0700`/`0600`, `PRAGMA foreign_keys = ON; busy_timeout = 5000;`).
- **Migrations:** **57** sequential SQL files in `crates/spec-registry/migrations/V1..V57` (latest: `V57__epic18_wave3_byos_threads_and_fts5_rag.sql`). *(Reconciled from legacy `2.2. database-spec.md`, which stopped at V8/V18.)*
- **Declarative Mirror:** `prisma/schema.prisma` (**124** models) is a **read-only mirror** validated by `npx prisma validate`. **Forbidden:** runtime `dev.db` or `prisma/migrations/`.
- **2-Tier (`4 + 5`) Filesystem Projection (`.cowok-design/`):**
  - Tier 1 (`.cowok-design/specs/`): `PROJECT_CONTEXT.md`, `BRAND_IDENTITY.md`, `DESIGN_TOKENS.md`, `PATTERN_LIBRARY.md` (`01..09_*.md` aliases retained).
  - Tier 2 (`.cowok-design/deliverables/<kind>/<slug>/`): `BLUEPRINT.md`, `SURFACE_SPECS.md`, `DATA_CONTRACT.md`, `CRAFT_AND_INTERACTION.md`, `QA_AND_BINDING.md` + `artifact.json`.
- **Content-Addressable Storage:** `.cowok-design/cas/<sha256>` (zero base64 inside SQLite `session_turns`).

## 2. API & Protocol Surfaces
- **Axum `harness-daemon` HTTP/SSE REST API:** **75** `.rs` files (**74** route modules + `mod.rs`) in `crates/harness-daemon/src/routes/` protected by Dual-Ingress Loopback Auth (`HMAC-SHA256 v2` / `X-Cowok-Session-Token` + replay nonces).
- **Vite In-Process Guarded BFF:** `src/app/api/` + `src/lib/vite-bff-routes.ts` forwarding cleanly to `harness-daemon`.
- **Universal Open MCP Server (`crates/mcp-gateway`):** Dual-Stack JSON-RPC 2.0 (`2026-07-28` stateless core, `2025-11-25`, `2025-06-18`, `2024-11-05`) over `stdio` and `Streamable HTTP` with `server/discover`, `Mcp-Method`/`Mcp-Name` validation, SEP-1865 `ui://` (`text/html;profile=mcp-app`), and 4 permission tiers (`READ_ONLY`, `AGENT_FACING`, `AGENT_PROPOSE_ONLY`, `HUMAN_ONLY`).
- **Delivered `EPIC-19` Contracts (`status: completed`):** `cowok_web_research`, `POST /api/v1/bot-fleet/permission-decision`, `cowok_workspace_files`, `outbound_client` / `outbound_mcp_client`, `cowok_visual_verify`, and `SandboxRuntimeRunner`.
- **`EPIC-20` Contracts (`status: in_progress`):** `GET /.well-known/mcp/server-card.json` (SEP-2127), `POST /api/v1/mcp/hosts/verify`, safe `resolve_cowok_cli_binary()`, dynamic workspace resolution, and disk-verified host health (`Claude Desktop`, `Windsurf` added).

## 3. Colocated Data & API Spokes
- [Domain Ontology](data/domain-ontology.md) (`[@spoke:domain-ontology]`)
- [Entities & DDR Ownership Matrix (124 Models)](data/entities-and-ddr.md) (`[@spoke:entities-and-ddr]`)
- [API & MCP Contracts](data/api-contracts.md) (`[@spoke:api-contracts]`)
- [Events, Actors & Queues](data/events-and-queues.md) (`[@spoke:events-and-queues]`)
