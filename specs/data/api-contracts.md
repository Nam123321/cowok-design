---
id: "spoke:api-contracts"
title: "REST, BFF & Universal Open MCP API Contracts"
type: "spoke"
hub: "DATA_AND_API.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:api-contracts]"
  - "[@api:harness-daemon-rest]"
  - "[@api:mcp-universal-gateway]"
  - "[@api:epic19-web-research]"
  - "[@api:epic19-permission-decision]"
  - "[@api:epic19-workspace-files]"
  - "[@api:epic19-visual-verify]"
  - "[@api:epic20-server-card]"
  - "[@api:epic20-hosts-verify]"
summary: "Catalog of 75 Axum route modules, MCP 2026-07-28 dual-stack gateway, delivered EPIC-19 contracts, and EPIC-20 contracts"
applies_when: "Adding, modifying, or calling backend endpoints, Vite BFF routes, or MCP tools"
tags: ["api", "rest", "sse", "mcp", "routes"]
links_to:
  - "[@hub:DATA]"
  - "[@hub:SECURITY]"
---
# API & MCP Contracts (`[@spoke:api-contracts]`)

## 1. Live Axum `harness-daemon` Route Groups (`crates/harness-daemon/src/routes/` — 75 `.rs` Files: 74 Route Modules + `mod.rs`)
- `[@api:harness-daemon-rest]` Protected by `daemon_auth.rs` Dual-Ingress Loopback Auth (`HMAC-SHA256 v2` / `X-Cowok-Session-Token`).
  - **Specs, Deliverables & Assets:** `legacy_specs.rs`, `deliverables.rs`, `ssot_registry.rs`, `brand_assets_ingest.rs`, `project_inputs_routes.rs`, `project_trash.rs`, `materials.rs`, `design_systems.rs`, `fs_jail.rs`.
  - **Flow, Canvas, SDI & Proposals:** `dag_compound_layout.rs`, `flow_synthesize.rs`, `legacy_sdi.rs`, `legacy_proposals.rs`, `sketch_polish.rs`, `cognitive_studio.rs`, `live_preview_proxy.rs`, `choreography.rs`, `prep_lab.rs`.
  - **Presentation & Export:** `presentation.rs`, `presentation_cms_routes.rs`, `presentation_copilot.rs`, `presentation_presenter.rs`, `presentation_storage.rs`, `deck_generation.rs`, `split_export.rs`, `multi_tool_export.rs`, `github_ide_integrations.rs`.
  - **Chat, CAS & Bot Fleet:** `legacy_sessions.rs`, `chat_cas_{archive,storage,upload_handler,vault}.rs`, `bot_fleet.rs`, `bot_fleet_stream.rs`, `orchestrator.rs`, `fleet_swarm.rs`, `execution_{coordinator,coordinator_sql,events,reaper,sessions,stream,sweeper}.rs`, `design_tournament.rs`.
  - **Plugins, Skills, REA & Decision:** `plugins.rs`, `plugins_cron.rs`, `skills_catalog.rs`, `de_runtime.rs`, `rea_bridge.rs`, `decision.rs`, `context_assemble.rs`, `learn_studio_corrections.rs`, `models_registry.rs`.
  - **BYOS, Auth, Settings & MCP:** `account.rs`, `byos_setup.rs`, `byos_quota_collector.rs`, `doctor_usage.rs`, `doctor_vault.rs`, `legacy_workbench_v6.rs`, `workbench_persistence.rs`, `lifecycle_status.rs`, `mcp_gateway.rs`, `mcp_sqlite_backend.rs`.
  - **QC, Eval, Telemetry & Plane 2:** `visual_qc.rs`, `eval_certification.rs`, `harness_telemetry.rs`, `support_telemetry.rs`, `telemetry_pii.rs`, plus `#[cfg(feature = "cloud-control-plane")]`-gated `cloud_admin*.rs` & `distribution_ops*.rs`.

## 2. Universal Open MCP Gateway (`[@api:mcp-universal-gateway]`)
- Protocol versions: Dual-Stack `2026-07-28` (stateless-first core), `2025-11-25`, `2025-06-18`, `2024-11-05` (`crates/mcp-gateway/src/catalog.rs`).
- Transports: `stdio` (0-byte silence on JSON-RPC 2.0 notifications) and `Streamable HTTP` (`POST /mcp`, `202 Accepted` on notifications, loopback `Origin` guard, `Mcp-Method`/`Mcp-Name` `-32020 HeaderMismatch`).
- Discovery & Apps: `server/discover`, `roots/list`, SEP-1865 `ui://cowok-design/brief-and-preview.html` (`text/html;profile=mcp-app`, CSP + `AppBridge`, `_meta.ui.resourceUri`).
- Permission tiers: `READ_ONLY`, `AGENT_FACING`, `AGENT_PROPOSE_ONLY`, `HUMAN_ONLY`.
- All `cowok_*`, `de-*`, `qc-*`, `rea*`, `hyperframes*`, and `ephemeral_tool*` invocations are routed through `plugin_host::CapabilityEnforcer`.

## 3. Delivered `EPIC-19` Contracts (`status: completed`)
- `[@api:epic19-web-research]` **MCP `cowok_web_research`** (`STORY-19.1`): `action: fetch_url | github_repo | web_search`, `PermissionTier::ReadOnly`, DNS-pinned SSRF guard, IDPI `<untrusted_data>` framing.
- `[@api:epic19-permission-decision]` **`POST /api/v1/bot-fleet/permission-decision`** (`STORY-19.2`): Resolve inline JIT `ask_user` / permission approval cards (`Approve Once | Deny | Custom Answer`).
- `[@api:epic19-workspace-files]` **MCP `cowok_workspace_files`** (`STORY-19.3`): `action: list | read | grep`, `O_NOFOLLOW` project jail, secret/binary denylist, IDPI framing.
- `[@api:epic19-visual-verify]` **MCP `cowok_visual_verify`** (`STORY-19.4`): Headless Desktop (`1440x900`) & Mobile (`390x844`) screenshot + overflow/console-error check with `VISUAL_RUNTIME_UNAVAILABLE` fallback.

## 4. `EPIC-20` Contracts (`status: in_progress`)
- `[@api:epic20-server-card]` **`GET /.well-known/mcp/server-card.json`** (`STORY-20.2`): Public pre-auth SEP-2127 static Server Card (`supportedProtocolVersions`, `remotes`, `extensions`; no dynamic `tools/list`).
- `[@api:epic20-hosts-verify]` **`POST /api/v1/mcp/hosts/verify`** (`STORY-20.2`): Bounded 3s `stdio` `server/discover` probe against the resolved `cowok-design` executable, paired with disk-verified `inspect_host_config_health()` and `Claude Desktop` / `Windsurf` host targets.
