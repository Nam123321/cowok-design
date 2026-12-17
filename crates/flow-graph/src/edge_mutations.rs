// @story 04.1
// @implements AC-04, AC-06, AC-07, AC-08
use chrono::Utc;
use rusqlite::{params, OptionalExtension, Transaction};
use spec_registry::map_sqlite_error;
use uuid::Uuid;

use crate::cycle_detection::{ensure_not_self_loop, validate_acyclic_dag};
use crate::models::{
    validate_write_portal_key, CreateFlowTransitionInput, DeleteFlowTransitionResult,
    FlowServiceError, FlowTransitionDto, UpdateFlowTransitionInput,
};
use crate::queries::{
    ensure_project_and_graph_for_portal_in_session, load_graph_header_by_id_in_tx,
    load_node_graph_id_in_tx, load_nodes_for_graph_in_tx, load_transition_graph_id_in_tx,
    load_transitions_for_graph_in_tx, map_transition_row, resolve_effective_session_scope_in_tx,
    validate_flow_type,
};

pub(crate) fn load_transition_by_id_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
) -> Result<Option<FlowTransitionDto>, FlowServiceError> {
    tx.query_row(
        "SELECT id, tenant_id, project_id, source_node_id, target_node_id, flow_type, \
                trigger_event, guard_condition, version, created_at, updated_at, \
                source_cta_ff_id, max_loop_iterations, revision \
         FROM flow_edges WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![transition_id, tenant_id, project_id],
        map_transition_row,
    )
    .optional()
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_transition_by_id")))
}

pub(crate) fn insert_transition_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    input: &CreateFlowTransitionInput,
    verify_dag: bool,
    bump_graph: bool,
) -> Result<FlowTransitionDto, FlowServiceError> {
    ensure_not_self_loop(&input.source_node_id, &input.target_node_id)?;
    let flow_type = validate_flow_type(input.flow_type.trim())?;
    let trigger_event = input.trigger_event.trim();
    if trigger_event.is_empty() {
        return Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            "triggerEvent is required",
        ));
    }

    if flow_type == "loopback" {
        if !(1..=10).contains(&input.max_loop_iterations) {
            return Err(FlowServiceError::new(
                400,
                "VALIDATION_ERROR",
                format!(
                    "maxLoopIterations must be between 1 and 10, got {}",
                    input.max_loop_iterations
                ),
            ));
        }
        if input.allow_confirmed_loopback != Some(true) {
            return Err(FlowServiceError::new(
                422,
                "UNCONFIRMED_LOOPBACK",
                "Loopback transition requires explicit allowConfirmedLoopback: true confirmation",
            ));
        }
    }
    if let Some(ref cta) = input.source_cta_ff_id {
        if cta.trim().is_empty() {
            return Err(FlowServiceError::new(
                400,
                "VALIDATION_ERROR",
                "sourceCtaFfId cannot be empty string",
            ));
        }
    }

    let src_gid = load_node_graph_id_in_tx(tx, tenant_id, project_id, input.source_node_id.trim())?;
    let dst_gid = load_node_graph_id_in_tx(tx, tenant_id, project_id, input.target_node_id.trim())?;
    let (Some(src_gid), Some(dst_gid)) = (src_gid, dst_gid) else {
        return Err(FlowServiceError::new(
            422,
            "INVALID_NODE_REFERENCE",
            "sourceNodeId and targetNodeId must exist in the same tenant and project",
        ));
    };
    if src_gid != dst_gid {
        return Err(FlowServiceError::new(
            422,
            "CROSS_PORTAL_EDGE",
            "Cannot link nodes belonging to different portals",
        ));
    }
    if let Some(ref pk) = validate_write_portal_key(input.portal_key.as_deref())? {
        let effective_sid = resolve_effective_session_scope_in_tx(
            tx,
            tenant_id,
            project_id,
            input.session_id.as_deref(),
        )?;
        let sid_opt = (!effective_sid.is_empty()).then_some(effective_sid.as_str());
        let req_hdr = ensure_project_and_graph_for_portal_in_session(
            tx, tenant_id, project_id, sid_opt, pk, None, false,
        )?;
        if req_hdr.id != src_gid {
            return Err(FlowServiceError::new(
                422,
                "CROSS_PORTAL_EDGE",
                format!("Endpoints do not belong to portal '{pk}'"),
            ));
        }
    }
    let hdr = load_graph_header_by_id_in_tx(tx, tenant_id, project_id, &src_gid)?;

    let edge_id = match &input.id {
        Some(raw) if !raw.trim().is_empty() => Uuid::parse_str(raw.trim())
            .map_err(|_| {
                FlowServiceError::new(
                    400,
                    "VALIDATION_ERROR",
                    "transition id must be a valid UUID",
                )
            })?
            .to_string(),
        _ => Uuid::new_v4().to_string(),
    };
    let now_ms = Utc::now().timestamp_millis();

    tx.execute(
        "INSERT INTO flow_edges ( \
            id, graph_id, tenant_id, project_id, source_node_id, target_node_id, \
            flow_type, trigger_event, guard_condition, version, source_cta_ff_id, max_loop_iterations, revision, created_at, updated_at \
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?11, ?12, ?13, ?13)",
        params![
            edge_id,
            hdr.id,
            tenant_id,
            project_id,
            input.source_node_id.trim(),
            input.target_node_id.trim(),
            flow_type,
            trigger_event,
            input.guard_condition,
            input.source_cta_ff_id.as_deref().map(str::trim),
            input.max_loop_iterations,
            input.revision.max(1),
            now_ms
        ],
    )
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "insert_flow_edge")))?;

    if verify_dag {
        assert_graph_acyclic_in_tx(tx, tenant_id, project_id, &hdr.id)?;
    }
    if bump_graph {
        tx.execute(
            "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
            params![now_ms, hdr.id],
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "bump_edge_create_gv")))?;
    }

    load_transition_by_id_in_tx(tx, tenant_id, project_id, &edge_id)?.ok_or_else(|| {
        FlowServiceError::new(404, "ENTITY_NOT_FOUND", "Inserted transition missing")
    })
}

pub(crate) fn update_transition_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
    input: &UpdateFlowTransitionInput,
    verify_dag: bool,
    bump_graph: bool,
) -> Result<FlowTransitionDto, FlowServiceError> {
    let existing = load_transition_by_id_in_tx(tx, tenant_id, project_id, transition_id)?
        .ok_or_else(|| {
            FlowServiceError::new(
                404,
                "ENTITY_NOT_FOUND",
                format!("Transition '{transition_id}' not found"),
            )
        })?;
    let edge_gid = load_transition_graph_id_in_tx(tx, tenant_id, project_id, transition_id)?
        .ok_or_else(|| {
            FlowServiceError::new(
                404,
                "ENTITY_NOT_FOUND",
                format!("Transition '{transition_id}' not found"),
            )
        })?;
    let hdr = load_graph_header_by_id_in_tx(tx, tenant_id, project_id, &edge_gid)?;

    let exp_v = input.expected_version.unwrap_or(existing.version);
    if existing.version != exp_v {
        return Err(FlowServiceError::new(
            409,
            "STALE_EDGE_VERSION",
            format!(
                "Transition '{transition_id}' version mismatch (expected {exp_v}, actual {})",
                existing.version
            ),
        ));
    }
    if let Some(exp_rev) = input.expected_revision {
        if existing.revision != exp_rev {
            return Err(FlowServiceError::new(
                409,
                "STALE_REVISION",
                format!(
                    "Transition '{transition_id}' revision mismatch (expected {exp_rev}, actual {})",
                    existing.revision
                ),
            ));
        }
    }

    let (src_id, dst_id) = if input.reversed.unwrap_or(false) {
        (
            existing.target_node_id.clone(),
            existing.source_node_id.clone(),
        )
    } else {
        (
            existing.source_node_id.clone(),
            existing.target_node_id.clone(),
        )
    };
    ensure_not_self_loop(&src_id, &dst_id)?;

    let flow_type = validate_flow_type(
        input
            .flow_type
            .as_deref()
            .unwrap_or(&existing.flow_type)
            .trim(),
    )?;
    let max_loop_iter = input
        .max_loop_iterations
        .unwrap_or(existing.max_loop_iterations);
    if flow_type == "loopback" {
        if !(1..=10).contains(&max_loop_iter) {
            return Err(FlowServiceError::new(
                400,
                "VALIDATION_ERROR",
                format!("maxLoopIterations must be between 1 and 10, got {max_loop_iter}"),
            ));
        }
        if input.allow_confirmed_loopback != Some(true) && existing.flow_type != "loopback" {
            return Err(FlowServiceError::new(
                422,
                "UNCONFIRMED_LOOPBACK",
                "Loopback transition requires explicit allowConfirmedLoopback: true confirmation",
            ));
        }
    }
    let source_cta_id = match &input.source_cta_ff_id {
        Some(opt) => opt.as_deref().map(str::trim).map(str::to_string),
        None => existing.source_cta_ff_id.clone(),
    };
    if let Some(ref cta) = source_cta_id {
        if cta.trim().is_empty() {
            return Err(FlowServiceError::new(
                400,
                "VALIDATION_ERROR",
                "sourceCtaFfId cannot be empty string",
            ));
        }
    }
    let trigger_event = input
        .trigger_event
        .as_deref()
        .unwrap_or(&existing.trigger_event)
        .trim();
    if trigger_event.is_empty() {
        return Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            "triggerEvent cannot be empty",
        ));
    }
    let guard_cond = match &input.guard_condition {
        Some(inner) => inner.clone(),
        None => existing.guard_condition.clone(),
    };
    let now_ms = Utc::now().timestamp_millis();

    tx.execute(
        "UPDATE flow_edges SET source_node_id = ?1, target_node_id = ?2, flow_type = ?3, \
         trigger_event = ?4, guard_condition = ?5, source_cta_ff_id = ?6, max_loop_iterations = ?7, \
         version = version + 1, revision = revision + 1, updated_at = ?8 \
         WHERE id = ?9 AND tenant_id = ?10 AND project_id = ?11 AND version = ?12",
        params![
            src_id,
            dst_id,
            flow_type,
            trigger_event,
            guard_cond,
            source_cta_id,
            max_loop_iter,
            now_ms,
            transition_id,
            tenant_id,
            project_id,
            exp_v
        ],
    )
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "update_flow_edge")))?;

    if verify_dag {
        assert_graph_acyclic_in_tx(tx, tenant_id, project_id, &hdr.id)?;
    }
    if bump_graph {
        tx.execute(
            "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
            params![now_ms, hdr.id],
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "bump_edge_update_gv")))?;
    }

    load_transition_by_id_in_tx(tx, tenant_id, project_id, transition_id)?
        .ok_or_else(|| FlowServiceError::new(404, "ENTITY_NOT_FOUND", "Updated transition missing"))
}

pub(crate) fn delete_transition_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
    expected_version: Option<i64>,
    bump_graph: bool,
) -> Result<DeleteFlowTransitionResult, FlowServiceError> {
    let existing = load_transition_by_id_in_tx(tx, tenant_id, project_id, transition_id)?
        .ok_or_else(|| {
            FlowServiceError::new(
                404,
                "ENTITY_NOT_FOUND",
                format!("Transition '{transition_id}' not found"),
            )
        })?;
    let edge_gid = load_transition_graph_id_in_tx(tx, tenant_id, project_id, transition_id)?
        .ok_or_else(|| {
            FlowServiceError::new(
                404,
                "ENTITY_NOT_FOUND",
                format!("Transition '{transition_id}' not found"),
            )
        })?;
    let hdr = load_graph_header_by_id_in_tx(tx, tenant_id, project_id, &edge_gid)?;

    if let Some(exp_v) = expected_version {
        if existing.version != exp_v {
            return Err(FlowServiceError::new(
                409,
                "STALE_EDGE_VERSION",
                format!(
                    "Transition '{transition_id}' version mismatch (expected {exp_v}, actual {})",
                    existing.version
                ),
            ));
        }
    }

    tx.execute(
        "DELETE FROM flow_edges WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![transition_id, tenant_id, project_id],
    )
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "delete_flow_edge")))?;

    let next_gv = if bump_graph {
        let now_ms = Utc::now().timestamp_millis();
        tx.execute(
            "UPDATE flow_graphs SET version = version + 1, revision = revision + 1, updated_at = ?1 WHERE id = ?2",
            params![now_ms, hdr.id],
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "bump_edge_delete_gv")))?;
        hdr.version + 1
    } else {
        hdr.version
    };

    Ok(DeleteFlowTransitionResult {
        success: true,
        id: transition_id.to_string(),
        graph_version: next_gv,
    })
}

pub(crate) fn assert_graph_acyclic_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    graph_id: &str,
) -> Result<(), FlowServiceError> {
    let nodes = load_nodes_for_graph_in_tx(tx, tenant_id, project_id, graph_id)?;
    let edges = load_transitions_for_graph_in_tx(tx, tenant_id, project_id, graph_id)?;
    let node_ids: Vec<String> = nodes.into_iter().map(|n| n.id).collect();
    let edge_pairs: Vec<(String, String)> = edges
        .into_iter()
        .filter(|e| e.flow_type != "loopback")
        .map(|e| (e.source_node_id, e.target_node_id))
        .collect();
    validate_acyclic_dag(&node_ids, &edge_pairs)
}
