# cowok-design

**cowok-design** is a local-first, offline-capable UI/UX Design & Presentation Operating System built on a **Rust Core Harness (`crates/*`, 12 crates)**, a **React 19 + Vite Hybrid Workbench (`src/`)**, and the portable **`design-craft` (`packages/design-craft/`)** `agentskills.io/v1` plugin and MCP runtime.

---

## Architecture Overview

| Layer | Path | Responsibility |
| :--- | :--- | :--- |
| **Rust Core Harness** | `crates/*` (12 crates) | Loopback Axum HTTP daemon (`harness-daemon`), SQLite WAL spec registry (`spec-registry`), 2D Userflow DAG engine (`flow-graph`), HTML/OKLCH forge (`html-forge`), plugin host & 4-Gate `CapabilityEnforcer` (`plugin-host`), MCP gateway (`mcp-gateway`), and unified CLI (`cowok-design`). |
| **React 19 Hybrid Workbench** | `src/` | Interactive 2D Userflow DAG, Live HTML Preview Sandbox, Slide Deck CMS, Brand & Token Studio, Plugin Center, and 9-locale i18n (`vi, en, zh, ja, ko, fr, es, pt, it`). |
| **Standalone `design-craft` Kit** | `packages/design-craft/` | Zero-dependency, multi-host `agentskills.io/v1` skill catalog (flat 1-level `skills/<slug>/SKILL.md`), 6 role agents, 24 craft lessons, 376 offline web & mobile design systems, 7 opt-in JIT packs (`optional-packs/`), 28+ Zero-Shell stdio MCP tools, and multi-host installer (`cowok`, `claude`, `codex`, `cursor`, `vscode`, `antigravity`, `openclaw`). |
| **Shared Workspace Packages** | `packages/shared-types`, `packages/ui-shell`, `packages/host-skills`, `packages/builtin-skills` | Generated TypeScript contracts, shared UI shell primitives, and host runtime integration bridges. |

---

## 4+1 Channel Distribution Matrix

| Channel | Target Users | Packaging & Artifacts | Verification Contract |
| :--- | :--- | :--- | :--- |
| **Channel 1: Single-Binary CLI** | Terminal / Local Web | Single Rust binary `cowok-design` (`--features embed-spa` embeds Zero-SuperAdmin React 19 Workbench), `@cowok-design/cli` (`npx`, SHA-256 verified), Homebrew formula (`packaging/homebrew/cowok-design.rb`) | `cargo test --test story_12_1_cli_parity`, `node scripts/release-version-sync.mjs --check` |
| **Channel 2: Desktop App (Tauri v2)** | Non-Tech / Creative Teams | `.dmg` (macOS Apple Silicon + Intel), `.msi` (Windows x64), `.AppImage` (Linux x64) with bundled `cowok-design` sidecar & Ed25519 signed updater (`packaging/tauri/`) | `node packaging/tauri/scripts/verify-desktop-bundle.mjs`, `cargo check --manifest-path packaging/tauri/Cargo.toml` |
| **Channel 3: Universal Plugin Pack + Standalone `design-craft`** | IDE / Agent Harness Users | Compiled 7-host pack (`cowok`, `claude`, `codex`, `cursor`, `vscode`, `antigravity`, `openclaw`) + standalone Model C repo [`Nam123321/design-craft`](https://github.com/Nam123321/design-craft) | `node scripts/verify-github-repo-packaging.mjs`, `cargo test --test story_12_2_desktop_plugin_pack` |
| **Channel 4: Multi-Arch OCI Container** | CI/CD & Self-Hosted Teams | Hardened non-root (`uid 10001`) `linux/amd64` + `linux/arm64` image (`packaging/docker/Dockerfile`) with Embedded Workbench SPA, Pooled 1-Chromium CDP & zero LibreOffice | `node packaging/docker/verify-oci-contract.mjs`, `cargo test --test story_12_3_oci_ci_gate` |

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

---

<!-- BEGIN IWISH-DASHBOARD (Auto-rendered from `iwish.config.yaml` & `specs/index.yaml` via `iwish sync`) -->
## 🧭 I-Wish 2.0 Live Architecture & SSOT Dashboard

- **Mode:** `brownfield` | **Tech Stack:** TypeScript, React 19, Vite 8, Rust, SQLite WAL (rusqlite) / Prisma Mirror | **Portals:** `app` (cowok-design Workbench), `superadmin` (Cloud Control Plane & SuperAdmin Portal)
- **Context Discovery Index:** [specs/index.yaml](specs/index.yaml) (`68` specs, `234` semantic anchors)
- **Interactive Workbenches:**
  - 🖥️ `specs/architecture/visuals/architecture-phasing-simulator.html` (`NOT_GENERATED`)
  - 🎨 `specs/design/visuals/design-system-and-portals.html` (`NOT_GENERATED`)

| Hub | Specification | Status | Colocated Spokes |
| :--- | :--- | :---: | :--- |
| **Hub #1** | [PRODUCT.md](specs/PRODUCT.md) | 🟢 `ACTIVE` | `specs/product/{strategy-and-discovery.md,personas.yaml,prd-and-functional-reqs.md,user-journeys.md,feature-hierarchy-dag.md}` |
| **Hub #2** | [ARCHITECTURE.md](specs/ARCHITECTURE.md) | 🟢 `ACTIVE` | `specs/architecture/{tech-stack-phasing.yaml,colocation-profile.yaml,adr/ADR-*.md}` |
| **Hub #3** | [DESIGN.md](specs/DESIGN.md) | 🟢 `ACTIVE` | `specs/design/{tokens-and-brand.md,host-shell-contract.md,layout-and-responsive.md,layout-contract.yaml,ux-patterns-registry.md,iconography-and-a11y.md}` |
| **Hub #4** | [DATA_AND_API.md](specs/DATA_AND_API.md) | 🟢 `ACTIVE` | `specs/data/{domain-ontology.yaml,entities-and-ddr.md,api-contracts.md,events-and-queues.md}` |
| **Hub #5** | [AI_AND_AGENTS.md](specs/AI_AND_AGENTS.md) | 🟢 `ACTIVE` | `specs/ai/{model-routing-policy.yaml,prompt-templates-registry.md,rag-and-graph-topology.md}` |
| **Hub #6** | [SECURITY_AND_OPS.md](specs/SECURITY_AND_OPS.md) | 🟢 `ACTIVE` | `specs/ops/{access-control-policy.yaml,infra-and-ports.yaml,privacy-and-audit-trace.md,dependency-and-license-policy.yaml}` |
| **Hub #7** | [QUALITY_AND_RELEASE.md](specs/QUALITY_AND_RELEASE.md) | 🟢 `ACTIVE` | `specs/quality/{test-strategy.md,quality-gates.yaml,release-and-rollback.md,qa-scenarios-index.yaml}` |
| **Hub #8** | [ROADMAP.md](specs/ROADMAP.md) | 🟢 `ACTIVE` | `specs/roadmap/epic-dependency-dag.yaml`, `specs/epics/` |
<!-- END IWISH-DASHBOARD -->
