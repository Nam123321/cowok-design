---
id: "STORY-20.1"
type: "story"
epic_id: "EPIC-20"
title: "Zero-Fail Local MCP Installer, Notification Compliance & Dynamic Workspace Resolution"
status: "completed"
task_status: "completed"
risk_tier: 2
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "none"
story_has_ui_delta: false
user_simulation_gate: "NOT_APPLICABLE"
complexity_score: 2
fr_covered: ["FR-29", "FR-30"]
dependencies: ["EPIC-11", "EPIC-19"]
summary: "Close GAP-01 (safe cowok-design binary resolver), GAP-02 (JSON-RPC 2.0 notification silence on stdio & 202 Accepted on HTTP), and GAP-03 (dynamic workspace resolution without hardcoded global --workspace)."
applies_when: "Implementing or reviewing STORY-20.1"
tags: ["story", "STORY-20.1", "EPIC-20", "mcp", "stdio", "installer"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-20-1-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-20]"
  role_summary: "Ensures local host installs always point to a real executable cowok-design binary, notifications conform to JSON-RPC 2.0, and global MCP configs work across multiple projects."
  business_why: "Conversation cbb3cb58 failed because mcp_config.json had bare 'cowok-design' missing from GUI PATH, while dev-mode UI installs wrote harness-daemon (no mcp serve subcommand)."
links_to:
  - "[@epic:EPIC-20]"
---
# `[@story:STORY-20.1]`: Zero-Fail Local MCP Installer, Notification Compliance & Dynamic Workspace Resolution

## Acceptance Criteria (Given/When/Then)

### AC-01 — Safe `cowok-design` Binary Resolver (`GAP-01`)
- **Given** a user triggers host MCP install via `POST /api/v1/mcp/install` or `cowok-design mcp install <host>`,
- **When** the resolver runs,
- **Then** it checks `COWOK_CLI_BIN` -> `current_exe()` (ONLY if file stem is `cowok-design`/`cowok_design`) -> sibling `cowok-design` binary next to `current_exe()` -> `PATH` and standard macOS/Unix install locations, verifying the file is a regular executable and NOT `harness-daemon`.
- **And** if no valid binary exists, it returns a structured error (`CLI_BINARY_NOT_FOUND`, HTTP `422`) rather than writing `harness-daemon` or bare `"cowok-design"`.

### AC-02 — JSON-RPC 2.0 Notification Silence & `202 Accepted` (`GAP-02`)
- **Given** a client sends `notifications/initialized`, `notifications/cancelled`, or `notifications/roots/list_changed` without an `id`,
- **When** dispatched over `stdio` (`cowok-design mcp serve`),
- **Then** the server writes **0 bytes** to `stdout`.
- **When** dispatched over HTTP (`POST /mcp` or `POST /api/v1/mcp/rpc`),
- **Then** the server responds with HTTP `202 Accepted` and an empty body.

### AC-03 — Dynamic Workspace Resolution (`GAP-03`)
- **Given** a global host install without explicit `pinWorkspace: true`,
- **When** writing host config,
- **Then** `args` defaults to `["mcp", "serve"]` with no hardcoded `--workspace <single_dir>`.
- **And** `cowok-design mcp serve` resolves workspace dynamically via `COWOK_WORKSPACE` -> `current_dir()` (if writable and not `/`) -> `~/.cowok-design/default-workspace`, while `handle_mcp_rpc` and `McpGatewayEngine` honor `params.arguments.workspacePath` / `params._meta["io.modelcontextprotocol/workspacePath"]` and handle `roots/list` / `notifications/roots/list_changed` cleanly.
