---
id: "EPIC-11"
type: "epic"
title: "POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway"
value_stream: "VS-05"
status: "completed"
task_status: "completed"
summary: "Completed maturity baseline epic (VS-05) covering FR-28, FR-29"
applies_when: "Inspecting completed baseline contracts provided by EPIC-11"
tags: ["epic", "EPIC-11", "baseline", "completed"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "ec0b52e960f1"
  confirmed_at: "2026-12-22"
  role_summary: "POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway"
  business_why: "Maturity baseline anchor verified in codebase and _iwish-output/3. Development/sprint-status.yaml."
  stories_overview: []
provides: ["cowok:byok-dns-pinned-ssrf", "universal-open-mcp-gateway", "posix-byos-sandbox"]
consumes: ["[@epic:EPIC-10]"]
owns_anchors: ["[@entity:McpServer]", "[@entity:McpToolPolicy]", "[@entity:McpExternalActivityLog]", "[@entity:ByosAccount]"]
mutates_anchors: []
consumes_anchors: ["[@epic:EPIC-10]"]
fr_refs: ["FR-28", "FR-29"]
legacy_archive_path: "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-11"
links_to:
  - "[@hub:ROADMAP]"
  - "[@hub:PRODUCT]"
---
# `[@epic:EPIC-11]`: POSIX BYOS/BYOK Runner (0600 FD + -PGID) & Universal Open MCP Gateway

> **Status:** `completed` (Maturity Baseline — `G-NO-WIPE` archive preserved at `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-11`)

## 0. Epic README & Archived Story Ledger
- **FR Coverage:** `[@fr:FR-28]`, `[@fr:FR-29]`
- **Provides:** `cowok:byok-dns-pinned-ssrf`, `universal-open-mcp-gateway`, `posix-byos-sandbox`
- **Consumes:** `[@epic:EPIC-10]`

| Story ID | Title | Legacy Status (Normalized) |
| :--- | :--- | :---: |
| `Story 11.1` | POSIX BYOS CLI Sandbox (0600 FD + -PGID), Unified BYOK Gateway (`crates/bot-fleet`) & Post-Execution Normalizer | `completed` |
| `Story 11.2` | Compiler-Grade Bidirectional Open MCP Server, 1-Click Host Installer UI & Run-Scoped Tool Bundles | `completed` |
| `Story 11.3` | [DEPRECATED -> Story 11.2] Compiler-Grade Bidirectional Open MCP Server & 1-Click Host Installer UI | `superseded` |
