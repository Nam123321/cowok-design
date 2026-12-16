// @story 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (Daemon routes for 4-Scope Material Vault, 4-Source Tabular Intake & 2-Step Selective Project-Wide Sync/Refactor)
//! Mountable Axum sub-router (`materials_router()`) exposing Story 17.2 endpoints:
//! - `GET  /api/v1/materials/catalog`
//! - `POST /api/v1/materials/project`
//! - `POST /api/v1/materials/user-global`
//! - `POST /api/v1/materials/tabular-intake`
//! - `POST /api/v1/projects/:id/specs/preview-sync`
//! - `POST /api/v1/projects/:id/specs/execute-sync`

use std::collections::{BTreeMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::path::{Component, PathBuf};
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use html_forge::project_sync_refactor::{execute_project_sync_unlocked, project_sync_mutex};
use html_forge::{
    atomic_write_file_rename, build_fx_catalog_manifest, compile_motion_bundle, compute_sha256_hex,
    filter_fx_catalog_manifest, preview_project_sync, ExecuteProjectSyncInput, FxCatalogItem,
    FxUiGroup, MotionCompileRequest, MotionStageSpec, NoopSpecCompilerHook, ParametricFxOverride,
    PendingSyncChange, ProjectSyncError, ProjectSyncScreenInput, SpringParams, SyncItemDecision,
};
use plugin_host::{
    ensure_v42_tables, list_project_materials, list_user_global_materials, upsert_project_material,
    upsert_user_global_material, MaterialFxChannel, MaterialKind, MaterialVaultError,
    ProjectCustomMaterialRecord, UpsertProjectMaterialInput, UpsertUserGlobalMaterialInput,
    UserGlobalMaterialRecord,
};
use presentation_cms::{
    check_gsheet_airgapped, decode_base64_bounded, intake_gsheet_csv, intake_inline_tsv_csv,
    intake_pdf_bytes, intake_xlsx_bytes, parse_and_validate_gsheet_url,
    validate_gsheet_http_response, PivotSpec, TabularIntakeError, TabularIntakeOptions,
    TabularSourceKind, TargetDisplayKind, MAX_GSHEET_CSV_BYTES, MAX_PDF_BYTES,
    MAX_XLSX_COMPRESSED_BYTES,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use spec_registry::{create_sync_snapshot_in_tx, CreateSyncSnapshotInput, SyncSnapshotFileEntry};
use uuid::Uuid;

use super::skills_catalog::invalidate_catalog_cache_for_tenant;
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};

const MAX_MATERIALS_BODY_BYTES: usize = 8 * 1024 * 1024;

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
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
struct ApiErrorBody {
    error: ApiErrorDetail,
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
    details: Option<serde_json::Value>,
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
                details,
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
    let superadmin = is_valid_superadmin_bearer(headers);
    if let Some(Extension(principal)) = flow_principal {
        return Ok(principal);
    }
    if let Some(Extension(legacy)) = legacy_ingress {
        if legacy.kind == LegacyAuthKind::Bearer && !superadmin {
            return Err(json_err(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Arbitrary bearer tokens are not permitted on materials endpoints",
                None,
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
        None,
        request_id.to_string(),
    ))
}

fn verify_project_owned_by_tenant(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    request_id: &str,
) -> Result<String, Response> {
    let trimmed = project_id.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be 1..=128 characters",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    }
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![trimmed],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying project ownership: {e}"),
                None,
                None,
                request_id.to_string(),
            )
        })?;
    let Some((owner_tenant, workspace_root)) = found else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    };
    if owner_tenant.trim() != tenant_id.trim() {
        return Err(json_err(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Cross-tenant project access forbidden",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    }
    Ok(workspace_root)
}

fn map_vault_err(err: MaterialVaultError, request_id: String) -> Response {
    let status = match err {
        MaterialVaultError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    json_err(status, err.code(), err.to_string(), None, None, request_id)
}

fn map_tabular_err(err: TabularIntakeError, request_id: String) -> Response {
    match &err {
        TabularIntakeError::GsheetAirgappedBlocked => json_err(
            StatusCode::FORBIDDEN,
            err.code(),
            err.to_string(),
            Some("gsheetUrl"),
            None,
            request_id,
        ),
        TabularIntakeError::GsheetAuthRequired(_) => json_err(
            StatusCode::UNAUTHORIZED,
            err.code(),
            err.to_string(),
            Some("gsheetUrl"),
            Some(serde_json::json!({
                "offlineFallback": "Cmd+C -> Cmd+V"
            })),
            request_id,
        ),
        TabularIntakeError::MultiSheetChoiceRequired { sheets } => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            err.code(),
            err.to_string(),
            Some("selectedSheet"),
            Some(serde_json::json!({ "sheets": sheets })),
            request_id,
        ),
        TabularIntakeError::XlsxArchiveLimit(_) => json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            err.code(),
            err.to_string(),
            Some("xlsxBase64"),
            None,
            request_id,
        ),
        _ => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            err.code(),
            err.to_string(),
            None,
            None,
            request_id,
        ),
    }
}

// =============================================================================
// 1. GET /api/v1/materials/catalog
// =============================================================================

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialsCatalogQuery {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub surface: Option<String>,
    #[serde(default)]
    pub archetype: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialsCatalogResponseData {
    pub project_materials: Vec<ProjectCustomMaterialRecord>,
    pub customized_kit: Vec<FxCatalogItem>,
    pub user_global_materials: Vec<UserGlobalMaterialRecord>,
    pub master_catalog: Vec<FxCatalogItem>,
}

pub async fn handle_get_materials_catalog(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Query(query): Query<MaterialsCatalogQuery>,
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
                None,
                request_id,
            );
        }
    };
    if let Err(e) = ensure_v42_tables(&conn) {
        return map_vault_err(e, request_id);
    }

    let project_materials = match query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(pid) => {
            if let Err(resp) =
                verify_project_owned_by_tenant(&conn, &principal.tenant_id, pid, &request_id)
            {
                return resp;
            }
            match list_project_materials(&conn, &principal.tenant_id, pid, None) {
                Ok(list) => list,
                Err(e) => return map_vault_err(e, request_id),
            }
        }
        None => Vec::new(),
    };

    let user_global_materials = match list_user_global_materials(
        &conn,
        &principal.tenant_id,
        Some(&principal.user_id),
        None,
    ) {
        Ok(list) => list,
        Err(e) => return map_vault_err(e, request_id),
    };

    let master_catalog = build_fx_catalog_manifest();
    let surface_filtered = filter_fx_catalog_manifest(query.surface.as_deref(), None);
    let mut customized_kit: Vec<FxCatalogItem> = Vec::new();
    for group in [
        FxUiGroup::EntranceScroll,
        FxUiGroup::HoverPointer,
        FxUiGroup::AmbientParticles3d,
        FxUiGroup::MicroInteractions,
    ] {
        customized_kit.extend(
            surface_filtered
                .iter()
                .filter(|item| item.ui_group == group)
                .take(12)
                .cloned(),
        );
    }

    json_ok(
        MaterialsCatalogResponseData {
            project_materials,
            customized_kit,
            user_global_materials,
            master_catalog,
        },
        request_id,
    )
}

// =============================================================================
// 2. POST /api/v1/materials/project & POST /api/v1/materials/user-global
// =============================================================================

fn default_fx_channel() -> MaterialFxChannel {
    MaterialFxChannel::Combo
}

fn deserialize_material_payload<'de, D>(deserializer: D) -> Result<serde_json::Value, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let opt: Option<serde_json::Value> = Option::deserialize(deserializer)?;
    match opt {
        None | Some(serde_json::Value::Null) => Ok(serde_json::json!({})),
        Some(serde_json::Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(serde_json::json!({}))
            } else {
                serde_json::from_str::<serde_json::Value>(trimmed).map_err(serde::de::Error::custom)
            }
        }
        Some(other) => Ok(other),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateProjectMaterialRequest {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub plain_description: String,
    #[serde(default)]
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    #[serde(default = "default_fx_channel")]
    pub fx_channel: MaterialFxChannel,
    #[serde(default)]
    pub allowed_contexts: Vec<String>,
    #[serde(
        default,
        alias = "payloadJson",
        deserialize_with = "deserialize_material_payload"
    )]
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_ff_id: Option<String>,
}

pub type UpsertProjectMaterialHttpRequest = CreateProjectMaterialRequest;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateUserGlobalMaterialRequest {
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub plain_description: String,
    #[serde(default)]
    pub prompt_term: String,
    pub material_kind: MaterialKind,
    #[serde(default = "default_fx_channel")]
    pub fx_channel: MaterialFxChannel,
    #[serde(default)]
    pub allowed_contexts: Vec<String>,
    #[serde(
        default,
        alias = "payloadJson",
        deserialize_with = "deserialize_material_payload"
    )]
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_project_id: Option<String>,
}

pub type UpsertUserGlobalMaterialHttpRequest = CreateUserGlobalMaterialRequest;

fn validate_single_parametric_override(
    preset_id: &str,
    over_map: &serde_json::Map<String, serde_json::Value>,
    manifest: &[html_forge::fx_catalog_manifest::FxCatalogItem],
) -> Result<(), String> {
    let trimmed_id = preset_id.trim();
    let Some(item) = manifest.iter().find(|m| m.id == trimmed_id) else {
        return Err(format!("Unknown FX preset '{trimmed_id}'"));
    };
    if over_map.len() > 16 {
        return Err(format!("Too many parameter overrides for '{trimmed_id}'"));
    }
    for (k, v) in over_map {
        let Some(num) = v.as_f64().filter(|n| n.is_finite()) else {
            return Err(format!("Non-finite parameter override '{trimmed_id}.{k}'"));
        };
        let Some(spec) = item.param_specs.iter().find(|s| s.key == *k) else {
            return Err(format!("Unknown parameter key '{k}' for '{trimmed_id}'"));
        };
        if num < spec.min || num > spec.max {
            return Err(format!(
                "Parameter '{trimmed_id}.{k}' ({num}) out of bounds [{}, {}]",
                spec.min, spec.max
            ));
        }
    }
    Ok(())
}

fn validate_material_parametric_payload(payload: &serde_json::Value) -> Result<(), String> {
    let Some(obj) = payload.as_object() else {
        return Ok(());
    };
    let manifest = html_forge::fx_catalog_manifest::build_fx_catalog_manifest();
    if let Some(ov) = obj.get("parametricOverride") {
        let Some(ov_obj) = ov.as_object() else {
            return Err("parametricOverride must be an object".to_string());
        };
        let preset_id = ov_obj
            .get("presetId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "parametricOverride.presetId is required".to_string())?;
        if let Some(over_val) = ov_obj.get("over") {
            let Some(over_map) = over_val.as_object() else {
                return Err("parametricOverride.over must be an object".to_string());
            };
            validate_single_parametric_override(preset_id, over_map, &manifest)?;
        } else {
            validate_single_parametric_override(preset_id, &serde_json::Map::new(), &manifest)?;
        }
    }
    if let Some(fx_stack) = obj.get("fxStack") {
        let Some(arr) = fx_stack.as_array() else {
            return Err("fxStack must be an array".to_string());
        };
        for entry in arr {
            let Some(entry_obj) = entry.as_object() else {
                return Err("fxStack entries must be objects".to_string());
            };
            let fx_id = entry_obj
                .get("fxId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "fxStack[*].fxId is required".to_string())?;
            let over_map = match entry_obj.get("over") {
                Some(v) => v
                    .as_object()
                    .ok_or_else(|| format!("fxStack[{fx_id}].over must be an object"))?,
                None => &serde_json::Map::new(),
            };
            validate_single_parametric_override(fx_id, over_map, &manifest)?;
            if let Some(css_obj) = entry_obj.get("cssVars").and_then(|v| v.as_object()) {
                for (ck, cv) in css_obj {
                    if !ck.starts_with("--cowok-") {
                        return Err(format!("Disallowed FX CSS var '{ck}'"));
                    }
                    let val_s = cv
                        .as_str()
                        .ok_or_else(|| format!("cssVars.{ck} must be string"))?;
                    let low = val_s.to_ascii_lowercase();
                    if val_s.len() > 96
                        || val_s.contains(';')
                        || val_s.contains('{')
                        || val_s.contains('}')
                        || val_s.contains('<')
                        || low.contains("url(")
                        || low.contains("expression(")
                    {
                        return Err(format!("Unsafe FX CSS var value for '{ck}'"));
                    }
                }
            }
        }
    }
    Ok(())
}

pub async fn handle_post_project_material(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    if body.len() > MAX_MATERIALS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds maximum size",
            None,
            None,
            request_id,
        );
    }
    let req: CreateProjectMaterialRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid project material payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(msg) = validate_material_parametric_payload(&req.payload) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PARAMETRIC_OVERRIDE",
            msg,
            None,
            None,
            request_id,
        );
    }

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(e) = ensure_v42_tables(&conn) {
        return map_vault_err(e, request_id);
    }
    if let Err(resp) =
        verify_project_owned_by_tenant(&conn, &principal.tenant_id, &req.project_id, &request_id)
    {
        return resp;
    }

    let plain_description = if req.plain_description.trim().is_empty() {
        req.title.clone()
    } else {
        req.plain_description
    };
    let prompt_term = if req.prompt_term.trim().is_empty() {
        req.slug.clone()
    } else {
        req.prompt_term
    };

    match upsert_project_material(
        &mut conn,
        &UpsertProjectMaterialInput {
            tenant_id: principal.tenant_id.clone(),
            project_id: req.project_id,
            slug: req.slug,
            title: req.title,
            plain_description,
            prompt_term,
            material_kind: req.material_kind,
            fx_channel: req.fx_channel,
            allowed_contexts: req.allowed_contexts,
            payload: req.payload,
            source_ff_id: req.source_ff_id,
            created_by: Some(principal.user_id),
        },
    ) {
        Ok(record) => json_ok(record, request_id),
        Err(e) => map_vault_err(e, request_id),
    }
}

pub async fn handle_post_user_global_material(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    if body.len() > MAX_MATERIALS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds maximum size",
            None,
            None,
            request_id,
        );
    }
    let req: CreateUserGlobalMaterialRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid user global material payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(msg) = validate_material_parametric_payload(&req.payload) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PARAMETRIC_OVERRIDE",
            msg,
            None,
            None,
            request_id,
        );
    }

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(e) = ensure_v42_tables(&conn) {
        return map_vault_err(e, request_id);
    }

    let plain_description = if req.plain_description.trim().is_empty() {
        req.title.clone()
    } else {
        req.plain_description
    };
    let prompt_term = if req.prompt_term.trim().is_empty() {
        req.slug.clone()
    } else {
        req.prompt_term
    };

    match upsert_user_global_material(
        &mut conn,
        &UpsertUserGlobalMaterialInput {
            tenant_id: principal.tenant_id.clone(),
            owner_user_id: principal.user_id,
            slug: req.slug,
            title: req.title,
            plain_description,
            prompt_term,
            material_kind: req.material_kind,
            fx_channel: req.fx_channel,
            allowed_contexts: req.allowed_contexts,
            payload: req.payload,
            source_project_id: req.source_project_id,
        },
    ) {
        Ok(record) => {
            invalidate_catalog_cache_for_tenant(&principal.tenant_id);
            json_ok(record, request_id)
        }
        Err(e) => map_vault_err(e, request_id),
    }
}

// =============================================================================
// 3. POST /api/v1/materials/tabular-intake
// =============================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TabularIntakeRequest {
    pub source_kind: TabularSourceKind,
    #[serde(default)]
    pub payload: Option<String>,
    #[serde(default)]
    pub inline_text: Option<String>,
    #[serde(default)]
    pub xlsx_base64: Option<String>,
    #[serde(default)]
    pub pdf_base64: Option<String>,
    #[serde(default)]
    pub gsheet_url: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub selected_sheet: Option<String>,
    #[serde(default)]
    pub target_kind: Option<TargetDisplayKind>,
    #[serde(default)]
    pub pivot_spec: Option<PivotSpec>,
    #[serde(default)]
    pub local_only: bool,
}

pub type TabularIntakeHttpRequest = TabularIntakeRequest;

/// Fail-closed global IP routability check defending against DNS rebinding and SSRF to
/// loopback, RFC1918 private networks, link-local metadata (`169.254.0.0/16`), CGNAT,
/// documentation, multicast, ULA (`fc00::/7`), and IPv6 link-local (`fe80::/10`).
pub fn is_globally_routable_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _d] = v4.octets();
            if v4.is_unspecified()
                || a == 0
                || v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
            {
                return false;
            }
            // CGNAT 100.64.0.0/10
            if a == 100 && (b & 0b1100_0000) == 64 {
                return false;
            }
            // IETF protocol assignments 192.0.0.0/24
            if a == 192 && b == 0 && c == 0 {
                return false;
            }
            // Benchmarking 198.18.0.0/15
            if a == 198 && (b & 0xfe) == 18 {
                return false;
            }
            // Reserved / Future use 240.0.0.0/4
            if a >= 240 {
                return false;
            }
            true
        }
        IpAddr::V6(v6) => {
            if let Some(mapped_v4) = v6.to_ipv4_mapped() {
                return is_globally_routable_ip(IpAddr::V4(mapped_v4));
            }
            let segs = v6.segments();
            if v6.is_unspecified() || v6.is_loopback() || v6.is_multicast() {
                return false;
            }
            // IPv4-compatible deprecated ::a.b.c.d
            if segs[0..6] == [0, 0, 0, 0, 0, 0] {
                return false;
            }
            // Unique Local Address fc00::/7
            if (segs[0] & 0xfe00) == 0xfc00 {
                return false;
            }
            // Link-local fe80::/10 and deprecated site-local fec0::/10
            if (segs[0] & 0xffc0) == 0xfe80 || (segs[0] & 0xffc0) == 0xfec0 {
                return false;
            }
            // Documentation 2001:db8::/32
            if segs[0] == 0x2001 && segs[1] == 0x0db8 {
                return false;
            }
            // Teredo 2001:0000::/32, Benchmarking 2001:2::/48, 6to4 2002::/16
            if (segs[0] == 0x2001
                && (segs[1] == 0x0000 || (segs[1] == 0x0002 && segs[2] == 0x0000)))
                || segs[0] == 0x2002
            {
                return false;
            }
            // Require global unicast 2000::/3
            (segs[0] & 0xe000) == 0x2000
        }
    }
}

fn is_allowed_gsheet_host(host: &str, allow_googleusercontent: bool) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "docs.google.com"
        || (allow_googleusercontent && lower.ends_with(".googleusercontent.com"))
}

async fn resolve_and_pin_public_https_host(host: &str) -> Result<SocketAddr, TabularIntakeError> {
    let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|e| {
            TabularIntakeError::ParseFailed(format!(
                "DNS resolution failed for Google Sheets host '{host}': {e}"
            ))
        })?
        .collect();
    if resolved.is_empty() {
        return Err(TabularIntakeError::InvalidGsheetUrl(format!(
            "DNS resolution returned no addresses for '{host}'"
        )));
    }
    for addr in &resolved {
        if !is_globally_routable_ip(addr.ip()) {
            return Err(TabularIntakeError::InvalidGsheetUrl(format!(
                "SSRF DNS-rebinding guard blocked non-public IP {} for host '{host}'",
                addr.ip()
            )));
        }
    }
    Ok(resolved[0])
}

async fn fetch_gsheet_csv_ssrf_safe(export_url: &str) -> Result<String, TabularIntakeError> {
    let mut current_url_str = export_url.to_string();

    for hop in 0..=2usize {
        let current_url = reqwest::Url::parse(&current_url_str).map_err(|e| {
            TabularIntakeError::InvalidGsheetUrl(format!("Invalid Google Sheets URL: {e}"))
        })?;
        if current_url.scheme() != "https"
            || current_url.port().unwrap_or(443) != 443
            || !current_url.username().is_empty()
            || current_url.password().is_some()
        {
            return Err(TabularIntakeError::InvalidGsheetUrl(
                "Google Sheets export requires HTTPS on port 443 without credentials".to_string(),
            ));
        }
        let host = current_url
            .host_str()
            .ok_or_else(|| TabularIntakeError::InvalidGsheetUrl("Missing host in URL".to_string()))?
            .to_ascii_lowercase();
        if !is_allowed_gsheet_host(&host, hop > 0) {
            return Err(TabularIntakeError::InvalidGsheetUrl(format!(
                "Disallowed Google Sheets host '{host}'"
            )));
        }

        let pinned_addr = resolve_and_pin_public_https_host(&host).await?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .resolve(&host, pinned_addr)
            .build()
            .map_err(|e| {
                TabularIntakeError::ParseFailed(format!("HTTP client init failed: {e}"))
            })?;

        let mut resp = client
            .get(current_url.clone())
            .header("Accept", "text/csv,text/plain;q=0.9")
            .send()
            .await
            .map_err(|e| {
                TabularIntakeError::ParseFailed(format!(
                    "Failed fetching Google Sheets CSV export (5s timeout): {e}"
                ))
            })?;

        let status = resp.status().as_u16();
        let location = resp
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let content_type = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        if (300..400).contains(&status) {
            let Some(loc_raw) = location else {
                return validate_gsheet_http_response(
                    401,
                    content_type.as_deref(),
                    Some(current_url.as_str()),
                    &[],
                );
            };
            let next_url = current_url.join(&loc_raw).map_err(|e| {
                TabularIntakeError::InvalidGsheetUrl(format!("Invalid redirect Location URL: {e}"))
            })?;
            let next_lower = next_url.as_str().to_ascii_lowercase();
            if next_lower.contains("accounts.google.com")
                || next_lower.contains("servicelogin")
                || next_lower.contains("signin")
            {
                return validate_gsheet_http_response(
                    401,
                    content_type.as_deref(),
                    Some(next_url.as_str()),
                    &[],
                );
            }
            let next_host = next_url.host_str().unwrap_or("").to_ascii_lowercase();
            if hop < 2
                && next_url.scheme() == "https"
                && next_url.port().unwrap_or(443) == 443
                && next_url.username().is_empty()
                && next_url.password().is_none()
                && is_allowed_gsheet_host(&next_host, true)
            {
                current_url_str = next_url.to_string();
                continue;
            }
            return Err(TabularIntakeError::InvalidGsheetUrl(format!(
                "Redirect to disallowed target '{next_host}' blocked by SSRF guard"
            )));
        }

        if let Some(len) = resp.content_length() {
            if len as usize > MAX_GSHEET_CSV_BYTES {
                return Err(TabularIntakeError::ParseFailed(format!(
                    "Google Sheets export length {len} bytes exceeds {MAX_GSHEET_CSV_BYTES} byte limit"
                )));
            }
        }

        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| {
            TabularIntakeError::ParseFailed(format!(
                "Failed streaming Google Sheets response body: {e}"
            ))
        })? {
            if body.len().saturating_add(chunk.len()) > MAX_GSHEET_CSV_BYTES {
                return Err(TabularIntakeError::ParseFailed(format!(
                    "Google Sheets CSV body exceeded {} byte streaming cap",
                    MAX_GSHEET_CSV_BYTES
                )));
            }
            body.extend_from_slice(&chunk);
        }

        return validate_gsheet_http_response(
            status,
            content_type.as_deref(),
            Some(current_url.as_str()),
            &body,
        );
    }

    Err(TabularIntakeError::InvalidGsheetUrl(
        "Google Sheets redirect limit exceeded (max 2 hops)".to_string(),
    ))
}

pub async fn handle_post_tabular_intake(
    State(_state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    if body.len() > MAX_MATERIALS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Tabular intake request body exceeds limit",
            None,
            None,
            request_id,
        );
    }
    let req: TabularIntakeRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid tabular intake payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let options = TabularIntakeOptions {
        title: req.title,
        selected_sheet: req.selected_sheet,
        target_kind: req.target_kind,
        pivot_spec: req.pivot_spec,
    };

    let result = match req.source_kind {
        TabularSourceKind::InlineTsvCsv => {
            let text = req.inline_text.or(req.payload).unwrap_or_default();
            intake_inline_tsv_csv(&text, &options)
        }
        TabularSourceKind::XlsxBytes => {
            let b64 = req.xlsx_base64.or(req.payload).unwrap_or_default();
            match decode_base64_bounded(&b64, MAX_XLSX_COMPRESSED_BYTES) {
                Ok(bytes) => intake_xlsx_bytes(&bytes, &options),
                Err(e) => Err(e),
            }
        }
        TabularSourceKind::PdfBytes => {
            let b64 = req.pdf_base64.or(req.payload).unwrap_or_default();
            match decode_base64_bounded(&b64, MAX_PDF_BYTES) {
                Ok(bytes) => intake_pdf_bytes(&bytes, &options),
                Err(e) => Err(e),
            }
        }
        TabularSourceKind::GsheetUrl => {
            if let Err(e) = check_gsheet_airgapped(req.local_only) {
                return map_tabular_err(e, request_id);
            }
            let raw_url = req.gsheet_url.or(req.payload).unwrap_or_default();
            let parsed = match parse_and_validate_gsheet_url(&raw_url) {
                Ok(p) => p,
                Err(e) => return map_tabular_err(e, request_id),
            };
            match fetch_gsheet_csv_ssrf_safe(&parsed.export_csv_url).await {
                Ok(csv_text) => intake_gsheet_csv(&csv_text, parsed.gid.as_deref(), &options),
                Err(e) => Err(e),
            }
        }
    };

    match result {
        Ok(data) => json_ok(data, request_id),
        Err(e) => map_tabular_err(e, request_id),
    }
}

// =============================================================================
// 4. POST /api/v1/projects/:id/specs/preview-sync & execute-sync
// =============================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewProjectSyncRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub source_screen_id: Option<String>,
    #[serde(default)]
    pub source_ff_id: Option<String>,
    pub pending_changes: Vec<PendingSyncChange>,
    #[serde(default)]
    pub screens: Vec<ProjectSyncScreenInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecuteProjectSyncHttpRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    pub source_screen_id: String,
    pub source_ff_id: String,
    pub checked_item_ids: Vec<String>,
    #[serde(default)]
    pub unchecked_local_item_ids: Vec<String>,
    #[serde(default)]
    pub item_decisions: Vec<SyncItemDecision>,
    pub expected_spec_revision: i64,
    #[serde(default)]
    pub screen_ast_revisions: BTreeMap<String, i64>,
    #[serde(default)]
    pub local_waiver_note: Option<String>,
    #[serde(default)]
    pub pending_changes: Vec<PendingSyncChange>,
    #[serde(default)]
    pub screens: Vec<ProjectSyncScreenInput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteProjectSyncResponseData {
    pub snapshot_id: String,
    pub updated_spec_keys: Vec<String>,
    pub refactored_screens_count: usize,
    pub refactored_elements_count: usize,
    pub skipped_locked_count: usize,
    pub local_only_count: usize,
    pub created_waiver_ids: Vec<String>,
}

fn load_current_spec_revision(conn: &Connection, tenant_id: &str, project_id: &str) -> i64 {
    conn.query_row(
        "SELECT COALESCE(MAX(revision), 0) FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2",
        params![tenant_id, project_id],
        |r| r.get(0),
    )
    .unwrap_or(0)
}

fn load_project_sync_screens(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    override_screens: &[ProjectSyncScreenInput],
) -> Vec<ProjectSyncScreenInput> {
    if !override_screens.is_empty() {
        return override_screens.to_vec();
    }

    let mut locked_by_screen: BTreeMap<String, HashSet<String>> = BTreeMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT screen_id, ff_id FROM screen_artifact_patches
         WHERE tenant_id = ?1 AND project_id = ?2 AND apply_tier = 'LOCKED_RULE_RECEIPT'",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for (sid, ff_id) in rows.flatten() {
                locked_by_screen.entry(sid).or_default().insert(ff_id);
            }
        }
    }

    let mut screens = Vec::new();
    let mut seen_screens = HashSet::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT p.screen_id, p.ast_revision, p.html_snapshot
         FROM screen_artifact_patches p
         WHERE p.tenant_id = ?1
           AND p.project_id = ?2
           AND p.ast_revision = (
               SELECT MAX(p2.ast_revision)
               FROM screen_artifact_patches p2
               WHERE p2.tenant_id = p.tenant_id
                 AND p2.project_id = p.project_id
                 AND p2.screen_id = p.screen_id
           )
         ORDER BY p.screen_id ASC
         LIMIT 64",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            for (sid, rev, html) in rows.flatten() {
                if html.trim().is_empty() || !seen_screens.insert(sid.clone()) {
                    continue;
                }
                let locked: Vec<String> = locked_by_screen
                    .remove(&sid)
                    .map(|set| set.into_iter().collect())
                    .unwrap_or_default();
                screens.push(ProjectSyncScreenInput {
                    screen_title: sid.clone(),
                    screen_id: sid,
                    ast_revision: rev,
                    html,
                    locked_ff_ids: locked,
                });
            }
        }
    }
    screens
}

fn validate_workspace_specs_dir(workspace_root: &str) -> Option<PathBuf> {
    let trimmed = workspace_root.trim();
    if trimmed.is_empty() || trimmed == "." {
        return None;
    }
    let ws = PathBuf::from(trimmed);
    if !ws.is_absolute()
        || !ws.exists()
        || ws.components().any(|c| matches!(c, Component::ParentDir))
    {
        return None;
    }
    let cowok_dir = ws.join(".cowok-design");
    if let Ok(meta) = std::fs::symlink_metadata(&cowok_dir) {
        if meta.file_type().is_symlink() {
            return None;
        }
    }
    let specs_dir = cowok_dir.join("specs");
    if let Ok(meta) = std::fs::symlink_metadata(&specs_dir) {
        if meta.file_type().is_symlink() {
            return None;
        }
    }
    Some(specs_dir)
}

fn read_existing_workspace_spec_safe(workspace_root: &str, spec_key: &str) -> Option<String> {
    if spec_key.is_empty()
        || spec_key.contains('/')
        || spec_key.contains('\\')
        || spec_key.contains('\0')
        || spec_key.contains("..")
    {
        return None;
    }
    let specs_dir = validate_workspace_specs_dir(workspace_root)?;
    let spec_path = specs_dir.join(format!("{spec_key}.md"));
    let meta = std::fs::symlink_metadata(&spec_path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
        return None;
    }
    std::fs::read_to_string(&spec_path).ok()
}

fn mirror_specs_atomically_to_workspace(
    workspace_root: &str,
    spec_docs: &BTreeMap<String, String>,
) {
    let Some(specs_dir) = validate_workspace_specs_dir(workspace_root) else {
        return;
    };
    for (spec_key, markdown) in spec_docs {
        let fname = format!("{spec_key}.md");
        let target = specs_dir.join(&fname);
        if let Ok(meta) = std::fs::symlink_metadata(&target) {
            if meta.file_type().is_symlink() {
                continue;
            }
        }
        if let Err(e) = atomic_write_file_rename(&specs_dir, &fname, markdown.as_bytes()) {
            eprintln!("[materials] failed mirroring spec '{fname}' to disk: {e}");
        }
    }
}

pub async fn handle_post_preview_project_sync(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    let req: PreviewProjectSyncRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid preview-sync payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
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

    let current_rev = load_current_spec_revision(&conn, &principal.tenant_id, &project_id);
    let screens = load_project_sync_screens(&conn, &principal.tenant_id, &project_id, &req.screens);

    match preview_project_sync(current_rev, &screens, &req.pending_changes) {
        Ok(preview) => json_ok(preview, request_id),
        Err(e) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            e.code(),
            e.to_string(),
            None,
            None,
            request_id,
        ),
    }
}

pub async fn handle_post_execute_project_sync(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    if body.len() > MAX_MATERIALS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Execute-sync request body exceeds maximum size",
            None,
            None,
            request_id,
        );
    }
    let req: ExecuteProjectSyncHttpRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid execute-sync payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let request_id_for_join = request_id.clone();
    let sync_res = tokio::task::spawn_blocking(move || -> Response {
        // Acquire per-project mutex spanning the ENTIRE load -> refactor -> immediate TX -> disk mirror critical section.
        let project_lock = project_sync_mutex(&project_id);
        let _project_guard = project_lock.lock().unwrap_or_else(|p| p.into_inner());

        let mut conn = match state.registry.pool().connection() {
            Ok(c) => c,
            Err(e) => {
                return json_err(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    format!("Storage unavailable: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
        };
        let workspace_root = match verify_project_owned_by_tenant(
            &conn,
            &principal.tenant_id,
            &project_id,
            &request_id,
        ) {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };

        let current_rev = load_current_spec_revision(&conn, &principal.tenant_id, &project_id);
        let screens =
            load_project_sync_screens(&conn, &principal.tenant_id, &project_id, &req.screens);

        let expected_screen_revs = req.screen_ast_revisions.clone();
        let exec_input = ExecuteProjectSyncInput {
            project_id: project_id.clone(),
            source_screen_id: req.source_screen_id.clone(),
            source_ff_id: req.source_ff_id.clone(),
            current_spec_revision: current_rev,
            expected_spec_revision: req.expected_spec_revision,
            screen_ast_revisions: req.screen_ast_revisions,
            pending_changes: req.pending_changes,
            checked_item_ids: req.checked_item_ids,
            unchecked_local_item_ids: req.unchecked_local_item_ids,
            item_decisions: req.item_decisions,
            local_waiver_note: req.local_waiver_note,
        };

        let exec_res =
            match execute_project_sync_unlocked(&exec_input, &screens, &NoopSpecCompilerHook) {
                Ok(res) => res,
                Err(ProjectSyncError::SpecRevisionConflict {
                    reason,
                    expected_revision,
                    actual_revision,
                }) => {
                    return json_err(
                        StatusCode::CONFLICT,
                        "SPEC_REVISION_CONFLICT",
                        reason,
                        Some("expectedSpecRevision"),
                        Some(serde_json::json!({
                            "expectedRevision": expected_revision,
                            "actualRevision": actual_revision
                        })),
                        request_id,
                    );
                }
                Err(e) => {
                    return json_err(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        e.code(),
                        e.to_string(),
                        None,
                        None,
                        request_id,
                    );
                }
            };

        let now_ms = Utc::now().timestamp_millis();
        let mut final_spec_docs: BTreeMap<String, String> = BTreeMap::new();
        let mut snapshot_files: Vec<SyncSnapshotFileEntry> = Vec::new();

        enum TxSyncErr {
            SpecConflict { expected: i64, actual: i64 },
            ScreenAstConflict { screen_id: String, expected: i64, actual: i64 },
            Storage(String),
        }

        let tx_res: Result<(String, Vec<String>), TxSyncErr> = (|| {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| TxSyncErr::Storage(format!("begin immediate tx: {e}")))?;

            // Re-check spec OCC inside the immediate write transaction
            let tx_rev: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(revision), 0) FROM hidden_spec_documents
                     WHERE tenant_id = ?1 AND project_id = ?2",
                    params![principal.tenant_id, project_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if tx_rev != req.expected_spec_revision {
                return Err(TxSyncErr::SpecConflict {
                    expected: req.expected_spec_revision,
                    actual: tx_rev,
                });
            }

            // Re-check every affected screen's MAX(ast_revision) inside TransactionBehavior::Immediate
            for (sid, &expected_ast) in &expected_screen_revs {
                let db_ast: Option<i64> = tx
                    .query_row(
                        "SELECT MAX(ast_revision) FROM screen_artifact_patches
                         WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3",
                        params![principal.tenant_id, project_id, sid],
                        |r| r.get(0),
                    )
                    .map_err(|e| {
                        TxSyncErr::Storage(format!("check screen ast_revision '{sid}': {e}"))
                    })?;
                if let Some(actual_ast) = db_ast {
                    if actual_ast != expected_ast {
                        return Err(TxSyncErr::ScreenAstConflict {
                            screen_id: sid.clone(),
                            expected: expected_ast,
                            actual: actual_ast,
                        });
                    }
                }
            }
            for scr in &exec_res.refactored_screens {
                let db_ast: Option<i64> = tx
                    .query_row(
                        "SELECT MAX(ast_revision) FROM screen_artifact_patches
                         WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3",
                        params![principal.tenant_id, project_id, scr.screen_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| {
                        TxSyncErr::Storage(format!(
                            "check refactored screen ast_revision '{}': {e}",
                            scr.screen_id
                        ))
                    })?;
                if let Some(actual_ast) = db_ast {
                    if actual_ast != scr.previous_ast_revision {
                        return Err(TxSyncErr::ScreenAstConflict {
                            screen_id: scr.screen_id.clone(),
                            expected: scr.previous_ast_revision,
                            actual: actual_ast,
                        });
                    }
                }
            }

            // 1. Persist refactored screen snapshots into `screen_artifact_patches` (strict INSERT, never blind overwrite)
            for scr in &exec_res.refactored_screens {
                let patch_id = Uuid::new_v4().to_string();
                let payload_str = serde_json::json!({
                    "source": "project_sync_refactor",
                    "modifiedElements": scr.modified_elements,
                    "skippedLockedElements": scr.skipped_locked_elements,
                })
                .to_string();
                let insert_res = tx.execute(
                    "INSERT INTO screen_artifact_patches (
                        id, tenant_id, project_id, screen_id, ast_revision,
                        base_artifact_sha, result_artifact_sha, ff_id, op_kind,
                        apply_tier, reconciled_ff_ids, payload_json, html_snapshot,
                        locked_rule_json, created_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'TOKEN_SWAP', 'INSTANT_UNDO', 0, ?9, ?10, NULL, ?11)",
                    params![
                        patch_id,
                        principal.tenant_id,
                        project_id,
                        scr.screen_id,
                        scr.next_ast_revision,
                        scr.base_sha256,
                        scr.result_sha256,
                        req.source_ff_id,
                        payload_str,
                        scr.html,
                        now_ms,
                    ],
                );
                if let Err(e) = insert_res {
                    if matches!(
                        e,
                        rusqlite::Error::SqliteFailure(
                            rusqlite::ffi::Error {
                                code: rusqlite::ErrorCode::ConstraintViolation,
                                ..
                            },
                            _
                        )
                    ) {
                        return Err(TxSyncErr::ScreenAstConflict {
                            screen_id: scr.screen_id.clone(),
                            expected: scr.previous_ast_revision,
                            actual: scr.next_ast_revision,
                        });
                    }
                    return Err(TxSyncErr::Storage(format!(
                        "persist screen patch '{}': {e}",
                        scr.screen_id
                    )));
                }

                snapshot_files.push(SyncSnapshotFileEntry {
                    path: format!("screens/{}.html", scr.screen_id.replace('/', "_")),
                    content: scr.html.clone(),
                    sha256: Some(scr.result_sha256.clone()),
                    size_bytes: Some(scr.html.len()),
                });
            }

            // 2. Upsert mapped V25 `hidden_spec_documents`, preserving existing disk spec if DB has no row yet
            let next_spec_rev = tx_rev + 1;
            for (spec_key, section_md) in &exec_res.spec_markdown_sections {
                let existing_md: Option<String> = tx
                    .query_row(
                        "SELECT content_markdown FROM hidden_spec_documents
                         WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = ?3",
                        params![principal.tenant_id, project_id, spec_key],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| TxSyncErr::Storage(format!("read hidden spec '{spec_key}': {e}")))?;

                let base_md = match existing_md {
                    Some(prev) if !prev.trim().is_empty() => Some(prev),
                    _ => read_existing_workspace_spec_safe(&workspace_root, spec_key)
                        .filter(|s| !s.trim().is_empty()),
                };

                let merged_md = match base_md {
                    Some(prev) => {
                        format!(
                            "{}\n\n## Synced Updates (rev {next_spec_rev})\n{section_md}",
                            prev.trim_end()
                        )
                    }
                    None => {
                        format!("# {spec_key}\n\n## Synced Updates (rev {next_spec_rev})\n{section_md}")
                    }
                };
                let sha = compute_sha256_hex(merged_md.as_bytes());
                tx.execute(
                    "INSERT INTO hidden_spec_documents (
                        id, tenant_id, project_id, spec_key, revision,
                        content_sha256, content_markdown, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(tenant_id, project_id, spec_key) DO UPDATE SET
                        revision = excluded.revision,
                        content_sha256 = excluded.content_sha256,
                        content_markdown = excluded.content_markdown,
                        updated_at = excluded.updated_at",
                    params![
                        Uuid::new_v4().to_string(),
                        principal.tenant_id,
                        project_id,
                        spec_key,
                        next_spec_rev,
                        sha,
                        merged_md,
                        now_ms,
                    ],
                )
                .map_err(|e| TxSyncErr::Storage(format!("upsert hidden spec '{spec_key}': {e}")))?;

                snapshot_files.push(SyncSnapshotFileEntry {
                    path: format!(".cowok-design/specs/{spec_key}.md"),
                    content: merged_md.clone(),
                    sha256: Some(sha),
                    size_bytes: Some(merged_md.len()),
                });
                final_spec_docs.insert(spec_key.clone(), merged_md);
            }

            // 3. Persist ONE atomic `SNAP-SYNC-*` row into `version_snapshots`
            let snap = create_sync_snapshot_in_tx(
                &tx,
                &CreateSyncSnapshotInput {
                    tenant_id: principal.tenant_id.clone(),
                    project_id: project_id.clone(),
                    label: format!(
                        "Project Sync ({} screen(s), {} spec(s))",
                        exec_res.refactored_screens_count,
                        exec_res.updated_spec_keys.len()
                    ),
                    description: format!(
                        "Selective sync from {}#{} (refactored={}, skipped_locked={}, local_only={})",
                        req.source_screen_id,
                        req.source_ff_id,
                        exec_res.refactored_elements_count,
                        exec_res.skipped_locked_count,
                        exec_res.local_only_count
                    ),
                    trigger: Some("project_sync".to_string()),
                    version_tag: Some(format!("sync-rev-{next_spec_rev}")),
                    parent_snapshot_id: None,
                    proposal_id: None,
                    files: snapshot_files,
                },
            )
            .map_err(|e| TxSyncErr::Storage(format!("create_sync_snapshot_in_tx: {e}")))?;

            // 4. Persist V43 ACTIVE design_exception_waivers for unchecked local-only items linked to `snap.id`
            let mut created_waiver_ids: Vec<String> = Vec::new();
            if exec_res.local_only_count > 0 {
                let waiver_id = format!("waiver-{}", Uuid::new_v4().simple());
                let patch_sha = compute_sha256_hex(
                    format!(
                        "{}:{}:{}:{}",
                        req.source_screen_id,
                        req.source_ff_id,
                        exec_res.local_only_count,
                        next_spec_rev
                    )
                    .as_bytes(),
                );
                let waiver_note = exec_input
                    .local_waiver_note
                    .clone()
                    .unwrap_or_else(|| "Kept local-only during Project Sync".to_string());
                let conflict_summary = format!(
                    "Local-only override on {}#{} ({} unchecked sync item(s))",
                    req.source_screen_id, req.source_ff_id, exec_res.local_only_count
                );
                // Supersede any identical active waiver for idempotency before inserting new active row
                tx.execute(
                    "UPDATE design_exception_waivers SET status = 'SUPERSEDED'
                     WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                       AND element_ff_id = ?4 AND patch_sha256 = ?5 AND status = 'ACTIVE'",
                    params![
                        principal.tenant_id,
                        project_id,
                        req.source_screen_id,
                        req.source_ff_id,
                        patch_sha,
                    ],
                )
                .map_err(|e| TxSyncErr::Storage(format!("supersede waiver: {e}")))?;
                tx.execute(
                    "INSERT INTO design_exception_waivers (
                        id, tenant_id, project_id, screen_id, element_ff_id,
                        exempted_rule_codes_json, conflict_summary, user_note,
                        patch_sha256, snapshot_id, status, created_by, created_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'ACTIVE', ?11, ?12)",
                    params![
                        waiver_id,
                        principal.tenant_id,
                        project_id,
                        req.source_screen_id,
                        req.source_ff_id,
                        "[\"R32\",\"R33\",\"R35\"]",
                        conflict_summary,
                        waiver_note,
                        patch_sha,
                        snap.id,
                        principal.user_id,
                        now_ms,
                    ],
                )
                .map_err(|e| TxSyncErr::Storage(format!("insert local sync waiver: {e}")))?;
                created_waiver_ids.push(waiver_id);
            }

            tx.commit()
                .map_err(|e| TxSyncErr::Storage(format!("commit tx: {e}")))?;
            Ok((snap.id, created_waiver_ids))
        })();

        let (snapshot_id, created_waiver_ids) = match tx_res {
            Ok(pair) => pair,
            Err(TxSyncErr::SpecConflict { expected, actual }) => {
                return json_err(
                    StatusCode::CONFLICT,
                    "SPEC_REVISION_CONFLICT",
                    format!(
                        "Concurrent spec revision conflict detected (expected {expected}, actual {actual})"
                    ),
                    Some("expectedSpecRevision"),
                    Some(serde_json::json!({
                        "expectedRevision": expected,
                        "actualRevision": actual
                    })),
                    request_id,
                );
            }
            Err(TxSyncErr::ScreenAstConflict {
                screen_id,
                expected,
                actual,
            }) => {
                return json_err(
                    StatusCode::CONFLICT,
                    "SPEC_REVISION_CONFLICT",
                    format!(
                        "Screen '{screen_id}' AST revision conflict detected (expected {expected}, actual {actual})"
                    ),
                    Some("screenAstRevisions"),
                    Some(serde_json::json!({
                        "screenId": screen_id,
                        "expectedRevision": expected,
                        "actualRevision": actual
                    })),
                    request_id,
                );
            }
            Err(TxSyncErr::Storage(e)) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    e,
                    None,
                    None,
                    request_id,
                );
            }
        };

        // Atomic temp-write/rename disk mirror AFTER SQLite commit succeeds (still under project_sync_mutex)
        mirror_specs_atomically_to_workspace(&workspace_root, &final_spec_docs);

        // Live Story 17.3 SpecConstraintCompiler hook: recompile V43 compiled_spec_constraints (R31..R36)
        let ws_for_compile = if !workspace_root.trim().is_empty() && workspace_root.trim() != "." {
            PathBuf::from(workspace_root.trim())
        } else {
            state.registry.pool().workspace_root().to_path_buf()
        };
        if let Err(e) = constraint_engine::spec_compiler::SpecConstraintCompiler::compile_from_specs(
            &mut conn,
            &ws_for_compile,
            &principal.tenant_id,
            &project_id,
            Vec::new(),
            now_ms,
        ) {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "SPEC_COMPILE_FAILED",
                format!("Failed recompiling spec constraints after project sync: {e}"),
                None,
                None,
                request_id,
            );
        }

        json_ok(
            ExecuteProjectSyncResponseData {
                snapshot_id,
                updated_spec_keys: exec_res.updated_spec_keys,
                refactored_screens_count: exec_res.refactored_screens_count,
                refactored_elements_count: exec_res.refactored_elements_count,
                skipped_locked_count: exec_res.skipped_locked_count,
                local_only_count: exec_res.local_only_count,
                created_waiver_ids,
            },
            request_id,
        )
    })
    .await;

    match sync_res {
        Ok(resp) => resp,
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("Project sync worker failed: {join_err}"),
            None,
            None,
            request_id_for_join,
        ),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileMotionHttpRequest {
    pub surface: String,
    #[serde(default)]
    pub reduced_motion: bool,
    #[serde(default = "default_compile_seed")]
    pub seed: u64,
    #[serde(default)]
    pub spring_preset: Option<SpringParams>,
    #[serde(default)]
    pub timeline_stages: Vec<MotionStageSpec>,
    #[serde(default)]
    pub element_overrides: Vec<ParametricFxOverride>,
}

fn default_compile_seed() -> u64 {
    7
}

pub async fn handle_post_compile_project_motion(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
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
    if body.len() > MAX_MATERIALS_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds maximum materials limit",
            None,
            None,
            request_id,
        );
    }
    let req: CompileMotionHttpRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::BAD_REQUEST,
                "INVALID_JSON",
                format!("Invalid JSON payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Storage unavailable: {e}"),
                None,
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

    let compiled = compile_motion_bundle(&MotionCompileRequest {
        project_id,
        surface: req.surface,
        reduced_motion: req.reduced_motion,
        seed: req.seed,
        spring_preset: req.spring_preset,
        timeline_stages: req.timeline_stages,
        element_overrides: req.element_overrides,
    });
    match compiled {
        Ok(data) => json_ok(data, request_id),
        Err(msg) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "MOTION_COMPILE_INVALID",
            msg,
            None,
            None,
            request_id,
        ),
    }
}

/// Mountable Axum sub-router for Story 17.2 Material Vault, Tabular Intake, Project Sync, and Story 17.4 Motion Compile routes.
pub fn materials_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/materials/catalog",
            get(handle_get_materials_catalog),
        )
        .route(
            "/api/v1/materials/project",
            post(handle_post_project_material),
        )
        .route(
            "/api/v1/materials/user-global",
            post(handle_post_user_global_material),
        )
        .route(
            "/api/v1/materials/tabular-intake",
            post(handle_post_tabular_intake),
        )
        .route(
            "/api/v1/projects/:id/specs/preview-sync",
            post(handle_post_preview_project_sync),
        )
        .route(
            "/api/v1/projects/:id/specs/execute-sync",
            post(handle_post_execute_project_sync),
        )
        .route(
            "/api/v1/projects/:id/motion/compile",
            post(handle_post_compile_project_motion),
        )
}

/// Alias matching sibling `build_*_router()` convention.
pub fn build_materials_router() -> Router<DaemonAppState> {
    materials_router()
}
