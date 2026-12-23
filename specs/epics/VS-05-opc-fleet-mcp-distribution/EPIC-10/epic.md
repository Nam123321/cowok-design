---
id: "EPIC-10"
type: "epic"
title: "cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament"
value_stream: "VS-05"
status: "completed"
task_status: "completed"
summary: "Completed maturity baseline epic (VS-05) covering FR-24, FR-25, FR-26, FR-27, FR-39"
applies_when: "Inspecting completed baseline contracts provided by EPIC-10"
tags: ["epic", "EPIC-10", "baseline", "completed"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "b69f1e1d6ad2"
  confirmed_at: "2026-12-22"
  role_summary: "cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament"
  business_why: "Maturity baseline anchor verified in codebase and _iwish-output/3. Development/sprint-status.yaml."
  stories_overview: []
provides: ["cowok-orchestrator", "advisor-meta-agent", "cmp-07-tournament"]
consumes: ["[@epic:EPIC-08]", "[@epic:EPIC-09]"]
owns_anchors: ["[@entity:WorkerFileLease]", "[@entity:FleetJuryVerdict]", "[@entity:TournamentRun]", "[@entity:TournamentVariant]"]
mutates_anchors: []
consumes_anchors: ["[@epic:EPIC-08]", "[@epic:EPIC-09]"]
fr_refs: ["FR-24", "FR-25", "FR-26", "FR-27", "FR-39"]
legacy_archive_path: "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-10"
links_to:
  - "[@hub:ROADMAP]"
  - "[@hub:PRODUCT]"
---
# `[@epic:EPIC-10]`: cowok Master Orchestrator, File Leases, Builder!=Scorer & CMP-07 Tournament

> **Status:** `completed` (Maturity Baseline — `G-NO-WIPE` archive preserved at `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-10`)

## 0. Epic README & Archived Story Ledger
- **FR Coverage:** `[@fr:FR-24]`, `[@fr:FR-25]`, `[@fr:FR-26]`, `[@fr:FR-27]`, `[@fr:FR-39]`
- **Provides:** `cowok-orchestrator`, `advisor-meta-agent`, `cmp-07-tournament`
- **Consumes:** `[@epic:EPIC-08]`, `[@epic:EPIC-09]`

| Story ID | Title | Legacy Status (Normalized) |
| :--- | :--- | :---: |
| `Story 10.1` | `cowok` Master Orchestrator, `3-Lane Router`, Single MPSC SQLite Write Actor & `$UIUX_LIVE_SPEC` `<50ms` Hot-Apply | `completed` |
| `Story 10.2` | Parallel Swarm Dispatch, Disjoint `V17 worker_file_leases`, `429` Semaphore Clamp & Independent `Builder != Scorer` QC (`E1..E4 >= 95%`) | `completed` |
| `Story 10.3` | Anti-Slop Design Tournament (`CMP-07`, 4 Trục Trực giao `<=15s`, AST Distance `<=0.78`, Position-Swapped `RubricShield`), Cross-Variant Borrow & `advisor` 6-Step Loop | `completed` |
