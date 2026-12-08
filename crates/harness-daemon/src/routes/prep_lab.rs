// @story 17.5
// @implements AC-01, AC-04, AC-05 (Asset & FX Prep Lab Persistence + Bidirectional media-manifest.json Sync + O_NOFOLLOW)
//! Mountable Axum router exposing Story 17.5 Prep Lab asset endpoints:
//! - `GET  /api/v1/projects/:id/prep-lab/assets`
//! - `POST /api/v1/projects/:id/prep-lab/assets`

use std::ffi::OsStr;
use std::path::Path;

use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Extension, Path as AxumPath, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use base64::Engine as _;
use chrono::Utc;
use html_forge::visual_qc::sanitize_svg_strict_xml;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::fs_jail;
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};

pub const MAX_PREP_LAB_ASSET_BYTES: usize = 8 * 1024 * 1024;
const MAX_PREP_LAB_BODY_BYTES: usize = 12 * 1024 * 1024;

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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocalAnchorDto {
    pub x: f64,
    pub y: f64,
    pub radius: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepLabAssetDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capsule_id: Option<String>,
    pub prep_mode: String,
    pub producer_kind: String,
    pub source_sha256: String,
    pub output_sha256: String,
    pub output_relative_path: String,
    pub mime_type: String,
    pub width_px: i64,
    pub height_px: i64,
    pub byte_size: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focal_anchor: Option<FocalAnchorDto>,
    pub params_json: serde_json::Value,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertPrepLabAssetRequest {
    #[serde(default)]
    pub capsule_id: Option<String>,
    #[serde(default)]
    pub slot_id: Option<String>,
    pub prep_mode: String,
    #[serde(default = "default_producer_kind")]
    pub producer_kind: String,
    #[serde(default)]
    pub source_sha256: Option<String>,
    pub content_base64: String,
    pub width_px: i64,
    pub height_px: i64,
    #[serde(default)]
    pub focal_anchor: Option<FocalAnchorDto>,
    #[serde(default)]
    pub params_json: Option<serde_json::Value>,
    #[serde(default)]
    pub media_kind: Option<String>,
    #[serde(default)]
    pub media_provenance: Option<String>,
}

fn default_producer_kind() -> String {
    "builtin_prep_lab".to_string()
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPrepLabAssetsQuery {
    #[serde(default)]
    pub prep_mode: Option<String>,
    #[serde(default)]
    pub capsule_id: Option<String>,
    #[serde(default)]
    pub producer_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertPrepLabAssetResponseData {
    pub asset: PrepLabAssetDto,
    pub media_manifest_path: String,
    pub manifest_synced: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPrepLabAssetsResponseData {
    pub project_id: String,
    pub assets: Vec<PrepLabAssetDto>,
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
                "Arbitrary bearer tokens are not permitted on prep-lab endpoints",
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
) -> Result<std::path::PathBuf, Response> {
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
                request_id.to_string(),
            )
        })?;
    let Some((owner_tenant, ws_root)) = found else {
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
    Ok(std::path::PathBuf::from(ws_root))
}

pub fn is_valid_prep_mode_slug(raw: &str) -> bool {
    let trimmed = raw.trim();
    let len = trimmed.len();
    (2..=48).contains(&len)
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

pub fn is_valid_producer_kind(raw: &str) -> bool {
    matches!(
        raw.trim(),
        "builtin_prep_lab" | "de_prep_media_cli" | "agent_custom_script" | "user_upload"
    )
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn validate_prep_asset_bytes(
    prep_mode: &str,
    raw: &[u8],
) -> Result<(&'static str, &'static str, Vec<u8>), String> {
    if raw.is_empty() {
        return Err("Asset payload cannot be empty".to_string());
    }
    if raw.len() > MAX_PREP_LAB_ASSET_BYTES {
        return Err(format!(
            "Asset payload ({} bytes) exceeds {} byte limit",
            raw.len(),
            MAX_PREP_LAB_ASSET_BYTES
        ));
    }
    if raw.len() >= 8 && raw[..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
        return Ok(("image/png", "png", raw.to_vec()));
    }
    if raw.len() >= 3 && raw[..3] == [0xff, 0xd8, 0xff] {
        return Ok(("image/jpeg", "jpg", raw.to_vec()));
    }
    if raw.len() >= 12 && &raw[..4] == b"RIFF" && &raw[8..12] == b"WEBP" {
        return Ok(("image/webp", "webp", raw.to_vec()));
    }
    if raw.len() >= 12
        && &raw[4..8] == b"ftyp"
        && (&raw[8..12] == b"avif" || &raw[8..12] == b"avis")
    {
        return Ok(("image/avif", "avif", raw.to_vec()));
    }
    if let Ok(as_utf8) = std::str::from_utf8(raw) {
        let trimmed = as_utf8.trim_start_matches('\u{feff}').trim_start();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("<svg")
            || ((lower.starts_with("<?xml") || lower.starts_with("<!--")) && lower.contains("<svg"))
        {
            let sanitized = sanitize_svg_strict_xml(trimmed)?;
            return Ok(("image/svg+xml", "svg", sanitized));
        }
        if prep_mode == "ascii" {
            if serde_json::from_str::<serde_json::Value>(trimmed).is_ok() {
                return Ok(("application/json", "json", raw.to_vec()));
            }
            return Ok(("text/plain; charset=utf-8", "txt", raw.to_vec()));
        }
    }
    Err("Unsupported or spoofed asset magic bytes; expected PNG, JPEG, WebP, AVIF, SVG, or ASCII JSON/TXT".to_string())
}

fn write_prep_asset_nofollow(
    project_root: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<String, String> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
    {
        return Err("Unsafe prep asset filename rejected".to_string());
    }
    let root_fd = fs_jail::open_dir_abs_nofollow(project_root).map_err(|e| e.to_string())?;
    let cowok_fd = fs_jail::ensure_child_dir_fd(&root_fd, OsStr::new(".cowok-design"), 0o700)
        .map_err(|e| e.to_string())?;
    let assets_fd = fs_jail::ensure_child_dir_fd(&cowok_fd, OsStr::new("assets"), 0o700)
        .map_err(|e| e.to_string())?;
    let prep_fd = fs_jail::ensure_child_dir_fd(&assets_fd, OsStr::new("prep-lab"), 0o700)
        .map_err(|e| e.to_string())?;

    let target_abs = project_root
        .join(".cowok-design")
        .join("assets")
        .join("prep-lab")
        .join(file_name);
    if let Ok(meta) = std::fs::symlink_metadata(&target_abs) {
        if meta.file_type().is_symlink() {
            return Err(format!("Symlink target rejected: {}", target_abs.display()));
        }
    }
    fs_jail::write_file_in_dir_fd(&prep_fd, OsStr::new(file_name), bytes, 0o600)
        .map_err(|e| e.to_string())?;
    Ok(format!(".cowok-design/assets/prep-lab/{file_name}"))
}

fn read_prep_asset_nofollow(
    project_root: &Path,
    relative_path: &str,
) -> Result<Vec<u8>, (StatusCode, &'static str, String)> {
    const PREFIX: &str = ".cowok-design/assets/prep-lab/";
    let trimmed = relative_path.trim();
    let Some(file_name) = trimmed.strip_prefix(PREFIX) else {
        return Err((
            StatusCode::BAD_REQUEST,
            "PATH_JAIL_REJECTED",
            "Asset path escaped .cowok-design/assets/prep-lab prefix".to_string(),
        ));
    };
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "PATH_JAIL_REJECTED",
            "Unsafe prep asset filename rejected".to_string(),
        ));
    }
    let abs_path = project_root
        .join(".cowok-design")
        .join("assets")
        .join("prep-lab")
        .join(file_name);
    if let Ok(meta) = std::fs::symlink_metadata(&abs_path) {
        if meta.file_type().is_symlink() {
            return Err((
                StatusCode::BAD_REQUEST,
                "PATH_JAIL_REJECTED",
                format!("Symlink asset target rejected: {}", abs_path.display()),
            ));
        }
    }
    let root_fd = fs_jail::open_dir_abs_nofollow(project_root)
        .map_err(|e| (StatusCode::BAD_REQUEST, "PATH_JAIL_REJECTED", e.to_string()))?;
    let cowok_fd = fs_jail::open_child_dir_fd_nofollow(&root_fd, OsStr::new(".cowok-design"))
        .map_err(|e| (StatusCode::BAD_REQUEST, "PATH_JAIL_REJECTED", e.to_string()))?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "ASSET_NOT_FOUND",
                ".cowok-design not found".to_string(),
            )
        })?;
    let assets_fd = fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("assets"))
        .map_err(|e| (StatusCode::BAD_REQUEST, "PATH_JAIL_REJECTED", e.to_string()))?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "ASSET_NOT_FOUND",
                "assets dir not found".to_string(),
            )
        })?;
    let prep_fd = fs_jail::open_child_dir_fd_nofollow(&assets_fd, OsStr::new("prep-lab"))
        .map_err(|e| (StatusCode::BAD_REQUEST, "PATH_JAIL_REJECTED", e.to_string()))?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "ASSET_NOT_FOUND",
                "prep-lab dir not found".to_string(),
            )
        })?;
    fs_jail::read_file_in_dir_fd(&prep_fd, OsStr::new(file_name), MAX_PREP_LAB_ASSET_BYTES).map_err(
        |e| {
            let msg = e.to_string();
            if msg.contains("symlink") || msg.contains("BOUNDARY") {
                (StatusCode::BAD_REQUEST, "PATH_JAIL_REJECTED", msg)
            } else if msg.contains("No such file") || msg.contains("os error 2") {
                (StatusCode::NOT_FOUND, "ASSET_NOT_FOUND", msg)
            } else {
                (StatusCode::INTERNAL_SERVER_ERROR, "STORAGE_ERROR", msg)
            }
        },
    )
}

fn map_sqlite_tx_error(err: &rusqlite::Error, context: &str, request_id: String) -> Response {
    if let rusqlite::Error::SqliteFailure(sqlite_err, detail) = err {
        if matches!(
            sqlite_err.code,
            rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
        ) {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("{context}: SQLite busy/locked ({err})"),
                None,
                request_id,
            );
        }
        if sqlite_err.code == rusqlite::ErrorCode::ConstraintViolation {
            let is_fk = sqlite_err.extended_code == 787
                || detail
                    .as_deref()
                    .is_some_and(|d| d.to_ascii_lowercase().contains("foreign key"));
            if is_fk {
                return json_err(
                    StatusCode::NOT_FOUND,
                    "CAPSULE_NOT_FOUND",
                    format!("{context}: referenced foreign key not found ({err})"),
                    Some("capsuleId"),
                    request_id,
                );
            }
            return json_err(
                StatusCode::CONFLICT,
                "ASSET_CONFLICT",
                format!("{context}: unique constraint conflict ({err})"),
                None,
                request_id,
            );
        }
    }
    json_err(
        StatusCode::INTERNAL_SERVER_ERROR,
        "STORAGE_ERROR",
        format!("{context}: {err}"),
        None,
        request_id,
    )
}

/// Bidirectionally synchronizes a Prep Lab asset entry (including `focalAnchor` and `producerKind`)
/// into `.cowok-design/media-manifest.json` using `O_NOFOLLOW` descriptor reads and atomic writes.
pub fn sync_media_manifest_entry(
    project_root: &Path,
    project_id: &str,
    slot_id: &str,
    media_kind: &str,
    media_provenance: &str,
    asset: &PrepLabAssetDto,
) -> Result<String, String> {
    let root_fd = fs_jail::open_dir_abs_nofollow(project_root).map_err(|e| e.to_string())?;
    let cowok_fd = fs_jail::ensure_child_dir_fd(&root_fd, OsStr::new(".cowok-design"), 0o700)
        .map_err(|e| e.to_string())?;
    let mut manifest = match fs_jail::read_file_in_dir_fd(
        &cowok_fd,
        OsStr::new("media-manifest.json"),
        4 * 1024 * 1024,
    ) {
        Ok(bytes) => {
            let raw = std::str::from_utf8(&bytes)
                .map_err(|e| format!("Invalid UTF-8 in media-manifest.json: {e}"))?;
            serde_json::from_str::<serde_json::Value>(raw)
                .map_err(|e| format!("Corrupt JSON in media-manifest.json: {e}"))?
        }
        Err(err) => {
            let msg = err.to_string();
            if msg.contains("No such file")
                || msg.contains("os error 2")
                || msg.contains("NOT_FOUND")
            {
                serde_json::json!({
                    "schemaVersion": "1.0",
                    "project": project_id,
                })
            } else {
                return Err(format!("Failed reading media-manifest.json safely: {msg}"));
            }
        }
    };

    if !manifest.is_object() {
        return Err("Existing media-manifest.json root must be a JSON object".into());
    }
    if manifest.get("schemaVersion").is_none() {
        manifest["schemaVersion"] = serde_json::json!("1.0");
    }
    if manifest.get("project").is_none() {
        manifest["project"] = serde_json::json!(project_id);
    }
    manifest["generatedAt"] = serde_json::json!(Utc::now().to_rfc3339());

    let anchor_val = asset
        .focal_anchor
        .as_ref()
        .map(|a| serde_json::json!({ "x": a.x, "y": a.y, "radius": a.radius }))
        .unwrap_or_else(|| serde_json::json!({ "x": 0.5, "y": 0.5, "radius": 0.25 }));

    let format_ext = asset
        .output_relative_path
        .rsplit('.')
        .next()
        .unwrap_or("png")
        .to_ascii_lowercase();

    let slot_entry = serde_json::json!({
        "slotId": slot_id,
        "kind": media_kind,
        "provenance": media_provenance,
        "assetPath": asset.output_relative_path,
        "width": asset.width_px,
        "height": asset.height_px,
        "format": format_ext,
        "focalAnchor": anchor_val,
        "prepMode": asset.prep_mode,
        "producerKind": asset.producer_kind,
        "outputSha256": asset.output_sha256,
        "updatedAt": asset.updated_at,
    });

    let mut slots = manifest
        .get("slots")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if let Some(existing) = slots
        .iter_mut()
        .find(|s| s.get("slotId").and_then(|v| v.as_str()) == Some(slot_id))
    {
        *existing = slot_entry;
    } else {
        slots.push(slot_entry);
    }
    manifest["slots"] = serde_json::Value::Array(slots);

    let serialized = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())? + "\n";
    fs_jail::write_file_in_dir_fd(
        &cowok_fd,
        OsStr::new("media-manifest.json"),
        serialized.as_bytes(),
        0o600,
    )
    .map_err(|e| e.to_string())?;
    Ok(".cowok-design/media-manifest.json".to_string())
}

fn resolve_ws_root(state: &DaemonAppState, raw_ws: &Path) -> std::path::PathBuf {
    let s = raw_ws.to_string_lossy();
    if s.trim().is_empty() || s.trim() == "." {
        state.registry.pool().workspace_root().to_path_buf()
    } else {
        raw_ws.to_path_buf()
    }
}

pub async fn handle_upsert_prep_lab_asset(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Json(req): Json<UpsertPrepLabAssetRequest>,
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
    let prep_mode = req.prep_mode.trim().to_ascii_lowercase();
    if !is_valid_prep_mode_slug(&prep_mode) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PREP_MODE",
            "prepMode must match ^[a-z0-9_-]{2,48}$",
            Some("prepMode"),
            request_id,
        );
    }
    let producer_kind = req.producer_kind.trim().to_string();
    if !is_valid_producer_kind(&producer_kind) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PRODUCER_KIND",
            "Unsupported producerKind",
            Some("producerKind"),
            request_id,
        );
    }
    if req.width_px <= 0 || req.height_px <= 0 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_DIMENSIONS",
            "widthPx and heightPx must be positive",
            Some("widthPx"),
            request_id,
        );
    }
    if let Some(ref a) = req.focal_anchor {
        if !(0.0..=1.0).contains(&a.x)
            || !(0.0..=1.0).contains(&a.y)
            || !(0.05..=1.0).contains(&a.radius)
        {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_FOCAL_ANCHOR",
                "focalAnchor x/y must be 0..=1 and radius 0.05..=1",
                Some("focalAnchor"),
                request_id,
            );
        }
    }

    let raw_bytes =
        match base64::engine::general_purpose::STANDARD.decode(req.content_base64.trim()) {
            Ok(b) => b,
            Err(_) => {
                return json_err(
                    StatusCode::BAD_REQUEST,
                    "INVALID_BASE64",
                    "contentBase64 must be valid standard base64",
                    Some("contentBase64"),
                    request_id,
                );
            }
        };
    let (mime_type, ext, safe_bytes) = match validate_prep_asset_bytes(&prep_mode, &raw_bytes) {
        Ok(v) => v,
        Err(msg) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "UNSUPPORTED_MEDIA_BYTES",
                msg,
                Some("contentBase64"),
                request_id,
            );
        }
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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);

    let normalized_capsule_id: Option<String> = req
        .capsule_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(cid) = normalized_capsule_id.as_deref() {
        let cap_exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM deliverable_capsules WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
                params![cid, principal.tenant_id, project_id.trim()],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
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

    let media_kind = req
        .media_kind
        .as_deref()
        .map(str::trim)
        .unwrap_or("optical-layers");
    if !matches!(
        media_kind,
        "photorealistic-human"
            | "product-studio"
            | "optical-layers"
            | "abstract-shader"
            | "ui-mockup"
    ) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_MEDIA_KIND",
            "Unsupported mediaKind",
            Some("mediaKind"),
            request_id,
        );
    }
    let default_prov = if producer_kind == "user_upload" {
        "user-supplied"
    } else {
        "procedural-code"
    };
    let media_provenance = req
        .media_provenance
        .as_deref()
        .map(str::trim)
        .unwrap_or(default_prov);
    if !matches!(
        media_provenance,
        "user-supplied" | "ai-generated" | "procedural-code" | "shader-realtime"
    ) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_MEDIA_PROVENANCE",
            "Unsupported mediaProvenance",
            Some("mediaProvenance"),
            request_id,
        );
    }
    if media_kind == "photorealistic-human"
        && matches!(media_provenance, "procedural-code" | "shader-realtime")
    {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "PHOTOREALISM_BOUNDARY_VIOLATION",
            "photorealistic-human slots cannot use procedural-code or shader-realtime provenance",
            Some("mediaProvenance"),
            request_id,
        );
    }

    let output_sha256 = sha256_hex(&safe_bytes);
    let source_sha256 = req
        .source_sha256
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| output_sha256.clone());

    let file_name = format!("{output_sha256}.{ext}");
    let output_relative_path = format!(".cowok-design/assets/prep-lab/{file_name}");
    let blob_target_abs = ws_root
        .join(".cowok-design")
        .join("assets")
        .join("prep-lab")
        .join(&file_name);
    let blob_existed_before = blob_target_abs.exists();

    let now_iso = Utc::now().to_rfc3339();
    let asset_id = Uuid::new_v4().to_string();
    let focal_json_str = req
        .focal_anchor
        .as_ref()
        .and_then(|a| serde_json::to_string(a).ok());
    let params_val = match req.params_json {
        Some(v) if v.is_object() => v,
        Some(_) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_PARAMS_JSON",
                "paramsJson must be a JSON object",
                Some("paramsJson"),
                request_id,
            );
        }
        None => serde_json::Value::Object(Default::default()),
    };
    let params_str = serde_json::to_string(&params_val).unwrap_or_else(|_| "{}".to_string());
    let byte_size = safe_bytes.len() as i64;

    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(tx) => tx,
        Err(e) => return map_sqlite_tx_error(&e, "Transaction start failed", request_id),
    };

    let existing_idempotent: Option<(String, String)> = match tx
        .query_row(
            "SELECT id, created_at
             FROM prep_lab_assets
             WHERE tenant_id = ?1
               AND project_id = ?2
               AND prep_mode = ?3
               AND producer_kind = ?4
               AND output_sha256 = ?5
               AND COALESCE(capsule_id, '') = COALESCE(?6, '')
             LIMIT 1",
            params![
                principal.tenant_id,
                project_id.trim(),
                prep_mode,
                producer_kind,
                output_sha256,
                normalized_capsule_id,
            ],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    {
        Ok(row) => row,
        Err(e) => return map_sqlite_tx_error(&e, "Idempotency lookup failed", request_id),
    };

    let (resolved_asset_id, resolved_created_at) =
        if let Some((existing_id, existing_created_at)) = existing_idempotent {
            if let Err(e) = tx.execute(
                "UPDATE prep_lab_assets
             SET focal_anchor_json = ?1, params_json = ?2, updated_at = ?3
             WHERE id = ?4 AND tenant_id = ?5",
                params![
                    focal_json_str,
                    params_str,
                    now_iso,
                    existing_id,
                    principal.tenant_id,
                ],
            ) {
                return map_sqlite_tx_error(
                    &e,
                    "Failed updating existing prep_lab_assets row",
                    request_id,
                );
            }
            (existing_id, existing_created_at)
        } else {
            if let Err(e) = tx.execute(
                "INSERT INTO prep_lab_assets (
                id, tenant_id, project_id, capsule_id, prep_mode, producer_kind,
                source_sha256, output_sha256, output_relative_path, mime_type,
                width_px, height_px, byte_size, focal_anchor_json, params_json,
                created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params![
                    asset_id,
                    principal.tenant_id,
                    project_id.trim(),
                    normalized_capsule_id,
                    prep_mode,
                    producer_kind,
                    source_sha256,
                    output_sha256,
                    output_relative_path,
                    mime_type,
                    req.width_px,
                    req.height_px,
                    byte_size,
                    focal_json_str,
                    params_str,
                    now_iso,
                    now_iso,
                ],
            ) {
                return map_sqlite_tx_error(&e, "Failed inserting prep_lab_assets", request_id);
            }
            (asset_id, now_iso.clone())
        };

    let asset = PrepLabAssetDto {
        id: resolved_asset_id,
        tenant_id: principal.tenant_id,
        project_id: project_id.trim().to_string(),
        capsule_id: normalized_capsule_id,
        prep_mode: prep_mode.clone(),
        producer_kind: producer_kind.clone(),
        source_sha256,
        output_sha256,
        output_relative_path,
        mime_type: mime_type.to_string(),
        width_px: req.width_px,
        height_px: req.height_px,
        byte_size,
        focal_anchor: req.focal_anchor,
        params_json: params_val,
        created_at: resolved_created_at,
        updated_at: now_iso,
    };

    if let Err(msg) = write_prep_asset_nofollow(&ws_root, &file_name, &safe_bytes) {
        let _ = tx.rollback();
        return json_err(
            StatusCode::BAD_REQUEST,
            "PATH_JAIL_REJECTED",
            msg,
            None,
            request_id,
        );
    }

    let slot_id = req
        .slot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(asset.prep_mode.as_str());

    let media_manifest_path = match sync_media_manifest_entry(
        &ws_root,
        &asset.project_id,
        slot_id,
        media_kind,
        media_provenance,
        &asset,
    ) {
        Ok(p) => p,
        Err(msg) => {
            let _ = tx.rollback();
            if !blob_existed_before {
                let _ = std::fs::remove_file(&blob_target_abs);
            }
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "MANIFEST_SYNC_FAILED",
                msg,
                None,
                request_id,
            );
        }
    };

    if let Err(e) = tx.commit() {
        if !blob_existed_before {
            let _ = std::fs::remove_file(&blob_target_abs);
        }
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing prep_lab_assets: {e}"),
            None,
            request_id,
        );
    }

    json_ok(
        UpsertPrepLabAssetResponseData {
            asset,
            media_manifest_path,
            manifest_synced: true,
        },
        request_id,
    )
}

pub async fn handle_list_prep_lab_assets(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    Query(query): Query<ListPrepLabAssetsQuery>,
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
        "SELECT id, tenant_id, project_id, capsule_id, prep_mode, producer_kind,
                source_sha256, output_sha256, output_relative_path, mime_type,
                width_px, height_px, byte_size, focal_anchor_json, params_json,
                created_at, updated_at
         FROM prep_lab_assets
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY updated_at DESC",
    ) {
        Ok(s) => s,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed preparing prep_lab_assets query: {e}"),
                None,
                request_id,
            );
        }
    };

    let rows = match stmt.query_map(params![principal.tenant_id, project_id.trim()], |r| {
        let focal_raw: Option<String> = r.get(13)?;
        let params_raw: String = r.get(14)?;
        Ok(PrepLabAssetDto {
            id: r.get(0)?,
            tenant_id: r.get(1)?,
            project_id: r.get(2)?,
            capsule_id: r.get(3)?,
            prep_mode: r.get(4)?,
            producer_kind: r.get(5)?,
            source_sha256: r.get(6)?,
            output_sha256: r.get(7)?,
            output_relative_path: r.get(8)?,
            mime_type: r.get(9)?,
            width_px: r.get(10)?,
            height_px: r.get(11)?,
            byte_size: r.get(12)?,
            focal_anchor: focal_raw.and_then(|s| serde_json::from_str(&s).ok()),
            params_json: serde_json::from_str::<serde_json::Value>(&params_raw)
                .ok()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| serde_json::json!({})),
            created_at: r.get(15)?,
            updated_at: r.get(16)?,
        })
    }) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying prep_lab_assets: {e}"),
                None,
                request_id,
            );
        }
    };

    let decoded_rows: Result<Vec<PrepLabAssetDto>, rusqlite::Error> = rows.collect();
    let all_assets = match decoded_rows {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed decoding prep_lab_assets rows: {e}"),
                None,
                request_id,
            );
        }
    };
    let assets: Vec<PrepLabAssetDto> = all_assets
        .into_iter()
        .filter(|a| {
            query
                .prep_mode
                .as_deref()
                .is_none_or(|m| a.prep_mode == m.trim())
                && query
                    .capsule_id
                    .as_deref()
                    .is_none_or(|c| a.capsule_id.as_deref() == Some(c.trim()))
                && query
                    .producer_kind
                    .as_deref()
                    .is_none_or(|k| a.producer_kind == k.trim())
        })
        .collect();
    let total_count = assets.len();

    json_ok(
        ListPrepLabAssetsResponseData {
            project_id: project_id.trim().to_string(),
            assets,
            total_count,
        },
        request_id,
    )
}

pub async fn handle_get_prep_lab_asset_content(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, asset_id)): AxumPath<(String, String)>,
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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);

    let row: Option<(String, String)> = match conn
        .query_row(
            "SELECT output_relative_path, mime_type
             FROM prep_lab_assets
             WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![asset_id.trim(), principal.tenant_id, project_id.trim()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    {
        Ok(r) => r,
        Err(e) => return map_sqlite_tx_error(&e, "Failed querying asset content path", request_id),
    };

    let Some((rel_path, mime_type)) = row else {
        return json_err(
            StatusCode::NOT_FOUND,
            "ASSET_NOT_FOUND",
            "Prep Lab asset not found in tenant/project scope",
            Some("assetId"),
            request_id,
        );
    };

    let bytes = match read_prep_asset_nofollow(&ws_root, &rel_path) {
        Ok(b) => b,
        Err((status, code, msg)) => {
            return json_err(status, code, msg, Some("assetId"), request_id)
        }
    };

    let content_type = HeaderValue::from_str(mime_type.trim())
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, content_type);
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    resp
}

pub fn prep_lab_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/projects/:id/prep-lab/assets",
            get(handle_list_prep_lab_assets).post(handle_upsert_prep_lab_asset),
        )
        .route(
            "/api/v1/projects/:id/prep-lab/assets/:asset_id/content",
            get(handle_get_prep_lab_asset_content),
        )
        .layer(DefaultBodyLimit::max(MAX_PREP_LAB_BODY_BYTES))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn validates_open_prep_mode_and_syncs_media_manifest_safely() {
        assert!(is_valid_prep_mode_slug("normal_map_procedural"));
        assert!(is_valid_prep_mode_slug("media_focal_crop"));
        assert!(!is_valid_prep_mode_slug("../escape"));
        assert!(!is_valid_prep_mode_slug("UPPER"));

        let png_bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        let (mime, ext, _) = validate_prep_asset_bytes("cutout", &png_bytes).expect("png passes");
        assert_eq!((mime, ext), ("image/png", "png"));

        let dir = tempdir().expect("tempdir");
        let rel = write_prep_asset_nofollow(dir.path(), "test.png", &png_bytes).expect("write ok");
        assert_eq!(rel, ".cowok-design/assets/prep-lab/test.png");

        let dto = PrepLabAssetDto {
            id: "a1".to_string(),
            tenant_id: "local-default".to_string(),
            project_id: "proj-1".to_string(),
            capsule_id: None,
            prep_mode: "normal_map_procedural".to_string(),
            producer_kind: "agent_custom_script".to_string(),
            source_sha256: "abc".to_string(),
            output_sha256: "def".to_string(),
            output_relative_path: rel,
            mime_type: "image/png".to_string(),
            width_px: 256,
            height_px: 256,
            byte_size: png_bytes.len() as i64,
            focal_anchor: Some(FocalAnchorDto {
                x: 0.42,
                y: 0.35,
                radius: 0.30,
            }),
            params_json: serde_json::json!({"strength": 0.8}),
            created_at: "2026-12-08T00:00:00Z".to_string(),
            updated_at: "2026-12-08T00:00:00Z".to_string(),
        };
        let manifest_rel = sync_media_manifest_entry(
            dir.path(),
            "proj-1",
            "hero-normal",
            "optical-layers",
            "procedural-code",
            &dto,
        )
        .expect("manifest sync succeeds");
        assert_eq!(manifest_rel, ".cowok-design/media-manifest.json");
        let raw_manifest =
            std::fs::read_to_string(dir.path().join(".cowok-design/media-manifest.json"))
                .expect("read manifest");
        assert!(raw_manifest.contains("\"producerKind\": \"agent_custom_script\""));
        assert!(raw_manifest.contains("\"x\": 0.42"));

        let round_trip =
            read_prep_asset_nofollow(dir.path(), ".cowok-design/assets/prep-lab/test.png")
                .expect("safe read succeeds");
        assert_eq!(round_trip, png_bytes);
        assert!(read_prep_asset_nofollow(dir.path(), "../escape.png").is_err());

        #[cfg(unix)]
        {
            let link_path = dir.path().join(".cowok-design/assets/prep-lab/sym.png");
            std::os::unix::fs::symlink(
                dir.path().join(".cowok-design/media-manifest.json"),
                &link_path,
            )
            .expect("symlink created");
            let sym_res =
                read_prep_asset_nofollow(dir.path(), ".cowok-design/assets/prep-lab/sym.png");
            assert!(sym_res.is_err());
        }

        let fk_err = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ErrorCode::ConstraintViolation,
                extended_code: 787,
            },
            Some("FOREIGN KEY constraint failed".to_string()),
        );
        assert_eq!(
            map_sqlite_tx_error(&fk_err, "ctx", "r1".to_string()).status(),
            StatusCode::NOT_FOUND
        );
        let uniq_err = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ErrorCode::ConstraintViolation,
                extended_code: 2067,
            },
            Some("UNIQUE constraint failed".to_string()),
        );
        assert_eq!(
            map_sqlite_tx_error(&uniq_err, "ctx", "r2".to_string()).status(),
            StatusCode::CONFLICT
        );
        let busy_err = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ErrorCode::DatabaseBusy,
                extended_code: 5,
            },
            None,
        );
        assert_eq!(
            map_sqlite_tx_error(&busy_err, "ctx", "r3".to_string()).status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }
}
