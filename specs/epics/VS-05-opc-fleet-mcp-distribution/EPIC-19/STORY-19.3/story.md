---
id: "STORY-19.3"
type: "story"
epic_id: "EPIC-19"
title: "Project-Jailed cowok_workspace_files Tool & Real agy 1.6.1 provider_actual Telemetry"
status: "completed"
task_status: "completed"
risk_tier: 3
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "none"
story_has_ui_delta: false
user_simulation_gate: "NOT_APPLICABLE"
complexity_score: 3
wcs_addends:
  owned_entities: 0
  mutated_entities: 1
  portals_touched: 0
  external_integrations: 1
  async_queues: 0
  state_machine_branches_gt_3: 0
fr_covered: ["FR-54"]
dependencies: ["STORY-19.1", "STORY-19.2"]
summary: "Add strictly jailed read-only cowok_workspace_files (list/read/grep with O_NOFOLLOW, secret denylist, IDPI framing) and wire real agy 1.6.1 stream-json usage into provider_actual telemetry."
applies_when: "Implementing or reviewing STORY-19.3 (cowok_workspace_files & agy usage telemetry)"
tags: ["story", "STORY-19.3", "EPIC-19", "workspace-jail", "agy", "telemetry"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-19-3-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-19]"
  role_summary: "Gives agents safe read-only access to the active project workspace and replaces hardcoded unmeasured_cli for agy 1.6.1+ with truthful usage counters."
  business_why: "Agents currently cannot read project files beyond 8 attachments, and real agy stream-json token/cache counts are discarded."
contract_manifest:
  schema_version: 2
  status: DRAFT
  entities:
    - McpToolPolicy
    - HarnessSessionDiagnostic
  endpoints:
    - "MCP tool: cowok_workspace_files (action: list | read | grep)"
  frontend_sdks: []
  ui_components: []
  mutates:
    - "harness_session_diagnostics (real agy usage counters)"
  provides:
    - "cowok:project-jailed-workspace-files"
    - "cowok:agy-provider-actual-telemetry"
  consumes:
    - "cowok:4-gate-capability-enforcer"
    - "cowok:truthful-harness-telemetry-v2"
links_to:
  - "[@epic:EPIC-19]"
  - "[@api:epic19-workspace-files]"
---
# `[@story:STORY-19.3]`: Project-Jailed `cowok_workspace_files` Tool & Real `agy` 1.6.1 `provider_actual` Telemetry

> **Legacy Archive Source:** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/Story-19.3/story.md` (status normalized `planned` -> `draft`).

## 0. Story README — Quick Alignment Summary
- **Mục tiêu:** Thêm tool chỉ-đọc `cowok_workspace_files` bị giam chặt trong project root (`O_NOFOLLOW`, chặn secret/binary, bọc IDPI) và ghi đúng counter `usage` thật từ `agy` 1.6.1 `stream-json` vào `provider_actual`.
- **Liên kết đồng bộ:** Tự động đồng bộ với [epic.md](../epic.md) và `[@fr:FR-54]`.

## 1. Context & Problem Statement
Two immediate gaps reduce agent effectiveness and observability accuracy:
1. Agents only see attachments explicitly hydrated at turn start (`hydrate_cas_attachments_for_session`, max 8 files) and cannot list, read, or grep other files inside the active project workspace on demand.
2. Live probes on `agy` 1.6.1 confirmed `stream-json` emits real `usage` objects (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`) inside `step_update` and `result` events — yet `crates/harness-daemon/src/routes/bot_fleet.rs` currently hardcodes `all_rounds_provider_actual = false` for `agy`, producing `N/A (Unmeasured CLI)` in Session Analytics and Performance telemetry.

## 2. Acceptance Criteria (`AC-01` .. `AC-05`)
- **AC-01 (`cowok_workspace_files` Strictly Jailed Read-Only Tool):** Register `cowok_workspace_files` (`PermissionTier::ReadOnly`, `deferLoading: true`) supporting `list`, `read` (line-bounded `<= 400` lines / `<= 64 KiB`), and `grep` (bounded matches `<= 50`) strictly canonicalized within the active project directory using `O_NOFOLLOW`, rejecting symlink escapes, `..` traversal, and hardlinks.
- **AC-02 (`Secret & Binary Denylist + IDPI Wrapping`):** Hard-deny reading `.env*`, credential/OAuth/key files (`*oauth*`, `*token*`, `*.pem`, `*.key`, `vault*`, `credentials*`, `.git/`), and binary files. Wrap returned file snippets in `<untrusted_data label="workspace_file" nonce="...">` delimiters.
- **AC-03 (`Real agy 1.6.1 Usage Extraction`):** Parse `result.usage` (with fallback accumulation across `step_update.usage` if `result.usage` is absent) in `bot_fleet.rs`, mapping `input_tokens`, `output_tokens`, `cache_read_tokens` (and `thinking_tokens` note where supported) directly into `provider_actual` counters instead of forcing `unmeasured_cli` — while still marking `unmeasured_cli` when `agy` errors or omits usage (zero fabricated counts).
- **AC-04 (`Per-Provider Cache Hit Breakdown Parity`):** Verify `cacheByProvider` in `/api/v1/harness/metrics` reflects real `agy` cache hits automatically when `agy` returns `cache_read_tokens > 0`.
- **AC-05 (`Unit & Security Tests`):** Traversal/symlink/secret-denylist rejection tests (`cowok_workspace_files`) + NDJSON fixture tests verifying `agy` `provider_actual` extraction & error-case fallback to `unmeasured_cli`.

## 3. Compact Delta Contracts (`REUSE_PTR`)
- **Reused Entities / Endpoints:** `REUSE_PTR: [@entity:McpToolPolicy]`, `[@entity:HarnessSessionDiagnostic]`, `[@api:epic19-workspace-files]`.
- **Target Files (Seed):** `crates/mcp-gateway/src/catalog.rs`, `crates/harness-daemon/src/routes/fs_jail.rs`, `crates/harness-daemon/src/routes/mcp_sqlite_backend.rs`, `crates/harness-daemon/src/routes/bot_fleet.rs`.
