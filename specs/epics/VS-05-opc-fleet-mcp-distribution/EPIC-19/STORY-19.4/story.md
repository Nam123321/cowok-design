---
id: "STORY-19.4"
type: "story"
epic_id: "EPIC-19"
title: "Outbound External MCP Client & Headless Live Browser Visual Verification Loop"
status: "completed"
task_status: "completed"
risk_tier: 3
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "app"
story_has_ui_delta: true
user_simulation_gate: "PASS"
complexity_score: 7
wcs_addends:
  owned_entities: 2
  mutated_entities: 1
  portals_touched: 1
  external_integrations: 2
  async_queues: 0
  state_machine_branches_gt_3: 0
split_override_approved: true
split_override_rationale: "User explicitly approved keeping STORY-19.4 unified (no split) on 2026-12-22."
structural_split_note: "WCS=7/7 (ceiling) and external_integrations=2 — kept unified per explicit user decision."
fr_covered: ["FR-55"]
dependencies: ["STORY-19.2", "STORY-19.3"]
summary: "Add opt-in outbound external MCP JSON-RPC client (stdio + SSRF-safe https) under 4-Gate RBAC and headless live browser visual verification tool (cowok_visual_verify) with graceful degradation."
applies_when: "Implementing or reviewing STORY-19.4 (outbound MCP client & visual verify)"
tags: ["story", "STORY-19.4", "EPIC-19", "mcp-client", "visual-verify", "chromium"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-19-4-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-19]"
  role_summary: "Connects user-authorized external MCP servers into bot_fleet and enables real headless Desktop/Mobile screenshot self-critique."
  business_why: "mcp-gateway currently acts only as an inbound server and cowok_qc_audit performs static checks only without rendered visual inspection."
contract_manifest:
  schema_version: 2
  status: DRAFT
  entities:
    - ExternalMcpServerBinding
    - VisualVerifyReceipt
  endpoints:
    - "Internal outbound MCP stdio/HTTP JSON-RPC client"
    - "MCP tool: cowok_visual_verify"
  frontend_sdks:
    - "src/lib/validations/mcp-gateway.ts"
  ui_components:
    - "src/pages/settings/SettingsStudioPanes.tsx"
  mutates:
    - "cas_attachments (ephemeral verification screenshots)"
  provides:
    - "cowok:outbound-mcp-client"
    - "cowok:visual-verify-loop"
  consumes:
    - "cowok:4-gate-capability-enforcer"
    - "cowok:parallel-react-loop"
    - "cowok:vision-attachment-path-1"
links_to:
  - "[@epic:EPIC-19]"
  - "[@api:epic19-visual-verify]"
---
# `[@story:STORY-19.4]`: Outbound External MCP Client & Headless Live Browser Visual Verification Loop

> **Legacy Archive Source:** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/Story-19.4/story.md` (status normalized `planned` -> `draft`).

## 0. Story README — Quick Alignment Summary
- **Mục tiêu:** Cho phép `bot_fleet` gọi tool từ external MCP server do user opt-in (kiểm soát 4-Gate + IDPI) và chạy `cowok_visual_verify` chụp ảnh Desktop/Mobile bằng Chromium headless (suy giảm an toàn khi thiếu browser).
- **Liên kết đồng bộ:** Tự động đồng bộ với [epic.md](../epic.md) và `[@fr:FR-55]`.
- **Ghi chú WCS:** `WCS = 7/7` (`external_integrations = 2`). Xem xét tách `19.4a` / `19.4b` khi xác nhận tại `/epic-sync EPIC-19`.

## 1. Context & Problem Statement
`crates/mcp-gateway` currently acts only as an inbound MCP **Server**; `bot_fleet.rs` cannot call tools from user-attached external MCP servers (such as GitHub MCP, Figma MCP, or custom enterprise MCP servers). Similarly, `cowok_qc_audit` only performs static HTML/CSS linting and cannot capture rendered screenshots (Desktop & Mobile) for Vision-based layout/overflow self-healing.

## 2. Acceptance Criteria (`AC-01` .. `AC-05`)
- **AC-01 (`Outbound MCP Client Bridge`):** Implement a bounded JSON-RPC outbound MCP client (`stdio` via `PgidProcessSupervisor` `env_clear()` + allowlist, and `https://` SSE/streamable HTTP via DNS-pinned SSRF guard) supporting `tools/list` and `tools/call` with per-server enablement toggle and schema sanitization.
- **AC-02 (`Zero-Trust 4-Gate & Tool-Poisoning Defense`):** Route every external MCP tool call through `CapabilityEnforcer`, require explicit user opt-in per server (default `disabled` for mutating external tools), strip instruction-injection metadata, and wrap all external tool outputs in `<untrusted_data label="external_mcp:<server>" nonce="...">`.
- **AC-03 (`Headless Visual Verify Tool — cowok_visual_verify`):** Render saved HTML artifacts against a loopback sandboxed preview (offline/zero external network by default) using detected headless Chromium/Playwright if present; capture Desktop (`1440×900`) & Mobile (`390×844`) PNGs, measure `scrollWidth <= clientWidth` overflow & console errors, and attach images to Vision-capable models for self-critique.
- **AC-04 (`Graceful Degradation`):** When no headless browser binary is installed on the host, return an explicit `VISUAL_RUNTIME_UNAVAILABLE` status while falling back cleanly to static `cowok_qc_audit` (never fabricate pass receipts).
- **AC-05 (`Security & Integration Tests`):** Mock external MCP server tests (policy denial, IDPI framing, timeout/PGID reap, SSRF rejection) + overflow/console-error detection test for `cowok_visual_verify`.

## 3. Compact Delta Contracts (`REUSE_PTR`)
- **Reused Entities / Endpoints:** `REUSE_PTR: [@entity:McpToolPolicy]`, `[@api:mcp-universal-gateway]`, `[@api:epic19-visual-verify]`.
- **Target Files (Seed):** `crates/mcp-gateway/src/outbound_client.rs`, `crates/harness-daemon/src/routes/outbound_mcp_client.rs`, `crates/harness-daemon/src/routes/visual_verify.rs`, `crates/harness-daemon/src/routes/bot_fleet.rs`, `src/lib/validations/mcp-gateway.ts`, `src/pages/workbench/components/SettingsMcpAutomationsPane.tsx`, `src/i18n/locales/*.json`.

## 5. Multi-Persona User Simulation (`simulate-user` — `PASS`)
| Finding ID | Persona & Viewport | Friction Found | Applied Mutation (`Before -> After`) |
| :--- | :--- | :--- | :--- |
| `SIM-19.4-01` | `founder-nontech` · `1280px` | Missing per-server `enabled`/`allowMutatingTools` toggle & raw `VISUAL_RUNTIME_UNAVAILABLE` | Add `enabled` + warning-styled `allowMutatingTools` (default `false`); calm amber fallback message |
| `SIM-19.4-02` | `pm-designer-marketer` · `375px` | `McpAddServerForm` overflows horizontally & long URLs push buttons off-screen | Add `flexWrap: wrap`, `minWidth: 0` + ellipsis, compact 2-thumbnail receipt when Chromium available |
| `SIM-19.4-03` | `vibe-coder-engineer` · `1280px` | Form allows `http://`, prints raw `commandOrUrl`, hides discovered tools tier | Enforce `https://` for remote URLs, mask inline args/query tokens (`Reveal`), show tool tier tags |
