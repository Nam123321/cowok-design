---
id: "EPIC-01"
type: "epic"
title: "Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry"
value_stream: "VS-01"
status: "completed"
task_status: "completed"
summary: "Completed maturity baseline epic (VS-01) covering FR-01, FR-11, FR-12"
applies_when: "Inspecting completed baseline contracts provided by EPIC-01"
tags: ["epic", "EPIC-01", "baseline", "completed"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "49e4ed5c3aa9"
  confirmed_at: "2026-12-22"
  role_summary: "Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry"
  business_why: "Maturity baseline anchor verified in codebase and _iwish-output/3. Development/sprint-status.yaml."
  stories_overview: []
provides: ["domain-contracts", "sqlite-wal-registry", "harness-daemon-core"]
consumes: []
owns_anchors: ["[@entity:Project]", "[@entity:ProjectSpec]", "[@entity:SpecRevision]"]
mutates_anchors: []
consumes_anchors: []
fr_refs: ["FR-01", "FR-11", "FR-12"]
legacy_archive_path: "_iwish-output/3. Development/1. Epic & Story/VS-01. Rust Core Harness, 9-Spec Registry & Project Constraint Engine/Epic-01"
links_to:
  - "[@hub:ROADMAP]"
  - "[@hub:PRODUCT]"
---
# `[@epic:EPIC-01]`: Cargo Workspace, Domain Contracts (ts-rs) & SQLite WAL Registry

> **Status:** `completed` (Maturity Baseline — `G-NO-WIPE` archive preserved at `_iwish-output/3. Development/1. Epic & Story/VS-01. Rust Core Harness, 9-Spec Registry & Project Constraint Engine/Epic-01`)

## 0. Epic README & Archived Story Ledger
- **FR Coverage:** `[@fr:FR-01]`, `[@fr:FR-11]`, `[@fr:FR-12]`
- **Provides:** `domain-contracts`, `sqlite-wal-registry`, `harness-daemon-core`
- **Consumes:** None (in-degree 0 anchor)

| Story ID | Title | Legacy Status (Normalized) |
| :--- | :--- | :---: |
| `Story 01.1` | Khởi tạo Hybrid Monorepo (11 Rust Crates + pnpm) & crates/domain Type Sync | `completed` |
| `Story 01.2` | Xây dựng crates/spec-registry với rusqlite SQLite WAL (16 Bảng) & 2-Way File Sync | `completed` |
| `Story 01.3` | Xây dựng crates/harness-daemon (Axum + Tokio) & 9-Spec Synthesis Pipeline | `completed` |
