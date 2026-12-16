// @story 17.9
// @implements AC-01, AC-02, AC-03, AC-05 (2-Tier Deliverable Capsules, Per-Capsule OCC Specs, Blueprint <-> HTML Sync, 3-Tier Pattern Library & .docx Intake)
//! Mountable Axum sub-router (`deliverables_router()`) exposing Story 17.9 endpoints:
//! - `GET  /api/v1/projects/:id/deliverables`
//! - `POST /api/v1/projects/:id/deliverables`
//! - `GET  /api/v1/projects/:id/deliverables/:capsule_id/specs/:spec_key`
//! - `PUT  /api/v1/projects/:id/deliverables/:capsule_id/specs/:spec_key`
//! - `POST /api/v1/projects/:id/deliverables/:capsule_id/sync-blueprint`
//! - `GET  /api/v1/projects/:id/patterns`
//! - `POST /api/v1/projects/:id/patterns/collect`
//! - `POST /api/v1/projects/:id/patterns/promote`
//! - `POST /api/v1/projects/:id/patterns/demote`
//! - `POST /api/v1/materials/docx-intake`

use std::fs::OpenOptions;
use std::io::Read;
use std::path::{Path, PathBuf};

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use domain::{DeliverableKind, DeliverableSpecKey, ProjectSpecKey};
use presentation_cms::{
    decode_base64_bounded, generate_slide_uid, parse_docx_bytes,
    templates::{render_branded_slide, RenderSlideRequest, SlideLayoutKind},
    DocxExtractedTable, DocxHeading, DocxIntakeError, DocxSection, TabularIntakeError,
    MAX_DOCX_COMPRESSED_BYTES,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spec_registry::{
    atomic_write_deliverable_file, atomic_write_deliverable_spec_file,
    atomic_write_project_spec_file, render_pattern_library_markdown, DeliverableCapsuleRecord,
    DeliverableSpecDocRecord, ProjectPatternEntryRecord,
};
use uuid::Uuid;

use super::legacy_sessions::ensure_ac06_tables;
use super::presentation_storage::{
    cleanup_staged_files, stage_slide_html_file, stage_tx_owned_slide_html_file,
};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};

const MAX_DELIVERABLE_BODY_BYTES: usize = 15 * 1024 * 1024;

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

pub(super) fn extract_request_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

pub(super) fn json_ok<T: Serialize>(data: T, request_id: String) -> Response {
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

pub(super) fn json_err(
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

pub(super) fn extract_principal_strict(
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
                "Arbitrary bearer tokens are not permitted on deliverables endpoints",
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

pub(super) fn verify_project_owned_by_tenant(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    request_id: &str,
) -> Result<PathBuf, Response> {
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
    let Some((owner_tenant, ws_root)) = found else {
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
    Ok(PathBuf::from(ws_root))
}

pub(super) fn resolve_ws_root(state: &DaemonAppState, raw_ws: &Path) -> PathBuf {
    let s = raw_ws.to_string_lossy();
    if s.trim().is_empty() || s.trim() == "." {
        state.registry.pool().workspace_root().to_path_buf()
    } else {
        raw_ws.to_path_buf()
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn slugify(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "deliverable".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn load_capsule_by_id(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
    capsule_id: &str,
    request_id: &str,
) -> Result<DeliverableCapsuleRecord, Response> {
    let row = conn
        .query_row(
            "SELECT id, tenant_id, project_id, kind, slug, title, audience, goal,
                    html_relpath, blueprint_relpath, artifact_manifest_relpath,
                    deck_id, session_id, source_attachment_ids_json, revision,
                    created_at, updated_at
             FROM deliverable_capsules
             WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![capsule_id.trim(), tenant_id, project_id],
            |r| {
                let kind_s: String = r.get(3)?;
                let att_json: String = r.get(13)?;
                let source_attachment_ids: Vec<String> =
                    serde_json::from_str(&att_json).unwrap_or_default();
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    kind_s,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, Option<String>>(12)?,
                    source_attachment_ids,
                    r.get::<_, i64>(14)?,
                    r.get::<_, i64>(15)?,
                    r.get::<_, i64>(16)?,
                ))
            },
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying deliverable capsule: {e}"),
                None,
                None,
                request_id.to_string(),
            )
        })?;
    let Some(t) = row else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "DELIVERABLE_NOT_FOUND",
            "Deliverable capsule not found",
            Some("capsuleId"),
            None,
            request_id.to_string(),
        ));
    };
    let kind = DeliverableKind::parse(&t.3).map_err(|e| {
        json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            e.to_string(),
            None,
            None,
            request_id.to_string(),
        )
    })?;
    Ok(DeliverableCapsuleRecord {
        id: t.0,
        tenant_id: t.1,
        project_id: t.2,
        kind,
        slug: t.4,
        title: t.5,
        audience: t.6,
        goal: t.7,
        html_relpath: t.8,
        blueprint_relpath: t.9,
        artifact_manifest_relpath: t.10,
        deck_id: t.11,
        session_id: t.12,
        source_attachment_ids: t.13,
        revision: t.14,
        created_at: t.15,
        updated_at: t.16,
    })
}

fn write_capsule_artifact_manifest_to_disk(
    ws_root: &Path,
    capsule: &DeliverableCapsuleRecord,
) -> Result<(), String> {
    if !ws_root.exists() {
        return Ok(());
    }
    let manifest = serde_json::json!({
        "schemaVersion": "1.0.0",
        "capsuleId": capsule.id,
        "projectId": capsule.project_id,
        "kind": capsule.kind.as_str(),
        "slug": capsule.slug,
        "title": capsule.title,
        "audience": capsule.audience,
        "goal": capsule.goal,
        "htmlRelpath": capsule.html_relpath,
        "blueprintRelpath": capsule.blueprint_relpath,
        "deckId": capsule.deck_id,
        "sessionId": capsule.session_id,
        "sourceAttachmentIds": capsule.source_attachment_ids,
        "revision": capsule.revision,
    });
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    atomic_write_deliverable_file(
        ws_root,
        capsule.kind,
        &capsule.slug,
        "artifact.json",
        Uuid::new_v4(),
        &bytes,
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

// =============================================================================
// 1. GET & POST /api/v1/projects/:id/deliverables
// =============================================================================

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDeliverablesQuery {
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDeliverablesResponseData {
    pub capsules: Vec<DeliverableCapsuleRecord>,
}

pub async fn handle_list_deliverables(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    Query(query): Query<ListDeliverablesQuery>,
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

    let kind_filter = match query
        .kind
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => match DeliverableKind::parse(raw) {
            Ok(k) => Some(k.as_str().to_string()),
            Err(e) => {
                return json_err(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "INVALID_DELIVERABLE_KIND",
                    e.to_string(),
                    Some("kind"),
                    None,
                    request_id,
                );
            }
        },
        None => None,
    };

    let sql = if kind_filter.is_some() {
        "SELECT id, tenant_id, project_id, kind, slug, title, audience, goal,
                html_relpath, blueprint_relpath, artifact_manifest_relpath,
                deck_id, session_id, source_attachment_ids_json, revision,
                created_at, updated_at
         FROM deliverable_capsules
         WHERE tenant_id = ?1 AND project_id = ?2 AND kind = ?3
         ORDER BY updated_at DESC, slug ASC"
    } else {
        "SELECT id, tenant_id, project_id, kind, slug, title, audience, goal,
                html_relpath, blueprint_relpath, artifact_manifest_relpath,
                deck_id, session_id, source_attachment_ids_json, revision,
                created_at, updated_at
         FROM deliverable_capsules
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY updated_at DESC, slug ASC"
    };

    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed preparing deliverable query: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DeliverableCapsuleRecord> {
        let kind_s: String = r.get(3)?;
        let kind = DeliverableKind::parse(&kind_s).unwrap_or(DeliverableKind::App);
        let att_raw: String = r.get(13)?;
        let source_attachment_ids: Vec<String> = serde_json::from_str(&att_raw).unwrap_or_default();
        Ok(DeliverableCapsuleRecord {
            id: r.get(0)?,
            tenant_id: r.get(1)?,
            project_id: r.get(2)?,
            kind,
            slug: r.get(4)?,
            title: r.get(5)?,
            audience: r.get(6)?,
            goal: r.get(7)?,
            html_relpath: r.get(8)?,
            blueprint_relpath: r.get(9)?,
            artifact_manifest_relpath: r.get(10)?,
            deck_id: r.get(11)?,
            session_id: r.get(12)?,
            source_attachment_ids,
            revision: r.get(14)?,
            created_at: r.get(15)?,
            updated_at: r.get(16)?,
        })
    };

    let rows_res = match kind_filter {
        Some(kf) => stmt.query_map(params![principal.tenant_id, project_id.trim(), kf], mapper),
        None => stmt.query_map(params![principal.tenant_id, project_id.trim()], mapper),
    };
    let rows = match rows_res {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying deliverables: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    let capsules: Vec<DeliverableCapsuleRecord> = match rows.collect::<Result<Vec<_>, _>>() {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed decoding deliverable row: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    json_ok(ListDeliverablesResponseData { capsules }, request_id)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDeliverableRequest {
    pub kind: String,
    #[serde(default)]
    pub slug: Option<String>,
    pub title: String,
    #[serde(default)]
    pub audience: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default = "default_session_mode")]
    pub session_mode: String,
    #[serde(default)]
    pub carryover_summary: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub source_attachment_ids: Vec<String>,
}

fn default_session_mode() -> String {
    "new_clean".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDeliverableResponseData {
    pub capsule: DeliverableCapsuleRecord,
    pub created_session_id: Option<String>,
    pub initial_specs: Vec<DeliverableSpecDocRecord>,
}

pub async fn handle_create_deliverable(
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
    if body.len() > MAX_DELIVERABLE_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Request body exceeds maximum deliverable payload limit",
            None,
            None,
            request_id,
        );
    }
    let req: CreateDeliverableRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid deliverable payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let kind = match DeliverableKind::parse(&req.kind) {
        Ok(k) => k,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_DELIVERABLE_KIND",
                e.to_string(),
                Some("kind"),
                None,
                request_id,
            );
        }
    };
    let title = req.title.trim().to_string();
    if title.is_empty() || title.len() > 200 {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "title must be 1..=200 characters",
            Some("title"),
            None,
            request_id,
        );
    }
    if !matches!(
        req.session_mode.as_str(),
        "new_clean" | "new_carryover" | "current_session"
    ) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "sessionMode must be 'new_clean', 'new_carryover', or 'current_session'",
            Some("sessionMode"),
            None,
            request_id,
        );
    }

    let explicit_slug = req
        .slug
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref s) = explicit_slug {
        if let Err(e) = spec_registry::validate_deliverable_slug(s) {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_DELIVERABLE_SLUG",
                e.to_string(),
                Some("slug"),
                None,
                request_id,
            );
        }
    }

    if let Err(err) = ensure_ac06_tables(&state.registry) {
        eprintln!("[deliverables] failed ensuring AC-06 tables: {err}");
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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);

    let now_ms = Utc::now().timestamp_millis();
    let capsule_id = format!("CAP-{}", Uuid::new_v4().simple());
    let att_json =
        serde_json::to_string(&req.source_attachment_ids).unwrap_or_else(|_| "[]".to_string());

    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Failed starting transaction: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    // Resolve unique slug
    let slug = if let Some(s) = explicit_slug {
        let exists: i64 = match tx.query_row(
            "SELECT COUNT(*) FROM deliverable_capsules
             WHERE tenant_id = ?1 AND project_id = ?2 AND kind = ?3 AND slug = ?4",
            params![principal.tenant_id, project_id.trim(), kind.as_str(), s],
            |r| r.get(0),
        ) {
            Ok(c) => c,
            Err(e) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed checking deliverable slug uniqueness: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
        };
        if exists > 0 {
            return json_err(
                StatusCode::CONFLICT,
                "DELIVERABLE_SLUG_CONFLICT",
                format!(
                    "Deliverable slug '{s}' already exists for kind '{}'",
                    kind.as_str()
                ),
                Some("slug"),
                None,
                request_id,
            );
        }
        s
    } else {
        let base = slugify(&title);
        let mut candidate = base.clone();
        let mut suffix = 2usize;
        loop {
            let exists: i64 = match tx.query_row(
                "SELECT COUNT(*) FROM deliverable_capsules
                 WHERE tenant_id = ?1 AND project_id = ?2 AND kind = ?3 AND slug = ?4",
                params![
                    principal.tenant_id,
                    project_id.trim(),
                    kind.as_str(),
                    candidate
                ],
                |r| r.get(0),
            ) {
                Ok(c) => c,
                Err(e) => {
                    return json_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "STORAGE_ERROR",
                        format!("Failed probing deliverable slug uniqueness: {e}"),
                        None,
                        None,
                        request_id,
                    );
                }
            };
            if exists == 0 {
                break candidate;
            }
            candidate = format!("{base}-{suffix}");
            suffix += 1;
        }
    };

    let dir_seg = kind.dir_segment();
    let html_relpath = format!("{slug}.html");
    let blueprint_relpath = format!(".cowok-design/deliverables/{dir_seg}/{slug}/BLUEPRINT.md");
    let artifact_manifest_relpath =
        format!(".cowok-design/deliverables/{dir_seg}/{slug}/artifact.json");

    // Smart Session Creation / Verified Ownership Check
    let (session_id, created_session_id) = match resolve_or_create_capsule_session(
        &tx,
        &principal.tenant_id,
        project_id.trim(),
        &title,
        &req.session_mode,
        req.session_id.as_deref(),
        req.carryover_summary.as_deref(),
        now_ms,
        &request_id,
    ) {
        Ok(pair) => pair,
        Err(resp) => return resp,
    };

    // Linked PresentationDeck for `deck` deliverables (1:1:1 Blueprint <-> HTML <-> Deck)
    let mut staged_slide_paths: Vec<String> = Vec::new();
    let deck_id = if kind == DeliverableKind::Deck {
        let did = format!("deck-{}", Uuid::new_v4().simple());
        if let Err(e) = tx.execute(
            "INSERT INTO presentation_decks (
                id, project_id, title, theme_preset, aspect_ratio, deck_protocol_version,
                deck_mode, slides_count, revision, capsule_id, blueprint_spec_rev,
                source_attachment_ids_json, updated_at
             ) VALUES (?1, ?2, ?3, 'clean-modern', '16:9', 1, 'multi-page', 1, 1, ?4, 1, ?5, ?6)",
            params![did, project_id.trim(), title, capsule_id, att_json, now_ms],
        ) {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed creating linked presentation deck: {e}"),
                None,
                None,
                request_id,
            );
        }
        let slide_id = format!("sld-{}", Uuid::new_v4().simple());
        let slide_uid = generate_slide_uid();
        let subtitle = if req.goal.trim().is_empty() {
            "Opening narrative".to_string()
        } else {
            req.goal.trim().to_string()
        };
        let rendered = render_branded_slide(&RenderSlideRequest {
            slide_uid: Some(slide_uid),
            layout_kind: SlideLayoutKind::HeroCover,
            theme_preset: "clean-modern".to_string(),
            aspect_ratio: "16:9".to_string(),
            eyebrow_tag: "01".to_string(),
            headline: title.clone(),
            subtitle,
            primary_tokens_css: String::new(),
            icon_manifest_version: "1".to_string(),
        });
        let slide_rel_path = if ws_root.exists() {
            match stage_slide_html_file(&ws_root, &did, &rendered.slide_uid, &rendered.html) {
                Ok(p) => {
                    staged_slide_paths.push(p.clone());
                    p
                }
                Err(resp) => return resp,
            }
        } else {
            format!("presentations/{did}/slides/{}.html", rendered.slide_uid)
        };
        if let Err(e) = tx.execute(
            "INSERT INTO deck_slides (
                id, deck_id, slide_uid, slide_index, layout_kind, html_path,
                content_sha256, speaker_notes, narrative_arc, eyebrow_tag, revision, updated_at
             ) VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, '', 'opening', '01', 1, ?7)",
            params![
                slide_id,
                did,
                rendered.slide_uid,
                SlideLayoutKind::HeroCover.as_str(),
                slide_rel_path,
                rendered.content_sha256,
                now_ms
            ],
        ) {
            if ws_root.exists() {
                cleanup_staged_files(&ws_root, &staged_slide_paths);
            }
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed creating initial deck slide: {e}"),
                None,
                None,
                request_id,
            );
        }
        if let Err(e) =
            upsert_rendered_slide_slots(&tx, &slide_id, &rendered.extracted_slots, now_ms)
        {
            if ws_root.exists() {
                cleanup_staged_files(&ws_root, &staged_slide_paths);
            }
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed inserting initial slide wording slots: {e}"),
                None,
                None,
                request_id,
            );
        }
        Some(did)
    } else {
        None
    };

    if let Err(e) = tx.execute(
        "INSERT INTO deliverable_capsules (
            id, tenant_id, project_id, kind, slug, title, audience, goal,
            html_relpath, blueprint_relpath, artifact_manifest_relpath,
            deck_id, session_id, source_attachment_ids_json, revision,
            created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 1, ?15, ?15)",
        params![
            capsule_id,
            principal.tenant_id,
            project_id.trim(),
            kind.as_str(),
            slug,
            title,
            req.audience.trim(),
            req.goal.trim(),
            html_relpath,
            blueprint_relpath,
            artifact_manifest_relpath,
            deck_id,
            session_id,
            att_json,
            now_ms,
        ],
    ) {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed inserting deliverable capsule: {e}"),
            None,
            None,
            request_id,
        );
    }

    let carryover_note = req
        .carryover_summary
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("\n- **Carryover Summary:** {s}"))
        .unwrap_or_default();

    let mut initial_keys = vec![
        DeliverableSpecKey::Blueprint,
        DeliverableSpecKey::SurfaceSpecs,
        DeliverableSpecKey::CraftAndInteraction,
        DeliverableSpecKey::QaAndBinding,
    ];
    if kind == DeliverableKind::App {
        initial_keys.insert(2, DeliverableSpecKey::DataContract);
    }

    let mut initial_specs = Vec::new();
    for spec_key in initial_keys {
        let md = match spec_key {
            DeliverableSpecKey::Blueprint => format!(
                "# BLUEPRINT — {title}\n\n- **Kind:** `{}`\n- **Slug:** `{slug}`\n- **Audience:** {}\n- **Goal:** {}{carryover_note}\n\n## Storyboard & Narrative\n\n### SLD-01: {title}\n- **Key Metric:** TBD\n- **Speaker Notes:** Opening narrative\n",
                kind.as_str(),
                if req.audience.trim().is_empty() { "General" } else { req.audience.trim() },
                if req.goal.trim().is_empty() { "Deliver core value" } else { req.goal.trim() },
            ),
            DeliverableSpecKey::SurfaceSpecs => format!(
                "# SURFACE_SPECS — {title}\n\n- **Deliverable Kind:** `{}`\n- **Primary Surface:** `{html_relpath}`\n",
                kind.as_str()
            ),
            DeliverableSpecKey::DataContract => format!(
                "# DATA_CONTRACT — {title}\n\n- [INFERRED] FE ViewModel & Actions for `{slug}`\n"
            ),
            DeliverableSpecKey::CraftAndInteraction => format!(
                "# CRAFT_AND_INTERACTION — {title}\n\n- **Creative Direction:** Tailored for `{}`\n",
                if req.audience.trim().is_empty() { kind.as_str() } else { req.audience.trim() }
            ),
            DeliverableSpecKey::QaAndBinding => format!(
                "# QA_AND_BINDING — {title}\n\n- **Capsule ID:** `{capsule_id}`\n- **Blueprint:** `{blueprint_relpath}`\n- **HTML:** `{html_relpath}`\n"
            ),
        };
        let doc_id = Uuid::new_v4().to_string();
        let sha = sha256_hex(md.as_bytes());
        if let Err(e) = tx.execute(
            "INSERT INTO deliverable_spec_documents (
                id, tenant_id, capsule_id, project_id, spec_key, revision,
                content_sha256, content_markdown, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)",
            params![
                doc_id,
                principal.tenant_id,
                capsule_id,
                project_id.trim(),
                spec_key.as_str(),
                sha,
                md,
                now_ms
            ],
        ) {
            if ws_root.exists() {
                cleanup_staged_files(&ws_root, &staged_slide_paths);
            }
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!(
                    "Failed inserting deliverable spec '{}': {e}",
                    spec_key.as_str()
                ),
                None,
                None,
                request_id,
            );
        }
        initial_specs.push(DeliverableSpecDocRecord {
            id: doc_id,
            tenant_id: principal.tenant_id.clone(),
            capsule_id: capsule_id.clone(),
            project_id: project_id.trim().to_string(),
            spec_key,
            revision: 1,
            content_sha256: sha,
            content_markdown: md,
            updated_at: now_ms,
        });
    }

    if let Err(e) = tx.commit() {
        if ws_root.exists() {
            cleanup_staged_files(&ws_root, &staged_slide_paths);
        }
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing deliverable transaction: {e}"),
            None,
            None,
            request_id,
        );
    }

    let capsule = DeliverableCapsuleRecord {
        id: capsule_id,
        tenant_id: principal.tenant_id,
        project_id: project_id.trim().to_string(),
        kind,
        slug: slug.clone(),
        title,
        audience: req.audience.trim().to_string(),
        goal: req.goal.trim().to_string(),
        html_relpath,
        blueprint_relpath,
        artifact_manifest_relpath,
        deck_id,
        session_id,
        source_attachment_ids: req.source_attachment_ids,
        revision: 1,
        created_at: now_ms,
        updated_at: now_ms,
    };

    if ws_root.exists() {
        for spec in &initial_specs {
            if let Err(e) = atomic_write_deliverable_spec_file(
                &ws_root,
                capsule.kind,
                &capsule.slug,
                spec.spec_key,
                Uuid::new_v4(),
                spec.content_markdown.as_bytes(),
            ) {
                eprintln!(
                    "[deliverables] disk spec mirror failed ({}): {e}",
                    spec.spec_key.as_str()
                );
            }
        }
        if let Err(e) = write_capsule_artifact_manifest_to_disk(&ws_root, &capsule) {
            eprintln!("[deliverables] artifact.json disk mirror failed: {e}");
        }
    }

    json_ok(
        CreateDeliverableResponseData {
            capsule,
            created_session_id,
            initial_specs,
        },
        request_id,
    )
}

// =============================================================================
// 2. GET & PUT /api/v1/projects/:id/deliverables/:capsule_id/specs/:spec_key
// =============================================================================

pub async fn handle_get_deliverable_spec(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, capsule_id, spec_key_raw)): AxumPath<(String, String, String)>,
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
    let spec_key = match DeliverableSpecKey::parse(&spec_key_raw) {
        Ok(k) => k,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_SPEC_KEY",
                e.to_string(),
                Some("specKey"),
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
    if let Err(resp) = load_capsule_by_id(
        &conn,
        &principal.tenant_id,
        project_id.trim(),
        &capsule_id,
        &request_id,
    ) {
        return resp;
    }

    let doc: Option<DeliverableSpecDocRecord> = conn
        .query_row(
            "SELECT id, tenant_id, capsule_id, project_id, revision, content_sha256, content_markdown, updated_at
             FROM deliverable_spec_documents
             WHERE tenant_id = ?1 AND capsule_id = ?2 AND project_id = ?3 AND spec_key = ?4",
            params![
                principal.tenant_id,
                capsule_id.trim(),
                project_id.trim(),
                spec_key.as_str()
            ],
            |r| {
                Ok(DeliverableSpecDocRecord {
                    id: r.get(0)?,
                    tenant_id: r.get(1)?,
                    capsule_id: r.get(2)?,
                    project_id: r.get(3)?,
                    spec_key,
                    revision: r.get(4)?,
                    content_sha256: r.get(5)?,
                    content_markdown: r.get(6)?,
                    updated_at: r.get(7)?,
                })
            },
        )
        .optional()
        .unwrap_or(None);

    match doc {
        Some(spec) => json_ok(DeliverableSpecResponseData { spec }, request_id),
        None => json_err(
            StatusCode::NOT_FOUND,
            "DELIVERABLE_SPEC_NOT_FOUND",
            format!(
                "Spec '{}' not found on capsule '{}'",
                spec_key.as_str(),
                capsule_id
            ),
            Some("specKey"),
            None,
            request_id,
        ),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliverableSpecResponseData {
    pub spec: DeliverableSpecDocRecord,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutDeliverableSpecRequest {
    pub content_markdown: String,
    pub expected_revision: i64,
}

pub async fn handle_put_deliverable_spec(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, capsule_id, spec_key_raw)): AxumPath<(String, String, String)>,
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
    let spec_key = match DeliverableSpecKey::parse(&spec_key_raw) {
        Ok(k) => k,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_SPEC_KEY",
                e.to_string(),
                Some("specKey"),
                None,
                request_id,
            );
        }
    };
    if body.len() > MAX_DELIVERABLE_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Spec markdown payload exceeds limit",
            None,
            None,
            request_id,
        );
    }
    let req: PutDeliverableSpecRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid PUT deliverable spec payload: {e}"),
                None,
                None,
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
    let capsule = match load_capsule_by_id(
        &conn,
        &principal.tenant_id,
        project_id.trim(),
        &capsule_id,
        &request_id,
    ) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let now_ms = Utc::now().timestamp_millis();
    let new_sha = sha256_hex(req.content_markdown.as_bytes());
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Failed starting transaction: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let existing: Option<(String, i64)> = match tx
        .query_row(
            "SELECT id, revision FROM deliverable_spec_documents
             WHERE tenant_id = ?1 AND capsule_id = ?2 AND project_id = ?3 AND spec_key = ?4",
            params![
                principal.tenant_id,
                capsule.id,
                project_id.trim(),
                spec_key.as_str()
            ],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed querying existing deliverable spec: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let (doc_id, next_rev) = match existing {
        Some((id, current_rev)) => {
            if req.expected_revision != current_rev {
                return json_err(
                    StatusCode::CONFLICT,
                    "SPEC_REVISION_CONFLICT",
                    format!(
                        "Revision conflict on '{}': expected {}, actual {}",
                        spec_key.as_str(),
                        req.expected_revision,
                        current_rev
                    ),
                    Some("expectedRevision"),
                    Some(serde_json::json!({
                        "expectedRevision": req.expected_revision,
                        "actualRevision": current_rev,
                    })),
                    request_id,
                );
            }
            let nr = current_rev + 1;
            if let Err(e) = tx.execute(
                "UPDATE deliverable_spec_documents
                 SET revision = ?1, content_sha256 = ?2, content_markdown = ?3, updated_at = ?4
                 WHERE id = ?5 AND tenant_id = ?6 AND revision = ?7",
                params![
                    nr,
                    new_sha,
                    req.content_markdown,
                    now_ms,
                    id,
                    principal.tenant_id,
                    current_rev
                ],
            ) {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed updating deliverable spec: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
            (id, nr)
        }
        None => {
            if req.expected_revision != 0 {
                return json_err(
                    StatusCode::CONFLICT,
                    "SPEC_REVISION_CONFLICT",
                    format!(
                        "Revision conflict on new '{}': expected {}, actual 0",
                        spec_key.as_str(),
                        req.expected_revision
                    ),
                    Some("expectedRevision"),
                    Some(serde_json::json!({
                        "expectedRevision": req.expected_revision,
                        "actualRevision": 0,
                    })),
                    request_id,
                );
            }
            let id = Uuid::new_v4().to_string();
            if let Err(e) = tx.execute(
                "INSERT INTO deliverable_spec_documents (
                    id, tenant_id, capsule_id, project_id, spec_key, revision,
                    content_sha256, content_markdown, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)",
                params![
                    id,
                    principal.tenant_id,
                    capsule.id,
                    project_id.trim(),
                    spec_key.as_str(),
                    new_sha,
                    req.content_markdown,
                    now_ms
                ],
            ) {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed inserting deliverable spec: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
            (id, 1)
        }
    };

    if let Err(e) = tx.execute(
        "UPDATE deliverable_capsules SET updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3 AND project_id = ?4",
        params![now_ms, capsule.id, principal.tenant_id, project_id.trim()],
    ) {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed updating deliverable capsule timestamp: {e}"),
            None,
            None,
            request_id,
        );
    }
    if spec_key == DeliverableSpecKey::Blueprint {
        if let Some(ref did) = capsule.deck_id {
            if let Err(e) = tx.execute(
                "UPDATE presentation_decks SET blueprint_spec_rev = ?1, updated_at = ?2
                 WHERE id = ?3 AND project_id = ?4
                   AND EXISTS (SELECT 1 FROM projects p WHERE p.id = presentation_decks.project_id AND p.tenant_id = ?5 AND p.trash_deleted_at IS NULL)",
                params![next_rev, now_ms, did, project_id.trim(), principal.tenant_id],
            ) {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed updating presentation deck blueprint_spec_rev: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
        }
    }

    if let Err(e) = tx.commit() {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing deliverable spec update: {e}"),
            None,
            None,
            request_id,
        );
    }

    if ws_root.exists() {
        if let Err(e) = atomic_write_deliverable_spec_file(
            &ws_root,
            capsule.kind,
            &capsule.slug,
            spec_key,
            Uuid::new_v4(),
            req.content_markdown.as_bytes(),
        ) {
            eprintln!(
                "[deliverables] disk spec mirror failed ({}): {e}",
                spec_key.as_str()
            );
        }
    }

    let spec = DeliverableSpecDocRecord {
        id: doc_id,
        tenant_id: principal.tenant_id,
        capsule_id: capsule.id,
        project_id: project_id.trim().to_string(),
        spec_key,
        revision: next_rev,
        content_sha256: new_sha,
        content_markdown: req.content_markdown,
        updated_at: now_ms,
    };
    json_ok(DeliverableSpecResponseData { spec }, request_id)
}

// =============================================================================
// 3. POST /api/v1/projects/:id/deliverables/:capsule_id/sync-blueprint
// =============================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlueprintSlideSyncInput {
    #[serde(default)]
    pub slide_id: Option<String>,
    #[serde(default)]
    pub slide_code: Option<String>,
    #[serde(default, alias = "headline")]
    pub heading: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub kpis: Vec<String>,
    #[serde(default)]
    pub kpi_summary: Option<String>,
    #[serde(default)]
    pub speaker_notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBlueprintRequest {
    pub direction: String,
    pub expected_revision: i64,
    #[serde(default)]
    pub html: Option<String>,
    #[serde(default, alias = "slidePatches")]
    pub slides: Vec<BlueprintSlideSyncInput>,
    #[serde(default)]
    pub markdown_override: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBlueprintResponseData {
    pub capsule: DeliverableCapsuleRecord,
    pub blueprint_spec: DeliverableSpecDocRecord,
    pub capsule_id: String,
    pub direction: String,
    pub blueprint_revision: i64,
    pub deck_revision: Option<i64>,
    pub blueprint_markdown: String,
    pub synced_slide_count: usize,
}

fn extract_attr_values(html: &str, attr_name: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = html.to_ascii_lowercase();
    let needle = format!("{attr_name}=\"");
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find(&needle) {
        let start = cursor + rel + needle.len();
        let Some(end_rel) = html[start..].find('"') else {
            break;
        };
        let val = html[start..start + end_rel].trim().to_string();
        if !val.is_empty() {
            out.push(val);
        }
        cursor = start + end_rel + 1;
    }
    out
}

fn extract_slides_from_html(html: &str) -> Vec<BlueprintSlideSyncInput> {
    let mut heading_texts = extract_tag_inner_texts(html, "h1");
    heading_texts.extend(extract_tag_inner_texts(html, "h2"));
    let kpi_texts = extract_attr_values(html, "data-kpi-value");
    let note_texts = extract_attr_values(html, "data-speaker-notes");

    let mut extracted = Vec::new();
    if heading_texts.is_empty() && kpi_texts.is_empty() && note_texts.is_empty() {
        return extracted;
    }
    let count = heading_texts.len().max(1);
    for idx in 0..count {
        let slide_kpis = if let Some(val) = kpi_texts.get(idx) {
            vec![val.clone()]
        } else if idx == 0 && count == 1 {
            kpi_texts.clone()
        } else {
            Vec::new()
        };
        extracted.push(BlueprintSlideSyncInput {
            slide_id: Some(format!("SLD-{:02}", idx + 1)),
            slide_code: None,
            heading: heading_texts.get(idx).cloned(),
            subtitle: None,
            kpis: slide_kpis,
            kpi_summary: None,
            speaker_notes: note_texts.get(idx).cloned(),
        });
    }
    extracted
}

fn extract_tag_inner_texts(html: &str, tag: &str) -> Vec<String> {
    let mut out = Vec::new();
    let open_pat = format!("<{tag}");
    let close_pat = format!("</{tag}>");
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find(&open_pat) {
        let start = cursor + rel;
        let Some(gt_rel) = lower[start..].find('>') else {
            break;
        };
        let body_start = start + gt_rel + 1;
        let Some(end_rel) = lower[body_start..].find(&close_pat) else {
            break;
        };
        let raw_inner = &html[body_start..body_start + end_rel];
        let stripped = strip_html_tags_inline(raw_inner).trim().to_string();
        if !stripped.is_empty() {
            out.push(stripped);
        }
        cursor = body_start + end_rel + close_pat.len();
    }
    out
}

fn strip_html_tags_inline(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn merge_slides_into_blueprint_markdown(
    existing_md: &str,
    title: &str,
    slides: &[BlueprintSlideSyncInput],
) -> String {
    let header_part = if let Some(idx) = existing_md.find("## Storyboard") {
        existing_md[..idx].trim_end().to_string()
    } else if !existing_md.trim().is_empty() {
        existing_md.trim_end().to_string()
    } else {
        format!("# BLUEPRINT — {title}")
    };

    let mut sb = String::new();
    sb.push_str("## Storyboard & Narrative\n\n");
    for (idx, slide) in slides.iter().enumerate() {
        let sid = slide
            .slide_code
            .as_deref()
            .or(slide.slide_id.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("SLD-{:02}", idx + 1));
        let heading = slide
            .heading
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Slide");
        sb.push_str(&format!("### {sid}: {heading}\n"));
        let mut combined_kpis = slide.kpis.clone();
        if combined_kpis.is_empty() {
            if let Some(ref summary) = slide.kpi_summary {
                if !summary.trim().is_empty() && summary.trim() != " |  | " {
                    combined_kpis.push(summary.trim().to_string());
                }
            }
        }
        if !combined_kpis.is_empty() {
            sb.push_str(&format!("- **KPIs:** {}\n", combined_kpis.join(" | ")));
        }
        if let Some(ref notes) = slide.speaker_notes {
            if !notes.trim().is_empty() {
                sb.push_str(&format!("- **Speaker Notes:** {}\n", notes.trim()));
            }
        }
        sb.push('\n');
    }
    format!("{header_part}\n\n{}", sb.trim_end())
}

fn parse_slides_from_blueprint_markdown(md: &str) -> Vec<(String, String, String)> {
    let mut out: Vec<(String, String, String)> = Vec::new();
    let mut cur_title: Option<String> = None;
    let mut cur_notes = String::new();
    for line in md.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("### ") {
            if let Some(prev_t) = cur_title.take() {
                out.push((
                    format!("SLD-{:02}", out.len() + 1),
                    prev_t,
                    cur_notes.trim().to_string(),
                ));
                cur_notes.clear();
            }
            let clean = rest
                .split_once(':')
                .map(|(_, rhs)| rhs.trim())
                .unwrap_or(rest)
                .to_string();
            cur_title = Some(clean);
        } else if cur_title.is_some() && trimmed.to_ascii_lowercase().contains("speaker notes:") {
            if let Some((_, rhs)) = trimmed.split_once(':') {
                cur_notes = rhs.trim().to_string();
            }
        }
    }
    if let Some(prev_t) = cur_title {
        out.push((
            format!("SLD-{:02}", out.len() + 1),
            prev_t,
            cur_notes.trim().to_string(),
        ));
    }
    out
}

pub async fn handle_sync_deliverable_blueprint(
    State(state): State<DaemonAppState>,
    AxumPath((project_id, capsule_id)): AxumPath<(String, String)>,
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
    if body.len() > MAX_DELIVERABLE_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Sync blueprint payload exceeds limit",
            None,
            None,
            request_id,
        );
    }
    let req: SyncBlueprintRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid sync-blueprint payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if !matches!(
        req.direction.as_str(),
        "html_to_blueprint" | "blueprint_to_html"
    ) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "direction must be 'html_to_blueprint' or 'blueprint_to_html'",
            Some("direction"),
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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);
    let capsule = match load_capsule_by_id(
        &conn,
        &principal.tenant_id,
        project_id.trim(),
        &capsule_id,
        &request_id,
    ) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    if req.direction == "blueprint_to_html" && capsule.deck_id.is_none() {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "BLUEPRINT_SYNC_NO_DECK",
            "blueprint_to_html requires a linked presentation deck on this deliverable capsule",
            Some("direction"),
            None,
            request_id,
        );
    }

    let now_ms = Utc::now().timestamp_millis();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Failed starting transaction: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let existing_bp: Option<(String, i64, String)> = match tx
        .query_row(
            "SELECT id, revision, content_markdown FROM deliverable_spec_documents
             WHERE tenant_id = ?1 AND capsule_id = ?2 AND project_id = ?3 AND spec_key = 'BLUEPRINT.md'",
            params![principal.tenant_id, capsule.id, project_id.trim()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
    {
        Ok(row) => row,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed reading existing BLUEPRINT.md: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let (bp_doc_id, current_bp_rev, current_bp_md) =
        existing_bp.unwrap_or_else(|| (Uuid::new_v4().to_string(), 0, String::new()));

    let exp = req.expected_revision;
    if exp != current_bp_rev {
        return json_err(
            StatusCode::CONFLICT,
            "SPEC_REVISION_CONFLICT",
            format!("BLUEPRINT.md revision conflict: expected {exp}, actual {current_bp_rev}"),
            Some("expectedRevision"),
            Some(serde_json::json!({
                "expectedRevision": exp,
                "actualRevision": current_bp_rev,
            })),
            request_id,
        );
    }

    enum SyncBpError {
        Sql(rusqlite::Error),
        Stage(Response),
    }
    impl From<rusqlite::Error> for SyncBpError {
        fn from(e: rusqlite::Error) -> Self {
            Self::Sql(e)
        }
    }

    let mut staged_new_paths: Vec<String> = Vec::new();
    let mut removed_slide_paths: Vec<String> = Vec::new();

    let sync_result: Result<(i64, String, String, Option<i64>, usize), SyncBpError> = (|| {
        let (next_bp_rev, next_bp_md, next_sha, deck_rev, synced_slide_count) = if req.direction
            == "html_to_blueprint"
        {
            let slides_to_sync = if !req.slides.is_empty() {
                req.slides.clone()
            } else if let Some(ref html) = req.html {
                extract_slides_from_html(html)
            } else {
                Vec::new()
            };
            let merged_md = if let Some(ref ov) = req.markdown_override {
                if !ov.trim().is_empty() {
                    ov.clone()
                } else {
                    merge_slides_into_blueprint_markdown(
                        &current_bp_md,
                        &capsule.title,
                        &slides_to_sync,
                    )
                }
            } else {
                merge_slides_into_blueprint_markdown(
                    &current_bp_md,
                    &capsule.title,
                    &slides_to_sync,
                )
            };
            let next_rev = current_bp_rev + 1;
            let sha = sha256_hex(merged_md.as_bytes());
            if current_bp_rev == 0 {
                tx.execute(
                    "INSERT INTO deliverable_spec_documents (
                            id, tenant_id, capsule_id, project_id, spec_key, revision,
                            content_sha256, content_markdown, updated_at
                         ) VALUES (?1, ?2, ?3, ?4, 'BLUEPRINT.md', ?5, ?6, ?7, ?8)",
                    params![
                        bp_doc_id,
                        principal.tenant_id,
                        capsule.id,
                        project_id.trim(),
                        next_rev,
                        sha,
                        merged_md,
                        now_ms
                    ],
                )?;
            } else {
                tx.execute(
                        "UPDATE deliverable_spec_documents
                         SET revision = ?1, content_sha256 = ?2, content_markdown = ?3, updated_at = ?4
                         WHERE id = ?5 AND tenant_id = ?6",
                        params![next_rev, sha, merged_md, now_ms, bp_doc_id, principal.tenant_id],
                    )?;
            }
            let d_rev = if let Some(ref did) = capsule.deck_id {
                tx.execute(
                        "UPDATE presentation_decks SET blueprint_spec_rev = ?1, updated_at = ?2
                         WHERE id = ?3 AND project_id = ?4
                           AND EXISTS (SELECT 1 FROM projects p WHERE p.id = presentation_decks.project_id AND p.tenant_id = ?5 AND p.trash_deleted_at IS NULL)",
                        params![next_rev, now_ms, did, project_id.trim(), principal.tenant_id],
                    )?;
                tx.query_row(
                        "SELECT pd.revision FROM presentation_decks pd
                         JOIN projects p ON p.id = pd.project_id
                         WHERE pd.id = ?1 AND pd.project_id = ?2 AND p.tenant_id = ?3 AND p.trash_deleted_at IS NULL",
                        params![did, project_id.trim(), principal.tenant_id],
                        |r| r.get::<_, i64>(0),
                    )
                    .optional()?
            } else {
                None
            };
            (next_rev, merged_md, sha, d_rev, slides_to_sync.len())
        } else {
            let parsed_slides = parse_slides_from_blueprint_markdown(&current_bp_md);
            let effective_slides = if parsed_slides.is_empty() {
                vec![("SLD-01".to_string(), capsule.title.clone(), String::new())]
            } else {
                parsed_slides.clone()
            };
            let Some(ref did) = capsule.deck_id else {
                return Err(SyncBpError::Stage(json_err(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        "BLUEPRINT_SYNC_NO_DECK",
                        "blueprint_to_html requires a linked presentation deck on this deliverable capsule",
                        Some("direction"),
                        None,
                        request_id.clone(),
                    )));
            };
            let deck_owned: Option<i64> = tx
                    .query_row(
                        "SELECT 1 FROM presentation_decks pd
                         JOIN projects p ON p.id = pd.project_id
                         WHERE pd.id = ?1 AND pd.project_id = ?2 AND p.tenant_id = ?3 AND p.trash_deleted_at IS NULL",
                        params![did, project_id.trim(), principal.tenant_id],
                        |r| r.get(0),
                    )
                    .optional()?;
            if deck_owned.is_none() {
                return Err(SyncBpError::Stage(json_err(
                    StatusCode::NOT_FOUND,
                    "DECK_NOT_FOUND",
                    "Linked presentation deck not found in tenant/project scope",
                    Some("capsuleId"),
                    None,
                    request_id.clone(),
                )));
            }
            for (idx, (_sld_code, heading, notes)) in effective_slides.iter().enumerate() {
                let slide_idx = idx as i64;
                let layout = if idx == 0 {
                    SlideLayoutKind::HeroCover
                } else {
                    SlideLayoutKind::SplitComparison
                };
                let eyebrow = format!("{:02}", idx + 1);
                let existing_slide: Option<(String, String, i64, String)> = tx
                        .query_row(
                            "SELECT id, slide_uid, revision, html_path FROM deck_slides
                             WHERE deck_id = ?1 AND slide_index = ?2
                               AND deck_id IN (SELECT pd.id FROM presentation_decks pd JOIN projects p ON p.id = pd.project_id WHERE pd.id = ?1 AND pd.project_id = ?3 AND p.tenant_id = ?4)",
                            params![did, slide_idx, project_id.trim(), principal.tenant_id],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                        )
                        .optional()?;
                let (target_uid, next_rev, old_html_path_opt) = match existing_slide {
                    Some((_, ref uid, cur_rev, ref old_path)) => {
                        (uid.clone(), cur_rev + 1, Some(old_path.clone()))
                    }
                    None => (generate_slide_uid(), 1, None),
                };
                let rendered = render_branded_slide(&RenderSlideRequest {
                    slide_uid: Some(target_uid),
                    layout_kind: layout,
                    theme_preset: "clean-modern".to_string(),
                    aspect_ratio: "16:9".to_string(),
                    eyebrow_tag: eyebrow.clone(),
                    headline: heading.clone(),
                    subtitle: notes.clone(),
                    primary_tokens_css: String::new(),
                    icon_manifest_version: "1".to_string(),
                });
                let tx_uuid = Uuid::new_v4().simple().to_string();
                let slide_rel_path = if ws_root.exists() {
                    let path = stage_tx_owned_slide_html_file(
                        &ws_root,
                        did,
                        &rendered.slide_uid,
                        false,
                        next_rev,
                        &tx_uuid,
                        &rendered.html,
                    )
                    .map_err(SyncBpError::Stage)?;
                    staged_new_paths.push(path.clone());
                    if let Some(old_path) = old_html_path_opt {
                        if old_path != path {
                            removed_slide_paths.push(old_path);
                        }
                    }
                    path
                } else {
                    format!(
                        "presentations/{did}/slides/{}.r{next_rev}.{tx_uuid}.html",
                        rendered.slide_uid
                    )
                };
                let slide_id = match existing_slide {
                    Some((sid, _, _, _)) => {
                        tx.execute(
                                "UPDATE deck_slides
                                 SET layout_kind = ?1, html_path = ?2, content_sha256 = ?3,
                                     speaker_notes = ?4, eyebrow_tag = ?5, revision = revision + 1, updated_at = ?6
                                 WHERE id = ?7 AND deck_id = ?8",
                                params![
                                    layout.as_str(),
                                    slide_rel_path,
                                    rendered.content_sha256,
                                    notes,
                                    eyebrow,
                                    now_ms,
                                    sid,
                                    did
                                ],
                            )?;
                        sid
                    }
                    None => {
                        let sid = format!("sld-{}", Uuid::new_v4().simple());
                        let arc = if idx == 0 { "opening" } else { "body" };
                        tx.execute(
                                "INSERT INTO deck_slides (
                                    id, deck_id, slide_uid, slide_index, layout_kind, html_path,
                                    content_sha256, speaker_notes, narrative_arc, eyebrow_tag, revision, updated_at
                                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11)",
                                params![
                                    sid,
                                    did,
                                    rendered.slide_uid,
                                    slide_idx,
                                    layout.as_str(),
                                    slide_rel_path,
                                    rendered.content_sha256,
                                    notes,
                                    arc,
                                    eyebrow,
                                    now_ms
                                ],
                            )?;
                        sid
                    }
                };
                upsert_rendered_slide_slots(&tx, &slide_id, &rendered.extracted_slots, now_ms)?;
            }
            let prune_from = effective_slides.len() as i64;
            {
                let mut rem_stmt = tx.prepare(
                        "SELECT html_path FROM deck_slides
                         WHERE deck_id = ?1 AND slide_index >= ?2
                           AND deck_id IN (SELECT pd.id FROM presentation_decks pd JOIN projects p ON p.id = pd.project_id WHERE pd.id = ?1 AND pd.project_id = ?3 AND p.tenant_id = ?4)",
                    )?;
                let rem_rows = rem_stmt.query_map(
                    params![did, prune_from, project_id.trim(), principal.tenant_id],
                    |r| r.get::<_, String>(0),
                )?;
                for r in rem_rows {
                    removed_slide_paths.push(r?);
                }
            }
            tx.execute(
                    "DELETE FROM deck_slides
                     WHERE deck_id = ?1 AND slide_index >= ?2
                       AND deck_id IN (SELECT pd.id FROM presentation_decks pd JOIN projects p ON p.id = pd.project_id WHERE pd.id = ?1 AND pd.project_id = ?3 AND p.tenant_id = ?4)",
                    params![did, prune_from, project_id.trim(), principal.tenant_id],
                )?;
            tx.execute(
                    "UPDATE presentation_decks
                     SET slides_count = ?1, revision = revision + 1, blueprint_spec_rev = ?2, updated_at = ?3
                     WHERE id = ?4 AND project_id = ?5
                       AND EXISTS (SELECT 1 FROM projects p WHERE p.id = presentation_decks.project_id AND p.tenant_id = ?6 AND p.trash_deleted_at IS NULL)",
                    params![effective_slides.len() as i64, current_bp_rev, now_ms, did, project_id.trim(), principal.tenant_id],
                )?;
            let updated_deck_rev = tx
                    .query_row(
                        "SELECT pd.revision FROM presentation_decks pd
                         JOIN projects p ON p.id = pd.project_id
                         WHERE pd.id = ?1 AND pd.project_id = ?2 AND p.tenant_id = ?3 AND p.trash_deleted_at IS NULL",
                        params![did, project_id.trim(), principal.tenant_id],
                        |r| r.get::<_, i64>(0),
                    )
                    .optional()?;
            (
                current_bp_rev,
                current_bp_md.clone(),
                sha256_hex(current_bp_md.as_bytes()),
                updated_deck_rev,
                effective_slides.len(),
            )
        };

        tx.execute(
            "UPDATE deliverable_capsules SET updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3",
            params![now_ms, capsule.id, principal.tenant_id],
        )?;
        Ok((
            next_bp_rev,
            next_bp_md,
            next_sha,
            deck_rev,
            synced_slide_count,
        ))
    })();

    let (next_bp_rev, next_bp_md, next_sha, deck_rev, synced_slide_count) = match sync_result {
        Ok(v) => v,
        Err(SyncBpError::Stage(resp)) => {
            if ws_root.exists() {
                cleanup_staged_files(&ws_root, &staged_new_paths);
            }
            return resp;
        }
        Err(SyncBpError::Sql(e)) => {
            if ws_root.exists() {
                cleanup_staged_files(&ws_root, &staged_new_paths);
            }
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed executing blueprint sync queries: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(e) = tx.commit() {
        if ws_root.exists() {
            cleanup_staged_files(&ws_root, &staged_new_paths);
        }
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing blueprint sync: {e}"),
            None,
            None,
            request_id,
        );
    }
    if ws_root.exists() && !removed_slide_paths.is_empty() {
        cleanup_staged_files(&ws_root, &removed_slide_paths);
    }

    let mut updated_capsule = capsule.clone();
    updated_capsule.updated_at = now_ms;

    if ws_root.exists() {
        if let Err(e) = atomic_write_deliverable_spec_file(
            &ws_root,
            updated_capsule.kind,
            &updated_capsule.slug,
            DeliverableSpecKey::Blueprint,
            Uuid::new_v4(),
            next_bp_md.as_bytes(),
        ) {
            eprintln!("[deliverables] disk blueprint mirror failed: {e}");
        }
        if let Err(e) = write_capsule_artifact_manifest_to_disk(&ws_root, &updated_capsule) {
            eprintln!("[deliverables] artifact.json disk mirror failed: {e}");
        }
    }

    let blueprint_spec = DeliverableSpecDocRecord {
        id: bp_doc_id,
        tenant_id: principal.tenant_id,
        capsule_id: updated_capsule.id.clone(),
        project_id: project_id.trim().to_string(),
        spec_key: DeliverableSpecKey::Blueprint,
        revision: next_bp_rev,
        content_sha256: next_sha,
        content_markdown: next_bp_md.clone(),
        updated_at: now_ms,
    };

    json_ok(
        SyncBlueprintResponseData {
            capsule_id: updated_capsule.id.clone(),
            capsule: updated_capsule,
            blueprint_spec,
            direction: req.direction,
            blueprint_revision: next_bp_rev,
            deck_revision: deck_rev,
            blueprint_markdown: next_bp_md,
            synced_slide_count,
        },
        request_id,
    )
}

// =============================================================================
// 4. Pattern Library Endpoints (`/patterns`, `/patterns/collect`, `/promote`, `/demote`)
// =============================================================================

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPatternsQuery {
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub capsule_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternLibraryListResponseData {
    pub entries: Vec<ProjectPatternEntryRecord>,
    pub markdown_revision: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternLibraryActionResponseData {
    pub entry: Option<ProjectPatternEntryRecord>,
    pub entries: Vec<ProjectPatternEntryRecord>,
    pub pattern_library_markdown: String,
    pub markdown_revision: i64,
}

fn load_pattern_entries_in_tx(
    conn: &Connection,
    tenant_id: &str,
    project_id: &str,
) -> Result<Vec<ProjectPatternEntryRecord>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, tenant_id, project_id, source_capsule_id, pattern_slug, title,
                kind_category, enforcement, scope_type, applies_to_json, spec_excerpt,
                revision, created_at, updated_at
         FROM project_pattern_entries
         WHERE tenant_id = ?1 AND project_id = ?2
         ORDER BY enforcement DESC, pattern_slug ASC",
    )?;
    let rows = stmt.query_map(params![tenant_id, project_id], |r| {
        let applies_raw: String = r.get(9)?;
        let applies_to: Vec<String> =
            serde_json::from_str(&applies_raw).unwrap_or_else(|_| vec!["all".to_string()]);
        Ok(ProjectPatternEntryRecord {
            id: r.get(0)?,
            tenant_id: r.get(1)?,
            project_id: r.get(2)?,
            source_capsule_id: r.get(3)?,
            pattern_slug: r.get(4)?,
            title: r.get(5)?,
            kind_category: r.get(6)?,
            enforcement: r.get(7)?,
            scope_type: r.get(8)?,
            applies_to,
            spec_excerpt: r.get(10)?,
            revision: r.get(11)?,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
}

fn sync_pattern_library_doc_in_tx(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    entries: &[ProjectPatternEntryRecord],
    now_ms: i64,
) -> Result<(String, i64), rusqlite::Error> {
    let md = render_pattern_library_markdown(entries);
    let sha = sha256_hex(md.as_bytes());
    let cur_rev: i64 = tx
        .query_row(
            "SELECT revision FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '07_COMPONENT_REGISTRY'",
            params![tenant_id, project_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let next_rev = cur_rev + 1;
    tx.execute(
        "INSERT INTO hidden_spec_documents (
            id, tenant_id, project_id, spec_key, revision,
            content_sha256, content_markdown, updated_at
         ) VALUES (?1, ?2, ?3, '07_COMPONENT_REGISTRY', ?4, ?5, ?6, ?7)
         ON CONFLICT(tenant_id, project_id, spec_key) DO UPDATE SET
            revision = excluded.revision,
            content_sha256 = excluded.content_sha256,
            content_markdown = excluded.content_markdown,
            updated_at = excluded.updated_at",
        params![
            Uuid::new_v4().to_string(),
            tenant_id,
            project_id,
            next_rev,
            sha,
            md,
            now_ms
        ],
    )?;
    Ok((md, next_rev))
}

pub async fn handle_list_project_patterns(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    Query(query): Query<ListPatternsQuery>,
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

    let all_entries =
        match load_pattern_entries_in_tx(&conn, &principal.tenant_id, project_id.trim()) {
            Ok(v) => v,
            Err(e) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed querying pattern entries: {e}"),
                    None,
                    None,
                    request_id,
                );
            }
        };

    let kind_norm = query
        .kind
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let scope_norm = query
        .scope
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let capsule_norm = query
        .capsule_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let entries: Vec<ProjectPatternEntryRecord> = all_entries
        .into_iter()
        .filter(|e| {
            let kind_ok = kind_norm.as_deref().is_none_or(|k| {
                e.applies_to
                    .iter()
                    .any(|a| a.eq_ignore_ascii_case("all") || a.eq_ignore_ascii_case(k))
            });
            let scope_ok = scope_norm
                .as_deref()
                .is_none_or(|s| e.scope_type.eq_ignore_ascii_case(s));
            let capsule_ok = if e.scope_type.eq_ignore_ascii_case("capsule") {
                capsule_norm.is_none_or(|cid| e.source_capsule_id.as_deref() == Some(cid))
            } else {
                true
            };
            kind_ok && scope_ok && capsule_ok
        })
        .collect();

    let markdown_revision: i64 = conn
        .query_row(
            "SELECT revision FROM hidden_spec_documents
             WHERE tenant_id = ?1 AND project_id = ?2 AND spec_key = '07_COMPONENT_REGISTRY'",
            params![principal.tenant_id, project_id.trim()],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None)
        .unwrap_or(1);

    json_ok(
        PatternLibraryListResponseData {
            entries,
            markdown_revision,
        },
        request_id,
    )
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternUpsertRequest {
    #[serde(default)]
    pub source_capsule_id: Option<String>,
    #[serde(default)]
    pub pattern_slug: Option<String>,
    #[serde(default)]
    pub pattern_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default = "default_ux_pattern_category")]
    pub kind_category: String,
    #[serde(default = "default_project_scope")]
    pub scope_type: String,
    #[serde(default)]
    pub applies_to: Vec<String>,
    #[serde(default)]
    pub spec_excerpt: String,
    #[serde(default)]
    pub summary: Option<String>,
}

fn default_ux_pattern_category() -> String {
    "ux_pattern".to_string()
}

fn default_project_scope() -> String {
    "project".to_string()
}

fn normalize_pattern_category(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "component" => "component",
        "fx_recipe" => "fx_recipe",
        "layout_grammar" => "layout_grammar",
        _ => "ux_pattern",
    }
}

fn normalize_scope_type(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "capsule" => "capsule",
        "kind" => "kind",
        _ => "project",
    }
}

fn normalize_applies_to(raw: &[String]) -> Vec<String> {
    let cleaned: Vec<String> = raw
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "all" | "app" | "website" | "web" | "deck"))
        .map(|s| if s == "web" { "website".to_string() } else { s })
        .collect();
    if cleaned.is_empty() {
        vec!["all".to_string()]
    } else {
        cleaned
    }
}

async fn upsert_pattern_with_enforcement(
    state: DaemonAppState,
    project_id: String,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
    enforcement: &'static str,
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
    if body.len() > MAX_DELIVERABLE_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Pattern payload exceeds limit",
            None,
            None,
            request_id,
        );
    }
    let req: PatternUpsertRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid pattern payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let slug = req
        .pattern_slug
        .as_deref()
        .or(req.pattern_id.as_deref())
        .map(slugify)
        .unwrap_or_else(|| slugify(&req.title));
    let title = if req.title.trim().is_empty() {
        slug.clone()
    } else {
        req.title.trim().to_string()
    };
    let excerpt = if !req.spec_excerpt.trim().is_empty() {
        req.spec_excerpt.trim().to_string()
    } else {
        req.summary.unwrap_or_default().trim().to_string()
    };
    let kind_category = normalize_pattern_category(&req.kind_category);
    let scope_type = normalize_scope_type(&req.scope_type);
    let applies_to = normalize_applies_to(&req.applies_to);
    let applies_json = serde_json::to_string(&applies_to).unwrap_or_else(|_| "[\"all\"]".into());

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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);

    if let Some(ref src_cid) = req.source_capsule_id {
        if !src_cid.trim().is_empty() {
            let owned: Option<String> = conn
                .query_row(
                    "SELECT id FROM deliverable_capsules WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
                    params![src_cid.trim(), principal.tenant_id, project_id.trim()],
                    |r| r.get(0),
                )
                .optional()
                .unwrap_or(None);
            if owned.is_none() {
                return json_err(
                    StatusCode::NOT_FOUND,
                    "CAPSULE_NOT_FOUND",
                    format!("sourceCapsuleId '{}' not found in project", src_cid.trim()),
                    Some("sourceCapsuleId"),
                    None,
                    request_id,
                );
            }
        }
    }

    let now_ms = Utc::now().timestamp_millis();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Failed starting transaction: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    // Zero Auto-Promote & Zero Auto-Demote: calling `collect` NEVER overwrites an already `promoted` pattern
    let upsert_sql = if enforcement == "reference" {
        "INSERT INTO project_pattern_entries (
            id, tenant_id, project_id, source_capsule_id, pattern_slug, title,
            kind_category, enforcement, scope_type, applies_to_json, spec_excerpt,
            revision, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?12)
         ON CONFLICT(tenant_id, project_id, pattern_slug) DO UPDATE SET
            source_capsule_id = COALESCE(excluded.source_capsule_id, project_pattern_entries.source_capsule_id),
            title = excluded.title,
            kind_category = excluded.kind_category,
            spec_excerpt = CASE WHEN excluded.spec_excerpt != '' THEN excluded.spec_excerpt ELSE project_pattern_entries.spec_excerpt END,
            revision = project_pattern_entries.revision + 1,
            updated_at = excluded.updated_at
         WHERE project_pattern_entries.enforcement != 'promoted'"
    } else {
        "INSERT INTO project_pattern_entries (
            id, tenant_id, project_id, source_capsule_id, pattern_slug, title,
            kind_category, enforcement, scope_type, applies_to_json, spec_excerpt,
            revision, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?12)
         ON CONFLICT(tenant_id, project_id, pattern_slug) DO UPDATE SET
            source_capsule_id = COALESCE(excluded.source_capsule_id, project_pattern_entries.source_capsule_id),
            title = excluded.title,
            kind_category = excluded.kind_category,
            enforcement = excluded.enforcement,
            scope_type = excluded.scope_type,
            applies_to_json = excluded.applies_to_json,
            spec_excerpt = CASE WHEN excluded.spec_excerpt != '' THEN excluded.spec_excerpt ELSE project_pattern_entries.spec_excerpt END,
            revision = project_pattern_entries.revision + 1,
            updated_at = excluded.updated_at"
    };
    if let Err(e) = tx.execute(
        upsert_sql,
        params![
            Uuid::new_v4().to_string(),
            principal.tenant_id,
            project_id.trim(),
            req.source_capsule_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty()),
            slug,
            title,
            kind_category,
            enforcement,
            scope_type,
            applies_json,
            excerpt,
            now_ms
        ],
    ) {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed upserting pattern entry: {e}"),
            None,
            None,
            request_id,
        );
    }

    let entries = match load_pattern_entries_in_tx(&tx, &principal.tenant_id, project_id.trim()) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed reloading pattern entries: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    let (pattern_library_markdown, markdown_revision) = match sync_pattern_library_doc_in_tx(
        &tx,
        &principal.tenant_id,
        project_id.trim(),
        &entries,
        now_ms,
    ) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed syncing PATTERN_LIBRARY.md in SQLite: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    if let Err(e) = tx.commit() {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing pattern update: {e}"),
            None,
            None,
            request_id,
        );
    }

    if ws_root.exists() {
        if let Err(e) = atomic_write_project_spec_file(
            &ws_root,
            ProjectSpecKey::PatternLibrary,
            Uuid::new_v4(),
            pattern_library_markdown.as_bytes(),
        ) {
            eprintln!("[deliverables] disk PATTERN_LIBRARY.md mirror failed: {e}");
        }
    }

    let entry = entries.iter().find(|e| e.pattern_slug == slug).cloned();
    json_ok(
        PatternLibraryActionResponseData {
            entry,
            entries,
            pattern_library_markdown,
            markdown_revision,
        },
        request_id,
    )
}

pub async fn handle_collect_project_pattern(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    upsert_pattern_with_enforcement(
        state,
        project_id,
        headers,
        flow_principal,
        legacy_ingress,
        body,
        "reference",
    )
    .await
}

pub async fn handle_promote_project_pattern(
    State(state): State<DaemonAppState>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    upsert_pattern_with_enforcement(
        state,
        project_id,
        headers,
        flow_principal,
        legacy_ingress,
        body,
        "promoted",
    )
    .await
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemotePatternRequest {
    pub pattern_slug: String,
    #[serde(default = "default_demote_target")]
    pub target_enforcement: String,
}

fn default_demote_target() -> String {
    "reference".to_string()
}

pub async fn handle_demote_project_pattern(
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
    let req: DemotePatternRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid demote pattern payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    let slug = req.pattern_slug.trim().to_string();
    if slug.is_empty() {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "patternSlug must not be empty",
            Some("patternSlug"),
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
    let raw_ws =
        match verify_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id, &request_id)
        {
            Ok(ws) => ws,
            Err(resp) => return resp,
        };
    let ws_root = resolve_ws_root(&state, &raw_ws);

    let now_ms = Utc::now().timestamp_millis();
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(e) => {
            return json_err(
                StatusCode::SERVICE_UNAVAILABLE,
                "STORAGE_BUSY",
                format!("Failed starting transaction: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let affected_res = if req.target_enforcement.eq_ignore_ascii_case("remove") {
        tx.execute(
            "DELETE FROM project_pattern_entries WHERE tenant_id = ?1 AND project_id = ?2 AND pattern_slug = ?3",
            params![principal.tenant_id, project_id.trim(), slug],
        )
    } else {
        tx.execute(
            "UPDATE project_pattern_entries
             SET enforcement = 'reference', revision = revision + 1, updated_at = ?1
             WHERE tenant_id = ?2 AND project_id = ?3 AND pattern_slug = ?4",
            params![now_ms, principal.tenant_id, project_id.trim(), slug],
        )
    };
    let affected = match affected_res {
        Ok(n) => n,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed updating/deleting pattern entry: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if affected == 0 {
        return json_err(
            StatusCode::NOT_FOUND,
            "PATTERN_NOT_FOUND",
            format!("Pattern '{slug}' not found in project"),
            Some("patternSlug"),
            None,
            request_id,
        );
    }

    let entries = match load_pattern_entries_in_tx(&tx, &principal.tenant_id, project_id.trim()) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed reloading pattern entries: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    let (pattern_library_markdown, markdown_revision) = match sync_pattern_library_doc_in_tx(
        &tx,
        &principal.tenant_id,
        project_id.trim(),
        &entries,
        now_ms,
    ) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed syncing PATTERN_LIBRARY.md: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if let Err(e) = tx.commit() {
        return json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed committing pattern demote: {e}"),
            None,
            None,
            request_id,
        );
    }

    if ws_root.exists() {
        if let Err(e) = atomic_write_project_spec_file(
            &ws_root,
            ProjectSpecKey::PatternLibrary,
            Uuid::new_v4(),
            pattern_library_markdown.as_bytes(),
        ) {
            eprintln!("[deliverables] disk PATTERN_LIBRARY.md mirror failed: {e}");
        }
    }

    let entry = entries.iter().find(|e| e.pattern_slug == slug).cloned();
    json_ok(
        PatternLibraryActionResponseData {
            entry,
            entries,
            pattern_library_markdown,
            markdown_revision,
        },
        request_id,
    )
}

// =============================================================================
// 5. POST /api/v1/materials/docx-intake
// =============================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxIntakeRequest {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub attachment_id: Option<String>,
    #[serde(default)]
    pub bytes_base64: Option<String>,
    #[serde(default)]
    pub max_bytes: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxIntakeResponseData {
    pub title: String,
    pub headings: Vec<DocxHeading>,
    pub sections: Vec<DocxSection>,
    pub extracted_tables: Vec<DocxExtractedTable>,
    pub markdown_outline: String,
    pub cas_attachment_id: Option<String>,
}

fn read_cas_blob_bytes_jailed(
    state: &DaemonAppState,
    storage_relpath: &str,
) -> Result<Vec<u8>, String> {
    let ws_root = state.registry.pool().workspace_root();
    let cas_root = ws_root.join(".cowok-design").join("cas");
    let canon_cas_root = cas_root
        .canonicalize()
        .map_err(|e| format!("CAS root unavailable: {e}"))?;
    let rel_norm = storage_relpath.trim_start_matches(['/', '\\']);
    let sub_rel = rel_norm
        .strip_prefix(".cowok-design/cas/")
        .unwrap_or(rel_norm);
    // Reject `..`, symlinks, and escape components BEFORE calling canonicalize()
    let mut probe = canon_cas_root.clone();
    for comp in std::path::Path::new(sub_rel).components() {
        match comp {
            std::path::Component::Normal(seg) => {
                probe.push(seg);
                let meta = std::fs::symlink_metadata(&probe)
                    .map_err(|e| format!("CAS blob path check failed: {e}"))?;
                if meta.file_type().is_symlink() {
                    return Err("Symlink component rejected inside CAS jail".to_string());
                }
            }
            _ => return Err("Unsafe path component in CAS storage_relpath".to_string()),
        }
    }
    let canon_target = probe
        .canonicalize()
        .map_err(|e| format!("CAS blob unreadable: {e}"))?;
    if !canon_target.starts_with(&canon_cas_root) {
        return Err("CAS blob path escapes jail".to_string());
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = opts
        .open(&canon_target)
        .map_err(|e| format!("Failed opening CAS blob: {e}"))?;
    let mut buf = Vec::new();
    (&mut file)
        .take((MAX_DOCX_COMPRESSED_BYTES as u64).saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed reading CAS blob: {e}"))?;
    Ok(buf)
}

pub async fn handle_post_docx_intake(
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
    if body.len() > MAX_DELIVERABLE_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Docx intake body exceeds limit",
            None,
            None,
            request_id,
        );
    }
    let req: DocxIntakeRequest = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid docx-intake payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };

    let max_bytes = req
        .max_bytes
        .unwrap_or(MAX_DOCX_COMPRESSED_BYTES)
        .min(MAX_DOCX_COMPRESSED_BYTES);

    let (raw_bytes, cas_attachment_id) = if let Some(att_id) = req
        .attachment_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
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
        if let Some(ref pid) = req.project_id {
            if let Err(resp) =
                verify_project_owned_by_tenant(&conn, &principal.tenant_id, pid, &request_id)
            {
                return resp;
            }
        }
        let rel_opt: Option<String> = if let Some(ref pid) = req.project_id {
            conn.query_row(
                "SELECT b.storage_relpath
                 FROM cas_attachments a
                 JOIN cas_blobs b ON b.sha256 = a.blob_sha256
                 WHERE a.id = ?1 AND a.tenant_id = ?2 AND a.project_id = ?3 AND b.file_ext = 'docx'",
                params![att_id, principal.tenant_id, pid.trim()],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None)
        } else {
            conn.query_row(
                "SELECT b.storage_relpath
                 FROM cas_attachments a
                 JOIN cas_blobs b ON b.sha256 = a.blob_sha256
                 WHERE a.id = ?1 AND a.tenant_id = ?2 AND b.file_ext = 'docx'",
                params![att_id, principal.tenant_id],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None)
        };
        let Some(rel) = rel_opt else {
            return json_err(
                StatusCode::NOT_FOUND,
                "CAS_ATTACHMENT_NOT_FOUND",
                format!("Word attachment '{att_id}' not found"),
                Some("attachmentId"),
                None,
                request_id,
            );
        };
        match read_cas_blob_bytes_jailed(&state, &rel) {
            Ok(b) => (b, Some(att_id.to_string())),
            Err(err) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "CAS_STORAGE_ERROR",
                    err,
                    Some("attachmentId"),
                    None,
                    request_id,
                );
            }
        }
    } else if let Some(b64) = req.bytes_base64.as_deref() {
        match decode_base64_bounded(b64, max_bytes) {
            Ok(b) => (b, None),
            Err(TabularIntakeError::XlsxArchiveLimit(msg)) => {
                return json_err(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "DOCX_ARCHIVE_LIMIT_EXCEEDED",
                    msg,
                    Some("bytesBase64"),
                    None,
                    request_id,
                );
            }
            Err(e) => {
                return json_err(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    e.code(),
                    e.to_string(),
                    Some("bytesBase64"),
                    None,
                    request_id,
                );
            }
        }
    } else {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "Either attachmentId or bytesBase64 is required",
            None,
            None,
            request_id,
        );
    };

    if raw_bytes.len() > max_bytes {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "DOCX_ARCHIVE_LIMIT_EXCEEDED",
            format!("Payload exceeds maxBytes={max_bytes}"),
            None,
            None,
            request_id,
        );
    }

    match parse_docx_bytes(&raw_bytes) {
        Ok(parsed) => json_ok(
            DocxIntakeResponseData {
                title: parsed.title,
                headings: parsed.headings,
                sections: parsed.sections,
                extracted_tables: parsed.extracted_tables,
                markdown_outline: parsed.markdown_outline,
                cas_attachment_id,
            },
            request_id,
        ),
        Err(err) => {
            let status = if matches!(err, DocxIntakeError::ArchiveLimitExceeded(_)) {
                StatusCode::PAYLOAD_TOO_LARGE
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            };
            json_err(status, err.code(), err.to_string(), None, None, request_id)
        }
    }
}

fn upsert_rendered_slide_slots(
    tx: &rusqlite::Transaction<'_>,
    slide_id: &str,
    extracted_slots: &[(String, String, String)],
    now_ms: i64,
) -> Result<(), rusqlite::Error> {
    for (ff_id, label, text) in extracted_slots {
        let slot_kind = if ff_id.ends_with("-headline") || ff_id.contains("headline") {
            "heading"
        } else if ff_id.starts_with("ff-kpi-") || ff_id == "ff-hero-card" {
            "metric"
        } else {
            "text"
        };
        tx.execute(
            "INSERT INTO wording_slots (
                id, slide_id, ff_id, slot_label, slot_kind, text_value,
                charts_json, safe_styles_json, updated_by, ast_revision, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, '[]', '{}', 'agent', 1, ?7)
             ON CONFLICT(slide_id, ff_id) DO UPDATE SET
                slot_label = excluded.slot_label,
                slot_kind = excluded.slot_kind,
                text_value = excluded.text_value,
                ast_revision = wording_slots.ast_revision + 1,
                updated_at = excluded.updated_at",
            params![
                Uuid::new_v4().to_string(),
                slide_id,
                ff_id,
                label,
                slot_kind,
                text,
                now_ms
            ],
        )?;
    }
    Ok(())
}

fn verify_current_capsule_session(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    requested_session_id: Option<&str>,
    request_id: &str,
) -> Result<(Option<String>, Option<String>), Response> {
    let Some(sid) = requested_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Err(json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_REQUEST",
            "sessionId is required when sessionMode is 'current_session'",
            Some("sessionId"),
            None,
            request_id.to_string(),
        ));
    };
    let owned = tx
        .query_row(
            "SELECT 1 FROM chat_sessions WHERE id = ?1 AND tenant_id = ?2 AND project_id = ?3",
            params![sid, tenant_id, project_id],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed verifying chat session ownership: {e}"),
                None,
                None,
                request_id.to_string(),
            )
        })?;
    if owned.is_some() {
        return Ok((Some(sid.to_string()), None));
    }
    let existing_tenant: Option<String> = tx
        .query_row(
            "SELECT tenant_id FROM chat_sessions WHERE id = ?1",
            params![sid],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed checking chat session tenant: {e}"),
                None,
                None,
                request_id.to_string(),
            )
        })?;
    if existing_tenant.is_some_and(|t| t != tenant_id) {
        return Err(json_err(
            StatusCode::FORBIDDEN,
            "SESSION_TENANT_MISMATCH",
            "Cross-tenant chat session access forbidden",
            Some("sessionId"),
            None,
            request_id.to_string(),
        ));
    }
    Err(json_err(
        StatusCode::NOT_FOUND,
        "SESSION_NOT_FOUND",
        "Referenced chat session not found in project",
        Some("sessionId"),
        None,
        request_id.to_string(),
    ))
}

#[allow(clippy::too_many_arguments)]
fn create_new_capsule_session(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    title: &str,
    session_mode: &str,
    carryover_summary: Option<&str>,
    now_ms: i64,
    request_id: &str,
) -> Result<(Option<String>, Option<String>), Response> {
    let new_sid = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO chat_sessions (id, tenant_id, project_id, title, session_scope, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'project', ?5, ?5)",
        params![new_sid, tenant_id, project_id, title, now_ms],
    )
    .map_err(|e| {
        json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Failed creating smart session: {e}"),
            None,
            None,
            request_id.to_string(),
        )
    })?;
    if session_mode == "new_carryover" {
        if let Some(summary) = carryover_summary.map(str::trim).filter(|s| !s.is_empty()) {
            tx.execute(
                "INSERT INTO chat_messages (id, tenant_id, session_id, role, prose_markdown, seq_no, created_at)
                 VALUES (?1, ?2, ?3, 'assistant', ?4, 1, ?5)",
                params![
                    Uuid::new_v4().to_string(),
                    tenant_id,
                    new_sid,
                    format!("**Carryover Context:** {summary}"),
                    now_ms
                ],
            )
            .map_err(|e| {
                json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed inserting carryover context message: {e}"),
                    None,
                    None,
                    request_id.to_string(),
                )
            })?;
        }
    }
    Ok((Some(new_sid.clone()), Some(new_sid)))
}

#[allow(clippy::too_many_arguments)]
fn resolve_or_create_capsule_session(
    tx: &rusqlite::Transaction<'_>,
    tenant_id: &str,
    project_id: &str,
    title: &str,
    session_mode: &str,
    requested_session_id: Option<&str>,
    carryover_summary: Option<&str>,
    now_ms: i64,
    request_id: &str,
) -> Result<(Option<String>, Option<String>), Response> {
    if session_mode == "current_session" {
        return verify_current_capsule_session(
            tx,
            tenant_id,
            project_id,
            requested_session_id,
            request_id,
        );
    }
    create_new_capsule_session(
        tx,
        tenant_id,
        project_id,
        title,
        session_mode,
        carryover_summary,
        now_ms,
        request_id,
    )
}

/// Mountable Axum sub-router for Story 17.9 Deliverables, 3-Tier Patterns & `.docx` Intake.
pub fn deliverables_router() -> Router<DaemonAppState> {
    Router::new()
        .route(
            "/api/v1/projects/:id/deliverables",
            get(handle_list_deliverables).post(handle_create_deliverable),
        )
        .route(
            "/api/v1/projects/:id/deliverables/:capsule_id/specs/:spec_key",
            get(handle_get_deliverable_spec).put(handle_put_deliverable_spec),
        )
        .route(
            "/api/v1/projects/:id/deliverables/:capsule_id/sync-blueprint",
            post(handle_sync_deliverable_blueprint),
        )
        .route(
            "/api/v1/projects/:id/patterns",
            get(handle_list_project_patterns),
        )
        .route(
            "/api/v1/projects/:id/patterns/collect",
            post(handle_collect_project_pattern),
        )
        .route(
            "/api/v1/projects/:id/patterns/promote",
            post(handle_promote_project_pattern),
        )
        .route(
            "/api/v1/projects/:id/patterns/demote",
            post(handle_demote_project_pattern),
        )
        .route(
            "/api/v1/materials/docx-intake",
            post(handle_post_docx_intake).layer(DefaultBodyLimit::max(MAX_DELIVERABLE_BODY_BYTES)),
        )
        .route(
            "/api/v1/projects/:id/lifecycle-status",
            get(super::lifecycle_status::handle_get_lifecycle_status),
        )
}
