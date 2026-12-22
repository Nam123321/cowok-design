// @story 18.4
// @implements AC-01 (Dedicated Bounded WAL Telemetry Store .cowok-design/telemetry.sqlite3 & /api/v1/harness/* Routes)
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::get,
    Router,
};
use chrono::Utc;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use spec_registry::SqlitePool;
use uuid::Uuid;

use super::support_telemetry::{extract_principal_strict, extract_request_id, json_err, json_ok};
use crate::daemon_auth::{FlowPrincipal, VerifiedLegacyIngress};
use crate::routes::DaemonAppState;

pub const TELEMETRY_DB_REL_PATH: &str = ".cowok-design/telemetry.sqlite3";
pub const MAX_TELEMETRY_ROWS: usize = 50_000;
pub const MAX_RETENTION_DAYS: i64 = 30;
const MS_PER_DAY: i64 = 86_400_000;
const TTL_PRUNE_INTERVAL_MS: i64 = 3_600_000;
const RECENT_WRITE_SAMPLES_CAP: usize = 1024;
const DEFAULT_BUSY_TIMEOUT_MS: i32 = 5000;
const ZONE2_TURN_OVERFLOW_THRESHOLD: i64 = 64;

const ALLOWED_CACHE_MISS_CAUSES: &[&str] = &[
    "model_switch_missing_opaque_blocks",
    "zone2_turn_overflow",
    "compaction_boundary",
    "prefix_drift",
    "recall_rewind_epoch",
    "foreign_adapter_interleave",
];

#[derive(Debug, Clone)]
pub struct TelemetryStoreEventInput {
    pub tenant_id: String,
    pub project_id: String,
    pub session_id: String,
    pub stage_name: String,
    pub entity_kind: String,
    pub entity_id: String,
    pub visibility_bucket: String,
    pub jit_hit_kind: String,
    pub applied_to_output: i64,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub cached_tokens: i64,
    pub latency_ms: i64,
    pub telemetry_source: String,
    pub model_id: Option<String>,
    pub created_at_ms: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct CacheMissEventInput {
    pub tenant_id: String,
    pub project_id: String,
    pub session_id: String,
    pub turn_seq_no: i64,
    pub cause: String,
    pub severity: String,
    pub detail: String,
    pub lost_cached_tokens: i64,
    pub occurred_at_ms: Option<i64>,
}

#[derive(Clone)]
pub struct TelemetryStore {
    workspace_root: PathBuf,
    db_path: PathBuf,
    conn: Arc<Mutex<Connection>>,
    recent_write_us: Arc<Mutex<VecDeque<i64>>>,
    last_ttl_prune_ms: Arc<AtomicI64>,
}

static TELEMETRY_STORE_CACHE: OnceLock<Mutex<HashMap<PathBuf, TelemetryStore>>> = OnceLock::new();

#[cfg(unix)]
fn enforce_unix_mode(path: &Path, mode: u32) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Failed to stat {}: {e}", path.display()))?;
    if meta.file_type().is_symlink() {
        return Err(format!(
            "SYMLINK_REJECTED: {} must not be a symlink",
            path.display()
        ));
    }
    let mut perms = meta.permissions();
    perms.set_mode(mode);
    fs::set_permissions(path, perms)
        .map_err(|e| format!("Failed to set mode {mode:o} on {}: {e}", path.display()))
}

#[cfg(not(unix))]
fn enforce_unix_mode(_path: &Path, _mode: u32) -> Result<(), String> {
    Ok(())
}

fn verify_no_symlink_file(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "O_NOFOLLOW_SYMLINK_REJECTED: {} is a symlink",
                    path.display()
                ));
            }
            if !meta.file_type().is_file() {
                return Err(format!(
                    "INVALID_TELEMETRY_STORE: {} is not a regular file",
                    path.display()
                ));
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("Failed to stat {}: {err}", path.display())),
    }
}

fn verify_no_symlink_sidecars(db_path: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm"] {
        let sidecar = PathBuf::from(format!("{}{}", db_path.display(), suffix));
        verify_no_symlink_file(&sidecar)?;
    }
    Ok(())
}

fn harden_telemetry_db_files(db_path: &Path) -> Result<(), String> {
    enforce_unix_mode(db_path, 0o600)?;
    for suffix in ["-wal", "-shm"] {
        let sidecar = PathBuf::from(format!("{}{}", db_path.display(), suffix));
        if let Ok(meta) = fs::symlink_metadata(&sidecar) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "O_NOFOLLOW_SYMLINK_REJECTED: {} is a symlink",
                    sidecar.display()
                ));
            }
            enforce_unix_mode(&sidecar, 0o600)?;
        }
    }
    Ok(())
}

fn open_and_init_telemetry_conn(db_path: &Path) -> Result<Connection, String> {
    let parent_dir = db_path
        .parent()
        .ok_or_else(|| "Telemetry DB path has no parent directory".to_string())?;

    if !parent_dir.exists() {
        fs::create_dir_all(parent_dir)
            .map_err(|e| format!("Failed creating {}: {e}", parent_dir.display()))?;
    }
    let parent_meta = fs::symlink_metadata(parent_dir)
        .map_err(|e| format!("Failed stating {}: {e}", parent_dir.display()))?;
    if parent_meta.file_type().is_symlink() || !parent_meta.file_type().is_dir() {
        return Err(format!(
            "O_NOFOLLOW_SYMLINK_REJECTED: {} must be a real directory",
            parent_dir.display()
        ));
    }
    enforce_unix_mode(parent_dir, 0o700)?;

    verify_no_symlink_file(db_path)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .mode(0o600)
            .open(db_path)
            .map_err(|e| format!("O_NOFOLLOW open failed for {}: {e}", db_path.display()))?;
    }

    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_CREATE
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(db_path, flags)
        .map_err(|e| format!("Failed opening telemetry SQLite {}: {e}", db_path.display()))?;
    conn.execute_batch(&format!(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA busy_timeout = {DEFAULT_BUSY_TIMEOUT_MS};
         PRAGMA foreign_keys = ON;"
    ))
    .map_err(|e| format!("Failed configuring telemetry WAL pragmas: {e}"))?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS harness_telemetry_events (
            id TEXT PRIMARY KEY NOT NULL,
            tenant_id TEXT NOT NULL,
            project_id TEXT NOT NULL DEFAULT '__global__',
            session_id TEXT NOT NULL,
            stage_name TEXT NOT NULL,
            entity_kind TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            visibility_bucket TEXT NOT NULL,
            jit_hit_kind TEXT NOT NULL,
            applied_to_output INTEGER NOT NULL DEFAULT 0,
            tokens_in INTEGER NOT NULL DEFAULT 0,
            tokens_out INTEGER NOT NULL DEFAULT 0,
            cached_tokens INTEGER NOT NULL DEFAULT 0,
            latency_ms INTEGER NOT NULL DEFAULT 0,
            wal_write_us INTEGER NOT NULL DEFAULT 0,
            telemetry_source TEXT NOT NULL DEFAULT 'unmeasured_cli',
            model_id TEXT,
            created_at_ms BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tel_events_tenant_session_ts
            ON harness_telemetry_events(tenant_id, session_id, created_at_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_tel_events_created_at
            ON harness_telemetry_events(created_at_ms ASC);

        CREATE TABLE IF NOT EXISTS harness_cache_miss_events (
            id TEXT PRIMARY KEY NOT NULL,
            tenant_id TEXT NOT NULL,
            project_id TEXT NOT NULL DEFAULT '__global__',
            session_id TEXT NOT NULL,
            turn_seq_no INTEGER NOT NULL DEFAULT 0,
            cause TEXT NOT NULL,
            severity TEXT NOT NULL CHECK (severity IN ('high', 'medium', 'low')),
            detail TEXT NOT NULL,
            lost_cached_tokens INTEGER NOT NULL DEFAULT 0,
            occurred_at_ms BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cache_miss_tenant_session
            ON harness_cache_miss_events(tenant_id, session_id, occurred_at_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_cache_miss_occurred
            ON harness_cache_miss_events(occurred_at_ms ASC);",
    )
    .map_err(|e| format!("Failed initializing telemetry schema: {e}"))?;

    harden_telemetry_db_files(db_path)?;
    Ok(conn)
}

fn round_2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn round_4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}

fn round_6(v: f64) -> f64 {
    (v * 1_000_000.0).round() / 1_000_000.0
}

fn compute_p95_us_from_samples(samples: &[i64]) -> i64 {
    if samples.is_empty() {
        return 0;
    }
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    let idx = (sorted.len() * 95)
        .div_ceil(100)
        .saturating_sub(1)
        .min(sorted.len() - 1);
    sorted[idx].max(0)
}

fn prune_tx_with_limits(
    tx: &rusqlite::Transaction<'_>,
    max_rows: usize,
    max_retention_days: i64,
    now_ms: i64,
) -> Result<usize, rusqlite::Error> {
    let mut deleted = 0usize;
    let cutoff_ms = now_ms.saturating_sub(max_retention_days.max(1).saturating_mul(MS_PER_DAY));
    deleted += tx.execute(
        "DELETE FROM harness_telemetry_events WHERE created_at_ms < ?1",
        params![cutoff_ms],
    )?;
    deleted += tx.execute(
        "DELETE FROM harness_cache_miss_events WHERE occurred_at_ms < ?1",
        params![cutoff_ms],
    )?;

    let tel_count: i64 =
        tx.query_row("SELECT COUNT(*) FROM harness_telemetry_events", [], |r| {
            r.get(0)
        })?;
    if tel_count > max_rows as i64 {
        deleted += tx.execute(
            "DELETE FROM harness_telemetry_events
             WHERE rowid IN (
                 SELECT rowid FROM harness_telemetry_events
                 ORDER BY created_at_ms DESC, rowid DESC
                 LIMIT -1 OFFSET ?1
             )",
            params![max_rows as i64],
        )?;
    }

    let miss_count: i64 =
        tx.query_row("SELECT COUNT(*) FROM harness_cache_miss_events", [], |r| {
            r.get(0)
        })?;
    if miss_count > max_rows as i64 {
        deleted += tx.execute(
            "DELETE FROM harness_cache_miss_events
             WHERE rowid IN (
                 SELECT rowid FROM harness_cache_miss_events
                 ORDER BY occurred_at_ms DESC, rowid DESC
                 LIMIT -1 OFFSET ?1
             )",
            params![max_rows as i64],
        )?;
    }
    Ok(deleted)
}

impl TelemetryStore {
    /// Opens (or retrieves cached) dedicated bounded WAL `.cowok-design/telemetry.sqlite3` store.
    pub fn open(workspace_root: &Path) -> Result<Self, String> {
        let db_path = workspace_root.join(TELEMETRY_DB_REL_PATH);
        let parent_dir = db_path
            .parent()
            .ok_or_else(|| "Invalid workspace_root for telemetry store".to_string())?;
        if let Ok(meta) = fs::symlink_metadata(parent_dir) {
            if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                return Err(format!(
                    "O_NOFOLLOW_SYMLINK_REJECTED: {} must not be a symlink",
                    parent_dir.display()
                ));
            }
        }
        verify_no_symlink_file(&db_path)?;
        verify_no_symlink_sidecars(&db_path)?;

        let cache_key = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let cache = TELEMETRY_STORE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        {
            let mut guard = cache
                .lock()
                .map_err(|_| "Telemetry store cache lock poisoned".to_string())?;
            if let Some(existing) = guard.get(&cache_key).cloned() {
                if let Some(existing_parent) = existing.db_path.parent() {
                    if let Ok(meta) = fs::symlink_metadata(existing_parent) {
                        if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                            guard.remove(&cache_key);
                            return Err(format!(
                                "O_NOFOLLOW_SYMLINK_REJECTED: {} must not be a symlink",
                                existing_parent.display()
                            ));
                        }
                    }
                }
                if let Err(err) = verify_no_symlink_file(&existing.db_path)
                    .and_then(|_| verify_no_symlink_sidecars(&existing.db_path))
                {
                    guard.remove(&cache_key);
                    return Err(err);
                }
                if existing.db_path.exists() {
                    return Ok(existing);
                }
                guard.remove(&cache_key);
            }
        }

        let conn = open_and_init_telemetry_conn(&db_path)?;
        let store = Self {
            workspace_root: workspace_root.to_path_buf(),
            db_path,
            conn: Arc::new(Mutex::new(conn)),
            recent_write_us: Arc::new(Mutex::new(VecDeque::with_capacity(
                RECENT_WRITE_SAMPLES_CAP,
            ))),
            last_ttl_prune_ms: Arc::new(AtomicI64::new(0)),
        };
        let mut guard = cache
            .lock()
            .map_err(|_| "Telemetry store cache lock poisoned".to_string())?;
        guard.insert(cache_key, store.clone());
        Ok(store)
    }

    /// Overrides the periodic 30-day TTL prune watermark (primarily for deterministic testing).
    pub fn set_last_ttl_prune_ms(&self, ts_ms: i64) {
        self.last_ttl_prune_ms.store(ts_ms, Ordering::Relaxed);
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn workspace_root(&self) -> &Path {
        &self.workspace_root
    }

    /// Records a telemetry event into `.cowok-design/telemetry.sqlite3`, auto-pruning when
    /// total rows exceed `MAX_TELEMETRY_ROWS`, and returns measured WAL write duration in microseconds.
    pub fn record_event(&self, input: &TelemetryStoreEventInput) -> Result<i64, String> {
        self.record_event_with_max_rows(input, MAX_TELEMETRY_ROWS)
    }

    pub fn record_event_with_max_rows(
        &self,
        input: &TelemetryStoreEventInput,
        max_rows: usize,
    ) -> Result<i64, String> {
        let now_ms = input
            .created_at_ms
            .unwrap_or_else(|| Utc::now().timestamp_millis());
        let id = Uuid::new_v4().to_string();
        let pid = if input.project_id.trim().is_empty() {
            "__global__".to_string()
        } else {
            input.project_id.trim().to_string()
        };
        let prev_p95_us = self.wal_write_p95_us();
        let started = Instant::now();
        {
            let mut conn = self
                .conn
                .lock()
                .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| format!("telemetry begin immediate: {e}"))?;
            tx.execute(
                "INSERT INTO harness_telemetry_events (
                    id, tenant_id, project_id, session_id, stage_name,
                    entity_kind, entity_id, visibility_bucket, jit_hit_kind,
                    applied_to_output, tokens_in, tokens_out, cached_tokens,
                    latency_ms, wal_write_us, telemetry_source, model_id, created_at_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
                params![
                    id,
                    input.tenant_id,
                    pid,
                    input.session_id,
                    input.stage_name,
                    input.entity_kind,
                    input.entity_id,
                    input.visibility_bucket,
                    input.jit_hit_kind,
                    input.applied_to_output,
                    input.tokens_in.max(0),
                    input.tokens_out.max(0),
                    input.cached_tokens.max(0),
                    input.latency_ms.max(0),
                    prev_p95_us,
                    input.telemetry_source,
                    input.model_id,
                    now_ms,
                ],
            )
            .map_err(|e| format!("telemetry insert event: {e}"))?;

            let count: i64 = tx
                .query_row("SELECT COUNT(*) FROM harness_telemetry_events", [], |r| {
                    r.get(0)
                })
                .map_err(|e| format!("telemetry count: {e}"))?;
            let wall_now_ms = Utc::now().timestamp_millis().max(now_ms);
            let last_prune = self.last_ttl_prune_ms.load(Ordering::Relaxed);
            let ttl_due =
                last_prune == 0 || wall_now_ms.saturating_sub(last_prune) >= TTL_PRUNE_INTERVAL_MS;
            if count > max_rows as i64 || ttl_due {
                prune_tx_with_limits(&tx, max_rows, MAX_RETENTION_DAYS, wall_now_ms)
                    .map_err(|e| format!("telemetry auto-prune: {e}"))?;
            }
            tx.commit().map_err(|e| format!("telemetry commit: {e}"))?;
            if count > max_rows as i64 || ttl_due {
                self.last_ttl_prune_ms.store(wall_now_ms, Ordering::Relaxed);
            }
        }
        let elapsed_us = started.elapsed().as_micros().min(i64::MAX as u128) as i64;
        if let Ok(mut buf) = self.recent_write_us.lock() {
            if buf.len() >= RECENT_WRITE_SAMPLES_CAP {
                buf.pop_front();
            }
            buf.push_back(elapsed_us);
        }
        Ok(elapsed_us)
    }

    pub fn record_cache_miss_event(&self, input: &CacheMissEventInput) -> Result<String, String> {
        let now_ms = input
            .occurred_at_ms
            .unwrap_or_else(|| Utc::now().timestamp_millis());
        let id = format!("cmiss_{}", Uuid::new_v4().simple());
        let cause = normalize_cache_miss_cause(&input.cause);
        let severity = normalize_miss_severity(&input.severity);
        let pid = if input.project_id.trim().is_empty() {
            "__global__".to_string()
        } else {
            input.project_id.trim().to_string()
        };
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| format!("cache miss begin immediate: {e}"))?;
        tx.execute(
            "INSERT INTO harness_cache_miss_events (
                id, tenant_id, project_id, session_id, turn_seq_no,
                cause, severity, detail, lost_cached_tokens, occurred_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                id,
                input.tenant_id,
                pid,
                input.session_id,
                input.turn_seq_no.max(0),
                cause,
                severity,
                input.detail,
                input.lost_cached_tokens.max(0),
                now_ms,
            ],
        )
        .map_err(|e| format!("cache miss insert: {e}"))?;
        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM harness_cache_miss_events", [], |r| {
                r.get(0)
            })
            .map_err(|e| format!("cache miss count: {e}"))?;
        let wall_now_ms = Utc::now().timestamp_millis().max(now_ms);
        let last_prune = self.last_ttl_prune_ms.load(Ordering::Relaxed);
        let ttl_due =
            last_prune == 0 || wall_now_ms.saturating_sub(last_prune) >= TTL_PRUNE_INTERVAL_MS;
        if count > MAX_TELEMETRY_ROWS as i64 || ttl_due {
            prune_tx_with_limits(&tx, MAX_TELEMETRY_ROWS, MAX_RETENTION_DAYS, wall_now_ms)
                .map_err(|e| format!("cache miss prune: {e}"))?;
        }
        tx.commit().map_err(|e| format!("cache miss commit: {e}"))?;
        if count > MAX_TELEMETRY_ROWS as i64 || ttl_due {
            self.last_ttl_prune_ms.store(wall_now_ms, Ordering::Relaxed);
        }
        Ok(id)
    }

    pub fn prune_retention(&self) -> Result<usize, String> {
        self.prune_retention_with_limits(
            MAX_TELEMETRY_ROWS,
            MAX_RETENTION_DAYS,
            Utc::now().timestamp_millis(),
        )
    }

    pub fn prune_retention_with_limits(
        &self,
        max_rows: usize,
        max_retention_days: i64,
        now_ms: i64,
    ) -> Result<usize, String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| format!("prune begin immediate: {e}"))?;
        let deleted = prune_tx_with_limits(&tx, max_rows, max_retention_days, now_ms)
            .map_err(|e| format!("prune execute: {e}"))?;
        tx.commit().map_err(|e| format!("prune commit: {e}"))?;
        self.last_ttl_prune_ms.store(now_ms, Ordering::Relaxed);
        Ok(deleted)
    }

    pub fn retention_count(&self) -> Result<usize, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
        let cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM harness_telemetry_events", [], |r| {
                r.get(0)
            })
            .map_err(|e| format!("retention count: {e}"))?;
        Ok(cnt.max(0) as usize)
    }

    pub fn wal_write_p95_us(&self) -> i64 {
        if let Ok(buf) = self.recent_write_us.lock() {
            if !buf.is_empty() {
                let samples: Vec<i64> = buf.iter().copied().collect();
                return compute_p95_us_from_samples(&samples);
            }
        }
        if let Ok(conn) = self.conn.lock() {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT wal_write_us FROM harness_telemetry_events
                 WHERE wal_write_us > 0
                 ORDER BY created_at_ms DESC LIMIT 256",
            ) {
                if let Ok(rows) = stmt.query_map([], |r| r.get::<_, i64>(0)) {
                    let samples: Vec<i64> = rows.flatten().collect();
                    return compute_p95_us_from_samples(&samples);
                }
            }
        }
        0
    }

    pub fn query_session_model_breakdown(
        &self,
        tenant_id: &str,
        session_id: &str,
        fallback_provider: &str,
    ) -> Result<Vec<SessionModelBreakdownRowDto>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT COALESCE(NULLIF(TRIM(model_id), ''), 'unknown'),
                        COALESCE(NULLIF(TRIM(telemetry_source), ''), 'unmeasured_cli'),
                        SUM(CASE WHEN tokens_in > 0 OR tokens_out > 0 THEN 1 ELSE 0 END),
                        COUNT(DISTINCT created_at_ms / 1000),
                        COALESCE(SUM(MAX(tokens_in, 0)), 0),
                        COALESCE(SUM(MAX(tokens_out, 0)), 0),
                        COALESCE(SUM(MAX(cached_tokens, 0)), 0),
                        COALESCE(AVG(CASE WHEN tokens_in > 0 OR tokens_out > 0 THEN MAX(latency_ms, 0) END), AVG(MAX(latency_ms, 0)), 0.0)
                 FROM harness_telemetry_events
                 WHERE tenant_id = ?1 AND session_id = ?2
                 GROUP BY 1, 2
                 ORDER BY 5 DESC, 1 ASC",
            )
            .map_err(|e| format!("telemetry breakdown prepare: {e}"))?;
        let rows = stmt
            .query_map(params![tenant_id, session_id], |r| {
                let model_id: String = r.get(0)?;
                let source: String = r.get(1)?;
                let token_turns: i64 = r.get(2)?;
                let bucket_turns: i64 = r.get(3)?;
                let turns = if token_turns > 0 {
                    token_turns
                } else {
                    bucket_turns
                };
                let t_in: i64 = r.get(4)?;
                let t_out: i64 = r.get(5)?;
                let t_cached_raw: i64 = r.get(6)?;
                let avg_lat: f64 = r.get(7)?;
                Ok((model_id, source, turns, t_in, t_out, t_cached_raw, avg_lat))
            })
            .map_err(|e| format!("telemetry breakdown query: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("telemetry breakdown row decode: {e}"))?;
        Ok(rows
            .into_iter()
            .map(
                |(model_id, raw_src, turns, t_in, t_out, t_cached_raw, avg_lat)| {
                    let clamped_in = t_in.max(0);
                    let clamped_out = t_out.max(0);
                    let clamped_cached = t_cached_raw.max(0).min(clamped_in);
                    let norm_src = match raw_src.as_str() {
                        "provider_actual" | "estimated" | "mixed" => raw_src,
                        _ => "unmeasured_cli".to_string(),
                    };
                    let ratio = (norm_src == "provider_actual" && clamped_in > 0).then(|| {
                        round_4((clamped_cached as f64 / clamped_in as f64).clamp(0.0, 1.0))
                    });
                    let total = clamped_in.saturating_add(clamped_out);
                    let ex_cache = clamped_in
                        .saturating_sub(clamped_cached)
                        .saturating_add(clamped_out);
                    SessionModelBreakdownRowDto {
                        provider_kind: fallback_provider.to_string(),
                        model_id,
                        telemetry_source: norm_src,
                        turns: turns.max(0),
                        tokens_in: clamped_in,
                        tokens_out: clamped_out,
                        cached_tokens: clamped_cached,
                        total_tokens: total,
                        total_tokens_ex_cache: ex_cache,
                        cache_hit_ratio: ratio,
                        avg_latency_ms: round_2(avg_lat.max(0.0)),
                    }
                },
            )
            .collect())
    }

    pub fn wal_write_p95_ms(&self) -> f64 {
        round_4(self.wal_write_p95_us() as f64 / 1000.0)
    }

    pub fn query_cache_miss_events(
        &self,
        tenant_id: &str,
        session_id: &str,
    ) -> Result<Vec<CacheMissEventDto>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Telemetry SQLite connection lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, turn_seq_no, cause, severity, detail, lost_cached_tokens, occurred_at_ms
                 FROM harness_cache_miss_events
                 WHERE tenant_id = ?1 AND session_id = ?2
                 ORDER BY occurred_at_ms DESC, turn_seq_no DESC
                 LIMIT 200",
            )
            .map_err(|e| format!("prepare cache miss query: {e}"))?;
        let rows = stmt
            .query_map(params![tenant_id, session_id], |r| {
                Ok(CacheMissEventDto {
                    id: r.get(0)?,
                    turn_seq_no: r.get(1)?,
                    cause: normalize_cache_miss_cause(&r.get::<_, String>(2)?).to_string(),
                    severity: normalize_miss_severity(&r.get::<_, String>(3)?).to_string(),
                    detail: r.get(4)?,
                    lost_cached_tokens: r.get(5)?,
                    occurred_at_ms: r.get(6)?,
                })
            })
            .map_err(|e| format!("query cache miss events: {e}"))?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item.map_err(|e| format!("decode cache miss row: {e}"))?);
        }
        Ok(out)
    }
}

/// Records a single telemetry event into `<workspace_root>/.cowok-design/telemetry.sqlite3`.
pub fn record_telemetry_event_to_store(
    workspace_root: &Path,
    input: &TelemetryStoreEventInput,
) -> Result<i64, String> {
    let store = TelemetryStore::open(workspace_root)?;
    store.record_event(input)
}

/// Records a concrete cache-miss diagnostic event into `<workspace_root>/.cowok-design/telemetry.sqlite3`.
pub fn record_cache_miss_event_to_store(
    workspace_root: &Path,
    input: &CacheMissEventInput,
) -> Result<String, String> {
    let store = TelemetryStore::open(workspace_root)?;
    store.record_cache_miss_event(input)
}

fn normalize_cache_miss_cause(raw: &str) -> &'static str {
    let trimmed = raw.trim();
    for allowed in ALLOWED_CACHE_MISS_CAUSES {
        if *allowed == trimmed {
            return allowed;
        }
    }
    "prefix_drift"
}

fn normalize_miss_severity(raw: &str) -> &'static str {
    match raw.trim() {
        "high" => "high",
        "low" => "low",
        _ => "medium",
    }
}

// ============================================================================
// HTTP DTOs & Handlers for /api/v1/harness/*
// ============================================================================

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionModelBreakdownRowDto {
    pub provider_kind: String,
    pub model_id: String,
    pub telemetry_source: String,
    pub turns: i64,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub cached_tokens: i64,
    pub total_tokens: i64,
    pub total_tokens_ex_cache: i64,
    pub cache_hit_ratio: Option<f64>,
    pub avg_latency_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDecisionTierRowDto {
    pub tier_used: String,
    pub calls: i64,
    pub avg_latency_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDecisionSummaryDto {
    pub scope: String,
    pub total_calls: i64,
    pub exact_match_count: i64,
    pub fallback_count: i64,
    pub breaker_tripped_count: i64,
    pub avg_latency_ms: f64,
    pub tiers: Vec<SessionDecisionTierRowDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetricsDto {
    pub session_id: String,
    pub project_id: String,
    pub telemetry_schema_version: i64,
    pub telemetry_source: String,
    pub active_branch_epoch: i64,
    pub active_turns: i64,
    pub superseded_turns: i64,
    pub cache_hit_ratio: Option<f64>,
    pub cached_input_tokens: i64,
    pub uncached_input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub total_tokens_ex_cache: i64,
    pub estimated_input_tokens: i64,
    pub estimated_output_tokens: i64,
    pub estimated_cached_tokens: i64,
    pub provider_actual_turns: i64,
    pub unmeasured_cli_turns: i64,
    pub wal_write_p95_ms: f64,
    pub retention_count: usize,
    pub retention_limit: usize,
    pub model_breakdown: Vec<SessionModelBreakdownRowDto>,
    pub decision_summary: Option<SessionDecisionSummaryDto>,
    // Backward-compatible Story 18.1 diagnostics fields
    pub total_turns: i64,
    pub drift_turns: i64,
    pub drift_steps: i64,
    pub groping_count: i64,
    pub recall_count: i64,
    pub stall_breaker_count: i64,
    pub qc_retry_count: i64,
    pub user_correction_turns: i64,
    pub provider_input_tokens: i64,
    pub provider_output_tokens: i64,
    pub provider_cache_read_tokens: i64,
    pub provider_cache_creation_tokens: i64,
    pub cache_hit_ratio_bp: i64,
    pub adapter_kind: String,
    pub model_family: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheMissEventDto {
    pub id: String,
    pub turn_seq_no: i64,
    pub cause: String,
    pub severity: String,
    pub detail: String,
    pub lost_cached_tokens: i64,
    pub occurred_at_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheMissInspectorDto {
    pub session_id: String,
    pub total_miss_events: usize,
    pub events: Vec<CacheMissEventDto>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinopsCounterfactualQuery {
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinopsCounterfactualDto {
    pub session_id: Option<String>,
    pub provider_actual_turns: i64,
    pub unmeasured_cli_turns_excluded: i64,
    pub actual_billed_input_usd: f64,
    pub uncached_baseline_input_usd: f64,
    pub estimated_savings_usd: f64,
    pub cost_reduction_pct: f64,
    pub cached_input_tokens: i64,
    pub uncached_input_tokens: i64,
    pub source_note: String,
}

fn verify_session_owned_by_tenant(
    conn: &rusqlite::Connection,
    session_id: &str,
    tenant_id: &str,
) -> Result<(String, i64), (StatusCode, &'static str, String)> {
    conn.query_row(
        "SELECT project_id, active_branch_epoch FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
        params![session_id, tenant_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
    .ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            "SESSION_NOT_FOUND",
            "Chat session not found for caller tenant".to_string(),
        )
    })
}

fn query_decision_summary(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
) -> Result<Option<SessionDecisionSummaryDto>, (StatusCode, &'static str, String)> {
    let mut stmt = conn
        .prepare(
            "SELECT tier_used,
                    COUNT(*),
                    COALESCE(SUM(CASE WHEN confidence_kind = 'ExactMatch' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN confidence_kind LIKE '%Fallback%' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN breaker_tripped != 0 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(MAX(latency_ms, 0)), 0)
             FROM decision_audit_log
             WHERE tenant_id = ?1 AND project_id = ?2
             GROUP BY tier_used
             ORDER BY 2 DESC, 1 ASC",
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let tier_rows = stmt
        .query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    if tier_rows.is_empty() {
        return Ok(None);
    }
    let mut total_calls = 0i64;
    let mut exact_match_count = 0i64;
    let mut fallback_count = 0i64;
    let mut breaker_tripped_count = 0i64;
    let mut latency_sum = 0i64;
    let mut tiers = Vec::with_capacity(tier_rows.len());
    for (tier_used, calls, exact, fallback, breaker, lat_sum) in tier_rows {
        let c = calls.max(0);
        total_calls += c;
        exact_match_count += exact.max(0);
        fallback_count += fallback.max(0);
        breaker_tripped_count += breaker.max(0);
        latency_sum += lat_sum.max(0);
        tiers.push(SessionDecisionTierRowDto {
            tier_used,
            calls: c,
            avg_latency_ms: if c > 0 {
                round_2(lat_sum.max(0) as f64 / c as f64)
            } else {
                0.0
            },
        });
    }
    Ok(Some(SessionDecisionSummaryDto {
        scope: "project".to_string(),
        total_calls,
        exact_match_count,
        fallback_count,
        breaker_tripped_count,
        avg_latency_ms: if total_calls > 0 {
            round_2(latency_sum as f64 / total_calls as f64)
        } else {
            0.0
        },
        tiers,
    }))
}

fn query_fallback_plugin_usage_breakdown(
    conn: &Connection,
    tenant_id: &str,
    session_id: &str,
    adapter_kind: &str,
    model_family: &str,
    telemetry_source: &str,
) -> Result<Option<SessionModelBreakdownRowDto>, (StatusCode, &'static str, String)> {
    let row: (i64, i64, i64, i64, f64) = conn
        .query_row(
            "SELECT COUNT(DISTINCT created_at),
                    COALESCE(SUM(MAX(tokens_in, 0)), 0),
                    COALESCE(SUM(MAX(tokens_out, 0)), 0),
                    COALESCE(SUM(MAX(cached_tokens, 0)), 0),
                    COALESCE(AVG(MAX(latency_ms, 0)), 0.0)
             FROM harness_plugin_usage_events
             WHERE tenant_id = ?1 AND session_id = ?2",
            params![tenant_id, session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let (turns, t_in, t_out, t_cached_raw, avg_lat) = row;
    if turns == 0 && t_in == 0 && t_out == 0 {
        return Ok(None);
    }
    let clamped_in = t_in.max(0);
    let clamped_out = t_out.max(0);
    let clamped_cached = t_cached_raw.max(0).min(clamped_in);
    let src = if telemetry_source == "provider_actual" {
        "estimated".to_string()
    } else {
        telemetry_source.to_string()
    };
    Ok(Some(SessionModelBreakdownRowDto {
        provider_kind: adapter_kind.to_string(),
        model_id: model_family.to_string(),
        telemetry_source: src,
        turns: turns.max(0),
        tokens_in: clamped_in,
        tokens_out: clamped_out,
        cached_tokens: clamped_cached,
        total_tokens: clamped_in.saturating_add(clamped_out),
        total_tokens_ex_cache: clamped_in
            .saturating_sub(clamped_cached)
            .saturating_add(clamped_out),
        cache_hit_ratio: None,
        avg_latency_ms: round_2(avg_lat.max(0.0)),
    }))
}

fn query_session_turns_provider_breakdown(
    conn: &Connection,
    tenant_id: &str,
    session_id: &str,
    active_branch_epoch: i64,
) -> Result<Vec<SessionModelBreakdownRowDto>, (StatusCode, &'static str, String)> {
    let mut stmt = conn
        .prepare(
            "SELECT COALESCE(NULLIF(TRIM(provider_id), ''), 'unknown'),
                    COALESCE(NULLIF(TRIM(model_id), ''), 'unknown'),
                    COUNT(*),
                    COALESCE(SUM(MAX(COALESCE(token_in, 0), 0)), 0),
                    COALESCE(SUM(MAX(COALESCE(token_out, 0), 0)), 0),
                    COALESCE(SUM(MAX(COALESCE(cache_read_tokens, 0), 0)), 0)
             FROM session_turns
             WHERE tenant_id = ?1 AND session_id = ?2
               AND branch_epoch <= ?3 AND superseded_at_ms IS NULL
               AND telemetry_source = 'provider_actual'
             GROUP BY 1, 2
             ORDER BY 4 DESC, 1 ASC",
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let rows = stmt
        .query_map(params![tenant_id, session_id, active_branch_epoch], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(provider_kind, model_id, turns, t_in, t_out, t_read)| {
            let clamped_in = t_in.max(0);
            let clamped_out = t_out.max(0);
            let clamped_cached = t_read.max(0).min(clamped_in);
            let ratio = (clamped_in > 0)
                .then(|| round_4((clamped_cached as f64 / clamped_in as f64).clamp(0.0, 1.0)));
            SessionModelBreakdownRowDto {
                provider_kind,
                model_id,
                telemetry_source: "provider_actual".to_string(),
                turns: turns.max(0),
                tokens_in: clamped_in,
                tokens_out: clamped_out,
                cached_tokens: clamped_cached,
                total_tokens: clamped_in.saturating_add(clamped_out),
                total_tokens_ex_cache: clamped_in
                    .saturating_sub(clamped_cached)
                    .saturating_add(clamped_out),
                cache_hit_ratio: ratio,
                avg_latency_ms: 0.0,
            }
        })
        .collect())
}

fn query_session_metrics(
    pool: &SqlitePool,
    tenant_id: &str,
    session_id: &str,
) -> Result<SessionMetricsDto, (StatusCode, &'static str, String)> {
    let conn = pool
        .connection()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let (project_id, active_branch_epoch) =
        verify_session_owned_by_tenant(&conn, session_id, tenant_id)?;

    let (
        active_turns,
        superseded_turns,
        st_actual_turns,
        st_unmeasured_turns,
        st_estimated_turns,
        st_actual_in,
        st_actual_out,
        st_actual_cache_read,
        st_actual_cache_create,
        st_any_actual_turns,
    ): (i64, i64, i64, i64, i64, i64, i64, i64, i64, i64) = conn
        .query_row(
            "SELECT
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN superseded_at_ms IS NOT NULL THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'unmeasured_cli' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'estimated' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'provider_actual' THEN COALESCE(token_in, 0) ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'provider_actual' THEN COALESCE(token_out, 0) ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'provider_actual' THEN COALESCE(cache_read_tokens, 0) ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN branch_epoch <= ?3 AND superseded_at_ms IS NULL AND telemetry_source = 'provider_actual' THEN COALESCE(cache_creation_tokens, 0) ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN telemetry_source = 'provider_actual' THEN 1 ELSE 0 END), 0)
             FROM session_turns
             WHERE session_id = ?1 AND tenant_id = ?2",
            params![session_id, tenant_id, active_branch_epoch],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                ))
            },
        )
        .unwrap_or((0, 0, 0, 0, 0, 0, 0, 0, 0, 0));

    type DiagAggregateTuple = (
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
    );
    let diag_row: Option<DiagAggregateTuple> = conn
        .query_row(
            "SELECT COALESCE(MAX(telemetry_schema_version), 2),
                    COALESCE(MAX(CASE telemetry_source WHEN 'provider_actual' THEN 3 WHEN 'estimated' THEN 2 ELSE 1 END), 1),
                    COALESCE(SUM(total_turns), 0),
                    COALESCE(SUM(drift_turns), 0),
                    COALESCE(SUM(drift_steps), 0),
                    COALESCE(SUM(groping_count), 0),
                    COALESCE(SUM(recall_count), 0),
                    COALESCE(SUM(stall_breaker_count), 0),
                    COALESCE(SUM(qc_retry_count), 0),
                    COALESCE(SUM(user_correction_turns), 0),
                    COALESCE(SUM(provider_input_tokens), 0),
                    COALESCE(SUM(provider_output_tokens), 0),
                    COALESCE(SUM(provider_cache_read_tokens), 0),
                    COALESCE(SUM(provider_cache_creation_tokens), 0),
                    COALESCE(MAX(CASE WHEN telemetry_source = 'provider_actual' THEN cache_hit_ratio_bp ELSE 0 END), 0)
             FROM harness_session_diagnostics
             WHERE tenant_id = ?1 AND session_id = ?2",
            params![tenant_id, session_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                ))
            },
        )
        .optional()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

    let latest_meta: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT adapter_kind, model_family, updated_at
             FROM harness_session_diagnostics
             WHERE tenant_id = ?1 AND session_id = ?2
             ORDER BY updated_at DESC
             LIMIT 1",
            params![tenant_id, session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

    let (
        schema_v,
        diag_source_rank,
        total_turns,
        drift_turns,
        drift_steps,
        groping_count,
        recall_count,
        stall_breaker_count,
        qc_retry_count,
        user_correction_turns,
        diag_in,
        diag_out,
        diag_read,
        diag_create,
        diag_bp,
    ) = diag_row.unwrap_or((2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));

    let (adapter_kind, model_family, updated_at) =
        latest_meta.unwrap_or_else(|| ("none".to_string(), "other".to_string(), 0));

    let provider_actual_turns = if st_actual_turns > 0 {
        st_actual_turns
    } else if st_any_actual_turns == 0 && diag_source_rank == 3 && total_turns > 0 {
        let remaining = total_turns.saturating_sub(st_unmeasured_turns.min(total_turns));
        if remaining > 0 {
            remaining
        } else if diag_in > 0 || diag_bp > 0 {
            1
        } else {
            0
        }
    } else {
        0
    };

    let unmeasured_cli_turns = st_unmeasured_turns;

    let telemetry_source =
        if st_actual_turns > 0 && (st_unmeasured_turns > 0 || st_estimated_turns > 0) {
            "mixed".to_string()
        } else if provider_actual_turns > 0 {
            "provider_actual".to_string()
        } else if st_estimated_turns > 0 || (st_any_actual_turns == 0 && diag_source_rank == 2) {
            "estimated".to_string()
        } else {
            "unmeasured_cli".to_string()
        };

    // When `session_turns` contains active `provider_actual` turns, treat it as the single
    // authoritative token source instead of mixing per-field `.max()` with `harness_session_diagnostics`.
    let (p_in, p_out, p_read, p_create) = if st_actual_turns > 0 {
        (
            st_actual_in,
            st_actual_out,
            st_actual_cache_read,
            st_actual_cache_create,
        )
    } else if provider_actual_turns > 0 {
        (diag_in, diag_out, diag_read, diag_create)
    } else {
        (0, 0, 0, 0)
    };

    let (cache_bp, cache_hit_ratio, cached_input_tokens, uncached_input_tokens, output_tokens) =
        if provider_actual_turns > 0 {
            if p_in > 0 {
                let clamped_read = p_read.max(0).min(p_in);
                let bp = ((clamped_read.saturating_mul(10_000)) / p_in).clamp(0, 10_000);
                let ratio = round_4((clamped_read as f64 / p_in as f64).clamp(0.0, 1.0));
                let uncached = p_in.saturating_sub(clamped_read).max(0);
                (bp, Some(ratio), clamped_read, uncached, p_out.max(0))
            } else if st_actual_turns == 0 && diag_bp > 0 {
                let bp = diag_bp.clamp(0, 10_000);
                let ratio = round_4((bp as f64 / 10_000.0).clamp(0.0, 1.0));
                (bp, Some(ratio), 0, 0, p_out.max(0))
            } else {
                (0, None, 0, 0, p_out.max(0))
            }
        } else {
            (0, None, 0, 0, 0)
        };

    let store = TelemetryStore::open(pool.workspace_root())
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e))?;
    let wal_write_p95_ms = store.wal_write_p95_ms();
    let retention_count = store
        .retention_count()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e))?;
    let store_breakdown = store
        .query_session_model_breakdown(tenant_id, session_id, &adapter_kind)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e))?;

    let mut model_breakdown =
        query_session_turns_provider_breakdown(&conn, tenant_id, session_id, active_branch_epoch)?;
    let (mut est_in, mut est_out, mut est_cached) = (0i64, 0i64, 0i64);
    let non_actual_store_rows: Vec<SessionModelBreakdownRowDto> = store_breakdown
        .into_iter()
        .filter(|r| r.telemetry_source != "provider_actual")
        .collect();
    if !non_actual_store_rows.is_empty() {
        for r in &non_actual_store_rows {
            est_in = est_in.saturating_add(r.tokens_in);
            est_out = est_out.saturating_add(r.tokens_out);
            est_cached = est_cached.saturating_add(r.cached_tokens);
        }
        model_breakdown.extend(non_actual_store_rows);
    } else if model_breakdown.is_empty() {
        if let Some(fb) = query_fallback_plugin_usage_breakdown(
            &conn,
            tenant_id,
            session_id,
            &adapter_kind,
            &model_family,
            &telemetry_source,
        )? {
            est_in = fb.tokens_in;
            est_out = fb.tokens_out;
            est_cached = fb.cached_tokens;
            model_breakdown.push(fb);
        }
    }

    let decision_summary = query_decision_summary(&conn, tenant_id, &project_id)?;

    let norm_p_in = p_in.max(0);
    let norm_p_out = p_out.max(0);
    let norm_p_read = p_read.max(0).min(norm_p_in);
    let norm_p_create = p_create.max(0);
    let total_tokens = if provider_actual_turns > 0 {
        cached_input_tokens
            .saturating_add(uncached_input_tokens)
            .saturating_add(output_tokens)
    } else {
        est_in.saturating_add(est_out)
    };
    let total_tokens_ex_cache = if provider_actual_turns > 0 {
        uncached_input_tokens.saturating_add(output_tokens)
    } else {
        est_in.saturating_sub(est_cached).saturating_add(est_out)
    };

    Ok(SessionMetricsDto {
        session_id: session_id.to_string(),
        project_id,
        telemetry_schema_version: schema_v.max(2),
        telemetry_source,
        active_branch_epoch,
        active_turns,
        superseded_turns,
        cache_hit_ratio,
        cached_input_tokens,
        uncached_input_tokens,
        output_tokens,
        total_tokens,
        total_tokens_ex_cache,
        estimated_input_tokens: est_in,
        estimated_output_tokens: est_out,
        estimated_cached_tokens: est_cached,
        provider_actual_turns,
        unmeasured_cli_turns,
        wal_write_p95_ms,
        retention_count,
        retention_limit: MAX_TELEMETRY_ROWS,
        model_breakdown,
        decision_summary,
        total_turns,
        drift_turns,
        drift_steps,
        groping_count,
        recall_count,
        stall_breaker_count,
        qc_retry_count,
        user_correction_turns,
        provider_input_tokens: norm_p_in,
        provider_output_tokens: norm_p_out,
        provider_cache_read_tokens: norm_p_read,
        provider_cache_creation_tokens: norm_p_create,
        cache_hit_ratio_bp: cache_bp,
        adapter_kind,
        model_family,
        updated_at,
    })
}

/// `GET /api/v1/harness/session-metrics/:sid`
pub async fn handle_get_session_metrics(
    State(state): State<DaemonAppState>,
    AxumPath(sid): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let session_id = sid.trim().to_string();
    if session_id.is_empty() {
        return json_err(
            StatusCode::BAD_REQUEST,
            "INVALID_SESSION_ID",
            "sessionId is required",
            Some("sid"),
            request_id,
        );
    }
    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let res =
        tokio::task::spawn_blocking(move || query_session_metrics(&pool, &tenant_id, &session_id))
            .await;

    match res {
        Ok(Ok(dto)) => json_ok(StatusCode::OK, dto, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, Some("sid"), request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Session metrics worker failed",
            None,
            request_id,
        ),
    }
}

struct TurnTraceRow {
    seq_no: i64,
    branch_epoch: i64,
    superseded_at_ms: Option<i64>,
    role: String,
    provider_id: Option<String>,
    model_id: Option<String>,
    opaque_blocks_json: String,
    token_in: i64,
    cache_read_tokens: i64,
    cache_creation_tokens: i64,
    telemetry_source: String,
    created_at_ms: i64,
}

fn query_cache_miss_inspector(
    pool: &SqlitePool,
    tenant_id: &str,
    session_id: &str,
) -> Result<CacheMissInspectorDto, (StatusCode, &'static str, String)> {
    let conn = pool
        .connection()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let _ = verify_session_owned_by_tenant(&conn, session_id, tenant_id)?;

    let mut events = TelemetryStore::open(pool.workspace_root())
        .and_then(|store| store.query_cache_miss_events(tenant_id, session_id))
        .unwrap_or_default();

    let mut seen_keys: HashSet<(i64, String)> = events
        .iter()
        .map(|ev| (ev.turn_seq_no, ev.cause.clone()))
        .collect();

    let mut turn_stmt = conn
        .prepare(
            "SELECT seq_no, branch_epoch, superseded_at_ms, role, provider_id, model_id,
                    provider_opaque_blocks_json, COALESCE(token_in, 0),
                    COALESCE(cache_read_tokens, 0), COALESCE(cache_creation_tokens, 0),
                    telemetry_source, created_at_ms
             FROM session_turns
             WHERE tenant_id = ?1 AND session_id = ?2
             ORDER BY branch_epoch ASC, seq_no ASC, created_at_ms ASC",
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

    let turns: Vec<TurnTraceRow> = turn_stmt
        .query_map(params![tenant_id, session_id], |r| {
            Ok(TurnTraceRow {
                seq_no: r.get(0)?,
                branch_epoch: r.get(1)?,
                superseded_at_ms: r.get(2)?,
                role: r.get(3)?,
                provider_id: r.get(4)?,
                model_id: r.get(5)?,
                opaque_blocks_json: r.get(6)?,
                token_in: r.get(7)?,
                cache_read_tokens: r.get(8)?,
                cache_creation_tokens: r.get(9)?,
                telemetry_source: r.get(10)?,
                created_at_ms: r.get(11)?,
            })
        })
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
        .flatten()
        .collect();

    // Compaction anchors -> compaction_boundary
    if let Ok(mut cmp_stmt) = conn.prepare(
        "SELECT up_to_seq, compaction_epoch, COALESCE(source_model_id, 'unknown'), created_at_ms
         FROM session_compaction_anchors
         WHERE tenant_id = ?1 AND session_id = ?2
         ORDER BY created_at_ms DESC",
    ) {
        if let Ok(rows) = cmp_stmt.query_map(params![tenant_id, session_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
            ))
        }) {
            for (up_to_seq, cmp_epoch, src_model, created_at_ms) in rows.flatten() {
                let key = (up_to_seq, "compaction_boundary".to_string());
                if seen_keys.insert(key) {
                    events.push(CacheMissEventDto {
                        id: format!("derived-cmp-{cmp_epoch}-{up_to_seq}"),
                        turn_seq_no: up_to_seq,
                        cause: "compaction_boundary".to_string(),
                        severity: "medium".to_string(),
                        detail: format!(
                            "Compaction epoch {cmp_epoch} sealed up to seq {up_to_seq} (model={src_model})"
                        ),
                        lost_cached_tokens: 0,
                        occurred_at_ms: created_at_ms,
                    });
                }
            }
        }
    }

    let mut prev_epoch: Option<i64> = None;
    let mut prev_provider: Option<String> = None;
    let mut prev_model: Option<String> = None;
    let mut prev_cache_read: i64 = 0;
    let mut overflow_emitted = false;

    for t in &turns {
        if let Some(pe) = prev_epoch {
            if t.branch_epoch > pe {
                let key = (t.seq_no, "recall_rewind_epoch".to_string());
                if seen_keys.insert(key) {
                    events.push(CacheMissEventDto {
                        id: format!("derived-rewind-{}-{}", t.branch_epoch, t.seq_no),
                        turn_seq_no: t.seq_no,
                        cause: "recall_rewind_epoch".to_string(),
                        severity: "high".to_string(),
                        detail: format!(
                            "Branch epoch bumped from {pe} to {} after /rewind recall",
                            t.branch_epoch
                        ),
                        lost_cached_tokens: prev_cache_read.max(t.cache_creation_tokens).max(0),
                        occurred_at_ms: t.created_at_ms,
                    });
                }
            }
        }
        prev_epoch = Some(t.branch_epoch);

        if t.role == "compaction" {
            let key = (t.seq_no, "compaction_boundary".to_string());
            if seen_keys.insert(key) {
                events.push(CacheMissEventDto {
                    id: format!("derived-turn-cmp-{}-{}", t.branch_epoch, t.seq_no),
                    turn_seq_no: t.seq_no,
                    cause: "compaction_boundary".to_string(),
                    severity: "medium".to_string(),
                    detail: "Compaction boundary turn reset prefix window".to_string(),
                    lost_cached_tokens: prev_cache_read.saturating_sub(t.cache_read_tokens).max(0),
                    occurred_at_ms: t.created_at_ms,
                });
            }
        }

        if t.superseded_at_ms.is_some() {
            continue;
        }

        if !overflow_emitted && t.seq_no > ZONE2_TURN_OVERFLOW_THRESHOLD {
            overflow_emitted = true;
            let key = (t.seq_no, "zone2_turn_overflow".to_string());
            if seen_keys.insert(key) {
                events.push(CacheMissEventDto {
                    id: format!("derived-z2ovf-{}-{}", t.branch_epoch, t.seq_no),
                    turn_seq_no: t.seq_no,
                    cause: "zone2_turn_overflow".to_string(),
                    severity: "medium".to_string(),
                    detail: format!(
                        "Active conversation exceeded {ZONE2_TURN_OVERFLOW_THRESHOLD}-turn Zone-2 sliding window at seq {}",
                        t.seq_no
                    ),
                    lost_cached_tokens: prev_cache_read.saturating_sub(t.cache_read_tokens).max(0),
                    occurred_at_ms: t.created_at_ms,
                });
            }
        }

        let cur_prov = t
            .provider_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let cur_model = t
            .model_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let opaque_empty = {
            let s = t.opaque_blocks_json.trim();
            s.is_empty() || s == "[]" || s == "null"
        };

        let mut transition_explained = false;

        if let (Some(pp), Some(cp)) = (prev_provider.as_deref(), cur_prov) {
            if !pp.eq_ignore_ascii_case(cp) {
                transition_explained = true;
                let key = (t.seq_no, "foreign_adapter_interleave".to_string());
                if seen_keys.insert(key) {
                    events.push(CacheMissEventDto {
                        id: format!("derived-foreign-{}-{}", t.branch_epoch, t.seq_no),
                        turn_seq_no: t.seq_no,
                        cause: "foreign_adapter_interleave".to_string(),
                        severity: "high".to_string(),
                        detail: format!(
                            "Provider adapter switched from '{pp}' to '{cp}' at seq {}",
                            t.seq_no
                        ),
                        lost_cached_tokens: prev_cache_read
                            .saturating_sub(t.cache_read_tokens)
                            .max(t.cache_creation_tokens)
                            .max(0),
                        occurred_at_ms: t.created_at_ms,
                    });
                }
            }
        }

        if t.role == "assistant" {
            if let (Some(pm), Some(cm)) = (prev_model.as_deref(), cur_model) {
                if !pm.eq_ignore_ascii_case(cm) && opaque_empty {
                    transition_explained = true;
                    let key = (t.seq_no, "model_switch_missing_opaque_blocks".to_string());
                    if seen_keys.insert(key) {
                        events.push(CacheMissEventDto {
                            id: format!("derived-opaque-{}-{}", t.branch_epoch, t.seq_no),
                            turn_seq_no: t.seq_no,
                            cause: "model_switch_missing_opaque_blocks".to_string(),
                            severity: "high".to_string(),
                            detail: format!(
                                "Model switched '{pm}' -> '{cm}' without persisted provider opaque thinking/signature blocks"
                            ),
                            lost_cached_tokens: prev_cache_read
                                .saturating_sub(t.cache_read_tokens)
                                .max(t.cache_creation_tokens)
                                .max(0),
                            occurred_at_ms: t.created_at_ms,
                        });
                    }
                }
            }
        }

        if !transition_explained
            && t.telemetry_source == "provider_actual"
            && prev_cache_read > 0
            && (t.cache_read_tokens == 0 || t.cache_read_tokens < prev_cache_read / 2)
        {
            let lost = prev_cache_read.saturating_sub(t.cache_read_tokens).max(0);
            let key = (t.seq_no, "prefix_drift".to_string());
            if seen_keys.insert(key) {
                events.push(CacheMissEventDto {
                    id: format!("derived-drift-{}-{}", t.branch_epoch, t.seq_no),
                    turn_seq_no: t.seq_no,
                    cause: "prefix_drift".to_string(),
                    severity: if lost > 1000 { "medium" } else { "low" }.to_string(),
                    detail: format!(
                        "Cached prefix read dropped from {prev_cache_read} to {} tokens (cache_creation={})",
                        t.cache_read_tokens, t.cache_creation_tokens
                    ),
                    lost_cached_tokens: lost,
                    occurred_at_ms: t.created_at_ms,
                });
            }
        }

        if let Some(cp) = cur_prov {
            prev_provider = Some(cp.to_string());
        }
        if let Some(cm) = cur_model {
            prev_model = Some(cm.to_string());
        }
        if t.telemetry_source == "provider_actual" && (t.cache_read_tokens > 0 || t.token_in > 0) {
            prev_cache_read = t.cache_read_tokens;
        }
    }

    events.sort_by(|a, b| {
        b.occurred_at_ms
            .cmp(&a.occurred_at_ms)
            .then_with(|| b.turn_seq_no.cmp(&a.turn_seq_no))
    });
    let total_miss_events = events.len();
    Ok(CacheMissInspectorDto {
        session_id: session_id.to_string(),
        total_miss_events,
        events,
    })
}

/// `GET /api/v1/harness/cache-miss-inspector/:sid`
pub async fn handle_get_cache_miss_inspector(
    State(state): State<DaemonAppState>,
    AxumPath(sid): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let session_id = sid.trim().to_string();
    if session_id.is_empty() {
        return json_err(
            StatusCode::BAD_REQUEST,
            "INVALID_SESSION_ID",
            "sessionId is required",
            Some("sid"),
            request_id,
        );
    }

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let res = tokio::task::spawn_blocking(move || {
        query_cache_miss_inspector(&pool, &tenant_id, &session_id)
    })
    .await;

    match res {
        Ok(Ok(dto)) => json_ok(StatusCode::OK, dto, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, Some("sid"), request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Cache miss inspector worker failed",
            None,
            request_id,
        ),
    }
}

fn input_usd_per_million(provider_id: Option<&str>, model_id: Option<&str>) -> (f64, f64) {
    let model_low = model_id.unwrap_or("").to_ascii_lowercase();
    let prov_low = provider_id.unwrap_or("").to_ascii_lowercase();
    if model_low.contains("opus") {
        (15.0, 1.50)
    } else if model_low.contains("haiku")
        || model_low.contains("flash")
        || model_low.contains("mini")
    {
        (0.80, 0.08)
    } else if prov_low.contains("gemini") || model_low.contains("gemini") {
        (1.25, 0.125)
    } else {
        // Default Claude Sonnet / GPT-4o standard prompt-cache 90% discount tier ($3.00 / $0.30 per 1M)
        (3.0, 0.30)
    }
}

fn query_finops_counterfactual(
    pool: &SqlitePool,
    tenant_id: &str,
    session_id: Option<&str>,
) -> Result<FinopsCounterfactualDto, (StatusCode, &'static str, String)> {
    let conn = pool
        .connection()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

    if let Some(sid) = session_id {
        let _ = verify_session_owned_by_tenant(&conn, sid, tenant_id)?;
    }

    let unmeasured_cli_turns_excluded: i64 = if let Some(sid) = session_id {
        conn.query_row(
            "SELECT COALESCE(SUM(CASE WHEN st.telemetry_source IN ('unmeasured_cli', 'estimated') THEN 1 ELSE 0 END), 0)
             FROM session_turns st
             JOIN chat_sessions cs ON cs.id = st.session_id AND cs.tenant_id = st.tenant_id
             WHERE st.tenant_id = ?1
               AND st.session_id = ?2
               AND st.superseded_at_ms IS NULL
               AND st.branch_epoch <= cs.active_branch_epoch",
            params![tenant_id, sid],
            |r| r.get(0),
        )
        .unwrap_or(0)
    } else {
        conn.query_row(
            "SELECT COALESCE(SUM(CASE WHEN st.telemetry_source IN ('unmeasured_cli', 'estimated') THEN 1 ELSE 0 END), 0)
             FROM session_turns st
             JOIN chat_sessions cs ON cs.id = st.session_id AND cs.tenant_id = st.tenant_id
             WHERE st.tenant_id = ?1
               AND st.superseded_at_ms IS NULL
               AND st.branch_epoch <= cs.active_branch_epoch",
            params![tenant_id],
            |r| r.get(0),
        )
        .unwrap_or(0)
    };

    type ActualTurnRow = (Option<String>, Option<String>, i64, i64, i64);
    let actual_rows: Vec<ActualTurnRow> = if let Some(sid) = session_id {
        let mut stmt = conn
            .prepare(
                "SELECT st.provider_id, st.model_id,
                        COALESCE(st.token_in, 0),
                        COALESCE(st.cache_read_tokens, 0),
                        COALESCE(st.cache_creation_tokens, 0)
                 FROM session_turns st
                 JOIN chat_sessions cs ON cs.id = st.session_id AND cs.tenant_id = st.tenant_id
                 WHERE st.tenant_id = ?1
                   AND st.session_id = ?2
                   AND st.telemetry_source = 'provider_actual'
                   AND st.superseded_at_ms IS NULL
                   AND st.branch_epoch <= cs.active_branch_epoch",
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected: Vec<ActualTurnRow> = stmt
            .query_map(params![tenant_id, sid], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .flatten()
            .collect();
        collected
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT st.provider_id, st.model_id,
                        COALESCE(st.token_in, 0),
                        COALESCE(st.cache_read_tokens, 0),
                        COALESCE(st.cache_creation_tokens, 0)
                 FROM session_turns st
                 JOIN chat_sessions cs ON cs.id = st.session_id AND cs.tenant_id = st.tenant_id
                 WHERE st.tenant_id = ?1
                   AND st.telemetry_source = 'provider_actual'
                   AND st.superseded_at_ms IS NULL
                   AND st.branch_epoch <= cs.active_branch_epoch",
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let collected: Vec<ActualTurnRow> = stmt
            .query_map(params![tenant_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?
            .flatten()
            .collect();
        collected
    };

    let mut provider_actual_turns = 0i64;
    let mut cached_input_tokens = 0i64;
    let mut uncached_input_tokens = 0i64;
    let mut actual_billed_input_usd = 0.0f64;
    let mut uncached_baseline_input_usd = 0.0f64;

    for (prov, model, raw_in, raw_cached, raw_cache_created) in actual_rows {
        provider_actual_turns += 1;
        let total_in = raw_in.max(0);
        let cached = raw_cached.max(0).min(total_in);
        let uncached = total_in.saturating_sub(cached).max(0);
        let cache_created = raw_cache_created.max(0).min(uncached);
        let plain_uncached = uncached.saturating_sub(cache_created).max(0);
        cached_input_tokens += cached;
        uncached_input_tokens += uncached;

        let (uncached_rate, cached_rate) = input_usd_per_million(prov.as_deref(), model.as_deref());
        let cache_creation_rate = uncached_rate * 1.25;
        uncached_baseline_input_usd += (total_in as f64 / 1_000_000.0) * uncached_rate;
        actual_billed_input_usd += (plain_uncached as f64 / 1_000_000.0) * uncached_rate
            + (cache_created as f64 / 1_000_000.0) * cache_creation_rate
            + (cached as f64 / 1_000_000.0) * cached_rate;
    }

    let estimated_savings_usd = (uncached_baseline_input_usd - actual_billed_input_usd).max(0.0);
    let cost_reduction_pct = if uncached_baseline_input_usd > 0.0 {
        round_2(((estimated_savings_usd / uncached_baseline_input_usd) * 100.0).clamp(0.0, 100.0))
    } else {
        0.0
    };

    Ok(FinopsCounterfactualDto {
        session_id: session_id.map(str::to_string),
        provider_actual_turns,
        unmeasured_cli_turns_excluded,
        actual_billed_input_usd: round_6(actual_billed_input_usd),
        uncached_baseline_input_usd: round_6(uncached_baseline_input_usd),
        estimated_savings_usd: round_6(estimated_savings_usd),
        cost_reduction_pct,
        cached_input_tokens,
        uncached_input_tokens,
        source_note: "provider_actual_only".to_string(),
    })
}

/// `GET /api/v1/harness/finops-counterfactual?sessionId=...`
pub async fn handle_get_finops_counterfactual(
    State(state): State<DaemonAppState>,
    Query(query): Query<FinopsCounterfactualQuery>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let session_id = query
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let res = tokio::task::spawn_blocking(move || {
        query_finops_counterfactual(&pool, &tenant_id, session_id.as_deref())
    })
    .await;

    match res {
        Ok(Ok(dto)) => json_ok(StatusCode::OK, dto, request_id),
        Ok(Err((status, code, msg))) => json_err(status, code, msg, Some("sessionId"), request_id),
        Err(_) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "FinOps counterfactual worker failed",
            None,
            request_id,
        ),
    }
}

pub fn build_harness_telemetry_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/harness/session-metrics/:sid",
            get(handle_get_session_metrics),
        )
        .route(
            "/api/v1/harness/cache-miss-inspector/:sid",
            get(handle_get_cache_miss_inspector),
        )
        .route(
            "/api/v1/harness/finops-counterfactual",
            get(handle_get_finops_counterfactual),
        )
}
