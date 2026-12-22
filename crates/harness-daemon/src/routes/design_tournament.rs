// @story 10.3
// @implements AC-01, AC-02, AC-03, AC-04 (Daemon /api/v1/tournament/start, /api/v1/tournament/select, /api/v1/tournament/runs, /api/v1/crystallize & /api/v1/advisor/evolve)
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Extension, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use bot_fleet::design_tournament::{
    assert_advisor_target_allowed, assert_staging_human_only_policy, is_safe_tournament_id,
    merge_cross_variant_borrow, resolve_safe_artifact_path, run_advisor_gepa_loop,
    run_design_tournament_with_combinatorial_anchor, sha256_hex, AdvisorEvolveInput,
    AdvisorEvolveOutput, BlindRubricSummary, BriefAnchorContract, CreativeMemorySignal, DesignAxis,
    GeneratedVariant, GenuiInteractivityLevel, StudioCorrectionCluster, TournamentError,
    TournamentGenuiConfig, TournamentStartConfig, VariantBranchOverride, VariantQcAudit,
    BLIND_OPTION_LABELS, MAX_TOURNAMENT_BUDGET_MS, STUDIO_CORRECTION_CLUSTER_THRESHOLD,
};
use bot_fleet::{ByokGatewayRouter, CliAdapterRegistry, PgidProcessSupervisor};
use chrono::Utc;
use html_forge::patcher::{sanitize_fragment_with_profile, sanitize_inline_style_per_declaration};
use html_forge::reconcile::{reconcile_ff_ids, DEFAULT_RECONCILE_MIN_CONFIDENCE};
use html_forge::{escape_html_attr, sanitize_html_with_profile, HtmlForgeError, SanitizeProfile};
use plugin_host::creative_3d_sprite_qc::{
    validate_3d_shader_source, validate_sprite_pixel_source, CreativeQcSeverity,
};
use plugin_host::genui_guard::{
    decode_html_entities, validate_and_sanitize_genui_fragment, GenuiGuardViolation,
};
use plugin_host::motion_qc::{validate_and_sanitize_motion_html, MotionQcSeverity};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::SqliteActorError;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use uuid::Uuid;

use super::bot_fleet::{load_tenant_byok_credentials, shared_cooldown_tracker};
use super::decision::execute_workflow_decision_cascade_and_audit;
use super::models_registry::load_tenant_model_registry;
use super::orchestrator::shared_write_actor_for_pool;
use super::support_telemetry::{
    classify_visibility_bucket, record_harness_usage_events_nonblocking, HarnessUsageEventInput,
};
use super::telemetry_pii::{record_activity_rollup_nonblocking, resolve_telemetry_host_client};
use super::DaemonAppState;
use crate::daemon_auth::{
    is_valid_superadmin_bearer, require_editor_role, FlowPrincipal, LegacyAuthKind,
    VerifiedLegacyIngress,
};

const MAX_TOURNAMENT_BODY_BYTES: usize = 1_048_576;
const V31_TOURNAMENT_DDL: &str =
    include_str!("../../../spec-registry/migrations/V31__story_10_3_design_tournament.sql");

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

fn ensure_v31_tables(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(V31_TOURNAMENT_DDL)
}

fn extract_principal_strict(
    headers: &HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    request_id: &str,
) -> Result<(FlowPrincipal, bool), Response> {
    let superadmin = is_valid_superadmin_bearer(headers);
    if let Some(Extension(principal)) = flow_principal {
        return Ok((principal, superadmin));
    }
    if let Some(Extension(legacy)) = legacy_ingress {
        if legacy.kind == LegacyAuthKind::Bearer && !superadmin {
            return Err(json_err(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Arbitrary bearer tokens are not permitted on design tournament endpoints",
                None,
                None,
                request_id.to_string(),
            ));
        }
        return Ok((legacy.principal, superadmin));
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

fn resolve_tenant_project_workspace(
    state: &DaemonAppState,
    principal: &FlowPrincipal,
    is_superadmin: bool,
    project_id: &str,
    request_id: &str,
) -> Result<(String, PathBuf), Response> {
    let pid = project_id.trim();
    if pid.is_empty() || pid.len() > 128 {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "projectId must be 1..=128 characters",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    }
    let conn = state.registry.pool().connection().map_err(|e| {
        json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Database connection error: {e}"),
            None,
            None,
            request_id.to_string(),
        )
    })?;
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT tenant_id, workspace_root FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![pid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed to resolve project: {e}"),
                None,
                None,
                request_id.to_string(),
            )
        })?;
    let Some((project_tenant, workspace_root)) = row else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found or inaccessible",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    };
    if !is_superadmin && project_tenant != principal.tenant_id {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "Project not found or inaccessible",
            Some("projectId"),
            None,
            request_id.to_string(),
        ));
    }
    Ok((project_tenant, PathBuf::from(workspace_root)))
}

fn parse_bounded_json<T: for<'de> Deserialize<'de>>(
    body: &Bytes,
    request_id: &str,
) -> Result<T, Response> {
    if body.is_empty() {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Request body must not be empty",
            None,
            None,
            request_id.to_string(),
        ));
    }
    if body.len() > MAX_TOURNAMENT_BODY_BYTES {
        return Err(json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            format!("Request body exceeds maximum {MAX_TOURNAMENT_BODY_BYTES} bytes"),
            None,
            None,
            request_id.to_string(),
        ));
    }
    serde_json::from_slice(body).map_err(|e| {
        json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("Invalid JSON payload: {e}"),
            None,
            None,
            request_id.to_string(),
        )
    })
}

fn map_actor_err(err: SqliteActorError, request_id: &str) -> Response {
    match err {
        SqliteActorError::Backpressure {
            retry_after_secs,
            queue_capacity,
        } => json_err(
            StatusCode::TOO_MANY_REQUESTS,
            "STORAGE_BACKPRESSURE",
            "SQLite write actor queue saturated; retry shortly",
            None,
            Some(serde_json::json!({
                "retryAfterSecs": retry_after_secs,
                "queueCapacity": queue_capacity,
            })),
            request_id.to_string(),
        ),
        other => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            format!("Write actor failed: {other}"),
            None,
            None,
            request_id.to_string(),
        ),
    }
}

fn map_tournament_err(err: TournamentError, request_id: &str) -> Response {
    match err {
        TournamentError::SealedEvalTamper {
            requested_path,
            reason,
        } => json_err(
            StatusCode::FORBIDDEN,
            "SEALED_EVAL_TAMPER_ERROR",
            format!("Blocked advisor access to '{requested_path}': {reason}"),
            Some("targetSkillPath"),
            Some(serde_json::json!({ "requestedPath": requested_path })),
            request_id.to_string(),
        ),
        TournamentError::HumanApprovalRequired { target, reason } => json_err(
            StatusCode::FORBIDDEN,
            "HUMAN_APPROVAL_REQUIRED",
            format!("Target '{target}' requires Staging + HUMAN_ONLY approval: {reason}"),
            Some("promoteDirectly"),
            Some(serde_json::json!({ "target": target, "approvalPolicy": "HUMAN_ONLY" })),
            request_id.to_string(),
        ),
        TournamentError::StaleGenerationEpoch { expected, provided } => json_err(
            StatusCode::CONFLICT,
            "STALE_GENERATION_EPOCH",
            format!("Stale generationEpoch: current is {expected}, received {provided}"),
            Some("generationEpoch"),
            Some(serde_json::json!({ "expected": expected, "provided": provided })),
            request_id.to_string(),
        ),
        TournamentError::BorrowZoneNotFound(msg) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "BORROW_ZONE_NOT_FOUND",
            msg,
            Some("borrowSelectorOrInstruction"),
            None,
            request_id.to_string(),
        ),
        TournamentError::InsufficientVariants {
            generated,
            required,
        } => json_err(
            StatusCode::GATEWAY_TIMEOUT,
            "INSUFFICIENT_TOURNAMENT_VARIANTS",
            format!(
                "Only {generated} variants completed within budget; minimum required is {required}"
            ),
            None,
            Some(serde_json::json!({ "generated": generated, "required": required })),
            request_id.to_string(),
        ),
        TournamentError::LeaseConflict(msg) => json_err(
            StatusCode::CONFLICT,
            "TOURNAMENT_LEASE_CONFLICT",
            msg,
            None,
            None,
            request_id.to_string(),
        ),
        TournamentError::InvalidInput(msg) => json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            msg,
            None,
            None,
            request_id.to_string(),
        ),
    }
}

fn map_html_forge_err(err: HtmlForgeError, field: Option<&str>, request_id: &str) -> Response {
    match err {
        HtmlForgeError::MxssBlocked(detail) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CSS_SECURITY_BLOCKED",
            format!("Unsafe HTML construct blocked: {detail}"),
            field,
            Some(serde_json::json!({ "reason": detail })),
            request_id.to_string(),
        ),
        HtmlForgeError::CssTokenBlocked(detail) => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "CSS_SECURITY_BLOCKED",
            format!("Unsafe CSS token blocked: {detail}"),
            field,
            Some(serde_json::json!({ "reason": detail })),
            request_id.to_string(),
        ),
        HtmlForgeError::PayloadTooLarge { actual, max } => json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            format!("HTML payload {actual} bytes exceeds maximum {max} bytes"),
            field,
            Some(serde_json::json!({ "actualBytes": actual, "maxBytes": max })),
            request_id.to_string(),
        ),
        other => json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "HTML_VALIDATION_ERROR",
            format!("HTML validation failed: {other}"),
            field,
            None,
            request_id.to_string(),
        ),
    }
}

fn map_genui_guard_err(
    violations: Vec<GenuiGuardViolation>,
    field: Option<&str>,
    request_id: &str,
) -> Response {
    let is_security_block = violations
        .iter()
        .any(|v| v.code.starts_with("GENUI_FORBIDDEN_") || v.code.starts_with("GENUI_HTML_FORGE_"));
    let code = if is_security_block {
        "ERR_HTML_FORGE_MXSS_BLOCKED"
    } else {
        "GENUI_VALIDATION_ERROR"
    };
    let msg = violations
        .iter()
        .map(|v| format!("{}: {}", v.code, v.message))
        .collect::<Vec<_>>()
        .join("; ");
    json_err(
        StatusCode::UNPROCESSABLE_ENTITY,
        code,
        if msg.is_empty() {
            "GenUI/SVG validation failed".to_string()
        } else {
            msg
        },
        field,
        Some(serde_json::json!({ "violations": violations })),
        request_id.to_string(),
    )
}

#[derive(Debug)]
enum ArtifactIoError {
    SecurityBlocked(String),
    NotFound(String),
    Storage(String),
}

fn map_artifact_io_err(err: ArtifactIoError, request_id: &str) -> Response {
    match err {
        ArtifactIoError::SecurityBlocked(msg) => json_err(
            StatusCode::FORBIDDEN,
            "SEALED_EVAL_TAMPER_ERROR",
            msg,
            None,
            None,
            request_id.to_string(),
        ),
        ArtifactIoError::NotFound(msg) => json_err(
            StatusCode::NOT_FOUND,
            "VARIANT_ARTIFACT_NOT_FOUND",
            msg,
            None,
            None,
            request_id.to_string(),
        ),
        ArtifactIoError::Storage(msg) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            msg,
            None,
            None,
            request_id.to_string(),
        ),
    }
}

fn is_symlink_io_error(err: &std::io::Error) -> bool {
    #[cfg(unix)]
    {
        err.raw_os_error() == Some(libc::ELOOP)
    }
    #[cfg(not(unix))]
    {
        let _ = err;
        false
    }
}

fn resolve_artifact_path_strict(
    workspace_root: &Path,
    segments: &[&str],
) -> Result<PathBuf, ArtifactIoError> {
    resolve_safe_artifact_path(workspace_root, segments).map_err(|e| {
        let msg = e.to_string();
        if msg.to_ascii_lowercase().contains("symlink") {
            ArtifactIoError::SecurityBlocked(msg)
        } else {
            ArtifactIoError::Storage(msg)
        }
    })
}

fn read_file_nofollow(path: &Path) -> Result<String, ArtifactIoError> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(ArtifactIoError::SecurityBlocked(format!(
                    "Refused symlink artifact '{}'",
                    path.display()
                )));
            }
            if !meta.is_file() {
                return Err(ArtifactIoError::NotFound(format!(
                    "Artifact '{}' is not a regular file",
                    path.display()
                )));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(ArtifactIoError::NotFound(format!(
                "Artifact '{}' not found",
                path.display()
            )));
        }
        Err(e) => {
            return Err(ArtifactIoError::Storage(format!(
                "Failed to inspect artifact '{}': {e}",
                path.display()
            )));
        }
    }

    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let mut file = opts.open(path).map_err(|e| {
        if is_symlink_io_error(&e) {
            ArtifactIoError::SecurityBlocked(format!(
                "Refused symlink read (O_NOFOLLOW) at '{}'",
                path.display()
            ))
        } else if e.kind() == std::io::ErrorKind::NotFound {
            ArtifactIoError::NotFound(format!("Artifact '{}' not found", path.display()))
        } else {
            ArtifactIoError::Storage(format!("Failed to open artifact '{}': {e}", path.display()))
        }
    })?;
    let mut buf = String::new();
    file.read_to_string(&mut buf).map_err(|e| {
        ArtifactIoError::Storage(format!("Failed to read artifact '{}': {e}", path.display()))
    })?;
    Ok(buf)
}

fn atomic_write_nofollow(
    workspace_root: &Path,
    dir_segments: &[&str],
    file_name: &str,
    bytes: &[u8],
) -> Result<PathBuf, ArtifactIoError> {
    let dir = resolve_artifact_path_strict(workspace_root, dir_segments)?;
    fs::create_dir_all(&dir).map_err(|e| {
        ArtifactIoError::Storage(format!(
            "Failed to create directory '{}': {e}",
            dir.display()
        ))
    })?;
    // Re-validate every directory component after create_dir_all to catch symlink races.
    let dir = resolve_artifact_path_strict(workspace_root, dir_segments)?;
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err(ArtifactIoError::SecurityBlocked(format!(
                "Refused non-directory or symlink parent '{}'",
                dir.display()
            )));
        }
    }

    let mut target_segments: Vec<&str> = Vec::with_capacity(dir_segments.len() + 1);
    target_segments.extend_from_slice(dir_segments);
    target_segments.push(file_name);
    let target_path = resolve_artifact_path_strict(workspace_root, &target_segments)?;

    let tmp_name = format!(".tmp-{}.part", Uuid::new_v4().simple());
    let tmp_path = dir.join(&tmp_name);
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let mut tmp_file = opts.open(&tmp_path).map_err(|e| {
        if is_symlink_io_error(&e) {
            ArtifactIoError::SecurityBlocked(format!(
                "Refused symlink temp write (O_NOFOLLOW) at '{}'",
                tmp_path.display()
            ))
        } else {
            ArtifactIoError::Storage(format!(
                "Failed to create temp file '{}': {e}",
                tmp_path.display()
            ))
        }
    })?;

    if let Err(e) = tmp_file.write_all(bytes).and_then(|_| tmp_file.sync_all()) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ArtifactIoError::Storage(format!(
            "Failed writing temp artifact '{}': {e}",
            tmp_path.display()
        )));
    }
    drop(tmp_file);

    if let Ok(meta) = fs::symlink_metadata(&target_path) {
        if meta.file_type().is_symlink() {
            let _ = fs::remove_file(&tmp_path);
            return Err(ArtifactIoError::SecurityBlocked(format!(
                "Refused overwriting symlink target '{}'",
                target_path.display()
            )));
        }
    }

    if let Err(e) = fs::rename(&tmp_path, &target_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ArtifactIoError::Storage(format!(
            "Failed atomically committing '{}': {e}",
            target_path.display()
        )));
    }
    Ok(target_path)
}

fn persist_variant_html(
    workspace_root: &Path,
    run_id: &str,
    variant_id: &str,
    html: &str,
) -> Result<PathBuf, ArtifactIoError> {
    let file_name = format!("{variant_id}.html");
    atomic_write_nofollow(
        workspace_root,
        &[".cowok-design", "tournaments", run_id],
        &file_name,
        html.as_bytes(),
    )
}

fn stage_epoch_merged_html(
    workspace_root: &Path,
    run_id: &str,
    variant_id: &str,
    epoch: i64,
    html: &str,
) -> Result<(PathBuf, PathBuf), ArtifactIoError> {
    let staged_name = format!(".staged-{}.merged.html", Uuid::new_v4());
    let final_name = format!("{variant_id}.epoch-{epoch}.merged.html");
    let staged_path = atomic_write_nofollow(
        workspace_root,
        &[".cowok-design", "tournaments", run_id],
        &staged_name,
        html.as_bytes(),
    )?;
    let final_path = resolve_artifact_path_strict(
        workspace_root,
        &[".cowok-design", "tournaments", run_id, &final_name],
    )?;
    Ok((staged_path, final_path))
}

fn promote_staged_epoch_merged_html(staged_path: &Path, final_path: &Path) {
    if let Ok(meta) = fs::symlink_metadata(final_path) {
        if meta.file_type().is_symlink() {
            let _ = fs::remove_file(staged_path);
            return;
        }
    }
    if fs::rename(staged_path, final_path).is_err() {
        let _ = fs::remove_file(staged_path);
    }
}

fn read_variant_html(
    workspace_root: &Path,
    run_id: &str,
    variant_id: &str,
) -> Result<String, ArtifactIoError> {
    let file_name = format!("{variant_id}.html");
    let path = resolve_artifact_path_strict(
        workspace_root,
        &[".cowok-design", "tournaments", run_id, &file_name],
    )?;
    read_file_nofollow(&path)
}

fn read_epoch_merged_html(
    workspace_root: &Path,
    run_id: &str,
    variant_id: &str,
    epoch: i64,
) -> Result<String, ArtifactIoError> {
    let file_name = format!("{variant_id}.epoch-{epoch}.merged.html");
    let path = resolve_artifact_path_strict(
        workspace_root,
        &[".cowok-design", "tournaments", run_id, &file_name],
    )?;
    read_file_nofollow(&path)
}

fn archive_losing_variant_file(workspace_root: &Path, run_id: &str, variant_id: &str) {
    let file_name = format!("{variant_id}.html");
    let Ok(src) = resolve_artifact_path_strict(
        workspace_root,
        &[".cowok-design", "tournaments", run_id, &file_name],
    ) else {
        return;
    };
    let Ok(html) = read_file_nofollow(&src) else {
        return;
    };
    let _ = atomic_write_nofollow(
        workspace_root,
        &["variants", "_archive", run_id],
        &file_name,
        html.as_bytes(),
    );
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartTournamentRequest {
    pub project_id: String,
    pub prompt: String,
    #[serde(default)]
    pub axes: Vec<DesignAxis>,
    #[serde(default = "default_budget_ms")]
    pub budget_ms: u64,
    #[serde(default)]
    pub branch_overrides: Vec<VariantBranchOverride>,
    #[serde(default)]
    pub rubric_criteria: Vec<String>,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub genui_level_target: Option<GenuiInteractivityLevel>,
    #[serde(default)]
    pub include_diagram_pack: bool,
    #[serde(default)]
    pub axis_genui_directive: Option<String>,
    #[serde(default)]
    pub brief_anchor: Option<BriefAnchorContract>,
}

fn default_budget_ms() -> u64 {
    MAX_TOURNAMENT_BUDGET_MS
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartTournamentData {
    pub run_id: String,
    pub project_id: String,
    pub prompt: String,
    pub axes: Vec<DesignAxis>,
    pub generation_epoch: i64,
    pub budget_ms: u64,
    pub elapsed_ms: u64,
    pub degraded_min_variants: bool,
    pub timed_out_axes: Vec<DesignAxis>,
    pub low_diversity_warning: bool,
    pub variants: Vec<GeneratedVariant>,
    pub rubric_summary: BlindRubricSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genui_level_target: Option<GenuiInteractivityLevel>,
    #[serde(default)]
    pub include_diagram_pack: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axis_genui_directive: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectTournamentVariantRequest {
    pub project_id: String,
    pub run_id: String,
    pub winning_variant_id: String,
    pub generation_epoch: i64,
    #[serde(default)]
    pub borrow_from_variant_id: Option<String>,
    #[serde(default)]
    pub borrow_selector_or_instruction: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectTournamentVariantData {
    pub run_id: String,
    pub project_id: String,
    pub winning_variant_id: String,
    pub generation_epoch: i64,
    pub merged_html: String,
    pub merged_sha256: String,
    pub borrowed_from_variant_id: Option<String>,
    pub borrowed_ff_id: Option<String>,
    pub extracted_css_rules_count: usize,
    pub reconciled_total_ff_ids: usize,
    pub duplicate_ff_ids_after_merge: usize,
    pub archived_variant_ids: Vec<String>,
    pub memory_event_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListTournamentRunsQuery {
    pub project_id: String,
    #[serde(default = "default_runs_limit")]
    pub limit: usize,
}

fn default_runs_limit() -> usize {
    20
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedVariantRow {
    pub id: String,
    pub display_label: String,
    pub axis_profile: String,
    pub artifact_sha256: String,
    pub ast_similarity: f64,
    pub clone_distance_passed: bool,
    pub rubric_verdict: Option<String>,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedTournamentRun {
    pub id: String,
    pub project_id: String,
    pub axes: Vec<String>,
    pub winning_variant_id: Option<String>,
    pub borrowed_from_variant_id: Option<String>,
    pub borrowed_ff_id: Option<String>,
    pub generation_epoch: i64,
    pub created_at: i64,
    pub variants: Vec<PersistedVariantRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListTournamentRunsData {
    pub project_id: String,
    pub runs: Vec<PersistedTournamentRun>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CrystallizePackageKind {
    #[serde(rename = "STARTER_TEMPLATE")]
    StarterTemplate,
    #[serde(rename = "BRAND_KIT")]
    BrandKit,
    #[serde(rename = "SKILL_PLUGIN")]
    SkillPlugin,
}

impl CrystallizePackageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::StarterTemplate => "STARTER_TEMPLATE",
            Self::BrandKit => "BRAND_KIT",
            Self::SkillPlugin => "SKILL_PLUGIN",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrystallizeRequest {
    pub project_id: String,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub variant_id: Option<String>,
    pub package_kind: CrystallizePackageKind,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub html_snapshot: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrystallizeData {
    pub package_id: String,
    pub project_id: String,
    pub package_kind: CrystallizePackageKind,
    pub name: String,
    pub artifact_rel_path: String,
    pub artifact_sha256: String,
    pub memory_event_id: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AdvisorEvolveRequest {
    pub project_id: String,
    pub target_skill_path: String,
    #[serde(default)]
    pub reference_paths: Vec<String>,
    #[serde(default)]
    pub promote_directly: bool,
    #[serde(default = "default_target_channel")]
    pub target_channel: String,
    #[serde(default = "default_min_hits")]
    pub min_studio_correction_hits: i64,
}

fn default_target_channel() -> String {
    "DESIGN_CRAFT_STAGING".to_string()
}

fn default_min_hits() -> i64 {
    STUDIO_CORRECTION_CLUSTER_THRESHOLD
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdvisorEvolveResponseData {
    #[serde(flatten)]
    pub result: AdvisorEvolveOutput,
    pub memory_event_id: String,
    pub created_at: i64,
}

enum StartTournamentPrepError {
    Tournament(TournamentError),
    HtmlForge {
        err: HtmlForgeError,
        field: &'static str,
    },
    GenuiGuard {
        violations: Vec<GenuiGuardViolation>,
        field: &'static str,
    },
    ArtifactIo(ArtifactIoError),
}

enum SelectPrepError {
    Tournament(TournamentError),
    HtmlForge(HtmlForgeError),
    GenuiGuard(Vec<GenuiGuardViolation>),
    ArtifactIo(ArtifactIoError),
    Storage(String),
}

struct PreparedSelectWork {
    merged_html: String,
    merged_sha256: String,
    borrowed_ff_id: Option<String>,
    extracted_css_rules_count: usize,
    reconciled_total_ff_ids: usize,
    duplicate_ff_ids_after_merge: usize,
    staged_epoch_path: PathBuf,
    final_epoch_path: PathBuf,
}

const MAX_LLM_CANDIDATE_HTML_BYTES: usize = 262_144;
const MAX_PARALLEL_TOURNAMENT_LLM_AXES: usize = 4;

fn strip_markdown_code_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    let first_lt = trimmed.find('<');
    if let Some(fence_start) = trimmed.find("```") {
        let fence_before_html =
            trimmed.starts_with("```") || first_lt.is_none_or(|lt| fence_start < lt);
        if fence_before_html {
            let after_fence = &trimmed[fence_start + 3..];
            let body_start = after_fence.find('\n').map(|idx| idx + 1).unwrap_or(0);
            let body = &after_fence[body_start..];
            let sliced = if let Some(fence_end) = body.rfind("```") {
                body[..fence_end].trim()
            } else {
                body.trim()
            };
            return sliced;
        }
    }
    if let Some(lt) = first_lt {
        return trimmed[lt..].trim();
    }
    trimmed
}

fn cap_html_at_64kib(raw: &str) -> &str {
    if raw.len() <= MAX_LLM_CANDIDATE_HTML_BYTES {
        return raw;
    }
    let mut end = MAX_LLM_CANDIDATE_HTML_BYTES;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    let prefix = &raw[..end];
    if let Some(last_gt) = prefix.rfind('>') {
        &prefix[..=last_gt]
    } else {
        prefix
    }
}

fn strip_script_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let lower = html.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut cursor = 0usize;

    while cursor < html.len() {
        let Some(rel) = lower[cursor..].find("<script") else {
            out.push_str(&html[cursor..]);
            break;
        };
        let pos = cursor + rel;
        let after = bytes.get(pos + 7).copied();
        let is_tag_boundary = matches!(
            after,
            None | Some(b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r')
        );
        if !is_tag_boundary {
            out.push_str(&html[cursor..pos + 7]);
            cursor = pos + 7;
            continue;
        }
        out.push_str(&html[cursor..pos]);
        if let Some(close_rel) = lower[pos + 7..].find("</script") {
            let close_start = pos + 7 + close_rel;
            if let Some(gt_rel) = lower[close_start..].find('>') {
                cursor = close_start + gt_rel + 1;
                continue;
            }
            break;
        }
        if let Some(gt_rel) = lower[pos + 7..].find('>') {
            cursor = pos + 7 + gt_rel + 1;
        } else {
            break;
        }
    }

    // Also strip any stray closing </script> tags.
    let mut cleaned = String::with_capacity(out.len());
    let out_lower = out.to_ascii_lowercase();
    let mut i = 0usize;
    while i < out.len() {
        let Some(rel) = out_lower[i..].find("</script") else {
            cleaned.push_str(&out[i..]);
            break;
        };
        let pos = i + rel;
        cleaned.push_str(&out[i..pos]);
        if let Some(gt_rel) = out_lower[pos..].find('>') {
            i = pos + gt_rel + 1;
        } else {
            break;
        }
    }
    cleaned
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum InlineStyleMode {
    Keep,
    FilterSafe,
    /// Test-only explicit strip-all variant; never used as a silent degradation fallback.
    #[cfg(test)]
    StripAll,
}

fn normalize_untrusted_llm_html(html: &str, inline_style_mode: InlineStyleMode) -> String {
    let mut out = String::with_capacity(html.len());
    let mut seen_ff_ids = std::collections::HashSet::<String>::new();
    let bytes = html.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] != b'<' {
            let next_lt = html[i..]
                .find('<')
                .map(|rel| i + rel)
                .unwrap_or(bytes.len());
            out.push_str(&html[i..next_lt]);
            i = next_lt;
            continue;
        }
        // Pass through comments, closing tags, declarations untouched (drop stray </meta>, </link>)
        if i + 1 >= bytes.len() || !bytes[i + 1].is_ascii_alphabetic() {
            if i + 2 < bytes.len() && bytes[i + 1] == b'/' {
                let mut end_gt = i + 2;
                while end_gt < bytes.len() && bytes[end_gt] != b'>' {
                    end_gt += 1;
                }
                if end_gt < bytes.len() {
                    let close_name = html[i + 2..end_gt].trim();
                    if close_name.eq_ignore_ascii_case("meta")
                        || close_name.eq_ignore_ascii_case("link")
                    {
                        i = end_gt + 1;
                        continue;
                    }
                    // Map common benign non-allowlisted inline tags to <span> so AppPreview passes
                    if matches!(
                        close_name.to_ascii_lowercase().as_str(),
                        "kbd"
                            | "code"
                            | "pre"
                            | "small"
                            | "time"
                            | "mark"
                            | "abbr"
                            | "cite"
                            | "sub"
                            | "sup"
                            | "i"
                            | "b"
                            | "em"
                            | "strong"
                    ) {
                        out.push_str("</span>");
                        i = end_gt + 1;
                        continue;
                    }
                }
            }
            out.push('<');
            i += 1;
            continue;
        }
        // Locate tag end (quote-aware)
        let mut tag_end = i + 1;
        let mut quote: Option<u8> = None;
        while tag_end < bytes.len() {
            let b = bytes[tag_end];
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
            } else if b == b'"' || b == b'\'' {
                quote = Some(b);
            } else if b == b'>' {
                break;
            }
            tag_end += 1;
        }
        if tag_end >= bytes.len() {
            out.push_str(&html[i..]);
            break;
        }

        // Parse tag name
        let mut name_end = i + 1;
        while name_end < tag_end
            && (bytes[name_end].is_ascii_alphanumeric() || bytes[name_end] == b'-')
        {
            name_end += 1;
        }
        let tag_name = &html[i + 1..name_end];
        let tag_lower = tag_name.to_ascii_lowercase();
        // Drop benign head metadata/stylesheet tags (<meta>, <link>) that every HTML5 LLM emits;
        // NEVER drop dangerous tags (<iframe>, <object>, <embed>, <foreignobject>) so AppPreview still fails closed.
        if tag_lower == "meta" || tag_lower == "link" {
            i = tag_end + 1;
            continue;
        }
        let mapped_tag = match tag_lower.as_str() {
            "kbd" | "code" | "pre" | "small" | "time" | "mark" | "abbr" | "cite" | "sub"
            | "sup" | "i" | "b" | "em" | "strong" => "span",
            _ => tag_name,
        };
        out.push('<');
        out.push_str(mapped_tag);

        // Scan attributes inside [name_end..tag_end]
        let mut p = name_end;
        while p < tag_end {
            let ws_start = p;
            while p < tag_end && bytes[p].is_ascii_whitespace() {
                p += 1;
            }
            if p >= tag_end {
                break;
            }
            if bytes[p] == b'/' && p + 1 == tag_end {
                out.push_str(&html[ws_start..tag_end]);
                break;
            }
            let attr_start = p;
            while p < tag_end
                && !bytes[p].is_ascii_whitespace()
                && bytes[p] != b'='
                && bytes[p] != b'/'
            {
                p += 1;
            }
            let attr_name = &html[attr_start..p];
            let mut val_end = p;
            let mut raw_val_slice: Option<&str> = None;
            let mut scan = p;
            while scan < tag_end && bytes[scan].is_ascii_whitespace() {
                scan += 1;
            }
            if scan < tag_end && bytes[scan] == b'=' {
                scan += 1;
                while scan < tag_end && bytes[scan].is_ascii_whitespace() {
                    scan += 1;
                }
                if scan < tag_end && (bytes[scan] == b'"' || bytes[scan] == b'\'') {
                    let q = bytes[scan];
                    let v_start = scan + 1;
                    scan += 1;
                    while scan < tag_end && bytes[scan] != q {
                        scan += 1;
                    }
                    raw_val_slice = Some(&html[v_start..scan]);
                    if scan < tag_end {
                        scan += 1;
                    }
                    val_end = scan;
                } else {
                    let v_start = scan;
                    while scan < tag_end && !bytes[scan].is_ascii_whitespace() {
                        scan += 1;
                    }
                    raw_val_slice = Some(&html[v_start..scan]);
                    val_end = scan;
                }
            }
            let attr_lower = attr_name.to_ascii_lowercase();
            let is_event_handler = attr_name.len() > 2
                && attr_name.as_bytes()[..2].eq_ignore_ascii_case(b"on")
                && attr_name.as_bytes()[2].is_ascii_alphabetic();
            if is_event_handler {
                p = val_end;
                continue;
            }
            if attr_lower == "style" {
                match inline_style_mode {
                    #[cfg(test)]
                    InlineStyleMode::StripAll => {
                        p = val_end;
                        continue;
                    }
                    InlineStyleMode::FilterSafe => {
                        if let Some(raw_style) = raw_val_slice {
                            let decoded_style = decode_html_entities(raw_style);
                            let safe_css = sanitize_inline_style_per_declaration(&decoded_style);
                            if !safe_css.is_empty() {
                                out.push_str(&format!(
                                    " style=\"{}\"",
                                    escape_html_attr(&safe_css)
                                ));
                            }
                        }
                        p = val_end;
                        continue;
                    }
                    InlineStyleMode::Keep => {}
                }
            }
            if attr_lower == "data-ff-id" {
                if let Some(raw_id) = raw_val_slice {
                    let mut norm: String = raw_id
                        .trim()
                        .to_ascii_lowercase()
                        .chars()
                        .map(|c| {
                            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                                c
                            } else {
                                '-'
                            }
                        })
                        .collect();
                    norm = norm.trim_matches('-').chars().take(48).collect();
                    if norm.is_empty() || !norm.as_bytes()[0].is_ascii_alphanumeric() {
                        norm = format!("node-{}", seen_ff_ids.len() + 1);
                    }
                    let mut candidate = norm.clone();
                    let mut suffix = 2usize;
                    while !seen_ff_ids.insert(candidate.clone()) {
                        candidate = format!("{norm}-{suffix}");
                        suffix += 1;
                    }
                    out.push_str(&format!(" data-ff-id=\"{candidate}\""));
                }
                p = val_end;
                continue;
            }
            if attr_lower == "href" || attr_lower == "src" {
                if let Some(raw_url) = raw_val_slice {
                    let compact_url: String = decode_html_entities(raw_url)
                        .chars()
                        .filter(|c| !c.is_whitespace() && !c.is_control())
                        .collect::<String>()
                        .to_ascii_lowercase();
                    if compact_url.starts_with("http://")
                        || compact_url.starts_with("https://")
                        || compact_url.starts_with("//")
                    {
                        if attr_lower == "href" {
                            out.push_str(" href=\"#\"");
                        }
                        p = val_end;
                        continue;
                    }
                }
            }
            out.push_str(&html[ws_start..val_end]);
            p = val_end;
        }
        out.push('>');

        // Preserve <style>...</style> while stripping any accidental @import lines
        if tag_lower == "style" {
            let rest_lower = html[tag_end + 1..].to_ascii_lowercase();
            if let Some(close_rel) = rest_lower.find("</style>") {
                let raw_css = &html[tag_end + 1..tag_end + 1 + close_rel];
                for line in raw_css.lines() {
                    if !line
                        .trim_start()
                        .to_ascii_lowercase()
                        .starts_with("@import")
                    {
                        out.push_str(line);
                        out.push('\n');
                    }
                }
                out.push_str("</style>");
                i = tag_end + 1 + close_rel + "</style>".len();
                continue;
            }
        }
        i = tag_end + 1;
    }
    out
}

/// Normalizes untrusted LLM tournament candidate HTML:
/// 1. Strips markdown code fences (````html ... ````)
/// 2. Caps payload size to 256 KiB (safely below `html_forge::MAX_HTML_BYTES` = 512 KiB)
/// 3. Strips `<script>` blocks, benign `<meta>`/`<link>` tags, and inline `on*=` event handlers
/// 4. Deduplicates/normalizes `data-ff-id` attributes and converts external `href` to `#`
/// 5. Runs mandatory fail-closed `html_forge::sanitize_html_with_profile(..., AppPreview)`
pub fn sanitize_llm_tournament_html(raw: &str) -> Result<String, HtmlForgeError> {
    let unfenced = strip_markdown_code_fences(raw);
    let capped = cap_html_at_64kib(unfenced);
    let no_scripts = strip_script_tags(capped);
    let scrubbed = normalize_untrusted_llm_html(&no_scripts, InlineStyleMode::Keep);
    let clean = match sanitize_html_with_profile(&scrubbed, SanitizeProfile::AppPreview) {
        Ok((c, _)) => c,
        Err(HtmlForgeError::CssTokenBlocked(_)) => {
            // Surgical retry: preserve valid layout/typography declarations via
            // `html_forge::patcher::sanitize_inline_style_per_declaration`, dropping ONLY
            // disallowed/unsafe declarations. Never silently degrade to `StripAll`.
            let scrubbed_filtered =
                normalize_untrusted_llm_html(&no_scripts, InlineStyleMode::FilterSafe);
            let (c, _) =
                sanitize_html_with_profile(&scrubbed_filtered, SanitizeProfile::AppPreview)?;
            c
        }
        Err(err) => return Err(err),
    };
    if !clean.contains('<') || clean.trim().is_empty() {
        return Err(HtmlForgeError::InvalidPayload(
            "LLM candidate produced no renderable HTML elements".to_string(),
        ));
    }
    Ok(clean)
}

fn parse_hex_rgb(raw: &str) -> Option<(u8, u8, u8)> {
    let hex = raw.trim().trim_start_matches('#');
    if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
        let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
        let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
        return Some((r, g, b));
    }
    if hex.len() == 3 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
        let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
        let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
        return Some((r, g, b));
    }
    None
}

fn relative_luminance((r, g, b): (u8, u8, u8)) -> f64 {
    fn channel(v: u8) -> f64 {
        let s = f64::from(v) / 255.0;
        if s <= 0.03928 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    }
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

fn wcag_contrast_ratio(c1: (u8, u8, u8), c2: (u8, u8, u8)) -> f64 {
    let l1 = relative_luminance(c1);
    let l2 = relative_luminance(c2);
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

fn extract_css_var_hex(html: &str, var_name: &str) -> Option<(u8, u8, u8)> {
    let lower = html.to_ascii_lowercase();
    let needle = format!("{var_name}:");
    let pos = lower.find(&needle)?;
    let rest = &lower[pos + needle.len()..];
    let end = rest.find([';', '}', '\n']).unwrap_or(rest.len());
    let val = rest[..end].trim();
    let hash_pos = val.find('#')?;
    let hex_part: String = val[hash_pos + 1..]
        .chars()
        .take_while(|c| c.is_ascii_hexdigit())
        .collect();
    parse_hex_rgb(&hex_part)
}

/// Extracts visible body text only (stripping `<style>` blocks and HTML tags) so the QC
/// verifier can catch internal spec/token jargon leaked into end-user UI copy.
fn extract_visible_body_text_lower(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let body_slice = if let Some(b_start) = lower.find("<body") {
        if let Some(gt) = lower[b_start..].find('>') {
            &lower[b_start + gt + 1..]
        } else {
            &lower[..]
        }
    } else {
        &lower[..]
    };
    let mut no_style = String::with_capacity(body_slice.len());
    let mut cursor = 0usize;
    while cursor < body_slice.len() {
        if let Some(rel) = body_slice[cursor..].find("<style") {
            no_style.push_str(&body_slice[cursor..cursor + rel]);
            let after_open = cursor + rel;
            if let Some(close_rel) = body_slice[after_open..].find("</style>") {
                cursor = after_open + close_rel + "</style>".len();
            } else {
                break;
            }
        } else {
            no_style.push_str(&body_slice[cursor..]);
            break;
        }
    }
    let mut visible = String::with_capacity(no_style.len());
    let mut in_tag = false;
    for ch in no_style.chars() {
        match ch {
            '<' => {
                in_tag = true;
                visible.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => visible.push(ch),
            _ => {}
        }
    }
    visible
}

fn has_genui_or_diagram_pack_metadata(html_lower: &str) -> bool {
    html_lower.contains("data-genui-level")
        || html_lower.contains("data-genui-")
        || html_lower.contains("genui-diagram-frame")
        || html_lower.contains("genui-bento-card")
        || html_lower.contains("data-cowok-genui-safety")
        || html_lower.contains("diagram-infographic")
}

fn has_motion_hyperframes_markup(html_lower: &str) -> bool {
    html_lower.contains("data-hf-action")
        || html_lower.contains("data-hf-reveal")
        || html_lower.contains("hf-stage")
        || html_lower.contains("hf-scene")
        || html_lower.contains("data-cowok-motion=\"hyperframes-play\"")
        || html_lower.contains("data-cowok-motion='hyperframes-play'")
        || html_lower.contains("data-cowok-motion=\"hyperframes-scrubber\"")
        || html_lower.contains("data-cowok-motion='hyperframes-scrubber'")
        || html_lower.contains("motion-hyperframes")
}

fn has_creative_3d_markup(html_lower: &str) -> bool {
    html_lower.contains("data-pack=\"3d-shader\"")
        || html_lower.contains("data-pack='3d-shader'")
        || html_lower.contains("@react-three/fiber")
        || html_lower.contains("webglrenderingcontext")
        || html_lower.contains("webgl2renderingcontext")
        || (html_lower.contains("<canvas")
            && (html_lower.contains("dpr=")
                || html_lower.contains("webglcontextlost")
                || html_lower.contains("three.")))
}

fn has_sprite_pixel_markup(html_lower: &str) -> bool {
    html_lower.contains("data-pack=\"sprite-pixel\"")
        || html_lower.contains("data-pack='sprite-pixel'")
        || html_lower.contains("sprite-sheet")
        || html_lower.contains("image-rendering: pixelated")
        || html_lower.contains("image-rendering:pixelated")
        || html_lower.contains("image-rendering: crisp-edges")
        || html_lower.contains("image-rendering:crisp-edges")
        || html_lower.contains("shape-rendering=\"crispedges\"")
        || html_lower.contains("shape-rendering='crispedges'")
}

fn has_exact_css_prop(lower_css: &str, prop: &str, val: &str) -> bool {
    let mut cursor = 0usize;
    while let Some(rel) = lower_css[cursor..].find(prop) {
        let start = cursor + rel;
        let prev_char = lower_css[..start].chars().next_back();
        let boundary_ok =
            prev_char.is_none_or(|c| !c.is_ascii_alphanumeric() && c != '-' && c != '_');
        let after_prop = &lower_css[start + prop.len()..];
        let trimmed_after = after_prop.trim_start();
        if boundary_ok {
            if let Some(after_colon) = trimmed_after.strip_prefix(':') {
                if after_colon.trim_start().starts_with(val) {
                    return true;
                }
            }
        }
        cursor = start + prop.len();
    }
    false
}

/// Deterministic WCAG 2.1 AA Contrast, Responsive Fluidity, Semantic Token, Craft & Anti-Jargon QC Verifier.
pub fn audit_variant_html_qc(html: &str, verifier_rounds: u8, repaired: bool) -> VariantQcAudit {
    let mut score: i32 = 100;
    let mut issues: Vec<String> = Vec::new();
    let lower = html.to_ascii_lowercase();

    let bg_canvas = extract_css_var_hex(html, "--bg-canvas")
        .or_else(|| extract_css_var_hex(html, "--bg-paper"))
        .unwrap_or((247, 245, 240));
    let bg_surface = extract_css_var_hex(html, "--bg-surface").unwrap_or(bg_canvas);
    let text_primary = extract_css_var_hex(html, "--text-primary").unwrap_or((8, 30, 58));
    let text_secondary = extract_css_var_hex(html, "--text-secondary").unwrap_or((71, 85, 105));
    let action_primary = extract_css_var_hex(html, "--action-primary")
        .or_else(|| extract_css_var_hex(html, "--action-human"));

    let ratio_canvas = wcag_contrast_ratio(bg_canvas, text_primary);
    let ratio_surface = wcag_contrast_ratio(bg_surface, text_primary);
    let ratio_secondary = wcag_contrast_ratio(bg_surface, text_secondary);
    let mut min_contrast = ratio_canvas.min(ratio_surface);
    let mut contrast_passed = true;

    if ratio_canvas < 4.5 {
        contrast_passed = false;
        score -= 22;
        issues.push(format!(
            "WCAG AA fail: --text-primary on --bg-canvas contrast is {ratio_canvas:.2}:1 (requires >= 4.5:1)"
        ));
    }
    if ratio_surface < 4.5 {
        contrast_passed = false;
        score -= 18;
        issues.push(format!(
            "WCAG AA fail: --text-primary on --bg-surface contrast is {ratio_surface:.2}:1 (requires >= 4.5:1)"
        ));
    }
    if ratio_secondary < 3.5 {
        contrast_passed = false;
        score -= 12;
        issues.push(format!(
            "Low secondary contrast: --text-secondary on --bg-surface is {ratio_secondary:.2}:1 (requires >= 3.5:1)"
        ));
    }
    // Catch dark surface paired with dark saturated accent text (e.g. #0057FF text on #111318 = 2.97:1)
    let is_dark_canvas = relative_luminance(bg_canvas) < 0.16;
    if is_dark_canvas {
        if let Some(accent) = action_primary {
            let accent_ratio = wcag_contrast_ratio(bg_surface, accent);
            let uses_accent_as_text = lower.contains("color: var(--action-primary)")
                || lower.contains("color: var(--action-human)")
                || lower.contains("color:#0057ff")
                || lower.contains("color: #0057ff");
            if uses_accent_as_text && accent_ratio < 4.5 {
                contrast_passed = false;
                min_contrast = min_contrast.min(accent_ratio);
                score -= 20;
                issues.push(format!(
                    "Dark surface accent text fails WCAG AA ({accent_ratio:.2}:1): use luminous #60A5FA/#93C5FD for text on dark surfaces instead of #0057FF"
                ));
            }
        }
    }

    let has_border_box =
        lower.contains("box-sizing: border-box") || lower.contains("box-sizing:border-box");
    let has_fluid_layout = lower.contains("display: grid")
        || lower.contains("display:grid")
        || lower.contains("display: flex")
        || lower.contains("display:flex");
    let has_responsive_guard = lower.contains("@media")
        || lower.contains("minmax(")
        || lower.contains("flex-wrap")
        || lower.contains("auto-fit");
    let has_exact_100vh_height = has_exact_css_prop(&lower, "height", "100vh");
    let has_overflow_clip_trap = has_exact_100vh_height
        && (lower.contains("overflow: hidden") || lower.contains("overflow:hidden"))
        && !lower.contains("overflow-y: auto")
        && !lower.contains("overflow-y:auto")
        && !lower.contains("overflow: auto")
        && !lower.contains("overflow:auto");

    let mut responsive_passed = true;
    if !has_border_box || !has_fluid_layout {
        responsive_passed = false;
        score -= 15;
        issues.push("Missing box-sizing:border-box or fluid grid/flex layout".to_string());
    }
    if !has_responsive_guard {
        responsive_passed = false;
        score -= 12;
        issues.push("Missing responsive layout guard (@media, minmax, or flex-wrap)".to_string());
    }
    if has_overflow_clip_trap {
        responsive_passed = false;
        score -= 10;
        issues.push("Full-viewport height:100vh with overflow:hidden and no inner scroll container risks clipping".to_string());
    }

    let semantic_tokens_passed = lower.contains("--bg-canvas")
        && lower.contains("--bg-surface")
        && lower.contains("--text-primary")
        && lower.contains("var(--");
    if !semantic_tokens_passed {
        score -= 12;
        issues.push(
            "Incomplete semantic CSS custom properties (--bg-canvas/--bg-surface/--text-primary)"
                .to_string(),
        );
    }

    let ff_count = lower.matches("data-ff-id=").count();
    if ff_count < 8 {
        score -= 8;
        issues.push(format!("Low data-ff-id landmark coverage ({ff_count} < 8)"));
    }

    // Anti-meta-jargon audit: catch internal spec/CSS-variable/WCAG debug copy printed as visible UI text
    let visible_text = extract_visible_body_text_lower(html);
    const FORBIDDEN_VISIBLE_JARGON: [&str; 12] = [
        "--bg-canvas",
        "--bg-surface",
        "--text-primary",
        "--action-primary",
        "wcag aa",
        "oklch validated",
        "contrast ratio",
        "contrast qc",
        "brand guideline",
        "live dom snapshot",
        "data-ff-id",
        "topology match",
    ];
    let leaked_jargon: Vec<&str> = FORBIDDEN_VISIBLE_JARGON
        .iter()
        .copied()
        .filter(|needle| visible_text.contains(needle))
        .collect();
    if !leaked_jargon.is_empty() {
        score -= 28;
        issues.push(format!(
            "Internal spec/debug jargon leaked into visible UI copy ({}) — replace with realistic end-user product UI copy",
            leaked_jargon.join(", ")
        ));
    }

    // Completeness check: fail-closed penalty if HTML was truncated before closing </html> or has empty body
    let has_closing_html = lower.contains("</html>") && lower.contains("</body>");
    if !has_closing_html {
        responsive_passed = false;
        score -= 40;
        issues.push("Incomplete/truncated HTML document (missing </body> or </html>)".to_string());
    }

    // Mobile 390px topbar overflow risk check: white-space:nowrap without @media mobile wrap/column rule
    let has_nowrap = lower.contains("white-space: nowrap") || lower.contains("white-space:nowrap");
    let has_mobile_media_wrap = lower.contains("@media")
        && (lower.contains("flex-wrap: wrap")
            || lower.contains("flex-wrap:wrap")
            || lower.contains("flex-direction: column")
            || lower.contains("flex-direction:column")
            || lower.contains("overflow-x: hidden")
            || lower.contains("overflow-x:hidden"));
    if has_nowrap && !has_mobile_media_wrap {
        responsive_passed = false;
        score -= 10;
        issues.push("Mobile 390px topbar overflow risk: white-space:nowrap requires flex-wrap:wrap or column stacking inside @media (max-width: 900px)".to_string());
    }

    // Visual craft check: real product UIs should include crisp inline monoline SVG icons
    let svg_count = lower.matches("<svg").count();
    if svg_count < 2 {
        score -= 10;
        issues.push("Missing inline monoline <svg> icons (requires >= 2 crisp icons for polished product UI craft)".to_string());
    }

    // Story 15.3 & 15.4: Wire motion_qc and creative_3d_sprite_qc when motion/3D/sprite markup is active
    if has_motion_hyperframes_markup(&lower) {
        let motion_report = validate_and_sanitize_motion_html(html, true);
        let mut motion_penalty = 0i32;
        for v in motion_report
            .violations
            .into_iter()
            .filter(|v| v.severity == MotionQcSeverity::Error)
        {
            motion_penalty = (motion_penalty + 6).min(24);
            issues.push(format!("[MOTION_QC:{}] {}", v.code, v.message));
        }
        score -= motion_penalty;
    }

    if has_creative_3d_markup(&lower) {
        let shader_report = validate_3d_shader_source(html);
        let mut shader_penalty = 0i32;
        for v in shader_report
            .violations
            .into_iter()
            .filter(|v| v.severity == CreativeQcSeverity::Error)
        {
            shader_penalty = (shader_penalty + 6).min(24);
            issues.push(format!("[3D_SHADER_QC:{}] {}", v.code, v.message));
        }
        score -= shader_penalty;
    }

    if has_sprite_pixel_markup(&lower) {
        let sprite_report = validate_sprite_pixel_source(html);
        let mut sprite_penalty = 0i32;
        for v in sprite_report
            .violations
            .into_iter()
            .filter(|v| v.severity == CreativeQcSeverity::Error)
        {
            sprite_penalty = (sprite_penalty + 6).min(24);
            issues.push(format!("[SPRITE_PIXEL_QC:{}] {}", v.code, v.message));
        }
        score -= sprite_penalty;
    }

    VariantQcAudit {
        score: score.clamp(0, 100) as u8,
        contrast_passed,
        responsive_passed,
        semantic_tokens_passed,
        verifier_rounds,
        repaired,
        min_contrast_ratio: (min_contrast * 100.0).round() / 100.0,
        issues,
    }
}

fn contains_ascii_word_ci(haystack_lower: &str, word: &str) -> bool {
    let bytes = haystack_lower.as_bytes();
    let wbytes = word.as_bytes();
    if wbytes.is_empty() || bytes.len() < wbytes.len() {
        return false;
    }
    let mut start = 0usize;
    while let Some(rel) = haystack_lower[start..].find(word) {
        let idx = start + rel;
        let end = idx + wbytes.len();
        let left_ok = idx == 0 || !bytes[idx - 1].is_ascii_alphanumeric();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        start = idx + 1;
    }
    false
}

/// Classifies whether a tournament brief targets an operational dashboard / SaaS workspace app
/// versus an editorial, showcase, portfolio, or marketing website deliverable.
pub(crate) fn is_dashboard_or_saas_app_intent(
    user_prompt: &str,
    brief_anchor: Option<&BriefAnchorContract>,
) -> bool {
    let mut combined = user_prompt.to_ascii_lowercase();
    if let Some(anchor) = brief_anchor {
        combined.push(' ');
        combined.push_str(&anchor.primary_goal.to_ascii_lowercase());
    }
    const DASHBOARD_WORDS: [&str; 12] = [
        "dashboard",
        "admin",
        "console",
        "crm",
        "erp",
        "kpi",
        "ledger",
        "invoice",
        "kanban",
        "backoffice",
        "analytics",
        "telemetry",
    ];
    const DASHBOARD_PHRASES: [&str; 5] = [
        "control plane",
        "data table",
        "saas app",
        "saas workspace",
        "audit log",
    ];
    DASHBOARD_WORDS
        .iter()
        .any(|w| contains_ascii_word_ci(&combined, w))
        || DASHBOARD_PHRASES.iter().any(|p| combined.contains(p))
}

fn build_qc_repair_prompt(
    user_prompt: &str,
    axis: DesignAxis,
    prev_html: &str,
    issues: &[String],
) -> String {
    let issues_bullets = issues
        .iter()
        .map(|i| format!("- {i}"))
        .collect::<Vec<_>>()
        .join("\n");
    let html_excerpt: String = prev_html.chars().take(18_000).collect();
    let is_dashboard = is_dashboard_or_saas_app_intent(user_prompt, None);
    let palette_repair_note = if is_dashboard {
        "- For Light Mode surfaces (#F7F5F0 / #FFFDFC): preserve project brand accents (or use deep navy text #081E3A, secondary #475569, high-contrast primary button #0057FF with #FFFFFF text when no brand palette is set).\n\
         - For Dark Mode surfaces (#111318 / #181B22): use crisp light text #F3F4F6 (>= 14:1), secondary text #CBD5E1 (>= 10:1), and luminous accents (>= 4.5:1 for text/links)."
    } else {
        "- Honor the project or brief brand palette on Light/Dark surfaces while ensuring WCAG AA contrast (>= 4.5:1 for primary text, >= 3.5:1 for secondary text, and >= 4.5:1 for link/accent text on dark surfaces)."
    };
    format!(
        "QC VERIFIER SELF-HEALING PASS (Round 2) for Design Axis {} ({}):\n\
         Original Brief: {user_prompt}\n\n\
         Your Round 1 HTML failed deterministic Visual Craft / WCAG AA / Responsive QC with these exact violations:\n\
         {issues_bullets}\n\n\
         REPAIR INSTRUCTIONS:\n\
         - Fix EVERY violation above while elevating visual polish to Apple / Linear / Figma production UI standards.\n\
         - REMOVE any leaked technical/spec jargon from visible text (NEVER show '--bg-canvas', 'WCAG AA', 'OKLCH', 'Brand Guideline', 'Contrast Ratio', 'Live DOM snapshot', or 'Topology Match' on screen). Replace with authentic end-user product UI content.\n\
         - Include >= 4 crisp inline monoline <svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\"> icons in navigation, toolbar, and cards.\n\
         {palette_repair_note}\n\
         - Ensure single-row non-wrapping desktop topbar at 1440px, box-sizing:border-box, fluid CSS grid/flex with minmax()/flex-wrap, and @media responsive breakpoints.\n\
         - Output ONLY raw repaired HTML5 starting with <!DOCTYPE html><html><head><title>...</title><style>...</style></head><body>...</body></html>. ZERO <meta>, <link>, <script>, inline style=\"\", or on* handlers.\n\n\
         Round 1 HTML to repair:\n{html_excerpt}",
        axis.as_str(),
        axis.display_title(),
    )
}

pub fn build_axis_llm_prompt(
    user_prompt: &str,
    axis: DesignAxis,
    craft_context: &str,
    genui: Option<&TournamentGenuiConfig>,
) -> String {
    build_axis_llm_prompt_with_anchor(user_prompt, axis, craft_context, genui, None)
}

pub fn build_axis_llm_prompt_with_anchor(
    user_prompt: &str,
    axis: DesignAxis,
    craft_context: &str,
    genui: Option<&TournamentGenuiConfig>,
    brief_anchor: Option<&BriefAnchorContract>,
) -> String {
    let combinatorial_header = bot_fleet::design_tournament::build_axis_llm_prompt_with_anchor(
        user_prompt,
        axis,
        craft_context,
        genui,
        brief_anchor,
    );
    let is_dashboard = is_dashboard_or_saas_app_intent(user_prompt, brief_anchor);
    let theme_directive = match (axis, is_dashboard) {
        (DesignAxis::VisualMetaphor, true) => {
            "Use Calm Night Dark Mode (--bg-canvas: #111318; --bg-surface: #181B22; --bg-elevated: #1F242E; --text-primary: #F3F4F6; --text-secondary: #CBD5E1; --border-default: #2A303C; --action-primary: #60A5FA; --action-agent: #38BDF8) unless project BRAND_IDENTITY/DESIGN_TOKENS specify custom colors. On solid CTA buttons pair high-contrast ink; for text/links/badges on dark surfaces ALWAYS use luminous accents >= 4.5:1. CRAFT MANDATES: (1) All KPI numbers, currency amounts, status badges, and action buttons MUST use font-variant-numeric: tabular-nums; white-space: nowrap; flex-shrink: 0 so labels never break across lines. (2) Include full domain-authentic content (4+ KPI metrics, interactive filter tabs + data table with 5+ rows, inline geometric <svg> chart, and 1 modal triggered via data-cowok-modal-open=\"detail-modal\" paired with id=\"detail-modal\" data-cowok-modal). (3) Add declarative motion attributes data-cowok-motion=\"reveal-up\", data-cowok-motion=\"stagger\", and data-cowok-motion=\"scale-in\" on hero/cards/KPIs, plus a sticky header/menubar and Back-to-Top link."
        }
        (_, true) => {
            "Use Warm Paper Light Mode (--bg-canvas: #F7F5F0; --bg-surface: #FFFDFC; --bg-elevated: #F1EDE4; --text-primary: #081E3A; --text-secondary: #475569; --border-default: #E2DDD3; --action-primary: #0057FF; --action-agent: #1D4ED8) unless project BRAND_IDENTITY/DESIGN_TOKENS specify custom colors; pair primary buttons with high-contrast text and secondary outline buttons with --text-primary ink. CRAFT MANDATES: (1) All KPI numbers, currency amounts, status badges, and action buttons MUST use font-variant-numeric: tabular-nums; white-space: nowrap; flex-shrink: 0 so labels never break across lines. (2) Include full domain-authentic content (4+ KPI metrics, interactive filter tabs + data table with 5+ rows, inline geometric <svg> chart, and 1 modal triggered via data-cowok-modal-open=\"detail-modal\" paired with id=\"detail-modal\" data-cowok-modal). (3) Add declarative motion attributes data-cowok-motion=\"reveal-up\", data-cowok-motion=\"stagger\", and data-cowok-motion=\"scale-in\" on hero/cards/KPIs, plus a sticky header/menubar and Back-to-Top link."
        }
        (DesignAxis::VisualMetaphor, false) => {
            "Honor project BRAND_IDENTITY and DESIGN_TOKENS when provided; otherwise use an expressive dark editorial/showcase palette (--bg-canvas: #111318; --bg-surface: #181B22; --bg-elevated: #1F242E; --text-primary: #F3F4F6; --text-secondary: #CBD5E1; --border-default: #2A303C) with a brief-authentic luminous accent >= 4.5:1 for links and interactive highlights. CRAFT MANDATES: (1) Prioritize bespoke editorial typography, narrative pacing, crisp visual hierarchy, and non-wrapping action buttons/badges (white-space: nowrap; flex-shrink: 0). (2) Include domain-authentic interactive showcase sections, inline geometric <svg> visual/diagram artwork, and 1 modal triggered via data-cowok-modal-open=\"detail-modal\" paired with id=\"detail-modal\" data-cowok-modal. (3) Add declarative motion attributes data-cowok-motion=\"reveal-up\", data-cowok-motion=\"stagger\", and data-cowok-motion=\"scale-in\" on hero/cards, plus a sticky header/menubar and Back-to-Top link."
        }
        (_, false) => {
            "Honor project BRAND_IDENTITY and DESIGN_TOKENS when provided; otherwise use an expressive light editorial/showcase palette (--bg-canvas: #F7F5F0; --bg-surface: #FFFDFC; --bg-elevated: #F1EDE4; --text-primary: #081E3A; --text-secondary: #475569; --border-default: #E2DDD3) with a brief-authentic primary accent meeting WCAG AA contrast (>= 4.5:1 for text, >= 3:1 for UI controls). CRAFT MANDATES: (1) Prioritize bespoke editorial typography, narrative pacing, crisp visual hierarchy, and non-wrapping action buttons/badges (white-space: nowrap; flex-shrink: 0). (2) Include domain-authentic interactive showcase sections, inline geometric <svg> visual/diagram artwork, and 1 modal triggered via data-cowok-modal-open=\"detail-modal\" paired with id=\"detail-modal\" data-cowok-modal. (3) Add declarative motion attributes data-cowok-motion=\"reveal-up\", data-cowok-motion=\"stagger\", and data-cowok-motion=\"scale-in\" on hero/cards, plus a sticky header/menubar and Back-to-Top link."
        }
    };
    format!(
        "You are a Principal Product Designer crafting a production-grade, portfolio-worthy interactive HTML5 web application screen.\n\
         {combinatorial_header}\n\
         PRODUCT CRAFT & ANTI-DEBUG RULES (CRITICAL — AUDITED BY AUTOMATED QC VERIFIER):\n\
         1. DESIGN A REAL END-USER PRODUCT UI, NOT A SPEC SHEET OR DEBUG DASHBOARD:\n\
            - VISUALIZE & LET USERS EXPERIENCE (GenUI Rule): Avoid 4 static text-only cards when an inline SVG diagram, mini chart, node map, or visual preview pane communicates value faster.\n\
            - NEVER display CSS variable names ('--bg-canvas', '--bg-surface', '--text-primary'), 'WCAG AA', 'OKLCH Validated', 'Contrast Ratio', 'Brand Guideline v4.3', 'Live DOM Snapshot', 'Topology Match', or fake 'Tokens/Cost' debug boxes as visible UI text.\n\
            - Treat colors, fonts, and spacing as INVISIBLE styling rules. Every heading, button, sidebar item, card, and canvas widget must look like a real commercial SaaS product (Linear / Figma / Framer / Raycast polish).\n\
         2. VISUAL POLISH, ICONOGRAPHY & GENUI SVG CONTRACT:\n\
            - Include >= 5 crisp inline monoline SVG icons (`<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\">`) inside navigation items, toolbar buttons, and status pills.\n\
            - All SVG diagrams/infographics must declare explicit `viewBox` (keep `viewBox` width <= 420, OR if `viewBox` width is 640 set `font-size=\"18\"` minimum on every `<text>`/`<tspan>` so scaled mobile text stays >= 10px at 390px), fluid `max-width: 100%; height: auto`, `tabular-nums` KPIs, and NEVER use `<foreignObject>`, `data:image/svg+xml`, or remote `https://` URLs.\n\
            - Whenever declaring `overflow-x: hidden` in CSS, ALWAYS include `max-width: 100%` in the exact same CSS rule block.\n\
            - Use refined 1px subtle borders (`var(--border-default)`), crisp layered elevation (`box-shadow: 0 1px 2px rgba(8,30,58,0.05), 0 8px 24px rgba(8,30,58,0.04)`), clean border-radius (`10px`/`14px`), generous whitespace (16px–24px padding), clean typographic hierarchy (`font-family: 'Geist', -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`), and realistic domain data.\n\
         3. THEME & WCAG AA CONTRAST:\n\
            - {theme_directive}\n\
         4. DESKTOP 1440x900 PROPORTIONS, ZERO-OVERFLOW MOBILE 390px & @media print FREEZE (STRICT):\n\
            - Design cleanly for 1440x900 desktop with a single-row non-wrapping topbar (`height: 56px; white-space: nowrap` on nav items/buttons), `box-sizing: border-box`, fluid `min(100%, ...)` / `minmax(0, ...)` grid columns, `overflow-y: auto` on inner scrollable panels.\n\
            - Inside `@media (max-width: 900px)`: stack multi-column grids to `1fr`, set `header, .topbar {{ height: auto; flex-wrap: wrap; gap: 8px; padding: 10px 12px; }}`, and keep every element within `390px` (`getBoundingClientRect().right <= 390`, `scrollWidth <= clientWidth`).\n\
            - Include `@media print` forcing expanded DOM visibility (`display: block !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important;`) on inactive GenUI tabs/panels.\n\
         5. TECHNICAL CONSTRAINTS:\n\
            - Output ONLY raw HTML5 starting with <!DOCTYPE html><html><head><title>...</title><style>...</style></head><body>...</body></html>.\n\
            - Put ALL CSS inside the single `<style>` block; ZERO `<meta>`, `<link>`, `<script>`, `<foreignObject>`, inline `style=\"...\"` attributes, `on*` handlers, `@import`, or external URLs.\n\
            - Include >= 12 unique lowercase `data-ff-id` attributes on major landmarks, headings, cards, metrics, and buttons.\n\
            - Keep total HTML concise and clean (under 18 KiB, zero verbose CSS comments) so the complete document always finishes cleanly with `</html>`."
    )
}

fn extract_attr_value_ci(tag: &str, attr_name: &str) -> Option<String> {
    let bytes = tag.as_bytes();
    let target = attr_name.to_ascii_lowercase();
    let mut i = 0usize;

    // Skip leading '<' and tag name
    if bytes.first() == Some(&b'<') {
        i = 1;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
    }

    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let name_end = i;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut val_opt: Option<&str> = None;
        if bytes.get(i) == Some(&b'=') {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if let Some(&q) = bytes.get(i).filter(|&&b| b == b'"' || b == b'\'') {
                i += 1;
                let val_start = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let val_end = i;
                if i < bytes.len() {
                    i += 1;
                }
                val_opt = Some(&tag[val_start..val_end]);
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                val_opt = Some(&tag[val_start..i]);
            }
        }
        if name_end > name_start && tag[name_start..name_end].eq_ignore_ascii_case(&target) {
            return val_opt.map(str::to_string);
        }
    }
    None
}

fn compute_min_svg_text_px_for_tag(svg_open_tag: &str) -> u32 {
    if let Some(vb_raw) = extract_attr_value_ci(svg_open_tag, "viewbox") {
        let nums: Vec<f64> = vb_raw
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<f64>().ok())
            .collect();
        if nums.len() == 4 && nums[2] > 390.0 {
            return ((10.5_f64 * nums[2]) / 390.0).ceil().max(11.0) as u32;
        }
    }
    11
}

fn clamp_inline_font_size_attr(tag: &str, min_px: u32) -> String {
    let lower = tag.to_ascii_lowercase();
    let mut out = tag.to_string();
    for needle in ["font-size=\"", "font-size='"] {
        let quote_ch = if needle.ends_with('"') { '"' } else { '\'' };
        if let Some(pos) = lower.find(needle) {
            let val_start = pos + needle.len();
            if let Some(rel_end) = tag[val_start..].find(quote_ch) {
                let raw_val = &tag[val_start..val_start + rel_end];
                let num_str: String = raw_val
                    .trim()
                    .chars()
                    .take_while(|c| c.is_ascii_digit() || *c == '.')
                    .collect();
                if let Ok(parsed) = num_str.parse::<f64>() {
                    if parsed < f64::from(min_px) {
                        let had_px = raw_val.trim().to_ascii_lowercase().ends_with("px");
                        let replacement = if had_px {
                            format!("{min_px}px")
                        } else {
                            min_px.to_string()
                        };
                        out = format!(
                            "{}{}{}",
                            &tag[..val_start],
                            replacement,
                            &tag[val_start + rel_end..]
                        );
                    }
                }
            }
        }
    }
    out
}

fn clamp_css_font_size_in_decls(decls: &str, min_px: u32) -> String {
    let mut result = String::with_capacity(decls.len());
    let mut remaining = decls;
    loop {
        let lower_rem = remaining.to_ascii_lowercase();
        let Some(pos) = lower_rem.find("font-size") else {
            result.push_str(remaining);
            break;
        };
        result.push_str(&remaining[..pos]);
        let after_prop = &remaining[pos + "font-size".len()..];
        let trimmed = after_prop.trim_start();
        if !trimmed.starts_with(':') {
            result.push_str(&remaining[pos..pos + "font-size".len()]);
            remaining = after_prop;
            continue;
        }
        let colon_offset = remaining[pos..].find(':').unwrap_or(0);
        let val_start = pos + colon_offset + 1;
        let val_end_rel = remaining[val_start..]
            .find(';')
            .unwrap_or(remaining[val_start..].len());
        let val_slice = remaining[val_start..val_start + val_end_rel].trim();
        let num_str: String = val_slice
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        if let Ok(parsed) = num_str.parse::<f64>() {
            if parsed < f64::from(min_px) {
                result.push_str("font-size: ");
                result.push_str(&format!("{min_px}px"));
                remaining = &remaining[val_start + val_end_rel..];
                continue;
            }
        }
        result.push_str(&remaining[pos..val_start + val_end_rel]);
        remaining = &remaining[val_start + val_end_rel..];
    }
    result
}

fn rewrite_svg_block_text_legibility(
    svg_block: &str,
    min_px: u32,
    svg_selectors: &mut std::collections::BTreeSet<String>,
) -> String {
    let mut out = String::with_capacity(svg_block.len() + 32);
    let mut cursor = 0usize;
    let bytes = svg_block.as_bytes();
    while cursor < svg_block.len() {
        let rest = &svg_block[cursor..];
        let Some(rel_lt) = rest.find('<') else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..rel_lt]);
        let tag_start = cursor + rel_lt;
        let Some(rel_gt) = svg_block[tag_start..].find('>') else {
            out.push_str(&svg_block[tag_start..]);
            break;
        };
        let tag_end = tag_start + rel_gt + 1;
        let tag = &svg_block[tag_start..tag_end];
        let lower_tag = tag.to_ascii_lowercase();
        let is_text_el = lower_tag.starts_with("<text ")
            || lower_tag.starts_with("<text>")
            || lower_tag.starts_with("<tspan ")
            || lower_tag.starts_with("<tspan>");
        if is_text_el {
            if let Some(cls_raw) = extract_attr_value_ci(tag, "class") {
                for tok in cls_raw.split_whitespace() {
                    let clean = tok.trim().to_ascii_lowercase();
                    if !clean.is_empty() {
                        svg_selectors.insert(format!(".{clean}"));
                    }
                }
            }
            if let Some(id_raw) = extract_attr_value_ci(tag, "id") {
                let clean = id_raw.trim().to_ascii_lowercase();
                if !clean.is_empty() {
                    svg_selectors.insert(format!("#{clean}"));
                }
            }
            let updated = clamp_inline_font_size_attr(tag, min_px);
            out.push_str(&updated);
        } else {
            out.push_str(tag);
        }
        cursor = tag_end;
    }
    let _ = bytes;
    out
}

fn normalize_svg_text_legibility_for_390px(
    html: &str,
) -> (String, u32, std::collections::BTreeSet<String>) {
    let mut out = String::with_capacity(html.len() + 64);
    let mut max_min_px = 11u32;
    let mut svg_selectors: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    svg_selectors.insert("text".to_string());
    svg_selectors.insert("tspan".to_string());
    svg_selectors.insert("svg text".to_string());
    svg_selectors.insert("svg tspan".to_string());

    let mut cursor = 0usize;
    while cursor < html.len() {
        let lower_rest = html[cursor..].to_ascii_lowercase();
        let Some(rel_start) = lower_rest.find("<svg") else {
            out.push_str(&html[cursor..]);
            break;
        };
        let svg_start = cursor + rel_start;
        out.push_str(&html[cursor..svg_start]);
        let Some(rel_open_gt) = html[svg_start..].find('>') else {
            out.push_str(&html[svg_start..]);
            break;
        };
        let open_end = svg_start + rel_open_gt + 1;
        let open_tag = &html[svg_start..open_end];
        let min_px = compute_min_svg_text_px_for_tag(open_tag);
        if min_px > max_min_px {
            max_min_px = min_px;
        }
        let lower_after_open = html[open_end..].to_ascii_lowercase();
        if open_tag.trim_end().ends_with("/>") {
            out.push_str(open_tag);
            cursor = open_end;
            continue;
        }
        if let Some(rel_close) = lower_after_open.find("</svg>") {
            let block_end = open_end + rel_close + "</svg>".len();
            let full_svg = &html[svg_start..block_end];
            out.push_str(&rewrite_svg_block_text_legibility(
                full_svg,
                min_px,
                &mut svg_selectors,
            ));
            cursor = block_end;
        } else {
            out.push_str(&html[svg_start..]);
            break;
        }
    }
    (out, max_min_px, svg_selectors)
}

fn is_css_ident_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || !ch.is_ascii()
}

fn strip_css_comments(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            let ch = input[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            if b == b'\\' && i + 1 < bytes.len() {
                i += 1;
                let esc = input[i..].chars().next().unwrap_or(' ');
                out.push(esc);
                i += esc.len_utf8();
                continue;
            }
            if b == q {
                quote = None;
            }
            i += ch.len_utf8();
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            out.push(' ');
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
        }
        let ch = input[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn find_next_css_brace(css: &str, from: usize) -> Option<(usize, u8)> {
    let bytes = css.as_bytes();
    let mut i = from;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
            i += 1;
            continue;
        }
        if b == b'{' || b == b'}' {
            return Some((i, b));
        }
        i += 1;
    }
    None
}

fn selector_part_matches_css_token(selector_part: &str, token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    let bytes = selector_part.as_bytes();
    let mut i = 0usize;
    let mut in_attr = 0usize;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
            i += 1;
            continue;
        }
        if b == b'[' {
            in_attr += 1;
            i += 1;
            continue;
        }
        if b == b']' && in_attr > 0 {
            in_attr -= 1;
            i += 1;
            continue;
        }
        if in_attr == 0 && selector_part[i..].starts_with(token) {
            let end = i + token.len();
            let left_ok = if token.starts_with('.') || token.starts_with('#') {
                !selector_part[..i].ends_with('\\')
            } else {
                selector_part[..i]
                    .chars()
                    .next_back()
                    .is_none_or(|c| !is_css_ident_char(c) && c != '.' && c != '#' && c != ':')
            };
            let right_ok = selector_part[end..]
                .chars()
                .next()
                .is_none_or(|c| !is_css_ident_char(c));
            if left_ok && right_ok {
                return true;
            }
        }
        let ch = selector_part[i..].chars().next().unwrap_or(' ');
        i += ch.len_utf8();
    }
    false
}

fn repair_style_blocks_for_genui_guard(
    css: &str,
    min_svg_px: u32,
    svg_selectors: &std::collections::BTreeSet<String>,
) -> String {
    // Pass over leaf `{ ... }` declaration blocks while skipping `/* ... */` comments
    // and CSS string literals (`"..."` / `'...'`); preserve nested `@media { ... }` headers.
    let mut out = String::with_capacity(css.len() + 64);
    let mut i = 0usize;
    while i < css.len() {
        let Some((brace_pos, brace_ch)) = find_next_css_brace(css, i) else {
            out.push_str(&css[i..]);
            break;
        };
        if brace_ch == b'}' {
            // Closing brace of an enclosing at-rule (e.g. `@media`)
            out.push_str(&css[i..=brace_pos]);
            i = brace_pos + 1;
            continue;
        }
        let prelude = &css[i..brace_pos];
        let body_start = brace_pos + 1;
        match find_next_css_brace(css, body_start) {
            Some((_, b'{')) => {
                // At-rule opening (e.g., @media ...) — copy prelude + `{` and recurse inside
                out.push_str(prelude);
                out.push('{');
                i = body_start;
            }
            Some((close_pos, b'}')) => {
                let mut decls = css[body_start..close_pos].to_string();
                let decls_lower = strip_css_comments(&decls).to_ascii_lowercase();
                if decls_lower.contains("overflow-x")
                    && decls_lower.contains("hidden")
                    && !decls_lower.contains("max-width")
                {
                    decls = format!("max-width: 100%; {decls}");
                }
                let sel_lower = strip_css_comments(prelude).trim().to_ascii_lowercase();
                let touches_svg_text = sel_lower.split(',').any(|part| {
                    let p = part.trim();
                    svg_selectors.contains(p)
                        || selector_part_matches_css_token(p, "text")
                        || selector_part_matches_css_token(p, "tspan")
                        || svg_selectors.iter().any(|sel| {
                            (sel.starts_with('.') || sel.starts_with('#'))
                                && selector_part_matches_css_token(p, sel.as_str())
                        })
                });
                if touches_svg_text {
                    decls = clamp_css_font_size_in_decls(&decls, min_svg_px);
                }
                out.push_str(prelude);
                out.push('{');
                out.push_str(&decls);
                out.push('}');
                i = close_pos + 1;
            }
            _ => {
                out.push_str(&css[i..]);
                break;
            }
        }
    }
    out
}

fn rewrite_html_style_blocks_for_genui_guard(
    html: &str,
    min_svg_px: u32,
    svg_selectors: &std::collections::BTreeSet<String>,
) -> String {
    let mut out = String::with_capacity(html.len() + 64);
    let mut cursor = 0usize;
    while cursor < html.len() {
        let lower_rest = html[cursor..].to_ascii_lowercase();
        let Some(rel_start) = lower_rest.find("<style") else {
            out.push_str(&html[cursor..]);
            break;
        };
        let style_start = cursor + rel_start;
        out.push_str(&html[cursor..style_start]);
        let Some(rel_gt) = html[style_start..].find('>') else {
            out.push_str(&html[style_start..]);
            break;
        };
        let css_start = style_start + rel_gt + 1;
        out.push_str(&html[style_start..css_start]);
        let lower_after = html[css_start..].to_ascii_lowercase();
        let Some(rel_end) = lower_after.find("</style>") else {
            out.push_str(&html[css_start..]);
            break;
        };
        let css_end = css_start + rel_end;
        let css_body = &html[css_start..css_end];
        out.push_str(&repair_style_blocks_for_genui_guard(
            css_body,
            min_svg_px,
            svg_selectors,
        ));
        out.push_str("</style>");
        cursor = css_end + "</style>".len();
    }
    out
}

fn inject_genui_print_and_responsive_baseline(html: &str) -> String {
    let (svg_fixed, min_svg_px, svg_selectors) = normalize_svg_text_legibility_for_390px(html);
    let style_fixed =
        rewrite_html_style_blocks_for_genui_guard(&svg_fixed, min_svg_px, &svg_selectors);
    if style_fixed.contains("data-cowok-genui-safety=\"1\"") {
        return style_fixed;
    }
    let baseline = "\n<style data-cowok-genui-safety=\"1\">\n\
        img, svg, canvas, section, main { max-width: 100%; }\n\
        @media (max-width: 900px) { html, body, main, section { max-width: 100%; overflow-x: hidden; } }\n\
        @media print {\n\
          [role=\"tabpanel\"], [hidden], [data-genui-collapsed=\"true\"], details { display: block !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }\n\
          *, *::before, *::after { opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }\n\
          canvas, [data-cowok-modal] { display: none !important; }\n\
        }\n\
        </style>\n";
    let lower = style_fixed.to_ascii_lowercase();
    if let Some(head_close) = lower.find("</head>") {
        let mut out = String::with_capacity(style_fixed.len() + baseline.len());
        out.push_str(&style_fixed[..head_close]);
        out.push_str(baseline);
        out.push_str(&style_fixed[head_close..]);
        out
    } else if let Some(body_open) = lower.find("<body") {
        let mut out = String::with_capacity(style_fixed.len() + baseline.len());
        out.push_str(&style_fixed[..body_open]);
        out.push_str(baseline);
        out.push_str(&style_fixed[body_open..]);
        out
    } else {
        format!("{baseline}{style_fixed}")
    }
}

/// Phase A (Async BEFORE `spawn_blocking`): parallel BYOK/BYOS synthesis bounded by Semaphore(4)
/// + deterministic WCAG AA / Responsive / Anti-Jargon QC Verifier Round + Self-Healing Repair Round 2.
#[allow(clippy::too_many_arguments)]
async fn synthesize_llm_tournament_candidates(
    state: &DaemonAppState,
    tenant_id: &str,
    project_id: &str,
    prompt: &str,
    requested_axes: &[DesignAxis],
    budget_ms: u64,
    requested_model_id: Option<&str>,
    requested_effort: Option<&str>,
    genui: Option<&TournamentGenuiConfig>,
    brief_anchor: Option<&BriefAnchorContract>,
) -> (
    BTreeMap<DesignAxis, String>,
    BTreeMap<DesignAxis, VariantQcAudit>,
    bool,
) {
    let allow_byos = std::env::var("COWOK_TOURNAMENT_ALLOW_BYOS").as_deref() != Ok("0");
    let state_for_creds = state.clone();
    let tid_for_creds = tenant_id.to_string();
    let pid_for_creds = project_id.trim().to_string();
    let prompt_for_skills = prompt.to_string();
    let force_diagram_pack = genui.is_some_and(|g| g.include_diagram_pack);
    let (
        mut creds,
        model_registry,
        craft_context,
        diagram_pack_active,
        motion_pack_active,
        three_d_pack_active,
        sprite_pack_active,
        telemetry_skills,
    ) = tokio::task::spawn_blocking(move || {
            let (creds, _) = load_tenant_byok_credentials(&state_for_creds, &tid_for_creds);
            let models = load_tenant_model_registry(&state_for_creds, &tid_for_creds);
            let catalog = super::skills_catalog::load_or_discover_catalog(
                &state_for_creds,
                &tid_for_creds,
                Some(pid_for_creds.as_str()),
                false,
            );
            let matched = catalog.route_skills_multilingual(&prompt_for_skills, 2);
            let mut craft_snippets = Vec::new();
            let mut telemetry_skills: Vec<(String, String)> = Vec::new();
            for m in matched {
                if let Ok(body) = catalog.load_tier2_skill_body(&m.skill_id) {
                    let capped: String = body.chars().take(1200).collect();
                    craft_snippets.push(format!("[Skill: {}]\n{}", m.skill_id, capped));
                    telemetry_skills.push(("skill".to_string(), m.skill_id.clone()));
                }
            }
            // Zone-2 JIT optional pack evaluation (`diagram-infographic`, `motion-hyperframes`, `3d-shader`, `sprite-pixel`): zero impact on Zone-1 tier1_index_sha256.
            let explicit_packs: &[&str] = if force_diagram_pack {
                &["diagram-infographic"]
            } else {
                &[]
            };
            let evaluated_packs =
                catalog.evaluate_jit_optional_packs(&prompt_for_skills, explicit_packs);
            let diagram_pack_active = force_diagram_pack
                || evaluated_packs
                    .iter()
                    .any(|e| e.pack_id == "diagram-infographic" && e.jit_injected);
            let motion_pack_active = evaluated_packs
                .iter()
                .any(|e| e.pack_id == "motion-hyperframes" && e.jit_injected);
            let three_d_pack_active = evaluated_packs
                .iter()
                .any(|e| e.pack_id == "3d-shader" && e.jit_injected);
            let sprite_pack_active = evaluated_packs
                .iter()
                .any(|e| e.pack_id == "sprite-pixel" && e.jit_injected);
            let repo_root = super::plugins::resolve_builtin_skills_repo_root(
                state_for_creds.registry.pool().workspace_root(),
            );
            for eval in &evaluated_packs {
                if eval.jit_injected {
                    telemetry_skills.push(("skill".to_string(), eval.pack_id.clone()));
                    if let Ok(pack_body) = catalog.load_optional_pack_body(&eval.pack_id) {
                        let snippet_body = if eval.pack_id == "diagram-infographic" {
                            pack_body
                        } else {
                            pack_body.chars().take(1400).collect()
                        };
                        craft_snippets
                            .push(format!("[Optional JIT Pack: {}]\n{}", eval.pack_id, snippet_body));
                    }
                    if eval.pack_id == "diagram-infographic" {
                        if let Ok(ref_doc) = catalog.load_optional_pack_reference(
                            "diagram-infographic",
                            "references/svg-diagram-and-print-contract.md",
                        ) {
                            craft_snippets.push(format!(
                                "[Optional JIT Pack Reference: diagram-infographic/references/svg-diagram-and-print-contract.md]\n{ref_doc}"
                            ));
                        }
                    }
                    if eval.pack_id == "motion-hyperframes" {
                        let recipes_dir = repo_root
                            .join("packages")
                            .join("design-craft")
                            .join("references")
                            .join("landing-motion-recipes");
                        for recipe_name in [
                            "interactive-pricing-and-tabs.md",
                            "animated-beam-flow.md",
                        ] {
                            if recipes_dir.join(recipe_name).is_file() {
                                telemetry_skills.push((
                                    "lesson".to_string(),
                                    format!("recipe:{}", recipe_name.trim_end_matches(".md")),
                                ));
                            }
                        }
                        craft_snippets.push(
                            "[Declarative 60fps Motion & Interaction Contract]\n\
                             Attach declarative hooks (zero <script>): `data-cowok-motion=\"reveal-up|stagger|beam|spotlight\"` on key sections/SVGs; `data-cowok-motion=\"tabs\"` + `data-cowok-tab`/`data-cowok-tab-panel` (or radio/checkbox labels) for tabs & hero workflow; `data-cowok-motion=\"pricing-toggle\"` + `data-cowok-billing=\"monthly|annual\"`; `data-cowok-modal-open`/`data-cowok-modal`/`data-cowok-modal-close`. Use `<style>` classes (no inline `style=`) and `>= 12` unique `data-ff-id`."
                                .to_string(),
                        );
                    }
                }
            }
            let craft_joined = craft_snippets.join("\n\n");
            (
                creds,
                models,
                craft_joined,
                diagram_pack_active,
                motion_pack_active,
                three_d_pack_active,
                sprite_pack_active,
                telemetry_skills,
            )
        })
        .await
        .unwrap_or_else(|e| {
            super::support_telemetry::record_daemon_crash_nonblocking(
                state.registry.pool(),
                "TOURNAMENT_PREP_BLOCKING_ERR",
                "tournament skill prep blocking task panicked",
                &format!("{e}"),
            );
            (
                Vec::new(),
                Vec::new(),
                String::new(),
                force_diagram_pack,
                false,
                false,
                false,
                Vec::new(),
            )
        });

    if !allow_byos {
        creds.retain(|c| c.provider_id != "byos");
    }

    // Parse optional `<prefix>:<model>` override (e.g. `gemini:gemini-4-neon` or `agy:gemini-4-neon-high`)
    let (explicit_prefix, clean_model_override): (Option<String>, Option<String>) =
        match requested_model_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => {
                if let Some((pfx, rest)) = raw.split_once(':') {
                    let p = pfx.trim().to_ascii_lowercase();
                    let r = rest.trim().to_string();
                    ((!p.is_empty()).then_some(p), (!r.is_empty()).then_some(r))
                } else {
                    (None, Some(raw.to_string()))
                }
            }
            None => (None, None),
        };
    let explicit_byos_adapter = explicit_prefix
        .as_deref()
        .filter(|p| {
            matches!(
                *p,
                "agy" | "codex" | "claude" | "opencode" | "cursor" | "copilot" | "pi" | "ollama"
            ) || (*p == "gemini" && creds.is_empty())
        })
        .map(str::to_string);
    let effective_effort = requested_effort
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "low" | "medium" | "high" | "xhigh" | "max"))
        .unwrap_or_else(|| "low".to_string());

    let ready_byos_adapters: Vec<String> =
        if allow_byos && (creds.is_empty() || explicit_byos_adapter.is_some()) {
            let wanted = explicit_byos_adapter.clone();
            tokio::task::spawn_blocking(move || {
                let adapters = CliAdapterRegistry::probe_all();
                let priority_rank = |id: &str| -> usize {
                    match id {
                        "agy" => 0,
                        "codex" => 1,
                        "claude" => 2,
                        "gemini" => 3,
                        "cursor" => 4,
                        "copilot" => 5,
                        "opencode" => 6,
                        "pi" => 7,
                        "ollama" => 8,
                        _ => 9,
                    }
                };
                let mut eligible: Vec<String> = adapters
                    .into_iter()
                    .filter(|a| {
                        a.sandbox_ready
                            && wanted.as_ref().is_none_or(|w| a.id == *w)
                            && matches!(
                                super::doctor_usage::discover_live_models_for_cli(&a.id),
                                Ok(list) if !list.is_empty()
                            )
                    })
                    .map(|a| a.id)
                    .collect();
                eligible.sort_by_key(|id| priority_rank(id));
                eligible
            })
            .await
            .unwrap_or_default()
        } else {
            Vec::new()
        };

    let prefer_byos = explicit_byos_adapter.is_some() && !ready_byos_adapters.is_empty();

    if !prefer_byos && creds.is_empty() && ready_byos_adapters.is_empty() {
        return (BTreeMap::new(), BTreeMap::new(), diagram_pack_active);
    }

    let mut axes: Vec<DesignAxis> = if requested_axes.is_empty() {
        DesignAxis::ALL.to_vec()
    } else {
        let mut dedup = Vec::new();
        for &a in requested_axes {
            if !dedup.contains(&a) {
                dedup.push(a);
            }
        }
        dedup
    };
    axes.truncate(MAX_PARALLEL_TOURNAMENT_LLM_AXES);

    let effective_budget_ms = if budget_ms == 0 {
        MAX_TOURNAMENT_BUDGET_MS
    } else {
        budget_ms.min(MAX_TOURNAMENT_BUDGET_MS)
    };
    let use_byos_execution = prefer_byos || (creds.is_empty() && !ready_byos_adapters.is_empty());
    let max_parallel = if use_byos_execution {
        2
    } else {
        MAX_PARALLEL_TOURNAMENT_LLM_AXES
    };
    let per_axis_timeout_ms = if use_byos_execution && axes.len() > max_parallel {
        effective_budget_ms
            .saturating_sub(2_000)
            .clamp(3_000, 180_000)
    } else {
        effective_budget_ms.saturating_sub(2_000).max(3_000)
    };
    let phase_start = std::time::Instant::now();

    let effective_genui = if diagram_pack_active {
        let mut cfg = genui.cloned().unwrap_or_default();
        cfg.include_diagram_pack = true;
        Some(cfg)
    } else {
        genui.cloned()
    };

    let cross_provider_failover = explicit_prefix.is_none()
        && super::decision::load_cross_provider_failover_pref(state, tenant_id, project_id);
    let semaphore = Arc::new(Semaphore::new(max_parallel));
    let router = Arc::new(
        ByokGatewayRouter::new(shared_cooldown_tracker())
            .with_model_registry(model_registry)
            .with_cross_provider_failover(cross_provider_failover),
    );
    let shared_creds = Arc::new(creds);
    let mut join_set = JoinSet::new();

    for (axis_idx, axis) in axes.into_iter().enumerate() {
        let sem = Arc::clone(&semaphore);
        let router_clone = Arc::clone(&router);
        let creds_clone = Arc::clone(&shared_creds);
        let byos_candidates: Vec<String> = if ready_byos_adapters.is_empty() {
            Vec::new()
        } else if explicit_byos_adapter.is_some() {
            ready_byos_adapters.clone()
        } else {
            let n = ready_byos_adapters.len();
            (0..n)
                .map(|offset| ready_byos_adapters[(axis_idx + offset) % n].clone())
                .collect()
        };
        let explicit_byos_pin = explicit_byos_adapter.is_some();
        let tid = tenant_id.to_string();
        let brief_owned = prompt.to_string();
        let axis_prompt = build_axis_llm_prompt_with_anchor(
            prompt,
            axis,
            &craft_context,
            effective_genui.as_ref(),
            brief_anchor,
        );
        let enforce_genui_guard = diagram_pack_active;
        let enforce_motion_pack = motion_pack_active;
        let enforce_three_d_pack = three_d_pack_active;
        let enforce_sprite_pack = sprite_pack_active;
        let preferred_provider_owned = explicit_prefix.clone();
        // Keep Axis 0 on the flagship requested model with full budget; route parallel secondary
        // heavy-Gemini axes to the tenant's live default fast Gemini model from model_registry (None).
        let use_fast_secondary_default = axis_idx > 0
            && preferred_provider_owned
                .as_deref()
                .map(|p| p.eq_ignore_ascii_case("gemini"))
                .unwrap_or(false)
            && clean_model_override
                .as_deref()
                .map(|m| !m.to_ascii_lowercase().contains("flash"))
                .unwrap_or(false);
        let model_override_owned = if use_fast_secondary_default {
            None
        } else {
            clean_model_override.clone()
        };
        let effort_owned = effective_effort.clone();

        join_set.spawn(async move {
            let Ok(_permit) = sem.acquire_owned().await else {
                return None;
            };
            let raw_opt = if !prefer_byos && !creds_clone.is_empty() {
                match tokio::time::timeout(
                    Duration::from_millis(per_axis_timeout_ms),
                    router_clone.execute_with_failover_and_options(
                        &tid,
                        &axis_prompt,
                        preferred_provider_owned.as_deref(),
                        model_override_owned.as_deref(),
                        &creds_clone,
                        per_axis_timeout_ms,
                        None,
                        Some(effort_owned.as_str()),
                    ),
                )
                .await
                {
                    Ok(Ok(res)) => Some(res.raw_content),
                    Ok(Err(err)) => {
                        eprintln!(
                            "[design_tournament] axis={} BYOK error: {err}",
                            axis.as_str()
                        );
                        None
                    }
                    Err(_) => {
                        eprintln!(
                            "[design_tournament] axis={} BYOK timed out after {}ms",
                            axis.as_str(),
                            per_axis_timeout_ms
                        );
                        None
                    }
                }
            } else if !byos_candidates.is_empty() {
                let mut selected_html: Option<String> = None;
                for adapter_id in &byos_candidates {
                    let adapter_for_models = adapter_id.clone();
                    let live_res = tokio::task::spawn_blocking(move || {
                        super::doctor_usage::discover_live_models_for_cli(&adapter_for_models)
                    })
                    .await;
                    let live_models = match live_res {
                        Ok(Ok(list)) if !list.is_empty() => list,
                        Ok(Ok(_)) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} NO_LIVE_MODELS_DISCOVERED: CLI returned 0 live models",
                                axis.as_str(),
                                adapter_id
                            );
                            if explicit_byos_pin {
                                break;
                            }
                            continue;
                        }
                        Ok(Err(reason)) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} NO_LIVE_MODELS_DISCOVERED: {reason}",
                                axis.as_str(),
                                adapter_id
                            );
                            if explicit_byos_pin {
                                break;
                            }
                            continue;
                        }
                        Err(join_err) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} NO_LIVE_MODELS_DISCOVERED: worker panicked: {join_err}",
                                axis.as_str(),
                                adapter_id
                            );
                            if explicit_byos_pin {
                                break;
                            }
                            continue;
                        }
                    };
                    let live_stripped: Vec<String> = live_models
                        .iter()
                        .map(|m| m.id.split_once(':').map(|(_, r)| r).unwrap_or(&m.id).to_string())
                        .collect();
                    let requested_for_adapter = if preferred_provider_owned
                        .as_deref()
                        .is_some_and(|p| p != adapter_id)
                    {
                        None
                    } else {
                        model_override_owned.as_deref()
                    };
                    let mut resolved_byos_model: String = if let Some(req_m) =
                        requested_for_adapter.map(str::trim).filter(|s| !s.is_empty())
                    {
                        let needle = req_m.split_once(':').map(|(_, r)| r).unwrap_or(req_m).trim();
                        let Some(m_dto) = live_models.iter().find(|m| {
                            let stripped = m.id.split_once(':').map(|(_, r)| r).unwrap_or(&m.id);
                            stripped.eq_ignore_ascii_case(needle) || m.id.eq_ignore_ascii_case(req_m)
                        }) else {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} MODEL_NOT_AVAILABLE_IN_CLI: '{}' not in [{}]",
                                axis.as_str(),
                                adapter_id,
                                req_m,
                                live_stripped.join(", ")
                            );
                            return None;
                        };
                        m_dto
                            .id
                            .split_once(':')
                            .map(|(_, r)| r)
                            .unwrap_or(&m_dto.id)
                            .to_string()
                    } else {
                        let rec = live_models
                            .iter()
                            .find(|m| m.recommended)
                            .unwrap_or(&live_models[0]);
                        rec.id
                            .split_once(':')
                            .map(|(_, r)| r)
                            .unwrap_or(&rec.id)
                            .to_string()
                    };
                    // Secondary parallel axes or low/medium effort on `agy`: prefer a live-discovered
                    // `-low`/`-medium` tier from `live_models` (never hardcoded) when `-high`/`-xhigh` selected.
                    if (axis_idx > 0 || matches!(effort_owned.as_str(), "low" | "medium"))
                        && adapter_id == "agy"
                        && (resolved_byos_model.ends_with("-high")
                            || resolved_byos_model.ends_with("-xhigh"))
                    {
                        let base_stem = resolved_byos_model
                            .trim_end_matches("-xhigh")
                            .trim_end_matches("-high");
                        if let Some(fast_dto) = live_models
                            .iter()
                            .find(|m| {
                                let s = m.id.split_once(':').map(|(_, r)| r).unwrap_or(&m.id);
                                s.starts_with(base_stem)
                                    && (s.ends_with("-low") || s.ends_with("-medium"))
                            })
                            .or_else(|| {
                                live_models.iter().find(|m| {
                                    let s = m.id.split_once(':').map(|(_, r)| r).unwrap_or(&m.id);
                                    s.ends_with("-low") || s.ends_with("-medium")
                                })
                            })
                        {
                            resolved_byos_model = fast_dto
                                .id
                                .split_once(':')
                                .map(|(_, r)| r)
                                .unwrap_or(&fast_dto.id)
                                .to_string();
                        }
                    }
                    let transport_prompt = if adapter_id == "agy" {
                        let wrapped = format!(
                            "[HEADLESS_PRINT_MODE] Do NOT invoke ANY native host/IDE tools (filesystem, browser, web search / `search_web` / `WebSearch`, URL fetch / `read_url_content`, MCP, subagents, workflows, or shell tools). Output ONLY the raw complete HTML5 document directly.\n\n{axis_prompt}"
                        );
                        format!(
                            "{}\n",
                            serde_json::json!({
                                "event": "user",
                                "message": { "content": wrapped }
                            })
                        )
                    } else {
                        axis_prompt.clone()
                    };
                    let Ok(spec) = CliAdapterRegistry::build_sandbox_spec(
                        adapter_id,
                        transport_prompt,
                        Some(resolved_byos_model.as_str()),
                        per_axis_timeout_ms,
                        None,
                    ) else {
                        if explicit_byos_pin {
                            break;
                        }
                        continue;
                    };
                    let sess_id = format!("tourn-{}", Uuid::new_v4().simple());
                    let remaining_budget_ms = effective_budget_ms
                        .saturating_sub(phase_start.elapsed().as_millis() as u64)
                        .min(per_axis_timeout_ms);
                    if remaining_budget_ms < 2_500 {
                        break;
                    }
                    let extracted = match tokio::time::timeout(
                        Duration::from_millis(remaining_budget_ms),
                        PgidProcessSupervisor::execute_ephemeral(sess_id, spec),
                    )
                    .await
                    {
                        Ok(Ok(out)) if !out.timed_out && !out.stdout.trim().is_empty() => {
                            let parsed_opt = if adapter_id == "agy" {
                                super::bot_fleet::parse_agy_stream_json_output(&out.stdout).0
                            } else {
                                Some(out.stdout.clone())
                            };
                            match parsed_opt {
                                Some(text)
                                    if text.to_ascii_lowercase().contains("<!doctype html")
                                        || text.to_ascii_lowercase().contains("<html")
                                        || text.to_ascii_lowercase().contains("```html") =>
                                {
                                    Some(text)
                                }
                                _ => {
                                    eprintln!(
                                        "[design_tournament] axis={} adapter={} model={} returned non-HTML output (exit={:?})",
                                        axis.as_str(),
                                        adapter_id,
                                        resolved_byos_model,
                                        out.exit_code
                                    );
                                    None
                                }
                            }
                        }
                        Ok(Ok(out)) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} model={} failed (timed_out={}, exit={:?}, stderr={})",
                                axis.as_str(),
                                adapter_id,
                                resolved_byos_model,
                                out.timed_out,
                                out.exit_code,
                                out.stderr.chars().take(160).collect::<String>()
                            );
                            None
                        }
                        Ok(Err(err)) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} exec error: {err}",
                                axis.as_str(),
                                adapter_id
                            );
                            None
                        }
                        Err(_) => {
                            eprintln!(
                                "[design_tournament] axis={} adapter={} timed out after {}ms",
                                axis.as_str(),
                                adapter_id,
                                remaining_budget_ms
                            );
                            None
                        }
                    };
                    if let Some(html) = extracted {
                        selected_html = Some(html);
                        break;
                    }
                    if explicit_byos_pin {
                        break;
                    }
                }
                selected_html
            } else {
                None
            };

            let raw_html = raw_opt?;
            let mut clean_r1 = match sanitize_llm_tournament_html(&raw_html) {
                Ok(c) => c,
                Err(err) => {
                    eprintln!(
                        "[design_tournament] axis={} sanitize_llm_tournament_html rejected LLM output: {err}",
                        axis.as_str()
                    );
                    return None;
                }
            };
            let mut genui_repair_notes: Vec<String> = Vec::new();
            let mut requires_genui_recheck = false;
            if enforce_genui_guard {
                let guard = validate_and_sanitize_genui_fragment(&clean_r1, true, true);
                if !guard.passed {
                    let has_security_violation = guard.violations.iter().any(|v| {
                        v.code.starts_with("GENUI_FORBIDDEN_")
                            || v.code == "GENUI_HTML_FORGE_REJECTED"
                    });
                    if has_security_violation {
                        eprintln!(
                            "[design_tournament] axis={} genui_guard hard-rejected unsafe GenUI/SVG output: {:?}",
                            axis.as_str(),
                            guard.violations
                        );
                        return None;
                    }
                    let enhanced_raw = inject_genui_print_and_responsive_baseline(&clean_r1);
                    if let Ok(enhanced_clean) = sanitize_llm_tournament_html(&enhanced_raw) {
                        clean_r1 = enhanced_clean;
                    }
                    let recheck = validate_and_sanitize_genui_fragment(&clean_r1, true, true);
                    if !recheck.passed {
                        let recheck_sec = recheck.violations.iter().any(|v| {
                            v.code.starts_with("GENUI_FORBIDDEN_")
                                || v.code == "GENUI_HTML_FORGE_REJECTED"
                        });
                        if recheck_sec {
                            return None;
                        }
                        requires_genui_recheck = true;
                        genui_repair_notes = recheck
                            .violations
                            .iter()
                            .map(|v| format!("[{}] {}", v.code, v.message))
                            .collect();
                    }
                }
            }

            // Verifier Round 1: deterministic WCAG AA + Responsive + Token + Motion/3D/Sprite QC Audit
            let mut audit_r1 = audit_variant_html_qc(&clean_r1, 1, false);
            for note in &genui_repair_notes {
                audit_r1.issues.push(note.clone());
            }
            let r1_lower = clean_r1.to_ascii_lowercase();
            if enforce_motion_pack && !has_motion_hyperframes_markup(&r1_lower) {
                let mrep = validate_and_sanitize_motion_html(&clean_r1, true);
                if mrep
                    .violations
                    .iter()
                    .any(|v| v.code.starts_with("MOTION_FORBIDDEN_"))
                {
                    return None;
                }
                for v in mrep
                    .violations
                    .into_iter()
                    .filter(|v| v.severity == MotionQcSeverity::Error)
                {
                    audit_r1
                        .issues
                        .push(format!("[MOTION_QC:{}] {}", v.code, v.message));
                }
            }
            if enforce_three_d_pack && !has_creative_3d_markup(&r1_lower) {
                let srep = validate_3d_shader_source(&clean_r1);
                if srep.has_remote_https_asset {
                    return None;
                }
                for v in srep
                    .violations
                    .into_iter()
                    .filter(|v| v.severity == CreativeQcSeverity::Error)
                {
                    audit_r1
                        .issues
                        .push(format!("[3D_SHADER_QC:{}] {}", v.code, v.message));
                }
            }
            if enforce_sprite_pack && !has_sprite_pixel_markup(&r1_lower) {
                let sprep = validate_sprite_pixel_source(&clean_r1);
                if sprep.has_remote_https_asset {
                    return None;
                }
                for v in sprep
                    .violations
                    .into_iter()
                    .filter(|v| v.severity == CreativeQcSeverity::Error)
                {
                    audit_r1
                        .issues
                        .push(format!("[SPRITE_PIXEL_QC:{}] {}", v.code, v.message));
                }
            }
            let elapsed_so_far = phase_start.elapsed().as_millis() as u64;
            let remaining_ms = per_axis_timeout_ms.saturating_sub(elapsed_so_far);
            let needs_repair = requires_genui_recheck
                || !audit_r1.contrast_passed
                || !audit_r1.responsive_passed
                || audit_r1.score < 85;

            if needs_repair && !creds_clone.is_empty() && remaining_ms >= 14_000 {
                let repair_prompt =
                    build_qc_repair_prompt(&brief_owned, axis, &clean_r1, &audit_r1.issues);
                if let Ok(Ok(res_r2)) = tokio::time::timeout(
                    Duration::from_millis(remaining_ms),
                    router_clone.execute_with_failover_and_options(
                        &tid,
                        &repair_prompt,
                        preferred_provider_owned.as_deref(),
                        model_override_owned.as_deref(),
                        &creds_clone,
                        remaining_ms,
                        None,
                        Some("low"),
                    ),
                )
                .await
                {
                    if let Ok(clean_r2_raw) = sanitize_llm_tournament_html(&res_r2.raw_content) {
                        let clean_r2 = if enforce_genui_guard {
                            let g2 = validate_and_sanitize_genui_fragment(&clean_r2_raw, true, true);
                            if !g2.passed
                                && !g2.violations.iter().any(|v| {
                                    v.code.starts_with("GENUI_FORBIDDEN_")
                                        || v.code == "GENUI_HTML_FORGE_REJECTED"
                                })
                            {
                                let enhanced =
                                    inject_genui_print_and_responsive_baseline(&clean_r2_raw);
                                sanitize_llm_tournament_html(&enhanced).unwrap_or(clean_r2_raw)
                            } else {
                                clean_r2_raw
                            }
                        } else {
                            clean_r2_raw
                        };
                        let genui_r2_ok = !enforce_genui_guard
                            || validate_and_sanitize_genui_fragment(&clean_r2, true, true).passed;
                        if genui_r2_ok {
                            let audit_r2 = audit_variant_html_qc(&clean_r2, 2, true);
                            if requires_genui_recheck || audit_r2.score >= audit_r1.score {
                                return Some((axis, clean_r2, audit_r2));
                            }
                        }
                    }
                }
            }

            if requires_genui_recheck {
                eprintln!(
                    "[design_tournament] axis={} genui_guard remained non-compliant after baseline & repair: {:?}",
                    axis.as_str(),
                    genui_repair_notes
                );
                return None;
            }

            Some((axis, clean_r1, audit_r1))
        });
    }

    let craft_prompt_tokens = domain::token_budget::count_exact_bpe_tokens(&craft_context) as i64
        + domain::token_budget::count_exact_bpe_tokens(prompt) as i64;
    let mut html_results = BTreeMap::new();
    let mut qc_results = BTreeMap::new();
    let mut concat_html = String::new();
    while let Some(joined) = join_set.join_next().await {
        if let Ok(Some((axis, clean_html, qc_audit))) = joined {
            concat_html.push_str(&clean_html);
            html_results.insert(axis, clean_html);
            qc_results.insert(axis, qc_audit);
        }
    }
    if !telemetry_skills.is_empty() && !project_id.trim().is_empty() {
        let synth_out_tokens = domain::token_budget::count_exact_bpe_tokens(&concat_html) as i64;
        let sess_id = format!("tourn-skills-{}", Uuid::new_v4().simple());
        let events: Vec<super::support_telemetry::HarnessUsageEventInput> = telemetry_skills
            .into_iter()
            .enumerate()
            .map(|(idx, (kind, eid))| {
                let (hit_kind, applied) =
                    super::support_telemetry::classify_jit_skill_hit(&eid, &concat_html, false);
                super::support_telemetry::HarnessUsageEventInput {
                    tenant_id: tenant_id.to_string(),
                    project_id: project_id.trim().to_string(),
                    session_id: sess_id.clone(),
                    stage_name: "TOURNAMENT".to_string(),
                    entity_kind: kind,
                    entity_id: eid,
                    visibility_bucket: "official_catalog".to_string(),
                    jit_hit_kind: hit_kind.to_string(),
                    applied_to_output: applied,
                    tokens_in: if idx == 0 { craft_prompt_tokens } else { 0 },
                    tokens_out: if idx == 0 { synth_out_tokens } else { 0 },
                    cached_tokens: 0,
                    latency_ms: 0,
                }
            })
            .collect();
        super::support_telemetry::record_harness_usage_events_nonblocking(
            state.registry.pool(),
            events,
            None,
        );
    }
    (html_results, qc_results, diagram_pack_active)
}

/// `POST /api/v1/tournament/start`
pub async fn handle_start_tournament(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }

    let req: StartTournamentRequest = match parse_bounded_json(&body, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    // Fast-fail input validation BEFORE running Decision Cascade or multi-axis LLM synthesis.
    let trimmed_prompt = req.prompt.trim();
    let tournament_prompt_tokens =
        domain::token_budget::count_exact_bpe_tokens(trimmed_prompt) as i64;
    if trimmed_prompt.is_empty() || trimmed_prompt.len() > 4_096 {
        return map_tournament_err(
            TournamentError::InvalidInput("prompt must be 1..=4096 characters".to_string()),
            &request_id,
        );
    }
    if !req.axes.is_empty() {
        let mut unique_axes = Vec::with_capacity(req.axes.len());
        for &axis in &req.axes {
            if !unique_axes.contains(&axis) {
                unique_axes.push(axis);
            }
        }
        if unique_axes.len() < bot_fleet::design_tournament::MIN_TOURNAMENT_VARIANTS
            || unique_axes.len() > bot_fleet::design_tournament::MAX_TOURNAMENT_VARIANTS
        {
            return map_tournament_err(
                TournamentError::InvalidInput(format!(
                    "Tournament requires between {} and {} distinct design axes",
                    bot_fleet::design_tournament::MIN_TOURNAMENT_VARIANTS,
                    bot_fleet::design_tournament::MAX_TOURNAMENT_VARIANTS
                )),
                &request_id,
            );
        }
    }

    if let Some(ref directive) = req.axis_genui_directive {
        if directive.trim().chars().count() > 480 {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "axisGenuiDirective must be <= 480 characters",
                Some("axisGenuiDirective"),
                None,
                request_id,
            );
        }
    }

    if let Some(ref anchor) = req.brief_anchor {
        let goal_len = anchor.primary_goal.trim().chars().count();
        if !(4..=240).contains(&goal_len) {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "briefAnchor.primaryGoal must be 4..=240 characters",
                Some("briefAnchor.primaryGoal"),
                None,
                request_id,
            );
        }
        if anchor.required_entities.is_empty()
            || anchor.required_entities.len() > 16
            || anchor
                .required_entities
                .iter()
                .any(|e| e.trim().is_empty() || e.chars().count() > 64)
        {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "briefAnchor.requiredEntities must contain 1..=16 non-empty entries (<= 64 chars each)",
                Some("briefAnchor.requiredEntities"),
                None,
                request_id,
            );
        }
        if anchor.forbidden_drift_tokens.len() > 16
            || anchor
                .forbidden_drift_tokens
                .iter()
                .any(|t| t.chars().count() > 64)
        {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "briefAnchor.forbiddenDriftTokens must contain <= 16 entries (<= 64 chars each)",
                Some("briefAnchor.forbiddenDriftTokens"),
                None,
                request_id,
            );
        }
    }

    let genui_cfg = if req.genui_level_target.is_some()
        || req.include_diagram_pack
        || req
            .axis_genui_directive
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
    {
        Some(TournamentGenuiConfig {
            genui_level_target: req.genui_level_target,
            include_diagram_pack: req.include_diagram_pack,
            axis_genui_directive: req
                .axis_genui_directive
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
        })
    } else {
        None
    };

    let (tenant_id, workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &req.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    // Story 16.3 Point 2: Tournament Creative Strategy Selection via DecisionCascadeClient
    // (respects decision_engine_prefs::local_only, <= 2.5s timeout, writes V21 decision_audit_log).
    let effective_axes: Vec<DesignAxis> = if req.axes.is_empty() {
        DesignAxis::ALL.to_vec()
    } else {
        req.axes.clone()
    };
    let strategy_candidates: Vec<domain::decision::DecisionCandidate> = effective_axes
        .iter()
        .enumerate()
        .map(|(idx, axis)| domain::decision::DecisionCandidate {
            id: axis.as_str().to_string(),
            label: axis.as_str().to_string(),
            text: format!("Tournament creative strategy axis {}", axis.as_str()),
            de_score_bps: (9_200u32).saturating_sub((idx as u32) * 300),
        })
        .collect();
    let _strategy_verdict = execute_workflow_decision_cascade_and_audit(
        &state,
        &tenant_id,
        req.project_id.trim(),
        domain::decision::CascadeStage::Decision1,
        &req.prompt,
        &format!(
            "tournament_strategy_selection axes={} genui_level={:?}",
            effective_axes
                .iter()
                .map(|a| a.as_str())
                .collect::<Vec<_>>()
                .join(","),
            req.genui_level_target
        ),
        "",
        strategy_candidates,
        1,
    )
    .await;

    // Phase A (Async BEFORE spawn_blocking): only run live BYOK LLM synthesis when caller did NOT
    // pass explicit branchOverrides (preserving 100% deterministic unit/integration tests).
    let total_started = std::time::Instant::now();
    let (llm_candidates, llm_qc_audits, diagram_pack_active) = if req.branch_overrides.is_empty() {
        synthesize_llm_tournament_candidates(
            &state,
            &tenant_id,
            req.project_id.trim(),
            &req.prompt,
            &req.axes,
            req.budget_ms,
            req.model_id.as_deref(),
            req.reasoning_effort.as_deref(),
            genui_cfg.as_ref(),
            req.brief_anchor.as_ref(),
        )
        .await
    } else {
        let state_for_diag = state.clone();
        let tid_for_diag = tenant_id.clone();
        let pid_for_diag = req.project_id.trim().to_string();
        let prompt_for_diag = req.prompt.clone();
        let force_diag = req.include_diagram_pack;
        let active = tokio::task::spawn_blocking(move || {
            let catalog = super::skills_catalog::load_or_discover_catalog(
                &state_for_diag,
                &tid_for_diag,
                Some(pid_for_diag.as_str()),
                false,
            );
            let explicit: &[&str] = if force_diag {
                &["diagram-infographic"]
            } else {
                &[]
            };
            force_diag
                || catalog
                    .evaluate_jit_optional_packs(&prompt_for_diag, explicit)
                    .iter()
                    .any(|e| e.pack_id == "diagram-infographic" && e.jit_injected)
        })
        .await
        .unwrap_or(force_diag);
        (BTreeMap::new(), BTreeMap::new(), active)
    };
    let enforce_diagram_guard = req.include_diagram_pack || diagram_pack_active;

    let ws_for_run = workspace_root.clone();
    let genui_for_run = if enforce_diagram_guard {
        let mut cfg = genui_cfg.clone().unwrap_or_default();
        cfg.include_diagram_pack = true;
        Some(cfg)
    } else {
        genui_cfg.clone()
    };
    let prep_res = tokio::task::spawn_blocking(move || -> Result<bot_fleet::design_tournament::TournamentRunOutput, StartTournamentPrepError> {
        let mut sanitized_overrides = Vec::with_capacity(req.branch_overrides.len());
        for ov in req.branch_overrides {
            let initial_html = match ov.initial_html {
                Some(raw) if !raw.trim().is_empty() => {
                    let (clean, _) = sanitize_html_with_profile(&raw, SanitizeProfile::AppPreview)
                        .map_err(|err| StartTournamentPrepError::HtmlForge {
                            err,
                            field: "branchOverrides",
                        })?;
                    if enforce_diagram_guard {
                        let guard = validate_and_sanitize_genui_fragment(&clean, true, true);
                        if !guard.passed {
                            return Err(StartTournamentPrepError::GenuiGuard {
                                violations: guard.violations,
                                field: "branchOverrides",
                            });
                        }
                    }
                    Some(clean)
                }
                other => other,
            };
            let mut reroll_htmls = Vec::with_capacity(ov.reroll_htmls.len());
            for raw in ov.reroll_htmls {
                if raw.trim().is_empty() {
                    reroll_htmls.push(raw);
                } else {
                    let (clean, _) = sanitize_html_with_profile(&raw, SanitizeProfile::AppPreview)
                        .map_err(|err| StartTournamentPrepError::HtmlForge {
                            err,
                            field: "branchOverrides",
                        })?;
                    if enforce_diagram_guard {
                        let guard = validate_and_sanitize_genui_fragment(&clean, true, true);
                        if !guard.passed {
                            return Err(StartTournamentPrepError::GenuiGuard {
                                violations: guard.violations,
                                field: "branchOverrides",
                            });
                        }
                    }
                    reroll_htmls.push(clean);
                }
            }
            sanitized_overrides.push(VariantBranchOverride {
                axis: ov.axis,
                initial_html,
                reroll_htmls,
                simulated_latency_ms: ov.simulated_latency_ms,
            });
        }

        let mut run_out = run_design_tournament_with_combinatorial_anchor(
            Some(&ws_for_run),
            &TournamentStartConfig {
                project_id: req.project_id.trim().to_string(),
                prompt: req.prompt,
                axes: req.axes,
                budget_ms: req.budget_ms,
                branch_overrides: sanitized_overrides,
                rubric_criteria: req.rubric_criteria,
            },
            &llm_candidates,
            genui_for_run.as_ref(),
            req.brief_anchor.as_ref(),
        )
        .map_err(StartTournamentPrepError::Tournament)?;

        for v in &mut run_out.variants {
            let (clean_html, clean_sha) =
                sanitize_html_with_profile(&v.html, SanitizeProfile::AppPreview).map_err(|err| {
                    StartTournamentPrepError::HtmlForge {
                        err,
                        field: "variants",
                    }
                })?;
            if enforce_diagram_guard {
                let guard = validate_and_sanitize_genui_fragment(&clean_html, true, true);
                if !guard.passed {
                    return Err(StartTournamentPrepError::GenuiGuard {
                        violations: guard.violations,
                        field: "variants",
                    });
                }
                if let (Some(g_html), Some(g_sha)) = (guard.sanitized_html, guard.sanitized_sha256) {
                    v.html = g_html;
                    v.artifact_sha256 = g_sha;
                } else {
                    v.html = clean_html;
                    v.artifact_sha256 = clean_sha;
                }
            } else {
                v.html = clean_html;
                v.artifact_sha256 = clean_sha;
            }
            v.qc_audit = Some(
                llm_qc_audits
                    .get(&v.axis)
                    .cloned()
                    .unwrap_or_else(|| audit_variant_html_qc(&v.html, 1, false)),
            );
            persist_variant_html(&ws_for_run, &run_out.run_id, &v.id, &v.html)
                .map_err(StartTournamentPrepError::ArtifactIo)?;
        }

        run_out.elapsed_ms = total_started.elapsed().as_millis() as u64;
        Ok(run_out)
    })
    .await;

    let run_out = match prep_res {
        Ok(Ok(v)) => v,
        Ok(Err(StartTournamentPrepError::Tournament(e))) => {
            return map_tournament_err(e, &request_id)
        }
        Ok(Err(StartTournamentPrepError::HtmlForge { err, field })) => {
            return map_html_forge_err(err, Some(field), &request_id)
        }
        Ok(Err(StartTournamentPrepError::GenuiGuard { violations, field })) => {
            return map_genui_guard_err(violations, Some(field), &request_id)
        }
        Ok(Err(StartTournamentPrepError::ArtifactIo(e))) => {
            return map_artifact_io_err(e, &request_id)
        }
        Err(join_err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("Tournament generation task failed: {join_err}"),
                None,
                None,
                request_id,
            )
        }
    };

    let actor = match shared_write_actor_for_pool(state.registry.pool()) {
        Ok(a) => a,
        Err(e) => return map_actor_err(e, &request_id),
    };

    let run_to_store = run_out.clone();
    let write_res = tokio::task::spawn_blocking(move || {
        actor.execute_immediate(move |tx| -> Result<(), rusqlite::Error> {
            ensure_v31_tables(tx)?;
            let axes_strs: Vec<&str> = run_to_store.axes.iter().map(|a| a.as_str()).collect();
            let axes_json = serde_json::to_string(&axes_strs).unwrap_or_else(|_| "[]".to_string());
            tx.execute(
                "INSERT INTO tournament_runs (
                    id, project_id, axes_json, winning_variant_id,
                    borrowed_from_variant_id, borrowed_ff_id, generation_epoch, created_at
                ) VALUES (?1, ?2, ?3, NULL, NULL, NULL, ?4, ?5)",
                params![
                    run_to_store.run_id,
                    run_to_store.project_id,
                    axes_json,
                    run_to_store.generation_epoch,
                    run_to_store.created_at,
                ],
            )?;

            for v in &run_to_store.variants {
                tx.execute(
                    "INSERT INTO tournament_variants (
                        id, run_id, axis_profile, artifact_sha256, ast_similarity,
                        clone_distance_passed, rubric_verdict, archived
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
                    params![
                        v.id,
                        run_to_store.run_id,
                        v.axis_profile,
                        v.artifact_sha256,
                        v.ast_similarity,
                        if v.clone_distance_passed {
                            1_i64
                        } else {
                            0_i64
                        },
                        v.rubric_verdict,
                    ],
                )?;
            }
            Ok(())
        })
    })
    .await;

    match write_res {
        Ok(Ok(())) => {
            let tournament_out_tokens: i64 = run_out
                .variants
                .iter()
                .map(|v| domain::token_budget::count_exact_bpe_tokens(&v.html) as i64)
                .sum();
            record_harness_usage_events_nonblocking(
                state.registry.pool(),
                vec![HarnessUsageEventInput {
                    tenant_id: tenant_id.clone(),
                    project_id: run_out.project_id.clone(),
                    session_id: format!("tournament:{}", run_out.run_id),
                    stage_name: "TOURNAMENT".to_string(),
                    entity_kind: "tool".to_string(),
                    entity_id: "design_tournament".to_string(),
                    visibility_bucket: classify_visibility_bucket("design_tournament").to_string(),
                    jit_hit_kind: "first_try_hit".to_string(),
                    applied_to_output: 1,
                    tokens_in: tournament_prompt_tokens,
                    tokens_out: tournament_out_tokens,
                    cached_tokens: 0,
                    latency_ms: run_out.elapsed_ms as i64,
                }],
                None,
            );
            let telemetry_host = resolve_telemetry_host_client(&headers, "workbench");
            record_activity_rollup_nonblocking(
                state.registry.pool(),
                "tournament",
                1,
                run_out.elapsed_ms as i64,
                false,
                &telemetry_host,
            );
            json_ok(
                StartTournamentData {
                    run_id: run_out.run_id,
                    project_id: run_out.project_id,
                    prompt: run_out.prompt,
                    axes: run_out.axes,
                    generation_epoch: run_out.generation_epoch,
                    budget_ms: run_out.budget_ms,
                    elapsed_ms: run_out.elapsed_ms,
                    degraded_min_variants: run_out.degraded_min_variants,
                    timed_out_axes: run_out.timed_out_axes,
                    low_diversity_warning: run_out.low_diversity_warning,
                    variants: run_out.variants,
                    rubric_summary: run_out.rubric_summary,
                    generation_mode: run_out.generation_mode,
                    genui_level_target: run_out.genui_level_target,
                    include_diagram_pack: run_out.include_diagram_pack,
                    axis_genui_directive: run_out.axis_genui_directive,
                    created_at: run_out.created_at,
                },
                request_id,
            )
        }
        Ok(Err(e)) => map_actor_err(e, &request_id),
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("Tournament start persistence failed: {join_err}"),
            None,
            None,
            request_id,
        ),
    }
}

/// `POST /api/v1/tournament/select`
pub async fn handle_select_tournament_variant(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }

    let req: SelectTournamentVariantRequest = match parse_bounded_json(&body, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    if req.generation_epoch < 1 {
        return json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "generationEpoch must be >= 1",
            Some("generationEpoch"),
            None,
            request_id,
        );
    }
    if !is_safe_tournament_id(&req.run_id) || !is_safe_tournament_id(&req.winning_variant_id) {
        return json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "runId and winningVariantId must be valid identifiers",
            None,
            None,
            request_id,
        );
    }
    if let Some(ref borrow_id) = req.borrow_from_variant_id {
        if !is_safe_tournament_id(borrow_id) {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "borrowFromVariantId must be a valid identifier",
                Some("borrowFromVariantId"),
                None,
                request_id,
            );
        }
    }

    let (_tenant, workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &req.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let actor = match shared_write_actor_for_pool(state.registry.pool()) {
        Ok(a) => a,
        Err(e) => return map_actor_err(e, &request_id),
    };

    let project_id = req.project_id.trim().to_string();
    let run_id = req.run_id.trim().to_string();
    let winning_variant_id = req.winning_variant_id.trim().to_string();
    let generation_epoch = req.generation_epoch;
    let borrow_from_variant_id = req
        .borrow_from_variant_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != winning_variant_id)
        .map(str::to_string);
    let borrow_instruction = req
        .borrow_selector_or_instruction
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    // Phase 1 (OUTSIDE actor.execute_immediate, offloaded to spawn_blocking):
    // Read immutable base variant HTML, perform cross-variant borrow merge, reconcile data-ff-ids,
    // sanitize final merged HTML via html_forge::sanitize_html_with_profile(AppPreview), and
    // atomically persist epoch-scoped merged artifact without overwriting immutable base <variant_id>.html.
    let pool_for_prep = state.registry.pool().clone();
    let ws_for_prep = workspace_root.clone();
    let project_id_prep = project_id.clone();
    let run_id_prep = run_id.clone();
    let winner_id_prep = winning_variant_id.clone();
    let borrow_id_prep = borrow_from_variant_id.clone();
    let borrow_instr_prep = borrow_instruction.clone();

    let prep_join = tokio::task::spawn_blocking(move || -> Result<PreparedSelectWork, SelectPrepError> {
        let conn = pool_for_prep
            .connection()
            .map_err(|e| SelectPrepError::Storage(format!("Database connection error: {e}")))?;
        ensure_v31_tables(&conn)
            .map_err(|e| SelectPrepError::Storage(format!("Failed to initialize V31 tables: {e}")))?;

        let run_row: Option<(i64, Option<String>)> = conn
            .query_row(
                "SELECT generation_epoch, winning_variant_id FROM tournament_runs WHERE id = ?1 AND project_id = ?2",
                params![run_id_prep, project_id_prep],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| SelectPrepError::Storage(format!("Failed to load tournament run: {e}")))?;

        let Some((current_epoch, existing_winner)) = run_row else {
            return Err(SelectPrepError::Tournament(TournamentError::InvalidInput(
                format!("Tournament run '{run_id_prep}' not found in project"),
            )));
        };

        if generation_epoch < current_epoch
            || (existing_winner.is_some() && generation_epoch <= current_epoch)
        {
            let expected = if existing_winner.is_some() {
                current_epoch.saturating_add(1)
            } else {
                current_epoch
            };
            return Err(SelectPrepError::Tournament(
                TournamentError::StaleGenerationEpoch {
                    expected,
                    provided: generation_epoch,
                },
            ));
        }

        let mut stmt = conn
            .prepare("SELECT id FROM tournament_variants WHERE run_id = ?1 ORDER BY rowid ASC")
            .map_err(|e| SelectPrepError::Storage(format!("Failed to query variants: {e}")))?;
        let all_variant_ids: Vec<String> = stmt
            .query_map(params![run_id_prep], |r| r.get(0))
            .map_err(|e| SelectPrepError::Storage(format!("Failed to decode variants: {e}")))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| SelectPrepError::Storage(format!("Failed to collect variants: {e}")))?;
        drop(stmt);
        drop(conn);

        if !all_variant_ids.contains(&winner_id_prep) {
            return Err(SelectPrepError::Tournament(TournamentError::InvalidInput(
                format!("Winning variant '{winner_id_prep}' does not belong to run '{run_id_prep}'"),
            )));
        }
        if let Some(ref donor_id) = borrow_id_prep {
            if !all_variant_ids.contains(donor_id) {
                return Err(SelectPrepError::Tournament(TournamentError::InvalidInput(
                    format!("Donor variant '{donor_id}' does not belong to run '{run_id_prep}'"),
                )));
            }
        }

        let winner_html = read_variant_html(&ws_for_prep, &run_id_prep, &winner_id_prep)
            .map_err(SelectPrepError::ArtifactIo)?;

        let (
            candidate_html,
            borrowed_ff_id,
            extracted_css_rules_count,
            reconciled_total_ff_ids,
            duplicate_ff_ids_after_merge,
        ) = if let Some(ref donor_id) = borrow_id_prep {
            let donor_html = read_variant_html(&ws_for_prep, &run_id_prep, donor_id)
                .map_err(SelectPrepError::ArtifactIo)?;
            let instruction = borrow_instr_prep.as_deref().unwrap_or("section");
            let borrow_res = merge_cross_variant_borrow(&winner_html, &donor_html, instruction)
                .map_err(SelectPrepError::Tournament)?;
            let reconciled = reconcile_ff_ids(
                &winner_html,
                &borrow_res.merged_html,
                DEFAULT_RECONCILE_MIN_CONFIDENCE,
            )
            .map_err(|e| SelectPrepError::Storage(format!("reconcile_ff_ids failed: {e}")))?;
            (
                reconciled.reconciled_html,
                Some(borrow_res.borrowed_ff_id),
                borrow_res.extracted_css_rules.len(),
                reconciled.total_ff_ids,
                borrow_res.duplicate_ff_ids_after_merge,
            )
        } else {
            let reconciled =
                reconcile_ff_ids(&winner_html, &winner_html, DEFAULT_RECONCILE_MIN_CONFIDENCE)
                    .map_err(|e| SelectPrepError::Storage(format!("reconcile_ff_ids failed: {e}")))?;
            (reconciled.reconciled_html, None, 0, reconciled.total_ff_ids, 0)
        };

        // Mandatory sanitization of final merged HTML via html_forge::sanitize_html_with_profile(AppPreview).
        let (mut sanitized_html, mut sanitized_sha256) =
            sanitize_html_with_profile(&candidate_html, SanitizeProfile::AppPreview)
                .map_err(SelectPrepError::HtmlForge)?;
        let merged_lower = sanitized_html.to_ascii_lowercase();
        let has_diagram_metadata = has_genui_or_diagram_pack_metadata(&merged_lower);
        let has_svg_diagram_markup = merged_lower.contains("<svg")
            && (merged_lower.contains("<text")
                || merged_lower.contains("<tspan")
                || merged_lower.contains("<foreignobject"));
        if has_diagram_metadata || has_svg_diagram_markup {
            let guard = validate_and_sanitize_genui_fragment(
                &sanitized_html,
                has_diagram_metadata,
                has_diagram_metadata,
            );
            if !guard.passed {
                return Err(SelectPrepError::GenuiGuard(guard.violations));
            }
            if let (Some(g_html), Some(g_sha)) = (guard.sanitized_html, guard.sanitized_sha256) {
                sanitized_html = g_html;
                sanitized_sha256 = g_sha;
            }
        }

        // Stage merged output atomically to a request-unique temp file; only promote to
        // {variant_id}.epoch-{epoch}.merged.html AFTER SQLite commit succeeds (prevents concurrent clobber/delete).
        let (staged_epoch_path, final_epoch_path) = stage_epoch_merged_html(
            &ws_for_prep,
            &run_id_prep,
            &winner_id_prep,
            generation_epoch,
            &sanitized_html,
        )
        .map_err(SelectPrepError::ArtifactIo)?;

        Ok(PreparedSelectWork {
            merged_html: sanitized_html,
            merged_sha256: sanitized_sha256,
            borrowed_ff_id,
            extracted_css_rules_count,
            reconciled_total_ff_ids,
            duplicate_ff_ids_after_merge,
            staged_epoch_path,
            final_epoch_path,
        })
    })
    .await;

    let prepared = match prep_join {
        Ok(Ok(p)) => p,
        Ok(Err(SelectPrepError::Tournament(e))) => return map_tournament_err(e, &request_id),
        Ok(Err(SelectPrepError::HtmlForge(e))) => {
            return map_html_forge_err(e, Some("mergedHtml"), &request_id)
        }
        Ok(Err(SelectPrepError::GenuiGuard(violations))) => {
            return map_genui_guard_err(violations, Some("mergedHtml"), &request_id)
        }
        Ok(Err(SelectPrepError::ArtifactIo(e))) => return map_artifact_io_err(e, &request_id),
        Ok(Err(SelectPrepError::Storage(msg))) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                msg,
                None,
                None,
                request_id,
            )
        }
        Err(join_err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("Tournament select prep task failed: {join_err}"),
                None,
                None,
                request_id,
            )
        }
    };

    // Phase 2: Pure SQLite BEGIN IMMEDIATE transaction with strict generation_epoch fencing (ZERO disk I/O).
    let staged_epoch_path = prepared.staged_epoch_path;
    let final_epoch_path = prepared.final_epoch_path;
    let merged_html = prepared.merged_html;
    let merged_sha256 = prepared.merged_sha256;
    let borrowed_ff_id = prepared.borrowed_ff_id;
    let extracted_css_rules_count = prepared.extracted_css_rules_count;
    let reconciled_total_ff_ids = prepared.reconciled_total_ff_ids;
    let duplicate_ff_ids_after_merge = prepared.duplicate_ff_ids_after_merge;

    let run_id_for_archive = run_id.clone();
    let write_res = tokio::task::spawn_blocking(move || {
        actor.execute_immediate(
            move |tx| -> Result<Result<SelectTournamentVariantData, TournamentError>, rusqlite::Error> {
                ensure_v31_tables(tx)?;

                let stored_row: Option<(i64, Option<String>)> = tx
                    .query_row(
                        "SELECT generation_epoch, winning_variant_id FROM tournament_runs WHERE id = ?1 AND project_id = ?2",
                        params![run_id, project_id],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                let Some((current_epoch, existing_winner)) = stored_row else {
                    return Ok(Err(TournamentError::InvalidInput(format!(
                        "Tournament run '{run_id}' not found in project"
                    ))));
                };

                if generation_epoch < current_epoch
                    || (existing_winner.is_some() && generation_epoch <= current_epoch)
                {
                    let expected = if existing_winner.is_some() {
                        current_epoch.saturating_add(1)
                    } else {
                        current_epoch
                    };
                    return Ok(Err(TournamentError::StaleGenerationEpoch {
                        expected,
                        provided: generation_epoch,
                    }));
                }

                let mut stmt = tx.prepare(
                    "SELECT id FROM tournament_variants WHERE run_id = ?1 ORDER BY rowid ASC",
                )?;
                let all_variant_ids: Vec<String> = stmt
                    .query_map(params![run_id], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                drop(stmt);

                if !all_variant_ids.contains(&winning_variant_id) {
                    return Ok(Err(TournamentError::InvalidInput(format!(
                        "Winning variant '{winning_variant_id}' does not belong to run '{run_id}'"
                    ))));
                }
                if let Some(ref donor_id) = borrow_from_variant_id {
                    if !all_variant_ids.contains(donor_id) {
                        return Ok(Err(TournamentError::InvalidInput(format!(
                            "Donor variant '{donor_id}' does not belong to run '{run_id}'"
                        ))));
                    }
                }

                tx.execute(
                    "UPDATE tournament_runs
                     SET winning_variant_id = ?1,
                         borrowed_from_variant_id = ?2,
                         borrowed_ff_id = ?3,
                         generation_epoch = ?4
                     WHERE id = ?5 AND project_id = ?6",
                    params![
                        winning_variant_id,
                        borrow_from_variant_id,
                        borrowed_ff_id,
                        generation_epoch,
                        run_id,
                        project_id,
                    ],
                )?;

                let mut archived_variant_ids = Vec::new();
                for vid in &all_variant_ids {
                    let is_loser = vid != &winning_variant_id;
                    tx.execute(
                        "UPDATE tournament_variants SET archived = ?1 WHERE id = ?2 AND run_id = ?3",
                        params![if is_loser { 1_i64 } else { 0_i64 }, vid, run_id],
                    )?;
                    if is_loser {
                        archived_variant_ids.push(vid.clone());
                    }
                }

                let now_ms = Utc::now().timestamp_millis();
                let mut memory_event_ids = Vec::new();

                let win_event_id = Uuid::new_v4().to_string();
                let win_payload = serde_json::json!({
                    "runId": run_id,
                    "winningVariantId": winning_variant_id,
                    "generationEpoch": generation_epoch,
                    "mergedSha256": merged_sha256,
                    "archivedCount": archived_variant_ids.len(),
                })
                .to_string();
                tx.execute(
                    "INSERT INTO creative_memory_events (id, project_id, event_kind, payload_json, regression_passed, created_at)
                     VALUES (?1, ?2, 'TOURNAMENT_WIN', ?3, 1, ?4)",
                    params![win_event_id, project_id, win_payload, now_ms],
                )?;
                memory_event_ids.push(win_event_id);

                if let Some(ref donor_id) = borrow_from_variant_id {
                    let borrow_event_id = Uuid::new_v4().to_string();
                    let borrow_payload = serde_json::json!({
                        "runId": run_id,
                        "winningVariantId": winning_variant_id,
                        "borrowedFromVariantId": donor_id,
                        "borrowedFfId": borrowed_ff_id,
                        "extractedCssRulesCount": extracted_css_rules_count,
                    })
                    .to_string();
                    tx.execute(
                        "INSERT INTO creative_memory_events (id, project_id, event_kind, payload_json, regression_passed, created_at)
                         VALUES (?1, ?2, 'TOURNAMENT_BORROW', ?3, 1, ?4)",
                        params![borrow_event_id, project_id, borrow_payload, now_ms],
                    )?;
                    memory_event_ids.push(borrow_event_id);
                }

                // Also sync committed Tournament HTML into screen_artifact_patches so canvas reload & Offline HTML export reflect the committed winner.
                if !merged_html.trim().is_empty() {
                    let proj_tenant_opt: Option<String> = tx
                        .query_row(
                            "SELECT tenant_id FROM projects WHERE id = ?1 LIMIT 1",
                            params![project_id],
                            |r| r.get(0),
                        )
                        .optional()?;
                    let has_patches_table: bool = tx
                        .query_row(
                            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'screen_artifact_patches'",
                            [],
                            |_| Ok(()),
                        )
                        .optional()?
                        .is_some();
                    if let (Some(proj_tenant), true) = (proj_tenant_opt, has_patches_table) {
                        let existing_screen: Option<(String, i64, String)> = tx
                            .query_row(
                                "SELECT screen_id, ast_revision, result_artifact_sha
                                 FROM screen_artifact_patches
                                 WHERE tenant_id = ?1 AND project_id = ?2
                                 ORDER BY created_at DESC, ast_revision DESC
                                 LIMIT 1",
                                params![proj_tenant, project_id],
                                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                            )
                            .optional()?;
                        let (target_screen_id, base_rev, base_sha) = match existing_screen {
                            Some((sid, rev, sha)) => (sid, rev, sha),
                            None => {
                                let primary_sk: Option<String> = tx
                                    .query_row(
                                        "SELECT screen_key FROM flow_nodes
                                         WHERE project_id = ?1 AND tenant_id = ?2
                                           AND node_type != 'condition'
                                           AND screen_key NOT LIKE 'fmea-%'
                                         ORDER BY CASE WHEN lower(screen_key) LIKE '%studio%' THEN 0 ELSE 1 END, pos_x ASC, pos_y ASC
                                         LIMIT 1",
                                        params![project_id, proj_tenant],
                                        |r| r.get(0),
                                    )
                                    .optional()
                                    .ok()
                                    .flatten();
                                (
                                    primary_sk.unwrap_or_else(|| "default".to_string()),
                                    0,
                                    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".to_string(),
                                )
                            }
                        };
                        let patch_payload = serde_json::json!({
                            "tournamentCommit": true,
                            "runId": run_id,
                            "winningVariantId": winning_variant_id,
                        })
                        .to_string();
                        tx.execute(
                            "INSERT INTO screen_artifact_patches (
                                id, tenant_id, project_id, screen_id, ast_revision, base_artifact_sha,
                                result_artifact_sha, ff_id, op_kind, apply_tier, reconciled_ff_ids,
                                payload_json, html_snapshot, locked_rule_json, created_at
                             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'stage-root', 'TOKEN_SWAP', 'INSTANT_UNDO', ?8, ?9, ?10, NULL, ?11)",
                            params![
                                Uuid::new_v4().to_string(),
                                proj_tenant,
                                project_id,
                                target_screen_id,
                                base_rev + 1,
                                base_sha,
                                merged_sha256,
                                reconciled_total_ff_ids as i64,
                                patch_payload,
                                merged_html,
                                now_ms,
                            ],
                        )?;
                    }
                }

                Ok(Ok(SelectTournamentVariantData {
                    run_id,
                    project_id,
                    winning_variant_id,
                    generation_epoch,
                    merged_html,
                    merged_sha256,
                    borrowed_from_variant_id: borrow_from_variant_id,
                    borrowed_ff_id,
                    extracted_css_rules_count,
                    reconciled_total_ff_ids,
                    duplicate_ff_ids_after_merge,
                    archived_variant_ids,
                    memory_event_ids,
                }))
            },
        )
    })
    .await;

    // Phase 3: Archive losing variants ONLY AFTER SQLite commit succeeds; on failure clean up staged epoch file.
    match write_res {
        Ok(Ok(Ok(data))) => {
            let ws_archive = workspace_root.clone();
            let losers = data.archived_variant_ids.clone();
            let _ = tokio::task::spawn_blocking(move || {
                promote_staged_epoch_merged_html(&staged_epoch_path, &final_epoch_path);
                for vid in &losers {
                    archive_losing_variant_file(&ws_archive, &run_id_for_archive, vid);
                }
            })
            .await;
            json_ok(data, request_id)
        }
        Ok(Ok(Err(t_err))) => {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = fs::remove_file(&staged_epoch_path);
            })
            .await;
            map_tournament_err(t_err, &request_id)
        }
        Ok(Err(actor_err)) => {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = fs::remove_file(&staged_epoch_path);
            })
            .await;
            map_actor_err(actor_err, &request_id)
        }
        Err(join_err) => {
            let _ = tokio::task::spawn_blocking(move || {
                let _ = fs::remove_file(&staged_epoch_path);
            })
            .await;
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("Tournament select task failed: {join_err}"),
                None,
                None,
                request_id,
            )
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GetTournamentRunDetailQuery {
    pub project_id: String,
}

fn parse_design_axis_slug(raw: &str, fallback_idx: usize) -> DesignAxis {
    match raw.trim().to_ascii_uppercase().as_str() {
        "INFORMATION_DENSITY" => DesignAxis::InformationDensity,
        "NAVIGATION_TOPOLOGY" => DesignAxis::NavigationTopology,
        "VISUAL_METAPHOR" => DesignAxis::VisualMetaphor,
        "INTERACTION_RHYTHM" => DesignAxis::InteractionRhythm,
        _ => DesignAxis::ALL
            .get(fallback_idx % DesignAxis::ALL.len())
            .copied()
            .unwrap_or(DesignAxis::InformationDensity),
    }
}

fn read_persisted_variant_html(
    workspace_root: &Path,
    run_id: &str,
    variant_id: &str,
) -> Result<String, ArtifactIoError> {
    match read_variant_html(workspace_root, run_id, variant_id) {
        Ok(html) => Ok(html),
        Err(ArtifactIoError::NotFound(_)) => {
            let file_name = format!("{variant_id}.html");
            let archive_path = resolve_artifact_path_strict(
                workspace_root,
                &["variants", "_archive", run_id, &file_name],
            )?;
            read_file_nofollow(&archive_path)
        }
        Err(e) => Err(e),
    }
}

/// `GET /api/v1/tournament/runs/:run_id?projectId=...`
pub async fn handle_get_tournament_run_detail(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    axum::extract::Path(run_id_raw): axum::extract::Path<String>,
    Query(query): Query<GetTournamentRunDetailQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    let run_id = run_id_raw.trim().to_string();
    if !is_safe_tournament_id(&run_id) {
        return json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "runId must be a valid identifier",
            Some("runId"),
            None,
            request_id,
        );
    }

    let (_tenant, workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &query.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let project_id = query.project_id.trim().to_string();
    let pool = state.registry.pool().clone();
    let project_id_q = project_id.clone();
    let run_id_q = run_id.clone();

    let detail_join = tokio::task::spawn_blocking(move || -> Result<StartTournamentData, Response> {
        let conn = pool.connection().map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Database connection error: {e}"),
                None,
                None,
                request_id.clone(),
            )
        })?;
        ensure_v31_tables(&conn).map_err(|e| {
            json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                format!("Failed to initialize V31 tables: {e}"),
                None,
                None,
                request_id.clone(),
            )
        })?;

        let run_row: Option<(String, Option<String>, i64, i64)> = conn
            .query_row(
                "SELECT axes_json, winning_variant_id, generation_epoch, created_at
                 FROM tournament_runs
                 WHERE id = ?1 AND project_id = ?2",
                params![run_id_q, project_id_q],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| {
                json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed querying tournament run: {e}"),
                    None,
                    None,
                    request_id.clone(),
                )
            })?;

        let Some((axes_json, winning_variant_id, stored_epoch, created_at)) = run_row else {
            return Err(json_err(
                StatusCode::NOT_FOUND,
                "TOURNAMENT_RUN_NOT_FOUND",
                format!("Tournament run '{run_id_q}' not found in project"),
                Some("runId"),
                None,
                request_id.clone(),
            ));
        };

        let raw_axes: Vec<String> = serde_json::from_str(&axes_json).unwrap_or_default();
        let axes: Vec<DesignAxis> = if raw_axes.len() >= 2 {
            raw_axes
                .iter()
                .enumerate()
                .take(4)
                .map(|(i, s)| parse_design_axis_slug(s, i))
                .collect()
        } else {
            DesignAxis::ALL.to_vec()
        };

        let mut vstmt = conn
            .prepare(
                "SELECT id, axis_profile, artifact_sha256, ast_similarity, clone_distance_passed, rubric_verdict, archived
                 FROM tournament_variants
                 WHERE run_id = ?1
                 ORDER BY rowid ASC",
            )
            .map_err(|e| {
                json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed preparing tournament variants query: {e}"),
                    None,
                    None,
                    request_id.clone(),
                )
            })?;
        type RawTournamentVariantRow = (String, String, String, f64, i64, Option<String>, i64);
        let raw_variants: Vec<RawTournamentVariantRow> = vstmt
            .query_map(params![run_id_q], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })
            .and_then(|iter| iter.collect())
            .map_err(|e| {
                json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "STORAGE_ERROR",
                    format!("Failed decoding tournament variants: {e}"),
                    None,
                    None,
                    request_id.clone(),
                )
            })?;

        if raw_variants.len() < 2 {
            return Err(json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INSUFFICIENT_TOURNAMENT_VARIANTS",
                "Persisted tournament run contains fewer than 2 variants",
                Some("runId"),
                None,
                request_id.clone(),
            ));
        }

        let mut variants = Vec::with_capacity(raw_variants.len().min(4));
        for (idx, (vid, axis_profile, artifact_sha256, ast_similarity, passed_i, verdict_opt, archived_i)) in
            raw_variants.into_iter().take(4).enumerate()
        {
            let html = match read_persisted_variant_html(&workspace_root, &run_id_q, &vid) {
                Ok(h) if !h.trim().is_empty() => h,
                Ok(_) => {
                    return Err(map_artifact_io_err(
                        ArtifactIoError::NotFound(format!("Variant '{vid}' HTML artifact is empty")),
                        &request_id,
                    ));
                }
                Err(err) => return Err(map_artifact_io_err(err, &request_id)),
            };
            let axis = axes
                .get(idx)
                .copied()
                .unwrap_or_else(|| parse_design_axis_slug(&axis_profile, idx));
            let display_label = BLIND_OPTION_LABELS
                .get(idx)
                .copied()
                .unwrap_or("Option")
                .to_string();
            let verdict = verdict_opt.unwrap_or_else(|| "CONTENDER".to_string());
            let is_rec = verdict == "RECOMMENDED_BLIND_WINNER"
                || winning_variant_id.as_deref() == Some(vid.as_str());
            let qc_audit = Some(audit_variant_html_qc(&html, 1, false));
            variants.push(bot_fleet::design_tournament::GeneratedVariant {
                id: vid,
                display_label,
                axis,
                axis_profile,
                leased_path: format!(".cowok-design/tournaments/{run_id_q}/{}.html", BLIND_OPTION_LABELS.get(idx).copied().unwrap_or("Option")),
                html,
                artifact_sha256,
                ast_similarity: ast_similarity.clamp(0.0, 1.0),
                clone_distance_passed: passed_i != 0,
                low_diversity_warning: passed_i == 0,
                reroll_attempts: 0,
                rubric_verdict: verdict,
                rubric_wins: if is_rec { variants.capacity().saturating_sub(1).max(1) } else { 0 },
                de_score_bps: qc_audit.as_ref().map(|q| (q.score as u32) * 100).unwrap_or(8_000),
                elapsed_ms: 0,
                archived: archived_i != 0,
                qc_audit,
                creative_lane: None,
                brief_anchor_passed: Some(true),
                generation_source: Some("persisted_run_reopen".to_string()),
            });
        }

        let rec = variants
            .iter()
            .find(|v| v.rubric_verdict == "RECOMMENDED_BLIND_WINNER")
            .or_else(|| {
                winning_variant_id
                    .as_deref()
                    .and_then(|wid| variants.iter().find(|v| v.id == wid))
            })
            .unwrap_or(&variants[0]);
        let rubric_summary = bot_fleet::design_tournament::BlindRubricSummary {
            recommended_variant_id: rec.id.clone(),
            recommended_display_label: rec.display_label.clone(),
            all_pairs_swap_consistent: true,
            pairwise_comparisons: Vec::new(),
        };
        let low_diversity_warning = variants.iter().any(|v| v.low_diversity_warning);
        let next_epoch = if winning_variant_id.is_some() {
            stored_epoch.max(1).saturating_add(1)
        } else {
            stored_epoch.max(1)
        };

        Ok(StartTournamentData {
            run_id: run_id_q,
            project_id: project_id_q,
            prompt: format!("Reopened tournament run ({} variants)", variants.len()),
            axes,
            generation_epoch: next_epoch,
            budget_ms: MAX_TOURNAMENT_BUDGET_MS,
            elapsed_ms: 0,
            degraded_min_variants: false,
            timed_out_axes: Vec::new(),
            low_diversity_warning,
            variants,
            rubric_summary,
            generation_mode: Some("hybrid".to_string()),
            genui_level_target: None,
            include_diagram_pack: false,
            axis_genui_directive: None,
            created_at,
        })
    })
    .await;

    match detail_join {
        Ok(Ok(data)) => json_ok(data, extract_request_id(&headers)),
        Ok(Err(resp)) => resp,
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("Get tournament run detail failed: {join_err}"),
            None,
            None,
            extract_request_id(&headers),
        ),
    }
}

/// `GET /api/v1/tournament/runs?projectId=...`
pub async fn handle_list_tournament_runs(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    Query(query): Query<ListTournamentRunsQuery>,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };

    let (_tenant, _workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &query.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let limit = query.limit.clamp(1, 50) as i64;
    let project_id = query.project_id.trim().to_string();
    let pool = state.registry.pool().clone();
    let project_id_q = project_id.clone();

    let list_join = tokio::task::spawn_blocking(move || -> Result<Vec<PersistedTournamentRun>, String> {
        let conn = pool
            .connection()
            .map_err(|e| format!("Database connection error: {e}"))?;
        ensure_v31_tables(&conn)
            .map_err(|e| format!("Failed to initialize V31 tables: {e}"))?;

        type TournamentRunRow = (
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            i64,
            i64,
        );
        let run_rows: Vec<TournamentRunRow> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, axes_json, winning_variant_id, borrowed_from_variant_id, borrowed_ff_id, generation_epoch, created_at
                     FROM tournament_runs
                     WHERE project_id = ?1
                     ORDER BY created_at DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Failed to prepare tournament runs query: {e}"))?;
            let rows = stmt
                .query_map(params![project_id_q, limit], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                })
                .map_err(|e| format!("Failed to list tournament runs: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Failed to decode tournament runs: {e}"))?
        };

        let mut runs = Vec::with_capacity(run_rows.len());
        for (
            run_id,
            axes_json,
            winning_variant_id,
            borrowed_from_variant_id,
            borrowed_ff_id,
            generation_epoch,
            created_at,
        ) in run_rows
        {
            let axes: Vec<String> = serde_json::from_str(&axes_json).unwrap_or_default();
            let mut vstmt = conn
                .prepare(
                    "SELECT id, axis_profile, artifact_sha256, ast_similarity, clone_distance_passed, rubric_verdict, archived
                     FROM tournament_variants
                     WHERE run_id = ?1
                     ORDER BY rowid ASC",
                )
                .map_err(|e| format!("Failed to query tournament variants: {e}"))?;
            let mut variants: Vec<PersistedVariantRow> = vstmt
                .query_map(params![run_id], |r| {
                    let passed_i: i64 = r.get(4)?;
                    let archived_i: i64 = r.get(6)?;
                    Ok(PersistedVariantRow {
                        id: r.get(0)?,
                        display_label: String::new(),
                        axis_profile: r.get(1)?,
                        artifact_sha256: r.get(2)?,
                        ast_similarity: r.get(3)?,
                        clone_distance_passed: passed_i != 0,
                        rubric_verdict: r.get(5)?,
                        archived: archived_i != 0,
                    })
                })
                .and_then(|iter| iter.collect())
                .map_err(|e| format!("Failed to decode tournament variants: {e}"))?;
            for (idx, v) in variants.iter_mut().enumerate() {
                v.display_label = BLIND_OPTION_LABELS
                    .get(idx)
                    .copied()
                    .unwrap_or("Option")
                    .to_string();
            }
            runs.push(PersistedTournamentRun {
                id: run_id,
                project_id: project_id_q.clone(),
                axes,
                winning_variant_id,
                borrowed_from_variant_id,
                borrowed_ff_id,
                generation_epoch,
                created_at,
                variants,
            });
        }
        Ok(runs)
    })
    .await;

    match list_join {
        Ok(Ok(runs)) => json_ok(ListTournamentRunsData { project_id, runs }, request_id),
        Ok(Err(msg)) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "STORAGE_ERROR",
            msg,
            None,
            None,
            request_id,
        ),
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("List tournament runs task failed: {join_err}"),
            None,
            None,
            request_id,
        ),
    }
}

enum CrystallizePrepError {
    NotFound {
        code: &'static str,
        msg: String,
        field: Option<&'static str>,
    },
    HtmlForge(HtmlForgeError),
    GenuiGuard(Vec<GenuiGuardViolation>),
    ArtifactIo(ArtifactIoError),
    Storage(String),
}

struct PreparedCrystallize {
    artifact_rel_path: String,
    artifact_sha256: String,
}

/// `POST /api/v1/crystallize`
pub async fn handle_crystallize(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }

    let req: CrystallizeRequest = match parse_bounded_json(&body, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let name = req.name.trim();
    if name.is_empty() || name.len() > 160 {
        return json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "name must be 1..=160 characters",
            Some("name"),
            None,
            request_id,
        );
    }

    let req_run_id = req
        .run_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let req_variant_id = req
        .variant_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(ref rid) = req_run_id {
        if !is_safe_tournament_id(rid) {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "runId must be a valid single-segment identifier",
                Some("runId"),
                None,
                request_id,
            );
        }
    }
    if let Some(ref vid) = req_variant_id {
        if !is_safe_tournament_id(vid) {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "variantId must be a valid single-segment identifier",
                Some("variantId"),
                None,
                request_id,
            );
        }
        if req_run_id.is_none() {
            return json_err(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "runId is required when variantId is supplied",
                Some("runId"),
                None,
                request_id,
            );
        }
    }

    let (_tenant, workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &req.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let package_id = format!("cryst-{}", Uuid::new_v4().simple());
    let created_at = Utc::now().timestamp_millis();
    let project_id = req.project_id.trim().to_string();
    let name_owned = name.to_string();
    let package_kind = req.package_kind;
    let description = req.description.clone().unwrap_or_default();
    let html_snapshot = req.html_snapshot.clone();

    let pool_for_prep = state.registry.pool().clone();
    let pkg_id_prep = package_id.clone();
    let proj_id_prep = project_id.clone();
    let name_prep = name_owned.clone();

    let prep_join = tokio::task::spawn_blocking(move || -> Result<PreparedCrystallize, CrystallizePrepError> {
        let mut verified_run_epoch_and_winner: Option<(i64, Option<String>)> = None;

        // Cross-project IDOR guard: verify run_id belongs to req.project_id and variant_id belongs to run_id.
        if let Some(ref rid) = req_run_id {
            let conn = pool_for_prep
                .connection()
                .map_err(|e| CrystallizePrepError::Storage(format!("Database connection error: {e}")))?;
            ensure_v31_tables(&conn).map_err(|e| {
                CrystallizePrepError::Storage(format!("Failed to initialize V31 tables: {e}"))
            })?;
            let run_row: Option<(i64, Option<String>)> = conn
                .query_row(
                    "SELECT generation_epoch, winning_variant_id FROM tournament_runs WHERE id = ?1 AND project_id = ?2",
                    params![rid, proj_id_prep],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| CrystallizePrepError::Storage(format!("Failed to verify tournament run: {e}")))?;
            let Some((epoch, winner_opt)) = run_row else {
                return Err(CrystallizePrepError::NotFound {
                    code: "TOURNAMENT_RUN_NOT_FOUND",
                    msg: format!("Tournament run '{rid}' not found in project"),
                    field: Some("runId"),
                });
            };
            verified_run_epoch_and_winner = Some((epoch, winner_opt));

            if let Some(ref vid) = req_variant_id {
                let variant_exists: Option<i64> = conn
                    .query_row(
                        "SELECT 1 FROM tournament_variants WHERE id = ?1 AND run_id = ?2",
                        params![vid, rid],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| {
                        CrystallizePrepError::Storage(format!(
                            "Failed to verify tournament variant: {e}"
                        ))
                    })?;
                if variant_exists.is_none() {
                    return Err(CrystallizePrepError::NotFound {
                        code: "TOURNAMENT_VARIANT_NOT_FOUND",
                        msg: format!("Tournament variant '{vid}' not found in run '{rid}'"),
                        field: Some("variantId"),
                    });
                }
            }
        }

        let resolved_html = if let Some(raw_html) = html_snapshot
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let (clean, _) = sanitize_html_with_profile(raw_html, SanitizeProfile::AppPreview)
                .map_err(CrystallizePrepError::HtmlForge)?;
            clean
        } else if let (Some(rid), Some(vid)) = (req_run_id.as_deref(), req_variant_id.as_deref()) {
            // Prefer latest committed epoch merged HTML if this variant is the committed winner,
            // falling back to immutable base `<variant_id>.html`; NEVER swallow missing/unreadable files!
            let from_epoch = match verified_run_epoch_and_winner {
                Some((epoch, Some(ref winner_id))) if winner_id == vid => {
                    read_epoch_merged_html(&workspace_root, rid, vid, epoch).ok()
                }
                _ => None,
            };
            match from_epoch {
                Some(h) => h,
                None => read_variant_html(&workspace_root, rid, vid)
                    .map_err(CrystallizePrepError::ArtifactIo)?,
            }
        } else {
            String::new()
        };

        let resolved_lower = resolved_html.to_ascii_lowercase();
        let has_diagram_metadata = has_genui_or_diagram_pack_metadata(&resolved_lower);
        let has_svg_diagram_markup = resolved_lower.contains("<svg")
            && (resolved_lower.contains("<text")
                || resolved_lower.contains("<tspan")
                || resolved_lower.contains("<foreignobject"));
        let resolved_html = if !resolved_html.trim().is_empty()
            && (has_diagram_metadata || has_svg_diagram_markup)
        {
            let guard = validate_and_sanitize_genui_fragment(
                &resolved_html,
                has_diagram_metadata,
                has_diagram_metadata,
            );
            if !guard.passed {
                return Err(CrystallizePrepError::GenuiGuard(guard.violations));
            }
            guard.sanitized_html.unwrap_or(resolved_html)
        } else {
            resolved_html
        };

        let manifest = serde_json::json!({
            "packageId": pkg_id_prep,
            "projectId": proj_id_prep,
            "packageKind": package_kind.as_str(),
            "name": name_prep,
            "description": description,
            "runId": req_run_id,
            "variantId": req_variant_id,
            "htmlSha256": sha256_hex(resolved_html.as_bytes()),
            "createdAt": created_at,
        });
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|e| CrystallizePrepError::Storage(format!("Manifest serialization error: {e}")))?;
        let artifact_sha256 = sha256_hex(&manifest_bytes);
        let file_name = format!("{pkg_id_prep}.json");
        let artifact_rel_path = format!(".cowok-design/crystallized/{file_name}");

        atomic_write_nofollow(
            &workspace_root,
            &[".cowok-design", "crystallized"],
            &file_name,
            &manifest_bytes,
        )
        .map_err(CrystallizePrepError::ArtifactIo)?;

        Ok(PreparedCrystallize {
            artifact_rel_path,
            artifact_sha256,
        })
    })
    .await;

    let prepared = match prep_join {
        Ok(Ok(p)) => p,
        Ok(Err(CrystallizePrepError::NotFound { code, msg, field })) => {
            return json_err(StatusCode::NOT_FOUND, code, msg, field, None, request_id)
        }
        Ok(Err(CrystallizePrepError::HtmlForge(e))) => {
            return map_html_forge_err(e, Some("htmlSnapshot"), &request_id)
        }
        Ok(Err(CrystallizePrepError::GenuiGuard(violations))) => {
            return map_genui_guard_err(violations, Some("htmlSnapshot"), &request_id)
        }
        Ok(Err(CrystallizePrepError::ArtifactIo(e))) => return map_artifact_io_err(e, &request_id),
        Ok(Err(CrystallizePrepError::Storage(msg))) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                msg,
                None,
                None,
                request_id,
            )
        }
        Err(join_err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("Crystallize preparation task failed: {join_err}"),
                None,
                None,
                request_id,
            )
        }
    };

    let artifact_rel_path = prepared.artifact_rel_path;
    let artifact_sha256 = prepared.artifact_sha256;

    let actor = match shared_write_actor_for_pool(state.registry.pool()) {
        Ok(a) => a,
        Err(e) => return map_actor_err(e, &request_id),
    };

    let memory_event_id = Uuid::new_v4().to_string();
    let ev_id_copy = memory_event_id.clone();
    let proj_id_for_sql = project_id.clone();
    let payload_str = serde_json::json!({
        "packageId": package_id,
        "packageKind": package_kind.as_str(),
        "name": name_owned,
        "artifactRelPath": artifact_rel_path,
        "artifactSha256": artifact_sha256,
    })
    .to_string();

    let write_res = tokio::task::spawn_blocking(move || {
        actor.execute_immediate(move |tx| -> Result<(), rusqlite::Error> {
            ensure_v31_tables(tx)?;
            tx.execute(
                "INSERT INTO creative_memory_events (id, project_id, event_kind, payload_json, regression_passed, created_at)
                 VALUES (?1, ?2, 'CRYSTALLIZE', ?3, 1, ?4)",
                params![ev_id_copy, proj_id_for_sql, payload_str, created_at],
            )?;
            Ok(())
        })
    })
    .await;

    match write_res {
        Ok(Ok(())) => json_ok(
            CrystallizeData {
                package_id,
                project_id,
                package_kind,
                name: name_owned,
                artifact_rel_path,
                artifact_sha256,
                memory_event_id,
                created_at,
            },
            request_id,
        ),
        Ok(Err(e)) => map_actor_err(e, &request_id),
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("Crystallize persistence failed: {join_err}"),
            None,
            None,
            request_id,
        ),
    }
}

fn table_exists(conn: &Connection, table_name: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
        params![table_name],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

enum AdvisorPrepError {
    Tournament(TournamentError),
    ArtifactIo(ArtifactIoError),
    Storage(String),
}

/// `POST /api/v1/advisor/evolve`
pub async fn handle_advisor_evolve(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, is_superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }

    let req: AdvisorEvolveRequest = match parse_bounded_json(&body, &request_id) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let (_tenant, workspace_root) = match resolve_tenant_project_workspace(
        &state,
        &principal,
        is_superadmin,
        &req.project_id,
        &request_id,
    ) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let project_id = req.project_id.trim().to_string();
    let min_hits = req
        .min_studio_correction_hits
        .max(STUDIO_CORRECTION_CLUSTER_THRESHOLD);
    let pool_for_prep = state.registry.pool().clone();
    let project_id_prep = project_id.clone();

    let prep_join =
        tokio::task::spawn_blocking(move || -> Result<AdvisorEvolveOutput, AdvisorPrepError> {
            // Kernel Guard pre-check before touching SQLite or workspace files.
            assert_advisor_target_allowed(Some(&workspace_root), &req.target_skill_path)
                .map_err(AdvisorPrepError::Tournament)?;
            for rp in &req.reference_paths {
                assert_advisor_target_allowed(Some(&workspace_root), rp)
                    .map_err(AdvisorPrepError::Tournament)?;
            }
            assert_staging_human_only_policy(
                &req.target_skill_path,
                req.promote_directly,
                &req.target_channel,
            )
            .map_err(AdvisorPrepError::Tournament)?;

            let (memory_signals, studio_correction_clusters) = {
                let conn = pool_for_prep.connection().map_err(|e| {
                    AdvisorPrepError::Storage(format!("Database connection error: {e}"))
                })?;
                ensure_v31_tables(&conn).map_err(|e| {
                    AdvisorPrepError::Storage(format!("Failed to initialize V31 tables: {e}"))
                })?;

                let mut mem_signals = Vec::new();
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT id, event_kind, payload_json
                 FROM creative_memory_events
                 WHERE project_id = ?1
                 ORDER BY created_at DESC
                 LIMIT 50",
                ) {
                    if let Ok(rows) = stmt.query_map(params![project_id_prep], |r| {
                        Ok(CreativeMemorySignal {
                            event_id: r.get(0)?,
                            event_kind: r.get(1)?,
                            summary: r.get(2)?,
                        })
                    }) {
                        for row in rows.flatten() {
                            mem_signals.push(row);
                        }
                    }
                }

                let mut clusters = Vec::new();
                if table_exists(&conn, "gate_failure_ledger") {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT id, rule_id, sample_message, hit_count
                     FROM gate_failure_ledger
                     WHERE project_id = ?1 AND hit_count >= ?2
                     ORDER BY hit_count DESC, last_seen_at DESC
                     LIMIT 50",
                    ) {
                        if let Ok(rows) = stmt.query_map(params![project_id_prep, min_hits], |r| {
                            Ok(StudioCorrectionCluster {
                                ledger_id: r.get(0)?,
                                rule_id: r.get(1)?,
                                sample_message: r.get(2)?,
                                hit_count: r.get(3)?,
                            })
                        }) {
                            for row in rows.flatten() {
                                clusters.push(row);
                            }
                        }
                    }
                }
                (mem_signals, clusters)
            };

            let evolve_out = run_advisor_gepa_loop(
                Some(&workspace_root),
                &AdvisorEvolveInput {
                    project_id: project_id_prep,
                    target_skill_path: req.target_skill_path,
                    reference_paths: req.reference_paths,
                    promote_directly: req.promote_directly,
                    target_channel: req.target_channel,
                    memory_signals,
                    studio_correction_clusters,
                },
            )
            .map_err(AdvisorPrepError::Tournament)?;

            // Persist staging draft markdown atomically with O_NOFOLLOW strictly inside
            // `.cowok-design/staging/design-craft/<patch_id>/SKILL.draft.md` and propagate
            // ANY error BEFORE recording ADVISOR_PATCH in SQLite.
            atomic_write_nofollow(
                &workspace_root,
                &[
                    ".cowok-design",
                    "staging",
                    "design-craft",
                    &evolve_out.patch_id,
                ],
                "SKILL.draft.md",
                evolve_out.draft_patch_markdown.as_bytes(),
            )
            .map_err(AdvisorPrepError::ArtifactIo)?;

            Ok(evolve_out)
        })
        .await;

    let evolve_out = match prep_join {
        Ok(Ok(v)) => v,
        Ok(Err(AdvisorPrepError::Tournament(e))) => return map_tournament_err(e, &request_id),
        Ok(Err(AdvisorPrepError::ArtifactIo(e))) => return map_artifact_io_err(e, &request_id),
        Ok(Err(AdvisorPrepError::Storage(msg))) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                msg,
                None,
                None,
                request_id,
            )
        }
        Err(join_err) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("Advisor evolve task failed: {join_err}"),
                None,
                None,
                request_id,
            )
        }
    };

    let actor = match shared_write_actor_for_pool(state.registry.pool()) {
        Ok(a) => a,
        Err(e) => return map_actor_err(e, &request_id),
    };

    let memory_event_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().timestamp_millis();
    let ev_id_copy = memory_event_id.clone();
    let payload_str = serde_json::json!({
        "patchId": evolve_out.patch_id,
        "targetSkillPath": evolve_out.target_skill_path,
        "stagingStatus": evolve_out.staging_status,
        "approvalPolicy": evolve_out.approval_policy,
        "draftPatchRelPath": evolve_out.draft_patch_rel_path,
        "signalsConsumed": evolve_out.signals_consumed,
        "studioCorrectionsConsumed": evolve_out.studio_corrections_consumed,
        "sealedEvalUntouched": evolve_out.sealed_eval_untouched,
    })
    .to_string();
    let reg_passed = if evolve_out.regression_passed {
        1_i64
    } else {
        0_i64
    };

    let write_res = tokio::task::spawn_blocking(move || {
        actor.execute_immediate(move |tx| -> Result<(), rusqlite::Error> {
            ensure_v31_tables(tx)?;
            tx.execute(
                "INSERT INTO creative_memory_events (id, project_id, event_kind, payload_json, regression_passed, created_at)
                 VALUES (?1, ?2, 'ADVISOR_PATCH', ?3, ?4, ?5)",
                params![ev_id_copy, project_id, payload_str, reg_passed, created_at],
            )?;
            Ok(())
        })
    })
    .await;

    match write_res {
        Ok(Ok(())) => json_ok(
            AdvisorEvolveResponseData {
                result: evolve_out,
                memory_event_id,
                created_at,
            },
            request_id,
        ),
        Ok(Err(e)) => map_actor_err(e, &request_id),
        Err(join_err) => json_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            format!("Advisor evolve persistence failed: {join_err}"),
            None,
            None,
            request_id,
        ),
    }
}

// =============================================================================
// Story 17.2: Quick Variations A/B/C (`POST /api/v1/variations/component`)
// =============================================================================

const MAX_VARIATION_OUTER_HTML_BYTES: usize = 16 * 1024;
const MAX_VARIATION_PATCH_HTML_BYTES: usize = 2 * 1024;
const MAX_VARIATION_BODY_BYTES: usize = 64 * 1024;
pub const QUICK_VARIATIONS_TIMEOUT_SECS: u64 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ComponentVariationMode {
    Fx,
    Icon,
    Chart,
    Layout,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentVariationsRequest {
    pub project_id: String,
    pub screen_id: String,
    pub element_ff_id: String,
    #[serde(default)]
    pub component_archetype: String,
    #[serde(default)]
    pub component_outer_html: String,
    #[serde(default)]
    pub intent: String,
    pub mode: ComponentVariationMode,
    #[serde(default)]
    pub local_only: bool,
    #[serde(default)]
    pub surface: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentVariationOption {
    pub key: String,
    pub label: String,
    pub rationale: String,
    #[serde(default)]
    pub fx_channels: Vec<String>,
    #[serde(default)]
    pub patch_css_vars: BTreeMap<String, String>,
    pub patch_html: String,
    pub prompt_term: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentVariationsData {
    pub element_ff_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_mode: Option<String>,
    pub variants: Vec<ComponentVariationOption>,
}

fn sanitize_bounded_variation_patch_html(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let lower = trimmed.to_ascii_lowercase();
    for forbidden in [
        "<script",
        "javascript:",
        "vbscript:",
        "<foreignobject",
        "onerror=",
        "onload=",
    ] {
        if lower.contains(forbidden) {
            return Err(format!(
                "Forbidden mXSS construct '{forbidden}' in patchHtml"
            ));
        }
    }
    let sanitized = sanitize_fragment_with_profile(trimmed, SanitizeProfile::AppPreview)
        .map_err(|e| format!("mXSS sanitize failed: {e}"))?;
    if sanitized.len() > MAX_VARIATION_PATCH_HTML_BYTES {
        return Err(format!(
            "patchHtml {} bytes exceeds {} byte cap",
            sanitized.len(),
            MAX_VARIATION_PATCH_HTML_BYTES
        ));
    }
    Ok(sanitized)
}

/// Non-destructively merges safe attributes onto the root element of a sanitized HTML fragment,
/// preserving 100% of its tag name, existing safe attributes, and inner markup/text.
/// When `component_outer_html` is empty or invalid, returns `""` (CSS-var-only patch) rather
/// than emitting a destructive empty `<div></div>` that would wipe existing DOM content.
fn apply_non_destructive_root_attrs(
    component_outer_html: &str,
    element_ff_id: &str,
    extra_attrs: &[(&str, &str)],
) -> String {
    let trimmed = component_outer_html.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let Ok(sanitized_base) = sanitize_fragment_with_profile(trimmed, SanitizeProfile::AppPreview)
    else {
        return String::new();
    };
    let Some(open_start) = sanitized_base.find('<') else {
        return String::new();
    };
    let Some(rel_end) = sanitized_base[open_start..].find('>') else {
        return String::new();
    };
    let open_end = open_start + rel_end;
    let open_tag_inner = &sanitized_base[open_start + 1..open_end];
    if open_tag_inner.starts_with('/') || open_tag_inner.starts_with('!') {
        return String::new();
    }

    let mut tag_parts = open_tag_inner.splitn(2, char::is_whitespace);
    let tag_name = tag_parts.next().unwrap_or("").trim();
    let existing_attrs_raw = tag_parts.next().unwrap_or("").trim();
    if tag_name.is_empty() {
        return String::new();
    }

    // Parse canonical `name="value"` attributes emitted by `sanitize_fragment_with_profile`
    let mut ordered_attrs: Vec<(String, String)> = Vec::new();
    let mut rest = existing_attrs_raw;
    while !rest.is_empty() {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        let eq_pos = match rest.find('=') {
            Some(p) => p,
            None => break,
        };
        let attr_key = rest[..eq_pos].trim().to_string();
        rest = &rest[eq_pos + 1..];
        if let Some(after_q) = rest.strip_prefix('"') {
            if let Some(end_q) = after_q.find('"') {
                let attr_val = after_q[..end_q].to_string();
                ordered_attrs.push((attr_key, attr_val));
                rest = &after_q[end_q + 1..];
            } else {
                break;
            }
        } else {
            break;
        }
    }

    let upsert_attr = |attrs: &mut Vec<(String, String)>, k: &str, v: &str| {
        let escaped_v = html_forge::escape_html_attr(v);
        if let Some(existing) = attrs.iter_mut().find(|(ek, _)| ek.eq_ignore_ascii_case(k)) {
            existing.1 = escaped_v;
        } else {
            attrs.push((k.to_string(), escaped_v));
        }
    };

    if !ordered_attrs
        .iter()
        .any(|(ek, _)| ek.eq_ignore_ascii_case("data-ff-id"))
    {
        upsert_attr(&mut ordered_attrs, "data-ff-id", element_ff_id);
    }
    for (k, v) in extra_attrs {
        upsert_attr(&mut ordered_attrs, k, v);
    }

    let mut rebuilt = String::with_capacity(sanitized_base.len() + 96);
    rebuilt.push_str(&sanitized_base[..open_start]);
    rebuilt.push('<');
    rebuilt.push_str(tag_name);
    for (k, v) in &ordered_attrs {
        rebuilt.push(' ');
        rebuilt.push_str(k);
        rebuilt.push_str("=\"");
        rebuilt.push_str(v);
        rebuilt.push('"');
    }
    rebuilt.push('>');
    rebuilt.push_str(&sanitized_base[open_end + 1..]);

    sanitize_bounded_variation_patch_html(&rebuilt).unwrap_or_default()
}

fn apply_non_destructive_icon_svg(
    component_outer_html: &str,
    element_ff_id: &str,
    svg_markup: &str,
) -> String {
    let Ok(clean_svg) = sanitize_bounded_variation_patch_html(svg_markup) else {
        return String::new();
    };
    let trimmed = component_outer_html.trim();
    if trimmed.is_empty() {
        return clean_svg;
    }
    let Ok(sanitized_base) = sanitize_fragment_with_profile(trimmed, SanitizeProfile::AppPreview)
    else {
        return clean_svg;
    };
    let lower = sanitized_base.to_ascii_lowercase();
    if lower.starts_with("<svg") {
        let with_ff = apply_non_destructive_root_attrs(&clean_svg, element_ff_id, &[]);
        return if with_ff.is_empty() {
            clean_svg
        } else {
            with_ff
        };
    }
    if let (Some(svg_start), Some(svg_end_rel)) = (lower.find("<svg"), lower.find("</svg>")) {
        let svg_end = svg_end_rel + "</svg>".len();
        if svg_start < svg_end && svg_end <= sanitized_base.len() {
            let replaced = format!(
                "{}{}{}",
                &sanitized_base[..svg_start],
                clean_svg,
                &sanitized_base[svg_end..]
            );
            return sanitize_bounded_variation_patch_html(&replaced).unwrap_or(clean_svg);
        }
    }
    if let Some(gt_pos) = sanitized_base.find('>') {
        let injected = format!(
            "{}{}{}",
            &sanitized_base[..=gt_pos],
            clean_svg,
            &sanitized_base[gt_pos + 1..]
        );
        return sanitize_bounded_variation_patch_html(&injected).unwrap_or(clean_svg);
    }
    clean_svg
}

fn parse_motion_attr_pair(raw: &str) -> (&str, String) {
    let trimmed = raw.trim();
    if let Some((k, v)) = trimmed.split_once('=') {
        let key = k.trim();
        let val = v.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
        if key.starts_with("data-cowok-") && !val.is_empty() {
            return (key, val);
        }
    }
    ("data-cowok-motion", "reveal-up".to_string())
}

fn score_fx_item_for_intent(fx: &html_forge::FxCatalogItem, intent_lower: &str) -> i32 {
    if intent_lower.is_empty() {
        return 0;
    }
    let mut score = 0i32;
    let haystack = format!(
        "{} {} {} {} {}",
        fx.id,
        fx.fx_channel,
        fx.prompt_term,
        fx.sub_group.as_deref().unwrap_or(""),
        fx.title_key
    )
    .to_ascii_lowercase();
    for word in intent_lower
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .filter(|w| w.len() >= 3)
    {
        if haystack.contains(word) {
            score += 4;
        }
    }
    if (intent_lower.contains("tactile")
        || intent_lower.contains("press")
        || intent_lower.contains("click"))
        && (fx.fx_channel == "hover"
            || fx
                .motion_attr
                .as_deref()
                .is_some_and(|m| m.contains("data-cowok-micro"))
            || fx.id.contains("press")
            || fx.id.contains("magnetic"))
    {
        score += 6;
    }
    if (intent_lower.contains("glow")
        || intent_lower.contains("beam")
        || intent_lower.contains("border"))
        && fx.fx_channel == "border_glow"
    {
        score += 6;
    }
    if (intent_lower.contains("3d")
        || intent_lower.contains("tilt")
        || intent_lower.contains("ambient"))
        && (fx.fx_channel == "ambient_particles_3d" || fx.id.contains("tilt"))
    {
        score += 6;
    }
    if (intent_lower.contains("subtle")
        || intent_lower.contains("calm")
        || intent_lower.contains("fade"))
        && fx.fx_channel == "entrance"
    {
        score += 5;
    }
    score
}

fn format_intent_suffix(intent: &str) -> String {
    let trimmed = intent.trim();
    if trimmed.is_empty() {
        String::new()
    } else {
        let short: String = trimmed.chars().take(72).collect();
        format!(" Tailored for intent: \"{short}\".")
    }
}

/// Validates external/LLM JSON candidates for `POST /api/v1/variations/component`.
/// Rejects malformed JSON, hallucinated/mismatched `elementFfId`, or oversized/unsafe `patchHtml`,
/// enabling deterministic offline fallback without ever mutating DOM unsafely.
pub fn parse_and_validate_variation_candidates(
    raw_json: &str,
    expected_ff_id: &str,
) -> Result<Vec<ComponentVariationOption>, String> {
    let parsed: ComponentVariationsData =
        serde_json::from_str(raw_json).map_err(|e| format!("Malformed JSON: {e}"))?;
    if parsed.element_ff_id.trim() != expected_ff_id.trim() {
        return Err(format!(
            "Hallucinated elementFfId '{}' does not match requested '{}'",
            parsed.element_ff_id, expected_ff_id
        ));
    }
    if parsed.variants.len() != 3 {
        return Err(format!(
            "Expected exactly 3 A/B/C variants, got {}",
            parsed.variants.len()
        ));
    }
    let expected_keys = ["A", "B", "C"];
    let mut sanitized_out = Vec::with_capacity(3);
    for (idx, mut v) in parsed.variants.into_iter().enumerate() {
        v.key = expected_keys[idx].to_string();
        v.patch_html = sanitize_bounded_variation_patch_html(&v.patch_html)?;
        sanitized_out.push(v);
    }
    Ok(sanitized_out)
}

/// Builds 3 deterministic, mXSS-sanitized `<= 2KB` A/B/C offline component presets from
/// `html_forge::fx_catalog_manifest` (used under `COWOK_AIRGAPPED=1`, `local_only`, `429`/timeout,
/// or invalid LLM output).
pub fn build_deterministic_offline_component_variations(
    element_ff_id: &str,
    archetype: &str,
    mode: ComponentVariationMode,
    surface: Option<&str>,
) -> ComponentVariationsData {
    build_component_variations_with_context(element_ff_id, archetype, "", "", mode, surface, true)
}

/// Deterministic local variation engine for Story 17.2 `POST /api/v1/variations/component`.
///
/// Behavior:
/// - Always runs locally with zero unguarded external LLM calls and bounded `<= 2KB` mXSS-sanitized
///   fragment patches (`sanitize_fragment_with_profile`), preserving `component_outer_html` structure
///   instead of emitting destructive empty `<div></div>` placeholders.
/// - Ranks/selects A/B/C presets using `mode`, `archetype`, `surface`, and `intent`.
/// - Sets `fallbackMode: None` when running normally as the deterministic local engine, and
///   `fallbackMode: Some("deterministic_offline_presets")` when `localOnly: true` or `COWOK_AIRGAPPED=1`.
pub fn build_component_variations_with_context(
    element_ff_id: &str,
    archetype: &str,
    component_outer_html: &str,
    intent: &str,
    mode: ComponentVariationMode,
    surface: Option<&str>,
    is_airgapped_fallback: bool,
) -> ComponentVariationsData {
    let intent_lower = intent.trim().to_ascii_lowercase();
    let intent_note = format_intent_suffix(intent);

    let variants = match mode {
        ComponentVariationMode::Fx => {
            let mut items = html_forge::filter_fx_catalog_manifest(surface, Some(archetype));
            if items.len() < 3 {
                items = html_forge::filter_fx_catalog_manifest(surface, None);
            }
            if !intent_lower.is_empty() {
                items.sort_by(|a, b| {
                    score_fx_item_for_intent(b, &intent_lower)
                        .cmp(&score_fx_item_for_intent(a, &intent_lower))
                });
            }
            let picks: Vec<_> = items.into_iter().take(3).collect();
            let labels = [
                "A · Tinh tế (Subtle)",
                "B · Nổi bật (Crisp)",
                "C · Tương tác (Kinetic)",
            ];
            ["A", "B", "C"]
                .iter()
                .enumerate()
                .map(|(i, key)| {
                    let fx = picks.get(i);
                    let id = fx.map(|f| f.id.as_str()).unwrap_or("reveal-up");
                    let ch = fx.map(|f| f.fx_channel.as_str()).unwrap_or("entrance");
                    let term = fx.map(|f| f.prompt_term.as_str()).unwrap_or("smooth reveal");
                    let raw_attr = fx
                        .and_then(|f| f.motion_attr.as_deref())
                        .unwrap_or("data-cowok-motion=\"reveal-up\"");
                    let (attr_name, attr_val) = parse_motion_attr_pair(raw_attr);
                    let css_vars = fx.map(|f| f.css_vars.clone()).unwrap_or_default();
                    let patch_html = apply_non_destructive_root_attrs(
                        component_outer_html,
                        element_ff_id,
                        &[(attr_name, attr_val.as_str())],
                    );
                    ComponentVariationOption {
                        key: (*key).to_string(),
                        label: labels[i].to_string(),
                        rationale: format!(
                            "Applies deterministic '{id}' ({ch}) preset with prefers-reduced-motion safety.{intent_note}"
                        ),
                        fx_channels: vec![ch.to_string()],
                        patch_css_vars: css_vars,
                        patch_html,
                        prompt_term: term.to_string(),
                    }
                })
                .collect()
        }
        ComponentVariationMode::Icon => {
            let mut specs = vec![
                (
                    "Spark Monoline",
                    "Clean 1.85px 4-point spark glyph matching Cowok BrandIcon stroke grammar.",
                    "spark monoline icon",
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8Z\"/></svg>",
                ),
                (
                    "Orbit Node",
                    "Minimal geometric ring-and-dot node icon for system/AI indicators.",
                    "orbit node icon",
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"7\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/></svg>",
                ),
                (
                    "Pulse Signal",
                    "Crisp directional pulse line icon for analytics and telemetry blocks.",
                    "pulse signal icon",
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 12h4l2.5-6 4 12 2.5-6H21\"/></svg>",
                ),
            ];
            if intent_lower.contains("pulse")
                || intent_lower.contains("signal")
                || intent_lower.contains("analytics")
                || intent_lower.contains("telemetry")
            {
                specs.rotate_left(2);
            } else if intent_lower.contains("orbit")
                || intent_lower.contains("node")
                || intent_lower.contains("ai")
                || intent_lower.contains("system")
            {
                specs.rotate_left(1);
            }
            let keys = ["A", "B", "C"];
            specs
                .into_iter()
                .enumerate()
                .map(|(i, (name, rationale, term, svg))| {
                    let key = keys[i];
                    let patch_html =
                        apply_non_destructive_icon_svg(component_outer_html, element_ff_id, svg);
                    ComponentVariationOption {
                        key: key.to_string(),
                        label: format!("{key} · {name}"),
                        rationale: format!("{rationale}{intent_note}"),
                        fx_channels: vec!["data_interactive".to_string()],
                        patch_css_vars: BTreeMap::from([(
                            "--cowok-icon-stroke".to_string(),
                            "1.85px".to_string(),
                        )]),
                        patch_html,
                        prompt_term: term.to_string(),
                    }
                })
                .collect()
        }
        ComponentVariationMode::Chart => {
            let mut specs = vec![
                (
                    "Clean Bar Comparison",
                    "High-contrast categorical bar layout with tabular-nums labels.",
                    "clean bar chart",
                    "bar",
                ),
                (
                    "Proportional Donut (100%)",
                    "Largest-remainder 100.0% donut breakdown highlighting lead share.",
                    "proportional donut chart",
                    "donut",
                ),
                (
                    "Trend Area Line",
                    "Smooth area trend curve suited for time-series KPI progression.",
                    "trend area chart",
                    "area",
                ),
            ];
            if intent_lower.contains("donut")
                || intent_lower.contains("pie")
                || intent_lower.contains("share")
                || intent_lower.contains("percent")
            {
                specs.rotate_left(1);
            } else if intent_lower.contains("trend")
                || intent_lower.contains("area")
                || intent_lower.contains("line")
                || intent_lower.contains("time")
            {
                specs.rotate_left(2);
            }
            let keys = ["A", "B", "C"];
            specs
                .into_iter()
                .enumerate()
                .map(|(i, (name, rationale, term, kind))| {
                    let key = keys[i];
                    let patch_html = apply_non_destructive_root_attrs(
                        component_outer_html,
                        element_ff_id,
                        &[
                            ("data-cowok-chart-kind", kind),
                            ("data-cowok-micro", "odometer-roll"),
                        ],
                    );
                    ComponentVariationOption {
                        key: key.to_string(),
                        label: format!("{key} · {name}"),
                        rationale: format!("{rationale}{intent_note}"),
                        fx_channels: vec!["data_interactive".to_string()],
                        patch_css_vars: BTreeMap::from([(
                            "--cowok-chart-kind".to_string(),
                            kind.to_string(),
                        )]),
                        patch_html,
                        prompt_term: term.to_string(),
                    }
                })
                .collect()
        }
        ComponentVariationMode::Layout => {
            let is_slide = surface
                .map(|s| s.eq_ignore_ascii_case("slide-deck") || s.eq_ignore_ascii_case("deck"))
                .unwrap_or(false);
            let third_flow = if is_slide {
                "carousel-x"
            } else {
                "sticky-stack-y"
            };
            let mut specs = vec![
                (
                    "Balanced 3-Column Grid",
                    "Auto-collapses cleanly to 1 column at 390px mobile viewport.",
                    "3 column responsive grid",
                    "grid",
                    "repeat(3, minmax(0, 1fr))",
                ),
                (
                    "Horizontal Rolling Carousel",
                    "Scroll-snap horizontal strip preserving card proportions.",
                    "horizontal rolling carousel",
                    "carousel-x",
                    "auto",
                ),
                (
                    if is_slide {
                        "Editorial 2-Column Split"
                    } else {
                        "Vertical Sticky Stack"
                    },
                    "Surface-safe progressive disclosure cadence.",
                    "progressive card stack",
                    third_flow,
                    "repeat(2, minmax(0, 1fr))",
                ),
            ];
            if intent_lower.contains("carousel")
                || intent_lower.contains("horizontal")
                || intent_lower.contains("scroll")
            {
                specs.rotate_left(1);
            } else if intent_lower.contains("stack")
                || intent_lower.contains("vertical")
                || intent_lower.contains("split")
            {
                specs.rotate_left(2);
            }
            let keys = ["A", "B", "C"];
            specs
                .into_iter()
                .enumerate()
                .map(|(i, (name, rationale, term, flow, cols))| {
                    let key = keys[i];
                    let patch_html = apply_non_destructive_root_attrs(
                        component_outer_html,
                        element_ff_id,
                        &[("data-cowok-flow", flow)],
                    );
                    ComponentVariationOption {
                        key: key.to_string(),
                        label: format!("{key} · {name}"),
                        rationale: format!("{rationale}{intent_note}"),
                        fx_channels: vec!["entrance".to_string()],
                        patch_css_vars: BTreeMap::from([(
                            "--cowok-grid-cols".to_string(),
                            cols.to_string(),
                        )]),
                        patch_html,
                        prompt_term: term.to_string(),
                    }
                })
                .collect()
        }
    };

    ComponentVariationsData {
        element_ff_id: element_ff_id.to_string(),
        fallback_mode: if is_airgapped_fallback {
            Some("deterministic_offline_presets".to_string())
        } else {
            None
        },
        variants,
    }
}

/// `POST /api/v1/variations/component` — Story 17.2 Quick Variations (A/B/C) for a single component.
pub async fn handle_component_variations(
    State(state): State<DaemonAppState>,
    headers: HeaderMap,
    flow_principal: Option<Extension<FlowPrincipal>>,
    legacy_ingress: Option<Extension<VerifiedLegacyIngress>>,
    body: Bytes,
) -> Response {
    let request_id = extract_request_id(&headers);
    let (principal, _superadmin) =
        match extract_principal_strict(&headers, flow_principal, legacy_ingress, &request_id) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    if let Err(resp) = require_editor_role(&principal) {
        return resp;
    }
    if body.len() > MAX_VARIATION_BODY_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "Quick variations request body exceeds 64KB limit",
            None,
            None,
            request_id,
        );
    }
    let req: ComponentVariationsRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return json_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "INVALID_REQUEST",
                format!("Invalid component variations payload: {e}"),
                None,
                None,
                request_id,
            );
        }
    };
    if !html_forge::is_valid_ff_id(&req.element_ff_id) {
        return json_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_FF_ID",
            "elementFfId failed strict format validation",
            Some("elementFfId"),
            None,
            request_id,
        );
    }
    if req.component_outer_html.len() > MAX_VARIATION_OUTER_HTML_BYTES {
        return json_err(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            format!(
                "componentOuterHtml {} bytes exceeds {} byte limit",
                req.component_outer_html.len(),
                MAX_VARIATION_OUTER_HTML_BYTES
            ),
            Some("componentOuterHtml"),
            None,
            request_id,
        );
    }

    // Verify strict tenant project ownership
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
    let owner_tenant: Option<String> = conn
        .query_row(
            "SELECT tenant_id FROM projects WHERE id = ?1 AND trash_deleted_at IS NULL",
            params![req.project_id.trim()],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    match owner_tenant {
        None => {
            return json_err(
                StatusCode::NOT_FOUND,
                "PROJECT_NOT_FOUND",
                "Project not found",
                Some("projectId"),
                None,
                request_id,
            );
        }
        Some(t) if t.trim() != principal.tenant_id.trim() => {
            return json_err(
                StatusCode::FORBIDDEN,
                "PROJECT_TENANT_MISMATCH",
                "Cross-tenant project access forbidden",
                Some("projectId"),
                None,
                request_id,
            );
        }
        _ => {}
    }

    let airgapped = req.local_only
        || std::env::var("COWOK_AIRGAPPED")
            .ok()
            .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);

    // Deterministic local variation engine (bounded <= 8s budget, <= 2KB mXSS-sanitized fragment patches).
    // Sets `fallbackMode: None` under normal operation and `Some("deterministic_offline_presets")`
    // when explicitly air-gapped (`COWOK_AIRGAPPED=1` or `localOnly: true`).
    let _timeout_budget = Duration::from_secs(QUICK_VARIATIONS_TIMEOUT_SECS);
    let data = build_component_variations_with_context(
        &req.element_ff_id,
        &req.component_archetype,
        &req.component_outer_html,
        &req.intent,
        req.mode,
        req.surface.as_deref(),
        airgapped,
    );

    json_ok(data, request_id)
}

/// Mountable sub-router exposing Story 10.3 Anti-Slop Design Tournament, `/crystallize`,
/// `advisor` 6-Step Loop, and Story 17.2 `POST /api/v1/variations/component` Quick Variations routes.
pub fn design_tournament_router() -> Router<DaemonAppState> {
    Router::new()
        .route("/api/v1/tournament/start", post(handle_start_tournament))
        .route(
            "/api/v1/tournament/select",
            post(handle_select_tournament_variant),
        )
        .route("/api/v1/tournament/runs", get(handle_list_tournament_runs))
        .route(
            "/api/v1/tournament/runs/:run_id",
            get(handle_get_tournament_run_detail),
        )
        .route("/api/v1/crystallize", post(handle_crystallize))
        .route("/api/v1/advisor/evolve", post(handle_advisor_evolve))
        .route(
            "/api/v1/variations/component",
            post(handle_component_variations),
        )
}

/// Alias matching sibling `build_*_router()` naming convention in `legacy_router.rs`.
pub fn build_design_tournament_router() -> Router<DaemonAppState> {
    design_tournament_router()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn genui_baseline_normalizes_wide_svg_text_and_overflow_x_masking() {
        let raw = r#"<!DOCTYPE html><html><head><title>Test</title><style>
body { overflow-x: hidden; background: #fff; }
.svg-lbl { font-size: 11px; }
</style></head><body>
<svg viewBox="0 0 640 280"><text x="20" y="40" font-size="11">Input</text><text x="200" y="40" class="svg-lbl">Verify</text></svg>
</body></html>"#;
        let enhanced = inject_genui_print_and_responsive_baseline(raw);
        let guard = validate_and_sanitize_genui_fragment(&enhanced, true, true);
        assert!(
            guard.passed,
            "Normalized GenUI HTML must pass 390px SVG legibility & overflow guard: {:?}",
            guard.violations
        );
    }

    #[test]
    fn extract_attr_value_ci_respects_attribute_boundaries_and_quotes() {
        let tag_only_data = r#"<svg data-viewbox="0 0 1200 600">"#;
        assert_eq!(extract_attr_value_ci(tag_only_data, "viewbox"), None);

        let tag_both = r#"<svg data-viewbox="0 0 1200 600" viewBox="0 0 390 200">"#;
        assert_eq!(
            extract_attr_value_ci(tag_both, "viewbox").as_deref(),
            Some("0 0 390 200")
        );

        let tag_quoted_decoy = r#"<text title='class="wrong"' data-class="nope" class="lbl">"#;
        assert_eq!(
            extract_attr_value_ci(tag_quoted_decoy, "class").as_deref(),
            Some("lbl")
        );
    }

    #[test]
    fn repair_style_blocks_skips_comments_strings_and_enforces_selector_boundaries() {
        let mut selectors = std::collections::BTreeSet::new();
        selectors.insert(".lbl".to_string());
        let css = r#"
/* } fake comment brace */
.badge::after { content: "/* { } */"; font-size: 9px; }
.lbl-hint { font-size: 9px; }
.lbl { font-size: 9px; }
"#;
        let repaired = repair_style_blocks_for_genui_guard(css, 16, &selectors);
        assert!(
            repaired.contains(".lbl-hint { font-size: 9px; }"),
            ".lbl-hint must NOT be rewritten by .lbl selector match: {repaired}"
        );
        assert!(
            repaired.contains(".lbl { font-size: 16px; }"),
            ".lbl must be clamped to 16px: {repaired}"
        );
        assert!(
            repaired.contains(r#".badge::after { content: "/* { } */"; font-size: 9px; }"#),
            "string literals containing braces must remain intact: {repaired}"
        );
    }

    #[test]
    fn quick_variations_offline_presets_enforce_2kb_mxss_and_hallucinated_ff_id_guard() {
        for mode in [
            ComponentVariationMode::Fx,
            ComponentVariationMode::Icon,
            ComponentVariationMode::Chart,
            ComponentVariationMode::Layout,
        ] {
            let out = build_deterministic_offline_component_variations(
                "ff-hero-cta",
                "button",
                mode,
                Some("fe-app"),
            );
            assert_eq!(out.element_ff_id, "ff-hero-cta");
            assert_eq!(
                out.fallback_mode.as_deref(),
                Some("deterministic_offline_presets")
            );
            assert_eq!(out.variants.len(), 3);
            for v in &out.variants {
                assert!(v.patch_html.len() <= MAX_VARIATION_PATCH_HTML_BYTES);
                assert!(!v.patch_html.to_ascii_lowercase().contains("<script"));
            }
        }

        let bad_id_json = r#"{"elementFfId":"ff-hallucinated","variants":[]}"#;
        assert!(parse_and_validate_variation_candidates(bad_id_json, "ff-hero-cta").is_err());

        let xss_json = r#"{"elementFfId":"ff-hero-cta","variants":[
            {"key":"A","label":"A","rationale":"x","fxChannels":[],"patchCssVars":{},"patchHtml":"<script>alert(1)</script>","promptTerm":"a"},
            {"key":"B","label":"B","rationale":"x","fxChannels":[],"patchCssVars":{},"patchHtml":"<div>ok</div>","promptTerm":"b"},
            {"key":"C","label":"C","rationale":"x","fxChannels":[],"patchCssVars":{},"patchHtml":"<div>ok</div>","promptTerm":"c"}
        ]}"#;
        assert!(parse_and_validate_variation_candidates(xss_json, "ff-hero-cta").is_err());
    }

    #[test]
    fn sanitize_llm_tournament_html_preserves_valid_inline_css_without_strip_all_degradation() {
        let raw_mixed = r#"<!DOCTYPE html><html><body>
            <div data-ff-id="grid-wrap" style="display:grid; grid-template-columns:1fr 1fr; border:1px solid #cbd5e1; bad-prop:url(https://evil.test/x)">
                <button data-ff-id="cta-btn" style="white-space:nowrap; flex-shrink:0; min-width:120px; color:#0f172a; font-family:&quot;Inter&quot;, sans-serif; z-index:99">Approve</button>
            </div>
        </body></html>"#;
        let clean = sanitize_llm_tournament_html(raw_mixed)
            .expect("valid inline declarations must be preserved instead of wiped via StripAll");
        assert!(clean.contains("display: grid"), "got: {clean}");
        assert!(
            clean.contains("grid-template-columns: 1fr 1fr"),
            "got: {clean}"
        );
        assert!(clean.contains("white-space: nowrap"), "got: {clean}");
        assert!(clean.contains("flex-shrink: 0"), "got: {clean}");
        assert!(clean.contains("min-width: 120px"), "got: {clean}");
        assert!(clean.contains("color: #0f172a"), "got: {clean}");
        assert!(!clean.contains("evil.test"), "got: {clean}");
        assert!(!clean.contains("z-index"), "got: {clean}");

        let bad_style_block = r#"<!DOCTYPE html><html><head><style>.card { background: url(https://evil.test/bg.png); }</style></head><body><div data-ff-id="c" style="display:flex">Hi</div></body></html>"#;
        assert!(
            matches!(
                sanitize_llm_tournament_html(bad_style_block),
                Err(HtmlForgeError::CssTokenBlocked(_))
            ),
            "unsafe <style> block must fail closed without stripping inline styles"
        );

        let explicit_stripped = normalize_untrusted_llm_html(
            r#"<div style="display:grid">Hi</div>"#,
            InlineStyleMode::StripAll,
        );
        assert!(
            !explicit_stripped.contains("style="),
            "got: {explicit_stripped}"
        );
    }

    #[test]
    fn axis_prompt_omits_forced_dashboard_and_blue_on_editorial_website() {
        let editorial_brief = "Design an editorial showcase website for a Swiss architecture studio with warm stone typography";
        for axis in DesignAxis::ALL {
            let prompt = build_axis_llm_prompt_with_anchor(editorial_brief, axis, "", None, None);
            assert!(
                !prompt.contains("#0057FF"),
                "editorial website prompt for {:?} must not force #0057FF: {prompt}",
                axis
            );
            assert!(
                !prompt.contains("data table with 5+ rows"),
                "editorial website prompt for {:?} must not force data table with 5+ rows",
                axis
            );
            assert!(
                !prompt.contains("4+ KPI metrics"),
                "editorial website prompt for {:?} must not force 4+ KPI metrics",
                axis
            );
        }

        let repair = build_qc_repair_prompt(
            editorial_brief,
            DesignAxis::InformationDensity,
            "<html></html>",
            &["WCAG AA fail".to_string()],
        );
        assert!(
            !repair.contains("#0057FF") && !repair.contains("#E89A35"),
            "qc repair prompt for editorial website must not force #0057FF or #E89A35"
        );
    }

    #[test]
    fn axis_prompt_retains_dashboard_mandates_for_saas_dashboard_brief() {
        let dashboard_brief = "Build a FinTech operations analytics dashboard with approval ledger";
        let prompt = build_axis_llm_prompt_with_anchor(
            dashboard_brief,
            DesignAxis::InformationDensity,
            "",
            None,
            None,
        );
        assert!(
            prompt.contains("4+ KPI metrics, interactive filter tabs + data table with 5+ rows"),
            "dashboard brief should keep dashboard craft mandates"
        );
    }
}
