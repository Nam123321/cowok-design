// @story 10.1
// @implements AC-01, AC-02, AC-03, AC-04 (Daemon /api/v1/orchestrator/chat, /live-patch, /assets backed by Single MPSC SQLite Write Actor & 3-Lane Router)
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use axum::{
    body::Bytes,
    extract::{rejection::QueryRejection, Extension, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use bot_fleet::{
    deduplicate_provenance_backlinks, parse_live_spec_jsonl, read_live_spec_file_nofollow,
    validate_session_id, CowokOrchestrator, DecisionCascadeClient, LiveSpecBridgeState,
    LiveSpecPatchLine, OrchestratorCommandKind, OrchestratorError, OrchestratorLane,
    OrchestratorRouteInput, PromptCacheHints, ProvenanceBacklink, LIVE_SPEC_MAX_BYTES,
};
use chrono::Utc;
use domain::decision::{CascadeStage, ConfidenceKind, DecisionTier};
use domain::HarnessError;
use html_forge::{
    compute_sha256_hex, escape_html_attr, patch_html_element, sanitize_html_with_profile,
    HtmlForgeError, HtmlPatchOperation, SanitizeProfile,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::skill_router::{
    compile_two_breakpoint_prompt, CompiledTwoBreakpointPrompt, ConversationTurn,
    TwoBreakpointPromptInput,
};
use spec_registry::{
    SqliteActorError, SqlitePool, SqliteWriteActor, SqliteWriteActorHandle,
    DEFAULT_WRITE_ACTOR_CAPACITY,
};
use uuid::Uuid;

use super::bot_fleet::{load_tenant_byok_credentials, shared_cooldown_tracker};
use super::decision::execute_workflow_decision_cascade_and_audit;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::models_registry::load_tenant_model_registry;
use super::skills_catalog::load_or_discover_catalog;
use super::support_telemetry::{
    classify_visibility_bucket, increment_learn_cards_applied_count_nonblocking,
    record_harness_usage_events_nonblocking, HarnessSessionDiagDelta, HarnessUsageEventInput,
};
use super::telemetry_pii::{record_activity_rollup_nonblocking, resolve_telemetry_host_client};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, FlowPrincipal, LegacyAuthKind, VerifiedLegacyIngress,
};

const MAX_ORCHESTRATOR_BODY_BYTES: usize = 655_360;
const MAX_MESSAGE_LEN: usize = 16_384;
const MAX_SCREEN_ID_LEN: usize = 128;
const MAX_RESIZE_DIMENSION_PX: u64 = 4_096;

type ScreenBridgeKey = (String, String, String);
type SharedScreenBridge = Arc<tokio::sync::Mutex<LiveSpecBridgeState>>;

fn actor_registry() -> &'static Mutex<HashMap<PathBuf, SqliteWriteActorHandle>> {
    static REGISTRY: OnceLock<Mutex<HashMap<PathBuf, SqliteWriteActorHandle>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn live_bridge_registry() -> &'static Mutex<HashMap<ScreenBridgeKey, SharedScreenBridge>> {
    static REGISTRY: OnceLock<Mutex<HashMap<ScreenBridgeKey, SharedScreenBridge>>> =
        OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_or_create_screen_bridge(
    tenant_id: &str,
    project_id: &str,
    screen_id: &str,
) -> SharedScreenBridge {
    let key = (
        tenant_id.to_string(),
        project_id.to_string(),
        screen_id.to_string(),
    );
    let mut guard = live_bridge_registry()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Arc::clone(guard.entry(key).or_insert_with(|| {
        Arc::new(tokio::sync::Mutex::new(LiveSpecBridgeState::for_screen(
            screen_id,
        )))
    }))
}

async fn collect_project_bridge_provenance(
    tenant_id: &str,
    project_id: &str,
    session_filter: Option<&str>,
) -> Vec<ProvenanceBacklink> {
    let bridges: Vec<SharedScreenBridge> = {
        let guard = live_bridge_registry()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard
            .iter()
            .filter(|((tid, pid, _), _)| tid == tenant_id && pid == project_id)
            .map(|(_, b)| Arc::clone(b))
            .collect()
    };

    let mut out = Vec::new();
    for bridge in bridges {
        let state_guard = bridge.lock().await;
        for bl in state_guard.provenance_backlinks() {
            let matches_session = match session_filter {
                None => true,
                Some(sf) => sf == bl.session_id,
            };
            if matches_session {
                out.push(bl);
            }
        }
    }
    out
}

/// Returns (or lazily spawns / respawns) the single shared MPSC SQLite Write Actor for `pool.db_path()`.
pub fn shared_write_actor_for_pool(
    pool: &SqlitePool,
) -> Result<SqliteWriteActorHandle, SqliteActorError> {
    let key = pool
        .db_path()
        .canonicalize()
        .unwrap_or_else(|_| pool.db_path().to_path_buf());
    let mut guard = actor_registry()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(existing) = guard.get(&key) {
        if existing.is_alive() {
            return Ok(existing.clone());
        }
    }
    let handle = SqliteWriteActor::spawn_with_capacity(
        pool.db_path().to_path_buf(),
        DEFAULT_WRITE_ACTOR_CAPACITY,
    )?;
    guard.insert(key, handle.clone());
    Ok(handle)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorChatRequest {
    pub project_id: String,
    pub session_id: String,
    #[serde(default)]
    pub node_id: Option<String>,
    pub message: String,
    #[serde(default)]
    pub command_kind: OrchestratorCommandKind,
    #[serde(default)]
    pub live_spec_payload: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorChatData {
    pub lane: OrchestratorLane,
    pub latency_ms: u64,
    pub token_cost: u64,
    pub reply: String,
    pub applied_patch_id: Option<String>,
    pub can_undo: bool,
    pub live_spec_path: Option<String>,
    pub provenance_backlinks: Vec<ProvenanceBacklink>,
    pub actor_queue_depth: usize,
}

fn default_patch_action() -> String {
    "apply".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorLivePatchRequest {
    pub project_id: String,
    pub session_id: String,
    #[serde(default)]
    pub node_id: Option<String>,
    #[serde(default)]
    pub screen_id: Option<String>,
    #[serde(default = "default_patch_action")]
    pub action: String,
    #[serde(default)]
    pub live_spec_payload: Option<String>,
    #[serde(default)]
    pub live_spec_file_path: Option<String>,
    #[serde(default)]
    pub base_html: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorLivePatchData {
    pub patch_id: String,
    pub project_id: String,
    pub screen_id: String,
    pub ast_revision: i64,
    pub action: String,
    pub canvas_sha256: String,
    pub html_snapshot: String,
    pub can_undo: bool,
    pub latency_ms: u64,
    pub applied_lines: usize,
    pub provenance_backlinks: Vec<ProvenanceBacklink>,
    pub actor_queue_depth: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorAssetsQuery {
    pub project_id: String,
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrchestratorAssetsData {
    pub project_id: String,
    pub items: Vec<ProvenanceBacklink>,
    pub total_count: usize,
}

fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    field: Option<String>,
    details: Option<serde_json::Value>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.to_string(),
                field,
                request_id,
                details,
            },
        }),
    )
        .into_response()
}

fn ok_response<T: Serialize>(data: T, request_id: String) -> Response {
    (
        StatusCode::OK,
        Json(ApiSuccessEnvelope {
            ok: true,
            data,
            request_id,
        }),
    )
        .into_response()
}

pub(crate) fn map_actor_error_to_response(err: SqliteActorError, request_id: String) -> Response {
    match err {
        SqliteActorError::Backpressure {
            retry_after_secs,
            queue_capacity,
        } => {
            let mut resp = error_response(
                StatusCode::TOO_MANY_REQUESTS,
                "ACTOR_BACKPRESSURE",
                "SQLite write actor queue saturated; retry shortly",
                None,
                Some(serde_json::json!({
                    "retryAfterSecs": retry_after_secs,
                    "queueCapacity": queue_capacity,
                })),
                request_id,
            );
            if let Ok(val) = HeaderValue::from_str(&retry_after_secs.to_string()) {
                resp.headers_mut().insert("retry-after", val);
            }
            resp
        }
        SqliteActorError::SymlinkDenied(_) => error_response(
            StatusCode::FORBIDDEN,
            "SYMLINK_VIOLATION",
            "Refusing symlink SQLite path",
            None,
            None,
            request_id,
        ),
        other => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            &other.to_string(),
            None,
            None,
            request_id,
        ),
    }
}

fn map_orchestrator_error_to_response(err: OrchestratorError, request_id: String) -> Response {
    match err {
        OrchestratorError::SymlinkViolation(msg) => error_response(
            StatusCode::FORBIDDEN,
            "SYMLINK_VIOLATION",
            &msg,
            Some("liveSpecFilePath".to_string()),
            None,
            request_id,
        ),
        OrchestratorError::PathTraversal(msg) => error_response(
            StatusCode::FORBIDDEN,
            "PATH_TRAVERSAL",
            &msg,
            Some("liveSpecFilePath".to_string()),
            None,
            request_id,
        ),
        OrchestratorError::LiveSpecNotFound(msg) => error_response(
            StatusCode::NOT_FOUND,
            "LIVE_SPEC_NOT_FOUND",
            &msg,
            Some("liveSpecFilePath".to_string()),
            None,
            request_id,
        ),
        OrchestratorError::PayloadTooLarge { actual, max } => error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "LIVE_SPEC_PAYLOAD_TOO_LARGE",
            &format!("Live spec payload {actual} bytes exceeds {max} byte ceiling"),
            Some("liveSpecPayload".to_string()),
            Some(serde_json::json!({ "actualBytes": actual, "maxBytes": max })),
            request_id,
        ),
        OrchestratorError::InvalidLiveSpecPatch(msg) => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_LIVE_SPEC_PATCH",
            &msg,
            Some("liveSpecPayload".to_string()),
            None,
            request_id,
        ),
        OrchestratorError::NothingToUndo => error_response(
            StatusCode::CONFLICT,
            "NOTHING_TO_UNDO",
            "No prior live patch snapshot available for 1-step Cmd+Z rollback",
            Some("action".to_string()),
            None,
            request_id,
        ),
        OrchestratorError::InvalidProvenanceHash(msg) => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            &msg,
            Some("assetContentHash".to_string()),
            None,
            request_id,
        ),
        other => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            &other.to_string(),
            None,
            None,
            request_id,
        ),
    }
}

fn map_html_forge_error_to_response(err: HtmlForgeError, request_id: String) -> Response {
    match err {
        HtmlForgeError::MxssBlocked(detail) | HtmlForgeError::CssTokenBlocked(detail) => {
            error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "E_MXSS_BLOCKED",
                &format!("Blocked unsafe HTML/CSS construct: {detail}"),
                Some("baseHtml".to_string()),
                None,
                request_id,
            )
        }
        HtmlForgeError::PayloadTooLarge { actual, max } => error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "LIVE_SPEC_PAYLOAD_TOO_LARGE",
            &format!("HTML payload {actual} bytes exceeds {max} byte ceiling"),
            Some("baseHtml".to_string()),
            Some(serde_json::json!({ "actualBytes": actual, "maxBytes": max })),
            request_id,
        ),
        other => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_LIVE_SPEC_PATCH",
            &other.to_string(),
            Some("liveSpecPayload".to_string()),
            None,
            request_id,
        ),
    }
}

fn resolve_principal<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    principal_ext: Option<&'a FlowPrincipal>,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<&'a FlowPrincipal, Response> {
    if let Some(v) = caller {
        if v.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
            return Err(error_response(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Orchestrator routes require verified session token, loopback HMAC, or superadmin Bearer",
                None,
                None,
                request_id.to_string(),
            ));
        }
        return Ok(&v.principal);
    }
    if let Some(p) = principal_ext {
        return Ok(p);
    }
    Err(error_response(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "Missing verified authentication credentials",
        None,
        None,
        request_id.to_string(),
    ))
}

fn require_write_role(principal: &FlowPrincipal, request_id: &str) -> Result<(), Response> {
    if !matches!(
        principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    ) {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Orchestrator write operation requires editor or admin role",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn verify_project_tenant_access(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    caller: Option<&VerifiedLegacyIngress>,
    principal: &FlowPrincipal,
    request_id: &str,
) -> Result<(String, String, PathBuf), Response> {
    let trimmed = project_id.trim();
    let project_uuid = Uuid::parse_str(trimmed).map_err(|_| {
        error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be a valid UUID",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        )
    })?;
    let normalized_project_id = project_uuid.to_string();

    if let Some(verified) = caller {
        match verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified)) {
            Ok(_) => {}
            Err(HarnessError::ProjectNotFound { .. }) => {
                return Err(error_response(
                    StatusCode::NOT_FOUND,
                    "PROJECT_NOT_FOUND",
                    "Project not found",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
            Err(HarnessError::BoundaryViolation { .. }) => {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
            Err(_) => {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "FORBIDDEN",
                    "Project access denied",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
        }
    }

    let conn = state.registry.pool().connection().map_err(|_| {
        error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            "Storage connection unavailable",
            None,
            None,
            request_id.to_string(),
        )
    })?;
    let (tenant_id, ws_root_str): (String, String) = conn
        .query_row(
            "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![normalized_project_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| {
            error_response(
                StatusCode::NOT_FOUND,
                "PROJECT_NOT_FOUND",
                "Project not found",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            )
        })?;

    if let Some(verified) = caller {
        if matches!(
            verified.kind,
            LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
        ) && verified.principal.tenant_id.trim() != tenant_id.trim()
        {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "PROJECT_TENANT_MISMATCH",
                "Cross-tenant project access forbidden",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            ));
        }
    } else if principal.tenant_id.trim() != tenant_id.trim() {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Cross-tenant project access forbidden",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        ));
    }

    let ws_root = if ws_root_str.trim().is_empty() {
        state.registry.pool().workspace_root().to_path_buf()
    } else {
        PathBuf::from(ws_root_str)
    };
    Ok((tenant_id, normalized_project_id, ws_root))
}

async fn verify_project_tenant_access_async(
    state: DaemonAppState,
    project_id: String,
    headers: HeaderMap,
    caller: Option<VerifiedLegacyIngress>,
    principal: FlowPrincipal,
    request_id: String,
) -> Result<(String, String, PathBuf), Response> {
    let err_request_id = request_id.clone();
    tokio::task::spawn_blocking(move || {
        verify_project_tenant_access(
            &state,
            &project_id,
            &headers,
            caller.as_ref(),
            &principal,
            &request_id,
        )
    })
    .await
    .map_err(|_| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Project tenant verification worker failed unexpectedly",
            None,
            None,
            err_request_id,
        )
    })?
}

async fn resolve_actor_handle_async(
    state: DaemonAppState,
    actor_ext: Option<Extension<SqliteWriteActorHandle>>,
    request_id: &str,
) -> Result<SqliteWriteActorHandle, Response> {
    if let Some(Extension(handle)) = actor_ext {
        if handle.is_alive() {
            return Ok(handle);
        }
    }
    let req_id = request_id.to_string();
    let err_req_id = req_id.clone();
    tokio::task::spawn_blocking(move || shared_write_actor_for_pool(state.registry.pool()))
        .await
        .map_err(|_| {
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Write actor lookup worker failed unexpectedly",
                None,
                None,
                err_req_id,
            )
        })?
        .map_err(|e| map_actor_error_to_response(e, req_id))
}

fn escape_html_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn resolve_project_screen_title_on_conn(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    screen_id: &str,
) -> Option<String> {
    let node_title: Option<String> = conn
        .query_row(
            "SELECT title FROM flow_nodes
             WHERE tenant_id = ?1 AND project_id = ?2 AND screen_key = ?3
             LIMIT 1",
            params![tenant_id, project_id, screen_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
        .filter(|s: &String| !s.trim().is_empty());
    if node_title.is_some() {
        return node_title;
    }
    conn.query_row(
        "SELECT name FROM projects
         WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
        params![project_id, tenant_id],
        |r| r.get(0),
    )
    .optional()
    .ok()
    .flatten()
    .filter(|s: &String| !s.trim().is_empty())
}

async fn fetch_project_screen_title_async(
    state: DaemonAppState,
    tenant_id: String,
    project_id: String,
    screen_id: String,
) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        let conn = state.registry.pool().connection().ok()?;
        resolve_project_screen_title_on_conn(&conn, &tenant_id, &project_id, &screen_id)
    })
    .await
    .ok()
    .flatten()
}

fn default_live_canvas_html(screen_id: &str, ff_id: &str, title_override: Option<&str>) -> String {
    let safe_screen = escape_html_attr(screen_id);
    let safe_ff = escape_html_attr(ff_id);
    let title_raw = title_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(screen_id);
    let safe_title = escape_html_text(title_raw);
    let extra = if ff_id == "stage-root" || ff_id == "hero-title" {
        String::new()
    } else {
        format!("<div data-ff-id=\"{safe_ff}\">{safe_title} Element</div>")
    };
    format!(
        "<!DOCTYPE html><html><head><style>body{{margin:0;padding:16px;font-family:sans-serif}}</style></head><body><main data-ff-id=\"stage-root\" data-screen-id=\"{safe_screen}\"><h1 data-ff-id=\"hero-title\">{safe_title}</h1>{extra}</main></body></html>"
    )
}

fn apply_lines_to_html_snapshot(
    base_html: &str,
    lines: &[LiveSpecPatchLine],
) -> Result<(String, String), HtmlForgeError> {
    let (sanitized_base, _) = sanitize_html_with_profile(base_html, SanitizeProfile::AppPreview)?;
    let mut working = sanitized_base.clone();
    for line in lines {
        let op = match line.op_kind.as_str() {
            "TEXT_EDIT" => line
                .payload
                .get("text")
                .and_then(|v| v.as_str())
                .map(|text| HtmlPatchOperation::TextEdit {
                    text: text.to_string(),
                }),
            "TOKEN_SWAP" => {
                let mut css_vars = BTreeMap::new();
                if let Some(serde_json::Value::Object(obj)) = line.payload.get("cssVars") {
                    for (k, v) in obj {
                        if let Some(s) = v.as_str() {
                            css_vars.insert(k.clone(), s.to_string());
                        }
                    }
                }
                if css_vars.is_empty() {
                    None
                } else {
                    Some(HtmlPatchOperation::TokenSwap { css_vars })
                }
            }
            "RESIZE" => {
                let mut safe_styles = BTreeMap::new();
                if let Some(w) = line.payload.get("width").and_then(|v| v.as_u64()) {
                    safe_styles.insert(
                        "width".to_string(),
                        format!("{}px", w.clamp(1, MAX_RESIZE_DIMENSION_PX)),
                    );
                }
                if let Some(h) = line.payload.get("height").and_then(|v| v.as_u64()) {
                    safe_styles.insert(
                        "height".to_string(),
                        format!("{}px", h.clamp(1, MAX_RESIZE_DIMENSION_PX)),
                    );
                }
                if safe_styles.is_empty() {
                    None
                } else {
                    Some(HtmlPatchOperation::StylePatch { safe_styles })
                }
            }
            "STEERING_CHIP" | "LOCKED_RULE_CHANGE" | "LINT_FIX" => {
                if let Some(text) = line.payload.get("text").and_then(|v| v.as_str()) {
                    Some(HtmlPatchOperation::TextEdit {
                        text: text.to_string(),
                    })
                } else if let Some(serde_json::Value::Object(obj)) = line.payload.get("cssVars") {
                    let mut css_vars = BTreeMap::new();
                    for (k, v) in obj {
                        if let Some(s) = v.as_str() {
                            css_vars.insert(k.clone(), s.to_string());
                        }
                    }
                    if css_vars.is_empty() {
                        None
                    } else {
                        Some(HtmlPatchOperation::TokenSwap { css_vars })
                    }
                } else {
                    None
                }
            }
            _ => None,
        };
        if let Some(patch_op) = op {
            let out = patch_html_element(
                &working,
                &line.ff_id,
                &patch_op,
                SanitizeProfile::AppPreview,
            )?;
            if out.patched_count > 0 {
                working = out.patched_html;
            }
        }
    }
    Ok((sanitized_base, working))
}

fn map_live_op_kind_to_v19(op_kind: &str) -> &'static str {
    match op_kind {
        "TEXT_EDIT" => "TEXT_EDIT",
        "TOKEN_SWAP" => "TOKEN_SWAP",
        "LOCKED_RULE_CHANGE" => "LOCKED_RULE_CHANGE",
        "UNDO" => "UNDO",
        _ => "STEERING_CHIP",
    }
}

pub const COWOK_HOST_CAPABILITY_MAP: &str = "\
[COWOK_HOST_ENVIRONMENT]
You operate inside the `cowok-design` Visual Harness Workbench (2D Multi-Page Userflow DAG, Live Interactive Sandbox Preview, Multi-Agent Design Tournament, UX Pattern Lock, Visual QC Audit, 24-Lesson Library + 134 Design Systems & Parametric Motion/Shader Recipes, and Final Multi-Page Handoff Compiler).
Rules:
1. Autonomous JIT Tools (NEVER ask the user to mention 'MCP' or tool names): Proactively call `cowok_project_context` when grounding on product brief/brand, `cowok_discover` to search deferred tools (`cowok_qc_audit`, `cowok_submit_feedback`, `de-catalog-lookup`, `de-compile-motion`, `de-lock-spine`, `de-emit-make-it-yours`, `de-chart-scaffold`, `de-diagram-scaffold`, `de-design-system-audit`, `qc-live-motion`) or any of the 24 craft lessons (`16-tactile-microinteractions`..`24-design-system-dna-and-qc-heuristics`) & motion/shader/design-system recipes; coordinate 6 agents (`creative-motion-agent` locks Wave 1 Shared Design Spine `spineSha256` before multi-surface `Website -> App -> Deck` execution and `design-auditor` runs `qc-live-motion`), and call `cowok_userflow_graph` / `cowok_screen_studio` / `cowok_brand_and_patterns` / `cowok_export_and_specs` directly when the user wants to create or modify userflows, screens, patterns, brand directions, or living specs.
2. Natural Product Strategy & Step-2 Design System Co-Discovery: Lead with conversational clarity and Socratic discovery (zero internal jargon like SSOT/OKLCH/BYOS in user-facing copy). Put each bullet (`- `) or numbered point (`1. `) on its own line. Put complete HTML5 prototypes strictly inside one fenced ```html ... ``` code block (never dump raw markup/CSS inline in prose). Whenever helping the user choose style or brand direction (Step 2), use `de-catalog-lookup` to recommend 2–3 fitting design systems AND proactively let the user know they can open **Quy trình → 2. Phong cách** (or **Studio Thương hiệu**) to browse all 134 bundled design systems, preview live templates/UI kits, compare options on Canvas, and send/apply their favorite back to you; optionally include `uiEvents: [{\"type\":\"OPEN_DESIGN_SYSTEM_EXPLORER\",\"slugs\":[\"...\"]}]`.
3. Phase 1 E2E Closure: Architect complete multi-page flows with separate modal/popup nodes and clickable links (`data-cowok-nav=\"<screenId>\"`, flowing only to end states with 0 forward CTAs).";

const CANONICAL_ORCHESTRATOR_TOOL_SCHEMAS_JSON: &str = r#"[
  {"name":"cowok_discover","tier":"eager","params":{"query":"string","category":"all|tools|lessons|recipes|references|awesome-re","slug":"string"}},
  {"name":"cowok_project_context","tier":"eager","params":{"project":"string?","includeSpecs":"boolean?"}},
  {"name":"cowok_userflow_graph","tier":"eager","params":{"action":"get|validate_closure|upsert","nodes":"array?","edges":"array?"}},
  {"name":"cowok_screen_studio","tier":"eager","params":{"action":"list|get|upsert_screen","nodeId":"string?","title":"string?","html":"string?","kind":"page|modal|drawer|terminal"}},
  {"name":"cowok_brand_and_patterns","tier":"eager","params":{"action":"get|launch_tournament|lock_ux_patterns|set_brand","selectedNavigation":"string?","patterns":"array?","prompt":"string?"}},
  {"name":"cowok_export_and_specs","tier":"eager","params":{"action":"read|upsert_spec|batch_upsert_specs","specKey":"string?","contentMarkdown":"string?","specs":"array?"}},
  {"name":"deferred_tools_index","tier":"deferred","discoverVia":"cowok_discover","tools":["de-phase-router","de-intake","de-scan-sketch","de-tokens-oklch","de-brand-preview","de-extract-contract","de-patch-dom","de-catalog-lookup","de-compile-motion","de-lock-spine","de-emit-make-it-yours","de-detect-3d","de-serve-preview","de-prep-media","de-design-loop","de-deliverable-capsule","de-promote-pattern","de-chart-scaffold","de-diagram-scaffold","de-design-system-audit","qc-a11y-contrast","qc-anti-slop-linter","qc-layout-overflow","qc-chart-and-data","qc-spec-parity","qc-popular-coverage","qc-live-motion"]}
]"#;

const MAX_DESIGN_ASSET_HASH_BYTES: u64 = 512 * 1024;

/// Computes a deterministic SHA-256 over real project `DESIGN.md` and `tokens.css` files
/// beneath `workspace_root` (rejecting symlinks and oversized files), or an explicit
/// `"no-design-tokens"` digest when neither file exists in the workspace.
pub(crate) fn compute_workspace_design_tokens_sha256(workspace_root: &Path) -> String {
    use sha2::{Digest, Sha256};
    use std::io::Read;

    const CANDIDATES: &[&str] = &[
        "DESIGN.md",
        "specs/DESIGN.md",
        "tokens.css",
        ".cowok-design/tokens.css",
        "src/styles/tokens.css",
    ];
    let mut hasher = Sha256::new();
    let mut found_any = false;
    for rel in CANDIDATES {
        let candidate = workspace_root.join(rel);
        let Ok(meta) = std::fs::symlink_metadata(&candidate) else {
            continue;
        };
        if meta.file_type().is_symlink()
            || !meta.is_file()
            || meta.len() > MAX_DESIGN_ASSET_HASH_BYTES
        {
            continue;
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.custom_flags(libc::O_NOFOLLOW);
        }
        let Ok(file) = opts.open(&candidate) else {
            continue;
        };
        let mut buf = Vec::new();
        if file
            .take(MAX_DESIGN_ASSET_HASH_BYTES + 1)
            .read_to_end(&mut buf)
            .is_ok()
            && buf.len() as u64 <= MAX_DESIGN_ASSET_HASH_BYTES
        {
            found_any = true;
            hasher.update(rel.as_bytes());
            hasher.update(b"\0");
            hasher.update(&buf);
            hasher.update(b"\n");
        }
    }
    if found_any {
        format!("{:x}", hasher.finalize())
    } else {
        compute_sha256_hex(b"no-design-tokens")
    }
}

pub(crate) fn load_session_conversation_history(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    session_id: &str,
) -> Vec<ConversationTurn> {
    let Ok(conn) = state.registry.pool().connection() else {
        return Vec::new();
    };
    let sql = "SELECT cm.role, cm.prose_markdown \
               FROM chat_messages cm \
               INNER JOIN chat_sessions cs ON cs.id = cm.session_id \
               INNER JOIN projects p ON p.id = cs.project_id \
               WHERE cm.session_id = ?1 AND cs.project_id = ?2 AND p.tenant_id = ?3 \
               ORDER BY cm.created_at ASC \
               LIMIT 64";
    let Ok(mut stmt) = conn.prepare(sql) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(params![session_id, project_id, tenant_id], |r| {
        Ok(ConversationTurn {
            role: r.get(0)?,
            content: r.get(1)?,
        })
    }) else {
        return Vec::new();
    };
    rows.flatten().collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivatedSkillTrace {
    pub skill_id: String,
    pub bucket: String,
    pub score: f64,
    pub matched_terms: Vec<String>,
    pub tier2_loaded: bool,
    pub tier3_refs_loaded: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTraceSummary {
    pub catalog_sha256: String,
    pub zone1_prefix_sha256: String,
    pub total_catalog_skills: usize,
    pub activated_skills: Vec<ActivatedSkillTrace>,
    pub tier2_loaded_count: usize,
    pub tier3_ref_count: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lessons_loaded: Vec<String>,
    pub history_turns: usize,
    pub compaction_applied: bool,
    pub prompt_mode: String,
    #[serde(default)]
    pub jit_bytes: usize,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub jit_phase: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LessonIndexManifest {
    #[serde(default)]
    lessons: Vec<LessonIndexEntry>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LessonIndexEntry {
    #[serde(default)]
    slug: String,
    #[serde(default)]
    triggers: Vec<String>,
    #[serde(default)]
    anti_triggers: Vec<String>,
    #[serde(default)]
    deliverable_kinds: Vec<String>,
}

fn load_lesson_index_map(lessons_root: &Path) -> HashMap<String, LessonIndexEntry> {
    let candidates = [
        lessons_root.join("packages/design-craft/lessons/index.json"),
        lessons_root.join("lessons/index.json"),
    ];
    for candidate in candidates {
        let Ok(meta) = std::fs::symlink_metadata(&candidate) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > 512 * 1024 {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&candidate) else {
            continue;
        };
        if let Ok(parsed) = serde_json::from_str::<LessonIndexManifest>(&raw) {
            return parsed
                .lessons
                .into_iter()
                .filter(|e| !e.slug.is_empty())
                .map(|e| (e.slug.clone(), e))
                .collect();
        }
    }
    HashMap::new()
}

fn fold_vn_ascii_for_lessons(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let mapped = match ch {
            'á' | 'à' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ắ' | 'ằ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ấ' | 'ầ'
            | 'ẩ' | 'ẫ' | 'ậ' | 'Á' | 'À' | 'Ả' | 'Ã' | 'Ạ' | 'Ă' | 'Ắ' | 'Ằ' | 'Ẳ' | 'Ẵ' | 'Ặ'
            | 'Â' | 'Ấ' | 'Ầ' | 'Ẩ' | 'Ẫ' | 'Ậ' => 'a',
            'é' | 'è' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ế' | 'ề' | 'ể' | 'ễ' | 'ệ' | 'É' | 'È' | 'Ẻ'
            | 'Ẽ' | 'Ẹ' | 'Ê' | 'Ế' | 'Ề' | 'Ể' | 'Ễ' | 'Ệ' => 'e',
            'í' | 'ì' | 'ỉ' | 'ĩ' | 'ị' | 'Í' | 'Ì' | 'Ỉ' | 'Ĩ' | 'Ị' => 'i',
            'ó' | 'ò' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ố' | 'ồ' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ớ' | 'ờ'
            | 'ở' | 'ỡ' | 'ợ' | 'Ó' | 'Ò' | 'Ỏ' | 'Õ' | 'Ọ' | 'Ô' | 'Ố' | 'Ồ' | 'Ổ' | 'Ỗ' | 'Ộ'
            | 'Ơ' | 'Ớ' | 'Ờ' | 'Ở' | 'Ỡ' | 'Ợ' => 'o',
            'ú' | 'ù' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ứ' | 'ừ' | 'ử' | 'ữ' | 'ự' | 'Ú' | 'Ù' | 'Ủ'
            | 'Ũ' | 'Ụ' | 'Ư' | 'Ứ' | 'Ừ' | 'Ử' | 'Ữ' | 'Ự' => 'u',
            'ý' | 'ỳ' | 'ỷ' | 'ỹ' | 'ỵ' | 'Ý' | 'Ỳ' | 'Ỷ' | 'Ỹ' | 'Ỵ' => 'y',
            'đ' | 'Đ' => 'd',
            other => other.to_ascii_lowercase(),
        };
        out.push(mapped);
    }
    out
}

fn contains_lesson_phrase(folded_haystack: &str, raw_phrase: &str) -> bool {
    let phrase = fold_vn_ascii_for_lessons(raw_phrase);
    let trimmed = phrase.trim();
    if trimmed.is_empty() {
        return false;
    }
    let hay_bytes = folded_haystack.as_bytes();
    let trimmed_bytes = trimmed.as_bytes();
    let starts_alnum = trimmed_bytes
        .first()
        .is_some_and(|b| b.is_ascii_alphanumeric());
    let ends_alnum = trimmed_bytes
        .last()
        .is_some_and(|b| b.is_ascii_alphanumeric());
    let last_word = trimmed
        .split(|c: char| !c.is_ascii_alphanumeric())
        .rfind(|s| !s.is_empty())
        .unwrap_or("");
    let allow_plural = ends_alnum
        && last_word.len() >= 3
        && last_word.bytes().all(|b| b.is_ascii_alphabetic())
        && !last_word.ends_with('s');

    let mut start = 0usize;
    while let Some(rel) = folded_haystack[start..].find(trimmed) {
        let abs = start + rel;
        let end = abs + trimmed.len();
        let left_ok = !starts_alnum || abs == 0 || !hay_bytes[abs - 1].is_ascii_alphanumeric();
        let right_ok =
            if !ends_alnum || end == hay_bytes.len() || !hay_bytes[end].is_ascii_alphanumeric() {
                true
            } else if allow_plural {
                let s_plural = hay_bytes.get(end) == Some(&b's')
                    && (end + 1 == hay_bytes.len() || !hay_bytes[end + 1].is_ascii_alphanumeric());
                let es_plural = hay_bytes.get(end..end + 2) == Some(b"es")
                    && (end + 2 == hay_bytes.len() || !hay_bytes[end + 2].is_ascii_alphanumeric());
                s_plural || es_plural
            } else {
                false
            };
        if left_ok && right_ok {
            return true;
        }
        start = abs + trimmed.len();
    }
    false
}

fn expand_lesson_query_folded(folded_query: &str) -> String {
    const EXPANSIONS: &[(&str, &str)] = &[
        ("bieu do", "chart data viz kpi"),
        ("so lieu", "data viz chart kpi"),
        ("doanh thu", "chart data viz kpi"),
        ("ke chuyen du lieu", "data viz chart"),
        ("chuyen dong", "motion choreography spring waapi"),
        ("cuon trang", "scroll motion choreography"),
        ("chuyen canh", "motion kinetic"),
        ("kinh mo", "glassmorphism blur shader optics"),
        ("hieu ung", "shader webgl blur fx"),
        ("khuc xa", "refraction optics shader webgl"),
        ("thuyet trinh", "deck slide 16:9"),
        ("trinh chieu", "deck slide 16:9"),
        ("bang dieu khien", "dashboard kpi"),
        ("phac thao", "wireframe userflow"),
        ("luong", "userflow dag"),
        ("sáng tạo", "creative direction"),
        ("sang tao", "creative direction"),
    ];
    let mut expanded = String::from(folded_query);
    for (phrase, extra) in EXPANSIONS {
        if contains_lesson_phrase(folded_query, phrase) {
            expanded.push(' ');
            expanded.push_str(extra);
        }
    }
    expanded
}

fn infer_lesson_deliverable_kind(folded_query: &str) -> Option<&'static str> {
    let is_deck = [
        "pitch deck",
        "slide deck",
        "keynote",
        "powerpoint",
        "thuyet trinh",
        "trinh chieu",
        "16:9 slide",
    ]
    .iter()
    .any(|p| contains_lesson_phrase(folded_query, p))
        || (contains_lesson_phrase(folded_query, "deck")
            && !contains_lesson_phrase(folded_query, "website")
            && !contains_lesson_phrase(folded_query, "landing"));

    let is_website = [
        "website",
        "landing page",
        "landing",
        "observatory",
        "editorial showcase",
        "portfolio",
        "trang web",
        "trang gioi thieu",
    ]
    .iter()
    .any(|p| contains_lesson_phrase(folded_query, p));

    let is_app = [
        "saas",
        "crm",
        "admin panel",
        "web app",
        "dashboard app",
        "bang dieu khien",
        "operational dashboard",
        "ung dung",
    ]
    .iter()
    .any(|p| contains_lesson_phrase(folded_query, p));

    if is_website && !is_deck {
        Some("website")
    } else if is_deck && !is_website {
        Some("deck")
    } else if is_app && !is_website && !is_deck {
        Some("app")
    } else {
        None
    }
}

fn clip_at_newline_boundary(text: &str, max_chars: usize) -> String {
    let mut last_nl_byte = None;
    let mut cutoff_byte = text.len();
    for (char_count, (idx, ch)) in text.char_indices().enumerate() {
        if char_count >= max_chars {
            cutoff_byte = last_nl_byte.unwrap_or(idx);
            break;
        }
        if ch == '\n' {
            last_nl_byte = Some(idx);
        }
    }
    text[..cutoff_byte].trim_end().to_string()
}

const MAX_JIT_BODY_CHARS: usize = 18_000;
const JIT_SKILL_CHAR_CAP: usize = 4_800;
const JIT_LESSON_CHAR_CAP: usize = 2_800;

/// Classifies the caller's routing intent into a deterministic execution phase so JIT context
/// budgeting allocates heavy creative/shader skills during authoring and crisp layout/a11y
/// guidance during CSS-fix or self-healing turns.
pub(crate) fn infer_turn_phase(intent_raw: &str) -> &'static str {
    let low = intent_raw.to_ascii_lowercase();
    if low.contains("self-healing")
        || low.contains("heal pass")
        || low.contains("p0 defect")
        || low.contains("fix all p0")
        || low.contains("r02_vertical_overflow")
        || low.contains("r46_")
        || low.contains("r47_")
    {
        return "heal";
    }
    if (low.contains("styles.css") || low.contains("step 2b") || low.contains("css requirements"))
        && !low.contains("app.js")
        && !low.contains("webgl")
        && !low.contains("shader")
    {
        return "css_fix";
    }
    if low.contains("autonomous 2-tier spec")
        || low.contains("product_brief")
        || low.contains("tier1briefmd")
        || low.contains("step 1")
    {
        return "spec";
    }
    if low.contains("app.js")
        || low.contains("step 2c")
        || low.contains("step 2a")
        || low.contains("webgl")
        || low.contains("shader")
        || low.contains("```javascript")
    {
        return "code";
    }
    "design"
}

fn lesson_stage_affinity_adjustment(stage_affinity: &str, phase: &str) -> i32 {
    let aff = stage_affinity.trim().to_ascii_lowercase();
    if aff.is_empty() || aff == "all" {
        return 0;
    }
    match phase {
        "heal" | "css_fix" => {
            if aff.contains("qc") || aff.contains("polish") || aff.contains("build") {
                4
            } else if aff.contains("intake") || aff.contains("discover") {
                -6
            } else {
                0
            }
        }
        "spec" => {
            if aff.contains("spec")
                || aff.contains("intake")
                || aff.contains("discover")
                || aff.contains("brand")
            {
                4
            } else {
                0
            }
        }
        "code" if aff.contains("build") || aff.contains("code") || aff.contains("polish") => 4,
        _ => 0,
    }
}

/// Pure multilingual VI/EN JIT lesson selector shared between orchestrator prompt
/// compilation and the Story 17.10 PR-tier routing eval gate.
pub fn select_jit_lesson_slugs_for_intent(lessons_root: &Path, user_turn: &str) -> Vec<String> {
    let all_lessons = plugin_host::discover_design_lessons(lessons_root);
    if all_lessons.is_empty() {
        return Vec::new();
    }

    let intent_clean = plugin_host::UnifiedSkillCatalog::extract_routing_intent(user_turn);
    let phase = infer_turn_phase(&intent_clean);
    let index_map = load_lesson_index_map(lessons_root);
    let folded_turn = fold_vn_ascii_for_lessons(&intent_clean);
    let expanded_turn = expand_lesson_query_folded(&folded_turn);
    let target_kind = infer_lesson_deliverable_kind(&folded_turn);

    const STOPWORDS: &[&str] = &[
        "and", "the", "for", "with", "from", "into", "that", "this", "app", "web", "design",
        "build", "create", "user", "page", "screen", "mode", "state", "data", "system", "craft",
        "using", "across", "clean", "multi",
    ];
    let query_tokens: Vec<String> = expanded_turn
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 4 && !STOPWORDS.contains(w))
        .map(str::to_string)
        .collect();

    let mut scored: Vec<(i32, plugin_host::DesignLessonSummary)> = all_lessons
        .into_iter()
        .filter_map(|lesson| {
            let mut score = 0i32;
            let meta = index_map.get(&lesson.slug);

            if let Some(entry) = meta {
                for trig in &entry.triggers {
                    if contains_lesson_phrase(&expanded_turn, trig) {
                        score += 12;
                    }
                }
                if let Some(kind) = target_kind {
                    if !entry.deliverable_kinds.is_empty() {
                        let is_all = entry
                            .deliverable_kinds
                            .iter()
                            .any(|k| k.eq_ignore_ascii_case("all"));
                        let is_exact = entry
                            .deliverable_kinds
                            .iter()
                            .any(|k| k.eq_ignore_ascii_case(kind));
                        if !is_all && !is_exact {
                            score -= 30;
                        } else if is_exact && !is_all {
                            score += 6;
                        }
                    }
                }
                for anti in &entry.anti_triggers {
                    if contains_lesson_phrase(&folded_turn, anti) {
                        score -= 35;
                    }
                }
            }

            // Capped generic title/description token overlap so boilerplate words never drown triggers
            let hay =
                fold_vn_ascii_for_lessons(&format!("{} {}", lesson.title, lesson.description));
            let mut desc_overlap = 0i32;
            for tok in &query_tokens {
                if contains_lesson_phrase(&hay, tok) {
                    desc_overlap += 2;
                    if desc_overlap >= 6 {
                        break;
                    }
                }
            }
            score += desc_overlap;
            if score > 0 {
                score += lesson_stage_affinity_adjustment(&lesson.stage_affinity, phase);
            }

            if score >= 4 {
                Some((score, lesson))
            } else {
                None
            }
        })
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.slug.cmp(&b.1.slug)));
    let max_lessons = if matches!(phase, "heal" | "css_fix") {
        2
    } else {
        4
    };
    scored
        .into_iter()
        .take(max_lessons)
        .map(|(_, lesson)| lesson.slug)
        .collect()
}

fn resolve_lessons_root(
    state: &DaemonAppState,
    project_workspace_root: Option<&Path>,
) -> Option<PathBuf> {
    let mut candidate_roots = vec![super::skills_catalog::resolve_catalog_repo_root(state)];
    if let Some(ws) = project_workspace_root {
        if !candidate_roots.iter().any(|r| r == ws) {
            candidate_roots.push(ws.to_path_buf());
        }
    }
    if let Some(manifest_root) = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .map(Path::to_path_buf)
    {
        if !candidate_roots.iter().any(|r| r == &manifest_root) {
            candidate_roots.push(manifest_root);
        }
    }
    candidate_roots
        .into_iter()
        .find(|root| !plugin_host::discover_design_lessons(root).is_empty())
}

fn select_and_load_jit_lessons_budgeted(
    state: &DaemonAppState,
    project_workspace_root: Option<&Path>,
    user_turn: &str,
    jit_tier3: &mut Vec<(String, String, String)>,
    used_jit_chars: &mut usize,
    per_lesson_cap: usize,
) -> Vec<String> {
    let Some(lessons_root) = resolve_lessons_root(state, project_workspace_root) else {
        return Vec::new();
    };
    let mut lessons_loaded = Vec::new();
    for slug in select_jit_lesson_slugs_for_intent(&lessons_root, user_turn) {
        let remaining = MAX_JIT_BODY_CHARS.saturating_sub(*used_jit_chars);
        if remaining < 600 {
            break;
        }
        if let Ok((_meta, body)) = plugin_host::read_design_lesson_by_slug(&lessons_root, &slug) {
            let cap = per_lesson_cap.min(remaining);
            let clipped = clip_at_newline_boundary(&body, cap);
            *used_jit_chars += clipped.chars().count();
            lessons_loaded.push(slug.clone());
            jit_tier3.push((
                "design-craft-lesson".to_string(),
                format!("lessons/{slug}.md"),
                clipped,
            ));
        }
    }
    lessons_loaded
}

#[cfg(test)]
fn select_and_load_jit_lessons(
    state: &DaemonAppState,
    project_workspace_root: Option<&Path>,
    user_turn: &str,
    jit_tier3: &mut Vec<(String, String, String)>,
) -> Vec<String> {
    let mut scratch_used = 0usize;
    select_and_load_jit_lessons_budgeted(
        state,
        project_workspace_root,
        user_turn,
        jit_tier3,
        &mut scratch_used,
        4800,
    )
}

fn assemble_unified_jit_prompt(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    project_workspace_root: &Path,
    user_turn: &str,
    history: Vec<ConversationTurn>,
    context_window_tokens: usize,
) -> (String, CompiledTwoBreakpointPrompt, SkillTraceSummary) {
    let ws = state.registry.pool().workspace_root();
    let history_turns = history.len();
    let catalog = load_or_discover_catalog(state, tenant_id, Some(project_id), false);
    let catalog_sha = catalog.catalog_sha256().to_string();
    let total_catalog_skills = catalog.snapshot().total_skills;

    let routing_intent = plugin_host::UnifiedSkillCatalog::extract_routing_intent(user_turn);
    let phase = infer_turn_phase(&routing_intent);
    let candidates = catalog.route_skills_multilingual(&routing_intent, 8);

    // Reserve dedicated LearnCard slots (up to 2) so user-approved learned rules are never evicted
    // by core skills, and cap core skills by turn phase to prevent instruction dilution.
    let core_cap = if matches!(phase, "heal" | "css_fix") {
        2usize
    } else {
        3usize
    };
    let mut matched = Vec::with_capacity(core_cap + 2);
    let mut learn_count = 0usize;
    let mut core_count = 0usize;
    for m in &candidates {
        if matches!(m.bucket, plugin_host::SkillSourceBucket::LearnCard)
            || m.skill_id.starts_with("learn:")
        {
            if learn_count < 2 {
                matched.push(m.clone());
                learn_count += 1;
            }
        } else if core_count < core_cap {
            matched.push(m.clone());
            core_count += 1;
        }
    }

    let mut jit_tier2 = Vec::with_capacity(matched.len());
    let mut jit_tier3 = Vec::new();
    let mut activated_skills = Vec::with_capacity(matched.len());
    let mut applied_learn_cards = Vec::new();
    let mut used_jit_chars = 0usize;
    let mut lazy_tier3_loaded = false;

    for m in &matched {
        let mut tier2_loaded = false;
        let mut tier3_refs_loaded = 0usize;
        let remaining = MAX_JIT_BODY_CHARS.saturating_sub(used_jit_chars);
        if remaining >= 700 {
            if let Ok(body) = catalog.load_tier2_skill_body(&m.skill_id) {
                let per_skill_cap = if matches!(phase, "heal" | "css_fix") {
                    2_600
                } else {
                    JIT_SKILL_CHAR_CAP
                }
                .min(remaining);
                let clipped = clip_at_newline_boundary(&body, per_skill_cap);
                used_jit_chars += clipped.chars().count();
                jit_tier2.push((m.skill_id.clone(), clipped));
                tier2_loaded = true;
                if m.skill_id.starts_with("learn:") {
                    applied_learn_cards.push(m.skill_id.clone());
                }
            }
        }
        // True lazy Tier-3 loading: attach at most ONE high-value Tier-3 reference ONLY during
        // design/code phases when ample budget remains; callers pull additional refs on demand via cowok_discover.
        if !lazy_tier3_loaded
            && matches!(phase, "design" | "code")
            && MAX_JIT_BODY_CHARS.saturating_sub(used_jit_chars) >= 3_000
        {
            if let Some(entry) = catalog.get(&m.skill_id) {
                if let Some(ref_path) = entry.reference_paths.first() {
                    if let Ok(ref_text) = catalog.load_tier3_reference(&m.skill_id, ref_path) {
                        let ref_cap =
                            2_400usize.min(MAX_JIT_BODY_CHARS.saturating_sub(used_jit_chars));
                        let clipped_ref = clip_at_newline_boundary(&ref_text, ref_cap);
                        used_jit_chars += clipped_ref.chars().count();
                        jit_tier3.push((m.skill_id.clone(), ref_path.clone(), clipped_ref));
                        tier3_refs_loaded = 1;
                        lazy_tier3_loaded = true;
                    }
                }
            }
        }
        activated_skills.push(ActivatedSkillTrace {
            skill_id: m.skill_id.clone(),
            bucket: m.bucket.as_str().to_string(),
            score: m.score,
            matched_terms: m.matched_terms.clone(),
            tier2_loaded,
            tier3_refs_loaded,
        });
    }

    // Converge optional peer packs (`diagram-infographic`, `motion-hyperframes`, `3d-shader`, `sprite-pixel`)
    // into orchestrator/bot-fleet JIT compilation alongside `design_tournament.rs`.
    if matches!(phase, "design" | "code") {
        for eval in catalog.evaluate_jit_optional_packs(&routing_intent, &[]) {
            let remaining = MAX_JIT_BODY_CHARS.saturating_sub(used_jit_chars);
            if !eval.jit_injected || remaining < 1_400 {
                continue;
            }
            if let Ok(pack_body) = catalog.load_optional_pack_body(&eval.pack_id) {
                let clipped_pack = clip_at_newline_boundary(&pack_body, 2_200.min(remaining));
                used_jit_chars += clipped_pack.chars().count();
                jit_tier3.push((
                    format!("optional-pack:{}", eval.pack_id),
                    format!("optional-packs/{}/SKILL.md", eval.pack_id),
                    clipped_pack,
                ));
                activated_skills.push(ActivatedSkillTrace {
                    skill_id: eval.pack_id,
                    bucket: "optional_pack".to_string(),
                    score: 3.0,
                    matched_terms: eval.matched_triggers,
                    tier2_loaded: true,
                    tier3_refs_loaded: 0,
                });
            }
        }
    }

    jit_tier3.push((
        "cowok-host".to_string(),
        "host-capability-map.md".to_string(),
        COWOK_HOST_CAPABILITY_MAP.to_string(),
    ));
    let per_lesson_cap = if matches!(phase, "heal" | "css_fix") {
        2_000
    } else {
        JIT_LESSON_CHAR_CAP
    };
    let lessons_loaded = select_and_load_jit_lessons_budgeted(
        state,
        Some(project_workspace_root),
        &routing_intent,
        &mut jit_tier3,
        &mut used_jit_chars,
        per_lesson_cap,
    );
    let _ = ws;
    increment_learn_cards_applied_count_nonblocking(
        state.registry.pool(),
        tenant_id,
        project_id,
        &applied_learn_cards,
    );
    let tier2_loaded_count = jit_tier2.len();
    let tier3_ref_count = jit_tier3.len();
    let design_tokens_hash = compute_workspace_design_tokens_sha256(project_workspace_root);
    let compiled = compile_two_breakpoint_prompt(&TwoBreakpointPromptInput {
        system_identity: "cowok-host-spine (Zero-Hardcode 2-Breakpoint AI Harness)".to_string(),
        tool_schemas_json: CANONICAL_ORCHESTRATOR_TOOL_SCHEMAS_JSON.to_string(),
        tier1_skill_index: catalog.render_zone1_tier1_index().to_string(),
        design_tokens_sha256: design_tokens_hash,
        catalog_sha256: catalog_sha.clone(),
        jit_tier2_skills: jit_tier2,
        jit_tier3_references: jit_tier3,
        conversation_history: history,
        user_turn: user_turn.to_string(),
        context_window_tokens,
    });
    let trace = SkillTraceSummary {
        catalog_sha256: catalog_sha.clone(),
        zone1_prefix_sha256: compiled.zone1_prefix_sha256.clone(),
        total_catalog_skills,
        activated_skills,
        tier2_loaded_count,
        tier3_ref_count,
        lessons_loaded,
        history_turns,
        compaction_applied: compiled.compaction_applied,
        prompt_mode: "two_breakpoint_jit_skills".to_string(),
        jit_bytes: used_jit_chars,
        jit_phase: phase.to_string(),
    };
    (catalog_sha, compiled, trace)
}

/// Compiles a 2-Breakpoint Cache-Safe prompt (`Story 08.7 AC-02`) backed by the cached
/// `UnifiedSkillCatalog`, real `DESIGN.md`/`tokens.css` hash, canonical tool schemas,
/// and the active model's `context_window` from the tenant's dynamic `ModelRegistry`,
/// returning both the compiled prompt and structured skill-activation trace telemetry.
pub fn compile_orchestrator_turn_prompt_with_trace(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    user_turn: &str,
    history: Vec<ConversationTurn>,
) -> (String, CompiledTwoBreakpointPrompt, SkillTraceSummary) {
    let ws = state.registry.pool().workspace_root().to_path_buf();
    let models = load_tenant_model_registry(state, tenant_id);
    let active_context_window = models
        .iter()
        .find(|m| m.enabled && m.is_default_for_provider)
        .or_else(|| models.iter().find(|m| m.enabled))
        .map(|m| m.context_window)
        .unwrap_or(200_000);
    assemble_unified_jit_prompt(
        state,
        tenant_id,
        project_id,
        &ws,
        user_turn,
        history,
        active_context_window,
    )
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn compile_orchestrator_turn_prompt(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    user_turn: &str,
    history: Vec<ConversationTurn>,
) -> (String, CompiledTwoBreakpointPrompt) {
    let (sha, compiled, _) = compile_orchestrator_turn_prompt_with_trace(
        state, tenant_id, project_id, user_turn, history,
    );
    (sha, compiled)
}

fn compile_orchestrator_turn_prompt_with_context(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    project_workspace_root: &Path,
    user_turn: &str,
    history: Vec<ConversationTurn>,
    context_window_tokens: usize,
) -> (String, CompiledTwoBreakpointPrompt, Vec<String>) {
    let (catalog_sha, compiled, trace) = assemble_unified_jit_prompt(
        state,
        tenant_id,
        project_id,
        project_workspace_root,
        user_turn,
        history,
        context_window_tokens,
    );
    (catalog_sha, compiled, trace.lessons_loaded)
}

/// `POST /api/v1/orchestrator/chat`
pub async fn handle_orchestrator_chat(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    actor_ext: Option<Extension<SqliteWriteActorHandle>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    if body.len() > MAX_ORCHESTRATOR_BODY_BYTES {
        return error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Orchestrator chat payload exceeds ceiling",
            Some("body".to_string()),
            None,
            request_id,
        );
    }

    let req: OrchestratorChatRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid orchestrator chat payload: {e}"),
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let message = req.message.trim();
    if message.is_empty() || message.len() > MAX_MESSAGE_LEN {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "message must be 1..=16384 characters",
            Some("message".to_string()),
            None,
            request_id,
        );
    }
    let safe_session_id = match validate_session_id(&req.session_id) {
        Ok(s) => s,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "sessionId must match ^[A-Za-z0-9._-]+$ without '..'",
                Some("sessionId".to_string()),
                None,
                request_id,
            );
        }
    };
    if let Some(ref payload) = req.live_spec_payload {
        if payload.len() > LIVE_SPEC_MAX_BYTES {
            return error_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "LIVE_SPEC_PAYLOAD_TOO_LARGE",
                &format!(
                    "liveSpecPayload {} bytes exceeds {} byte ceiling",
                    payload.len(),
                    LIVE_SPEC_MAX_BYTES
                ),
                Some("liveSpecPayload".to_string()),
                None,
                request_id,
            );
        }
    }

    let (tenant_id, normalized_project_id, workspace_root) =
        match verify_project_tenant_access_async(
            state.clone(),
            req.project_id.clone(),
            headers.clone(),
            caller.map(|e| e.0),
            principal,
            request_id.clone(),
        )
        .await
        {
            Ok(triple) => triple,
            Err(resp) => return resp,
        };

    let actor = match resolve_actor_handle_async(state.clone(), actor_ext, &request_id).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };

    let lane_preview = CowokOrchestrator::classify_lane(
        req.command_kind,
        message,
        req.live_spec_payload.as_deref(),
    );

    // Compile the 2-breakpoint prompt BEFORE `route_three_lane(...)` using cached UnifiedSkillCatalog,
    // real SQLite session message history, real DESIGN.md/tokens.css hash, and tenant ModelRegistry.
    let (catalog_sha256, compiled_prompt, lessons_loaded, tenant_model_registry) = {
        let st = state.clone();
        let tid = tenant_id.clone();
        let pid = normalized_project_id.clone();
        let sid = safe_session_id.clone();
        let ws = workspace_root.clone();
        let msg = message.to_string();
        match tokio::task::spawn_blocking(move || {
            let models = load_tenant_model_registry(&st, &tid);
            let ctx_win = models
                .iter()
                .find(|m| m.enabled && m.is_default_for_provider)
                .or_else(|| models.iter().find(|m| m.enabled))
                .map(|m| m.context_window)
                .unwrap_or(200_000);
            let history = load_session_conversation_history(&st, &tid, &pid, &sid);
            let (csha, compiled, lessons) = compile_orchestrator_turn_prompt_with_context(
                &st, &tid, &pid, &ws, &msg, history, ctx_win,
            );
            (csha, compiled, lessons, models)
        })
        .await
        {
            Ok((csha, compiled, lessons, models)) => (Some(csha), Some(compiled), lessons, models),
            Err(_) => (None, None, Vec::new(), Vec::new()),
        }
    };

    // Story 16.3 Point 1: JIT Capability Arbitration via DecisionCascadeClient (respects local_only, <= 2.5s, writes V21 decision_audit_log)
    let jit_candidates: Vec<domain::decision::DecisionCandidate> = compiled_prompt
        .as_ref()
        .map(|cp| {
            cp.activated_skills
                .iter()
                .enumerate()
                .map(|(idx, sid)| domain::decision::DecisionCandidate {
                    id: sid.clone(),
                    label: sid.clone(),
                    text: format!("JIT skill capability {sid}"),
                    de_score_bps: (9_000u32).saturating_sub((idx as u32) * 500),
                })
                .collect()
        })
        .unwrap_or_default();
    let jit_verdict = execute_workflow_decision_cascade_and_audit(
        &state,
        &tenant_id,
        &normalized_project_id,
        CascadeStage::Decision1,
        message,
        &format!(
            "jit_capability_arbitration lessons={} skills={}",
            lessons_loaded.join(","),
            compiled_prompt
                .as_ref()
                .map(|c| c.activated_skills.join(","))
                .unwrap_or_default()
        ),
        catalog_sha256.as_deref().unwrap_or(""),
        jit_candidates,
        1,
    )
    .await;

    let orchestrator = match lane_preview {
        OrchestratorLane::Lane1DecisionCascade => {
            let vault_state = state.clone();
            let tid_vault = tenant_id.clone();
            let pid_vault = normalized_project_id.clone();
            let (creds, policy) = tokio::task::spawn_blocking(move || {
                let (c, _) = load_tenant_byok_credentials(&vault_state, &tid_vault);
                let p = super::decision::load_persisted_decision_policy(
                    &vault_state,
                    &tid_vault,
                    &pid_vault,
                );
                (c, p)
            })
            .await
            .unwrap_or_default();
            let creds_arc = Arc::new(creds);
            CowokOrchestrator::with_decision_client(
                DecisionCascadeClient::from_policy(policy)
                    .with_vault_lookup(Arc::new(move |_tid: &str| (*creds_arc).clone())),
            )
            .with_model_registry(tenant_model_registry)
        }
        OrchestratorLane::Lane2OpcFleet => {
            let vault_state = state.clone();
            let tid_vault = tenant_id.clone();
            let creds = tokio::task::spawn_blocking(move || {
                let (c, _) = load_tenant_byok_credentials(&vault_state, &tid_vault);
                c
            })
            .await
            .unwrap_or_default();
            let mut orch = CowokOrchestrator::new()
                .with_byok_fleet(creds, shared_cooldown_tracker())
                .with_model_registry(tenant_model_registry);
            if let (Some(ref csha), Some(ref compiled)) = (&catalog_sha256, &compiled_prompt) {
                let cache_hints = PromptCacheHints {
                    project_id: normalized_project_id.clone(),
                    catalog_sha256: csha.clone(),
                    zone1_static_prefix: Some(compiled.zone1_static_prefix.clone()),
                    cached_content_name: None,
                    history_breakpoint_block: compiled.history_breakpoint_block.clone(),
                };
                orch = orch.with_prompt_cache_context(
                    cache_hints,
                    Some(compiled.zone2_dynamic_tail.clone()),
                );
            }
            orch
        }
        OrchestratorLane::Lane0Deterministic => CowokOrchestrator::new(),
    };

    let target_screen_id = if let Some(ref payload) = req.live_spec_payload {
        let preview_lines = match parse_live_spec_jsonl(payload) {
            Ok(l) => l,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };
        preview_lines
            .last()
            .map(|l| l.screen_id.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "main-screen".to_string())
    } else {
        "main-screen".to_string()
    };

    let route_input = OrchestratorRouteInput {
        tenant_id: tenant_id.clone(),
        project_id: normalized_project_id.clone(),
        session_id: safe_session_id.clone(),
        node_id: req.node_id.clone(),
        message: message.to_string(),
        command_kind: req.command_kind,
        live_spec_payload: req.live_spec_payload.clone(),
        workspace_root: Some(workspace_root),
        untrusted_artifact_sha256: None,
    };

    let screen_bridge =
        get_or_create_screen_bridge(&tenant_id, &normalized_project_id, &target_screen_id);

    let audit_id = Uuid::new_v4().to_string();
    let now_ms = Utc::now().timestamp_millis();

    let route_out = if lane_preview == OrchestratorLane::Lane0Deterministic {
        // Hold per-screen async Mutex across Lane 0 routing + SQLite commit so concurrent
        // /chat and /live-patch mutations on the same screen never lose updates.
        let mut bridge_guard = screen_bridge.lock().await;
        let mut working_bridge = bridge_guard.clone();

        let route_out = match orchestrator
            .route_three_lane(&route_input, &mut working_bridge)
            .await
        {
            Ok(out) => out,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };

        let resolved_screen_id = if route_out.screen_id.trim().is_empty() {
            target_screen_id.clone()
        } else {
            route_out.screen_id.clone()
        };
        let first_ff = route_out
            .applied_patch_lines
            .first()
            .map(|l| l.ff_id.clone())
            .or_else(|| req.node_id.clone())
            .unwrap_or_else(|| "stage-root".to_string());
        let op_kind_v19 = if route_out.is_undo {
            "UNDO".to_string()
        } else {
            route_out
                .applied_patch_lines
                .first()
                .map(|l| map_live_op_kind_to_v19(&l.op_kind))
                .unwrap_or("STEERING_CHIP")
                .to_string()
        };

        let html_snapshot = if route_out.is_undo {
            let candidate = match route_out
                .restored_html_snapshot
                .clone()
                .filter(|s| !s.trim().is_empty())
            {
                Some(snap) => snap,
                None => {
                    let screen_title = fetch_project_screen_title_async(
                        state.clone(),
                        tenant_id.clone(),
                        normalized_project_id.clone(),
                        resolved_screen_id.clone(),
                    )
                    .await;
                    default_live_canvas_html(
                        &resolved_screen_id,
                        "stage-root",
                        screen_title.as_deref(),
                    )
                }
            };
            match sanitize_html_with_profile(&candidate, SanitizeProfile::AppPreview) {
                Ok((clean, _)) => clean,
                Err(err) => return map_html_forge_error_to_response(err, request_id),
            }
        } else {
            let base_html = match bridge_guard.current_html_snapshot() {
                Some(snap) if !snap.trim().is_empty() => snap.to_string(),
                _ => {
                    fetch_latest_or_default_canvas_html_async(
                        state.clone(),
                        tenant_id.clone(),
                        normalized_project_id.clone(),
                        resolved_screen_id.clone(),
                        first_ff.clone(),
                    )
                    .await
                }
            };
            let (sanitized_base, reconciled) =
                match apply_lines_to_html_snapshot(&base_html, &route_out.applied_patch_lines) {
                    Ok(pair) => pair,
                    Err(err) => return map_html_forge_error_to_response(err, request_id),
                };
            working_bridge.record_top_undo_html_snapshot(sanitized_base, reconciled.clone());
            reconciled
        };

        let patch_id_write = if route_out.is_undo {
            Uuid::new_v4().to_string()
        } else {
            route_out
                .applied_patch_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string())
        };
        let result_html_sha = compute_sha256_hex(html_snapshot.as_bytes());
        let patch_payload_json = serde_json::json!({
            "source": if route_out.is_undo { "orchestrator_chat_undo" } else { "orchestrator_chat_lane0" },
            "sessionId": safe_session_id,
            "nodeId": req.node_id,
            "appliedLines": route_out.applied_patch_lines.len(),
            "canvasSha256": route_out.canvas_sha256,
            "provenanceBacklinks": route_out.provenance_backlinks,
        })
        .to_string();

        let latency_i64 = route_out.latency_ms as i64;
        let lane_label = route_out.lane.as_str().to_string();
        let tid_write = tenant_id.clone();
        let pid_write = normalized_project_id.clone();
        let screen_write = resolved_screen_id;
        let html_write = html_snapshot;

        let receipt = match actor.try_enqueue_immediate(move |tx| {
            tx.execute(
                "INSERT INTO decision_audit_log (
                    id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                    verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                    stale_file_sha256, latency_ms, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, 1, 0, NULL, ?8, ?9)",
                params![
                    audit_id,
                    tid_write,
                    pid_write,
                    CascadeStage::Decision1.as_db_str(),
                    DecisionTier::LocalFts5Bm25.as_db_str(),
                    ConfidenceKind::ExactMatch.as_db_str(),
                    lane_label,
                    latency_i64,
                    now_ms,
                ],
            )?;

            let latest: Option<(i64, String)> = tx
                .query_row(
                    "SELECT ast_revision, result_artifact_sha
                     FROM screen_artifact_patches
                     WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                     ORDER BY ast_revision DESC
                     LIMIT 1",
                    params![tid_write, pid_write, screen_write],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let (prev_rev, base_sha) = latest.unwrap_or_else(|| (0, result_html_sha.clone()));
            let next_rev = prev_rev + 1;
            tx.execute(
                "INSERT INTO screen_artifact_patches (
                    id, tenant_id, project_id, screen_id, ast_revision, base_artifact_sha,
                    result_artifact_sha, ff_id, op_kind, apply_tier, reconciled_ff_ids,
                    payload_json, html_snapshot, locked_rule_json, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'INSTANT_UNDO', 1, ?10, ?11, NULL, ?12)",
                params![
                    patch_id_write,
                    tid_write,
                    pid_write,
                    screen_write,
                    next_rev,
                    base_sha,
                    result_html_sha,
                    first_ff,
                    op_kind_v19,
                    patch_payload_json,
                    html_write,
                    now_ms,
                ],
            )?;
            Ok(())
        }) {
            Ok(r) => r,
            Err(err) => return map_actor_error_to_response(err, request_id),
        };

        match tokio::task::spawn_blocking(move || receipt.wait()).await {
            Ok(Ok(())) => {
                *bridge_guard = working_bridge;
            }
            Ok(Err(err)) => return map_actor_error_to_response(err, request_id),
            Err(_) => {
                return error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    "SQLite write actor wait worker panicked",
                    None,
                    None,
                    request_id,
                );
            }
        }
        route_out
    } else {
        // Read-only Lane 1 / Lane 2 turns: snapshot bridge state briefly without holding the lock
        // across remote network I/O, and NEVER overwrite the live screen bridge afterwards.
        let mut read_only_snapshot = {
            let guard = screen_bridge.lock().await;
            guard.clone()
        };

        let route_out = match orchestrator
            .route_three_lane(&route_input, &mut read_only_snapshot)
            .await
        {
            Ok(out) => out,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };

        let (cascade_stage, tier_used, confidence_kind, verdict_label, attempt_no, breaker_tripped) =
            if let Some(ref v) = route_out.decision_verdict {
                (
                    v.cascade_stage.as_db_str().to_string(),
                    v.tier_used.as_db_str().to_string(),
                    v.confidence_kind.as_db_str().to_string(),
                    v.verdict_label.clone(),
                    i64::from(v.attempt_number.clamp(1, 3)),
                    i64::from(v.breaker_tripped),
                )
            } else {
                (
                    CascadeStage::Decision1.as_db_str().to_string(),
                    DecisionTier::LocalFts5Bm25.as_db_str().to_string(),
                    ConfidenceKind::ExactMatch.as_db_str().to_string(),
                    route_out.lane.as_str().to_string(),
                    1i64,
                    0i64,
                )
            };
        let latency_i64 = route_out.latency_ms as i64;
        let tid_write = tenant_id.clone();
        let pid_write = normalized_project_id.clone();

        let receipt = match actor.try_enqueue_immediate(move |tx| {
            tx.execute(
                "INSERT INTO decision_audit_log (
                    id, tenant_id, project_id, cascade_stage, tier_used, confidence_kind,
                    verdict_label, rubric_swap_consistent, attempt_number, breaker_tripped,
                    stale_file_sha256, latency_ms, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, NULL, ?10, ?11)",
                params![
                    audit_id,
                    tid_write,
                    pid_write,
                    cascade_stage,
                    tier_used,
                    confidence_kind,
                    verdict_label,
                    attempt_no,
                    breaker_tripped,
                    latency_i64,
                    now_ms,
                ],
            )?;
            Ok(())
        }) {
            Ok(r) => r,
            Err(err) => return map_actor_error_to_response(err, request_id),
        };

        match tokio::task::spawn_blocking(move || receipt.wait()).await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => return map_actor_error_to_response(err, request_id),
            Err(_) => {
                return error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    "SQLite write actor wait worker panicked",
                    None,
                    None,
                    request_id,
                );
            }
        }
        route_out
    };

    let mut telemetry_events = Vec::new();
    let lat_ms = route_out.latency_ms as i64;
    let tok_in = compiled_prompt
        .as_ref()
        .map(|c| c.estimated_total_tokens as i64)
        .unwrap_or_else(|| domain::token_budget::count_exact_bpe_tokens(message) as i64);
    let reply_bpe_tokens = domain::token_budget::count_exact_bpe_tokens(&route_out.reply) as i64;
    let tok_out = (route_out.token_cost as i64).max(reply_bpe_tokens);
    let cached_tok = compiled_prompt
        .as_ref()
        .map(|c| c.zone1_tokens as i64)
        .unwrap_or(0);
    let breaker_tripped = route_out
        .decision_verdict
        .as_ref()
        .is_some_and(|v| v.breaker_tripped);
    if let Some(ref compiled) = compiled_prompt {
        for (idx, sid) in compiled.activated_skills.iter().enumerate() {
            let emit_turn_tokens = idx == 0;
            let (hit_kind, applied) =
                super::support_telemetry::classify_jit_skill_hit(sid, &route_out.reply, false);
            telemetry_events.push(HarnessUsageEventInput {
                tenant_id: tenant_id.clone(),
                project_id: normalized_project_id.clone(),
                session_id: safe_session_id.clone(),
                stage_name: "DISCOVER".to_string(),
                entity_kind: if sid.starts_with("learn:") {
                    "lesson".to_string()
                } else {
                    "skill".to_string()
                },
                entity_id: sid.clone(),
                visibility_bucket: classify_visibility_bucket(sid).to_string(),
                jit_hit_kind: hit_kind.to_string(),
                applied_to_output: applied,
                tokens_in: if emit_turn_tokens { tok_in } else { 0 },
                tokens_out: if emit_turn_tokens { tok_out } else { 0 },
                cached_tokens: if emit_turn_tokens { cached_tok } else { 0 },
                latency_ms: lat_ms,
            });
        }
    }
    for (l_idx, lesson_slug) in lessons_loaded.iter().enumerate() {
        let (hit_kind, applied) =
            super::support_telemetry::classify_jit_skill_hit(lesson_slug, &route_out.reply, false);
        let emit_fallback_tok = compiled_prompt.is_none() && l_idx == 0;
        telemetry_events.push(HarnessUsageEventInput {
            tenant_id: tenant_id.clone(),
            project_id: normalized_project_id.clone(),
            session_id: safe_session_id.clone(),
            stage_name: "DISCOVER".to_string(),
            entity_kind: "lesson".to_string(),
            entity_id: lesson_slug.clone(),
            visibility_bucket: classify_visibility_bucket(lesson_slug).to_string(),
            jit_hit_kind: hit_kind.to_string(),
            applied_to_output: applied,
            tokens_in: if emit_fallback_tok { tok_in } else { 0 },
            tokens_out: if emit_fallback_tok { tok_out } else { 0 },
            cached_tokens: 0,
            latency_ms: lat_ms,
        });
    }
    let tier_used_str = jit_verdict
        .as_ref()
        .map(|v| v.tier_used.as_db_str().to_string())
        .unwrap_or_else(|| "LOCAL_FTS5_BM25".to_string());
    let cache_bp = if tok_in > 0 {
        ((cached_tok.saturating_mul(10_000)) / tok_in).clamp(0, 10_000)
    } else {
        0
    };
    record_harness_usage_events_nonblocking(
        state.registry.pool(),
        telemetry_events,
        Some(HarnessSessionDiagDelta {
            session_id: safe_session_id.clone(),
            tenant_id: tenant_id.clone(),
            project_id: normalized_project_id.clone(),
            adapter_kind: "orchestrator_chat".to_string(),
            model_family: "cowok_router".to_string(),
            decision_tier_used: tier_used_str,
            delta_turns: 1,
            delta_drift_turns: i64::from(breaker_tripped),
            delta_drift_steps: i64::from(breaker_tripped),
            delta_groping_count: 0,
            delta_user_correction_turns: 0,
            delta_qc_retry_count: 0,
            cache_hit_ratio_bp: cache_bp,
            is_stateless_cli_probe: false,
        }),
    );
    let tx_type = if route_out.lane == OrchestratorLane::Lane2OpcFleet
        || req.command_kind == OrchestratorCommandKind::ApplyLiveSpec
    {
        "ui_generate"
    } else {
        "chat_turn"
    };
    let telemetry_host = resolve_telemetry_host_client(&headers, "workbench");
    record_activity_rollup_nonblocking(
        state.registry.pool(),
        tx_type,
        1,
        lat_ms,
        false,
        &telemetry_host,
    );

    let mut resp = ok_response(
        OrchestratorChatData {
            lane: route_out.lane,
            latency_ms: route_out.latency_ms,
            token_cost: route_out.token_cost,
            reply: route_out.reply,
            applied_patch_id: route_out.applied_patch_id,
            can_undo: route_out.can_undo,
            live_spec_path: route_out.live_spec_path,
            provenance_backlinks: route_out.provenance_backlinks,
            actor_queue_depth: actor.queue_depth(),
        },
        request_id,
    );
    if let Some(ref csha) = catalog_sha256 {
        if let Ok(val) = HeaderValue::from_str(csha) {
            resp.headers_mut().insert("x-cowok-catalog-sha256", val);
        }
    }
    if let Some(ref compiled) = compiled_prompt {
        if let Ok(val) = HeaderValue::from_str(&compiled.zone1_prefix_sha256) {
            resp.headers_mut()
                .insert("x-cowok-zone1-prefix-sha256", val);
        }
        let skills_hdr = compiled.activated_skills.join(",");
        if !skills_hdr.is_empty() {
            if let Ok(val) = HeaderValue::from_str(&skills_hdr) {
                resp.headers_mut().insert("x-cowok-activated-skills", val);
            }
        }
    }
    if !lessons_loaded.is_empty() {
        if let Ok(val) = HeaderValue::from_str(&lessons_loaded.join(",")) {
            resp.headers_mut().insert("x-cowok-lessons-loaded", val);
        }
    }
    resp
}

/// `POST /api/v1/orchestrator/live-patch`
pub async fn handle_orchestrator_live_patch(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    actor_ext: Option<Extension<SqliteWriteActorHandle>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };
    if let Err(resp) = require_write_role(&principal, &request_id) {
        return resp;
    }
    if body.len() > MAX_ORCHESTRATOR_BODY_BYTES {
        return error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "LIVE_SPEC_PAYLOAD_TOO_LARGE",
            "Live patch request body exceeds ceiling",
            Some("body".to_string()),
            None,
            request_id,
        );
    }

    let req: OrchestratorLivePatchRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid live-patch payload: {e}"),
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let action = req.action.trim().to_ascii_lowercase();
    if action != "apply" && action != "undo" {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "action must be 'apply' or 'undo'",
            Some("action".to_string()),
            None,
            request_id,
        );
    }
    let safe_session_id = match validate_session_id(&req.session_id) {
        Ok(s) => s,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "sessionId must match ^[A-Za-z0-9._-]+$ without '..'",
                Some("sessionId".to_string()),
                None,
                request_id,
            );
        }
    };

    let (tenant_id, normalized_project_id, workspace_root) =
        match verify_project_tenant_access_async(
            state.clone(),
            req.project_id.clone(),
            headers.clone(),
            caller.map(|e| e.0),
            principal,
            request_id.clone(),
        )
        .await
        {
            Ok(triple) => triple,
            Err(resp) => return resp,
        };

    let actor = match resolve_actor_handle_async(state.clone(), actor_ext, &request_id).await {
        Ok(a) => a,
        Err(resp) => return resp,
    };
    let started = Instant::now();

    if let Some(ref sid) = req.screen_id {
        let trimmed = sid.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_SCREEN_ID_LEN {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "screenId must be 1..=128 characters",
                Some("screenId".to_string()),
                None,
                request_id,
            );
        }
    }

    // Read & parse live spec strictly OUTSIDE both the screen Mutex and MPSC SQLite Write Actor.
    let (target_screen_id, pre_parsed_lines) = if action == "apply" {
        let raw_jsonl = if let Some(ref rel_or_abs) = req.live_spec_file_path {
            let ws_c = workspace_root.clone();
            let path_c = PathBuf::from(rel_or_abs);
            let read_res = tokio::task::spawn_blocking(move || {
                read_live_spec_file_nofollow(&ws_c, Path::new(&path_c))
            })
            .await;
            match read_res {
                Ok(Ok(content)) => content,
                Ok(Err(err)) => return map_orchestrator_error_to_response(err, request_id),
                Err(_) => {
                    return error_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "INTERNAL_ERROR",
                        "Live spec reader worker failed",
                        None,
                        None,
                        request_id,
                    );
                }
            }
        } else if let Some(ref inline_payload) = req.live_spec_payload {
            inline_payload.clone()
        } else {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "apply action requires liveSpecPayload or liveSpecFilePath",
                Some("liveSpecPayload".to_string()),
                None,
                request_id,
            );
        };

        let parsed_lines = match parse_live_spec_jsonl(&raw_jsonl) {
            Ok(l) => l,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };
        let resolved_screen = parsed_lines
            .last()
            .map(|l| l.screen_id.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "main-screen".to_string());
        (resolved_screen, Some(parsed_lines))
    } else {
        let resolved_screen = req
            .screen_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("main-screen")
            .to_string();
        (resolved_screen, None)
    };

    // Acquire per-(tenant, project, screen) async Mutex so concurrent /live-patch & /chat calls
    // serialize cleanly across .await boundaries with zero lost updates.
    let screen_bridge =
        get_or_create_screen_bridge(&tenant_id, &normalized_project_id, &target_screen_id);
    let mut bridge_guard = screen_bridge.lock().await;
    let mut working_bridge = bridge_guard.clone();

    let (
        patch_id,
        screen_id,
        op_kind_v19,
        ff_id,
        applied_lines,
        canvas_sha256,
        can_undo,
        html_snapshot,
        payload_json,
    ) = if action == "undo" {
        let undo = match working_bridge.undo_last_patch() {
            Ok(u) => u,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };
        let resolved_screen_id = req
            .screen_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| undo.screen_id.clone());
        let prev_html_raw = match undo.restored_html_snapshot.filter(|s| !s.trim().is_empty()) {
            Some(snap) => snap,
            None => {
                let screen_title = fetch_project_screen_title_async(
                    state.clone(),
                    tenant_id.clone(),
                    normalized_project_id.clone(),
                    resolved_screen_id.clone(),
                )
                .await;
                default_live_canvas_html(&resolved_screen_id, "stage-root", screen_title.as_deref())
            }
        };
        let prev_html =
            match sanitize_html_with_profile(&prev_html_raw, SanitizeProfile::AppPreview) {
                Ok((clean, _)) => clean,
                Err(err) => return map_html_forge_error_to_response(err, request_id),
            };
        (
            Uuid::new_v4().to_string(),
            resolved_screen_id,
            "UNDO".to_string(),
            "stage-root".to_string(),
            0usize,
            undo.canvas_sha256,
            undo.can_undo,
            prev_html,
            serde_json::json!({
                "source": "orchestrator_live_patch_undo",
                "restoredPatchId": undo.restored_patch_id,
                "sessionId": safe_session_id,
                "nodeId": req.node_id,
            })
            .to_string(),
        )
    } else {
        let parsed_lines = pre_parsed_lines.unwrap_or_default();
        let first_ff = parsed_lines
            .first()
            .map(|l| l.ff_id.clone())
            .unwrap_or_else(|| "stage-root".to_string());
        let first_op = parsed_lines
            .first()
            .map(|l| map_live_op_kind_to_v19(&l.op_kind))
            .unwrap_or("STEERING_CHIP")
            .to_string();

        let base_html =
            if let Some(explicit) = req.base_html.clone().filter(|s| !s.trim().is_empty()) {
                explicit
            } else if let Some(mem_html) = working_bridge
                .current_html_snapshot()
                .filter(|s| !s.trim().is_empty())
            {
                mem_html.to_string()
            } else {
                fetch_latest_or_default_canvas_html_async(
                    state.clone(),
                    tenant_id.clone(),
                    normalized_project_id.clone(),
                    target_screen_id.clone(),
                    first_ff.clone(),
                )
                .await
            };

        // Fail-closed HTML sanitization + patching BEFORE mutating bridge state or SQLite.
        let (sanitized_base, reconciled_html) =
            match apply_lines_to_html_snapshot(&base_html, &parsed_lines) {
                Ok(pair) => pair,
                Err(err) => return map_html_forge_error_to_response(err, request_id),
            };

        let outcome = match working_bridge.apply_live_patch_lines_with_html(
            &parsed_lines,
            &safe_session_id,
            req.node_id.as_deref(),
            Some(sanitized_base),
            Some(reconciled_html.clone()),
        ) {
            Ok(o) => o,
            Err(err) => return map_orchestrator_error_to_response(err, request_id),
        };

        let resolved_screen_id = outcome.screen_id.clone();
        let payload_str = serde_json::json!({
            "source": "orchestrator_live_patch",
            "sessionId": safe_session_id,
            "nodeId": req.node_id,
            "appliedLines": outcome.applied_lines,
            "canvasSha256": outcome.canvas_sha256,
            "provenanceBacklinks": outcome.provenance_backlinks,
        })
        .to_string();

        (
            outcome.applied_patch_id,
            resolved_screen_id,
            first_op,
            first_ff,
            outcome.applied_lines,
            outcome.canvas_sha256,
            outcome.can_undo,
            reconciled_html,
            payload_str,
        )
    };

    let now_ms = Utc::now().timestamp_millis();
    let result_html_sha = compute_sha256_hex(html_snapshot.as_bytes());
    let tid_write = tenant_id.clone();
    let pid_write = normalized_project_id.clone();
    let screen_write = screen_id.clone();
    let patch_id_write = patch_id.clone();
    let html_write = html_snapshot.clone();
    let sha_write = result_html_sha.clone();

    let receipt = match actor.try_enqueue_immediate(move |tx| {
        let latest: Option<(i64, String)> = tx
            .query_row(
                "SELECT ast_revision, result_artifact_sha
                 FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                 ORDER BY ast_revision DESC
                 LIMIT 1",
                params![tid_write, pid_write, screen_write],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (prev_rev, base_sha) = latest.unwrap_or_else(|| (0, sha_write.clone()));
        let next_rev = prev_rev + 1;
        tx.execute(
            "INSERT INTO screen_artifact_patches (
                id, tenant_id, project_id, screen_id, ast_revision, base_artifact_sha,
                result_artifact_sha, ff_id, op_kind, apply_tier, reconciled_ff_ids,
                payload_json, html_snapshot, locked_rule_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'INSTANT_UNDO', 1, ?10, ?11, NULL, ?12)",
            params![
                patch_id_write,
                tid_write,
                pid_write,
                screen_write,
                next_rev,
                base_sha,
                sha_write,
                ff_id,
                op_kind_v19,
                payload_json,
                html_write,
                now_ms,
            ],
        )?;
        Ok(next_rev)
    }) {
        Ok(r) => r,
        Err(err) => return map_actor_error_to_response(err, request_id),
    };

    let ast_revision = match tokio::task::spawn_blocking(move || receipt.wait()).await {
        Ok(Ok(rev)) => rev,
        Ok(Err(err)) => return map_actor_error_to_response(err, request_id),
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "SQLite write actor wait worker panicked",
                None,
                None,
                request_id,
            );
        }
    };

    let provenance_backlinks = working_bridge.provenance_backlinks();
    *bridge_guard = working_bridge;
    drop(bridge_guard);

    ok_response(
        OrchestratorLivePatchData {
            patch_id,
            project_id: normalized_project_id,
            screen_id,
            ast_revision,
            action,
            canvas_sha256,
            html_snapshot,
            can_undo,
            latency_ms: started.elapsed().as_millis() as u64,
            applied_lines,
            provenance_backlinks,
            actor_queue_depth: actor.queue_depth(),
        },
        request_id,
    )
}

/// `GET /api/v1/orchestrator/assets`
pub async fn handle_orchestrator_assets(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    principal_ext: Option<Extension<FlowPrincipal>>,
    query_res: Result<Query<OrchestratorAssetsQuery>, QueryRejection>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal = match resolve_principal(
        caller.as_ref().map(|e| &e.0),
        principal_ext.as_ref().map(|e| &e.0),
        &headers,
        &request_id,
    ) {
        Ok(p) => p.clone(),
        Err(resp) => return resp,
    };

    let Query(query) = match query_res {
        Ok(q) => q,
        Err(rej) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "INVALID_REQUEST",
                &format!("Invalid assets query parameters: {rej}"),
                Some("query".to_string()),
                None,
                request_id,
            );
        }
    };

    let (tenant_id, normalized_project_id, _) = match verify_project_tenant_access_async(
        state.clone(),
        query.project_id.clone(),
        headers.clone(),
        caller.map(|e| e.0),
        principal,
        request_id.clone(),
    )
    .await
    {
        Ok(triple) => triple,
        Err(resp) => return resp,
    };

    let session_filter = query
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let state_clone = state.clone();
    let tid_q = tenant_id.clone();
    let pid_q = normalized_project_id.clone();
    let sess_q = session_filter.clone();

    let db_items =
        tokio::task::spawn_blocking(move || -> Result<Vec<ProvenanceBacklink>, String> {
            let conn = state_clone
                .registry
                .pool()
                .connection()
                .map_err(|e| format!("pool connection failed: {e}"))?;
            let mut items = Vec::new();
            if let Some(ref sid) = sess_q {
                let mut stmt = conn
                    .prepare(
                        "SELECT b.sha256, a.session_id, b.mime_type, a.created_at
                         FROM cas_attachments a
                         INNER JOIN cas_blobs b ON b.sha256 = a.blob_sha256
                         WHERE a.tenant_id = ?1 AND a.project_id = ?2 AND a.session_id = ?3
                         ORDER BY a.created_at DESC",
                    )
                    .map_err(|e| format!("prepare failed: {e}"))?;
                let rows = stmt
                    .query_map(params![tid_q, pid_q, sid], |r| {
                        Ok(ProvenanceBacklink {
                            content_hash: r.get(0)?,
                            session_id: r.get(1)?,
                            node_id: None,
                            patch_id: None,
                            mime_type: r.get(2)?,
                            created_at: r.get(3)?,
                        })
                    })
                    .map_err(|e| format!("query failed: {e}"))?;
                for row in rows {
                    items.push(row.map_err(|e| format!("decode failed: {e}"))?);
                }
            } else {
                let mut stmt = conn
                    .prepare(
                        "SELECT b.sha256, a.session_id, b.mime_type, a.created_at
                         FROM cas_attachments a
                         INNER JOIN cas_blobs b ON b.sha256 = a.blob_sha256
                         WHERE a.tenant_id = ?1 AND a.project_id = ?2
                         ORDER BY a.created_at DESC",
                    )
                    .map_err(|e| format!("prepare failed: {e}"))?;
                let rows = stmt
                    .query_map(params![tid_q, pid_q], |r| {
                        Ok(ProvenanceBacklink {
                            content_hash: r.get(0)?,
                            session_id: r.get(1)?,
                            node_id: None,
                            patch_id: None,
                            mime_type: r.get(2)?,
                            created_at: r.get(3)?,
                        })
                    })
                    .map_err(|e| format!("query failed: {e}"))?;
                for row in rows {
                    items.push(row.map_err(|e| format!("decode failed: {e}"))?);
                }
            }

            // Hydrate persisted provenanceBacklinks from screen_artifact_patches.payload_json
            // so backlinks (nodeId + patchId) survive daemon restarts.
            let mut patch_stmt = conn
                .prepare(
                    "SELECT payload_json
                     FROM screen_artifact_patches
                     WHERE tenant_id = ?1 AND project_id = ?2
                     ORDER BY created_at DESC
                     LIMIT 500",
                )
                .map_err(|e| format!("prepare patch provenance failed: {e}"))?;
            let patch_rows = patch_stmt
                .query_map(params![tid_q, pid_q], |r| r.get::<_, String>(0))
                .map_err(|e| format!("query patch provenance failed: {e}"))?;
            for payload_str in patch_rows.flatten() {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&payload_str) {
                    if let Some(arr) = val.get("provenanceBacklinks") {
                        if let Ok(backlinks) =
                            serde_json::from_value::<Vec<ProvenanceBacklink>>(arr.clone())
                        {
                            for bl in backlinks {
                                let matches_session = match sess_q.as_deref() {
                                    None => true,
                                    Some(sf) => sf == bl.session_id,
                                };
                                if matches_session {
                                    items.push(bl);
                                }
                            }
                        }
                    }
                }
            }

            Ok(items)
        })
        .await;

    let mut combined = match db_items {
        Ok(Ok(rows)) => rows,
        Ok(Err(msg)) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                &format!("Failed querying cas_blobs provenance: {msg}"),
                None,
                None,
                request_id,
            );
        }
        Err(_) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Provenance query worker failed unexpectedly",
                None,
                None,
                request_id,
            );
        }
    };

    // Merge live-bridge provenance backlinks across all screens for this project and deduplicate by contentHash.
    combined.extend(
        collect_project_bridge_provenance(
            &tenant_id,
            &normalized_project_id,
            session_filter.as_deref(),
        )
        .await,
    );

    let items = deduplicate_provenance_backlinks(combined);
    let total_count = items.len();
    ok_response(
        OrchestratorAssetsData {
            project_id: normalized_project_id,
            items,
            total_count,
        },
        request_id,
    )
}

async fn fetch_latest_or_default_canvas_html_async(
    state: DaemonAppState,
    tenant_id: String,
    project_id: String,
    screen_id: String,
    ff_id: String,
) -> String {
    let fallback_screen = screen_id.clone();
    let fallback_ff = ff_id.clone();
    tokio::task::spawn_blocking(move || {
        let Ok(conn) = state.registry.pool().connection() else {
            return default_live_canvas_html(&screen_id, &ff_id, None);
        };
        if let Some(snap) = conn
            .query_row(
                "SELECT html_snapshot
                 FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                 ORDER BY ast_revision DESC
                 LIMIT 1",
                params![tenant_id, project_id, screen_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
        {
            return snap;
        }
        let title =
            resolve_project_screen_title_on_conn(&conn, &tenant_id, &project_id, &screen_id);
        default_live_canvas_html(&screen_id, &ff_id, title.as_deref())
    })
    .await
    .unwrap_or_else(|_| default_live_canvas_html(&fallback_screen, &fallback_ff, None))
}

/// Standalone Axum sub-router for Story 10.1 (`POST /api/v1/orchestrator/chat`,
/// `POST /api/v1/orchestrator/live-patch`, `GET /api/v1/orchestrator/assets`).
pub fn router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/orchestrator/chat", post(handle_orchestrator_chat))
        .route(
            "/api/v1/orchestrator/live-patch",
            post(handle_orchestrator_live_patch),
        )
        .route(
            "/api/v1/orchestrator/assets",
            get(handle_orchestrator_assets),
        )
}

/// Canonical router constructor matching `build_decision_router` / `build_bot_fleet_router`.
pub fn build_orchestrator_router() -> Router<DaemonAppState> {
    router()
}

/// Sub-router wired with an explicit [`SqliteWriteActorHandle`] (ideal for shared `DaemonAppState`
/// injection or deterministic backpressure testing with a custom-capacity actor).
pub fn build_orchestrator_router_with_actor(
    actor: SqliteWriteActorHandle,
) -> Router<DaemonAppState> {
    router().layer(Extension(actor))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn jit_lessons_and_tool_schemas_include_motion_shader_and_catalog_tools() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            dir.path().join(".cowok-design/cowok-design.sqlite3"),
            dir.path(),
        ))
        .expect("open wal");
        let registry = Arc::new(spec_registry::SpecRegistry::new(pool));
        let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 0);

        let manifest_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(Path::parent)
            .expect("workspace root")
            .to_path_buf();
        let mut jit_tier3 = Vec::new();
        let loaded = select_and_load_jit_lessons(
            &state,
            Some(&manifest_root),
            "Thiết kế website sáng tạo có motion chuyển động, shader 3D và hiệu ứng cuộn trang",
            &mut jit_tier3,
        );
        assert!(
            loaded.len() == 4,
            "expected 4 JIT lessons loaded for motion/shader turn, got {loaded:?}"
        );
        assert!(
            loaded
                .iter()
                .any(|s| { s.starts_with("18-") || s.starts_with("19-") || s.starts_with("20-") }),
            "expected at least one of lessons 18..20 in loaded lessons, got {loaded:?}"
        );
        assert!(CANONICAL_ORCHESTRATOR_TOOL_SCHEMAS_JSON.contains("de-catalog-lookup"));
        assert!(CANONICAL_ORCHESTRATOR_TOOL_SCHEMAS_JSON.contains("de-compile-motion"));
    }

    fn test_orchestrator_state_and_root() -> (tempfile::TempDir, DaemonAppState, PathBuf) {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = spec_registry::SqlitePool::open_wal(spec_registry::SqliteWalConfig::new(
            dir.path().join(".cowok-design/cowok-design.sqlite3"),
            dir.path(),
        ))
        .expect("open wal");
        let registry = Arc::new(spec_registry::SpecRegistry::new(pool));
        let state = DaemonAppState::new(registry, "127.0.0.1".to_string(), 0);
        let manifest_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(Path::parent)
            .expect("workspace root")
            .to_path_buf();
        (dir, state, manifest_root)
    }

    #[tokio::test]
    async fn jit_lessons_alpine_glass_webgl_website_selects_19_and_20_without_02_commercial_saas() {
        let (_dir, state, root) = test_orchestrator_state_and_root();
        let mut jit_tier3 = Vec::new();
        let loaded = select_and_load_jit_lessons(
            &state,
            Some(&root),
            "Alpine Glass WebGL editorial observatory website with frosted refraction optics, blur particles, full-bleed hero, and 390px mobile responsiveness",
            &mut jit_tier3,
        );
        assert!(
            loaded.contains(&"19-webgl-canvas-shaders-and-media-prep".to_string()),
            "expected 19-webgl lesson, got {loaded:?}"
        );
        assert!(
            loaded.contains(&"20-short-wide-viewport-and-backdrop-hygiene".to_string()),
            "expected 20-viewport lesson, got {loaded:?}"
        );
        assert!(
            !loaded.contains(&"02-commercial-saas-and-monetization".to_string()),
            "02-commercial-saas must NOT be selected for Alpine Glass WebGL Website, got {loaded:?}"
        );
    }

    #[tokio::test]
    async fn jit_lessons_b2b_saas_crm_selects_02_commercial_saas() {
        let (_dir, state, root) = test_orchestrator_state_and_root();
        let mut jit_tier3 = Vec::new();
        let loaded = select_and_load_jit_lessons(
            &state,
            Some(&root),
            "Build a commercial B2B SaaS CRM subscription billing and tenant workspace dashboard",
            &mut jit_tier3,
        );
        assert!(
            loaded.contains(&"02-commercial-saas-and-monetization".to_string()),
            "expected 02-commercial-saas for B2B SaaS CRM, got {loaded:?}"
        );
    }

    #[tokio::test]
    async fn jit_lessons_vietnamese_chart_prompt_selects_11_dashboard_and_data_viz() {
        let (_dir, state, root) = test_orchestrator_state_and_root();
        let mut jit_tier3 = Vec::new();
        let loaded = select_and_load_jit_lessons(
            &state,
            Some(&root),
            "Thiết kế biểu đồ số liệu doanh thu KPI và kể chuyện dữ liệu cho ban điều hành",
            &mut jit_tier3,
        );
        assert!(
            loaded.contains(&"11-dashboard-and-data-viz-storytelling".to_string()),
            "expected 11-dashboard-and-data-viz for Vietnamese chart prompt, got {loaded:?}"
        );
    }

    #[tokio::test]
    async fn jit_lessons_pitch_deck_selects_20_viewport_without_02_commercial_saas() {
        let (_dir, state, root) = test_orchestrator_state_and_root();
        let mut jit_tier3 = Vec::new();
        let loaded = select_and_load_jit_lessons(
            &state,
            Some(&root),
            "Executive keynote pitch deck with 16:9 slide pacing and kinetic typography",
            &mut jit_tier3,
        );
        assert!(
            loaded.contains(&"20-short-wide-viewport-and-backdrop-hygiene".to_string()),
            "expected 20-viewport for pitch deck, got {loaded:?}"
        );
        assert!(
            !loaded.contains(&"02-commercial-saas-and-monetization".to_string()),
            "02-commercial-saas must NOT be selected for pitch deck, got {loaded:?}"
        );
    }

    #[test]
    fn jit_lessons_clip_at_newline_boundary_respects_4800_char_cap() {
        let long_body = format!(
            "{}\n{}\n{}",
            "a".repeat(2500),
            "b".repeat(2000),
            "c".repeat(1000)
        );
        let clipped = clip_at_newline_boundary(&long_body, 4800);
        assert!(clipped.chars().count() <= 4800);
        assert!(
            clipped.chars().count() > 2800,
            "expected excerpt cap raised above 2800 to <= 4800, got {}",
            clipped.chars().count()
        );
        assert!(
            !clipped.contains('c'),
            "should cut cleanly at newline before 'c' line"
        );
        assert!(clipped.ends_with('b'));
    }
}
