// @story 04.1
// @implements AC-03, AC-04, AC-06, AC-07, AC-08
use chrono::Utc;
use rusqlite::{params, OptionalExtension, Transaction};
use spec_registry::map_sqlite_error;
use uuid::Uuid;

use crate::models::{
    normalize_fixture_ref, normalize_viewport_preset, validate_portal_key, CreateFlowNodeInput,
    FlowGraphSnapshotDto, FlowNodeDto, FlowPortalSummaryDto, FlowServiceError, FlowTransitionDto,
    MAX_FIXTURE_JSON_BYTES,
};

#[derive(Debug, Clone)]
pub(crate) struct GraphHeader {
    pub id: String,
    pub version: i64,
    pub layout_version: i64,
    pub revision: i64,
}

pub(crate) fn validate_node_type(node_type: &str) -> Result<&str, FlowServiceError> {
    match node_type {
        "screen" | "modal" | "condition" | "action" => Ok(node_type),
        other => Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            format!("Invalid nodeType '{other}' (expected screen|modal|condition|action)"),
        )),
    }
}

pub(crate) fn validate_flow_type(flow_type: &str) -> Result<&str, FlowServiceError> {
    match flow_type {
        "main" | "if_else" | "if_not" | "loopback" => Ok(flow_type),
        other => Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            format!("Invalid flowType '{other}' (expected main|if_else|if_not|loopback)"),
        )),
    }
}

pub(crate) fn validate_node_payload(input: &CreateFlowNodeInput) -> Result<(), FlowServiceError> {
    if input.screen_key.trim().is_empty()
        || input.title.trim().is_empty()
        || input.title.trim().chars().count() > 100
    {
        return Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            "screenKey and title (1..=100 chars) are required",
        ));
    }
    validate_node_type(input.node_type.trim())?;
    normalize_fixture_ref(&input.fixture_ref)?;
    normalize_viewport_preset(&input.viewport_preset)?;
    if input.fixture_json.len() > MAX_FIXTURE_JSON_BYTES {
        return Err(FlowServiceError::new(
            400,
            "VALIDATION_ERROR",
            format!("fixtureJson exceeds maximum size of {MAX_FIXTURE_JSON_BYTES} bytes"),
        ));
    }
    Ok(())
}

/// Verifies `(tenant_id, project_id)` exists in `projects` (returning uniform `404 PROJECT_NOT_FOUND`
/// on foreign or missing project) and returns the default `flow_graphs` header, creating it if absent.
pub(crate) fn ensure_project_and_graph(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    allow_create: bool,
) -> Result<GraphHeader, FlowServiceError> {
    ensure_project_and_graph_for_portal(tx, tenant_id, project_id, "default", None, allow_create)
}

pub(crate) fn ensure_project_and_graph_for_portal(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    portal_key: &str,
    title_override: Option<&str>,
    allow_create: bool,
) -> Result<GraphHeader, FlowServiceError> {
    let exists: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![project_id, tenant_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "check_project_tenant")))?;

    if exists.is_none() {
        return Err(FlowServiceError::new(
            404,
            "PROJECT_NOT_FOUND",
            format!("Project '{project_id}' was not found"),
        ));
    }

    let clean_key = if portal_key.trim().is_empty() {
        "default".to_string()
    } else {
        validate_portal_key(portal_key)?
    };

    let header_opt: Option<GraphHeader> = tx
        .query_row(
            "SELECT id, version, layout_version, COALESCE(revision, 1) FROM flow_graphs \
             WHERE tenant_id = ?1 AND project_id = ?2 AND portal_key = ?3",
            params![tenant_id, project_id, clean_key],
            |r| {
                Ok(GraphHeader {
                    id: r.get(0)?,
                    version: r.get(1)?,
                    layout_version: r.get(2)?,
                    revision: r.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_flow_graph")))?;

    if let Some(hdr) = header_opt {
        return Ok(hdr);
    }
    if !allow_create {
        return Ok(GraphHeader {
            id: format!("virtual-{project_id}-{clean_key}"),
            version: 1,
            layout_version: 1,
            revision: 1,
        });
    }

    let gid = Uuid::new_v4().to_string();
    let now_ms = Utc::now().timestamp_millis();
    let graph_title = title_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if clean_key == "default" {
                "Default Flow"
            } else {
                &clean_key
            }
        });
    tx.execute(
        "INSERT INTO flow_graphs (id, tenant_id, project_id, portal_key, title, version, layout_version, revision, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, 1, ?6)",
        params![gid, tenant_id, project_id, clean_key, graph_title, now_ms],
    )
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "insert_portal_flow_graph")))?;

    Ok(GraphHeader {
        id: gid,
        version: 1,
        layout_version: 1,
        revision: 1,
    })
}

pub(crate) fn list_project_portals_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
) -> Result<Vec<FlowPortalSummaryDto>, FlowServiceError> {
    let mut stmt = tx
        .prepare(
            "SELECT fg.portal_key, fg.title, fg.id, COUNT(fn.id) AS node_count \
             FROM flow_graphs fg \
             LEFT JOIN flow_nodes fn ON fn.graph_id = fg.id AND fn.tenant_id = fg.tenant_id AND fn.project_id = fg.project_id \
             WHERE fg.tenant_id = ?1 AND fg.project_id = ?2 \
             GROUP BY fg.id \
             ORDER BY CASE WHEN fg.portal_key = 'default' THEN 0 ELSE 1 END, fg.updated_at ASC, fg.id ASC",
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prepare_list_portals")))?;
    let rows = stmt
        .query_map(params![tenant_id, project_id], |r| {
            Ok(FlowPortalSummaryDto {
                portal_key: r.get(0)?,
                title: r.get(1)?,
                graph_id: r.get(2)?,
                node_count: r.get(3)?,
            })
        })
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "query_list_portals")))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(
            r.map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "read_portal_row")))?,
        );
    }
    Ok(out)
}

pub(crate) fn load_node_by_id_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    node_id: &str,
) -> Result<Option<FlowNodeDto>, FlowServiceError> {
    tx.query_row(
        "SELECT id, tenant_id, project_id, portal_id, screen_key, title, node_type, \
                route_path, component_entry_path, fixture_ref, fixture_json, note, \
                viewport_preset, pos_x, pos_y, version, layout_version, created_at, updated_at, \
                portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision \
         FROM flow_nodes WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![node_id, tenant_id, project_id],
        map_node_row,
    )
    .optional()
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_node_by_id")))
}

pub(crate) fn load_node_graph_id_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    node_id: &str,
) -> Result<Option<String>, FlowServiceError> {
    tx.query_row(
        "SELECT graph_id FROM flow_nodes WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![node_id, tenant_id, project_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_node_graph_id")))
}

pub(crate) fn load_transition_graph_id_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    transition_id: &str,
) -> Result<Option<String>, FlowServiceError> {
    tx.query_row(
        "SELECT graph_id FROM flow_edges WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![transition_id, tenant_id, project_id],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_transition_graph_id")))
}

pub(crate) fn load_graph_header_by_id_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    graph_id: &str,
) -> Result<GraphHeader, FlowServiceError> {
    tx.query_row(
        "SELECT id, version, layout_version, COALESCE(revision, 1) FROM flow_graphs \
         WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
        params![graph_id, tenant_id, project_id],
        |r| {
            Ok(GraphHeader {
                id: r.get(0)?,
                version: r.get(1)?,
                layout_version: r.get(2)?,
                revision: r.get(3)?,
            })
        },
    )
    .optional()
    .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "load_graph_header_by_id")))?
    .ok_or_else(|| {
        FlowServiceError::new(
            404,
            "GRAPH_NOT_FOUND",
            format!("Flow graph '{graph_id}' not found"),
        )
    })
}

pub(crate) fn load_transitions_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
) -> Result<Vec<FlowTransitionDto>, FlowServiceError> {
    let mut stmt = tx
        .prepare(
            "SELECT id, tenant_id, project_id, source_node_id, target_node_id, flow_type, \
                    trigger_event, guard_condition, version, created_at, updated_at, \
                    source_cta_ff_id, max_loop_iterations, revision \
             FROM flow_edges WHERE tenant_id = ?1 AND project_id = ?2 ORDER BY created_at ASC, id ASC",
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prepare_load_edges")))?;

    let rows = stmt
        .query_map(params![tenant_id, project_id], map_transition_row)
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "query_load_edges")))?;

    let mut out = Vec::new();
    for r in rows {
        out.push(
            r.map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "read_edge_row")))?,
        );
    }
    Ok(out)
}

pub(crate) fn load_nodes_for_graph_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    graph_id: &str,
) -> Result<Vec<FlowNodeDto>, FlowServiceError> {
    let mut stmt = tx
        .prepare(
            "SELECT id, tenant_id, project_id, portal_id, screen_key, title, node_type, \
                    route_path, component_entry_path, fixture_ref, fixture_json, note, \
                    viewport_preset, pos_x, pos_y, version, layout_version, created_at, updated_at, \
                    portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision \
             FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3 ORDER BY created_at ASC, id ASC",
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prepare_load_nodes_graph")))?;
    let rows = stmt
        .query_map(params![tenant_id, project_id, graph_id], map_node_row)
        .map_err(|e| {
            FlowServiceError::from_harness(map_sqlite_error(e, "query_load_nodes_graph"))
        })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| {
            FlowServiceError::from_harness(map_sqlite_error(e, "read_node_graph_row"))
        })?);
    }
    Ok(out)
}

pub(crate) fn load_transitions_for_graph_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    graph_id: &str,
) -> Result<Vec<FlowTransitionDto>, FlowServiceError> {
    let mut stmt = tx
        .prepare(
            "SELECT id, tenant_id, project_id, source_node_id, target_node_id, flow_type, \
                    trigger_event, guard_condition, version, created_at, updated_at, \
                    source_cta_ff_id, max_loop_iterations, revision \
             FROM flow_edges \
             WHERE tenant_id = ?1 AND project_id = ?2 \
               AND source_node_id IN (SELECT id FROM flow_nodes WHERE graph_id = ?3 AND tenant_id = ?1 AND project_id = ?2) \
               AND target_node_id IN (SELECT id FROM flow_nodes WHERE graph_id = ?3 AND tenant_id = ?1 AND project_id = ?2) \
             ORDER BY created_at ASC, id ASC",
        )
        .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prepare_load_edges_graph")))?;
    let rows = stmt
        .query_map(params![tenant_id, project_id, graph_id], map_transition_row)
        .map_err(|e| {
            FlowServiceError::from_harness(map_sqlite_error(e, "query_load_edges_graph"))
        })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| {
            FlowServiceError::from_harness(map_sqlite_error(e, "read_edge_graph_row"))
        })?);
    }
    Ok(out)
}

pub(crate) fn load_snapshot_for_portal_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
    allow_create: bool,
) -> Result<FlowGraphSnapshotDto, FlowServiceError> {
    let trimmed_portal = portal_key.map(str::trim).filter(|s| !s.is_empty());
    let req_all = trimmed_portal.is_some_and(|k| k.eq_ignore_ascii_case("all"));

    if req_all {
        let project_exists: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
                params![project_id, tenant_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "check_project_all")))?;
        if project_exists.is_none() {
            return Err(FlowServiceError::new(
                404,
                "PROJECT_NOT_FOUND",
                format!("Project '{project_id}' was not found"),
            ));
        }
        let available_portals = list_project_portals_in_tx(tx, tenant_id, project_id)?;
        let graph_portal_map: std::collections::HashMap<String, String> = available_portals
            .iter()
            .map(|p| (p.graph_id.clone(), p.portal_key.clone()))
            .collect();
        let mut stmt = tx
            .prepare(
                "SELECT id, tenant_id, project_id, portal_id, screen_key, title, node_type, \
                        route_path, component_entry_path, fixture_ref, fixture_json, note, \
                        viewport_preset, pos_x, pos_y, version, layout_version, created_at, updated_at, \
                        portal_group, shared_app_shell_id, mini_skeleton_html, cta_pills_json, revision, graph_id \
                 FROM flow_nodes WHERE tenant_id = ?1 AND project_id = ?2 ORDER BY created_at ASC, id ASC",
            )
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "prepare_all_nodes")))?;
        let rows = stmt
            .query_map(params![tenant_id, project_id], |r| {
                let mut dto = map_node_row(r)?;
                let gid: String = r.get(24)?;
                let pk = graph_portal_map
                    .get(&gid)
                    .map(String::as_str)
                    .unwrap_or("default");
                let base_grp = dto
                    .portal_group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(dto.portal_id.as_str());
                dto.portal_group = Some(format!("[{pk}] {base_grp}"));
                Ok(dto)
            })
            .map_err(|e| FlowServiceError::from_harness(map_sqlite_error(e, "query_all_nodes")))?;
        let mut nodes = Vec::new();
        for r in rows {
            nodes.push(r.map_err(|e| {
                FlowServiceError::from_harness(map_sqlite_error(e, "read_all_node"))
            })?);
        }
        let transitions = load_transitions_in_tx(tx, tenant_id, project_id)?;
        return Ok(FlowGraphSnapshotDto {
            graph_id: "all".to_string(),
            portal_key: "all".to_string(),
            available_portals,
            graph_version: 1,
            layout_version: 1,
            revision: 1,
            nodes,
            transitions,
        });
    }

    let _proj_check = ensure_project_and_graph(tx, tenant_id, project_id, false)?;
    let available_portals = list_project_portals_in_tx(tx, tenant_id, project_id)?;

    let resolved_portal_key = match trimmed_portal {
        Some(k) => validate_portal_key(k)?,
        None => {
            if available_portals.is_empty() {
                "default".to_string()
            } else {
                available_portals[0].portal_key.clone()
            }
        }
    };

    let hdr = ensure_project_and_graph_for_portal(
        tx,
        tenant_id,
        project_id,
        &resolved_portal_key,
        None,
        allow_create,
    )?;
    let nodes = load_nodes_for_graph_in_tx(tx, tenant_id, project_id, &hdr.id)?;
    let transitions = load_transitions_for_graph_in_tx(tx, tenant_id, project_id, &hdr.id)?;

    Ok(FlowGraphSnapshotDto {
        graph_id: hdr.id,
        portal_key: resolved_portal_key,
        available_portals,
        graph_version: hdr.version,
        layout_version: hdr.layout_version,
        revision: hdr.revision,
        nodes,
        transitions,
    })
}

pub(crate) fn map_node_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FlowNodeDto> {
    let created_ms: i64 = r.get(17)?;
    let updated_ms: i64 = r.get(18)?;
    let raw_fixture_ref: String = r.get(9)?;
    let fixture_ref =
        normalize_fixture_ref(&raw_fixture_ref).unwrap_or_else(|_| "DEFAULT".to_string());
    let raw_viewport_preset: String = r.get(12)?;
    let viewport_preset = normalize_viewport_preset(&raw_viewport_preset)
        .unwrap_or_else(|_| "desktop-1440".to_string());
    let portal_group: Option<String> = r.get(19).unwrap_or(None);
    let shared_app_shell_id: Option<String> = r.get(20).unwrap_or(None);
    let mini_skeleton_html: Option<String> = r.get(21).unwrap_or(None);
    let cta_pills_json: String = r.get(22).unwrap_or_else(|_| "[]".to_string());
    let revision: i64 = r.get(23).unwrap_or(1);
    Ok(FlowNodeDto {
        id: r.get(0)?,
        tenant_id: r.get(1)?,
        project_id: r.get(2)?,
        portal_id: r.get(3)?,
        screen_key: r.get(4)?,
        title: r.get(5)?,
        node_type: r.get(6)?,
        route_path: r.get(7)?,
        component_entry_path: r.get(8)?,
        fixture_ref,
        fixture_json: r.get(10)?,
        note: r.get(11)?,
        viewport_preset,
        pos_x: r.get(13)?,
        pos_y: r.get(14)?,
        version: r.get(15)?,
        layout_version: r.get(16)?,
        created_at: created_ms.to_string(),
        updated_at: updated_ms.to_string(),
        portal_group,
        shared_app_shell_id,
        mini_skeleton_html,
        cta_pills_json,
        revision,
    })
}

pub(crate) fn map_transition_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FlowTransitionDto> {
    let created_ms: i64 = r.get(9)?;
    let updated_ms: i64 = r.get(10)?;
    let source_cta_ff_id: Option<String> = r.get(11).unwrap_or(None);
    let max_loop_iterations: i64 = r.get(12).unwrap_or(3);
    let revision: i64 = r.get(13).unwrap_or(1);
    Ok(FlowTransitionDto {
        id: r.get(0)?,
        tenant_id: r.get(1)?,
        project_id: r.get(2)?,
        source_node_id: r.get(3)?,
        target_node_id: r.get(4)?,
        flow_type: r.get(5)?,
        trigger_event: r.get(6)?,
        guard_condition: r.get(7)?,
        version: r.get(8)?,
        created_at: created_ms.to_string(),
        updated_at: updated_ms.to_string(),
        source_cta_ff_id,
        max_loop_iterations,
        revision,
    })
}
