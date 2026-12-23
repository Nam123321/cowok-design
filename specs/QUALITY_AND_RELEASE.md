---
id: "HUB-QUALITY"
type: "core-hub"
status: "ACTIVE"
summary: "Verification Pyramid, Real Test Commands (Vitest/Playwright/Cargo/Prisma), Visual QC R01..R54, Sealed Anti-Goodhart Eval, 4-Channel Release & Debt Ratchet"
applies_when: "Writing tests, running quality gates, executing user simulations, or preparing releases/rollbacks"
tags: ["quality", "testing", "qa", "release", "rollback", "anti-goodhart"]
links_to:
  - "[@spoke:test-strategy]"
  - "[@spoke:quality-gates]"
  - "[@spoke:release-and-rollback]"
  - "[@spoke:qa-scenarios-index]"
---
<!-- TEMPLATE_BASE_DIR: specs/ -->
# QUALITY_AND_RELEASE.md — Verification, QA Simulation & Release Hub (`cowok-design`)

> **Index Shard:** `specs/_index/quality.yaml` | **Updated:** `2026-12-22` | **Status:** `ACTIVE`

## 1. Real Verification Commands (`package.json` & `.iwish/stack-profile.yaml`)
- **Frontend Unit & Integration:** `pnpm test` (`vitest run`)
- **Typecheck:** `pnpm run typecheck` (`shared-types` build + `tsc --noEmit -p tsconfig.flow.json`)
- **Rust Workspace Tests:** `pnpm run cargo:test` (`cargo test --workspace`)
- **Schema Mirror Check:** `npx prisma validate`
- **Release Zero-Leak Build:** `pnpm run build:release && pnpm run verify:no-superadmin`
- **GitHub Packaging Check:** `pnpm run verify:github-packaging`
- **PR Preflight:** `pnpm run preflight:pr` / `pnpm run preflight:e2e`
- **I-Wish 2.0 SSOT & Gates:** `./bin/iwish sync --summary`, `./bin/iwish verify static --changed`, `./bin/iwish gate`

## 2. Independent QC & Sealed Evaluation
- **2-Layer Spec-Compiled Dynamic Visual QC (`R01..R54`):** Pooled 1-Chromium CDP + `design_exception_waivers` (`PASS_WITH_USER_WAIVER` restricted to `R31..R36`).
- **`Builder != Scorer` (`E1..E4 Verify Ladder`):** Independent verifier evaluates changes against ACs without seeing execution plans (`Plan-Blind R1`).
- **Sealed Anti-Goodhart Benchmark (`tests/eval/sealed/`):** Frozen `chmod 444` + SHA-256 runner + 25-case `/simulate-user` suite (`UC-01..UC-25`, `M1..M5`).

## 3. Legacy Brownfield Debt Ratchet (`.iwish/state/audit-baseline.json`)
- Snapshotted on `2026-12-22`: **`841`** legacy static debt items (`legacy_symbol_and_path_debt`), **`0`** new `in_scope_findings`.
- All future stories (starting with `EPIC-19`) are gated strictly on **`0` new violations**.

## 4. Colocated Quality Spokes
- [Test Strategy](quality/test-strategy.md) (`[@spoke:test-strategy]`)
- [Quality Gates & Debt Ratchet](quality/quality-gates.md) (`[@spoke:quality-gates]`)
- [4-Channel Release & Rollback Playbook](quality/release-and-rollback.md) (`[@spoke:release-and-rollback]`)
- [QA Scenarios & Eval Index](quality/qa-scenarios-index.md) (`[@spoke:qa-scenarios-index]`)
