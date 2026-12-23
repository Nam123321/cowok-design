---
id: "spoke:tech-stack-phasing"
title: "Tech Stack Profile & Scale-Phase Capacity Thresholds"
type: "spoke"
hub: "ARCHITECTURE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:tech-stack-phasing]"
summary: "Exact production stack versions and Phase 1 -> Phase 2 capacity transition triggers"
applies_when: "Evaluating stack dependencies, performance budgets, or scaling triggers"
tags: ["stack", "capacity", "phasing", "performance"]
links_to:
  - "[@hub:ARCHITECTURE]"
---
# Tech Stack Phasing (`[@spoke:tech-stack-phasing]`)

## 1. Live Stack Profile (`As-Is`)
- **Backend Core:** Rust (`edition = "2021"`, `Cargo.toml` 12 crates), `axum`, `tokio`, `rusqlite 0.32` (bundled SQLite WAL), `serde`, `serde_json`, `ts-rs 10.1`, `sha2`, `notify`, `thiserror`, `uuid`, `chrono`.
- **Frontend SPA:** React `^19.3.1`, Vite `^8.0.12`, TypeScript `^5.6.3`, Zod `^3.23.8`, Pure Vanilla CSS Custom Properties (`src/styles/tokens.css`, Zero-Tailwind).
- **Schema Mirror:** `prisma/schema.prisma` (**124** models, read-only mirror of `crates/spec-registry/migrations/V1..V57`; zero runtime `dev.db`).
- **Testing & Verification:** Vitest `^2.1.4`, Playwright `^1.65.0`, `cargo test --workspace`, `pnpm run typecheck`.

## 2. Scale-Phase Roadmap & Latency Floors
| Phase | Workload | Active Architecture | Transition Trigger |
| :--- | :--- | :--- | :--- |
| **Phase 1 (Active)** | `1–200` DAG nodes/project, local single-user + AI fleet (`127.0.0.1`) | Single Rust binary daemon (`<= 35 MB` idle RAM), SQLite WAL (`busy_timeout = 5000ms`), single MPSC write actor, Pooled `1`-Chromium CDP | Sustained write contention `> 50` concurrent writers or P99 `> 250ms` |
| **Phase 2 (Planned)** | Multi-seat cloud workspace sync (`> 100` concurrent tenants) | Dedicated actor-serialized writer + cloud snapshot replication + isolated Plane 2 control plane | Multi-host collaborative teams |

## 3. Core Performance Budgets (NFR)
- Live Spec / CMS fast-path patch (`PATCH_BY_FF_ID` & `$UIUX_LIVE_SPEC`): `< 16ms` (CMS) / `< 50ms` p95 (PTY).
- `oxc` AST lint & `data-ff-id` surgical patch: `< 1ms`.
- Daemon idle memory: `<= 35 MB` RAM.
