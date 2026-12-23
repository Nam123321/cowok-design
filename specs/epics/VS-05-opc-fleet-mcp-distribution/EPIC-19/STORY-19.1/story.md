---
id: "STORY-19.1"
type: "story"
epic_id: "EPIC-19"
title: "Safe Web Research Tool (cowok_web_research), SSRF/IDPI Guards & Opt-In Settings Toggle"
status: "completed"
task_status: "completed"
risk_tier: 3
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "app"
story_has_ui_delta: true
user_simulation_gate: "PASS"
complexity_score: 4
wcs_addends:
  owned_entities: 0
  mutated_entities: 2
  portals_touched: 1
  external_integrations: 1
  async_queues: 0
  state_machine_branches_gt_3: 0
fr_covered: ["FR-52"]
dependencies: ["EPIC-09", "EPIC-11", "EPIC-18"]
summary: "Expose DNS-pinned SSRF-safe public URL & GitHub API/README research tool (cowok_web_research) with IDPI nonce framing, License/ToS firewall, and opt-in Settings toggle across all providers."
applies_when: "Implementing or reviewing STORY-19.1 (cowok_web_research)"
tags: ["story", "STORY-19.1", "EPIC-19", "mcp", "ssrf", "idpi", "web-research"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-19-1-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-19]"
  role_summary: "Unblocks live external URL and GitHub README research without weakening least-privilege or host restrictions."
  business_why: "Live diagnostics (cli-20261222_111722.log, 5.14.20) showed agents have no MCP web research tool and hit silent denials on search_web."
contract_manifest:
  schema_version: 2
  status: DRAFT
  entities:
    - McpToolPolicy
    - SettingsWorkspace
  endpoints:
    - "MCP tool: cowok_web_research (action: fetch_url | github_repo | web_search)"
  frontend_sdks:
    - "src/lib/validations/settings-workspace.ts"
  ui_components:
    - "src/pages/settings/SettingsStudioPanes.tsx"
  mutates:
    - "mcp_tool_policies (read-only default seed), workspace settings JSON"
  provides:
    - "cowok:web-research-ssrf-safe"
  consumes:
    - "cowok:4-gate-capability-enforcer"
    - "cowok:rea-firewall-ssrf"
    - "cowok:byok-dns-pinned-ssrf"
links_to:
  - "[@epic:EPIC-19]"
  - "[@api:epic19-web-research]"
---
# `[@story:STORY-19.1]`: Safe Web Research Tool (`cowok_web_research`), SSRF/IDPI Guards & Opt-In Settings Toggle

> **Legacy Archive Source:** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/Story-19.1/story.md` (status normalized `planned` -> `draft`).

## 0. Story README — Quick Alignment Summary
- **Mục tiêu:** Cung cấp công cụ MCP `cowok_web_research` an toàn (SSRF DNS-pinned + IDPI nonce + License/ToS firewall) dùng chung cho mọi provider (`agy`, `claude`, `codex`, BYOK).
- **Liên kết đồng bộ:** Tự động đồng bộ với [epic.md](../epic.md) và `[@fr:FR-52]`.

## 1. Context & Problem Statement
Live diagnostics (`cli-20261222_111722.log`, `5.14.20`) confirmed that `cowok-design` has **no** MCP tool for public URL reading, GitHub repository inspection, or web search. Even though DNS-pinned SSRF guards (`crates/bot-fleet/src/byok_gateway.rs`), prohibited port lists (`crates/rea-bridge/src/firewall.rs`), and GitHub URL parsing (`crates/harness-daemon/src/routes/distribution_ops.rs`) already exist, they are not exposed to the agent ReAct loop. Consequently, every BYOS CLI (`agy`, `claude`, `codex`) and BYOK provider is unable to research external URLs/repos directly.

## 2. Acceptance Criteria (`AC-01` .. `AC-06`)
- **AC-01 (`cowok_web_research` MCP Tool Registration & 4-Gate Policy):** Register `cowok_web_research` in `crates/mcp-gateway/src/catalog.rs` (`PermissionTier::ReadOnly`, `deferLoading: true`) and dispatch it inside `crates/harness-daemon/src/routes/mcp_sqlite_backend.rs` and `bot_fleet.rs` through full 4-Gate `CapabilityEnforcer` checks.
- **AC-02 (`SSRF-Safe Public URL Fetch`):** Reuse DNS-pinned SSRF validation (`byok_gateway.rs` / `doctor_vault.rs` / `rea-bridge::firewall`). Strictly permit `https://` (reject embedded credentials, loopback, RFC1918 private/link-local/CGNAT/reserved IPs, IPv4-mapped IPv6 bypasses, and all canonical prohibited ports from `[@spoke:infra-and-ports]`: `3689, 5000, 6333-6334, 6379-6383, 6390, 7000, 8080, 8788, 11434, 21184, 37226, 47921, 54321-54324`). Enforce redirect hop limit (`<= 3`, re-validating every redirect target), timeout (`<= 12s`), and bounded response size (`<= 256 KiB` text extracted, stripping `<script>`/`<style>`).
- **AC-03 (`GitHub Repository Reader`):** Support `action: "github_repo"` for `https://github.com/<owner>/<repo>` (validated via strict path traversal guard). Fetch repository metadata, top-level tree, and `README.md` via public GitHub API (optional user vault token if configured) with bounded truncation.
- **AC-04 (`IDPI Untrusted Content Framing & License/ToS Firewall`):** Wrap all fetched content in `<untrusted_data label="web_research" nonce="...">...</untrusted_data>`, sanitize secrets via `rea_bridge::sanitize_design_only_text`, and run `evaluate_license_and_tos` so prohibited sources are flagged or rejected clearly.
- **AC-05 (`Opt-In Settings Toggle & Optional agy Session Flag`):** Add `webResearchEnabled` (locked default: `true` for read-only SSRF-pinned public fetch; respects `COWOK_AIRGAPPED=1`) and `agyAllowWebSearch` (locked default: `false`; disabled when `webResearchEnabled === false`; when explicitly enabled by user, passes session-only `--settings '{"permissions":{"allow":["custom(tool:search_web)"]}}'` — NEVER `--dangerously-skip-permissions` and NEVER writes global `settings.json`). Sync all new i18n keys across 9/9 locales.
- **AC-06 (`Tests & Regression Coverage`):** Unit + integration tests covering SSRF loopback/private IP/redirect rejection, prohibited port blocking, GitHub URL traversal rejection, IDPI nonce wrapping, bounded truncation, and `agy` opt-in session-only flag emission.

## 3. Security & Non-Goals
- Never execute fetched JS, render remote HTML outside sandbox, or weaken `claude`/`codex`/`agy` host filesystem/shell restrictions.
- Never fetch authenticated/private intranet URLs or bypass paywalls/ToS/CAPTCHA gates.

## 4. Compact Delta Contracts (`REUSE_PTR`)
- **Reused Entities / Endpoints:** `REUSE_PTR: [@entity:McpToolPolicy]`, `[@api:mcp-universal-gateway]`, `[@api:epic19-web-research]`.
- **Target Files (Seed):** `crates/rea-bridge/src/firewall.rs`, `crates/mcp-gateway/src/catalog.rs`, `crates/harness-daemon/src/routes/web_research.rs`, `crates/harness-daemon/src/routes/mcp_sqlite_backend.rs`, `crates/harness-daemon/src/routes/bot_fleet.rs`, `src/lib/validations/settings-workspace.ts`, `src/utils/workbench-settings-storage.ts`, `src/pages/settings/SettingsStudioPanes.tsx`, `src/i18n/locales/*.json`.

## 5. Multi-Persona User Simulation (`simulate-user` — `PASS`)
| Finding ID | Persona & Viewport | Friction Found | Applied Mutation (`Before -> After`) |
| :--- | :--- | :--- | :--- |
| `SIM-19.1-01` | `founder-nontech` · `1280px` | Jargon / split sub-tabs create anxiety | Co-locate both toggles in one plain-language card in `Settings > AI > Agents` |
| `SIM-19.1-02` | `pm-designer-marketer` · `375px` | No parent-child guard on `agyAllowWebSearch` | Disable `agyAllowWebSearch` (`aria-disabled`) with helper text when `webResearchEnabled === false` |
| `SIM-19.1-03` | `vibe-coder-engineer` · `1280px` | Unclear global vs session scope & raw error enums | Add session-only scope badge + human-readable SSRF/port/license/rate-limit messages |
| `SIM-19.1-04` | `pm-designer-marketer` · `375px` | `SwitchRow` `42x24px` tap target & text flex wrap | Add `minWidth: 0; flex: 1` on text container + `44px` min hit target on switch wrapper |
