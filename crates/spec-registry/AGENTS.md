# crates/spec-registry — Scoped Operating Rules

Lazy-loaded rules for agents modifying SQLite storage, migrations, connection pooling, or telemetry persistence.

1. **Zero Runtime DDL (`R-SQLITE-NO-RUNTIME-DDL` / `ADR-091`):**
   - Never add `CREATE TABLE`, `CREATE VIRTUAL TABLE`, or `ALTER TABLE` inside `crates/*/src/**/*.rs`.
   - Author all schema changes in `migrations/V<N>__<slug>.sql`, register in `src/pool.rs`, and mirror in `prisma/schema.prisma` (enforced by `tests/no_runtime_ddl_guard.rs`).
2. **PRAGMA Connection Pool Hygiene:**
   - Pooled SQLite connections MUST restore `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, and `busy_timeout` before reuse.
   - Use `TransactionBehavior::Immediate` for atomic multi-step mutations.
3. **Tri-State Telemetry (`R-TELEMETRY-TRISTATE-NULL`):**
   - Keep unmeasured CLI/provider cache metrics strictly `Option<f64>` / `None`.
   - Never coerce missing metrics via `.unwrap_or(0.0)` inside KPI rollups or Canary A/B auto-rollback gates.
4. **Bounded Telemetry Store & Retention:**
   - Write high-volume HUD/token telemetry to `.cowok-design/telemetry.sqlite3` (`wal_write_p95 < 25ms`).
   - Enforce BOTH age-window and row-cap retention on every cleanup pass.
5. **Verification:**
   - `cargo test -p spec-registry && npx prisma validate`
