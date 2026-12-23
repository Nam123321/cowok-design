---
id: "STORY-19.5"
type: "story"
epic_id: "EPIC-19"
title: "OS/Container Ephemeral Sandbox Runtime for Agent Execution & /rea Tier R2/R3"
status: "completed"
task_status: "completed"
risk_tier: 3
micro_spec_mode: "single_file_story"
spec_lifecycle: "active_delta"
portal_id: "none"
story_has_ui_delta: false
user_simulation_gate: "NOT_APPLICABLE"
complexity_score: 5
wcs_addends:
  owned_entities: 2
  mutated_entities: 0
  portals_touched: 0
  external_integrations: 1
  async_queues: 0
  state_machine_branches_gt_3: 1
fr_covered: ["FR-56"]
dependencies: ["STORY-19.3"]
summary: "Implement fail-closed ephemeral OS/container sandbox runner (macOS Seatbelt sandbox-exec, Linux bwrap, OCI --network=none --read-only --cap-drop=ALL) for agent execution and /rea Tier R2/R3."
applies_when: "Implementing or reviewing STORY-19.5 (OS/container sandbox runtime)"
tags: ["story", "STORY-19.5", "EPIC-19", "sandbox", "seatbelt", "bwrap", "oci", "rea"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "story-19-5-confirmed-v1"
  parent_epic_ref: "[@epic:EPIC-19]"
  role_summary: "Upgrades beyond process hygiene (-PGID + env_clear) to real kernel/container isolation before allowing untrusted execution or dynamic /rea R2/R3."
  business_why: "Without OS/container isolation, R2/R3 dynamic inspection and untrusted repo execution pose unacceptable host secret and filesystem risks."
contract_manifest:
  schema_version: 2
  status: DRAFT
  entities:
    - SandboxRuntimeProfile
    - ReaExecutionReceipt
  endpoints:
    - "Internal crate API: SandboxRuntimeRunner (seatbelt | bwrap | oci | unavailable)"
  frontend_sdks: []
  ui_components: []
  mutates:
    - "ephemeral session scratch directories only (zero host home mutation)"
  provides:
    - "cowok:os-container-sandbox-r2-r3"
  consumes:
    - "cowok:4-gate-capability-enforcer"
    - "cowok:rea-firewall-ssrf"
links_to:
  - "[@epic:EPIC-19]"
---
# `[@story:STORY-19.5]`: OS/Container Ephemeral Sandbox Runtime for Agent Execution & `/rea` Tier `R2`/`R3`

> **Legacy Archive Source:** `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-19/Story-19.5/story.md` (status normalized `planned` -> `draft`).

## 0. Story README — Quick Alignment Summary
- **Mục tiêu:** Xây dựng `SandboxRuntimeRunner` fail-closed cấp OS/container (macOS Seatbelt, Linux `bwrap`, OCI `--network=none --read-only --cap-drop=ALL`) cho tác vụ untrusted và `/rea` Tier `R2`/`R3`.
- **Liên kết đồng bộ:** Tự động đồng bộ với [epic.md](../epic.md) và `[@fr:FR-56]`.

## 1. Context & Problem Statement
Today `cowok-design` provides process hygiene (`PgidProcessSupervisor`: `env_clear`, `0o600` stdin staging, `setpgid`/`kill -pgid`), a `HUMAN_ONLY` restricted `tool_jail` (`RLIMIT_*`, no `.sh`/`.py`/`.js` scripts, max `5s`), and static `rea-bridge` filtering (License/ToS, SSRF, ZIP bomb, secret stripping). It has **no** OS-level kernel/container isolation (`sandbox-exec`, `bwrap`, `seccomp`, or OCI `--network=none --read-only --cap-drop=ALL`) for executing untrusted repos, scripts, or dynamic `/rea` Tier `R2`/`R3` workloads.

## 2. Acceptance Criteria (`AC-01` .. `AC-05`)
- **AC-01 (`Tiered Runtime Capability Matrix — DEC-R3-03`):**
  - `R1` (`OP_READONLY_STATIC`): allowed directly via `rea-bridge` static firewall & sanitizer (zero execution).
  - `R2` (`OP_STATEFUL_SANDBOXED`): requires ephemeral OS sandbox (`sandbox-exec` Seatbelt profile on macOS / `bwrap` namespace jail on Linux) or OCI container, restricting writes strictly to an ephemeral `0o700` scratch dir, read-only workspace mounts, and denying `$HOME` credentials/SSH/OAuth paths.
  - `R3` (`OP_ACTIVE_INSTRUMENTATION` / `BLACKBOX_ARTIFACT`): **strictly** requires OCI ephemeral container with `--network=none --read-only --cap-drop=ALL --pids-limit --memory` AND explicit `HUMAN_ONLY` approval.
- **AC-02 (`Strict Fail-Closed Guard`):** If the required sandbox backend (`sandbox-exec`, `bwrap`, or `docker`/`podman`) is unavailable or fails policy verification, return `SANDBOX_RUNTIME_UNAVAILABLE` immediately — **never** silently fall back to unsandboxed host execution.
- **AC-03 (`Network Egress & Secret Isolation`):** Block outbound network by default (`--network=none` / Seatbelt deny network) for `R2`/`R3` execution; never mount `~/.ssh`, `~/.aws`, `~/.gemini`, `~/.codex`, `~/.claude`, or daemon vault directories inside sandboxed runs.
- **AC-04 (`Resource Limits, Timeout & Guaranteed Cleanup`):** Enforce CPU/memory/PID/FSIZE bounds, hard wall-clock timeout with `-PGID` / container kill, and RAII cleanup of scratch dirs & ephemeral containers on exit, cancel, or panic.
- **AC-05 (`Adversarial Isolation Test Suite`):** Verify attempts inside the sandbox to read a sentinel secret in `$HOME`, write outside the scratch dir, spawn fork bombs, or open network sockets are all kernel-blocked and reaped cleanly.

## 3. Compact Delta Contracts (`REUSE_PTR`)
- **Reused Contracts:** `REUSE_PTR: crates/bot-fleet/src/posix_sandbox.rs`, `crates/rea-bridge/src/firewall.rs`, `crates/plugin-host/`.
- **Target Files (Seed):** `crates/bot-fleet/src/`, `crates/rea-bridge/src/`, adversarial sandbox isolation tests.
