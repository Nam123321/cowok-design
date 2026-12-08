# Design Craft & Cowok Design Extension Context

- Use the `design-craft` standalone MCP server (`mcp/server.mjs` over stdio JSON-RPC) or the `cowok-design` workbench MCP server rather than bypassing session provenance.
- **Standalone `design-craft` MCP Surface (26+ Tools + `resources/*` + `prompts/*`):**
  - Discovery & Resources: `cowok_discover`, `resources/list`, `resources/read` (`cowok://design-craft/skills/<slug>`, `cowok://design-craft/lessons/<slug>`, `cowok://design-craft/agents/<name>`, `cowok://design-craft/catalogs/<name>`, `cowok://projects/current/specs/<file>`, `cowok://projects/current/deliverables/<kind>/<slug>/<file>`), and `prompts/list` / `prompts/get` (`wave-1`, `wave-1.5`, `wave-2a-web`, `wave-2b-app`, `wave-2c-deck`, `wave-3-audit`).
  - Builder Tools (`de-*`): `de-phase-router`, `de-intake`, `de-scan-sketch`, `de-tokens-oklch`, `de-brand-preview`, `de-extract-contract`, `de-patch-dom`, `de-catalog-lookup`, `de-compile-motion`, `de-lock-spine`, `de-emit-make-it-yours`, `de-detect-3d`, `de-serve-preview`, `de-prep-media`, `de-design-loop`, `de-deliverable-capsule`, `de-promote-pattern`.
  - QC Audit Tools (`qc-*`): `qc-a11y-contrast`, `qc-anti-slop-linter`, `qc-layout-overflow`, `qc-chart-and-data`, `qc-spec-parity`, `qc-popular-coverage`, `qc-live-motion`.
  - Feedback: `cowok_submit_feedback`.
- **Host Workbench Daemon Tools (`cowok-design`):**
  `cowok_discover`, `cowok_project_context`, `cowok_userflow_graph`, `cowok_screen_studio`, `cowok_brand_and_patterns`, `cowok_qc_audit`, `cowok_export_and_specs`.
- Follow the staged Cognitive Progressive flow:
  1. Multi-Page Userflow DAG (`0` dangling CTAs, separate popup nodes)
  2. Conversational Taste Discovery & 2-Variant Tournament
  3. UX & Navigation Pattern Lock & Wave 1 Shared Design Spine Lock (`de-lock-spine`)
  4. Multi-Surface Rollout (Website -> App -> 16:9 Deck inheriting `spineSha256`)
  5. Live Sandbox Preview & Visual QC (`qc-live-motion` with HMAC provenance)
  6. Final 2-Tier `4+5` Living Specs (`PROJECT_CONTEXT`, `BRAND_IDENTITY`, `DESIGN_TOKENS`, `PATTERN_LIBRARY` + Deliverable Capsule `BLUEPRINT..QA_AND_BINDING`, retaining `01..09` aliases) & Multi-Deliverable Handoff
- Keep prototypes declarative (`data-cowok-motion`, `data-cowok-nav`) with zero inline `on*` handlers, and never invoke `ckm:*` or quarantined dev-time skills.
