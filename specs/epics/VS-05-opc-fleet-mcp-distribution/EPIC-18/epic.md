---
id: "EPIC-18"
type: "epic"
title: "Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability"
value_stream: "VS-05"
status: "completed"
task_status: "completed"
summary: "Completed maturity baseline epic (VS-05) covering FR-47, FR-48"
applies_when: "Inspecting completed baseline contracts provided by EPIC-18"
tags: ["epic", "EPIC-18", "baseline", "completed"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "b4ae1072d5ac"
  confirmed_at: "2026-12-22"
  role_summary: "Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability"
  business_why: "Maturity baseline anchor verified in codebase and _iwish-output/3. Development/sprint-status.yaml."
  stories_overview: []
provides: ["cowok:real-cancel-and-rewind", "cowok:vision-attachment-path-1", "cowok:truthful-harness-telemetry-v2", "session-turns-dag", "fts5-rag-idpi"]
consumes: ["[@epic:EPIC-04]", "[@epic:EPIC-11]", "[@epic:EPIC-17]"]
owns_anchors: ["[@entity:SessionTurn]", "[@entity:SessionCompactionAnchor]", "[@entity:GeminiCacheHandle]", "[@entity:SessionProviderThread]", "[@entity:ProjectInputChunk]", "[@entity:OrchestratorWave]"]
mutates_anchors: ["[@entity:HarnessSessionDiagnostic]"]
consumes_anchors: ["[@epic:EPIC-04]", "[@epic:EPIC-11]", "[@epic:EPIC-17]"]
fr_refs: ["FR-47", "FR-48"]
legacy_archive_path: "_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-18"
links_to:
  - "[@hub:ROADMAP]"
  - "[@hub:PRODUCT]"
---
# `[@epic:EPIC-18]`: Multi-Model Session Continuity Spine, Hybrid KV-Cache & Dual-Tier Observability

> **Status:** `completed` (Maturity Baseline — `G-NO-WIPE` archive preserved at `_iwish-output/3. Development/1. Epic & Story/VS-05. cowok & advisor OPC Execution Fleet, Universal MCP & 4-Channel Distribution/Epic-18`)

## 0. Epic README & Archived Story Ledger
- **FR Coverage:** `[@fr:FR-47]`, `[@fr:FR-48]`
- **Provides:** `cowok:real-cancel-and-rewind`, `cowok:vision-attachment-path-1`, `cowok:truthful-harness-telemetry-v2`, `session-turns-dag`, `fts5-rag-idpi`
- **Consumes:** `[@epic:EPIC-04]`, `[@epic:EPIC-11]`, `[@epic:EPIC-17]`

| Story ID | Title | Legacy Status (Normalized) |
| :--- | :--- | :---: |
| `Story 18.1` | Wave 1 Correctness Spine — Causal Turn Ledger (V55), Cancel & Recall/Rewind, Clickable Quote Tags, Single-Provider Native Multi-Turn, Vision Path 1 & Truthful Telemetry | `completed` |
| `Story 18.2` | Wave 2 — Cross-Model Tool-Call Replay & Switch Adapter, Session/Portal SSOT Isolation, 18 Skill/Tool Parity & Canvas 4-State | `completed` |
| `Story 18.3` | Wave 3 — Auth-Safe BYOS CLI Threading & Linear-Ancestor Delta-Bridge, Tenant FTS5 RAG, IDPI Framing & Zone-1 Hygiene | `completed` |
| `Story 18.4` | Wave 4 — Dual-Tier Anti-Goodhart Observability UI (Tenant Advanced & Plane 2), Strangler Pipeline Unification & Live Multi-Model Eval Suite | `completed` |
