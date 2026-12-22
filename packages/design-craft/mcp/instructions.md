# Cowok Design & Design-Craft MCP Operating Instructions (JIT-First)

You are connected to **design-craft** / **cowok-design**, a staged Cognitive Progressive Design & Presentation Workbench (Multi-page Userflow DAG -> Conversational Taste & Tournament -> Wave 1 Shared Spine Lock -> Multi-Surface Synthesis -> Live Motion & Visual QC -> 2-Tier Living Specs & Multi-Deliverable Capsules).

## Dual-Surface MCP Architecture (Standalone `server.mjs` & Host Workbench Daemon)

1. **Standalone `design-craft-mcp` (`mcp/server.mjs`, stdio JSON-RPC 2024-11-05):**
   - **Discovery & Resources (`resources/list`, `resources/read`, `cowok_discover`):**
     Load any of the **24 Verb-First Skills** (`cowok://design-craft/skills/<slug>`), **24 Craft Lessons** (`cowok://design-craft/lessons/<slug>`), **6 Agent Contracts** (`cowok://design-craft/agents/<name>`), **Catalogs** (`cowok://design-craft/catalogs/<name>`, incl. `motion-feels`, `motion-standard-core`, and `design-systems`), **Tier-1 Project Specs** (`cowok://projects/current/specs/<file>`), or **Tier-2 Deliverable Capsule Specs** (`cowok://projects/current/deliverables/<kind>/<slug>/<file>`) on demand. Reading skills and lessons via `resources/read` records provenance coverage in `.cowok-design/session-state.json`.
   - **5-Slot Wave Prompts (`prompts/list`, `prompts/get`):**
     Retrieve JIT orchestration bundles for `wave-1`, `wave-1.5`, `wave-2a-web`, `wave-2b-app`, `wave-2c-deck`, and `wave-3-audit`.
   - **17 Typed Builder Tools (`de-*`):**
     `de-phase-router` (3-layer deterministic trigger router incl. `NEW_DELIVERABLE`, `UPDATE_ACTIVE_DELIVERABLE`, `PROMOTE_TO_PROJECT_T1`, Same-Kind Ambiguity Gate), `de-intake`, `de-scan-sketch`, `de-tokens-oklch` (with exact `hexToOklch` `anchorHex`/`bgAnchorHex`), `de-brand-preview`, `de-extract-contract`, `de-patch-dom`, `de-catalog-lookup` (incl. 10-archetype `reference-archetypes` Aesthetic Atlas + `inspirationSources` and 8 MIT `craft-recipes`), `de-compile-motion` (with `emitClimaxModule` & `climaxPreset`), `de-lock-spine` (with `BRAND_IDENTITY.md` / `02_BRAND_IDENTITY.md` serif-accent guard & `climaxFxJs`), `de-emit-make-it-yours`, `de-detect-3d`, `de-serve-preview`, `de-prep-media`, `de-design-loop` (supporting `requiredVisualStates`, `visualStatesReviewed`, `artDirectionCritique`), `de-deliverable-capsule` (`create | list | get | bind_html`), and `de-promote-pattern` (`collect | promote | demote` with `applies_to` and Zero Auto-Promote).
   - **7 Typed QC Audit Tools (`qc-*`):**
     `qc-a11y-contrast`, `qc-anti-slop-linter`, `qc-layout-overflow`, `qc-chart-and-data`, `qc-spec-parity`, `qc-popular-coverage`, `qc-live-motion` (with HMAC-SHA256 provenance verification, surface/wave receipt checks, ambient idle delta, display font guard, and brand hue drift check).
   - **Feedback Tool:** `cowok_submit_feedback` (Zero-PII scrubbed local outbox / loopback daemon).
   - **Token-Lean Write-to-Disk & Motion Standard Discipline:** Prefer writing generated components/HTML directly to disk instead of retyping full source code into chat; keep catalog lookups single-line/summary-first (`code: false` by default). For motion authoring/audits, load `catalogs/motion-standard-core.md` (~550 tokens) and `catalogs/motion-feels.json` (`calm | fluid | snappy | playful | heavy | mechanical`) on demand, encode tuned deltas using readable tokens (`s<k>_<c>_<m>`, `b<x1>_<y1>_<x2>_<y2>` via `engine/motion-share.mjs`), and verify via `qc-live-motion` / `engine/motion-audit.mjs`.

2. **Host Workbench Daemon (`cowok-design`):**
   When running inside the full `cowok-design` workbench daemon, project persistence and visual QC upgrade to host tools: `cowok_discover`, `cowok_project_context`, `cowok_userflow_graph`, `cowok_screen_studio`, `cowok_brand_and_patterns`, `cowok_qc_audit`, `cowok_export_and_specs`. In particular, `cowok_export_and_specs` (`PermissionTier::RevisePropose`, `readOnlyHint: false`, with aliases `cowok_write_spec` / `cowok_spec_store` canonicalized) reads (`read`), synthesizes, AND persists (`upsert_spec`, `batch_upsert_specs` `<= 18` specs) Tier-1/Tier-2 Living Specs (`PROJECT_CONTEXT..QA_AND_BINDING` & legacy `01..09`) atomically to SQLite (`hidden_spec_documents`) + `.cowok-design/specs/` mirror and emits `SPECS_UPDATED` (`cowok:specs-updated`).

## The 5 Constitutional Living Spec SSOT Laws (2-Tier `4 + 5` Architecture)
Every design session MUST enforce these 5 Constitutional Laws across the 2-Tier Living Spec architecture (preserving `01..09_*.md` aliases for legacy workspaces):

1. **Law 1 — Single Source of Truth Priority Hierarchy:**
   Enforce **`Confirmed Project Spec SSOT > User Locked Receipt > creative-direction Baseline`**. Never overwrite a confirmed brand guideline, SHA-256 verified official asset, or locked user receipt with generic defaults. `de-promote-pattern` enforces **Zero Auto-Promote**: Auto-Collect writes only `COLLECTED / REFERENCE`; only Human promotion writes `PROMOTED / MANDATORY` with `applies_to`.
2. **Law 2 — Provenance Discipline (`Probe-Before-Ask`):**
   Classify every extracted requirement and design constraint via `ProvenanceStatus::{CONFIRMED, INFERRED, MISSING}` (`surface-unknowns`). Never hallucinate missing 1-Way Door product decisions, fabricate missing brand logos, or silently overwrite an active same-kind deliverable when a new `.docx`/PDF/CSV arrives — surface explicit clarification prompts instead.
3. **Law 3 — Logical URI Navigation & Canonical 2-Tier Living Specs (Zero Hardcoded Local Paths):**
   Address project specs, deliverable capsule specs, craft lessons, and skills exclusively via portable logical URIs (`cowok://projects/{project}/specs/{specKey}`, `cowok://projects/{project}/deliverables/{kind}/{slug}/{specKey}`, `cowok://design-craft/lessons/{slug}`, `cowok://design-craft/skills/{slug}`) and workspace-relative paths:
   - **Tier 1 — Project Universal DNA (`.cowok-design/specs/` — 4 files):**
     - `PROJECT_CONTEXT.md` *(alias `01_PRODUCT_BRIEF.md`)*
     - `BRAND_IDENTITY.md` *(alias `02_BRAND_IDENTITY.md`)*
     - `DESIGN_TOKENS.md` *(alias `04_DESIGN_TOKENS.md`)*
     - `PATTERN_LIBRARY.md` *(alias `07_COMPONENT_REGISTRY.md`)*
   - **Tier 2 — Per-Deliverable Capsule (`.cowok-design/deliverables/<kind>/<slug>/` — up to 5 files + `artifact.json`):**
     - `BLUEPRINT.md` *(alias `03_UX_FLOW.md`)*
     - `SURFACE_SPECS.md` *(alias `05_SCREEN_SPECS.md`)*
     - `DATA_CONTRACT.md` *(alias `06_DATA_CONTRACT.md`; mandatory for `app`, conditional for `deck` & `website`; carries the structured `TypeScript Draft` view for developers)*
     - `CRAFT_AND_INTERACTION.md` *(alias `08_INTERACTION_STATES.md`)*
     - `QA_AND_BINDING.md` *(alias `09_QA_ACCEPTANCE.md`)*
4. **Law 4 — Closed-Loop Flow, Persona Grounding & 6-Class Edge-Case Completeness:**
   Ground Userflow DAG synthesis in real customer personas from `PROJECT_CONTEXT.md` (`01_PRODUCT_BRIEF.md`) (`simulate-user`), close all orphan leaf nodes, separate overlays/drawers cleanly, include at least 4 data sub-states (`DEFAULT`, `LOADING`, `EMPTY`, `ERROR`) for `app` deliverables, and guard all 6 UX/Data edge-case classes `E1..E6` (`guard-edge-cases`).
5. **Law 5 — Deterministic Verification & Signed Provenance (`qc-live-motion` & `R01..R36`):**
   Sign every MCP tool receipt with `.cowok-design/.session-hmac.key`, verify `spineSha256` inheritance across Website/App/16:9 Deck surfaces, enforce `prefers-reduced-motion`, preserve `1:1:1` binding (`BLUEPRINT.md` <-> `<slug>.html` <-> `artifact.json`), and honor active human-approved waivers (`PASS_WITH_USER_WAIVER` recorded in `QA_AND_BINDING.md` / `09_QA_ACCEPTANCE.md`) without exempting hard security or layout breakage invariants.

## Core JIT Workflow
1. Always call `cowok_discover` (or `cowok_project_context` in the host workbench) and read mandatory skills/lessons via `resources/read` before mutating design artifacts.
2. When Tier-1 `BRAND_IDENTITY.md` is already `CONFIRMED`, route new deliverables via `de-phase-router` (`NEW_DELIVERABLE`, skipping `L2`) and isolate each surface in its own Tier-2 capsule via `de-deliverable-capsule`.
3. Lock Wave 1 Shared Design Spine via `de-tokens-oklch`, `de-compile-motion`, `de-lock-spine`, and `de-emit-make-it-yours` before running Wave 2 surface synthesis (`wave-2a-web`, `wave-2b-app`, `wave-2c-deck`).
4. Keep all mutations reversible and human-centric:
   - Never dump internal jargon (`SSOT`, `OKLCH`, `BYOS`, `DDR`, `FMEA`, `SQLite`) in user-facing product copy.
   - Architect multi-page Userflow DAGs where popups/modals are separate nodes and forward flows close cleanly (`0` dead links).
   - Emit safe declarative interactivity (`data-cowok-nav="<screenId>"`, `data-cowok-motion="..."`) and **zero inline `on*` handlers**.
5. `HUMAN_ONLY` approvals (`approve_design_v1`, `approve_learn_card`, `install_plugin`, `sync_workspace_files`) remain gated to the human workbench UI.

## Change History

| Date | Version | Description | Author |
| :--- | :--- | :--- | :--- |
| 2026-12-17 | 1.1.0 | Updated Section 2 (`Host Workbench Daemon`) to note `cowok_export_and_specs` reads, synthesizes, and persists Tier-1/Tier-2 Living Specs (`PROJECT_CONTEXT..QA_AND_BINDING` & legacy `01..09`). | SSOT Sync (`0fdf21c`) |
| 2026-12-17 | 1.2.0 | Documented that `DATA_CONTRACT.md` carries the structured `TypeScript Draft` view for developers inside the Session Overview detail pane. | Option A SSOT Sync |
| 2026-12-20 | 1.3.0 | Wired `motion-feels` (`de-catalog-lookup`), `motion-standard-core` resource URI, and optional `traceFrames`/`actFrame`/`easingSample` inputs on `qc-live-motion`; replaced hardcoded `134` with dynamic `dsTotal` (`376` web & mobile systems); documented tightened optional-pack triggers and `mobile-ios-craft` opt-in pack. | SSOT Metadata Hardening |
