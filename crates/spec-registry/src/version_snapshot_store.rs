// @story 17.2
// @implements AC-05 (Shared Atomic VersionSnapshot Helper `SNAP-SYNC-*` for Story 17.2 & 17.3)
//! Shared atomic `version_snapshots` persistence helper for Story 17.2 Project Sync Refactor
//! and Story 17.3 Spec-Compiled QC/Auto-Fix flows.

use chrono::Utc;
use domain::HarnessError;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::errors::{map_sqlite_error, retry_on_busy};

pub const SYNC_SNAPSHOT_ID_PREFIX: &str = "SNAP-SYNC-";
pub const MAX_SYNC_SNAPSHOT_FILES: usize = 512;
pub const MAX_SYNC_SNAPSHOT_FILE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSnapshotFileEntry {
    pub path: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSyncSnapshotInput {
    pub tenant_id: String,
    pub project_id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub trigger: Option<String>,
    #[serde(default)]
    pub version_tag: Option<String>,
    #[serde(default)]
    pub parent_snapshot_id: Option<String>,
    #[serde(default)]
    pub proposal_id: Option<String>,
    #[serde(default)]
    pub files: Vec<SyncSnapshotFileEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSnapshotRecord {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub snapshot_tag: String,
    pub version_tag: String,
    pub label: String,
    pub description: String,
    pub trigger: String,
    pub tree_sha256: String,
    pub files_count: usize,
    pub created_at: String,
}

fn validate_relative_snapshot_path(raw: &str) -> Result<String, HarnessError> {
    let trimmed = raw.trim().replace('\\', "/");
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.contains('\0')
        || trimmed.len() > 260
    {
        return Err(HarnessError::PathTraversalDenied {
            path: raw.to_string(),
        });
    }
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(HarnessError::PathTraversalDenied {
                path: raw.to_string(),
            });
        }
    }
    Ok(trimmed)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn normalize_and_hash_files(
    files: &[SyncSnapshotFileEntry],
) -> Result<(Vec<SyncSnapshotFileEntry>, String, String), HarnessError> {
    if files.len() > MAX_SYNC_SNAPSHOT_FILES {
        return Err(HarnessError::ValidationFailed {
            reason: format!(
                "SYNC_SNAPSHOT_FILES_LIMIT: {} files exceeds max {}",
                files.len(),
                MAX_SYNC_SNAPSHOT_FILES
            ),
        });
    }
    let mut normalized = Vec::with_capacity(files.len());
    for entry in files {
        let safe_path = validate_relative_snapshot_path(&entry.path)?;
        if entry.content.len() > MAX_SYNC_SNAPSHOT_FILE_BYTES {
            return Err(HarnessError::ValidationFailed {
                reason: format!(
                    "SYNC_SNAPSHOT_FILE_TOO_LARGE: '{}' ({} bytes) exceeds {} bytes",
                    safe_path,
                    entry.content.len(),
                    MAX_SYNC_SNAPSHOT_FILE_BYTES
                ),
            });
        }
        let sha = sha256_hex(entry.content.as_bytes());
        normalized.push(SyncSnapshotFileEntry {
            path: safe_path,
            content: entry.content.clone(),
            sha256: Some(sha),
            size_bytes: Some(entry.content.len()),
        });
    }
    normalized.sort_by(|a, b| a.path.cmp(&b.path));
    let files_json =
        serde_json::to_string(&normalized).map_err(|e| HarnessError::ValidationFailed {
            reason: format!("SYNC_SNAPSHOT_SERIALIZE_ERROR: {e}"),
        })?;
    let tree_sha256 = sha256_hex(files_json.as_bytes());
    Ok((normalized, files_json, tree_sha256))
}

fn validate_input(input: &CreateSyncSnapshotInput) -> Result<(), HarnessError> {
    if input.tenant_id.trim().is_empty() {
        return Err(HarnessError::ValidationFailed {
            reason: "SYNC_SNAPSHOT_INVALID_TENANT: tenant_id cannot be empty".to_string(),
        });
    }
    if input.project_id.trim().is_empty() {
        return Err(HarnessError::ValidationFailed {
            reason: "SYNC_SNAPSHOT_INVALID_PROJECT: project_id cannot be empty".to_string(),
        });
    }
    if input.label.trim().is_empty() {
        return Err(HarnessError::ValidationFailed {
            reason: "SYNC_SNAPSHOT_INVALID_LABEL: label cannot be empty".to_string(),
        });
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_sync_snapshot_raw_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    label: &str,
    description: &str,
    trigger: &str,
    version_tag_override: Option<&str>,
    parent_snapshot_id: Option<&str>,
    proposal_id: Option<&str>,
    files_count: usize,
    files_json: &str,
    tree_sha256: &str,
) -> Result<SyncSnapshotRecord, rusqlite::Error> {
    let existing_count: i64 = tx.query_row(
        "SELECT COUNT(*) FROM version_snapshots WHERE project_id = ?1 AND tenant_id = ?2",
        params![project_id, tenant_id],
        |r| r.get(0),
    )?;

    let uid = Uuid::new_v4().simple().to_string();
    let snapshot_id = format!("{SYNC_SNAPSHOT_ID_PREFIX}{}", &uid[..16]);
    let version_tag = version_tag_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("sync-{}", existing_count + 1));
    let snapshot_tag = format!("{SYNC_SNAPSHOT_ID_PREFIX}{version_tag}-{}", &uid[..8]);
    let now_rfc3339 = Utc::now().to_rfc3339();

    tx.execute(
        "INSERT INTO version_snapshots (
            id, project_id, snapshot_tag, manifest_sha256,
            tenant_id, version_tag, label, description, trigger,
            tree_sha256, files_json, proposal_id, parent_snapshot_id,
            chat_artifact_snapshot_id, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL, ?14, ?15)",
        params![
            snapshot_id,
            project_id,
            snapshot_tag,
            tree_sha256,
            tenant_id,
            version_tag,
            label,
            description,
            trigger,
            tree_sha256,
            files_json,
            proposal_id,
            parent_snapshot_id,
            now_rfc3339,
            now_rfc3339,
        ],
    )?;

    Ok(SyncSnapshotRecord {
        id: snapshot_id,
        tenant_id: tenant_id.to_string(),
        project_id: project_id.to_string(),
        snapshot_tag,
        version_tag,
        label: label.to_string(),
        description: description.to_string(),
        trigger: trigger.to_string(),
        tree_sha256: tree_sha256.to_string(),
        files_count,
        created_at: now_rfc3339,
    })
}

/// Inserts an atomic `SNAP-SYNC-*` row into `version_snapshots` inside an active SQLite transaction
/// (caller must have started `TransactionBehavior::Immediate` or `Exclusive`).
pub fn create_sync_snapshot_in_tx(
    tx: &Transaction<'_>,
    input: &CreateSyncSnapshotInput,
) -> Result<SyncSnapshotRecord, HarnessError> {
    validate_input(input)?;
    let tenant_id = input.tenant_id.trim();
    let project_id = input.project_id.trim();
    let label = input.label.trim();
    let description = input.description.trim();
    let trigger = input
        .trigger
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("project_sync");

    let (normalized_files, files_json, tree_sha256) = normalize_and_hash_files(&input.files)?;
    let parent_snapshot_id = input
        .parent_snapshot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let proposal_id = input
        .proposal_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    insert_sync_snapshot_raw_in_tx(
        tx,
        tenant_id,
        project_id,
        label,
        description,
        trigger,
        input.version_tag.as_deref(),
        parent_snapshot_id,
        proposal_id,
        normalized_files.len(),
        &files_json,
        &tree_sha256,
    )
    .map_err(|e| map_sqlite_error(e, "insert_sync_version_snapshot"))
}

/// Inserts an atomic `SNAP-SYNC-*` row into `version_snapshots` using `TransactionBehavior::Immediate`
/// with automatic busy-retry protection.
pub fn create_sync_snapshot(
    conn: &mut Connection,
    input: &CreateSyncSnapshotInput,
) -> Result<SyncSnapshotRecord, HarnessError> {
    validate_input(input)?;
    let tenant_id = input.tenant_id.trim();
    let project_id = input.project_id.trim();
    let label = input.label.trim();
    let description = input.description.trim();
    let trigger = input
        .trigger
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("project_sync");
    let (normalized_files, files_json, tree_sha256) = normalize_and_hash_files(&input.files)?;
    let parent_snapshot_id = input
        .parent_snapshot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let proposal_id = input
        .proposal_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    retry_on_busy("create_sync_snapshot", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rec = insert_sync_snapshot_raw_in_tx(
            &tx,
            tenant_id,
            project_id,
            label,
            description,
            trigger,
            input.version_tag.as_deref(),
            parent_snapshot_id,
            proposal_id,
            normalized_files.len(),
            &files_json,
            &tree_sha256,
        )?;
        tx.commit()?;
        Ok(rec)
    })
}

/// Reads a `SNAP-SYNC-*` snapshot row scoped strictly by `(tenant_id, project_id, snapshot_id)`.
pub fn get_sync_snapshot(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    snapshot_id: &str,
) -> Result<Option<SyncSnapshotRecord>, HarnessError> {
    conn.query_row(
        "SELECT id, tenant_id, project_id, snapshot_tag, version_tag, label, description,
                trigger, tree_sha256, files_json, created_at
         FROM version_snapshots
         WHERE id = ?1 AND project_id = ?2 AND tenant_id = ?3",
        params![snapshot_id, project_id, tenant_id],
        |row| {
            let files_json: String = row.get(9)?;
            let files_count = serde_json::from_str::<Vec<serde_json::Value>>(&files_json)
                .map(|v| v.len())
                .unwrap_or(0);
            Ok(SyncSnapshotRecord {
                id: row.get(0)?,
                tenant_id: row.get(1)?,
                project_id: row.get(2)?,
                snapshot_tag: row.get(3)?,
                version_tag: row.get(4)?,
                label: row.get(5)?,
                description: row.get(6)?,
                trigger: row.get(7)?,
                tree_sha256: row.get(8)?,
                files_count,
                created_at: row.get(10)?,
            })
        },
    )
    .optional()
    .map_err(|e| map_sqlite_error(e, "get_sync_snapshot"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pool::{SqlitePool, SqliteWalConfig};
    use tempfile::tempdir;

    fn open_test_pool(dir: &std::path::Path) -> SqlitePool {
        SqlitePool::open_wal(SqliteWalConfig::new(
            dir.join(".cowok-design/cowok-design.sqlite3"),
            dir,
        ))
        .expect("open wal")
    }

    fn seed_project(conn: &Connection, tenant_id: &str, project_id: &str) {
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'Sync Test Project', ?4, 'Brief', 'ACTIVE', ?5, ?5)",
            params![
                project_id,
                tenant_id,
                format!("sync-proj-{}", &project_id[..8]),
                format!("/tmp/sync-{}", &project_id[..8]),
                now
            ],
        )
        .expect("seed project");
    }

    #[test]
    fn create_sync_snapshot_persists_atomic_snap_sync_row_with_tenant_isolation() {
        let dir = tempdir().expect("tempdir");
        let pool = open_test_pool(dir.path());
        let mut conn = pool.connection().expect("conn");
        let pid = Uuid::new_v4().to_string();
        seed_project(&conn, "tenant-alpha", &pid);

        let rec = create_sync_snapshot(
            &mut conn,
            &CreateSyncSnapshotInput {
                tenant_id: "tenant-alpha".to_string(),
                project_id: pid.clone(),
                label: "Project Sync: Primary Accent & Radius".to_string(),
                description: "Refactored 3 screens and updated 04_DESIGN_TOKENS.md".to_string(),
                trigger: Some("project_sync".to_string()),
                version_tag: None,
                parent_snapshot_id: None,
                proposal_id: None,
                files: vec![
                    SyncSnapshotFileEntry {
                        path: ".cowok-design/specs/04_DESIGN_TOKENS.md".to_string(),
                        content: "# 04 Design Tokens\n--action-primary: #1D4ED8;\n".to_string(),
                        sha256: None,
                        size_bytes: None,
                    },
                    SyncSnapshotFileEntry {
                        path: "screens/dashboard.html".to_string(),
                        content: "<main data-ff-id=\"root\">Dashboard</main>".to_string(),
                        sha256: None,
                        size_bytes: None,
                    },
                ],
            },
        )
        .expect("create_sync_snapshot");

        assert!(rec.id.starts_with(SYNC_SNAPSHOT_ID_PREFIX));
        assert!(rec.snapshot_tag.starts_with(SYNC_SNAPSHOT_ID_PREFIX));
        assert_eq!(rec.files_count, 2);
        assert_eq!(rec.tree_sha256.len(), 64);

        let loaded = get_sync_snapshot(&conn, "tenant-alpha", &pid, &rec.id)
            .expect("query")
            .expect("snapshot exists");
        assert_eq!(loaded.id, rec.id);
        assert_eq!(loaded.tree_sha256, rec.tree_sha256);

        let cross_tenant =
            get_sync_snapshot(&conn, "tenant-beta", &pid, &rec.id).expect("cross-tenant query");
        assert!(cross_tenant.is_none());
    }

    #[test]
    fn create_sync_snapshot_rejects_path_traversal() {
        let dir = tempdir().expect("tempdir");
        let pool = open_test_pool(dir.path());
        let mut conn = pool.connection().expect("conn");
        let pid = Uuid::new_v4().to_string();
        seed_project(&conn, "tenant-alpha", &pid);

        let err = create_sync_snapshot(
            &mut conn,
            &CreateSyncSnapshotInput {
                tenant_id: "tenant-alpha".to_string(),
                project_id: pid,
                label: "Bad Path".to_string(),
                description: String::new(),
                trigger: None,
                version_tag: None,
                parent_snapshot_id: None,
                proposal_id: None,
                files: vec![SyncSnapshotFileEntry {
                    path: "../escape.md".to_string(),
                    content: "nope".to_string(),
                    sha256: None,
                    size_bytes: None,
                }],
            },
        )
        .unwrap_err();
        assert!(matches!(err, HarnessError::PathTraversalDenied { .. }));
    }
}
