// @story 05.6
// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

use axum::{
    body::Bytes,
    extract::{Extension, RawQuery, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use domain::HarnessError;
use html_forge::{
    compute_sha256_hex, default_popular_deck_catalog, default_popular_fe_catalog,
    extract_fe_data_contract, is_valid_theme_mode_id, render_fe_data_contract_ts,
    render_tokenized_brand_preview, scan_sketch_components, BrandPreviewBundle, BrandProposalV1,
    FeDataContractDraft, HtmlForgeError, PopularComponentAuditItem, SketchPageInput,
    MAX_THEME_MODES,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use spec_registry::locks::is_valid_ssot_portal;
use uuid::Uuid;

use super::fs_jail;
use super::legacy_specs::verify_anti_idor_with_caller;
use super::DaemonAppState;
use crate::daemon_auth::{is_valid_superadmin_bearer, LegacyAuthKind, VerifiedLegacyIngress};

const MAX_BODY_BYTES: usize = 512 * 1024;
const ALLOWED_ENTRY_MODES: &[&str] = &[
    "GREENFIELD",
    "ADD_FEATURE",
    "REVAMP",
    "MICRO_POLISH",
    "DECK_FROM_APP",
    "NEW_DELIVERABLE",
    "UPDATE_ACTIVE_DELIVERABLE",
    "PROMOTE_TO_PROJECT_T1",
];

pub(crate) const CANONICAL_HIDDEN_SPECS: &[(&str, &str)] = &[
    ("01_PRODUCT_BRIEF", "01 · Product Brief & Goals"),
    ("02_BRAND_IDENTITY", "02 · Brand Identity & Theme Modes"),
    ("03_UX_FLOW", "03 · UX Flow & Navigation"),
    ("04_DESIGN_TOKENS", "04 · Design Tokens & Contrast"),
    ("05_SCREEN_SPECS", "05 · Screen Specifications"),
    ("06_DATA_CONTRACT", "06 · FE Data Contract"),
    ("07_COMPONENT_REGISTRY", "07 · Component Registry"),
    ("08_INTERACTION_STATES", "08 · Interaction & Sub-States"),
    ("09_QA_ACCEPTANCE", "09 · Acceptance & Heritage"),
];

pub const V25_FALLBACK_DDL: &str = include_str!(
    "../../../spec-registry/migrations/V25__story_05_6_brand_proposals_and_heritage_packs.sql"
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GenerateBrandProposalsRequest {
    project_id: String,
    #[serde(default)]
    reference_apps: Vec<String>,
    theme_modes: Vec<String>,
    #[serde(default = "default_locale")]
    locale: String,
    #[serde(default)]
    active_mode_id: Option<String>,
    #[serde(default)]
    selected_proposal_id: Option<String>,
    #[serde(default)]
    active_screen_id: Option<String>,
    #[serde(default)]
    sketch_pages: Vec<SketchPageInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrandPreviewBundleResponse {
    #[serde(flatten)]
    pub bundle: BrandPreviewBundle,
    #[serde(default)]
    pub needs_first_screen: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrandProposalsResponseData {
    pub project_id: String,
    pub requested_modes: Vec<String>,
    pub active_mode_id: String,
    pub selected_proposal_id: String,
    pub proposals: Vec<BrandProposalV1>,
    pub preview_bundle: BrandPreviewBundleResponse,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScanComponentsRequest {
    project_id: String,
    #[serde(default = "default_portal_id")]
    portal_id: String,
    #[serde(default = "default_surface")]
    surface: String,
    #[serde(default)]
    sketch_htmls: Vec<String>,
    #[serde(default)]
    selected_kinds: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanComponentsResponseData {
    pub project_id: String,
    pub portal_id: String,
    pub extracted_kinds: Vec<String>,
    pub audit_items: Vec<PopularComponentAuditItem>,
    pub detected_count: usize,
    pub suggested_count: usize,
    pub not_needed_count: usize,
    pub synced_to_registry_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeDataContractResponseData {
    pub draft: FeDataContractDraft,
    pub draft_ts_source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disk_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevealSpecsFolderRequest {
    pub project_id: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealSpecsFolderResponseData {
    pub opened: bool,
    pub relative_path: String,
    pub specs_dir: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HiddenSpecDocumentDto {
    pub spec_key: String,
    pub title: String,
    pub revision: i64,
    pub content_sha256: String,
    pub content_markdown: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PutHiddenSpecRequest {
    project_id: String,
    spec_key: String,
    content_markdown: String,
    expected_revision: i64,
    #[serde(default, alias = "capsuleId")]
    capsule_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateHeritagePackRequest {
    source_project_id: String,
    name: String,
    #[serde(default = "default_entry_mode")]
    entry_mode: String,
    #[serde(default = "default_json_object")]
    brand_identity: serde_json::Value,
    #[serde(default = "default_json_object")]
    component_registry: serde_json::Value,
    #[serde(default = "default_json_object")]
    presentation_theme: serde_json::Value,
    theme_modes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeritageDesignPackDto {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub source_project_id: String,
    pub entry_mode: String,
    pub brand_identity: serde_json::Value,
    pub component_registry: serde_json::Value,
    pub presentation_theme: serde_json::Value,
    pub theme_modes: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UxPatternItemDto {
    pub pattern_id: String,
    pub name: String,
    pub category: String,
    #[serde(default)]
    pub rationale: String,
    #[serde(default = "default_true")]
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UxPatternsStateDto {
    pub project_id: String,
    pub selected_navigation: String,
    pub patterns: Vec<UxPatternItemDto>,
    pub revision: i64,
    pub locked_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PutUxPatternsRequest {
    project_id: String,
    selected_navigation: String,
    #[serde(default)]
    patterns: Vec<UxPatternItemDto>,
}

fn default_true() -> bool {
    true
}

fn default_locale() -> String {
    "vi".to_string()
}

pub(crate) fn default_portal_id() -> String {
    "studio-workspace".to_string()
}

pub(crate) fn resolve_active_ssot_portal(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    requested: &str,
) -> String {
    let trimmed = requested.trim();
    if !trimmed.is_empty() && trimmed != "studio-workspace" {
        return trimmed.to_string();
    }
    if let Ok(Some(p)) = conn
        .query_row(
            "SELECT portal_id FROM app_shell_locks
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id, project_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        if is_valid_ssot_portal(&p) {
            return p;
        }
    }
    if let Ok(Some(p)) = conn
        .query_row(
            "SELECT portal_id FROM component_patterns
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id, project_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        if is_valid_ssot_portal(&p) {
            return p;
        }
    }
    if let Ok(Some(kind)) = conn
        .query_row(
            "SELECT kind FROM deliverable_capsules
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id, project_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        let mapped = match kind.as_str() {
            "website" => "MarketingWeb",
            "deck" => "Presentation",
            _ => "TenantAdmin",
        };
        if is_valid_ssot_portal(mapped) {
            return mapped.to_string();
        }
    }
    spec_registry::locks::ALLOWED_SSOT_PORTALS
        .get(1)
        .copied()
        .unwrap_or("TenantAdmin")
        .to_string()
}

fn default_surface() -> String {
    "fe".to_string()
}

fn default_entry_mode() -> String {
    "GREENFIELD".to_string()
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

fn normalize_json_object(val: serde_json::Value) -> serde_json::Value {
    if val.is_object() {
        val
    } else {
        serde_json::json!({})
    }
}

fn parse_json_object_or_empty(raw: &str) -> serde_json::Value {
    serde_json::from_str::<serde_json::Value>(raw)
        .map(normalize_json_object)
        .unwrap_or_else(|_| serde_json::json!({}))
}

/// Verifies V25 tables exist (provisioned by `pool.rs` V25 migration), applying fallback DDL
/// only on unmigrated raw SQLite connections.
pub fn ensure_v25_tables(conn: &rusqlite::Connection) -> Result<(), rusqlite::Error> {
    let exists = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hidden_spec_documents'",
            [],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);
    if exists {
        return Ok(());
    }
    conn.execute_batch(V25_FALLBACK_DDL)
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

fn err_resp(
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

fn ok_resp<T: Serialize>(data: T, request_id: String) -> Response {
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

fn enforce_max_body_bytes(body: &Bytes, request_id: &str) -> Result<(), Response> {
    if body.len() > MAX_BODY_BYTES {
        return Err(err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds limit",
            Some("body"),
            None,
            request_id.to_string(),
        ));
    }
    Ok(())
}

fn map_html_forge_error(err: HtmlForgeError, default_field: &str, request_id: String) -> Response {
    match err {
        HtmlForgeError::MxssBlocked(detail) => err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CSS_SECURITY_BLOCKED",
            &format!("Unsafe HTML construct blocked: {detail}"),
            Some("sketchPages"),
            None,
            request_id,
        ),
        HtmlForgeError::CssTokenBlocked(detail) => err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CSS_SECURITY_BLOCKED",
            &format!("Unsafe CSS token blocked: {detail}"),
            Some("brandTokens"),
            None,
            request_id,
        ),
        HtmlForgeError::PayloadTooLarge { actual, max } => err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            &format!("HTML payload size {actual} exceeds {max} bytes"),
            Some("sketchPages"),
            None,
            request_id,
        ),
        HtmlForgeError::SlotTextTooLong { actual, max } => err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            &format!("Slot text length {actual} exceeds {max}"),
            Some("sketchPages"),
            None,
            request_id,
        ),
        other => err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            &other.to_string(),
            Some(default_field),
            None,
            request_id,
        ),
    }
}

fn require_caller<'a>(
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

fn require_write_role(verified: &VerifiedLegacyIngress, request_id: &str) -> Result<(), Response> {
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

fn percent_decode_query_component(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                if let (Some(h), Some(l)) = (hi, lo) {
                    out.push(((h << 4) | l) as u8);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_map(raw_query: Option<&str>) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Some(q) = raw_query else {
        return map;
    };
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(
                percent_decode_query_component(k),
                percent_decode_query_component(v),
            );
        }
    }
    map
}

fn resolve_tenant_for_project(
    state: &DaemonAppState,
    project_id: &str,
    headers: &HeaderMap,
    verified: &VerifiedLegacyIngress,
    request_id: &str,
) -> Result<String, Response> {
    let trimmed = project_id.trim();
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
    match verify_anti_idor_with_caller(&state.registry, project_uuid, headers, Some(verified)) {
        Ok(_) => {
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
                    params![trimmed],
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
            Ok(tenant_id)
        }
        Err(HarnessError::ProjectNotFound { .. }) => Err(err_resp(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found",
            Some("projectId"),
            None,
            request_id.to_string(),
        )),
        Err(_) => Err(err_resp(
            StatusCode::FORBIDDEN,
            "PROJECT_TENANT_MISMATCH",
            "Project access denied",
            Some("projectId"),
            None,
            request_id.to_string(),
        )),
    }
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

fn sanitize_ff_slug(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(40));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
        if out.len() >= 40 {
            break;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() || !trimmed.as_bytes()[0].is_ascii_alphanumeric() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn synthesize_project_flow_node_pages(
    project_name: &str,
    nodes: &[(String, String, String, String)],
) -> Vec<SketchPageInput> {
    let safe_project = escape_html_text(project_name.trim());
    nodes
        .iter()
        .enumerate()
        .map(|(idx, (screen_key, title, route_path, note))| {
            let clean_title = if title.trim().is_empty() {
                screen_key.trim()
            } else {
                title.trim()
            };
            let safe_title = escape_html_text(clean_title);
            let safe_route = escape_html_text(if route_path.trim().is_empty() {
                "/"
            } else {
                route_path.trim()
            });
            let trimmed_note = note.trim();
            let friendly_note = if trimmed_note.is_empty()
                || trimmed_note.starts_with("tier:")
                || trimmed_note.contains("severity:")
            {
                match idx % 3 {
                    0 => "Interactive workspace screen synchronized with active brand tokens and live flow transitions.",
                    1 => "Structured detail surface with contextual actions, live state indicators, and clean hierarchy.",
                    _ => "Focused user action flow optimized for clear visual scanning and keyboard efficiency.",
                }
            } else {
                trimmed_note
            };
            let safe_note = escape_html_text(friendly_note);
            let slug = sanitize_ff_slug(screen_key, &format!("screen-{idx}"));
            let page_role = match idx {
                0 => "hero",
                1 => "list_detail",
                2 => "action_form",
                _ => "screen",
            };
            let html = format!(
                "<!DOCTYPE html><html><head><style>\
                 *{{box-sizing:border-box;}}\
                 body{{margin:0;padding:12px;font-size:12px;line-height:1.45;}}\
                 .mini-shell{{display:flex;flex-direction:column;gap:10px;}}\
                 .mini-topbar{{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:var(--brand-radius,8px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);}}\
                 .mini-brand{{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:0.02em;color:var(--text-primary,#081E3A);}}\
                 .mini-dot{{width:8px;height:8px;border-radius:999px;background:var(--action-primary,#0057FF);display:inline-block;}}\
                 .mini-route{{font-size:10px;padding:2px 6px;border-radius:999px;border:1px solid var(--border-default,#E2DDD3);color:var(--text-secondary,#475569);background:var(--bg-canvas,#F7F5F0);}}\
                 .mini-hero{{padding:12px;border-radius:var(--brand-radius,8px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);display:flex;flex-direction:column;gap:6px;}}\
                 .mini-hero h1{{margin:0;font-size:15px;font-weight:700;letter-spacing:-0.01em;color:var(--text-primary,#081E3A);}}\
                 .mini-hero p{{margin:0;font-size:11.5px;color:var(--text-secondary,#475569);}}\
                 .mini-kpis{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}}\
                 .mini-kpi{{padding:8px 10px;border-radius:var(--brand-radius,8px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);}}\
                 .mini-kpi-label{{font-size:10px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-secondary,#475569);}}\
                 .mini-kpi-val{{font-size:14px;font-weight:700;color:var(--text-primary,#081E3A);margin-top:2px;}}\
                 .mini-form{{display:flex;gap:6px;align-items:center;}}\
                 .mini-form input{{flex:1;min-width:0;height:30px;padding:0 10px;font-size:11.5px;border-radius:var(--brand-radius,8px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-canvas,#F7F5F0);color:var(--text-primary,#081E3A);}}\
                 .mini-form button{{height:30px;padding:0 12px;font-size:11.5px;white-space:nowrap;}}\
                 </style></head><body><main class=\"mini-shell\" data-ff-id=\"stage-root-{slug}\">\
                 <div class=\"mini-topbar\" data-component-kind=\"app-topbar\"><span class=\"mini-brand\" data-ff-id=\"ff-project-eyebrow-{slug}\"><span class=\"mini-dot\"></span>{safe_project}</span><code class=\"mini-route\" data-ff-id=\"ff-screen-route-{slug}\">{safe_route}</code></div>\
                 <header class=\"mini-hero card\" data-component-kind=\"hero-header\"><h1 data-ff-id=\"ff-screen-title-{slug}\">{safe_title}</h1><p data-ff-id=\"ff-screen-note-{slug}\">{safe_note}</p></header>\
                 <div class=\"mini-kpis\"><div class=\"mini-kpi\"><div class=\"mini-kpi-label\">Status</div><div class=\"mini-kpi-val\">Active · Synced</div></div><div class=\"mini-kpi\"><div class=\"mini-kpi-label\">Surface Role</div><div class=\"mini-kpi-val\">{page_role}</div></div></div>\
                 <form class=\"mini-form\" data-ff-id=\"ff-screen-form-{slug}\"><input name=\"query\" placeholder=\"Search {safe_title}...\" /><button type=\"submit\" data-ff-id=\"ff-screen-cta-{slug}\">Open Screen</button></form>\
                 </main></body></html>"
            );
            SketchPageInput {
                screen_id: screen_key.clone(),
                title: clean_title.to_string(),
                page_role: page_role.to_string(),
                html,
            }
        })
        .collect()
}

pub(crate) fn sanitize_starter_brief(raw: &str) -> String {
    const FALLBACK: &str =
        "Create your first screen in the Flow or Sketch workspace to preview live project screens.";
    let mut cleaned_tokens: Vec<String> = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed == "---"
            || trimmed.starts_with("|:")
            || trimmed.starts_with("|:---")
            || trimmed.starts_with("| ---")
        {
            continue;
        }
        let mut s = trimmed.to_string();
        while let Some(start) = s.find("[fe-dag:") {
            if let Some(end_rel) = s[start..].find(']') {
                s.replace_range(start..=start + end_rel, " ");
            } else {
                break;
            }
        }
        let stripped = s
            .replace("##", " ")
            .replace('#', " ")
            .replace("**", "")
            .replace(['*', '`'], "")
            .replace("|", " ")
            .replace(":---", " ")
            .replace("---", " ");
        for word in stripped.split_whitespace() {
            if word.chars().all(|c| c == '-' || c == ':') {
                continue;
            }
            cleaned_tokens.push(word.to_string());
        }
    }
    let collapsed = cleaned_tokens.join(" ");
    let trimmed_final = collapsed.trim();
    if trimmed_final.is_empty() {
        return FALLBACK.to_string();
    }
    const MAX_BRIEF_CHARS: usize = 160;
    if trimmed_final.chars().count() <= MAX_BRIEF_CHARS {
        return trimmed_final.to_string();
    }
    let mut out = String::new();
    for word in trimmed_final.split_whitespace() {
        let next_len = if out.is_empty() {
            word.chars().count()
        } else {
            out.chars().count() + 1 + word.chars().count()
        };
        if next_len > MAX_BRIEF_CHARS - 1 {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    if out.is_empty() {
        trimmed_final
            .chars()
            .take(MAX_BRIEF_CHARS - 1)
            .collect::<String>()
            + "…"
    } else {
        format!("{out}…")
    }
}

fn synthesize_project_starter_page(project_name: &str, product_brief: &str) -> SketchPageInput {
    let resolved_name = if project_name.trim().is_empty() {
        "Untitled Project"
    } else {
        project_name.trim()
    };
    let clean_brief = sanitize_starter_brief(product_brief);
    let safe_name = escape_html_text(resolved_name);
    let safe_brief = escape_html_text(&clean_brief);
    let html = format!(
        "<!DOCTYPE html><html><head><style>\
         *{{box-sizing:border-box;}}\
         body{{margin:0;padding:16px;background:var(--bg-canvas,#F7F5F0);color:var(--text-primary,#081E3A);font-family:var(--brand-font-body,Inter,system-ui,sans-serif);font-size:13px;line-height:1.5;}}\
         main{{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:14px;}}\
         .starter-topbar{{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;border-radius:var(--brand-radius,10px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);}}\
         .starter-brand{{display:flex;align-items:center;gap:8px;font-weight:700;font-family:var(--brand-font-heading,Inter,system-ui,sans-serif);}}\
         .starter-dot{{width:10px;height:10px;border-radius:999px;background:var(--action-primary,#0057FF);display:inline-block;}}\
         .starter-pill{{font-size:11px;padding:3px 9px;border-radius:999px;border:1px solid var(--border-default,#E2DDD3);color:var(--text-secondary,#475569);background:var(--bg-canvas,#F7F5F0);}}\
         .starter-hero{{padding:18px;border-radius:var(--brand-radius,10px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);display:flex;flex-direction:column;gap:10px;}}\
         .starter-hero h1{{margin:0;font-size:20px;font-weight:700;font-family:var(--brand-font-heading,Inter,system-ui,sans-serif);letter-spacing:-0.01em;color:var(--text-primary,#081E3A);}}\
         .starter-hero p{{margin:0;font-size:13px;color:var(--text-secondary,#475569);max-width:68ch;}}\
         .starter-kpis{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;}}\
         .starter-kpi{{padding:12px 14px;border-radius:var(--brand-radius,10px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);}}\
         .starter-kpi-label{{font-size:10.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-secondary,#475569);}}\
         .starter-kpi-val{{font-size:16px;font-weight:700;color:var(--text-primary,#081E3A);margin-top:4px;}}\
         .starter-table{{width:100%;border-collapse:collapse;border-radius:var(--brand-radius,10px);overflow:hidden;border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);font-size:12px;}}\
         .starter-table th,.starter-table td{{text-align:left;padding:9px 12px;border-bottom:1px solid var(--border-default,#E2DDD3);}}\
         .starter-table th{{font-size:11px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-secondary,#475569);background:var(--bg-canvas,#F7F5F0);}}\
         .starter-form{{display:flex;gap:8px;align-items:center;padding:12px 14px;border-radius:var(--brand-radius,10px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-surface,#FFFDFC);}}\
         .starter-form input{{flex:1;min-width:0;height:34px;padding:0 12px;font-size:12.5px;border-radius:var(--brand-radius,8px);border:1px solid var(--border-default,#E2DDD3);background:var(--bg-canvas,#F7F5F0);color:var(--text-primary,#081E3A);}}\
         .starter-form button{{height:34px;padding:0 14px;font-size:12.5px;font-weight:600;border:none;border-radius:var(--brand-radius,8px);background:var(--action-primary,#0057FF);color:var(--action-primary-text,#FFFFFF);cursor:pointer;white-space:nowrap;}}\
         </style></head><body><main data-ff-id=\"stage-root\">\
         <header class=\"starter-topbar\" data-component-kind=\"app-topbar\"><span class=\"starter-brand\"><span class=\"starter-dot\"></span>{safe_name}</span><span class=\"starter-pill\">WCAG AA · Token Preview</span></header>\
         <section class=\"card starter-hero\" data-component-kind=\"project-starter\"><h1 data-ff-id=\"ff-project-title\">{safe_name}</h1><p data-ff-id=\"ff-project-brief\">{safe_brief}</p></section>\
         <section class=\"starter-kpis\" data-component-kind=\"metric-grid\">\
         <div class=\"starter-kpi\"><div class=\"starter-kpi-label\">Active Flows</div><div class=\"starter-kpi-val\">Live Token Sync</div></div>\
         <div class=\"starter-kpi\"><div class=\"starter-kpi-label\">Contrast Gate</div><div class=\"starter-kpi-val\">WCAG AA 4.5:1</div></div>\
         <div class=\"starter-kpi\"><div class=\"starter-kpi-label\">Workspace Mode</div><div class=\"starter-kpi-val\">Spec-Bound UI</div></div>\
         </section>\
         <table class=\"starter-table\" data-component-kind=\"data-table\"><thead><tr><th>Surface</th><th>Token Binding</th><th>Status</th></tr></thead><tbody>\
         <tr><td>Primary Shell</td><td>--bg-canvas / --bg-surface</td><td>Active</td></tr>\
         <tr><td>Interactive CTA</td><td>--action-primary</td><td>Verified</td></tr>\
         <tr><td>Typography Hierarchy</td><td>Heading / Body Scale</td><td>Ready</td></tr>\
         </tbody></table>\
         <form class=\"starter-form\" data-ff-id=\"ff-starter-action-form\"><input name=\"screenTitle\" placeholder=\"First screen name\" /><button type=\"submit\" data-ff-id=\"ff-starter-primary-btn\">Create First Screen</button></form>\
         </main></body></html>"
    );
    SketchPageInput {
        screen_id: "project-starter".into(),
        title: resolved_name.to_string(),
        page_role: "hero".into(),
        html,
    }
}

/// Loads saved project sketch pages from `screen_artifact_patches`, falling back to authentic
/// project `flow_nodes`, or a project-contextual starter preview (`needs_first_screen = true`).
pub(crate) fn load_project_sketch_pages(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
) -> (Vec<SketchPageInput>, bool) {
    load_project_sketch_pages_for_portal(conn, tenant_id, project_id, None)
}

pub(crate) fn load_project_sketch_pages_for_portal(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
) -> (Vec<SketchPageInput>, bool) {
    load_project_sketch_pages_with_limit_in_session(
        conn, tenant_id, project_id, portal_key, None, 32,
    )
}

pub fn load_project_sketch_pages_for_portal_in_session(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
    session_id: Option<&str>,
) -> (Vec<SketchPageInput>, bool) {
    load_project_sketch_pages_with_limit_in_session(
        conn, tenant_id, project_id, portal_key, session_id, 32,
    )
}

fn screen_patches_has_session_col(conn: &rusqlite::Connection) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('screen_artifact_patches') WHERE name = 'session_id'",
        [],
        |r| r.get::<_, i64>(0),
    )
    .unwrap_or(0)
        > 0
}

pub(crate) fn load_project_sketch_pages_with_limit_in_session(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    portal_key: Option<&str>,
    session_id: Option<&str>,
    limit: i64,
) -> (Vec<SketchPageInput>, bool) {
    let page_limit = limit.clamp(1, 512);
    let norm_portal = portal_key
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .and_then(|s| flow_graph::models::validate_portal_key(s).ok());
    let norm_session = session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let has_session_col = screen_patches_has_session_col(conn);
    let session_null_clause = if has_session_col {
        " AND session_id IS NULL"
    } else {
        ""
    };
    let use_session_col = norm_session.is_some() && has_session_col;
    let patch_rows: Vec<SketchPageInput> = match norm_portal.as_deref() {
        Some(pk) if pk != "default" => {
            let escaped = pk
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            let like_pat = format!("{escaped}::%");
            let prefix = format!("{pk}::");
            if let Some(ref sid_filter) = norm_session.filter(|_| use_session_col) {
                match conn.prepare(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (
                                   PARTITION BY screen_id
                                   ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                               ) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id LIKE ?3 ESCAPE '\\'
                          AND (session_id = ?4 OR session_id IS NULL)
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?5",
                ) {
                    Ok(mut stmt) => match stmt.query_map(
                        params![tenant_id, project_id, like_pat, sid_filter, page_limit],
                        |r| {
                            let raw_sid: String = r.get(0)?;
                            let clean_sid =
                                raw_sid.strip_prefix(&prefix).unwrap_or(&raw_sid).to_string();
                            let html: String = r.get(1)?;
                            Ok(SketchPageInput {
                                title: clean_sid.clone(),
                                screen_id: clean_sid,
                                page_role: String::new(),
                                html,
                            })
                        },
                    ) {
                        Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                        Err(e) => {
                            eprintln!("[cognitive_studio] query screen_artifact_patches (portal={pk}, session) failed: {e}");
                            Vec::new()
                        }
                    },
                    Err(e) => {
                        eprintln!("[cognitive_studio] prepare screen_artifact_patches (portal={pk}, session) failed: {e}");
                        Vec::new()
                    }
                }
            } else {
                let sql_portal = format!(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (PARTITION BY screen_id ORDER BY ast_revision DESC, rowid DESC) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id LIKE ?3 ESCAPE '\\'{session_null_clause}
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?4"
                );
                match conn.prepare(&sql_portal) {
                    Ok(mut stmt) => match stmt.query_map(
                        params![tenant_id, project_id, like_pat, page_limit],
                        |r| {
                            let raw_sid: String = r.get(0)?;
                            let clean_sid = raw_sid
                                .strip_prefix(&prefix)
                                .unwrap_or(&raw_sid)
                                .to_string();
                            let html: String = r.get(1)?;
                            Ok(SketchPageInput {
                                title: clean_sid.clone(),
                                screen_id: clean_sid,
                                page_role: String::new(),
                                html,
                            })
                        },
                    ) {
                        Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                        Err(e) => {
                            eprintln!("[cognitive_studio] query screen_artifact_patches (portal={pk}) failed: {e}");
                            Vec::new()
                        }
                    },
                    Err(e) => {
                        eprintln!("[cognitive_studio] prepare screen_artifact_patches (portal={pk}) failed: {e}");
                        Vec::new()
                    }
                }
            }
        }
        Some(_) => {
            if let Some(ref sid_filter) = norm_session.filter(|_| use_session_col) {
                match conn.prepare(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (
                                   PARTITION BY screen_id
                                   ORDER BY CASE WHEN session_id = ?3 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                               ) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2 AND instr(screen_id, '::') = 0
                          AND (session_id = ?3 OR session_id IS NULL)
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?4",
                ) {
                    Ok(mut stmt) => match stmt.query_map(params![tenant_id, project_id, sid_filter, page_limit], |r| {
                        let sid: String = r.get(0)?;
                        let html: String = r.get(1)?;
                        Ok(SketchPageInput {
                            title: sid.clone(),
                            screen_id: sid,
                            page_role: String::new(),
                            html,
                        })
                    }) {
                        Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                        Err(e) => {
                            eprintln!("[cognitive_studio] query screen_artifact_patches (default, session) failed: {e}");
                            Vec::new()
                        }
                    },
                    Err(e) => {
                        eprintln!("[cognitive_studio] prepare screen_artifact_patches (default, session) failed: {e}");
                        Vec::new()
                    }
                }
            } else {
                let sql_def = format!(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (PARTITION BY screen_id ORDER BY ast_revision DESC, rowid DESC) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2 AND instr(screen_id, '::') = 0{session_null_clause}
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?3"
                );
                match conn.prepare(&sql_def) {
                    Ok(mut stmt) => {
                        match stmt.query_map(params![tenant_id, project_id, page_limit], |r| {
                            let sid: String = r.get(0)?;
                            let html: String = r.get(1)?;
                            Ok(SketchPageInput {
                                title: sid.clone(),
                                screen_id: sid,
                                page_role: String::new(),
                                html,
                            })
                        }) {
                            Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                            Err(e) => {
                                eprintln!("[cognitive_studio] query screen_artifact_patches (default) failed: {e}");
                                Vec::new()
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!("[cognitive_studio] prepare screen_artifact_patches (default) failed: {e}");
                        Vec::new()
                    }
                }
            }
        }
        None => {
            if let Some(ref sid_filter) = norm_session.filter(|_| use_session_col) {
                match conn.prepare(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (
                                   PARTITION BY screen_id
                                   ORDER BY CASE WHEN session_id = ?3 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC
                               ) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2
                          AND (session_id = ?3 OR session_id IS NULL)
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?4",
                ) {
                    Ok(mut stmt) => match stmt.query_map(params![tenant_id, project_id, sid_filter, page_limit], |r| {
                        let sid: String = r.get(0)?;
                        let html: String = r.get(1)?;
                        Ok(SketchPageInput {
                            title: sid.clone(),
                            screen_id: sid,
                            page_role: String::new(),
                            html,
                        })
                    }) {
                        Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                        Err(e) => {
                            eprintln!("[cognitive_studio] query screen_artifact_patches (all, session) failed: {e}");
                            Vec::new()
                        }
                    },
                    Err(e) => {
                        eprintln!("[cognitive_studio] prepare screen_artifact_patches (all, session) failed: {e}");
                        Vec::new()
                    }
                }
            } else {
                let sql_all = format!(
                    "WITH ranked AS (
                        SELECT screen_id, html_snapshot, created_at,
                               ROW_NUMBER() OVER (PARTITION BY screen_id ORDER BY ast_revision DESC, rowid DESC) AS rn
                        FROM screen_artifact_patches
                        WHERE tenant_id = ?1 AND project_id = ?2{session_null_clause}
                     )
                     SELECT screen_id, html_snapshot FROM ranked WHERE rn = 1 ORDER BY created_at DESC LIMIT ?3"
                );
                match conn.prepare(&sql_all) {
                    Ok(mut stmt) => {
                        match stmt.query_map(params![tenant_id, project_id, page_limit], |r| {
                            let sid: String = r.get(0)?;
                            let html: String = r.get(1)?;
                            Ok(SketchPageInput {
                                title: sid.clone(),
                                screen_id: sid,
                                page_role: String::new(),
                                html,
                            })
                        }) {
                            Ok(it) => it.flatten().filter(|p| !p.html.trim().is_empty()).collect(),
                            Err(e) => {
                                eprintln!("[cognitive_studio] query screen_artifact_patches (all) failed: {e}");
                                Vec::new()
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!(
                            "[cognitive_studio] prepare screen_artifact_patches (all) failed: {e}"
                        );
                        Vec::new()
                    }
                }
            }
        }
    };
    if !patch_rows.is_empty() {
        return (patch_rows, false);
    }

    let (project_name, product_brief) = match conn
        .query_row(
            "SELECT name, product_brief
             FROM projects
             WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![project_id, tenant_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
    {
        Ok(Some(pair)) => pair,
        Ok(None) => ("Untitled Project".to_string(), String::new()),
        Err(e) => {
            eprintln!("[cognitive_studio] load_project_sketch_pages project lookup failed: {e}");
            ("Untitled Project".to_string(), String::new())
        }
    };

    let norm_session = session_id.map(str::trim).filter(|s| !s.is_empty());
    let scoped_graph_id: Option<String> = norm_portal.as_deref().and_then(|pk| {
        if let Some(sid) = norm_session {
            match conn
                .query_row(
                    "SELECT id FROM flow_graphs
                     WHERE tenant_id = ?1 AND project_id = ?2 AND session_id = ?3 AND portal_key = ?4
                     ORDER BY updated_at DESC, id ASC LIMIT 1",
                    params![tenant_id, project_id, sid, pk],
                    |r| r.get(0),
                )
                .optional()
            {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("[cognitive_studio] load_project_sketch_pages session flow_graphs lookup failed: {e}");
                    None
                }
            }
        } else {
            match conn
                .query_row(
                    "SELECT id FROM flow_graphs
                     WHERE tenant_id = ?1 AND project_id = ?2 AND portal_key = ?3
                     ORDER BY updated_at DESC, id ASC LIMIT 1",
                    params![tenant_id, project_id, pk],
                    |r| r.get(0),
                )
                .optional()
            {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("[cognitive_studio] load_project_sketch_pages flow_graphs lookup failed: {e}");
                    None
                }
            }
        }
    });
    let flow_nodes: Vec<(String, String, String, String)> = match scoped_graph_id {
        Some(gid) => match conn.prepare(
            "SELECT screen_key, title, route_path, COALESCE(note, '')
             FROM flow_nodes
             WHERE tenant_id = ?1 AND project_id = ?2 AND graph_id = ?3
             ORDER BY updated_at DESC
             LIMIT ?4",
        ) {
            Ok(mut stmt) => match stmt
                .query_map(params![tenant_id, project_id, gid, page_limit], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                }) {
                Ok(it) => it.flatten().collect(),
                Err(e) => {
                    eprintln!("[cognitive_studio] query flow_nodes (scoped) failed: {e}");
                    Vec::new()
                }
            },
            Err(e) => {
                eprintln!("[cognitive_studio] prepare flow_nodes (scoped) failed: {e}");
                Vec::new()
            }
        },
        None if norm_portal.is_some() => Vec::new(),
        None => match conn.prepare(
            "SELECT screen_key, title, route_path, COALESCE(note, '')
             FROM flow_nodes
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC
             LIMIT ?3",
        ) {
            Ok(mut stmt) => match stmt.query_map(params![tenant_id, project_id, page_limit], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            }) {
                Ok(it) => it.flatten().collect(),
                Err(e) => {
                    eprintln!("[cognitive_studio] query flow_nodes (all) failed: {e}");
                    Vec::new()
                }
            },
            Err(e) => {
                eprintln!("[cognitive_studio] prepare flow_nodes (all) failed: {e}");
                Vec::new()
            }
        },
    };

    if !flow_nodes.is_empty() {
        return (
            synthesize_project_flow_node_pages(&project_name, &flow_nodes),
            false,
        );
    }

    (
        vec![synthesize_project_starter_page(
            &project_name,
            &product_brief,
        )],
        true,
    )
}

fn extract_body_inner(html: &str) -> &str {
    let lower = html.to_ascii_lowercase();
    if let Some(open_idx) = lower.find("<body") {
        if let Some(gt_rel) = lower[open_idx..].find('>') {
            let start = open_idx + gt_rel + 1;
            if let Some(close_rel) = lower[start..].find("</body>") {
                return &html[start..start + close_rel];
            }
            return &html[start..];
        }
    }
    html
}

pub(crate) fn combine_project_pages_for_fe_contract(pages: &[SketchPageInput]) -> String {
    let mut combined = String::from("<!DOCTYPE html><html><head></head><body>");
    for page in pages {
        combined.push_str(extract_body_inner(&page.html));
        combined.push('\n');
    }
    combined.push_str("</body></html>");
    combined
}

fn validate_jailed_abs_dir(dir: &Path) -> Result<(), HarnessError> {
    let raw = dir.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') || !dir.is_absolute() {
        return Err(HarnessError::PathTraversalDenied {
            path: raw.into_owned(),
        });
    }
    if dir.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(HarnessError::PathTraversalDenied {
            path: raw.into_owned(),
        });
    }
    Ok(())
}

fn sync_project_specs_in_tx(
    tx: &rusqlite::Transaction<'_>,
    project_id: &str,
    hidden_spec_key: &str,
    content_markdown: &str,
    now_ms: i64,
) -> Result<(), rusqlite::Error> {
    let Ok(canonical_key) = domain::CanonicalSpecKey::parse_hidden_key(hidden_spec_key) else {
        return Ok(());
    };
    let canonical_spec_key = canonical_key.as_str();
    let file_path = format!(".cowok-design/specs/{canonical_spec_key}");
    let sha = compute_sha256_hex(content_markdown.as_bytes());
    let summary_digest = spec_registry::compute_summary_digest(
        canonical_key,
        &sha,
        "cognitive_studio",
        "hidden_spec_sync",
        None,
        None,
    );
    let existing: Option<(String, i64, String)> = tx
        .query_row(
            "SELECT id, version, status FROM project_specs WHERE project_id = ?1 AND spec_key = ?2",
            params![project_id, canonical_spec_key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match existing {
        Some((id, ver, status)) => {
            tx.execute(
                "UPDATE project_specs
                 SET file_path = ?1,
                     status = ?2,
                     version = ?3,
                     content_sha256 = ?4,
                     summary_digest = ?5,
                     updated_at = ?6
                 WHERE id = ?7",
                params![file_path, status, ver + 1, sha, summary_digest, now_ms, id],
            )?;
        }
        None => {
            let prov_json = serde_json::json!({
                "origin": "cognitive_studio",
                "actor": "cognitive_studio",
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
                    canonical_spec_key,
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

fn map_hidden_key_to_tier2_deliverable_key(hidden_spec_key: &str) -> Option<&'static str> {
    match normalize_hidden_spec_key(hidden_spec_key)? {
        "03_UX_FLOW" => Some("BLUEPRINT.md"),
        "05_SCREEN_SPECS" => Some("SURFACE_SPECS.md"),
        "06_DATA_CONTRACT" => Some("DATA_CONTRACT.md"),
        "08_INTERACTION_STATES" => Some("CRAFT_AND_INTERACTION.md"),
        "09_QA_ACCEPTANCE" => Some("QA_AND_BINDING.md"),
        _ => None,
    }
}

/// 3-way Spec SSOT Reconciliation (`hidden_spec_documents` <-> `project_specs` <-> `deliverable_spec_documents`):
/// keeps Tier-1 hidden specs, normalized `project_specs`, and active Tier-2 capsule specs in lockstep.
pub fn reconcile_three_way_spec_ssot_in_tx(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    spec_key_or_alias: &str,
    content_markdown: &str,
    capsule_id_opt: Option<&str>,
    now_ms: i64,
) -> Result<i64, rusqlite::Error> {
    let canonical_hidden_key =
        normalize_hidden_spec_key(spec_key_or_alias).unwrap_or(spec_key_or_alias);
    let current_rev: i64 = tx
        .query_row(
            "SELECT revision FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = ?3",
            params![tenant_id, project_id, canonical_hidden_key],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let next_rev = current_rev + 1;
    let sha = compute_sha256_hex(content_markdown.as_bytes());
    tx.execute(
        "INSERT INTO hidden_spec_documents (
            id, tenant_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        ON CONFLICT(tenant_id, project_id, spec_key)
        DO UPDATE SET revision = excluded.revision, content_sha256 = excluded.content_sha256,
                      content_markdown = excluded.content_markdown, updated_at = excluded.updated_at",
        params![
            Uuid::new_v4().to_string(),
            tenant_id,
            project_id,
            canonical_hidden_key,
            next_rev,
            sha,
            content_markdown,
            now_ms
        ],
    )?;
    sync_project_specs_in_tx(
        tx,
        project_id,
        canonical_hidden_key,
        content_markdown,
        now_ms,
    )?;

    if let Some(tier2_key) = map_hidden_key_to_tier2_deliverable_key(canonical_hidden_key) {
        let has_deliverable_specs: bool = tx
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'deliverable_spec_documents'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)
            > 0;
        if has_deliverable_specs {
            let target_capsule_id: Option<String> =
                match capsule_id_opt.map(str::trim).filter(|s| !s.is_empty()) {
                    Some(cid) => {
                        let owned_cid: Option<String> = tx
                            .query_row(
                                "SELECT id FROM deliverable_capsules
                             WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3
                             LIMIT 1",
                                params![cid, tenant_id, project_id],
                                |r| r.get::<_, String>(0),
                            )
                            .optional()?;
                        if owned_cid.is_none() {
                            return Err(rusqlite::Error::QueryReturnedNoRows);
                        }
                        owned_cid
                    }
                    None => {
                        let mut stmt = tx.prepare(
                            "SELECT id FROM deliverable_capsules
                         WHERE tenant_id = ?1 AND project_id = ?2
                         LIMIT 2",
                        )?;
                        let ids: Vec<String> = stmt
                            .query_map(params![tenant_id, project_id], |r| r.get::<_, String>(0))?
                            .collect::<Result<Vec<_>, _>>()?;
                        if ids.len() == 1 {
                            ids.into_iter().next()
                        } else {
                            None
                        }
                    }
                };
            if let Some(cid) = target_capsule_id {
                tx.execute(
                    "INSERT INTO deliverable_spec_documents (
                        id, tenant_id, capsule_id, project_id, spec_key, revision, content_sha256, content_markdown, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)
                    ON CONFLICT(tenant_id, capsule_id, spec_key)
                    DO UPDATE SET revision = deliverable_spec_documents.revision + 1,
                                  content_sha256 = excluded.content_sha256,
                                  content_markdown = excluded.content_markdown,
                                  updated_at = excluded.updated_at",
                    params![
                        Uuid::new_v4().to_string(),
                        tenant_id,
                        cid,
                        project_id,
                        tier2_key,
                        sha,
                        content_markdown,
                        now_ms
                    ],
                )?;
            }
        }
    }
    Ok(next_rev)
}

pub(crate) fn upsert_hidden_spec_in_tx(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    spec_key: &str,
    content_markdown: &str,
    now_ms: i64,
) -> Result<i64, rusqlite::Error> {
    reconcile_three_way_spec_ssot_in_tx(
        tx,
        tenant_id,
        project_id,
        spec_key,
        content_markdown,
        None,
        now_ms,
    )
}

fn ensure_project_specs_dir_fd(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
) -> Option<(PathBuf, std::os::fd::OwnedFd)> {
    let workspace_root: Option<String> = conn
        .query_row(
            "SELECT workspace_root FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![project_id, tenant_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let ws_str = workspace_root.filter(|s| !s.trim().is_empty())?;
    let ws_path = PathBuf::from(ws_str.trim());
    if validate_jailed_abs_dir(&ws_path).is_err() {
        return None;
    }
    let ws_fd = fs_jail::open_dir_abs_nofollow(&ws_path).ok()?;
    let cowok_fd = fs_jail::ensure_child_dir_fd(&ws_fd, OsStr::new(".cowok-design"), 0o700).ok()?;
    let specs_fd = fs_jail::ensure_child_dir_fd(&cowok_fd, OsStr::new("specs"), 0o700).ok()?;
    let specs_dir = ws_path.join(".cowok-design").join("specs");
    Some((specs_dir, specs_fd))
}

pub(crate) fn mirror_hidden_spec_to_workspace(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    spec_key: &str,
    markdown: &str,
) -> bool {
    if spec_title_for_key(spec_key).is_none() {
        return false;
    }
    let Some((_, specs_fd)) = ensure_project_specs_dir_fd(conn, tenant_id, project_id) else {
        eprintln!(
            "[cognitive_studio] skipped workspace mirror for {spec_key} (project={project_id}): jailed specs dir unavailable"
        );
        return false;
    };
    let file_name = format!("{spec_key}.md");
    if let Err(err) = fs_jail::write_file_in_dir_fd(
        &specs_fd,
        OsStr::new(&file_name),
        markdown.as_bytes(),
        0o600,
    ) {
        eprintln!(
            "[cognitive_studio] failed mirroring {file_name} to workspace for project={project_id}: {err}"
        );
        return false;
    }
    true
}

fn mirror_fe_contract_to_workspace(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    draft_ts_source: &str,
) -> Option<String> {
    let (_, specs_fd) = ensure_project_specs_dir_fd(conn, tenant_id, project_id)?;
    fs_jail::write_file_in_dir_fd(
        &specs_fd,
        OsStr::new("fe-data-contract.draft.ts"),
        draft_ts_source.as_bytes(),
        0o600,
    )
    .ok()?;
    Some(".cowok-design/specs/fe-data-contract.draft.ts".to_string())
}

fn render_brand_identity_markdown(
    selected: &BrandProposalV1,
    requested_modes: &[String],
    active_mode: &str,
) -> String {
    format!(
        "# 02 · Brand Identity & Theme Modes\n\n\
         - **Proposal ID:** `{}`\n\
         - **Brand Name:** {}\n\
         - **Active Mode:** `{}`\n\
         - **Theme Modes:** {}\n\
         - **Inspiration Refs:** {}\n\
         - **Font Pairing:** heading=`{}`, body=`{}`, mono=`{}`\n\
         - **Rationale:** {}\n",
        selected.id,
        selected.brand_name,
        active_mode,
        requested_modes.join(", "),
        selected.inspiration_refs.join(", "),
        selected.font_pairing.heading,
        selected.font_pairing.body,
        selected.font_pairing.mono,
        selected.rationale
    )
}

fn render_design_tokens_markdown(selected: &BrandProposalV1, active_mode: &str) -> String {
    let mut out = format!(
        "# 04 · Design Tokens & Contrast\n\n- **Proposal ID:** `{}`\n- **Active Mode:** `{}`\n",
        selected.id, active_mode
    );
    for mode in &selected.theme_modes {
        out.push_str(&format!(
            "\n## Mode `{}` (WCAG AA: {})\n",
            mode.mode_id, mode.wcag_aa_verified
        ));
        for (k, v) in &mode.tokens {
            out.push_str(&format!("- `{k}`: `{v}`\n"));
        }
    }
    out
}

fn render_component_registry_markdown(
    portal_id: &str,
    items: &[PopularComponentAuditItem],
) -> String {
    let mut out = format!(
        "# 07 · Component Registry\n\n- **Portal:** `{portal_id}`\n\n## Selected Components\n"
    );
    for item in items.iter().filter(|i| i.selected) {
        let reason = item
            .reason
            .as_deref()
            .unwrap_or("Extracted from Phase 1 Sketch");
        out.push_str(&format!("- `{}`: {}\n", item.component_kind, reason));
    }
    out
}

fn extract_first_hex_color(line: &str) -> Option<String> {
    let mut rest = line;
    while let Some(pos) = rest.find('#') {
        let cand: String = rest[pos..]
            .chars()
            .take_while(|ch| *ch == '#' || ch.is_ascii_hexdigit())
            .collect();
        if cand.len() == 7 || cand.len() == 4 {
            return Some(cand);
        }
        rest = &rest[pos + 1..];
    }
    None
}

fn extract_backtick_after(line: &str, marker: &str) -> Option<String> {
    let idx = line.find(marker)?;
    let rest = &line[idx + marker.len()..];
    let end = rest.find('`')?;
    let val = rest[..end].trim();
    if val.is_empty() {
        None
    } else {
        Some(val.to_string())
    }
}

fn extract_markdown_h2_section(md: &str, heading: &str) -> Option<String> {
    let start = md.find(heading)?;
    let after_heading = start + heading.len();
    let end = md[after_heading..]
        .find("\n## ")
        .map(|rel| after_heading + rel)
        .unwrap_or(md.len());
    let section = md[start..end].trim();
    if section.is_empty() {
        None
    } else {
        Some(section.to_string())
    }
}

fn remove_markdown_h2_section(md: &str, heading: &str) -> String {
    let Some(start) = md.find(heading) else {
        return md.to_string();
    };
    let after_heading = start + heading.len();
    let end = md[after_heading..]
        .find("\n## ")
        .map(|rel| after_heading + rel + 1)
        .unwrap_or(md.len());
    let mut out = String::with_capacity(md.len());
    out.push_str(md[..start].trim_end());
    let tail = md[end..].trim_start();
    if !tail.is_empty() {
        if !out.is_empty() {
            out.push_str("\n\n");
        }
        out.push_str(tail);
    }
    out
}

fn seed_brand_studio_from_project_specs_and_assets(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
) -> html_forge::brand_studio::SpecBrandSeed {
    let mut brand_seed = html_forge::brand_studio::SpecBrandSeed::default();

    if let Ok(name) = conn.query_row(
        "SELECT name FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
        params![project_id, tenant_id],
        |r| r.get::<_, String>(0),
    ) {
        brand_seed.project_name = name;
    }

    // 1. Seed from DESIGN_TOKENS / 04_DESIGN_TOKENS (accent/surface hex + per-mode token overrides)
    if let Ok(tokens_md) = conn.query_row(
        "SELECT content_markdown FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2
           AND spec_key IN ('DESIGN_TOKENS', 'DESIGN_TOKENS.md', '04_DESIGN_TOKENS', '04_DESIGN_TOKENS.md')
         ORDER BY updated_at DESC LIMIT 1",
        params![tenant_id, project_id],
        |r| r.get::<_, String>(0),
    ) {
        let mut active_mode_id: Option<String> = None;
        for line in tokens_md.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("## Mode `") {
                active_mode_id =
                    extract_backtick_after(trimmed, "## Mode `").map(|m| m.to_ascii_lowercase());
                continue;
            }
            if trimmed.starts_with("## ") {
                active_mode_id = None;
            }
            if line.contains("--action-primary") && brand_seed.confirmed_accent_hex.is_none() {
                brand_seed.confirmed_accent_hex = extract_first_hex_color(line);
            }
            if line.contains("--bg-surface") && brand_seed.confirmed_surface_hex.is_none() {
                brand_seed.confirmed_surface_hex = extract_first_hex_color(line);
            }
            if let Some(ref mode_id) = active_mode_id {
                if let Some(tok_name) = extract_backtick_after(trimmed, "- `") {
                    if tok_name.starts_with("--") {
                        let sep = format!("`{tok_name}`: `");
                        if let Some(tok_val) = extract_backtick_after(trimmed, &sep) {
                            if tok_val.starts_with('#') {
                                brand_seed
                                    .mode_token_overrides
                                    .entry(mode_id.clone())
                                    .or_default()
                                    .insert(tok_name, tok_val);
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Seed from BRAND_IDENTITY / 02_BRAND_IDENTITY (font pairings, confirmed accent/surface hints)
    if let Ok(brand_md) = conn.query_row(
        "SELECT content_markdown FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2
           AND spec_key IN ('BRAND_IDENTITY', 'BRAND_IDENTITY.md', '02_BRAND_IDENTITY', '02_BRAND_IDENTITY.md')
         ORDER BY updated_at DESC LIMIT 1",
        params![tenant_id, project_id],
        |r| r.get::<_, String>(0),
    ) {
        for line in brand_md.lines() {
            let lower = line.to_ascii_lowercase();
            if brand_seed.font_heading.is_none() {
                brand_seed.font_heading = extract_backtick_after(line, "heading=`");
            }
            if brand_seed.font_body.is_none() {
                brand_seed.font_body = extract_backtick_after(line, "body=`");
            }
            if brand_seed.font_mono.is_none() {
                brand_seed.font_mono = extract_backtick_after(line, "mono=`");
            }
            if brand_seed.confirmed_accent_hex.is_none()
                && (lower.contains("accent") || lower.contains("primary"))
            {
                brand_seed.confirmed_accent_hex = extract_first_hex_color(line);
            }
            if brand_seed.confirmed_surface_hex.is_none()
                && (lower.contains("surface") || lower.contains("background"))
            {
                brand_seed.confirmed_surface_hex = extract_first_hex_color(line);
            }
        }
    }

    // 3. Seed from V43 project_brand_assets (scoped strictly by tenant_id + project_id)
    if let Ok(mut stmt) = conn.prepare(
        "SELECT display_mode_id, constraints_json
         FROM project_brand_assets
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY updated_at DESC",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for (mode_id, cfg_raw) in rows.flatten() {
                if let Ok(cfg) = serde_json::from_str::<serde_json::Value>(&cfg_raw) {
                    if brand_seed.confirmed_accent_hex.is_none() {
                        if let Some(hex) = cfg
                            .get("accentHex")
                            .or_else(|| cfg.get("primaryHex"))
                            .and_then(|v| v.as_str())
                            .and_then(extract_first_hex_color)
                        {
                            brand_seed.confirmed_accent_hex = Some(hex);
                        }
                    }
                    if brand_seed.confirmed_surface_hex.is_none() {
                        if let Some(hex) = cfg
                            .get("surfaceHex")
                            .and_then(|v| v.as_str())
                            .and_then(extract_first_hex_color)
                        {
                            brand_seed.confirmed_surface_hex = Some(hex);
                        }
                    }
                    if let Some(mode_hex) = cfg
                        .get("accentHex")
                        .and_then(|v| v.as_str())
                        .and_then(extract_first_hex_color)
                    {
                        brand_seed
                            .mode_token_overrides
                            .entry(mode_id.to_ascii_lowercase())
                            .or_default()
                            .entry("--action-primary".to_string())
                            .or_insert(mode_hex);
                    }
                }
            }
        }
    }

    brand_seed
}

fn extract_design_system_slug_from_tokens_md(md: &str) -> Option<String> {
    for line in md.lines() {
        let trimmed = line.trim();
        if trimmed.contains("awesome-design-md") {
            if let Some(slug) = extract_backtick_after(trimmed, "(`") {
                if !slug.trim().is_empty() {
                    return Some(slug.trim().to_string());
                }
            }
        }
        if trimmed.starts_with("# Design Tokens — ") {
            if let (Some(open), Some(close)) = (trimmed.rfind('('), trimmed.rfind(')')) {
                if open + 1 < close {
                    let candidate = trimmed[open + 1..close].trim();
                    if !candidate.is_empty() {
                        return Some(candidate.to_string());
                    }
                }
            }
        }
    }
    None
}

fn find_ds_by_query(query: &str) -> Option<&'static super::design_systems::DesignSystemEntry> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return None;
    }
    let idx = super::design_systems::load_design_system_index();
    idx.items
        .iter()
        .find(|it| it.slug.eq_ignore_ascii_case(&q) || it.title.to_ascii_lowercase() == q)
        .or_else(|| {
            idx.items.iter().find(|it| {
                it.title.to_ascii_lowercase().contains(&q)
                    || it.slug.to_ascii_lowercase().contains(&q)
            })
        })
}

fn resolve_linked_design_system(
    conn: Option<&rusqlite::Connection>,
    tenant_id: &str,
    project_id: &str,
    reference_apps: &[String],
) -> (
    Option<&'static super::design_systems::DesignSystemEntry>,
    bool,
) {
    for raw in reference_apps {
        if let Some(found) = find_ds_by_query(raw) {
            return (Some(found), true);
        }
    }
    if reference_apps.is_empty() {
        if let Some(c) = conn {
            if let Ok(tokens_md) = c.query_row(
                "SELECT content_markdown FROM hidden_spec_documents
                 WHERE tenant_id = ?1 AND project_id = ?2
                   AND spec_key IN ('DESIGN_TOKENS', 'DESIGN_TOKENS.md', '04_DESIGN_TOKENS', '04_DESIGN_TOKENS.md')
                 ORDER BY updated_at DESC LIMIT 1",
                params![tenant_id, project_id],
                |r| r.get::<_, String>(0),
            ) {
                if let Some(slug) = extract_design_system_slug_from_tokens_md(&tokens_md) {
                    if let Some(found) = find_ds_by_query(&slug) {
                        return (Some(found), false);
                    }
                }
            }
        }
    }
    (None, false)
}

fn insert_mode_token_if_hex(
    map: &mut std::collections::BTreeMap<String, String>,
    key: &str,
    raw: Option<&str>,
) {
    if let Some(hex) = raw.and_then(extract_first_hex_color) {
        map.insert(key.to_string(), hex);
    }
}

fn hex_rel_luminance(hex: &str) -> Option<f64> {
    let h = hex.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let ch = |i: usize| -> Option<f64> {
        let v = u8::from_str_radix(&h[i..i + 2], 16).ok()? as f64 / 255.0;
        Some(if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        })
    };
    Some(0.2126 * ch(0)? + 0.7152 * ch(2)? + 0.0722 * ch(4)?)
}

fn ensure_visible_border_hex(
    surface_hex: Option<&str>,
    hairline_hex: Option<&str>,
) -> Option<String> {
    let clean_hairline = hairline_hex.and_then(extract_first_hex_color);
    let Some(surface) = surface_hex.and_then(extract_first_hex_color) else {
        return clean_hairline;
    };
    let Some(surf_lum) = hex_rel_luminance(&surface) else {
        return clean_hairline;
    };
    if let Some(ref hl) = clean_hairline {
        if let Some(hl_lum) = hex_rel_luminance(hl) {
            if (surf_lum - hl_lum).abs() >= 0.035 {
                return Some(hl.clone());
            }
        }
    }
    Some(if surf_lum < 0.35 {
        "#4B505B".to_string()
    } else {
        "#CDD2DA".to_string()
    })
}

fn is_safe_px_radius(raw: &str) -> bool {
    let t = raw.trim();
    if let Some(num) = t.strip_suffix("px") {
        num.parse::<f64>()
            .map(|v| (0.0..=999.0).contains(&v))
            .unwrap_or(false)
    } else {
        false
    }
}

fn promote_active_screen_first(pages: &mut Vec<SketchPageInput>, active_screen_id: Option<&str>) {
    let Some(target_raw) = active_screen_id
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "default")
    else {
        return;
    };
    let target = target_raw.to_ascii_lowercase();
    if let Some(pos) = pages.iter().position(|p| {
        let sid = p.screen_id.to_ascii_lowercase();
        sid == target || sid.rsplit("::").next() == Some(target.as_str())
    }) {
        if pos > 0 {
            let item = pages.remove(pos);
            pages.insert(0, item);
        }
    }
}

fn populate_brand_seed_from_design_system(
    brand_seed: &mut html_forge::brand_studio::SpecBrandSeed,
    ds: &super::design_systems::DesignSystemEntry,
    explicit_ds_request: bool,
) {
    let ds_accent = ds
        .palette
        .primary_hex
        .as_deref()
        .or(ds.palette.accent_hex.as_deref())
        .and_then(extract_first_hex_color);
    let ds_surface = ds
        .palette
        .surface_hex
        .as_deref()
        .or(ds.palette.background_hex.as_deref())
        .and_then(extract_first_hex_color);
    if explicit_ds_request {
        if let Some(hex) = ds_accent {
            brand_seed.confirmed_accent_hex = Some(hex);
        }
        if let Some(hex) = ds_surface {
            brand_seed.confirmed_surface_hex = Some(hex);
        }
        brand_seed.mode_token_overrides.clear();
        for (mode_id, mp) in &ds.palette.mode_palettes {
            let mut m = std::collections::BTreeMap::new();
            insert_mode_token_if_hex(&mut m, "--bg-canvas", Some(mp.background_hex.as_str()));
            insert_mode_token_if_hex(&mut m, "--bg-surface", Some(mp.surface_hex.as_str()));
            insert_mode_token_if_hex(&mut m, "--text-primary", Some(mp.text_hex.as_str()));
            insert_mode_token_if_hex(&mut m, "--text-secondary", mp.muted_hex.as_deref());
            if let Some(border_hex) =
                ensure_visible_border_hex(Some(mp.surface_hex.as_str()), mp.hairline_hex.as_deref())
            {
                m.insert("--border-default".to_string(), border_hex);
            }
            insert_mode_token_if_hex(&mut m, "--action-primary", Some(mp.primary_hex.as_str()));
            if let Some(sec_hex) = ds
                .palette
                .accent_hex
                .as_deref()
                .and_then(extract_first_hex_color)
            {
                m.insert("--action-secondary".to_string(), sec_hex);
            }
            if let Some(btn_r) = ds
                .component_tokens
                .get("button-primary")
                .and_then(|t| t.get("rounded"))
                .or_else(|| ds.rounded_tokens.get("md"))
                .filter(|r| is_safe_px_radius(r))
            {
                m.insert("--brand-btn-radius".to_string(), btn_r.trim().to_string());
            }
            if let Some(card_r) = ds
                .rounded_tokens
                .get("card")
                .or_else(|| ds.rounded_tokens.get("lg"))
                .filter(|r| is_safe_px_radius(r))
            {
                m.insert("--brand-card-radius".to_string(), card_r.trim().to_string());
            }
            insert_mode_token_if_hex(&mut m, "--text-on-accent", Some(mp.on_primary_hex.as_str()));
            insert_mode_token_if_hex(
                &mut m,
                "--action-primary-fg",
                Some(mp.on_primary_hex.as_str()),
            );
            if !m.is_empty() {
                brand_seed
                    .mode_token_overrides
                    .insert(mode_id.to_ascii_lowercase(), m);
            }
        }
        if !ds.typography.heading_font.trim().is_empty() {
            brand_seed.font_heading = Some(ds.typography.heading_font.clone());
        }
        if !ds.typography.body_font.trim().is_empty() {
            brand_seed.font_body = Some(ds.typography.body_font.clone());
        }
        if let Some(ref mono) = ds.typography.mono_font {
            if !mono.trim().is_empty() {
                brand_seed.font_mono = Some(mono.clone());
            }
        }
    } else {
        if brand_seed.confirmed_accent_hex.is_none() {
            brand_seed.confirmed_accent_hex = ds_accent;
        }
        if brand_seed.confirmed_surface_hex.is_none() {
            brand_seed.confirmed_surface_hex = ds_surface;
        }
        if brand_seed.font_heading.is_none() && !ds.typography.heading_font.trim().is_empty() {
            brand_seed.font_heading = Some(ds.typography.heading_font.clone());
        }
        if brand_seed.font_body.is_none() && !ds.typography.body_font.trim().is_empty() {
            brand_seed.font_body = Some(ds.typography.body_font.clone());
        }
    }
}

/// `POST /api/v1/cognitive/brand-proposals`
pub async fn handle_post_brand_proposals(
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
    if let Err(resp) = require_write_role(verified, &request_id) {
        return resp;
    }
    if let Err(resp) = enforce_max_body_bytes(&body, &request_id) {
        return resp;
    }
    let req: GenerateBrandProposalsRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid brand proposals payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    let conn_seed = state.registry.pool().connection().ok();
    let mut brand_seed = if let Some(ref c) = conn_seed {
        seed_brand_studio_from_project_specs_and_assets(c, &tenant_id, &req.project_id)
    } else {
        html_forge::brand_studio::SpecBrandSeed::default()
    };
    let (resolved_ds, explicit_ds_request) = resolve_linked_design_system(
        conn_seed.as_deref(),
        &tenant_id,
        &req.project_id,
        &req.reference_apps,
    );
    let mut effective_refs = req.reference_apps.clone();
    if let Some(ds) = resolved_ds {
        populate_brand_seed_from_design_system(&mut brand_seed, ds, explicit_ds_request);
        if !explicit_ds_request && effective_refs.is_empty() {
            effective_refs.push(ds.title.clone());
        }
    }
    let proposals = match html_forge::brand_studio::generate_spec_driven_brand_proposals(
        &brand_seed,
        &effective_refs,
        &req.theme_modes,
        &req.locale,
    ) {
        Ok(p) => p,
        Err(e) => return map_html_forge_error(e, "themeModes", request_id),
    };

    let active_mode = req
        .active_mode_id
        .as_deref()
        .unwrap_or(&req.theme_modes[0])
        .to_string();
    let selected = req
        .selected_proposal_id
        .as_deref()
        .and_then(|id| proposals.iter().find(|p| p.id == id))
        .unwrap_or(&proposals[0]);

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }
    let (mut pages, needs_first_screen) = if req.sketch_pages.is_empty() {
        load_project_sketch_pages(&conn, &tenant_id, &req.project_id)
    } else {
        (req.sketch_pages.clone(), false)
    };
    promote_active_screen_first(&mut pages, req.active_screen_id.as_deref());
    let preview_bundle = match render_tokenized_brand_preview(&pages, selected, &active_mode) {
        Ok(b) => BrandPreviewBundleResponse {
            bundle: b,
            needs_first_screen,
        },
        Err(e) => return map_html_forge_error(e, "activeModeId", request_id),
    };

    let now_ms = Utc::now().timestamp_millis();
    let modes_json = serde_json::to_string(&req.theme_modes).unwrap_or_else(|_| "[]".into());
    let mut brand_md = render_brand_identity_markdown(selected, &req.theme_modes, &active_mode);
    let existing_02: Option<String> = conn
        .query_row(
            "SELECT content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '02_BRAND_IDENTITY'",
            params![tenant_id, req.project_id],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    if let Some(prev_02) = existing_02 {
        let matrix_heading = super::brand_assets_ingest::BRAND_ASSET_MATRIX_HEADING;
        let preserved_matrix = extract_markdown_h2_section(&prev_02, matrix_heading);
        let without_matrix = remove_markdown_h2_section(&prev_02, matrix_heading);
        let trimmed_prev = without_matrix.trim();
        let preserved_marker = "## Preserved Brand Guideline";
        let preserved_body = if let Some(idx) = trimmed_prev.find(preserved_marker) {
            Some(
                trimmed_prev[idx + preserved_marker.len()..]
                    .trim()
                    .to_string(),
            )
        } else if !trimmed_prev.is_empty()
            && !trimmed_prev.starts_with("# 02 · Brand Identity & Theme Modes")
        {
            Some(trimmed_prev.to_string())
        } else {
            None
        };
        if let Some(matrix) = preserved_matrix {
            brand_md.push_str(&format!("\n\n{matrix}\n"));
        }
        if let Some(body) = preserved_body.filter(|s| !s.is_empty()) {
            brand_md.push_str(&format!("\n\n{preserved_marker}\n{body}\n"));
        }
    }
    let tokens_md = render_design_tokens_markdown(selected, &active_mode);
    let tx_res: Result<(), rusqlite::Error> = (|| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        for prop in &proposals {
            let prop_json = serde_json::to_string(prop).unwrap_or_else(|_| "{}".into());
            let is_sel = if prop.id == selected.id { 1 } else { 0 };
            tx.execute(
                "INSERT INTO brand_proposal_snapshots (
                    id, tenant_id, project_id, proposal_id, proposal_json, theme_modes_json, is_selected, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    Uuid::new_v4().to_string(),
                    tenant_id,
                    req.project_id,
                    prop.id,
                    prop_json,
                    modes_json,
                    is_sel,
                    now_ms
                ],
            )?;
        }
        upsert_hidden_spec_in_tx(
            &tx,
            &tenant_id,
            &req.project_id,
            "02_BRAND_IDENTITY",
            &brand_md,
            now_ms,
        )?;
        upsert_hidden_spec_in_tx(
            &tx,
            &tenant_id,
            &req.project_id,
            "04_DESIGN_TOKENS",
            &tokens_md,
            now_ms,
        )?;
        tx.commit()
    })();
    if let Err(err) = tx_res {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            &format!("Failed persisting brand proposals and design tokens: {err}"),
            None,
            None,
            request_id,
        );
    }
    mirror_hidden_spec_to_workspace(
        &conn,
        &tenant_id,
        &req.project_id,
        "02_BRAND_IDENTITY",
        &brand_md,
    );
    mirror_hidden_spec_to_workspace(
        &conn,
        &tenant_id,
        &req.project_id,
        "04_DESIGN_TOKENS",
        &tokens_md,
    );

    ok_resp(
        BrandProposalsResponseData {
            project_id: req.project_id,
            requested_modes: req.theme_modes,
            active_mode_id: active_mode,
            selected_proposal_id: selected.id.clone(),
            proposals,
            preview_bundle,
        },
        request_id,
    )
}

/// `POST /api/v1/cognitive/scan-components`
pub async fn handle_post_scan_components(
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
    if let Err(resp) = require_write_role(verified, &request_id) {
        return resp;
    }
    if let Err(resp) = enforce_max_body_bytes(&body, &request_id) {
        return resp;
    }
    let req: ScanComponentsRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid scan payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    if req.portal_id != "studio-workspace" && !is_valid_ssot_portal(&req.portal_id) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Invalid portalId",
            Some("portalId"),
            None,
            request_id,
        );
    }
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }
    let html_sources: Vec<String> = if req.sketch_htmls.is_empty() {
        load_project_sketch_pages(&conn, &tenant_id, &req.project_id)
            .0
            .into_iter()
            .map(|p| p.html)
            .collect()
    } else {
        req.sketch_htmls.clone()
    };
    let refs: Vec<&str> = html_sources.iter().map(String::as_str).collect();
    let catalog = if req.surface.eq_ignore_ascii_case("deck") {
        default_popular_deck_catalog()
    } else {
        default_popular_fe_catalog()
    };
    let mut scan = scan_sketch_components(&refs, &catalog);
    if let Some(selected_kinds) = &req.selected_kinds {
        for item in &mut scan.audit_items {
            item.selected = selected_kinds.contains(&item.component_kind);
        }
    }

    let effective_portal_id =
        resolve_active_ssot_portal(&conn, &tenant_id, &req.project_id, &req.portal_id);
    let now_ms = Utc::now().timestamp_millis();
    let mut synced_count = 0usize;
    let selected_slugs: HashSet<String> = scan
        .audit_items
        .iter()
        .filter(|i| i.selected)
        .map(|i| format!("studio-{}", i.component_kind))
        .collect();
    let mut registry_md =
        render_component_registry_markdown(&effective_portal_id, &scan.audit_items);
    let existing_07: Option<String> = conn
        .query_row(
            "SELECT content_markdown FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '07_COMPONENT_REGISTRY'",
            params![tenant_id, req.project_id],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    if let Some(prev_07) = existing_07 {
        let lock_header = "## Stage 3 UX Pattern Lock";
        if let Some(idx) = prev_07.find(lock_header) {
            let lock_block = prev_07[idx..].trim();
            if !lock_block.is_empty() {
                registry_md.push_str(&format!("\n\n{lock_block}\n"));
            }
        }
    }
    let tx_res: Result<(), rusqlite::Error> = (|| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing_slugs: Vec<String> = {
            let mut stmt = tx.prepare(
                "SELECT pattern_slug FROM component_patterns
                 WHERE tenant_id = ?1 AND project_id = ?2 AND portal_id = ?3
                   AND pattern_slug LIKE 'studio-%'",
            )?;
            let rows = stmt.query_map(
                params![tenant_id, req.project_id, effective_portal_id],
                |r| r.get::<_, String>(0),
            )?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        for old_slug in existing_slugs {
            if !selected_slugs.contains(&old_slug) {
                tx.execute(
                    "DELETE FROM component_patterns
                     WHERE tenant_id = ?1 AND project_id = ?2 AND portal_id = ?3 AND pattern_slug = ?4",
                    params![tenant_id, req.project_id, effective_portal_id, old_slug],
                )?;
            }
        }
        for item in scan.audit_items.iter().filter(|i| i.selected) {
            let slug = format!("studio-{}", item.component_kind);
            let sig = compute_sha256_hex(item.component_kind.as_bytes());
            let doc = item
                .reason
                .as_deref()
                .unwrap_or("Extracted from Phase 1 Sketch");
            tx.execute(
                "INSERT INTO component_patterns (
                    id, tenant_id, project_id, portal_id, pattern_slug, component_name,
                    source_path, ast_signature_sha256, dedup_marker_sha256, source_revision,
                    last_sync_source, tokens_snapshot_json, doc_markdown, drift_status,
                    quarantined_diff_json, revision, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'sketch-phase-1', ?7, ?7, 1, 'manual', '{}', ?8, 'synced', '{}', 1, ?9, ?9)
                ON CONFLICT(tenant_id, project_id, portal_id, pattern_slug)
                DO UPDATE SET doc_markdown = excluded.doc_markdown, revision = revision + 1, updated_at = excluded.updated_at",
                params![
                    Uuid::new_v4().to_string(),
                    tenant_id,
                    req.project_id,
                    effective_portal_id,
                    slug,
                    item.component_kind,
                    sig,
                    doc,
                    now_ms
                ],
            )?;
            synced_count += 1;
        }
        upsert_hidden_spec_in_tx(
            &tx,
            &tenant_id,
            &req.project_id,
            "07_COMPONENT_REGISTRY",
            &registry_md,
            now_ms,
        )?;
        tx.commit()
    })();
    if let Err(err) = tx_res {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            &format!("Failed persisting scanned component patterns: {err}"),
            None,
            None,
            request_id,
        );
    }
    mirror_hidden_spec_to_workspace(
        &conn,
        &tenant_id,
        &req.project_id,
        "07_COMPONENT_REGISTRY",
        &registry_md,
    );

    ok_resp(
        ScanComponentsResponseData {
            project_id: req.project_id,
            portal_id: effective_portal_id,
            extracted_kinds: scan.extracted_kinds,
            audit_items: scan.audit_items,
            detected_count: scan.detected_count,
            suggested_count: scan.suggested_count,
            not_needed_count: scan.not_needed_count,
            synced_to_registry_count: synced_count,
        },
        request_id,
    )
}

/// `GET /api/v1/cognitive/fe-data-contract?projectId=...&screenId=...&portalKey=...`
pub async fn handle_get_fe_data_contract(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    RawQuery(raw_query): RawQuery,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let qp = parse_query_map(raw_query.as_deref());
    let project_id = qp.get("projectId").cloned().unwrap_or_default();
    let screen_id = qp
        .get("screenId")
        .cloned()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "default".to_string());
    let portal_key_opt = qp
        .get("portalKey")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let session_id_opt = qp
        .get("sessionId")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let tenant_id =
        match resolve_tenant_for_project(&state, &project_id, &headers, verified, &request_id) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    let is_all_portal = portal_key_opt
        .as_deref()
        .is_some_and(|pk| pk.eq_ignore_ascii_case("all"));
    let explicit_portal = portal_key_opt
        .as_deref()
        .filter(|pk| !pk.eq_ignore_ascii_case("default") && !pk.eq_ignore_ascii_case("all"))
        .and_then(|pk| flow_graph::models::validate_portal_key(pk).ok());
    let has_session_col = screen_patches_has_session_col(&conn);
    let session_null_clause = if has_session_col {
        " AND session_id IS NULL"
    } else {
        ""
    };
    let use_session_col = session_id_opt.is_some() && has_session_col;
    let html_opt: Option<String> = if is_all_portal {
        let escaped_sid = screen_id
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let suffix_like = format!("%::{escaped_sid}");
        if let Some(sid_filter) = session_id_opt.as_deref().filter(|_| use_session_col) {
            conn.query_row(
                "SELECT html_snapshot FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND (screen_id = ?3 OR screen_id LIKE ?4 ESCAPE '\\')
                   AND (session_id = ?5 OR session_id IS NULL)
                 ORDER BY CASE WHEN session_id = ?5 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC LIMIT 1",
                params![tenant_id, project_id, screen_id, suffix_like, sid_filter],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .unwrap_or(None)
            .filter(|s| !s.trim().is_empty())
        } else {
            let sql_all_preview = format!(
                "SELECT html_snapshot FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND (screen_id = ?3 OR screen_id LIKE ?4 ESCAPE '\\'){session_null_clause}
                 ORDER BY ast_revision DESC, rowid DESC LIMIT 1"
            );
            conn.query_row(
                &sql_all_preview,
                params![tenant_id, project_id, screen_id, suffix_like],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .unwrap_or(None)
            .filter(|s| !s.trim().is_empty())
        }
    } else if let Some(pk) = explicit_portal.as_deref() {
        let scoped_sid = format!("{pk}::{screen_id}");
        if let Some(sid_filter) = session_id_opt.as_deref().filter(|_| use_session_col) {
            conn.query_row(
                "SELECT html_snapshot FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
                   AND (session_id = ?4 OR session_id IS NULL)
                 ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC LIMIT 1",
                params![tenant_id, project_id, scoped_sid, sid_filter],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .unwrap_or(None)
            .filter(|s| !s.trim().is_empty())
        } else {
            let sql_pk_preview = format!(
                "SELECT html_snapshot FROM screen_artifact_patches
                 WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3{session_null_clause}
                 ORDER BY ast_revision DESC, rowid DESC LIMIT 1"
            );
            conn.query_row(
                &sql_pk_preview,
                params![tenant_id, project_id, scoped_sid],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .unwrap_or(None)
            .filter(|s| !s.trim().is_empty())
        }
    } else if let Some(sid_filter) = session_id_opt.as_deref().filter(|_| use_session_col) {
        conn.query_row(
            "SELECT html_snapshot FROM screen_artifact_patches
             WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3
               AND (session_id = ?4 OR session_id IS NULL)
             ORDER BY CASE WHEN session_id = ?4 THEN 0 ELSE 1 END, ast_revision DESC, rowid DESC LIMIT 1",
            params![tenant_id, project_id, screen_id, sid_filter],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .unwrap_or(None)
        .filter(|s| !s.trim().is_empty())
    } else {
        let sql_unscoped_preview = format!(
            "SELECT html_snapshot FROM screen_artifact_patches
             WHERE tenant_id = ?1 AND project_id = ?2 AND screen_id = ?3{session_null_clause}
             ORDER BY ast_revision DESC, rowid DESC LIMIT 1"
        );
        conn.query_row(
            &sql_unscoped_preview,
            params![tenant_id, project_id, screen_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .unwrap_or(None)
        .filter(|s| !s.trim().is_empty())
    };
    let html = html_opt.unwrap_or_else(|| {
        let (pages, _) = load_project_sketch_pages_for_portal_in_session(
            &conn,
            &tenant_id,
            &project_id,
            portal_key_opt.as_deref(),
            session_id_opt.as_deref(),
        );
        combine_project_pages_for_fe_contract(&pages)
    });
    let draft = extract_fe_data_contract(&project_id, &screen_id, &html);
    let draft_ts_source = render_fe_data_contract_ts(&draft);
    let disk_path = if verified.principal.role != "viewer" {
        mirror_fe_contract_to_workspace(&conn, &tenant_id, &project_id, &draft_ts_source)
    } else {
        Some(".cowok-design/specs/fe-data-contract.draft.ts".to_string())
    };
    ok_resp(
        FeDataContractResponseData {
            draft,
            draft_ts_source,
            disk_path,
        },
        request_id,
    )
}

const MAX_REVEAL_BODY_BYTES: usize = 4_096;

fn is_safe_spec_filename(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 96
        && !raw.starts_with('.')
        && !raw.starts_with('-')
        && !raw.contains('/')
        && !raw.contains('\\')
        && !raw.contains("..")
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn spawn_os_reveal(specs_dir: &Path, target_file: Option<&Path>) -> bool {
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        if let Some(file_path) = target_file {
            cmd.arg("-R").arg(file_path);
        } else {
            cmd.arg(specs_dir);
        }
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok()
    }
    #[cfg(target_os = "linux")]
    {
        let _ = target_file;
        std::process::Command::new("xdg-open")
            .arg(specs_dir)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok()
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if let Some(file_path) = target_file {
            cmd.arg(format!("/select,{}", file_path.display()));
        } else {
            cmd.arg(specs_dir);
        }
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok()
    }
}

/// `POST /api/v1/cognitive/specs/reveal`
pub async fn handle_post_reveal_specs_folder(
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
    if verified.principal.role == "viewer" {
        return err_resp(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "Editor or admin role required",
            None,
            None,
            request_id,
        );
    }
    if body.len() > MAX_REVEAL_BODY_BYTES {
        return err_resp(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Reveal request payload exceeds 4096 bytes",
            None,
            None,
            request_id,
        );
    }
    let req: RevealSpecsFolderRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(_) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid reveal specs folder JSON payload",
                None,
                None,
                request_id,
            );
        }
    };
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    if let Some(ref fname) = req.file_name {
        if !is_safe_spec_filename(fname.trim()) {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                "Invalid spec file name",
                Some("fileName"),
                None,
                request_id,
            );
        }
    }
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    let Some((specs_dir, specs_fd)) =
        ensure_project_specs_dir_fd(&conn, &tenant_id, &req.project_id)
    else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "FS_JAIL_ERROR",
            "Project specs folder is not available on local disk",
            Some("projectId"),
            None,
            request_id,
        );
    };
    let safe_name = req
        .file_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let target_file = safe_name.and_then(|name| {
        if !fs_jail::check_child_non_symlink_in_dir_fd(&specs_fd, OsStr::new(name)) {
            return None;
        }
        let candidate = specs_dir.join(name);
        std::fs::symlink_metadata(&candidate)
            .ok()
            .filter(|m| m.file_type().is_file())
            .map(|_| candidate)
    });
    let relative_path = match safe_name {
        Some(name) => format!(".cowok-design/specs/{name}"),
        None => ".cowok-design/specs".to_string(),
    };
    let headless_env = std::env::var("COWOK_HEADLESS_TEST")
        .ok()
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        || std::env::var("CI")
            .ok()
            .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
    let (opened, mode) = if req.dry_run || headless_env {
        (false, "dry_run".to_string())
    } else if spawn_os_reveal(&specs_dir, target_file.as_deref()) {
        (true, "os_file_manager".to_string())
    } else {
        (false, "unavailable".to_string())
    };
    ok_resp(
        RevealSpecsFolderResponseData {
            opened,
            relative_path,
            specs_dir: specs_dir.display().to_string(),
            mode,
        },
        request_id,
    )
}

pub(crate) fn normalize_hidden_spec_key(key: &str) -> Option<&'static str> {
    let trimmed = key.trim();
    if let Some((canonical, _)) = CANONICAL_HIDDEN_SPECS.iter().find(|(k, _)| *k == trimmed) {
        return Some(*canonical);
    }
    let upper = trimmed
        .strip_suffix(".md")
        .or_else(|| trimmed.strip_suffix(".MD"))
        .unwrap_or(trimmed)
        .to_ascii_uppercase();
    match upper.as_str() {
        "01_PRODUCT_BRIEF" | "PROJECT_CONTEXT" => return Some("01_PRODUCT_BRIEF"),
        "02_BRAND_IDENTITY" | "BRAND_IDENTITY" => return Some("02_BRAND_IDENTITY"),
        "03_UX_FLOW" | "BLUEPRINT" => return Some("03_UX_FLOW"),
        "04_DESIGN_TOKENS" | "DESIGN_TOKENS" => return Some("04_DESIGN_TOKENS"),
        "05_SCREEN_SPECS" | "SURFACE_SPECS" => return Some("05_SCREEN_SPECS"),
        "06_DATA_CONTRACT" | "DATA_CONTRACT" => return Some("06_DATA_CONTRACT"),
        "07_COMPONENT_REGISTRY" | "PATTERN_LIBRARY" => return Some("07_COMPONENT_REGISTRY"),
        "08_INTERACTION_STATES" | "CRAFT_AND_INTERACTION" => return Some("08_INTERACTION_STATES"),
        "09_QA_ACCEPTANCE" | "QA_AND_BINDING" | "QA_ACCEPTANCE" => return Some("09_QA_ACCEPTANCE"),
        _ => {}
    }
    domain::CanonicalSpecKey::parse_hidden_key(trimmed)
        .ok()
        .map(|k| k.hidden_spec_key())
}

pub(crate) fn persist_hidden_specs_batch(
    conn: &mut rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    items: &[(String, String)],
) -> Result<Vec<(&'static str, i64, String, bool)>, String> {
    if items.is_empty() || items.len() > 18 {
        return Err(format!(
            "Spec batch size {} out of range; expected between 1 and 18 specs.",
            items.len()
        ));
    }
    let mut validated: Vec<(&'static str, &str, String)> = Vec::with_capacity(items.len());
    for (raw_spec_key, content_markdown) in items {
        let canonical_key = normalize_hidden_spec_key(raw_spec_key)
            .ok_or_else(|| format!("Unsupported specKey '{raw_spec_key}'. Expected PROJECT_CONTEXT.md, BLUEPRINT.md, SURFACE_SPECS.md, DATA_CONTRACT.md, CRAFT_AND_INTERACTION.md, QA_AND_BINDING.md, or 01_PRODUCT_BRIEF..09_QA_ACCEPTANCE."))?;
        let body = content_markdown.trim();
        if body.is_empty() {
            return Err(format!(
                "contentMarkdown for '{canonical_key}' must not be empty"
            ));
        }
        if body.len() > 250_000 {
            return Err(format!(
                "contentMarkdown for '{canonical_key}' exceeds 250 KB cap"
            ));
        }
        let sha = compute_sha256_hex(body.as_bytes());
        validated.push((canonical_key, body, sha));
    }

    let now_ms = Utc::now().timestamp_millis();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed starting transaction for spec batch: {e}"))?;
    let project_exists: bool = tx
        .query_row(
            "SELECT 1 FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL LIMIT 1",
            params![project_id, tenant_id],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("Failed verifying project {project_id}: {e}"))?
        .unwrap_or(false);
    if !project_exists {
        return Err("Project not found or deleted".to_string());
    }

    let mut committed: Vec<(&'static str, i64, String, &str)> = Vec::with_capacity(validated.len());
    for (canonical_key, body, sha) in validated {
        let next_rev =
            upsert_hidden_spec_in_tx(&tx, tenant_id, project_id, canonical_key, body, now_ms)
                .map_err(|e| format!("Failed writing spec {canonical_key}: {e}"))?;
        committed.push((canonical_key, next_rev, sha, body));
    }
    tx.commit()
        .map_err(|e| format!("Failed committing spec batch: {e}"))?;

    let mut results = Vec::with_capacity(committed.len());
    for (canonical_key, next_rev, sha, body) in committed {
        let mirrored =
            mirror_hidden_spec_to_workspace(conn, tenant_id, project_id, canonical_key, body);
        results.push((canonical_key, next_rev, sha, mirrored));
    }
    Ok(results)
}

fn spec_title_for_key(key: &str) -> Option<&'static str> {
    let norm = normalize_hidden_spec_key(key)?;
    CANONICAL_HIDDEN_SPECS
        .iter()
        .find(|(k, _)| *k == norm)
        .map(|(_, title)| *title)
}

fn verify_v46_ux_patterns_table(conn: &rusqlite::Connection) -> Result<(), String> {
    let exists = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_ux_patterns'",
            [],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| format!("Failed verifying project_ux_patterns table: {e}"))?
        .unwrap_or(false);
    if !exists {
        return Err("Missing project_ux_patterns table (requires V46 migration)".to_string());
    }
    Ok(())
}

/// Synthesizes live SQLite-grounded Markdown specifications (`01..09`) instead of static placeholders.
pub(crate) fn synthesize_project_hidden_spec(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
    spec_key: &str,
    title: &str,
) -> String {
    let (project_name, product_brief, project_status) = match conn
        .query_row(
            "SELECT name, product_brief, status
             FROM projects
             WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            params![project_id, tenant_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
    {
        Ok(Some(triple)) => triple,
        Ok(None) => (
            "Untitled Project".to_string(),
            "No product brief captured yet.".to_string(),
            "ACTIVE".to_string(),
        ),
        Err(e) => {
            eprintln!(
                "[cognitive_studio] synthesize_project_hidden_spec projects query failed: {e}"
            );
            (
                "Untitled Project".to_string(),
                "No product brief captured yet.".to_string(),
                "ACTIVE".to_string(),
            )
        }
    };

    let latest_session_row: Option<Option<String>> = match conn
        .query_row(
            "SELECT session_id
             FROM flow_graphs
             WHERE tenant_id = ?1 AND project_id = ?2
             ORDER BY updated_at DESC, rowid DESC
             LIMIT 1",
            params![tenant_id, project_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
    {
        Ok(v) => v,
        Err(e) => {
            eprintln!(
                "[cognitive_studio] synthesize_project_hidden_spec latest flow_graphs session query failed: {e}"
            );
            None
        }
    };
    let has_graph_session = i64::from(latest_session_row.is_some());
    let target_session_id = latest_session_row.as_ref().and_then(|o| o.as_deref());

    // (id, screen_key, title, route_path, node_type, note, portal_key)
    let flow_nodes: Vec<(String, String, String, String, String, String, String)> = match conn
        .prepare(
            "SELECT n.id, n.screen_key, n.title, n.route_path, n.node_type, COALESCE(n.note, ''),
                    COALESCE(g.portal_key, 'default')
             FROM flow_nodes n
             LEFT JOIN flow_graphs g ON g.id = n.graph_id
             WHERE n.tenant_id = ?1 AND n.project_id = ?2
               AND (?3 = 0 OR g.session_id IS ?4)
             ORDER BY COALESCE(g.portal_key, 'default') ASC, n.updated_at ASC
             LIMIT 512",
        ) {
        Ok(mut stmt) => match stmt.query_map(
            params![tenant_id, project_id, has_graph_session, target_session_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                ))
            },
        ) {
            Ok(it) => it.flatten().collect(),
            Err(e) => {
                eprintln!("[cognitive_studio] synthesize_project_hidden_spec flow_nodes query failed: {e}");
                Vec::new()
            }
        },
        Err(e) => {
            eprintln!(
                "[cognitive_studio] synthesize_project_hidden_spec flow_nodes prepare failed: {e}"
            );
            Vec::new()
        }
    };

    // (source_node_id, target_node_id, trigger_event, flow_type)
    let flow_edges: Vec<(String, String, String, String)> = match conn.prepare(
        "SELECT e.source_node_id, e.target_node_id, e.trigger_event, e.flow_type
         FROM flow_edges e
         LEFT JOIN flow_graphs g ON g.id = e.graph_id
         WHERE e.tenant_id = ?1 AND e.project_id = ?2
           AND (?3 = 0 OR g.session_id IS ?4)
         ORDER BY e.updated_at ASC
         LIMIT 1024",
    ) {
        Ok(mut stmt) => match stmt.query_map(
            params![tenant_id, project_id, has_graph_session, target_session_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        ) {
            Ok(it) => it.flatten().collect(),
            Err(e) => {
                eprintln!("[cognitive_studio] synthesize_project_hidden_spec flow_edges query failed: {e}");
                Vec::new()
            }
        },
        Err(e) => {
            eprintln!(
                "[cognitive_studio] synthesize_project_hidden_spec flow_edges prepare failed: {e}"
            );
            Vec::new()
        }
    };

    let mut outgoing_counts: BTreeMap<String, usize> = BTreeMap::new();
    for (src, _, _, ftype) in &flow_edges {
        if ftype != "loopback" {
            *outgoing_counts.entry(src.clone()).or_insert(0) += 1;
        }
    }
    let popup_nodes: Vec<_> = flow_nodes
        .iter()
        .filter(|(_, _, _, _, ntype, _, _)| ntype == "modal" || ntype == "action")
        .collect();
    let terminal_leaf_nodes: Vec<_> = flow_nodes
        .iter()
        .filter(|(id, _, _, _, _, _, _)| outgoing_counts.get(id).copied().unwrap_or(0) == 0)
        .collect();

    let ux_state: Option<(String, String, i64, Option<i64>)> = match conn
        .query_row(
            "SELECT selected_navigation, patterns_json, revision, locked_at
             FROM project_ux_patterns
             WHERE tenant_id = ?1 AND project_id = ?2",
            params![tenant_id, project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
    {
        Ok(v) => v,
        Err(e) => {
            eprintln!("[cognitive_studio] synthesize_project_hidden_spec project_ux_patterns query failed: {e}");
            None
        }
    };

    let patch_count: i64 = match conn.query_row(
        "SELECT COUNT(*) FROM screen_artifact_patches
         WHERE tenant_id = ?1 AND project_id = ?2
           AND (?3 = 0 OR session_id IS ?4)",
        params![tenant_id, project_id, has_graph_session, target_session_id],
        |r| r.get(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[cognitive_studio] synthesize_project_hidden_spec screen_artifact_patches count failed: {e}");
            0
        }
    };

    let components: Vec<(String, String, String)> = match conn.prepare(
        "SELECT component_name, pattern_slug, portal_id
         FROM component_patterns
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY component_name ASC
         LIMIT 64",
    ) {
        Ok(mut stmt) => match stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        }) {
            Ok(it) => it.flatten().collect(),
            Err(e) => {
                eprintln!("[cognitive_studio] synthesize_project_hidden_spec component_patterns query failed: {e}");
                Vec::new()
            }
        },
        Err(e) => {
            eprintln!("[cognitive_studio] synthesize_project_hidden_spec component_patterns prepare failed: {e}");
            Vec::new()
        }
    };

    let tournament_count: i64 = match conn.query_row(
        "SELECT COUNT(*) FROM tournament_runs WHERE project_id = ?1",
        params![project_id],
        |r| r.get(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[cognitive_studio] synthesize_project_hidden_spec tournament_runs count failed: {e}");
            0
        }
    };

    let page_limit = if spec_key == "05_SCREEN_SPECS" {
        256
    } else {
        32
    };
    let (pages, is_starter) = load_project_sketch_pages_with_limit_in_session(
        conn,
        tenant_id,
        project_id,
        None,
        target_session_id,
        page_limit,
    );

    match spec_key {
        "01_PRODUCT_BRIEF" => format!(
            "# {title}\n\n- **Project:** {project_name} (`{project_id}`)\n- **Status:** `{project_status}`\n- **Total Screens / Nodes:** {} ({} modal/action popup nodes)\n- **HTML Patch Revisions:** {}\n\n## Product Brief & Problem Statement\n{}\n",
            flow_nodes.len(),
            popup_nodes.len(),
            patch_count,
            if product_brief.trim().is_empty() {
                "Derived dynamically from Cognitive Progressive discovery session."
            } else {
                product_brief.trim()
            }
        ),
        "02_BRAND_IDENTITY" => {
            let heritage_count: i64 = match conn.query_row(
                "SELECT COUNT(*) FROM heritage_design_packs WHERE tenant_id = ?1",
                params![tenant_id],
                |r| r.get(0),
            ) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("[cognitive_studio] synthesize_project_hidden_spec heritage_design_packs count failed: {e}");
                    0
                }
            };
            format!(
                "# {title}\n\n- **Project:** {project_name}\n- **Tournament Explorations Recorded:** {tournament_count}\n- **Heritage Packs in Tenant:** {heritage_count}\n- **Active Page Sketches Analyzed:** {} (starter_fallback={is_starter})\n\n## Aesthetic Direction & Theme Modes\nSemantic CSS tokens govern `light`, `warm`, `dark`, and `dim` surfaces without hardcoded palette drift. Run Stage 2 Taste Discovery + Tournament and Stage 4 Brand Studio to refine contrast-checked token presets.\n",
                pages.len()
            )
        }
        "03_UX_FLOW" => {
            type FlowNodeSummaryTuple = (String, String, String, String, String, String, String);
            let mut by_portal: BTreeMap<String, Vec<&FlowNodeSummaryTuple>> = BTreeMap::new();
            for node in &flow_nodes {
                by_portal.entry(node.6.clone()).or_default().push(node);
            }
            let multi_portal = by_portal.len() > 1;
            let mut node_id_to_label: HashMap<&str, String> =
                HashMap::with_capacity(flow_nodes.len());
            for (id, key, _, _, _, _, portal_key) in &flow_nodes {
                let label = if multi_portal {
                    format!("{portal_key}/{key}")
                } else {
                    key.clone()
                };
                node_id_to_label.insert(id.as_str(), label);
            }
            let mut out = format!(
                "# {title}\n\n- **Screens & Popups:** {} total nodes across {} portals ({} popup/modal nodes)\n- **Transitions:** {} directed E2E edges\n- **Terminal Leaf Nodes (0 outgoing edges):** {}\n\n## Screen Inventory\n",
                flow_nodes.len(),
                by_portal.len().max(1),
                popup_nodes.len(),
                flow_edges.len(),
                terminal_leaf_nodes.len()
            );
            if flow_nodes.is_empty() {
                out.push_str("- Default entry screen `/` awaiting E2E userflow nodes.\n");
            } else {
                for (portal_key, pnodes) in &by_portal {
                    out.push_str(&format!("\n### Portal: `{portal_key}` ({} nodes)\n", pnodes.len()));
                    for (id, key, ntitle, route, ntype, note, _) in pnodes {
                        let deg = outgoing_counts.get(id).copied().unwrap_or(0);
                        out.push_str(&format!(
                            "- `{key}` **{}** (`{route}`, `{ntype}`, outgoing={deg}){}\n",
                            ntitle,
                            if note.trim().is_empty() {
                                String::new()
                            } else {
                                format!(" — {}", note.trim())
                            }
                        ));
                    }
                }
            }
            out.push_str("\n## E2E Edge Transitions\n");
            for (src, dst, trig, ftype) in &flow_edges {
                let src_label = node_id_to_label
                    .get(src.as_str())
                    .map(String::as_str)
                    .unwrap_or(src.as_str());
                let dst_label = node_id_to_label
                    .get(dst.as_str())
                    .map(String::as_str)
                    .unwrap_or(dst.as_str());
                out.push_str(&format!(
                    "- `{src_label}` --[{trig} / {ftype}]--> `{dst_label}`\n"
                ));
            }
            out
        }
        "04_DESIGN_TOKENS" => format!(
            "# {title}\n\n- **Project:** {project_name}\n- **Token Contrast Target:** WCAG AA (>= 4.5:1 body, >= 3:1 UI controls)\n- **Semantic Tokens:** `--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--text-primary`, `--text-secondary`, `--border-default`, `--action-primary`, `--action-primary-fg`\n\n## Sandboxed Interactive Motion Policy\nDeclarative `data-cowok-motion` attributes (`reveal`, `stagger`, `tilt`, `spotlight`, `beam`, `marquee`, `counter`, `tabs`, `accordion`, `pricing-toggle`, `modal-open`) and `<canvas>` elements operate cleanly under zero inline `<script>` / `on*=` stripping.\n"
        ),
        "05_SCREEN_SPECS" => {
            let mut out = format!("# {title}\n\nSynthesized from {} project sketch/live pages:\n\n", pages.len());
            for page in &pages {
                let role = if page.page_role.trim().is_empty() {
                    "screen"
                } else {
                    page.page_role.trim()
                };
                out.push_str(&format!(
                    "### {} (`{}`)\n- **Role:** `{role}`\n- **Rendered Payload:** {} bytes\n\n",
                    page.title,
                    page.screen_id,
                    page.html.len()
                ));
            }
            out
        }
        "06_DATA_CONTRACT" => {
            let combined = combine_project_pages_for_fe_contract(&pages);
            let contract_portal = flow_nodes
                .first()
                .map(|n| n.6.as_str())
                .filter(|p| !p.trim().is_empty())
                .unwrap_or("workspace");
            let draft = extract_fe_data_contract(project_id, contract_portal, &combined);
            let ts_source = render_fe_data_contract_ts(&draft);
            format!(
                "# {title}\n\n- **Boundary Policy:** `{}`\n- **ViewModel Fields Extracted:** {}\n- **User Action Triggers:** {}\n\n```ts\n{}\n```\n",
                draft.boundary_notice,
                draft.view_model_fields.len(),
                draft.action_inputs.len(),
                ts_source.trim()
            )
        }
        "07_COMPONENT_REGISTRY" => {
            let (nav_shell, ux_patterns_md) = match &ux_state {
                Some((nav, json_str, rev, locked_at)) => {
                    let parsed: Vec<UxPatternItemDto> =
                        serde_json::from_str(json_str).unwrap_or_default();
                    let list = if parsed.is_empty() {
                        "- No custom UX patterns locked yet.".to_string()
                    } else {
                        parsed
                            .iter()
                            .map(|p| {
                                format!(
                                    "- [{}] **{}** (`{}` / `{}`){}",
                                    if p.locked { "x" } else { " " },
                                    p.name,
                                    p.pattern_id,
                                    p.category,
                                    if p.rationale.trim().is_empty() {
                                        String::new()
                                    } else {
                                        format!(" — {}", p.rationale.trim())
                                    }
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    };
                    (
                        format!(
                            "`{nav}` (rev {rev}, {})",
                            if locked_at.is_some() { "LOCKED" } else { "DRAFT" }
                        ),
                        list,
                    )
                }
                None => (
                    "`Sidebar + Contextual Topbar` (default, unlocked)".to_string(),
                    "- Run Stage 3 **UX Pattern Lock** to confirm navigation shell & reusable overlay/list patterns.".to_string(),
                ),
            };
            let comp_lines = if components.is_empty() {
                "- No scanned component patterns persisted yet.".to_string()
            } else {
                components
                    .iter()
                    .map(|(name, slug, portal)| format!("- **{name}** (`{slug}`, portal `{portal}`)"))
                    .collect::<Vec<_>>()
                    .join("\n")
            };
            format!(
                "# {title}\n\n- **Locked Navigation Shell:** {nav_shell}\n\n## Stage 3 UX Pattern Lock\n{ux_patterns_md}\n\n## Component Patterns ({})\n{comp_lines}\n",
                components.len()
            )
        }
        "08_INTERACTION_STATES" | "CRAFT_AND_INTERACTION" => format!(
            "# {title}\n\n- **Visual Thesis (Art Direction Brief <= 40 lines):**\n- **3-Layer Kinetic Scene Map:** Layer 1 Environment (autonomous ambient motion) | Layer 2 Focal Subject (scale & kinetic restraint) | Layer 3 Interactive Surface\n- **Per-Effect Craft Recipes & Rejected Clichés (>= 3):**\n- **2D / Canvas / WebGL2 / Three.js Motion & Shader Plan:**\n- **Required Sub-States per Screen:** `DEFAULT`, `EMPTY`, `LOADING`, `ERROR`\n- **Visual State Critique States (`requiredVisualStates`):**\n- **Graph Screen Count:** {}\n- **Popup / Modal Nodes Tracked:** {}\n- **Interactive Sandbox Navigation:** `data-cowok-nav=\"<screen_id_or_route>\"` dispatches `NAVIGATE_SCREEN` safely across sandbox boundaries.\n",
            flow_nodes.len(),
            popup_nodes.len()
        ),
        _ => format!(
            "# {title}\n\n- **Project:** {project_name} (`{project_id}`)\n- **E2E Nodes Verified:** {} screens/popups, {} transitions\n- **Terminal Leaf Closure:** {} node(s) terminate the flow without dangling dead-ends\n- **Tournament Runs:** {tournament_count}\n- **UX Pattern Lock:** {}\n",
            flow_nodes.len(),
            flow_edges.len(),
            terminal_leaf_nodes.len(),
            if ux_state.as_ref().and_then(|s| s.3).is_some() {
                "Locked"
            } else {
                "Pending Stage 3 confirmation"
            }
        ),
    }
}

/// `GET /api/v1/cognitive/hidden-specs?projectId=...`
pub async fn handle_get_hidden_specs(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    RawQuery(raw_query): RawQuery,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let qp = parse_query_map(raw_query.as_deref());
    let project_id = qp.get("projectId").cloned().unwrap_or_default();
    let tenant_id =
        match resolve_tenant_for_project(&state, &project_id, &headers, verified, &request_id) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }

    let mut stored: BTreeMap<String, (i64, String, String, i64)> = BTreeMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT spec_key, revision, content_sha256, content_markdown, updated_at
         FROM hidden_spec_documents
         WHERE tenant_id = ?1 AND project_id = ?2",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id, project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        }) {
            for row in rows.flatten() {
                stored.insert(row.0, (row.1, row.2, row.3, row.4));
            }
        }
    }

    let specs: Vec<HiddenSpecDocumentDto> = CANONICAL_HIDDEN_SPECS
        .iter()
        .map(|(key, title)| {
            if let Some((rev, sha, md, ts)) = stored.get(*key) {
                HiddenSpecDocumentDto {
                    spec_key: (*key).to_string(),
                    title: (*title).to_string(),
                    revision: *rev,
                    content_sha256: sha.clone(),
                    content_markdown: md.clone(),
                    updated_at: *ts,
                }
            } else {
                let default_md =
                    synthesize_project_hidden_spec(&conn, &tenant_id, &project_id, key, title);
                HiddenSpecDocumentDto {
                    spec_key: (*key).to_string(),
                    title: (*title).to_string(),
                    revision: 0,
                    content_sha256: compute_sha256_hex(default_md.as_bytes()),
                    content_markdown: default_md,
                    updated_at: 0,
                }
            }
        })
        .collect();

    ok_resp(
        serde_json::json!({ "projectId": project_id, "specs": specs }),
        request_id,
    )
}

/// `PUT /api/v1/cognitive/hidden-specs` — strict OCC (`expectedRevision`) returning `409 STALE_MAPPING`.
pub async fn handle_put_hidden_spec(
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
    if let Err(resp) = require_write_role(verified, &request_id) {
        return resp;
    }
    if let Err(resp) = enforce_max_body_bytes(&body, &request_id) {
        return resp;
    }
    let mut req: PutHiddenSpecRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid hidden spec payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let Some(canonical_hidden_key) = normalize_hidden_spec_key(&req.spec_key) else {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "specKey must be a canonical 01..09 specification key",
            Some("specKey"),
            None,
            request_id,
        );
    };
    req.spec_key = canonical_hidden_key.to_string();
    let Some(title) = spec_title_for_key(&req.spec_key) else {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "specKey must be a canonical 01..09 specification key",
            Some("specKey"),
            None,
            request_id,
        );
    };
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }
    let now_ms = Utc::now().timestamp_millis();
    let sha = compute_sha256_hex(req.content_markdown.as_bytes());
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Unable to acquire SQLite write transaction",
                None,
                None,
                request_id,
            );
        }
    };
    let current_rev: i64 = tx
        .query_row(
            "SELECT revision FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = ?3",
            params![tenant_id, req.project_id, req.spec_key],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None)
        .unwrap_or(0);

    if current_rev != req.expected_revision {
        return err_resp(
            StatusCode::CONFLICT,
            "STALE_MAPPING",
            &format!(
                "Concurrent edit conflict on {}: expected revision {}, found {}",
                req.spec_key, req.expected_revision, current_rev
            ),
            Some("expectedRevision"),
            Some(serde_json::json!({
                "specKey": req.spec_key,
                "expectedRevision": req.expected_revision,
                "currentRevision": current_rev,
            })),
            request_id,
        );
    }

    if let Some(cid) = req
        .capsule_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let capsule_owned: bool = tx
            .query_row(
                "SELECT 1 FROM deliverable_capsules
                 WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3
                 LIMIT 1",
                params![cid, tenant_id, req.project_id],
                |_| Ok(()),
            )
            .optional()
            .unwrap_or(None)
            .is_some();
        if !capsule_owned {
            return err_resp(
                StatusCode::NOT_FOUND,
                "CAPSULE_NOT_FOUND",
                "Referenced deliverable capsule does not belong to this tenant/project",
                Some("capsuleId"),
                Some(serde_json::json!({ "capsuleId": cid, "projectId": req.project_id })),
                request_id,
            );
        }
    }

    let next_rev = match reconcile_three_way_spec_ssot_in_tx(
        &tx,
        &tenant_id,
        &req.project_id,
        &req.spec_key,
        &req.content_markdown,
        req.capsule_id.as_deref(),
        now_ms,
    ) {
        Ok(rev) => rev,
        Err(_) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Failed to persist hidden spec update",
                None,
                None,
                request_id,
            );
        }
    };
    if tx.commit().is_err() {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Failed to persist hidden spec update",
            None,
            None,
            request_id,
        );
    }

    mirror_hidden_spec_to_workspace(
        &conn,
        &tenant_id,
        &req.project_id,
        &req.spec_key,
        &req.content_markdown,
    );

    ok_resp(
        HiddenSpecDocumentDto {
            spec_key: req.spec_key,
            title: title.to_string(),
            revision: next_rev,
            content_sha256: sha,
            content_markdown: req.content_markdown,
            updated_at: now_ms,
        },
        request_id,
    )
}

/// `GET /api/v1/cognitive/ux-patterns?projectId=...`
pub async fn handle_get_ux_patterns(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
    RawQuery(raw_query): RawQuery,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let qp = parse_query_map(raw_query.as_deref());
    let project_id = qp.get("projectId").cloned().unwrap_or_default();
    let tenant_id =
        match resolve_tenant_for_project(&state, &project_id, &headers, verified, &request_id) {
            Ok(t) => t,
            Err(resp) => return resp,
        };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = verify_v46_ux_patterns_table(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &err,
            None,
            None,
            request_id,
        );
    }

    let row: Option<(String, String, i64, Option<i64>, i64)> = conn
        .query_row(
            "SELECT selected_navigation, patterns_json, revision, locked_at, updated_at
             FROM project_ux_patterns
             WHERE tenant_id = ?1 AND project_id = ?2",
            params![tenant_id, project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .unwrap_or(None);

    let dto = match row {
        Some((selected_navigation, patterns_json, revision, locked_at, updated_at)) => {
            let patterns: Vec<UxPatternItemDto> =
                serde_json::from_str(&patterns_json).unwrap_or_default();
            UxPatternsStateDto {
                project_id,
                selected_navigation: if selected_navigation.trim().is_empty() {
                    "Sidebar + Contextual Topbar".to_string()
                } else {
                    selected_navigation
                },
                patterns,
                revision,
                locked_at,
                updated_at,
            }
        }
        None => UxPatternsStateDto {
            project_id,
            selected_navigation: "Sidebar + Contextual Topbar".to_string(),
            patterns: Vec::new(),
            revision: 0,
            locked_at: None,
            updated_at: 0,
        },
    };
    ok_resp(dto, request_id)
}

/// `PUT /api/v1/cognitive/ux-patterns` — persists Stage 3 UX pattern lock to V35 SQLite table.
pub async fn handle_put_ux_patterns(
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
    if let Err(resp) = require_write_role(verified, &request_id) {
        return resp;
    }
    if let Err(resp) = enforce_max_body_bytes(&body, &request_id) {
        return resp;
    }
    let req: PutUxPatternsRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid UX patterns payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let selected_navigation = req.selected_navigation.trim().to_string();
    if selected_navigation.is_empty() || selected_navigation.len() > 160 {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "selectedNavigation must be between 1 and 160 characters",
            Some("selectedNavigation"),
            None,
            request_id,
        );
    }
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };
    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = verify_v46_ux_patterns_table(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &err,
            None,
            None,
            request_id,
        );
    }

    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }

    let now_ms = Utc::now().timestamp_millis();
    let patterns_json = serde_json::to_string(&req.patterns).unwrap_or_else(|_| "[]".into());
    let has_locked = req.patterns.iter().any(|p| p.locked);
    let locked_at = if has_locked { Some(now_ms) } else { None };
    let lock_section_header = "## Stage 3 UX Pattern Lock";
    let locked_list = if req.patterns.is_empty() {
        "- No custom UX patterns configured.".to_string()
    } else {
        req.patterns
            .iter()
            .map(|p| {
                format!(
                    "- [{}] **{}** (`{}` / `{}`){}",
                    if p.locked { "x" } else { " " },
                    p.name,
                    p.pattern_id,
                    p.category,
                    if p.rationale.trim().is_empty() {
                        String::new()
                    } else {
                        format!(" — {}", p.rationale.trim())
                    }
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    };

    let tx_outcome: Result<(i64, String), rusqlite::Error> = (|| {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current_rev: i64 = tx
            .query_row(
                "SELECT revision FROM project_ux_patterns WHERE tenant_id = ?1 AND project_id = ?2",
                params![tenant_id, req.project_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0);
        let next_rev = current_rev + 1;
        tx.execute(
            "INSERT INTO project_ux_patterns (
                tenant_id, project_id, patterns_json, selected_navigation, revision, locked_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(tenant_id, project_id)
            DO UPDATE SET patterns_json = excluded.patterns_json,
                          selected_navigation = excluded.selected_navigation,
                          revision = excluded.revision,
                          locked_at = excluded.locked_at,
                          updated_at = excluded.updated_at",
            params![
                tenant_id,
                req.project_id,
                patterns_json,
                selected_navigation,
                next_rev,
                locked_at,
                now_ms
            ],
        )?;

        let stage3_block = format!(
            "{lock_section_header}\n- **Locked Navigation Shell:** `{selected_navigation}` (rev {next_rev}, {})\n{locked_list}\n",
            if locked_at.is_some() { "LOCKED" } else { "DRAFT" }
        );
        let existing_07: Option<(String, i64)> = tx
            .query_row(
                "SELECT content_markdown, revision FROM hidden_spec_documents
                 WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '07_COMPONENT_REGISTRY'",
                params![tenant_id, req.project_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let synced_07_md = match existing_07 {
            Some((prev_md, _)) => {
                let base = if let Some(idx) = prev_md.find(lock_section_header) {
                    prev_md[..idx].trim_end().to_string()
                } else {
                    prev_md.trim_end().to_string()
                };
                format!("{base}\n\n{stage3_block}")
            }
            None => {
                let synth = synthesize_project_hidden_spec(
                    &tx,
                    &tenant_id,
                    &req.project_id,
                    "07_COMPONENT_REGISTRY",
                    "07 · Component Registry",
                );
                let base = if let Some(idx) = synth.find(lock_section_header) {
                    synth[..idx].trim_end().to_string()
                } else {
                    synth.trim_end().to_string()
                };
                format!("{base}\n\n{stage3_block}")
            }
        };
        upsert_hidden_spec_in_tx(
            &tx,
            &tenant_id,
            &req.project_id,
            "07_COMPONENT_REGISTRY",
            &synced_07_md,
            now_ms,
        )?;
        tx.commit()?;
        Ok((next_rev, synced_07_md))
    })();

    let (next_rev, synced_07_md) = match tx_outcome {
        Ok(v) => v,
        Err(err) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                &format!(
                    "Failed to persist UX patterns and 07_COMPONENT_REGISTRY atomically: {err}"
                ),
                None,
                None,
                request_id,
            );
        }
    };
    mirror_hidden_spec_to_workspace(
        &conn,
        &tenant_id,
        &req.project_id,
        "07_COMPONENT_REGISTRY",
        &synced_07_md,
    );

    ok_resp(
        UxPatternsStateDto {
            project_id: req.project_id,
            selected_navigation,
            patterns: req.patterns,
            revision: next_rev,
            locked_at,
            updated_at: now_ms,
        },
        request_id,
    )
}

fn resolve_heritage_packs_base_dir() -> Result<PathBuf, HarnessError> {
    let dir = if let Ok(override_dir) = std::env::var("COWOK_HERITAGE_PACKS_ROOT") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            PathBuf::from(trimmed)
        } else {
            let home = std::env::var("HOME").map_err(|_| HarnessError::BoundaryViolation {
                reason: "HOME environment variable is unset".to_string(),
            })?;
            PathBuf::from(home)
        }
    } else {
        let home = std::env::var("HOME").map_err(|_| HarnessError::BoundaryViolation {
            reason: "HOME environment variable is unset".to_string(),
        })?;
        PathBuf::from(home)
    };
    validate_jailed_abs_dir(&dir)?;
    Ok(dir)
}

fn open_or_provision_heritage_base_fd(
    base_dir: &Path,
) -> Result<std::os::fd::OwnedFd, HarnessError> {
    validate_jailed_abs_dir(base_dir)?;
    match fs_jail::open_dir_abs_nofollow(base_dir) {
        Ok(fd) => Ok(fd),
        Err(HarnessError::ValidationFailed { ref reason })
            if reason.starts_with("DIR_NOT_FOUND:") =>
        {
            fs_jail::provision_dir_zero_toctou(base_dir)?;
            fs_jail::open_dir_abs_nofollow(base_dir)
        }
        Err(err) => Err(err),
    }
}

fn write_jailed_heritage_pack_file(pack: &HeritageDesignPackDto) -> Result<String, HarnessError> {
    let base_dir = resolve_heritage_packs_base_dir()?;
    let base_fd = open_or_provision_heritage_base_fd(&base_dir)?;
    let cowok_fd = fs_jail::ensure_child_dir_fd(&base_fd, OsStr::new(".cowok-design"), 0o700)?;
    let packs_fd = fs_jail::ensure_child_dir_fd(&cowok_fd, OsStr::new("heritage-packs"), 0o700)?;
    let file_name = format!("{}.json", pack.id);
    let payload = serde_json::to_vec_pretty(pack).unwrap_or_default();
    fs_jail::write_file_in_dir_fd(&packs_fd, OsStr::new(&file_name), &payload, 0o600)?;
    Ok(base_dir
        .join(".cowok-design")
        .join("heritage-packs")
        .join(file_name)
        .display()
        .to_string())
}

fn unlink_jailed_heritage_pack_file(pack_id: &str) {
    let Ok(base_dir) = resolve_heritage_packs_base_dir() else {
        return;
    };
    let Ok(base_fd) = fs_jail::open_dir_abs_nofollow(&base_dir) else {
        return;
    };
    let Ok(Some(cowok_fd)) =
        fs_jail::open_child_dir_fd_nofollow(&base_fd, OsStr::new(".cowok-design"))
    else {
        return;
    };
    let Ok(Some(packs_fd)) =
        fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("heritage-packs"))
    else {
        return;
    };
    let file_name = format!("{pack_id}.json");
    let _ = fs_jail::remove_rel_file_in_dir_fd(&packs_fd, Path::new(&file_name));
}

fn load_jailed_heritage_pack_files_for_tenant(tenant_id: &str) -> Vec<HeritageDesignPackDto> {
    let Ok(base_dir) = resolve_heritage_packs_base_dir() else {
        return Vec::new();
    };
    let Ok(base_fd) = fs_jail::open_dir_abs_nofollow(&base_dir) else {
        return Vec::new();
    };
    let Ok(Some(cowok_fd)) =
        fs_jail::open_child_dir_fd_nofollow(&base_fd, OsStr::new(".cowok-design"))
    else {
        return Vec::new();
    };
    let Ok(Some(packs_fd)) =
        fs_jail::open_child_dir_fd_nofollow(&cowok_fd, OsStr::new("heritage-packs"))
    else {
        return Vec::new();
    };
    let Ok(entries) = fs_jail::read_dir_fd_nofollow(&packs_fd, "heritage-packs") else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries {
        if !entry.is_file || entry.is_symlink {
            continue;
        }
        let name_str = entry.name.to_string_lossy();
        if !name_str.ends_with(".json") {
            continue;
        }
        let Ok(bytes) = fs_jail::read_file_in_dir_fd(&packs_fd, &entry.name, MAX_BODY_BYTES) else {
            continue;
        };
        let Ok(mut pack) = serde_json::from_slice::<HeritageDesignPackDto>(&bytes) else {
            continue;
        };
        if pack.tenant_id.trim() != tenant_id {
            continue;
        }
        if !ALLOWED_ENTRY_MODES.contains(&pack.entry_mode.as_str())
            || pack.theme_modes.is_empty()
            || pack.theme_modes.len() > MAX_THEME_MODES
            || !pack.theme_modes.iter().all(|m| is_valid_theme_mode_id(m))
        {
            continue;
        }
        pack.brand_identity = normalize_json_object(pack.brand_identity);
        pack.component_registry = normalize_json_object(pack.component_registry);
        pack.presentation_theme = normalize_json_object(pack.presentation_theme);
        out.push(pack);
    }
    out
}

/// `GET /api/v1/cognitive/heritage-packs`
pub async fn handle_get_heritage_packs(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    caller: Option<Extension<VerifiedLegacyIngress>>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let verified = match require_caller(caller.as_ref().map(|e| &e.0), &headers, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }
    let tenant_id = verified.principal.tenant_id.trim().to_string();
    let mut packs = Vec::new();
    let mut seen_ids = HashSet::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, tenant_id, name, source_project_id, entry_mode, brand_identity_json,
                component_registry_json, presentation_theme_json, theme_modes_json, created_at
         FROM heritage_design_packs
         WHERE tenant_id = ?1
         ORDER BY created_at DESC
         LIMIT 50",
    ) {
        if let Ok(rows) = stmt.query_map(params![tenant_id], |r| {
            let brand_s: String = r.get(5)?;
            let comp_s: String = r.get(6)?;
            let pres_s: String = r.get(7)?;
            let modes_s: String = r.get(8)?;
            Ok(HeritageDesignPackDto {
                id: r.get(0)?,
                tenant_id: r.get(1)?,
                name: r.get(2)?,
                source_project_id: r.get(3)?,
                entry_mode: r.get(4)?,
                brand_identity: parse_json_object_or_empty(&brand_s),
                component_registry: parse_json_object_or_empty(&comp_s),
                presentation_theme: parse_json_object_or_empty(&pres_s),
                theme_modes: serde_json::from_str(&modes_s).unwrap_or_default(),
                created_at: r.get(9)?,
            })
        }) {
            for pack in rows.flatten() {
                if seen_ids.insert(pack.id.clone()) {
                    packs.push(pack);
                }
            }
        }
    }
    for disk_pack in load_jailed_heritage_pack_files_for_tenant(&tenant_id) {
        if seen_ids.insert(disk_pack.id.clone()) {
            packs.push(disk_pack);
        }
    }
    packs.sort_by_key(|a| std::cmp::Reverse(a.created_at));
    packs.truncate(50);
    ok_resp(serde_json::json!({ "packs": packs }), request_id)
}

/// `POST /api/v1/cognitive/heritage-packs`
pub async fn handle_post_heritage_pack(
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
    if let Err(resp) = require_write_role(verified, &request_id) {
        return resp;
    }
    if let Err(resp) = enforce_max_body_bytes(&body, &request_id) {
        return resp;
    }
    let req: CreateHeritagePackRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("Invalid heritage pack payload: {e}"),
                Some("body"),
                None,
                request_id,
            );
        }
    };
    let name = req.name.trim();
    if name.is_empty() || name.len() > 80 {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Pack name must be 1..=80 characters",
            Some("name"),
            None,
            request_id,
        );
    }
    if !ALLOWED_ENTRY_MODES.contains(&req.entry_mode.as_str()) {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "entryMode must be GREENFIELD|ADD_FEATURE|REVAMP|MICRO_POLISH|DECK_FROM_APP",
            Some("entryMode"),
            None,
            request_id,
        );
    }
    if req.theme_modes.is_empty()
        || req.theme_modes.len() > MAX_THEME_MODES
        || !req.theme_modes.iter().all(|m| is_valid_theme_mode_id(m))
    {
        return err_resp(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "themeModes must contain 1..=6 valid mode IDs",
            Some("themeModes"),
            None,
            request_id,
        );
    }
    for (field_name, val) in [
        ("brandIdentity", &req.brand_identity),
        ("componentRegistry", &req.component_registry),
        ("presentationTheme", &req.presentation_theme),
    ] {
        if !val.is_object() {
            return err_resp(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                &format!("{field_name} must be a JSON object"),
                Some(field_name),
                None,
                request_id,
            );
        }
    }
    let tenant_id = match resolve_tenant_for_project(
        &state,
        &req.source_project_id,
        &headers,
        verified,
        &request_id,
    ) {
        Ok(t) => t,
        Err(resp) => return resp,
    };

    let pack = HeritageDesignPackDto {
        id: Uuid::new_v4().to_string(),
        tenant_id: tenant_id.clone(),
        name: name.to_string(),
        source_project_id: req.source_project_id,
        entry_mode: req.entry_mode,
        brand_identity: req.brand_identity,
        component_registry: req.component_registry,
        presentation_theme: req.presentation_theme,
        theme_modes: req.theme_modes,
        created_at: Utc::now().timestamp_millis(),
    };

    let mut conn = match state.registry.pool().connection() {
        Ok(c) => c,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Storage connection unavailable",
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(err) = ensure_v25_tables(&conn) {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SCHEMA_NOT_MIGRATED",
            &format!("Missing V25 hidden_spec_documents table: {err}"),
            None,
            None,
            request_id,
        );
    }
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(_) => {
            return err_resp(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                "Unable to open SQLite write transaction",
                None,
                None,
                request_id,
            );
        }
    };
    let ins = tx.execute(
        "INSERT INTO heritage_design_packs (
            id, tenant_id, name, source_project_id, entry_mode, brand_identity_json,
            component_registry_json, presentation_theme_json, theme_modes_json, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            pack.id,
            pack.tenant_id,
            pack.name,
            pack.source_project_id,
            pack.entry_mode,
            serde_json::to_string(&pack.brand_identity).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&pack.component_registry).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&pack.presentation_theme).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&pack.theme_modes).unwrap_or_else(|_| "[]".into()),
            pack.created_at
        ],
    );
    if ins.is_err() {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Failed to stage heritage design pack",
            None,
            None,
            request_id,
        );
    }

    // Write jailed 0o600 file BEFORE committing SQLite transaction so jail failures never leave phantom rows
    let file_path = match write_jailed_heritage_pack_file(&pack) {
        Ok(p) => p,
        Err(e) => {
            drop(tx);
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FS_JAIL_ERROR",
                &format!("Failed to persist jailed heritage pack file: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    if tx.commit().is_err() {
        unlink_jailed_heritage_pack_file(&pack.id);
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Failed to commit heritage design pack",
            None,
            None,
            request_id,
        );
    }

    ok_resp(
        serde_json::json!({ "pack": pack, "filePath": file_path }),
        request_id,
    )
}

pub fn build_cognitive_studio_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/cognitive/brand-proposals",
            post(handle_post_brand_proposals),
        )
        .route(
            "/api/v1/cognitive/scan-components",
            post(handle_post_scan_components),
        )
        .route(
            "/api/v1/cognitive/fe-data-contract",
            get(handle_get_fe_data_contract),
        )
        .route(
            "/api/v1/cognitive/specs/reveal",
            post(handle_post_reveal_specs_folder),
        )
        .route(
            "/api/v1/cognitive/hidden-specs",
            get(handle_get_hidden_specs).put(handle_put_hidden_spec),
        )
        .route(
            "/api/v1/cognitive/ux-patterns",
            get(handle_get_ux_patterns).put(handle_put_ux_patterns),
        )
        .route(
            "/api/v1/cognitive/heritage-packs",
            get(handle_get_heritage_packs).post(handle_post_heritage_pack),
        )
}

#[cfg(test)]
mod starter_sanitizer_tests {
    use super::{sanitize_starter_brief, synthesize_project_starter_page};

    #[test]
    fn sanitize_starter_brief_strips_fe_dag_tags_and_markdown_tables() {
        let raw = "[fe-dag:prompt_prd] # Product & Technical Blueprint: FlowOps **Trạng thái:** v1\n| :--- | :--- |\n| **Tên dự án** | **FlowOps Studio** | Nền tảng điều phối video AI.\n---";
        let cleaned = sanitize_starter_brief(raw);
        assert!(!cleaned.contains("[fe-dag:"));
        assert!(!cleaned.contains('#'));
        assert!(!cleaned.contains("**"));
        assert!(!cleaned.contains("| :---"));
        assert!(!cleaned.contains("---"));
        assert!(cleaned.contains("FlowOps Studio"));
    }

    #[test]
    fn synthesize_project_starter_page_renders_structured_mockup_without_raw_tags() {
        let raw = "[fe-dag:prompt_prd] # Blueprint **Status:** Draft";
        let page = synthesize_project_starter_page("FlowOps", raw);
        assert_eq!(page.screen_id, "project-starter");
        assert!(page.html.contains("starter-topbar"));
        assert!(page.html.contains("starter-kpis"));
        assert!(page.html.contains("data-ff-id=\"ff-starter-primary-btn\""));
        assert!(!page.html.contains("[fe-dag:prompt_prd]"));
    }

    #[test]
    fn load_project_sketch_pages_in_session_isolates_portal_and_session() {
        let conn = rusqlite::Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch(
            "CREATE TABLE projects (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, product_brief TEXT NOT NULL DEFAULT '', trash_deleted_at TEXT);
             CREATE TABLE flow_graphs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, project_id TEXT NOT NULL, session_id TEXT NOT NULL, portal_key TEXT NOT NULL, updated_at TEXT NOT NULL);
             CREATE TABLE flow_nodes (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, project_id TEXT NOT NULL, graph_id TEXT NOT NULL, screen_key TEXT NOT NULL, title TEXT NOT NULL, route_path TEXT NOT NULL, note TEXT, updated_at TEXT NOT NULL);
             CREATE TABLE screen_artifact_patches (tenant_id TEXT NOT NULL, project_id TEXT NOT NULL, session_id TEXT, screen_id TEXT NOT NULL, ast_revision INTEGER NOT NULL, html_snapshot TEXT NOT NULL, created_at TEXT NOT NULL);",
        )
        .expect("create tables");
        conn.execute(
            "INSERT INTO projects (id, tenant_id, name, product_brief) VALUES ('p1', 't1', 'Demo', 'Brief')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO flow_graphs VALUES ('g1', 't1', 'p1', 'sess-1', 'billing', '2026-12-17T10:00:00Z'), ('g2', 't1', 'p1', 'sess-2', 'billing', '2026-12-17T10:05:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO flow_nodes VALUES ('n1', 't1', 'p1', 'g1', 'inv-list', 'Invoices S1', '/billing', '', '2026-12-17T10:00:00Z'), ('n2', 't1', 'p1', 'g2', 'wrong-s2', 'Wrong S2', '/wrong', '', '2026-12-17T10:05:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO screen_artifact_patches VALUES ('t1', 'p1', NULL, 'SCR-01', 1, '<div>DefaultHtml</div>', '2026-12-17T10:00:00Z')",
            [],
        )
        .unwrap();

        let (pages, _) = super::load_project_sketch_pages_for_portal_in_session(
            &conn,
            "t1",
            "p1",
            Some("billing"),
            Some("sess-1"),
        );
        assert!(pages.iter().any(|p| p.screen_id == "inv-list"));
        assert!(!pages.iter().any(|p| p.screen_id == "wrong-s2"));
        assert!(!pages.iter().any(|p| p.html.contains("DefaultHtml")));
    }
}
