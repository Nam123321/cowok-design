// @story 04.1
// @implements AC-03, AC-04, AC-05, AC-06, AC-07, AC-08
//! Authoritative 2D Flow DAG Persistence & Topological Validation Engine (`crates/flow-graph`)
//! backed by `crates/spec-registry` SQLite WAL (`PD-01 = A`).

pub mod cycle_detection;
pub mod deploy_draft;
pub mod edge_case_detector;
mod edge_mutations;
pub mod layout_sugiyama;
pub mod models;
mod mutations;
mod node_batch;
mod queries;
pub mod synthesizer;

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chrono::Utc;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use spec_registry::{is_sqlite_busy_or_locked, map_sqlite_error, SqlitePool};

pub use cycle_detection::{ensure_not_self_loop, normalize_coord, validate_acyclic_dag};
pub use deploy_draft::compute_canonical_draft_sha256;
pub use layout_sugiyama::compute_sugiyama_positions;
pub use models::{
    BatchPositionItem, BatchUpdatePositionsInput, BatchUpdatePositionsResult, CreateFlowNodeInput,
    CreateFlowPortalInput, CreateFlowTransitionInput, DeleteFlowNodeResult,
    DeleteFlowTransitionResult, DeployFlowDraftInput, DraftNodeDeleteItem, DraftNodeUpdateItem,
    DraftTransitionDeleteItem, DraftTransitionUpdateItem, FlowGraphSnapshotDto, FlowNodeDto,
    FlowPortalSummaryDto, FlowServiceError, FlowTransitionDto, UpdateFlowNodeInput,
    UpdateFlowTransitionInput,
};
pub use queries::resolve_effective_portal_key;

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Executes a read-only `DEFERRED` transaction on a single SQLite WAL connection.
fn with_deferred_tx<T, F>(pool: &SqlitePool, op: F) -> Result<T, FlowServiceError>
where
    F: FnOnce(&Transaction<'_>) -> Result<T, FlowServiceError>,
{
    let mut conn = pool.connection().map_err(FlowServiceError::from_harness)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Deferred)
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "begin_deferred_flow")))?;
    let out = op(&tx)?;
    tx.commit()
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "commit_deferred_flow")))?;
    Ok(out)
}

/// Executes a serialized `BEGIN IMMEDIATE` write transaction on a single SQLite WAL connection
/// with `25ms/50ms/100ms` jittered retry bounded strictly within `<= 5,000ms` total wall-clock time.
fn with_immediate_tx<T, F>(pool: &SqlitePool, mut op: F) -> Result<T, FlowServiceError>
where
    F: FnMut(&Transaction<'_>) -> Result<T, FlowServiceError>,
{
    const BACKOFF_MS: [u64; 3] = [25, 50, 100];
    const MAX_WALL_MS: u128 = 5_000;
    let started = Instant::now();
    let mut attempt = 0usize;

    let mut conn = pool.connection().map_err(FlowServiceError::from_harness)?;
    loop {
        match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
            Ok(tx) => {
                let res = op(&tx)?;
                tx.commit().map_err(|e| {
                    FlowServiceError::from_harness(map_sqlite_error(e, "commit_immediate_flow"))
                })?;
                return Ok(res);
            }
            Err(err) => {
                let elapsed = started.elapsed().as_millis();
                if is_sqlite_busy_or_locked(&err)
                    && attempt < BACKOFF_MS.len()
                    && elapsed < MAX_WALL_MS
                {
                    let jitter = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| u64::from(d.subsec_nanos() % 16))
                        .unwrap_or(0);
                    let sleep_ms =
                        (BACKOFF_MS[attempt] + jitter).min((MAX_WALL_MS - elapsed) as u64);
                    attempt += 1;
                    if sleep_ms > 0 {
                        std::thread::sleep(Duration::from_millis(sleep_ms));
                    }
                    continue;
                }
                return Err(FlowServiceError::from_harness(map_sqlite_error(
                    err,
                    "begin_immediate_flow",
                )));
            }
        }
    }
}

pub fn get_snapshot(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
) -> Result<FlowGraphSnapshotDto, FlowServiceError> {
    get_snapshot_for_portal(pool, tenant_id, project_id, None)
}

pub fn get_snapshot_for_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
) -> Result<FlowGraphSnapshotDto, FlowServiceError> {
    get_snapshot_for_portal_in_session(pool, tenant_id, project_id, None, portal_key)
}

pub fn get_snapshot_for_portal_in_session(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
    portal_key: Option<&str>,
) -> Result<FlowGraphSnapshotDto, FlowServiceError> {
    with_deferred_tx(pool, |tx| {
        queries::load_snapshot_for_portal_in_session_in_tx(
            tx, tenant_id, project_id, session_id, portal_key, false,
        )
    })
}

pub fn create_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    input: &CreateFlowPortalInput,
) -> Result<FlowPortalSummaryDto, FlowServiceError> {
    let clean_key = models::validate_portal_key(&input.portal_key)?;
    let title_trimmed = input.title.trim();
    if title_trimmed.is_empty() || title_trimmed.len() > 80 {
        return Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            "Portal title must be 1..80 characters",
        ));
    }
    let clean_title = title_trimmed.to_string();
    with_immediate_tx(pool, |tx| {
        let _proj_exists: i64 = tx
            .query_row(
                "SELECT 1 FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
                params![project_id, tenant_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "check_create_portal_proj")))?
            .ok_or_else(|| {
                FlowServiceError::new(
                    404,
                    "PROJECT_NOT_FOUND",
                    format!("Project '{project_id}' was not found"),
                )
            })?;
        let effective_sid = queries::resolve_effective_session_scope_in_tx(
            tx,
            tenant_id,
            project_id,
            input.session_id.as_deref(),
        )?;
        let sid_opt = (!effective_sid.is_empty()).then_some(effective_sid.as_str());
        let duplicate: Option<String> = tx
            .query_row(
                "SELECT id FROM flow_graphs WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 AND portal_key = ?4",
                params![tenant_id, project_id, effective_sid, clean_key],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "check_duplicate_portal")))?;
        if duplicate.is_some() {
            return Err(FlowServiceError::new(
                409,
                "PORTAL_ALREADY_EXISTS",
                format!("Portal '{clean_key}' already exists in project '{project_id}'"),
            ));
        }
        let hdr = queries::ensure_project_and_graph_for_portal_in_session(
            tx,
            tenant_id,
            project_id,
            sid_opt,
            &clean_key,
            Some(&clean_title),
            true,
        )?;
        let node_count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3",
                params![tenant_id, project_id, hdr.id],
                |r| r.get(0),
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "count_portal_nodes")))?;
        Ok(FlowPortalSummaryDto {
            portal_key: clean_key.clone(),
            title: clean_title.clone(),
            graph_id: hdr.id,
            node_count,
        })
    })
}

pub fn list_nodes(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
) -> Result<Vec<FlowNodeDto>, FlowServiceError> {
    list_nodes_for_portal(pool, tenant_id, project_id, None)
}

pub fn list_nodes_for_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
) -> Result<Vec<FlowNodeDto>, FlowServiceError> {
    list_nodes_for_portal_in_session(pool, tenant_id, project_id, None, portal_key)
}

pub fn list_nodes_for_portal_in_session(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
    portal_key: Option<&str>,
) -> Result<Vec<FlowNodeDto>, FlowServiceError> {
    with_deferred_tx(pool, |tx| {
        let snap = queries::load_snapshot_for_portal_in_session_in_tx(
            tx, tenant_id, project_id, session_id, portal_key, false,
        )?;
        Ok(snap.nodes)
    })
}

pub fn create_node(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    input: &CreateFlowNodeInput,
) -> Result<FlowNodeDto, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        let _proj_check = queries::ensure_project_and_graph(tx, tenant_id, project_id, false)?;
        let effective_sid = queries::resolve_effective_session_scope_in_tx(
            tx,
            tenant_id,
            project_id,
            input.session_id.as_deref(),
        )?;
        let sid_opt = (!effective_sid.is_empty()).then_some(effective_sid.as_str());
        let explicit_portal = models::validate_write_portal_key(input.portal_key.as_deref())?;
        let target_portal = match explicit_portal {
            Some(pk) => pk,
            None => {
                let portals = queries::list_project_portals_for_session_in_tx(
                    tx, tenant_id, project_id, sid_opt,
                )?;
                if portals.len() > 1 {
                    return Err(FlowServiceError::new(
                        400,
                        "PORTAL_KEY_REQUIRED",
                        "Multi-portal project requires explicit portalKey when creating a node",
                    ));
                }
                portals
                    .into_iter()
                    .next()
                    .map(|p| p.portal_key)
                    .unwrap_or_else(|| "default".to_string())
            }
        };
        let allow_create = target_portal == "default";
        let hdr = queries::ensure_project_and_graph_for_portal_in_session(
            tx,
            tenant_id,
            project_id,
            sid_opt,
            &target_portal,
            None,
            allow_create,
        )?;
        if hdr.id.starts_with("virtual-") {
            return Err(FlowServiceError::new(
                404,
                "PORTAL_NOT_FOUND",
                format!("Portal '{target_portal}' was not found in project '{project_id}'"),
            ));
        }
        let now_ms = Utc::now().timestamp_millis();
        let nid = mutations::insert_node_in_tx(tx, tenant_id, project_id, &hdr.id, input, now_ms)?;
        tx.execute(
            "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
            params![now_ms, hdr.id],
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "bump_create_node_gv")))?;
        queries::load_node_by_id_in_tx(tx, tenant_id, project_id, &nid)?
            .ok_or_else(|| FlowServiceError::new(404, "ENTITY_NOT_FOUND", "Created node missing"))
    })
}

pub fn update_node(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    node_id: &str,
    input: &UpdateFlowNodeInput,
) -> Result<FlowNodeDto, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        mutations::apply_node_patch_in_tx(tx, tenant_id, project_id, node_id, input, true)
    })
}

pub fn batch_update_positions(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    input: &BatchUpdatePositionsInput,
) -> Result<BatchUpdatePositionsResult, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        mutations::batch_positions_in_tx(
            tx,
            tenant_id,
            project_id,
            input.session_id.as_deref(),
            input.portal_key.as_deref(),
            &input.positions,
            true,
        )
    })
}

pub fn delete_node(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    node_id: &str,
    expected_version: Option<i64>,
    expected_graph_version: Option<i64>,
) -> Result<DeleteFlowNodeResult, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        mutations::delete_node_in_tx(
            tx,
            tenant_id,
            project_id,
            node_id,
            expected_version,
            expected_graph_version,
            true,
        )
    })
}

pub fn list_transitions(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
) -> Result<Vec<FlowTransitionDto>, FlowServiceError> {
    list_transitions_for_portal(pool, tenant_id, project_id, None)
}

pub fn list_transitions_for_portal(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
) -> Result<Vec<FlowTransitionDto>, FlowServiceError> {
    list_transitions_for_portal_in_session(pool, tenant_id, project_id, None, portal_key)
}

pub fn list_transitions_for_portal_in_session(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
    portal_key: Option<&str>,
) -> Result<Vec<FlowTransitionDto>, FlowServiceError> {
    with_deferred_tx(pool, |tx| {
        let snap = queries::load_snapshot_for_portal_in_session_in_tx(
            tx, tenant_id, project_id, session_id, portal_key, false,
        )?;
        Ok(snap.transitions)
    })
}

pub fn create_transition(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    input: &CreateFlowTransitionInput,
) -> Result<FlowTransitionDto, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        edge_mutations::insert_transition_in_tx(tx, tenant_id, project_id, input, true, true)
    })
}

pub fn update_transition(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
    input: &UpdateFlowTransitionInput,
) -> Result<FlowTransitionDto, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        edge_mutations::update_transition_in_tx(
            tx,
            tenant_id,
            project_id,
            transition_id,
            input,
            true,
            true,
        )
    })
}

pub fn delete_transition(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
    expected_version: Option<i64>,
) -> Result<DeleteFlowTransitionResult, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        edge_mutations::delete_transition_in_tx(
            tx,
            tenant_id,
            project_id,
            transition_id,
            expected_version,
            true,
        )
    })
}

pub fn deploy_draft(
    pool: &SqlitePool,
    tenant_id: &str,
    project_id: &str,
    input: &DeployFlowDraftInput,
) -> Result<FlowGraphSnapshotDto, FlowServiceError> {
    with_immediate_tx(pool, |tx| {
        deploy_draft::deploy_draft_in_tx(tx, tenant_id, project_id, input)
    })
}
