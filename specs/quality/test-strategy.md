---
id: "spoke:test-strategy"
title: "Verification Pyramid & Test Suite Inventory (319 Test Files)"
type: "spoke"
hub: "QUALITY_AND_RELEASE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:test-strategy]"
summary: "Unit, integration, security, Rust workspace, Playwright E2E, and sealed eval layers"
applies_when: "Designing RED-to-GREEN tests or running CI verification"
tags: ["testing", "vitest", "playwright", "cargo-test"]
links_to:
  - "[@hub:QUALITY]"
---
# Test Strategy (`[@spoke:test-strategy]`)

| Layer | Runner | Location | Focus |
| :--- | :--- | :--- | :--- |
| Rust Unit & Security | `pnpm run cargo:test` | `crates/*/src/` & `crates/*/tests/` | SQLite WAL V1..V57, `CapabilityEnforcer`, SSRF/firewall, `PgidProcessSupervisor`, `mcp-gateway`, `html-forge`, `constraint-engine` |
| TS Unit | `pnpm test` | `tests/unit/` (29+ suites) | Edit plane, StudioDrawerShell, BYOS panel, skill catalog, formatting guardian, packaging |
| Integration | `pnpm test` | `tests/integration/` (8 suites) | BFF security, decision cascade, flow workbench, `rea-bridge`, `bot-fleet` |
| Security | `pnpm test` | `tests/security/` (3 suites) | Iframe isolation, daemon HMAC auth, BFF/SDK contracts |
| E2E Browser | `npx playwright test` | `tests/e2e/` (55+ specs) | Story acceptance specs, full-app exhaustive crawl, presenter mode, CMS drawer, conversation canvas isolation |
| Sealed Anti-Goodhart | `eval_runner` | `tests/eval/sealed/` (`chmod 444`) | `with_skill` vs `baseline` evaluation, live multi-model regression (`STORY-18.4`) |
