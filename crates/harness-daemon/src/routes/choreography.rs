// @story 17.5
// @implements AC-02, AC-04, AC-05 (Scene Choreography Timelines V49 Persistence & 5+3 <cowok-*> FX Export)
//! Mountable Axum sub-router exposing Story 17.5 choreography timeline & FX export endpoints:
//! - `GET  /api/v1/projects/:id/choreography/timeline`
//! - `POST /api/v1/projects/:id/choreography/timeline`
//! - `POST /api/v1/projects/:id/export/fx-package`

use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use html_forge::fx_wrapper_emitter::{
    emit_fx_export_package, FxExportPackage, FxExportTarget, FxWrapperEmitRequest,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiSuccessEnvelope<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiErrorDetail {
    code: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    request_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChoreographyTimelineDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capsule_id: Option<String>,
    pub surface: String,
    pub screen_key: String,
    pub timeline_json: serde_json::Value,
    pub duration_ms: i64,
    pub seek_checkpoints: Vec<f64>,
    pub schema_version: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertChoreographyTimelineRequest {
    #[serde(default)]
    pub capsule_id: Option<String>,
    pub surface: String,
    pub screen_key: String,
    pub timeline_json: serde_json::Value,
    #[serde(default = "default_duration_ms")]
    pub duration_ms: i64,
    #[serde(default = "default_checkpoints")]
    pub seek_checkpoints: Vec<f64>,
}

fn default_duration_ms() -> i64 {
    1_000
}

fn default_checkpoints() -> Vec<f64> {
    vec![0.0, 0.5, 1.0]
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListChoreographyTimelinesQuery {
    #[serde(default)]
    pub surface: Option<String>,
    #[serde(default)]
    pub screen_key: Option<String>,
    #[serde(default)]
    pub capsule_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertChoreographyTimelineResponseData {
    pub timeline: ChoreographyTimelineDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListChoreographyTimelinesResponseData {
    pub project_id: String,
    pub timelines: Vec<ChoreographyTimelineDto>,
    pub total_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportFxPackageHttpRequest {
    pub element_tag: String,
    pub ff_id: String,
    pub target: String,
    pub fallback_img_src: String,
    #[serde(default = "default_alt")]
    pub fallback_alt: String,
    #[serde(default = "default_duration_u32")]
    pub duration_ms: u32,
    #[serde(default = "default_intensity_u8")]
    pub intensity_pct: u8,
    #[serde(default)]
    pub skin_id: Option<String>,
}

fn default_alt() -> String {
    "Surface FX visual".to_string()
}

fn default_duration_u32() -> u32 {
    1_000
}

fn default_intensity_u8() -> u8 {
    65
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

fn json_ok<T: Serialize>(data: T, request_id: String) -> Response {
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

fn json_err(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
    field: Option<&str>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.into(),
                field: field.map(str::to_string),
                request_id,
            },
        }),
    )
        .into_response()
}

fn extract_principal_strict(
    headers: &HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    request_id: &str,
) -> Result<FlowPrincipal, Response> {
    if let Some(Extension(principal)) = flow_principal {
        return Ok(principal);
    }
    if let Some(Extension(legacy)) = legacy_ingress {
        if legacy.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
            return Err(json_err(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Arbitrary bearer tokens are not permitted on choreography endpoints",
                None,
                request_id.to_string(),
            ));
        }
        return Ok(legacy.principal);
    }
    Err(json_err(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "Missing verified authentication credentials",
        None,
        request_id.to_string(),
    ))
}

fn verify_project_owned_by_tenant(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    request_id: &str,
) -> Result<(), Response> {
    let trimmed = project_id.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be 1..=128 characters",
            Some("projectId"),
            request_id.to_string(),
        ));
    }
    let owner: Option<String> = conn
        .query_row(
            "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![trimmed],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying project ownership: {e}"),
                None,
                request_id.to_string(),
            )
        })?;
    let Some(owner_tenant) = owner else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId"),
            request_id.to_string(),
        ));
    };
    if owner_tenant.trim() != tenant_id.trim() {
        return Err(json_err(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Cross-tenant project access forbidden",
            Some("projectId"),
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn is_valid_surface(raw: &str) -> bool {
    matches!(
        raw.trim(),
        "website" | "app" | "fe-app" | "deck" | "slide-deck"
    )
}

pub async fn handle_upsert_choreography_timeline(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<UpsertChoreographyTimelineRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }
    let surface = req.surface.trim().to_string();
    if !is_valid_surface(&surface) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_SURFACE",
            "surface must be website, app, fe-app, deck, or slide-deck",
            Some("surface"),
            request_id,
        );
    }
    let screen_key = req.screen_key.trim().to_string();
    if screen_key.is_empty() || screen_key.len() > 128 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_SCREEN_KEY",
            "screenKey must be 1..=128 characters",
            Some("screenKey"),
            request_id,
        );
    }
    if req.duration_ms < 1 || req.duration_ms > 600_000 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_DURATION",
            "durationMs must be within 1..=600000 ms",
            Some("durationMs"),
            request_id,
        );
    }
    let checkpoints = if req.seek_checkpoints.is_empty() {
        default_checkpoints()
    } else if req
        .seek_checkpoints
        .iter()
        .any(|p| !p.is_finite() || *p < 0.0 || *p > 1.0)
    {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_SEEK_CHECKPOINTS",
            "seekCheckpoints values must be finite within 0.0..=1.0",
            Some("seekCheckpoints"),
            request_id,
        );
    } else {
        req.seek_checkpoints
    };

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
                request_id,
            );
        }
    };
    if let Err(resp) =
        verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
    {
        return resp;
    }

    if let Some(cid) = req
        .capsule_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let cap_exists: Option<i64> = match conn
            .query_row(
                "SELECT 1 FROM deliverable_capsules WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
                params![cid, principal.tenant_id, project_id.trim()],
                |r| r.get(0),
            )
            .optional()
        {
            Ok(row) => row,
            Err(e) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed verifying deliverable capsule reference: {e}"),
                    None,
                    request_id,
                );
            }
        };
        if cap_exists.is_none() {
            return json_err(
                StatusCode::NOT_FOUND,
                "CAPSULE_NOT_FOUND",
                "Referenced deliverable capsule not found in tenant/project scope",
                Some("capsuleId"),
                request_id,
            );
        }
    }

    let now_iso = Utc::now().to_rfc3339();
    let tl_id = Uuid::new_v4().to_string();
    let timeline_str =
        serde_json::to_string(&req.timeline_json).unwrap_or_else(|_| "[]".to_string());
    let checkpoints_str =
        serde_json::to_string(&checkpoints).unwrap_or_else(|_| "[0.0,0.5,1.0]".to_string());

    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(tx) => tx,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Transaction start failed: {e}"),
                None,
                request_id,
            );
        }
    };
    if let Err(e) = tx.execute(
        "INSERT INTO scene_choreography_timelines (
            id, tenant_id, project_id, capsule_id, surface, screen_key,
            timeline_json, duration_ms, seek_checkpoints_json, schema_version,
            created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?11)
         ON CONFLICT(tenant_id, project_id, surface, screen_key) DO UPDATE SET
            capsule_id = COALESCE(excluded.capsule_id, capsule_id),
            timeline_json = excluded.timeline_json,
            duration_ms = excluded.duration_ms,
            seek_checkpoints_json = excluded.seek_checkpoints_json,
            updated_at = excluded.updated_at",
        params![
            tl_id,
            principal.tenant_id,
            project_id.trim(),
            req.capsule_id,
            surface,
            screen_key,
            timeline_str,
            req.duration_ms,
            checkpoints_str,
            now_iso,
            now_iso,
        ],
    ) {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed upserting scene_choreography_timelines: {e}"),
            None,
            request_id,
        );
    }
    let stored: ChoreographyTimelineDto = match tx.query_row(
        "SELECT id, tenant_id, project_id, capsule_id, surface, screen_key,
                timeline_json, duration_ms, seek_checkpoints_json, schema_version,
                created_at, updated_at
         FROM scene_choreography_timelines
         WHERE tenant_id = ?1 AND project_id = ?2 AND surface = ?3 AND screen_key = ?4",
        params![principal.tenant_id, project_id.trim(), surface, screen_key],
        |r| {
            let tl_raw: String = r.get(6)?;
            let cp_raw: String = r.get(8)?;
            Ok(ChoreographyTimelineDto {
                id: r.get(0)?,
                tenant_id: r.get(1)?,
                project_id: r.get(2)?,
                capsule_id: r.get(3)?,
                surface: r.get(4)?,
                screen_key: r.get(5)?,
                timeline_json: serde_json::from_str(&tl_raw)
                    .unwrap_or_else(|_| serde_json::json!([])),
                duration_ms: r.get(7)?,
                seek_checkpoints: serde_json::from_str(&cp_raw)
                    .unwrap_or_else(|_| default_checkpoints()),
                schema_version: r.get(9)?,
                created_at: r.get(10)?,
                updated_at: r.get(11)?,
            })
        },
    ) {
        Ok(dto) => dto,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed reading upserted timeline: {e}"),
                None,
                request_id,
            );
        }
    };
    if let Err(e) = tx.commit() {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing timeline upsert: {e}"),
            None,
            request_id,
        );
    }

    json_ok(
        UpsertChoreographyTimelineResponseData { timeline: stored },
        request_id,
    )
}

pub async fn handle_get_choreography_timeline(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    Query(query): Query<ListChoreographyTimelinesQuery>,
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
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
                request_id,
            );
        }
    };
    if let Err(resp) =
        verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
    {
        return resp;
    }

    let mut stmt = match conn.prepare(
        "SELECT id, tenant_id, project_id, capsule_id, surface, screen_key,
                timeline_json, duration_ms, seek_checkpoints_json, schema_version,
                created_at, updated_at
         FROM scene_choreography_timelines
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY updated_at DESC",
    ) {
        Ok(s) => s,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed preparing timeline query: {e}"),
                None,
                request_id,
            );
        }
    };

    let rows = match stmt.query_map(params![principal.tenant_id, project_id.trim()], |r| {
        let tl_raw: String = r.get(6)?;
        let cp_raw: String = r.get(8)?;
        Ok(ChoreographyTimelineDto {
            id: r.get(0)?,
            tenant_id: r.get(1)?,
            project_id: r.get(2)?,
            capsule_id: r.get(3)?,
            surface: r.get(4)?,
            screen_key: r.get(5)?,
            timeline_json: serde_json::from_str(&tl_raw).unwrap_or_else(|_| serde_json::json!([])),
            duration_ms: r.get(7)?,
            seek_checkpoints: serde_json::from_str(&cp_raw)
                .unwrap_or_else(|_| default_checkpoints()),
            schema_version: r.get(9)?,
            created_at: r.get(10)?,
            updated_at: r.get(11)?,
        })
    }) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying timelines: {e}"),
                None,
                request_id,
            );
        }
    };

    let decoded_rows: Result<Vec<ChoreographyTimelineDto>, rusqlite::Error> = rows.collect();
    let all_timelines = match decoded_rows {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed decoding choreography timeline rows: {e}"),
                None,
                request_id,
            );
        }
    };
    let timelines: Vec<ChoreographyTimelineDto> = all_timelines
        .into_iter()
        .filter(|t| {
            query
                .surface
                .as_deref()
                .is_none_or(|s| t.surface == s.trim())
                && query
                    .screen_key
                    .as_deref()
                    .is_none_or(|k| t.screen_key == k.trim())
                && query
                    .capsule_id
                    .as_deref()
                    .is_none_or(|c| t.capsule_id.as_deref() == Some(c.trim()))
        })
        .collect();
    let total_count = timelines.len();

    json_ok(
        ListChoreographyTimelinesResponseData {
            project_id: project_id.trim().to_string(),
            timelines,
            total_count,
        },
        request_id,
    )
}

pub async fn handle_export_fx_package(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<ExportFxPackageHttpRequest>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let principal =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(p) => p,
            Err(resp) => return resp,
        };
    let Some(target) = FxExportTarget::from_str_strict(&req.target) else {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_EXPORT_TARGET",
            "target must be one of: html, react, vue, svelte, webcomponent, ai_builder_prompt, framer, webflow",
            Some("target"),
            request_id,
        );
    };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
                request_id,
            );
        }
    };
    if let Err(resp) =
        verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
    {
        return resp;
    }

    let emitted: FxExportPackage = match emit_fx_export_package(&FxWrapperEmitRequest {
        element_tag: req.element_tag,
        ff_id: req.ff_id,
        target,
        fallback_img_src: req.fallback_img_src,
        fallback_alt: req.fallback_alt,
        duration_ms: req.duration_ms,
        intensity_pct: req.intensity_pct,
        skin_id: req.skin_id,
    }) {
        Ok(pkg) => pkg,
        Err(msg) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "FX_EXPORT_FAILED",
                msg,
                None,
                request_id,
            );
        }
    };

    json_ok(emitted, request_id)
}

pub fn choreography_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/projects/:id/choreography/timeline",
            get(handle_get_choreography_timeline).post(handle_upsert_choreography_timeline),
        )
        .route(
            "/api/v1/projects/:id/export/fx-package",
            post(handle_export_fx_package),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_surfaces_and_export_targets() {
        assert!(is_valid_surface("website"));
        assert!(is_valid_surface("slide-deck"));
        assert!(!is_valid_surface("unknown"));
        assert_eq!(
            FxExportTarget::from_str_strict("ai_builder_prompt"),
            Some(FxExportTarget::AiBuilderPrompt)
        );
        assert_eq!(
            FxExportTarget::from_str_strict("framer"),
            Some(FxExportTarget::Framer)
        );
        assert_eq!(
            FxExportTarget::from_str_strict("webflow"),
            Some(FxExportTarget::Webflow)
        );
    }
}
