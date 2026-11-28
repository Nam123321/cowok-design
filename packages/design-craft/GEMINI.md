# Cowok Design Extension Context

- Use the `cowok-design` MCP server (`cowok_discover`, `cowok_project_context`, `cowok_userflow_graph`, `cowok_screen_studio`, `cowok_brand_and_patterns`, `cowok_qc_audit`, `cowok_export_and_specs`) rather than editing SQLite directly.
- Follow the 6-stage Cognitive Progressive flow:
  1. Multi-Page Userflow DAG (`0` dangling CTAs, separate popup nodes)
  2. Conversational Taste Discovery & 2-Variant Tournament
  3. UX & Navigation Pattern Lock (`project_ux_patterns`)
  4. Brand Studio Multi-Page Rollout
  5. Live Sandbox Preview & Visual QC
  6. Final Specs `01..09`, `FE Data Contract`, & Multi-Page Handoff
- Keep prototypes 100% declarative (`data-cowok-motion`, `data-cowok-nav`) with zero raw script tags or inline `on*` handlers.
