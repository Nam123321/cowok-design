// @story 08.4
// @implements AC-01, AC-02, AC-03, AC-04, AC-05
use std::collections::BTreeSet;
use std::convert::Infallible;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::{
    extract::{Extension, Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Json,
};
use chrono::Utc;
use futures_util::stream::Stream;
use plugin_host::{
    ensure_safe_dir_no_symlink, is_valid_lowercase_git_sha40, load_verified_staged_bundle_from_dir,
    manifest_to_skill_plugin, map_storage_constraint_error,
    mount_canonical_or_default_design_craft_plugin, scan_skill_markdown_safety,
    validate_safe_segment, ActorKind as DomainActorKind, CapabilityContext, CapabilityEnforcer,
    CardDecisionAction, CardStatus, ConsumedNonceRecord, DomainStorageAction,
    EffectivePluginPolicy, HumanSessionAuthority, KnowledgeCard, LearnCardCategory, LearnError,
    LearnPipeline, LicenseTier, ManagedPlugin, MintTokenInput, PerRunStager, PluginLifecycleError,
    PluginState, ProposeCardInput, SkillManifest, SkillRegistry, SkillRepackager,
    StorageConstraintError, StorageConstraintTarget, TriangleLinter, VideoIntakeProcessor,
    WorkspaceRole, MAX_LEARN_PROMPT_TOKENS,
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spec_registry::plugin_store::{
    clear_auth_required_schedules_for_tenant, commit_learn_card_decision_with_evidence,
    find_plugin_for_tenant, get_cron_schedule_scoped, get_plugin_scoped, insert_learn_card_tx,
    insert_plugin_if_absent, list_consumed_nonces_scoped, list_learn_cards_scoped,
    list_plugins_for_tenant, update_plugin_cas, upsert_cron_schedule, upsert_plugin_record,
    verify_project_scope, AuditReceiptInput, CasFailure, ConsumedNonceRow, KnowledgeCardRow,
    PluginCronScheduleRow, SkillPluginRow,
};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

use crate::daemon_auth::{
    require_human_workbench_actor, FlowPrincipal, HttpActorKind, VerifiedActorContext,
};
use crate::routes::execution_coordinator_sql::{err_resp, run_blocking_resp};
use crate::routes::legacy_workbench_v6::validate_ssrf_safe_url;
use crate::routes::plugins_cron::{
    read_clean_regular_utf8_nofollow, run_plugin_sync_cycle, snapshot_from_plugin_row,
    validate_cron_expression, write_staged_source_bytes, ScopedTempDir,
};
use crate::routes::skills_catalog::invalidate_catalog_cache_for_tenant;
use crate::routes::{DaemonAppState, HttpErrorBody};
use crate::vault::VaultStore;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPluginsQuery {
    pub enabled: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
pub struct PluginSummaryDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub plugin_slug: String,
    pub version: String,
    pub lifecycle_state: String,
    pub enabled: bool,
    pub source_type: String,
    pub source_repo_url: String,
    pub upstream_repo_url: Option<String>,
    pub upstream_commit_sha: Option<String>,
    pub cron_schedule: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: u64,
    pub breaking_change_isolated: bool,
    pub staging_version: Option<String>,
    pub staging_diff_reasons: Vec<String>,
    pub quarantined: bool,
    pub quarantine_reason: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "Record<string, unknown>"))]
    pub manifest_json: serde_json::Value,
    pub updated_at: String,
}

fn row_to_summary_dto(row: SkillPluginRow) -> PluginSummaryDto {
    let parsed_manifest = serde_json::from_str::<serde_json::Value>(&row.manifest_json)
        .unwrap_or_else(|_| serde_json::json!({}));
    let diff_reasons = row
        .staging_diff_reasons_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
        .unwrap_or_default();
    let enabled = row.lifecycle_state.eq_ignore_ascii_case("ACTIVE");
    let updated_at = chrono::DateTime::from_timestamp_millis(row.updated_at)
        .map(|d| d.to_rfc3339())
        .unwrap_or_default();
    PluginSummaryDto {
        id: row.id,
        tenant_id: row.tenant_id,
        project_id: row.project_id,
        plugin_slug: row.plugin_slug,
        version: row.version,
        lifecycle_state: row.lifecycle_state,
        enabled,
        source_type: row.source_type,
        source_repo_url: row.source_repo_url,
        upstream_repo_url: row.upstream_repo_url,
        upstream_commit_sha: row.upstream_commit_sha,
        cron_schedule: row.cron_schedule,
        revision: row.revision,
        breaking_change_isolated: row.breaking_change_isolated,
        staging_version: row.staging_version,
        staging_diff_reasons: diff_reasons,
        quarantined: row.quarantined,
        quarantine_reason: row.quarantine_reason,
        manifest_json: parsed_manifest,
        updated_at,
    }
}

fn corr_id(headers: &HeaderMap) -> String {
    headers
        .get("x-correlation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

fn map_harness_to_resp(err: domain::HarnessError) -> Response {
    match err {
        domain::HarnessError::ProjectNotFound { project_id } => err_resp(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            format!("Project {project_id} not found for tenant"),
        ),
        domain::HarnessError::SqliteBusy { details } => {
            err_resp(StatusCode::SERVICE_UNAVAILABLE, "SQLITE_BUSY", details)
        }
        domain::HarnessError::BoundaryViolation { reason } => {
            err_resp(StatusCode::CONFLICT, "BOUNDARY_VIOLATION", reason)
        }
        domain::HarnessError::PathTraversalDenied { path } => {
            err_resp(StatusCode::BAD_REQUEST, "PATH_TRAVERSAL_DENIED", path)
        }
        domain::HarnessError::ValidationFailed { reason }
            if reason.starts_with("UNIQUE_CONSTRAINT") =>
        {
            let target_kind = if reason.contains("knowledge_cards") {
                StorageConstraintTarget::KnowledgeCardContentHash
            } else if reason.contains("skill_plugins") {
                StorageConstraintTarget::PluginActiveSlug
            } else if reason.contains("plugin_cron_schedules") {
                StorageConstraintTarget::CronScheduleLease
            } else {
                StorageConstraintTarget::Other("sqlite_unique".to_string())
            };
            let action = map_storage_constraint_error(&StorageConstraintError {
                code: "SQLITE_CONSTRAINT_UNIQUE".to_string(),
                target_kind,
                detail: reason.clone(),
            });
            match action {
                DomainStorageAction::IdempotentDuplicate { error } => {
                    err_resp(StatusCode::CONFLICT, "DUPLICATE_KNOWLEDGE_CARD", error)
                }
                DomainStorageAction::ConflictRetryable { error, .. } => {
                    err_resp(StatusCode::CONFLICT, "ACTIVE_PLUGIN_CONFLICT", error)
                }
                _ => err_resp(StatusCode::CONFLICT, "UNIQUE_CONSTRAINT", reason),
            }
        }
        domain::HarnessError::ValidationFailed { reason }
            if reason.starts_with("REFERENTIAL_INTEGRITY") =>
        {
            err_resp(StatusCode::NOT_FOUND, "REFERENTIAL_INTEGRITY", reason)
        }
        domain::HarnessError::ValidationFailed { reason }
            if reason.starts_with("LEARN_SCOPE_CAPACITY_EXCEEDED") =>
        {
            err_resp(
                StatusCode::CONFLICT,
                "LEARN_SCOPE_CAPACITY_EXCEEDED",
                reason,
            )
        }
        other => err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            other.to_string(),
        ),
    }
}

fn map_cas_failure(f: CasFailure, entity: &str) -> Response {
    match f {
        CasFailure::NotFound => err_resp(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            format!("{entity} not found for tenant/project"),
        ),
        CasFailure::RevisionConflict { current_revision } => (
            StatusCode::CONFLICT,
            Json(HttpErrorBody {
                code: "CAS_REVISION_MISMATCH".to_string(),
                kind: Some("CAS_REVISION_MISMATCH".to_string()),
                message: format!(
                    "Revision conflict on {entity}: current_revision is {current_revision}"
                ),
                details: serde_json::json!({ "currentRevision": current_revision }),
                request_id: Uuid::new_v4().to_string(),
            }),
        )
            .into_response(),
    }
}

fn map_lifecycle_err(err: PluginLifecycleError) -> Response {
    match err {
        PluginLifecycleError::RevisionConflict { expected, actual } => (
            StatusCode::CONFLICT,
            Json(HttpErrorBody {
                code: "CAS_REVISION_MISMATCH".to_string(),
                kind: Some("CAS_REVISION_MISMATCH".to_string()),
                message: format!("Expected revision {expected}, got {actual}"),
                details: serde_json::json!({ "expected": expected, "currentRevision": actual }),
                request_id: Uuid::new_v4().to_string(),
            }),
        )
            .into_response(),
        PluginLifecycleError::QuarantinedReactivationForbidden { reason } => {
            err_resp(StatusCode::FORBIDDEN, "PLUGIN_QUARANTINED", reason)
        }
        other => err_resp(
            StatusCode::BAD_REQUEST,
            "LIFECYCLE_ERROR",
            other.to_string(),
        ),
    }
}

fn to_domain_actor_kind(kind: HttpActorKind) -> DomainActorKind {
    match kind {
        HttpActorKind::HumanWorkbenchSession => DomainActorKind::HumanWorkbenchSession,
        HttpActorKind::AgentHmac => DomainActorKind::AgentHmac,
        HttpActorKind::McpClient => DomainActorKind::McpClient,
        HttpActorKind::SuperadminCli => DomainActorKind::SuperadminCli,
    }
}

fn actor_kind_label(kind: HttpActorKind) -> &'static str {
    match kind {
        HttpActorKind::HumanWorkbenchSession => "HUMAN_WORKBENCH_SESSION",
        HttpActorKind::AgentHmac => "AGENT_HMAC",
        HttpActorKind::McpClient => "MCP_CLIENT",
        HttpActorKind::SuperadminCli => "SUPERADMIN_CLI",
    }
}

fn parse_card_category(raw: &str) -> Result<LearnCardCategory, Response> {
    LearnCardCategory::parse_compat(raw)
        .map_err(|msg| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", msg))
}

fn xml_escape_attr(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn card_category_str(cat: LearnCardCategory) -> &'static str {
    match cat {
        LearnCardCategory::Rule => "RULE",
        LearnCardCategory::AntiPattern => "ANTI_PATTERN",
        LearnCardCategory::Pattern => "PATTERN",
        LearnCardCategory::Lesson => "LESSON",
        LearnCardCategory::Flow => "FLOW",
    }
}

fn card_status_str(status: CardStatus) -> &'static str {
    match status {
        CardStatus::Proposed => "PROPOSED",
        CardStatus::Accepted => "ACCEPTED",
        CardStatus::Rejected => "REJECTED",
    }
}

fn row_to_domain_card(row: &KnowledgeCardRow) -> Result<KnowledgeCard, Response> {
    let category = parse_card_category(&row.category)?;
    let status = match row.status.trim().to_ascii_uppercase().as_str() {
        "PROPOSED" => CardStatus::Proposed,
        "ACCEPTED" => CardStatus::Accepted,
        "REJECTED" => CardStatus::Rejected,
        other => {
            return Err(err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_ERROR",
                format!("Invalid persisted card status '{other}'"),
            ))
        }
    };
    Ok(KnowledgeCard {
        id: row.id.clone(),
        tenant_id: row.tenant_id.clone(),
        project_id: row.project_id.clone(),
        idempotency_key: row.idempotency_key.clone(),
        category,
        title: row.title.clone(),
        content: row.content.clone(),
        content_sha256: row.content_sha256.clone(),
        source_evidence: row.source_evidence.clone(),
        status,
        revision: row.revision,
        reviewed_by: row.reviewed_by.clone(),
        decision_reason: row.decision_reason.clone(),
        created_at: row.created_at,
        accepted_at: row.accepted_at,
    })
}

fn build_learn_authorities(
    vault: &VaultStore,
) -> Result<(HumanSessionAuthority, Vec<HumanSessionAuthority>), Response> {
    let ring = vault.ensure_or_load_learn_signing_ring().map_err(|e| {
        err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "VAULT_ERROR",
            format!("Failed to load LEARN HMAC ring from Vault 0o600: {e}"),
        )
    })?;
    let active = HumanSessionAuthority::from_key_with_kid(&ring.active_kid, ring.active_key)
        .map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "AUTH_ERROR",
                e.to_string(),
            )
        })?;
    let mut retired = Vec::with_capacity(ring.retired.len());
    for (kid, key) in &ring.retired {
        if let Ok(auth) = HumanSessionAuthority::from_key_with_kid(kid, *key) {
            retired.push(auth);
        }
    }
    Ok((active, retired))
}

fn build_hydrated_pipeline(
    pool: &spec_registry::SqlitePool,
    workspace_root: &Path,
    tenant_id: &str,
    project_id: &str,
    now_s: i64,
) -> Result<(LearnPipeline, HumanSessionAuthority), Response> {
    let vault = VaultStore::from_workspace_root(workspace_root);
    let (active_auth, retired_auths) = build_learn_authorities(&vault)?;
    let (card_rows, nonce_rows) = {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let cards =
            list_learn_cards_scoped(&conn, tenant_id, project_id).map_err(map_harness_to_resp)?;
        let nonces = list_consumed_nonces_scoped(&conn, tenant_id, project_id, now_s)
            .map_err(map_harness_to_resp)?;
        (cards, nonces)
    };
    let domain_cards: Vec<KnowledgeCard> = card_rows
        .iter()
        .map(row_to_domain_card)
        .collect::<Result<Vec<_>, _>>()?;
    let domain_nonces: Vec<ConsumedNonceRecord> = nonce_rows
        .into_iter()
        .map(|n| ConsumedNonceRecord {
            tenant_id: n.tenant_id,
            project_id: n.project_id,
            nonce: n.nonce,
            expires_at_s: n.expires_at_s,
        })
        .collect();
    let mut pipeline =
        LearnPipeline::from_persisted_state(&active_auth, domain_cards, domain_nonces, now_s)
            .map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "LEARN_ERROR",
                    e.to_string(),
                )
            })?;
    for r in &retired_auths {
        pipeline.register_authority(r);
    }
    Ok((pipeline, active_auth))
}

fn ensure_writable_actor(actor: &VerifiedActorContext) -> Result<(), Response> {
    match actor.kind {
        HttpActorKind::HumanWorkbenchSession | HttpActorKind::SuperadminCli => Ok(()),
        HttpActorKind::AgentHmac | HttpActorKind::McpClient => Err(err_resp(
            StatusCode::FORBIDDEN,
            "HUMAN_APPROVAL_REQUIRED",
            "Plugin install requires HumanWorkbenchSession or SuperadminCli",
        )),
    }
}

pub async fn handle_list_plugins(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Query(query): Query<ListPluginsQuery>,
) -> Result<Json<Vec<PluginSummaryDto>>, Response> {
    let pool = state.registry.pool().clone();
    let only_enabled = query.enabled.as_deref() == Some("true");
    let pid_opt = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let tenant_id = principal.tenant_id;

    let rows = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let items = list_plugins_for_tenant(&conn, &tenant_id, pid_opt.as_deref())
            .map_err(map_harness_to_resp)?;
        let mut dtos: Vec<PluginSummaryDto> = items.into_iter().map(row_to_summary_dto).collect();
        if only_enabled {
            dtos.retain(|d| d.enabled);
        }
        Ok(dtos)
    })
    .await?;

    Ok(Json(rows))
}

pub(crate) fn resolve_builtin_skills_repo_root(ws_root: &Path) -> PathBuf {
    let has_skills = |base: &Path| {
        base.join("packages")
            .join("design-craft")
            .join("skills")
            .is_dir()
    };
    if has_skills(ws_root) {
        return ws_root.to_path_buf();
    }
    if let Ok(env_root) = std::env::var("COWOK_REPO_ROOT") {
        let pb = PathBuf::from(env_root);
        if has_skills(&pb) {
            return pb;
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if has_skills(&cwd) {
            return cwd;
        }
    }
    if let Some(root) = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
    {
        if has_skills(root) {
            return root.to_path_buf();
        }
    }
    ws_root.to_path_buf()
}

fn builtin_registry_from_workspace(ws_root: &Path) -> SkillRegistry {
    let resolved = resolve_builtin_skills_repo_root(ws_root);
    let canonical = resolved
        .join("packages")
        .join("design-craft")
        .join("skills");
    SkillRegistry::with_directory(canonical)
}

fn effective_builtin_project_id(project_id: &str) -> &str {
    let trimmed = project_id.trim();
    if trimmed.is_empty() {
        "global"
    } else {
        trimmed
    }
}

fn builtin_scoped_plugin_id(tenant_id: &str, project_id: &str, slug: &str) -> String {
    let eff_pid = effective_builtin_project_id(project_id);
    let mut hasher = Sha256::new();
    hasher.update(tenant_id.as_bytes());
    hasher.update([0u8]);
    hasher.update(eff_pid.as_bytes());
    let hex = format!("{:x}", hasher.finalize());
    let prefix_hash = &hex[..12];
    let full = format!("builtin-{prefix_hash}-{slug}");
    if full.len() <= 64 {
        full
    } else {
        let mut slug_hash = Sha256::new();
        slug_hash.update(slug.as_bytes());
        let sh = format!("{:x}", slug_hash.finalize());
        format!("builtin-{prefix_hash}-{}-{}", &slug[..36], &sh[..6])
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BuiltinUpstreamMeta {
    pub version: Option<String>,
    pub description: Option<String>,
    pub upstream_repo_url: Option<String>,
    pub upstream_commit_sha: Option<String>,
    pub cron_schedule: Option<String>,
}

pub(crate) fn load_builtin_upstream_meta(
    ws_root: &Path,
    slug: &str,
) -> Option<BuiltinUpstreamMeta> {
    if validate_safe_segment("slug", slug).is_err() {
        return None;
    }
    let resolved = resolve_builtin_skills_repo_root(ws_root);
    let path = resolved
        .join("packages")
        .join("design-craft")
        .join("skills")
        .join(slug)
        .join("upstream.json");
    let Ok(meta) = std::fs::symlink_metadata(&path) else {
        return None;
    };
    if !meta.file_type().is_file() || meta.len() > 16_384 {
        return None;
    }
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<BuiltinUpstreamMeta>(&raw) {
            return Some(parsed);
        }
    }
    None
}

fn list_bundled_upstream_skills(ws_root: &Path) -> Vec<(String, BuiltinUpstreamMeta)> {
    let resolved = resolve_builtin_skills_repo_root(ws_root);
    let dir = resolved
        .join("packages")
        .join("design-craft")
        .join("skills");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let slug = entry.file_name().to_string_lossy().to_string();
        if validate_safe_segment("slug", &slug).is_err() {
            continue;
        }
        let skill_md = entry.path().join("SKILL.md");
        if std::fs::symlink_metadata(&skill_md)
            .map(|m| m.file_type().is_file())
            .unwrap_or(false)
        {
            if let Some(meta) = load_builtin_upstream_meta(&resolved, &slug) {
                out.push((slug, meta));
            }
        }
    }
    out
}

pub(crate) fn seed_builtin_upstream_cron_schedules(
    pool: &spec_registry::SqlitePool,
    ws_root: &Path,
) {
    let Ok(conn) = pool.connection() else {
        eprintln!("[plugins] warning: failed to acquire SQLite connection while seeding builtin upstream cron schedules");
        return;
    };
    let mut tenant_ids = BTreeSet::new();
    tenant_ids.insert("default".to_string());
    if let Ok(mut stmt) = conn.prepare(
        "SELECT DISTINCT tenant_id FROM projects WHERE trash_deleted_at IS NULL AND TRIM(tenant_id) != ''",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for tid in rows.flatten() {
                let trimmed = tid.trim();
                if !trimmed.is_empty() {
                    tenant_ids.insert(trimmed.to_string());
                }
            }
        }
    }
    let project_id = "global";
    let bundled = list_bundled_upstream_skills(ws_root);
    for tenant_id in tenant_ids {
        for (slug, up) in &bundled {
            let (Some(repo_url), Some(cron_expr)) =
                (up.upstream_repo_url.as_deref(), up.cron_schedule.as_deref())
            else {
                continue;
            };
            if validate_ssrf_safe_url(repo_url, false).is_err()
                || validate_cron_expression(cron_expr).is_err()
            {
                continue;
            }
            let scoped_id = builtin_scoped_plugin_id(&tenant_id, project_id, slug);
            if get_cron_schedule_scoped(&conn, &tenant_id, project_id, &scoped_id)
                .ok()
                .flatten()
                .is_some()
            {
                continue;
            }
            let version = up.version.clone().unwrap_or_else(|| "1.0.0".to_string());
            let description = up.description.clone().unwrap_or_default();
            let manifest_json = serde_json::json!({
                "name": slug,
                "version": version,
                "description": description,
                "entry_point": "SKILL.md",
                "risk_tier": 1,
                "tags": ["upstream-verbatim", "dashboard-design"]
            })
            .to_string();
            let row = SkillPluginRow {
                id: scoped_id.clone(),
                tenant_id: tenant_id.clone(),
                project_id: project_id.to_string(),
                plugin_slug: slug.clone(),
                version,
                lifecycle_state: "ACTIVE".to_string(),
                source_type: "github".to_string(),
                source_repo_url: repo_url.to_string(),
                upstream_repo_url: Some(repo_url.to_string()),
                upstream_commit_sha: up.upstream_commit_sha.clone(),
                cron_schedule: Some(cron_expr.to_string()),
                skill_md_path: "SKILL.md".to_string(),
                plugin_json_path: "upstream.json".to_string(),
                manifest_json,
                last_synced_at: None,
                revision: 1,
                staging_version: None,
                staging_manifest_json: None,
                staging_diff_reasons_json: None,
                staging_bundle_dir: None,
                staging_package_sha256: None,
                breaking_change_isolated: false,
                quarantined: false,
                quarantine_reason: None,
                updated_at: Utc::now().timestamp_millis(),
            };
            match insert_plugin_if_absent(pool, &row, None) {
                Ok(_) => {
                    if let Err(err) = upsert_cron_schedule(
                        pool, &tenant_id, project_id, &scoped_id, cron_expr, repo_url, None,
                    ) {
                        eprintln!(
                            "[plugins] warning: failed to upsert builtin upstream cron schedule for tenant='{}' slug='{}': {}",
                            tenant_id, slug, err
                        );
                    }
                }
                Err(err) => {
                    eprintln!(
                        "[plugins] warning: failed to seed builtin upstream plugin for tenant='{}' slug='{}': {}",
                        tenant_id, slug, err
                    );
                }
            }
        }
    }
}

fn builtin_manifest_to_summary_dto(
    ws_root: &Path,
    tenant_id: &str,
    project_id: &str,
    manifest: &SkillManifest,
) -> PluginSummaryDto {
    let eff_pid = effective_builtin_project_id(project_id);
    let upstream = load_builtin_upstream_meta(ws_root, &manifest.name);
    PluginSummaryDto {
        id: builtin_scoped_plugin_id(tenant_id, eff_pid, &manifest.name),
        tenant_id: tenant_id.to_string(),
        project_id: eff_pid.to_string(),
        plugin_slug: manifest.name.clone(),
        version: upstream
            .as_ref()
            .and_then(|u| u.version.clone())
            .unwrap_or_else(|| manifest.version.clone()),
        lifecycle_state: "ACTIVE".to_string(),
        enabled: true,
        source_type: "builtin".to_string(),
        source_repo_url: format!("builtin://packages/design-craft/skills/{}", manifest.name),
        upstream_repo_url: upstream.as_ref().and_then(|u| u.upstream_repo_url.clone()),
        upstream_commit_sha: upstream
            .as_ref()
            .and_then(|u| u.upstream_commit_sha.clone()),
        cron_schedule: upstream.as_ref().and_then(|u| u.cron_schedule.clone()),
        revision: 1,
        breaking_change_isolated: false,
        staging_version: None,
        staging_diff_reasons: Vec::new(),
        quarantined: false,
        quarantine_reason: None,
        manifest_json: serde_json::to_value(manifest).unwrap_or_else(|_| serde_json::json!({})),
        updated_at: "1970-01-01T00:00:00+00:00".to_string(),
    }
}

/// Strictly read-only merged registry: combines `packages/design-craft/skills` defaults with scoped SQLite overrides.
pub async fn handle_get_plugin_registry(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Query(query): Query<ListPluginsQuery>,
) -> Result<Json<Vec<PluginSummaryDto>>, Response> {
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let only_enabled = query.enabled.as_deref() == Some("true");
    let pid_opt = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let tenant_id = principal.tenant_id;

    let rows = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        if let Some(ref pid) = pid_opt {
            ensure_project_owned_by_tenant(&conn, &tenant_id, pid)?;
        }
        let db_rows = list_plugins_for_tenant(&conn, &tenant_id, pid_opt.as_deref())
            .map_err(map_harness_to_resp)?;
        let mut overridden_slugs = BTreeSet::new();
        let mut dtos: Vec<PluginSummaryDto> = db_rows
            .into_iter()
            .map(|r| {
                overridden_slugs.insert(r.plugin_slug.clone());
                row_to_summary_dto(r)
            })
            .collect();

        let builtin_reg = builtin_registry_from_workspace(&ws_root);
        let scope_pid = pid_opt.as_deref().unwrap_or("global");
        for manifest in builtin_reg.list() {
            if !overridden_slugs.contains(&manifest.name) {
                overridden_slugs.insert(manifest.name.clone());
                dtos.push(builtin_manifest_to_summary_dto(
                    &ws_root, &tenant_id, scope_pid, manifest,
                ));
            }
        }
        // Surface canonical/default mounted `design-craft` plugin cleanly when present on disk
        if let Ok(mounted) = mount_canonical_or_default_design_craft_plugin(&ws_root) {
            if !overridden_slugs.contains(&mounted.manifest.name) {
                overridden_slugs.insert(mounted.manifest.name.clone());
                let eff_pid = effective_builtin_project_id(scope_pid);
                dtos.push(PluginSummaryDto {
                    id: builtin_scoped_plugin_id(&tenant_id, eff_pid, &mounted.manifest.name),
                    tenant_id: tenant_id.clone(),
                    project_id: eff_pid.to_string(),
                    plugin_slug: mounted.manifest.name.clone(),
                    version: mounted.manifest.version.clone(),
                    lifecycle_state: "ACTIVE".to_string(),
                    enabled: mounted.default_enabled,
                    source_type: "builtin".to_string(),
                    source_repo_url: "builtin://packages/design-craft".to_string(),
                    upstream_repo_url: None,
                    upstream_commit_sha: Some(mounted.bundle_fingerprint_sha256.clone()),
                    cron_schedule: None,
                    revision: 1,
                    breaking_change_isolated: false,
                    staging_version: None,
                    staging_diff_reasons: Vec::new(),
                    quarantined: false,
                    quarantine_reason: None,
                    manifest_json: serde_json::to_value(&mounted.manifest)
                        .unwrap_or_else(|_| serde_json::json!({})),
                    updated_at: "1970-01-01T00:00:00+00:00".to_string(),
                });
            }
        }
        for (slug, up) in list_bundled_upstream_skills(&ws_root) {
            if !overridden_slugs.contains(&slug) {
                let eff_pid = effective_builtin_project_id(scope_pid);
                let version = up.version.clone().unwrap_or_else(|| "1.0.0".to_string());
                let description = up.description.clone().unwrap_or_default();
                let repo_url = up
                    .upstream_repo_url
                    .clone()
                    .unwrap_or_else(|| format!("builtin://packages/design-craft/skills/{slug}"));
                dtos.push(PluginSummaryDto {
                    id: builtin_scoped_plugin_id(&tenant_id, eff_pid, &slug),
                    tenant_id: tenant_id.clone(),
                    project_id: eff_pid.to_string(),
                    plugin_slug: slug.clone(),
                    version: version.clone(),
                    lifecycle_state: "ACTIVE".to_string(),
                    enabled: true,
                    source_type: "github".to_string(),
                    source_repo_url: repo_url,
                    upstream_repo_url: up.upstream_repo_url,
                    upstream_commit_sha: up.upstream_commit_sha,
                    cron_schedule: up.cron_schedule,
                    revision: 1,
                    breaking_change_isolated: false,
                    staging_version: None,
                    staging_diff_reasons: Vec::new(),
                    quarantined: false,
                    quarantine_reason: None,
                    manifest_json: serde_json::json!({
                        "name": slug,
                        "version": version,
                        "description": description,
                        "entry_point": "SKILL.md",
                        "risk_tier": 1,
                        "tags": ["upstream-verbatim"]
                    }),
                    updated_at: "1970-01-01T00:00:00+00:00".to_string(),
                });
            }
        }
        if only_enabled {
            dtos.retain(|d| d.enabled);
        }
        dtos.sort_by(|a, b| {
            a.plugin_slug
                .cmp(&b.plugin_slug)
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(dtos)
    })
    .await?;

    Ok(Json(rows))
}

fn materialize_builtin_plugin_if_virtual(
    pool: &spec_registry::SqlitePool,
    tenant_id: &str,
    project_id: &str,
    plugin_id: &str,
    cid: &str,
    checker_id: &str,
) -> Result<Option<SkillPluginRow>, Response> {
    if !plugin_id.starts_with("builtin:") && !plugin_id.starts_with("builtin-") {
        return Ok(None);
    }
    let conn = pool
        .connection()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let resolved_project_id: String = if project_id.trim().is_empty() || project_id == "global" {
        conn.query_row(
            "SELECT id FROM projects WHERE tenant_id = ?1 AND trash_deleted_at IS NULL ORDER BY created_at ASC LIMIT 1",
            rusqlite::params![tenant_id],
            |r| r.get::<_, String>(0),
        )
        .map_err(|_| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Project not found in tenant scope"))?
    } else {
        ensure_project_owned_by_tenant(&conn, tenant_id, project_id)?;
        project_id.to_string()
    };

    let ws_root = pool.workspace_root();
    let explicit_slug = if let Some(slug) = plugin_id.strip_prefix("builtin:") {
        validate_safe_segment("plugin_slug", slug)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
        Some(slug)
    } else {
        validate_safe_segment("plugin_id", plugin_id)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
        None
    };
    let matches_virtual_slug = |candidate_slug: &str| -> bool {
        if let Some(target_slug) = explicit_slug {
            candidate_slug == target_slug
        } else {
            builtin_scoped_plugin_id(tenant_id, project_id, candidate_slug) == plugin_id
                || builtin_scoped_plugin_id(tenant_id, &resolved_project_id, candidate_slug)
                    == plugin_id
                || builtin_scoped_plugin_id(tenant_id, "global", candidate_slug) == plugin_id
        }
    };

    enum VirtualBuiltinSource {
        BuiltinSkill(SkillManifest),
        DesignCraft(Box<plugin_host::DesignCraftDefaultMount>),
        BundledUpstream(String, BuiltinUpstreamMeta),
    }

    let builtin_reg = builtin_registry_from_workspace(ws_root);
    let source = if let Some(found) = builtin_reg
        .list()
        .into_iter()
        .find(|m| matches_virtual_slug(&m.name))
        .cloned()
    {
        VirtualBuiltinSource::BuiltinSkill(found)
    } else if let Ok(mounted) = mount_canonical_or_default_design_craft_plugin(ws_root) {
        if matches_virtual_slug(&mounted.manifest.name) {
            VirtualBuiltinSource::DesignCraft(Box::new(mounted))
        } else if let Some((slug, up)) = list_bundled_upstream_skills(ws_root)
            .into_iter()
            .find(|(slug, _)| matches_virtual_slug(slug))
        {
            VirtualBuiltinSource::BundledUpstream(slug, up)
        } else {
            return Ok(None);
        }
    } else if let Some((slug, up)) = list_bundled_upstream_skills(ws_root)
        .into_iter()
        .find(|(slug, _)| matches_virtual_slug(slug))
    {
        VirtualBuiltinSource::BundledUpstream(slug, up)
    } else {
        return Ok(None);
    };

    let slug = match &source {
        VirtualBuiltinSource::BuiltinSkill(m) => m.name.clone(),
        VirtualBuiltinSource::DesignCraft(mounted) => mounted.manifest.name.clone(),
        VirtualBuiltinSource::BundledUpstream(slug, _) => slug.clone(),
    };
    let scoped_id = builtin_scoped_plugin_id(tenant_id, &resolved_project_id, &slug);

    if let Some(existing) = list_plugins_for_tenant(&conn, tenant_id, Some(&resolved_project_id))
        .map_err(map_harness_to_resp)?
        .into_iter()
        .find(|r| r.id == scoped_id || r.id == plugin_id || r.plugin_slug == slug)
    {
        return Ok(Some(existing));
    }

    let (
        version,
        source_type,
        source_repo_url,
        upstream_repo_url,
        upstream_commit_sha,
        cron_schedule,
        plugin_json_path,
        manifest_json,
    ) = match source {
        VirtualBuiltinSource::BuiltinSkill(manifest) => {
            let manifest_json = serde_json::to_string(&manifest).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SERDE_ERROR",
                    e.to_string(),
                )
            })?;
            let upstream = load_builtin_upstream_meta(ws_root, &slug);
            (
                upstream
                    .as_ref()
                    .and_then(|u| u.version.clone())
                    .unwrap_or_else(|| manifest.version.clone()),
                "builtin".to_string(),
                format!("builtin://packages/design-craft/skills/{slug}"),
                upstream.as_ref().and_then(|u| u.upstream_repo_url.clone()),
                upstream
                    .as_ref()
                    .and_then(|u| u.upstream_commit_sha.clone()),
                upstream.as_ref().and_then(|u| u.cron_schedule.clone()),
                if upstream.is_some() {
                    "upstream.json".to_string()
                } else {
                    "plugin.json".to_string()
                },
                manifest_json,
            )
        }
        VirtualBuiltinSource::DesignCraft(mounted) => {
            let manifest_json = serde_json::to_string(&mounted.manifest).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "SERDE_ERROR",
                    e.to_string(),
                )
            })?;
            (
                mounted.manifest.version.clone(),
                "builtin".to_string(),
                "builtin://packages/design-craft".to_string(),
                None,
                Some(mounted.bundle_fingerprint_sha256.clone()),
                None,
                "plugin.json".to_string(),
                manifest_json,
            )
        }
        VirtualBuiltinSource::BundledUpstream(up_slug, up) => {
            let version = up.version.clone().unwrap_or_else(|| "1.0.0".to_string());
            let description = up.description.clone().unwrap_or_default();
            let repo_url = up
                .upstream_repo_url
                .clone()
                .unwrap_or_else(|| format!("builtin://packages/design-craft/skills/{up_slug}"));
            let manifest_json = serde_json::json!({
                "name": up_slug,
                "version": version,
                "description": description,
                "entry_point": "SKILL.md",
                "risk_tier": 1,
                "tags": ["upstream-verbatim"]
            })
            .to_string();
            (
                version,
                "github".to_string(),
                repo_url,
                up.upstream_repo_url,
                up.upstream_commit_sha,
                up.cron_schedule,
                "upstream.json".to_string(),
                manifest_json,
            )
        }
    };

    let row = SkillPluginRow {
        id: scoped_id,
        tenant_id: tenant_id.to_string(),
        project_id: resolved_project_id.clone(),
        plugin_slug: slug.clone(),
        version,
        lifecycle_state: "ACTIVE".to_string(),
        source_type,
        source_repo_url,
        upstream_repo_url,
        upstream_commit_sha,
        cron_schedule,
        skill_md_path: "SKILL.md".to_string(),
        plugin_json_path,
        manifest_json,
        last_synced_at: None,
        revision: 1,
        staging_version: None,
        staging_manifest_json: None,
        staging_diff_reasons_json: None,
        staging_bundle_dir: None,
        staging_package_sha256: None,
        breaking_change_isolated: false,
        quarantined: false,
        quarantine_reason: None,
        updated_at: Utc::now().timestamp_millis(),
    };
    let audit = AuditReceiptInput {
        tenant_id,
        project_id: &resolved_project_id,
        correlation_id: cid,
        gate_name: "plugin_builtin_materialize",
        passed: true,
        checker_id,
        target_id: &row.id,
        action: "MATERIALIZE_BUILTIN",
        revision: 1,
        fencing_token: 0,
        reason_code: "OK",
    };
    let saved = insert_plugin_if_absent(pool, &row, Some(&audit)).map_err(map_harness_to_resp)?;
    Ok(Some(saved))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverOrInstallPluginRequest {
    pub project_id: String,
    pub plugin_slug: String,
    pub source_type: Option<String>,
    pub source_repo_url: String,
    #[serde(default, alias = "commitSha")]
    pub pinned_commit_sha: Option<String>,
    pub manifest: SkillManifest,
    pub skill_md: Option<String>,
}

fn ensure_editor_agent_or_human(
    principal: &FlowPrincipal,
    actor: &VerifiedActorContext,
) -> Result<(), Response> {
    if !matches!(
        principal.role.trim().to_ascii_lowercase().as_str(),
        "editor" | "admin" | "owner" | "design_lead" | "super_admin"
    ) {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "INSUFFICIENT_ROLE",
            "Read-only viewer role cannot mutate plugin registry",
        ));
    }
    if actor.kind == HttpActorKind::McpClient {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "MCP_WRITE_FORBIDDEN",
            "MCP client tokens cannot mutate plugin registry or trigger packaging",
        ));
    }
    Ok(())
}

pub async fn handle_discover_plugin(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    headers: HeaderMap,
    Json(req): Json<DiscoverOrInstallPluginRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    ensure_editor_agent_or_human(&principal, &actor)?;
    persist_discovered_or_installed(state, principal, actor, headers, req, false).await
}

pub async fn handle_install_plugin(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    headers: HeaderMap,
    Json(req): Json<DiscoverOrInstallPluginRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    ensure_writable_actor(&actor)?;
    persist_discovered_or_installed(state, principal, actor, headers, req, true).await
}

async fn persist_discovered_or_installed(
    state: DaemonAppState,
    principal: FlowPrincipal,
    actor: VerifiedActorContext,
    headers: HeaderMap,
    req: DiscoverOrInstallPluginRequest,
    promote_to_installed: bool,
) -> Result<Json<PluginSummaryDto>, Response> {
    let source_type = req
        .source_type
        .as_deref()
        .unwrap_or("local")
        .trim()
        .to_ascii_lowercase();
    if !matches!(
        source_type.as_str(),
        "builtin" | "local" | "github" | "upload"
    ) {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Invalid source_type",
        ));
    }
    validate_safe_segment("plugin_slug", &req.plugin_slug)
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
    let pinned_commit_sha = req
        .pinned_commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if source_type == "github" {
        let safe_url = validate_ssrf_safe_url(&req.source_repo_url, false)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "SSRF_BLOCKED", reason))?;
        if !safe_url.starts_with("https://") {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "SSRF_BLOCKED",
                "GitHub sourceRepoUrl must use https://",
            ));
        }
        if !pinned_commit_sha
            .as_deref()
            .is_some_and(is_valid_lowercase_git_sha40)
        {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_COMMIT_SHA",
                "GitHub plugins strictly require a lowercase 40-char hex pinnedCommitSha (^[0-9a-f]{40}$)",
            ));
        }
    } else if let Some(ref sha) = pinned_commit_sha {
        if !is_valid_lowercase_git_sha40(sha) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_COMMIT_SHA",
                "pinnedCommitSha must match lowercase 40-char hex ^[0-9a-f]{40}$",
            ));
        }
    }
    if let Some(ref md) = req.skill_md {
        let parsed = plugin_host::parse_and_validate_skill_frontmatter(md).map_err(|e| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "FRONTMATTER_INVALID",
                e.to_string(),
            )
        })?;
        let fm_caps: BTreeSet<&str> = parsed
            .capabilities_required
            .iter()
            .map(String::as_str)
            .collect();
        let man_caps: BTreeSet<&str> = req
            .manifest
            .capabilities_required
            .iter()
            .map(String::as_str)
            .collect();
        let fm_ep = parsed.entry_point.as_deref().unwrap_or("SKILL.md");
        if parsed.name != req.manifest.name.trim()
            || parsed.version.as_deref() != Some(req.manifest.version.trim())
            || parsed.description != req.manifest.description.trim()
            || parsed.risk_tier != Some(req.manifest.risk_tier)
            || fm_ep != req.manifest.entry_point.trim()
            || fm_caps != man_caps
        {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "MANIFEST_MISMATCH",
                "SKILL.md frontmatter must match manifest identity, version, description, risk_tier, entry_point, and capabilities_required",
            ));
        }
        scan_skill_markdown_safety("SKILL.md", md).map_err(|reason| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "SKILL_MD_SECURITY_REJECTED",
                reason.to_string(),
            )
        })?;
    }

    let skill_md_to_persist = req.skill_md.clone();
    let id = format!("plug-{}", Uuid::new_v4());
    let mut managed = ManagedPlugin::with_scope(
        &principal.tenant_id,
        &req.project_id,
        &id,
        &req.plugin_slug,
        req.manifest,
    )
    .map_err(map_lifecycle_err)?;
    if promote_to_installed {
        let rev = managed.revision();
        managed
            .transition_to_checked(PluginState::Validated, rev)
            .map_err(map_lifecycle_err)?;
        let rev2 = managed.revision();
        managed
            .transition_to_checked(PluginState::Installed, rev2)
            .map_err(map_lifecycle_err)?;
    }

    let _compat = managed.to_domain_plugin();
    let manifest_json = serde_json::to_string(managed.manifest()).map_err(|e| {
        err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SERDE_ERROR",
            e.to_string(),
        )
    })?;
    let row = SkillPluginRow {
        id: managed.id().to_string(),
        tenant_id: managed.tenant_id().to_string(),
        project_id: managed.project_id().to_string(),
        plugin_slug: managed.plugin_slug().to_string(),
        version: managed.version().to_string(),
        lifecycle_state: managed.state().as_wire_str().to_string(),
        source_type: source_type.clone(),
        upstream_repo_url: if source_type == "github" {
            Some(req.source_repo_url.clone())
        } else {
            None
        },
        source_repo_url: req.source_repo_url,
        upstream_commit_sha: pinned_commit_sha,
        cron_schedule: None,
        skill_md_path: "SKILL.md".to_string(),
        plugin_json_path: "plugin.json".to_string(),
        manifest_json,
        last_synced_at: None,
        revision: managed.revision(),
        staging_version: None,
        staging_manifest_json: None,
        staging_diff_reasons_json: None,
        staging_bundle_dir: None,
        staging_package_sha256: None,
        breaking_change_isolated: false,
        quarantined: false,
        quarantine_reason: None,
        updated_at: Utc::now().timestamp_millis(),
    };
    let pool = state.registry.pool().clone();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid_copy = row.project_id.clone();
    let saved = run_blocking_resp(move || {
        {
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            ensure_project_owned_by_tenant(&conn, &row.tenant_id, &row.project_id)?;
        }
        let audit = AuditReceiptInput {
            tenant_id: &row.tenant_id,
            project_id: &row.project_id,
            correlation_id: &cid,
            gate_name: if promote_to_installed {
                "plugin_install"
            } else {
                "plugin_discover"
            },
            passed: true,
            checker_id: actor_kind_label(actor.kind),
            target_id: &row.id,
            action: if promote_to_installed {
                "INSTALL"
            } else {
                "DISCOVER"
            },
            revision: row.revision,
            fencing_token: 0,
            reason_code: "OK",
        };
        let runtime_swap = if let Some(ref md) = skill_md_to_persist {
            validate_safe_segment("tenant_id", &row.tenant_id)
                .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
            validate_safe_segment("project_id", &row.project_id)
                .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
            validate_safe_segment("plugin_slug", &row.plugin_slug)
                .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
            let runtime_parent = pool
                .workspace_root()
                .join(".cowok-design")
                .join("repackaged-skills")
                .join(&row.tenant_id)
                .join(&row.project_id);
            let safe_parent = ensure_safe_dir_no_symlink(&runtime_parent).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "FS_WRITE_ERROR",
                    format!("Failed preparing plugin runtime parent directory: {e}"),
                )
            })?;
            let tmp_stage =
                ScopedTempDir::create_in(&safe_parent, ".tmp-discover").map_err(|e| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "FS_WRITE_ERROR",
                        format!("Failed creating staging directory: {e}"),
                    )
                })?;
            let candidate_dir = tmp_stage.path().join("bundle");
            std::fs::create_dir_all(&candidate_dir).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "FS_WRITE_ERROR",
                    format!("Failed creating temporary bundle directory: {e}"),
                )
            })?;
            std::fs::write(candidate_dir.join("SKILL.md"), md).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "FS_WRITE_ERROR",
                    format!("Failed writing SKILL.md: {e}"),
                )
            })?;
            std::fs::write(candidate_dir.join("plugin.json"), &row.manifest_json).map_err(|e| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "FS_WRITE_ERROR",
                    format!("Failed writing plugin.json: {e}"),
                )
            })?;
            let swap = StagedRuntimeSwap::swap_into(
                &safe_parent,
                &candidate_dir,
                &row.plugin_slug,
                tmp_stage,
            )
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "FS_WRITE_ERROR", e))?;
            Some(swap)
        } else {
            None
        };
        let saved = upsert_plugin_record(&pool, &row, Some(&audit)).map_err(map_harness_to_resp)?;
        if let Some(swap) = runtime_swap {
            swap.commit();
        }
        invalidate_catalog_cache_for_tenant(&saved.tenant_id);
        Ok(saved)
    })
    .await?;
    let _ = sse_tx.send(pid_copy);
    Ok(Json(row_to_summary_dto(saved)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionPluginRequest {
    pub project_id: String,
    pub target_state: String,
    pub expected_revision: u64,
    pub reason: Option<String>,
}

fn cleanup_staging_dir_if_owned(workspace_root: &Path, raw_dir: Option<&str>) {
    let Some(dir_str) = raw_dir.map(str::trim).filter(|s| !s.is_empty()) else {
        return;
    };
    let staging_root = workspace_root.join(".cowok-design").join("plugin-staging");
    let Ok(canon_root) = std::fs::canonicalize(&staging_root) else {
        return;
    };
    let Ok(canon_target) = std::fs::canonicalize(dir_str) else {
        return;
    };
    if canon_target.starts_with(&canon_root) && canon_target != canon_root {
        let _ = std::fs::remove_dir_all(&canon_target);
        let mut parent = canon_target.parent();
        while let Some(p) = parent {
            if p == canon_root || !p.starts_with(&canon_root) {
                break;
            }
            if std::fs::remove_dir(p).is_err() {
                break;
            }
            parent = p.parent();
        }
    }
}

struct StagedRuntimeSwap {
    final_dir: PathBuf,
    backup_dir: Option<PathBuf>,
    _repack_tmp: ScopedTempDir,
    committed: bool,
}

impl StagedRuntimeSwap {
    fn swap_into(
        safe_parent: &Path,
        candidate_dir: &Path,
        plugin_slug: &str,
        tmp_guard: ScopedTempDir,
    ) -> Result<Self, String> {
        let final_dir = safe_parent.join(plugin_slug);
        let backup_dir = safe_parent.join(format!(".bak-swap-{}", Uuid::new_v4().simple()));
        let had_existing = std::fs::symlink_metadata(&final_dir).is_ok();
        if had_existing {
            std::fs::rename(&final_dir, &backup_dir).map_err(|e| e.to_string())?;
        }
        if let Err(err) = std::fs::rename(candidate_dir, &final_dir) {
            if had_existing {
                let _ = std::fs::rename(&backup_dir, &final_dir);
            }
            return Err(format!("Failed moving bundle into runtime dir: {err}"));
        }
        Ok(Self {
            final_dir,
            backup_dir: had_existing.then_some(backup_dir),
            _repack_tmp: tmp_guard,
            committed: false,
        })
    }

    fn commit(mut self) {
        self.committed = true;
        if let Some(ref backup) = self.backup_dir {
            let _ = std::fs::remove_dir_all(backup);
        }
    }
}

impl Drop for StagedRuntimeSwap {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        if std::fs::symlink_metadata(&self.final_dir).is_ok() {
            let _ = std::fs::remove_dir_all(&self.final_dir);
        }
        if let Some(ref backup) = self.backup_dir {
            if std::fs::symlink_metadata(backup).is_ok() {
                let _ = std::fs::rename(backup, &self.final_dir);
            }
        }
    }
}

fn prepare_and_swap_runtime_bundle(
    workspace_root: &Path,
    tenant_id: &str,
    project_id: &str,
    plugin_slug: &str,
    staged_dir: &Path,
    expected_package_sha256: Option<&str>,
    upstream_repo_url: Option<&str>,
) -> Result<StagedRuntimeSwap, String> {
    validate_safe_segment("tenant_id", tenant_id)?;
    validate_safe_segment("project_id", project_id)?;
    validate_safe_segment("plugin_slug", plugin_slug)?;
    let bundle = load_verified_staged_bundle_from_dir(staged_dir, expected_package_sha256)?;
    let src_dir = ScopedTempDir::create("cowok-promote-src")?;
    for sc in &bundle.scripts {
        write_staged_source_bytes(
            src_dir.path(),
            &sc.rel_path,
            "scripts/",
            sc.content.as_bytes(),
        )?;
    }
    for rf in &bundle.references {
        write_staged_source_bytes(
            src_dir.path(),
            &rf.rel_path,
            "references/",
            rf.content.as_bytes(),
        )?;
    }
    for asset in &bundle.assets {
        write_staged_source_bytes(src_dir.path(), &asset.rel_path, "assets/", &asset.bytes)?;
    }
    let runtime_parent = workspace_root
        .join(".cowok-design")
        .join("repackaged-skills")
        .join(tenant_id)
        .join(project_id);
    let safe_parent = ensure_safe_dir_no_symlink(&runtime_parent).map_err(|e| e.to_string())?;
    let repack_tmp = ScopedTempDir::create_in(&safe_parent, ".tmp-promote")?;
    let receipt = SkillRepackager::repackage_directory_with_manifest(
        src_dir.path(),
        repack_tmp.path(),
        &bundle.manifest.name,
        bundle.manifest.clone(),
        Some(&bundle.skill_md),
        upstream_repo_url,
    )?;
    // Verify candidate bundle integrity before touching live runtime directory.
    SkillRepackager::verify_repackaged_bundle(&receipt.target_dir)?;

    let swap = StagedRuntimeSwap::swap_into(
        &safe_parent,
        Path::new(&receipt.target_dir),
        plugin_slug,
        repack_tmp,
    )?;
    // Verify final runtime path BEFORE commit; dropping `swap` rolls back automatically on failure.
    SkillRepackager::verify_repackaged_bundle(&swap.final_dir)?;
    Ok(swap)
}

pub async fn handle_transition_plugin(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<TransitionPluginRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    let target = PluginState::parse_compat(&req.target_state)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", e.to_string()))?;
    if target == PluginState::Active {
        require_human_workbench_actor(&actor)?;
    } else if target == PluginState::Validated {
        ensure_editor_agent_or_human(&principal, &actor)?;
    } else if matches!(
        target,
        PluginState::Installed | PluginState::Deprecated | PluginState::Archived
    ) {
        ensure_writable_actor(&actor)?;
    }
    let pool = state.registry.pool().clone();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid = req.project_id.clone();
    let actor_label = actor_kind_label(actor.kind);
    let updated = run_blocking_resp(move || {
        let current = if req.project_id.trim().is_empty() || req.project_id == "global" {
            None
        } else {
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            get_plugin_scoped(&conn, &principal.tenant_id, &req.project_id, &plugin_id)
                .map_err(map_harness_to_resp)?
        };
        let current = match current {
            Some(row) => row,
            None => materialize_builtin_plugin_if_virtual(
                &pool,
                &principal.tenant_id,
                &req.project_id,
                &plugin_id,
                &cid,
                actor_label,
            )?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?,
        };
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let mut managed = snapshot_from_plugin_row(&current)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "LIFECYCLE_ERROR", e))?;
        managed
            .transition_to_checked(target, req.expected_revision)
            .map_err(map_lifecycle_err)?;
        let mut next = current.clone();
        next.lifecycle_state = managed.state().as_wire_str().to_string();
        next.revision = managed.revision();
        next.breaking_change_isolated = managed.breaking_change_isolated();
        if !managed.breaking_change_isolated() {
            next.staging_version = None;
            next.staging_manifest_json = None;
            next.staging_diff_reasons_json = None;
            next.staging_bundle_dir = None;
            next.staging_package_sha256 = None;
        }
        next.updated_at = Utc::now().timestamp_millis();
        let audit = AuditReceiptInput {
            tenant_id: &next.tenant_id,
            project_id: &next.project_id,
            correlation_id: &cid,
            gate_name: "plugin_transition",
            passed: true,
            checker_id: actor_kind_label(actor.kind),
            target_id: &next.id,
            action: next.lifecycle_state.as_str(),
            revision: next.revision,
            fencing_token: 0,
            reason_code: req.reason.as_deref().unwrap_or("TRANSITION"),
        };
        let demoted_stage_dirs: Vec<Option<String>> = if target == PluginState::Active {
            spec_registry::plugin_store::list_plugins_for_tenant(
                &conn,
                &principal.tenant_id,
                Some(&next.project_id),
            )
            .map_err(map_harness_to_resp)?
            .into_iter()
            .filter(|r| {
                r.plugin_slug == next.plugin_slug
                    && r.id != next.id
                    && r.lifecycle_state == "ACTIVE"
            })
            .map(|r| r.staging_bundle_dir)
            .collect()
        } else {
            Vec::new()
        };
        let persisted = update_plugin_cas(&pool, req.expected_revision, &next, Some(&audit))
            .map_err(map_harness_to_resp)?
            .map_err(|f| map_cas_failure(f, "SkillPlugin"))?;
        for dir in demoted_stage_dirs {
            cleanup_staging_dir_if_owned(pool.workspace_root(), dir.as_deref());
        }
        if !managed.breaking_change_isolated() {
            cleanup_staging_dir_if_owned(
                pool.workspace_root(),
                current.staging_bundle_dir.as_deref(),
            );
        }
        invalidate_catalog_cache_for_tenant(&persisted.tenant_id);
        Ok(persisted)
    })
    .await?;
    let _ = sse_tx.send(pid);
    Ok(Json(row_to_summary_dto(updated)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuarantinePluginRequest {
    pub project_id: String,
    pub expected_revision: u64,
    pub reason: String,
}

pub async fn handle_quarantine_plugin(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<QuarantinePluginRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    require_human_workbench_actor(&actor)?;
    if req.reason.trim().len() < 4 {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Quarantine reason must be at least 4 characters",
        ));
    }
    let pool = state.registry.pool().clone();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid = req.project_id.clone();
    let actor_label = actor_kind_label(actor.kind);
    let updated = run_blocking_resp(move || {
        let current = if req.project_id.trim().is_empty() || req.project_id == "global" {
            None
        } else {
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            get_plugin_scoped(&conn, &principal.tenant_id, &req.project_id, &plugin_id)
                .map_err(map_harness_to_resp)?
        };
        let current = match current {
            Some(row) => row,
            None => materialize_builtin_plugin_if_virtual(
                &pool,
                &principal.tenant_id,
                &req.project_id,
                &plugin_id,
                &cid,
                actor_label,
            )?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?,
        };
        let mut managed = snapshot_from_plugin_row(&current)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "LIFECYCLE_ERROR", e))?;
        managed
            .quarantine(req.reason.trim(), req.expected_revision)
            .map_err(map_lifecycle_err)?;
        let mut next = current.clone();
        next.quarantined = managed.quarantined();
        next.quarantine_reason = managed.quarantine_reason().map(str::to_string);
        next.lifecycle_state = managed.state().as_wire_str().to_string();
        next.revision = managed.revision();
        next.breaking_change_isolated = false;
        next.staging_version = None;
        next.staging_manifest_json = None;
        next.staging_diff_reasons_json = None;
        next.staging_bundle_dir = None;
        next.staging_package_sha256 = None;
        next.updated_at = Utc::now().timestamp_millis();
        let audit = AuditReceiptInput {
            tenant_id: &next.tenant_id,
            project_id: &next.project_id,
            correlation_id: &cid,
            gate_name: "plugin_quarantine",
            passed: true,
            checker_id: &principal.user_id,
            target_id: &next.id,
            action: "QUARANTINE",
            revision: next.revision,
            fencing_token: 0,
            reason_code: req.reason.trim(),
        };
        let persisted = update_plugin_cas(&pool, req.expected_revision, &next, Some(&audit))
            .map_err(map_harness_to_resp)?
            .map_err(|f| map_cas_failure(f, "SkillPlugin"))?;
        cleanup_staging_dir_if_owned(pool.workspace_root(), current.staging_bundle_dir.as_deref());
        invalidate_catalog_cache_for_tenant(&persisted.tenant_id);
        Ok(persisted)
    })
    .await?;
    let _ = sse_tx.send(pid);
    Ok(Json(row_to_summary_dto(updated)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagingDecisionRequest {
    pub project_id: String,
    pub expected_revision: u64,
    pub reason: String,
}

pub async fn handle_promote_staging(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<StagingDecisionRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    require_human_workbench_actor(&actor)?;
    if req.reason.trim().len() < 4 {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Approval reason must be at least 4 characters",
        ));
    }
    let pool = state.registry.pool().clone();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid = req.project_id.clone();
    let updated = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let current = get_plugin_scoped(&conn, &principal.tenant_id, &req.project_id, &plugin_id)
            .map_err(map_harness_to_resp)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?;
        let mut managed = snapshot_from_plugin_row(&current)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "LIFECYCLE_ERROR", e))?;
        let staged_dir = current
            .staging_bundle_dir
            .as_deref()
            .map(PathBuf::from)
            .ok_or_else(|| {
                err_resp(
                    StatusCode::BAD_REQUEST,
                    "NO_STAGED_BUNDLE_DIR",
                    "Staged breaking-change bundle directory missing on disk",
                )
            })?;
        managed
            .promote_verified_staging_dir(
                &staged_dir,
                current.staging_package_sha256.as_deref(),
                req.expected_revision,
            )
            .map_err(map_lifecycle_err)?;
        let runtime_swap = prepare_and_swap_runtime_bundle(
            pool.workspace_root(),
            &current.tenant_id,
            &current.project_id,
            &current.plugin_slug,
            &staged_dir,
            current.staging_package_sha256.as_deref(),
            current.upstream_repo_url.as_deref(),
        )
        .map_err(|reason| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "PROMOTE_BUNDLE_FAILED",
                reason,
            )
        })?;
        let mut next = current.clone();
        next.version = managed.version().to_string();
        next.skill_md_path = "SKILL.md".to_string();
        next.manifest_json = serde_json::to_string(managed.manifest()).map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "SERDE_ERROR",
                e.to_string(),
            )
        })?;
        next.revision = managed.revision();
        next.breaking_change_isolated = false;
        next.staging_version = None;
        next.staging_manifest_json = None;
        next.staging_diff_reasons_json = None;
        next.staging_bundle_dir = None;
        next.staging_package_sha256 = None;
        next.updated_at = Utc::now().timestamp_millis();
        let audit = AuditReceiptInput {
            tenant_id: &next.tenant_id,
            project_id: &next.project_id,
            correlation_id: &cid,
            gate_name: "plugin_staging_promote",
            passed: true,
            checker_id: &principal.user_id,
            target_id: &next.id,
            action: "PROMOTE",
            revision: next.revision,
            fencing_token: 0,
            reason_code: req.reason.trim(),
        };
        let persisted = update_plugin_cas(&pool, req.expected_revision, &next, Some(&audit))
            .map_err(map_harness_to_resp)?
            .map_err(|f| map_cas_failure(f, "SkillPlugin"))?;
        runtime_swap.commit();
        if !managed.breaking_change_isolated() {
            cleanup_staging_dir_if_owned(
                pool.workspace_root(),
                current.staging_bundle_dir.as_deref(),
            );
        }
        invalidate_catalog_cache_for_tenant(&persisted.tenant_id);
        Ok(persisted)
    })
    .await?;
    let _ = sse_tx.send(pid);
    Ok(Json(row_to_summary_dto(updated)))
}

pub async fn handle_discard_staging(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<StagingDecisionRequest>,
) -> Result<Json<PluginSummaryDto>, Response> {
    require_human_workbench_actor(&actor)?;
    if req.reason.trim().len() < 4 {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Discard reason must be at least 4 characters",
        ));
    }
    let pool = state.registry.pool().clone();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid = req.project_id.clone();
    let updated = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let current = get_plugin_scoped(&conn, &principal.tenant_id, &req.project_id, &plugin_id)
            .map_err(map_harness_to_resp)?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?;
        let mut managed = snapshot_from_plugin_row(&current)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "LIFECYCLE_ERROR", e))?;
        managed
            .discard_staging(req.expected_revision)
            .map_err(map_lifecycle_err)?;
        let mut next = current.clone();
        next.revision = managed.revision();
        next.breaking_change_isolated = false;
        next.staging_version = None;
        next.staging_manifest_json = None;
        next.staging_diff_reasons_json = None;
        next.staging_bundle_dir = None;
        next.staging_package_sha256 = None;
        next.updated_at = Utc::now().timestamp_millis();
        let audit = AuditReceiptInput {
            tenant_id: &next.tenant_id,
            project_id: &next.project_id,
            correlation_id: &cid,
            gate_name: "plugin_staging_discard",
            passed: true,
            checker_id: &principal.user_id,
            target_id: &next.id,
            action: "DISCARD",
            revision: next.revision,
            fencing_token: 0,
            reason_code: req.reason.trim(),
        };
        let persisted = update_plugin_cas(&pool, req.expected_revision, &next, Some(&audit))
            .map_err(map_harness_to_resp)?
            .map_err(|f| map_cas_failure(f, "SkillPlugin"))?;
        if !managed.breaking_change_isolated() {
            cleanup_staging_dir_if_owned(
                pool.workspace_root(),
                current.staging_bundle_dir.as_deref(),
            );
        }
        invalidate_catalog_cache_for_tenant(&persisted.tenant_id);
        Ok(persisted)
    })
    .await?;
    let _ = sse_tx.send(pid);
    Ok(Json(row_to_summary_dto(updated)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepackageBundleRequest {
    pub project_id: String,
    pub source_dir: String,
    pub skill_name: String,
    pub description: String,
    #[serde(default)]
    pub capabilities_required: Vec<String>,
    pub upstream_url: Option<String>,
}

pub async fn handle_repackage_bundle(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    Json(req): Json<RepackageBundleRequest>,
) -> Result<Json<plugin_host::RepackageReceipt>, Response> {
    ensure_editor_agent_or_human(&principal, &actor)?;
    if let Some(ref url) = req.upstream_url {
        let safe_url = validate_ssrf_safe_url(url, false)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "SSRF_BLOCKED", reason))?;
        if !safe_url.starts_with("https://") {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "SSRF_BLOCKED",
                "upstreamUrl must use https://",
            ));
        }
    }
    validate_safe_segment("skill_name", &req.skill_name)
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let src_rel = req.source_dir.clone();
    let receipt = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        verify_project_scope(&conn, &principal.tenant_id, &req.project_id)
            .map_err(map_harness_to_resp)?;
        let canon_ws = std::fs::canonicalize(&ws_root)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "FS_ERROR", e.to_string()))?;
        let candidate_src = Path::new(&src_rel);
        if candidate_src.is_absolute() || src_rel.contains("..") {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "PATH_TRAVERSAL_DENIED",
                "sourceDir must be a relative path inside workspace",
            ));
        }
        let abs_src = std::fs::canonicalize(canon_ws.join(candidate_src))
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, "NOT_FOUND", e.to_string()))?;
        if !abs_src.starts_with(&canon_ws) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "PATH_TRAVERSAL_DENIED",
                "sourceDir escaped workspace root",
            ));
        }
        validate_safe_segment("tenant_id", &principal.tenant_id)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
        validate_safe_segment("project_id", &req.project_id)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
        let dest_root = canon_ws
            .join(".cowok-design")
            .join("repackaged-skills")
            .join(&principal.tenant_id)
            .join(&req.project_id);
        ensure_safe_dir_no_symlink(&dest_root)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "FS_ERROR", e.to_string()))?;
        SkillRepackager::repackage_directory(
            &abs_src,
            &dest_root,
            &req.skill_name,
            &req.description,
            req.capabilities_required,
            req.upstream_url.as_deref(),
        )
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "REPACKAGE_FAILED", reason))
    })
    .await?;
    Ok(Json(receipt))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryStubRequest {
    pub project_id: Option<String>,
    pub bundle_dir: String,
}

pub async fn handle_repackage_discovery_stub(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    Json(req): Json<DiscoveryStubRequest>,
) -> Result<Json<serde_json::Value>, Response> {
    ensure_editor_agent_or_human(&principal, &actor)?;
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let out = run_blocking_resp(move || {
        use std::io::Read;
        validate_safe_segment("tenant_id", &principal.tenant_id)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
        if let Some(ref pid) = req.project_id {
            validate_safe_segment("project_id", pid)
                .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            ensure_project_owned_by_tenant(&conn, &principal.tenant_id, pid)?;
        }
        let canon_ws = std::fs::canonicalize(&ws_root)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "FS_ERROR", e.to_string()))?;
        let rel = Path::new(&req.bundle_dir);
        if rel.is_absolute() || req.bundle_dir.contains("..") {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "PATH_TRAVERSAL_DENIED",
                "bundleDir must stay inside workspace",
            ));
        }
        let repackaged_scope = canon_ws
            .join(".cowok-design")
            .join("repackaged-skills")
            .join(&principal.tenant_id);
        let staging_scope = canon_ws
            .join(".cowok-design")
            .join("plugin-staging")
            .join(&principal.tenant_id);
        let candidate = canon_ws.join(rel);
        let mut cursor = canon_ws.clone();
        for comp in rel.components() {
            let std::path::Component::Normal(seg) = comp else {
                return Err(err_resp(
                    StatusCode::BAD_REQUEST,
                    "PATH_TRAVERSAL_DENIED",
                    "Invalid bundleDir path component",
                ));
            };
            cursor = cursor.join(seg);
            let meta = std::fs::symlink_metadata(&cursor)
                .map_err(|e| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", e.to_string()))?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(err_resp(
                    StatusCode::BAD_REQUEST,
                    "PATH_TRAVERSAL_DENIED",
                    "Symlink or non-directory component rejected in bundleDir",
                ));
            }
        }
        if let Some(ref pid) = req.project_id {
            let scoped_repackaged = repackaged_scope.join(pid);
            let scoped_staging = staging_scope.join(pid);
            if !candidate.starts_with(&scoped_repackaged) && !candidate.starts_with(&scoped_staging)
            {
                return Err(err_resp(
                    StatusCode::FORBIDDEN,
                    "CROSS_PROJECT_FORBIDDEN",
                    "bundleDir must reside under caller project's repackaged-skills or plugin-staging scope",
                ));
            }
        } else if !candidate.starts_with(&repackaged_scope) && !candidate.starts_with(&staging_scope) {
            return Err(err_resp(
                StatusCode::FORBIDDEN,
                "CROSS_TENANT_FORBIDDEN",
                "bundleDir must reside under caller tenant's repackaged-skills or plugin-staging scope",
            ));
        }
        let abs = candidate;
        let bundle = load_verified_staged_bundle_from_dir(&abs, None)
            .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "BUNDLE_INVALID", reason))?;
        let compat = manifest_to_skill_plugin(&bundle.manifest);
        let descriptor_path = abs.join("discovery-stub.json");
        let meta = std::fs::symlink_metadata(&descriptor_path)
            .map_err(|e| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", e.to_string()))?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "BUNDLE_INVALID",
                "discovery-stub.json must be a regular non-symlink file",
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.nlink() != 1 {
                return Err(err_resp(
                    StatusCode::BAD_REQUEST,
                    "BUNDLE_INVALID",
                    "discovery-stub.json hardlink rejected (nlink != 1)",
                ));
            }
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = opts
            .open(&descriptor_path)
            .map_err(|e| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", e.to_string()))?;
        let mut bytes = Vec::with_capacity(plugin_host::MAX_DISCOVERY_STUB_BYTES + 1);
        file.by_ref()
            .take((plugin_host::MAX_DISCOVERY_STUB_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, "FS_ERROR", e.to_string()))?;
        if bytes.len() > plugin_host::MAX_DISCOVERY_STUB_BYTES {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "STUB_OVERSIZED",
                "discovery-stub.json exceeds 1,536B limit",
            ));
        }
        let stub_json: serde_json::Value = serde_json::from_slice(&bytes)
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, "INVALID_JSON", e.to_string()))?;
        Ok(serde_json::json!({
            "discoveryStub": stub_json,
            "skillPlugin": compat,
        }))
    })
    .await?;
    Ok(Json(out))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoIntakeRequest {
    pub skill_name: String,
    pub storyboard_markdown: String,
    pub expected_duration_secs: Option<f64>,
}

pub async fn handle_repackage_video_intake(
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    Json(req): Json<VideoIntakeRequest>,
) -> Result<Json<plugin_host::VideoStoryboardReceipt>, Response> {
    ensure_editor_agent_or_human(&principal, &actor)?;
    if let Some(expected_max) = req.expected_duration_secs {
        if !expected_max.is_finite() || expected_max <= 0.0 {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "expectedDurationSecs must be a finite positive number",
            ));
        }
    }
    let receipt = VideoIntakeProcessor::parse_storyboard_text_strict(
        &req.skill_name,
        &req.storyboard_markdown,
    )
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, "VIDEO_INTAKE_ERROR", e.to_string()))?;
    if let Some(expected_max) = req.expected_duration_secs {
        if receipt.duration_s > expected_max {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "VIDEO_INTAKE_DURATION_EXCEEDED",
                format!(
                    "Parsed storyboard duration {:.2}s exceeds expected maximum {:.2}s",
                    receipt.duration_s, expected_max
                ),
            ));
        }
    }
    Ok(Json(receipt))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriangleLintRequest {
    pub content: String,
    #[serde(default)]
    pub auto_fix: bool,
}

pub async fn handle_triangle_lint(
    Json(req): Json<TriangleLintRequest>,
) -> Json<plugin_host::TriangleLintReport> {
    let report = if req.auto_fix {
        TriangleLinter::lint_and_fix(&req.content).1
    } else {
        TriangleLinter::lint(&req.content)
    };
    Json(report)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompilePromptBundleRequest {
    pub run_id: String,
    #[serde(default)]
    pub selected_skill_names: Vec<String>,
    pub max_learn_tokens: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
pub struct CompiledPromptSnapshotDto {
    pub run_id: String,
    pub staging_dir: String,
    pub stable_prompt_hash: String,
    pub learn_snapshot_sha256: String,
    pub learn_card_ids: Vec<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub learn_total_tokens: usize,
    pub fenced_prompt_xml: String,
}

pub fn ensure_project_owned_by_tenant(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    project_id: &str,
) -> Result<(), Response> {
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM projects WHERE id = ?1 AND tenant_id = ?2 AND trash_deleted_at IS NULL",
            rusqlite::params![project_id, tenant_id],
            |r| r.get(0),
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => err_resp(
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "Project not found in tenant scope",
            ),
            other => err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_ERROR",
                other.to_string(),
            ),
        })?;
    if exists.is_none() {
        return Err(err_resp(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "Project not found in tenant scope",
        ));
    }
    Ok(())
}

/// Deterministic skill catalog staging (`.cowok-design/.cowok-skills/<run_id>/`) and fenced LEARN prompt compiler (`<= 1,500` tokens).
pub fn compile_skill_prompt_bundle_sync(
    pool: &spec_registry::SqlitePool,
    tenant_id: &str,
    project_id: &str,
    req: &CompilePromptBundleRequest,
) -> Result<CompiledPromptSnapshotDto, Response> {
    let default_principal = FlowPrincipal {
        tenant_id: tenant_id.to_string(),
        user_id: "daemon-internal".to_string(),
        role: "editor".to_string(),
    };
    compile_skill_prompt_bundle_for_principal_sync(pool, &default_principal, false, project_id, req)
}

pub fn compile_skill_prompt_bundle_for_principal_sync(
    pool: &spec_registry::SqlitePool,
    principal: &FlowPrincipal,
    is_human_session: bool,
    project_id: &str,
    req: &CompilePromptBundleRequest,
) -> Result<CompiledPromptSnapshotDto, Response> {
    let tenant_id = principal.tenant_id.as_str();
    validate_safe_segment("run_id", &req.run_id)
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "VALIDATION_ERROR", reason))?;
    let (enforcer, cap_ctx) = {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        ensure_project_owned_by_tenant(&conn, tenant_id, project_id)?;
        let enforcer = CapabilityEnforcer::load_with_default_fallback(&conn, tenant_id, project_id)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let cap_ctx =
            build_server_capability_context(&conn, principal, project_id, is_human_session);
        (enforcer, cap_ctx)
    };
    let ws_root = pool.workspace_root().to_path_buf();
    let max_tokens = req
        .max_learn_tokens
        .unwrap_or(MAX_LEARN_PROMPT_TOKENS)
        .min(MAX_LEARN_PROMPT_TOKENS);
    let selected_set: BTreeSet<String> = req.selected_skill_names.iter().cloned().collect();
    for requested in &selected_set {
        let cap_slug = requested
            .trim()
            .strip_prefix("builtin:")
            .unwrap_or(requested.trim());
        if let Err(denied) = enforcer.authorize(&cap_ctx, cap_slug) {
            return Err(capability_forbidden_response(&denied));
        }
    }
    let now_s = Utc::now().timestamp();
    let (pipeline, _) = build_hydrated_pipeline(pool, &ws_root, tenant_id, project_id, now_s)?;
    let all_db_rows = {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        list_plugins_for_tenant(&conn, tenant_id, Some(project_id)).map_err(map_harness_to_resp)?
    };
    let mut overridden_slugs = BTreeSet::new();
    let mut seen_skill_names = BTreeSet::new();
    let mut staged_items: Vec<(SkillManifest, Option<String>)> = Vec::new();
    for r in all_db_rows {
        overridden_slugs.insert(r.plugin_slug.clone());
        let explicitly_requested = !selected_set.is_empty()
            && (selected_set.contains(&r.plugin_slug) || selected_set.contains(&r.id));
        if r.quarantined {
            if explicitly_requested {
                let denied = plugin_host::CapabilityDenied::new(
                    plugin_host::CapabilityGate::Quarantine,
                    &r.plugin_slug,
                    "quarantined=false",
                    r.quarantine_reason
                        .clone()
                        .unwrap_or_else(|| "quarantined=true".to_string()),
                );
                return Err(capability_forbidden_response(&denied));
            }
            continue;
        }
        if r.lifecycle_state != "ACTIVE" {
            continue;
        }
        if !selected_set.is_empty() && !explicitly_requested {
            continue;
        }
        if let Err(denied) = enforcer.authorize(&cap_ctx, &r.plugin_slug) {
            if explicitly_requested {
                return Err(capability_forbidden_response(&denied));
            }
            continue;
        }
        let manifest = serde_json::from_str::<SkillManifest>(&r.manifest_json).map_err(|e| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "CORRUPT_MANIFEST_JSON",
                format!(
                    "Persisted manifest_json for plugin '{}' is invalid: {e}",
                    r.id
                ),
            )
        })?;
        if !seen_skill_names.insert(manifest.name.clone()) {
            continue;
        }
        let runtime_skill_md = ws_root
            .join(".cowok-design")
            .join("repackaged-skills")
            .join(tenant_id)
            .join(project_id)
            .join(&r.plugin_slug)
            .join(&r.skill_md_path);
        let md_sha = if std::fs::symlink_metadata(&runtime_skill_md).is_ok() {
            let md_text = read_clean_regular_utf8_nofollow(&runtime_skill_md, "SKILL.md").map_err(
                |reason| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "SKILL_MD_INVALID",
                        reason,
                    )
                },
            )?;
            let mut h = Sha256::new();
            h.update(md_text.as_bytes());
            Some(format!("{:x}", h.finalize()))
        } else {
            None
        };
        staged_items.push((manifest, md_sha));
    }

    let builtin_reg = builtin_registry_from_workspace(&ws_root);
    for manifest in builtin_reg.list() {
        if overridden_slugs.contains(&manifest.name) {
            continue;
        }
        let scoped_builtin_id = builtin_scoped_plugin_id(tenant_id, project_id, &manifest.name);
        let legacy_builtin_id = format!("builtin:{}", manifest.name);
        let explicitly_requested = !selected_set.is_empty()
            && (selected_set.contains(&manifest.name)
                || selected_set.contains(&scoped_builtin_id)
                || selected_set.contains(&legacy_builtin_id));
        if !selected_set.is_empty() && !explicitly_requested {
            continue;
        }
        if let Err(denied) = enforcer.authorize(&cap_ctx, &manifest.name) {
            if explicitly_requested {
                return Err(capability_forbidden_response(&denied));
            }
            continue;
        }
        if !seen_skill_names.insert(manifest.name.clone()) {
            continue;
        }
        let md_sha = builtin_reg
            .skill_md_sha256(&manifest.name)
            .map(str::to_string);
        staged_items.push((manifest.clone(), md_sha));
    }

    // Also resolve any explicitly requested skills from UnifiedSkillCatalog (packages/design-craft,
    // skills/*, optional-packs/*, etc.) so selectedSkillNames from GET /api/v1/skills/catalog never compile empty.
    if !selected_set.is_empty() {
        let missing_any = selected_set
            .iter()
            .any(|s| !seen_skill_names.contains(s) && !overridden_slugs.contains(s));
        if missing_any {
            let repo_root = resolve_builtin_skills_repo_root(&ws_root);
            let conn_opt = pool.connection().ok();
            let catalog = plugin_host::UnifiedSkillCatalog::discover(
                &repo_root,
                conn_opt.as_deref(),
                tenant_id,
                Some(project_id),
            );
            let snap = catalog.snapshot();
            for entry in &snap.skills {
                let id_key = entry.skill_id.as_str();
                let short_slug = id_key.rsplit('/').next().unwrap_or(id_key);
                let matched_req = selected_set.contains(id_key)
                    || selected_set.contains(short_slug)
                    || selected_set.contains(&entry.name);
                if !matched_req
                    || overridden_slugs.contains(short_slug)
                    || overridden_slugs.contains(&entry.name)
                {
                    continue;
                }
                if let Err(denied) = enforcer.authorize(&cap_ctx, short_slug) {
                    return Err(capability_forbidden_response(&denied));
                }
                let canonical_name = short_slug.to_string();
                if !seen_skill_names.insert(canonical_name.clone()) {
                    continue;
                }
                let body_sha = catalog
                    .load_tier2_skill_body(&entry.skill_id)
                    .ok()
                    .map(|body| {
                        let mut h = Sha256::new();
                        h.update(body.as_bytes());
                        format!("{:x}", h.finalize())
                    });
                staged_items.push((
                    SkillManifest {
                        name: canonical_name,
                        version: "1.0.0".to_string(),
                        description: entry.description.clone(),
                        entry_point: "SKILL.md".to_string(),
                        capabilities_required: Vec::new(),
                        risk_tier: 1,
                        parameters: None,
                        tags: entry.tags.clone(),
                        prompt_overview: Some(entry.description.clone()),
                    },
                    body_sha,
                ));
            }
            for peer in catalog.evaluate_jit_optional_packs("", &[]) {
                if !selected_set.contains(&peer.pack_id)
                    || overridden_slugs.contains(&peer.pack_id)
                    || !seen_skill_names.insert(peer.pack_id.clone())
                {
                    continue;
                }
                if let Err(denied) = enforcer.authorize(&cap_ctx, &peer.pack_id) {
                    return Err(capability_forbidden_response(&denied));
                }
                let body_sha = catalog
                    .load_optional_pack_body(&peer.pack_id)
                    .ok()
                    .map(|body| {
                        let mut h = Sha256::new();
                        h.update(body.as_bytes());
                        format!("{:x}", h.finalize())
                    });
                let desc = format!("Optional JIT pack {}", peer.pack_id);
                staged_items.push((
                    SkillManifest {
                        name: peer.pack_id.clone(),
                        version: "1.0.0".to_string(),
                        description: desc.clone(),
                        entry_point: "SKILL.md".to_string(),
                        capabilities_required: Vec::new(),
                        risk_tier: 1,
                        parameters: None,
                        tags: Vec::new(),
                        prompt_overview: Some(desc),
                    },
                    body_sha,
                ));
            }
            if selected_set.contains("design-craft")
                && !overridden_slugs.contains("design-craft")
                && seen_skill_names.insert("design-craft".to_string())
            {
                if let Err(denied) = enforcer.authorize(&cap_ctx, "design-craft") {
                    return Err(capability_forbidden_response(&denied));
                }
                let dc_dir = repo_root.join("packages").join("design-craft");
                let dc_doc = dc_dir.join("GEMINI.md");
                let dc_manifest = dc_dir.join("plugin.json");
                let body_sha = std::fs::read(&dc_doc)
                    .or_else(|_| std::fs::read(&dc_manifest))
                    .ok()
                    .map(|bytes| {
                        let mut h = Sha256::new();
                        h.update(&bytes);
                        format!("{:x}", h.finalize())
                    });
                if body_sha.is_some() {
                    let lesson_count = plugin_host::discover_design_lessons(&repo_root).len();
                    let desc = format!(
                        "Cowok Design Craft core bundle ({lesson_count} lessons, 6 motion recipes, OKLCH & anti-slop guardrails)"
                    );
                    staged_items.push((
                        SkillManifest {
                            name: "design-craft".to_string(),
                            version: "1.0.0".to_string(),
                            description: desc.clone(),
                            entry_point: "GEMINI.md".to_string(),
                            capabilities_required: Vec::new(),
                            risk_tier: 1,
                            parameters: None,
                            tags: vec!["design-craft".to_string(), "builtin".to_string()],
                            prompt_overview: Some(desc),
                        },
                        body_sha,
                    ));
                }
            }
        }
    }

    let skill_refs: Vec<(&SkillManifest, Option<&str>)> = staged_items
        .iter()
        .map(|(m, sha)| (m, sha.as_deref()))
        .collect();
    let stage_base = ws_root.join(".cowok-design").join(".cowok-skills");
    ensure_safe_dir_no_symlink(&stage_base)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "FS_ERROR", e.to_string()))?;
    let stager = PerRunStager::new(&stage_base);
    let _ = stager.prune_expired_runs(3600);
    let stage_receipt = stager
        .stage_run_with_sources(&req.run_id, &skill_refs)
        .map_err(|e| err_resp(StatusCode::CONFLICT, "STAGE_RUN_FAILED", e.to_string()))?;

    let learn_pack = pipeline.render_prompt_fenced_cards(tenant_id, project_id, max_tokens);
    if !learn_pack.card_ids.is_empty() {
        super::support_telemetry::increment_learn_cards_applied_count_nonblocking(
            pool,
            tenant_id,
            project_id,
            &learn_pack.card_ids,
        );
        let staged_catalog_tokens = staged_items
            .iter()
            .map(|(m, _)| domain::token_budget::count_exact_bpe_tokens(&m.description))
            .sum::<usize>() as i64;
        let events: Vec<super::support_telemetry::HarnessUsageEventInput> = learn_pack
            .card_ids
            .iter()
            .enumerate()
            .map(
                |(idx, card_id)| super::support_telemetry::HarnessUsageEventInput {
                    tenant_id: tenant_id.to_string(),
                    project_id: project_id.to_string(),
                    session_id: req.run_id.clone(),
                    stage_name: "FLOW".to_string(),
                    entity_kind: "lesson".to_string(),
                    entity_id: format!("learn:{card_id}"),
                    visibility_bucket: "custom_private".to_string(),
                    jit_hit_kind: "first_try_hit".to_string(),
                    applied_to_output: 1,
                    tokens_in: if idx == 0 {
                        (learn_pack.total_tokens as i64).max(1)
                    } else {
                        0
                    },
                    tokens_out: if idx == 0 { staged_catalog_tokens } else { 0 },
                    cached_tokens: 0,
                    latency_ms: 0,
                },
            )
            .collect();
        super::support_telemetry::record_harness_usage_events_nonblocking(pool, events, None);
    }
    let catalog_xml = staged_items
        .iter()
        .map(|(m, _)| {
            format!(
                "<SKILL name=\"{}\" version=\"{}\" />",
                xml_escape_attr(&m.name),
                xml_escape_attr(&m.version)
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let fenced_prompt_xml = format!(
        "<SKILL_CATALOG_DATA>\n{catalog_xml}\n</SKILL_CATALOG_DATA>\n{}",
        learn_pack.fenced_xml
    );
    let mut sha_hasher = Sha256::new();
    sha_hasher.update(stage_receipt.stable_prompt_hash.as_bytes());
    sha_hasher.update(b"|");
    sha_hasher.update(fenced_prompt_xml.as_bytes());
    let learn_snapshot_sha256 = format!("{:x}", sha_hasher.finalize());

    Ok(CompiledPromptSnapshotDto {
        run_id: req.run_id.clone(),
        staging_dir: stage_receipt.staged_dir,
        stable_prompt_hash: stage_receipt.stable_prompt_hash,
        learn_snapshot_sha256,
        learn_card_ids: learn_pack.card_ids,
        learn_total_tokens: learn_pack.total_tokens,
        fenced_prompt_xml,
    })
}

pub async fn handle_compile_skill_prompt_bundle(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(project_id): AxumPath<String>,
    Json(req): Json<CompilePromptBundleRequest>,
) -> Result<Json<CompiledPromptSnapshotDto>, Response> {
    let pool = state.registry.pool().clone();
    let is_human_session = actor.kind == HttpActorKind::HumanWorkbenchSession;
    let dto = run_blocking_resp(move || {
        compile_skill_prompt_bundle_for_principal_sync(
            &pool,
            &principal,
            is_human_session,
            &project_id,
            &req,
        )
    })
    .await?;

    Ok(Json(dto))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
pub struct KnowledgeCardDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub idempotency_key: Option<String>,
    pub category: String,
    pub title: String,
    pub content: String,
    pub content_sha256: String,
    pub source_evidence: String,
    pub status: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: u64,
    pub reviewed_by: Option<String>,
    pub decision_reason: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: i64,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub accepted_at: Option<i64>,
    #[serde(rename = "appliedCount", default)]
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub applied_count: i64,
}

fn card_row_to_dto(r: KnowledgeCardRow) -> KnowledgeCardDto {
    KnowledgeCardDto {
        id: r.id,
        tenant_id: r.tenant_id,
        project_id: r.project_id,
        idempotency_key: r.idempotency_key,
        category: r.category,
        title: r.title,
        content: r.content,
        content_sha256: r.content_sha256,
        source_evidence: r.source_evidence,
        status: r.status,
        revision: r.revision,
        reviewed_by: r.reviewed_by,
        decision_reason: r.decision_reason,
        created_at: r.created_at,
        accepted_at: r.accepted_at,
        applied_count: r.applied_count.max(0),
    }
}

pub async fn handle_list_learn_cards(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    AxumPath(project_id): AxumPath<String>,
) -> Result<Json<Vec<KnowledgeCardDto>>, Response> {
    let pool = state.registry.pool().clone();
    let cards = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        ensure_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id)?;
        let rows = list_learn_cards_scoped(&conn, &principal.tenant_id, &project_id)
            .map_err(map_harness_to_resp)?;
        Ok(rows.into_iter().map(card_row_to_dto).collect())
    })
    .await?;
    Ok(Json(cards))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposeLearnCardRequest {
    pub idempotency_key: Option<String>,
    pub category: String,
    pub title: String,
    pub content: String,
    pub source_evidence: String,
}

pub async fn handle_propose_learn_card(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(project_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<ProposeLearnCardRequest>,
) -> Result<Json<KnowledgeCardDto>, Response> {
    let category = parse_card_category(&req.category)?;
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let sse_tx = state.sse_tx.clone();
    let cid = corr_id(&headers);
    let pid_copy = project_id.clone();

    let saved = run_blocking_resp(move || {
        {
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            ensure_project_owned_by_tenant(&conn, &principal.tenant_id, &project_id)?;
        }
        let now_s = Utc::now().timestamp();
        let (mut pipeline, _) =
            build_hydrated_pipeline(&pool, &ws_root, &principal.tenant_id, &project_id, now_s)?;
        let replay_id_opt = req.idempotency_key.as_deref().and_then(|key| {
            pipeline
                .list_cards_for_scope(&principal.tenant_id, &project_id)
                .into_iter()
                .find(|c| c.idempotency_key.as_deref() == Some(key))
                .map(|c| c.id.clone())
        });
        let generated_id = replay_id_opt.unwrap_or_else(|| format!("card-{}", Uuid::new_v4()));
        let propose_res = pipeline.propose_card_scoped(&ProposeCardInput {
            tenant_id: &principal.tenant_id,
            project_id: &project_id,
            id: &generated_id,
            idempotency_key: req.idempotency_key.as_deref(),
            category,
            title: &req.title,
            content: &req.content,
            source_evidence: &req.source_evidence,
            created_at: now_s,
        });
        let card = match propose_res {
            Ok(c) => c.clone(),
            Err(LearnError::IdempotentReplay(existing_id)) => {
                let conn = pool.connection().map_err(|e| {
                    err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
                })?;
                return list_learn_cards_scoped(&conn, &principal.tenant_id, &project_id)
                    .map_err(map_harness_to_resp)?
                    .into_iter()
                    .find(|c| c.id == existing_id)
                    .ok_or_else(|| {
                        err_resp(
                            StatusCode::CONFLICT,
                            "LEARN_ERROR",
                            "Idempotent card missing",
                        )
                    });
            }
            Err(LearnError::PromptInjectionBlocked(msg)) => {
                return Err(err_resp(
                    StatusCode::BAD_REQUEST,
                    "PROMPT_INJECTION_BLOCKED",
                    msg,
                ));
            }
            Err(other) => {
                return Err(err_resp(
                    StatusCode::CONFLICT,
                    "LEARN_ERROR",
                    other.to_string(),
                ));
            }
        };
        let row = KnowledgeCardRow {
            id: card.id.clone(),
            tenant_id: card.tenant_id.clone(),
            project_id: card.project_id.clone(),
            idempotency_key: card.idempotency_key.clone(),
            category: card_category_str(card.category).to_string(),
            title: card.title.clone(),
            content: card.content.clone(),
            content_sha256: card.content_sha256.clone(),
            source_evidence: card.source_evidence.clone(),
            status: card_status_str(card.status).to_string(),
            revision: card.revision,
            reviewed_by: card.reviewed_by.clone(),
            decision_reason: card.decision_reason.clone(),
            created_at: card.created_at,
            accepted_at: card.accepted_at,
            applied_count: 0,
        };
        let audit = AuditReceiptInput {
            tenant_id: &row.tenant_id,
            project_id: &row.project_id,
            correlation_id: &cid,
            gate_name: "learn_card_propose",
            passed: true,
            checker_id: actor_kind_label(actor.kind),
            target_id: &row.id,
            action: "PROPOSE",
            revision: row.revision,
            fencing_token: 0,
            reason_code: "PROPOSED",
        };
        insert_learn_card_tx(&pool, &row, Some(&audit)).map_err(map_harness_to_resp)
    })
    .await?;

    let _ = sse_tx.send(pid_copy);
    Ok(Json(card_row_to_dto(saved)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LearnCardDecisionRequest {
    pub reason: String,
    pub expected_revision: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
pub struct HumanOnlyDecisionReceiptDto {
    pub card: KnowledgeCardDto,
    pub kid: String,
    pub actor_kind: HttpActorKind,
    pub evidence_hash: String,
}

struct LearnDecisionTarget {
    project_id: String,
    card_id: String,
    correlation_id: String,
}

pub async fn handle_approve_learn_card(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath((project_id, card_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
    Json(req): Json<LearnCardDecisionRequest>,
) -> Result<Json<HumanOnlyDecisionReceiptDto>, Response> {
    let target = LearnDecisionTarget {
        project_id,
        card_id,
        correlation_id: corr_id(&headers),
    };
    decide_learn_card(
        state,
        principal,
        actor,
        target,
        req,
        CardDecisionAction::Accept,
    )
    .await
}

pub async fn handle_reject_learn_card(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath((project_id, card_id)): AxumPath<(String, String)>,
    headers: HeaderMap,
    Json(req): Json<LearnCardDecisionRequest>,
) -> Result<Json<HumanOnlyDecisionReceiptDto>, Response> {
    let target = LearnDecisionTarget {
        project_id,
        card_id,
        correlation_id: corr_id(&headers),
    };
    decide_learn_card(
        state,
        principal,
        actor,
        target,
        req,
        CardDecisionAction::Reject,
    )
    .await
}

async fn decide_learn_card(
    state: DaemonAppState,
    principal: FlowPrincipal,
    actor: VerifiedActorContext,
    target: LearnDecisionTarget,
    req: LearnCardDecisionRequest,
    action: CardDecisionAction,
) -> Result<Json<HumanOnlyDecisionReceiptDto>, Response> {
    require_human_workbench_actor(&actor)?;
    if req.reason.trim().len() < 4 {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Decision reason must be at least 4 characters",
        ));
    }
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let sse_tx = state.sse_tx.clone();
    let project_id = target.project_id;
    let card_id = target.card_id;
    let cid = target.correlation_id;
    let pid_copy = project_id.clone();

    let receipt = run_blocking_resp(move || {
        let now_s = Utc::now().timestamp().max(1);
        let (mut pipeline, authority) =
            build_hydrated_pipeline(&pool, &ws_root, &principal.tenant_id, &project_id, now_s)?;
        let existing_card = pipeline
            .list_cards_for_scope(&principal.tenant_id, &project_id)
            .into_iter()
            .find(|c| c.id == card_id)
            .cloned()
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "LEARN card not found"))?;
        let nonce = format!("n-{}", Uuid::new_v4().simple());
        let token = authority
            .mint_token(&MintTokenInput {
                actor_kind: to_domain_actor_kind(actor.kind),
                actor_id: &principal.user_id,
                tenant_id: &principal.tenant_id,
                project_id: &project_id,
                card_id: &existing_card.id,
                content_sha256: &existing_card.content_sha256,
                action,
                expected_revision: req.expected_revision,
                reason: req.reason.trim(),
                now_s,
                ttl_s: 300,
                nonce: &nonce,
            })
            .map_err(|e| {
                err_resp(
                    StatusCode::FORBIDDEN,
                    "HUMAN_APPROVAL_REQUIRED",
                    e.to_string(),
                )
            })?;

        let decision_res = match action {
            CardDecisionAction::Accept => pipeline.accept_card_verified(
                &principal.tenant_id,
                &project_id,
                &card_id,
                &token,
                req.expected_revision,
                now_s,
            ),
            CardDecisionAction::Reject => pipeline.reject_card_verified(
                &principal.tenant_id,
                &project_id,
                &card_id,
                &token,
                req.expected_revision,
                now_s,
            ),
        };
        decision_res.map_err(|e| match e {
            LearnError::RevisionConflict { actual, .. } => map_cas_failure(
                CasFailure::RevisionConflict {
                    current_revision: actual,
                },
                "KnowledgeCard",
            ),
            LearnError::CardNotFound(_) => map_cas_failure(CasFailure::NotFound, "KnowledgeCard"),
            other => err_resp(
                StatusCode::CONFLICT,
                "LEARN_DECISION_FAILED",
                other.to_string(),
            ),
        })?;

        let updated_domain = pipeline
            .list_cards_for_scope(&principal.tenant_id, &project_id)
            .into_iter()
            .find(|c| c.id == card_id)
            .cloned()
            .ok_or_else(|| {
                err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "LEARN_ERROR",
                    "Missing card",
                )
            })?;
        let next_row = KnowledgeCardRow {
            id: updated_domain.id.clone(),
            tenant_id: updated_domain.tenant_id.clone(),
            project_id: updated_domain.project_id.clone(),
            idempotency_key: updated_domain.idempotency_key.clone(),
            category: card_category_str(updated_domain.category).to_string(),
            title: updated_domain.title.clone(),
            content: updated_domain.content.clone(),
            content_sha256: updated_domain.content_sha256.clone(),
            source_evidence: updated_domain.source_evidence.clone(),
            status: card_status_str(updated_domain.status).to_string(),
            revision: updated_domain.revision,
            reviewed_by: updated_domain.reviewed_by.clone(),
            decision_reason: updated_domain.decision_reason.clone(),
            created_at: updated_domain.created_at,
            accepted_at: updated_domain.accepted_at,
            applied_count: 0,
        };
        let nonce_row = ConsumedNonceRow {
            tenant_id: principal.tenant_id.clone(),
            project_id: project_id.clone(),
            nonce: token.nonce().to_string(),
            expires_at_s: token.expires_at_s(),
            consumed_at: now_s,
        };
        let audit = AuditReceiptInput {
            tenant_id: &next_row.tenant_id,
            project_id: &next_row.project_id,
            correlation_id: &cid,
            gate_name: if action == CardDecisionAction::Accept {
                "learn_card_approve"
            } else {
                "learn_card_reject"
            },
            passed: true,
            checker_id: &principal.user_id,
            target_id: &next_row.id,
            action: next_row.status.as_str(),
            revision: next_row.revision,
            fencing_token: 0,
            reason_code: req.reason.trim(),
        };
        let (persisted, evidence_opt) = commit_learn_card_decision_with_evidence(
            &pool,
            req.expected_revision,
            &next_row,
            &nonce_row,
            Some(&audit),
        )
        .map_err(map_harness_to_resp)?
        .map_err(|f| map_cas_failure(f, "KnowledgeCard"))?;

        let evidence_hash = evidence_opt.ok_or_else(|| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "DB_ERROR",
                "Missing audit receipt hash".to_string(),
            )
        })?;

        invalidate_catalog_cache_for_tenant(&persisted.tenant_id);
        Ok(HumanOnlyDecisionReceiptDto {
            card: card_row_to_dto(persisted),
            kid: token.kid().to_string(),
            actor_kind: actor.kind,
            evidence_hash,
        })
    })
    .await?;

    let _ = sse_tx.send(pid_copy);
    Ok(Json(receipt))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleQuery {
    pub project_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
pub struct CronScheduleStatusDto {
    pub id: String,
    pub tenant_id: String,
    pub project_id: String,
    pub plugin_id: String,
    pub cron_expression: String,
    pub upstream_repo_url: String,
    pub last_commit_sha: Option<String>,
    pub sync_status: String,
    pub consecutive_failures: i32,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub next_retry_at: Option<i64>,
    pub last_error_code: Option<String>,
    pub last_error_message: Option<String>,
    pub updated_at: String,
}

fn cron_row_to_dto(r: PluginCronScheduleRow) -> CronScheduleStatusDto {
    CronScheduleStatusDto {
        id: r.id,
        tenant_id: r.tenant_id,
        project_id: r.project_id,
        plugin_id: r.plugin_id,
        cron_expression: r.cron_expression,
        upstream_repo_url: r.upstream_repo_url,
        last_commit_sha: r.last_commit_sha,
        sync_status: r.sync_status,
        consecutive_failures: r.consecutive_failures,
        next_retry_at: r.next_retry_at,
        last_error_code: r.last_error_code,
        last_error_message: r.last_error_message,
        updated_at: chrono::DateTime::from_timestamp_millis(r.updated_at)
            .map(|d| d.to_rfc3339())
            .unwrap_or_default(),
    }
}

pub async fn handle_get_plugin_schedule(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    AxumPath(plugin_id): AxumPath<String>,
    Query(q): Query<ScheduleQuery>,
) -> Result<Json<CronScheduleStatusDto>, Response> {
    let pool = state.registry.pool().clone();
    let row = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let plugin = match q.project_id.as_deref() {
            Some(pid) => get_plugin_scoped(&conn, &principal.tenant_id, pid, &plugin_id)
                .map_err(map_harness_to_resp)?,
            None => find_plugin_for_tenant(&conn, &principal.tenant_id, &plugin_id)
                .map_err(map_harness_to_resp)?,
        }
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?;
        get_cron_schedule_scoped(&conn, &principal.tenant_id, &plugin.project_id, &plugin.id)
            .map_err(map_harness_to_resp)?
            .ok_or_else(|| {
                err_resp(
                    StatusCode::NOT_FOUND,
                    "NOT_FOUND",
                    "Cron schedule not configured",
                )
            })
    })
    .await?;
    Ok(Json(cron_row_to_dto(row)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCronScheduleRequest {
    pub project_id: String,
    pub cron_expression: String,
    pub upstream_repo_url: String,
}

pub async fn handle_upsert_plugin_schedule(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    headers: HeaderMap,
    Json(req): Json<UpsertCronScheduleRequest>,
) -> Result<Json<CronScheduleStatusDto>, Response> {
    require_human_workbench_actor(&actor)?;
    let valid_expr = validate_cron_expression(&req.cron_expression)
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "INVALID_CRON", reason))?;
    let safe_url = validate_ssrf_safe_url(&req.upstream_repo_url, false)
        .and_then(|u| {
            if u.starts_with("https://") {
                Ok(u)
            } else {
                Err("upstreamRepoUrl must use https://".to_string())
            }
        })
        .map_err(|reason| err_resp(StatusCode::BAD_REQUEST, "SSRF_BLOCKED", reason))?;
    let pool = state.registry.pool().clone();
    let cid = corr_id(&headers);
    let sse_pid = req.project_id.clone();
    let row = run_blocking_resp(move || {
        {
            let conn = pool.connection().map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            get_plugin_scoped(&conn, &principal.tenant_id, &req.project_id, &plugin_id)
                .map_err(map_harness_to_resp)?
                .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?;
        }
        let audit = AuditReceiptInput {
            tenant_id: &principal.tenant_id,
            project_id: &req.project_id,
            correlation_id: &cid,
            gate_name: "plugin_schedule_upsert",
            passed: true,
            checker_id: &principal.user_id,
            target_id: &plugin_id,
            action: "UPSERT_SCHEDULE",
            revision: 1,
            fencing_token: 0,
            reason_code: &valid_expr,
        };
        upsert_cron_schedule(
            &pool,
            &principal.tenant_id,
            &req.project_id,
            &plugin_id,
            &valid_expr,
            &safe_url,
            Some(&audit),
        )
        .map_err(map_harness_to_resp)
    })
    .await?;
    let _ = state.sse_tx.send(sse_pid);
    Ok(Json(cron_row_to_dto(row)))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerSyncRequest {
    pub project_id: Option<String>,
    pub refresh_auth: Option<bool>,
}

pub async fn handle_trigger_plugin_sync(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    AxumPath(plugin_id): AxumPath<String>,
    body_opt: Option<Json<TriggerSyncRequest>>,
) -> Result<Json<CronScheduleStatusDto>, Response> {
    require_human_workbench_actor(&actor)?;
    let req = body_opt.map(|Json(v)| v).unwrap_or_default();
    let pool = state.registry.pool().clone();
    let ws_root = pool.workspace_root().to_path_buf();
    let tenant_id = principal.tenant_id.clone();
    let plugin_id_lookup = plugin_id.clone();
    let proj_id = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let plugin = match req.project_id.as_deref() {
            Some(pid) => get_plugin_scoped(&conn, &tenant_id, pid, &plugin_id_lookup)
                .map_err(map_harness_to_resp)?,
            None => find_plugin_for_tenant(&conn, &tenant_id, &plugin_id_lookup)
                .map_err(map_harness_to_resp)?,
        }
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "NOT_FOUND", "Plugin not found"))?;
        if req.refresh_auth.unwrap_or(false) {
            let _ = clear_auth_required_schedules_for_tenant(
                &pool,
                &tenant_id,
                Utc::now().timestamp_millis(),
            );
        }
        Ok(plugin.project_id)
    })
    .await?;

    let row = run_plugin_sync_cycle(
        state.registry.pool(),
        &ws_root,
        &principal.tenant_id,
        &proj_id,
        &plugin_id,
        true,
    )
    .await
    .map_err(|reason| {
        if reason.contains("IN_FLIGHT") || reason.contains("BUSY") {
            err_resp(StatusCode::CONFLICT, "SYNC_IN_FLIGHT", reason)
        } else {
            err_resp(StatusCode::BAD_GATEWAY, "CRON_SYNC_FAILED", reason)
        }
    })?;
    let _ = state.sse_tx.send(proj_id);
    Ok(Json(cron_row_to_dto(row)))
}

struct PluginSseState {
    project_id: String,
    rx: tokio::sync::broadcast::Receiver<String>,
    sent_initial: bool,
}

/// Streams project-scoped plugin, staging, LEARN, and cron sync notifications over Server-Sent Events.
pub async fn handle_stream_plugin_events(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    AxumPath(project_id): AxumPath<String>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, Response> {
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();
    let pid_c = project_id.clone();
    run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        ensure_project_owned_by_tenant(&conn, &tid, &pid_c)
    })
    .await?;

    let init = PluginSseState {
        project_id,
        rx: state.sse_tx.subscribe(),
        sent_initial: false,
    };
    let stream = futures_util::stream::unfold(init, |mut st| async move {
        if !st.sent_initial {
            st.sent_initial = true;
            let payload = serde_json::json!({
                "projectId": st.project_id,
                "kind": "connected",
                "timestamp": Utc::now().to_rfc3339(),
            })
            .to_string();
            let ev = Event::default()
                .event("plugin_ecosystem_update")
                .data(payload);
            return Some((Ok(ev), st));
        }
        loop {
            match st.rx.recv().await {
                Ok(msg_pid) if msg_pid == st.project_id => {
                    let payload = serde_json::json!({
                        "projectId": st.project_id,
                        "kind": "refresh",
                        "timestamp": Utc::now().to_rfc3339(),
                    })
                    .to_string();
                    let ev = Event::default()
                        .event("plugin_ecosystem_update")
                        .data(payload);
                    return Some((Ok(ev), st));
                }
                Ok(_) => continue,
                Err(RecvError::Lagged(_)) => {
                    let payload = serde_json::json!({
                        "projectId": st.project_id,
                        "kind": "refresh",
                        "timestamp": Utc::now().to_rfc3339(),
                    })
                    .to_string();
                    let ev = Event::default()
                        .event("plugin_ecosystem_update")
                        .data(payload);
                    return Some((Ok(ev), st));
                }
                Err(RecvError::Closed) => return None,
            }
        }
    });
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}

// ============================================================================
// Story 17.1: V41 EffectivePluginState & 4-Gate CapabilityEnforcer Routes
// ============================================================================

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePluginStateQuery {
    pub workspace_id: Option<String>,
    pub license_tier: Option<String>,
    pub workspace_role: Option<String>,
    pub lease_ids: Option<String>,
    pub capability_id: Option<String>,
    pub command: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePluginStateRowDto {
    pub id: String,
    pub tenant_id: String,
    pub workspace_id: String,
    pub plugin_id: String,
    pub source_kind: String,
    pub enabled: bool,
    pub quarantined: bool,
    pub quarantine_reason: Option<String>,
    pub min_license_tier: String,
    pub min_workspace_role: String,
    pub allowed_commands: Vec<String>,
    pub pinned_commit_sha: Option<String>,
    pub updated_by: String,
    pub updated_at: i64,
    pub authorized: bool,
    pub denied_gate: Option<String>,
    pub denied_required: Option<String>,
    pub denied_actual: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePluginStateResponseDto {
    pub tenant_id: String,
    pub workspace_id: String,
    pub license_tier: String,
    pub workspace_role: String,
    pub plugins: Vec<EffectivePluginStateRowDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutPluginRbacPolicyRequest {
    #[serde(default)]
    pub workspace_id: Option<String>,
    pub plugin_id: String,
    pub source_kind: String,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
    #[serde(default)]
    pub quarantined: bool,
    #[serde(default)]
    pub quarantine_reason: Option<String>,
    pub min_license_tier: String,
    pub min_workspace_role: String,
    #[serde(default)]
    pub allowed_commands: Vec<String>,
    #[serde(default)]
    pub pinned_commit_sha: Option<String>,
    #[serde(default)]
    pub actor_role: Option<String>,
}

fn default_true_bool() -> bool {
    true
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(crate) fn principal_to_workspace_role(role: &str) -> WorkspaceRole {
    match role.trim().to_ascii_lowercase().as_str() {
        "owner" | "admin" | "super_admin" => WorkspaceRole::Owner,
        "design_lead" | "designlead" => WorkspaceRole::DesignLead,
        "editor" => WorkspaceRole::Editor,
        _ => WorkspaceRole::Viewer,
    }
}

pub(crate) fn resolve_server_license_tier(
    conn: &rusqlite::Connection,
    tenant_id: &str,
) -> LicenseTier {
    let now_ms = Utc::now().timestamp_millis();
    let trimmed = tenant_id.trim();
    if trimmed.is_empty() {
        return LicenseTier::Free;
    }
    let Ok(mut stmt) = conn.prepare(
        "SELECT tier FROM cloud_offline_licenses
         WHERE revoked = 0
           AND (CASE WHEN expires_at < 100000000000 THEN expires_at * 1000 ELSE expires_at END) > ?1
           AND (cowok_org_id = ?2 OR subject_org = ?2)",
    ) else {
        return LicenseTier::Free;
    };
    let Ok(rows) = stmt.query_map(rusqlite::params![now_ms, trimmed], |r| {
        r.get::<_, String>(0)
    }) else {
        return LicenseTier::Free;
    };
    let mut best = LicenseTier::Free;
    for tier_raw in rows.flatten() {
        if let Some(parsed) = LicenseTier::parse_strict(&tier_raw) {
            if parsed > best {
                best = parsed;
            }
        }
    }
    best
}

pub(crate) fn resolve_server_active_leases(
    _conn: &rusqlite::Connection,
    tenant_id: &str,
    workspace_id: &str,
    role: WorkspaceRole,
    tier: LicenseTier,
    is_human_session: bool,
) -> Vec<String> {
    let mut leases = Vec::new();
    if is_human_session && role >= WorkspaceRole::Editor {
        leases.push(CapabilityEnforcer::issue_scoped_lease(
            tenant_id,
            workspace_id,
            "ephemeral-tool-jail",
        ));
    }
    if tier >= LicenseTier::Pro && role >= WorkspaceRole::Editor {
        leases.push(CapabilityEnforcer::issue_scoped_lease(
            tenant_id,
            workspace_id,
            "rea-upstream",
        ));
        leases.push(CapabilityEnforcer::issue_scoped_lease(
            tenant_id,
            workspace_id,
            "hyperframes-peer",
        ));
    }
    leases
}

pub(crate) fn build_server_capability_context(
    conn: &rusqlite::Connection,
    principal: &FlowPrincipal,
    workspace_id: &str,
    is_human_session: bool,
) -> CapabilityContext {
    let role = principal_to_workspace_role(&principal.role);
    let tier = resolve_server_license_tier(conn, &principal.tenant_id);
    let leases = resolve_server_active_leases(
        conn,
        &principal.tenant_id,
        workspace_id,
        role,
        tier,
        is_human_session,
    );
    CapabilityContext::new(
        principal.tenant_id.clone(),
        workspace_id.to_string(),
        tier,
        role,
        leases,
    )
}

fn capability_forbidden_response(err: &plugin_host::CapabilityDenied) -> Response {
    (
        StatusCode::FORBIDDEN,
        Json(serde_json::json!({
            "error": {
                "code": "CAPABILITY_FORBIDDEN",
                "message": err.to_string(),
                "gate": err.gate.as_str(),
                "capabilityId": err.capability_id,
                "required": err.required,
                "actual": err.actual,
            }
        })),
    )
        .into_response()
}

fn verify_workspace_belongs_to_tenant(
    conn: &rusqlite::Connection,
    tenant_id: &str,
    workspace_id: &str,
) -> Result<String, Response> {
    if workspace_id == "default" {
        return Ok("default".to_string());
    }
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT id, tenant_id FROM projects WHERE (id = ?1 OR slug = ?1) AND trash_deleted_at IS NULL LIMIT 1",
            rusqlite::params![workspace_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
    let Some((resolved_id, owner_tenant)) = found else {
        return Err(err_resp(
            StatusCode::NOT_FOUND,
            "WORKSPACE_NOT_FOUND",
            format!("Workspace '{workspace_id}' not found"),
        ));
    };
    if owner_tenant.trim() != tenant_id.trim() {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "WORKSPACE_TENANT_MISMATCH",
            "Cross-tenant workspace access forbidden",
        ));
    }
    Ok(resolved_id)
}

/// `GET /api/v1/plugins/effective-state`:
/// Returns unified `V41 effective_plugin_states` rows merged with 4-Gate `CapabilityEnforcer`
/// authorization decisions. Strictly derives principal role, license tier, and scoped leases
/// server-side; any query/header escalation attempt fails closed with HTTP `403 CAPABILITY_FORBIDDEN`.
pub async fn handle_get_effective_plugin_state(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    headers: HeaderMap,
    Query(query): Query<EffectivePluginStateQuery>,
) -> Result<Json<EffectivePluginStateResponseDto>, Response> {
    let workspace_id = query
        .workspace_id
        .as_deref()
        .or_else(|| header_str(&headers, "x-cowok-workspace-id"))
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .unwrap_or("default")
        .to_string();

    let requested_tier = match query
        .license_tier
        .as_deref()
        .or_else(|| header_str(&headers, "x-cowok-license-tier"))
    {
        Some(raw) => Some(LicenseTier::parse_strict(raw).ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                format!("Invalid licenseTier '{raw}'; expected FREE|PRO|TEAM|ENTERPRISE"),
            )
        })?),
        None => None,
    };

    let requested_role = match query
        .workspace_role
        .as_deref()
        .or_else(|| header_str(&headers, "x-cowok-workspace-role"))
    {
        Some(raw) => Some(WorkspaceRole::parse_strict(raw).ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                format!("Invalid workspaceRole '{raw}'; expected VIEWER|EDITOR|DESIGN_LEAD|OWNER"),
            )
        })?),
        None => None,
    };

    let auth_role = principal_to_workspace_role(&principal.role);
    let workspace_role = match requested_role {
        Some(req_role) if req_role > auth_role => {
            let denied = plugin_host::CapabilityDenied::new(
                plugin_host::CapabilityGate::WorkspaceRbac,
                query
                    .capability_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("effective-state"),
                format!("<={}", auth_role.as_str()),
                req_role.as_str(),
            );
            return Err(capability_forbidden_response(&denied));
        }
        Some(req_role) => auth_role.min(req_role),
        None => auth_role,
    };

    let requested_command = query
        .command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let capability_id_check = query
        .capability_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let pool = state.registry.pool().clone();
    let tenant_id = principal.tenant_id;
    let is_human_session = actor.kind == HttpActorKind::HumanWorkbenchSession;

    let response = run_blocking_resp(move || {
        let conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

        let workspace_id = verify_workspace_belongs_to_tenant(&conn, &tenant_id, &workspace_id)?;

        let auth_tier = resolve_server_license_tier(&conn, &tenant_id);
        let license_tier = match requested_tier {
            Some(req_tier) if req_tier > auth_tier => {
                let denied = plugin_host::CapabilityDenied::new(
                    plugin_host::CapabilityGate::LicenseTier,
                    capability_id_check.as_deref().unwrap_or("effective-state"),
                    format!("<={}", auth_tier.as_str()),
                    req_tier.as_str(),
                );
                return Err(capability_forbidden_response(&denied));
            }
            Some(req_tier) => auth_tier.min(req_tier),
            None => auth_tier,
        };

        // Always ignore untrusted query.lease_ids / x-cowok-lease-ids; mint strictly server-side
        let active_lease_ids = resolve_server_active_leases(
            &conn,
            &tenant_id,
            &workspace_id,
            workspace_role,
            license_tier,
            is_human_session,
        );
        let mut cap_ctx = CapabilityContext::new(
            tenant_id.clone(),
            workspace_id.clone(),
            license_tier,
            workspace_role,
            active_lease_ids,
        );
        if let Some(ref cmd) = requested_command {
            cap_ctx = cap_ctx.with_command(cmd.clone());
        }

        let enforcer =
            CapabilityEnforcer::load_with_default_fallback(&conn, &tenant_id, &workspace_id)
                .map_err(|e| {
                    err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
                })?;

        if let Some(ref cap_id) = capability_id_check {
            if let Err(denied) = enforcer.authorize(&cap_ctx, cap_id) {
                return Err(capability_forbidden_response(&denied));
            }
        }

        let mut stmt = conn
            .prepare(
                "SELECT id, tenant_id, workspace_id, plugin_id, source_kind, enabled, quarantined,
                        quarantine_reason, min_license_tier, min_workspace_role,
                        allowed_commands_json, pinned_commit_sha, updated_by, updated_at
                 FROM effective_plugin_states
                 WHERE tenant_id = ?1 AND workspace_id IN (?2, 'default')
                 ORDER BY CASE WHEN workspace_id = ?2 THEN 0 ELSE 1 END, plugin_id ASC",
            )
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

        let mut seen_plugins = BTreeSet::new();
        let mut plugins = Vec::new();
        let rows = stmt
            .query_map(rusqlite::params![&tenant_id, &workspace_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, String>(12)?,
                    r.get::<_, i64>(13)?,
                ))
            })
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

        for row in rows {
            let (
                id,
                tid,
                wsid,
                plugin_id,
                source_kind,
                enabled,
                quarantined,
                quarantine_reason,
                min_license_tier,
                min_workspace_role,
                allowed_commands_json,
                pinned_commit_sha,
                updated_by,
                updated_at,
            ) = row.map_err(|e| {
                err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string())
            })?;
            if !seen_plugins.insert(plugin_id.clone()) {
                continue;
            }
            let allowed_commands: Vec<String> =
                serde_json::from_str(&allowed_commands_json).unwrap_or_default();
            let auth_res = enforcer.authorize(&cap_ctx, &plugin_id);
            let (authorized, denied_gate, denied_required, denied_actual) = match auth_res {
                Ok(_) => (true, None, None, None),
                Err(den) => (
                    false,
                    Some(den.gate.as_str().to_string()),
                    Some(den.required),
                    Some(den.actual),
                ),
            };
            plugins.push(EffectivePluginStateRowDto {
                id,
                tenant_id: tid,
                workspace_id: wsid,
                plugin_id,
                source_kind,
                enabled: enabled != 0,
                quarantined: quarantined != 0,
                quarantine_reason,
                min_license_tier,
                min_workspace_role,
                allowed_commands,
                pinned_commit_sha,
                updated_by,
                updated_at,
                authorized,
                denied_gate,
                denied_required,
                denied_actual,
            });
        }

        // Surface canonical baseline peers if not overridden in SQLite
        for baseline_id in ["design-craft", "rea-upstream", "hyperframes-peer"] {
            if seen_plugins.contains(baseline_id) {
                continue;
            }
            let policy: EffectivePluginPolicy = CapabilityEnforcer::default_policy_for(baseline_id);
            let auth_res = CapabilityEnforcer::authorize_with_policy(&cap_ctx, &policy);
            let (authorized, denied_gate, denied_required, denied_actual) = match auth_res {
                Ok(_) => (true, None, None, None),
                Err(den) => (
                    false,
                    Some(den.gate.as_str().to_string()),
                    Some(den.required),
                    Some(den.actual),
                ),
            };
            plugins.push(EffectivePluginStateRowDto {
                id: format!("baseline:{baseline_id}"),
                tenant_id: tenant_id.clone(),
                workspace_id: workspace_id.clone(),
                plugin_id: policy.plugin_id,
                source_kind: policy.source_kind,
                enabled: policy.enabled,
                quarantined: policy.quarantined,
                quarantine_reason: policy.quarantine_reason,
                min_license_tier: policy.min_license_tier.as_str().to_string(),
                min_workspace_role: policy.min_workspace_role.as_str().to_string(),
                allowed_commands: policy.allowed_commands,
                pinned_commit_sha: policy.pinned_commit_sha,
                updated_by: "system:baseline".to_string(),
                updated_at: 0,
                authorized,
                denied_gate,
                denied_required,
                denied_actual,
            });
        }

        Ok(EffectivePluginStateResponseDto {
            tenant_id,
            workspace_id,
            license_tier: license_tier.as_str().to_string(),
            workspace_role: workspace_role.as_str().to_string(),
            plugins,
        })
    })
    .await?;

    Ok(Json(response))
}

/// `PUT /api/v1/plugins/rbac-policy`:
/// Updates workspace RBAC & license-tier policy for a plugin/capability inside
/// `TransactionBehavior::Immediate`. Strictly guarded by `HumanWorkbenchSession` AND
/// server-derived `OWNER` or `DESIGN_LEAD` workspace role (fail-closed `403 CAPABILITY_FORBIDDEN` otherwise).
pub async fn handle_put_plugin_rbac_policy(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Extension(actor): Extension<VerifiedActorContext>,
    headers: HeaderMap,
    Json(req): Json<PutPluginRbacPolicyRequest>,
) -> Result<Json<EffectivePluginStateRowDto>, Response> {
    require_human_workbench_actor(&actor)?;

    let actor_role = principal_to_workspace_role(&principal.role);
    if let Some(claimed_hdr) = header_str(&headers, "x-cowok-workspace-role") {
        let claimed = WorkspaceRole::parse_strict(claimed_hdr).ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                format!("Invalid x-cowok-workspace-role '{claimed_hdr}'"),
            )
        })?;
        if claimed > actor_role {
            let denied = plugin_host::CapabilityDenied::new(
                plugin_host::CapabilityGate::WorkspaceRbac,
                req.plugin_id.trim(),
                format!("<={}", actor_role.as_str()),
                claimed.as_str(),
            );
            return Err(capability_forbidden_response(&denied));
        }
    }
    if let Some(ref claimed_body) = req.actor_role {
        if let Some(claimed) = WorkspaceRole::parse_strict(claimed_body) {
            if claimed > actor_role {
                let denied = plugin_host::CapabilityDenied::new(
                    plugin_host::CapabilityGate::WorkspaceRbac,
                    req.plugin_id.trim(),
                    format!("<={}", actor_role.as_str()),
                    claimed.as_str(),
                );
                return Err(capability_forbidden_response(&denied));
            }
        }
    }
    if !actor_role.can_manage_rbac_policy() {
        let denied = plugin_host::CapabilityDenied::new(
            plugin_host::CapabilityGate::WorkspaceRbac,
            req.plugin_id.trim(),
            "DESIGN_LEAD|OWNER",
            actor_role.as_str(),
        );
        return Err(capability_forbidden_response(&denied));
    }

    let plugin_id = req.plugin_id.trim().to_string();
    if plugin_id.is_empty()
        || plugin_id.len() > 128
        || !plugin_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
    {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "pluginId must be 1..=128 safe identifier characters",
        ));
    }

    let source_kind = req.source_kind.trim().to_ascii_uppercase();
    if !matches!(
        source_kind.as_str(),
        "DEFAULT_BUILTIN"
            | "LOCAL_JIT_PACK"
            | "UPSTREAM_MCP"
            | "EXTERNAL_CLI_PEER"
            | "RECOMMENDED_GITHUB"
            | "USER_CUSTOM"
    ) {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("Unsupported sourceKind '{source_kind}'"),
        ));
    }

    let min_license_tier = LicenseTier::parse_strict(&req.min_license_tier).ok_or_else(|| {
        err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("Invalid minLicenseTier '{}'", req.min_license_tier),
        )
    })?;
    let min_workspace_role =
        WorkspaceRole::parse_strict(&req.min_workspace_role).ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                format!("Invalid minWorkspaceRole '{}'", req.min_workspace_role),
            )
        })?;

    let pinned_commit_sha = req
        .pinned_commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if source_kind == "RECOMMENDED_GITHUB" {
        if !pinned_commit_sha
            .as_deref()
            .is_some_and(is_valid_lowercase_git_sha40)
        {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_COMMIT_SHA",
                "RECOMMENDED_GITHUB plugins strictly require a lowercase 40-char hex pinnedCommitSha (^[0-9a-f]{40}$)",
            ));
        }
    } else if let Some(ref sha) = pinned_commit_sha {
        if !is_valid_lowercase_git_sha40(sha) {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_COMMIT_SHA",
                "pinnedCommitSha must match lowercase 40-char hex ^[0-9a-f]{40}$",
            ));
        }
    }

    let workspace_id = req
        .workspace_id
        .as_deref()
        .or_else(|| header_str(&headers, "x-cowok-workspace-id"))
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .unwrap_or("default")
        .to_string();

    let allowed_commands_json = serde_json::to_string(&req.allowed_commands).map_err(|e| {
        err_resp(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            format!("allowedCommands serialization failed: {e}"),
        )
    })?;
    let allowed_commands = req.allowed_commands;
    let enabled = req.enabled;
    let quarantined = req.quarantined;
    let quarantine_reason = req
        .quarantine_reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let updated_by = format!("{}:{}", actor_role.as_str(), principal.tenant_id);
    let tenant_id = principal.tenant_id.clone();
    let principal_for_eval = principal;
    let is_human_session = actor.kind == HttpActorKind::HumanWorkbenchSession;
    let pool = state.registry.pool().clone();

    let dto = run_blocking_resp(move || {
        let mut conn = pool
            .connection()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let workspace_id = verify_workspace_belongs_to_tenant(&conn, &tenant_id, &workspace_id)?;
        let now_ms = Utc::now().timestamp_millis();
        let row_id = format!("eps_{}", Uuid::new_v4().simple());
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        tx.execute(
            "INSERT INTO effective_plugin_states (
                id, tenant_id, workspace_id, plugin_id, source_kind, enabled, quarantined,
                quarantine_reason, min_license_tier, min_workspace_role,
                allowed_commands_json, pinned_commit_sha, updated_by, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(tenant_id, workspace_id, plugin_id) DO UPDATE SET
                source_kind = excluded.source_kind,
                enabled = excluded.enabled,
                quarantined = excluded.quarantined,
                quarantine_reason = excluded.quarantine_reason,
                min_license_tier = excluded.min_license_tier,
                min_workspace_role = excluded.min_workspace_role,
                allowed_commands_json = excluded.allowed_commands_json,
                pinned_commit_sha = excluded.pinned_commit_sha,
                updated_by = excluded.updated_by,
                updated_at = excluded.updated_at",
            rusqlite::params![
                row_id,
                tenant_id,
                workspace_id,
                plugin_id,
                source_kind,
                if enabled { 1i64 } else { 0i64 },
                if quarantined { 1i64 } else { 0i64 },
                quarantine_reason,
                min_license_tier.as_str(),
                min_workspace_role.as_str(),
                allowed_commands_json,
                pinned_commit_sha,
                updated_by,
                now_ms,
            ],
        )
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        let persisted_id: String = tx
            .query_row(
                "SELECT id FROM effective_plugin_states
                 WHERE tenant_id = ?1 AND workspace_id = ?2 AND plugin_id = ?3",
                rusqlite::params![&tenant_id, &workspace_id, &plugin_id],
                |r| r.get(0),
            )
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;
        tx.commit()
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e.to_string()))?;

        let server_ctx = build_server_capability_context(
            &conn,
            &principal_for_eval,
            &workspace_id,
            is_human_session,
        );
        let upserted_policy = EffectivePluginPolicy {
            plugin_id: plugin_id.clone(),
            source_kind: source_kind.clone(),
            enabled,
            quarantined,
            quarantine_reason: quarantine_reason.clone(),
            min_license_tier,
            min_workspace_role,
            allowed_commands: allowed_commands.clone(),
            requires_lease: CapabilityEnforcer::capability_requires_lease(&plugin_id, &source_kind),
            pinned_commit_sha: pinned_commit_sha.clone(),
        };
        let (authorized, denied_gate, denied_required, denied_actual) =
            match CapabilityEnforcer::authorize_with_policy(&server_ctx, &upserted_policy) {
                Ok(_) => (true, None, None, None),
                Err(den) => (
                    false,
                    Some(den.gate.as_str().to_string()),
                    Some(den.required),
                    Some(den.actual),
                ),
            };

        Ok(EffectivePluginStateRowDto {
            id: persisted_id,
            tenant_id,
            workspace_id,
            plugin_id,
            source_kind,
            enabled,
            quarantined,
            quarantine_reason,
            min_license_tier: min_license_tier.as_str().to_string(),
            min_workspace_role: min_workspace_role.as_str().to_string(),
            allowed_commands,
            pinned_commit_sha,
            updated_by,
            updated_at: now_ms,
            authorized,
            denied_gate,
            denied_required,
            denied_actual,
        })
    })
    .await?;

    Ok(Json(dto))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn staged_runtime_swap_drop_rolls_back_new_and_existing_runtime_dirs() {
        let tmp = tempfile::TempDir::new().unwrap();
        let parent = tmp.path();

        // 1. Fresh dir with no prior install: dropping uncommitted swap removes final_dir cleanly
        let stage1 = ScopedTempDir::create_in(parent, ".tmp-discover").unwrap();
        let cand1 = stage1.path().join("bundle");
        std::fs::create_dir_all(&cand1).unwrap();
        std::fs::write(cand1.join("SKILL.md"), "# unpersisted").unwrap();
        let swap1 = StagedRuntimeSwap::swap_into(parent, &cand1, "new-skill", stage1).unwrap();
        assert!(parent.join("new-skill/SKILL.md").is_file());
        drop(swap1);
        assert!(
            !parent.join("new-skill").exists(),
            "uncommitted swap on fresh plugin dir must remove orphaned directory"
        );

        // 2. Existing dir: dropping uncommitted swap restores original SKILL.md
        let existing_dir = parent.join("existing-skill");
        std::fs::create_dir_all(&existing_dir).unwrap();
        std::fs::write(existing_dir.join("SKILL.md"), "# v1 baseline").unwrap();
        let stage2 = ScopedTempDir::create_in(parent, ".tmp-discover").unwrap();
        let cand2 = stage2.path().join("bundle");
        std::fs::create_dir_all(&cand2).unwrap();
        std::fs::write(cand2.join("SKILL.md"), "# v2 failed upsert").unwrap();
        let swap2 = StagedRuntimeSwap::swap_into(parent, &cand2, "existing-skill", stage2).unwrap();
        assert_eq!(
            std::fs::read_to_string(existing_dir.join("SKILL.md")).unwrap(),
            "# v2 failed upsert"
        );
        drop(swap2);
        assert_eq!(
            std::fs::read_to_string(existing_dir.join("SKILL.md")).unwrap(),
            "# v1 baseline"
        );
    }
}
