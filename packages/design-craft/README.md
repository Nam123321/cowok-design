# design-craft

Standalone Cognitive Progressive Design & Presentation Operating Kit (`agentskills.io/v1`) for AI coding and design agents across **Claude Code**, **Cursor**, **OpenAI Codex**, **Antigravity**, **Cowok Design**, and **OpenClaw**.

## What Is Included

- **22 Flat 1-Level Skills (`skills/<slug>/SKILL.md`):**
  - **5 Verb-First Core Workflow Skills (`category: core`):** `frame-intent`, `map-userflow`, `direct-brand-style`, `craft-screen`, `verify-handoff`.
  - **6 Domain Skills (`category: domain`):** `simulate-user` (8 nonlinear `REAL-USER` dimensions), `surface-unknowns` (`Probe-Before-Ask` epistemic provenance), `business-requirements-distiller`, `data-viz-storyteller`, `responsive-and-a11y-craft`, `ux-microcopy-and-i18n`.
  - **11 Craft Skills (`category: craft`):** `guard-edge-cases` (DAG leaf closure + `E1..E6` UX/Data FMEA), `creative-direction`, `archify-diagram`, `dashboard-ux`, `impeccable-polish`, `oklch-palette`, `reference-design-contract`, `self-healing-eval-gate`, `sketch-monochrome`, `stageshow-slide`, `typography`.
- **16 Craft Lessons (`lessons/01..16`):** Loaded JIT via `cowok://design-craft/lessons/{slug}`, including Lesson 16 clean-room MIT tactile micro-interaction physics (`16-tactile-microinteractions.md`).
- **5 Specialized Agents (`agents/*.md`):** `design-orchestrator`, `flow-architect`, `brand-stylist`, `ui-crafter`, and strictly read-only `design-auditor` (`product_write_allowed: false`, `write_scope: []`).
- **Zero-Dependency Portable MCP Server & CLI (`mcp/server.mjs`, `bin/design-craft.mjs`):** 14 typed MCP tools (`7` Builder + `6` QC/Audit + `cowok_submit_feedback`) protected by Zero-Trust Path Jail and Zero-PII scrubbing.

## Quick Start

### Install into your AI Host
```bash
npx design-craft install --target claude --dir .
npx design-craft install --target cursor --dir .
npx design-craft install --target codex --dir .
npx design-craft install --target antigravity --dir .
npx design-craft install --target cowok --dir .
npx design-craft install --target openclaw --dir .
```

### Run the Stdio MCP Server
```bash
npx design-craft-mcp
# or directly
node ./mcp/server.mjs
```

### Readiness Skill Map & Craft Precedence
- Readiness levels (`L0..L4`) replace waterfall `phase-0..4` prefixes while retaining 1-release `legacyAliases` in `plugin.json`.
- Craft Precedence Hierarchy: **`Confirmed Project Spec SSOT` > `User Locked Receipt` > `creative-direction Anti-Template Baseline`**.

## License & Security
- Licensed under the [MIT License](./LICENSE).
- Third-party MIT attributions & commit SHAs are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- Vulnerability reporting and Zero-Trust path-jail policies are documented in [SECURITY.md](./SECURITY.md).
