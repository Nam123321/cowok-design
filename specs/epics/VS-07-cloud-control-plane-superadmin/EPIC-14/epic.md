---
id: "EPIC-14"
type: "epic"
title: "Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal"
value_stream: "VS-07"
status: "completed"
task_status: "completed"
summary: "Completed maturity baseline epic (VS-07) covering FR-37, FR-38"
applies_when: "Inspecting completed baseline contracts provided by EPIC-14"
tags: ["epic", "EPIC-14", "baseline", "completed"]
readme:
  readme_status: "USER_CONFIRMED"
  readme_hash: "941e57f9fe2e"
  confirmed_at: "2026-12-22"
  role_summary: "Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal"
  business_why: "Maturity baseline anchor verified in codebase and _iwish-output/3. Development/sprint-status.yaml."
  stories_overview: []
provides: ["superadmin-portal", "telemetry-outbox", "ed25519-canary-ops"]
consumes: ["[@epic:EPIC-11]", "[@epic:EPIC-12]"]
owns_anchors: ["[@entity:CloudSupportTicket]", "[@entity:CloudFeatureCluster]", "[@entity:CloudTelemetryEvent]", "[@entity:CloudReleaseRollout]", "[@entity:TelemetryOutbox]", "[@entity:LocalSupportTicket]"]
mutates_anchors: []
consumes_anchors: ["[@epic:EPIC-11]", "[@epic:EPIC-12]"]
fr_refs: ["FR-37", "FR-38"]
legacy_archive_path: "_iwish-output/3. Development/1. Epic & Story/VS-07. Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal/Epic-14"
links_to:
  - "[@hub:ROADMAP]"
  - "[@hub:PRODUCT]"
---
# `[@epic:EPIC-14]`: Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal

> **Status:** `completed` (Maturity Baseline — `G-NO-WIPE` archive preserved at `_iwish-output/3. Development/1. Epic & Story/VS-07. Cloud Control Plane, Non-Tech Support Desk & SuperAdmin Portal/Epic-14`)

## 0. Epic README & Archived Story Ledger
- **FR Coverage:** `[@fr:FR-37]`, `[@fr:FR-38]`
- **Provides:** `superadmin-portal`, `telemetry-outbox`, `ed25519-canary-ops`
- **Consumes:** `[@epic:EPIC-11]`, `[@epic:EPIC-12]`

| Story ID | Title | Legacy Status (Normalized) |
| :--- | :--- | :---: |
| `Story 14.1` | Client Edge — In-App Non-Tech Support/Request Drawer (No-GitHub), Zero-PII Diagnostic Scrubber & Multi-Channel Telemetry Outbox | `completed` |
| `Story 14.2` | Cloud Ingestion API & SuperAdmin Portal MVP — OIDC/MFA/RBAC, 2-Way Non-Tech Helpdesk, Feature Request Clustering, Activation Funnel & Crash Center | `completed` |
| `Story 14.3` | 4-Channel Distribution Ops — Canary Rollout, Ed25519 Signed Updater & Skill Quarantine Advisory, Offline Licenses & Cowok.ai Federation | `completed` |
