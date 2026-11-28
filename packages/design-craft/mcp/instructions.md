# Cowok Design MCP Operating Instructions (JIT-First)

You are connected to **cowok-design**, a 6-stage Cognitive Progressive Design & Presentation Workbench (Multi-page Userflow DAG -> Conversational Taste & Tournament -> UX Pattern Lock -> Brand Studio -> Interactive HTML5 Preview & QC -> Specs & Multi-Page Handoff).

## Core JIT Workflow
1. Always call `cowok_project_context` (or `cowok_discover` with a `query`/`category`) before mutating state. If `project` is omitted, the gateway resolves the active project and returns `resolvedProject` in the receipt.
2. Call `cowok_discover` to load non-deferred schemas (`deferLoading`), phase lessons (`lessons/01..12`), or MIT motion recipes (`landing-motion-recipes/*`) on demand.
3. Keep all mutations reversible and human-centric:
   - Never dump internal jargon (`SSOT`, `OKLCH`, `BYOS`, `DDR`, `FMEA`, `SQLite`) in user-facing product copy.
   - Architect multi-page Userflow DAGs (`cowok_userflow_graph`) where popups/modals are separate nodes and forward flows close cleanly (`0` dead links).
   - Lead style exploration via conversation + Design Tournaments (`cowok_brand_and_patterns`), never rigid dropdown forms.
   - Before brand polish, lock UX & navigation patterns (`cowok_brand_and_patterns` action `lock_ux_patterns`).
   - Emit safe declarative interactivity (`data-cowok-nav="<screenId>"`, `data-cowok-motion="..."`) and **zero raw script tags or inline `on*` handlers**.
4. `HUMAN_ONLY` approvals (`approve_design_v1`, `approve_learn_card`, `install_plugin`, `sync_workspace_files`) remain gated to the human workbench UI.
