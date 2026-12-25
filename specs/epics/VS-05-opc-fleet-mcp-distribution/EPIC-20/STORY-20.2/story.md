---
id: "STORY-20.2"
type: "story"
epic_id: "EPIC-20"
title: "MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 MCP Apps, Server Card & Live Host Management UX"
status: "completed"
task_status: "completed"
risk_tier: 2
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "app"
story_has_ui_delta: true
user_simulation_gate: "PASS"
complexity_score: 3
fr_covered: ["FR-29", "FR-30", "FR-55"]
dependencies: ["EPIC-11", "EPIC-19", "STORY-20.1"]
summary: "Close GAP-04 (2026-07-28 stateless core dual-stack, server/discover, Mcp-Method/Mcp-Name, Origin guard, SEP-2127 Server Card), GAP-05 (SEP-1865 text/html;profile=mcp-app + AppBridge), and GAP-06 (Claude Desktop & Windsurf targets, disk-verified health badges, Copy Config, and live Verify endpoint/UI)."
applies_when: "Implementing or reviewing STORY-20.2"
tags: ["story", "STORY-20.2", "EPIC-20", "mcp-2026", "sep-1865", "sep-2127", "ui"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-20-2-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-20]"
  role_summary: "Upgrades cowok-design MCP server and outbound client to dual-stack 2026-07-28 + 2025-11-25, ships compliant SEP-1865 interactive UI resources, and upgrades Host Installer UX with disk-verified health and live probes."
  business_why: "Per the 2026 /radar audit, MCP 2026-07-28 replaces stateful sessions with stateless self-describing requests, header routing, SEP-1865 MCP Apps, and SEP-2127 Server Cards."
links_to:
  - "[@epic:EPIC-20]"
  - "[@api:epic20-server-card]"
  - "[@api:epic20-hosts-verify]"
---
# `[@story:STORY-20.2]`: MCP 2026-07-28 Dual-Stack Stateless Core, SEP-1865 MCP Apps, Server Card & Live Host Management UX

## Acceptance Criteria (Given/When/Then)

### AC-01 — Dual-Stack `2026-07-28` Stateless Core & `server/discover` (`GAP-04`)
- **Given** an MCP client connects without a prior `initialize` handshake,
- **When** it calls `server/discover` or sends a tool/resource call with `_meta["io.modelcontextprotocol/protocolVersion"]`,
- **Then** the server responds with `protocolVersion: "2026-07-28"`, `supportedProtocolVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2024-11-05"]`, `capabilities.extensions["io.modelcontextprotocol/ui"]`, and executes the request statelessly.
- **And** legacy `2025-11-25` clients calling `initialize` with `protocolVersion: "2025-11-25"` still negotiate `"2025-11-25"`.

### AC-02 — Loopback `Origin` Guard, `Mcp-Method`/`Mcp-Name` Routing & SEP-2127 Server Card (`GAP-04`)
- **Given** an HTTP request arrives at `/mcp` or `/api/v1/mcp/rpc`,
- **When** a non-loopback `Origin` header is present, the server rejects with `403 FORBIDDEN` (`ORIGIN_REJECTED`).
- **When** `Mcp-Method` or `Mcp-Name` headers mismatch the JSON-RPC body, the server rejects with HTTP `400` and JSON-RPC error code `-32020` (`HeaderMismatch`).
- **When** a client requests `GET /.well-known/mcp/server-card.json`, it receives a static SEP-2127 Server Card with `remotes` pointing to `http://{host}:{port}/mcp`, `supportedProtocolVersions`, and `extensions` (no dynamic `tools/list`).

### AC-03 — Outbound Client Dual-Stack Probe (`GAP-04`)
- **Given** `outbound_client.rs` contacts a remote HTTP MCP server,
- **When** making JSON-RPC calls, it sets `Mcp-Method` and `Mcp-Name` headers and probes `server/discover` with graceful fallback to legacy `initialize` for `2025-11-25` servers.

### AC-04 — SEP-1865 MCP Apps (`ui://`) (`GAP-05`)
- **Given** a client lists/reads `ui://cowok-design/brief-and-preview.html`,
- **When** inspecting the resource descriptor and contents,
- **Then** `mimeType` is `"text/html;profile=mcp-app"` with a strict CSP `<meta>` tag and bidirectional `AppBridge` `postMessage` script.
- **And** preview/visual tools emit `_meta.ui.resourceUri = "ui://cowok-design/brief-and-preview.html"` alongside existing `_meta.deferLoading`.

### AC-05 — Disk-Verified Host Health, Claude Desktop & Windsurf, Copy Snippet & Live Verify (`GAP-06`)
- **Given** the Host Installer lists supported hosts,
- **Then** it includes `claude_desktop` (`Claude Desktop`) and `windsurf` (`Windsurf`), verifies actual config files on disk (`healthy` | `broken_binary` | `malformed` | `not_installed`), exposes `configSnippet` + optional `cliCommand`, and marks `installed = (health_status == "healthy")`.
- **And** `POST /api/v1/mcp/hosts/verify` runs a bounded 3s `stdio` `server/discover` round-trip against the resolved `cowok-design` binary.
- **And** `HostInstallerList.tsx` renders truthful status badges (`Đã kết nối`, `Lỗi cấu hình`, `Chưa kết nối`), **Copy Config**, and **Kiểm tra** actions.

## Multi-Persona User Simulation (`simulate-user`)
- **`SIM-20.2-01` (Non-Tech Designer / First-Time Onboarding):** Grounded in live Vite+BFF `/settings` boot & route crawl (`http://127.0.0.1:43921`, 12/12 `G-QA-*` `VERIFIED`, 0 console/5xx errors in `.iwish/receipts/STORY-20.2.acceptance.json`) paired with 7/7 Vitest DOM interaction tests (`src/features/mcp-gateway/mcp-gateway.test.tsx`) covering 9 supported hosts (including `Claude Desktop` and `Windsurf`), truthful disk-verified badges (`Đã kết nối` / `Lỗi cấu hình` / `Chưa kết nối`), and one-click `Copy Config`.
- **`SIM-20.2-02` (Developer / Agent Operator):** Grounded in 7/7 Vitest UI tests (`src/features/mcp-gateway/mcp-gateway.test.tsx` for `Kiểm tra` and `Rollback` UX flows) paired with 8/8 Rust integration tests (`crates/mcp-gateway/tests/epic_20_mcp_2026.rs` + `crates/harness-daemon/tests/epic_20_mcp_2026.rs`) verifying `POST /api/v1/mcp/hosts/verify` RBAC, bounded 3s stdio `server/discover` probe, redacted diagnostics, and checksum-verified rollback.
