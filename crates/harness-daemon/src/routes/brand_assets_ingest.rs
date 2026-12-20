// @story 17.3
// @implements AC-02, AC-03, AC-04 (Binary Brand Guideline Ingest with O_NOFOLLOW + Magic Bytes + SVG mXSS Sanitizer + SHA-256, SpecConstraintCompiler Route & Design Exception Waivers)
use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

use axum::{
    body::Bytes,
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::Engine as _;
use chrono::Utc;
use constraint_engine::spec_compiler::{
    compute_active_waivers_sha256, ActiveDesignWaiver, CompiledProjectSpecContract,
    CompiledRuleEntry, DeclaredDisplayMode, SpecConstraintCompiler,
};
use domain::{CanonicalSpecKey, HarnessError, ProvenanceStatus};
use html_forge::brand_studio::is_valid_theme_mode_id;
use html_forge::visual_qc::{is_layer1_non_waivable_rule, sanitize_svg_strict_xml};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::fs_jail;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::DaemonAppState;
use crate::daemon_auth::{is_valid_superadmin_bearer, LegacyAuthKind, VerifiedLegacyIngress};

pub const MAX_BRAND_ASSET_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_WAIVER_BODY_BYTES: usize = 256 * 1024;
pub const MINIMAL_REQUIRED_BRAND_SLOTS: [&str; 2] = ["logo-primary", "favicon"];

pub const V43_FALLBACK_DDL: &str = include_str!(
    "../../../spec-registry/migrations/V43__story_17_3_brand_asset_matrix_and_compiled_spec_rules.sql"
);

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBrandAssetDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub asset_slot: String,
    pub display_mode_id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub sha256_hex: String,
    pub provenance_status: String,
    pub constraints_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredModeDetailDto {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surface_role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contrast_floor: Option<u32>,
}

fn humanize_mode_id_label(mode_id: &str) -> String {
    mode_id
        .split('-')
        .filter(|s| !s.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingAssetPromptDto {
    pub display_mode_id: String,
    pub asset_slot: String,
    pub reason: String,
    pub suggested_question: String,
    pub prompt: String,
    pub recommended_formats: Vec<String>,
    pub required: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrandAssetIngestResponseData {
    pub asset: ProjectBrandAssetDto,
    pub declared_modes: Vec<String>,
    pub declared_mode_details: Vec<DeclaredModeDetailDto>,
    pub asset_matrix: Vec<ProjectBrandAssetDto>,
    pub missing_asset_prompts: Vec<MissingAssetPromptDto>,
    pub synced_specs: Vec<String>,
    pub synced_spec_keys: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrandAssetJsonIngestRequest {
    pub asset_slot: String,
    pub display_mode_id: String,
    pub filename: String,
    pub content_base64: String,
    #[serde(default, alias = "declared_modes", alias = "declaredModesJson")]
    pub declared_modes: Vec<String>,
    #[serde(default = "default_confirmed_status")]
    pub provenance_status: String,
    #[serde(default = "default_clearspace_px")]
    pub min_clearspace_px: u32,
    #[serde(default = "default_min_width_px")]
    pub min_width_px: u32,
    #[serde(default, alias = "forceOverwrite")]
    pub force: bool,
}

fn default_confirmed_status() -> String {
    "CONFIRMED".to_string()
}

fn default_clearspace_px() -> u32 {
    8
}

fn default_min_width_px() -> u32 {
    24
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum DeclaredModeInput {
    Slug(String),
    Detailed(DeclaredDisplayMode),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompileFromSpecRequest {
    pub project_id: String,
    #[serde(default)]
    pub declared_modes: Option<Vec<DeclaredModeInput>>,
    #[serde(default)]
    pub force_recompile: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileFromSpecResponseData {
    pub project_id: String,
    pub compiled_rules: Vec<CompiledRuleEntry>,
    pub compiled_at: i64,
    pub contract: CompiledProjectSpecContract,
    pub constraints_json: String,
    pub active_waivers_sha256: String,
    pub declared_modes: Vec<String>,
    pub declared_mode_details: Vec<DeclaredModeDetailDto>,
    pub rules_compiled_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateDesignWaiverRequest {
    pub screen_id: String,
    pub element_ff_id: String,
    pub exempted_rule_codes: Vec<String>,
    pub conflict_summary: String,
    #[serde(default)]
    pub user_note: String,
    pub patch_sha256: String,
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default = "default_human_actor")]
    pub created_by: String,
}

fn default_human_actor() -> String {
    "human".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignExceptionWaiverDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub screen_id: String,
    pub element_ff_id: String,
    pub exempted_rule_codes: Vec<String>,
    pub conflict_summary: String,
    pub user_note: String,
    pub patch_sha256: String,
    pub snapshot_id: Option<String>,
    pub status: String,
    pub created_by: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDesignWaiverResponseData {
    pub waiver: DesignExceptionWaiverDto,
    pub active_waivers_sha256: String,
    pub synced_spec_key: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListWaiversQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub screen_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDesignWaiversResponseData {
    pub project_id: String,
    pub waivers: Vec<DesignExceptionWaiverDto>,
    pub active_waivers_sha256: String,
    pub total_count: usize,
}

pub fn ensure_v43_tables(conn: &rusqlite::Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(V43_FALLBACK_DDL)
}

pub(crate) fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

pub(crate) fn err_resp(
    status: StatusCode,
    code: &str,
    message: &str,
    field: Option<&str>,
    details: Option<serde_json::Value>,
    request_id: String,
) -> Response {
    (
        status,
        Json(ApiErrorBody {
            error: ApiErrorDetail {
                code: code.to_string(),
                message: message.to_string(),
                field: field.map(str::to_string),
                request_id,
                details,
            },
        }),
    )
        .into_response()
}

pub(crate) fn ok_resp<T: Serialize>(status: StatusCode, data: T, request_id: String) -> Response {
    (
        status,
        Json(ApiSuccessEnvelope {
            ok: true,
            data,
            request_id,
        }),
    )
        .into_response()
}

pub(crate) fn require_caller<'a>(
    caller: Option<&'a VerifiedLegacyIngress>,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<&'a VerifiedLegacyIngress, Response> {
    let verified = caller.ok_or_else(|| {
        err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing verified authentication credentials",
            None,
            None,
            request_id.to_string(),
        )
    })?;
    if verified.kind == LegacyAuthKind::Bearer && !is_valid_superadmin_bearer(headers) {
        return Err(err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Untrusted Bearer token rejected; use session token, HMAC v2, or verified superadmin Bearer",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(verified)
}

pub(crate) fn require_editor_role(
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<(), Response> {
    let ok = matches!(
        verified.principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner"
    );
    if !ok {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Write operation requires editor or admin role",
            None,
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn verify_project_scope_and_tenant(
    state: &DaemonAppState,
    project_id_raw: &str,
    headers: &HeaderMap,
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<(String, String, PathBuf), Response> {
    let trimmed = project_id_raw.trim();
    let project_uuid = Uuid::parse_str(trimmed).map_err(|_| {
        err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "projectId must be a valid UUID",
            Some("projectId"),
            None,
            request_id.to_string(),
        )
    })?;
    let (_proj_reg, canon_root, _is_superadmin) =
        verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified))
            .map_err(|err| match err {
                HarnessError::ProjectNotFound { .. } => err_resp(
                    StatusCode::NOT_FOUND,
                    "PROJECT_NOT_FOUND",
                    "Project not found",
                    Some("projectId"),
                    None,
                    request_id.to_string(),
                ),
                _ => err_resp(
                    StatusCode::FORBIDDEN,
                    "PROJECT_TENANT_MISMATCH",
                    "Cross-tenant project access forbidden",
                    Some("projectId"),
                    None,
                    request_id.to_string(),
                ),
            })?;

    let conn = state.registry.pool().connection().map_err(|_| {
        err_resp(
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
            params![project_uuid.to_string()],
            |r| r.get(0),
        )
        .map_err(|_| {
            err_resp(
                StatusCode::NOT_FOUND,
                "PROJECT_NOT_FOUND",
                "Project not found",
                Some("projectId"),
                None,
                request_id.to_string(),
            )
        })?;

    if matches!(
        verified.kind,
        LegacyAuthKind::HmacV2 | LegacyAuthKind::SessionToken
    ) && verified.principal.tenant_id.trim() != tenant_id.trim()
    {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Cross-tenant project access forbidden",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    }

    Ok((tenant_id, project_uuid.to_string(), canon_root))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn is_valid_asset_slot(slot: &str) -> bool {
    let b = slot.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
}

fn sanitize_safe_filename_stem(raw: &str, fallback: &str) -> String {
    let base = Path::new(raw.trim())
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let mut out = String::with_capacity(base.len().min(48));
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
        if out.len() >= 48 {
            break;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

/// Strict allowlist XML SVG sanitizer backed by `quick_xml::Reader` + `quick_xml::Writer`.
/// Rejects malformed XML, executable/animation/embed elements, external `<use>` URIs,
/// `/` or `on*` attributes, and entity-encoded dangerous URI schemes.
pub fn sanitize_svg_strict(raw_svg: &str) -> Result<Vec<u8>, String> {
    sanitize_svg_strict_xml(raw_svg)
}

/// Validates binary magic bytes (PDF `%PDF-`, PNG `\x89PNG\r\n\x1a\n`, WebP `RIFF..WEBP`,
/// SVG `<svg` with strict mXSS sanitizer) and returns `(mime_type, ext, safe_bytes)`.
pub fn validate_and_sanitize_brand_asset_bytes(
    raw: &[u8],
) -> Result<(&'static str, &'static str, Vec<u8>), String> {
    if raw.is_empty() {
        return Err("Asset payload cannot be empty".to_string());
    }
    if raw.len() > MAX_BRAND_ASSET_BYTES {
        return Err(format!(
            "Asset payload ({} bytes) exceeds {} byte limit",
            raw.len(),
            MAX_BRAND_ASSET_BYTES
        ));
    }
    if raw.starts_with(b"%PDF-") {
        return Ok(("application/pdf", "pdf", raw.to_vec()));
    }
    if raw.len() >= 8 && raw[..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
        return Ok(("image/png", "png", raw.to_vec()));
    }
    if raw.len() >= 12 && &raw[..4] == b"RIFF" && &raw[8..12] == b"WEBP" {
        return Ok(("image/webp", "webp", raw.to_vec()));
    }
    if let Ok(as_utf8) = std::str::from_utf8(raw) {
        let trimmed = as_utf8.trim_start_matches('\u{feff}').trim_start();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("<svg")
            || ((lower.starts_with("<?xml") || lower.starts_with("<!--")) && lower.contains("<svg"))
        {
            let sanitized = sanitize_svg_strict(trimmed)?;
            return Ok(("image/svg+xml", "svg", sanitized));
        }
    }
    Err("Unsupported or spoofed file magic bytes; allowed formats: PDF, PNG, WebP, SVG".to_string())
}

struct ParsedBrandAssetUpload {
    asset_slot: String,
    display_mode_id: String,
    filename: String,
    declared_modes: Vec<String>,
    provenance_status: String,
    min_clearspace_px: u32,
    min_width_px: u32,
    raw_bytes: Vec<u8>,
    force: bool,
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn extract_multipart_attr(header_str: &str, key: &str) -> Option<String> {
    let pat = format!("{key}=\"");
    let start = header_str.find(&pat)? + pat.len();
    let rest = &header_str[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn parse_multipart_brand_upload(
    boundary: &str,
    raw: &[u8],
    request_id: &str,
) -> Result<ParsedBrandAssetUpload, Response> {
    let delim = format!("--{boundary}").into_bytes();
    let mut bounds = Vec::new();
    let mut pos = 0usize;
    while let Some(idx) = find_bytes(&raw[pos..], &delim) {
        let abs = pos + idx;
        let start_ok = abs == 0 || raw[..abs].ends_with(b"\r\n") || raw[..abs].ends_with(b"\n");
        let after = &raw[abs + delim.len()..];
        let end_ok =
            after.starts_with(b"\r\n") || after.starts_with(b"\n") || after.starts_with(b"--");
        if start_ok && end_ok {
            bounds.push(abs);
            pos = abs + delim.len();
        } else {
            pos = abs + 1;
        }
    }
    if bounds.len() < 2 {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "INVALID_MULTIPART",
            "Malformed multipart/form-data payload",
            Some("body"),
            None,
            request_id.to_string(),
        ));
    }

    let mut asset_slot = "logo-primary".to_string();
    let mut display_mode_id = String::new();
    let mut declared_modes: Vec<String> = Vec::new();
    let mut provenance_status = "CONFIRMED".to_string();
    let mut min_clearspace_px = default_clearspace_px();
    let mut min_width_px = default_min_width_px();
    let mut force = false;
    let mut filename = None;
    let mut file_bytes = None;

    for w in bounds.windows(2) {
        let mut part = &raw[w[0] + delim.len()..w[1]];
        if part.starts_with(b"--") {
            break;
        }
        if part.starts_with(b"\r\n") {
            part = &part[2..];
        } else if part.starts_with(b"\n") {
            part = &part[1..];
        }
        let Some((hdr_end, sep_len)) = find_bytes(part, b"\r\n\r\n")
            .map(|i| (i, 4))
            .or_else(|| find_bytes(part, b"\n\n").map(|i| (i, 2)))
        else {
            continue;
        };
        let hdr_str = std::str::from_utf8(&part[..hdr_end]).unwrap_or("");
        let mut body = &part[hdr_end + sep_len..];
        if body.ends_with(b"\r\n") {
            body = &body[..body.len() - 2];
        } else if body.ends_with(b"\n") {
            body = &body[..body.len() - 1];
        }
        match extract_multipart_attr(hdr_str, "name").as_deref() {
            Some("assetSlot") | Some("asset_slot") => {
                let s = String::from_utf8_lossy(body).trim().to_string();
                if !s.is_empty() {
                    asset_slot = s;
                }
            }
            Some("displayModeId") | Some("display_mode_id") => {
                display_mode_id = String::from_utf8_lossy(body).trim().to_string();
            }
            Some("declaredModes") | Some("declared_modes") | Some("declaredModesJson") => {
                let txt = String::from_utf8_lossy(body).trim().to_string();
                if let Ok(arr) = serde_json::from_str::<Vec<String>>(&txt) {
                    declared_modes = arr;
                } else {
                    declared_modes = txt
                        .split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect();
                }
            }
            Some("provenanceStatus") | Some("provenance_status") => {
                let s = String::from_utf8_lossy(body).trim().to_ascii_uppercase();
                if matches!(s.as_str(), "CONFIRMED" | "INFERRED" | "MISSING") {
                    provenance_status = s;
                }
            }
            Some("minClearspacePx") => {
                if let Ok(v) = String::from_utf8_lossy(body).trim().parse::<u32>() {
                    min_clearspace_px = v;
                }
            }
            Some("minWidthPx") => {
                if let Ok(v) = String::from_utf8_lossy(body).trim().parse::<u32>() {
                    min_width_px = v;
                }
            }
            Some("force") | Some("forceOverwrite") => {
                let s = String::from_utf8_lossy(body).trim().to_ascii_lowercase();
                force = matches!(s.as_str(), "true" | "1" | "yes");
            }
            Some("file") => {
                filename = extract_multipart_attr(hdr_str, "filename");
                file_bytes = Some(body.to_vec());
            }
            _ => {}
        }
    }

    let raw_bytes = file_bytes.ok_or_else(|| {
        err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "MISSING_ASSET_FILE",
            "Multipart field 'file' is required",
            Some("file"),
            None,
            request_id.to_string(),
        )
    })?;
    if display_mode_id.is_empty() {
        display_mode_id = declared_modes
            .first()
            .cloned()
            .unwrap_or_else(|| "default".to_string());
    }
    Ok(ParsedBrandAssetUpload {
        asset_slot,
        display_mode_id,
        filename: filename.unwrap_or_else(|| "brand-asset".to_string()),
        declared_modes,
        provenance_status,
        min_clearspace_px,
        min_width_px,
        raw_bytes,
        force,
    })
}

fn parse_brand_asset_upload(
    headers: &HeaderMap,
    body: &Bytes,
    request_id: &str,
) -> Result<ParsedBrandAssetUpload, Response> {
    if body.len() > MAX_BRAND_ASSET_BYTES + 65_536 {
        return Err(err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Brand asset upload exceeds 10 MB limit",
            Some("file"),
            None,
            request_id.to_string(),
        ));
    }
    let ct = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if let Some(idx) = ct.find("boundary=") {
        let boundary = ct[idx + 9..]
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .trim_matches('"');
        if !boundary.is_empty() {
            return parse_multipart_brand_upload(boundary, body, request_id);
        }
    }

    let json_req: BrandAssetJsonIngestRequest = serde_json::from_slice(body).map_err(|e| {
        err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            &format!("Invalid brand asset ingest payload: {e}"),
            Some("body"),
            None,
            request_id.to_string(),
        )
    })?;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(json_req.content_base64.trim())
        .map_err(|e| {
            err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_BASE64",
                &format!("Invalid contentBase64 payload: {e}"),
                Some("contentBase64"),
                None,
                request_id.to_string(),
            )
        })?;
    Ok(ParsedBrandAssetUpload {
        asset_slot: json_req.asset_slot,
        display_mode_id: json_req.display_mode_id,
        filename: json_req.filename,
        declared_modes: json_req.declared_modes,
        provenance_status: json_req.provenance_status,
        min_clearspace_px: json_req.min_clearspace_px,
        min_width_px: json_req.min_width_px,
        raw_bytes: decoded,
        force: json_req.force,
    })
}

/// Writes binary bytes inside `<canon_project_root>/.cowok-design/brand-assets/<file_name>`
/// strictly enforcing `O_NOFOLLOW` at every directory component and target file.
pub(crate) fn write_jailed_cowok_subdir_file_nofollow(
    canon_project_root: &Path,
    subdir: &str,
    file_name: &str,
    bytes: &[u8],
) -> Result<String, HarnessError> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains('\0')
        || file_name == "."
        || file_name == ".."
    {
        return Err(HarnessError::PathTraversalDenied {
            path: file_name.to_string(),
        });
    }
    if canon_project_root
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(HarnessError::PathTraversalDenied {
            path: canon_project_root.display().to_string(),
        });
    }

    let root_fd = fs_jail::open_dir_abs_nofollow(canon_project_root)?;
    let cowok_fd = fs_jail::ensure_child_dir_fd(&root_fd, OsStr::new(".cowok-design"), 0o700)?;
    let sub_fd = fs_jail::ensure_child_dir_fd(&cowok_fd, OsStr::new(subdir), 0o700)?;

    let target_abs = canon_project_root
        .join(".cowok-design")
        .join(subdir)
        .join(file_name);
    if let Ok(meta) = std::fs::symlink_metadata(&target_abs) {
        if meta.file_type().is_symlink() {
            return Err(HarnessError::PathTraversalDenied {
                path: target_abs.display().to_string(),
            });
        }
    }

    fs_jail::write_file_in_dir_fd(&sub_fd, OsStr::new(file_name), bytes, 0o600)?;
    Ok(format!(".cowok-design/{subdir}/{file_name}"))
}

pub fn write_jailed_brand_asset_nofollow(
    canon_project_root: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<String, HarnessError> {
    write_jailed_cowok_subdir_file_nofollow(canon_project_root, "brand-assets", file_name, bytes)
}

fn write_jailed_spec_doc_nofollow(
    canon_project_root: &Path,
    spec_key: CanonicalSpecKey,
    markdown: &str,
) -> Result<(), HarnessError> {
    spec_registry::sync::atomic_write_spec_file(
        canon_project_root,
        spec_key,
        Uuid::new_v4(),
        markdown.as_bytes(),
    )?;
    Ok(())
}

fn upsert_hidden_spec_doc_tx(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    spec_key: CanonicalSpecKey,
    markdown: &str,
    now_ms: i64,
) -> Result<(), rusqlite::Error> {
    let table_exists: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hidden_spec_documents'",
            [],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if !table_exists {
        return Ok(());
    }
    let sha = sha256_hex(markdown.as_bytes());
    tx.execute(
        "INSERT INTO hidden_spec_documents (
            id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at
         ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7)
         ON CONFLICT(tenant_id, project_id, spec_key) DO UPDATE SET
            revision = revision + 1,
            content_sha256 = excluded.content_sha256,
            content_markdown = excluded.content_markdown,
            updated_at = excluded.updated_at",
        params![
            Uuid::new_v4().to_string(),
            tenant_id,
            project_id,
            spec_key.hidden_spec_key(),
            sha,
            markdown,
            now_ms,
        ],
    )?;
    Ok(())
}

pub(crate) const BRAND_ASSET_MATRIX_HEADING: &str =
    "## Verified Multi-Mode Brand Asset Matrix (SHA-256)";

fn extract_declared_modes_from_brand_markdown(md: &str) -> Vec<String> {
    let mut modes = Vec::new();
    for line in md.lines() {
        let trimmed = line.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower.contains("theme modes:")
            || lower.contains("declared modes:")
            || lower.contains("display modes:")
        {
            let after_colon = trimmed
                .split_once(':')
                .map(|(_, rhs)| rhs)
                .unwrap_or("")
                .replace("[CONFIRMED]", "")
                .replace("[INFERRED]", "")
                .replace("[MISSING]", "")
                .replace("**", "");
            for part in after_colon.split([',', '|', '/']) {
                let slug = part.trim().trim_matches('`').trim().to_ascii_lowercase();
                if is_valid_theme_mode_id(&slug) && !modes.contains(&slug) {
                    modes.push(slug);
                }
            }
        }
    }
    modes
}

fn extract_declared_modes_from_assets(assets: &[ProjectBrandAssetDto]) -> Vec<String> {
    let mut set = BTreeSet::new();
    for asset in assets {
        let m = asset.display_mode_id.trim().to_ascii_lowercase();
        if is_valid_theme_mode_id(&m) {
            set.insert(m);
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&asset.constraints_json) {
            if let Some(arr) = val.get("declaredModes").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        let slug = s.trim().to_ascii_lowercase();
                        if is_valid_theme_mode_id(&slug) {
                            set.insert(slug);
                        }
                    }
                }
            }
        }
    }
    set.into_iter().collect()
}

fn render_brand_asset_matrix_section(assets: &[ProjectBrandAssetDto]) -> String {
    let mut section = format!("{BRAND_ASSET_MATRIX_HEADING}\n");
    for asset in assets {
        section.push_str(&format!(
            "- [{}] mode=`{}` slot=`{}` path=`{}` mime=`{}` sha256=`{}`\n",
            asset.provenance_status,
            asset.display_mode_id,
            asset.asset_slot,
            asset.relative_path,
            asset.mime_type,
            asset.sha256_hex
        ));
    }
    section
}

fn render_brand_identity_with_asset_matrix(
    existing_md: Option<&str>,
    declared_modes: &[String],
    assets: &[ProjectBrandAssetDto],
) -> String {
    let modes_line = format!(
        "- [CONFIRMED] **Theme Modes:** {}",
        declared_modes.join(", ")
    );
    let matrix_section = render_brand_asset_matrix_section(assets);

    let Some(raw_existing) = existing_md.map(str::trim).filter(|s| !s.is_empty()) else {
        return format!("# 02 · Brand Identity & Theme Modes\n\n{modes_line}\n\n{matrix_section}");
    };

    // 1. Update or insert the Theme Modes line without disturbing other metadata/sections
    let mut updated_modes_line = false;
    let mut lines_out: Vec<String> = Vec::new();
    for line in raw_existing.lines() {
        let lower = line.trim().to_ascii_lowercase();
        if !updated_modes_line
            && (lower.contains("theme modes:")
                || lower.contains("declared modes:")
                || lower.contains("display modes:"))
        {
            lines_out.push(modes_line.clone());
            updated_modes_line = true;
        } else {
            lines_out.push(line.to_string());
        }
    }
    let mut working = lines_out.join("\n");
    if !updated_modes_line {
        if let Some(first_nl) = working.find('\n') {
            let head = working[..first_nl].trim_end();
            let tail = working[first_nl + 1..].trim_start_matches('\n');
            working = format!("{head}\n\n{modes_line}\n\n{tail}");
        } else {
            working = format!("{working}\n\n{modes_line}");
        }
    }

    // 2. Section-scoped upsert of `## Verified Multi-Mode Brand Asset Matrix (SHA-256)`
    if let Some(start_idx) = working.find(BRAND_ASSET_MATRIX_HEADING) {
        let after_heading = start_idx + BRAND_ASSET_MATRIX_HEADING.len();
        let next_section_rel = working[after_heading..].find("\n## ");
        let prefix = working[..start_idx].trim_end();
        match next_section_rel {
            Some(rel) => {
                let suffix = working[after_heading + rel + 1..].trim_start();
                format!("{prefix}\n\n{}\n{suffix}\n", matrix_section.trim_end())
            }
            None => format!("{prefix}\n\n{matrix_section}"),
        }
    } else {
        format!("{}\n\n{matrix_section}", working.trim_end())
    }
}

fn ensure_design_tokens_modes_markdown(
    existing_md: Option<&str>,
    declared_modes: &[String],
) -> String {
    let mut md = existing_md
        .filter(|s| !s.trim().is_empty())
        .map(String::from)
        .unwrap_or_else(|| {
            "# 04 · Design Tokens & Contrast\n\n- [CONFIRMED] Semantic CSS variables enforced across all declared display modes.\n".to_string()
        });
    for mode in declared_modes {
        let heading = format!("## Mode `{mode}`");
        if !md.contains(&heading) {
            md.push_str(&format!(
                "\n{heading} [CONFIRMED]\n- `--bg-surface`: `var(--bg-surface)`\n- `--text-primary`: `var(--text-primary)`\n"
            ));
        }
    }
    md
}

fn compute_missing_asset_prompts(
    declared_modes: &[String],
    assets: &[ProjectBrandAssetDto],
) -> Vec<MissingAssetPromptDto> {
    let present: BTreeSet<(String, String)> = assets
        .iter()
        .map(|a| {
            (
                a.display_mode_id.to_ascii_lowercase(),
                a.asset_slot.to_ascii_lowercase(),
            )
        })
        .collect();
    let mut prompts = Vec::new();
    for mode in declared_modes {
        let mode_lower = mode.to_ascii_lowercase();
        for slot in MINIMAL_REQUIRED_BRAND_SLOTS {
            if !present.contains(&(mode_lower.clone(), slot.to_string())) {
                let question = format!(
                    "Please upload the official '{slot}' asset for mode '{mode}' or confirm if you would like to co-create one (fake placeholder SVGs are never auto-generated)."
                );
                prompts.push(MissingAssetPromptDto {
                    display_mode_id: mode.clone(),
                    asset_slot: slot.to_string(),
                    reason: format!(
                        "No official '{slot}' asset uploaded for declared display mode '{mode}'."
                    ),
                    suggested_question: question.clone(),
                    prompt: question,
                    recommended_formats: vec![
                        "svg".to_string(),
                        "png".to_string(),
                        "webp".to_string(),
                        "pdf".to_string(),
                    ],
                    required: true,
                });
            }
        }
    }
    prompts
}

fn render_qa_acceptance_with_waivers(
    existing_md: Option<&str>,
    waivers: &[DesignExceptionWaiverDto],
) -> String {
    let section_header = "## Approved User Design Exceptions";
    let base = match existing_md {
        Some(raw) if !raw.trim().is_empty() => {
            if let Some(idx) = raw.find(section_header) {
                raw[..idx].trim_end().to_string()
            } else {
                raw.trim_end().to_string()
            }
        }
        _ => "# 09 · Acceptance & Heritage\n\n- [CONFIRMED] Release QC gates enforce Layer 1 (R01..R30) + Layer 2 Spec-Compiled Dynamic Rules (R31..R36).".to_string(),
    };

    let mut out = format!("{base}\n\n{section_header}\n");
    let active: Vec<&DesignExceptionWaiverDto> = waivers
        .iter()
        .filter(|w| w.status.eq_ignore_ascii_case("ACTIVE"))
        .collect();
    if active.is_empty() {
        out.push_str("- None active.\n");
    } else {
        for w in active {
            let snap_note = w
                .snapshot_id
                .as_deref()
                .map(|s| format!(" snapshot=`{s}`"))
                .unwrap_or_default();
            out.push_str(&format!(
                "- [CONFIRMED] waiver=`{}` screen=`{}` element=`{}` rules=`{}` patchSha256=`{}`{} — {} (note: {})\n",
                w.id,
                w.screen_id,
                w.element_ff_id,
                w.exempted_rule_codes.join(","),
                w.patch_sha256,
                snap_note,
                w.conflict_summary,
                w.user_note
            ));
        }
    }
    out
}

fn list_waivers_from_conn(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    status_filter: Option<&str>,
    screen_filter: Option<&str>,
) -> Result<Vec<DesignExceptionWaiverDto>, HarnessError> {
    let mut sql = String::from(
        "SELECT id, tenant_id, project_id, screen_id, element_ff_id, exempted_rule_codes_json,
                conflict_summary, user_note, patch_sha256, snapshot_id, status, created_by, created_at
         FROM design_exception_waivers
         WHERE tenant_id = ?1 AND project_id = ?2",
    );
    let mut bind_status: Option<String> = None;
    let mut bind_screen: Option<String> = None;
    if let Some(st) = status_filter
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("ALL"))
    {
        sql.push_str(" AND status = ?3");
        bind_status = Some(st.to_ascii_uppercase());
    }
    if let Some(sc) = screen_filter.map(str::trim).filter(|s| !s.is_empty()) {
        if bind_status.is_some() {
            sql.push_str(" AND screen_id = ?4");
        } else {
            sql.push_str(" AND screen_id = ?3");
        }
        bind_screen = Some(sc.to_string());
    }
    sql.push_str(" ORDER BY created_at DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| HarnessError::SqliteBusy {
        details: format!("prepare list_waivers failed: {e}"),
    })?;

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DesignExceptionWaiverDto> {
        let codes_json: String = r.get(5)?;
        let exempted_rule_codes: Vec<String> =
            serde_json::from_str(&codes_json).unwrap_or_default();
        Ok(DesignExceptionWaiverDto {
            id: r.get(0)?,
            tenant_id: r.get(1)?,
            project_id: r.get(2)?,
            screen_id: r.get(3)?,
            element_ff_id: r.get(4)?,
            exempted_rule_codes,
            conflict_summary: r.get(6)?,
            user_note: r.get(7)?,
            patch_sha256: r.get(8)?,
            snapshot_id: r.get(9)?,
            status: r.get(10)?,
            created_by: r.get(11)?,
            created_at: r.get(12)?,
        })
    };

    let rows = match (&bind_status, &bind_screen) {
        (Some(st), Some(sc)) => stmt.query_map(params![tenant_id, project_id, st, sc], map_row),
        (Some(st), None) => stmt.query_map(params![tenant_id, project_id, st], map_row),
        (None, Some(sc)) => stmt.query_map(params![tenant_id, project_id, sc], map_row),
        (None, None) => stmt.query_map(params![tenant_id, project_id], map_row),
    }
    .map_err(|e| HarnessError::SqliteBusy {
        details: format!("query list_waivers failed: {e}"),
    })?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| HarnessError::SqliteBusy {
            details: format!("read waiver row failed: {e}"),
        })?);
    }
    Ok(out)
}

fn active_waivers_sha_from_dtos(waivers: &[DesignExceptionWaiverDto]) -> String {
    let converted: Vec<ActiveDesignWaiver> = waivers
        .iter()
        .filter(|w| w.status.eq_ignore_ascii_case("ACTIVE"))
        .map(|w| ActiveDesignWaiver {
            id: w.id.clone(),
            screen_id: w.screen_id.clone(),
            element_ff_id: w.element_ff_id.clone(),
            exempted_rule_codes: w.exempted_rule_codes.clone(),
            conflict_summary: w.conflict_summary.clone(),
            user_note: w.user_note.clone(),
            patch_sha256: w.patch_sha256.clone(),
            snapshot_id: w.snapshot_id.clone(),
            status: w.status.clone(),
        })
        .collect();
    compute_active_waivers_sha256(&converted)
}

/// `POST /api/v1/projects/:id/assets/ingest`
pub async fn handle_ingest_brand_asset(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }

    let (tenant_id, project_id, canon_project_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };

    let upload = match parse_brand_asset_upload(&headers, &body, &request_id) {
        Ok(u) => u,
        Err(resp) => return resp,
    };

    let force_overwrite = upload.force
        || headers
            .get("x-cowok-force-overwrite")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"));
    let asset_slot = upload.asset_slot.trim().to_ascii_lowercase();
    if !is_valid_asset_slot(&asset_slot) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_ASSET_SLOT",
            "assetSlot must match ^[a-z0-9][a-z0-9_-]{0,63}$",
            Some("assetSlot"),
            None,
            request_id,
        );
    }

    let display_mode_id = upload.display_mode_id.trim().to_ascii_lowercase();
    if !is_valid_theme_mode_id(&display_mode_id) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_DISPLAY_MODE",
            "displayModeId must match ^[a-z0-9][a-z0-9-]{0,31}$",
            Some("displayModeId"),
            None,
            request_id,
        );
    }

    let mut declared_modes_set = BTreeSet::new();
    declared_modes_set.insert(display_mode_id.clone());
    for mode in &upload.declared_modes {
        let m = mode.trim().to_ascii_lowercase();
        if !m.is_empty() {
            if !is_valid_theme_mode_id(&m) {
                return err_resp(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_DISPLAY_MODE",
                    &format!("Invalid mode '{}' in declaredModes", mode),
                    Some("declaredModes"),
                    None,
                    request_id,
                );
            }
            declared_modes_set.insert(m);
        }
    }
    let declared_modes: Vec<String> = declared_modes_set.into_iter().collect();

    let (mime_type, ext, safe_bytes) =
        match validate_and_sanitize_brand_asset_bytes(&upload.raw_bytes) {
            Ok(v) => v,
            Err(reason) => {
                return err_resp(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_ASSET_MAGIC_BYTES",
                    &reason,
                    Some("file"),
                    None,
                    request_id,
                );
            }
        };

    let sha256 = sha256_hex(&safe_bytes);
    let stem = sanitize_safe_filename_stem(&upload.filename, &asset_slot);
    let stored_filename = format!(
        "{display_mode_id}-{asset_slot}-{stem}-{}.{ext}",
        &sha256[..12]
    );
    let provenance_status = match upload
        .provenance_status
        .trim()
        .to_ascii_uppercase()
        .as_str()
    {
        "INFERRED" => "INFERRED".to_string(),
        "MISSING" => "MISSING".to_string(),
        _ => "CONFIRMED".to_string(),
    };
    let min_clearspace_px = upload.min_clearspace_px;
    let min_width_px = upload.min_width_px;

    let pool = state.registry.pool().clone();
    let req_id_clone = request_id.clone();
    let res =
        tokio::task::spawn_blocking(move || -> Result<BrandAssetIngestResponseData, Response> {
            let relative_path = format!(".cowok-design/brand-assets/{stored_filename}");

            let now_ms = Utc::now().timestamp_millis();
            let asset_id = Uuid::new_v4().to_string();
            let byte_size = safe_bytes.len() as i64;
            let mut merged_constraints_json = String::new();
            let mut conn_opt = None;

            let db_res: Result<(Vec<ProjectBrandAssetDto>, Vec<String>, String, String), Response> =
                (|| {
                    let conn = pool.connection().map_err(|_| {
                        err_resp(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "STORAGE_BUSY",
                            "Storage connection unavailable",
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;
                    ensure_v43_tables(&conn).map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_SCHEMA_FAILED",
                            &format!("Failed ensuring V43 brand asset tables: {e}"),
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;
                    conn_opt = Some(conn);
                    let conn_ref = conn_opt.as_mut().expect("conn stored");

                    let tx = conn_ref
                        .transaction_with_behavior(TransactionBehavior::Immediate)
                        .map_err(|e| {
                            err_resp(
                                StatusCode::SERVICE_UNAVAILABLE,
                                "STORAGE_BUSY",
                                &format!("Begin IMMEDIATE failed: {e}"),
                                None,
                                None,
                                req_id_clone.clone(),
                            )
                        })?;

                    let existing_02_db: Option<String> = tx
                        .query_row(
                            "SELECT content_markdown FROM hidden_spec_documents
                     WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '02_BRAND_IDENTITY'",
                            params![tenant_id, project_id],
                            |r| r.get(0),
                        )
                        .optional()
                        .map_err(|e| {
                            err_resp(
                                StatusCode::INTERNAL_SERVER_ERROR,
                                "DB_READ_FAILED",
                                &format!("Failed reading existing 02_BRAND_IDENTITY: {e}"),
                                None,
                                None,
                                req_id_clone.clone(),
                            )
                        })?;
                    let existing_02_disk: Option<String> = if existing_02_db
                        .as_deref()
                        .is_some_and(|s| !s.trim().is_empty())
                    {
                        None
                    } else {
                        spec_registry::read_jailed_spec_bytes(
                            &canon_project_root,
                            CanonicalSpecKey::BRAND_IDENTITY,
                        )
                        .ok()
                        .flatten()
                        .and_then(|b| String::from_utf8(b).ok())
                    };
                    let existing_02 = existing_02_db.or(existing_02_disk);

                    let mut merged_modes_set: BTreeSet<String> =
                        declared_modes.iter().cloned().collect();
                    if let Some(ref md) = existing_02 {
                        for mode in extract_declared_modes_from_brand_markdown(md) {
                            merged_modes_set.insert(mode);
                        }
                    }
                    {
                        let mut prev_stmt = tx
                            .prepare(
                                "SELECT display_mode_id, constraints_json
                         FROM project_brand_assets
                         WHERE tenant_id = ?1 AND project_id = ?2",
                            )
                            .map_err(|e| {
                                err_resp(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    "DB_READ_FAILED",
                                    &format!("Failed preparing existing brand modes query: {e}"),
                                    None,
                                    None,
                                    req_id_clone.clone(),
                                )
                            })?;
                        let prev_rows = prev_stmt
                            .query_map(params![tenant_id, project_id], |r| {
                                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                            })
                            .map_err(|e| {
                                err_resp(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    "DB_READ_FAILED",
                                    &format!("Failed querying existing brand modes: {e}"),
                                    None,
                                    None,
                                    req_id_clone.clone(),
                                )
                            })?;
                        for row in prev_rows {
                            let (m_raw, cfg_raw) = row.map_err(|e| {
                                err_resp(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    "DB_READ_FAILED",
                                    &format!("Failed reading existing brand mode row: {e}"),
                                    None,
                                    None,
                                    req_id_clone.clone(),
                                )
                            })?;
                            let m = m_raw.trim().to_ascii_lowercase();
                            if is_valid_theme_mode_id(&m) {
                                merged_modes_set.insert(m);
                            }
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&cfg_raw) {
                                if let Some(arr) =
                                    val.get("declaredModes").and_then(|v| v.as_array())
                                {
                                    for item in arr {
                                        if let Some(s) = item.as_str() {
                                            let slug = s.trim().to_ascii_lowercase();
                                            if is_valid_theme_mode_id(&slug) {
                                                merged_modes_set.insert(slug);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    let merged_declared_modes: Vec<String> = merged_modes_set.into_iter().collect();
                    merged_constraints_json = serde_json::json!({
                        "minClearspacePx": min_clearspace_px,
                        "minWidthPx": min_width_px,
                        "declaredModes": merged_declared_modes,
                    })
                    .to_string();

                    let existing_asset_guard: Option<(i64, String)> = tx
                        .query_row(
                            "SELECT byte_size, provenance_status FROM project_brand_assets
                             WHERE tenant_id = ?1 AND project_id = ?2 AND asset_slot = ?3 AND display_mode_id = ?4",
                            params![tenant_id, project_id, asset_slot, display_mode_id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .optional()
                        .unwrap_or(None);
                    if !force_overwrite {
                        if let Some((old_bytes, prev_prov)) = existing_asset_guard {
                            if prev_prov.eq_ignore_ascii_case("CONFIRMED")
                                && old_bytes >= 64
                                && byte_size.saturating_mul(2) < old_bytes
                            {
                                return Err(err_resp(
                                    StatusCode::CONFLICT,
                                    "SPEC_OVERWRITE_GUARD",
                                    "Refusing to overwrite CONFIRMED brand asset with >50% smaller payload without force=true.",
                                    Some("file"),
                                    Some(serde_json::json!({
                                        "reason": "SHRINK_OVER_50_PERCENT",
                                        "assetSlot": asset_slot,
                                        "displayModeId": display_mode_id,
                                        "existingBytes": old_bytes,
                                        "incomingBytes": byte_size,
                                    })),
                                    req_id_clone.clone(),
                                ));
                            }
                        }
                    }

                    tx.execute(
                        "INSERT INTO project_brand_assets (
                    id, tenant_id, project_id, asset_slot, display_mode_id,
                    relative_path, mime_type, byte_size, sha256_hex,
                    provenance_status, constraints_json, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)
                 ON CONFLICT(tenant_id, project_id, asset_slot, display_mode_id) DO UPDATE SET
                    relative_path = excluded.relative_path,
                    mime_type = excluded.mime_type,
                    byte_size = excluded.byte_size,
                    sha256_hex = excluded.sha256_hex,
                    provenance_status = excluded.provenance_status,
                    constraints_json = excluded.constraints_json,
                    updated_at = excluded.updated_at",
                        params![
                            asset_id,
                            tenant_id,
                            project_id,
                            asset_slot,
                            display_mode_id,
                            relative_path,
                            mime_type,
                            byte_size,
                            sha256,
                            provenance_status,
                            merged_constraints_json,
                            now_ms,
                        ],
                    )
                    .map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_WRITE_FAILED",
                            &format!("Failed persisting project_brand_assets: {e}"),
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;

                    let all_assets: Vec<ProjectBrandAssetDto> = {
                        let mut stmt = tx
                            .prepare(
                                "SELECT id, tenant_id, project_id, asset_slot, display_mode_id,
                                relative_path, mime_type, byte_size, sha256_hex,
                                provenance_status, constraints_json, created_at, updated_at
                         FROM project_brand_assets
                         WHERE tenant_id = ?1 AND project_id = ?2
                         ORDER BY display_mode_id ASC, asset_slot ASC",
                            )
                            .map_err(|e| {
                                err_resp(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    "DB_READ_FAILED",
                                    &format!("Failed preparing brand asset matrix query: {e}"),
                                    None,
                                    None,
                                    req_id_clone.clone(),
                                )
                            })?;
                        let rows = stmt
                            .query_map(params![tenant_id, project_id], |r| {
                                Ok(ProjectBrandAssetDto {
                                    id: r.get(0)?,
                                    tenant_id: r.get(1)?,
                                    project_id: r.get(2)?,
                                    asset_slot: r.get(3)?,
                                    display_mode_id: r.get(4)?,
                                    relative_path: r.get(5)?,
                                    mime_type: r.get(6)?,
                                    byte_size: r.get(7)?,
                                    sha256_hex: r.get(8)?,
                                    provenance_status: r.get(9)?,
                                    constraints_json: r.get(10)?,
                                    created_at: r.get(11)?,
                                    updated_at: r.get(12)?,
                                })
                            })
                            .map_err(|e| {
                                err_resp(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    "DB_READ_FAILED",
                                    &format!("Failed querying brand asset matrix: {e}"),
                                    None,
                                    None,
                                    req_id_clone.clone(),
                                )
                            })?;
                        rows.collect::<Result<Vec<_>, _>>().map_err(|e| {
                            err_resp(
                                StatusCode::INTERNAL_SERVER_ERROR,
                                "DB_READ_FAILED",
                                &format!("Failed decoding brand asset matrix row: {e}"),
                                None,
                                None,
                                req_id_clone.clone(),
                            )
                        })?
                    };

                    let mut final_modes_set: BTreeSet<String> =
                        merged_declared_modes.into_iter().collect();
                    for m in extract_declared_modes_from_assets(&all_assets) {
                        final_modes_set.insert(m);
                    }
                    let declared_modes: Vec<String> = final_modes_set.into_iter().collect();

                    let existing_04: Option<String> = tx
                        .query_row(
                            "SELECT content_markdown FROM hidden_spec_documents
                     WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '04_DESIGN_TOKENS'",
                            params![tenant_id, project_id],
                            |r| r.get(0),
                        )
                        .optional()
                        .map_err(|e| {
                            err_resp(
                                StatusCode::INTERNAL_SERVER_ERROR,
                                "DB_READ_FAILED",
                                &format!("Failed reading existing 04_DESIGN_TOKENS: {e}"),
                                None,
                                None,
                                req_id_clone.clone(),
                            )
                        })?;

                    let brand_md = render_brand_identity_with_asset_matrix(
                        existing_02.as_deref(),
                        &declared_modes,
                        &all_assets,
                    );
                    if let Err((msg, details)) = check_confirmed_spec_overwrite_guard(
                        &tx,
                        &tenant_id,
                        &project_id,
                        "02_BRAND_IDENTITY",
                        &brand_md,
                        force_overwrite,
                    ) {
                        return Err(err_resp(
                            StatusCode::CONFLICT,
                            "SPEC_OVERWRITE_GUARD",
                            &msg,
                            Some("contentMarkdown"),
                            Some(details),
                            req_id_clone.clone(),
                        ));
                    }
                    let tokens_md = ensure_design_tokens_modes_markdown(
                        existing_04.as_deref(),
                        &declared_modes,
                    );

                    upsert_hidden_spec_doc_tx(
                        &tx,
                        &tenant_id,
                        &project_id,
                        CanonicalSpecKey::BRAND_IDENTITY,
                        &brand_md,
                        now_ms,
                    )
                    .and_then(|()| {
                        upsert_project_spec_mirror_tx(
                            &tx,
                            &project_id,
                            CanonicalSpecKey::BRAND_IDENTITY,
                            &brand_md,
                            now_ms,
                        )
                    })
                    .map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_WRITE_FAILED",
                            &format!(
                                "Failed syncing 02_BRAND_IDENTITY to hidden_spec_documents/project_specs: {e}"
                            ),
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;
                    upsert_hidden_spec_doc_tx(
                        &tx,
                        &tenant_id,
                        &project_id,
                        CanonicalSpecKey::DESIGN_TOKENS,
                        &tokens_md,
                        now_ms,
                    )
                    .and_then(|()| {
                        upsert_project_spec_mirror_tx(
                            &tx,
                            &project_id,
                            CanonicalSpecKey::DESIGN_TOKENS,
                            &tokens_md,
                            now_ms,
                        )
                    })
                    .map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_WRITE_FAILED",
                            &format!(
                                "Failed syncing 04_DESIGN_TOKENS to hidden_spec_documents/project_specs: {e}"
                            ),
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;

                    write_jailed_brand_asset_nofollow(
                        &canon_project_root,
                        &stored_filename,
                        &safe_bytes,
                    )
                    .map_err(|e| {
                        err_resp(
                            StatusCode::FORBIDDEN,
                            "PATH_TRAVERSAL_DENIED",
                            &format!("Failed writing brand asset inside O_NOFOLLOW jail: {e}"),
                            Some("file"),
                            None,
                            req_id_clone.clone(),
                        )
                    })?;

                    tx.commit().map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_COMMIT_FAILED",
                            &format!("Failed committing brand asset ingest tx: {e}"),
                            None,
                            None,
                            req_id_clone.clone(),
                        )
                    })?;

                    Ok((all_assets, declared_modes, brand_md, tokens_md))
                })();

            let (all_assets, declared_modes, brand_md, tokens_md) = db_res?;
            let mut conn = conn_opt.expect("conn populated on Ok");

            write_jailed_spec_doc_nofollow(
                &canon_project_root,
                CanonicalSpecKey::BRAND_IDENTITY,
                &brand_md,
            )
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SPEC_SYNC_DISK_FAILED",
                    &format!("Failed mirroring 02_BRAND_IDENTITY.md to workspace disk: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;
            write_jailed_spec_doc_nofollow(
                &canon_project_root,
                CanonicalSpecKey::DESIGN_TOKENS,
                &tokens_md,
            )
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SPEC_SYNC_DISK_FAILED",
                    &format!("Failed mirroring 04_DESIGN_TOKENS.md to workspace disk: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

            // Immediately recompile R31..R36 fail-closed so compiled_spec_constraints reflects the new asset matrix
            SpecConstraintCompiler::compile_from_specs(
                &mut conn,
                &canon_project_root,
                &tenant_id,
                &project_id,
                Vec::new(),
                now_ms,
            )
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SPEC_COMPILE_FAILED",
                    &format!(
                        "Failed recompiling V43 spec constraints after brand asset ingest: {e}"
                    ),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

            let persisted_asset = all_assets
                .iter()
                .find(|a| a.asset_slot == asset_slot && a.display_mode_id == display_mode_id)
                .cloned()
                .unwrap_or(ProjectBrandAssetDto {
                    id: asset_id,
                    tenant_id,
                    project_id,
                    asset_slot,
                    display_mode_id,
                    relative_path,
                    mime_type: mime_type.to_string(),
                    byte_size,
                    sha256_hex: sha256,
                    provenance_status,
                    constraints_json: merged_constraints_json,
                    created_at: now_ms,
                    updated_at: now_ms,
                });

            let missing_asset_prompts = compute_missing_asset_prompts(&declared_modes, &all_assets);
            let declared_mode_details: Vec<DeclaredModeDetailDto> = declared_modes
                .iter()
                .map(|m| DeclaredModeDetailDto {
                    id: m.clone(),
                    label: humanize_mode_id_label(m),
                    surface_role: None,
                    contrast_floor: Some(450),
                })
                .collect();

            Ok(BrandAssetIngestResponseData {
                asset: persisted_asset,
                declared_modes,
                declared_mode_details,
                asset_matrix: all_assets,
                missing_asset_prompts,
                synced_specs: vec![
                    ".cowok-design/specs/02_BRAND_IDENTITY.md".to_string(),
                    ".cowok-design/specs/04_DESIGN_TOKENS.md".to_string(),
                ],
                synced_spec_keys: vec![
                    "02_BRAND_IDENTITY.md".to_string(),
                    "04_DESIGN_TOKENS.md".to_string(),
                ],
            })
        })
        .await;

    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::CREATED, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Brand asset ingest worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/constraints/compile-from-spec`
pub async fn handle_compile_constraints_from_spec(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_WAIVER_BODY_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds 256 KB limit",
            Some("body"),
            None,
            request_id,
        );
    }

    let req: CompileFromSpecRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid compile-from-spec payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };

    let (tenant_id, project_id, canon_project_root) = match verify_project_scope_and_tenant(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };

    let pool = state.registry.pool().clone();
    let req_id_clone = request_id.clone();
    let _force_recompile = req.force_recompile;
    let mut explicit_modes: Vec<DeclaredDisplayMode> = Vec::new();
    for mode_in in req.declared_modes.unwrap_or_default() {
        match mode_in {
            DeclaredModeInput::Slug(raw) => {
                let slug = raw.trim().to_ascii_lowercase();
                if slug.is_empty() {
                    continue;
                }
                if !is_valid_theme_mode_id(&slug) {
                    return err_resp(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        "INVALID_DISPLAY_MODE",
                        &format!("Invalid display mode '{}' in declaredModes", raw),
                        Some("declaredModes"),
                        None,
                        request_id,
                    );
                }
                explicit_modes.push(DeclaredDisplayMode {
                    label: humanize_mode_id_label(&slug),
                    mode_id: slug,
                    contrast_floor_bps: 450,
                    surface_token: None,
                    text_token: None,
                    provenance: ProvenanceStatus::Confirmed,
                });
            }
            DeclaredModeInput::Detailed(mut d) => {
                let slug = d.mode_id.trim().to_ascii_lowercase();
                if !is_valid_theme_mode_id(&slug) {
                    return err_resp(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        "INVALID_DISPLAY_MODE",
                        &format!("Invalid display mode '{}' in declaredModes", d.mode_id),
                        Some("declaredModes"),
                        None,
                        request_id,
                    );
                }
                d.mode_id = slug;
                if d.label.trim().is_empty() {
                    d.label = humanize_mode_id_label(&d.mode_id);
                }
                explicit_modes.push(d);
            }
        }
    }
    let res =
        tokio::task::spawn_blocking(move || -> Result<CompileFromSpecResponseData, Response> {
            let mut conn = pool.connection().map_err(|_| {
                err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;
            ensure_v43_tables(&conn).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "DB_SCHEMA_FAILED",
                    &format!("Failed ensuring V43 tables: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;
            let now_ms = Utc::now().timestamp_millis();
            let contract = SpecConstraintCompiler::compile_from_specs(
                &mut conn,
                &canon_project_root,
                &tenant_id,
                &project_id,
                explicit_modes,
                now_ms,
            )
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SPEC_COMPILE_FAILED",
                    &format!("Failed compiling project specs: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

            let constraints_json = contract.to_qc_constraints_json();
            let active_waivers_sha256 = contract.active_waivers_sha256.clone();
            let declared_modes: Vec<String> = contract
                .declared_modes
                .iter()
                .map(|m| m.mode_id.clone())
                .collect();
            let declared_mode_details: Vec<DeclaredModeDetailDto> = contract
                .declared_modes
                .iter()
                .map(|m| DeclaredModeDetailDto {
                    id: m.mode_id.clone(),
                    label: if m.label.trim().is_empty() {
                        humanize_mode_id_label(&m.mode_id)
                    } else {
                        m.label.clone()
                    },
                    surface_role: m.surface_token.clone(),
                    contrast_floor: Some(m.contrast_floor_bps),
                })
                .collect();
            let compiled_rules = contract.rules.clone();
            let compiled_at = contract.compiled_at;
            let rules_compiled_count = compiled_rules.len();
            Ok(CompileFromSpecResponseData {
                project_id,
                compiled_rules,
                compiled_at,
                contract,
                constraints_json,
                active_waivers_sha256,
                declared_modes,
                declared_mode_details,
                rules_compiled_count,
            })
        })
        .await;

    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::OK, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Spec constraint compiler worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/projects/:id/waivers`
pub async fn handle_create_design_waiver(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > MAX_WAIVER_BODY_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Waiver payload exceeds 256 KB limit",
            Some("body"),
            None,
            request_id,
        );
    }

    let req: CreateDesignWaiverRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid design exception waiver payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };

    if req.screen_id.trim().is_empty() || req.element_ff_id.trim().is_empty() {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "screenId and elementFfId must not be empty",
            Some("screenId"),
            None,
            request_id,
        );
    }
    let patch_sha = req.patch_sha256.trim().to_ascii_lowercase();
    if patch_sha.len() != 64 || !patch_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_PATCH_SHA256",
            "patchSha256 must be a valid 64-char hex SHA-256 digest",
            Some("patchSha256"),
            None,
            request_id,
        );
    }
    if req.exempted_rule_codes.is_empty() || req.exempted_rule_codes.len() > 6 {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_RULE_CODES",
            "exemptedRuleCodes must contain 1..=6 Layer-2 rule codes (R31..R36)",
            Some("exemptedRuleCodes"),
            None,
            request_id,
        );
    }

    // Strict Layer-1 Non-Waivable Guard: hard security/crash/overflow rules (R01..R30) can NEVER be waived!
    let mut normalized_codes = Vec::with_capacity(req.exempted_rule_codes.len());
    for raw_code in &req.exempted_rule_codes {
        let code = raw_code.trim().to_ascii_uppercase();
        if is_layer1_non_waivable_rule(&code) {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "NON_WAIVABLE_LAYER1_RULE",
                &format!(
                    "Rule '{}' is a non-waivable Layer-1 technical/security/layout invariant (only R31..R36 may be waived)",
                    raw_code
                ),
                Some("exemptedRuleCodes"),
                None,
                request_id,
            );
        }
        let short = code.split('_').next().unwrap_or(&code).to_string();
        if !normalized_codes.contains(&short) {
            normalized_codes.push(short);
        }
    }

    let (tenant_id, project_id, canon_project_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };

    let principal_actor = {
        let uid = verified.principal.user_id.trim();
        if !uid.is_empty() {
            uid.to_string()
        } else {
            let role = verified.principal.role.trim();
            if !role.is_empty() {
                role.to_string()
            } else {
                "human".to_string()
            }
        }
    };
    let pool = state.registry.pool().clone();
    let req_id_clone = request_id.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<CreateDesignWaiverResponseData, Response> {
        let mut conn = pool.connection().map_err(|_| {
            err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                req_id_clone.clone(),
            )
        })?;
        ensure_v43_tables(&conn).map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_SCHEMA_FAILED",
                &format!("Failed ensuring V43 waiver tables: {e}"),
                None,
                None,
                req_id_clone.clone(),
            )
        })?;

        let now_ms = Utc::now().timestamp_millis();
        let waiver_id = format!("waiver-{}", Uuid::new_v4().simple());
        let codes_json = serde_json::to_string(&normalized_codes).unwrap_or_else(|_| "[]".into());
        let screen_id = req.screen_id.trim().to_string();
        let element_ff_id = req.element_ff_id.trim().to_string();
        let conflict_summary = req.conflict_summary.trim().to_string();
        let user_note = req.user_note.trim().to_string();
        let snapshot_id = req
            .snapshot_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        let created_by = principal_actor;

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| {
                err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    &format!("Begin IMMEDIATE failed: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

        let insert_res = tx.execute(
            "INSERT INTO design_exception_waivers (
                id, tenant_id, project_id, screen_id, element_ff_id,
                exempted_rule_codes_json, conflict_summary, user_note,
                patch_sha256, snapshot_id, status, created_by, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'ACTIVE', ?11, ?12)",
            params![
                waiver_id,
                tenant_id,
                project_id,
                screen_id,
                element_ff_id,
                codes_json,
                conflict_summary,
                user_note,
                patch_sha,
                snapshot_id,
                created_by,
                now_ms,
            ],
        );
        if let Err(err) = insert_res {
            let msg = err.to_string();
            if msg.contains("UNIQUE") {
                return Err(err_resp(
                    StatusCode::CONFLICT,
                    "WAIVER_ALREADY_ACTIVE",
                    "An ACTIVE design exception waiver already exists for this (screenId, elementFfId, patchSha256)",
                    Some("patchSha256"),
                    None,
                    req_id_clone.clone(),
                ));
            }
            return Err(err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_WRITE_FAILED",
                &format!("Failed inserting design_exception_waivers: {msg}"),
                None,
                None,
                req_id_clone.clone(),
            ));
        }

        let existing_09: Option<String> = tx
            .query_row(
                "SELECT content_markdown FROM hidden_spec_documents
                 WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '09_QA_ACCEPTANCE'",
                params![tenant_id, project_id],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        let all_active_waivers: Vec<DesignExceptionWaiverDto> = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, tenant_id, project_id, screen_id, element_ff_id, exempted_rule_codes_json,
                            conflict_summary, user_note, patch_sha256, snapshot_id, status, created_by, created_at
                     FROM design_exception_waivers
                     WHERE tenant_id = ?1 AND project_id = ?2 AND status = 'ACTIVE'
                     ORDER BY created_at ASC",
                )
                .map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "DB_READ_FAILED",
                        &format!("Failed querying active waivers: {e}"),
                        None,
                        None,
                        req_id_clone.clone(),
                    )
                })?;
            let rows = stmt
                .query_map(params![tenant_id, project_id], |r| {
                    let cj: String = r.get(5)?;
                    Ok(DesignExceptionWaiverDto {
                        id: r.get(0)?,
                        tenant_id: r.get(1)?,
                        project_id: r.get(2)?,
                        screen_id: r.get(3)?,
                        element_ff_id: r.get(4)?,
                        exempted_rule_codes: serde_json::from_str(&cj).unwrap_or_default(),
                        conflict_summary: r.get(6)?,
                        user_note: r.get(7)?,
                        patch_sha256: r.get(8)?,
                        snapshot_id: r.get(9)?,
                        status: r.get(10)?,
                        created_by: r.get(11)?,
                        created_at: r.get(12)?,
                    })
                })
                .map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "DB_READ_FAILED",
                        &format!("Failed mapping active waivers: {e}"),
                        None,
                        None,
                        req_id_clone.clone(),
                    )
                })?;
            rows.filter_map(Result::ok).collect()
        };

        let qa_md = render_qa_acceptance_with_waivers(existing_09.as_deref(), &all_active_waivers);
        upsert_hidden_spec_doc_tx(
            &tx,
            &tenant_id,
            &project_id,
            CanonicalSpecKey::QA_ACCEPTANCE,
            &qa_md,
            now_ms,
        )
        .map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_WRITE_FAILED",
                &format!("Failed syncing 09_QA_ACCEPTANCE to hidden_spec_documents: {e}"),
                None,
                None,
                req_id_clone.clone(),
            )
        })?;

        tx.commit().map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_COMMIT_FAILED",
                &format!("Failed committing design waiver tx: {e}"),
                None,
                None,
                req_id_clone.clone(),
            )
        })?;

        write_jailed_spec_doc_nofollow(
            &canon_project_root,
            CanonicalSpecKey::QA_ACCEPTANCE,
            &qa_md,
        )
        .map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "SPEC_SYNC_DISK_FAILED",
                &format!("Failed mirroring 09_QA_ACCEPTANCE.md to workspace disk: {e}"),
                None,
                None,
                req_id_clone.clone(),
            )
        })?;

        let active_waivers_sha256 = active_waivers_sha_from_dtos(&all_active_waivers);

        // Immediately recompile R31..R36 fail-closed so compiled_spec_constraints embeds the new active_waivers_sha256
        SpecConstraintCompiler::compile_from_specs(
            &mut conn,
            &canon_project_root,
            &tenant_id,
            &project_id,
            Vec::new(),
            now_ms,
        )
        .map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "SPEC_COMPILE_FAILED",
                &format!("Failed recompiling V43 spec constraints after waiver creation: {e}"),
                None,
                None,
                req_id_clone.clone(),
            )
        })?;

        let created_dto = DesignExceptionWaiverDto {
            id: waiver_id,
            tenant_id,
            project_id,
            screen_id,
            element_ff_id,
            exempted_rule_codes: normalized_codes,
            conflict_summary,
            user_note,
            patch_sha256: patch_sha,
            snapshot_id,
            status: "ACTIVE".to_string(),
            created_by,
            created_at: now_ms,
        };

        Ok(CreateDesignWaiverResponseData {
            waiver: created_dto,
            active_waivers_sha256,
            synced_spec_key: ".cowok-design/specs/09_QA_ACCEPTANCE.md".to_string(),
        })
    })
    .await;

    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::CREATED, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Design waiver worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

/// `GET /api/v1/projects/:id/waivers`
pub async fn handle_list_design_waivers(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    Query(query): Query<ListWaiversQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let (tenant_id, project_id, _canon_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };

    let pool = state.registry.pool().clone();
    let req_id_clone = request_id.clone();
    let res =
        tokio::task::spawn_blocking(move || -> Result<ListDesignWaiversResponseData, Response> {
            let conn = pool.connection().map_err(|_| {
                err_resp(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "STORAGE_BUSY",
                    "Storage connection unavailable",
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;
            ensure_v43_tables(&conn).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "DB_SCHEMA_FAILED",
                    &format!("Failed ensuring V43 waiver tables: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

            let waivers = list_waivers_from_conn(
                &conn,
                &tenant_id,
                &project_id,
                query.status.as_deref(),
                query.screen_id.as_deref(),
            )
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "DB_READ_FAILED",
                    &format!("Failed listing design waivers: {e}"),
                    None,
                    None,
                    req_id_clone.clone(),
                )
            })?;

            let all_active =
                list_waivers_from_conn(&conn, &tenant_id, &project_id, Some("ACTIVE"), None)
                    .unwrap_or_default();
            let active_waivers_sha256 = active_waivers_sha_from_dtos(&all_active);
            let total_count = waivers.len();

            Ok(ListDesignWaiversResponseData {
                project_id,
                waivers,
                active_waivers_sha256,
                total_count,
            })
        })
        .await;

    match res {
        Ok(Ok(data)) => ok_resp(StatusCode::OK, data, request_id),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "List design waivers worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInputUploadRequest {
    pub file_name: String,
    pub content_base64: String,
    #[serde(default, alias = "forceOverwrite")]
    pub force: bool,
}

pub(crate) fn check_confirmed_spec_overwrite_guard(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    hidden_spec_key: &str,
    incoming_markdown: &str,
    force: bool,
) -> Result<(), (String, serde_json::Value)> {
    if force {
        return Ok(());
    }
    let existing_md: Option<String> = conn
        .query_row(
            "SELECT content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = ?3",
            params![tenant_id, project_id, hidden_spec_key],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let Some(old_md) = existing_md.filter(|s| !s.trim().is_empty()) else {
        return Ok(());
    };
    let canonical_spec_key = domain::CanonicalSpecKey::parse_hidden_key(hidden_spec_key)
        .map(|k| k.as_str().to_string())
        .unwrap_or_else(|_| hidden_spec_key.to_string());
    let spec_status: Option<String> = conn
        .query_row(
            "SELECT status FROM project_specs WHERE project_id = ?1 AND spec_key = ?2",
            params![project_id, canonical_spec_key],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let is_confirmed = spec_status
        .as_deref()
        .is_some_and(|s| s.eq_ignore_ascii_case("CONFIRMED"))
        || old_md.contains("[CONFIRMED]");
    if !is_confirmed {
        return Ok(());
    }

    let old_len = old_md.trim().len();
    let new_len = incoming_markdown.trim().len();
    if old_len >= 64 && new_len.saturating_mul(2) < old_len {
        return Err((
            format!(
                "Overwrite guard blocked shrinking CONFIRMED spec '{hidden_spec_key}' by >50% ({old_len} -> {new_len} bytes). Pass force=true to override."
            ),
            serde_json::json!({
                "reason": "SHRINK_OVER_50_PERCENT",
                "specKey": hidden_spec_key,
                "existingBytes": old_len,
                "incomingBytes": new_len,
            }),
        ));
    }

    let upper_in = incoming_markdown.to_ascii_uppercase();
    let has_ambiguity_marker = upper_in.contains("[AMBIGUOUS]")
        || upper_in.contains("[MISSING]")
        || incoming_markdown
            .lines()
            .any(|l| l.trim().eq_ignore_ascii_case("TBD") || l.trim().ends_with(": TBD"));
    if has_ambiguity_marker {
        return Err((
            format!(
                "Overwrite guard blocked ambiguous replacement of CONFIRMED spec '{hidden_spec_key}'. Pass force=true to override."
            ),
            serde_json::json!({
                "reason": "CONFIRMED_SPEC_AMBIGUITY",
                "specKey": hidden_spec_key,
                "existingBytes": old_len,
                "incomingBytes": new_len,
            }),
        ));
    }

    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInputUploadResponseData {
    pub file_name: String,
    pub rel_path: String,
    pub size_bytes: usize,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub synced_spec_keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub synced_asset_slots: Vec<String>,
}

pub(crate) fn sanitize_project_input_filename(raw: &str) -> Result<String, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 160
        || trimmed.starts_with('.')
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.contains("..")
    {
        return Err("fileName must be a clean basename without path separators or leading dots");
    }
    Ok(trimmed.to_string())
}

fn upsert_project_spec_mirror_tx(
    tx: &rusqlite::Transaction<'_>,
    project_id: &str,
    spec_key: CanonicalSpecKey,
    markdown: &str,
    now_ms: i64,
) -> Result<(), rusqlite::Error> {
    let table_exists: bool = tx
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_specs'",
            [],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if !table_exists {
        return Ok(());
    }
    let sha = sha256_hex(markdown.as_bytes());
    let summary_digest = spec_registry::compute_summary_digest(
        spec_key,
        &sha,
        "brand_input_sync",
        "auto_sync",
        None,
        None,
    );
    let spec_file_key = spec_key.as_str();
    let file_path = format!(".cowok-design/specs/{spec_file_key}");
    let existing: Option<(String, i64)> = tx
        .query_row(
            "SELECT id, version FROM project_specs WHERE project_id = ?1 AND spec_key = ?2",
            params![project_id, spec_file_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match existing {
        Some((id, ver)) => {
            tx.execute(
                "UPDATE project_specs
                 SET file_path = ?1, status = 'CONFIRMED', version = ?2,
                     content_sha256 = ?3, summary_digest = ?4, updated_at = ?5
                 WHERE id = ?6",
                params![file_path, ver + 1, sha, summary_digest, now_ms, id],
            )?;
        }
        None => {
            let prov_json = serde_json::json!({
                "origin": "brand_input_sync",
                "actor": "brand_assets_ingest",
            })
            .to_string();
            tx.execute(
                "INSERT INTO project_specs (
                    id, project_id, spec_key, file_path, status, version,
                    content_sha256, summary_digest, provenance_summary_json,
                    source_project_id, source_revision_sha256, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, 'CONFIRMED', 1, ?5, ?6, ?7, NULL, NULL, ?8, ?8)",
                params![
                    Uuid::new_v4().to_string(),
                    project_id,
                    spec_file_key,
                    file_path,
                    sha,
                    summary_digest,
                    prov_json,
                    now_ms,
                ],
            )?;
        }
    }
    Ok(())
}

fn infer_modes_from_brand_input(md: &str) -> Vec<String> {
    let mut modes = extract_declared_modes_from_brand_markdown(md);
    let lower = md.to_ascii_lowercase();
    if modes.is_empty() {
        if lower.contains("light") {
            modes.push("light".to_string());
        }
        if lower.contains("night") || lower.contains("dark") {
            modes.push("night".to_string());
        }
        if modes.is_empty() {
            modes.push("light".to_string());
        }
    }
    modes
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn sync_uploaded_input_to_specs_and_brand_assets_checked(
    state: &DaemonAppState,
    canon_project_root: &Path,
    tenant_id: &str,
    project_id: &str,
    safe_name: &str,
    decoded: &[u8],
    force: bool,
    request_id: &str,
) -> Result<(Vec<String>, Vec<String>), Response> {
    let mut synced_spec_keys = Vec::new();
    let mut synced_asset_slots = Vec::new();
    let lower_name = safe_name.to_ascii_lowercase();
    let now_ms = Utc::now().timestamp_millis();

    let Ok(mut conn) = state.registry.pool().connection() else {
        return Ok((synced_spec_keys, synced_asset_slots));
    };
    let _ = ensure_v43_tables(&conn);

    // Case 1: Markdown / CSS / Text Brand & Product Spec Documents
    if lower_name.ends_with(".md") || lower_name.ends_with(".css") || lower_name.ends_with(".txt") {
        let Ok(raw_text) = std::str::from_utf8(decoded) else {
            return Ok((synced_spec_keys, synced_asset_slots));
        };
        let target_spec = if lower_name.contains("brand")
            || lower_name == "02_brand_identity.md"
            || lower_name == "brand_identity.md"
        {
            Some(CanonicalSpecKey::BRAND_IDENTITY)
        } else if lower_name.contains("token")
            || lower_name.ends_with(".css")
            || lower_name == "04_design_tokens.md"
            || lower_name == "design_tokens.md"
        {
            Some(CanonicalSpecKey::DESIGN_TOKENS)
        } else if lower_name.contains("blueprint")
            || lower_name == "blueprint.md"
            || lower_name == "03_ux_flow.md"
        {
            Some(CanonicalSpecKey::UX_FLOW)
        } else if lower_name == "surface_specs.md" || lower_name == "05_screen_specs.md" {
            Some(CanonicalSpecKey::SCREEN_SPECS)
        } else if lower_name == "data_contract.md" || lower_name == "06_data_contract.md" {
            Some(CanonicalSpecKey::DATA_CONTRACT)
        } else if lower_name == "pattern_library.md" || lower_name == "07_component_registry.md" {
            Some(CanonicalSpecKey::COMPONENT_REGISTRY)
        } else if lower_name == "craft_and_interaction.md"
            || lower_name == "08_interaction_states.md"
        {
            Some(CanonicalSpecKey::INTERACTION_STATES)
        } else if lower_name == "qa_and_binding.md" || lower_name == "09_qa_acceptance.md" {
            Some(CanonicalSpecKey::QA_ACCEPTANCE)
        } else if lower_name.contains("brief")
            || lower_name.contains("prd")
            || lower_name == "project_context.md"
            || lower_name == "01_product_brief.md"
        {
            Some(CanonicalSpecKey::PRODUCT_BRIEF)
        } else {
            None
        };

        if let Some(spec_key) = target_spec {
            if let Ok(tx) = conn.transaction_with_behavior(TransactionBehavior::Immediate) {
                let mut existing_assets = Vec::new();
                if let Ok(mut stmt) = tx.prepare(
                    "SELECT id, tenant_id, project_id, asset_slot, display_mode_id,
                            relative_path, mime_type, byte_size, sha256_hex,
                            provenance_status, constraints_json, created_at, updated_at
                     FROM project_brand_assets
                     WHERE tenant_id = ?1 AND project_id = ?2
                     ORDER BY display_mode_id ASC, asset_slot ASC",
                ) {
                    if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
                        Ok(ProjectBrandAssetDto {
                            id: r.get(0)?,
                            tenant_id: r.get(1)?,
                            project_id: r.get(2)?,
                            asset_slot: r.get(3)?,
                            display_mode_id: r.get(4)?,
                            relative_path: r.get(5)?,
                            mime_type: r.get(6)?,
                            byte_size: r.get(7)?,
                            sha256_hex: r.get(8)?,
                            provenance_status: r.get(9)?,
                            constraints_json: r.get(10)?,
                            created_at: r.get(11)?,
                            updated_at: r.get(12)?,
                        })
                    }) {
                        existing_assets = rows.filter_map(Result::ok).collect();
                    }
                }

                let final_md = match spec_key {
                    CanonicalSpecKey::BRAND_IDENTITY => {
                        let modes = infer_modes_from_brand_input(raw_text);
                        render_brand_identity_with_asset_matrix(
                            Some(raw_text),
                            &modes,
                            &existing_assets,
                        )
                    }
                    CanonicalSpecKey::DESIGN_TOKENS => {
                        let base_doc = if lower_name.ends_with(".css") {
                            format!(
                                "# 04 · Design Tokens & Contrast\n\n- [CONFIRMED] Imported CSS tokens from `{safe_name}`\n\n```css\n{}\n```\n",
                                raw_text.trim()
                            )
                        } else {
                            raw_text.to_string()
                        };
                        let existing_02: Option<String> = tx
                            .query_row(
                                "SELECT content_markdown FROM hidden_spec_documents
                                 WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '02_BRAND_IDENTITY'",
                                params![tenant_id, project_id],
                                |r| r.get(0),
                            )
                            .optional()
                            .ok()
                            .flatten();
                        let modes = existing_02
                            .as_deref()
                            .map(infer_modes_from_brand_input)
                            .filter(|m| !m.is_empty())
                            .unwrap_or_else(|| vec!["light".to_string(), "night".to_string()]);
                        ensure_design_tokens_modes_markdown(Some(&base_doc), &modes)
                    }
                    _ => raw_text.to_string(),
                };

                if let Err((msg, details)) = check_confirmed_spec_overwrite_guard(
                    &tx,
                    tenant_id,
                    project_id,
                    spec_key.hidden_spec_key(),
                    &final_md,
                    force,
                ) {
                    return Err(err_resp(
                        StatusCode::CONFLICT,
                        "SPEC_OVERWRITE_GUARD",
                        &msg,
                        Some("contentBase64"),
                        Some(details),
                        request_id.to_string(),
                    ));
                }

                upsert_hidden_spec_doc_tx(&tx, tenant_id, project_id, spec_key, &final_md, now_ms)
                    .and_then(|()| {
                        upsert_project_spec_mirror_tx(&tx, project_id, spec_key, &final_md, now_ms)
                    })
                    .map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_WRITE_FAILED",
                            &format!("Failed persisting synced spec to SQLite SSOT: {e}"),
                            None,
                            None,
                            request_id.to_string(),
                        )
                    })?;
                if tx.commit().is_ok() {
                    let _ = write_jailed_spec_doc_nofollow(canon_project_root, spec_key, &final_md);
                    synced_spec_keys.push(spec_key.as_str().to_string());
                }
            }
            let _ = SpecConstraintCompiler::compile_from_specs(
                &mut conn,
                canon_project_root,
                tenant_id,
                project_id,
                Vec::new(),
                now_ms,
            );
        }
        return Ok((synced_spec_keys, synced_asset_slots));
    }

    sync_uploaded_input_legacy_tail(
        &mut conn,
        canon_project_root,
        tenant_id,
        project_id,
        safe_name,
        decoded,
        now_ms,
        force,
        request_id,
        &mut synced_spec_keys,
        &mut synced_asset_slots,
    )?;
    Ok((synced_spec_keys, synced_asset_slots))
}

#[allow(dead_code)]
pub(crate) fn sync_uploaded_input_to_specs_and_brand_assets(
    state: &DaemonAppState,
    canon_project_root: &Path,
    tenant_id: &str,
    project_id: &str,
    safe_name: &str,
    decoded: &[u8],
) -> (Vec<String>, Vec<String>) {
    sync_uploaded_input_to_specs_and_brand_assets_checked(
        state,
        canon_project_root,
        tenant_id,
        project_id,
        safe_name,
        decoded,
        false,
        "internal",
    )
    .unwrap_or_default()
}

#[allow(clippy::too_many_arguments)]
fn sync_uploaded_input_legacy_tail(
    conn: &mut rusqlite::Connection,
    canon_project_root: &Path,
    tenant_id: &str,
    project_id: &str,
    safe_name: &str,
    decoded: &[u8],
    now_ms: i64,
    force_overwrite: bool,
    request_id: &str,
    synced_spec_keys: &mut Vec<String>,
    synced_asset_slots: &mut Vec<String>,
) -> Result<(), Response> {
    let lower_name = safe_name.to_ascii_lowercase();

    // Case 2: Binary Brand Logo / Favicon Images
    let looks_like_brand_asset = lower_name.contains("logo")
        || lower_name.contains("wordmark")
        || lower_name.contains("brand")
        || lower_name.contains("master")
        || lower_name.contains("favicon");
    if looks_like_brand_asset {
        if let Ok((mime_type, _ext, safe_bytes)) = validate_and_sanitize_brand_asset_bytes(decoded)
        {
            let asset_slot = if lower_name.contains("favicon") {
                "favicon"
            } else {
                "logo-primary"
            };
            let rel_path = format!(".cowok-design/brand-assets/{safe_name}");
            let mut tx_committed = false;
            if let Ok(tx) = conn.transaction_with_behavior(TransactionBehavior::Immediate) {
                let existing_02: Option<String> = tx
                    .query_row(
                        "SELECT content_markdown FROM hidden_spec_documents
                         WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '02_BRAND_IDENTITY'",
                        params![tenant_id, project_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                let target_modes: Vec<String> =
                    if lower_name.contains("night") || lower_name.contains("dark") {
                        vec!["night".to_string()]
                    } else if lower_name.contains("light") {
                        vec!["light".to_string()]
                    } else {
                        let inferred = existing_02
                            .as_deref()
                            .map(infer_modes_from_brand_input)
                            .unwrap_or_default();
                        if inferred.is_empty() {
                            vec!["light".to_string(), "night".to_string()]
                        } else {
                            inferred
                        }
                    };
                let sha = sha256_hex(&safe_bytes);
                let byte_size = safe_bytes.len() as i64;
                if !force_overwrite {
                    for mode_id in &target_modes {
                        let existing_asset_guard: Option<(i64, String)> = tx
                            .query_row(
                                "SELECT byte_size, provenance_status FROM project_brand_assets
                                 WHERE tenant_id = ?1 AND project_id = ?2 AND asset_slot = ?3 AND display_mode_id = ?4",
                                params![tenant_id, project_id, asset_slot, mode_id],
                                |r| Ok((r.get(0)?, r.get(1)?)),
                            )
                            .optional()
                            .unwrap_or(None);
                        if let Some((old_bytes, prev_prov)) = existing_asset_guard {
                            if prev_prov.eq_ignore_ascii_case("CONFIRMED")
                                && old_bytes >= 64
                                && byte_size.saturating_mul(2) < old_bytes
                            {
                                return Err(err_resp(
                                    StatusCode::CONFLICT,
                                    "SPEC_OVERWRITE_GUARD",
                                    "Refusing to overwrite CONFIRMED brand asset with >50% smaller payload without force=true.",
                                    Some("contentBase64"),
                                    Some(serde_json::json!({
                                        "reason": "SHRINK_OVER_50_PERCENT",
                                        "assetSlot": asset_slot,
                                        "displayModeId": mode_id,
                                        "existingBytes": old_bytes,
                                        "incomingBytes": byte_size,
                                    })),
                                    request_id.to_string(),
                                ));
                            }
                        }
                    }
                }
                let constraints_json = serde_json::json!({
                    "minClearspacePx": 8,
                    "minWidthPx": 24,
                    "declaredModes": target_modes,
                })
                .to_string();
                for mode_id in &target_modes {
                    tx.execute(
                        "INSERT INTO project_brand_assets (
                            id, tenant_id, project_id, asset_slot, display_mode_id,
                            relative_path, mime_type, byte_size, sha256_hex,
                            provenance_status, constraints_json, created_at, updated_at
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'CONFIRMED', ?10, ?11, ?11)
                         ON CONFLICT(tenant_id, project_id, asset_slot, display_mode_id) DO UPDATE SET
                            relative_path = excluded.relative_path,
                            mime_type = excluded.mime_type,
                            byte_size = excluded.byte_size,
                            sha256_hex = excluded.sha256_hex,
                            provenance_status = excluded.provenance_status,
                            constraints_json = excluded.constraints_json,
                            updated_at = excluded.updated_at",
                        params![
                            Uuid::new_v4().to_string(),
                            tenant_id,
                            project_id,
                            asset_slot,
                            mode_id,
                            rel_path,
                            mime_type,
                            byte_size,
                            sha,
                            constraints_json,
                            now_ms,
                        ],
                    )
                    .map_err(|e| {
                        err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "DB_WRITE_FAILED",
                            &format!("Failed persisting project_brand_assets: {e}"),
                            None,
                            None,
                            request_id.to_string(),
                        )
                    })?;
                }
                let all_assets: Vec<ProjectBrandAssetDto> = tx
                    .prepare(
                        "SELECT id, tenant_id, project_id, asset_slot, display_mode_id,
                                relative_path, mime_type, byte_size, sha256_hex,
                                provenance_status, constraints_json, created_at, updated_at
                         FROM project_brand_assets
                         WHERE tenant_id = ?1 AND project_id = ?2
                         ORDER BY display_mode_id ASC, asset_slot ASC",
                    )
                    .and_then(|mut st| {
                        st.query_map(params![tenant_id, project_id], |r| {
                            Ok(ProjectBrandAssetDto {
                                id: r.get(0)?,
                                tenant_id: r.get(1)?,
                                project_id: r.get(2)?,
                                asset_slot: r.get(3)?,
                                display_mode_id: r.get(4)?,
                                relative_path: r.get(5)?,
                                mime_type: r.get(6)?,
                                byte_size: r.get(7)?,
                                sha256_hex: r.get(8)?,
                                provenance_status: r.get(9)?,
                                constraints_json: r.get(10)?,
                                created_at: r.get(11)?,
                                updated_at: r.get(12)?,
                            })
                        })?
                        .collect::<Result<Vec<_>, _>>()
                    })
                    .unwrap_or_default();
                let mut final_modes: BTreeSet<String> = target_modes.into_iter().collect();
                for m in extract_declared_modes_from_assets(&all_assets) {
                    final_modes.insert(m);
                }
                let declared_modes: Vec<String> = final_modes.into_iter().collect();
                let brand_md = render_brand_identity_with_asset_matrix(
                    existing_02.as_deref(),
                    &declared_modes,
                    &all_assets,
                );
                if let Err((msg, details)) = check_confirmed_spec_overwrite_guard(
                    &tx,
                    tenant_id,
                    project_id,
                    "02_BRAND_IDENTITY",
                    &brand_md,
                    force_overwrite,
                ) {
                    return Err(err_resp(
                        StatusCode::CONFLICT,
                        "SPEC_OVERWRITE_GUARD",
                        &msg,
                        Some("contentMarkdown"),
                        Some(details),
                        request_id.to_string(),
                    ));
                }
                upsert_hidden_spec_doc_tx(
                    &tx,
                    tenant_id,
                    project_id,
                    CanonicalSpecKey::BRAND_IDENTITY,
                    &brand_md,
                    now_ms,
                )
                .and_then(|()| {
                    upsert_project_spec_mirror_tx(
                        &tx,
                        project_id,
                        CanonicalSpecKey::BRAND_IDENTITY,
                        &brand_md,
                        now_ms,
                    )
                })
                .map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "DB_WRITE_FAILED",
                        &format!("Failed syncing 02_BRAND_IDENTITY: {e}"),
                        None,
                        None,
                        request_id.to_string(),
                    )
                })?;
                write_jailed_brand_asset_nofollow(canon_project_root, safe_name, &safe_bytes)
                    .map_err(|e| {
                        err_resp(
                            StatusCode::FORBIDDEN,
                            "PATH_TRAVERSAL_DENIED",
                            &format!("Failed writing brand asset inside O_NOFOLLOW jail: {e}"),
                            Some("fileName"),
                            None,
                            request_id.to_string(),
                        )
                    })?;
                tx.commit().map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "DB_WRITE_FAILED",
                        &format!("Failed committing legacy brand asset tx: {e}"),
                        None,
                        None,
                        request_id.to_string(),
                    )
                })?;
                tx_committed = true;
                write_jailed_spec_doc_nofollow(
                    canon_project_root,
                    CanonicalSpecKey::BRAND_IDENTITY,
                    &brand_md,
                )
                .map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "SPEC_SYNC_DISK_FAILED",
                        &format!("Failed mirroring 02_BRAND_IDENTITY.md to workspace disk: {e}"),
                        None,
                        None,
                        request_id.to_string(),
                    )
                })?;
                synced_spec_keys.push(CanonicalSpecKey::BRAND_IDENTITY.as_str().to_string());
                synced_asset_slots.push(asset_slot.to_string());
            }
            if tx_committed {
                let _ = SpecConstraintCompiler::compile_from_specs(
                    conn,
                    canon_project_root,
                    tenant_id,
                    project_id,
                    Vec::new(),
                    now_ms,
                );
            }
        }
    }

    Ok(())
}

/// `POST /api/v1/projects/:id/inputs/upload` — Persists project reference files into `.cowok-design/inputs/`.
pub async fn handle_upload_project_input_file(
    State(state): State<DaemonAppState>,
    AxumPath(project_id_raw): AxumPath<String>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Err(resp) = require_editor_role(verified, &request_id) {
        return resp;
    }
    if body.len() > (MAX_BRAND_ASSET_BYTES * 2) {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Upload payload exceeds ceiling",
            Some("body"),
            None,
            request_id,
        );
    }
    let req: ProjectInputUploadRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid project input upload payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let safe_name = match sanitize_project_input_filename(&req.file_name) {
        Ok(name) => name,
        Err(msg) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_FILENAME",
                msg,
                Some("fileName"),
                None,
                request_id,
            );
        }
    };
    let decoded = match base64::engine::general_purpose::STANDARD.decode(req.content_base64.trim())
    {
        Ok(bytes) => bytes,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_BASE64",
                "contentBase64 is not valid base64",
                Some("contentBase64"),
                None,
                request_id,
            );
        }
    };
    if decoded.len() > MAX_BRAND_ASSET_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Decoded project input file exceeds 10 MiB limit",
            Some("contentBase64"),
            None,
            request_id,
        );
    }

    let (tenant_id, project_id, canon_project_root) = match verify_project_scope_and_tenant(
        &state,
        &project_id_raw,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(tuple) => tuple,
        Err(resp) => return resp,
    };

    let force_overwrite = req.force
        || headers
            .get("x-cowok-force-overwrite")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"));
    let size_bytes = decoded.len();
    let sha256 = format!("{:x}", Sha256::digest(&decoded));
    let safe_name_clone = safe_name.clone();
    let req_id_clone = request_id.clone();
    let state_clone = state.clone();

    let res = tokio::task::spawn_blocking(move || {
        let prev_input_bytes: Option<Vec<u8>> = (|| {
            let root_fd = fs_jail::open_dir_abs_nofollow(&canon_project_root).ok()?;
            let cowok_fd =
                fs_jail::open_child_dir_fd_nofollow(&root_fd, OsStr::new(".cowok-design"))
                    .ok()??;
            let inputs_fd =
                fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("inputs")).ok()??;
            fs_jail::read_file_in_dir_fd(
                &inputs_fd,
                OsStr::new(&safe_name_clone),
                MAX_BRAND_ASSET_BYTES,
            )
            .ok()
        })();
        let (synced_spec_keys, synced_asset_slots) =
            sync_uploaded_input_to_specs_and_brand_assets_checked(
                &state_clone,
                &canon_project_root,
                &tenant_id,
                &project_id,
                &safe_name_clone,
                &decoded,
                force_overwrite,
                &req_id_clone,
            )?;
        let rel_path = write_jailed_cowok_subdir_file_nofollow(
            &canon_project_root,
            "inputs",
            &safe_name_clone,
            &decoded,
        )
        .map_err(|e| {
            err_resp(
                StatusCode::FORBIDDEN,
                "PATH_TRAVERSAL_DENIED",
                &format!("Failed writing project input file inside O_NOFOLLOW jail: {e}"),
                Some("fileName"),
                None,
                req_id_clone.clone(),
            )
        })?;
        if let Err(err) = super::project_inputs_routes::index_project_input_bytes_into_fts5(
            &state_clone,
            &tenant_id,
            &project_id,
            &rel_path,
            &safe_name_clone,
            &decoded,
        ) {
            eprintln!("[project-inputs] FTS5 indexing failed on upload for '{rel_path}': {err}");
            if let Some(prev_bytes) = prev_input_bytes {
                let _ = write_jailed_cowok_subdir_file_nofollow(
                    &canon_project_root,
                    "inputs",
                    &safe_name_clone,
                    &prev_bytes,
                );
            } else if let Ok(root_fd) = fs_jail::open_dir_abs_nofollow(&canon_project_root) {
                if let Ok(Some(cowok_fd)) =
                    fs_jail::open_child_dir_fd_nofollow(&root_fd, OsStr::new(".cowok-design"))
                {
                    if let Ok(Some(inputs_fd)) =
                        fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("inputs"))
                    {
                        let _ = fs_jail::remove_rel_file_in_dir_fd(
                            &inputs_fd,
                            Path::new(&safe_name_clone),
                        );
                    }
                }
            }
            return Err(err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FTS5_INDEX_FAILED",
                &format!("Failed indexing uploaded project input file: {err}"),
                Some("fileName"),
                None,
                req_id_clone,
            ));
        }
        Ok((rel_path, synced_spec_keys, synced_asset_slots))
    })
    .await;

    match res {
        Ok(Ok((rel_path, synced_spec_keys, synced_asset_slots))) => ok_resp(
            StatusCode::CREATED,
            ProjectInputUploadResponseData {
                file_name: safe_name,
                rel_path,
                size_bytes,
                sha256,
                synced_spec_keys,
                synced_asset_slots,
            },
            request_id,
        ),
        Ok(Err(resp)) => resp,
        Err(_) => err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Project input upload worker failed unexpectedly",
            None,
            None,
            request_id,
        ),
    }
}

/// Exposes all Story 17.3 Brand Asset Ingest, Spec Constraint Compiler & Design Exception Waiver routes.
/// Coordinator mounts this router inside `crates/harness-daemon/src/routes/mod.rs` / `legacy_router.rs`.
pub fn brand_assets_and_waivers_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/projects/:id/assets/ingest",
            post(handle_ingest_brand_asset),
        )
        .route(
            "/api/v1/projects/:id/inputs",
            get(super::project_inputs_routes::handle_list_project_inputs),
        )
        .route(
            "/api/v1/projects/:id/inputs/import-folder",
            post(super::project_inputs_routes::handle_import_project_input_folder),
        )
        .route(
            "/api/v1/projects/:id/inputs/upload",
            post(handle_upload_project_input_file),
        )
        .route(
            "/api/v1/projects/:id/inputs/search",
            get(super::project_inputs_routes::handle_search_project_inputs),
        )
        .route(
            "/api/v1/projects/:id/inputs/:file_name",
            get(super::project_inputs_routes::handle_read_project_input_file)
                .delete(super::project_inputs_routes::handle_delete_project_input_file),
        )
        .route(
            "/api/v1/constraints/compile-from-spec",
            post(handle_compile_constraints_from_spec),
        )
        .route(
            "/api/v1/projects/:id/waivers",
            post(handle_create_design_waiver).get(handle_list_design_waivers),
        )
}
