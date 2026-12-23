---
id: "spoke:events-and-queues"
title: "Async Actors, Streaming Events, Leases & Schedulers"
type: "spoke"
hub: "DATA_AND_API.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:events-and-queues]"
summary: "Concurrency primitives, SQLite MPSC write actor, SSE streams, file leases, cron sync, and telemetry outbox"
applies_when: "Working on background jobs, concurrency, cancellation, or real-time updates"
tags: ["events", "actors", "sse", "leases", "cron"]
links_to:
  - "[@hub:DATA]"
---
# Events & Queues (`[@spoke:events-and-queues]`)

- **Single MPSC SQLite Write Actor:** Serializes concurrent writes onto `.cowok-design/cowok-design.sqlite3` (`busy_timeout = 5000ms`).
- **Execution Event Ledger (`execution_events`):** Monotonic per-project `project_seq` driving live SSE updates (`bot_fleet_stream.rs`, `execution_stream.rs`).
- **Worker File Leases (`worker_file_leases`):** Disjoint lease locking preventing parallel agent clobbers during swarm runs.
- **Keyed Parallel Coordinator (`KeyedParallelCoordinator`):** Pre-flush + `60s` TTL lease lock for Slide Copilot edits.
- **Process Supervision (`PgidProcessSupervisor`):** `setpgid` / `kill -pgid` cleanup before releasing `_adapter_permit` on cancel/rewind (`ADR-010`).
- **Out-of-Band Presenter Sync:** `BroadcastChannel` with out-of-band `sessionSecret` + Tauri fallback + inline split fallback.
- **Background Schedulers:** `plugins_cron.rs` (GitHub upstream plugin update checks into staging) and `TelemetryOutbox` (offline-safe zero-PII queue).
