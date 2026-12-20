// @story 15.1
// @implements Wave 1B Persistent Workbench Routes (Standalone Chat Sessions, Project Canvas Tabs & Chart Drafts OCC)
use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch},
    Json, Router,
};
use chrono::Utc;
use domain::HarnessError;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use spec_registry::retry_on_busy;
use uuid::Uuid;

use crate::daemon_auth::{require_editor_role, VerifiedLegacyIngress};
use crate::routes::chat_cas_storage::{default_project_id_for_tenant, safe_api_error_response};
use crate::routes::legacy_sessions::{map_error_to_response, parse_project_uuid};
use crate::routes::legacy_specs::verify_anti_idor_with_caller;
use crate::routes::DaemonAppState;

const MAX_SESSION_ID_LEN: usize = 128;
const MAX_SESSION_TITLE_LEN: usize = 200;
const MAX_WORKSPACE_TABS: usize = 64;
const MAX_TAB_ID_LEN: usize = 128;
const MAX_TAB_TITLE_LEN: usize = 200;
const MAX_TABS_JSON_BYTES: usize = 262_144;
const MAX_DRAFT_KEY_LEN: usize = 128;
const MAX_DRAFT_JSON_BYTES: usize = 524_288;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StandaloneChatSessionDto {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub entry_kind: String,
    pub session_scope: String,
    pub is_pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListStandaloneChatSessionsResponse {
    pub sessions: Vec<StandaloneChatSessionDto>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStandaloneChatSessionBody {
    #[serde(default)]
    pub id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub entry_kind: Option<String>,
    #[serde(default)]
    pub is_pinned: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchChatSessionBody {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub is_pinned: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteChatSessionResponse {
    pub id: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCanvasTabItem {
    pub id: String,
    pub title: String,
    #[serde(default = "default_tab_icon")]
    pub icon_name: String,
    pub format: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_lens: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_closable: Option<bool>,
}

fn default_tab_icon() -> String {
    "layers".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTabsResponse {
    pub project_id: String,
    pub tabs: Vec<WorkspaceCanvasTabItem>,
    pub active_tab_id: String,
    pub revision: i64,
    pub updated_at: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTabsQuery {
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutWorkspaceTabsBody {
    pub tabs: Vec<WorkspaceCanvasTabItem>,
    #[serde(default)]
    pub active_tab_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartDraftRecordDto {
    pub project_id: String,
    pub draft_key: String,
    pub payload: Value,
    pub revision: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GetChartDraftResponse {
    pub project_id: String,
    pub draft_key: String,
    pub draft: Option<ChartDraftRecordDto>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutChartDraftBody {
    pub payload: Value,
    #[serde(default)]
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutChartDraftResponse {
    pub project_id: String,
    pub draft_key: String,
    pub draft: ChartDraftRecordDto,
}

pub fn workbench_persistence_routes() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/chat-sessions/standalone",
            get(handle_list_standalone_sessions).post(handle_create_standalone_session),
        )
        .route(
            "/api/v1/chat-sessions/:sid",
            patch(handle_patch_chat_session).delete(handle_delete_chat_session),
        )
        .route(
            "/api/v1/chat-sessions/:sid/canvas-tabs",
            get(handle_get_session_canvas_tabs).put(handle_put_session_canvas_tabs),
        )
        .route(
            "/api/v1/projects/:id/workspace-tabs",
            get(handle_get_workspace_tabs).put(handle_put_workspace_tabs),
        )
        .route(
            "/api/v1/projects/:id/chart-drafts/:draft_key",
            get(handle_get_chart_draft).put(handle_put_chart_draft),
        )
}

fn ensure_default_project_in_tx(
    tx: &Transaction<'_>,
    tenant_id: &str,
    now_ms: i64,
) -> Result<String, rusqlite::Error> {
    let (def_id, def_slug) = default_project_id_for_tenant(tenant_id);
    let exists: Option<String> = tx
        .query_row(
            "SELECT id FROM projects WHERE id = ?1",
            params![def_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        let workspace_root = format!("__workbench_default_ws__/{def_id}");
        tx.execute(
            "INSERT OR IGNORE INTO projects (id, slug, name, workspace_root, product_brief, tenant_id, provenance, status, created_at, updated_at)
             VALUES (?1, ?2, 'Workbench Default', ?3, '', ?4, 'scratch', 'ACTIVE', ?5, ?5)",
            params![def_id, def_slug, workspace_root, tenant_id, now_ms],
        )?;
    }
    Ok(def_id)
}

fn normalize_entry_kind(raw: Option<&str>) -> Result<String, Response> {
    match raw.map(str::trim) {
        None | Some("") | Some("fe-dag") => Ok("fe-dag".to_string()),
        Some("presentation") => Ok("presentation".to_string()),
        Some(_) => Err(safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_ENTRY_KIND",
            "entryKind must be 'fe-dag' or 'presentation'",
            false,
            None,
        )),
    }
}

fn is_valid_safe_id(raw: &str, max_len: usize) -> bool {
    !raw.is_empty()
        && raw.len() <= max_len
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

fn verify_project_access(
    state: &DaemonAppState,
    project_id_raw: &str,
    headers: &HeaderMap,
    caller: &VerifiedLegacyIngress,
) -> Result<Uuid, Response> {
    let project_id = parse_project_uuid(project_id_raw).map_err(map_error_to_response)?;
    match verify_anti_idor_with_caller(&state.registry, project_id, headers, Some(caller)) {
        Ok(_) => Ok(project_id),
        Err(HarnessError::ProjectNotFound { .. }) => Err(safe_api_error_response(
            StatusCode::NOT_FOUND,
            "RESOURCE_NOT_FOUND",
            "Project not found",
            false,
            None,
        )),
        Err(HarnessError::BoundaryViolation { ref reason })
            if reason.starts_with("TENANT_ISOLATION_BREACH") =>
        {
            Err(safe_api_error_response(
                StatusCode::NOT_FOUND,
                "RESOURCE_NOT_FOUND",
                "Project not found",
                false,
                None,
            ))
        }
        Err(err) => Err(map_error_to_response(err)),
    }
}

fn validate_tabs(tabs: &[WorkspaceCanvasTabItem], active_tab_id: &str) -> Result<(), Response> {
    if tabs.len() > MAX_WORKSPACE_TABS {
        return Err(safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "Too many workspace tabs",
            false,
            None,
        ));
    }
    if active_tab_id.len() > MAX_TAB_ID_LEN {
        return Err(safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "activeTabId exceeds maximum length",
            false,
            None,
        ));
    }
    for tab in tabs {
        let id = tab.id.trim();
        let title = tab.title.trim();
        if id.is_empty() || id.len() > MAX_TAB_ID_LEN {
            return Err(safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_FAILED",
                "Each workspace tab must have a valid id",
                false,
                None,
            ));
        }
        if title.is_empty() || title.len() > MAX_TAB_TITLE_LEN {
            return Err(safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_FAILED",
                "Each workspace tab must have a valid title",
                false,
                None,
            ));
        }
        if !matches!(
            tab.format.as_str(),
            "dag" | "slide-cms" | "md" | "assets" | "code"
        ) {
            return Err(safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_FAILED",
                "Unsupported workspace tab format",
                false,
                None,
            ));
        }
    }
    Ok(())
}

pub async fn handle_list_standalone_sessions(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
) -> Response {
    let Ok(conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let (def_project_id, _) = default_project_id_for_tenant(&tenant_id);
    let mut stmt = match conn.prepare(
        "SELECT id, project_id, title, COALESCE(entry_kind, 'fe-dag'),
                COALESCE(session_scope, 'standalone'), COALESCE(is_pinned, 0),
                created_at, updated_at
         FROM chat_sessions
         WHERE tenant_id = ?1
           AND (session_scope = 'standalone' OR project_id = ?2)
         ORDER BY COALESCE(is_pinned, 0) DESC, updated_at DESC, id ASC",
    ) {
        Ok(s) => s,
        Err(_) => {
            return safe_api_error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Failed to query standalone chat sessions",
                false,
                None,
            );
        }
    };
    let rows = stmt.query_map(params![tenant_id, def_project_id], |r| {
        let pinned_int: i64 = r.get(5)?;
        Ok(StandaloneChatSessionDto {
            id: r.get(0)?,
            project_id: r.get(1)?,
            title: r.get(2)?,
            entry_kind: r.get(3)?,
            session_scope: r.get(4)?,
            is_pinned: pinned_int != 0,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        })
    });
    let sessions: Vec<StandaloneChatSessionDto> = match rows {
        Ok(iter) => iter.filter_map(Result::ok).collect(),
        Err(_) => {
            return safe_api_error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Failed to read standalone chat sessions",
                false,
                None,
            );
        }
    };
    (
        StatusCode::OK,
        Json(ListStandaloneChatSessionsResponse { sessions }),
    )
        .into_response()
}

pub async fn handle_create_standalone_session(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    Json(body): Json<CreateStandaloneChatSessionBody>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    let title = body.title.trim().to_string();
    if title.is_empty() || title.len() > MAX_SESSION_TITLE_LEN {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "Session title must be 1..=200 characters",
            false,
            None,
        );
    }
    let entry_kind = match normalize_entry_kind(body.entry_kind.as_deref()) {
        Ok(k) => k,
        Err(resp) => return resp,
    };
    let session_id = match body.id {
        Some(raw) => {
            let trimmed = raw.trim().to_string();
            if !is_valid_safe_id(&trimmed, MAX_SESSION_ID_LEN) {
                return safe_api_error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "VALIDATION_FAILED",
                    "Invalid session id format",
                    false,
                    None,
                );
            }
            trimmed
        }
        None => Uuid::new_v4().to_string(),
    };
    let is_pinned = body.is_pinned.unwrap_or(false);
    let tenant_id = caller.principal.tenant_id.clone();
    let now_ms = Utc::now().timestamp_millis();

    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };

    let mut duplicate_id = false;
    let write_res = retry_on_busy("create_standalone_chat_session", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing: Option<String> = tx
            .query_row(
                "SELECT id FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
                params![session_id, tenant_id],
                |r| r.get(0),
            )
            .optional()?;
        if existing.is_some() {
            duplicate_id = true;
            return Ok(None);
        }
        let project_id = ensure_default_project_in_tx(&tx, &tenant_id, now_ms)?;
        tx.execute(
            "INSERT INTO chat_sessions (id, project_id, title, model_provider, tenant_id, entry_kind, is_pinned, session_scope, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'anthropic', ?4, ?5, ?6, 'standalone', ?7, ?7)",
            params![
                session_id,
                project_id,
                title,
                tenant_id,
                entry_kind,
                if is_pinned { 1_i64 } else { 0_i64 },
                now_ms,
            ],
        )?;
        tx.commit()?;
        Ok(Some(project_id))
    });

    if duplicate_id {
        return safe_api_error_response(
            StatusCode::CONFLICT,
            "SESSION_ALREADY_EXISTS",
            "A chat session with this id already exists",
            false,
            None,
        );
    }

    match write_res {
        Ok(Some(project_id)) => (
            StatusCode::CREATED,
            Json(StandaloneChatSessionDto {
                id: session_id,
                project_id,
                title,
                entry_kind,
                session_scope: "standalone".to_string(),
                is_pinned,
                created_at: now_ms,
                updated_at: now_ms,
            }),
        )
            .into_response(),
        Ok(None) => safe_api_error_response(
            StatusCode::CONFLICT,
            "SESSION_ALREADY_EXISTS",
            "A chat session with this id already exists",
            false,
            None,
        ),
        Err(err) => map_error_to_response(err),
    }
}

pub async fn handle_patch_chat_session(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    AxumPath(sid): AxumPath<String>,
    Json(body): Json<PatchChatSessionBody>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    if body.title.is_none() && body.is_pinned.is_none() {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "At least one of title or isPinned must be provided",
            false,
            None,
        );
    }
    let next_title_opt = match body.title {
        Some(raw) => {
            let trimmed = raw.trim().to_string();
            if trimmed.is_empty() || trimmed.len() > MAX_SESSION_TITLE_LEN {
                return safe_api_error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "VALIDATION_FAILED",
                    "Session title must be 1..=200 characters",
                    false,
                    None,
                );
            }
            Some(trimmed)
        }
        None => None,
    };

    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let now_ms = Utc::now().timestamp_millis();

    let res = retry_on_busy("patch_chat_session", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row: Option<(String, String, String, String, i64, i64)> = tx
            .query_row(
                "SELECT project_id, title, COALESCE(entry_kind, 'fe-dag'),
                        COALESCE(session_scope, 'standalone'), COALESCE(is_pinned, 0), created_at
                 FROM chat_sessions
                 WHERE id = ?1 AND tenant_id = ?2",
                params![sid, tenant_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()?;
        let Some((project_id, cur_title, entry_kind, session_scope, cur_pinned, created_at)) = row
        else {
            return Ok(None);
        };
        let final_title = next_title_opt.clone().unwrap_or(cur_title);
        let final_pinned = body.is_pinned.unwrap_or(cur_pinned != 0);
        tx.execute(
            "UPDATE chat_sessions
             SET title = ?1, is_pinned = ?2, updated_at = ?3
             WHERE id = ?4 AND tenant_id = ?5",
            params![
                final_title,
                if final_pinned { 1_i64 } else { 0_i64 },
                now_ms,
                sid,
                tenant_id,
            ],
        )?;
        tx.commit()?;
        Ok(Some(StandaloneChatSessionDto {
            id: sid.clone(),
            project_id,
            title: final_title,
            entry_kind,
            session_scope,
            is_pinned: final_pinned,
            created_at,
            updated_at: now_ms,
        }))
    });

    match res {
        Ok(Some(dto)) => (StatusCode::OK, Json(dto)).into_response(),
        Ok(None) => safe_api_error_response(
            StatusCode::NOT_FOUND,
            "RESOURCE_NOT_FOUND",
            "Session not found",
            false,
            None,
        ),
        Err(err) => map_error_to_response(err),
    }
}

pub async fn handle_delete_chat_session(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    AxumPath(sid): AxumPath<String>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let res = retry_on_busy("delete_chat_session_scoped", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let affected = tx.execute(
            "DELETE FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
            params![sid, tenant_id],
        )?;
        tx.commit()?;
        Ok(affected)
    });
    match res {
        Ok(0) => safe_api_error_response(
            StatusCode::NOT_FOUND,
            "RESOURCE_NOT_FOUND",
            "Session not found",
            false,
            None,
        ),
        Ok(_) => (
            StatusCode::OK,
            Json(DeleteChatSessionResponse {
                id: sid,
                deleted: true,
            }),
        )
            .into_response(),
        Err(err) => map_error_to_response(err),
    }
}

fn query_workspace_tabs_row(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    session_id: Option<&str>,
) -> Option<(String, String, i64, i64)> {
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        return conn
            .query_row(
                "SELECT tabs_json, COALESCE(active_tab_id, ''), revision, updated_at
                 FROM session_canvas_tabs
                 WHERE tenant_id = ?1 AND session_id = ?2",
                params![tenant_id, sid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .ok()
            .flatten();
    }
    conn.query_row(
        "SELECT tabs_json, active_tab_id, revision, updated_at
         FROM project_canvas_tabs
         WHERE tenant_id = ?1 AND project_id = ?2",
        params![tenant_id, project_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()
    .ok()
    .flatten()
}

pub async fn handle_get_workspace_tabs(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    headers: HeaderMap,
    AxumPath(project_id_raw): AxumPath<String>,
    Query(query): Query<WorkspaceTabsQuery>,
) -> Response {
    let project_id = match verify_project_access(&state, &project_id_raw, &headers, &caller) {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    let Ok(conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let pid_str = project_id.to_string();
    let row = query_workspace_tabs_row(
        &conn,
        &caller.principal.tenant_id,
        &pid_str,
        query.session_id.as_deref(),
    );

    let (tabs, active_tab_id, revision, updated_at) = match row {
        Some((tabs_json, active_tab_id, revision, updated_at)) => {
            let parsed: Vec<WorkspaceCanvasTabItem> =
                serde_json::from_str(&tabs_json).unwrap_or_default();
            (parsed, active_tab_id, revision, updated_at)
        }
        None => (Vec::new(), String::new(), 0, 0),
    };

    (
        StatusCode::OK,
        Json(WorkspaceTabsResponse {
            project_id: pid_str,
            tabs,
            active_tab_id,
            revision,
            updated_at,
        }),
    )
        .into_response()
}

pub async fn handle_put_workspace_tabs(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    headers: HeaderMap,
    AxumPath(project_id_raw): AxumPath<String>,
    Query(query): Query<WorkspaceTabsQuery>,
    Json(body): Json<PutWorkspaceTabsBody>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    let project_id = match verify_project_access(&state, &project_id_raw, &headers, &caller) {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    if let Err(resp) = validate_tabs(&body.tabs, &body.active_tab_id) {
        return resp;
    }
    let tabs_json = match serde_json::to_string(&body.tabs) {
        Ok(s) if s.len() <= MAX_TABS_JSON_BYTES => s,
        Ok(_) => {
            return safe_api_error_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "Workspace tabs payload exceeds maximum allowed size",
                false,
                None,
            );
        }
        Err(_) => {
            return safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_FAILED",
                "Unable to serialize workspace tabs",
                false,
                None,
            );
        }
    };

    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let pid_str = project_id.to_string();
    let now_ms = Utc::now().timestamp_millis();
    let clean_sid = query
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let res = retry_on_busy("put_workspace_tabs", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let next_rev = if let Some(ref sid) = clean_sid {
            let current_rev: Option<i64> = tx
                .query_row(
                    "SELECT revision FROM session_canvas_tabs WHERE tenant_id = ?1 AND session_id = ?2",
                    params![tenant_id, sid],
                    |r| r.get(0),
                )
                .optional()?;
            let rev = current_rev.unwrap_or(0).saturating_add(1);
            tx.execute(
                "INSERT INTO session_canvas_tabs (tenant_id, session_id, project_id, tabs_json, active_tab_id, revision, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(tenant_id, session_id) DO UPDATE SET
                   project_id = excluded.project_id,
                   tabs_json = excluded.tabs_json,
                   active_tab_id = excluded.active_tab_id,
                   revision = excluded.revision,
                   updated_at = excluded.updated_at",
                params![tenant_id, sid, pid_str, tabs_json, body.active_tab_id, rev, now_ms],
            )?;
            rev
        } else {
            let current_rev: Option<i64> = tx
                .query_row(
                    "SELECT revision FROM project_canvas_tabs WHERE tenant_id = ?1 AND project_id = ?2",
                    params![tenant_id, pid_str],
                    |r| r.get(0),
                )
                .optional()?;
            let rev = current_rev.unwrap_or(0).saturating_add(1);
            tx.execute(
                "INSERT INTO project_canvas_tabs (tenant_id, project_id, tabs_json, active_tab_id, revision, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(tenant_id, project_id) DO UPDATE SET
                   tabs_json = excluded.tabs_json,
                   active_tab_id = excluded.active_tab_id,
                   revision = excluded.revision,
                   updated_at = excluded.updated_at",
                params![tenant_id, pid_str, tabs_json, body.active_tab_id, rev, now_ms],
            )?;
            rev
        };
        tx.commit()?;
        Ok(next_rev)
    });

    match res {
        Ok(revision) => (
            StatusCode::OK,
            Json(WorkspaceTabsResponse {
                project_id: pid_str,
                tabs: body.tabs,
                active_tab_id: body.active_tab_id,
                revision,
                updated_at: now_ms,
            }),
        )
            .into_response(),
        Err(err) => map_error_to_response(err),
    }
}

pub async fn handle_get_session_canvas_tabs(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    AxumPath(sid): AxumPath<String>,
) -> Response {
    let clean_sid = sid.trim().to_string();
    if !is_valid_safe_id(&clean_sid, MAX_DRAFT_KEY_LEN) {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "Invalid session identifier",
            false,
            None,
        );
    }
    let Ok(conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let owner_project: Option<String> = conn
        .query_row(
            "SELECT project_id FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
            params![clean_sid, caller.principal.tenant_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let Some(project_id) = owner_project else {
        return safe_api_error_response(
            StatusCode::NOT_FOUND,
            "RESOURCE_NOT_FOUND",
            "Session not found",
            false,
            None,
        );
    };
    let row = query_workspace_tabs_row(
        &conn,
        &caller.principal.tenant_id,
        &project_id,
        Some(&clean_sid),
    );
    let (tabs, active_tab_id, revision, updated_at) = match row {
        Some((tabs_json, active_tab_id, revision, updated_at)) => {
            let parsed: Vec<WorkspaceCanvasTabItem> =
                serde_json::from_str(&tabs_json).unwrap_or_default();
            (parsed, active_tab_id, revision, updated_at)
        }
        None => (Vec::new(), String::new(), 0, 0),
    };
    (
        StatusCode::OK,
        Json(WorkspaceTabsResponse {
            project_id,
            tabs,
            active_tab_id,
            revision,
            updated_at,
        }),
    )
        .into_response()
}

pub async fn handle_put_session_canvas_tabs(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    AxumPath(sid): AxumPath<String>,
    Json(body): Json<PutWorkspaceTabsBody>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    let clean_sid = sid.trim().to_string();
    if !is_valid_safe_id(&clean_sid, MAX_DRAFT_KEY_LEN) {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "VALIDATION_FAILED",
            "Invalid session identifier",
            false,
            None,
        );
    }
    if let Err(resp) = validate_tabs(&body.tabs, &body.active_tab_id) {
        return resp;
    }
    let tabs_json = match serde_json::to_string(&body.tabs) {
        Ok(s) if s.len() <= MAX_TABS_JSON_BYTES => s,
        Ok(_) => {
            return safe_api_error_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "Workspace tabs payload exceeds maximum allowed size",
                false,
                None,
            );
        }
        Err(_) => {
            return safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_FAILED",
                "Unable to serialize workspace tabs",
                false,
                None,
            );
        }
    };
    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let owner_project: Option<String> = conn
        .query_row(
            "SELECT project_id FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2",
            params![clean_sid, tenant_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let Some(project_id) = owner_project else {
        return safe_api_error_response(
            StatusCode::NOT_FOUND,
            "RESOURCE_NOT_FOUND",
            "Session not found",
            false,
            None,
        );
    };
    let now_ms = Utc::now().timestamp_millis();
    let res = retry_on_busy("put_session_canvas_tabs", || {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current_rev: Option<i64> = tx
            .query_row(
                "SELECT revision FROM session_canvas_tabs WHERE tenant_id = ?1 AND session_id = ?2",
                params![tenant_id, clean_sid],
                |r| r.get(0),
            )
            .optional()?;
        let next_rev = current_rev.unwrap_or(0).saturating_add(1);
        tx.execute(
            "INSERT INTO session_canvas_tabs (tenant_id, session_id, project_id, tabs_json, active_tab_id, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(tenant_id, session_id) DO UPDATE SET
               project_id = excluded.project_id,
               tabs_json = excluded.tabs_json,
               active_tab_id = excluded.active_tab_id,
               revision = excluded.revision,
               updated_at = excluded.updated_at",
            params![
                tenant_id,
                clean_sid,
                project_id,
                tabs_json,
                body.active_tab_id,
                next_rev,
                now_ms
            ],
        )?;
        tx.commit()?;
        Ok(next_rev)
    });

    match res {
        Ok(revision) => (
            StatusCode::OK,
            Json(WorkspaceTabsResponse {
                project_id,
                tabs: body.tabs,
                active_tab_id: body.active_tab_id,
                revision,
                updated_at: now_ms,
            }),
        )
            .into_response(),
        Err(err) => map_error_to_response(err),
    }
}

pub async fn handle_get_chart_draft(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    headers: HeaderMap,
    AxumPath((project_id_raw, draft_key)): AxumPath<(String, String)>,
) -> Response {
    let draft_key = draft_key.trim().to_string();
    if !is_valid_safe_id(&draft_key, MAX_DRAFT_KEY_LEN) {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_DRAFT_KEY",
            "Invalid chart draft key",
            false,
            None,
        );
    }
    let project_id = match verify_project_access(&state, &project_id_raw, &headers, &caller) {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    let Ok(conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let pid_str = project_id.to_string();
    let row: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT snapshot_json, revision, updated_at
             FROM dashboard_chart_drafts
             WHERE tenant_id = ?1 AND project_id = ?2 AND draft_key = ?3",
            params![caller.principal.tenant_id, pid_str, draft_key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten();

    let draft = row.map(|(snapshot_json, revision, updated_at)| {
        let payload =
            serde_json::from_str(&snapshot_json).unwrap_or_else(|_| serde_json::json!({}));
        ChartDraftRecordDto {
            project_id: pid_str.clone(),
            draft_key: draft_key.clone(),
            payload,
            revision,
            updated_at,
        }
    });

    (
        StatusCode::OK,
        Json(GetChartDraftResponse {
            project_id: pid_str,
            draft_key,
            draft,
        }),
    )
        .into_response()
}

pub async fn handle_put_chart_draft(
    State(state): State<DaemonAppState>,
    Extension(caller): Extension<VerifiedLegacyIngress>,
    headers: HeaderMap,
    AxumPath((project_id_raw, draft_key)): AxumPath<(String, String)>,
    Json(body): Json<PutChartDraftBody>,
) -> Response {
    if let Err(resp) = require_editor_role(&caller.principal) {
        return resp;
    }
    let draft_key = draft_key.trim().to_string();
    if !is_valid_safe_id(&draft_key, MAX_DRAFT_KEY_LEN) {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_DRAFT_KEY",
            "Invalid chart draft key",
            false,
            None,
        );
    }
    if !body.payload.is_object() && !body.payload.is_array() {
        return safe_api_error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PAYLOAD",
            "Chart draft payload must be a JSON object or array",
            false,
            None,
        );
    }
    let snapshot_json = match serde_json::to_string(&body.payload) {
        Ok(s) if s.len() <= MAX_DRAFT_JSON_BYTES => s,
        Ok(_) => {
            return safe_api_error_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "Chart draft payload exceeds maximum allowed size",
                false,
                None,
            );
        }
        Err(_) => {
            return safe_api_error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_PAYLOAD",
                "Unable to serialize chart draft payload",
                false,
                None,
            );
        }
    };
    let project_id = match verify_project_access(&state, &project_id_raw, &headers, &caller) {
        Ok(id) => id,
        Err(resp) => return resp,
    };

    let Ok(mut conn) = state.registry.pool().connection() else {
        return safe_api_error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Database unavailable",
            false,
            None,
        );
    };
    let tenant_id = caller.principal.tenant_id.clone();
    let pid_str = project_id.to_string();
    let now_ms = Utc::now().timestamp_millis();
    let mut stale_actual: Option<i64> = None;

    let res = retry_on_busy("put_chart_draft", || {
        stale_actual = None;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current_rev: Option<i64> = tx
            .query_row(
                "SELECT revision FROM dashboard_chart_drafts
                 WHERE tenant_id = ?1 AND project_id = ?2 AND draft_key = ?3",
                params![tenant_id, pid_str, draft_key],
                |r| r.get(0),
            )
            .optional()?;
        let actual_rev = current_rev.unwrap_or(0);
        if let Some(expected_rev) = body.expected_revision {
            if expected_rev != actual_rev {
                stale_actual = Some(actual_rev);
                return Ok(None);
            }
        }
        let next_rev = actual_rev.saturating_add(1);
        tx.execute(
            "INSERT INTO dashboard_chart_drafts (tenant_id, project_id, draft_key, snapshot_json, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(tenant_id, project_id, draft_key) DO UPDATE SET
               snapshot_json = excluded.snapshot_json,
               revision = excluded.revision,
               updated_at = excluded.updated_at",
            params![tenant_id, pid_str, draft_key, snapshot_json, next_rev, now_ms],
        )?;
        tx.commit()?;
        Ok(Some(next_rev))
    });

    if let Some(actual) = stale_actual {
        return (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "code": "STALE_REVISION",
                "message": format!("Expected chart draft revision {:?}, actual revision is {actual}", body.expected_revision),
                "retryable": false,
                "currentRevision": actual,
            })),
        )
            .into_response();
    }

    match res {
        Ok(Some(revision)) => (
            StatusCode::OK,
            Json(PutChartDraftResponse {
                project_id: pid_str.clone(),
                draft_key: draft_key.clone(),
                draft: ChartDraftRecordDto {
                    project_id: pid_str,
                    draft_key,
                    payload: body.payload,
                    revision,
                    updated_at: now_ms,
                },
            }),
        )
            .into_response(),
        Ok(None) => safe_api_error_response(
            StatusCode::CONFLICT,
            "STALE_REVISION",
            "Chart draft revision conflict",
            false,
            None,
        ),
        Err(err) => map_error_to_response(err),
    }
}
