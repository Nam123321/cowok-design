// @story 02.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05
use std::path::PathBuf;

use axum::{
    body::Bytes,
    extract::{Extension, RawQuery, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use domain::HarnessError;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::exports::{
    export_hidden_ssot_bundle, SsotExportError, SsotExportRequest, SsotExportResult,
};
use spec_registry::locks::{
    is_valid_ssot_portal, mutate_appshell_lock, AppShellLockAction, AppShellLockCommand,
    AppShellLockConflictDetails, AppShellLockDto, SsotLockError,
};
use spec_registry::reverse_sync::{
    list_component_patterns, ComponentPatternDto, SsotComponentsPage,
};
use spec_registry::skill_router::{SkillRouteCommand, SkillRouteOutcome};
use uuid::Uuid;

use super::legacy_specs::{constant_time_eq, verify_anti_idor_with_caller};
use super::skills_catalog::load_or_discover_catalog;
use super::DaemonAppState;
use crate::daemon_auth::{LegacyAuthKind, VerifiedLegacyIngress};

const MAX_SSOT_BODY_BYTES: usize = 65_536;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SsotApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
struct SsotApiErrorBody {
    error: SsotApiErrorDetail,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SsotSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HttpAppShellLockRequest {
    project_id: String,
    portal_id: String,
    action: AppShellLockAction,
    lock_owner_id: String,
    expected_revision: i64,
    #[serde(default)]
    expected_fencing_token: Option<i64>,
    #[serde(default)]
    locked_slots: Vec<String>,
    #[serde(default = "default_lock_ttl_ms")]
    ttl_ms: i64,
    #[serde(default)]
    force_transfer_reason: Option<String>,
}

fn default_lock_ttl_ms() -> i64 {
    30_000
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HttpSsotExportRequest {
    project_id: String,
    portal_id: String,
    #[serde(default = "default_export_formats")]
    formats: Vec<String>,
    #[serde(default)]
    include_quarantined: bool,
}

fn default_export_formats() -> Vec<String> {
    vec!["markdown".to_string(), "json".to_string()]
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HttpSkillRouteRequest {
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    intent_summary: Option<String>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    portal_id: Option<String>,
    #[serde(default)]
    surface: Option<String>,
    #[serde(default)]
    requested_slugs: Option<Vec<String>>,
    #[serde(default = "default_max_spine")]
    max_spine_tokens: usize,
}

fn default_max_spine() -> usize {
    250
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HttpLockMutationData {
    lock: AppShellLockDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HttpComponentsData {
    patterns: Vec<ComponentPatternDto>,
    lock: Option<AppShellLockDto>,
    next_cursor: Option<String>,
    quarantined_count: usize,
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
    let body = SsotApiErrorBody {
        error: SsotApiErrorDetail {
            code: code.to_string(),
            message: message.to_string(),
            field,
            request_id,
            details,
        },
    };
    let mut resp = (status, Json(body)).into_response();
    if code == "STORAGE_BUSY" {
        resp.headers_mut()
            .insert("Retry-After", HeaderValue::from_static("1"));
    }
    resp
}

fn ok_response<T: Serialize>(data: T, request_id: String) -> Response {
    (
        StatusCode::OK,
        Json(SsotSuccessEnvelope {
            ok: true,
            data,
            request_id,
        }),
    )
        .into_response()
}

fn require_authenticated_caller<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    request_id: &str,
) -> Result<&'a VerifiedLegacyIngress, Response> {
    caller.ok_or_else(|| {
        error_response(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing verified authentication credentials",
            None,
            None,
            request_id.to_string(),
        )
    })
}

fn enforce_portal_role_guard(
    headers: &HeaderMap,
    portal_id: &str,
    is_superadmin: bool,
    request_id: &str,
) -> Result<(), Response> {
    if !is_valid_ssot_portal(portal_id) {
        return Err(error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            &format!("Unsupported portalId: {portal_id}"),
            Some("portalId".to_string()),
            None,
            request_id.to_string(),
        ));
    }

    if let Some(raw_val) = headers.get("x-cowok-portal") {
        let Ok(raw_hdr) = raw_val.to_str() else {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "CROSS_PORTAL_LEAK_BLOCKED",
                "Invalid x-cowok-portal header encoding",
                Some("portalId".to_string()),
                None,
                request_id.to_string(),
            ));
        };
        let trimmed = raw_hdr.trim();
        if !is_valid_ssot_portal(trimmed) || trimmed != portal_id {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "CROSS_PORTAL_LEAK_BLOCKED",
                "Cross-portal boundary violation",
                Some("portalId".to_string()),
                None,
                request_id.to_string(),
            ));
        }
    }

    if portal_id == "SuperAdmin" && !is_superadmin {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "CROSS_PORTAL_LEAK_BLOCKED",
            "SuperAdmin portal requires elevated admin role",
            Some("portalId".to_string()),
            None,
            request_id.to_string(),
        ));
    }

    Ok(())
}

struct ProjectScope {
    tenant_id: String,
    workspace_root: PathBuf,
    is_superadmin: bool,
    is_tenant_admin: bool,
}

fn is_write_role(role: &str) -> bool {
    matches!(
        role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    )
}

fn resolve_project_scope(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<ProjectScope, Response> {
    if project_id.trim().is_empty() || project_id.len() > 128 {
        return Err(error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be 1..=128 characters",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        ));
    }

    if let Ok(project_uuid) = Uuid::parse_str(project_id) {
        return match verify_anti_idor_with_caller(
            &state.registry,
            project_uuid,
            headers,
            Some(verified),
        ) {
            Ok((_reg, ws_root, anti_idor_superadmin)) => {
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
                let tenant_id: String = conn
                    .query_row(
                        "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
                        params![project_id],
                        |r| r.get(0),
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
                let is_superadmin = (matches!(verified.kind, LegacyAuthKind::Bearer)
                    && anti_idor_superadmin)
                    || crate::daemon_auth::is_valid_superadmin_bearer(headers);
                let is_tenant_admin = is_superadmin
                    || (matches!(
                        verified.kind,
                        LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
                    ) && (verified.principal.role.eq_ignore_ascii_case("admin")
                        || verified.principal.role.eq_ignore_ascii_case("owner")));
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
                Ok(ProjectScope {
                    tenant_id,
                    workspace_root: ws_root,
                    is_superadmin,
                    is_tenant_admin,
                })
            }
            Err(HarnessError::ProjectNotFound { .. }) => Err(error_response(
                StatusCode::NOT_FOUND,
                "PROJECT_NOT_FOUND",
                "Project not found",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            )),
            Err(HarnessError::BoundaryViolation { .. }) => Err(error_response(
                StatusCode::FORBIDDEN,
                "PROJECT_TENANT_MISMATCH",
                "Cross-tenant project access forbidden",
                Some("projectId".to_string()),
                None,
                request_id.to_string(),
            )),
            Err(_) => Err(error_response(
                StatusCode::FORBIDDEN,
                "AUTH_FORBIDDEN",
                "Project access denied",
                None,
                None,
                request_id.to_string(),
            )),
        };
    }

    // String (non-UUID) project ID fallback with identical strict tenant/token anti-IDOR verification.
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
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![project_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| {
            error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Project lookup failed",
                None,
                None,
                request_id.to_string(),
            )
        })?;
    let Some((project_tenant, ws_raw)) = row else {
        return Err(error_response(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId".to_string()),
            None,
            request_id.to_string(),
        ));
    };

    let raw_root = if ws_raw.trim().is_empty() || ws_raw == "." {
        state.registry.pool().workspace_root().to_path_buf()
    } else {
        let p = PathBuf::from(&ws_raw);
        if p.is_absolute() {
            p
        } else {
            state.registry.pool().workspace_root().join(p)
        }
    };
    let canon_root =
        crate::lockfile::validate_and_canonicalize_workspace_root(&raw_root).map_err(|_| {
            error_response(
                StatusCode::FORBIDDEN,
                "PATH_JAIL_VIOLATION",
                "Workspace root failed path-jail validation",
                None,
                None,
                request_id.to_string(),
            )
        })?;
    let daemon_canon_root = crate::lockfile::validate_and_canonicalize_workspace_root(
        state.registry.pool().workspace_root(),
    )
    .map_err(|_| {
        error_response(
            StatusCode::FORBIDDEN,
            "PATH_JAIL_VIOLATION",
            "Daemon workspace root failed path-jail validation",
            None,
            None,
            request_id.to_string(),
        )
    })?;
    let is_folder_backed: bool = conn
        .query_row(
            "SELECT 1 FROM project_boundaries WHERE project_id = ?1 AND boundary_type = 'folder_backed' LIMIT 1",
            params![project_id],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .unwrap_or(None)
        .is_some();
    if !is_folder_backed && !canon_root.starts_with(&daemon_canon_root) {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "PATH_JAIL_VIOLATION",
            "Project workspace root escapes daemon boundary",
            None,
            None,
            request_id.to_string(),
        ));
    }
    if let Some(hdr_val) = headers.get("x-cowok-workspace-root") {
        let hdr_str = hdr_val.to_str().unwrap_or("");
        let hdr_path = PathBuf::from(hdr_str);
        let is_sym = std::fs::symlink_metadata(&hdr_path)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(false);
        let hdr_canon = if is_sym {
            None
        } else {
            hdr_path.canonicalize().ok()
        };
        if hdr_canon.as_ref() != Some(&canon_root) {
            return Err(error_response(
                StatusCode::FORBIDDEN,
                "PATH_JAIL_VIOLATION",
                "X-Cowok-Workspace-Root mismatch",
                None,
                None,
                request_id.to_string(),
            ));
        }
    }

    let (is_superadmin, is_tenant_admin) = match verified.kind {
        LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken => {
            if verified.principal.tenant_id.trim() != project_tenant.trim() {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId".to_string()),
                    None,
                    request_id.to_string(),
                ));
            }
            let sa = crate::daemon_auth::is_valid_superadmin_bearer(headers);
            let ta = sa
                || verified.principal.role.eq_ignore_ascii_case("admin")
                || verified.principal.role.eq_ignore_ascii_case("owner");
            (sa, ta)
        }
        LegacyAuthKind::Bearer => {
            let tok = verified.bearer_token.as_deref().unwrap_or("");
            let superadmin = match std::env::var("COWOK_SUPERADMIN_SECRET") {
                Ok(ref secret) if !secret.trim().is_empty() && !tok.is_empty() => {
                    constant_time_eq(tok.as_bytes(), secret.trim().as_bytes())
                }
                _ => false,
            };
            if !superadmin
                && (tok.is_empty()
                    || !super::legacy_specs::read_verified_project_token(&canon_root, tok))
            {
                return Err(error_response(
                    StatusCode::FORBIDDEN,
                    "AUTH_FORBIDDEN",
                    "Project token mismatch",
                    None,
                    None,
                    request_id.to_string(),
                ));
            }
            (superadmin, superadmin)
        }
    };

    Ok(ProjectScope {
        tenant_id: project_tenant,
        workspace_root: canon_root,
        is_superadmin,
        is_tenant_admin,
    })
}

fn map_lock_error(err: SsotLockError, request_id: String) -> Response {
    match err {
        SsotLockError::Validation { code, message } => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            code,
            &message,
            None,
            None,
            request_id,
        ),
        SsotLockError::Forbidden { code, message } => error_response(
            StatusCode::FORBIDDEN,
            code,
            &message,
            None,
            None,
            request_id,
        ),
        SsotLockError::NotFound { code, message } => error_response(
            StatusCode::NOT_FOUND,
            code,
            &message,
            None,
            None,
            request_id,
        ),
        SsotLockError::FencingConflict(details @ AppShellLockConflictDetails { .. }) => {
            let details_val = serde_json::to_value(details).ok();
            error_response(
                StatusCode::CONFLICT,
                "LOCK_FENCING_CONFLICT",
                "AppShell lock fencing token or revision mismatch",
                None,
                details_val,
                request_id,
            )
        }
        SsotLockError::StorageBusy { .. } => error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            "Storage is temporarily busy",
            None,
            None,
            request_id,
        ),
        SsotLockError::Internal { code, .. } => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            code,
            "Internal storage error",
            None,
            None,
            request_id,
        ),
    }
}

fn map_export_error(err: SsotExportError, request_id: String) -> Response {
    match err {
        SsotExportError::Validation { code, message } => error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            code,
            &message,
            None,
            None,
            request_id,
        ),
        SsotExportError::PathTraversal { .. } => error_response(
            StatusCode::FORBIDDEN,
            "PATH_JAIL_VIOLATION",
            "Export path escaped workspace jail",
            None,
            None,
            request_id,
        ),
        SsotExportError::NotFound { code, message } => error_response(
            StatusCode::NOT_FOUND,
            code,
            &message,
            None,
            None,
            request_id,
        ),
        SsotExportError::ExportSuperseded {
            attempted_revision,
            latest_revision,
        } => error_response(
            StatusCode::CONFLICT,
            "EXPORT_SUPERSEDED",
            &format!(
                "Export revision {attempted_revision} superseded by revision {latest_revision}"
            ),
            None,
            None,
            request_id,
        ),
        SsotExportError::ManifestInvalid { .. } => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "EXPORT_MANIFEST_INVALID",
            "Export manifest integrity check failed",
            None,
            None,
            request_id,
        ),
        SsotExportError::StorageBusy { .. } => error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "STORAGE_BUSY",
            "Storage is temporarily busy",
            None,
            None,
            request_id,
        ),
        SsotExportError::Io { code, .. } => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            code,
            "Export I/O operation failed",
            None,
            None,
            request_id,
        ),
    }
}

fn parse_query_params(
    raw_query: Option<&str>,
) -> Result<std::collections::HashMap<String, String>, String> {
    let mut map = std::collections::HashMap::new();
    let Some(q) = raw_query else {
        return Ok(map);
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (raw_k, raw_v) = pair.split_once('=').unwrap_or((pair, ""));
        let k = url_decode_strict(raw_k).map_err(|_| raw_k.to_string())?;
        if !matches!(k.as_str(), "projectId" | "portalId" | "cursor" | "limit") {
            return Err(k);
        }
        if map.contains_key(&k) {
            return Err(k);
        }
        let v = url_decode_strict(raw_v).map_err(|_| k.clone())?;
        map.insert(k, v);
    }
    Ok(map)
}

fn url_decode_strict(input: &str) -> Result<String, ()> {
    let mut bytes = Vec::with_capacity(input.len());
    let raw = input.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            if i + 2 >= raw.len() {
                return Err(());
            }
            let (Some(h), Some(l)) = (
                char::from(raw[i + 1]).to_digit(16),
                char::from(raw[i + 2]).to_digit(16),
            ) else {
                return Err(());
            };
            bytes.push(((h << 4) | l) as u8);
            i += 3;
            continue;
        }
        bytes.push(if raw[i] == b'+' { b' ' } else { raw[i] });
        i += 1;
    }
    String::from_utf8(bytes).map_err(|_| ())
}

pub(crate) async fn handle_get_ssot_components(
    State(state): State<DaemonAppState>,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    headers: HeaderMap,
    RawQuery(raw_query): RawQuery,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_authenticated_caller(caller.as_deref(), &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let params_map = match parse_query_params(raw_query.as_deref()) {
        Ok(m) => m,
        Err(bad_field) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid, duplicate, or unknown query parameter",
                Some(bad_field),
                None,
                request_id,
            );
        }
    };
    let project_id = params_map.get("projectId").cloned().unwrap_or_default();
    let portal_id = params_map.get("portalId").cloned().unwrap_or_default();
    let cursor = params_map.get("cursor").map(String::as_str);
    let limit = match params_map.get("limit") {
        Some(raw) => match raw.parse::<usize>() {
            Ok(n) if (1..=100).contains(&n) => n,
            _ => {
                return error_response(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_REQUEST",
                    "limit must be an integer between 1 and 100",
                    Some("limit".to_string()),
                    None,
                    request_id,
                );
            }
        },
        None => 50,
    };

    let scope = match resolve_project_scope(&state, &project_id, &headers, verified, &request_id) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    if let Err(resp) =
        enforce_portal_role_guard(&headers, &portal_id, scope.is_superadmin, &request_id)
    {
        return resp;
    }

    let pool = state.registry.pool().clone();
    let tenant_id = scope.tenant_id;
    let cursor_owned = cursor.map(str::to_string);
    let project_id_owned = project_id.clone();
    let portal_id_owned = portal_id.clone();
    let req_id_for_blocking = request_id.clone();

    let blocking_res = tokio::task::spawn_blocking(move || {
        let conn = pool.connection().map_err(|_| SsotLockError::StorageBusy {
            details: "Storage connection unavailable".to_string(),
            retry_after_secs: 1,
        })?;
        list_component_patterns(
            &conn,
            &tenant_id,
            &project_id_owned,
            &portal_id_owned,
            cursor_owned.as_deref(),
            limit,
        )
    })
    .await;

    match blocking_res {
        Ok(Ok(SsotComponentsPage {
            patterns,
            lock,
            next_cursor,
            quarantined_count,
        })) => ok_response(
            HttpComponentsData {
                patterns,
                lock,
                next_cursor,
                quarantined_count,
            },
            req_id_for_blocking,
        ),
        Ok(Err(err)) => map_lock_error(err, req_id_for_blocking),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Internal component query task failed",
            None,
            None,
            req_id_for_blocking,
        ),
    }
}

pub(crate) async fn handle_mutate_appshell_lock(
    State(state): State<DaemonAppState>,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_authenticated_caller(caller.as_deref(), &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if !is_write_role(&verified.principal.role) {
        return error_response(
            StatusCode::FORBIDDEN,
            "AUTH_FORBIDDEN",
            "Role is not permitted to mutate AppShell locks",
            None,
            None,
            request_id,
        );
    }

    if body.len() > MAX_SSOT_BODY_BYTES {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Request body exceeds 64KB limit",
            Some("body".to_string()),
            None,
            request_id,
        );
    }
    let req: HttpAppShellLockRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid AppShellLockRequest JSON payload",
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let scope =
        match resolve_project_scope(&state, &req.project_id, &headers, verified, &request_id) {
            Ok(s) => s,
            Err(resp) => return resp,
        };
    if let Err(resp) =
        enforce_portal_role_guard(&headers, &req.portal_id, scope.is_superadmin, &request_id)
    {
        return resp;
    }

    let cmd = AppShellLockCommand {
        tenant_id: scope.tenant_id,
        project_id: req.project_id,
        portal_id: req.portal_id,
        caller_actor_id: verified.principal.user_id.clone(),
        is_privileged_role: scope.is_tenant_admin,
        action: req.action,
        lock_owner_id: req.lock_owner_id,
        expected_revision: req.expected_revision,
        expected_fencing_token: req.expected_fencing_token,
        locked_slots: req.locked_slots,
        ttl_ms: req.ttl_ms,
        force_transfer_reason: req.force_transfer_reason,
        now_ms: None,
    };

    let pool = state.registry.pool().clone();
    let req_id_for_blocking = request_id.clone();
    let blocking_res = tokio::task::spawn_blocking(move || {
        let mut conn = pool.connection().map_err(|_| SsotLockError::StorageBusy {
            details: "Storage connection unavailable".to_string(),
            retry_after_secs: 1,
        })?;
        mutate_appshell_lock(&mut conn, &cmd)
    })
    .await;

    match blocking_res {
        Ok(Ok(res)) => ok_response(HttpLockMutationData { lock: res.lock }, req_id_for_blocking),
        Ok(Err(err)) => map_lock_error(err, req_id_for_blocking),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Internal lock mutation task failed",
            None,
            None,
            req_id_for_blocking,
        ),
    }
}

pub(crate) async fn handle_export_ssot(
    State(state): State<DaemonAppState>,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_authenticated_caller(caller.as_deref(), &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if !is_write_role(&verified.principal.role) {
        return error_response(
            StatusCode::FORBIDDEN,
            "AUTH_FORBIDDEN",
            "Role is not permitted to trigger SSOT export",
            None,
            None,
            request_id,
        );
    }

    if body.len() > MAX_SSOT_BODY_BYTES {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Request body exceeds 64KB limit",
            Some("body".to_string()),
            None,
            request_id,
        );
    }
    let req: HttpSsotExportRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid SsotExportRequest JSON payload",
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let scope =
        match resolve_project_scope(&state, &req.project_id, &headers, verified, &request_id) {
            Ok(s) => s,
            Err(resp) => return resp,
        };
    if let Err(resp) =
        enforce_portal_role_guard(&headers, &req.portal_id, scope.is_superadmin, &request_id)
    {
        return resp;
    }

    let export_req = SsotExportRequest {
        tenant_id: scope.tenant_id,
        project_id: req.project_id,
        portal_id: req.portal_id,
        formats: req.formats,
        include_quarantined: req.include_quarantined,
        relative_export_subdir: None,
        now_ms: None,
    };

    let pool = state.registry.pool().clone();
    let ws_root = scope.workspace_root;
    let req_id_for_blocking = request_id.clone();
    let blocking_res = tokio::task::spawn_blocking(move || {
        let mut conn = pool
            .connection()
            .map_err(|_| SsotExportError::StorageBusy {
                details: "Storage connection unavailable".to_string(),
            })?;
        export_hidden_ssot_bundle(&mut conn, &ws_root, &export_req)
    })
    .await;

    match blocking_res {
        Ok(Ok(out @ SsotExportResult { .. })) => ok_response(out, req_id_for_blocking),
        Ok(Err(err)) => map_export_error(err, req_id_for_blocking),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Internal export task failed",
            None,
            None,
            req_id_for_blocking,
        ),
    }
}

pub(crate) async fn handle_route_skills(
    State(state): State<DaemonAppState>,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_authenticated_caller(caller.as_deref(), &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    if body.len() > MAX_SSOT_BODY_BYTES {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Request body exceeds 64KB limit",
            Some("body".to_string()),
            None,
            request_id,
        );
    }
    let req: HttpSkillRouteRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(_) => {
            return error_response(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid SkillRouteRequest JSON payload",
                Some("body".to_string()),
                None,
                request_id,
            );
        }
    };

    let effective_intent = req
        .intent_summary
        .as_deref()
        .or(req.query.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let Some(intent_summary) = effective_intent else {
        return error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "intentSummary or query is required",
            Some("intentSummary".to_string()),
            None,
            request_id,
        );
    };

    let effective_portal = match req
        .portal_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(p) => p.to_string(),
        None => match req.surface.as_deref().map(str::trim) {
            Some("landing") => "MarketingWeb".to_string(),
            Some("presentation") => "Presentation".to_string(),
            _ => "DeveloperPortal".to_string(),
        },
    };

    let (tenant_id, is_superadmin, catalog_project_id, cmd_project_id) = match req.project_id {
        Some(pid) => {
            let scope = match resolve_project_scope(&state, &pid, &headers, verified, &request_id) {
                Ok(s) => s,
                Err(resp) => return resp,
            };
            (scope.tenant_id, scope.is_superadmin, Some(pid.clone()), pid)
        }
        None => {
            let is_super = (matches!(verified.kind, LegacyAuthKind::Bearer)
                && crate::daemon_auth::is_valid_superadmin_bearer(&headers))
                || crate::daemon_auth::is_valid_superadmin_bearer(&headers);
            let tid = if verified.principal.tenant_id.trim().is_empty() {
                "local-default".to_string()
            } else {
                verified.principal.tenant_id.clone()
            };
            (tid, is_super, None, "global".to_string())
        }
    };

    if let Err(resp) =
        enforce_portal_role_guard(&headers, &effective_portal, is_superadmin, &request_id)
    {
        return resp;
    }

    let cmd = SkillRouteCommand {
        project_id: cmd_project_id,
        intent_summary,
        portal_id: effective_portal,
        requested_slugs: req.requested_slugs,
        max_spine_tokens: req.max_spine_tokens,
    };

    let state_for_blocking = state.clone();
    let blocking_res = tokio::task::spawn_blocking(move || {
        let catalog = load_or_discover_catalog(
            &state_for_blocking,
            &tenant_id,
            catalog_project_id.as_deref(),
            false,
        );
        catalog.route_via_skill_router(&cmd)
    })
    .await;

    match blocking_res {
        Ok(Ok(out @ SkillRouteOutcome { .. })) => ok_response(out, request_id),
        Ok(Err(err)) => map_lock_error(err, request_id),
        Err(_) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Skill route worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}
