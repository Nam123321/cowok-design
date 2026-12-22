# Changelog

All notable changes to `design-craft` are documented in this file.

## [Unreleased]
### Added
- **Merged 376-System Design Library (`catalogs/design-systems/`):** Merged `242` net-new mobile-first `komako-workshop/stringers` (`a15c61f7`, MIT) systems with `134` `VoltAgent/awesome-design-md` web/cross systems (`platformCounts: { web: 75, mobile: 242, cross: 59 }`), normalized WCAG AA + mid-tone palettes, and extracted `148` `donts` / `18` `dos` directly from `stringers` markdown files.
- **MIT Motion & Mobile Craft Packs:** Added `catalogs/motion-standard-core.md`, `catalogs/motion-feels.json` (`6` personalities), `engine/motion-share.mjs`, `engine/motion-audit.mjs` (easing speed-CV & overshoot curve classification + optional 3-pass frame/jank checks), `optional-packs/mobile-ios-craft/` (`defaultOptIn: false`), and expanded `catalogs/popular-components.fe.json` (`10 -> 26`).

### Changed
- **MCP & Engine Wiring:** Exposed `motion-feels` in `de-catalog-lookup`, registered `cowok://design-craft/catalogs/motion-standard-core`, added optional `traceFrames`/`actFrame`/`easingSample` fields to `qc-live-motion`, and computed `resources/list` design-system counts dynamically (`376`).
- **Category Accuracy & Trigger Precision:** Fixed unguarded `/ai/` substring classification (`\b` boundary), recategorized `8` slugs (`le-labo`, `lemaire`, `moleskine`, `nyt-games`, `swiss-air`, `twg-tea`, `valve-steam` -> `consumer`; `swatch` -> `automotive-hardware`), and tightened triggers on `diagram-infographic`, `motion-hyperframes`, and `3d-shader`.
- **Metadata Parity Hygiene:** Updated stale lesson (`23 -> 24`) and design-system (`134 -> 376`) counts across docs/lessons and enforced set-identity, jailed path, symlink, and allowlist parity in `scripts/verify-harness-hygiene.mjs`.

## [1.0.0] - 2026-11-30
### Added
- **Verb-First Core Skills (`category: core`):** `frame-intent`, `map-userflow`, `direct-brand-style`, `craft-screen`, and `verify-handoff` with `readinessSkillMap` (`L0..L4`) and 1-release `legacyAliases`.
- **Non-Overlapping Quality Triad:** `simulate-user` (8 nonlinear `REAL-USER` dimensions), `surface-unknowns` (`Probe-Before-Ask` across the 9 Living Specs), and `guard-edge-cases` (terminal leaf closure + `E1..E6` UX/Data FMEA).
- **Flat 1-Level `agentskills.io` Discovery:** All 22 skills flattened to `skills/<slug>/SKILL.md` with scalar `category: core | domain | craft` and `<= 100`-token frontmatter budgets.
- **Lesson 16 (`lessons/16-tactile-microinteractions.md`):** Clean-room MIT micro-interaction physics distilled from 5 MIT repositories.
- **Complete Multi-Host Packaging:** Explicit JSON schemas for all 14 MCP tools, full `skills/` + `agents/` + `flows/` + `.mcp.json` installation in `bin/design-craft.mjs`, `.claude-plugin/`, `.cursor-plugin/`, `.mcp.json`, MCP Registry `server.json`, and MIT legal documentation.

### Changed
- Canonicalized application output track from `app-fe-be` to `app-fe-ui` while retaining `app-fe-be` as a backward-compatible alias.
- Replaced static legacy spec folder paths in flows and agents with logical URIs (`cowok://projects/{project}/specs/{specKey}`, `cowok://design-craft/lessons/{slug}`, `cowok://skills/{slug}`) and `.cowok-design/specs/`.
- Added lowercase 40-char `commitSha` and `licenseSpdx: "MIT"` to `rea-upstream` in `plugin.json`.
