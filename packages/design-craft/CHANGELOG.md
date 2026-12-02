# Changelog

All notable changes to `design-craft` are documented in this file.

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
