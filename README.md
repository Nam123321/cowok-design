# cowok-design

**cowok-design** is a local-first, offline-capable UI/UX Design & Presentation Operating System built on a **Rust Core Harness (`crates/*`, 12 crates)**, a **React 19 + Vite Hybrid Workbench (`src/`)**, and the portable **`design-craft` (`packages/design-craft/`)** `agentskills.io/v1` plugin and MCP runtime.

---

## Architecture Overview

| Layer | Path | Responsibility |
| :--- | :--- | :--- |
| **Rust Core Harness** | `crates/*` (12 crates) | Loopback Axum HTTP daemon (`harness-daemon`), SQLite WAL spec registry (`spec-registry`), 2D Userflow DAG engine (`flow-graph`), HTML/OKLCH forge (`html-forge`), plugin host & 4-Gate `CapabilityEnforcer` (`plugin-host`), MCP gateway (`mcp-gateway`), and unified CLI (`cowok-design`). |
| **React 19 Hybrid Workbench** | `src/` | Interactive 2D Userflow DAG, Live HTML Preview Sandbox, Slide Deck CMS, Brand & Token Studio, Plugin Center, and 9-locale i18n (`vi, en, zh, ja, ko, fr, es, pt, it`). |
| **Standalone `design-craft` Kit** | `packages/design-craft/` | Zero-dependency, multi-host `agentskills.io/v1` skill catalog (flat 1-level `skills/<slug>/SKILL.md`), 5 role agents, 14-tool Zero-Shell stdio MCP server, and multi-host installer (`claude`, `cursor`, `codex`, `antigravity`, `cowok`, `openclaw`). |
| **Shared Workspace Packages** | `packages/shared-types`, `packages/ui-shell`, `packages/host-skills`, `packages/builtin-skills` | Generated TypeScript contracts, shared UI shell primitives, and host runtime integration bridges. |

---

## Quickstart

### Prerequisites

- **Rust** (`stable` toolchain with `rustfmt` and `clippy`, pinned in `rust-toolchain.toml`)
- **Node.js** `22+` (see `.nvmrc`) and **pnpm** `9+`

### Install & Run Locally

```bash
# 1. Install JS/TS workspace dependencies
pnpm install --frozen-lockfile

# 2. Verify Prisma DDL mirror (ADR-091 read-only mirror of SQLite WAL migrations)
npx prisma validate

# 3. Build shared types and run tests
pnpm run typecheck
pnpm run test
cargo test --workspace
```

### Production Release Build (Zero-SuperAdmin Client Strip)

Public product builds compile out Plane 2 SuperAdmin routes and UI at compile time (`VITE_ENABLE_CLOUD_ADMIN=false`, Rust `cloud-control-plane` feature disabled by default):

```bash
# Build client-only production bundle & verify 0 SuperAdmin leaks
npm run build:release
node scripts/verify-release-no-superadmin.mjs

# Assemble standalone clean-room `design-craft` repository & verify dual-repo packaging
npm run assemble:design-craft
npm run verify:github-packaging
```

For internal operator builds (Control Plane enabled explicitly):

```bash
npm run build:internal-admin
cargo test -p harness-daemon --features cloud-control-plane
```

---

## Verification & Quality Gates

- **PR Clean-Runner Parity:** `pnpm run preflight:pr` (add `--with-e2e` for isolated Playwright E2E)
- **SuperAdmin Zero-Leak Audit:** `node scripts/verify-release-no-superadmin.mjs --check-binary`
- **Dual-Repo GitHub Packaging Audit:** `npm run verify:github-packaging`

---

## Governance, Security & Licensing

- **Agent Constitution & Spec SSOT:** [AGENTS.md](./AGENTS.md)
- **Security Policy & Zero-Trust Guarantees:** [SECURITY.md](./SECURITY.md)
- **Contributing Guidelines:** [CONTRIBUTING.md](./CONTRIBUTING.md)
- **License:** [MIT License](./LICENSE)
- **Third-Party Attributions:** [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
