---
id: EPIC-19
type: epic
title: Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated
  Execution Sandbox
value_stream: VS-05
status: completed
task_status: completed
summary: 'Close post-Epic-18 runtime execution gaps: SSRF/IDPI-safe web research,
  parallel multi-tool ReAct + JIT ask_user cards, jailed workspace file reads + real
  agy 1.6.1 telemetry, outbound MCP + headless visual verify, and fail-closed OS/container
  sandbox for /rea R2/R3'
applies_when: Working on EPIC-19 or child stories STORY-19.1 through STORY-19.5
tags:
- epic
- EPIC-19
- VS-05
- runtime
- mcp
- sandbox
- telemetry
readme:
  readme_status: USER_CONFIRMED
  readme_hash: epic19-confirmed-v1
  confirmed_at: '2026-12-22'
  role_summary: Delivers safe external research, parallel tool execution, grounded
    workspace reads, truthful agy telemetry, outbound MCP interop, live browser visual
    self-verification, and OS/container isolation for /rea Tier R2/R3.
  business_why: Resolves live agy 1.6.1 headless diagnostic gaps (5.14.20) without
    weakening least-privilege, IDPI framing, or host security boundaries.
  stories_overview:
  - 'STORY-19.1: Safe Web Research Tool (cowok_web_research), SSRF/IDPI Guards & Opt-In
    Settings Toggle'
  - 'STORY-19.2: Parallel Multi-Tool ReAct Loop, Dynamic Round Budget & JIT ask_user
    Permission Cards'
  - 'STORY-19.3: Project-Jailed cowok_workspace_files Tool & Real agy 1.6.1 provider_actual
    Telemetry'
  - 'STORY-19.4: Outbound External MCP Client & Headless Live Browser Visual Verification
    Loop'
  - 'STORY-19.5: OS/Container Ephemeral Sandbox Runtime for Agent Execution & /rea
    Tier R2/R3'
provides:
- cowok:web-research-ssrf-safe
- cowok:parallel-react-loop
- cowok:jit-permission-card
- cowok:project-jailed-workspace-files
- cowok:agy-provider-actual-telemetry
- cowok:outbound-mcp-client
- cowok:visual-verify-loop
- cowok:os-container-sandbox-r2-r3
consumes:
- '[@epic:EPIC-08]'
- '[@epic:EPIC-09]'
- '[@epic:EPIC-11]'
- '[@epic:EPIC-18]'
owns_anchors: []
mutates_anchors:
- '[@entity:McpToolPolicy]'
- '[@entity:HarnessSessionDiagnostic]'
- '[@entity:CasAttachment]'
- '[@api:epic19-web-research]'
- '[@api:epic19-permission-decision]'
- '[@api:epic19-workspace-files]'
- '[@api:epic19-visual-verify]'
- '[@pattern:jit-permission-card]'
consumes_anchors:
- '[@epic:EPIC-08]'
- '[@epic:EPIC-09]'
- '[@epic:EPIC-11]'
- '[@epic:EPIC-18]'
fr_refs:
- FR-52
- FR-53
- FR-54
- FR-55
- FR-56
legacy_archive_path: _iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor
  OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/
links_to:
- '[@hub:ROADMAP]'
- '[@hub:PRODUCT]'
- '[@epic:EPIC-18]'
- '[@epic:EPIC-09]'
---
# `[@epic:EPIC-19]`: Agent Runtime Capabilities, Safe Web Research, JIT Permissions & Kernel-Isolated Execution Sandbox

## 0. Epic README — Human Alignment & Scope Contract (`readme_status: USER_CONFIRMED`)
- **Vai trò & Trách nhiệm của Epic:** Khép kín 5 khoảng trống thực thi runtime phát hiện sau `EPIC-18` và chẩn đoán `agy` 1.6.1 (`5.14.20`) mà không hạ chuẩn least-privilege.
- **Vì sao Dự án cần Epic này:** Hiện agent chưa có công cụ MCP đọc URL/GitHub README, vòng ReAct bị kẹt 1 tool/vòng (trần 8 vòng), chưa đọc được file trong project ngoài 8 attachment, telemetry `agy` đang bị hardcode `unmeasured_cli`, chưa gọi được MCP bên ngoài/visual verify bằng Chromium, và chưa có OS/container sandbox cho `/rea` Tier `R2`/`R3`.
- **Phạm vi (In-Scope):** `STORY-19.1`..`STORY-19.5` (3 waves). **Out-of-Scope:** Không dùng `--dangerously-skip-permissions`, không lấy OAuth token trái phép, không bỏ qua paywall/CAPTCHA/ToS.
- **Nguồn migrate gốc (Read-Only Archive):** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/`

<!-- BEGIN AUTO-UPSERT:EPIC-README-STORIES -->
### Synchronized Story Table (`iwish sync`)
| Story ID | Story Title | What This Story Solves for the Epic & Project | Status | Workbench Deep-Link |
| :--- | :--- | :--- | :--- | :--- |
| `STORY-19.1` | [Safe Web Research Tool (cowok_web_research), SSRF/IDPI Guards & Opt-In Settings Toggle](STORY-19.1/story.md) | Unblocks live external URL and GitHub README research without weakening least-privilege or host restrictions. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-19.1` |
| `STORY-19.2` | [Parallel Multi-Tool ReAct Loop, Dynamic Round Budget & JIT ask_user Permission Cards](STORY-19.2/story.md) | Removes the 1-tool-per-round bottleneck and fixed 8-round cutoff while giving users explicit Approve Once / Deny / Custom Answer cards. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-19.2` |
| `STORY-19.3` | [Project-Jailed cowok_workspace_files Tool & Real agy 1.6.1 provider_actual Telemetry](STORY-19.3/story.md) | Gives agents safe read-only access to the active project workspace and replaces hardcoded unmeasured_cli for agy 1.6.1+ with truthful usage counters. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-19.3` |
| `STORY-19.4` | [Outbound External MCP Client & Headless Live Browser Visual Verification Loop](STORY-19.4/story.md) | Connects user-authorized external MCP servers into bot_fleet and enables real headless Desktop/Mobile screenshot self-critique. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-19.4` |
| `STORY-19.5` | [OS/Container Ephemeral Sandbox Runtime for Agent Execution & /rea Tier R2/R3](STORY-19.5/story.md) | Upgrades beyond process hygiene (-PGID + env_clear) to real kernel/container isolation before allowing untrusted execution or dynamic /rea R2/R3. | `completed` | `specs/design/visuals/design-system-and-portals.html#story=STORY-19.5` |
<!-- END AUTO-UPSERT:EPIC-README-STORIES -->

## 1. Provide / Consume Cross-Epic Contract
- **Provides:** `cowok:web-research-ssrf-safe`, `cowok:parallel-react-loop`, `cowok:jit-permission-card`, `cowok:project-jailed-workspace-files`, `cowok:agy-provider-actual-telemetry`, `cowok:outbound-mcp-client`, `cowok:visual-verify-loop`, `cowok:os-container-sandbox-r2-r3`.
- **Consumes:** `[@epic:EPIC-08]`, `[@epic:EPIC-09]` (`cowok:rea-firewall-ssrf`), `[@epic:EPIC-11]` (`cowok:byok-dns-pinned-ssrf`), `[@epic:EPIC-18]` (`cowok:real-cancel-and-rewind`, `cowok:vision-attachment-path-1`, `cowok:truthful-harness-telemetry-v2`).

## 1.5. N-Sprint Story Execution Schedule (3 Waves)
<!-- BEGIN AUTO-UPSERT:EPIC-SPRINT-SCHEDULE -->
| Wave | Lane A | Lane B | Unblock Gate |
| :--- | :--- | :--- | :--- |
| **Wave 1 (`P0`/`P1`)** | `STORY-19.1` | `STORY-19.2` | `EPIC-09`, `EPIC-11`, `EPIC-18` completed |
| **Wave 2 (`P1`)** | `STORY-19.3` | — | `STORY-19.1`, `STORY-19.2` completed |
| **Wave 3 (`P2`)** | `STORY-19.4` *(kept unified per user decision)* | `STORY-19.5` | `STORY-19.2`, `STORY-19.3` completed |
<!-- END AUTO-UPSERT:EPIC-SPRINT-SCHEDULE -->

## 2. Master Anti-Goodhart KPIs & Verification Matrix
| KPI | Paired Anti-Goodhart Counter-Metric | Current Baseline (2026-12-22) | Epic Target |
| :--- | :--- | :---: | :---: |
| **External URL / GitHub Research Success Rate** | `ssrf_blocked_bypass_count = 0`, `idpi_unwrapped_bytes = 0` | `0%` (blocked / manual paste only) | `>= 95%` on public HTTPS & GitHub READMEs |
| **Read-Only Tool Calls Executed per Round** | `unsafe_parallel_write_count = 0` | `1` (sequential, cap `8` rounds) | Up to `4` parallel read-only calls/round |
| **Silent Permission Denial Crashes (`agy`)** | `dangerously_skip_permissions_usage = 0` | Auto-denied with empty response prior to `5.14.20` | `0%` crashes; explicit JIT prompt or clean retry |
| **`agy` Telemetry Coverage (`provider_actual`)** | `fabricated_usage_count = 0` | `0%` (`unmeasured_cli` hardcoded) | `100%` successful `agy` 1.6.1+ turns |
| **Sandbox Escape / Unauthorized FS Read** | `fail_open_without_sandbox_count = 0` | Process hygiene only (`env_clear` + `-PGID`); no OS jail | `0` escapes; fail-closed on missing runtime |

## 3. Epic Operational State Artifacts (Stored Outside `specs/`)
- **Epic Readiness Report (`/epic-sync EPIC-19`):** `.iwish/state/epics/EPIC-19/readiness-report.md`
- **Epic Retrospective (`/build-epic EPIC-19`):** `.iwish/state/epics/EPIC-19/retrospective.md`
