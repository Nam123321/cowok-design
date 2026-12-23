---
id: "spoke:colocation-profile"
title: "Monorepo Colocation & Boundary Profile"
type: "spoke"
hub: "ARCHITECTURE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:colocation-profile]"
summary: "Canonical directory ownership rules across crates/, src/, packages/, prisma/, tests/, and specs/"
applies_when: "Creating or moving modules, routes, features, migrations, or tests"
tags: ["colocation", "monorepo", "boundaries"]
links_to:
  - "[@hub:ARCHITECTURE]"
---
# Colocation Profile (`[@spoke:colocation-profile]`)

| Layer | Canonical Root | Ownership & Rules |
| :--- | :--- | :--- |
| Rust Core Crates (12) | `crates/<crate>/` | Domain logic, Axum routes (`crates/harness-daemon/src/routes/`), MCP gateway (`crates/mcp-gateway/`), SQLite migrations (`crates/spec-registry/migrations/V*__*.sql`) |
| Frontend Features | `src/features/<feature>/` | 20+ cohesive feature modules (`brand-studio`, `chat-vault`, `comments`, `context-meter`, `eval-certification`, `flow`, `mcp-gateway`, `plugin-center`, `plugins`, `prep-lab`, `preview`, `proposals`, `sdi`, `sketch-polish`, `snapshots`, `split-export`, `ssot-registry`, `superadmin`, `support`, `tournament`, `visual-qc`) |
| Pages & Portals | `src/pages/`, `src/portals/superadmin/` | `app` portal routes in `src/App.jsx`; Plane 2 SuperAdmin strictly under `src/portals/superadmin/` |
| BFF & Client SDK | `src/app/api/`, `src/api/`, `src/lib/` | Vite in-process BFF forwarders (`vite-bff-routes.ts`) and typed HTTP/SSE clients |
| Shared Packages (5) | `packages/` | `design-craft`, `host-skills`, `builtin-skills`, `shared-types`, `ui-shell` |
| Schema Mirror | `prisma/schema.prisma` | Read-only declarative mirror (124 models); validate with `npx prisma validate`, never create `prisma/migrations/` or `dev.db` |
| Locales & Formatting | `src/i18n/locales/`, `src/hooks/useFormatter.ts` | 9-locale parity (`en, es, fr, it, ja, ko, pt, vi, zh`) |
| Packaging & Scripts | `packaging/`, `scripts/` | Tauri v2, npm CLI, `verify-release-no-superadmin.mjs`, `verify-github-repo-packaging.mjs` |
| Tests & Sealed Evals | `tests/{unit,integration,security,e2e,eval/sealed}/` | Sealed eval fixtures frozen (`chmod 444`) |
| I-Wish 2.0 SSOT | `specs/` | 8 Root Hubs + domain spokes + canonical `specs/epics/` |
| Legacy Archive | `_iwish-output/` | Strictly read-only I-Wish 1.0 archive (`G-NO-WIPE`) |
