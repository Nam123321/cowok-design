---
id: "spoke:qa-scenarios-index"
title: "QA Scenarios, M1..M5 Certification & Historical Evaluation Index"
type: "spoke"
hub: "QUALITY_AND_RELEASE.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:qa-scenarios-index]"
summary: "Index of M1..M5 simulation cases, Epic-19 anti-Goodhart KPIs, and preserved legacy evaluation reports"
applies_when: "Planning QA runs, user simulation, or Epic certification"
tags: ["qa", "simulate-user", "certification", "m1-m5"]
links_to:
  - "[@hub:QUALITY]"
---
# QA Scenarios Index (`[@spoke:qa-scenarios-index]`)

- **25-Case `/simulate-user` Suite (`UC-01..UC-25`):** Covers `M1..M5` milestones (`>= 22/25` Pass, 0 Blocked, 0 Gap; `tests/e2e/story-13.1.spec.ts`).
- **Preserved Legacy Evaluations:** `_iwish-output/epic-evaluations/` (`Epic-01..17` evaluation reports & party-mode transcripts) and `_iwish-output/unknowns/reports/`.
- **Active `EPIC-19` Verification Targets (`STORY-19.1..19.5`):**
  - SSRF loopback/private-IP/redirect/prohibited-port blocking (`ssrf_blocked_bypass_count = 0`, `idpi_unwrapped_bytes = 0`).
  - Parallel read-only tool calls (`<= 4`/round, `unsafe_parallel_write_count = 0`).
  - Zero silent permission-denial crashes (`dangerously_skip_permissions_usage = 0`).
  - Real `agy` 1.6.1 `provider_actual` coverage (`100%` successful turns, `fabricated_usage_count = 0`).
  - Fail-closed OS/container sandbox (`fail_open_without_sandbox_count = 0`).
