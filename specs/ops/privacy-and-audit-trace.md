---
id: "spoke:privacy-and-audit-trace"
title: "Privacy, Zero-PII Telemetry & Airgap Guarantees"
type: "spoke"
hub: "SECURITY_AND_OPS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:privacy-and-audit-trace]"
summary: "Client-side Zero-PII scrubbing, k>=5 analytics suppression, COWOK_TELEMETRY=0, and COWOK_AIRGAPPED=1 locks"
applies_when: "Working on telemetry, support diagnostics, analytics, or offline/airgap modes"
tags: ["privacy", "pii", "telemetry", "airgap", "k-anonymity"]
links_to:
  - "[@hub:SECURITY]"
---
# Privacy & Audit Trace (`[@spoke:privacy-and-audit-trace]`)

- **Client-Side Zero-PII Scrubber (`telemetry_pii.rs`):** Strips paths, secrets, emails, tokens, and PII before queuing into `TelemetryOutbox` or attaching to in-app non-tech support tickets.
- **User Opt-Out & Airgap Flags:** `COWOK_TELEMETRY=0` disables telemetry; `COWOK_AIRGAPPED=1` blocks outbound calls (Canva Connect Push, online captioning, external fetches).
- **Plane 2 `k >= 5` Suppression:** `cloud_admin_analytics.rs` suppresses `dau/wau/mau` and `H24` differencing buckets with `< 5` distinct users (`ADR-010`).
- **Audit Trails:** Immutable `AdminAuditLog` (Plane 2), `DecisionAuditLog` (Decision Cascade), `McpExternalActivityLog` (external MCP calls), and `execution_events` (monotonic `project_seq`).
