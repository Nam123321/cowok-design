---
id: "STORY-19.2"
type: "story"
epic_id: "EPIC-19"
title: "Parallel Multi-Tool ReAct Loop, Dynamic Round Budget & JIT ask_user Permission Cards"
status: "completed"
task_status: "completed"
risk_tier: 2
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "app"
story_has_ui_delta: true
user_simulation_gate: "PASS"
complexity_score: 6
wcs_addends:
  owned_entities: 2
  mutated_entities: 1
  portals_touched: 1
  external_integrations: 0
  async_queues: 1
  state_machine_branches_gt_3: 1
fr_covered: ["FR-53"]
dependencies: ["EPIC-18"]
summary: "Upgrade bot_fleet ReAct loop to execute up to 4 concurrent read-only tool calls per round, serialize mutating writes, use dynamic time-budget continuation, and render inline JIT ask_user permission/clarification cards."
applies_when: "Implementing or reviewing STORY-19.2 (parallel ReAct loop & ask_user cards)"
tags: ["story", "STORY-19.2", "EPIC-19", "react-loop", "concurrency", "jit-permission"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-19-2-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-19]"
  role_summary: "Removes the 1-tool-per-round bottleneck and fixed 8-round cutoff while giving users explicit Approve Once / Deny / Custom Answer cards."
  business_why: "Complex design workflows hit MAX_REACT_ROUNDS=8 early and lack a structured mid-turn clarification or permission grant flow."
contract_manifest:
  schema_version: 2
  status: DRAFT
  entities:
    - ReactTraceStep
    - JitPermissionCard
  endpoints:
    - "POST /api/v1/bot-fleet/permission-decision"
  frontend_sdks:
    - "src/lib/validations/bot-fleet.ts"
  ui_components:
    - "src/pages/workbench/components/AgentChatPanel.tsx"
    - "src/components/workbench/ChatStreamPrimitives.tsx"
  mutates:
    - "in-memory pending permission registry, session_turns trace metadata"
  provides:
    - "cowok:parallel-react-loop"
    - "cowok:jit-permission-card"
  consumes:
    - "cowok:4-gate-capability-enforcer"
    - "cowok:real-cancel-and-rewind"
links_to:
  - "[@epic:EPIC-19]"
  - "[@api:epic19-permission-decision]"
  - "[@pattern:jit-permission-card]"
---
# `[@story:STORY-19.2]`: Parallel Multi-Tool ReAct Loop, Dynamic Round Budget & JIT `ask_user` Permission Cards

> **Legacy Archive Source:** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/Story-19.2/story.md` (status normalized `planned` -> `draft`).

## 0. Story README — Quick Alignment Summary
- **Mục tiêu:** Thay vòng ReAct tuần tự (1 tool/vòng, trần cứng 8 vòng) bằng thực thi song song tối đa 4 read-only tool/vòng, ghi tuần tự an toàn, ngân sách động + stall breaker, và thẻ tương tác `ask_user`.
- **Liên kết đồng bộ:** Tự động đồng bộ với [epic.md](../epic.md) và `[@fr:FR-53]`.

## 1. Context & Problem Statement
`extract_react_tool_call` in `crates/harness-daemon/src/routes/bot_fleet.rs` currently extracts only **one** ```` ```tool_call ```` block per round with a hard ceiling of `MAX_REACT_ROUNDS = 8`. Complex tasks (context read + research + DAG update + batch screen upsert + QC) exhaust 8 rounds prematurely. In addition, when an action needs clarification or one-time host/network approval, agents lack a structured `ask_user` / JIT permission card mechanism.

## 2. Acceptance Criteria (`AC-01` .. `AC-05`)
- **AC-01 (`Multi-Tool Extraction & Safe Read-Only Concurrency`):** Extract an ordered list of ```` ```tool_call ```` blocks per round (backward compatible with single-block responses). Execute up to `4` **pure read-only** tools (`PermissionTier::ReadOnly` / `Inspect`) concurrently via bounded join; strictly serialize mutating tools (`RevisePropose`) in emitted order to guarantee deterministic SQLite WAL writes.
- **AC-02 (`Dynamic Round Budget with Stall Breaker`):** Replace fixed `8`-round stop with time-budget-driven continuation (bounded by user-configured session timeout & stall-breaker 3-strike guard), reserving final synthesis time cleanly so agents never dump raw JSON on cutoff.
- **AC-03 (`JIT Permission & Clarification Card — ask_user`):** Add an internal `cowok_ask_user` contract allowing the agent to pause mid-turn for (a) 1-Way Door product choices or (b) one-time permission grant (e.g., fetching an external URL when disabled by default). Render a crisp inline card in `AgentChatPanel` with Approve Once / Deny / Custom Answer actions (`POST /api/v1/bot-fleet/permission-decision`).
- **AC-04 (`Cancel & Recall Hygiene`):** Cancelling or recalling a message while a parallel batch or pending `ask_user` card is open immediately resolves/aborts pending tokens with zero leaked permits or orphan futures.
- **AC-05 (`Tests & 9-Locale Parity`):** Rust unit tests for mixed read/write ordering, concurrency cap (`<= 4`), stall-breaker, and cancellation; Vitest tests for JIT card interactions; 100% 9-locale parity.

## 3. Compact Delta Contracts (`REUSE_PTR`)
- **Reused Entities / Endpoints / Patterns:** `REUSE_PTR: [@entity:SessionTurn]`, `[@api:epic19-permission-decision]`, `[@pattern:jit-permission-card]`.
- **Target Files (Seed):** `crates/harness-daemon/src/routes/bot_fleet_permissions.rs`, `crates/harness-daemon/src/routes/bot_fleet_stream.rs`, `crates/harness-daemon/src/routes/bot_fleet.rs`, `src/lib/validations/bot-fleet.ts`, `src/api/bot-fleet.ts`, `src/components/workbench/JitPermissionCard.tsx`, `src/pages/workbench/components/AgentChatPanel.tsx`, `src/components/workbench/ChatStreamPrimitives.tsx`, `src/i18n/locales/*.json`.

## 5. Multi-Persona User Simulation (`simulate-user` — `PASS`)
| Finding ID | Persona & Viewport | Friction Found | Applied Mutation (`Before -> After`) |
| :--- | :--- | :--- | :--- |
| `SIM-19.2-01` | `founder-nontech` · `360px` drawer | Single-row actions clip in narrow drawer & jargon scares user | Wrap actions (`flexWrap: wrap`), plain-language intent framing, clean domain pill |
| `SIM-19.2-02` | `pm-designer-marketer` · `1280px` | Double-submit / cancel race leaves clickable stale card | 4-state lifecycle (`pending -> submitting -> resolved | cancelled`) with receipt collapse |
| `SIM-19.2-03` | `vibe-coder-engineer` · `768px`/`1280px` | URL query params leak on screen-share; no `Enter`/`Esc` keys | Mask URL query/fragment by default (`Reveal` toggle), `Enter`/`Esc` bindings, round grouping |
