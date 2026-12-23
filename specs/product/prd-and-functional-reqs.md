---
id: "spoke:prd-and-functional-reqs"
title: "Canonical Functional Requirements Catalog (FR-01..FR-56)"
type: "spoke"
hub: "PRODUCT.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:prd-and-functional-reqs]"
summary: "Complete atomic FR catalog preserving legacy FR-01..FR-51, backfilling Epic-18 FR-47..FR-48, and adding active Epic-19 FR-52..FR-56"
applies_when: "Tracing Epics/Stories to functional requirements, checking FR coverage, or verifying zero orphan FRs"
tags: ["prd", "fr-catalog", "traceability", "requirements"]
links_to:
  - "[@hub:PRODUCT]"
  - "[@hub:ROADMAP]"
  - "[@spoke:epic-dependency-dag]"
---
# Functional Requirements Catalog (`FR-01` .. `FR-56`)

> **Provenance:** Synthesized from `_iwish-output/2. Product Planning/2.1. product-brief-or-prd.md` (`FR-01..FR-51`, `G-NO-WIPE` read-only archive preserved), `ADR-010` (`FR-47..FR-48` backfilling the numbering gap between legacy `FR-46` and `FR-49` for completed `Epic-18`), and active `EPIC-19` (`FR-52..FR-56`).

## Group A — Flow-First Executable Design Core (`app`)
- `[@fr:FR-01]` **Project Bootstrap from Brief or Seeded Repo** — Create project from brief/PRD or existing repo (`EPIC-01`, `EPIC-04`).
- `[@fr:FR-02]` **Interactive Multi-Portal 2D SVG Bezier DAG** — Edit `ScreenState` nodes and `Transition` edges (`EPIC-04`, `EPIC-05`).
- `[@fr:FR-03]` **State-Hydrated Live Preview & Multi-Viewport Switcher** — Isolated `iframe` preview with `Default/Empty/Loading/Error` fixtures and `1440/768/390` viewports (`EPIC-04`, `EPIC-05`).
- `[@fr:FR-04]` **Structured Design Intent (`SDI`) Compilation** — Compile natural language into `DesignIntentV1` (`EPIC-05`).
- `[@fr:FR-05]` **Visual Clarification Variants on High Ambiguity** — Present 2–3 options when `ambiguityScore >= 0.45` (`EPIC-05`).
- `[@fr:FR-06]` **Element-Anchored Comments & Stale Anchor Detection** — Pin DOM feedback via `data-ff-id` with `stale_mapping` alerts (`EPIC-04`, `EPIC-05`).
- `[@fr:FR-07]` **Sandboxed `ChangeProposal` Diff & Validation Gate** — Isolate edits and run automated checks before apply (`EPIC-05`).
- `[@fr:FR-08]` **One-Click Apply, Reject & Version History Revert** — Transactional snapshot apply/revert (`EPIC-05`).
- `[@fr:FR-09]` **Runnable Source Export (ZIP & GitHub PR)** — Export standalone project ZIP or GitHub PR (`EPIC-05`).
- `[@fr:FR-10]` **Deterministic `<1ms` Surgical AST Patching** — Patch `data-ff-id` text/metrics/tokens with zero LLM tokens (`EPIC-03`).

## Group B — Living Spec Registry & Configurable Constraint Engine (`app`)
- `[@fr:FR-11]` **Foundational Living Spec Synthesis (2-Tier `4 + 5` / `01..09` Aliases)** — Synthesize project specs from PRDs and briefs (`EPIC-01`, `EPIC-17`).
- `[@fr:FR-12]` **Versioned Spec Registry & Cross-Project Reuse** — SQLite WAL registry with bidirectional disk sync (`EPIC-01`).
- `[@fr:FR-13]` **Project-Scoped Configurable Constraint Engine** — Enforce `PROJECT_CONSTRAINTS` (`oxc` AST linter, tokens, icons, typography) (`EPIC-03`).
- `[@fr:FR-14]` **JIT Dynamic Prompt Assembly & Context Matrix** — Task-horizon context slicing with token budgets (`EPIC-02`).

## Group C — HTML-Native `16:9` Presentation & Dual-Pane CMS Studio (`app`)
- `[@fr:FR-15]` **`16:9`/`16:10`/`Auto` HTML Presentation & Presenter Engine** — 8 layouts, `HostRuntimeContract`, out-of-band `BroadcastChannel` presenter sync (`EPIC-06`).
- `[@fr:FR-16]` **Dual-Pane Human CMS Workbench & Two-Tier `<16ms` Sync** — Fast `MessageChannel` path + `lol_html`/`html5ever` mXSS-safe atomic save (`EPIC-06`).
- `[@fr:FR-17]` **Contextual Slide Copilot & Offline CSP-B 2D Charts** — `KeyedParallelCoordinator` lease + 7 interactive 2D chart types (`EPIC-06`).
- `[@fr:FR-18]` **Offline HTML & Vector PDF Deck Export** — Single-file offline HTML and `1920x1080` vector PDF (`EPIC-07`).

## Group D — `agentskills.io` Plugin Ecosystem & Lifecycle (`app`)
- `[@fr:FR-19]` **Core Built-in Harness Operating Skills** — Flat `SKILL.md` runtime catalog (`EPIC-08`).
- `[@fr:FR-20]` **`agentskills.io` Repackager Engine & Cowok Alignment** — Repackage GitHub repos/workflows into `SKILL.md` + `plugin.json` (`EPIC-08`).
- `[@fr:FR-21]` **6-State Plugin Lifecycle, GitHub Cron Sync & `LEARN` Valve** — Lifecycle staging, Cron update scan, `HUMAN_ONLY` `LEARN` approval (`EPIC-08`).

## Group E — `Design-Only REA Forge` & `DecisionCascadeClient` (`app`)
- `[@fr:FR-22]` **`Design-Only REA & Awesome-RE Forge`** — Extract design DNA only, stripping backend logic/secrets (`EPIC-09`).
- `[@fr:FR-23]` **6-Primitive `JEV — TypeSafe` / Decision Cascade Engine** — Fast routing, constraint filtering, SDI scoring, occlusion guard, OCC, 3-strike breaker (`EPIC-09`).

## Group F — `cowok` & `advisor` Orchestration & Fleet (`app`)
- `[@fr:FR-24]` **`cowok` Master Orchestrator & `advisor` Meta-Agent** — Single human entrypoint delegating sub-agents & skill authoring (`EPIC-10`).
- `[@fr:FR-25]` **Autonomous Execution Agent Fleet (`$UIUX_LIVE_SPEC` & Mailbox)** — Multi-CLI PTY hot-apply (`<50ms`), `V17 worker_file_leases`, `Builder != Scorer` (`EPIC-10`).
- `[@fr:FR-26]` **6-Step Self-Evolution Hardening Loop** — Failure -> root cause -> patch skill/gate -> regression test (`EPIC-10`).
- `[@fr:FR-27]` **Model Capability Adapter, Tool Forging & Design Tournament (`CMP-07`)** — 3-profile adapter, ephemeral tool forging, 2–3+ variant tournament (`EPIC-10`).

## Group G — Universal Open MCP, BYOS/BYOK & 4-Channel Packaging (`app`)
- `[@fr:FR-28]` **POSIX BYOS Sandbox & BYOK HTTP Gateway** — `0o600` FD + `-PGID` CLI runner & unified API gateway (`EPIC-11`).
- `[@fr:FR-29]` **Universal Open MCP Server (4 Permission Tiers)** — JSON-RPC 2.0 `stdio` & HTTP/SSE (`READ_ONLY`, `AGENT_FACING`, `AGENT_PROPOSE_ONLY`, `HUMAN_ONLY`) (`EPIC-11`).
- `[@fr:FR-30]` **4-Channel Unified `cowok-design` Packaging** — CLI, Tauri v2 desktop, multi-harness plugin pack, Docker/OCI (`EPIC-12`).

## Group H — Non-Tech Continuity, Hidden SSOT, Split `DE+DR` & Eval (`app`)
- `[@fr:FR-31]` **SQLite Chat Persistence, CAS Intake & In-Chat Key Vault** — Durable `chat_messages`, `.cowok-design/cas/<sha256>`, zero-leak key storage (`EPIC-04`).
- `[@fr:FR-32]` **Hidden Dual-Use SSOT, `AppShell` Lock & Craft Skills** — `component_patterns`, `app_shell_locks`, 3-zone skill router (`EPIC-02`).
- `[@fr:FR-33]` **Cognitive Sketch-to-Polish, Steering Chips & 3-Tier Auto DAG** — `sketch-paper` wireframe, `<16ms` brand swap, `simulate-user` + `guard-edge-cases` (`EPIC-05`).
- `[@fr:FR-34]` **AI Multi-Slide Deck Generation & Chart/Dashboard Studio v2** — CSV/TSV/PDF to `ChartSpecV12`, `RightDrawer` studio, Layer 1 storytelling (`EPIC-06`).
- `[@fr:FR-35]` **Split `DE+DR` Plugin Runtime & Controlled Ephemeral Tool Jail** — 7 deterministic DE tools separated from DR `SKILL.md`, `HUMAN_ONLY` jail (`EPIC-08`).
- `[@fr:FR-36]` **Sealed Anti-Goodhart Benchmark & 25-Case `/simulate-user` Suite** — `chmod 444` SHA-256 sealed eval & `UC-01..UC-25` (`EPIC-13`).

## Group I — Cloud Control Plane, SuperAdmin Portal & Zero-Hardcode Spine (`app` + `superadmin`)
- `[@fr:FR-37]` **Client Telemetry Outbox & In-App Non-Tech Support Drawer** — Zero-PII scrubber, offline outbox, `COWOK_TELEMETRY=0` opt-out (`EPIC-14`).
- `[@fr:FR-38]` **Cloud Control Plane, SuperAdmin Portal & Signed Distribution Ops** — OIDC+MFA+4-role RBAC, 2-way helpdesk, Ed25519 canary updater & quarantine advisories (`EPIC-14`).
- `[@fr:FR-39]` **Zero-Hardcode AI Harness Spine (`ADR-009`)** — `UnifiedSkillCatalog` 3-bucket separation, 2-breakpoint caching, closed-loop studio-to-skill bridges (`EPIC-08`, `EPIC-10`, `EPIC-13`).

## Group J — Creative Medium JIT Packs & Multi-Tool Export (`app`)
- `[@fr:FR-40]` **GenUI Interactive Proof Blocks & Diagram/Infographic Pack** — Level 0–3 interactive tournament proofs + print/mobile SVG (`EPIC-15`).
- `[@fr:FR-41]` **Multi-Tool Export (Figma Scene Graph, 2-Tier Canva, PPTX v3)** — `data-figma-*` JSON v2, local Canva-Ready + optional Connect Push, PPTX graduation (`EPIC-15`).
- `[@fr:FR-42]` **On-Demand Creative Medium JIT Packs** — `motion-hyperframes`, `3d-shader`, `sprite-pixel` via `optionalPeers` (`EPIC-15`).

## Group K — Model-Agnostic Plugins, Unified BYOS/Decision Setup & Active `/learn` (`app`)
- `[@fr:FR-43]` **Model-Agnostic Creative Plugins & Interactive DOM QC Gate** — `demolab` + `motionmaxxing`, combinatorial tournament, headless DOM probe (`EPIC-16`).
- `[@fr:FR-44]` **Unified Provider Management, 2-Tab Decision Engine & `agy` `ManualOnly`** — BYOS + BYOK + Decision Engine (`TypeSafe JEV`, `Google`, `Local-Only Offline`) (`EPIC-16`).
- `[@fr:FR-45]` **Unified JIT Metadata, Decision Wiring & Active `/learn` Loop** — Full metadata schema, 3-point decision cascade wiring, harness telemetry (`EPIC-16`).
- `[@fr:FR-46]` **3-Tier External Tool Registry Governance** — `CORE_FORGE_ABSORBED`, `EXTERNAL_CLI_PEER` (`hyperframes`), `OPT_IN_SPECIALIST` (`sceneview-web`) (`EPIC-16`).

## Group K2 — Multi-Model Session Continuity & Anti-Goodhart Dual-Tier Observability (`ADR-010`, Backfill)
- `[@fr:FR-47]` **Causal Turn Ledger, Cross-Model Tool Replay & Hybrid KV-Cache (`V55..V57`)** — `session_turns` DAG, cancel/recall rewind, Vision Path 1, switch adapter, linear-ancestor BYOS threading, FTS5 RAG, IDPI framing (`EPIC-18`).
- `[@fr:FR-48]` **Truthful `telemetry_schema_version=2` & Dual-Tier Observability UI** — Separate `provider_actual` vs `unmeasured_cli`, Tenant Advanced Diagnostics + Plane 2 `k >= 5` analytics (`EPIC-18`).

## Group L — Verb-First JIT Governance, Unified Edit Plane & Dynamic QC (`app`)
- `[@fr:FR-49]` **Verb-First Skill Renaming, 4-Gate RBAC & Dual-Repo Packaging** — 24 runtime skills, 14-skill quarantine, `CapabilityEnforcer`, SuperAdmin 4-family zero-leak (`EPIC-17`).
- `[@fr:FR-50]` **Non-Duplicate 2-Tab Unified Edit Plane, Multi-FX & Quick Variations** — Icons, 7-chart 4-source intake, 96 Multi-FX / 36 micro-interactions, project-wide sync (`EPIC-17`).
- `[@fr:FR-51]` **2-Tier (`4 + 5`) Living Spec, Brand Binary Ingest & Spec-Compiled Dynamic QC (`R31..R54`)** — `O_NOFOLLOW` ingest, `design_exception_waivers`, 5 Constitutional Laws (`EPIC-17`).

## Group M — Active Next Wave: Agent Runtime Capabilities, Safe Research & OS Sandbox (`EPIC-19`, `status: draft`)
- `[@fr:FR-52]` **Safe Web Research MCP Tool (`cowok_web_research`)** — DNS-pinned SSRF-safe public `https://` fetch + GitHub API/README reader, IDPI `<untrusted_data nonce>` framing, License/ToS firewall, Settings opt-in toggle incl. optional `agy` session-only `search_web` (`EPIC-19` / `STORY-19.1`).
- `[@fr:FR-53]` **Parallel Multi-Tool ReAct Loop, Dynamic Round Budget & JIT `ask_user` Cards** — Up to `4` parallel read-only calls/round, serialized writes, dynamic time-budget + stall breaker, inline Approve Once / Deny / Custom Answer cards (`EPIC-19` / `STORY-19.2`).
- `[@fr:FR-54]` **Project-Jailed `cowok_workspace_files` & Real `agy` 1.6.1 `provider_actual` Telemetry** — `O_NOFOLLOW` read/list/grep inside project root with secret/binary denylist + IDPI framing; parse real `agy` `stream-json` `usage` counters into `provider_actual` (`EPIC-19` / `STORY-19.3`).
- `[@fr:FR-55]` **Outbound External MCP Client & Headless Live Browser Visual Verification Loop** — Bounded JSON-RPC client (`stdio` + SSRF-safe `https://`) under 4-Gate RBAC + `cowok_visual_verify` Desktop/Mobile screenshot & overflow check with graceful degradation (`EPIC-19` / `STORY-19.4`).
- `[@fr:FR-56]` **Kernel/Container Ephemeral Sandbox Runtime for Agent Execution & `/rea` Tier `R2`/`R3`** — macOS Seatbelt `sandbox-exec` / Linux `bwrap` / OCI `--network=none --read-only --cap-drop=ALL`, fail-closed `SANDBOX_RUNTIME_UNAVAILABLE`, mandatory `HUMAN_ONLY` approval for `R3` (`EPIC-19` / `STORY-19.5`).
