// @story 01.2
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07, AC-08
//! # Spec Registry Crate (`crates/spec-registry`) for `cowok-design`
//!
//! Implements the 16-table embedded SQLite WAL database (`SqlitePool::open_wal`),
//! per-spec inter-process advisory locking, durable `spec_write_intents` crash recovery,
//! atomic `.tmp.<uuid>` -> `sync_all()` -> `rename()` two-way file synchronization,
//! `StaleFile` SHA-256 optimistic concurrency control (OCC), and `notify` Hash-Gated
//! Echo Suppression.

pub mod context_slicer;
pub mod errors;
pub mod exports;
pub mod fts5_rag;
pub mod lock;
pub mod locks;
pub mod plugin_store;
pub mod pool;
pub mod presentation_repo;
pub mod recovery;
pub mod registry;
pub mod reverse_sync;
pub mod skill_router;
pub mod sync;
pub mod version_snapshot_store;
pub mod watcher;
pub mod write_actor;

pub use context_slicer::{estimate_tokens, ContextSlicer};
pub use errors::{is_sqlite_busy_or_locked, map_sqlite_error, retry_on_busy};
pub use lock::SpecLockGuard;
pub use pool::{PooledSqliteConnection, SqlitePool, SqliteWalConfig};
pub use recovery::recover_pending_spec;
pub use registry::{
    render_pattern_library_markdown, DeliverableCapsuleRecord, DeliverableSpecDocRecord,
    ProjectPatternEntryRecord, SpecRecord, SpecRegistry, SpecRevisionRecord, SyncOutcome,
    UpsertSpecInput,
};
pub use sync::{
    atomic_write_deliverable_file, atomic_write_deliverable_spec_file,
    atomic_write_project_spec_file, atomic_write_spec_file, compute_sha256_hex,
    compute_summary_digest, delete_jailed_spec_file, read_jailed_deliverable_file,
    read_jailed_project_spec_bytes, read_jailed_spec_bytes, remove_jailed_temp_file,
    resolve_jailed_deliverable_dir, resolve_jailed_project_spec_path, resolve_jailed_spec_path,
    validate_candidate_spec_path, validate_deliverable_slug,
};
pub use version_snapshot_store::{
    create_sync_snapshot, create_sync_snapshot_in_tx, get_sync_snapshot, CreateSyncSnapshotInput,
    SyncSnapshotFileEntry, SyncSnapshotRecord, SYNC_SNAPSHOT_ID_PREFIX,
};
pub use watcher::SpecWatcher;
pub use write_actor::{
    SqliteActorError, SqliteWriteActor, SqliteWriteActorHandle, WriteReceipt,
    DEFAULT_BACKPRESSURE_RETRY_AFTER_SECS, DEFAULT_WRITE_ACTOR_BUSY_TIMEOUT_MS,
    DEFAULT_WRITE_ACTOR_CAPACITY,
};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
